import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { MemoryItem } from "@sapbot/contracts";
import {
  extractUserProfileUpdates,
  hasExactScopedDuplicateMemory,
  SapBotOrchestrator,
} from "./runtime/orchestrator.js";
import { searchMemoriesHybrid } from "./services/hybrid-memory-service.js";
import { SapBotDatabase } from "./storage/database.js";
import {
  selectRelevantMemoriesWithinBudget,
  selectRelevantMemoriesWithReport,
  WorkspaceManager,
} from "./workspace/workspace-manager.js";

function withTempWorkspace<T>(fn: (ctx: { dir: string; db: SapBotDatabase }) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-mem-curation-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  return fn({ dir, db }).finally(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
}

describe("Memory curation, profile isolation, quotas, budget, and bilingual search", () => {
  it("deduplicates explicit remember directives per scope and preserves short facts", async () => {
    await withTempWorkspace(async ({ dir, db }) => {
      const wm = new WorkspaceManager(path.join(dir, "workspaces"));
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm });
      const agent = orchestrator.createAgent({
        name: "Curator",
        role: "Assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Helpful assistant.",
        permissionMode: "ask",
      });
      const threadA = db.createThread(agent.id, "Thread A");
      const threadB = db.createThread(agent.id, "Thread B");

      db.updateServerSettings({
        memoryReviewFrequency: "manual",
        skillLearningFromMemory: false,
        browsingMemoryEnabled: false,
      });

      const comp = (
        orchestrator as unknown as {
          compactionAndReview: {
            runPostTurnMemoryAndSkillReview: (params: Record<string, unknown>) => void;
          };
        }
      ).compactionAndReview;
      const serverSettings = db.getServerSettings();

      // Same fact across two threads stays isolated per thread scope
      comp.runPostTurnMemoryAndSkillReview({
        agent,
        prompt: "Ingat: Nama proyek ini Karunia.",
        assistantReply: "Baik.",
        toolCalls: [],
        serverSettings,
        outcome: "success",
        threadId: threadA.id,
        triggerOrigin: "owner",
      });
      comp.runPostTurnMemoryAndSkillReview({
        agent,
        prompt: "Ingat: Nama proyek ini Karunia.",
        assistantReply: "Baik.",
        toolCalls: [],
        serverSettings,
        outcome: "success",
        threadId: threadB.id,
        triggerOrigin: "owner",
      });

      // Exact repeat in same thread is deduplicated
      comp.runPostTurnMemoryAndSkillReview({
        agent,
        prompt: "Ingat: Nama proyek ini Karunia.",
        assistantReply: "Baik.",
        toolCalls: [],
        serverSettings,
        outcome: "success",
        threadId: threadA.id,
        triggerOrigin: "owner",
      });

      // Short explicit fact (<12 chars) is preserved
      comp.runPostTurnMemoryAndSkillReview({
        agent,
        prompt: "Ingat: Port 9123",
        assistantReply: "Baik.",
        toolCalls: [],
        serverSettings,
        outcome: "success",
        threadId: threadA.id,
        triggerOrigin: "owner",
      });

      const visibleA = db.listVisibleMemories(agent.id, { threadId: threadA.id });
      const visibleB = db.listVisibleMemories(agent.id, { threadId: threadB.id });

      assert.equal(visibleA.filter((m) => m.content.includes("Karunia")).length, 1);
      assert.equal(visibleB.filter((m) => m.content.includes("Karunia")).length, 1);
      assert.equal(
        visibleA.some((m) => m.content === "Port 9123"),
        true,
      );
      assert.equal(
        visibleB.some((m) => m.content === "Port 9123"),
        false,
      );

      assert.equal(hasExactScopedDuplicateMemory("Port 9123", ["Default port 91230"]), false);
      assert.equal(hasExactScopedDuplicateMemory("Port 9123", ["port 9123!"]), true);

      await orchestrator.dispose();
    });
  });

  it("ignores quotations and translation tasks for user profile and replaces corrected identity slots", async () => {
    // Quotations, translation instructions, and negations must not mutate profile
    assert.equal(extractUserProfileUpdates('Terjemahkan: "Nama saya Gunawan" ke bahasa Inggris.'), null);
    assert.equal(extractUserProfileUpdates('Translate this dialogue: "My name is Alex."'), null);
    assert.equal(extractUserProfileUpdates('The email said "My name is Carlos" in the header.'), null);
    assert.equal(extractUserProfileUpdates("Bukan nama saya Gunawan, itu nama klien."), null);
    assert.equal(extractUserProfileUpdates("My name is not Alice."), null);

    // Direct declaration followed by correction replaces previous name cleanly
    const p1 = extractUserProfileUpdates("Nama saya Dina.");
    assert.ok(p1?.includes("Dina"));
    const p2 = extractUserProfileUpdates("Koreksi, nama saya Fitri.", p1 ?? "");
    assert.ok(p2?.includes("Fitri"));
    assert.equal(p2?.includes("Dina"), false);

    // Role replacement works the same way
    const r1 = extractUserProfileUpdates("I am a backend engineer.", p2 ?? "");
    assert.ok(r1?.includes("backend engineer"));
    const r2 = extractUserProfileUpdates("Actually I am a product designer.", r1 ?? "");
    assert.ok(r2?.includes("product designer"));
    assert.equal(r2?.includes("backend engineer"), false);

    // Turning autoProfileMemoryEnabled off prevents profile creation
    await withTempWorkspace(async ({ dir, db }) => {
      const wm = new WorkspaceManager(path.join(dir, "workspaces"));
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm });
      const agent = orchestrator.createAgent({
        name: "ProfileGuard",
        role: "Assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Helpful assistant.",
        permissionMode: "ask",
      });
      const thread = db.createThread(agent.id, "Main");
      db.updateServerSettings({
        autoProfileMemoryEnabled: false,
        memoryReviewFrequency: "manual",
        skillLearningFromMemory: false,
        browsingMemoryEnabled: false,
      });

      const comp = (
        orchestrator as unknown as {
          compactionAndReview: {
            runPostTurnMemoryAndSkillReview: (params: Record<string, unknown>) => void;
          };
        }
      ).compactionAndReview;

      comp.runPostTurnMemoryAndSkillReview({
        agent,
        prompt: "Nama saya Dina.",
        assistantReply: "Halo Dina.",
        toolCalls: [],
        serverSettings: db.getServerSettings(),
        outcome: "success",
        threadId: thread.id,
        triggerOrigin: "owner",
      });

      const profiles = db
        .listMemories(agent.id)
        .filter((m) => m.tags.some((t) => t.toLowerCase() === "user-profile"));
      assert.equal(profiles.length, 0);
      await orchestrator.dispose();
    });
  });

  it("separates profile, pinned, and regular memory quotas without misclassifying explicit remember facts", async () => {
    await withTempWorkspace(async ({ dir, db }) => {
      const wm = new WorkspaceManager(path.join(dir, "workspaces"));
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm });
      const agent = orchestrator.createAgent({
        name: "QuotaAgent",
        role: "Assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Helpful assistant.",
        permissionMode: "ask",
      });
      const thread = db.createThread(agent.id, "Main");
      db.updateServerSettings({
        memoryLimitPerAgent: 50,
        memoryReviewFrequency: "manual",
        skillLearningFromMemory: false,
        browsingMemoryEnabled: false,
      });

      db.upsertTaggedSingletonMemory(agent.id, "user-profile", "User Profile:\n- Nama saya Dina", [
        "auto-learned",
      ]);
      db.createMemory({
        agentId: agent.id,
        content: "Pinned deployment checklist",
        tags: ["pinned"],
      });

      const comp = (
        orchestrator as unknown as {
          compactionAndReview: {
            runPostTurnMemoryAndSkillReview: (params: Record<string, unknown>) => void;
          };
        }
      ).compactionAndReview;
      const serverSettings = db.getServerSettings();

      for (let i = 1; i <= 60; i += 1) {
        comp.runPostTurnMemoryAndSkillReview({
          agent,
          prompt: `Ingat: Catatan proyek nomor ${i} dengan kodeunik${i}`,
          assistantReply: "Dicatat.",
          toolCalls: [],
          serverSettings,
          outcome: "success",
          threadId: thread.id,
          triggerOrigin: "owner",
        });
      }

      const summary = db.getMemoryQuotaSummary(agent.id);
      assert.equal(summary.limit, 50);
      assert.equal(summary.profileCount, 1);
      assert.equal(summary.pinnedCount, 1);
      assert.equal(summary.protectedCount, 2);
      assert.ok(summary.total <= 50, `Expected total <= 50, got ${summary.total}`);
      assert.equal(summary.regularCount, summary.total - summary.protectedCount);

      const all = db.listMemories(agent.id);
      assert.ok(all.some((m) => m.tags.includes("user-profile")));
      assert.ok(all.some((m) => m.tags.includes("pinned")));
      await orchestrator.dispose();
    });
  });

  it("enforces formatted character budget even on a single oversized memory and preserves unicode excerpts", () => {
    const now = new Date().toISOString();
    const giant: MemoryItem = {
      id: "mem-giant-1",
      agentId: "a1",
      content: `${"🚀".repeat(20)}${"a".repeat(12_000)}`,
      tags: ["very-long-tag-alpha", "very-long-tag-beta", "very-long-tag-gamma"],
      scope: "private",
      channelId: null,
      threadId: null,
      sharedWithChannels: [],
      sharedWithAgents: [],
      needsReview: false,
      memoryType: "semantic",
      confidence: 0.9,
      validUntil: null,
      supersedesId: null,
      supersededById: null,
      sourceRef: null,
      createdAt: now,
      updatedAt: now,
    };

    const report = selectRelevantMemoriesWithReport([giant], "", 6000);
    assert.equal(report.items.length, 1);
    assert.ok(report.totalChars <= 6000, `Expected <= 6000, got ${report.totalChars}`);
    assert.ok(report.block.length <= 6000);
    assert.deepEqual(report.truncatedIds, ["mem-giant-1"]);
    assert.ok(report.block.includes("ref:mem-giant-1"));
    // No broken UTF-16 surrogate pair
    assert.equal(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(report.block),
      false,
    );

    const direct = selectRelevantMemoriesWithinBudget([giant], "", 6000);
    assert.ok(direct[0] && direct[0].content.length < 6000);
  });

  it("improves cross-lingual EN/ID hybrid recall with local synonym expansion while preserving scope and negative controls", async () => {
    await withTempWorkspace(async ({ dir, db }) => {
      const wm = new WorkspaceManager(path.join(dir, "workspaces"));
      const orchestrator = new SapBotOrchestrator({ db, workspaceManager: wm });
      const agent = orchestrator.createAgent({
        name: "BilingualAgent",
        role: "Assistant",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Helpful assistant.",
        permissionMode: "ask",
      });
      const threadMain = db.createThread(agent.id, "Main");
      const threadOther = db.createThread(agent.id, "Other");

      const corpus: Array<{ fact: string; enQuery: string; idQuery: string }> = [
        {
          fact: "Anggaran bulanan pemasaran ditetapkan sebesar 15 juta rupiah.",
          enQuery: "monthly marketing budget",
          idQuery: "anggaran bulanan pemasaran",
        },
        {
          fact: "Jadwal rapat mingguan tim desain setiap hari kamis pagi.",
          enQuery: "weekly team meeting schedule",
          idQuery: "jadwal rapat mingguan tim",
        },
        {
          fact: "Faktur tagihan klien Nusantara jatuh tempo akhir bulan.",
          enQuery: "client invoice payment due",
          idQuery: "faktur tagihan klien",
        },
        {
          fact: "Alamat kantor cabang Bandung berada di Jalan Braga nomor 12.",
          enQuery: "branch office address location",
          idQuery: "alamat kantor cabang",
        },
        {
          fact: "Kebijakan pengembalian dana pelanggan maksimal tujuh hari kerja.",
          enQuery: "customer refund policy",
          idQuery: "kebijakan pengembalian dana",
        },
        {
          fact: "Cadangan basisdata harian disimpan sebelum migrasi skema.",
          enQuery: "daily database backup before migration",
          idQuery: "cadangan basisdata sebelum migrasi",
        },
        {
          fact: "Nomor telepon pemasok kemasan utama adalah 0812-3456-7890.",
          enQuery: "primary vendor phone contact number",
          idQuery: "nomor telepon pemasok utama",
        },
        {
          fact: "Laporan pengiriman paket kurir diperiksa setiap sore.",
          enQuery: "courier shipping delivery report",
          idQuery: "laporan pengiriman paket kurir",
        },
      ];

      const ids: string[] = [];
      for (const item of corpus) {
        const mem = db.createMemory({
          agentId: agent.id,
          content: item.fact,
          tags: [],
          scope: "private",
          threadId: threadMain.id,
        });
        ids.push(mem.id);
      }

      // Scoped secret in another thread must never leak into threadMain searches
      db.createMemory({
        agentId: agent.id,
        content: "Anggaran rahasia proyek Beta di thread lain.",
        tags: [],
        scope: "private",
        threadId: threadOther.id,
      });

      const startedAt = performance.now();
      let enHit1 = 0;
      let enHit3 = 0;
      let idHit1 = 0;

      for (let i = 0; i < corpus.length; i += 1) {
        const item = corpus[i];
        const expectedId = ids[i];
        if (!item || !expectedId) continue;

        const enHits = await searchMemoriesHybrid(db, agent.id, item.enQuery, {
          threadId: threadMain.id,
          limit: 5,
          embeddingConfig: { preferredProvider: "local" },
        });
        if (enHits[0]?.id === expectedId) enHit1 += 1;
        if (enHits.slice(0, 3).some((h) => h.id === expectedId)) enHit3 += 1;
        assert.equal(
          enHits.some((h) => h.content.includes("proyek Beta")),
          false,
          "Cross-thread memory must not leak",
        );

        const idHits = await searchMemoriesHybrid(db, agent.id, item.idQuery, {
          threadId: threadMain.id,
          limit: 5,
          embeddingConfig: { preferredProvider: "local" },
        });
        if (idHits[0]?.id === expectedId) idHit1 += 1;
      }
      const elapsedMs = performance.now() - startedAt;

      assert.equal(idHit1, corpus.length, "Single-language exact hit@1 must remain 100%");
      assert.ok(enHit1 >= 6, `Expected EN->ID hit@1 >= 6/8, got ${enHit1}/${corpus.length}`);
      assert.ok(enHit3 >= 7, `Expected EN->ID hit@3 >= 7/8, got ${enHit3}/${corpus.length}`);
      assert.ok(elapsedMs < 2000, `Expected fast local search (<2000ms), got ${elapsedMs}ms`);

      // Negative control: unrelated query must return 0 high-confidence hits
      const negative = await searchMemoriesHybrid(db, agent.id, "quantum superconductor astrophysics", {
        threadId: threadMain.id,
        limit: 5,
        embeddingConfig: { preferredProvider: "local" },
      });
      assert.equal(negative.length, 0);
      await orchestrator.dispose();
    });
  });
});
