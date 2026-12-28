import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_SERVER_SETTINGS, type ToolCallRecord } from "@sapbot/contracts";
import { CompactionAndReviewService } from "./runtime/compaction-and-review.js";
import {
  chunkDocumentText,
  extractTextFromPdfFile,
  reindexKnowledgeBase,
  searchKnowledgeBase,
} from "./services/knowledge-rag-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 20B — Real Semantic RAG Embeddings, user-profile LRU Protection, PDF Hex & Clean Self-Learning", () => {
  it("resolves gemini & openai embedding keys from provider_accounts and credentials", () => {
    const dir = makeTempDir("sapbot-wave20b-emb-cfg-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      db.createProviderAccount({
        providerId: "gemini",
        label: "Gemini Pool Primary",
        authType: "api-key",
        apiKey: "AIza-test-gemini-pool-key",
        priority: 0,
        activate: true,
      });
      db.createProviderAccount({
        providerId: "openai",
        label: "OpenAI Pool Primary",
        authType: "api-key",
        apiKey: "sk-test-openai-pool-key",
        baseUrl: "https://api.openai.com/v1",
        priority: 0,
        activate: true,
      });

      const cfg = db.resolveEmbeddingProviderConfig();
      assert.equal(cfg.geminiApiKey, "AIza-test-gemini-pool-key");
      assert.equal(cfg.openaiApiKey, "sk-test-openai-pool-key");
      assert.equal(cfg.openaiBaseUrl, "https://api.openai.com/v1");
    } finally {
      db.close();
    }
  });

  it("uses real remote embeddings in RAG index + search when configured, and skips remote calls when chunks are local", async () => {
    const dir = makeTempDir("sapbot-wave20b-rag-neural-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const wm = new WorkspaceManager(dir);
    try {
      const sharedDir = path.join(wm.sharedRoot, "Shared");
      mkdirSync(sharedDir, { recursive: true });
      writeFileSync(
        path.join(sharedDir, "vendor-retur.md"),
        "# Prosedur Retur Barang Vendor\n\nKirim nota pembelian dan foto kerusakan barang dalam 7 hari.",
      );
      writeFileSync(
        path.join(sharedDir, "coffee-recipes.md"),
        "# Resep Kopi Pagi\n\nSeduh biji arabika 18 gram dengan air 92 derajat celcius.",
      );

      let fetchCalls = 0;
      const mockFetch: typeof fetch = (async (_url, init) => {
        fetchCalls += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as { input?: string };
        const text = (body.input ?? "").toLowerCase();
        // Map warranty/retur semantics onto axis 0, coffee onto axis 1 — zero shared keywords!
        const vec =
          text.includes("retur") || text.includes("garansi") || text.includes("warranty")
            ? [0.99, 0.05, 0.01, 0.01]
            : [0.05, 0.99, 0.01, 0.01];
        return new Response(JSON.stringify({ data: [{ embedding: vec }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;

      const embeddingConfig = {
        openaiApiKey: "sk-mock-rag-key",
        preferredProvider: "openai" as const,
        fetchImpl: mockFetch,
      };

      const indexRes = await reindexKnowledgeBase({
        db,
        workspaceManager: wm,
        force: true,
        embeddingConfig,
      });
      assert.equal(indexRes.indexedFiles, 2);
      assert.ok(fetchCalls >= 2, "Expected remote embedding calls during indexing");

      const chunks = db.knowledgeRag.listAllChunks({ limit: 20 });
      assert.ok(chunks.every((c) => c.embeddingProvider === "openai"));
      assert.ok(chunks.every((c) => c.vector.length === 4));

      // Query uses "klaim garansi" (zero word overlap with "Prosedur Retur Barang Vendor")
      const hits = await searchKnowledgeBase({
        db,
        workspaceManager: wm,
        query: "cara klaim garansi supplier",
        autoIndex: false,
        embeddingConfig,
      });
      assert.ok(hits.length > 0);
      assert.equal(hits[0]?.relativePath.endsWith("vendor-retur.md"), true);

      // Now reindex in local-only mode and confirm search makes ZERO remote calls even if openaiApiKey is passed
      await reindexKnowledgeBase({
        db,
        workspaceManager: wm,
        force: true,
        embeddingConfig: { preferredProvider: "local" },
      });
      const callsBeforeLocalSearch = fetchCalls;
      await searchKnowledgeBase({
        db,
        workspaceManager: wm,
        query: "kopi arabika",
        autoIndex: false,
        embeddingConfig,
      });
      assert.equal(
        fetchCalls,
        callsBeforeLocalSearch,
        "Should not call remote API when all chunks are local",
      );
    } finally {
      db.close();
    }
  });

  it("never evicts user_profile or pinned memories during LRU eviction and purges expired/superseded rows first", () => {
    const dir = makeTempDir("sapbot-wave20b-lru-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      db.updateServerSettings({ memoryLimitPerAgent: 10 });
      const { agent } = db.createAgent({
        name: "Memory Keeper",
        role: "Assistant",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-6-luna",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws"),
        permissionMode: "workspace-only",
      });

      const profile = db.createMemory({
        agentId: agent.id,
        content: "Owner prefers concise Indonesian replies.",
        tags: ["user-profile"],
        memoryType: "user_profile",
      });
      const pinned = db.createMemory({
        agentId: agent.id,
        content: "Production domain is sapdev.dev",
        tags: ["pinned"],
      });
      const expired = db.createMemory({
        agentId: agent.id,
        content: "Temporary promo code EXPIRED-2025",
        tags: ["ephemeral"],
        validUntil: new Date(Date.now() - 60_000).toISOString(),
      });

      // Push 14 regular browsing memories well past limit=10
      for (let i = 1; i <= 14; i += 1) {
        db.createMemory({
          agentId: agent.id,
          content: `Visited https://example.com/page-${i}`,
          tags: ["browsing"],
        });
      }

      const remaining = db.listMemories(agent.id);
      const ids = new Set(remaining.map((m) => m.id));
      assert.equal(ids.has(profile.id), true, "user_profile must survive LRU eviction");
      assert.equal(ids.has(pinned.id), true, "pinned memory must survive LRU eviction");
      assert.equal(ids.has(expired.id), false, "expired memory must be purged first");
      assert.equal(remaining.length, 10);
    } finally {
      db.close();
    }
  });

  it("decodes PDF hex & UTF-16BE strings and splits minified single-line files cleanly", async () => {
    const dir = makeTempDir("sapbot-wave20b-pdf-");
    const pdfPath = path.join(dir, "hex-sample.pdf");
    // Synthetic PDF stream with ASCII hex <48656C6C6F> ("Hello") and UTF-16BE <FEFF0053006100700042006F0074> ("SapBot")
    const fakePdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Length 64 >>\nstream\nBT <48656C6C6F> Tj [<FEFF0053006100700042006F0074> -10 ( Docs)] TJ ET\nendstream\nendobj\n",
      "latin1",
    );
    writeFileSync(pdfPath, fakePdf);
    const extracted = await extractTextFromPdfFile(pdfPath, fakePdf);
    assert.ok(extracted.includes("Hello"), `Expected ASCII hex text, got: ${extracted}`);
    assert.ok(extracted.includes("SapBot Docs"), `Expected UTF-16BE hex text, got: ${extracted}`);

    // Minified single-line JSON (4,200 chars) should split into multiple overlapping chunks
    const hugeLine = JSON.stringify(
      Array.from({ length: 120 }, (_, i) => ({ id: i, slug: `item-${i}`, desc: "searchable payload" })),
    );
    assert.ok(hugeLine.length > 3500);
    const chunks = chunkDocumentText(hugeLine, ".json");
    assert.ok(chunks.length >= 4, `Expected >=4 chunks for minified JSON, got ${chunks.length}`);
  });

  it("deduplicates repeated browsing URLs and avoids creating junk skills on non-JSON LLM refusals", async () => {
    const dir = makeTempDir("sapbot-wave20b-selflearn-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const wm = new WorkspaceManager(dir);
    try {
      const ws = wm.ensureAgentWorkspace("agent-clean-1", "CleanAgent");
      const { agent } = db.createAgent({
        name: "CleanAgent",
        role: "Researcher",
        accent: "violet",
        providerId: "openai",
        model: "gpt-6-luna",
        systemPrompt: "",
        workspacePath: ws,
        permissionMode: "workspace-only",
      });

      const service = new CompactionAndReviewService({
        db,
        workspaceManager: wm,
        emit: () => {},
        isDisposed: () => false,
        // LLM returns a plain-English refusal instead of JSON or "NONE"
        runQuickPrompt: async () => "This was just a one-off lookup, not a reusable skill.",
      });

      const tools: ToolCallRecord[] = [
        {
          id: "t1",
          name: "web_fetch",
          input: '{"url":"https://sapdev.dev/docs"}',
          output: "SapDev documentation portal",
          status: "completed",
        },
        { id: "t2", name: "read_file", input: "README.md", output: "ok", status: "completed" },
        { id: "t3", name: "list_files", input: ".", output: "ok", status: "completed" },
      ];

      // Run twice with same visited URL
      for (let i = 0; i < 2; i += 1) {
        service.runPostTurnMemoryAndSkillReview({
          agent,
          prompt: "Check sapdev docs quickly for me",
          assistantReply:
            "Checked sapdev.dev documentation and summarized the relevant endpoints clearly for your reference.",
          toolCalls: tools,
          serverSettings: {
            ...DEFAULT_SERVER_SETTINGS,
            browsingMemoryEnabled: true,
            memoryReviewFrequency: "manual",
            skillLearningFromMemory: true,
          },
        });
      }

      await new Promise((r) => setTimeout(r, 50));

      const browsingMems = db
        .listMemories(agent.id)
        .filter((m) => m.tags.includes("browsing") && m.content.includes("https://sapdev.dev/docs"));
      assert.equal(browsingMems.length, 1, "Same visited URL should be deduplicated");

      const learnedSkills = wm.listSkills(ws).filter((s) => path.dirname(s.path).includes("learned-"));
      assert.equal(learnedSkills.length, 0, "Non-JSON LLM refusal must not create a junk fallback skill");
    } finally {
      db.close();
    }
  });
});
