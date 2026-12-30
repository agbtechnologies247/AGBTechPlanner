import { Router } from 'express';
import { z } from 'zod';
import {
  buildGoogleAuthorizationUrl,
  exchangeCodeForTokens,
  resolveOrProvisionGoogleUser,
  verifyGoogleIdToken,
} from '../auth/googleOidc.js';
import {
  OAUTH_STATE_COOKIE,
  clearOAuthStateCookie,
  clearSessionCookie,
  consumeOAuthTransaction,
  createOAuthTransaction,
  createSession,
  getActiveSessionFromToken,
  parseCookie,
  revokeAllUserSessions,
  revokeSessionToken,
  sanitizeRedirectPath,
  setOAuthStateCookie,
  setSessionCookie,
} from '../auth/sessions.js';
import { config, isGoogleAuthConfigured, isGoogleOneTapConfigured, isSuperAdminEmail } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';
import { persistToPostgres } from '../store/postgresPersistence.js';

export const authRouter = Router();

function redirectWithError(res: Parameters<Parameters<typeof authRouter.get>[1]>[1], errorCode: string, nextPath = '/login') {
  const url = new URL(nextPath, config.frontendUrl);
  url.searchParams.set('error', errorCode);
  res.redirect(302, url.toString());
}

/**
 * GET /api/v1/auth/me
 * Returns active authenticated session user (if any) and Google OAuth readiness.
 */
authRouter.get('/me', (req, res) => {
  const rawToken = parseCookie(req, config.sessionCookieName);
  const session = getActiveSessionFromToken(rawToken);
  const user = session ? memoryStore.users.find((u) => u.id === session.userId) : null;

  res.json({
    authenticated: Boolean(user && session),
    demoMode: config.demoMode,
    googleConfigured: isGoogleAuthConfigured(),
    googleOneTapConfigured: isGoogleOneTapConfigured(),
    googleClientId: config.googleClientId || null,
    user: user
      ? {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          initials: user.initials,
          avatarUrl: user.avatarUrl ?? null,
          defaultRole: user.defaultRole,
          isGuest: user.isGuest,
          isSuperAdmin: isSuperAdminEmail(user.email),
          organizationId: user.organizationId,
          emailVerified: Boolean(user.emailVerified),
          googleLinked: Boolean(user.googleSub),
        }
      : null,
    organization: user
      ? {
          id: memoryStore.organization.id,
          slug: memoryStore.organization.slug,
          name: memoryStore.organization.name,
          currency: memoryStore.organization.currency,
          ssoEnforced: memoryStore.organization.ssoEnforced,
          planTier: memoryStore.organization.planTier,
        }
      : null,
  });
});

/**
 * GET /api/v1/auth/google/start?redirect=/
 * Initiates Authorization Code Flow with PKCE (S256), CSRF `state`, and OIDC `nonce`.
 */
authRouter.get('/google/start', (req, res) => {
  if (!isGoogleAuthConfigured()) {
    return redirectWithError(res, 'google_not_configured', '/login');
  }

  const redirectTo = sanitizeRedirectPath(req.query.redirect);
  const loginHint = typeof req.query.login_hint === 'string' ? req.query.login_hint : undefined;
  const { state, nonce, codeChallenge } = createOAuthTransaction(redirectTo);

  setOAuthStateCookie(res, state);
  const authUrl = buildGoogleAuthorizationUrl({ state, nonce, codeChallenge, loginHint });
  res.redirect(302, authUrl);
});

/**
 * GET /api/v1/auth/google/callback?code=&state=&error=
 * Handles Google callback: verifies CSRF state cookie + single-use transaction,
 * exchanges code + PKCE verifier server-side, verifies RS256 ID token + nonce,
 * links/provisions user, and sets HttpOnly Secure SameSite=Lax session cookie.
 */
authRouter.get('/google/callback', async (req, res) => {
  const oauthError = typeof req.query.error === 'string' ? req.query.error : undefined;
  const code = typeof req.query.code === 'string' ? req.query.code : undefined;
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;
  const stateCookie = parseCookie(req, OAUTH_STATE_COOKIE);
  clearOAuthStateCookie(res);

  if (oauthError) {
    return redirectWithError(res, oauthError === 'access_denied' ? 'cancelled' : 'oauth_error', '/login');
  }

  if (!code || !state || !stateCookie || state !== stateCookie) {
    return redirectWithError(res, 'invalid_state', '/login');
  }

  const tx = consumeOAuthTransaction(state);
  if (!tx) {
    return redirectWithError(res, 'invalid_state', '/login');
  }

  try {
    const tokens = await exchangeCodeForTokens({ code, codeVerifier: tx.codeVerifier });
    const claims = await verifyGoogleIdToken(tokens.id_token, tx.nonce);
    const result = resolveOrProvisionGoogleUser(claims);

    if (result.error) {
      return redirectWithError(res, result.error, '/login');
    }

    const { rawToken } = createSession(result.user.id, result.user.organizationId, {
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
    });
    await persistToPostgres();
    setSessionCookie(res, rawToken);

    const dest = new URL(tx.redirectTo, config.frontendUrl);
    if (result.outcome === 'created_new') {
      dest.searchParams.set('welcome', '1');
    }
    res.redirect(302, dest.toString());
  } catch (err) {
    console.error('[Google OAuth callback error]', err);
    return redirectWithError(res, 'verification_failed', '/login');
  }
});

/**
 * POST /api/v1/auth/google/token
 * Optional server-side endpoint for verifying a Google ID token directly (GIS One Tap / mobile).
 */
authRouter.post('/google/token', async (req, res) => {
  if (!isGoogleOneTapConfigured()) {
    res.status(503).json({ error: 'google_not_configured', message: 'Set GOOGLE_CLIENT_ID in backend/.env.' });
    return;
  }

  const parsed = z.object({ idToken: z.string().min(20), nonce: z.string().optional() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error', message: 'Valid idToken is required.' });
    return;
  }

  try {
    const claims = await verifyGoogleIdToken(parsed.data.idToken, parsed.data.nonce);
    const result = resolveOrProvisionGoogleUser(claims);
    if (result.error) {
      const message =
        result.error === 'signup_restricted'
          ? 'Sign-up is restricted to invited emails or approved domains.'
          : 'Account domain is not permitted for this workspace.';
      res.status(403).json({ error: result.error, message });
      return;
    }

    const { rawToken } = createSession(result.user.id, result.user.organizationId, {
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
    });
    setSessionCookie(res, rawToken);
    res.json({
      authenticated: true,
      outcome: result.outcome,
      user: {
        id: result.user.id,
        email: result.user.email,
        fullName: result.user.fullName,
        initials: result.user.initials,
        avatarUrl: result.user.avatarUrl ?? null,
        defaultRole: result.user.defaultRole,
        isGuest: result.user.isGuest,
        isSuperAdmin: isSuperAdminEmail(result.user.email),
        organizationId: result.user.organizationId,
      },
    });
  } catch (err) {
    res.status(401).json({
      error: 'invalid_google_token',
      message: err instanceof Error ? err.message : 'ID token verification failed',
    });
  }
});

/**
 * POST /api/v1/auth/logout
 * Revokes the current opaque session server-side and clears the HttpOnly cookie.
 */
authRouter.post('/logout', (req, res) => {
  const rawToken = parseCookie(req, config.sessionCookieName);
  const session = getActiveSessionFromToken(rawToken);
  if (session) {
    const user = memoryStore.users.find((u) => u.id === session.userId);
    if (user) {
      memoryStore.appendAudit(user.id, user.defaultRole, 'auth.logout', 'org', user.organizationId, `${user.email} signed out.`);
    }
  }
  revokeSessionToken(rawToken);
  clearSessionCookie(res);
  res.json({ ok: true });
});

/**
 * POST /api/v1/auth/logout-all
 * Revokes every active session belonging to the signed-in user.
 */
authRouter.post('/logout-all', (req, res) => {
  const rawToken = parseCookie(req, config.sessionCookieName);
  const session = getActiveSessionFromToken(rawToken);
  if (!session) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  const revokedCount = revokeAllUserSessions(session.userId);
  clearSessionCookie(res);
  res.json({ ok: true, revokedCount });
});
