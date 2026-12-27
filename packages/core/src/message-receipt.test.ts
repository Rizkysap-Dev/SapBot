import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

it("acknowledges the same operation once across parallel submissions, lost replies and restart", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "receipt-"));
  const db = new SapBotDatabase(path.join(dir, "data.db"));
  const registry = new ProviderRegistry();
  const driver = registry.getDriver("openai");
  let calls = 0;
  registry.getDriver = () => ({
    id: driver.id,
    checkAvailability: driver.checkAvailability.bind(driver),
    async *runTurn() {
      calls++;
      yield { type: "text-delta", text: "ok" };
    },
  });
  const { agent, defaultThread } = db.createAgent({
    name: "Test",
    role: "Editor",
    accent: "sky",
    providerId: "openai",
    model: "gpt-4o",
    systemPrompt: "",
    workspacePath: dir,
    permissionMode: "workspace-only",
  });
  const operationId = crypto.randomUUID();
  let original = "";
  try {
    for (const round of [1, 2]) {
      const host = new SapBotOrchestrator({
        db,
        registry,
        workspaceManager: new WorkspaceManager(dir),
        routinePollMs: 0,
      });
      const server = new HostBridgeServer({ orchestrator: host, host: "127.0.0.1", port: 0 });
      try {
        const info = await server.start();
        const capabilities = await fetch(`http://127.0.0.1:${info.port}/api/info`, {
          headers: { Authorization: `Bearer ${info.token}` },
        });
        assert.equal(
          ((await capabilities.json()) as { messageOperationReceipts?: boolean }).messageOperationReceipts,
          true,
        );
        const send = (prompt = "hello") =>
          fetch(`http://127.0.0.1:${info.port}/api/agents/${agent.id}/messages`, {
            method: "POST",
            headers: { Authorization: `Bearer ${info.token}`, "content-type": "application/json" },
            body: JSON.stringify({ prompt, threadId: defaultThread.id, operationId }),
          });
        const responses = await Promise.all([send(), send()]);
        for (const response of responses) {
          assert.equal(response.status, 202);
          const body = (await response.json()) as { operationId: string; userMessage: { id: string } };
          assert.equal(body.operationId, operationId);
          original ||= body.userMessage.id;
          assert.equal(body.userMessage.id, original);
        }
        assert.equal((await send("different")).status, 409);
        for (let i = 0; i < 100 && db.listPendingQueue(agent.id).length; i++)
          await new Promise((resolve) => setTimeout(resolve, 5));
        assert.equal(calls, 1);
        assert.equal(db.listMessages(defaultThread.id).filter((m) => m.role === "user").length, 1);
        if (round === 2) {
          db.clearThreadMessages(defaultThread.id);
          assert.equal((await send()).status, 409);
          assert.equal(db.listMessages(defaultThread.id).length, 0);
        }
      } finally {
        await server.stop();
        await host.disposeAsync();
      }
      if (round === 1) db.reload();
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
