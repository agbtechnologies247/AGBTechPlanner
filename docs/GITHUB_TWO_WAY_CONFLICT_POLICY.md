# GitHub Two-Way Sync Conflict Policy (Draft — Awaiting Approval)

> **Status:** `DRAFT` — Two-way sync is **NOT enabled**. All integrations remain `one_way_readonly` until this policy is explicitly approved.

## Proposed Field Ownership

| Field | Authoritative Source | Reason |
| --- | --- | --- |
| `title`, `description`, `labels`, `externalUrl`, `repoIsPrivate` | GitHub | Canonical issue/PR content lives in GitHub. |
| `status` / `columnId` | Configurable per project (default: Planner once review gate enabled) | Prevents external status flips from bypassing Planner's SoD review gate. |
| `assigneeId` | Mapped via `loginUserMap` (unmapped logins never wipe stored assignee) | Preserves Planner accountability for non-GitHub teammates. |
| `reviewStatus`, `estimateHours`, `loggedHours`, `dueDate` | Planner only | Internal governance & capacity data must never be overwritten by GitHub. |

## Conflict Resolution & Loop Prevention
1. **Echo Suppression:** Every outbound Planner mutation writes an `outbound_hash` and skips webhook events matching that exact hash within a 2-minute window.
2. **Stale Write Protection:** Compare `remote_updated_at` against `last_synced_at`; never silently overwrite a newer change on either side.
3. **Review Gate Protection:** Remote status moves into `Done` on a gated board are queued as `In Review` (status conflict flagged) rather than bypassing SoD review.
4. **Dead-Letter Visibility:** Conflicts appear in the integration status panel with one-click "Keep Planner" / "Accept GitHub" resolution and full audit log entries.
