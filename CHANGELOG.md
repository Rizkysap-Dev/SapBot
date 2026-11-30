# Changelog

All notable changes to **SapBot** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.5] - 2026-11-30

### Fixed
- **Headless CLI/ACP OAuth Browser Capture Shim & VPS Persistence (`@sapbot/core`, `@sapbot/contracts`, `@sapbot/desktop`, `@sapbot/server`)**: Added a per-flow `xdg-open` / `$BROWSER` capture shim in `ProviderAuthFlowManager` for non-macOS hosts so Antigravity, Gemini CLI, Cursor, Cline, Devin, Mistral, Claude, Codex, Grok, and other OAuth CLIs never launch crashing container Chromium or abort with `-32800` / exit `0`, routed Gemini CLI through ACP `oauth-personal`, auto-opened remote VPS OAuth URLs on Desktop Mac once loopback relay binds (`browserOpenedOnHost`), and persisted provider accounts/configs under `SAPBOT_DATA_DIR` (`provider-accounts` and `.cli-home`).
- **URL-Only VPS QR Connection Flow (`@sapbot/contracts`, `@sapbot/core`, `@sapbot/desktop`, `@sapbot/mobile`)**: Added standalone server-URL-only QR codes (`connectUrl` / `connectQrDataUrl`) on VPS views (`PairPhoneModal` and `ProfileAndMobileTab`) without embedding passwords or access tokens, and updated SapBot Mobile (`parseMobileQrCodePayload`) to distinguish Mac `sapbot://pair` tokens from plain VPS URLs so scanning a VPS QR auto-fills the server URL, probes `/api/descriptor`, and directs the user to mandatory Owner Login while keeping manual URL entry intact.

## [0.2.4] - 2026-11-30

### Fixed
- **Docker Cross-Mount Runtime Installer (`EXDEV`) & CLI Title Polish (`@sapbot/core`, `@sapbot/contracts`)**: Fixed `EXDEV: cross-device link not permitted` when installing managed CLIs (`antigravity`, `grok`, `mistral`) across `/tmp` and `/data/sapbot` Docker volumes by staging under `runtimesRoot/.staging` and adding a cross-mount `moveAcrossMounts()` fallback (`rename` → `cp` + `rm`), and stripped redundant `CLI` suffixes when comparing `formatProviderDisplayTitle()` aliases (`Gemini CLI` no longer repeats `(Gemini)`).
- **Consistent Provider Permission Scope & Scoped ACP Approvals (`@sapbot/contracts`, `@sapbot/core`, `@sapbot/desktop`)**: Added `policyEnforcementScope` (`full` | `native-with-cli` | `delegated-cli`) to `getProviderCapabilities()`, surfaced honest CLI/ACP enforcement boundaries in `PermissionsSubPage`, and scoped ACP `session/request_permission` responses to explicit per-action approvals (`allow_once`) instead of blanket `allow_always`.
- **Side-Effect-Safe Failover & Exhausted Account Pool Fast-Fail (`@sapbot/core`)**: Paused automatic account rotation and backup-model failover in `TurnRunner` once non-read/external tool actions have executed in an attempt, and added `allAccountsLimited` + `nextResetAt` detection in `AccountPoolStore.pickAvailableAccount` so exhausted pools skip cleanly instead of retrying rate-limited providers.
- **Honest Model Verification & Cost Basis Labels (`@sapbot/core`, `@sapbot/desktop`)**: Distinguished `Catalog`, `Cache`, `Listed Live`, and `Verified` connection/model states in `ProviderModelPicker` and `ProviderDetailPanel`, kept `estimateModelCostUsd()` at `$0` for flat subscriptions, local models, and unknown pricing, and rendered explicit cost labels (`Plan quota`, `Local ($0)`, `~est. $...`, `Price unknown`).

## [0.2.3] - 2026-11-30

### Fixed
- **Visible Subscription & Terminal Auth Across All 23 Providers (`@sapbot/contracts`, `@sapbot/desktop`)**: Kept **Login Akun / Langganan** tabs and controls visible for all 13 subscription CLI providers (including Antigravity, ChatGPT/Codex, Claude, Grok, Gemini, Cursor, Cline, Kimi, Devin, Copilot, Mistral, Muse, and Hermes) plus Terminal login for Pi even before the host CLI binary is installed, moving inline **Install CLI** actions into the login view instead of hiding subscription auth behind API Key forms.
- **Synced Auth Tab & Complete Provider Discovery (`@sapbot/desktop`)**: Fixed `ProviderDetailPanel` auth tab synchronization when CLI readiness changes, exposed CLI aliases via `formatProviderDisplayTitle()` (`ChatGPT (Codex)`, `Claude (Claude Code)`, `Mistral (Mistral Vibe)`), enriched left-rail search across `cliName` and `subscriptionLabel`, and removed the 10-provider cap in `FirstRunFlow`.

## [0.2.2] - 2026-11-30

### Added
- **Managed CLI Runtime Installer (`@sapbot/core`)**: Added SHA-256 verified managed runtime downloads (`managed-runtime-installer.ts`) for Antigravity, Grok, and Mistral Vibe across `darwin-arm64`, `darwin-x64`, `linux-x64`, and `linux-arm64`.
- **Desktop OAuth Loopback Relay & Capability Matrix (`@sapbot/contracts`, `@sapbot/core`, `@sapbot/desktop`)**: Added `getProviderCapabilities()` capability metadata (`PROVIDER_CATALOG`) and Desktop OAuth loopback relay (`oauth-loopback-relay.ts`) to bridge local browser OAuth callbacks seamlessly when configuring Remote VPS providers, alongside ACP `authenticate` primary flows and standard Codex browser OAuth defaults.
- **Redesigned Provider Settings & `+ Add Provider` Wizard (`@sapbot/desktop`)**: Rebuilt *Settings → Providers* into a Master-Detail workspace across three focused tabs (`Penyedia & Akun`, `Kustom & Lokal`, `Lanjutan & Diagnostik`) with capability-driven auth views (`ProviderDetailPanel.tsx`), diagnostics (`ProviderAdvancedTab.tsx`), extracted `McpServersSection.tsx`, and a 2-step preset wizard (`AddProviderPresetModal.tsx`) for Ollama, LM Studio, OpenRouter, Groq, Together AI, Custom OpenAI API, and Custom ACP CLI.

### Changed
- **Provider CLI & Account Discovery Reliability (`@sapbot/core`, `@sapbot/desktop`)**: Added `WSL_DISTRO_NAME` handling and zero-hang probes for CLI auth status checks, updated multi-account OAuth status guidance, and added a subtle device-code fallback option when OAuth is needed on headless hosts.

## [0.2.1] - 2026-11-28

### Fixed
- **VPS Onboarding Flow & Zero-Loop Guarantee (`@sapbot/desktop`, `@sapbot/core`)**: Fixed double-onboarding when switching from Local Mac to a fresh VPS by persisting local completion silently before activating the VPS host, then continuing seamlessly into VPS AI provider configuration, live connectivity checks, and first-bot creation (or Setup Bundle import).
- **Clean 0-Bot Default Startup (`@sapbot/server`, `@sapbot/desktop`)**: Stopped auto-seeding `"SapBot Assistant"` by default on fresh desktop/server startup (now opt-in via `SAPBOT_SEED_DEFAULT_AGENT=1` or `seedDefaultAgent: true`), starting users cleanly at 0 bots with workspace actions to create or import bots.
- **Live AI Provider Connection Check (`@sapbot/contracts`, `@sapbot/core`, `@sapbot/desktop`)**: Added `orchestrator.testProviderConnection` and `POST /api/providers/:id/test` alongside **Test Connection / Uji Koneksi AI** controls in both onboarding (`FirstRunFlow`) and *Settings → Providers* (`ProvidersSection`).
- **Tailscale / Remote WebSocket Heartbeat Tolerance (`@sapbot/desktop`)**: Widened WebSocket pong watchdog timeouts from `12_000 ms` to `25_000 ms` in `remote-manager.ts` to prevent premature reconnects over higher-latency VPS links.
- **Desktop Cursor & Password Visibility (`@sapbot/desktop`)**: Restored standard `pointer` / `not-allowed` cursors overridden by Tailwind v4 Preflight and `no-drag` hitboxes inside `.app-drag-region`, and replaced all `type="password"` inputs with accessible `<PasswordInput />` (`Eye` / `EyeOff` reveal toggles).

## [0.2.0] - 2026-11-28

### Added
- **Setup Bundle Import Wizard, Conflict Resolution & Atomic Rollback (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/contracts`)**: Added component-selective Setup Bundle preview (`previewInstanceBundle` / `previewInstanceZip`), explicit conflict resolution (`skip | overwrite | rename`), default staged-inactive safety for imported MCP servers and routines across both UI and REST API imports, and atomic import-batch rollback (`rollbackBundleImportBatch`) that preserves post-import Owner edits.
- **Granular Per-Agent Runtime Policy, Readiness & Capability Catalog (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/contracts`)**: Added `AgentRuntimePolicySchema` (`allowedHosts`, tool allow/denylists, `allowedActionCategories`, `approvalRequiredActionCategories`, `approvalRequiredTools`, path scoping on `full-access`), per-agent readiness diagnostics, and the Governed Capability Catalog (`MarketplaceCatalogView`).
- **Knowledge Layers & Obsidian Sync Governance + Staged Routine Impact Preview (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/mobile`, `@sapbot/contracts`)**: Added `KnowledgeSyncConfigSchema` (`agent_memory`, `knowledge_base`, `operational_data`, `secrets` separation, deterministic SHA-256 Markdown conflict detection with nested-folder and stale-conflict guards) and mandatory routine impact previews (`previewRoutineImpact`) prior to enabling routines across Desktop and Mobile.
- **Encrypted Portable Backups & Hardened Mobile PIN (`@sapbot/core`, `@sapbot/server`, `@sapbot/desktop`, `@sapbot/mobile`)**: Added passphrase-derived `AES-256-GCM` + `scrypt` encryption (`sapbot-encrypted-backup-v1` and `sapbot-encrypted-vault-key-v1`) with minimum passphrase validation, integrity verification prior to atomic restore, `--passphrase` / `X-SapBot-Backup-Passphrase` support, automatic ephemeral transfer keys for 1-Click remote backup pull, and RFC 8018 `PBKDF2-HMAC-SHA256` (20,000 iterations) mobile PIN hashing with seamless `v1`/`v2` migration.
- **Origin-Scoped Memory, Owner Mandate Lock & Audit Tombstones (`@sapbot/core`, `@sapbot/contracts`)**: Added SQLite Migration `v20` (`memory_origin_scope_and_sharing`), explicit owner memory share/revoke/access-preview APIs, separation of Admin-PIN-gated `mandatePolicy` / `systemPromptLocked` from operational agent edits, and automatic tombstone entries on `AuditStore.clear()`.
- **Safe Workflow Recovery, Concurrency Locking & DAG Validation (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/mobile`)**: Replaced silent failure on interrupted `workflow_runs` and `routines` with `"interrupted"` status preservation, overlap/concurrency claim locks for routines, cycle/reachability/step validation on workflow save, side-effect classification (`none | confirmed | uncertain`), `deliveryKey` outbound deduplication, explicit-confirmation resume (`POST /api/workflow-runs/:id/resume`), and Desktop DAG resume controls.
- **Pairing Diagnostics, Transport Guards & Session Revocation (`@sapbot/desktop`, `@sapbot/mobile`, `@sapbot/core`)**: Hardened remote endpoint transport validation across profiles, backup pulls, media fetches, remote desktop streams, and Mac Node sockets, and unified pairing diagnostics and device revocation UX.
- **Channel Member Boundary & Guest Summons (`@sapbot/core`, `@sapbot/desktop`)**: Restricted default channel history to channel members, scoped one-time explicit owner guest summons without native CLI/MCP tool privileges, and blocked unauthorized member expansion in `create_channel` / `update_channel`.
- **SQLite `v19` Audit Logs & Isolated Agent SQL Queries (`@sapbot/core`)**: Migrated `audit_logs` into SQLite schema `v19` (`AuditStore`, `backfillAuditLogsFromServerSettings`), added read-only subprocess timeout isolation in `AgentDataDatabase`, and hardened startup recovery (`recoverInterruptedState`).
- **CLI Streaming & Control Subcommands (`bin/sapbot-cli.mjs`)**: Added WebSocket `--stream` support on `agents send`, global `--admin-pin` / `SAPBOT_ADMIN_PIN` support with masked TTY prompting, and `agents abort`, `agents queue`, and `interactions list|approve|deny` subcommands.
- **Remote VPS Browser Parity & Admin PIN Unlock (`@sapbot/contracts`, `@sapbot/core`, `@sapbot/server`, `@sapbot/desktop`)**: Added `PlaywrightBrowserManager` takeover locks, action recording (`browser-recorder-helper.ts`), live frame streaming, and viewer input forwarding (`RemoteBrowserViewport`); added voice status endpoints, Apple App Mac Node relay, and global `AdminPinUnlockModal` prompts for remote profiles.
- **Mobile i18n, Routines/Workflows CRUD & Streaming Markdown (`@sapbot/mobile`, `@sapbot/core`, `@sapbot/contracts`)**: Added `en`/`id` localization (`apps/mobile/src/i18n.ts`), upgraded `MobileMarkdown` (`markdownParser.ts`) with streaming/code/table/workspace-link rendering, added Routines & Workflows CRUD (`RoutineEditorModal`, `WorkflowEditorModal`, `PATCH /api/routines/:id`), unified `sessionAdminPin`, and synced `PersonalSettings` across hosts.
- **Governance, Supply-Chain Pinning & Release Checklist**: Added `CONTRIBUTING.md`, `SECURITY.md` secret/ignore hygiene, `docs/release-checklist.md`, pinned SHA references in `.github/workflows/ci.yml` (`persist-credentials: false`), and pinned base image digests in `apps/server/Dockerfile` and `apps/server/docker-compose.yml`.

### Changed
- **Release Version Alignment & Health Endpoint (`@sapbot/core`, `@sapbot/server`, `@sapbot/desktop`, `@sapbot/mobile`)**: Synchronized package, desktop, server, and mobile client versions to `0.2.0`, and updated `/health` in `auth-routes.ts` to report the live runtime `descriptor.version` instead of a static placeholder.
- **Monorepo Modularization (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/mobile`)**:
  - Split `SapBotDatabase` into domain stores (`AccountPoolStore`, `AuditStore`, `AuthStore`, `AutomationStore`, `MessagingStore`, `VaultStore`) and `row-mappers.ts`.
  - Split `SapBotOrchestrator` into `TurnRunner`, `CompactionAndReviewService`, `ChannelDispatchService`, `RoutineWorkflowService`, and `BridgeIngressService`.
  - Split `HostBridgeServer` into `BridgeAuthMiddleware`, `BridgeWsHub`, `http-helpers.ts`, and domain route modules under `packages/core/src/server/routes/`.
  - Modularized Desktop renderer views (`components/chat/*`, `components/inspector/*`, `components/settings/*`, `hooks/*`) and Mobile screens (`components/{agents,chat,remote-desktop,settings}/*`, `hooks/*`, `styles/*`, `utils/*`).
- **`hostPersonality` Guard & Transport Documentation (`@sapbot/contracts`, `@sapbot/core`, `@sapbot/desktop`, `@sapbot/server`)**: Added Admin PIN gate when changing `hostPersonality`, enforced consistent `16,000`-character bounds, updated default text to remain vendor-neutral, and documented local HTTP vs public HTTPS boundaries.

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
