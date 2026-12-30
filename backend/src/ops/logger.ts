/**
 * Structured JSON logger with secret redaction for production observability.
 */
const REDACT_KEYS = new Set([
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  'secret',
  'webhookSecret',
  'authorization',
  'cookie',
  'tokenCiphertext',
  'apiKey',
]);

function redact(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = REDACT_KEYS.has(k) || /secret|password|token|key/i.test(k) ? '[REDACTED]' : redact(v, depth + 1);
  }
  return out;
}

export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {},
): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redact(meta) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/**
 * Optional Slack ops alert emitter for critical error spikes (no-op if URL unset).
 */
export async function sendOpsAlert(message: string, webhookUrl = process.env.SLACK_OPS_WEBHOOK_URL): Promise<boolean> {
  if (!webhookUrl) return false;
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message }),
    });
    return res.ok;
  } catch (err) {
    logEvent('error', 'ops_alert_failed', { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}
