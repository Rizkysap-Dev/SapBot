# Changelog

All notable changes to **SapBot** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **SQLite `v19` Audit Logs & Isolated Agent SQL Queries (`@sapbot/core`)**: Migrated `audit_logs` into SQLite schema `v19` (`AuditStore`, `backfillAuditLogsFromServerSettings`), added read-only subprocess timeout isolation in `AgentDataDatabase`, and hardened startup recovery (`recoverInterruptedState`).
- **CLI Streaming & Control Subcommands (`bin/sapbot-cli.mjs`)**: Added WebSocket `--stream` support on `agents send`, global `--admin-pin` / `SAPBOT_ADMIN_PIN` support with masked TTY prompting, and `agents abort`, `agents queue`, and `interactions list|approve|deny` subcommands.
- **Remote VPS Browser Parity & Admin PIN Unlock (`@sapbot/contracts`, `@sapbot/core`, `@sapbot/server`, `@sapbot/desktop`)**: Added `PlaywrightBrowserManager` takeover locks, action recording (`browser-recorder-helper.ts`), live frame streaming, and viewer input forwarding (`RemoteBrowserViewport`); added voice status endpoints, Apple App Mac Node relay, and global `AdminPinUnlockModal` prompts for remote profiles.
- **Mobile i18n, Routines/Workflows CRUD & Streaming Markdown (`@sapbot/mobile`, `@sapbot/core`, `@sapbot/contracts`)**: Added `en`/`id` localization (`apps/mobile/src/i18n.ts`), upgraded `MobileMarkdown` (`markdownParser.ts`) with streaming/code/table/workspace-link rendering, added Routines & Workflows CRUD (`RoutineEditorModal`, `WorkflowEditorModal`, `PATCH /api/routines/:id`), unified `sessionAdminPin`, and synced `PersonalSettings` across hosts.
- **CI Workflow Triggers & Caching (`.github/workflows/ci.yml`)**: Enabled automatic CI runs on `main` pushes and pull requests alongside `workflow_dispatch`, with Bun dependency caching and concurrency cancellation.

### Changed
- **Monorepo Modularization (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/mobile`)**:
  - Split `SapBotDatabase` into domain stores (`AccountPoolStore`, `AuditStore`, `AuthStore`, `AutomationStore`, `MessagingStore`, `VaultStore`) and `row-mappers.ts`.
  - Split `SapBotOrchestrator` into `TurnRunner`, `CompactionAndReviewService`, `ChannelDispatchService`, `RoutineWorkflowService`, and `BridgeIngressService`.
  - Split `HostBridgeServer` into `BridgeAuthMiddleware`, `BridgeWsHub`, `http-helpers.ts`, and domain route modules under `packages/core/src/server/routes/`.
  - Modularized Desktop renderer views (`components/chat/*`, `components/inspector/*`, `components/settings/*`, `hooks/*`) and Mobile screens (`components/{agents,chat,remote-desktop,settings}/*`, `hooks/*`, `styles/*`, `utils/*`).

### Fixed
- **Security, Remote Control & UI Reliability**: Enforced Admin PIN checks on channel routes, forwarded wait close status, fixed remote VPS UI glitches and multi-display computer-use overlays, passed Admin PIN on mobile automation runs, fixed iOS system theme detection and dictation chips, and added Admin PIN-gated Mac Remote Desktop/PIN control plus remote VPS bridge pause/rotate.

## [0.1.0] - 2026-11-22

### Added
- **Multi-Agent Core Runtime (`@sapbot/core`, `@sapbot/contracts`)**:
  - Isolated per-agent workspaces (`~/SapBot/Agents/<agent>`), `SKILL.md` capability injection, SQLite WAL persistence (`node:sqlite`), FIFO task queue, thread branching/compaction, and inter-agent channels.
  - Built-in support for **23 AI providers** with live model sync (`syncProviderModels`), interactive browser OAuth / device-code / CLI login flows, and quota-aware multi-account cooldown failover.
  - AES-256-GCM credential vault (`VaultKeyProtector`), visual workflow DAG engine, 7-day cron routines, persistent shell sessions with macOS Seatbelt & loop guardrails, and MCP / messaging bridges (Telegram, Discord, Slack, WhatsApp).
- **SapBot Desktop for macOS (`@sapbot/desktop`)**:
  - Electron 45 + React 19 + Tailwind CSS v4 workspace app with Linear Obsidian Dark & Daylight Matte Light themes, custom theme loader, and 10×20 bot persona avatars.
  - "Hey Sap" / "Hai Sap" global Voice HUD (`Alt+Space`), embedded `WebContentsView` browser with Playwright recording & SSRF guards, Multi-Server Switcher, and outbound Reverse Mac Node client.
  - Signed standalone macOS packaging (`SapBot.app`, `.dmg`, and `.zip` for Apple Silicon `arm64`).
- **24/7 Headless & Virtual-Desktop VPS Server (`@sapbot/server`)**:
  - Node 22 LTS + Docker Compose + Caddy Auto-HTTPS deployment stack, optional `Xvfb` + `Openbox` virtual X11 desktop (`SAPBOT_DOCKER_TARGET=runner-desktop`), and `darwin ↔ linux` portable backups (`--export-backup` + `backup-pull.sh`).
- **Mobile Companion (`@sapbot/mobile`)**:
  - Expo SDK 58 iOS & Android companion with QR pairing (`sapbot://pair`), SecureStore keychain, App PIN lock, and Remote Desktop viewer with Trackpad Lock & live macOS cursor streaming.
  - EAS build profiles (`development`, `preview`, `production`) and App Store metadata configuration.
- **CLI & Tooling**:
  - Authenticated `sapbot-cli` automation binary and manual GitHub Actions verification workflow (`workflow_dispatch`).
