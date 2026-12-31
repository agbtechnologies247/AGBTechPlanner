import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { eventBus } from '../events/eventBus.js';
import { initialRank } from '../lexorank.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { ALL_ACTIONS } from '../rbac/permissions.js';
import { evaluatePermission, type ScopeChain } from '../rbac/policyEngine.js';
import { canViewExternalPrivacy } from '../integrations/access.js';
import { isAllowedWebhookUrl } from '../integrations/ssrfGuard.js';
import { memoryStore } from '../store/memoryStore.js';
import { isOverdueInTimeZone } from '../time/dateUtils.js';
import { isoDateSchema, optionalIsoDateSchema, validateTaskTransition } from '../workflow/taskWorkflow.js';
import type { Action, HealthStatus, ProjectStatus, ScopeType, User } from '../types.js';

export const phase2Router = Router();

function checkPerm(
  user: User,
  action: Action,
  targetScope: ScopeType,
  targetId: string,
  scopeChain: ScopeChain,
  extra?: { resourceAuthorId?: string | null; resourceAssigneeId?: string | null },
) {
  return evaluatePermission({
    userId: user.id,
    isGuest: user.isGuest,
    action,
    targetScope,
    targetId,
    scopeChain,
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
    customRoles: memoryStore.getAllRoles(),
    resourceAuthorId: extra?.resourceAuthorId,
    resourceAssigneeId: extra?.resourceAssigneeId,
  });
}

function deny(res: Response, decision: { reason: string; matchedRule: string }) {
  res.status(403).json({ error: 'forbidden', reason: decision.reason, rule: decision.matchedRule });
}

function healthForStatus(status: ProjectStatus): HealthStatus {
  if (status === 'off_track') return 'red';
  if (status === 'at_risk' || status === 'on_hold') return 'amber';
  return 'green';
}

function isOverdue(dueDate: string, isDone: boolean): boolean {
  return isOverdueInTimeZone(dueDate, isDone);
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ----------------------------------------------------------------------------
// 1. SERVER-SIDE DASHBOARD SUMMARY ROLLUPS
// ----------------------------------------------------------------------------
phase2Router.get('/dashboard/summary', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const orgId = user.organizationId;

  const activeProjects = memoryStore.projects.filter(
    (p) =>
      !p.deletedAt &&
      !p.isArchived &&
      checkPerm(user, 'project:read', 'project', p.id, { orgId, portfolioId: p.portfolioId, projectId: p.id }).allowed,
  );
  const visibleProjectIds = new Set(activeProjects.map((p) => p.id));

  const doneColIds = new Set<string>();
  memoryStore.boards.forEach((b) => b.columns.filter((c) => c.isDoneColumn).forEach((c) => doneColIds.add(c.id)));

  const visibleTasks = memoryStore.tasks.filter(
    (t) =>
      !t.deletedAt &&
      visibleProjectIds.has(t.projectId) &&
      canViewExternalPrivacy(user, t) &&
      (!user.isGuest || checkPerm(user, 'task:read', 'task', t.id, memoryStore.getScopeChainForTask(t.id)).allowed),
  );

  const overdueTasks = visibleTasks.filter((t) => isOverdue(t.dueDate, doneColIds.has(t.columnId))).length;
  const atRiskProjects = activeProjects.filter((p) => p.status === 'at_risk' || p.status === 'off_track').length;
  const totalBudgetInr = activeProjects.reduce((a, p) => a + p.budgetInr, 0);
  const totalActualInr = activeProjects.reduce((a, p) => a + p.actualSpendInr, 0);

  const rolledUpRisks = memoryStore.risks.filter(
    (r) =>
      !r.deletedAt &&
      visibleProjectIds.has(r.projectId) &&
      r.rollsUpToPortfolio &&
      r.status !== 'closed' &&
      (r.severity === 'critical' || r.severity === 'high'),
  );

  const canReadRes = checkPerm(user, 'resource:read', 'org', orgId, { orgId }).allowed;
  let resourceUtilizationPct = 0;
  let overallocatedCount = 0;
  if (canReadRes && memoryStore.resources.length > 0) {
    const cap = memoryStore.resources.reduce((a, r) => a + r.weeklyCapacityHours, 0);
    const alloc = memoryStore.resources.reduce((a, r) => a + r.allocatedHours, 0);
    resourceUtilizationPct = cap > 0 ? Math.round((alloc / cap) * 100) : 0;
    overallocatedCount = memoryStore.resources.filter((r) => r.availabilityStatus === 'overallocated').length;
  }

  const projectCompletionById: Record<string, number> = {};
  for (const p of activeProjects) {
    const pTasks = visibleTasks.filter((t) => t.projectId === p.id);
    if (!pTasks.length) {
      projectCompletionById[p.id] = 0;
    } else {
      const score = pTasks.reduce((acc, t) => {
        if (doneColIds.has(t.columnId)) return acc + 1;
        if (t.subtasks.length > 0) return acc + (t.subtasks.filter((s) => s.isDone).length / t.subtasks.length) * 0.85;
        return acc + 0.15;
      }, 0);
      projectCompletionById[p.id] = Math.round((score / pTasks.length) * 100);
    }
  }

  res.json({
    activeProjects: activeProjects.length,
    onTrackProjects: activeProjects.filter((p) => p.status === 'on_track').length,
    atRiskProjects,
    overdueTasks,
    totalVisibleTasks: visibleTasks.length,
    totalBudgetInr,
    totalActualInr,
    resourceUtilizationPct,
    overallocatedCount,
    rolledUpRisks,
    projectCompletionById,
  });
});

// ----------------------------------------------------------------------------
// 2. SERVER-SIDE CSV / JSON EXPORT
// ----------------------------------------------------------------------------
phase2Router.get('/export/csv', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const orgId = user.organizationId;
  const perm = checkPerm(user, 'export:data', 'org', orgId, { orgId });
  if (!perm.allowed) return deny(res, perm);

  const projects = memoryStore.projects.filter(
    (p) => !p.deletedAt && checkPerm(user, 'project:read', 'project', p.id, { orgId, portfolioId: p.portfolioId, projectId: p.id }).allowed,
  );
  const doneColIds = new Set<string>();
  memoryStore.boards.forEach((b) => b.columns.filter((c) => c.isDoneColumn).forEach((c) => doneColIds.add(c.id)));

  const headers = ['Code', 'Name', 'Status', 'Health', 'Priority', 'Stage', 'Start', 'Target', 'Budget_INR', 'Actual_INR', 'Pct_Complete', 'Tags'];
  const rows = projects.map((p) => {
    const pTasks = memoryStore.tasks.filter((t) => !t.deletedAt && t.projectId === p.id && canViewExternalPrivacy(user, t));
    const pct = pTasks.length
      ? Math.round((pTasks.filter((t) => doneColIds.has(t.columnId)).length / pTasks.length) * 100)
      : 0;
    return [p.code, p.name, p.status, p.health, p.priority, p.portfolioStage, p.startDate, p.targetDate, p.budgetInr, p.actualSpendInr, pct, p.tags.join(';')];
  });

  const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="agbtech-portfolio.csv"');
  res.send(csv);
});

phase2Router.get('/export/json', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const orgId = user.organizationId;
  const perm = checkPerm(user, 'export:data', 'org', orgId, { orgId });
  if (!perm.allowed) return deny(res, perm);

  const projects = memoryStore.projects.filter(
    (p) => !p.deletedAt && checkPerm(user, 'project:read', 'project', p.id, { orgId, portfolioId: p.portfolioId, projectId: p.id }).allowed,
  );
  const pIds = new Set(projects.map((p) => p.id));
  const tasks = memoryStore.tasks.filter((t) => !t.deletedAt && pIds.has(t.projectId) && canViewExternalPrivacy(user, t));

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="agbtech-portfolio.json"');
  res.json({ exportedAt: new Date().toISOString(), projects, tasks });
});

// ----------------------------------------------------------------------------
// 3. PORTFOLIOS CRUD
// ----------------------------------------------------------------------------
phase2Router.get('/portfolios', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const orgId = user.organizationId;
  const list = memoryStore.portfolios.filter((pf) => {
    if (pf.deletedAt) return false;
    if (checkPerm(user, 'portfolio:read', 'portfolio', pf.id, { orgId, portfolioId: pf.id }).allowed) return true;
    return memoryStore.projects.some(
      (p) => !p.deletedAt && p.portfolioId === pf.id && checkPerm(user, 'project:read', 'project', p.id, { orgId, portfolioId: pf.id, projectId: p.id }).allowed,
    );
  });
  res.json({ data: list });
});

phase2Router.post('/portfolios', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:manage_settings', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      code: z.string().min(2).max(16),
      name: z.string().min(2).max(120),
      description: z.string().max(1000).default(''),
      budgetInr: z.number().nonnegative().default(0),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });

  const id = `pf-${crypto.randomUUID().slice(0, 6)}`;
  const pf = {
    id,
    organizationId: user.organizationId,
    code: parsed.data.code.toUpperCase(),
    name: parsed.data.name,
    description: parsed.data.description,
    managerId: user.id,
    budgetInr: parsed.data.budgetInr,
    status: 'active' as const,
  };
  memoryStore.portfolios.push(pf);
  memoryStore.appendAudit(user.id, user.defaultRole, 'portfolio.created', 'portfolio', id, `Created portfolio ${pf.code} (${pf.name}).`);
  res.status(201).json(pf);
});

phase2Router.patch('/portfolios/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const pf = memoryStore.portfolios.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!pf) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'org:manage_settings', 'org', user.organizationId, { orgId: user.organizationId, portfolioId: pf.id });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      name: z.string().min(2).max(120).optional(),
      description: z.string().max(1000).optional(),
      budgetInr: z.number().nonnegative().optional(),
      status: z.enum(['active', 'archived']).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });

  Object.assign(pf, parsed.data);
  memoryStore.appendAudit(user.id, user.defaultRole, 'portfolio.updated', 'portfolio', pf.id, `Updated portfolio ${pf.code}.`);
  res.json(pf);
});

// ----------------------------------------------------------------------------
// 4. PROJECTS EXTENDED CRUD (update, status, stage, archive, restore)
// ----------------------------------------------------------------------------
phase2Router.get('/projects', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const priority = typeof req.query.priority === 'string' ? req.query.priority : 'all';
  const includeArchived = req.query.includeArchived === 'true';

  const items = memoryStore.projects.filter((p) => {
    if (p.deletedAt) return false;
    if (!includeArchived && p.isArchived) return false;
    if (status !== 'all' && p.status !== status) return false;
    if (priority !== 'all' && p.priority !== priority) return false;
    if (q && !`${p.code} ${p.name} ${p.description} ${p.tags.join(' ')}`.toLowerCase().includes(q)) return false;
    return checkPerm(user, 'project:read', 'project', p.id, { orgId: p.organizationId, portfolioId: p.portfolioId, projectId: p.id }).allowed;
  });
  res.json({ data: items, total: items.length });
});

phase2Router.patch('/projects/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const project = memoryStore.projects.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!project) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'project:manage', 'project', project.id, { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      name: z.string().min(2).max(120).optional(),
      description: z.string().max(2000).optional(),
      ownerId: z.string().optional(),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      startDate: isoDateSchema.optional(),
      targetDate: isoDateSchema.optional(),
      budgetInr: z.number().nonnegative().optional(),
      actualSpendInr: z.number().nonnegative().optional(),
      tags: z.array(z.string()).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });

  if (
    parsed.data.ownerId !== undefined &&
    !memoryStore.users.some((u) => u.id === parsed.data.ownerId && u.organizationId === user.organizationId)
  ) {
    return res.status(400).json({ error: 'invalid_owner', message: 'Project owner does not exist in this organization.' });
  }
  const nextStartDate = parsed.data.startDate ?? project.startDate;
  const nextTargetDate = parsed.data.targetDate ?? project.targetDate;
  if (nextStartDate && nextTargetDate && nextTargetDate < nextStartDate) {
    return res.status(400).json({ error: 'invalid_date_range', message: 'Target date cannot be earlier than start date.' });
  }

  Object.assign(project, parsed.data);
  project.version++;
  memoryStore.appendAudit(user.id, user.defaultRole, 'project.updated', 'project', project.id, `Updated project ${project.code}.`);
  eventBus.publish(user.organizationId, 'portfolio.health_changed', 'project', project.id, { project }, { projectId: project.id });
  res.json(project);
});

phase2Router.post('/projects/:id/status', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const project = memoryStore.projects.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!project) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'project:manage', 'project', project.id, { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ status: z.enum(['on_track', 'at_risk', 'off_track', 'on_hold']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  const prev = project.status;
  project.status = parsed.data.status;
  project.health = healthForStatus(parsed.data.status);
  project.version++;
  memoryStore.appendAudit(user.id, user.defaultRole, 'portfolio.health_changed', 'project', project.id, `Changed ${project.code} status ${prev} -> ${project.status}.`);
  eventBus.publish(user.organizationId, 'portfolio.health_changed', 'project', project.id, { projectId: project.id, prev, status: project.status }, { projectId: project.id });
  res.json(project);
});

phase2Router.post('/projects/:id/stage', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const project = memoryStore.projects.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!project) return res.status(404).json({ error: 'not_found' });

  const parsed = z.object({ stage: z.enum(['intake', 'discovery', 'commitment_gate', 'active_delivery', 'maintenance']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  if (parsed.data.stage === 'active_delivery' && project.portfolioStage === 'commitment_gate') {
    const gatePerm = checkPerm(
      user,
      'portfolio:approve_gate',
      'portfolio',
      project.portfolioId,
      { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id },
      { resourceAuthorId: project.createdBy, resourceAssigneeId: project.ownerId },
    );
    if (!gatePerm.allowed) return deny(res, gatePerm);
    project.gateApprovedBy = user.id;
    project.gateApprovedAt = new Date().toISOString();
  } else {
    const perm = checkPerm(user, 'portfolio:create_project', 'portfolio', project.portfolioId, { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id });
    if (!perm.allowed) return deny(res, perm);
  }

  project.portfolioStage = parsed.data.stage;
  project.version++;
  memoryStore.appendAudit(user.id, user.defaultRole, 'portfolio.stage_changed', 'project', project.id, `Moved ${project.code} to ${parsed.data.stage}.`);
  eventBus.publish(user.organizationId, 'portfolio.health_changed', 'project', project.id, { projectId: project.id, stage: project.portfolioStage }, { projectId: project.id });
  res.json(project);
});

phase2Router.post('/projects/:id/archive', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const project = memoryStore.projects.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!project) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'portfolio:archive_project', 'portfolio', project.portfolioId, { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id });
  if (!perm.allowed) return deny(res, perm);

  project.isArchived = !project.isArchived;
  project.version++;
  memoryStore.appendAudit(user.id, user.defaultRole, project.isArchived ? 'project.archived' : 'project.restored', 'project', project.id, `${project.isArchived ? 'Archived' : 'Restored'} ${project.code}.`);
  res.json(project);
});

// ----------------------------------------------------------------------------
// 5. BOARDS & COLUMNS CRUD
// ----------------------------------------------------------------------------
phase2Router.post('/boards/:boardId/columns', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const board = memoryStore.boards.find((b) => b.id === req.params.boardId);
  if (!board) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'board:configure', 'board', board.id, { orgId: board.organizationId, portfolioId: board.portfolioId ?? undefined, projectId: board.projectId ?? undefined, boardId: board.id });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      name: z.string().min(1).max(60),
      wipLimit: z.number().int().positive().nullable().default(null),
      isReviewGate: z.boolean().default(false),
      policyNote: z.string().max(240).default(''),
      color: z.string().default('indigo'),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });

  const key = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const col = {
    id: `${board.id}-${key}-${crypto.randomUUID().slice(0, 4)}`,
    boardId: board.id,
    key,
    name: parsed.data.name,
    position: board.columns.length,
    wipLimit: parsed.data.wipLimit,
    isReviewGate: parsed.data.isReviewGate,
    isDoneColumn: false,
    policyNote: parsed.data.policyNote || (parsed.data.isReviewGate ? 'Requires independent review (SoD).' : 'Custom workflow stage.'),
    color: parsed.data.color,
  };
  board.columns.push(col);
  memoryStore.appendAudit(user.id, user.defaultRole, 'board.column.added', 'board', board.id, `Added column "${col.name}".`);
  res.status(201).json(col);
});

phase2Router.patch('/boards/:boardId/columns/:colId', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const board = memoryStore.boards.find((b) => b.id === req.params.boardId);
  const col = board?.columns.find((c) => c.id === req.params.colId);
  if (!board || !col) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'board:configure', 'board', board.id, { orgId: board.organizationId, portfolioId: board.portfolioId ?? undefined, projectId: board.projectId ?? undefined, boardId: board.id });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      name: z.string().min(1).max(60).optional(),
      wipLimit: z.number().int().positive().nullable().optional(),
      isReviewGate: z.boolean().optional(),
      policyNote: z.string().max(240).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  Object.assign(col, parsed.data);
  memoryStore.appendAudit(user.id, user.defaultRole, 'board.column.updated', 'board', board.id, `Updated column "${col.name}".`);
  res.json(col);
});

phase2Router.delete('/boards/:boardId/columns/:colId', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const board = memoryStore.boards.find((b) => b.id === req.params.boardId);
  if (!board) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'board:configure', 'board', board.id, { orgId: board.organizationId, portfolioId: board.portfolioId ?? undefined, projectId: board.projectId ?? undefined, boardId: board.id });
  if (!perm.allowed) return deny(res, perm);

  if (memoryStore.tasks.some((t) => !t.deletedAt && t.columnId === req.params.colId)) {
    return res.status(409).json({ error: 'column_not_empty', message: 'Move all cards out before deleting this column.' });
  }
  board.columns = board.columns.filter((c) => c.id !== req.params.colId);
  memoryStore.appendAudit(user.id, user.defaultRole, 'board.column.deleted', 'board', board.id, `Deleted column ${req.params.colId}.`);
  res.json({ deleted: true, id: req.params.colId });
});

// ----------------------------------------------------------------------------
// 6. TASKS FULL CRUD (create, update, restore, comments, subtasks, deps, attachments)
// ----------------------------------------------------------------------------
phase2Router.post('/tasks', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const parsed = z
    .object({
      projectId: z.string(),
      columnId: z.string().optional(),
      title: z.string().min(2).max(200),
      description: z.string().max(4000).default(''),
      assigneeId: z.string().nullable().default(null),
      priority: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
      startDate: optionalIsoDateSchema.optional(),
      dueDate: optionalIsoDateSchema,
      labels: z.array(z.string()).default([]),
      estimateHours: z.number().nonnegative().default(0),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });

  const project = memoryStore.projects.find((p) => p.id === parsed.data.projectId && !p.deletedAt);
  const board = memoryStore.boards.find((b) => b.projectId === parsed.data.projectId);
  if (!project || !board) return res.status(404).json({ error: 'project_not_found' });

  const perm = checkPerm(user, 'task:create', 'board', board.id, { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id, boardId: board.id });
  if (!perm.allowed) return deny(res, perm);

  if (
    parsed.data.assigneeId !== null &&
    !memoryStore.users.some((u) => u.id === parsed.data.assigneeId && u.organizationId === user.organizationId)
  ) {
    return res.status(400).json({ error: 'invalid_assignee', message: 'Assignee does not exist in this organization.' });
  }

  const now = new Date().toISOString();
  const startDate = parsed.data.startDate ?? now.slice(0, 10);
  if (startDate && parsed.data.dueDate && parsed.data.dueDate < startDate) {
    return res.status(400).json({ error: 'invalid_date_range', message: 'Due date cannot be earlier than start date.' });
  }

  const colId = parsed.data.columnId ?? board.columns[0].id;
  const transition = validateTaskTransition({
    board,
    targetColumnId: colId,
    currentReviewStatus: 'none',
  });
  if (!transition.ok) {
    return res.status(transition.status).json({ error: transition.error, message: transition.message });
  }

  const maxSeq = memoryStore.tasks
    .filter((t) => t.projectId === project.id)
    .reduce((max, t) => {
      const m = t.taskKey.match(/-(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 100);
  const nextNum = maxSeq + 1;
  const task = {
    id: `task-${crypto.randomUUID().slice(0, 8)}`,
    organizationId: user.organizationId,
    projectId: project.id,
    boardId: board.id,
    columnId: transition.targetColumn.id,
    taskKey: `${project.code}-${nextNum}`,
    title: parsed.data.title,
    description: parsed.data.description,
    assigneeId: parsed.data.assigneeId,
    reporterId: user.id,
    priority: parsed.data.priority,
    startDate,
    dueDate: parsed.data.dueDate,
    labels: parsed.data.labels,
    estimateHours: parsed.data.estimateHours,
    loggedHours: 0,
    positionRank: initialRank(memoryStore.tasks.filter((t) => !t.deletedAt && t.columnId === transition.targetColumn.id).length),
    subtasks: [],
    blockingIds: [],
    blockedByIds: [],
    attachments: [],
    comments: [],
    activity: [{ id: `act-${crypto.randomUUID().slice(0, 6)}`, actorId: user.id, message: 'Created task', createdAt: now }],
    reviewStatus: transition.nextReviewStatus,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
  memoryStore.tasks.unshift(task);
  memoryStore.appendAudit(user.id, user.defaultRole, 'task.created', 'task', task.id, `Created ${task.taskKey}: ${task.title}`);
  eventBus.publish(user.organizationId, 'task.created', 'task', task.id, { task }, { projectId: project.id });
  res.status(201).json(task);
});

phase2Router.patch('/tasks/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const task = memoryStore.tasks.find((t) => t.id === req.params.id && !t.deletedAt);
  if (!task) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'task:edit', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  // Workflow moves (`columnId`), dependencies (`blockingIds`/`blockedByIds`), attachments
  // (`avScanStatus`), and all server-owned fields are strictly rejected here.
  // Use POST /tasks/:id/move, /tasks/:id/dependencies, and /tasks/:id/attachments instead.
  const parsed = z
    .object({
      title: z.string().min(2).max(200).optional(),
      description: z.string().max(4000).optional(),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      assigneeId: z.string().nullable().optional(),
      startDate: optionalIsoDateSchema.optional(),
      dueDate: optionalIsoDateSchema.optional(),
      labels: z.array(z.string()).optional(),
      estimateHours: z.number().nonnegative().optional(),
      loggedHours: z.number().nonnegative().optional(),
      subtasks: z.array(z.object({ id: z.string(), title: z.string(), isDone: z.boolean() })).optional(),
    })
    .strict()
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });

  if (
    parsed.data.assigneeId !== undefined &&
    parsed.data.assigneeId !== null &&
    !memoryStore.users.some((u) => u.id === parsed.data.assigneeId && u.organizationId === user.organizationId)
  ) {
    return res.status(400).json({ error: 'invalid_assignee', message: 'Assignee does not exist in this organization.' });
  }
  const nextStartDate = parsed.data.startDate ?? task.startDate;
  const nextDueDate = parsed.data.dueDate ?? task.dueDate;
  if (nextStartDate && nextDueDate && nextDueDate < nextStartDate) {
    return res.status(400).json({ error: 'invalid_date_range', message: 'Due date cannot be earlier than start date.' });
  }

  Object.assign(task, parsed.data);
  task.version++;
  task.updatedAt = new Date().toISOString();
  eventBus.publish(user.organizationId, 'task.updated', 'task', task.id, { task }, { projectId: task.projectId });
  res.json(task);
});

phase2Router.post('/tasks/:id/comments', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const task = memoryStore.tasks.find((t) => t.id === req.params.id && !t.deletedAt);
  if (!task) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'task:comment', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ body: z.string().min(1).max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  const comment = { id: `c-${crypto.randomUUID().slice(0, 6)}`, authorId: user.id, body: parsed.data.body, kind: 'comment' as const, createdAt: new Date().toISOString() };
  task.comments.push(comment);
  task.activity = [{ id: `act-${crypto.randomUUID().slice(0, 6)}`, actorId: user.id, message: 'Added a comment', createdAt: comment.createdAt }, ...(task.activity ?? [])];
  task.updatedAt = comment.createdAt;
  eventBus.publish(user.organizationId, 'task.updated', 'task', task.id, { taskId: task.id, comment }, { projectId: task.projectId });
  res.status(201).json(comment);
});

phase2Router.post('/tasks/:id/subtasks', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const task = memoryStore.tasks.find((t) => t.id === req.params.id && !t.deletedAt);
  if (!task) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'task:edit', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ title: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  const sub = { id: `st-${crypto.randomUUID().slice(0, 6)}`, title: parsed.data.title, isDone: false };
  task.subtasks.push(sub);
  task.updatedAt = new Date().toISOString();
  res.status(201).json(sub);
});

phase2Router.patch('/tasks/:id/subtasks/:subId', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const task = memoryStore.tasks.find((t) => t.id === req.params.id && !t.deletedAt);
  const sub = task?.subtasks.find((s) => s.id === req.params.subId);
  if (!task || !sub) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'task:edit', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ title: z.string().min(1).max(200).optional(), isDone: z.boolean().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });
  Object.assign(sub, parsed.data);
  task.updatedAt = new Date().toISOString();
  res.json(sub);
});

phase2Router.delete('/tasks/:id/subtasks/:subId', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const task = memoryStore.tasks.find((t) => t.id === req.params.id && !t.deletedAt);
  if (!task) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'task:edit', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  task.subtasks = task.subtasks.filter((s) => s.id !== req.params.subId);
  task.updatedAt = new Date().toISOString();
  res.json({ deleted: true });
});

phase2Router.post('/tasks/:id/dependencies', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const task = memoryStore.tasks.find((t) => t.id === req.params.id && !t.deletedAt && t.organizationId === user.organizationId);
  if (!task) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'task:edit', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ blockedByTaskId: z.string() }).safeParse(req.body);
  if (!parsed.success || parsed.data.blockedByTaskId === task.id) return res.status(400).json({ error: 'invalid_dependency' });
  const blocker = memoryStore.tasks.find(
    (t) => t.id === parsed.data.blockedByTaskId && !t.deletedAt && t.organizationId === user.organizationId,
  );
  if (!blocker) return res.status(404).json({ error: 'blocker_not_found' });

  // Enforce access check on BOTH tasks before reading or mutating either one
  const blockerPerm = checkPerm(user, 'task:read', 'task', blocker.id, memoryStore.getScopeChainForTask(blocker.id));
  if (!blockerPerm.allowed || !canViewExternalPrivacy(user, blocker)) {
    return res.status(403).json({
      error: 'forbidden',
      reason: 'You do not have access to the referenced task.',
      rule: blockerPerm.allowed ? 'external_privacy_deny' : blockerPerm.matchedRule,
    });
  }

  if (!task.blockedByIds.includes(blocker.id)) task.blockedByIds.push(blocker.id);
  if (!blocker.blockingIds.includes(task.id)) blocker.blockingIds.push(task.id);
  res.status(201).json({ taskId: task.id, blockedByIds: task.blockedByIds });
});

phase2Router.delete('/tasks/:id/dependencies/:depId', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const task = memoryStore.tasks.find((t) => t.id === req.params.id && !t.deletedAt && t.organizationId === user.organizationId);
  if (!task) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'task:edit', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  const blocker = memoryStore.tasks.find((t) => t.id === req.params.depId && t.organizationId === user.organizationId);
  if (blocker) {
    const blockerPerm = checkPerm(user, 'task:read', 'task', blocker.id, memoryStore.getScopeChainForTask(blocker.id));
    if (!blockerPerm.allowed || !canViewExternalPrivacy(user, blocker)) {
      return res.status(403).json({
        error: 'forbidden',
        reason: 'You do not have access to the referenced task.',
        rule: blockerPerm.allowed ? 'external_privacy_deny' : blockerPerm.matchedRule,
      });
    }
    blocker.blockingIds = blocker.blockingIds.filter((i) => i !== task.id);
  }

  task.blockedByIds = task.blockedByIds.filter((i) => i !== req.params.depId);
  res.json({ deleted: true });
});

phase2Router.post('/tasks/:id/attachments', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const task = memoryStore.tasks.find((t) => t.id === req.params.id && !t.deletedAt);
  if (!task) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'task:edit', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ name: z.string().min(1).max(160), url: z.string().url() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  const att = { id: `att-${crypto.randomUUID().slice(0, 6)}`, name: parsed.data.name, url: parsed.data.url, kind: 'link' as const, avScanStatus: 'clean' as const, uploadedAt: new Date().toISOString() };
  task.attachments.push(att);
  res.status(201).json(att);
});

// ----------------------------------------------------------------------------
// 7. RISKS, DECISIONS & RESOURCES
// ----------------------------------------------------------------------------
phase2Router.post('/risks', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const parsed = z
    .object({
      projectId: z.string(),
      entryType: z.enum(['risk', 'decision']),
      title: z.string().min(2).max(200),
      description: z.string().max(2000).default(''),
      severity: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
      likelihood: z.enum(['high', 'medium', 'low']).default('medium'),
      mitigation: z.string().max(1000).default(''),
      rollsUpToPortfolio: z.boolean().default(false),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });

  const project = memoryStore.projects.find((p) => p.id === parsed.data.projectId);
  if (!project) return res.status(404).json({ error: 'project_not_found' });
  const perm = checkPerm(user, 'risk:manage', 'project', project.id, { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id });
  if (!perm.allowed) return deny(res, perm);

  const entry = {
    id: `rk-${crypto.randomUUID().slice(0, 6)}`,
    organizationId: user.organizationId,
    ...parsed.data,
    status: parsed.data.entryType === 'decision' ? ('decided' as const) : ('open' as const),
    ownerId: user.id,
    createdAt: new Date().toISOString(),
  };
  memoryStore.risks.unshift(entry);
  memoryStore.appendAudit(user.id, user.defaultRole, `${entry.entryType}.created`, 'project', project.id, `Logged ${entry.severity} ${entry.entryType}: ${entry.title}`);
  eventBus.publish(user.organizationId, 'risk.created', 'risk', entry.id, { risk: entry }, { projectId: project.id });
  res.status(201).json(entry);
});

phase2Router.patch('/risks/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const risk = memoryStore.risks.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!risk) return res.status(404).json({ error: 'not_found' });
  const perm = checkPerm(user, 'risk:manage', 'project', risk.projectId, memoryStore.getScopeChainForProject(risk.projectId));
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      status: z.enum(['open', 'mitigating', 'decided', 'closed']).optional(),
      mitigation: z.string().max(1000).optional(),
      severity: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      rollsUpToPortfolio: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });
  Object.assign(risk, parsed.data);
  res.json(risk);
});

phase2Router.post('/resources', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'resource:edit', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      userId: z.string(),
      weeklyCapacityHours: z.number().min(1).max(80),
      allocatedHours: z.number().min(0).max(80),
      skills: z.array(z.string()).default([]),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });
  if (memoryStore.resources.some((r) => r.userId === parsed.data.userId)) {
    return res.status(409).json({ error: 'already_exists' });
  }
  const util = parsed.data.allocatedHours / parsed.data.weeklyCapacityHours;
  const availabilityStatus = util > 1 ? 'overallocated' : util >= 0.85 ? 'near_capacity' : 'available';
  const profile = { ...parsed.data, availabilityStatus: availabilityStatus as 'available' | 'near_capacity' | 'overallocated' };
  memoryStore.resources.push(profile);
  memoryStore.appendAudit(user.id, user.defaultRole, 'resource.added', 'org', user.organizationId, `Added resource profile for ${profile.userId}.`);
  res.status(201).json(profile);
});

phase2Router.patch('/resources/:userId', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'resource:edit', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  const profile = memoryStore.resources.find((r) => r.userId === req.params.userId);
  if (!profile) return res.status(404).json({ error: 'not_found' });

  const parsed = z
    .object({
      weeklyCapacityHours: z.number().min(1).max(80).optional(),
      allocatedHours: z.number().min(0).max(80).optional(),
      skills: z.array(z.string()).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });
  Object.assign(profile, parsed.data);
  const util = profile.weeklyCapacityHours > 0 ? profile.allocatedHours / profile.weeklyCapacityHours : 0;
  profile.availabilityStatus = util > 1 ? 'overallocated' : util >= 0.85 ? 'near_capacity' : 'available';
  memoryStore.appendAudit(user.id, user.defaultRole, 'resource.updated', 'org', user.organizationId, `Updated resource capacity for ${profile.userId}.`);
  res.json(profile);
});

// ----------------------------------------------------------------------------
// 8. USERS, ROLES, BINDINGS, OVERRIDES, GUEST SHARES, WEBHOOKS & SETTINGS
// ----------------------------------------------------------------------------
phase2Router.post('/rbac/roles', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:create_custom_role', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      name: z.string().min(2).max(60),
      description: z.string().max(300).default(''),
      permissions: z.array(z.enum(ALL_ACTIONS as [Action, ...Action[]])),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });

  const key = parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const role = { id: `role-custom-${crypto.randomUUID().slice(0, 6)}`, organizationId: user.organizationId, key, name: parsed.data.name, description: parsed.data.description, isSystem: false, permissions: parsed.data.permissions };
  memoryStore.customRoles.push(role);
  memoryStore.appendAudit(user.id, user.defaultRole, 'role.custom.created', 'org', user.organizationId, `Created custom role "${role.name}".`);
  res.status(201).json(role);
});

phase2Router.post('/rbac/users', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:manage_users', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      fullName: z.string().min(2).max(100),
      email: z.string().email(),
      roleKey: z.string().default('guest'),
      department: z.string().max(60).default('General'),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  if (!memoryStore.getAllRoles().some((r) => r.key === parsed.data.roleKey)) {
    return res.status(400).json({ error: 'invalid_role', message: `Role "${parsed.data.roleKey}" does not exist.` });
  }

  const emailLower = parsed.data.email.toLowerCase();
  if (memoryStore.users.some((u) => u.email.toLowerCase() === emailLower)) {
    return res.status(409).json({ error: 'email_exists' });
  }
  const initials = parsed.data.fullName.split(/\s+/).map((p) => p[0]?.toUpperCase() ?? '').join('').slice(0, 2) || 'NU';
  const newUser: User = {
    id: `user-${crypto.randomUUID().slice(0, 6)}`,
    organizationId: user.organizationId,
    email: emailLower,
    fullName: parsed.data.fullName,
    initials,
    title: parsed.data.roleKey === 'guest' ? 'Guest (Pending Role)' : parsed.data.department,
    department: parsed.data.department,
    isGuest: parsed.data.roleKey === 'guest',
    defaultRole: parsed.data.roleKey,
  };
  memoryStore.users.push(newUser);
  if (parsed.data.roleKey === 'org_admin' || parsed.data.roleKey === 'resource_manager') {
    memoryStore.roleBindings.push({ id: `rb-${crypto.randomUUID().slice(0, 6)}`, organizationId: user.organizationId, userId: newUser.id, roleKey: parsed.data.roleKey, scopeType: 'org', scopeId: user.organizationId, grantedBy: user.id, createdAt: new Date().toISOString() });
  }
  memoryStore.appendAudit(user.id, user.defaultRole, 'user.created', 'org', user.organizationId, `Created user ${emailLower} (${parsed.data.roleKey}).`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'user', newUser.id, { user: newUser });
  res.status(201).json(newUser);
});

phase2Router.post('/rbac/bindings', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:manage_users', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ userId: z.string(), roleKey: z.string(), scopeType: z.enum(['org', 'portfolio', 'project', 'board', 'task']), scopeId: z.string() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  if (!memoryStore.getAllRoles().some((r) => r.key === parsed.data.roleKey)) {
    return res.status(400).json({ error: 'invalid_role', message: `Role "${parsed.data.roleKey}" does not exist.` });
  }
  if (!memoryStore.users.some((u) => u.id === parsed.data.userId && u.organizationId === user.organizationId)) {
    return res.status(400).json({ error: 'invalid_user', message: 'User does not exist in this organization.' });
  }

  // Prevent duplicate identical bindings
  const existing = memoryStore.roleBindings.find(
    (b) =>
      b.userId === parsed.data.userId &&
      b.roleKey === parsed.data.roleKey &&
      b.scopeType === parsed.data.scopeType &&
      b.scopeId === parsed.data.scopeId,
  );
  if (existing) {
    res.status(200).json(existing);
    return;
  }

  // Promote Guest user out of guest isolation when granted a real scoped role binding
  const targetUser = memoryStore.users.find((u) => u.id === parsed.data.userId);
  if (targetUser && parsed.data.roleKey !== 'guest' && targetUser.isGuest) {
    targetUser.isGuest = false;
    if (targetUser.defaultRole === 'guest') targetUser.defaultRole = parsed.data.roleKey;
  }

  const binding = { id: `rb-${crypto.randomUUID().slice(0, 6)}`, organizationId: user.organizationId, ...parsed.data, grantedBy: user.id, createdAt: new Date().toISOString() };
  memoryStore.roleBindings.unshift(binding);
  memoryStore.appendAudit(user.id, user.defaultRole, 'role.binding.created', binding.scopeType, binding.scopeId, `Granted ${binding.roleKey} to ${binding.userId} on ${binding.scopeType}:${binding.scopeId}.`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'role_binding', binding.id, { binding });
  res.status(201).json(binding);
});

phase2Router.delete('/rbac/bindings/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:manage_users', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  memoryStore.roleBindings = memoryStore.roleBindings.filter((b) => b.id !== req.params.id);
  memoryStore.appendAudit(user.id, user.defaultRole, 'role.binding.removed', 'org', user.organizationId, `Removed role binding ${req.params.id}.`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'role_binding', String(req.params.id), { deleted: true });
  res.json({ deleted: true });
});

phase2Router.post('/rbac/overrides', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:create_custom_role', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      userId: z.string(),
      effect: z.enum(['deny', 'allow']),
      action: z.enum(ALL_ACTIONS as [Action, ...Action[]]),
      scopeType: z.enum(['org', 'portfolio', 'project', 'board', 'task']),
      scopeId: z.string(),
      reason: z.string().max(300).default(''),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  const ov = { id: `ov-${crypto.randomUUID().slice(0, 6)}`, organizationId: user.organizationId, ...parsed.data, createdBy: user.id, createdAt: new Date().toISOString() };
  memoryStore.policyOverrides.unshift(ov);
  memoryStore.appendAudit(user.id, user.defaultRole, 'policy.override.created', ov.scopeType, ov.scopeId, `Added explicit ${ov.effect.toUpperCase()} for ${ov.action}.`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'policy_override', ov.id, { ov });
  res.status(201).json(ov);
});

phase2Router.delete('/rbac/overrides/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:create_custom_role', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  memoryStore.policyOverrides = memoryStore.policyOverrides.filter((o) => o.id !== req.params.id);
  memoryStore.appendAudit(user.id, user.defaultRole, 'policy.override.removed', 'org', user.organizationId, `Removed override ${req.params.id}.`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'policy_override', String(req.params.id), { deleted: true });
  res.json({ deleted: true });
});

phase2Router.delete('/rbac/guest-shares/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'guest:share', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  memoryStore.guestShares = memoryStore.guestShares.filter((g) => g.id !== req.params.id);
  memoryStore.appendAudit(user.id, user.defaultRole, 'guest.share.revoked', 'org', user.organizationId, `Revoked guest share ${req.params.id}.`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'guest_share', String(req.params.id), { deleted: true });
  res.json({ deleted: true });
});

phase2Router.patch('/org/settings', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:manage_settings', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      name: z.string().min(2).max(120).optional(),
      ssoEnforced: z.boolean().optional(),
      allowedEmailDomains: z.array(z.string()).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  Object.assign(memoryStore.organization, parsed.data);
  memoryStore.appendAudit(user.id, user.defaultRole, 'org.settings.updated', 'org', user.organizationId, `Updated tenant settings.`);
  res.json(memoryStore.organization);
});

phase2Router.post('/webhooks', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:manage_settings', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      name: z.string().min(2).max(100),
      targetUrl: z.string().url(),
      events: z.array(z.string()).min(1),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });

  const urlCheck = isAllowedWebhookUrl(parsed.data.targetUrl, {
    requireHttps: process.env.NODE_ENV === 'production',
  });
  if (!urlCheck.allowed) {
    return res.status(400).json({ error: 'invalid_webhook_url', message: urlCheck.reason });
  }

  const wh = { id: `wh-${crypto.randomUUID().slice(0, 6)}`, name: parsed.data.name, targetUrl: parsed.data.targetUrl, events: parsed.data.events, isActive: true, createdAt: new Date().toISOString() };
  memoryStore.webhooks.push(wh);
  memoryStore.appendAudit(user.id, user.defaultRole, 'webhook.created', 'org', user.organizationId, `Created webhook "${wh.name}".`);
  res.status(201).json(wh);
});

phase2Router.patch('/webhooks/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:manage_settings', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  const wh = memoryStore.webhooks.find((w) => w.id === req.params.id);
  if (!wh) return res.status(404).json({ error: 'not_found' });

  const parsed = z.object({ name: z.string().min(2).max(100).optional(), isActive: z.boolean().optional(), events: z.array(z.string()).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'validation_error' });
  Object.assign(wh, parsed.data);
  res.json(wh);
});

phase2Router.delete('/webhooks/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'org:manage_settings', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  memoryStore.webhooks = memoryStore.webhooks.filter((w) => w.id !== req.params.id);
  memoryStore.appendAudit(user.id, user.defaultRole, 'webhook.deleted', 'org', user.organizationId, `Deleted webhook ${req.params.id}.`);
  res.json({ deleted: true });
});
