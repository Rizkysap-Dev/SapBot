import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  decodeRemoteDesktopBinaryFrame,
  encodeRemoteDesktopBinaryFrame,
  isRemoteDesktopBinaryFrame,
  RD_BINARY_FRAME_MAGIC,
  type RemoteDesktopFrame,
} from "@sapbot/contracts";
import { WebSocket } from "ws";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function makeSyntheticFrame(
  rawBytes: Uint8Array,
  overrides?: Partial<RemoteDesktopFrame>,
): RemoteDesktopFrame {
  return {
    displayId: "1",
    width: 1920,
    height: 1080,
    timestamp: "2026-11-23T06:00:00.000Z",
    imageBase64: Buffer.from(rawBytes).toString("base64"),
    byteLength: rawBytes.byteLength,
    ...overrides,
  };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe("Remote Desktop binary WebSocket framing", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("roundtrips frames across padding sizes, byte offsets, and ArrayBuffer inputs", () => {
    const sizes = [0, 1, 2, 3, 4, 17, 4096, 65_537];
    for (const size of sizes) {
      const raw = new Uint8Array(size);
      for (let i = 0; i < size; i += 1) {
        raw[i] = (i * 31 + 7) & 0xff;
      }
      const frame = makeSyntheticFrame(raw, { displayId: `disp-${size}` });
      const encoded = encodeRemoteDesktopBinaryFrame(frame);

      assert.equal(new TextDecoder().decode(encoded.subarray(0, 4)), RD_BINARY_FRAME_MAGIC);
      assert.equal(isRemoteDesktopBinaryFrame(encoded), true);
      assert.equal(isRemoteDesktopBinaryFrame(toArrayBuffer(encoded)), true);

      // Verify decoding from Uint8Array, ArrayBuffer, and a non-zero byteOffset view
      assert.deepEqual(decodeRemoteDesktopBinaryFrame(encoded), frame);
      assert.deepEqual(decodeRemoteDesktopBinaryFrame(toArrayBuffer(encoded)), frame);

      const paddedBacking = new Uint8Array(encoded.byteLength + 16);
      paddedBacking.set(encoded, 9);
      const offsetSlice = paddedBacking.subarray(9, 9 + encoded.byteLength);
      assert.equal(offsetSlice.byteOffset, 9);
      assert.deepEqual(decodeRemoteDesktopBinaryFrame(offsetSlice), frame);
    }
  });

  it("saves substantial wire bytes compared to JSON base64 frames", () => {
    const jpegBytes = new Uint8Array(48 * 1024);
    for (let i = 0; i < jpegBytes.byteLength; i += 1) {
      jpegBytes[i] = (i * 17 + 3) & 0xff;
    }
    const frame = makeSyntheticFrame(jpegBytes);
    const binaryEncoded = encodeRemoteDesktopBinaryFrame(frame);
    const jsonEncodedBytes = Buffer.byteLength(JSON.stringify({ type: "frame", frame }), "utf8");

    assert.ok(
      binaryEncoded.byteLength < jsonEncodedBytes * 0.8,
      `Expected binary frame (${binaryEncoded.byteLength}B) to be <80% of JSON frame (${jsonEncodedBytes}B)`,
    );
  });

  it("rejects malformed, corrupted, and truncated binary frames with descriptive errors", () => {
    const sample = encodeRemoteDesktopBinaryFrame(
      makeSyntheticFrame(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])),
    );

    assert.equal(isRemoteDesktopBinaryFrame(new Uint8Array([0x7b, 0x22, 0x74, 0x79])), false);
    assert.equal(isRemoteDesktopBinaryFrame(new Uint8Array([0x53, 0x42, 0x52])), false);

    // Too short (< 8 bytes)
    assert.throws(() => decodeRemoteDesktopBinaryFrame(sample.subarray(0, 7)), /at least 8 header bytes/i);

    // Invalid magic
    const badMagic = sample.slice();
    badMagic[0] = 0x58; // 'X'
    assert.throws(() => decodeRemoteDesktopBinaryFrame(badMagic), /invalid magic/i);

    // Zero metaLen
    const zeroMeta = sample.slice();
    new DataView(zeroMeta.buffer).setUint32(4, 0, false);
    assert.throws(() => decodeRemoteDesktopBinaryFrame(zeroMeta), /greater than zero/i);

    // metaLen exceeds remaining payload
    const oversizedMeta = sample.slice();
    new DataView(oversizedMeta.buffer).setUint32(4, 5000, false);
    assert.throws(() => decodeRemoteDesktopBinaryFrame(oversizedMeta), /exceeds remaining payload/i);

    // Truncated metadata JSON
    const metaLen = new DataView(sample.buffer).getUint32(4, false);
    assert.throws(
      () => decodeRemoteDesktopBinaryFrame(sample.subarray(0, 8 + Math.max(1, metaLen - 3))),
      /exceeds remaining payload/i,
    );

    // Invalid JSON inside metadata
    const badJsonMeta = new TextEncoder().encode("{not-json");
    const badJsonFrame = new Uint8Array(8 + badJsonMeta.byteLength);
    badJsonFrame.set(new TextEncoder().encode(RD_BINARY_FRAME_MAGIC), 0);
    new DataView(badJsonFrame.buffer).setUint32(4, badJsonMeta.byteLength, false);
    badJsonFrame.set(badJsonMeta, 8);
    assert.throws(() => decodeRemoteDesktopBinaryFrame(badJsonFrame), /invalid JSON metadata/i);

    // Invalid metadata schema
    const badSchemaMeta = new TextEncoder().encode(JSON.stringify({ displayId: "1", width: -5 }));
    const badSchemaFrame = new Uint8Array(8 + badSchemaMeta.byteLength);
    badSchemaFrame.set(new TextEncoder().encode(RD_BINARY_FRAME_MAGIC), 0);
    new DataView(badSchemaFrame.buffer).setUint32(4, badSchemaMeta.byteLength, false);
    badSchemaFrame.set(badSchemaMeta, 8);
    assert.throws(() => decodeRemoteDesktopBinaryFrame(badSchemaFrame), /invalid metadata fields/i);

    // Truncated JPEG payload (declared byteLength > actual image payload)
    assert.throws(
      () => decodeRemoteDesktopBinaryFrame(sample.subarray(0, sample.byteLength - 2)),
      /does not match image payload size/i,
    );

    // Invalid base64 during encode
    assert.throws(
      () =>
        encodeRemoteDesktopBinaryFrame({
          displayId: "1",
          width: 100,
          height: 100,
          timestamp: "2026-11-23T06:00:00.000Z",
          imageBase64: "not!valid!base64",
          byteLength: 10,
        }),
      /unexpected character/i,
    );
  });

  it("streams binary frames when encoding=binary and JSON frames by default on /ws/remote-desktop", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-rd-bin-ws-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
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

    const expectedFrame = makeSyntheticFrame(
      new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x04, 0x38, 0x07, 0x80, 0x03, 0xff, 0xd9]),
      {
        displayId: "1",
        width: 1920,
        height: 1080,
      },
    );

    let failNextCapture = false;
    orchestrator.captureRemoteDesktopFrame = async () => {
      if (failNextCapture) {
        throw new Error("Synthetic capture failure");
      }
      return expectedFrame;
    };

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const rdHeaders = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
      "X-SapBot-Admin-Pin": "554433",
    };

    const createRes = await fetch(`${baseUrl}/api/remote-desktop/sessions`, {
      method: "POST",
      headers: rdHeaders,
      body: JSON.stringify({ clientName: "Binary Test Client", fps: 2, maxWidth: 1024 }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { session: { id: string } };

    // 1. encoding=binary receives binary SBRD frame, supports text ping/pong, and sends JSON text errors
    const binaryResult = await new Promise<{
      decodedFrame: RemoteDesktopFrame;
      pongText: string;
      errorPayload: { type: string; error: string };
    }>((resolve, reject) => {
      const wsUrl = `ws://127.0.0.1:${info.port}/ws/remote-desktop?sessionId=${encodeURIComponent(created.session.id)}&fps=2&encoding=binary`;
      const ws = new WebSocket(wsUrl, {
        headers: { Authorization: `Bearer ${info.token}`, "X-SapBot-Admin-Pin": "554433" },
      });
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("Binary WebSocket test timed out"));
      }, 5000);

      let decodedFrame: RemoteDesktopFrame | null = null;
      let pongText: string | null = null;
      let errorPayload: { type: string; error: string } | null = null;

      const maybeDone = () => {
        if (decodedFrame && pongText && errorPayload) {
          clearTimeout(timeout);
          ws.close();
          resolve({ decodedFrame, pongText, errorPayload });
        }
      };

      ws.on("open", () => {
        ws.send("ping");
        ws.send("{invalid-json");
      });
      ws.on("message", (data, isBinary) => {
        if (isBinary) {
          const bytes =
            data instanceof ArrayBuffer
              ? new Uint8Array(data)
              : Buffer.isBuffer(data)
                ? data
                : new Uint8Array(Buffer.concat(data));
          assert.equal(isRemoteDesktopBinaryFrame(bytes), true);
          decodedFrame = decodeRemoteDesktopBinaryFrame(bytes);
          maybeDone();
          return;
        }
        const text = data.toString("utf8");
        if (text === "pong") {
          pongText = text;
          maybeDone();
          return;
        }
        const parsed = JSON.parse(text) as { type: string; error?: string };
        if (parsed.type === "error" && typeof parsed.error === "string") {
          errorPayload = { type: parsed.type, error: parsed.error };
          maybeDone();
        }
      });
      ws.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    assert.deepEqual(binaryResult.decodedFrame, expectedFrame);
    assert.equal(binaryResult.pongText, "pong");
    assert.equal(binaryResult.errorPayload.type, "error");
    assert.ok(binaryResult.errorPayload.error.length > 0);

    // 2. Capture errors in binary mode still arrive as text JSON { type: "error", error }
    failNextCapture = true;
    const captureError = await new Promise<{ type: string; error: string }>((resolve, reject) => {
      const wsUrl = `ws://127.0.0.1:${info.port}/ws/remote-desktop?sessionId=${encodeURIComponent(created.session.id)}&fps=2&encoding=binary`;
      const ws = new WebSocket(wsUrl, {
        headers: { Authorization: `Bearer ${info.token}`, "X-SapBot-Admin-Pin": "554433" },
      });
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("Capture error WebSocket test timed out"));
      }, 5000);

      ws.on("message", (data, isBinary) => {
        assert.equal(isBinary, false);
        const parsed = JSON.parse(data.toString("utf8")) as { type: string; error: string };
        if (parsed.type === "error") {
          clearTimeout(timeout);
          ws.close();
          resolve(parsed);
        }
      });
      ws.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
    assert.equal(captureError.type, "error");
    assert.match(captureError.error, /Synthetic capture failure/);
    failNextCapture = false;

    // 3. Default (no encoding=binary) continues sending text JSON { type: "frame", frame }
    const jsonFrame = await new Promise<RemoteDesktopFrame>((resolve, reject) => {
      const wsUrl = `ws://127.0.0.1:${info.port}/ws/remote-desktop?sessionId=${encodeURIComponent(created.session.id)}&fps=2`;
      const ws = new WebSocket(wsUrl, {
        headers: { Authorization: `Bearer ${info.token}`, "X-SapBot-Admin-Pin": "554433" },
      });
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("Default JSON WebSocket test timed out"));
      }, 5000);

      ws.on("message", (data, isBinary) => {
        assert.equal(isBinary, false);
        const parsed = JSON.parse(data.toString("utf8")) as { type: string; frame?: RemoteDesktopFrame };
        if (parsed.type === "frame" && parsed.frame) {
          clearTimeout(timeout);
          ws.close();
          resolve(parsed.frame);
        }
      });
      ws.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
    assert.deepEqual(jsonFrame, expectedFrame);
  });
});
