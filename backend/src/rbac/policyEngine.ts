import type {
  Action,
  GuestShare,
  PolicyOverride,
  RoleBinding,
  RoleDefinition,
  ScopeType,
} from '../types.js';
import { getRolePermissions } from './permissions.js';

export interface ScopeChain {
  orgId: string;
  portfolioId?: string;
  projectId?: string;
  boardId?: string;
  taskId?: string;
}

export interface PolicyEvaluationInput {
  userId: string;
  isGuest?: boolean;
  action: Action;
  targetScope: ScopeType;
  targetId: string;
  scopeChain: ScopeChain;
  roleBindings: RoleBinding[];
  policyOverrides: PolicyOverride[];
  guestShares: GuestShare[];
  customRoles?: RoleDefinition[];
  /** Optional subject metadata for Separation of Duties (SoD) checks */
  resourceAuthorId?: string | null;
  resourceAssigneeId?: string | null;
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
  matchedScope?: ScopeType;
}

function matchesScopeChain(
  scopeType: ScopeType,
  scopeId: string,
  chain: ScopeChain,
): boolean {
  if (scopeType === 'org') return scopeId === chain.orgId || scopeId === '*';
  if (scopeType === 'portfolio') return Boolean(chain.portfolioId && scopeId === chain.portfolioId);
  if (scopeType === 'project') return Boolean(chain.projectId && scopeId === chain.projectId);
  if (scopeType === 'board') return Boolean(chain.boardId && scopeId === chain.boardId);
  if (scopeType === 'task') return Boolean(chain.taskId && scopeId === chain.taskId);
  return false;
}

function isShareActive(share: GuestShare): boolean {
  if (!share.expiresAt) return true;
  return new Date(share.expiresAt).getTime() > Date.now();
}

/**
 * Hierarchical RBAC Policy Evaluator.
 * Evaluation order (strict):
 *   1. Explicit DENY overrides (highest precedence across entire scope chain)
 *   2. Separation of Duties (no self-approving own tasks or commitment gates)
 *   3. Guest isolation (strictly scoped to explicit shares; blocks org directory)
 *   4. Explicit ALLOW overrides
 *   5. Nested Role Bindings (org -> portfolio -> project -> board -> task)
 *   6. Default DENY (least privilege)
 */
export function evaluatePermission(input: PolicyEvaluationInput): PolicyDecision {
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
  } = input;

  // 1. Explicit DENY overrides always win
  const denyOverride = policyOverrides.find(
    (o) =>
      o.userId === userId &&
      o.effect === 'deny' &&
      o.action === action &&
      matchesScopeChain(o.scopeType, o.scopeId, scopeChain),
  );
  if (denyOverride) {
    return {
      allowed: false,
      reason: `Explicit deny override on ${denyOverride.scopeType}: ${denyOverride.reason || 'Policy restriction'}`,
      matchedRule: 'explicit_deny',
      matchedScope: denyOverride.scopeType,
    };
  }

  // 2. Separation of Duties (SoD) for gated approvals
  if (action === 'task:approve_review' || action === 'portfolio:approve_gate') {
    if (resourceAuthorId && resourceAuthorId === userId) {
      return {
        allowed: false,
        reason: 'Separation of duties: you cannot approve work you authored or created.',
        matchedRule: 'separation_of_duties',
      };
    }
    if (resourceAssigneeId && resourceAssigneeId === userId) {
      return {
        allowed: false,
        reason: 'Separation of duties: you cannot approve a task assigned to yourself.',
        matchedRule: 'separation_of_duties',
      };
    }
  }

  // 3. Guest user strict scoping (no org directory, only explicitly shared items)
  if (isGuest) {
    const blockedGuestActions: Action[] = [
      'org:read_directory',
      'org:manage_settings',
      'org:manage_billing',
      'org:manage_users',
      'org:create_custom_role',
      'portfolio:read',
      'portfolio:create_project',
      'portfolio:archive_project',
      'portfolio:assign_pm',
      'portfolio:approve_gate',
      'board:configure',
      'board:manage_members',
      'project:manage',
      'project:delete',
      'task:delete',
      'task:approve_review',
      'resource:read',
      'resource:edit',
      'guest:share',
      'audit:read',
    ];
    if (blockedGuestActions.includes(action)) {
      return {
        allowed: false,
        reason: 'Guests cannot access org directories, portfolios, or administrative actions.',
        matchedRule: 'guest_scope_deny',
      };
    }

    const matchingShare = guestShares.find((s) => {
      if (s.guestUserId !== userId || !isShareActive(s)) return false;
      if (s.scopeType === 'project' && scopeChain.projectId === s.scopeId) return true;
      if (s.scopeType === 'task' && scopeChain.taskId === s.scopeId) return true;
      return false;
    });

    if (!matchingShare) {
      return {
        allowed: false,
        reason: 'Guest does not have an active share for this resource.',
        matchedRule: 'guest_scope_deny',
      };
    }

    if (action === 'project:read' || action === 'board:read' || action === 'task:read') {
      return {
        allowed: true,
        reason: `Explicit guest share on ${matchingShare.scopeType}`,
        matchedRule: 'guest_share_allow',
        matchedRole: 'guest',
        matchedScope: matchingShare.scopeType,
      };
    }
    if (action === 'task:comment' && matchingShare.canComment) {
      return {
        allowed: true,
        reason: `Guest comment allowed by ${matchingShare.scopeType} share`,
        matchedRule: 'guest_share_allow',
        matchedRole: 'guest',
        matchedScope: matchingShare.scopeType,
      };
    }
    if ((action === 'task:edit' || action === 'task:move') && matchingShare.canEdit) {
      return {
        allowed: true,
        reason: `Guest edit allowed by ${matchingShare.scopeType} share`,
        matchedRule: 'guest_share_allow',
        matchedRole: 'guest',
        matchedScope: matchingShare.scopeType,
      };
    }

    return {
      allowed: false,
      reason: 'Guest share does not grant this action.',
      matchedRule: 'guest_scope_deny',
    };
  }

  // 4. Explicit ALLOW overrides
  const allowOverride = policyOverrides.find(
    (o) =>
      o.userId === userId &&
      o.effect === 'allow' &&
      o.action === action &&
      matchesScopeChain(o.scopeType, o.scopeId, scopeChain),
  );
  if (allowOverride) {
    return {
      allowed: true,
      reason: `Explicit allow override on ${allowOverride.scopeType}`,
      matchedRule: 'explicit_allow',
      matchedScope: allowOverride.scopeType,
    };
  }

  // 5. Inherited Role Bindings (org -> portfolio -> project -> board -> task)
  for (const binding of roleBindings) {
    if (binding.userId !== userId) continue;
    if (!matchesScopeChain(binding.scopeType, binding.scopeId, scopeChain)) continue;
    const perms = getRolePermissions(binding.roleKey, customRoles);
    if (perms.has(action)) {
      return {
        allowed: true,
        reason: `Granted by ${binding.roleKey} at ${binding.scopeType} scope`,
        matchedRule: 'role_binding_allow',
        matchedRole: binding.roleKey,
        matchedScope: binding.scopeType,
      };
    }
  }

  // 6. Least-privilege default DENY
  return {
    allowed: false,
    reason: `No role binding grants '${action}' on this ${input.targetScope}.`,
    matchedRule: 'default_deny',
  };
}
