import type {
  Action,
  GuestShare,
  PolicyOverride,
  RoleBinding,
  RoleDefinition,
  RoleKey,
  ScopeType,
} from './types';

export const ALL_ACTIONS: Action[] = [
  'org:manage_settings',
  'org:manage_billing',
  'org:manage_users',
  'org:create_custom_role',
  'org:read_directory',
  'portfolio:read',
  'portfolio:create_project',
  'portfolio:archive_project',
  'portfolio:assign_pm',
  'portfolio:approve_gate',
  'project:read',
  'project:manage',
  'project:delete',
  'board:read',
  'board:configure',
  'board:manage_members',
  'task:read',
  'task:create',
  'task:edit',
  'task:move',
  'task:delete',
  'task:comment',
  'task:approve_review',
  'risk:read',
  'risk:manage',
  'resource:read',
  'resource:edit',
  'guest:share',
  'audit:read',
  'export:data',
];

export const ACTION_GROUPS: { label: string; actions: Action[] }[] = [
  {
    label: 'Organization',
    actions: [
      'org:manage_settings',
      'org:manage_billing',
      'org:manage_users',
      'org:create_custom_role',
      'org:read_directory',
    ],
  },
  {
    label: 'Portfolio',
    actions: [
      'portfolio:read',
      'portfolio:create_project',
      'portfolio:archive_project',
      'portfolio:assign_pm',
      'portfolio:approve_gate',
    ],
  },
  {
    label: 'Project & Board',
    actions: [
      'project:read',
      'project:manage',
      'project:delete',
      'board:read',
      'board:configure',
      'board:manage_members',
    ],
  },
  {
    label: 'Tasks & Reviews',
    actions: [
      'task:read',
      'task:create',
      'task:edit',
      'task:move',
      'task:delete',
      'task:comment',
      'task:approve_review',
    ],
  },
  {
    label: 'Governance & Ops',
    actions: [
      'risk:read',
      'risk:manage',
      'resource:read',
      'resource:edit',
      'guest:share',
      'audit:read',
      'export:data',
    ],
  },
];

export const SYSTEM_ROLES: RoleDefinition[] = [
  {
    id: 'role-org-admin',
    key: 'org_admin',
    name: 'Org Admin',
    description: 'Full tenant settings, billing, user/group provisioning, custom roles, and all portfolios/projects.',
    isSystem: true,
    permissions: [...ALL_ACTIONS],
  },
  {
    id: 'role-portfolio-manager',
    key: 'portfolio_manager',
    name: 'Portfolio Manager',
    description: 'Read/report across assigned portfolios, create/archive projects, assign PMs, approve gates, view capacity.',
    isSystem: true,
    permissions: [
      'org:read_directory', 'portfolio:read', 'portfolio:create_project', 'portfolio:archive_project',
      'portfolio:assign_pm', 'portfolio:approve_gate', 'project:read', 'board:read', 'task:read',
      'task:comment', 'risk:read', 'risk:manage', 'resource:read', 'audit:read', 'export:data',
    ],
  },
  {
    id: 'role-project-manager',
    key: 'project_manager',
    name: 'Project Manager',
    description: 'Board owner: configure columns/WIP limits/labels, manage board membership, guest shares, approve transitions (SoD).',
    isSystem: true,
    permissions: [
      'org:read_directory', 'portfolio:read', 'project:read', 'project:manage', 'board:read',
      'board:configure', 'board:manage_members', 'task:read', 'task:create', 'task:edit',
      'task:move', 'task:delete', 'task:comment', 'task:approve_review', 'risk:read',
      'risk:manage', 'resource:read', 'guest:share', 'audit:read', 'export:data',
    ],
  },
  {
    id: 'role-member',
    key: 'member',
    name: 'Member / Contributor',
    description: 'View assigned boards, create/edit tasks, move cards across allowed columns, update checklists & comment.',
    isSystem: true,
    permissions: [
      'org:read_directory', 'project:read', 'board:read', 'task:read', 'task:create',
      'task:edit', 'task:move', 'task:comment', 'risk:read', 'export:data',
    ],
  },
  {
    id: 'role-reviewer',
    key: 'reviewer',
    name: 'Reviewer',
    description: 'Read boards/tasks, comment, and approve/reject tasks in review columns. Cannot edit board structure.',
    isSystem: true,
    permissions: [
      'org:read_directory', 'project:read', 'board:read', 'task:read', 'task:comment',
      'task:approve_review', 'risk:read',
    ],
  },
  {
    id: 'role-viewer',
    key: 'viewer',
    name: 'Viewer',
    description: 'Read-only access to assigned portfolios, roadmaps, and Kanban boards.',
    isSystem: true,
    permissions: ['portfolio:read', 'project:read', 'board:read', 'task:read', 'risk:read', 'resource:read'],
  },
  {
    id: 'role-guest',
    key: 'guest',
    name: 'Guest',
    description: 'Scoped strictly to explicitly shared projects or tasks. No org directory or unrelated boards.',
    isSystem: true,
    permissions: ['project:read', 'board:read', 'task:read', 'task:comment'],
  },
  {
    id: 'role-resource-manager',
    key: 'resource_manager',
    name: 'Resource Manager',
    description: 'Read/edit team availability, skills, and workload views without altering Kanban workflows.',
    isSystem: true,
    permissions: ['org:read_directory', 'portfolio:read', 'project:read', 'resource:read', 'resource:edit', 'export:data'],
  },
];

export const ROLE_POLICY_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://agbtechplanner.dev/schemas/rbac-policy.schema.json',
  title: 'AGBTech Planner Hierarchical RBAC Policy',
  type: 'object',
  required: ['version', 'defaultEffect', 'precedence', 'roles', 'bindings', 'overrides'],
  properties: {
    version: { type: 'string', const: '1.0.0' },
    defaultEffect: { type: 'string', const: 'deny' },
    precedence: {
      type: 'array',
      const: [
        'explicit_deny',
        'separation_of_duties',
        'guest_share_scope',
        'explicit_allow',
        'role_binding',
        'default_deny',
      ],
    },
    roles: {
      type: 'array',
      items: {
        type: 'object',
        required: ['key', 'name', 'permissions'],
        properties: {
          key: { type: 'string', pattern: '^[a-z0-9_]+$' },
          name: { type: 'string' },
          isSystem: { type: 'boolean' },
          permissions: { type: 'array', items: { type: 'string', enum: ALL_ACTIONS } },
        },
      },
    },
    bindings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['userId', 'roleKey', 'scopeType', 'scopeId'],
        properties: {
          userId: { type: 'string' },
          roleKey: { type: 'string' },
          scopeType: { type: 'string', enum: ['org', 'portfolio', 'project', 'board', 'task'] },
          scopeId: { type: 'string' },
        },
      },
    },
    overrides: {
      type: 'array',
      items: {
        type: 'object',
        required: ['userId', 'effect', 'action', 'scopeType', 'scopeId'],
        properties: {
          userId: { type: 'string' },
          effect: { type: 'string', enum: ['deny', 'allow'] },
          action: { type: 'string', enum: ALL_ACTIONS },
          scopeType: { type: 'string', enum: ['org', 'portfolio', 'project', 'board', 'task'] },
          scopeId: { type: 'string' },
          reason: { type: 'string' },
        },
      },
    },
  },
};

export interface ScopeChain {
  orgId: string;
  portfolioId?: string;
  projectId?: string;
  boardId?: string;
  taskId?: string;
}

export interface PolicyDecision {
  allowed: boolean;
  reason: string;
  matchedRule:
    | 'explicit_deny'
    | 'separation_of_duties'
    | 'guest_share_allow'
    | 'guest_scope_deny'
    | 'explicit_allow'
    | 'role_binding_allow'
    | 'default_deny';
  matchedRole?: string;
}

function matchesScope(scopeType: ScopeType, scopeId: string, chain: ScopeChain): boolean {
  if (scopeType === 'org') return scopeId === chain.orgId || scopeId === '*';
  if (scopeType === 'portfolio') return Boolean(chain.portfolioId && scopeId === chain.portfolioId);
  if (scopeType === 'project') return Boolean(chain.projectId && scopeId === chain.projectId);
  if (scopeType === 'board') return Boolean(chain.boardId && scopeId === chain.boardId);
  if (scopeType === 'task') return Boolean(chain.taskId && scopeId === chain.taskId);
  return false;
}

export function evaluatePermission(params: {
  userId: string;
  isGuest?: boolean;
  action: Action;
  scopeChain: ScopeChain;
  roleBindings: RoleBinding[];
  policyOverrides: PolicyOverride[];
  guestShares: GuestShare[];
  customRoles?: RoleDefinition[];
  resourceAuthorId?: string | null;
  resourceAssigneeId?: string | null;
}): PolicyDecision {
  const {
    userId,
    isGuest = false,
    action,
    scopeChain,
    roleBindings,
    policyOverrides,
    guestShares,
    customRoles = [],
    resourceAuthorId,
    resourceAssigneeId,
  } = params;

  const rolePerms = (key: RoleKey) => {
    const override = customRoles.find((r) => r.key === key);
    if (override) return new Set(override.permissions);
    const sys = SYSTEM_ROLES.find((r) => r.key === key);
    return new Set(sys ? sys.permissions : []);
  };

  // 1. Explicit DENY override always wins
  const deny = policyOverrides.find(
    (o) => o.userId === userId && o.effect === 'deny' && o.action === action && matchesScope(o.scopeType, o.scopeId, scopeChain),
  );
  if (deny) {
    return {
      allowed: false,
      reason: `Explicit DENY override (${deny.scopeType}): ${deny.reason || 'Restricted'}`,
      matchedRule: 'explicit_deny',
    };
  }

  // 2. Separation of Duties (SoD)
  if (action === 'task:approve_review' || action === 'portfolio:approve_gate') {
    if ((resourceAuthorId && resourceAuthorId === userId) || (resourceAssigneeId && resourceAssigneeId === userId)) {
      return {
        allowed: false,
        reason: 'Separation of duties: you cannot approve your own work.',
        matchedRule: 'separation_of_duties',
      };
    }
  }

  // 3. Guest isolation
  if (isGuest) {
    const allowedByShare = guestShares.find((s) => {
      if (s.guestUserId !== userId) return false;
      if (s.expiresAt && new Date(s.expiresAt).getTime() <= Date.now()) return false;
      if (s.scopeType === 'project' && scopeChain.projectId === s.scopeId) return true;
      if (s.scopeType === 'task' && scopeChain.taskId === s.scopeId) return true;
      return false;
    });
    if (!allowedByShare) {
      return { allowed: false, reason: 'No active guest share for this resource.', matchedRule: 'guest_scope_deny' };
    }
    if (action === 'project:read' || action === 'board:read' || action === 'task:read') {
      return { allowed: true, reason: `Guest share (${allowedByShare.scopeType})`, matchedRule: 'guest_share_allow', matchedRole: 'guest' };
    }
    if (action === 'task:comment' && allowedByShare.canComment) {
      return { allowed: true, reason: 'Guest comment share', matchedRule: 'guest_share_allow', matchedRole: 'guest' };
    }
    if ((action === 'task:edit' || action === 'task:move') && allowedByShare.canEdit) {
      return { allowed: true, reason: 'Guest edit share', matchedRule: 'guest_share_allow', matchedRole: 'guest' };
    }
    return { allowed: false, reason: 'Guest share forbids this action.', matchedRule: 'guest_scope_deny' };
  }

  // 4. Explicit ALLOW override
  const allow = policyOverrides.find(
    (o) => o.userId === userId && o.effect === 'allow' && o.action === action && matchesScope(o.scopeType, o.scopeId, scopeChain),
  );
  if (allow) {
    return { allowed: true, reason: `Explicit ALLOW override (${allow.scopeType})`, matchedRule: 'explicit_allow' };
  }

  // 5. Role Bindings
  for (const b of roleBindings) {
    if (b.userId !== userId) continue;
    if (!matchesScope(b.scopeType, b.scopeId, scopeChain)) continue;
    if (rolePerms(b.roleKey).has(action)) {
      return { allowed: true, reason: `Role ${b.roleKey} @ ${b.scopeType}`, matchedRule: 'role_binding_allow', matchedRole: b.roleKey };
    }
  }

  // 6. Least-privilege default DENY
  return { allowed: false, reason: `Default deny: no role grants ${action}.`, matchedRule: 'default_deny' };
}
