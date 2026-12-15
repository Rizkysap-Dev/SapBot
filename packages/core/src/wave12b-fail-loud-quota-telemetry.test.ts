import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { WsServerEvent } from "@sapbot/contracts";
import { SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { ProviderRegistry } from "./providers/registry.js";
import { classifyPotentialSideEffect, parseQuotaResetSeconds } from "./runtime/turn-runner.js";

const tempDirs: string[] = [];

function createEnv() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave12b-"));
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

describe("Wave 12B — Fail-Loud Channels, Dynamic Quota Cooldowns & Phase Telemetry", () => {
  it("parses real quota reset durations and ISO timestamps instead of static 120s", () => {
    const now = Date.parse("2026-12-15T10:00:00.000Z");

    assert.equal(parseQuotaResetSeconds("Individual quota reached. Resets in 131h", 120, now), 131 * 3600);
    assert.equal(
      parseQuotaResetSeconds("Kuota habis (reset ~ 4 jam 30 menit)", 120, now),
      4 * 3600 + 30 * 60,
    );
    assert.equal(parseQuotaResetSeconds("HTTP 429 Retry-After: 300", 120, now), 300);
    assert.equal(
      parseQuotaResetSeconds("Quota exceeded, resets at 2026-12-16T10:00:00.000Z", 120, now),
      86_400,
    );
    assert.equal(parseQuotaResetSeconds("Try again in 5s", 120, now), 30);
    assert.equal(parseQuotaResetSeconds("Generic rate limit without duration", 120, now), 120);
  });

  it("classifies read-only inspection calls vs mutating tools accurately for failover", () => {
    assert.equal(classifyPotentialSideEffect("read_file", { path: "notes.md" }), false);
    assert.equal(classifyPotentialSideEffect("browser_action", { action: "snapshot" }), false);
    assert.equal(
      classifyPotentialSideEffect("browser_action", JSON.stringify({ action: "screenshot" })),
      false,
    );
    assert.equal(classifyPotentialSideEffect("mcp__notion__read_page", { id: "123" }), false);

    assert.equal(classifyPotentialSideEffect("write_file", { path: "out.md", content: "hi" }), true);
    assert.equal(classifyPotentialSideEffect("browser_action", { action: "click", selector: "#btn" }), true);
    assert.equal(classifyPotentialSideEffect("run_command", { command: "ffmpeg -version" }), true);
  });

  it("fails loud in channels on empty replies or unexpected upstream aborts and updates agent error state", async () => {
    const { db, orchestrator } = createEnv();
    try {
      const lead = orchestrator.createAgent({
        name: "Content Creator",
        role: "Video",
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

      const events: WsServerEvent[] = [];
      const unsub = orchestrator.subscribe((ev) => events.push(ev));

      // Case 1: Empty response after tool activity must NOT emit "completed" silently
      orchestrator.runQuickPrompt = (async (_agentId, _prompt, _h, overrides) => {
        overrides?.onStatusChange?.({ stage: "tool", toolName: "browser_action" });
        return "   ";
      }) as typeof orchestrator.runQuickPrompt;

      await orchestrator.sendChannelMessageAndCollectReplies(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "Generate clips",
          attachmentPaths: [],
        },
        { ownerAuthenticated: true },
      );

      assert.equal(db.getAgent(lead.id)?.status, "error");
      const emptyFailEvt = events.find(
        (ev): ev is Extract<WsServerEvent, { type: "channel.agent.status" }> =>
          ev.type === "channel.agent.status" && ev.channelId === channel.id && ev.stage === "failed",
      );
      assert.ok(emptyFailEvt);
      assert.equal(emptyFailEvt.lastStage, "tool");
      assert.equal(emptyFailEvt.toolName, "browser_action");
      assert.match(emptyFailEvt.error ?? "", /tanpa menghasilkan respons/i);

      const sysMsgs1 = db.listChannelMessages(channel.id).filter((m) => m.senderType === "system");
      assert.equal(sysMsgs1.length, 1);
      assert.match(sysMsgs1[0]?.content ?? "", /browser_action/);

      // Case 2: Provider/ACP error text containing "aborted" when user did NOT cancel must still fail loud
      events.length = 0;
      orchestrator.runQuickPrompt = (async (_agentId, _prompt, _h, overrides) => {
        overrides?.onStatusChange?.({ stage: "thinking" });
        throw new Error("Upstream connection aborted unexpectedly during ACP prompt");
      }) as typeof orchestrator.runQuickPrompt;

      await orchestrator.sendChannelMessageAndCollectReplies(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "Retry generate",
          attachmentPaths: [],
        },
        { ownerAuthenticated: true },
      );

      const upstreamFailEvt = events.find(
        (ev): ev is Extract<WsServerEvent, { type: "channel.agent.status" }> =>
          ev.type === "channel.agent.status" && ev.channelId === channel.id && ev.stage === "failed",
      );
      assert.ok(upstreamFailEvt);
      assert.equal(upstreamFailEvt.lastStage, "thinking");
      assert.equal(db.getChannel(channel.id)?.id, channel.id);

      const sysMsgs2 = db.listChannelMessages(channel.id).filter((m) => m.senderType === "system");
      assert.equal(sysMsgs2.length, 2);
      assert.match(sysMsgs2[1]?.content ?? "", /Content Creator error:/);

      // Case 3: Next clean reply restores agent status from "error" back to "idle"
      orchestrator.runQuickPrompt = (async () =>
        "Video selesai dirender.") as typeof orchestrator.runQuickPrompt;
      await orchestrator.sendChannelMessageAndCollectReplies(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "Final check",
          attachmentPaths: [],
        },
        { ownerAuthenticated: true },
      );
      assert.equal(db.getAgent(lead.id)?.status, "idle");
      unsub();
    } finally {
      await orchestrator.dispose();
      db.close();
    }
  });

  it("skips exhausted primary pool accounts via allAccountsLimited, sets real reset cooldowns on 429, and records phase telemetry", async () => {
    const { db, orchestrator } = createEnv();
    let openAiCalls = 0;
    const mockServer = http.createServer(async (req, res) => {
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as { model?: string; messages?: Array<{ role: string }> };
        openAiCalls += 1;

        if (body.model === "primary-limited") {
          const hasToolResult = (body.messages ?? []).some((m) => m.role === "tool");
          if (hasToolResult) {
            res.writeHead(429, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                error: { message: "Individual quota reached. Resets in 131h" },
              }),
            );
            return;
          }
          // Call a read-only tool first (snapshot) -> must NOT block failover to backup model!
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.write(
            `data: ${JSON.stringify({
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_snap",
                        type: "function",
                        function: {
                          name: "browser_action",
                          arguments: JSON.stringify({ action: "snapshot" }),
                        },
                      },
                    ],
                  },
                },
              ],
            })}\n\n`,
          );
          res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n');
          res.end("data: [DONE]\n\n");
          return;
        }

        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write('data: {"choices":[{"index":0,"delta":{"content":"Backup model succeeded"}}]}\n\n');
        res.write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n');
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
    const port = (mockServer.address() as { port: number }).port;

    try {
      orchestrator.setBrowserActionHandler(async () => {
        await new Promise((r) => setTimeout(r, 15));
        return { ok: true, title: "Flow" };
      });
      const primaryAcct = db.createProviderAccount({
        providerId: "openai",
        label: "Primary Exhausted",
        authType: "api-key",
        apiKey: "sk-primary-test",
        baseUrl: `http://127.0.0.1:${port}/v1`,
        defaultModel: "primary-limited",
        priority: 0,
        activate: true,
      });
      db.updateServerSettings({
        customProviders: [
          {
            id: "custom:backup-openai",
            name: "Backup OpenAI",
            baseUrl: `http://127.0.0.1:${port}/v1`,
            apiKeyHasValue: true,
            defaultModel: "backup-model",
            models: ["backup-model"],
          },
        ],
      });
      orchestrator.saveCredential({
        providerId: "custom:backup-openai",
        apiKey: "sk-backup-2",
        baseUrl: `http://127.0.0.1:${port}/v1`,
        defaultModel: "backup-model",
      });

      const created = orchestrator.createAgent({
        name: "FailoverTester",
        role: "Ops",
        accent: "cyan",
        providerId: "openai",
        model: "primary-limited",
        systemPrompt: "",
        permissionMode: "full-access",
      });
      const agent = orchestrator.updateAgent({
        id: created.id,
        backupModels: [{ providerId: "custom:backup-openai", model: "backup-model" }],
      });

      const queuedAtMs = Date.now() - 40;
      const reply1 = await orchestrator.runQuickPrompt(agent.id, "Check snapshot and reply", [], {
        queuedAtMs,
      });
      assert.equal(reply1, "Backup model succeeded");
      // Primary ran 2 calls (initial + 429 after read-only snapshot) then failed over to backup (1 call)
      assert.equal(openAiCalls, 3);

      // Primary account cooldown must reflect ~131h, NOT static 120s
      const updatedPrimary = db.listProviderAccounts("openai").find((a) => a.id === primaryAcct.id);
      assert.ok(updatedPrimary?.cooldownUntil);
      const cooldownHours = (Date.parse(updatedPrimary.cooldownUntil) - Date.now()) / 3_600_000;
      assert.ok(
        cooldownHours > 125 && cooldownHours <= 131.5,
        `Expected ~131h cooldown, got ${cooldownHours}h`,
      );

      // Next quick prompt skips primary completely via allAccountsLimited -> only 1 call straight to backup!
      const callsBefore = openAiCalls;
      const reply2 = await orchestrator.runQuickPrompt(agent.id, "Second turn", []);
      assert.equal(reply2, "Backup model succeeded");
      assert.equal(openAiCalls - callsBefore, 1);

      // Verify phase telemetry (queueMs, llmMs, toolMs) persisted on usage records
      const usageSummary = db.getUsageSummary(1);
      const rec = usageSummary.recentRecords.find((r) => r.agentId === agent.id);
      assert.ok(rec);
      assert.equal(typeof rec.queueMs, "number");
      assert.equal(typeof rec.llmMs, "number");
      assert.equal(typeof rec.toolMs, "number");
      assert.equal((rec.llmMs ?? 0) + (rec.toolMs ?? 0), rec.durationMs);
    } finally {
      mockServer.close();
      await orchestrator.dispose();
      db.close();
    }
  });
});
