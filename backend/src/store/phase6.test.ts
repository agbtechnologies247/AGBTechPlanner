import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { postgresRepo } from './postgresRepository.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, '../..');

test('Phase 6: postgresRepository is actively wired into middleware and exposes distributed state methods', async () => {
  assert.equal(typeof postgresRepo.getIdempotencyRecord, 'function');
  assert.equal(typeof postgresRepo.saveIdempotencyRecord, 'function');
  assert.equal(typeof postgresRepo.incrementRateLimit, 'function');
  assert.equal(typeof postgresRepo.createOAuthTransaction, 'function');
  assert.equal(typeof postgresRepo.consumeOAuthTransaction, 'function');

  const idempSrc = await fs.readFile(path.join(backendRoot, 'src/middleware/idempotency.ts'), 'utf8');
  const rateSrc = await fs.readFile(path.join(backendRoot, 'src/middleware/rateLimit.ts'), 'utf8');
  assert.match(idempSrc, /postgresRepo\s*\.getIdempotencyRecord/);
  assert.match(rateSrc, /postgresRepo\s*\.incrementRateLimit/);
});

test('Phase 6: SQL optimistic locking checks version in UPDATE WHERE clause', async () => {
  const repoSrc = await fs.readFile(path.join(backendRoot, 'src/store/postgresRepository.ts'), 'utf8');
  assert.match(repoSrc, /WHERE id = \$4 AND version = \$5/);
  assert.match(repoSrc, /review_required/);

  const mig007 = await fs.readFile(path.join(backendRoot, 'db/migrations/007_distributed_state.sql'), 'utf8');
  assert.match(mig007, /rate_limit_buckets/);
  assert.match(mig007, /idx_tasks_id_version/);
});
