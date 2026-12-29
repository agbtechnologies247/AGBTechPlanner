-- ============================================================================
-- AGBTech Portfolio Project Management Planner
-- Migration 002: Row-Level Security (RLS), Immutable Audit Chain,
--                Transactional Outbox, and Idempotency Keys
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. IMMUTABLE APPEND-ONLY AUDIT LOG (Hash-Chained)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_id        UUID REFERENCES users(id),
  actor_role      TEXT NOT NULL,
  action          TEXT NOT NULL,
  scope_type      TEXT NOT NULL,
  scope_id        TEXT NOT NULL,
  summary         TEXT NOT NULL,
  before_state    JSONB,
  after_state     JSONB,
  ip_address      INET,
  prev_hash       TEXT NOT NULL DEFAULT 'GENESIS',
  entry_hash      TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
  ON audit_logs(organization_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are forbidden';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- ----------------------------------------------------------------------------
-- 2. TRANSACTIONAL OUTBOX (Reliable Billing, Notifications & Webhook Delivery)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS outbox_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_type      TEXT NOT NULL, -- e.g. 'card.moved', 'wip.exceeded', 'portfolio.health_changed'
  aggregate_type  TEXT NOT NULL,
  aggregate_id    TEXT NOT NULL,
  payload         JSONB NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'processing', 'published', 'failed')),
  attempts        INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending
  ON outbox_events(status, next_attempt_at)
  WHERE status = 'pending';

-- ----------------------------------------------------------------------------
-- 3. IDEMPOTENCY KEYS (Safe retries for mutations & card moves)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS idempotency_keys (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  key             TEXT NOT NULL,
  method          TEXT NOT NULL,
  path            TEXT NOT NULL,
  request_hash    TEXT NOT NULL,
  status_code     INT NOT NULL,
  response_body   JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '24 hours'),
  PRIMARY KEY (organization_id, key)
);

-- ----------------------------------------------------------------------------
-- 4. TENANT ISOLATION WITH POSTGRESQL ROW-LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------
-- Application middleware executes per transaction:
--   SET LOCAL app.current_tenant_id = '<org-uuid>';
--   SET LOCAL app.current_user_id   = '<user-uuid>';

CREATE OR REPLACE FUNCTION current_tenant_id() RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::UUID;
$$ LANGUAGE sql STABLE;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users',
    'role_bindings',
    'policy_overrides',
    'guest_shares',
    'portfolios',
    'projects',
    'milestones',
    'boards',
    'board_columns',
    'tasks',
    'subtasks',
    'task_dependencies',
    'task_comments',
    'attachments',
    'risks_decisions',
    'resource_profiles',
    'subscriptions',
    'webhooks',
    'saved_filters',
    'audit_logs',
    'outbox_events',
    'idempotency_keys'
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
