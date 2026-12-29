# AGBTech Portfolio & Project Management Planner — Principal Architecture Specification

> **Stack**: Next.js 15 / React 19 (TypeScript, Tailwind CSS) · Node.js 22 / Express (TypeScript) · PostgreSQL 16 (RLS + LexoRank + Outbox) · VeraCrypt AES-256-XTS · GitHub Actions CI/CD (`agbtechnologies247/AGBTechPlanner` → `147.79.67.234`)

---

## 1. System Architecture & Tech Stack

We deliberately favor **boring, battle-tested primitives** over speculative distributed complexity so a small team can operate reliably from Day 1 to 100x tenant growth.

```mermaid
flowchart LR
  Browser["Next.js 15 SPA/SSR<br/>(Optimistic DnD + Local Cache)"] -->|HTTPS REST + Idempotency-Key| Nginx["Nginx Reverse Proxy<br/>(TLS + Rate Limit + SSE)"]
  Browser <-->|SSE /api/v1/events/stream| Nginx
  Nginx --> API["Node.js / Express API<br/>(Hierarchical RBAC + SoD)"]
  API -->|TX + SET LOCAL app.current_tenant_id| PG[("PostgreSQL 16<br/>(FORCE RLS + LexoRank + Outbox)")]
  PG -.->|Encrypted PGDATA| VC["VeraCrypt AES-256-XTS<br/>/mnt/secure-pgdata"]
  API -->|Async worker| Outbox["Outbox Dispatcher<br/>(Webhooks · Billing · Alerts)"]
  API -->|Signed URLs| S3["Object Storage + ClamAV<br/>(AV Scan Gate)"]
```

| Layer | Choice | Why (Trade-off Justification) |
|---|---|---|
| **Frontend** | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4 | Strong typing, standalone Docker output, fast dense tables/Kanban, zero runtime CSS overhead. |
| **Backend** | Node.js 22, Express, Zod, `pg` | Low cognitive load, predictable latency, explicit SQL control (crucial for RLS + covering indexes + `FOR UPDATE`). |
| **Database** | PostgreSQL 16 with `FORCE ROW LEVEL SECURITY` | Shared-schema + RLS beats schema-per-tenant at 100+ tenants (avoids `pg_catalog` bloat and N-way migration storms) while keeping strict tenant isolation. |
| **Real-Time** | **Server-Sent Events (SSE)** (upgradeable to Redis pub/sub → WebSockets) | HTTP/2 native, traverses corporate proxies cleanly, trivial reconnect with `Last-Event-ID`. Board mutations are REST POSTs with `Idempotency-Key`, while broadcasts flow one-way over SSE. |
| **Auth / RBAC** | OIDC/JWT (Okta/Entra/Google) + custom hierarchical RBAC Policy Engine | Supports `Org → Portfolio → Project → Board → Task` nesting, least-privilege default deny, explicit DENY overrides, and Separation of Duties (SoD). |
| **Billing** | Stripe / Razorpay (INR) webhooks → Entitlements table | Hard limits enforced server-side on seats, boards, and AI credits. |
| **Encryption** | VeraCrypt (AES-256-XTS, SHA-512) on VPS PGDATA + backups | Satisfies explicit at-rest requirement on `147.79.67.234`; trade-off is manual/gated unlock on host reboot (see `infra/veracrypt/veracrypt-setup.md`). |
| **Observability** | Structured JSON logs (`pino`), OpenTelemetry traces, `/api/v1/health`, slow-query `pg_stat_statements` | Immediately pinpoints p95 board-load queries and outbox lag. |

---

## 2. Database Schema & Zero-Lock Ordering Strategy

Full executable SQL DDL lives in:
- [`backend/db/migrations/001_init.sql`](../backend/db/migrations/001_init.sql) — 22 normalized multi-tenant tables
- [`backend/db/migrations/002_rls_and_outbox.sql`](../backend/db/migrations/002_rls_and_outbox.sql) — `FORCE ROW LEVEL SECURITY`, hash-chained immutable `audit_logs` trigger, `outbox_events`, and `idempotency_keys`

### Fractional Indexing (LexoRank) for Drag-and-Drop
Instead of integer `position` columns (which lock and rewrite *N* rows on every drag), each task stores a base-36 lexicographic string `position_rank` (e.g., `0|010000:`).
- Moving card *C* between *A* and *B* executes **one single-row `UPDATE`**:
  ```sql
  UPDATE tasks
  SET column_id = $1,
      position_rank = $2,
      version = version + 1,
      updated_at = now()
  WHERE id = $3 AND version = $4
  RETURNING *;
  ```
- **Conflict resolution**: `AND version = $4` enforces optimistic concurrency control. On 0 rows updated, the API returns `409 version_conflict` with the authoritative card snapshot so the frontend rolls back cleanly and re-renders.
- **Rebalance safety**: Implemented in `backend/src/lexorank.ts` (`rankBetween`, `needsRebalance`). When a rank exceeds 24 characters after extreme churn in the same slot, a low-priority background job redistributes that single column evenly.

### Critical Indexes
- `idx_tasks_board_col_rank (organization_id, board_id, column_id, position_rank)` — index-only / covering board load.
- `idx_role_bindings_lookup (organization_id, user_id, scope_type, scope_id)` — fast RBAC lookup.
- `idx_outbox_pending (status, next_attempt_at) WHERE status = 'pending'` — tiny partial index for worker polling.
- `GIN` indexes on `projects.tags` and `tasks.labels` for instant multi-facet filtering.

---

## 3. API & Event Contracts

### Key REST Endpoints (`/api/v1`)
| Method & Path | Purpose | Guard / Header |
|---|---|---|
| `GET /health` | Liveness & SSE/outbox telemetry | Public |
| `GET /rbac/schema` | Canonical JSON Schema (Draft 2020-12) | Public |
| `GET /workspace` | RBAC-scoped bootstrap snapshot (hides unassigned projects & strips org directory for Guests) | Auth + Scope Filter |
| `POST /projects` | Create project + auto-provision 6-column board | `portfolio:create_project` + `Idempotency-Key` |
| `POST /projects/:id/approve-gate` | Advance Commitment Gate → Active Delivery | `portfolio:approve_gate` + **SoD** |
| `GET /tasks?cursor=&limit=&projectId=` | Cursor-paginated tasks sorted by `position_rank` | `task:read` |
| `POST /tasks/:id/move` | Optimistic LexoRank move + WIP check + event emit | `task:move` + `Idempotency-Key` + `expectedVersion` |
| `POST /tasks/:id/review` | Approve/Reject gated task | `task:approve_review` + **SoD** |
| `DELETE /tasks/:id` | Audited deletion (explicit DENY overrides win) | `task:delete` |
| `POST /rbac/guest-shares` | Share project/task with external Guest | `guest:share` |
| `GET /audit-logs` | Read hash-chained immutable audit trail | `audit:read` |
| `GET /events/stream` | Real-time tenant SSE stream | Auth |

### Domain Events (Transactional Outbox)
All emitted atomically with DB mutations:
- `card.moved` — `{ taskId, taskKey, fromColumnId, toColumnId, positionRank, version }`
- `wip.exceeded` — `{ boardId, columnName, currentCount, wipLimit }`
- `portfolio.health_changed` — `{ projectId, previousStatus, nextStatus }`
- `project.gate_approved` — `{ projectId, approvedBy }`
- `task.reviewed` — `{ taskId, decision, reviewerId }`
- `rbac.changed` / `audit.logged`

### Hierarchical RBAC Precedence (Deterministic)
1. **Explicit `DENY` override** (highest precedence anywhere along `org → portfolio → project → board → task`)
2. **Separation of Duties (SoD)** — blocks self-approval on `task:approve_review` and `portfolio:approve_gate`
3. **Guest isolation** — strictly scoped to active `guest_shares`; blocks org directory & unrelated boards
4. **Explicit `ALLOW` override**
5. **Inherited Role Bindings** across the nested scope chain
6. **Default `DENY`** (least privilege)

---

## 4. Frontend State & UX Architecture

- **High-Density Workspace**: Fixed slim left navigation (`228px`), sticky global search bar with live RBAC Role Switcher, crisp `1px` borders, `tabular-nums` INR currency formatting (`₹18.5 L` / `₹1.85 Cr`), light/dark CSS variables.
- **State Model**: `PlannerProvider` (`frontend/src/lib/store.tsx`) maintains normalized arrays (`portfolios`, `projects`, `boards`, `tasks`, `risks`, `resources`, `roleBindings`, `policyOverrides`, `guestShares`, `auditLogs`), persisted seamlessly to `localStorage` with backend health detection & API sync hook (`apiClient.ts`).
- **Optimistic DnD**: Moving a card computes `rankBetween(prevRank, nextRank)` client-side instantly (zero spinner latency), emits WIP warnings immediately, and sends `expectedVersion` + `Idempotency-Key` to the backend.
- **Keyboard-First UX**: `g+d/p/b/c/m/t/r/a` view switching, `/` search focus, `n` quick task, `?` shortcuts overlay, `Esc` close drawer/modal.
- **Virtualization Path**: Above ~150 cards per column or ~2,000 portfolio rows, swap the map loop for `@tanstack/react-virtual` (only viewport rows mount in DOM while preserving drag anchors).

---

## 5. Security, Scale Bottlenecks & Phased Rollout

### Security Controls
- **Attachment Safety**: Direct browser-to-S3 presigned PUTs → quarantine bucket → ClamAV scan (`av_scan_status`: `pending → clean | quarantined`) → signed download only when `clean`.
- **Rate Limiting**: Sliding-window per-IP + per-user (`x-ratelimit-*` headers) in API + Nginx `limit_req_zone`.
- **Immutable Audit**: PostgreSQL `BEFORE UPDATE OR DELETE` trigger rejects tampering; entries carry `prev_hash` + `entry_hash` chain.
- **Secrets**: Zero secrets in Git; CI/CD injects `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` via GitHub Secrets.

### Exact Bottlenecks at 10x and 100x Tenant Growth

| Scale | What Breaks First | Root Cause | Concrete Fix |
|---|---|---|---|
| **10x** (~500 tenants, ~5M tasks) | 1. In-memory SSE client map & rate limiter<br/>2. Unbounded `audit_logs` table<br/>3. Heavy rollup dashboard queries | Single Node instance holds SSE sockets; sequential audit scans; cross-table KPI joins. | 1. Add **Redis** pub/sub for SSE fan-out & sliding-window rate limits.<br/>2. Range-partition `audit_logs` by month (`created_at`).<br/>3. Add **materialized rollup views** refreshed on outbox events + PgBouncer transaction pooling. |
| **100x** (~5,000 tenants, ~100M tasks) | 1. Single PostgreSQL primary write IOPS<br/>2. Outbox polling lock contention<br/>3. Hot-spot noisy-neighbor tenant<br/>4. VeraCrypt manual reboot RTO | Single VPS disk ceiling; `SELECT ... FOR UPDATE` on outbox; shared compute pool. | 1. Shard/read-split with **Citus** or dedicated DB pools for whale Enterprise tenants.<br/>2. Replace outbox polling with **Debezium CDC → Kafka/NATS**.<br/>3. Offload analytics/Gantt/cycle-time rollups to **ClickHouse**.<br/>4. Migrate from manual VeraCrypt mount to **KMS-backed LUKS2 + multi-AZ HA failover** (while retaining envelope encryption per tenant). |

### Phased MVP-to-Scale Rollout
1. **Phase 1 — MVP (Current Delivery)**: Single VPS (`147.79.67.234`), VeraCrypt-encrypted PostgreSQL 16 with RLS, Next.js 15 + Node.js API, Dual-Tier Kanban, 8-role RBAC + SoD + Audit Trail, GitHub Actions CI/CD.
2. **Phase 2 — Growth (10x)**: Managed S3 + ClamAV worker, Redis for SSE/rate-limits/session cache, PgBouncer, Stripe/Razorpay INR billing webhooks, monthly `audit_logs` partitioning.
3. **Phase 3 — Enterprise Scale (100x)**: Multi-AZ HA Postgres with KMS envelope encryption, read replicas + ClickHouse analytics, Debezium CDC outbox, SSO/SCIM provisioning, dedicated whale-tenant isolation tiers.
