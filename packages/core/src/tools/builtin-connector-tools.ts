import {
  type CapabilityConsentSummary,
  type CreateMcpServerInput,
  type McpServer,
  redactMcpServerSecrets,
} from "@sapbot/contracts";
import {
  summarizeMcpServerLifecycle,
  validateProposedMcpConfig,
  validateProposedMcpNetworkTarget,
} from "../mcp/mcp-manager.js";
import { ExternalOAuthConnectorManager } from "../services/external-oauth-connector.js";
import { GoogleWorkspaceConnectorService } from "../services/google-workspace-connector.js";
import { LinkedInConnectorService } from "../services/linkedin-connector.js";
import type { BuiltinTool, BuiltinToolDeps, ToolExecutionContext } from "./builtin-types";
import {
  executeConnectorToolWithInlineOAuth,
  findUnresolvedMcpSecrets,
  isInteractiveOwnerSession,
  isMcpAuthRequiredError,
  promptInlineMcpAuthForServer,
  promptInlineMcpSecretsBeforeCreate,
} from "./connector-auth-prompts.js";
import { recordAndEmitPermissionBlocked } from "./permission-blocked.js";
import { registerRuntimeSecretValues } from "./secret-redaction.js";

function resolveServices(deps: BuiltinToolDeps): {
  google: GoogleWorkspaceConnectorService;
  linkedin: LinkedInConnectorService;
} {
  if (deps.googleWorkspace && deps.linkedIn) {
    return { google: deps.googleWorkspace, linkedin: deps.linkedIn };
  }
  const oauth = new ExternalOAuthConnectorManager(deps.db);
  return {
    google: deps.googleWorkspace ?? new GoogleWorkspaceConnectorService(deps.db, oauth),
    linkedin: deps.linkedIn ?? new LinkedInConnectorService(deps.db, oauth),
  };
}

/**
 * Registers native Google Workspace and LinkedIn connector tools. Read tools are
 * automatically screened for prompt injection; outbound send/publish/delete tools
 * require an Owner confirmation card in standard/Full Access modes and auto-execute
 * in Turbo Mode.
 */
export function createConnectorTools(deps: BuiltinToolDeps): BuiltinTool[] {
  const { google, linkedin } = resolveServices(deps);
  const runGoogle = <T>(ctx: ToolExecutionContext, run: () => Promise<T>): Promise<T> =>
    executeConnectorToolWithInlineOAuth({
      deps,
      ctx,
      serviceKind: "google_workspace",
      serviceName: "Google Workspace",
      getStatus: () => google.getStatus(),
      run,
    });
  const runLinkedIn = <T>(ctx: ToolExecutionContext, run: () => Promise<T>): Promise<T> =>
    executeConnectorToolWithInlineOAuth({
      deps,
      ctx,
      serviceKind: "linkedin",
      serviceName: "LinkedIn",
      getStatus: () => linkedin.getStatus(),
      run,
    });

  return [
    {
      name: "gmail_search",
      description:
        "Search messages in the connected Gmail account (e.g. 'is:unread', 'from:alice@acme.com', 'invoice').",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Gmail search query string." },
          maxResults: { type: "number", description: "Max messages to return (1-25, default 10)." },
        },
        required: ["query"],
      },
      execute: async (args, ctx) => {
        const items = await runGoogle(ctx, () =>
          google.searchGmail(
            String(args.query ?? ""),
            typeof args.maxResults === "number" ? args.maxResults : 10,
          ),
        );
        return JSON.stringify(items, null, 2);
      },
    },
    {
      name: "gmail_read",
      description: "Read the headers and body text of a specific Gmail message by ID.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          messageId: { type: "string", description: "Gmail message ID returned by gmail_search." },
        },
        required: ["messageId"],
      },
      execute: async (args, ctx) => {
        const msg = await runGoogle(ctx, () => google.readGmailMessage(String(args.messageId ?? "")));
        return JSON.stringify(msg, null, 2);
      },
    },
    {
      name: "gmail_create_draft",
      description: "Create a Gmail draft without sending it.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          to: { type: "string", description: "Recipient email address(es)." },
          subject: { type: "string", description: "Email subject line." },
          body: { type: "string", description: "Plain text email body." },
          cc: { type: "string", description: "Optional CC addresses." },
          bcc: { type: "string", description: "Optional BCC addresses." },
          threadId: { type: "string", description: "Optional Gmail threadId to reply in-thread." },
        },
        required: ["to", "subject", "body"],
      },
      execute: async (args, ctx) => {
        const draft = await runGoogle(ctx, () =>
          google.createGmailDraft({
            to: String(args.to ?? ""),
            subject: String(args.subject ?? ""),
            body: String(args.body ?? ""),
            cc: typeof args.cc === "string" ? args.cc : undefined,
            bcc: typeof args.bcc === "string" ? args.bcc : undefined,
            threadId: typeof args.threadId === "string" ? args.threadId : undefined,
          }),
        );
        return JSON.stringify(draft, null, 2);
      },
    },
    {
      name: "gmail_send",
      description:
        "Send an email via connected Gmail (either direct or by draftId). Requires an Owner confirmation card before delivery in standard/Full Access modes (auto-executed in Turbo Mode).",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          to: {
            type: "string",
            description: "Recipient email address(es) (required unless draftId is set).",
          },
          subject: { type: "string", description: "Email subject line (required unless draftId is set)." },
          body: { type: "string", description: "Plain text email body (required unless draftId is set)." },
          cc: { type: "string", description: "Optional CC addresses." },
          bcc: { type: "string", description: "Optional BCC addresses." },
          threadId: { type: "string", description: "Optional Gmail threadId." },
          draftId: { type: "string", description: "Optional existing draftId to send directly." },
        },
        required: [],
      },
      execute: async (args, ctx) => {
        const draftId = typeof args.draftId === "string" ? args.draftId.trim() : "";
        const to = String(args.to ?? "").trim();
        const subject = String(args.subject ?? "").trim();
        const body = String(args.body ?? "");
        if (!draftId && (!to || !subject)) {
          throw new Error("Provide either draftId or recipient 'to' and 'subject' to send an email.");
        }
        const sent = await runGoogle(ctx, () =>
          google.sendGmail({
            to,
            subject,
            body,
            cc: typeof args.cc === "string" ? args.cc : undefined,
            bcc: typeof args.bcc === "string" ? args.bcc : undefined,
            threadId: typeof args.threadId === "string" ? args.threadId : undefined,
            draftId: draftId || undefined,
          }),
        );
        return JSON.stringify(sent, null, 2);
      },
    },
    {
      name: "gcal_list_events",
      description: "List upcoming or range-filtered events from connected Google Calendar.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          calendarId: { type: "string", description: "Calendar ID (default 'primary')." },
          timeMin: { type: "string", description: "ISO 8601 lower time bound (defaults to now)." },
          timeMax: { type: "string", description: "ISO 8601 upper time bound." },
          query: { type: "string", description: "Optional free-text filter." },
          maxResults: { type: "number", description: "Max events to return (1-50, default 15)." },
        },
      },
      execute: async (args, ctx) => {
        const events = await runGoogle(ctx, () =>
          google.listCalendarEvents({
            calendarId: typeof args.calendarId === "string" ? args.calendarId : undefined,
            timeMin: typeof args.timeMin === "string" ? args.timeMin : undefined,
            timeMax: typeof args.timeMax === "string" ? args.timeMax : undefined,
            query: typeof args.query === "string" ? args.query : undefined,
            maxResults: typeof args.maxResults === "number" ? args.maxResults : undefined,
          }),
        );
        return JSON.stringify(events, null, 2);
      },
    },
    {
      name: "gcal_create_event",
      description:
        "Create an event in connected Google Calendar (requires an Owner confirmation card when attendees are invited in standard/Full Access modes; auto-executed in Turbo Mode).",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          calendarId: { type: "string", description: "Calendar ID (default 'primary')." },
          summary: { type: "string", description: "Event title." },
          startIso: { type: "string", description: "Event start ISO 8601 datetime with offset." },
          endIso: { type: "string", description: "Event end ISO 8601 datetime with offset." },
          description: { type: "string", description: "Optional event notes." },
          location: { type: "string", description: "Optional event location or meeting link." },
          attendees: {
            type: "array",
            items: { type: "string" },
            description: "Optional attendee email addresses.",
          },
        },
        required: ["summary", "startIso", "endIso"],
      },
      execute: async (args, ctx) => {
        const attendees = Array.isArray(args.attendees)
          ? args.attendees.map((v) => String(v)).filter(Boolean)
          : undefined;
        const created = await runGoogle(ctx, () =>
          google.createCalendarEvent({
            calendarId: typeof args.calendarId === "string" ? args.calendarId : undefined,
            summary: String(args.summary ?? ""),
            startIso: String(args.startIso ?? ""),
            endIso: String(args.endIso ?? ""),
            description: typeof args.description === "string" ? args.description : undefined,
            location: typeof args.location === "string" ? args.location : undefined,
            attendees,
          }),
        );
        return JSON.stringify(created, null, 2);
      },
    },
    {
      name: "gdrive_search",
      description: "Search files, Google Docs, and Google Sheets in connected Google Drive.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keyword matching file name or text." },
          mimeType: { type: "string", description: "Optional Google Drive MIME filter." },
          maxResults: { type: "number", description: "Max files to return (1-30, default 15)." },
        },
      },
      execute: async (args, ctx) => {
        const files = await runGoogle(ctx, () =>
          google.searchDriveFiles({
            query: typeof args.query === "string" ? args.query : undefined,
            mimeType: typeof args.mimeType === "string" ? args.mimeType : undefined,
            maxResults: typeof args.maxResults === "number" ? args.maxResults : undefined,
          }),
        );
        return JSON.stringify(files, null, 2);
      },
    },
    {
      name: "gdrive_read",
      description: "Read or export the text/CSV contents of a Google Drive file, Doc, or Sheet by ID.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          fileId: { type: "string", description: "Google Drive file ID." },
          maxChars: { type: "number", description: "Max characters to read (default 16000)." },
        },
        required: ["fileId"],
      },
      execute: async (args, ctx) => {
        const file = await runGoogle(ctx, () =>
          google.readDriveFile(
            String(args.fileId ?? ""),
            typeof args.maxChars === "number" ? args.maxChars : 16_000,
          ),
        );
        return JSON.stringify(file, null, 2);
      },
    },
    {
      name: "gdrive_create_doc",
      description: "Create a new Google Doc with optional initial body text.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Document title." },
          content: { type: "string", description: "Optional initial plain text content." },
        },
        required: ["title"],
      },
      execute: async (args, ctx) => {
        const doc = await runGoogle(ctx, () =>
          google.createGoogleDoc({
            title: String(args.title ?? ""),
            content: typeof args.content === "string" ? args.content : undefined,
          }),
        );
        return JSON.stringify(doc, null, 2);
      },
    },
    {
      name: "gsheets_append_rows",
      description: "Append rows into a Google Sheets spreadsheet range.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          spreadsheetId: { type: "string", description: "Google Sheets spreadsheet ID." },
          range: { type: "string", description: "A1 range such as 'Sheet1!A1:D1'." },
          values: {
            type: "array",
            items: { type: "array", items: { type: "string" } },
            description: "2D array of rows to append.",
          },
        },
        required: ["spreadsheetId", "range", "values"],
      },
      execute: async (args, ctx) => {
        const rows = Array.isArray(args.values)
          ? args.values.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "")) : []))
          : [];
        const res = await runGoogle(ctx, () =>
          google.appendGoogleSheetValues({
            spreadsheetId: String(args.spreadsheetId ?? ""),
            range: String(args.range ?? ""),
            values: rows,
          }),
        );
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "linkedin_get_profile",
      description: "Fetch the authenticated LinkedIn member profile and URN.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {},
      },
      execute: async (_args, ctx) => {
        const profile = await runLinkedIn(ctx, () => linkedin.getProfile());
        return JSON.stringify(profile, null, 2);
      },
    },
    {
      name: "linkedin_create_post",
      description:
        "Publish a post to the connected LinkedIn profile. Requires an Owner confirmation card before publishing in standard/Full Access modes (auto-executed in Turbo Mode).",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Post commentary body text." },
          visibility: {
            type: "string",
            enum: ["PUBLIC", "CONNECTIONS"],
            description: "Audience visibility (default PUBLIC).",
          },
          articleUrl: { type: "string", description: "Optional article URL attachment." },
          articleTitle: { type: "string", description: "Optional article title." },
        },
        required: ["text"],
      },
      execute: async (args, ctx) => {
        const result = await runLinkedIn(ctx, () =>
          linkedin.createPost({
            text: String(args.text ?? ""),
            visibility: args.visibility === "CONNECTIONS" ? "CONNECTIONS" : "PUBLIC",
            articleUrl: typeof args.articleUrl === "string" ? args.articleUrl : undefined,
            articleTitle: typeof args.articleTitle === "string" ? args.articleTitle : undefined,
          }),
        );
        return JSON.stringify(result, null, 2);
      },
    },
    {
      name: "linkedin_delete_post",
      description:
        "Delete an existing LinkedIn post by URN. Requires a destructive Owner confirmation card in standard/Full Access modes (auto-executed in Turbo Mode).",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          postUrn: { type: "string", description: "LinkedIn post URN to delete." },
        },
        required: ["postUrn"],
      },
      execute: async (args, ctx) => {
        const result = await runLinkedIn(ctx, () => linkedin.deletePost(String(args.postUrn ?? "")));
        return JSON.stringify(result, null, 2);
      },
    },
    {
      name: "mcp_manage_connections",
      description:
        "Inspect connected MCP servers, authenticate existing MCP servers inline in chat (OAuth or env/header secrets), or propose installing, enabling, disabling, or removing an MCP server. All mutating actions require explicit fail-closed Owner Capability Consent.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["status", "inspect", "propose_install", "enable", "disable", "remove", "authenticate"],
            description: "Lifecycle operation to perform.",
          },
          serverId: {
            type: "string",
            description: "Target MCP server ID for inspect/enable/disable/remove.",
          },
          name: {
            type: "string",
            description: "MCP server name (required for propose_install, or lookup fallback).",
          },
          transport: {
            type: "string",
            enum: ["stdio", "http", "sse"],
            description: "MCP transport protocol for propose_install (default 'stdio').",
          },
          command: {
            type: "string",
            description: "Executable command for stdio MCP server (e.g. 'npx' or 'uvx').",
          },
          args: {
            type: "array",
            items: { type: "string" },
            description: "Command arguments array for stdio MCP server.",
          },
          env: {
            type: "object",
            additionalProperties: { type: "string" },
            description: "Optional environment variable placeholders/keys requested by stdio server.",
          },
          url: {
            type: "string",
            description: "HTTPS/localhost endpoint URL for http/sse MCP server.",
          },
          headers: {
            type: "object",
            additionalProperties: { type: "string" },
            description: "Optional HTTP headers for http/sse MCP server.",
          },
        },
        required: ["action"],
      },
      execute: async (args, ctx) => {
        const action = String(args.action ?? "") as
          | "status"
          | "inspect"
          | "propose_install"
          | "enable"
          | "disable"
          | "remove"
          | "authenticate";

        const resolveTargetServer = (): McpServer | null => {
          const rawId = typeof args.serverId === "string" ? args.serverId.trim() : "";
          const rawName = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
          if (rawId) {
            const byId = deps.db.getMcpServer(rawId);
            if (byId) return byId;
          }
          if (rawName) {
            return deps.db.listMcpServers().find((srv) => srv.name.trim().toLowerCase() === rawName) ?? null;
          }
          return null;
        };

        const requireCapabilityConsent = async (params: {
          consent: CapabilityConsentSummary;
          actionSummary: string;
          details: string;
        }): Promise<void> => {
          if (ctx.nonInteractive || (ctx.triggerOrigin && ctx.triggerOrigin !== "owner")) {
            recordAndEmitPermissionBlocked({
              deps,
              ctx,
              toolName: "mcp_manage_connections",
              summary: params.actionSummary,
              reason: `Capability consent required for MCP "${params.consent.subjectName}"`,
              auditCategory: "security",
              auditAction: "MCP Capability Consent Blocked",
            });
            throw new Error(
              `Capability consent required (fail-closed): "${params.consent.action}" on MCP server "${params.consent.subjectName}" is blocked in non-interactive or external turns.`,
            );
          }
          const decision = await deps.interactions.requestPermission({
            agentId: ctx.agent.id,
            threadId: ctx.threadId,
            ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
            messageId: ctx.messageId,
            toolName: "mcp_manage_connections",
            actionSummary: params.actionSummary,
            details: params.details,
            allowAlways: false,
            riskTier: params.consent.action === "remove" ? "destructive" : "write",
            actionCategories: ["authority", "external"],
            externalWriteTarget: params.consent.target,
            capabilityConsent: params.consent,
            signal: ctx.signal,
          });
          deps.db.appendAuditLog({
            actor: "Owner",
            category: "permission",
            action: decision.approved ? "MCP Capability Consent Approved" : "MCP Capability Consent Denied",
            detail: `${params.consent.action} "${params.consent.subjectName}" (${params.consent.transport}: ${params.consent.target})`,
          });
          if (!decision.approved) {
            throw new Error(
              `Capability consent denied by Owner for MCP "${params.consent.subjectName}" (${params.consent.action}).`,
            );
          }
        };

        if (action === "status") {
          const servers = deps.db.listMcpServers().map((s) => redactMcpServerSecrets(s));
          return JSON.stringify(
            {
              count: servers.length,
              connectedCount: servers.filter((s) => s.enabled && s.status === "connected").length,
              totalToolCount: servers.reduce((acc, s) => acc + s.tools.length, 0),
              servers: servers.map(summarizeMcpServerLifecycle),
            },
            null,
            2,
          );
        }

        if (action === "inspect") {
          const target = resolveTargetServer();
          if (!target) {
            throw new Error("MCP server not found for inspect (provide valid serverId or name).");
          }
          let probed = deps.probeMcpServer ? await deps.probeMcpServer(target.id) : target;
          if (
            probed &&
            probed.transport === "http" &&
            probed.status === "error" &&
            isMcpAuthRequiredError(probed.lastError) &&
            isInteractiveOwnerSession(ctx)
          ) {
            probed = await promptInlineMcpAuthForServer({
              deps,
              ctx,
              server: probed,
              reason: `MCP "${probed.name}" returned authentication required (${probed.lastError ?? "401"}). Sign in or configure a token below.`,
            });
          }
          const safe = redactMcpServerSecrets(probed ?? target);
          return JSON.stringify(summarizeMcpServerLifecycle(safe), null, 2);
        }

        if (action === "authenticate") {
          const targetServer = resolveTargetServer();
          if (!targetServer) {
            throw new Error("MCP server not found for authenticate (provide valid serverId or name).");
          }
          if (!isInteractiveOwnerSession(ctx)) {
            throw new Error(
              `Authentication required (fail-closed): MCP server "${targetServer.name}" cannot be authenticated in non-interactive or external turns.`,
            );
          }
          const unresolvedKeys = findUnresolvedMcpSecrets(targetServer.env ?? {}, targetServer.headers ?? {});
          const fallbackKeys =
            unresolvedKeys.length > 0
              ? unresolvedKeys
              : targetServer.transport === "stdio"
                ? Object.keys(targetServer.env ?? {}).map((key) => ({
                    key,
                    label: key,
                    target: "env" as const,
                    secret: true,
                  }))
                : [];
          const authenticated = await promptInlineMcpAuthForServer({
            deps,
            ctx,
            server: targetServer,
            requiredKeys: fallbackKeys,
          });
          return JSON.stringify(summarizeMcpServerLifecycle(redactMcpServerSecrets(authenticated)), null, 2);
        }

        if (action === "propose_install") {
          const name = typeof args.name === "string" ? args.name.trim() : "";
          const transportRaw = typeof args.transport === "string" ? args.transport : "stdio";
          const transport: "stdio" | "http" | "sse" =
            transportRaw === "http" || transportRaw === "sse" ? transportRaw : "stdio";
          const command = typeof args.command === "string" ? args.command.trim() : undefined;
          const cmdArgs = Array.isArray(args.args)
            ? args.args.filter((item): item is string => typeof item === "string")
            : [];
          const envRecord: Record<string, string> = {};
          if (args.env && typeof args.env === "object" && !Array.isArray(args.env)) {
            for (const [k, v] of Object.entries(args.env)) {
              if (typeof v === "string") envRecord[k] = v;
            }
          }
          const headersRecord: Record<string, string> = {};
          if (args.headers && typeof args.headers === "object" && !Array.isArray(args.headers)) {
            for (const [k, v] of Object.entries(args.headers)) {
              if (typeof v === "string") headersRecord[k] = v;
            }
          }
          const url = typeof args.url === "string" ? args.url.trim() : undefined;

          const validated = validateProposedMcpConfig({
            name,
            transport,
            command,
            args: cmdArgs,
            env: envRecord,
            url,
          });
          if (transport === "http" || transport === "sse") {
            await validateProposedMcpNetworkTarget(validated.target);
          }

          await requireCapabilityConsent({
            consent: {
              subjectName: name,
              action: "propose_install",
              transport,
              target: validated.target,
              envKeysRequested: validated.envKeysRequested,
              toolCount: 0,
              riskSummary:
                transport === "stdio"
                  ? "Spawns a local MCP subprocess and grants agent tool access once probed."
                  : "Connects agents to a remote HTTP/SSE MCP endpoint.",
            },
            actionSummary: `Install & activate MCP server "${name}" (${transport}: ${validated.target})`,
            details: JSON.stringify(
              {
                name,
                transport,
                target: validated.target,
                envKeysRequested: validated.envKeysRequested,
              },
              null,
              2,
            ),
          });

          const { env: resolvedEnv, headers: resolvedHeaders } = await promptInlineMcpSecretsBeforeCreate({
            deps,
            ctx,
            serverName: name,
            serverUrl: transport === "stdio" ? undefined : validated.target,
            env: envRecord,
            headers: headersRecord,
          });

          const createInput: CreateMcpServerInput = {
            name,
            transport: transport === "stdio" ? "stdio" : "http",
            command: transport === "stdio" ? command : undefined,
            args: transport === "stdio" ? cmdArgs : [],
            env: transport === "stdio" ? resolvedEnv : {},
            url: transport === "stdio" ? undefined : validated.target,
            headers: transport === "stdio" ? {} : resolvedHeaders,
            enabled: true,
          };

          let created: McpServer;
          if (deps.createMcpServer) {
            created = await deps.createMcpServer(createInput);
          } else {
            const rawCreated = deps.db.createMcpServer(createInput);
            const probe = await deps.mcpManager.probeServer(rawCreated);
            created =
              deps.db.updateMcpServerProbe(rawCreated.id, probe.status, probe.tools, probe.error) ??
              rawCreated;
          }
          if (
            created.transport === "http" &&
            created.status === "error" &&
            isMcpAuthRequiredError(created.lastError) &&
            isInteractiveOwnerSession(ctx)
          ) {
            created = await promptInlineMcpAuthForServer({
              deps,
              ctx,
              server: created,
              reason: `MCP "${created.name}" requires OAuth sign-in or a Bearer token before activating its tools.`,
            });
          }
          return JSON.stringify(summarizeMcpServerLifecycle(redactMcpServerSecrets(created)), null, 2);
        }

        if (action === "enable" || action === "disable") {
          const targetServer = resolveTargetServer();
          if (!targetServer) {
            throw new Error(`MCP server not found for ${action}.`);
          }
          const summary = summarizeMcpServerLifecycle(redactMcpServerSecrets(targetServer));
          const enabling = action === "enable";
          await requireCapabilityConsent({
            consent: {
              subjectName: summary.name,
              action,
              transport: summary.transport,
              target: summary.target,
              envKeysRequested: Object.keys(targetServer.env ?? {}),
              toolCount: summary.toolCount,
              riskSummary: enabling
                ? `Enables ${summary.toolCount} MCP tools from "${summary.name}" for agents.`
                : `Disables "${summary.name}" and suspends its ${summary.toolCount} MCP tools.`,
            },
            actionSummary: `${enabling ? "Enable" : "Disable"} MCP server "${summary.name}" (${summary.toolCount} tools)`,
            details: JSON.stringify(summary, null, 2),
          });

          let updated: McpServer | null;
          if (deps.toggleMcpServer) {
            updated = await deps.toggleMcpServer(targetServer.id, enabling);
          } else {
            updated = deps.db.toggleMcpServer(targetServer.id, enabling);
            if (!enabling) deps.mcpManager.evictServer(targetServer.id);
          }
          if (
            enabling &&
            updated &&
            updated.transport === "http" &&
            updated.status === "error" &&
            isMcpAuthRequiredError(updated.lastError) &&
            isInteractiveOwnerSession(ctx)
          ) {
            updated = await promptInlineMcpAuthForServer({
              deps,
              ctx,
              server: updated,
              reason: `MCP "${updated.name}" requires OAuth sign-in or a Bearer token before it can connect.`,
            });
          }
          return JSON.stringify(
            summarizeMcpServerLifecycle(redactMcpServerSecrets(updated ?? targetServer)),
            null,
            2,
          );
        }

        if (action === "remove") {
          const targetServer = resolveTargetServer();
          if (!targetServer) {
            throw new Error("MCP server not found for remove.");
          }
          const summary = summarizeMcpServerLifecycle(redactMcpServerSecrets(targetServer));
          await requireCapabilityConsent({
            consent: {
              subjectName: summary.name,
              action: "remove",
              transport: summary.transport,
              target: summary.target,
              envKeysRequested: Object.keys(targetServer.env ?? {}),
              toolCount: summary.toolCount,
              riskSummary: `Permanently removes MCP server "${summary.name}" and its ${summary.toolCount} tools.`,
            },
            actionSummary: `Remove MCP server "${summary.name}" (${summary.toolCount} tools)`,
            details: JSON.stringify(summary, null, 2),
          });

          const deleted = deps.deleteMcpServer
            ? deps.deleteMcpServer(targetServer.id)
            : deps.db.deleteMcpServer(targetServer.id);
          return JSON.stringify({ removed: deleted, id: targetServer.id, name: summary.name }, null, 2);
        }

        throw new Error(`Unsupported mcp_manage_connections action: "${String(args.action)}"`);
      },
    },
    {
      name: "github_list_repos",
      description:
        "List repositories from the connected GitHub account (via configured GitHub PAT or authenticated gh CLI).",
      risk: "read",
      parameters: {
        type: "object",
        properties: {},
      },
      execute: async () => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const repos = await deps.connectors.listGitHubRepos();
        return JSON.stringify(repos, null, 2);
      },
    },
    {
      name: "github_list_issues",
      description: "List open issues and pull requests in a GitHub repository ('owner/repo').",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Repository in 'owner/repo' format." },
        },
        required: ["repo"],
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const issues = await deps.connectors.listGitHubIssues(String(args.repo ?? ""));
        return JSON.stringify(issues, null, 2);
      },
    },
    {
      name: "github_get_issue",
      description: "Read the full body, labels, and metadata of a specific GitHub issue by number.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Repository in 'owner/repo' format." },
          issueNumber: { type: "number", description: "Issue number (positive integer)." },
        },
        required: ["repo", "issueNumber"],
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const issue = await deps.connectors.getGitHubIssue(String(args.repo ?? ""), Number(args.issueNumber));
        return JSON.stringify(issue, null, 2);
      },
    },
    {
      name: "github_create_issue",
      description: "Create a new GitHub issue in a repository ('owner/repo').",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Repository in 'owner/repo' format." },
          title: { type: "string", description: "Issue title." },
          body: { type: "string", description: "Optional Markdown issue body." },
          labels: { type: "array", items: { type: "string" }, description: "Optional labels." },
        },
        required: ["repo", "title"],
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const labels = Array.isArray(args.labels) ? args.labels.map(String) : undefined;
        const created = await deps.connectors.createGitHubIssue(String(args.repo ?? ""), {
          title: String(args.title ?? ""),
          body: typeof args.body === "string" ? args.body : undefined,
          labels,
        });
        return JSON.stringify(created, null, 2);
      },
    },
    {
      name: "github_list_prs",
      description: "List open, closed, or all pull requests in a GitHub repository ('owner/repo').",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Repository in 'owner/repo' format." },
          state: {
            type: "string",
            enum: ["open", "closed", "all"],
            description: "Filter pull requests by state (default: open).",
          },
          limit: { type: "number", description: "Maximum number of PRs to return (1-50, default 20)." },
        },
        required: ["repo"],
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const state = args.state === "closed" || args.state === "all" ? args.state : ("open" as const);
        const prs = await deps.connectors.listGitHubPullRequests(String(args.repo ?? ""), {
          state,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        });
        return JSON.stringify(prs, null, 2);
      },
    },
    {
      name: "github_get_pr",
      description:
        "Inspect a specific GitHub pull request by number, including body, branches, additions/deletions, and changed files.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Repository in 'owner/repo' format." },
          prNumber: { type: "number", description: "Pull request number (positive integer)." },
        },
        required: ["repo", "prNumber"],
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const pr = await deps.connectors.getGitHubPullRequest(String(args.repo ?? ""), Number(args.prNumber));
        return JSON.stringify(pr, null, 2);
      },
    },
    {
      name: "github_create_comment",
      description: "Post a Markdown comment on a GitHub issue or pull request ('owner/repo').",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Repository in 'owner/repo' format." },
          issueNumber: { type: "number", description: "Issue or PR number (positive integer)." },
          body: { type: "string", description: "Markdown comment body." },
        },
        required: ["repo", "issueNumber", "body"],
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const created = await deps.connectors.createGitHubComment(
          String(args.repo ?? ""),
          Number(args.issueNumber),
          String(args.body ?? ""),
        );
        return JSON.stringify(created, null, 2);
      },
    },
    {
      name: "github_search_code",
      description:
        "Search source code across GitHub repositories (optionally scoped to a specific 'owner/repo').",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Code search keywords or symbol names." },
          repo: { type: "string", description: "Optional repository filter in 'owner/repo' format." },
          limit: { type: "number", description: "Maximum results (1-30, default 15)." },
        },
        required: ["query"],
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const result = await deps.connectors.searchGitHubCodeWithDiagnostics(String(args.query ?? ""), {
          repo: typeof args.repo === "string" ? args.repo : undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        });
        return JSON.stringify(result, null, 2);
      },
    },
    {
      name: "apple_app",
      description:
        "Query local macOS Apple Apps (Notes, Reminders, Calendar, Mail, Contacts, Safari) directly when running on macOS.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          app: {
            type: "string",
            enum: ["Notes", "Reminders", "Calendar", "Mail", "Contacts", "Safari"],
            description: "Target macOS Apple application.",
          },
          action: {
            type: "string",
            enum: ["list", "search", "summary"],
            description: "Read-only query action (default: list).",
          },
          query: { type: "string", description: "Optional search term." },
          limit: { type: "number", description: "Maximum number of items (default: 15)." },
        },
        required: ["app"],
      },
      execute: async (args) => {
        if (process.platform !== "darwin") {
          return JSON.stringify({
            ok: false,
            error:
              "Local apple_app is only available on macOS hosts. If a Hybrid Mac Node is paired to this VPS, use mac_node_apple_app instead.",
          });
        }
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const app = String(args.app ?? "Notes") as
          | "Mail"
          | "Calendar"
          | "Contacts"
          | "Reminders"
          | "Notes"
          | "Safari";
        const action =
          args.action === "search" || args.action === "summary" ? args.action : ("list" as const);
        const result = await deps.connectors.queryAppleApp({
          app,
          action,
          query: typeof args.query === "string" ? args.query : undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        });
        return JSON.stringify(result, null, 2);
      },
    },
    {
      name: "composio_list_actions",
      description:
        "Discover available Composio actions across 250+ connected apps (Notion, Trello, Shopify, Slack, etc.) by query or app name.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Optional natural-language use-case filter." },
          appName: { type: "string", description: "Optional Composio app slug (e.g. 'notion', 'github')." },
          limit: { type: "number", description: "Max actions to return (1-30, default 15)." },
        },
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const res = await deps.connectors.listComposioActions({
          query: typeof args.query === "string" ? args.query : undefined,
          appName: typeof args.appName === "string" ? args.appName : undefined,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        });
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "composio_execute_action",
      description: "Execute a specific Composio action by name with a structured JSON input object.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          actionName: {
            type: "string",
            description: "Exact Composio action name from composio_list_actions.",
          },
          input: { type: "object", description: "JSON input parameters for the action." },
          connectedAccountId: {
            type: "string",
            description: "Optional Composio connectedAccountId when multiple accounts are linked.",
          },
          entityId: {
            type: "string",
            description: "Optional Composio userId / entityId scope.",
          },
        },
        required: ["actionName"],
      },
      execute: async (args) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const inputObj =
          args.input && typeof args.input === "object" && !Array.isArray(args.input)
            ? (args.input as Record<string, unknown>)
            : {};
        const res = await deps.connectors.executeComposioAction(String(args.actionName ?? ""), inputObj, {
          connectedAccountId:
            typeof args.connectedAccountId === "string" ? args.connectedAccountId : undefined,
          entityId: typeof args.entityId === "string" ? args.entityId : undefined,
        });
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "external_vault_list",
      description:
        "List available credential metadata (id, source, title, username, domain — never passwords) across connected external password managers (1Password, Bitwarden, ProtonPass).",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Optional substring filter on title, domain, or username." },
        },
      },
      execute: async (args, ctx) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const all = await deps.connectors.listCombinedVaultLogins(ctx.agent.id);
        const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
        const filtered = q
          ? all.filter((item) =>
              `${item.title} ${item.domain ?? ""} ${item.username ?? ""} ${item.source}`
                .toLowerCase()
                .includes(q),
            )
          : all;
        return JSON.stringify(filtered.slice(0, 50), null, 2);
      },
    },
    {
      name: "external_vault_get",
      description:
        "Resolve a specific credential from a connected external password manager (1Password, Bitwarden, ProtonPass) by its id returned from external_vault_list.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "External vault entry ID (e.g. 'op:...', 'bw:...', 'pp:...')." },
        },
        required: ["id"],
      },
      execute: async (args, ctx) => {
        if (!deps.connectors) throw new Error("Connectors service is not available.");
        const id = String(args.id ?? "").trim();
        if (!id) throw new Error("id is required.");
        const resolved = await deps.connectors.resolveAnyVaultCredentialWithMeta(id, ctx.agent.id);
        if (!resolved) {
          throw new Error(`External vault credential not found or vault locked: "${id}"`);
        }
        if (resolved.password) {
          registerRuntimeSecretValues([resolved.password]);
        }
        return JSON.stringify(
          {
            id,
            itemType: resolved.itemType ?? "login",
            domain: resolved.domain ?? "",
            username: resolved.username,
            hasPassword: Boolean(resolved.password),
          },
          null,
          2,
        );
      },
    },
  ];
}
