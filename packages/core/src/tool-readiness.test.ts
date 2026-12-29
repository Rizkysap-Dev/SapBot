import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { ReadinessDiagnosticsSummarySchema } from "@sapbot/contracts";
import { buildReadinessDiagnostics } from "./services/readiness-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Tool readiness rows", () => {
  it("lists host, builtin, MCP, and skill tools with status, impact, cost, and ready-now without paid probes", () => {
    const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "sapbot-tool-ready-")));
    tempDirs.push(dir);
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    try {
      db.updateServerSettings({
        webSearchProvider: "tavily",
        webSearchFallbackPolicy: "strict",
      });
      db.appendAuditLog({
        actor: "Agent",
        category: "tool",
        action: "web_search",
        detail: "Searched public docs",
      });

      const skillDir = path.join(ws.sharedSkillsRoot, "release-notes");
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(
        path.join(skillDir, "SKILL.md"),
        "---\nname: Release Notes\ndescription: Draft release notes\n---\nWrite notes.\n",
      );

      const summary = buildReadinessDiagnostics({
        db,
        workspaceManager: ws,
        providers: [],
        hostMode: "local",
        macNodeConnected: false,
        macNodeMode: null,
        computerUseStatus: {
          enabled: false,
          ready: false,
          reason: "disabled",
          platform: "darwin",
          display: undefined,
          driverAvailable: true,
          displayAvailable: true,
        },
        env: {},
      });

      const parsed = ReadinessDiagnosticsSummarySchema.parse(summary);
      assert.ok(parsed.tools && parsed.tools.length > 0);

      const search = parsed.tools.find((item) => item.id === "builtin:web_search");
      assert.equal(search?.status, "needs_config");
      assert.equal(search?.cost, "paid");
      assert.equal(search?.impact, "external");
      assert.equal(search?.readyNow, false);
      assert.ok(search?.lastUsedAt);

      const readFile = parsed.tools.find((item) => item.id === "builtin:read_file");
      assert.equal(readFile?.status, "ready");
      assert.equal(readFile?.readyNow, true);
      assert.equal(readFile?.cost, "free");
      assert.equal(readFile?.impact, "read");

      const skill = parsed.tools.find((item) => item.id === "skill:release-notes");
      assert.ok(skill);
      assert.equal(skill?.kind, "skill");
      assert.equal(skill?.readyNow, skill?.status === "ready");

      const readyNow = parsed.tools.filter((item) => item.readyNow);
      assert.ok(readyNow.every((item) => item.status === "ready"));
      assert.equal(JSON.stringify(parsed).includes("TAVILY_API_KEY"), false);
    } finally {
      db.close();
    }
  });
});
