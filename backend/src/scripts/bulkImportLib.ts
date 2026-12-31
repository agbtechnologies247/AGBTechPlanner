import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export type Priority = 'critical' | 'high' | 'medium' | 'low';

export interface GithubAccountConfig {
  label: string;
  /** Name of the environment variable holding the GitHub token (NEVER hardcode tokens!) */
  envTokenVar: string;
  /** Optional explicit fallback env var (e.g. reuse GH_TOKEN_ORG for public repos of another owner) */
  fallbackEnvTokenVar?: string;
  /** If true, fetch via /users/{owner}/repos for ownersFilter (great for public repos on secondary accounts) */
  publicUsersMode?: boolean;
  includeOrgs?: boolean;
  includePrivate?: boolean;
  includeArchived?: boolean;
  includeForks?: boolean;
  maxRepos?: number;
  maxIssuesPerRepo?: number;
  includePrs?: boolean;
  /** Optional GitHub org/user filter (empty = all accessible repos for this token) */
  ownersFilter?: string[];
  portfolioCode?: string;
}

export interface LocalRootConfig {
  path: string;
  label?: string;
  maxDepth?: number;
  ignoreDirs?: string[];
  portfolioCode?: string;
}

export interface BulkImportConfig {
  planner: {
    apiUrl: string;
    /** Environment variable holding the Planner session cookie value (e.g. agbtech_session=...) */
    sessionCookieEnv?: string;
    /** Optional non-production DEMO_MODE user ID header */
    demoUserId?: string;
    defaultPortfolioCode: string;
    defaultPortfolioName: string;
    defaultPortfolioDescription?: string;
    defaultPortfolioBudgetInr?: number;
    defaultOwnerId?: string;
    defaultOwnerEmail?: string;
  };
  githubAccounts: GithubAccountConfig[];
  localRoots: LocalRootConfig[];
  rules?: {
    createStarterEpics?: boolean;
    groupByPortfolioCategory?: boolean;
    scanCodeTodos?: boolean;
    maxTodosPerProject?: number;
    maxChecklistTasksPerProject?: number;
    defaultDueDateDays?: number;
    githubToPlannerUserMap?: Record<string, string>;
  };
}

export interface BundleTask {
  externalKey: string;
  title: string;
  description: string;
  priority: Priority;
  dueDate: string;
  labels: string[];
  estimateHours: number;
  assigneeId?: string | null;
  sourceUrl?: string | null;
  subtasks?: Array<{ title: string; isDone: boolean }>;
  epicKey?: string | null;
}

export interface BundleEpic {
  epicKey: string;
  title: string;
  description: string;
  dueDate: string;
  labels: string[];
  source: 'github_milestone' | 'readme_checklist' | 'code_todos' | 'hygiene' | 'starter';
}

export interface BundleProject {
  code: string;
  name: string;
  description: string;
  portfolioCode: string;
  priority: Priority;
  startDate: string;
  targetDate: string;
  budgetInr: number;
  tags: string[];
  sources: Array<{ kind: 'github' | 'local'; ref: string; accountLabel?: string; isPrivate?: boolean }>;
  epics: BundleEpic[];
  tasks: BundleTask[];
  repoSlug?: string | null;
  localPath?: string | null;
}

export interface BulkImportBundle {
  generatedAt: string;
  portfolios: Array<{
    code: string;
    name: string;
    description: string;
    budgetInr: number;
  }>;
  projects: BundleProject[];
  summary: {
    githubAccountsScanned: number;
    githubReposDiscovered: number;
    localProjectsDiscovered: number;
    mergedDuplicates: number;
    totalProjects: number;
    totalEpics: number;
    totalTasks: number;
    warnings: string[];
  };
}

const DEFAULT_IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'build',
  'out',
  'venv',
  '.venv',
  '__pycache__',
  'target',
  'coverage',
  '.turbo',
  '.cache',
  '$RECYCLE.BIN',
  'System Volume Information',
  'vendor',
  'bin',
  'obj',
]);

const PROJECT_MARKERS: Array<{ file: string; tag: string }> = [
  { file: 'package.json', tag: 'node' },
  { file: 'next.config.ts', tag: 'nextjs' },
  { file: 'next.config.mjs', tag: 'nextjs' },
  { file: 'next.config.js', tag: 'nextjs' },
  { file: 'tsconfig.json', tag: 'typescript' },
  { file: 'pyproject.toml', tag: 'python' },
  { file: 'requirements.txt', tag: 'python' },
  { file: 'Cargo.toml', tag: 'rust' },
  { file: 'go.mod', tag: 'go' },
  { file: 'pom.xml', tag: 'java' },
  { file: 'build.gradle', tag: 'gradle' },
  { file: 'composer.json', tag: 'php' },
  { file: 'docker-compose.yml', tag: 'docker' },
  { file: 'Dockerfile', tag: 'docker' },
  { file: 'prisma/schema.prisma', tag: 'prisma' },
];

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.go', '.rs', '.java', '.php', '.sql']);

export type PortfolioCategory = 'PORT-INT' | 'PORT-CLI' | 'PORT-EXP';

export const PORTFOLIO_CATEGORY_META: Record<PortfolioCategory, { name: string; description: string }> = {
  'PORT-CLI': {
    name: 'Client Projects',
    description: 'Active and delivered customer/client builds across web, mobile, and SaaS.',
  },
  'PORT-INT': {
    name: 'Internal Products',
    description: 'AGBTech core products, SaaS platforms, billing engines, and internal tooling.',
  },
  'PORT-EXP': {
    name: 'Experiments & Demos',
    description: 'Portfolios, prototypes, proofs-of-concept, sandboxes, and learning repositories.',
  },
};

/**
 * Classifies a project into a structured portfolio (Client / Internal / Experiments)
 * based on repo name, owner, description, and tags.
 */
export function classifyPortfolioCategory(proj: { name: string; repoSlug?: string | null; tags?: string[] }): PortfolioCategory {
  const hay = `${proj.name} ${proj.repoSlug ?? ''} ${(proj.tags ?? []).join(' ')}`.toLowerCase();
  if (/madhura|rathi|salon|prakash|yoga|creativehands|tshirt|solar|flower|hardware|mehul|attendance|\bams\b|bulk_mail|mm_imp/.test(hay)) {
    return 'PORT-CLI';
  }
  if (/portfolio|shubham-pardhi|shubhampardhi|demo|alltest|payment-test|zero|next\.js|bsetup|ferrari|night-shift|breeze-connect|guidye|shriyantra|configurator|sandbox/.test(hay)) {
    return 'PORT-EXP';
  }
  return 'PORT-INT';
}

export function addDaysIso(base: Date, days: number): string {
  const dt = new Date(base.getTime() + days * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

function clampDate(value: string | null | undefined, fallback: string, minDate: string): string {
  if (value && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const day = value.slice(0, 10);
    return day >= minDate ? day : minDate;
  }
  return fallback >= minDate ? fallback : minDate;
}

/**
 * Normalizes a GitHub remote URL (HTTPS or SSH) to lowercase `owner/repo`.
 */
export function normalizeGithubSlug(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  const ssh = trimmed.match(/^git@github\.com:([^/\s]+\/[^/\s]+?)(?:\.git)?$/i);
  if (ssh) return ssh[1].toLowerCase();
  const https = trimmed.match(/^https?:\/\/(?:www\.)?github\.com\/([^/\s]+\/[^/\s]+?)(?:\.git|\/)?$/i);
  if (https) return https[1].toLowerCase();
  return null;
}

/**
 * Generates a unique uppercase project code (2–8 chars, A-Z0-9) compliant with
 * POST /api/v1/projects validation.
 */
export function generateProjectCode(name: string, usedCodes: Set<string>): string {
  const cleanedWords = name
    .replace(/[^a-zA-Z0-9\s_-]+/g, ' ')
    .split(/[\s_-]+/)
    .filter(Boolean);

  let base = '';
  if (cleanedWords.length >= 2) {
    base = cleanedWords.map((w) => w[0]).join('').toUpperCase().slice(0, 6);
  }
  if (base.length < 2) {
    const compact = cleanedWords.join('').toUpperCase().replace(/[^A-Z0-9]/g, '');
    base = compact.slice(0, 6);
  }
  if (base.length < 2) {
    base = `${base}P`.padEnd(2, 'X');
  }
  base = base.slice(0, 8);

  if (!usedCodes.has(base)) {
    usedCodes.add(base);
    return base;
  }

  for (let i = 2; i < 1000; i++) {
    const suffix = String(i);
    const candidate = `${base.slice(0, Math.max(2, 8 - suffix.length))}${suffix}`;
    if (!usedCodes.has(candidate)) {
      usedCodes.add(candidate);
      return candidate;
    }
  }
  throw new Error(`Unable to allocate unique project code for "${name}"`);
}

function inferPriorityFromLabels(labels: string[]): Priority {
  const lower = labels.map((l) => l.toLowerCase());
  if (lower.some((l) => /p0|critical|urgent|sev-?0|sev-?1|blocker/.test(l))) return 'critical';
  if (lower.some((l) => /p1|high|bug|security|important/.test(l))) return 'high';
  if (lower.some((l) => /p3|low|nice-to-have|chore|docs/.test(l))) return 'low';
  return 'medium';
}

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const m = part.match(/<([^>]+)>;\s*rel="next"/);
    if (m) return m[1];
  }
  return null;
}

async function githubGetJson<T>(url: string, token: string, fetchImpl: typeof fetch): Promise<{ data: T; nextUrl: string | null }> {
  const res = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'AGBTech-Planner-BulkImporter',
    },
  });
  if (!res.ok) {
    const statusText = `${res.status} ${res.statusText}`.trim();
    throw new Error(`GitHub API request failed (${statusText}) for ${new URL(url).pathname}`);
  }
  const data = (await res.json()) as T;
  return { data, nextUrl: parseNextLink(res.headers.get('link')) };
}

interface GhRepo {
  full_name: string;
  name: string;
  description: string | null;
  html_url: string;
  private: boolean;
  archived: boolean;
  fork: boolean;
  language: string | null;
  topics?: string[];
  has_issues: boolean;
  owner: { login: string };
}

interface GhMilestone {
  number: number;
  title: string;
  description: string | null;
  due_on: string | null;
  state: string;
}

interface GhIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  labels: Array<{ name: string }>;
  assignees?: Array<{ login: string }>;
  milestone?: { number: number; title: string; due_on: string | null } | null;
  pull_request?: unknown;
}

export async function discoverGithubAccount(params: {
  account: GithubAccountConfig;
  token: string;
  portfolioCode: string;
  startDate: string;
  defaultDueDate: string;
  githubBaseUrl?: string;
  userMap?: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<{ projects: BundleProject[]; warnings: string[] }> {
  const {
    account,
    token,
    portfolioCode,
    startDate,
    defaultDueDate,
    userMap = {},
    fetchImpl = globalThis.fetch,
  } = params;
  const baseUrl = (params.githubBaseUrl ?? 'https://api.github.com').replace(/\/$/, '');
  const warnings: string[] = [];
  const maxRepos = account.maxRepos ?? 200;
  const maxIssues = account.maxIssuesPerRepo ?? 50;
  const affiliation = account.includeOrgs === false ? 'owner' : 'owner,collaborator,organization_member';
  const ownerFilter = account.ownersFilter?.length
    ? new Set(account.ownersFilter.map((o) => o.toLowerCase()))
    : null;

  const repos: GhRepo[] = [];
  if (account.publicUsersMode && account.ownersFilter?.length) {
    for (const owner of account.ownersFilter) {
      let userUrl: string | null = `${baseUrl}/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=updated`;
      while (userUrl && repos.length < maxRepos) {
        const page: { data: GhRepo[]; nextUrl: string | null } = await githubGetJson<GhRepo[]>(userUrl, token, fetchImpl);
        for (const r of page.data) {
          if (!account.includePrivate && r.private) continue;
          if (!account.includeArchived && r.archived) continue;
          if (!account.includeForks && r.fork) continue;
          repos.push(r);
          if (repos.length >= maxRepos) break;
        }
        userUrl = page.nextUrl;
      }
    }
  } else {
    let nextUrl: string | null = `${baseUrl}/user/repos?per_page=100&sort=updated&affiliation=${encodeURIComponent(affiliation)}`;
    while (nextUrl && repos.length < maxRepos) {
      const page: { data: GhRepo[]; nextUrl: string | null } = await githubGetJson<GhRepo[]>(nextUrl, token, fetchImpl);
      for (const r of page.data) {
        if (!account.includePrivate && r.private) continue;
        if (!account.includeArchived && r.archived) continue;
        if (!account.includeForks && r.fork) continue;
        if (ownerFilter && !ownerFilter.has(r.owner.login.toLowerCase())) continue;
        repos.push(r);
        if (repos.length >= maxRepos) break;
      }
      nextUrl = page.nextUrl;
    }
  }

  const projects: BundleProject[] = [];
  for (const repo of repos) {
    const slug = repo.full_name.toLowerCase();
    const tags = Array.from(
      new Set([
        'github',
        account.label.toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
        ...(repo.language ? [repo.language.toLowerCase()] : []),
        ...(repo.private ? ['private'] : ['public']),
        ...(repo.topics ?? []).slice(0, 6),
      ]),
    );

    const epics: BundleEpic[] = [];
    const tasks: BundleTask[] = [];
    const milestoneKeyByNumber = new Map<number, string>();

    if (repo.has_issues) {
      try {
        const msRes = await githubGetJson<GhMilestone[]>(
          `${baseUrl}/repos/${repo.full_name}/milestones?state=open&per_page=50`,
          token,
          fetchImpl,
        );
        for (const ms of msRes.data) {
          const epicKey = `gh:${slug}:ms:${ms.number}`;
          milestoneKeyByNumber.set(ms.number, epicKey);
          epics.push({
            epicKey,
            title: ms.title,
            description: (ms.description ?? `GitHub Milestone #${ms.number} for ${repo.full_name}`).slice(0, 2000),
            dueDate: clampDate(ms.due_on, defaultDueDate, startDate),
            labels: ['epic', 'github', 'milestone'],
            source: 'github_milestone',
          });
        }
      } catch (err) {
        warnings.push(`[${account.label}] Milestones skipped for ${repo.full_name}: ${err instanceof Error ? err.message : String(err)}`);
      }

      try {
        const issRes = await githubGetJson<GhIssue[]>(
          `${baseUrl}/repos/${repo.full_name}/issues?state=open&per_page=${Math.min(100, maxIssues)}`,
          token,
          fetchImpl,
        );
        for (const iss of issRes.data) {
          if (iss.pull_request && !account.includePrs) continue;
          const labels = iss.labels.map((l) => l.name);
          const mappedAssignee =
            (iss.assignees ?? []).map((a) => userMap[a.login]).find(Boolean) ?? null;
          const epicKey = iss.milestone ? milestoneKeyByNumber.get(iss.milestone.number) ?? null : null;
          tasks.push({
            externalKey: `gh:${slug}:issue:${iss.number}`,
            title: iss.title.slice(0, 200),
            description: [
              iss.body ? iss.body.slice(0, 3200) : '',
              `\n\nSource: ${iss.html_url}`,
            ].join('').trim().slice(0, 3900),
            priority: inferPriorityFromLabels(labels),
            dueDate: clampDate(iss.milestone?.due_on, defaultDueDate, startDate),
            labels: Array.from(new Set([...labels, iss.pull_request ? 'pr' : 'github'])).slice(0, 10),
            estimateHours: 4,
            assigneeId: mappedAssignee,
            sourceUrl: iss.html_url,
            epicKey,
          });
          if (tasks.length >= maxIssues) break;
        }
      } catch (err) {
        warnings.push(`[${account.label}] Issues skipped for ${repo.full_name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    projects.push({
      code: '', // Assigned uniquely during merge
      name: repo.name.slice(0, 120),
      description: (repo.description || `Imported from GitHub repository ${repo.full_name} (${account.label}).`).slice(0, 2000),
      portfolioCode,
      priority: repo.private ? 'high' : 'medium',
      startDate,
      targetDate: defaultDueDate,
      budgetInr: 0,
      tags,
      sources: [{ kind: 'github', ref: repo.html_url, accountLabel: account.label, isPrivate: repo.private }],
      epics,
      tasks,
      repoSlug: slug,
    });
  }

  return { projects, warnings };
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function readGitRemoteOrigin(dir: string): string | null {
  try {
    const out = execFileSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

async function detectLocalProjectTags(dir: string): Promise<string[]> {
  const tags = new Set<string>(['local']);
  for (const m of PROJECT_MARKERS) {
    if (await exists(path.join(dir, m.file))) {
      tags.add(m.tag);
    }
  }
  const pkgPath = path.join(dir, 'package.json');
  if (await exists(pkgPath)) {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps.next) tags.add('nextjs');
      if (deps.react) tags.add('react');
      if (deps.express) tags.add('express');
      if (deps.pg) tags.add('postgres');
      if (deps.tailwindcss) tags.add('tailwind');
    } catch {
      // Ignore malformed package.json
    }
  }
  return Array.from(tags);
}

async function extractMarkdownChecklists(
  dir: string,
  maxTasks: number,
  defaultDueDate: string,
): Promise<BundleTask[]> {
  const candidates = ['TODO.md', 'ROADMAP.md', 'README.md', 'TASKS.md'];
  const tasks: BundleTask[] = [];
  for (const file of candidates) {
    const full = path.join(dir, file);
    if (!(await exists(full))) continue;
    const text = await fs.readFile(full, 'utf8').catch(() => '');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*[-*]\s+\[ \]\s+(.+)$/);
      if (!m) continue;
      const title = m[1].trim().replace(/[`*_]+/g, '').slice(0, 180);
      if (title.length < 2) continue;
      tasks.push({
        externalKey: `local:${path.basename(dir)}:md:${file}:${i + 1}`,
        title,
        description: `Checklist item extracted from ${file}:${i + 1}.`,
        priority: 'medium',
        dueDate: defaultDueDate,
        labels: ['checklist', file.toLowerCase().replace('.md', '')],
        estimateHours: 2,
      });
      if (tasks.length >= maxTasks) return tasks;
    }
  }
  return tasks;
}

async function scanCodeTodos(
  rootDir: string,
  ignoreDirs: Set<string>,
  maxTodos: number,
  defaultDueDate: string,
): Promise<BundleTask[]> {
  const found: BundleTask[] = [];

  async function walk(dir: string, depth: number) {
    if (found.length >= maxTodos || depth > 4) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (found.length >= maxTodos) return;
      if (entry.isDirectory()) {
        if (ignoreDirs.has(entry.name) || entry.name.startsWith('.')) continue;
        await walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
        if (/\.(test|spec)\.[^.]+$/i.test(entry.name)) continue;
        const full = path.join(dir, entry.name);
        const stat = await fs.stat(full).catch(() => null);
        if (!stat || stat.size > 250_000) continue;
        const content = await fs.readFile(full, 'utf8').catch(() => '');
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const m = lines[i].match(/(?:\/\/|#|\/\*|--)\s*(TODO|FIXME|HACK)[:\s-]+(.{3,140})/i);
          if (!m) continue;
          const rel = path.relative(rootDir, full).replace(/\\/g, '/');
          const kind = m[1].toUpperCase();
          found.push({
            externalKey: `local:${path.basename(rootDir)}:todo:${rel}:${i + 1}`,
            title: `[${kind}] ${m[2].trim().slice(0, 160)}`,
            description: `Found in \`${rel}:${i + 1}\``,
            priority: kind === 'FIXME' ? 'high' : 'low',
            dueDate: defaultDueDate,
            labels: ['tech-debt', kind.toLowerCase()],
            estimateHours: 2,
          });
          if (found.length >= maxTodos) return;
        }
      }
    }
  }

  await walk(rootDir, 0);
  return found;
}

async function detectHygieneTasks(dir: string, defaultDueDate: string): Promise<BundleTask[]> {
  const tasks: BundleTask[] = [];
  if (!(await exists(path.join(dir, 'README.md')))) {
    tasks.push({
      externalKey: `local:${path.basename(dir)}:hygiene:readme`,
      title: 'Add README with setup and deployment steps',
      description: `No README.md detected in ${path.basename(dir)}.`,
      priority: 'low',
      dueDate: defaultDueDate,
      labels: ['docs', 'hygiene'],
      estimateHours: 2,
    });
  }
  if (!(await exists(path.join(dir, '.gitignore')))) {
    tasks.push({
      externalKey: `local:${path.basename(dir)}:hygiene:gitignore`,
      title: 'Add .gitignore to protect secrets and build artifacts',
      description: `No .gitignore detected in ${path.basename(dir)}.`,
      priority: 'high',
      dueDate: defaultDueDate,
      labels: ['security', 'hygiene'],
      estimateHours: 1,
    });
  }
  if (!(await exists(path.join(dir, '.github', 'workflows')))) {
    tasks.push({
      externalKey: `local:${path.basename(dir)}:hygiene:ci`,
      title: 'Add CI workflow for typecheck, tests, and build',
      description: `No .github/workflows directory detected in ${path.basename(dir)}.`,
      priority: 'medium',
      dueDate: defaultDueDate,
      labels: ['ci', 'hygiene'],
      estimateHours: 4,
    });
  }
  return tasks;
}

async function extractLocalProjectProfile(dir: string): Promise<{
  summary: string;
  subfolders: string[];
  scripts: string[];
}> {
  const interesting = ['frontend', 'backend', 'api', 'server', 'client', 'web', 'app', 'admin', 'prisma', 'infra', 'docs', 'tests', 'scripts', 'supabase'];
  const subfolders: string[] = [];
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.isDirectory() && interesting.includes(e.name.toLowerCase())) {
      subfolders.push(e.name);
    }
  }

  let summary = '';
  let scripts: string[] = [];
  const pkgPath = path.join(dir, 'package.json');
  if (await exists(pkgPath)) {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8')) as {
        description?: string;
        scripts?: Record<string, string>;
      };
      if (typeof pkg.description === 'string' && pkg.description.trim()) {
        summary = pkg.description.trim();
      }
      if (pkg.scripts) {
        scripts = Object.keys(pkg.scripts).slice(0, 8);
      }
    } catch {
      // ignore
    }
  }

  if (!summary) {
    const readmePath = path.join(dir, 'README.md');
    if (await exists(readmePath)) {
      const text = await fs.readFile(readmePath, 'utf8').catch(() => '');
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('!') && !l.startsWith('```') && !l.startsWith('<'));
      summary = lines.slice(0, 2).join(' — ').replace(/^#+\s*/g, '').slice(0, 280);
    }
  }

  return { summary, subfolders, scripts };
}

export async function discoverLocalProjects(params: {
  root: LocalRootConfig;
  portfolioCode: string;
  startDate: string;
  defaultDueDate: string;
  scanTodos?: boolean;
  maxTodosPerProject?: number;
  maxChecklistTasks?: number;
}): Promise<BundleProject[]> {
  const {
    root,
    portfolioCode,
    startDate,
    defaultDueDate,
    scanTodos = true,
    maxTodosPerProject = 10,
    maxChecklistTasks = 15,
  } = params;
  const maxDepth = root.maxDepth ?? 2;
  const ignoreDirs = new Set([...DEFAULT_IGNORE_DIRS, ...(root.ignoreDirs ?? [])]);
  const projectDirs: string[] = [];

  async function isProjectDir(dir: string): Promise<boolean> {
    if (await exists(path.join(dir, '.git'))) return true;
    for (const m of PROJECT_MARKERS) {
      if (await exists(path.join(dir, m.file))) return true;
    }
    return false;
  }

  async function walk(dir: string, depth: number) {
    if (depth > maxDepth) return;
    if (depth > 0 && (await isProjectDir(dir))) {
      projectDirs.push(dir);
      return; // Treat matched folder as project root (don't recurse into frontend/backend subdirs as separate projects)
    }
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (ignoreDirs.has(entry.name) || entry.name.startsWith('.')) continue;
      await walk(path.join(dir, entry.name), depth + 1);
    }
  }

  if (!(await exists(root.path))) return [];
  if (await isProjectDir(root.path)) {
    projectDirs.push(root.path);
  } else {
    await walk(root.path, 0);
  }

  const projects: BundleProject[] = [];
  for (const dir of projectDirs) {
    const folderName = path.basename(dir);
    const originUrl = readGitRemoteOrigin(dir);
    const repoSlug = normalizeGithubSlug(originUrl);
    const tags = await detectLocalProjectTags(dir);
    const epics: BundleEpic[] = [];
    const tasks: BundleTask[] = [];

    const mdTasks = await extractMarkdownChecklists(dir, maxChecklistTasks, defaultDueDate);
    if (mdTasks.length > 0) {
      const epicKey = `local:${folderName}:epic:roadmap`;
      epics.push({
        epicKey,
        title: `${folderName} — Planned Checklist Items`,
        description: 'Open checklist items discovered in local markdown files.',
        dueDate: defaultDueDate,
        labels: ['epic', 'roadmap'],
        source: 'readme_checklist',
      });
      for (const t of mdTasks) tasks.push({ ...t, epicKey });
    }

    if (scanTodos) {
      const todoTasks = await scanCodeTodos(dir, ignoreDirs, maxTodosPerProject, defaultDueDate);
      if (todoTasks.length > 0) {
        const epicKey = `local:${folderName}:epic:todos`;
        epics.push({
          epicKey,
          title: `${folderName} — Tech Debt & Code TODOs`,
          description: 'Actionable TODO/FIXME/HACK comments scanned from local source files.',
          dueDate: defaultDueDate,
          labels: ['epic', 'tech-debt'],
          source: 'code_todos',
        });
        for (const t of todoTasks) tasks.push({ ...t, epicKey });
      }
    }

    const hygieneTasks = await detectHygieneTasks(dir, defaultDueDate);
    if (hygieneTasks.length > 0) {
      const epicKey = `local:${folderName}:epic:hygiene`;
      epics.push({
        epicKey,
        title: `${folderName} — Engineering & Ops Hygiene`,
        description: 'Baseline repository, docs, security, and CI checks.',
        dueDate: defaultDueDate,
        labels: ['epic', 'hygiene'],
        source: 'hygiene',
      });
      for (const t of hygieneTasks) tasks.push({ ...t, epicKey });
    }

    const profile = await extractLocalProjectProfile(dir);
    // Add structured delivery epic from real detected architecture/subfolders
    const hasDeliverySignals = profile.subfolders.length > 0 || tags.includes('docker') || tags.includes('prisma') || tags.includes('nextjs');
    if (hasDeliverySignals) {
      const epicKey = `local:${folderName}:epic:delivery`;
      const partsDesc = profile.subfolders.length ? `Modules: ${profile.subfolders.join(', ')}.` : '';
      const scriptsDesc = profile.scripts.length ? ` Scripts: ${profile.scripts.join(', ')}.` : '';
      epics.push({
        epicKey,
        title: `${folderName} — Delivery & Architecture Readiness`,
        description: `Structured delivery tracking generated from project layout. ${partsDesc}${scriptsDesc}`.trim(),
        dueDate: defaultDueDate,
        labels: ['epic', 'architecture'],
        source: 'starter',
      });

      if (profile.subfolders.some((s) => /frontend|web|client|app|admin/i.test(s)) || tags.includes('nextjs') || tags.includes('react')) {
        tasks.push({
          externalKey: `local:${folderName}:arch:frontend`,
          title: `Review UI, responsive layout & build (${folderName})`,
          description: `Verify frontend routes, error states, and production build. ${partsDesc}`,
          priority: 'medium',
          dueDate: defaultDueDate,
          labels: ['frontend', 'delivery'],
          estimateHours: 4,
          epicKey,
        });
      }
      if (profile.subfolders.some((s) => /backend|api|server/i.test(s)) || tags.includes('express') || tags.includes('rust') || tags.includes('python')) {
        tasks.push({
          externalKey: `local:${folderName}:arch:backend`,
          title: `Review API validation, auth & error handling (${folderName})`,
          description: `Audit backend endpoints, input validation, auth guards, and environment secrets.`,
          priority: 'high',
          dueDate: defaultDueDate,
          labels: ['backend', 'security'],
          estimateHours: 4,
          epicKey,
        });
      }
      if (profile.subfolders.includes('prisma') || tags.includes('prisma') || tags.includes('postgres')) {
        tasks.push({
          externalKey: `local:${folderName}:arch:db`,
          title: `Verify database schema, migrations & backups (${folderName})`,
          description: `Confirm migrations run cleanly on empty & populated databases and backups are documented.`,
          priority: 'high',
          dueDate: defaultDueDate,
          labels: ['database', 'ops'],
          estimateHours: 3,
          epicKey,
        });
      }
      if (tags.includes('docker')) {
        tasks.push({
          externalKey: `local:${folderName}:arch:deploy`,
          title: `Verify Docker / deployment health checks (${folderName})`,
          description: `Test container startup, env var requirements, and healthcheck probe before release.`,
          priority: 'medium',
          dueDate: defaultDueDate,
          labels: ['docker', 'ops'],
          estimateHours: 2,
          epicKey,
        });
      }
    }

    const descParts = [
      profile.summary || `Local project at ${dir}.`,
      repoSlug ? `GitHub: https://github.com/${repoSlug}.` : 'Local-only (no GitHub remote yet).',
      `Stack: ${tags.join(', ')}.`,
      profile.subfolders.length ? `Folders: ${profile.subfolders.join(', ')}.` : '',
    ].filter(Boolean);

    projects.push({
      code: '',
      name: folderName.slice(0, 120),
      description: descParts.join(' ').slice(0, 2000),
      portfolioCode,
      priority: 'medium',
      startDate,
      targetDate: defaultDueDate,
      budgetInr: 0,
      tags,
      sources: [{ kind: 'local', ref: dir, accountLabel: root.label ?? 'local' }],
      epics,
      tasks,
      repoSlug,
      localPath: dir,
    });
  }

  return projects;
}

function ensureStarterEpicAndTasks(project: BundleProject): void {
  if (project.epics.length > 0 || project.tasks.length > 0) return;
  const epicKey = `starter:${project.name.toLowerCase()}:epic:kickoff`;
  project.epics.push({
    epicKey,
    title: `${project.name} — Kickoff & Delivery Readiness`,
    description: 'Starter epic auto-created because no open milestones, issues, or TODO checklists were found.',
    dueDate: project.targetDate,
    labels: ['epic', 'kickoff'],
    source: 'starter',
  });
  project.tasks.push(
    {
      externalKey: `${epicKey}:t1`,
      title: `Review architecture, scope & owner for ${project.name}`,
      description: `Confirm project owner, timeline, and delivery priorities on the ${project.name} board.`,
      priority: 'medium',
      dueDate: project.targetDate,
      labels: ['kickoff', 'planning'],
      estimateHours: 2,
      epicKey,
    },
    {
      externalKey: `${epicKey}:t2`,
      title: `Verify repo access, CI checks & security baseline for ${project.name}`,
      description: 'Ensure tests, secret scanning, and branch protections are configured before active sprints.',
      priority: 'medium',
      dueDate: project.targetDate,
      labels: ['kickoff', 'security'],
      estimateHours: 3,
      epicKey,
    },
  );
}

/**
 * Merges GitHub & local projects, deduplicating by normalized `owner/repo` slug
 * (so a D-drive clone of a GitHub repo becomes ONE unified project!), then assigns
 * unique 2–8 char uppercase project codes and ensures every project has epics & tasks.
 */
export function buildBulkImportBundle(params: {
  config: BulkImportConfig;
  githubProjects: BundleProject[];
  localProjects: BundleProject[];
  warnings?: string[];
  githubAccountsScanned?: number;
  now?: Date;
}): BulkImportBundle {
  const now = params.now ?? new Date();
  const bySlug = new Map<string, BundleProject>();
  const merged: BundleProject[] = [];
  let mergedDuplicates = 0;

  for (const proj of [...params.githubProjects, ...params.localProjects]) {
    if (proj.repoSlug && bySlug.has(proj.repoSlug)) {
      const existing = bySlug.get(proj.repoSlug)!;
      existing.sources.push(...proj.sources);
      existing.tags = Array.from(new Set([...existing.tags, ...proj.tags]));
      if (proj.localPath && !existing.localPath) existing.localPath = proj.localPath;
      const existingEpicKeys = new Set(existing.epics.map((e) => e.epicKey));
      for (const e of proj.epics) {
        if (!existingEpicKeys.has(e.epicKey)) existing.epics.push(e);
      }
      const existingTaskTitles = new Set(existing.tasks.map((t) => t.title.toLowerCase()));
      for (const t of proj.tasks) {
        if (!existingTaskTitles.has(t.title.toLowerCase())) existing.tasks.push(t);
      }
      mergedDuplicates++;
      continue;
    }
    if (proj.repoSlug) bySlug.set(proj.repoSlug, proj);
    merged.push(proj);
  }

  const usedCodes = new Set<string>();
  const createStarter = params.config.rules?.createStarterEpics !== false;
  const groupByCategory = params.config.rules?.groupByPortfolioCategory === true;
  let totalEpics = 0;
  let totalTasks = 0;
  const portfolioCodes = new Set<string>(
    groupByCategory ? [] : [params.config.planner.defaultPortfolioCode.toUpperCase()],
  );

  for (const proj of merged) {
    if (groupByCategory) {
      proj.portfolioCode = classifyPortfolioCategory(proj);
    } else {
      proj.portfolioCode = (proj.portfolioCode || params.config.planner.defaultPortfolioCode).toUpperCase();
    }
    portfolioCodes.add(proj.portfolioCode);
    proj.code = generateProjectCode(proj.name, usedCodes);
    if (createStarter) ensureStarterEpicAndTasks(proj);
    totalEpics += proj.epics.length;
    totalTasks += proj.tasks.length;
  }

  const portfolios = Array.from(portfolioCodes).map((code) => {
    if (code in PORTFOLIO_CATEGORY_META) {
      const meta = PORTFOLIO_CATEGORY_META[code as PortfolioCategory];
      return { code, name: meta.name, description: meta.description, budgetInr: 0 };
    }
    return {
      code,
      name:
        code === params.config.planner.defaultPortfolioCode.toUpperCase()
          ? params.config.planner.defaultPortfolioName
          : `${code} Portfolio`,
      description:
        code === params.config.planner.defaultPortfolioCode.toUpperCase()
          ? params.config.planner.defaultPortfolioDescription ?? 'Bulk-imported GitHub & local projects.'
          : `Auto-created portfolio for bulk-imported projects (${code}).`,
      budgetInr:
        code === params.config.planner.defaultPortfolioCode.toUpperCase()
          ? params.config.planner.defaultPortfolioBudgetInr ?? 0
          : 0,
    };
  });

  return {
    generatedAt: now.toISOString(),
    portfolios,
    projects: merged,
    summary: {
      githubAccountsScanned: params.githubAccountsScanned ?? 0,
      githubReposDiscovered: params.githubProjects.length,
      localProjectsDiscovered: params.localProjects.length,
      mergedDuplicates,
      totalProjects: merged.length,
      totalEpics,
      totalTasks,
      warnings: params.warnings ?? [],
    },
  };
}

/**
 * Idempotently imports a generated bundle into a running AGBTech Planner API.
 * Re-running skips existing portfolios, projects (by code), and tasks (by title).
 */
export async function applyBundleToPlannerApi(params: {
  bundle: BulkImportBundle;
  apiUrl: string;
  cookie?: string;
  demoUserId?: string;
  defaultOwnerId?: string;
  defaultOwnerEmail?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  portfoliosCreated: number;
  projectsCreated: number;
  projectsSkipped: number;
  tasksCreated: number;
  tasksSkipped: number;
  errors: string[];
}> {
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const base = params.apiUrl.replace(/\/$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.cookie) headers.Cookie = params.cookie;
  if (params.demoUserId) headers['x-demo-user-id'] = params.demoUserId;

  const stats = {
    portfoliosCreated: 0,
    projectsCreated: 0,
    projectsSkipped: 0,
    tasksCreated: 0,
    tasksSkipped: 0,
    errors: [] as string[],
  };

  // Load current workspace to find existing portfolios, projects, users, and tasks
  const wsRes = await fetchImpl(`${base}/workspace`, { headers });
  if (!wsRes.ok) {
    throw new Error(`Failed to fetch Planner workspace (${wsRes.status}). Check session cookie / DEMO_MODE.`);
  }
  const ws = (await wsRes.json()) as {
    currentUser: { id: string; email: string };
    users: Array<{ id: string; email: string }>;
    portfolios: Array<{ id: string; code: string }>;
    projects: Array<{ id: string; code: string; name: string }>;
    tasks: Array<{ id: string; projectId: string; title: string }>;
  };

  const ownerId =
    params.defaultOwnerId ||
    (params.defaultOwnerEmail
      ? ws.users.find((u) => u.email.toLowerCase() === params.defaultOwnerEmail!.toLowerCase())?.id
      : undefined) ||
    ws.currentUser.id;

  const portfolioIdByCode = new Map(ws.portfolios.map((pf) => [pf.code.toUpperCase(), pf.id]));
  for (const pf of params.bundle.portfolios) {
    const code = pf.code.toUpperCase();
    if (portfolioIdByCode.has(code)) continue;
    const createRes = await fetchImpl(`${base}/portfolios`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        code,
        name: pf.name,
        description: pf.description,
        budgetInr: pf.budgetInr,
      }),
    });
    if (!createRes.ok) {
      stats.errors.push(`Portfolio ${code}: HTTP ${createRes.status}`);
      continue;
    }
    const created = (await createRes.json()) as { id: string };
    portfolioIdByCode.set(code, created.id);
    stats.portfoliosCreated++;
  }

  const projectByCode = new Map(ws.projects.map((p) => [p.code.toUpperCase(), p.id]));
  const taskTitlesByProject = new Map<string, Set<string>>();
  for (const t of ws.tasks) {
    const set = taskTitlesByProject.get(t.projectId) ?? new Set<string>();
    set.add(t.title.toLowerCase());
    taskTitlesByProject.set(t.projectId, set);
  }

  for (const proj of params.bundle.projects) {
    const pfId = portfolioIdByCode.get(proj.portfolioCode.toUpperCase());
    if (!pfId) {
      stats.errors.push(`Project ${proj.code}: portfolio ${proj.portfolioCode} unavailable`);
      continue;
    }

    let projectId = projectByCode.get(proj.code.toUpperCase());
    if (projectId) {
      stats.projectsSkipped++;
    } else {
      const pRes = await fetchImpl(`${base}/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          portfolioId: pfId,
          code: proj.code,
          name: proj.name,
          description: proj.description,
          ownerId,
          priority: proj.priority,
          startDate: proj.startDate,
          targetDate: proj.targetDate,
          budgetInr: proj.budgetInr,
          tags: proj.tags,
        }),
      });
      if (!pRes.ok) {
        const msg = await pRes.text().catch(() => '');
        stats.errors.push(`Project ${proj.code} (${proj.name}): HTTP ${pRes.status} ${msg.slice(0, 120)}`);
        continue;
      }
      const createdProj = (await pRes.json()) as { id: string };
      projectId = createdProj.id;
      projectByCode.set(proj.code.toUpperCase(), projectId);
      stats.projectsCreated++;
    }

    const existingTitles = taskTitlesByProject.get(projectId) ?? new Set<string>();
    // Represent Epics as top-level labelled epic cards on the project board (with tasks referencing them)
    for (const epic of proj.epics) {
      const epicTitle = `[EPIC] ${epic.title}`.slice(0, 200);
      if (existingTitles.has(epicTitle.toLowerCase())) {
        stats.tasksSkipped++;
        continue;
      }
      const tRes = await fetchImpl(`${base}/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId,
          title: epicTitle,
          description: epic.description,
          priority: 'high',
          dueDate: epic.dueDate,
          labels: Array.from(new Set(['epic', ...epic.labels])).slice(0, 10),
          estimateHours: 8,
        }),
      });
      if (tRes.ok) {
        existingTitles.add(epicTitle.toLowerCase());
        stats.tasksCreated++;
      } else {
        stats.errors.push(`Epic ${epicTitle} on ${proj.code}: HTTP ${tRes.status}`);
      }
    }

    for (const task of proj.tasks) {
      if (existingTitles.has(task.title.toLowerCase())) {
        stats.tasksSkipped++;
        continue;
      }
      const tRes = await fetchImpl(`${base}/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId,
          title: task.title,
          description: task.description,
          assigneeId: task.assigneeId ?? null,
          priority: task.priority,
          dueDate: task.dueDate,
          labels: task.labels.slice(0, 10),
          estimateHours: task.estimateHours,
        }),
      });
      if (tRes.ok) {
        existingTitles.add(task.title.toLowerCase());
        stats.tasksCreated++;
      } else {
        stats.errors.push(`Task "${task.title}" on ${proj.code}: HTTP ${tRes.status}`);
      }
    }
    taskTitlesByProject.set(projectId, existingTitles);
  }

  return stats;
}
