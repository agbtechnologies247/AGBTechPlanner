import crypto from 'node:crypto';

const FIVE_MINUTES_SEC = 5 * 60;

/**
 * Verifies Slack request signature (`X-Slack-Signature: v0=<hex>`) and timestamp
 * freshness (`X-Slack-Request-Timestamp`, max 5 min skew) using constant-time compare.
 */
export function verifySlackSignature(params: {
  rawBody: string | Buffer;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  signingSecret: string;
  nowSec?: number;
}): boolean {
  const { rawBody, timestampHeader, signatureHeader, signingSecret } = params;
  if (!signingSecret || !timestampHeader || !signatureHeader || !signatureHeader.startsWith('v0=')) {
    return false;
  }
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || ts <= 0) return false;

  const now = params.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > FIVE_MINUTES_SEC) {
    return false;
  }

  const baseString = `v0:${ts}:${typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8')}`;
  const expected = `v0=${crypto.createHmac('sha256', signingSecret).update(baseString).digest('hex')}`;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
