import { spawn } from "node:child_process";
import {
  getProviderCapabilities,
  isAutonomousPermissionMode,
  type ProviderAvailability,
  type ProviderDescriptor,
} from "@sapbot/contracts";
import { evaluateAgentRuntimePolicy } from "../tools/tool-security.js";
import { buildProviderRuntimeConfig } from "./account-discovery.js";
import {
  buildAugmentedEnv,
  detectProviderSubscriptionStatus,
  readCommandVersion,
  resolveExecutable,
} from "./cli-discovery.js";
import {
  type CheckAvailabilityOptions,
  formatPromptWithAttachments,
  type ProviderDriver,
  type StoredProviderCredential,
  safeJsonParse,
  stringifyToolPayload,
  type TurnEvent,
  type TurnInput,
} from "./driver.js";
import { buildMcpServerEntries, writePiMcpExtensionFile } from "./mcp-config-helper.js";
import { syncProviderModels } from "./model-sync.js";
import { bindWatchdogActivity, ProviderIdleWatchdog } from "./provider-idle-watchdog.js";

function buildPiPrompt(input: TurnInput): string {
  const prompt = formatPromptWithAttachments(input.prompt, input.attachments);
  if (input.history.length === 0 && !input.systemPrompt.trim()) {
    return prompt;
  }
  const blocks: string[] = [];
  if (input.systemPrompt.trim()) {
    blocks.push(`<system_instructions>\n${input.systemPrompt.trim()}\n</system_instructions>`);
  }
  if (input.history.length > 0) {
    const historyText = input.history
      .slice(-12)
      .map((entry) => `${entry.role.toUpperCase()}: ${entry.content}`)
      .join("\n\n");
    if (historyText.trim()) {
      blocks.push(`<conversation_history>\n${historyText}\n</conversation_history>`);
    }
  }
  blocks.push(prompt);
  return blocks.join("\n\n");
}

const PI_NATIVE_TOOLS: ReadonlyArray<{
  name: string;
  risk: "read" | "write" | "exec";
  fullAccessDefault: boolean;
}> = [
  { name: "read", risk: "read", fullAccessDefault: true },
  { name: "grep", risk: "read", fullAccessDefault: false },
  { name: "find", risk: "read", fullAccessDefault: false },
  { name: "ls", risk: "read", fullAccessDefault: false },
  { name: "write", risk: "write", fullAccessDefault: true },
  { name: "edit", risk: "write", fullAccessDefault: true },
  { name: "bash", risk: "exec", fullAccessDefault: true },
];

/** Build Pi CLI `--mode rpc` arguments enforcing SapBot permission modes and runtime policy on native tools. */
export function buildPiRpcArgs(input: TurnInput, options?: { mcpExtensionPath?: string | null }): string[] {
  const args: string[] = ["--mode", "rpc", "--no-session"];
  if (input.disableTools) {
    args.push("--no-tools");
  } else {
    const mode = input.agent.permissionMode;
    const modeTools = PI_NATIVE_TOOLS.filter((tool) => {
      if (mode === "ask") return tool.risk === "read";
      if (mode === "workspace-only") return tool.risk !== "exec";
      return tool.fullAccessDefault;
    });

    const hasPolicyRestrictions = Boolean(
      input.agent.runtimePolicy &&
        (input.agent.runtimePolicy.toolAllowlist.length > 0 ||
          input.agent.runtimePolicy.toolDenylist.length > 0 ||
          input.agent.runtimePolicy.allowedActionCategories.length > 0),
    );
    const allowedTools = modeTools
      .filter((tool) =>
        hasPolicyRestrictions
          ? evaluateAgentRuntimePolicy({
              agent: input.agent,
              toolName: tool.name,
              toolRisk: tool.risk,
            }).allowed
          : true,
      )
      .map((tool) => tool.name);

    if (allowedTools.length === 0) {
      args.push("--no-tools");
    } else if (!isAutonomousPermissionMode(mode) || allowedTools.length < modeTools.length) {
      args.push("--tools", allowedTools.join(","));
    }

    if (options?.mcpExtensionPath) {
      args.push("--extension", options.mcpExtensionPath);
    }
  }

  const requestedModel = input.agent.model?.trim();
  if (requestedModel && requestedModel !== "default") {
    args.push("--model", requestedModel);
  }
  return args;
}

/** Provider driver for Pi CLI's native `--mode rpc` JSONL protocol. */
export class PiRpcDriver implements ProviderDriver {
  readonly id = "pi-rpc";

  constructor(private readonly options: { idleTimeoutMs?: number } = {}) {}

  async checkAvailability(
    descriptor: ProviderDescriptor,
    credential?: StoredProviderCredential | null,
    options?: CheckAvailabilityOptions,
  ): Promise<ProviderAvailability> {
    const binary = descriptor.cliBinary ?? "pi";
    const resolved = await resolveExecutable(binary);
    const sub = detectProviderSubscriptionStatus(descriptor.id, options?.accountProfileDir);
    const caps = getProviderCapabilities(descriptor.id);
    const unsupportedKey = Boolean(credential?.apiKey?.trim());
    const configured = !unsupportedKey && Boolean(sub.signedIn || caps.noAuthRequired);
    const version = resolved
      ? await readCommandVersion(resolved, ["--version"], 3500, { forceRefresh: options?.forceRefresh })
      : null;
    const synced = await syncProviderModels(descriptor, {
      credential: credential ? { ...credential, apiKey: null } : credential,
      binaryPath: resolved,
      installedVersion: version,
      accountProfileDir: options?.accountProfileDir,
      forceRefresh: options?.forceRefresh,
    });
    const note = !resolved
      ? `CLI "${binary}" not found in PATH — click Install CLI`
      : unsupportedKey
        ? "Generic Pi API keys are unsupported. Configure the selected backend in Pi Terminal, then remove the generic SapBot key."
        : sub.label
          ? `${sub.label} • ${version ?? "Pi CLI"}`
          : `${version ?? "Pi CLI installed"} — configure backend authentication with Pi Terminal /login`;
    return {
      id: descriptor.id,
      displayName: descriptor.displayName,
      transport: descriptor.transport,
      available: Boolean(resolved) && !unsupportedKey,
      configured,
      binaryPath: resolved,
      version,
      models: synced.models,
      modelLabels: synced.labels,
      modelBadges: synced.badges,
      compatibilityStatus: synced.compatibilityStatus,
      compatibilityNote: synced.compatibilityNote ?? null,
      modelSource: synced.source,
      modelsUpdatedAt: synced.updatedAt,
      note: synced.compatibilityNote ? `${note} • ${synced.compatibilityNote}` : note,
      authMethod: configured ? "subscription" : "none",
      accountLabel: unsupportedKey ? null : sub.label,
    };
  }

  async *runTurn(descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
    if (input.signal.aborted) return;
    if (input.apiKey?.trim()) {
      yield {
        type: "error",
        message:
          "Generic Pi API keys are unsupported; configure authentication for the selected backend in Pi Terminal and remove the generic SapBot key.",
      };
      return;
    }

    const binary = descriptor.cliBinary ?? "pi";
    const resolved = await resolveExecutable(binary);
    if (!resolved) {
      yield { type: "error", message: `${descriptor.displayName} CLI ("${binary}") was not found on PATH.` };
      return;
    }

    if (input.signal.aborted) return;
    const procCfg = buildProviderRuntimeConfig("pi", input.accountProfileDir);
    const mcpFiles = writePiMcpExtensionFile(
      buildMcpServerEntries(input),
      input.getOpenAiTools?.() ?? input.openAiTools,
    );
    const args = buildPiRpcArgs(input, { mcpExtensionPath: mcpFiles.extensionPath });

    const child = spawn(resolved, args, {
      cwd: input.agent.workspacePath,
      env: buildAugmentedEnv(
        {
          ...procCfg.extraEnv,
          ...(mcpFiles.mcpJsonPath ? { SAPBOT_PI_MCP_CONFIG: mcpFiles.mcpJsonPath } : {}),
        },
        {
          stripHostSecrets:
            Boolean(input.disableTools) || !isAutonomousPermissionMode(input.agent.permissionMode),
        },
      ),
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin?.on("error", () => {});

    const events: TurnEvent[] = [];
    let wake: (() => void) | null = null;
    let finished = false;
    let stdoutBuf = "";
    let stderrTail = "";
    let turnDone = false;
    let assistantError: string | null = null;

    const signalWake = () => {
      if (wake) {
        const fn = wake;
        wake = null;
        fn();
      }
    };
    const pushEvent = (event: TurnEvent) => {
      if (finished) return;
      if (events.length >= 4096) {
        events.length = 0;
        events.push({ type: "error", message: "Pi event queue exceeded its limit." });
        turnDone = true;
        finished = true;
        stopChild();
        signalWake();
        return;
      }
      events.push(event);
      signalWake();
    };
    const writeRpc = (payload: Record<string, unknown>) => {
      if (child.stdin?.writable && !child.stdin.destroyed) {
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      }
    };
    let killTimer: ReturnType<typeof setTimeout> | null = null;
    const stopChild = () => {
      if (child.exitCode === null && !child.killed) {
        try {
          child.kill("SIGTERM");
        } catch {
          // Ignore kill errors
        }
      }
      if (child.exitCode === null && !killTimer) {
        killTimer = setTimeout(() => {
          if (child.exitCode === null) {
            try {
              child.kill("SIGKILL");
            } catch {
              /* Child may have already exited. */
            }
          }
        }, 1500);
        killTimer.unref?.();
      }
    };
    const idle = new ProviderIdleWatchdog(() => {
      pushEvent({ type: "error", message: "Pi timed out waiting for provider activity." });
      turnDone = true;
      stopChild();
      finished = true;
      signalWake();
    }, this.options.idleTimeoutMs);
    const unbindMcpActivity = bindWatchdogActivity(idle, input.mcpBridge?.subscribeActivity);

    const onAbort = () => {
      stopChild();
      finished = true;
      signalWake();
    };
    input.signal.addEventListener("abort", onAbort, { once: true });

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      idle.touch();
      stderrTail = (stderrTail + chunk).slice(-4096);
    });
    child.on("error", (err) => {
      pushEvent({ type: "error", message: err.message });
      finished = true;
      signalWake();
    });
    child.on("close", (code) => {
      if (killTimer) clearTimeout(killTimer);
      if (!turnDone && !input.signal.aborted) {
        pushEvent({
          type: "error",
          message:
            code === 0
              ? "Pi exited before agent_end. The response may be incomplete."
              : stderrTail.trim() || `${binary} exited with code ${String(code ?? "unknown")}`,
        });
      }
      finished = true;
      signalWake();
    });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (finished || turnDone) return;
      idle.touch();
      if (stdoutBuf.length + chunk.length > 4 * 1024 * 1024) {
        stdoutBuf = "";
        pushEvent({ type: "error", message: "Pi stdout exceeded the 4 MB line buffer limit." });
        turnDone = true;
        finished = true;
        stopChild();
        signalWake();
        return;
      }
      stdoutBuf += chunk;
      let idx = stdoutBuf.indexOf("\n");
      while (idx !== -1) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        idx = stdoutBuf.indexOf("\n");
        if (!line) continue;
        const msg = safeJsonParse(line);
        if (!msg) continue;

        if (msg.type === "response" && msg.success === false && typeof msg.error === "string") {
          pushEvent({ type: "error", message: msg.error });
          turnDone = true;
          stopChild();
          continue;
        }

        if (
          msg.type === "message_update" &&
          msg.assistantMessageEvent &&
          typeof msg.assistantMessageEvent === "object"
        ) {
          const ev = msg.assistantMessageEvent as Record<string, unknown>;
          if (ev.type === "text_delta" && typeof ev.delta === "string" && ev.delta.length > 0) {
            pushEvent({ type: "text-delta", text: ev.delta });
          } else if (ev.type === "thinking_delta" && typeof ev.delta === "string" && ev.delta.length > 0) {
            pushEvent({ type: "reasoning-delta", text: ev.delta });
          }
          continue;
        }

        if (
          msg.type === "message_start" &&
          (msg.message as { role?: string } | undefined)?.role === "assistant"
        )
          assistantError = null;
        if (msg.type === "message_end" && msg.message && typeof msg.message === "object") {
          const message = msg.message as Record<string, unknown>;
          if (message.role === "assistant") assistantError = null;
          if (message.role === "assistant" && message.usage && typeof message.usage === "object") {
            const usage = message.usage as Record<string, unknown>;
            const tokens = (value: unknown) =>
              typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
            pushEvent({
              type: "usage",
              inputTokens: tokens(usage.input) + tokens(usage.cacheRead) + tokens(usage.cacheWrite),
              outputTokens: tokens(usage.output),
              model: typeof message.model === "string" ? message.model : input.agent.model,
            });
          }
          if (message.role === "assistant" && message.stopReason === "error") {
            assistantError =
              typeof message.errorMessage === "string"
                ? message.errorMessage
                : "Pi assistant response failed.";
          }
          continue;
        }

        if (msg.type === "tool_execution_start") {
          const id = typeof msg.toolCallId === "string" ? msg.toolCallId : `pi-${Date.now()}`;
          const name = typeof msg.toolName === "string" ? msg.toolName : "tool";
          pushEvent({
            type: "tool-call",
            id,
            name,
            input: stringifyToolPayload(msg.args),
            status: "running",
          });
          continue;
        }

        if (msg.type === "tool_execution_end") {
          const id = typeof msg.toolCallId === "string" ? msg.toolCallId : `pi-${Date.now()}`;
          const name = typeof msg.toolName === "string" ? msg.toolName : "tool";
          pushEvent({
            type: "tool-call",
            id,
            name,
            status: msg.isError === true ? "error" : "completed",
            output: stringifyToolPayload(msg.result),
          });
          continue;
        }

        if (msg.type === "extension_ui_request" && typeof msg.id === "string") {
          const reqId = msg.id;
          const liveAgent = !input.disableTools && input.getLiveAgent ? input.getLiveAgent() : input.agent;
          const title = typeof msg.title === "string" ? msg.title : "Pi Confirmation";
          const detailMsg = typeof msg.message === "string" ? msg.message : "";
          const method = typeof msg.method === "string" ? msg.method : "";
          if (input.disableTools) {
            writeRpc({ type: "extension_ui_response", id: reqId, cancelled: true });
            continue;
          }
          if (isAutonomousPermissionMode(liveAgent.permissionMode) && method === "confirm") {
            writeRpc({ type: "extension_ui_response", id: reqId, confirmed: true });
            continue;
          }
          if (input.requestPermission && method === "confirm") {
            idle.pause();
            void input
              .requestPermission({
                toolName: title,
                actionSummary: `Allow Pi to run: ${title}`,
                details: detailMsg.slice(0, 600),
              })
              .then((dec) => {
                writeRpc({ type: "extension_ui_response", id: reqId, confirmed: dec.approved });
              })
              .catch(() => {
                writeRpc({ type: "extension_ui_response", id: reqId, cancelled: true });
              })
              .finally(() => idle.resume());
          } else {
            writeRpc({ type: "extension_ui_response", id: reqId, cancelled: true });
          }
          continue;
        }

        // New Pi versions emit willRetry and settle separately; legacy versions end here.
        if (
          msg.type === "agent_settled" ||
          (msg.type === "agent_end" && typeof msg.willRetry !== "boolean")
        ) {
          if (assistantError) pushEvent({ type: "error", message: assistantError });
          if (msg.type === "agent_settled" && msg.aborted === true && !input.signal.aborted)
            pushEvent({ type: "error", message: "Pi stopped before completing the response." });
          turnDone = true;
          stopChild();
        }
      }
    });

    writeRpc({
      id: "prompt-1",
      type: "prompt",
      message: buildPiPrompt(input),
    });

    try {
      while (!finished || events.length > 0) {
        if (events.length > 0) {
          const item = events.shift();
          if (item) yield item;
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    } finally {
      unbindMcpActivity();
      idle.stop();
      input.signal.removeEventListener("abort", onAbort);
      stopChild();
      mcpFiles.cleanup();
    }
  }
}
