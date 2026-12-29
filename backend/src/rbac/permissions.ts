import type { Action, RoleDefinition, RoleKey } from '../types.js';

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

export const SYSTEM_ROLES: RoleDefinition[] = [
  {
    id: 'role-org-admin',
    organizationId: null,
    key: 'org_admin',
    name: 'Org Admin',
    description:
      'Full tenant settings, billing, user/group provisioning, custom role creation, and access to all portfolios/projects.',
    isSystem: true,
    permissions: [...ALL_ACTIONS],
  },
  {
    id: 'role-portfolio-manager',
    organizationId: null,
    key: 'portfolio_manager',
    name: 'Portfolio Manager',
    description:
      'Read/report across assigned portfolios, create/archive projects inside them, assign Project Managers, approve commitment gates, and view resource capacity.',
    isSystem: true,
    permissions: [
      'org:read_directory',
      'portfolio:read',
      'portfolio:create_project',
      'portfolio:archive_project',
      'portfolio:assign_pm',
      'portfolio:approve_gate',
      'project:read',
      'board:read',
      'task:read',
      'task:comment',
      'risk:read',
      'risk:manage',
      'resource:read',
      'audit:read',
      'export:data',
    ],
  },
  {
    id: 'role-project-manager',
    organizationId: null,
    key: 'project_manager',
    name: 'Project Manager',
    description:
      'Board owner for assigned projects: configure Kanban columns, WIP limits, labels, manage board memberships, guest shares, and approve gated transitions (no self-approval).',
    isSystem: true,
    permissions: [
      'org:read_directory',
      'portfolio:read',
      'project:read',
      'project:manage',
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
      'guest:share',
      'audit:read',
      'export:data',
    ],
  },
  {
    id: 'role-member',
    organizationId: null,
    key: 'member',
    name: 'Member / Contributor',
    description:
      'View assigned boards, create/edit tasks, move cards across allowed columns, update checklists/dependencies, and comment.',
    isSystem: true,
    permissions: [
      'org:read_directory',
      'project:read',
      'board:read',
      'task:read',
      'task:create',
      'task:edit',
      'task:move',
      'task:comment',
      'risk:read',
      'export:data',
    ],
  },
  {
    id: 'role-reviewer',
    organizationId: null,
    key: 'reviewer',
    name: 'Reviewer',
    description:
      'Read assigned boards/tasks, comment, and approve or reject tasks in review columns. Cannot edit board structure or delete tasks.',
    isSystem: true,
    permissions: [
      'org:read_directory',
      'project:read',
      'board:read',
      'task:read',
      'task:comment',
      'task:approve_review',
      'risk:read',
    ],
  },
  {
    id: 'role-viewer',
    organizationId: null,
    key: 'viewer',
    name: 'Viewer',
    description:
      'Read-only access to assigned portfolios, roadmaps, and Kanban boards.',
    isSystem: true,
    permissions: [
      'portfolio:read',
      'project:read',
      'board:read',
      'task:read',
      'risk:read',
      'resource:read',
    ],
  },
  {
    id: 'role-guest',
    organizationId: null,
    key: 'guest',
    name: 'Guest',
    description:
      'Scoped access strictly to explicitly shared projects or individual tasks. No access to org directories or unrelated boards.',
    isSystem: true,
    permissions: ['project:read', 'board:read', 'task:read', 'task:comment'],
  },
  {
    id: 'role-resource-manager',
    organizationId: null,
    key: 'resource_manager',
    name: 'Resource Manager',
    description:
      'Read/edit team availability, skills, and workload views without altering Kanban workflows.',
    isSystem: true,
    permissions: [
      'org:read_directory',
      'portfolio:read',
      'project:read',
      'resource:read',
      'resource:edit',
      'export:data',
    ],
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
      const: ['explicit_deny', 'separation_of_duties', 'guest_share_scope', 'explicit_allow', 'role_binding', 'default_deny'],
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
          permissions: {
            type: 'array',
            items: { type: 'string', enum: ALL_ACTIONS },
            uniqueItems: true,
          },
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

export function getRolePermissions(roleKey: RoleKey, allOrCustomRoles: RoleDefinition[] = []): Set<Action> {
  // Check passed roles FIRST so edited permissions on system roles override defaults!
  const override = allOrCustomRoles.find((r) => r.key === roleKey);
  if (override) return new Set(override.permissions);
  const sys = SYSTEM_ROLES.find((r) => r.key === roleKey);
  return new Set(sys ? sys.permissions : []);
}
