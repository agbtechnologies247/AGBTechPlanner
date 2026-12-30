'use client';

import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  History,
  Lock,
  Plus,
  Shield,
  ShieldBan,
  Share2,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { downloadFile, formatDateTime } from '@/lib/format';
import { ConfirmDialog } from './ConfirmDialog';
import { ACTION_GROUPS, ALL_ACTIONS, ROLE_POLICY_JSON_SCHEMA } from '@/lib/rbac';
import { usePlanner } from '@/lib/store';
import type { Action, ScopeType } from '@/lib/types';

export function RbacSecurityView() {
  const {
    state,
    can,
    notify,
    getAllRoles,
    toggleRolePermission,
    applyRolePermissionChanges,
    createCustomRole,
    setUserRole,
    addUser,
    deleteUser,
    addRoleBinding,
    removeRoleBinding,
    addPolicyOverride,
    removePolicyOverride,
    addGuestShare,
    removeGuestShare,
  } = usePlanner();

  const [tab, setTab] = useState<'users' | 'matrix' | 'schema' | 'policies' | 'guests' | 'audit'>('matrix');
  const [copied, setCopied] = useState(false);

  // Staged permission matrix diff (confirm before saving!)
  const [pendingDiff, setPendingDiff] = useState<{ roleKey: string; action: Action; grant: boolean }[]>([]);
  const [showDiffModal, setShowDiffModal] = useState(false);
  const [deleteUserTarget, setDeleteUserTarget] = useState<{ id: string; name: string; email: string } | null>(null);

  // Add User form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRole, setNewUserRole] = useState('guest');
  const [newUserDept, setNewUserDept] = useState('Delivery');

  // Add Scoped Role Binding form
  const [rbUser, setRbUser] = useState(state.users[0]?.id ?? '');
  const [rbRole, setRbRole] = useState('project_manager');
  const [rbScopeType, setRbScopeType] = useState<ScopeType>('project');
  const [rbScopeId, setRbScopeId] = useState(state.projects[0]?.id ?? '');

  // Explicit deny override form
  const [ovUser, setOvUser] = useState('user-vikram');
  const [ovEffect, setOvEffect] = useState<'deny' | 'allow'>('deny');
  const [ovAction, setOvAction] = useState<Action>('task:delete');
  const [ovScopeType] = useState<ScopeType>('project');
  const [ovScopeId, setOvScopeId] = useState('proj-upi');
  const [ovReason, setOvReason] = useState('');

  // Custom role form
  const [roleName, setRoleName] = useState('');
  const [rolePerms, setRolePerms] = useState<Action[]>(['project:read', 'board:read', 'task:read', 'audit:read']);

  // Guest share form
  const [gsGuest, setGsGuest] = useState('user-ext-dev');
  const [gsProject, setGsProject] = useState(state.projects[0]?.id ?? 'proj-upi');
  const [gsComment, setGsComment] = useState(true);
  const [gsEdit, setGsEdit] = useState(false);

  const allRoles = getAllRoles();
  const canManageRoles = can('org:create_custom_role', { orgId: state.organization.id }).allowed;
  const canManageUsers = can('org:manage_users', { orgId: state.organization.id }).allowed;
  const canReadAudit = can('audit:read', { orgId: state.organization.id }).allowed;
  const canShareGuest = can('guest:share', { orgId: state.organization.id }).allowed;

  const livePolicyDocument = {
    version: '1.0.0',
    defaultEffect: 'deny',
    precedence: ['explicit_deny', 'separation_of_duties', 'guest_share_scope', 'explicit_allow', 'role_binding', 'default_deny'],
    roles: allRoles.map((r) => ({ key: r.key, name: r.name, isSystem: r.isSystem, permissions: r.permissions })),
    bindings: state.roleBindings.map(({ userId, roleKey, scopeType, scopeId }) => ({ userId, roleKey, scopeType, scopeId })),
    overrides: state.policyOverrides.map(({ userId, effect, action, scopeType, scopeId, reason }) => ({ userId, effect, action, scopeType, scopeId, reason })),
  };

  const scopeOptions =
    rbScopeType === 'org'
      ? [{ id: state.organization.id, label: `Org: ${state.organization.name}` }]
      : rbScopeType === 'portfolio'
        ? state.portfolios.map((pf) => ({ id: pf.id, label: `${pf.code} — ${pf.name}` }))
        : state.projects.map((p) => ({ id: p.id, label: `${p.code} — ${p.name}` }));

  const activeRbUser = state.users.some((u) => u.id === rbUser) ? rbUser : (state.users[0]?.id ?? '');
  const activeRbScopeId = scopeOptions.some((o) => o.id === rbScopeId) ? rbScopeId : (scopeOptions[0]?.id ?? '');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <Shield className="w-5 h-5 text-indigo-500" /> Hierarchical RBAC, Users &amp; Immutable Audit
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            Super Admin is configured via <code className="font-mono text-[var(--text)]">SUPER_ADMIN_EMAILS</code> · New Google users default to <span className="font-semibold text-amber-600 dark:text-amber-400">Guest</span> until promoted.
          </p>
        </div>
        <div className="inline-flex flex-wrap rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
          {[
            ['matrix', 'Permission Matrix'],
            ['users', 'Users & Roles'],
            ['policies', 'Custom Roles & Deny'],
            ['guests', 'Guest Shares'],
            ['schema', 'JSON Schema'],
            ['audit', 'Audit Trail'],
          ].map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k as typeof tab)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                tab === k ? 'bg-indigo-600 text-white' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. INTERACTIVE PERMISSION MATRIX (with staged diff confirmation) */}
      {tab === 'matrix' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--text-muted)]">
              {canManageRoles
                ? 'Click cells to stage changes, then review the diff and click Save Changes.'
                : 'Read-only matrix. Sign in as Super Admin / Org Admin to edit permissions.'}
            </span>
            {canManageRoles && pendingDiff.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  {pendingDiff.length} staged change{pendingDiff.length > 1 ? 's' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setPendingDiff([])}
                  className="px-2.5 py-1 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)]"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={() => setShowDiffModal(true)}
                  className="px-3 py-1 rounded-md bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Review &amp; Save
                </button>
              </div>
            )}
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px] border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)]/70">
                    <th className="py-2.5 px-3 font-semibold sticky left-0 bg-[var(--surface-muted)] z-10 min-w-[205px]">
                      Action / Permission
                    </th>
                    {allRoles.map((role) => (
                      <th key={role.id} className="py-2.5 px-2 text-center font-semibold min-w-[96px]">
                        <div className="truncate">{role.name}</div>
                        <div className="text-[9px] font-mono text-[var(--text-muted)] font-normal">
                          {role.permissions.length} perms{!role.isSystem ? ' · custom' : ''}
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {ACTION_GROUPS.map((group) => (
                    <React.Fragment key={group.label}>
                      <tr className="bg-[var(--surface-muted)]/35">
                        <td colSpan={allRoles.length + 1} className="py-1.5 px-3 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          {group.label}
                        </td>
                      </tr>
                      {group.actions.map((act) => (
                        <tr key={act} className="hover:bg-[var(--surface-muted)]/30">
                          <td className="py-1.5 px-3 font-mono text-[11px] sticky left-0 bg-[var(--surface)]">{act}</td>
                          {allRoles.map((role) => {
                            const origHas = role.permissions.includes(act);
                            const staged = pendingDiff.find((d) => d.roleKey === role.key && d.action === act);
                            const has = staged ? staged.grant : origHas;
                            const isDirty = Boolean(staged && staged.grant !== origHas);
                            const isLockedCore =
                              role.key === 'org_admin' &&
                              ['org:manage_users', 'org:create_custom_role', 'org:manage_settings'].includes(act);
                            return (
                              <td key={role.id} className="py-1.5 px-2 text-center">
                                <button
                                  type="button"
                                  disabled={!canManageRoles || isLockedCore}
                                  aria-label={`${has ? 'Revoke' : 'Grant'} ${act} for ${role.name}`}
                                  onClick={() => {
                                    const nextGrant = !has;
                                    setPendingDiff((prev) => {
                                      const rest = prev.filter((d) => !(d.roleKey === role.key && d.action === act));
                                      if (nextGrant === origHas) return rest;
                                      return [...rest, { roleKey: role.key, action: act, grant: nextGrant }];
                                    });
                                  }}
                                  title={
                                    isLockedCore
                                      ? 'Locked core Org Admin permission'
                                      : canManageRoles
                                        ? `${has ? 'Revoke' : 'Grant'} ${act} for ${role.name}`
                                        : role.name
                                  }
                                  className={`inline-flex items-center justify-center w-6 h-6 rounded-full transition-colors ${
                                    isDirty
                                      ? 'ring-2 ring-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-300'
                                      : has
                                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25'
                                        : 'bg-transparent text-[var(--text-muted)]/40 hover:bg-[var(--surface-muted)] hover:text-[var(--text)]'
                                  } ${!canManageRoles || isLockedCore ? 'cursor-default opacity-80' : 'cursor-pointer'}`}
                                >
                                  {has ? <Check className="w-3.5 h-3.5" /> : <span className="text-xs leading-none">—</span>}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. USERS, ROLE ASSIGNMENT & SCOPED BINDINGS */}
      {tab === 'users' && (
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2 bg-[var(--surface-muted)]/50">
              <span className="font-semibold flex items-center gap-1.5">
                <Users className="w-4 h-4 text-indigo-500" /> Workspace Users &amp; Default Roles ({state.users.length})
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                Only <strong>Org Admin</strong> / <strong>Resource Manager</strong> are org-wide. Other roles see only assigned portfolios &amp; projects.
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[10px] uppercase text-[var(--text-muted)] bg-[var(--surface-muted)]/30">
                    <th className="py-2 px-3">User</th>
                    <th className="py-2 px-3">Email</th>
                    <th className="py-2 px-3">Role</th>
                    <th className="py-2 px-3">Assigned Scopes</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {state.users.map((u) => {
                    const isSuper = Boolean(u.isSuperAdmin);
                    const userBindings = state.roleBindings.filter((rb) => rb.userId === u.id);
                    const userShares = state.guestShares.filter((g) => g.guestUserId === u.id);
                    return (
                      <tr key={u.id} className="hover:bg-[var(--surface-muted)]/30">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <span className={`w-6 h-6 rounded-full ${u.avatarColor} text-white text-[10px] font-semibold flex items-center justify-center shrink-0`}>
                              {u.initials}
                            </span>
                            <span className="font-medium">{u.fullName}</span>
                            {isSuper && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                                Super Admin
                              </span>
                            )}
                            {u.isGuest && !isSuper && (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-amber-500/15 text-amber-600 dark:text-amber-300">
                                Guest
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-muted)]">{u.email}</td>
                        <td className="py-2.5 px-3">
                          <select
                            aria-label={`Default role for ${u.email}`}
                            disabled={!canManageUsers || isSuper}
                            value={u.defaultRole}
                            onChange={(e) => setUserRole(u.id, e.target.value)}
                            className="px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)] text-[11px] font-medium disabled:opacity-60"
                          >
                            {allRoles.map((r) => (
                              <option key={r.key} value={r.key}>{r.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex flex-wrap items-center gap-1">
                            {userBindings.map((rb) => {
                              const label =
                                rb.scopeType === 'org'
                                  ? 'Org-wide'
                                  : rb.scopeType === 'portfolio'
                                    ? `PF: ${state.portfolios.find((p) => p.id === rb.scopeId)?.code ?? rb.scopeId}`
                                    : rb.scopeType === 'project'
                                      ? `Proj: ${state.projects.find((p) => p.id === rb.scopeId)?.code ?? rb.scopeId}`
                                      : `${rb.scopeType}:${rb.scopeId}`;
                              return (
                                <span
                                  key={rb.id}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                                  title={`${rb.roleKey} @ ${rb.scopeType}:${rb.scopeId}`}
                                >
                                  <span>{label}</span>
                                  {canManageUsers && !(isSuper && rb.scopeType === 'org') && (
                                    <button
                                      type="button"
                                      aria-label={`Remove ${label} from ${u.email}`}
                                      onClick={() => removeRoleBinding(rb.id)}
                                      className="hover:text-rose-500 leading-none"
                                    >
                                      ×
                                    </button>
                                  )}
                                </span>
                              );
                            })}
                            {userShares.map((gs) => (
                              <span
                                key={gs.id}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              >
                                <span>Share: {state.projects.find((p) => p.id === gs.scopeId)?.code ?? gs.scopeId}</span>
                                {canShareGuest && (
                                  <button
                                    type="button"
                                    aria-label={`Revoke share from ${u.email}`}
                                    onClick={() => removeGuestShare(gs.id)}
                                    className="hover:text-rose-500 leading-none"
                                  >
                                    ×
                                  </button>
                                )}
                              </span>
                            ))}
                            {canManageUsers && !isSuper && (
                              <select
                                aria-label={`Assign portfolio or project to ${u.email}`}
                                defaultValue=""
                                onChange={(e) => {
                                  const val = e.target.value;
                                  e.target.value = '';
                                  if (!val) return;
                                  const [scopeType, scopeId] = val.split('|') as [ScopeType, string];
                                  if (!scopeType || !scopeId) return;
                                  if (u.defaultRole === 'guest') {
                                    addGuestShare({
                                      guestUserId: u.id,
                                      scopeType: 'project',
                                      scopeId,
                                      canComment: true,
                                      canEdit: false,
                                      expiresAt: '2027-06-30T23:59:59Z',
                                    });
                                  } else {
                                    addRoleBinding(u.id, u.defaultRole, scopeType, scopeId);
                                  }
                                }}
                                className="px-1.5 py-0.5 rounded border border-dashed border-indigo-500/50 bg-[var(--bg)] text-[10px] font-medium text-indigo-600 dark:text-indigo-300 cursor-pointer"
                              >
                                <option value="">+ Assign scope…</option>
                                {u.defaultRole !== 'guest' && (
                                  <optgroup label="Portfolios">
                                    {state.portfolios.map((pf) => (
                                      <option key={`pf-${pf.id}`} value={`portfolio|${pf.id}`}>
                                        PF: {pf.code} — {pf.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                <optgroup label="Projects">
                                  {state.projects.map((p) => (
                                    <option key={`pr-${p.id}`} value={`project|${p.id}`}>
                                      Proj: {p.code} — {p.name}
                                    </option>
                                  ))}
                                </optgroup>
                              </select>
                            )}
                            {userBindings.length === 0 && userShares.length === 0 && (
                              <span className="text-[10px] text-amber-600 dark:text-amber-400">
                                None yet
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {canManageUsers && !isSuper ? (
                            <button
                              type="button"
                              aria-label={`Delete user ${u.fullName}`}
                              onClick={() => setDeleteUserTarget({ id: u.id, name: u.fullName, email: u.email })}
                              title="Delete User"
                              className="p-1.5 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="text-[10px] text-[var(--text-muted)]">Protected</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {canManageUsers && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Add User */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newUserName.trim() || !newUserEmail.trim()) return;
                  if (addUser(newUserName.trim(), newUserEmail.trim(), newUserRole, newUserDept.trim())) {
                    setNewUserName('');
                    setNewUserEmail('');
                  }
                }}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3"
              >
                <h3 className="text-sm font-semibold flex items-center gap-1.5">
                  <UserPlus className="w-4 h-4 text-indigo-500" /> Add / Pre-Provision User
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <input required value={newUserName} onChange={(e) => setNewUserName(e.target.value)} placeholder="Full name" className="px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
                  <input required type="email" value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} placeholder="email@company.com" className="px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select value={newUserRole} onChange={(e) => setNewUserRole(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                    {allRoles.map((r) => (
                      <option key={r.key} value={r.key}>{r.name}</option>
                    ))}
                  </select>
                  <input value={newUserDept} onChange={(e) => setNewUserDept(e.target.value)} placeholder="Department" className="px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
                </div>
                <button type="submit" className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-700">
                  Add User
                </button>
              </form>

              {/* Scoped Role Bindings */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
                <h3 className="text-sm font-semibold">Assign Scoped Role Binding</h3>
                <div className="grid grid-cols-2 gap-2">
                  <select value={activeRbUser} onChange={(e) => setRbUser(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                    {state.users.map((u) => <option key={u.id} value={u.id}>{u.fullName} ({u.email})</option>)}
                  </select>
                  <select value={rbRole} onChange={(e) => setRbRole(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                    {allRoles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={rbScopeType}
                    onChange={(e) => {
                      const nextType = e.target.value as ScopeType;
                      setRbScopeType(nextType);
                      if (nextType === 'org') setRbScopeId(state.organization.id);
                      else if (nextType === 'portfolio') setRbScopeId(state.portfolios[0]?.id ?? '');
                      else setRbScopeId(state.projects[0]?.id ?? '');
                    }}
                    className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]"
                  >
                    <option value="org">Organization</option>
                    <option value="portfolio">Portfolio</option>
                    <option value="project">Project</option>
                  </select>
                  <select value={activeRbScopeId} onChange={(e) => setRbScopeId(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                    {scopeOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => activeRbUser && activeRbScopeId && addRoleBinding(activeRbUser, rbRole, rbScopeType, activeRbScopeId)}
                  className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Grant Binding
                </button>
                <div className="max-h-48 overflow-y-auto divide-y divide-[var(--border)] border border-[var(--border)] rounded-lg">
                  {state.roleBindings.map((rb) => {
                    const u = state.users.find((x) => x.id === rb.userId);
                    const scopeLabel =
                      rb.scopeType === 'org'
                        ? `Org: ${state.organization.name}`
                        : rb.scopeType === 'portfolio'
                          ? `Portfolio: ${state.portfolios.find((p) => p.id === rb.scopeId)?.name ?? rb.scopeId}`
                          : rb.scopeType === 'project'
                            ? `Project: ${state.projects.find((p) => p.id === rb.scopeId)?.name ?? rb.scopeId}`
                            : `${rb.scopeType}:${rb.scopeId}`;
                    return (
                      <div key={rb.id} className="px-2.5 py-1.5 flex items-center justify-between text-[11px]">
                        <span className="truncate">
                          <strong>{u?.email ?? rb.userId}</strong> → <code className="font-mono">{rb.roleKey}</code> @ {scopeLabel}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove binding for ${u?.email ?? rb.userId}`}
                          onClick={() => removeRoleBinding(rb.id)}
                          className="text-[var(--text-muted)] hover:text-rose-500 ml-2 shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. JSON SCHEMA & LIVE POLICY */}
      {tab === 'schema' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden flex flex-col">
            <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between">
              <span className="text-xs font-semibold">RBAC Policy JSON Schema (Draft 2020-12)</span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(JSON.stringify(ROLE_POLICY_JSON_SCHEMA, null, 2));
                    setCopied(true);
                    notify('Schema copied to clipboard', 'success');
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="px-2 py-1 text-[11px] rounded border border-[var(--border)] flex items-center gap-1 hover:bg-[var(--surface-muted)]"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  Copy
                </button>
                <button
                  onClick={() => downloadFile('rbac-policy.schema.json', JSON.stringify(ROLE_POLICY_JSON_SCHEMA, null, 2), 'application/json')}
                  className="px-2 py-1 text-[11px] rounded border border-[var(--border)] flex items-center gap-1 hover:bg-[var(--surface-muted)]"
                >
                  <Download className="w-3 h-3" /> Export
                </button>
              </div>
            </div>
            <pre className="p-3 text-[11px] font-mono overflow-auto max-h-[460px] bg-slate-950 text-slate-100 leading-relaxed">
              {JSON.stringify(ROLE_POLICY_JSON_SCHEMA, null, 2)}
            </pre>
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden flex flex-col">
            <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between">
              <span className="text-xs font-semibold">Live Tenant Policy Snapshot</span>
              <button
                onClick={() => downloadFile('tenant-rbac-policy.json', JSON.stringify(livePolicyDocument, null, 2), 'application/json')}
                className="px-2 py-1 text-[11px] rounded border border-[var(--border)] flex items-center gap-1 hover:bg-[var(--surface-muted)]"
              >
                <Download className="w-3 h-3" /> Export
              </button>
            </div>
            <pre className="p-3 text-[11px] font-mono overflow-auto max-h-[460px] bg-slate-950 text-emerald-200 leading-relaxed">
              {JSON.stringify(livePolicyDocument, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {/* 4. CUSTOM ROLES & EXPLICIT DENY OVERRIDES */}
      {tab === 'policies' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3 text-xs">
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <ShieldBan className="w-4 h-4 text-rose-500" /> Explicit Deny / Allow Overrides
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Explicit DENY overrides always take highest precedence over role grants and nested scope inheritance.
            </p>
            <div className="space-y-2">
              {state.policyOverrides.map((ov) => (
                <div key={ov.id} className="flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] p-2.5">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${ov.effect === 'deny' ? 'bg-rose-500/15 text-rose-600' : 'bg-emerald-500/15 text-emerald-600'}`}>
                        {ov.effect}
                      </span>
                      <code className="font-mono text-[11px] font-semibold">{ov.action}</code>
                      <span className="text-[10px] text-[var(--text-muted)]">for {ov.userId} @ {ov.scopeType}:{ov.scopeId}</span>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] mt-1">{ov.reason}</p>
                  </div>
                  {canManageRoles && (
                    <button onClick={() => removePolicyOverride(ov.id)} className="text-[var(--text-muted)] hover:text-rose-500">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {canManageRoles && (
              <div className="pt-3 border-t border-[var(--border)] space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <select value={ovUser} onChange={(e) => setOvUser(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                    {state.users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                  </select>
                  <select value={ovEffect} onChange={(e) => setOvEffect(e.target.value as 'deny' | 'allow')} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                    <option value="deny">Explicit DENY</option>
                    <option value="allow">Explicit ALLOW</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select value={ovAction} onChange={(e) => setOvAction(e.target.value as Action)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)] font-mono">
                    {ALL_ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select>
                  <select value={ovScopeId} onChange={(e) => setOvScopeId(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                    {state.projects.map((p) => <option key={p.id} value={p.id}>Project: {p.code}</option>)}
                  </select>
                </div>
                <input value={ovReason} onChange={(e) => setOvReason(e.target.value)} placeholder="Compliance / audit reason" className="w-full px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
                <button
                  onClick={() => {
                    addPolicyOverride({ userId: ovUser, effect: ovEffect, action: ovAction, scopeType: ovScopeType, scopeId: ovScopeId, reason: ovReason || 'Admin security override' });
                    setOvReason('');
                  }}
                  className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Add Override
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3 text-xs">
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-indigo-500" /> Custom Role Builder
            </h3>
            {!canManageRoles ? (
              <div className="p-6 text-center text-[var(--text-muted)]">
                <Lock className="w-5 h-5 mx-auto mb-1" /> Requires Org Admin (<code className="font-mono">org:create_custom_role</code>).
              </div>
            ) : (
              <>
                <input value={roleName} onChange={(e) => setRoleName(e.target.value)} placeholder="e.g., Compliance Auditor" className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
                <div className="grid grid-cols-2 gap-1 max-h-56 overflow-y-auto border border-[var(--border)] rounded-lg p-2">
                  {ALL_ACTIONS.map((a) => (
                    <label key={a} className="flex items-center gap-1.5 text-[11px] font-mono cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rolePerms.includes(a)}
                        onChange={() =>
                          setRolePerms((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]))
                        }
                      />
                      <span className="truncate">{a}</span>
                    </label>
                  ))}
                </div>
                <button
                  onClick={() => {
                    if (!roleName.trim()) return;
                    createCustomRole(roleName.trim(), 'Custom tenant RBAC role', rolePerms);
                    setRoleName('');
                  }}
                  className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Create Custom Role
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* 5. GUEST SHARES */}
      {tab === 'guests' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-4 text-xs">
          <div>
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <Share2 className="w-4 h-4 text-indigo-500" /> Explicit Guest Shares
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Guests see ONLY explicitly shared projects or tasks — never org directories or unrelated boards.
            </p>
          </div>
          <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
            {state.guestShares.map((gs) => {
              const guest = state.users.find((u) => u.id === gs.guestUserId);
              const proj = state.projects.find((p) => p.id === gs.scopeId);
              return (
                <div key={gs.id} className="flex items-center justify-between p-3">
                  <div>
                    <div className="font-semibold">
                      {guest?.fullName ?? gs.guestUserId} → <span className="font-mono">{proj?.code ?? gs.scopeId}</span> ({proj?.name})
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Comment: {gs.canComment ? 'Yes' : 'No'} · Edit: {gs.canEdit ? 'Yes' : 'No'} · Expires: {gs.expiresAt?.slice(0, 10) ?? 'Never'}
                    </div>
                  </div>
                  {canShareGuest && (
                    <button onClick={() => removeGuestShare(gs.id)} className="p-1.5 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500">
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {canShareGuest && (
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <select value={gsGuest} onChange={(e) => setGsGuest(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                {state.users.filter((u) => u.isGuest).map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
              </select>
              <select value={gsProject} onChange={(e) => setGsProject(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                {state.projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
              </select>
              <label className="flex items-center gap-1"><input type="checkbox" checked={gsComment} onChange={(e) => setGsComment(e.target.checked)} /> Comment</label>
              <label className="flex items-center gap-1"><input type="checkbox" checked={gsEdit} onChange={(e) => setGsEdit(e.target.checked)} /> Edit</label>
              <button
                onClick={() => addGuestShare({ guestUserId: gsGuest, scopeType: 'project', scopeId: gsProject, canComment: gsComment, canEdit: gsEdit, expiresAt: '2027-06-30T23:59:59Z' })}
                className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium"
              >
                Grant Guest Share
              </button>
            </div>
          )}
        </div>
      )}

      {/* 6. IMMUTABLE AUDIT TRAIL */}
      {tab === 'audit' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
          {!canReadAudit ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <Lock className="w-6 h-6 mx-auto mb-2" />
              Your current role does not have <code className="font-mono">audit:read</code> permission.
            </div>
          ) : (
            <>
              <div className="px-4 py-2.5 border-b border-[var(--border)] flex items-center justify-between text-xs bg-[var(--surface-muted)]/50">
                <span className="font-semibold flex items-center gap-1.5">
                  <History className="w-4 h-4 text-indigo-500" /> Append-Only Hash-Chained Audit Log
                </span>
                <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                  PostgreSQL trigger forbids UPDATE/DELETE
                </span>
              </div>
              <div className="divide-y divide-[var(--border)] text-xs">
                {state.auditLogs.map((entry) => {
                  const actor = state.users.find((u) => u.id === entry.actorId);
                  return (
                    <div key={entry.id} className="px-4 py-2.5 flex flex-wrap items-start justify-between gap-2 hover:bg-[var(--surface-muted)]/30">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <code className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-semibold">
                            {entry.action}
                          </code>
                          <span className="font-medium">{actor?.fullName ?? entry.actorId}</span>
                          <span className="text-[10px] text-[var(--text-muted)]">({entry.actorRole})</span>
                        </div>
                        <p className="text-[11px] text-[var(--text)]">{entry.summary}</p>
                      </div>
                      <div className="text-right font-mono text-[10px] text-[var(--text-muted)]">
                        <div>{formatDateTime(entry.createdAt)}</div>
                        <div className="truncate max-w-[160px]" title={entry.entryHash}>sha:{entry.entryHash.slice(0, 12)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
      <ConfirmDialog
        open={showDiffModal}
        title="Confirm Permission Matrix Changes"
        description={
          <div className="space-y-2">
            <p className="text-[var(--text-muted)]">
              The following {pendingDiff.length} permission change{pendingDiff.length === 1 ? '' : 's'} will apply immediately to all users holding those roles:
            </p>
            <ul className="max-h-48 overflow-y-auto divide-y divide-[var(--border)] rounded-md border border-[var(--border)] font-mono text-[11px]">
              {pendingDiff.map((d) => (
                <li key={`${d.roleKey}-${d.action}`} className="px-2.5 py-1.5 flex items-center justify-between">
                  <span>
                    <strong>{d.roleKey}</strong> · {d.action}
                  </span>
                  <span className={d.grant ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                    {d.grant ? '+ GRANT' : '− REVOKE'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        }
        confirmLabel="Save Changes"
        onCancel={() => setShowDiffModal(false)}
        onConfirm={() => {
          applyRolePermissionChanges(pendingDiff);
          setPendingDiff([]);
          setShowDiffModal(false);
          notify('Permission matrix updated & audited', 'success');
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteUserTarget)}
        destructive
        title="Delete User?"
        description={
          <>
            Remove <strong>{deleteUserTarget?.name}</strong> (<code className="font-mono">{deleteUserTarget?.email}</code>) and revoke all role bindings?
          </>
        }
        confirmLabel="Delete User"
        onCancel={() => setDeleteUserTarget(null)}
        onConfirm={() => {
          if (deleteUserTarget) deleteUser(deleteUserTarget.id);
          setDeleteUserTarget(null);
        }}
      />
    </div>
  );
}
