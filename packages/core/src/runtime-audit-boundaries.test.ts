import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import WebSocket from "ws";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { BridgeAuthMiddleware } from "./server/auth-middleware.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { MeetingNotesService } from "./services/meeting-notes.js";
import { VoiceService } from "./services/voice-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { runSandboxedBrowserScript } from "./tools/browser-script-sandbox.js";
import { runSandboxedCodeExecution } from "./tools/code-execution-sandbox.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function harness(driver?: ProviderDriver) {
  const root = mkdtempSync(path.join(os.tmpdir(), "sapbot-runtime-boundaries-"));
  const db = new SapBotDatabase(path.join(root, "sapbot.db"));
  const workspaceManager = new WorkspaceManager(path.join(root, "workspace"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager,
    routinePollMs: 0,
    registry: new ProviderRegistry(driver ? { openai: driver } : {}),
  });
  const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
  const createAgent = (name: string) =>
    orchestrator.createAgent({
      name,
      role: "test",
      accent: "cyan",
      providerId: "openai",
      model: "mock",
      systemPrompt: "",
      permissionMode: "full-access",
    });
  return {
    root,
    db,
    workspaceManager,
    orchestrator,
    bridge,
    createAgent,
    async cleanup() {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

describe("Runtime audit boundaries", () => {
  for (const action of ["logout", "revoke"] as const) {
    it(`rejects unused device tickets after ${action} on upgrade and first-frame auth`, async () => {
      const h = harness();
      try {
        h.bridge.setAdminPin("123456");
        const info = await h.bridge.start();
        const owner = h.db.createAuthUser({ username: "audit", password: "Synthetic-password-123!" });
        const session = h.db.createAuthDeviceSession({
          userId: owner.id,
          deviceName: "Test phone",
          platform: "ios",
          status: "active",
        });
        const base = `http://127.0.0.1:${info.port}`;
        const tickets: string[] = [];
        for (let i = 0; i < 4; i++) {
          const response = await fetch(`${base}/api/auth/ws-ticket`, {
            method: "POST",
            headers: { Authorization: `Bearer ${session.token}` },
          });
          assert.equal(response.status, 200);
          tickets.push(((await response.json()) as { ticket: string }).ticket);
        }
        const response = await fetch(
          action === "logout" ? `${base}/api/auth/logout` : `${base}/api/auth/devices/${session.device.id}`,
          {
            method: action === "logout" ? "POST" : "DELETE",
            headers: {
              Authorization: `Bearer ${action === "logout" ? session.token : info.token}`,
              "X-SapBot-Admin-Pin": "123456",
            },
          },
        );
        assert.equal(response.status, 200);
        for (const route of ["/ws", "/ws/remote-desktop", "/ws/mac-node"]) {
          await assert.rejects(
            new Promise<void>((resolve, reject) => {
              const sock = new WebSocket(`ws://127.0.0.1:${info.port}${route}?ticket=${tickets.shift()}`);
              sock.once("open", () => {
                sock.close();
                resolve();
              });
              sock.once("error", reject);
            }),
            /401/,
          );
        }
        await new Promise<void>((resolve, reject) => {
          const sock = new WebSocket(`ws://127.0.0.1:${info.port}/ws`);
          sock.once("open", () => sock.send(JSON.stringify({ type: "auth", ticket: tickets[0] })));
          sock.once("message", () => {
            sock.close();
            reject(new Error("Revoked ticket authenticated"));
          });
          sock.once("close", (code) => {
            assert.equal(code, 4001);
            resolve();
          });
          sock.once("error", reject);
        });
      } finally {
        await h.cleanup();
      }
    });
  }

  it("revalidates a ticket against current device status and expiry", async () => {
    const h = harness();
    try {
      const auth = new BridgeAuthMiddleware({
        orchestrator: h.orchestrator,
        mode: "local",
        publicUrl: null,
        publicOrigin: null,
        trustProxy: false,
      });
      const owner = h.db.createAuthUser({ username: "audit", password: "Synthetic-password-123!" });
      const session = h.db.createAuthDeviceSession({
        userId: owner.id,
        deviceName: "Phone",
        status: "active",
      });
      const context = { kind: "device" as const, deviceId: session.device.id, userId: owner.id };
      const valid = auth.issueWsTicket(context);
      assert.ok(valid);
      assert.deepEqual(auth.consumeWsTicket(valid.ticket), context);
      assert.equal(auth.consumeWsTicket(valid.ticket), null);
      const stale = auth.issueWsTicket(context);
      assert.ok(stale);
      h.db.revokeAuthDevice(session.device.id);
      assert.equal(auth.consumeWsTicket(stale.ticket), null);
      const expired = h.db.createAuthDeviceSession({
        userId: owner.id,
        deviceName: "Expired",
        status: "active",
      });
      const expiredTicket = auth.issueWsTicket({ ...context, deviceId: expired.device.id });
      assert.ok(expiredTicket);
      const connection = new DatabaseSync(h.db.path);
      try {
        connection
          .prepare("UPDATE auth_devices SET expires_at = ? WHERE id = ?")
          .run("2000-01-01T00:00:00.000Z", expired.device.id);
      } finally {
        connection.close();
      }
      assert.equal(auth.consumeWsTicket(expiredTicket.ticket), null);
    } finally {
      await h.cleanup();
    }
  });

  it("invalidates outstanding master tickets on token rotation and bridge pause", async () => {
    const h = harness();
    try {
      const info = await h.bridge.start();
      const base = `http://127.0.0.1:${info.port}`;
      for (const operation of [
        () => h.bridge.rotateToken(),
        () => {
          h.bridge.setPaused(true);
          h.bridge.setPaused(false);
        },
      ]) {
        const response = await fetch(`${base}/api/auth/ws-ticket`, {
          method: "POST",
          headers: { Authorization: `Bearer ${h.bridge.getToken()}` },
        });
        const { ticket } = (await response.json()) as { ticket: string };
        operation();
        await assert.rejects(
          new Promise<void>((resolve, reject) => {
            const sock = new WebSocket(`ws://127.0.0.1:${info.port}/ws?ticket=${ticket}`);
            sock.once("open", () => {
              sock.close();
              resolve();
            });
            sock.once("error", reject);
          }),
          /401/,
        );
      }
    } finally {
      await h.cleanup();
    }
  });

  for (const mode of ["mutation", "read", "mcp", "tool-error"] as const) {
    it(`handles context recovery safely after ${mode} tool activity`, async () => {
      let attempts = 0;
      const driver: ProviderDriver = {
        id: "openai",
        async checkAvailability() {
          throw new Error("Not needed for mocked turns");
        },
        async *runTurn(_descriptor, input: TurnInput): AsyncIterable<TurnEvent> {
          attempts++;
          if (attempts === 1) {
            if (mode === "mcp") {
              assert.ok(input.mcpBridge);
              const reply = await fetch(input.mcpBridge.url, {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${input.mcpBridge.token}`,
                  "X-SapBot-Run": input.mcpBridge.runId,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  method: "tools/call",
                  params: { name: "write_file", arguments: { path: "audit.txt", content: "synthetic" } },
                }),
              });
              assert.equal(reply.status, 200);
            } else {
              yield {
                type: "tool-call",
                id: "action",
                name: mode === "read" ? "read_file" : "write_file",
                status: mode === "tool-error" ? "error" : "completed",
                output: "synthetic",
              };
            }
            yield { type: "error", message: "maximum context length exceeded" };
          } else {
            yield { type: "text-delta", text: "Recovered safely" };
          }
        },
      };
      const h = harness(driver);
      try {
        const agent = h.createAgent("Worker");
        assert.ok(agent.activeThreadId);
        const completed = new Promise<void>((resolve) => {
          const unsubscribe = h.orchestrator.subscribe((event) => {
            if (event.type === "message.completed" && event.message.agentId === agent.id) {
              unsubscribe();
              resolve();
            }
          });
        });
        await h.orchestrator.sendMessage({
          agentId: agent.id,
          prompt: "Synthetic audit task",
          attachmentPaths: [],
        });
        await completed;
        assert.equal(attempts, mode === "read" ? 2 : 1);
        const messages = h.db.listMessages(agent.activeThreadId);
        const reply = messages.findLast((message) => message.role === "assistant");
        assert.ok(reply);
        if (mode === "read") assert.equal(reply.content, "Recovered safely");
        else assert.match(reply.reasoning, /avoid duplicate effects/);
        if (mode === "mcp") assert.equal(existsSync(path.join(agent.workspacePath, "audit.txt")), true);
      } finally {
        await h.cleanup();
      }
    });
  }

  for (const sandbox of ["code", "browser"] as const) {
    it(`cleans up ${sandbox} promises on early return, rejection, race and timeout`, async () => {
      const run = (script: string, work: () => Promise<void>, timeoutMs?: number) =>
        sandbox === "code"
          ? runSandboxedCodeExecution(
              script.replaceAll("HOST()", 'callTool("read_file", {})'),
              async () => {
                await work();
                return { content: "dummy", isError: false };
              },
              { timeoutMs },
            )
          : runSandboxedBrowserScript(
              script.replaceAll("HOST()", "snapshot()"),
              async () => {
                await work();
                return { content: "dummy" };
              },
              "audit",
              { timeoutMs },
            );
      for (const rejectWork of [false, true]) {
        let finish!: () => void;
        const gate = new Promise<void>((resolve) => {
          finish = resolve;
        });
        const result = await run("HOST(); return 123;", async () => {
          await gate;
          if (rejectWork) throw new Error("late synthetic rejection");
        });
        assert.equal(result.ok, true);
        finish();
        await new Promise((resolve) => setImmediate(resolve));
      }
      const raced = await run("return await Promise.race([HOST(), Promise.resolve(42)]);", async () => {});
      assert.equal(raced.ok, true);
      const parallel = await run("return await Promise.all([HOST(), HOST()]);", async () => {});
      assert.equal(parallel.ok, true);
      const rejected = await run("return await HOST();", async () => {
        throw new Error("synthetic failure");
      });
      assert.equal(rejected.ok, false);
      assert.match(rejected.error ?? "", /synthetic failure/);
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const timedOut = await run("await HOST(); return 0;", () => gate, 1000);
      assert.equal(timedOut.ok, false);
      assert.match(timedOut.error ?? "", /timed out/);
      finish();
      await new Promise((resolve) => setImmediate(resolve));
      const afterTimeout = await run("return await HOST();", async () => {});
      assert.equal(afterTimeout.ok, true);
    });
  }

  it("validates meeting ownership before model/audio/file/memory work and derives agent from thread", async () => {
    const h = harness();
    try {
      const a = h.createAgent("A");
      const b = h.createAgent("B");
      assert.ok(b.activeThreadId);
      let modelCalls = 0;
      let audioCalls = 0;
      const voice = new VoiceService(h.db, h.workspaceManager.baseRoot);
      voice.transcribe = async () => {
        audioCalls++;
        throw new Error("Audio must not run");
      };
      const service = new MeetingNotesService({
        db: h.db,
        workspaceManager: h.workspaceManager,
        voiceService: voice,
        runQuickPrompt: async (agentId) => {
          modelCalls++;
          assert.equal(agentId, b.id);
          return '{"title":"Synthetic","summary":"Test summary","actionItems":[]}';
        },
        emit: () => {},
      });
      for (const input of [
        { agentId: "missing-agent" },
        { agentId: a.id, threadId: b.activeThreadId },
        { threadId: "missing-thread" },
        { agentId: a.id, threadId: "missing-thread", postToThread: false, saveToMemory: false },
      ]) {
        await assert.rejects(
          service.summarizeRecording({
            postToThread: true,
            saveToMemory: true,
            ...input,
            audioBase64: "ZHVtbXk=",
          }),
          /not found|does not belong/,
        );
      }
      assert.equal(audioCalls, 0);
      assert.equal(modelCalls, 0);
      assert.equal(service.listNotes().length, 0);
      assert.equal(existsSync(path.join(a.workspacePath, "Meetings")), false);
      const note = await service.summarizeRecording({
        postToThread: true,
        saveToMemory: true,
        threadId: b.activeThreadId,
        transcript: "Synthetic meeting transcript.",
      });
      assert.equal(note.agentId, b.id);
      assert.equal(modelCalls, 1);
      assert.equal(
        h.db.listMessages(b.activeThreadId).findLast((m) => m.role === "assistant")?.agentId,
        b.id,
      );
    } finally {
      await h.cleanup();
    }
  });
});
