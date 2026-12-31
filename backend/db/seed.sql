-- ============================================================================
-- AGBTech Portfolio Project Management Planner — Realistic Seed Data (INR)
-- Safe to run multiple times (idempotent ON CONFLICT clauses)
-- UUIDs match toDeterministicUuid() in backend/src/store/postgresPersistence.ts
-- so `npm run migrate -- --seed` followed by DB_DRIVER=postgres never collides.
-- ============================================================================

INSERT INTO organizations (id, slug, name, currency, plan_tier)
VALUES ('ccf588b2-7fd2-45da-819a-cd6e2cebabe0', 'agbtech', 'AGB Technologies Pvt. Ltd.', 'INR', 'enterprise')
ON CONFLICT (slug) DO NOTHING;

-- Sample Portfolios (includes AGBTechPlan)
INSERT INTO portfolios (id, organization_id, code, name, description, budget_inr)
VALUES
  ('b1e2724e-7447-4a77-8a19-0c177506b4f2', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', 'AGBPLAN', 'AGBTechPlan', 'Internal product portfolio tracking AGBTech SaaS planning, security hardening, UX, and integrations.', 15000000),
  ('4df8c28c-8f25-412d-8b4e-537198f6e3d7', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', 'PF-CORE', 'Core SaaS & Payments', 'Customer-facing fintech and SaaS product initiatives', 42000000),
  ('9d972e83-b9d6-49c3-82a1-d78987090f91', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', 'PF-PLAT', 'Platform & Security', 'Cloud infrastructure, encryption, SOC2 & data platform', 21000000)
ON CONFLICT (organization_id, code) DO NOTHING;

-- Planner project inside AGBTechPlan portfolio
INSERT INTO projects (
  id, organization_id, portfolio_id, code, name, description,
  status, health, priority, portfolio_stage, start_date, target_date,
  budget_inr, actual_spend_inr, tags
)
VALUES (
  '4ea216be-4a16-4c61-86aa-7e10444e773b',
  'ccf588b2-7fd2-45da-819a-cd6e2cebabe0',
  'b1e2724e-7447-4a77-8a19-0c177506b4f2',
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
  '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc',
  'ccf588b2-7fd2-45da-819a-cd6e2cebabe0',
  'b1e2724e-7447-4a77-8a19-0c177506b4f2',
  '4ea216be-4a16-4c61-86aa-7e10444e773b',
  'project',
  'Planner Execution Board'
)
ON CONFLICT (id) DO NOTHING;

-- Columns for Planner board
INSERT INTO board_columns (id, organization_id, board_id, key, name, position, wip_limit, is_review_gate, is_done_column, policy_note, color_token)
VALUES
  ('6494b468-84ec-464e-8b5a-a9a7ae4ffd10', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', 'backlog', 'Backlog', 0, NULL, FALSE, FALSE, 'Refined items ready for pull.', 'slate'),
  ('535afa86-e7db-4ef2-80d6-157c687f9f5c', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', 'todo', 'To Do', 1, 8, FALSE, FALSE, 'Committed for current iteration.', 'sky'),
  ('86e6d30e-5949-4252-8c48-ceeb13ba9f93', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', 'in_progress', 'In Progress', 2, 4, FALSE, FALSE, 'Active engineering work.', 'indigo'),
  ('8be965ae-e553-4885-845d-5c5bf3d9a807', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', 'in_review', 'In Review', 3, 3, TRUE, FALSE, 'Independent review required (SoD).', 'amber'),
  ('351f5704-7a9d-46f7-8046-d680e259470d', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', 'blocked', 'Blocked', 4, 2, FALSE, FALSE, 'Must link blocker or risk.', 'rose'),
  ('b4bb9605-5e3a-4d2e-895d-f745f11d98dc', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', 'done', 'Done', 5, NULL, FALSE, TRUE, 'Verified and merged.', 'emerald')
ON CONFLICT (board_id, key) DO NOTHING;

-- Tasks tracking Phases 1–4
INSERT INTO tasks (id, organization_id, project_id, board_id, column_id, task_key, title, description, priority, start_date, due_date, labels, estimate_hours, logged_hours, position_rank, review_status)
VALUES
  ('3f03c203-e5c5-4514-86b7-9280412cff4c', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '4ea216be-4a16-4c61-86aa-7e10444e773b', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', 'b4bb9605-5e3a-4d2e-895d-f745f11d98dc', 'PLN-101', 'Phase 1: Auth, RBAC route guards & secrets hardening', 'Remove forged Bearer bypass, gate demo mode on DEMO_MODE=true, remove hardcoded super admin, enforce prod secret validation, audit main.', 'critical', '2026-12-29', '2026-12-30', ARRAY['security', 'phase-1'], 16, 16, '0|010000:', 'approved'),
  ('787cac33-7dd8-4b38-8d44-c2d8ebc1078a', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '4ea216be-4a16-4c61-86aa-7e10444e773b', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', '86e6d30e-5949-4252-8c48-ceeb13ba9f93', 'PLN-102', 'Phase 2: PostgreSQL repository layer & full REST API', 'Move source of truth off localStorage to PostgreSQL with RLS, Zod-validated endpoints, TanStack Query, optimistic rollback, and live SSE sync.', 'critical', '2026-12-30', '2027-01-05', ARRAY['postgres', 'api', 'phase-2'], 32, 18, '0|010000:', 'none'),
  ('f8128166-1e03-4667-8e53-e628269ba1bf', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '4ea216be-4a16-4c61-86aa-7e10444e773b', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', '535afa86-e7db-4ef2-80d6-157c687f9f5c', 'PLN-103', 'Phase 3: Multi-route UX, compact dashboard, dialogs & a11y', 'Real Next.js routes with URL filters, compact 1920x800 overview, accessible dialogs with typed delete confirmation, diff modal on RBAC matrix, WCAG AA.', 'high', '2027-01-05', '2027-01-12', ARRAY['ux', 'a11y', 'phase-3'], 24, 0, '0|010000:', 'none'),
  ('d7de9936-1d8e-416e-81c5-7d8f1893bd08', 'ccf588b2-7fd2-45da-819a-cd6e2cebabe0', '4ea216be-4a16-4c61-86aa-7e10444e773b', '56bf6a0f-4af0-45e5-8348-bbf8e0d6e7fc', '6494b468-84ec-464e-8b5a-a9a7ae4ffd10', 'PLN-104', 'Phase 4: Connect GitHub Projects v2 (one-way read-only sync)', 'Support org (GitHub App + webhooks) and personal (OAuth project scope + polling), AES-256-GCM encrypted tokens, idempotent import, RBAC filtering.', 'high', '2027-01-12', '2027-01-20', ARRAY['github', 'integration', 'phase-4'], 24, 0, '0|010000:', 'none')
ON CONFLICT (organization_id, task_key) DO NOTHING;

-- Subscription Entitlements
INSERT INTO subscriptions (organization_id, plan_tier, seat_limit, board_limit, ai_credit_limit, ai_credits_used, status)
VALUES ('ccf588b2-7fd2-45da-819a-cd6e2cebabe0', 'enterprise', 100, 50, 25000, 4820, 'active')
ON CONFLICT (organization_id) DO NOTHING;
