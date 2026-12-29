import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { computeIssueCompletionPercent } from "@sapbot/contracts";
import { HostBridgeServer, SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "./index.js";
import { createProjectIssueTools } from "./tools/builtin-project-tools.js";
import type { BuiltinToolDeps, ToolExecutionContext } from "./tools/builtin-types.js";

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

function bulkSeedIssues(
  db: SapBotDatabase,
  count: number,
  options: { openCount: number; projectId?: string | null; titlePrefix?: string },
): void {
  const doneCount = Math.max(0, count - options.openCount);
  const projectId = options.projectId ?? null;
  const prefix = options.titlePrefix ?? "Task";
  for (let i = 0; i < doneCount; i += 1) {
    db.createIssue({
      projectId,
      title: `${prefix} Done ${i + 1}`,
      description: "",
      acceptanceCriteria: "",
      estimatedCostUsd: 0,
      priority: "high",
      status: "done",
    });
  }
  for (let j = 0; j < options.openCount; j += 1) {
    db.createIssue({
      projectId,
      title: `${prefix} Open ${j + 1}`,
      description: "Pending follow-up item",
      acceptanceCriteria: "",
      estimatedCostUsd: 0,
      priority: "low",
      status: "backlog",
    });
  }
}

describe("Kanban stable pagination, full-dataset statistics, and completion rounding", () => {
  it("never rounds completion percentage up to 100% while at least one issue remains open", () => {
    assert.equal(computeIssueCompletionPercent(0, 0), 0);
    assert.equal(computeIssueCompletionPercent(0, 1), 0);
    assert.equal(computeIssueCompletionPercent(1, 1), 100);
    assert.equal(computeIssueCompletionPercent(199, 200), 99);
    assert.equal(computeIssueCompletionPercent(200, 201), 99);
    assert.equal(computeIssueCompletionPercent(500, 501), 99);
    assert.equal(computeIssueCompletionPercent(999, 1000), 99);
    assert.equal(computeIssueCompletionPercent(9999, 10000), 99);
    assert.equal(computeIssueCompletionPercent(10000, 10000), 100);
  });

  it("computes exact stats and paginates stably without duplicates across 0, 1, 199, 200, 201, 500, 501, and 1,000 issues", () => {
    for (const total of [0, 1, 199, 200, 201, 500, 501, 1000]) {
      const db = new SapBotDatabase(":memory:");
      try {
        const openCount = total === 0 ? 0 : 1;
        bulkSeedIssues(db, total, { openCount });

        const page1 = db.listIssuesPage({ limit: 100 });
        assert.equal(page1.total, total, `total mismatch for ${total}`);
        assert.equal(page1.stats.total, total);
        assert.equal(page1.stats.open, openCount);
        assert.equal(page1.stats.done, total - openCount);
        assert.equal(page1.stats.byStatus.backlog, openCount);
        assert.equal(page1.stats.byStatus.done, total - openCount);
        assert.equal(page1.issues.length, Math.min(100, total));
        assert.equal(page1.hasMore, total > 100);
        if (openCount > 0) {
          assert.ok(
            page1.stats.completionPercent < 100,
            `Expected <100% when open issues remain (total=${total})`,
          );
        } else {
          assert.equal(page1.stats.completionPercent, 0);
        }

        // Walk all pages via cursor and verify every single issue is reachable once with zero duplicates
        const visited = new Set<string>();
        let cursor: string | null = null;
        let currentPage = page1;
        let safety = 0;
        while (safety < 20) {
          safety += 1;
          for (const issue of currentPage.issues) {
            assert.equal(visited.has(issue.id), false, `Duplicate issue ${issue.id} at total=${total}`);
            visited.add(issue.id);
          }
          if (!currentPage.hasMore) break;
          cursor = currentPage.nextCursor;
          assert.ok(cursor, `Expected nextCursor when hasMore=true at total=${total}`);
          currentPage = db.listIssuesPage({ limit: 100, cursor });
        }
        assert.equal(visited.size, total, `Expected all ${total} issues to be reachable via cursor`);
        if (openCount > 0) {
          const allVisited = Array.from(visited);
          assert.ok(allVisited.length === total);
          const openPage = db.listIssuesPage({ status: "backlog", limit: 10 });
          assert.equal(openPage.issues.length, 1);
          assert.equal(openPage.issues[0]?.title, "Task Open 1");
          assert.ok(visited.has(openPage.issues[0]?.id ?? ""));
        }
      } finally {
        db.close();
      }
    }
  });

  it("handles 10,000 issues efficiently without loading the full dataset, supporting search, open_first sort, and project scoping", () => {
    const db = new SapBotDatabase(":memory:");
    try {
      const alpha = db.createProject({ name: "Alpha", description: "", status: "active", budgetUsd: 0 });
      const beta = db.createProject({ name: "Beta", description: "", status: "active", budgetUsd: 0 });
      bulkSeedIssues(db, 9950, { openCount: 1, projectId: alpha.id, titlePrefix: "Alpha" });
      bulkSeedIssues(db, 50, { openCount: 2, projectId: beta.id, titlePrefix: "Beta" });

      // Global page 1 loads only 100 rows while accurately reporting all 10,000 rows & 3 open tasks
      const globalPage = db.listIssuesPage({ limit: 100 });
      assert.equal(globalPage.issues.length, 100);
      assert.equal(globalPage.total, 10_000);
      assert.equal(globalPage.stats.open, 3);
      assert.equal(globalPage.stats.done, 9_997);
      assert.equal(globalPage.stats.completionPercent, 99);
      assert.equal(globalPage.hasMore, true);

      // open_first brings all 3 low-priority open tasks straight to the top of page 1
      const openFirst = db.listIssuesPage({ sort: "open_first", limit: 10 });
      assert.equal(
        openFirst.issues.slice(0, 3).every((i) => i.status === "backlog"),
        true,
      );

      // Server-side search finds the single low-priority open Alpha task out of 10,000 immediately
      const found = db.listIssuesPage({ search: "Alpha Open 1", limit: 20 });
      assert.equal(found.total, 1);
      assert.equal(found.issues.length, 1);
      assert.equal(found.issues[0]?.title, "Alpha Open 1");
      assert.equal(found.stats.open, 1);
      assert.equal(found.stats.completionPercent, 0);

      // Project-scoped stats stay strictly isolated
      const betaPage = db.listIssuesPage({ projectId: beta.id, limit: 20 });
      assert.equal(betaPage.total, 50);
      assert.equal(betaPage.stats.open, 2);
      assert.equal(betaPage.stats.done, 48);
      assert.equal(betaPage.stats.completionPercent, 96);
      assert.equal(betaPage.hasMore, true);
      assert.equal(
        betaPage.issues.every((i) => i.projectId === beta.id),
        true,
      );

      // Updating a task status updates aggregate stats accurately
      const target = found.issues[0];
      assert.ok(target);
      db.updateIssue({ id: target.id, status: "done" });
      const afterStats = db.getIssueStats();
      assert.equal(afterStats.total, 10_000);
      assert.equal(afterStats.open, 2);
      assert.equal(afterStats.done, 9_998);
      assert.equal(afterStats.completionPercent, 99);
    } finally {
      db.close();
    }
  });

  it("exposes paginated stats on GET /api/issues, /api/command-center/overview, /api/artifacts, /api/swarms, and list_issues tool", async () => {
    const dir = makeTempDir("sapbot-kanban-api-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "ws"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator: orch, host: "127.0.0.1", port: 0, mode: "local" });
    try {
      const agent = orch.createAgent({
        name: "Planner",
        role: "Coordinator",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Test",
        permissionMode: "workspace-only",
      });
      const proj = db.createProject({ name: "Core", description: "", status: "active", budgetUsd: 0 });
      bulkSeedIssues(db, 201, { openCount: 1, projectId: proj.id, titlePrefix: "Core" });
      for (let i = 0; i < 4; i += 1) {
        db.createArtifact({
          title: `Doc ${i + 1}`,
          kind: "markdown",
          content: "Body",
          agentId: agent.id,
        });
      }

      const info = await bridge.start();
      const token = bridge.getToken();
      const base = `http://127.0.0.1:${info.port}`;
      const headers = { Authorization: `Bearer ${token}` };

      const page1Res = await fetch(`${base}/api/issues?limit=100`, { headers });
      assert.equal(page1Res.status, 200);
      const page1 = (await page1Res.json()) as {
        issues: Array<{ id: string; title: string; status: string }>;
        total: number;
        loaded: number;
        hasMore: boolean;
        nextCursor: string | null;
        stats: { total: number; open: number; done: number; completionPercent: number };
      };
      assert.equal(page1.issues.length, 100);
      assert.equal(page1.total, 201);
      assert.equal(page1.loaded, 100);
      assert.equal(page1.hasMore, true);
      assert.ok(page1.nextCursor);
      assert.equal(page1.stats.open, 1);
      assert.equal(page1.stats.done, 200);
      assert.equal(page1.stats.completionPercent, 99);

      const page2Res = await fetch(
        `${base}/api/issues?limit=100&cursor=${encodeURIComponent(page1.nextCursor)}`,
        { headers },
      );
      const page2 = (await page2Res.json()) as typeof page1;
      assert.equal(page2.issues.length, 100);
      assert.equal(page2.hasMore, true);
      assert.ok(page2.nextCursor);

      const page3Res = await fetch(
        `${base}/api/issues?limit=100&cursor=${encodeURIComponent(page2.nextCursor)}`,
        { headers },
      );
      const page3 = (await page3Res.json()) as typeof page1;
      assert.equal(page3.issues.length, 1);
      assert.equal(page3.hasMore, false);
      assert.equal(page3.issues[0]?.title, "Core Open 1");

      // Overview API exposes full global issue summary independent of Kanban page size
      const ovRes = await fetch(`${base}/api/command-center/overview`, { headers });
      assert.equal(ovRes.status, 200);
      const ovJson = (await ovRes.json()) as {
        overview: { issues?: { total: number; open: number; done: number; completionPercent: number } };
      };
      assert.deepEqual(ovJson.overview.issues, {
        total: 201,
        open: 1,
        done: 200,
        completionPercent: 99,
        byStatus: { backlog: 1, in_progress: 0, review: 0, blocked: 0, done: 200 },
      });

      // Artifacts & Swarms endpoints expose total and hasMore
      const artRes = await fetch(`${base}/api/artifacts?limit=2`, { headers });
      const artJson = (await artRes.json()) as { artifacts: unknown[]; total: number; hasMore: boolean };
      assert.equal(artJson.artifacts.length, 2);
      assert.equal(artJson.total, 4);
      assert.equal(artJson.hasMore, true);

      const swRes = await fetch(`${base}/api/swarms?limit=10`, { headers });
      const swJson = (await swRes.json()) as { swarms: unknown[]; total: number; hasMore: boolean };
      assert.equal(swJson.total, 0);
      assert.equal(swJson.hasMore, false);

      // Agent list_issues tool reports full stats and pagination metadata
      const listTool = createProjectIssueTools({ db } as unknown as BuiltinToolDeps).find(
        (t) => t.name === "list_issues",
      );
      assert.ok(listTool);
      const toolOut = JSON.parse(
        await listTool.execute({ limit: 50 }, {
          agent,
          threadId: "t1",
          messageId: "m1",
        } as unknown as ToolExecutionContext),
      ) as {
        count: number;
        total: number;
        hasMore: boolean;
        stats: { open: number; completionPercent: number };
      };
      assert.equal(toolOut.count, 50);
      assert.equal(toolOut.total, 201);
      assert.equal(toolOut.hasMore, true);
      assert.equal(toolOut.stats.open, 1);
      assert.equal(toolOut.stats.completionPercent, 99);
    } finally {
      await bridge.stop();
      orch.dispose();
      db.close();
    }
  });
});
