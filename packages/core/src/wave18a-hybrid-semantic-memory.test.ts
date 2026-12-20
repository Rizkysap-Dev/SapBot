import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { SkillSummary } from "@sapbot/contracts";
import {
  generateEmbeddingVector,
  HostBridgeServer,
  SapBotDatabase,
  SapBotOrchestrator,
  selectRelevantMemoriesWithinBudget,
  selectRelevantSkillsAndPreload,
} from "./index.js";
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

describe("Wave 18A — Hybrid Semantic Memory (Vector + BM25 RRF) & Typed Memory Lifecycle (v36)", () => {
  it("retrieves cross-lingual semantic matches via Hybrid RRF even with zero overlapping exact keywords", async () => {
    const dir = makeTempDir("sapbot-wave18a-hybrid-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent } = db.createAgent({
        name: "Ops Memory Agent",
        role: "Ops",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws"),
        permissionMode: "turbo",
      });

      const budgetMem = db.createMemory({
        agentId: agent.id,
        content: "Anggaran bulanan peladen maksimal 50 rupiah/usd per bulan.",
        tags: ["ops"],
        memoryType: "semantic",
        confidence: 0.95,
      });
      db.createMemory({
        agentId: agent.id,
        content: "Resep kopi susu gula aren favorit tim di sore hari.",
        tags: ["casual"],
        memoryType: "episodic",
        confidence: 0.7,
      });

      // Verify embedding was immediately persisted in memory_embeddings
      const storedEmbeddings = db.getMemoryEmbeddings([budgetMem.id]);
      assert.equal(storedEmbeddings.has(budgetMem.id), true);
      assert.equal(storedEmbeddings.get(budgetMem.id)?.provider, "local");

      // Query in English with ZERO exact word overlap against Indonesian "Anggaran peladen"
      const hits = await db.searchMemoriesHybrid(agent.id, "monthly server cost budget", {
        limit: 5,
        embeddingConfig: { preferredProvider: "local" },
      });

      assert.ok(hits.length >= 1);
      assert.equal(hits[0]?.id, budgetMem.id);
      assert.ok(hits[0]?.searchMode === "vector" || hits[0]?.searchMode === "hybrid");
      assert.ok((hits[0]?.vectorScore ?? 0) > 0.2);
    } finally {
      db.close();
    }
  });

  it("supports automatic contradiction resolution (supersedes_id / superseded_by_id) and validUntil expiry", async () => {
    const dir = makeTempDir("sapbot-wave18a-lifecycle-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent } = db.createAgent({
        name: "Lifecycle Agent",
        role: "Engineer",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws"),
        permissionMode: "turbo",
      });

      // 1. Contradicting declarative facts in the same scope
      const oldPort = db.createMemory({
        agentId: agent.id,
        content: "Default server port is 8080",
        tags: ["config"],
        memoryType: "semantic",
      });
      const newPort = db.createMemory({
        agentId: agent.id,
        content: "Default server port is 3000",
        tags: ["config"],
        memoryType: "semantic",
        sourceRef: "thread:main",
      });

      assert.equal(newPort.supersedesId, oldPort.id);
      assert.equal(newPort.sourceRef, "thread:main");
      const reloadedOld = db.getMemory(oldPort.id);
      assert.equal(reloadedOld?.supersededById, newPort.id);

      // Active hybrid search excludes the superseded old fact by default
      const activeHits = await db.searchMemoriesHybrid(agent.id, "Default server port", {
        embeddingConfig: { preferredProvider: "local" },
      });
      assert.equal(
        activeHits.some((h) => h.id === newPort.id),
        true,
      );
      assert.equal(
        activeHits.some((h) => h.id === oldPort.id),
        false,
      );

      // Historical lookup with includeSuperseded=true still surfaces audit history
      const historicalHits = await db.searchMemoriesHybrid(agent.id, "Default server port", {
        includeSuperseded: true,
        embeddingConfig: { preferredProvider: "local" },
      });
      assert.equal(
        historicalHits.some((h) => h.id === oldPort.id),
        true,
      );

      // 2. Time-bound expiry via validUntil
      const expiredMem = db.createMemory({
        agentId: agent.id,
        content: "Promo code FLASH99 expires tonight",
        tags: ["promo"],
        memoryType: "episodic",
        validUntil: "2020-01-01T00:00:00.000Z",
      });

      const activePromo = await db.searchMemoriesHybrid(agent.id, "FLASH99", {
        embeddingConfig: { preferredProvider: "local" },
      });
      assert.equal(
        activePromo.some((h) => h.id === expiredMem.id),
        false,
      );

      const allPromo = await db.searchMemoriesHybrid(agent.id, "FLASH99", {
        includeExpired: true,
        embeddingConfig: { preferredProvider: "local" },
      });
      assert.equal(
        allPromo.some((h) => h.id === expiredMem.id),
        true,
      );

      // 3. selectRelevantMemoriesWithinBudget also filters out superseded & expired items
      const budgeted = selectRelevantMemoriesWithinBudget(
        db.listMemories(agent.id),
        "Default server port FLASH99",
      );
      assert.equal(
        budgeted.some((m) => m.id === newPort.id),
        true,
      );
      assert.equal(
        budgeted.some((m) => m.id === oldPort.id),
        false,
      );
      assert.equal(
        budgeted.some((m) => m.id === expiredMem.id),
        false,
      );
    } finally {
      db.close();
    }
  });

  it("supports OpenAI/Gemini/Ollama remote embedding providers with graceful fallback to local vector", async () => {
    const mockOpenAi = (async () =>
      new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2, 0.3, 0.4] }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;

    const remoteRes = await generateEmbeddingVector("hello world", {
      openaiApiKey: "sk-test-fixture-only",
      preferredProvider: "openai",
      fetchImpl: mockOpenAi,
    });
    assert.equal(remoteRes.provider, "openai");
    assert.equal(remoteRes.dimensions, 4);

    const failingFetch = (async () => {
      throw new Error("network offline");
    }) as unknown as typeof fetch;

    const fallbackRes = await generateEmbeddingVector("hello world", {
      openaiApiKey: "sk-test-fixture-only",
      preferredProvider: "openai",
      fetchImpl: failingFetch,
    });
    assert.equal(fallbackRes.provider, "local");
    assert.equal(fallbackRes.dimensions, 192);
  });

  it("uses semantic similarity to preload relevant bilingual skills and exposes memoryType filter over HTTP", async () => {
    const skills: SkillSummary[] = [
      {
        name: "VPS Docker Deployer",
        description: "Build and release container services on remote host servers",
        path: "/tmp/skills/vps-docker-deployer/SKILL.md",
        scope: "shared",
      },
      {
        name: "Cooking Recipe Helper",
        description: "Suggests dinner meals and grocery shopping lists",
        path: "/tmp/skills/cooking-recipe-helper/SKILL.md",
        scope: "shared",
      },
    ];
    const selection = selectRelevantSkillsAndPreload(skills, "Tolong rilis peladen baru saya", {
      readSkillFile: () => "# VPS Docker Deployer\nAlways use docker compose up -d --no-deps sapbot.",
    });
    assert.equal(selection.preloadedSkills[0]?.skill.name, "VPS Docker Deployer");

    // HTTP /api/agents/:id/memories/search with memoryType filter
    const dir = makeTempDir("sapbot-wave18a-http-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const started = await server.start();
    const baseUrl = `http://127.0.0.1:${started.port}`;

    try {
      const { agent } = db.createAgent({
        name: "HTTP Memory Agent",
        role: "Analyst",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "",
        workspacePath: path.join(dir, "ws"),
        permissionMode: "turbo",
      });

      orchestrator.createMemory({
        agentId: agent.id,
        content: "Owner prefers Indonesian replies with concise bullet points",
        tags: ["user-profile"],
        memoryType: "user_profile",
      });
      orchestrator.createMemory({
        agentId: agent.id,
        content: "Always run bun run typecheck before opening a pull request",
        tags: ["procedural"],
        memoryType: "procedural",
      });

      const res = await fetch(
        `${baseUrl}/api/agents/${agent.id}/memories/search?q=pull%20request&memoryType=procedural`,
        {
          headers: { Authorization: `Bearer ${started.token}` },
        },
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        memories: Array<{ content: string; memoryType?: string; searchMode?: string }>;
      };
      assert.equal(body.memories.length, 1);
      assert.equal(body.memories[0]?.memoryType, "procedural");
      assert.ok(body.memories[0]?.content.includes("typecheck"));
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
    }
  });
});
