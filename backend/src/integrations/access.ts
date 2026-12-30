import { evaluatePermission, type ScopeChain } from '../rbac/policyEngine.js';
import { memoryStore } from '../store/memoryStore.js';
import type { Action, ScopeType, Task, User } from '../types.js';

function evalPerm(
  user: User,
  action: Action,
  targetScope: ScopeType,
  targetId: string,
  scopeChain: ScopeChain,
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
  });
}

/**
 * Strict least-privilege visibility check for imported external tasks.
 * Items imported from private GitHub repositories (`isPrivateExternal === true`)
 * are NEVER visible to Guests, Viewers, or standard Members/Reviewers unless
 * they hold `org:manage_settings`, `project:manage` on the target project, or
 * an explicit `allow` override for `task:read` on that exact task.
 */
export function canViewExternalPrivacy(user: User, task: Task): boolean {
  if (!task.isPrivateExternal) return true;
  if (user.isGuest) return false;

  const orgId = user.organizationId;
  if (evalPerm(user, 'org:manage_settings', 'org', orgId, { orgId }).allowed) {
    return true;
  }

  const projectChain = memoryStore.getScopeChainForProject(task.projectId);
  if (evalPerm(user, 'project:manage', 'project', task.projectId, projectChain).allowed) {
    return true;
  }

  // Allow explicit per-task `allow` override for `task:read` (unless denied)
  const hasExplicitTaskAllow = memoryStore.policyOverrides.some(
    (o) =>
      o.userId === user.id &&
      o.effect === 'allow' &&
      o.action === 'task:read' &&
      o.scopeType === 'task' &&
      o.scopeId === task.id,
  );
  if (hasExplicitTaskAllow) {
    const taskChain = memoryStore.getScopeChainForTask(task.id);
    return evalPerm(user, 'task:read', 'task', task.id, taskChain).allowed;
  }

  return false;
}
