'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { GitBranch, Lock, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { apiRequest } from '@/lib/apiClient';
import { usePlanner } from '@/lib/store';
import { ConfirmDialog } from './ConfirmDialog';

interface GithubProjectSummary {
  nodeId: string;
  number: number;
  title: string;
  url: string;
  statusOptions: string[];
}

interface GithubPreviewItem {
  nodeId: string;
  contentType: 'draft_issue' | 'issue' | 'pull_request';
  title: string;
  status: string | null;
  repoFullName: string | null;
  repoIsPrivate: boolean;
  isArchived: boolean;
}

interface SavedIntegration {
  id: string;
  accountType: 'organization' | 'personal';
  accountLogin: string;
  projectTitle: string | null;
  targetProjectId: string | null;
  syncMode: string;
  status: string;
  lastSyncedAt: string | null;
  lastError?: string | null;
}

export function GithubIntegrationCard() {
  const { state, can, notify, refreshFromBackend, visibleProjects } = usePlanner();
  const canSettings = can('org:manage_settings', { orgId: state.organization.id }).allowed;

  const [integrations, setIntegrations] = useState<SavedIntegration[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // Connect form
  const [accountType, setAccountType] = useState<'organization' | 'personal'>('organization');
  const [accountLogin, setAccountLogin] = useState('');
  const [token, setToken] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<GithubProjectSummary[]>([]);
  const [rateRemaining, setRateRemaining] = useState<number | null>(null);
  const [selectedGhId, setSelectedGhId] = useState('');
  const [targetProjectId, setTargetProjectId] = useState('');
  const [statusMap, setStatusMap] = useState<Record<string, string>>({});
  const [loginRows, setLoginRows] = useState<Array<{ login: string; userId: string }>>([]);
  const [previewItems, setPreviewItems] = useState<GithubPreviewItem[] | null>(null);
  const [previewTotal, setPreviewTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<SavedIntegration | null>(null);

  const loadIntegrations = useCallback(async () => {
    if (!canSettings) return;
    setLoadingList(true);
    const res = await apiRequest<{ data: SavedIntegration[] }>('/integrations', { isWrite: false });
    if (res.ok && res.data?.data) setIntegrations(res.data.data);
    setLoadingList(false);
  }, [canSettings]);

  useEffect(() => {
    loadIntegrations();
  }, [loadIntegrations]);

  const selectedGhProject = discovered.find((p) => p.nodeId === selectedGhId) ?? null;
  const targetBoard = state.boards.find((b) => b.projectId === targetProjectId) ?? null;

  // Auto-suggest status -> column mappings when GitHub project or target project changes
  useEffect(() => {
    if (!selectedGhProject || !targetBoard) {
      setStatusMap({});
      return;
    }
    const next: Record<string, string> = {};
    for (const opt of selectedGhProject.statusOptions) {
      const lower = opt.toLowerCase();
      const match =
        targetBoard.columns.find((c) => c.name.toLowerCase() === lower) ??
        targetBoard.columns.find((c) => lower.includes('done') && c.isDoneColumn) ??
        targetBoard.columns.find((c) => lower.includes('progress') && c.key.includes('progress')) ??
        targetBoard.columns.find((c) => lower.includes('review') && c.isReviewGate) ??
        targetBoard.columns.find((c) => lower.includes('todo') && c.key === 'todo') ??
        targetBoard.columns[0];
      next[opt] = match?.id ?? '';
    }
    setStatusMap(next);
  }, [selectedGhProject, targetBoard]);

  const handleDiscover = async () => {
    setError(null);
    setPreviewItems(null);
    if (!accountLogin.trim() || !token.trim()) {
      setError('Enter both GitHub account login and access token.');
      return;
    }
    setDiscovering(true);
    const params = new URLSearchParams({
      accountType,
      accountLogin: accountLogin.trim(),
    });
    const res = await apiRequest<{ projects: GithubProjectSummary[]; rateRemaining: number | null }>(
      `/integrations/github/projects?${params.toString()}`,
      { headers: { 'x-github-token': token.trim() }, isWrite: false },
    );
    setDiscovering(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? 'Failed to fetch GitHub Projects v2.');
      return;
    }
    setDiscovered(res.data.projects);
    setRateRemaining(res.data.rateRemaining);
    if (res.data.projects.length === 0) {
      setError('No GitHub Projects v2 found for this account/token.');
    } else {
      setSelectedGhId(res.data.projects[0].nodeId);
      if (!targetProjectId && visibleProjects[0]) setTargetProjectId(visibleProjects[0].id);
    }
  };

  const buildLoginUserMap = (): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const r of loginRows) {
      if (r.login.trim() && r.userId) map[r.login.trim()] = r.userId;
    }
    return map;
  };

  const handleImport = async (previewOnly: boolean) => {
    setError(null);
    if (!selectedGhProject || !targetProjectId || !token.trim()) {
      setError('Select a GitHub project, target Planner project, and enter a valid token.');
      return;
    }
    setBusy(true);
    const res = await apiRequest<{
      preview?: boolean;
      count?: number;
      items?: GithubPreviewItem[];
      rateRemaining?: number | null;
      stats?: { created: number; updated: number; archived: number; deleted: number; unchanged: number };
    }>('/integrations/github/import', {
      method: 'POST',
      body: {
        accountType,
        accountLogin: accountLogin.trim(),
        projectNodeId: selectedGhProject.nodeId,
        projectNumber: selectedGhProject.number,
        projectTitle: selectedGhProject.title,
        targetProjectId,
        token: token.trim(),
        statusColumnMap: statusMap,
        loginUserMap: buildLoginUserMap(),
        previewOnly,
      },
      isWrite: !previewOnly,
    });
    setBusy(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? 'GitHub import failed.');
      return;
    }
    if (previewOnly) {
      setPreviewItems(res.data.items ?? []);
      setPreviewTotal(res.data.count ?? 0);
      if (typeof res.data.rateRemaining === 'number') setRateRemaining(res.data.rateRemaining);
      return;
    }
    const s = res.data.stats;
    notify(
      `Imported "${selectedGhProject.title}" (${s?.created ?? 0} created, ${s?.updated ?? 0} updated, ${s?.unchanged ?? 0} unchanged).`,
      'success',
    );
    setPreviewItems(null);
    setToken('');
    await loadIntegrations();
    await refreshFromBackend();
  };

  const handleSyncNow = async (integrationId: string) => {
    setSyncingId(integrationId);
    setError(null);
    const res = await apiRequest<{
      stats: { created: number; updated: number; archived: number; deleted: number; unchanged: number };
    }>('/integrations/github/sync', {
      method: 'POST',
      body: { integrationId },
    });
    setSyncingId(null);
    if (!res.ok || !res.data) {
      setError(res.error ?? 'Sync failed.');
      notify(res.error ?? 'GitHub sync failed.', 'error');
      await loadIntegrations();
      return;
    }
    const s = res.data.stats;
    notify(
      `Synced (${s.created} new, ${s.updated} updated, ${s.unchanged ?? 0} unchanged, ${s.archived} archived, ${s.deleted} deleted).`,
      'success',
    );
    await loadIntegrations();
    await refreshFromBackend();
  };

  const confirmDisconnect = async () => {
    if (!disconnectTarget) return;
    const id = disconnectTarget.id;
    setDisconnectTarget(null);
    const res = await apiRequest(`/integrations/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      notify(res.error ?? 'Failed to disconnect integration.', 'error');
      return;
    }
    notify('GitHub integration disconnected and token purged.', 'info');
    await loadIntegrations();
  };

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-1.5">
            <GitBranch className="w-4 h-4 text-indigo-500" /> Connect GitHub Projects (v2)
          </h2>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
            Read-only one-way sync into Planner Kanban boards. Tokens are encrypted server-side (AES-256-GCM) and never stored in the browser.
          </p>
        </div>
        <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
          One-Way Read-Only
        </span>
      </div>

      {!canSettings ? (
        <div className="text-[11px] text-amber-600 flex items-center gap-1">
          <Lock className="w-3.5 h-3.5" /> Read-only. Requires Org Admin to connect or sync GitHub Projects.
        </div>
      ) : (
        <>
          {/* Mode guidance */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAccountType('organization')}
              className={`text-left rounded-lg border p-2.5 transition ${
                accountType === 'organization'
                  ? 'border-indigo-500 bg-indigo-500/5'
                  : 'border-[var(--border)] hover:bg-[var(--surface-muted)]/50'
              }`}
            >
              <div className="font-semibold">Organization Account</div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Use a GitHub App with <code className="font-mono">Organization projects</code> read permission &amp; webhooks (<code className="font-mono">projects_v2_item</code>, <code className="font-mono">issues</code>).
              </div>
            </button>
            <button
              type="button"
              onClick={() => setAccountType('personal')}
              className={`text-left rounded-lg border p-2.5 transition ${
                accountType === 'personal'
                  ? 'border-indigo-500 bg-indigo-500/5'
                  : 'border-[var(--border)] hover:bg-[var(--surface-muted)]/50'
              }`}
            >
              <div className="font-semibold">Personal Account</div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                GitHub Apps cannot access personal boards. Use an OAuth/PAT token with <code className="font-mono">read:project</code> scope and manual/scheduled polling.
              </div>
            </button>
          </div>

          {/* Discovery Inputs */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <div>
              <label htmlFor="gh-login" className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                {accountType === 'organization' ? 'Organization Login' : 'GitHub Username'}
              </label>
              <input
                id="gh-login"
                value={accountLogin}
                onChange={(e) => setAccountLogin(e.target.value)}
                placeholder={accountType === 'organization' ? 'e.g. acme-org' : 'e.g. octocat'}
                className="w-full px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)]"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="gh-token" className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                Access Token ({accountType === 'organization' ? 'GitHub App / Org token' : 'read:project'})
              </label>
              <div className="flex gap-2">
                <input
                  id="gh-token"
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="ghp_... or ghs_..."
                  autoComplete="off"
                  className="flex-1 px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] font-mono"
                />
                <button
                  type="button"
                  disabled={discovering}
                  onClick={handleDiscover}
                  className="px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Search className="w-3.5 h-3.5" />
                  {discovering ? 'Loading…' : 'Load Projects'}
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div role="alert" className="rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 px-3 py-2 text-[11px]">
              {error}
            </div>
          )}

          {/* Selection & Mapping */}
          {discovered.length > 0 && (
            <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">Select Project &amp; Field Mapping</span>
                {rateRemaining !== null && (
                  <span className="text-[10px] font-mono text-[var(--text-muted)]">
                    API Rate Remaining: {rateRemaining}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <div>
                  <label htmlFor="gh-project-select" className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                    GitHub Project (v2)
                  </label>
                  <select
                    id="gh-project-select"
                    value={selectedGhId}
                    onChange={(e) => setSelectedGhId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)]"
                  >
                    {discovered.map((p) => (
                      <option key={p.nodeId} value={p.nodeId}>
                        #{p.number} — {p.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="planner-project-select" className="block text-[11px] font-medium text-[var(--text-muted)] mb-1">
                    Target Planner Project
                  </label>
                  <select
                    id="planner-project-select"
                    value={targetProjectId}
                    onChange={(e) => setTargetProjectId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)]"
                  >
                    {visibleProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Status -> Column mapping */}
              {selectedGhProject && targetBoard && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[var(--text-muted)]">
                    Map GitHub Status Options → Board Columns
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {selectedGhProject.statusOptions.map((opt) => (
                      <div key={opt} className="flex items-center gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1">
                        <span className="text-[11px] font-mono truncate flex-1">{opt}</span>
                        <span className="text-[var(--text-muted)]">→</span>
                        <select
                          aria-label={`Map status ${opt}`}
                          value={statusMap[opt] ?? ''}
                          onChange={(e) => setStatusMap((prev) => ({ ...prev, [opt]: e.target.value }))}
                          className="text-[11px] px-1.5 py-0.5 rounded border border-[var(--border)] bg-[var(--bg)]"
                        >
                          {targetBoard.columns.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Login -> User mapping */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Map GitHub Logins → Planner Users (optional)
                  </span>
                  <button
                    type="button"
                    onClick={() => setLoginRows((r) => [...r, { login: '', userId: state.users[0]?.id ?? '' }])}
                    className="text-[11px] text-indigo-600 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" /> Add Mapping
                  </button>
                </div>
                {loginRows.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      value={row.login}
                      onChange={(e) =>
                        setLoginRows((prev) => prev.map((r, i) => (i === idx ? { ...r, login: e.target.value } : r)))
                      }
                      placeholder="github-login"
                      className="flex-1 px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)] font-mono"
                    />
                    <span className="text-[var(--text-muted)]">→</span>
                    <select
                      aria-label={`Planner user for row ${idx + 1}`}
                      value={row.userId}
                      onChange={(e) =>
                        setLoginRows((prev) => prev.map((r, i) => (i === idx ? { ...r, userId: e.target.value } : r)))
                      }
                      className="flex-1 px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)]"
                    >
                      {state.users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.fullName} ({u.email})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label="Remove login mapping"
                      onClick={() => setLoginRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 rounded hover:bg-[var(--surface-muted)] text-[var(--text-muted)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleImport(true)}
                  className="px-3 py-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-muted)] font-medium disabled:opacity-50"
                >
                  Preview Items
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleImport(false)}
                  className="px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-medium disabled:opacity-50"
                >
                  {busy ? 'Importing…' : 'Import (One-Way Read-Only)'}
                </button>
              </div>

              {previewItems && (
                <div className="rounded-md border border-[var(--border)] bg-[var(--surface)] p-2.5 space-y-1.5 max-h-56 overflow-y-auto">
                  <div className="text-[11px] font-semibold">
                    Preview: showing {previewItems.length} of {previewTotal} item(s)
                  </div>
                  {previewItems.map((it) => (
                    <div key={it.nodeId} className="flex items-center justify-between gap-2 text-[11px] py-1 border-t border-[var(--border)]/60">
                      <span className="truncate font-medium">{it.title}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--surface-muted)] font-mono">
                          {it.contentType}
                        </span>
                        {it.repoIsPrivate && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                            private
                          </span>
                        )}
                        {it.isArchived && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-500/15 text-[var(--text-muted)]">
                            archived
                          </span>
                        )}
                        <span className="text-[10px] text-[var(--text-muted)]">{it.status ?? 'No Status'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Connected Integrations List */}
          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              Connected GitHub Integrations ({integrations.length})
            </div>
            {loadingList ? (
              <div className="text-[11px] text-[var(--text-muted)]">Loading integrations…</div>
            ) : integrations.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border)] p-3 text-[11px] text-[var(--text-muted)]">
                No GitHub Projects connected yet.
              </div>
            ) : (
              integrations.map((intg) => (
                <div
                  key={intg.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] p-2.5"
                >
                  <div className="min-w-0">
                    <div className="font-semibold flex items-center gap-1.5">
                      <span>{intg.projectTitle ?? intg.accountLogin}</span>
                      <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-[var(--surface-muted)]">
                        {intg.accountType}
                      </span>
                      <span
                        className={`text-[9px] uppercase px-1.5 py-0.5 rounded ${
                          intg.status === 'active'
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {intg.status}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] font-mono mt-0.5">
                      @{intg.accountLogin} · {intg.syncMode}
                      {intg.lastSyncedAt ? ` · Last synced ${new Date(intg.lastSyncedAt).toLocaleString()}` : ''}
                    </div>
                    {intg.lastError && <div className="text-[10px] text-rose-600 mt-0.5">{intg.lastError}</div>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={syncingId === intg.id}
                      onClick={() => handleSyncNow(intg.id)}
                      className="px-2.5 py-1 rounded border border-[var(--border)] hover:bg-[var(--surface-muted)] flex items-center gap-1 text-[11px] disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${syncingId === intg.id ? 'animate-spin' : ''}`} />
                      Sync Now
                    </button>
                    <button
                      type="button"
                      aria-label={`Disconnect ${intg.projectTitle ?? intg.accountLogin}`}
                      onClick={() => setDisconnectTarget(intg)}
                      className="p-1.5 rounded border border-[var(--border)] hover:bg-rose-500/10 hover:text-rose-600 text-[var(--text-muted)]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={Boolean(disconnectTarget)}
        title="Disconnect GitHub Integration?"
        description={
          <>
            Disconnect <strong>{disconnectTarget?.projectTitle ?? disconnectTarget?.accountLogin}</strong> and purge its encrypted access token? Previously imported tasks remain on your board.
          </>
        }
        confirmLabel="Disconnect"
        destructive
        onConfirm={confirmDisconnect}
        onCancel={() => setDisconnectTarget(null)}
      />
    </section>
  );
}
