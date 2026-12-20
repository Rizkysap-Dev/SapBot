import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { promisify } from "node:util";
import { DEFAULT_PERSONAL_SETTINGS } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { VoiceService } from "./services/voice-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(import.meta.dirname, "../../../bin/sapbot-cli.mjs");

describe("Wave 19B — Eval Suite API, Next-Gen Local TTS (Kokoro) & sapbot-cli Parity", () => {
  const tempDirs: string[] = [];
  const httpServers: http.Server[] = [];

  afterEach(async () => {
    while (httpServers.length > 0) {
      const srv = httpServers.pop();
      if (srv) {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  async function createTestEnv() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-wave19b-"));
    tempDirs.push(dir);
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    return { dir, db, workspaceManager };
  }

  it("synthesizes audio via Kokoro local OpenAI-compatible HTTP TTS endpoint", async () => {
    const { dir, db } = await createTestEnv();
    let seenModel = "";
    const mockKokoro = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.from(c)));
      req.on("end", () => {
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { model?: string };
          seenModel = String(parsed.model ?? "");
        } catch {
          seenModel = "";
        }
        res.writeHead(200, { "Content-Type": "audio/mpeg" });
        res.end(Buffer.from("FAKE_MP3_KOKORO_BYTES"));
      });
    });
    httpServers.push(mockKokoro);
    await new Promise<void>((resolve) => mockKokoro.listen(0, "127.0.0.1", () => resolve()));
    const addr = mockKokoro.address();
    assert.ok(addr && typeof addr === "object");

    const voice = new VoiceService(db, dir);
    try {
      const res = await voice.synthesizeAudio("Halo dunia dari SapBot.", {
        ...DEFAULT_PERSONAL_SETTINGS,
        speechModel: "kokoro-local",
        localTtsEndpoint: `http://127.0.0.1:${addr.port}/v1/audio/speech`,
      });
      assert.equal(res.ok, true);
      assert.equal(res.engine, "kokoro-local");
      assert.equal(res.mimeType, "audio/mpeg");
      assert.equal(seenModel, "kokoro");
      assert.equal(Buffer.from(res.audioBase64 ?? "", "base64").toString("utf8"), "FAKE_MP3_KOKORO_BYTES");
    } finally {
      db.close();
    }
  });

  it("runs Eval Suite & Prompt/Model comparison via Orchestrator and full sapbot-cli parity commands", async () => {
    const { db, workspaceManager } = await createTestEnv();
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });

    try {
      const agent = orchestrator.createAgent({
        name: "Eval Runner",
        role: "QA",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4.1",
        systemPrompt: "Be concise.",
        permissionMode: "workspace-only",
      });
      db.createMemory({
        agentId: agent.id,
        content: "Always benchmark before shipping releases.",
        tags: ["qa"],
      });

      // Verify side-by-side comparison with stubbed runQuickPrompt
      const origRunQuick = orchestrator.runQuickPrompt.bind(orchestrator);
      orchestrator.runQuickPrompt = async (_agentId, _prompt, _history, overrides) => {
        return `Reply from ${overrides?.overrideModel ?? "default"}`;
      };
      try {
        const comp = await orchestrator.runPromptModelComparison({
          prompt: "Summarize release checklist",
          candidates: [
            { label: "Fast", agentId: agent.id, overrideModel: "gpt-4.1-mini" },
            { label: "Strong", agentId: agent.id, overrideModel: "gpt-4.1" },
          ],
        });
        assert.equal(comp.results.length, 2);
        assert.equal(comp.results[0]?.ok, true);
        assert.equal(comp.results[0]?.output, "Reply from gpt-4.1-mini");
        assert.equal(comp.results[1]?.output, "Reply from gpt-4.1");
      } finally {
        orchestrator.runQuickPrompt = origRunQuick;
      }

      const started = await bridge.start();
      const baseUrl = `http://127.0.0.1:${started.port}`;

      const runCli = async (args: string[]) => {
        const { stdout } = await execFileAsync(process.execPath, [CLI_PATH, ...args], {
          timeout: 15_000,
        });
        return stdout.trim();
      };

      const helpOut = await runCli(["--help"]);
      assert.match(helpOut, /--host <url>/);
      assert.match(helpOut, /evals run/);
      assert.match(helpOut, /memories search/);
      assert.match(helpOut, /swarms list/);

      const hostFlags = ["--host", baseUrl, "--token", started.token];

      const evalJson = JSON.parse(await runCli([...hostFlags, "evals", "run"])) as {
        report: { passed: boolean; summary: { totalSuites: number } };
      };
      assert.equal(evalJson.report.passed, true);
      assert.equal(evalJson.report.summary.totalSuites, 4);

      const memList = JSON.parse(await runCli([...hostFlags, "memories", "list", agent.id])) as {
        memories: Array<{ content: string }>;
      };
      assert.equal(memList.memories.length, 1);

      const memSearch = JSON.parse(
        await runCli([...hostFlags, "memories", "search", agent.id, "benchmark"]),
      ) as { memories: Array<{ content: string }> };
      assert.ok(memSearch.memories.length >= 1);

      const skillsOut = JSON.parse(await runCli([...hostFlags, "skills", "list", agent.id])) as {
        skills: unknown[];
      };
      assert.ok(Array.isArray(skillsOut.skills));

      const usageOut = JSON.parse(await runCli([...hostFlags, "usage", "7"])) as Record<string, unknown>;
      assert.ok(usageOut && typeof usageOut === "object");

      const swarmsOut = JSON.parse(await runCli([...hostFlags, "swarms", "list"])) as {
        swarms: unknown[];
      };
      assert.ok(Array.isArray(swarmsOut.swarms));

      const issuesOut = JSON.parse(await runCli([...hostFlags, "issues", "list"])) as {
        issues: unknown[];
      };
      assert.ok(Array.isArray(issuesOut.issues));
    } finally {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    }
  });
});
