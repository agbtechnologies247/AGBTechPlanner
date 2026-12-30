import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { logEvent } from './logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

test('Phase 7: deploy-vps.sh refuses DB_DRIVER=memory in production', async () => {
  const script = await fs.readFile(path.join(repoRoot, 'infra/deploy-vps.sh'), 'utf8');
  assert.equal(script.includes('DB_DRIVER=memory\n'), false, 'deploy-vps.sh must not write DB_DRIVER=memory default');
  assert.match(script, /DB_DRIVER=postgres\$/, 'deploy-vps.sh must require DB_DRIVER=postgres');
});

test('Phase 7: structured logger redacts secret fields cleanly', () => {
  const lines: string[] = [];
  const origLog = console.log;
  console.log = (s: string) => lines.push(s);
  try {
    logEvent('info', 'test.event', { userId: 'u1', apiKey: 'super-secret-key', nested: { token: 'ghp_123' } });
  } finally {
    console.log = origLog;
  }
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]) as { userId: string; apiKey: string; nested: { token: string } };
  assert.equal(parsed.userId, 'u1');
  assert.equal(parsed.apiKey, '[REDACTED]');
  assert.equal(parsed.nested.token, '[REDACTED]');
});

test('Phase 7: backup, restore, monitoring, staging compose, and runbooks exist', async () => {
  const requiredFiles = [
    'infra/backups/backup-pg.sh',
    'infra/backups/restore-pg.sh',
    'infra/monitoring/check-disk-and-db.sh',
    '.github/workflows/external-uptime.yml',
    'docker-compose.staging.yml',
    'docs/VERACRYPT_REBOOT_RUNBOOK.md',
    'docs/RELEASE_CHECKLIST.md',
  ];
  for (const rel of requiredFiles) {
    const content = await fs.readFile(path.join(repoRoot, rel), 'utf8');
    assert.ok(content.trim().length > 50, `${rel} must be populated`);
  }
});
