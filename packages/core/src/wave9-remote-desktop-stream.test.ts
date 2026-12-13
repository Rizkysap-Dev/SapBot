import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, it } from "node:test";
import {
  decodeRemoteDesktopBinaryFrame,
  decodeRemoteDesktopVideoFrame,
  encodeRemoteDesktopBinaryFrameFromBytes,
  encodeRemoteDesktopVideoFrame,
  isRemoteDesktopBinaryFrame,
  isRemoteDesktopVideoFrame,
  RD_VIDEO_FRAME_MAGIC,
} from "@sapbot/contracts";
import { WebSocket } from "ws";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import {
  ComputerUseController,
  type XdotoolPipeFactory,
  type XdotoolPipeProcess,
} from "./services/computer-use.js";
import {
  AnnexBStreamParser,
  computeEvenScaledDimensions,
  fastFrameHash,
  LinuxCaptureStreamManager,
  type LinuxStreamChildFactory,
  MjpegStreamParser,
} from "./services/remote-desktop-linux-stream.js";
import { SapBotDatabase } from "./storage/database.js";
import { resolveChromiumSandboxArgs } from "./tools/network-security.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function createMockFfmpegProcess() {
  const proc = new EventEmitter() as EventEmitter & {
    stdout: PassThrough;
    stderr: PassThrough;
    killed: boolean;
    killSignals: string[];
    kill: (signal?: NodeJS.Signals | number) => boolean;
  };
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.killed = false;
  proc.killSignals = [];
  proc.kill = (signal?: NodeJS.Signals | number) => {
    proc.killed = true;
    proc.killSignals.push(String(signal ?? "SIGTERM"));
    queueMicrotask(() => {
      proc.emit("exit", 0, typeof signal === "string" ? signal : null);
    });
    return true;
  };
  return proc;
}

describe("Wave 9A: Persistent Capture & Zero-Base64 Video Framing", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("roundtrips SBVD video packets and zero-base64 SBRD frames", () => {
    const h264Payload = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x00, 0x01, 0x65, 0x88]);
    const packed = encodeRemoteDesktopVideoFrame(
      {
        codec: "h264",
        keyframe: true,
        seq: 42,
        displayId: "main",
        width: 1280,
        height: 800,
        timestamp: "2026-12-13T00:00:00.000Z",
      },
      h264Payload,
    );

    assert.equal(new TextDecoder().decode(packed.subarray(0, 4)), RD_VIDEO_FRAME_MAGIC);
    assert.equal(isRemoteDesktopVideoFrame(packed), true);
    assert.equal(isRemoteDesktopBinaryFrame(packed), false);

    const decoded = decodeRemoteDesktopVideoFrame(packed);
    assert.equal(decoded.meta.codec, "h264");
    assert.equal(decoded.meta.keyframe, true);
    assert.equal(decoded.meta.seq, 42);
    assert.equal(decoded.meta.width, 1280);
    assert.equal(decoded.meta.height, 800);
    assert.deepEqual(decoded.payload, h264Payload);

    const rawJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
    const directSbrd = encodeRemoteDesktopBinaryFrameFromBytes(
      {
        displayId: "main",
        width: 1024,
        height: 640,
        timestamp: "2026-12-13T00:00:01.000Z",
      },
      rawJpeg,
    );
    assert.equal(isRemoteDesktopBinaryFrame(directSbrd), true);
    const decodedSbrd = decodeRemoteDesktopBinaryFrame(directSbrd);
    assert.equal(decodedSbrd.byteLength, rawJpeg.byteLength);
    assert.equal(decodedSbrd.imageBase64, Buffer.from(rawJpeg).toString("base64"));
  });

  it("parses chunked MJPEG streams across arbitrary boundaries", () => {
    const parser = new MjpegStreamParser();
    const f1 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x11, 0x22, 0xff, 0xd9]);
    const f2 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x33, 0x44, 0x55, 0xff, 0xd9]);
    const stream = Buffer.concat([Buffer.from([0x00, 0x01]), f1, f2]);

    const got: Buffer[] = [];
    for (let i = 0; i < stream.length; i += 3) {
      got.push(...parser.push(stream.subarray(i, i + 3)));
    }

    assert.equal(got.length, 2);
    assert.deepEqual(got[0], f1);
    assert.deepEqual(got[1], f2);
  });

  it("parses H.264 Annex-B NAL units into Access Units with SPS+PPS attached to IDR keyframes", () => {
    const parser = new AnnexBStreamParser();
    const sps = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1e]);
    const pps = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x68, 0xce, 0x3c, 0x80]);
    const idr = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21]);
    const p1 = Buffer.from([0x00, 0x00, 0x01, 0x41, 0x9a, 0x11]);
    const p2 = Buffer.from([0x00, 0x00, 0x01, 0x41, 0x9a, 0x22]);

    const units1 = parser.push(Buffer.concat([sps, pps, idr, p1.subarray(0, 3)]));
    assert.equal(units1.length, 1);
    assert.equal(units1[0]?.keyframe, true);
    assert.deepEqual(units1[0]?.data, Buffer.concat([sps, pps, idr]));

    const units2 = parser.push(Buffer.concat([p1.subarray(3), p2]));
    assert.equal(units2.length, 1);
    assert.equal(units2[0]?.keyframe, false);
    assert.deepEqual(units2[0]?.data, p1);

    const flushed = parser.flush();
    assert.equal(flushed.length, 1);
    assert.equal(flushed[0]?.keyframe, false);
    assert.deepEqual(flushed[0]?.data, p2);
  });

  it("merges multi-slice H.264 frames (first_mb_in_slice > 0) into one Access Unit instead of doubling FPS", () => {
    const parser = new AnnexBStreamParser();
    const sps = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xc0, 0x29]);
    const pps = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x68, 0xce, 0x0f, 0xc8]);
    // Slice 1 of IDR (first_mb_in_slice=0 -> 0x88 has MSB 1), Slice 2 of same IDR (0x00 has MSB 0)
    const idrSlice1 = Buffer.from([0x00, 0x00, 0x01, 0x65, 0x88, 0x84]);
    const idrSlice2 = Buffer.from([0x00, 0x00, 0x01, 0x65, 0x00, 0x3e]);
    const nextFrameStart = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x41, 0x9a, 0x20]);

    const units = parser.push(Buffer.concat([sps, pps, idrSlice1, idrSlice2, nextFrameStart]));
    assert.equal(units.length, 1);
    assert.equal(units[0]?.keyframe, true);
    assert.deepEqual(units[0]?.data, Buffer.concat([sps, pps, idrSlice1, idrSlice2]));
  });

  it("computes even output dimensions for libx264 yuv420p and fast dirty-frame hashes", () => {
    assert.deepEqual(computeEvenScaledDimensions(1280, 800, 1025), { width: 1024, height: 640 });
    assert.deepEqual(computeEvenScaledDimensions(1280, 800, 1920), { width: 1280, height: 800 });

    const a = Uint8Array.from({ length: 128 }, (_, i) => i);
    const b = Uint8Array.from(a);
    assert.equal(fastFrameHash(a), fastFrameHash(b));
    b[64] = (b[64] ?? 0) ^ 0xff;
    assert.notEqual(fastFrameHash(a), fastFrameHash(b));
  });

  it("shares one ffmpeg stream across multiple subscribers, skips identical MJPEG frames, and cleans up on zero subscribers", () => {
    const spawned: Array<ReturnType<typeof createMockFfmpegProcess>> = [];
    const childFactory: LinuxStreamChildFactory = () => {
      const p = createMockFfmpegProcess();
      spawned.push(p);
      return p;
    };

    const manager = new LinuxCaptureStreamManager(childFactory);
    const display = {
      id: "main",
      name: "VPS X11",
      displayIndex: 1,
      width: 1280,
      height: 800,
      x: 0,
      y: 0,
      scaleFactor: 1,
      isPrimary: true,
    };

    const packetsA: number[] = [];
    const packetsB: number[] = [];
    const unsubA = manager.subscribe({
      display,
      fps: 10,
      maxWidth: 1024,
      codec: "jpeg",
      onPacket: (p) => packetsA.push(p.seq),
    });
    const unsubB = manager.subscribe({
      display,
      fps: 10,
      maxWidth: 1024,
      codec: "jpeg",
      onPacket: (p) => packetsB.push(p.seq),
    });

    assert.equal(spawned.length, 1);
    const proc = spawned[0];
    assert.ok(proc);

    const jpg1 = Buffer.from([0xff, 0xd8, 0x01, 0x02, 0x03, 0xff, 0xd9]);
    const jpg2 = Buffer.from([0xff, 0xd8, 0x09, 0x08, 0x07, 0xff, 0xd9]);
    proc.stdout.write(jpg1);
    // Identical frame immediately after should be skipped
    proc.stdout.write(jpg1);
    // Changed frame emits
    proc.stdout.write(jpg2);

    assert.equal(packetsA.length, 2);
    assert.equal(packetsB.length, 2);

    // Triggering input activity allows immediate re-emission on next frame
    manager.notifyInputActivity();
    proc.stdout.write(jpg2);
    assert.equal(packetsA.length, 3);

    unsubA();
    assert.equal(proc.killed, false);
    unsubB();
    assert.equal(proc.killed, true);
    assert.deepEqual(proc.killSignals, ["SIGTERM"]);
  });

  it("streams SBVD H.264 packets and SBRD direct JPEG packets over /ws/remote-desktop on Linux", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-wave9a-ws-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));

    const procs: Array<{ specArgs: string[]; proc: ReturnType<typeof createMockFfmpegProcess> }> = [];
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });

    // Point remoteDesktop to synthetic Linux persistent stream without triggering orchestrator mock fallback
    const internalRd = new (
      orchestrator.remoteDesktop.constructor as new (
        deps: unknown,
      ) => typeof orchestrator.remoteDesktop
    )({
      getServerSettings: () => orchestrator.getServerSettings(),
      computerUse: orchestrator.computerUse,
      platform: "linux",
      detectDisplays: async () => [
        {
          id: "main",
          name: "VPS X11",
          displayIndex: 1,
          width: 1280,
          height: 800,
          x: 0,
          y: 0,
          scaleFactor: 1,
          isPrimary: true,
        },
      ],
      linuxStreamChildFactory: (spec: { args: string[] }) => {
        const proc = createMockFfmpegProcess();
        procs.push({ specArgs: spec.args, proc });
        if (spec.args.includes("h264")) {
          const sps = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1e]);
          const pps = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x68, 0xce, 0x3c, 0x80]);
          const idr = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21]);
          const p1 = Buffer.from([0x00, 0x00, 0x01, 0x41, 0x9a, 0x11]);
          setTimeout(() => {
            if (!proc.killed) proc.stdout.write(Buffer.concat([sps, pps, idr, p1]));
          }, 25);
        } else {
          setTimeout(() => {
            if (!proc.killed) proc.stdout.write(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x42, 0xff, 0xd9]));
          }, 25);
        }
        return proc;
      },
    });
    (orchestrator as unknown as { remoteDesktop: typeof internalRd }).remoteDesktop = internalRd;

    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    bridge.setAdminPin("554433");
    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    orchestrator.updateServerSettings({
      remoteDesktopEnabled: true,
      remoteControlRequireApproval: false,
    });

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const createRes = await fetch(`${baseUrl}/api/remote-desktop/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
        "X-SapBot-Admin-Pin": "554433",
      },
      body: JSON.stringify({ clientName: "Wave9A Client", fps: 24, maxWidth: 1280 }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { session: { id: string; fps: number } };
    assert.equal(created.session.fps, 24);

    // 1. encoding=h264 sends SBVD keyframe
    const sbvdFrame = await new Promise<ReturnType<typeof decodeRemoteDesktopVideoFrame>>(
      (resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${info.port}/ws/remote-desktop?sessionId=${encodeURIComponent(created.session.id)}&fps=24&encoding=h264`,
          { headers: { Authorization: `Bearer ${info.token}`, "X-SapBot-Admin-Pin": "554433" } },
        );
        const t = setTimeout(() => {
          ws.close();
          reject(new Error("Timed out waiting for SBVD frame"));
        }, 5000);
        ws.on("message", (data, isBinary) => {
          if (!isBinary) return;
          const buf = Buffer.isBuffer(data) ? data : new Uint8Array(data as ArrayBuffer);
          if (isRemoteDesktopVideoFrame(buf)) {
            clearTimeout(t);
            ws.close();
            resolve(decodeRemoteDesktopVideoFrame(buf));
          }
        });
        ws.on("error", (err) => {
          clearTimeout(t);
          reject(err);
        });
      },
    );

    assert.equal(sbvdFrame.meta.codec, "h264");
    assert.equal(sbvdFrame.meta.keyframe, true);
    assert.equal(sbvdFrame.meta.width, 1280);
    assert.equal(sbvdFrame.meta.height, 800);

    // 2. encoding=binary uses persistent MJPEG pipe emitting standard SBRD frame
    const sbrdFrame = await new Promise<ReturnType<typeof decodeRemoteDesktopBinaryFrame>>(
      (resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${info.port}/ws/remote-desktop?sessionId=${encodeURIComponent(created.session.id)}&fps=10&encoding=binary`,
          { headers: { Authorization: `Bearer ${info.token}`, "X-SapBot-Admin-Pin": "554433" } },
        );
        const t = setTimeout(() => {
          ws.close();
          reject(new Error("Timed out waiting for SBRD frame"));
        }, 5000);
        ws.on("message", (data, isBinary) => {
          if (!isBinary) return;
          const buf = Buffer.isBuffer(data) ? data : new Uint8Array(data as ArrayBuffer);
          if (isRemoteDesktopBinaryFrame(buf)) {
            clearTimeout(t);
            ws.close();
            resolve(decodeRemoteDesktopBinaryFrame(buf));
          }
        });
        ws.on("error", (err) => {
          clearTimeout(t);
          reject(err);
        });
      },
    );

    assert.equal(sbrdFrame.width, 1280);
    assert.equal(sbrdFrame.height, 800);
    assert.equal(
      procs.some((p) => p.specArgs.includes("h264")),
      true,
    );
    assert.equal(
      procs.some((p) => p.specArgs.includes("mjpeg")),
      true,
    );
  });
});

describe("Wave 9B: Persistent X11 xdotool pipe worker", () => {
  it("reuses one xdotool stdin pipe for click/key/ASCII type and falls back cleanly on unsafe chars or pipe errors", async () => {
    let pipeSpawns = 0;
    const pipedLines: string[] = [];
    const fallbackCalls: Array<{ file: string; args: readonly string[] }> = [];
    let failNextPipeWrite = false;

    const pipeFactory: XdotoolPipeFactory = () => {
      pipeSpawns += 1;
      const ev = new EventEmitter() as EventEmitter & XdotoolPipeProcess;
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      ev.stdout = stdout;
      ev.stderr = stderr;
      ev.killed = false;
      ev.kill = () => {
        ev.killed = true;
        return true;
      };
      ev.stdin = {
        write: (chunk: string) => {
          if (failNextPipeWrite) {
            failNextPipeWrite = false;
            throw new Error("Simulated broken pipe");
          }
          pipedLines.push(chunk);
          if (chunk.includes("getmouselocation")) {
            queueMicrotask(() => stdout.write("x:100 y:200 screen:0 window:1\n"));
          }
          return true;
        },
        end: () => {
          stdout.end();
        },
      };
      return ev;
    };

    const controller = new ComputerUseController(
      true,
      "linux",
      async (file, args) => {
        fallbackCalls.push({ file, args });
        return { stdout: "", stderr: "" };
      },
      pipeFactory,
    );

    await controller.executeAuthorized({ action: "click", x: 100, y: 200 });
    await controller.executeAuthorized({ action: "type", text: "hello world" });
    await controller.executeAuthorized({ action: "press_keys", keys: ["enter"] });

    assert.equal(pipeSpawns, 1);
    assert.equal(fallbackCalls.length, 0);
    assert.match(pipedLines[0] ?? "", /^mousemove 100 200 click 1\ngetmouselocation\n$/);
    assert.match(
      pipedLines[1] ?? "",
      /^type --clearmodifiers --delay 0 -- "hello world"\ngetmouselocation\n$/,
    );
    assert.match(pipedLines[2] ?? "", /^key --clearmodifiers Return\ngetmouselocation\n$/);

    // Unsafe characters (quotes/newlines/emoji) bypass pipe inline quoting and use safe argv execFile
    await controller.executeAuthorized({ action: "type", text: 'hi "quote" 🚀' });
    assert.equal(fallbackCalls.length, 1);
    assert.equal(fallbackCalls[0]?.file, "xdotool");
    assert.deepEqual(fallbackCalls[0]?.args.slice(0, 5), ["type", "--clearmodifiers", "--delay", "0", "--"]);

    // Broken pipe automatically falls back to safe exec without throwing
    failNextPipeWrite = true;
    await controller.executeAuthorized({ action: "move", x: 320, y: 240 });
    assert.equal(fallbackCalls.length, 2);
    assert.deepEqual(fallbackCalls[1]?.args, ["mousemove", "320", "240"]);

    controller.dispose();
  });

  it("omits --disable-dev-shm-usage when SAPBOT_BROWSER_USE_SHM=1 is configured while preserving default behavior", () => {
    const defaultArgs = resolveChromiumSandboxArgs({ env: {} });
    assert.ok(defaultArgs.args.includes("--disable-dev-shm-usage"));

    const shmArgs = resolveChromiumSandboxArgs({ env: { SAPBOT_BROWSER_USE_SHM: "1" } });
    assert.ok(!shmArgs.args.includes("--disable-dev-shm-usage"));
  });
});
