import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { canEmailSignIn, isEmailDomainAllowed, resolveOrProvisionGoogleUser } from './googleOidc.js';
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
import { loadConfig } from '../config.js';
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

test('Google signup restriction fails closed unless invited, domain-allowed, or explicitly open', () => {
  const strictCfg = loadConfig({ NODE_ENV: 'production' });
  assert.equal(canEmailSignIn('stranger@gmail.com', { cfg: strictCfg }).allowed, false);
  assert.equal(canEmailSignIn('stranger@gmail.com', { cfg: strictCfg }).error, 'signup_restricted');

  const domainCfg = loadConfig({ NODE_ENV: 'production', ALLOWED_EMAIL_DOMAINS: 'corp.example' });
  assert.equal(canEmailSignIn('alice@corp.example', { cfg: domainCfg }).allowed, true);
  assert.equal(canEmailSignIn('bob@other.example', { cfg: domainCfg }).error, 'domain_restricted');

  const inviteCfg = loadConfig({ NODE_ENV: 'production', INVITED_EMAILS: 'contractor@partner.example' });
  assert.equal(canEmailSignIn('contractor@partner.example', { cfg: inviteCfg }).allowed, true);
  assert.equal(canEmailSignIn('other@partner.example', { cfg: inviteCfg }).allowed, false);

  const openCfg = loadConfig({ NODE_ENV: 'development', ALLOW_OPEN_SIGNUP: 'true' });
  assert.equal(canEmailSignIn('anyone@gmail.com', { cfg: openCfg }).allowed, true);
});

test('Google account linking maps existing verified email by google_sub & provisions new users', () => {
  const cfg = loadConfig({
    NODE_ENV: 'test',
    SUPER_ADMIN_EMAILS: 'owner@example.test',
    ALLOW_OPEN_SIGNUP: 'true',
  });

  const link = resolveOrProvisionGoogleUser(
    {
      sub: 'google-sub-priya-12345',
      email: 'priya.nair@agbtech.in',
      email_verified: true,
      name: 'Priya Nair',
    },
    cfg,
  );
  assert.equal(link.outcome, 'linked_existing');
  assert.equal(link.user.id, 'user-priya');
  assert.equal(link.user.googleSub, 'google-sub-priya-12345');

  // Subsequent login hits fast google_sub path
  const repeat = resolveOrProvisionGoogleUser(
    {
      sub: 'google-sub-priya-12345',
      email: 'priya.nair@agbtech.in',
      email_verified: true,
    },
    cfg,
  );
  assert.equal(repeat.outcome, 'signed_in');
  assert.equal(repeat.user.id, 'user-priya');

  // New verified non-admin user MUST default to least-privilege 'guest'
  const created = resolveOrProvisionGoogleUser(
    {
      sub: 'google-sub-brand-new-999',
      email: 'new.founder@startup.in',
      email_verified: true,
      name: 'Arjun Verma',
    },
    cfg,
  );
  assert.equal(created.outcome, 'created_new');
  assert.equal(created.user.defaultRole, 'guest');
  assert.equal(created.user.isGuest, true);
  assert.equal(memoryStore.users.some((u) => u.googleSub === 'google-sub-brand-new-999'), true);

  // Super Admin comes strictly from SUPER_ADMIN_EMAILS (no hardcoded default)
  const superAdmin = resolveOrProvisionGoogleUser(
    {
      sub: 'google-sub-configured-super',
      email: 'owner@example.test',
      email_verified: true,
      name: 'Configured Super',
    },
    cfg,
  );
  assert.equal(superAdmin.user.defaultRole, 'org_admin');
  assert.equal(superAdmin.user.isGuest, false);

  // Without SUPER_ADMIN_EMAILS configured, no email gets automatic org_admin
  const noSuperCfg = loadConfig({ NODE_ENV: 'test', ALLOW_OPEN_SIGNUP: 'true' });
  const regular = resolveOrProvisionGoogleUser(
    {
      sub: 'google-sub-no-super-default',
      email: 'somebody@example.test',
      email_verified: true,
      name: 'Regular User',
    },
    noSuperCfg,
  );
  assert.equal(regular.user.defaultRole, 'guest');
  assert.equal(regular.user.isGuest, true);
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
