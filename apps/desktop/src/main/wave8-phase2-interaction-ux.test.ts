import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import type { InteractionRequest, Thread } from "@sapbot/contracts";
import {
  isLoopbackHttpUrl,
  mergeAgentPendingInteractions,
  partitionAgentChatInteractions,
  resolveRemoteOAuthRedirectUri,
} from "../shared/interaction-ux.js";

function makeConnectReq(overrides: Partial<Extract<InteractionRequest, { kind: "connect_service" }>> = {}) {
  return {
    id: overrides.id ?? "int-1",
    kind: "connect_service" as const,
    agentId: overrides.agentId ?? "agent-smm",
    threadId: overrides.threadId ?? "ephemeral-123",
    ...(overrides.channelId ? { channelId: overrides.channelId } : {}),
    messageId: overrides.messageId ?? "msg-1",
    status: overrides.status ?? ("pending" as const),
    serviceKind: overrides.serviceKind ?? ("google_workspace" as const),
    title: overrides.title ?? "Connect Google Workspace",
    description: "",
    configured: false,
    requiredKeys: [],
    allowManualToken: false,
    createdAt: "2026-12-11T10:00:00.000Z",
  };
}

describe("Wave 8 Phase 2 — Desktop Interaction UX & Remote VPS OAuth", () => {
  it("rewrites default loopback OAuth redirectUri to VPS public callback URL when remote", () => {
    assert.equal(isLoopbackHttpUrl("http://127.0.0.1:43820/oauth/callback"), true);
    assert.equal(isLoopbackHttpUrl("http://localhost:43821/oauth/callback"), true);
    assert.equal(isLoopbackHttpUrl("https://vps.example.com"), false);

    assert.equal(
      resolveRemoteOAuthRedirectUri({
        providedRedirectUri: "http://127.0.0.1:43820/oauth/callback",
        remoteServerUrl: "https://vps.example.com/",
        callbackPath: "/api/connectors/oauth/callback",
      }),
      "https://vps.example.com/api/connectors/oauth/callback",
    );

    assert.equal(
      resolveRemoteOAuthRedirectUri({
        providedRedirectUri: "https://custom.oauth.example.com/callback",
        remoteServerUrl: "https://vps.example.com",
        callbackPath: "/api/connectors/oauth/callback",
      }),
      "https://custom.oauth.example.com/callback",
    );

    assert.equal(
      resolveRemoteOAuthRedirectUri({
        providedRedirectUri: "http://127.0.0.1:43820/oauth/callback",
        remoteServerUrl: "http://127.0.0.1:43110",
        callbackPath: "/api/connectors/oauth/callback",
      }),
      "http://127.0.0.1:43820/oauth/callback",
    );

    // Non-HTTPS LAN/IP remote URLs must NOT be rewritten into invalid non-HTTPS OAuth 2.1 redirect URIs
    assert.equal(
      resolveRemoteOAuthRedirectUri({
        providedRedirectUri: "http://127.0.0.1:43820/oauth/callback",
        remoteServerUrl: "http://192.168.1.50:4820",
        callbackPath: "/api/connectors/oauth/callback",
      }),
      "http://127.0.0.1:43820/oauth/callback",
    );
  });

  it("merges per-agent pending interactions without wiping other agents", () => {
    const otherAgentReq = makeConnectReq({ id: "int-other", agentId: "agent-researcher" });
    const staleSmmReq = makeConnectReq({ id: "int-stale", agentId: "agent-smm" });
    const freshSmmReq = makeConnectReq({ id: "int-fresh", agentId: "agent-smm" });

    const merged = mergeAgentPendingInteractions([otherAgentReq, staleSmmReq], "agent-smm", [freshSmmReq]);
    assert.deepEqual(
      merged.map((item) => item.id),
      ["int-other", "int-fresh"],
    );
  });

  it("partitions ephemeral, regular-thread, and channel interactions so none disappear in chat", () => {
    const threads: Thread[] = [
      {
        id: "t-main",
        agentId: "agent-smm",
        title: "Main Thread",
        parentThreadId: null,
        compactedSummary: "",
        tokenCount: 0,
        contextLimit: 200_000,
        isHidden: false,
        isPinned: false,
        createdAt: "2026-12-11T09:00:00.000Z",
        updatedAt: "2026-12-11T09:00:00.000Z",
      },
    ];
    const direct = makeConnectReq({ id: "int-direct", threadId: "t-main" });
    const ephemeral = makeConnectReq({ id: "int-ephemeral", threadId: "ephemeral-abc" });
    const channel = makeConnectReq({
      id: "int-channel",
      threadId: "ephemeral-chan",
      channelId: "ch-growth",
    });

    const result = partitionAgentChatInteractions({
      interactions: [direct, ephemeral, channel],
      agentId: "agent-smm",
      selectedThreadId: "t-main",
      threads,
    });

    assert.deepEqual(
      result.directInteractions.map((i) => i.id),
      ["int-direct"],
    );
    assert.deepEqual(
      result.fallbackAgentInteractions.map((i) => i.id),
      ["int-ephemeral"],
    );
    assert.deepEqual(
      result.channelRedirectInteractions.map((i) => i.id),
      ["int-channel"],
    );
  });

  it("keeps InteractionCards wired inside ChannelWorkspaceView and HudOverlayViews", () => {
    const rendererDir = path.resolve(import.meta.dirname, "..", "renderer", "src");
    const channelView = readFileSync(
      path.join(rendererDir, "components", "ChannelWorkspaceView.tsx"),
      "utf8",
    );
    const voiceHud = readFileSync(path.join(rendererDir, "components", "HudOverlayViews.tsx"), "utf8");
    const streamHook = readFileSync(path.join(rendererDir, "hooks", "useWorkspaceStream.ts"), "utf8");

    assert.match(channelView, /<InteractionCards/);
    assert.match(channelView, /item\.channelId === channel\.id/);
    assert.match(voiceHud, /<InteractionCards/);
    assert.match(voiceHud, /listInteractions\(\)/);
    assert.match(streamHook, /mergeAgentPendingInteractions/);
    assert.doesNotMatch(streamHook, /if\s*\(!selectedAgentId\)\s*\{[^}]*setPendingInteractions\(\[\]\)/s);
  });
});
