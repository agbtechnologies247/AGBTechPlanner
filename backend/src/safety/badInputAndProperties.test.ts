import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { compareRanks, initialRank, rankBetween } from '../lexorank.js';
import { evaluatePermission } from '../rbac/policyEngine.js';
import { ALL_ACTIONS } from '../rbac/permissions.js';
import { memoryStore } from '../store/memoryStore.js';
import type { Action, GuestShare, PolicyOverride, RoleBinding, ScopeType } from '../types.js';

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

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

test('Phase 5B.4 (property): LexoRank rankBetween always produces a strictly ordered midpoint', () => {
  const rng = createRng(42);
  let ranks = [initialRank(0), initialRank(1), initialRank(2)];

  for (let i = 0; i < 200; i++) {
    const pick = Math.floor(rng() * (ranks.length - 1));
    const left = ranks[pick];
    const right = ranks[pick + 1];
    const mid = rankBetween(left, right);
    assert.ok(compareRanks(left, mid) < 0, `iter ${i}: ${left} must be < ${mid}`);
    assert.ok(compareRanks(mid, right) < 0, `iter ${i}: ${mid} must be < ${right}`);
    ranks = [...ranks.slice(0, pick + 1), mid, ...ranks.slice(pick + 1)];
    if (ranks.length > 40) ranks = ranks.filter((_, idx) => idx % 2 === 0);
  }
});

test('Phase 5B.4 (property): Policy engine invariants hold across 500 randomized cases', () => {
  const rng = createRng(1337);
  const roles = ['org_admin', 'portfolio_manager', 'project_manager', 'member', 'reviewer', 'viewer', 'guest', 'resource_manager'];
  const scopes: ScopeType[] = ['org', 'portfolio', 'project', 'board', 'task'];
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];

  for (let i = 0; i < 500; i++) {
    const userId = `u-${Math.floor(rng() * 3)}`;
    const isGuest = rng() < 0.25;
    const action = pick(ALL_ACTIONS) as Action;
    const chain = { orgId: 'o1', portfolioId: 'pf1', projectId: 'p1', boardId: 'b1', taskId: 't1' };
    const scopeOf = (s: ScopeType) =>
      s === 'org' ? 'o1' : s === 'portfolio' ? 'pf1' : s === 'project' ? 'p1' : s === 'board' ? 'b1' : 't1';

    const bindings: RoleBinding[] = Array.from({ length: Math.floor(rng() * 4) }, (_, j) => {
      const scopeType = pick(scopes);
      return {
        id: `b-${j}`,
        organizationId: 'o1',
        userId: `u-${Math.floor(rng() * 3)}`,
        roleKey: pick(roles),
        scopeType,
        scopeId: scopeOf(scopeType),
        grantedBy: 'admin',
        createdAt: new Date().toISOString(),
      };
    });

    const overrides: PolicyOverride[] = Array.from({ length: Math.floor(rng() * 3) }, (_, j) => {
      const scopeType = pick(scopes);
      return {
        id: `o-${j}`,
        organizationId: 'o1',
        userId: `u-${Math.floor(rng() * 3)}`,
        effect: rng() < 0.5 ? 'deny' : 'allow',
        action: pick(ALL_ACTIONS) as Action,
        scopeType,
        scopeId: scopeOf(scopeType),
        reason: 'prop-test',
        createdBy: 'admin',
        createdAt: new Date().toISOString(),
      };
    });

    const guestShares: GuestShare[] = rng() < 0.5
      ? [{
          id: 'gs-1',
          organizationId: 'o1',
          guestUserId: userId,
          scopeType: rng() < 0.5 ? 'project' : 'task',
          scopeId: rng() < 0.5 ? 'p1' : 't1',
          canComment: rng() < 0.5,
          canEdit: rng() < 0.5,
          expiresAt: null,
          sharedBy: 'admin',
          createdAt: new Date().toISOString(),
        }]
      : [];

    const authorId = rng() < 0.3 ? userId : 'other-author';
    const assigneeId = rng() < 0.3 ? userId : 'other-assignee';

    const d = evaluatePermission({
      userId,
      isGuest,
      action,
      targetScope: 'task',
      targetId: 't1',
      scopeChain: chain,
      roleBindings: bindings,
      policyOverrides: overrides,
      guestShares,
      resourceAuthorId: authorId,
      resourceAssigneeId: assigneeId,
    });

    // Invariant 1: explicit deny for user+action in chain ALWAYS denies
    const hasDeny = overrides.some((o) => o.userId === userId && o.effect === 'deny' && o.action === action);
    if (hasDeny) {
      assert.equal(d.allowed, false, `iter ${i}: explicit deny must always win`);
      assert.equal(d.matchedRule, 'explicit_deny');
    }

    // Invariant 2: SoD never lets author/assignee self-approve
    if (!hasDeny && (action === 'task:approve_review' || action === 'portfolio:approve_gate') && (authorId === userId || assigneeId === userId)) {
      assert.equal(d.allowed, false, `iter ${i}: SoD must block self-approval`);
      assert.equal(d.matchedRule, 'separation_of_duties');
    }

    // Invariant 3: Guest can never gain org admin / directory actions
    if (isGuest && (action.startsWith('org:') || action.startsWith('audit:'))) {
      assert.equal(d.allowed, false, `iter ${i}: guest must never access ${action}`);
    }
  }
});

test('Phase 5B.4: Write endpoints reject missing, wrong-type, oversized, unknown-ID, and cross-tenant inputs', async () => {
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', memoryStore.organization.id).rawToken}`;
  const headers = { Cookie: adminCookie, 'Content-Type': 'application/json' };

  await withServer(async (base) => {
    const cases: Array<{ path: string; method: string; body: unknown; expectedStatuses: number[] }> = [
      // Missing required fields
      { path: '/api/v1/tasks', method: 'POST', body: {}, expectedStatuses: [400] },
      { path: '/api/v1/projects', method: 'POST', body: {}, expectedStatuses: [400] },
      { path: '/api/v1/portfolios', method: 'POST', body: {}, expectedStatuses: [400] },
      { path: '/api/v1/risks', method: 'POST', body: {}, expectedStatuses: [400] },
      // Wrong types
      { path: '/api/v1/tasks', method: 'POST', body: { projectId: 123, title: ['array'], dueDate: 999 }, expectedStatuses: [400] },
      { path: '/api/v1/resources', method: 'POST', body: { userId: 'user-vikram', weeklyCapacityHours: 'forty', allocatedHours: -5 }, expectedStatuses: [400] },
      // Oversized strings
      { path: '/api/v1/tasks', method: 'POST', body: { projectId: 'proj-planner', title: 'A'.repeat(250), dueDate: '2027-02-01' }, expectedStatuses: [400] },
      { path: '/api/v1/tasks/task-pln-2/comments', method: 'POST', body: { body: 'x'.repeat(2500) }, expectedStatuses: [400] },
      // Unknown IDs
      { path: '/api/v1/tasks/nonexistent-task/move', method: 'POST', body: { targetColumnId: 'board-planner-todo' }, expectedStatuses: [404] },
      { path: '/api/v1/projects/nonexistent-proj/status', method: 'POST', body: { status: 'at_risk' }, expectedStatuses: [404] },
      // Cross-tenant spoof attempt
      { path: '/api/v1/tasks', method: 'POST', body: { projectId: 'proj-other-tenant', title: 'Cross tenant', dueDate: '2027-02-01' }, expectedStatuses: [404] },
    ];

    for (const c of cases) {
      const res = await fetch(`${base}${c.path}`, {
        method: c.method,
        headers,
        body: JSON.stringify(c.body),
      });
      assert.ok(
        c.expectedStatuses.includes(res.status),
        `${c.method} ${c.path} returned ${res.status}, expected ${c.expectedStatuses.join('/')}`,
      );
    }
  });
});
