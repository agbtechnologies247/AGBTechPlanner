import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';
import {
  applyBundleToPlannerApi,
  buildBulkImportBundle,
  discoverGithubAccount,
  discoverLocalProjects,
  generateProjectCode,
  normalizeGithubSlug,
  type BulkImportConfig,
} from './bulkImportLib.js';

test('Bulk import: normalizeGithubSlug and generateProjectCode enforce unique 2-8 char codes', () => {
  assert.equal(normalizeGithubSlug('https://github.com/AGBTech/Planner.git'), 'agbtech/planner');
  assert.equal(normalizeGithubSlug('git@github.com:AGBTech/Planner.git'), 'agbtech/planner');
  assert.equal(normalizeGithubSlug('https://gitlab.com/other/repo.git'), null);

  const used = new Set<string>();
  const c1 = generateProjectCode('My Awesome App', used);
  const c2 = generateProjectCode('My Awesome App', used);
  const c3 = generateProjectCode('A', used);
  assert.notEqual(c1, c2);
  for (const c of [c1, c2, c3]) {
    assert.match(c, /^[A-Z0-9]{2,8}$/);
  }
});

test('Bulk import: discovers local projects, markdown checklists, TODO comments, and hygiene tasks', async () => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agb-bulk-local-'));
  try {
    const appDir = path.join(tmpRoot, 'InvoiceEngine');
    await fs.mkdir(path.join(appDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(appDir, 'package.json'), JSON.stringify({ dependencies: { express: '^4.0.0', pg: '^8.0.0' } }));
    await fs.writeFile(path.join(appDir, 'README.md'), '# Invoice\n- [ ] Add GST validation\n- [x] Done item\n');
    await fs.writeFile(path.join(appDir, 'src', 'index.ts'), '// FIXME: handle zero tax rounding\nexport const x = 1;\n');

    const projects = await discoverLocalProjects({
      root: { path: tmpRoot, label: 'd-drive', maxDepth: 2 },
      portfolioCode: 'ALL-PROJ',
      startDate: '2026-12-31',
      defaultDueDate: '2027-01-30',
    });

    assert.equal(projects.length, 1);
    const p = projects[0];
    assert.equal(p.name, 'InvoiceEngine');
    assert.ok(p.tags.includes('express'));
    assert.ok(p.tags.includes('postgres'));
    assert.ok(p.tasks.some((t) => t.title.includes('Add GST validation')));
    assert.ok(p.tasks.some((t) => t.title.includes('handle zero tax rounding')));
    assert.ok(p.tasks.some((t) => t.title.includes('.gitignore')));
    assert.ok(p.epics.length >= 2);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('Bulk import: multi-account fake GitHub discovery merges duplicates with local projects and applies idempotently', async () => {
  const ghServer = http.createServer((req, res) => {
    const url = req.url ?? '';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (url.startsWith('/user/repos')) {
      res.end(
        JSON.stringify([
          {
            full_name: 'agborg/BillingCore',
            name: 'BillingCore',
            description: 'Core billing service',
            html_url: 'https://github.com/agborg/BillingCore',
            private: true,
            archived: false,
            fork: false,
            language: 'TypeScript',
            topics: ['billing'],
            has_issues: true,
            owner: { login: 'agborg' },
          },
          {
            full_name: 'agborg/EmptySandbox',
            name: 'EmptySandbox',
            description: null,
            html_url: 'https://github.com/agborg/EmptySandbox',
            private: false,
            archived: false,
            fork: false,
            language: 'Python',
            has_issues: false,
            owner: { login: 'agborg' },
          },
        ]),
      );
      return;
    }
    if (url.includes('/milestones')) {
      res.end(JSON.stringify([{ number: 1, title: 'Phase 1 Launch', description: 'MVP scope', due_on: '2027-02-15T00:00:00Z', state: 'open' }]));
      return;
    }
    if (url.includes('/issues')) {
      res.end(
        JSON.stringify([
          {
            number: 42,
            title: 'Fix webhook retry backoff',
            body: 'Ensure 429 Retry-After is respected',
            html_url: 'https://github.com/agborg/BillingCore/issues/42',
            labels: [{ name: 'high' }, { name: 'bug' }],
            milestone: { number: 1, title: 'Phase 1 Launch', due_on: '2027-02-15T00:00:00Z' },
          },
        ]),
      );
      return;
    }
    res.end('[]');
  });

  await new Promise<void>((resolve) => ghServer.listen(0, '127.0.0.1', () => resolve()));
  const ghAddr = ghServer.address();
  const ghPort = typeof ghAddr === 'object' && ghAddr ? ghAddr.port : 0;

  const plannerApp = createApp();
  const plannerServer = http.createServer(plannerApp);
  await new Promise<void>((resolve) => plannerServer.listen(0, '127.0.0.1', () => resolve()));
  const plAddr = plannerServer.address();
  const plPort = typeof plAddr === 'object' && plAddr ? plAddr.port : 0;

  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', memoryStore.organization.id).rawToken}`;
  const origPortfolios = [...memoryStore.portfolios];
  const origProjects = [...memoryStore.projects];
  const origBoards = [...memoryStore.boards];
  const origTasks = [...memoryStore.tasks];

  try {
    const cfg: BulkImportConfig = {
      planner: {
        apiUrl: `http://127.0.0.1:${plPort}/api/v1`,
        defaultPortfolioCode: 'BLK-TEST',
        defaultPortfolioName: 'Bulk Test Portfolio',
      },
      githubAccounts: [{ label: 'org-1', envTokenVar: 'UNUSED', includePrivate: true }],
      localRoots: [],
      rules: { createStarterEpics: true },
    };

    const gh = await discoverGithubAccount({
      account: cfg.githubAccounts[0],
      token: 'fake-token',
      portfolioCode: 'BLK-TEST',
      startDate: '2026-12-31',
      defaultDueDate: '2027-01-30',
      githubBaseUrl: `http://127.0.0.1:${ghPort}`,
    });

    // Simulate a local clone on D: drive pointing to the same repo slug -> must merge!
    const localClone = {
      code: '',
      name: 'BillingCore',
      description: 'Local clone on D:',
      portfolioCode: 'BLK-TEST',
      priority: 'medium' as const,
      startDate: '2026-12-31',
      targetDate: '2027-01-30',
      budgetInr: 0,
      tags: ['local', 'docker'],
      sources: [{ kind: 'local' as const, ref: 'D:\\Shubham_Projects\\BillingCore' }],
      epics: [],
      tasks: [{ externalKey: 'loc:1', title: 'Local hygiene check', description: 'Check docker', priority: 'low' as const, dueDate: '2027-01-30', labels: ['local'], estimateHours: 1 }],
      repoSlug: 'agborg/billingcore',
      localPath: 'D:\\Shubham_Projects\\BillingCore',
    };

    const bundle = buildBulkImportBundle({
      config: cfg,
      githubProjects: gh.projects,
      localProjects: [localClone],
      githubAccountsScanned: 1,
    });

    assert.equal(bundle.summary.mergedDuplicates, 1);
    assert.equal(bundle.projects.length, 2, 'BillingCore local + GH must merge into 1 project');
    const billing = bundle.projects.find((p) => p.name === 'BillingCore')!;
    assert.equal(billing.sources.length, 2);
    assert.ok(billing.epics.some((e) => e.title === 'Phase 1 Launch'));
    assert.ok(billing.tasks.some((t) => t.title === 'Fix webhook retry backoff'));
    assert.ok(billing.tasks.some((t) => t.title === 'Local hygiene check'));

    const empty = bundle.projects.find((p) => p.name === 'EmptySandbox')!;
    assert.ok(empty.epics.length >= 1, 'Empty repo should receive starter epic');
    assert.ok(empty.tasks.length >= 2, 'Empty repo should receive starter tasks');

    // First import creates portfolio, 2 projects, and all epics + tasks
    const run1 = await applyBundleToPlannerApi({
      bundle,
      apiUrl: cfg.planner.apiUrl,
      cookie: adminCookie,
    });
    assert.equal(run1.errors.length, 0);
    assert.equal(run1.portfoliosCreated, 1);
    assert.equal(run1.projectsCreated, 2);
    assert.ok(run1.tasksCreated >= 5);

    // Second import is 100% idempotent (0 created, all skipped!)
    const run2 = await applyBundleToPlannerApi({
      bundle,
      apiUrl: cfg.planner.apiUrl,
      cookie: adminCookie,
    });
    assert.equal(run2.errors.length, 0);
    assert.equal(run2.portfoliosCreated, 0);
    assert.equal(run2.projectsCreated, 0);
    assert.equal(run2.projectsSkipped, 2);
    assert.equal(run2.tasksCreated, 0);
  } finally {
    memoryStore.portfolios = origPortfolios;
    memoryStore.projects = origProjects;
    memoryStore.boards = origBoards;
    memoryStore.tasks = origTasks;
    await new Promise<void>((resolve, reject) => ghServer.close((err) => (err ? reject(err) : resolve())));
    await new Promise<void>((resolve, reject) => plannerServer.close((err) => (err ? reject(err) : resolve())));
  }
});
