-- ============================================================================
-- AGBTech Portfolio Project Management Planner
-- Migration 003: Google OAuth 2.0 / OIDC Identity, PKCE Transactions & Sessions
-- ============================================================================

-- Allow organizations to restrict Google sign-in to specific corporate domains
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS allowed_email_domains TEXT[] NOT NULL DEFAULT '{}';

-- Link SaaS users by immutable Google provider subject (`google_sub`)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS google_sub TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;

-- Short-lived, single-use OAuth 2.0 state / nonce / PKCE store (CSRF & replay guard)
CREATE TABLE IF NOT EXISTS oauth_transactions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider        TEXT NOT NULL DEFAULT 'google',
  state           TEXT NOT NULL UNIQUE,
  nonce           TEXT NOT NULL,
  code_verifier   TEXT NOT NULL,
  redirect_to     TEXT NOT NULL DEFAULT '/',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '10 minutes'),
  consumed_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_oauth_tx_state ON oauth_transactions(state) WHERE consumed_at IS NULL;

-- Opaque server-side sessions (only SHA-256 hash stored; raw token lives in HttpOnly cookie)
CREATE TABLE IF NOT EXISTS user_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash      TEXT NOT NULL UNIQUE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ip_address      INET,
  user_agent      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
  revoked_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_sessions_org ON user_sessions(organization_id);
