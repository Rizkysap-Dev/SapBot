import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import { VaultStore } from "../storage/vault-store.js";
import {
  archiveInstanceBundle,
  extractBundlePayloadFromBuffer,
  stagePortableBackup,
} from "./instance-transfer.js";
import { runIsolatedRestoreDrill } from "./restore-drill-service.js";
import type { TransferJob } from "./transfer-client.js";

function execute(job: TransferJob) {
  switch (job.type) {
    case "stage":
      return stagePortableBackup({ ...job, zipBuffer: Buffer.from(job.zipBuffer) });
    case "drill":
      return runIsolatedRestoreDrill({
        sourceKind: "zip",
        workspaceRoot: job.workspaceRoot,
        passphrase: job.passphrase,
        zipBuffer: Buffer.from(job.zipBuffer),
      });
    case "live": {
      const dir = mkdtempSync(join(tmpdir(), "sapbot-live-drill-src-"));
      try {
        const db = new DatabaseSync(job.dbPath, { readOnly: true });
        const backupDbPath = join(dir, "live-snapshot.db");
        try {
          VaultStore.writePortableSnapshot(db, backupDbPath, job.credentials);
        } finally {
          db.close();
        }
        return runIsolatedRestoreDrill({
          sourceKind: "live",
          workspaceRoot: job.workspaceRoot,
          backupDbPath,
          keyFilePath: `${backupDbPath}.vault-key`,
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    case "export":
      return job.json
        ? Buffer.from(JSON.stringify({ bundle: job.bundle }))
        : archiveInstanceBundle(job.bundle);
    case "decode": {
      const raw = Buffer.from(job.raw);
      const body = extractBundlePayloadFromBuffer(raw) as Record<string, unknown>;
      if (raw[0] === 0x50 && raw[1] === 0x4b) return { bundle: body };
      const bundle =
        typeof body.zipBase64 === "string"
          ? extractBundlePayloadFromBuffer(Buffer.from(body.zipBase64, "base64"))
          : body.bundle === undefined
            ? body
            : body.bundle;
      return { bundle, options: body.options };
    }
  }
}

try {
  parentPort?.postMessage({ value: execute(workerData) });
} catch (error) {
  parentPort?.postMessage({ error: error instanceof Error ? error.message : "Transfer failed." });
}
