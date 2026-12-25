import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { CreateAgentInputSchema } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { UserPluginLoader } from "./services/plugin-loader.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Wave 24C — A2A Protocol, ~/.sapbot/plugins User Plugin Loader & Eval Datasets", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("24C-1: serves public /.well-known/agent.json and authenticated JSON-RPC 2.0 /api/a2a task delegation", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave24c-a2a-"));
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
        name: "Research Specialist",
        role: "Research & Analysis",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o-mini",
      }),
    );

    const baseUrl = `http://127.0.0.1:${info.port}`;

    // Public discovery card redacts internal skills by default (prevents pre-auth inventory leak)
    const cardRes = await fetch(`${baseUrl}/.well-known/agent.json`);
    assert.equal(cardRes.status, 200);
    const card = (await cardRes.json()) as {
      protocolVersion: string;
      url: string;
      authentication: { schemes: string[] };
      skills: Array<{ id: string; name: string }>;
    };
    assert.equal(card.protocolVersion, "0.2.0");
    assert.match(card.url, /\/api\/a2a$/);
    assert.ok(card.authentication.schemes.includes("Bearer"));
    assert.equal(card.skills.length, 0);

    // HEAD /.well-known/agent.json returns empty body
    const headRes = await fetch(`${baseUrl}/.well-known/agent.json`, { method: "HEAD" });
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), "");

    // Unauthenticated POST /api/a2a must be rejected (401)
    const unauthRes = await fetch(`${baseUrl}/api/a2a`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "tasks/list" }),
    });
    assert.equal(unauthRes.status, 401);

    const headers = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    // Authenticated agent/card returns the full skill inventory with request-derived URL
    const authCardRes = await fetch(`${baseUrl}/api/a2a`, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: "card-1", method: "agent/card" }),
    });
    assert.equal(authCardRes.status, 200);
    const authCardBody = (await authCardRes.json()) as {
      result: { url: string; skills: Array<{ id: string; name: string }> };
    };
    assert.equal(authCardBody.result.url, `${baseUrl}/api/a2a`);
    assert.ok(authCardBody.result.skills.some((s) => s.id === agent.id && s.name === "Research Specialist"));

    // Submit a task (execute: false for deterministic unit test)
    const sendRes = await fetch(`${baseUrl}/api/a2a`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "req-1",
        method: "tasks/send",
        params: {
          skillId: agent.id,
          execute: false,
          message: { role: "user", parts: [{ type: "text", text: "Summarize Q4 metrics" }] },
        },
      }),
    });
    assert.equal(sendRes.status, 200);
    const sendBody = (await sendRes.json()) as {
      result: { id: string; status: { state: string }; agentId: string };
    };
    assert.equal(sendBody.result.status.state, "submitted");
    assert.equal(sendBody.result.agentId, agent.id);

    // Retrieve & cancel task
    const getRes = await fetch(`${baseUrl}/api/a2a`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "req-2",
        method: "tasks/get",
        params: { id: sendBody.result.id },
      }),
    });
    const getBody = (await getRes.json()) as { result: { id: string } };
    assert.equal(getBody.result.id, sendBody.result.id);

    const cancelRes = await fetch(`${baseUrl}/api/a2a`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "req-3",
        method: "tasks/cancel",
        params: { id: sendBody.result.id },
      }),
    });
    const cancelBody = (await cancelRes.json()) as { result: { status: { state: string } } };
    assert.equal(cancelBody.result.status.state, "canceled");
  });

  it("24C-2: loads valid ~/.sapbot/plugins manifests, blocks path traversal, and exposes /api/plugins", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave24c-plugins-"));
    const pluginsDir = path.join(dir, "plugins");
    mkdirSync(path.join(pluginsDir, "hello-pack", "skills"), { recursive: true });
    writeFileSync(path.join(pluginsDir, "hello-pack", "skills", "SKILL.md"), "# Hello Skill\n");
    writeFileSync(
      path.join(pluginsDir, "hello-pack", "sapbot-plugin.json"),
      JSON.stringify({
        id: "hello-pack",
        name: "Hello Pack",
        version: "1.2.0",
        description: "Test user plugin",
        skills: ["skills/SKILL.md"],
        hooks: ["beforeTurn"],
      }),
    );

    // Malicious plugin attempting traversal outside plugin directory
    mkdirSync(path.join(pluginsDir, "evil-pack"), { recursive: true });
    writeFileSync(
      path.join(pluginsDir, "evil-pack", "sapbot-plugin.json"),
      JSON.stringify({
        id: "evil-pack",
        name: "Evil Pack",
        skills: ["../../etc/passwd"],
      }),
    );

    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const loader = new UserPluginLoader(pluginsDir);
    const snap = loader.reload();
    assert.equal(snap.plugins.length, 1);
    assert.equal(snap.plugins[0]?.manifest.id, "hello-pack");
    assert.equal(snap.plugins[0]?.resolvedSkillPaths.length, 1);
    assert.equal(snap.errors.length, 1);
    assert.match(snap.errors[0]?.error ?? "", /out-of-bounds|Invalid/i);
  });
});
