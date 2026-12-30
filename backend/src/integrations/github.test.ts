import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';
import type { IntegrationConfig } from '../types.js';
import { decryptToken, encryptToken, verifyGithubWebhookSignature } from './crypto.js';
import { applyGithubItemsIdempotently, type GithubProjectItem } from './githubProjects.js';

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

test('AES-256-GCM token encryption round-trip and tamper detection', () => {
  const secret = 'test-encryption-secret-32-bytes-minimum-key';
  const raw = 'ghp_exampleTokenValueForUnitTestingOnly123';
  const ct = encryptToken(raw, secret);
  assert.ok(ct.startsWith('v1:'));
  assert.equal(ct.includes(raw), false);
  assert.equal(decryptToken(ct, secret), raw);

  // Tampering with ciphertext or auth tag must throw
  const parts = ct.split(':');
  const badTag = Buffer.from(parts[2], 'base64');
  badTag[0] ^= 0xff;
  const tampered = `${parts[0]}:${parts[1]}:${badTag.toString('base64')}:${parts[3]}`;
  assert.throws(() => decryptToken(tampered, secret));

  // Wrong key must throw
  assert.throws(() => decryptToken(ct, 'wrong-encryption-secret-key'));
  // Malformed format must throw
  assert.throws(() => decryptToken('not-encrypted', secret));
});

test('GitHub webhook HMAC-SHA256 verification checks exact signature', () => {
  const secret = 'whsec_test_secret_12345';
  const payload = JSON.stringify({ action: 'created', zen: 'test' });
  const goodSig = signWebhook(payload, secret);

  assert.equal(verifyGithubWebhookSignature(payload, goodSig, secret), true);
  assert.equal(verifyGithubWebhookSignature(payload, undefined, secret), false);
  assert.equal(verifyGithubWebhookSignature(payload, 'sha1=deadbeef', secret), false);
  assert.equal(verifyGithubWebhookSignature(`${payload} `, goodSig, secret), false);
  assert.equal(verifyGithubWebhookSignature(payload, goodSig, 'wrong_secret'), false);
});

test('Webhook endpoint enforces signature and ignores duplicate deliveries', async () => {
  const prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
  const webhookSecret = 'test_gh_webhook_secret_abcdef';
  process.env.GITHUB_WEBHOOK_SECRET = webhookSecret;
  const deliveryId = `deliv-${crypto.randomUUID()}`;
  const rawBody = JSON.stringify({ action: 'edited', projects_v2_item: { node_id: 'PVTI_demo_1', project_node_id: 'PVT_missing' } });

  try {
    await withServer(async (base) => {
      // Missing / bad signature -> 401
      const badRes = await fetch(`${base}/api/v1/integrations/github/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'projects_v2_item',
          'X-GitHub-Delivery': deliveryId,
          'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64),
        },
        body: rawBody,
      });
      assert.equal(badRes.status, 401);

      // Valid signature -> 200
      const okRes = await fetch(`${base}/api/v1/integrations/github/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'projects_v2_item',
          'X-GitHub-Delivery': deliveryId,
          'X-Hub-Signature-256': signWebhook(rawBody, webhookSecret),
        },
        body: rawBody,
      });
      assert.equal(okRes.status, 200);
      const okJson = (await okRes.json()) as { ok?: boolean };
      assert.equal(okJson.ok, true);

      // Duplicate delivery -> 200 duplicate_ignored
      const dupRes = await fetch(`${base}/api/v1/integrations/github/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'projects_v2_item',
          'X-GitHub-Delivery': deliveryId,
          'X-Hub-Signature-256': signWebhook(rawBody, webhookSecret),
        },
        body: rawBody,
      });
      assert.equal(dupRes.status, 200);
      const dupJson = (await dupRes.json()) as { status?: string };
      assert.equal(dupJson.status, 'duplicate_ignored');
    });
  } finally {
    memoryStore.webhookDeliveries.delete(`github:${deliveryId}`);
    if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
  }
});

test('applyGithubItemsIdempotently handles double import, drafts, PRs, archived, and deleted items', () => {
  const project = memoryStore.projects.find((p) => p.id === 'proj-planner')!;
  const board = memoryStore.boards.find((b) => b.projectId === project.id)!;
  const intId = `int-test-${crypto.randomUUID().slice(0, 6)}`;
  const integration: IntegrationConfig = {
    id: intId,
    organizationId: project.organizationId,
    provider: 'github',
    accountType: 'organization',
    accountLogin: 'agbtechnologies247',
    projectNodeId: 'PVT_test_idemp',
    projectNumber: 1,
    projectTitle: 'Test Sync Board',
    targetProjectId: project.id,
    targetBoardId: board.id,
    syncMode: 'one_way_readonly',
    tokenCiphertext: encryptToken('ghp_dummy_token_for_sync'),
    statusColumnMap: { Todo: board.columns[1]?.id ?? board.columns[0].id },
    loginUserMap: { octocat: 'user-ananya' },
    status: 'active',
    lastSyncedAt: null,
    createdBy: 'user-ananya',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const items: GithubProjectItem[] = [
    {
      nodeId: 'PVTI_draft_1',
      contentType: 'draft_issue',
      title: 'Draft roadmap note',
      body: 'Draft body',
      status: 'Todo',
      assigneeLogins: ['octocat'],
      labels: [],
      url: null,
      repoFullName: null,
      repoIsPrivate: false,
      isArchived: false,
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      nodeId: 'PVTI_pr_1',
      contentType: 'pull_request',
      title: 'Feat: tighten CSP headers',
      body: 'PR description',
      status: 'Todo',
      assigneeLogins: [],
      labels: ['security'],
      url: 'https://github.com/agbtechnologies247/private-repo/pull/42',
      repoFullName: 'agbtechnologies247/private-repo',
      repoIsPrivate: true,
      isArchived: false,
      updatedAt: '2026-12-02T00:00:00Z',
    },
    {
      nodeId: 'PVTI_arch_1',
      contentType: 'issue',
      title: 'Archived legacy item',
      body: 'Old',
      status: 'Todo',
      assigneeLogins: [],
      labels: [],
      url: 'https://github.com/agbtechnologies247/public-repo/issues/5',
      repoFullName: 'agbtechnologies247/public-repo',
      repoIsPrivate: false,
      isArchived: true,
      updatedAt: '2026-12-03T00:00:00Z',
    },
  ];

  const countBefore = memoryStore.tasks.length;
  try {
    // First import creates all 3
    const first = applyGithubItemsIdempotently({
      integration,
      targetProjectId: project.id,
      targetBoardId: board.id,
      actorUserId: 'user-ananya',
      items,
    });
    assert.equal(first.created, 3);
    assert.equal(first.archived, 1);
    assert.equal(memoryStore.tasks.length, countBefore + 3);

    // Second import with identical items creates ZERO duplicates
    const second = applyGithubItemsIdempotently({
      integration,
      targetProjectId: project.id,
      targetBoardId: board.id,
      actorUserId: 'user-ananya',
      items,
    });
    assert.equal(second.created, 0);
    assert.equal(second.unchanged, 3);
    assert.equal(memoryStore.tasks.length, countBefore + 3);

    // Full sync omitting PVTI_draft_1 marks it deleted
    const third = applyGithubItemsIdempotently({
      integration,
      targetProjectId: project.id,
      targetBoardId: board.id,
      actorUserId: 'user-ananya',
      items: [items[1], items[2]],
      markMissingAsDeleted: true,
    });
    assert.equal(third.deleted, 1);
    const draftLink = memoryStore.externalLinks.find((l) => l.integrationId === intId && l.externalNodeId === 'PVTI_draft_1');
    assert.equal(draftLink?.isDeleted, true);
    const draftTask = memoryStore.tasks.find((t) => t.id === draftLink?.internalId);
    assert.ok(draftTask?.deletedAt, 'Deleted remote item should soft-delete local task');
  } finally {
    const linkedTaskIds = new Set(
      memoryStore.externalLinks.filter((l) => l.integrationId === intId).map((l) => l.internalId),
    );
    memoryStore.tasks = memoryStore.tasks.filter((t) => !linkedTaskIds.has(t.id));
    memoryStore.externalLinks = memoryStore.externalLinks.filter((l) => l.integrationId !== intId);
  }
});

test('Private repo GitHub items are hidden from Guest and Member users across API routes', async () => {
  const orgId = memoryStore.organization.id;
  const project = memoryStore.projects.find((p) => p.id === 'proj-planner')!;
  const board = memoryStore.boards.find((b) => b.projectId === project.id)!;
  const intId = `int-priv-${crypto.randomUUID().slice(0, 6)}`;

  const memberUser = {
    id: 'user-gh-test-member',
    organizationId: orgId,
    email: 'gh-member@test.local',
    fullName: 'GH Test Member',
    initials: 'GM',
    title: 'Engineer',
    department: 'Eng',
    isGuest: false,
    defaultRole: 'member',
  };
  const guestUser = {
    id: 'user-gh-test-guest',
    organizationId: orgId,
    email: 'gh-guest@test.local',
    fullName: 'GH Test Guest',
    initials: 'GG',
    title: 'Guest',
    department: 'External',
    isGuest: true,
    defaultRole: 'guest',
  };
  memoryStore.users.push(memberUser, guestUser);
  const memberBinding = {
    id: 'rb-gh-test-member',
    organizationId: orgId,
    userId: memberUser.id,
    roleKey: 'member',
    scopeType: 'project' as const,
    scopeId: project.id,
    grantedBy: 'user-ananya',
    createdAt: new Date().toISOString(),
  };
  const guestShare = {
    id: 'gs-gh-test-guest',
    organizationId: orgId,
    guestUserId: guestUser.id,
    scopeType: 'project' as const,
    scopeId: project.id,
    canComment: true,
    canEdit: false,
    expiresAt: null,
    sharedBy: 'user-ananya',
    createdAt: new Date().toISOString(),
  };
  memoryStore.roleBindings.push(memberBinding);
  memoryStore.guestShares.push(guestShare);

  const integration: IntegrationConfig = {
    id: intId,
    organizationId: orgId,
    provider: 'github',
    accountType: 'organization',
    accountLogin: 'agbtechnologies247',
    projectNodeId: 'PVT_priv_test',
    projectNumber: 2,
    projectTitle: 'Private Repo Board',
    targetProjectId: project.id,
    targetBoardId: board.id,
    syncMode: 'one_way_readonly',
    tokenCiphertext: encryptToken('ghp_dummy_priv_token'),
    statusColumnMap: {},
    loginUserMap: {},
    status: 'active',
    lastSyncedAt: null,
    createdBy: 'user-ananya',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  applyGithubItemsIdempotently({
    integration,
    targetProjectId: project.id,
    targetBoardId: board.id,
    actorUserId: 'user-ananya',
    items: [
      {
        nodeId: 'PVTI_secret_repo_1',
        contentType: 'issue',
        title: 'TOP_SECRET_PRIVATE_REPO_ISSUE',
        body: 'Confidential',
        status: null,
        assigneeLogins: [],
        labels: [],
        url: 'https://github.com/agbtechnologies247/secret/issues/1',
        repoFullName: 'agbtechnologies247/secret',
        repoIsPrivate: true,
        isArchived: false,
        updatedAt: '2026-12-04T00:00:00Z',
      },
      {
        nodeId: 'PVTI_public_repo_1',
        contentType: 'issue',
        title: 'PUBLIC_REPO_ISSUE_OK',
        body: 'Open',
        status: null,
        assigneeLogins: [],
        labels: [],
        url: 'https://github.com/agbtechnologies247/public/issues/1',
        repoFullName: 'agbtechnologies247/public',
        repoIsPrivate: false,
        isArchived: false,
        updatedAt: '2026-12-04T00:00:00Z',
      },
    ],
  });

  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', orgId).rawToken}`;
  const memberCookie = `${config.sessionCookieName}=${createSession(memberUser.id, orgId).rawToken}`;
  const guestCookie = `${config.sessionCookieName}=${createSession(guestUser.id, orgId).rawToken}`;

  try {
    await withServer(async (base) => {
      // Admin sees BOTH private and public items
      const adminTasksRes = await fetch(`${base}/api/v1/tasks?projectId=${project.id}&limit=100`, {
        headers: { Cookie: adminCookie },
      });
      assert.equal(adminTasksRes.status, 200);
      const adminTasks = (await adminTasksRes.json()) as { data: Array<{ title: string }> };
      assert.ok(adminTasks.data.some((t) => t.title === 'TOP_SECRET_PRIVATE_REPO_ISSUE'));
      assert.ok(adminTasks.data.some((t) => t.title === 'PUBLIC_REPO_ISSUE_OK'));

      // Member does NOT see private repo item in /tasks, /workspace, or /export/json
      const memberTasksRes = await fetch(`${base}/api/v1/tasks?projectId=${project.id}&limit=100`, {
        headers: { Cookie: memberCookie },
      });
      assert.equal(memberTasksRes.status, 200);
      const memberTasks = (await memberTasksRes.json()) as { data: Array<{ title: string }> };
      assert.equal(memberTasks.data.some((t) => t.title === 'TOP_SECRET_PRIVATE_REPO_ISSUE'), false);
      assert.equal(memberTasks.data.some((t) => t.title === 'PUBLIC_REPO_ISSUE_OK'), true);

      const memberWsRes = await fetch(`${base}/api/v1/workspace`, { headers: { Cookie: memberCookie } });
      assert.equal(memberWsRes.status, 200);
      const memberWs = (await memberWsRes.json()) as { tasks: Array<{ title: string }> };
      assert.equal(memberWs.tasks.some((t) => t.title === 'TOP_SECRET_PRIVATE_REPO_ISSUE'), false);

      // Guest does NOT see private repo item in /tasks or /workspace
      const guestWsRes = await fetch(`${base}/api/v1/workspace`, { headers: { Cookie: guestCookie } });
      assert.equal(guestWsRes.status, 200);
      const guestWs = (await guestWsRes.json()) as { tasks: Array<{ title: string }> };
      assert.equal(guestWs.tasks.some((t) => t.title === 'TOP_SECRET_PRIVATE_REPO_ISSUE'), false);

      const guestTasksRes = await fetch(`${base}/api/v1/tasks?projectId=${project.id}&limit=100`, {
        headers: { Cookie: guestCookie },
      });
      assert.equal(guestTasksRes.status, 200);
      const guestTasks = (await guestTasksRes.json()) as { data: Array<{ title: string }> };
      assert.equal(guestTasks.data.some((t) => t.title === 'TOP_SECRET_PRIVATE_REPO_ISSUE'), false);

      // Project-scoped member cannot call org-level export (403)
      const memberExportDenied = await fetch(`${base}/api/v1/export/json`, { headers: { Cookie: memberCookie } });
      assert.equal(memberExportDenied.status, 403);

      // Even an org-scoped member with export:data gets 200 with private repo items stripped
      const orgMemberBinding = {
        id: 'rb-gh-test-member-org',
        organizationId: orgId,
        userId: memberUser.id,
        roleKey: 'member',
        scopeType: 'org' as const,
        scopeId: orgId,
        grantedBy: 'user-ananya',
        createdAt: new Date().toISOString(),
      };
      memoryStore.roleBindings.push(orgMemberBinding);
      try {
        const memberExportRes = await fetch(`${base}/api/v1/export/json`, { headers: { Cookie: memberCookie } });
        assert.equal(memberExportRes.status, 200);
        const memberExport = (await memberExportRes.json()) as { tasks: Array<{ title: string }> };
        assert.equal(memberExport.tasks.some((t) => t.title === 'TOP_SECRET_PRIVATE_REPO_ISSUE'), false);
        assert.equal(memberExport.tasks.some((t) => t.title === 'PUBLIC_REPO_ISSUE_OK'), true);
      } finally {
        memoryStore.roleBindings = memoryStore.roleBindings.filter((r) => r.id !== orgMemberBinding.id);
      }
    });
  } finally {
    const linkedTaskIds = new Set(
      memoryStore.externalLinks.filter((l) => l.integrationId === intId).map((l) => l.internalId),
    );
    memoryStore.tasks = memoryStore.tasks.filter((t) => !linkedTaskIds.has(t.id));
    memoryStore.externalLinks = memoryStore.externalLinks.filter((l) => l.integrationId !== intId);
    memoryStore.users = memoryStore.users.filter((u) => u.id !== memberUser.id && u.id !== guestUser.id);
    memoryStore.roleBindings = memoryStore.roleBindings.filter((r) => r.id !== memberBinding.id);
    memoryStore.guestShares = memoryStore.guestShares.filter((g) => g.id !== guestShare.id);
  }
});

test('POST /integrations/github/import re-importing twice reuses integration and creates zero duplicates', async () => {
  const orgId = memoryStore.organization.id;
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', orgId).rawToken}`;
  const origFetch = globalThis.fetch;
  const testProjectNodeId = `PVT_reimport_${crypto.randomUUID().slice(0, 6)}`;
  const countBefore = memoryStore.tasks.length;
  let createdIntegrationId: string | null = null;

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://api.github.com/graphql') {
      return new Response(
        JSON.stringify({
          data: {
            node: {
              items: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    id: 'PVTI_reimport_item_1',
                    isArchived: false,
                    updatedAt: '2026-12-05T00:00:00Z',
                    fieldValues: { nodes: [{ name: 'Todo', field: { name: 'Status' } }] },
                    content: {
                      __typename: 'Issue',
                      title: 'Re-import Test Issue',
                      body: 'Should appear exactly once',
                      url: 'https://github.com/agbtechnologies247/demo/issues/99',
                      repository: { nameWithOwner: 'agbtechnologies247/demo', isPrivate: false },
                      assignees: { nodes: [] },
                      labels: { nodes: [{ name: 'sync' }] },
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json', 'x-ratelimit-remaining': '4999' } },
      );
    }
    return origFetch(input, init);
  };

  try {
    await withServer(async (base) => {
      const body = JSON.stringify({
        accountType: 'organization',
        accountLogin: 'agbtechnologies247',
        projectNodeId: testProjectNodeId,
        projectNumber: 7,
        projectTitle: 'Re-import Test',
        targetProjectId: 'proj-planner',
        token: 'ghp_1234567890abcdef',
      });

      const r1 = await fetch(`${base}/api/v1/integrations/github/import`, {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body,
      });
      assert.equal(r1.status, 201);
      const j1 = (await r1.json()) as { integration: { id: string; tokenCiphertext?: string }; stats: { created: number } };
      createdIntegrationId = j1.integration.id;
      assert.equal(j1.stats.created, 1);
      assert.equal(j1.integration.tokenCiphertext, undefined, 'Token ciphertext must never leak in API responses');

      const r2 = await fetch(`${base}/api/v1/integrations/github/import`, {
        method: 'POST',
        headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
        body,
      });
      assert.equal(r2.status, 201);
      const j2 = (await r2.json()) as { integration: { id: string }; stats: { created: number; unchanged: number } };
      assert.equal(j2.integration.id, createdIntegrationId, 'Re-import must reuse existing integration');
      assert.equal(j2.stats.created, 0);
      assert.equal(j2.stats.unchanged, 1);
      assert.equal(memoryStore.tasks.length, countBefore + 1);
    });
  } finally {
    globalThis.fetch = origFetch;
    if (createdIntegrationId) {
      const linkedTaskIds = new Set(
        memoryStore.externalLinks.filter((l) => l.integrationId === createdIntegrationId).map((l) => l.internalId),
      );
      memoryStore.tasks = memoryStore.tasks.filter((t) => !linkedTaskIds.has(t.id));
      memoryStore.externalLinks = memoryStore.externalLinks.filter((l) => l.integrationId !== createdIntegrationId);
      memoryStore.syncCursors = memoryStore.syncCursors.filter((c) => c.integrationId !== createdIntegrationId);
      memoryStore.integrations = memoryStore.integrations.filter((i) => i.id !== createdIntegrationId);
    }
  }
});
