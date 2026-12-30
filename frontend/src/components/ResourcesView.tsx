'use client';

import React, { useState } from 'react';
import { Lock, Plus, Trash2, Users, X } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { usePlanner } from '@/lib/store';

export function ResourcesView() {
  const { state, can, updateResource, addResource, deleteResource } = usePlanner();
  const canRead = can('resource:read', { orgId: state.organization.id }).allowed;
  const canEdit = can('resource:edit', { orgId: state.organization.id }).allowed;

  const [showAdd, setShowAdd] = useState(false);
  const missingUsers = state.users.filter((u) => !u.isGuest && !state.resources.some((r) => r.userId === u.id));
  const [newUserId, setNewUserId] = useState('');
  const [newCap, setNewCap] = useState('40');
  const [newAlloc, setNewAlloc] = useState('0');
  const [newSkills, setNewSkills] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ userId: string; name: string } | null>(null);

  if (!canRead) {
    return (
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center text-xs text-[var(--text-muted)]">
        <Lock className="w-6 h-6 mx-auto mb-2" />
        Your current role does not have <code className="font-mono">resource:read</code> permission.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <Users className="w-5 h-5 text-indigo-500" /> Resource Capacity & Workload
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            {canEdit
              ? 'Editable by Resource Manager / Org Admin without altering Kanban workflows.'
              : 'Read-only capacity overview. Switch to Resource Manager or Org Admin to edit allocations.'}
          </p>
        </div>
        {canEdit && missingUsers.length > 0 && (
          <button
            onClick={() => {
              setNewUserId(missingUsers[0].id);
              setShowAdd(true);
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add Resource
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {state.resources.map((res) => {
          const user = state.users.find((u) => u.id === res.userId);
          if (!user) return null;
          const pct = res.weeklyCapacityHours > 0 ? Math.round((res.allocatedHours / res.weeklyCapacityHours) * 100) : 0;

          return (
            <div key={res.userId} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className={`w-8 h-8 rounded-full ${user.avatarColor} text-white text-xs font-semibold flex items-center justify-center`}>
                    {user.initials}
                  </span>
                  <div>
                    <div className="text-xs font-semibold">{user.fullName}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{user.department}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-[10px] font-medium px-2 py-0.5 rounded-full capitalize ${
                      res.availabilityStatus === 'overallocated'
                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : res.availabilityStatus === 'near_capacity'
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {res.availabilityStatus.replace('_', ' ')}
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      aria-label={`Remove resource profile for ${user.fullName}`}
                      onClick={() => setDeleteTarget({ userId: res.userId, name: user.fullName })}
                      title="Delete resource profile"
                      className="p-1 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] tabular-nums mb-1">
                  <span className="text-[var(--text-muted)]">Weekly Utilization</span>
                  <span className="font-mono font-semibold">{res.allocatedHours}h / {res.weeklyCapacityHours}h ({pct}%)</span>
                </div>
                <div className="h-2 rounded-full bg-[var(--surface-muted)] overflow-hidden">
                  <div
                    className={`h-full rounded-full ${pct > 100 ? 'bg-rose-500' : pct >= 85 ? 'bg-amber-500' : 'bg-indigo-500'}`}
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </div>
              </div>

              {canEdit && (
                <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                  <label className="block">
                    <span className="text-[10px] text-[var(--text-muted)]">Allocated (h)</span>
                    <input
                      type="number"
                      min={0}
                      max={80}
                      value={res.allocatedHours}
                      onChange={(e) => updateResource(res.userId, { allocatedHours: Number(e.target.value) || 0 })}
                      className="mt-0.5 w-full px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)] tabular-nums"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-[var(--text-muted)]">Capacity (h)</span>
                    <input
                      type="number"
                      min={0}
                      max={80}
                      value={res.weeklyCapacityHours}
                      onChange={(e) => updateResource(res.userId, { weeklyCapacityHours: Number(e.target.value) || 0 })}
                      className="mt-0.5 w-full px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)] tabular-nums"
                    />
                  </label>
                </div>
              )}

              <div className="flex flex-wrap gap-1 pt-1">
                {res.skills.map((s) => (
                  <span key={s} className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-muted)] text-[var(--text-muted)]">
                    {s}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setShowAdd(false)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!newUserId) return;
              const ok = addResource(
                newUserId,
                Number(newCap) || 40,
                Number(newAlloc) || 0,
                newSkills.split(',').map((s) => s.trim()).filter(Boolean),
              );
              if (ok) setShowAdd(false);
            }}
            className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden text-xs"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
              <h3 className="text-sm font-semibold">Add Resource Capacity Profile</h3>
              <button type="button" onClick={() => setShowAdd(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3">
              <select value={newUserId} onChange={(e) => setNewUserId(e.target.value)} className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                {missingUsers.map((u) => <option key={u.id} value={u.id}>{u.fullName} ({u.email})</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="text-[10px] text-[var(--text-muted)]">Weekly Capacity (h)</span>
                  <input type="number" min={1} max={80} value={newCap} onChange={(e) => setNewCap(e.target.value)} className="mt-0.5 w-full px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
                </label>
                <label className="block">
                  <span className="text-[10px] text-[var(--text-muted)]">Allocated (h)</span>
                  <input type="number" min={0} max={80} value={newAlloc} onChange={(e) => setNewAlloc(e.target.value)} className="mt-0.5 w-full px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
                </label>
              </div>
              <input value={newSkills} onChange={(e) => setNewSkills(e.target.value)} placeholder="Skills (comma separated)" className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--border)]">
              <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 rounded border border-[var(--border)]">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium">Add Resource</button>
            </div>
          </form>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        destructive
        title="Remove resource profile?"
        description={<>Remove weekly capacity tracking for <strong>{deleteTarget?.name}</strong>? Their user account will remain active.</>}
        confirmLabel="Remove"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteResource(deleteTarget.userId);
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
