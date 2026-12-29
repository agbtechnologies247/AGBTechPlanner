'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { GoogleAuthButton } from '@/components/GoogleAuthButton';
import { GoogleOneTap } from '@/components/GoogleOneTap';

const ERROR_MESSAGES: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled. You can try again whenever you are ready.',
  invalid_state: 'Your sign-in session expired or failed CSRF verification. Please try again.',
  domain_restricted: 'This email domain is not authorized for this workspace.',
  verification_failed: 'We could not verify your Google identity token. Please try again.',
  google_not_configured:
    'Google OAuth is not yet configured on the backend. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI in backend/.env.',
  oauth_error: 'Google returned an unexpected authentication error. Please try again.',
};

function LoginForm() {
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/';
  const queryError = searchParams.get('error');
  const signedOut = searchParams.get('logged_out') === '1';

  const [emailHint, setEmailHint] = useState('');
  const [clientError, setClientError] = useState<string | null>(null);

  const errorText = clientError ?? (queryError ? ERROR_MESSAGES[queryError] ?? ERROR_MESSAGES.oauth_error : null);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 mx-auto rounded-xl bg-indigo-600 text-white font-bold text-sm flex items-center justify-center shadow-sm">
            AG
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Sign in to AGBTech Planner</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Portfolio management, dual-tier Kanban, and enterprise RBAC governance.
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm space-y-4">
          {signedOut && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>You have been signed out and your session cookie was revoked.</span>
            </div>
          )}

          {errorText && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorText}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-[var(--text-muted)]">
              Work email (optional Google hint)
            </label>
            <input
              type="email"
              value={emailHint}
              onChange={(e) => setEmailHint(e.target.value)}
              placeholder="name@company.com"
              className="w-full h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          <GoogleOneTap
            redirectTo={nextPath}
            buttonText="signin_with"
            autoSelect
            onError={(msg) => setClientError(msg)}
          />

          <div className="relative flex items-center py-0.5">
            <div className="flex-1 border-t border-[var(--border)]" />
            <span className="px-2 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">or redirect flow</span>
            <div className="flex-1 border-t border-[var(--border)]" />
          </div>

          <GoogleAuthButton
            label="Continue with Google (PKCE Redirect)"
            redirectTo={nextPath}
            loginHint={emailHint}
            onError={(msg) => setClientError(msg)}
          />

          <div className="pt-3 border-t border-[var(--border)] space-y-1.5 text-[11px] text-[var(--text-muted)]">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>OAuth 2.0 + OIDC Authorization Code Flow with PKCE (S256), state &amp; nonce</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
              <span>HTTP-only, Secure, SameSite session cookies (never stored in localStorage)</span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-[var(--text-muted)] px-1">
          <Link href="/" className="hover:text-[var(--text)] inline-flex items-center gap-1">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Demo Workspace
          </Link>
          <span>
            New here?{' '}
            <Link href={`/signup?next=${encodeURIComponent(nextPath)}`} className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
              Create account
            </Link>
          </span>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--bg)]" />}>
      <LoginForm />
    </Suspense>
  );
}
