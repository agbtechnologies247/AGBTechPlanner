import crypto from 'node:crypto';
import { withTenantTransaction, getPool } from '../db.js';
import { initialRank, rankBetween } from '../lexorank.js';
import { SYSTEM_ROLES } from '../rbac/permissions.js';
import type {
  Action,
  AuditLogEntry,
  Board,
  BoardColumn,
  GuestShare,
  HealthStatus,
  Milestone,
  Organization,
  PolicyOverride,
  Portfolio,
  PortfolioStage,
  Priority,
  Project,
  ProjectStatus,
  ResourceProfile,
  RiskDecision,
  RoleBinding,
  RoleDefinition,
  RoleKey,
  ScopeType,
  Subscription,
  Task,
  User,
  WebhookConfig,
} from '../types.js';

function healthForStatus(status: ProjectStatus): HealthStatus {
  if (status === 'off_track') return 'red';
  if (status === 'at_risk' || status === 'on_hold') return 'amber';
  return 'green';
}

function formatDateOnly(v: unknown): string {
  if (!v) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function formatIso(v: unknown): string {
  if (!v) return new Date().toISOString();
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

/**
 * Production PostgreSQL repository enforcing tenant isolation via
 * `withTenantTransaction(orgId, userId, ...)` + PostgreSQL FORCE RLS on every query.
 */
export class PostgresRepository {
  async getWorkspaceSnapshot(orgId: string, userId: string): Promise<{
    organization: Organization | null;
    users: User[];
    portfolios: Portfolio[];
    projects: Project[];
    milestones: Milestone[];
    boards: Board[];
    tasks: Task[];
    risks: RiskDecision[];
    resources: ResourceProfile[];
    roles: RoleDefinition[];
    roleBindings: RoleBinding[];
    policyOverrides: PolicyOverride[];
    guestShares: GuestShare[];
    auditLogs: AuditLogEntry[];
    subscription: Subscription | null;
    webhooks: WebhookConfig[];
  }> {
    return withTenantTransaction(orgId, userId, async (client) => {
      const [
        orgRes,
        usersRes,
        pfRes,
        projRes,
        msRes,
        boardsRes,
        colsRes,
        tasksRes,
        subtasksRes,
        depsRes,
        commentsRes,
        activityRes,
        attRes,
        risksRes,
        resRes,
        rolesRes,
        rbRes,
        ovRes,
        gsRes,
        auditRes,
        subRes,
        whRes,
      ] = await Promise.all([
        client.query('SELECT * FROM organizations WHERE id = $1', [orgId]),
        client.query('SELECT * FROM users WHERE is_active = TRUE ORDER BY created_at ASC'),
        client.query('SELECT * FROM portfolios WHERE deleted_at IS NULL ORDER BY created_at ASC'),
        client.query('SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY portfolio_stage, portfolio_rank ASC'),
        client.query('SELECT * FROM milestones ORDER BY due_date ASC'),
        client.query('SELECT * FROM boards ORDER BY created_at ASC'),
        client.query('SELECT * FROM board_columns ORDER BY position ASC'),
        client.query('SELECT * FROM tasks WHERE deleted_at IS NULL ORDER BY position_rank ASC'),
        client.query('SELECT * FROM subtasks ORDER BY position ASC'),
        client.query('SELECT * FROM task_dependencies'),
        client.query('SELECT * FROM task_comments ORDER BY created_at ASC'),
        client.query('SELECT * FROM task_activity ORDER BY created_at DESC LIMIT 500'),
        client.query('SELECT * FROM attachments ORDER BY created_at ASC'),
        client.query('SELECT * FROM risks_decisions WHERE deleted_at IS NULL ORDER BY created_at DESC'),
        client.query('SELECT * FROM resource_profiles'),
        client.query('SELECT * FROM roles WHERE organization_id IS NULL OR organization_id = $1', [orgId]),
        client.query('SELECT rb.*, r.key AS role_key FROM role_bindings rb JOIN roles r ON r.id = rb.role_id'),
        client.query('SELECT * FROM policy_overrides ORDER BY created_at DESC'),
        client.query('SELECT * FROM guest_shares ORDER BY created_at DESC'),
        client.query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200'),
        client.query('SELECT * FROM subscriptions LIMIT 1'),
        client.query('SELECT id, name, target_url, events, is_active, created_at FROM webhooks ORDER BY created_at ASC'),
      ]);

      const organization: Organization | null = orgRes.rows[0]
        ? {
            id: orgRes.rows[0].id,
            slug: orgRes.rows[0].slug,
            name: orgRes.rows[0].name,
            currency: orgRes.rows[0].currency,
            ssoEnforced: orgRes.rows[0].sso_enforced,
            allowedEmailDomains: orgRes.rows[0].allowed_email_domains ?? [],
            planTier: orgRes.rows[0].plan_tier,
          }
        : null;

      const users: User[] = usersRes.rows.map((u) => ({
        id: u.id,
        organizationId: u.organization_id,
        email: u.email,
        fullName: u.full_name,
        initials: u.avatar_initials,
        title: u.title,
        department: u.department,
        isGuest: u.is_guest,
        defaultRole: u.default_role ?? (u.is_guest ? 'guest' : 'member'),
        googleSub: u.google_sub,
        emailVerified: u.email_verified,
        avatarUrl: u.avatar_url,
        lastLoginAt: u.last_login_at ? formatIso(u.last_login_at) : null,
      }));

      const portfolios: Portfolio[] = pfRes.rows.map((p) => ({
        id: p.id,
        organizationId: p.organization_id,
        code: p.code,
        name: p.name,
        description: p.description,
        managerId: p.manager_id ?? '',
        budgetInr: Number(p.budget_inr ?? 0),
        status: p.status,
      }));

      const projects: Project[] = projRes.rows.map((p) => ({
        id: p.id,
        organizationId: p.organization_id,
        portfolioId: p.portfolio_id,
        code: p.code,
        name: p.name,
        description: p.description,
        ownerId: p.owner_id ?? '',
        status: p.status,
        health: p.health,
        priority: p.priority,
        portfolioStage: p.portfolio_stage,
        portfolioRank: p.portfolio_rank,
        startDate: formatDateOnly(p.start_date),
        targetDate: formatDateOnly(p.target_date),
        budgetInr: Number(p.budget_inr ?? 0),
        actualSpendInr: Number(p.actual_spend_inr ?? 0),
        tags: p.tags ?? [],
        isArchived: p.is_archived,
        createdBy: p.created_by ?? '',
        gateApprovedBy: p.gate_approved_by,
        gateApprovedAt: p.gate_approved_at ? formatIso(p.gate_approved_at) : null,
        version: Number(p.version ?? 1),
      }));

      const milestones: Milestone[] = msRes.rows.map((m) => ({
        id: m.id,
        projectId: m.project_id,
        title: m.title,
        dueDate: formatDateOnly(m.due_date),
        status: m.status,
      }));

      const colsByBoard = new Map<string, BoardColumn[]>();
      for (const c of colsRes.rows) {
        const list = colsByBoard.get(c.board_id) ?? [];
        list.push({
          id: c.id,
          boardId: c.board_id,
          key: c.key,
          name: c.name,
          position: Number(c.position),
          wipLimit: c.wip_limit === null ? null : Number(c.wip_limit),
          isReviewGate: c.is_review_gate,
          isDoneColumn: c.is_done_column,
          policyNote: c.policy_note,
          color: c.color_token,
        });
        colsByBoard.set(c.board_id, list);
      }

      const boards: Board[] = boardsRes.rows.map((b) => ({
        id: b.id,
        organizationId: b.organization_id,
        portfolioId: b.portfolio_id,
        projectId: b.project_id,
        tier: b.tier,
        name: b.name,
        columns: colsByBoard.get(b.id) ?? [],
      }));

      const subsByTask = new Map<string, Task['subtasks']>();
      for (const s of subtasksRes.rows) {
        const arr = subsByTask.get(s.task_id) ?? [];
        arr.push({ id: s.id, title: s.title, isDone: s.is_done });
        subsByTask.set(s.task_id, arr);
      }

      const blockingMap = new Map<string, string[]>();
      const blockedByMap = new Map<string, string[]>();
      for (const d of depsRes.rows) {
        const b1 = blockingMap.get(d.blocking_task_id) ?? [];
        b1.push(d.blocked_task_id);
        blockingMap.set(d.blocking_task_id, b1);
        const b2 = blockedByMap.get(d.blocked_task_id) ?? [];
        b2.push(d.blocking_task_id);
        blockedByMap.set(d.blocked_task_id, b2);
      }

      const commentsByTask = new Map<string, Task['comments']>();
      for (const c of commentsRes.rows) {
        const arr = commentsByTask.get(c.task_id) ?? [];
        arr.push({ id: c.id, authorId: c.author_id, body: c.body, kind: c.kind, createdAt: formatIso(c.created_at) });
        commentsByTask.set(c.task_id, arr);
      }

      const actByTask = new Map<string, NonNullable<Task['activity']>>();
      for (const a of activityRes.rows) {
        const arr = actByTask.get(a.task_id) ?? [];
        arr.push({ id: a.id, actorId: a.actor_id ?? '', message: a.message, createdAt: formatIso(a.created_at) });
        actByTask.set(a.task_id, arr);
      }

      const attByTask = new Map<string, Task['attachments']>();
      for (const a of attRes.rows) {
        const arr = attByTask.get(a.task_id) ?? [];
        arr.push({
          id: a.id,
          name: a.name,
          url: a.url,
          kind: a.kind,
          sizeBytes: Number(a.size_bytes ?? 0),
          avScanStatus: a.av_scan_status,
          uploadedAt: formatIso(a.created_at),
        });
        attByTask.set(a.task_id, arr);
      }

      const tasks: Task[] = tasksRes.rows.map((t) => ({
        id: t.id,
        organizationId: t.organization_id,
        projectId: t.project_id,
        boardId: t.board_id,
        columnId: t.column_id,
        taskKey: t.task_key,
        title: t.title,
        description: t.description,
        assigneeId: t.assignee_id,
        reporterId: t.reporter_id ?? '',
        priority: t.priority,
        startDate: formatDateOnly(t.start_date),
        dueDate: formatDateOnly(t.due_date),
        labels: t.labels ?? [],
        estimateHours: Number(t.estimate_hours ?? 0),
        loggedHours: Number(t.logged_hours ?? 0),
        positionRank: t.position_rank,
        subtasks: subsByTask.get(t.id) ?? [],
        blockingIds: blockingMap.get(t.id) ?? [],
        blockedByIds: blockedByMap.get(t.id) ?? [],
        attachments: attByTask.get(t.id) ?? [],
        comments: commentsByTask.get(t.id) ?? [],
        activity: actByTask.get(t.id) ?? [],
        reviewStatus: t.review_status,
        reviewedBy: t.reviewed_by,
        reviewedAt: t.reviewed_at ? formatIso(t.reviewed_at) : null,
        version: Number(t.version ?? 1),
        createdAt: formatIso(t.created_at),
        updatedAt: formatIso(t.updated_at),
      }));

      const risks: RiskDecision[] = risksRes.rows.map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        projectId: r.project_id,
        entryType: r.entry_type,
        title: r.title,
        description: r.description,
        severity: r.severity,
        likelihood: r.likelihood,
        status: r.status,
        ownerId: r.owner_id ?? '',
        mitigation: r.mitigation,
        rollsUpToPortfolio: r.rolls_up_to_portfolio,
        createdAt: formatIso(r.created_at),
      }));

      const resources: ResourceProfile[] = resRes.rows.map((r) => ({
        userId: r.user_id,
        weeklyCapacityHours: Number(r.weekly_capacity_hours),
        allocatedHours: Number(r.allocated_hours),
        skills: r.skills ?? [],
        availabilityStatus: r.availability_status,
      }));

      const dbRoles: RoleDefinition[] = rolesRes.rows.map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        key: r.key,
        name: r.name,
        description: r.description,
        isSystem: r.is_system,
        permissions: (r.permissions ?? []) as Action[],
      }));
      const mergedRoles = dbRoles.length > 0 ? dbRoles : [...SYSTEM_ROLES];

      const roleBindings: RoleBinding[] = rbRes.rows.map((b) => ({
        id: b.id,
        organizationId: b.organization_id,
        userId: b.user_id,
        roleKey: b.role_key,
        scopeType: b.scope_type,
        scopeId: b.scope_id,
        grantedBy: b.granted_by ?? '',
        createdAt: formatIso(b.created_at),
      }));

      const policyOverrides: PolicyOverride[] = ovRes.rows.map((o) => ({
        id: o.id,
        organizationId: o.organization_id,
        userId: o.user_id,
        effect: o.effect,
        action: o.action,
        scopeType: o.scope_type,
        scopeId: o.scope_id,
        reason: o.reason,
        createdBy: o.created_by ?? '',
        createdAt: formatIso(o.created_at),
      }));

      const guestShares: GuestShare[] = gsRes.rows.map((g) => ({
        id: g.id,
        organizationId: g.organization_id,
        guestUserId: g.guest_user_id,
        scopeType: g.scope_type,
        scopeId: g.scope_id,
        canComment: g.can_comment,
        canEdit: g.can_edit,
        expiresAt: g.expires_at ? formatIso(g.expires_at) : null,
        sharedBy: g.shared_by ?? '',
        createdAt: formatIso(g.created_at),
      }));

      const auditLogs: AuditLogEntry[] = auditRes.rows.map((a) => ({
        id: a.id,
        organizationId: a.organization_id,
        actorId: a.actor_id ?? '',
        actorRole: a.actor_role,
        action: a.action,
        scopeType: a.scope_type,
        scopeId: a.scope_id,
        summary: a.summary,
        beforeState: a.before_state,
        afterState: a.after_state,
        prevHash: a.prev_hash,
        entryHash: a.entry_hash,
        createdAt: formatIso(a.created_at),
      }));

      const subscription: Subscription | null = subRes.rows[0]
        ? {
            organizationId: subRes.rows[0].organization_id,
            planTier: subRes.rows[0].plan_tier,
            seatLimit: Number(subRes.rows[0].seat_limit),
            boardLimit: Number(subRes.rows[0].board_limit),
            aiCreditLimit: Number(subRes.rows[0].ai_credit_limit),
            aiCreditsUsed: Number(subRes.rows[0].ai_credits_used),
            status: subRes.rows[0].status,
            currentPeriodEnd: formatIso(subRes.rows[0].current_period_end),
          }
        : null;

      const webhooks: WebhookConfig[] = whRes.rows.map((w) => ({
        id: w.id,
        name: w.name,
        targetUrl: w.target_url,
        events: w.events ?? [],
        isActive: w.is_active,
        createdAt: formatIso(w.created_at),
      }));

      return {
        organization,
        users,
        portfolios,
        projects,
        milestones,
        boards,
        tasks,
        risks,
        resources,
        roles: mergedRoles,
        roleBindings,
        policyOverrides,
        guestShares,
        auditLogs,
        subscription,
        webhooks,
      };
    });
  }

  async appendAuditTx(
    client: import('pg').PoolClient,
    orgId: string,
    actorId: string | null,
    actorRole: RoleKey,
    action: string,
    scopeType: ScopeType | 'system',
    scopeId: string,
    summary: string,
    beforeState?: Record<string, unknown> | null,
    afterState?: Record<string, unknown> | null,
  ): Promise<void> {
    const last = await client.query('SELECT entry_hash FROM audit_logs ORDER BY created_at DESC LIMIT 1');
    const prevHash = last.rows[0]?.entry_hash ?? 'GENESIS';
    const createdAt = new Date().toISOString();
    const entryHash = crypto
      .createHash('sha256')
      .update(`${prevHash}|${actorId ?? 'system'}|${action}|${scopeType}|${scopeId}|${summary}|${createdAt}`)
      .digest('hex');

    await client.query(
      `INSERT INTO audit_logs
         (organization_id, actor_id, actor_role, action, scope_type, scope_id, summary, before_state, after_state, prev_hash, entry_hash, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [orgId, actorId, actorRole, action, scopeType, scopeId, summary, beforeState ?? null, afterState ?? null, prevHash, entryHash, createdAt],
    );
  }

  async appendOutboxTx(
    client: import('pg').PoolClient,
    orgId: string,
    eventType: string,
    aggregateType: string,
    aggregateId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      `INSERT INTO outbox_events (organization_id, event_type, aggregate_type, aggregate_id, payload)
       VALUES ($1,$2,$3,$4,$5)`,
      [orgId, eventType, aggregateType, aggregateId, JSON.stringify(payload)],
    );
  }

  async createPortfolio(orgId: string, user: User, input: { code: string; name: string; description: string; budgetInr: number }) {
    return withTenantTransaction(orgId, user.id, async (client) => {
      const res = await client.query(
        `INSERT INTO portfolios (organization_id, code, name, description, manager_id, budget_inr)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [orgId, input.code.toUpperCase(), input.name, input.description, user.id, input.budgetInr],
      );
      const row = res.rows[0];
      await this.appendAuditTx(client, orgId, user.id, user.defaultRole, 'portfolio.created', 'portfolio', row.id, `Created portfolio ${row.code} (${row.name}).`);
      return row;
    });
  }

  async createProject(
    orgId: string,
    user: User,
    input: {
      portfolioId: string;
      code: string;
      name: string;
      description: string;
      ownerId: string;
      priority: Priority;
      startDate: string;
      targetDate: string;
      budgetInr: number;
      tags: string[];
    },
  ) {
    return withTenantTransaction(orgId, user.id, async (client) => {
      const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM projects WHERE deleted_at IS NULL');
      const rank = initialRank(countRes.rows[0]?.cnt ?? 0);
      const projRes = await client.query(
        `INSERT INTO projects
           (organization_id, portfolio_id, code, name, description, owner_id, priority, portfolio_rank, start_date, target_date, budget_inr, tags, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [orgId, input.portfolioId, input.code.toUpperCase(), input.name, input.description, input.ownerId, input.priority, rank, input.startDate, input.targetDate, input.budgetInr, input.tags, user.id],
      );
      const proj = projRes.rows[0];
      const boardRes = await client.query(
        `INSERT INTO boards (organization_id, portfolio_id, project_id, tier, name)
         VALUES ($1,$2,$3,'project',$4) RETURNING id`,
        [orgId, input.portfolioId, proj.id, `${input.name} Board`],
      );
      const boardId = boardRes.rows[0].id;
      const defaults = [
        ['backlog', 'Backlog', 0, null, false, false, 'Refined intake.', 'slate'],
        ['todo', 'To Do', 1, 8, false, false, 'Committed items.', 'sky'],
        ['in_progress', 'In Progress', 2, 4, false, false, 'Active work.', 'indigo'],
        ['in_review', 'In Review', 3, 3, true, false, 'SoD review required.', 'amber'],
        ['blocked', 'Blocked', 4, 2, false, false, 'Escalation required.', 'rose'],
        ['done', 'Done', 5, null, false, true, 'Completed.', 'emerald'],
      ] as const;
      for (const [key, name, position, wip, isReview, isDone, note, color] of defaults) {
        await client.query(
          `INSERT INTO board_columns (organization_id, board_id, key, name, position, wip_limit, is_review_gate, is_done_column, policy_note, color_token)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [orgId, boardId, key, name, position, wip, isReview, isDone, note, color],
        );
      }
      await this.appendAuditTx(client, orgId, user.id, user.defaultRole, 'project.created', 'project', proj.id, `Created project ${proj.code} (${proj.name}).`);
      await this.appendOutboxTx(client, orgId, 'project.created', 'project', proj.id, { projectId: proj.id, code: proj.code });
      return proj;
    });
  }

  async moveTask(
    orgId: string,
    user: User,
    taskId: string,
    input: { targetColumnId: string; prevRank?: string | null; nextRank?: string | null; expectedVersion?: number },
  ) {
    return withTenantTransaction(orgId, user.id, async (client) => {
      const existingRes = await client.query('SELECT * FROM tasks WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [taskId]);
      const existing = existingRes.rows[0];
      if (!existing) return { error: 'not_found' as const };
      if (input.expectedVersion !== undefined && Number(existing.version) !== input.expectedVersion) {
        return { error: 'version_conflict' as const, currentTask: existing };
      }
      const colRes = await client.query('SELECT * FROM board_columns WHERE id = $1 AND board_id = $2', [
        input.targetColumnId,
        existing.board_id,
      ]);
      const targetCol = colRes.rows[0];
      if (!targetCol) return { error: 'invalid_column' as const };

      // Enforce review gate invariant inside the SQL transaction
      if (targetCol.is_done_column) {
        const gateRes = await client.query(
          'SELECT 1 FROM board_columns WHERE board_id = $1 AND is_review_gate = TRUE LIMIT 1',
          [existing.board_id],
        );
        if ((gateRes.rowCount ?? 0) > 0 && existing.review_status !== 'approved') {
          return { error: 'review_required' as const };
        }
      }

      const newRank = rankBetween(input.prevRank, input.nextRank);
      const updRes = await client.query(
        `UPDATE tasks
         SET column_id = $1,
             position_rank = $2,
             review_status = CASE WHEN $3 THEN 'pending' ELSE review_status END,
             version = version + 1,
             updated_at = now()
         WHERE id = $4 AND version = $5 AND deleted_at IS NULL
         RETURNING *`,
        [targetCol.id, newRank, targetCol.is_review_gate, taskId, Number(existing.version)],
      );
      if (updRes.rowCount === 0) {
        return { error: 'version_conflict' as const, currentTask: existing };
      }
      const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM tasks WHERE column_id = $1 AND deleted_at IS NULL', [targetCol.id]);
      const colCount = countRes.rows[0]?.cnt ?? 0;
      const wipExceeded = targetCol.wip_limit !== null && colCount > Number(targetCol.wip_limit);

      await client.query(
        'INSERT INTO task_activity (organization_id, task_id, actor_id, message) VALUES ($1,$2,$3,$4)',
        [orgId, taskId, user.id, `Moved to ${targetCol.name} (rank ${newRank})`],
      );
      await this.appendOutboxTx(client, orgId, 'card.moved', 'task', taskId, {
        taskId,
        fromColumnId: existing.column_id,
        toColumnId: targetCol.id,
        positionRank: newRank,
        version: Number(updRes.rows[0].version),
      });
      if (wipExceeded) {
        await this.appendOutboxTx(client, orgId, 'wip.exceeded', 'board_column', targetCol.id, {
          columnName: targetCol.name,
          currentCount: colCount,
          wipLimit: targetCol.wip_limit,
        });
      }
      return { task: updRes.rows[0], wipExceeded, columnCount: colCount };
    });
  }

  /**
   * Distributed idempotency lookup scoped by (organization_id, user_id, key).
   */
  async getIdempotencyRecord(orgId: string, userId: string, key: string): Promise<{
    requestHash: string;
    statusCode: number;
    responseBody: unknown;
  } | null> {
    return withTenantTransaction(orgId, userId, async (client) => {
      const res = await client.query(
        `SELECT request_hash, status_code, response_body
         FROM idempotency_keys
         WHERE organization_id = $1 AND user_id = $2 AND key = $3 AND expires_at > now()
         LIMIT 1`,
        [orgId, userId, key],
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        requestHash: row.request_hash,
        statusCode: Number(row.status_code),
        responseBody: row.response_body,
      };
    });
  }

  async saveIdempotencyRecord(params: {
    orgId: string;
    userId: string;
    key: string;
    method: string;
    path: string;
    requestHash: string;
    statusCode: number;
    responseBody: unknown;
  }): Promise<void> {
    await withTenantTransaction(params.orgId, params.userId, async (client) => {
      await client.query(
        `INSERT INTO idempotency_keys
           (organization_id, user_id, key, method, path, request_hash, status_code, response_body, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,now() + interval '24 hours')
         ON CONFLICT (organization_id, user_id, key) DO NOTHING`,
        [
          params.orgId,
          params.userId,
          params.key,
          params.method,
          params.path,
          params.requestHash,
          params.statusCode,
          JSON.stringify(params.responseBody ?? null),
        ],
      );
    });
  }

  /**
   * Atomic multi-instance rate-limit counter in PostgreSQL.
   */
  async incrementRateLimit(bucketKey: string, windowMs: number): Promise<{ count: number; resetAtMs: number }> {
    const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
    const res = await getPool().query(
      `INSERT INTO rate_limit_buckets (bucket_key, window_start, request_count, expires_at, updated_at)
       VALUES ($1, now(), 1, now() + make_interval(secs => $2), now())
       ON CONFLICT (bucket_key) DO UPDATE SET
         window_start = CASE WHEN rate_limit_buckets.expires_at <= now() THEN now() ELSE rate_limit_buckets.window_start END,
         request_count = CASE WHEN rate_limit_buckets.expires_at <= now() THEN 1 ELSE rate_limit_buckets.request_count + 1 END,
         expires_at = CASE WHEN rate_limit_buckets.expires_at <= now() THEN now() + make_interval(secs => $2) ELSE rate_limit_buckets.expires_at END,
         updated_at = now()
       RETURNING request_count, expires_at`,
      [bucketKey, windowSec],
    );
    const row = res.rows[0];
    return {
      count: Number(row.request_count),
      resetAtMs: new Date(row.expires_at).getTime(),
    };
  }

  /**
   * Distributed single-use OAuth 2.0 / PKCE transaction persistence.
   */
  async createOAuthTransaction(params: {
    state: string;
    nonce: string;
    codeVerifier: string;
    redirectTo: string;
  }): Promise<void> {
    await getPool().query(
      `INSERT INTO oauth_transactions (provider, state, nonce, code_verifier, redirect_to, expires_at)
       VALUES ('google', $1, $2, $3, $4, now() + interval '10 minutes')`,
      [params.state, params.nonce, params.codeVerifier, params.redirectTo],
    );
  }

  async consumeOAuthTransaction(state: string): Promise<{
    nonce: string;
    codeVerifier: string;
    redirectTo: string;
  } | null> {
    const res = await getPool().query(
      `UPDATE oauth_transactions
       SET consumed_at = now()
       WHERE state = $1 AND consumed_at IS NULL AND expires_at > now()
       RETURNING nonce, code_verifier, redirect_to`,
      [state],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      nonce: row.nonce,
      codeVerifier: row.code_verifier,
      redirectTo: row.redirect_to,
    };
  }

  async updateProjectStatus(orgId: string, user: User, projectId: string, status: ProjectStatus) {
    return withTenantTransaction(orgId, user.id, async (client) => {
      const health = healthForStatus(status);
      const res = await client.query(
        'UPDATE projects SET status = $1, health = $2, version = version + 1, updated_at = now() WHERE id = $3 AND deleted_at IS NULL RETURNING *',
        [status, health, projectId],
      );
      if (!res.rows[0]) return null;
      await this.appendAuditTx(client, orgId, user.id, user.defaultRole, 'portfolio.health_changed', 'project', projectId, `Changed status to ${status}.`);
      await this.appendOutboxTx(client, orgId, 'portfolio.health_changed', 'project', projectId, { projectId, status, health });
      return res.rows[0];
    });
  }

  async updateProjectStage(orgId: string, user: User, projectId: string, stage: PortfolioStage) {
    return withTenantTransaction(orgId, user.id, async (client) => {
      const res = await client.query(
        'UPDATE projects SET portfolio_stage = $1, version = version + 1, updated_at = now() WHERE id = $2 AND deleted_at IS NULL RETURNING *',
        [stage, projectId],
      );
      if (!res.rows[0]) return null;
      await this.appendAuditTx(client, orgId, user.id, user.defaultRole, 'portfolio.stage_changed', 'project', projectId, `Moved project stage to ${stage}.`);
      return res.rows[0];
    });
  }

  async ping(): Promise<boolean> {
    const res = await getPool().query('SELECT 1');
    return res.rowCount === 1;
  }
}

export const postgresRepo = new PostgresRepository();
