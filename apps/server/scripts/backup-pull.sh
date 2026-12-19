#!/usr/bin/env bash
set -euo pipefail
umask 077
if [ -t 2 ]; then
  echo "Database and workspace archives are unencrypted. A passphrase protects only the separate vault key. Use encrypted storage." >&2
else
  echo "Database and workspace archives are unencrypted. A passphrase protects only the separate vault key. Use encrypted storage."
fi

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

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_ENTRY=""
for candidate in \
  "${SCRIPT_DIR}/../dist/index.mjs" \
  "apps/server/dist/index.mjs" \
  "dist/index.mjs"; do
  if [ -f "$candidate" ]; then
    SERVER_ENTRY="$candidate"
    break
  fi
done
if [ -z "$SERVER_ENTRY" ]; then
  SERVER_ENTRY="${SCRIPT_DIR}/../dist/index.mjs"
fi

if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
  CONTAINER_DATA_DIR="$(docker exec "$CONTAINER_NAME" sh -c 'printf %s "${SAPBOT_DATA_DIR:-/data/sapbot}"' 2>/dev/null || printf '/data/sapbot')"
  CONTAINER_WORKSPACE_DIR="$(docker exec "$CONTAINER_NAME" sh -c 'printf %s "${SAPBOT_WORKSPACE_DIR:-${SAPBOT_DATA_DIR:-/data/sapbot}/SapBot}"' 2>/dev/null || printf '%s/SapBot' "$CONTAINER_DATA_DIR")"
  CONTAINER_TMP="${CONTAINER_DATA_DIR}/.tmp-${OUT_FILE}"
  if [ -n "${SAPBOT_BACKUP_PASSPHRASE:-}" ]; then
    export SAPBOT_BACKUP_PASSPHRASE
    docker exec -e SAPBOT_BACKUP_PASSPHRASE "$CONTAINER_NAME" node apps/server/dist/index.mjs --export-backup "$CONTAINER_TMP"
  else
    docker exec "$CONTAINER_NAME" node apps/server/dist/index.mjs --export-backup "$CONTAINER_TMP"
  fi
  docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}" "${BACKUP_DIR}/${OUT_FILE}"
  chmod 600 "${BACKUP_DIR}/${OUT_FILE}" 2>/dev/null || true
  if docker exec "$CONTAINER_NAME" test -f "${CONTAINER_TMP}.vault-key"; then
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.vault-key" "${BACKUP_DIR}/${OUT_FILE}.vault-key"
    chmod 600 "${BACKUP_DIR}/${OUT_FILE}.vault-key" 2>/dev/null || true
  fi
  if docker exec "$CONTAINER_NAME" test -d "$CONTAINER_WORKSPACE_DIR"; then
    docker exec "$CONTAINER_NAME" tar -czf "${CONTAINER_TMP}.workspace.tar.gz" -C "$(dirname "$CONTAINER_WORKSPACE_DIR")" "$(basename "$CONTAINER_WORKSPACE_DIR")"
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.workspace.tar.gz" "${BACKUP_DIR}/${OUT_FILE%.db}.workspace.tar.gz"
    chmod 600 "${BACKUP_DIR}/${OUT_FILE%.db}.workspace.tar.gz" 2>/dev/null || true
  fi
  cleanup_container_tmp
  CONTAINER_TMP=""
else
  node "$SERVER_ENTRY" --export-backup "${BACKUP_DIR}/${OUT_FILE}"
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

# Verify non-empty database artifact and write/verify SHA-256 manifest
if [ ! -s "${BACKUP_DIR}/${OUT_FILE}" ]; then
  echo "Backup failed: ${BACKUP_DIR}/${OUT_FILE} is missing or empty." >&2
  exit 1
fi

SHA_FILE="${OUT_FILE}.sha256"
sha_targets=("${OUT_FILE}")
if [ -f "${BACKUP_DIR}/${OUT_FILE}.vault-key" ]; then
  sha_targets+=("${OUT_FILE}.vault-key")
fi
if [ -f "${BACKUP_DIR}/${OUT_FILE%.db}.workspace.tar.gz" ]; then
  sha_targets+=("${OUT_FILE%.db}.workspace.tar.gz")
fi

(
  cd "$BACKUP_DIR"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${sha_targets[@]}" > "$SHA_FILE"
    sha256sum -c "$SHA_FILE" >/dev/null
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "${sha_targets[@]}" > "$SHA_FILE"
    shasum -a 256 -c "$SHA_FILE" >/dev/null
  else
    echo "Neither sha256sum nor shasum is available to verify backup checksums." >&2
    exit 1
  fi
)
chmod 600 "${BACKUP_DIR}/${SHA_FILE}" 2>/dev/null || true

# Prune older backups beyond KEEP_COUNT
if [ "$KEEP_COUNT" -gt 0 ]; then
  ls -1t "${BACKUP_DIR}"/sapbot-backup-*.db 2>/dev/null | tail -n +"$((KEEP_COUNT + 1))" | while IFS= read -r old_backup; do
    rm -f -- "$old_backup" "${old_backup}.vault-key" "${old_backup}.sha256" "${old_backup%.db}.workspace.tar.gz"
  done
fi

echo "Saved and verified portable backup: ${BACKUP_DIR}/${OUT_FILE} (checksum: ${BACKUP_DIR}/${SHA_FILE})"
