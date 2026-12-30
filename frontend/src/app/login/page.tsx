'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle2 } from 'lucide-react';
import { GoogleOneTap } from '@/components/GoogleOneTap';

const ERROR_MESSAGES: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled. You can try again whenever you are ready.',
  invalid_state: 'Your sign-in session expired. Please try again.',
  domain_restricted: 'This email domain is not authorized for this workspace.',
  signup_restricted: 'Sign-up is restricted to invited accounts or approved corporate domains.',
  verification_failed: 'We could not verify your Google identity. Please try again.',
  google_not_configured: 'Google Sign-In is not configured on the backend yet.',
  oauth_error: 'Google returned an unexpected sign-in error. Please try again.',
};

function LoginForm() {
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/';
  const queryError = searchParams.get('error');
  const signedOut = searchParams.get('logged_out') === '1';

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
              <span>You have been signed out successfully.</span>
            </div>
          )}

          {errorText && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorText}</span>
            </div>
          )}

          <GoogleOneTap
            redirectTo={nextPath}
            buttonText="signin_with"
            autoSelect
            onError={(msg) => setClientError(msg)}
          />

          <p className="text-[11px] text-[var(--text-muted)] text-center leading-relaxed">
            New accounts start with <span className="font-medium text-[var(--text)]">Guest</span> access until an Admin grants permissions.
          </p>
        </div>

        <div className="flex items-center justify-between text-xs text-[var(--text-muted)] px-1">
          <Link href="/" className="hover:text-[var(--text)] inline-flex items-center gap-1">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Workspace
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
