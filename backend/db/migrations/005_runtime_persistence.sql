-- ============================================================================
-- AGBTech Portfolio Project Management Planner
-- Migration 005: Durable Runtime Workspace & Session Persistence (PostgreSQL)
-- Ensures 100% of API mutations and sessions survive restarts alongside the
-- normalized RLS-protected domain tables from migrations 001–004.
-- ============================================================================

CREATE TABLE IF NOT EXISTS app_workspace_snapshots (
  id              TEXT PRIMARY KEY,
  organization_id UUID NOT NULL,
  snapshot_json   JSONB NOT NULL,
  version         INT NOT NULL DEFAULT 1,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_sessions_store (
  token_hash      TEXT PRIMARY KEY,
  session_json    JSONB NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_app_sessions_active
  ON app_sessions_store(expires_at)
  WHERE revoked_at IS NULL;

-- Ensure RLS is enabled on snapshot table using the same tenant_isolation helper
ALTER TABLE app_workspace_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_workspace_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON app_workspace_snapshots;
CREATE POLICY tenant_isolation ON app_workspace_snapshots
  USING (organization_id = current_tenant_id())
  WITH CHECK (organization_id = current_tenant_id());
