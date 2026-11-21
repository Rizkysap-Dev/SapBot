#!/usr/bin/env bash
set -euo pipefail

# Portable off-host backup script for SapBot VPS (Docker container or local node process).
# Produces a consistent SQLite VACUUM INTO snapshot and retains the newest backups.

BACKUP_DIR="${SAPBOT_BACKUP_DIR:-./backups}"
KEEP_COUNT="${SAPBOT_BACKUP_KEEP:-7}"
CONTAINER_NAME="${SAPBOT_CONTAINER_NAME:-sapbot-server}"
STAMP="$(date -u +%Y%m%d-%H%M%SZ)"
OUT_FILE="sapbot-backup-${STAMP}.db"

mkdir -p "$BACKUP_DIR"

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
  CONTAINER_TMP="/data/sapbot/.tmp-${OUT_FILE}"
  docker exec "$CONTAINER_NAME" node apps/server/dist/index.mjs --export-backup "$CONTAINER_TMP"
  docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}" "${BACKUP_DIR}/${OUT_FILE}"
  docker exec "$CONTAINER_NAME" rm -f "$CONTAINER_TMP"
else
  node apps/server/dist/index.mjs --export-backup "${BACKUP_DIR}/${OUT_FILE}"
fi

# Prune older backups beyond KEEP_COUNT
if [ "$KEEP_COUNT" -gt 0 ]; then
  ls -1t "${BACKUP_DIR}"/sapbot-backup-*.db 2>/dev/null | tail -n +"$((KEEP_COUNT + 1))" | while IFS= read -r old_backup; do
    rm -f -- "$old_backup"
  done
fi

echo "Saved portable backup: ${BACKUP_DIR}/${OUT_FILE}"
