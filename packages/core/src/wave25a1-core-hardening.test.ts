import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { CreateAgentInputSchema } from "@sapbot/contracts";
import WebSocket from "ws";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { A2ATaskManager, buildA2AAgentCard } from "./services/a2a-protocol.js";
import { UserPluginLoader } from "./services/plugin-loader.js";
import { encodePcm16ToWavBase64, RealtimeVoiceService } from "./services/realtime-voice-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Wave 25A-1 — Core Security, Memory Graph, A2A, Realtime Voice & Plugin Hardening", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("25A1-1: sets valid_until when superseding a memory so asOf time-travel accurately reflects historical facts", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave25a1-mem-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(async () => {
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const agent = orchestrator.createAgent(
      CreateAgentInputSchema.parse({
        name: "Temporal Analyst",
        role: "Research",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o-mini",
      }),
    );

    const oldMem = db.createMemory({
      agentId: agent.id,
      content: "Primary deployment region is us-east-1.",
      tags: ["infra", "region"],
      scope: "private",
    });

    const newMem = db.createMemory({
      agentId: agent.id,
      content: "Primary deployment region migrated to ap-southeast-1.",
      tags: ["infra", "region"],
      scope: "private",
      supersedesId: oldMem.id,
    });

    const updatedOld = db.listMemories(agent.id).find((m) => m.id === oldMem.id);
    assert.equal(updatedOld?.supersededById, newMem.id);
    assert.ok(updatedOld?.validUntil, "Superseded memory must have valid_until stamped");

    // Time-travel AFTER replacement excludes superseded old memory even when includeSuperseded=true
    const futureIso = new Date(Date.now() + 60_000).toISOString();
    const afterGraph = orchestrator.getMemoryGraph({
      agentId: agent.id,
      asOf: futureIso,
      includeSuperseded: true,
    });
    assert.ok(afterGraph.nodes.some((n) => n.id === `memory:${newMem.id}`));
    assert.ok(!afterGraph.nodes.some((n) => n.id === `memory:${oldMem.id}`));

    // Full history (no asOf) includes both nodes and exactly 1 supersedes edge
    const fullGraph = orchestrator.getMemoryGraph({ agentId: agent.id, includeSuperseded: true });
    const supersedesEdges = fullGraph.edges.filter((e) => e.kind === "supersedes");
    assert.equal(supersedesEdges.length, 1);
    assert.equal(supersedesEdges[0]?.source, `memory:${newMem.id}`);
    assert.equal(supersedesEdges[0]?.target, `memory:${oldMem.id}`);
  });

  it("25A1-2: A2A rejects unknown agentId (-32602), rejects duplicate task IDs, persists to SQLite, and preserves cancel state", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave25a1-a2a-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(async () => {
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const agent = orchestrator.createAgent(
      CreateAgentInputSchema.parse({
        name: "Ops Bot",
        role: "Ops",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o-mini",
      }),
    );

    const deferred: { resolve: ((value: string) => void) | null } = { resolve: null };
    const manager = new A2ATaskManager({
      getAgentCard: (opts) =>
        buildA2AAgentCard({
          hostName: "TestHost",
          baseUrl: opts?.baseUrl ?? "https://bot.example.com",
          version: "0.9.0",
          agents: db.listAgents(),
          includeSkills: opts?.includeSkills,
        }),
      listAgents: () => db.listAgents(),
      isEstopEngaged: () => false,
      store: db.a2aTasks,
      executeAgentPrompt: () =>
        new Promise<string>((resolve) => {
          deferred.resolve = resolve;
        }),
    });

    // Unknown agentId must fail with -32602 (never silently fall back to agents[0])
    const unknownRes = await manager.handleJsonRpc({
      jsonrpc: "2.0",
      id: "u1",
      method: "tasks/send",
      params: { agentId: "non-existent-agent", prompt: "hello", execute: false },
    });
    assert.equal(unknownRes.error?.code, -32602);

    // Create task with explicit ID and verify duplicate ID rejection
    const created = await manager.handleJsonRpc({
      jsonrpc: "2.0",
      id: "c1",
      method: "tasks/send",
      params: { id: "task-fixed-1", agentId: agent.id, prompt: "first", execute: false },
    });
    assert.ok(!created.error);
    assert.ok(db.a2aTasks.getTask("task-fixed-1"), "Task should be persisted to SQLite a2a_tasks");

    const dup = await manager.handleJsonRpc({
      jsonrpc: "2.0",
      id: "c2",
      method: "tasks/send",
      params: { id: "task-fixed-1", agentId: agent.id, prompt: "second", execute: false },
    });
    assert.equal(dup.error?.code, -32602);

    // Cancel while executing must stay canceled even when executor finishes later
    const runningPromise = manager.handleJsonRpc({
      jsonrpc: "2.0",
      id: "r1",
      method: "tasks/send",
      params: { id: "task-cancel-race", agentId: agent.id, prompt: "slow work", execute: true },
    });
    await new Promise((r) => setTimeout(r, 15));
    const canceled = manager.cancelTask("task-cancel-race");
    assert.equal(canceled?.status.state, "canceled");
    deferred.resolve?.("late response");
    const finalRpc = await runningPromise;
    assert.equal((finalRpc.result as { status: { state: string } }).status.state, "canceled");
    assert.equal(db.a2aTasks.getTask("task-cancel-race")?.status.state, "canceled");
  });

  it("25A1-3: enforces /ws/voice-realtime session ownership, idle eviction, and WAV buffering", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave25a1-voice-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const server = new HostBridgeServer({ orchestrator, port: 0, host: "127.0.0.1" });
    const info = await server.start();
    cleanups.push(async () => {
      await server.stop();
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const agent = orchestrator.createAgent(
      CreateAgentInputSchema.parse({
        name: "Voice Agent",
        role: "Assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o-mini",
      }),
    );

    // Verify WAV encoder header
    const pcm = new Uint8Array(640);
    const wavB64 = encodePcm16ToWavBase64(pcm, 16_000);
    const wavBuf = Buffer.from(wavB64, "base64");
    assert.equal(wavBuf.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(wavBuf.subarray(8, 12).toString("ascii"), "WAVE");

    // Verify idle session pruning
    const voiceSvc = new RealtimeVoiceService({ stopSpeaking: () => {} });
    const s = voiceSvc.startSession({ agentId: agent.id });
    assert.equal(voiceSvc.pruneIdleSessions(Date.now() + 20 * 60_000), 1);
    assert.equal(voiceSvc.getSession(s.id), null);

    // Connect two WS voice clients; client B must not be allowed to manipulate client A's sessionId
    const baseUrl = `http://127.0.0.1:${info.port}`;
    const getTicket = async () => {
      const r = await fetch(`${baseUrl}/api/auth/ws-ticket`, {
        method: "POST",
        headers: { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" },
        body: "{}",
      });
      const j = (await r.json()) as { ticket: string };
      return j.ticket;
    };

    const [ticketA, ticketB] = await Promise.all([getTicket(), getTicket()]);
    const wsA = new WebSocket(
      `ws://127.0.0.1:${info.port}/ws/voice-realtime?ticket=${encodeURIComponent(ticketA)}`,
    );
    const wsB = new WebSocket(
      `ws://127.0.0.1:${info.port}/ws/voice-realtime?ticket=${encodeURIComponent(ticketB)}`,
    );
    cleanups.push(() => {
      wsA.close();
      wsB.close();
    });

    const waitOpen = (ws: WebSocket) =>
      ws.readyState === WebSocket.OPEN
        ? Promise.resolve()
        : new Promise<void>((res, rej) => {
            ws.once("open", () => res());
            ws.once("error", rej);
          });

    await Promise.all([waitOpen(wsA), waitOpen(wsB)]);

    const nextMsg = (ws: WebSocket) =>
      new Promise<Record<string, unknown>>((resolve) => {
        ws.once("message", (d) => resolve(JSON.parse(String(d)) as Record<string, unknown>));
      });

    const readyAPromise = nextMsg(wsA);
    wsA.send(JSON.stringify({ type: "session.start", agentId: agent.id }));
    const readyA = await readyAPromise;
    const sessionAId = (readyA.session as { id: string }).id;
    assert.ok(sessionAId);

    // Cross-session barge-in attempt from wsB must be rejected
    const errBPromise = nextMsg(wsB);
    wsB.send(JSON.stringify({ type: "barge_in", sessionId: sessionAId }));
    const errB = await errBPromise;
    assert.equal(errB.type, "error");
    assert.match(String(errB.error ?? ""), /does not belong/i);
  });

  it("25A1-4: wires enabled UserPluginLoader skills into WorkspaceManager.listSkills and enforces Admin PIN on mutating brief/plugin routes", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave25a1-plugins-"));
    const pluginsDir = path.join(dir, "plugins");
    mkdirSync(path.join(pluginsDir, "enabled-pack", "skills", "custom-audit"), { recursive: true });
    writeFileSync(
      path.join(pluginsDir, "enabled-pack", "skills", "custom-audit", "SKILL.md"),
      "---\nname: Plugin Custom Audit\ndescription: Provided by user plugin\n---\n# Instructions\n",
    );
    writeFileSync(
      path.join(pluginsDir, "enabled-pack", "sapbot-plugin.json"),
      JSON.stringify({
        id: "enabled-pack",
        name: "Enabled Pack",
        enabled: true,
        skills: ["skills/custom-audit/SKILL.md"],
      }),
    );

    mkdirSync(path.join(pluginsDir, "disabled-pack", "skills", "hidden-skill"), { recursive: true });
    writeFileSync(
      path.join(pluginsDir, "disabled-pack", "skills", "hidden-skill", "SKILL.md"),
      "---\nname: Hidden Disabled Skill\ndescription: Should not load\n---\n",
    );
    writeFileSync(
      path.join(pluginsDir, "disabled-pack", "sapbot-plugin.json"),
      JSON.stringify({
        id: "disabled-pack",
        name: "Disabled Pack",
        enabled: false,
        skills: ["skills/hidden-skill/SKILL.md"],
      }),
    );

    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const loader = new UserPluginLoader(pluginsDir);
    loader.reload();
    workspaceManager.setPluginSkillPathsProvider(() => loader.getEnabledSkillPaths());

    const agentWs = workspaceManager.ensureAgentWorkspace("Tester", "tester-1");
    const skills = workspaceManager.listSkills(agentWs);
    assert.ok(skills.some((s) => s.name === "Plugin Custom Audit"));
    assert.ok(!skills.some((s) => s.name === "Hidden Disabled Skill"));

    // Verify Admin PIN gate on PUT /api/briefs/config and POST /api/plugins/reload
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const server = new HostBridgeServer({ orchestrator, port: 0, host: "127.0.0.1" });
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    server.setAdminPin("123456");
    const info = await server.start();
    cleanups.push(async () => {
      await server.stop();
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const authHeaders = { Authorization: `Bearer ${info.token}`, "Content-Type": "application/json" };

    const briefNoPin = await fetch(`${baseUrl}/api/briefs/config`, {
      method: "PUT",
      headers: authHeaders,
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(briefNoPin.status, 403);

    const briefWithPin = await fetch(`${baseUrl}/api/briefs/config`, {
      method: "PUT",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "123456" },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(briefWithPin.status, 200);

    const pluginNoPin = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: authHeaders,
      body: "{}",
    });
    assert.equal(pluginNoPin.status, 403);

    const pluginWithPin = await fetch(`${baseUrl}/api/plugins/reload`, {
      method: "POST",
      headers: { ...authHeaders, "X-SapBot-Admin-Pin": "123456" },
      body: "{}",
    });
    assert.equal(pluginWithPin.status, 200);
  });
});
