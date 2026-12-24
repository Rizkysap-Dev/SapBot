#!/usr/bin/env bash
set -euo pipefail
umask 077

# 1-command verified restore script for SapBot VPS (Docker container or local node process).
# Verifies SHA-256 checksums, decrypts optional encrypted bundles, imports DB + vault key +
# workspace, optionally restores .cli-home & browser-profiles, repairs UID/GID 10001:10001
# ownership, and verifies server health.

CONTAINER_NAME="${SAPBOT_CONTAINER_NAME:-sapbot-server}"
DATA_DIR="${SAPBOT_DATA_DIR:-}"
RESTORE_CLI_AUTH="0"
RESTORE_BROWSER_PROFILES="0"
SKIP_VERIFY="0"
PASSPHRASE="${SAPBOT_BACKUP_PASSPHRASE:-}"
SOURCE_PATH=""

usage() {
  cat <<'EOF'
Usage: backup-restore.sh <backup.db | backup.bundle.tar.gz.enc> [options]

Options:
  --container <name>           Docker container name (default: $SAPBOT_CONTAINER_NAME or sapbot-server)
  --data-dir <dir>             Local data directory (forces local host mode instead of Docker)
  --restore-cli-auth           Also restore .cli-home OAuth/CLI credentials if present
  --restore-browser-profiles   Also restore browser-profiles if present
  --all                        Restore DB, vault key, workspace, .cli-home, and browser-profiles
  --passphrase <secret>        Passphrase for encrypted vault key or .bundle.tar.gz.enc
  --skip-verify                Skip SHA-256 checksum verification (not recommended)
  -h, --help                   Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --container)
      CONTAINER_NAME="${2:?Missing value after --container}"
      shift 2
      ;;
    --data-dir)
      DATA_DIR="${2:?Missing value after --data-dir}"
      shift 2
      ;;
    --restore-cli-auth)
      RESTORE_CLI_AUTH="1"
      shift
      ;;
    --restore-browser-profiles)
      RESTORE_BROWSER_PROFILES="1"
      shift
      ;;
    --all)
      RESTORE_CLI_AUTH="1"
      RESTORE_BROWSER_PROFILES="1"
      shift
      ;;
    --passphrase)
      PASSPHRASE="${2:?Missing value after --passphrase}"
      shift 2
      ;;
    --skip-verify)
      SKIP_VERIFY="1"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [ -z "$SOURCE_PATH" ]; then
        SOURCE_PATH="$1"
        shift
      else
        echo "Unexpected positional argument: $1" >&2
        usage >&2
        exit 1
      fi
      ;;
  esac
done

if [ -z "$SOURCE_PATH" ]; then
  echo "Error: missing backup file path." >&2
  usage >&2
  exit 1
fi

if [ ! -f "$SOURCE_PATH" ]; then
  echo "Error: backup file not found: $SOURCE_PATH" >&2
  exit 1
fi

SOURCE_ABS="$(cd "$(dirname "$SOURCE_PATH")" && pwd)/$(basename "$SOURCE_PATH")"
SOURCE_DIR="$(dirname "$SOURCE_ABS")"
SOURCE_FILE="$(basename "$SOURCE_ABS")"

verify_sha256_file() {
  local dir="$1"
  local sha_file="$2"
  if [ "$SKIP_VERIFY" = "1" ]; then
    echo "Warning: skipping SHA-256 verification (--skip-verify)." >&2
    return 0
  fi
  if [ ! -f "${dir}/${sha_file}" ]; then
    echo "Error: checksum manifest not found (${dir}/${sha_file}). Pass --skip-verify to bypass." >&2
    exit 1
  fi
  (
    cd "$dir"
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum -c "$sha_file"
    elif command -v shasum >/dev/null 2>&1; then
      shasum -a 256 -c "$sha_file"
    else
      echo "Error: neither sha256sum nor shasum is available." >&2
      exit 1
    fi
  )
}

assert_safe_tar() {
  local archive="$1"
  if tar -tvzf "$archive" | grep -E '^[lh]' >/dev/null 2>&1; then
    echo "Error: refusing archive containing symlink or hardlink entries: $archive" >&2
    exit 1
  fi
  if tar -tzf "$archive" | grep -E '(^/|(^|/)\.\.(/|$))' >/dev/null 2>&1; then
    echo "Error: refusing archive with unsafe traversal path: $archive" >&2
    exit 1
  fi
}

WORK_DIR=""
CONTAINER_STAGE=""
cleanup() {
  if [ -n "$WORK_DIR" ] && [ -d "$WORK_DIR" ]; then
    rm -rf "$WORK_DIR"
  fi
  if [ -n "$CONTAINER_STAGE" ] && command -v docker >/dev/null 2>&1; then
    docker exec "$CONTAINER_NAME" rm -rf "$CONTAINER_STAGE" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

DB_FILE="$SOURCE_ABS"
BASE_PREFIX="${SOURCE_ABS%.db}"

if [[ "$SOURCE_FILE" == *.bundle.tar.gz.enc ]]; then
  verify_sha256_file "$SOURCE_DIR" "${SOURCE_FILE}.sha256"
  if [ -z "$PASSPHRASE" ]; then
    echo "Error: encrypted bundle requires --passphrase or SAPBOT_BACKUP_PASSPHRASE." >&2
    exit 1
  fi
  if ! command -v openssl >/dev/null 2>&1; then
    echo "Error: openssl is required to decrypt ${SOURCE_FILE}." >&2
    exit 1
  fi
  WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/sapbot-restore-XXXXXX")"
  chmod 700 "$WORK_DIR"
  DECRYPTED_TAR="${WORK_DIR}/bundle.tar.gz"
  export SAPBOT_BACKUP_PASSPHRASE="$PASSPHRASE"
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:SAPBOT_BACKUP_PASSPHRASE \
    -in "$SOURCE_ABS" -out "$DECRYPTED_TAR"
  assert_safe_tar "$DECRYPTED_TAR"
  tar -xzf "$DECRYPTED_TAR" -C "$WORK_DIR"
  DB_FILE="$(find "$WORK_DIR" -maxdepth 1 -name 'sapbot-backup-*.db' | head -n 1 || true)"
  if [ -z "$DB_FILE" ] || [ ! -f "$DB_FILE" ]; then
    echo "Error: decrypted bundle did not contain a sapbot-backup-*.db file." >&2
    exit 1
  fi
  BASE_PREFIX="${DB_FILE%.db}"
else
  verify_sha256_file "$SOURCE_DIR" "${SOURCE_FILE}.sha256"
fi

VAULT_KEY_FILE="${DB_FILE}.vault-key"
WORKSPACE_TAR="${BASE_PREFIX}.workspace.tar.gz"
CLI_HOME_TAR="${BASE_PREFIX}.cli-home.tar.gz"
BROWSER_PROFILES_TAR="${BASE_PREFIX}.browser-profiles.tar.gz"

for t_arch in "$WORKSPACE_TAR" "$CLI_HOME_TAR" "$BROWSER_PROFILES_TAR"; do
  if [ -f "$t_arch" ]; then
    assert_safe_tar "$t_arch"
  fi
done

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

USE_DOCKER="0"
if [ -z "$DATA_DIR" ] && command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
  USE_DOCKER="1"
fi

if [ "$USE_DOCKER" = "1" ]; then
  echo "Restoring backup into Docker container: ${CONTAINER_NAME}"
  WAS_RUNNING="0"
  if docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    WAS_RUNNING="1"
  else
    docker start "$CONTAINER_NAME" >/dev/null
  fi

  CONTAINER_DATA_DIR="$(docker exec "$CONTAINER_NAME" sh -c 'printf %s "${SAPBOT_DATA_DIR:-/data/sapbot}"' 2>/dev/null || printf '/data/sapbot')"
  CONTAINER_STAGE="${CONTAINER_DATA_DIR}/.tmp-restore-$(date -u +%Y%m%d%H%M%S)"
  docker exec "$CONTAINER_NAME" mkdir -p "$CONTAINER_STAGE"

  docker cp "$DB_FILE" "${CONTAINER_NAME}:${CONTAINER_STAGE}/$(basename "$DB_FILE")"
  if [ -f "$VAULT_KEY_FILE" ]; then
    docker cp "$VAULT_KEY_FILE" "${CONTAINER_NAME}:${CONTAINER_STAGE}/$(basename "$VAULT_KEY_FILE")"
  fi
  if [ -f "$WORKSPACE_TAR" ]; then
    docker cp "$WORKSPACE_TAR" "${CONTAINER_NAME}:${CONTAINER_STAGE}/$(basename "$WORKSPACE_TAR")"
  fi
  if [ "$RESTORE_CLI_AUTH" = "1" ] && [ -f "$CLI_HOME_TAR" ]; then
    docker cp "$CLI_HOME_TAR" "${CONTAINER_NAME}:${CONTAINER_STAGE}/$(basename "$CLI_HOME_TAR")"
  fi
  if [ "$RESTORE_BROWSER_PROFILES" = "1" ] && [ -f "$BROWSER_PROFILES_TAR" ]; then
    docker cp "$BROWSER_PROFILES_TAR" "${CONTAINER_NAME}:${CONTAINER_STAGE}/$(basename "$BROWSER_PROFILES_TAR")"
  fi

  if [ -n "$PASSPHRASE" ]; then
    SAPBOT_BACKUP_PASSPHRASE="$PASSPHRASE" \
      docker exec -e SAPBOT_BACKUP_PASSPHRASE "$CONTAINER_NAME" \
      node apps/server/dist/index.mjs --import-backup "${CONTAINER_STAGE}/$(basename "$DB_FILE")"
  else
    docker exec "$CONTAINER_NAME" \
      node apps/server/dist/index.mjs --import-backup "${CONTAINER_STAGE}/$(basename "$DB_FILE")"
  fi

  if [ "$RESTORE_CLI_AUTH" = "1" ] && [ -f "$CLI_HOME_TAR" ]; then
    docker exec "$CONTAINER_NAME" sh -c \
      "rm -rf '${CONTAINER_DATA_DIR}/.cli-home' && tar -xzf '${CONTAINER_STAGE}/$(basename "$CLI_HOME_TAR")' -C '${CONTAINER_DATA_DIR}'"
    echo "Restored .cli-home OAuth/CLI credentials."
  fi

  if [ "$RESTORE_BROWSER_PROFILES" = "1" ] && [ -f "$BROWSER_PROFILES_TAR" ]; then
    docker exec "$CONTAINER_NAME" sh -c \
      "rm -rf '${CONTAINER_DATA_DIR}/browser-profiles' && tar -xzf '${CONTAINER_STAGE}/$(basename "$BROWSER_PROFILES_TAR")' -C '${CONTAINER_DATA_DIR}'"
    echo "Restored browser-profiles."
  fi

  # Ensure UID/GID 10001:10001 ownership and tight vault-key permissions inside container
  docker exec -u 0 "$CONTAINER_NAME" sh -c \
    "chown -R 10001:10001 '${CONTAINER_DATA_DIR}' && chmod 600 '${CONTAINER_DATA_DIR}/.vault-key' '${CONTAINER_DATA_DIR}/sapbot.db.vault-key' 2>/dev/null || true"
  docker exec "$CONTAINER_NAME" rm -rf "$CONTAINER_STAGE" >/dev/null 2>&1 || true
  CONTAINER_STAGE=""

  echo "Restarting ${CONTAINER_NAME} to load restored state..."
  docker restart "$CONTAINER_NAME" >/dev/null

  for _ in $(seq 1 20); do
    if docker exec "$CONTAINER_NAME" node -e "fetch('http://127.0.0.1:' + (process.env.SAPBOT_BRIDGE_PORT || 4820) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" >/dev/null 2>&1; then
      echo "Restore complete: ${CONTAINER_NAME} is healthy."
      exit 0
    fi
    sleep 1
  done
  echo "Warning: ${CONTAINER_NAME} restarted, but /health did not respond within 20s. Check 'docker logs ${CONTAINER_NAME}'." >&2
  exit 1
else
  TARGET_DATA_DIR="${DATA_DIR:-${SAPBOT_DATA_DIR:-$HOME/.sapbot-server}}"
  mkdir -p "$TARGET_DATA_DIR"
  echo "Restoring backup into local data directory: ${TARGET_DATA_DIR}"
  if [ -n "$PASSPHRASE" ]; then
    SAPBOT_DATA_DIR="$TARGET_DATA_DIR" SAPBOT_BACKUP_PASSPHRASE="$PASSPHRASE" \
      node "$SERVER_ENTRY" --import-backup "$DB_FILE"
  else
    SAPBOT_DATA_DIR="$TARGET_DATA_DIR" \
      node "$SERVER_ENTRY" --import-backup "$DB_FILE"
  fi

  if [ "$RESTORE_CLI_AUTH" = "1" ] && [ -f "$CLI_HOME_TAR" ]; then
    rm -rf "${TARGET_DATA_DIR}/.cli-home"
    tar -xzf "$CLI_HOME_TAR" -C "$TARGET_DATA_DIR"
    echo "Restored .cli-home into ${TARGET_DATA_DIR}/.cli-home"
  fi

  if [ "$RESTORE_BROWSER_PROFILES" = "1" ] && [ -f "$BROWSER_PROFILES_TAR" ]; then
    rm -rf "${TARGET_DATA_DIR}/browser-profiles"
    tar -xzf "$BROWSER_PROFILES_TAR" -C "$TARGET_DATA_DIR"
    echo "Restored browser-profiles into ${TARGET_DATA_DIR}/browser-profiles"
  fi

  chmod 600 "${TARGET_DATA_DIR}/.vault-key" "${TARGET_DATA_DIR}/sapbot.db.vault-key" 2>/dev/null || true
  echo "Restore complete in ${TARGET_DATA_DIR}."
fi
