# Changelog

All notable changes to **SapBot** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
