import assert from "node:assert/strict";
import {
  chmodSync,
  closeSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  type ProviderAvailability,
  type ProviderDescriptor,
  WorkflowEdgeSchema,
  WorkflowNodeSchema,
} from "@sapbot/contracts";
import {
  applyFullPortableBackupZip,
  encryptPortableVaultKeyHex,
  exportFullPortableBackupZip,
  HostBridgeServer,
  ProviderRegistry,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { extractZipArchive } from "./services/instance-transfer.js";

const tempDirs: string[] = [];
const cleanups: Array<() => void> = [];

function makeDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (cleanups.length > 0) {
    try {
      cleanups.pop()?.();
    } catch {
      // ignore cleanup hook failure
    }
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe("Audit Bagian H: Concurrency Lock, Workflow DAG Validation, Backup Completeness, Atomic Restore & Passphrase Hardening", () => {
  it("H-07: blocks concurrent manual/scheduled routine execution and preserves cron nextRunAt on manual runRoutineNow", async () => {
    const dir = makeDir("sapbot-h07-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspace"));

    let releaseTurn!: () => void;
    let firstTurnStarted!: () => void;
    const firstTurnStartedPromise = new Promise<void>((r) => {
      firstTurnStarted = r;
    });
    const turnGate = new Promise<void>((r) => {
      releaseTurn = r;
    });

    const slowDriver: ProviderDriver = {
      id: "openai",
      async checkAvailability(descriptor: ProviderDescriptor): Promise<ProviderAvailability> {
        return {
          id: descriptor.id,
          displayName: descriptor.displayName,
          transport: descriptor.transport,
          available: true,
          configured: true,
          binaryPath: null,
          version: "1.0.0",
          models: [descriptor.defaultModel],
          note: "Slow mock",
          authMethod: "api-key",
          accountLabel: "Mock",
        };
      },
      async *runTurn(
        _descriptor: ProviderDescriptor,
        input: TurnInput,
      ): AsyncGenerator<TurnEvent, void, unknown> {
        firstTurnStarted();
        await turnGate;
        yield { type: "text-delta", text: "Routine finished safely" };
        yield { type: "usage", inputTokens: 10, outputTokens: 5, model: input.agent.model };
      },
    };

    const registry = new ProviderRegistry({ openai: slowDriver });
    db.saveProviderCredential({ providerId: "openai", apiKey: "sk-test-h07-1234" });

    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      registry,
      routinePollMs: 0,
    });

    try {
      const agent = orchestrator.createAgent({
        name: "Scheduler Agent",
        role: "Ops",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Run scheduled tasks cleanly.",
        permissionMode: "workspace-only",
      });

      const routine = orchestrator.createRoutine({
        agentId: agent.id,
        name: "Daily Maintenance",
        intervalMinutes: 1440,
        cronExpression: "0 3 * * *",
        prompt: "Check service status",
        enabled: true,
      });
      const scheduledNextRunBefore = routine.nextRunAt;
      assert.ok(scheduledNextRunBefore);

      // Start first manual run and wait until driver begins executing
      const firstRunPromise = orchestrator.runRoutineNow(routine.id);
      await firstTurnStartedPromise;

      // Second concurrent manual trigger on the same routine must fail cleanly
      await assert.rejects(() => orchestrator.runRoutineNow(routine.id), /already running/i);

      releaseTurn();
      const finished = await firstRunPromise;
      assert.ok(finished);
      assert.equal(finished.lastStatus, "completed");
      // Manual test run must preserve scheduled cron nextRunAt
      assert.equal(finished.nextRunAt, scheduledNextRunBefore);
    } finally {
      releaseTurn?.();
      orchestrator.dispose();
      db.close();
    }
  });

  it("H-08: rejects invalid workflow DAGs (cycles, self-loops, missing nodes) at createWorkflow and updateWorkflow", () => {
    const dir = makeDir("sapbot-h08-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const mkNode = (id: string, title: string, x = 0) =>
      WorkflowNodeSchema.parse({ id, kind: "agent", title, x, y: 0 });
    const mkEdge = (id: string, fromNodeId: string, toNodeId: string) =>
      WorkflowEdgeSchema.parse({ id, fromNodeId, toNodeId });

    try {
      // Self-loop rejected on create
      assert.throws(
        () =>
          db.createWorkflow({
            name: "Self Loop WF",
            description: "Invalid",
            steps: [],
            nodes: [mkNode("n1", "Step 1")],
            edges: [mkEdge("e1", "n1", "n1")],
            webhookSlug: null,
          }),
        /self-loop/i,
      );

      // Cycle rejected on create
      assert.throws(
        () =>
          db.createWorkflow({
            name: "Cycle WF",
            description: "Invalid cycle",
            steps: [],
            nodes: [mkNode("n1", "A"), mkNode("n2", "B", 100)],
            edges: [mkEdge("e1", "n1", "n2"), mkEdge("e2", "n2", "n1")],
            webhookSlug: null,
          }),
        /cycle/i,
      );

      // Missing node edge rejected on create
      assert.throws(
        () =>
          db.createWorkflow({
            name: "Missing Node WF",
            description: "Invalid edge",
            steps: [],
            nodes: [mkNode("n1", "A")],
            edges: [mkEdge("e1", "n1", "ghost")],
            webhookSlug: null,
          }),
        /missing node/i,
      );

      assert.equal(db.listWorkflows().length, 0);

      // Valid acyclic DAG saves and later invalid update is rejected without mutating stored graph
      const valid = db.createWorkflow({
        name: "Valid Pipeline",
        description: "OK",
        steps: [],
        nodes: [mkNode("n1", "Start"), mkNode("n2", "End", 200)],
        edges: [mkEdge("e1", "n1", "n2")],
        webhookSlug: null,
      });

      assert.throws(
        () =>
          db.updateWorkflow({
            id: valid.id,
            edges: [mkEdge("e1", "n1", "n2"), mkEdge("e2", "n2", "n1")],
          }),
        /cycle/i,
      );
      const persisted = db.getWorkflow(valid.id);
      assert.equal(persisted?.edges.length, 1);
    } finally {
      db.close();
    }
  });

  it("H-02 & H-03 & H-09: reports skipped files in backup manifest, rolls back DB + workspace atomically on restore failure, and enforces >=8 char passphrases + plaintext warning headers", async () => {
    const srcRoot = makeDir("sapbot-h-src-");
    const dstRoot = makeDir("sapbot-h-dst-");
    const srcDb = new SapBotDatabase(path.join(srcRoot, "sapbot.db"));
    const srcWs = new WorkspaceManager(path.join(srcRoot, "workspace"));
    const srcOrch = new SapBotOrchestrator({ db: srcDb, workspaceManager: srcWs, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator: srcOrch, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    const adminPin = "445566";
    bridge.setAdminPin(adminPin);
    const baseUrl = `http://127.0.0.1:${info.port}`;

    try {
      const agent = srcOrch.createAgent({
        name: "Backup Test Bot",
        role: "Tester",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Test backup",
        permissionMode: "workspace-only",
      });
      writeFileSync(path.join(agent.workspacePath, "existing.md"), "NEW FROM BACKUP", "utf8");
      mkdirSync(path.join(srcWs.sharedRoot, "locked-sub"), { recursive: true });
      writeFileSync(path.join(srcWs.sharedRoot, "locked-sub", "trigger-fail.txt"), "fail-target", "utf8");

      // H-02: Add symlink & sparse >32MB file in sharedRoot so export reports skipped files explicitly
      writeFileSync(path.join(srcWs.sharedRoot, "small-note.md"), "Included", "utf8");
      symlinkSync(
        path.join(srcWs.sharedRoot, "small-note.md"),
        path.join(srcWs.sharedRoot, "linked-note.md"),
      );
      const hugeFile = path.join(srcWs.sharedRoot, "huge-artifact.bin");
      const fd = openSync(hugeFile, "w");
      try {
        ftruncateSync(fd, 33 * 1024 * 1024);
      } finally {
        closeSync(fd);
      }

      // H-09: Reject < 8 char passphrases in both exportFullPortableBackupZip, encryptPortableVaultKeyHex, and HTTP API
      assert.throws(
        () =>
          exportFullPortableBackupZip({
            db: srcDb,
            workspaceManager: srcWs,
            environmentId: "env-src",
            name: "Src",
            mode: "vps",
            version: "1.0.0",
            passphrase: "1234567",
          }),
        /at least 8 characters/i,
      );
      assert.throws(() => encryptPortableVaultKeyHex("a".repeat(64), "short77"), /at least 8 characters/i);

      const weakRes = await fetch(`${baseUrl}/api/backup/full`, {
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
          "X-SapBot-Backup-Passphrase": "weak777",
        },
      });
      assert.equal(weakRes.status, 400);

      // Plaintext HTTP export includes warning header and audit log entry + manifest skippedFiles
      const plainRes = await fetch(`${baseUrl}/api/backup/full`, {
        headers: {
          Authorization: `Bearer ${info.token}`,
          "X-SapBot-Admin-Pin": adminPin,
        },
      });
      assert.equal(plainRes.status, 200);
      assert.equal(plainRes.headers.get("x-sapbot-backup-encrypted"), "plaintext-unencrypted");
      assert.ok(plainRes.headers.get("x-sapbot-backup-warning")?.includes("without encryption"));

      const plainZip = Buffer.from(await plainRes.arrayBuffer());
      const manifestBuf = extractZipArchive(plainZip).get("manifest.json");
      assert.ok(manifestBuf);
      const manifest = JSON.parse(manifestBuf.toString("utf8")) as {
        encrypted?: boolean;
        incompleteBackup?: boolean;
        skippedFilesCount?: number;
        skippedFiles?: Array<{ path: string; reason: string }>;
      };
      assert.equal(manifest.encrypted, false);
      assert.equal(manifest.incompleteBackup, true);
      assert.ok((manifest.skippedFilesCount ?? 0) >= 2);
      assert.ok(manifest.skippedFiles?.some((s) => s.reason === "exceeds_file_limit"));
      assert.ok(manifest.skippedFiles?.some((s) => s.reason === "symlink_skipped"));
      assert.ok(
        srcDb.listAuditLogs().logs.some((l) => l.action === "Export Unencrypted Full Portable Backup"),
      );

      // H-03: Prepare destination DB & workspace with existing files, then inject mid-restore failure on locked dir
      const dstDbPath = path.join(dstRoot, "sapbot.db");
      const dstWsRoot = path.join(dstRoot, "workspace");
      const dstDb = new SapBotDatabase(dstDbPath);
      const dstWs = new WorkspaceManager(dstWsRoot);
      const origAgent = dstDb.createAgent({
        id: "orig-agent-id",
        name: "Original Untouched Bot",
        role: "Guardian",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Original DB state",
        permissionMode: "workspace-only",
        workspacePath: dstWs.ensureAgentWorkspace("Original Untouched Bot", "orig-agent-id"),
      }).agent;
      dstDb.createVaultItem({
        label: "OrigSecret",
        itemType: "api-key",
        username: "u",
        secret: "keep_original_secret_123",
        domain: "local.test",
        notes: "",
        allowedAgentIds: [],
      });
      dstDb.close();

      const agentRelDir = path.relative(
        dstWsRoot,
        path.join(dstWs.agentsRoot, path.basename(agent.workspacePath)),
      );
      const targetExistingFile = path.join(dstWsRoot, agentRelDir, "existing.md");
      mkdirSync(path.dirname(targetExistingFile), { recursive: true });
      writeFileSync(targetExistingFile, "ORIGINAL PRE-RESTORE WORKSPACE FILE", "utf8");

      const lockedTargetDir = path.join(dstWs.sharedRoot, "locked-sub");
      mkdirSync(lockedTargetDir, { recursive: true });
      chmodSync(lockedTargetDir, 0o555);
      cleanups.push(() => {
        try {
          chmodSync(lockedTargetDir, 0o755);
        } catch {
          // ignore
        }
      });

      assert.throws(
        () =>
          applyFullPortableBackupZip({
            zipBuffer: plainZip,
            targetDbPath: dstDbPath,
            targetWorkspaceRoot: dstWsRoot,
          }),
        /automatically rolled back/i,
      );

      // Verify both overwritten workspace file AND DB + vault key were atomically rolled back!
      assert.equal(readFileSync(targetExistingFile, "utf8"), "ORIGINAL PRE-RESTORE WORKSPACE FILE");
      const reopenedDb = new SapBotDatabase(dstDbPath);
      try {
        const agentsAfter = reopenedDb.listAgents();
        assert.equal(agentsAfter.length, 1);
        assert.equal(agentsAfter[0]?.id, origAgent.id);
        assert.equal(agentsAfter[0]?.name, "Original Untouched Bot");
        const vaultAfter = reopenedDb.listVaultItems()[0];
        assert.ok(vaultAfter);
        assert.equal(reopenedDb.getVaultSecret(vaultAfter.id)?.secret, "keep_original_secret_123");
      } finally {
        reopenedDb.close();
      }
    } finally {
      await bridge.stop();
      srcOrch.dispose();
      srcDb.close();
    }
  });
});
