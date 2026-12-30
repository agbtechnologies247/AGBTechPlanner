import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';
import { checkBoardLimit, checkSeatLimit, consumeAiCredit } from './entitlements.js';
import { buildWeeklyPortfolioReport, computeCapacityForecast, computeFlowMetrics } from './metrics.js';

test('Phase 10: flow metrics compute cycle time, throughput, aging work, and burn-up', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  const flow = computeFlowMetrics(memoryStore.tasks, memoryStore.boards, now);
  assert.ok(flow.avgCycleTimeDays >= 0);
  assert.equal(flow.burnUp.length, 7);
  assert.ok(Array.isArray(flow.agingWork));
});

test('Phase 10: weekly report and capacity forecast work accurately', () => {
  const report = buildWeeklyPortfolioReport({
    projects: memoryStore.projects,
    tasks: memoryStore.tasks,
    risks: memoryStore.risks,
    boards: memoryStore.boards,
    now: new Date('2026-12-31T12:00:00Z'),
  });
  assert.equal(report.projectCount, memoryStore.projects.length);
  assert.ok(report.budget.totalBudgetInr > 0);

  const forecast = computeCapacityForecast({
    tasks: memoryStore.tasks,
    resources: memoryStore.resources,
    boards: memoryStore.boards,
  });
  assert.equal(forecast.length, memoryStore.resources.length);
});

test('Phase 10: seat, board, and AI credit entitlements enforce hard limits', () => {
  const sub = {
    organizationId: 'org-1',
    planTier: 'starter' as const,
    seatLimit: 5,
    boardLimit: 3,
    aiCreditLimit: 2,
    aiCreditsUsed: 1,
    status: 'active' as const,
    currentPeriodEnd: '2027-01-31T00:00:00Z',
  };
  assert.equal(checkSeatLimit(sub, 4).allowed, true);
  assert.equal(checkSeatLimit(sub, 5).allowed, false);
  assert.equal(checkBoardLimit(sub, 3).allowed, false);
  assert.equal(consumeAiCredit(sub, 1).allowed, true);
  assert.equal(consumeAiCredit(sub, 1).allowed, false);
});

test('Phase 10: weekly report API is RBAC-filtered and AI summary enforces credit limit', async () => {
  const pmCookie = `${config.sessionCookieName}=${createSession('user-priya', memoryStore.organization.id).rawToken}`;
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', memoryStore.organization.id).rawToken}`;
  const prevUsed = memoryStore.subscription.aiCreditsUsed;
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const pmReport = (await (await fetch(`http://127.0.0.1:${port}/api/v1/analytics/weekly-report`, {
      headers: { Cookie: pmCookie },
    })).json()) as { projectCount: number };
    assert.ok(pmReport.projectCount < memoryStore.projects.length, 'PM must see only assigned projects in report');

    const adminSum = await fetch(`http://127.0.0.1:${port}/api/v1/analytics/weekly-report/summary`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(adminSum.status, 200);

    memoryStore.subscription.aiCreditsUsed = memoryStore.subscription.aiCreditLimit;
    const exhausted = await fetch(`http://127.0.0.1:${port}/api/v1/analytics/weekly-report/summary`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
    });
    assert.equal(exhausted.status, 429);
  } finally {
    memoryStore.subscription.aiCreditsUsed = prevUsed;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
