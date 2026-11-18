# SapBot Architecture & Extension Guide

## Architectural Principles

1. **Strict Package Boundaries** (`biome.json` enforces `noRestrictedImports`):
   - `@sapbot/contracts` imports zero Node.js, Electron, or React APIs so core, desktop main, desktop renderer, and iOS share identical types and Zod validators.
   - `@sapbot/core` contains all persistence, workspace isolation, provider execution, queueing, and LAN/Tailscale HTTP+WebSocket hosting.
   - `@sapbot/desktop` separates privileged main process (`src/main`) from a sandboxed renderer (`src/renderer`, `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`) bridged strictly through typed preload IPC (`src/preload/index.ts`).
2. **Zero-Native-Addon SQLite (`node:sqlite`)**:
   - Uses built-in `DatabaseSync` in WAL mode (`PRAGMA foreign_keys = ON`, incremental schema migrations via `schema_migrations`), eliminating native C++ rebuild pain across Bun, Electron, and macOS updates.
3. **Resilient Per-Agent FIFO Queue**:
   - Rapid prompts from Desktop or iPhone append immediately to `message_queue` and execute sequentially per agent while preserving independent parallelism across different agents.
   - On startup, `recoverInterruptedState()` marks any orphaned `streaming`/`running` rows cleanly back to `aborted`/`idle`.

## Adding New Features (Extensible Roadmap)

- **Add a new AI Provider**:
  1. Add the provider ID and descriptor to `packages/contracts/src/providers.ts`.
  2. Route it inside `packages/core/src/providers/registry.ts` (reuse `OpenAiCompatibleDriver`, `AcpDriver`, or add a dedicated `ProviderDriver`).
- **Add Built-in Agent Tools / MCP Support**:
  - Extend `TurnEvent` in `packages/core/src/providers/driver.ts` and register shared MCP servers or tool runners inside `SapBotOrchestrator` (`packages/core/src/runtime/orchestrator.ts`).
- **Desktop Packaging (`SapBot.app` DMG) & Standalone iPhone Build**:
  - Add `electron-builder` or `electron-forge` packaging config in `apps/desktop` and Apple Developer code signing + EAS / Xcode archive in `apps/mobile`.
- **Voice Input & Push Notifications**:
  - Add audio capture/transcription routes to `HostBridgeServer` (`packages/core/src/server/host-bridge-server.ts`) and local APNs/expo-notifications triggers when turns complete.
