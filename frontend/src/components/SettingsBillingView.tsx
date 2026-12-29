'use client';

import React, { useState } from 'react';
import { CreditCard, GitBranch, KeyRound, Lock, Server, ShieldCheck, Webhook } from 'lucide-react';
import { usePlanner } from '@/lib/store';

export function SettingsBillingView() {
  const { state, can, toggleSso, addWebhook } = usePlanner();
  const [whName, setWhName] = useState('');
  const [whUrl, setWhUrl] = useState('');

  const canSettings = can('org:manage_settings', { orgId: state.organization.id }).allowed;
  const sub = state.subscription;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Tenant Settings, Billing & Deployment</h1>
        <p className="text-xs text-[var(--text-muted)]">
          SSO/OIDC controls, SaaS plan entitlements, outbound webhooks, VeraCrypt encryption status, and CI/CD pipeline metadata.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Subscription & Entitlements */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-indigo-500" /> Entitlements
            </span>
            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
              {sub.planTier}
            </span>
          </div>
          {[
            { label: 'Seats', used: state.users.length, max: sub.seatLimit },
            { label: 'Kanban Boards', used: state.boards.length, max: sub.boardLimit },
            { label: 'AI Credits', used: sub.aiCreditsUsed, max: sub.aiCreditLimit },
          ].map((m) => (
            <div key={m.label} className="text-[11px]">
              <div className="flex justify-between tabular-nums mb-1">
                <span className="text-[var(--text-muted)]">{m.label}</span>
                <span className="font-mono">{m.used.toLocaleString()} / {m.max.toLocaleString()}</span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--surface-muted)] overflow-hidden">
                <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${Math.min(100, (m.used / m.max) * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>

        {/* VeraCrypt Encryption */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-500" /> Encryption at Rest
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              VeraCrypt
            </span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
            PostgreSQL PGDATA & automated WAL backups are staged on an AES-256-XTS VeraCrypt volume mounted at{' '}
            <code className="font-mono text-[10px]">/mnt/secure-pgdata</code>. Runbook stored in{' '}
            <code className="font-mono text-[10px]">infra/veracrypt/</code>.
          </p>
          <div className="pt-1 flex items-center gap-1.5 text-[11px] font-mono text-[var(--text-muted)]">
            <Server className="w-3.5 h-3.5" /> Backend VPS: 147.79.67.234
          </div>
        </div>

        {/* CI/CD Metadata */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5">
              <GitBranch className="w-4 h-4 text-indigo-500" /> CI/CD Pipeline
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400">
              GitHub Actions
            </span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
            Configured in <code className="font-mono text-[10px]">.github/workflows/ci-cd.yml</code> for{' '}
            <span className="font-medium text-[var(--text)]">agbtechnologies247/AGBTechPlanner</span>. Runs typecheck, RBAC tests, builds, migrations, and SSH deploy using GitHub Secrets.
          </p>
        </div>
      </div>

      {/* SSO & Webhooks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-indigo-500" /> SSO / OIDC Tenant Security
            </span>
            <button
              disabled={!canSettings}
              onClick={toggleSso}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border disabled:opacity-50 ${
                state.organization.ssoEnforced
                  ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/30'
                  : 'bg-[var(--surface-muted)] text-[var(--text-muted)] border-[var(--border)]'
              }`}
            >
              {state.organization.ssoEnforced ? 'SSO Enforced' : 'SSO Optional'}
            </button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            Supports SAML 2.0 / OIDC identity providers (Okta, Entra ID, Google Workspace) with automatic JWT org scoping for PostgreSQL Row-Level Security.
          </p>
          {!canSettings && (
            <div className="text-[11px] text-amber-600 flex items-center gap-1">
              <Lock className="w-3.5 h-3.5" /> Read-only. Requires Org Admin to modify tenant settings.
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
          <span className="text-sm font-semibold flex items-center gap-1.5">
            <Webhook className="w-4 h-4 text-indigo-500" /> Outbound Webhooks (Outbox Pattern)
          </span>
          <div className="space-y-1.5">
            {state.webhooks.map((wh) => (
              <div key={wh.id} className="rounded-lg border border-[var(--border)] p-2.5">
                <div className="font-semibold">{wh.name}</div>
                <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">{wh.targetUrl}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {wh.events.map((ev) => (
                    <span key={ev} className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[var(--surface-muted)]">{ev}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {canSettings && (
            <div className="flex gap-2">
              <input value={whName} onChange={(e) => setWhName(e.target.value)} placeholder="Name" className="w-1/3 px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
              <input value={whUrl} onChange={(e) => setWhUrl(e.target.value)} placeholder="https://..." className="flex-1 px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
              <button
                onClick={() => {
                  if (!whName.trim() || !whUrl.trim()) return;
                  addWebhook(whName.trim(), whUrl.trim(), ['card.moved', 'wip.exceeded']);
                  setWhName('');
                  setWhUrl('');
                }}
                className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium"
              >
                Add
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
