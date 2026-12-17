import { spawn } from "node:child_process";
import type { RemoteDesktopVideoCodec, RemoteDisplayInfo } from "@sapbot/contracts";

export interface LinuxCapturePacket {
  codec: RemoteDesktopVideoCodec;
  keyframe: boolean;
  seq: number;
  displayId: string;
  width: number;
  height: number;
  timestamp: string;
  payload: Uint8Array;
}

export interface LinuxStreamSubscriptionOptions {
  display: RemoteDisplayInfo;
  fps: number;
  maxWidth: number;
  codec: RemoteDesktopVideoCodec;
  onPacket: (packet: LinuxCapturePacket) => void;
  onError?: (err: Error) => void;
}

export interface LinuxCaptureSpawnArgs {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
}

export interface LinuxStreamChild {
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  killed: boolean;
  exitCode?: number | null;
  signalCode?: NodeJS.Signals | null;
  kill: (signal?: NodeJS.Signals | number) => boolean;
  on(event: "error", listener: (err: Error) => void): unknown;
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
}

export type LinuxStreamChildFactory = (spec: LinuxCaptureSpawnArgs) => LinuxStreamChild;

const JPEG_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const H264_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const IDLE_KEEPALIVE_MS = 3_000;
const INPUT_BURST_WINDOW_MS = 600;

/**
 * Computes a fast 64-bit FNV-1a digest over sampled+boundary bytes for MJPEG dirty-frame detection.
 */
export function fastFrameHash(buf: Uint8Array): bigint {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  const len = buf.byteLength;
  hash ^= BigInt(len);
  hash = (hash * prime) & mask;

  // Sample every ~64 bytes plus header/tail so static screens match 100% and changes flip fast.
  const step = len > 4096 ? Math.max(1, Math.floor(len / 512)) : 1;
  for (let i = 0; i < len; i += step) {
    hash ^= BigInt(buf[i] ?? 0);
    hash = (hash * prime) & mask;
  }
  const tailStart = Math.max(0, len - 32);
  for (let i = tailStart; i < len; i += 1) {
    hash ^= BigInt(buf[i] ?? 0);
    hash = (hash * prime) & mask;
  }
  return hash;
}

/**
 * Parses a JPEG byte stream (`ffmpeg -f image2pipe -vcodec mjpeg pipe:1`) into complete JPEG frames.
 */
export class MjpegStreamParser {
  private buf: Buffer = Buffer.alloc(0);

  push(chunk: Uint8Array): Buffer[] {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (incoming.byteLength === 0) return [];
    this.buf = this.buf.byteLength === 0 ? Buffer.from(incoming) : Buffer.concat([this.buf, incoming]);
    if (this.buf.byteLength > JPEG_MAX_BUFFER_BYTES) {
      // Drop oldest data up to latest SOI if consumer lagged severely
      const lastSoi = this.buf.lastIndexOf(Buffer.from([0xff, 0xd8]));
      this.buf = lastSoi >= 0 ? Buffer.from(this.buf.subarray(lastSoi)) : Buffer.alloc(0);
    }

    const frames: Buffer[] = [];
    let cursor = 0;

    while (cursor + 4 <= this.buf.byteLength) {
      const soi = this.buf.indexOf(Buffer.from([0xff, 0xd8]), cursor);
      if (soi < 0) {
        cursor = Math.max(0, this.buf.byteLength - 1);
        break;
      }
      const eoi = this.buf.indexOf(Buffer.from([0xff, 0xd9]), soi + 2);
      if (eoi < 0) {
        cursor = soi;
        break;
      }
      frames.push(Buffer.from(this.buf.subarray(soi, eoi + 2)));
      cursor = eoi + 2;
    }

    if (cursor > 0) {
      this.buf = cursor >= this.buf.byteLength ? Buffer.alloc(0) : Buffer.from(this.buf.subarray(cursor));
    }
    return frames;
  }

  reset(): void {
    this.buf = Buffer.alloc(0);
  }
}

function findNextStartCode(buf: Buffer, fromIndex: number): { offset: number; codeLen: number } | null {
  const limit = buf.byteLength - 3;
  for (let i = Math.max(0, fromIndex); i <= limit; i += 1) {
    if (buf[i] === 0x00 && buf[i + 1] === 0x00) {
      if (buf[i + 2] === 0x01) {
        return { offset: i, codeLen: 3 };
      }
      if (i + 3 < buf.byteLength && buf[i + 2] === 0x00 && buf[i + 3] === 0x01) {
        return { offset: i, codeLen: 4 };
      }
    }
  }
  return null;
}

export interface AnnexBAccessUnit {
  data: Buffer;
  keyframe: boolean;
}

/**
 * Parses an H.264 Annex-B byte stream (`ffmpeg -f h264 pipe:1` with single-slice output) into
 * complete Access Units (parameter sets + coded picture), prepending cached SPS/PPS to keyframes
 * when missing so WebCodecs VideoDecoder can start cleanly from any IDR.
 */
export class AnnexBStreamParser {
  private buf: Buffer = Buffer.alloc(0);
  private pendingNals: Buffer[] = [];
  private pendingHasVcl = false;
  private pendingIsKeyframe = false;
  private pendingHasSps = false;
  private pendingHasPps = false;
  private lastSps: Buffer | null = null;
  private lastPps: Buffer | null = null;

  private finalizePendingAccessUnit(): AnnexBAccessUnit | null {
    if (!this.pendingHasVcl || this.pendingNals.length === 0) {
      this.pendingNals = [];
      this.pendingHasVcl = false;
      this.pendingIsKeyframe = false;
      this.pendingHasSps = false;
      this.pendingHasPps = false;
      return null;
    }

    const parts: Buffer[] = [];
    if (this.pendingIsKeyframe) {
      if (!this.pendingHasSps && this.lastSps) {
        parts.push(this.lastSps);
      }
      if (!this.pendingHasPps && this.lastPps) {
        parts.push(this.lastPps);
      }
    }
    parts.push(...this.pendingNals);

    const out: AnnexBAccessUnit = {
      data: parts.length === 1 ? (parts[0] as Buffer) : Buffer.concat(parts),
      keyframe: this.pendingIsKeyframe,
    };

    this.pendingNals = [];
    this.pendingHasVcl = false;
    this.pendingIsKeyframe = false;
    this.pendingHasSps = false;
    this.pendingHasPps = false;
    return out;
  }

  private acceptNal(
    nalWithStartCode: Buffer,
    codeLen: number,
    outUnits: AnnexBAccessUnit[],
    nextIsContinuationSlice = false,
  ): void {
    if (nalWithStartCode.byteLength <= codeLen) return;
    const nalType = (nalWithStartCode[codeLen] ?? 0) & 0x1f;
    const isVcl = nalType >= 1 && nalType <= 5;
    const isNonVclPrefix = nalType === 6 || nalType === 7 || nalType === 8 || nalType === 9;
    const headerByteAfterNal = nalWithStartCode[codeLen + 1];
    const isContinuationSlice =
      isVcl && headerByteAfterNal !== undefined && (headerByteAfterNal & 0x80) === 0;

    // A new picture starts when we already buffered a VCL slice and hit a prefix or a first slice (first_mb_in_slice=0).
    if (this.pendingHasVcl && ((isVcl && !isContinuationSlice) || isNonVclPrefix)) {
      const unit = this.finalizePendingAccessUnit();
      if (unit) outUnits.push(unit);
    }

    if (nalType === 7) {
      this.lastSps = nalWithStartCode;
      this.pendingHasSps = true;
    } else if (nalType === 8) {
      this.lastPps = nalWithStartCode;
      this.pendingHasPps = true;
    }

    this.pendingNals.push(nalWithStartCode);
    if (isVcl) {
      this.pendingHasVcl = true;
      if (nalType === 5) {
        this.pendingIsKeyframe = true;
      }
      // Emit immediately unless the very next NAL is another slice belonging to the same picture.
      if (!nextIsContinuationSlice) {
        const unit = this.finalizePendingAccessUnit();
        if (unit) outUnits.push(unit);
      }
    }
  }

  push(chunk: Uint8Array): AnnexBAccessUnit[] {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (incoming.byteLength === 0) return [];
    this.buf = this.buf.byteLength === 0 ? Buffer.from(incoming) : Buffer.concat([this.buf, incoming]);
    if (this.buf.byteLength > H264_MAX_BUFFER_BYTES) {
      this.reset();
      return [];
    }

    const first = findNextStartCode(this.buf, 0);
    if (!first) {
      if (this.buf.byteLength > 4) {
        this.buf = Buffer.from(this.buf.subarray(this.buf.byteLength - 4));
      }
      return [];
    }

    const units: AnnexBAccessUnit[] = [];
    let current = first;
    let scanFrom = first.offset + first.codeLen;

    while (true) {
      const next = findNextStartCode(this.buf, scanFrom);
      if (!next) break;
      const nal = Buffer.from(this.buf.subarray(current.offset, next.offset));
      const nextNalHdr =
        next.offset + next.codeLen < this.buf.byteLength
          ? (this.buf[next.offset + next.codeLen] ?? 0) & 0x1f
          : -1;
      const nextIsVcl = nextNalHdr >= 1 && nextNalHdr <= 5;
      const nextSliceByte =
        next.offset + next.codeLen + 1 < this.buf.byteLength
          ? this.buf[next.offset + next.codeLen + 1]
          : undefined;
      const nextIsContinuationSlice =
        nextIsVcl && nextSliceByte !== undefined && (nextSliceByte & 0x80) === 0;
      this.acceptNal(nal, current.codeLen, units, nextIsContinuationSlice);
      current = next;
      scanFrom = next.offset + next.codeLen;
    }

    this.buf = Buffer.from(this.buf.subarray(current.offset));
    return units;
  }

  flush(): AnnexBAccessUnit[] {
    const units: AnnexBAccessUnit[] = [];
    if (this.buf.byteLength > 0) {
      const start = findNextStartCode(this.buf, 0);
      if (start && start.offset === 0) {
        this.acceptNal(Buffer.from(this.buf), start.codeLen, units);
      }
      this.buf = Buffer.alloc(0);
    }
    const tail = this.finalizePendingAccessUnit();
    if (tail) units.push(tail);
    return units;
  }

  reset(): void {
    this.buf = Buffer.alloc(0);
    this.pendingNals = [];
    this.pendingHasVcl = false;
    this.pendingIsKeyframe = false;
    this.pendingHasSps = false;
    this.pendingHasPps = false;
  }
}

export function computeEvenScaledDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxWidth: number,
): { width: number; height: number } {
  const safeMaxW = Math.max(320, Math.round(maxWidth));
  const targetW = Math.min(sourceWidth, safeMaxW);
  const evenW = Math.max(2, targetW - (targetW % 2));
  const scaledH = Math.round((sourceHeight * evenW) / Math.max(1, sourceWidth));
  const evenH = Math.max(2, scaledH - (scaledH % 2));
  return { width: evenW, height: evenH };
}

export function buildFfmpegPipeSpec(options: {
  displayEnv: string;
  display: RemoteDisplayInfo;
  fps: number;
  maxWidth: number;
  codec: RemoteDesktopVideoCodec;
}): { spawn: LinuxCaptureSpawnArgs; outputWidth: number; outputHeight: number } {
  const safeFps = Math.min(30, Math.max(1, Math.round(options.fps)));
  const { width: outputWidth, height: outputHeight } = computeEvenScaledDimensions(
    options.display.width,
    options.display.height,
    options.maxWidth,
  );
  const needsScale = outputWidth !== options.display.width || outputHeight !== options.display.height;
  const vfArgs = needsScale ? ["-vf", `scale=${outputWidth}:${outputHeight}`] : [];

  const commonInput = [
    "-y",
    "-loglevel",
    "error",
    "-fflags",
    "nobuffer",
    "-f",
    "x11grab",
    "-framerate",
    String(safeFps),
    "-video_size",
    `${options.display.width}x${options.display.height}`,
    "-i",
    `${options.displayEnv}+${options.display.x},${options.display.y}`,
    ...vfArgs,
  ];

  const codecArgs =
    options.codec === "h264"
      ? [
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-tune",
          "zerolatency",
          "-threads",
          "1",
          "-profile:v",
          "baseline",
          "-level",
          "4.1",
          "-pix_fmt",
          "yuv420p",
          "-g",
          String(safeFps),
          "-keyint_min",
          String(safeFps),
          "-bf",
          "0",
          "-x264-params",
          "repeat-headers=1:slices=1:sliced-threads=0",
          "-f",
          "h264",
          "pipe:1",
        ]
      : ["-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "7", "pipe:1"];

  return {
    spawn: {
      command: "ffmpeg",
      args: [...commonInput, ...codecArgs],
      env: { ...process.env, DISPLAY: options.displayEnv },
    },
    outputWidth,
    outputHeight,
  };
}

interface StreamSubscriber {
  id: number;
  onPacket: (packet: LinuxCapturePacket) => void;
  onError?: (err: Error) => void;
}

class ActiveLinuxStream {
  readonly key: string;
  private readonly display: RemoteDisplayInfo;
  private readonly codec: RemoteDesktopVideoCodec;
  private readonly outputWidth: number;
  private readonly outputHeight: number;
  private readonly spawnSpec: LinuxCaptureSpawnArgs;
  private readonly childFactory: LinuxStreamChildFactory;
  private readonly onEmpty: (key: string) => void;

  private readonly subscribers = new Map<number, StreamSubscriber>();
  private proc: LinuxStreamChild | null = null;
  private forceKillTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private seq = 0;
  private stderrTail = "";

  // MJPEG state (dirty-frame skip + burst on input)
  private readonly mjpegParser = new MjpegStreamParser();
  private lastJpegHash: bigint | null = null;
  private lastJpegSentAt = 0;
  private latestJpegPacket: LinuxCapturePacket | null = null;
  private inputBurstUntil = 0;

  // H.264 state (instant GOP catch-up for newly connected WebCodecs clients)
  private readonly annexBParser = new AnnexBStreamParser();
  private latestH264Gop: LinuxCapturePacket[] = [];

  constructor(options: {
    key: string;
    displayEnv: string;
    display: RemoteDisplayInfo;
    fps: number;
    maxWidth: number;
    codec: RemoteDesktopVideoCodec;
    childFactory: LinuxStreamChildFactory;
    onEmpty: (key: string) => void;
  }) {
    this.key = options.key;
    this.display = options.display;
    this.codec = options.codec;
    this.childFactory = options.childFactory;
    this.onEmpty = options.onEmpty;
    const built = buildFfmpegPipeSpec({
      displayEnv: options.displayEnv,
      display: options.display,
      fps: options.fps,
      maxWidth: options.maxWidth,
      codec: options.codec,
    });
    this.spawnSpec = built.spawn;
    this.outputWidth = built.outputWidth;
    this.outputHeight = built.outputHeight;
    this.startProcess();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  getLatestSnapshot(): { payload: Buffer; width: number; height: number; timestamp: string } | null {
    if (this.codec !== "jpeg" || !this.latestJpegPacket) return null;
    return {
      payload: Buffer.from(this.latestJpegPacket.payload),
      width: this.latestJpegPacket.width,
      height: this.latestJpegPacket.height,
      timestamp: this.latestJpegPacket.timestamp,
    };
  }

  notifyInputActivity(): void {
    this.inputBurstUntil = Date.now() + INPUT_BURST_WINDOW_MS;
    if (this.codec === "jpeg") {
      // Force the very next frame after an input event to pass dirty-frame dedup if anything moved.
      this.lastJpegSentAt = 0;
    }
  }

  addSubscriber(sub: StreamSubscriber): void {
    this.subscribers.set(sub.id, sub);
    if (this.codec === "jpeg" && this.latestJpegPacket) {
      try {
        sub.onPacket(this.latestJpegPacket);
      } catch {
        // Ignore subscriber error during catch-up
      }
      return;
    }
    if (this.codec === "h264" && this.latestH264Gop.length > 0) {
      for (const pkt of this.latestH264Gop) {
        try {
          sub.onPacket(pkt);
        } catch {
          break;
        }
      }
    }
  }

  removeSubscriber(id: number): void {
    this.subscribers.delete(id);
    if (this.subscribers.size === 0) {
      this.dispose();
      this.onEmpty(this.key);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.subscribers.clear();
    this.latestH264Gop = [];
    this.latestJpegPacket = null;
    if (this.forceKillTimer) {
      clearTimeout(this.forceKillTimer);
      this.forceKillTimer = null;
    }
    const child = this.proc;
    this.proc = null;
    if (child && (child.exitCode ?? null) === null && (child.signalCode ?? null) === null) {
      try {
        child.kill("SIGTERM");
        this.forceKillTimer = setTimeout(() => {
          this.forceKillTimer = null;
          try {
            if ((child.exitCode ?? null) === null && (child.signalCode ?? null) === null) {
              child.kill("SIGKILL");
            }
          } catch {
            // Ignore exit race
          }
        }, 500);
        this.forceKillTimer.unref?.();
      } catch {
        // Ignore exit race
      }
    }
  }

  private emitPacket(packet: LinuxCapturePacket): void {
    for (const sub of [...this.subscribers.values()]) {
      try {
        sub.onPacket(packet);
      } catch {
        // Ignore faulty subscriber callback
      }
    }
  }

  private emitError(err: Error): void {
    for (const sub of [...this.subscribers.values()]) {
      try {
        sub.onError?.(err);
      } catch {
        // Ignore faulty error callback
      }
    }
  }

  private startProcess(): void {
    const child = this.childFactory(this.spawnSpec);
    this.proc = child;

    child.stdout?.on("data", (chunk: Uint8Array) => {
      if (this.disposed) return;
      if (this.codec === "h264") {
        const units = this.annexBParser.push(chunk);
        const nowIso = new Date().toISOString();
        for (const unit of units) {
          const pkt: LinuxCapturePacket = {
            codec: "h264",
            keyframe: unit.keyframe,
            seq: this.seq++,
            displayId: this.display.id,
            width: this.outputWidth,
            height: this.outputHeight,
            timestamp: nowIso,
            payload: unit.data,
          };
          if (unit.keyframe) {
            this.latestH264Gop = [pkt];
          } else if (this.latestH264Gop.length > 0 && this.latestH264Gop.length < 60) {
            this.latestH264Gop.push(pkt);
          }
          this.emitPacket(pkt);
        }
        return;
      }

      const frames = this.mjpegParser.push(chunk);
      const now = Date.now();
      for (let i = 0; i < frames.length; i += 1) {
        const jpg = frames[i] as Buffer;
        const hash = fastFrameHash(jpg);
        const unchanged = this.lastJpegHash !== null && hash === this.lastJpegHash;
        const inBurst = now < this.inputBurstUntil;
        const keepaliveDue = now - this.lastJpegSentAt >= IDLE_KEEPALIVE_MS;

        // If ffmpeg buffered multiple frames together, emit only the latest one.
        const isLatestInChunk = i === frames.length - 1;
        if (!isLatestInChunk) continue;
        if (unchanged && !inBurst && !keepaliveDue) {
          continue;
        }

        this.lastJpegHash = hash;
        this.lastJpegSentAt = now;
        const pkt: LinuxCapturePacket = {
          codec: "jpeg",
          keyframe: true,
          seq: this.seq++,
          displayId: this.display.id,
          width: this.outputWidth,
          height: this.outputHeight,
          timestamp: new Date(now).toISOString(),
          payload: jpg,
        };
        this.latestJpegPacket = pkt;
        this.emitPacket(pkt);
      }
    });

    child.stderr?.on("data", (chunk: Uint8Array) => {
      const txt = Buffer.from(chunk).toString("utf8");
      this.stderrTail = `${this.stderrTail}${txt}`.slice(-600);
    });

    child.on("error", (err) => {
      if (this.disposed) return;
      this.emitError(err instanceof Error ? err : new Error(String(err)));
      this.dispose();
      this.onEmpty(this.key);
    });

    child.on("exit", (code, signal) => {
      if (this.forceKillTimer) {
        clearTimeout(this.forceKillTimer);
        this.forceKillTimer = null;
      }
      if (this.disposed) return;
      if (this.codec === "h264") {
        const tailUnits = this.annexBParser.flush();
        const nowIso = new Date().toISOString();
        for (const unit of tailUnits) {
          this.emitPacket({
            codec: "h264",
            keyframe: unit.keyframe,
            seq: this.seq++,
            displayId: this.display.id,
            width: this.outputWidth,
            height: this.outputHeight,
            timestamp: nowIso,
            payload: unit.data,
          });
        }
      }
      const detail = this.stderrTail.trim();
      const err = new Error(
        `Persistent ${this.codec} capture exited (code=${String(code)}, signal=${String(signal)})${detail ? `: ${detail}` : ""}`,
      );
      this.emitError(err);
      this.dispose();
      this.onEmpty(this.key);
    });
  }
}

/**
 * Manages ref-counted persistent `ffmpeg -f x11grab` pipelines on Linux Xvfb/X11 hosts so
 * multiple viewers share one in-memory encoder with zero per-frame process spawns or /tmp writes.
 */
export class LinuxCaptureStreamManager {
  private readonly streams = new Map<string, ActiveLinuxStream>();
  private nextSubId = 1;
  private readonly childFactory: LinuxStreamChildFactory;

  constructor(childFactory?: LinuxStreamChildFactory) {
    this.childFactory =
      childFactory ??
      ((spec) =>
        spawn(spec.command, spec.args, {
          env: spec.env,
          stdio: ["ignore", "pipe", "pipe"],
        }));
  }

  subscribe(options: LinuxStreamSubscriptionOptions): () => void {
    const displayEnv = process.env.DISPLAY?.trim() || ":99";
    const safeFps = Math.min(30, Math.max(1, Math.round(options.fps)));
    const safeMaxW = Math.min(3840, Math.max(320, Math.round(options.maxWidth)));
    const key = [
      displayEnv,
      options.display.id,
      options.display.width,
      options.display.height,
      options.display.x,
      options.display.y,
      safeMaxW,
      safeFps,
      options.codec,
    ].join("|");

    let stream = this.streams.get(key);
    if (!stream) {
      stream = new ActiveLinuxStream({
        key,
        displayEnv,
        display: options.display,
        fps: safeFps,
        maxWidth: safeMaxW,
        codec: options.codec,
        childFactory: this.childFactory,
        onEmpty: (emptyKey) => {
          if (this.streams.get(emptyKey) === stream) {
            this.streams.delete(emptyKey);
          }
        },
      });
      if (!stream.isDisposed) {
        this.streams.set(key, stream);
      }
    }

    const subId = this.nextSubId++;
    stream.addSubscriber({
      id: subId,
      onPacket: options.onPacket,
      onError: options.onError,
    });

    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      stream?.removeSubscriber(subId);
    };
  }

  getLatestJpegSnapshot(
    displayId: string,
    maxAgeMs = 450,
  ): {
    payload: Buffer;
    width: number;
    height: number;
    timestamp: string;
  } | null {
    const now = Date.now();
    for (const stream of this.streams.values()) {
      if (!stream.key.includes(`|${displayId}|`)) continue;
      const snap = stream.getLatestSnapshot();
      if (!snap) continue;
      const ts = Date.parse(snap.timestamp);
      if (Number.isFinite(ts) && now - ts <= maxAgeMs) {
        return snap;
      }
    }
    return null;
  }

  notifyInputActivity(): void {
    for (const stream of this.streams.values()) {
      stream.notifyInputActivity();
    }
  }

  disposeAll(): void {
    for (const stream of [...this.streams.values()]) {
      stream.dispose();
    }
    this.streams.clear();
  }
}
