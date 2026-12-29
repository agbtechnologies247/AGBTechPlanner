import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { isEmailDomainAllowed, resolveOrProvisionGoogleUser } from './googleOidc.js';
import {
  consumeOAuthTransaction,
  createOAuthTransaction,
  createSession,
  generatePkcePair,
  getActiveSessionFromToken,
  revokeAllUserSessions,
  revokeSessionToken,
  sanitizeRedirectPath,
  sha256,
} from './sessions.js';
import { memoryStore } from '../store/memoryStore.js';

test('PKCE pair generates valid RFC 7636 S256 challenge', () => {
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const expected = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  assert.equal(codeChallenge, expected);
  assert.equal(codeVerifier.length >= 43, true);
});

test('OAuth state transaction is strictly single-use (blocks CSRF & replay)', () => {
  const tx = createOAuthTransaction('/dashboard');
  const first = consumeOAuthTransaction(tx.state);
  assert.ok(first);
  assert.equal(first.redirectTo, '/dashboard');

  const replay = consumeOAuthTransaction(tx.state);
  assert.equal(replay, null);
});

test('Open-redirect sanitizer rejects external URLs and allows relative paths', () => {
  assert.equal(sanitizeRedirectPath('/'), '/');
  assert.equal(sanitizeRedirectPath('/projects?tab=kanban'), '/projects?tab=kanban');
  assert.equal(sanitizeRedirectPath('https://evil.com/phish'), '/');
  assert.equal(sanitizeRedirectPath('//evil.com'), '/');
  assert.equal(sanitizeRedirectPath('/\\evil.com'), '/');
});

test('Allowed-domain restriction enforces workspace SSO policies', () => {
  assert.equal(isEmailDomainAllowed('alice@agbtech.in', ['agbtech.in']), true);
  assert.equal(isEmailDomainAllowed('mallory@gmail.com', ['agbtech.in']), false);
  assert.equal(isEmailDomainAllowed('anyone@gmail.com', []), true);
});

test('Google account linking maps existing verified email by google_sub & provisions new users', () => {
  const link = resolveOrProvisionGoogleUser({
    sub: 'google-sub-priya-12345',
    email: 'priya.nair@agbtech.in',
    email_verified: true,
    name: 'Priya Nair',
  });
  assert.equal(link.outcome, 'linked_existing');
  assert.equal(link.user.id, 'user-priya');
  assert.equal(link.user.googleSub, 'google-sub-priya-12345');

  // Subsequent login hits fast google_sub path
  const repeat = resolveOrProvisionGoogleUser({
    sub: 'google-sub-priya-12345',
    email: 'priya.nair@agbtech.in',
    email_verified: true,
  });
  assert.equal(repeat.outcome, 'signed_in');
  assert.equal(repeat.user.id, 'user-priya');

  // New verified non-admin user MUST default to least-privilege 'guest'
  const created = resolveOrProvisionGoogleUser({
    sub: 'google-sub-brand-new-999',
    email: 'new.founder@startup.in',
    email_verified: true,
    name: 'Arjun Verma',
  });
  assert.equal(created.outcome, 'created_new');
  assert.equal(created.user.defaultRole, 'guest');
  assert.equal(created.user.isGuest, true);
  assert.equal(memoryStore.users.some((u) => u.googleSub === 'google-sub-brand-new-999'), true);

  // Super Admin (shubhampardhi24@gmail.com) ALWAYS receives full org_admin access
  const superAdmin = resolveOrProvisionGoogleUser({
    sub: 'google-sub-shubham-super',
    email: 'shubhampardhi24@gmail.com',
    email_verified: true,
    name: 'Shubham Pardhi',
  });
  assert.equal(superAdmin.user.defaultRole, 'org_admin');
  assert.equal(superAdmin.user.isGuest, false);
});

test('Sessions store only SHA-256 hash and support single + logout-all revocation', () => {
  const { rawToken, session } = createSession('user-ananya', 'org-agbtech');
  assert.notEqual(session.tokenHash, rawToken);
  assert.equal(session.tokenHash, sha256(rawToken));
  assert.ok(getActiveSessionFromToken(rawToken));

  assert.equal(revokeSessionToken(rawToken), true);
  assert.equal(getActiveSessionFromToken(rawToken), null);

  const s1 = createSession('user-rohan', 'org-agbtech');
  const s2 = createSession('user-rohan', 'org-agbtech');
  assert.equal(revokeAllUserSessions('user-rohan'), 2);
  assert.equal(getActiveSessionFromToken(s1.rawToken), null);
  assert.equal(getActiveSessionFromToken(s2.rawToken), null);
});
