import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(__dirname, '..', 'src');

function findTestFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findTestFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results.sort();
}

const files = findTestFiles(srcDir);
if (files.length === 0) {
  console.error('No *.test.ts files found under backend/src');
  process.exit(1);
}

console.log(`Discovered ${files.length} test file(s).`);
const tsxBin = path.resolve(__dirname, '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
const res = spawnSync(process.execPath, [tsxBin, '--test', ...files], {
  stdio: 'inherit',
  env: process.env,
});
process.exit(res.status ?? 1);
