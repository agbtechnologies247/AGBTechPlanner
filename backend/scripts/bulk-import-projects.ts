import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  addDaysIso,
  applyBundleToPlannerApi,
  buildBulkImportBundle,
  discoverGithubAccount,
  discoverLocalProjects,
  type BulkImportConfig,
  type BundleProject,
} from '../src/scripts/bulkImportLib.js';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

async function loadConfig(): Promise<BulkImportConfig> {
  const configArg = getArg('--config');
  const defaultLocalPath = path.join(__dirname, 'bulk-import.config.local.json');
  const localRootsArg = getArg('--local');

  let cfg: BulkImportConfig;
  if (configArg) {
    cfg = JSON.parse(await fs.readFile(configArg, 'utf8')) as BulkImportConfig;
  } else {
    try {
      cfg = JSON.parse(await fs.readFile(defaultLocalPath, 'utf8')) as BulkImportConfig;
      console.log(`Loaded config: ${defaultLocalPath}`);
    } catch {
      cfg = {
        planner: {
          apiUrl: process.env.PLANNER_API_URL || 'http://127.0.0.1:4000/api/v1',
          sessionCookieEnv: 'PLANNER_SESSION_COOKIE',
          defaultPortfolioCode: 'ALL-PROJ',
          defaultPortfolioName: 'All Imported Projects',
          defaultPortfolioDescription: 'Unified portfolio of GitHub and local drive projects.',
        },
        githubAccounts: [],
        localRoots: [],
        rules: {
          createStarterEpics: true,
          scanCodeTodos: true,
          maxTodosPerProject: 10,
          maxChecklistTasksPerProject: 15,
          defaultDueDateDays: 30,
        },
      };
    }
  }

  if (localRootsArg) {
    cfg.localRoots = localRootsArg
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((p) => ({ path: p, label: path.basename(p), maxDepth: 2 }));
  }

  if (process.env.PLANNER_API_URL) {
    cfg.planner.apiUrl = process.env.PLANNER_API_URL;
  }
  return cfg;
}

async function main() {
  const cfg = await loadConfig();
  const applyApi = process.argv.includes('--apply-api');
  const outPath = getArg('--out') || path.join(__dirname, 'bulk-import-bundle.json');
  const demoUserId = getArg('--demo-user-id') || cfg.planner.demoUserId;

  const now = new Date();
  const startDate = now.toISOString().slice(0, 10);
  const defaultDueDate = addDaysIso(now, cfg.rules?.defaultDueDateDays ?? 30);
  const warnings: string[] = [];

  // 1. Discover projects across ALL configured GitHub accounts
  const githubProjects: BundleProject[] = [];
  let githubAccountsScanned = 0;
  for (const account of cfg.githubAccounts) {
    const token = process.env[account.envTokenVar] || (account.fallbackEnvTokenVar ? process.env[account.fallbackEnvTokenVar] : undefined);
    if (!token) {
      warnings.push(`Skipped GitHub account "${account.label}": env var ${account.envTokenVar} is not set.`);
      continue;
    }
    console.log(`Scanning GitHub account "${account.label}"...`);
    try {
      const res = await discoverGithubAccount({
        account,
        token,
        portfolioCode: account.portfolioCode ?? cfg.planner.defaultPortfolioCode,
        startDate,
        defaultDueDate,
        userMap: cfg.rules?.githubToPlannerUserMap,
      });
      githubProjects.push(...res.projects);
      warnings.push(...res.warnings);
      githubAccountsScanned++;
      console.log(`  Found ${res.projects.length} repo(s) in "${account.label}".`);
    } catch (err) {
      warnings.push(`GitHub account "${account.label}" failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Discover local projects (e.g. D:\Shubham_Projects)
  const localProjects: BundleProject[] = [];
  for (const root of cfg.localRoots) {
    console.log(`Scanning local root "${root.path}"...`);
    const found = await discoverLocalProjects({
      root,
      portfolioCode: root.portfolioCode ?? cfg.planner.defaultPortfolioCode,
      startDate,
      defaultDueDate,
      scanTodos: cfg.rules?.scanCodeTodos !== false,
      maxTodosPerProject: cfg.rules?.maxTodosPerProject ?? 10,
      maxChecklistTasks: cfg.rules?.maxChecklistTasksPerProject ?? 15,
    });
    localProjects.push(...found);
    console.log(`  Found ${found.length} local project(s) under "${root.path}".`);
  }

  // Ensure we skip Planner repo/folder if --skip-planner is passed
  const skipPlanner = process.argv.includes('--skip-planner');
  const filteredGithub = skipPlanner
    ? githubProjects.filter((p) => p.repoSlug !== 'agbtechnologies247/agbtechplanner')
    : githubProjects;
  const filteredLocal = skipPlanner
    ? localProjects.filter((p) => p.repoSlug !== 'agbtechnologies247/agbtechplanner')
    : localProjects;

  // 3. Merge, deduplicate by GitHub slug, assign unique codes, ensure epics/tasks
  const bundle = buildBulkImportBundle({
    config: cfg,
    githubProjects: filteredGithub,
    localProjects: filteredLocal,
    warnings,
    githubAccountsScanned,
    now,
  });

  // 4. Write reviewable JSON bundle (gitignored)
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(bundle, null, 2), 'utf8');

  console.log('\n=== Bulk Import Bundle Summary ===');
  console.log(`GitHub accounts scanned : ${bundle.summary.githubAccountsScanned}`);
  console.log(`GitHub repos discovered : ${bundle.summary.githubReposDiscovered}`);
  console.log(`Local projects found    : ${bundle.summary.localProjectsDiscovered}`);
  console.log(`Duplicates merged       : ${bundle.summary.mergedDuplicates}`);
  console.log(`Total unique projects   : ${bundle.summary.totalProjects}`);
  console.log(`Total epics             : ${bundle.summary.totalEpics}`);
  console.log(`Total tasks             : ${bundle.summary.totalTasks}`);
  console.log(`Bundle written to       : ${outPath}`);

  if (bundle.projects.length > 0) {
    console.log('\nPreview (first 25 projects):');
    for (const p of bundle.projects.slice(0, 25)) {
      const srcs = p.sources.map((s) => s.kind).join('+');
      console.log(`  [${p.code}] ${p.name} (${srcs}) — ${p.epics.length} epic(s), ${p.tasks.length} task(s)`);
    }
  }

  if (warnings.length > 0) {
    console.log('\nWarnings:');
    for (const w of warnings) console.log(`  - ${w}`);
  }

  if (!applyApi) {
    console.log('\nDRY RUN complete (no changes sent to Planner). Re-run with --apply-api to import.');
    return;
  }

  const cookieEnvName = cfg.planner.sessionCookieEnv ?? 'PLANNER_SESSION_COOKIE';
  const cookie = process.env[cookieEnvName];
  if (!cookie && !demoUserId) {
    console.error(`\nRefusing to apply: set ${cookieEnvName} (e.g. agbtech_session=...) or pass --demo-user-id in non-prod DEMO_MODE.`);
    process.exit(1);
  }

  console.log(`\nApplying bundle idempotently to ${cfg.planner.apiUrl} ...`);
  const result = await applyBundleToPlannerApi({
    bundle,
    apiUrl: cfg.planner.apiUrl,
    cookie,
    demoUserId,
    defaultOwnerId: cfg.planner.defaultOwnerId,
    defaultOwnerEmail: cfg.planner.defaultOwnerEmail,
  });

  console.log('=== Import Result ===');
  console.log(`Portfolios created : ${result.portfoliosCreated}`);
  console.log(`Projects created   : ${result.projectsCreated}`);
  console.log(`Projects skipped   : ${result.projectsSkipped} (already existed)`);
  console.log(`Tasks/epics created: ${result.tasksCreated}`);
  console.log(`Tasks/epics skipped: ${result.tasksSkipped} (already existed)`);
  if (result.errors.length > 0) {
    console.log(`Errors (${result.errors.length}):`);
    for (const e of result.errors.slice(0, 20)) console.log(`  - ${e}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Bulk import failed:', err);
  process.exit(1);
});
