import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(req: Request, res: Response, next: NextFunction): void {
  const key = `${req.ip ?? 'local'}:${req.header('x-demo-user-id') ?? 'anon'}`;
  const now = Date.now();
  const windowMs = 60_000;

  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }

  bucket.count++;
  const remaining = Math.max(0, config.rateLimitMaxPerMin - bucket.count);
  res.setHeader('x-ratelimit-limit', String(config.rateLimitMaxPerMin));
  res.setHeader('x-ratelimit-remaining', String(remaining));
  res.setHeader('x-ratelimit-reset', String(Math.ceil(bucket.resetAt / 1000)));

  if (bucket.count > config.rateLimitMaxPerMin) {
    res.status(429).json({
      error: 'rate_limit_exceeded',
      message: 'Too many requests. Please retry after the rate-limit window resets.',
    });
    return;
  }

  next();
}
