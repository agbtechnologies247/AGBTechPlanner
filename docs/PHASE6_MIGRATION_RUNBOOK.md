# Phase 6: Snapshot-to-PostgreSQL Migration & Rollback Runbook

## Prerequisites
- PostgreSQL 16 running with `planner_owner` (migrations) and `planner_runtime` (`NOSUPERUSER NOBYPASSRLS`).
- Migrations `001` through `007` applied (`MIGRATION_DATABASE_URL=... npm run migrate`).

## 1. Dry Run & Encrypted Backup
```bash
MIGRATION_DATABASE_URL=postgresql://planner_owner:<pw>@host:5432/agbtech_planner \
  npx tsx backend/scripts/migrate-snapshot-to-pg.ts --dry-run --backup /secure/backups/snapshot-pre-cutover.json
```
Verify row counts match between `app_workspace_snapshots` and normalized tables (`users`, `portfolios`, `projects`, `boards`, `tasks`, `risks_decisions`, `audit_logs`).

## 2. Two-Instance Verification
1. Start two API instances (`PORT=4020` and `PORT=4021`) with `DB_DRIVER=postgres` connecting as `planner_runtime`.
2. Send concurrent `POST /api/v1/tasks/:id/move` calls with the same `expectedVersion` to both instances.
   - Expected: one returns `200`, the other returns `409 version_conflict`.
3. Send the same `Idempotency-Key` to instance A then instance B.
   - Expected: instance B returns `x-idempotent-replay: true` from PostgreSQL `idempotency_keys`.
4. Confirm OAuth state started on instance A can be consumed on instance B via `oauth_transactions`.

## 3. Rollback Plan
1. Keep `app_workspace_snapshots` intact for at least 30 days after cutover.
2. If any discrepancy is detected, restore from `/secure/backups/snapshot-pre-cutover.json` or redeploy the previous release tag.
3. Only drop `app_workspace_snapshots` via a dedicated future migration after explicit sign-off.
