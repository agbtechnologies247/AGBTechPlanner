import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { memoryStore } from '../store/memoryStore.js';

interface MatrixRow {
  method: string;
  route: string;
  /** Sample path to probe for signed-out check */
  probePath: string;
  /** Expected status when unauthenticated (public routes return 200/302/401) */
  unauthAllowed: boolean;
  /** Expected status for isolated guest (or null to skip) */
  guestDenied?: number;
  /** Expected status for viewer on admin/write routes */
  viewerDenied?: number;
  /** Expected status for org_admin if probed safely (GET only) */
  adminAllowed?: number;
}

/**
 * Exhaustive route permission matrix.
 * Every route registered on Express MUST have a row here — adding a new route
 * without adding its permission row immediately FAILS this test!
 */
const PERMISSION_MATRIX: MatrixRow[] = [
  // Root & public health
  { method: 'GET', route: '/', probePath: '/', unauthAllowed: true },
  { method: 'GET', route: '/api/v1/health', probePath: '/api/v1/health', unauthAllowed: true },

  // Auth routes
  { method: 'GET', route: '/api/v1/auth/me', probePath: '/api/v1/auth/me', unauthAllowed: true },
  { method: 'GET', route: '/api/v1/auth/google/start', probePath: '/api/v1/auth/google/start', unauthAllowed: true },
  { method: 'GET', route: '/api/v1/auth/google/callback', probePath: '/api/v1/auth/google/callback', unauthAllowed: true },
  { method: 'POST', route: '/api/v1/auth/google/token', probePath: '/api/v1/auth/google/token', unauthAllowed: true },
  { method: 'POST', route: '/api/v1/auth/logout', probePath: '/api/v1/auth/logout', unauthAllowed: true },
  { method: 'POST', route: '/api/v1/auth/logout-all', probePath: '/api/v1/auth/logout-all', unauthAllowed: false },

  // Public signed webhooks (GitHub & Slack)
  { method: 'POST', route: '/api/v1/integrations/github/webhook', probePath: '/api/v1/integrations/github/webhook', unauthAllowed: false },
  { method: 'POST', route: '/api/v1/integrations/slack/commands', probePath: '/api/v1/integrations/slack/commands', unauthAllowed: false },
  { method: 'POST', route: '/api/v1/integrations/slack/interactions', probePath: '/api/v1/integrations/slack/interactions', unauthAllowed: false },

  // Core API & RBAC
  { method: 'GET', route: '/api/v1/rbac/schema', probePath: '/api/v1/rbac/schema', unauthAllowed: false, guestDenied: 403, viewerDenied: 403, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/rbac/matrix', probePath: '/api/v1/rbac/matrix', unauthAllowed: false, guestDenied: 403, viewerDenied: 403, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/events/stream', probePath: '/api/v1/events/stream', unauthAllowed: false, guestDenied: 403 },
  { method: 'GET', route: '/api/v1/workspace', probePath: '/api/v1/workspace', unauthAllowed: false, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/audit-logs', probePath: '/api/v1/audit-logs', unauthAllowed: false, guestDenied: 403, viewerDenied: 403, adminAllowed: 200 },

  // Projects
  { method: 'GET', route: '/api/v1/projects', probePath: '/api/v1/projects', unauthAllowed: false, adminAllowed: 200 },
  { method: 'POST', route: '/api/v1/projects', probePath: '/api/v1/projects', unauthAllowed: false, guestDenied: 400, viewerDenied: 400 },
  { method: 'PATCH', route: '/api/v1/projects/:id', probePath: '/api/v1/projects/proj-upi', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/projects/:id', probePath: '/api/v1/projects/proj-upi', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/projects/:id/approve-gate', probePath: '/api/v1/projects/proj-vault/approve-gate', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/projects/:id/status', probePath: '/api/v1/projects/proj-upi/status', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/projects/:id/stage', probePath: '/api/v1/projects/proj-upi/stage', unauthAllowed: false, guestDenied: 400, viewerDenied: 400 },
  { method: 'POST', route: '/api/v1/projects/:id/archive', probePath: '/api/v1/projects/proj-upi/archive', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },

  // Tasks
  { method: 'GET', route: '/api/v1/tasks', probePath: '/api/v1/tasks', unauthAllowed: false, adminAllowed: 200 },
  { method: 'POST', route: '/api/v1/tasks', probePath: '/api/v1/tasks', unauthAllowed: false, guestDenied: 400, viewerDenied: 400 },
  { method: 'PATCH', route: '/api/v1/tasks/:id', probePath: '/api/v1/tasks/task-upi-2', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/tasks/:id', probePath: '/api/v1/tasks/task-upi-2', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/tasks/:id/move', probePath: '/api/v1/tasks/task-upi-2/move', unauthAllowed: false, guestDenied: 400, viewerDenied: 400 },
  { method: 'POST', route: '/api/v1/tasks/:id/review', probePath: '/api/v1/tasks/task-upi-3/review', unauthAllowed: false, guestDenied: 400, viewerDenied: 400 },
  { method: 'POST', route: '/api/v1/tasks/:id/comments', probePath: '/api/v1/tasks/task-upi-2/comments', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/tasks/:id/subtasks', probePath: '/api/v1/tasks/task-upi-2/subtasks', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'PATCH', route: '/api/v1/tasks/:id/subtasks/:subId', probePath: '/api/v1/tasks/task-upi-2/subtasks/st-3', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/tasks/:id/subtasks/:subId', probePath: '/api/v1/tasks/task-upi-2/subtasks/st-3', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/tasks/:id/dependencies', probePath: '/api/v1/tasks/task-upi-2/dependencies', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/tasks/:id/dependencies/:depId', probePath: '/api/v1/tasks/task-upi-2/dependencies/task-upi-1', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/tasks/:id/attachments', probePath: '/api/v1/tasks/task-upi-2/attachments', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },

  // Portfolios, Boards, Risks, Resources, Summary, Export
  { method: 'GET', route: '/api/v1/dashboard/summary', probePath: '/api/v1/dashboard/summary', unauthAllowed: false, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/export/csv', probePath: '/api/v1/export/csv', unauthAllowed: false, guestDenied: 403, viewerDenied: 403, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/export/json', probePath: '/api/v1/export/json', unauthAllowed: false, guestDenied: 403, viewerDenied: 403, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/portfolios', probePath: '/api/v1/portfolios', unauthAllowed: false, adminAllowed: 200 },
  { method: 'POST', route: '/api/v1/portfolios', probePath: '/api/v1/portfolios', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'PATCH', route: '/api/v1/portfolios/:id', probePath: '/api/v1/portfolios/pf-core', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/portfolios/:id', probePath: '/api/v1/portfolios/pf-core', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/boards/:boardId/columns', probePath: '/api/v1/boards/board-upi/columns', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'PATCH', route: '/api/v1/boards/:boardId/columns/:colId', probePath: '/api/v1/boards/board-upi/columns/board-upi-todo', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/boards/:boardId/columns/:colId', probePath: '/api/v1/boards/board-upi/columns/board-upi-todo', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/risks', probePath: '/api/v1/risks', unauthAllowed: false, guestDenied: 400, viewerDenied: 400 },
  { method: 'PATCH', route: '/api/v1/risks/:id', probePath: '/api/v1/risks/rk-pln-1', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/risks/:id', probePath: '/api/v1/risks/rk-pln-1', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/resources', probePath: '/api/v1/resources', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'PATCH', route: '/api/v1/resources/:userId', probePath: '/api/v1/resources/user-vikram', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/resources/:userId', probePath: '/api/v1/resources/user-vikram', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },

  // RBAC mutations & Org settings/webhooks
  { method: 'POST', route: '/api/v1/rbac/roles', probePath: '/api/v1/rbac/roles', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'PATCH', route: '/api/v1/rbac/roles/:key/permissions', probePath: '/api/v1/rbac/roles/viewer/permissions', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/rbac/users', probePath: '/api/v1/rbac/users', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/rbac/users/:id/role', probePath: '/api/v1/rbac/users/user-vikram/role', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/rbac/users/:id', probePath: '/api/v1/rbac/users/user-vikram', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/rbac/bindings', probePath: '/api/v1/rbac/bindings', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/rbac/bindings/:id', probePath: '/api/v1/rbac/bindings/rb-1', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/rbac/overrides', probePath: '/api/v1/rbac/overrides', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/rbac/overrides/:id', probePath: '/api/v1/rbac/overrides/ov-1', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/rbac/guest-shares', probePath: '/api/v1/rbac/guest-shares', unauthAllowed: false, guestDenied: 400, viewerDenied: 400 },
  { method: 'DELETE', route: '/api/v1/rbac/guest-shares/:id', probePath: '/api/v1/rbac/guest-shares/gs-1', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'PATCH', route: '/api/v1/org/settings', probePath: '/api/v1/org/settings', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/webhooks', probePath: '/api/v1/webhooks', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'PATCH', route: '/api/v1/webhooks/:id', probePath: '/api/v1/webhooks/wh-1', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/webhooks/:id', probePath: '/api/v1/webhooks/wh-1', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },

  // Integrations
  { method: 'GET', route: '/api/v1/integrations', probePath: '/api/v1/integrations', unauthAllowed: false, guestDenied: 403, viewerDenied: 403, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/integrations/github/projects', probePath: '/api/v1/integrations/github/projects', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/integrations/github/import', probePath: '/api/v1/integrations/github/import', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'POST', route: '/api/v1/integrations/github/sync', probePath: '/api/v1/integrations/github/sync', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'PATCH', route: '/api/v1/integrations/:id/mapping', probePath: '/api/v1/integrations/int-missing/mapping', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },
  { method: 'DELETE', route: '/api/v1/integrations/:id', probePath: '/api/v1/integrations/int-missing', unauthAllowed: false, guestDenied: 403, viewerDenied: 403 },

  // Phase 10 Analytics & Reports
  { method: 'GET', route: '/api/v1/analytics/flow-metrics', probePath: '/api/v1/analytics/flow-metrics', unauthAllowed: false, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/analytics/weekly-report', probePath: '/api/v1/analytics/weekly-report', unauthAllowed: false, adminAllowed: 200 },
  { method: 'GET', route: '/api/v1/analytics/capacity-forecast', probePath: '/api/v1/analytics/capacity-forecast', unauthAllowed: false, guestDenied: 403, adminAllowed: 200 },
  { method: 'POST', route: '/api/v1/analytics/weekly-report/summary', probePath: '/api/v1/analytics/weekly-report/summary', unauthAllowed: false },
];

function extractExpressRoutes(stack: unknown[], prefix = ''): string[] {
  const routes: string[] = [];
  for (const layer of stack as Array<{
    route?: { path: string | string[]; methods: Record<string, boolean> };
    name?: string;
    handle?: { stack?: unknown[] };
    regexp?: RegExp;
  }>) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        const full = `${prefix}${p}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
        for (const [m, enabled] of Object.entries(layer.route.methods)) {
          if (enabled) routes.push(`${m.toUpperCase()} ${full}`);
        }
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      let mount = '';
      if (layer.regexp) {
        const src = layer.regexp.source
          .replace(/^\^\\?\//, '/')
          .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
          .replace(/\?\(\?=\\\/\|\$\)$/, '')
          .replace(/\\\//g, '/')
          .replace(/[\^$]/g, '');
        if (src && src !== '/') mount = src;
      }
      routes.push(...extractExpressRoutes(layer.handle.stack, `${prefix}${mount}`));
    }
  }
  return Array.from(new Set(routes)).sort();
}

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

test('Phase 5B.3: Every registered Express route has an explicit entry in PERMISSION_MATRIX', () => {
  const app = createApp();
  const routerStack = (app as unknown as { _router: { stack: unknown[] } })._router.stack;
  const discovered = extractExpressRoutes(routerStack);
  const declared = new Set(PERMISSION_MATRIX.map((r) => `${r.method} ${r.route}`));

  const missing = discovered.filter((r) => !declared.has(r));
  assert.deepEqual(
    missing,
    [],
    `New route(s) missing from PERMISSION_MATRIX:\n${missing.join('\n')}`,
  );
});

test('Phase 5B.3: Permission matrix enforces signed-out 401, guest/viewer 403, and org_admin access', async () => {
  const prevIsProd = config.isProd;
  const prevDemo = config.demoMode;
  config.isProd = true;
  config.demoMode = false;

  const orgId = memoryStore.organization.id;
  const isolatedGuestId = 'user-matrix-isolated-guest';
  memoryStore.users.push({
    id: isolatedGuestId,
    organizationId: orgId,
    email: 'matrix-guest@test.local',
    fullName: 'Matrix Guest',
    initials: 'MG',
    title: 'Guest',
    department: 'External',
    isGuest: true,
    defaultRole: 'guest',
  });

  const adminCookie = `${config.sessionCookieName}=${createSession('user-ananya', orgId).rawToken}`;
  const viewerCookie = `${config.sessionCookieName}=${createSession('user-kabir', orgId).rawToken}`;
  const guestCookie = `${config.sessionCookieName}=${createSession(isolatedGuestId, orgId).rawToken}`;

  try {
    await withServer(async (base) => {
      for (const row of PERMISSION_MATRIX) {
        if (!row.unauthAllowed) {
          const res = await fetch(`${base}${row.probePath}`, {
            method: row.method,
            headers: row.method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
            body: row.method === 'GET' ? undefined : '{}',
          });
          assert.equal(res.status, 401, `Signed-out ${row.method} ${row.route} must return 401 (got ${res.status})`);
        }

        if (row.guestDenied !== undefined) {
          const res = await fetch(`${base}${row.probePath}`, {
            method: row.method,
            headers: {
              Cookie: guestCookie,
              ...(row.method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
            },
            body: row.method === 'GET' ? undefined : '{}',
          });
          assert.ok(
            res.status === 403 || (row.guestDenied === 400 && res.status === 400),
            `Isolated guest ${row.method} ${row.route} must be denied (got ${res.status})`,
          );
        }

        if (row.viewerDenied !== undefined) {
          const res = await fetch(`${base}${row.probePath}`, {
            method: row.method,
            headers: {
              Cookie: viewerCookie,
              ...(row.method === 'GET' ? {} : { 'Content-Type': 'application/json' }),
            },
            body: row.method === 'GET' ? undefined : '{}',
          });
          assert.ok(
            res.status === 403 || (row.viewerDenied === 400 && res.status === 400),
            `Viewer ${row.method} ${row.route} must be denied (got ${res.status})`,
          );
        }

        if (row.adminAllowed !== undefined && row.method === 'GET') {
          const res = await fetch(`${base}${row.probePath}`, {
            headers: { Cookie: adminCookie },
          });
          assert.equal(
            res.status,
            row.adminAllowed,
            `Org Admin GET ${row.route} must return ${row.adminAllowed} (got ${res.status})`,
          );
        }
      }
    });
  } finally {
    memoryStore.users = memoryStore.users.filter((u) => u.id !== isolatedGuestId);
    config.isProd = prevIsProd;
    config.demoMode = prevDemo;
  }
});
