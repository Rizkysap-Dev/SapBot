import { randomUUID } from "node:crypto";
import {
  type AskUiField,
  type AskUserQuestion,
  type BrowserActionInput,
  type ComputerUseActionInput,
  isAutonomousPermissionMode,
  type WebSearchFallbackPolicy,
  type WebSearchProvider,
} from "@sapbot/contracts";
import {
  applyRecordedSkillRepairPatch,
  runRecordedBrowserSkill,
} from "../services/recorded-skill-service.js";
import { executeWebSearch, runDeepResearch, WebSearchError } from "../services/web-search-service.js";
import type { BuiltinTool, BuiltinToolDeps, ToolExecutionContext } from "./builtin-types";
import { stripUnsafeInvisibleUnicode } from "./external-content-guard";
import { safePublicFetch } from "./network-security";
import { recordAndEmitPermissionBlocked } from "./permission-blocked.js";
import { registerRuntimeSecretValues } from "./secret-redaction.js";
import {
  isBlockedVaultEnvKey,
  isVaultItemAllowedForAgent,
  isWithinDir,
  resolveAuthorizedPath,
} from "./tool-security";

function resolveChannelBrowserPolicy(
  deps: BuiltinToolDeps,
  ctx: ToolExecutionContext,
  requestedProfileId: string | undefined,
): { effectiveProfileId: string | undefined; allowCrossProfile: boolean } {
  const agentProfileId = ctx.agent.browserProfile?.trim() || undefined;
  const channelId = ctx.channelId?.trim();
  const channel = channelId ? deps.db.getChannel(channelId) : null;

  if (channel?.browserPolicy === "restricted") {
    throw new Error(
      `Access denied: channel "${channel.name}" sets browserPolicy to "restricted", disabling interactive browser tools in this channel.`,
    );
  }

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

  if (channel?.browserPolicy === "shared") {
    return { effectiveProfileId: requestedProfileId ?? agentProfileId ?? "shared", allowCrossProfile };
  }

  return { effectiveProfileId: requestedProfileId ?? agentProfileId, allowCrossProfile };
}

function stripHtmlToText(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
  return stripUnsafeInvisibleUnicode(cleaned).sanitized;
}

async function readResponseTextCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    while (received < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - received;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      received += slice.byteLength;
      text += decoder.decode(slice, { stream: received < maxBytes });
      if (received >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

const browserProfileLocks = new Map<string, Promise<void>>();

/** Serializes concurrent browser operations targeting the same `profileId` while keeping separate profiles parallel. */
export async function withBrowserProfileLock<T>(
  profileId: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const key = profileId?.trim() || "default";
  const previous = browserProfileLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  browserProfileLocks.set(key, current);
  await previous.catch(() => {});
  try {
    return await fn();
  } finally {
    if (browserProfileLocks.get(key) === current) {
      browserProfileLocks.delete(key);
    }
    release();
  }
}

export function createInteractiveAndWebTools(deps: BuiltinToolDeps): BuiltinTool[] {
  return [
    {
      name: "ask_user",
      description:
        "Pause and ask the user structured single/multi-choice or freeform questions inside the chat timeline.",
      risk: "interactive",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short heading shown on the question card" },
          questions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                question: { type: "string" },
                header: { type: "string" },
                multiSelect: { type: "boolean" },
                allowOther: { type: "boolean" },
                options: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      label: { type: "string" },
                      description: { type: "string" },
                    },
                    required: ["label"],
                  },
                },
              },
              required: ["id", "question"],
            },
          },
        },
        required: ["questions"],
      },
      execute: async (args, ctx) => {
        if (ctx.nonInteractive) {
          recordAndEmitPermissionBlocked({
            deps,
            ctx,
            toolName: "ask_user",
            summary: args.title ? String(args.title) : "Ask Owner questions",
            reason: "Interactive prompt unavailable in non-interactive background run",
          });
          throw new Error("ask_user is unavailable in non-interactive background runs.");
        }
        const rawQuestions = Array.isArray(args.questions) ? args.questions : [];
        const questions: AskUserQuestion[] = rawQuestions.map((q, idx) => {
          const item = (q && typeof q === "object" ? q : {}) as Record<string, unknown>;
          return {
            id: String(item.id ?? `q_${idx + 1}`),
            question: String(item.question ?? "Please answer:"),
            header: item.header ? String(item.header) : undefined,
            multiSelect: Boolean(item.multiSelect),
            allowOther: item.allowOther !== false,
            options: Array.isArray(item.options)
              ? item.options.map((opt) => {
                  const o = (opt && typeof opt === "object" ? opt : {}) as Record<string, unknown>;
                  return {
                    label: String(o.label ?? ""),
                    description: o.description ? String(o.description) : undefined,
                  };
                })
              : [],
          };
        });
        const res = await deps.interactions.askUser({
          agentId: ctx.agent.id,
          threadId: ctx.threadId,
          ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
          messageId: ctx.messageId,
          title: args.title ? String(args.title) : "Questions",
          questions,
          signal: ctx.signal,
        });
        return JSON.stringify(res);
      },
    },
    {
      name: "ask_ui",
      description:
        "Present a structured form (text, numbers, checkboxes, dropdowns, dates) in chat and wait for user submission.",
      risk: "interactive",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          submitLabel: { type: "string" },
          fields: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                type: {
                  type: "string",
                  enum: [
                    "text",
                    "textarea",
                    "number",
                    "boolean",
                    "select",
                    "multiselect",
                    "date",
                    "password",
                  ],
                },
                placeholder: { type: "string" },
                required: { type: "boolean" },
                options: { type: "array", items: { type: "string" } },
              },
              required: ["id", "label"],
            },
          },
        },
        required: ["title", "fields"],
      },
      execute: async (args, ctx) => {
        if (ctx.nonInteractive) {
          recordAndEmitPermissionBlocked({
            deps,
            ctx,
            toolName: "ask_ui",
            summary: String(args.title ?? "Input Required"),
            reason: "Interactive form unavailable in non-interactive background run",
          });
          throw new Error("ask_ui is unavailable in non-interactive background runs.");
        }
        const rawFields = Array.isArray(args.fields) ? args.fields : [];
        const fields: AskUiField[] = rawFields.map((f, idx) => {
          const item = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
          return {
            id: String(item.id ?? `field_${idx + 1}`),
            label: String(item.label ?? `Field ${idx + 1}`),
            type: (item.type as AskUiField["type"] | undefined) ?? "text",
            placeholder: item.placeholder ? String(item.placeholder) : undefined,
            required: Boolean(item.required),
            defaultValue: item.defaultValue,
            options: Array.isArray(item.options) ? item.options.map(String) : [],
          };
        });
        const res = await deps.interactions.askUi({
          agentId: ctx.agent.id,
          threadId: ctx.threadId,
          ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
          messageId: ctx.messageId,
          title: String(args.title ?? "Input Required"),
          description: args.description ? String(args.description) : "",
          fields,
          submitLabel: args.submitLabel ? String(args.submitLabel) : "Submit",
          signal: ctx.signal,
        });
        return JSON.stringify(res);
      },
    },
    {
      name: "acknowledge_request",
      description: "Request explicit user confirmation before continuing with an important step.",
      risk: "interactive",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          summary: { type: "string" },
          confirmLabel: { type: "string" },
          cancelLabel: { type: "string" },
        },
        required: ["title", "summary"],
      },
      execute: async (args, ctx) => {
        if (ctx.nonInteractive) {
          recordAndEmitPermissionBlocked({
            deps,
            ctx,
            toolName: "acknowledge_request",
            summary: String(args.title ?? "Confirmation"),
            reason: "Interactive confirmation unavailable in non-interactive background run",
          });
          throw new Error("acknowledge_request is unavailable in non-interactive background runs.");
        }
        const res = await deps.interactions.acknowledgeRequest({
          agentId: ctx.agent.id,
          threadId: ctx.threadId,
          ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
          messageId: ctx.messageId,
          title: String(args.title ?? "Confirmation"),
          summary: String(args.summary ?? ""),
          confirmLabel: args.confirmLabel ? String(args.confirmLabel) : undefined,
          cancelLabel: args.cancelLabel ? String(args.cancelLabel) : undefined,
          signal: ctx.signal,
        });
        return JSON.stringify(res);
      },
    },
    {
      name: "html_render",
      description:
        "Render a rich interactive HTML/SVG/CSS visual artifact card inline inside the chat conversation.",
      risk: "interactive",
      parameters: {
        type: "object",
        properties: {
          html: { type: "string", description: "Self-contained HTML document or fragment" },
          title: { type: "string", description: "Caption title for the visual card" },
          height: { type: "number", description: "Preferred height in pixels (120-1600)" },
        },
        required: ["html"],
      },
      execute: async (args, ctx) => {
        const html = String(args.html ?? "");
        if (!html.trim()) throw new Error("html cannot be empty.");
        if (html.length > 256_000) throw new Error("html payload exceeds 256KB limit.");
        const title = String(args.title ?? "Interactive Visual");
        const rawHeight = Number(args.height);
        const height = Math.min(
          1600,
          Math.max(120, Number.isFinite(rawHeight) ? Math.floor(rawHeight) : 360),
        );
        ctx.emitBlock({
          id: randomUUID(),
          type: "html",
          title,
          html,
          height,
        });
        return `Rendered HTML visual "${title}" inline in chat.`;
      },
    },
    {
      name: "request_api_key",
      description:
        "Securely ask the user for an API key, login secret, payment card, or address token and store it encrypted in SapBot Vault.",
      risk: "interactive",
      parameters: {
        type: "object",
        properties: {
          keyName: { type: "string", description: "Human-readable name of the secret/API key" },
          description: { type: "string", description: "Why this key is needed" },
          envVar: {
            type: "string",
            description: "Optional env var name injected into run_command (e.g. STRIPE_KEY)",
          },
          secretType: {
            type: "string",
            enum: ["api-key", "login", "card", "address"],
            description: "Type of secret requested (default api-key)",
          },
        },
        required: ["keyName", "description"],
      },
      execute: async (args, ctx) => {
        if (ctx.nonInteractive) {
          recordAndEmitPermissionBlocked({
            deps,
            ctx,
            toolName: "request_api_key",
            summary: `Request secret "${String(args.keyName ?? "API Key").trim()}"`,
            reason: "Secret input prompt unavailable in non-interactive background run",
          });
          throw new Error("request_api_key is unavailable in non-interactive background runs.");
        }
        const keyName = String(args.keyName ?? "API Key").trim();
        const envVar = args.envVar ? String(args.envVar).trim().toUpperCase() : undefined;
        if (envVar && isBlockedVaultEnvKey(envVar)) {
          throw new Error(`Disallowed environment variable name: "${envVar}".`);
        }
        const secretType =
          args.secretType === "login" || args.secretType === "card" || args.secretType === "address"
            ? args.secretType
            : "api-key";
        const res = await deps.interactions.requestApiKey({
          agentId: ctx.agent.id,
          threadId: ctx.threadId,
          ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
          messageId: ctx.messageId,
          keyName,
          description: String(args.description ?? ""),
          envVar,
          secretType,
          signal: ctx.signal,
        });
        if (res.cancelled || !res.secretValue) {
          return JSON.stringify({ saved: false, cancelled: true });
        }
        registerRuntimeSecretValues([res.secretValue]);
        deps.db.createVaultItem({
          label: `${secretType}:${keyName}`,
          itemType: secretType,
          username: envVar ?? "",
          secret: res.secretValue,
          domain: secretType,
          allowedAgentIds: [ctx.agent.id],
          notes: envVar ? `ENV=${envVar}\nRequested by ${ctx.agent.name}` : `Requested by ${ctx.agent.name}`,
        });
        return JSON.stringify({
          saved: true,
          keyName,
          secretType,
          envVar: envVar ?? null,
          note: "Secret saved encrypted in SapBot Vault and automatically available to shell commands if envVar was provided.",
        });
      },
    },
    {
      name: "get_vault_totp",
      description:
        "Generate a live 6-digit RFC 6238 2FA TOTP code for a SapBot Vault item that has a TOTP seed configured (never reveals the raw seed).",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          vaultItemId: { type: "string", description: "Vault item ID" },
        },
        required: ["vaultItemId"],
      },
      execute: async (args, ctx) => {
        const id = String(args.vaultItemId ?? "").trim();
        if (!id) throw new Error("vaultItemId is required.");
        const item = deps.db.listVaultItems().find((v) => v.id === id);
        if (item && !isVaultItemAllowedForAgent(item, ctx.agent.id)) {
          throw new Error(
            `Access denied: Vault item "${id}" is not authorized for agent "${ctx.agent.name}".`,
          );
        }
        const totp = deps.db.generateVaultTotp(id);
        if (!totp) {
          throw new Error(`No 2FA TOTP secret configured for Vault item "${id}".`);
        }
        return JSON.stringify(totp);
      },
    },
    {
      name: "list_api_keys",
      description: "List key names stored in SapBot Password & API Vault (never reveals plaintext values).",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async (_args, ctx) => {
        const items = deps.db
          .listVaultItems()
          .filter((v) => isVaultItemAllowedForAgent(v, ctx.agent.id))
          .map((v) => ({
            id: v.id,
            label: v.label,
            username: v.username,
            domain: v.domain,
            notes: v.notes,
          }));
        return JSON.stringify(items, null, 2);
      },
    },
    {
      name: "save_api_key",
      description: "Store an API key or credential securely in SapBot encrypted Vault.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          keyName: { type: "string" },
          value: { type: "string" },
          envVar: { type: "string" },
          notes: { type: "string" },
        },
        required: ["keyName", "value"],
      },
      execute: async (args, ctx) => {
        const keyName = String(args.keyName ?? "").trim();
        if (!keyName) throw new Error("keyName cannot be empty.");
        const envVar = args.envVar ? String(args.envVar).trim().toUpperCase() : "";
        if (envVar && isBlockedVaultEnvKey(envVar)) {
          throw new Error(`Disallowed environment variable name: "${envVar}".`);
        }
        const secretValue = String(args.value ?? "");
        registerRuntimeSecretValues([secretValue]);
        const item = deps.db.createVaultItem({
          label: `api-key:${keyName}`,
          username: envVar,
          secret: secretValue,
          domain: "api-key",
          allowedAgentIds: [ctx.agent.id],
          notes: [envVar ? `ENV=${envVar}` : "", args.notes ? String(args.notes) : ""]
            .filter(Boolean)
            .join("\n"),
        });
        return `Saved API key "${item.label}" (${item.id}).`;
      },
    },
    {
      name: "vault_lookup",
      description: "Look up saved credential metadata (or fill credentials via browser tools).",
      risk: "read",
      parameters: {
        type: "object",
        properties: { domain: { type: "string" } },
      },
      execute: async (args, ctx) => {
        const domain = String(args.domain ?? "").toLowerCase();
        const matches = deps.db
          .listVaultItems()
          .filter(
            (v) =>
              isVaultItemAllowedForAgent(v, ctx.agent.id) &&
              (!domain || v.domain.toLowerCase().includes(domain) || v.label.toLowerCase().includes(domain)),
          )
          .map((v) => ({ id: v.id, label: v.label, username: v.username, domain: v.domain }));
        return JSON.stringify(matches, null, 2);
      },
    },
    {
      name: "web_search",
      description:
        "Search the live public web using the configured multi-provider search engine (Tavily, Brave, Exa, Perplexity, SearXNG, or DuckDuckGo fallback) and return matching titles, URLs, snippets, status, attempt telemetry, and optional synthesized answers. For multi-query parallel research with automatic page extraction, use deep_research (discoverable via tool_search).",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string" },
          maxResults: { type: "number" },
          provider: {
            type: "string",
            enum: ["auto", "tavily", "brave", "exa", "perplexity", "searxng", "duckduckgo"],
            description: "Optional provider override; defaults to Server Settings.",
          },
          fallbackPolicy: {
            type: "string",
            enum: ["strict", "allow_fallback"],
            description:
              "Optional cross-provider fallback policy override (`strict` never forwards a failed search to another provider host; defaults to Server Settings).",
          },
          searchDepth: {
            type: "string",
            enum: ["basic", "advanced"],
            description: "Optional search depth for providers that support it (e.g. Tavily).",
          },
        },
        required: ["query"],
      },
      execute: async (args, ctx) => {
        const query = String(args.query ?? "").trim();
        if (!query) throw new Error("query cannot be empty.");
        const rawMaxResults = Number(args.maxResults);
        const maxResults = Math.min(
          10,
          Math.max(1, Number.isFinite(rawMaxResults) ? Math.floor(rawMaxResults) : 6),
        );
        const providerOverride =
          typeof args.provider === "string" && args.provider.trim()
            ? (args.provider.trim() as WebSearchProvider)
            : undefined;
        const fallbackPolicy =
          args.fallbackPolicy === "strict" || args.fallbackPolicy === "allow_fallback"
            ? (args.fallbackPolicy as WebSearchFallbackPolicy)
            : undefined;
        const searchDepth = args.searchDepth === "advanced" ? "advanced" : "basic";
        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(25_000)]);
        try {
          const response = await executeWebSearch(
            {
              query,
              maxResults,
              providerOverride,
              fallbackPolicy,
              searchDepth,
              signal,
            },
            {
              db: deps.db,
              serverSettings: ctx.serverSettings,
              agentId: ctx.agent.id,
              ...(deps.webSearchFetchFn ? { fetchFn: deps.webSearchFetchFn } : {}),
              ...(deps.webSearchLocalFetchFn ? { localFetchFn: deps.webSearchLocalFetchFn } : {}),
              ...(deps.webSearchEnv ? { env: deps.webSearchEnv } : {}),
            },
          );
          return JSON.stringify(response, null, 2);
        } catch (err) {
          if (err instanceof WebSearchError) {
            throw new Error(
              JSON.stringify(
                {
                  status: "failed",
                  failureKind: err.kind,
                  provider: err.provider,
                  ...(err.httpStatus !== undefined ? { httpStatus: err.httpStatus } : {}),
                  fallbackBlocked: err.fallbackBlocked,
                  conclusionAllowed: false,
                  hint:
                    err.kind === "challenge"
                      ? "The search provider returned an anti-bot challenge. SapBot did not bypass the challenge. Do not conclude from this search."
                      : "Search failed without usable sources. Do not conclude from this search.",
                  error: err.message,
                  attempts: err.attempts,
                },
                null,
                2,
              ),
            );
          }
          throw err;
        }
      },
    },
    {
      name: "deep_research",
      description:
        "Run parallel multi-query web search across focused research angles, deduplicate top sources, and concurrently fetch/extract page contents into a structured cited research dossier.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "Main research question or product/technical topic.",
          },
          queries: {
            type: "array",
            items: { type: "string" },
            description:
              "Optional up to 5 unique focused sub-queries to execute in parallel (deduplicated before enforcing the 5-query limit; auto-generated from topic if omitted).",
          },
          maxSources: {
            type: "number",
            description: "Maximum deduplicated sources to fetch in parallel (1-8, default 5).",
          },
          maxCharsPerSource: {
            type: "number",
            description: "Maximum extracted text characters per fetched source (800-8000, default 4000).",
          },
          provider: {
            type: "string",
            enum: ["auto", "tavily", "brave", "exa", "perplexity", "searxng", "duckduckgo"],
            description: "Optional search provider override.",
          },
          fallbackPolicy: {
            type: "string",
            enum: ["strict", "allow_fallback"],
            description:
              "Optional cross-provider fallback policy override (`strict` never forwards failed queries to another provider host).",
          },
        },
        required: ["topic"],
      },
      execute: async (args, ctx) => {
        const topic = String(args.topic ?? "").trim();
        if (!topic) throw new Error("topic cannot be empty.");
        const queries = Array.isArray(args.queries)
          ? args.queries.map((q) => String(q ?? "").trim()).filter(Boolean)
          : undefined;
        const maxSources = typeof args.maxSources === "number" ? args.maxSources : undefined;
        const maxCharsPerSource =
          typeof args.maxCharsPerSource === "number" ? args.maxCharsPerSource : undefined;
        const providerOverride =
          typeof args.provider === "string" && args.provider.trim()
            ? (args.provider.trim() as WebSearchProvider)
            : undefined;
        const fallbackPolicy =
          args.fallbackPolicy === "strict" || args.fallbackPolicy === "allow_fallback"
            ? (args.fallbackPolicy as WebSearchFallbackPolicy)
            : undefined;
        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(45_000)]);
        const dossier = await runDeepResearch(
          {
            topic,
            queries,
            maxSources,
            maxCharsPerSource,
            providerOverride,
            fallbackPolicy,
            signal,
          },
          {
            db: deps.db,
            serverSettings: ctx.serverSettings,
            agentId: ctx.agent.id,
            ...(deps.webSearchFetchFn ? { fetchFn: deps.webSearchFetchFn } : {}),
            ...(deps.webSearchLocalFetchFn ? { localFetchFn: deps.webSearchLocalFetchFn } : {}),
            ...(deps.webSearchEnv ? { env: deps.webSearchEnv } : {}),
          },
        );
        return JSON.stringify(dossier, null, 2);
      },
    },
    {
      name: "fetch_url",
      description: "Fetch the content of a public HTTP/HTTPS web page and return extracted text.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string" },
          maxChars: { type: "number" },
        },
        required: ["url"],
      },
      execute: async (args, ctx) => {
        const rawUrl = String(args.url ?? "").trim();
        const rawMaxChars = Number(args.maxChars);
        const maxChars = Math.min(
          40_000,
          Math.max(500, Number.isFinite(rawMaxChars) ? Math.floor(rawMaxChars) : 12_000),
        );
        const maxBytes = Math.min(1_024 * 1024, Math.max(256 * 1024, maxChars * 4));
        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]);
        const { response: res, finalUrl } = await safePublicFetch(rawUrl, {
          allowHttp: true,
          headers: { "User-Agent": "SapBot/1.0" },
          signal,
        });
        const body = await readResponseTextCapped(res, maxBytes);
        const contentType = res.headers.get("content-type") ?? "";
        const text = contentType.includes("html") ? stripHtmlToText(body) : body;
        return `Status: ${res.status}\nURL: ${finalUrl.toString()}\n\n${text.slice(0, maxChars)}`;
      },
    },
    {
      name: "browser_open",
      description: "Open a URL inside SapBot's embedded live browser pane.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string" },
        },
        required: ["url"],
      },
      execute: async (args, ctx) => {
        const handler = deps.getBrowserHandler();
        if (!handler) throw new Error("Embedded browser handler is not active.");
        const { effectiveProfileId } = resolveChannelBrowserPolicy(deps, ctx, undefined);
        const res = await withBrowserProfileLock(effectiveProfileId, () =>
          handler(
            {
              action: "navigate",
              url: String(args.url ?? ""),
              profileId: effectiveProfileId,
            },
            ctx.agent.id,
          ),
        );
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "browser_action",
      description:
        "Control SapBot's embedded browser: open, navigate, snapshot, click, type, batch (execute up to 20 sequential click/type/wait/navigate/snapshot/screenshot steps in a single round-trip to avoid slow multi-turn loops), extract_text, run_script (QuickJS sandboxed multi-step script with click/type/snapshot/extractText/waitFor), evaluate script, screenshot (compressed JPEG by default; pass format:'png' if lossless is required), autofill_vault, back, forward, reload, wait.",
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
          },
          url: { type: "string" },
          selector: { type: "string" },
          text: { type: "string" },
          clearFirst: { type: "boolean" },
          submit: { type: "boolean" },
          script: { type: "string" },
          tabId: { type: "string" },
          profileId: { type: "string" },
          waitMs: { type: "number" },
          vaultItemId: { type: "string" },
          format: { type: "string", enum: ["jpeg", "png"] },
          quality: { type: "number" },
          maxWidth: { type: "number" },
          steps: {
            type: "array",
            description:
              "For action='batch': ordered list of up to 20 sub-actions ({ action, url?, selector?, text?, clearFirst?, submit?, waitMs?, script?, format?, quality? }). Prefer batch over separate single-step calls.",
            items: { type: "object" },
          },
        },
        required: ["action"],
      },
      execute: async (args, ctx) => {
        const handler = deps.getBrowserHandler();
        if (!handler) throw new Error("Embedded browser handler is not active.");
        const requestedProfileId =
          typeof args.profileId === "string" && args.profileId.trim() ? args.profileId.trim() : undefined;
        const requestedTabId =
          typeof args.tabId === "string" && args.tabId.trim() ? args.tabId.trim() : undefined;
        const { effectiveProfileId, allowCrossProfile } = resolveChannelBrowserPolicy(
          deps,
          ctx,
          requestedProfileId,
        );
        // Autonomous agents (Turbo / full-access) and unrestricted channels may address tabs
        // across profiles when passing tabId without an explicit profileId.
        const payloadProfileId =
          allowCrossProfile && requestedTabId && !requestedProfileId ? undefined : effectiveProfileId;
        const payload = {
          ...(args as unknown as BrowserActionInput),
          profileId: payloadProfileId,
        };
        const res = await withBrowserProfileLock(payloadProfileId, () =>
          handler(payload, ctx.agent.id, ctx.signal),
        );
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "run_recorded_browser_skill",
      description:
        "Deterministically replay a recorded browser SKILL.md (with 0 LLM tokens per click/type), supporting parameter substitution, per-step checkpoints (resumeFromStep), fallback selectors, and 1-step DOM Auto-Repair.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          skillPath: {
            type: "string",
            description: "Absolute path to the recorded browser SKILL.md file.",
          },
          variables: {
            type: "object",
            description: "Optional key/value runtime parameter overrides for {{placeholders}}.",
            additionalProperties: { type: "string" },
          },
          resumeFromStep: {
            type: "number",
            description: "Optional 0-based checkpoint step index to resume from after a partial failure.",
          },
          tabId: { type: "string" },
          profileId: { type: "string" },
          autoRepair: {
            type: "boolean",
            description:
              "Attempt fallback selectors and 1-step DOM Auto-Repair on drifted selectors (default true).",
          },
          autoApplyRepair: {
            type: "boolean",
            description: "Automatically patch SKILL.md when Auto-Repair recovers cleanly (default false).",
          },
        },
        required: ["skillPath"],
      },
      execute: async (args, ctx) => {
        const handler = deps.getBrowserHandler();
        if (!handler) throw new Error("Embedded browser handler is not active.");
        const skillPath = String(args.skillPath ?? "").trim();
        if (!skillPath) throw new Error("skillPath is required.");
        const authorizedSkillPath = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          skillPath,
          args.autoApplyRepair ? "write" : "read",
        );
        if (!isWithinDir(authorizedSkillPath, ctx.agent.workspacePath)) {
          throw new Error("Recorded browser skills can only be used from this agent's workspace.");
        }
        const requestedProfileId =
          typeof args.profileId === "string" && args.profileId.trim() ? args.profileId.trim() : undefined;
        const { effectiveProfileId } = resolveChannelBrowserPolicy(deps, ctx, requestedProfileId);
        const variables: Record<string, string> = {};
        if (args.variables && typeof args.variables === "object" && !Array.isArray(args.variables)) {
          for (const [k, v] of Object.entries(args.variables as Record<string, unknown>)) {
            variables[k] = String(v ?? "");
          }
        }
        const res = await withBrowserProfileLock(effectiveProfileId, () =>
          runRecordedBrowserSkill({
            input: {
              skillPath: authorizedSkillPath,
              agentId: ctx.agent.id,
              ...(typeof args.tabId === "string" && args.tabId.trim() ? { tabId: args.tabId.trim() } : {}),
              ...(effectiveProfileId ? { profileId: effectiveProfileId } : {}),
              variables,
              resumeFromStep:
                typeof args.resumeFromStep === "number" && Number.isFinite(args.resumeFromStep)
                  ? Math.max(0, Math.floor(args.resumeFromStep))
                  : 0,
              autoRepair: args.autoRepair !== false,
              autoApplyRepair: Boolean(args.autoApplyRepair),
            },
            workspaceManager: deps.workspaceManager,
            agentWorkspaceById: (agentId) => deps.db.getAgent(agentId)?.workspacePath ?? null,
            allAgentWorkspaces: [ctx.agent.workspacePath],
            executeBrowserAction: (actionInput, agentId) => handler(actionInput, agentId ?? ctx.agent.id),
          }),
        );
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "patch_recorded_browser_skill",
      description:
        "Apply Auto-Repair selector patches returned by run_recorded_browser_skill directly to the SKILL.md file (with an atomic Skill Studio rollback snapshot).",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          skillPath: { type: "string" },
          patches: {
            type: "array",
            items: {
              type: "object",
              properties: {
                stepIndex: { type: "number" },
                oldSelector: { type: "string" },
                newSelector: { type: "string" },
                matchedLabel: { type: "string" },
                strategy: { type: "string", enum: ["fallback_selector", "dom_heuristic", "llm_repair"] },
                confidence: { type: "number" },
              },
              required: ["stepIndex", "oldSelector", "newSelector"],
            },
          },
          note: { type: "string" },
        },
        required: ["skillPath", "patches"],
      },
      execute: async (args, ctx) => {
        const skillPath = String(args.skillPath ?? "").trim();
        const rawPatches = Array.isArray(args.patches) ? args.patches : [];
        if (!skillPath || rawPatches.length === 0) {
          throw new Error("skillPath and at least one repair patch are required.");
        }
        const authorizedSkillPath = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          skillPath,
          "write",
        );
        if (!isWithinDir(authorizedSkillPath, ctx.agent.workspacePath)) {
          throw new Error("Recorded browser skills can only be patched inside this agent's workspace.");
        }
        const patches = rawPatches.map((p) => {
          const item = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
          const strategy: "fallback_selector" | "dom_heuristic" | "llm_repair" =
            item.strategy === "fallback_selector"
              ? "fallback_selector"
              : item.strategy === "llm_repair"
                ? "llm_repair"
                : "dom_heuristic";
          return {
            stepIndex: Math.max(0, Math.floor(Number(item.stepIndex ?? 0))),
            oldSelector: String(item.oldSelector ?? ""),
            newSelector: String(item.newSelector ?? ""),
            matchedLabel: typeof item.matchedLabel === "string" ? item.matchedLabel : null,
            strategy,
            confidence: Math.min(1, Math.max(0, Number(item.confidence ?? 0.8))),
          };
        });
        const detail = applyRecordedSkillRepairPatch({
          input: {
            skillPath: authorizedSkillPath,
            patches,
            ...(typeof args.note === "string" && args.note.trim() ? { note: args.note.trim() } : {}),
          },
          workspaceManager: deps.workspaceManager,
          agentWorkspaceById: (agentId) => deps.db.getAgent(agentId)?.workspacePath ?? null,
          allAgentWorkspaces: [ctx.agent.workspacePath],
        });
        return JSON.stringify(
          {
            ok: true,
            slug: detail.slug,
            path: detail.path,
            appliedPatches: patches.length,
          },
          null,
          2,
        );
      },
    },
    {
      name: "computer_use",
      description:
        "Interact with the macOS/desktop UI when computerUse is enabled on the agent (status, screenshot [compressed JPEG by default], active_window, click, double_click, right_click, move, scroll, type, press_keys, launch_app, open_url, wait, batch [chain up to 20 GUI steps like click + type + press_keys + wait + screenshot in one fast round-trip], clipboard_get, clipboard_set).",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: [
              "status",
              "screenshot",
              "active_window",
              "click",
              "double_click",
              "right_click",
              "move",
              "scroll",
              "type",
              "type_text",
              "press_keys",
              "key_press",
              "launch_app",
              "open_app",
              "open_url",
              "wait",
              "batch",
              "clipboard_get",
              "clipboard_set",
            ],
          },
          x: { type: "number" },
          y: { type: "number" },
          text: { type: "string" },
          key: { type: "string" },
          keys: { type: "array", items: { type: "string" } },
          deltaX: { type: "number" },
          deltaY: { type: "number" },
          appName: { type: "string" },
          url: { type: "string" },
          waitMs: { type: "number" },
          format: { type: "string", enum: ["jpeg", "png"] },
          quality: { type: "number" },
          maxWidth: { type: "number" },
          steps: {
            type: "array",
            description:
              "For action='batch': ordered list of up to 20 GUI steps ({ action, x?, y?, text?, key?, keys?, deltaX?, deltaY?, appName?, url?, waitMs?, format?, quality?, maxWidth? }). Prefer batch to avoid slow multi-turn loops.",
            items: { type: "object" },
          },
        },
        required: ["action"],
      },
      execute: async (args, ctx) => {
        if (!ctx.agent.computerUse && args.action !== "status") {
          throw new Error(
            "Computer Use is disabled on this agent. Enable Computer Use in agent settings first.",
          );
        }
        const res = await deps.computerUse.execute(
          args as unknown as ComputerUseActionInput,
          deps.workspaceManager.sharedRoot,
        );
        return JSON.stringify(res, null, 2);
      },
    },
  ];
}
