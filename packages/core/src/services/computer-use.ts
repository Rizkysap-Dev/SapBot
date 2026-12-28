import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  ComputerUseActionInput,
  ComputerUseReadinessReason,
  ComputerUseResult,
} from "@sapbot/contracts";
import { terminateChildProcess } from "../runtime/resource-guards.js";
import { resolveChromiumSandboxArgs } from "../tools/network-security.js";

const execFileAsync = promisify(execFile);

export type ComputerUseHighlightHandler = (payload: {
  x: number;
  y: number;
  action: string;
  label?: string;
}) => void;

export type ComputerUseExecRunner = (
  file: string,
  args: readonly string[],
  options?: { timeout?: number; stdin?: string; env?: NodeJS.ProcessEnv },
) => Promise<{ stdout: string; stderr: string }>;

function defaultExecRunner(
  file: string,
  args: readonly string[],
  options?: { timeout?: number; stdin?: string; env?: NodeJS.ProcessEnv },
): Promise<{ stdout: string; stderr: string }> {
  const timeout = options?.timeout ?? 15_000;
  const execOpts = { timeout, env: options?.env, killSignal: "SIGKILL" as const };
  if (options?.stdin !== undefined) {
    return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      const proc = execFile(file, [...args], execOpts, (err, stdout, stderr) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      });
      proc.on("error", reject);
      proc.stdin?.end(options.stdin, "utf8");
    });
  }
  return execFileAsync(file, [...args], execOpts).then((res) => ({
    stdout: String(res.stdout ?? ""),
    stderr: String(res.stderr ?? ""),
  }));
}

export interface XdotoolPipeProcess {
  stdin: { write: (chunk: string) => boolean; end: () => void } | null;
  stdout: NodeJS.ReadableStream | null;
  stderr: NodeJS.ReadableStream | null;
  killed: boolean;
  kill: (signal?: NodeJS.Signals | number) => boolean;
  on(event: "error", listener: (err: Error) => void): unknown;
  on(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
}

export type XdotoolPipeFactory = (env: NodeJS.ProcessEnv) => XdotoolPipeProcess;

const SAFE_XDOTOOL_INLINE_TEXT = /^[A-Za-z0-9 .,?!:;/@_+\-=()%&*]+$/;

function formatXdotoolPipeCommand(args: readonly string[]): string | null {
  if (args.length === 0) return null;
  const cmd = args[0];
  if (cmd === "mousemove" || cmd === "click" || cmd === "key") {
    // Reject tokens containing control/whitespace/quote characters so line framing stays exact.
    if (args.some((tok) => /[\0\r\n"'`\\#$]|\s/.test(tok))) {
      return null;
    }
    return args.join(" ");
  }
  if (cmd === "type") {
    // Expect: ["type", "--clearmodifiers", "--delay", "0" | "12", "--", text]
    const dashDashIdx = args.indexOf("--");
    if (dashDashIdx === -1 || dashDashIdx !== args.length - 2) return null;
    const text = args[args.length - 1] ?? "";
    if (!text || text.length > 120 || !SAFE_XDOTOOL_INLINE_TEXT.test(text)) {
      return null;
    }
    const prefix = args.slice(0, dashDashIdx);
    if (prefix.some((tok) => /[\0\r\n"'`\\#$]|\s/.test(tok))) {
      return null;
    }
    return `${prefix.join(" ")} -- "${text}"`;
  }
  return null;
}

/**
 * Maintains a single persistent `xdotool -` stdin pipe on Linux X11 so clicks, pointer moves,
 * hotkeys, and short text runs execute without per-event process spawn overhead.
 */
export class LinuxXdotoolPipeWorker {
  private readonly getEnv: () => NodeJS.ProcessEnv;
  private readonly spawnPipe: XdotoolPipeFactory;
  private proc: XdotoolPipeProcess | null = null;
  private stdoutBuf = "";
  private queue: Promise<void> = Promise.resolve();
  private pendingWaiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(getEnv: () => NodeJS.ProcessEnv, spawnPipe?: XdotoolPipeFactory) {
    this.getEnv = getEnv;
    this.spawnPipe =
      spawnPipe ??
      ((env) =>
        spawn("xdotool", ["-"], {
          env,
          stdio: ["pipe", "pipe", "ignore"],
        }) as unknown as XdotoolPipeProcess);
  }

  private rejectAllWaiters(reason: string): void {
    while (this.pendingWaiters.length > 0) {
      const waiter = this.pendingWaiters.shift();
      if (!waiter) continue;
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
  }

  private ensureProcess(): XdotoolPipeProcess {
    if (this.proc && !this.proc.killed && this.proc.stdin) {
      return this.proc;
    }
    const child = this.spawnPipe(this.getEnv());
    this.proc = child;
    this.stdoutBuf = "";

    child.stdout?.on("data", (chunk: Uint8Array | string) => {
      this.stdoutBuf += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      let nlIdx = this.stdoutBuf.indexOf("\n");
      while (nlIdx >= 0) {
        const line = this.stdoutBuf.slice(0, nlIdx);
        this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1);
        if (line.includes("x:") && this.pendingWaiters.length > 0) {
          const waiter = this.pendingWaiters.shift();
          if (waiter) {
            clearTimeout(waiter.timer);
            waiter.resolve();
          }
        }
        nlIdx = this.stdoutBuf.indexOf("\n");
      }
    });

    child.on("error", (err) => {
      if (this.proc === child) this.proc = null;
      this.rejectAllWaiters(err instanceof Error ? err.message : "xdotool pipe error");
    });

    child.on("exit", (code) => {
      if (this.proc === child) this.proc = null;
      this.rejectAllWaiters(`xdotool pipe exited with code ${String(code)}`);
    });

    return child;
  }

  runCommandLine(commandLine: string, timeoutMs = 4_000): Promise<void> {
    const task = this.queue.then(
      () =>
        new Promise<void>((resolve, reject) => {
          let proc: XdotoolPipeProcess;
          try {
            proc = this.ensureProcess();
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
            return;
          }
          if (!proc.stdin || proc.killed) {
            reject(new Error("xdotool stdin unavailable"));
            return;
          }

          const timer = setTimeout(() => {
            const idx = this.pendingWaiters.findIndex((w) => w.timer === timer);
            if (idx >= 0) this.pendingWaiters.splice(idx, 1);
            this.dispose();
            reject(new Error("xdotool pipe command timed out"));
          }, timeoutMs);
          timer.unref?.();

          const waiter = { resolve, reject, timer };
          this.pendingWaiters.push(waiter);

          try {
            // Appending getmouselocation forces a synchronous newline fence once X11 finishes the action.
            proc.stdin.write(`${commandLine}\ngetmouselocation\n`);
          } catch (err) {
            const idx = this.pendingWaiters.indexOf(waiter);
            if (idx >= 0) this.pendingWaiters.splice(idx, 1);
            clearTimeout(timer);
            this.dispose();
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        }),
    );

    this.queue = task.catch(() => {});
    return task;
  }

  dispose(): void {
    const child = this.proc;
    this.proc = null;
    this.stdoutBuf = "";
    this.rejectAllWaiters("xdotool pipe disposed");
    if (child && !child.killed) {
      try {
        child.stdin?.end();
      } catch {
        // Ignore teardown race
      } finally {
        terminateChildProcess(child);
      }
    }
  }
}

export type MacOsJxaPipeFactory = () => XdotoolPipeProcess;

const MACOS_JXA_PERSISTENT_WORKER_SCRIPT = `
ObjC.import("Foundation");
ObjC.import("CoreGraphics");
var stdin = $.NSFileHandle.fileHandleWithStandardInput;
var stdout = $.NSFileHandle.fileHandleWithStandardOutput;
var buf = "";
function writeLine(s) {
  stdout.writeData($(s + "\\n").dataUsingEncoding($.NSUTF8StringEncoding));
}
var running = true;
while (running) {
  var data = stdin.availableData;
  if (!data || Number(data.length) === 0) break;
  var nsStr = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding);
  if (!nsStr || nsStr.isNil()) break;
  buf += ObjC.unwrap(nsStr);
  var nl;
  while ((nl = buf.indexOf("\\n")) >= 0) {
    var line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    if (line === "QUIT") { running = false; break; }
    try {
      var cmd = JSON.parse(line);
      var pt = $.CGPointMake(cmd.x || 0, cmd.y || 0);
      var k = cmd.kind;
      if (k === "move") {
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, 0));
      } else if (k === "click") {
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft));
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft));
      } else if (k === "double_click") {
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft));
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft));
        delay(0.05);
        var d2 = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft);
        $.CGEventSetIntegerValueField(d2, $.kCGMouseEventClickState, 2);
        var u2 = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft);
        $.CGEventSetIntegerValueField(u2, $.kCGMouseEventClickState, 2);
        $.CGEventPost($.kCGHIDEventTap, d2);
        $.CGEventPost($.kCGHIDEventTap, u2);
      } else if (k === "right_click") {
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventRightMouseDown, pt, $.kCGMouseButtonRight));
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventRightMouseUp, pt, $.kCGMouseButtonRight));
      } else if (k === "mouse_down") {
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft));
      } else if (k === "mouse_drag") {
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, pt, $.kCGMouseButtonLeft));
      } else if (k === "mouse_up") {
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft));
      } else if (k === "scroll") {
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, 0));
        $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateScrollWheelEvent(null, 0, 2, cmd.dy || 0, cmd.dx || 0));
      }
      writeLine("OK:" + (cmd.id || 0));
    } catch (e) {
      writeLine("ERR:" + String(e));
    }
  }
}
`;

/**
 * Maintains a single persistent macOS JXA CoreGraphics worker over stdin/stdout so mouse
 * clicks, drags, moves, and scrolls execute in ~1ms instead of spawning `osascript` per action.
 */
export class MacOsJxaInputWorker {
  private readonly spawnPipe: MacOsJxaPipeFactory;
  private proc: XdotoolPipeProcess | null = null;
  private stdoutBuf = "";
  private nextId = 1;
  private queue: Promise<void> = Promise.resolve();
  private pendingWaiters: Array<{
    resolve: () => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(spawnPipe?: MacOsJxaPipeFactory) {
    this.spawnPipe =
      spawnPipe ??
      (() =>
        spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", MACOS_JXA_PERSISTENT_WORKER_SCRIPT], {
          stdio: ["pipe", "pipe", "ignore"],
        }) as unknown as XdotoolPipeProcess);
  }

  private rejectAllWaiters(reason: string): void {
    while (this.pendingWaiters.length > 0) {
      const waiter = this.pendingWaiters.shift();
      if (!waiter) continue;
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
  }

  private ensureProcess(): XdotoolPipeProcess {
    if (this.proc && !this.proc.killed && this.proc.stdin) {
      return this.proc;
    }
    const child = this.spawnPipe();
    this.proc = child;
    this.stdoutBuf = "";

    child.stdout?.on("data", (chunk: Uint8Array | string) => {
      this.stdoutBuf += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      let nlIdx = this.stdoutBuf.indexOf("\n");
      while (nlIdx >= 0) {
        const line = this.stdoutBuf.slice(0, nlIdx).trim();
        this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1);
        if (this.pendingWaiters.length > 0 && (line.startsWith("OK:") || line.startsWith("ERR:"))) {
          const waiter = this.pendingWaiters.shift();
          if (waiter) {
            clearTimeout(waiter.timer);
            if (line.startsWith("ERR:")) {
              waiter.reject(new Error(line.slice(4) || "macOS JXA input error"));
            } else {
              waiter.resolve();
            }
          }
        }
        nlIdx = this.stdoutBuf.indexOf("\n");
      }
    });

    child.on("error", (err) => {
      if (this.proc === child) this.proc = null;
      this.rejectAllWaiters(err instanceof Error ? err.message : "macOS JXA pipe error");
    });

    child.on("exit", (code) => {
      if (this.proc === child) this.proc = null;
      this.rejectAllWaiters(`macOS JXA pipe exited with code ${String(code)}`);
    });

    return child;
  }

  sendMouseEvent(
    payload: { kind: string; x: number; y: number; dx: number; dy: number },
    timeoutMs = 5_000,
  ): Promise<void> {
    const task = this.queue.then(
      () =>
        new Promise<void>((resolve, reject) => {
          let proc: XdotoolPipeProcess;
          try {
            proc = this.ensureProcess();
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
            return;
          }
          if (!proc.stdin || proc.killed) {
            reject(new Error("macOS JXA stdin unavailable"));
            return;
          }
          const timer = setTimeout(() => {
            const idx = this.pendingWaiters.findIndex((w) => w.timer === timer);
            if (idx >= 0) this.pendingWaiters.splice(idx, 1);
            this.dispose();
            reject(new Error("macOS JXA input command timed out"));
          }, timeoutMs);
          timer.unref?.();

          const waiter = { resolve, reject, timer };
          this.pendingWaiters.push(waiter);

          try {
            const id = this.nextId++;
            proc.stdin.write(`${JSON.stringify({ id, ...payload })}\n`);
          } catch (err) {
            const idx = this.pendingWaiters.indexOf(waiter);
            if (idx >= 0) this.pendingWaiters.splice(idx, 1);
            clearTimeout(timer);
            this.dispose();
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        }),
    );

    this.queue = task.catch(() => {});
    return task;
  }

  dispose(): void {
    const child = this.proc;
    this.proc = null;
    this.stdoutBuf = "";
    this.rejectAllWaiters("macOS JXA pipe disposed");
    if (child && !child.killed) {
      try {
        child.stdin?.write("QUIT\n");
        child.stdin?.end();
      } catch {
        // Ignore teardown race
      } finally {
        terminateChildProcess(child);
      }
    }
  }
}

export interface ComputerUseStatusData {
  enabled: boolean;
  ready: boolean;
  reason: ComputerUseReadinessReason;
  platform: string;
  display?: string;
  driverAvailable?: boolean;
  displayAvailable?: boolean;
  actionableMessage?: string;
}

export interface ComputerUseControllerOptions {
  linuxDisplay?: string | (() => string);
}

interface LinuxReadinessProbeResult {
  ready: boolean;
  reason: "ready" | "driver_missing" | "display_unavailable";
  driverAvailable: boolean;
  displayAvailable: boolean;
  actionableMessage?: string;
}

function combineExecErrorText(err: unknown): string {
  if (!err || typeof err !== "object") return String(err ?? "");
  const rec = err as { message?: unknown; stderr?: unknown; stdout?: unknown; code?: unknown };
  return [rec.message, rec.stderr, rec.stdout, rec.code]
    .filter((part) => part !== undefined && part !== null)
    .map((part) => String(part))
    .join(" ");
}

function classifyLinuxExecError(err: unknown): "driver_missing" | "display_unavailable" | null {
  if (typeof err === "object" && err !== null && "computerUseReason" in err) {
    const tagged = (err as { computerUseReason?: unknown }).computerUseReason;
    if (tagged === "driver_missing" || tagged === "display_unavailable") {
      return tagged;
    }
  }
  const code =
    typeof err === "object" && err !== null && "code" in err ? (err as { code?: unknown }).code : undefined;
  const combined = combineExecErrorText(err);
  if (code === "ENOENT" || /\bENOENT\b|command not found/i.test(combined)) {
    return "driver_missing";
  }
  if (
    /can't open display|cannot open display|unable to open display|no display|failed creating new xdo instance|xdo_new|invalid mit-magic-cookie|authorization required/i.test(
      combined,
    )
  ) {
    return "display_unavailable";
  }
  return null;
}

export class ComputerUseController {
  private enabled = false;
  private onHighlight: ComputerUseHighlightHandler | null = null;
  private readonly platform: string;
  private readonly runExec: ComputerUseExecRunner;
  private readonly xdotoolWorker: LinuxXdotoolPipeWorker | null;
  private readonly macJxaWorker: MacOsJxaInputWorker | null;
  private readonly linuxDisplayOption?: string | (() => string);

  constructor(
    initialEnabled = false,
    platform: string = process.platform,
    execRunner?: ComputerUseExecRunner,
    xdotoolPipeFactory?: XdotoolPipeFactory,
    macJxaPipeFactory?: MacOsJxaPipeFactory,
    options?: ComputerUseControllerOptions,
  ) {
    this.enabled = initialEnabled;
    this.platform = platform;
    this.runExec = execRunner ?? defaultExecRunner;
    this.linuxDisplayOption = options?.linuxDisplay;
    const allowLinuxPipe = platform === "linux" && (!execRunner || Boolean(xdotoolPipeFactory));
    this.xdotoolWorker = allowLinuxPipe
      ? new LinuxXdotoolPipeWorker(
          () => ({ ...process.env, DISPLAY: this.#linuxDisplay() }),
          xdotoolPipeFactory,
        )
      : null;
    const allowMacPipe = platform === "darwin" && (!execRunner || Boolean(macJxaPipeFactory));
    this.macJxaWorker = allowMacPipe ? new MacOsJxaInputWorker(macJxaPipeFactory) : null;
  }

  dispose(): void {
    this.xdotoolWorker?.dispose();
    this.macJxaWorker?.dispose();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): boolean {
    this.enabled = enabled;
    return this.enabled;
  }

  setHighlightHandler(handler: ComputerUseHighlightHandler | null): void {
    this.onHighlight = handler;
  }

  #emitHighlight(x: number, y: number, action: string, label?: string): void {
    this.onHighlight?.({
      x: Math.round(x),
      y: Math.round(y),
      action,
      label,
    });
  }

  #linuxDisplay(): string {
    if (typeof this.linuxDisplayOption === "function") {
      return this.linuxDisplayOption().trim() || ":99";
    }
    if (typeof this.linuxDisplayOption === "string" && this.linuxDisplayOption.trim()) {
      return this.linuxDisplayOption.trim();
    }
    return process.env.DISPLAY?.trim() || ":99";
  }

  async #probeLinuxReadiness(): Promise<LinuxReadinessProbeResult> {
    const display = this.#linuxDisplay();
    try {
      await this.runExec("xdotool", ["getdisplaygeometry"], {
        timeout: 3_000,
        env: { ...process.env, DISPLAY: display },
      });
      return {
        ready: true,
        reason: "ready",
        driverAvailable: true,
        displayAvailable: true,
      };
    } catch (err) {
      const classified = classifyLinuxExecError(err);
      if (classified === "driver_missing") {
        return {
          ready: false,
          reason: "driver_missing",
          driverAvailable: false,
          displayAvailable: false,
          actionableMessage:
            "Linux X11 Computer Use driver (xdotool) is missing. Install xdotool (and scrot or ffmpeg for screenshots).",
        };
      }
      return {
        ready: false,
        reason: "display_unavailable",
        driverAvailable: true,
        displayAvailable: false,
        actionableMessage: `Linux X11 display (${display}) is unavailable. Start Xvfb or export a valid DISPLAY before running Computer Use.`,
      };
    }
  }

  async #runLinuxExec(
    file: string,
    args: readonly string[],
    options?: { timeout?: number; stdin?: string },
  ): Promise<{ stdout: string; stderr: string }> {
    if (file === "xdotool" && options?.stdin === undefined && this.xdotoolWorker) {
      const pipeLine = formatXdotoolPipeCommand(args);
      if (pipeLine) {
        try {
          await this.xdotoolWorker.runCommandLine(pipeLine, Math.min(4_000, options?.timeout ?? 4_000));
          return { stdout: "", stderr: "" };
        } catch {
          // Fall back cleanly to one-shot xdotool exec if persistent pipe fails or exits.
        }
      }
    }
    return this.runExec(file, args, {
      ...options,
      env: { ...process.env, DISPLAY: this.#linuxDisplay() },
    });
  }

  async #runMouseEvent(
    kind:
      | "move"
      | "click"
      | "double_click"
      | "right_click"
      | "mouse_down"
      | "mouse_drag"
      | "mouse_up"
      | "scroll",
    x: number,
    y: number,
    deltaY = 0,
    deltaX = 0,
  ): Promise<void> {
    if (this.platform !== "darwin" && this.platform !== "linux") {
      throw new Error(`GUI pointer action "${kind}" requires macOS CoreGraphics or Linux X11.`);
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error("Mouse coordinates must be finite numbers.");
    }
    const safeX = Math.round(x);
    const safeY = Math.round(y);
    const hasCustomScroll =
      (Number.isFinite(deltaY) && deltaY !== 0) || (Number.isFinite(deltaX) && deltaX !== 0);
    const safeDeltaY = hasCustomScroll ? (Number.isFinite(deltaY) ? Math.round(deltaY) : 0) : -120;
    const safeDeltaX = Number.isFinite(deltaX) ? Math.round(deltaX) : 0;

    if (this.platform === "linux") {
      const xStr = String(safeX);
      const yStr = String(safeY);
      if (kind === "move" || kind === "mouse_drag") {
        await this.#runLinuxExec("xdotool", ["mousemove", xStr, yStr], { timeout: 10_000 });
        return;
      }
      if (kind === "mouse_down") {
        await this.#runLinuxExec("xdotool", ["mousemove", xStr, yStr, "mousedown", "1"], { timeout: 10_000 });
        return;
      }
      if (kind === "mouse_up") {
        await this.#runLinuxExec("xdotool", ["mousemove", xStr, yStr, "mouseup", "1"], { timeout: 10_000 });
        return;
      }
      if (kind === "right_click") {
        await this.#runLinuxExec("xdotool", ["mousemove", xStr, yStr, "click", "3"], { timeout: 10_000 });
        return;
      }
      if (kind === "double_click") {
        await this.#runLinuxExec(
          "xdotool",
          ["mousemove", xStr, yStr, "click", "--repeat", "2", "--delay", "50", "1"],
          { timeout: 10_000 },
        );
        return;
      }
      if (kind === "scroll") {
        await this.#runLinuxExec("xdotool", ["mousemove", xStr, yStr], { timeout: 10_000 });
        if (safeDeltaY !== 0) {
          const btnY = safeDeltaY < 0 ? "5" : "4";
          const repeatsY = String(Math.min(20, Math.max(1, Math.round(Math.abs(safeDeltaY) / 100))));
          await this.#runLinuxExec("xdotool", ["click", "--repeat", repeatsY, btnY], { timeout: 10_000 });
        }
        if (safeDeltaX !== 0) {
          const btnX = safeDeltaX < 0 ? "7" : "6";
          const repeatsX = String(Math.min(20, Math.max(1, Math.round(Math.abs(safeDeltaX) / 100))));
          await this.#runLinuxExec("xdotool", ["click", "--repeat", repeatsX, btnX], { timeout: 10_000 });
        }
        return;
      }
      await this.#runLinuxExec("xdotool", ["mousemove", xStr, yStr, "click", "1"], { timeout: 10_000 });
      return;
    }

    if (this.macJxaWorker) {
      try {
        await this.macJxaWorker.sendMouseEvent({
          kind,
          x: safeX,
          y: safeY,
          dx: safeDeltaX,
          dy: safeDeltaY,
        });
        return;
      } catch {
        // Fall back cleanly to one-shot osascript if persistent worker fails.
      }
    }

    const script =
      kind === "scroll"
        ? `
          ObjC.import('CoreGraphics');
          var pt = $.CGPointMake(${safeX}, ${safeY});
          var move = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, 0);
          $.CGEventPost($.kCGHIDEventTap, move);
          var wheel = $.CGEventCreateScrollWheelEvent(null, 0, 2, ${safeDeltaY}, ${safeDeltaX});
          $.CGEventPost($.kCGHIDEventTap, wheel);
        `
        : kind === "move"
          ? `
            ObjC.import('CoreGraphics');
            var pt = $.CGPointMake(${safeX}, ${safeY});
            var ev = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, pt, 0);
            $.CGEventPost($.kCGHIDEventTap, ev);
          `
          : kind === "mouse_down"
            ? `
              ObjC.import('CoreGraphics');
              var pt = $.CGPointMake(${safeX}, ${safeY});
              var down = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft);
              $.CGEventPost($.kCGHIDEventTap, down);
            `
            : kind === "mouse_drag"
              ? `
                ObjC.import('CoreGraphics');
                var pt = $.CGPointMake(${safeX}, ${safeY});
                var drag = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDragged, pt, $.kCGMouseButtonLeft);
                $.CGEventPost($.kCGHIDEventTap, drag);
              `
              : kind === "mouse_up"
                ? `
                  ObjC.import('CoreGraphics');
                  var pt = $.CGPointMake(${safeX}, ${safeY});
                  var up = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft);
                  $.CGEventPost($.kCGHIDEventTap, up);
                `
                : kind === "right_click"
                  ? `
                    ObjC.import('CoreGraphics');
                    var pt = $.CGPointMake(${safeX}, ${safeY});
                    var down = $.CGEventCreateMouseEvent(null, $.kCGEventRightMouseDown, pt, $.kCGMouseButtonRight);
                    var up = $.CGEventCreateMouseEvent(null, $.kCGEventRightMouseUp, pt, $.kCGMouseButtonRight);
                    $.CGEventPost($.kCGHIDEventTap, down);
                    $.CGEventPost($.kCGHIDEventTap, up);
                  `
                  : kind === "double_click"
                    ? `
                      ObjC.import('CoreGraphics');
                      var pt = $.CGPointMake(${safeX}, ${safeY});
                      var down1 = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft);
                      var up1 = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft);
                      $.CGEventPost($.kCGHIDEventTap, down1);
                      $.CGEventPost($.kCGHIDEventTap, up1);
                      delay(0.05);
                      var down2 = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft);
                      $.CGEventSetIntegerValueField(down2, $.kCGMouseEventClickState, 2);
                      var up2 = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft);
                      $.CGEventSetIntegerValueField(up2, $.kCGMouseEventClickState, 2);
                      $.CGEventPost($.kCGHIDEventTap, down2);
                      $.CGEventPost($.kCGHIDEventTap, up2);
                    `
                    : `
                      ObjC.import('CoreGraphics');
                      var pt = $.CGPointMake(${safeX}, ${safeY});
                      var down = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseDown, pt, $.kCGMouseButtonLeft);
                      var up = $.CGEventCreateMouseEvent(null, $.kCGEventLeftMouseUp, pt, $.kCGMouseButtonLeft);
                      $.CGEventPost($.kCGHIDEventTap, down);
                      $.CGEventPost($.kCGHIDEventTap, up);
                    `;

    await this.runExec("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 15_000 });
  }

  async #pressKeys(keys: string[]): Promise<void> {
    if (this.platform !== "darwin" && this.platform !== "linux") {
      throw new Error("Key press simulation requires macOS System Events or Linux X11 xdotool.");
    }
    if (this.platform === "linux") {
      const x11KeyMap: Record<string, string> = {
        cmd: "ctrl",
        command: "ctrl",
        meta: "super",
        super: "super",
        ctrl: "ctrl",
        control: "ctrl",
        alt: "alt",
        option: "alt",
        opt: "alt",
        shift: "shift",
        return: "Return",
        enter: "Return",
        tab: "Tab",
        space: "space",
        grave: "grave",
        backtick: "grave",
        "`": "grave",
        "~": "asciitilde",
        "/": "slash",
        "?": "question",
        "-": "minus",
        _: "underscore",
        "=": "equal",
        "+": "plus",
        ".": "period",
        ",": "comma",
        ";": "semicolon",
        ":": "colon",
        "'": "apostrophe",
        '"': "quotedbl",
        "[": "bracketleft",
        "]": "bracketright",
        "{": "braceleft",
        "}": "braceright",
        "\\": "backslash",
        "|": "bar",
        "!": "exclam",
        "@": "at",
        "#": "numbersign",
        $: "dollar",
        "%": "percent",
        "^": "asciicircum",
        "&": "ampersand",
        "*": "asterisk",
        "(": "parenleft",
        ")": "parenright",
        "<": "less",
        ">": "greater",
        delete: "BackSpace",
        backspace: "BackSpace",
        forwarddelete: "Delete",
        escape: "Escape",
        esc: "Escape",
        home: "Home",
        end: "End",
        pageup: "Page_Up",
        pagedown: "Page_Down",
        left: "Left",
        right: "Right",
        up: "Up",
        down: "Down",
      };
      const mapped = keys
        .map((raw) => {
          const clean = raw.trim();
          return x11KeyMap[clean.toLowerCase()] ?? clean;
        })
        .filter(Boolean);
      const combo = mapped.length > 0 ? mapped.join("+") : "Return";
      await this.#runLinuxExec("xdotool", ["key", "--clearmodifiers", combo], { timeout: 10_000 });
      return;
    }

    const modifiers: string[] = [];
    const regularKeys: string[] = [];
    for (const raw of keys) {
      const lower = raw.trim().toLowerCase();
      if (lower === "cmd" || lower === "command" || lower === "meta") {
        modifiers.push("command down");
      } else if (lower === "ctrl" || lower === "control") {
        modifiers.push("control down");
      } else if (lower === "alt" || lower === "option" || lower === "opt") {
        modifiers.push("option down");
      } else if (lower === "shift") {
        modifiers.push("shift down");
      } else {
        regularKeys.push(raw.trim());
      }
    }

    const keyCodeMap: Record<string, number> = {
      return: 36,
      enter: 36,
      tab: 48,
      space: 49,
      grave: 50,
      backtick: 50,
      "`": 50,
      "~": 50,
      delete: 51,
      backspace: 51,
      escape: 53,
      esc: 53,
      home: 115,
      pageup: 116,
      forwarddelete: 117,
      end: 119,
      pagedown: 121,
      left: 123,
      right: 124,
      down: 125,
      up: 126,
      f1: 122,
      f2: 120,
      f3: 99,
      f4: 118,
      f5: 96,
      f6: 97,
      f7: 98,
      f8: 100,
      f9: 101,
      f10: 109,
      f11: 103,
      f12: 111,
    };

    const targetKey = regularKeys[0] ?? "return";
    const keyCode = keyCodeMap[targetKey.toLowerCase()];
    const usingClause = modifiers.length > 0 ? ` using {${modifiers.join(", ")}}` : "";
    if (keyCode !== undefined) {
      const script = `tell application "System Events" to key code ${keyCode}${usingClause}`;
      await this.runExec("/usr/bin/osascript", ["-e", script], { timeout: 15_000 });
    } else {
      await this.runExec(
        "/usr/bin/osascript",
        [
          "-e",
          "on run argv",
          "-e",
          `tell application "System Events" to keystroke (item 1 of argv)${usingClause}`,
          "-e",
          "end run",
          targetKey,
        ],
        { timeout: 15_000 },
      );
    }
  }

  async #captureLinuxScreenshot(
    filePath: string,
    options: { format: "jpeg" | "png"; quality: number; maxWidth: number },
  ): Promise<void> {
    const display = this.#linuxDisplay();
    const isJpeg = options.format === "jpeg";
    const ffmpegQuality = Math.min(12, Math.max(2, Math.round(((100 - options.quality) / 100) * 18 + 2)));
    const attempts: Array<{ bin: string; args: string[] }> = isJpeg
      ? [
          { bin: "scrot", args: ["-q", String(options.quality), "-o", filePath] },
          {
            bin: "ffmpeg",
            args: [
              "-y",
              "-loglevel",
              "error",
              "-f",
              "x11grab",
              "-i",
              display,
              "-frames:v",
              "1",
              "-vf",
              `scale='min(${options.maxWidth},iw)':-2`,
              "-q:v",
              String(ffmpegQuality),
              filePath,
            ],
          },
          { bin: "import", args: ["-window", "root", "-quality", String(options.quality), filePath] },
        ]
      : [
          { bin: "scrot", args: ["-o", filePath] },
          { bin: "import", args: ["-window", "root", filePath] },
          {
            bin: "ffmpeg",
            args: ["-y", "-loglevel", "error", "-f", "x11grab", "-i", display, "-frames:v", "1", filePath],
          },
        ];
    let lastErr: unknown = null;
    let sawDisplayError = false;
    let missingDriverCount = 0;
    for (const attempt of attempts) {
      try {
        await this.#runLinuxExec(attempt.bin, attempt.args, { timeout: 12_000 });
        return;
      } catch (err) {
        lastErr = err;
        const kind = classifyLinuxExecError(err);
        if (kind === "driver_missing") {
          missingDriverCount += 1;
        } else if (kind === "display_unavailable") {
          sawDisplayError = true;
        }
      }
    }
    const detail =
      lastErr instanceof Error ? lastErr.message : "install scrot, imagemagick import, or ffmpeg";
    const reason: "driver_missing" | "display_unavailable" =
      missingDriverCount === attempts.length && !sawDisplayError ? "driver_missing" : "display_unavailable";
    const wrapped = new Error(
      reason === "driver_missing"
        ? `Linux screenshot driver missing (install scrot, imagemagick import, or ffmpeg): ${detail}`
        : `Linux X11 DISPLAY (${display}) is unavailable for screenshot capture: ${detail}`,
    ) as Error & { computerUseReason?: ComputerUseReadinessReason };
    wrapped.computerUseReason = reason;
    throw wrapped;
  }

  async #readLinuxClipboard(): Promise<string> {
    try {
      const { stdout } = await this.#runLinuxExec("xclip", ["-selection", "clipboard", "-o"], {
        timeout: 5_000,
      });
      return stdout;
    } catch {
      const { stdout } = await this.#runLinuxExec("xsel", ["--clipboard", "--output"], { timeout: 5_000 });
      return stdout;
    }
  }

  async #writeLinuxClipboard(text: string): Promise<void> {
    try {
      await this.#runLinuxExec("xsel", ["--clipboard", "--input"], { timeout: 5_000, stdin: text });
    } catch {
      await this.#runLinuxExec("/bin/sh", ["-c", "xclip -selection clipboard -i >/dev/null 2>&1"], {
        timeout: 5_000,
        stdin: text,
      });
    }
  }

  async executeAuthorized(input: ComputerUseActionInput, outputDir?: string): Promise<ComputerUseResult> {
    return this.execute(input, outputDir, { forceAuthorized: true });
  }

  async execute(
    input: ComputerUseActionInput,
    outputDir?: string,
    options?: { forceAuthorized?: boolean },
  ): Promise<ComputerUseResult> {
    if (input.action === "status") {
      if (!this.enabled) {
        const payload: ComputerUseStatusData = {
          enabled: false,
          ready: false,
          reason: "disabled",
          platform: this.platform,
          ...(this.platform === "linux" ? { display: this.#linuxDisplay() } : {}),
          actionableMessage: "Enable Computer Use in SapBot Settings > Computer Use.",
        };
        return {
          ok: true,
          action: "status",
          reason: "disabled",
          summary: `Computer Use is currently disabled on ${this.platform}`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: JSON.stringify(payload),
        };
      }

      if (this.platform !== "darwin" && this.platform !== "linux") {
        const actionableMessage = `Computer Use requires macOS or Linux X11 (current host: ${this.platform}).`;
        const payload: ComputerUseStatusData = {
          enabled: true,
          ready: false,
          reason: "platform_unsupported",
          platform: this.platform,
          actionableMessage,
        };
        return {
          ok: true,
          action: "status",
          reason: "platform_unsupported",
          summary: `Computer Use enabled on ${this.platform}, but not ready (platform_unsupported): ${actionableMessage}`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: JSON.stringify(payload),
        };
      }

      if (this.platform === "linux") {
        const display = this.#linuxDisplay();
        const probe = await this.#probeLinuxReadiness();
        const payload: ComputerUseStatusData = {
          enabled: true,
          ready: probe.ready,
          reason: probe.reason,
          platform: this.platform,
          display,
          driverAvailable: probe.driverAvailable,
          displayAvailable: probe.displayAvailable,
          ...(probe.actionableMessage ? { actionableMessage: probe.actionableMessage } : {}),
        };
        return {
          ok: true,
          action: "status",
          reason: probe.reason,
          summary: probe.ready
            ? `Computer Use enabled and ready on linux (DISPLAY=${display})`
            : `Computer Use enabled on linux, but not ready (${probe.reason}): ${probe.actionableMessage ?? "X11 unavailable"}`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: JSON.stringify(payload),
        };
      }

      const payload: ComputerUseStatusData = {
        enabled: true,
        ready: true,
        reason: "ready",
        platform: this.platform,
      };
      return {
        ok: true,
        action: "status",
        reason: "ready",
        summary: `Computer Use enabled and ready on ${this.platform}`,
        screenshotDataUrl: null,
        screenshotPath: null,
        data: JSON.stringify(payload),
      };
    }

    if (!this.enabled && !options?.forceAuthorized) {
      return {
        ok: false,
        action: input.action,
        reason: "disabled",
        summary: "Computer Use is disabled. Enable it first in SapBot Settings > Computer Use.",
        screenshotDataUrl: null,
        screenshotPath: null,
        data: null,
      };
    }

    if (this.platform !== "darwin" && this.platform !== "linux") {
      if (input.action === "list_apps") {
        return {
          ok: true,
          action: "list_apps",
          reason: "platform_unsupported",
          summary: "Listed running applications (non-macOS fallback)",
          screenshotDataUrl: null,
          screenshotPath: null,
          data: "[]",
        };
      }
      return {
        ok: false,
        action: input.action,
        reason: "platform_unsupported",
        summary: `Computer Use action "${input.action}" requires macOS or Linux X11 (current host: ${this.platform}). Connect a Mac Node or use Remote Desktop on a supported host.`,
        screenshotDataUrl: null,
        screenshotPath: null,
        data: null,
      };
    }

    try {
      if (input.action === "wait") {
        const ms = Math.min(15_000, Math.max(0, Math.round(input.waitMs ?? 500)));
        if (ms > 0) {
          await new Promise((r) => setTimeout(r, ms));
        }
        return {
          ok: true,
          action: "wait",
          summary: `Waited ${ms}ms`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: String(ms),
        };
      }

      if (input.action === "batch") {
        const rawSteps = Array.isArray(input.steps) ? input.steps.slice(0, 20) : [];
        if (rawSteps.length === 0) {
          return {
            ok: false,
            action: "batch",
            summary: "Provide at least 1 step in `steps` for batch computer_use action.",
            screenshotDataUrl: null,
            screenshotPath: null,
            data: null,
          };
        }
        const stepSummaries: Array<{ index: number; action: string; ok: boolean; summary: string }> = [];
        let lastScreenshotDataUrl: string | null = null;
        let lastScreenshotPath: string | null = null;
        for (let i = 0; i < rawSteps.length; i += 1) {
          const step = rawSteps[i];
          if (!step) continue;
          const res = await this.execute(step as ComputerUseActionInput, outputDir, options);
          stepSummaries.push({
            index: i,
            action: step.action,
            ok: res.ok,
            summary: res.summary,
          });
          if (res.screenshotDataUrl) {
            lastScreenshotDataUrl = res.screenshotDataUrl;
            lastScreenshotPath = res.screenshotPath;
          }
          if (!res.ok) {
            return {
              ok: false,
              action: "batch",
              summary: `Batch failed at step ${i} (${step.action}): ${res.summary}`,
              screenshotDataUrl: lastScreenshotDataUrl,
              screenshotPath: lastScreenshotPath,
              data: JSON.stringify({
                completedSteps: i,
                totalSteps: rawSteps.length,
                steps: stepSummaries,
              }),
            };
          }
        }
        return {
          ok: true,
          action: "batch",
          summary: `Executed ${rawSteps.length}/${rawSteps.length} GUI steps in batch`,
          screenshotDataUrl: lastScreenshotDataUrl,
          screenshotPath: lastScreenshotPath,
          data: JSON.stringify({
            completedSteps: rawSteps.length,
            totalSteps: rawSteps.length,
            steps: stepSummaries,
          }),
        };
      }

      if (input.action === "screenshot") {
        const requestedFormat: "jpeg" | "png" = input.format === "png" ? "png" : "jpeg";
        const quality = Math.min(95, Math.max(30, Math.round(input.quality ?? 78)));
        const maxWidth = Math.min(3840, Math.max(320, Math.round(input.maxWidth ?? 1440)));
        const ext = requestedFormat === "png" ? "png" : "jpg";
        const targetDir = outputDir ?? os.tmpdir();
        const filePath = path.join(
          targetDir,
          `sapbot-screen-${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`,
        );
        try {
          if (this.platform === "linux") {
            await this.#captureLinuxScreenshot(filePath, {
              format: requestedFormat,
              quality,
              maxWidth,
            });
          } else {
            await this.runExec(
              "/usr/sbin/screencapture",
              requestedFormat === "png" ? ["-x", "-t", "png", filePath] : ["-x", "-t", "jpg", filePath],
              { timeout: 15_000 },
            );
            if (requestedFormat === "jpeg") {
              // Best-effort Retina downscale & JPEG quality tuning via built-in macOS sips
              await this.runExec(
                "/usr/bin/sips",
                [
                  "-Z",
                  String(maxWidth),
                  "-s",
                  "format",
                  "jpeg",
                  "-s",
                  "formatOptions",
                  String(quality),
                  filePath,
                ],
                { timeout: 8_000 },
              ).catch(() => {});
            }
          }
          const buf = await readFile(filePath);
          const isPngBytes =
            buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
          const mime = isPngBytes ? "image/png" : "image/jpeg";
          const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;
          const hostLabel = this.platform === "linux" ? "Linux X11" : "macOS";
          return {
            ok: true,
            action: "screenshot",
            summary: `Captured ${hostLabel} screen (${Math.round(buf.byteLength / 1024)} KB ${isPngBytes ? "PNG" : "JPEG"})`,
            screenshotDataUrl: dataUrl,
            screenshotPath: outputDir ? filePath : null,
            data: null,
          };
        } finally {
          if (!outputDir) {
            await unlink(filePath).catch(() => {});
          }
        }
      }

      if (input.action === "active_window") {
        if (this.platform === "linux") {
          let title = "";
          try {
            const { stdout } = await this.#runLinuxExec("xdotool", ["getactivewindow", "getwindowname"], {
              timeout: 8000,
            });
            title = stdout.trim();
          } catch {
            title = "";
          }
          const info = title || "X11 Desktop";
          return {
            ok: true,
            action: "active_window",
            summary: `Active window: ${info}`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: info,
          };
        }
        const script = `
          tell application "System Events"
            set frontApp to name of first application process whose frontmost is true
            set winTitle to ""
            try
              tell process frontApp
                set winTitle to name of front window
              end tell
            end try
            return frontApp & " — " & winTitle
          end tell
        `;
        const { stdout } = await this.runExec("/usr/bin/osascript", ["-e", script], { timeout: 15_000 });
        const info = stdout.trim();
        return {
          ok: true,
          action: "active_window",
          summary: `Active window: ${info}`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: info,
        };
      }

      if (input.action === "list_apps") {
        if (this.platform === "linux") {
          const apps: Array<{ name: string; bundleId: string | null; active: boolean }> = [];
          const display = this.#linuxDisplay();
          try {
            let activeWinId = "";
            try {
              const activeRes = await this.#runLinuxExec("xdotool", ["getactivewindow"], { timeout: 4000 });
              activeWinId = activeRes.stdout.trim();
            } catch (activeErr) {
              const activeKind = classifyLinuxExecError(activeErr);
              if (activeKind) {
                throw activeErr;
              }
              activeWinId = "";
            }
            const { stdout } = await this.#runLinuxExec(
              "xdotool",
              ["search", "--onlyvisible", "--name", ".+"],
              {
                timeout: 6000,
              },
            );
            const winIds = stdout
              .split(/\s+/)
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 25);
            for (const winId of winIds) {
              try {
                const nameRes = await this.#runLinuxExec("xdotool", ["getwindowname", winId], {
                  timeout: 3000,
                });
                const winName = nameRes.stdout.trim();
                if (winName) {
                  apps.push({
                    name: winName,
                    bundleId: winId,
                    active: winId === activeWinId,
                  });
                }
              } catch {
                // ignore closed windows
              }
            }
          } catch (listErr) {
            const directKind = classifyLinuxExecError(listErr);
            if (directKind === "driver_missing") {
              return {
                ok: false,
                action: "list_apps",
                reason: "driver_missing",
                summary:
                  "Cannot list Linux X11 windows (driver_missing): xdotool is not installed. Install xdotool to inspect or control windows.",
                screenshotDataUrl: null,
                screenshotPath: null,
                data: null,
              };
            }
            if (directKind === "display_unavailable") {
              return {
                ok: false,
                action: "list_apps",
                reason: "display_unavailable",
                summary: `Cannot list Linux X11 windows (display_unavailable): cannot open DISPLAY (${display}). Start Xvfb or export a valid DISPLAY.`,
                screenshotDataUrl: null,
                screenshotPath: null,
                data: null,
              };
            }
            // xdotool search exits with code 1 when an active display has 0 visible windows;
            // verify display readiness before reporting an empty window list.
            const probe = await this.#probeLinuxReadiness();
            if (!probe.ready) {
              return {
                ok: false,
                action: "list_apps",
                reason: probe.reason,
                summary:
                  probe.actionableMessage ??
                  `Cannot list Linux X11 windows (${probe.reason}) on DISPLAY (${display}).`,
                screenshotDataUrl: null,
                screenshotPath: null,
                data: null,
              };
            }
          }
          const rawJson = JSON.stringify(apps);
          return {
            ok: true,
            action: "list_apps",
            reason: "ready",
            summary: `Found ${apps.length} visible Linux X11 windows`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: rawJson,
          };
        }

        const jxa = `
          ObjC.import('AppKit');
          var apps = $.NSWorkspace.sharedWorkspace.runningApplications;
          var count = apps.count;
          var out = [];
          for (var i = 0; i < count; i++) {
            var a = apps.objectAtIndex(i);
            if (Number(a.activationPolicy) !== 0) continue;
            var nameObj = a.localizedName;
            if (!nameObj) continue;
            var name = String(ObjC.unwrap(nameObj));
            if (!name) continue;
            var bundleObj = a.bundleIdentifier;
            out.push({
              name: name,
              bundleId: bundleObj ? String(ObjC.unwrap(bundleObj)) : null,
              active: Boolean(a.active)
            });
          }
          out.sort(function(x, y) {
            if (x.active !== y.active) return x.active ? -1 : 1;
            return x.name.localeCompare(y.name);
          });
          JSON.stringify(out);
        `;
        const { stdout } = await this.runExec("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxa], {
          timeout: 8000,
        });
        const rawJson = stdout.trim() || "[]";
        let appCount = 0;
        try {
          const parsed = JSON.parse(rawJson) as unknown[];
          appCount = Array.isArray(parsed) ? parsed.length : 0;
        } catch {
          appCount = 0;
        }
        return {
          ok: true,
          action: "list_apps",
          summary: `Found ${appCount} running macOS apps`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: rawJson,
        };
      }

      if ((input.action === "open_app" || input.action === "launch_app") && input.appName) {
        if (this.platform === "linux") {
          const cleanApp = input.appName.trim();
          if (!cleanApp || /[\0\r\n;|&$`<>]/.test(cleanApp)) {
            throw new Error(`Invalid application name: "${input.appName}"`);
          }
          const lowerApp = cleanApp.toLowerCase();
          const BLOCKED_LAUNCH_BINS = new Set([
            "sh",
            "bash",
            "dash",
            "zsh",
            "fish",
            "ash",
            "ksh",
            "csh",
            "tcsh",
            "python",
            "python2",
            "python3",
            "node",
            "bun",
            "deno",
            "perl",
            "ruby",
            "php",
            "lua",
            "awk",
            "sed",
            "env",
            "xargs",
            "sudo",
            "su",
            "nc",
            "ncat",
            "socat",
            "curl",
            "wget",
          ]);
          let launchBin: string;
          let fixedFlags: string[] = [];
          let windowSearchTerm = cleanApp;
          if (
            lowerApp === "google chrome" ||
            lowerApp === "google-chrome" ||
            lowerApp === "google-chrome-stable" ||
            lowerApp === "chrome" ||
            lowerApp === "chromium" ||
            lowerApp === "chromium-browser"
          ) {
            launchBin = "sapbot-chromium";
            fixedFlags = [];
            windowSearchTerm = "(Google Chrome|Chromium)";
          } else if (lowerApp === "terminal" || lowerApp === "x-terminal-emulator" || lowerApp === "xterm") {
            launchBin = "xterm";
            windowSearchTerm = "xterm";
          } else if (lowerApp === "firefox") {
            launchBin = "firefox";
            windowSearchTerm = "firefox";
          } else if (lowerApp === "vscode" || lowerApp === "vs code" || lowerApp === "visual studio code") {
            launchBin = "code";
            windowSearchTerm = "code";
          } else {
            if (!/^[a-zA-Z0-9._+-]+$/.test(cleanApp) || BLOCKED_LAUNCH_BINS.has(lowerApp)) {
              throw new Error(
                `Disallowed Linux application name "${input.appName}": pass a single GUI binary name without spaces, paths, or flags.`,
              );
            }
            launchBin = cleanApp;
          }
          try {
            await this.#runLinuxExec(
              "xdotool",
              ["search", "--onlyvisible", "--name", windowSearchTerm, "windowactivate"],
              {
                timeout: 4000,
              },
            );
          } catch {
            const fallbackBins =
              launchBin === "sapbot-chromium"
                ? [
                    "/usr/local/bin/sapbot-chromium",
                    "google-chrome-stable",
                    "google-chrome",
                    "chromium",
                    "chromium-browser",
                  ]
                : [launchBin];
            await this.#runLinuxExec(
              "/bin/sh",
              [
                "-c",
                'bins="$1"; shift; for bin in $bins; do if command -v "$bin" >/dev/null 2>&1; then nohup "$bin" "$@" </dev/null >/dev/null 2>&1 & exit 0; fi; done; echo "Application binary not found: $bins" >&2; exit 127',
                "sapbot-launch",
                fallbackBins.join(" "),
                ...fixedFlags,
              ],
              { timeout: 5000 },
            );
          }
          return {
            ok: true,
            action: input.action,
            summary: `Opened application "${cleanApp}" on Linux X11`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: cleanApp,
          };
        }
        await this.runExec("/usr/bin/open", ["-a", input.appName], { timeout: 15_000 });
        return {
          ok: true,
          action: input.action,
          summary: `Opened application "${input.appName}"`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: input.appName,
        };
      }

      if (input.action === "open_url" && input.url) {
        const parsed = new URL(input.url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          throw new Error("Only http:// and https:// URLs can be opened via Computer Use.");
        }
        if (this.platform === "linux") {
          const browserFlags = resolveChromiumSandboxArgs().args;
          try {
            await this.#runLinuxExec(
              "/bin/sh",
              [
                "-c",
                'url="$1"; shift; if [ -x /usr/local/bin/sapbot-chromium ]; then nohup /usr/local/bin/sapbot-chromium "$url" </dev/null >/dev/null 2>&1 & exit 0; fi; for b in google-chrome-stable google-chrome chromium chromium-browser; do if command -v "$b" >/dev/null 2>&1; then nohup "$b" "$@" "$url" </dev/null >/dev/null 2>&1 & exit 0; fi; done; if command -v xdg-open >/dev/null 2>&1; then nohup xdg-open "$url" </dev/null >/dev/null 2>&1 & exit 0; fi; if command -v firefox >/dev/null 2>&1; then nohup firefox "$url" </dev/null >/dev/null 2>&1 & exit 0; fi; exit 1',
                "sapbot-open-url",
                parsed.toString(),
                ...browserFlags,
              ],
              { timeout: 10_000 },
            );
          } catch {
            await this.#runLinuxExec("xdg-open", [parsed.toString()], { timeout: 10_000 });
          }
          return {
            ok: true,
            action: "open_url",
            summary: `Opened URL ${parsed.toString()} on Linux X11`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: parsed.toString(),
          };
        }
        await this.runExec("/usr/bin/open", [parsed.toString()], { timeout: 15_000 });
        return {
          ok: true,
          action: "open_url",
          summary: `Opened URL ${parsed.toString()}`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: parsed.toString(),
        };
      }

      if ((input.action === "type" || input.action === "type_text") && input.text !== undefined) {
        if (this.platform === "linux") {
          const cleanText = input.text.replace(/\r\n/g, "\n");
          const delayMs = options?.forceAuthorized ? "0" : "12";
          const timeoutMs = Math.max(15_000, Math.min(60_000, cleanText.length * 25));
          await this.#runLinuxExec(
            "xdotool",
            ["type", "--clearmodifiers", "--delay", delayMs, "--", cleanText],
            {
              timeout: timeoutMs,
            },
          );
          return {
            ok: true,
            action: input.action,
            summary: `Typed ${input.text.length} characters via xdotool`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: null,
          };
        }
        await this.runExec(
          "/usr/bin/osascript",
          [
            "-e",
            "on run argv",
            "-e",
            'tell application "System Events" to keystroke (item 1 of argv)',
            "-e",
            "end run",
            input.text,
          ],
          { timeout: 15_000 },
        );
        return {
          ok: true,
          action: input.action,
          summary: `Typed ${input.text.length} characters via System Events`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: null,
        };
      }

      if (input.action === "paste_text" && input.text !== undefined) {
        if (this.platform === "linux") {
          await this.#writeLinuxClipboard(input.text);
          await this.#pressKeys(["ctrl", "v"]);
          return {
            ok: true,
            action: "paste_text",
            summary: `Pasted ${input.text.length} characters via Linux X11 clipboard`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: null,
          };
        }
        await this.runExec("/usr/bin/pbcopy", [], { timeout: 5_000, stdin: input.text });
        await this.#pressKeys(["command", "v"]);
        return {
          ok: true,
          action: "paste_text",
          summary: `Pasted ${input.text.length} characters via macOS clipboard`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: null,
        };
      }

      if (input.action === "press_keys" || input.action === "key_press") {
        const keys = input.keys?.length ? input.keys : input.key ? [input.key] : [];
        if (keys.length === 0) {
          throw new Error("Provide `key` or `keys` for key press action.");
        }
        await this.#pressKeys(keys);
        return {
          ok: true,
          action: input.action,
          summary: `Pressed keys: ${keys.join("+")}`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: keys.join("+"),
        };
      }

      if (
        (input.action === "click" ||
          input.action === "double_click" ||
          input.action === "right_click" ||
          input.action === "mouse_down" ||
          input.action === "mouse_drag" ||
          input.action === "mouse_up" ||
          input.action === "move" ||
          input.action === "scroll") &&
        typeof input.x === "number" &&
        typeof input.y === "number" &&
        Number.isFinite(input.x) &&
        Number.isFinite(input.y)
      ) {
        this.#emitHighlight(input.x, input.y, input.action);
        await this.#runMouseEvent(input.action, input.x, input.y, input.deltaY, input.deltaX);
        return {
          ok: true,
          action: input.action,
          summary: `Executed ${input.action} at (${input.x}, ${input.y})`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: null,
        };
      }

      if (input.action === "clipboard_get") {
        if (this.platform === "linux") {
          const stdout = await this.#readLinuxClipboard();
          return {
            ok: true,
            action: "clipboard_get",
            summary: `Read ${stdout.length} chars from Linux X11 clipboard`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: stdout,
          };
        }
        const { stdout } = await this.runExec("/usr/bin/pbpaste", [], { timeout: 5_000 });
        return {
          ok: true,
          action: "clipboard_get",
          summary: `Read ${stdout.length} chars from clipboard`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: stdout,
        };
      }

      if (input.action === "clipboard_set" && input.text !== undefined) {
        if (this.platform === "linux") {
          await this.#writeLinuxClipboard(input.text);
          return {
            ok: true,
            action: "clipboard_set",
            summary: `Copied ${input.text.length} chars to Linux X11 clipboard`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: null,
          };
        }
        await this.runExec("/usr/bin/pbcopy", [], { timeout: 5_000, stdin: input.text });
        return {
          ok: true,
          action: "clipboard_set",
          summary: `Copied ${input.text.length} chars to macOS clipboard`,
          screenshotDataUrl: null,
          screenshotPath: null,
          data: null,
        };
      }

      return {
        ok: false,
        action: input.action,
        summary: `Unsupported or incomplete parameters for action "${input.action}"`,
        screenshotDataUrl: null,
        screenshotPath: null,
        data: null,
      };
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : "Computer Use execution failed";
      if (this.platform === "linux") {
        const display = this.#linuxDisplay();
        const kind = classifyLinuxExecError(err);
        if (kind === "driver_missing") {
          return {
            ok: false,
            action: input.action,
            reason: "driver_missing",
            summary: `Computer Use action "${input.action}" unavailable on Linux (driver_missing): install xdotool and screenshot tools (scrot or ffmpeg). (${rawMessage})`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: null,
          };
        }
        if (kind === "display_unavailable") {
          return {
            ok: false,
            action: input.action,
            reason: "display_unavailable",
            summary: `Computer Use action "${input.action}" unavailable on Linux (display_unavailable): cannot open X11 DISPLAY (${display}). Start Xvfb or export a valid DISPLAY. (${rawMessage})`,
            screenshotDataUrl: null,
            screenshotPath: null,
            data: null,
          };
        }
      }
      return {
        ok: false,
        action: input.action,
        summary: rawMessage,
        screenshotDataUrl: null,
        screenshotPath: null,
        data: null,
      };
    }
  }
}
