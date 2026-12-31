import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { loadConfig, validateProductionConfig } from '../config.js';
import { buildGithubPersonalOAuthUrl, signGithubAppJwt } from './githubAppAuth.js';
import { isRateLimitBackedOff } from './githubPoller.js';

test('Phase 8: production config requires dedicated TOKEN_ENCRYPTION_KEY and GITHUB_WEBHOOK_SECRET', () => {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    JWT_SECRET: 'a'.repeat(48),
    WEBHOOK_SIGNING_SECRET: 'b'.repeat(32),
    GOOGLE_CLIENT_ID: 'client-id',
  };
  const errors = validateProductionConfig(loadConfig(env), env);
  assert.ok(errors.some((e) => e.includes('TOKEN_ENCRYPTION_KEY')));
  assert.ok(errors.some((e) => e.includes('GITHUB_WEBHOOK_SECRET')));

  const sameAsJwt: NodeJS.ProcessEnv = {
    ...env,
    TOKEN_ENCRYPTION_KEY: env.JWT_SECRET,
    GITHUB_WEBHOOK_SECRET: 'd'.repeat(32),
  };
  assert.ok(validateProductionConfig(loadConfig(sameAsJwt), sameAsJwt).some((e) => e.includes('distinct from JWT_SECRET')));
});

test('Phase 8: GitHub App JWT signs RS256 token and personal OAuth uses read:project scope', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const jwt = signGithubAppJwt({ appId: '12345', privateKeyPem: pem, nowSec: 1_700_000_000 });
  const [h, p, s] = jwt.split('.');
  assert.ok(h && p && s);
  assert.equal(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')), true);
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as { iss: string; iat: number; exp: number };
  assert.equal(claims.iss, '12345');
  assert.equal(claims.exp - claims.iat, 600);

  const url = new URL(buildGithubPersonalOAuthUrl({ clientId: 'gh_cid', redirectUri: 'https://example.com/cb', state: 'st1' }));
  assert.equal(url.searchParams.get('scope'), 'read:project');
});

test('Phase 8: rate-limit backoff pauses polling when quota is near zero until reset', () => {
  const now = Date.parse('2026-12-30T10:00:00Z');
  assert.equal(isRateLimitBackedOff({ rateRemaining: 10, rateResetAt: '2026-12-30T10:15:00Z' }, now), true);
  assert.equal(isRateLimitBackedOff({ rateRemaining: 10, rateResetAt: '2026-12-30T09:59:00Z' }, now), false);
  assert.equal(isRateLimitBackedOff({ rateRemaining: 4500, rateResetAt: '2026-12-30T10:15:00Z' }, now), false);
});
