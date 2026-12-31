import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BulkImportBundle } from '../src/scripts/bulkImportLib.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

interface GithubProjectV2DraftItem {
  key: string;
  kind: 'epic' | 'task';
  title: string;
  body: string;
  status: 'Backlog' | 'To Do';
  portfolio: string;
  projectCode: string;
  projectName: string;
  priority: string;
  source: 'github' | 'local' | 'github+local';
  dueDate: string;
  labels: string[];
  linkedRepoUrl: string | null;
}

interface GithubProjectV2Blueprint {
  generatedAt: string;
  mode: 'local_blueprint_dry_run';
  targetOwner: string;
  projectTitle: string;
  fields: Array<{
    name: string;
    dataType: 'SINGLE_SELECT' | 'TEXT' | 'DATE';
    options?: string[];
  }>;
  summary: {
    totalPortfolios: number;
    totalProjects: number;
    totalEpicItems: number;
    totalTaskItems: number;
    totalDraftItems: number;
    byPortfolio: Record<string, { projects: number; items: number }>;
  };
  items: GithubProjectV2DraftItem[];
}

function buildBlueprint(bundle: BulkImportBundle, owner: string, title: string): GithubProjectV2Blueprint {
  const portfolioNames = new Map(bundle.portfolios.map((pf) => [pf.code, pf.name]));
  const items: GithubProjectV2DraftItem[] = [];
  const byPortfolio: Record<string, { projects: number; items: number }> = {};

  for (const proj of bundle.projects) {
    const pfName = portfolioNames.get(proj.portfolioCode) ?? proj.portfolioCode;
    if (!byPortfolio[pfName]) byPortfolio[pfName] = { projects: 0, items: 0 };
    byPortfolio[pfName].projects++;

    const hasGh = proj.sources.some((s) => s.kind === 'github');
    const hasLocal = proj.sources.some((s) => s.kind === 'local');
    const source: GithubProjectV2DraftItem['source'] = hasGh && hasLocal ? 'github+local' : hasGh ? 'github' : 'local';
    const linkedRepoUrl = proj.repoSlug ? `https://github.com/${proj.repoSlug}` : null;

    for (const epic of proj.epics) {
      items.push({
        key: epic.epicKey,
        kind: 'epic',
        title: `[${proj.code}] [EPIC] ${epic.title}`,
        body: [
          epic.description,
          '',
          `Project: **${proj.name}** (\`${proj.code}\`)`,
          `Portfolio: **${pfName}**`,
          linkedRepoUrl ? `Repo: ${linkedRepoUrl}` : `Source: Local folder`,
        ].join('\n'),
        status: 'Backlog',
        portfolio: pfName,
        projectCode: proj.code,
        projectName: proj.name,
        priority: 'high',
        source,
        dueDate: epic.dueDate,
        labels: Array.from(new Set(['epic', ...epic.labels])),
        linkedRepoUrl,
      });
      byPortfolio[pfName].items++;
    }

    for (const task of proj.tasks) {
      items.push({
        key: task.externalKey,
        kind: 'task',
        title: `[${proj.code}] ${task.title}`,
        body: [
          task.description,
          '',
          `Project: **${proj.name}** (\`${proj.code}\`)`,
          `Portfolio: **${pfName}**`,
          task.sourceUrl ? `Source: ${task.sourceUrl}` : linkedRepoUrl ? `Repo: ${linkedRepoUrl}` : 'Source: Local folder',
        ].join('\n'),
        status: task.priority === 'critical' || task.priority === 'high' ? 'To Do' : 'Backlog',
        portfolio: pfName,
        projectCode: proj.code,
        projectName: proj.name,
        priority: task.priority,
        source,
        dueDate: task.dueDate,
        labels: task.labels,
        linkedRepoUrl,
      });
      byPortfolio[pfName].items++;
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    mode: 'local_blueprint_dry_run',
    targetOwner: owner,
    projectTitle: title,
    fields: [
      { name: 'Status', dataType: 'SINGLE_SELECT', options: ['Backlog', 'To Do', 'In Progress', 'In Review', 'Blocked', 'Done'] },
      { name: 'Portfolio', dataType: 'SINGLE_SELECT', options: Array.from(portfolioNames.values()) },
      { name: 'Priority', dataType: 'SINGLE_SELECT', options: ['critical', 'high', 'medium', 'low'] },
      { name: 'Source', dataType: 'SINGLE_SELECT', options: ['github', 'local', 'github+local'] },
      { name: 'Project Code', dataType: 'TEXT' },
      { name: 'Target Date', dataType: 'DATE' },
    ],
    summary: {
      totalPortfolios: bundle.portfolios.length,
      totalProjects: bundle.projects.length,
      totalEpicItems: items.filter((i) => i.kind === 'epic').length,
      totalTaskItems: items.filter((i) => i.kind === 'task').length,
      totalDraftItems: items.length,
      byPortfolio,
    },
    items,
  };
}

async function main() {
  const bundlePath = getArg('--bundle') || path.join(__dirname, 'bulk-import-bundle.json');
  const outPath = getArg('--out') || path.join(__dirname, 'github-project-v2-blueprint.json');
  const owner = getArg('--owner') || 'agbtechnologies247';
  const title = getArg('--title') || 'AGBTech Master Portfolio Board';
  const apply = process.argv.includes('--apply');

  const bundle = JSON.parse(await fs.readFile(bundlePath, 'utf8')) as BulkImportBundle;
  const blueprint = buildBlueprint(bundle, owner, title);

  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(blueprint, null, 2), 'utf8');

  console.log('=== Local GitHub Projects v2 Blueprint ===');
  console.log(`Target owner    : ${blueprint.targetOwner}`);
  console.log(`Project title   : ${blueprint.projectTitle}`);
  console.log(`Total portfolios: ${blueprint.summary.totalPortfolios}`);
  console.log(`Total projects  : ${blueprint.summary.totalProjects}`);
  console.log(`Epic items      : ${blueprint.summary.totalEpicItems}`);
  console.log(`Task items      : ${blueprint.summary.totalTaskItems}`);
  console.log(`Total items     : ${blueprint.summary.totalDraftItems}`);
  console.log('By portfolio:');
  for (const [pf, stats] of Object.entries(blueprint.summary.byPortfolio)) {
    console.log(`  - ${pf}: ${stats.projects} project(s), ${stats.items} board item(s)`);
  }
  console.log(`Saved locally to: ${outPath}`);

  if (apply) {
    const token = process.env.GH_PROJECT_TOKEN || process.env.GH_TOKEN_ORG;
    if (!token) {
      console.error('\nRefusing to apply to GitHub: run `gh auth refresh -h github.com -s project` and set GH_PROJECT_TOKEN.');
      process.exit(1);
    }
    console.error('\nRemote GitHub Projects v2 creation is intentionally gated until you approve the local blueprint and confirm `project` token scope.');
    process.exit(1);
  }
  console.log('\nLOCAL BLUEPRINT complete (zero changes sent to GitHub).');
}

main().catch((err) => {
  console.error('Blueprint generation failed:', err);
  process.exit(1);
});
