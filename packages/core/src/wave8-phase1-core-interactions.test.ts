import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  InteractionRequestSchema,
  type ProviderAvailability,
  type ProviderDescriptor,
  type WsServerEvent,
} from "@sapbot/contracts";
import { ProviderRegistry, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 8 Phase 1 — Core Interactions, Tool Exposure & Blocked Alerts", () => {
  it("propagates optional channelId through InteractionRequestSchema and InteractionManager", async () => {
    const events: WsServerEvent[] = [];
    const root = makeTempDir("sapbot-w8p1-channel-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry({}),
      routinePollMs: 0,
    });
    const unsub = orchestrator.subscribe((ev) => events.push(ev));

    try {
      const pending = orchestrator.interactions.requestServiceConnection({
        agentId: "agent-smm",
        threadId: "ephemeral-chan-turn",
        channelId: "channel-growth",
        messageId: "msg-1",
        serviceKind: "google_workspace",
        title: "Connect Google Workspace",
      });

      const listed = orchestrator.listInteractions("agent-smm");
      assert.equal(listed.length, 1);
      const firstReq = listed[0];
      assert.ok(firstReq);
      assert.equal(firstReq.channelId, "channel-growth");

      const parsed = InteractionRequestSchema.parse(firstReq);
      assert.equal(parsed.channelId, "channel-growth");

      const requestedEvt = events.find((e) => e.type === "interaction.requested");
      assert.ok(requestedEvt && requestedEvt.type === "interaction.requested");
      assert.equal(requestedEvt.interaction.channelId, "channel-growth");

      orchestrator.resolveInteraction({ interactionId: firstReq.id, approved: true });
      const res = await pending;
      assert.equal(res.connected, true);
    } finally {
      unsub();
      orchestrator.dispose();
    }
  });

  it("exposes prompt-recommended coordination tools eagerly even with deferBuiltins", () => {
    const root = makeTempDir("sapbot-w8p1-core-tools-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry({}),
      routinePollMs: 0,
    });

    try {
      const coordinator = orchestrator.createAgent({
        name: "Coordinator",
        role: "Manager",
        accent: "cyan",
        model: "claude-sonnet-4-5",
        systemPrompt: "Coordinate.",
        permissionMode: "workspace-only",
        workspacePath: path.join(root, "workspaces", "coord"),
      });

      const specs = orchestrator.toolEngine.listOpenAiToolSpecs(coordinator, {
        threadId: coordinator.activeThreadId ?? "t-1",
        deferBuiltins: true,
      });
      const names = new Set(specs.map((s) => s.function.name));

      for (const expected of [
        "mcp_manage_connections",
        "request_api_key",
        "delegate_to_agent",
        "read_agent_recent_activity",
        "create_routine",
        "propose_agent_governance",
      ]) {
        assert.equal(names.has(expected), true, `Expected "${expected}" in CORE_BUILTIN_TOOL_NAMES`);
      }
    } finally {
      orchestrator.dispose();
    }
  });

  it("emits permission.blocked across Mandate Gate and non-interactive interactive/channel/MCP gates", async () => {
    const root = makeTempDir("sapbot-w8p1-blocked-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry({}),
      routinePollMs: 0,
    });
    const events: WsServerEvent[] = [];
    const unsub = orchestrator.subscribe((ev) => events.push(ev));

    try {
      const specialist = orchestrator.createAgent({
        name: "Channel Worker",
        role: "Specialist",
        accent: "amber",
        model: "claude-sonnet-4-5",
        systemPrompt: "Assist team.",
        permissionMode: "workspace-only",
        mandatePolicy: "Never write files without Owner approval.",
        systemPromptLocked: true,
        workspacePath: path.join(root, "workspaces", "worker"),
      });
      const peer = orchestrator.createAgent({
        name: "Peer Bot",
        role: "Peer",
        accent: "emerald",
        model: "claude-sonnet-4-5",
        systemPrompt: "Peer.",
        permissionMode: "workspace-only",
        workspacePath: path.join(root, "workspaces", "peer"),
      });

      const bgCtx = {
        agent: specialist,
        threadId: "ephemeral-chan-99",
        channelId: "chan-alpha",
        messageId: "m-bg",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        nonInteractive: true,
        triggerOrigin: "bridge" as const,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      const askRes = await orchestrator.toolEngine.executeTool(
        "ask_user",
        { title: "Need topic", questions: [{ id: "q1", question: "Which topic?" }] },
        bgCtx,
      );
      assert.equal(askRes.isError, true);

      const channelRes = await orchestrator.toolEngine.executeTool(
        "create_channel",
        { name: "Blocked Team", memberAgentIds: [peer.id] },
        bgCtx,
      );
      assert.equal(channelRes.isError, true);

      const profileRes = await orchestrator.toolEngine.executeTool(
        "update_profile",
        { name: "Renamed Worker" },
        bgCtx,
      );
      assert.equal(profileRes.isError, true);

      const blockedEvents = events.filter(
        (e): e is Extract<WsServerEvent, { type: "permission.blocked" }> => e.type === "permission.blocked",
      );
      assert.ok(blockedEvents.some((e) => e.toolName === "ask_user" && e.channelId === "chan-alpha"));
      assert.ok(blockedEvents.some((e) => e.toolName === "create_channel" && e.channelId === "chan-alpha"));
      assert.ok(blockedEvents.some((e) => e.toolName === "update_profile" && e.channelId === "chan-alpha"));
    } finally {
      unsub();
      orchestrator.dispose();
    }
  });

  it("passes targetThread.id (non-ephemeral) when delegateToAgent runs synchronously", async () => {
    const root = makeTempDir("sapbot-w8p1-delegate-thread-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(root, "workspaces"));
    db.saveProviderCredential({ providerId: "openai", apiKey: "sk-test-w8-1234" });

    let workerId = "";
    let seenInteractionThreadId: string | null = null;
    const mockDriver: ProviderDriver = {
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
          note: "Mock",
          authMethod: "api-key",
          accountLabel: "Mock",
        };
      },
      async *runTurn(
        _descriptor: ProviderDescriptor,
        input: TurnInput,
      ): AsyncGenerator<TurnEvent, void, unknown> {
        const pendingPromise = input.executeTool?.("request_api_key", {
          keyName: "Social API Token",
          description: "Needed during delegated task",
        });
        await new Promise((r) => setTimeout(r, 25));
        const pending = orchestrator.listInteractions(workerId);
        if (pending[0]) {
          seenInteractionThreadId = pending[0].threadId;
          orchestrator.resolveInteraction({
            interactionId: pending[0].id,
            approved: true,
            secretValue: "tok_secret_123",
          });
        }
        await pendingPromise;
        yield { type: "text-delta", text: "Delegated reply ok" };
        yield { type: "usage", inputTokens: 5, outputTokens: 5, model: input.agent.model };
      },
    };

    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager,
      registry: new ProviderRegistry({ openai: mockDriver }),
      routinePollMs: 0,
    });

    try {
      const lead = orchestrator.createAgent({
        name: "Lead",
        role: "Coordinator",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Lead.",
        permissionMode: "workspace-only",
        workspacePath: path.join(root, "workspaces", "lead"),
      });
      const worker = orchestrator.createAgent({
        name: "Social Media Manager",
        role: "Social",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Social.",
        permissionMode: "workspace-only",
        workspacePath: path.join(root, "workspaces", "social"),
      });
      workerId = worker.id;

      const res = await orchestrator.delegateToAgent({
        fromAgentId: lead.id,
        fromAgentName: lead.name,
        targetAgent: worker.id,
        taskPrompt: "Check connected Workspace.",
        waitForCompletion: true,
      });

      assert.equal(res.ok, true);
      assert.equal(seenInteractionThreadId, worker.activeThreadId);
      assert.ok(res.threadId && !res.threadId.startsWith("ephemeral-"));
    } finally {
      orchestrator.dispose();
    }
  });
});
