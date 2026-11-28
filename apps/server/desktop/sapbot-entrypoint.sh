#!/bin/sh
set -e

if [ -d "${SAPBOT_DATA_DIR:-/data/sapbot}" ] && [ -w "${SAPBOT_DATA_DIR:-/data/sapbot}" ]; then
  export BUN_INSTALL="${BUN_INSTALL:-${SAPBOT_DATA_DIR:-/data/sapbot}/.bun}"
  export NPM_CONFIG_PREFIX="${NPM_CONFIG_PREFIX:-${SAPBOT_DATA_DIR:-/data/sapbot}/.npm-global}"
  mkdir -p "${BUN_INSTALL}/bin" "${NPM_CONFIG_PREFIX}/bin" 2>/dev/null || true
  export PATH="${BUN_INSTALL}/bin:${NPM_CONFIG_PREFIX}/bin:${PATH}"
fi

if [ "${SAPBOT_DESKTOP_MODE}" = "1" ] || [ "${SAPBOT_DESKTOP_MODE}" = "true" ] || [ "${SAPBOT_DESKTOP_MODE}" = "xvfb" ]; then
  export DISPLAY="${DISPLAY:-:99}"
  DISP_NUM="${DISPLAY#:}"
  DISP_NUM="${DISP_NUM%%.*}"
  RES="${SAPBOT_XVFB_RESOLUTION:-1280x800x24}"
  case "$RES" in *x*x*) ;; *) RES="${RES}x24" ;; esac

  rm -f "/tmp/.X${DISP_NUM}-lock" "/tmp/.X11-unix/X${DISP_NUM}"
  if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] && command -v dbus-launch >/dev/null 2>&1; then
    eval "$(dbus-launch --sh-syntax)" >/dev/null 2>&1 || true
    export DBUS_SESSION_BUS_ADDRESS
  fi

  MAIN_PID="$$"
  (
    while kill -0 "$MAIN_PID" 2>/dev/null; do
      : > /tmp/xvfb.log
      Xvfb "$DISPLAY" -screen 0 "$RES" -ac +extension GLX +render -noreset >/tmp/xvfb.log 2>&1 || true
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
        : > /tmp/openbox.log
        openbox >/tmp/openbox.log 2>&1 || true
        sleep 1
      done
    ) &
  fi

  if command -v pcmanfm >/dev/null 2>&1; then
    (
      while kill -0 "$MAIN_PID" 2>/dev/null; do
        : > /tmp/pcmanfm.log
        pcmanfm --desktop --profile SapBot >/tmp/pcmanfm.log 2>&1 || true
        sleep 2
      done
    ) &
  fi

  if command -v tint2 >/dev/null 2>&1; then
    (
      sleep 0.5
      while kill -0 "$MAIN_PID" 2>/dev/null; do
        : > /tmp/tint2.log
        tint2 -c "${HOME:-/home/sapbot}/.config/tint2/tint2rc" >/tmp/tint2.log 2>&1 || true
        sleep 2
      done
    ) &
  fi
fi

exec "$@"
