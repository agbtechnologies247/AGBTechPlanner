import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { eventBus } from '../events/eventBus.js';
import { compareRanks, initialRank, rankBetween } from '../lexorank.js';
import { isSuperAdminEmail } from '../config.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { idempotencyGuard } from '../middleware/idempotency.js';
import { ALL_ACTIONS, ROLE_POLICY_JSON_SCHEMA } from '../rbac/permissions.js';
import { evaluatePermission, type ScopeChain } from '../rbac/policyEngine.js';
import { memoryStore } from '../store/memoryStore.js';
import type { Action, ScopeType, User } from '../types.js';
import { canViewExternalPrivacy } from '../integrations/access.js';
import { analyticsRouter } from '../analytics/analyticsRoutes.js';
import { isoDateSchema, validateTaskTransition } from '../workflow/taskWorkflow.js';
import { githubRouter } from './githubRoutes.js';
import { phase2Router } from './phase2Routes.js';

export const apiRouter = Router();

// Public minimal health check for load balancers / CI/CD
apiRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'agbtech-planner-api',
    timestamp: new Date().toISOString(),
  });
});

// Everything below requires verified authentication + idempotency support
apiRouter.use(requireAuth);
apiRouter.use(idempotencyGuard);

// RBAC Policy JSON Schema (Org Admin only)
apiRouter.get('/rbac/schema', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const canRead =
    checkPerm(user, 'org:manage_users', 'org', user.organizationId, { orgId: user.organizationId }).allowed ||
    checkPerm(user, 'org:create_custom_role', 'org', user.organizationId, { orgId: user.organizationId }).allowed ||
    checkPerm(user, 'org:manage_settings', 'org', user.organizationId, { orgId: user.organizationId }).allowed;
  if (!canRead) {
    return deny(res, {
      reason: 'RBAC policy schema is restricted to Org Admin.',
      matchedRule: 'default_deny',
    });
  }
  res.json(ROLE_POLICY_JSON_SCHEMA);
});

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
  res.status(403).json({
    error: 'forbidden',
    reason: decision.reason,
    rule: decision.matchedRule,
  });
}

// ----------------------------------------------------------------------------
// REAL-TIME SSE STREAM (authorized & scoped per user/project)
// ----------------------------------------------------------------------------
apiRouter.get('/events/stream', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const orgId = user.organizationId;

  const canReadOrgEvents =
    checkPerm(user, 'audit:read', 'org', orgId, { orgId }).allowed ||
    checkPerm(user, 'org:manage_settings', 'org', orgId, { orgId }).allowed;

  const allowedProjectIds = new Set(
    memoryStore.projects
      .filter((p) => checkPerm(user, 'project:read', 'project', p.id, { orgId, portfolioId: p.portfolioId, projectId: p.id }).allowed)
      .map((p) => p.id),
  );

  if (!canReadOrgEvents && allowedProjectIds.size === 0) {
    return deny(res, {
      reason: 'No readable projects or org scope assigned for live event stream.',
      matchedRule: 'default_deny',
    });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const clientId = crypto.randomUUID();
  eventBus.registerClient(clientId, orgId, user.id, res, {
    canReadOrgEvents,
    allowedProjectIds,
  });

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    eventBus.unregisterClient(clientId);
  });
});

// ----------------------------------------------------------------------------
// BOOTSTRAP SNAPSHOT (Strictly RBAC-filtered by nested scope)
// ----------------------------------------------------------------------------
apiRouter.get('/workspace', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const orgId = user.organizationId;

  const canReadDirectory = checkPerm(user, 'org:read_directory', 'org', orgId, { orgId }).allowed;
  const canReadAudit = checkPerm(user, 'audit:read', 'org', orgId, { orgId }).allowed;
  const canReadResources = checkPerm(user, 'resource:read', 'org', orgId, { orgId }).allowed;

  const visibleProjects = memoryStore.projects.filter((p) => {
    const chain = { orgId, portfolioId: p.portfolioId, projectId: p.id };
    return checkPerm(user, 'project:read', 'project', p.id, chain).allowed;
  });
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.id));

  const visiblePortfolios = memoryStore.portfolios.filter((pf) => {
    const direct = checkPerm(user, 'portfolio:read', 'portfolio', pf.id, { orgId, portfolioId: pf.id }).allowed;
    return direct || visibleProjects.some((p) => p.portfolioId === pf.id);
  });

  const visibleBoards = memoryStore.boards.filter(
    (b) => b.projectId && visibleProjectIds.has(b.projectId),
  );

  const visibleTasks = memoryStore.tasks
    .filter((t) => {
      if (t.deletedAt) return false;
      if (!canViewExternalPrivacy(user, t)) return false;
      if (user.isGuest) {
        return checkPerm(user, 'task:read', 'task', t.id, memoryStore.getScopeChainForTask(t.id)).allowed;
      }
      return visibleProjectIds.has(t.projectId);
    })
    .sort((a, b) => compareRanks(a.positionRank, b.positionRank));

  const visibleRisks = memoryStore.risks.filter((r) => visibleProjectIds.has(r.projectId));

  const canManageSettings = checkPerm(user, 'org:manage_settings', 'org', orgId, { orgId }).allowed;
  const canManageBilling = checkPerm(user, 'org:manage_billing', 'org', orgId, { orgId }).allowed;
  const canManageUsers = checkPerm(user, 'org:manage_users', 'org', orgId, { orgId }).allowed;
  const canShareGuest = checkPerm(user, 'guest:share', 'org', orgId, { orgId }).allowed;

  res.json({
    organization: memoryStore.organization,
    currentUser: { ...user, isSuperAdmin: isSuperAdminEmail(user.email) },
    // Guests NEVER receive the full org directory
    users: (canReadDirectory ? memoryStore.users : [user]).map((u) => ({
      ...u,
      isSuperAdmin: isSuperAdminEmail(u.email),
    })),
    portfolios: visiblePortfolios,
    projects: visibleProjects,
    milestones: memoryStore.milestones.filter((m) => visibleProjectIds.has(m.projectId)),
    boards: visibleBoards,
    tasks: visibleTasks,
    risks: visibleRisks,
    resources: canReadResources ? memoryStore.resources : [],
    roles: canManageUsers || canManageSettings ? memoryStore.getAllRoles() : [],
    roleBindings: canManageUsers ? memoryStore.roleBindings : memoryStore.roleBindings.filter((b) => b.userId === user.id),
    policyOverrides: canManageUsers ? memoryStore.policyOverrides : memoryStore.policyOverrides.filter((o) => o.userId === user.id),
    guestShares: canShareGuest ? memoryStore.guestShares : memoryStore.guestShares.filter((g) => g.guestUserId === user.id),
    auditLogs: canReadAudit ? memoryStore.auditLogs : [],
    subscription: canManageBilling ? memoryStore.subscription : null,
    webhooks: canManageSettings ? memoryStore.webhooks : [],
    actions: canManageUsers || canManageSettings ? ALL_ACTIONS : [],
    outboxEvents: canReadAudit ? eventBus.outbox.slice(0, 50) : [],
  });
});

// ----------------------------------------------------------------------------
// PROJECTS CRUD + COMMITMENT GATE APPROVAL (SoD Enforced)
// ----------------------------------------------------------------------------
const createProjectSchema = z.object({
  portfolioId: z.string(),
  code: z.string().min(2).max(8),
  name: z.string().min(2).max(120),
  description: z.string().default(''),
  ownerId: z.string(),
  priority: z.enum(['critical', 'high', 'medium', 'low']).default('medium'),
  startDate: isoDateSchema,
  targetDate: isoDateSchema,
  budgetInr: z.number().nonnegative(),
  tags: z.array(z.string()).default([]),
});

apiRouter.post('/projects', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const parsed = createProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const decision = checkPerm(user, 'portfolio:create_project', 'portfolio', data.portfolioId, {
    orgId: user.organizationId,
    portfolioId: data.portfolioId,
  });
  if (!decision.allowed) return deny(res, decision);

  const normalizedCode = data.code.trim().toUpperCase();
  if (
    memoryStore.projects.some(
      (p) => !p.deletedAt && p.organizationId === user.organizationId && p.code.toUpperCase() === normalizedCode,
    )
  ) {
    res.status(409).json({ error: 'duplicate_project_code', message: `Project code "${normalizedCode}" already exists.` });
    return;
  }
  if (!memoryStore.users.some((u) => u.id === data.ownerId && u.organizationId === user.organizationId)) {
    res.status(400).json({ error: 'invalid_owner', message: 'Project owner does not exist in this organization.' });
    return;
  }
  if (data.targetDate < data.startDate) {
    res.status(400).json({ error: 'invalid_date_range', message: 'Target date cannot be earlier than start date.' });
    return;
  }

  const projectId = `proj-${crypto.randomUUID().slice(0, 6)}`;
  const boardId = `board-${projectId}`;
  const project = {
    id: projectId,
    organizationId: user.organizationId,
    portfolioId: data.portfolioId,
    code: normalizedCode,
    name: data.name,
    description: data.description,
    ownerId: data.ownerId,
    status: 'on_track' as const,
    health: 'green' as const,
    priority: data.priority,
    portfolioStage: 'intake' as const,
    portfolioRank: initialRank(memoryStore.projects.length),
    startDate: data.startDate,
    targetDate: data.targetDate,
    budgetInr: data.budgetInr,
    actualSpendInr: 0,
    tags: data.tags,
    isArchived: false,
    createdBy: user.id,
    gateApprovedBy: null,
    gateApprovedAt: null,
    version: 1,
  };
  memoryStore.projects.push(project);

  // Auto-create project Kanban board
  memoryStore.boards.push({
    id: boardId,
    organizationId: user.organizationId,
    portfolioId: data.portfolioId,
    projectId,
    tier: 'project',
    name: `${data.name} Board`,
    columns: [
      { id: `${boardId}-backlog`, boardId, key: 'backlog', name: 'Backlog', position: 0, wipLimit: null, isReviewGate: false, isDoneColumn: false, policyNote: 'Intake items.', color: 'slate' },
      { id: `${boardId}-todo`, boardId, key: 'todo', name: 'To Do', position: 1, wipLimit: 8, isReviewGate: false, isDoneColumn: false, policyNote: 'Ready for pull.', color: 'sky' },
      { id: `${boardId}-in_progress`, boardId, key: 'in_progress', name: 'In Progress', position: 2, wipLimit: 4, isReviewGate: false, isDoneColumn: false, policyNote: 'Active work.', color: 'indigo' },
      { id: `${boardId}-in_review`, boardId, key: 'in_review', name: 'In Review', position: 3, wipLimit: 3, isReviewGate: true, isDoneColumn: false, policyNote: 'SoD review required.', color: 'amber' },
      { id: `${boardId}-blocked`, boardId, key: 'blocked', name: 'Blocked', position: 4, wipLimit: 2, isReviewGate: false, isDoneColumn: false, policyNote: 'Escalation required.', color: 'rose' },
      { id: `${boardId}-done`, boardId, key: 'done', name: 'Done', position: 5, wipLimit: null, isReviewGate: false, isDoneColumn: true, policyNote: 'Completed.', color: 'emerald' },
    ],
  });

  memoryStore.appendAudit(user.id, user.defaultRole, 'project.created', 'project', projectId, `Created project ${project.code} — ${project.name}`);
  eventBus.publish(user.organizationId, 'project.created', 'project', projectId, { project });
  res.status(201).json(project);
});

apiRouter.post('/projects/:id/approve-gate', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const projectId = String(req.params.id);
  const project = memoryStore.projects.find((p) => p.id === projectId);
  if (!project) {
    res.status(404).json({ error: 'not_found' });
    return;
  }

  const decision = checkPerm(
    user,
    'portfolio:approve_gate',
    'portfolio',
    project.portfolioId,
    { orgId: user.organizationId, portfolioId: project.portfolioId, projectId },
    { resourceAuthorId: project.createdBy, resourceAssigneeId: project.ownerId },
  );
  if (!decision.allowed) return deny(res, decision);

  project.portfolioStage = 'active_delivery';
  project.gateApprovedBy = user.id;
  project.gateApprovedAt = new Date().toISOString();
  project.version++;

  memoryStore.appendAudit(
    user.id,
    user.defaultRole,
    'project.gate_approved',
    'project',
    project.id,
    `Approved commitment gate for ${project.code} (${project.name}).`,
  );
  eventBus.publish(user.organizationId, 'project.gate_approved', 'project', project.id, { project });
  res.json(project);
});

// ----------------------------------------------------------------------------
// TASKS + LEXORANK DRAG-AND-DROP MOVE + REVIEW APPROVAL
// ----------------------------------------------------------------------------
apiRouter.get('/tasks', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const limit = Math.min(Number(req.query.limit ?? 50), 100);
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const priority = typeof req.query.priority === 'string' ? req.query.priority : 'all';
  const assigneeId = typeof req.query.assigneeId === 'string' ? req.query.assigneeId : 'all';
  const label = typeof req.query.label === 'string' ? req.query.label : 'all';

  const allRoles = memoryStore.getAllRoles();
  const projectsById = new Map(memoryStore.projects.map((p) => [p.id, p]));
  let items = memoryStore.tasks.filter((t) => {
    if (t.deletedAt) return false;
    if (projectId && t.projectId !== projectId) return false;
    if (priority !== 'all' && t.priority !== priority) return false;
    if (assigneeId !== 'all' && t.assigneeId !== assigneeId) return false;
    if (label !== 'all' && !t.labels.includes(label)) return false;
    if (q && !`${t.taskKey} ${t.title} ${t.description} ${t.labels.join(' ')}`.toLowerCase().includes(q)) return false;
    if (!canViewExternalPrivacy(user, t)) return false;
    const proj = projectsById.get(t.projectId);
    return evaluatePermission({
      userId: user.id,
      isGuest: user.isGuest,
      action: 'task:read',
      targetScope: 'task',
      targetId: t.id,
      scopeChain: {
        orgId: t.organizationId,
        portfolioId: proj?.portfolioId,
        projectId: t.projectId,
        boardId: t.boardId,
        taskId: t.id,
      },
      roleBindings: memoryStore.roleBindings,
      policyOverrides: memoryStore.policyOverrides,
      guestShares: memoryStore.guestShares,
      customRoles: allRoles,
    }).allowed;
  });

  items = items.sort((a, b) => compareRanks(a.positionRank, b.positionRank));

  let startIdx = 0;
  if (cursor) {
    const idx = items.findIndex((i) => i.id === cursor);
    if (idx >= 0) startIdx = idx + 1;
  }

  const page = items.slice(startIdx, startIdx + limit);
  const nextCursor = startIdx + limit < items.length ? page[page.length - 1]?.id ?? null : null;

  res.json({ data: page, nextCursor, total: items.length });
});

const moveTaskSchema = z.object({
  targetColumnId: z.string(),
  prevRank: z.string().nullable().optional(),
  nextRank: z.string().nullable().optional(),
  expectedVersion: z.number().int().optional(),
});

apiRouter.post('/tasks/:id/move', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const taskId = String(req.params.id);
  const task = memoryStore.tasks.find((t) => t.id === taskId && !t.deletedAt);
  if (!task) {
    res.status(404).json({ error: 'not_found' });
    return;
  }

  const parsed = moveTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    return;
  }

  const decision = checkPerm(user, 'task:move', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!decision.allowed) return deny(res, decision);

  // Optimistic concurrency conflict check for concurrent drag-and-drop
  if (parsed.data.expectedVersion !== undefined && parsed.data.expectedVersion !== task.version) {
    res.status(409).json({
      error: 'version_conflict',
      message: 'This card was updated by another teammate. Refreshed state attached.',
      currentTask: task,
    });
    return;
  }

  const board = memoryStore.boards.find((b) => b.id === task.boardId);
  const check = validateTaskTransition({
    board,
    targetColumnId: parsed.data.targetColumnId,
    currentReviewStatus: task.reviewStatus,
  });
  if (!check.ok) {
    res.status(check.status).json({ error: check.error, message: check.message });
    return;
  }

  const targetCol = check.targetColumn;
  const beforeColId = task.columnId;
  task.columnId = targetCol.id;
  task.positionRank = rankBetween(parsed.data.prevRank, parsed.data.nextRank);
  task.updatedAt = new Date().toISOString();
  task.version++;
  task.reviewStatus = check.nextReviewStatus;

  // Check WIP limit and emit domain event if exceeded
  const colCount = memoryStore.tasks.filter((t) => !t.deletedAt && t.columnId === targetCol.id).length;
  const wipExceeded = targetCol.wipLimit !== null && colCount > targetCol.wipLimit;

  eventBus.publish(user.organizationId, 'card.moved', 'task', task.id, {
    taskId: task.id,
    taskKey: task.taskKey,
    fromColumnId: beforeColId,
    toColumnId: targetCol.id,
    positionRank: task.positionRank,
    version: task.version,
  }, { projectId: task.projectId });

  if (wipExceeded) {
    eventBus.publish(user.organizationId, 'wip.exceeded', 'board_column', targetCol.id, {
      boardId: board!.id,
      columnName: targetCol.name,
      currentCount: colCount,
      wipLimit: targetCol.wipLimit,
    }, { projectId: task.projectId });
  }

  res.json({ task, wipExceeded, columnCount: colCount });
});

apiRouter.post('/tasks/:id/review', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const taskId = String(req.params.id);
  const task = memoryStore.tasks.find((t) => t.id === taskId);
  if (!task) {
    res.status(404).json({ error: 'not_found' });
    return;
  }

  const schema = z.object({
    decision: z.enum(['approve', 'reject']),
    note: z.string().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error' });
    return;
  }

  const perm = checkPerm(
    user,
    'task:approve_review',
    'task',
    task.id,
    memoryStore.getScopeChainForTask(task.id),
    { resourceAuthorId: task.reporterId, resourceAssigneeId: task.assigneeId },
  );
  if (!perm.allowed) return deny(res, perm);

  task.reviewStatus = parsed.data.decision === 'approve' ? 'approved' : 'rejected';
  task.reviewedBy = user.id;
  task.reviewedAt = new Date().toISOString();
  task.version++;
  task.comments.push({
    id: `c-${crypto.randomUUID().slice(0, 6)}`,
    authorId: user.id,
    body: parsed.data.note || (parsed.data.decision === 'approve' ? 'Approved in review.' : 'Rejected — changes requested.'),
    kind: parsed.data.decision === 'approve' ? 'approval' : 'rejection',
    createdAt: new Date().toISOString(),
  });

  memoryStore.appendAudit(
    user.id,
    user.defaultRole,
    `task.review.${parsed.data.decision}d`,
    'task',
    task.id,
    `${parsed.data.decision === 'approve' ? 'Approved' : 'Rejected'} ${task.taskKey}.`,
  );
  eventBus.publish(user.organizationId, 'task.reviewed', 'task', task.id, { taskId: task.id, decision: parsed.data.decision });
  res.json(task);
});

apiRouter.delete('/tasks/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const taskId = String(req.params.id);
  const idx = memoryStore.tasks.findIndex((t) => t.id === taskId);
  if (idx === -1) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  const task = memoryStore.tasks[idx];
  const perm = checkPerm(user, 'task:delete', 'task', task.id, memoryStore.getScopeChainForTask(task.id));
  if (!perm.allowed) return deny(res, perm);

  memoryStore.tasks.splice(idx, 1);
  // Clean up dependency back-references so deletes never leave orphan IDs
  for (const other of memoryStore.tasks) {
    if (other.blockedByIds.includes(task.id)) {
      other.blockedByIds = other.blockedByIds.filter((id) => id !== task.id);
    }
    if (other.blockingIds.includes(task.id)) {
      other.blockingIds = other.blockingIds.filter((id) => id !== task.id);
    }
  }
  memoryStore.appendAudit(user.id, user.defaultRole, 'task.deleted', 'task', task.id, `Deleted task ${task.taskKey}: ${task.title}`);
  res.json({ deleted: true, id: task.id });
});

// ----------------------------------------------------------------------------
// RBAC ADMIN: Roles, Explicit Deny Overrides, Guest Shares, Immutable Audit
// ----------------------------------------------------------------------------
apiRouter.get('/audit-logs', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const perm = checkPerm(user, 'audit:read', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  res.json({ data: memoryStore.auditLogs });
});

apiRouter.get('/rbac/matrix', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const orgId = user.organizationId;
  const canRead =
    checkPerm(user, 'org:manage_users', 'org', orgId, { orgId }).allowed ||
    checkPerm(user, 'org:create_custom_role', 'org', orgId, { orgId }).allowed ||
    checkPerm(user, 'org:manage_settings', 'org', orgId, { orgId }).allowed;
  if (!canRead) {
    return deny(res, {
      reason: 'RBAC permission matrix is restricted to Org Admin.',
      matchedRule: 'default_deny',
    });
  }
  res.json({
    actions: ALL_ACTIONS,
    roles: memoryStore.getAllRoles(),
  });
});

// Delete Project (cascades board, tasks, milestones, risks)
apiRouter.delete('/projects/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const projectId = String(req.params.id);
  const idx = memoryStore.projects.findIndex((p) => p.id === projectId);
  if (idx === -1) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  const project = memoryStore.projects[idx];
  const perm = checkPerm(user, 'project:delete', 'project', project.id, {
    orgId: project.organizationId,
    portfolioId: project.portfolioId,
    projectId: project.id,
  });
  if (!perm.allowed) return deny(res, perm);

  memoryStore.projects.splice(idx, 1);
  memoryStore.boards = memoryStore.boards.filter((b) => b.projectId !== projectId);
  const removedTaskIds = new Set(memoryStore.tasks.filter((t) => t.projectId === projectId).map((t) => t.id));
  memoryStore.tasks = memoryStore.tasks.filter((t) => t.projectId !== projectId);
  for (const t of memoryStore.tasks) {
    if (t.blockedByIds.some((id) => removedTaskIds.has(id))) {
      t.blockedByIds = t.blockedByIds.filter((id) => !removedTaskIds.has(id));
    }
    if (t.blockingIds.some((id) => removedTaskIds.has(id))) {
      t.blockingIds = t.blockingIds.filter((id) => !removedTaskIds.has(id));
    }
  }
  memoryStore.milestones = memoryStore.milestones.filter((m) => m.projectId !== projectId);
  memoryStore.risks = memoryStore.risks.filter((r) => r.projectId !== projectId);
  memoryStore.roleBindings = memoryStore.roleBindings.filter((rb) => !(rb.scopeType === 'project' && rb.scopeId === projectId));
  memoryStore.guestShares = memoryStore.guestShares.filter((g) => !(g.scopeType === 'project' && g.scopeId === projectId) && !(g.scopeType === 'task' && removedTaskIds.has(g.scopeId)));
  memoryStore.appendAudit(user.id, user.defaultRole, 'project.deleted', 'project', projectId, `Deleted project ${project.code} (${project.name}) and child items.`);
  res.json({ deleted: true, id: projectId });
});

// Delete Portfolio (cascades child projects, boards, tasks)
apiRouter.delete('/portfolios/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const portfolioId = String(req.params.id);
  const idx = memoryStore.portfolios.findIndex((pf) => pf.id === portfolioId);
  if (idx === -1) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  const perm = checkPerm(user, 'org:manage_settings', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const pf = memoryStore.portfolios[idx];
  const childProjectIds = new Set(memoryStore.projects.filter((p) => p.portfolioId === portfolioId).map((p) => p.id));
  memoryStore.portfolios.splice(idx, 1);
  memoryStore.projects = memoryStore.projects.filter((p) => p.portfolioId !== portfolioId);
  memoryStore.boards = memoryStore.boards.filter((b) => !b.projectId || !childProjectIds.has(b.projectId));
  memoryStore.tasks = memoryStore.tasks.filter((t) => !childProjectIds.has(t.projectId));
  memoryStore.milestones = memoryStore.milestones.filter((m) => !childProjectIds.has(m.projectId));
  memoryStore.risks = memoryStore.risks.filter((r) => !childProjectIds.has(r.projectId));
  memoryStore.appendAudit(user.id, user.defaultRole, 'portfolio.deleted', 'portfolio', portfolioId, `Deleted portfolio ${pf.code} (${pf.name}).`);
  res.json({ deleted: true, id: portfolioId });
});

// Delete Resource profile
apiRouter.delete('/resources/:userId', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const targetUserId = String(req.params.userId);
  const perm = checkPerm(user, 'resource:edit', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  const idx = memoryStore.resources.findIndex((r) => r.userId === targetUserId);
  if (idx === -1) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  memoryStore.resources.splice(idx, 1);
  memoryStore.appendAudit(user.id, user.defaultRole, 'resource.deleted', 'org', user.organizationId, `Removed resource capacity profile for ${targetUserId}.`);
  res.json({ deleted: true, userId: targetUserId });
});

// Delete Risk / Decision
apiRouter.delete('/risks/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const riskId = String(req.params.id);
  const idx = memoryStore.risks.findIndex((r) => r.id === riskId);
  if (idx === -1) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  const risk = memoryStore.risks[idx];
  const perm = checkPerm(user, 'risk:manage', 'project', risk.projectId, memoryStore.getScopeChainForProject(risk.projectId));
  if (!perm.allowed) return deny(res, perm);
  memoryStore.risks.splice(idx, 1);
  memoryStore.appendAudit(user.id, user.defaultRole, 'risk.deleted', 'project', risk.projectId, `Deleted ${risk.entryType}: ${risk.title}`);
  res.json({ deleted: true, id: riskId });
});

// Update Role Permissions directly from Permission Matrix
apiRouter.patch('/rbac/roles/:key/permissions', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const roleKey = String(req.params.key);
  const perm = checkPerm(user, 'org:create_custom_role', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({ permissions: z.array(z.enum(ALL_ACTIONS as [Action, ...Action[]])) })
    .strict()
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    return;
  }
  const safePerms =
    roleKey === 'org_admin'
      ? Array.from(new Set([...parsed.data.permissions, 'org:manage_users', 'org:create_custom_role', 'org:manage_settings']))
      : parsed.data.permissions;

  const updated = memoryStore.setRolePermissions(roleKey, safePerms);
  if (!updated) {
    res.status(404).json({ error: 'role_not_found' });
    return;
  }
  memoryStore.appendAudit(user.id, user.defaultRole, 'role.permissions.updated', 'org', user.organizationId, `Updated permissions for role '${roleKey}' (${safePerms.length} actions).`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'role', roleKey, { role: updated });
  res.json(updated);
});

// Promote / assign primary role to any user (e.g. Guest -> Member / PM / Org Admin)
// Least-privilege rule: ONLY `org_admin` and `resource_manager` receive an org-wide binding.
// `portfolio_manager`, `project_manager`, `member`, `reviewer`, `viewer`, and `guest`
// ONLY see explicitly assigned portfolios and projects (no hidden org-wide read grant).
apiRouter.post('/rbac/users/:id/role', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const targetUserId = String(req.params.id);
  const perm = checkPerm(user, 'org:manage_users', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ roleKey: z.string() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error' });
    return;
  }
  if (!memoryStore.getAllRoles().some((r) => r.key === parsed.data.roleKey)) {
    res.status(400).json({ error: 'invalid_role', message: `Role "${parsed.data.roleKey}" does not exist.` });
    return;
  }
  const target = memoryStore.users.find((u) => u.id === targetUserId);
  if (!target) {
    res.status(404).json({ error: 'user_not_found' });
    return;
  }
  if (isSuperAdminEmail(target.email) && parsed.data.roleKey !== 'org_admin') {
    res.status(400).json({ error: 'super_admin_protected', message: 'Super Admin must keep the Org Admin role.' });
    return;
  }
  const prevRole = target.defaultRole;
  target.defaultRole = parsed.data.roleKey;
  target.isGuest = parsed.data.roleKey === 'guest';

  // Clear stale org-level bindings; preserve explicit portfolio/project bindings!
  memoryStore.roleBindings = memoryStore.roleBindings.filter(
    (rb) => !(rb.userId === targetUserId && rb.scopeType === 'org' && rb.scopeId === user.organizationId),
  );
  if (parsed.data.roleKey === 'org_admin' || parsed.data.roleKey === 'resource_manager') {
    memoryStore.roleBindings.push({
      id: `rb-${crypto.randomUUID().slice(0, 6)}`,
      organizationId: user.organizationId,
      userId: targetUserId,
      roleKey: parsed.data.roleKey,
      scopeType: 'org',
      scopeId: user.organizationId,
      grantedBy: user.id,
      createdAt: new Date().toISOString(),
    });
  }
  memoryStore.appendAudit(
    user.id,
    user.defaultRole,
    'user.role.updated',
    'org',
    user.organizationId,
    `Changed role for ${target.email}: '${prevRole}' -> '${parsed.data.roleKey}'.`,
  );
  eventBus.publish(user.organizationId, 'rbac.changed', 'user', targetUserId, { user: target });
  res.json(target);
});

// Delete User (protects super admin)
apiRouter.delete('/rbac/users/:id', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const targetUserId = String(req.params.id);
  const perm = checkPerm(user, 'org:manage_users', 'org', user.organizationId, { orgId: user.organizationId });
  if (!perm.allowed) return deny(res, perm);
  const idx = memoryStore.users.findIndex((u) => u.id === targetUserId);
  if (idx === -1) {
    res.status(404).json({ error: 'user_not_found' });
    return;
  }
  const target = memoryStore.users[idx];
  if (isSuperAdminEmail(target.email)) {
    res.status(400).json({ error: 'cannot_delete_super_admin', message: 'Super Admin cannot be deleted.' });
    return;
  }
  memoryStore.users.splice(idx, 1);
  memoryStore.roleBindings = memoryStore.roleBindings.filter((rb) => rb.userId !== targetUserId);
  memoryStore.policyOverrides = memoryStore.policyOverrides.filter((o) => o.userId !== targetUserId);
  memoryStore.guestShares = memoryStore.guestShares.filter((g) => g.guestUserId !== targetUserId);
  memoryStore.resources = memoryStore.resources.filter((r) => r.userId !== targetUserId);
  memoryStore.appendAudit(user.id, user.defaultRole, 'user.deleted', 'org', user.organizationId, `Removed user ${target.email}.`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'user', targetUserId, { deleted: true });
  res.json({ deleted: true, id: targetUserId });
});

apiRouter.post('/rbac/guest-shares', (req: AuthenticatedRequest, res) => {
  const user = req.auth!.user;
  const schema = z.object({
    guestUserId: z.string(),
    scopeType: z.enum(['project', 'task']),
    scopeId: z.string(),
    canComment: z.boolean().default(true),
    canEdit: z.boolean().default(false),
    expiresAt: z.string().nullable().default(null),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    return;
  }

  if (!memoryStore.users.some((u) => u.id === parsed.data.guestUserId && u.organizationId === user.organizationId)) {
    res.status(400).json({ error: 'invalid_user', message: 'Guest user does not exist in this organization.' });
    return;
  }
  const targetExists =
    parsed.data.scopeType === 'project'
      ? memoryStore.projects.some((p) => p.id === parsed.data.scopeId && !p.deletedAt && p.organizationId === user.organizationId)
      : memoryStore.tasks.some((t) => t.id === parsed.data.scopeId && !t.deletedAt && t.organizationId === user.organizationId);
  if (!targetExists) {
    res.status(404).json({ error: 'not_found', message: `${parsed.data.scopeType} not found.` });
    return;
  }

  const chain =
    parsed.data.scopeType === 'project'
      ? memoryStore.getScopeChainForProject(parsed.data.scopeId)
      : memoryStore.getScopeChainForTask(parsed.data.scopeId);

  const perm = checkPerm(user, 'guest:share', parsed.data.scopeType, parsed.data.scopeId, chain);
  if (!perm.allowed) return deny(res, perm);

  const share = {
    id: `gs-${crypto.randomUUID().slice(0, 6)}`,
    organizationId: user.organizationId,
    ...parsed.data,
    sharedBy: user.id,
    createdAt: new Date().toISOString(),
  };
  memoryStore.guestShares.push(share);
  memoryStore.appendAudit(user.id, user.defaultRole, 'guest.share.created', parsed.data.scopeType, parsed.data.scopeId, `Shared ${parsed.data.scopeType} ${parsed.data.scopeId} with guest ${parsed.data.guestUserId}.`);
  eventBus.publish(user.organizationId, 'rbac.changed', 'guest_share', share.id, { share });
  res.status(201).json(share);
});

// Mount GitHub Projects (v2) integration routes (authenticated + org:manage_settings)
apiRouter.use('/integrations', githubRouter);

// Mount Phase 10 analytics, reports & capacity forecasting routes (RBAC-filtered)
apiRouter.use('/analytics', analyticsRouter);

// Mount extended Phase 2 CRUD, summary rollups, export & settings routes
apiRouter.use(phase2Router);
