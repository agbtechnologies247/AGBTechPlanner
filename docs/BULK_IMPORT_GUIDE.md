# Bulk Import Guide (Multiple GitHub Accounts + Local `D:\` Projects)

This script discovers projects across **multiple GitHub accounts** (personal & org) and **local folders** (such as `D:\Shubham_Projects`), deduplicates clones by `owner/repo`, generates **Epics** and **Tasks**, writes a reviewable JSON bundle, and optionally imports everything **idempotently** into AGBTech Planner.

## Safety Rules
- **Dry-run by default** — nothing is written to Planner until you pass `--apply-api`.
- **Never commit tokens or real bundles** — `*.local.json` and `bulk-import-bundle*.json` are gitignored.
- **Strictly additive & idempotent** — re-running skips existing portfolios, projects (by code), and tasks (by title).

## 1. Create your local config
```powershell
Copy-Item backend/scripts/bulk-import.config.example.json backend/scripts/bulk-import.config.local.json
```
Edit `backend/scripts/bulk-import.config.local.json` to list all your GitHub accounts (each pointing to its own env var name like `GH_TOKEN_ORG`, `GH_TOKEN_PERSONAL`, `GH_TOKEN_CLIENT`) and all your `D:\` folders.

## 2. Export tokens into your current PowerShell session (never stored in files)
```powershell
$env:GH_TOKEN_ORG = "ghp_..."
$env:GH_TOKEN_PERSONAL = "ghp_..."
$env:PLANNER_SESSION_COOKIE = "agbtech_session=..."
```
*(In local non-production `DEMO_MODE=true`, you can pass `--demo-user-id user-ananya` instead of `PLANNER_SESSION_COOKIE`.)*

## 3. Run a Dry Run first and inspect the bundle
```powershell
npm --prefix backend run bulk-import
```
Review the printed summary and `backend/scripts/bulk-import-bundle.json`.

Quick local-only scan without a config file:
```powershell
npm --prefix backend run bulk-import -- --local "D:\Shubham_Projects"
```

## 4. Import into AGBTech Planner (Idempotent)
```powershell
npm --prefix backend run bulk-import -- --apply-api
```
You can re-run anytime as new repos, milestones, issues, or local `D:\` projects appear—existing projects and tasks are skipped cleanly with zero duplicates.
