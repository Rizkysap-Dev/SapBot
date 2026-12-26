import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { BUILTIN_TOOL_GROUPS } from "@sapbot/contracts";
import {
  extractTextFromDocxBuffer,
  extractTextFromPptxBuffer,
  extractTextFromXlsxBuffer,
  parseRssOrAtomFeed,
  WorkspaceManager,
} from "./index.js";
import { createZipArchive } from "./services/instance-transfer.js";
import { SapBotDatabase } from "./storage/database.js";
import { createDocumentAndGitTools } from "./tools/builtin-document-git-tools.js";
import type { BuiltinToolDeps, ToolExecutionContext } from "./tools/builtin-types.js";
import { isUntrustedExternalToolName } from "./tools/external-content-guard.js";
import { classifyToolRiskTier } from "./tools/tool-security.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Stage 4: Built-in Tools & Exposure Overhaul", () => {
  it("exposes all new built-in and GitHub/Apple tools in BUILTIN_TOOL_GROUPS with EN & ID copy", () => {
    const allNames = new Set(BUILTIN_TOOL_GROUPS.flatMap((g) => g.tools.map((t) => t.name)));
    for (const expected of [
      "read_document",
      "fetch_rss_feed",
      "git_status_diff",
      "apply_patch",
      "github_list_prs",
      "github_get_pr",
      "github_create_comment",
      "github_search_code",
      "apple_app",
    ]) {
      assert.equal(allNames.has(expected), true, `Missing ${expected} in BUILTIN_TOOL_GROUPS`);
    }
    for (const group of BUILTIN_TOOL_GROUPS) {
      assert.ok(group.label.length > 2);
      assert.ok(group.labelId.length > 2);
      for (const tool of group.tools) {
        assert.ok(tool.label.length > 2);
        assert.ok(tool.labelId.length > 2);
      }
    }
  });

  it("extracts text from DOCX, XLSX, and PPTX archives and supports read_document pagination", async () => {
    const docxZip = createZipArchive([
      {
        name: "word/document.xml",
        data: Buffer.from(
          '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>Hello SapBot &amp; Docs</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>',
          "utf8",
        ),
      },
    ]);
    const docxText = extractTextFromDocxBuffer(docxZip);
    assert.ok(docxText.includes("Hello SapBot & Docs"));
    assert.ok(docxText.includes("Second paragraph"));

    const xlsxZip = createZipArchive([
      {
        name: "xl/sharedStrings.xml",
        data: Buffer.from(
          '<?xml version="1.0"?><sst><si><t>Revenue</t></si><si><t>Q4</t></si></sst>',
          "utf8",
        ),
      },
      {
        name: "xl/worksheets/sheet1.xml",
        data: Buffer.from(
          '<?xml version="1.0"?><worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c><v>4200</v></c></row></sheetData></worksheet>',
          "utf8",
        ),
      },
    ]);
    const xlsxText = extractTextFromXlsxBuffer(xlsxZip);
    assert.ok(xlsxText.includes("Revenue\tQ4\t4200"));

    const pptxZip = createZipArchive([
      {
        name: "ppt/slides/slide1.xml",
        data: Buffer.from(
          '<?xml version="1.0"?><p:sld><a:t>Launch Deck</a:t><a:t>Stage 4 Ready</a:t></p:sld>',
          "utf8",
        ),
      },
    ]);
    const pptxText = extractTextFromPptxBuffer(pptxZip);
    assert.ok(pptxText.includes("Launch Deck"));
    assert.ok(pptxText.includes("Stage 4 Ready"));

    // End-to-end read_document execution
    const root = makeTempDir("sapbot-stage4-doc-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const wsManager = new WorkspaceManager(path.join(root, "ws"));
    const agentWs = wsManager.ensureAgentWorkspace("DocBot", "agent-doc-1");
    const { agent } = db.createAgent({
      id: "agent-doc-1",
      name: "DocBot",
      role: "Analyst",
      accent: "sky",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "Test",
      permissionMode: "workspace-only",
      workspacePath: agentWs,
    });
    const docxPath = path.join(agentWs, "report.docx");
    writeFileSync(docxPath, docxZip);

    const tools = createDocumentAndGitTools({
      db,
      workspaceManager: wsManager,
    } as unknown as BuiltinToolDeps);
    const readDocTool = tools.find((t) => t.name === "read_document");
    assert.ok(readDocTool);
    const ctx = {
      agent,
      threadId: "t1",
      messageId: "m1",
      signal: new AbortController().signal,
      serverSettings: db.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    } as unknown as ToolExecutionContext;

    const rawRes = await readDocTool.execute({ path: "report.docx" }, ctx);
    const parsed = JSON.parse(rawRes) as { format: string; content: string; hasMore: boolean };
    assert.equal(parsed.format, "docx");
    assert.ok(parsed.content.includes("Hello SapBot & Docs"));
    assert.equal(parsed.hasMore, false);
    db.close();
  });

  it("parses both RSS 2.0 and Atom feeds cleanly", () => {
    const rssXml = `<?xml version="1.0"?>
      <rss version="2.0"><channel>
        <title>Engineering Feed</title>
        <link>https://example.com</link>
        <item>
          <title><![CDATA[Release 1.0 & Beyond]]></title>
          <link>https://example.com/posts/1</link>
          <pubDate>Mon, 26 Dec 2026 10:00:00 GMT</pubDate>
          <description><p>Fast &amp; clean release.</p></description>
        </item>
      </channel></rss>`;
    const rss = parseRssOrAtomFeed(rssXml, 5);
    assert.equal(rss.format, "rss");
    assert.equal(rss.feedTitle, "Engineering Feed");
    assert.equal(rss.items.length, 1);
    assert.equal(rss.items[0]?.title, "Release 1.0 & Beyond");
    assert.equal(rss.items[0]?.summary, "Fast & clean release.");

    const atomXml = `<?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Atom Updates</title>
        <link href="https://example.org" />
        <entry>
          <title>New Protocol Spec</title>
          <link rel="alternate" href="https://example.org/spec" />
          <updated>2026-12-26T12:00:00Z</updated>
          <author><name>Rizky</name></author>
          <summary>Structured summary text.</summary>
        </entry>
      </feed>`;
    const atom = parseRssOrAtomFeed(atomXml, 5);
    assert.equal(atom.format, "atom");
    assert.equal(atom.items[0]?.author, "Rizky");
    assert.equal(atom.items[0]?.link, "https://example.org/spec");
  });

  it("applies multi-hunk patches atomically and inspects git_status_diff", async () => {
    const root = makeTempDir("sapbot-stage4-git-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const wsManager = new WorkspaceManager(path.join(root, "ws"));
    const agentWs = wsManager.ensureAgentWorkspace("CodeBot", "agent-code-1");
    const { agent } = db.createAgent({
      id: "agent-code-1",
      name: "CodeBot",
      role: "Engineer",
      accent: "emerald",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "Test",
      permissionMode: "workspace-only",
      workspacePath: agentWs,
    });

    execFileSync("git", ["init", "-b", "main"], { cwd: agentWs });
    execFileSync("git", ["config", "user.email", "test@sapbot.local"], { cwd: agentWs });
    execFileSync("git", ["config", "user.name", "SapBot Test"], { cwd: agentWs });
    const targetFile = path.join(agentWs, "app.ts");
    writeFileSync(targetFile, "const a = 1;\nconst b = 2;\nconst c = 3;\n", "utf8");
    execFileSync("git", ["add", "app.ts"], { cwd: agentWs });
    execFileSync("git", ["commit", "-m", "init"], { cwd: agentWs });

    const tools = createDocumentAndGitTools({
      db,
      workspaceManager: wsManager,
    } as unknown as BuiltinToolDeps);
    const applyPatchTool = tools.find((t) => t.name === "apply_patch");
    const gitStatusTool = tools.find((t) => t.name === "git_status_diff");
    assert.ok(applyPatchTool);
    assert.ok(gitStatusTool);

    const ctx = {
      agent,
      threadId: "t1",
      messageId: "m1",
      signal: new AbortController().signal,
      serverSettings: db.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    } as unknown as ToolExecutionContext;

    // Atomic rollback check: second hunk missing -> file untouched!
    await assert.rejects(
      () =>
        applyPatchTool.execute(
          {
            path: "app.ts",
            hunks: [
              { find: "const a = 1;", replace: "const a = 10;" },
              { find: "const doesNotExist = 99;", replace: "const x = 0;" },
            ],
          },
          ctx,
        ),
      /not found/i,
    );
    assert.equal(readFileSync(targetFile, "utf8"), "const a = 1;\nconst b = 2;\nconst c = 3;\n");

    // Valid multi-hunk patch succeeds
    const patchRes = JSON.parse(
      await applyPatchTool.execute(
        {
          path: "app.ts",
          hunks: [
            { find: "const a = 1;", replace: "const a = 10;" },
            { find: "const c = 3;", replace: "const c = 30;" },
          ],
        },
        ctx,
      ),
    ) as { ok: boolean; hunksApplied: number };
    assert.equal(patchRes.ok, true);
    assert.equal(patchRes.hunksApplied, 2);
    assert.equal(readFileSync(targetFile, "utf8"), "const a = 10;\nconst b = 2;\nconst c = 30;\n");

    // git_status_diff reports branch, modified status, commit, and unified diff
    const gitRes = JSON.parse(await gitStatusTool.execute({}, ctx)) as {
      branch: string;
      clean: boolean;
      status: string[];
      recentCommits: string[];
      diff: string;
    };
    assert.equal(gitRes.branch, "main");
    assert.equal(gitRes.clean, false);
    assert.ok(gitRes.status.some((line) => line.includes("app.ts")));
    assert.ok(gitRes.recentCommits.some((line) => line.includes("init")));
    assert.ok(gitRes.diff.includes("const a = 10;"));

    db.close();
  });

  it("enforces untrusted content screening, external write confirmations, and connected connector prompt advertising", () => {
    assert.equal(isUntrustedExternalToolName("fetch_rss_feed"), true);
    assert.equal(isUntrustedExternalToolName("github_list_prs"), true);
    assert.equal(isUntrustedExternalToolName("github_get_pr"), true);
    assert.equal(isUntrustedExternalToolName("github_search_code"), true);
    assert.equal(isUntrustedExternalToolName("apple_app"), true);

    const commentRisk = classifyToolRiskTier({
      toolName: "github_create_comment",
      toolRisk: "external",
      args: { repo: "owner/repo", issueNumber: 1, body: "LGTM" },
    });
    assert.equal(commentRisk.requiresExplicitExternalWriteConfirmation, true);
    assert.equal(commentRisk.externalWriteTarget, "GitHub Comment");

    const root = makeTempDir("sapbot-stage4-prompt-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const wsManager = new WorkspaceManager(path.join(root, "ws"));
    const agentWs = wsManager.ensureAgentWorkspace("PromptBot", "agent-prompt-1");
    const { agent } = db.createAgent({
      id: "agent-prompt-1",
      name: "PromptBot",
      role: "Assistant",
      accent: "violet",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "Helpful assistant",
      permissionMode: "workspace-only",
      workspacePath: agentWs,
    });

    const parts = wsManager.buildCacheSafePromptParts(agent, [], [], {
      connectedConnectors: [
        { name: "Google Workspace", tools: ["gmail_search", "gcal_list_events"] },
        { name: "GitHub", tools: ["github_list_prs", "github_search_code"] },
      ],
    });
    assert.ok(parts.systemPrompt.includes("read_document"));
    assert.ok(parts.systemPrompt.includes("fetch_rss_feed"));
    assert.ok(parts.turnContext.includes("Connected Native Connectors"));
    assert.ok(parts.turnContext.includes("Google Workspace"));
    assert.ok(parts.turnContext.includes("github_list_prs"));

    db.close();
  });
});
