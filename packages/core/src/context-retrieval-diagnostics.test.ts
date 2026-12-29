import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  reindexKnowledgeBase,
  SapBotDatabase,
  SapBotOrchestrator,
  searchKnowledgeBaseWithDiagnostics,
  WorkspaceManager,
} from "./index.js";
import { selectRelevantMemoriesWithReport } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function createOrchestratorHarness() {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-ctx-diag-")));
  tempDirs.push(dir);
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: ws,
    mode: "local",
    routinePollMs: 0,
  });
  return { dir, ws, db, orchestrator };
}

function hasLoneSurrogate(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next < 0xdc00 || next > 0xdfff) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Context retrieval, pagination, search diagnostics, and active-memory isolation", () => {
  it("history_read preserves compact previews, reports truncation metadata, handles 1199/1200/1201 and boundary emojis, supports lossless continuation, and blocks cross-thread access", async () => {
    const { db, orchestrator } = createOrchestratorHarness();
    try {
      const agentA = orchestrator.createAgent({
        name: "AgentA",
        role: "Analyst",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "turbo",
      });
      const agentB = orchestrator.createAgent({
        name: "AgentB",
        role: "Peer",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "turbo",
      });

      const threadA = agentA.activeThreadId;
      const threadB = agentB.activeThreadId;
      assert.ok(threadA && threadB);

      const content1199 = "a".repeat(1199);
      const content1200 = "b".repeat(1200);
      const content1201 = `${"c".repeat(1200)}Z`;
      const emojiBoundary = `${"e".repeat(1199)}🚀tail-after-emoji`;
      const longDecision = `${"intro ".repeat(260)}FINAL DECISION: maintain backward compatibility across clients 🚀🔒 end-marker.`;

      const msg1199 = db.createMessage({
        threadId: threadA,
        agentId: agentA.id,
        role: "assistant",
        status: "completed",
        content: content1199,
      });
      const msg1200 = db.createMessage({
        threadId: threadA,
        agentId: agentA.id,
        role: "assistant",
        status: "completed",
        content: content1200,
      });
      const msg1201 = db.createMessage({
        threadId: threadA,
        agentId: agentA.id,
        role: "assistant",
        status: "completed",
        content: content1201,
      });
      const msgEmoji = db.createMessage({
        threadId: threadA,
        agentId: agentA.id,
        role: "assistant",
        status: "completed",
        content: emojiBoundary,
      });
      const msgDecision = db.createMessage({
        threadId: threadA,
        agentId: agentA.id,
        role: "assistant",
        status: "completed",
        content: longDecision,
      });
      const msgOtherAgent = db.createMessage({
        threadId: threadB,
        agentId: agentB.id,
        role: "assistant",
        status: "completed",
        content: "Agent B private secret message",
      });

      const ctxA = {
        agent: agentA,
        threadId: threadA,
        messageId: "msg-ctx",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Default preview read checks 1199, 1200, 1201, and emoji boundary
      const windowRes = await orchestrator.toolEngine.executeTool("history_read", { limit: 10 }, ctxA);
      assert.equal(windowRes.isError, false);
      const windowMsgs = JSON.parse(windowRes.content) as Array<{
        id: string;
        content: string;
        offset: number;
        returnedLength: number;
        totalLength: number;
        truncated: boolean;
        nextOffset: number | null;
      }>;

      const r1199 = windowMsgs.find((m) => m.id === msg1199.id);
      assert.equal(r1199?.totalLength, 1199);
      assert.equal(r1199?.truncated, false);
      assert.equal(r1199?.nextOffset, null);
      assert.equal(r1199?.content, content1199);

      const r1200 = windowMsgs.find((m) => m.id === msg1200.id);
      assert.equal(r1200?.totalLength, 1200);
      assert.equal(r1200?.truncated, false);
      assert.equal(r1200?.nextOffset, null);
      assert.equal(r1200?.content, content1200);

      const r1201 = windowMsgs.find((m) => m.id === msg1201.id);
      assert.equal(r1201?.totalLength, 1201);
      assert.equal(r1201?.truncated, true);
      assert.equal(r1201?.nextOffset, 1200);
      assert.equal(r1201?.content.length, 1200);

      const rEmoji = windowMsgs.find((m) => m.id === msgEmoji.id);
      assert.ok(rEmoji);
      assert.equal(rEmoji.truncated, true);
      assert.equal(hasLoneSurrogate(rEmoji.content), false);
      assert.equal(rEmoji.nextOffset, 1199);

      // Reassemble emoji boundary message cleanly via messageId + nextOffset
      const emojiContRes = await orchestrator.toolEngine.executeTool(
        "history_read",
        { messageId: msgEmoji.id, offset: rEmoji.nextOffset, maxChars: 1200 },
        ctxA,
      );
      assert.equal(emojiContRes.isError, false);
      const emojiCont = JSON.parse(emojiContRes.content) as {
        content: string;
        truncated: boolean;
        nextOffset: number | null;
      };
      assert.equal(hasLoneSurrogate(emojiCont.content), false);
      assert.equal(emojiCont.truncated, false);
      assert.equal(emojiCont.nextOffset, null);
      assert.equal(rEmoji.content + emojiCont.content, emojiBoundary);

      // 2. Search phrase at end of long message -> history_read continuation retrieves it without loss or duplication
      const searchRes = await orchestrator.toolEngine.executeTool(
        "history_search",
        { query: "backward compatibility" },
        ctxA,
      );
      assert.equal(searchRes.isError, false);
      const searchHits = JSON.parse(searchRes.content) as Array<{ messageId: string }>;
      assert.equal(searchHits[0]?.messageId, msgDecision.id);

      let reassembled = "";
      let nextOffset: number | null = 0;
      let loops = 0;
      while (nextOffset !== null && loops < 10) {
        const chunkOut = await orchestrator.toolEngine.executeTool(
          "history_read",
          { messageId: msgDecision.id, offset: nextOffset, maxChars: 500 },
          ctxA,
        );
        assert.equal(chunkOut.isError, false);
        const chunk = JSON.parse(chunkOut.content) as {
          content: string;
          nextOffset: number | null;
          totalLength: number;
        };
        assert.equal(hasLoneSurrogate(chunk.content), false);
        assert.equal(chunk.totalLength, longDecision.length);
        reassembled += chunk.content;
        nextOffset = chunk.nextOffset;
        loops += 1;
      }
      assert.equal(reassembled, longDecision);
      assert.ok(reassembled.includes("backward compatibility"));

      // 3. Cross-agent thread and message access must remain strictly blocked
      const crossThreadRes = await orchestrator.toolEngine.executeTool(
        "history_read",
        { threadId: threadB },
        ctxA,
      );
      assert.equal(crossThreadRes.isError, true);
      assert.match(crossThreadRes.content, /Access denied/i);

      const crossMsgRes = await orchestrator.toolEngine.executeTool(
        "history_read",
        { messageId: msgOtherAgent.id },
        ctxA,
      );
      assert.equal(crossMsgRes.isError, true);
      assert.match(crossMsgRes.content, /not found/i);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("tool_search paginates catalogs >50 via cursor and offset without duplicates, filters permissions before counting, and never unlocks tools on blank browse", async () => {
    const { db, orchestrator } = createOrchestratorHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "BrowserAgent",
        role: "Operator",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });

      // Add 60 allowed MCP tools and 10 governance-denied MCP tools
      const allowedSrv = db.createMcpServer({
        name: "CatalogAllowed",
        transport: "stdio",
        command: "npx",
        args: ["allowed"],
        env: {},
        headers: {},
        enabled: true,
      });
      db.updateMcpServerProbe(
        allowedSrv.id,
        "connected",
        Array.from({ length: 60 }, (_, idx) => ({
          name: `allowed_op_${String(idx + 1).padStart(2, "0")}`,
          description: `Allowed catalog operation ${idx + 1}`,
          inputSchemaJson: '{"type":"object","properties":{}}',
        })),
        null,
      );

      const deniedSrv = db.createMcpServer({
        name: "CatalogDenied",
        transport: "stdio",
        command: "npx",
        args: ["denied"],
        env: {},
        headers: {},
        enabled: true,
      });
      db.updateMcpServerProbe(
        deniedSrv.id,
        "connected",
        Array.from({ length: 10 }, (_, idx) => ({
          name: `denied_op_${idx + 1}`,
          description: `Denied catalog operation ${idx + 1}`,
          inputSchemaJson: '{"type":"object","properties":{}}',
        })),
        null,
      );
      db.upsertCapabilityGovernance({
        kind: "mcp",
        key: deniedSrv.id,
        name: "CatalogDenied",
        enabled: true,
        allowedAgentIds: ["another-agent-only"],
      });

      const ctx = {
        agent,
        threadId: agent.activeThreadId ?? "thr-tool-search",
        messageId: "msg-tool-search",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Verify schema hint reflects pagination instead of claiming empty query lists all
      const searchToolSpec = orchestrator.toolEngine
        .listOpenAiToolSpecs(agent, { threadId: ctx.threadId })
        .find((t) => t.function.name === "tool_search");
      const queryParamDesc = String(
        (searchToolSpec?.function.parameters as { properties?: { query?: { description?: string } } })
          ?.properties?.query?.description ?? "",
      );
      assert.equal(queryParamDesc.toLowerCase().includes("leave empty to list all"), false);
      assert.ok(queryParamDesc.toLowerCase().includes("paginated"));

      // 2. Paginate through ALL tools with limit: 300 (capped at 50) using nextCursor
      const seenNames = new Set<string>();
      let cursor: string | null = null;
      let expectedTotal = -1;
      let pageCount = 0;

      while (pageCount < 20) {
        const res = await orchestrator.toolEngine.executeTool(
          "tool_search",
          {
            query: "",
            source: "all",
            limit: 300,
            ...(cursor ? { cursor } : {}),
          },
          ctx,
        );
        assert.equal(res.isError, false);
        const page = JSON.parse(res.content) as {
          totalMatches: number;
          returnedCount: number;
          limit: number;
          maxLimit: number;
          hasMore: boolean;
          nextOffset: number | null;
          nextCursor: string | null;
          tools: Array<{ name: string }>;
        };
        assert.equal(page.maxLimit, 50);
        assert.equal(page.limit, 50);
        assert.ok(page.returnedCount <= 50);
        if (expectedTotal === -1) {
          expectedTotal = page.totalMatches;
          assert.ok(expectedTotal > 100, `Expected >100 total tools, got ${expectedTotal}`);
        } else {
          assert.equal(page.totalMatches, expectedTotal);
        }
        for (const item of page.tools) {
          assert.equal(seenNames.has(item.name), false, `Duplicate tool across pages: ${item.name}`);
          assert.equal(item.name.startsWith("mcp__catalogdenied__"), false, "Denied MCP leaked into page");
          seenNames.add(item.name);
        }
        pageCount += 1;
        if (!page.hasMore) {
          assert.equal(page.nextCursor, null);
          assert.equal(page.nextOffset, null);
          break;
        }
        assert.ok(page.nextCursor);
        cursor = page.nextCursor;
      }

      assert.equal(seenNames.size, expectedTotal);
      assert.ok(pageCount >= 3);

      // 3. Permission filter counted BEFORE totalMatches (MCP source must report exactly 60, excluding 10 denied)
      const mcpPage1 = JSON.parse(
        (
          await orchestrator.toolEngine.executeTool(
            "tool_search",
            { query: "", source: "mcp", limit: 50, offset: 0 },
            ctx,
          )
        ).content,
      ) as { totalMatches: number; returnedCount: number; hasMore: boolean; nextOffset: number | null };
      assert.equal(mcpPage1.totalMatches, 60);
      assert.equal(mcpPage1.returnedCount, 50);
      assert.equal(mcpPage1.hasMore, true);
      assert.equal(mcpPage1.nextOffset, 50);

      const mcpPage2 = JSON.parse(
        (
          await orchestrator.toolEngine.executeTool(
            "tool_search",
            { query: "", source: "mcp", limit: 50, offset: 50 },
            ctx,
          )
        ).content,
      ) as { totalMatches: number; returnedCount: number; hasMore: boolean; nextOffset: number | null };
      assert.equal(mcpPage2.totalMatches, 60);
      assert.equal(mcpPage2.returnedCount, 10);
      assert.equal(mcpPage2.hasMore, false);
      assert.equal(mcpPage2.nextOffset, null);

      // 4. Browsing pages with empty query must NEVER unlock deferred or denied tools
      assert.equal(
        orchestrator.toolEngine.isToolUnlockedForScope(agent.id, ctx.threadId, "execute_data"),
        false,
      );
      assert.equal(
        orchestrator.toolEngine.isToolUnlockedForScope(
          agent.id,
          ctx.threadId,
          "mcp__catalogallowed__allowed_op_01",
        ),
        false,
      );
      assert.equal(
        orchestrator.toolEngine.isToolUnlockedForScope(
          agent.id,
          ctx.threadId,
          "mcp__catalogdenied__denied_op_1",
        ),
        false,
      );

      // 5. Cursor bound to query/source rejects mismatched query
      const firstPage = JSON.parse(
        (
          await orchestrator.toolEngine.executeTool(
            "tool_search",
            { query: "", source: "mcp", limit: 10 },
            ctx,
          )
        ).content,
      ) as { nextCursor: string };
      const mismatchRes = await orchestrator.toolEngine.executeTool(
        "tool_search",
        { query: "allowed", source: "mcp", cursor: firstPage.nextCursor },
        ctx,
      );
      assert.equal(mismatchRes.isError, true);
      assert.match(mismatchRes.content, /cursor/i);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("knowledge_search diagnoses unindexed sources, stale/modified files with autoIndex=false without mutating index, and clean empty queries", async () => {
    const { dir, db, ws, orchestrator } = createOrchestratorHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "KnowledgeAgent",
        role: "Researcher",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "turbo",
      });
      const ctx = {
        agent,
        threadId: agent.activeThreadId ?? "thr-kb",
        messageId: "msg-kb",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Unconfigured Obsidian vault reports status === "unconfigured"
      const unconf = await searchKnowledgeBaseWithDiagnostics({
        db,
        workspaceManager: ws,
        query: "SAPBRAIN-CEK-2712",
        sourceKind: "obsidian",
        autoIndex: false,
      });
      assert.equal(unconf.hits.length, 0);
      assert.equal(unconf.diagnostics.status, "unconfigured");

      // 2. Configure synthetic vault with INDEX.md, search with autoIndex=false BEFORE indexing
      const vaultDir = path.join(dir, "vault");
      mkdirSync(vaultDir, { recursive: true });
      const indexFile = path.join(vaultDir, "INDEX.md");
      writeFileSync(indexFile, "# Vault Index\nInitial baseline content for Bank Ide.\n");
      db.saveKnowledgeSyncConfig({ ...db.getKnowledgeSyncConfig(), obsidianVaultPath: vaultDir });

      const preIndex = await searchKnowledgeBaseWithDiagnostics({
        db,
        workspaceManager: ws,
        query: "Bank Ide",
        sourceKind: "obsidian",
        autoIndex: false,
      });
      assert.equal(preIndex.hits.length, 0);
      assert.equal(preIndex.diagnostics.status, "unindexed_sources");
      assert.equal(preIndex.diagnostics.unindexedFileCount, 1);
      assert.equal(preIndex.diagnostics.reindexed, false);
      assert.equal(db.knowledgeRag.listDocuments("obsidian").length, 0);

      // 3. Index explicitly, verify normal hit and legitimate empty control
      await reindexKnowledgeBase({ db, workspaceManager: ws });
      const freshHit = await searchKnowledgeBaseWithDiagnostics({
        db,
        workspaceManager: ws,
        query: "Bank Ide",
        sourceKind: "obsidian",
        autoIndex: false,
      });
      assert.equal(freshHit.hits.length, 1);
      assert.equal(freshHit.diagnostics.status, "ok");

      const legitEmpty = await searchKnowledgeBaseWithDiagnostics({
        db,
        workspaceManager: ws,
        query: "ZZZ888888",
        sourceKind: "obsidian",
        autoIndex: false,
      });
      assert.equal(legitEmpty.hits.length, 0);
      assert.equal(legitEmpty.diagnostics.status, "empty");
      assert.equal(legitEmpty.localScanHits.length, 0);
      assert.equal(legitEmpty.diagnostics.localScanHitCount, 0);

      // 4. Modify INDEX.md on disk (adding line-30 marker), search with autoIndex=false
      const updatedBody = [
        "# Vault Index",
        "Initial baseline content for Bank Ide.",
        ...Array.from({ length: 27 }, (_, i) => `Line ${i + 3}`),
        "Marker on line 30: SAPBRAIN-CEK-2712.",
      ].join("\n");
      writeFileSync(indexFile, updatedBody);
      const future = new Date(Date.now() + 5_000);
      utimesSync(indexFile, future, future);

      const staleToolRes = await orchestrator.toolEngine.executeTool(
        "knowledge_search",
        { query: "SAPBRAIN-CEK-2712", sourceKind: "obsidian", autoIndex: false },
        ctx,
      );
      assert.equal(staleToolRes.isError, false);
      const staleParsed = JSON.parse(staleToolRes.content) as {
        hitCount: number;
        localScanHits: Array<{ excerpt: string }>;
        diagnostics: {
          status: string;
          staleDocumentCount: number;
          reindexed: boolean;
          localScanPerformed: boolean;
          localScanHitCount: number;
          hint?: string;
        };
      };
      assert.equal(staleParsed.hitCount, 0);
      assert.equal(staleParsed.diagnostics.status, "stale_index");
      assert.equal(staleParsed.diagnostics.staleDocumentCount, 1);
      assert.equal(staleParsed.diagnostics.reindexed, false);
      assert.equal(staleParsed.diagnostics.localScanPerformed, true);
      assert.ok(staleParsed.diagnostics.localScanHitCount >= 1);
      assert.ok(staleParsed.localScanHits.some((hit) => hit.excerpt.includes("SAPBRAIN-CEK-2712")));
      assert.ok(staleParsed.diagnostics.hint?.includes("autoIndex=false"));
      assert.ok(staleParsed.diagnostics.hint?.includes("Do not conclude"));

      // Searching old term on drifted file reports filteredOutStaleHitCount > 0 without mutating index
      const filteredOld = await searchKnowledgeBaseWithDiagnostics({
        db,
        workspaceManager: ws,
        query: "Bank Ide",
        sourceKind: "obsidian",
        autoIndex: false,
      });
      assert.equal(filteredOld.hits.length, 0);
      assert.equal(filteredOld.diagnostics.status, "stale_index");
      assert.ok(filteredOld.diagnostics.filteredOutStaleHitCount >= 1);

      // 5. With autoIndex=true, drift triggers reindex and finds line-30 marker
      const refreshed = await searchKnowledgeBaseWithDiagnostics({
        db,
        workspaceManager: ws,
        query: "SAPBRAIN-CEK-2712",
        sourceKind: "obsidian",
        autoIndex: true,
      });
      assert.equal(refreshed.hits.length, 1);
      assert.equal(refreshed.diagnostics.status, "ok");
      assert.equal(refreshed.diagnostics.reindexed, true);
      assert.equal(refreshed.hits[0]?.relativePath, "Obsidian/INDEX.md");

      // 6. Rename on disk is reported as a possible move without mutating the index
      const movedFile = path.join(vaultDir, "MOVED.md");
      renameSync(indexFile, movedFile);
      const moved = await searchKnowledgeBaseWithDiagnostics({
        db,
        workspaceManager: ws,
        query: "SAPBRAIN-CEK-2712",
        sourceKind: "obsidian",
        autoIndex: false,
      });
      assert.equal(moved.diagnostics.status, "stale_index");
      assert.ok(moved.diagnostics.missingDocumentCount >= 1);
      assert.ok(moved.diagnostics.unindexedFileCount >= 1);
      assert.ok(moved.diagnostics.movedDocumentCount >= 1);
      assert.equal(moved.diagnostics.reindexed, false);
      assert.ok(moved.localScanHits.some((hit) => hit.relativePath.includes("MOVED.md")));
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });

  it("github_search_code preserves total_count, incomplete_results, and offers local checkout guidance on empty or incomplete results", async () => {
    const { db, orchestrator } = createOrchestratorHarness();
    const origFetch = globalThis.fetch;
    try {
      const agent = orchestrator.createAgent({
        name: "CodeSearcher",
        role: "Dev",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "turbo",
      });
      db.saveConnectorConfig("github", {
        token: "ghp_fixture_token_1234567890",
        login: "fixture",
        name: "Fixture",
      });

      const ctx = {
        agent,
        threadId: agent.activeThreadId ?? "thr-gh",
        messageId: "msg-gh",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Empty indexed response with hint to verify checkout
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch;

      const emptyToolOut = await orchestrator.toolEngine.executeTool(
        "github_search_code",
        { query: "executeWebSearch", repo: "Rizkysap-Dev/SapBot" },
        ctx,
      );
      assert.equal(emptyToolOut.isError, false);
      const emptyParsed = JSON.parse(emptyToolOut.content) as {
        status: string;
        totalCount: number;
        incompleteResults: boolean;
        returnedCount: number;
        items: unknown[];
        hint?: string;
      };
      assert.equal(emptyParsed.status, "empty");
      assert.equal(emptyParsed.totalCount, 0);
      assert.equal(emptyParsed.incompleteResults, false);
      assert.equal(emptyParsed.returnedCount, 0);
      assert.ok(emptyParsed.hint?.includes("grep_search"));

      // 2. Incomplete results propagated explicitly
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            total_count: 42,
            incomplete_results: true,
            items: [
              {
                path: "packages/core/src/services/web-search-service.ts",
                html_url:
                  "https://github.com/Rizkysap-Dev/SapBot/blob/main/packages/core/src/services/web-search-service.ts",
                repository: { full_name: "Rizkysap-Dev/SapBot" },
                text_matches: [{ fragment: "export async function executeWebSearch" }],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )) as typeof fetch;

      const incompleteOut = await orchestrator.toolEngine.executeTool(
        "github_search_code",
        { query: "executeWebSearch", repo: "Rizkysap-Dev/SapBot" },
        ctx,
      );
      assert.equal(incompleteOut.isError, false);
      const incompleteParsed = JSON.parse(incompleteOut.content) as {
        status: string;
        totalCount: number;
        incompleteResults: boolean;
        items: Array<{ path: string }>;
        hint?: string;
      };
      assert.equal(incompleteParsed.status, "incomplete");
      assert.equal(incompleteParsed.totalCount, 42);
      assert.equal(incompleteParsed.incompleteResults, true);
      assert.equal(incompleteParsed.items[0]?.path, "packages/core/src/services/web-search-service.ts");
      assert.ok(incompleteParsed.hint?.includes("incomplete_results=true"));
    } finally {
      globalThis.fetch = origFetch;
      orchestrator.dispose();
      db.close();
    }
  });

  it("excludes superseded and expired decisions from memory_search and all prompt/context-injection builders while preserving audit history", async () => {
    const { db, ws, orchestrator } = createOrchestratorHarness();
    try {
      const agent = orchestrator.createAgent({
        name: "MemoryAuditAgent",
        role: "Architect",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "turbo",
      });
      const threadId = agent.activeThreadId ?? "thr-mem";

      // Proposal -> Decision -> Superseding Correction + Expired fact
      const oldProposal = db.createMemory({
        agentId: agent.id,
        content: "Proposal alpha: deploy SapBot on legacy polling port 9091",
        tags: ["architecture", "pinned"],
        memoryType: "semantic",
        scope: "private",
        threadId,
      });
      const supersedingDecision = db.createMemory({
        agentId: agent.id,
        content: "Final decision: deploy SapBot on WebSocket gateway port 443",
        tags: ["architecture", "pinned"],
        memoryType: "semantic",
        scope: "private",
        threadId,
        supersedesId: oldProposal.id,
      });
      const expiredFact = db.createMemory({
        agentId: agent.id,
        content: "Temporary freeze: do not merge until 2020-01-01",
        tags: ["pinned"],
        memoryType: "episodic",
        scope: "private",
        threadId,
        validUntil: "2020-01-01T00:00:00.000Z",
      });

      const ctx = {
        agent,
        threadId,
        messageId: "msg-mem",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Default memory_search hides both superseded proposal and expired fact
      const defaultSearch = JSON.parse(
        (
          await orchestrator.toolEngine.executeTool(
            "memory_search",
            { query: "SapBot port deploy", limit: 20 },
            ctx,
          )
        ).content,
      ) as Array<{ id: string; content: string }>;
      assert.equal(
        defaultSearch.some((m) => m.id === supersedingDecision.id),
        true,
      );
      assert.equal(
        defaultSearch.some((m) => m.id === oldProposal.id),
        false,
      );
      assert.equal(
        defaultSearch.some((m) => m.id === expiredFact.id),
        false,
      );

      // 2. Explicit includeSuperseded / includeExpired reveals audit lineage
      const withHistory = JSON.parse(
        (
          await orchestrator.toolEngine.executeTool(
            "memory_search",
            { query: "", limit: 20, includeSuperseded: true, includeExpired: true },
            ctx,
          )
        ).content,
      ) as Array<{ id: string }>;
      assert.equal(
        withHistory.some((m) => m.id === oldProposal.id),
        true,
      );
      assert.equal(
        withHistory.some((m) => m.id === supersedingDecision.id),
        true,
      );
      assert.equal(
        withHistory.some((m) => m.id === expiredFact.id),
        true,
      );

      // 3. Context-injection builders (selectRelevantMemoriesWithReport & buildCacheSafePromptParts) exclude superseded & expired
      const accessible = db.listAccessibleMemories(agent.id);
      const report = selectRelevantMemoriesWithReport(accessible, "SapBot port freeze", 6000);
      assert.equal(
        report.items.some((m) => m.id === supersedingDecision.id),
        true,
      );
      assert.equal(
        report.items.some((m) => m.id === oldProposal.id),
        false,
      );
      assert.equal(
        report.items.some((m) => m.id === expiredFact.id),
        false,
      );

      const promptParts = ws.buildCacheSafePromptParts(agent, accessible, [], {
        threadId,
        activePrompt: "SapBot port freeze",
      });
      const combinedPrompt = `${promptParts.systemPrompt}\n${promptParts.turnContext}`;
      assert.ok(combinedPrompt.includes("WebSocket gateway port 443"));
      assert.equal(combinedPrompt.includes("legacy polling port 9091"), false);
      assert.equal(combinedPrompt.includes("Temporary freeze: do not merge"), false);
    } finally {
      orchestrator.dispose();
      db.close();
    }
  });
});
