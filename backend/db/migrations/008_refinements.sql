-- ============================================================================
-- AGBTech Portfolio Project Management Planner
-- Migration 008: Refinement Hardening
-- Fixes idempotency_keys PK to include user_id so two users sharing a key
-- never collide inside PostgreSQL mode.
-- ============================================================================

-- Transient 24h idempotency cache entries without a user_id cannot safely satisfy NOT NULL
DELETE FROM idempotency_keys WHERE user_id IS NULL;

ALTER TABLE idempotency_keys
  ALTER COLUMN user_id SET NOT NULL;

ALTER TABLE idempotency_keys
  DROP CONSTRAINT IF EXISTS idempotency_keys_pkey;

ALTER TABLE idempotency_keys
  ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (organization_id, user_id, key);
