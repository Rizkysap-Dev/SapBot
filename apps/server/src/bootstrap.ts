import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  HostBridgeServer,
  readBridgePairingSnapshot,
  resolvePortableVaultKeyHex,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "@sapbot/core";
import QRCode from "qrcode";
import { PlaywrightBrowserManager } from "./playwright-browser.js";

export const SERVER_VERSION = "0.12.0";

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
  kind: "serve" | "print-pairing" | "export-backup" | "import-backup" | "drill-backup" | "help" | "version";
  backupDest?: string;
  backupSource?: string;
  passphrase?: string;
  jsonOnly?: boolean;
}

export function getServerCliHelpText(): string {
  return [
    "SapBot Headless & Virtual-Desktop Server",
    "",
    "Usage:",
    "  sapbot-server [options]",
    "",
    "Options:",
    "  --print-pairing              Print bridge descriptor, pairing token & terminal QR code, then exit",
    "  --json                       With --print-pairing, emit JSON only (suppress terminal QR banner)",
    "  --export-backup <dest.db>    Export a portable backup. The database is not encrypted.",
    "  --import-backup <src.db>     Import portable database, vault key & workspace archive",
    "  --drill-backup <src.db|.zip> Run an isolated read-only restore drill against a .db or .zip backup",
    "  --passphrase <secret>        Protect/decrypt the vault key or encrypted portable backup archive",
    "  --version, -v                Print server version",
    "  --help, -h                   Show this help message",
  ].join("\n");
}

export function parseServerCliAction(argv: readonly string[]): ServerCliAction {
  let action: ServerCliAction = { kind: "serve" };
  let passphrase: string | undefined;
  let jsonOnly = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      return { kind: "help" };
    }
    if (arg === "--version" || arg === "-v") {
      return { kind: "version" };
    }
    if (arg === "--print-pairing") {
      action = { kind: "print-pairing" };
      continue;
    }
    if (arg === "--json") {
      jsonOnly = true;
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
    if (arg === "--drill-backup") {
      const src = argv[i + 1];
      if (!src || src.startsWith("-")) {
        throw new Error("Missing backup path after --drill-backup <src.db|src.zip>");
      }
      action = { kind: "drill-backup", backupSource: path.resolve(src) };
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
      continue;
    }
    if (arg?.startsWith("-")) {
      throw new Error(`Unknown CLI flag: ${arg}. Run with --help to see supported options.`);
    }
  }
  if (
    passphrase &&
    (action.kind === "export-backup" || action.kind === "import-backup" || action.kind === "drill-backup")
  ) {
    return { ...action, passphrase };
  }
  if (jsonOnly && action.kind === "print-pairing") {
    return { ...action, jsonOnly: true };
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
  pairingToken: string;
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
      pairingToken: snapshot.token,
      pairingUrl: snapshot.pairingUrl,
    };
  } finally {
    db.close();
  }
}

export async function renderPairingTerminalQr(pairingUrl: string): Promise<string> {
  return QRCode.toString(pairingUrl, {
    type: "terminal",
    small: true,
    errorCorrectionLevel: "L",
  });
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

function sourceDbRequiresVaultKey(dbPath: string): boolean {
  const probeDir = mkdtempSync(path.join(os.tmpdir(), "sapbot-probe-"));
  const probePath = path.join(probeDir, "probe.db");
  let probeDb: DatabaseSync | null = null;
  try {
    copyFileSync(dbPath, probePath);
    probeDb = new DatabaseSync(probePath);
    probeDb.exec("PRAGMA query_only = ON;");
    const hasTable = (tableName: string): boolean => {
      const row = probeDb
        ?.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
        .get(tableName);
      return Boolean(row);
    };
    const countRows = (sql: string): number => {
      const row = probeDb?.prepare(sql).get() as { cnt?: number } | undefined;
      return Number(row?.cnt ?? 0);
    };
    if (hasTable("vault_items") && countRows("SELECT COUNT(*) AS cnt FROM vault_items") > 0) {
      return true;
    }
    if (
      hasTable("browser_proxies") &&
      countRows("SELECT COUNT(*) AS cnt FROM browser_proxies WHERE password_encrypted IS NOT NULL") > 0
    ) {
      return true;
    }
    if (
      hasTable("provider_accounts") &&
      countRows("SELECT COUNT(*) AS cnt FROM provider_accounts WHERE encrypted_api_key IS NOT NULL") > 0
    ) {
      return true;
    }
    if (
      hasTable("connector_credentials") &&
      countRows("SELECT COUNT(*) AS cnt FROM connector_credentials WHERE config_json_encrypted IS NOT NULL") >
        0
    ) {
      return true;
    }
    if (
      hasTable("provider_credentials") &&
      countRows("SELECT COUNT(*) AS cnt FROM provider_credentials WHERE api_key LIKE 'enc:v1:%'") > 0
    ) {
      return true;
    }
    if (
      hasTable("messaging_bridges") &&
      countRows("SELECT COUNT(*) AS cnt FROM messaging_bridges WHERE bot_token LIKE 'enc:v1:%'") > 0
    ) {
      return true;
    }
    if (
      hasTable("webhooks") &&
      countRows("SELECT COUNT(*) AS cnt FROM webhooks WHERE secret LIKE 'enc:v1:%'") > 0
    ) {
      return true;
    }
    if (
      hasTable("settings") &&
      countRows(
        "SELECT COUNT(*) AS cnt FROM settings WHERE key IN ('vault_master_key_sealed', 'vault_master_key_hex') OR value LIKE '%enc:v1:%'",
      ) > 0
    ) {
      return true;
    }
    return false;
  } finally {
    try {
      probeDb?.close();
    } catch {
      // Ignore probe DB close failures
    }
    rmSync(probeDir, { recursive: true, force: true });
  }
}

export function pruneOrphanedTempCaptures(maxAgeMs = 5 * 60_000): number {
  const tmpDir = os.tmpdir();
  const cutoff = Date.now() - Math.max(0, maxAgeMs);
  let removed = 0;
  try {
    for (const entry of readdirSync(tmpDir)) {
      if (!/^sapbot-(?:rd|rd-linux|screen|probe)-/.test(entry)) continue;
      const fullPath = path.join(tmpDir, entry);
      try {
        const st = statSync(fullPath);
        if (st.mtimeMs <= cutoff) {
          rmSync(fullPath, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // Ignore entries removed concurrently
      }
    }
  } catch {
    // Ignore tmpdir scan failures
  }
  return removed;
}

function assertSafeTarEntries(archivePath: string): void {
  const verboseRaw = execFileSync("tar", ["-tvzf", archivePath], { encoding: "utf8" });
  const verboseLines = verboseRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of verboseLines) {
    if (line.startsWith("l") || line.startsWith("h")) {
      throw new Error(`Refusing symlink or hardlink entry in workspace backup: ${line}`);
    }
  }
  const entriesRaw = execFileSync("tar", ["-tzf", archivePath], { encoding: "utf8" });
  const entries = entriesRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const entry of entries) {
    if (path.isAbsolute(entry) || entry.split(/[\\/]/).includes("..")) {
      throw new Error(`Unsafe archive path in workspace backup: ${entry}`);
    }
  }
}

function removeSymlinksRecursivelyCheck(rootDir: string): void {
  const entries = readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    const st = lstatSync(fullPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link extracted from workspace backup: ${fullPath}`);
    }
    if (st.isDirectory()) {
      removeSymlinksRecursivelyCheck(fullPath);
    }
  }
}

// Import is an offline operation. Refuse a busy destination before touching any sidecars.
function snapshotBeforeImport(databasePath: string, snapshotPath: string): void {
  const db = new DatabaseSync(databasePath);
  try {
    db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;");
    const row = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (row?.busy !== 0) throw new Error("Stop the server before importing a backup.");
    copyFileSync(databasePath, snapshotPath);
  } finally {
    db.close();
  }
  const snapshot = new DatabaseSync(snapshotPath);
  try {
    if (snapshot.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") {
      throw new Error("The pre-import snapshot failed verification.");
    }
  } finally {
    snapshot.close();
  }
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
  } else if (sourceDbRequiresVaultKey(resolvedSrc)) {
    throw new Error(
      `Backup database ${resolvedSrc} contains encrypted secrets, but no companion .vault-key file was found.`,
    );
  }

  const resolvedDestDb = path.resolve(config.dbPath);
  const resolvedWorkspaceRoot = path.resolve(config.workspaceRoot);
  mkdirSync(config.dataDir, { recursive: true });
  mkdirSync(path.dirname(resolvedDestDb), { recursive: true });
  mkdirSync(path.dirname(resolvedWorkspaceRoot), { recursive: true });
  mkdirSync(resolvedWorkspaceRoot, { recursive: true });

  const dotVaultKeyPath = path.join(path.dirname(resolvedDestDb), ".vault-key");
  const sidecarVaultKeyPath = `${resolvedDestDb}.vault-key`;
  const targetKeyPaths = Array.from(
    new Set([sidecarVaultKeyPath, dotVaultKeyPath, path.resolve(config.vaultKeyFilePath)]),
  );
  const prevKeySnapshots = new Map<string, string | null>();
  for (const keyPath of targetKeyPaths) {
    prevKeySnapshots.set(keyPath, existsSync(keyPath) ? readFileSync(keyPath, "utf8") : null);
  }

  const workspaceArchivePath = `${resolvedSrc.replace(/\.db$/i, "")}.workspace.tar.gz`;
  const hasWorkspaceArchive = existsSync(workspaceArchivePath);
  let stagingDir: string | null = null;
  let workspaceBackupDir: string | null = null;
  let stagedWorkspaceDir: string | null = null;

  if (hasWorkspaceArchive) {
    assertSafeTarEntries(workspaceArchivePath);
    stagingDir = mkdtempSync(path.join(path.dirname(resolvedWorkspaceRoot), ".sapbot-import-stage-"));
    execFileSync("tar", ["-xzf", workspaceArchivePath, "-C", stagingDir], { stdio: "ignore" });
    removeSymlinksRecursivelyCheck(stagingDir);
    const topEntries = readdirSync(stagingDir, { withFileTypes: true }).filter(
      (entry) => entry.name !== "." && entry.name !== "..",
    );
    if (topEntries.length === 1 && topEntries[0]?.isDirectory()) {
      stagedWorkspaceDir = path.join(stagingDir, topEntries[0].name);
    } else {
      stagedWorkspaceDir = stagingDir;
    }
  }

  let previousBackupPath: string | null = null;
  let workspaceRestored = false;
  let replacing = false;
  try {
    if (existsSync(resolvedDestDb)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      previousBackupPath = `${resolvedDestDb}.pre-import-${stamp}.bak`;
      snapshotBeforeImport(resolvedDestDb, previousBackupPath);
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

    replacing = true;
    rmSync(`${resolvedDestDb}-wal`, { force: true });
    rmSync(`${resolvedDestDb}-shm`, { force: true });
    rmSync(`${resolvedDestDb}-journal`, { force: true });
    copyFileSync(resolvedSrc, resolvedDestDb);

    let restoredKeyPath: string | null = null;
    if (keyHex) {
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

    if (stagedWorkspaceDir) {
      if (existsSync(resolvedWorkspaceRoot)) {
        const wsStamp = new Date().toISOString().replace(/[:.]/g, "-");
        workspaceBackupDir = `${resolvedWorkspaceRoot}.pre-import-${wsStamp}`;
        renameSync(resolvedWorkspaceRoot, workspaceBackupDir);
      }
      if (stagedWorkspaceDir === stagingDir) {
        mkdirSync(resolvedWorkspaceRoot, { recursive: true });
        cpSync(stagedWorkspaceDir, resolvedWorkspaceRoot, { recursive: true });
      } else {
        renameSync(stagedWorkspaceDir, resolvedWorkspaceRoot);
      }
      workspaceRestored = true;
    }

    // Verify the restored SQLite DB and vault key open cleanly
    const verifyDb = new SapBotDatabase(resolvedDestDb, {
      vaultKeyFilePath: restoredKeyPath ?? config.vaultKeyFilePath,
    });
    verifyDb.close();

    if (workspaceBackupDir && existsSync(workspaceBackupDir)) {
      rmSync(workspaceBackupDir, { recursive: true, force: true });
    }

    return {
      dbPath: resolvedDestDb,
      keyFilePath: restoredKeyPath,
      previousBackupPath,
      workspaceRestored,
    };
  } catch (err) {
    if (!replacing) throw err;
    // Restore the verified snapshot, vault keys and workspace.
    rmSync(`${resolvedDestDb}-wal`, { force: true });
    rmSync(`${resolvedDestDb}-shm`, { force: true });
    rmSync(`${resolvedDestDb}-journal`, { force: true });
    if (previousBackupPath && existsSync(previousBackupPath)) {
      copyFileSync(previousBackupPath, resolvedDestDb);
    } else {
      rmSync(resolvedDestDb, { force: true });
    }
    for (const [keyPath, prevContent] of prevKeySnapshots.entries()) {
      if (prevContent !== null) {
        writeFileSync(keyPath, prevContent, { encoding: "utf8", mode: 0o600 });
      } else {
        rmSync(keyPath, { force: true });
      }
    }
    if (workspaceBackupDir && existsSync(workspaceBackupDir)) {
      rmSync(resolvedWorkspaceRoot, { recursive: true, force: true });
      renameSync(workspaceBackupDir, resolvedWorkspaceRoot);
    }
    throw err;
  } finally {
    if (stagingDir && existsSync(stagingDir)) {
      rmSync(stagingDir, { recursive: true, force: true });
    }
  }
}

export async function startSapBotServer(
  config: ServerRuntimeConfig = resolveServerConfig(),
): Promise<RunningSapBotServer> {
  mkdirSync(config.dataDir, { recursive: true });
  mkdirSync(path.dirname(config.dbPath), { recursive: true });
  pruneOrphanedTempCaptures();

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

  orchestrator.setBrowserActionHandler((input, agentId, signal) =>
    browserManager.executeAction(input, agentId, signal),
  );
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

  const prewarmEnv = parseOptionalBoolFlag(process.env.SAPBOT_BROWSER_PREWARM);
  const shouldPrewarmBrowser = prewarmEnv === true;
  let prewarmTimer: ReturnType<typeof setTimeout> | null = null;
  if (shouldPrewarmBrowser) {
    prewarmTimer = setTimeout(() => {
      prewarmTimer = null;
      if (!stopped) {
        void browserManager.warmUp("default");
      }
    }, 1500);
    prewarmTimer.unref?.();
  }

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (prewarmTimer) {
      clearTimeout(prewarmTimer);
      prewarmTimer = null;
    }
    await bridge.stop();
    const shutdownTimeoutMs = 8_000;
    const withTimeout = async (label: string, task: Promise<unknown>) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          task,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`${label} timed out after ${shutdownTimeoutMs}ms`)),
              shutdownTimeoutMs,
            );
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };
    try {
      await withTimeout("browserManager.close", browserManager.close());
    } catch (err) {
      console.error("[SapBotServer] Browser shutdown error:", err);
    }
    try {
      orchestrator.realtimeVoice.closeAllSessions();
    } catch (err) {
      console.error("[SapBotServer] Realtime voice shutdown error:", err);
    }
    try {
      await withTimeout("orchestrator.disposeAsync", orchestrator.disposeAsync());
    } catch (err) {
      console.error("[SapBotServer] Orchestrator shutdown error:", err);
    } finally {
      db.close();
    }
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
