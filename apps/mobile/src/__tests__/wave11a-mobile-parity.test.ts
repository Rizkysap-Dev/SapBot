import { afterEach, describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const memStore = new Map<string, string>();
const mockPlatform = { OS: "ios" as "ios" | "android" | "web" };

mock.module("react-native", () => ({
  Platform: mockPlatform,
  Alert: { alert: () => {} },
  useColorScheme: () => "dark",
}));

mock.module("expo-secure-store", () => ({
  getItemAsync: async (key: string) => memStore.get(key) ?? null,
  setItemAsync: async (key: string, val: string) => {
    memStore.set(key, val);
  },
  deleteItemAsync: async (key: string) => {
    memStore.delete(key);
  },
}));

describe("Wave 11A — Mobile DM Quote-Reply, Checkpoints & Audit Log Viewer", () => {
  afterEach(() => {
    mockPlatform.OS = "ios";
    memStore.clear();
  });

  it("formats DM quoted reply prompts matching Desktop markdown blockquote format", async () => {
    const { buildQuotedMessagePrompt, formatReplyQuoteSnippet } = await import("../utils/chatHelpers");

    const longContent = `Line 1\n   Line 2   ${"x".repeat(200)}`;
    const snippet = formatReplyQuoteSnippet(longContent);
    expect(snippet.length).toBe(180);
    expect(snippet.startsWith("Line 1 Line 2 ")).toBe(true);

    const prompt = buildQuotedMessagePrompt(
      { id: "msg-1", role: "assistant", content: "Report\n\tready in workspace." },
      "Tolong ringkas bagian akhir",
    );
    expect(prompt).toBe("> [assistant]: Report ready in workspace.\n\nTolong ringkas bagian akhir");
    expect(buildQuotedMessagePrompt(null, "Plain message")).toBe("Plain message");
  });

  it("fetches thread checkpoints and restores a checkpoint with X-SapBot-Admin-Pin", async () => {
    const { SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = (init?.headers as Record<string, string> | undefined) ?? {};
      calls.push({ url, method, headers });

      if (url.endsWith("/api/threads/thread-1/checkpoints") && method === "GET") {
        return new Response(
          JSON.stringify({
            checkpoints: [
              {
                id: "cp-1",
                threadId: "thread-1",
                messageId: "msg-9",
                agentId: "agent-1",
                workspaceRoot: "/tmp/ws",
                filesChanged: [{ path: "src/app.ts", status: "modified" }],
                restoredAt: null,
                restoredSafetyCheckpointId: null,
                createdAt: "2026-12-14T10:00:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/checkpoints/cp-1/restore") && method === "POST") {
        return new Response(
          JSON.stringify({
            result: {
              checkpoint: {
                id: "cp-1",
                threadId: "thread-1",
                messageId: "msg-9",
                agentId: "agent-1",
                workspaceRoot: "/tmp/ws",
                filesChanged: [{ path: "src/app.ts", status: "modified" }],
                restoredAt: "2026-12-14T10:05:00.000Z",
                restoredSafetyCheckpointId: "cp-safety",
                createdAt: "2026-12-14T10:00:00.000Z",
              },
              restoredFiles: [{ path: "src/app.ts", status: "modified" }],
              safetyCheckpointId: "cp-safety",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/api/audit-logs") && method === "GET") {
        return new Response(
          JSON.stringify({
            logs: [
              {
                id: "aud-1",
                timestamp: "2026-12-14T10:01:00.000Z",
                actor: "Owner",
                category: "security",
                action: "admin_pin.verify",
                detail: "Verified PIN",
              },
            ],
            total: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/audit-logs") && method === "DELETE") {
        return new Response(JSON.stringify({ cleared: 1 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    try {
      const client = new SapBotMobileClient({
        id: "host-1",
        name: "VPS",
        url: "https://sapbot.example.com",
        token: "tok-secret",
        mode: "vps",
      });

      const list = await client.listThreadCheckpoints("thread-1");
      expect(list).toHaveLength(1);
      expect(list[0]?.id).toBe("cp-1");

      const restored = await client.restoreCheckpoint("cp-1", "987654");
      expect(restored.checkpoint.restoredAt).toBeTruthy();
      expect(restored.restoredFiles).toHaveLength(1);

      const audits = await client.listAuditLogs({ limit: 50, category: "security" });
      expect(audits.total).toBe(1);
      expect(audits.logs[0]?.category).toBe("security");

      const cleared = await client.clearAuditLogs("987654");
      expect(cleared).toBe(1);

      const restoreCall = calls.find((c) => c.url.endsWith("/api/checkpoints/cp-1/restore"));
      expect(restoreCall?.headers["X-SapBot-Admin-Pin"]).toBe("987654");

      const auditQueryCall = calls.find((c) => c.url.includes("category=security"));
      expect(auditQueryCall).toBeTruthy();

      const clearCall = calls.find((c) => c.url.endsWith("/api/audit-logs") && c.method === "DELETE");
      expect(clearCall?.headers["X-SapBot-Admin-Pin"]).toBe("987654");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("wires DM Quote-Reply, CheckpointsModal, checkpoint.updated WS sync, and Settings AuditLogSection", () => {
    const mobileRoot = path.resolve(import.meta.dirname, "../..");
    const chatScreen = readFileSync(path.join(mobileRoot, "app/chat/[agentId].tsx"), "utf8");
    const composer = readFileSync(path.join(mobileRoot, "src/components/chat/ChatComposer.tsx"), "utf8");
    const bubble = readFileSync(path.join(mobileRoot, "src/components/chat/ChatMessageBubble.tsx"), "utf8");
    const modals = readFileSync(path.join(mobileRoot, "src/components/chat/ChatModals.tsx"), "utf8");
    const settingsScreen = readFileSync(path.join(mobileRoot, "app/settings.tsx"), "utf8");
    const auditSection = readFileSync(
      path.join(mobileRoot, "src/components/settings/AuditLogSection.tsx"),
      "utf8",
    );

    expect(chatScreen).toContain("buildQuotedMessagePrompt");
    expect(chatScreen).toContain('event.type === "checkpoint.updated"');
    expect(chatScreen).toContain("<CheckpointsModal");
    expect(chatScreen).toContain("useChatApprovals(");
    expect(chatScreen).toContain("onRestoreCheckpoint={handleRequestRestoreCheckpoint}");
    expect(chatScreen).toContain("onResolve={handleResolveChatInteraction}");
    expect(composer).toContain("quoteReplyBar");
    expect(bubble).toContain("CheckpointDiffCard");
    expect(bubble).toContain("chatQuoteBtn");
    expect(modals).toContain("export function CheckpointDiffCard");
    expect(modals).toContain("export function CheckpointsModal");
    expect(modals).toContain("checkpointUndoBtn");
    expect(modals).toContain("chatQuoteReplyAction");
    expect(settingsScreen).toContain("<AuditLogSection");
    expect(auditSection).toContain("BiometricRemotePinButton");
    expect(auditSection).toContain("clearAuditLogs");
  });
});
