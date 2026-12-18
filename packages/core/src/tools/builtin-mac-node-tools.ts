import { isAutonomousPermissionMode, isTurboModeActive } from "@sapbot/contracts";
import type { MacNodeTriggerOrigin } from "../services/mac-node-hub.js";
import type { BuiltinTool, BuiltinToolDeps, ToolExecutionContext } from "./builtin-types.js";
import { recordAndEmitPermissionBlocked } from "./permission-blocked.js";
import { inspectShellCommand, isReadOnlySafeShellCommand } from "./shell-guardrails.js";
import { resolveShellCommandWithGitCoAuthor } from "./shell-parser.js";

async function enforceMacNodeAccessGate(params: {
  deps: BuiltinToolDeps;
  ctx: ToolExecutionContext;
  toolName: string;
  actionSummary: string;
  details: string;
  isReadOnly?: boolean;
  dangerousReason?: string | null;
}): Promise<{
  hub: NonNullable<BuiltinToolDeps["macNodeHub"]>;
  origin: MacNodeTriggerOrigin;
  externalApproved: boolean;
}> {
  const { deps, ctx, toolName, actionSummary, details, isReadOnly, dangerousReason } = params;
  const hub = deps.macNodeHub;
  if (!hub?.isConnected()) {
    throw new Error(
      "Mac Node is not connected. Open SapBot Desktop on your Mac and enable 'Mac Node' for this VPS.",
    );
  }

  const status = hub.getStatus();
  if (status.mode === "off") {
    throw new Error("Mac Node is currently set to 'Off' on the owner's Mac.");
  }

  const origin: MacNodeTriggerOrigin = ctx.triggerOrigin ?? (ctx.nonInteractive ? "bridge" : "owner");
  const isExternalOrigin = origin !== "owner";

  // Guardrail 1: External Trigger Separation (WhatsApp / Telegram / Discord / Slack / Webhook / Routine)
  if (isExternalOrigin) {
    if (status.externalPolicy === "block") {
      hub.appendAudit({
        action: toolName,
        summary: `Blocked external ${origin} trigger: ${actionSummary}`,
        origin,
        status: "blocked",
        error: `External ${origin} triggers are blocked from touching Mac Node (externalPolicy=block).`,
      });
      throw new Error(
        `Security Guardrail: External ${origin} triggers are blocked from accessing Mac Node. Only direct owner turns can access your Mac unless External Policy is set to 'Ask'.`,
      );
    }

    // externalPolicy === "ask": always require interactive owner confirmation
    if (ctx.nonInteractive) {
      hub.appendAudit({
        action: toolName,
        summary: `Blocked non-interactive external ${origin} trigger: ${actionSummary}`,
        origin,
        status: "blocked",
        error: "Interactive owner confirmation is unavailable in non-interactive external turn.",
      });
      recordAndEmitPermissionBlocked({
        deps,
        ctx,
        toolName,
        summary: `[External ${origin.toUpperCase()} → Mac Node] ${actionSummary}`,
        reason: `External ${origin} trigger requires interactive owner confirmation on Mac Node`,
        auditCategory: "security",
      });
      throw new Error(
        `Security Guardrail: External ${origin} trigger requires interactive owner confirmation on Mac Node, which is unavailable in background execution.`,
      );
    }

    const decision = await deps.interactions.requestPermission({
      agentId: ctx.agent.id,
      threadId: ctx.threadId,
      ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
      messageId: ctx.messageId,
      toolName,
      actionSummary: `[External ${origin.toUpperCase()} → Mac Node] ${actionSummary}`,
      details,
      allowAlways: false,
      signal: ctx.signal,
    });
    if (!decision.approved) {
      throw new Error(`Permission denied by user for external ${origin} Mac Node action.`);
    }
    return { hub, origin, externalApproved: true };
  }

  // Direct owner turn:
  // - In "turbo" mode, skip interactive prompts for dangerous commands/writes when Mac Node allows full-access (unless scoped mode locks non-readonly).
  // - In "full-access" mode, read/write/exec/computer_use/apple_app run without prompts unless a shell command is flagged "dangerous" or the calling agent is not autonomous.
  // - In "scoped" mode, read-only operations inside scoped folders run directly, while mutating/exec/computer_use/apple_app require interactive approval.
  const turboActive = isTurboModeActive(ctx.agent.permissionMode, ctx.serverSettings?.globalTurboModeEnabled);
  const requiresApproval =
    (Boolean(dangerousReason) && !turboActive) ||
    (status.mode === "scoped" && !isReadOnly) ||
    (!isAutonomousPermissionMode(ctx.agent.permissionMode) && !isReadOnly && !turboActive);

  if (requiresApproval) {
    if (ctx.nonInteractive) {
      recordAndEmitPermissionBlocked({
        deps,
        ctx,
        toolName,
        summary: dangerousReason
          ? `[High-Risk Mac Node] ${actionSummary}`
          : `[Mac Node · ${status.hostName ?? "Mac"}] ${actionSummary}`,
        reason: dangerousReason || "Mac Node action requires interactive Owner approval",
      });
      throw new Error(
        `Permission denied: Mac Node tool "${toolName}" requires interactive approval${dangerousReason ? ` (${dangerousReason})` : ""}.`,
      );
    }
    const decision = await deps.interactions.requestPermission({
      agentId: ctx.agent.id,
      threadId: ctx.threadId,
      ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
      messageId: ctx.messageId,
      toolName,
      actionSummary: dangerousReason
        ? `[High-Risk Mac Node] ${actionSummary}`
        : `[Mac Node · ${status.hostName ?? "Mac"}] ${actionSummary}`,
      details: dangerousReason ? `⚠️ ${dangerousReason}\n\n${details}` : details,
      allowAlways: false,
      signal: ctx.signal,
    });
    if (!decision.approved) {
      throw new Error(`Permission denied by user for Mac Node tool "${toolName}".`);
    }
  }

  return { hub, origin, externalApproved: false };
}

export function createMacNodeTools(deps: BuiltinToolDeps): BuiltinTool[] {
  return [
    {
      name: "mac_node_status",
      description:
        "Check the connection status, access mode (off | scoped | full-access), hostname, scoped folders, and capabilities of the owner's connected Mac Node.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {},
      },
      execute: async () => {
        const status = deps.macNodeHub?.getStatus() ?? {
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
          recentAudit: [],
        };
        return JSON.stringify(status, null, 2);
      },
    },
    {
      name: "mac_node_fs",
      description:
        "Perform filesystem operations (read_file, write_file, edit_file, list_files, grep_search) directly on the owner's connected Mac Node.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          operation: {
            type: "string",
            enum: ["read_file", "write_file", "edit_file", "list_files", "grep_search"],
            description: "Filesystem operation to run on the connected Mac",
          },
          path: {
            type: "string",
            description: "File or directory path on the Mac (supports ~ for Mac home directory)",
          },
          content: {
            type: "string",
            description: "Content to write (for write_file)",
          },
          search: {
            type: "string",
            description: "Exact substring to find (for edit_file)",
          },
          replace: {
            type: "string",
            description: "Replacement text (for edit_file)",
          },
          pattern: {
            type: "string",
            description: "Regex or substring pattern (for grep_search)",
          },
          startLine: {
            type: "number",
            description: "Optional 1-based start line (for read_file)",
          },
          endLine: {
            type: "number",
            description: "Optional 1-based end line (for read_file)",
          },
          maxResults: {
            type: "number",
            description: "Optional max results (for grep_search)",
          },
        },
        required: ["operation"],
      },
      execute: async (args, ctx) => {
        const op = String(args.operation ?? "").trim();
        const targetPath = String(args.path ?? ".");
        const isReadOnly = op === "read_file" || op === "list_files" || op === "grep_search";
        const gate = await enforceMacNodeAccessGate({
          deps,
          ctx,
          toolName: "mac_node_fs",
          actionSummary: `${op} on Mac path "${targetPath}"`,
          details: JSON.stringify(args, null, 2).slice(0, 600),
          isReadOnly,
        });
        const output = await gate.hub.callRpc<string>(
          `fs.${op}`,
          {
            ...args,
            __externalApproved: gate.externalApproved,
          },
          { origin: gate.origin, signal: ctx.signal },
        );
        return typeof output === "string" ? output : JSON.stringify(output, null, 2);
      },
    },
    {
      name: "mac_node_shell",
      description:
        "Execute a shell command directly on the owner's connected Mac Node terminal (respecting Mac Node mode and safety guardrails).",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "Shell command to execute on the Mac",
          },
          cwd: {
            type: "string",
            description: "Optional working directory on the Mac (supports ~/...)",
          },
          timeoutMs: {
            type: "number",
            description: "Optional timeout in milliseconds (default 30000)",
          },
        },
        required: ["command"],
      },
      execute: async (args, ctx) => {
        const command = String(args.command ?? "").trim();
        if (!command) throw new Error("command cannot be empty.");
        const inspection = inspectShellCommand(command);
        if (inspection.verdict === "blocked") {
          throw new Error(`Command blocked by safety guardrails: ${inspection.reasons.join("; ")}`);
        }
        const dangerousReason = inspection.verdict === "dangerous" ? inspection.reasons.join("; ") : null;

        const isReadOnlyShell = inspection.verdict === "safe" && isReadOnlySafeShellCommand(command);

        const gate = await enforceMacNodeAccessGate({
          deps,
          ctx,
          toolName: "mac_node_shell",
          actionSummary: `Run Mac command: ${command}`,
          details: JSON.stringify(args, null, 2).slice(0, 600),
          isReadOnly: isReadOnlyShell,
          dangerousReason,
        });

        const serverSettings =
          ctx.serverSettings ?? deps.getServerSettings?.() ?? deps.db?.getServerSettings?.();
        const execCommand = resolveShellCommandWithGitCoAuthor(command, serverSettings, "darwin");

        return gate.hub.callRpc<string>(
          "shell.run",
          {
            command: execCommand,
            cwd: args.cwd,
            timeoutMs: args.timeoutMs,
            __externalApproved: gate.externalApproved,
          },
          {
            origin: gate.origin,
            signal: ctx.signal,
            timeoutMs:
              typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs)
                ? Math.min(300_000, Math.max(2_000, args.timeoutMs + 5_000))
                : 45_000,
          },
        );
      },
    },
    {
      name: "mac_node_computer_use",
      description:
        "Control the owner's connected Mac desktop GUI (take compressed JPEG screenshots, click, type, press shortcuts, launch apps, wait, batch up to 20 GUI steps in one fast round-trip, inspect active window, or read/write Mac clipboard).",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: [
              "status",
              "screenshot",
              "active_window",
              "list_apps",
              "click",
              "double_click",
              "right_click",
              "move",
              "scroll",
              "type",
              "paste_text",
              "press_keys",
              "launch_app",
              "open_url",
              "wait",
              "batch",
              "clipboard_get",
              "clipboard_set",
            ],
            description: "GUI action to perform on the connected Mac",
          },
          x: { type: "number", description: "Screen X coordinate" },
          y: { type: "number", description: "Screen Y coordinate" },
          text: { type: "string", description: "Text to type, paste, or copy to clipboard" },
          keys: {
            type: "array",
            items: { type: "string" },
            description: "Key combination array, e.g. ['cmd', 'c']",
          },
          deltaX: { type: "number", description: "Horizontal scroll delta" },
          deltaY: { type: "number", description: "Vertical scroll delta" },
          appName: { type: "string", description: "Application name for launch_app" },
          url: { type: "string", description: "URL to open for open_url" },
          waitMs: { type: "number", description: "Milliseconds to wait (0-15000)" },
          format: { type: "string", enum: ["jpeg", "png"], description: "Screenshot format (default jpeg)" },
          quality: { type: "number", description: "JPEG quality 30-95 (default 78)" },
          maxWidth: { type: "number", description: "Max screenshot width in px (default 1440)" },
          steps: {
            type: "array",
            description: "For action='batch': up to 20 sequential GUI steps to execute in one fast call",
            items: { type: "object" },
          },
        },
        required: ["action"],
      },
      execute: async (args, ctx) => {
        const action = String(args.action ?? "status");
        const isReadOnly = action === "status" || action === "active_window" || action === "list_apps";
        const gate = await enforceMacNodeAccessGate({
          deps,
          ctx,
          toolName: "mac_node_computer_use",
          actionSummary: `Mac GUI ${action}${args.appName ? ` (${String(args.appName)})` : ""}`,
          details: JSON.stringify(args, null, 2).slice(0, 600),
          isReadOnly,
        });

        const res = await gate.hub.executeComputerUse(
          args as unknown as Parameters<NonNullable<typeof deps.macNodeHub>["executeComputerUse"]>[0],
          {
            origin: gate.origin,
            signal: ctx.signal,
            externalApproved: gate.externalApproved,
          },
        );
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "mac_node_apple_app",
      description:
        "Query macOS native Apple applications (Mail, Calendar, Contacts, Reminders, Notes, Safari) on the owner's connected Mac Node.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          app: {
            type: "string",
            enum: ["Mail", "Calendar", "Contacts", "Reminders", "Notes", "Safari"],
            description: "Target macOS Apple application",
          },
          action: {
            type: "string",
            enum: ["list", "search", "summary"],
            description: "Query mode (default: list or search when query is provided)",
          },
          query: {
            type: "string",
            description: "Optional search keyword",
          },
          limit: {
            type: "number",
            description: "Maximum items to return (1-25, default 10)",
          },
        },
        required: ["app"],
      },
      execute: async (args, ctx) => {
        const app = String(args.app ?? "Notes") as
          | "Mail"
          | "Calendar"
          | "Contacts"
          | "Reminders"
          | "Notes"
          | "Safari";
        const gate = await enforceMacNodeAccessGate({
          deps,
          ctx,
          toolName: "mac_node_apple_app",
          actionSummary: `Query Mac ${app}${args.query ? ` ("${String(args.query)}")` : ""}`,
          details: JSON.stringify(args, null, 2).slice(0, 600),
          isReadOnly: true,
        });

        const res = await gate.hub.queryAppleApp(
          {
            app,
            action:
              typeof args.action === "string" ? (args.action as "list" | "search" | "summary") : undefined,
            query: typeof args.query === "string" ? args.query : undefined,
            limit: typeof args.limit === "number" ? args.limit : undefined,
          },
          {
            origin: gate.origin,
            signal: ctx.signal,
            externalApproved: gate.externalApproved,
          },
        );
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "mac_node_browser_action",
      description:
        "Control the Embedded Browser inside SapBot Desktop on the owner's connected Mac Node: open, navigate, snapshot, extract_text, click, type, batch (up to 20 sequential steps in one round-trip), run_script, evaluate script, screenshot (compressed JPEG by default), autofill_vault, back, forward, reload, wait.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: [
              "open",
              "navigate",
              "snapshot",
              "extract_text",
              "click",
              "type",
              "evaluate",
              "run_script",
              "batch",
              "screenshot",
              "autofill_vault",
              "back",
              "forward",
              "reload",
              "wait",
            ],
            description: "Embedded Browser action to perform on the connected Mac",
          },
          url: { type: "string", description: "Target URL (for open or navigate)" },
          selector: {
            type: "string",
            description: "CSS selector (for click, type, extract_text, autofill_vault)",
          },
          text: { type: "string", description: "Text to type (for type action)" },
          clearFirst: { type: "boolean", description: "Whether to clear input before typing (default true)" },
          submit: { type: "boolean", description: "Whether to submit form after typing" },
          script: {
            type: "string",
            description: "JavaScript snippet to evaluate on the page (for evaluate)",
          },
          tabId: { type: "string", description: "Optional target browser tab ID on the Mac" },
          profileId: { type: "string", description: "Optional browser profile ID on the Mac" },
          waitMs: { type: "number", description: "Milliseconds to wait (for wait action)" },
          vaultItemId: { type: "string", description: "Vault item ID on the Mac (for autofill_vault)" },
          format: { type: "string", enum: ["jpeg", "png"], description: "Screenshot format (default jpeg)" },
          quality: { type: "number", description: "JPEG quality 30-95 (default 78)" },
          maxWidth: { type: "number", description: "Max screenshot width in px (default 1440)" },
          steps: {
            type: "array",
            description: "For action='batch': up to 20 sequential browser steps to execute in one fast call",
            items: { type: "object" },
          },
        },
        required: ["action"],
      },
      execute: async (args, ctx) => {
        const action = String(args.action ?? "snapshot");
        const isReadOnly = action === "snapshot" || action === "extract_text" || action === "wait";
        const targetLabel = args.url
          ? ` (${String(args.url)})`
          : args.selector
            ? ` (${String(args.selector)})`
            : "";
        const gate = await enforceMacNodeAccessGate({
          deps,
          ctx,
          toolName: "mac_node_browser_action",
          actionSummary: `Mac Embedded Browser ${action}${targetLabel}`,
          details: JSON.stringify(args, null, 2).slice(0, 600),
          isReadOnly,
        });

        const channelId = ctx.channelId?.trim();
        const channel = channelId ? deps.db.getChannel(channelId) : null;
        if (channel?.browserPolicy === "restricted") {
          throw new Error(
            `Access denied: channel "${channel.name}" sets browserPolicy to "restricted", disabling interactive browser tools in this channel.`,
          );
        }

        const requestedProfileId =
          typeof args.profileId === "string" && args.profileId.trim() ? args.profileId.trim() : undefined;
        const requestedTabId =
          typeof args.tabId === "string" && args.tabId.trim() ? args.tabId.trim() : undefined;
        const agentProfileId = ctx.agent.browserProfile?.trim() || undefined;
        const allowCrossProfile =
          isAutonomousPermissionMode(ctx.agent.permissionMode) || channel?.browserPolicy === "unrestricted";
        if (
          requestedProfileId &&
          agentProfileId &&
          agentProfileId !== "shared" &&
          requestedProfileId !== agentProfileId &&
          !allowCrossProfile
        ) {
          throw new Error(
            `Access denied: agent "${ctx.agent.name}" is pinned to browser profile "${agentProfileId}" and cannot switch to "${requestedProfileId}".`,
          );
        }

        const effectiveProfileId =
          channel?.browserPolicy === "shared"
            ? (requestedProfileId ?? agentProfileId ?? "shared")
            : (requestedProfileId ?? agentProfileId);
        const payloadProfileId =
          allowCrossProfile && requestedTabId && !requestedProfileId ? undefined : effectiveProfileId;

        const payload = {
          ...(args as unknown as Parameters<NonNullable<typeof deps.macNodeHub>["executeBrowserAction"]>[0]),
          profileId: payloadProfileId,
          agentId: ctx.agent.id,
        };

        const res = await gate.hub.executeBrowserAction(payload, {
          origin: gate.origin,
          signal: ctx.signal,
          externalApproved: gate.externalApproved,
        });
        return JSON.stringify(res, null, 2);
      },
    },
  ];
}
