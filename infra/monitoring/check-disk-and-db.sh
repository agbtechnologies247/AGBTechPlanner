#!/usr/bin/env bash
set -euo pipefail

# Periodic VPS health check: disk usage, API health, and PostgreSQL connectivity.
# Alerts SLACK_OPS_WEBHOOK_URL (private ops channel) when thresholds are breached.

DISK_THRESHOLD="${DISK_THRESHOLD:-85}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:4020/api/v1/health}"
CHECK_PATH="${CHECK_PATH:-/mnt/secure-pgdata}"

send_alert() {
  local msg="$1"
  echo "$msg" >&2
  if [ -n "${SLACK_OPS_WEBHOOK_URL:-}" ]; then
    curl -sf -X POST -H 'Content-Type: application/json' \
      -d "{\"text\":\"${msg}\"}" "$SLACK_OPS_WEBHOOK_URL" || true
  fi
}

# 1. Disk usage check
if [ -d "$CHECK_PATH" ]; then
  USAGE="$(df -P "$CHECK_PATH" | awk 'NR==2 {gsub("%",""); print $5}')"
else
  USAGE="$(df -P / | awk 'NR==2 {gsub("%",""); print $5}')"
fi
if [ "$USAGE" -ge "$DISK_THRESHOLD" ]; then
  send_alert "ALERT: AGBTech Planner disk usage at ${USAGE}% (threshold ${DISK_THRESHOLD}%) on ${HOSTNAME}"
fi

# 2. Local API health check
if ! curl -sf --max-time 5 "$HEALTH_URL" >/dev/null; then
  send_alert "ALERT: AGBTech Planner API health check FAILED (${HEALTH_URL}) on ${HOSTNAME}"
  exit 1
fi

# 3. Database check (if DB_CHECK_URL supplied)
if [ -n "${DB_CHECK_URL:-}" ]; then
  if ! pg_isready -d "$DB_CHECK_URL" >/dev/null 2>&1; then
    send_alert "ALERT: AGBTech Planner PostgreSQL check FAILED on ${HOSTNAME}"
    exit 1
  fi
fi

echo "OK: disk=${USAGE}%, api=healthy"
