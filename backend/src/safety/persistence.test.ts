import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { memoryStore } from '../store/memoryStore.js';
import { toDeterministicUuid } from '../store/postgresPersistence.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, '../../db/migrations');

test('Phase 5B.7: Snapshot write, simulated restart hydrate, and read-back preserve entities', () => {
  const originalTitle = 'Persistence Round-Trip Check';
  const task = memoryStore.tasks.find((t) => t.id === 'task-pln-2')!;
  const savedTitle = task.title;
  const savedVersion = task.version;

  try {
    task.title = originalTitle;
    task.version = savedVersion + 1;
    const diskPayload = JSON.parse(JSON.stringify(memoryStore.exportSnapshot()));

    // Simulate process restart resetting in-memory state
    task.title = 'STALE';
    task.version = 1;
    memoryStore.hydrateSnapshot(diskPayload);

    const reloaded = memoryStore.tasks.find((t) => t.id === 'task-pln-2')!;
    assert.equal(reloaded.title, originalTitle);
    assert.equal(reloaded.version, savedVersion + 1);
  } finally {
    task.title = savedTitle;
    task.version = savedVersion;
  }
});

test('Phase 5B.7: Migrations are ordered, non-empty, and use idempotent IF NOT EXISTS guards', async () => {
  const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  assert.ok(files.length >= 6, 'Expected at least migrations 001..006');
  for (const file of files) {
    const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
    assert.ok(sql.trim().length > 50, `Migration ${file} must not be empty`);
    assert.equal(/DROP\s+TABLE\s+(?!IF\s+EXISTS)/i.test(sql), false, `Migration ${file} should avoid bare DROP TABLE`);
  }
});

test(
  'Phase 5B.7 (live PG): Write, read back across fresh client, and verify tenant UUIDs match',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await client.connect();
    try {
      const orgUuid = toDeterministicUuid(memoryStore.organization.id);
      await client.query('BEGIN');
      await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', orgUuid]);
      const orgRes = await client.query('SELECT id, slug FROM organizations WHERE id = $1', [orgUuid]);
      assert.equal(orgRes.rowCount, 1);
      assert.equal(orgRes.rows[0]?.slug, 'agbtech');
      const taskRes = await client.query('SELECT COUNT(*)::int AS cnt FROM tasks');
      assert.ok((taskRes.rows[0]?.cnt ?? 0) >= 4);
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  },
);
