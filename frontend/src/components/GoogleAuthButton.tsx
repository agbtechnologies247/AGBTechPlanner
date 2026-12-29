'use client';

import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { API_BASE } from '@/lib/apiClient';

function GoogleGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.57-5.17 3.57-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.18 7.18 0 0 1 4.9 12c0-.79.14-1.57.37-2.29V6.62H1.29A11.97 11.97 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function GoogleAuthButton({
  label = 'Continue with Google',
  redirectTo = '/',
  loginHint,
  onError,
}: {
  label?: string;
  redirectTo?: string;
  loginHint?: string;
  onError?: (msg: string) => void;
}) {
  const [loading, setLoading] = useState(false);

  const handleClick = async () => {
    setLoading(true);
    try {
      // Check backend readiness first so offline / unconfigured environments fail gracefully in-page
      const res = await fetch(`${API_BASE}/auth/me`, { credentials: 'include' });
      if (res.ok) {
        const data = (await res.json()) as { googleConfigured?: boolean };
        if (!data.googleConfigured) {
          setLoading(false);
          onError?.(
            'Google OAuth is not configured on the backend yet. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI in backend/.env.',
          );
          return;
        }
      }
      const startUrl = new URL(`${API_BASE}/auth/google/start`);
      startUrl.searchParams.set('redirect', redirectTo || '/');
      if (loginHint?.trim()) {
        startUrl.searchParams.set('login_hint', loginHint.trim());
      }
      window.location.assign(startUrl.toString());
    } catch {
      setLoading(false);
      onError?.('Unable to reach the authentication server at localhost:4000. Ensure the backend is running.');
    }
  };

  return (
    <button
      type="button"
      disabled={loading}
      onClick={handleClick}
      className="w-full h-10 px-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#161c2a] hover:bg-slate-50 dark:hover:bg-[#1d2538] text-slate-900 dark:text-slate-100 text-sm font-medium flex items-center justify-center gap-2.5 shadow-xs transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
    >
      {loading ? (
        <>
          <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
          Redirecting to Google…
        </>
      ) : (
        <>
          <GoogleGlyph className="w-4 h-4 shrink-0" />
          {label}
        </>
      )}
    </button>
  );
}
