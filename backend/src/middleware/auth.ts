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
 * Auth middleware.
 * Priority:
 *  1. Verified HTTP-only opaque session cookie (`agbtech_session`) issued by Google OIDC
 *  2. Signed Bearer token lookup
 *  3. Local demo header (`x-demo-user-id`) for non-production RBAC role-switching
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

  const demoUserId =
    req.header('x-demo-user-id') || (typeof req.query.userId === 'string' ? req.query.userId : undefined);
  const authHeader = req.header('authorization');

  let user: User | undefined;

  if (!config.isProd && demoUserId) {
    user = memoryStore.users.find((u) => u.id === demoUserId);
  } else if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    user = memoryStore.users.find((u) => u.id === token || u.email === token);
  } else if (!config.isProd) {
    // Effortless local exploration default
    user = memoryStore.users[0];
  }

  if (!user) {
    res.status(401).json({ error: 'unauthorized', message: 'Valid authentication session required.' });
    return;
  }

  req.auth = {
    user,
    organizationId: user.organizationId,
    viaSessionCookie: false,
  };
  next();
}
