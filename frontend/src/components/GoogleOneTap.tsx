'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { fetchAuthSession, verifyGoogleCredential } from '@/lib/apiClient';

const ENV_GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';

interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
}

declare global {
  interface Window {
    handleCredentialResponse?: (response: GoogleCredentialResponse) => void;
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (response: GoogleCredentialResponse) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              type?: 'standard' | 'icon';
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill';
              width?: number;
            },
          ) => void;
          prompt: () => void;
          cancel: () => void;
        };
      };
    };
  }
}

function safeNextPath(raw: string): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) {
    return '/';
  }
  return raw;
}

/**
 * Google Identity Services (GIS) One Tap + auto_select + standard Sign-In button.
 * Sends the Google ID token (`response.credential`) to the backend `/api/v1/auth/google/token`
 * for RS256 JWKS verification, auto-signup / account linking, and HttpOnly session issuance.
 */
export function GoogleOneTap({
  redirectTo = '/',
  buttonText = 'continue_with',
  autoSelect = true,
  onError,
}: {
  redirectTo?: string;
  buttonText?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  autoSelect?: boolean;
  onError?: (msg: string) => void;
}) {
  const buttonContainerRef = useRef<HTMLDivElement | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [clientId, setClientId] = useState(ENV_GOOGLE_CLIENT_ID);

  useEffect(() => {
    if (ENV_GOOGLE_CLIENT_ID) return;
    fetchAuthSession().then((sess) => {
      if (sess?.googleClientId) setClientId(sess.googleClientId);
    });
  }, []);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setInterval> | undefined;

    const handleCredentialResponse = async (response: GoogleCredentialResponse) => {
      if (!response?.credential) {
        onError?.('Google did not return a credential token. Please try again.');
        return;
      }
      setVerifying(true);
      const result = await verifyGoogleCredential(response.credential);
      if (cancelled) return;

      if (!result.ok) {
        setVerifying(false);
        onError?.(result.error ?? 'Google verification failed.');
        return;
      }

      const dest = safeNextPath(redirectTo);
      const targetUrl =
        result.outcome === 'created_new'
          ? `${dest}${dest.includes('?') ? '&' : '?'}welcome=1`
          : dest;
      window.location.assign(targetUrl);
    };

    // Expose global callback matching `data-callback="handleCredentialResponse"`
    window.handleCredentialResponse = handleCredentialResponse;

    const initGsi = () => {
      const gsi = window.google?.accounts?.id;
      if (!gsi) return false;

      gsi.initialize({
        client_id: clientId,
        callback: handleCredentialResponse,
        auto_select: autoSelect,
        cancel_on_tap_outside: true,
      });

      if (buttonContainerRef.current) {
        buttonContainerRef.current.innerHTML = '';
        gsi.renderButton(buttonContainerRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: buttonText,
          shape: 'rectangular',
          width: 360,
        });
      }

      gsi.prompt();
      return true;
    };

    if (!initGsi()) {
      let attempts = 0;
      retryTimer = setInterval(() => {
        attempts += 1;
        if (initGsi() || attempts >= 25) {
          if (retryTimer) clearInterval(retryTimer);
        }
      }, 200);
    }

    return () => {
      cancelled = true;
      if (retryTimer) clearInterval(retryTimer);
      try {
        window.google?.accounts?.id?.cancel();
      } catch {
        // ignore cleanup failures
      }
    };
  }, [clientId, redirectTo, buttonText, autoSelect, onError]);

  if (!clientId) {
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300 text-center">
        Google Sign-In is not configured yet.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Declarative GIS markup for auto sign-up / One Tap */}
      <div
        id="g_id_onload"
        data-client_id={clientId}
        data-callback="handleCredentialResponse"
        data-auto_select={autoSelect ? 'true' : 'false'}
      />

      {verifying ? (
        <div className="w-full h-10 rounded-lg border border-indigo-500/30 bg-indigo-500/5 text-xs font-medium text-indigo-700 dark:text-indigo-300 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Verifying Google account &amp; starting session…
        </div>
      ) : (
        <div
          ref={buttonContainerRef}
          className="g_id_signin flex justify-center min-h-[40px]"
          data-type="standard"
        />
      )}
    </div>
  );
}
