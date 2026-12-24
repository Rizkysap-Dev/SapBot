import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { InteractionRequest } from "@sapbot/contracts";
import {
  MessagingBridgeManager,
  pruneStaleBridgeMediaTempFiles,
} from "./bridges/messaging-bridge-manager.js";
import {
  describeWhatsAppMediaAttachment,
  extractWhatsAppMessageText,
} from "./bridges/whatsapp-baileys-session.js";
import { BridgeIngressService } from "./runtime/bridge-ingress-service.js";
import { estimateModelCostUsd, hasKnownModelPricing } from "./storage/account-pool-store.js";
import { SapBotDatabase } from "./storage/database.js";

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

describe("Wave 20A — Bridge Security Isolation, Media/Button Parity & v5/v6 Prompt-Cache Pricing", () => {
  it("enforces triggerOrigin=bridge, blocks cross-chat approval hijacking, and gates /agent on unscoped bridges", async () => {
    const dir = makeTempDir("sapbot-wave20a-bridge-sec-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent: agentA } = db.createAgent({
        name: "Public Support",
        role: "Support",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-6-luna",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws-a"),
        permissionMode: "workspace-only",
      });
      const { agent: agentAdmin } = db.createAgent({
        name: "Root Admin",
        role: "Admin",
        accent: "amber",
        providerId: "anthropic",
        model: "claude-sonnet-5-5",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws-admin"),
        permissionMode: "turbo",
      });

      // Open/unscoped group bridge (no allowedChatId, no allowedSenders)
      const openBridge = db.createMessagingBridge({
        platform: "discord",
        name: "Community Discord",
        targetType: "agent",
        targetId: agentA.id,
        botToken: "discord-token-test",
        allowedSenders: [],
        enabled: true,
      });

      // Owner-pinned DM bridge
      const ownerBridge = db.createMessagingBridge({
        platform: "whatsapp",
        name: "Owner WA",
        targetType: "agent",
        targetId: agentA.id,
        allowedChatId: "628111222333@s.whatsapp.net",
        allowedSenders: [],
        enabled: true,
      });

      const desktopPending: InteractionRequest = {
        id: "int-desktop-999",
        kind: "permission",
        agentId: agentAdmin.id,
        threadId: "desktop-owner-thread-1",
        messageId: "msg-1",
        status: "pending",
        toolName: "run_command",
        actionSummary: "rm -rf build",
        details: "",
        allowAlways: false,
        createdAt: new Date().toISOString(),
      };
      let pendingList: InteractionRequest[] = [desktopPending];
      const resolvedIds: string[] = [];
      const capturedTriggers: Array<{ agentId: string; triggerOrigin?: string; threadId?: string }> = [];

      const ingress = new BridgeIngressService({
        db,
        bridgeManager: {
          sendInteractivePrompt: async () => ({ ok: true, error: null }),
        } as never,
        emit: () => {},
        isDisposed: () => false,
        listPendingInteractions: () => pendingList,
        resolveInteraction: (input) => {
          resolvedIds.push(input.interactionId);
          pendingList = pendingList.filter((p) => p.id !== input.interactionId);
          return true;
        },
        runQuickPrompt: async (agentId, _prompt, _history, overrides) => {
          capturedTriggers.push({
            agentId,
            triggerOrigin: overrides?.triggerOrigin,
            threadId: overrides?.threadId,
          });
          return "ok";
        },
        runWorkflow: async () => {
          throw new Error("unused");
        },
        sendChannelMessage: async () => {
          throw new Error("unused");
        },
        sendChannelMessageAndCollectReplies: async () => [],
      });

      // 1. Open bridge cannot hijack Desktop Owner interaction via "1", /approve, or callbackData
      const groupOne = await ingress.handleIncomingBridgeMessage({
        bridge: openBridge,
        senderName: "Stranger",
        chatId: "group-chat-42",
        text: "1",
      });
      assert.equal(groupOne, "ok");
      assert.equal(resolvedIds.length, 0);
      assert.equal(capturedTriggers[0]?.triggerOrigin, "bridge");

      const groupSlash = await ingress.handleIncomingBridgeMessage({
        bridge: openBridge,
        senderName: "Stranger",
        chatId: "group-chat-42",
        text: "/approve",
      });
      assert.ok(groupSlash?.includes("Tidak ada permintaan persetujuan"));
      assert.equal(resolvedIds.length, 0);

      const groupCb = await ingress.handleIncomingBridgeMessage({
        bridge: openBridge,
        senderName: "Stranger",
        chatId: "group-chat-42",
        text: "sapbot:approve:int-desktop-999",
        callbackData: "sapbot:approve:int-desktop-999",
      });
      assert.ok(groupCb?.includes("tidak berasal dari percakapan ini"));
      assert.equal(resolvedIds.length, 0);

      // 2. Open bridge cannot pivot to another agent via /agent
      const pivotAttempt = await ingress.handleIncomingBridgeMessage({
        bridge: openBridge,
        senderName: "Stranger",
        chatId: "group-chat-42",
        text: "/agent Root Admin",
      });
      assert.ok(pivotAttempt?.includes("dinonaktifkan"));

      // 3. Even on pinned Owner WA DM, typing bare "1" does NOT resolve an unrelated Desktop approval
      const ownerBareOne = await ingress.handleIncomingBridgeMessage({
        bridge: ownerBridge,
        senderName: "Owner",
        chatId: "628111222333@s.whatsapp.net",
        text: "1",
      });
      assert.equal(ownerBareOne, "ok");
      assert.equal(resolvedIds.length, 0);
      assert.equal(capturedTriggers[1]?.triggerOrigin, "bridge");

      // 4. When an interaction IS bound to the Owner WA thread and forwarded, bare "1" resolves ONLY that one
      const waThreadId = capturedTriggers[1]?.threadId;
      assert.ok(waThreadId);
      const waPending: InteractionRequest = {
        ...desktopPending,
        id: "int-wa-bound-1",
        threadId: waThreadId,
      };
      pendingList.push(waPending);
      const forwarded = await ingress.forwardInteractionToOriginBridge(waPending);
      assert.equal(forwarded, true);

      const ownerNumericApprove = await ingress.handleIncomingBridgeMessage({
        bridge: ownerBridge,
        senderName: "Owner",
        chatId: "628111222333@s.whatsapp.net",
        text: "1",
      });
      assert.ok(ownerNumericApprove?.includes("Disetujui"));
      assert.deepEqual(resolvedIds, ["int-wa-bound-1"]);
      // Desktop interaction remains untouched!
      assert.equal(pendingList.length, 1);
      assert.equal(pendingList[0]?.id, "int-desktop-999");
    } finally {
      db.close();
    }
  });

  it("extracts WhatsApp voice/image/document metadata, prunes stale bridge media, and routes Telegram webhook callback_query", async () => {
    // 1. WhatsApp inbound media extraction
    assert.equal(
      extractWhatsAppMessageText({ audioMessage: { mimetype: "audio/ogg; codecs=opus", ptt: true } }),
      "[WhatsApp Voice Note]",
    );
    assert.equal(
      extractWhatsAppMessageText({ imageMessage: { mimetype: "image/jpeg" } }),
      "[WhatsApp Image]",
    );
    const voiceMeta = describeWhatsAppMediaAttachment({
      audioMessage: { mimetype: "audio/ogg; codecs=opus", ptt: true },
    });
    assert.deepEqual(voiceMeta, {
      fileName: "whatsapp-voice.ogg",
      mimeType: "audio/ogg",
      isVoiceNote: true,
    });
    const docMeta = describeWhatsAppMediaAttachment({
      documentMessage: { fileName: "invoice.pdf", mimetype: "application/pdf" },
    });
    assert.deepEqual(docMeta, {
      fileName: "invoice.pdf",
      mimeType: "application/pdf",
      isVoiceNote: false,
    });

    // 2. Temp bridge media pruning removes expired files while preserving fresh ones
    const mediaDir = makeTempDir("sapbot-wave20a-media-prune-");
    const oldFile = path.join(mediaDir, "old.ogg");
    const freshFile = path.join(mediaDir, "fresh.ogg");
    writeFileSync(oldFile, "old");
    writeFileSync(freshFile, "fresh");
    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
    utimesSync(oldFile, twoDaysAgo, twoDaysAgo);
    const removed = await pruneStaleBridgeMediaTempFiles(24 * 60 * 60 * 1000, mediaDir);
    assert.equal(removed, 1);
    assert.equal(existsSync(oldFile), false);
    assert.equal(existsSync(freshFile), true);

    // 3. Telegram webhook callback_query routes callbackData to onIncomingMessage
    const received: Array<{ chatId: string; text: string; callbackData?: string }> = [];
    const bridge = {
      id: "tg-wh-1",
      platform: "telegram" as const,
      name: "TG Webhook",
      targetType: "agent" as const,
      targetId: "agent-1",
      botTokenHasValue: true,
      webhookUrl: null,
      allowedChatId: "777888",
      inboundMode: "webhook" as const,
      qrDataUrl: null,
      connectedIdentity: null,
      allowedSenders: [],
      mediaEnabled: true,
      allowWorkflowTriggers: false,
      allowedWorkflowIds: [],
      enabled: true,
      status: "active" as const,
      lastError: null,
      lastActivityAt: null,
      createdAt: new Date().toISOString(),
    };
    const mgr = new MessagingBridgeManager(
      () => [{ bridge, botToken: "123456:SECRET_TEST_TOKEN" }],
      async (incoming) => {
        received.push({
          chatId: incoming.chatId,
          text: incoming.text,
          callbackData: incoming.callbackData,
        });
        return null;
      },
      () => {},
      makeTempDir("sapbot-wave20a-bridge-auth-"),
    );

    const webhookPayload = JSON.stringify({
      update_id: 1001,
      callback_query: {
        id: "cbq-1",
        data: "sapbot:approve:int-tg-123",
        from: { id: 42, username: "owner_tg", first_name: "Owner" },
        message: { chat: { id: 777888 } },
      },
    });
    const res = await mgr.handleInboundWebhook(bridge.id, {
      method: "POST",
      query: new URLSearchParams(),
      headers: {
        "x-telegram-bot-api-secret-token": "123456:SECRET_TEST_TOKEN",
      },
      rawBody: webhookPayload,
    });
    assert.equal(res.status, 200);
    // Allow queued microtask to flush
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(received.length, 1);
    assert.equal(received[0]?.chatId, "777888");
    assert.equal(received[0]?.callbackData, "sapbot:approve:int-tg-123");
  });

  it("prices all v5/v6 default models accurately and applies 0.1x cache-read / 1.25x cache-creation multipliers", () => {
    // All v5/v6 models from providers catalog now have known non-zero pricing
    for (const [provider, model] of [
      ["anthropic", "claude-sonnet-5-5"],
      ["anthropic", "claude-opus-5-5"],
      ["anthropic", "claude-haiku-5-5"],
      ["claude", "claude-fable-5-2"],
      ["openai", "gpt-6-luna"],
      ["codex", "gpt-6.1-sol"],
      ["openai", "gpt-5.6-mini"],
      ["grok", "grok-4.7"],
      ["xai", "grok-4.6"],
      ["antigravity", "gemini-4-neon-xhigh"],
      ["antigravity", "claude-sonnet-5-5-high"],
    ] as const) {
      assert.equal(hasKnownModelPricing(provider, model), true, `Expected pricing for ${provider}:${model}`);
      const cost = estimateModelCostUsd(provider, model, 1_000_000, 1_000_000, "api-key");
      assert.ok(cost > 0, `Expected non-zero cost for ${provider}:${model}`);
    }

    // Prompt-cache cost breakdown: 1M input tokens where 900k are cache reads (0.1x) and 100k are regular (1.0x)
    // On claude-sonnet-5-5 ($3/M input, $15/M output):
    // Without cache breakdown: $3.00 input
    // With cache breakdown: (100k * 1.0 + 900k * 0.1) * $3 / 1M = 190k * $3 / 1M = $0.57
    const uncached = estimateModelCostUsd("anthropic", "claude-sonnet-5-5", 1_000_000, 0, "api-key");
    const cached = estimateModelCostUsd("anthropic", "claude-sonnet-5-5", 1_000_000, 0, "api-key", {
      cacheReadTokens: 900_000,
      cacheCreationTokens: 0,
    });
    assert.equal(Number(uncached.toFixed(4)), 3);
    assert.equal(Number(cached.toFixed(4)), 0.57);

    // Cache creation multiplier (1.25x): 1M cache creation tokens -> $3.75
    const created = estimateModelCostUsd("anthropic", "claude-sonnet-5-5", 1_000_000, 0, "api-key", {
      cacheCreationTokens: 1_000_000,
    });
    assert.equal(Number(created.toFixed(4)), 3.75);

    // Verify DB recordUsageEvent persists cache-adjusted cost
    const dir = makeTempDir("sapbot-wave20a-usage-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Budget Bot",
        role: "Ops",
        accent: "cyan",
        providerId: "anthropic",
        model: "claude-sonnet-5-5",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws"),
        permissionMode: "workspace-only",
      });
      const rec = db.recordUsageEvent({
        agentId: agent.id,
        agentName: agent.name,
        threadId: defaultThread.id,
        providerId: "anthropic",
        model: "claude-sonnet-5-5",
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 900_000,
        durationMs: 1200,
      });
      assert.equal(Number(rec.estimatedCostUsd.toFixed(4)), 0.57);
    } finally {
      db.close();
    }
  });
});
