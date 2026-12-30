-- ============================================================================
-- AGBTech Portfolio Project Management Planner — Realistic Seed Data (INR)
-- Safe to run multiple times (idempotent ON CONFLICT clauses)
-- Includes AGBTechPlan portfolio & Planner project tracking Phases 1–4.
-- ============================================================================

INSERT INTO organizations (id, slug, name, currency, plan_tier)
VALUES ('11111111-1111-4111-8111-111111111111', 'agbtech', 'AGB Technologies Pvt. Ltd.', 'INR', 'enterprise')
ON CONFLICT (slug) DO NOTHING;

-- Sample Portfolios (includes AGBTechPlan)
INSERT INTO portfolios (id, organization_id, code, name, description, budget_inr)
VALUES
  ('22222222-2222-4222-8222-222222222200', '11111111-1111-4111-8111-111111111111', 'AGBPLAN', 'AGBTechPlan', 'Internal product portfolio tracking AGBTech SaaS planning, security hardening, UX, and integrations.', 15000000),
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'PF-CORE', 'Core SaaS & Payments', 'Customer-facing fintech and SaaS product initiatives', 42000000),
  ('22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111111', 'PF-PLAT', 'Platform & Security', 'Cloud infrastructure, encryption, SOC2 & data platform', 21000000)
ON CONFLICT (organization_id, code) DO NOTHING;

-- Planner project inside AGBTechPlan portfolio
INSERT INTO projects (
  id, organization_id, portfolio_id, code, name, description,
  status, health, priority, portfolio_stage, start_date, target_date,
  budget_inr, actual_spend_inr, tags
)
VALUES (
  '33333333-3333-4333-8333-333333333300',
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222200',
  'PLN',
  'Planner',
  'Dogfooding project tracking AGBTech Planner Phase 1 (Security), Phase 2 (PostgreSQL + API), Phase 3 (UI/UX), and Phase 4 (GitHub Projects v2 Sync).',
  'on_track', 'green', 'critical', 'active_delivery',
  '2026-12-29', '2027-01-31',
  6500000, 3250000,
  ARRAY['planner', 'internal', 'saas']
)
ON CONFLICT (organization_id, code) DO NOTHING;

-- Board for Planner project
INSERT INTO boards (id, organization_id, portfolio_id, project_id, tier, name)
VALUES (
  '44444444-4444-4444-8444-444444444400',
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222200',
  '33333333-3333-4333-8333-333333333300',
  'project',
  'Planner Execution Board'
)
ON CONFLICT (id) DO NOTHING;

-- Columns for Planner board
INSERT INTO board_columns (id, organization_id, board_id, key, name, position, wip_limit, is_review_gate, is_done_column, policy_note, color_token)
VALUES
  ('55555555-5555-4555-8555-555555555501', '11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444400', 'backlog', 'Backlog', 0, NULL, FALSE, FALSE, 'Refined items ready for pull.', 'slate'),
  ('55555555-5555-4555-8555-555555555502', '11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444400', 'todo', 'To Do', 1, 8, FALSE, FALSE, 'Committed for current iteration.', 'sky'),
  ('55555555-5555-4555-8555-555555555503', '11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444400', 'in_progress', 'In Progress', 2, 4, FALSE, FALSE, 'Active engineering work.', 'indigo'),
  ('55555555-5555-4555-8555-555555555504', '11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444400', 'in_review', 'In Review', 3, 3, TRUE, FALSE, 'Independent review required (SoD).', 'amber'),
  ('55555555-5555-4555-8555-555555555505', '11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444400', 'blocked', 'Blocked', 4, 2, FALSE, FALSE, 'Must link blocker or risk.', 'rose'),
  ('55555555-5555-4555-8555-555555555506', '11111111-1111-4111-8111-111111111111', '44444444-4444-4444-8444-444444444400', 'done', 'Done', 5, NULL, FALSE, TRUE, 'Verified and merged.', 'emerald')
ON CONFLICT (board_id, key) DO NOTHING;

-- Tasks tracking Phases 1–4
INSERT INTO tasks (id, organization_id, project_id, board_id, column_id, task_key, title, description, priority, start_date, due_date, labels, estimate_hours, logged_hours, position_rank, review_status)
VALUES
  ('66666666-6666-4666-8666-666666666601', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333300', '44444444-4444-4444-8444-444444444400', '55555555-5555-4555-8555-555555555506', 'PLN-101', 'Phase 1: Auth, RBAC route guards & secrets hardening', 'Remove forged Bearer bypass, gate demo mode on DEMO_MODE=true, remove hardcoded super admin, enforce prod secret validation, audit main.', 'critical', '2026-12-29', '2026-12-30', ARRAY['security', 'phase-1'], 16, 16, '0|010000:', 'approved'),
  ('66666666-6666-4666-8666-666666666602', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333300', '44444444-4444-4444-8444-444444444400', '55555555-5555-4555-8555-555555555503', 'PLN-102', 'Phase 2: PostgreSQL repository layer & full REST API', 'Move source of truth off localStorage to PostgreSQL with RLS, Zod-validated endpoints, TanStack Query, optimistic rollback, and live SSE sync.', 'critical', '2026-12-30', '2027-01-05', ARRAY['postgres', 'api', 'phase-2'], 32, 18, '0|010000:', 'none'),
  ('66666666-6666-4666-8666-666666666603', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333300', '44444444-4444-4444-8444-444444444400', '55555555-5555-4555-8555-555555555502', 'PLN-103', 'Phase 3: Multi-route UX, compact dashboard, dialogs & a11y', 'Real Next.js routes with URL filters, compact 1920x800 overview, accessible dialogs with typed delete confirmation, diff modal on RBAC matrix, WCAG AA.', 'high', '2027-01-05', '2027-01-12', ARRAY['ux', 'a11y', 'phase-3'], 24, 0, '0|010000:', 'none'),
  ('66666666-6666-4666-8666-666666666604', '11111111-1111-4111-8111-111111111111', '33333333-3333-4333-8333-333333333300', '44444444-4444-4444-8444-444444444400', '55555555-5555-4555-8555-555555555501', 'PLN-104', 'Phase 4: Connect GitHub Projects v2 (one-way read-only sync)', 'Support org (GitHub App + webhooks) and personal (OAuth project scope + polling), AES-256-GCM encrypted tokens, idempotent import, RBAC filtering.', 'high', '2027-01-12', '2027-01-20', ARRAY['github', 'integration', 'phase-4'], 24, 0, '0|010000:', 'none')
ON CONFLICT (organization_id, task_key) DO NOTHING;

-- Subscription Entitlements
INSERT INTO subscriptions (organization_id, plan_tier, seat_limit, board_limit, ai_credit_limit, ai_credits_used, status)
VALUES ('11111111-1111-4111-8111-111111111111', 'enterprise', 100, 50, 25000, 4820, 'active')
ON CONFLICT (organization_id) DO NOTHING;
