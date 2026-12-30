import assert from 'node:assert/strict';
import test from 'node:test';
import { createSession, exportSessions, getActiveSessionFromToken, hydrateSessions } from '../auth/sessions.js';
import { memoryStore } from './memoryStore.js';
import { toDeterministicUuid } from './postgresPersistence.js';

test('toDeterministicUuid maps slug IDs deterministically and preserves valid UUIDs', () => {
  const u1 = toDeterministicUuid('proj-planner');
  const u2 = toDeterministicUuid('proj-planner');
  const u3 = toDeterministicUuid('org-agbtech');
  assert.equal(u1, u2);
  assert.notEqual(u1, u3);
  assert.match(u1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);

  const valid = '11111111-1111-4111-8111-111111111111';
  assert.equal(toDeterministicUuid(valid), valid);
});

test('memoryStore exportSnapshot / hydrateSnapshot round-trips Maps, Sets, and tasks', () => {
  memoryStore.rolePermissionOverrides.set('guest', ['project:read']);
  memoryStore.webhookDeliveries.add('github:deliv-roundtrip');
  const snap = JSON.parse(JSON.stringify(memoryStore.exportSnapshot()));

  memoryStore.rolePermissionOverrides.delete('guest');
  memoryStore.webhookDeliveries.delete('github:deliv-roundtrip');
  assert.equal(memoryStore.rolePermissionOverrides.has('guest'), false);
  assert.equal(memoryStore.webhookDeliveries.has('github:deliv-roundtrip'), false);

  memoryStore.hydrateSnapshot(snap);
  assert.deepEqual(memoryStore.rolePermissionOverrides.get('guest'), ['project:read']);
  assert.equal(memoryStore.webhookDeliveries.has('github:deliv-roundtrip'), true);

  // Clean up test mutations
  memoryStore.rolePermissionOverrides.delete('guest');
  memoryStore.webhookDeliveries.delete('github:deliv-roundtrip');
});

test('session exportSessions / hydrateSessions restores active sessions', () => {
  const { rawToken, session } = createSession('user-ananya', memoryStore.organization.id);
  const exported = exportSessions().filter((s) => s.tokenHash === session.tokenHash);
  assert.equal(exported.length, 1);

  hydrateSessions(exported);
  const active = getActiveSessionFromToken(rawToken);
  assert.ok(active);
  assert.equal(active.userId, 'user-ananya');
});
