import { afterEach, describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  encodeRemoteDesktopBinaryFrameFromBytes,
  encodeRemoteDesktopVideoFrame,
  type RemoteDesktopFrame,
  type RemoteDesktopVideoPacket,
} from "@sapbot/contracts";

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

describe("Wave 11D — Mobile Inline PDF/Video & High-FPS Remote Desktop H.264", () => {
  afterEach(() => {
    mockPlatform.OS = "ios";
  });

  it("detects PDF attachments accurately across MIME types, extensions, and query strings", async () => {
    const { isPdfAttachment } = await import("../utils/chatHelpers");

    expect(isPdfAttachment("report.pdf")).toBe(true);
    expect(isPdfAttachment("invoice.PDF?download=1")).toBe(true);
    expect(isPdfAttachment("file", "application/pdf")).toBe(true);
    expect(isPdfAttachment(null, null, "workspace/docs/spec.pdf")).toBe(true);
    expect(isPdfAttachment("notes.md", "text/markdown")).toBe(false);
    expect(isPdfAttachment("demo.mp4", "video/mp4")).toBe(false);
  });

  it("parses Annex-B SPS headers into AVC codec strings and ships WebCodecs fallback HTML", async () => {
    const { extractAvcCodecFromAnnexB, REMOTE_DESKTOP_H264_PLAYER_HTML } = await import(
      "../components/remote-desktop/h264DecoderHtml"
    );

    const sps4Byte = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xc0, 0x29, 0xda]);
    expect(extractAvcCodecFromAnnexB(sps4Byte)).toBe("avc1.42c029");

    const sps3Byte = new Uint8Array([0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x1f, 0xac]);
    expect(extractAvcCodecFromAnnexB(sps3Byte)).toBe("avc1.64001f");

    const nonSps = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21]);
    expect(extractAvcCodecFromAnnexB(nonSps)).toBeNull();

    expect(REMOTE_DESKTOP_H264_PLAYER_HTML).toContain("VideoDecoder");
    expect(REMOTE_DESKTOP_H264_PLAYER_HTML).toContain("EncodedVideoChunk");
    expect(REMOTE_DESKTOP_H264_PLAYER_HTML).toContain("__sapbotH264Push");
    expect(REMOTE_DESKTOP_H264_PLAYER_HTML).toContain("unsupported");
  });

  it("connectRemoteDesktopStream requests encoding=h264 and decodes SBVD H.264 & SBRD JPEG binary frames", async () => {
    const { SapBotMobileClient } = await import("../client");
    const origFetch = globalThis.fetch;
    const origWs = globalThis.WebSocket;

    const sockets: FakeSocket[] = [];
    class FakeSocket {
      url: string;
      readyState = 1;
      binaryType = "blob";
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onclose: ((ev: { code: number; reason: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      sent: string[] = [];

      constructor(url: string) {
        this.url = url;
        sockets.push(this);
        queueMicrotask(() => {
          this.onopen?.();
        });
      }

      send(data: string) {
        this.sent.push(data);
      }

      close() {
        this.readyState = 3;
      }
    }

    globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ticket: "ticket-rd-1" }), {
        status: 200,
      })) as unknown as typeof fetch;

    try {
      const client = new SapBotMobileClient({
        id: "host-1",
        name: "VPS",
        url: "https://sapbot.example.ts.net",
        token: "tok-rd",
      });

      const videoPackets: RemoteDesktopVideoPacket[] = [];
      const jpegFrames: RemoteDesktopFrame[] = [];

      const handle = client.connectRemoteDesktopStream(
        {
          sessionId: "sess-1",
          displayId: "main",
          fps: 15,
          maxWidth: 1080,
          encoding: "h264",
        },
        {
          onFrame: (f) => jpegFrames.push(f),
          onVideoPacket: (pkt) => videoPackets.push(pkt),
        },
      );

      for (let i = 0; i < 10 && sockets.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(sockets).toHaveLength(1);
      const ws = sockets[0];
      expect(ws).toBeDefined();
      if (!ws) throw new Error("Expected FakeSocket instance");

      const parsed = new URL(ws.url);
      expect(parsed.pathname).toBe("/ws/remote-desktop");
      expect(parsed.searchParams.get("encoding")).toBe("h264");
      expect(parsed.searchParams.get("fps")).toBe("15");

      const h264Packet = encodeRemoteDesktopVideoFrame(
        {
          codec: "h264",
          keyframe: true,
          seq: 1,
          displayId: "main",
          width: 1280,
          height: 720,
          timestamp: "2026-12-14T12:00:00.000Z",
        },
        new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xc0, 0x29]),
      );
      ws.onmessage?.({ data: h264Packet });

      expect(videoPackets).toHaveLength(1);
      expect(videoPackets[0]?.meta.codec).toBe("h264");
      expect(videoPackets[0]?.meta.keyframe).toBe(true);
      expect(videoPackets[0]?.meta.width).toBe(1280);

      const jpegPacket = encodeRemoteDesktopBinaryFrameFromBytes(
        { displayId: "main", width: 800, height: 600, timestamp: "2026-12-14T12:00:01.000Z" },
        new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      );
      ws.onmessage?.({ data: jpegPacket });
      expect(jpegFrames).toHaveLength(1);
      expect(jpegFrames[0]?.width).toBe(800);

      handle.close();
    } finally {
      globalThis.fetch = origFetch;
      globalThis.WebSocket = origWs;
    }
  });

  it("keeps EN/ID i18n parity and wires expo-video, PDF viewer, and H.264 stream across mobile", async () => {
    const { MOBILE_DICTIONARIES } = await import("../i18n");
    expect(Object.keys(MOBILE_DICTIONARIES.en).sort()).toEqual(Object.keys(MOBILE_DICTIONARIES.id).sort());

    const appJson = readFileSync(path.join(import.meta.dir, "../../app.json"), "utf8");
    expect(appJson).toContain('"expo-video"');

    const nativeVideoSrc = readFileSync(
      path.join(import.meta.dir, "../components/chat/NativeInlineVideoPlayer.native.tsx"),
      "utf8",
    );
    expect(nativeVideoSrc).toContain("useVideoPlayer");
    expect(nativeVideoSrc).toContain("VideoView");

    const nativePdfSrc = readFileSync(
      path.join(import.meta.dir, "../components/chat/MobilePdfAttachmentCard.native.tsx"),
      "utf8",
    );
    expect(nativePdfSrc).toContain("WebView");
    expect(nativePdfSrc).toContain("allowingReadAccessToURL");

    const previewModalsSrc = readFileSync(
      path.join(import.meta.dir, "../components/chat/ChatSearchAndPreviewModals.tsx"),
      "utf8",
    );
    expect(previewModalsSrc).toContain("MobilePdfAttachmentCard");

    const channelsSrc = readFileSync(
      path.join(import.meta.dir, "../components/agents/ChannelsTabView.tsx"),
      "utf8",
    );
    expect(channelsSrc).toContain("MobilePdfAttachmentCard");

    const rdHookSrc = readFileSync(path.join(import.meta.dir, "../hooks/useRemoteDesktopSession.ts"), "utf8");
    expect(rdHookSrc).toContain('encoding: preferJpegFallbackRef.current ? "binary" : "h264"');
    expect(rdHookSrc).toContain("reportH264Unsupported");
  });
});
