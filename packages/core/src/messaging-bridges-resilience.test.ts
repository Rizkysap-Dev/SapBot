import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { MessagingBridge } from "@sapbot/contracts";
import { MessagingBridgeManager } from "./bridges/messaging-bridge-manager.js";
import { classifyWhatsAppDisconnect } from "./bridges/whatsapp-baileys-session.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-bridge-resilience-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeBridge(overrides: Partial<MessagingBridge> = {}): MessagingBridge {
  return {
    id: "bridge-1",
    platform: "telegram",
    name: "Test Bridge",
    targetType: "agent",
    targetId: "agent-1",
    botTokenHasValue: true,
    webhookUrl: null,
    allowedChatId: null,
    inboundMode: "polling",
    qrDataUrl: null,
    connectedIdentity: null,
    allowedSenders: [],
    allowWorkflowTriggers: false,
    allowedWorkflowIds: [],
    mediaEnabled: true,
    enabled: true,
    status: "idle",
    lastError: null,
    lastActivityAt: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("Messaging bridge resilience", () => {
  it("classifies WhatsApp disconnect reasons for reauth, conflict, and restart", () => {
    assert.equal(classifyWhatsAppDisconnect(401), "reauth");
    assert.equal(classifyWhatsAppDisconnect(500), "reauth");
    assert.equal(classifyWhatsAppDisconnect(411), "reauth");
    assert.equal(classifyWhatsAppDisconnect(403), "reauth");
    assert.equal(classifyWhatsAppDisconnect(440), "conflict");
    assert.equal(classifyWhatsAppDisconnect(515), "restart");
    assert.equal(classifyWhatsAppDisconnect(undefined), "reconnect");
  });

  it("stops retrying Telegram after HTTP 401 and extracts the primary bot token", async () => {
    const dir = makeTempDir();
    const bridge = makeBridge();
    const requestedUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      requestedUrls.push(String(url));
      if (String(url).includes("/deleteWebhook")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("unauthorized", { status: 401 });
    }) as typeof fetch;
    const manager = new MessagingBridgeManager(
      () => [{ bridge, botToken: "123456:ABCDEF|backup-token" }],
      async () => "ok",
      () => {},
      dir,
    );
    try {
      await (manager as unknown as { pollTelegramBridges: () => Promise<void> }).pollTelegramBridges();
      await (manager as unknown as { pollTelegramBridges: () => Promise<void> }).pollTelegramBridges();
      assert.ok(requestedUrls.some((url) => url.includes("/bot123456:ABCDEF/")));
      assert.equal(requestedUrls.filter((url) => url.includes("/getUpdates")).length, 1);
    } finally {
      manager.stop();
      globalThis.fetch = origFetch;
    }
  });

  it("enqueues a Telegram handler failure instead of silently advancing the persisted offset", async () => {
    const dir = makeTempDir();
    const bridge = makeBridge({ allowedChatId: "999" });
    const origFetch = globalThis.fetch;
    const offsets = new Map<string, number>();
    const enqueued: Array<{ content: string; error: string }> = [];
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const value = String(url);
      if (value.includes("/deleteWebhook")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (value.includes("/getUpdates")) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: [
              {
                update_id: 77,
                message: { chat: { id: 999 }, from: { id: 1, username: "owner" }, text: "hello" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;
    const manager = new MessagingBridgeManager(
      () => [{ bridge, botToken: "123456:ABCDEF" }],
      async () => {
        throw new Error("handler exploded");
      },
      () => {},
      dir,
      { get: (id) => offsets.get(id), set: (id, value) => offsets.set(id, value) },
      undefined,
      (failed) => {
        enqueued.push({ content: failed.content, error: failed.error });
      },
    );
    try {
      await (manager as unknown as { pollTelegramBridges: () => Promise<void> }).pollTelegramBridges();
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(enqueued.length, 1);
      assert.match(enqueued[0]?.error ?? "", /handler exploded/);
      assert.equal(offsets.get(bridge.id), 78);
    } finally {
      manager.stop();
      globalThis.fetch = origFetch;
    }
  });

  it("treats Slack interactive HTTP 200 with ok:false as a failed prompt", async () => {
    const dir = makeTempDir();
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, error: "channel_not_found" }), {
        status: 200,
      })) as typeof fetch;
    const manager = new MessagingBridgeManager(
      () => [],
      async () => null,
      () => {},
      dir,
    );
    try {
      const result = await manager.sendInteractivePrompt(
        makeBridge({
          platform: "slack",
          inboundMode: "gateway",
          allowedChatId: "C123",
          webhookUrl: "xapp-token",
        }),
        "xoxb-bot-token",
        "C123",
        {
          interactionId: "ix-1",
          title: "Approve change",
          summary: "Please confirm",
        },
      );
      assert.equal(result.ok, false);
      assert.match(result.error ?? "", /channel_not_found/);
    } finally {
      manager.stop();
      globalThis.fetch = origFetch;
    }
  });
});
