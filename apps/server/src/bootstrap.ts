import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "@sapbot/core";
import { PlaywrightBrowserManager } from "./playwright-browser.js";

export const SERVER_VERSION = "0.1.0";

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
  remoteControlRequireApproval?: boolean;
  computerUseEnabled?: boolean;
  routinePollMs?: number;
}

export interface ServerCliAction {
  kind: "serve" | "print-pairing" | "export-backup";
  backupDest?: string;
}

export function parseServerCliAction(argv: readonly string[]): ServerCliAction {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--print-pairing") {
      return { kind: "print-pairing" };
    }
    if (arg === "--export-backup") {
      const dest = argv[i + 1];
      if (!dest || dest.startsWith("-")) {
        throw new Error("Missing destination path after --export-backup <dest.db>");
      }
      return { kind: "export-backup", backupDest: path.resolve(dest) };
    }
  }
  return { kind: "serve" };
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
  const remoteDesktopEnabled =
    parseOptionalBoolFlag(env.SAPBOT_REMOTE_DESKTOP_ENABLED) ?? (desktopMode ? true : undefined);
  const remoteControlRequireApproval =
    parseOptionalBoolFlag(env.SAPBOT_REMOTE_CONTROL_REQUIRE_APPROVAL) ?? (desktopMode ? false : undefined);
  const computerUseEnabled =
    parseOptionalBoolFlag(env.SAPBOT_COMPUTER_USE_ENABLED) ?? (desktopMode ? true : undefined);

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
    remoteControlRequireApproval,
    computerUseEnabled,
  };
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

  if (!hadExistingPersonalSettings && !config.publicUrl && config.host !== "127.0.0.1") {
    orchestrator.updatePersonalSettings({ mobileNetworkRoute: "direct-all" });
  }

  if (config.computerUseEnabled !== undefined && db.getSetting("computer_use_enabled") === null) {
    orchestrator.setComputerUseEnabled(config.computerUseEnabled);
  }

  const startupSettingsPatch: Partial<ReturnType<typeof orchestrator.getServerSettings>> = {};
  if (config.computerName && !hadExistingServerSettings) {
    startupSettingsPatch.computerName = config.computerName;
  }
  const explicitRdEnabled = parseOptionalBoolFlag(process.env.SAPBOT_REMOTE_DESKTOP_ENABLED);
  if (
    config.remoteDesktopEnabled !== undefined &&
    (explicitRdEnabled !== undefined || !hadExistingServerSettings)
  ) {
    startupSettingsPatch.remoteDesktopEnabled = config.remoteDesktopEnabled;
  }
  const explicitRdApproval = parseOptionalBoolFlag(process.env.SAPBOT_REMOTE_CONTROL_REQUIRE_APPROVAL);
  if (
    config.remoteControlRequireApproval !== undefined &&
    (explicitRdApproval !== undefined || !hadExistingServerSettings)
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

  await seedDefaultAgentIfEmpty(orchestrator);

  const bridge = new HostBridgeServer({
    orchestrator,
    host: config.host,
    port: config.port,
    publicUrl: config.publicUrl,
    mode: "vps",
    version: SERVER_VERSION,
    trustProxy: config.trustProxy,
  });

  await bridge.start();

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await browserManager.close();
    await bridge.stop();
    orchestrator.dispose();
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
