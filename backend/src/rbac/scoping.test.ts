import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';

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

test('Scoped role changes do NOT grant org-wide access and enforce exact portfolio + cross-portfolio project visibility', async () => {
  const orgId = memoryStore.organization.id;
  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', orgId).rawToken}`;
  const adminHeaders = { Cookie: adminCookie, 'Content-Type': 'application/json' };
  let testUserId = '';
  const createdBindingIds: string[] = [];

  try {
    await withServer(async (base) => {
      // 1. Create a new Guest user
      const createRes = await fetch(`${base}/api/v1/rbac/users`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          fullName: 'Scoped Tester',
          email: 'scoped-tester@example.com',
          roleKey: 'guest',
          department: 'QA',
        }),
      });
      assert.equal(createRes.status, 201);
      const createdUser = (await createRes.json()) as { id: string; defaultRole: string; isGuest: boolean };
      testUserId = createdUser.id;
      assert.equal(createdUser.defaultRole, 'guest');
      assert.equal(createdUser.isGuest, true);

      const userCookie = `${config.sessionCookieName}=${createSession(testUserId, orgId).rawToken}`;
      const userHeaders = { Cookie: userCookie, 'Content-Type': 'application/json' };

      // 2. Unassigned guest sees ZERO projects and ZERO portfolios
      const emptyWs = (await (await fetch(`${base}/api/v1/workspace`, { headers: userHeaders })).json()) as {
        projects: unknown[];
        portfolios: unknown[];
      };
      assert.equal(emptyWs.projects.length, 0);
      assert.equal(emptyWs.portfolios.length, 0);

      // 3. Change role to portfolio_manager -> MUST NOT get an org-wide binding!
      const roleRes = await fetch(`${base}/api/v1/rbac/users/${testUserId}/role`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ roleKey: 'portfolio_manager' }),
      });
      assert.equal(roleRes.status, 200);
      const orgBinding = memoryStore.roleBindings.find(
        (b) => b.userId === testUserId && b.scopeType === 'org',
      );
      assert.equal(orgBinding, undefined, 'portfolio_manager role change must NOT auto-grant org-wide binding');

      // Still sees 0 projects until explicitly assigned a portfolio or project
      const stillEmptyWs = (await (await fetch(`${base}/api/v1/workspace`, { headers: userHeaders })).json()) as {
        projects: unknown[];
        portfolios: unknown[];
      };
      assert.equal(stillEmptyWs.projects.length, 0);
      assert.equal(stillEmptyWs.portfolios.length, 0);

      // 4. Assign user to portfolio `pf-agbtechplan` (contains proj-planner)
      const pfBindRes = await fetch(`${base}/api/v1/rbac/bindings`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          userId: testUserId,
          roleKey: 'portfolio_manager',
          scopeType: 'portfolio',
          scopeId: 'pf-agbtechplan',
        }),
      });
      assert.equal(pfBindRes.status, 201);
      const pfBind = (await pfBindRes.json()) as { id: string };
      createdBindingIds.push(pfBind.id);

      // 5. Assign user to ONE project `proj-upi` inside a DIFFERENT portfolio (`pf-core`)
      const projBindRes = await fetch(`${base}/api/v1/rbac/bindings`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          userId: testUserId,
          roleKey: 'member',
          scopeType: 'project',
          scopeId: 'proj-upi',
        }),
      });
      assert.equal(projBindRes.status, 201);
      const projBind = (await projBindRes.json()) as { id: string };
      createdBindingIds.push(projBind.id);

      // 6. Verify EXACT visibility:
      //    - Sees `proj-planner` (from portfolio pf-agbtechplan)
      //    - Sees `proj-upi` (from project binding under pf-core)
      //    - Does NOT see `proj-aip`, `proj-pls`, or `proj-vlt`
      //    - Sees `pf-agbtechplan` & `pf-core` (NOT `pf-plat`)
      const ws = (await (await fetch(`${base}/api/v1/workspace`, { headers: userHeaders })).json()) as {
        projects: Array<{ id: string }>;
        portfolios: Array<{ id: string }>;
        tasks: Array<{ projectId: string }>;
      };
      const pIds = new Set(ws.projects.map((p) => p.id));
      const pfIds = new Set(ws.portfolios.map((pf) => pf.id));
      assert.ok(pIds.has('proj-planner'), 'Should see projects in assigned portfolio');
      assert.ok(pIds.has('proj-upi'), 'Should see assigned project in another portfolio');
      assert.equal(pIds.has('proj-aip'), false, 'Must NOT see unassigned sibling project in pf-core');
      assert.equal(pIds.has('proj-pls'), false, 'Must NOT see unassigned sibling project in pf-core');
      assert.equal(pIds.has('proj-vlt'), false, 'Must NOT see unassigned project in pf-plat');
      assert.ok(pfIds.has('pf-agbtechplan'));
      assert.ok(pfIds.has('pf-core'));
      assert.equal(pfIds.has('pf-plat'), false);
      assert.ok(ws.tasks.every((t) => pIds.has(t.projectId)), 'Every visible task must belong to a visible project');

      // 6b. RBAC and Audit endpoints are STRICTLY Org Admin only!
      for (const path of ['/audit-logs', '/rbac/matrix', '/rbac/schema']) {
        const deniedRes = await fetch(`${base}/api/v1${path}`, { headers: userHeaders });
        assert.equal(deniedRes.status, 403, `Non-Org-Admin must get 403 on ${path}`);
        const allowedRes = await fetch(`${base}/api/v1${path}`, { headers: adminHeaders });
        assert.equal(allowedRes.status, 200, `Org Admin must get 200 on ${path}`);
      }
      const wsCheck = (await (await fetch(`${base}/api/v1/workspace`, { headers: userHeaders })).json()) as {
        auditLogs: unknown[];
        roles: unknown[];
        actions: unknown[];
      };
      assert.equal(wsCheck.auditLogs.length, 0, 'Non-Org-Admin must receive empty auditLogs');
      assert.equal(wsCheck.roles.length, 0, 'Non-Org-Admin must receive empty roles list');
      assert.equal(wsCheck.actions.length, 0, 'Non-Org-Admin must receive empty actions list');

      // 7. Changing default role to `member` preserves explicit portfolio/project bindings
      const memberRes = await fetch(`${base}/api/v1/rbac/users/${testUserId}/role`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ roleKey: 'member' }),
      });
      assert.equal(memberRes.status, 200);
      assert.equal(
        memoryStore.roleBindings.some((b) => b.userId === testUserId && b.scopeType === 'org'),
        false,
        'member role change must NOT auto-grant org-wide binding',
      );
      const wsAfterRole = (await (await fetch(`${base}/api/v1/workspace`, { headers: userHeaders })).json()) as {
        projects: Array<{ id: string }>;
      };
      assert.equal(wsAfterRole.projects.length, 2, 'Explicit portfolio & project bindings must persist after default role change');

      // 8. Removing project binding immediately hides `proj-upi`
      const delBindRes = await fetch(`${base}/api/v1/rbac/bindings/${projBind.id}`, {
        method: 'DELETE',
        headers: adminHeaders,
      });
      assert.equal(delBindRes.status, 200);
      const wsAfterDel = (await (await fetch(`${base}/api/v1/workspace`, { headers: userHeaders })).json()) as {
        projects: Array<{ id: string }>;
        portfolios: Array<{ id: string }>;
      };
      assert.deepEqual(wsAfterDel.projects.map((p) => p.id), ['proj-planner']);
      assert.deepEqual(wsAfterDel.portfolios.map((p) => p.id), ['pf-agbtechplan']);

      // 9. Changing to `org_admin` DOES grant org-wide binding & full visibility
      const orgAdminRes = await fetch(`${base}/api/v1/rbac/users/${testUserId}/role`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ roleKey: 'org_admin' }),
      });
      assert.equal(orgAdminRes.status, 200);
      const wsAdmin = (await (await fetch(`${base}/api/v1/workspace`, { headers: userHeaders })).json()) as {
        projects: Array<{ id: string }>;
      };
      assert.equal(wsAdmin.projects.length, memoryStore.projects.length);

      // 10. Deleting user cleans up user & bindings
      const delUserRes = await fetch(`${base}/api/v1/rbac/users/${testUserId}`, {
        method: 'DELETE',
        headers: adminHeaders,
      });
      assert.equal(delUserRes.status, 200);
      assert.equal(memoryStore.users.some((u) => u.id === testUserId), false);
      assert.equal(memoryStore.roleBindings.some((b) => b.userId === testUserId), false);
    });
  } finally {
    if (testUserId) {
      memoryStore.users = memoryStore.users.filter((u) => u.id !== testUserId);
      memoryStore.roleBindings = memoryStore.roleBindings.filter((b) => b.userId !== testUserId);
    }
  }
});
