import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotDatabase } from "@sapbot/core";
import { importServerBackup, resolveServerConfig } from "./bootstrap.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 10A Server Bootstrap Vault Detection", () => {
  it("detects enc:v1: secrets across settings, provider_credentials, messaging_bridges, and webhooks when importing backup without sibling .vault-key", () => {
    for (const scenario of ["settings", "provider_credentials", "messaging_bridges", "webhooks"] as const) {
      const root = makeTempDir(`sapbot-w10a-boot-${scenario}-`);
      const srcDbPath = path.join(root, "source.db");
      const destDataDir = path.join(root, "dest");

      const srcDb = new SapBotDatabase(srcDbPath);
      try {
        if (scenario === "settings") {
          srcDb.setSetting("custom_secret", "enc:v1:simulated-encrypted-setting-payload");
        } else if (scenario === "provider_credentials") {
          srcDb.saveProviderCredential({ providerId: "openai", apiKey: "sk-encrypted-provider" });
        } else if (scenario === "messaging_bridges") {
          srcDb.createMessagingBridge({
            platform: "telegram",
            name: "TG",
            targetType: "agent",
            targetId: "a1",
            botToken: "123456:ABC-DEF",
            enabled: false,
          });
        } else if (scenario === "webhooks") {
          srcDb.createWebhook({
            name: "WH",
            slug: "wh-sec",
            secret: "whsec-top-secret",
            targetType: "agent",
            targetId: "a1",
            promptTemplate: "{{payload}}",
            enabled: true,
          });
        }
        srcDb.exportPortableBackup(path.join(root, "backup-only.db"));
      } finally {
        srcDb.close();
      }

      // Remove sibling .vault-key so importServerBackup must refuse instead of importing unreadable ciphertext
      rmSync(path.join(root, "backup-only.db.vault-key"), { force: true });

      assert.throws(
        () =>
          importServerBackup(
            path.join(root, "backup-only.db"),
            resolveServerConfig({ SAPBOT_DATA_DIR: destDataDir }),
          ),
        /vault-key|encrypted secrets|cannot decrypt|sibling/i,
        `Scenario "${scenario}" must detect encrypted rows and require sibling .vault-key`,
      );
    }
  });
});
