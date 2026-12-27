import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { ToolCallRecord } from "@sapbot/contracts";
import { buildWorkProof } from "./services/work-proof-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Cross-device Work Proof service", () => {
  it("produces zero false outputs across 20 tasks including stale files, interrupted runs, and multi-version artifacts", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-work-proof-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const wm = new WorkspaceManager(path.join(dir, "workspaces"));

    try {
      const { agent, defaultThread } = db.createAgent({
        name: "ProofAgent",
        role: "Analyst",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4.1-mini",
        systemPrompt: "Summarize contracts.",
        permissionMode: "ask",
        workspacePath: wm.sharedRoot,
      });

      let falseOutputs = 0;
      let exactVersionMatches = 0;

      for (let i = 1; i <= 20; i += 1) {
        const startedAtMs = Date.now();
        const mode = i % 4; // 0=verified file, 1=stale pre-existing file, 2=interrupted tool, 3=multi-version artifact
        const toolCalls: ToolCallRecord[] = [
          {
            id: `read-${i}`,
            name: "read_file",
            input: JSON.stringify({ path: `contract-${i}.pdf` }),
            status: "completed",
            output: "ok",
          },
        ];

        if (mode === 0) {
          const outFile = path.join(dir, `summary-${i}.md`);
          writeFileSync(outFile, `# Summary ${i}\nVerified content ${i}.\n`);
          const fresh = new Date(startedAtMs + 500);
          utimesSync(outFile, fresh, fresh);
          toolCalls.push({
            id: `write-${i}`,
            name: "write_file",
            input: JSON.stringify({ path: outFile }),
            status: "completed",
            output: JSON.stringify({ path: outFile, bytes: 32 }),
          });
        } else if (mode === 1) {
          // Pre-existing stale file that predates the turn by 60 seconds
          const staleFile = path.join(dir, `stale-${i}.md`);
          writeFileSync(staleFile, "Old stale version");
          const old = new Date(startedAtMs - 60_000);
          utimesSync(staleFile, old, old);
          toolCalls.push({
            id: `write-stale-${i}`,
            name: "write_file",
            input: JSON.stringify({ path: staleFile }),
            status: "completed",
            output: JSON.stringify({ path: staleFile }),
          });
        } else if (mode === 2) {
          // Interrupted write_file must never be reported as a verified output
          const partialFile = path.join(dir, `partial-${i}.md`);
          writeFileSync(partialFile, "Partial");
          toolCalls.push({
            id: `write-int-${i}`,
            name: "write_file",
            input: JSON.stringify({ path: partialFile }),
            status: "running",
          });
        } else {
          // Artifact v1 -> v2 must resolve exact v2 with hash & version
          const art = db.createArtifact({
            title: `Contract Brief ${i}`,
            kind: "markdown",
            content: "Draft v1",
            agentId: agent.id,
            threadId: defaultThread.id,
          });
          db.updateArtifact({
            id: art.id,
            content: `Draft v2 verified for task ${i}`,
            summary: "Second draft",
          });
          toolCalls.push({
            id: `art-${i}`,
            name: "update_artifact",
            input: JSON.stringify({ id: art.id }),
            status: "completed",
            output: JSON.stringify({ id: art.id, version: 2 }),
          });
        }

        const proof = buildWorkProof({
          requestId: `req-${i}`,
          db,
          startedAtMs,
          message: {
            id: `msg-${i}`,
            agentId: agent.id,
            threadId: defaultThread.id,
            status: mode === 2 ? "interrupted" : "completed",
            toolCalls,
            createdAt: new Date(startedAtMs).toISOString(),
          },
          uncheckedNotes: mode === 3 ? ["Three numbers still need comparison against attachment."] : [],
        });

        // Raw file bodies must never leak into proof JSON metadata
        assert.equal(JSON.stringify(proof).includes("Verified content"), false);
        assert.equal(JSON.stringify(proof).includes("Old stale version"), false);

        if (mode === 0) {
          assert.equal(proof.status, "verified");
          assert.equal(proof.verifiedOutputs.length, 1);
          assert.equal(proof.verifiedOutputs[0]?.version, 1);
          exactVersionMatches += 1;
        } else if (mode === 1 || mode === 2) {
          if (proof.verifiedOutputs.length > 0) falseOutputs += 1;
          assert.equal(proof.verifiedOutputs.length, 0);
          assert.ok(proof.uncheckedItems.length >= 1);
        } else {
          assert.equal(proof.status, "partial");
          assert.equal(proof.verifiedOutputs[0]?.version, 2);
          assert.ok(proof.verifiedOutputs[0]?.location.includes("?v=2"));
          assert.ok(proof.summaryLineId.includes("belum terverifikasi"));
          exactVersionMatches += 1;
        }
      }

      assert.equal(falseOutputs, 0);
      assert.equal(exactVersionMatches, 10);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
