import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  RemoteDesktopFrame,
  RemoteDesktopInput,
  RemoteDesktopInputResult,
  RemoteDesktopSession,
  RemoteDesktopStatus,
  RemoteDesktopVideoCodec,
  RemoteDisplayInfo,
  ServerSettings,
} from "@sapbot/contracts";
import { ProbeCache, TaskPool } from "../runtime/resource-guards.js";
import type { ComputerUseController } from "./computer-use.js";
import {
  type LinuxCapturePacket,
  LinuxCaptureStreamManager,
  type LinuxStreamChildFactory,
} from "./remote-desktop-linux-stream.js";

const execFileAsync = promisify(execFile);

export type RemoteDesktopExecRunner = (
  file: string,
  args: readonly string[],
  options?: { timeout?: number; env?: NodeJS.ProcessEnv },
) => Promise<{ stdout: string; stderr: string }>;

function defaultRemoteDesktopExecRunner(
  file: string,
  args: readonly string[],
  options?: { timeout?: number; env?: NodeJS.ProcessEnv },
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(file, [...args], {
    timeout: options?.timeout ?? 8000,
    killSignal: "SIGKILL",
    ...(options?.env ? { env: { ...process.env, ...options.env } } : {}),
  }).then((res) => ({
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? ""),
  }));
}

export interface RemoteDesktopDeps {
  getServerSettings: () => ServerSettings;
  computerUse: ComputerUseController;
  requestApproval?: (title: string, description: string) => Promise<boolean>;
  onSessionUpdated?: (session: RemoteDesktopSession) => void;
  detectDisplays?: () => Promise<RemoteDisplayInfo[]>;
  captureJpeg?: (
    display: RemoteDisplayInfo,
    maxWidth: number,
  ) => Promise<{ buffer: Buffer; width: number; height: number }>;
  isScreenLocked?: () => boolean | Promise<boolean>;
  hasScreenCaptureAccess?: () => boolean | Promise<boolean>;
  wakeDisplay?: () => Promise<void>;
  platform?: string;
  execRunner?: RemoteDesktopExecRunner;
  linuxStreamChildFactory?: LinuxStreamChildFactory;
}

const FALLBACK_DISPLAY: RemoteDisplayInfo = {
  id: "main",
  name: "Main Display",
  displayIndex: 1,
  width: 1440,
  height: 900,
  x: 0,
  y: 0,
  scaleFactor: 1,
  isPrimary: true,
};

function parseLinuxEnvGeometry(): { width: number; height: number } {
  const raw =
    process.env.SAPBOT_XVFB_RESOLUTION?.trim() ||
    process.env.XVFB_RESOLUTION?.trim() ||
    process.env.SAPBOT_DISPLAY_RESOLUTION?.trim() ||
    "1280x800";
  const match = /^(\d{3,5})x(\d{3,5})(?:x\d+)?$/i.exec(raw);
  if (match) {
    const width = Number.parseInt(match[1] ?? "1280", 10);
    const height = Number.parseInt(match[2] ?? "800", 10);
    if (width >= 320 && height >= 240) {
      return { width, height };
    }
  }
  return { width: 1280, height: 800 };
}

/** Parse SOF0/SOF2 width and height directly from a JPEG buffer without spawning a subprocess. */
export function readJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    const segmentLength = buf.readUInt16BE(offset + 2);
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (offset + 8 < buf.length) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        if (width > 0 && height > 0) {
          return { width, height };
        }
      }
      break;
    }
    if (segmentLength < 2) break;
    offset += 2 + segmentLength;
  }
  return null;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export class RemoteDesktopService {
  private readonly deps: RemoteDesktopDeps;
  private readonly runExec: RemoteDesktopExecRunner;
  private readonly linuxStreams: LinuxCaptureStreamManager;
  private readonly sessions = new Map<string, RemoteDesktopSession>();
  private pendingSessionReservations = 0;
  private cachedDisplays: { fetchedAt: number; items: RemoteDisplayInfo[] } | null = null;
  private lastWakeAt = 0;

  constructor(deps: RemoteDesktopDeps) {
    this.deps = deps;
    this.runExec = deps.execRunner ?? defaultRemoteDesktopExecRunner;
    this.linuxStreams = new LinuxCaptureStreamManager(deps.linuxStreamChildFactory);
  }

  private getPlatform(): string {
    return this.deps.platform ?? process.platform;
  }

  private async wakeDisplayIfNeeded(force = false): Promise<void> {
    if (this.getPlatform() !== "darwin") return;
    if (await this.deps.isScreenLocked?.()) return;
    const now = Date.now();
    if (!force && now - this.lastWakeAt < 3_000) return;
    this.lastWakeAt = now;
    if (this.deps.wakeDisplay) {
      await this.deps.wakeDisplay().catch(() => {});
      return;
    }
    if (process.env.NODE_ENV === "test" && !this.deps.execRunner) {
      return;
    }
    await this.runExec("/usr/bin/caffeinate", ["-u", "-t", "5"], { timeout: 2500 }).catch(() => {});
  }

  private async detectLinuxDisplays(): Promise<RemoteDisplayInfo[]> {
    const displayEnv = process.env.DISPLAY?.trim() || ":99";
    const envGeom = parseLinuxEnvGeometry();
    let width = envGeom.width;
    let height = envGeom.height;

    try {
      const { stdout } = await this.runExec("xdpyinfo", [], {
        timeout: 3000,
        env: { DISPLAY: displayEnv },
      });
      const dimMatch = /dimensions:\s+(\d+)x(\d+)\s+pixels/i.exec(stdout);
      if (dimMatch) {
        const w = Number.parseInt(dimMatch[1] ?? "", 10);
        const h = Number.parseInt(dimMatch[2] ?? "", 10);
        if (w >= 320 && h >= 240) {
          width = w;
          height = h;
        }
      }
    } catch {
      try {
        const { stdout } = await this.runExec("xrandr", ["--current"], {
          timeout: 3000,
          env: { DISPLAY: displayEnv },
        });
        const curMatch = /current\s+(\d+)\s*x\s*(\d+)/i.exec(stdout);
        if (curMatch) {
          const w = Number.parseInt(curMatch[1] ?? "", 10);
          const h = Number.parseInt(curMatch[2] ?? "", 10);
          if (w >= 320 && h >= 240) {
            width = w;
            height = h;
          }
        }
      } catch {
        // Use envGeom fallback
      }
    }

    const displayItem: RemoteDisplayInfo = {
      id: "main",
      name: `VPS X11 Desktop (${displayEnv})`,
      displayIndex: 1,
      width,
      height,
      x: 0,
      y: 0,
      scaleFactor: 1,
      isPrimary: true,
    };
    return [displayItem];
  }

  async listDisplays(forceRefresh = false): Promise<RemoteDisplayInfo[]> {
    const platform = this.getPlatform();
    const cacheTtlMs = platform === "linux" ? 60_000 : 10_000;
    if (!forceRefresh && this.cachedDisplays && Date.now() - this.cachedDisplays.fetchedAt < cacheTtlMs) {
      return this.cachedDisplays.items;
    }

    if (this.deps.detectDisplays) {
      const items = await this.deps.detectDisplays();
      const safe = items.length > 0 ? items : [FALLBACK_DISPLAY];
      this.cachedDisplays = { fetchedAt: Date.now(), items: safe };
      return safe;
    }

    if (platform === "linux") {
      const linuxDisplays = await this.detectLinuxDisplays();
      this.cachedDisplays = { fetchedAt: Date.now(), items: linuxDisplays };
      return linuxDisplays;
    }

    if (platform !== "darwin") {
      this.cachedDisplays = { fetchedAt: Date.now(), items: [FALLBACK_DISPLAY] };
      return [FALLBACK_DISPLAY];
    }

    try {
      const jxa = `
        ObjC.import('AppKit');
        var screens = $.NSScreen.screens;
        var count = screens.count;
        var primaryH = count > 0 ? screens.objectAtIndex(0).frame.size.height : 900;
        var out = [];
        for (var i = 0; i < count; i++) {
          var s = screens.objectAtIndex(i);
          var f = s.frame;
          var desc = s.deviceDescription;
          var numObj = desc.objectForKey($.NSString.stringWithString('NSScreenNumber'));
          var idNum = numObj ? numObj.intValue : (i + 1);
          var rawName = ObjC.unwrap(s.localizedName);
          var scale = Number(s.backingScaleFactor) || 1;
          out.push({
            id: String(idNum),
            name: rawName ? String(rawName) : ('Display ' + (i + 1)),
            displayIndex: i + 1,
            width: Math.max(1, Math.round(f.size.width)),
            height: Math.max(1, Math.round(f.size.height)),
            x: Math.round(f.origin.x),
            y: Math.round(primaryH - (f.origin.y + f.size.height)),
            scaleFactor: scale,
            isPrimary: i === 0
          });
        }
        JSON.stringify(out);
      `;
      const { stdout } = await this.runExec("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxa], {
        timeout: 4000,
      });
      const parsed = JSON.parse(stdout.trim()) as RemoteDisplayInfo[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        this.cachedDisplays = { fetchedAt: Date.now(), items: parsed };
        return parsed;
      }
    } catch {
      // Fallback safely when running headless or without window-server permission.
    }

    this.cachedDisplays = { fetchedAt: Date.now(), items: [FALLBACK_DISPLAY] };
    return [FALLBACK_DISPLAY];
  }

  listSessions(): RemoteDesktopSession[] {
    return Array.from(this.sessions.values()).filter((s) => s.status === "active");
  }

  getSession(sessionId: string): RemoteDesktopSession | null {
    return this.sessions.get(sessionId) ?? null;
  }

  registerMirroredSession(session: RemoteDesktopSession): void {
    this.sessions.set(session.id, session);
    this.deps.onSessionUpdated?.(session);
  }

  /** Synchronously reserves a concurrent session slot to avoid TOCTOU races across awaits. */
  reserveSessionSlot(maxSessions: number): (() => void) | null {
    if (this.sessions.size + this.pendingSessionReservations >= maxSessions) {
      return null;
    }
    this.pendingSessionReservations += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.pendingSessionReservations = Math.max(0, this.pendingSessionReservations - 1);
    };
  }

  async getStatus(): Promise<RemoteDesktopStatus> {
    const settings = this.deps.getServerSettings();
    const displays = await this.listDisplays();
    return {
      enabled: settings.remoteDesktopEnabled,
      requireApproval: settings.remoteControlRequireApproval,
      platform: this.getPlatform(),
      displays,
      sessions: this.listSessions(),
    };
  }

  private async resolveDisplay(displayId?: string): Promise<RemoteDisplayInfo> {
    const displays = await this.listDisplays();
    if (displayId !== undefined) {
      const cleanId = displayId.trim();
      if (!cleanId || !/^[a-zA-Z0-9_-]{1,64}$/.test(cleanId)) {
        throw new Error(`Invalid displayId "${displayId}".`);
      }
      const exact = displays.find((d) => d.id === cleanId);
      if (!exact) {
        throw new Error(`Unknown display "${cleanId}".`);
      }
      return exact;
    }
    return displays.find((d) => d.isPrimary) ?? displays[0] ?? FALLBACK_DISPLAY;
  }

  async createSession(
    input: {
      clientName?: string;
      displayId?: string;
      fps?: number;
      maxWidth?: number;
    },
    options?: { requireEnabled?: boolean; skipApproval?: boolean },
  ): Promise<RemoteDesktopSession> {
    const settings = this.deps.getServerSettings();
    if (options?.requireEnabled !== false && !settings.remoteDesktopEnabled) {
      throw new Error("Remote Desktop is disabled in Server Settings.");
    }

    const clientName = input.clientName?.trim() || "Paired Mobile Device";
    if (!options?.skipApproval && settings.remoteControlRequireApproval) {
      if (!this.deps.requestApproval) {
        throw new Error(
          "Remote Desktop approval is required, but no interactive host approval handler is available.",
        );
      }
      const platform = this.getPlatform();
      const hostLabel = platform === "linux" ? "VPS" : platform === "win32" ? "Windows PC" : "Mac";
      const approved = await this.deps.requestApproval(
        "Remote Desktop Access Request",
        `${clientName} wants to view this ${hostLabel} screen and control pointer/keyboard input.`,
      );
      if (!approved) {
        throw new Error(`Remote Desktop access was denied on the host ${hostLabel}.`);
      }
    }

    await this.wakeDisplayIfNeeded(true);
    const display = await this.resolveDisplay(input.displayId);
    const now = new Date().toISOString();
    const rawFps = typeof input.fps === "number" && Number.isFinite(input.fps) ? input.fps : 4;
    const rawMaxWidth =
      typeof input.maxWidth === "number" && Number.isFinite(input.maxWidth) ? input.maxWidth : 1280;
    const session: RemoteDesktopSession = {
      id: randomUUID(),
      clientName,
      displayId: display.id,
      fps: Math.min(30, Math.max(1, Math.round(rawFps))),
      maxWidth: Math.min(3840, Math.max(320, Math.round(rawMaxWidth))),
      status: "active",
      createdAt: now,
      lastActivityAt: now,
    };

    this.sessions.set(session.id, session);
    this.deps.onSessionUpdated?.(session);
    return session;
  }

  async selectSessionDisplay(sessionId: string, displayId: string): Promise<RemoteDesktopSession | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (session.status !== "active") {
      return null;
    }
    const display = await this.resolveDisplay(displayId);
    const updated: RemoteDesktopSession = {
      ...session,
      displayId: display.id,
      lastActivityAt: new Date().toISOString(),
    };
    this.sessions.set(sessionId, updated);
    this.deps.onSessionUpdated?.(updated);
    return updated;
  }

  updateSessionStreamParams(
    sessionId: string,
    patch: { fps?: number; maxWidth?: number; displayId?: string },
  ): RemoteDesktopSession | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (session.status !== "active") {
      return null;
    }
    const nextFps =
      typeof patch.fps === "number" && Number.isFinite(patch.fps)
        ? Math.min(30, Math.max(1, Math.round(patch.fps)))
        : session.fps;
    const nextMaxWidth =
      typeof patch.maxWidth === "number" && Number.isFinite(patch.maxWidth)
        ? Math.min(3840, Math.max(320, Math.round(patch.maxWidth)))
        : session.maxWidth;
    let nextDisplayId = session.displayId;
    if (typeof patch.displayId === "string" && patch.displayId.trim()) {
      const candidateId = patch.displayId.trim();
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(candidateId)) {
        throw new Error(`Invalid displayId "${patch.displayId}".`);
      }
      if (
        session.target !== "mac-node" &&
        this.cachedDisplays &&
        !this.cachedDisplays.items.some((d) => d.id === candidateId)
      ) {
        throw new Error(`Unknown display "${candidateId}".`);
      }
      nextDisplayId = candidateId;
    }
    const updated: RemoteDesktopSession = {
      ...session,
      fps: nextFps,
      maxWidth: nextMaxWidth,
      displayId: nextDisplayId,
      lastActivityAt: new Date().toISOString(),
    };
    this.sessions.set(sessionId, updated);
    return updated;
  }

  closeSession(sessionId: string): RemoteDesktopSession | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const closed: RemoteDesktopSession = {
      ...session,
      status: "closed",
      lastActivityAt: new Date().toISOString(),
    };
    this.sessions.delete(sessionId);
    this.deps.onSessionUpdated?.(closed);
    return closed;
  }

  closeAllSessions(): void {
    this.recentFrames.clear();
    this.linuxStreams.disposeAll();
    for (const id of [...this.sessions.keys()]) {
      this.closeSession(id);
    }
  }

  canUsePersistentLinuxStream(): boolean {
    if (this.getPlatform() !== "linux") return false;
    if (this.deps.captureJpeg || this.deps.execRunner) return false;
    return true;
  }

  notifyInputActivity(): void {
    this.linuxStreams.notifyInputActivity();
  }

  async subscribeLinuxStream(options: {
    displayId?: string;
    fps: number;
    maxWidth: number;
    codec: RemoteDesktopVideoCodec;
    sessionId?: string;
    requireEnabled?: boolean;
    onPacket: (packet: LinuxCapturePacket) => void;
    onError?: (err: Error) => void;
  }): Promise<() => void> {
    const settings = this.deps.getServerSettings();
    if (options.requireEnabled !== false && !settings.remoteDesktopEnabled) {
      throw new Error("Remote Desktop is disabled in Server Settings.");
    }
    if (options.requireEnabled !== false) {
      this.requireAuthorizedSession(options.sessionId, settings.remoteControlRequireApproval);
    }
    const display = await this.resolveDisplay(options.displayId);
    return this.linuxStreams.subscribe({
      display,
      fps: options.fps,
      maxWidth: options.maxWidth,
      codec: options.codec,
      onPacket: options.onPacket,
      onError: options.onError,
    });
  }

  requireAuthorizedSession(
    sessionId: string | undefined,
    requireApproval: boolean,
  ): RemoteDesktopSession | undefined {
    if (sessionId) {
      const existing = this.sessions.get(sessionId);
      if (existing?.status !== "active") {
        throw new Error(`Remote Desktop session "${sessionId}" is not active.`);
      }
      const updated = { ...existing, lastActivityAt: new Date().toISOString() };
      this.sessions.set(updated.id, updated);
      return updated;
    }

    if (requireApproval) {
      throw new Error("Remote Desktop approval required: provide an active approved sessionId.");
    }

    return undefined;
  }

  async captureFrame(options?: {
    displayId?: string;
    maxWidth?: number;
    requireEnabled?: boolean;
    requireSession?: boolean;
    sessionId?: string;
  }): Promise<RemoteDesktopFrame> {
    const settings = this.deps.getServerSettings();
    if (options?.requireEnabled !== false && !settings.remoteDesktopEnabled) {
      throw new Error("Remote Desktop is disabled in Server Settings.");
    }
    const shouldRequireSession = options?.requireSession ?? options?.requireEnabled !== false;
    if (shouldRequireSession) {
      this.requireAuthorizedSession(
        options?.sessionId,
        options?.requireSession === true ? true : settings.remoteControlRequireApproval,
      );
    }

    const display = await this.resolveDisplay(options?.displayId);
    const maxWidth = Math.min(3840, Math.max(320, Math.round(options?.maxWidth ?? 1280)));

    if (this.deps.captureJpeg) {
      const captured = await this.deps.captureJpeg(display, maxWidth);
      return {
        displayId: display.id,
        width: captured.width,
        height: captured.height,
        timestamp: new Date().toISOString(),
        imageBase64: captured.buffer.toString("base64"),
        byteLength: captured.buffer.byteLength,
      };
    }

    const platform = this.getPlatform();
    if (platform === "linux") {
      return this.captureLinuxFrame(display, maxWidth);
    }

    if (platform !== "darwin") {
      throw new Error(
        "Native screen capture requires macOS (screencapture) or Linux X11 (Xvfb/ffmpeg/scrot).",
      );
    }

    if (await this.deps.isScreenLocked?.()) {
      throw new Error(
        "Mac display is locked (Lock Screen). Unlock your Mac or use Apple Screen Sharing (VNC); macOS blocks screen capture while on the Lock Screen.",
      );
    }

    const tmpFile = path.join(os.tmpdir(), `sapbot-rd-${randomUUID()}.jpg`);
    try {
      const captureArgs = ["-x", "-C", "-t", "jpg", "-D", String(display.displayIndex), tmpFile];
      try {
        await this.runExec("/usr/sbin/screencapture", captureArgs, { timeout: 8000 });
      } catch (firstErr) {
        const msg = `${firstErr instanceof Error ? firstErr.message : String(firstErr)}\n${
          typeof firstErr === "object" && firstErr !== null && "stderr" in firstErr
            ? String((firstErr as { stderr?: unknown }).stderr ?? "")
            : ""
        }`.toLowerCase();
        if (msg.includes("could not create image from display")) {
          await this.wakeDisplayIfNeeded(true);
          await new Promise((resolve) => setTimeout(resolve, 220));
          await this.runExec("/usr/sbin/screencapture", captureArgs, { timeout: 8000 });
        } else {
          throw firstErr;
        }
      }

      // Resize cleanly with macOS sips when backing pixels exceed requested maxWidth.
      if (maxWidth < Math.round(display.width * display.scaleFactor)) {
        await this.runExec("/usr/bin/sips", ["--resampleWidth", String(maxWidth), tmpFile], {
          timeout: 5000,
        }).catch(() => {});
      }

      const buf = await readFile(tmpFile);
      const dims = readJpegDimensions(buf);
      return {
        displayId: display.id,
        width: dims?.width ?? display.width,
        height: dims?.height ?? display.height,
        timestamp: new Date().toISOString(),
        imageBase64: buf.toString("base64"),
        byteLength: buf.byteLength,
      };
    } catch (err) {
      throw await this.formatCaptureError(err);
    } finally {
      await unlink(tmpFile).catch(() => {});
    }
  }

  private readonly capturePool = new TaskPool(1);
  private readonly recentFrames = new ProbeCache<RemoteDesktopFrame>(150);
  private captureLinuxFrame(display: RemoteDisplayInfo, maxWidth: number): Promise<RemoteDesktopFrame> {
    const key = JSON.stringify([process.env.DISPLAY, display.id, display.width, display.height, maxWidth]);
    return this.recentFrames.get(key, () =>
      this.capturePool.run(() => this.captureLinuxFrameOnce(display, maxWidth)),
    );
  }
  private async captureLinuxFrameOnce(
    display: RemoteDisplayInfo,
    maxWidth: number,
  ): Promise<RemoteDesktopFrame> {
    // Reuse recent in-memory frame when a persistent MJPEG stream is already active at >= requested width.
    const cachedSnap = this.linuxStreams.getLatestJpegSnapshot(display.id);
    if (cachedSnap && cachedSnap.width >= maxWidth) {
      return {
        displayId: display.id,
        width: cachedSnap.width,
        height: cachedSnap.height,
        timestamp: cachedSnap.timestamp,
        imageBase64: cachedSnap.payload.toString("base64"),
        byteLength: cachedSnap.payload.byteLength,
      };
    }

    const displayEnv = process.env.DISPLAY?.trim() || ":99";
    const tmpFile = path.join(os.tmpdir(), `sapbot-rd-linux-${randomUUID()}.jpg`);
    const scaleArgs = maxWidth < display.width ? ["-vf", `scale='min(${maxWidth},iw)':-2`] : [];

    const attempts: Array<{ bin: string; args: string[] }> = [
      {
        bin: "ffmpeg",
        args: [
          "-y",
          "-loglevel",
          "error",
          "-f",
          "x11grab",
          "-video_size",
          `${display.width}x${display.height}`,
          "-i",
          `${displayEnv}+${display.x},${display.y}`,
          "-frames:v",
          "1",
          ...scaleArgs,
          "-q:v",
          "6",
          tmpFile,
        ],
      },
      {
        bin: "scrot",
        args: ["-o", "-q", "80", tmpFile],
      },
      {
        bin: "import",
        args: ["-window", "root", "-quality", "80", tmpFile],
      },
    ];

    try {
      let captured = false;
      let lastErr: unknown = null;
      for (const attempt of attempts) {
        try {
          await this.runExec(attempt.bin, attempt.args, {
            timeout: 8000,
            env: { DISPLAY: displayEnv },
          });
          captured = true;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!captured) {
        throw lastErr instanceof Error
          ? lastErr
          : new Error(
              `Failed to capture Linux X11 display (${displayEnv}). Ensure Xvfb is running and ffmpeg, scrot, or imagemagick is installed.`,
            );
      }

      const buf = await readFile(tmpFile);
      const dims = readJpegDimensions(buf);
      return {
        displayId: display.id,
        width: dims?.width ?? display.width,
        height: dims?.height ?? display.height,
        timestamp: new Date().toISOString(),
        imageBase64: buf.toString("base64"),
        byteLength: buf.byteLength,
      };
    } finally {
      await unlink(tmpFile).catch(() => {});
    }
  }

  private async formatCaptureError(err: unknown): Promise<Error> {
    if (await this.deps.isScreenLocked?.()) {
      return new Error(
        "Mac display is locked (Lock Screen). Unlock your Mac or use Apple Screen Sharing (VNC); macOS blocks screen capture while on the Lock Screen.",
      );
    }
    if ((await this.deps.hasScreenCaptureAccess?.()) === false) {
      return new Error(
        "Screen Recording permission is not enabled for SapBot/Electron in System Settings → Privacy & Security → Screen & System Audio Recording.",
      );
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const stderr =
      typeof err === "object" && err !== null && "stderr" in err
        ? String((err as { stderr?: unknown }).stderr ?? "")
        : "";
    const combined = `${rawMsg}\n${stderr}`.toLowerCase();
    if (
      combined.includes("could not create image from display") ||
      combined.includes("not permitted") ||
      combined.includes("cannot record")
    ) {
      return new Error(
        "Failed to capture Mac screen: the Mac display may be locked/asleep or Screen Recording permission has not been granted in System Settings → Privacy & Security.",
      );
    }
    return err instanceof Error ? err : new Error(rawMsg);
  }

  async dispatchInput(
    input: RemoteDesktopInput,
    options?: { requireEnabled?: boolean; requireSession?: boolean },
  ): Promise<RemoteDesktopInputResult> {
    const settings = this.deps.getServerSettings();
    if (options?.requireEnabled !== false && !settings.remoteDesktopEnabled) {
      throw new Error("Remote Desktop is disabled in Server Settings.");
    }

    const shouldRequireSession = options?.requireSession ?? options?.requireEnabled !== false;
    const session = shouldRequireSession
      ? this.requireAuthorizedSession(
          input.sessionId,
          options?.requireSession === true ? true : settings.remoteControlRequireApproval,
        )
      : input.sessionId
        ? this.sessions.get(input.sessionId)
        : undefined;

    await this.wakeDisplayIfNeeded();
    this.linuxStreams.notifyInputActivity();

    if (input.type === "mouse") {
      const display = await this.resolveDisplay(input.displayId ?? session?.displayId);
      const nx = clampUnit(input.nx);
      const ny = clampUnit(input.ny);
      const absX = display.x + Math.round(nx * Math.max(1, display.width - 1));
      const absY = display.y + Math.round(ny * Math.max(1, display.height - 1));

      const result = await this.deps.computerUse.executeAuthorized({
        action: input.action,
        x: absX,
        y: absY,
        deltaX: input.scrollX,
        deltaY: input.deltaY ?? input.scrollY,
      });

      return {
        ok: result.ok,
        type: "mouse",
        summary: result.summary,
        x: absX,
        y: absY,
        data: result.data,
      };
    }

    if (input.type === "keyboard") {
      const result = await this.deps.computerUse.executeAuthorized({
        action: input.action === "paste" ? "paste_text" : input.action,
        text: input.text,
        keys: input.keys,
      });
      return {
        ok: result.ok,
        type: "keyboard",
        summary: result.summary,
        data: result.data,
      };
    }

    if (input.type === "app") {
      if ((input.action === "open" || input.action === "activate") && !input.appName) {
        throw new Error("Provide `appName` to open or activate an application.");
      }
      const mappedAction =
        input.action === "list"
          ? "list_apps"
          : input.action === "active_window"
            ? "active_window"
            : "open_app";
      const result = await this.deps.computerUse.executeAuthorized({
        action: mappedAction,
        appName: input.appName,
      });
      return {
        ok: result.ok,
        type: "app",
        summary: result.summary,
        data: result.data,
      };
    }

    const result = await this.deps.computerUse.executeAuthorized({
      action: input.action === "get" ? "clipboard_get" : "clipboard_set",
      text: input.text,
    });
    return {
      ok: result.ok,
      type: "clipboard",
      summary: result.summary,
      data: result.data,
    };
  }
}
