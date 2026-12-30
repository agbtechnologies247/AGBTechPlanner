import crypto from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from './auth.js';

interface CachedResponse {
  hash: string;
  statusCode: number;
  body: unknown;
  expiresAt: number;
}

const cache = new Map<string, CachedResponse>();

/**
 * Idempotency-Key middleware for mutating endpoints (POST/PATCH/PUT/DELETE).
 * Keyed strictly on the authenticated organization ID, authenticated user ID,
 * and client-supplied Idempotency-Key (never on untrusted headers like x-org-id).
 */
export function idempotencyGuard(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  const key = req.header('idempotency-key');
  if (!key) {
    next();
    return;
  }

  const orgId = req.auth?.organizationId;
  const userId = req.auth?.user.id;
  if (!orgId || !userId) {
    res.status(401).json({ error: 'unauthorized', message: 'Authentication required for idempotent requests.' });
    return;
  }

  const cacheKey = `${orgId}:${userId}:${key}`;
  const reqHash = crypto
    .createHash('sha256')
    .update(`${req.method}:${req.originalUrl}:${JSON.stringify(req.body ?? {})}`)
    .digest('hex');

  const existing = cache.get(cacheKey);
  if (existing && existing.expiresAt > Date.now()) {
    if (existing.hash !== reqHash) {
      res.status(409).json({
        error: 'idempotency_conflict',
        message: 'Idempotency-Key was already used with a different request payload.',
      });
      return;
    }
    res.setHeader('x-idempotent-replay', 'true');
    res.status(existing.statusCode).json(existing.body);
    return;
  }

  const originalJson = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode < 500) {
      cache.set(cacheKey, {
        hash: reqHash,
        statusCode: res.statusCode,
        body,
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
      });
    }
    return originalJson(body);
  };

  next();
}
