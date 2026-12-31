#!/usr/bin/env bash
set -euo pipefail

# Nightly encrypted PostgreSQL backup with off-server copy and Slack failure alert.
# Required env:
#   BACKUP_DATABASE_URL   (owner or read-only backup role)
#   BACKUP_GPG_RECIPIENT  (GPG public key ID/email for encryption)
#   BACKUP_REMOTE_DEST    (e.g. s3://bucket/planner-backups or user@host:/backups)
# Optional env:
#   BACKUP_DIR            (default /var/backups/agbtech-planner)
#   SLACK_OPS_WEBHOOK_URL (alerts private Slack ops channel on failure)

BACKUP_DIR="${BACKUP_DIR:-/var/backups/agbtech-planner}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/agbtech_planner_${STAMP}.sql.gz.gpg"

alert_fail() {
  local msg="ALERT: AGBTech Planner backup failed at ${STAMP}: $1"
  echo "$msg" >&2
  if [ -n "${SLACK_OPS_WEBHOOK_URL:-}" ]; then
    curl -sf -X POST -H 'Content-Type: application/json' \
      -d "{\"text\":\"${msg}\"}" "$SLACK_OPS_WEBHOOK_URL" || true
  fi
  exit 1
}

trap 'alert_fail "unexpected error on line $LINENO"' ERR

: "${BACKUP_DATABASE_URL:?BACKUP_DATABASE_URL is required}"
: "${BACKUP_GPG_RECIPIENT:?BACKUP_GPG_RECIPIENT is required}"
: "${BACKUP_REMOTE_DEST:?BACKUP_REMOTE_DEST is required}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

pg_dump --no-owner --no-privileges "$BACKUP_DATABASE_URL" \
  | gzip -9 \
  | gpg --batch --yes --encrypt --recipient "$BACKUP_GPG_RECIPIENT" -o "$OUT_FILE"

test -s "$OUT_FILE"

if command -v rclone >/dev/null 2>&1; then
  rclone copy "$OUT_FILE" "$BACKUP_REMOTE_DEST"
else
  scp "$OUT_FILE" "$BACKUP_REMOTE_DEST/"
fi

# Retain last 14 local encrypted backups
find "$BACKUP_DIR" -name 'agbtech_planner_*.sql.gz.gpg' -mtime +14 -delete
echo "Backup succeeded: $OUT_FILE -> $BACKUP_REMOTE_DEST"
