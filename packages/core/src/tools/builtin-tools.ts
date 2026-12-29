import { type Agent, isTurboModeActive, type McpServer } from "@sapbot/contracts";
import { coerceToolArgsToSchema, parseAndRepairToolArgsJson } from "../providers/loop-guard.js";
import { createArtifactTools } from "./builtin-artifact-tools";
import { createCollabTools } from "./builtin-collab-tools";
import { createConnectorTools } from "./builtin-connector-tools";
import { createDocumentAndGitTools } from "./builtin-document-git-tools";
import { createFsTools } from "./builtin-fs-tools";
import { createInteractiveAndWebTools } from "./builtin-interactive-web-tools";
import { createLibraryAndSiteTools } from "./builtin-library-tools";
import { createMacNodeTools } from "./builtin-mac-node-tools";
import { createMediaTools } from "./builtin-media-tools";
import { createProjectIssueTools } from "./builtin-project-tools";
import type { BuiltinTool, BuiltinToolDeps, ToolExecutionContext } from "./builtin-types";
import { EXECUTE_CODE_ALLOWED_TOOLS, runSandboxedCodeExecution } from "./code-execution-sandbox.js";
import {
  isInteractiveOwnerSession,
  isMcpAuthRequiredError,
  promptInlineMcpAuthForServer,
} from "./connector-auth-prompts.js";
import { isUntrustedExternalToolName, screenUntrustedExternalContent } from "./external-content-guard.js";
import { extractMcpServerPermissionScope, isReadOnlyMcpToolName } from "./mcp-permission-helpers.js";
import { recordAndEmitPermissionBlocked } from "./permission-blocked.js";
import { inspectShellCommand, isReadOnlySafeShellCommand, ShellSessionManager } from "./shell-guardrails.js";
import { classifyToolRiskTier, evaluateAgentRuntimePolicy } from "./tool-security.js";

export interface OpenAiToolSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface McpToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const MUTATING_WORKSPACE_CHECKPOINT_TOOLS = new Set([
  "write_file",
  "edit_file",
  "apply_patch",
  "run_command",
  "execute_code",
]);

interface DynamicMcpTarget {
  server: McpServer;
  toolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

function slugPart(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 28) || "srv"
  );
}

const CORE_BUILTIN_TOOL_NAMES = new Set([
  "read_file",
  "write_file",
  "edit_file",
  "list_files",
  "grep_search",
  "run_command",
  "web_search",
  "fetch_url",
  "browser_open",
  "browser_action",
  "remember",
  "memory_search",
  "history_search",
  "read_local_skill",
  "ask_user",
  "request_api_key",
  "mcp_manage_connections",
  "delegate_to_agent",
  "read_agent_recent_activity",
  "create_routine",
  "propose_agent_governance",
  "attach_files_to_response",
  "tool_search",
  "call_mcp_tool",
  "execute_code",
]);

export interface ListToolSpecsOptions {
  threadId?: string;
  deferMcpThreshold?: number;
  deferBuiltins?: boolean;
}

export class SapBotToolEngine {
  readonly #deps: BuiltinToolDeps;
  readonly #builtins = new Map<string, BuiltinTool>();
  readonly #unlockedToolsByScope = new Map<string, Set<string>>();
  readonly #shellSessions = new ShellSessionManager();

  constructor(deps: BuiltinToolDeps) {
    this.#deps = deps;
    const allTools: BuiltinTool[] = [
      ...createFsTools(deps, this.#shellSessions),
      ...createDocumentAndGitTools(deps),
      ...createCollabTools(deps),
      ...createInteractiveAndWebTools(deps),
      ...createLibraryAndSiteTools(deps),
      ...createMacNodeTools(deps),
      ...createConnectorTools(deps),
      ...createMediaTools(deps),
      ...createProjectIssueTools(deps),
      ...createArtifactTools(deps),
      this.#createToolSearchBuiltin(),
      this.#createCallMcpToolBuiltin(),
      this.#createExecuteCodeBuiltin(),
    ];
    for (const tool of allTools) {
      this.#builtins.set(tool.name, tool);
    }
  }

  unlockToolForScope(agentId: string, threadId: string | undefined, toolName: string): void {
    const scopeKey = `${agentId}:${threadId ?? "default"}`;
    let set = this.#unlockedToolsByScope.get(scopeKey);
    if (!set) {
      set = new Set<string>();
      this.#unlockedToolsByScope.set(scopeKey, set);
    }
    set.add(toolName);
  }

  isToolUnlockedForScope(agentId: string, threadId: string | undefined, toolName: string): boolean {
    const scopeKey = `${agentId}:${threadId ?? "default"}`;
    const defaultKey = `${agentId}:default`;
    return (
      Boolean(this.#unlockedToolsByScope.get(scopeKey)?.has(toolName)) ||
      Boolean(this.#unlockedToolsByScope.get(defaultKey)?.has(toolName))
    );
  }

  clearThreadScope(threadId: string): void {
    if (!threadId) return;
    this.#shellSessions.clearThread(threadId);
    const suffix = `:${threadId}`;
    for (const key of this.#unlockedToolsByScope.keys()) {
      if (key.endsWith(suffix)) {
        this.#unlockedToolsByScope.delete(key);
      }
    }
  }

  clearAgentScope(agentId: string): void {
    if (!agentId) return;
    this.#shellSessions.clearAgent(agentId);
    const prefix = `${agentId}:`;
    for (const key of this.#unlockedToolsByScope.keys()) {
      if (key.startsWith(prefix)) {
        this.#unlockedToolsByScope.delete(key);
      }
    }
  }

  listOpenAiToolSpecs(agent: Agent, options?: ListToolSpecsOptions): OpenAiToolSpec[] {
    const specs: OpenAiToolSpec[] = [];
    const deferBuiltins = Boolean(options?.deferBuiltins);
    for (const tool of this.#builtins.values()) {
      if (!this.#isToolAvailableForAgent(tool, agent)) continue;
      if (
        deferBuiltins &&
        !CORE_BUILTIN_TOOL_NAMES.has(tool.name) &&
        !(tool.name === "computer_use" && agent.computerUse) &&
        !this.isToolUnlockedForScope(agent.id, options?.threadId, tool.name)
      ) {
        continue;
      }
      specs.push({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      });
    }
    const mcpTargets = Array.from(this.#listConnectedMcpTargets().entries()).filter(([alias, target]) =>
      this.#isMcpTargetAvailableForAgent(alias, target, agent),
    );
    const deferThreshold = options?.deferMcpThreshold ?? 24;
    const shouldDeferOverflow = mcpTargets.length > deferThreshold;

    for (let i = 0; i < mcpTargets.length; i += 1) {
      const entry = mcpTargets[i];
      if (!entry) continue;
      const [alias, target] = entry;
      if (
        shouldDeferOverflow &&
        i >= deferThreshold &&
        !this.isToolUnlockedForScope(agent.id, options?.threadId, alias)
      ) {
        continue;
      }
      specs.push({
        type: "function",
        function: {
          name: alias,
          description: `[MCP: ${target.server.name}] ${target.description}`.trim(),
          parameters: target.inputSchema,
        },
      });
    }
    return this.#filterSpecsByCatalogGovernance(specs, agent.id);
  }

  listMcpToolSpecs(agent: Agent, options?: { threadId?: string; deferMcpThreshold?: number }): McpToolSpec[] {
    const specs: McpToolSpec[] = [];
    for (const tool of this.#builtins.values()) {
      if (!this.#isToolAvailableForAgent(tool, agent)) continue;
      specs.push({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.parameters,
      });
    }
    const mcpTargets = Array.from(this.#listConnectedMcpTargets().entries()).filter(([alias, target]) =>
      this.#isMcpTargetAvailableForAgent(alias, target, agent),
    );
    const deferThreshold = options?.deferMcpThreshold ?? 40;
    const shouldDeferOverflow = mcpTargets.length > deferThreshold;

    for (let i = 0; i < mcpTargets.length; i += 1) {
      const entry = mcpTargets[i];
      if (!entry) continue;
      const [alias, target] = entry;
      if (
        shouldDeferOverflow &&
        i >= deferThreshold &&
        !this.isToolUnlockedForScope(agent.id, options?.threadId, alias)
      ) {
        continue;
      }
      specs.push({
        name: alias,
        description: `[MCP: ${target.server.name}] ${target.description}`.trim(),
        inputSchema: target.inputSchema,
      });
    }
    return specs;
  }

  #createToolSearchBuiltin(): BuiltinTool {
    const MAX_TOOL_SEARCH_LIMIT = 50;
    const encodeCursor = (offset: number, query: string, source: string): string =>
      Buffer.from(JSON.stringify({ v: 1, o: offset, q: query, s: source }), "utf8").toString("base64url");
    const decodeCursor = (raw: string, expectedQuery: string, expectedSource: string): number => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.from(raw.trim(), "base64url").toString("utf8"));
      } catch {
        throw new Error("Invalid tool_search pagination cursor.");
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid tool_search pagination cursor.");
      }
      const record = parsed as Record<string, unknown>;
      if (record.v !== 1 || typeof record.o !== "number" || !Number.isInteger(record.o) || record.o < 0) {
        throw new Error("Invalid tool_search pagination cursor.");
      }
      if (record.q !== expectedQuery || record.s !== expectedSource) {
        throw new Error(
          "tool_search cursor does not match the current query/source; restart pagination without cursor.",
        );
      }
      return record.o;
    };

    return {
      name: "tool_search",
      description:
        "Search and unlock deferred builtin & connected MCP tools (including Gmail/Calendar/Drive/Sheets, GitHub PRs/issues/code search, LinkedIn, Composio 250+ apps, macOS Apple Apps, RSS/Atom feeds, PDF/Office/OCR documents, Git diffs/patches, AI image/voice media generation, interactive artifacts, SQL tables, routines/workflows, governance `list_governance_drafts`, hosted sites, Mac Node remote tools, vault/secrets, multi-agent channels/delegation, and skill authoring) by keyword or capability. Supports paginated browsing via cursor or offset.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description:
              "Keyword, capability, or tool name fragment to search for (leave empty to browse paginated inventory; up to 50 tools per page, pass nextCursor or offset to continue)",
          },
          source: {
            type: "string",
            enum: ["all", "builtin", "mcp"],
            description: "Filter by tool source (default: all)",
          },
          limit: {
            type: "number",
            description: "Maximum number of matching tools to return per page (default: 15, max: 50)",
          },
          offset: {
            type: "number",
            description: "Zero-based pagination offset into matching tools (default: 0)",
          },
          cursor: {
            type: "string",
            description: "Opaque pagination cursor returned as nextCursor by a previous tool_search call",
          },
        },
      },
      execute: async (args, ctx) => {
        const rawQuery = String(args.query ?? "")
          .trim()
          .toLowerCase();
        const terms = rawQuery.split(/\s+/).filter(Boolean);
        const rawSource = String(args.source ?? "all")
          .trim()
          .toLowerCase();
        const sourceFilter =
          rawSource === "builtin" || rawSource === "mcp" || rawSource === "all" ? rawSource : "all";
        const rawLimit = Number(args.limit);
        const limit = Math.min(
          MAX_TOOL_SEARCH_LIMIT,
          Math.max(1, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 15),
        );
        const rawCursor = typeof args.cursor === "string" && args.cursor.trim() ? args.cursor.trim() : "";
        const rawOffset = Number(args.offset);
        const effectiveOffset = rawCursor
          ? decodeCursor(rawCursor, rawQuery, sourceFilter)
          : Number.isFinite(rawOffset) && rawOffset > 0
            ? Math.floor(rawOffset)
            : 0;

        interface CandidateMatch {
          name: string;
          source: "builtin" | "mcp";
          serverName?: string;
          description: string;
          parameters: Record<string, unknown>;
          score: number;
        }

        const scoreEntry = (name: string, description: string, schemaJson: string): number => {
          if (terms.length === 0) return 1;
          const lowerName = name.toLowerCase();
          const lowerDesc = description.toLowerCase();
          const lowerSchema = schemaJson.toLowerCase();
          let score = 0;
          for (const term of terms) {
            if (lowerName === term) score += 10;
            else if (lowerName.includes(term)) score += 5;
            if (lowerDesc.includes(term)) score += 3;
            if (lowerSchema.includes(term)) score += 1;
          }
          return score;
        };

        const matches: CandidateMatch[] = [];

        if (sourceFilter === "all" || sourceFilter === "builtin") {
          for (const tool of this.#builtins.values()) {
            if (!this.#isToolAvailableForAgent(tool, ctx.agent)) continue;
            const schemaStr = JSON.stringify(tool.parameters);
            const score = scoreEntry(tool.name, tool.description, schemaStr);
            if (score > 0) {
              matches.push({
                name: tool.name,
                source: "builtin",
                description: tool.description,
                parameters: tool.parameters,
                score,
              });
            }
          }
        }

        if (sourceFilter === "all" || sourceFilter === "mcp") {
          for (const [alias, target] of this.#listConnectedMcpTargets()) {
            if (!this.#isMcpTargetAvailableForAgent(alias, target, ctx.agent)) continue;
            if (!this.#checkMcpAliasGovernance(alias, ctx.agent.id).allowed) continue;
            const fullDesc = `[MCP: ${target.server.name}] ${target.description}`.trim();
            const schemaStr = JSON.stringify(target.inputSchema);
            const score = scoreEntry(alias, fullDesc, schemaStr);
            if (score > 0) {
              matches.push({
                name: alias,
                source: "mcp",
                serverName: target.server.name,
                description: fullDesc,
                parameters: target.inputSchema,
                score,
              });
            }
          }
        }

        matches.sort(
          (a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.source.localeCompare(b.source),
        );
        const selectedMatches = matches.slice(effectiveOffset, effectiveOffset + limit);
        if (terms.length > 0) {
          for (const item of selectedMatches) {
            this.unlockToolForScope(ctx.agent.id, ctx.threadId, item.name);
          }
        }
        const selected = selectedMatches.map(({ score: _score, ...rest }) => rest);
        const nextIdx = effectiveOffset + selected.length;
        const hasMore = nextIdx < matches.length;
        const nextOffset = hasMore ? nextIdx : null;
        const nextCursor = hasMore ? encodeCursor(nextIdx, rawQuery, sourceFilter) : null;

        return JSON.stringify(
          {
            query: rawQuery,
            source: sourceFilter,
            totalMatches: matches.length,
            returnedCount: selected.length,
            offset: effectiveOffset,
            limit,
            maxLimit: MAX_TOOL_SEARCH_LIMIT,
            hasMore,
            nextOffset,
            nextCursor,
            usageNote:
              "Results are paginated (max 50 per page); pass `cursor: nextCursor` or `offset: nextOffset` to fetch additional pages. If a discovered MCP tool is not directly callable in your active tool list, call it using `call_mcp_tool` with `{ toolName, arguments }`.",
            tools: selected,
          },
          null,
          2,
        );
      },
    };
  }

  #resolveMcpTargetByQuery(
    rawToolName: string,
    serverNameHint?: string,
  ): { alias: string; target: DynamicMcpTarget } | null {
    const cleaned = rawToolName
      .trim()
      .replace(/^mcp_sapbot_/i, "")
      .trim();
    if (!cleaned) return null;

    const targets = this.#listConnectedMcpTargets();
    const direct = targets.get(cleaned);
    if (direct) {
      return { alias: cleaned, target: direct };
    }

    const normalizedQuery = cleaned.toLowerCase().replace(/-/g, "_");
    const serverFilter = serverNameHint?.trim().toLowerCase() ?? "";
    const serverSlugFilter = serverFilter ? slugPart(serverFilter) : "";

    for (const [alias, target] of targets.entries()) {
      if (serverFilter) {
        const srvName = target.server.name.toLowerCase();
        const srvSlug = slugPart(target.server.name);
        if (!srvName.includes(serverFilter) && srvSlug !== serverSlugFilter) {
          continue;
        }
      }
      const normalizedAlias = alias.toLowerCase().replace(/-/g, "_");
      const normalizedTargetTool = target.toolName.toLowerCase().replace(/-/g, "_");
      if (
        normalizedAlias === normalizedQuery ||
        normalizedTargetTool === normalizedQuery ||
        slugPart(target.toolName) === normalizedQuery
      ) {
        return { alias, target };
      }
    }
    return null;
  }

  async #executeMcpTarget(
    alias: string,
    mcpTarget: DynamicMcpTarget,
    rawParsedArgs: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<{ content: string; isError: boolean }> {
    const gov = this.#checkMcpAliasGovernance(alias, ctx.agent.id);
    if (!gov.allowed) {
      return {
        content: gov.reason ?? `MCP tool "${alias}" is blocked by catalog governance.`,
        isError: true,
      };
    }
    let coercedArgs = rawParsedArgs;
    try {
      const args = coerceToolArgsToSchema(rawParsedArgs, mcpTarget.inputSchema);
      coercedArgs = args;
      const risk = isReadOnlyMcpToolName(alias) ? "read" : "external";
      await this.#enforcePermissionGate(
        {
          name: alias,
          description: mcpTarget.description,
          risk,
          parameters: mcpTarget.inputSchema,
          execute: async () => "",
        },
        args,
        ctx,
        mcpTarget.server.name,
      );
      let mcpResult = await this.#deps.mcpManager.callTool(
        mcpTarget.server,
        mcpTarget.toolName,
        JSON.stringify(args),
        ctx.signal,
      );
      if (
        mcpResult.isError &&
        mcpTarget.server.transport === "http" &&
        isMcpAuthRequiredError(mcpResult.content) &&
        isInteractiveOwnerSession(ctx)
      ) {
        const refreshedServer = await promptInlineMcpAuthForServer({
          deps: this.#deps,
          ctx,
          server: mcpTarget.server,
          reason: `MCP tool "${mcpTarget.toolName}" on "${mcpTarget.server.name}" requires authentication before running.`,
        });
        const retryServer = this.#deps.db.getMcpServer(mcpTarget.server.id) ?? refreshedServer;
        mcpResult = await this.#deps.mcpManager.callTool(
          retryServer,
          mcpTarget.toolName,
          JSON.stringify(args),
          ctx.signal,
        );
      }
      if (!mcpResult.isError && mcpResult.content) {
        const screened = screenUntrustedExternalContent(mcpResult.content, {
          source: alias,
        });
        if (screened.flagged) {
          this.#deps.db.appendAuditLog({
            actor: ctx.agent.name,
            category: "security",
            action: "External Prompt-Injection Screen",
            detail: `Flagged ${alias} output (${screened.findings.join(", ")})`,
          });
        }
        return {
          ...mcpResult,
          content: screened.flagged ? screened.wrappedText : screened.sanitizedText,
        };
      }
      return mcpResult;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        mcpTarget.server.transport === "http" &&
        isMcpAuthRequiredError(msg) &&
        isInteractiveOwnerSession(ctx)
      ) {
        try {
          const refreshedServer = await promptInlineMcpAuthForServer({
            deps: this.#deps,
            ctx,
            server: mcpTarget.server,
            reason: `MCP tool "${mcpTarget.toolName}" on "${mcpTarget.server.name}" requires authentication before running.`,
          });
          const retryServer = this.#deps.db.getMcpServer(mcpTarget.server.id) ?? refreshedServer;
          return await this.#deps.mcpManager.callTool(
            retryServer,
            mcpTarget.toolName,
            JSON.stringify(coercedArgs ?? {}),
            ctx.signal,
          );
        } catch (authErr) {
          return {
            content: authErr instanceof Error ? authErr.message : String(authErr),
            isError: true,
          };
        }
      }
      return {
        content: msg,
        isError: true,
      };
    }
  }

  #createCallMcpToolBuiltin(): BuiltinTool {
    return {
      name: "call_mcp_tool",
      description:
        "Invoke any enabled MCP server tool dynamically by tool name (such as an alias returned by tool_search like mcp__notion_workspace__notion_fetch, or a tool name like notion-fetch with optional serverName). Enforces the exact same SapBot runtime policy and approval gates as direct MCP calls.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          toolName: {
            type: "string",
            description:
              "MCP tool alias (e.g. mcp__notion_workspace__notion_fetch) or raw MCP tool name (e.g. notion-fetch)",
          },
          serverName: {
            type: "string",
            description: "Optional MCP server name filter when passing a raw tool name",
          },
          arguments: {
            type: "object",
            description: "Arguments object matching the MCP tool input schema",
          },
        },
        required: ["toolName"],
      },
      execute: async (args, ctx) => {
        const requestedName = String(args.toolName ?? args.name ?? "").trim();
        if (!requestedName) {
          throw new Error("toolName is required.");
        }
        const serverHint = typeof args.serverName === "string" ? args.serverName : undefined;
        const resolved = this.#resolveMcpTargetByQuery(requestedName, serverHint);
        if (!resolved) {
          const directBuiltin = this.#builtins.get(requestedName);
          if (directBuiltin && this.#isToolAvailableForAgent(directBuiltin, ctx.agent)) {
            this.unlockToolForScope(ctx.agent.id, ctx.threadId, directBuiltin.name);
            throw new Error(
              `Tool "${directBuiltin.name}" is a SapBot builtin tool, not an external MCP tool. Invoke "${directBuiltin.name}" directly instead of call_mcp_tool.`,
            );
          }
          throw new Error(
            `Unknown or disabled MCP tool "${requestedName}". Call tool_search to inspect available MCP tools.`,
          );
        }
        const innerArgs =
          args.arguments && typeof args.arguments === "object" && !Array.isArray(args.arguments)
            ? (args.arguments as Record<string, unknown>)
            : {};
        const result = await this.#executeMcpTarget(resolved.alias, resolved.target, innerArgs, ctx);
        if (result.isError) {
          throw new Error(result.content);
        }
        return result.content;
      },
    };
  }

  #createExecuteCodeBuiltin(): BuiltinTool {
    const allowedList = Array.from(EXECUTE_CODE_ALLOWED_TOOLS).join(", ");
    return {
      name: "execute_code",
      description: `Run a single-turn sandboxed JavaScript batch script (QuickJS WASM) to chain up to 50 read/search/data/notepad tool calls locally without multi-turn LLM round-trips. Helpers: readFile(path, offset?, limit?), listFiles(path?), grepSearch(pattern, path?), memorySearch(query, limit?), historySearch(query, limit?), listTables(), queryData(sql, params?), webSearch(query, maxResults?), callTool(name, args), log(...args), jsonParse(raw, fallback). Allowed tools: ${allowedList}. Return a JSON-serializable value (or set globalThis.__result).`,
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          code: {
            type: "string",
            description: "JavaScript code to run in the QuickJS sandbox.",
          },
          timeoutMs: {
            type: "number",
            description: "Optional execution timeout in ms (100-30000, default 15000).",
          },
          maxToolCalls: {
            type: "number",
            description: "Optional max nested tool calls allowed in this script (1-50, default 50).",
          },
        },
        required: ["code"],
      },
      execute: async (args, ctx) => {
        const code = typeof args.code === "string" ? args.code : String(args.code ?? "");
        const timeoutMs = typeof args.timeoutMs === "number" ? args.timeoutMs : undefined;
        const maxToolCalls = typeof args.maxToolCalls === "number" ? args.maxToolCalls : undefined;
        const result = await runSandboxedCodeExecution(
          code,
          async (nestedName, nestedArgs) => {
            if (ctx.signal?.aborted) {
              throw new Error("Execution aborted.");
            }
            return await this.executeTool(nestedName, nestedArgs, ctx);
          },
          { timeoutMs, maxToolCalls, signal: ctx.signal },
        );
        return JSON.stringify(result, null, 2);
      },
    };
  }

  async executeTool(
    toolName: string,
    rawArgs: Record<string, unknown> | string,
    ctx: ToolExecutionContext,
  ): Promise<{ content: string; isError: boolean }> {
    const parsedArgs = parseAndRepairToolArgsJson(rawArgs);
    if (!parsedArgs.ok) {
      return {
        content: parsedArgs.error,
        isError: true,
      };
    }
    const rawParsedArgs = parsedArgs.value;
    if (!this.#builtins.has(toolName)) {
      const gov = this.#checkMcpAliasGovernance(toolName, ctx.agent.id);
      if (!gov.allowed) {
        return {
          content: gov.reason ?? `MCP tool "${toolName}" is blocked by catalog governance.`,
          isError: true,
        };
      }
    }

    const hookStartMs = Date.now();
    let effectiveRawArgs = rawParsedArgs;
    if (this.#deps.hooks) {
      const beforeHook = await this.#deps.hooks.runBeforeTool({
        agentId: ctx.agent.id,
        threadId: ctx.threadId,
        toolName,
        args: effectiveRawArgs,
      });
      if (beforeHook.blocked) {
        return {
          content: beforeHook.reason ?? `Tool "${toolName}" was blocked by plugin hook.`,
          isError: true,
        };
      }
      effectiveRawArgs = beforeHook.args;
    }

    const runAfterHook = async (res: { content: string; isError: boolean }) => {
      if (!this.#deps.hooks) return res;
      const transformed = await this.#deps.hooks.runAfterTool({
        agentId: ctx.agent.id,
        threadId: ctx.threadId,
        toolName,
        args: effectiveRawArgs,
        output: res.content,
        durationMs: Math.max(0, Date.now() - hookStartMs),
        isError: res.isError,
      });
      return { content: transformed, isError: res.isError };
    };

    const builtin = this.#builtins.get(toolName);
    if (builtin) {
      try {
        const args = coerceToolArgsToSchema(effectiveRawArgs, builtin.parameters);
        await this.#enforcePermissionGate(builtin, args, ctx);
        if (MUTATING_WORKSPACE_CHECKPOINT_TOOLS.has(builtin.name) && this.#deps.checkpoints) {
          const snapshotRoot = ctx.agent.workspacePath?.trim() || this.#deps.workspaceManager.sharedRoot;
          await this.#deps.checkpoints.ensurePreTurnSnapshot(ctx.runKey ?? ctx.messageId, snapshotRoot);
        }
        const output = await builtin.execute(args, ctx);
        let finalOutput = output;
        if (builtin.name !== "call_mcp_tool" && isUntrustedExternalToolName(builtin.name) && output) {
          const screened = screenUntrustedExternalContent(output, {
            source: builtin.name,
          });
          if (screened.flagged) {
            this.#deps.db.appendAuditLog({
              actor: ctx.agent.name,
              category: "security",
              action: "External Prompt-Injection Screen",
              detail: `Flagged ${builtin.name} output (${screened.findings.join(", ")})`,
            });
          }
          finalOutput = screened.flagged ? screened.wrappedText : screened.sanitizedText;
        }
        return await runAfterHook({ content: finalOutput, isError: false });
      } catch (err) {
        return await runAfterHook({
          content: err instanceof Error ? err.message : String(err),
          isError: true,
        });
      }
    }

    const mcpTarget = this.#listConnectedMcpTargets().get(toolName);
    if (mcpTarget) {
      const mcpResult = await this.#executeMcpTarget(toolName, mcpTarget, effectiveRawArgs, ctx);
      return await runAfterHook(mcpResult);
    }

    return { content: `Unknown tool: ${toolName}`, isError: true };
  }

  #isMcpTargetAvailableForAgent(alias: string, target: DynamicMcpTarget, agent: Agent): boolean {
    const evalRes = evaluateAgentRuntimePolicy({
      agent,
      toolName: alias,
      toolRisk: isReadOnlyMcpToolName(alias) ? "read" : "external",
      hostMode: this.#deps.hostMode,
      mcpServerName: target.server.name,
      skipCategoryCheckForSchema: true,
    });
    return evalRes.allowed;
  }

  #isToolAvailableForAgent(tool: BuiltinTool, agent: Agent): boolean {
    if (tool.name === "computer_use" && !agent.computerUse) return false;
    if (tool.name === "apple_app" && process.platform !== "darwin") return false;
    if (
      (tool.name === "create_routine" ||
        tool.name === "update_routine" ||
        tool.name === "pause_routine" ||
        tool.name === "delete_routine" ||
        tool.name === "run_workflow") &&
      !agent.allowAutomation
    ) {
      return false;
    }
    const evalRes = evaluateAgentRuntimePolicy({
      agent,
      toolName: tool.name,
      toolRisk: tool.risk,
      hostMode: this.#deps.hostMode,
      skipCategoryCheckForSchema: true,
    });
    return evalRes.allowed;
  }

  /**
   * Resolves the effective permission status and rule origin for every registered
   * built-in and connected MCP tool given an agent, host mode, and runtime policy.
   */
  resolveEffectiveToolPermissions(
    agent: Agent,
    options?: { platform?: NodeJS.Platform; hostMode?: "local" | "vps" },
  ): Array<{
    name: string;
    source: "builtin" | "mcp";
    risk: BuiltinTool["risk"];
    status: "available" | "conditional" | "denied";
    ruleSource: "platform" | "capability-flag" | "host-mode" | "policy-deny" | "policy-approval" | "default";
    reason: string;
    exposedInSchema: boolean;
  }> {
    const platform = options?.platform ?? process.platform;
    const hostMode = options?.hostMode ?? this.#deps.hostMode ?? "local";
    const entries: Array<{
      name: string;
      source: "builtin" | "mcp";
      risk: BuiltinTool["risk"];
      status: "available" | "conditional" | "denied";
      ruleSource:
        | "platform"
        | "capability-flag"
        | "host-mode"
        | "policy-deny"
        | "policy-approval"
        | "default";
      reason: string;
      exposedInSchema: boolean;
    }> = [];

    for (const tool of this.#builtins.values()) {
      if (tool.name === "apple_app" && platform !== "darwin") {
        entries.push({
          name: tool.name,
          source: "builtin",
          risk: tool.risk,
          status: "denied",
          ruleSource: "platform",
          reason: "macOS-only built-in tool is hidden on non-darwin hosts.",
          exposedInSchema: false,
        });
        continue;
      }
      if (tool.name === "computer_use" && !agent.computerUse) {
        entries.push({
          name: tool.name,
          source: "builtin",
          risk: tool.risk,
          status: "denied",
          ruleSource: "capability-flag",
          reason: "Disabled because agent computerUse capability is off.",
          exposedInSchema: false,
        });
        continue;
      }
      if (
        (tool.name === "create_routine" ||
          tool.name === "update_routine" ||
          tool.name === "pause_routine" ||
          tool.name === "delete_routine" ||
          tool.name === "run_workflow") &&
        !agent.allowAutomation
      ) {
        entries.push({
          name: tool.name,
          source: "builtin",
          risk: tool.risk,
          status: "denied",
          ruleSource: "capability-flag",
          reason: "Disabled because agent allowAutomation capability is off.",
          exposedInSchema: false,
        });
        continue;
      }

      const evalRes = evaluateAgentRuntimePolicy({
        agent,
        toolName: tool.name,
        toolRisk: tool.risk,
        hostMode,
        skipCategoryCheckForSchema: false,
      });
      const schemaEval = evaluateAgentRuntimePolicy({
        agent,
        toolName: tool.name,
        toolRisk: tool.risk,
        hostMode,
        skipCategoryCheckForSchema: true,
      });

      if (!evalRes.allowed) {
        const isHostBlock =
          hostMode === "vps" && Boolean(evalRes.denialReason?.toLowerCase().includes("vps"));
        entries.push({
          name: tool.name,
          source: "builtin",
          risk: tool.risk,
          status: "denied",
          ruleSource: isHostBlock ? "host-mode" : "policy-deny",
          reason: evalRes.denialReason ?? `Blocked by ${agent.permissionMode} policy.`,
          exposedInSchema: schemaEval.allowed,
        });
      } else if (evalRes.approvalRequired) {
        entries.push({
          name: tool.name,
          source: "builtin",
          risk: tool.risk,
          status: "conditional",
          ruleSource: "policy-approval",
          reason: evalRes.approvalReason ?? `Requires Owner approval in ${agent.permissionMode} mode.`,
          exposedInSchema: schemaEval.allowed,
        });
      } else {
        entries.push({
          name: tool.name,
          source: "builtin",
          risk: tool.risk,
          status: "available",
          ruleSource: "default",
          reason: `Allowed automatically in ${agent.permissionMode} mode on ${hostMode} host.`,
          exposedInSchema: schemaEval.allowed,
        });
      }
    }

    for (const [alias, target] of this.#listConnectedMcpTargets().entries()) {
      const risk = isReadOnlyMcpToolName(alias) ? "read" : "external";
      const evalRes = evaluateAgentRuntimePolicy({
        agent,
        toolName: alias,
        toolRisk: risk,
        hostMode,
        mcpServerName: target.server.name,
        skipCategoryCheckForSchema: false,
      });
      const schemaEval = evaluateAgentRuntimePolicy({
        agent,
        toolName: alias,
        toolRisk: risk,
        hostMode,
        mcpServerName: target.server.name,
        skipCategoryCheckForSchema: true,
      });
      if (!evalRes.allowed) {
        entries.push({
          name: alias,
          source: "mcp",
          risk,
          status: "denied",
          ruleSource: "policy-deny",
          reason: evalRes.denialReason ?? `Blocked MCP tool from ${target.server.name}.`,
          exposedInSchema: schemaEval.allowed,
        });
      } else if (evalRes.approvalRequired) {
        entries.push({
          name: alias,
          source: "mcp",
          risk,
          status: "conditional",
          ruleSource: "policy-approval",
          reason: evalRes.approvalReason ?? `MCP tool requires approval in ${agent.permissionMode} mode.`,
          exposedInSchema: schemaEval.allowed,
        });
      } else {
        entries.push({
          name: alias,
          source: "mcp",
          risk,
          status: "available",
          ruleSource: "default",
          reason: `Allowed MCP tool from ${target.server.name} in ${agent.permissionMode} mode.`,
          exposedInSchema: schemaEval.allowed,
        });
      }
    }

    return entries;
  }

  async #enforcePermissionGate(
    tool: BuiltinTool,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext,
    mcpServerName?: string,
  ): Promise<void> {
    const policyEval = evaluateAgentRuntimePolicy({
      agent: ctx.agent,
      toolName: tool.name,
      toolRisk: tool.risk,
      args,
      hostMode: this.#deps.hostMode,
      mcpServerName,
    });
    if (!policyEval.allowed) {
      this.#deps.db.appendAuditLog({
        actor: ctx.agent.name,
        category: "security",
        action: "Runtime Policy Block",
        detail: policyEval.denialReason ?? `Blocked "${tool.name}" by runtime policy.`,
      });
      throw new Error(policyEval.denialReason ?? `Blocked "${tool.name}" by runtime policy.`);
    }

    if (policyEval.approvalRequired) {
      if (ctx.nonInteractive || (ctx.triggerOrigin && ctx.triggerOrigin !== "owner")) {
        const msg = `Permission denied: "${tool.name}" triggered ${policyEval.approvalReason}, which requires interactive Owner approval.`;
        recordAndEmitPermissionBlocked({
          deps: this.#deps,
          ctx,
          toolName: tool.name,
          summary: `Execute ${tool.name}`,
          reason: policyEval.approvalReason || "Requires interactive Owner approval",
          allowAlways: false,
          scopeKey: extractMcpServerPermissionScope(tool.name),
          auditCategory: "security",
          auditAction: "Mandate Gate Blocked Non-Interactive",
        });
        throw new Error(msg);
      }
      const preTier = classifyToolRiskTier({
        toolName: tool.name,
        toolRisk: tool.risk,
        args,
        mcpServerName,
      });
      const decision = await this.#deps.interactions.requestPermission({
        agentId: ctx.agent.id,
        threadId: ctx.threadId,
        ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
        messageId: ctx.messageId,
        toolName: tool.name,
        actionSummary: `[Policy Gate] ${policyEval.approvalReason}`,
        details: JSON.stringify(args, null, 2).slice(0, 600),
        allowAlways: false,
        riskTier: preTier.tier,
        actionCategories: preTier.categories,
        externalWriteTarget: preTier.externalWriteTarget,
        signal: ctx.signal,
      });
      this.#deps.db.appendAuditLog({
        actor: "Owner",
        category: "permission",
        action: decision.approved ? "Mandate Gate Approved" : "Mandate Gate Denied",
        detail: `${policyEval.approvalReason} on agent "${ctx.agent.name}"`,
      });
      if (!decision.approved) {
        throw new Error(`Permission denied by Owner for ${policyEval.approvalReason}.`);
      }
    }

    if (tool.risk === "interactive" || tool.risk === "read") return;
    // Mac Node tools, mcp_manage_connections, and Owner-gated routine mutation tools
    // enforce their own authoritative single-prompt interactive gates (never bypassed by Turbo).
    if (
      tool.name.startsWith("mac_node_") ||
      tool.name === "mcp_manage_connections" ||
      tool.name === "update_routine" ||
      tool.name === "pause_routine" ||
      tool.name === "delete_routine"
    ) {
      return;
    }

    let dangerousReason: string | null = null;
    let inspectCwd: string | undefined;
    if (tool.name === "run_command") {
      const session =
        args.resetSession === true
          ? null
          : this.#shellSessions.getSession(ctx.agent.id, ctx.threadId, ctx.agent.workspacePath);
      const baseSessionCwd = session ? session.cwd : ctx.agent.workspacePath;
      const rawCwdArg = typeof args.cwd === "string" ? args.cwd.trim() : "";
      inspectCwd =
        rawCwdArg && rawCwdArg !== "."
          ? rawCwdArg.startsWith("/") || rawCwdArg.startsWith("~/")
            ? rawCwdArg
            : `${baseSessionCwd}/${rawCwdArg}`
          : baseSessionCwd;
      const inspection = inspectShellCommand(String(args.command ?? ""), {
        agent: ctx.agent,
        sharedRoot: this.#deps.workspaceManager.sharedRoot,
        cwd: inspectCwd,
      });
      if (inspection.verdict === "blocked") {
        throw new Error(`Command blocked by safety guardrails: ${inspection.reasons.join("; ")}`);
      }
      if (inspection.verdict === "dangerous") {
        dangerousReason = inspection.reasons.join("; ");
      }
    }

    const riskClassification = classifyToolRiskTier({
      toolName: tool.name,
      toolRisk: tool.risk,
      args,
      mcpServerName,
      dangerousShellReason: dangerousReason,
    });
    const forceExternalConfirm = riskClassification.requiresExplicitExternalWriteConfirmation;

    const mode = ctx.agent.permissionMode;
    const turboActive = isTurboModeActive(mode, ctx.serverSettings?.globalTurboModeEnabled);
    if (turboActive) return;
    if (mode === "full-access" && !dangerousReason && !forceExternalConfirm) return;
    if (mode === "workspace-only" && tool.risk === "write" && !dangerousReason && !forceExternalConfirm) {
      return;
    }
    if (
      mode === "workspace-only" &&
      (tool.name === "web_search" || tool.name === "fetch_url" || tool.name === "deep_research") &&
      !dangerousReason
    ) {
      return;
    }
    if (
      mode === "workspace-only" &&
      tool.name === "run_command" &&
      !dangerousReason &&
      isReadOnlySafeShellCommand(String(args.command ?? ""), {
        allowWorkspaceChecks: true,
        cwd: inspectCwd ?? ctx.agent.workspacePath,
        workspaceRoots: [
          ctx.agent.workspacePath,
          this.#deps.workspaceManager.sharedRoot,
          ...ctx.agent.allowedFolders,
        ],
      })
    ) {
      return;
    }
    if (
      mode === "workspace-only" &&
      tool.name.startsWith("mcp__") &&
      isReadOnlyMcpToolName(tool.name) &&
      !dangerousReason
    ) {
      return;
    }

    const scopeKey = extractMcpServerPermissionScope(tool.name);
    const allowAlways =
      !dangerousReason &&
      !forceExternalConfirm &&
      tool.name !== "mac_node_shell" &&
      tool.name !== "create_agent" &&
      tool.name !== "save_api_key";
    if (
      allowAlways &&
      (this.#deps.db.hasAgentToolPermission(ctx.agent.id, tool.name) ||
        (scopeKey && this.#deps.db.hasAgentToolPermission(ctx.agent.id, scopeKey)))
    ) {
      return;
    }

    const preview = dangerousReason
      ? `⚠️ ${dangerousReason}\n\n${JSON.stringify(args, null, 2).slice(0, 600)}`
      : JSON.stringify(args, null, 2).slice(0, 600);
    const summary =
      tool.name === "run_command"
        ? dangerousReason
          ? `[High-Risk Command] ${String(args.command ?? "")}`
          : `Run command: ${String(args.command ?? "")}`
        : tool.name === "create_agent"
          ? `Create agent "${String(args.name ?? "")}" (${String(args.permissionMode ?? "workspace-only")})`
          : tool.name === "create_routine"
            ? args.targetAgentId
              ? `Create routine "${String(args.name ?? "")}" for "${String(args.targetAgentId)}"`
              : `Create routine "${String(args.name ?? "")}"`
            : tool.name === "gmail_send"
              ? `Send Gmail to "${String(args.to ?? "")}" (${String(args.subject ?? "no subject")})`
              : tool.name === "linkedin_create_post"
                ? `Publish LinkedIn post (${String(args.visibility ?? "PUBLIC")})`
                : tool.name === "linkedin_delete_post"
                  ? `Delete LinkedIn post ${String(args.postUrn ?? "")}`
                  : tool.name === "gcal_create_event"
                    ? `Create Google Calendar event "${String(args.summary ?? "")}"`
                    : `Execute ${tool.name}`;

    if (ctx.nonInteractive) {
      const blockedReason = dangerousReason
        ? dangerousReason
        : forceExternalConfirm && riskClassification.externalWriteTarget
          ? riskClassification.externalWriteTarget
          : "Requires interactive Owner approval";
      recordAndEmitPermissionBlocked({
        deps: this.#deps,
        ctx,
        toolName: tool.name,
        summary,
        reason: blockedReason,
        allowAlways,
        scopeKey,
      });
      throw new Error(
        `Permission denied: tool "${tool.name}" requires interactive approval${dangerousReason ? ` (${dangerousReason})` : forceExternalConfirm && riskClassification.externalWriteTarget ? ` (${riskClassification.externalWriteTarget})` : ""}, which is unavailable in non-interactive execution.`,
      );
    }

    const decision = await this.#deps.interactions.requestPermission({
      agentId: ctx.agent.id,
      threadId: ctx.threadId,
      ...(ctx.channelId ? { channelId: ctx.channelId } : {}),
      messageId: ctx.messageId,
      toolName: tool.name,
      actionSummary: summary,
      details: preview,
      allowAlways,
      riskTier: riskClassification.tier,
      actionCategories: riskClassification.categories,
      externalWriteTarget: riskClassification.externalWriteTarget,
      signal: ctx.signal,
    });

    if (!decision.approved) {
      throw new Error(`Permission denied by user for tool "${tool.name}".`);
    }
    if (allowAlways && decision.alwaysAllow) {
      this.#deps.db.grantAgentToolPermission(ctx.agent.id, tool.name);
      if (scopeKey) {
        this.#deps.db.grantAgentToolPermission(ctx.agent.id, scopeKey);
      }
    }
  }

  #listConnectedMcpTargets(): Map<string, DynamicMcpTarget> {
    const map = new Map<string, DynamicMcpTarget>();
    for (const srv of this.#deps.db.listMcpServers()) {
      if (!srv.enabled) continue;
      const srvSlug = slugPart(srv.name);
      for (const tool of srv.tools) {
        if (tool.enabled === false) continue;
        const baseAlias = `mcp__${srvSlug}__${slugPart(tool.name)}`.slice(0, 64);
        let alias = baseAlias;
        let suffix = 2;
        while (map.has(alias)) {
          const tag = `_${suffix}`;
          alias = `${baseAlias.slice(0, 64 - tag.length)}${tag}`;
          suffix += 1;
        }
        let parsedSchema: Record<string, unknown> = { type: "object", properties: {} };
        try {
          const parsed: unknown = JSON.parse(tool.inputSchemaJson || "{}");
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            parsedSchema = parsed as Record<string, unknown>;
          }
        } catch {
          // Use fallback object schema
        }
        map.set(alias, {
          server: srv,
          toolName: tool.name,
          description: tool.description,
          inputSchema: parsedSchema,
        });
      }
    }
    return map;
  }

  listAuthorizedMcpToolSpecs(
    agent: Agent,
    options?: { threadId?: string; deferMcpThreshold?: number },
  ): McpToolSpec[] {
    return this.listMcpToolSpecs(agent, options).filter(
      (spec) => this.#builtins.has(spec.name) || this.#checkMcpAliasGovernance(spec.name, agent.id).allowed,
    );
  }

  #filterSpecsByCatalogGovernance(specs: OpenAiToolSpec[], agentId: string): OpenAiToolSpec[] {
    return specs.filter(
      (spec) =>
        !spec.function.name.startsWith("mcp__") ||
        this.#checkMcpAliasGovernance(spec.function.name, agentId).allowed,
    );
  }

  #checkMcpAliasGovernance(alias: string, agentId: string): { allowed: boolean; reason?: string } {
    const target = this.#listConnectedMcpTargets().get(alias);
    if (!target) return { allowed: true };
    return this.#deps.db.isCapabilityAllowedForAgent("mcp", target.server.id, agentId);
  }
}
