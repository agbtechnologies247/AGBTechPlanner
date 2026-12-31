import crypto from 'node:crypto';

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Generates a short-lived RS256 GitHub App JWT (max 10 minutes per GitHub docs)
 * used to exchange for an organization installation access token.
 */
export function signGithubAppJwt(params: {
  appId: string;
  privateKeyPem: string;
  nowSec?: number;
}): string {
  const now = params.nowSec ?? Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      iat: now - 60,
      exp: now + 9 * 60,
      iss: params.appId,
    }),
  );
  const unsigned = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), params.privateKeyPem);
  return `${unsigned}.${base64url(sig)}`;
}

/**
 * Exchanges a GitHub App JWT for a scoped installation access token (organization boards).
 */
export async function fetchGithubInstallationToken(params: {
  appId: string;
  privateKeyPem: string;
  installationId: string | number;
}): Promise<{ token: string; expiresAt: string }> {
  const jwt = signGithubAppJwt({ appId: params.appId, privateKeyPem: params.privateKeyPem });
  const res = await fetch(
    `https://api.github.com/app/installations/${params.installationId}/access_tokens`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'AGBTech-Planner',
      },
    },
  );
  if (!res.ok) {
    throw new Error(`GitHub installation token error (${res.status})`);
  }
  const json = (await res.json()) as { token: string; expires_at: string };
  return { token: json.token, expiresAt: json.expires_at };
}

/**
 * Builds the GitHub OAuth authorization URL for personal project boards (`read:project` scope only).
 */
export function buildGithubPersonalOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', 'read:project');
  url.searchParams.set('state', params.state);
  return url.toString();
}
