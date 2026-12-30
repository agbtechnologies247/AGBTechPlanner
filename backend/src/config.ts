import dotenv from 'dotenv';

dotenv.config();

const DEV_JWT_DEFAULT = 'dev-only-secret-change-in-production';
const DEV_WEBHOOK_DEFAULT = 'dev-webhook-secret';

function parseCsvLower(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

export interface RuntimeConfig {
  port: number;
  nodeEnv: string;
  isProd: boolean;
  demoMode: boolean;
  corsOrigin: string;
  frontendUrl: string;
  dbDriver: 'postgres' | 'memory';
  databaseUrl: string;
  jwtSecret: string;
  webhookSecret: string;
  tokenEncryptionKey: string;
  githubWebhookSecret: string;
  rateLimitMaxPerMin: number;
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
  sessionCookieName: string;
  sessionTtlMs: number;
  cookieDomain?: string;
  allowedEmailDomains: string[];
  invitedEmails: string[];
  allowOpenSignup: boolean;
  superAdminEmails: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const isProd = nodeEnv === 'production';
  const demoMode = env.DEMO_MODE === 'true' && !isProd;

  return {
    port: Number(env.PORT ?? 4000),
    nodeEnv,
    isProd,
    demoMode,
    corsOrigin: env.CORS_ORIGIN ?? 'http://localhost:3000',
    frontendUrl: env.FRONTEND_URL ?? 'http://localhost:3000',
    dbDriver: (env.DB_DRIVER ?? 'memory') as 'postgres' | 'memory',
    databaseUrl: env.DATABASE_URL ?? '',
    jwtSecret: env.JWT_SECRET ?? DEV_JWT_DEFAULT,
    webhookSecret: env.WEBHOOK_SIGNING_SECRET ?? DEV_WEBHOOK_DEFAULT,
    tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY ?? '',
    githubWebhookSecret: env.GITHUB_WEBHOOK_SECRET ?? '',
    rateLimitMaxPerMin: Number(env.RATE_LIMIT_MAX_PER_MIN ?? 240),

    // Google OAuth 2.0 / OIDC (NEVER expose GOOGLE_CLIENT_SECRET to frontend)
    googleClientId: env.GOOGLE_CLIENT_ID ?? '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET ?? '',
    googleRedirectUri: env.GOOGLE_REDIRECT_URI ?? 'http://localhost:4000/api/v1/auth/google/callback',

    // Session cookie configuration
    sessionCookieName: env.SESSION_COOKIE_NAME ?? 'agbtech_session',
    sessionTtlMs: Number(env.SESSION_TTL_DAYS ?? 7) * 24 * 60 * 60 * 1000,
    cookieDomain: env.COOKIE_DOMAIN || undefined,

    // Access restriction: fail-closed by default unless domain/invite matches or ALLOW_OPEN_SIGNUP=true
    allowedEmailDomains: parseCsvLower(env.ALLOWED_EMAIL_DOMAINS),
    invitedEmails: parseCsvLower(env.INVITED_EMAILS),
    allowOpenSignup: env.ALLOW_OPEN_SIGNUP === 'true',

    // Super Admin emails MUST be provided via environment — no hardcoded default
    superAdminEmails: parseCsvLower(env.SUPER_ADMIN_EMAILS),
  };
}

export const config: RuntimeConfig = loadConfig(process.env);

export const KNOWN_DEV_SECRETS = new Set([
  DEV_JWT_DEFAULT,
  DEV_WEBHOOK_DEFAULT,
  'replace_with_64_byte_random_hex',
  'replace_with_webhook_secret',
  'your_google_client_secret',
  'change_me',
]);

/**
 * Fails fast on server startup in production if any secret is missing or still uses
 * a development/example default, or if DEMO_MODE is accidentally enabled.
 */
export function validateProductionConfig(
  cfg: RuntimeConfig = config,
  rawEnv: NodeJS.ProcessEnv = process.env,
): string[] {
  if (!cfg.isProd) return [];

  const errors: string[] = [];

  if (rawEnv.DEMO_MODE === 'true') {
    errors.push('DEMO_MODE cannot be enabled when NODE_ENV=production.');
  }
  if (!cfg.jwtSecret || KNOWN_DEV_SECRETS.has(cfg.jwtSecret) || cfg.jwtSecret.length < 32) {
    errors.push('JWT_SECRET must be set to a strong non-default secret (>= 32 chars) in production.');
  }
  if (!cfg.webhookSecret || KNOWN_DEV_SECRETS.has(cfg.webhookSecret) || cfg.webhookSecret.length < 16) {
    errors.push('WEBHOOK_SIGNING_SECRET must be set to a strong non-default secret (>= 16 chars) in production.');
  }
  if (!cfg.tokenEncryptionKey || KNOWN_DEV_SECRETS.has(cfg.tokenEncryptionKey) || cfg.tokenEncryptionKey.length < 32) {
    errors.push('TOKEN_ENCRYPTION_KEY must be set to a dedicated secret (>= 32 chars) in production.');
  } else if (cfg.tokenEncryptionKey === cfg.jwtSecret) {
    errors.push('TOKEN_ENCRYPTION_KEY must be distinct from JWT_SECRET in production.');
  }
  if (!cfg.githubWebhookSecret || KNOWN_DEV_SECRETS.has(cfg.githubWebhookSecret) || cfg.githubWebhookSecret.length < 16) {
    errors.push('GITHUB_WEBHOOK_SECRET must be set to a dedicated secret (>= 16 chars) in production.');
  }
  if (cfg.googleClientSecret && KNOWN_DEV_SECRETS.has(cfg.googleClientSecret)) {
    errors.push('GOOGLE_CLIENT_SECRET cannot use a placeholder default in production.');
  }
  if (!cfg.googleClientId) {
    errors.push('GOOGLE_CLIENT_ID must be set in production.');
  }
  if (cfg.dbDriver === 'postgres' && !cfg.databaseUrl) {
    errors.push('DATABASE_URL must be set when DB_DRIVER=postgres in production.');
  }

  return errors;
}

export function assertProductionConfig(
  cfg: RuntimeConfig = config,
  rawEnv: NodeJS.ProcessEnv = process.env,
): void {
  const errors = validateProductionConfig(cfg, rawEnv);
  if (errors.length > 0) {
    throw new Error(`Refusing to start in production mode due to invalid configuration:\n- ${errors.join('\n- ')}`);
  }
}

export function isSuperAdminEmail(email?: string | null, cfg: RuntimeConfig = config): boolean {
  if (!email) return false;
  return cfg.superAdminEmails.includes(email.trim().toLowerCase());
}

export function isEmailInvited(email?: string | null, cfg: RuntimeConfig = config): boolean {
  if (!email) return false;
  return cfg.invitedEmails.includes(email.trim().toLowerCase());
}

export function isGoogleAuthConfigured(cfg: RuntimeConfig = config): boolean {
  return Boolean(cfg.googleClientId && cfg.googleClientSecret && cfg.googleRedirectUri);
}

export function isGoogleOneTapConfigured(cfg: RuntimeConfig = config): boolean {
  return Boolean(cfg.googleClientId);
}
