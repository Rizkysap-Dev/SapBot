import { randomUUID } from "node:crypto";
import type { ExternalAgent, InvokeExternalAgentResult } from "@sapbot/contracts";
import { validateHttpMcpUrl } from "../mcp/mcp-manager.js";

export interface InvokeExternalAgentOptions {
  prompt: string;
  threadId?: string;
  state?: Record<string, unknown>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Parses an AG-UI Server-Sent Events stream (`TEXT_MESSAGE_CONTENT`, `TEXT_MESSAGE_CHUNK`,
 * `RUN_ERROR`, `RUN_FINISHED`) into the assembled assistant text output.
 */
export function parseAgUiSseBody(rawSse: string): {
  output: string;
  eventsCount: number;
  error: string | null;
} {
  const chunks: string[] = [];
  let eventsCount = 0;
  let error: string | null = null;

  for (const rawLine of rawSse.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr || payloadStr === "[DONE]") continue;
    try {
      const ev = JSON.parse(payloadStr) as Record<string, unknown>;
      eventsCount += 1;
      const type = String(ev.type ?? "").toUpperCase();
      if (type === "TEXT_MESSAGE_CONTENT" || type === "TEXT_MESSAGE_CHUNK") {
        const delta =
          typeof ev.delta === "string" ? ev.delta : typeof ev.content === "string" ? ev.content : "";
        if (delta) chunks.push(delta);
      } else if (type === "RUN_ERROR") {
        error = String(ev.message ?? ev.error ?? "External AG-UI agent returned RUN_ERROR");
      }
    } catch {
      // Ignore non-JSON SSE heartbeat lines
    }
  }

  return {
    output: chunks.join(""),
    eventsCount,
    error,
  };
}

/**
 * Invokes an external BYOA agent (CrewAI, LangGraph, custom AG-UI or HTTP-JSON server).
 * Uses `validateHttpMcpUrl` to block cloud metadata/private-LAN SSRF while permitting
 * explicit local dev loopback (`127.0.0.1`/`localhost`) and public HTTPS endpoints.
 */
export async function invokeExternalByoaAgent(
  agent: ExternalAgent,
  authToken: string | null,
  options: InvokeExternalAgentOptions,
): Promise<InvokeExternalAgentResult> {
  const startedAt = Date.now();
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(2000, Math.min(120_000, options.timeoutMs ?? 45_000));

  try {
    const endpoint = validateHttpMcpUrl(agent.endpointUrl);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: agent.protocol === "ag-ui" ? "text/event-stream, application/json" : "application/json",
      ...agent.headers,
    };
    if (authToken?.trim() && !headers.Authorization && !headers.authorization) {
      headers.Authorization = authToken.startsWith("Bearer ") ? authToken : `Bearer ${authToken}`;
    }

    const threadId = options.threadId || `sapbot-${randomUUID().slice(0, 8)}`;
    const runId = `run-${randomUUID().slice(0, 8)}`;

    const body =
      agent.protocol === "ag-ui"
        ? {
            threadId,
            runId,
            state: options.state ?? {},
            messages: [
              {
                id: `msg-${randomUUID().slice(0, 8)}`,
                role: "user",
                content: options.prompt,
              },
            ],
            tools: [],
            context: [],
            forwardedProps: {},
          }
        : {
            prompt: options.prompt,
            threadId,
            runId,
            state: options.state ?? {},
          };

    const res = await doFetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const rawBody = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        agentId: agent.id,
        protocol: agent.protocol,
        output: "",
        eventsCount: 0,
        durationMs: Math.max(0, Date.now() - startedAt),
        error: `External agent HTTP ${res.status}: ${rawBody.slice(0, 200)}`,
      };
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream") || rawBody.includes("data:")) {
      const parsed = parseAgUiSseBody(rawBody);
      return {
        ok: !parsed.error,
        agentId: agent.id,
        protocol: agent.protocol,
        output: parsed.output,
        eventsCount: parsed.eventsCount,
        durationMs: Math.max(0, Date.now() - startedAt),
        error: parsed.error,
      };
    }

    try {
      const json = JSON.parse(rawBody) as Record<string, unknown>;
      const output =
        typeof json.output === "string"
          ? json.output
          : typeof json.reply === "string"
            ? json.reply
            : typeof json.text === "string"
              ? json.text
              : typeof json.content === "string"
                ? json.content
                : JSON.stringify(json);
      return {
        ok: true,
        agentId: agent.id,
        protocol: agent.protocol,
        output,
        eventsCount: 1,
        durationMs: Math.max(0, Date.now() - startedAt),
        error: null,
      };
    } catch {
      return {
        ok: true,
        agentId: agent.id,
        protocol: agent.protocol,
        output: rawBody,
        eventsCount: 1,
        durationMs: Math.max(0, Date.now() - startedAt),
        error: null,
      };
    }
  } catch (err) {
    return {
      ok: false,
      agentId: agent.id,
      protocol: agent.protocol,
      output: "",
      eventsCount: 0,
      durationMs: Math.max(0, Date.now() - startedAt),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
