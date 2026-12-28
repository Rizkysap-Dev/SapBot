import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { CreateAgentInputSchema, type WsServerEvent } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("orchestrator.deleteAgent broadcasts synchronized channel and subordinate updates", () => {
  it("emits channel.upserted for affected channels and agent.upserted for re-parented subordinates", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-delete-agent-events-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      routinePollMs: 0,
    });

    try {
      const rootLead = orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "Root Lead",
          role: "Director",
          accent: "sky",
          providerId: "openai",
          model: "gpt-4o-mini",
        }),
      );
      const removed = orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "Removed Lead",
          role: "Ops",
          accent: "emerald",
          providerId: "openai",
          model: "gpt-4o-mini",
          parentAgentId: rootLead.id,
        }),
      );
      const survivor = orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "Survivor",
          role: "Engineer",
          accent: "amber",
          providerId: "openai",
          model: "gpt-4o-mini",
          parentAgentId: removed.id,
        }),
      );
      const bystander = orchestrator.createAgent(
        CreateAgentInputSchema.parse({
          name: "Bystander",
          role: "QA",
          accent: "rose",
          providerId: "openai",
          model: "gpt-4o-mini",
        }),
      );

      const affectedChannel = orchestrator.createChannel({
        name: "Ops Channel",
        topic: "Shared",
        routingMode: "lead",
        ownerAgentId: removed.id,
        memberAgentIds: [removed.id, survivor.id],
      });
      const memberOnlyChannel = orchestrator.createChannel({
        name: "Member Channel",
        topic: "Non-owner member",
        routingMode: "lead",
        ownerAgentId: bystander.id,
        memberAgentIds: [bystander.id, removed.id],
      });
      const soloChannel = orchestrator.createChannel({
        name: "Solo Channel",
        topic: "Only removed",
        routingMode: "lead",
        ownerAgentId: removed.id,
        memberAgentIds: [removed.id],
      });
      const unaffectedChannel = orchestrator.createChannel({
        name: "QA Channel",
        topic: "Unrelated",
        routingMode: "lead",
        ownerAgentId: bystander.id,
        memberAgentIds: [bystander.id],
      });

      const events: WsServerEvent[] = [];
      const unsubscribe = orchestrator.subscribe((event) => {
        events.push(event);
      });

      const missingDeleted = orchestrator.deleteAgent("non-existent-agent");
      assert.equal(missingDeleted, false);
      assert.equal(events.length, 0);

      const deleted = orchestrator.deleteAgent(removed.id);
      unsubscribe();

      assert.equal(deleted, true);

      const deletedEvents = events.filter(
        (e): e is Extract<WsServerEvent, { type: "agent.deleted" }> => e.type === "agent.deleted",
      );
      assert.deepEqual(
        deletedEvents.map((e) => e.agentId),
        [removed.id],
      );

      const channelUpserts = events.filter(
        (e): e is Extract<WsServerEvent, { type: "channel.upserted" }> => e.type === "channel.upserted",
      );
      const byChannelId = new Map(channelUpserts.map((e) => [e.channel.id, e.channel]));

      assert.equal(byChannelId.has(unaffectedChannel.id), false);
      assert.deepEqual(byChannelId.get(affectedChannel.id)?.memberAgentIds, [survivor.id]);
      assert.equal(byChannelId.get(affectedChannel.id)?.ownerAgentId, survivor.id);
      assert.deepEqual(byChannelId.get(memberOnlyChannel.id)?.memberAgentIds, [bystander.id]);
      assert.equal(byChannelId.get(memberOnlyChannel.id)?.ownerAgentId, bystander.id);
      assert.deepEqual(byChannelId.get(soloChannel.id)?.memberAgentIds, []);
      assert.equal(byChannelId.get(soloChannel.id)?.ownerAgentId, null);

      const agentUpserts = events.filter(
        (e): e is Extract<WsServerEvent, { type: "agent.upserted" }> => e.type === "agent.upserted",
      );
      assert.deepEqual(
        agentUpserts.map((e) => [e.agent.id, e.agent.parentAgentId]),
        [[survivor.id, rootLead.id]],
      );
    } finally {
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
