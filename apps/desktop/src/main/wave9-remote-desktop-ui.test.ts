import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  encodeRemoteDesktopBinaryFrame,
  encodeRemoteDesktopVideoFrame,
  type RemoteDesktopInput,
} from "@sapbot/contracts";
import { SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "@sapbot/core";
import type { RemoteDesktopStreamStateEvent, RemoteDesktopVideoPacketEvent } from "../shared/desktop-api";
import { RemoteDesktopInputCoalescer } from "../shared/remote-desktop-input";
import { DesktopRemoteManager } from "./remote-manager";

describe("RemoteDesktopInputCoalescer", () => {
  it("batches rapid printable keystrokes while flushing in strict order before discrete actions", async () => {
    const dispatched: RemoteDesktopInput[] = [];
    const coalescer = new RemoteDesktopInputCoalescer({
      typeBatchMs: 25,
      dragCoalesceMs: 30,
      onDispatch: (p) => dispatched.push(p),
    });

    coalescer.enqueueType("h");
    coalescer.enqueueType("a");
    coalescer.enqueueType("l");
    coalescer.enqueueType("o");
    assert.equal(dispatched.length, 0);

    // Pressing Enter immediately flushes buffered "halo" before Return
    coalescer.dispatchImmediate({ type: "keyboard", action: "press_keys", keys: ["enter"] });
    assert.equal(dispatched.length, 2);
    assert.deepEqual(dispatched[0], { type: "keyboard", action: "type", text: "halo" });
    assert.deepEqual(dispatched[1], { type: "keyboard", action: "press_keys", keys: ["enter"] });

    // Timer flush works too
    coalescer.enqueueType("ok");
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(dispatched.length, 3);
    assert.deepEqual(dispatched[2], { type: "keyboard", action: "type", text: "ok" });
    coalescer.dispose();
  });

  it("coalesces rapid mouse drags to latest coordinates and flushes before mouse_up", () => {
    const dispatched: RemoteDesktopInput[] = [];
    const coalescer = new RemoteDesktopInputCoalescer({
      typeBatchMs: 20,
      dragCoalesceMs: 100,
      onDispatch: (p) => dispatched.push(p),
    });

    // First drag fires immediately
    coalescer.enqueueDrag({ nx: 0.1, ny: 0.1, displayId: "main" });
    // Subsequent rapid drags within 100ms window overwrite pending target
    coalescer.enqueueDrag({ nx: 0.3, ny: 0.3, displayId: "main" });
    coalescer.enqueueDrag({ nx: 0.6, ny: 0.8, displayId: "main" });

    assert.equal(dispatched.length, 1);

    // Releasing mouse button flushes final 0.6,0.8 drag first, then mouse_up
    coalescer.dispatchImmediate({ type: "mouse", action: "mouse_up", displayId: "main", nx: 0.6, ny: 0.8 });
    assert.equal(dispatched.length, 3);
    assert.deepEqual(dispatched[1], {
      type: "mouse",
      action: "mouse_drag",
      displayId: "main",
      nx: 0.6,
      ny: 0.8,
    });
    assert.deepEqual(dispatched[2], {
      type: "mouse",
      action: "mouse_up",
      displayId: "main",
      nx: 0.6,
      ny: 0.8,
    });
    coalescer.dispose();
  });
});

describe("Wave 9C: Zero-Base64 H.264 & JPEG video packet routing", () => {
  it("requests encoding=h264 when specified, routes SBVD & SBRD payloads without Base64 conversion, and reports pong RTT", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-wave9c-rm-"));
    const OriginalWebSocket = globalThis.WebSocket;
    const srv = http.createServer((req, res) => {
      if (req.url === "/api/descriptor" || req.url === "/api/environment") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            environmentId: "env-wave9c-1",
            name: "Wave9C VPS",
            mode: "vps",
            platform: "linux",
            version: "0.6.2",
            authConfigured: true,
          }),
        );
        return;
      }
      if (req.url === "/api/auth/ws-ticket") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ticket: "tkt-wave9c-1" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
    const addr = srv.address();
    assert.ok(addr && typeof addr === "object");

    class MockWs {
      static OPEN = 1;
      static instances: MockWs[] = [];
      readonly url: string;
      binaryType = "blob";
      readyState = 1;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number; reason: string }) => void) | null = null;
      constructor(url: string) {
        this.url = url;
        MockWs.instances.push(this);
        queueMicrotask(() => this.onopen?.());
      }
      send(data: unknown): void {
        if (typeof data === "string" && data.includes('"type":"auth"')) {
          queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: "auth.ok" }) }));
        }
      }
      close(): void {
        this.readyState = 3;
      }
    }
    globalThis.WebSocket = MockWs as unknown as typeof WebSocket;

    writeFileSync(
      path.join(dir, "remote-servers.json"),
      JSON.stringify({
        activeServerId: "srv-wave9c",
        profiles: [
          {
            id: "srv-wave9c",
            name: "Wave9C VPS",
            url: `http://127.0.0.1:${addr.port}`,
            environmentId: "env-wave9c-1",
            mode: "vps",
            tokenPlain: "tok-wave9c",
            fallbackUrls: [],
            routeMode: "auto",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
      "utf8",
    );

    const db = new SapBotDatabase(path.join(dir, "local.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(dir),
      routinePollMs: 0,
    });
    const mgr = new DesktopRemoteManager(dir, orchestrator);

    const packets: RemoteDesktopVideoPacketEvent[] = [];
    const states: RemoteDesktopStreamStateEvent[] = [];
    const offVideo = mgr.onRemoteDesktopVideoPacket((pkt) => packets.push(pkt));
    const offState = mgr.onRemoteDesktopState((ev) => states.push(ev));

    try {
      await mgr.activateServer("srv-wave9c");
      await mgr.startRemoteDesktopStream({
        sessionId: "sess-w9c",
        displayId: "main",
        fps: 15,
        maxWidth: 1280,
        encoding: "h264",
        target: "host",
      });

      let rdWs: MockWs | undefined;
      for (let i = 0; i < 40; i += 1) {
        rdWs = MockWs.instances.find((w) => w.url.includes("/ws/remote-desktop"));
        if (rdWs && states.some((s) => s.state === "connected")) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.ok(rdWs);
      const parsed = new URL(rdWs.url);
      assert.equal(parsed.searchParams.get("encoding"), "h264");

      const h264Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x65, 0x88]);
      rdWs.onmessage?.({
        data: encodeRemoteDesktopVideoFrame(
          {
            codec: "h264",
            keyframe: true,
            seq: 1,
            displayId: "main",
            width: 1280,
            height: 800,
            timestamp: "2026-12-13T00:00:00.000Z",
          },
          h264Bytes,
        ),
      });

      // Fallback SBRD binary JPEG also routes directly to VideoPacket when encoding=h264
      const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
      rdWs.onmessage?.({
        data: encodeRemoteDesktopBinaryFrame({
          displayId: "main",
          width: 1280,
          height: 800,
          timestamp: "2026-12-13T00:00:01.000Z",
          imageBase64: Buffer.from(jpegBytes).toString("base64"),
          byteLength: jpegBytes.byteLength,
        }),
      });

      rdWs.onmessage?.({ data: "pong" });

      assert.equal(packets.length, 2);
      assert.equal(packets[0]?.codec, "h264");
      assert.deepEqual(packets[0]?.payload, h264Bytes);
      assert.equal(packets[1]?.codec, "jpeg");
      assert.deepEqual(packets[1]?.payload, jpegBytes);
      assert.ok(states.some((s) => typeof s.rttMs === "number" && s.rttMs >= 1));
    } finally {
      offVideo();
      offState();
      await mgr.stopRemoteDesktopStream().catch(() => {});
      globalThis.WebSocket = OriginalWebSocket;
      orchestrator.dispose();
      db.close();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  });
});
