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
  X,
} from 'lucide-react';
import { downloadFile, formatDateTime } from '@/lib/format';
import { ACTION_GROUPS, ALL_ACTIONS, ROLE_POLICY_JSON_SCHEMA, SYSTEM_ROLES } from '@/lib/rbac';
import { usePlanner } from '@/lib/store';
import type { Action, ScopeType } from '@/lib/types';

export function RbacSecurityView() {
  const {
    state,
    can,
    notify,
    createCustomRole,
    addPolicyOverride,
    removePolicyOverride,
    addGuestShare,
    removeGuestShare,
  } = usePlanner();

  const [tab, setTab] = useState<'matrix' | 'schema' | 'policies' | 'guests' | 'audit'>('matrix');
  const [copied, setCopied] = useState(false);

  // Explicit deny override form
  const [ovUser, setOvUser] = useState('user-vikram');
  const [ovEffect, setOvEffect] = useState<'deny' | 'allow'>('deny');
  const [ovAction, setOvAction] = useState<Action>('task:delete');
  const [ovScopeType, setOvScopeType] = useState<ScopeType>('project');
  const [ovScopeId, setOvScopeId] = useState('proj-upi');
  const [ovReason, setOvReason] = useState('');

  // Custom role form
  const [roleName, setRoleName] = useState('');
  const [rolePerms, setRolePerms] = useState<Action[]>(['project:read', 'board:read', 'task:read', 'audit:read']);

  // Guest share form
  const [gsGuest, setGsGuest] = useState('user-ext-dev');
  const [gsProject, setGsProject] = useState('proj-pulse');
  const [gsComment, setGsComment] = useState(true);
  const [gsEdit, setGsEdit] = useState(false);

  const allRoles = [...SYSTEM_ROLES, ...state.customRoles];
  const canManageRoles = can('org:create_custom_role', { orgId: state.organization.id }).allowed;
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <Shield className="w-5 h-5 text-indigo-500" /> Hierarchical RBAC, Policies & Immutable Audit
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            Nested scoping (<code className="font-mono">Org → Portfolio → Project → Board → Task</code>), least-privilege default deny, explicit deny overrides, and Separation of Duties.
          </p>
        </div>
        <div className="inline-flex flex-wrap rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
          {[
            ['matrix', 'Permission Matrix'],
            ['schema', 'JSON Schema'],
            ['policies', 'Custom Roles & Deny'],
            ['guests', 'Guest Shares'],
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

      {/* 1. PERMISSION MATRIX */}
      {tab === 'matrix' && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px] border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)]/70">
                  <th className="py-2.5 px-3 font-semibold sticky left-0 bg-[var(--surface-muted)] z-10 min-w-[200px]">
                    Action / Permission
                  </th>
                  {allRoles.map((role) => (
                    <th key={role.id} className="py-2.5 px-2 text-center font-semibold min-w-[92px]">
                      <div className="truncate">{role.name}</div>
                      {!role.isSystem && <span className="text-[9px] text-indigo-500 font-normal">Custom</span>}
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
                          const has = role.permissions.includes(act);
                          return (
                            <td key={role.id} className="py-1.5 px-2 text-center">
                              {has ? (
                                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                                  <Check className="w-3 h-3" />
                                </span>
                              ) : (
                                <span className="text-[var(--text-muted)]/40">—</span>
                              )}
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
      )}

      {/* 2. JSON SCHEMA & LIVE POLICY */}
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

      {/* 3. CUSTOM ROLES & EXPLICIT DENY OVERRIDES */}
      {tab === 'policies' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Explicit Deny Overrides */}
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

          {/* Custom Role Builder */}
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

      {/* 4. GUEST SHARES */}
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

      {/* 5. IMMUTABLE AUDIT TRAIL */}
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
    </div>
  );
}
