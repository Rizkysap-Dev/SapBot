import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_MAC_NODE_CONFIG, type MessagingBridge } from "@sapbot/contracts";
import {
  MessagingBridgeManager,
  matchesAllowedSender,
  normalizeBridgeSenderId,
  verifyDiscordEd25519Signature,
} from "./bridges/messaging-bridge-manager.js";
import {
  extractWhatsAppMessageText,
  type WhatsAppSessionCallbacks,
} from "./bridges/whatsapp-baileys-session.js";
import {
  ComputerUseController,
  ConnectorsManager,
  HostBridgeServer,
  MacNodeLocalWorker,
  RemoteDesktopService,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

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

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 10B — Bridges, Remote Desktop, and Connectors", () => {
  it("normalizes @ prefix in allowedSenders across platforms", () => {
    assert.equal(normalizeBridgeSenderId(" @Alice_Dev "), "alice_dev");
    assert.equal(matchesAllowedSender(["@Alice_Dev"], "alice_dev"), true);
    assert.equal(matchesAllowedSender(["alice_dev"], "@Alice_Dev"), true);
    assert.equal(matchesAllowedSender(["123456"], "123456"), true);
    assert.equal(matchesAllowedSender(["@alice"], "@bob"), false);
  });

  it("verifies Discord Ed25519 webhook signatures and answers PING (type === 1) while rejecting invalid signatures", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const spkiDer = publicKey.export({ format: "der", type: "spki" }) as Buffer;
    const rawPubKeyHex = spkiDer.subarray(spkiDer.length - 32).toString("hex");

    const timestamp = "1700000000";
    const pingBody = JSON.stringify({ type: 1 });
    const validPingSig = sign(null, Buffer.from(`${timestamp}${pingBody}`, "utf8"), privateKey).toString(
      "hex",
    );

    assert.equal(verifyDiscordEd25519Signature([rawPubKeyHex], timestamp, validPingSig, pingBody), true);
    assert.equal(verifyDiscordEd25519Signature([rawPubKeyHex], timestamp, "0".repeat(128), pingBody), false);

    const incomingSeen: Array<{ senderName: string; text: string; chatId: string }> = [];
    const bridge = makeBridge({
      id: "disc-wh-1",
      platform: "discord",
      inboundMode: "webhook",
      allowedSenders: ["@OwnerUser"],
    });
    const manager = new MessagingBridgeManager(
      () => [{ bridge, botToken: rawPubKeyHex }],
      async (msg) => {
        incomingSeen.push({ senderName: msg.senderName, text: msg.text, chatId: msg.chatId });
        return null;
      },
      () => {},
      makeTempDir("sapbot-disc-wh-"),
    );

    const pingRes = await manager.handleInboundWebhook("disc-wh-1", {
      method: "POST",
      query: new URLSearchParams(),
      headers: {
        "x-signature-timestamp": timestamp,
        "x-signature-ed25519": validPingSig,
      },
      rawBody: pingBody,
    });
    assert.deepEqual(pingRes, { status: 200, body: { type: 1 } });

    const invalidRes = await manager.handleInboundWebhook("disc-wh-1", {
      method: "POST",
      query: new URLSearchParams(),
      headers: {
        "x-signature-timestamp": timestamp,
        "x-signature-ed25519": "f".repeat(128),
      },
      rawBody: pingBody,
    });
    assert.equal(invalidRes.status, 401);

    const msgBody = JSON.stringify({
      channel_id: "ch-1",
      senderName: "OwnerUser",
      content: "Deploy status?",
    });
    const validMsgSig = sign(null, Buffer.from(`${timestamp}${msgBody}`, "utf8"), privateKey).toString("hex");
    const msgRes = await manager.handleInboundWebhook("disc-wh-1", {
      method: "POST",
      query: new URLSearchParams(),
      headers: {
        "x-signature-timestamp": timestamp,
        "x-signature-ed25519": validMsgSig,
      },
      rawBody: msgBody,
    });
    assert.equal(msgRes.status, 200);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(incomingSeen.length, 1);
    assert.equal(incomingSeen[0]?.text, "Deploy status?");
    manager.stop();
  });

  it("uses Telegram deleteWebhook + timeout=20 long-poll, enqueues failed outbound replies, and holds offset when not queued", async () => {
    const dir = makeTempDir("sapbot-tg-retry-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const requestedUrls: string[] = [];
    const origFetch = globalThis.fetch;

    const tgBridge = db.createMessagingBridge({
      platform: "telegram",
      name: "TG LongPoll",
      targetType: "agent",
      targetId: "agent-1",
      botToken: "123456:ABCDEF",
      inboundMode: "polling",
      enabled: true,
    });

    try {
      const enqueued: Array<{ bridgeId: string; chatId: string; content: string; error: string }> = [];
      const offsets = new Map<string, number>();

      globalThis.fetch = (async (url: RequestInfo | URL) => {
        const s = String(url);
        requestedUrls.push(s);
        if (s.includes("/deleteWebhook")) {
          return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
        }
        if (s.includes("/getUpdates")) {
          const parsedUrl = new URL(s);
          const off = Number(parsedUrl.searchParams.get("offset") ?? "0");
          const result =
            off === 0
              ? [
                  {
                    update_id: 50,
                    message: { chat: { id: 999 }, from: { id: 1, username: "riz" }, text: "hi" },
                  },
                ]
              : [];
          return new Response(JSON.stringify({ ok: true, result }), { status: 200 });
        }
        if (s.includes("/sendMessage")) {
          return new Response("gateway error", { status: 502 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch;

      // Case 1: With onOutboundRetryEnqueue -> failed sendMessage goes to enqueue callback & persists via store
      const mgrWithQueue = new MessagingBridgeManager(
        () => [{ bridge: tgBridge, botToken: "123456:ABCDEF" }],
        async () => "Reply from bot",
        () => {},
        dir,
        { get: (id) => offsets.get(id), set: (id, v) => offsets.set(id, v) },
        undefined,
        (failed) => {
          enqueued.push(failed);
          const rec = db.enqueueOutboundDelivery({
            targetType: "bridge",
            targetId: failed.bridgeId,
            payload: { content: failed.content, overrideChatId: failed.chatId },
          });
          db.markOutboundDeliveryFailed(rec.id, failed.error);
        },
      );

      await (mgrWithQueue as unknown as { pollTelegramBridges: () => Promise<void> }).pollTelegramBridges();
      await new Promise((r) => setTimeout(r, 60));

      assert.ok(requestedUrls.some((u) => u.includes("/deleteWebhook")));
      assert.ok(requestedUrls.some((u) => u.includes("/getUpdates") && u.includes("timeout=20")));
      assert.equal(enqueued.length, 1);
      assert.equal(enqueued[0]?.content, "Reply from bot");
      assert.equal(db.listRecentOutboundDeliveries(10).length, 1);
      mgrWithQueue.stop();

      // Case 2: Without onOutboundRetryEnqueue -> failed sendMessage holds persisted & memory offset at 50
      const offsetsHold = new Map<string, number>();
      const mgrHold = new MessagingBridgeManager(
        () => [{ bridge: tgBridge, botToken: "123456:ABCDEF" }],
        async () => "Reply lost if not held",
        () => {},
        dir,
        { get: (id) => offsetsHold.get(id), set: (id, v) => offsetsHold.set(id, v) },
      );
      await (mgrHold as unknown as { pollTelegramBridges: () => Promise<void> }).pollTelegramBridges();
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(
        offsetsHold.get(tgBridge.id),
        undefined,
        "persisted offset must stay held on send failure",
      );
      mgrHold.stop();
    } finally {
      globalThis.fetch = origFetch;
      db.close();
    }
  });

  it("claims due outbound deliveries atomically under a lease", () => {
    const dir = makeTempDir("sapbot-outbound-claim-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const rec = db.enqueueOutboundDelivery({
        targetType: "bridge",
        targetId: "b-1",
        payload: { content: "hello" },
      });
      const now = new Date();
      const firstClaim = db.claimDueOutboundDeliveries(now.toISOString(), 10, 60_000);
      assert.equal(firstClaim.length, 1);
      assert.equal(firstClaim[0]?.id, rec.id);

      const secondClaim = db.claimDueOutboundDeliveries(now.toISOString(), 10, 60_000);
      assert.equal(secondClaim.length, 0, "concurrent claim must not return already-leased row");

      const afterLease = new Date(now.getTime() + 65_000);
      const reclaimed = db.claimDueOutboundDeliveries(afterLease.toISOString(), 10, 60_000);
      assert.equal(reclaimed.length, 1, "expired lease should allow reclaim if worker crashed");
    } finally {
      db.close();
    }
  });

  it("handles Slack Socket Mode app_mention with deduplication and @ sender normalization", async () => {
    const wss = new (await import("ws")).WebSocketServer({ port: 0, host: "127.0.0.1" });
    const addr = wss.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}/`;
    const incoming: string[] = [];
    const origFetch = globalThis.fetch;

    const slackBridge = makeBridge({
      id: "slack-sm-1",
      platform: "slack",
      inboundMode: "gateway",
      allowedSenders: ["@U12345"],
    });

    const mgr = new MessagingBridgeManager(
      () => [{ bridge: slackBridge, botToken: "xapp-test xoxb-test" }],
      async (msg) => {
        incoming.push(`${msg.chatId}:${msg.text}`);
        return null;
      },
      () => {},
      makeTempDir("sapbot-slack-sm-"),
    );

    try {
      globalThis.fetch = (async (url: RequestInfo | URL) => {
        if (String(url).includes("apps.connections.open")) {
          return new Response(JSON.stringify({ ok: true, url: wsUrl }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch;

      const connPromise = new Promise<import("ws").WebSocket>((resolve) => {
        wss.once("connection", resolve);
      });

      await mgr.syncLiveConnections();
      const serverWs = await connPromise;

      // Same ts arrives as both app_mention and message -> must deduplicate to 1 turn
      serverWs.send(
        JSON.stringify({
          envelope_id: "env-1",
          type: "events_api",
          payload: {
            event: {
              type: "app_mention",
              user: "U12345",
              channel: "C999",
              text: "<@BOT> status",
              ts: "1.001",
            },
          },
        }),
      );
      serverWs.send(
        JSON.stringify({
          envelope_id: "env-2",
          type: "events_api",
          payload: {
            event: { type: "message", user: "U12345", channel: "C999", text: "<@BOT> status", ts: "1.001" },
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 80));
      assert.deepEqual(incoming, ["C999:<@BOT> status"]);
    } finally {
      mgr.stop();
      globalThis.fetch = origFetch;
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  });

  it("evicts loggedOut/failed WhatsApp sessions, extracts videoMessage.caption, and purges runtime/disk on bridge delete", async () => {
    const dir = makeTempDir("sapbot-wa-purge-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });

    try {
      const agent = orch.createAgent({
        name: "WA Purge Agent",
        role: "Tester",
        accent: "sky",
        systemPrompt: "Test",
        providerId: "openai",
        model: "gpt-5.4",
        permissionMode: "workspace-only",
      });
      const bridge = orch.createMessagingBridge({
        platform: "whatsapp",
        name: "WA Purge",
        targetType: "agent",
        targetId: agent.id,
        inboundMode: "baileys-qr",
        enabled: true,
      });
      const authDir = path.join(ws.baseRoot, ".runtime", "bridges", "whatsapp", bridge.id);
      mkdirSync(authDir, { recursive: true });
      writeFileSync(path.join(authDir, "creds.json"), JSON.stringify({ registered: true }));

      assert.equal(existsSync(authDir), true);
      const deleted = orch.deleteMessagingBridge(bridge.id);
      assert.equal(deleted, true);
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(existsSync(authDir), false, "deleteMessagingBridge must purge offline WhatsApp auth dir");

      // LoggedOut session eviction via custom session factory
      let createCount = 0;
      let capturedCallbacks: WhatsAppSessionCallbacks | null = null;
      const mgr = new MessagingBridgeManager(
        () => [
          {
            bridge: makeBridge({ id: "wa-dead-1", platform: "whatsapp", inboundMode: "baileys-qr" }),
            botToken: null,
          },
        ],
        async () => null,
        () => {},
        makeTempDir("sapbot-wa-evict-"),
        undefined,
        (_authDir, cbs) => {
          createCount += 1;
          capturedCallbacks = cbs;
          return {
            async start() {},
            async stop() {},
            getQrDataUrl: () => "data:image/png;base64,stub",
            sendTextOrMedia: async () => ({ ok: true, error: null }),
          };
        },
      );
      await mgr.connectWhatsAppBridge("wa-dead-1");
      assert.equal(createCount, 1);
      (capturedCallbacks as WhatsAppSessionCallbacks | null)?.onSessionTerminated?.("loggedOut");
      await mgr.connectWhatsAppBridge("wa-dead-1");
      assert.equal(createCount, 2, "evicted session allows clean new WhatsApp pairing session");
      mgr.stop();

      // WhatsAppBaileysSession extracts videoMessage.caption and image/document captions
      assert.equal(
        extractWhatsAppMessageText({ videoMessage: { caption: "Video demo caption" } }),
        "Video demo caption",
      );
      assert.equal(
        extractWhatsAppMessageText({ documentMessage: { fileName: "spec.pdf", caption: "Read me" } }),
        "[Document: spec.pdf] Read me",
      );
    } finally {
      orch.dispose();
      db.close();
    }
  });

  it("fixes RemoteDesktop sips --resampleWidth, Linux cache width guard, slot lock, macOS F1-F12 keys, and Mac Node setParams", async () => {
    // 1. macOS sips uses --resampleWidth
    const sipsCalls: Array<{ bin: string; args: readonly string[] }> = [];
    const fakeJpg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x04, 0xb0, 0x06, 0x40, 0xff, 0xd9]),
    ]);
    const stubComputerUse = new ComputerUseController(false, "darwin");
    const rdMac = new RemoteDesktopService({
      computerUse: stubComputerUse,
      getServerSettings: () =>
        ({
          remoteDesktopEnabled: true,
          remoteControlRequireApproval: false,
        }) as never,
      platform: "darwin",
      detectDisplays: async () => [
        {
          id: "mac-1",
          name: "Built-in",
          displayIndex: 1,
          width: 1512,
          height: 982,
          x: 0,
          y: 0,
          scaleFactor: 2,
          isPrimary: true,
        },
      ],
      execRunner: async (bin, args) => {
        sipsCalls.push({ bin, args: [...args] });
        if (bin === "/usr/sbin/screencapture") {
          const outPath = args[args.length - 1];
          if (outPath) writeFileSync(outPath, fakeJpg);
        }
        return { stdout: "", stderr: "" };
      },
    });
    await rdMac.captureFrame({ displayId: "mac-1", maxWidth: 1024, requireEnabled: true });
    const sipsCall = sipsCalls.find((c) => c.bin === "/usr/bin/sips");
    assert.ok(sipsCall);
    assert.ok(sipsCall.args.includes("--resampleWidth"));
    assert.ok(!sipsCall.args.includes("-Z"));

    // 2. Linux frame cache skips blurry 480px cache when 1280px is requested, reuses >= 1280px cache
    const linuxExecBins: string[] = [];
    const rdLinux = new RemoteDesktopService({
      computerUse: stubComputerUse,
      getServerSettings: () =>
        ({
          remoteDesktopEnabled: true,
          remoteControlRequireApproval: false,
        }) as never,
      platform: "linux",
      detectDisplays: async () => [
        {
          id: "main",
          name: "VPS",
          displayIndex: 1,
          width: 1920,
          height: 1080,
          x: 0,
          y: 0,
          scaleFactor: 1,
          isPrimary: true,
        },
      ],
      execRunner: async (bin, args) => {
        linuxExecBins.push(bin);
        const outPath = args[args.length - 1];
        if (outPath?.includes("sapbot-rd-linux-")) {
          writeFileSync(outPath, fakeJpg);
        }
        return { stdout: "", stderr: "" };
      },
    });
    const fakeLinuxStreams = (
      rdLinux as unknown as {
        linuxStreams: { getLatestJpegSnapshot: (id: string) => unknown };
      }
    ).linuxStreams;
    let mockCachedWidth = 480;
    fakeLinuxStreams.getLatestJpegSnapshot = () => ({
      width: mockCachedWidth,
      height: 270,
      timestamp: new Date().toISOString(),
      payload: fakeJpg,
    });
    await rdLinux.captureFrame({ displayId: "main", maxWidth: 1280 });
    assert.equal(linuxExecBins.includes("ffmpeg"), true, "480px cache must NOT satisfy 1280px request");

    linuxExecBins.length = 0;
    mockCachedWidth = 1920;
    await rdLinux.captureFrame({ displayId: "main", maxWidth: 1280 });
    assert.equal(linuxExecBins.length, 0, "1920px cache satisfies 1280px request without spawning ffmpeg");

    // 3. Atomic reserveSessionSlot enforces concurrent cap
    const r1 = rdLinux.reserveSessionSlot(2);
    const r2 = rdLinux.reserveSessionSlot(2);
    const r3 = rdLinux.reserveSessionSlot(2);
    assert.ok(r1 && r2);
    assert.equal(r3, null);
    r1();
    const r4 = rdLinux.reserveSessionSlot(2);
    assert.ok(r4);
    r2();
    r4();

    // 4. macOS F1-F12 maps to key code
    const cuCalls: Array<readonly string[]> = [];
    const cuMac = new ComputerUseController(true, "darwin", async (_file, args) => {
      cuCalls.push([...args]);
      return { stdout: "", stderr: "" };
    });
    await cuMac.execute({ action: "press_keys", keys: ["F5"] });
    assert.ok(cuCalls[0]?.some((a) => a.includes("key code 96")));

    // 5. Mac Node setParams routes through Orchestrator -> MacNodeHub without hitting Linux cachedDisplays
    const dir = makeTempDir("sapbot-macnode-setparams-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orch = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      routinePollMs: 0,
    });
    const macLocalRd = new RemoteDesktopService({
      computerUse: stubComputerUse,
      getServerSettings: () => ({ remoteDesktopEnabled: true, remoteControlRequireApproval: false }) as never,
      platform: "darwin",
      detectDisplays: async () => [
        {
          id: "mac-display-1",
          name: "Mac 1",
          displayIndex: 1,
          width: 1440,
          height: 900,
          x: 0,
          y: 0,
          scaleFactor: 1,
          isPrimary: true,
        },
        {
          id: "mac-display-2",
          name: "Mac 2",
          displayIndex: 2,
          width: 1920,
          height: 1080,
          x: 1440,
          y: 0,
          scaleFactor: 1,
          isPrimary: false,
        },
      ],
    });
    const macNodeCfg = {
      ...DEFAULT_MAC_NODE_CONFIG,
      enabled: true,
      mode: "full-access" as const,
      allowRemoteDesktopRelay: true,
    };
    const worker = new MacNodeLocalWorker({
      getConfig: () => macNodeCfg,
      sharedRoot: dir,
      computerUse: orch.computerUse,
      connectors: orch.connectors,
      remoteDesktop: macLocalRd,
    });
    orch.macNodeHub.attachDirectWorker(worker, macNodeCfg);
    // Force VPS Linux display cache onto orchestrator.remoteDesktop so wrong routing would fail Unknown display
    await orch.remoteDesktop.listDisplays();
    const macSession = await orch.createRemoteDesktopSession({ target: "mac-node", skipApproval: true });
    const updated = await orch.updateRemoteDesktopStreamParams(
      macSession.id,
      { displayId: "mac-display-2", fps: 20, maxWidth: 1600 },
      "mac-node",
    );
    assert.equal(updated?.displayId, "mac-display-2");
    assert.equal(updated?.fps, 20);
    assert.equal(updated?.maxWidth, 1600);
    orch.dispose();
    db.close();
  });

  it("uses publicUrl /api/connectors/oauth/callback fallback in VPS mode, validates op/bw CLI & Composio errors", async () => {
    const dir = makeTempDir("sapbot-conn-wave10b-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "ws"));
    const orch = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      mode: "vps",
      routinePollMs: 0,
    });
    const server = new HostBridgeServer({
      orchestrator: orch,
      host: "127.0.0.1",
      port: 0,
      mode: "vps",
      publicUrl: "https://vps.example.com/",
    });
    const origFetch = globalThis.fetch;

    try {
      const addr = await server.start();
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      const masterToken = addr.token;
      await origFetch(`${baseUrl}/api/admin/pin`, {
        method: "POST",
        headers: { Authorization: `Bearer ${masterToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "123456" }),
      });

      orch.configureGoogleWorkspace({
        clientId: "google-client-id",
        clientSecret: "google-secret",
      });
      orch.configureLinkedIn({
        clientId: "li-client-id",
        clientSecret: "li-secret",
      });

      const gRes = await origFetch(`${baseUrl}/api/connectors/google/oauth/start`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${masterToken}`,
          "X-SapBot-Admin-Pin": "123456",
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      assert.equal(gRes.status, 200);
      const gJson = (await gRes.json()) as { authUrl?: string };
      assert.equal(
        new URL(gJson.authUrl ?? "").searchParams.get("redirect_uri"),
        "https://vps.example.com/api/connectors/oauth/callback",
      );

      const liRes = await origFetch(`${baseUrl}/api/connectors/linkedin/oauth/start`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${masterToken}`,
          "X-SapBot-Admin-Pin": "123456",
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      assert.equal(liRes.status, 200);
      const liJson = (await liRes.json()) as { authUrl?: string };
      assert.equal(
        new URL(liJson.authUrl ?? "").searchParams.get("redirect_uri"),
        "https://vps.example.com/api/connectors/oauth/callback",
      );

      // Composio rejects HTTP 401 and network failure instead of saving broken key
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ message: "Invalid API Key" }), { status: 401 })) as typeof fetch;
      await assert.rejects(() => orch.connectComposio("bad-key"), /Invalid API Key/);
      assert.equal(orch.getComposioStatus().configured, false);

      globalThis.fetch = (async () => {
        throw new Error("ECONNREFUSED");
      }) as typeof fetch;
      await assert.rejects(() => orch.connectComposio("any-key"), /ECONNREFUSED/);
      assert.equal(orch.getComposioStatus().configured, false);

      // Bitwarden status never falsely reports unlocked when stored key cannot unlock / cli missing
      db.saveConnectorConfig("bitwarden", {
        serverUrl: "https://vault.bitwarden.com",
        email: "u@example.com",
        sessionKey: "stale-key",
      });
      const cm = new ConnectorsManager(db);
      const bwStatus = await cm.getBitwardenStatus();
      assert.equal(bwStatus.unlocked, false);
      assert.equal(bwStatus.connected, false);
    } finally {
      globalThis.fetch = origFetch;
      await server.stop();
      orch.dispose();
      db.close();
    }
  });
});
