import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { memoryStore } from '../store/memoryStore.js';
import { slackUserLinks } from '../routes/slackRoutes.js';
import { extractMentions, validateFileAttachmentUpload } from '../notifications/dailyUse.js';
import { buildOverdueDigestMessage, OutboxDeliveryWorker } from './outboxWorker.js';
import { verifySlackSignature } from './slackApp.js';
import { isAllowedWebhookUrl } from './ssrfGuard.js';

function signSlack(rawBody: string, ts: number, secret: string): string {
  return `v0=${crypto.createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`).digest('hex')}`;
}

test('Phase 9A: SSRF guard blocks localhost, private IPs, link-local metadata, and bad schemes', () => {
  assert.equal(isAllowedWebhookUrl('https://hooks.slack.com/services/T1/B1/X1').allowed, true);
  assert.equal(isAllowedWebhookUrl('http://127.0.0.1:4000/internal').allowed, false);
  assert.equal(isAllowedWebhookUrl('http://localhost/admin').allowed, false);
  assert.equal(isAllowedWebhookUrl('http://169.254.169.254/latest/meta-data/').allowed, false);
  assert.equal(isAllowedWebhookUrl('http://10.0.0.5/hook').allowed, false);
  assert.equal(isAllowedWebhookUrl('http://192.168.1.1/hook').allowed, false);
  assert.equal(isAllowedWebhookUrl('file:///etc/passwd').allowed, false);
  assert.equal(isAllowedWebhookUrl('http://hooks.slack.com/test', { requireHttps: true }).allowed, false);
});

test('Phase 9A: Outbox worker honors 429 Retry-After, rate-limits per channel, deduplicates, and batches digests', async () => {
  const worker = new OutboxDeliveryWorker();
  let calls = 0;

  const mock429: typeof fetch = async () => {
    calls++;
    return new Response('rate limited', { status: 429, headers: { 'Retry-After': '7' } });
  };
  const r429 = await worker.processItem(
    {
      id: 'evt-429',
      channelKey: 'proj-upi',
      targetUrl: 'https://hooks.slack.com/services/T1/B1/X1',
      payload: { text: 'hello' },
      attempts: 0,
      maxAttempts: 3,
      nextAttemptAtMs: 0,
      status: 'pending',
    },
    { fetchImpl: mock429, nowMs: 100_000, minIntervalMs: 1000 },
  );
  assert.equal(r429.status, 'pending');
  assert.equal(r429.nextAttemptAtMs, 107_000);
  assert.equal(calls, 1);

  const mockOk: typeof fetch = async () => {
    calls++;
    return new Response('ok', { status: 200 });
  };
  const ok1 = await worker.processItem(
    {
      id: 'evt-ok',
      channelKey: 'proj-pulse',
      targetUrl: 'https://hooks.slack.com/services/T1/B1/X1',
      payload: { text: 'hi' },
      attempts: 0,
      maxAttempts: 3,
      nextAttemptAtMs: 0,
      status: 'pending',
    },
    { fetchImpl: mockOk, nowMs: 200_000, minIntervalMs: 1000 },
  );
  assert.equal(ok1.status, 'delivered');

  // Re-processing same ID must NOT call fetch again
  const dup = await worker.processItem(ok1, { fetchImpl: mockOk, nowMs: 205_000 });
  assert.equal(dup.status, 'delivered');
  assert.equal(calls, 2);

  // Per-channel 1 msg/sec pacing defers second call within 1000ms
  const throttled = await worker.processItem(
    {
      id: 'evt-fast',
      channelKey: 'proj-pulse',
      targetUrl: 'https://hooks.slack.com/services/T1/B1/X1',
      payload: { text: 'too fast' },
      attempts: 0,
      maxAttempts: 3,
      nextAttemptAtMs: 0,
      status: 'pending',
    },
    { fetchImpl: mockOk, nowMs: 200_400, minIntervalMs: 1000 },
  );
  assert.equal(throttled.status, 'pending');
  assert.equal(throttled.nextAttemptAtMs, 201_000);

  const digest = buildOverdueDigestMessage('Planner', [
    { taskKey: 'PLN-1', title: 'Overdue A', dueDate: '2026-12-20' },
    { taskKey: 'PLN-2', title: 'Overdue B', dueDate: '2026-12-21' },
  ]);
  assert.match(digest.text, /Daily Overdue Digest/);
  assert.match(digest.text, /PLN-1/);
  assert.match(digest.text, /PLN-2/);
});

test('Phase 9B: Slack signature, timestamp replay guard, slash command, and SoD review button', async () => {
  const prevSecret = process.env.SLACK_SIGNING_SECRET;
  const secret = 'slack_test_signing_secret_12345';
  process.env.SLACK_SIGNING_SECRET = secret;
  const nowSec = Math.floor(Date.now() / 1000);

  assert.equal(
    verifySlackSignature({ rawBody: 'x=1', timestampHeader: String(nowSec - 600), signatureHeader: signSlack('x=1', nowSec - 600, secret), signingSecret: secret, nowSec }),
    false,
    'Stale Slack timestamp > 5m must be rejected',
  );

  slackUserLinks.set('U_PRIYA', 'user-priya');
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const cmdBody = JSON.stringify({ user_id: 'U_PRIYA', text: 'status UPI' });
    const bad = await fetch(`http://127.0.0.1:${port}/api/v1/integrations/slack/commands`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slack-Request-Timestamp': String(nowSec),
        'X-Slack-Signature': 'v0=' + '0'.repeat(64),
      },
      body: cmdBody,
    });
    assert.equal(bad.status, 401);

    const ok = await fetch(`http://127.0.0.1:${port}/api/v1/integrations/slack/commands`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slack-Request-Timestamp': String(nowSec),
        'X-Slack-Signature': signSlack(cmdBody, nowSec, secret),
      },
      body: cmdBody,
    });
    assert.equal(ok.status, 200);
    assert.match(((await ok.json()) as { text: string }).text, /UPI/);

    // SoD: Priya is assigned task-upi-3, so Slack Approve button MUST deny!
    const task = memoryStore.tasks.find((t) => t.id === 'task-upi-3')!;
    const origStatus = task.reviewStatus;
    const btnBody = JSON.stringify({
      user: { id: 'U_PRIYA' },
      actions: [{ action_id: 'review_approve', value: 'task-upi-3' }],
    });
    const sodRes = await fetch(`http://127.0.0.1:${port}/api/v1/integrations/slack/interactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Slack-Request-Timestamp': String(nowSec),
        'X-Slack-Signature': signSlack(btnBody, nowSec, secret),
      },
      body: btnBody,
    });
    assert.equal(sodRes.status, 200);
    assert.match(((await sodRes.json()) as { text: string }).text, /Denied/i);
    assert.equal(task.reviewStatus, origStatus);
  } finally {
    slackUserLinks.delete('U_PRIYA');
    if (prevSecret === undefined) delete process.env.SLACK_SIGNING_SECRET;
    else process.env.SLACK_SIGNING_SECRET = prevSecret;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('Phase 9C: @mention parser and attachment size/type/AV pending guard', () => {
  assert.deepEqual(extractMentions('cc @vikram and @meera.iyer and @VIKRAM'), ['vikram', 'meera.iyer']);
  assert.equal(validateFileAttachmentUpload({ sizeBytes: 1024, mimeType: 'application/pdf' }).ok, true);
  const okRes = validateFileAttachmentUpload({ sizeBytes: 1024, mimeType: 'application/pdf' });
  assert.equal(okRes.ok && okRes.avScanStatus, 'pending');
  assert.equal(validateFileAttachmentUpload({ sizeBytes: 50 * 1024 * 1024, mimeType: 'application/pdf' }).ok, false);
  assert.equal(validateFileAttachmentUpload({ sizeBytes: 512, mimeType: 'application/x-msdownload' }).ok, false);
});
