<div align="center">
  <img src="docs/images/hero-banner.png" alt="SapBot — Local-First Multi-Agent AI Workspace for macOS, Windows, Linux VPS, iOS, and Android" width="100%" />

  <br />
  <br />

  <h1>SapBot</h1>
  <p>
    <strong>Self-Owned Multi-Agent AI Operating System for macOS, Windows, 24/7 Linux VPS, iOS, and Android</strong><br />
    Orchestrate 23 AI providers with parallel Agent Swarms, Multi-Host Cockpit, Hybrid Semantic Memory &amp; RAG, Full MCP Protocol, Visual DAG Workflows, Persistent Artifacts Canvas, Record-to-Skill Browser Automation, Encrypted Vaults, Reverse Mac Control, and direct LAN / Tailscale / Caddy HTTPS sync — with zero mandatory third-party relay servers.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Release-v0.12.0-0D241C?style=flat-square&color=2CE58B" alt="Release v0.12.0" />
    <img src="https://img.shields.io/badge/License-AGPL--3.0%20%2B%20Commercial-14161D?style=flat-square&color=3B9EFF" alt="AGPL-3.0 + Commercial License" />
    <img src="https://img.shields.io/badge/Desktop-Electron%2045%20(macOS%20%2F%20Win)-0D0E12?style=flat-square&logo=apple&logoColor=white" alt="Electron 45" />
    <img src="https://img.shields.io/badge/Mobile-Expo%20SDK%2058%20(iOS%20%2F%20Android)-0D0E12?style=flat-square&logo=expo&logoColor=white" alt="Expo SDK 58" />
    <img src="https://img.shields.io/badge/VPS-Node%2022%20%2B%20Docker%20Xvfb-0D241C?style=flat-square&logo=docker&logoColor=2CE58B" alt="Docker Server" />
    <img src="https://img.shields.io/badge/Runtime-Bun%201.4%20%2B%20node%3Asqlite%20(v45)-14161D?style=flat-square&logo=bun&logoColor=white" alt="Bun 1.4" />
    <img src="https://img.shields.io/badge/Providers-23%20Built--in-171426?style=flat-square&color=A67BFF" alt="23 Providers" />
    <img src="https://img.shields.io/badge/Tests-CI%20Verified-0D241C?style=flat-square&color=2CE58B" alt="Tests CI Verified" />
  </p>
</div>

---

## Overview

**SapBot** gives each AI agent its own isolated workspace (`~/SapBot/Agents/<agent>`), persistent conversation threads, SQLite WAL FIFO queue (`v45` schema), Temporal & Hybrid Semantic Memory + Knowledge Base RAG, `SKILL.md` skills, visual DAG workflows, Kanban project boards, Proactive Daily Briefs, and weekly cron schedules.

Whether running locally on your Mac/Windows desktop, hosted 24/7 on a Linux VPS (`@sapbot/server` with its built-in **Hosted Web Console** at `/`), or controlled on the go from iOS/Android (`@sapbot/mobile`), every client connects directly to your own host bridge over Wi-Fi LAN, Tailscale `100.x`, or Caddy HTTPS.

---

## Core Capabilities (`v0.12.0`)

<p align="center">
  <img src="docs/images/features-bento.png" alt="SapBot Core Features: Team Channels, Workflow DAG, AES-256 Vault, Embedded Browser & Mac Control" width="100%" />
</p>

- **Hosted Web Console (`GET /` & `/dashboard`)**: Manage any local or VPS SapBot host from any browser with a zero-CDN, strict-CSP web console featuring Overview KPIs, Daily Brief history & schedule editor, live streaming Agent Chat & Channels, safe DOM Markdown + interactive `a2ui` widgets, thread management, file attachments, Kanban CRUD, Swarm & Canvas viewer, Notification Inbox, ESTOP, and responsive mobile drawer.
- **Proactive Daily Brief / Chief-of-Staff Engine (`v40`)**: Idempotent IANA-timezone morning & evening scheduler aggregating pending approvals, Kanban status, 24h/30d AI spend, agent/routine health, recent meetings, and optional `chiefAgentId` executive synthesis — delivered to Notification Inbox, Messaging Bridges, Desktop, Mobile, Web Console, and `sapbot-cli briefs`.
- **Interactive Generative UI (`a2ui` & `mcp-app` `ui://`)**: Render native interactive cards (metrics, forms, option pickers, action buttons) across Desktop, Mobile, and Web Console plus sandboxed MCP App embeds (`<iframe sandbox="allow-scripts">`) that submit structured replies directly into active threads and channels.
- **Swarm Mode (`/swarm`) & Team Channels**: Launch parallel **1 Coordinator + N Worker** agent swarms with a shared coordination board, optional isolated **Git worktrees** per worker, and automatic Coordinator synthesis — alongside multi-agent Team Channels with `@mention` routing, parallel handoffs, and shared KV context.
- **Multi-Host Unified Cockpit, Deliverables Bar & Quick Spotlight**: Monitor your **Local Mac** and all saved **VPS hosts** simultaneously in one view, invoke one-click **Spotlight Quick Actions** (`Alt+Space`: Explain, Fix Error, Summarize, Translate, Review Code), surface a **Deliverables** strip of created files/artifacts/links above multi-step responses, and inspect an interactive **Temporal Memory Knowledge Graph** with `asOf` time-travel and `supersedes` lineage.
- **Artifacts Canvas, Visual Diff Viewer & Auto-Triage Kanban**: Co-edit versioned **Artifacts** (Markdown, Code, HTML, Mermaid, SVG) with inline comments and 1-click restore; inspect **Turn Checkpoints** and **Subagent Git Worktrees** with side-by-side visual diffs; and organize work on a **Project Kanban Board** with one-click **Auto-Triage** and linked Canvas artifacts.
- **Hybrid Semantic Memory & Knowledge Base RAG**: Combines vector similarity with BM25 Reciprocal Rank Fusion (`hybrid-memory-service`) and automatic indexing of Obsidian vaults and `Shared/` PDFs/docs (`knowledge_search`).
- **Record-to-Skill, Shared Browser Take-Over & QuickJS Sandbox**: Record interactive browser clicks/inputs into reusable deterministic skills with step checkpoints and **3-tier selector auto-repair** (`recorded-skill-service`), take over or hand back live agent browser sessions in 1 click, run multi-tool batches in a QuickJS WASM sandbox (`execute_code`), and search/synthesize the live web (`web_search`, `deep_research`) or generate native **Images, Voice, and Charts**.
- **Visual Workflow DAG, Event-Driven Heartbeats & Governance**: Build conditional visual DAG workflows, 7-day cron routines, event-driven heartbeat triggers, anti-stall watchdog alerts, **3-level budget caps** (global/agent/project/workflow), **Atomic Task Leases**, and **Emergency Stop (ESTOP)**.
- **Full MCP Protocol, A2A JSON-RPC 2.0 (`v41`), User Plugins & BYOA**: Connect Stdio/HTTP MCP servers (`tools`, `resources`, `prompts`, `sampling`, `elicitation`); expose standards-compliant **A2A** discovery (`/.well-known/agent.json`, redacted pre-auth by default) and SQLite-persisted JSON-RPC task delegation (`POST /api/a2a`); load path-contained user plugins from `~/.sapbot/plugins` directly into agent skill discovery; register typed lifecycle hooks; and delegate to external **AG-UI / HTTP-JSON** agents.
- **CI-Gated Eval Datasets & Eval Suite UI**: Run deterministic safety/reliability benchmarks (`bun run eval`), JSONL CI regression datasets (`bun run evals:datasets`), and parallel side-by-side prompt/model comparisons directly from Desktop or `sapbot-cli`.
- **Interactive 2-Way Messaging Bridges & Notification Center**: Chat with agents from **Telegram, WhatsApp (`Baileys` QR), Discord, and Slack** with media/voice STT, inline Approve/Deny actions, and `/new`, `/stop`, `/status`, `/agent`, `/model` commands — backed by a centralized **Notification Inbox**, DND quiet hours, and optional Expo Push.
- **"Hai Sap" / "Hey Sap" Voice & Full-Duplex Realtime Voice**: Floating global Voice HUD (`Alt+Space`), wake-word standby, `/ws/voice-realtime` full-duplex PCM16 VAD barge-in and incremental sentence TTS pipeline, local `whisper.cpp`, macOS system voices, **Kokoro** local HTTP TTS, **Piper** Linux neural CLI TTS, and ElevenLabs Flash v2.5.
- **AES-256-GCM Secret Vault & Enterprise Connectors**: Seal credentials, 2FA TOTP secrets, cards, and API keys offline via `VaultKeyProtector`, and integrate **GitHub**, **Google Workspace**, **LinkedIn**, **1Password**, **Bitwarden**, **Proton Pass**, **Composio**, and native **Apple Apps**.

---

## 24/7 VPS Server, Reverse Mac Node & Mobile Control

<p align="center">
  <img src="docs/images/vps-macnode-mobile.png" alt="Docker Xvfb Virtual Desktop VPS, Outbound Mac Node Hub, and Mobile Remote Desktop" width="100%" />
</p>

### 1. Headless & Virtual-Desktop Linux VPS (`@sapbot/server`)

- **Production Node 22 + Docker Compose + Caddy Auto-HTTPS** in [`apps/server/`](apps/server/README.md).
- **Playwright Browser Manager**: Sandboxed Chromium sessions with DNS-rebinding/private-IP SSRF checks, per-profile tab isolation, takeover locks, proxy validation, and domain-scoped vault autofill.
- **Level 3 Virtual Desktop Mode** (`SAPBOT_DOCKER_TARGET=runner-desktop`): Launches `Xvfb` + `Openbox` + `Chromium` + `xdotool` + `ffmpeg` on Linux X11 (`DISPLAY=:99`) with low-latency **H.264 (`avc1`)** and binary frame streaming.
- **Mac ↔ Linux Portability**: Safe `VACUUM INTO` backups (`--export-backup` / `backup-pull.sh`) with automatic `darwin ↔ linux` workspace and attachment path reconciliation (`reconcilePortablePaths()`).

### 2. Multi-Server Switcher & Outbound Reverse Mac Node

- Switch SapBot Desktop seamlessly between your local Mac and remote VPS hosts with automatic multi-URL failover (`DesktopRemoteManager`) — or monitor all hosts at once in the **Multi-Host Cockpit**.
- Link a local Mac outbound over `/ws/mac-node` so always-on VPS agents can safely invoke scoped local tools (`mac_node_fs`, `mac_node_shell`, `mac_node_computer_use`, `mac_node_browser_action`, `mac_node_apple_app`) with fast persistent JXA input and macOS Seatbelt guardrails.

### 3. iOS & Android Companion ([`apps/mobile`](apps/mobile/README.md))

- Scan-to-pair via `sapbot://pair?...#token=...&env=...` QR URIs with `EnvironmentId` verification and fastest-route probing.
- **Rich Rendering, Workspace Hub & Per-Agent Inspector**: Native `react-native-svg` charts (`bar`/`line`/`pie`), interactive `a2ui` cards, currency-safe LaTeX math formatting, syntax-highlighted code blocks, Mermaid diagrams, tappable workspace file chips with fullscreen preview, expandable multiline editors, **Daily Brief** viewer, full **Kanban CRUD**, **Swarm/RAG/Canvas Hub**, and **Agent Inspector** (Memories CRUD, Skills, Permissions, Backup Models).
- **Mobile Remote Desktop** lets you control a VPS or Mac with touch gestures, a trackpad, and live keyboard input. [See the controls](apps/mobile/README.md#remote-desktop-controls).

---

## System Architecture

<p align="center">
  <img src="docs/images/architecture-bridge.png" alt="SapBot Monorepo Architecture and Direct LAN / Tailscale / Caddy Bridge" width="100%" />
</p>

| Workspace / Binary   | Package Name        | Responsibility                                                                                                                                                                                                            |
| :------------------- | :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/contracts` | `@sapbot/contracts` | Platform-neutral Zod schemas, **23 built-in AI provider descriptors**, IPC channels, `#token=` pairing URI helpers, and WebSocket event protocol.                                                                         |
| `packages/core`      | `@sapbot/core`      | Runtime (`node:sqlite` WAL DB `v1`–`v45`, `WorkspaceManager`, Hosted Web Console, Daily Briefs, Temporal/Hybrid Memory & RAG, Realtime Voice, A2A, User Plugins, Swarm, Artifacts, Projects/Issues, Heartbeats, Eval Suite, Full MCP, Bridges, `HostBridgeServer`, `MacNodeHub`). |
| `apps/desktop`       | `@sapbot/desktop`   | Electron 45 + React 19 + Tailwind CSS v4 macOS/Windows workspace app with Multi-Host Cockpit, Daily Briefs, Generative UI (`a2ui`/`mcp-app`), Swarm & Eval UI, Artifacts Canvas, Auto-Triage Kanban, Deliverables bar, Spotlight Quick Actions, Voice HUD, and embedded `WebContentsView` browser. |
| `apps/server`        | `@sapbot/server`    | Standalone headless Node 22 / Docker Compose + Caddy HTTPS daemon with built-in Hosted Web Console (`/`), Playwright browser automation, and optional Xvfb virtual Linux desktop (`SAPBOT_DOCKER_TARGET=runner-desktop`). |
| `apps/mobile`        | `@sapbot/mobile`    | Expo SDK 58 / React Native iOS & Android companion with Horizon Matte Dark/Light UI, Face ID/Touch ID/Biometric Admin PIN, SVG charts, `a2ui` cards, Daily Briefs, Kanban CRUD, Agent Inspector, Channels, and H.264 Remote Desktop. |
| `bin/sapbot-cli.mjs` | `sapbot-cli`        | Full-parity authenticated CLI supporting profiles, `login`, `doctor`, `--format`, `agents send`, `briefs`, `plugins`, `a2a`, `interactions watch`, `usage`, `memories`, `skills`, `projects`, `issues`, `swarms`, `evals`, and `estop`. |

---

## 23 AI Providers, Live Model Sync & Ecosystem

<p align="center">
  <img src="docs/images/ecosystem-providers.png" alt="23 AI Providers, Live Model Sync, Connectors, MCP Plugins, and Messaging Bridges" width="100%" />
</p>

- **23 Built-in Providers + Custom Endpoints**: `claude`, `codex`, `grok`, `opencode`, `antigravity`, `gemini`, `cursor`, `cline`, `kimi`, `devin`, `copilot`, `mistral`, `pi`, `muse`, `inception`, `deepseek`, `openrouter`, `hermes`, `acp`, `anthropic`, `openai`, `ollama`, and `lmstudio`.
- **Live Model Sync & In-App Auth Flows**: Probes live CLI/ACP/RPC/`models_cache`/HTTP endpoints (`syncProviderModels`), surfaces 7-day `NEW` badges, and supports interactive browser OAuth, device-code, and CLI login flows inside chat or settings.
- **Multi-Account Quota Failover & Circuit Breaker**: Tracks 5-hour/session, weekly, and monthly quota windows (`UsageLimitsPanel`), rotates across account pools automatically on rate limits (`429`), and fails over across configured backup models with tool-tolerance.
- **Messaging Bridges, Full MCP & BYOA**: 2-way **Telegram**, **WhatsApp (`Baileys`)**, **Discord**, and **Slack** bridges; Full **MCP** (`tools`, `resources`, `prompts`, `sampling`, `elicitation`); and external **BYOA / AG-UI** agents.

---

## Dual Appearance & Personalized Agent Personas

<p align="center">
  <img src="docs/images/themes-and-avatars.png" alt="Linear Obsidian Dark vs Daylight Matte Light Themes and 10 Bot Shapes × 20 Color Variants" width="100%" />
</p>

- **Horizon Matte Dark & Daylight Matte Light** (`--k3-*` semantic tokens), plus hot-reloadable custom JSON themes under `~/.sapbot/themes/*.json`.
- **10 Bot Silhouettes × 20 Color Presets** synced consistently across Desktop, Team Channels, and Mobile.

---

## Security & Governance

- **Single-Owner Auth & Ephemeral WS Tickets**: Public setup gated by bootstrap pairing tokens, brute-force rate limiting, explicit device session approval/revocation, and short-lived WebSocket tickets.
- **Privilege & Sandbox Boundaries**: Electron sandboxed renderer (`sandbox: true`, `contextIsolation: true`), OS Biometric / Keychain-backed Remote Admin PIN gating for privileged actions and encrypted portable ZIP backups, QuickJS WASM sandbox for `execute_code`, macOS Seatbelt shell guardrails, persistent shell loop detection, MCP Capability Consent cards, and DNS-rebinding/private-IP SSRF validation across webhooks, Voice TTS/STT, BYOA/AG-UI endpoints, and Playwright proxies.
- **Explicit Autonomy Controls**: Supports both strict per-tool approval tiers and **Mode Turbo** (per-agent or Global Turbo for unrestricted autonomous execution without confirmation popups), backed by instant global **Emergency Stop (ESTOP)** and **Auto Shadow Checkpoints** (`Undo Turn`).

---

## Quick Start

### Prerequisites

- **macOS** or **Windows** (for Desktop) or **Linux / Docker** (for headless/Xvfb VPS) with [Bun](https://bun.sh) `1.4+` and Node.js `22 LTS`
- Optional local AI CLIs auto-detected on host (`claude`, `codex`, `opencode`, `gemini`, `agy`, `ollama`, `lmstudio`) or API credentials added in **Settings → Providers**

### Development & Verification

```bash
# Install workspace dependencies
bun install

# Run full local release verification gate (lint, typecheck, builds, test suite, eval datasets, secret & dep audits)
bun run verify:release

# Run workspace tests directly (latest pass counts are reported per commit in GitHub Actions CI)
SAPBOT_REQUIRE_PRELOAD=1 bun run test

# Run deterministic offline Eval Suite (<2s, 0 API cost) & CI eval dataset gate
bun run eval
bun run evals:datasets

# Launch SapBot Desktop (Electron + Vite)
bun run dev

# Launch Headless Server locally
bun run server

# Launch Mobile Companion (iOS / Android) in Expo
bun --cwd apps/mobile start --clear
```

### Deploy on a Linux VPS (`apps/server`)

Compose binds Caddy to `127.0.0.1` by default. For a private tunnel (such as Tailscale Serve or Cloudflare Tunnel), keep the loopback default. For direct HTTPS, point DNS to the server, set `SAPBOT_BIND_HOST` to the intended interface, configure `SAPBOT_DOMAIN=bot.example.com` and `SAPBOT_PUBLIC_URL=https://bot.example.com`, and allow Caddy to receive traffic on ports 80 and 443.

```bash
cd apps/server
cp .env.example .env
# Configure SAPBOT_DOMAIN, SAPBOT_PUBLIC_URL, and SAPBOT_COMPUTER_NAME in .env

# Level 3 Virtual X11 Desktop (Xvfb + Openbox) + Playwright + Caddy Auto-HTTPS (default)
docker compose up -d --build

# Or headless-only (without Xvfb virtual X11 desktop)
SAPBOT_DOCKER_TARGET=runner docker compose up -d --build

# Safe in-place upgrade of the SapBot container without restarting Caddy
docker compose build sapbot && docker compose up -d --no-deps sapbot

# Print mobile pairing URI / environment descriptor
docker compose exec sapbot node apps/server/dist/index.mjs --print-pairing
```

### Release Packaging (macOS, Windows, Android, iOS & Linux)

```bash
# Build, inside-out sign, verify, and install SapBot.app to /Applications on macOS
bash scripts/install-mac.sh

# Build distributable macOS (.dmg/.zip) or Windows (.exe/.zip) packages
bun run desktop:dist
bun run desktop:dist:win

# Build standalone Mobile releases (local Xcode / Gradle or Expo EAS)
bun run mobile:ios:release
bun run mobile:android:release
```

---

## Licensing (Dual-License)

SapBot is dual-licensed by **Rizky Saputra**:

- **Open-Source Edition — [GNU Affero General Public License v3.0 (`AGPL-3.0`)](LICENSE):** Free for personal, academic, and open-source self-hosted use. Under AGPL-3.0, distributing modified versions or operating a modified version as a network/SaaS service requires releasing the complete corresponding source code under AGPL-3.0.
- **Commercial License — [`COMMERCIAL_LICENSE.md`](COMMERCIAL_LICENSE.md):** Required for closed-source embedding, commercial SaaS/managed hosting without AGPL-3.0 source disclosure, OEM/white-label branding, or commercial SLA/support. Contact [licensing@sapdev.dev](mailto:licensing@sapdev.dev) ([sapdev.dev](https://sapdev.dev)).
- **Trademarks & Third-Party Notices:** See [`NOTICE`](NOTICE) for SapBot/SapDev brand rules and third-party notices (including the optional `baileys`/`libsignal` `GPL-3.0` WhatsApp adapter).
- **Contributing:** Contributions are welcome! See [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`CLA.md`](CLA.md).

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`apps/server/README.md`](apps/server/README.md), [`evals/README.md`](evals/README.md), [`SECURITY.md`](SECURITY.md), and [`CHANGELOG.md`](CHANGELOG.md) for deep technical details.
