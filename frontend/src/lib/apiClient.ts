const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export type SyncState = 'idle' | 'syncing' | 'synced' | 'error' | 'offline';

export interface ApiResult<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

type SyncListener = (state: SyncState, detail?: string) => void;
const syncListeners = new Set<SyncListener>();

export function subscribeSyncState(listener: SyncListener): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

function emitSyncState(state: SyncState, detail?: string) {
  for (const l of syncListeners) l(state, detail);
}

export async function apiRequest<T = unknown>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    headers?: Record<string, string>;
    idempotencyKey?: string;
    isWrite?: boolean;
  } = {},
): Promise<ApiResult<T>> {
  const method = options.method ?? 'GET';
  const isWrite = options.isWrite ?? method !== 'GET';

  if (isWrite) emitSyncState('syncing');

  try {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (json as { reason?: string; message?: string; error?: string }).reason
        || (json as { message?: string }).message
        || (json as { error?: string }).error
        || `Request failed (${res.status})`;
      if (isWrite) emitSyncState('error', msg);
      return { ok: false, status: res.status, error: msg };
    }

    if (isWrite) emitSyncState('synced');
    return { ok: true, status: res.status, data: json as T };
  } catch {
    if (isWrite) emitSyncState('offline', 'Network unreachable');
    return { ok: false, status: 0, error: 'Unable to reach backend API' };
  }
}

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

export async function fetchAuthSession(): Promise<AuthSessionInfo | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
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

export async function verifyGoogleCredential(
  idToken: string,
): Promise<{ ok: boolean; outcome?: string; error?: string }> {
  const res = await apiRequest<{ outcome?: string }>('/auth/google/token', {
    method: 'POST',
    body: { idToken },
    isWrite: false,
  });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, outcome: res.data?.outcome };
}

export async function logoutSession(): Promise<boolean> {
  const res = await apiRequest('/auth/logout', { method: 'POST', isWrite: false });
  return res.ok;
}

export async function syncMoveTask(params: {
  taskId: string;
  targetColumnId: string;
  prevRank?: string | null;
  nextRank?: string | null;
  expectedVersion: number;
}): Promise<ApiResult> {
  return apiRequest(`/tasks/${params.taskId}/move`, {
    method: 'POST',
    idempotencyKey: `move-${params.taskId}-${Date.now()}`,
    body: {
      targetColumnId: params.targetColumnId,
      prevRank: params.prevRank ?? null,
      nextRank: params.nextRank ?? null,
      expectedVersion: params.expectedVersion,
    },
  });
}

export { API_BASE };
