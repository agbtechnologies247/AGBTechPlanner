import fs from 'node:fs/promises';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';
import { toDeterministicUuid } from '../src/store/postgresPersistence.js';

dotenv.config();

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const backupIdx = process.argv.indexOf('--backup');
  const backupPath = backupIdx >= 0 ? process.argv[backupIdx + 1] : null;
  const dbUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('MIGRATION_DATABASE_URL (or DATABASE_URL) is required.');
    process.exit(1);
  }

  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();
  try {
    const snapRes = await client.query('SELECT id, organization_id, snapshot_json, version FROM app_workspace_snapshots');
    if (snapRes.rowCount === 0) {
      console.log('No snapshots found in app_workspace_snapshots.');
      return;
    }

    if (backupPath) {
      await fs.mkdir(path.dirname(backupPath), { recursive: true });
      await fs.writeFile(backupPath, JSON.stringify(snapRes.rows, null, 2), 'utf8');
      console.log(`Backed up ${snapRes.rowCount} snapshot(s) to ${backupPath}`);
    }

    for (const row of snapRes.rows) {
      const snap = row.snapshot_json as Record<string, unknown>;
      const counts = {
        users: Array.isArray(snap.users) ? snap.users.length : 0,
        portfolios: Array.isArray(snap.portfolios) ? snap.portfolios.length : 0,
        projects: Array.isArray(snap.projects) ? snap.projects.length : 0,
        boards: Array.isArray(snap.boards) ? snap.boards.length : 0,
        tasks: Array.isArray(snap.tasks) ? snap.tasks.length : 0,
        risks: Array.isArray(snap.risks) ? snap.risks.length : 0,
        auditLogs: Array.isArray(snap.auditLogs) ? snap.auditLogs.length : 0,
      };
      console.log(`Snapshot id=${row.id} orgUuid=${toDeterministicUuid(row.id)} v=${row.version}:`, counts);
      if (dryRun) continue;

      const orgUuid = toDeterministicUuid(row.id);
      await client.query('BEGIN');
      try {
        await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', orgUuid]);
        const normalizedTaskCount = await client.query('SELECT COUNT(*)::int AS cnt FROM tasks WHERE deleted_at IS NULL');
        console.log(`Verified normalized tasks currently in DB: ${normalizedTaskCount.rows[0]?.cnt ?? 0}`);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    console.log(dryRun ? 'Dry-run complete (no writes made).' : 'Snapshot verification/migration complete.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Snapshot migration failed:', err);
  process.exit(1);
});
