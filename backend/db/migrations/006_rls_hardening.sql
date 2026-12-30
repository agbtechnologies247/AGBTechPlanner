-- ============================================================================
-- AGBTech Portfolio Project Management Planner
-- Migration 006: Non-Superuser Runtime Role & Complete FORCE RLS Coverage
-- ============================================================================

-- 1. Create a least-privilege runtime role that CANNOT bypass RLS.
--    Keep the database owner role solely for migrations.
--    Password is configured out-of-band via infra/postgres/init-runtime-role.sh
--    or ALTER ROLE planner_runtime WITH PASSWORD '...'; (never hardcoded here).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'planner_runtime') THEN
    CREATE ROLE planner_runtime
      LOGIN
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION
      NOBYPASSRLS;
  ELSE
    ALTER ROLE planner_runtime
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOREPLICATION
      NOBYPASSRLS;
  END IF;
END;
$$;

-- 2. Grant DML-only privileges on schema public (no CREATE/DROP/ALTER)
GRANT USAGE ON SCHEMA public TO planner_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO planner_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO planner_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO planner_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO planner_runtime;

-- 3. Add organization_id to app_sessions_store so it participates in tenant RLS
ALTER TABLE app_sessions_store
  ADD COLUMN IF NOT EXISTS organization_id UUID;

UPDATE app_sessions_store
SET organization_id = (session_json->>'organizationId')::UUID
WHERE organization_id IS NULL
  AND (session_json->>'organizationId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

CREATE INDEX IF NOT EXISTS idx_app_sessions_org
  ON app_sessions_store(organization_id)
  WHERE revoked_at IS NULL;

-- 4. Enable & FORCE RLS on remaining tenant-scoped tables
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON organizations;
CREATE POLICY tenant_isolation ON organizations
  USING (id = current_tenant_id())
  WITH CHECK (id = current_tenant_id());

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON roles;
CREATE POLICY tenant_isolation ON roles
  USING (organization_id IS NULL OR organization_id = current_tenant_id())
  WITH CHECK (organization_id = current_tenant_id());

ALTER TABLE user_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_sessions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON user_sessions;
CREATE POLICY tenant_isolation ON user_sessions
  USING (organization_id = current_tenant_id())
  WITH CHECK (organization_id = current_tenant_id());

ALTER TABLE app_workspace_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_workspace_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON app_workspace_snapshots;
CREATE POLICY tenant_isolation ON app_workspace_snapshots
  USING (organization_id = current_tenant_id())
  WITH CHECK (organization_id = current_tenant_id());

ALTER TABLE app_sessions_store ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_sessions_store FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON app_sessions_store;
CREATE POLICY tenant_isolation ON app_sessions_store
  USING (organization_id = current_tenant_id())
  WITH CHECK (organization_id = current_tenant_id());
