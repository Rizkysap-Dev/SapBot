import { SapBotDatabase } from "@sapbot/core";
import { parseServerCliAction, resolveServerConfig, startSapBotServer } from "./bootstrap.js";

async function main(): Promise<void> {
  const action = parseServerCliAction(process.argv.slice(2));
  const config = resolveServerConfig();

  if (action.kind === "export-backup" && action.backupDest) {
    const db = new SapBotDatabase(config.dbPath, {
      vaultKeyFilePath: config.vaultKeyFilePath,
    });
    try {
      const exported = db.exportPortableBackup(action.backupDest);
      console.log(JSON.stringify({ ok: true, ...exported }, null, 2));
    } finally {
      db.close();
    }
    return;
  }

  if (action.kind === "print-pairing") {
    const server = await startSapBotServer({ ...config, routinePollMs: 0 });
    try {
      const info = await server.bridge.getInfo();
      const descriptor = server.bridge.getDescriptor();
      console.log(
        JSON.stringify(
          {
            environmentId: descriptor.environmentId,
            name: descriptor.name,
            mode: descriptor.mode,
            publicUrl: info.publicUrl,
            lanUrls: info.lanUrls,
            pairingUrl: info.pairingUrl,
          },
          null,
          2,
        ),
      );
    } finally {
      await server.stop();
    }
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
