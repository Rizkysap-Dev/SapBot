import { afterEach, describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const mockPlatform = { OS: "ios" as "ios" | "android" | "web" };

mock.module("react-native", () => ({
  Platform: mockPlatform,
  Alert: { alert: () => {} },
  useColorScheme: () => "dark",
}));

mock.module("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));

const mobileRoot = path.resolve(import.meta.dir, "../..");

function readMobileFile(relPath: string): string {
  return readFileSync(path.join(mobileRoot, relPath), "utf8");
}

describe("Wave 13D — Mobile Stability, Android Sharing & Feature Parity", () => {
  afterEach(() => {
    mockPlatform.OS = "ios";
  });

  it("13D-1 & 13D-7: keeps all hooks above early returns in chat/[agentId].tsx and merges streaming deltas safely", () => {
    const src = readMobileFile("app/chat/[agentId].tsx");
    const firstEarlyReturn = src.indexOf("if (booting) {");
    expect(firstEarlyReturn).toBeGreaterThan(0);

    const quoteCallbackPos = src.indexOf("const handleSelectQuoteReply = useCallback");
    const checkpointsMapPos = src.indexOf("const checkpointsByMessageId = useMemo");
    const nonEmptyCountPos = src.indexOf("const nonEmptyCheckpointsCount = useMemo");

    expect(quoteCallbackPos).toBeGreaterThan(0);
    expect(quoteCallbackPos).toBeLessThan(firstEarlyReturn);
    expect(checkpointsMapPos).toBeGreaterThan(0);
    expect(checkpointsMapPos).toBeLessThan(firstEarlyReturn);
    expect(nonEmptyCountPos).toBeGreaterThan(0);
    expect(nonEmptyCountPos).toBeLessThan(firstEarlyReturn);

    // 13D-7 guards against overwriting longer streaming messages and stale reconnect fetches
    expect(src).toContain("mergeIncomingMessages");
    expect(src).toContain("lastSyncedEpochRef");
    expect(src).toContain("loadSeqRef");
    expect(src).toContain("detachedWindowRef");
  });

  it("13D-2: uses expo-sharing for binary/PDF sharing on iOS & Android with picker guard and temp cleanup", () => {
    const pkg = JSON.parse(readMobileFile("package.json")) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies?.["expo-sharing"]).toBeDefined();

    const pdfCard = readMobileFile("src/components/chat/MobilePdfAttachmentCard.native.tsx");
    expect(pdfCard).toContain("expo-sharing");
    expect(pdfCard).toContain("Sharing.shareAsync");
    expect(pdfCard).toContain("runWithPickerGuard");

    const chatAttach = readMobileFile("src/hooks/useChatAttachments.ts");
    expect(chatAttach).toContain("expo-sharing");
    expect(chatAttach).toContain("Sharing.shareAsync");
    expect(chatAttach).toContain("runWithPickerGuard");
    expect(chatAttach).toContain(".delete()");

    const channelsPreview = readMobileFile("src/hooks/useChannelFilePreview.ts");
    expect(channelsPreview).toContain("expo-sharing");
    expect(channelsPreview).toContain("Sharing.shareAsync");
    expect(channelsPreview).toContain("runWithPickerGuard");
    expect(channelsPreview).toContain(".delete()");
  });

  it("13D-3: prevents language changes from re-locking AppPinLockGate or reconnecting HostContext WebSocket", () => {
    const pinGate = readMobileFile("src/components/AppPinLockGate.tsx");
    expect(pinGate).toContain("stringsRef");
    expect(pinGate).toMatch(/useEffect\(\(\)\s*=>\s*\{[\s\S]*?isAppPinEnabled\(\)[\s\S]*?\},\s*\[\]\);/);

    const hostCtx = readMobileFile("src/context/HostContext.tsx");
    expect(hostCtx).toContain("languageRef");
    const wsStart = hostCtx.indexOf("disconnect = client.connectWebSocket(");
    expect(wsStart).toBeGreaterThan(0);
    const wsEffectTail = hostCtx.slice(wsStart, hostCtx.indexOf("]);", wsStart) + 3);
    expect(wsEffectTail).not.toMatch(/\[[^\]]*\blanguage\b[^\]]*\]\);$/);
  });

  it("13D-4: decouples OAuth polling state from manual submit/cancel in MobileConnectServiceCard", () => {
    const src = readMobileFile("src/components/MobileConnectServiceCard.tsx");
    expect(src).toContain("pollingFlow");
    expect(src).toContain("submittingManual");
    expect(src).toContain("pollGenRef");
    expect(src).toContain("strings.mcpOAuthTimeout");
  });

  it("13D-5: passes HTTPS baseUrl to native Remote Desktop H.264 WebView so WebCodecs VideoDecoder runs in SecureContext", () => {
    const src = readMobileFile("src/components/remote-desktop/RemoteDesktopH264Surface.native.tsx");
    expect(src).toContain('baseUrl: "https://localhost"');
  });

  it("13D-6: wires Admin PIN/Biometric, OAuth cancel/unmount safety, disconnect & Google/LinkedIn controls in McpConnectorsSection", () => {
    const src = readMobileFile("src/components/settings/McpConnectorsSection.tsx");
    expect(src).toContain("BiometricRemotePinButton");
    expect(src).toContain("mountedRef");
    expect(src).toContain("oauthPollGenRef");
    expect(src).toContain("deleteMcpServer");
    expect(src).toContain("disconnectMcpOAuth");
    expect(src).toContain("disconnectGitHubConnector");
    expect(src).toContain("disconnectBitwarden");
    expect(src).toContain("configureGoogleWorkspace");
    expect(src).toContain("configureLinkedIn");
  });

  it("13D-8 & 13D-10: supports live channel status/streaming, channel controls, and agent management on mobile client", async () => {
    const { SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers: Record<string, string> = {};
      if (init?.headers && typeof init.headers === "object" && !Array.isArray(init.headers)) {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          headers[k.toLowerCase()] = String(v);
        }
      }
      calls.push({
        url,
        method: init?.method ?? "GET",
        headers,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(JSON.stringify({ ok: true, deleted: true, cancelledRuns: 1 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    try {
      const client = new SapBotMobileClient({
        id: "host-13d",
        name: "VPS",
        url: "https://sapbot.example.ts.net",
        token: "tok-13d",
      });

      await client.deleteAgent("agent-1", "123456");
      await client.deleteMcpServer("srv-1", "123456");
      await client.disconnectMcpOAuth("srv-1", "123456");
      await client.disconnectGitHubConnector("123456");
      await client.disconnectBitwarden("123456");
      await client.stopChannelDispatch("ch-1");
      await client.clearChannelHistory("ch-1", "123456");
      await client.compactChannel("ch-1");

      expect(
        calls.some(
          (c) =>
            c.method === "DELETE" &&
            c.url.endsWith("/api/agents/agent-1") &&
            c.headers["x-sapbot-admin-pin"] === "123456",
        ),
      ).toBe(true);
      expect(
        calls.some(
          (c) =>
            c.method === "DELETE" &&
            c.url.endsWith("/api/mcp/servers/srv-1") &&
            c.headers["x-sapbot-admin-pin"] === "123456",
        ),
      ).toBe(true);
      expect(
        calls.some((c) => c.method === "POST" && c.url.endsWith("/api/mcp/servers/srv-1/oauth/disconnect")),
      ).toBe(true);
      expect(
        calls.some((c) => c.method === "POST" && c.url.endsWith("/api/connectors/github/disconnect")),
      ).toBe(true);
      expect(
        calls.some((c) => c.method === "POST" && c.url.endsWith("/api/connectors/bitwarden/disconnect")),
      ).toBe(true);
      expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/channels/ch-1/stop"))).toBe(true);
      expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/channels/ch-1/clear"))).toBe(true);
      expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/channels/ch-1/compact"))).toBe(
        true,
      );
    } finally {
      globalThis.fetch = origFetch;
    }

    const agentsSrc = readMobileFile("app/agents.tsx");
    expect(agentsSrc).toContain("channel.agent.status");
    expect(agentsSrc).toContain("channel.agent.delta");
    expect(agentsSrc).toContain("activeAgentId");

    const channelsSrc = readMobileFile("src/components/agents/ChannelsTabView.tsx");
    expect(channelsSrc).toContain("stopChannelDispatch");
    expect(channelsSrc).toContain("clearChannelHistory");
    expect(channelsSrc).toContain("compactChannel");
  });

  it("13D-9: coordinates meeting recording with setChatVoiceActive, unmount cleanup, and size/duration guards", () => {
    const src = readMobileFile("src/components/settings/EstopAndMeetingsSection.tsx");
    expect(src).toContain("setChatVoiceActive(recording || summarizing)");
    expect(src).toContain("MAX_MEETING_DURATION_MS");
    expect(src).toContain("MAX_MEETING_AUDIO_BYTES");
    expect(src).toContain("allowsRecording: false");
    expect(src).toContain("new ExpoFile(uri).delete()");
  });

  it("13D-10: fixes Mermaid streaming auto-switch + LR arrow + Android font, Biometric picker guard, and EN/ID localization", async () => {
    const mermaid = readMobileFile("src/components/chat/MermaidBlockView.tsx");
    expect(mermaid).toContain("prevStreamingRef");
    expect(mermaid).toContain("arrowHead");
    expect(mermaid).toContain('Platform.OS === "android" ? "monospace" : "Menlo"');

    const bio = readMobileFile("src/components/BiometricRemotePinButton.tsx");
    expect(bio).toContain("useOptionalAppPinLock");
    expect(bio).toContain("runWithPickerGuard");

    const sheet = readMobileFile("src/components/KeyboardSheetModal.tsx");
    expect(sheet).toContain("strings.closePanel");
    expect(sheet).not.toContain('accessibilityLabel="Tutup panel"');

    const pinSec = readMobileFile("src/components/settings/PinSecuritySection.tsx");
    expect(pinSec).not.toContain("Simpan Host Personality");
    expect(pinSec).not.toContain("Gagal mengubah biometrik.");

    const { getMobileStrings } = await import("../i18n");
    const en = getMobileStrings("en");
    const id = getMobileStrings("id");
    expect(en.closePanel).toBe("Close panel");
    expect(id.closePanel).toBe("Tutup panel");
    expect(en.settingsHostPersonalitySaveBtn).toBe("Save Host Personality");
    expect(id.settingsHostPersonalitySaveBtn).toBe("Simpan Host Personality");
  });
});
