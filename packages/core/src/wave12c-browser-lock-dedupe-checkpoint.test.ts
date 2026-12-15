import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { ProviderRegistry } from "./providers/registry.js";

const tempDirs: string[] = [];

function createEnv() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave12c-"));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const registry = new ProviderRegistry();
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: ws,
    registry,
    routinePollMs: 0,
  });
  return { dir, ws, db, orchestrator };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 12C — Single-Flight Channel Dedupe, Per-Profile Browser Lock & Pipeline Checkpoints", () => {
  it("serializes same-agent bursts per channel while keeping distinct @mentioned agents parallel", async () => {
    const { db, orchestrator } = createEnv();
    try {
      const lead = orchestrator.createAgent({
        name: "Social Media Manager",
        role: "Lead",
        accent: "cyan",
        providerId: "openai",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const creator = orchestrator.createAgent({
        name: "Content Creator",
        role: "Video",
        accent: "sky",
        providerId: "openai",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const channel = orchestrator.createChannel({
        name: "affiliate",
        topic: "Prod",
        instructions: "",
        ownerAgentId: lead.id,
        memberAgentIds: [lead.id, creator.id],
      });

      let creatorConcurrent = 0;
      let maxCreatorConcurrent = 0;
      let creatorTotalRuns = 0;
      let combinedActive = 0;
      let maxCombinedActive = 0;

      orchestrator.runQuickPrompt = (async (agentId) => {
        combinedActive += 1;
        maxCombinedActive = Math.max(maxCombinedActive, combinedActive);
        if (agentId === creator.id) {
          creatorConcurrent += 1;
          creatorTotalRuns += 1;
          maxCreatorConcurrent = Math.max(maxCreatorConcurrent, creatorConcurrent);
        }
        await new Promise((r) => setTimeout(r, 35));
        if (agentId === creator.id) {
          creatorConcurrent -= 1;
        }
        combinedActive -= 1;
        return `ACK ${agentId === creator.id ? creatorTotalRuns : "lead"}`;
      }) as typeof orchestrator.runQuickPrompt;

      // Fire 3 bursts mentioning @Content Creator + duplicate mention in first message
      await orchestrator.sendChannelMessage(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "@ContentCreator start render and check @Content Creator again",
          attachmentPaths: [],
        },
        { ownerAuthenticated: true },
      );
      await orchestrator.sendChannelMessage(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "@ContentCreator burst 2",
          attachmentPaths: [],
        },
        { ownerAuthenticated: true },
      );
      await orchestrator.sendChannelMessage(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "@ContentCreator burst 3",
          attachmentPaths: [],
        },
        { ownerAuthenticated: true },
      );

      await new Promise((r) => setTimeout(r, 150));
      assert.equal(maxCreatorConcurrent, 1, "Same agent in one channel must never run concurrently");
      assert.equal(creatorTotalRuns, 2, "Bursts coalesce into initial run + 1 trailing run");

      // Different agents mentioned together still run concurrently
      await orchestrator.sendChannelMessageAndCollectReplies(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "@SocialMediaManager @ContentCreator coordinate simultaneously",
          attachmentPaths: [],
        },
        { ownerAuthenticated: true },
      );
      assert.ok(maxCombinedActive >= 2, "Distinct channel agents must still execute in parallel");
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("serializes browser_action calls on the same profileId while allowing distinct profiles in parallel", async () => {
    const { db, orchestrator } = createEnv();
    try {
      const agentA = orchestrator.createAgent({
        name: "BrowserA",
        role: "Ops",
        accent: "cyan",
        providerId: "openai",
        systemPrompt: "",
        permissionMode: "full-access",
      });
      const events: string[] = [];
      const activeByProfile = new Map<string, number>();
      const maxByProfile = new Map<string, number>();

      orchestrator.setBrowserActionHandler(async (input) => {
        const prof = input.profileId ?? "default";
        const cur = (activeByProfile.get(prof) ?? 0) + 1;
        activeByProfile.set(prof, cur);
        maxByProfile.set(prof, Math.max(maxByProfile.get(prof) ?? 0, cur));
        events.push(`start:${prof}:${input.url ?? input.action}`);
        await new Promise((r) => setTimeout(r, 30));
        events.push(`end:${prof}:${input.url ?? input.action}`);
        activeByProfile.set(prof, cur - 1);
        return { ok: true, profileId: prof };
      });

      const baseCtx = {
        agent: agentA,
        threadId: "t-browser",
        messageId: "m-browser",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      await Promise.all([
        orchestrator.toolEngine.executeTool(
          "browser_action",
          { action: "navigate", url: "https://example.com/1", profileId: "profile-shared" },
          baseCtx,
        ),
        orchestrator.toolEngine.executeTool(
          "browser_action",
          { action: "click", selector: "#go", profileId: "profile-shared" },
          baseCtx,
        ),
        orchestrator.toolEngine.executeTool(
          "browser_action",
          { action: "navigate", url: "https://example.com/other", profileId: "profile-isolated" },
          baseCtx,
        ),
      ]);

      assert.equal(
        maxByProfile.get("profile-shared"),
        1,
        "Shared browser profileId actions must serialize strictly FIFO",
      );
      const sharedEndFirst = events.indexOf("end:profile-shared:https://example.com/1");
      const sharedStartSecond = events.indexOf("start:profile-shared:click");
      assert.ok(sharedEndFirst !== -1 && sharedStartSecond > sharedEndFirst);
      assert.ok(events.includes("end:profile-isolated:https://example.com/other"));
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("persists structured pipeline checkpoints and surfaces browser/checkpoint guidance in prompts", async () => {
    const { db, ws, orchestrator } = createEnv();
    try {
      const lead = orchestrator.createAgent({
        name: "PipelineAgent",
        role: "Creator",
        accent: "cyan",
        providerId: "openai",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const channel = orchestrator.createChannel({
        name: "affiliate",
        topic: "Prod",
        instructions: "",
        ownerAgentId: lead.id,
        memberAgentIds: [lead.id],
      });

      const ctx = {
        agent: lead,
        threadId: "t-pipe",
        channelId: channel.id,
        messageId: "m-pipe",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      const step1 = await orchestrator.toolEngine.executeTool(
        "update_pipeline_checkpoint",
        {
          pipelineId: "ecoco-batch1",
          title: "ECOCO E2021 Carousel & Video",
          profileId: "flow-creator-1",
          stagesOrder: ["raw", "Flow", "ffmpeg", "qa"],
          stage: "raw",
          status: "completed",
          artifacts: ["/Shared/ecoco/raw/ref1.png", "/Shared/ecoco/raw/ref2.png"],
          note: "2 clean studio keyframes ready",
        },
        ctx,
      );
      assert.equal(step1.isError, false);
      const parsed1 = JSON.parse(step1.content);
      assert.equal(parsed1.resumeStage, "Flow");
      assert.equal(parsed1.stages.raw.status, "completed");

      const step2 = await orchestrator.toolEngine.executeTool(
        "update_pipeline_checkpoint",
        {
          pipelineId: "ecoco-batch1",
          stage: "Flow",
          status: "failed",
          note: "Timeout waiting on Flow render",
        },
        ctx,
      );
      assert.equal(step2.isError, false);

      const loaded = await orchestrator.toolEngine.executeTool(
        "get_pipeline_checkpoint",
        { pipelineId: "ecoco-batch1" },
        ctx,
      );
      assert.equal(loaded.isError, false);
      const parsedLoaded = JSON.parse(loaded.content);
      assert.equal(parsedLoaded.resumeStage, "Flow");
      assert.deepEqual(parsedLoaded.stages.raw.artifacts, [
        "/Shared/ecoco/raw/ref1.png",
        "/Shared/ecoco/raw/ref2.png",
      ]);
      assert.equal(parsedLoaded.stages.Flow.status, "failed");

      const promptParts = ws.buildCacheSafePromptParts(lead, [], []);
      assert.match(promptParts.systemPrompt, /run_script/);
      assert.match(promptParts.systemPrompt, /profileId/);
      assert.match(promptParts.systemPrompt, /update_pipeline_checkpoint/);
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });
});
