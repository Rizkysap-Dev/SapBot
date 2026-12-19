<div align="center">
  <img src="docs/images/hero-banner.png" alt="SapBot — Local-First Multi-Agent AI Workspace for macOS, Linux VPS, and iPhone" width="100%" />

  <br />
  <br />

  <h1>SapBot</h1>
  <p>
    <strong>Self-Owned Multi-Agent AI Workspace for macOS, 24/7 Linux VPS, and iPhone</strong><br />
    Orchestrate 23 AI providers with live model sync, quota-aware failover, SQLite WAL memory, visual DAG workflows, encrypted vaults, reverse Mac control, and direct LAN / Tailscale / Caddy HTTPS sync — with zero third-party relay servers.
  </p>

  <p>
    <img src="https://img.shields.io/badge/macOS-Electron%2045-0D0E12?style=flat-square&logo=apple&logoColor=white" alt="Electron 45" />
    <img src="https://img.shields.io/badge/Mobile-Expo%20SDK%2058-0D0E12?style=flat-square&logo=expo&logoColor=white" alt="Expo SDK 58" />
    <img src="https://img.shields.io/badge/VPS-Node%2022%20%2B%20Docker%20Xvfb-0D241C?style=flat-square&logo=docker&logoColor=2CE58B" alt="Docker Server" />
    <img src="https://img.shields.io/badge/Runtime-Bun%201.4%20%2B%20node%3Asqlite-14161D?style=flat-square&logo=bun&logoColor=white" alt="Bun 1.4" />
    <img src="https://img.shields.io/badge/Providers-23%20Built--in-171426?style=flat-square&color=A67BFF" alt="23 Providers" />
    <img src="https://img.shields.io/badge/Tests-153%20Passing%20(28%20Suites)-0D241C?style=flat-square&color=2CE58B" alt="153 Tests Passing" />
  </p>
</div>

---

## Overview

**SapBot** gives each AI agent its own isolated workspace (`~/SapBot/Agents/<agent>`), persistent conversation threads, SQLite-backed FIFO execution queue, memory store, `SKILL.md` skills, visual DAG workflows, and weekly cron schedules.

Whether running locally on your Mac, hosted 24/7 on a Linux VPS (`@sapbot/server`), or controlled on the go from your iPhone (`@sapbot/mobile`), every client connects directly to your host bridge over Wi-Fi LAN, Tailscale `100.x`, or Caddy HTTPS.

---

## Core Capabilities

<p align="center">
  <img src="docs/images/features-bento.png" alt="SapBot Core Features: Team Channels, Workflow DAG, AES-256 Vault, Embedded Browser & Mac Control" width="100%" />
</p>

- **Team Channels & Multi-Agent Rooms**: Coordinate specialized agents with `@mentions`, shared workspace files, SQLite `AgentDataDatabase` tables, inter-agent delegation, and persistent memory.
- **Visual Workflow DAG & 7-Day Cron Routines**: Build trigger → prompt → conditional branch DAG graphs and weekly schedules backed by live model & quota state.
- **"Hai Sap" / "Hey Sap" Floating Voice HUD**: Global tray + shortcut (`Alt+Space`) floating voice overlay (`DesktopHudManager`), wake-word detection, local `whisper.cpp` transcription, and bilingual (`id` / `en`) `<spoken>` voice summaries paired with rich Markdown display.
- **Embedded Browser, Playwright & Remote Desktop**: Drive isolated Electron `WebContentsView` tabs, record Playwright automation flows with proxy & SSRF guards, wake sleeping macOS displays automatically, and control desktop screens from macOS or iPhone.
- **AES-256-GCM Secret Vault & Enterprise Connectors**: Seal credentials, 2FA TOTP secrets, cards, and API keys offline via `VaultKeyProtector`, and integrate **GitHub**, **1Password**, **Bitwarden**, **Proton Pass**, **Composio**, and native **Apple Apps** (Notes, Calendar, Reminders, Mail).

---

## 24/7 VPS Server, Reverse Mac Node & Mobile Control

<p align="center">
  <img src="docs/images/vps-macnode-mobile.png" alt="Docker Xvfb Virtual Desktop VPS, Outbound Mac Node Hub, and iPhone Monitor Lock + Cursor" width="100%" />
</p>

### 1. Headless & Virtual-Desktop Linux VPS (`@sapbot/server`)

- **Production Node 22 + Docker Compose + Caddy Auto-HTTPS** in [`apps/server/`](apps/server/README.md).
- **Playwright Browser Manager**: Sandboxed Chromium sessions with DNS-rebinding/private-IP SSRF checks, HTTP/HTTPS/SOCKS5 proxy validation, and domain-scoped vault autofill.
- **Level 3 Virtual Desktop Mode** (`SAPBOT_DOCKER_TARGET=runner-desktop`): Launches `Xvfb` + `Openbox` + `Chromium` + `xdotool` + `scrot`/`ffmpeg` on Linux X11 (`DISPLAY=:99`) for full remote screen inspection on cloud servers.
- **Mac ↔ Linux Portability**: Safe `VACUUM INTO` backups (`--export-backup`) with automatic `darwin ↔ linux` workspace and attachment path reconciliation (`reconcilePortablePaths()`).

### 2. Multi-Server Switcher & Outbound Reverse Mac Node

- Switch SapBot Desktop seamlessly between your local Mac and remote VPS hosts with automatic multi-URL failover (`DesktopRemoteManager`).
- Link a local Mac outbound over `/ws/mac-node` so always-on VPS agents can safely invoke scoped local tools (`mac_node_fs`, `mac_node_shell`, `mac_node_computer_use`, `mac_node_browser_action`, `mac_node_apple_app`) under macOS Seatbelt guardrails and owner risk tiers.

### 3. iPhone Companion (`apps/mobile`) — Live Monitor Lock & Cursor

- Scan-to-pair via `sapbot://pair?...#token=...&env=...` QR URIs with `EnvironmentId` verification and fastest-route probing (`routes.ts`).
- **Remote Desktop Trackpad Lock (`Kunci` / `Terkunci`)**: Freezes outer scroll/bounce and disables iOS edge swipe-back gestures while dragging on the trackpad.
- **Live macOS Cursor (`screencapture -C`) + 60 FPS Overlay**: Displays the real OS cursor inside JPEG frames alongside a low-latency SVG pointer arrow overlay, 1-finger move, tap/double-tap click, and 2-finger scroll.

---

## System Architecture

<p align="center">
  <img src="docs/images/architecture-bridge.png" alt="SapBot Monorepo Architecture and Direct LAN / Tailscale / Caddy Bridge" width="100%" />
</p>

| Workspace / Binary   | Package Name        | Responsibility                                                                                                                                                                               |
| :------------------- | :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/contracts` | `@sapbot/contracts` | Platform-neutral Zod schemas, **23 built-in AI provider descriptors**, IPC channels, `#token=` pairing URI helpers, and WebSocket event protocol.                                            |
| `packages/core`      | `@sapbot/core`      | Agent runtime (`node:sqlite` WAL DB, `WorkspaceManager`, CLI/ACP/Anthropic/OpenAI drivers, live model sync, quota limits, interactive OAuth/device flows, `HostBridgeServer`, `MacNodeHub`). |
| `apps/desktop`       | `@sapbot/desktop`   | Electron 45 + React 19 + Tailwind CSS v4 macOS workspace app with Multi-Server Switcher, Voice HUD, `WebContentsView` browser, and 1-click error dismissal.                                  |
| `apps/server`        | `@sapbot/server`    | Standalone headless Node 22 / Docker Compose + Caddy HTTPS daemon with Playwright browser automation and optional Xvfb virtual Linux desktop (`SAPBOT_DOCKER_TARGET=runner-desktop`).        |
| `apps/mobile`        | `@sapbot/mobile`    | Expo SDK 58 / React Native iOS & Android companion with Horizon Matte Dark/Light UI, SecureStore Keychain, App PIN Lock, and Lockable Trackpad Remote Desktop.                               |
| `bin/sapbot-cli.mjs` | `sapbot-cli`        | Authenticated CLI utility for scripting turns, reading state, and automating against a running local or remote bridge.                                                                       |

---

## 23 AI Providers, Live Model Sync & Ecosystem

<p align="center">
  <img src="docs/images/ecosystem-providers.png" alt="23 AI Providers, Live Model Sync, Connectors, MCP Plugins, and Messaging Bridges" width="100%" />
</p>

- **23 Built-in Providers + Custom Endpoints**: `claude`, `codex`, `grok`, `opencode`, `antigravity`, `gemini`, `cursor`, `cline`, `kimi`, `devin`, `copilot`, `mistral`, `pi`, `muse`, `inception`, `deepseek`, `openrouter`, `hermes`, `acp`, `anthropic`, `openai`, `ollama`, and `lmstudio`.
- **Live Model Sync & In-App Auth Flows**: Probes live CLI/ACP/RPC/`models_cache`/HTTP endpoints (`syncProviderModels`), surfaces 7-day `NEW` badges and CLI compatibility checks, and supports interactive browser OAuth, device-code, and CLI login flows inside the app.
- **Multi-Account Usage Limits & Cooldown Failover**: Tracks 5-hour/session, weekly, and monthly quota windows with reset countdowns (`UsageLimitsPanel`) and rotates across accounts automatically on rate limits (`429`).
- **Team Bridges & MCP Tooling**: Bidirectional bridges for **Telegram**, **Discord**, **Slack**, and **WhatsApp** (`Baileys`), plus **Stdio/HTTP MCP servers** and connectors (**GitHub**, **Linear**, **Notion**, **Figma**, **Vercel**, **Supabase**, **1Password**, **Bitwarden**, **Proton Pass**, **Composio**).

---

## Dual Appearance & Personalized Agent Personas

<p align="center">
  <img src="docs/images/themes-and-avatars.png" alt="Linear Obsidian Dark vs Daylight Matte Light Themes and 10 Bot Shapes × 20 Color Variants" width="100%" />
</p>

- **Linear Obsidian Dark & Daylight Matte Light**, plus hot-reloadable custom JSON themes stored under `~/.sapbot/themes/*.json`.
- **10 Bot Silhouettes × 20 Color Presets** synced consistently across Desktop, Team Channels, and Mobile.

---

## Security Hardening

- **Single-Owner Auth & Ephemeral WS Tickets**: Public setup gated by bootstrap pairing tokens, brute-force rate limiting, `v17` device session approval/revocation, and short-lived WebSocket tickets.
- **Privilege & Sandbox Boundaries**: Electron sandboxed renderer (`sandbox: true`, `contextIsolation: true`), Remote Admin PIN gating for full-access privileges & portable backup ZIPs, macOS Seatbelt shell guardrails, persistent shell loop detection, and SSRF protection across webhooks, Voice TTS/STT, and Playwright proxies.

---

## Quick Start

### Prerequisites

- **macOS** (for Desktop & Mac Node) or **Linux / Docker** (for headless/Xvfb VPS) with [Bun](https://bun.sh) `1.4+`
- Optional local AI CLIs auto-detected on host (`claude`, `codex`, `opencode`, `gemini`, `agy`, `ollama`, `lmstudio`) or credentials added in **Settings → Providers**

### Development & Verification

```bash
# Install workspace dependencies
bun install

# Run full workspace test suite (153 tests across 28 suites)
bun run test

# Typecheck all 5 workspaces & lint (Biome)
bun run typecheck
bun run lint

# Launch SapBot Desktop (Electron + Vite)
bun run dev

# Launch Headless Server locally
bun run server

# Launch iPhone Companion in Expo Go
bun --cwd apps/mobile start --clear
```

### Deploy on a Linux VPS (`apps/server`)

Compose binds Caddy to `127.0.0.1` by default. Other computers need a tunnel or a reachable interface. For a private tunnel, keep the default and forward traffic to loopback. For direct HTTPS, point DNS to the server, set `SAPBOT_BIND_HOST` to the intended interface address, configure `SAPBOT_DOMAIN=bot.example.com` and `SAPBOT_PUBLIC_URL=https://bot.example.com`, and allow Caddy to receive traffic on ports 80 and 443. Changing the public URL alone leaves the ports on loopback. Do not expose the default plain HTTP endpoint publicly.

```bash
cd apps/server
cp .env.example .env
# Configure SAPBOT_DOMAIN, SAPBOT_PUBLIC_URL, and SAPBOT_COMPUTER_NAME in .env

# Level 3 Virtual X11 Desktop (Xvfb + Openbox) + Playwright + Caddy Auto-HTTPS (default)
docker compose up -d --build

# Or headless-only (without Xvfb virtual X11 desktop)
SAPBOT_DOCKER_TARGET=runner docker compose up -d --build

# Print mobile pairing URI / environment descriptor
docker compose exec sapbot node apps/server/dist/index.mjs --print-pairing
```

### Release Packaging (Desktop `.dmg` & Mobile EAS)

```bash
# Build standalone macOS SapBot.app (arm64)
bun run desktop:pack

# Build distributable macOS .dmg & .zip into apps/desktop/release/
bun run desktop:dist

# Build iOS / Android standalone app via Expo EAS
bun run mobile:ios:preview
bun run mobile:ios:prod
```

---

## License & Ownership

Written from scratch for personal and commercial ownership. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`apps/server/README.md`](apps/server/README.md) for deep technical details.
