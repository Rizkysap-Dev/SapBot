import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { AgentRuntimePolicySchema } from "@sapbot/contracts";
import WebSocket from "ws";
import {
  MCP_ACCEPTED_PROTOCOL_VERSIONS,
  McpManager,
  validateNegotiatedMcpProtocolVersion,
} from "./mcp/mcp-manager.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { matchWakeWordCommand } from "./services/voice-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { SapBotToolEngine } from "./tools/builtin-tools.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function withTempEnv<T>(fn: (ctx: { dir: string; db: SapBotDatabase; wm: WorkspaceManager }) => Promise<T>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-p4-vmpe-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const wm = new WorkspaceManager(path.join(dir, "workspaces"));
  return fn({ dir, db, wm }).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("Voice barge-in/wake-word, eval live reporting, MCP version negotiation, and effective tool permissions", () => {
  it("matches wake words with Unicode boundaries, rejects false triggers/quotes, and preserves Japanese commands", () => {
    // False positives rejected
    assert.equal(matchWakeWordCommand("Sub judul laporan perlu diperbarui").matched, false);
    assert.equal(matchWakeWordCommand('Dia bilang "hai sap" di dalam rapat kemarin').matched, false);
    assert.equal(matchWakeWordCommand("Catatan untuk saputra tentang jadwal besok").matched, false);

    // Valid triggers & Unicode command preservation
    const jp = matchWakeWordCommand("Hai Sap, 今日の天気を教えて");
    assert.equal(jp.matched, true);
    assert.equal(jp.commandText, "今日の天気を教えて");

    const greeting = matchWakeWordCommand("Halo, hai sap, cek kalender hari ini");
    assert.equal(greeting.matched, true);
    assert.equal(greeting.commandText, "cek kalender hari ini");

    const standalone = matchWakeWordCommand("Sap, buka ringkasan");
    assert.equal(standalone.matched, true);
    assert.equal(standalone.commandText, "buka ringkasan");
  });

  it("threads voice sessions into the active thread and separates mute barge-in from turn cancellation", async () => {
    await withTempEnv(async ({ db, wm }) => {
      const seenThreadIds: string[] = [];
      let abortedCount = 0;

      const registry = new ProviderRegistry();
      const baseDriver = registry.getDriver("openai");
      registry.getDriver = () => ({
        id: baseDriver.id,
        checkAvailability: baseDriver.checkAvailability.bind(baseDriver),
        async *runTurn(_descriptor, input) {
          seenThreadIds.push(input.threadId);
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(resolve, 180);
            input.signal?.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                abortedCount += 1;
                reject(new Error("aborted"));
              },
              { once: true },
            );
          });
          yield { type: "text-delta", text: "First sentence. Second sentence." };
        },
      });

      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm, registry });
      const agent = orchestrator.createAgent({
        name: "VoiceAgent",
        role: "Voice Assistant",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Respond concisely.",
        permissionMode: "ask",
      });
      const thread = db.createThread(agent.id, "Voice Thread");

      const server = new HostBridgeServer({
        orchestrator,
        host: "127.0.0.1",
        port: 0,
      });
      const info = await server.start();
      const ticketRes = await fetch(`http://127.0.0.1:${info.port}/api/auth/ws-ticket`, {
        method: "POST",
        headers: { Authorization: `Bearer ${info.token}` },
      });
      const { ticket } = (await ticketRes.json()) as { ticket: string };

      try {
        const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws/voice-realtime?ticket=${ticket}`);
        const received: Array<Record<string, unknown>> = [];
        await new Promise<void>((resolve, reject) => {
          ws.once("open", () => resolve());
          ws.once("error", reject);
        });
        ws.on("message", (raw) => {
          try {
            received.push(JSON.parse(String(raw)) as Record<string, unknown>);
          } catch {
            // ignore
          }
        });

        const waitFor = async (pred: (m: Record<string, unknown>) => boolean, timeoutMs = 2000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            const hit = received.find(pred);
            if (hit) return hit;
            await new Promise((r) => setTimeout(r, 15));
          }
          throw new Error("Timed out waiting for WS message");
        };

        ws.send(JSON.stringify({ type: "session.start", agentId: agent.id, threadId: thread.id }));
        const ready = await waitFor((m) => m.type === "session.ready");
        assert.equal(ready.standaloneSession, false);

        // 1. Mute-only barge_in stops stale speech playback without aborting the underlying driver turn
        ws.send(JSON.stringify({ type: "turn.commit", text: "Turn one" }));
        await waitFor((m) => m.type === "transcript.final" && m.text === "Turn one");
        ws.send(JSON.stringify({ type: "barge_in", mode: "mute" }));
        const muteAck = await waitFor((m) => m.type === "barge_in.ack" && m.mode === "mute");
        assert.equal(muteAck.turnCancelled, false);
        await new Promise((r) => setTimeout(r, 240));
        assert.equal(abortedCount, 0);
        assert.equal(
          received.some((m) => m.type === "speech.chunk"),
          false,
          "Stale speech chunk must not be emitted after mute barge_in",
        );

        // 2. Explicit turn.cancel aborts the in-flight driver signal
        ws.send(JSON.stringify({ type: "turn.commit", text: "Turn two" }));
        await waitFor((m) => m.type === "transcript.final" && m.text === "Turn two");
        ws.send(JSON.stringify({ type: "turn.cancel" }));
        const cancelAck = await waitFor((m) => m.type === "turn.cancelled");
        assert.equal(cancelAck.turnCancelled, true);
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(abortedCount, 1);

        // Both turns received the session's active threadId
        assert.deepEqual(seenThreadIds, [thread.id, thread.id]);
        ws.close();
      } finally {
        await server.stop();
        await orchestrator.dispose();
      }
    });
  });

  it("reports skipped live probes explicitly and fails clearly when --require-live has no credentials", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../../..");
    const cleanEnv = { ...process.env };
    delete cleanEnv.ANTHROPIC_API_KEY;
    delete cleanEnv.OPENAI_API_KEY;

    const optionalRun = spawnSync("bun", ["run", "scripts/eval-runner.ts", "--live", "--json"], {
      cwd: repoRoot,
      env: cleanEnv,
      encoding: "utf8",
    });
    assert.equal(optionalRun.status, 0);
    const optionalJson = JSON.parse(optionalRun.stdout) as {
      liveStatus: string;
      liveSkipReason?: string;
      passed: boolean;
    };
    assert.equal(optionalJson.liveStatus, "skipped");
    assert.ok(optionalJson.liveSkipReason?.includes("ANTHROPIC_API_KEY"));
    assert.equal(optionalJson.passed, true);

    const requiredRun = spawnSync("bun", ["run", "scripts/eval-runner.ts", "--require-live", "--json"], {
      cwd: repoRoot,
      env: cleanEnv,
      encoding: "utf8",
    });
    assert.equal(requiredRun.status, 1);
    const requiredJson = JSON.parse(requiredRun.stdout) as {
      liveStatus: string;
      passed: boolean;
    };
    assert.equal(requiredJson.liveStatus, "failed");
    assert.equal(requiredJson.passed, false);
  });

  it("validates negotiated MCP protocol versions and rejects failed initialized notifications", async () => {
    assert.equal(validateNegotiatedMcpProtocolVersion({ protocolVersion: "2025-06-18" }), "2025-06-18");
    assert.equal(validateNegotiatedMcpProtocolVersion({ protocolVersion: "2025-11-25" }), "2025-11-25");
    assert.ok(MCP_ACCEPTED_PROTOCOL_VERSIONS.has("2024-11-05"));
    assert.throws(() => validateNegotiatedMcpProtocolVersion({}), /protocolVersion/i);
    assert.throws(
      () => validateNegotiatedMcpProtocolVersion({ protocolVersion: "2099-01-01" }),
      /Unsupported MCP protocol version/i,
    );

    // Live local HTTP mock MCP server verifying bad version, failed notification, and valid negotiation
    let scenario: "ok" | "bad-version" | "missing-version" | "bad-notify" = "bad-version";
    const srv = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          id?: number;
          method?: string;
        };
        if (body.method === "initialize") {
          const result =
            scenario === "bad-version"
              ? { protocolVersion: "1999-01-01", capabilities: {} }
              : scenario === "missing-version"
                ? { capabilities: {} }
                : { protocolVersion: "2025-06-18", capabilities: { tools: {} } };
          res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-1" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result }));
          return;
        }
        if (body.method === "notifications/initialized") {
          if (scenario === "bad-notify") {
            res.writeHead(500, { "content-type": "text/plain" });
            res.end("notification failed");
            return;
          }
          res.writeHead(202);
          res.end();
          return;
        }
        if (body.method === "tools/list") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id ?? 2,
              result: { tools: [{ name: "ping", description: "Ping", inputSchema: { type: "object" } }] },
            }),
          );
          return;
        }
        res.writeHead(400);
        res.end();
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const addr = srv.address();
    assert.ok(addr && typeof addr === "object");
    const url = `http://127.0.0.1:${addr.port}/mcp`;

    const mgr = new McpManager();
    const now = new Date().toISOString();
    const baseServer = {
      id: "mcp-neg-1",
      name: "NegotiationTest",
      transport: "http" as const,
      command: "",
      args: [],
      env: {},
      url,
      headers: {},
      enabled: true,
      status: "disconnected" as const,
      lastError: null,
      tools: [],
      createdAt: now,
      updatedAt: now,
    };

    try {
      scenario = "bad-version";
      const badVer = await mgr.probeServer(baseServer);
      assert.equal(badVer.status, "error");
      assert.match(badVer.error ?? "", /Unsupported MCP protocol version/i);

      scenario = "missing-version";
      const missingVer = await mgr.probeServer(baseServer);
      assert.equal(missingVer.status, "error");
      assert.match(missingVer.error ?? "", /protocolVersion/i);

      scenario = "bad-notify";
      const badNotify = await mgr.probeServer(baseServer);
      assert.equal(badNotify.status, "error");
      assert.match(badNotify.error ?? "", /notifications\/initialized/i);

      scenario = "ok";
      const ok = await mgr.probeServer(baseServer);
      assert.equal(ok.status, "connected");
      assert.equal(ok.tools.length, 1);
      assert.equal(ok.tools[0]?.name, "ping");
    } finally {
      mgr.dispose();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("explains effective tool permissions across local/vps hosts, modes, capability flags, and wildcards", async () => {
    await withTempEnv(async ({ db, wm }) => {
      const mcp = new McpManager();
      const baseAgent = db.createAgent({
        name: "PermAgent",
        role: "Ops",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Ops",
        permissionMode: "ask",
        workspacePath: wm.sharedRoot,
      }).agent;

      const localEngine = new SapBotToolEngine({
        db,
        workspaceManager: wm,
        mcpManager: mcp,
        hostMode: "local",
      } as unknown as ConstructorParameters<typeof SapBotToolEngine>[0]);
      const vpsEngine = new SapBotToolEngine({
        db,
        workspaceManager: wm,
        mcpManager: mcp,
        hostMode: "vps",
      } as unknown as ConstructorParameters<typeof SapBotToolEngine>[0]);

      const restrictedAgent = {
        ...baseAgent,
        computerUse: false,
        allowAutomation: false,
      };
      const localAsk = localEngine.resolveEffectiveToolPermissions(restrictedAgent, {
        platform: "linux",
        hostMode: "local",
      });
      const vpsTurbo = vpsEngine.resolveEffectiveToolPermissions(
        { ...baseAgent, permissionMode: "turbo", computerUse: true, allowAutomation: true },
        { platform: "linux", hostMode: "vps" },
      );

      // Every single registered tool has a concrete status and non-empty rule explanation
      assert.ok(localAsk.length >= 40);
      for (const entry of [...localAsk, ...vpsTurbo]) {
        assert.ok(["available", "conditional", "denied"].includes(entry.status));
        assert.ok(entry.reason.length > 0);
      }

      // Capability flags and platform rules explained
      const compUse = localAsk.find((e) => e.name === "computer_use");
      assert.equal(compUse?.status, "denied");
      assert.equal(compUse?.ruleSource, "capability-flag");

      const apple = localAsk.find((e) => e.name === "apple_app");
      assert.equal(apple?.status, "denied");
      assert.equal(apple?.ruleSource, "platform");

      const routine = localAsk.find((e) => e.name === "create_routine");
      assert.equal(routine?.status, "denied");
      assert.equal(routine?.ruleSource, "capability-flag");

      // forget_memory is explicitly accounted for in the effective matrix
      const forget = localAsk.find((e) => e.name === "forget_memory");
      assert.ok(forget, "forget_memory must be explained in effective tool permissions");

      // Wildcard denylist pattern explicitly marks matching tools denied
      const withWildcardDeny = localEngine.resolveEffectiveToolPermissions(
        {
          ...baseAgent,
          runtimePolicy: AgentRuntimePolicySchema.parse({
            toolDenylist: ["mac_node_*"],
          }),
        },
        { platform: "darwin", hostMode: "local" },
      );
      const macNodeTools = withWildcardDeny.filter((e) => e.name.startsWith("mac_node_"));
      assert.ok(macNodeTools.length > 0);
      assert.ok(macNodeTools.every((e) => e.status === "denied"));

      mcp.dispose();
    });
  });
});
