import crypto from 'node:crypto';
import type {
  AuditLogEntry,
  Board,
  GuestShare,
  Milestone,
  Organization,
  PolicyOverride,
  Portfolio,
  Project,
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
  IntegrationConfig,
  ExternalLink,
  SyncCursor,
} from '../types.js';
import {
  SEED_AUDIT_LOGS,
  SEED_BOARDS,
  SEED_GUEST_SHARES,
  SEED_MILESTONES,
  SEED_ORG,
  SEED_POLICY_OVERRIDES,
  SEED_PORTFOLIOS,
  SEED_PROJECTS,
  SEED_RESOURCES,
  SEED_RISKS,
  SEED_ROLE_BINDINGS,
  SEED_SUBSCRIPTION,
  SEED_TASKS,
  SEED_USERS,
  SEED_WEBHOOKS,
} from './seedData.js';
import { SYSTEM_ROLES } from '../rbac/permissions.js';

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

class MemoryStore {
  public organization: Organization = clone(SEED_ORG);
  public users: User[] = clone(SEED_USERS);
  public portfolios: Portfolio[] = clone(SEED_PORTFOLIOS);
  public projects: Project[] = clone(SEED_PROJECTS);
  public milestones: Milestone[] = clone(SEED_MILESTONES);
  public boards: Board[] = clone(SEED_BOARDS);
  public tasks: Task[] = clone(SEED_TASKS);
  public customRoles: RoleDefinition[] = [];
  public rolePermissionOverrides = new Map<string, string[]>();
  public roleBindings: RoleBinding[] = clone(SEED_ROLE_BINDINGS);
  public policyOverrides: PolicyOverride[] = clone(SEED_POLICY_OVERRIDES);
  public guestShares: GuestShare[] = clone(SEED_GUEST_SHARES);
  public risks: RiskDecision[] = clone(SEED_RISKS);
  public resources: ResourceProfile[] = clone(SEED_RESOURCES);
  public subscription: Subscription = clone(SEED_SUBSCRIPTION);
  public webhooks: WebhookConfig[] = clone(SEED_WEBHOOKS);
  public auditLogs: AuditLogEntry[] = clone(SEED_AUDIT_LOGS);
  public integrations: IntegrationConfig[] = [];
  public externalLinks: ExternalLink[] = [];
  public syncCursors: SyncCursor[] = [];
  public webhookDeliveries = new Set<string>();

  getAllRoles(): RoleDefinition[] {
    return [...SYSTEM_ROLES, ...this.customRoles].map((r) => {
      const overridden = this.rolePermissionOverrides.get(r.key);
      return overridden ? { ...r, permissions: [...overridden] as RoleDefinition['permissions'] } : r;
    });
  }

  setRolePermissions(roleKey: string, permissions: string[]): RoleDefinition | null {
    const all = this.getAllRoles();
    const role = all.find((r) => r.key === roleKey);
    if (!role) return null;
    this.rolePermissionOverrides.set(roleKey, permissions);
    const custom = this.customRoles.find((r) => r.key === roleKey);
    if (custom) custom.permissions = [...permissions] as RoleDefinition['permissions'];
    return { ...role, permissions: [...permissions] as RoleDefinition['permissions'] };
  }

  getScopeChainForProject(projectId: string) {
    const project = this.projects.find((p) => p.id === projectId);
    return {
      orgId: project?.organizationId ?? this.organization.id,
      portfolioId: project?.portfolioId,
      projectId,
    };
  }

  getScopeChainForTask(taskId: string) {
    const task = this.tasks.find((t) => t.id === taskId);
    const project = task ? this.projects.find((p) => p.id === task.projectId) : undefined;
    return {
      orgId: task?.organizationId ?? this.organization.id,
      portfolioId: project?.portfolioId,
      projectId: task?.projectId,
      boardId: task?.boardId,
      taskId,
    };
  }

  appendAudit(
    actorId: string,
    actorRole: RoleKey,
    action: string,
    scopeType: ScopeType | 'system',
    scopeId: string,
    summary: string,
    beforeState?: Record<string, unknown> | null,
    afterState?: Record<string, unknown> | null,
  ): AuditLogEntry {
    const prevHash = this.auditLogs[0]?.entryHash ?? 'GENESIS';
    const createdAt = new Date().toISOString();
    const payload = `${prevHash}|${actorId}|${action}|${scopeType}|${scopeId}|${summary}|${createdAt}`;
    const entryHash = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 36);

    const entry: AuditLogEntry = {
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      organizationId: this.organization.id,
      actorId,
      actorRole,
      action,
      scopeType,
      scopeId,
      summary,
      beforeState: beforeState ?? null,
      afterState: afterState ?? null,
      prevHash,
      entryHash,
      createdAt,
    };
    this.auditLogs.unshift(entry);
    return entry;
  }

  exportSnapshot() {
    return {
      organization: this.organization,
      users: this.users,
      portfolios: this.portfolios,
      projects: this.projects,
      milestones: this.milestones,
      boards: this.boards,
      tasks: this.tasks,
      customRoles: this.customRoles,
      rolePermissionOverrides: Array.from(this.rolePermissionOverrides.entries()),
      roleBindings: this.roleBindings,
      policyOverrides: this.policyOverrides,
      guestShares: this.guestShares,
      risks: this.risks,
      resources: this.resources,
      subscription: this.subscription,
      webhooks: this.webhooks,
      auditLogs: this.auditLogs,
      integrations: this.integrations,
      externalLinks: this.externalLinks,
      syncCursors: this.syncCursors,
      webhookDeliveries: Array.from(this.webhookDeliveries.values()),
    };
  }

  hydrateSnapshot(data: ReturnType<MemoryStore['exportSnapshot']>): void {
    if (!data || typeof data !== 'object') return;
    if (data.organization) this.organization = clone(data.organization);
    if (Array.isArray(data.users)) this.users = clone(data.users);
    if (Array.isArray(data.portfolios)) this.portfolios = clone(data.portfolios);
    if (Array.isArray(data.projects)) this.projects = clone(data.projects);
    if (Array.isArray(data.milestones)) this.milestones = clone(data.milestones);
    if (Array.isArray(data.boards)) this.boards = clone(data.boards);
    if (Array.isArray(data.tasks)) this.tasks = clone(data.tasks);
    if (Array.isArray(data.customRoles)) this.customRoles = clone(data.customRoles);
    if (Array.isArray(data.rolePermissionOverrides)) {
      this.rolePermissionOverrides = new Map(data.rolePermissionOverrides);
    }
    if (Array.isArray(data.roleBindings)) this.roleBindings = clone(data.roleBindings);
    if (Array.isArray(data.policyOverrides)) this.policyOverrides = clone(data.policyOverrides);
    if (Array.isArray(data.guestShares)) this.guestShares = clone(data.guestShares);
    if (Array.isArray(data.risks)) this.risks = clone(data.risks);
    if (Array.isArray(data.resources)) this.resources = clone(data.resources);
    if (data.subscription) this.subscription = clone(data.subscription);
    if (Array.isArray(data.webhooks)) this.webhooks = clone(data.webhooks);
    if (Array.isArray(data.auditLogs)) this.auditLogs = clone(data.auditLogs);
    if (Array.isArray(data.integrations)) this.integrations = clone(data.integrations);
    if (Array.isArray(data.externalLinks)) this.externalLinks = clone(data.externalLinks);
    if (Array.isArray(data.syncCursors)) this.syncCursors = clone(data.syncCursors);
    if (Array.isArray(data.webhookDeliveries)) {
      this.webhookDeliveries = new Set(data.webhookDeliveries);
    }
  }
}

export const memoryStore = new MemoryStore();
