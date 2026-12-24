import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  enqueueOfflineOutboxItemWithStorage as enqueueOfflineOutboxItem,
  flushOfflineOutboxWithStorage as flushOfflineOutbox,
  isLikelyNetworkOfflineError,
  listOfflineOutboxWithStorage as listOfflineOutbox,
  removeOfflineOutboxItemWithStorage as removeOfflineOutboxItem,
} from "../offline/outboxCore";

const MOBILE_ROOT = path.resolve(import.meta.dirname, "../..");

function readMobile(relPath: string): string {
  return fs.readFileSync(path.join(MOBILE_ROOT, relPath), "utf8");
}

describe("Wave 22B — Mobile Full Parity, Real Expo Push & Offline Outbox", () => {
  it("22B-1: persists Offline Outbox messages per host, stops on network outage, and flushes FIFO on reconnect", async () => {
    const store = new Map<string, string>();
    const memoryStorage = {
      readItem: async (key: string) => store.get(key) ?? null,
      writeItem: async (key: string, value: string) => {
        store.set(key, value);
      },
      deleteItem: async (key: string) => {
        store.delete(key);
      },
    };
    const hostKey = `test-host-${Date.now()}`;
    const first = await enqueueOfflineOutboxItem(
      {
        hostKey,
        agentId: "agent-1",
        threadId: "thread-1",
        prompt: "First offline prompt",
      },
      memoryStorage,
    );
    const second = await enqueueOfflineOutboxItem(
      {
        hostKey,
        agentId: "agent-1",
        threadId: "thread-1",
        prompt: "Second offline prompt",
      },
      memoryStorage,
    );

    const queued = await listOfflineOutbox(hostKey, memoryStorage);
    assert.equal(queued.length, 2);
    assert.equal(queued[0]?.id, first.id);
    assert.equal(queued[1]?.id, second.id);

    // Simulate still offline on first item -> stops flushing, preserves both items and increments attempts
    const failedFlush = await flushOfflineOutbox(
      hostKey,
      {
        sendMessage: async () => {
          throw new Error("Network request failed");
        },
      },
      memoryStorage,
    );
    assert.equal(failedFlush.sentIds.length, 0);
    assert.equal(failedFlush.remaining.length, 2);
    assert.equal(failedFlush.remaining[0]?.attempts, 1);

    // Remove second manually, then flush remaining successfully on reconnect
    await removeOfflineOutboxItem(hostKey, second.id, memoryStorage);
    const sentPrompts: string[] = [];
    const okFlush = await flushOfflineOutbox(
      hostKey,
      {
        sendMessage: async (_agentId, prompt) => {
          sentPrompts.push(prompt);
        },
      },
      memoryStorage,
    );
    assert.deepEqual(sentPrompts, ["First offline prompt"]);
    assert.deepEqual(okFlush.sentIds, [first.id]);
    assert.equal(okFlush.remaining.length, 0);
    assert.equal((await listOfflineOutbox(hostKey, memoryStorage)).length, 0);

    assert.equal(isLikelyNetworkOfflineError(new Error("TypeError: Failed to fetch")), true);
    assert.equal(isLikelyNetworkOfflineError(new Error("HTTP 403 Forbidden")), false);
  });

  it("22B-2: configures expo-notifications in package.json/app.json and registers push tokens via HostContext", () => {
    const pkg = JSON.parse(readMobile("package.json")) as { dependencies: Record<string, string> };
    const appJson = JSON.parse(readMobile("app.json")) as {
      expo: { plugins: unknown[]; android: { permissions: string[] } };
    };
    const pushModule = readMobile("src/push/expoPush.ts");
    const hostContext = readMobile("src/context/HostContext.tsx");

    assert.ok(
      pkg.dependencies["expo-notifications"],
      "expo-notifications should be installed in apps/mobile",
    );
    assert.ok(
      appJson.expo.plugins.includes("expo-notifications"),
      "expo-notifications plugin should be configured",
    );
    assert.ok(appJson.expo.android.permissions.includes("POST_NOTIFICATIONS"));
    assert.ok(
      pushModule.includes("getExpoPushTokenAsync") &&
        pushModule.includes("client.registerPushToken") &&
        pushModule.includes("addNotificationResponseReceivedListener"),
      "expoPush.ts should register real Expo push tokens and handle notification taps",
    );
    assert.ok(
      hostContext.includes("registerMobileExpoPushToken") &&
        hostContext.includes("flushOfflineOutbox") &&
        hostContext.includes('event.type === "notification.created"'),
      "HostContext should wire Expo push registration, unread notification stream, and outbox auto-flush",
    );
  });

  it("22B-3: exposes Notification Inbox modal, Workspace Hub (Kanban/Swarm/RAG/Canvas), and Providers/Vault setup", () => {
    const shell = readMobile("src/components/MobileShell.tsx");
    const inbox = readMobile("src/components/MobileInboxModal.tsx");
    const hub = readMobile("src/components/agents/WorkspaceHubTabView.tsx");
    const agentsScreen = readMobile("app/agents.tsx");
    const chatScreen = readMobile("app/chat/[agentId].tsx");
    const settingsScreen = readMobile("app/settings.tsx");
    const providersVault = readMobile("src/components/settings/ProvidersVaultSection.tsx");
    const clientSrc = readMobile("src/client.ts");

    assert.ok(shell.includes("MobileInboxModal") && shell.includes("bellBadgeCount"));
    assert.ok(inbox.includes("registerPushNotifications") && inbox.includes("Save Quiet Hours"));
    assert.ok(
      hub.includes("listProjects") &&
        hub.includes("listSwarmSessions") &&
        hub.includes("searchKnowledgeBase") &&
        hub.includes("listArtifacts"),
    );
    assert.ok(agentsScreen.includes("WorkspaceHubTabView") && agentsScreen.includes('"workspace"'));
    assert.ok(
      chatScreen.includes("enqueueOfflineMessage") &&
        chatScreen.includes("canvasSheetOpen") &&
        chatScreen.includes("WorkspaceHubTabView"),
    );
    assert.ok(settingsScreen.includes("ProvidersVaultSection"));
    assert.ok(
      providersVault.includes("saveProviderCredential") &&
        providersVault.includes("createVaultItem") &&
        providersVault.includes("deleteVaultItem"),
    );
    assert.ok(
      clientSrc.includes("saveProviderCredential(") &&
        clientSrc.includes("listVaultItems(") &&
        clientSrc.includes("createVaultItem("),
    );
  });
});
