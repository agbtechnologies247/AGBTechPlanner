import { isAllowedWebhookUrl } from './ssrfGuard.js';
import { logEvent } from '../ops/logger.js';

export type SlackAlertKind =
  | 'review_requested'
  | 'task_blocked'
  | 'overdue_digest'
  | 'wip_exceeded'
  | 'project_health_changed'
  | 'gate_approved'
  | 'critical_risk';

export interface OutboxDeliveryItem {
  id: string;
  channelKey: string;
  targetUrl: string;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  nextAttemptAtMs: number;
  status: 'pending' | 'delivered' | 'failed';
  lastError?: string | null;
}

/**
 * Formats a batch of overdue tasks into a single daily Slack digest message.
 */
export function buildOverdueDigestMessage(
  projectName: string,
  tasks: Array<{ taskKey: string; title: string; dueDate: string }>,
): { text: string } {
  if (tasks.length === 0) {
    return { text: `All tasks in ${projectName} are on schedule.` };
  }
  const lines = tasks.slice(0, 20).map((t) => `• *${t.taskKey}* — ${t.title} (due ${t.dueDate})`);
  const more = tasks.length > 20 ? `\n…and ${tasks.length - 20} more overdue item(s).` : '';
  return {
    text: `*Daily Overdue Digest — ${projectName}* (${tasks.length} item${tasks.length === 1 ? '' : 's'})\n${lines.join('\n')}${more}`,
  };
}

/**
 * Outbox delivery worker with:
 *  - SSRF check on every target URL
 *  - Deduplication (`deliveredIds`)
 *  - Per-channel ~1 message/second pacing
 *  - `429 Retry-After` honoring & exponential backoff on transient failures
 */
export class OutboxDeliveryWorker {
  public readonly deliveredIds = new Set<string>();
  private readonly lastSentByChannel = new Map<string, number>();

  async processItem(
    item: OutboxDeliveryItem,
    deps?: {
      fetchImpl?: typeof fetch;
      nowMs?: number;
      minIntervalMs?: number;
    },
  ): Promise<OutboxDeliveryItem> {
    const fetchImpl = deps?.fetchImpl ?? globalThis.fetch;
    const nowMs = deps?.nowMs ?? Date.now();
    const minIntervalMs = deps?.minIntervalMs ?? 1000;

    if (this.deliveredIds.has(item.id)) {
      return { ...item, status: 'delivered' };
    }

    const urlCheck = isAllowedWebhookUrl(item.targetUrl, { requireHttps: process.env.NODE_ENV === 'production' });
    if (!urlCheck.allowed) {
      return { ...item, status: 'failed', lastError: urlCheck.reason ?? 'Blocked webhook URL' };
    }

    const lastSent = this.lastSentByChannel.get(item.channelKey) ?? 0;
    if (nowMs - lastSent < minIntervalMs) {
      return { ...item, status: 'pending', nextAttemptAtMs: lastSent + minIntervalMs };
    }

    const nextAttempts = item.attempts + 1;
    try {
      const res = await fetchImpl(item.targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item.payload),
      });

      this.lastSentByChannel.set(item.channelKey, nowMs);

      if (res.ok) {
        this.deliveredIds.add(item.id);
        return { ...item, attempts: nextAttempts, status: 'delivered', lastError: null };
      }

      if (res.status === 429) {
        const retryAfterHeader = res.headers.get('retry-after');
        const retrySec = retryAfterHeader ? Number(retryAfterHeader) : 5;
        const delayMs = Number.isFinite(retrySec) && retrySec > 0 ? retrySec * 1000 : 5000;
        return {
          ...item,
          attempts: nextAttempts,
          status: nextAttempts >= item.maxAttempts ? 'failed' : 'pending',
          nextAttemptAtMs: nowMs + delayMs,
          lastError: `HTTP 429 (Retry-After ${Math.ceil(delayMs / 1000)}s)`,
        };
      }

      const backoffMs = Math.min(60_000, 1000 * 2 ** nextAttempts);
      return {
        ...item,
        attempts: nextAttempts,
        status: nextAttempts >= item.maxAttempts ? 'failed' : 'pending',
        nextAttemptAtMs: nowMs + backoffMs,
        lastError: `HTTP ${res.status}`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network delivery error';
      logEvent('warn', 'outbox_delivery_error', { id: item.id, error: msg });
      const backoffMs = Math.min(60_000, 1000 * 2 ** nextAttempts);
      return {
        ...item,
        attempts: nextAttempts,
        status: nextAttempts >= item.maxAttempts ? 'failed' : 'pending',
        nextAttemptAtMs: nowMs + backoffMs,
        lastError: msg,
      };
    }
  }
}

export const outboxWorker = new OutboxDeliveryWorker();
