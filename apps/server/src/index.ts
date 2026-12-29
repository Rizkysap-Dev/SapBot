import { existsSync } from "node:fs";
import { runIsolatedRestoreDrill, SapBotDatabase } from "@sapbot/core";
import {
  getServerCliHelpText,
  importServerBackup,
  parseServerCliAction,
  readServerPairingSnapshot,
  renderPairingTerminalQr,
  resolveServerConfig,
  SERVER_VERSION,
  startSapBotServer,
} from "./bootstrap.js";

async function main(): Promise<void> {
  const action = parseServerCliAction(process.argv.slice(2));
  if (action.kind === "help") {
    console.log(getServerCliHelpText());
    return;
  }
  if (action.kind === "version") {
    console.log(SERVER_VERSION);
    return;
  }

  const config = resolveServerConfig();

  if (action.kind === "drill-backup" && action.backupSource) {
    const report = runIsolatedRestoreDrill({
      backupDbPath: action.backupSource,
      passphrase: action.passphrase ?? process.env.SAPBOT_BACKUP_PASSPHRASE,
      workspaceRoot: config.workspaceRoot,
    });
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      process.exitCode = 1;
    }
    return;
  }

  if (action.kind === "import-backup" && action.backupSource) {
    const imported = importServerBackup(action.backupSource, config, {
      passphrase: action.passphrase ?? process.env.SAPBOT_BACKUP_PASSPHRASE,
    });
    console.log(JSON.stringify({ ok: true, ...imported }, null, 2));
    return;
  }

  if (action.kind === "export-backup" && action.backupDest) {
    if (!existsSync(config.dbPath)) {
      throw new Error(`Cannot export backup: database not found at ${config.dbPath}`);
    }
    const db = new SapBotDatabase(config.dbPath, {
      vaultKeyFilePath: config.vaultKeyFilePath,
    });
    try {
      const exported = db.exportPortableBackup(action.backupDest, {
        passphrase: action.passphrase ?? process.env.SAPBOT_BACKUP_PASSPHRASE,
      });
      console.log(JSON.stringify({ ok: true, ...exported, databaseEncrypted: false }, null, 2));
    } finally {
      db.close();
    }
    return;
  }

  if (action.kind === "print-pairing") {
    const pairing = readServerPairingSnapshot(config);
    console.log(JSON.stringify(pairing, null, 2));
    if (!action.jsonOnly) {
      try {
        const qr = await renderPairingTerminalQr(pairing.pairingUrl);
        process.stderr.write(
          `\nScan with SapBot Mobile or paste Pairing URL into Desktop:\n${qr}\nEndpoint: ${pairing.publicUrl ?? pairing.lanUrls[0] ?? `http://127.0.0.1:${config.port}`}\n`,
        );
      } catch {
        // Ignore terminal QR rendering errors; JSON on stdout already succeeded
      }
    }
    return;
  }

  let activeServer: Awaited<ReturnType<typeof startSapBotServer>> | null = null;
  let shuttingDown = false;
  let pendingSignal: string | null = null;

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SapBotServer] Received ${signal}, shutting down cleanly...`);
    if (!activeServer) {
      pendingSignal = signal;
      return;
    }
    try {
      await activeServer.stop();
      process.exit(0);
    } catch (err) {
      console.error("[SapBotServer] Shutdown error:", err);
      process.exit(1);
    }
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("unhandledRejection", (reason) => {
    console.error("[SapBotServer] Unhandled promise rejection:", reason);
  });

  const server = await startSapBotServer(config);
  activeServer = server;
  if (pendingSignal) {
    await server.stop();
    process.exit(0);
  }

  const descriptor = server.bridge.getDescriptor();
  const info = await server.bridge.getInfo();
  const primaryEndpoint = info.publicUrl ?? info.lanUrls[0] ?? `http://127.0.0.1:${info.port}`;

  console.log(
    JSON.stringify({
      service: "sapbot-server",
      status: "listening",
      mode: descriptor.mode,
      environmentId: descriptor.environmentId,
      name: descriptor.name,
      listen: `${config.host}:${info.port}`,
      endpoint: primaryEndpoint,
      webConsoleUrl: primaryEndpoint,
      pairingHint: "Run --print-pairing to print the bootstrap pairing URL and QR code.",
      dataDir: config.dataDir,
      workspaceRoot: config.workspaceRoot,
      trustProxy: config.trustProxy,
    }),
  );
}

void main().catch((err) => {
  console.error("[SapBotServer] Fatal startup error:", err);
  process.exit(1);
});
