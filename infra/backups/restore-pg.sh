#!/usr/bin/env bash
set -euo pipefail

# Tested PostgreSQL restore script from an encrypted nightly backup.
# Usage: RESTORE_DATABASE_URL=postgresql://... ./restore-pg.sh /path/to/backup.sql.gz.gpg

BACKUP_FILE="${1:-}"
if [ -z "$BACKUP_FILE" ] || [ ! -f "$BACKUP_FILE" ]; then
  echo "Usage: RESTORE_DATABASE_URL=... $0 /path/to/agbtech_planner_*.sql.gz.gpg" >&2
  exit 1
fi

: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL is required}"

echo "Decrypting and restoring $BACKUP_FILE into target database..."
gpg --batch --yes --decrypt "$BACKUP_FILE" \
  | gunzip -c \
  | psql -v ON_ERROR_STOP=1 "$RESTORE_DATABASE_URL"

echo "Restore complete. Verifying key tables..."
psql -v ON_ERROR_STOP=1 "$RESTORE_DATABASE_URL" \
  -c "SELECT 'organizations' AS tbl, COUNT(*) FROM organizations UNION ALL SELECT 'projects', COUNT(*) FROM projects UNION ALL SELECT 'tasks', COUNT(*) FROM tasks;"
