import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { config } from '../config.js';

export interface OAuthTransaction {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectTo: string;
  expiresAt: number;
  consumedAt?: number;
}

export interface UserSession {
  id: string;
  tokenHash: string;
  userId: string;
  organizationId: string;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
  expiresAt: number;
  revokedAt?: number;
}

const oauthTransactions = new Map<string, OAuthTransaction>();
const sessionsByHash = new Map<string, UserSession>();

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Generates PKCE code_verifier (RFC 7636) and S256 code_challenge.
 */
export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

/**
 * Prevents open-redirect attacks by permitting only relative in-app paths.
 */
export function sanitizeRedirectPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  return trimmed;
}

/**
 * Creates a short-lived (10 min), single-use OAuth transaction storing state, nonce, and PKCE verifier.
 */
export function createOAuthTransaction(redirectToRaw?: unknown): {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
  redirectTo: string;
} {
  const state = base64Url(crypto.randomBytes(24));
  const nonce = base64Url(crypto.randomBytes(24));
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const redirectTo = sanitizeRedirectPath(redirectToRaw);

  oauthTransactions.set(state, {
    state,
    nonce,
    codeVerifier,
    redirectTo,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  // Best-effort cleanup of stale transactions
  const now = Date.now();
  for (const [key, tx] of oauthTransactions) {
    if (tx.expiresAt <= now || tx.consumedAt) {
      oauthTransactions.delete(key);
    }
  }

  return { state, nonce, codeVerifier, codeChallenge, redirectTo };
}

/**
 * Atomically validates & consumes an OAuth state token (prevents CSRF & replay attacks).
 */
export function consumeOAuthTransaction(state: string): OAuthTransaction | null {
  const tx = oauthTransactions.get(state);
  if (!tx) return null;
  if (tx.consumedAt || tx.expiresAt <= Date.now()) {
    oauthTransactions.delete(state);
    return null;
  }
  tx.consumedAt = Date.now();
  oauthTransactions.delete(state);
  return tx;
}

/**
 * Issues an opaque session token; only its SHA-256 hash is stored server-side.
 */
export function createSession(
  userId: string,
  organizationId: string,
  meta?: { ipAddress?: string; userAgent?: string },
): { rawToken: string; session: UserSession } {
  const rawToken = base64Url(crypto.randomBytes(32));
  const tokenHash = sha256(rawToken);
  const session: UserSession = {
    id: `sess-${crypto.randomUUID().slice(0, 8)}`,
    tokenHash,
    userId,
    organizationId,
    ipAddress: meta?.ipAddress,
    userAgent: meta?.userAgent,
    createdAt: new Date().toISOString(),
    expiresAt: Date.now() + config.sessionTtlMs,
  };
  sessionsByHash.set(tokenHash, session);
  return { rawToken, session };
}

export function getActiveSessionFromToken(rawToken?: string | null): UserSession | null {
  if (!rawToken) return null;
  const session = sessionsByHash.get(sha256(rawToken));
  if (!session) return null;
  if (session.revokedAt || session.expiresAt <= Date.now()) return null;
  return session;
}

export function revokeSessionToken(rawToken?: string | null): boolean {
  if (!rawToken) return false;
  const session = sessionsByHash.get(sha256(rawToken));
  if (!session) return false;
  session.revokedAt = Date.now();
  return true;
}

export function revokeAllUserSessions(userId: string): number {
  let count = 0;
  for (const session of sessionsByHash.values()) {
    if (session.userId === userId && !session.revokedAt) {
      session.revokedAt = Date.now();
      count++;
    }
  }
  return count;
}

export function exportSessions(): UserSession[] {
  return Array.from(sessionsByHash.values()).map((s) => ({ ...s }));
}

export function hydrateSessions(list: UserSession[]): void {
  const now = Date.now();
  for (const s of list) {
    if (!s?.tokenHash || s.expiresAt <= now) continue;
    sessionsByHash.set(s.tokenHash, { ...s });
  }
}

/**
 * Minimal RFC 6265 cookie parser (zero external dependency).
 */
export function parseCookie(req: Request, name: string): string | null {
  const header = req.header('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function setSessionCookie(res: Response, rawToken: string): void {
  res.cookie(config.sessionCookieName, rawToken, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'lax',
    maxAge: config.sessionTtlMs,
    path: '/',
    domain: config.cookieDomain,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(config.sessionCookieName, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'lax',
    path: '/',
    domain: config.cookieDomain,
  });
}

export const OAUTH_STATE_COOKIE = 'agbtech_oauth_state';

export function setOAuthStateCookie(res: Response, state: string): void {
  res.cookie(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'lax',
    maxAge: 10 * 60 * 1000,
    path: '/api/v1/auth/google',
  });
}

export function clearOAuthStateCookie(res: Response): void {
  res.clearCookie(OAUTH_STATE_COOKIE, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'lax',
    path: '/api/v1/auth/google',
  });
}
