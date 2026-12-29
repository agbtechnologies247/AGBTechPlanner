'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, Check } from 'lucide-react';
import { GoogleAuthButton } from '@/components/GoogleAuthButton';
import { GoogleOneTap } from '@/components/GoogleOneTap';

function SignupForm() {
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/';
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 mx-auto rounded-xl bg-indigo-600 text-white font-bold text-sm flex items-center justify-center shadow-sm">
            AG
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Create your workspace</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Sign up with Google to auto-link your verified email or spin up a default organization.
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-sm space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <GoogleOneTap
            redirectTo={nextPath}
            buttonText="signup_with"
            autoSelect
            onError={(msg) => setError(msg)}
          />

          <div className="relative flex items-center py-0.5">
            <div className="flex-1 border-t border-[var(--border)]" />
            <span className="px-2 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">or redirect flow</span>
            <div className="flex-1 border-t border-[var(--border)]" />
          </div>

          <GoogleAuthButton
            label="Continue with Google (PKCE Redirect)"
            redirectTo={nextPath}
            onError={(msg) => setError(msg)}
          />

          <ul className="pt-3 border-t border-[var(--border)] space-y-2 text-xs text-[var(--text-muted)]">
            {[
              'Auto-links to existing accounts with matching verified email',
              'Provisions default tenant & Org Admin binding for new signups',
              'Supports workspace-level Google Workspace domain restrictions',
              'Full immutable audit log of every sign-in, link, and revocation',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <p className="text-[10px] text-[var(--text-muted)] text-center leading-relaxed">
            By continuing, you agree to our tenant security policy. Client secrets stay strictly on the server.
          </p>
        </div>

        <div className="flex items-center justify-between text-xs text-[var(--text-muted)] px-1">
          <Link href="/" className="hover:text-[var(--text)] inline-flex items-center gap-1">
            <ArrowLeft className="w-3.5 h-3.5" /> Demo Workspace
          </Link>
          <span>
            Already have an account?{' '}
            <Link href={`/login?next=${encodeURIComponent(nextPath)}`} className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
              Sign in
            </Link>
          </span>
        </div>
      </div>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--bg)]" />}>
      <SignupForm />
    </Suspense>
  );
}
