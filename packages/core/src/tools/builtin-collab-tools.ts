import { statSync } from "node:fs";
import { basename } from "node:path";
import {
  type Agent,
  isAutonomousPermissionMode,
  type PermissionMode,
  type RoutineItem,
  type RuntimeActionCategory,
  type ToolRiskTier,
} from "@sapbot/contracts";
import { invokeExternalByoaAgent } from "../services/byoa-agui-adapter.js";
import { ensureMemoryEmbedding } from "../services/hybrid-memory-service.js";
import { searchKnowledgeBaseWithDiagnostics } from "../services/knowledge-rag-service.js";
import type { BuiltinTool, BuiltinToolDeps, ToolExecutionContext } from "./builtin-types";
import { screenUntrustedExternalContent } from "./external-content-guard.js";
import { recordAndEmitPermissionBlocked } from "./permission-blocked.js";
import { resolveAuthorizedPath } from "./tool-security";

export function createCollabTools(deps: BuiltinToolDeps): BuiltinTool[] {
  return [
    {
      name: "list_tables",
      description: "List shared SQLite agent tables available in ~/SapBot/Shared/Data/agent-data.db.",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async () => JSON.stringify(deps.agentDataDb.listTables(), null, 2),
    },
    {
      name: "query_data",
      description: "Execute a read-only SELECT, WITH, or PRAGMA SQL query on agent-data.db.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          sql: { type: "string", description: "Read-only SQL statement" },
          params: { type: "array", items: {}, description: "Optional bound parameters" },
        },
        required: ["sql"],
      },
      execute: async (args) => {
        const res = await deps.agentDataDb.queryDataAsync(
          String(args.sql ?? ""),
          Array.isArray(args.params) ? args.params : [],
        );
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "execute_data",
      description: "Execute CREATE TABLE, INSERT, UPDATE, DELETE, or ALTER on agent-data.db.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          sql: { type: "string", description: "SQL statement(s) to execute" },
          params: { type: "array", items: {}, description: "Optional bound parameters" },
        },
        required: ["sql"],
      },
      execute: async (args, ctx) => {
        const res = await deps.agentDataDb.executeDataAsync(
          ctx.agent.id,
          String(args.sql ?? ""),
          Array.isArray(args.params) ? args.params : [],
        );
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "delete_table",
      description: "Drop a table created by this agent in agent-data.db.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          tableName: { type: "string", description: "Name of the table to drop" },
        },
        required: ["tableName"],
      },
      execute: async (args, ctx) => {
        const dropped = await deps.agentDataDb.deleteTableAsync(String(args.tableName ?? ""), ctx.agent.id);
        return dropped ? `Deleted table ${String(args.tableName)}.` : "Table did not exist.";
      },
    },
    {
      name: "remember",
      description:
        "Save a durable typed memory note (user_profile, semantic, procedural, or episodic) for this agent across future conversations. Automatically supersedes contradicting older facts in the same scope.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string", description: "Fact, preference, or convention to remember" },
          tags: { type: "array", items: { type: "string" }, description: "Optional category tags" },
          memoryType: {
            type: "string",
            enum: ["user_profile", "episodic", "semantic", "procedural"],
            description: "Optional lifecycle category (inferred automatically if omitted)",
          },
          confidence: {
            type: "number",
            description: "Confidence score between 0 and 1 (default 0.85)",
          },
          validUntil: {
            type: "string",
            description: "Optional ISO-8601 expiry timestamp for time-bound facts",
          },
          supersedesId: {
            type: "string",
            description: "Optional ID of an older memory explicitly replaced by this one",
          },
          sourceRef: {
            type: "string",
            description: "Optional source reference (file path, URL, or meeting ID)",
          },
        },
        required: ["content"],
      },
      execute: async (args, ctx) => {
        // AUD-004: Memories created via agent tool calls stay in their origin scope by default.
        // Strip privileged cross-scope tags so only the Owner can promote or share memories across scopes.
        const rawTags = Array.isArray(args.tags) ? args.tags.map(String) : [];
        const safeTags = rawTags
          .map((t) => t.trim())
          .filter(
            (t) =>
              t.length > 0 &&
              t !== "global" &&
              t !== "shared-agent" &&
              t !== "shared-global" &&
              !t.startsWith("channel:") &&
              !t.startsWith("thread:"),
          );
        const rawChannelId = ctx.channelId?.trim() || null;
        const activeChannel = rawChannelId ? deps.db.getChannel(rawChannelId) : null;
        const isolateToChannel = Boolean(rawChannelId && activeChannel?.keepMemoriesInChannel !== false);
        const activeChannelId = isolateToChannel ? rawChannelId : null;
        const activeThreadId = rawChannelId ? null : ctx.threadId?.trim() || null;
        const rawType = typeof args.memoryType === "string" ? args.memoryType.trim() : "";
        const memoryType =
          rawType === "user_profile" ||
          rawType === "episodic" ||
          rawType === "semantic" ||
          rawType === "procedural"
            ? rawType
            : undefined;
        const confidence =
          typeof args.confidence === "number" && Number.isFinite(args.confidence)
            ? Math.min(1, Math.max(0, args.confidence))
            : undefined;
        const item = deps.db.createMemory({
          agentId: ctx.agent.id,
          content: String(args.content ?? ""),
          tags: safeTags,
          scope: activeChannelId ? "channel" : "private",
          channelId: activeChannelId,
          threadId: activeThreadId,
          ...(memoryType ? { memoryType } : {}),
          ...(confidence !== undefined ? { confidence } : {}),
          ...(typeof args.validUntil === "string" && args.validUntil.trim()
            ? { validUntil: args.validUntil.trim() }
            : {}),
          ...(typeof args.supersedesId === "string" && args.supersedesId.trim()
            ? { supersedesId: args.supersedesId.trim() }
            : {}),
          sourceRef:
            typeof args.sourceRef === "string" && args.sourceRef.trim()
              ? args.sourceRef.trim()
              : activeChannelId
                ? `channel:${activeChannelId}`
                : activeThreadId
                  ? `thread:${activeThreadId}`
                  : null,
        });
        deps.emitEvent?.({ type: "memory.updated", agentId: ctx.agent.id });
        const embCfg = deps.db.resolveEmbeddingProviderConfig();
        if (embCfg.openaiApiKey || embCfg.geminiApiKey || embCfg.ollamaBaseUrl) {
          void ensureMemoryEmbedding(deps.db, item, embCfg).catch(() => {});
        }
        const supersededNote = item.supersedesId ? ` (superseded older memory ${item.supersedesId})` : "";
        return `Saved ${item.memoryType ?? "semantic"} memory ${item.id}${supersededNote}: ${item.content}`;
      },
    },
    {
      name: "forget_memory",
      description: "Remove an outdated memory item by its ID.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          memoryId: { type: "string", description: "Memory ID to delete" },
        },
        required: ["memoryId"],
      },
      execute: async (args, ctx) => {
        const targetId = String(args.memoryId ?? "");
        const owned = deps.db.listMemories(ctx.agent.id).some((m) => m.id === targetId);
        if (!owned) {
          return "Memory ID not found for this agent.";
        }
        const ok = deps.db.deleteMemory(targetId);
        if (ok) {
          deps.emitEvent?.({ type: "memory.updated", agentId: ctx.agent.id });
        }
        return ok ? "Memory deleted." : "Memory ID not found.";
      },
    },
    {
      name: "memory_search",
      description:
        "Search this agent's persistent memories using Hybrid Semantic Search (Vector Cosine + SQLite FTS5 BM25 via Reciprocal Rank Fusion). Automatically excludes superseded and expired memories by default.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query or keywords (leave empty to list recent)" },
          limit: { type: "number", description: "Max memory items to return (default 20)" },
          memoryType: {
            type: "string",
            enum: ["user_profile", "episodic", "semantic", "procedural"],
            description: "Optional filter by typed memory category",
          },
          includeExpired: { type: "boolean", description: "Include expired memories (default false)" },
          includeSuperseded: { type: "boolean", description: "Include superseded history (default false)" },
        },
      },
      execute: async (args, ctx) => {
        const query = String(args.query ?? "");
        const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20)));
        const rawType = typeof args.memoryType === "string" ? args.memoryType.trim() : "";
        const memoryType =
          rawType === "user_profile" ||
          rawType === "episodic" ||
          rawType === "semantic" ||
          rawType === "procedural"
            ? rawType
            : undefined;
        const hits = await deps.db.searchMemoriesHybrid(ctx.agent.id, query, {
          limit,
          channelId: ctx.channelId,
          threadId: ctx.channelId ? undefined : ctx.threadId,
          memoryType,
          includeExpired: Boolean(args.includeExpired),
          includeSuperseded: Boolean(args.includeSuperseded),
          embeddingConfig: deps.db.resolveEmbeddingProviderConfig(),
        });
        return JSON.stringify(hits, null, 2);
      },
    },
    {
      name: "knowledge_search",
      description:
        "Search the indexed Knowledge Base (Obsidian vault + Shared/ Markdown, PDF, CSV, text, and code documents) using Hybrid Semantic RAG (Vector Cosine + SQLite FTS5 BM25) and return cited passages with exact file paths and line ranges.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query, concept, or question to look up" },
          limit: { type: "number", description: "Max cited chunks to return (default 8, max 25)" },
          sourceKind: {
            type: "string",
            enum: ["all", "obsidian", "shared"],
            description: "Optional filter to restrict search to obsidian or shared documents",
          },
          autoIndex: {
            type: "boolean",
            description: "Automatically run fast SHA-256 incremental indexing if stale (default true)",
          },
        },
        required: ["query"],
      },
      execute: async (args) => {
        const query = String(args.query ?? "").trim();
        if (!query) throw new Error("query is required for knowledge_search.");
        const limit = Math.min(25, Math.max(1, Number(args.limit ?? 8)));
        const rawSource = typeof args.sourceKind === "string" ? args.sourceKind.trim() : "";
        const sourceKind = rawSource === "obsidian" || rawSource === "shared" ? rawSource : undefined;
        const result = await searchKnowledgeBaseWithDiagnostics({
          db: deps.db,
          workspaceManager: deps.workspaceManager,
          query,
          limit,
          sourceKind,
          autoIndex: args.autoIndex !== false,
          embeddingConfig: deps.db.resolveEmbeddingProviderConfig(),
        });
        return JSON.stringify(
          {
            query,
            hitCount: result.hits.length,
            hits: result.hits,
            localScanHits: result.localScanHits,
            diagnostics: result.diagnostics,
          },
          null,
          2,
        );
      },
    },
    {
      name: "swarm_post_board",
      description: "Post a coordination update to an active Swarm session's shared message board.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          swarmId: { type: "string" },
          content: { type: "string" },
        },
        required: ["swarmId", "content"],
      },
      execute: async (args, ctx) => {
        const swarmId = String(args.swarmId ?? "").trim();
        const content = String(args.content ?? "").trim();
        if (!swarmId || !content) throw new Error("swarmId and content are required.");
        const msg = deps.db.swarms.postBoardMessage(swarmId, ctx.agent.name, content);
        return JSON.stringify(msg, null, 2);
      },
    },
    {
      name: "swarm_read_board",
      description: "Read recent messages from an active Swarm session's shared coordination board.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          swarmId: { type: "string" },
          sinceSeq: { type: "number" },
          limit: { type: "number" },
        },
        required: ["swarmId"],
      },
      execute: async (args) => {
        const swarmId = String(args.swarmId ?? "").trim();
        if (!swarmId) throw new Error("swarmId is required.");
        const sinceSeq = typeof args.sinceSeq === "number" ? args.sinceSeq : 0;
        const limit = typeof args.limit === "number" ? args.limit : 40;
        const messages = deps.db.swarms.readBoardMessages(swarmId, sinceSeq, limit);
        return JSON.stringify(messages, null, 2);
      },
    },
    {
      name: "mcp_list_resources",
      description: "List available resources exposed by a connected MCP server (resources/list).",
      risk: "read",
      parameters: {
        type: "object",
        properties: { serverId: { type: "string" } },
        required: ["serverId"],
      },
      execute: async (args, ctx) => {
        const serverId = String(args.serverId ?? "").trim();
        const server = deps.db.listMcpServers().find((s) => s.id === serverId || s.name === serverId);
        if (!server) throw new Error(`MCP server "${serverId}" not found.`);
        if (!server.enabled) throw new Error(`MCP server "${server.name}" is disabled.`);
        const gov = deps.db.isCapabilityAllowedForAgent("mcp", server.id, ctx.agent.id);
        if (!gov.allowed) {
          throw new Error(
            gov.reason ||
              `Agent "${ctx.agent.name}" is not authorized to access MCP server "${server.name}".`,
          );
        }
        const resources = await deps.mcpManager.listResources(server);
        return JSON.stringify(resources, null, 2);
      },
    },
    {
      name: "mcp_read_resource",
      description: "Read a specific resource URI from a connected MCP server (resources/read).",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          serverId: { type: "string" },
          uri: { type: "string" },
        },
        required: ["serverId", "uri"],
      },
      execute: async (args, ctx) => {
        const serverId = String(args.serverId ?? "").trim();
        const uri = String(args.uri ?? "").trim();
        const server = deps.db.listMcpServers().find((s) => s.id === serverId || s.name === serverId);
        if (!server) throw new Error(`MCP server "${serverId}" not found.`);
        if (!server.enabled) throw new Error(`MCP server "${server.name}" is disabled.`);
        const gov = deps.db.isCapabilityAllowedForAgent("mcp", server.id, ctx.agent.id);
        if (!gov.allowed) {
          throw new Error(
            gov.reason ||
              `Agent "${ctx.agent.name}" is not authorized to access MCP server "${server.name}".`,
          );
        }
        const contents = await deps.mcpManager.readResource(server, uri);
        const screened = screenUntrustedExternalContent(JSON.stringify(contents, null, 2), {
          source: `mcp_resource:${server.name}:${uri}`,
        });
        return screened.wrappedText;
      },
    },
    {
      name: "mcp_list_prompts",
      description: "List prompt templates exposed by a connected MCP server (prompts/list).",
      risk: "read",
      parameters: {
        type: "object",
        properties: { serverId: { type: "string" } },
        required: ["serverId"],
      },
      execute: async (args, ctx) => {
        const serverId = String(args.serverId ?? "").trim();
        const server = deps.db.listMcpServers().find((s) => s.id === serverId || s.name === serverId);
        if (!server) throw new Error(`MCP server "${serverId}" not found.`);
        if (!server.enabled) throw new Error(`MCP server "${server.name}" is disabled.`);
        const gov = deps.db.isCapabilityAllowedForAgent("mcp", server.id, ctx.agent.id);
        if (!gov.allowed) {
          throw new Error(
            gov.reason ||
              `Agent "${ctx.agent.name}" is not authorized to access MCP server "${server.name}".`,
          );
        }
        const prompts = await deps.mcpManager.listPrompts(server);
        return JSON.stringify(prompts, null, 2);
      },
    },
    {
      name: "mcp_get_prompt",
      description: "Resolve a prompt template from a connected MCP server (prompts/get).",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          serverId: { type: "string" },
          name: { type: "string" },
          arguments: { type: "object", additionalProperties: { type: "string" } },
        },
        required: ["serverId", "name"],
      },
      execute: async (args, ctx) => {
        const serverId = String(args.serverId ?? "").trim();
        const name = String(args.name ?? "").trim();
        const server = deps.db.listMcpServers().find((s) => s.id === serverId || s.name === serverId);
        if (!server) throw new Error(`MCP server "${serverId}" not found.`);
        if (!server.enabled) throw new Error(`MCP server "${server.name}" is disabled.`);
        const gov = deps.db.isCapabilityAllowedForAgent("mcp", server.id, ctx.agent.id);
        if (!gov.allowed) {
          throw new Error(
            gov.reason ||
              `Agent "${ctx.agent.name}" is not authorized to access MCP server "${server.name}".`,
          );
        }
        const promptArgs: Record<string, string> = {};
        if (args.arguments && typeof args.arguments === "object" && !Array.isArray(args.arguments)) {
          for (const [k, v] of Object.entries(args.arguments as Record<string, unknown>)) {
            promptArgs[k] = String(v ?? "");
          }
        }
        const prompt = await deps.mcpManager.getPrompt(server, name, promptArgs);
        const screened = screenUntrustedExternalContent(JSON.stringify(prompt, null, 2), {
          source: `mcp_prompt:${server.name}:${name}`,
        });
        return screened.wrappedText;
      },
    },
    {
      name: "invoke_external_agent",
      description:
        "Delegate a task to a registered external BYOA / AG-UI agent (CrewAI, LangGraph, or custom HTTP agent) and return its response.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          externalAgentId: { type: "string", description: "External agent ID or exact name" },
          prompt: { type: "string" },
          state: { type: "object" },
        },
        required: ["externalAgentId", "prompt"],
      },
      execute: async (args, ctx) => {
        const target = String(args.externalAgentId ?? "").trim();
        const prompt = String(args.prompt ?? "").trim();
        const all = deps.db.swarms.listExternalAgents();
        const matched = all.find((a) => a.id === target || a.name.toLowerCase() === target.toLowerCase());
        if (!matched) throw new Error(`External agent "${target}" not found.`);
        const withToken = deps.db.swarms.getExternalAgentWithToken(matched.id);
        if (!withToken) throw new Error(`External agent "${target}" not found.`);
        const result = await invokeExternalByoaAgent(withToken.agent, withToken.authToken, {
          prompt,
          threadId: ctx.threadId,
          state:
            args.state && typeof args.state === "object" && !Array.isArray(args.state)
              ? (args.state as Record<string, unknown>)
              : undefined,
        });
        return JSON.stringify(result, null, 2);
      },
    },
    {
      name: "history_search",
      description:
        "Search past messages across this agent's threads using SQLite FTS5 full-text ranking (returns messageId for scrolling context via history_read). Supports role filter and cross-thread search.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Keyword phrase to search for" },
          threadId: { type: "string", description: "Optional thread ID filter" },
          excludeCurrentThread: {
            type: "boolean",
            description: "Set true to search only earlier/other threads outside the current chat",
          },
          role: {
            type: "string",
            enum: ["user", "assistant", "system"],
            description: "Optional message role filter",
          },
          limit: { type: "number", description: "Max hits (default 20)" },
        },
        required: ["query"],
      },
      execute: async (args, ctx) => {
        const query = String(args.query ?? "").trim();
        const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20)));
        let threadIdFilter: string | undefined;
        if (args.threadId) {
          const requestedThread = deps.db.getThread(String(args.threadId));
          if (!requestedThread || requestedThread.agentId !== ctx.agent.id) {
            throw new Error("Access denied: thread does not belong to this agent.");
          }
          threadIdFilter = requestedThread.id;
        }
        const rawRole = typeof args.role === "string" ? args.role.trim() : "";
        const roleFilter =
          rawRole === "user" || rawRole === "assistant" || rawRole === "system" ? rawRole : undefined;
        const excludeThreadId =
          args.excludeCurrentThread === true && !threadIdFilter ? ctx.threadId : undefined;
        const hits = deps.db.searchMessagesFts(ctx.agent.id, query, {
          threadId: threadIdFilter,
          excludeThreadId,
          role: roleFilter,
          limit,
        });
        return JSON.stringify(hits, null, 2);
      },
    },
    {
      name: "history_read",
      description:
        "Read recent messages, a surrounding context window around a messageId, or a full/paginated continuation slice of a single truncated message (via messageId + offset) from an authorized thread.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          threadId: { type: "string", description: "Thread ID (defaults to current thread)" },
          messageId: {
            type: "string",
            description:
              "Optional specific messageId to read directly or continue from `offset` without truncating past `maxChars`",
          },
          aroundMessageId: {
            type: "string",
            description: "Optional messageId to center the read window around",
          },
          before: { type: "number", description: "Messages before aroundMessageId (default 5)" },
          after: { type: "number", description: "Messages after aroundMessageId (default 5)" },
          limit: {
            type: "number",
            description: "Number of recent messages when aroundMessageId is omitted (default 30)",
          },
          offset: {
            type: "number",
            description:
              "Optional UTF-16 code-unit start offset for reading continuation chunks of a truncated message (default 0)",
          },
          maxChars: {
            type: "number",
            description:
              "Optional max UTF-16 code units per returned chunk (default 1200 for window preview, 4000 for messageId continuation; max 12000)",
          },
        },
      },
      execute: async (args, ctx) => {
        const threadId = args.threadId ? String(args.threadId) : ctx.threadId;
        const thread = deps.db.getThread(threadId);
        if (!thread || thread.agentId !== ctx.agent.id) {
          throw new Error("Access denied: thread does not belong to this agent.");
        }

        const sliceUtf16Safe = (
          text: string,
          rawOffset: number,
          rawMaxChars: number,
        ): {
          content: string;
          offset: number;
          returnedLength: number;
          totalLength: number;
          truncated: boolean;
          nextOffset: number | null;
        } => {
          const totalLength = text.length;
          let start = Math.max(0, Math.min(totalLength, Math.floor(rawOffset)));
          if (start > 0 && start < totalLength) {
            const cur = text.charCodeAt(start);
            const prev = text.charCodeAt(start - 1);
            if (cur >= 0xdc00 && cur <= 0xdfff && prev >= 0xd800 && prev <= 0xdbff) {
              start -= 1;
            }
          }
          const maxLen = Math.max(1, Math.min(12_000, Math.floor(rawMaxChars)));
          let end = Math.min(totalLength, start + maxLen);
          if (end > start && end < totalLength) {
            const last = text.charCodeAt(end - 1);
            const next = text.charCodeAt(end);
            if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
              if (end - 1 > start) {
                end -= 1;
              } else {
                end = Math.min(totalLength, start + 2);
              }
            }
          }
          const content = text.slice(start, end);
          const hasMore = end < totalLength;
          return {
            content,
            offset: start,
            returnedLength: content.length,
            totalLength,
            truncated: hasMore,
            nextOffset: hasMore ? end : null,
          };
        };

        const rawOffset = Number(args.offset);
        const requestedOffset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
        const rawMaxChars = Number(args.maxChars);

        const specificMessageId =
          typeof args.messageId === "string" && args.messageId.trim() ? args.messageId.trim() : undefined;
        if (specificMessageId) {
          const target = deps.db
            .readMessageWindow(threadId, { aroundMessageId: specificMessageId, before: 0, after: 0 })
            .find((m) => m.id === specificMessageId);
          if (!target) {
            throw new Error("Message not found in authorized thread.");
          }
          const maxChars =
            Number.isFinite(rawMaxChars) && rawMaxChars > 0
              ? Math.min(12_000, Math.max(1, Math.floor(rawMaxChars)))
              : 4000;
          const slice = sliceUtf16Safe(target.content, requestedOffset, maxChars);
          return JSON.stringify(
            {
              id: target.id,
              threadId,
              role: target.role,
              createdAt: target.createdAt,
              ...slice,
            },
            null,
            2,
          );
        }

        const aroundMessageId = args.aroundMessageId ? String(args.aroundMessageId) : undefined;
        const before = args.before !== undefined ? Number(args.before) : undefined;
        const after = args.after !== undefined ? Number(args.after) : undefined;
        const limit = Math.min(100, Math.max(1, Number(args.limit ?? 30)));
        const previewMaxChars =
          Number.isFinite(rawMaxChars) && rawMaxChars > 0
            ? Math.min(12_000, Math.max(1, Math.floor(rawMaxChars)))
            : 1200;
        const msgs = deps.db
          .readMessageWindow(threadId, { aroundMessageId, before, after, limit })
          .map((m) => {
            const msgOffset = aroundMessageId && m.id === aroundMessageId ? requestedOffset : 0;
            const slice = sliceUtf16Safe(m.content, msgOffset, previewMaxChars);
            return {
              id: m.id,
              role: m.role,
              createdAt: m.createdAt,
              ...slice,
            };
          });
        return JSON.stringify(msgs, null, 2);
      },
    },
    {
      name: "list_agents",
      description: "List all configured SapBot agents with their IDs, roles, and providers.",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const allAgents = deps.db.listAgents();
        const nameById = new Map(allAgents.map((a) => [a.id, a.name]));
        const list = allAgents.map((a) => ({
          id: a.id,
          name: a.name,
          role: a.role,
          description: a.description,
          providerId: a.providerId,
          model: a.model,
          status: a.status,
          permissionMode: a.permissionMode,
          allowAutomation: a.allowAutomation,
          systemPromptLocked: a.systemPromptLocked,
          hasMandatePolicy: Boolean(a.mandatePolicy?.trim()),
          mandatePolicy: a.mandatePolicy?.trim() || null,
          workspacePath: a.workspacePath,
          parentAgentId: a.parentAgentId,
          parentAgentName: a.parentAgentId ? (nameById.get(a.parentAgentId) ?? null) : null,
          goals: a.goals,
        }));
        return JSON.stringify(list, null, 2);
      },
    },
    {
      name: "create_agent",
      description:
        "Create a new specialized SapBot agent. Any proposed mandatePolicy or systemPromptLocked is saved as a pending draft requiring interactive Owner approval + Admin PIN in the UI.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          role: { type: "string" },
          description: {
            type: "string",
            description: "Optional short summary/description of the agent (up to 500 characters).",
          },
          providerId: { type: "string" },
          model: { type: "string" },
          systemPrompt: { type: "string" },
          permissionMode: { type: "string", enum: ["full-access", "turbo", "workspace-only", "ask"] },
          mandatePolicy: {
            type: "string",
            description:
              "Optional proposed Owner mandate policy. Never activates immediately; saved as a separate 24h single-use draft awaiting Owner approval + Admin PIN.",
          },
          systemPromptLocked: {
            type: "boolean",
            description:
              "Optional proposal to lock the agent's systemPrompt. Never activates immediately; saved as a separate 24h single-use draft awaiting Owner approval + Admin PIN.",
          },
        },
        required: ["name"],
      },
      execute: async (args, ctx) => {
        if (args.runtimePolicy !== undefined) {
          throw new Error(
            "Security guardrail: Owner runtime policy cannot be configured by agent tool calls.",
          );
        }
        if (args.mandatePolicy !== undefined && typeof args.mandatePolicy !== "string") {
          throw new Error("mandatePolicy proposal must be a string.");
        }
        if (args.systemPromptLocked !== undefined && typeof args.systemPromptLocked !== "boolean") {
          throw new Error("systemPromptLocked proposal must be a boolean.");
        }
        const proposedMandatePolicy =
          typeof args.mandatePolicy === "string" ? args.mandatePolicy.trim().slice(0, 8_000) : "";
        const proposedLock = args.systemPromptLocked === true;
        const hasActiveGovernanceProposal = proposedMandatePolicy.length > 0 || proposedLock;
        if (
          hasActiveGovernanceProposal &&
          (ctx.nonInteractive || (ctx.triggerOrigin && ctx.triggerOrigin !== "owner"))
        ) {
          recordAndEmitPermissionBlocked({
            deps,
            ctx,
            toolName: "create_agent",
            summary: `Create agent "${String(args.name ?? "Assistant")}" with governance lock`,
            reason: "Proposing Owner mandate policy or instruction lock requires interactive Owner session",
            auditCategory: "security",
          });
          throw new Error(
            "Security guardrail: proposing Owner mandate policy or instruction lock requires an interactive Owner session.",
          );
        }

        const requestedMode = (args.permissionMode as PermissionMode | undefined) ?? "workspace-only";
        if (
          isAutonomousPermissionMode(requestedMode) &&
          !isAutonomousPermissionMode(ctx.agent.permissionMode)
        ) {
          throw new Error(
            `Privilege escalation blocked: non-autonomous agents cannot create a "${requestedMode}" agent.`,
          );
        }
        if (isAutonomousPermissionMode(requestedMode)) {
          if (ctx.nonInteractive || (ctx.triggerOrigin && ctx.triggerOrigin !== "owner")) {
            recordAndEmitPermissionBlocked({
              deps,
              ctx,
              toolName: "create_agent",
              summary: `Create ${requestedMode} agent "${String(args.name ?? "Assistant")}"`,
              reason: `Creating a "${requestedMode}" agent requires interactive Owner approval`,
              auditCategory: "security",
            });
            throw new Error(
              `Security guardrail: creating a "${requestedMode}" agent requires interactive Owner approval.`,
            );
          }
          const decision = await deps.interactions.requestPermission({
            agentId: ctx.agent.id,
            threadId: ctx.threadId,
            ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
            messageId: ctx.messageId,
            toolName: "create_agent",
            actionSummary: `Create ${requestedMode} agent "${String(args.name ?? "Assistant")}"`,
            details: JSON.stringify(args, null, 2).slice(0, 600),
            allowAlways: false,
            signal: ctx.signal,
          });
          if (!decision.approved) {
            throw new Error(`Permission denied by Owner to create a "${requestedMode}" agent.`);
          }
        }
        const agentDescription =
          typeof args.description === "string" ? args.description.trim().slice(0, 500) : "";
        const agent = deps.createAgent({
          name: String(args.name ?? "Assistant"),
          role: String(args.role ?? "Specialist Agent"),
          ...(agentDescription ? { description: agentDescription } : {}),
          accent: "sky",
          providerId: String(args.providerId ?? deps.getServerSettings().defaultProviderId),
          model: args.model ? String(args.model) : undefined,
          systemPrompt: String(args.systemPrompt ?? ""),
          permissionMode: requestedMode,
          mandatePolicy: "",
          systemPromptLocked: false,
        });

        if (hasActiveGovernanceProposal) {
          if (!deps.proposeGovernanceDraft) {
            throw new Error(
              "Security guardrail: Governance draft staging service is unavailable; agent left unlocked with empty mandatePolicy.",
            );
          }
          const draft = deps.proposeGovernanceDraft({
            agentId: agent.id,
            proposedByAgentId: ctx.agent.id,
            proposedByAgentName: ctx.agent.name,
            sourceTool: "create_agent",
            mandatePolicy: proposedMandatePolicy,
            systemPromptLocked: proposedLock,
            systemPrompt: agent.systemPrompt,
            nonInteractive: ctx.nonInteractive,
            triggerOrigin: ctx.triggerOrigin,
          });
          return JSON.stringify(
            {
              agent,
              governanceDraft: draft,
              notice:
                "Agent created with empty active mandatePolicy and systemPromptLocked=false. Proposed mandatePolicy/systemPromptLocked saved as a 24h single-use draft awaiting interactive Owner UI approval with Admin PIN.",
            },
            null,
            2,
          );
        }

        return JSON.stringify(agent, null, 2);
      },
    },
    {
      name: "propose_agent_governance",
      description:
        "Propose a mandatePolicy and/or systemPromptLocked lock draft for an existing agent. Never activates directly; expires after 24h, invalidates if profile changes, and requires Owner UI approval + Admin PIN.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          agentId: { type: "string", description: "Target agent ID or name" },
          mandatePolicy: { type: "string" },
          systemPromptLocked: { type: "boolean" },
          systemPrompt: {
            type: "string",
            description: "Optional full systemPrompt text to lock if approved",
          },
        },
        required: ["agentId"],
      },
      execute: async (args, ctx) => {
        if (args.runtimePolicy !== undefined) {
          throw new Error(
            "Security guardrail: Owner runtime policy cannot be configured by agent tool calls.",
          );
        }
        if (ctx.nonInteractive || (ctx.triggerOrigin && ctx.triggerOrigin !== "owner")) {
          recordAndEmitPermissionBlocked({
            deps,
            ctx,
            toolName: "propose_agent_governance",
            summary: `Propose governance draft for "${String(args.agentId ?? "")}"`,
            reason: "Proposing Owner mandate policy or instruction lock requires interactive Owner session",
            auditCategory: "security",
          });
          throw new Error(
            "Security guardrail: proposing Owner mandate policy or instruction lock requires an interactive Owner session.",
          );
        }
        const rawTarget = String(args.agentId ?? "").trim();
        const target = resolveAgentByIdOrName(deps, rawTarget);
        if (!target) {
          throw new Error(`Target agent "${rawTarget}" does not exist.`);
        }
        if (!deps.proposeGovernanceDraft) {
          throw new Error("Governance draft service is unavailable.");
        }
        const draft = deps.proposeGovernanceDraft({
          agentId: target.id,
          proposedByAgentId: ctx.agent.id,
          proposedByAgentName: ctx.agent.name,
          sourceTool: "propose_agent_governance",
          mandatePolicy: typeof args.mandatePolicy === "string" ? args.mandatePolicy : "",
          systemPromptLocked: args.systemPromptLocked === true,
          systemPrompt: typeof args.systemPrompt === "string" ? args.systemPrompt : undefined,
          nonInteractive: ctx.nonInteractive,
          triggerOrigin: ctx.triggerOrigin,
        });
        return JSON.stringify(
          {
            governanceDraft: draft,
            notice:
              "Governance draft saved in pending state (active agent profile unchanged). Expires in 24h; requires interactive Owner UI approval with Admin PIN.",
          },
          null,
          2,
        );
      },
    },
    {
      name: "list_governance_drafts",
      description:
        "Inspect Agent Governance proposal drafts (mandatePolicy and systemPromptLocked) and their latest approval status (pending, approved, rejected, expired, invalidated).",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          agentId: {
            type: "string",
            description: "Optional target agent ID or name to filter governance drafts.",
          },
          status: {
            type: "string",
            enum: ["all", "pending", "approved", "rejected", "expired", "invalidated"],
            description: "Filter by draft status (default 'all').",
          },
        },
      },
      execute: async (args) => {
        const rawTarget = typeof args.agentId === "string" ? args.agentId.trim() : "";
        let targetAgentId: string | undefined;
        if (rawTarget) {
          const resolved = resolveAgentByIdOrName(deps, rawTarget) ?? deps.db.getAgent(rawTarget);
          if (!resolved) {
            throw new Error(`Target agent "${rawTarget}" does not exist.`);
          }
          targetAgentId = resolved.id;
        }
        const drafts = deps.listGovernanceDrafts
          ? deps.listGovernanceDrafts(targetAgentId)
          : deps.db.listGovernanceDrafts({ agentId: targetAgentId });
        const statusFilter = typeof args.status === "string" ? args.status : "all";
        const filtered =
          statusFilter && statusFilter !== "all" ? drafts.filter((d) => d.status === statusFilter) : drafts;
        return JSON.stringify(
          filtered.map((d) => ({
            id: d.id,
            agentId: d.agentId,
            agentName: d.agentName,
            status: d.status,
            statusReason: d.statusReason ?? null,
            proposedSystemPromptLocked: d.proposedSystemPromptLocked,
            hasProposedMandatePolicy: Boolean(d.proposedMandatePolicy.trim()),
            proposedMandatePolicy: d.proposedMandatePolicy.trim() || null,
            proposedByAgentName: d.proposedByAgentName,
            sourceTool: d.sourceTool,
            createdAt: d.createdAt,
            expiresAt: d.expiresAt,
            resolvedAt: d.resolvedAt ?? null,
          })),
          null,
          2,
        );
      },
    },
    {
      name: "update_profile",
      description:
        "Update this agent's own name, role, description (up to 500 chars), systemPrompt, or chatColor. Description and identity/prompt changes enforce Owner-lock and trigger guardrails.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          role: { type: "string" },
          description: {
            type: "string",
            description:
              "Optional short summary/description of this agent (max 500 chars; injected into static prompt prefix and protected by Owner-lock guardrails).",
          },
          systemPrompt: { type: "string" },
          chatColor: { type: "string" },
        },
      },
      execute: async (args, ctx) => {
        const forbiddenOwnerKeys = [
          "mandatePolicy",
          "systemPromptLocked",
          "runtimePolicy",
          "permissionMode",
          "executionSandbox",
          "allowedFolders",
          "excludedFolders",
          "computerUse",
          "customCommand",
          "parentAgentId",
        ] as const;
        for (const key of forbiddenOwnerKeys) {
          if (args[key] !== undefined) {
            throw new Error(
              `Security guardrail: Owner-locked field "${key}" cannot be modified by agent tool calls.`,
            );
          }
        }

        const currentAgent = deps.db.getAgent(ctx.agent.id) ?? ctx.agent;
        const trimmedDescription =
          args.description !== undefined ? String(args.description).trim() : undefined;
        if (trimmedDescription !== undefined && trimmedDescription.length > 500) {
          throw new Error("description must be 500 characters or fewer.");
        }
        const changesSystemPrompt =
          args.systemPrompt !== undefined && String(args.systemPrompt) !== currentAgent.systemPrompt;
        const changesIdentity =
          (args.name !== undefined && String(args.name) !== currentAgent.name) ||
          (args.role !== undefined && String(args.role) !== currentAgent.role);
        const changesDescription =
          trimmedDescription !== undefined && trimmedDescription !== (currentAgent.description ?? "").trim();

        if (changesSystemPrompt && !isAutonomousPermissionMode(currentAgent.permissionMode)) {
          throw new Error(
            "Security guardrail: only full-access or turbo agents can modify their own systemPrompt.",
          );
        }
        if (changesSystemPrompt && ctx.triggerOrigin && ctx.triggerOrigin !== "owner") {
          throw new Error(
            "Security guardrail: external or non-owner triggers cannot modify an agent's systemPrompt.",
          );
        }
        if (changesDescription && ctx.triggerOrigin && ctx.triggerOrigin !== "owner") {
          throw new Error(
            "Security guardrail: external or non-owner triggers cannot modify an agent's description.",
          );
        }

        if (
          currentAgent.systemPromptLocked &&
          (changesSystemPrompt || changesIdentity || changesDescription)
        ) {
          if (ctx.nonInteractive || (ctx.triggerOrigin && ctx.triggerOrigin !== "owner")) {
            recordAndEmitPermissionBlocked({
              deps,
              ctx,
              toolName: "update_profile",
              summary: `Modify Owner-locked profile on "${currentAgent.name}"`,
              reason: "Profile and systemPrompt are locked by the Owner",
              auditCategory: "security",
            });
            throw new Error(
              "Security guardrail: profile and systemPrompt are locked by the Owner and cannot be modified by non-interactive or external turns.",
            );
          }
          const decision = await deps.interactions.requestPermission({
            agentId: currentAgent.id,
            threadId: ctx.threadId,
            ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
            messageId: ctx.messageId,
            toolName: "update_profile",
            actionSummary: `Modify Owner-locked profile/systemPrompt on "${currentAgent.name}"`,
            details: JSON.stringify(
              {
                name: args.name,
                role: args.role,
                description: trimmedDescription,
                systemPrompt: args.systemPrompt,
              },
              null,
              2,
            ).slice(0, 600),
            allowAlways: false,
            signal: ctx.signal,
          });
          if (!decision.approved) {
            throw new Error("Permission denied by Owner to modify locked agent profile.");
          }
        }

        const updated = deps.updateAgent({
          id: currentAgent.id,
          name: args.name ? String(args.name) : undefined,
          role: args.role ? String(args.role) : undefined,
          description: trimmedDescription,
          systemPrompt: args.systemPrompt !== undefined ? String(args.systemPrompt) : undefined,
          chatColor: args.chatColor !== undefined ? String(args.chatColor) : undefined,
        });
        if (updated) {
          deps.db.appendAuditLog({
            actor: `Agent:${currentAgent.name}`,
            category: "permission",
            action: "Agent Update Profile",
            detail: `Updated profile fields (${Object.keys(args).join(", ") || "none"}) on agent "${updated.name}"`,
          });
        }
        return updated ? `Updated profile for ${updated.name}.` : "Agent not found.";
      },
    },
    {
      name: "send_agent_mail",
      description: "Send a structured inter-agent mailbox message to another agent.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          toAgentId: { type: "string" },
          subject: { type: "string" },
          body: { type: "string" },
          autoTriggerTurn: { type: "boolean" },
        },
        required: ["toAgentId", "subject", "body"],
      },
      execute: async (args, ctx) => {
        const rawTargetId = String(args.toAgentId ?? "").trim();
        const target = resolveAgentByIdOrName(deps, rawTargetId) ?? deps.db.getAgent(rawTargetId) ?? null;
        const senderRestricted = !isAutonomousPermissionMode(ctx.agent.permissionMode);
        const targetIsFullAccess = Boolean(target && isAutonomousPermissionMode(target.permissionMode));
        if (senderRestricted && target && targetIsFullAccess && args.autoTriggerTurn === true) {
          throw new Error(
            `Security guardrail: "${ctx.agent.name}" (${ctx.agent.permissionMode}) cannot trigger a turn on ${target.permissionMode} agent "${target.name}" via send_agent_mail.`,
          );
        }
        const autoTriggerTurn =
          senderRestricted && targetIsFullAccess ? false : args.autoTriggerTurn !== false;
        const mail = await deps.sendAgentMail(
          {
            fromAgentId: ctx.agent.id,
            fromName: ctx.agent.name,
            toAgentId: target?.id ?? rawTargetId,
            subject: String(args.subject ?? "Handoff"),
            body: String(args.body ?? ""),
            attachmentPaths: [],
            autoTriggerTurn,
          },
          {
            trace: {
              rootId: ctx.delegationRootId ?? ctx.messageId,
              chain: [...(ctx.delegationChain ?? [ctx.agent.id])],
            },
          },
        );
        return `Sent mail ${mail.id} to ${mail.toAgentId}.`;
      },
    },
    {
      name: "list_agent_mail",
      description: "Read incoming or outgoing agent mailbox messages.",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async (args, ctx) => {
        void args;
        return JSON.stringify(deps.db.listAgentMail(ctx.agent.id), null, 2);
      },
    },
    {
      name: "list_channels",
      description: "List multi-agent collaboration channels.",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async (_args, ctx) =>
        JSON.stringify(
          deps.db
            .listChannels()
            .filter(
              (channel) =>
                channel.ownerAgentId === ctx.agent.id || channel.memberAgentIds.includes(ctx.agent.id),
            ),
          null,
          2,
        ),
    },
    {
      name: "send_to_channel",
      description: "Post a message as this agent into a shared multi-agent channel.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          channelId: { type: "string" },
          content: { type: "string" },
          replyToId: { type: "string" },
        },
        required: ["channelId", "content"],
      },
      execute: async (args, ctx) => {
        const channelId = String(args.channelId ?? "").trim();
        const channel = deps.db.listChannels().find((c) => c.id === channelId);
        if (!channel) {
          throw new Error(`Channel "${channelId}" not found.`);
        }
        if (channel.ownerAgentId !== ctx.agent.id && !channel.memberAgentIds.includes(ctx.agent.id)) {
          throw new Error(`Access denied: agent is not a member or owner of channel "${channelId}".`);
        }
        const posted = await deps.sendChannelMessage({
          channelId,
          content: String(args.content ?? ""),
          senderType: "agent",
          senderId: ctx.agent.id,
          senderName: ctx.agent.name,
          replyToId: args.replyToId ? String(args.replyToId) : undefined,
          attachmentPaths: [],
        });
        return `Posted channel message ${posted.id}.`;
      },
    },
    {
      name: "shared_kv_get",
      description: "Read a value from SapBot's shared multi-agent key-value store.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string" },
          namespace: { type: "string", description: "Namespace (default: default)" },
        },
        required: ["key"],
      },
      execute: async (args, ctx) => {
        const ns = String(args.namespace ?? "default").trim() || "default";
        assertAccessibleSharedKvNamespace(deps, ns, ctx.agent.id);
        const key = String(args.key ?? "");
        const item = deps.db.listSharedKv(ns).find((entry) => entry.key === key);
        return item ? JSON.stringify(item, null, 2) : "Key not found.";
      },
    },
    {
      name: "shared_kv_set",
      description: "Store a shared value in SapBot's multi-agent key-value store.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string" },
          value: { type: "string" },
          namespace: { type: "string" },
        },
        required: ["key", "value"],
      },
      execute: async (args, ctx) => {
        const ns = String(args.namespace ?? "default").trim() || "default";
        assertAccessibleSharedKvNamespace(deps, ns, ctx.agent.id);
        const item = deps.db.setSharedKv({
          namespace: ns,
          key: String(args.key ?? ""),
          value: String(args.value ?? ""),
          updatedByAgentId: ctx.agent.id,
        });
        return `Stored ${item.namespace}/${item.key}.`;
      },
    },
    {
      name: "attach_files_to_response",
      description: "Attach workspace files directly to the assistant response card.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          paths: { type: "array", items: { type: "string" }, description: "File paths to attach" },
        },
        required: ["paths"],
      },
      execute: async (args, ctx) => {
        const rawPaths = Array.isArray(args.paths) ? args.paths.map(String) : [];
        const attached: string[] = [];
        for (const p of rawPaths) {
          const full = resolveAuthorizedPath(ctx.agent, deps.workspaceManager.sharedRoot, p, "read");
          const st = statSync(full);
          if (!st.isFile()) continue;
          ctx.addAttachment({
            id: `att_${Date.now()}_${attached.length}`,
            name: basename(full),
            path: full,
            mimeType: guessMimeFromName(full),
            sizeBytes: st.size,
          });
          attached.push(full);
        }
        return attached.length > 0
          ? `Attached ${attached.length} file(s): ${attached.join(", ")}`
          : "No valid files attached.";
      },
    },
    {
      name: "list_routines",
      description: "List scheduled automation routines for this agent.",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async (_args, ctx) => JSON.stringify(deps.db.listRoutines(ctx.agent.id), null, 2),
    },
    {
      name: "create_routine",
      description:
        "Create a recurring scheduled routine for this agent or (when called by a manager/autonomous agent) a reporting agent via targetAgentId.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string" },
          prompt: { type: "string" },
          intervalMinutes: { type: "number" },
          cronExpression: { type: "string" },
          targetAgentId: {
            type: "string",
            description: "Optional reporting agent ID or name to schedule the routine on.",
          },
        },
        required: ["name", "prompt"],
      },
      execute: async (args, ctx) => {
        const rawTarget = typeof args.targetAgentId === "string" ? args.targetAgentId.trim() : "";
        let target = ctx.agent;
        if (rawTarget) {
          const resolved = resolveAgentByIdOrName(deps, rawTarget) ?? deps.db.getAgent(rawTarget) ?? null;
          if (!resolved) {
            throw new Error(`Target agent "${rawTarget}" not found for create_routine.`);
          }
          target = resolved;
        }

        if (target.id !== ctx.agent.id) {
          const callerAutonomous = isAutonomousPermissionMode(ctx.agent.permissionMode);
          const targetAutonomous = isAutonomousPermissionMode(target.permissionMode);
          if (!callerAutonomous && targetAutonomous) {
            throw new Error(
              `Security guardrail: "${ctx.agent.name}" (${ctx.agent.permissionMode}) cannot schedule routines on autonomous agent "${target.name}".`,
            );
          }
          if (target.parentAgentId !== ctx.agent.id && !callerAutonomous) {
            throw new Error(
              `Hierarchy guardrail: "${ctx.agent.name}" can only create routines for itself or agents reporting to it (parentAgentId).`,
            );
          }
        }

        if (!target.allowAutomation) {
          throw new Error(`Automation is disabled on target agent "${target.name}".`);
        }

        const rawInterval = Number(args.intervalMinutes);
        const intervalMinutes = Math.max(1, Number.isFinite(rawInterval) ? Math.floor(rawInterval) : 60);
        const routine = deps.db.createRoutine({
          agentId: target.id,
          name: String(args.name ?? "Routine"),
          prompt: String(args.prompt ?? ""),
          intervalMinutes,
          cronExpression: args.cronExpression ? String(args.cronExpression) : undefined,
          enabled: true,
        });
        deps.emitEvent?.({
          type: "routine.updated",
          agentId: target.id,
          routine,
        });
        deps.db.appendAuditLog({
          actor: ctx.agent.name,
          category: "tool",
          action: "Create Routine",
          detail:
            target.id === ctx.agent.id
              ? `Created routine "${routine.name}" (${routine.cronExpression || `${routine.intervalMinutes}m`}) on self`
              : `Created routine "${routine.name}" (${routine.cronExpression || `${routine.intervalMinutes}m`}) on agent "${target.name}"`,
        });
        return JSON.stringify(routine, null, 2);
      },
    },
    {
      name: "update_routine",
      description:
        "Update an existing scheduled routine (name, prompt, intervalMinutes, cronExpression, enabled, catchUpMissed). Always requires interactive Owner approval and cannot run from background/external triggers.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          routineId: { type: "string", description: "ID of the routine to update" },
          name: { type: "string" },
          prompt: { type: "string" },
          intervalMinutes: { type: "number" },
          cronExpression: { type: "string", description: "Cron expression (or empty string to clear)" },
          enabled: { type: "boolean" },
          catchUpMissed: { type: "boolean" },
        },
        required: ["routineId"],
      },
      execute: async (args, ctx) => {
        const routineId = String(args.routineId ?? "").trim();
        if (!routineId) throw new Error("routineId is required.");
        const patch: {
          id: string;
          name?: string;
          prompt?: string;
          intervalMinutes?: number;
          cronExpression?: string | null;
          enabled?: boolean;
          catchUpMissed?: boolean;
        } = { id: routineId };
        if (args.name !== undefined) {
          const cleanName = String(args.name).trim();
          if (!cleanName) throw new Error("Routine name cannot be empty.");
          patch.name = cleanName;
        }
        if (args.prompt !== undefined) {
          const cleanPrompt = String(args.prompt).trim();
          if (!cleanPrompt) throw new Error("Routine prompt cannot be empty.");
          patch.prompt = cleanPrompt;
        }
        if (args.intervalMinutes !== undefined) {
          const n = Number(args.intervalMinutes);
          if (!Number.isFinite(n) || n < 1) throw new Error("intervalMinutes must be >= 1.");
          patch.intervalMinutes = Math.floor(n);
        }
        if (args.cronExpression !== undefined) {
          const cron = String(args.cronExpression).trim();
          patch.cronExpression = cron || null;
        }
        if (args.enabled !== undefined) {
          patch.enabled = Boolean(args.enabled);
        }
        if (args.catchUpMissed !== undefined) {
          patch.catchUpMissed = Boolean(args.catchUpMissed);
        }
        if (Object.keys(patch).length <= 1) {
          throw new Error("Provide at least one field to update on the routine.");
        }

        const { routine, target } = await authorizeOwnerRoutineMutation(
          deps,
          ctx,
          "update_routine",
          routineId,
          (r, ag) => `Update routine "${r.name}" on "${ag.name}"`,
          JSON.stringify(patch, null, 2).slice(0, 600),
          "write",
          ["automation", "authority"],
        );
        const updated = deps.updateRoutine ? deps.updateRoutine(patch) : deps.db.updateRoutine(patch);
        if (!deps.updateRoutine) {
          deps.emitEvent?.({
            type: "routine.updated",
            agentId: target.id,
            routine: updated,
          });
        }
        deps.db.appendAuditLog({
          actor: `Agent:${ctx.agent.name}`,
          category: "permission",
          action: "Update Routine",
          detail: `Updated routine "${routine.name}" (${routine.id}) on "${target.name}" with Owner approval`,
        });
        return JSON.stringify(updated, null, 2);
      },
    },
    {
      name: "pause_routine",
      description:
        "Pause (or resume with paused=false) an existing scheduled routine. Always requires interactive Owner approval and cannot run from background/external triggers.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          routineId: { type: "string", description: "ID of the routine to pause or resume" },
          paused: {
            type: "boolean",
            description: "Set true to pause (default), or false to resume the routine",
          },
        },
        required: ["routineId"],
      },
      execute: async (args, ctx) => {
        const routineId = String(args.routineId ?? "").trim();
        if (!routineId) throw new Error("routineId is required.");
        const paused = args.paused !== false;
        const verb = paused ? "Pause" : "Resume";
        const { routine, target } = await authorizeOwnerRoutineMutation(
          deps,
          ctx,
          "pause_routine",
          routineId,
          (r, ag) => `${verb} routine "${r.name}" on "${ag.name}"`,
          JSON.stringify({ routineId, paused, enabled: !paused }, null, 2),
          "write",
          ["automation", "authority"],
        );
        const updated = deps.toggleRoutine
          ? deps.toggleRoutine(routine.id, !paused)
          : deps.db.toggleRoutine(routine.id, !paused);
        if (!updated) throw new Error(`Routine "${routineId}" not found.`);
        if (!deps.toggleRoutine) {
          deps.emitEvent?.({
            type: "routine.updated",
            agentId: target.id,
            routine: updated,
          });
        }
        deps.db.appendAuditLog({
          actor: `Agent:${ctx.agent.name}`,
          category: "permission",
          action: `${verb} Routine`,
          detail: `${verb}d routine "${routine.name}" (${routine.id}) on "${target.name}" with Owner approval`,
        });
        return JSON.stringify(updated, null, 2);
      },
    },
    {
      name: "delete_routine",
      description:
        "Permanently delete a scheduled routine. Always requires interactive Owner approval and cannot run from background/external triggers.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          routineId: { type: "string", description: "ID of the routine to delete" },
        },
        required: ["routineId"],
      },
      execute: async (args, ctx) => {
        const routineId = String(args.routineId ?? "").trim();
        if (!routineId) throw new Error("routineId is required.");
        const { routine, target } = await authorizeOwnerRoutineMutation(
          deps,
          ctx,
          "delete_routine",
          routineId,
          (r, ag) => `Delete routine "${r.name}" on "${ag.name}"`,
          JSON.stringify(
            {
              routineId: routineId,
            },
            null,
            2,
          ),
          "destructive",
          ["automation", "authority", "destructive"],
        );
        const deleted = deps.deleteRoutine
          ? deps.deleteRoutine(routine.id)
          : deps.db.deleteRoutine(routine.id);
        if (!deleted) throw new Error(`Routine "${routineId}" not found.`);
        if (!deps.deleteRoutine) {
          deps.emitEvent?.({
            type: "routine.updated",
            agentId: target.id,
          });
        }
        deps.db.appendAuditLog({
          actor: `Agent:${ctx.agent.name}`,
          category: "permission",
          action: "Delete Routine",
          detail: `Deleted routine "${routine.name}" (${routine.id}) on "${target.name}" with Owner approval`,
        });
        return JSON.stringify({ deleted: true, routineId: routine.id, name: routine.name }, null, 2);
      },
    },
    {
      name: "list_workflows",
      description: "List defined multi-step workflows in SapBot.",
      risk: "read",
      parameters: { type: "object", properties: {} },
      execute: async () => JSON.stringify(deps.db.listWorkflows(), null, 2),
    },
    {
      name: "run_workflow",
      description: "Trigger a SapBot multi-step workflow by ID.",
      risk: "exec",
      parameters: {
        type: "object",
        properties: {
          workflowId: { type: "string" },
          input: { type: "string" },
        },
        required: ["workflowId"],
      },
      execute: async (args, ctx) => {
        if (!ctx.agent.allowAutomation) {
          throw new Error("Automation is disabled on this agent.");
        }
        const run = await deps.runWorkflow(String(args.workflowId ?? ""), String(args.input ?? ""));
        return JSON.stringify(run, null, 2);
      },
    },
    {
      name: "routine_notepad_get",
      description:
        "Read persistent notepad state for a scheduled routine or this agent's automation runs (survives across recurring executions).",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          routineId: {
            type: "string",
            description: "Optional routineId (defaults to agent-wide routine notepad)",
          },
          key: {
            type: "string",
            description: "Optional state key (leave empty to read all notepad entries in this scope)",
          },
        },
      },
      execute: async (args, ctx) => {
        let scope = `routine_agent:${ctx.agent.id}`;
        if (args.routineId) {
          const routineId = String(args.routineId).trim();
          const routine = deps.db.listRoutines(ctx.agent.id).find((r) => r.id === routineId);
          if (!routine || routine.agentId !== ctx.agent.id) {
            throw new Error(`Access denied: routine "${routineId}" not found for this agent.`);
          }
          scope = `routine:${routine.id}`;
        }
        const entries = deps.db.listSharedKv(scope);
        if (args.key) {
          const key = String(args.key);
          const found = entries.find((e) => e.key === key);
          return found ? JSON.stringify(found, null, 2) : "Notepad key not found.";
        }
        return JSON.stringify(entries, null, 2);
      },
    },
    {
      name: "routine_notepad_set",
      description:
        "Save a checkpoint, cursor, or persistent state note in the routine notepad for future recurring runs.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "State key name (e.g. last_processed_id, summary)" },
          value: { type: "string", description: "State value or checkpoint note to persist" },
          routineId: {
            type: "string",
            description: "Optional routineId (defaults to agent-wide routine notepad)",
          },
        },
        required: ["key", "value"],
      },
      execute: async (args, ctx) => {
        let scope = `routine_agent:${ctx.agent.id}`;
        if (args.routineId) {
          const routineId = String(args.routineId).trim();
          const routine = deps.db.listRoutines(ctx.agent.id).find((r) => r.id === routineId);
          if (!routine || routine.agentId !== ctx.agent.id) {
            throw new Error(`Access denied: routine "${routineId}" not found for this agent.`);
          }
          scope = `routine:${routine.id}`;
        }
        const item = deps.db.setSharedKv({
          namespace: scope,
          key: String(args.key ?? "state"),
          value: String(args.value ?? ""),
          updatedByAgentId: ctx.agent.id,
        });
        deps.emitEvent?.({ type: "routine.updated", agentId: ctx.agent.id });
        return `Saved routine notepad ${item.namespace}/${item.key}.`;
      },
    },
    {
      name: "claim_task_lease",
      description:
        "Atomically claim an exclusive task lease in a namespace (with TTL & fencing token) so multiple agents do not duplicate work.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          namespace: {
            type: "string",
            description: "Coordination namespace, e.g. 'global', 'channel:<id>', or 'agent:<id>'",
          },
          taskKey: {
            type: "string",
            description: "Unique key identifying the task inside the namespace",
          },
          title: {
            type: "string",
            description: "Optional human-readable task title",
          },
          ttlMs: {
            type: "number",
            description: "Lease TTL in milliseconds (default 300000, min 5000, max 86400000)",
          },
        },
        required: ["namespace", "taskKey"],
      },
      execute: async (args, ctx) => {
        const namespace = String(args.namespace ?? "global").trim() || "global";
        assertAccessibleSharedKvNamespace(deps, namespace, ctx.agent.id);
        const taskKey = String(args.taskKey ?? "").trim();
        if (!taskKey) throw new Error("taskKey is required.");
        const res = deps.db.claimTaskLease({
          namespace,
          taskKey,
          title: typeof args.title === "string" ? args.title : undefined,
          holderAgentId: ctx.agent.id,
          holderAgentName: ctx.agent.name,
          holderRunId: ctx.threadId ?? ctx.channelId ?? null,
          ttlMs: typeof args.ttlMs === "number" ? args.ttlMs : undefined,
        });
        if (res.acquired) {
          deps.emitEvent?.({ type: "taskLease.updated", lease: res.lease });
        }
        return JSON.stringify(res, null, 2);
      },
    },
    {
      name: "renew_task_lease",
      description:
        "Heartbeat and extend TTL for an active task lease currently held by this agent (requires matching fencingToken).",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          namespace: { type: "string" },
          taskKey: { type: "string" },
          fencingToken: { type: "number" },
          ttlMs: { type: "number" },
        },
        required: ["namespace", "taskKey", "fencingToken"],
      },
      execute: async (args, ctx) => {
        const namespace = String(args.namespace ?? "global").trim() || "global";
        assertAccessibleSharedKvNamespace(deps, namespace, ctx.agent.id);
        const lease = deps.db.renewTaskLease({
          namespace,
          taskKey: String(args.taskKey ?? "").trim(),
          holderAgentId: ctx.agent.id,
          fencingToken: Number(args.fencingToken),
          ttlMs: typeof args.ttlMs === "number" ? args.ttlMs : undefined,
        });
        deps.emitEvent?.({ type: "taskLease.updated", lease });
        return JSON.stringify(lease, null, 2);
      },
    },
    {
      name: "complete_task_lease",
      description:
        "Finish or release an active task lease held by this agent (requires matching fencingToken).",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          namespace: { type: "string" },
          taskKey: { type: "string" },
          fencingToken: { type: "number" },
          outcome: {
            type: "string",
            enum: ["completed", "failed", "released"],
          },
          resultSummary: { type: "string" },
        },
        required: ["namespace", "taskKey", "fencingToken", "outcome"],
      },
      execute: async (args, ctx) => {
        const namespace = String(args.namespace ?? "global").trim() || "global";
        assertAccessibleSharedKvNamespace(deps, namespace, ctx.agent.id);
        const rawOutcome = String(args.outcome ?? "completed");
        const outcome: "completed" | "failed" | "released" =
          rawOutcome === "failed" || rawOutcome === "released" ? rawOutcome : "completed";
        const lease = deps.db.completeTaskLease({
          namespace,
          taskKey: String(args.taskKey ?? "").trim(),
          holderAgentId: ctx.agent.id,
          fencingToken: Number(args.fencingToken),
          outcome,
          resultSummary: typeof args.resultSummary === "string" ? args.resultSummary : undefined,
        });
        deps.emitEvent?.({ type: "taskLease.updated", lease });
        return JSON.stringify(lease, null, 2);
      },
    },
    {
      name: "list_task_leases",
      description: "List active (or terminal) task leases in a coordination namespace.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          namespace: { type: "string" },
          includeTerminal: { type: "boolean" },
        },
      },
      execute: async (args, ctx) => {
        const namespace =
          typeof args.namespace === "string" && args.namespace.trim() ? args.namespace.trim() : undefined;
        if (namespace) {
          assertAccessibleSharedKvNamespace(deps, namespace, ctx.agent.id);
        }
        const leases = deps.db.listTaskLeases({
          namespace,
          includeTerminal: Boolean(args.includeTerminal),
        });
        const allowed = leases.filter((l) => {
          if (l.namespace === `agent:${ctx.agent.id}` || l.namespace === "global") return true;
          if (l.namespace.startsWith("channel:")) {
            const channelId = l.namespace.slice("channel:".length);
            const ch = deps.db.getChannel(channelId);
            return Boolean(ch?.memberAgentIds.includes(ctx.agent.id));
          }
          if (l.namespace.startsWith("routine:")) {
            const routineId = l.namespace.slice("routine:".length);
            return deps.db.listRoutines(ctx.agent.id).some((r) => r.id === routineId);
          }
          return false;
        });
        return JSON.stringify(allowed, null, 2);
      },
    },
    {
      name: "update_pipeline_checkpoint",
      description:
        "Save or update structured multi-stage production progress (e.g., raw -> Flow -> ffmpeg -> qa) in shared storage so retries resume cleanly from the last incomplete stage.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          pipelineId: {
            type: "string",
            description: "Unique pipeline identifier, e.g. 'product-ecoco-batch1'",
          },
          stage: {
            type: "string",
            description: "Stage name being updated, e.g. 'raw', 'Flow', 'ffmpeg', 'qa'",
          },
          status: {
            type: "string",
            enum: ["pending", "in_progress", "completed", "failed"],
          },
          namespace: {
            type: "string",
            description: "Coordination namespace (defaults to current channel or agent scope)",
          },
          title: { type: "string" },
          profileId: {
            type: "string",
            description: "Optional dedicated browser profileId for this pipeline",
          },
          stagesOrder: {
            type: "array",
            items: { type: "string" },
            description: "Optional ordered stage list to determine resumeStage",
          },
          artifacts: {
            type: "array",
            items: { type: "string" },
            description: "File paths produced or verified in this stage",
          },
          note: { type: "string" },
        },
        required: ["pipelineId", "stage", "status"],
      },
      execute: async (args, ctx) => {
        const defaultNs = ctx.channelId ? `channel:${ctx.channelId}` : `agent:${ctx.agent.id}`;
        const ns =
          typeof args.namespace === "string" && args.namespace.trim() ? args.namespace.trim() : defaultNs;
        assertAccessibleSharedKvNamespace(deps, ns, ctx.agent.id);
        const pipelineId = String(args.pipelineId ?? "").trim();
        if (!pipelineId) throw new Error("pipelineId is required.");
        const stage = String(args.stage ?? "").trim();
        if (!stage) throw new Error("stage is required.");
        const rawStatus = String(args.status ?? "in_progress");
        const status: "pending" | "in_progress" | "completed" | "failed" =
          rawStatus === "completed" || rawStatus === "failed" || rawStatus === "pending"
            ? rawStatus
            : "in_progress";
        const kvKey = `pipeline:${pipelineId}`;
        const existingItem = deps.db.listSharedKv(ns).find((entry) => entry.key === kvKey);

        type StageRecord = {
          status: "pending" | "in_progress" | "completed" | "failed";
          artifacts: string[];
          note?: string;
          updatedByAgentId: string;
          updatedByAgentName: string;
          updatedAt: string;
        };
        let state: {
          pipelineId: string;
          title?: string;
          profileId?: string;
          stagesOrder: string[];
          stages: Record<string, StageRecord>;
          currentStage: string;
          resumeStage: string | null;
          updatedAt: string;
        } = {
          pipelineId,
          stagesOrder: [],
          stages: {},
          currentStage: stage,
          resumeStage: stage,
          updatedAt: new Date().toISOString(),
        };
        if (existingItem) {
          try {
            const parsed = JSON.parse(existingItem.value) as typeof state;
            if (parsed && typeof parsed === "object" && parsed.stages) {
              state = parsed;
            }
          } catch {
            // Reset corrupt JSON safely
          }
        }
        if (typeof args.title === "string" && args.title.trim()) state.title = args.title.trim();
        if (typeof args.profileId === "string" && args.profileId.trim()) {
          state.profileId = args.profileId.trim();
        }
        if (Array.isArray(args.stagesOrder)) {
          const cleanedOrder = args.stagesOrder
            .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
            .map((s) => s.trim());
          if (cleanedOrder.length > 0) state.stagesOrder = cleanedOrder;
        }
        if (!state.stagesOrder.includes(stage)) {
          state.stagesOrder = [...state.stagesOrder, stage];
        }
        const incomingArtifacts = Array.isArray(args.artifacts)
          ? args.artifacts.filter((a): a is string => typeof a === "string" && a.trim().length > 0)
          : [];
        const prevArtifacts = state.stages[stage]?.artifacts ?? [];
        const mergedArtifacts = Array.from(new Set([...prevArtifacts, ...incomingArtifacts]));
        const now = new Date().toISOString();
        state.stages[stage] = {
          status,
          artifacts: mergedArtifacts,
          ...(typeof args.note === "string" && args.note.trim() ? { note: args.note.trim() } : {}),
          updatedByAgentId: ctx.agent.id,
          updatedByAgentName: ctx.agent.name,
          updatedAt: now,
        };
        state.currentStage = stage;
        state.resumeStage = state.stagesOrder.find((s) => state.stages[s]?.status !== "completed") ?? null;
        state.updatedAt = now;

        deps.db.setSharedKv({
          namespace: ns,
          key: kvKey,
          value: JSON.stringify(state),
          updatedByAgentId: ctx.agent.id,
        });
        return JSON.stringify(state, null, 2);
      },
    },
    {
      name: "get_pipeline_checkpoint",
      description:
        "Inspect structured multi-stage pipeline checkpoint(s) in shared storage to see completed artifacts and which stage to resume next.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          pipelineId: {
            type: "string",
            description: "Optional specific pipelineId; omit to list all pipelines in namespace",
          },
          namespace: {
            type: "string",
            description: "Coordination namespace (defaults to current channel or agent scope)",
          },
        },
      },
      execute: async (args, ctx) => {
        const defaultNs = ctx.channelId ? `channel:${ctx.channelId}` : `agent:${ctx.agent.id}`;
        const ns =
          typeof args.namespace === "string" && args.namespace.trim() ? args.namespace.trim() : defaultNs;
        assertAccessibleSharedKvNamespace(deps, ns, ctx.agent.id);
        const pipelineId =
          typeof args.pipelineId === "string" && args.pipelineId.trim() ? args.pipelineId.trim() : "";
        const items = deps.db
          .listSharedKv(ns)
          .filter((entry) =>
            pipelineId ? entry.key === `pipeline:${pipelineId}` : entry.key.startsWith("pipeline:"),
          );
        const parsed = items.map((entry) => {
          try {
            return JSON.parse(entry.value);
          } catch {
            return { key: entry.key, raw: entry.value };
          }
        });
        if (pipelineId) {
          return parsed[0]
            ? JSON.stringify(parsed[0], null, 2)
            : `Pipeline "${pipelineId}" not found in ${ns}.`;
        }
        return JSON.stringify(parsed, null, 2);
      },
    },
    {
      name: "delegate_to_agent",
      description:
        "Delegate a task or question to another specialized SapBot agent by agent ID or name (e.g. 'Researcher') and either wait synchronously for their full answer or queue it asynchronously in the background. Includes loop and recursion guards.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          targetAgent: {
            type: "string",
            description: "Target agent ID or name (case-insensitive, e.g. 'Researcher')",
          },
          taskPrompt: {
            type: "string",
            description: "Clear task instructions or question for the target agent",
          },
          waitForCompletion: {
            type: "boolean",
            description:
              "Wait synchronously for the target agent's response so you can summarize or pass it to MCP tools like Notion (default: true). Set false for long background tasks.",
          },
          timeoutMs: {
            type: "number",
            description:
              "Maximum wait timeout in milliseconds when waitForCompletion is true (default 600000, max 900000). An idle watchdog (180s) resets whenever the subagent emits output or tool activity.",
          },
          worktreeIsolation: {
            type: "boolean",
            description:
              "When true and the target workspace is a git repository, run synchronous delegation in a temporary isolated git worktree branch so parallel coding subagents do not collide (default: false)",
          },
        },
        required: ["targetAgent", "taskPrompt"],
      },
      execute: async (args, ctx) => {
        const targetQuery = String(
          args.targetAgent ??
            args.targetAgentName ??
            args.targetAgentId ??
            args.agentName ??
            args.agentId ??
            "",
        ).trim();
        const taskPrompt = String(args.taskPrompt ?? args.prompt ?? "").trim();
        if (!targetQuery) {
          throw new Error("targetAgent is required.");
        }
        if (!taskPrompt) {
          throw new Error("taskPrompt is required.");
        }
        const waitForCompletion = args.waitForCompletion !== false;
        const rawTimeout = Number(args.timeoutMs ?? 600_000);
        const timeoutMs = Math.min(
          900_000,
          Math.max(5_000, Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : 600_000),
        );
        const currentChain = ctx.delegationChain?.length ? [...ctx.delegationChain] : [ctx.agent.id];

        const target = resolveAgentByIdOrName(deps, targetQuery);
        if (
          target &&
          isAutonomousPermissionMode(target.permissionMode) &&
          !isAutonomousPermissionMode(ctx.agent.permissionMode)
        ) {
          throw new Error(
            `Security guardrail: "${ctx.agent.name}" (${ctx.agent.permissionMode}) cannot delegate tasks to full-access agent "${target.name}".`,
          );
        }

        if (deps.delegateToAgent) {
          const result = await deps.delegateToAgent({
            fromAgentId: ctx.agent.id,
            fromAgentName: ctx.agent.name,
            targetAgent: targetQuery,
            taskPrompt,
            waitForCompletion,
            timeoutMs,
            worktreeIsolation: args.worktreeIsolation === true,
            delegationChain: currentChain,
            delegationRootId: ctx.delegationRootId ?? ctx.messageId,
            nonInteractive: ctx.nonInteractive,
            triggerOrigin: ctx.triggerOrigin,
            signal: ctx.signal,
          });
          if (result.attachments && result.attachments.length > 0) {
            for (const att of result.attachments) {
              ctx.addAttachment(att);
            }
          }
          return JSON.stringify(result, null, 2);
        }

        if (!target) {
          throw new Error(`Target agent "${targetQuery}" not found.`);
        }
        if (target.id === ctx.agent.id) {
          throw new Error(`Loop guard: agent "${ctx.agent.name}" cannot delegate a task to itself.`);
        }
        if (currentChain.includes(target.id)) {
          throw new Error(
            `Loop guard: circular delegation detected (${[...currentChain, target.id].join(" -> ")}).`,
          );
        }
        if (currentChain.length >= 3) {
          throw new Error(
            `Loop guard: maximum delegation depth (2 hops) exceeded (${currentChain.join(" -> ")}).`,
          );
        }
        const mail = await deps.sendAgentMail(
          {
            fromAgentId: ctx.agent.id,
            fromName: ctx.agent.name,
            toAgentId: target.id,
            subject: `Delegated task from ${ctx.agent.name}`,
            body: taskPrompt,
            attachmentPaths: [],
            autoTriggerTurn: true,
          },
          {
            trace: {
              rootId: ctx.delegationRootId ?? ctx.messageId,
              chain: [...(ctx.delegationChain ?? [ctx.agent.id])],
            },
          },
        );
        return JSON.stringify(
          {
            ok: true,
            mode: "async",
            targetAgentId: target.id,
            targetAgentName: target.name,
            targetAgentRole: target.role,
            mailId: mail.id,
            response: `Task queued asynchronously for ${target.name} (mail ${mail.id}).`,
          },
          null,
          2,
        );
      },
    },
    {
      name: "read_agent_recent_activity",
      description:
        "Read-only cross-agent recall: inspect what another agent recently found, discussed, stored in shared memories, or ran in scheduled routines without re-running their searches. Supports mode='progress-only' (status, routines, shared memories, and notepad without private DM transcripts) or mode='full', subject to the target agent's crossAgentActivityAccess policy.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          targetAgent: {
            type: "string",
            description: "Target agent ID or name (case-insensitive, e.g. 'Researcher')",
          },
          query: {
            type: "string",
            description: "Optional search keyword/topic to filter that agent's messages and memories",
          },
          limit: {
            type: "number",
            description: "Maximum number of recent messages/items to return (default 10, max 30)",
          },
          mode: {
            type: "string",
            enum: ["progress-only", "full"],
            description:
              "Optional detail level: 'progress-only' returns status, thread titles, routines, shared memories, and notepad while omitting private DM transcripts; 'full' includes recent messages when permitted by the target agent's policy.",
          },
        },
        required: ["targetAgent"],
      },
      execute: async (args, ctx) => {
        const targetQuery = String(
          args.targetAgent ??
            args.agentName ??
            args.agentId ??
            args.targetAgentName ??
            args.targetAgentId ??
            "",
        ).trim();
        if (!targetQuery) {
          throw new Error("targetAgent is required.");
        }
        const target = resolveAgentByIdOrName(deps, targetQuery);
        if (!target) {
          const available = deps.db
            .listAgents()
            .filter(
              (a) =>
                isAutonomousPermissionMode(ctx.agent.permissionMode) ||
                !isAutonomousPermissionMode(a.permissionMode),
            )
            .map((a) => `${a.name} (${a.id})`)
            .join(", ");
          throw new Error(`Agent "${targetQuery}" not found. Available agents: ${available || "none"}`);
        }
        if (
          target.id !== ctx.agent.id &&
          isAutonomousPermissionMode(target.permissionMode) &&
          !isAutonomousPermissionMode(ctx.agent.permissionMode)
        ) {
          throw new Error(
            `Security guardrail: "${ctx.agent.name}" (${ctx.agent.permissionMode}) cannot read activity of full-access agent "${target.name}".`,
          );
        }

        const targetPolicy = target.crossAgentActivityAccess ?? "full";
        if (target.id !== ctx.agent.id && targetPolicy === "off") {
          throw new Error(
            `Privacy guardrail: "${target.name}" has cross-agent activity access disabled (crossAgentActivityAccess="off").`,
          );
        }
        const requestedMode = args.mode === "progress-only" ? "progress-only" : "full";
        const effectiveMode: "progress-only" | "full" =
          target.id !== ctx.agent.id && targetPolicy === "progress-only" ? "progress-only" : requestedMode;
        const hidePrivateTranscripts = effectiveMode === "progress-only";

        const query = String(args.query ?? "").trim();
        const limit = Math.min(30, Math.max(1, Number(args.limit ?? 10)));
        const inChannelScope = Boolean(ctx.channelId?.trim());
        const threads = inChannelScope ? [] : deps.db.listThreads(target.id).slice(0, 5);
        const recentMessages: Array<{
          threadId: string;
          threadTitle: string;
          messageId: string;
          role: string;
          createdAt: string;
          content: string;
        }> = [];

        if (!hidePrivateTranscripts) {
          for (const thread of threads.slice(0, 3)) {
            const msgs = deps.db
              .listMessages(thread.id, limit)
              .filter((m) => (m.role === "assistant" || m.role === "user") && m.content.trim().length > 0);
            for (const msg of msgs.slice(-Math.min(limit, 8))) {
              recentMessages.push({
                threadId: thread.id,
                threadTitle: thread.title,
                messageId: msg.id,
                role: msg.role,
                createdAt: msg.createdAt,
                content: msg.content.slice(0, 1600),
              });
            }
          }
          recentMessages.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        }

        const searchHits =
          query && !inChannelScope && !hidePrivateTranscripts
            ? deps.db.searchMessagesFts(target.id, query, { limit }).map((hit) => ({
                messageId: hit.messageId,
                threadId: hit.threadId,
                threadTitle: hit.threadTitle,
                role: hit.role,
                createdAt: hit.createdAt,
                snippet: hit.snippet,
              }))
            : [];

        const memories = deps.db
          .searchMemoriesFts(target.id, query, {
            limit: Math.min(limit, 10),
            channelId: ctx.channelId,
          })
          .filter(
            (m) =>
              target.id === ctx.agent.id ||
              m.scope === "shared-global" ||
              (m.sharedWithAgents ?? []).includes(ctx.agent.id) ||
              (ctx.channelId ? (m.sharedWithChannels ?? []).includes(ctx.channelId) : false),
          )
          .map((m) => ({
            id: m.id,
            content: m.content,
            tags: m.tags,
            updatedAt: m.updatedAt,
          }));

        const routines = deps.db.listRoutines(target.id).map((r) => ({
          id: r.id,
          name: r.name,
          enabled: r.enabled,
          lastRunAt: r.lastRunAt,
          lastStatus: r.lastStatus,
          lastOutputPreview: r.lastOutputPreview,
        }));

        const notepad = deps.db.listSharedKv(`routine_agent:${target.id}`).map((kv) => ({
          key: kv.key,
          value: kv.value.slice(0, 1000),
          updatedAt: kv.updatedAt,
        }));

        return JSON.stringify(
          {
            accessMode: effectiveMode,
            ...(hidePrivateTranscripts
              ? {
                  privacyNotice:
                    targetPolicy === "progress-only"
                      ? `Private chat transcripts are hidden by "${target.name}" policy (crossAgentActivityAccess="progress-only"). Showing progress metadata, routines, shared memories, and notepad only.`
                      : "Progress-only mode requested: private chat transcripts are omitted.",
                }
              : {}),
            agent: {
              id: target.id,
              name: target.name,
              role: target.role,
              status: target.status,
              providerId: target.providerId,
              model: target.model,
            },
            threads: threads.map((t) => ({
              id: t.id,
              title: t.title,
              updatedAt: t.updatedAt,
              compactedSummary:
                !hidePrivateTranscripts && t.compactedSummary ? t.compactedSummary.slice(0, 600) : "",
            })),
            ...(query ? { matchingMessageHits: searchHits } : {}),
            recentMessages: recentMessages.slice(0, limit),
            memories,
            routines,
            routineNotepad: notepad,
          },
          null,
          2,
        );
      },
    },
  ];
}

async function authorizeOwnerRoutineMutation(
  deps: BuiltinToolDeps,
  ctx: ToolExecutionContext,
  toolName: "update_routine" | "pause_routine" | "delete_routine",
  routineId: string,
  buildSummary: (routine: RoutineItem, target: Agent) => string,
  details: string,
  riskTier: ToolRiskTier,
  actionCategories: RuntimeActionCategory[],
): Promise<{ routine: RoutineItem; target: Agent }> {
  const routine = deps.db.getRoutine(routineId);
  if (!routine) {
    throw new Error(`Routine "${routineId}" not found.`);
  }
  const target = deps.db.getAgent(routine.agentId);
  if (!target) {
    throw new Error(`Target agent for routine "${routineId}" not found.`);
  }
  if (!target.allowAutomation) {
    throw new Error(`Automation is disabled on target agent "${target.name}".`);
  }

  if (target.id !== ctx.agent.id) {
    const callerAutonomous = isAutonomousPermissionMode(ctx.agent.permissionMode);
    const targetAutonomous = isAutonomousPermissionMode(target.permissionMode);
    if (!callerAutonomous && targetAutonomous) {
      throw new Error(
        `Security guardrail: "${ctx.agent.name}" (${ctx.agent.permissionMode}) cannot modify routines on autonomous agent "${target.name}".`,
      );
    }
    if (target.parentAgentId !== ctx.agent.id && !callerAutonomous) {
      throw new Error(
        `Hierarchy guardrail: "${ctx.agent.name}" can only manage routines for itself or agents reporting to it (parentAgentId).`,
      );
    }
  }

  const actionSummary = buildSummary(routine, target);
  if (ctx.nonInteractive || (ctx.triggerOrigin && ctx.triggerOrigin !== "owner")) {
    recordAndEmitPermissionBlocked({
      deps,
      ctx,
      toolName,
      summary: actionSummary,
      reason:
        "Routine mutations require interactive Owner approval and cannot run from background or external triggers",
      allowAlways: false,
      auditCategory: "security",
    });
    throw new Error(
      `Security guardrail: "${toolName}" requires interactive Owner approval and cannot run from non-interactive or external triggers.`,
    );
  }

  const decision = await deps.interactions.requestPermission({
    agentId: ctx.agent.id,
    threadId: ctx.threadId,
    ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
    messageId: ctx.messageId,
    toolName,
    actionSummary,
    details,
    allowAlways: false,
    riskTier,
    actionCategories,
    signal: ctx.signal,
  });
  if (!decision.approved) {
    deps.db.appendAuditLog({
      actor: "Owner",
      category: "permission",
      action: "Routine Mutation Denied",
      detail: `Denied ${toolName} on routine "${routine.name}" (${routine.id}) requested by "${ctx.agent.name}"`,
    });
    throw new Error(`Permission denied by Owner for ${toolName} on routine "${routine.name}".`);
  }
  return { routine, target };
}

export function resolveAgentByIdOrName(deps: Pick<BuiltinToolDeps, "db">, query: string) {
  const cleaned = query.trim().replace(/^@+/, "");
  if (!cleaned) return null;
  const agents = deps.db.listAgents();
  const exactId = agents.find((a) => a.id === cleaned);
  if (exactId) return exactId;
  const lower = cleaned.toLowerCase();
  const exactName = agents.find((a) => a.name.trim().toLowerCase() === lower);
  if (exactName) return exactName;
  const partialName = agents.find(
    (a) => a.name.toLowerCase().includes(lower) || a.role.toLowerCase().includes(lower),
  );
  return partialName ?? null;
}

function assertAccessibleSharedKvNamespace(deps: BuiltinToolDeps, namespace: string, agentId: string): void {
  if (namespace.startsWith("routine_agent:")) {
    const ownerAgentId = namespace.slice("routine_agent:".length);
    if (ownerAgentId !== agentId) {
      throw new Error(`Access denied: namespace "${namespace}" belongs to another agent.`);
    }
    return;
  }
  if (namespace.startsWith("routine:")) {
    const routineId = namespace.slice("routine:".length);
    const routine = deps.db.listRoutines(agentId).find((r) => r.id === routineId);
    if (!routine || routine.agentId !== agentId) {
      throw new Error(`Access denied: namespace "${namespace}" belongs to another agent's routine.`);
    }
  }
}

function guessMimeFromName(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".html")) return "text/html";
  if (lower.endsWith(".md")) return "text/markdown";
  return "application/octet-stream";
}
