import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { deflateSync } from "node:zlib";
import {
  extractTextFromPdfFile,
  HostBridgeServer,
  reindexKnowledgeBase,
  SapBotDatabase,
  SapBotOrchestrator,
  searchKnowledgeBase,
} from "./index.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Creates a minimal valid PDF containing a FlateDecode-compressed text stream. */
function buildCompressedPdfBuffer(textLine: string): Buffer {
  const streamContent = Buffer.from(`BT /F1 12 Tf 72 720 Td (${textLine}) Tj ET`, "latin1");
  const compressed = deflateSync(streamContent);
  const header = Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
    "latin1",
  );
  const footer = Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1");
  return Buffer.concat([header, compressed, footer]);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 18B — Document & Knowledge Base RAG Indexing (Obsidian + Shared/ PDF & Docs, v37)", () => {
  it("incrementally indexes Obsidian Markdown, Shared/ CSV/code, and compressed PDFs while skipping secrets", async () => {
    const dir = makeTempDir("sapbot-wave18b-rag-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "SapBot"));
    const obsidianDir = path.join(dir, "ObsidianVault");
    const sharedDir = path.join(workspaceManager.sharedRoot, "Shared");
    mkdirSync(obsidianDir, { recursive: true });
    mkdirSync(sharedDir, { recursive: true });

    try {
      // Configure Obsidian Vault path
      db.saveKnowledgeSyncConfig({
        ...db.getKnowledgeSyncConfig(),
        obsidianVaultPath: obsidianDir,
      });

      // 1. Seed Obsidian note, Shared CSV, and compressed PDF
      const obsidianNote = path.join(obsidianDir, "vps-runbook.md");
      writeFileSync(
        obsidianNote,
        [
          "# VPS Deployment Runbook",
          "",
          "## Safe Restart Procedure",
          "Always deploy updates with docker compose build sapbot && docker compose up -d --no-deps sapbot.",
          "Never run full docker compose up -d when nginx or caddy is shared.",
        ].join("\n"),
        "utf8",
      );

      const sharedCsv = path.join(sharedDir, "affiliate-products.csv");
      writeFileSync(
        sharedCsv,
        "sku,product,price_idr\nE2021,ECOCO Rotating Spice Rack 250mm,89000\nE2022,ECOCO Rotating Spice Rack 300mm,109000\n",
        "utf8",
      );

      const sharedPdf = path.join(sharedDir, "quarterly-budget-report.pdf");
      writeFileSync(sharedPdf, buildCompressedPdfBuffer("Q4 Marketing Budget Cap is 450 USD per month"));

      // Secret files that MUST NEVER be indexed
      writeFileSync(path.join(sharedDir, ".env"), "SUPER_SECRET_TOKEN=never_index_me_999\n", "utf8");
      writeFileSync(path.join(sharedDir, "private.pem"), "PRIVATE_KEY_NEVER_INDEX_888\n", "utf8");

      // Direct PDF extraction check
      const extractedPdf = await extractTextFromPdfFile(sharedPdf);
      assert.ok(extractedPdf.includes("Q4 Marketing Budget Cap is 450 USD"));

      // First incremental index pass
      const pass1 = await reindexKnowledgeBase({ db, workspaceManager });
      assert.equal(pass1.indexedFiles, 3);
      assert.equal(pass1.unchangedFiles, 0);
      assert.equal(pass1.removedFiles, 0);
      assert.equal(pass1.status.totalDocuments, 3);
      assert.equal(pass1.status.bySource.obsidian, 1);
      assert.equal(pass1.status.bySource.shared, 2);

      // Second incremental pass skips all unchanged files via SHA-256
      const pass2 = await reindexKnowledgeBase({ db, workspaceManager });
      assert.equal(pass2.indexedFiles, 0);
      assert.equal(pass2.unchangedFiles, 3);

      // Search Obsidian runbook with exact line citation
      const runbookHits = await searchKnowledgeBase({
        db,
        workspaceManager,
        query: "docker compose no-deps sapbot",
        autoIndex: false,
      });
      assert.ok(runbookHits.length >= 1);
      assert.equal(runbookHits[0]?.sourceKind, "obsidian");
      assert.ok(runbookHits[0]?.citation.startsWith("[Obsidian/vps-runbook.md:L"));
      assert.ok(runbookHits[0]?.excerpt.includes("docker compose up -d --no-deps sapbot"));

      // Search PDF content with citation
      const pdfHits = await searchKnowledgeBase({
        db,
        workspaceManager,
        query: "Q4 Marketing Budget Cap 450 USD",
        sourceKind: "shared",
        autoIndex: false,
      });
      assert.ok(pdfHits.length >= 1);
      assert.ok(pdfHits[0]?.relativePath.includes("quarterly-budget-report.pdf"));

      // Secrets MUST NOT appear in search results
      const secretHits = await searchKnowledgeBase({
        db,
        workspaceManager,
        query: "never_index_me_999 PRIVATE_KEY_NEVER_INDEX_888",
        autoIndex: false,
      });
      assert.equal(secretHits.length, 0);

      // Deleting a file prunes it on next incremental index
      unlinkSync(sharedCsv);
      const pass3 = await reindexKnowledgeBase({ db, workspaceManager });
      assert.equal(pass3.removedFiles, 1);
      assert.equal(pass3.status.totalDocuments, 2);
    } finally {
      db.close();
    }
  });

  it("serves /api/knowledge/index/status, /reindex (Admin PIN gated), and /search over HTTP", async () => {
    const dir = makeTempDir("sapbot-wave18b-http-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "SapBot"));
    const sharedDir = path.join(workspaceManager.sharedRoot, "Shared");
    mkdirSync(sharedDir, { recursive: true });
    writeFileSync(
      path.join(sharedDir, "playbook.md"),
      "# Google Flow Playbook\nAlways generate clean 9:16 keyframes in Gemini before rendering Flow clips.\n",
      "utf8",
    );

    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    server.setAdminPin("654321");
    const started = await server.start();
    const baseUrl = `http://127.0.0.1:${started.port}`;
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${started.token}`,
    };

    try {
      // Missing Admin PIN on /reindex is rejected
      const denied = await fetch(`${baseUrl}/api/knowledge/index/reindex`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({}),
      });
      assert.equal(denied.status, 403);

      // Re-index with Admin PIN succeeds
      const reindexRes = await fetch(`${baseUrl}/api/knowledge/index/reindex`, {
        method: "POST",
        headers: { ...authHeaders, "X-SapBot-Admin-Pin": "654321" },
        body: JSON.stringify({}),
      });
      assert.equal(reindexRes.status, 200);
      const reindexBody = (await reindexRes.json()) as {
        result: { indexedFiles: number; status: { totalDocuments: number } };
      };
      assert.equal(reindexBody.result.indexedFiles, 1);
      assert.equal(reindexBody.result.status.totalDocuments, 1);

      // Status endpoint reflects indexed document
      const statusRes = await fetch(`${baseUrl}/api/knowledge/index/status`, {
        headers: authHeaders,
      });
      assert.equal(statusRes.status, 200);
      const statusBody = (await statusRes.json()) as {
        status: { totalDocuments: number; totalChunks: number };
      };
      assert.equal(statusBody.status.totalDocuments, 1);
      assert.ok(statusBody.status.totalChunks >= 1);

      // Search endpoint returns cited hit
      const searchRes = await fetch(`${baseUrl}/api/knowledge/index/search?q=Google%20Flow%20keyframes`, {
        headers: authHeaders,
      });
      assert.equal(searchRes.status, 200);
      const searchBody = (await searchRes.json()) as {
        hits: Array<{ citation: string; excerpt: string }>;
      };
      assert.ok(searchBody.hits.length >= 1);
      assert.ok(searchBody.hits[0]?.citation.includes("playbook.md"));
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
    }
  });
});
