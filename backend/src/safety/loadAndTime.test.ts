import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { initialRank } from '../lexorank.js';
import { memoryStore } from '../store/memoryStore.js';
import { isOverdueInTimeZone, todayInTimeZone } from '../time/dateUtils.js';
import type { Task } from '../types.js';

test('Phase 5B.10: Overdue calculation handles midnight IST and year-end boundary accurately', () => {
  // 2026-12-31T18:29:00Z == 2026-12-31 23:59 IST (still 2026-12-31 in IST)
  const beforeMidnightIst = new Date('2026-12-31T18:29:00Z');
  assert.equal(todayInTimeZone(beforeMidnightIst, 'Asia/Kolkata'), '2026-12-31');
  assert.equal(isOverdueInTimeZone('2026-12-31', false, beforeMidnightIst, 'Asia/Kolkata'), false);

  // 2026-12-31T18:31:00Z == 2027-01-01 00:01 IST (already next year in IST!)
  const afterMidnightIst = new Date('2026-12-31T18:31:00Z');
  assert.equal(todayInTimeZone(afterMidnightIst, 'Asia/Kolkata'), '2027-01-01');
  assert.equal(isOverdueInTimeZone('2026-12-31', false, afterMidnightIst, 'Asia/Kolkata'), true);
  assert.equal(isOverdueInTimeZone('2026-12-31', true, afterMidnightIst, 'Asia/Kolkata'), false);
  assert.equal(isOverdueInTimeZone('2027-01-01', false, afterMidnightIst, 'Asia/Kolkata'), false);
});

test('Phase 5B.10: 10,000 tasks with 50 concurrent API readers stay responsive and consistent', async () => {
  const orgId = memoryStore.organization.id;
  const origTasks = memoryStore.tasks;
  const synthetic: Task[] = Array.from({ length: 10_000 }, (_, i) => ({
    id: `load-task-${i}`,
    organizationId: orgId,
    projectId: 'proj-planner',
    boardId: 'board-planner',
    columnId: 'board-planner-todo',
    taskKey: `PLN-${1000 + i}`,
    title: `Load test item ${i}`,
    description: 'Synthetic benchmark item',
    assigneeId: 'user-ananya',
    reporterId: 'user-ananya',
    priority: i % 4 === 0 ? 'critical' : 'medium',
    startDate: '2026-12-01',
    dueDate: '2027-02-01',
    labels: ['load'],
    estimateHours: 4,
    loggedHours: 0,
    positionRank: initialRank(i % 100),
    subtasks: [],
    blockingIds: [],
    blockedByIds: [],
    attachments: [],
    comments: [],
    reviewStatus: 'none',
    version: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  }));

  memoryStore.tasks = [...origTasks, ...synthetic];
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', orgId).rawToken}`;
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const start = Date.now();
    const responses = await Promise.all(
      Array.from({ length: 50 }, (_, idx) =>
        fetch(`http://127.0.0.1:${port}/api/v1/tasks?projectId=proj-planner&limit=50&priority=${idx % 2 === 0 ? 'critical' : 'all'}`, {
          headers: { Cookie: adminCookie },
        }),
      ),
    );
    const elapsedMs = Date.now() - start;

    for (const r of responses) {
      assert.equal(r.status, 200);
      const body = (await r.json()) as { data: unknown[]; total: number };
      assert.equal(body.data.length, 50);
      assert.ok(body.total >= 2500);
    }
    assert.ok(elapsedMs < 15_000, `50 concurrent queries over 10k tasks took too long (${elapsedMs}ms)`);
  } finally {
    memoryStore.tasks = origTasks;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
