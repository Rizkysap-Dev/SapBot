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
COPY scripts/stage-server-bundle.mjs ./scripts/stage-server-bundle.mjs

RUN bun run --cwd apps/server typecheck \
  && bun run --cwd apps/server build \
  && bun scripts/stage-server-bundle.mjs --manifest-out /app/prod-server/package.json

FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS prod-deps
WORKDIR /prod-server
COPY --from=builder /app/prod-server/package.json ./package.json
COPY apps/server/production-lock.json ./package-lock.json
RUN npm ci --omit=dev --no-audit --no-fund \
  && npm sbom --omit=dev --sbom-format=cyclonedx > components.cdx.json

FROM node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS runner
WORKDIR /app

ARG SAPBOT_INSTALL_DOCKER_CLI=0
ARG GH_CLI_VERSION=2.106.1

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    gnupg \
    python3 \
    ripgrep \
    tini \
    fonts-liberation \
    fonts-noto-color-emoji \
    libnss3 \
    libatk-bridge2.0-0 \
    libdrm2 \
    libxkbcommon0 \
    libgbm1 \
    libasound2 \
    xdg-utils \
  && if [ "$SAPBOT_INSTALL_DOCKER_CLI" = "1" ]; then \
       apt-get install -y --no-install-recommends docker.io; \
     fi \
  && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | dd of=/usr/share/keyrings/githubcli-archive-keyring.gpg status=none \
  && chmod go+r /usr/share/keyrings/githubcli-archive-keyring.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
  && if [ "$(dpkg --print-architecture)" = "amd64" ]; then \
       curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg \
       && chmod go+r /usr/share/keyrings/google-chrome.gpg \
       && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list; \
     fi \
  && apt-get update \
  && (apt-get install -y --no-install-recommends "gh=${GH_CLI_VERSION}" || apt-get install -y --no-install-recommends gh) \
  && if [ "$(dpkg --print-architecture)" = "amd64" ]; then \
       apt-get install -y --no-install-recommends google-chrome-stable; \
     else \
       apt-get install -y --no-install-recommends chromium; \
     fi \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 10001 sapbot \
  && useradd --system --uid 10001 --gid 10001 --create-home --home-dir /home/sapbot sapbot \
  && mkdir -p /data/sapbot/.npm-global/bin /data/sapbot/.bun/bin /data/sapbot/.cache/uv /data/sapbot/.cache/ms-playwright /data/sapbot/.local/share/uv/tools /data/sapbot/.local/bin /data/sapbot/.config/gh /data/sapbot/.cli-home /tmp/.X11-unix /home/sapbot/.npm-global /home/sapbot/Desktop /home/sapbot/.config/openbox /home/sapbot/.config/tint2 /home/sapbot/.config/pcmanfm/SapBot /home/sapbot/.config/libfm /usr/local/share/applications \
  && chmod 1777 /tmp/.X11-unix \
  && chown -R sapbot:sapbot /data/sapbot /home/sapbot /app

COPY --from=ghcr.io/astral-sh/uv:0.6.14@sha256:3362a526af7eca2fcd8604e6a07e873fb6e4286d8837cb753503558ce1213664 /uv /uvx /usr/local/bin/
COPY --from=builder /usr/local/bin/bun /usr/local/bin/bun
COPY --from=builder /app/package.json ./package.json
COPY --from=prod-deps /prod-server/package.json ./apps/server/package.json
COPY --from=prod-deps /prod-server/components.cdx.json ./apps/server/components.cdx.json
COPY --from=prod-deps /prod-server/node_modules ./apps/server/node_modules
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY bin/sapbot-cli.mjs ./bin/sapbot-cli.mjs

COPY apps/server/desktop/sapbot-entrypoint.sh /usr/local/bin/sapbot-entrypoint.sh
COPY apps/server/desktop/sapbot-chromium /usr/local/bin/sapbot-chromium
COPY apps/server/desktop/openbox-menu.xml /home/sapbot/.config/openbox/menu.xml
COPY apps/server/desktop/tint2rc /home/sapbot/.config/tint2/tint2rc
COPY apps/server/desktop/pcmanfm-desktop.conf /home/sapbot/.config/pcmanfm/SapBot/desktop-items-0.conf
COPY apps/server/desktop/libfm.conf /home/sapbot/.config/libfm/libfm.conf
COPY apps/server/desktop/sapbot-chromium.desktop /usr/local/share/applications/sapbot-chromium.desktop
COPY apps/server/desktop/sapbot-terminal.desktop /usr/local/share/applications/sapbot-terminal.desktop
COPY apps/server/desktop/sapbot-workspace.desktop /usr/local/share/applications/sapbot-workspace.desktop
COPY apps/server/desktop/sapbot-chromium.desktop /home/sapbot/Desktop/Chromium.desktop
COPY apps/server/desktop/sapbot-terminal.desktop /home/sapbot/Desktop/Terminal.desktop
COPY apps/server/desktop/sapbot-workspace.desktop /home/sapbot/Desktop/Workspace.desktop
RUN chmod 755 /usr/local/bin/sapbot-entrypoint.sh /usr/local/bin/sapbot-chromium /app/bin/sapbot-cli.mjs /home/sapbot/Desktop/*.desktop /usr/local/share/applications/sapbot-*.desktop \
  && ln -sf /app/bin/sapbot-cli.mjs /usr/local/bin/sapbot-cli \
  && chown -R sapbot:sapbot /home/sapbot /app/bin

RUN dpkg-query -W -f='${binary:Package}\t${Version}\n' > /app/system-packages.tsv
USER sapbot

ENV NODE_ENV=production \
    HOME=/home/sapbot \
    BUN_INSTALL=/data/sapbot/.bun \
    NPM_CONFIG_PREFIX=/data/sapbot/.npm-global \
    NPM_CONFIG_CACHE=/data/sapbot/.cache/npm \
    UV_CACHE_DIR=/data/sapbot/.cache/uv \
    UV_TOOL_DIR=/data/sapbot/.local/share/uv/tools \
    UV_TOOL_BIN_DIR=/data/sapbot/.local/bin \
    GH_CONFIG_DIR=/data/sapbot/.config/gh \
    PLAYWRIGHT_BROWSERS_PATH=/data/sapbot/.cache/ms-playwright \
    PATH=/data/sapbot/.bun/bin:/data/sapbot/.npm-global/bin:/data/sapbot/.local/bin:/home/sapbot/.bun/bin:/home/sapbot/.npm-global/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    SAPBOT_DATA_DIR=/data/sapbot \
    SAPBOT_BRIDGE_HOST=0.0.0.0 \
    SAPBOT_BRIDGE_PORT=4820 \
    SAPBOT_CHROMIUM_PATH=

VOLUME ["/data/sapbot"]
EXPOSE 4820

HEALTHCHECK --interval=30s --timeout=6s --start-period=20s --retries=3 \
  CMD curl -fsS --max-time 3 "http://127.0.0.1:${SAPBOT_BRIDGE_PORT:-4820}/health" >/dev/null || exit 1

ENTRYPOINT ["tini", "-g", "--", "/usr/local/bin/sapbot-entrypoint.sh"]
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
    tint2 \
    pcmanfm \
    lxterminal \
    adwaita-icon-theme \
    hicolor-icon-theme \
  && rm -rf /var/lib/apt/lists/*
RUN dpkg-query -W -f='${binary:Package}\t${Version}\n' > /app/system-packages.tsv
USER sapbot
ENV SAPBOT_DESKTOP_MODE=1 \
    SAPBOT_BROWSER_HEADLESS=false \
    DISPLAY=:99 \
    SAPBOT_XVFB_RESOLUTION=1280x800x24
