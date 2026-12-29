#!/bin/sh
set -e

DATA_DIR="${SAPBOT_DATA_DIR:-/data/sapbot}"
mkdir -p "${DATA_DIR}" 2>/dev/null || true
if [ ! -d "${DATA_DIR}" ] || [ ! -w "${DATA_DIR}" ]; then
  echo "[SapBotEntrypoint] ${DATA_DIR} is missing or not writable. Fix ownership with: chown -R 10001:10001 ${DATA_DIR}" >&2
  exit 1
fi

export BUN_INSTALL="${BUN_INSTALL:-${DATA_DIR}/.bun}"
export NPM_CONFIG_PREFIX="${NPM_CONFIG_PREFIX:-${DATA_DIR}/.npm-global}"
export UV_CACHE_DIR="${UV_CACHE_DIR:-${DATA_DIR}/.cache/uv}"
export UV_TOOL_DIR="${UV_TOOL_DIR:-${DATA_DIR}/.local/share/uv/tools}"
export UV_TOOL_BIN_DIR="${UV_TOOL_BIN_DIR:-${DATA_DIR}/.local/bin}"
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-${DATA_DIR}/.cache/ms-playwright}"
mkdir -p "${BUN_INSTALL}/bin" "${NPM_CONFIG_PREFIX}/bin" "${UV_CACHE_DIR}" "${UV_TOOL_DIR}" "${UV_TOOL_BIN_DIR}" "${PLAYWRIGHT_BROWSERS_PATH}" 2>/dev/null || true
export PATH="${BUN_INSTALL}/bin:${NPM_CONFIG_PREFIX}/bin:${UV_TOOL_BIN_DIR}:${PATH}"

# Persist default CLI auth/config directories across Docker container recreates.
CLI_HOME_BASE="${DATA_DIR}/.cli-home"
USER_HOME="${HOME:-/home/sapbot}"
mkdir -p "${CLI_HOME_BASE}" "${USER_HOME}/.config" "${USER_HOME}/.local/share" 2>/dev/null || true

link_persistent_dir() {
  link_path="$1"
  target_path="$2"
  if [ -L "$link_path" ]; then
    mkdir -p "$target_path" 2>/dev/null || true
    return 0
  fi
  if [ -d "$link_path" ]; then
    mkdir -p "$target_path" 2>/dev/null || true
    cp -an "${link_path}/." "${target_path}/" 2>/dev/null || true
    rm -rf "$link_path" 2>/dev/null || true
  elif [ ! -e "$link_path" ]; then
    mkdir -p "$target_path" 2>/dev/null || true
  fi
  if [ ! -e "$link_path" ]; then
    mkdir -p "$(dirname "$link_path")" 2>/dev/null || true
    ln -s "$target_path" "$link_path" 2>/dev/null || true
  fi
}

link_persistent_file() {
  link_path="$1"
  target_path="$2"
  mkdir -p "$(dirname "$link_path")" "$(dirname "$target_path")" 2>/dev/null || true
  if [ -L "$link_path" ]; then
    return 0
  fi
  if [ -f "$link_path" ]; then
    if [ ! -f "$target_path" ]; then
      cp -a "$link_path" "$target_path" 2>/dev/null || true
    fi
    rm -f "$link_path" 2>/dev/null || true
  fi
  if [ ! -e "$link_path" ]; then
    ln -s "$target_path" "$link_path" 2>/dev/null || true
  fi
}

for cli_dir in .codex .claude .gemini .grok .cursor .kimi .copilot .hermes .vibe .devin .pi .muse .cline .sapbot; do
  link_persistent_dir "${USER_HOME}/${cli_dir}" "${CLI_HOME_BASE}/${cli_dir}"
done
link_persistent_dir "${USER_HOME}/.config/antigravity" "${CLI_HOME_BASE}/config-antigravity"
link_persistent_dir "${USER_HOME}/.config/chromium" "${CLI_HOME_BASE}/config-chromium"
link_persistent_dir "${USER_HOME}/.config/google-chrome" "${CLI_HOME_BASE}/config-google-chrome"
link_persistent_dir "${USER_HOME}/.local/share/opencode" "${CLI_HOME_BASE}/local-share-opencode"
link_persistent_dir "${USER_HOME}/.config/opencode" "${CLI_HOME_BASE}/config-opencode"
link_persistent_dir "${USER_HOME}/.config/cursor" "${CLI_HOME_BASE}/config-cursor"
link_persistent_dir "${USER_HOME}/.config/github-copilot" "${CLI_HOME_BASE}/config-github-copilot"
link_persistent_dir "${USER_HOME}/.kimi-code" "${CLI_HOME_BASE}/kimi-code"
link_persistent_dir "${USER_HOME}/.local/share/devin" "${CLI_HOME_BASE}/local-share-devin"
link_persistent_dir "${USER_HOME}/.local/share/vibe" "${CLI_HOME_BASE}/local-share-vibe"
link_persistent_dir "${USER_HOME}/.ssh" "${CLI_HOME_BASE}/ssh"
link_persistent_dir "${USER_HOME}/.gnupg" "${CLI_HOME_BASE}/gnupg"
link_persistent_dir "${USER_HOME}/.config/git" "${CLI_HOME_BASE}/config-git"
link_persistent_dir "${USER_HOME}/.aws" "${CLI_HOME_BASE}/aws"
link_persistent_dir "${USER_HOME}/.kube" "${CLI_HOME_BASE}/kube"
chmod 700 "${CLI_HOME_BASE}/ssh" "${CLI_HOME_BASE}/gnupg" 2>/dev/null || true
link_persistent_file "${USER_HOME}/.claude.json" "${CLI_HOME_BASE}/claude.json"
link_persistent_file "${USER_HOME}/.gitconfig" "${CLI_HOME_BASE}/gitconfig"
link_persistent_file "${USER_HOME}/.git-credentials" "${CLI_HOME_BASE}/git-credentials"
link_persistent_file "${USER_HOME}/.npmrc" "${CLI_HOME_BASE}/npmrc"

  # Sweep stale Chromium/Chrome Singleton locks and leftover temporary capture files across restarts.
  # Use `-H` so `find` descends into symlinked `.config/chromium` and `.config/google-chrome` directories.
  find -H "${USER_HOME}/.config/chromium" "${USER_HOME}/.config/google-chrome" "${DATA_DIR}/browser-profiles" \
    -maxdepth 3 \( -name "SingletonLock" -o -name "SingletonCookie" -o -name "SingletonSocket" \) \
    -delete 2>/dev/null || true
  rm -rf /tmp/sapbot-rd-* /tmp/sapbot-rd-linux-* /tmp/sapbot-screen-* /tmp/sapbot-probe-* 2>/dev/null || true

  WORKSPACE_DIR="${SAPBOT_WORKSPACE_DIR:-${DATA_DIR}/SapBot}"
  mkdir -p "${WORKSPACE_DIR}" "${USER_HOME}/.local/share/applications" "${USER_HOME}/.config/openbox" "${USER_HOME}/Desktop" 2>/dev/null || true
  if [ "${WORKSPACE_DIR}" != "/data/sapbot/SapBot" ]; then
    for desk_file in /usr/local/share/applications/sapbot-terminal.desktop /usr/local/share/applications/sapbot-workspace.desktop; do
      if [ -f "$desk_file" ]; then
        base_name="$(basename "$desk_file")"
        sed "s|/data/sapbot/SapBot|${WORKSPACE_DIR}|g" "$desk_file" > "${USER_HOME}/.local/share/applications/${base_name}" 2>/dev/null || true
      fi
    done
    [ -f "${USER_HOME}/.local/share/applications/sapbot-terminal.desktop" ] && cp -f "${USER_HOME}/.local/share/applications/sapbot-terminal.desktop" "${USER_HOME}/Desktop/Terminal.desktop" 2>/dev/null || true
    [ -f "${USER_HOME}/.local/share/applications/sapbot-workspace.desktop" ] && cp -f "${USER_HOME}/.local/share/applications/sapbot-workspace.desktop" "${USER_HOME}/Desktop/Workspace.desktop" 2>/dev/null || true
    if [ -f "${USER_HOME}/.config/openbox/menu.xml" ]; then
      sed "s|/data/sapbot/SapBot|${WORKSPACE_DIR}|g" "${USER_HOME}/.config/openbox/menu.xml" > "${USER_HOME}/.config/openbox/menu.xml.tmp" 2>/dev/null && mv "${USER_HOME}/.config/openbox/menu.xml.tmp" "${USER_HOME}/.config/openbox/menu.xml" 2>/dev/null || true
    fi
  fi

IS_ONE_OFF_CLI="0"
for arg in "$@"; do
  case "$arg" in
    --print-pairing|--export-backup|--import-backup|--drill-backup|--help|-h|--version|-v)
      IS_ONE_OFF_CLI="1"
      break
      ;;
  esac
done

DESKTOP_MODE_NORM="$(printf '%s' "${SAPBOT_DESKTOP_MODE:-}" | tr '[:upper:]' '[:lower:]')"
if [ "${IS_ONE_OFF_CLI}" != "1" ] && { [ "${DESKTOP_MODE_NORM}" = "1" ] || [ "${DESKTOP_MODE_NORM}" = "true" ] || [ "${DESKTOP_MODE_NORM}" = "xvfb" ]; }; then
  if [ -z "${SAPBOT_BROWSER_USE_SHM:-}" ] && [ -d /dev/shm ]; then
    SHM_AVAIL_MB="$(df -Pm /dev/shm 2>/dev/null | awk 'NR==2 {print $4}')"
    case "$SHM_AVAIL_MB" in
      ''|*[!0-9]*) ;;
      *)
        if [ "$SHM_AVAIL_MB" -ge 256 ]; then
          export SAPBOT_BROWSER_USE_SHM=1
        fi
        ;;
    esac
  fi
  export DISPLAY="${DISPLAY:-:99}"
  DISP_NUM="${DISPLAY#:}"
  DISP_NUM="${DISP_NUM%%.*}"
  RES="${SAPBOT_XVFB_RESOLUTION:-1280x800x24}"
  case "$RES" in *x*x*) ;; *) RES="${RES}x24" ;; esac

  rm -f "/tmp/.X${DISP_NUM}-lock" "/tmp/.X11-unix/X${DISP_NUM}"
  if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] && command -v dbus-launch >/dev/null 2>&1; then
    eval "$(dbus-launch --sh-syntax 2>/dev/null)" || true
    [ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ] && export DBUS_SESSION_BUS_ADDRESS
  fi

  # Keep the first MiB of each launch and drain the rest without closing the daemon's pipe.
  capture_daemon_log() {
    head -c 1048576 > "$1" || true
    cat >/dev/null
  }

  MAIN_PID="$$"
  (
    while kill -0 "$MAIN_PID" 2>/dev/null; do
      Xvfb "$DISPLAY" -screen 0 "$RES" -ac +extension GLX +render -noreset 2>&1 | capture_daemon_log /tmp/xvfb.log || true
      rm -f "/tmp/.X${DISP_NUM}-lock" "/tmp/.X11-unix/X${DISP_NUM}"
      sleep 1
    done
  ) &

  i=0
  while [ "$i" -lt 25 ]; do
    if command -v xdpyinfo >/dev/null 2>&1 && xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
      break
    fi
    i=$((i + 1))
    sleep 0.2
  done

  if command -v xdpyinfo >/dev/null 2>&1 && ! xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
    echo "[SapBotEntrypoint] Xvfb failed to start on ${DISPLAY}:" >&2
    cat /tmp/xvfb.log >&2 || true
    exit 1
  fi

  if command -v xsetroot >/dev/null 2>&1; then
    xsetroot -display "$DISPLAY" -solid "#161B26" >/dev/null 2>&1 || true
  fi

  if command -v openbox >/dev/null 2>&1; then
    (
      while kill -0 "$MAIN_PID" 2>/dev/null; do
        openbox 2>&1 | capture_daemon_log /tmp/openbox.log || true
        sleep 1
      done
    ) &
  fi

  if command -v pcmanfm >/dev/null 2>&1; then
    (
      while kill -0 "$MAIN_PID" 2>/dev/null; do
        pcmanfm --desktop --profile SapBot 2>&1 | capture_daemon_log /tmp/pcmanfm.log || true
        sleep 2
      done
    ) &
  fi

  if command -v tint2 >/dev/null 2>&1; then
    (
      sleep 0.5
      while kill -0 "$MAIN_PID" 2>/dev/null; do
        tint2 -c "${HOME:-/home/sapbot}/.config/tint2/tint2rc" 2>&1 | capture_daemon_log /tmp/tint2.log || true
        sleep 2
      done
    ) &
  fi
fi

exec "$@"
