-- ============================================================================
-- AGBTech Portfolio Project Management Planner
-- Migration 004: Soft Deletes, Activity Log, User Default Role,
--                and GitHub Projects v2 Integration Tables (RLS Enabled)
-- ============================================================================

-- 1. User default role column for primary role assignment
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS default_role TEXT NOT NULL DEFAULT 'guest';

-- 2. Soft-delete timestamps (supports undo & safe recovery)
ALTER TABLE portfolios
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE risks_decisions
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_portfolios_active ON portfolios(organization_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_projects_active ON projects(organization_id, portfolio_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_active ON tasks(organization_id, project_id, board_id) WHERE deleted_at IS NULL;

-- 3. Task activity feed table
CREATE TABLE IF NOT EXISTS task_activity (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  task_id         UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  actor_id        UUID REFERENCES users(id),
  message         TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_activity_task ON task_activity(task_id, created_at DESC);

-- 4. External Integrations (GitHub Projects v2, encrypted tokens)
CREATE TABLE IF NOT EXISTS integrations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider              TEXT NOT NULL CHECK (provider IN ('github')),
  account_type          TEXT NOT NULL CHECK (account_type IN ('organization', 'personal')),
  account_login         TEXT NOT NULL,
  project_node_id       TEXT,
  project_number        INT,
  project_title         TEXT,
  target_project_id     UUID REFERENCES projects(id) ON DELETE SET NULL,
  target_board_id       UUID REFERENCES boards(id) ON DELETE SET NULL,
  sync_mode             TEXT NOT NULL DEFAULT 'one_way_readonly'
                          CHECK (sync_mode IN ('one_way_readonly', 'two_way')),
  token_ciphertext      TEXT NOT NULL, -- AES-256-GCM encrypted (iv:tag:ct base64)
  webhook_secret_hash   TEXT,
  status_column_map     JSONB NOT NULL DEFAULT '{}'::jsonb,
  login_user_map        JSONB NOT NULL DEFAULT '{}'::jsonb,
  status                TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'paused', 'error', 'disconnected')),
  last_synced_at        TIMESTAMPTZ,
  last_error            TEXT,
  created_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_integrations_org_provider ON integrations(organization_id, provider);

-- 5. External Links (GitHub node ID -> internal entity ID for idempotent sync)
CREATE TABLE IF NOT EXISTS external_links (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  integration_id    UUID NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_type     TEXT NOT NULL CHECK (external_type IN ('project', 'draft_issue', 'issue', 'pull_request', 'project_item')),
  external_node_id  TEXT NOT NULL,
  external_url      TEXT,
  repo_full_name    TEXT,
  repo_is_private   BOOLEAN NOT NULL DEFAULT FALSE,
  internal_type     TEXT NOT NULL CHECK (internal_type IN ('project', 'task')),
  internal_id       UUID NOT NULL,
  is_archived       BOOLEAN NOT NULL DEFAULT FALSE,
  is_deleted        BOOLEAN NOT NULL DEFAULT FALSE,
  remote_updated_at TIMESTAMPTZ,
  last_hash         TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (integration_id, external_node_id)
);
CREATE INDEX IF NOT EXISTS idx_external_links_internal ON external_links(organization_id, internal_type, internal_id);

-- 6. Sync Cursors (pagination & incremental polling)
CREATE TABLE IF NOT EXISTS sync_cursors (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  integration_id  UUID NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  stream_key      TEXT NOT NULL,
  cursor_value    TEXT,
  last_polled_at  TIMESTAMPTZ,
  rate_remaining  INT,
  rate_reset_at   TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (integration_id, stream_key)
);

-- 7. Webhook Delivery Deduplication
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider        TEXT NOT NULL,
  delivery_id     TEXT NOT NULL,
  event_name      TEXT NOT NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, delivery_id)
);

-- 8. Enable & FORCE Row-Level Security on all new tenant tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'task_activity',
    'integrations',
    'external_links',
    'sync_cursors',
    'webhook_deliveries'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (organization_id = current_tenant_id()) WITH CHECK (organization_id = current_tenant_id())',
      tbl
    );
  END LOOP;
END;
$$;
