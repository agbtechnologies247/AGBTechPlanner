const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export async function checkBackendHealth(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${API_BASE}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

export async function syncMoveTask(params: {
  userId: string;
  taskId: string;
  targetColumnId: string;
  prevRank?: string | null;
  nextRank?: string | null;
  expectedVersion: number;
}): Promise<{ ok: boolean; status: number; reason?: string }> {
  try {
    const idempotencyKey = `move-${params.taskId}-${Date.now()}`;
    const res = await fetch(`${API_BASE}/tasks/${params.taskId}/move`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-demo-user-id': params.userId,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        targetColumnId: params.targetColumnId,
        prevRank: params.prevRank ?? null,
        nextRank: params.nextRank ?? null,
        expectedVersion: params.expectedVersion,
      }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: false, status: res.status, reason: data.reason || data.message || 'Sync rejected' };
    }
    return { ok: true, status: res.status };
  } catch {
    // Backend offline: stay in local-first mode seamlessly
    return { ok: true, status: 0 };
  }
}

export interface AuthSessionInfo {
  authenticated: boolean;
  demoMode?: boolean;
  googleConfigured: boolean;
  googleOneTapConfigured?: boolean;
  googleClientId?: string | null;
  allowedEmailDomains?: string[];
  user: {
    id: string;
    email: string;
    fullName: string;
    initials: string;
    avatarUrl: string | null;
    defaultRole: string;
    isGuest?: boolean;
    isSuperAdmin?: boolean;
    organizationId: string;
    emailVerified: boolean;
    googleLinked: boolean;
  } | null;
}

export async function verifyGoogleCredential(
  idToken: string,
): Promise<{ ok: boolean; outcome?: string; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/auth/google/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ idToken }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: data.message || data.error || 'Google sign-in verification failed.',
      };
    }
    return { ok: true, outcome: data.outcome };
  } catch {
    return {
      ok: false,
      error: 'Unable to reach the authentication server. Ensure the backend is running.',
    };
  }
}

export async function fetchAuthSession(): Promise<AuthSessionInfo | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${API_BASE}/auth/me`, {
      credentials: 'include',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as AuthSessionInfo;
  } catch {
    return null;
  }
}

export async function logoutSession(): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export { API_BASE };
