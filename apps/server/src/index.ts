import { SapBotDatabase } from "@sapbot/core";
import {
  importServerBackup,
  parseServerCliAction,
  readServerPairingSnapshot,
  resolveServerConfig,
  startSapBotServer,
} from "./bootstrap.js";

async function main(): Promise<void> {
  const action = parseServerCliAction(process.argv.slice(2));
  const config = resolveServerConfig();

  if (action.kind === "import-backup" && action.backupSource) {
    const imported = importServerBackup(action.backupSource, config, {
      passphrase: action.passphrase ?? process.env.SAPBOT_BACKUP_PASSPHRASE,
    });
    console.log(JSON.stringify({ ok: true, ...imported }, null, 2));
    return;
  }

  if (action.kind === "export-backup" && action.backupDest) {
    const db = new SapBotDatabase(config.dbPath, {
      vaultKeyFilePath: config.vaultKeyFilePath,
    });
    try {
      const exported = db.exportPortableBackup(action.backupDest, {
        passphrase: action.passphrase ?? process.env.SAPBOT_BACKUP_PASSPHRASE,
      });
      console.log(JSON.stringify({ ok: true, ...exported }, null, 2));
    } finally {
      db.close();
    }
    return;
  }

  if (action.kind === "print-pairing") {
    const pairing = readServerPairingSnapshot(config);
    console.log(JSON.stringify(pairing, null, 2));
    return;
  }

  const server = await startSapBotServer(config);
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
      dataDir: config.dataDir,
      workspaceRoot: config.workspaceRoot,
      trustProxy: config.trustProxy,
    }),
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SapBotServer] Received ${signal}, shutting down cleanly...`);
    try {
      await server.stop();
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
}

void main().catch((err) => {
  console.error("[SapBotServer] Fatal startup error:", err);
  process.exit(1);
});
