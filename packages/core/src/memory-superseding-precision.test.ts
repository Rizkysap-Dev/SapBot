import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  findSupersededMemoryCandidate,
  SapBotDatabase,
  SapBotOrchestrator,
  WorkspaceManager,
} from "./index.js";
import {
  applyMemoryCorrectionWithScope,
  previewMemoryCorrectionImpact,
} from "./services/memory-impact-service.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Memory superseding precision, retrieval fidelity, and scope isolation", () => {
  it("never auto-supersedes coexisting tool preferences or additive statements while superseding single-valued attributes", () => {
    const check = (existing: string, incoming: string) =>
      Boolean(
        findSupersededMemoryCandidate(incoming, [{ content: existing } as never], {
          scope: "private",
          channelId: null,
          threadId: null,
        }),
      );

    // Coexisting multi-tool & distinct-purpose preferences MUST NOT supersede (both directions, EN + ID)
    assert.equal(check("User uses GitHub", "User uses Notion"), false);
    assert.equal(check("User uses Notion", "User uses GitHub"), false);
    assert.equal(check("Alex uses Obsidian for notes", "Alex uses Notion for planning"), false);
    assert.equal(check("Alex uses Notion for planning", "Alex uses Obsidian for notes"), false);
    assert.equal(check("User uses Obsidian for notes", "User uses Notion"), false);
    assert.equal(check("Saya menggunakan GitHub", "Saya menggunakan Notion"), false);
    assert.equal(check("Saya menggunakan Notion", "Saya menggunakan GitHub"), false);
    assert.equal(check("Alex pakai Obsidian untuk catatan", "Alex pakai Notion untuk rencana"), false);
    assert.equal(check("Alex pakai Notion untuk rencana", "Alex pakai Obsidian untuk catatan"), false);
    assert.equal(check("Pengguna pakai Obsidian untuk catatan", "Pengguna pakai Notion"), false);

    // Additive and punctuation-only statements MUST NOT supersede
    assert.equal(check("User uses GitHub", "User uses GitHub."), false);
    assert.equal(check("User uses Obsidian for notes", "User also uses Notion for notes"), false);
    assert.equal(check("Saya menggunakan GitHub", "Saya menggunakan GitHub."), false);
    assert.equal(check("Saya menggunakan GitHub", "Saya menggunakan GitHub juga"), false);

    // Genuine single-valued attribute corrections & exact same-purpose replacements DO supersede
    assert.equal(check("Timezone is UTC", "Timezone is America/New_York"), true);
    assert.equal(check("Zona waktu adalah UTC", "Zona waktu adalah Europe/London"), true);
    assert.equal(check("Editor is Vim", "Browser is Chrome"), false);
    assert.equal(check("User uses Obsidian for notes", "User uses Logseq for notes"), true);
    assert.equal(check("Pengguna pakai Obsidian untuk catatan", "Pengguna pakai Logseq untuk catatan"), true);
  });

  it("preserves coexisting preferences in SQLite in both insertion orders and verifies active retrieval and original history", async () => {
    for (const order of ["forward", "reverse"] as const) {
      const dir = makeTempDir(`sapbot-memory-precision-${order}-`);
      const db = new SapBotDatabase(path.join(dir, "memory-test.db"));
      const orch = new SapBotOrchestrator({
        db,
        workspaceManager: new WorkspaceManager(path.join(dir, "work")),
        routinePollMs: 0,
      });
      try {
        const agent = orch.createAgent({
          name: "Sample",
          role: "Assistant",
          accent: "sky",
          providerId: "openai",
          model: "gpt-4.1-mini",
          systemPrompt: "Test only",
          permissionMode: "ask",
        });

        const toolPrefs =
          order === "forward"
            ? ["User uses Obsidian for notes", "User uses Notion for planning"]
            : ["User uses Notion for planning", "User uses Obsidian for notes"];

        for (const content of [
          ...toolPrefs,
          "Timezone is UTC",
          "Timezone is America/New_York",
          "Editor is Vim",
          "Browser is Chrome",
        ]) {
          db.createMemory({ agentId: agent.id, content, tags: [], scope: "private" });
        }

        const allRows = db.listMemories(agent.id);
        const byContent = new Map(allRows.map((m) => [m.content, m]));

        // Distinct-purpose preferences stay active in BOTH orders
        assert.equal(Boolean(byContent.get("User uses Obsidian for notes")?.supersededById), false);
        assert.equal(Boolean(byContent.get("User uses Notion for planning")?.supersededById), false);
        assert.equal(Boolean(byContent.get("Editor is Vim")?.supersededById), false);
        assert.equal(Boolean(byContent.get("Browser is Chrome")?.supersededById), false);

        // Single-valued timezone correction UTC -> America/New_York supersedes UTC without rewriting original history
        const utcRow = byContent.get("Timezone is UTC");
        const nyRow = byContent.get("Timezone is America/New_York");
        assert.ok(utcRow && nyRow);
        assert.equal(utcRow.supersededById, nyRow.id);
        assert.equal(utcRow.content, "Timezone is UTC");
        assert.equal(nyRow.supersededById, null);

        // Verify actual retrieval surfaces (visible list, FTS, and hybrid search)
        const visible = db.listVisibleMemories(agent.id);
        assert.ok(visible.some((m) => m.content === "User uses Obsidian for notes"));
        assert.ok(visible.some((m) => m.content === "User uses Notion for planning"));
        assert.ok(visible.some((m) => m.content === "Timezone is America/New_York"));
        assert.equal(
          visible.some((m) => m.content === "Timezone is UTC"),
          false,
        );

        const obsidianHits = await db.searchMemoriesHybrid(agent.id, "Obsidian notes", {
          embeddingConfig: { preferredProvider: "local" },
        });
        assert.ok(obsidianHits.some((h) => h.content.includes("Obsidian")));

        const notionHits = await db.searchMemoriesHybrid(agent.id, "Notion planning", {
          embeddingConfig: { preferredProvider: "local" },
        });
        assert.ok(notionHits.some((h) => h.content.includes("Notion")));

        const tzHits = db.searchMemoriesFts(agent.id, "Timezone");
        assert.ok(tzHits.some((h) => h.content.includes("America/New_York")));
        assert.equal(
          tzHits.some((h) => h.content.includes("UTC")),
          false,
        );
      } finally {
        orch.dispose();
        db.close();
      }
    }
  });

  it("enforces agent, channel, and thread scope boundaries and allows explicit correction preview/apply without false conflicts", () => {
    const dir = makeTempDir("sapbot-memory-scope-");
    const db = new SapBotDatabase(path.join(dir, "scope.db"));
    const ws = new WorkspaceManager(path.join(dir, "work"));
    try {
      const a1 = db.createAgent({
        name: "AgentA",
        role: "Ops",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: ws.ensureAgentWorkspace("AgentA", "ag-a"),
        permissionMode: "workspace-only",
      }).agent;
      const a2 = db.createAgent({
        name: "AgentB",
        role: "Ops",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: ws.ensureAgentWorkspace("AgentB", "ag-b"),
        permissionMode: "workspace-only",
      }).agent;

      const t1 = db.createThread(a1.id, "Project 1");
      const t2 = db.createThread(a1.id, "Project 2");

      const a1t1Utc = db.createMemory({
        agentId: a1.id,
        content: "Timezone is UTC",
        tags: [],
        scope: "private",
        threadId: t1.id,
      });
      const a1t2Utc = db.createMemory({
        agentId: a1.id,
        content: "Timezone is UTC",
        tags: [],
        scope: "private",
        threadId: t2.id,
      });
      const a2Utc = db.createMemory({
        agentId: a2.id,
        content: "Timezone is UTC",
        tags: [],
        scope: "private",
      });

      // Updating thread 1 only supersedes thread 1, NOT thread 2 or AgentB
      db.createMemory({
        agentId: a1.id,
        content: "Timezone is Europe/London",
        tags: [],
        scope: "private",
        threadId: t1.id,
      });
      assert.ok(db.getMemory(a1t1Utc.id)?.supersededById);
      assert.equal(db.getMemory(a1t2Utc.id)?.supersededById, null);
      assert.equal(db.getMemory(a2Utc.id)?.supersededById, null);

      // previewMemoryCorrectionImpact must NOT falsely flag distinct-purpose preference
      db.createMemory({
        agentId: a1.id,
        content: "User uses Obsidian for notes",
        tags: [],
        scope: "private",
        threadId: t1.id,
      });
      const preview = previewMemoryCorrectionImpact(db, {
        agentId: a1.id,
        newContent: "User uses Notion for planning",
        scope: "private",
        threadId: t1.id,
      });
      assert.equal(preview.affectedMemories.length, 0);

      // Explicit correction on same purpose ("for notes") still works and preserves original row
      const applied = applyMemoryCorrectionWithScope(db, {
        agentId: a1.id,
        newContent: "User uses Logseq for notes",
        mode: "project-only",
        scope: "private",
        threadId: t1.id,
      });
      assert.equal(applied.applied, true);
      assert.equal(applied.supersededMemoryIds.length, 1);
      const original = db.getMemory(applied.supersededMemoryIds[0] ?? "");
      assert.equal(original?.content, "User uses Obsidian for notes");
    } finally {
      db.close();
    }
  });
});
