-- ============================================================================
-- AGBTech Portfolio Project Management Planner — Realistic Seed Data (INR)
-- Safe to run multiple times (idempotent ON CONFLICT clauses)
-- ============================================================================

INSERT INTO organizations (id, slug, name, currency, plan_tier)
VALUES ('11111111-1111-4111-8111-111111111111', 'agbtech', 'AGB Technologies Pvt. Ltd.', 'INR', 'enterprise')
ON CONFLICT (slug) DO NOTHING;

-- Sample Portfolios
INSERT INTO portfolios (id, organization_id, code, name, description, budget_inr)
VALUES
  ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'PF-CORE', 'Core SaaS & Payments', 'Customer-facing fintech and SaaS product initiatives', 42000000),
  ('22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111111', 'PF-PLAT', 'Platform & Security', 'Cloud infrastructure, SOC2/VeraCrypt security & data platform', 21000000)
ON CONFLICT (organization_id, code) DO NOTHING;

-- Subscription Entitlements
INSERT INTO subscriptions (organization_id, plan_tier, seat_limit, board_limit, ai_credit_limit, ai_credits_used, status)
VALUES ('11111111-1111-4111-8111-111111111111', 'enterprise', 100, 50, 25000, 4820, 'active')
ON CONFLICT (organization_id) DO NOTHING;
