import crypto from 'node:crypto';
import { config, isEmailInvited, isSuperAdminEmail, type RuntimeConfig } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';
import type { User } from '../types.js';

export interface GoogleIdTokenClaims {
  iss: string;
  aud: string;
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  picture?: string;
  hd?: string; // Google Workspace hosted domain
  nonce?: string;
  exp: number;
  iat: number;
}

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  n: string;
  e: string;
}

let cachedJwks: { keys: JwkKey[]; expiresAt: number } | null = null;

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export function buildGoogleAuthorizationUrl(params: {
  state: string;
  nonce: string;
  codeChallenge: string;
  loginHint?: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', config.googleClientId);
  url.searchParams.set('redirect_uri', config.googleRedirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  if (params.loginHint) {
    url.searchParams.set('login_hint', params.loginHint);
  }
  // Optional hosted-domain hint for workspace-restricted tenants
  if (config.allowedEmailDomains.length === 1) {
    url.searchParams.set('hd', config.allowedEmailDomains[0]);
  }
  return url.toString();
}

/**
 * Exchanges authorization code + PKCE verifier + client secret server-side.
 * GOOGLE_CLIENT_SECRET never touches the browser.
 */
export async function exchangeCodeForTokens(params: {
  code: string;
  codeVerifier: string;
}): Promise<{ id_token: string; access_token?: string; expires_in?: number }> {
  const body = new URLSearchParams({
    client_id: config.googleClientId,
    client_secret: config.googleClientSecret,
    code: params.code,
    code_verifier: params.codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: config.googleRedirectUri,
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google token exchange failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { id_token?: string; access_token?: string; expires_in?: number };
  if (!data.id_token) {
    throw new Error('Google token response did not contain id_token');
  }
  return { id_token: data.id_token, access_token: data.access_token, expires_in: data.expires_in };
}

async function fetchGoogleJwks(): Promise<JwkKey[]> {
  if (cachedJwks && cachedJwks.expiresAt > Date.now()) {
    return cachedJwks.keys;
  }
  const res = await fetch(GOOGLE_JWKS_ENDPOINT);
  if (!res.ok) {
    throw new Error(`Failed to fetch Google JWKS (${res.status})`);
  }
  const data = (await res.json()) as { keys: JwkKey[] };
  cachedJwks = {
    keys: data.keys,
    expiresAt: Date.now() + 60 * 60 * 1000, // cache 1h
  };
  return data.keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const buf = Buffer.from(padded, 'base64');
  return JSON.parse(buf.toString('utf8')) as T;
}

/**
 * Cryptographically verifies a Google OIDC ID token using Node's native `crypto`
 * against Google's RS256 JWKS certificates, plus issuer, audience, expiry, nonce,
 * and email_verified checks.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  expectedNonce?: string,
): Promise<GoogleIdTokenClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT ID token');
  }
  const [encodedHeader, encodedPayload, encodedSig] = parts;
  const header = decodeBase64UrlJson<{ alg: string; kid: string }>(encodedHeader);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported ID token algorithm or missing kid');
  }

  const keys = await fetchGoogleJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new Error('No matching Google signing key found for kid');
  }

  const publicKey = crypto.createPublicKey({
    key: { kty: jwk.kty, n: jwk.n, e: jwk.e },
    format: 'jwk',
  });
  const signature = Buffer.from(encodedSig.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const signedContent = Buffer.from(`${encodedHeader}.${encodedPayload}`, 'utf8');
  const verified = crypto.verify('RSA-SHA256', signedContent, publicKey, signature);
  if (!verified) {
    throw new Error('Invalid Google ID token signature');
  }

  const claims = decodeBase64UrlJson<GoogleIdTokenClaims>(encodedPayload);

  if (!VALID_ISSUERS.has(claims.iss)) {
    throw new Error(`Invalid token issuer: ${claims.iss}`);
  }
  if (claims.aud !== config.googleClientId) {
    throw new Error('Token audience does not match GOOGLE_CLIENT_ID');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (claims.exp <= nowSec) {
    throw new Error('Google ID token has expired');
  }
  if (expectedNonce && claims.nonce !== expectedNonce) {
    throw new Error('OIDC nonce mismatch — possible replay attack');
  }
  if (!claims.email || !claims.email_verified) {
    throw new Error('Google account email must be verified');
  }
  if (!claims.sub) {
    throw new Error('Missing Google subject identifier (sub)');
  }

  return claims;
}

export function isEmailDomainAllowed(
  email: string,
  orgAllowedDomains?: string[],
  cfg: RuntimeConfig = config,
): boolean {
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  if (!domain) return false;
  const restrictions =
    orgAllowedDomains && orgAllowedDomains.length > 0
      ? orgAllowedDomains.map((d) => d.toLowerCase())
      : cfg.allowedEmailDomains;
  if (restrictions.length === 0) return true;
  return restrictions.includes(domain);
}

export function canEmailSignIn(
  email: string,
  opts: {
    existingUser?: boolean;
    orgAllowedDomains?: string[];
    cfg?: RuntimeConfig;
  } = {},
): { allowed: boolean; error?: 'domain_restricted' | 'signup_restricted' } {
  const cfg = opts.cfg ?? config;
  const emailLower = email.trim().toLowerCase();
  if (isSuperAdminEmail(emailLower, cfg)) return { allowed: true };
  if (opts.existingUser) return { allowed: true };
  if (isEmailInvited(emailLower, cfg)) return { allowed: true };

  const hasDomainList =
    (opts.orgAllowedDomains && opts.orgAllowedDomains.length > 0) || cfg.allowedEmailDomains.length > 0;
  if (hasDomainList) {
    return isEmailDomainAllowed(emailLower, opts.orgAllowedDomains, cfg)
      ? { allowed: true }
      : { allowed: false, error: 'domain_restricted' };
  }

  if (cfg.allowOpenSignup) return { allowed: true };
  return { allowed: false, error: 'signup_restricted' };
}

/**
 * Maps verified Google claims to a SaaS user:
 *  1. Match by immutable `google_sub`
 *  2. Else link existing verified-email account (sets `google_sub`)
 *  3. Else provision a new user if allowed by SUPER_ADMIN_EMAILS, INVITED_EMAILS,
 *     ALLOWED_EMAIL_DOMAINS, or explicit ALLOW_OPEN_SIGNUP=true
 */
export function resolveOrProvisionGoogleUser(
  claims: {
    sub: string;
    email: string;
    email_verified: boolean;
    name?: string;
    picture?: string;
  },
  cfg: RuntimeConfig = config,
): { user: User; outcome: 'signed_in' | 'linked_existing' | 'created_new'; error?: string } {
  const emailLower = claims.email.toLowerCase();
  const isSuperAdmin = isSuperAdminEmail(emailLower, cfg);
  const existingBySub = memoryStore.users.find((u) => u.googleSub === claims.sub);
  const existingByEmail = memoryStore.users.find((u) => u.email.toLowerCase() === emailLower);

  const accessCheck = canEmailSignIn(emailLower, {
    existingUser: Boolean(existingBySub || existingByEmail),
    orgAllowedDomains: memoryStore.organization.allowedEmailDomains,
    cfg,
  });
  if (!accessCheck.allowed) {
    return {
      user: null as unknown as User,
      outcome: 'signed_in',
      error: accessCheck.error ?? 'signup_restricted',
    };
  }

  // 1. Existing user mapped by google_sub
  const bySub = existingBySub;
  if (bySub) {
    bySub.lastLoginAt = new Date().toISOString();
    bySub.avatarUrl = claims.picture ?? bySub.avatarUrl ?? null;
    if (isSuperAdmin) {
      bySub.defaultRole = 'org_admin';
      bySub.isGuest = false;
      bySub.title = 'Super Admin · Org Admin';
      const hasOrgAdmin = memoryStore.roleBindings.some(
        (b) => b.userId === bySub.id && b.roleKey === 'org_admin' && b.scopeType === 'org',
      );
      if (!hasOrgAdmin) {
        memoryStore.roleBindings.push({
          id: `rb-super-${crypto.randomUUID().slice(0, 6)}`,
          organizationId: bySub.organizationId,
          userId: bySub.id,
          roleKey: 'org_admin',
          scopeType: 'org',
          scopeId: bySub.organizationId,
          grantedBy: 'system',
          createdAt: new Date().toISOString(),
        });
      }
    }
    memoryStore.appendAudit(bySub.id, bySub.defaultRole, 'auth.google.login', 'org', bySub.organizationId, `${bySub.email} signed in via Google.`);
    return { user: bySub, outcome: 'signed_in' };
  }

  // 2. Link existing account if email matches & is verified
  const byEmail = existingByEmail;
  if (byEmail) {
    if (!claims.email_verified) {
      return { user: null as unknown as User, outcome: 'signed_in', error: 'email_unverified' };
    }
    byEmail.googleSub = claims.sub;
    byEmail.emailVerified = true;
    byEmail.avatarUrl = claims.picture ?? byEmail.avatarUrl ?? null;
    byEmail.lastLoginAt = new Date().toISOString();
    if (isSuperAdmin) {
      byEmail.defaultRole = 'org_admin';
      byEmail.isGuest = false;
      byEmail.title = 'Super Admin · Org Admin';
      const hasOrgAdmin = memoryStore.roleBindings.some(
        (b) => b.userId === byEmail.id && b.roleKey === 'org_admin' && b.scopeType === 'org',
      );
      if (!hasOrgAdmin) {
        memoryStore.roleBindings.push({
          id: `rb-super-${crypto.randomUUID().slice(0, 6)}`,
          organizationId: byEmail.organizationId,
          userId: byEmail.id,
          roleKey: 'org_admin',
          scopeType: 'org',
          scopeId: byEmail.organizationId,
          grantedBy: 'system',
          createdAt: new Date().toISOString(),
        });
      }
    }
    memoryStore.appendAudit(
      byEmail.id,
      byEmail.defaultRole,
      'auth.google.linked',
      'org',
      byEmail.organizationId,
      `Linked Google account (${claims.sub.slice(0, 8)}…) to existing user ${byEmail.email}.`,
    );
    return { user: byEmail, outcome: 'linked_existing' };
  }

  // 3. Provision new user:
  //    - SUPER_ADMIN_EMAILS -> full Org Admin
  //    - Everyone else -> strictly LEAST-PRIVILEGE 'guest' until Admin promotes them!
  const displayName = claims.name?.trim() || emailLower.split('@')[0];
  const initials = displayName
    .split(/\s+/)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 2) || 'GU';
  const newUserId = `user-g-${crypto.randomUUID().slice(0, 8)}`;

  const newUser: User = {
    id: newUserId,
    organizationId: memoryStore.organization.id,
    email: emailLower,
    fullName: displayName,
    initials,
    title: isSuperAdmin ? 'Super Admin · Org Admin' : 'Guest (Pending Role Assignment)',
    department: isSuperAdmin ? 'Executive' : 'External / New',
    isGuest: !isSuperAdmin,
    defaultRole: isSuperAdmin ? 'org_admin' : 'guest',
    googleSub: claims.sub,
    emailVerified: true,
    avatarUrl: claims.picture ?? null,
    lastLoginAt: new Date().toISOString(),
  };

  memoryStore.users.push(newUser);
  if (isSuperAdmin) {
    memoryStore.roleBindings.push({
      id: `rb-g-${crypto.randomUUID().slice(0, 6)}`,
      organizationId: memoryStore.organization.id,
      userId: newUserId,
      roleKey: 'org_admin',
      scopeType: 'org',
      scopeId: memoryStore.organization.id,
      grantedBy: 'system',
      createdAt: new Date().toISOString(),
    });
  }
  memoryStore.appendAudit(
    newUserId,
    newUser.defaultRole,
    'auth.google.provisioned',
    'org',
    memoryStore.organization.id,
    `Provisioned new account ${newUser.email} with default role '${newUser.defaultRole}' via Google sign-in.`,
  );

  return { user: newUser, outcome: 'created_new' };
}
