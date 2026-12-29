#!/usr/bin/env bash
set -euo pipefail

# Hardened VeraCrypt mount helper for PostgreSQL PGDATA on 147.79.67.234
VOLUME_FILE="${VOLUME_FILE:-/var/secure-volumes/pgdata.vc}"
MOUNT_POINT="${MOUNT_POINT:-/mnt/secure-pgdata}"
SENTINEL="${MOUNT_POINT}/.veracrypt_mounted"

case "${1:-status}" in
  mount)
    if [[ -f "${SENTINEL}" ]]; then
      echo "VeraCrypt volume already mounted at ${MOUNT_POINT}"
      exit 0
    fi
    if [[ ! -f "${VOLUME_FILE}" ]]; then
      echo "ERROR: Container file not found: ${VOLUME_FILE}" >&2
      exit 1
    fi
    mkdir -p "${MOUNT_POINT}"
    echo "Mounting ${VOLUME_FILE} -> ${MOUNT_POINT} (enter passphrase interactively)..."
    veracrypt --text --protect-hidden=no "${VOLUME_FILE}" "${MOUNT_POINT}"
    if [[ ! -f "${SENTINEL}" ]]; then
      echo "WARNING: Mounted volume missing sentinel file ${SENTINEL}" >&2
      exit 1
    fi
    echo "Mounted successfully. Ready to start PostgreSQL / Docker."
    ;;
  unmount)
    echo "Stopping API & PostgreSQL before unmounting..."
    systemctl stop postgresql || true
    veracrypt --text -d "${MOUNT_POINT}"
    echo "Unmounted ${MOUNT_POINT}."
    ;;
  status)
    if [[ -f "${SENTINEL}" ]]; then
      echo "OK: Encrypted volume mounted at ${MOUNT_POINT}"
      df -h "${MOUNT_POINT}"
    else
      echo "LOCKED: Encrypted volume NOT mounted at ${MOUNT_POINT}" >&2
      exit 2
    fi
    ;;
  *)
    echo "Usage: $0 {mount|unmount|status}" >&2
    exit 1
    ;;
esac
