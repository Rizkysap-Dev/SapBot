import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  redactSensitiveBrowsingSnippet,
  sanitizeBrowsingMemoryUrl,
} from "./runtime/compaction-and-review.js";
import { RoutineWorkflowService } from "./runtime/routine-workflow-service.js";
import { reindexKnowledgeBase } from "./services/knowledge-rag-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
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

describe("Core Data Integrity, Vault Scope & ESTOP Safety Hardening (U04, U06, U10, U11, U12, U13)", () => {
  it("U12+U10: preserves existing RAG index entries on disk when scan hits file limit and still prunes truly deleted files", async () => {
    const tmp = makeTempDir("sapbot-u12-");
    const db = new SapBotDatabase(path.join(tmp, "sapbot.db"));
    const wm = new WorkspaceManager(path.join(tmp, "workspace"));
    const sharedDocs = path.join(wm.sharedRoot, "Shared");
    mkdirSync(sharedDocs, { recursive: true });

    const files = ["a.md", "b.md", "c.md", "d.md"];
    for (const f of files) {
      writeFileSync(path.join(sharedDocs, f), `# ${f}\nContent for ${f} knowledge entry.\n`, "utf8");
    }

    // Initial full scan indexes all 4 files
    const full = await reindexKnowledgeBase({ db, workspaceManager: wm, maxFilesPerScan: 10 });
    assert.equal(full.scannedFiles, 4);
    assert.equal(full.truncated, false);
    assert.equal(full.skippedOverflowFiles, 0);
    assert.equal(db.knowledgeRag.listDocuments().length, 4);

    // Partial scan (limit 2) must NOT prune the 2 existing files still on disk
    const partial = await reindexKnowledgeBase({ db, workspaceManager: wm, maxFilesPerScan: 2 });
    assert.equal(partial.scannedFiles, 2);
    assert.equal(partial.truncated, true);
    assert.equal(partial.skippedOverflowFiles, 2);
    assert.equal(partial.removedFiles, 0);
    assert.equal(db.knowledgeRag.listDocuments().length, 4);
    assert.ok(partial.warnings.some((w) => /Partial scan/i.test(w)));

    // Deleting a file on disk MUST still prune it even during a truncated scan
    unlinkSync(path.join(sharedDocs, "d.md"));
    const partialAfterDelete = await reindexKnowledgeBase({
      db,
      workspaceManager: wm,
      maxFilesPerScan: 2,
    });
    assert.equal(partialAfterDelete.truncated, true);
    assert.equal(partialAfterDelete.removedFiles, 1);
    assert.equal(db.knowledgeRag.listDocuments().length, 3);

    db.close();
  });

  it("U13: strips query params/fragments, skips private hosts, and redacts token patterns in browsing memory", () => {
    assert.equal(
      sanitizeBrowsingMemoryUrl("https://docs.example.com/guide/auth?token=secret123&code=abc#section-2"),
      "https://docs.example.com/guide/auth",
    );
    assert.equal(sanitizeBrowsingMemoryUrl("https://example.com/?ref=tracker"), "https://example.com");
    assert.equal(sanitizeBrowsingMemoryUrl("http://localhost:8787/api?key=abc"), null);
    assert.equal(sanitizeBrowsingMemoryUrl("http://127.0.0.1:3000/admin"), null);
    assert.equal(sanitizeBrowsingMemoryUrl("http://192.168.1.10/router"), null);

    const cleanSnippet = redactSensitiveBrowsingSnippet(
      "Loaded https://api.example.com/v1/cb?access_token=tok_secret_999#frag with Bearer eyJhbGciOiJIUzI1NiJ9.payload",
    );
    assert.ok(!cleanSnippet.includes("tok_secret_999"));
    assert.ok(!cleanSnippet.includes("eyJhbGciOiJIUzI1NiJ9"));
    assert.ok(cleanSnippet.includes("https://api.example.com/v1/cb"));
    assert.ok(cleanSnippet.includes("Bearer [REDACTED]"));
  });

  it("U06: salvages valid fields when one settings property is corrupt, saves raw backup, and preserves preferences across patches", () => {
    const tmp = makeTempDir("sapbot-u06-");
    const db = new SapBotDatabase(path.join(tmp, "sapbot.db"));

    // Write valid server settings with custom hostPersonality, then corrupt one unrelated field
    db.updateServerSettings({
      hostPersonality: "Custom Rizky Host Personality — keep intact",
      memoryLimitPerAgent: 500,
    });
    const raw = db.getSetting("server_settings");
    assert.ok(raw);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    parsed.memoryLimitPerAgent = "not-a-valid-number";
    db.setSetting("server_settings", JSON.stringify(parsed));

    // Reading must salvage hostPersonality instead of resetting everything to defaults
    const recovered = db.getServerSettings();
    assert.equal(recovered.hostPersonality, "Custom Rizky Host Personality — keep intact");
    assert.equal(recovered.memoryLimitPerAgent, 200);
    assert.ok(db.getSetting("server_settings_corrupt_backup")?.includes("not-a-valid-number"));

    // Subsequent unrelated patch must keep salvaged hostPersonality intact
    const updated = db.updateServerSettings({ browsingMemoryEnabled: false });
    assert.equal(updated.hostPersonality, "Custom Rizky Host Personality — keep intact");
    assert.equal(updated.browsingMemoryEnabled, false);

    db.close();
  });

  it("U11: blocks webhooks under ESTOP without poisoning replay cache so post-ESTOP retries succeed cleanly", async () => {
    const tmp = makeTempDir("sapbot-u11-");
    const db = new SapBotDatabase(path.join(tmp, "sapbot.db"));
    const { agent } = db.createAgent({
      name: "Ops Monitor",
      role: "Ops",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o-mini",
      systemPrompt: "Ops helper",
      workspacePath: tmp,
      workspaceRelPath: "ops-monitor",
      permissionMode: "turbo",
    });
    const hook = db.createWebhook({
      name: "Deploy Hook",
      slug: "deploy-hook",
      targetType: "agent",
      targetId: agent.id,
      promptTemplate: "Handle {{payload}}",
      enabled: true,
    });

    let estopActive = true;
    let dispatched = 0;

    const service = new RoutineWorkflowService({
      db,
      interactions: {} as never,
      emit: () => {},
      subscribe: () => () => {},
      isDisposed: () => false,
      isEstopEngaged: () => estopActive,
      staleWaitMaxAgeMs: 60_000,
      pruneTempAttachments: async () => {},
      drainOutboundDeliveries: async () => 0,
      deliverOrEnqueueOutbound: async () => ({ deliveredImmediately: true }),
      runQuickPrompt: async () => "ok",
      runWorkflow: async () => ({}) as never,
      sendMessage: async () => {
        dispatched += 1;
        return {} as never;
      },
      sendChannelMessage: async () => ({}) as never,
    });

    const rawBody = '{"ok":true}';
    const webhookId = "msg_evt_123";
    const webhookTimestamp = String(Math.floor(Date.now() / 1000));
    const keyBytes = hook.secret.startsWith("whsec_")
      ? Buffer.from(hook.secret.slice(6), "base64")
      : Buffer.from(hook.secret, "utf8");
    const sig = createHmac("sha256", keyBytes)
      .update(`${webhookId}.${webhookTimestamp}.${rawBody}`)
      .digest("base64");
    const verification = {
      rawBody,
      webhookId,
      webhookTimestamp,
      webhookSignature: `v1,${sig}`,
    };

    // 1. Trigger while ESTOP is active -> blocked, NOT cached as replay and triggerCount unchanged
    const blockedRes = await service.triggerWebhookBySlug(hook.slug, null, rawBody, verification);
    assert.equal(blockedRes.ok, false);
    assert.match(blockedRes.message, /ESTOP/i);
    assert.equal(dispatched, 0);
    assert.equal(db.getWebhookBySlug(hook.slug)?.triggerCount, 0);
    const auditLogs = db.listAuditLogs({ category: "security", limit: 20 });
    assert.ok(auditLogs.logs.some((entry) => entry.action === "webhook.blocked_estop"));

    // 2. Release ESTOP and retry same webhook ID -> succeeds instead of false duplicate rejection
    estopActive = false;
    const retryRes = await service.triggerWebhookBySlug(hook.slug, null, rawBody, verification);
    assert.equal(retryRes.ok, true);
    assert.equal(dispatched, 1);
    assert.equal(db.getWebhookBySlug(hook.slug)?.triggerCount, 1);

    // 3. Replaying the same ID a second time after execution IS still rejected as duplicate
    const dupRes = await service.triggerWebhookBySlug(hook.slug, null, rawBody, verification);
    assert.equal(dupRes.ok, false);
    assert.match(dupRes.message, /Duplicate webhook/i);
    assert.equal(dispatched, 1);

    db.close();
  });

  it("U04+U10 UI guards: Vault modal blocks saving empty restricted selection and Knowledge UI surfaces partial scan status", () => {
    const vaultSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/VaultSettingsSection.tsx"),
      "utf8",
    );
    assert.ok(vaultSrc.includes('agentScopeMode === "selected" && selectedAgentIds.length === 0'));
    assert.ok(vaultSrc.includes('data-testid="vault-agents-empty-warning"'));
    assert.ok(vaultSrc.includes('data-testid="vault-agents-scope-all"'));

    const defaultsSrc = readFileSync(
      path.join(
        REPO_ROOT,
        "apps/desktop/src/renderer/src/components/settings/server/HostAndAgentDefaultsSection.tsx",
      ),
      "utf8",
    );
    assert.ok(defaultsSrc.includes("res.truncated"));
    assert.ok(defaultsSrc.includes("res.skippedOverflowFiles"));
  });
});
