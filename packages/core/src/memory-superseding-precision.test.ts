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

describe("SB-033 & SB-005: Memory superseding precision, retrieval fidelity, and scope isolation", () => {
  it("matches audit logic.ts matrix: coexisting tool preferences and additive statements never auto-supersede while single-valued attributes do", () => {
    const check = (existing: string, incoming: string) =>
      Boolean(
        findSupersededMemoryCandidate(incoming, [{ content: existing } as never], {
          scope: "private",
          channelId: null,
          threadId: null,
        }),
      );

    // Coexisting multi-tool & distinct-purpose preferences MUST NOT supersede (both directions)
    assert.equal(check("Saya menggunakan GitHub", "Saya menggunakan Notion"), false);
    assert.equal(check("Saya menggunakan Notion", "Saya menggunakan GitHub"), false);
    assert.equal(check("Rizky pakai Obsidian untuk catatan", "Rizky pakai Notion untuk rencana"), false);
    assert.equal(check("Rizky pakai Notion untuk rencana", "Rizky pakai Obsidian untuk catatan"), false);
    assert.equal(
      check("Pengguna pakai Obsidian untuk catatan", "Pengguna pakai Notion untuk rencana"),
      false,
    );
    assert.equal(check("Pengguna pakai Obsidian untuk catatan", "Pengguna pakai Notion"), false);

    // Additive and punctuation-only statements MUST NOT supersede
    assert.equal(check("Saya menggunakan GitHub", "Saya menggunakan GitHub."), false);
    assert.equal(check("Saya menggunakan GitHub", "Saya menggunakan GitHub juga"), false);
    assert.equal(check("User uses Obsidian for notes", "User also uses Notion for notes"), false);

    // Genuine single-valued attribute corrections & exact same-purpose replacements DO supersede
    assert.equal(check("Zona waktu adalah UTC", "Zona waktu adalah WIB"), true);
    assert.equal(check("Editor adalah Vim", "Browser adalah Chrome"), false);
    assert.equal(check("Pengguna pakai Obsidian untuk catatan", "Pengguna pakai Logseq untuk catatan"), true);
  });

  it("reproduces memory.ts in SQLite in both orders and verifies active retrieval (hybrid + FTS + visible list) and original history preservation", async () => {
    for (const order of ["forward", "reverse"] as const) {
      const dir = makeTempDir(`sapbot-sb033-${order}-`);
      const db = new SapBotDatabase(path.join(dir, "synthetic.db"));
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
            ? ["Pengguna pakai Obsidian untuk catatan", "Pengguna pakai Notion untuk rencana"]
            : ["Pengguna pakai Notion untuk rencana", "Pengguna pakai Obsidian untuk catatan"];

        for (const content of [
          ...toolPrefs,
          "Zona waktu adalah UTC",
          "Zona waktu adalah WIB",
          "Editor adalah Vim",
          "Browser adalah Chrome",
        ]) {
          db.createMemory({ agentId: agent.id, content, tags: [], scope: "private" });
        }

        const allRows = db.listMemories(agent.id);
        const byContent = new Map(allRows.map((m) => [m.content, m]));

        // Distinct-purpose preferences stay active in BOTH orders
        assert.equal(Boolean(byContent.get("Pengguna pakai Obsidian untuk catatan")?.supersededById), false);
        assert.equal(Boolean(byContent.get("Pengguna pakai Notion untuk rencana")?.supersededById), false);
        assert.equal(Boolean(byContent.get("Editor adalah Vim")?.supersededById), false);
        assert.equal(Boolean(byContent.get("Browser adalah Chrome")?.supersededById), false);

        // Single-valued timezone correction UTC -> WIB supersedes UTC without rewriting original history
        const utcRow = byContent.get("Zona waktu adalah UTC");
        const wibRow = byContent.get("Zona waktu adalah WIB");
        assert.ok(utcRow && wibRow);
        assert.equal(utcRow.supersededById, wibRow.id);
        assert.equal(utcRow.content, "Zona waktu adalah UTC");
        assert.equal(wibRow.supersededById, null);

        // Verify actual retrieval surfaces (visible list, FTS, and hybrid search)
        const visible = db.listVisibleMemories(agent.id);
        assert.ok(visible.some((m) => m.content === "Pengguna pakai Obsidian untuk catatan"));
        assert.ok(visible.some((m) => m.content === "Pengguna pakai Notion untuk rencana"));
        assert.ok(visible.some((m) => m.content === "Zona waktu adalah WIB"));
        assert.equal(
          visible.some((m) => m.content === "Zona waktu adalah UTC"),
          false,
        );

        const obsidianHits = await db.searchMemoriesHybrid(agent.id, "Obsidian catatan", {
          embeddingConfig: { preferredProvider: "local" },
        });
        assert.ok(obsidianHits.some((h) => h.content.includes("Obsidian")));

        const notionHits = await db.searchMemoriesHybrid(agent.id, "Notion rencana", {
          embeddingConfig: { preferredProvider: "local" },
        });
        assert.ok(notionHits.some((h) => h.content.includes("Notion")));

        const tzHits = db.searchMemoriesFts(agent.id, "Zona waktu");
        assert.ok(tzHits.some((h) => h.content.includes("WIB")));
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
    const dir = makeTempDir("sapbot-sb033-scope-");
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
        content: "Zona waktu adalah UTC",
        tags: [],
        scope: "private",
        threadId: t1.id,
      });
      const a1t2Utc = db.createMemory({
        agentId: a1.id,
        content: "Zona waktu adalah UTC",
        tags: [],
        scope: "private",
        threadId: t2.id,
      });
      const a2Utc = db.createMemory({
        agentId: a2.id,
        content: "Zona waktu adalah UTC",
        tags: [],
        scope: "private",
      });

      // Updating thread 1 only supersedes thread 1, NOT thread 2 or AgentB
      db.createMemory({
        agentId: a1.id,
        content: "Zona waktu adalah WIB",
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
        content: "Pengguna pakai Obsidian untuk catatan",
        tags: [],
        scope: "private",
        threadId: t1.id,
      });
      const preview = previewMemoryCorrectionImpact(db, {
        agentId: a1.id,
        newContent: "Pengguna pakai Notion untuk rencana",
        scope: "private",
        threadId: t1.id,
      });
      assert.equal(preview.affectedMemories.length, 0);

      // Explicit correction on same purpose ("untuk catatan") still works and preserves original row
      const applied = applyMemoryCorrectionWithScope(db, {
        agentId: a1.id,
        newContent: "Pengguna pakai Logseq untuk catatan",
        mode: "project-only",
        scope: "private",
        threadId: t1.id,
      });
      assert.equal(applied.applied, true);
      assert.equal(applied.supersededMemoryIds.length, 1);
      const original = db.getMemory(applied.supersededMemoryIds[0] ?? "");
      assert.equal(original?.content, "Pengguna pakai Obsidian untuk catatan");
    } finally {
      db.close();
    }
  });
});
