import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createSession } from './auth/sessions.js';
import { config } from './config.js';
import { slackUserLinks } from './routes/slackRoutes.js';
import { memoryStore } from './store/memoryStore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '..');

function signSlack(rawBody: string, ts: number, secret: string): string {
  return `v0=${crypto.createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`).digest('hex')}`;
}

test('Refinement: idempotency_keys PK includes user_id in migration 008 and repository ON CONFLICT', async () => {
  const mig008 = await fs.readFile(path.join(backendRoot, 'db/migrations/008_refinements.sql'), 'utf8');
  assert.match(mig008, /PRIMARY KEY \(organization_id, user_id, key\)/);

  const repoSrc = await fs.readFile(path.join(backendRoot, 'src/store/postgresRepository.ts'), 'utf8');
  assert.match(repoSrc, /ON CONFLICT \(organization_id, user_id, key\) DO NOTHING/);
});

test('Refinement: Slack commands & interactions accept form-urlencoded payloads with valid HMAC', async () => {
  const prevSecret = process.env.SLACK_SIGNING_SECRET;
  const secret = 'slack_urlencoded_secret_12345';
  process.env.SLACK_SIGNING_SECRET = secret;
  const nowSec = Math.floor(Date.now() / 1000);
  slackUserLinks.set('U_FORM_PRIYA', 'user-priya');

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const rawForm = new URLSearchParams({
      user_id: 'U_FORM_PRIYA',
      text: 'status UPI',
    }).toString();

    const res = await fetch(`http://127.0.0.1:${port}/api/v1/integrations/slack/commands`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Slack-Request-Timestamp': String(nowSec),
        'X-Slack-Signature': signSlack(rawForm, nowSec, secret),
      },
      body: rawForm,
    });
    assert.equal(res.status, 200);
    const json = (await res.json()) as { text: string };
    assert.match(json.text, /UPI/);
  } finally {
    slackUserLinks.delete('U_FORM_PRIYA');
    if (prevSecret === undefined) delete process.env.SLACK_SIGNING_SECRET;
    else process.env.SLACK_SIGNING_SECRET = prevSecret;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('Refinement: PATCH /rbac/roles/:key/permissions rejects unknown actions and guest-shares validates IDs', async () => {
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', memoryStore.organization.id).rawToken}`;
  const headers = { Cookie: adminCookie, 'Content-Type': 'application/json' };
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const badPerm = await fetch(`http://127.0.0.1:${port}/api/v1/rbac/roles/viewer/permissions`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ permissions: ['project:read', 'made_up:action'] }),
    });
    assert.equal(badPerm.status, 400);

    const badGuest = await fetch(`http://127.0.0.1:${port}/api/v1/rbac/guest-shares`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ guestUserId: 'user-missing', scopeType: 'project', scopeId: 'proj-upi' }),
    });
    assert.equal(badGuest.status, 400);

    const badScope = await fetch(`http://127.0.0.1:${port}/api/v1/rbac/guest-shares`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ guestUserId: 'user-ext-dev', scopeType: 'project', scopeId: 'proj-missing' }),
    });
    assert.equal(badScope.status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
