import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { AttachmentRef, InteractionRequest } from "@sapbot/contracts";
import {
  HostBridgeServer,
  isWithinDndWindow,
  NotificationService,
  SapBotDatabase,
  SapBotOrchestrator,
} from "./index.js";
import { BridgeIngressService } from "./runtime/bridge-ingress-service.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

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

describe("Wave 18C — Interactive 2-Way Bridges, Slash Commands, Media/Voice & Notification Center + Expo Push (v38)", () => {
  it("supports bridge slash commands (/status, /agent, /model, /new, /stop), interactive approvals, and inbound media/voice transcription", async () => {
    const dir = makeTempDir("sapbot-wave18c-bridge-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent: agentA } = db.createAgent({
        name: "Alpha Agent",
        role: "Ops",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws-a"),
        permissionMode: "turbo",
      });
      const { agent: agentB } = db.createAgent({
        name: "Beta Creator",
        role: "Content",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws-b"),
        permissionMode: "turbo",
      });
      const bridge = db.createMessagingBridge({
        platform: "telegram",
        name: "Owner TG",
        targetType: "agent",
        targetId: agentA.id,
        botToken: "123456:TESTTOKEN",
        allowedChatId: "999001",
        allowedSenders: [],
        enabled: true,
      });

      const resolvedCalls: Array<{ id: string; approved?: boolean }> = [];
      const stoppedAgents: string[] = [];
      const capturedPrompts: Array<{
        agentId: string;
        prompt: string;
        overrideModel?: string | null;
        nonInteractive?: boolean;
        attachments?: AttachmentRef[];
      }> = [];

      const pendingReq: InteractionRequest = {
        id: "int-abc12345",
        kind: "permission",
        agentId: agentA.id,
        threadId: "th-1",
        messageId: "m-1",
        status: "pending",
        toolName: "run_command",
        actionSummary: "Deploy to staging",
        details: "",
        allowAlways: true,
        createdAt: new Date().toISOString(),
      };
      let pendingList: InteractionRequest[] = [pendingReq];

      const ingress = new BridgeIngressService({
        db,
        bridgeManager: {} as never,
        emit: () => {},
        isDisposed: () => false,
        listPendingInteractions: () => pendingList,
        resolveInteraction: (input) => {
          resolvedCalls.push({ id: input.interactionId, approved: input.approved });
          pendingList = pendingList.filter((p) => p.id !== input.interactionId);
          return true;
        },
        cancelAgentRuns: (id) => {
          stoppedAgents.push(id);
        },
        transcribeVoiceAudio: async () => "Tolong cek biaya server bulan ini",
        runQuickPrompt: async (agentId, prompt, _history, overrides) => {
          capturedPrompts.push({
            agentId,
            prompt,
            overrideModel: overrides?.overrideModel,
            nonInteractive: overrides?.nonInteractive,
            attachments: overrides?.attachments,
          });
          return "Siap, sudah dicek!";
        },
        runWorkflow: async () => {
          throw new Error("unused");
        },
        sendChannelMessage: async () => {
          throw new Error("unused");
        },
        sendChannelMessageAndCollectReplies: async () => [],
      });

      // 1. Inline button callback resolves pending approval
      const cbReply = await ingress.handleIncomingBridgeMessage({
        bridge,
        senderName: "Owner",
        chatId: "999001",
        text: "sapbot:approve:int-abc12345",
        callbackData: "sapbot:approve:int-abc12345",
      });
      assert.ok(cbReply?.includes("disetujui"));
      assert.equal(resolvedCalls[0]?.id, "int-abc12345");
      assert.equal(resolvedCalls[0]?.approved, true);

      // 2. Slash commands: /status, /agent, /model, /new, /stop
      const statusReply = await ingress.handleIncomingBridgeMessage({
        bridge,
        senderName: "Owner",
        chatId: "999001",
        text: "/status",
      });
      assert.ok(statusReply?.includes("Alpha Agent"));

      const switchReply = await ingress.handleIncomingBridgeMessage({
        bridge,
        senderName: "Owner",
        chatId: "999001",
        text: "/agent Beta Creator",
      });
      assert.ok(switchReply?.includes("Beta Creator"));

      const modelReply = await ingress.handleIncomingBridgeMessage({
        bridge,
        senderName: "Owner",
        chatId: "999001",
        text: "/model claude-sonnet-4-6",
      });
      assert.ok(modelReply?.includes("claude-sonnet-4-6"));

      const newReply = await ingress.handleIncomingBridgeMessage({
        bridge,
        senderName: "Owner",
        chatId: "999001",
        text: "/new",
      });
      assert.ok(newReply?.includes("Percakapan baru"));

      const stopReply = await ingress.handleIncomingBridgeMessage({
        bridge,
        senderName: "Owner",
        chatId: "999001",
        text: "/stop",
      });
      assert.ok(stopReply?.includes("Menghentikan"));
      assert.equal(stoppedAgents[0], agentB.id);

      // 3. Inbound photo + voice note auto-transcribed & forwarded interactively (nonInteractive=false)
      const voiceFile = path.join(dir, "voice.ogg");
      const photoFile = path.join(dir, "receipt.jpg");
      writeFileSync(voiceFile, Buffer.from("fake-ogg-bytes"));
      writeFileSync(photoFile, Buffer.from("fake-jpg-bytes"));

      const reply = await ingress.handleIncomingBridgeMessage({
        bridge,
        senderName: "Owner",
        chatId: "999001",
        text: "[Telegram Voice Note]",
        attachments: [
          { filePath: voiceFile, fileName: "voice.ogg", mimeType: "audio/ogg", isVoiceNote: true },
          { filePath: photoFile, fileName: "receipt.jpg", mimeType: "image/jpeg" },
        ],
      });
      assert.equal(reply, "Siap, sudah dicek!");
      assert.equal(capturedPrompts.length, 1);
      assert.equal(capturedPrompts[0]?.agentId, agentB.id);
      assert.equal(capturedPrompts[0]?.overrideModel, "claude-sonnet-4-6");
      assert.equal(capturedPrompts[0]?.nonInteractive, false);
      assert.ok(capturedPrompts[0]?.prompt.includes("Tolong cek biaya server bulan ini"));
      assert.equal(capturedPrompts[0]?.attachments?.length, 2);
    } finally {
      db.close();
    }
  });

  it("handles DND quiet hours, Expo Push delivery, unanswered approval escalation, and Notification Center HTTP routes", async () => {
    const dir = makeTempDir("sapbot-wave18c-notif-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "SapBot"));

    try {
      // 1. DND overnight wrap window verification (22:00 -> 07:00)
      const overnightPrefs = {
        dndEnabled: true,
        dndStartHour: 22,
        dndEndHour: 7,
        pushEnabled: true,
        escalateApprovalMinutes: 5,
        escalateBridgeId: null,
      };
      assert.equal(isWithinDndWindow(overnightPrefs, new Date("2026-12-20T23:30:00")), true);
      assert.equal(isWithinDndWindow(overnightPrefs, new Date("2026-12-20T03:00:00")), true);
      assert.equal(isWithinDndWindow(overnightPrefs, new Date("2026-12-20T14:00:00")), false);

      // 2. NotificationService dispatches Expo Push when outside DND and suppresses non-critical push during DND
      db.notifications.registerPushToken({
        expoPushToken: "ExponentPushToken[test-device-12345]",
        platform: "ios",
        deviceName: "Owner iPhone",
      });
      db.notifications.updatePreferences({
        dndEnabled: true,
        dndStartHour: 22,
        dndEndHour: 7,
        pushEnabled: true,
        escalateApprovalMinutes: 5,
      });

      const pushedBodies: Array<Array<{ data: { environmentId: string; notificationId: string } }>> = [];
      const escalatedPrompts: Array<{ interactionId: string; title: string }> = [];
      const { agent } = db.createAgent({
        name: "Escalate Agent",
        role: "Engineer",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws"),
        permissionMode: "workspace-only",
      });
      db.createMessagingBridge({
        platform: "telegram",
        name: "Owner Escalation TG",
        targetType: "agent",
        targetId: agent.id,
        botToken: "111:TEST",
        allowedChatId: "777",
        allowedSenders: [],
        enabled: true,
      });

      const approvalCreated = new Date("2026-12-20T14:00:00");
      const oldApproval: InteractionRequest = {
        id: "int-old-approval-1",
        kind: "permission",
        agentId: agent.id,
        threadId: "th-esc",
        messageId: "m-esc",
        status: "pending",
        toolName: "run_command",
        actionSummary: "Run database migration",
        details: "",
        allowAlways: true,
        createdAt: approvalCreated.toISOString(),
      };

      const notifService = new NotificationService({
        db,
        bridgeManager: {
          sendInteractivePrompt: async (
            _bridge: unknown,
            _tok: unknown,
            _chat: unknown,
            prompt: { interactionId: string; title: string },
          ) => {
            escalatedPrompts.push(prompt);
            return { ok: true, error: null };
          },
        } as never,
        emit: () => {},
        listPendingInteractions: () => [oldApproval],
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
          pushedBodies.push(JSON.parse(String(init?.body ?? "[]")));
          return new Response(JSON.stringify({ data: [{ status: "ok" }] }), { status: 200 });
        }) as unknown as typeof fetch,
      });

      // Inside DND -> info notification silenced from push, still stored in inbox
      const silenced = await notifService.notify(
        {
          category: "task_done",
          severity: "info",
          title: "Routine Completed",
          body: "Daily summary finished.",
        },
        { now: new Date("2026-12-20T23:15:00") },
      );
      assert.equal(silenced.silencedByDnd, true);
      assert.equal(silenced.pushSent, 0);

      // Outside DND -> Expo push dispatched
      const delivered = await notifService.notify(
        {
          category: "watchdog",
          severity: "warning",
          title: "Turn Stalled",
          body: "Content Creator stalled for 10m.",
        },
        { now: new Date("2026-12-20T14:00:00") },
      );
      assert.equal(delivered.silencedByDnd, false);
      assert.equal(delivered.pushSent, 1);
      assert.equal(pushedBodies.length, 1);
      assert.equal(pushedBodies[0]?.[0]?.data.environmentId, db.getOrCreateEnvironmentId());
      assert.equal(pushedBodies[0]?.[0]?.data.notificationId, delivered.item.id);

      // Unanswered approval older than 5m -> escalates once to Telegram bridge (not duplicated on second tick)
      const esc1 = await notifService.checkPendingApprovalEscalations(new Date("2026-12-20T14:10:00"));
      assert.equal(esc1.escalatedCount, 1);
      assert.equal(escalatedPrompts[0]?.interactionId, "int-old-approval-1");
      const esc2 = await notifService.checkPendingApprovalEscalations(new Date("2026-12-20T14:15:00"));
      assert.equal(esc2.escalatedCount, 0);

      // 3. HTTP endpoints /api/notifications*
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
      const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
      const started = await server.start();
      const baseUrl = `http://127.0.0.1:${started.port}`;
      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${started.token}`,
      };

      try {
        const listRes = await fetch(`${baseUrl}/api/notifications`, { headers });
        assert.equal(listRes.status, 200);
        const listBody = (await listRes.json()) as {
          items: Array<{ id: string }>;
          unreadCount: number;
          registeredDevices: number;
        };
        assert.ok(listBody.items.length >= 2);
        assert.equal(listBody.registeredDevices, 1);

        const readAllRes = await fetch(`${baseUrl}/api/notifications/read-all`, {
          method: "POST",
          headers,
          body: JSON.stringify({}),
        });
        assert.equal(readAllRes.status, 200);
        assert.equal(db.notifications.countUnread(), 0);

        const prefRes = await fetch(`${baseUrl}/api/notifications/preferences`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ dndEnabled: false, escalateApprovalMinutes: 10 }),
        });
        assert.equal(prefRes.status, 200);
        assert.equal(db.notifications.getPreferences().escalateApprovalMinutes, 10);
      } finally {
        await server.stop();
        await orchestrator.dispose();
      }
    } finally {
      db.close();
    }
  });
});
