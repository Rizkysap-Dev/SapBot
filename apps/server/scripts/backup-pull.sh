#!/usr/bin/env bash
set -euo pipefail
umask 077

# Portable off-host backup script for SapBot VPS (Docker container or local node process).
# Produces a consistent SQLite VACUUM INTO snapshot plus vault key, workspace, CLI auth
# (.cli-home), and browser profiles, with SHA-256 verification and optional full-bundle
# OpenSSL AES-256 encryption.

BACKUP_DIR="${SAPBOT_BACKUP_DIR:-./backups}"
KEEP_COUNT="${SAPBOT_BACKUP_KEEP:-7}"
CONTAINER_NAME="${SAPBOT_CONTAINER_NAME:-sapbot-server}"
INCLUDE_CLI_AUTH="${SAPBOT_BACKUP_INCLUDE_CLI_AUTH:-1}"
INCLUDE_BROWSER_PROFILES="${SAPBOT_BACKUP_INCLUDE_BROWSER_PROFILES:-1}"
ENCRYPT_BUNDLE="${SAPBOT_BACKUP_ENCRYPT:-0}"

usage() {
  cat <<'EOF'
Usage: backup-pull.sh [options]

Options:
  --out-dir <dir>              Destination directory (default: $SAPBOT_BACKUP_DIR or ./backups)
  --keep <n>                   Number of recent backups to retain (default: $SAPBOT_BACKUP_KEEP or 7)
  --container <name>           Docker container name (default: $SAPBOT_CONTAINER_NAME or sapbot-server)
  --include-cli-auth           Include .cli-home OAuth/CLI credentials (default: enabled)
  --no-cli-auth                Skip .cli-home backup
  --include-browser-profiles   Include browser-profiles directory (default: enabled)
  --no-browser-profiles        Skip browser-profiles backup
  --encrypt                    Encrypt the full backup bundle with AES-256-CBC PBKDF2 (requires SAPBOT_BACKUP_PASSPHRASE)
  -h, --help                   Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --out-dir)
      BACKUP_DIR="${2:?Missing value after --out-dir}"
      shift 2
      ;;
    --keep)
      KEEP_COUNT="${2:?Missing value after --keep}"
      shift 2
      ;;
    --container)
      CONTAINER_NAME="${2:?Missing value after --container}"
      shift 2
      ;;
    --include-cli-auth)
      INCLUDE_CLI_AUTH="1"
      shift
      ;;
    --no-cli-auth)
      INCLUDE_CLI_AUTH="0"
      shift
      ;;
    --include-browser-profiles)
      INCLUDE_BROWSER_PROFILES="1"
      shift
      ;;
    --no-browser-profiles)
      INCLUDE_BROWSER_PROFILES="0"
      shift
      ;;
    --encrypt)
      ENCRYPT_BUNDLE="1"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [ "$ENCRYPT_BUNDLE" = "1" ]; then
  if [ -z "${SAPBOT_BACKUP_PASSPHRASE:-}" ]; then
    echo "Error: --encrypt requires SAPBOT_BACKUP_PASSPHRASE to be set." >&2
    exit 1
  fi
  if ! command -v openssl >/dev/null 2>&1; then
    echo "Error: openssl is required when --encrypt is enabled." >&2
    exit 1
  fi
else
  if [ -t 2 ]; then
    echo "Notice: Database, workspace, and profile archives are unencrypted unless --encrypt is used. Store backups on encrypted storage." >&2
  else
    echo "Notice: Database, workspace, and profile archives are unencrypted unless --encrypt is used. Store backups on encrypted storage."
  fi
fi

STAMP="$(date -u +%Y%m%d-%H%M%SZ)"
BASE_NAME="sapbot-backup-${STAMP}"
OUT_FILE="${BASE_NAME}.db"

mkdir -p "$BACKUP_DIR"

CONTAINER_TMP=""
cleanup_container_tmp() {
  if [ -n "$CONTAINER_TMP" ] && command -v docker >/dev/null 2>&1; then
    docker exec "$CONTAINER_NAME" rm -f \
      "$CONTAINER_TMP" \
      "${CONTAINER_TMP}.vault-key" \
      "${CONTAINER_TMP}.workspace.tar.gz" \
      "${CONTAINER_TMP}.cli-home.tar.gz" \
      "${CONTAINER_TMP}.browser-profiles.tar.gz" \
      "${CONTAINER_TMP}.provider-accounts.tar.gz" \
      "${CONTAINER_TMP}.provider-auth-confirmed.tar.gz" \
      "${CONTAINER_TMP}.gh-config.tar.gz" \
      "${CONTAINER_TMP}.plugins.tar.gz" >/dev/null 2>&1 || true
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
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.workspace.tar.gz" "${BACKUP_DIR}/${BASE_NAME}.workspace.tar.gz"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.workspace.tar.gz" 2>/dev/null || true
  fi

  if [ "$INCLUDE_CLI_AUTH" = "1" ] && docker exec "$CONTAINER_NAME" test -d "${CONTAINER_DATA_DIR}/.cli-home"; then
    docker exec "$CONTAINER_NAME" tar -czf "${CONTAINER_TMP}.cli-home.tar.gz" \
      --exclude="SingletonLock" --exclude="SingletonCookie" --exclude="SingletonSocket" \
      -C "$CONTAINER_DATA_DIR" ".cli-home"
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.cli-home.tar.gz" "${BACKUP_DIR}/${BASE_NAME}.cli-home.tar.gz"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.cli-home.tar.gz" 2>/dev/null || true
  fi

  if [ "$INCLUDE_BROWSER_PROFILES" = "1" ] && docker exec "$CONTAINER_NAME" test -d "${CONTAINER_DATA_DIR}/browser-profiles"; then
    docker exec "$CONTAINER_NAME" tar -czf "${CONTAINER_TMP}.browser-profiles.tar.gz" \
      --exclude="SingletonLock" --exclude="SingletonCookie" --exclude="SingletonSocket" \
      --exclude="Cache" --exclude="Code Cache" --exclude="GPUCache" \
      -C "$CONTAINER_DATA_DIR" "browser-profiles"
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.browser-profiles.tar.gz" "${BACKUP_DIR}/${BASE_NAME}.browser-profiles.tar.gz"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.browser-profiles.tar.gz" 2>/dev/null || true
  fi

  if docker exec "$CONTAINER_NAME" test -d "${CONTAINER_DATA_DIR}/provider-accounts"; then
    docker exec "$CONTAINER_NAME" tar -czf "${CONTAINER_TMP}.provider-accounts.tar.gz" -C "$CONTAINER_DATA_DIR" "provider-accounts"
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.provider-accounts.tar.gz" "${BACKUP_DIR}/${BASE_NAME}.provider-accounts.tar.gz"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.provider-accounts.tar.gz" 2>/dev/null || true
  fi
  if docker exec "$CONTAINER_NAME" test -d "${CONTAINER_DATA_DIR}/provider-auth-confirmed"; then
    docker exec "$CONTAINER_NAME" tar -czf "${CONTAINER_TMP}.provider-auth-confirmed.tar.gz" -C "$CONTAINER_DATA_DIR" "provider-auth-confirmed"
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.provider-auth-confirmed.tar.gz" "${BACKUP_DIR}/${BASE_NAME}.provider-auth-confirmed.tar.gz"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.provider-auth-confirmed.tar.gz" 2>/dev/null || true
  fi
  if docker exec "$CONTAINER_NAME" test -d "${CONTAINER_DATA_DIR}/.config/gh"; then
    docker exec "$CONTAINER_NAME" tar -czf "${CONTAINER_TMP}.gh-config.tar.gz" -C "$CONTAINER_DATA_DIR" ".config/gh"
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.gh-config.tar.gz" "${BACKUP_DIR}/${BASE_NAME}.gh-config.tar.gz"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.gh-config.tar.gz" 2>/dev/null || true
  fi
  if docker exec "$CONTAINER_NAME" test -d "${CONTAINER_DATA_DIR}/plugins"; then
    docker exec "$CONTAINER_NAME" tar -czf "${CONTAINER_TMP}.plugins.tar.gz" -C "$CONTAINER_DATA_DIR" "plugins"
    docker cp "${CONTAINER_NAME}:${CONTAINER_TMP}.plugins.tar.gz" "${BACKUP_DIR}/${BASE_NAME}.plugins.tar.gz"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.plugins.tar.gz" 2>/dev/null || true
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
    tar -czf "${BACKUP_DIR}/${BASE_NAME}.workspace.tar.gz" -C "$(dirname "$WORKSPACE_DIR")" "$(basename "$WORKSPACE_DIR")"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.workspace.tar.gz" 2>/dev/null || true
  fi
  if [ "$INCLUDE_CLI_AUTH" = "1" ] && [ -d "${DATA_DIR}/.cli-home" ]; then
    tar -czf "${BACKUP_DIR}/${BASE_NAME}.cli-home.tar.gz" \
      --exclude="SingletonLock" --exclude="SingletonCookie" --exclude="SingletonSocket" \
      -C "$DATA_DIR" ".cli-home"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.cli-home.tar.gz" 2>/dev/null || true
  fi
  if [ "$INCLUDE_BROWSER_PROFILES" = "1" ] && [ -d "${DATA_DIR}/browser-profiles" ]; then
    tar -czf "${BACKUP_DIR}/${BASE_NAME}.browser-profiles.tar.gz" \
      --exclude="SingletonLock" --exclude="SingletonCookie" --exclude="SingletonSocket" \
      --exclude="Cache" --exclude="Code Cache" --exclude="GPUCache" \
      -C "$DATA_DIR" "browser-profiles"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.browser-profiles.tar.gz" 2>/dev/null || true
  fi
  if [ -d "${DATA_DIR}/provider-accounts" ]; then
    tar -czf "${BACKUP_DIR}/${BASE_NAME}.provider-accounts.tar.gz" -C "$DATA_DIR" "provider-accounts"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.provider-accounts.tar.gz" 2>/dev/null || true
  fi
  if [ -d "${DATA_DIR}/provider-auth-confirmed" ]; then
    tar -czf "${BACKUP_DIR}/${BASE_NAME}.provider-auth-confirmed.tar.gz" -C "$DATA_DIR" "provider-auth-confirmed"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.provider-auth-confirmed.tar.gz" 2>/dev/null || true
  fi
  if [ -d "${DATA_DIR}/.config/gh" ]; then
    tar -czf "${BACKUP_DIR}/${BASE_NAME}.gh-config.tar.gz" -C "$DATA_DIR" ".config/gh"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.gh-config.tar.gz" 2>/dev/null || true
  fi
  if [ -d "${DATA_DIR}/plugins" ]; then
    tar -czf "${BACKUP_DIR}/${BASE_NAME}.plugins.tar.gz" -C "$DATA_DIR" "plugins"
    chmod 600 "${BACKUP_DIR}/${BASE_NAME}.plugins.tar.gz" 2>/dev/null || true
  fi
fi

# Verify non-empty database artifact and build artifact list
if [ ! -s "${BACKUP_DIR}/${OUT_FILE}" ]; then
  echo "Backup failed: ${BACKUP_DIR}/${OUT_FILE} is missing or empty." >&2
  exit 1
fi

sha_targets=("${OUT_FILE}")
for optional_file in \
  "${OUT_FILE}.vault-key" \
  "${BASE_NAME}.workspace.tar.gz" \
  "${BASE_NAME}.cli-home.tar.gz" \
  "${BASE_NAME}.browser-profiles.tar.gz" \
  "${BASE_NAME}.provider-accounts.tar.gz" \
  "${BASE_NAME}.provider-auth-confirmed.tar.gz" \
  "${BASE_NAME}.gh-config.tar.gz" \
  "${BASE_NAME}.plugins.tar.gz"; do
  if [ -f "${BACKUP_DIR}/${optional_file}" ]; then
    sha_targets+=("${optional_file}")
  fi
done

write_and_verify_sha256() {
  local dir="$1"
  local sha_file="$2"
  shift 2
  (
    cd "$dir"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum "$@" > "$sha_file"
      sha256sum -c "$sha_file" >/dev/null
    elif command -v shasum >/dev/null 2>&1; then
      shasum -a 256 "$@" > "$sha_file"
      shasum -a 256 -c "$sha_file" >/dev/null
    else
      echo "Neither sha256sum nor shasum is available to verify backup checksums." >&2
      exit 1
    fi
  )
  chmod 600 "${dir}/${sha_file}" 2>/dev/null || true
}

if [ "$ENCRYPT_BUNDLE" = "1" ]; then
  BUNDLE_ENC="${BASE_NAME}.bundle.tar.gz.enc"
  SHA_FILE="${BUNDLE_ENC}.sha256"
  export SAPBOT_BACKUP_PASSPHRASE
  (
    cd "$BACKUP_DIR"
    tar -czf - "${sha_targets[@]}" | \
      openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:SAPBOT_BACKUP_PASSPHRASE -out "$BUNDLE_ENC"
  )
  chmod 600 "${BACKUP_DIR}/${BUNDLE_ENC}" 2>/dev/null || true
  for part in "${sha_targets[@]}"; do
    rm -f -- "${BACKUP_DIR}/${part}"
  done
  write_and_verify_sha256 "$BACKUP_DIR" "$SHA_FILE" "$BUNDLE_ENC"
  PRIMARY_ARTIFACT="${BACKUP_DIR}/${BUNDLE_ENC}"
else
  SHA_FILE="${OUT_FILE}.sha256"
  write_and_verify_sha256 "$BACKUP_DIR" "$SHA_FILE" "${sha_targets[@]}"
  PRIMARY_ARTIFACT="${BACKUP_DIR}/${OUT_FILE}"
fi

# Prune older backups beyond KEEP_COUNT
if [ "$KEEP_COUNT" -gt 0 ]; then
  (ls -1t "${BACKUP_DIR}"/sapbot-backup-*.db 2>/dev/null || true) | tail -n +"$((KEEP_COUNT + 1))" | while IFS= read -r old_backup; do
    base="${old_backup%.db}"
    rm -f -- \
      "$old_backup" \
      "${old_backup}.vault-key" \
      "${old_backup}.sha256" \
      "${base}.workspace.tar.gz" \
      "${base}.cli-home.tar.gz" \
      "${base}.browser-profiles.tar.gz" \
      "${base}.provider-accounts.tar.gz" \
      "${base}.provider-auth-confirmed.tar.gz" \
      "${base}.gh-config.tar.gz" \
      "${base}.plugins.tar.gz"
  done
  (ls -1t "${BACKUP_DIR}"/sapbot-backup-*.bundle.tar.gz.enc 2>/dev/null || true) | tail -n +"$((KEEP_COUNT + 1))" | while IFS= read -r old_enc; do
    rm -f -- "$old_enc" "${old_enc}.sha256"
  done
fi

echo "Saved and verified portable backup: ${PRIMARY_ARTIFACT} (checksum: ${BACKUP_DIR}/${SHA_FILE})"
