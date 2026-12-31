import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createApp } from './app.js';
import { createSession } from './auth/sessions.js';
import { config } from './config.js';
import { encryptToken } from './integrations/crypto.js';
import { applyGithubItemsIdempotently } from './integrations/githubProjects.js';
import { memoryStore } from './store/memoryStore.js';
import { toDeterministicUuid } from './store/postgresPersistence.js';
import type { IntegrationConfig } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

async function withServer(fn: (baseUrl: string) => Promise<void>) {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

function signWebhook(body: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

function authCookie(userId: string) {
  return `${config.sessionCookieName}=${createSession(userId, memoryStore.organization.id).rawToken}`;
}

// ---------------------------------------------------------------------------
// 1. GitHub webhook must fetch item by node ID and never clobber stored data
// ---------------------------------------------------------------------------
test('Phase 5.1: GitHub projects_v2_item webhook fetches real item and never overwrites missing fields', async () => {
  const prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
  const webhookSecret = 'phase5_gh_webhook_secret_12345';
  process.env.GITHUB_WEBHOOK_SECRET = webhookSecret;
  const origFetch = globalThis.fetch;

  const project = memoryStore.projects.find((p) => p.id === 'proj-planner')!;
  const board = memoryStore.boards.find((b) => b.projectId === project.id)!;
  const inProgressCol = board.columns.find((c) => c.key === 'in_progress')!;
  const intId = `int-p5-wh-${crypto.randomUUID().slice(0, 6)}`;
  const projNodeId = `PVT_p5_${crypto.randomUUID().slice(0, 6)}`;
  const itemNodeId = `PVTI_p5_${crypto.randomUUID().slice(0, 6)}`;
  const deliv1 = `deliv-p5-1-${crypto.randomUUID()}`;
  const deliv2 = `deliv-p5-2-${crypto.randomUUID()}`;

  const integration: IntegrationConfig = {
    id: intId,
    organizationId: project.organizationId,
    provider: 'github',
    accountType: 'organization',
    accountLogin: 'agbtechnologies247',
    projectNodeId: projNodeId,
    projectNumber: 12,
    projectTitle: 'Phase 5 Webhook Test Board',
    targetProjectId: project.id,
    targetBoardId: board.id,
    syncMode: 'one_way_readonly',
    tokenCiphertext: encryptToken('ghp_p5_dummy_token_for_fetch'),
    statusColumnMap: { 'In Progress': inProgressCol.id },
    loginUserMap: {},
    status: 'active',
    lastSyncedAt: null,
    createdBy: 'user-ananya',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  memoryStore.integrations.push(integration);

  applyGithubItemsIdempotently({
    integration,
    targetProjectId: project.id,
    targetBoardId: board.id,
    actorUserId: 'user-ananya',
    items: [
      {
        nodeId: itemNodeId,
        contentType: 'issue',
        title: 'Original Confidential Issue',
        body: 'Important private specification',
        status: 'In Progress',
        assigneeLogins: [],
        labels: ['security', 'confidential'],
        url: 'https://github.com/agbtechnologies247/secret-repo/issues/101',
        repoFullName: 'agbtechnologies247/secret-repo',
        repoIsPrivate: true,
        isArchived: false,
        updatedAt: '2026-12-20T00:00:00Z',
      },
    ],
  });

  const link = memoryStore.externalLinks.find((l) => l.integrationId === intId && l.externalNodeId === itemNodeId)!;
  const task = memoryStore.tasks.find((t) => t.id === link.internalId)!;

  let fetchedByNodeId = false;
  let returnPartial = false;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://api.github.com/graphql') {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as { variables?: { itemId?: string } };
      if (parsedBody.variables?.itemId === itemNodeId) {
        fetchedByNodeId = true;
      }
      if (returnPartial) {
        return new Response(
          JSON.stringify({
            data: {
              node: {
                id: itemNodeId,
                isArchived: false,
                updatedAt: '2026-12-22T00:00:00Z',
                fieldValues: { nodes: [] }, // missing Status
                content: {
                  __typename: 'Issue',
                  title: 'Original Confidential Issue (Refreshed)',
                  // body, url, repository, labels intentionally missing
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            node: {
              id: itemNodeId,
              isArchived: false,
              updatedAt: '2026-12-21T00:00:00Z',
              fieldValues: { nodes: [{ name: 'In Progress', field: { name: 'Status' } }] },
              content: {
                __typename: 'Issue',
                title: 'Original Confidential Issue - Updated Title',
                body: 'Important private specification v2',
                url: 'https://github.com/agbtechnologies247/secret-repo/issues/101',
                repository: { nameWithOwner: 'agbtechnologies247/secret-repo', isPrivate: true },
                assignees: { nodes: [] },
                labels: { nodes: [{ name: 'security' }, { name: 'p0' }] },
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return origFetch(input, init);
  };

  try {
    await withServer(async (base) => {
      // Edit event with NO issue or repository in webhook payload
      const rawBody1 = JSON.stringify({
        action: 'edited',
        projects_v2_item: { node_id: itemNodeId, project_node_id: projNodeId, is_archived: false },
      });
      const r1 = await fetch(`${base}/api/v1/integrations/github/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'projects_v2_item',
          'X-GitHub-Delivery': deliv1,
          'X-Hub-Signature-256': signWebhook(rawBody1, webhookSecret),
        },
        body: rawBody1,
      });
      assert.equal(r1.status, 200);
      assert.equal(fetchedByNodeId, true, 'Webhook handler must fetch item from GitHub by node ID');
      assert.equal(task.title, 'Original Confidential Issue - Updated Title');
      assert.equal(task.description, 'Important private specification v2');
      assert.equal(task.columnId, inProgressCol.id);
      assert.equal(task.isPrivateExternal, true, 'Private flag must stay true');
      assert.equal(task.externalUrl, 'https://github.com/agbtechnologies247/secret-repo/issues/101');
      assert.ok(task.labels.includes('security'));
      assert.ok(task.labels.includes('p0'));

      // Partial GraphQL response: missing fields must NEVER overwrite stored values
      returnPartial = true;
      const rawBody2 = JSON.stringify({
        action: 'edited',
        projects_v2_item: { node_id: itemNodeId, project_node_id: projNodeId, is_archived: false },
      });
      const r2 = await fetch(`${base}/api/v1/integrations/github/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'projects_v2_item',
          'X-GitHub-Delivery': deliv2,
          'X-Hub-Signature-256': signWebhook(rawBody2, webhookSecret),
        },
        body: rawBody2,
      });
      assert.equal(r2.status, 200);
      assert.equal(task.title, 'Original Confidential Issue (Refreshed)');
      assert.equal(task.description, 'Important private specification v2', 'Missing body must not wipe description');
      assert.equal(task.columnId, inProgressCol.id, 'Missing status must not reset column to Backlog');
      assert.equal(task.isPrivateExternal, true, 'Missing repository must not flip private flag to false');
      assert.equal(task.externalUrl, 'https://github.com/agbtechnologies247/secret-repo/issues/101', 'Missing URL must not wipe URL');
      assert.ok(task.labels.includes('security'), 'Missing labels must not wipe labels');
    });
  } finally {
    globalThis.fetch = origFetch;
    memoryStore.webhookDeliveries.delete(`github:${deliv1}`);
    memoryStore.webhookDeliveries.delete(`github:${deliv2}`);
    memoryStore.tasks = memoryStore.tasks.filter((t) => t.id !== task.id);
    memoryStore.externalLinks = memoryStore.externalLinks.filter((l) => l.integrationId !== intId);
    memoryStore.integrations = memoryStore.integrations.filter((i) => i.id !== intId);
    if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
  }
});

// ---------------------------------------------------------------------------
// 2. RLS hardening: non-superuser runtime role & full tenant table coverage
// ---------------------------------------------------------------------------
test('Phase 5.2: docker-compose uses non-superuser runtime role and migrations force RLS on all tenant tables', async () => {
  const compose = await fs.readFile(path.join(repoRoot, 'docker-compose.yml'), 'utf8');
  // Backend DATABASE_URL must NOT reuse the postgres superuser POSTGRES_USER
  const pgUserMatch = compose.match(/POSTGRES_USER:\s*(\S+)/);
  const pgUser = pgUserMatch?.[1] ?? '';
  assert.ok(pgUser, 'POSTGRES_USER must be defined');
  const backendSection = compose.slice(compose.indexOf('backend:'));
  assert.equal(
    backendSection.includes(`postgresql://${pgUser}:`),
    false,
    `Backend service must NOT connect as superuser role "${pgUser}"`,
  );
  assert.match(compose, /planner_runtime/, 'docker-compose.yml must configure separate runtime role');

  const migrationsDir = path.join(repoRoot, 'backend/db/migrations');
  const files = (await fs.readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const allSql = (await Promise.all(files.map((f) => fs.readFile(path.join(migrationsDir, f), 'utf8')))).join('\n');

  assert.match(allSql, /NOSUPERUSER/i, 'Migration must ensure runtime role has NOSUPERUSER');
  assert.match(allSql, /NOBYPASSRLS/i, 'Migration must ensure runtime role has NOBYPASSRLS');

  for (const tbl of ['organizations', 'roles', 'user_sessions', 'app_workspace_snapshots', 'app_sessions_store']) {
    assert.match(
      allSql,
      new RegExp(`(ALTER TABLE\\s+${tbl}\\s+ENABLE ROW LEVEL SECURITY|'${tbl}')`, 'i'),
      `Table ${tbl} must have RLS enabled`,
    );
    assert.match(
      allSql,
      new RegExp(`(ALTER TABLE\\s+${tbl}\\s+FORCE ROW LEVEL SECURITY|'${tbl}')`, 'i'),
      `Table ${tbl} must have FORCE ROW LEVEL SECURITY`,
    );
  }
});

test(
  'Phase 5.2 (live PG): wrong tenant ID returns zero rows across every tenant table as non-superuser role',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
    await client.connect();
    try {
      const roleRes = await client.query(
        'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      );
      assert.equal(roleRes.rows[0]?.rolsuper, false, 'Runtime DB role must NOT be superuser');
      assert.equal(roleRes.rows[0]?.rolbypassrls, false, 'Runtime DB role must NOT bypass RLS');

      const tables = [
        'organizations',
        'users',
        'role_bindings',
        'policy_overrides',
        'guest_shares',
        'portfolios',
        'projects',
        'milestones',
        'boards',
        'board_columns',
        'tasks',
        'subtasks',
        'task_dependencies',
        'task_comments',
        'task_activity',
        'attachments',
        'risks_decisions',
        'resource_profiles',
        'subscriptions',
        'webhooks',
        'saved_filters',
        'audit_logs',
        'outbox_events',
        'idempotency_keys',
        'user_sessions',
        'integrations',
        'external_links',
        'sync_cursors',
        'webhook_deliveries',
        'app_workspace_snapshots',
        'app_sessions_store',
      ];

      await client.query('BEGIN');
      await client.query('SELECT set_config($1, $2, true)', [
        'app.current_tenant_id',
        '99999999-9999-4999-8999-999999999999',
      ]);
      for (const tbl of tables) {
        const res = await client.query(`SELECT COUNT(*)::int AS cnt FROM ${tbl}`);
        assert.equal(res.rows[0]?.cnt, 0, `Wrong tenant must see 0 rows in ${tbl}`);
      }
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  },
);

// ---------------------------------------------------------------------------
// 3. Seed SQL IDs must match app deterministic UUIDs
// ---------------------------------------------------------------------------
test('Phase 5.3: seed.sql UUIDs match toDeterministicUuid() for org, portfolios, project, board, columns, and tasks', async () => {
  const seedSql = await fs.readFile(path.join(repoRoot, 'backend/db/seed.sql'), 'utf8');
  const expectedIds = [
    'org-agbtech',
    'pf-agbtechplan',
    'pf-core',
    'pf-platform',
    'proj-planner',
    'board-planner',
    'board-planner-backlog',
    'board-planner-todo',
    'board-planner-in_progress',
    'board-planner-in_review',
    'board-planner-blocked',
    'board-planner-done',
    'task-pln-1',
    'task-pln-2',
    'task-pln-3',
    'task-pln-4',
  ];

  for (const id of expectedIds) {
    const uuid = toDeterministicUuid(id);
    assert.ok(
      seedSql.includes(`'${uuid}'`),
      `seed.sql must use deterministic UUID ${uuid} for ${id} so startup does not collide on unique constraints`,
    );
  }
});

// ---------------------------------------------------------------------------
// 4. Idempotency cache keyed on authenticated org + user, NOT x-org-id header
// ---------------------------------------------------------------------------
test('Phase 5.4: Idempotency cache keys on authenticated org+user and ignores client-sent x-org-id', async () => {
  const adminCookie = authCookie('user-ananya');
  const pmCookie = authCookie('user-priya');
  const key = `idem-p5-${crypto.randomUUID()}`;
  const createdIds: string[] = [];

  try {
    await withServer(async (base) => {
      const payload = {
        projectId: 'proj-upi',
        title: 'Idempotency isolation task',
        priority: 'medium',
        dueDate: '2027-02-01',
      };

      // User A creates task with spoofed x-org-id
      const r1 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
          'x-org-id': 'spoofed-org',
        },
        body: JSON.stringify(payload),
      });
      assert.equal(r1.status, 201);
      const t1 = (await r1.json()) as { id: string };
      createdIds.push(t1.id);

      // User B sends SAME key and SAME spoofed x-org-id -> must NOT replay User A's response!
      const r2 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers: {
          Cookie: pmCookie,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
          'x-org-id': 'spoofed-org',
        },
        body: JSON.stringify(payload),
      });
      assert.equal(r2.status, 201);
      assert.equal(r2.headers.get('x-idempotent-replay'), null, 'User B must not receive User A idempotent replay');
      const t2 = (await r2.json()) as { id: string };
      createdIds.push(t2.id);
      assert.notEqual(t2.id, t1.id, 'User B must get a distinct task, not User A cached task');

      // User A replays SAME key & payload with DIFFERENT x-org-id -> MUST replay User A's original response
      const r3 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
          'x-org-id': 'different-spoofed-org',
        },
        body: JSON.stringify(payload),
      });
      assert.equal(r3.status, 201);
      assert.equal(r3.headers.get('x-idempotent-replay'), 'true');
      const t3 = (await r3.json()) as { id: string };
      assert.equal(t3.id, t1.id);

      // User A reuses key with DIFFERENT payload -> 409 conflict
      const r4 = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers: {
          Cookie: adminCookie,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify({ ...payload, title: 'Different payload' }),
      });
      assert.equal(r4.status, 409);
    });
  } finally {
    memoryStore.tasks = memoryStore.tasks.filter((t) => !createdIds.includes(t.id));
  }
});

// ---------------------------------------------------------------------------
// 5. Review gate cannot be skipped; PATCH /tasks/:id cannot move cards
// ---------------------------------------------------------------------------
test('Phase 5.5: Review gate blocks moving unapproved task to Done and PATCH rejects columnId', async () => {
  const adminCookie = authCookie('user-ananya');
  const reviewerCookie = authCookie('user-meera');
  const headers = { Cookie: adminCookie, 'Content-Type': 'application/json' };
  let taskId = '';

  try {
    await withServer(async (base) => {
      // Cannot create directly in Done on a board with a review gate
      const badCreate = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: 'proj-upi',
          columnId: 'board-upi-done',
          title: 'Sneak straight into Done',
          dueDate: '2027-02-01',
        }),
      });
      assert.equal(badCreate.status, 409, 'Creating directly in Done on a gated board must be blocked');

      // Create normally in To Do (Ananya creates, Meera is independent reviewer on proj-upi)
      const createRes = await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: 'proj-upi',
          columnId: 'board-upi-todo',
          title: 'Gated task test',
          dueDate: '2027-02-01',
        }),
      });
      assert.equal(createRes.status, 201);
      const task = (await createRes.json()) as { id: string; reviewStatus: string; columnId: string };
      taskId = task.id;
      assert.equal(task.reviewStatus, 'none');

      // Try to move directly into Done without approval -> 409
      const skipRes = await fetch(`${base}/api/v1/tasks/${taskId}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-upi-done' }),
      });
      assert.equal(skipRes.status, 409, 'Moving unapproved task to Done must return 409');

      // Try to move via PATCH /tasks/:id -> 400
      const patchMove = await fetch(`${base}/api/v1/tasks/${taskId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ columnId: 'board-upi-done' }),
      });
      assert.equal(patchMove.status, 400, 'PATCH /tasks/:id must reject columnId');
      assert.equal(memoryStore.tasks.find((t) => t.id === taskId)?.columnId, 'board-upi-todo');

      // Move to In Review -> reviewStatus becomes pending
      const reviewMove = await fetch(`${base}/api/v1/tasks/${taskId}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-upi-in_review' }),
      });
      assert.equal(reviewMove.status, 200);
      assert.equal(memoryStore.tasks.find((t) => t.id === taskId)?.reviewStatus, 'pending');

      // Pending task still cannot move to Done -> 409
      const pendingDone = await fetch(`${base}/api/v1/tasks/${taskId}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-upi-done' }),
      });
      assert.equal(pendingDone.status, 409);

      // Independent reviewer approves -> now moving to Done succeeds!
      const approveRes = await fetch(`${base}/api/v1/tasks/${taskId}/review`, {
        method: 'POST',
        headers: { Cookie: reviewerCookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approve', note: 'LGTM' }),
      });
      assert.equal(approveRes.status, 200);

      const doneMove = await fetch(`${base}/api/v1/tasks/${taskId}/move`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ targetColumnId: 'board-upi-done' }),
      });
      assert.equal(doneMove.status, 200);
    });
  } finally {
    if (taskId) memoryStore.tasks = memoryStore.tasks.filter((t) => t.id !== taskId);
  }
});

// ---------------------------------------------------------------------------
// 6. Invalid data rejected across tasks, projects, and RBAC
// ---------------------------------------------------------------------------
test('Phase 5.6: API rejects invalid columns, unknown assignees, bad dates, unknown roles, duplicate codes, unknown owners, and inverted date ranges', async () => {
  const adminCookie = authCookie('user-ananya');
  const headers = { Cookie: adminCookie, 'Content-Type': 'application/json' };

  await withServer(async (base) => {
    // Task creation: column from another board, nonexistent column, unknown assignee, bad date, due < start
    assert.equal(
      (await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', columnId: 'board-upi-todo', title: 'Bad col', dueDate: '2027-02-01' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', columnId: 'no-such-col', title: 'Bad col 2', dueDate: '2027-02-01' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', title: 'Ghost assignee', assigneeId: 'user-nobody', dueDate: '2027-02-01' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', title: 'Bad date', dueDate: 'not-a-date' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId: 'proj-planner', title: 'Bad calendar date', dueDate: '2026-02-30' }),
      })).status,
      400,
    );

    // Task patch: column from another board, unknown assignee, bad date, dueDate < startDate
    assert.equal(
      (await fetch(`${base}/api/v1/tasks/task-pln-2`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ columnId: 'board-upi-todo' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/tasks/task-pln-2`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ assigneeId: 'user-does-not-exist' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/tasks/task-pln-2`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ dueDate: 'not-a-date' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/tasks/task-pln-2`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ startDate: '2027-05-01', dueDate: '2027-04-01' }),
      })).status,
      400,
    );

    // Unknown role rejected
    assert.equal(
      (await fetch(`${base}/api/v1/rbac/users/user-vikram/role`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ roleKey: 'nonexistent_role' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/rbac/users`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ fullName: 'Fake Role User', email: 'fakerole@test.local', roleKey: 'nonexistent_role' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/rbac/bindings`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ userId: 'user-vikram', roleKey: 'nonexistent_role', scopeType: 'project', scopeId: 'proj-upi' }),
      })).status,
      400,
    );

    // Project: duplicate code, unknown owner, end date before start date
    assert.equal(
      (await fetch(`${base}/api/v1/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          portfolioId: 'pf-agbtechplan',
          code: 'pln',
          name: 'Dup Code',
          ownerId: 'user-ananya',
          startDate: '2027-01-01',
          targetDate: '2027-02-01',
          budgetInr: 1000,
        }),
      })).status,
      409,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          portfolioId: 'pf-agbtechplan',
          code: 'UNKOWN',
          name: 'Unknown Owner',
          ownerId: 'user-ghost',
          startDate: '2027-01-01',
          targetDate: '2027-02-01',
          budgetInr: 1000,
        }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          portfolioId: 'pf-agbtechplan',
          code: 'BADDT',
          name: 'Inverted Dates',
          ownerId: 'user-ananya',
          startDate: '2027-05-01',
          targetDate: '2027-01-01',
          budgetInr: 1000,
        }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/projects/proj-planner`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ ownerId: 'user-ghost' }),
      })).status,
      400,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/projects/proj-planner`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ startDate: '2027-06-01', targetDate: '2027-05-01' }),
      })).status,
      400,
    );
  });
});

// ---------------------------------------------------------------------------
// 7. Cross-project dependency permission leak
// ---------------------------------------------------------------------------
test('Phase 5.7: Project manager cannot add or delete dependency referencing hidden task in another project', async () => {
  const pmCookie = authCookie('user-priya'); // Manages UPI & Pulse, NOT Vault
  const headers = { Cookie: pmCookie, 'Content-Type': 'application/json' };
  const upiTask = memoryStore.tasks.find((t) => t.id === 'task-upi-2')!;
  const vaultTask = memoryStore.tasks.find((t) => t.id === 'task-vault-1')!;
  const origBlockedBy = [...upiTask.blockedByIds];
  const origBlocking = [...vaultTask.blockingIds];

  try {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/v1/tasks/task-upi-2/dependencies`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ blockedByTaskId: 'task-vault-1' }),
      });
      assert.equal(res.status, 403, 'PM must not link a task in an invisible project');
      assert.deepEqual(upiTask.blockedByIds, origBlockedBy, 'Visible task must not be modified');
      assert.deepEqual(vaultTask.blockingIds, origBlocking, 'Hidden task must not be modified');

      // DELETE must also check access to the referenced task before mutating it
      const delRes = await fetch(`${base}/api/v1/tasks/task-pulse-1/dependencies/task-vault-1`, {
        method: 'DELETE',
        headers,
      });
      assert.equal(delRes.status, 403, 'PM must not mutate hidden blocker task via DELETE dependency');
      assert.ok(vaultTask.blockingIds.includes('task-pulse-1'), 'Hidden task blockingIds must stay intact');
    });
  } finally {
    upiTask.blockedByIds = origBlockedBy;
    vaultTask.blockingIds = origBlocking;
  }
});

// ---------------------------------------------------------------------------
// 8. Server-owned fields cannot be set via PATCH /tasks/:id
// ---------------------------------------------------------------------------
test('Phase 5.8: PATCH /tasks/:id rejects server-owned fields like avScanStatus, blockingIds, and blockedByIds', async () => {
  const adminCookie = authCookie('user-ananya');
  const headers = { Cookie: adminCookie, 'Content-Type': 'application/json' };
  const task = memoryStore.tasks.find((t) => t.id === 'task-pln-2')!;
  const origBlocking = [...task.blockingIds];
  const origBlockedBy = [...task.blockedByIds];

  await withServer(async (base) => {
    const payloads = [
      { blockingIds: ['task-vault-1'] },
      { blockedByIds: ['task-vault-1'] },
      {
        attachments: [
          {
            id: 'att-spoof',
            name: 'evil.exe',
            url: 'https://evil.example/evil.exe',
            kind: 'file',
            avScanStatus: 'clean',
            uploadedAt: new Date().toISOString(),
          },
        ],
      },
      { reviewStatus: 'approved' },
      { reviewedBy: 'user-meera' },
      { version: 999 },
      { isPrivateExternal: false },
      { taskKey: 'HACK-1' },
      { organizationId: 'other-org' },
      { projectId: 'proj-vault' },
      { boardId: 'board-vault' },
      { positionRank: '0|000000:' },
    ];

    for (const p of payloads) {
      const res = await fetch(`${base}/api/v1/tasks/task-pln-2`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(p),
      });
      assert.equal(res.status, 400, `PATCH /tasks/:id must reject ${Object.keys(p).join(',')}`);
    }

    assert.deepEqual(task.blockingIds, origBlocking);
    assert.deepEqual(task.blockedByIds, origBlockedBy);
    assert.equal(task.attachments.some((a) => a.id === 'att-spoof'), false);
    assert.equal(task.reviewStatus, 'none');
  });
});

// ---------------------------------------------------------------------------
// 9. Malformed requests return JSON, not HTML stack trace
// ---------------------------------------------------------------------------
test('Phase 5.9: Malformed JSON and unknown routes return JSON error responses without stack traces', async () => {
  await withServer(async (base) => {
    const badJson = await fetch(`${base}/api/v1/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"title": broken',
    });
    assert.equal(badJson.status, 400);
    assert.match(badJson.headers.get('content-type') ?? '', /application\/json/);
    const text = await badJson.text();
    assert.equal(/<html/i.test(text), false, 'Must not return HTML error page');
    assert.equal(/SyntaxError/i.test(text), false, 'Must not leak SyntaxError/stack trace');
    const json = JSON.parse(text) as { error?: string };
    assert.equal(json.error, 'invalid_json');

    const notFound = await fetch(`${base}/no-such-endpoint`);
    assert.equal(notFound.status, 404);
    assert.match(notFound.headers.get('content-type') ?? '', /application\/json/);
    const nfText = await notFound.text();
    assert.equal(/<html/i.test(nfText), false);
    const nfJson = JSON.parse(nfText) as { error?: string };
    assert.equal(nfJson.error, 'not_found');

    const apiNotFound = await fetch(`${base}/api/v1/no-such-endpoint`, {
      headers: { Cookie: authCookie('user-ananya') },
    });
    assert.equal(apiNotFound.status, 404);
    assert.match(apiNotFound.headers.get('content-type') ?? '', /application\/json/);
    const apiNfJson = (await apiNotFound.json()) as { error?: string };
    assert.equal(apiNfJson.error, 'not_found');
  });
});
