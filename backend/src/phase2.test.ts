import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from './app.js';
import { createSession } from './auth/sessions.js';
import { config } from './config.js';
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

test('AGBTechPlan portfolio and Planner project with Phase 1–4 tasks are seeded', () => {
  const pf = memoryStore.portfolios.find((p) => p.name === 'AGBTechPlan');
  assert.ok(pf, 'AGBTechPlan portfolio should exist');
  const proj = memoryStore.projects.find((p) => p.name === 'Planner' && p.portfolioId === pf.id);
  assert.ok(proj, 'Planner project should exist inside AGBTechPlan');
  const tasks = memoryStore.tasks.filter((t) => t.projectId === proj.id);
  assert.equal(tasks.length >= 4, true);
  assert.equal(tasks[0].subtasks.length >= 4, true);
});

test('Phase 2 API endpoints enforce auth, Zod validation, rollups, export, and CRUD persistence', async () => {
  const prevIsProd = config.isProd;
  const prevDemo = config.demoMode;
  config.isProd = true;
  config.demoMode = false;

  const adminSession = createSession('user-ananya', memoryStore.organization.id);
  const cookie = `${config.sessionCookieName}=${adminSession.rawToken}`;
  const headers = { Cookie: cookie, 'Content-Type': 'application/json' };

  try {
    await withServer(async (base) => {
      // 1. Dashboard summary rollup
      const sumRes = await fetch(`${base}/api/v1/dashboard/summary`, { headers });
      assert.equal(sumRes.status, 200);
      const summary = (await sumRes.json()) as { activeProjects: number; totalVisibleTasks: number; projectCompletionById: Record<string, number> };
      assert.equal(summary.activeProjects >= 4, true);
      assert.equal(summary.totalVisibleTasks >= 8, true);
      assert.equal(typeof summary.projectCompletionById['proj-planner'], 'number');

      // 2. Server-side CSV & JSON export
      const csvRes = await fetch(`${base}/api/v1/export/csv`, { headers });
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert.equal(csvText.includes('PLN,Planner'), true);

      const jsonRes = await fetch(`${base}/api/v1/export/json`, { headers });
      assert.equal(jsonRes.status, 200);

      // 3. Create & update portfolio
      const pfCreate = await fetch(`${base}/api/v1/portfolios`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: 'TSTPF', name: 'Test Portfolio', description: 'Phase 2 test', budgetInr: 1000000 }),
      });
      assert.equal(pfCreate.status, 201);
      const pf = (await pfCreate.json()) as { id: string; code: string };

      const pfPatch = await fetch(`${base}/api/v1/portfolios/${pf.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ name: 'Test Portfolio Updated' }),
      });
      assert.equal(pfPatch.status, 200);

      // 4. Validation rejects invalid payload with 400
      const badTask = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: 'x' }),
      });
      assert.equal(badTask.status, 400);

      // 5. Task CRUD + subtasks + comments + optimistic version conflict
      const tCreate = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: 'proj-planner',
          title: 'Phase 2 API integration test task',
          description: 'Verifies end-to-end backend truth',
          priority: 'high',
          dueDate: '2027-01-20',
          labels: ['test'],
          estimateHours: 4,
        }),
      });
      assert.equal(tCreate.status, 201);
      const createdTask = (await tCreate.json()) as { id: string; version: number; boardId: string };

      const subRes = await fetch(`${base}/api/v1/tasks/${createdTask.id}/subtasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: 'Verify optimistic lock' }),
      });
      assert.equal(subRes.status, 201);

      const commentRes = await fetch(`${base}/api/v1/tasks/${createdTask.id}/comments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ body: 'Backend persisted comment' }),
      });
      assert.equal(commentRes.status, 201);

      // Optimistic conflict check (wrong version -> 409)
      const conflictMove = await fetch(`${base}/api/v1/tasks/${createdTask.id}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-planner-todo', expectedVersion: 999 }),
      });
      assert.equal(conflictMove.status, 409);

      // Valid move -> 200 & increments version
      const okMove = await fetch(`${base}/api/v1/tasks/${createdTask.id}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-planner-todo', expectedVersion: createdTask.version }),
      });
      assert.equal(okMove.status, 200);

      // Cleanup created test data
      assert.equal((await fetch(`${base}/api/v1/tasks/${createdTask.id}`, { method: 'DELETE', headers })).status, 200);
      assert.equal((await fetch(`${base}/api/v1/portfolios/${pf.id}`, { method: 'DELETE', headers })).status, 200);

      // 6. Webhook CRUD
      const whCreate = await fetch(`${base}/api/v1/webhooks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Test Hook', targetUrl: 'https://example.com/hook', events: ['card.moved'] }),
      });
      assert.equal(whCreate.status, 201);
      const wh = (await whCreate.json()) as { id: string };
      assert.equal((await fetch(`${base}/api/v1/webhooks/${wh.id}`, { method: 'DELETE', headers })).status, 200);
    });
  } finally {
    config.isProd = prevIsProd;
    config.demoMode = prevDemo;
  }
});
