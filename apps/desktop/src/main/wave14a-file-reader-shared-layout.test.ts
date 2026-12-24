import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "@sapbot/core";
import {
  extractDirectoryContextCandidates,
  resolveInlineFileChipTarget,
} from "../shared/attachment-helpers.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");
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

describe("Wave 14A — Smart File Resolution, Spacious Reader Modal, Shared Files & Layout Fixes", () => {
  it("14A-1: resolves bare filename chips using same-message directory context and expands clickable file types", () => {
    const msg = [
      "2. Siapkan Paket Aset Bersih di `/data/sapbot/SapBot/Shared/affiliate-benchmark-v2/` :",
      "- `README_FACT_SUMMARY.md` berisi maksimal 2-3 poin",
      "- `config.json` dan `script.py`",
    ].join("\n");

    const candidates = extractDirectoryContextCandidates(msg, "README_FACT_SUMMARY.md");
    assert.equal(candidates[0], "/data/sapbot/SapBot/Shared/affiliate-benchmark-v2/README_FACT_SUMMARY.md");
    assert.equal(candidates[candidates.length - 1], "README_FACT_SUMMARY.md");

    assert.equal(resolveInlineFileChipTarget("README_FACT_SUMMARY.md"), "README_FACT_SUMMARY.md");
    assert.equal(resolveInlineFileChipTarget("config.json"), "config.json");
    assert.equal(resolveInlineFileChipTarget("scripts/build_video.py"), "scripts/build_video.py");
    assert.equal(resolveInlineFileChipTarget("index.ts"), null);
    assert.equal(resolveInlineFileChipTarget("preview.png"), "preview.png");
    assert.equal(resolveInlineFileChipTarget("https://example.com/a.md"), null);
  });

  it("14A-1 & 14A-3: orchestrator.readFilePreview resolves bare filenames inside Shared subfolders safely & listFiles supports Shared/", async () => {
    const root = makeTempDir("sapbot-wave14a-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "SapBot"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });

    const agent = orch.createAgent({
      name: "Content Creator",
      role: "Creator",
      accent: "sky",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "Create content.",
      permissionMode: "workspace-only",
    });

    const olderDir = path.join(ws.sharedRoot, "affiliate-batch1");
    const newerDir = path.join(ws.sharedRoot, "affiliate-benchmark-v2");
    mkdirSync(olderDir, { recursive: true });
    mkdirSync(newerDir, { recursive: true });

    const olderFile = path.join(olderDir, "README_FACT_SUMMARY.md");
    const newerFile = path.join(newerDir, "README_FACT_SUMMARY.md");
    writeFileSync(olderFile, "# Old summary\n");
    writeFileSync(newerFile, "# Benchmark v2 summary\n");
    const tOld = new Date("2026-12-16T00:00:00Z");
    const tNew = new Date("2026-12-18T00:00:00Z");
    utimesSync(olderFile, tOld, tOld);
    utimesSync(newerFile, tNew, tNew);

    // Also place a protected .env in Shared to ensure smart search NEVER exposes it
    writeFileSync(path.join(newerDir, ".env"), "SECRET=123\n");

    const preview = orch.readFilePreview(agent.id, "README_FACT_SUMMARY.md");
    assert.equal(preview.isBinary, false);
    assert.ok(preview.content.includes("Benchmark v2 summary"));
    assert.ok(preview.resolvedPath?.endsWith(path.join("affiliate-benchmark-v2", "README_FACT_SUMMARY.md")));

    assert.throws(() => orch.readFilePreview(agent.id, ".env"), /protected/i);
    assert.throws(
      () => orch.readFilePreview(agent.id, "TOTALLY_MISSING_FILE.md"),
      /was not found in this workspace or Shared folder/,
    );

    const sharedRootList = orch.listFiles(agent.id, "Shared");
    assert.ok(sharedRootList.some((e) => e.name === "affiliate-benchmark-v2" && e.isDirectory));
    assert.ok(!sharedRootList.some((e) => e.name === "Data"));

    const subList = orch.listFiles(agent.id, "Shared/affiliate-benchmark-v2");
    assert.ok(subList.some((e) => e.name === "README_FACT_SUMMARY.md" && !e.isDirectory));
    assert.ok(!subList.some((e) => e.name === ".env"));

    await orch.dispose();
    db.close();
  });

  it("14A-2, 14A-4, 14A-5: routes file clicks to spacious AttachmentPreviewModal, restores inspector text selection, and prevents header/toolbar collisions", () => {
    const appSrc = readFileSync(path.join(REPO_ROOT, "apps/desktop/src/renderer/src/App.tsx"), "utf8");
    const channelSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/ChannelWorkspaceView.tsx"),
      "utf8",
    );
    const frameSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/ResizableInspectorFrame.tsx"),
      "utf8",
    );
    const filesTabSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/inspector/FilesTab.tsx"),
      "utf8",
    );
    const filesSubSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/inspector/FilesSubPage.tsx"),
      "utf8",
    );
    const msgCardSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/chat/MessageCard.tsx"),
      "utf8",
    );

    // 14A-2: DM & Channel file chip clicks open spacious AttachmentPreviewModal instead of forcing sidebar open
    assert.ok(appSrc.includes("setPreviewAttachmentMeta"));
    assert.ok(!channelSrc.includes("setChannelFilePreview"));
    assert.ok(filesSubSrc.includes("onExpandPreview"));
    assert.ok(filesSubSrc.includes("preview.truncated"));

    // 14A-3: FilesTab has subfolder up-navigation & Shared Workspace Files in Channels
    assert.ok(filesTabSrc.includes("onUpDirectory"));
    assert.ok(!filesTabSrc.includes("files.slice(0, 14)"));
    assert.ok(channelSrc.includes("Shared Workspace Files"));

    // 14A-4: Inspector shells no longer carry blanket `select-none`
    assert.ok(!frameSrc.includes('overflow-hidden rounded-[18px] border select-none"'));
    assert.ok(!channelSrc.includes('overflow-hidden border-l select-none"'));

    // 14A-5: Persisted Channel Inspector state + container-query collision-proof centered header (never clipping dropdown) + overflow message toolbar
    assert.ok(channelSrc.includes("sapbot.channel.inspectorOpen"));
    assert.ok(channelSrc.includes("@[760px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"));
    assert.ok(!channelSrc.includes("overflow-hidden border-b"));
    assert.ok(msgCardSrc.includes("moreActionsOpen"));
  });
});
