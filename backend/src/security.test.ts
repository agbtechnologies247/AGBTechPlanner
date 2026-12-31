import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from './app.js';
import { createSession } from './auth/sessions.js';
import { config, loadConfig, validateProductionConfig } from './config.js';
import { memoryStore } from './store/memoryStore.js';

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('validateProductionConfig refuses dev defaults, missing Google ID, and DEMO_MODE', () => {
  const badEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    DEMO_MODE: 'true',
  };
  const badCfg = loadConfig(badEnv);
  const errors = validateProductionConfig(badCfg, badEnv);
  assert.equal(badCfg.demoMode, false);
  assert.equal(errors.some((e) => e.includes('DEMO_MODE')), true);
  assert.equal(errors.some((e) => e.includes('JWT_SECRET')), true);
  assert.equal(errors.some((e) => e.includes('WEBHOOK_SIGNING_SECRET')), true);
  assert.equal(errors.some((e) => e.includes('GOOGLE_CLIENT_ID')), true);

  const goodEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    JWT_SECRET: 'a'.repeat(48),
    WEBHOOK_SIGNING_SECRET: 'b'.repeat(32),
    TOKEN_ENCRYPTION_KEY: 'c'.repeat(48),
    GITHUB_WEBHOOK_SECRET: 'd'.repeat(32),
    GOOGLE_CLIENT_ID: '12345.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'secret-value-not-placeholder',
    DB_DRIVER: 'postgres',
    DATABASE_URL: 'postgresql://app:pw@localhost:5432/db',
  };
  assert.deepEqual(validateProductionConfig(loadConfig(goodEnv), goodEnv), []);
});

test('Forged Authorization Bearer, x-demo-user-id, and ?userId= all get 401 in production mode', async () => {
  const prevIsProd = config.isProd;
  const prevDemo = config.demoMode;
  config.isProd = true;
  config.demoMode = false;

  try {
    await withServer(async (base) => {
      // Public health stays 200 without leaking internal counts
      const healthRes = await fetch(`${base}/api/v1/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      assert.equal('sseClients' in healthJson, false);
      assert.equal('outboxCount' in healthJson, false);

      // Forged Bearer user ID -> 401
      const bearerId = await fetch(`${base}/api/v1/workspace`, {
        headers: { Authorization: 'Bearer user-ananya' },
      });
      assert.equal(bearerId.status, 401);

      // Forged Bearer email -> 401
      const bearerEmail = await fetch(`${base}/api/v1/workspace`, {
        headers: { Authorization: 'Bearer ananya.sharma@agbtech.in' },
      });
      assert.equal(bearerEmail.status, 401);

      // Forged x-demo-user-id -> 401
      const demoHeader = await fetch(`${base}/api/v1/workspace`, {
        headers: { 'x-demo-user-id': 'user-ananya' },
      });
      assert.equal(demoHeader.status, 401);

      // Forged ?userId= -> 401
      const queryParam = await fetch(`${base}/api/v1/workspace?userId=user-ananya`);
      assert.equal(queryParam.status, 401);

      // Protected RBAC & SSE routes reject unauthenticated callers with 401
      assert.equal((await fetch(`${base}/api/v1/rbac/matrix`)).status, 401);
      assert.equal((await fetch(`${base}/api/v1/rbac/schema`)).status, 401);
      assert.equal((await fetch(`${base}/api/v1/events/stream`)).status, 401);
    });
  } finally {
    config.isProd = prevIsProd;
    config.demoMode = prevDemo;
  }
});

test('Demo mode header works ONLY when DEMO_MODE=true and NODE_ENV is not production', async () => {
  const prevIsProd = config.isProd;
  const prevDemo = config.demoMode;

  try {
    await withServer(async (base) => {
      // Non-production WITHOUT DEMO_MODE=true -> 401
      config.isProd = false;
      config.demoMode = false;
      const blocked = await fetch(`${base}/api/v1/workspace`, {
        headers: { 'x-demo-user-id': 'user-ananya' },
      });
      assert.equal(blocked.status, 401);

      // Non-production WITH DEMO_MODE=true -> 200
      config.demoMode = true;
      const allowed = await fetch(`${base}/api/v1/workspace`, {
        headers: { 'x-demo-user-id': 'user-ananya' },
      });
      assert.equal(allowed.status, 200);
    });
  } finally {
    config.isProd = prevIsProd;
    config.demoMode = prevDemo;
  }
});

test('Authorization is enforced on /rbac/matrix, /rbac/schema, /workspace, and /events/stream', async () => {
  const prevIsProd = config.isProd;
  const prevDemo = config.demoMode;
  config.isProd = true;
  config.demoMode = false;

  // Create a Guest with ZERO project shares to test SSE denial too
  const isolatedGuestId = 'user-isolated-guest-test';
  memoryStore.users.push({
    id: isolatedGuestId,
    organizationId: memoryStore.organization.id,
    email: 'isolated-guest@example.test',
    fullName: 'Isolated Guest',
    initials: 'IG',
    title: 'Guest',
    department: 'External',
    isGuest: true,
    defaultRole: 'guest',
  });

  const guestSession = createSession('user-ext-dev', memoryStore.organization.id);
  const isolatedSession = createSession(isolatedGuestId, memoryStore.organization.id);
  const adminSession = createSession('user-ananya', memoryStore.organization.id);

  try {
    await withServer(async (base) => {
      const guestCookie = `${config.sessionCookieName}=${guestSession.rawToken}`;
      const isolatedCookie = `${config.sessionCookieName}=${isolatedSession.rawToken}`;
      const adminCookie = `${config.sessionCookieName}=${adminSession.rawToken}`;

      // Guest cannot read RBAC matrix or schema (403)
      assert.equal((await fetch(`${base}/api/v1/rbac/matrix`, { headers: { Cookie: guestCookie } })).status, 403);
      assert.equal((await fetch(`${base}/api/v1/rbac/schema`, { headers: { Cookie: guestCookie } })).status, 403);

      // Guest workspace omits org-admin fields (webhooks, subscription, roles, outboxEvents)
      const gWs = (await (await fetch(`${base}/api/v1/workspace`, { headers: { Cookie: guestCookie } })).json()) as Record<string, unknown>;
      assert.equal(gWs.subscription, null);
      assert.deepEqual(gWs.webhooks, []);
      assert.deepEqual(gWs.roles, []);
      assert.deepEqual(gWs.outboxEvents, []);

      // Isolated guest with no project shares is denied SSE stream (403)
      assert.equal((await fetch(`${base}/api/v1/events/stream`, { headers: { Cookie: isolatedCookie } })).status, 403);

      // Admin can access /rbac/matrix and /rbac/schema (200)
      assert.equal((await fetch(`${base}/api/v1/rbac/matrix`, { headers: { Cookie: adminCookie } })).status, 200);
      assert.equal((await fetch(`${base}/api/v1/rbac/schema`, { headers: { Cookie: adminCookie } })).status, 200);
    });
  } finally {
    memoryStore.users = memoryStore.users.filter((u) => u.id !== isolatedGuestId);
    config.isProd = prevIsProd;
    config.demoMode = prevDemo;
  }
});
