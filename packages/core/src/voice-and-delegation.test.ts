import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  detectTextLanguage,
  extractSpokenSummary,
  matchWakeWordCommand,
  SapBotDatabase,
  SapBotOrchestrator,
  stripMarkdownForSpeech,
  WorkspaceManager,
} from "./index.js";

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('"Hai Sap" Voice Assistant, Bilingual Speech & Multi-Agent Delegation', () => {
  it("detectTextLanguage accurately distinguishes Indonesian, English, and mixed sentences", () => {
    assert.equal(
      detectTextLanguage("Halo, saya sudah memeriksa laporan riset dari agen Researcher hari ini."),
      "id",
    );
    assert.equal(
      detectTextLanguage(
        "Hello, I have already reviewed the research report from the Researcher agent today.",
      ),
      "en",
    );
    assert.equal(detectTextLanguage("Tolong update halaman Notion untuk sprint minggu ini ya."), "id");
    assert.equal(detectTextLanguage("12345", "id"), "id");
    assert.equal(detectTextLanguage("12345", "en"), "en");
  });

  it("extractSpokenSummary separates <spoken> summary from full Markdown display content", () => {
    const raw = `<spoken>Saya sudah menanyakan Researcher dan merangkum tiga temuan utamanya di layar.</spoken>

### Rincian Temuan Researcher
1. **Latensi API** turun 32%.
2. \`sqlite-vec\` berjalan stabil.
\`\`\`ts
const ok = true;
\`\`\``;

    const extracted = extractSpokenSummary(raw);
    assert.equal(
      extracted.spokenText,
      "Saya sudah menanyakan Researcher dan merangkum tiga temuan utamanya di layar.",
    );
    assert.ok(!extracted.displayMarkdown.includes("<spoken>"));
    assert.ok(extracted.displayMarkdown.includes("### Rincian Temuan Researcher"));

    const fallback = extractSpokenSummary("Halo! Ini adalah jawaban singkat. Dan ini kalimat kedua.");
    assert.ok(fallback.spokenText.includes("Halo! Ini adalah jawaban singkat."));
    assert.equal(
      stripMarkdownForSpeech("**Tebal** dan `kode` di [tautan](https://example.com)"),
      "Tebal dan kode di tautan",
    );
  });

  it("matchWakeWordCommand matches 'Hai Sap' and 'Hey Sap' wake phrases and extracts trailing commands", () => {
    const res1 = matchWakeWordCommand("Hai Sap, tolong tanyakan ke Researcher progres hari ini");
    assert.equal(res1.matched, true);
    assert.equal(res1.wakePhrase, "hai sap");
    assert.equal(res1.commandText, "tolong tanyakan ke Researcher progres hari ini");

    const res2 = matchWakeWordCommand("Hey Sap! Ask Coder to run the unit tests.");
    assert.equal(res2.matched, true);
    assert.equal(res2.wakePhrase, "hey sap");
    assert.equal(res2.commandText, "Ask Coder to run the unit tests.");

    const res3 = matchWakeWordCommand("Hai Sap");
    assert.equal(res3.matched, true);
    assert.equal(res3.commandText, "");

    const res4 = matchWakeWordCommand("Selamat pagi teman-teman");
    assert.equal(res4.matched, false);
  });

  it("VoiceService.buildVocabularyPrompt includes Hai Sap, active agent names, and MCP server names", () => {
    const root = makeTempDir("sapbot-voice-vocab-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "workspace"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });

    orch.createAgent({
      name: "Deep Researcher",
      role: "AI Research Specialist",
      accent: "sky",
      providerId: "claude",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    orch.createMcpServer({
      name: "Notion Workspace",
      transport: "stdio",
      command: "npx",
      args: [],
      env: {},
      headers: {},
      enabled: true,
    });

    const prompt = orch.voiceService.buildVocabularyPrompt("CustomHint");
    assert.ok(prompt.includes("Hai Sap"));
    assert.ok(prompt.includes("Deep Researcher"));
    assert.ok(prompt.includes("Notion Workspace"));
    assert.ok(prompt.includes("CustomHint"));
    assert.ok(!prompt.includes("Agents & tools:"));

    const cleaned = orch.voiceService.postProcessTranscript(
      "[BLANK_AUDIO] Haisap, tolong tanyakan ke deep researcher apa saja temuan resep hari ini dan simpan Kenosion [Musik]",
    );
    assert.equal(
      cleaned,
      "Hai Sap, tolong tanyakan ke Deep Researcher apa saja temuan riset hari ini dan simpan ke Notion",
    );

    orch.dispose();
    db.close();
  });

  it("read_agent_recent_activity and delegate_to_agent enforce loop guards and read cross-agent context", async () => {
    const root = makeTempDir("sapbot-voice-delegation-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "workspace"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });

    const coordinator = orch.createAgent({
      name: "Sap Coordinator",
      role: "Voice Coordinator",
      accent: "sky",
      providerId: "claude",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const researcher = orch.createAgent({
      name: "Researcher",
      role: "Market & Paper Analyst",
      accent: "emerald",
      providerId: "claude",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    // Populate Researcher with a message and memory
    const resThreadId = researcher.activeThreadId ?? "";
    db.createMessage({
      threadId: resThreadId,
      agentId: researcher.id,
      role: "assistant",
      content: "Temuan riset kuartal 4: adopsi multi-agent naik 68% di tim engineering.",
      status: "completed",
    });
    orch.createMemory({
      agentId: researcher.id,
      content: "Multi-agent adoption rose 68% in Q4.",
      tags: ["q4", "benchmark"],
    });

    const ctx = {
      agent: coordinator,
      threadId: coordinator.activeThreadId ?? "",
      messageId: "msg-voice-test-1",
      signal: new AbortController().signal,
      serverSettings: orch.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    };

    // 1. Test read_agent_recent_activity by agent name
    const activityRes = await orch.toolEngine.executeTool(
      "read_agent_recent_activity",
      {
        targetAgent: "Researcher",
        query: "kuartal",
        limit: 5,
      },
      ctx,
    );
    assert.equal(activityRes.isError, false);
    const parsedActivity = JSON.parse(activityRes.content) as {
      agent: { name: string };
      matchingMessageHits: Array<{ snippet: string }>;
      recentMessages: Array<{ content: string }>;
    };
    assert.equal(parsedActivity.agent.name, "Researcher");
    assert.ok(parsedActivity.matchingMessageHits.length >= 1);
    assert.ok(parsedActivity.recentMessages[0]?.content.includes("adopsi multi-agent naik 68%"));

    // 2. Test self-delegation guard
    await assert.rejects(
      () =>
        orch.delegateToAgent({
          fromAgentId: coordinator.id,
          fromAgentName: coordinator.name,
          targetAgent: coordinator.name,
          taskPrompt: "Ask myself",
          waitForCompletion: true,
        }),
      /cannot delegate a task to itself/,
    );

    // 3. Test circular delegation guard (A -> B -> A)
    await assert.rejects(
      () =>
        orch.delegateToAgent({
          fromAgentId: researcher.id,
          fromAgentName: researcher.name,
          targetAgent: coordinator.id,
          taskPrompt: "Loop back to coordinator",
          waitForCompletion: true,
          delegationChain: [coordinator.id, researcher.id],
        }),
      /circular delegation detected/,
    );

    // 4. Test max depth guard (depth > 2 hops)
    await assert.rejects(
      () =>
        orch.delegateToAgent({
          fromAgentId: researcher.id,
          fromAgentName: researcher.name,
          targetAgent: coordinator.id,
          taskPrompt: "Exceed depth",
          waitForCompletion: true,
          delegationChain: ["agent-1", "agent-2", researcher.id],
        }),
      /maximum delegation depth/,
    );

    // 5. Test async background delegation via mailbox
    const asyncDelegation = await orch.toolEngine.executeTool(
      "delegate_to_agent",
      {
        targetAgent: "Researcher",
        taskPrompt: "Siapkan ringkasan kompetitor minggu depan.",
        waitForCompletion: false,
      },
      ctx,
    );
    assert.equal(asyncDelegation.isError, false);
    const parsedAsync = JSON.parse(asyncDelegation.content) as {
      ok: boolean;
      mode: string;
      targetAgentName: string;
    };
    assert.equal(parsedAsync.ok, true);
    assert.equal(parsedAsync.mode, "async");
    assert.equal(parsedAsync.targetAgentName, "Researcher");

    orch.dispose();
    db.close();
  });
});
