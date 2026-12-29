-- ============================================================================
-- AGBTech Portfolio Project Management Planner
-- Migration 001: Core Multi-Tenant Domain, Dual-Tier Kanban & RBAC Schema
-- PostgreSQL 15+
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. TENANTS & USERS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'INR',
  sso_enforced    BOOLEAN NOT NULL DEFAULT FALSE,
  plan_tier       TEXT NOT NULL DEFAULT 'growth' CHECK (plan_tier IN ('starter', 'growth', 'enterprise')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email           TEXT NOT NULL,
  full_name       TEXT NOT NULL,
  avatar_initials TEXT NOT NULL,
  title           TEXT NOT NULL DEFAULT '',
  department      TEXT NOT NULL DEFAULT '',
  is_guest        BOOLEAN NOT NULL DEFAULT FALSE,
  sso_subject     TEXT,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, email)
);
CREATE INDEX IF NOT EXISTS idx_users_org ON users(organization_id);

-- ----------------------------------------------------------------------------
-- 2. HIERARCHICAL RBAC (Least-privilege default + explicit deny + SoD)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE, -- NULL for system roles
  key             TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  is_system       BOOLEAN NOT NULL DEFAULT FALSE,
  permissions     JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, key)
);

CREATE TABLE IF NOT EXISTS role_bindings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id         UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  scope_type      TEXT NOT NULL CHECK (scope_type IN ('org', 'portfolio', 'project', 'board', 'task')),
  scope_id        UUID NOT NULL,
  granted_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id, role_id, scope_type, scope_id)
);
CREATE INDEX IF NOT EXISTS idx_role_bindings_lookup
  ON role_bindings(organization_id, user_id, scope_type, scope_id);

CREATE TABLE IF NOT EXISTS policy_overrides (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  effect          TEXT NOT NULL CHECK (effect IN ('deny', 'allow')),
  action          TEXT NOT NULL,
  scope_type      TEXT NOT NULL CHECK (scope_type IN ('org', 'portfolio', 'project', 'board', 'task')),
  scope_id        UUID NOT NULL,
  reason          TEXT NOT NULL DEFAULT '',
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_policy_overrides_lookup
  ON policy_overrides(organization_id, user_id, action, scope_type, scope_id);

CREATE TABLE IF NOT EXISTS guest_shares (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  guest_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope_type      TEXT NOT NULL CHECK (scope_type IN ('project', 'task')),
  scope_id        UUID NOT NULL,
  can_comment     BOOLEAN NOT NULL DEFAULT TRUE,
  can_edit        BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at      TIMESTAMPTZ,
  shared_by       UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, guest_user_id, scope_type, scope_id)
);

-- ----------------------------------------------------------------------------
-- 3. PORTFOLIO & PROJECT HIERARCHY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS portfolios (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  manager_id      UUID REFERENCES users(id),
  budget_inr      BIGINT NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);
CREATE INDEX IF NOT EXISTS idx_portfolios_org ON portfolios(organization_id);

CREATE TABLE IF NOT EXISTS projects (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  portfolio_id       UUID NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  code               TEXT NOT NULL,
  name               TEXT NOT NULL,
  description        TEXT NOT NULL DEFAULT '',
  owner_id           UUID REFERENCES users(id),
  status             TEXT NOT NULL DEFAULT 'on_track'
                       CHECK (status IN ('on_track', 'at_risk', 'off_track', 'on_hold')),
  health             TEXT NOT NULL DEFAULT 'green'
                       CHECK (health IN ('green', 'amber', 'red')),
  priority           TEXT NOT NULL DEFAULT 'medium'
                       CHECK (priority IN ('critical', 'high', 'medium', 'low')),
  portfolio_stage    TEXT NOT NULL DEFAULT 'intake'
                       CHECK (portfolio_stage IN ('intake', 'discovery', 'commitment_gate', 'active_delivery', 'maintenance')),
  portfolio_rank     TEXT NOT NULL DEFAULT '0|hzzzzz:',
  start_date         DATE NOT NULL,
  target_date        DATE NOT NULL,
  budget_inr         BIGINT NOT NULL DEFAULT 0,
  actual_spend_inr   BIGINT NOT NULL DEFAULT 0,
  tags               TEXT[] NOT NULL DEFAULT '{}',
  is_archived        BOOLEAN NOT NULL DEFAULT FALSE,
  created_by         UUID REFERENCES users(id),
  gate_approved_by   UUID REFERENCES users(id),
  gate_approved_at   TIMESTAMPTZ,
  version            INT NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code)
);
CREATE INDEX IF NOT EXISTS idx_projects_org_portfolio ON projects(organization_id, portfolio_id);
CREATE INDEX IF NOT EXISTS idx_projects_stage_rank ON projects(organization_id, portfolio_stage, portfolio_rank);
CREATE INDEX IF NOT EXISTS idx_projects_tags_gin ON projects USING GIN (tags);

CREATE TABLE IF NOT EXISTS milestones (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  due_date        DATE NOT NULL,
  status          TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming', 'at_risk', 'completed')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 4. DUAL-TIER KANBAN BOARDS, COLUMNS & TASKS (LexoRank Fractional Indexing)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS boards (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  portfolio_id    UUID REFERENCES portfolios(id) ON DELETE CASCADE,
  project_id      UUID REFERENCES projects(id) ON DELETE CASCADE,
  tier            TEXT NOT NULL DEFAULT 'project' CHECK (tier IN ('portfolio', 'project')),
  name            TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_boards_project ON boards(organization_id, project_id);

CREATE TABLE IF NOT EXISTS board_columns (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  board_id        UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  key             TEXT NOT NULL,
  name            TEXT NOT NULL,
  position        INT NOT NULL,
  wip_limit       INT, -- NULL means unlimited
  is_review_gate  BOOLEAN NOT NULL DEFAULT FALSE,
  is_done_column  BOOLEAN NOT NULL DEFAULT FALSE,
  policy_note     TEXT NOT NULL DEFAULT '',
  color_token     TEXT NOT NULL DEFAULT 'slate',
  UNIQUE (board_id, key)
);
CREATE INDEX IF NOT EXISTS idx_board_columns_board_pos ON board_columns(board_id, position);

CREATE TABLE IF NOT EXISTS tasks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  board_id        UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  column_id       UUID NOT NULL REFERENCES board_columns(id) ON DELETE RESTRICT,
  task_key        TEXT NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  assignee_id     UUID REFERENCES users(id),
  reporter_id     UUID REFERENCES users(id),
  priority        TEXT NOT NULL DEFAULT 'medium'
                    CHECK (priority IN ('critical', 'high', 'medium', 'low')),
  due_date        DATE,
  start_date      DATE,
  labels          TEXT[] NOT NULL DEFAULT '{}',
  estimate_hours  NUMERIC(7,2) NOT NULL DEFAULT 0,
  logged_hours    NUMERIC(7,2) NOT NULL DEFAULT 0,
  position_rank   TEXT NOT NULL DEFAULT '0|hzzzzz:',
  review_status   TEXT NOT NULL DEFAULT 'none'
                    CHECK (review_status IN ('none', 'pending', 'approved', 'rejected')),
  reviewed_by     UUID REFERENCES users(id),
  reviewed_at     TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  version         INT NOT NULL DEFAULT 1, -- Optimistic locking for drag-and-drop conflict checks
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (organization_id, task_key)
);
-- Critical covering index for zero-lock ordered board rendering
CREATE INDEX IF NOT EXISTS idx_tasks_board_col_rank
  ON tasks(organization_id, board_id, column_id, position_rank);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_due
  ON tasks(organization_id, assignee_id, due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_labels_gin ON tasks USING GIN (labels);

CREATE TABLE IF NOT EXISTS subtasks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  task_id         UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  is_done         BOOLEAN NOT NULL DEFAULT FALSE,
  position        INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id, position);

CREATE TABLE IF NOT EXISTS task_dependencies (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  blocking_task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  blocked_task_id  UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (blocking_task_id, blocked_task_id),
  CHECK (blocking_task_id <> blocked_task_id)
);

CREATE TABLE IF NOT EXISTS task_comments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  task_id         UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id       UUID NOT NULL REFERENCES users(id),
  body            TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'approval', 'rejection', 'system')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id, created_at);

CREATE TABLE IF NOT EXISTS attachments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  task_id         UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  url             TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'link' CHECK (kind IN ('link', 'file')),
  size_bytes      BIGINT NOT NULL DEFAULT 0,
  mime_type       TEXT,
  av_scan_status  TEXT NOT NULL DEFAULT 'clean' CHECK (av_scan_status IN ('pending', 'clean', 'quarantined')),
  uploaded_by     UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. RISKS, DECISIONS & RESOURCE CAPACITY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS risks_decisions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entry_type      TEXT NOT NULL CHECK (entry_type IN ('risk', 'decision')),
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  severity        TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  likelihood      TEXT NOT NULL DEFAULT 'medium' CHECK (likelihood IN ('high', 'medium', 'low')),
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'mitigating', 'decided', 'closed')),
  owner_id        UUID REFERENCES users(id),
  mitigation      TEXT NOT NULL DEFAULT '',
  rolls_up_to_portfolio BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_risks_org_severity ON risks_decisions(organization_id, project_id, severity, status);

CREATE TABLE IF NOT EXISTS resource_profiles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  weekly_capacity_hours NUMERIC(5,2) NOT NULL DEFAULT 40,
  allocated_hours       NUMERIC(5,2) NOT NULL DEFAULT 0,
  skills          TEXT[] NOT NULL DEFAULT '{}',
  availability_status TEXT NOT NULL DEFAULT 'available'
                    CHECK (availability_status IN ('available', 'near_capacity', 'overallocated', 'on_leave')),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 6. SAAS BILLING, ENTITLEMENTS, WEBHOOKS & SAVED FILTERS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subscriptions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   UUID NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  plan_tier         TEXT NOT NULL CHECK (plan_tier IN ('starter', 'growth', 'enterprise')),
  seat_limit        INT NOT NULL DEFAULT 25,
  board_limit       INT NOT NULL DEFAULT 20,
  ai_credit_limit   INT NOT NULL DEFAULT 5000,
  ai_credits_used   INT NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trialing', 'active', 'past_due', 'canceled')),
  current_period_end TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
  external_customer_id TEXT,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhooks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  target_url      TEXT NOT NULL,
  events          TEXT[] NOT NULL DEFAULT '{}',
  secret_hash     TEXT NOT NULL,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS saved_filters (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  view_key        TEXT NOT NULL,
  filter_json     JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
