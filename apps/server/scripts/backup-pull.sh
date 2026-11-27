#!/usr/bin/env bash
set -euo pipefail
umask 077

# Portable off-host backup script for SapBot VPS (Docker container or local node process).
# Produces a consistent SQLite VACUUM INTO snapshot and retains the newest backups.

BACKUP_DIR="${SAPBOT_BACKUP_DIR:-./backups}"
KEEP_COUNT="${SAPBOT_BACKUP_KEEP:-7}"
CONTAINER_NAME="${SAPBOT_CONTAINER_NAME:-sapbot-server}"
STAMP="$(date -u +%Y%m%d-%H%M%SZ)"
OUT_FILE="sapbot-backup-${STAMP}.db"

mkdir -p "$BACKUP_DIR"

CONTAINER_TMP=""
cleanup_container_tmp() {
  if [ -n "$CONTAINER_TMP" ] && command -v docker >/dev/null 2>&1; then
    docker exec "$CONTAINER_NAME" rm -f "$CONTAINER_TMP" "${CONTAINER_TMP}.vault-key" "${CONTAINER_TMP}.workspace.tar.gz" >/dev/null 2>&1 || true
  fi
}
trap cleanup_container_tmp EXIT

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
  CONTAINER_TMP="/data/sapbot/.tmp-${OUT_FILE}"
  if [ -n "${SAPBOT_BACKUP_PASSPHRASE:-}" ]; then
    docker exec -e SAPBOT_BACKUP_PASSPHRASE="$SAPBOT_BACKUP_PASSPHRASE" "$CONTAINER_NAME" node apps/server/dist/index.mjs --export-backup "$CONTAINER_TMP"
  else
    docker exec "$CONTAINER_NAME" node apps/server/dist/index.mjs --export-backup "$CONTAINER_TMP"
  fi
  docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}" "${BACKUP_DIR}/${OUT_FILE}"
  chmod 600 "${BACKUP_DIR}/${OUT_FILE}" 2>/dev/null || true
  if docker exec "$CONTAINER_NAME" test -f "${CONTAINER_TMP}.vault-key"; then
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.vault-key" "${BACKUP_DIR}/${OUT_FILE}.vault-key"
    chmod 600 "${BACKUP_DIR}/${OUT_FILE}.vault-key" 2>/dev/null || true
  fi
  if docker exec "$CONTAINER_NAME" test -d "/data/sapbot/SapBot"; then
    docker exec "$CONTAINER_NAME" tar -czf "${CONTAINER_TMP}.workspace.tar.gz" -C /data/sapbot SapBot
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.workspace.tar.gz" "${BACKUP_DIR}/${OUT_FILE%.db}.workspace.tar.gz"
    chmod 600 "${BACKUP_DIR}/${OUT_FILE%.db}.workspace.tar.gz" 2>/dev/null || true
  fi
  cleanup_container_tmp
  CONTAINER_TMP=""
else
  node apps/server/dist/index.mjs --export-backup "${BACKUP_DIR}/${OUT_FILE}"
  chmod 600 "${BACKUP_DIR}/${OUT_FILE}" 2>/dev/null || true
  if [ -f "${BACKUP_DIR}/${OUT_FILE}.vault-key" ]; then
    chmod 600 "${BACKUP_DIR}/${OUT_FILE}.vault-key" 2>/dev/null || true
  fi
  DATA_DIR="${SAPBOT_DATA_DIR:-$HOME/.sapbot-server}"
  WORKSPACE_DIR="${SAPBOT_WORKSPACE_DIR:-${DATA_DIR}/SapBot}"
  if [ -d "$WORKSPACE_DIR" ]; then
    tar -czf "${BACKUP_DIR}/${OUT_FILE%.db}.workspace.tar.gz" -C "$(dirname "$WORKSPACE_DIR")" "$(basename "$WORKSPACE_DIR")"
    chmod 600 "${BACKUP_DIR}/${OUT_FILE%.db}.workspace.tar.gz" 2>/dev/null || true
  fi
fi

# Prune older backups beyond KEEP_COUNT
if [ "$KEEP_COUNT" -gt 0 ]; then
  ls -1t "${BACKUP_DIR}"/sapbot-backup-*.db 2>/dev/null | tail -n +"$((KEEP_COUNT + 1))" | while IFS= read -r old_backup; do
    rm -f -- "$old_backup" "${old_backup}.vault-key" "${old_backup%.db}.workspace.tar.gz"
  done
fi

echo "Saved portable backup: ${BACKUP_DIR}/${OUT_FILE}"
