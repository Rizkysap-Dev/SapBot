import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Channel Admin PIN hardening & DELETE /api/waits/:id status forwarding", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupBridge() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-chan-wait-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    const agent = orchestrator.createAgent({
      name: "ChannelOpsAgent",
      role: "Ops",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    return {
      orchestrator,
      bridge,
      agent,
      baseUrl: `http://127.0.0.1:${info.port}`,
      token: info.token,
    };
  }

  it("enforces Admin PIN on channel mutating routes (403 without PIN, 200/201 with PIN) while allowing reads", async () => {
    const { orchestrator, bridge, agent, baseUrl, token } = await setupBridge();
    const adminPin = "654321";
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    bridge.setAdminPin(adminPin);

    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
    const pinHeaders = {
      ...authHeaders,
      "X-SapBot-Admin-Pin": adminPin,
    };

    // 1. Read route remains accessible without PIN
    const listBefore = await fetch(`${baseUrl}/api/channels`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(listBefore.status, 200);

    // 2. POST /api/channels requires Admin PIN
    const createNoPin = await fetch(`${baseUrl}/api/channels`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ name: "ops", topic: "Ops", memberAgentIds: [agent.id] }),
    });
    assert.equal(createNoPin.status, 403);

    const createWithPin = await fetch(`${baseUrl}/api/channels`, {
      method: "POST",
      headers: pinHeaders,
      body: JSON.stringify({ name: "ops", topic: "Ops", memberAgentIds: [agent.id] }),
    });
    assert.equal(createWithPin.status, 201);
    const createdJson = (await createWithPin.json()) as { channel: { id: string; name: string } };
    const channelId = createdJson.channel.id;
    assert.equal(createdJson.channel.name, "ops");

    // 3. POST /api/channels/:id/messages and POST /api/channels/:id/stop align with 1:1 chat (authenticated Owner allowed without Admin PIN)
    const msgNoPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}/messages`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ content: "Hello without PIN", attachmentPaths: [] }),
    });
    assert.equal(msgNoPin.status, 201);

    const stopNoPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}/stop`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(stopNoPin.status, 200);

    const msgWithPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}/messages`, {
      method: "POST",
      headers: pinHeaders,
      body: JSON.stringify({ content: "Hello with PIN", attachmentPaths: [] }),
    });
    assert.equal(msgWithPin.status, 201);

    const listMsgs = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}/messages`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(listMsgs.status, 200);

    // 4. PATCH /api/channels/:id requires Admin PIN
    const patchNoPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ topic: "Blocked" }),
    });
    assert.equal(patchNoPin.status, 403);

    const patchWithPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}`, {
      method: "PATCH",
      headers: pinHeaders,
      body: JSON.stringify({ topic: "Updated topic" }),
    });
    assert.equal(patchWithPin.status, 200);

    // 5. POST /api/channels/:id/compact requires Admin PIN
    const compactNoPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}/compact`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(compactNoPin.status, 403);

    const compactWithPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}/compact`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "X-SapBot-Admin-Pin": adminPin },
    });
    assert.equal(compactWithPin.status, 200);

    // 6. POST /api/channels/:id/clear requires Admin PIN
    const clearNoPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}/clear`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(clearNoPin.status, 403);

    const clearWithPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}/clear`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "X-SapBot-Admin-Pin": adminPin },
    });
    assert.equal(clearWithPin.status, 200);

    // 7. DELETE /api/channels/:id requires Admin PIN
    const deleteNoPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deleteNoPin.status, 403);

    const deleteWithPin = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channelId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "X-SapBot-Admin-Pin": adminPin },
    });
    assert.equal(deleteWithPin.status, 200);
  });

  it("forwards status ('closed' vs 'cancelled') in DELETE /api/waits/:id via query or JSON body and defaults to 'cancelled'", async () => {
    const { orchestrator, agent, baseUrl, token } = await setupBridge();
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const wait1 = orchestrator.createAgentWait({
      agentId: agent.id,
      requestText: "Wait for approval",
      note: "Approval",
    });
    const wait2 = orchestrator.createAgentWait({
      agentId: agent.id,
      requestText: "Wait for webhook",
      note: "Webhook",
    });
    const wait3 = orchestrator.createAgentWait({
      agentId: agent.id,
      requestText: "Wait default",
      note: "Default",
    });
    const wait4 = orchestrator.createAgentWait({
      agentId: agent.id,
      requestText: "Wait body",
      note: "Body",
    });

    // Query ?status=closed
    const resClosedQuery = await fetch(`${baseUrl}/api/waits/${encodeURIComponent(wait1.id)}?status=closed`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resClosedQuery.status, 200);
    const json1 = (await resClosedQuery.json()) as { wait: { status: string } | null };
    assert.equal(json1.wait?.status, "closed");

    // Query ?status=cancelled
    const resCancelledQuery = await fetch(
      `${baseUrl}/api/waits/${encodeURIComponent(wait2.id)}?status=cancelled`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    assert.equal(resCancelledQuery.status, 200);
    const json2 = (await resCancelledQuery.json()) as { wait: { status: string } | null };
    assert.equal(json2.wait?.status, "cancelled");

    // Default (no query, no body) -> "cancelled"
    const resDefault = await fetch(`${baseUrl}/api/waits/${encodeURIComponent(wait3.id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resDefault.status, 200);
    const json3 = (await resDefault.json()) as { wait: { status: string } | null };
    assert.equal(json3.wait?.status, "cancelled");

    // JSON body { status: "closed" }
    const resClosedBody = await fetch(`${baseUrl}/api/waits/${encodeURIComponent(wait4.id)}`, {
      method: "DELETE",
      headers,
      body: JSON.stringify({ status: "closed" }),
    });
    assert.equal(resClosedBody.status, 200);
    const json4 = (await resClosedBody.json()) as { wait: { status: string } | null };
    assert.equal(json4.wait?.status, "closed");

    // Invalid status -> 400
    const resInvalid = await fetch(`${baseUrl}/api/waits/${encodeURIComponent(wait4.id)}?status=bogus`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(resInvalid.status, 400);
  });
});
