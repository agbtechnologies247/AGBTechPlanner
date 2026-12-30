import { decryptToken } from './crypto.js';
import { applyGithubItemsIdempotently, fetchAllGithubProjectItems } from './githubProjects.js';
import { memoryStore } from '../store/memoryStore.js';
import { logEvent } from '../ops/logger.js';

export interface PollCycleResult {
  polled: number;
  skippedBackoff: number;
  errors: number;
}

/**
 * Computes whether a cursor is currently backed off due to exhausted GitHub rate limit.
 */
export function isRateLimitBackedOff(
  cursor: { rateRemaining?: number | null; rateResetAt?: string | null } | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!cursor || cursor.rateRemaining === null || cursor.rateRemaining === undefined) return false;
  if (cursor.rateRemaining > 50) return false;
  if (!cursor.rateResetAt) return false;
  return new Date(cursor.rateResetAt).getTime() > nowMs;
}

/**
 * Runs a single scheduled poll pass across all active GitHub integrations.
 * Honors rate-limit cursors and records `lastSyncedAt` + `lastError` cleanly.
 */
export async function runGithubPollCycle(nowMs: number = Date.now()): Promise<PollCycleResult> {
  const result: PollCycleResult = { polled: 0, skippedBackoff: 0, errors: 0 };

  for (const integration of memoryStore.integrations) {
    if (integration.provider !== 'github' || integration.status === 'disconnected' || integration.status === 'paused') {
      continue;
    }
    if (!integration.projectNodeId || !integration.targetProjectId || !integration.targetBoardId) {
      continue;
    }

    const cursor = memoryStore.syncCursors.find(
      (c) => c.integrationId === integration.id && c.streamKey === 'projects_v2_items',
    );
    if (isRateLimitBackedOff(cursor, nowMs)) {
      result.skippedBackoff++;
      continue;
    }

    try {
      const token = decryptToken(integration.tokenCiphertext);
      const fetched = await fetchAllGithubProjectItems({
        token,
        projectNodeId: integration.projectNodeId,
      });
      applyGithubItemsIdempotently({
        integration,
        targetProjectId: integration.targetProjectId,
        targetBoardId: integration.targetBoardId,
        actorUserId: integration.createdBy,
        items: fetched.items,
        markMissingAsDeleted: true,
      });
      integration.status = 'active';
      integration.lastError = null;
      const nowIso = new Date(nowMs).toISOString();
      if (cursor) {
        cursor.cursorValue = fetched.endCursor;
        cursor.lastPolledAt = nowIso;
        cursor.rateRemaining = fetched.rateRemaining;
        cursor.rateResetAt = fetched.rateResetAt;
      } else {
        memoryStore.syncCursors.push({
          id: `cur-${integration.id}`,
          organizationId: integration.organizationId,
          integrationId: integration.id,
          streamKey: 'projects_v2_items',
          cursorValue: fetched.endCursor,
          lastPolledAt: nowIso,
          rateRemaining: fetched.rateRemaining,
          rateResetAt: fetched.rateResetAt,
        });
      }
      result.polled++;
    } catch (err) {
      integration.status = 'error';
      integration.lastError = err instanceof Error ? err.message : 'Scheduled sync failed';
      logEvent('error', 'github_poll_failed', {
        integrationId: integration.id,
        error: integration.lastError,
      });
      result.errors++;
    }
  }

  return result;
}
