import { Worker } from "node:worker_threads";
import type { InstanceBundle, RestoreDrillReport } from "@sapbot/contracts";
import type { ApplyFullBackupParams, stagePortableBackup } from "./instance-transfer.js";

export type TransferJob =
  | ({ type: "stage" } & Omit<ApplyFullBackupParams, "beforeApply" | "verifyApplied">)
  | { type: "drill"; zipBuffer: Buffer; passphrase?: string; workspaceRoot: string }
  | {
      type: "live";
      dbPath: string;
      workspaceRoot: string;
      credentials: { masterKey: Uint8Array; check: string };
    }
  | { type: "export"; bundle: InstanceBundle; json: boolean }
  | { type: "decode"; raw: Buffer };

interface Results {
  stage: ReturnType<typeof stagePortableBackup>;
  live: RestoreDrillReport;
  drill: RestoreDrillReport;
  export: Uint8Array;
  decode: { bundle: unknown; options?: unknown };
}

// Bun runs the TypeScript source. Server and Electron ship a sibling worker entry.
export function runTransfer<T extends TransferJob>(job: T): Promise<Results[T["type"]]> {
  const ext = import.meta.url.endsWith(".ts") ? "ts" : import.meta.url.endsWith(".mjs") ? "mjs" : "js";
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(`./transfer-worker.${ext}`, import.meta.url), { workerData: job });
    worker.once("message", (reply) => {
      if (reply.error) reject(new Error(reply.error));
      else resolve(reply.value);
    });
    worker.once("error", reject);
    worker.once("exit", (code) => reject(new Error(`Transfer worker exited before replying (${code}).`)));
  });
}
