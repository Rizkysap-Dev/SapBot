#!/usr/bin/env bash
set -euo pipefail

# SapBot VPS Health & Configuration Doctor (`vps-doctor.sh`)
# Validates .env settings (including SAPBOT_PUBLIC_URL vs SAPBOT_BIND_HOST mismatch),
# Docker container health, disk space, /dev/shm size, and volume permissions.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SAPBOT_ENV_FILE:-${SCRIPT_DIR}/../.env}"
CONTAINER_NAME="${SAPBOT_CONTAINER_NAME:-sapbot-server}"
DATA_DIR="${SAPBOT_DATA_DIR:-}"
JSON_OUTPUT="0"

usage() {
  cat <<'EOF'
Usage: vps-doctor.sh [options]

Options:
  --env-file <path>      Path to .env file (default: apps/server/.env)
  --container <name>     Docker container name (default: sapbot-server)
  --data-dir <dir>       Local SapBot data directory (for non-Docker checks)
  --json                 Print structured JSON report
  -h, --help             Show this help message
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --env-file)
      ENV_FILE="${2:?Missing value after --env-file}"
      shift 2
      ;;
    --container)
      CONTAINER_NAME="${2:?Missing value after --container}"
      shift 2
      ;;
    --data-dir)
      DATA_DIR="${2:?Missing value after --data-dir}"
      shift 2
      ;;
    --json)
      JSON_OUTPUT="1"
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

PASS_COUNT=0
WARN_COUNT=0
FAIL_COUNT=0
CHECKS_JSON=""

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g; s/\t/\\t/g' | tr '\n' ' '
}

record_check() {
  local level="$1"
  local id="$2"
  local message="$3"
  local hint="${4:-}"
  case "$level" in
    pass) PASS_COUNT=$((PASS_COUNT + 1)) ;;
    warn) WARN_COUNT=$((WARN_COUNT + 1)) ;;
    fail) FAIL_COUNT=$((FAIL_COUNT + 1)) ;;
  esac
  if [ "$JSON_OUTPUT" = "1" ]; then
    local entry
    entry=$(printf '{"id":"%s","status":"%s","message":"%s","hint":"%s"}' \
      "$(json_escape "$id")" "$(json_escape "$level")" "$(json_escape "$message")" "$(json_escape "$hint")")
    if [ -n "$CHECKS_JSON" ]; then
      CHECKS_JSON="${CHECKS_JSON},${entry}"
    else
      CHECKS_JSON="${entry}"
    fi
  else
    local tag="[PASS]"
    [ "$level" = "warn" ] && tag="[WARN]"
    [ "$level" = "fail" ] && tag="[FAIL]"
    printf '%s %s: %s\n' "$tag" "$id" "$message"
    if [ -n "$hint" ]; then
      printf '       Hint: %s\n' "$hint"
    fi
  fi
}

read_env_value() {
  local key="$1"
  if [ ! -f "$ENV_FILE" ]; then
    return 0
  fi
  local line
  line="$(grep -E "^[[:space:]]*${key}=" "$ENV_FILE" | tail -n 1 || true)"
  if [ -z "$line" ]; then
    return 0
  fi
  line="${line#*=}"
  line="${line%\"}"
  line="${line#\"}"
  line="${line%\'}"
  line="${line#\'}"
  printf '%s' "$line" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//'
}

# 1. .env checks
if [ -f "$ENV_FILE" ]; then
  record_check "pass" "env.file" "Found configuration file at ${ENV_FILE}"
  PUBLIC_URL="$(read_env_value "SAPBOT_PUBLIC_URL")"
  BIND_HOST="$(read_env_value "SAPBOT_BIND_HOST")"
  DOMAIN="$(read_env_value "SAPBOT_DOMAIN")"
  TUNNEL="$(read_env_value "SAPBOT_CLOUDFLARED")"
  TUNNEL_ACTIVE=0
  if [ "${TUNNEL:-0}" = "1" ] || [ -n "$(read_env_value "TUNNEL_TOKEN")" ]; then
    TUNNEL_ACTIVE=1
  fi
  # A local daemon may serve a different site. Only explicit settings suppress direct TLS diagnostics.
  if [ "$TUNNEL_ACTIVE" = "1" ] || pgrep -x cloudflared >/dev/null 2>&1; then
    if [ "${DOMAIN:-:80}" != ":80" ]; then
      record_check "warn" "env.cloudflared_tls" "Detected cloudflared with Caddy automatic TLS." \
        "If the tunnel terminates TLS, keep the origin private and set SAPBOT_DOMAIN=:80 to avoid repeated ACME requests."
    else
      record_check "pass" "env.cloudflared_tls" "Caddy uses a private HTTP origin for external TLS."
    fi
  fi
  TRUST_PROXY="$(read_env_value "SAPBOT_TRUST_PROXY")"
  DOCKER_CLI="$(read_env_value "SAPBOT_INSTALL_DOCKER_CLI")"
  A2A_PUBLIC_SKILLS="$(read_env_value "SAPBOT_A2A_PUBLIC_SKILLS")"

  if [ "$(printf '%s' "${A2A_PUBLIC_SKILLS:-0}" | tr '[:upper:]' '[:lower:]')" = "1" ] || [ "$(printf '%s' "${A2A_PUBLIC_SKILLS:-0}" | tr '[:upper:]' '[:lower:]')" = "true" ]; then
    record_check "warn" "env.a2a_public_skills" \
      "SAPBOT_A2A_PUBLIC_SKILLS is enabled; unauthenticated /.well-known/agent.json exposes internal agent metadata." \
      "Set SAPBOT_A2A_PUBLIC_SKILLS=0 on public hosts unless external unauthenticated discovery is explicitly required."
  fi

  EFFECTIVE_BIND="${BIND_HOST:-127.0.0.1}"
  if [ -n "$PUBLIC_URL" ]; then
    if [ "$TUNNEL_ACTIVE" = "0" ] && [[ ! "$PUBLIC_URL" =~ ^https?://(localhost|127\.0\.0\.1)(:|/|$) ]] && [ "$EFFECTIVE_BIND" = "127.0.0.1" ]; then
      record_check "warn" "env.bind_mismatch" \
        "SAPBOT_PUBLIC_URL (${PUBLIC_URL}) is public while SAPBOT_BIND_HOST defaults/binds to 127.0.0.1." \
        "Set SAPBOT_BIND_HOST=0.0.0.0 if exposing Caddy directly on ports 80/443 (keep 127.0.0.1 only behind Cloudflare Tunnel, Tailscale Serve, or host Nginx)."
    else
      record_check "pass" "env.bind_host" "SAPBOT_PUBLIC_URL (${PUBLIC_URL}) and SAPBOT_BIND_HOST (${EFFECTIVE_BIND}) look consistent."
    fi

    PUBLIC_HOST="$(printf '%s' "$PUBLIC_URL" | sed -E 's#^https?://([^/:]+).*$#\1#')"
    if [ "$TUNNEL_ACTIVE" = "0" ] && [ -n "$DOMAIN" ] && [ "$DOMAIN" != ":80" ] && [ "$DOMAIN" != "$PUBLIC_HOST" ]; then
      record_check "warn" "env.domain_mismatch" \
        "SAPBOT_DOMAIN (${DOMAIN}) does not match host in SAPBOT_PUBLIC_URL (${PUBLIC_HOST})." \
        "Set SAPBOT_DOMAIN=${PUBLIC_HOST} so Caddy issues TLS for the exact public URL."
    fi

    if [ "$(printf '%s' "${TRUST_PROXY:-true}" | tr '[:upper:]' '[:lower:]')" = "false" ] || [ "${TRUST_PROXY:-true}" = "0" ]; then
      record_check "warn" "env.trust_proxy" \
        "SAPBOT_TRUST_PROXY is disabled while SAPBOT_PUBLIC_URL is set." \
        "Set SAPBOT_TRUST_PROXY=true when running behind Caddy/Nginx/Cloudflare so client IPs and rate limits work properly."
    fi
  else
    record_check "pass" "env.public_url" "SAPBOT_PUBLIC_URL not set (local/LAN/Tailscale mode)."
  fi

  if [ "$DOCKER_CLI" = "1" ]; then
    record_check "warn" "security.docker_cli" \
      "SAPBOT_INSTALL_DOCKER_CLI=1 is enabled." \
      "Only keep this enabled if Docker-in-Docker sandbox execution is strictly required."
  fi
else
  record_check "warn" "env.file" "No .env file found at ${ENV_FILE}." "Copy apps/server/.env.example to apps/server/.env before production deployment."
fi

# 2. Disk free space check
CHECK_PATH="${DATA_DIR:-$(dirname "$ENV_FILE")}"
[ -d "$CHECK_PATH" ] || CHECK_PATH="."
AVAIL_MB="$(df -Pm "$CHECK_PATH" 2>/dev/null | awk 'NR==2 {print $4}' || true)"
if [[ "$AVAIL_MB" =~ ^[0-9]+$ ]]; then
  if [ "$AVAIL_MB" -lt 512 ]; then
    record_check "fail" "host.disk" "Critically low disk space: ${AVAIL_MB} MB free at ${CHECK_PATH}." "Free disk space or prune unused Docker images before starting SapBot."
  elif [ "$AVAIL_MB" -lt 2048 ]; then
    record_check "warn" "host.disk" "Low disk space: ${AVAIL_MB} MB free at ${CHECK_PATH}." "Recommend at least 2 GB free for SQLite WAL, browser profiles, and backups."
  else
    record_check "pass" "host.disk" "Disk free space healthy: ${AVAIL_MB} MB available at ${CHECK_PATH}."
  fi
fi

# 3. Docker container & runtime checks
if [ -z "$DATA_DIR" ] && command -v docker >/dev/null 2>&1; then
  if docker ps --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    HEALTH_STATUS="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' "$CONTAINER_NAME" 2>/dev/null || printf 'unknown')"
    if [ "$HEALTH_STATUS" = "healthy" ] || [ "$HEALTH_STATUS" = "no-healthcheck" ]; then
      record_check "pass" "docker.container" "Container ${CONTAINER_NAME} is running (health: ${HEALTH_STATUS})."
    else
      record_check "fail" "docker.container" "Container ${CONTAINER_NAME} health status is '${HEALTH_STATUS}'." "Inspect 'docker logs ${CONTAINER_NAME}'."
    fi

    if docker exec "$CONTAINER_NAME" sh -c 'curl -fsS --max-time 3 "http://127.0.0.1:${SAPBOT_BRIDGE_PORT:-4820}/health"' >/dev/null 2>&1; then
      record_check "pass" "server.health" "Internal /health endpoint responded 200 OK."
    else
      record_check "fail" "server.health" "Internal /health endpoint did not respond 200 OK." "Check 'docker logs ${CONTAINER_NAME}' for startup errors."
    fi

    SHM_MB="$(docker exec "$CONTAINER_NAME" sh -c "df -Pm /dev/shm 2>/dev/null | awk 'NR==2 {print \$2}'" 2>/dev/null || true)"
    if [[ "$SHM_MB" =~ ^[0-9]+$ ]] && [ "$SHM_MB" -lt 256 ]; then
      record_check "warn" "docker.shm" "/dev/shm inside ${CONTAINER_NAME} is ${SHM_MB} MB (< 256 MB)." "Set shm_size: '1gb' in docker-compose.yml for stable Chromium/Playwright sessions."
    elif [[ "$SHM_MB" =~ ^[0-9]+$ ]]; then
      record_check "pass" "docker.shm" "/dev/shm size is ${SHM_MB} MB."
    fi

    VAULT_OWNER="$(docker exec "$CONTAINER_NAME" sh -c 'stat -c "%u:%g" "${SAPBOT_DATA_DIR:-/data/sapbot}" 2>/dev/null || true')"
    if [ -n "$VAULT_OWNER" ] && [ "$VAULT_OWNER" != "10001:10001" ]; then
      record_check "warn" "data.ownership" "/data/sapbot is owned by ${VAULT_OWNER} instead of 10001:10001." "Run: docker exec -u 0 ${CONTAINER_NAME} chown -R 10001:10001 /data/sapbot"
    elif [ -n "$VAULT_OWNER" ]; then
      record_check "pass" "data.ownership" "/data/sapbot ownership is 10001:10001."
    fi
  else
    record_check "warn" "docker.container" "Container ${CONTAINER_NAME} is not currently running." "Start with: docker compose up -d"
  fi
elif [ -n "$DATA_DIR" ]; then
  if [ -d "$DATA_DIR" ]; then
    record_check "pass" "local.data_dir" "Local data directory exists at ${DATA_DIR}."
  else
    record_check "warn" "local.data_dir" "Local data directory does not exist yet: ${DATA_DIR}."
  fi
fi

if [ "$JSON_OUTPUT" = "1" ]; then
  printf '{"ok":%s,"pass":%d,"warn":%d,"fail":%d,"checks":[%s]}\n' \
    "$([ "$FAIL_COUNT" -eq 0 ] && printf 'true' || printf 'false')" \
    "$PASS_COUNT" "$WARN_COUNT" "$FAIL_COUNT" "$CHECKS_JSON"
else
  printf '\nSummary: %d passed, %d warning(s), %d failed\n' "$PASS_COUNT" "$WARN_COUNT" "$FAIL_COUNT"
fi

[ "$FAIL_COUNT" -eq 0 ]
