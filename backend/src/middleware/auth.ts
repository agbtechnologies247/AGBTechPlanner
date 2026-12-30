import type { NextFunction, Request, Response } from 'express';
import { getActiveSessionFromToken, parseCookie } from '../auth/sessions.js';
import { config } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';
import type { User } from '../types.js';

export interface AuthenticatedRequest extends Request {
  auth?: {
    user: User;
    organizationId: string;
    viaSessionCookie: boolean;
  };
}

/**
 * Strict session-only authentication middleware.
 *
 * Production & non-demo mode:
 *  - Accepts ONLY a valid, non-revoked HTTP-only opaque session cookie (`agbtech_session`).
 *  - NEVER accepts `Authorization: Bearer <user id or email>`, `x-demo-user-id`, or `?userId=`.
 *
 * Explicit Demo Mode (`DEMO_MODE=true` AND `NODE_ENV !== 'production'`):
 *  - Allows `x-demo-user-id`, `?userId=`, or the first seed user fallback for local demos.
 */
export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const cookieToken = parseCookie(req, config.sessionCookieName);
  if (cookieToken) {
    const session = getActiveSessionFromToken(cookieToken);
    if (session) {
      const user = memoryStore.users.find((u) => u.id === session.userId);
      if (user) {
        req.auth = { user, organizationId: session.organizationId, viaSessionCookie: true };
        next();
        return;
      }
    }
  }

  // Demo helpers are strictly gated on explicit DEMO_MODE=true AND non-production
  if (config.demoMode && !config.isProd) {
    const demoUserId =
      req.header('x-demo-user-id') || (typeof req.query.userId === 'string' ? req.query.userId : undefined);
    const user = demoUserId
      ? memoryStore.users.find((u) => u.id === demoUserId)
      : memoryStore.users[0];

    if (user) {
      req.auth = { user, organizationId: user.organizationId, viaSessionCookie: false };
      next();
      return;
    }
  }

  res.status(401).json({
    error: 'unauthorized',
    message: 'Valid authentication session required.',
  });
}
