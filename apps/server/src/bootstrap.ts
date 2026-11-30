import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  HostBridgeServer,
  readBridgePairingSnapshot,
  resolvePortableVaultKeyHex,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "@sapbot/core";
import { PlaywrightBrowserManager } from "./playwright-browser.js";

export const SERVER_VERSION = "0.2.2";

export interface ServerRuntimeConfig {
  dataDir: string;
  dbPath: string;
  vaultKeyFilePath: string;
  workspaceRoot: string;
  host: string;
  port: number;
  publicUrl?: string;
  trustProxy: boolean;
  computerName?: string;
  desktopMode?: boolean;
  remoteDesktopEnabled?: boolean;
  explicitRemoteDesktopEnabled?: boolean;
  remoteControlRequireApproval?: boolean;
  explicitRemoteControlRequireApproval?: boolean;
  computerUseEnabled?: boolean;
  explicitComputerUseEnabled?: boolean;
  routinePollMs?: number;
  seedDefaultAgent?: boolean;
}

export interface ServerCliAction {
  kind: "serve" | "print-pairing" | "export-backup" | "import-backup";
  backupDest?: string;
  backupSource?: string;
  passphrase?: string;
}

export function parseServerCliAction(argv: readonly string[]): ServerCliAction {
  let action: ServerCliAction = { kind: "serve" };
  let passphrase: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--print-pairing") {
      action = { kind: "print-pairing" };
      continue;
    }
    if (arg === "--export-backup") {
      const dest = argv[i + 1];
      if (!dest || dest.startsWith("-")) {
        throw new Error("Missing destination path after --export-backup <dest.db>");
      }
      action = { kind: "export-backup", backupDest: path.resolve(dest) };
      i += 1;
      continue;
    }
    if (arg === "--import-backup") {
      const src = argv[i + 1];
      if (!src || src.startsWith("-")) {
        throw new Error("Missing source path after --import-backup <src.db>");
      }
      action = { kind: "import-backup", backupSource: path.resolve(src) };
      i += 1;
      continue;
    }
    if (arg === "--passphrase") {
      const val = argv[i + 1];
      if (!val || val.startsWith("-")) {
        throw new Error("Missing value after --passphrase <secret>");
      }
      passphrase = val.trim();
      i += 1;
      continue;
    }
    if (arg?.startsWith("--passphrase=")) {
      const val = arg.slice("--passphrase=".length).trim();
      if (!val) {
        throw new Error("Missing value in --passphrase=<secret>");
      }
      passphrase = val;
    }
  }
  if (passphrase && (action.kind === "export-backup" || action.kind === "import-backup")) {
    return { ...action, passphrase };
  }
  return action;
}

function parseOptionalBoolFlag(rawValue: string | undefined): boolean | undefined {
  const normalized = rawValue?.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return undefined;
}

export function resolveServerConfig(env: NodeJS.ProcessEnv = process.env): ServerRuntimeConfig {
  const defaultDataDir = path.join(os.homedir(), ".sapbot-server");
  const dataDir = path.resolve(env.SAPBOT_DATA_DIR?.trim() || defaultDataDir);
  const dbPath = path.resolve(env.SAPBOT_DB_PATH?.trim() || path.join(dataDir, "sapbot.db"));

  const explicitVaultKey = env.SAPBOT_VAULT_KEY_PATH?.trim();
  const sidecarVaultKey = `${dbPath}.vault-key`;
  const dotVaultKey = path.join(path.dirname(dbPath), ".vault-key");
  const vaultKeyFilePath = explicitVaultKey
    ? path.resolve(explicitVaultKey)
    : existsSync(sidecarVaultKey)
      ? sidecarVaultKey
      : dotVaultKey;

  const workspaceRoot = path.resolve(
    env.SAPBOT_WORKSPACE_DIR?.trim() || path.join(path.dirname(dbPath), "SapBot"),
  );
  const publicUrl = env.SAPBOT_PUBLIC_URL?.trim() || undefined;
  const host = env.SAPBOT_BRIDGE_HOST?.trim() || (publicUrl ? "0.0.0.0" : "127.0.0.1");
  const rawPort = Number(env.SAPBOT_BRIDGE_PORT?.trim() || "4820");
  const port = Number.isInteger(rawPort) && rawPort >= 0 && rawPort <= 65535 ? rawPort : 4820;
  const trustProxy = parseOptionalBoolFlag(env.SAPBOT_TRUST_PROXY) ?? Boolean(publicUrl);
  const computerName = env.SAPBOT_COMPUTER_NAME?.trim() || undefined;
  const rawDesktopMode = env.SAPBOT_DESKTOP_MODE?.trim().toLowerCase();
  const desktopMode = rawDesktopMode === "1" || rawDesktopMode === "true" || rawDesktopMode === "xvfb";
  const parsedRdEnabled = parseOptionalBoolFlag(env.SAPBOT_REMOTE_DESKTOP_ENABLED);
  const remoteDesktopEnabled = parsedRdEnabled ?? (desktopMode ? true : undefined);
  const parsedRdApproval = parseOptionalBoolFlag(env.SAPBOT_REMOTE_CONTROL_REQUIRE_APPROVAL);
  const remoteControlRequireApproval = parsedRdApproval ?? (desktopMode ? false : undefined);
  const parsedCuEnabled = parseOptionalBoolFlag(env.SAPBOT_COMPUTER_USE_ENABLED);
  const computerUseEnabled = parsedCuEnabled ?? (desktopMode ? true : undefined);

  return {
    dataDir,
    dbPath,
    vaultKeyFilePath,
    workspaceRoot,
    host,
    port,
    publicUrl,
    trustProxy,
    computerName,
    desktopMode,
    remoteDesktopEnabled,
    explicitRemoteDesktopEnabled: parsedRdEnabled !== undefined,
    remoteControlRequireApproval,
    explicitRemoteControlRequireApproval: parsedRdApproval !== undefined,
    computerUseEnabled,
    explicitComputerUseEnabled: parsedCuEnabled !== undefined,
  };
}

export function readServerPairingSnapshot(config: ServerRuntimeConfig = resolveServerConfig()): {
  environmentId: string;
  name: string;
  mode: "local" | "vps";
  publicUrl: string | null;
  lanUrls: string[];
  pairingUrl: string;
} {
  mkdirSync(config.dataDir, { recursive: true });
  mkdirSync(path.dirname(config.dbPath), { recursive: true });

  const db = new SapBotDatabase(config.dbPath, {
    vaultKeyFilePath: config.vaultKeyFilePath,
  });
  try {
    if (config.computerName && db.getSetting("server_settings") === null) {
      db.updateServerSettings({ computerName: config.computerName });
    }
    const snapshot = readBridgePairingSnapshot({
      db,
      port: config.port,
      publicUrl: config.publicUrl,
      mode: "vps",
    });
    return {
      environmentId: snapshot.environmentId,
      name: snapshot.name,
      mode: snapshot.mode,
      publicUrl: snapshot.publicUrl,
      lanUrls: snapshot.lanUrls,
      pairingUrl: snapshot.pairingUrl,
    };
  } finally {
    db.close();
  }
}

export interface RunningSapBotServer {
  config: ServerRuntimeConfig;
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  orchestrator: SapBotOrchestrator;
  browserManager: PlaywrightBrowserManager;
  bridge: HostBridgeServer;
  stop: () => Promise<void>;
}

async function seedDefaultAgentIfEmpty(orchestrator: SapBotOrchestrator): Promise<void> {
  if (orchestrator.listAgents().length > 0) return;
  const providers = await orchestrator.listProviders();
  const preferredOrder = [
    "claude",
    "codex",
    "antigravity",
    "gemini",
    "grok",
    "opencode",
    "ollama",
    "openai",
  ] as const;
  const defaultProvider =
    preferredOrder.find((id) => providers.find((p) => p.id === id && p.available)) ?? "claude";

  orchestrator.createAgent({
    name: "SapBot Assistant",
    role: "Personal Engineer & Strategist",
    accent: "sky",
    providerId: defaultProvider,
    systemPrompt: "",
    permissionMode: "workspace-only",
  });
}

export interface ServerBackupImportResult {
  dbPath: string;
  keyFilePath: string | null;
  previousBackupPath: string | null;
  workspaceRestored: boolean;
}

export function importServerBackup(
  sourceDbPath: string,
  config: ServerRuntimeConfig = resolveServerConfig(),
  options?: { passphrase?: string },
): ServerBackupImportResult {
  const resolvedSrc = path.resolve(sourceDbPath);
  if (!existsSync(resolvedSrc)) {
    throw new Error(`Backup database not found: ${resolvedSrc}`);
  }
  const srcBytes = readFileSync(resolvedSrc);
  const sqliteHeader = "SQLite format 3\0";
  if (srcBytes.subarray(0, sqliteHeader.length).toString("utf8") !== sqliteHeader) {
    throw new Error(`File is not a valid SQLite 3 database: ${resolvedSrc}`);
  }

  const effectivePassphrase =
    options?.passphrase?.trim() || process.env.SAPBOT_BACKUP_PASSPHRASE?.trim() || undefined;
  const candidateKeyPaths = [`${resolvedSrc}.vault-key`, path.join(path.dirname(resolvedSrc), ".vault-key")];
  const srcKeyPath = candidateKeyPaths.find((p) => existsSync(p)) ?? null;
  let keyHex: string | null = null;
  if (srcKeyPath) {
    const rawKey = readFileSync(srcKeyPath, "utf8").trim();
    try {
      keyHex = resolvePortableVaultKeyHex(rawKey, effectivePassphrase);
    } catch (err) {
      throw new Error(
        `Invalid vault key in ${srcKeyPath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const resolvedDestDb = path.resolve(config.dbPath);
  mkdirSync(config.dataDir, { recursive: true });
  mkdirSync(path.dirname(resolvedDestDb), { recursive: true });
  mkdirSync(config.workspaceRoot, { recursive: true });

  let previousBackupPath: string | null = null;
  const dotVaultKeyPath = path.join(path.dirname(resolvedDestDb), ".vault-key");
  const sidecarVaultKeyPath = `${resolvedDestDb}.vault-key`;
  if (existsSync(resolvedDestDb)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    previousBackupPath = `${resolvedDestDb}.pre-import-${stamp}.bak`;
    copyFileSync(resolvedDestDb, previousBackupPath);
    const existingKeyPath = existsSync(sidecarVaultKeyPath)
      ? sidecarVaultKeyPath
      : existsSync(dotVaultKeyPath)
        ? dotVaultKeyPath
        : existsSync(config.vaultKeyFilePath)
          ? config.vaultKeyFilePath
          : null;
    if (existingKeyPath) {
      copyFileSync(existingKeyPath, `${previousBackupPath}.vault-key`);
      try {
        chmodSync(`${previousBackupPath}.vault-key`, 0o600);
      } catch {
        // Ignore on filesystems without POSIX mode bits
      }
    }
  }

  rmSync(`${resolvedDestDb}-wal`, { force: true });
  rmSync(`${resolvedDestDb}-shm`, { force: true });
  rmSync(`${resolvedDestDb}-journal`, { force: true });
  copyFileSync(resolvedSrc, resolvedDestDb);

  let restoredKeyPath: string | null = null;
  if (keyHex) {
    const targetKeyPaths = Array.from(
      new Set([sidecarVaultKeyPath, dotVaultKeyPath, path.resolve(config.vaultKeyFilePath)]),
    );
    for (const target of targetKeyPaths) {
      writeFileSync(target, `${keyHex}\n`, { encoding: "utf8", mode: 0o600 });
      try {
        chmodSync(target, 0o600);
      } catch {
        // Ignore on filesystems without POSIX mode bits
      }
    }
    restoredKeyPath = sidecarVaultKeyPath;
  }

  let workspaceRestored = false;
  const workspaceArchivePath = `${resolvedSrc.replace(/\.db$/i, "")}.workspace.tar.gz`;
  if (existsSync(workspaceArchivePath)) {
    const entriesRaw = execFileSync("tar", ["-tzf", workspaceArchivePath], { encoding: "utf8" });
    const entries = entriesRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const entry of entries) {
      if (path.isAbsolute(entry) || entry.split(/[\\/]/).includes("..")) {
        throw new Error(`Unsafe archive path in workspace backup: ${entry}`);
      }
    }
    execFileSync("tar", ["-xzf", workspaceArchivePath, "-C", path.dirname(config.workspaceRoot)], {
      stdio: "ignore",
    });
    workspaceRestored = true;
  }

  // Verify the restored SQLite DB and vault key open cleanly
  const verifyDb = new SapBotDatabase(resolvedDestDb, {
    vaultKeyFilePath: restoredKeyPath ?? config.vaultKeyFilePath,
  });
  verifyDb.close();

  return {
    dbPath: resolvedDestDb,
    keyFilePath: restoredKeyPath,
    previousBackupPath,
    workspaceRestored,
  };
}

export async function startSapBotServer(
  config: ServerRuntimeConfig = resolveServerConfig(),
): Promise<RunningSapBotServer> {
  mkdirSync(config.dataDir, { recursive: true });
  mkdirSync(path.dirname(config.dbPath), { recursive: true });

  const db = new SapBotDatabase(config.dbPath, {
    vaultKeyFilePath: config.vaultKeyFilePath,
  });
  const hadExistingPersonalSettings = db.getSetting("personal_settings") !== null;
  const hadExistingServerSettings = db.getSetting("server_settings") !== null;
  const workspaceManager = new WorkspaceManager(config.workspaceRoot);

  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    mode: "vps",
    version: SERVER_VERSION,
    ...(config.routinePollMs !== undefined ? { routinePollMs: config.routinePollMs } : {}),
  });

  const browserManager = new PlaywrightBrowserManager({
    dataDir: config.dataDir,
    getProfiles: () => orchestrator.getServerSettings().browserProfiles,
    getProxies: () =>
      orchestrator.listBrowserProxies().map((proxy) => {
        const secret = orchestrator.getBrowserProxySecret(proxy.id);
        return {
          id: proxy.id,
          name: proxy.name,
          scheme: proxy.scheme,
          host: proxy.host,
          port: proxy.port,
          username: proxy.username,
          password: secret?.password ?? null,
          enabled: proxy.enabled,
        };
      }),
    lookupVaultSecret: (vaultId, agentId) => orchestrator.resolveAnyVaultCredentialWithMeta(vaultId, agentId),
  });

  orchestrator.setBrowserActionHandler((input, agentId) => browserManager.executeAction(input, agentId));
  orchestrator.setBrowserStateHandler(() => browserManager.getState());
  orchestrator.setBrowserControlHandlers({
    setTakeover: (enabled, tabId) => browserManager.setTakeover(enabled, tabId),
    startRecorder: (tabId) => browserManager.startRecorder(tabId),
    stopRecorder: (tabId) => browserManager.stopRecorder(tabId),
    captureFrame: (tabId, options) => browserManager.capturePreviewFrame(tabId, options),
    dispatchInput: (tabId, input) => browserManager.dispatchViewerInput(tabId, input),
  });
  browserManager.onStateChange((state) => {
    orchestrator.notifyBrowserStateUpdated(state);
  });

  if (!hadExistingPersonalSettings && !config.publicUrl && config.host !== "127.0.0.1") {
    orchestrator.updatePersonalSettings({ mobileNetworkRoute: "direct-all" });
  }

  const explicitCuEnabled =
    config.explicitComputerUseEnabled ??
    parseOptionalBoolFlag(process.env.SAPBOT_COMPUTER_USE_ENABLED) !== undefined;
  if (
    config.computerUseEnabled !== undefined &&
    (explicitCuEnabled || db.getSetting("computer_use_enabled") === null)
  ) {
    orchestrator.setComputerUseEnabled(config.computerUseEnabled);
  }

  const startupSettingsPatch: Partial<ReturnType<typeof orchestrator.getServerSettings>> = {};
  if (config.computerName && !hadExistingServerSettings) {
    startupSettingsPatch.computerName = config.computerName;
  }
  const explicitRdEnabled =
    config.explicitRemoteDesktopEnabled ??
    parseOptionalBoolFlag(process.env.SAPBOT_REMOTE_DESKTOP_ENABLED) !== undefined;
  if (config.remoteDesktopEnabled !== undefined && (explicitRdEnabled || !hadExistingServerSettings)) {
    startupSettingsPatch.remoteDesktopEnabled = config.remoteDesktopEnabled;
  }
  const explicitRdApproval =
    config.explicitRemoteControlRequireApproval ??
    parseOptionalBoolFlag(process.env.SAPBOT_REMOTE_CONTROL_REQUIRE_APPROVAL) !== undefined;
  if (
    config.remoteControlRequireApproval !== undefined &&
    (explicitRdApproval || !hadExistingServerSettings)
  ) {
    startupSettingsPatch.remoteControlRequireApproval = config.remoteControlRequireApproval;
  }
  if (Object.keys(startupSettingsPatch).length > 0) {
    orchestrator.updateServerSettings(startupSettingsPatch);
  }

  const relocated = orchestrator.reconcilePortablePaths();
  if (relocated.relocatedAgents > 0 || relocated.relocatedAttachments > 0) {
    console.log(
      `[SapBotServer] Relocated ${relocated.relocatedAgents} agent workspace(s) and ${relocated.relocatedAttachments} attachment path(s) to ${workspaceManager.baseRoot}`,
    );
  }

  if (config.seedDefaultAgent === true || process.env.SAPBOT_SEED_DEFAULT_AGENT === "1") {
    await seedDefaultAgentIfEmpty(orchestrator);
  }

  const bridge = new HostBridgeServer({
    orchestrator,
    host: config.host,
    port: config.port,
    publicUrl: config.publicUrl,
    mode: "vps",
    version: SERVER_VERSION,
    trustProxy: config.trustProxy,
    failOnPortInUse: config.port !== 0,
  });

  await bridge.start();
  browserManager.startMaintenance();

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await bridge.stop();
    await browserManager.close();
    await orchestrator.disposeAsync();
    db.close();
  };

  return {
    config,
    db,
    workspaceManager,
    orchestrator,
    browserManager,
    bridge,
    stop,
  };
}
