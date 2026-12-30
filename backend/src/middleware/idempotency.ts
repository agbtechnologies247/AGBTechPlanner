import crypto from 'node:crypto';
import type { NextFunction, Response } from 'express';
import { config } from '../config.js';
import { toDeterministicUuid } from '../store/postgresPersistence.js';
import { postgresRepo } from '../store/postgresRepository.js';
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
 * Keyed strictly on authenticated organization ID, authenticated user ID, and key.
 * Uses PostgreSQL `idempotency_keys` when DB_DRIVER=postgres so multiple API instances
 * share the same replay cache without losing deduplication guarantees.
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

  const checkExisting = async () => {
    if (config.dbDriver === 'postgres') {
      const orgUuid = toDeterministicUuid(orgId);
      const userUuid = toDeterministicUuid(userId);
      const row = await postgresRepo.getIdempotencyRecord(orgUuid, userUuid, key);
      if (row) {
        return { hash: row.requestHash, statusCode: row.statusCode, body: row.responseBody };
      }
      return null;
    }
    const existing = cache.get(cacheKey);
    return existing && existing.expiresAt > Date.now() ? existing : null;
  };

  checkExisting()
    .then((existing) => {
      if (existing) {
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
          if (config.dbDriver === 'postgres') {
            void postgresRepo
              .saveIdempotencyRecord({
                orgId: toDeterministicUuid(orgId),
                userId: toDeterministicUuid(userId),
                key,
                method: req.method,
                path: req.originalUrl,
                requestHash: reqHash,
                statusCode: res.statusCode,
                responseBody: body,
              })
              .catch((err) => console.error('[idempotency save error]', err));
          } else {
            cache.set(cacheKey, {
              hash: reqHash,
              statusCode: res.statusCode,
              body,
              expiresAt: Date.now() + 24 * 60 * 60 * 1000,
            });
          }
        }
        return originalJson(body);
      };

      next();
    })
    .catch((err) => next(err));
}
