# Refresh multi-arch image digests via Docker Hub registry API (docker-content-digest) before release.
FROM oven/bun:1.4@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS builder
WORKDIR /app

COPY package.json bun.lock tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/tsconfig.json ./packages/contracts/
COPY packages/core/package.json packages/core/tsconfig.json ./packages/core/
COPY apps/server/package.json apps/server/tsconfig.json ./apps/server/
COPY apps/desktop/package.json ./apps/desktop/
COPY apps/mobile/package.json ./apps/mobile/

RUN bun install --frozen-lockfile

COPY packages ./packages
COPY apps/server ./apps/server

RUN bun run --cwd apps/server typecheck && bun run --cwd apps/server build

FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS runner
WORKDIR /app

ARG SAPBOT_INSTALL_DESKTOP=0
ARG SAPBOT_INSTALL_DOCKER_CLI=0

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    python3 \
    ripgrep \
    tini \
    chromium \
    fonts-liberation \
    libnss3 \
    libatk-bridge2.0-0 \
    libdrm2 \
    libxkbcommon0 \
    libgbm1 \
    libasound2 \
  && if [ "$SAPBOT_INSTALL_DOCKER_CLI" = "1" ]; then \
       apt-get install -y --no-install-recommends docker.io; \
     fi \
  && if [ "$SAPBOT_INSTALL_DESKTOP" = "1" ]; then \
       apt-get install -y --no-install-recommends \
         xvfb \
         openbox \
         xdotool \
         scrot \
         ffmpeg \
         xclip \
         xsel \
         xdg-utils \
         xterm \
         x11-utils \
         x11-xserver-utils \
         dbus-x11; \
     fi \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system sapbot \
  && useradd --system --gid sapbot --create-home --home-dir /home/sapbot sapbot \
  && mkdir -p /data/sapbot /tmp/.X11-unix /home/sapbot/.npm-global \
  && chmod 1777 /tmp/.X11-unix \
  && chown -R sapbot:sapbot /data/sapbot /home/sapbot /app

COPY --from=builder /usr/local/bin/bun /usr/local/bin/bun
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=builder /app/apps/server/dist ./apps/server/dist

RUN printf '#!/bin/sh\nset -e\nif [ "${SAPBOT_DESKTOP_MODE}" = "1" ] || [ "${SAPBOT_DESKTOP_MODE}" = "true" ] || [ "${SAPBOT_DESKTOP_MODE}" = "xvfb" ]; then\n  export DISPLAY="${DISPLAY:-:99}"\n  DISP_NUM="${DISPLAY#:}"\n  DISP_NUM="${DISP_NUM%%.*}"\n  RES="${SAPBOT_XVFB_RESOLUTION:-1280x800x24}"\n  case "$RES" in *x*x*) ;; *) RES="${RES}x24" ;; esac\n  rm -f "/tmp/.X${DISP_NUM}-lock" "/tmp/.X11-unix/X${DISP_NUM}"\n  if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] && command -v dbus-launch >/dev/null 2>&1; then\n    eval "$(dbus-launch --sh-syntax)" >/dev/null 2>&1 || true\n    export DBUS_SESSION_BUS_ADDRESS\n  fi\n  MAIN_PID="$$"\n  ( while kill -0 "$MAIN_PID" 2>/dev/null; do\n      : > /tmp/xvfb.log\n      Xvfb "$DISPLAY" -screen 0 "$RES" -ac +extension GLX +render -noreset >/tmp/xvfb.log 2>&1 || true\n      rm -f "/tmp/.X${DISP_NUM}-lock" "/tmp/.X11-unix/X${DISP_NUM}"\n      sleep 1\n    done ) &\n  i=0\n  while [ "$i" -lt 25 ]; do\n    if command -v xdpyinfo >/dev/null 2>&1 && xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then\n      break\n    fi\n    i=$((i + 1))\n    sleep 0.2\n  done\n  if command -v xdpyinfo >/dev/null 2>&1 && ! xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then\n    echo "[SapBotEntrypoint] Xvfb failed to start on ${DISPLAY}:" >&2\n    cat /tmp/xvfb.log >&2 || true\n    exit 1\n  fi\n  if command -v xsetroot >/dev/null 2>&1; then\n    xsetroot -display "$DISPLAY" -solid "#111318" >/dev/null 2>&1 || true\n  fi\n  if command -v openbox >/dev/null 2>&1; then\n    ( while kill -0 "$MAIN_PID" 2>/dev/null; do\n        : > /tmp/openbox.log\n        openbox >/tmp/openbox.log 2>&1 || true\n        sleep 1\n      done ) &\n  fi\nfi\nexec "$@"\n' > /usr/local/bin/sapbot-entrypoint.sh \
  && chmod +x /usr/local/bin/sapbot-entrypoint.sh

USER sapbot

ENV NODE_ENV=production \
    HOME=/home/sapbot \
    NPM_CONFIG_PREFIX=/home/sapbot/.npm-global \
    PATH=/home/sapbot/.npm-global/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    SAPBOT_DATA_DIR=/data/sapbot \
    SAPBOT_BRIDGE_HOST=0.0.0.0 \
    SAPBOT_BRIDGE_PORT=4820 \
    SAPBOT_CHROMIUM_PATH=/usr/bin/chromium

VOLUME ["/data/sapbot"]
EXPOSE 4820

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.SAPBOT_BRIDGE_PORT || 4820) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["tini", "--", "/usr/local/bin/sapbot-entrypoint.sh"]
CMD ["node", "apps/server/dist/index.mjs"]

FROM runner AS runner-desktop
USER root
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    openbox \
    xdotool \
    scrot \
    ffmpeg \
    xclip \
    xsel \
    xdg-utils \
    xterm \
    x11-utils \
    x11-xserver-utils \
    dbus-x11 \
  && rm -rf /var/lib/apt/lists/*
USER sapbot
ENV SAPBOT_DESKTOP_MODE=1 \
    SAPBOT_BROWSER_HEADLESS=false \
    DISPLAY=:99 \
    SAPBOT_XVFB_RESOLUTION=1280x800x24
