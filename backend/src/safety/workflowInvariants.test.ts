import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { eventBus } from '../events/eventBus.js';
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

test('Phase 5B.5: Workflow invariants — unique keys after delete, no orphan deps, WIP event, and SoD', async () => {
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', memoryStore.organization.id).rawToken}`;
  const headers = { Cookie: adminCookie, 'Content-Type': 'application/json' };
  const createdIds: string[] = [];

  try {
    await withServer(async (base) => {
      // 1. Unique task keys even after deleting a middle task
      const r1 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', title: 'Seq Task 1', dueDate: '2027-02-01' }),
      });
      const t1 = (await r1.json()) as { id: string; taskKey: string };
      createdIds.push(t1.id);

      const r2 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', title: 'Seq Task 2', dueDate: '2027-02-01' }),
      });
      const t2 = (await r2.json()) as { id: string; taskKey: string };
      createdIds.push(t2.id);

      assert.notEqual(t1.taskKey, t2.taskKey);

      // Link t2 blockedBy t1
      const depRes = await fetch(`${base}/api/v1/tasks/${t2.id}/dependencies`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ blockedByTaskId: t1.id }),
      });
      assert.equal(depRes.status, 201);

      // Delete t1 -> MUST clean up back-reference in t2.blockedByIds (no orphans!)
      const delRes = await fetch(`${base}/api/v1/tasks/${t1.id}`, { method: 'DELETE', headers });
      assert.equal(delRes.status, 200);
      assert.equal(
        memoryStore.tasks.find((t) => t.id === t2.id)?.blockedByIds.includes(t1.id),
        false,
        'Deleting a blocker must remove orphan ID from dependent task',
      );

      // Create t3 -> MUST NOT reuse t2's taskKey
      const r3 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', title: 'Seq Task 3', dueDate: '2027-02-01' }),
      });
      const t3 = (await r3.json()) as { id: string; taskKey: string };
      createdIds.push(t3.id);
      assert.notEqual(t3.taskKey, t2.taskKey, 'Task key must never collide after deletion');

      // 2. WIP limit emits wip.exceeded (board-planner-blocked has wipLimit=2)
      const outboxBefore = eventBus.outbox.length;
      const move1 = await fetch(`${base}/api/v1/tasks/${t2.id}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-planner-blocked' }),
      });
      assert.equal(move1.status, 200);

      const move2 = await fetch(`${base}/api/v1/tasks/${t3.id}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-planner-blocked' }),
      });
      assert.equal(move2.status, 200);

      const r4 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', columnId: 'board-planner-blocked', title: 'WIP pusher', dueDate: '2027-02-01' }),
      });
      const t4 = (await r4.json()) as { id: string };
      createdIds.push(t4.id);

      const move4 = await fetch(`${base}/api/v1/tasks/${t4.id}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-planner-blocked' }),
      });
      assert.equal(move4.status, 200);
      const m4Json = (await move4.json()) as { wipExceeded: boolean };
      assert.equal(m4Json.wipExceeded, true);
      assert.ok(
        eventBus.outbox.slice(0, eventBus.outbox.length - outboxBefore + 5).some((e) => e.eventType === 'wip.exceeded'),
        'Exceeding WIP limit must emit wip.exceeded event',
      );

      // 3. Separation of Duties on review approval: author cannot self-approve
      const selfRev = await fetch(`${base}/api/v1/tasks/${t2.id}/review`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ decision: 'approve', note: 'self' }),
      });
      assert.equal(selfRev.status, 403);
    });
  } finally {
    memoryStore.tasks = memoryStore.tasks.filter((t) => !createdIds.includes(t.id));
  }
});
