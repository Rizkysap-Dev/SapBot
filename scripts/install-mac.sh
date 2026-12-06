#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SKIP_PACK=false
SIGN_ONLY=false
NO_LAUNCH=false

usage() {
  cat <<'EOF'
Usage: bash scripts/install-mac.sh [options]

Build, inside-out sign, verify, and install SapBot.app on macOS.

Options:
  --skip-pack   Skip `bun run desktop:pack` and use the existing unpacked .app bundle
  --sign-only   Pack and inside-out sign/verify without installing to /Applications
  --no-launch   Install to /Applications/SapBot.app without launching afterwards
  -h, --help    Show this help message

Environment:
  SAPBOT_CODESIGN_IDENTITY   Override signing identity (hash, name, or "-" for ad-hoc)
  SAPBOT_INSTALL_DEST        Override install path (default: /Applications/SapBot.app)
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-pack)
      SKIP_PACK=true
      ;;
    --sign-only)
      SIGN_ONLY=true
      ;;
    --no-launch)
      NO_LAUNCH=true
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
  shift
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "scripts/install-mac.sh is only supported on macOS." >&2
  exit 1
fi

ENTITLEMENTS="$ROOT_DIR/apps/desktop/build/entitlements.mac.plist"
if [[ ! -f "$ENTITLEMENTS" ]]; then
  echo "Missing macOS entitlements file: $ENTITLEMENTS" >&2
  exit 1
fi

resolve_app_bundle() {
  local arch
  arch="$(uname -m)"
  local candidates=()
  if [[ "$arch" == "arm64" ]]; then
    candidates=(
      "$ROOT_DIR/apps/desktop/release/mac-arm64/SapBot.app"
      "$ROOT_DIR/apps/desktop/release/mac-universal/SapBot.app"
      "$ROOT_DIR/apps/desktop/release/mac/SapBot.app"
    )
  else
    candidates=(
      "$ROOT_DIR/apps/desktop/release/mac/SapBot.app"
      "$ROOT_DIR/apps/desktop/release/mac-universal/SapBot.app"
      "$ROOT_DIR/apps/desktop/release/mac-arm64/SapBot.app"
    )
  fi

  local candidate
  for candidate in "${candidates[@]}"; do
    if [[ -d "$candidate" ]]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

resolve_sign_identity() {
  if [[ -n "${SAPBOT_CODESIGN_IDENTITY:-}" ]]; then
    echo "$SAPBOT_CODESIGN_IDENTITY"
    return 0
  fi

  local identities
  identities="$(security find-identity -v -p codesigning 2>/dev/null || true)"
  local hash=""
  hash="$(
    printf '%s\n' "$identities" \
      | grep -E '^\s*[0-9]+\)\s+[0-9A-F]{40}\s+"Developer ID Application:' \
      | head -n 1 \
      | sed -E 's/^[[:space:]]*[0-9]+\)[[:space:]]+([0-9A-F]{40}).*/\1/' || true
  )"
  if [[ -z "$hash" ]]; then
    hash="$(
      printf '%s\n' "$identities" \
        | grep -E '^\s*[0-9]+\)\s+[0-9A-F]{40}\s+"Apple Development:' \
        | head -n 1 \
        | sed -E 's/^[[:space:]]*[0-9]+\)[[:space:]]+([0-9A-F]{40}).*/\1/' || true
    )"
  fi

  if [[ -n "$hash" ]]; then
    echo "$hash"
  else
    echo "-"
  fi
}

if [[ "$SKIP_PACK" == "false" ]]; then
  echo "[1/5] Packing desktop macOS bundle (CSC_IDENTITY_AUTO_DISCOVERY=false)..."
  CSC_IDENTITY_AUTO_DISCOVERY=false bun run desktop:pack
else
  echo "[1/5] Skipping desktop:pack (--skip-pack)."
fi

APP_BUNDLE="$(resolve_app_bundle || true)"
if [[ -z "$APP_BUNDLE" || ! -d "$APP_BUNDLE" ]]; then
  echo "Unable to find unpacked SapBot.app under apps/desktop/release/." >&2
  exit 1
fi

SIGN_IDENTITY="$(resolve_sign_identity)"
if [[ "$SIGN_IDENTITY" == "-" ]]; then
  USE_HARDENED_RUNTIME=false
  echo "[2/5] Warning: no Apple codesigning identity found; using ad-hoc signing without hardened runtime." >&2
else
  USE_HARDENED_RUNTIME=true
  echo "[2/5] Inside-out signing $APP_BUNDLE with identity $SIGN_IDENTITY..."
fi

sign_target() {
  local target="$1"
  local with_entitlements="${2:-false}"
  local args=(--force --sign "$SIGN_IDENTITY")
  if [[ "$USE_HARDENED_RUNTIME" == "true" ]]; then
    args+=(--options runtime)
  fi
  if [[ "$with_entitlements" == "true" ]]; then
    args+=(--entitlements "$ENTITLEMENTS")
  fi
  codesign "${args[@]}" "$target"
}

inside_out_sign() {
  local bundle="$1"
  local search_dirs=()
  local dir
  for dir in "$bundle/Contents/Frameworks" "$bundle/Contents/Resources"; do
    if [[ -d "$dir" ]]; then
      search_dirs+=("$dir")
    fi
  done

  if [[ ${#search_dirs[@]} -gt 0 ]]; then
    while IFS= read -r file; do
      [[ -z "$file" ]] && continue
      local desc
      desc="$(file -b "$file")"
      if [[ "$desc" == *"Mach-O"* ]]; then
        if [[ "$desc" == *"executable"* ]]; then
          sign_target "$file" true
        else
          sign_target "$file" false
        fi
      fi
    done < <(find "${search_dirs[@]}" -type f | awk '{ print gsub(/\//, "/") "\t" $0 }' | sort -rn | cut -f2-)
  fi

  if [[ -d "$bundle/Contents/Frameworks" ]]; then
    while IFS= read -r fw; do
      [[ -z "$fw" ]] && continue
      sign_target "$fw" false
    done < <(find "$bundle/Contents/Frameworks" -type d -name "*.framework" | awk '{ print gsub(/\//, "/") "\t" $0 }' | sort -rn | cut -f2-)

    while IFS= read -r nested_app; do
      [[ -z "$nested_app" ]] && continue
      sign_target "$nested_app" true
    done < <(find "$bundle/Contents/Frameworks" -type d \( -name "*.app" -o -name "*.xpc" \) | awk '{ print gsub(/\//, "/") "\t" $0 }' | sort -rn | cut -f2-)
  fi

  if [[ -d "$bundle/Contents/MacOS" ]]; then
    local main_exec="$bundle/Contents/MacOS/SapBot"
    while IFS= read -r bin_file; do
      [[ -z "$bin_file" || "$bin_file" == "$main_exec" ]] && continue
      local desc
      desc="$(file -b "$bin_file")"
      if [[ "$desc" == *"Mach-O"* ]]; then
        if [[ "$desc" == *"executable"* ]]; then
          sign_target "$bin_file" true
        else
          sign_target "$bin_file" false
        fi
      fi
    done < <(find "$bundle/Contents/MacOS" -type f)
  fi

  # Sign outer app bundle last without --deep so nested library/helper signatures stay intact.
  sign_target "$bundle" true
}

verify_bundle() {
  local bundle="$1"
  codesign --verify --deep --strict --verbose=2 "$bundle"

  if [[ "$USE_HARDENED_RUNTIME" == "true" ]]; then
    local expected_team
    expected_team="$(codesign -dv "$bundle" 2>&1 | sed -n 's/^TeamIdentifier=//p' | head -n 1)"
    if [[ -z "$expected_team" || "$expected_team" == "not set" ]]; then
      echo "Expected a valid TeamIdentifier on $bundle, got: ${expected_team:-empty}" >&2
      exit 1
    fi

    while IFS= read -r file; do
      [[ -z "$file" ]] && continue
      local desc
      desc="$(file -b "$file")"
      if [[ "$desc" == *"Mach-O"* ]]; then
        local team
        team="$(codesign -dv "$file" 2>&1 | sed -n 's/^TeamIdentifier=//p' | head -n 1)"
        if [[ "$team" != "$expected_team" ]]; then
          echo "TeamIdentifier mismatch on $file: expected $expected_team, got ${team:-none}" >&2
          exit 1
        fi
      fi
    done < <(find "$bundle" -type f)
  fi
}

inside_out_sign "$APP_BUNDLE"

echo "[3/5] Verifying bundle code signature & TeamIdentifier consistency..."
verify_bundle "$APP_BUNDLE"

if [[ "$SIGN_ONLY" == "true" ]]; then
  echo "Done (--sign-only): $APP_BUNDLE is signed and verified."
  exit 0
fi

INSTALL_DEST="${SAPBOT_INSTALL_DEST:-/Applications/SapBot.app}"
INSTALL_PARENT="$(dirname "$INSTALL_DEST")"
APP_EXEC_PATTERN="^${INSTALL_DEST//./\\.}/Contents/MacOS/SapBot([[:space:]]|\$)"

stop_installed_app() {
  local pids
  pids="$(pgrep -f "$APP_EXEC_PATTERN" || true)"
  if [[ -z "$pids" ]]; then
    return 0
  fi

  echo "[4/5] Stopping running SapBot processes ($pids)..."
  osascript -e 'tell application id "com.sapbot.desktop" to quit' >/dev/null 2>&1 || true

  local i
  for i in $(seq 1 10); do
    if ! pgrep -f "$APP_EXEC_PATTERN" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
  done

  pids="$(pgrep -f "$APP_EXEC_PATTERN" || true)"
  if [[ -n "$pids" ]]; then
    # Intentional word splitting over space/newline-separated PIDs
    # shellcheck disable=SC2086
    kill $pids || true
    for i in $(seq 1 10); do
      if ! pgrep -f "$APP_EXEC_PATTERN" >/dev/null 2>&1; then
        return 0
      fi
      sleep 0.5
    done
  fi

  pids="$(pgrep -f "$APP_EXEC_PATTERN" || true)"
  if [[ -n "$pids" ]]; then
    # shellcheck disable=SC2086
    kill -9 $pids || true
    sleep 0.5
  fi
}

stop_installed_app

echo "[4/5] Installing to $INSTALL_DEST..."
mkdir -p "$INSTALL_PARENT"
STAGE_PARENT="$(mktemp -d "${INSTALL_PARENT}/.SapBot.staging.XXXXXX")"
STAGE_DEST="${STAGE_PARENT}/SapBot.app"
BACKUP_PARENT="$(mktemp -d "${INSTALL_PARENT}/.SapBot.backup.XXXXXX")"
BACKUP_DEST="${BACKUP_PARENT}/SapBot.app"
HAD_PREVIOUS_APP=false
RESTORE_ON_ERROR=true

cleanup_install_temp() {
  if [[ "$RESTORE_ON_ERROR" == "true" && "$HAD_PREVIOUS_APP" == "true" && -d "$BACKUP_DEST" ]]; then
    echo "Restoring previous $INSTALL_DEST from backup..." >&2
    rm -rf "$INSTALL_DEST" >/dev/null 2>&1 || true
    mv "$BACKUP_DEST" "$INSTALL_DEST" >/dev/null 2>&1 || true
  fi
  rm -rf "$STAGE_PARENT" "$BACKUP_PARENT" >/dev/null 2>&1 || true
}
trap cleanup_install_temp EXIT

ditto "$APP_BUNDLE" "$STAGE_DEST"
if [[ -d "$INSTALL_DEST" ]]; then
  mv "$INSTALL_DEST" "$BACKUP_DEST"
  HAD_PREVIOUS_APP=true
fi
mv "$STAGE_DEST" "$INSTALL_DEST"

echo "[5/5] Verifying installed $INSTALL_DEST..."
verify_bundle "$INSTALL_DEST"

if [[ "$NO_LAUNCH" == "false" ]]; then
  echo "Launching $INSTALL_DEST..."
  open -a "$INSTALL_DEST"
  sleep 2
  if ! pgrep -f "$APP_EXEC_PATTERN" >/dev/null 2>&1; then
    echo "SapBot launched but is not running after 2 seconds; rolling back previous install (check Console/DiagnosticReports)." >&2
    exit 1
  fi
  pgrep -fl "$APP_EXEC_PATTERN"
fi

RESTORE_ON_ERROR=false
cleanup_install_temp
trap - EXIT

echo "SapBot macOS install complete."
