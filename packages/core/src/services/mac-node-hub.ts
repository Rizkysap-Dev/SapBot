import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import type {
  Agent,
  AppleAppQueryResult,
  BrowserActionInput,
  ComputerUseActionInput,
  ComputerUseResult,
  MacNodeAuditEntry,
  MacNodeConfig,
  MacNodeStatus,
  RemoteDesktopFrame,
  RemoteDesktopInput,
  RemoteDesktopInputResult,
  RemoteDesktopSession,
  RemoteDesktopStatus,
} from "@sapbot/contracts";
import {
  BrowserActionInputSchema,
  ComputerUseActionInputSchema,
  DEFAULT_MAC_NODE_CONFIG,
  MacNodeConfigSchema,
  RemoteDesktopInputSchema,
} from "@sapbot/contracts";
import type { WebSocket } from "ws";
import {
  buildMacSeatbeltProfile,
  canUseMacSeatbelt,
  inspectShellCommand,
} from "../tools/shell-guardrails.js";
import {
  expandHome,
  isProtectedInternalPath,
  isProtectedSapBotSystemFile,
  isWithinDir,
  realOrResolved,
  stripInternalProcessEnv,
} from "../tools/tool-security.js";
import type { ComputerUseController } from "./computer-use.js";
import type { ConnectorsManager } from "./connectors-manager.js";
import type { RemoteDesktopService } from "./remote-desktop.js";
import { isUnsafeRegexPattern } from "./workflow-runner.js";

const IGNORED_SEARCH_DIRS = new Set(["node_modules", ".git", "dist", "out", ".next", ".turbo"]);
const MAX_READ_BYTES = 240 * 1024;
const MAX_EDIT_BYTES = 2 * 1024 * 1024;
const MAX_GREP_FILES = 2_000;
const MAX_GREP_DEPTH = 20;
const MAX_AUDIT_ENTRIES = 100;

export type MacNodeTriggerOrigin = "owner" | "bridge" | "webhook" | "routine" | "workflow" | "remote-desktop";

export interface MacNodeRpcRequest {
  type: "macNode.rpc.request";
  id: string;
  method: string;
  origin: MacNodeTriggerOrigin;
  params: Record<string, unknown>;
}

export interface MacNodeRpcResponse {
  type: "macNode.rpc.response";
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

function resolvePosixShell(): string {
  for (const candidate of ["/bin/zsh", "/bin/bash", "/bin/sh"]) {
    if (existsSync(candidate)) return candidate;
  }
  return "/bin/sh";
}

function readBoundedHead(target: string, maxBytes: number): { text: string; truncated: boolean } {
  const fd = openSync(target, "r");
  try {
    const buf = Buffer.allocUnsafe(maxBytes + 1);
    let total = 0;
    while (total < buf.length) {
      const n = readSync(fd, buf, total, buf.length - total, total);
      if (n <= 0) break;
      total += n;
    }
    const truncated = total > maxBytes;
    const text = buf.subarray(0, Math.min(total, maxBytes)).toString("utf8");
    return { text, truncated };
  } finally {
    closeSync(fd);
  }
}

function readBoundedLineRange(
  target: string,
  startLine: number | null,
  endLine: number | null,
  maxBytes: number,
): { text: string; truncated: boolean } {
  const fd = openSync(target, "r");
  try {
    const start = startLine ?? 1;
    const chunkBuf = Buffer.allocUnsafe(64 * 1024);
    const decoder = new StringDecoder("utf8");
    let offset = 0;
    let carry = "";
    let currentLine = 1;
    const collected: string[] = [];
    let collectedBytes = 0;
    let truncated = false;

    const pushLine = (line: string): boolean => {
      if (currentLine >= start && (endLine === null || currentLine <= endLine)) {
        const formatted = `${currentLine}: ${line}`;
        const nextBytes = collectedBytes + Buffer.byteLength(formatted, "utf8") + 1;
        if (nextBytes > maxBytes) {
          truncated = true;
          return false;
        }
        collected.push(formatted);
        collectedBytes = nextBytes;
      }
      currentLine += 1;
      if (endLine !== null && currentLine > endLine) {
        return false;
      }
      return true;
    };

    while (true) {
      const n = readSync(fd, chunkBuf, 0, chunkBuf.length, offset);
      if (n <= 0) break;
      offset += n;
      carry += decoder.write(chunkBuf.subarray(0, n));
      const parts = carry.split("\n");
      carry = parts.pop() ?? "";
      for (const part of parts) {
        if (!pushLine(part)) {
          return { text: collected.join("\n"), truncated };
        }
      }
    }
    if (offset === 0) {
      return { text: "", truncated: false };
    }
    carry += decoder.end();
    if (carry.length > 0) {
      pushLine(carry);
    }
    return { text: collected.join("\n"), truncated };
  } finally {
    closeSync(fd);
  }
}

export interface MacNodeLocalWorkerDeps {
  getConfig: () => MacNodeConfig;
  onKillSwitch?: (reason: string) => void;
  onAuditRecorded?: (entry: MacNodeAuditEntry) => void;
  sharedRoot: string;
  defaultWorkspaceRoot?: string;
  computerUse?: ComputerUseController;
  connectors?: Pick<ConnectorsManager, "queryAppleApp">;
  remoteDesktop?: RemoteDesktopService;
  browserAction?: (input: BrowserActionInput) => Promise<Record<string, unknown>>;
}

/**
 * Mac-side local worker that enforces Mac Node security guardrails (`off` | `scoped` | `full-access`,
 * origin separation, folder containment, protected system file blocking, and shell safety guardrails)
 * before executing RPC calls on the Mac.
 */
export class MacNodeLocalWorker {
  readonly #deps: MacNodeLocalWorkerDeps;
  readonly #auditLog: MacNodeAuditEntry[] = [];

  constructor(deps: MacNodeLocalWorkerDeps) {
    this.#deps = deps;
  }

  getAuditLog(): MacNodeAuditEntry[] {
    return [...this.#auditLog];
  }

  clearAuditLog(): void {
    this.#auditLog.length = 0;
  }

  #recordAudit(params: {
    action: string;
    summary: string;
    origin: MacNodeTriggerOrigin;
    status: "completed" | "blocked" | "error";
    error?: string | null;
  }): MacNodeAuditEntry {
    const entry: MacNodeAuditEntry = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      action: params.action,
      summary: params.summary.slice(0, 400),
      origin: params.origin,
      status: params.status,
      error: params.error ? params.error.slice(0, 400) : null,
    };
    this.#auditLog.unshift(entry);
    if (this.#auditLog.length > MAX_AUDIT_ENTRIES) {
      this.#auditLog.length = MAX_AUDIT_ENTRIES;
    }
    this.#deps.onAuditRecorded?.(entry);
    return entry;
  }

  #buildSyntheticAgent(config: MacNodeConfig): Agent {
    const defaultRoot = this.#deps.defaultWorkspaceRoot ?? os.homedir();
    const firstScoped = config.scopedFolders.find((f) => f.trim());
    const workspacePath =
      config.mode === "scoped" && firstScoped ? realOrResolved(expandHome(firstScoped)) : defaultRoot;
    return {
      id: "mac-node-worker",
      name: "Mac Node Worker",
      role: "Mac Node",
      description: "",
      accent: "emerald",
      avatarShape: "bulat",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      preferredAccountId: null,
      reasoningEffort: "medium",
      fastMode: false,
      ultrafast: false,
      chatColor: null,
      chatColorLight: null,
      systemPrompt: "",
      workspacePath,
      permissionMode: config.mode === "full-access" ? "full-access" : "workspace-only",
      executionSandbox: "host",
      computerUse: config.allowComputerUse,
      allowAutomation: true,
      allowNewChat: true,
      quickAcknowledgement: true,
      busyMessageMode: "default",
      browserProfile: "shared",
      notificationLevel: "default",
      backupModels: [],
      backupModelsAutomatic: true,
      allowedFolders: config.scopedFolders,
      excludedFolders: config.excludedFolders,
      pinned: false,
      hidden: false,
      muted: false,
      maxTurnsPerHour: 0,
      monthlyBudgetUsd: 0,
      budgetWarnPercent: 80,
      budgetHardStopEnabled: false,
      parentAgentId: null,
      goals: [],
      status: "idle",
      activeThreadId: null,
      customCommand: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
  }

  resolveAuthorizedMacPath(config: MacNodeConfig, rawTargetPath: string): string {
    if (!config.enabled || config.mode === "off") {
      throw new Error("Mac Node is disabled (mode: off).");
    }
    const defaultBase =
      config.mode === "scoped" && config.scopedFolders[0]?.trim()
        ? expandHome(config.scopedFolders[0].trim())
        : (this.#deps.defaultWorkspaceRoot ?? os.homedir());
    const expanded = expandHome(rawTargetPath.trim() || ".");
    const resolved = isAbsolute(expanded) ? resolve(expanded) : resolve(defaultBase, expanded);
    const canonical = realOrResolved(resolved);

    // Guardrail 2: Always block SapBot internal DB, vault keys, and provider account dirs even in full-access!
    if (isProtectedSapBotSystemFile(canonical, this.#deps.sharedRoot)) {
      throw new Error(
        `Access denied: "${rawTargetPath}" points to SapBot's protected internal database or vault key on the Mac.`,
      );
    }

    for (const excluded of config.excludedFolders) {
      if (!excluded.trim()) continue;
      const canonicalExcluded = realOrResolved(expandHome(excluded));
      if (isWithinDir(canonical, canonicalExcluded)) {
        throw new Error(`Access denied: path falls inside Mac Node excluded folder "${excluded}".`);
      }
    }

    if (config.mode === "full-access") {
      return canonical;
    }

    // Scoped mode requires explicit allowed folders
    if (isProtectedInternalPath(canonical, this.#deps.sharedRoot)) {
      throw new Error(`Access denied: "${rawTargetPath}" points to protected internal SapBot data.`);
    }

    const allowedRoots = config.scopedFolders
      .map((f) => f.trim())
      .filter(Boolean)
      .map((f) => realOrResolved(expandHome(f)));

    if (allowedRoots.length === 0) {
      throw new Error(
        "Access denied: Mac Node is in 'scoped' mode but no allowed folders are configured on the Mac.",
      );
    }

    const isAllowed = allowedRoots.some((root) => isWithinDir(canonical, root));
    if (!isAllowed) {
      throw new Error(
        `Access denied: "${rawTargetPath}" is outside the Mac Node's scoped folders (${config.scopedFolders.join(", ")}).`,
      );
    }
    return canonical;
  }

  async handleRpcRequest(req: MacNodeRpcRequest): Promise<MacNodeRpcResponse> {
    const config = MacNodeConfigSchema.parse(this.#deps.getConfig() ?? DEFAULT_MAC_NODE_CONFIG);
    const origin: MacNodeTriggerOrigin = req.origin ?? "owner";

    try {
      // Remote Desktop Relay methods can run whenever enabled && mode !== "off" && allowRemoteDesktopRelay,
      // and ONLY for direct owner or remote-desktop origin (never external bridge/webhook triggers).
      if (req.method.startsWith("remoteDesktop.")) {
        if (origin !== "owner" && origin !== "remote-desktop") {
          const msg = `Blocked external ${origin} trigger from Remote Desktop relay.`;
          this.#recordAudit({
            action: req.method,
            summary: msg,
            origin,
            status: "blocked",
            error: msg,
          });
          throw new Error(msg);
        }
        if (!config.enabled || config.mode === "off" || !config.allowRemoteDesktopRelay) {
          throw new Error("Mac Node Remote Desktop relay is disabled on the Mac.");
        }
        const rd = this.#deps.remoteDesktop;
        if (!rd) {
          throw new Error("RemoteDesktopService is not available on this Mac Node.");
        }
        const result = await this.#handleRemoteDesktopRpc(rd, req.method, req.params);
        if (req.method !== "remoteDesktop.captureFrame" && req.method !== "remoteDesktop.getStatus") {
          this.#recordAudit({
            action: req.method,
            summary: `Remote Desktop relay: ${req.method}`,
            origin,
            status: "completed",
          });
        }
        return {
          type: "macNode.rpc.response",
          id: req.id,
          ok: true,
          result,
        };
      }

      if (!config.enabled || config.mode === "off") {
        this.#recordAudit({
          action: req.method,
          summary: `Blocked ${req.method} because Mac Node is off`,
          origin,
          status: "blocked",
          error: "Mac Node is currently set to Off on the host Mac.",
        });
        throw new Error("Mac Node is currently set to Off on the host Mac.");
      }

      // Guardrail 1: External trigger separation (WhatsApp / Telegram / Discord / Slack / Webhook / Routine)
      const isExternalOrigin = origin !== "owner";
      const externalApproved = req.params.__externalApproved === true;
      if (isExternalOrigin) {
        if (config.externalPolicy === "block" || !externalApproved) {
          const msg = `Blocked external ${origin} trigger from accessing Mac Node (externalPolicy=${config.externalPolicy}).`;
          this.#recordAudit({
            action: req.method,
            summary: msg,
            origin,
            status: "blocked",
            error: msg,
          });
          throw new Error(msg);
        }
      }

      let result: unknown;
      let summary = req.method;

      switch (req.method) {
        case "fs.read_file": {
          const target = this.resolveAuthorizedMacPath(config, String(req.params.path ?? ""));
          summary = `Read ${target}`;
          const st = statSync(target);
          if (st.isDirectory()) throw new Error("Target path is a directory, not a file.");
          const rawStart = Number(req.params.startLine);
          const rawEnd = Number(req.params.endLine);
          const start = Number.isFinite(rawStart) ? Math.max(1, Math.floor(rawStart)) : null;
          const end = Number.isFinite(rawEnd) ? Math.max(start ?? 1, Math.floor(rawEnd)) : null;
          if (start || end) {
            const { text, truncated } = readBoundedLineRange(target, start, end, MAX_READ_BYTES);
            result = truncated ? `${text}\n\n[Line slice truncated at ${MAX_READ_BYTES} bytes]` : text;
          } else {
            const { text, truncated } = readBoundedHead(target, MAX_READ_BYTES);
            result = truncated ? `${text}\n\n[Truncated at ${MAX_READ_BYTES} bytes]` : text;
          }
          break;
        }
        case "fs.write_file": {
          const target = this.resolveAuthorizedMacPath(config, String(req.params.path ?? ""));
          const content = String(req.params.content ?? "");
          summary = `Write ${Buffer.byteLength(content, "utf8")} bytes to ${target}`;
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, content, "utf8");
          result = `Wrote ${Buffer.byteLength(content, "utf8")} bytes to ${target} on Mac Node`;
          break;
        }
        case "fs.edit_file": {
          const target = this.resolveAuthorizedMacPath(config, String(req.params.path ?? ""));
          const search = String(req.params.search ?? "");
          const replace = String(req.params.replace ?? "");
          summary = `Edit ${target}`;
          if (!search) throw new Error("search string cannot be empty.");
          const st = statSync(target);
          if (st.isDirectory()) throw new Error("Target path is a directory, not a file.");
          if (st.size > MAX_EDIT_BYTES) {
            throw new Error(`File exceeds max editable size (${MAX_EDIT_BYTES} bytes): ${target}`);
          }
          const current = readFileSync(target, "utf8");
          if (!current.includes(search)) {
            throw new Error(`Search text not found in ${target}`);
          }
          const updated = current.replace(search, () => replace);
          writeFileSync(target, updated, "utf8");
          result = `Updated ${target} on Mac Node`;
          break;
        }
        case "fs.list_files": {
          const target = this.resolveAuthorizedMacPath(config, String(req.params.path ?? "."));
          summary = `List ${target}`;
          const excludedExpanded = config.excludedFolders
            .filter((f) => f.trim())
            .map((f) => realOrResolved(expandHome(f)));
          const protectInternal = config.mode !== "full-access";
          const entries = readdirSync(target, { withFileTypes: true })
            .flatMap((e) => {
              if (IGNORED_SEARCH_DIRS.has(e.name)) return [];
              const entryPath = join(target, e.name);
              const canonicalEntry = realOrResolved(entryPath);
              if (protectInternal && !isWithinDir(canonicalEntry, target)) return [];
              if (isProtectedSapBotSystemFile(canonicalEntry, this.#deps.sharedRoot)) return [];
              if (protectInternal && isProtectedInternalPath(canonicalEntry, this.#deps.sharedRoot)) {
                return [];
              }
              if (excludedExpanded.some((ex) => isWithinDir(canonicalEntry, ex))) return [];
              let isDir = e.isDirectory();
              if (e.isSymbolicLink()) {
                try {
                  isDir = statSync(canonicalEntry).isDirectory();
                } catch {
                  return [];
                }
              }
              return [`${isDir ? "[dir]" : "[file]"} ${e.name}`];
            })
            .sort();
          result = entries.length > 0 ? entries.join("\n") : "(empty directory)";
          break;
        }
        case "fs.grep_search": {
          const root = this.resolveAuthorizedMacPath(config, String(req.params.path ?? "."));
          const pattern = String(req.params.pattern ?? "");
          summary = `Grep "${pattern}" in ${root}`;
          if (!pattern) throw new Error("pattern is required.");
          if (pattern.length > 256) {
            throw new Error("Search pattern is too long (max 256 characters).");
          }
          const rawMax = Number(req.params.maxResults);
          const maxResults = Math.min(200, Math.max(1, Number.isFinite(rawMax) ? Math.floor(rawMax) : 50));
          const hasNestedQuantifier = isUnsafeRegexPattern(pattern);
          let matcher: (line: string) => boolean;
          if (hasNestedQuantifier) {
            const lower = pattern.toLowerCase();
            matcher = (line) => line.toLowerCase().includes(lower);
          } else {
            const regex = new RegExp(pattern, "i");
            matcher = (line) => regex.test(line);
          }
          const excludedExpanded = config.excludedFolders
            .filter((f) => f.trim())
            .map((f) => realOrResolved(expandHome(f)));
          const protectInternal = config.mode !== "full-access";
          const isAllowedEntry = (entryPath: string): { allowed: boolean; canonical: string } => {
            const canonical = realOrResolved(entryPath);
            if (!isWithinDir(canonical, root)) return { allowed: false, canonical };
            if (isProtectedSapBotSystemFile(canonical, this.#deps.sharedRoot)) {
              return { allowed: false, canonical };
            }
            if (protectInternal && isProtectedInternalPath(canonical, this.#deps.sharedRoot)) {
              return { allowed: false, canonical };
            }
            if (excludedExpanded.some((ex) => isWithinDir(canonical, ex))) {
              return { allowed: false, canonical };
            }
            return { allowed: true, canonical };
          };

          const visitedDirs = new Set<string>();
          const matches: string[] = [];
          let scannedFiles = 0;
          const walk = (dir: string, depth: number): void => {
            if (matches.length >= maxResults || scannedFiles >= MAX_GREP_FILES || depth > MAX_GREP_DEPTH) {
              return;
            }
            const canonicalDir = realOrResolved(dir);
            if (visitedDirs.has(canonicalDir)) return;
            visitedDirs.add(canonicalDir);
            let entries: import("node:fs").Dirent[];
            try {
              entries = readdirSync(dir, { withFileTypes: true });
            } catch {
              return;
            }
            for (const entry of entries) {
              if (matches.length >= maxResults || scannedFiles >= MAX_GREP_FILES) return;
              if (IGNORED_SEARCH_DIRS.has(entry.name)) continue;
              const full = join(dir, entry.name);
              const { allowed, canonical } = isAllowedEntry(full);
              if (!allowed) continue;
              let isDir = entry.isDirectory();
              let isFile = entry.isFile();
              if (entry.isSymbolicLink()) {
                try {
                  const symStat = statSync(canonical);
                  isDir = symStat.isDirectory();
                  isFile = symStat.isFile();
                } catch {
                  continue;
                }
              }
              if (isDir) {
                walk(full, depth + 1);
              } else if (isFile) {
                scannedFiles += 1;
                try {
                  const st = statSync(canonical);
                  if (st.size > 512 * 1024) continue;
                  const lines = readFileSync(canonical, "utf8").split("\n");
                  for (let i = 0; i < lines.length; i += 1) {
                    if (matcher(lines[i] ?? "")) {
                      matches.push(`${relative(root, full)}:${i + 1}: ${(lines[i] ?? "").trim()}`);
                      if (matches.length >= maxResults) return;
                    }
                  }
                } catch {
                  // Ignore unreadable files
                }
              }
            }
          };
          walk(root, 0);
          result = matches.length > 0 ? matches.join("\n") : "No matches found.";
          break;
        }
        case "shell.run": {
          const command = String(req.params.command ?? "").trim();
          if (!command) throw new Error("command cannot be empty.");
          const rawCwd = typeof req.params.cwd === "string" && req.params.cwd.trim() ? req.params.cwd : ".";
          const cwd = this.resolveAuthorizedMacPath(config, rawCwd);
          summary = `Shell (${cwd}): ${command}`;
          const syntheticAgent = this.#buildSyntheticAgent(config);
          const inspection = inspectShellCommand(command, {
            agent: syntheticAgent,
            sharedRoot: this.#deps.sharedRoot,
            cwd,
          });
          if (inspection.verdict === "blocked") {
            throw new Error(
              `Command blocked by Mac Node safety guardrails: ${inspection.reasons.join("; ")}`,
            );
          }
          const rawTimeout = Number(req.params.timeoutMs);
          const timeoutMs = Math.min(
            180_000,
            Math.max(1_000, Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : 30_000),
          );
          result = await this.#executeShellCommand(command, cwd, timeoutMs, config, syntheticAgent);
          break;
        }
        case "computer_use.execute": {
          if (!config.allowComputerUse) {
            throw new Error("Computer Use is disabled in Mac Node settings on the host Mac.");
          }
          if (!this.#deps.computerUse) {
            throw new Error("ComputerUseController is not configured on this Mac Node.");
          }
          const parsed = ComputerUseActionInputSchema.parse(req.params);
          summary = `Computer Use: ${parsed.action}`;
          result = await this.#deps.computerUse.executeAuthorized(parsed);
          break;
        }
        case "apple_app.query": {
          if (!config.allowAppleAutomation) {
            throw new Error("Apple Apps automation is disabled in Mac Node settings on the host Mac.");
          }
          if (!this.#deps.connectors) {
            throw new Error("Apple Apps connector is not configured on this Mac Node.");
          }
          const app = String(req.params.app ?? "Notes") as
            | "Mail"
            | "Calendar"
            | "Contacts"
            | "Reminders"
            | "Notes"
            | "Safari";
          const action =
            typeof req.params.action === "string"
              ? (req.params.action as "list" | "search" | "summary")
              : undefined;
          const query = typeof req.params.query === "string" ? req.params.query : undefined;
          const limit = typeof req.params.limit === "number" ? req.params.limit : undefined;
          summary = `Apple App: ${app} (${action ?? "list"})${query ? ` "${query}"` : ""}`;
          result = await this.#deps.connectors.queryAppleApp({
            app,
            action,
            query,
            limit,
          });
          break;
        }
        case "browser.action": {
          if (!this.#deps.browserAction) {
            throw new Error(
              "Embedded Browser is not configured on this Mac Node. Open SapBot Desktop on your Mac to use mac_node_browser_action.",
            );
          }
          const parsed = BrowserActionInputSchema.parse(req.params);
          summary = `Mac Browser: ${parsed.action}${parsed.url ? ` (${parsed.url})` : parsed.selector ? ` (${parsed.selector})` : ""}`;
          result = await this.#deps.browserAction(parsed);
          break;
        }
        default:
          throw new Error(`Unsupported Mac Node RPC method: ${req.method}`);
      }

      this.#recordAudit({
        action: req.method,
        summary,
        origin,
        status: "completed",
      });

      return {
        type: "macNode.rpc.response",
        id: req.id,
        ok: true,
        result,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (!errMsg.includes("currently set to Off") && !errMsg.includes("Blocked external")) {
        this.#recordAudit({
          action: req.method,
          summary: `${req.method} failed`,
          origin,
          status:
            errMsg.toLowerCase().includes("blocked") || errMsg.toLowerCase().includes("denied")
              ? "blocked"
              : "error",
          error: errMsg,
        });
      }
      return {
        type: "macNode.rpc.response",
        id: req.id,
        ok: false,
        error: errMsg,
      };
    }
  }

  async #handleRemoteDesktopRpc(
    rd: RemoteDesktopService,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (method) {
      case "remoteDesktop.getStatus": {
        const status = await rd.getStatus();
        return {
          ...status,
          enabled: true,
        };
      }
      case "remoteDesktop.createSession": {
        return rd.createSession(
          {
            clientName: typeof params.clientName === "string" ? params.clientName : "Mobile via VPS",
            displayId: typeof params.displayId === "string" ? params.displayId : undefined,
            fps: typeof params.fps === "number" ? params.fps : undefined,
            maxWidth: typeof params.maxWidth === "number" ? params.maxWidth : undefined,
          },
          { requireEnabled: false, skipApproval: params.skipApproval === true },
        );
      }
      case "remoteDesktop.selectDisplay": {
        const sessionId = String(params.sessionId ?? "");
        const displayId = String(params.displayId ?? "");
        return rd.selectSessionDisplay(sessionId, displayId);
      }
      case "remoteDesktop.updateStreamParams": {
        const sessionId = String(params.sessionId ?? "");
        return rd.updateSessionStreamParams(sessionId, {
          displayId: typeof params.displayId === "string" ? params.displayId : undefined,
          fps: typeof params.fps === "number" ? params.fps : undefined,
          maxWidth: typeof params.maxWidth === "number" ? params.maxWidth : undefined,
        });
      }
      case "remoteDesktop.closeSession": {
        const sessionId = String(params.sessionId ?? "");
        return rd.closeSession(sessionId);
      }
      case "remoteDesktop.captureFrame": {
        return rd.captureFrame({
          displayId: typeof params.displayId === "string" ? params.displayId : undefined,
          maxWidth: typeof params.maxWidth === "number" ? params.maxWidth : undefined,
          sessionId: typeof params.sessionId === "string" ? params.sessionId : undefined,
          requireEnabled: false,
          requireSession: true,
        });
      }
      case "remoteDesktop.dispatchInput": {
        const parsed = RemoteDesktopInputSchema.parse(params.input ?? params);
        return rd.dispatchInput(parsed, { requireEnabled: false, requireSession: true });
      }
      default:
        throw new Error(`Unknown Remote Desktop RPC method: ${method}`);
    }
  }

  #executeShellCommand(
    command: string,
    cwd: string,
    timeoutMs: number,
    config: MacNodeConfig,
    syntheticAgent: Agent,
    signal?: AbortSignal,
  ): Promise<string> {
    if (signal?.aborted) {
      return Promise.reject(new Error("Mac Node command was aborted before execution."));
    }
    const posixShell = resolvePosixShell();
    const useSeatbelt =
      canUseMacSeatbelt() && config.mode !== "full-access" && process.env.SAPBOT_DISABLE_SEATBELT !== "1";

    const spawnBin =
      process.platform === "win32" ? "cmd" : useSeatbelt ? "/usr/bin/sandbox-exec" : posixShell;
    const spawnArgs =
      process.platform === "win32"
        ? ["/c", command]
        : useSeatbelt
          ? [
              "-p",
              buildMacSeatbeltProfile({
                agent: syntheticAgent,
                sharedRoot: this.#deps.sharedRoot,
              }),
              posixShell,
              "-lc",
              command,
            ]
          : ["-lc", command];

    const cmdEnv: Record<string, string | undefined> = {
      ...stripInternalProcessEnv(process.env),
      HISTFILE: "/dev/null",
    };

    const detachGroup = process.platform !== "win32";
    return new Promise<string>((resolvePromise, rejectPromise) => {
      const child = spawn(spawnBin, spawnArgs, {
        cwd,
        env: cmdEnv,
        stdio: ["ignore", "pipe", "pipe"],
        detached: detachGroup,
      });
      let stdout = "";
      let stderr = "";
      let finished = false;

      const killProcessGroup = (): void => {
        if (detachGroup && typeof child.pid === "number" && child.pid > 0) {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            // Fall through to direct child signal
          }
        }
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore already exited child
        }
      };

      const cleanupListeners = (): void => {
        clearTimeout(timer);
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      };

      const onAbort = signal
        ? () => {
            if (finished) return;
            finished = true;
            cleanupListeners();
            killProcessGroup();
            rejectPromise(new Error(`Mac Node command was aborted.\n${stdout}${stderr}`.trim()));
          }
        : null;

      if (signal && onAbort) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        cleanupListeners();
        killProcessGroup();
        rejectPromise(
          new Error(`Mac Node command timed out after ${timeoutMs}ms.\n${stdout}${stderr}`.trim()),
        );
      }, timeoutMs);
      timer.unref();

      child.stdout.on("data", (chunk: Buffer) => {
        if (stdout.length < 140_000) stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < 120_000) stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        if (finished) return;
        finished = true;
        cleanupListeners();
        rejectPromise(err);
      });
      child.on("close", (code) => {
        if (finished) return;
        finished = true;
        cleanupListeners();
        const combined = [
          `Exit code: ${String(code ?? 0)}`,
          stdout.trim() ? `STDOUT:\n${stdout.trim()}` : "",
          stderr.trim() ? `STDERR:\n${stderr.trim()}` : "",
        ]
          .filter(Boolean)
          .join("\n\n");
        resolvePromise(combined);
      });
    });
  }
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * VPS/Host-side Mac Node Hub that manages the active Mac Node connection (via WebSocket
 * or an in-process local worker for testing/loopback), tracks audit logs, handles 1-tap
 * Kill-Switch, and proxies both Agent `mac_node_*` tools and Remote Desktop (`HP ⇄ VPS ⇄ Mac`).
 */
export class MacNodeHub {
  readonly #onStatusChanged?: (status: MacNodeStatus) => void;
  #socket: WebSocket | null = null;
  #directWorker: MacNodeLocalWorker | null = null;
  #directConfig: MacNodeConfig | null = null;
  #nodeInfo: {
    mode: MacNodeConfig["mode"];
    hostName: string;
    platform: string;
    arch: string;
    connectedAt: string;
    lastHeartbeatAt: string;
    scopedFolders: string[];
    excludedFolders: string[];
    externalPolicy: MacNodeConfig["externalPolicy"];
    allowComputerUse: boolean;
    allowAppleAutomation: boolean;
    allowRemoteDesktopRelay: boolean;
  } | null = null;
  readonly #pendingRpcs = new Map<string, PendingRpc>();
  readonly #auditLog: MacNodeAuditEntry[] = [];

  constructor(options?: { onStatusChanged?: (status: MacNodeStatus) => void }) {
    this.#onStatusChanged = options?.onStatusChanged;
  }

  isConnected(): boolean {
    if (this.#directWorker && this.#directConfig?.enabled && this.#directConfig.mode !== "off") {
      return true;
    }
    return Boolean(this.#socket && this.#socket.readyState === 1 && this.#nodeInfo);
  }

  canRelayRemoteDesktop(): boolean {
    const status = this.getStatus();
    return status.connected && status.mode !== "off" && status.allowRemoteDesktopRelay;
  }

  getStatus(): MacNodeStatus {
    if (this.#directWorker && this.#directConfig) {
      const connected = this.#directConfig.enabled && this.#directConfig.mode !== "off";
      return {
        connected,
        mode: this.#directConfig.enabled ? this.#directConfig.mode : "off",
        hostName: connected ? os.hostname() : null,
        platform: connected ? process.platform : null,
        arch: connected ? process.arch : null,
        connectedAt: connected ? (this.#nodeInfo?.connectedAt ?? new Date().toISOString()) : null,
        lastHeartbeatAt: connected ? new Date().toISOString() : null,
        scopedFolders: [...this.#directConfig.scopedFolders],
        excludedFolders: [...this.#directConfig.excludedFolders],
        externalPolicy: this.#directConfig.externalPolicy,
        allowComputerUse: this.#directConfig.allowComputerUse,
        allowAppleAutomation: this.#directConfig.allowAppleAutomation,
        allowRemoteDesktopRelay: this.#directConfig.allowRemoteDesktopRelay,
        recentAudit: [...this.#auditLog],
      };
    }

    const connected = Boolean(this.#socket && this.#socket.readyState === 1 && this.#nodeInfo);
    if (!connected || !this.#nodeInfo) {
      return {
        connected: false,
        mode: "off",
        hostName: null,
        platform: null,
        arch: null,
        connectedAt: null,
        lastHeartbeatAt: null,
        scopedFolders: [],
        excludedFolders: [],
        externalPolicy: "block",
        allowComputerUse: false,
        allowAppleAutomation: false,
        allowRemoteDesktopRelay: false,
        recentAudit: [...this.#auditLog],
      };
    }

    return {
      connected: true,
      mode: this.#nodeInfo.mode,
      hostName: this.#nodeInfo.hostName,
      platform: this.#nodeInfo.platform,
      arch: this.#nodeInfo.arch,
      connectedAt: this.#nodeInfo.connectedAt,
      lastHeartbeatAt: this.#nodeInfo.lastHeartbeatAt,
      scopedFolders: [...this.#nodeInfo.scopedFolders],
      excludedFolders: [...this.#nodeInfo.excludedFolders],
      externalPolicy: this.#nodeInfo.externalPolicy,
      allowComputerUse: this.#nodeInfo.allowComputerUse,
      allowAppleAutomation: this.#nodeInfo.allowAppleAutomation,
      allowRemoteDesktopRelay: this.#nodeInfo.allowRemoteDesktopRelay,
      recentAudit: [...this.#auditLog],
    };
  }

  /**
   * Attaches an in-process `MacNodeLocalWorker` directly (useful for local/hybrid loopback or tests).
   */
  attachDirectWorker(worker: MacNodeLocalWorker | null, config?: MacNodeConfig): void {
    this.#directWorker = worker;
    this.#directConfig = config ? MacNodeConfigSchema.parse(config) : null;
    if (worker && this.#directConfig?.enabled && this.#directConfig.mode !== "off") {
      const now = new Date().toISOString();
      this.#nodeInfo = {
        mode: this.#directConfig.mode,
        hostName: os.hostname(),
        platform: process.platform,
        arch: process.arch,
        connectedAt: now,
        lastHeartbeatAt: now,
        scopedFolders: [...this.#directConfig.scopedFolders],
        excludedFolders: [...this.#directConfig.excludedFolders],
        externalPolicy: this.#directConfig.externalPolicy,
        allowComputerUse: this.#directConfig.allowComputerUse,
        allowAppleAutomation: this.#directConfig.allowAppleAutomation,
        allowRemoteDesktopRelay: this.#directConfig.allowRemoteDesktopRelay,
      };
    } else if (!this.#socket) {
      this.#nodeInfo = null;
    }
    this.#emitStatus();
  }

  updateDirectConfig(config: MacNodeConfig): void {
    this.#directConfig = MacNodeConfigSchema.parse(config);
    if (this.#directWorker) {
      this.attachDirectWorker(this.#directWorker, this.#directConfig);
    }
  }

  /**
   * Attaches a live authenticated `/ws/mac-node` WebSocket connection from the owner's Mac.
   */
  attachWebSocket(
    ws: WebSocket,
    initialRegistration?: Partial<{
      mode: MacNodeConfig["mode"];
      hostName: string;
      platform: string;
      arch: string;
      scopedFolders: string[];
      excludedFolders: string[];
      externalPolicy: MacNodeConfig["externalPolicy"];
      allowComputerUse: boolean;
      allowAppleAutomation: boolean;
      allowRemoteDesktopRelay: boolean;
    }>,
  ): void {
    if (this.#socket && this.#socket !== ws) {
      try {
        this.#socket.close(4000, "Replaced by newer Mac Node connection");
      } catch {
        // Ignore
      }
    }

    this.#socket = ws;
    const now = new Date().toISOString();
    this.#nodeInfo = {
      mode: initialRegistration?.mode ?? "scoped",
      hostName: initialRegistration?.hostName || "MacBook",
      platform: initialRegistration?.platform || "darwin",
      arch: initialRegistration?.arch || "arm64",
      connectedAt: now,
      lastHeartbeatAt: now,
      scopedFolders: initialRegistration?.scopedFolders ?? [],
      excludedFolders: initialRegistration?.excludedFolders ?? [],
      externalPolicy: initialRegistration?.externalPolicy ?? "block",
      allowComputerUse: initialRegistration?.allowComputerUse ?? false,
      allowAppleAutomation: initialRegistration?.allowAppleAutomation ?? false,
      allowRemoteDesktopRelay: initialRegistration?.allowRemoteDesktopRelay ?? false,
    };

    ws.on("message", (raw) => {
      if (this.#socket !== ws) return;
      const text = raw.toString("utf8");
      if (text === "ping") {
        if (this.#nodeInfo) {
          this.#nodeInfo.lastHeartbeatAt = new Date().toISOString();
        }
        try {
          if (ws.readyState === 1) {
            ws.send("pong");
          }
        } catch {
          // Ignore write errors on closing socket
        }
        return;
      }
      try {
        const msg = JSON.parse(text) as Record<string, unknown>;
        if (this.#nodeInfo) {
          this.#nodeInfo.lastHeartbeatAt = new Date().toISOString();
        }
        if (msg.type === "macNode.register" || msg.type === "macNode.config.updated") {
          const mode =
            msg.mode === "off" || msg.mode === "scoped" || msg.mode === "full-access"
              ? msg.mode
              : (this.#nodeInfo?.mode ?? "scoped");
          const externalPolicy =
            msg.externalPolicy === "ask" || msg.externalPolicy === "block"
              ? msg.externalPolicy
              : (this.#nodeInfo?.externalPolicy ?? "block");
          this.#nodeInfo = {
            mode,
            hostName:
              typeof msg.hostName === "string" && msg.hostName.trim()
                ? msg.hostName.trim()
                : (this.#nodeInfo?.hostName ?? "MacBook"),
            platform:
              typeof msg.platform === "string" && msg.platform.trim()
                ? msg.platform.trim()
                : (this.#nodeInfo?.platform ?? "darwin"),
            arch:
              typeof msg.arch === "string" && msg.arch.trim()
                ? msg.arch.trim()
                : (this.#nodeInfo?.arch ?? "arm64"),
            connectedAt: this.#nodeInfo?.connectedAt ?? now,
            lastHeartbeatAt: new Date().toISOString(),
            scopedFolders: Array.isArray(msg.scopedFolders)
              ? msg.scopedFolders.filter((x): x is string => typeof x === "string")
              : (this.#nodeInfo?.scopedFolders ?? []),
            excludedFolders: Array.isArray(msg.excludedFolders)
              ? msg.excludedFolders.filter((x): x is string => typeof x === "string")
              : (this.#nodeInfo?.excludedFolders ?? []),
            externalPolicy,
            allowComputerUse:
              typeof msg.allowComputerUse === "boolean"
                ? msg.allowComputerUse
                : (this.#nodeInfo?.allowComputerUse ?? true),
            allowAppleAutomation:
              typeof msg.allowAppleAutomation === "boolean"
                ? msg.allowAppleAutomation
                : (this.#nodeInfo?.allowAppleAutomation ?? true),
            allowRemoteDesktopRelay:
              typeof msg.allowRemoteDesktopRelay === "boolean"
                ? msg.allowRemoteDesktopRelay
                : (this.#nodeInfo?.allowRemoteDesktopRelay ?? true),
          };
          this.#emitStatus();
          return;
        }

        if (msg.type === "macNode.rpc.response" && typeof msg.id === "string") {
          const pending = this.#pendingRpcs.get(msg.id);
          if (!pending) return;
          this.#pendingRpcs.delete(msg.id);
          clearTimeout(pending.timer);
          if (msg.ok) {
            pending.resolve(msg.result);
          } else {
            pending.reject(new Error(typeof msg.error === "string" ? msg.error : "Mac Node RPC failed"));
          }
        }
      } catch {
        // Ignore malformed packets
      }
    });

    const onDisconnect = () => {
      if (this.#socket === ws) {
        this.#socket = null;
        this.#nodeInfo = null;
        for (const [id, pending] of this.#pendingRpcs.entries()) {
          clearTimeout(pending.timer);
          pending.reject(new Error("Mac Node disconnected during RPC call."));
          this.#pendingRpcs.delete(id);
        }
        this.#emitStatus();
      }
    };

    ws.once("close", onDisconnect);
    ws.once("error", onDisconnect);
    this.#emitStatus();
  }

  /**
   * 1-Tap Kill-Switch: immediately tells the connected Mac Node to switch to `off`
   * and closes the connection.
   */
  triggerKillSwitch(reason = "Kill-switch triggered by owner"): MacNodeStatus {
    this.appendAudit({
      action: "kill_switch",
      summary: reason,
      origin: "owner",
      status: "completed",
    });

    if (this.#directConfig) {
      this.#directConfig = {
        ...this.#directConfig,
        enabled: false,
        mode: "off",
      };
    }

    if (this.#socket) {
      const sock = this.#socket;
      this.#socket = null;
      this.#nodeInfo = null;
      try {
        if (sock.readyState === 1) {
          sock.send(JSON.stringify({ type: "macNode.killSwitch", reason }));
        }
        sock.close(4002, reason);
      } catch {
        // Ignore
      }
    } else {
      this.#nodeInfo = null;
    }

    for (const [id, pending] of this.#pendingRpcs.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Mac Node disconnected by kill-switch."));
      this.#pendingRpcs.delete(id);
    }

    this.#emitStatus();
    return this.getStatus();
  }

  appendAudit(params: {
    action: string;
    summary: string;
    origin: MacNodeTriggerOrigin;
    status: "completed" | "blocked" | "error";
    error?: string | null;
  }): MacNodeAuditEntry {
    const entry: MacNodeAuditEntry = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      action: params.action,
      summary: params.summary.slice(0, 400),
      origin: params.origin,
      status: params.status,
      error: params.error ? params.error.slice(0, 400) : null,
    };
    this.#auditLog.unshift(entry);
    if (this.#auditLog.length > MAX_AUDIT_ENTRIES) {
      this.#auditLog.length = MAX_AUDIT_ENTRIES;
    }
    return entry;
  }

  clearAudit(): void {
    this.#auditLog.length = 0;
    this.#directWorker?.clearAuditLog();
    this.#emitStatus();
  }

  async callRpc<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    options?: {
      origin?: MacNodeTriggerOrigin;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<T> {
    const origin: MacNodeTriggerOrigin = options?.origin ?? "owner";
    const isRd = method.startsWith("remoteDesktop.");

    if (this.#directWorker && this.#directConfig) {
      const req: MacNodeRpcRequest = {
        type: "macNode.rpc.request",
        id: randomUUID(),
        method,
        origin,
        params,
      };
      const res = await this.#directWorker.handleRpcRequest(req);
      if (!isRd) {
        this.appendAudit({
          action: method,
          summary: `${method} (${res.ok ? "ok" : "error"})`,
          origin,
          status: res.ok
            ? "completed"
            : (res.error ?? "").toLowerCase().includes("blocked") ||
                (res.error ?? "").toLowerCase().includes("denied")
              ? "blocked"
              : "error",
          error: res.error ?? null,
        });
        this.#emitStatus();
      }
      if (!res.ok) {
        throw new Error(res.error ?? "Mac Node RPC failed");
      }
      return res.result as T;
    }

    if (this.#socket?.readyState !== 1 || !this.#nodeInfo) {
      throw new Error("Mac Node is not connected to this VPS.");
    }

    if (this.#nodeInfo.mode === "off") {
      throw new Error("Mac Node is currently in 'off' mode.");
    }

    const id = randomUUID();
    const rawTimeout = options?.timeoutMs;
    const timeoutMs = Math.min(
      300_000,
      Math.max(
        2_000,
        typeof rawTimeout === "number" && Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : 45_000,
      ),
    );
    const req: MacNodeRpcRequest = {
      type: "macNode.rpc.request",
      id,
      method,
      origin,
      params,
    };

    try {
      const result = await new Promise<T>((resolvePromise, rejectPromise) => {
        const onAbort = () => {
          this.#pendingRpcs.delete(id);
          clearTimeout(timer);
          rejectPromise(new Error("Mac Node RPC aborted."));
        };

        const timer = setTimeout(() => {
          this.#pendingRpcs.delete(id);
          options?.signal?.removeEventListener("abort", onAbort);
          rejectPromise(new Error(`Mac Node RPC "${method}" timed out after ${timeoutMs}ms.`));
        }, timeoutMs);
        timer.unref();

        if (options?.signal) {
          if (options.signal.aborted) {
            clearTimeout(timer);
            rejectPromise(new Error("Mac Node RPC aborted."));
            return;
          }
          options.signal.addEventListener("abort", onAbort, { once: true });
        }

        this.#pendingRpcs.set(id, {
          resolve: (val) => {
            options?.signal?.removeEventListener("abort", onAbort);
            resolvePromise(val as T);
          },
          reject: (err) => {
            options?.signal?.removeEventListener("abort", onAbort);
            rejectPromise(err);
          },
          timer,
        });

        const sock = this.#socket;
        if (!sock) {
          clearTimeout(timer);
          options?.signal?.removeEventListener("abort", onAbort);
          this.#pendingRpcs.delete(id);
          rejectPromise(new Error("Mac Node WebSocket is not open."));
          return;
        }
        if (sock.readyState !== 1) {
          clearTimeout(timer);
          options?.signal?.removeEventListener("abort", onAbort);
          this.#pendingRpcs.delete(id);
          rejectPromise(new Error("Mac Node WebSocket is not open."));
          return;
        }

        try {
          sock.send(JSON.stringify(req));
        } catch (sendErr) {
          clearTimeout(timer);
          options?.signal?.removeEventListener("abort", onAbort);
          this.#pendingRpcs.delete(id);
          rejectPromise(sendErr instanceof Error ? sendErr : new Error(String(sendErr)));
        }
      });

      if (!isRd) {
        this.appendAudit({
          action: method,
          summary: `${method} executed on ${this.#nodeInfo.hostName}`,
          origin,
          status: "completed",
        });
        this.#emitStatus();
      }
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!isRd) {
        this.appendAudit({
          action: method,
          summary: `${method} failed on ${this.#nodeInfo?.hostName ?? "Mac Node"}`,
          origin,
          status:
            msg.toLowerCase().includes("blocked") || msg.toLowerCase().includes("denied")
              ? "blocked"
              : "error",
          error: msg,
        });
        this.#emitStatus();
      }
      throw err;
    }
  }

  // ---- Remote Desktop Relay (`HP ⇄ VPS ⇄ Mac Node`) ----

  getRemoteDesktopStatus(): Promise<RemoteDesktopStatus> {
    return this.callRpc<RemoteDesktopStatus>(
      "remoteDesktop.getStatus",
      {},
      { origin: "remote-desktop", timeoutMs: 10_000 },
    );
  }

  createRemoteDesktopSession(input: {
    clientName?: string;
    displayId?: string;
    fps?: number;
    maxWidth?: number;
    skipApproval?: boolean;
  }): Promise<RemoteDesktopSession> {
    return this.callRpc<RemoteDesktopSession>(
      "remoteDesktop.createSession",
      input as Record<string, unknown>,
      { origin: "remote-desktop", timeoutMs: 15_000 },
    );
  }

  selectRemoteDesktopDisplay(sessionId: string, displayId: string): Promise<RemoteDesktopSession | null> {
    return this.callRpc<RemoteDesktopSession | null>(
      "remoteDesktop.selectDisplay",
      { sessionId, displayId },
      { origin: "remote-desktop", timeoutMs: 10_000 },
    );
  }

  updateRemoteDesktopStreamParams(
    sessionId: string,
    patch: { fps?: number; maxWidth?: number; displayId?: string },
  ): Promise<RemoteDesktopSession | null> {
    return this.callRpc<RemoteDesktopSession | null>(
      "remoteDesktop.updateStreamParams",
      { sessionId, ...patch },
      { origin: "remote-desktop", timeoutMs: 10_000 },
    );
  }

  closeRemoteDesktopSession(sessionId: string): Promise<RemoteDesktopSession | null> {
    return this.callRpc<RemoteDesktopSession | null>(
      "remoteDesktop.closeSession",
      { sessionId },
      { origin: "remote-desktop", timeoutMs: 10_000 },
    );
  }

  captureRemoteDesktopFrame(options?: {
    displayId?: string;
    maxWidth?: number;
    requireEnabled?: boolean;
    sessionId?: string;
  }): Promise<RemoteDesktopFrame> {
    return this.callRpc<RemoteDesktopFrame>(
      "remoteDesktop.captureFrame",
      (options ?? {}) as Record<string, unknown>,
      { origin: "remote-desktop", timeoutMs: 15_000 },
    );
  }

  dispatchRemoteDesktopInput(input: RemoteDesktopInput): Promise<RemoteDesktopInputResult> {
    return this.callRpc<RemoteDesktopInputResult>(
      "remoteDesktop.dispatchInput",
      { input },
      { origin: "remote-desktop", timeoutMs: 12_000 },
    );
  }

  // ---- Convenience Tool Dispatchers ----

  executeComputerUse(
    input: ComputerUseActionInput,
    options?: { origin?: MacNodeTriggerOrigin; signal?: AbortSignal; externalApproved?: boolean },
  ): Promise<ComputerUseResult> {
    return this.callRpc<ComputerUseResult>(
      "computer_use.execute",
      {
        ...input,
        __externalApproved: options?.externalApproved ?? false,
      },
      { origin: options?.origin, signal: options?.signal, timeoutMs: 30_000 },
    );
  }

  queryAppleApp(
    input: {
      app: "Mail" | "Calendar" | "Contacts" | "Reminders" | "Notes" | "Safari";
      action?: "list" | "search" | "summary";
      query?: string;
      limit?: number;
    },
    options?: { origin?: MacNodeTriggerOrigin; signal?: AbortSignal; externalApproved?: boolean },
  ): Promise<AppleAppQueryResult> {
    return this.callRpc<AppleAppQueryResult>(
      "apple_app.query",
      {
        ...input,
        __externalApproved: options?.externalApproved ?? false,
      },
      { origin: options?.origin, signal: options?.signal, timeoutMs: 20_000 },
    );
  }

  executeBrowserAction(
    input: BrowserActionInput,
    options?: { origin?: MacNodeTriggerOrigin; signal?: AbortSignal; externalApproved?: boolean },
  ): Promise<Record<string, unknown>> {
    return this.callRpc<Record<string, unknown>>(
      "browser.action",
      {
        ...input,
        __externalApproved: options?.externalApproved ?? false,
      },
      { origin: options?.origin, signal: options?.signal, timeoutMs: 30_000 },
    );
  }

  #emitStatus(): void {
    try {
      this.#onStatusChanged?.(this.getStatus());
    } catch {
      // Ignore subscriber errors
    }
  }
}
