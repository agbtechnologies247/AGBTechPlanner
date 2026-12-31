# Release Checklist (Staging -> Production)

1. Confirm all CI checks pass on `planner-v2` (including live PostgreSQL non-superuser RLS test).
2. Deploy candidate commit to **staging** (`docker-compose.staging.yml`).
3. Run the Phase 5B suite against staging:
   - `TEST_DATABASE_URL=postgresql://planner_runtime:<pw>@staging-db:5432/agbtech_planner_staging npm --prefix backend test`
   - `PLAYWRIGHT_BASE_URL=https://staging.planner.agbtechnologies.com npx --prefix frontend playwright test`
4. Confirm latest nightly encrypted backup completed and has been restore-tested into a scratch DB within the last 30 days.
5. Tag the approved release (`git tag vX.Y.Z && git push origin vX.Y.Z`) or trigger `workflow_dispatch` with `deploy_approved=true`.
6. Monitor Slack ops channel and `/api/v1/health` for 15 minutes post-release.
