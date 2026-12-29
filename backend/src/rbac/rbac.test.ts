import assert from 'node:assert/strict';
import test from 'node:test';
import { compareRanks, initialRank, rankBetween } from '../lexorank.js';
import { evaluatePermission } from './policyEngine.js';
import { memoryStore } from '../store/memoryStore.js';
import { ORG_ID } from '../store/seedData.js';

test('LexoRank fractional indexing preserves strict ordering without renumbering', () => {
  const first = initialRank(0);
  const second = initialRank(1);
  const mid = rankBetween(first, second);
  const mid2 = rankBetween(first, mid);

  assert.equal(compareRanks(first, mid) < 0, true);
  assert.equal(compareRanks(mid, second) < 0, true);
  assert.equal(compareRanks(first, mid2) < 0, true);
  assert.equal(compareRanks(mid2, mid) < 0, true);
});

test('Org Admin has full access across all portfolios and projects', () => {
  const decision = evaluatePermission({
    userId: 'user-ananya',
    action: 'org:manage_billing',
    targetScope: 'org',
    targetId: ORG_ID,
    scopeChain: { orgId: ORG_ID },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
  });
  assert.equal(decision.allowed, true);
  assert.equal(decision.matchedRole, 'org_admin');
});

test('Unassigned project stays hidden from Project Manager without portfolio/org role', () => {
  // Priya manages UPI & Pulse, NOT Vault
  const decision = evaluatePermission({
    userId: 'user-priya',
    action: 'project:read',
    targetScope: 'project',
    targetId: 'proj-vault',
    scopeChain: { orgId: ORG_ID, portfolioId: 'pf-platform', projectId: 'proj-vault' },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.matchedRule, 'default_deny');
});

test('Explicit DENY override beats role grant (SOC2 task:delete block for Vikram on Vault)', () => {
  const decision = evaluatePermission({
    userId: 'user-vikram',
    action: 'task:delete',
    targetScope: 'task',
    targetId: 'task-vault-1',
    scopeChain: { orgId: ORG_ID, portfolioId: 'pf-platform', projectId: 'proj-vault', boardId: 'board-vault', taskId: 'task-vault-1' },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.matchedRule, 'explicit_deny');
});

test('Separation of Duties prevents self-approval of gated task review', () => {
  const selfApprove = evaluatePermission({
    userId: 'user-priya',
    action: 'task:approve_review',
    targetScope: 'task',
    targetId: 'task-upi-3',
    scopeChain: { orgId: ORG_ID, portfolioId: 'pf-core', projectId: 'proj-upi', taskId: 'task-upi-3' },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
    resourceAuthorId: 'user-rohan',
    resourceAssigneeId: 'user-priya',
  });
  assert.equal(selfApprove.allowed, false);
  assert.equal(selfApprove.matchedRule, 'separation_of_duties');

  const peerApprove = evaluatePermission({
    userId: 'user-meera',
    action: 'task:approve_review',
    targetScope: 'task',
    targetId: 'task-upi-3',
    scopeChain: { orgId: ORG_ID, portfolioId: 'pf-core', projectId: 'proj-upi', taskId: 'task-upi-3' },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
    resourceAuthorId: 'user-rohan',
    resourceAssigneeId: 'user-priya',
  });
  assert.equal(peerApprove.allowed, true);
});

test('Guest can ONLY view explicitly shared project and NEVER org directory or unrelated boards', () => {
  const sharedRead = evaluatePermission({
    userId: 'user-ext-dev',
    isGuest: true,
    action: 'project:read',
    targetScope: 'project',
    targetId: 'proj-upi',
    scopeChain: { orgId: ORG_ID, portfolioId: 'pf-core', projectId: 'proj-upi' },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
  });
  assert.equal(sharedRead.allowed, true);

  const unrelatedRead = evaluatePermission({
    userId: 'user-ext-dev',
    isGuest: true,
    action: 'project:read',
    targetScope: 'project',
    targetId: 'proj-vault',
    scopeChain: { orgId: ORG_ID, portfolioId: 'pf-platform', projectId: 'proj-vault' },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
  });
  assert.equal(unrelatedRead.allowed, false);

  const orgDir = evaluatePermission({
    userId: 'user-ext-dev',
    isGuest: true,
    action: 'org:read_directory',
    targetScope: 'org',
    targetId: ORG_ID,
    scopeChain: { orgId: ORG_ID },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
  });
  assert.equal(orgDir.allowed, false);
});

test('Resource Manager can edit resource capacity without altering Kanban boards', () => {
  const editRes = evaluatePermission({
    userId: 'user-neha',
    action: 'resource:edit',
    targetScope: 'org',
    targetId: ORG_ID,
    scopeChain: { orgId: ORG_ID },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
  });
  assert.equal(editRes.allowed, true);

  const configBoard = evaluatePermission({
    userId: 'user-neha',
    action: 'board:configure',
    targetScope: 'board',
    targetId: 'board-upi',
    scopeChain: { orgId: ORG_ID, portfolioId: 'pf-core', projectId: 'proj-upi', boardId: 'board-upi' },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
  });
  assert.equal(configBoard.allowed, false);
});
