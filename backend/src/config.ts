import dotenv from 'dotenv';

dotenv.config();

export const config = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3000',
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:3000',
  dbDriver: (process.env.DB_DRIVER ?? 'memory') as 'postgres' | 'memory',
  databaseUrl: process.env.DATABASE_URL ?? '',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-secret-change-in-production',
  webhookSecret: process.env.WEBHOOK_SIGNING_SECRET ?? 'dev-webhook-secret',
  rateLimitMaxPerMin: Number(process.env.RATE_LIMIT_MAX_PER_MIN ?? 240),
  veracryptDataMount: process.env.VERACRYPT_DATA_MOUNT ?? '/mnt/secure-pgdata',

  // Google OAuth 2.0 / OIDC (NEVER expose GOOGLE_CLIENT_SECRET to frontend)
  googleClientId:
    process.env.GOOGLE_CLIENT_ID ??
    '762952675319-ij3n545g5ql7779ggf85vkqvihd5jat6.apps.googleusercontent.com',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  googleRedirectUri: process.env.GOOGLE_REDIRECT_URI ?? 'http://localhost:4000/api/v1/auth/google/callback',

  // Session cookie configuration
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? 'agbtech_session',
  sessionTtlMs: Number(process.env.SESSION_TTL_DAYS ?? 7) * 24 * 60 * 60 * 1000,
  cookieDomain: process.env.COOKIE_DOMAIN || undefined,
  // Optional global domain allow-list (comma-separated, e.g. "agbtech.in,example.com")
  allowedEmailDomains: (process.env.ALLOWED_EMAIL_DOMAINS ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean),
  // Super Admin emails always receive full org_admin access on Google sign-in
  superAdminEmails: (process.env.SUPER_ADMIN_EMAILS ?? 'shubhampardhi24@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
};

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return config.superAdminEmails.includes(email.trim().toLowerCase());
}

export function isGoogleAuthConfigured(): boolean {
  return Boolean(config.googleClientId && config.googleClientSecret && config.googleRedirectUri);
}

/**
 * GIS One Tap / ID-token verification only requires the public GOOGLE_CLIENT_ID
 * (signature is verified cryptographically via Google's public RS256 JWKS).
 */
export function isGoogleOneTapConfigured(): boolean {
  return Boolean(config.googleClientId);
}
