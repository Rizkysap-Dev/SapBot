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

describe("Wave 10C — Mobile markdown/video parity, biometrics, lock grace & i18n", () => {
  afterEach(() => {
    mockPlatform.OS = "ios";
    memStore.clear();
  });

  it("decodes .md and text files even when server returns application/octet-stream on ?download=1", async () => {
    const { SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("notes.md")) {
        return new Response("# Hello Report\n\n- **Done**", {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        });
      }
      if (url.includes("binary.md")) {
        return new Response(new Uint8Array([0x00, 0x01, 0x02, 0x03]), {
          status: 200,
          headers: { "Content-Type": "application/octet-stream" },
        });
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        status: 200,
        headers: { "Content-Type": "video/mp4" },
      });
    }) as typeof fetch;

    try {
      const client = new SapBotMobileClient({ url: "https://vps.example.com", token: "tok-1" });
      const md = await client.readMediaTextPreview("/tmp/notes.md");
      expect(md.content).toBe("# Hello Report\n\n- **Done**");
      expect(md.contentType).toContain("markdown");

      const nulBlocked = await client.readMediaTextPreview("/tmp/binary.md");
      expect(nulBlocked.content).toBe("");

      const video = await client.readMediaTextPreview("/tmp/demo.mp4");
      expect(video.content).toBe("");
      expect(video.contentType).toBe("video/mp4");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("identifies markdown and video attachments consistently", async () => {
    const { isMarkdownFile, isVideoAttachment } = await import("../utils/markdownParser");

    expect(isMarkdownFile("report.md")).toBe(true);
    expect(isMarkdownFile("guide.MARKDOWN")).toBe(true);
    expect(isMarkdownFile("doc.txt", "text/markdown; charset=utf-8")).toBe(true);
    expect(isMarkdownFile("image.png", "image/png")).toBe(false);

    expect(isVideoAttachment("clip.mp4")).toBe(true);
    expect(isVideoAttachment("screencast.MOV")).toBe(true);
    expect(isVideoAttachment("recording.webm")).toBe(true);
    expect(isVideoAttachment("blob", "video/mp4")).toBe(true);
    expect(isVideoAttachment("notes.md", "text/markdown")).toBe(false);
  });

  it("wires BiometricRemotePinButton, OAuth lock grace, and full i18n keys", async () => {
    const { MOBILE_DICTIONARIES } = await import("../i18n");
    const enKeys = Object.keys(MOBILE_DICTIONARIES.en).sort();
    const idKeys = Object.keys(MOBILE_DICTIONARIES.id).sort();
    expect(enKeys).toEqual(idKeys);
    expect(MOBILE_DICTIONARIES.en.chatMarkdownViewRendered).toBe("Formatted");
    expect(MOBILE_DICTIONARIES.id.chatMarkdownViewRaw).toBe("Teks Mentah");
    expect(MOBILE_DICTIONARIES.en.chatVideoOpenBtn).toBe("Play / Open Video");
    expect(MOBILE_DICTIONARIES.id.chatVideoOpenBtn).toBe("Putar / Buka Video");

    const srcRoot = path.resolve(import.meta.dirname, "..");
    const appRoot = path.resolve(import.meta.dirname, "../../app");

    for (const relPath of [
      "components/agents/RoutineEditorModal.tsx",
      "components/agents/WorkflowEditorModal.tsx",
    ]) {
      const code = readFileSync(path.join(srcRoot, relPath), "utf8");
      expect(code).toContain("BiometricRemotePinButton");
    }
    for (const modal of ["CreateChannelModal", "CreateAgentModal"]) {
      const code = readFileSync(path.join(srcRoot, "components/agents", `${modal}.tsx`), "utf8");
      expect(code).toContain("useCreationAction");
    }
    expect(readFileSync(path.join(srcRoot, "components/GlobalAdminUnlockModal.tsx"), "utf8")).toContain(
      "unlockBiometricAdminPin",
    );
    const rdScreen = readFileSync(path.join(appRoot, "remote-desktop.tsx"), "utf8");
    expect(rdScreen).toContain("requestAdminUnlock");
    expect(rdScreen).not.toContain("BiometricRemotePinButton");
    expect(rdScreen).not.toContain("AdminPinPromptSheet");

    const mcpSection = readFileSync(
      path.join(srcRoot, "components/settings/McpConnectorsSection.tsx"),
      "utf8",
    );
    expect(mcpSection).toContain("useI18n");
    expect(mcpSection).toContain("runWithExternalAuthGuard");

    const connectCard = readFileSync(path.join(srcRoot, "components/MobileConnectServiceCard.tsx"), "utf8");
    expect(connectCard).toContain("runWithExternalAuthGuard");
  });
});
