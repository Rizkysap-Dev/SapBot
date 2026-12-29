import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";

const tempDirs: string[] = [];

function createHarness() {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-owner-tools-")));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: ws,
    mode: "local",
    routinePollMs: 0,
  });
  return { dir, ws, db, orchestrator };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("SB-003 & SB-004: Owner-gated routine mutation tools and update_profile description", () => {
  it("SB-003: discovers update_routine/pause_routine/delete_routine, enforces mandatory interactive Owner approval even in turbo mode, and blocks non-interactive/external triggers", async () => {
    const { db, orchestrator } = createHarness();
    try {
      const turboAgent = orchestrator.createAgent({
        name: "OpsChief",
        role: "Operations",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "turbo",
      });
      const noAutoAgent = orchestrator.createAgent({
        name: "PassiveBot",
        role: "Reader",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      orchestrator.updateAgent({ id: noAutoAgent.id, allowAutomation: false });
      const refreshedNoAuto = db.getAgent(noAutoAgent.id);
      assert.ok(refreshedNoAuto);

      const routine = db.createRoutine({
        agentId: turboAgent.id,
        name: "Morning Standup",
        prompt: "Summarize daily priorities",
        intervalMinutes: 60,
        enabled: true,
      });

      const baseCtx = {
        agent: turboAgent,
        threadId: turboAgent.activeThreadId ?? "thr-ops",
        messageId: "msg-ops",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Discoverable via tool_search for automation-enabled agents, hidden for allowAutomation=false
      const searchOk = JSON.parse(
        (
          await orchestrator.toolEngine.executeTool(
            "tool_search",
            { query: "routine", source: "builtin", limit: 20 },
            baseCtx,
          )
        ).content,
      ) as { tools: Array<{ name: string }> };
      const discoveredNames = searchOk.tools.map((t) => t.name);
      assert.equal(discoveredNames.includes("update_routine"), true);
      assert.equal(discoveredNames.includes("pause_routine"), true);
      assert.equal(discoveredNames.includes("delete_routine"), true);

      const searchNoAuto = JSON.parse(
        (
          await orchestrator.toolEngine.executeTool(
            "tool_search",
            { query: "routine", source: "builtin", limit: 20 },
            { ...baseCtx, agent: refreshedNoAuto, threadId: refreshedNoAuto.activeThreadId ?? "thr-no" },
          )
        ).content,
      ) as { tools: Array<{ name: string }> };
      assert.equal(
        searchNoAuto.tools.some((t) =>
          ["create_routine", "update_routine", "pause_routine", "delete_routine"].includes(t.name),
        ),
        false,
      );

      // 2. Non-interactive and external triggers are ALWAYS blocked (even in turbo mode)
      const bgBlocked = await orchestrator.toolEngine.executeTool(
        "pause_routine",
        { routineId: routine.id },
        { ...baseCtx, nonInteractive: true },
      );
      assert.equal(bgBlocked.isError, true);
      assert.match(bgBlocked.content, /interactive Owner approval/i);
      assert.equal(db.getRoutine(routine.id)?.enabled, true);

      const extBlocked = await orchestrator.toolEngine.executeTool(
        "delete_routine",
        { routineId: routine.id },
        { ...baseCtx, triggerOrigin: "bridge" },
      );
      assert.equal(extBlocked.isError, true);
      assert.match(extBlocked.content, /interactive Owner approval/i);
      assert.ok(db.getRoutine(routine.id));

      // 3. Cross-agent guard: non-autonomous peer cannot mutate turboAgent's routine
      const peer = orchestrator.createAgent({
        name: "JuniorPeer",
        role: "Assistant",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const peerBlocked = await orchestrator.toolEngine.executeTool(
        "pause_routine",
        { routineId: routine.id },
        { ...baseCtx, agent: peer, threadId: peer.activeThreadId ?? "thr-peer" },
      );
      assert.equal(peerBlocked.isError, true);
      assert.match(peerBlocked.content, /Security guardrail|Hierarchy guardrail/i);

      // 4. Interactive Owner denial prevents mutation (even in turbo mode!)
      const seenPrompts: Array<{ toolName: string; allowAlways: boolean }> = [];
      let approveNext = false;
      const unsub = orchestrator.subscribe((ev) => {
        if (ev.type === "interaction.requested" && ev.interaction.kind === "permission") {
          seenPrompts.push({
            toolName: ev.interaction.toolName,
            allowAlways: ev.interaction.allowAlways,
          });
          orchestrator.resolveInteraction({
            interactionId: ev.interaction.id,
            approved: approveNext,
            alwaysAllow: false,
          });
        }
      });

      try {
        approveNext = false;
        const deniedUpdate = await orchestrator.toolEngine.executeTool(
          "update_routine",
          { routineId: routine.id, name: "Unauthorized Rename" },
          baseCtx,
        );
        assert.equal(deniedUpdate.isError, true);
        assert.match(deniedUpdate.content, /Permission denied by Owner/i);
        assert.equal(db.getRoutine(routine.id)?.name, "Morning Standup");

        // 5. Interactive Owner approval applies update_routine, pause_routine (pause & resume), and delete_routine
        approveNext = true;
        const updatedRes = await orchestrator.toolEngine.executeTool(
          "update_routine",
          { routineId: routine.id, name: "Executive Standup", intervalMinutes: 120 },
          baseCtx,
        );
        assert.equal(updatedRes.isError, false);
        assert.equal(db.getRoutine(routine.id)?.name, "Executive Standup");
        assert.equal(db.getRoutine(routine.id)?.intervalMinutes, 120);

        const pausedRes = await orchestrator.toolEngine.executeTool(
          "pause_routine",
          { routineId: routine.id, paused: true },
          baseCtx,
        );
        assert.equal(pausedRes.isError, false);
        assert.equal(db.getRoutine(routine.id)?.enabled, false);

        const resumedRes = await orchestrator.toolEngine.executeTool(
          "pause_routine",
          { routineId: routine.id, paused: false },
          baseCtx,
        );
        assert.equal(resumedRes.isError, false);
        assert.equal(db.getRoutine(routine.id)?.enabled, true);

        const deletedRes = await orchestrator.toolEngine.executeTool(
          "delete_routine",
          { routineId: routine.id },
          baseCtx,
        );
        assert.equal(deletedRes.isError, false);
        assert.equal(db.getRoutine(routine.id), null);

        // Every single routine mutation prompted Owner with allowAlways: false
        assert.equal(seenPrompts.length, 5);
        assert.equal(
          seenPrompts.every((p) => p.allowAlways === false),
          true,
        );
      } finally {
        unsub();
      }
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("SB-004: update_profile supports description up to 500 chars while enforcing non-owner blocks and systemPromptLocked Owner approval", async () => {
    const { db, ws, orchestrator } = createHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "ProfileBot",
        role: "Research",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Base prompt.",
        permissionMode: "full-access",
      });

      const ctx = {
        agent,
        threadId: agent.activeThreadId ?? "thr-prof",
        messageId: "msg-prof",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Unlocked agent updates description during Owner turn -> persisted & injected into system prompt
      const okRes = await orchestrator.toolEngine.executeTool(
        "update_profile",
        { description: "Tracks engineering releases and security advisories." },
        { ...ctx, triggerOrigin: "owner" },
      );
      assert.equal(okRes.isError, false);
      const afterOk = db.getAgent(agent.id);
      assert.ok(afterOk);
      assert.equal(afterOk.description, "Tracks engineering releases and security advisories.");
      const promptParts = ws.buildCacheSafePromptParts(afterOk, [], []);
      assert.ok(
        promptParts.systemPrompt.includes("Summary: Tracks engineering releases and security advisories."),
      );

      // 2. Rejects >500 chars
      const tooLongRes = await orchestrator.toolEngine.executeTool(
        "update_profile",
        { description: "x".repeat(501) },
        { ...ctx, triggerOrigin: "owner" },
      );
      assert.equal(tooLongRes.isError, true);
      assert.match(tooLongRes.content, /500 characters/i);

      // 3. Rejects external / non-owner trigger even when unlocked
      const extRes = await orchestrator.toolEngine.executeTool(
        "update_profile",
        { description: "Injected description from webhook" },
        { ...ctx, triggerOrigin: "webhook" },
      );
      assert.equal(extRes.isError, true);
      assert.match(extRes.content, /non-owner triggers cannot modify an agent's description/i);
      assert.equal(
        db.getAgent(agent.id)?.description,
        "Tracks engineering releases and security advisories.",
      );

      // 4. When systemPromptLocked=true, non-interactive is blocked and interactive requires Owner approval
      orchestrator.updateAgent({ id: agent.id, systemPromptLocked: true });
      const lockedAgent = db.getAgent(agent.id);
      assert.ok(lockedAgent);

      const lockedBgRes = await orchestrator.toolEngine.executeTool(
        "update_profile",
        { description: "Sneaky background description" },
        { ...ctx, agent: lockedAgent, nonInteractive: true },
      );
      assert.equal(lockedBgRes.isError, true);
      assert.match(lockedBgRes.content, /locked by the Owner/i);

      let approveLocked = false;
      const requestedDetails: string[] = [];
      const unsub = orchestrator.subscribe((ev) => {
        if (ev.type === "interaction.requested" && ev.interaction.kind === "permission") {
          requestedDetails.push(ev.interaction.details);
          orchestrator.resolveInteraction({
            interactionId: ev.interaction.id,
            approved: approveLocked,
            alwaysAllow: false,
          });
        }
      });

      try {
        approveLocked = false;
        const lockedDeny = await orchestrator.toolEngine.executeTool(
          "update_profile",
          { description: "Denied locked description" },
          { ...ctx, agent: lockedAgent, triggerOrigin: "owner" },
        );
        assert.equal(lockedDeny.isError, true);
        assert.equal(
          db.getAgent(agent.id)?.description,
          "Tracks engineering releases and security advisories.",
        );

        approveLocked = true;
        const lockedAllow = await orchestrator.toolEngine.executeTool(
          "update_profile",
          { description: "Approved locked description" },
          { ...ctx, agent: lockedAgent, triggerOrigin: "owner" },
        );
        assert.equal(lockedAllow.isError, false);
        assert.equal(db.getAgent(agent.id)?.description, "Approved locked description");
        assert.ok(requestedDetails.some((d) => d.includes("Approved locked description")));
      } finally {
        unsub();
      }
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });
});
