# Changelog

All notable changes to **SapBot** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added & Improved
- **Workflow Recovery Timeline & Selective Retry (`#292`)**:
  - Desktop and Mobile now show each workflow run as a step timeline with completed, failed, interrupted, and waiting-approval states.
  - Steps with side effects are tagged as pending, uncertain, or confirmed.
  - Owners can retry a selected failed step without re-running successful steps. Uncertain side effects still require explicit confirmation.
- **Tool Readiness Status (`#293`)**:
  - Readiness diagnostics now list each host capability, builtin tool, MCP server, and skill with `ready`, `needs_config`, `unverified`, or `blocked`, including MCP `lastUsedAt` tracking and cached skill usage manifest reads.
  - Each row shows last used time when known, impact, and cost (`free`, `paid`, or `unknown`) without calling paid APIs.
  - Desktop and Mobile add a **Ready to use now** filter.
- **Skill Review Overlap Preview (`#294`)**:
  - SapBot compares installed skills by name, description, tags, and `SKILL.md` instructions without a paid model.
  - Overlapping pairs show a keep/archive preview and a short diff.
  - Archive happens only after owner confirmation. Pinned skills and skills used by enabled routines are not archived.
- **Global Timezone, Search & Readiness Enhancements (`#272`–`#279`)**:
  - Added global IANA timezone pickers with host-detected defaults, safe read-only Obsidian vault file previews, `history_read` continuation and `tool_search` pagination, strict web search fallback defaults for explicit providers, owner-gated routine mutation tools, and enriched capability readiness diagnostics.

### Fixed
- **Agent Core, Tool Loops, Swarm & Sandbox Resilience**:
  - Mid-turn budget circuit breakers now preserve and surface their explicit budget error message instead of finalizing as an empty `"interrupted"` turn.
  - `delegateToAgent` now fails closed when isolated Git worktree creation fails (never falling back to the main workspace) and cleans up unref'd timers and abort listeners inside `try`/`finally`.
  - Parallel tool waves in OpenAI and Anthropic drivers isolate per-tool failures (`try`/`catch` + `Promise.allSettled`), and SSE `reader.read()` loops catch and surface mid-stream read or idle errors cleanly.
  - `SwarmService.retryFailedWorkers` now enforces the ESTOP guard, and Coordinator synthesis runs with an explicit timeout before falling back to the worker digest.
  - Propagated `AbortSignal` into QuickJS sandboxes (`execute_code` and `browser_action: run_script`).
  - Empty provider responses (no text, tool calls, blocks, or attachments) are now treated as retryable errors so automatic backup-model failover can run.
- **Knowledge RAG, Hybrid Memory & Search Scaling**:
  - Empty or unreadable PDF/text files now clear stale indexed chunks and record their hash so incremental reindex runs do not loop endlessly.
  - Internal `Data`/`Agents`/`Skills` directory skips apply only to `shared` roots so user Obsidian vault folders with those names are indexed normally.
  - Reused `freshnessCache` in `searchKnowledgeBaseWithDiagnostics`, batched Hybrid Memory embedding backfills inside a single SQLite transaction, added `knowledge_chunks_fts` to `VaultStore.writePortableSnapshot` FTS rebuilds, queued concurrent `force: true` knowledge reindex requests, enforced `redirect: "manual"` on local SearXNG fetches, and validated `openaiBaseUrl`/`ollamaBaseUrl` with `assertSafeProviderEndpointUrl`.
- **Global Open-Source Defaults & Hygiene**:
  - Defaulted `PersonalSettingsSchema.language` to `"en"`, ordered `"hey sap"` first in default `voiceWakePhrases`, made Voice Assistant and Gemini `"auto"` STT prompts globally language-neutral, localized mobile bot shape labels, neutralized personal test fixtures, and cleaned internal tracking comments across production modules.
- Hosted Web Console now stages attachments from the host `path`/`name` fields, reconnects WebSocket after heartbeat or sequence gaps (without duplicating initial load via `wsHasConnectedOnce`), clears active streaming bubbles on `turn.error`, and keeps ESTOP visible on mobile viewports.
- Desktop Local/Remote switches ignore stale reloads, Remote bundle export/import unlocks the Admin PIN session before retrying, and Light Mode contrast is restored on ESTOP, error, and attachment surfaces.
- Mobile OAuth polling survives transient failures, Private LAN HTTP 403 no longer revokes the session, and Skill Review archive requires the session Admin PIN.
- **Knowledge Freshness, Connector Auth, Schema Validation & Kanban Sync (`#280`–`#291`)**:
  - Added read-only local scan fallback and moved-file detection for stale knowledge indexes, honest web search provider health and anti-bot challenge diagnostics, explicit connector auth failure classification with inline reconnect (without silent `gh` CLI fallback), strict HTTP 200 payload validation across Web Console/Desktop/Mobile, stable Kanban pagination with accurate stats, document extraction integrity for XLSX/PPTX/PDF/UTF-16, high-precision memory superseding, workflow condition and Daily Brief timezone hardening, React StrictMode settings save stability, and `sapbot-media` CORS headers.
- WhatsApp sessions now serialize credential writes, time out version lookup, and handle logout, conflict, and restart disconnects without corrupting pairing state.
- Telegram polling no longer rewinds completed offsets, reports handler failures through outbound retry, and stops retrying rejected bot tokens.
- Discord resume state is cleared on invalid sessions, and Discord plus Slack reconnect automatically after token rotation.
- Slack interactive prompts now honor `ok: false` responses, and Socket Mode is marked active only after the socket opens.
- Docker VPS images now persist CLI home files, SSH/GnuPG material, and Playwright browsers on the data volume, and the entrypoint fails fast when the data directory is not writable.
- Vault startup refuses to replace a corrupt or missing master key when encrypted vault data already exists. Docker restore stops the container, repairs staging ownership, then imports offline.
- Server timers, shutdown, SQLite WAL checkpoints, and transient-row pruning now fail closed and keep running databases from stalling after long uptime.
- Watchdog recovery aborts stalled workflow controllers, and routine plus Daily Brief schedules follow a changed server timezone.
- GitHub browser login through `gh` now keeps the CLI session instead of freezing an 8-hour token as a static PAT. Disconnect marks SapBot as opted out without logging out a developer's personal `gh` CLI session.
- GitHub device-flow tokens store refresh metadata, honor `slow_down` polling, and CLI list failures now surface classified errors instead of empty results.
- Google Workspace, LinkedIn, and MCP OAuth refresh now survive disconnect races, persist terminal auth failures, and clear stale account identity on reconnect. Local Desktop OAuth keeps the registered loopback redirect ports, and MCP OAuth no longer requests unadvertised or oversized scope lists.
- Provider API keys are stored on a separate account row from subscription logins, and auth failures rotate the account pool.
- 1Password, Bitwarden, and Proton Pass list failures now surface CLI lock errors instead of empty results. Composio parameter errors are no longer reported as provider outages.

### Security
- Passkey registration without an Admin PIN now requires a master host session or a rate-limited owner password. Critical Passkey unlock requires user verification, a matching device challenge, and configured Admin PIN.
- Desktop and Hosted Web Console no longer keep sending a cached Admin PIN on every request after unlock. Locking the admin session clears the in-memory PIN.
- Client IP detection walks private proxy hops so public visitors are not collapsed onto loopback. Cloudflare `CF-Connecting-IP` is honored only when `SAPBOT_CLOUDFLARED=1` or `SAPBOT_TRUST_CLOUDFLARE_PROXY=1`, and a private or loopback Cloudflare header cannot override a public `X-Forwarded-For` address.
- MCP vault references are resolved before authentication, unofficial GitHub-named servers no longer receive the GitHub token automatically, and cross-origin MCP redirects strip authorization headers.
- File listing, search, recorded browser skills, vault lookups, secret redaction, Gemini embedding requests, login hashing, and portable snapshots received additional fail-closed protections.

## [0.12.0] - 2026-12-29

### Added & Improved
- **Unified 2-Secret Security Model & Compact Security UI (`#265`)**:
  - Simplified SapBot authentication and protection across **Core, Desktop, Mobile, and Hosted Web Console** into two clearly bounded secrets: (1) **Owner Account Password** (device sign-in, `POST /api/auth/change-password`, and forgotten PIN reset via `POST /api/admin/pin` with strict rate-limit lockouts and audit logs) and (2) a single **6-Digit Numeric Security PIN (`/^\d{6}$/`) + single Biometric / Passkey toggle** (100% backward-compatible with legacy 4–32 character PINs during verification and rotation, with automatic Mobile App Screen Lock sync via `syncAppLockPinIfEnabled`).
  - Redesigned Security Settings on Mobile, Desktop, and the Hosted Web Console into **1 Compact Security Status Card** paired with a collapsible **Advanced Security** accordion while keeping strict CSP and Mode Turbo intact.
- **Mobile Settings iOS-Style 6-Category Redesign & Search (`#263`)**:
  - Reorganized Mobile Settings from 12 stacked vertical sections into 6 focused categories (**Host & Devices**, **Security & PIN**, **Appearance & Voice**, **AI Providers & Vault**, **Connectors, MCP & Bridges**, and **Meetings & Audit Log**) with live status summaries, bilingual EN/ID local search, clean Back navigation, and full host-switch / app-lock state resets.
- **Mobile Remote Desktop Single-Canvas, Live Keyboard & Natural Gestures Overhaul (`#267`)**:
  - Replaced the competing scroll view, lock toggle, separate fullscreen modal, and 6 manual pointer modes with a unified single-canvas live screen featuring an auto-hideable `VPS | Mac` header and 5 core actions (`Keyboard`, `Touch/Trackpad`, `Apps`, `Ask Sap`, `More`).
  - Added real-time **Live Keyboard** input (native typing, repeated Backspace sentinel, Enter/Return, one-shot sticky `Cmd`/`Ctrl`, arrow keys, and 1-tap Paste) with ordered `RemoteInputQueue` delivery, natural multi-touch gestures (tap, double-tap, long-press / 2-finger right-click, tap-hold drag, 2-finger scroll in both Touch and Trackpad modes, pinch zoom, 3-finger reset), inline **Ask Sap** target-scoped prompts, and unified 2-secret biometric/PIN unlock.
- **Semantic Contrast Tokens & Automated WCAG 2.1 AA Audits (`#262`)**:
  - Added semantic contrast tokens across Mobile (`themePalette.ts`: `onAccent`, `accentSurface`, `emeraldSolid`/`onEmerald`, `dangerSolid`/`onDanger`, `amberSolid`/`onAmber`, `skySolid`/`onSky`), Desktop (`--sapbot-on-accent`, Light Mode remappings), and Hosted Web Console (`--k3-on-warn`, `--k3-on-accent`, `--k3-accent-soft`), backed by automated WCAG 2.1 (`>= 4.5:1`) contrast & static regression tests.

### Fixed & Hardened
- **Voice HUD Remote Sync Loop & CLI Version Probe Cache (`#264`)**:
  - Eliminated a P0 infinite HTTP feedback loop when Desktop Voice Standby synced remote `GET /api/settings/personal` payloads, deduplicated `DesktopHudManager.syncWithSettings` IPC broadcasts, and added 60s/10s TTL caching + in-flight coalescing to `readCommandVersion()` and `ProviderRegistry.listAvailability()`.
- **Desktop Steps Drawer Manual Collapse Override (`#266`)**:
  - Prioritized manual per-message steps toggles (`userOverrode`) over `defaultExpandSteps` in `reduceStepsAutoExpand` so clicking `• N steps` cleanly collapses the drawer even when *"Show agent steps"* is enabled.
- **3-Wave Production Stability, Anti-Freeze & VPS Resource Hardening (`#268`, `#269`, `#270`)**:
  - **Client & Web Console Loops (`#268`):** Memoized `WindowPagesView` notifications across 6 Desktop panels, prevented Web Console WebSocket 4-second churn loops with monotonic sequence guards and jittered exponential backoff (stopping on close code `4001`), applied stream events directly to Desktop's status pill, deduplicated remote connection broadcasts and local settings sync writes, removed `channel.agent.delta` failed-load storms, and hardened Mobile WS/Remote Desktop reconnects and route failover cooldowns.
  - **Core Server Anti-Freeze & VPS Guards (`#269`):** Cached & coalesced Connectors CLI probes, coalesced `?refresh=1` with bounded provider/account worker pools, converted Knowledge RAG (`pdftotext`/`inflate`/walk) and Git subagent worktrees to async with single-flight serialization, served `GET /health` from memory (0 SQLite queries) with lightweight `curl` Docker healthchecks, switched Chromium to on-demand launch (`SAPBOT_BROWSER_PREWARM=0` default) with LRU tab/context caps (`8`/`2`) and idle reaping, added configurable Docker memory/PID limits (`2g` / `3g` / `512`), centralized `SIGTERM`→`SIGKILL` subprocess teardown + `stderr` draining, moved Admin PIN verification to async `scrypt` and archive/backup/bundle processing to a dedicated worker thread (`transfer-worker.mjs`), and added `cloudflared`/Caddy external-TLS diagnostics in `vps-doctor.sh`.
  - **Long-Running Hygiene (`#270`):** Added Desktop automation refresh cooldowns, per-tab channel inspector loading, chained provider polling, `document.hidden` browser frame pauses, direct Voice HUD agent updates, Mobile initial handshake deduplication, 60s negative caching for missing Docker binaries, 45s workspace disk metric caching, bounded in-memory caches, `/ws/voice-realtime` socket caps (`4`) & backpressure (`1 MiB`) + turn cancellation, and 1 MiB capped daemon log draining in `sapbot-entrypoint.sh`.

### Upgrade
- No SQLite schema migration is required from `v0.11.0` (schema remains **`v45`**).
- Existing 4–32 character Admin PINs continue verifying seamlessly until rotated to a standard **6-digit numeric Security PIN**; backup `.zip` passphrases remain separate.
- VPS deployments using `docker-compose.yml` now default to `SAPBOT_BROWSER_PREWARM=0`, `SAPBOT_MEM_LIMIT=2g`, `SAPBOT_MEMSWAP_LIMIT=3g`, and `SAPBOT_PIDS_LIMIT=512` (override in `.env` if needed). Deploy `apps/server/dist/transfer-worker.mjs` alongside `index.mjs` (handled automatically by Docker builds and `stage-server-bundle.mjs`).
- Mode Turbo (`permissionMode === "turbo"` / `globalTurboModeEnabled`) and Hosted Web Console strict CSP remain intact.

## [0.11.0] - 2026-12-28

### Added & Improved
- **Tiered Admin PIN Security, Biometrics & Passkeys (`#217`, `#218`, `#219`, `#220`, `v45`)**:
  - Added configurable Admin PIN security comfort levels (`strict`, `balanced`, `convenient`) with timed host unlock sessions, explicit critical-action separation, and Windows ASAR resource inventory fixes.
  - Added unified Mobile **Face ID / Touch ID** global unlock modal (`GlobalAdminUnlockModal`) with automatic iOS/Android Keychain enrollment and security comfort controls.
  - Wired macOS Desktop **Touch ID** timed admin unlock sessions and security comfort controls.
  - Added Hosted Web Console **WebAuthn Passkeys** (Face ID / Touch ID / hardware keys), timed admin unlock, and auto-retry unlock modal backed by SQLite schema migration **`v45`**.
- **Global DND Timezones, Google Workspace OAuth Scope Presets & Cross-Agent Privacy (`#221`, `#222`)**:
  - Upgraded DND quiet hours to global multi-user IANA timezones across Desktop and Mobile, persisted `reasoningEffort` on `createAgent`, normalized `~/` and rejected relative `workspacePath` values in `WorkspaceManager`, copied full local skill bundles on `install_local_skill`, and surfaced skipped-format warnings in Office RAG indexing.
  - Added Google Workspace OAuth scope presets with expandable full scope inspection (`include_granted_scopes=false` when narrowing), aligned truthful Mode Turbo confirmation copy, and added `crossAgentActivityAccess` (`full` | `progress-only` | `off`) privacy modes on `read_agent_recent_activity`.

### Fixed & Hardened
- **Data Integrity, Restore Drills, Memory Corrections & Daily Briefs (`#223`, `#258`)**:
  - Verified staged vault key decryption in `RestoreDrillService` so mismatched `.vault-key` files from unrelated backups are rejected instead of reported valid.
  - Isolated Hosted Web Console memory correction drafts and previews across agent/session switches, aligned `global-preference` previews with applied scopes, required SHA-256 preview `revision` verification on apply, and preserved explicit readers on private memory replacements.
  - Separated partial-update schemas from initialization defaults so updating a single DND, Knowledge Sync, or Daily Brief setting never overwrites unrelated fields.
  - Fixed Delta Daily Brief issue snapshots beyond 200 items, distinguished deleted/unavailable issues from completions, deduplicated same-name messaging bridges by permanent ID, eliminated duplicate LLM synthesis on scheduled briefs, rebuilt stale pending retries when content filters change, and isolated morning and evening schedule slots so morning delivery failures cannot block evening briefs.
  - Broadcast `channel.upserted` and `agent.upserted` alongside `agent.deleted` from `SapBotOrchestrator.deleteAgent()` so connected clients keep channel ownership, memberships, and re-parented subordinates synchronized.
- **Mobile Multi-Host Isolation, Confirmation Guards & Unified Global Unlock (`#225`–`#257`, `#259`)**:
  - Synced system theme appearance (`expo-system-ui`) and isolated Mobile settings, push notification routing, offline outbox queues, chat and channel attachment drafts, voice dictation/TTS, Voice HUD (including iOS modal layering and pausing mic/wake-word capture during PIN prompts), Remote Desktop sessions, Agent Inspector, Workspace Hub, ESTOP, Providers Vault, Audit Log, Bridges/Webhooks, MCP/OAuth/Connectors, Admin PIN/Keychain/Global Turbo toggles, device approvals, interaction cards, shell/inbox modals, and routine/workflow editors across host switches, app lock cycles, and rapid double taps.
  - Replaced all secondary local PIN modals with labeled, cancellable FIFO global Admin PIN/Face ID prompts across Mobile chat approvals/checkpoints, Hub approvals/governance (sending governance PINs strictly via header on retry), automations (requiring verified impact preview before enabling routines), channel actions/settings, agent/channel creation, Hub agent actions (including cross-lock in-flight guards), and 1:1 chat quick-edit & model/permission/Computer Use controls (`useChatAgentEditor`).
  - Added defensive Mobile channel cache cleanup on `agent.deleted` for compatibility with older hosts, and cleared the remaining unused lint warning (`FakeNode`) for zero-warning lint across the repository.
- **Dependencies & Zero-Advisory Posture (`#224`)**:
  - Aligned Desktop and Mobile dependencies with compatible patched versions (`0` vulnerabilities across workspace `bun audit` and staged server `npm audit`).

### Upgrade
- Back up all data (`./apps/server/scripts/backup-pull.sh`, `--export-backup`, or **Test Live Snapshot**) before upgrading SQLite schema from **`v44` → `v45`** (forward-only migration adding WebAuthn Passkeys storage).
- Upgrade the host (VPS/Mac) **before** clients so revised clients receive Memory Correction `revision` checks and live `deleteAgent` channel/subordinate updates.
- Mobile requires a native iOS/Android rebuild (`bun install --frozen-lockfile` + `pod install` / native build) due to the new `expo-system-ui` native module.
- Mode Turbo (`permissionMode === "turbo"` / `globalTurboModeEnabled`) and Hosted Web Console strict CSP remain intact.

## [0.10.0] - 2026-12-27

### Added & Improved
- **Tools, MCP 2025-06-18, Open Agent Skills & Authentic Brand Logos (`#198`, `#199`, `#200`, `#201`, `#202`)**:
  - Upgraded the MCP engine to protocol `2025-06-18` with negotiated version validation across stdio and HTTP transports, encrypted MCP secrets, VPS OAuth redirect handling, shared server catalog, JSON config paste, official registry discovery, and per-tool enable/disable toggles.
  - Overhauled the Skills system to the open Agent Skills (`SKILL.md`) standard with multi-source discovery, Skill Studio management, and curated built-in skill presets.
  - Expanded built-in tools (including document and Git workspace tools), upgraded dynamic tool discovery, and added visual permission toggles.
  - Introduced a shared, zero-CDN, CSP-safe **Authentic Brand Logo SVG Registry** (`@sapbot/contracts/brand-icons`) across Desktop, Hosted Web Console, and Mobile covering all built-in AI providers, native connectors, bridges, and MCP catalog entries.
- **Team Channels 4-Stage Overhaul (`#203`, `#204`, `#205`, `#206`, `#211`)**:
  - **Core & Bridges (`v42`, `v44`)**: Owner/member synchronization, aligned Admin PIN policies, Bridge-to-Channel media staging, slash commands & interactive approval forwarding, `@all`/`@everyone`/`@semua` targeting, Channel Routing Modes (`lead`, `broadcast`, `round-table`), pinned messages with compaction protection, single-message edit/delete/transactional regenerate, FTS5 channel search (`channel_messages_fts`), auto-compaction, optional Channel-to-Bridge mirroring, channel-targeted routines, per-ID unread tracking (`channel_unread`), persisted dispatch recovery (`channel_dispatches`), and full insertion-ordered Markdown transcript streaming.
  - **Hosted Web Console, Desktop & Mobile Parity**: Live channel streaming, member pills, search window bridging (`connectChannelHistory`) without gaps or duplicate rows, live pin reconciliation past 8 pins, full-screen Mobile Channel rooms with reply threading, reactions, voice dictation, and Admin PIN/Biometric prompts.
- **Durable Message Receipts & Isolated Mobile Offline Outbox (`#208`, `#209`)**:
  - Added optional `operationId` idempotent message receipts (`v43`, `client_message_receipts`) advertised via `GET /api/info` (`messageOperationReceipts: true`) so retries after dropped HTTP acknowledgements never duplicate turns.
  - Rebuilt the Mobile offline outbox (`v2` per-host storage keys, serialized storage writes, receipt-aware auto-retry on supported hosts, and explicit Inbox review/confirmation for uncertain sends).
- **Isolated Restore Drill, Atomic Memory Impact Preview & Delta Daily Brief (`#214`, `#215`)**:
  - Added read-only isolated **Restore Drills** for both CLI `.db` + `.vault-key` snapshots (with `-wal` replay) and portable `.zip` archives (plaintext or encrypted), wired into `POST /api/backup/drill` (Admin-PIN gated), Desktop Backup Settings (**Test Backup File** & **Test Live Snapshot**), and `--drill-backup` CLI.
  - Added **Memory Correction Impact Preview & Scoped Apply** (`project-only`, `global-preference`, `one-time`) with atomic multi-conflict superseding (`supersedesIds`) across Desktop, Hosted Web Console, and Mobile.
  - Added **Delta Daily Brief** mode (`briefMode: "full" | "delta"`, `requireDailyProof`) comparing open issue IDs/statuses/timestamps (`openIssueFingerprints`) with real project names and quiet-day notification suppression across Desktop, Web Console, and Mobile.
- **Memory Intelligence, RAG Freshness, Performance & UX Polish (`#212`, `#213`)**:
  - Pushed Memory Graph filtering into SQLite (~140x faster on 50,000-row datasets), extracted `ThreadApplicationService` with explicit `404`/`409` branching errors, added bilingual EN/ID hybrid memory expansion, automatic profile guards + `autoProfileMemoryEnabled` toggle, on-disk RAG freshness re-indexing, subscription-aware mid-turn cost guards, Swarm partial-completion digests + `retryFailedWorkers`, bilingual negation-aware Kanban Auto-Triage, unified UI glossary & platform shortcuts, and streamlined QR-first Mobile pairing.

### Fixed & Hardened
- **Provider OAuth & Reproducible Builds (`#197`, `#210`)**:
  - Fixed Antigravity CLI browser OAuth flow and hardened cross-provider OAuth URL capture.
  - Upgraded WhatsApp bridge (`baileys`) to stable `7.3.1`, Electron to `45.8.2`, Expo SDK to `58.1.5` / React Native `0.88.2`, froze server Docker installs via `apps/server/production-lock.json` with CycloneDX SBOMs, fixed Mobile chat hook ordering, tightened Linux Desktop keyring requirements, and standardized CI/local secret scanning on Gitleaks `8.30.1`.
- **Execution Isolation, Emergency Stop & Web Console Fixes (`#207`, `#208`)**:
  - Hardened offline backup restore with exclusive SQLite locking and `wal_checkpoint(TRUNCATE)`.
  - Fixed Web Console 1:1 chat payload (`prompt`), live streaming delta handling, device revocation (`DELETE /api/auth/devices/:id`), draft isolation, and regex escaping.
  - Made **Emergency Stop (ESTOP)** engage immediately on 1 click while requiring 2-step confirmation to release across Desktop, Tray, Command Center, Web Console, and Mobile; added round-table deadlock protection, ambiguous Bridge approval guards, backup-model draft resets (`resetText`), and verified clickable Deliverable artifact versions.

### Upgrade
- Back up all data (`./apps/server/scripts/backup-pull.sh`, `--export-backup`, or **Test Live Snapshot**) before upgrading SQLite schema from `v41` → `v44` (forward-only migrations). Upgrade the host (VPS/Mac) before clients; Mobile requires a native iOS/Android rebuild due to Expo SDK `58.1.5` / React Native `0.88.2` native module updates.
- Mode Turbo (`permissionMode === "turbo"` / `globalTurboModeEnabled`) remains completely unrestricted without confirmation popups.

## [0.9.2] - 2026-12-26

### Added & Improved
- **Hosted Web Console — Option B V2 Flagship Redesign (`#190`, `#191`, `#192`)**:
  - Modularized the built-in Hosted Web Console (`packages/core/src/server/web-dashboard/`) under Horizon Matte K3 V2 with a zero-`innerHTML` `createElementNS` SVG icon engine, zero external CDNs, and strict CSP (`style-src 'self'` with native `<progress>` meters and zero inline styles or scripts).
  - Introduced the Option B Floating Pill Bottom Dock (7 modules on desktop, 5-item bar + `More` Bottom Sheet on mobile), Collapsible Live Inspector, Daily Brief Schedule Slide-Over Drawer, Fresh VPS Empty States, Interactive Approvals V2, Agent Chat V2 (tool-call pills, role avatars, token/copy footer), Team Channels V2, Kanban Board V2 (Priority Signal Bars & pill selectors), 2-column Swarms & Canvas V2, Notifications Inbox V2 filter pills, and Security & Setup V2 with monochrome provider & device icons.
- **Multi-Account Routing, Permission Source & Outbound Delivery Clarity (`#194`)**:
  - Extended `AccountPoolStore.pickAvailableAccount()` with structured `selectionReason` (`preferred-healthy`, `active-healthy`, `round-robin`, `quota-failover`, `cooldown-failover`, `fallback-limited`, `legacy-credential`, `none`), `skippedAccountCount`, and `nextResetAt`, plus privacy-safe failover / `model-override-no-fallback` turn notices and a routing summary + reset clock in Desktop `ProviderDetailPanel`.
  - Added `resolveEffectivePermissionDetails()` (`global-turbo`, `agent-setting`, `guest-restricted`, `tools-disabled`) and surfaced the effective permission badge and source tooltip directly in the Desktop Chat header.
  - Promoted timed-out or receipt-lost outbound deliveries to a first-class `"uncertain"` status (distinct from `"failed"`) to prevent blind duplicate retries on the same `deliveryKey`, with dedicated amber warnings in `AutomationHubModal`.
  - Clarified the manual memory review option label (**"Scheduled review off (Manual remember)"**) and added an inline note explaining independent auto-profile, browsing context, and skill learning toggles.
- **Voice Preview Transparency, Updated Cloud STT Models, Vault Target Picker & Mic Mode Indicators (`#195`)**:
  - Fixed ElevenLabs voice preset mapping (`resolveElevenLabsVoiceId`) so `Damayanti`, `Samantha`, `Rachel`, `Victoria`, `Alex`, `Adam`, and `Daniel` resolve to distinct Voice IDs, added custom Voice ID inputs, fixed VPS routing for `piper-local` & `kokoro-local` in `remote-bridge-desktop-api.ts`, and displayed actual engine, voice, host, and fallback details inline on voice previews.
  - Migrated cloud STT defaults to ElevenLabs `scribe_v2`, OpenAI `gpt-4o-mini-transcribe` (with custom-endpoint `whisper-1` fallback), and Gemini Flash-Lite (`gemini-3.5-flash-lite` → `2.5-flash-lite` → `2.5-flash`), reporting the active model and any local fallback explicitly.
  - Added an explicit Vault target picker in `VoiceTab` (defaulting to a dedicated `<Vendor> Voice API Key` item so unrelated Vault keys are never overwritten), separated **"Key Saved (Not Tested Yet)"** from **"Verified Live"** badges, and added explicit **Draft vs. Auto-send (Live Voice)** indicators on the chat microphone button and recording bar.

### Fixed & Hardened
- **Core Data Integrity, Vault Scope, RAG Pruning, Browsing Privacy & ESTOP Webhooks (`#193`)**:
  - Replaced implicit empty-list fail-open scoping in `VaultSettingsSection` with explicit `"all" | "selected"` mode, blocking Save with an inline warning when 0 agents are checked in restricted mode.
  - Added `truncated` and `skippedOverflowFiles` reporting to `KnowledgeRagIndexResultSchema`, preventing `reindexKnowledgeBase()` from pruning still-existing on-disk files during partial scans while surfacing overflow status in Desktop Settings.
  - Added `sanitizeBrowsingMemoryUrl()` and `redactSensitiveBrowsingSnippet()` to strip `?query` / `#fragment`, skip localhost/LAN/private hosts, and redact bearer/API token patterns before persisting browsing memory.
  - Added field-level salvage (`#salvageSettings`) and automatic `*_corrupt_backup` snapshots with `settings.salvage` security audit logs for `getPersonalSettings()` and `getServerSettings()`.
  - Reordered `isEstopEngaged()` ahead of webhook replay-cache insertion and `recordWebhookTrigger()` (recording `webhook.blocked_estop` security audit entries) so retries succeed cleanly after Emergency Stop is released.

## [0.9.1] - 2026-12-26

### Added & Improved
- **Desktop First-Run VPS Onboarding & Settings IA (`#186`)**:
  - Added an inline **Secure Your New VPS** step (`vps-security`) during first-run onboarding so fresh VPS hosts can configure their Owner Account and Remote Admin PIN before connecting AI providers.
  - Added **Bootstrap Pairing Token** inputs (with `sapbot-server --print-pairing` guidance) in both First-Run and Server Switcher credentials tabs, inline **Install CLI** buttons and OAuth `ProviderAuthFlowCard` rendering on Step 3, and unified error banners across all onboarding steps.
  - Reorganized Desktop Settings with a dedicated **Server → Security & Access** tab (Owner Account, Remote Admin PIN + Touch ID, Active Device Sessions, Bridge Kill-Switch), consolidated hollow Server tabs, moved **Search, Media & Browser** and **Integrations & Connectors** under `Runtime & Models`, fixed `SEARCH_INDEX` routing (Admin PIN, Language, Web Search, Integrations), kept Settings error banners persistent until dismissed, and added deep-link actions from `PairPhoneModal` and `Routines & Bridges`.
- **Hosted Web Console v2 Security Panel & Mobile UX (`#187`)**:
  - Added a **Security & Setup** tab to Hosted Web Console v2 for initial/updated Remote Admin PIN setup (`POST /api/admin/pin`), Remote Bridge pause/resume (`POST /api/bridge/pause`), quick Provider API key configuration, and Connected Devices approval/revocation — plus an automatic 403 Admin PIN prompt modal, persistent browser session opt-in, remote bootstrap pairing token hints, and `connect_service` interaction UI.
  - Fixed Mobile Hub 5-tab segmented indicator width (`/ TAB_ORDER.length`) and `workspace` deep-links, added inline Admin PIN + Biometric prompts and error handling to `ProvidersVaultSection`, auto-switched pairing to Initial Setup when a fresh VPS requires a bootstrap pairing token, hid the disabled bottom dock during unpaired onboarding, added a top-of-Settings **Set Admin PIN Now** banner, and added **Resume Bridge** controls in `MobileShell`.
- **Daily Workspace Polish & Ergonomics (`#188`)**:
  - Lazy-loaded Vault credentials in `RightInspector` only when entering the **Browser** subpage so opening Inspect on a remote VPS never triggers unexpected Admin PIN prompts, and humanized `AdminPinUnlockModal` action labels.
  - Added 2-step confirmation to header **ESTOP**, unified Bottom Dock Host Pill to always open `ServerSwitcherModal`, added distinct rose error alerts to `WindowPagesView` `flash()`, added inline Canvas error handling & Notification Inbox retry, made Kanban Linked Canvas Artifacts clickable, localized Kanban & Meeting dispatch prompts, added unconfigured-provider banners in Chat, guarded Spotlight Send when 0 agents exist, exposed Sidebar Sort & `+ Section` controls directly, and replaced raw internal jargon across workspace views.

### Fixed
- Eliminated a flaky WebSocket handshake race condition in `wave25a1-core-hardening.test.ts` (`25A1-3`).

## [0.9.0] - 2026-12-25

### Added
- **Hosted Web Console (`GET /` & `/dashboard`)**: Built-in, zero-CDN, strict-CSP web console served directly from `@sapbot/server` with Overview KPIs, Daily Brief history & schedule editor, live streaming Agent Chat & Channels, safe DOM Markdown + interactive `a2ui` rendering, thread management, file attachments, Kanban board CRUD, Swarm & Canvas artifact viewer, Notification Inbox, Emergency Stop (ESTOP), and responsive mobile navigation drawer.
- **Proactive Daily Brief / Chief-of-Staff Engine (`v40`)**: Idempotent IANA-timezone morning & evening scheduler aggregating pending approvals, Kanban status, 24h/30d AI spend, agent/routine health, recent meetings, and optional `chiefAgentId` executive synthesis — delivered to Notification Inbox, Messaging Bridges, Desktop Command Center, Mobile Workspace Hub, Web Console, and `sapbot-cli briefs`.
- **Interactive Generative UI (`a2ui` & `mcp-app` `ui://`)**: Native interactive cards (KPI metrics, forms, option pickers, action buttons) across Desktop, Mobile, and Web Console plus sandboxed `<iframe sandbox="allow-scripts">` MCP App embeds with strict `event.source` isolation and live action submission back into active chats and channels.
- **Temporal Memory Graph with Time-Travel**: Point-in-time `asOf` snapshot filtering, `validFrom`/`validUntil` lifecycle tracking, automatic `valid_until` stamping on fact supersession, dashed `supersedes` lineage edges, and O(N) graph construction.
- **Full-Duplex Realtime Voice (`/ws/voice-realtime`) & Shared Browser Take-Over**: PCM16 RMS Voice Activity Detection (VAD), sub-second barge-in interruption, RIFF/WAVE audio buffering → STT → agent turn → incremental sentence TTS streaming, per-socket session ownership, device revocation disconnects, and 1-click **Take Over Browser / Hand Back to Agent** controls with fast `220ms` viewport polling.
- **A2A JSON-RPC 2.0 Protocol (`v41`) & `~/.sapbot/plugins` User Plugin Loader**: Standards-compliant `GET /.well-known/agent.json` discovery (redacted pre-auth by default; opt-in `SAPBOT_A2A_PUBLIC_SKILLS=1`), authenticated `POST /api/a2a` (`agent/card`, `tasks/send`, `tasks/get`, `tasks/list`, `tasks/cancel`) with SQLite task persistence (`a2a_tasks`), path-contained user plugin discovery wired directly into `WorkspaceManager.listSkills()`, Desktop Settings UI for Plugins/A2A/Web Console, and `sapbot-cli plugins` / `sapbot-cli a2a` commands.
- **CI-Gated Eval Datasets**: JSONL regression dataset runner (`bun run evals:datasets`, `evals/datasets/core-regression.jsonl`) integrated into GitHub CI, release builds, and `scripts/verify-release.sh`.
- **Desktop Productivity Upgrades**: Quick Spotlight one-click context actions (`Explain`, `Fix Error`, `Summarize`, `Translate`, `Review Code`), Kanban one-click **Auto-Triage** & Linked Canvas Artifacts inside issue dialogs, and a **Deliverables** summary bar surfacing created files, artifacts, and preview links above multi-step assistant turns.
- **VPS Fresh-Start Toolkit & Slim Docker Builds**: `backup-pull.sh`, `backup-restore.sh`, `vps-doctor.sh`, terminal QR code output for `--print-pairing`, slimmed amd64 Dockerfiles without duplicate Chromium binaries, and expanded `sapbot-cli` profiles/doctor/output formats.

### Fixed & Hardened
- Resolved Hosted Web Dashboard overview unwrapping, boolean approval resolution (`approved: true | false`), first-message thread tracking, and non-destructive streaming composer updates.
- Enforced consistent Admin PIN gating across mutating Daily Brief and Plugin Reload endpoints, hardened A2A unknown-agent rejection (`-32602`), duplicate task ID rejection, and race-safe cancellation.
- Fixed Channel Workspace header overflow when Inspector/Canvas is open, eliminated raw `ENOENT` fallback paths in workspace file previews, and prevented horizontal clipping on long inline code tokens.
- Added full Mobile Kanban CRUD (inline edit, direct status chips, 2-step delete), Mobile Daily Brief viewer, and `try/catch` guards across all Mobile Workspace Hub actions.

### Upgrade
- Back up all data (`./apps/server/scripts/backup-pull.sh` or `--export-backup`) before upgrading SQLite schema from `v39` → `v41` (forward-only migrations). Upgrade the host (VPS/Mac) before clients.
- Mode Turbo (`permissionMode === "turbo"` / `globalTurboModeEnabled`) remains completely unrestricted without confirmation popups.

## [0.8.0] - 2026-12-20

### Added & Improved
- **Wave 15 — Speed, Web Search, Native Media & Hidden Treasures (`#149`, `#150`, `#151`)**:
  - Added multi-provider live Web Search (`web_search`: Tavily, Brave, Exa, Perplexity, SearXNG, DuckDuckGo) & `deep_research` tool, plus faster LLM turn responsiveness.
  - Added Native Media Generation (`generate_image`, `generate_voice`, `generate_chart`) with Gemini/OpenAI/ElevenLabs provider configuration and inline chat preview.
  - Exposed hidden core features in UI/tools: `execute_code` QuickJS sandbox, Meeting Notes, Mac Automation, and Hosted Sites workflows.
- **Wave 16 — Projects/Kanban, Event-Driven Heartbeats & Governance (`#152`, `#153`, `#154`)**:
  - Added Projects & Issue Kanban Board (`v32`, `ProjectIssueStore`, Desktop Board UI, and agent tools).
  - Added Event-Driven Heartbeat Triggers & Anti-Stall Watchdog (`v33`, `HeartbeatWatchdogService`, proactive stall detection and automatic alerts).
  - Added 3-Level Budget Controls (global/agent/project/workflow caps with warn + optional hard-stop) & Atomic Task Leases (`v34`).
- **Wave 17 — Artifacts Canvas, Visual Diff, Worktrees & Record-to-Skill (`#155`, `#156`, `#157`)**:
  - Added Persistent Canvas Artifacts Panel (`v35`, `ArtifactStore`, version history, restore, and inline comments across Desktop & Mobile).
  - Added Visual Diff Viewer for Turn Checkpoints & Subagent Git Worktrees (`prepareSubagentWorktree`, diff/merge/discard controls in Desktop).
  - Added Deterministic **Record-to-Skill** Browser Automation (`recorded-skill-service.ts`) with step checkpoints and 3-tier selector auto-repair.
- **Wave 18 — Hybrid Semantic Memory, Knowledge Base RAG & 2-Way Bridges (`#158`, `#159`, `#160`)**:
  - Added Hybrid Semantic Memory (`v36`, `embedding-service.ts`, `hybrid-memory-service.ts`) combining local/API vector similarity with BM25 Reciprocal Rank Fusion and typed memory lifecycle.
  - Added Document & Knowledge Base RAG Indexing (`v37`, `knowledge-rag-store.ts`, `knowledge-rag-service.ts`) for Obsidian vaults and `Shared/` PDFs/docs with `knowledge_search`.
  - Added Interactive 2-Way Messaging Bridges (media attachments, voice STT, inline Approve/Deny buttons, `/new`, `/stop`, `/status`, `/agent`, `/model`) and Notification Center Inbox with DND, escalation, and Expo Push (`v38`, `NotificationService`, `NotificationCenterInboxPanel`).
- **Wave 19 — Swarm Mode, Full MCP Protocol, Plugin Hooks, BYOA (AG-UI), Multi-Host Cockpit, Eval Suite UI, Mobile Parity, Next-Gen Voice & CLI (`#161`, `#162`)**:
  - Added **Swarm Mode (`/swarm`)** (`v39`, `SwarmService`, `SwarmAndByoaStore`) with parallel Coordinator + N workers, shared coordination board, optional isolated Git worktrees, and live Desktop `SwarmMissionControlPanel`.
  - Upgraded **Full MCP Protocol** (`resources/list`, `resources/read`, `prompts/list`, `prompts/get`, plus server-initiated `sampling/createMessage` and `elicitation/create`).
  - Added **Plugin & Lifecycle Hook SDK** (`LifecycleHookRegistry`: `beforeTurn`, `afterTurn`, `beforeTool`, `afterTool` with fault isolation wired into `TurnRunner` and `SapBotToolEngine`) and **BYOA / AG-UI Adapter** (`invokeExternalByoaAgent` with SSE/HTTP-JSON support and Vault-encrypted tokens).
  - Added **Multi-Host Unified Cockpit** (`MultiHostCockpitPanel` probing Local Mac + saved VPS hosts simultaneously without switching active server) and **Desktop Eval Suite UI** (`EvalSuitePanel` for deterministic 4-suite offline benchmarks & side-by-side prompt/model comparisons).
  - Added **Mobile Rich Parity**: native `react-native-svg` chart renderer (`bar`/`line`/`pie`), currency-safe LaTeX math typography, syntax-highlighted code blocks, and Per-Agent Inspector (`AgentInspectorModal`: Memories, Skills, Permissions, Backup Models).
  - Added **Next-Gen Local Voice** (`kokoro-local` OpenAI-compatible HTTP TTS & `piper-local` Linux/offline CLI TTS + Realtime Voice settings) and complete **`sapbot-cli.mjs`** parity (`--host`, `--token`, `usage`, `memories`, `skills`, `projects`, `issues`, `swarms`, `evals`).

### Upgrade
- Back up all data (`./apps/server/scripts/backup-pull.sh` or `--export-backup`) before upgrading SQLite schema from `v31` → `v39` (forward-only migrations). Upgrade the host (VPS/Mac) before clients.
- Mode Turbo (`permissionMode === "turbo"` / `globalTurboModeEnabled`) remains completely unrestricted without confirmation popups.

## [0.7.3] - 2026-12-20

### Added & Improved
- **Browser, CUA & Laptop/VPS Speed Optimizations (`#145`)**: Added a 60s SSRF DNS TTL cache (`clearPublicHostDnsCache`), compressed/resized JPEG screenshots for faster LLM vision turns, multi-step `batch` + `wait` action execution across Browser/CUA/Mac Node, persistent `MacOsJxaInputWorker` (~1ms macOS clicks), and VPS Chrome `warmUp("default")`.
- **Chat, Channel & Steps Scroll Stability (`#146`)**: Unified scroll pinning into a shared `chat-scroll-state.ts` state machine (`handleUserWheelUp` instant unpin, `overflowAnchor: "none"`, dual `ResizeObserver`, stable `.sapbot-message-item` wrappers) across DM Chat, Team Channels, and `StepsDrawerCard` to eliminate upward-scroll fighting and jumpiness during streaming.
- **Centered Channel Header Dropdown (`#144`)**: Removed `<header>` `overflow-hidden` clipping and restored the centered `#channel ▾` switcher pill using a 3-column CSS Grid so channel switching never hides behind overflow.

### Fixed
- **Runtime, Workflow, Storage & Client Reliability (`#147`)**:
  - Pause queued turns and outbound retries during Emergency Stop while preserving message identity, task origin, and partial usage (keeping Global Turbo autonomous).
  - Preserve original chat and channel history after compaction, isolate drafts/retries/attachments across conversations, use reconnectable WebSocket close `1013` (instead of terminal auth `4001`) on sequence gaps across Desktop & Mobile, fix Mobile Quote Reply target selection, and support older channel pages.
  - Pin workflow graphs and scheduled triggers, reconcile queued output with delivery receipts, isolate cron/ICS/delivery errors per entry, and save routine handoffs atomically.
  - Validate backups before applying them, guard `db.reload()` & busy channel dispatches safely on restore, and preview current workspace impact before restoring a checkpoint (including full undo-restore chain handling).
  - Match CLI replies to individual requests with legacy fallback, verify compiled Desktop preload in CI, and allow Android APK debug-signing fallback with SHA-256 digest verification when `ANDROID_KEYSTORE_*` secrets are not yet configured.

### Upgrade
- Back up all data before upgrading to schema `v31`. Upgrade the host before its clients. Existing history already removed by prior versions cannot be reconstructed. Legacy queued turns without reliable provenance fail closed and must be resubmitted. Old unscoped desktop drafts are left in local storage and are no longer loaded automatically.
- Roll back by restoring the matching pre-upgrade database, vault key, and workspace together with the previous application version.

## [0.7.2] - 2026-12-18

### Added & Improved
- **Spacious File Reader Modal & Smart Workspace Lookup (Wave 14A · `#139`)**: Clicking any workspace/shared file chip (`.md`, `.txt`, `.json`, `.csv`, `.png`, `.mp4`, etc.) now opens a spacious centered reader modal (`max-w-[920px] max-h-[86vh]`) with Preview/Raw toggle and 1-click Copy instead of cramping into the narrow Inspector sidebar, resolves `Shared/` + subfolder contexts automatically to prevent false `ENOENT` errors, removes Channel Header flex collisions, and shows compact tool labels.
- **Fullscreen Expandable Prompt Editors, Skill Studio & In-Place Memory Editing (Wave 14B · `#140`)**: Added reusable `<ExpandablePromptEditor>` (`⤢ Perbesar` / `Cmd+Shift+E` / `Esc`) across 9+ Desktop prompt surfaces (Agent Instructions, Create Agent, Channel Instructions/Topic, Routine, Workflow, Host Personality, Memory), upgraded DM/Channel composers with expandable multiline editors and aligned `@mention` gutters, upgraded Skill Studio to fullscreen with Edit/Split/Preview + dirty guard + full revisions, made Skills cards clickable, added full Library reader, and enabled in-place Memory editing.
- **Desktop Ergonomics, Thread Controls, Channel Recovery & Screenshot Bugfixes (Wave 14C · `#141`)**: Auto-finalized stale streaming messages (`finalizeStaleStreamingMessages` + `isSuperseded` guard) so interrupted DM turns never stay stuck on `"Sedang menulis respons..."`, deduplicated Channel bottom bar pills per agent (`×N` badge + 10-min TTL sweep), cached Channel messages with Retry recovery card on transient `fetch failed`, exposed DM thread Rename/Export/Clear/Delete controls in header & tab context menus, fixed wheel-scroll trap in `StepsDrawerCard` with collapsible tool rows + full log modal, added code/table Expand modals + sticky `thead`, added DM quote cards & Channel jump-to-quoted, added Channel Retry/Stop/Search/Direct Target pill & dynamic `@file` including `Shared/`, polished Remote Desktop launch/multiline/Touch ID/clipboard modal, unified `BiometricAdminPinControl`, added Shared KV list/edit/delete & uncapped Mailbox, JSON expand in SQLite/MCP, Marketplace preview, Governance Diff, and Settings Edit Agent.
- **Mobile Ergonomics, Native Clipboard, File Chips & Expandable Editors (Wave 14D · `#142`)**: Installed `expo-clipboard` so all Mobile Copy actions copy directly to the OS clipboard instead of opening Share Sheet, enabled native partial text selection on DM bubbles with explicit footer `Copy`/`⋯` buttons, added tappable inline file chips with folder-context/`Shared/` resolution and tall 86% viewport file reader modals, added reusable `<ExpandableTextArea>` fullscreen sheets across Channel/Chat composers, CreateAgent (with System Prompt), and 7 prompt editors, moved Channel live streaming below messages with 1-tap `Copy`/`Quote`, added 1-tap Switch Agent & Edit Agent sheets in Chat and Agent cards, bounded `ModelPickerSheet` height, added horizontal scroll indicators on code/tables, and widened assistant bubbles to `96%`.

## [0.7.1] - 2026-12-17

### Fixed & Improved
- **Security, Browser Isolation & HTTP Limits (Wave 13A · `#132`)**: Fixed Playwright `close` resetting sessions cleanly without bricking future `open` calls, added per-profile tab isolation and takeover enforcement for restricted/non-Turbo turns (keeping Turbo Mode unrestricted as designed), gated bridge/webhook workflow execution behind an explicit policy flag, tightened Admin PIN checks on privileged approval routes, added SSRF/header-sanitization protections, and bounded HTTP/Caddy request limits.
- **Core Runtime, Bridges, Workflows, Backup & Connectors (Wave 13B · `#133`)**: Hardened provider quota & Antigravity pricing fallback, prevented turn-cap leakage on guest channel turns, serialized per-agent queue execution, repaired backup/instance-bundle atomic restores, hardened Telegram/Discord/WhatsApp bridge & webhook reliability, and stabilized MCP/GitHub/Bitwarden/Google/LinkedIn connectors.
- **Desktop Reliability, Remote Sync & macOS Auth (Wave 13C · `#134`)**: Improved Desktop stream healing on reconnect, stabilized Remote VPS sync and inspector state, replaced TTY-blocking `dscl` auth with OpenDirectory JXA stdin verification on macOS, and polished desktop UX edge cases.
- **Mobile Stability, Android Sharing & Channel Parity (Wave 13D · `#135`)**: Fixed React Rules-of-Hooks order in mobile chat, switched PDF/binary sharing on iOS & Android to `expo-sharing` with picker guards and cache cleanup, prevented language switching from re-locking PIN or reconnecting WebSocket, unblocked manual OAuth completion/cancel during polling, enabled HTTPS `SecureContext` for native H.264 Remote Desktop decoding, added live Team Channel status/streaming + Stop/Clear/Compact + Admin PIN prompts, added meeting recording `setChatVoiceActive` + unmount cleanup + duration/size guards, and completed Mermaid streaming/LR/Android-font and EN/ID localization fixes.
- **CI/CD Release Pipeline, Docker VPS ARM64/UID, CLI & Packaging (Wave 13E · `#136`)**: Added Android release keystore signing + versioned `SapBot-<ver>-android.apk` output, fixed `GH_REPO` on all `gh release` steps, added prerelease flag detection and strict JSON notarization validation, defaulted in-app update checks to `Rizkysap-Dev/SapBot` (opt-out `SAPBOT_UPDATE_REPO=off`), built target-architecture `prod-deps` inside `Dockerfile.bundle` for ARM64 VPS compatibility, pinned Docker UID/GID `10001:10001`, fixed `find -H` Chrome `SingletonLock` cleanup across symlinks, bundled `sapbot-cli` in Docker/tarball with Windows `%APPDATA%` + paired `{ baseUrl, dbPath }` + awaited `SIGINT` abort, tightened Caddy loopback bind default (`${SAPBOT_BIND_HOST:-127.0.0.1}`), cleaned `app.asar` exclusions, and extended `verify-release-tag.mjs` to validate all version constants.

## [0.7.0] - 2026-12-16

### Added & Improved
- **VPS Browser Automation & Low-Latency H.264 Remote Desktop (Wave 9 · `#110`, `#111`, `#112`)**: Shipped official `google-chrome-stable` on amd64 Linux VPS with hardened automation flags, zero-latency single-slice H.264 level 4.1 (`avc1`) WebCodecs streaming, and persistent X11 input handling.
- **Channel Overhaul & Rich Media Streaming (`#114`, `#122`)**: Added HTTP `Range` inline video streaming, clickable `.md` file previews, Channel Lead multi-hop coordination, parallel `@mention` execution with `@` auto-suggest & highlighted mention pills across Desktop & Mobile, and workspace binary/image previews inside `AttachmentPreviewModal`.
- **Resilience, Quota Failover & Pipeline Coordination (Wave 12 · `#123`, `#124`)**: Enabled fail-loud channel error banners, dynamic provider quota cooldown parsing with tool-tolerant backup model failover, queue/LLM/tool phase telemetry, single-flight per-agent channel deduplication, FIFO `profileId` Playwright locks, and multi-stage `update_pipeline_checkpoint` / `get_pipeline_checkpoint` support.
- **Full Mobile Companion Parity (Wave 11A–D · `#118`, `#119`, `#120`, `#121`)**: Added Mobile DM quote-reply, turn checkpoint undo, audit log viewer, messaging bridges, webhooks, routine calendar, inline PDF/video viewer, native H.264 Remote Desktop decoder, plus `fastMode`/policy CLI parity, Bitwarden 2FA, and async streaming backup.
- **Comprehensive UI/UX & Accessibility Overhaul (Audit Phases 1–4 · `#113`, `#126`, `#127`, `#128`, `#129`)**: Unified Horizon Matte `--k3-*` design tokens and custom theme inheritance, simplified Bottom Dock + Topbar breadcrumb navigation, replaced UI emojis with vector icons, enforced `MotionDialog` portals and `<form onSubmit>` shortcuts, reduced 320px/280px zoom-aware Inspector widths, added `K3Skeleton` loading states, added keyboard `Arrow`/`Home`/`End` navigation on `K3SegmentControl`, wrapped overlays in `.sapbot-root`, respected OS Reduced Motion in `SpectralHorizonMobile`, and added `880px` tablet layout bounds on Mobile.

### Fixed
- **Core Permissions, Desktop Sync & Companion Hardening (Wave 10A–C · `#115`, `#116`, `#117`)**: Hardened Turbo/ESTOP/Admin PIN boundaries, backup integrity, Desktop HUD VPS sync, Mac Node remote desktop routing, Mobile Markdown/video/biometrics/WS parity, and EN/ID localization.
- **Transient Remote Recovery & Stream Reconciliation (`#125`, `#130`)**: Retried idempotent transient remote `GET` failures, reconciled orphaned `"streaming"` bubbles automatically on WebSocket reconnect/turn completion with terminal server status precedence, and separated post-tool text deltas with paragraph breaks (`\n\n`) when text resumes without whitespace.

## [0.6.2] - 2026-12-12

### Fixed & Improved
- **Core Interaction Context & Coordination Tool Exposure (`#106`)**: Added optional `channelId` to `InteractionRequestSchema` and `permission.blocked` events, exposed `delegate_to_agent`, `read_agent_recent_activity`, `create_routine`, and `propose_agent_governance` in `CORE_BUILTIN_TOOL_NAMES`, preserved target threads in synchronous delegation, and standardized `permission.blocked` alerts across Mandate Gate, collab, MCP, channel, interactive web, Mac Node, and driver gates.
- **Desktop Global Interaction Sync, Channel/HUD Cards & VPS OAuth Redirect (`#107`)**: Hydrated global `pendingInteractions` on boot/switch/reconnect, replaced destructive per-agent overwrites with `mergeAgentPendingInteractions`, surfaced `ephemeral-*`/cross-thread/channel interaction cards in Chat/Channel/Voice HUD with accurate Notification navigation, and auto-translated loopback OAuth redirects to the remote VPS `/api/.../oauth/callback` endpoint.
- **Mobile iOS Parity & VPS OAuth Callback Fix (`#108`)**: Added VPS OAuth callback translation in `SapBotMobileClient` and `MobileConnectServiceCard`, handled `permission.blocked` and `governance.draft.updated` events with Admin PIN/Face ID approval UI in Hub, rendered `<MobileInteractionCard />` inline inside Team Channels and Voice HUD, and routed channel approval banners directly to expanded channels.

## [0.6.1] - 2026-12-11

### Fixed & Improved
- **Eager Exposure for Inline MCP Setup & Secret Tools (`builtin-tools.ts`)**: Added `mcp_manage_connections` and `request_api_key` to `CORE_BUILTIN_TOOL_NAMES` so native API providers (`deferBuiltins: true`) always expose inline MCP install/OAuth/credential management without falling back to `tool_search` misses, and improved `call_mcp_tool` diagnostics when a SapBot builtin tool is invoked through it.
- **Read-Only Governance Visibility (`builtin-collab-tools.ts`)**: Enriched `list_agents` with `permissionMode`, `allowAutomation`, `systemPromptLocked`, `hasMandatePolicy`, and `mandatePolicy`, and added read-only `list_governance_drafts` so managers and agents can inspect pending/approved/rejected/expired governance drafts safely.

## [0.6.0] - 2026-12-11

### Added & Improved
- **Horizon Matte K3 Design System, C2 Channel Logo & UI Parity (`#96`, `#97`)**: Applied cohesive Horizon Matte K3 tokens, redesigned provider pool/model pickers, C2 isometric channel avatar badge, alignment & active-bar parity across sidebar, rail, dock tooltips, `K3SegmentControl`, and Settings panels on Desktop and Mobile.
- **Self-Learning Engine v2 (Wave 6 · `#98`)**: Upgraded memory recall, skill effectiveness curation, telemetry-driven learning loops, and cache-safe background review workflows across agents.
- **OS Biometric & Mac Login Password Admin PIN Unlock (Wave 7B · `#100`)**: Added Touch ID (`systemPreferences.promptTouchID`), macOS login password fallback (`dscl . -authonly`), encrypted OS keychain persistence (`safeStorage`), and Mobile Face ID / Touch ID / Fingerprint Admin PIN unlock (`SecureStore` + `expo-local-authentication`) across protected modals and settings.
- **Turbo Mode — Per-Agent & Global Override (Wave 7C · `#101`)**: Added `"turbo"` per-agent permission mode and `globalTurboModeEnabled` override (`resolveEffectiveTurnAgent`), Admin-PIN-gated 4-risk acknowledgment checklist (`TurboWarningModal` on Desktop and `confirmTurboModeEnable` on Mobile), live `TURBO` badges + Global Turbo quick-disable banner, while keeping `inspectShellCommand` blocked rules, Mandate Gate, Budget Caps, ESTOP, and guest clamping fail-closed.
- **Inline OAuth Login, MCP Credential & Setup Cards in Chat (Wave 7D · `#102`)**: Added `connect_service` interaction kind (`@sapbot/contracts`, `InteractionManager`, `connector-auth-prompts.ts`) so interactive Owner turns in Desktop (Local & VPS Remote) and Mobile display inline OAuth login and secret/token entry cards directly inside chat for MCP (`propose_install`, `enable`, `inspect`, `authenticate`, `call_mcp_tool` 401 retry) and Google Workspace / LinkedIn connectors while failing closed in non-interactive or external turns.
- **Delegated Routine Scheduling, Background Permission Alerts & Read-Only `gh` Allowlist (Wave 7D.2 · `#103`)**: Added `targetAgentId` to `create_routine` with `parentAgentId` hierarchy & anti-escalation guardrails; added `permission.blocked` WS events, Desktop OS notifications, and Bell popover **Always Allow** quick-grant (`POST /api/agents/:id/permissions`); and whitelisted strictly read-only `gh` CLI inspection commands (`repo/pr/issue/release/run` view/list, `gh status`) in `shell-parser.ts`.

### Fixed
- **Bubble-Scoped Message Hover & `Enter` Form Submission (Wave 7A · `#99`)**: Scoped floating action toolbars strictly to message bubble cards (`group/msg`) in agent & channel views, and standardized `<form onSubmit>` + `Cmd/Ctrl+Enter` (`isSubmitShortcut`) and mobile `returnKeyType="done"` across forms and modals.

## [0.5.0] - 2026-12-10

### Added & Improved
- **Auto Shadow Checkpoints & Undo Turn (Wave 5A · `#91`)**: Isolated bare git shadow store (`checkpoints/store`) with per-workspace indexes, pre-turn snapshot hooks in `BuiltinTools` & `TurnRunner` (preserving user `.git/`, `.env*`, and `node_modules/`), SQLite `v27` (`turn_checkpoints`), Admin-PIN-gated restore endpoints with pre-restore safety snapshots, and 2-click `Undo Turn` + changed-file badges in `MessageCard`.
- **Unified Command Center, Memory Graph & WAL Side Reader (Wave 5B · `#92`)**: Non-blocking `SapBotDatabase.withLongRead` pooled SQLite WAL side reader, `GET /api/command-center/overview` and `GET /api/memories/graph`, Desktop Command Center live cockpit (`CommandCenterView`), and interactive SVG Memory Knowledge Graph (`MemoryGraphPanel`) with chronological timeline filtering.
- **Eval Benchmark Suite & Cache-Forked Learning (Wave 5C · `#93`)**: Deterministic offline regression runner (`bun run eval`, 4 suites: prefix-cache byte invariance, compaction key-fact retention, skill trigger recall, and Shell AST guard precision/F1) with optional `--live` mode, byte-identical `forkFromSystemPrefix` background review with tool allowlist enforcement, and per-skill effectiveness + average token telemetry in `SkillStudioModal`.
- **Self-Service MCP Lifecycle & Capability Consent (Wave 5D · `#94`)**: Unified `mcp_manage_connections` lifecycle tool (`status`, `inspect`, `propose_install`, `enable`, `disable`, `remove`) with SSRF URL/DNS validation, Shell AST stdio validation, live `toolCount` badges, and mandatory fail-closed **Capability Consent** approval cards across Desktop and Mobile.

## [0.4.0] - 2026-12-10

### Added & Improved
- **Architecture & Performance Wave 1 (`#84`)**: Cache-safe system/tool prompt splitting, 200K token compaction defaults, throttled SQLite session persistence, virtualized message thread rendering, and inline SVG telemetry/usage charts.
- **External Connectors & Trust Boundary Wave 2 (`#85`)**: Untrusted external content screening (hidden Unicode, secret leaks, prompt injection guards), 3-tier tool risk gating (`read` / `write` / `destructive` with mandatory external publish confirmation), and native Google Workspace + LinkedIn OAuth2 connectors.
- **Budgets, Skill Studio & Atomic Task Leases Wave 3 (`#86`)**: Monthly USD budget caps per agent/workspace, Skill Studio authoring & mid-turn steering loop-guard, atomic task leases (`acquire`/`renew`/`release`), and agent organizational hierarchy (`parentAgentId` / direct reports).
- **Security, Runtime Isolation & Companion Parity Wave 4 (`#87`)**: Shell AST command guard, isolated SQLite write worker, Admin PIN & audit log parity across Desktop/VPS/Mobile, and mobile + CLI ergonomics updates.
- **Chat Responsiveness, Streaming & Channel Experience (`#76`, `#77`, `#79`, `#81`, `#82`, `#83`)**: Live thinking indicator & auto-expanded streaming steps, CLI watchdog hardening, memoized message streams, debounced drafts, delta batching, streaming Markdown & DOM layout optimizations, in-app attachment previews, inline `@mention`, live process status, header switcher, channel copy/reply/drafts, and channel lead/agent descriptions.
- **Governance & Git Attribution (`#78`, `#80`)**: Fail-closed agent governance drafts with Owner Admin PIN approval flow, plus automatic `SapBot` `Co-Authored-By` trailer injection on commits.

### Fixed
- **CI Multi-Platform Packaging (`build-platforms.yml`)**: Unset empty `CSC_LINK` / `CSC_KEY_PASSWORD` and enable `CSC_IDENTITY_AUTO_DISCOVERY=false` when code-signing secrets are absent so unsigned `macOS` and `Windows` release artifacts do not fail on empty certificate paths.

## [0.3.8] - 2026-12-07

### Added & Improved
- **Team Channels Markdown, Attachments & Drag-and-Drop (`@sapbot/contracts`, `@sapbot/core`, `@sapbot/desktop`, `@sapbot/mobile`)** *(Stage 1 · `feat/stage1-channel-attachments-markdown`)*: Added file attachment support across Desktop `ChannelWorkspaceView`, Mobile `ChannelsTabView`, and `channel-dispatch.ts` / `turn-runner.ts`; rendered channel messages with `MarkdownBody` (with safe `img` `urlTransform` validation instead of raw plain text); added drag-and-drop file staging in `ChatComposer` and `ChannelWorkspaceView`; and enforced canonical per-agent attachment authorization while blocking attachments on one-time guest summons.

### Fixed & Hardened
- **Backend Runtime, Auth & Tool Guardrails (`@sapbot/core`, `@sapbot/desktop`)** *(Stage 2 · `feat/stage2-backend-security-hardening`)*: Hardened media downloads and HTTP helpers (`http-helpers.ts`, `ipc.ts`), mailbox/agent route checks (`agents-threads-routes.ts`, `auth-routes.ts`, `builtin-collab-tools.ts`), subagent git worktree and `tool_search` handling (`builtin-tools.ts`, `tool-security.ts`), channel/orchestrator runtime dispatch (`channel-dispatch.ts`, `orchestrator.ts`, `turn-runner.ts`), and read-only shell command parsing (`shell-parser.ts`).
- **Desktop & Mobile UI/UX, Light Contrast & Accessibility (`@sapbot/desktop`, `@sapbot/mobile`)** *(Stage 3 · `feat/stage3-ui-ux-fixes`)*: Raised dark-mode subtle contrast tokens (`#868891` in `app.css` and `HORIZON.textSubtle`), fixed Light Mode contrast leaks across sidebar pills, modals, and `.sapbot-always-dark` voice canvases; migrated `AddProviderPresetModal` and `McpConfigModal` to `MotionDialog`; scoped desktop `"Usage & Host"` active states, aligned `"Team Channels"` dock parity, and added `aria-current="page"`; constrained `ResizableInspectorFrame` dynamic max width via `shared/inspector-layout.ts`; memoized `MarkdownBody` components to preserve lightbox trigger focus; added Mobile `loadingMessages` state, active-agent dock memory (`HostContext`), `accessibilityRole="tab"` + `hitSlop={6}`, theme-adaptive icons, and localized routine alerts.
- **Build, CI/CD, Docker Packaging & Rollback (`@sapbot/server`, CI, Scripts, Docs)** *(Stage 4 · `feat/stage4-build-ci-rollback`)*: Enabled `fetch-depth: 0` for full-history `audit:secrets`, added `bun run audit:deps` and `scripts/verify-release-tag.mjs` (`package.json`, `app.json`, compose default tag, and `CHANGELOG.md` validation) plus `shell: bash` on `build-windows` in `build-platforms.yml`; removed monorepo `node_modules` bloat from `apps/server/Dockerfile` via a `prod-deps` stage and pinned `uv` digest + `gh` version (with fallback to unpinned `gh` if upstream apt drops the pinned package); added standalone `Dockerfile.bundle` and `scripts/stage-server-bundle.mjs` for `sapbot-server-linux.tar.gz`; added `SAPBOT_IMAGE_TAG` versioning in `docker-compose.yml`, `.sha256` verification in `backup-pull.sh`, automatic backup/rollback in `scripts/install-mac.sh`, `scripts/` lint/typecheck + `apps/mobile` `noRestrictedImports` rules, `estop` in `sapbot-cli.mjs --help`, and updated `docs/release-checklist.md` for forward-only `v23` migrations.
- **macOS Attachment Canonicalization Fix (`@sapbot/desktop`)**: Canonicalized `managedRoot`, `tmpRoot`, and OS-picked file paths via `realOrResolved`/`realpathSync` in `apps/desktop/src/main/ipc.ts` and `apps/desktop/src/main/security-helpers.ts` so symlinked `/var` -> `/private/var` temp paths match consistently on macOS.

## [0.3.7] - 2026-12-06

### Fixed & Hardened
- **Runtime & test environment isolation (`@sapbot/core`)**: Scope `removeManagedProviderRuntime(providerId, explicitRoot)` strictly to `explicitRoot` when provided so tests never delete live managed CLIs in `SAPBOT_DATA_DIR`, `~/Library/Application Support/SapBot`, or `~/.sapbot`; add `SAPBOT_DATA_DIR`, `SAPBOT_DB_PATH`, `SAPBOT_VAULT_KEY_PATH`, `SAPBOT_WORKSPACE_DIR`, `SAPBOT_CONFIRMED_AUTH_DIR`, `SAPBOT_BRIDGE_HOST`, and `SAPBOT_BRIDGE_PORT` to `INTERNAL_PROCESS_ENV_KEYS` so agent subprocesses cannot inherit live host daemon paths; and prevent `getLatestModelManifest` with an injected mock `fetchImpl` from writing to disk under `NODE_ENV=production`.

## [0.3.6] - 2026-12-06

### Fixed & Improved
- **Sensitivity-scoped permissions & noise reduction (`@sapbot/core`, `@sapbot/desktop`)**: Tighten Mandate Gate classification (`tool-security.ts`) to remove bare `vault` false positives (`KnowledgeVault`, `obsidian-vault-sop`), exempt markdown/skill authoring from `production`/`spend`/`destructive` scans, move skills/routines/workflows out of `authority`, and classify read-only `mac_node_*` queries as `read` instead of `external`.
- **Internal vs external collaboration & safe workspace reads (`@sapbot/core`, `@sapbot/desktop`)**: Mark `send_agent_mail` as internal `write`, skip extra channel-member prompts for `full-access` owner turns, add `isReadOnlySafeShellCommand` to auto-allow benign inspection commands (`ls`, `cat`, `git status/log/diff/show/branch`, `find`, `bun test`, `tsc --noEmit`) plus `web_search`/`fetch_url` in `workspace-only` and Mac Node `scoped` mode, enable `Always Allow` on non-dangerous `run_command`, mark `mac_node_apple_app` as `isReadOnly: true`, clarify Mandate override notice in `PermissionsSubPage.tsx`, and fix the `rm -rf` regex word-boundary edge case in `DESTRUCTIVE_RE`.

## [0.3.5] - 2026-12-06

### Fixed & Improved
- **VPS GitHub CLI & persistent login (`@sapbot/server`)**: Install the official GitHub CLI (`gh`) in `apps/server/Dockerfile` and set `GH_CONFIG_DIR=/data/sapbot/.config/gh` so browser-based GitHub login works inside VPS Docker containers and persists across container rebuilds.
- **Git vs GitHub MCP clarity & clean remote errors (`@sapbot/desktop`)**: Reorder and clarify `Local Git (Optional Workspace Repo)` below `GitHub MCP Connector` in `marketplace-catalog.ts`, and strip Electron's `Error invoking remote method` boilerplate prefix from remote HTTP errors in `apps/desktop/src/preload/index.ts`.

## [0.3.4] - 2026-12-06

### Fixed & Improved
- **MCP security UX & bridge live refresh (`@sapbot/core`)**: Exempt read-only MCP queries (`isReadOnlyMcpToolName`) from triggering the `external` Mandate Gate while keeping mutating MCP actions gated; extend `isSapBotMcpBridgeToolCall` across all `mcp_sapbot_*` built-ins with read-only path checks so workspace read/list calls skip duplicate ACP prompts; live-refresh agent permissions mid-turn inside `McpBridgeServer` via `getLiveAgent`; and add an eager `call_mcp_tool` dispatcher for deferred/searchable MCP tools.
- **Activity-aware delegation & multi-account routing (`@sapbot/core`, `@sapbot/contracts`, `@sapbot/desktop`)**: Replace fixed 90s delegation timeouts with an activity-reset 180s idle watchdog and 10m default (15m max) ceiling; add per-provider `failover` vs `round-robin` pool strategies; separate per-agent pinning in `ProviderModelPicker` from global default activation; and show pinned-agent indicators in provider settings.
- **Desktop chat & sidebar polish (`@sapbot/desktop`)**: Refine chat prose (`0.84375rem`), bubble (`13.5px`), and composer (`13px`) sizing; widen chat/composer containers to `max-w-[1040px]` when sidebars collapse; guarantee bottom scroll on mount/tab-remount/thread switch; and unify `WorkspaceSidebar` agent row sizing across all sections.

## [0.3.3] - 2026-12-06

### Fixed & Hardened
- **Pi native tool enforcement (`@sapbot/core`)**: Translate agent `permissionMode` (`ask` → `read,grep,find,ls`; `workspace-only` → `read,grep,find,ls,write,edit`) and `runtimePolicy` rules (`toolAllowlist`, `toolDenylist`, `allowedActionCategories`) into explicit Pi CLI `--tools` / `--no-tools` arguments in `PiRpcDriver`.
- **Direct unproxied MCP boundary & UI notices (`@sapbot/core`, `@sapbot/desktop`)**: Prevent `buildMcpServerEntries()` from duplicating connected MCP servers already proxied through `mcpBridge` (`sapbot`), block unproxied direct MCP fallbacks when `permissionMode !== "full-access"`, custom `runtimePolicy`, or OAuth is active, and update Inspector permission scope notices to match runtime enforcement.
- **macOS Dev/Release profile isolation (`@sapbot/core`, `@sapbot/desktop`)**: Respect `SAPBOT_DATA_DIR` in `getSapBotProviderAccountsRoot()` on macOS, propagate `desktopPaths.userDataDir` to `SAPBOT_DATA_DIR` when unset in Electron main so unpackaged Dev profiles stay isolated in `SapBot-Dev`, and extend file/Seatbelt protection to `SapBot-Dev`.
- **Dependencies**: Updated `dompurify` in `bun.lock` (`3.4.18` → `3.5.1`) to resolve upstream advisory `GHSA-hrxw-jjj6-2g2j`.

## [0.3.2] - 2026-12-04

### Fixed
- **Linux server bundle & Android CI (`CI`)**: Strip `devDependencies` (containing `"catalog:"` entries such as `@types/node` and `typescript`) from the staged `sapbot-server-linux.tar.gz` `package.json` so `npm install --omit=dev` succeeds, and raise `build-android` CI `timeout-minutes` from `35` to `60` so multi-ABI CMake/Gradle APK builds complete without hitting the 35-minute cutoff.

## [0.3.1] - 2026-12-04

### Fixed
- Revalidate WebSocket tickets against device status and expiry, and invalidate outstanding tickets on logout, revocation, token rotation, and bridge pause.
- Stop context recovery and provider failover after potentially mutating tool activity, including MCP bridge calls and tool errors, to avoid replaying external actions.
- Dispose pending QuickJS promises and ignore late host callbacks safely when code or browser scripts return early or time out.
- Validate Meeting Notes agent/thread ownership before processing and persistence, and select the thread's owner when no agent is specified.
- Reject unknown or removed AI providers instead of routing their requests to another service. Invalid agent provider changes are rejected before saving, and stale queued/background turns report a provider error.
- Block HTTP redirects for provider chat, model discovery, authentication checks, token refresh, and quota requests so credentials and prompts stay at the configured endpoint. Configure the final endpoint URL directly when a proxy previously relied on redirects.
- **Provider completion validation (`@sapbot/core`)**: Reject incomplete OpenAI-compatible and Anthropic streams before executing pending tools, block tool instructions cut off by token limits, and report missing completion events from Claude, Codex, OpenCode, and Pi even when their CLI exits successfully. Preserve partial text and user cancellation while keeping subsequent turns usable.
- **Provider session lifecycle (`@sapbot/core`)**: Bound CLI/ACP inactivity to 120 seconds and ACP setup RPCs to 30 seconds, pause deadlines during SapBot permission decisions, reject malformed ACP session IDs and unapplied model selections, respect resume capabilities and propagate unexpected load failures, refresh instructions on resumed sessions, and keep HTTP error-body reads under the request timeout. Active output extends the idle deadline; no database migration is required.
- **Provider account health (`@sapbot/core`, `@sapbot/desktop`)**: Require token evidence instead of email/client metadata for Antigravity discovery, reject invalid ACP probe session IDs, expire protocol auth confirmations after 24 hours, and report failed/unsupported logout without deleting the account. Account routing now uses the UI quota snapshot, respects independent cooldowns and quota windows, and ranks missing subscription profiles below usable accounts. Failed logout remains visible and preserves the selected account in the picker; Settings account removal is explicitly local to SapBot.
- **Provider compatibility and usage (`@sapbot/core`, `@sapbot/contracts`)**: Distinguish configured keyless endpoints from verified model-list reachability; reconcile Claude text per message/block; emit Anthropic cumulative usage as deltas; restrict live model lists to discovered IDs and cost estimates to explicit provider/model rates. Pi now rejects unsupported generic SapBot API keys with native authentication guidance, reports completed assistant usage, bounds stdout/event buffering, handles modern settled events, and advertises its ephemeral session behavior accurately.
- **Antigravity token parity, CLI sign-out & Linux server bundle (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/contracts`, CI)**: Hydrate missing `antigravity-acp` OAuth tokens from sibling `antigravity-cli` credentials so ACP chat sessions do not fail with `auth_required` when CLI login is present; clean both `antigravity-cli` and `antigravity-acp` token files plus whole-provider subscription rows on confirmed sign-out; surface the Desktop Sign Out control for ACP-logout providers (`antigravity`, `copilot`, `mistral`) and single-account OAuth sessions; clarify OAuth login `actionHint` in `classifyUserError`; and resolve `catalog:` versions in `build-platforms.yml` when packaging `sapbot-server-linux.tar.gz`.

## [0.3.0] - 2026-12-03

### Added
- **Unified MCP OAuth 2.1 & 1-Click Connector Authentication (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/contracts`)**: Added RFC 9728 / RFC 8414 / RFC 7591 MCP OAuth 2.1 browser authorization with PKCE, dynamic client registration, encrypted token refresh, and 1-click OAuth flows for Notion, Linear, Slack, GitHub, and Google connectors.
- **Smart Permissions, Live Full-Access Auto-Approve & Per-Server MCP Policies (`@sapbot/core`, `@sapbot/desktop`)**: Upgraded permission enforcement to honor live `full-access` transitions mid-turn without repeated confirmation prompts, eliminated double-gating across built-in and MCP tools, and added per-server *Always Allow* MCP rules.
- **Global Emergency Stop (ESTOP), QuickJS Browser Sandbox & Layered Electron Hardening (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/server`, `@sapbot/contracts`)**: Added global ESTOP controls (`GET`/`POST`/`DELETE /api/estop` + WebSocket `estop.updated`) to halt cron, channels, and active turns on demand; isolated browser `run_script` evaluation inside a QuickJS WebAssembly sandbox; added Electron Fuses (`electron-builder.yml`), `trusted-ipc` sender-origin enforcement, ReDoS-safe secret/card value scrubbing, AST shell config-file protection, zip-safe skill validation, loop/hopper guards (`BotLoopGuard`), and mailbox idempotency keys.
- **Resilient Cron Scheduling, Subagent Git Worktrees, `execute_code` & Skill Curator (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/contracts`)**: Added rate-limit `quota_hold` backoff, `missed_runs` catch-up recovery (`catchUpMissed`), at-most-once cron delivery tracking, isolated `.worktrees/subagent-*` Git worktrees for parallel subagents, sandboxed `execute_code` batch scripting with schema coercion, automated Skill Curator lifecycle (`active` / `stale` / `archived`) with regex safety scanning and SHA-256 rollback ledger, and structured user errors with `errorReference` codes.
- **macOS Quick Spotlight, Non-Focus Status Pill HUD, Window OCR & Meeting Notes (`@sapbot/core`, `@sapbot/desktop`, `@sapbot/server`, `@sapbot/mobile`)**: Added global Quick Spotlight (`CommandOrControl+Shift+Space`), non-focus floating Status Pill HUD, full-screen-auxiliary HUD overlay behavior (`visibleOnFullScreen`), Window Capture + Apple Vision OCR + Accessibility Element Picker (`screen-context.ts`), Meeting Notes recording & AI summarization (`meeting_notes` SQLite `v23`), HTTP `/api/meetings` bridge routes, and full Mobile companion parity (`EstopAndMeetingsSection`, `catchUpMissed` toggles).
- **Universal Provider Auth Discovery & Drivers (`@sapbot/core`, `@sapbot/contracts`)**: Added protocol-first authentication confirmation (`auth-confirmation-store.ts`), macOS Keychain account discovery (`keychain-helper.ts`), live `provider-status-probe.ts`, unified ACP `session/set_mode` fallback, and dedicated `PiRpcDriver` (`pi --mode rpc`) alongside `grok agent stdio`.
- **Windows/Android Cross-Platform Packaging & Local macOS Installer (`@sapbot/desktop`, `@sapbot/mobile`, CI)**: Added Windows (`win32`) and Android build targets in `build-platforms.yml` and streamlined local signed macOS deployment via `scripts/install-mac.sh`.

### Fixed & Hardened
- **Mobile Gestures, Deep Links, Voice Cleanup & Thread Race (`@sapbot/mobile`)**: Moved `FullscreenDesktopModal` HUD restore (`Bar · 1x`) and Retry overlays outside `PanResponder` capture so buttons respond reliably; kept trackpad relative dragging active when drag lock is enabled; persisted Remote Desktop Admin PIN cleanly on modal submit; added `app/+native-intent.tsx` and error resets for `sapbot://pair` deep links; blocked silent raw-token WebSocket fallback on `401`/`403` `ws-ticket` errors; added strict storage read guards on paired host mutations; fixed Android `KeyboardSheetModal` keyboard lift; deduped resume REST refetches; cleaned temporary voice recordings across standby/chat flows with `HostContext` mic coordination; fixed new-thread first-message race in `chat/[agentId].tsx`; added missing `build:android:preview` script; and added iOS `NSFaceIDUsageDescription` + automatic light/dark appearance alignment.
- **Core Security, Vault Integrity & Runtime Stability (`@sapbot/core`)**: Extended `shell-guardrails` to unwrap wrapper commands (`env`, `command`, `nohup`, `nice`, `time`, `timeout`, `xargs`, `exec`, `stdbuf`), inspect flag-embedded paths and normalized quotes/escapes, and escalate unresolved `$VAR` mutations; scoped `request_api_key`/`save_api_key` secrets to the calling agent; validated AES-256-GCM IV/tag hex lengths and forced auth-tag verification on empty ciphertexts in `VaultStore`; rejected whitespace-only `X-SapBot-Backup-Passphrase` headers with HTTP `400`; gated `browserProfile`, `allowAutomation`, and `maxTurnsPerHour` escalations + privileged duplicates behind Admin PIN; propagated Admin PIN state cleanly across Mac Node `remoteDesktop.createSession`; cleaned `TurnRunner` cancellation metadata and atomic queue reservations; replaced in-memory `hasDeliveredOutboundByDeliveryKey` & `readMessageWindow` scans with SQL queries plus surrogate-safe UTF-16 compaction trimming; added Discord/Slack per-thread serialization and live-bridge tick re-entrancy locks; stripped Electron/host CLI env vars from `usage-limits` subprocesses and bounded token/quota caches.
- **Desktop Lifecycle, IPC Guards, Zoom Scaling & Windows/Linux Support (`@sapbot/desktop`)**: Added single-instance lock, `bootstrap()` fatal error handling, and awaited `HostBridgeServer` shutdown before closing SQLite; normalized and blocked path traversal / encoded `..` / CRLF in `remoteHttpRequest`; unified preload & shared-bridge Admin PIN caching with clear-on-switch handling and transient `initReady` recovery; routed `.zip` bundle export through working failover routes and session Admin PIN without mutating `profile.url`; fixed `EmbeddedBrowserManager.onStateChange` multi-listener support, Windows case-insensitive `sapbot-media://` containment, renderer origin checks on permissions, CUA remote highlights and transparent background, Voice HUD hide deduping, and binary WS frame decoding; scaled `WebContentsView` bounds for CSS zoom; adapted top-bar traffic-light inset, Finder/Explorer labels, CLI paths, and macOS-only translucency/shortcut copy across platforms; and wrapped `AdminPinUnlockModal` & `BundleImportWizardModal` in `MotionDialog`.
- **Headless Server, Docker, CI/CD & Documentation (`@sapbot/server`, CI, Docs)**: Added `--help`/`--version` and unknown-flag rejection + missing-DB `--export-backup` guard; added symlink/hardlink rejection, custom `SAPBOT_WORKSPACE_DIR` handling, missing `.vault-key` fail-closed protection, and atomic DB/key/workspace rollback in `importServerBackup`; enforced async DNS SSRF validation on browser proxies (`resolveAndValidatePublicHost`); propagated `DISPLAY` to Linux Remote Desktop commands; deduplicated `Dockerfile` desktop packages and enabled `tini -g` reaping with case-insensitive `SAPBOT_DESKTOP_MODE`; upgraded `build-platforms.yml` with a `verify` gate, self-contained `sapbot-server-linux.tar.gz`, `latest*.yml`/`.blockmap` uploads, tag GitHub Releases + `SHA256SUMS.txt`, and SHA-pinned actions; streamed git history scanning in `scan-history-secrets.ts`; and aligned `docs/ARCHITECTURE.md` (`v20`, Windows/Android) and `docs/release-checklist.md`.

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
