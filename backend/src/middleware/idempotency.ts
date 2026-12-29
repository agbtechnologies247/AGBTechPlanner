import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

interface CachedResponse {
  hash: string;
  statusCode: number;
  body: unknown;
  expiresAt: number;
}

const cache = new Map<string, CachedResponse>();

/**
 * Idempotency-Key middleware for mutating endpoints (POST/PATCH/PUT/DELETE).
 * Mirrors the PostgreSQL `idempotency_keys` table behavior: prevents duplicate
 * card moves, task creations, or gate approvals during network retries.
 */
export function idempotencyGuard(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  const key = req.header('idempotency-key');
  if (!key) {
    next();
    return;
  }

  const orgId = req.header('x-org-id') ?? 'default';
  const cacheKey = `${orgId}:${key}`;
  const reqHash = crypto.createHash('sha256').update(`${req.method}:${req.path}:${JSON.stringify(req.body ?? {})}`).digest('hex');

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
    cache.set(cacheKey, {
      hash: reqHash,
      statusCode: res.statusCode,
      body,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    return originalJson(body);
  };

  next();
}
