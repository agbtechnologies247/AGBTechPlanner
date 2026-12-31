-- ============================================================================
-- AGBTech Portfolio Project Management Planner
-- Migration 007: Distributed State (Idempotency by User, Rate Limits, SQL Optimistic Locks)
-- ============================================================================

-- 1. Scope idempotency keys by authenticated organization + user + key
ALTER TABLE idempotency_keys
  ADD COLUMN IF NOT EXISTS user_id UUID;

CREATE INDEX IF NOT EXISTS idx_idempotency_org_user_key
  ON idempotency_keys(organization_id, user_id, key);

-- 2. Shared PostgreSQL rate-limit buckets (works across multiple API instances)
CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  bucket_key    TEXT PRIMARY KEY,
  window_start  TIMESTAMPTZ NOT NULL,
  request_count INT NOT NULL DEFAULT 1,
  expires_at    TIMESTAMPTZ NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_expires
  ON rate_limit_buckets(expires_at);

-- 3. Covering indexes for atomic SQL optimistic concurrency checks
CREATE INDEX IF NOT EXISTS idx_tasks_id_version
  ON tasks(id, version)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_projects_id_version
  ON projects(id, version)
  WHERE deleted_at IS NULL;

-- 4. Ensure runtime role has DML privileges on new distributed tables
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'planner_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limit_buckets TO planner_runtime;
  END IF;
END;
$$;
