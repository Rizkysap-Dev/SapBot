import { execFile, spawn } from "node:child_process";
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
import { dirname, isAbsolute, join, relative } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { isAutonomousPermissionMode } from "@sapbot/contracts";
import { isUnsafeRegexPattern } from "../services/workflow-runner.js";
import type { BuiltinTool, BuiltinToolDeps } from "./builtin-types";
import { redactSecretsFromText } from "./secret-redaction.js";
import {
  buildDockerSandboxInvocation,
  buildMacSeatbeltProfile,
  canUseMacSeatbelt,
  inspectShellCommand,
  isDockerSandboxAvailable,
  ShellSessionManager,
} from "./shell-guardrails.js";
import { resolveShellCommandWithGitCoAuthor } from "./shell-parser.js";
import {
  buildCommandProcessEnv,
  expandHome,
  isProtectedInternalPath,
  isProtectedSapBotSystemFile,
  isWithinDir,
  resolveAuthorizedPath,
} from "./tool-security";

const IGNORED_SEARCH_DIRS = new Set(["node_modules", ".git", "dist", "out", ".next", ".turbo"]);
const MAX_READ_BYTES = 240 * 1024;
const MAX_EDIT_BYTES = 2 * 1024 * 1024;
const MAX_GREP_FILES = 2_000;
const MAX_GREP_DEPTH = 20;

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

export function createFsTools(
  deps: BuiltinToolDeps,
  shellSessions = new ShellSessionManager(),
): BuiltinTool[] {
  return [
    {
      name: "read_file",
      description: "Read the contents of a file inside the agent workspace or allowed folders.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative or absolute path to file" },
          startLine: { type: "number", description: "Optional 1-based start line" },
          endLine: { type: "number", description: "Optional 1-based end line" },
        },
        required: ["path"],
      },
      execute: async (args, ctx) => {
        const target = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          String(args.path ?? ""),
          "read",
        );
        const stat = statSync(target);
        if (stat.isDirectory()) throw new Error("Target path is a directory, not a file.");
        const rawStart = Number(args.startLine);
        const rawEnd = Number(args.endLine);
        const start = Number.isFinite(rawStart) ? Math.max(1, Math.floor(rawStart)) : null;
        const end = Number.isFinite(rawEnd) ? Math.max(start ?? 1, Math.floor(rawEnd)) : null;
        if (start || end) {
          const { text, truncated } = readBoundedLineRange(target, start, end, MAX_READ_BYTES);
          return truncated ? `${text}\n\n[Line slice truncated at ${MAX_READ_BYTES} bytes]` : text;
        }
        const { text, truncated } = readBoundedHead(target, MAX_READ_BYTES);
        return truncated ? `${text}\n\n[Truncated at ${MAX_READ_BYTES} bytes]` : text;
      },
    },
    {
      name: "write_file",
      description: "Create or overwrite a file in the agent workspace or allowed folders.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path to write" },
          content: { type: "string", description: "Complete text content to write" },
        },
        required: ["path", "content"],
      },
      execute: async (args, ctx) => {
        const target = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          String(args.path ?? ""),
          "write",
        );
        const content = String(args.content ?? "");
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content, "utf8");
        return `Wrote ${Buffer.byteLength(content, "utf8")} bytes to ${target}`;
      },
    },
    {
      name: "edit_file",
      description: "Replace an exact text snippet inside an existing file.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Path to existing file" },
          search: { type: "string", description: "Exact string to find" },
          replace: { type: "string", description: "Replacement text" },
        },
        required: ["path", "search", "replace"],
      },
      execute: async (args, ctx) => {
        const target = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          String(args.path ?? ""),
          "write",
        );
        const search = String(args.search ?? "");
        const replace = String(args.replace ?? "");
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
        return `Updated ${target}`;
      },
    },
    {
      name: "list_files",
      description: "List files and directories at a given path.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Directory path (defaults to workspace root)" },
        },
      },
      execute: async (args, ctx) => {
        const target = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          String(args.path ?? "."),
          "read",
        );
        const excludedExpanded = ctx.agent.excludedFolders.filter((f) => f.trim()).map((f) => expandHome(f));
        const protectInternal = !isAutonomousPermissionMode(ctx.agent.permissionMode);
        const entries = readdirSync(target, { withFileTypes: true })
          .filter((e) => {
            if (IGNORED_SEARCH_DIRS.has(e.name)) return false;
            const entryPath = join(target, e.name);
            if (protectInternal && isProtectedInternalPath(entryPath, deps.workspaceManager.sharedRoot)) {
              return false;
            }
            if (isProtectedSapBotSystemFile(entryPath, deps.workspaceManager.sharedRoot)) {
              return false;
            }
            return !excludedExpanded.some((ex) => isWithinDir(entryPath, ex));
          })
          .map((e) => `${e.isDirectory() ? "[dir]" : "[file]"} ${e.name}`)
          .sort();
        return entries.length > 0 ? entries.join("\n") : "(empty directory)";
      },
    },
    {
      name: "grep_search",
      description: "Search for a text pattern or regex across files in a workspace directory.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Substring or regular expression to match" },
          path: { type: "string", description: "Directory to search (defaults to workspace root)" },
          maxResults: { type: "number", description: "Max matching lines (default 50)" },
        },
        required: ["pattern"],
      },
      execute: async (args, ctx) => {
        const root = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          String(args.path ?? "."),
          "read",
        );
        const pattern = String(args.pattern ?? "");
        if (!pattern) throw new Error("pattern is required.");
        if (pattern.length > 256) {
          throw new Error("Search pattern is too long (max 256 characters).");
        }
        const rawMax = Number(args.maxResults);
        const maxResults = Math.min(200, Math.max(1, Number.isFinite(rawMax) ? Math.floor(rawMax) : 50));
        const hasNestedQuantifier = isUnsafeRegexPattern(pattern);
        let matcher: (line: string) => boolean;
        if (hasNestedQuantifier) {
          const lower = pattern.toLowerCase();
          matcher = (line) => line.toLowerCase().includes(lower);
        } else {
          try {
            const regex = new RegExp(pattern, "i");
            matcher = (line) => regex.test(line);
          } catch (err) {
            throw new Error(
              `Invalid search regex pattern: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        const excludedExpanded = ctx.agent.excludedFolders.filter((f) => f.trim()).map((f) => expandHome(f));
        const protectInternal = !isAutonomousPermissionMode(ctx.agent.permissionMode);
        const isAllowedEntry = (entryPath: string): boolean => {
          if (!isWithinDir(entryPath, root)) return false;
          if (protectInternal && isProtectedInternalPath(entryPath, deps.workspaceManager.sharedRoot)) {
            return false;
          }
          if (isProtectedSapBotSystemFile(entryPath, deps.workspaceManager.sharedRoot)) {
            return false;
          }
          return !excludedExpanded.some((ex) => isWithinDir(entryPath, ex));
        };

        const matches: string[] = [];
        let scannedFiles = 0;
        const walk = (dir: string, depth: number): void => {
          if (matches.length >= maxResults || scannedFiles >= MAX_GREP_FILES || depth > MAX_GREP_DEPTH) {
            return;
          }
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
            if (!isAllowedEntry(full)) continue;
            if (entry.isDirectory()) {
              walk(full, depth + 1);
            } else if (entry.isFile()) {
              scannedFiles += 1;
              try {
                const st = statSync(full);
                if (st.size > 512 * 1024) continue;
                const lines = readFileSync(full, "utf8").split("\n");
                for (let i = 0; i < lines.length; i += 1) {
                  if (matcher(lines[i] ?? "")) {
                    matches.push(`${relative(root, full)}:${i + 1}: ${(lines[i] ?? "").trim()}`);
                    if (matches.length >= maxResults) return;
                  }
                }
              } catch {
                // Ignore binary/unreadable files
              }
            }
          }
        };

        walk(root, 0);
        return matches.length > 0 ? matches.join("\n") : "No matches found.";
      },
    },
    {
      name: "run_command",
      description:
        "Run a shell command inside the agent workspace or allowed working directory. Preserves working directory (cd) and exported environment variables across calls within the same thread.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to execute" },
          cwd: {
            type: "string",
            description: "Optional working directory override (defaults to current thread shell directory)",
          },
          timeoutMs: { type: "number", description: "Timeout in milliseconds (default 30000)" },
          persistent: {
            type: "boolean",
            description: "Persist working directory and exported env vars in this thread (default true)",
          },
          resetSession: {
            type: "boolean",
            description: "Reset the thread shell session before running this command (default false)",
          },
        },
        required: ["command"],
      },
      execute: async (args, ctx) => {
        const command = String(args.command ?? "").trim();
        if (!command) throw new Error("command cannot be empty.");

        if (args.resetSession === true) {
          shellSessions.resetSession(ctx.agent.id, ctx.threadId);
        }

        const session = shellSessions.getSession(ctx.agent.id, ctx.threadId, ctx.agent.workspacePath);

        const rawCwdArg = typeof args.cwd === "string" ? args.cwd.trim() : "";
        const targetCwdInput =
          rawCwdArg && rawCwdArg !== "."
            ? isAbsolute(expandHome(rawCwdArg))
              ? rawCwdArg
              : join(session.cwd, rawCwdArg)
            : session.cwd;

        const cwd = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          targetCwdInput,
          "write",
        );

        const inspection = inspectShellCommand(command, {
          agent: ctx.agent,
          sharedRoot: deps.workspaceManager.sharedRoot,
          cwd,
        });
        if (inspection.verdict === "blocked") {
          throw new Error(`Command blocked by safety guardrails: ${inspection.reasons.join("; ")}`);
        }

        if (rawCwdArg && rawCwdArg !== ".") {
          session.cwd = cwd;
        }

        const rawTimeout = Number(args.timeoutMs);
        const timeoutMs = Math.min(
          300_000,
          Math.max(1_000, Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : 30_000),
        );
        const useDocker = ctx.agent.executionSandbox === "docker";
        const baseCmdEnv = buildCommandProcessEnv(ctx.agent, deps.db);
        const usePersistence = args.persistent !== false && (process.platform !== "win32" || useDocker);
        const cmdEnv: Record<string, string | undefined> = {
          ...baseCmdEnv,
          ...(usePersistence ? session.env : {}),
          HISTFILE: "/dev/null",
        };

        const posixShell = resolvePosixShell();
        const serverSettings =
          ctx.serverSettings ?? deps.getServerSettings?.() ?? deps.db?.getServerSettings?.();
        const effectiveRawCommand = resolveShellCommandWithGitCoAuthor(command, serverSettings);
        const persisted = usePersistence
          ? shellSessions.wrapPosixCommandForPersistence(effectiveRawCommand)
          : null;
        const effectiveCommand = persisted ? persisted.wrappedCommand : effectiveRawCommand;

        let spawnBin: string;
        let spawnArgs: string[];
        let spawnEnv: NodeJS.ProcessEnv | Record<string, string | undefined> = cmdEnv;
        let dockerContainerName: string | null = null;
        let dockerCleanup: (() => void) | null = null;

        if (useDocker) {
          if (!isDockerSandboxAvailable()) {
            throw new Error(
              "Docker sandbox is enabled on this agent, but Docker CLI/daemon is unavailable. Start Docker or switch Execution Sandbox to host.",
            );
          }
          const dockerInvocation = buildDockerSandboxInvocation({
            agent: ctx.agent,
            sharedRoot: deps.workspaceManager.sharedRoot,
            cwd,
            command: effectiveCommand,
            env: cmdEnv,
            useEnvFile: true,
          });
          spawnBin = dockerInvocation.bin;
          spawnArgs = dockerInvocation.args;
          dockerContainerName = dockerInvocation.containerName;
          dockerCleanup = dockerInvocation.cleanup;
          // Host docker CLI may need DOCKER_HOST/DOCKER_CONFIG; container itself only gets filtered --env-file above.
          spawnEnv = process.env;
        } else {
          const useSeatbelt =
            canUseMacSeatbelt() &&
            !isAutonomousPermissionMode(ctx.agent.permissionMode) &&
            process.env.SAPBOT_DISABLE_SEATBELT !== "1";

          const posixShellFlag = process.platform === "darwin" ? "-lc" : "-c";
          spawnBin =
            process.platform === "win32" ? "cmd" : useSeatbelt ? "/usr/bin/sandbox-exec" : posixShell;
          spawnArgs =
            process.platform === "win32"
              ? ["/c", effectiveCommand]
              : useSeatbelt
                ? [
                    "-p",
                    buildMacSeatbeltProfile({
                      agent: ctx.agent,
                      sharedRoot: deps.workspaceManager.sharedRoot,
                    }),
                    posixShell,
                    posixShellFlag,
                    effectiveCommand,
                  ]
                : [posixShellFlag, effectiveCommand];
        }
        const useProcessGroup = process.platform !== "win32";

        if (ctx.signal.aborted) {
          dockerCleanup?.();
          throw new Error("Command aborted.");
        }

        return new Promise<string>((resolve, reject) => {
          const child = spawn(spawnBin, spawnArgs, {
            cwd,
            env: spawnEnv,
            stdio: ["ignore", "pipe", "pipe"],
            detached: useProcessGroup,
          });
          let stdout = "";
          let stateTail = "";
          let stderr = "";
          let finished = false;
          let killTimer: ReturnType<typeof setTimeout> | null = null;

          const sendKill = (sig: NodeJS.Signals) => {
            if (useProcessGroup && child.pid) {
              try {
                process.kill(-child.pid, sig);
                return;
              } catch {
                // Fallback to direct child signal
              }
            }
            try {
              child.kill(sig);
            } catch {
              // Ignore already exited
            }
          };

          const terminateProcessTree = () => {
            if (dockerContainerName) {
              execFile(spawnBin, ["rm", "-f", dockerContainerName], { timeout: 3_000 }, () => {});
            }
            if (child.exitCode !== null) return;
            sendKill("SIGTERM");
            killTimer = setTimeout(() => {
              killTimer = null;
              if (child.exitCode === null) {
                sendKill("SIGKILL");
              }
            }, 1_500);
            killTimer.unref();
          };

          const finish = (err?: Error, output?: string) => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            ctx.signal.removeEventListener("abort", onAbort);
            dockerCleanup?.();
            if (err) reject(err);
            else resolve(output ?? "");
          };

          const onAbort = () => {
            terminateProcessTree();
            finish(new Error("Command aborted."));
          };
          ctx.signal.addEventListener("abort", onAbort, { once: true });

          const timer = setTimeout(() => {
            terminateProcessTree();
            finish(
              new Error(
                redactSecretsFromText(`Command timed out after ${timeoutMs}ms.\n${stdout}${stderr}`.trim()),
              ),
            );
          }, timeoutMs);
          timer.unref();

          child.stdout.on("data", (chunk: Buffer) => {
            const text = chunk.toString("utf8");
            if (stdout.length < 140_000) {
              stdout += text.slice(0, 140_000 - stdout.length);
            }
            if (persisted) {
              stateTail = (stateTail + text).slice(-32_768);
            }
          });
          child.stderr.on("data", (chunk: Buffer) => {
            if (stderr.length < 120_000) stderr += chunk.toString("utf8");
          });
          child.on("error", (err) => finish(err));
          child.on("close", (code) => {
            if (killTimer) {
              clearTimeout(killTimer);
              killTimer = null;
            }
            let cleanOut = stdout;
            if (persisted) {
              const sourceForState = stdout.includes(persisted.markers.begin) ? stdout : stateTail;
              const extracted = shellSessions.extractAndApplyState({
                agent: ctx.agent,
                threadId: ctx.threadId,
                sharedRoot: deps.workspaceManager.sharedRoot,
                rawStdout: sourceForState,
                baseEnv: baseCmdEnv,
                markers: persisted.markers,
              });
              cleanOut = stdout.includes(persisted.markers.begin) ? extracted.cleanStdout : stdout;
            }
            const safeStdout = redactSecretsFromText(cleanOut.trim());
            const safeStderr = redactSecretsFromText(stderr.trim());
            const combined = [
              `Exit code: ${String(code ?? 0)}`,
              safeStdout ? `STDOUT:\n${safeStdout}` : "",
              safeStderr ? `STDERR:\n${safeStderr}` : "",
            ]
              .filter(Boolean)
              .join("\n\n");
            finish(undefined, combined);
          });
        });
      },
    },
  ];
}
