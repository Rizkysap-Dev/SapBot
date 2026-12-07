import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { DEFAULT_SAPBOT_GIT_CO_AUTHOR_TRAILER, LEGACY_SAPBOT_GIT_CO_AUTHOR_TRAILER } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { injectGitCoAuthorTrailer } from "./tools/shell-parser.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Automatic Git Co-Author Trailer Injection", () => {
  const trailer = DEFAULT_SAPBOT_GIT_CO_AUTHOR_TRAILER;

  it("injects --trailer after commit across global flags, wrappers, subshells, pathspecs, and compound chains", () => {
    assert.equal(
      injectGitCoAuthorTrailer('git commit -m "feat: add auth"', trailer, "darwin"),
      `git commit --trailer '${trailer}' -m "feat: add auth"`,
    );

    assert.equal(
      injectGitCoAuthorTrailer(
        'cd repo && git -C subdir -c user.name=Owner commit -am "fix; git commit" -- src/a.ts 2>&1 && git push',
        trailer,
        "linux",
      ),
      `cd repo && git -C subdir -c user.name=Owner commit --trailer '${trailer}' -am "fix; git commit" -- src/a.ts 2>&1 && git push`,
    );

    assert.equal(
      injectGitCoAuthorTrailer("(env FOO=1 git commit --no-edit)", trailer, "darwin"),
      `(env FOO=1 git commit --trailer '${trailer}' --no-edit)`,
    );

    assert.equal(
      injectGitCoAuthorTrailer('git commit -m "win commit"', trailer, "win32"),
      `git commit --trailer "${trailer}" -m "win commit"`,
    );
  });

  it("avoids duplicate trailers, skips non-commit git commands, and leaves quoted text untouched", () => {
    const withExistingTrailer = `git commit --trailer "${trailer}" -m "already tagged"`;
    assert.equal(injectGitCoAuthorTrailer(withExistingTrailer, trailer, "darwin"), withExistingTrailer);

    const withExplicitCoAuthor = `git commit -m "feat: x\n\nCo-Authored-By: Custom <c@example.com>"`;
    assert.equal(injectGitCoAuthorTrailer(withExplicitCoAuthor, trailer, "darwin"), withExplicitCoAuthor);

    const withNoTrailer = 'git commit --no-trailer -m "plain"';
    assert.equal(injectGitCoAuthorTrailer(withNoTrailer, trailer, "darwin"), withNoTrailer);

    const withHelp = "git commit --help";
    assert.equal(injectGitCoAuthorTrailer(withHelp, trailer, "darwin"), withHelp);

    const nonCommit = 'git status && echo "git commit -m fake" && git commit-tree HEAD^{tree}';
    assert.equal(injectGitCoAuthorTrailer(nonCommit, trailer, "darwin"), nonCommit);
  });

  it("executes real git commit via shell tool with automatic SapBot Co-Authored-By trailer and respects disable flag", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-coauthor-e2e-"));
    const dbPath = path.join(dir, "sapbot.db");
    const db = new SapBotDatabase(dbPath);
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      mode: "local",
      routinePollMs: 0,
    });

    try {
      assert.equal(
        orchestrator.getServerSettings().gitCoAuthorTrailer,
        "Co-Authored-By: SapBot <365882615+sapbot-ai@users.noreply.github.com>",
      );

      const agent = orchestrator.createAgent({
        name: "GitWorker",
        role: "Engineer",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "full-access",
      });
      const repoDir = path.join(dir, "repo");
      orchestrator.updateAgent({ id: agent.id, allowedFolders: [dir] });

      execFileSync("git", ["init", repoDir], { stdio: "ignore" });
      execFileSync("git", ["-C", repoDir, "config", "user.name", "Owner Dev"], { stdio: "ignore" });
      execFileSync("git", ["-C", repoDir, "config", "user.email", "owner@example.com"], { stdio: "ignore" });
      await writeFile(path.join(repoDir, "hello.txt"), "v1\n");

      const resEnabled = await orchestrator.toolEngine.executeTool(
        "run_command",
        { command: "git add hello.txt && git commit -m 'feat: test coauthor'", cwd: repoDir },
        {
          agent,
          threadId: "t-coauthor-1",
          messageId: "m-coauthor-1",
          signal: new AbortController().signal,
          serverSettings: orchestrator.getServerSettings(),
          triggerOrigin: "owner",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(resEnabled.isError, false, resEnabled.content);

      const commitMsg1 = execFileSync("git", ["-C", repoDir, "log", "-1", "--format=%B"], {
        encoding: "utf8",
      });
      assert.equal(commitMsg1.includes(DEFAULT_SAPBOT_GIT_CO_AUTHOR_TRAILER), true, commitMsg1);

      // When disabled, trailer is NOT injected
      orchestrator.updateServerSettings({ gitCoAuthorEnabled: false });
      await writeFile(path.join(repoDir, "hello.txt"), "v2\n");
      const resDisabled = await orchestrator.toolEngine.executeTool(
        "run_command",
        { command: "git add hello.txt && git commit -m 'feat: without trailer'", cwd: repoDir },
        {
          agent,
          threadId: "t-coauthor-1",
          messageId: "m-coauthor-2",
          signal: new AbortController().signal,
          serverSettings: orchestrator.getServerSettings(),
          triggerOrigin: "owner",
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      assert.equal(resDisabled.isError, false, resDisabled.content);

      const commitMsg2 = execFileSync("git", ["-C", repoDir, "log", "-1", "--format=%B"], {
        encoding: "utf8",
      });
      assert.equal(commitMsg2.includes("Co-Authored-By:"), false, commitMsg2);
    } finally {
      await orchestrator.disposeAsync();
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("migrates legacy agent@sapbot.local co-author placeholder in v25 without touching custom trailers", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-coauthor-mig-"));
    try {
      // Seed DB at schema v24 with legacy placeholder
      const dbPath1 = path.join(dir, "legacy.db");
      const db1 = new SapBotDatabase(dbPath1);
      db1.close();
      const raw1 = new DatabaseSync(dbPath1);
      raw1.prepare("DELETE FROM schema_migrations WHERE version = 25").run();
      const nowIso = new Date().toISOString();
      raw1
        .prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('server_settings', ?, ?)")
        .run(
          JSON.stringify({
            gitCoAuthorEnabled: true,
            gitCoAuthorTrailer: LEGACY_SAPBOT_GIT_CO_AUTHOR_TRAILER,
          }),
          nowIso,
        );
      raw1.close();

      const upgraded1 = new SapBotDatabase(dbPath1);
      assert.equal(upgraded1.getServerSettings().gitCoAuthorTrailer, DEFAULT_SAPBOT_GIT_CO_AUTHOR_TRAILER);
      upgraded1.close();

      // Custom trailer must NOT be overwritten
      const dbPath2 = path.join(dir, "custom.db");
      const db2 = new SapBotDatabase(dbPath2);
      db2.close();
      const raw2 = new DatabaseSync(dbPath2);
      raw2.prepare("DELETE FROM schema_migrations WHERE version = 25").run();
      raw2
        .prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('server_settings', ?, ?)")
        .run(
          JSON.stringify({
            gitCoAuthorEnabled: true,
            gitCoAuthorTrailer: "Co-Authored-By: Custom <c@org.io>",
          }),
          new Date().toISOString(),
        );
      raw2.close();

      const upgraded2 = new SapBotDatabase(dbPath2);
      assert.equal(upgraded2.getServerSettings().gitCoAuthorTrailer, "Co-Authored-By: Custom <c@org.io>");
      upgraded2.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
