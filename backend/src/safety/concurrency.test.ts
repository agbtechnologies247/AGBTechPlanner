import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';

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

test('Phase 5B.6: Concurrent card moves honor optimistic locking (one 200, one 409)', async () => {
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', memoryStore.organization.id).rawToken}`;
  const pmCookie = `${config.sessionCookieName}=${createSession('user-priya', memoryStore.organization.id).rawToken}`;
  const task = memoryStore.tasks.find((t) => t.id === 'task-upi-2')!;
  const origCol = task.columnId;
  const origVer = task.version;
  const origRank = task.positionRank;

  try {
    await withServer(async (base) => {
      const [r1, r2] = await Promise.all([
        fetch(`${base}/api/v1/tasks/${task.id}/move`, {
          method: 'POST',
          headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetColumnId: 'board-upi-todo', expectedVersion: origVer }),
        }),
        fetch(`${base}/api/v1/tasks/${task.id}/move`, {
          method: 'POST',
          headers: { Cookie: pmCookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({ targetColumnId: 'board-upi-blocked', expectedVersion: origVer }),
        }),
      ]);

      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, [200, 409], 'Exactly one concurrent move should win (200) and one conflict (409)');
    });
  } finally {
    task.columnId = origCol;
    task.version = origVer;
    task.positionRank = origRank;
  }
});

test('Phase 5B.6: Parallel task creation yields strictly unique task keys', async () => {
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', memoryStore.organization.id).rawToken}`;
  const headers = { Cookie: adminCookie, 'Content-Type': 'application/json' };
  const createdIds: string[] = [];

  try {
    await withServer(async (base) => {
      const results = await Promise.all(
        Array.from({ length: 15 }, (_, i) =>
          fetch(`${base}/api/v1/tasks`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              projectId: 'proj-planner',
              title: `Parallel Task ${i}`,
              dueDate: '2027-02-01',
            }),
          }).then((r) => r.json() as Promise<{ id: string; taskKey: string }>),
        ),
      );

      for (const r of results) createdIds.push(r.id);
      const uniqueKeys = new Set(results.map((r) => r.taskKey));
      assert.equal(uniqueKeys.size, results.length, 'Every parallel task creation must produce a unique taskKey');
    });
  } finally {
    memoryStore.tasks = memoryStore.tasks.filter((t) => !createdIds.includes(t.id));
  }
});

test('Phase 5B.6: Repeated idempotency key returns identical task without duplicating', async () => {
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', memoryStore.organization.id).rawToken}`;
  const key = `conc-idem-${crypto.randomUUID()}`;
  const body = JSON.stringify({
    projectId: 'proj-planner',
    title: 'Idempotent single create',
    dueDate: '2027-02-01',
  });
  let createdId = '';

  try {
    await withServer(async (base) => {
      const r1 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body,
      });
      assert.equal(r1.status, 201);
      const j1 = (await r1.json()) as { id: string };
      createdId = j1.id;

      const replays = await Promise.all(
        Array.from({ length: 5 }, () =>
          fetch(`${base}/api/v1/tasks`, {
            method: 'POST',
            headers: { Cookie: adminCookie, 'Content-Type': 'application/json', 'Idempotency-Key': key },
            body,
          }),
        ),
      );
      for (const r of replays) {
        assert.equal(r.status, 201);
        assert.equal(r.headers.get('x-idempotent-replay'), 'true');
        const j = (await r.json()) as { id: string };
        assert.equal(j.id, createdId);
      }
    });
  } finally {
    if (createdId) memoryStore.tasks = memoryStore.tasks.filter((t) => t.id !== createdId);
  }
});
