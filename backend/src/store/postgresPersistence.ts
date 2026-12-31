import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { PoolClient } from 'pg';
import { exportSessions, hydrateSessions, type UserSession } from '../auth/sessions.js';
import { config } from '../config.js';
import { getPool, withTenantTransaction } from '../db.js';
import { memoryStore } from './memoryStore.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NS_PREFIX = 'agbtech-planner-uuid-v5:';

/**
 * Maps any slug/string ID (e.g. 'org-agbtech', 'proj-planner', 'user-ananya')
 * deterministically to a valid RFC-4122-shaped UUID so normalized PostgreSQL
 * tables with UUID primary/foreign keys always receive consistent IDs.
 */
export function toDeterministicUuid(id: string): string {
  if (!id) return '00000000-0000-4000-8000-000000000000';
  if (UUID_REGEX.test(id)) return id.toLowerCase();
  const hex = crypto.createHash('sha256').update(`${NS_PREFIX}${id}`).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

function nullableDate(v?: string | null): string | null {
  if (!v) return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : null;
}

function nullableIso(v?: string | null): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

let writeQueue: Promise<void> = Promise.resolve();
let initialized = false;

/**
 * Mirrors core entities from `memoryStore` into the normalized RLS-protected
 * domain tables created by migrations 001–004 inside the active tenant transaction.
 */
async function mirrorNormalizedTables(client: PoolClient, orgUuid: string): Promise<void> {
  const snap = memoryStore.exportSnapshot();
  const org = snap.organization;

  // 1. Organization
  await client.query(
    `INSERT INTO organizations (id, slug, name, currency, sso_enforced, allowed_email_domains, plan_tier, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,now())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       sso_enforced = EXCLUDED.sso_enforced,
       allowed_email_domains = EXCLUDED.allowed_email_domains,
       plan_tier = EXCLUDED.plan_tier,
       updated_at = now()`,
    [orgUuid, org.slug, org.name, org.currency, org.ssoEnforced, org.allowedEmailDomains ?? [], org.planTier],
  );

  // 2. Users
  const userIds = new Set<string>();
  for (const u of snap.users) {
    const uid = toDeterministicUuid(u.id);
    userIds.add(uid);
    await client.query(
      `INSERT INTO users
         (id, organization_id, email, full_name, avatar_initials, title, department, is_guest, default_role, google_sub, email_verified, avatar_url, last_login_at, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,TRUE)
       ON CONFLICT (id) DO UPDATE SET
         email = EXCLUDED.email,
         full_name = EXCLUDED.full_name,
         avatar_initials = EXCLUDED.avatar_initials,
         title = EXCLUDED.title,
         department = EXCLUDED.department,
         is_guest = EXCLUDED.is_guest,
         default_role = EXCLUDED.default_role,
         google_sub = EXCLUDED.google_sub,
         email_verified = EXCLUDED.email_verified,
         avatar_url = EXCLUDED.avatar_url,
         last_login_at = EXCLUDED.last_login_at`,
      [
        uid,
        orgUuid,
        u.email.toLowerCase(),
        u.fullName,
        u.initials,
        u.title ?? '',
        u.department ?? '',
        Boolean(u.isGuest),
        u.defaultRole ?? (u.isGuest ? 'guest' : 'member'),
        u.googleSub ?? null,
        Boolean(u.emailVerified),
        u.avatarUrl ?? null,
        nullableIso(u.lastLoginAt),
      ],
    );
  }
  const safeUser = (id?: string | null) => {
    if (!id) return null;
    const u = toDeterministicUuid(id);
    return userIds.has(u) ? u : null;
  };

  // 3. Portfolios
  const activePfIds: string[] = [];
  for (const pf of snap.portfolios) {
    const pfId = toDeterministicUuid(pf.id);
    activePfIds.push(pfId);
    await client.query(
      `INSERT INTO portfolios (id, organization_id, code, name, description, manager_id, budget_inr, status, deleted_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
       ON CONFLICT (id) DO UPDATE SET
         code = EXCLUDED.code,
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         manager_id = EXCLUDED.manager_id,
         budget_inr = EXCLUDED.budget_inr,
         status = EXCLUDED.status,
         deleted_at = EXCLUDED.deleted_at,
         updated_at = now()`,
      [pfId, orgUuid, pf.code, pf.name, pf.description ?? '', safeUser(pf.managerId), Math.round(pf.budgetInr || 0), pf.status ?? 'active', nullableIso(pf.deletedAt)],
    );
  }
  if (activePfIds.length > 0) {
    await client.query(
      `UPDATE portfolios SET deleted_at = COALESCE(deleted_at, now()) WHERE organization_id = $1 AND NOT (id = ANY($2::uuid[]))`,
      [orgUuid, activePfIds],
    );
  }

  // 4. Projects
  const activeProjIds: string[] = [];
  for (const p of snap.projects) {
    const pid = toDeterministicUuid(p.id);
    activeProjIds.push(pid);
    await client.query(
      `INSERT INTO projects
         (id, organization_id, portfolio_id, code, name, description, owner_id, status, health, priority, portfolio_stage, portfolio_rank, start_date, target_date, budget_inr, actual_spend_inr, tags, is_archived, created_by, gate_approved_by, gate_approved_at, version, deleted_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,now())
       ON CONFLICT (id) DO UPDATE SET
         code = EXCLUDED.code,
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         owner_id = EXCLUDED.owner_id,
         status = EXCLUDED.status,
         health = EXCLUDED.health,
         priority = EXCLUDED.priority,
         portfolio_stage = EXCLUDED.portfolio_stage,
         portfolio_rank = EXCLUDED.portfolio_rank,
         start_date = EXCLUDED.start_date,
         target_date = EXCLUDED.target_date,
         budget_inr = EXCLUDED.budget_inr,
         actual_spend_inr = EXCLUDED.actual_spend_inr,
         tags = EXCLUDED.tags,
         is_archived = EXCLUDED.is_archived,
         gate_approved_by = EXCLUDED.gate_approved_by,
         gate_approved_at = EXCLUDED.gate_approved_at,
         version = EXCLUDED.version,
         deleted_at = EXCLUDED.deleted_at,
         updated_at = now()`,
      [
        pid,
        orgUuid,
        toDeterministicUuid(p.portfolioId),
        p.code,
        p.name,
        p.description ?? '',
        safeUser(p.ownerId),
        p.status,
        p.health,
        p.priority,
        p.portfolioStage,
        p.portfolioRank ?? '0|hzzzzz:',
        nullableDate(p.startDate) ?? '2026-01-01',
        nullableDate(p.targetDate) ?? '2026-12-31',
        Math.round(p.budgetInr || 0),
        Math.round(p.actualSpendInr || 0),
        p.tags ?? [],
        Boolean(p.isArchived),
        safeUser(p.createdBy),
        safeUser(p.gateApprovedBy),
        nullableIso(p.gateApprovedAt),
        Number(p.version ?? 1),
        nullableIso(p.deletedAt),
      ],
    );
  }
  if (activeProjIds.length > 0) {
    await client.query(
      `UPDATE projects SET deleted_at = COALESCE(deleted_at, now()) WHERE organization_id = $1 AND NOT (id = ANY($2::uuid[]))`,
      [orgUuid, activeProjIds],
    );
  }

  // 5. Boards & Columns
  const colIds = new Set<string>();
  const boardIds = new Set<string>();
  for (const b of snap.boards) {
    const bid = toDeterministicUuid(b.id);
    boardIds.add(bid);
    const pid = b.projectId ? toDeterministicUuid(b.projectId) : null;
    if (pid && !activeProjIds.includes(pid)) continue;
    await client.query(
      `INSERT INTO boards (id, organization_id, portfolio_id, project_id, tier, name)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [bid, orgUuid, b.portfolioId ? toDeterministicUuid(b.portfolioId) : null, pid, b.tier, b.name],
    );
    for (const c of b.columns) {
      const cid = toDeterministicUuid(c.id);
      colIds.add(cid);
      await client.query(
        `INSERT INTO board_columns
           (id, organization_id, board_id, key, name, position, wip_limit, is_review_gate, is_done_column, policy_note, color_token)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           position = EXCLUDED.position,
           wip_limit = EXCLUDED.wip_limit,
           is_review_gate = EXCLUDED.is_review_gate,
           is_done_column = EXCLUDED.is_done_column,
           policy_note = EXCLUDED.policy_note,
           color_token = EXCLUDED.color_token`,
        [cid, orgUuid, bid, c.key, c.name, c.position, c.wipLimit, Boolean(c.isReviewGate), Boolean(c.isDoneColumn), c.policyNote ?? '', c.color ?? 'slate'],
      );
    }
  }

  // 6. Tasks (first free unique task_key on soft-deleted rows so re-imports never collide)
  const activeTaskIds: string[] = [];
  for (const t of snap.tasks) {
    const tid = toDeterministicUuid(t.id);
    const pid = toDeterministicUuid(t.projectId);
    const bid = toDeterministicUuid(t.boardId);
    const cid = toDeterministicUuid(t.columnId);
    if (!activeProjIds.includes(pid) || !boardIds.has(bid) || !colIds.has(cid)) continue;
    activeTaskIds.push(tid);
  }
  if (activeTaskIds.length > 0) {
    await client.query(
      `UPDATE tasks
       SET deleted_at = COALESCE(deleted_at, now()),
           task_key = CASE
             WHEN task_key LIKE '%~del-%' THEN task_key
             ELSE task_key || '~del-' || left(id::text, 8)
           END
       WHERE organization_id = $1 AND NOT (id = ANY($2::uuid[]))`,
      [orgUuid, activeTaskIds],
    );
  } else {
    await client.query(
      `UPDATE tasks
       SET deleted_at = COALESCE(deleted_at, now()),
           task_key = CASE
             WHEN task_key LIKE '%~del-%' THEN task_key
             ELSE task_key || '~del-' || left(id::text, 8)
           END
       WHERE organization_id = $1`,
      [orgUuid],
    );
  }
  // Free any key currently held by a DIFFERENT row (e.g. reused PLN-101 after task recreation)
  for (const t of snap.tasks) {
    const tid = toDeterministicUuid(t.id);
    if (!activeTaskIds.includes(tid)) continue;
    await client.query(
      `UPDATE tasks
       SET task_key = task_key || '~old-' || left(id::text, 8)
       WHERE organization_id = $1 AND task_key = $2 AND id <> $3`,
      [orgUuid, t.taskKey, tid],
    );
  }
  for (const t of snap.tasks) {
    const tid = toDeterministicUuid(t.id);
    const pid = toDeterministicUuid(t.projectId);
    const bid = toDeterministicUuid(t.boardId);
    const cid = toDeterministicUuid(t.columnId);
    if (!activeProjIds.includes(pid) || !boardIds.has(bid) || !colIds.has(cid)) continue;
    await client.query(
      `INSERT INTO tasks
         (id, organization_id, project_id, board_id, column_id, task_key, title, description, assignee_id, reporter_id, priority, start_date, due_date, labels, estimate_hours, logged_hours, position_rank, review_status, reviewed_by, reviewed_at, version, deleted_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,now())
       ON CONFLICT (id) DO UPDATE SET
         project_id = EXCLUDED.project_id,
         board_id = EXCLUDED.board_id,
         column_id = EXCLUDED.column_id,
         task_key = EXCLUDED.task_key,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         assignee_id = EXCLUDED.assignee_id,
         priority = EXCLUDED.priority,
         start_date = EXCLUDED.start_date,
         due_date = EXCLUDED.due_date,
         labels = EXCLUDED.labels,
         estimate_hours = EXCLUDED.estimate_hours,
         logged_hours = EXCLUDED.logged_hours,
         position_rank = EXCLUDED.position_rank,
         review_status = EXCLUDED.review_status,
         reviewed_by = EXCLUDED.reviewed_by,
         reviewed_at = EXCLUDED.reviewed_at,
         version = EXCLUDED.version,
         deleted_at = EXCLUDED.deleted_at,
         updated_at = now()`,
      [
        tid,
        orgUuid,
        pid,
        bid,
        cid,
        t.taskKey,
        t.title,
        t.description ?? '',
        safeUser(t.assigneeId),
        safeUser(t.reporterId),
        t.priority,
        nullableDate(t.startDate),
        nullableDate(t.dueDate),
        t.labels ?? [],
        Number(t.estimateHours ?? 0),
        Number(t.loggedHours ?? 0),
        t.positionRank ?? '0|hzzzzz:',
        t.reviewStatus ?? 'none',
        safeUser(t.reviewedBy),
        nullableIso(t.reviewedAt),
        Number(t.version ?? 1),
        nullableIso(t.deletedAt),
      ],
    );
  }

  // 7. Risks & Decisions
  for (const r of snap.risks) {
    const pid = toDeterministicUuid(r.projectId);
    if (!activeProjIds.includes(pid)) continue;
    await client.query(
      `INSERT INTO risks_decisions
         (id, organization_id, project_id, entry_type, title, description, severity, likelihood, status, owner_id, mitigation, rolls_up_to_portfolio, deleted_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,now())
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         severity = EXCLUDED.severity,
         likelihood = EXCLUDED.likelihood,
         status = EXCLUDED.status,
         mitigation = EXCLUDED.mitigation,
         rolls_up_to_portfolio = EXCLUDED.rolls_up_to_portfolio,
         deleted_at = EXCLUDED.deleted_at,
         updated_at = now()`,
      [
        toDeterministicUuid(r.id),
        orgUuid,
        pid,
        r.entryType,
        r.title,
        r.description ?? '',
        r.severity,
        r.likelihood,
        r.status,
        safeUser(r.ownerId),
        r.mitigation ?? '',
        Boolean(r.rollsUpToPortfolio),
        nullableIso(r.deletedAt),
      ],
    );
  }

  // 8. Audit Logs (append-only; trigger forbids UPDATE/DELETE)
  for (const a of snap.auditLogs.slice(0, 50)) {
    await client.query(
      `INSERT INTO audit_logs
         (id, organization_id, actor_id, actor_role, action, scope_type, scope_id, summary, prev_hash, entry_hash, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (id) DO NOTHING`,
      [
        toDeterministicUuid(a.id),
        orgUuid,
        safeUser(a.actorId),
        a.actorRole,
        a.action,
        a.scopeType,
        a.scopeId,
        a.summary,
        a.prevHash,
        a.entryHash,
        nullableIso(a.createdAt) ?? new Date().toISOString(),
      ],
    );
  }

  // 9. Subscription
  const sub = snap.subscription;
  if (sub) {
    await client.query(
      `INSERT INTO subscriptions (organization_id, plan_tier, seat_limit, board_limit, ai_credit_limit, ai_credits_used, status, current_period_end, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
       ON CONFLICT (organization_id) DO UPDATE SET
         plan_tier = EXCLUDED.plan_tier,
         seat_limit = EXCLUDED.seat_limit,
         board_limit = EXCLUDED.board_limit,
         ai_credit_limit = EXCLUDED.ai_credit_limit,
         ai_credits_used = EXCLUDED.ai_credits_used,
         status = EXCLUDED.status,
         updated_at = now()`,
      [orgUuid, sub.planTier, sub.seatLimit, sub.boardLimit, sub.aiCreditLimit, sub.aiCreditsUsed, sub.status, nullableIso(sub.currentPeriodEnd) ?? new Date().toISOString()],
    );
  }
}

async function flushToPostgresNow(): Promise<void> {
  const orgId = memoryStore.organization.id;
  const orgUuid = toDeterministicUuid(orgId);
  const sysUserUuid = toDeterministicUuid('system');

  await withTenantTransaction(orgUuid, sysUserUuid, async (client) => {
    const snap = memoryStore.exportSnapshot();
    await client.query(
      `INSERT INTO app_workspace_snapshots (id, organization_id, snapshot_json, version, updated_at)
       VALUES ($1,$2,$3::jsonb,1,now())
       ON CONFLICT (id) DO UPDATE SET
         snapshot_json = EXCLUDED.snapshot_json,
         version = app_workspace_snapshots.version + 1,
         updated_at = now()`,
      [orgId, orgUuid, JSON.stringify(snap)],
    );

    await mirrorNormalizedTables(client, orgUuid);

    // Persist opaque sessions inside the tenant RLS transaction
    const sessions = exportSessions().filter((s) => toDeterministicUuid(s.organizationId) === orgUuid);
    for (const s of sessions) {
      await client.query(
        `INSERT INTO app_sessions_store (token_hash, organization_id, session_json, expires_at, revoked_at, updated_at)
         VALUES ($1,$2,$3::jsonb,$4,$5,now())
         ON CONFLICT (token_hash) DO UPDATE SET
           organization_id = EXCLUDED.organization_id,
           session_json = EXCLUDED.session_json,
           expires_at = EXCLUDED.expires_at,
           revoked_at = EXCLUDED.revoked_at,
           updated_at = now()`,
        [
          s.tokenHash,
          orgUuid,
          JSON.stringify(s),
          new Date(s.expiresAt).toISOString(),
          s.revokedAt ? new Date(s.revokedAt).toISOString() : null,
        ],
      );
    }
  });
}

/**
 * Serializes PostgreSQL writes so concurrent mutations never overwrite each other out of order.
 * No-op unless `config.dbDriver === 'postgres'`.
 */
export async function persistToPostgres(): Promise<void> {
  if (config.dbDriver !== 'postgres') return;
  const next = writeQueue.then(
    () => flushToPostgresNow(),
    () => flushToPostgresNow(),
  );
  writeQueue = next.catch(() => undefined);
  return next;
}

/**
 * Initializes PostgreSQL persistence on server boot:
 *  - Verifies database connectivity
 *  - Hydrates the latest durable workspace snapshot (or seeds PostgreSQL on first boot)
 *  - Hydrates active user sessions so restarts never log users out
 */
export async function initPostgresPersistence(): Promise<void> {
  if (config.dbDriver !== 'postgres') return;
  const pool = getPool();
  await pool.query('SELECT 1');

  const orgId = memoryStore.organization.id;
  const orgUuid = toDeterministicUuid(orgId);
  const sysUserUuid = toDeterministicUuid('system');

  const loaded = await withTenantTransaction(orgUuid, sysUserUuid, async (client) => {
    const res = await client.query('SELECT snapshot_json FROM app_workspace_snapshots WHERE id = $1', [orgId]);
    return res.rows[0]?.snapshot_json ?? null;
  });

  if (loaded) {
    memoryStore.hydrateSnapshot(loaded);
    console.log(`[PostgreSQL] Hydrated workspace snapshot (${memoryStore.projects.length} projects, ${memoryStore.tasks.length} tasks, ${memoryStore.users.length} users).`);
  } else {
    console.log('[PostgreSQL] First boot detected — seeding workspace & normalized tables into PostgreSQL...');
    await flushToPostgresNow();
    console.log(`[PostgreSQL] Initial seed persisted (${memoryStore.projects.length} projects, ${memoryStore.tasks.length} tasks).`);
  }

  const sessions = await withTenantTransaction(orgUuid, sysUserUuid, async (client) => {
    const sessRes = await client.query(
      'SELECT session_json FROM app_sessions_store WHERE revoked_at IS NULL AND expires_at > now()',
    );
    return sessRes.rows.map((r) => r.session_json as UserSession);
  });
  hydrateSessions(sessions);
  console.log(`[PostgreSQL] Restored ${sessions.length} active session(s).`);

  initialized = true;
}

export function isPostgresInitialized(): boolean {
  return initialized;
}

/**
 * Express middleware: awaits durable PostgreSQL persistence BEFORE sending
 * any 2xx/3xx JSON response for mutating HTTP methods (POST/PUT/PATCH/DELETE).
 */
export function postgresPersistMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (config.dbDriver !== 'postgres') {
    next();
    return;
  }
  const method = req.method.toUpperCase();
  if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE') {
    next();
    return;
  }

  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 200 && res.statusCode < 400) {
      persistToPostgres()
        .then(() => origJson(body))
        .catch((err) => {
          console.error('[PostgreSQL persist error]', err);
          if (!res.headersSent) {
            res.status(503);
            origJson({ error: 'database_persist_failed', message: 'Failed to save changes to PostgreSQL.' });
          }
        });
      return res;
    }
    return origJson(body);
  }) as Response['json'];

  next();
}
