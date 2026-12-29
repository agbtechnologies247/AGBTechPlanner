# AGBTech Portfolio Project Management Planner

A production-ready, multi-tenant **Portfolio & Project Management Planner** with **Dual-Tier Kanban**, **Hierarchical RBAC (8 roles + nested scoping + explicit deny + Separation of Duties)**, **INR budgeting**, **LexoRank drag-and-drop**, **Risk/Decision rollups**, **Timeline/Gantt**, and **Immutable Audit Trail**.

## Repository Structure

| Path | Description |
|---|---|
| `frontend/` | **Next.js 15 + React 19 + TypeScript + Tailwind CSS v4** high-density web app with light/dark mode, keyboard shortcuts, CSV/JSON export, and local-first persistence. |
| `backend/` | **Node.js 22 + Express + TypeScript + PostgreSQL 16** REST API with Hierarchical RBAC engine, `Idempotency-Key` guard, rate limiting, LexoRank ordering, outbox events, and SSE real-time sync. |
| `backend/db/migrations/` | Full PostgreSQL DDL (`001_init.sql`, `002_rls_and_outbox.sql`) with `FORCE ROW LEVEL SECURITY`, hash-chained immutable `audit_logs` trigger, `outbox_events`, and `idempotency_keys`. |
| `infra/veracrypt/` | VeraCrypt AES-256-XTS encryption runbook & hardened mount helper for VPS `147.79.67.234`. |
| `infra/nginx/planner.conf` | Nginx reverse proxy with TLS, rate limiting, and unbuffered SSE streaming. |
| `.github/workflows/ci-cd.yml` | GitHub Actions CI/CD pipeline for `agbtechnologies247/AGBTechPlanner` deploying backend to `root@147.79.67.234` via GitHub Secrets. |
| `docs/ARCHITECTURE.md` | Principal Architect specification covering all 5 deliverables & 10x/100x bottleneck analysis. |

## Quick Start (Local Development)

### Option A — Instant UI + Backend (zero DB setup)
```powershell
# Terminal 1: Backend API (uses in-memory store seeded with identical domain data)
cd backend
npm install
npm run dev

# Terminal 2: Next.js Frontend
cd frontend
npm install
npm run dev
```
Open **http://localhost:3000** — the frontend also persists locally in `localStorage` even if the backend isn't running, so it works immediately with 4 realistic INR sample projects.

### Option B — Full Stack with PostgreSQL 16 (Docker)
```powershell
docker compose up --build
```
Run database migrations + seed:
```powershell
cd backend
$env:DATABASE_URL="postgresql://planner_app:change_me_local_dev@localhost:5432/agbtech_planner"
npm run migrate -- --seed
```

## Testing Hierarchical RBAC & Live Role Switcher
Use the **Role Switcher** in the top navigation bar to immediately test all 8 roles:
1. **Ananya (Org Admin)** — Full access across all 4 projects, billing, custom roles & deny overrides.
2. **Rohan (Portfolio Manager)** — Assigned to `PF-CORE` (UPI, Pulse, AI). `Vault` stays hidden!
3. **Priya (Project Manager)** — Owns `UPI` & `PLS`; can configure columns/WIP limits, cannot self-approve own tasks (SoD).
4. **Vikram (Member)** — Blocked from `task:delete` on `Vault` via **explicit DENY override** (SOC2).
5. **Meera (Reviewer)** — Can approve/reject tasks in `In Review`, cannot modify board structure.
6. **Kabir (Viewer)** — Read-only across assigned portfolio (`PF-CORE`).
7. **Siddharth (Guest)** — Sees **only** explicitly shared `UPI` project; no org directory or unrelated boards.
8. **Neha (Resource Manager)** — Can edit team capacity/allocations without altering Kanban workflows.

Run automated backend RBAC & LexoRank tests:
```powershell
cd backend
npm test
```

## Keyboard Shortcuts
- `g` then `d` / `p` / `b` / `c` / `m` / `t` / `r` / `a` / `s` — Navigate views
- `/` — Focus global search
- `n` — Quick-create new task
- `?` — Shortcuts modal
- `Esc` — Close drawer/modal
