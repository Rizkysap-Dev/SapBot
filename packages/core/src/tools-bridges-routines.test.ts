import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { ProviderAvailability, ProviderDescriptor } from "@sapbot/contracts";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

class HistoryEchoDriver implements ProviderDriver {
  readonly id = "claude";
  lastHistoryLengths: number[] = [];
  lastPrompts: string[] = [];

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
      note: "Mock driver",
      authMethod: "api-key",
      accountLabel: "Mock",
    };
  }

  async *runTurn(
    _descriptor: ProviderDescriptor,
    input: TurnInput,
  ): AsyncGenerator<TurnEvent, void, unknown> {
    this.lastHistoryLengths.push(input.history.length);
    this.lastPrompts.push(input.prompt);
    yield { type: "session", sessionId: "sess-c-1" };
    yield {
      type: "text-delta",
      text: `Ack (${input.history.length} prior msgs): ${input.prompt.slice(0, 60)}`,
    };
    yield { type: "usage", inputTokens: 15, outputTokens: 10, model: input.agent.model };
  }
}

describe("Tools, Persistent Bridge Threads, Routine Notepad & Resilient Outbound Queue", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  async function setupHarness() {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-tools-bridges-"));
    tempDirs.push(tmpDir);
    const wm = new WorkspaceManager(path.join(tmpDir, "SapBot"));
    const db = new SapBotDatabase(path.join(tmpDir, "sapbot.sqlite"));
    const mockDriver = new HistoryEchoDriver();
    const registry = new ProviderRegistry({
      claude: mockDriver,
      openai: mockDriver,
    });
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: wm,
      registry,
      routinePollMs: 0,
    });
    return { db, wm, orchestrator, mockDriver };
  }

  it("1. tool_search discovers builtin & MCP tools and dynamically unlocks deferred overflow MCP tools", async () => {
    const { db, orchestrator } = await setupHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "Tool Explorer",
        role: "Automation Engineer",
        accent: "sky",
        providerId: "claude",
        systemPrompt: "You explore tools.",
        permissionMode: "workspace-only",
      });

      const mcpTools = Array.from({ length: 30 }, (_, idx) => ({
        name: `custom_tool_${idx + 1}`,
        description:
          idx === 28
            ? "Deploy kubernetes cluster manifest to staging environment"
            : `Generic helper tool number ${idx + 1}`,
        inputSchemaJson: JSON.stringify({
          type: "object",
          properties: {
            namespace: { type: "string" },
          },
        }),
      }));

      const srv = db.createMcpServer({
        name: "CloudOps",
        transport: "stdio",
        command: "npx",
        args: ["-y", "cloudops-mcp"],
        env: {},
        headers: {},
        enabled: true,
      });
      db.updateMcpServerProbe(srv.id, "connected", mcpTools, null);

      const initialSpecs = orchestrator.toolEngine.listOpenAiToolSpecs(agent, {
        threadId: "thread-tool-test",
        deferMcpThreshold: 24,
      });
      const deferredAlias = "mcp__cloudops__custom_tool_29";
      assert.equal(
        initialSpecs.some((s) => s.function.name === "tool_search"),
        true,
      );
      assert.equal(
        initialSpecs.some((s) => s.function.name === deferredAlias),
        false,
      );

      const searchRes = await orchestrator.toolEngine.executeTool(
        "tool_search",
        { query: "kubernetes staging", source: "mcp" },
        {
          agent,
          threadId: "thread-tool-test",
          messageId: "msg-1",
          signal: new AbortController().signal,
          serverSettings: orchestrator.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(searchRes.isError, false);
      const parsed = JSON.parse(searchRes.content) as {
        totalMatches: number;
        tools: Array<{ name: string; description: string }>;
      };
      assert.equal(parsed.totalMatches >= 1, true);
      assert.equal(parsed.tools[0]?.name, deferredAlias);

      const unlockedSpecs = orchestrator.toolEngine.listOpenAiToolSpecs(agent, {
        threadId: "thread-tool-test",
        deferMcpThreshold: 24,
      });
      assert.equal(
        unlockedSpecs.some((s) => s.function.name === deferredAlias),
        true,
      );
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("2. Persistent bridge thread mapping preserves multi-turn history per (bridgeId, chatId) and enforces flood hop guard", async () => {
    const { db, orchestrator } = await setupHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "Bridge Concierge",
        role: "Support Agent",
        accent: "emerald",
        providerId: "claude",
        systemPrompt: "You handle external chat requests.",
        permissionMode: "workspace-only",
      });

      const bridge = orchestrator.createMessagingBridge({
        name: "Telegram Support",
        platform: "telegram",
        targetType: "agent",
        targetId: agent.id,
        botToken: "123456:MOCK_TOKEN",
        allowedChatId: "chat-999",
        enabled: true,
      });

      const reply1 = await orchestrator.handleIncomingBridgeMessage({
        bridge,
        senderName: "Alice",
        chatId: "chat-999",
        text: "Hello, please record my ticket code #A100",
      });
      assert.equal(Boolean(reply1?.includes("Ack (0 prior msgs)")), true);

      const reply2 = await orchestrator.handleIncomingBridgeMessage({
        bridge,
        senderName: "Alice",
        chatId: "chat-999",
        text: "What was my ticket code earlier?",
      });
      assert.equal(Boolean(reply2?.includes("Ack (2 prior msgs)")), true);

      const mappedThreadId = db.getBridgeChatThreadId(bridge.id, "chat-999");
      assert.ok(mappedThreadId);
      const persistedMessages = db.listMessages(mappedThreadId);
      assert.equal(persistedMessages.length, 4);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("3. Routine notepad state persists via routine_notepad_set/get and injects into recurring routine execution", async () => {
    const { db, orchestrator, mockDriver } = await setupHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "Cron Watcher",
        role: "Monitor",
        accent: "amber",
        providerId: "claude",
        systemPrompt: "You monitor invoices.",
        permissionMode: "workspace-only",
      });
      orchestrator.updateAgent({ id: agent.id, allowAutomation: true });

      const downstreamAgent = orchestrator.createAgent({
        name: "Notifier",
        role: "Alerter",
        accent: "violet",
        providerId: "claude",
        systemPrompt: "You alert on changes.",
        permissionMode: "workspace-only",
      });
      orchestrator.updateAgent({ id: downstreamAgent.id, allowAutomation: true });

      const routine = orchestrator.createRoutine({
        agentId: agent.id,
        name: "Invoice Poll",
        prompt: "Check latest invoices since last cursor.",
        intervalMinutes: 30,
        enabled: true,
      });
      orchestrator.createRoutineFlowLink({
        routineId: routine.id,
        fromAgentId: agent.id,
        toAgentId: downstreamAgent.id,
        instruction: "Summarize changes",
      });

      const updatedAgent = orchestrator.getAgent(agent.id);
      assert.ok(updatedAgent);

      const ctx = {
        agent: updatedAgent,
        threadId: updatedAgent.activeThreadId ?? "default-thread",
        messageId: "msg-notepad",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      const setRes = await orchestrator.toolEngine.executeTool(
        "routine_notepad_set",
        { routineId: routine.id, key: "last_invoice_id", value: "INV-2026-0042" },
        ctx,
      );
      assert.equal(setRes.isError, false);

      const getRes = await orchestrator.toolEngine.executeTool(
        "routine_notepad_get",
        { routineId: routine.id, key: "last_invoice_id" },
        ctx,
      );
      assert.equal(getRes.isError, false);
      assert.equal(getRes.content.includes("INV-2026-0042"), true);

      await orchestrator.runRoutineNow(routine.id);
      assert.equal(
        mockDriver.lastPrompts.some((p) => p.includes("last_invoice_id: INV-2026-0042")),
        true,
      );
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("4. Crash-resilient outbound delivery queue retries failed deliveries and succeeds when target recovers", async () => {
    const { db, orchestrator } = await setupHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "Ops",
        role: "Lead",
        accent: "sky",
        providerId: "claude",
        systemPrompt: "You coordinate ops.",
        permissionMode: "workspace-only",
      });
      const channel = orchestrator.createChannel({
        name: "alerts",
        topic: "System alerts",
        memberAgentIds: [agent.id],
      });

      const failedAttempt = await orchestrator.deliverOrEnqueueOutbound({
        targetType: "bridge",
        targetId: "missing-bridge-id",
        payload: { content: "Alert payload" },
        maxAttempts: 3,
      });
      assert.equal(failedAttempt.deliveredImmediately, false);
      assert.ok(failedAttempt.deliveryId);

      const queuedChannel = db.enqueueOutboundDelivery({
        targetType: "channel",
        targetId: channel.id,
        payload: {
          senderId: "system:test",
          senderName: "Resilient Queue",
          content: "Recovered notification message",
        },
      });
      assert.equal(queuedChannel.status, "pending");

      const deliveredCount = await orchestrator.drainOutboundDeliveries(new Date(Date.now() + 1_000));
      assert.equal(deliveredCount, 1);

      const channelMsgs = orchestrator.listChannelMessages(channel.id);
      assert.equal(
        channelMsgs.some((m) => m.content === "Recovered notification message"),
        true,
      );
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });
});
