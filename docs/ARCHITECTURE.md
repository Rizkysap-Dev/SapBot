# SapBot Architecture & Extension Guide

## Architectural Principles

1. **Strict Package Boundaries** (`biome.json` enforces `noRestrictedImports`):
   - `@sapbot/contracts` imports zero Node.js (`node:*`), Electron, React, or `@sapbot/core` APIs so core, desktop main, desktop renderer, server, and mobile share identical TypeScript types and Zod validators.
   - `@sapbot/mobile` mirrors that boundary (`noRestrictedImports` blocking `electron`, `@sapbot/core`, and `node:*` outside test suites).
   - `@sapbot/core` contains all persistence, workspace isolation, provider execution, queueing, tool execution, and LAN/Tailscale HTTP+WebSocket hosting.
   - `@sapbot/desktop` separates the privileged main process (`apps/desktop/src/main`) from a sandboxed renderer (`apps/desktop/src/renderer`, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`) bridged strictly through typed preload IPC (`apps/desktop/src/preload/index.ts`).
2. **Zero-Native-Addon SQLite (`node:sqlite`)**:
   - Uses built-in `DatabaseSync` in WAL mode (`PRAGMA foreign_keys = ON`, incremental schema migrations via `schema_migrations` in `packages/core/src/storage/migrations.ts`), eliminating native C++ rebuild pain across Bun, Electron, Node 22, and OS updates.
3. **Resilient Per-Agent FIFO Queue**:
   - Rapid prompts from Desktop, Mobile, CLI, or messaging bridges append immediately to `message_queue` and execute sequentially per agent while preserving independent parallelism across different agents.
   - On startup, `recoverInterruptedState()` marks any orphaned `streaming`/`running` rows cleanly back to `aborted`/`idle`.

## Monorepo & Module Architecture

### `@sapbot/contracts` (`packages/contracts/src/`)

- `models.ts`: Platform-neutral Zod schemas and domain types for agents, threads, messages, queue items, routines, workflows, channels, memory, vault items, audit logs, browser controls/frames/recorder, remote desktop targets, and settings.
- `providers.ts`: Built-in descriptors for 23 AI providers (`getProviderDescriptor`) and model sync metadata.
- `protocol.ts`: WebSocket server event union (`WsServerEvent`) and `#token=` pairing URI helpers (`buildPairingUrl`).
- `ipc.ts`: Shared `IPC_CHANNELS` definitions between Electron main and preload.

### `@sapbot/core` (`packages/core/src/`)

- **Storage (`storage/`)**: `SapBotDatabase` (`database.ts`) acts as the persistence facade over `migrations.ts` (`v1`–`v39`), `row-mappers.ts`, and domain stores: `AccountPoolStore` (`account-pool-store.ts`), `ArtifactStore` (`artifact-store.ts`), `AuditStore` (`audit-store.ts`), `AuthStore` (`auth-store.ts`), `AutomationStore` (`automation-store.ts`), `HeartbeatStore` (`heartbeat-store.ts`), `KnowledgeRagStore` (`knowledge-rag-store.ts`), `MessagingStore` (`messaging-store.ts`), `NotificationStore` (`notification-store.ts`), `ProjectIssueStore` (`project-issue-store.ts`), `SwarmAndByoaStore` (`swarm-store.ts`), and `VaultStore` (`vault-store.ts`).
- **Runtime (`runtime/`)**: `SapBotOrchestrator` (`orchestrator.ts`) coordinates modular execution services: `TurnRunner` (`turn-runner.ts`), `CompactionAndReviewService` (`compaction-and-review.ts`), `ChannelDispatchService` (`channel-dispatch.ts`), `RoutineWorkflowService` (`routine-workflow-service.ts`), `BridgeIngressService` (`bridge-ingress-service.ts`), and cron evaluation (`cron.ts`).
- **Server (`server/`)**: `HostBridgeServer` (`host-bridge-server.ts`) serves the authenticated HTTP + WebSocket bridge via `BridgeAuthMiddleware` (`auth-middleware.ts`), `BridgeWsHub` (`ws-hub.ts`), `http-helpers.ts`, and domain route handlers under `routes/` (`agents-threads-routes.ts`, `auth-routes.ts`, `channels-workflows-routes.ts`, `connectors-macnode-routes.ts`, `providers-vault-routes.ts`, `remote-desktop-routes.ts`, `route-context.ts`).
- **Tools & Guardrails (`tools/`)**: `SapBotToolEngine` (`builtin-tools.ts`, split across `builtin-fs-tools.ts`, `builtin-collab-tools.ts`, `builtin-interactive-web-tools.ts`, `builtin-library-tools.ts`, `builtin-mac-node-tools.ts`, `builtin-types.ts`), isolated `AgentDataDatabase` (`agent-data-db.ts`) read-only/timeout-guarded SQL runner, `shell-guardrails.ts` (macOS Seatbelt `/usr/bin/sandbox-exec`, optional Docker container sandbox detection, persistent shell loop detection), `tool-security.ts`, `network-security.ts`, `InteractionManager` (`interaction-manager.ts`), `browser-recorder-helper.ts`, and `McpBridgeServer` (`mcp-bridge-server.ts`).
- **Providers (`providers/`)**: `ProviderRegistry` (`registry.ts`), `ProviderDriver` (`driver.ts`), `OpenAiCompatibleDriver`, `AcpDriver`, `ClaudeCliDriver`, `CodexCliDriver`, `OpenCodeCliDriver`, `anthropic-driver.ts`, live model sync (`model-sync.ts`), usage/quota tracking (`usage-limits.ts`), CLI account discovery (`account-discovery.ts`), interactive auth (`provider-auth-flow.ts`), and loop protection (`loop-guard.ts`).
- **Bridges, MCP & Workspaces**: `MessagingBridgeManager` (`bridges/messaging-bridge-manager.ts`), `WhatsAppBaileysSession` (`bridges/whatsapp-baileys-session.ts`), and `chunking.ts` for Telegram, Discord, Slack, and WhatsApp; `McpManager` (`mcp/mcp-manager.ts`) for Stdio/HTTP MCP servers; `WorkspaceManager` (`workspace/workspace-manager.ts`) for isolated `~/SapBot/Agents/<agent>` directories and `SKILL.md` skills.
- **Services (`services/`)**: `MacNodeHub` & `MacNodeLocalWorker` (`mac-node-hub.ts`), `RemoteDesktopService` (`remote-desktop.ts`), `ComputerUseController` (`computer-use.ts`), `VoiceService` (`voice-service.ts`), `ConnectorsManager` (`connectors-manager.ts`), `HostedSitesManager` (`hosted-sites.ts`), `instance-transfer.ts`, `workflow-runner.ts`, `ThemeManager` (`theme-manager.ts`), `updater-service.ts`, `cli-importer.ts`, and `mac-automation.ts`.

### `@sapbot/desktop` (`apps/desktop/`)

- **Main & Preload (`src/main/`, `src/preload/`)**: Electron 45 main process (`index.ts`, `ipc.ts`, `remote-manager.ts`, `embedded-browser.ts`, `desktop-hud.ts`, `security-helpers.ts`) and preload (`src/preload/index.ts`) exposing `window.sapbot` via `hybridApi`, allowing the renderer to switch seamlessly between local IPC and remote HTTP/WebSocket bridge profiles (`DesktopRemoteManager`).
- **Dev / Release Isolation (`src/main/app-paths.ts`)**: `resolveDesktopPaths()` isolates Dev builds (`SapBot (Dev)`, `SapBot-Dev` userData, `~/SapBot-Dev`, bridge port `4821`) from packaged Release builds (`SapBot`, `~/SapBot`, bridge port `4820`).
- **Modular Renderer (`src/renderer/src/`)**: React 19 + Tailwind CSS v4 UI organized into `App.tsx`, `hooks/` (`useWorkspaceStream.ts`, `useRemoteHostConnection.ts`), `components/chat/` (`ChatWorkspaceView.tsx`, `MessageCard.tsx`), `components/inspector/` (activity, agent settings, files, memory, 3D voice, `RemoteBrowserViewport.tsx`, and sub-pages), `components/settings/` (`SettingsPrimitives.tsx`, `settings-nav.ts`, `personal/*`, `server/*`), plus `AdminPinUnlockModal.tsx`, `RemoteDesktopViewer.tsx`, and `ServerSwitcherModal.tsx`.

### `@sapbot/server` (`apps/server/`)

- **Headless & Virtual-Desktop Runtime (`src/index.ts`, `src/bootstrap.ts`)**: Node 22 LTS standalone bridge server supporting `--print-pairing`, `--export-backup`, and `--import-backup` CLI modes.
- **Playwright Browser Automation (`src/playwright-browser.ts`)**: `PlaywrightBrowserManager` drives sandboxed Chromium tabs with takeover locks, action recording, live frame streaming, viewer input forwarding, proxy validation, and SSRF protection.
- **Container & TLS Stack (`Dockerfile`, `docker-compose.yml`, `Caddyfile`)**: Multi-stage Docker build supporting headless `runner` and Xvfb + Openbox virtual X11 desktop `runner-desktop` (`SAPBOT_DOCKER_TARGET`) fronted by Caddy Auto-HTTPS.

### `@sapbot/mobile` (`apps/mobile/`)

- **Expo SDK 58 + Expo Router (`app/`)**: Screen routes across `app/_layout.tsx`, `app/index.tsx`, `app/agents.tsx`, `app/remote-desktop.tsx`, `app/settings.tsx`, and `app/chat/[agentId].tsx`.
- **Shared Context, i18n & Components (`src/`)**: `HostContext` (`src/context/HostContext.tsx`) with unified `sessionAdminPin` and `PersonalSettings` sync, bilingual `en`/`id` i18n (`src/i18n.ts`), `MobileMarkdown` (`src/components/MobileMarkdown.tsx` + `src/utils/markdownParser.ts`) with streaming and workspace file link support, full Routines & Workflows CRUD (`src/components/agents/`), modular chat/settings/remote-desktop components and hooks (`src/components/{chat,settings,remote-desktop}`, `src/hooks/`), and Remote Desktop target switching between Mac and VPS displays (`RemoteDesktopTargetDescriptor`).

### CLI (`bin/sapbot-cli.mjs`)

- Authenticated Node bridge client discovering local `runtime-bridge.json` / `SAPBOT_BRIDGE_URL` / `SAPBOT_BRIDGE_PORT` and `bridge_auth_token`, supporting `--admin-pin` / `SAPBOT_ADMIN_PIN` (with masked TTY prompt fallback), WebSocket `--stream` on `agents send`, `agents abort`, `agents queue`, `interactions {list,approve,deny}`, `threads messages`, `channels`, `workflows`, `routines`, `sites`, and `estop [status|on [reason]|off]`.

## Adding New Features & Current Status

- **Add a new AI Provider**:
  1. Add the provider ID and descriptor to `packages/contracts/src/providers.ts`.
  2. Route it inside `packages/core/src/providers/registry.ts` (reuse `OpenAiCompatibleDriver`, `AcpDriver`, or add a dedicated `ProviderDriver`).
- **Add Built-in Agent Tools / MCP Support**:
  - Extend `TurnEvent` in `packages/core/src/providers/driver.ts`, register tools in `packages/core/src/tools/builtin-tools.ts` (`SapBotToolEngine`), or connect Stdio/HTTP MCP servers via `McpManager` (`packages/core/src/mcp/mcp-manager.ts`) and `McpBridgeServer`.
- **Add Bridge Routes & Client Methods**:
  - Define Zod schemas in `packages/contracts/src/models.ts` and `protocol.ts`, expose endpoints under `packages/core/src/server/routes/`, and wire them in `apps/desktop/src/preload/index.ts`, `apps/mobile/src/client.ts`, and `bin/sapbot-cli.mjs`.
- **Current Packaging, Voice & CI Status**:
  - **Packaging**: Signed macOS `arm64` (`.app`, `.dmg`, `.zip`) and Windows `x64` (NSIS `.exe`, `.zip`) packaging are configured in `apps/desktop/electron-builder.yml` (`bun run desktop:dist`, `bun run desktop:dist:win`), plus `build-platforms.yml` for Windows, macOS, Android `.apk`, and self-contained Linux server tarball (`sapbot-server-linux.tar.gz`) builds. Mobile supports local-first Xcode iOS (`bun run mobile:ios:release`) and Android Gradle release builds (`bun run mobile:android:release`) alongside `apps/mobile/eas.json` profiles.
  - **Voice & Notifications**: Local `whisper.cpp` transcription, bilingual TTS/spoken summaries, and Voice HUD overlays are implemented via `VoiceService` (`packages/core/src/services/voice-service.ts`), `DesktopHudManager`, and `MobileVoiceHudModal`. Notifications stay local/in-app without third-party push relay servers.
  - **CI**: `.github/workflows/ci.yml` runs `bun run lint`, `bun run typecheck`, `bun test`, desktop/server builds, full-history `bun run audit:secrets` (`fetch-depth: 0`), and `bun run audit:deps` on `main` pushes, pull requests, and `workflow_dispatch` with `~/.bun/install/cache` caching.
