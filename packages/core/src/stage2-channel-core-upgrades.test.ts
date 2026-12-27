import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  connectChannelHistory,
  mergeHistoryPage,
  readEarlierChannelHistory,
  reconcileChannelPin,
  type WsServerEvent,
} from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Stage 2: Channel routing modes, @all, pins, edit/delete/regenerate, FTS5 search, auto-compaction, lastReadAt, mirroring & channel routines", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function setupEnv() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-ch-stage2-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    const alpha = orchestrator.createAgent({
      name: "Alpha",
      role: "Architect",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const beta = orchestrator.createAgent({
      name: "Beta",
      role: "Engineer",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const gamma = orchestrator.createAgent({
      name: "Gamma",
      role: "Reviewer",
      accent: "amber",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    return { db, orchestrator, alpha, beta, gamma };
  }

  it("exports every message in insertion order across timestamp ties and archives", async () => {
    const { orchestrator, alpha, db } = await setupEnv();
    const channel = orchestrator.createChannel({
      name: "history",
      topic: "",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id],
    });
    const expected = Array.from({ length: 2001 }, (_, i) => `entry-${i}`);
    const times = new Set<string>();
    for (const content of expected) {
      times.add(
        db.createChannelMessage({
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content,
        }).createdAt,
      );
    }
    assert.ok(times.size < expected.length);
    db.compactChannel(channel.id, 8);
    const transcript =
      orchestrator.exportChannelMarkdown(channel.id).markdown.split("## Transcript")[1] ?? "";
    assert.deepEqual(transcript.match(/entry-\d+/g), expected);
  });

  it("connects old hits to recent history in both directions without dropping archived rows", async () => {
    const { orchestrator, alpha, db } = await setupEnv();
    const ch = orchestrator.createChannel({
      name: "search",
      topic: "",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id],
    });
    const all = Array.from({ length: 1000 }, (_, i) =>
      db.createChannelMessage({
        channelId: ch.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: String(i),
      }),
    );
    db.compactChannel(ch.id, 200);
    const current = all.slice(-200);
    const read = async (anchor: string, before: number, after: number) =>
      db.readChannelMessageWindow(ch.id, anchor, before, after);
    assert.ok(all[155] && all[2]);
    const result = await connectChannelHistory(all[155].id, current, read, () => true);
    assert.ok(result?.hasEarlier);
    const joined = mergeHistoryPage(result.rows, current, current);
    assert.ok(joined[0]);
    const prefix = await readEarlierChannelHistory(joined[0].id, read);
    assert.deepEqual(
      [...prefix, ...joined].map((row) => row.id),
      all.map((row) => row.id),
    );
    await assert.rejects(
      connectChannelHistory("missing", current, read, () => true),
      /no longer/,
    );
    let valid = true;
    assert.equal(
      await connectChannelHistory(
        all[2].id,
        current,
        async (...args) => {
          valid = false;
          return read(...args);
        },
        () => valid,
      ),
      null,
    );
  });

  it("reconciles pin changes outside loaded history, including the ninth pin", () => {
    let pins = Array.from({ length: 8 }, (_, i) => ({ id: String(i), content: "old", pinned: true }));
    for (const content of ["old", "edited"])
      pins = reconcileChannelPin(pins, { id: "ninth", pinned: true, content });
    assert.equal(pins.length, 9);
    assert.equal(pins[0]?.content, "edited");
    pins = reconcileChannelPin(pins, { id: "ninth", content: "edited", pinned: false });
    pins = reconcileChannelPin(pins, { id: "3", deleted: true });
    assert.equal(pins.length, 7);
    assert.ok(pins.every((row) => !["ninth", "3"].includes(row.id)));
  });

  it("counts unseen IDs once and acknowledges only the visible prefix", async () => {
    const { orchestrator, alpha, db } = await setupEnv();
    const channel = orchestrator.createChannel({
      name: "read",
      topic: "",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id],
    });
    const post = (content: string) =>
      db.createChannelMessage({
        channelId: channel.id,
        senderType: "agent",
        senderId: alpha.id,
        senderName: alpha.name,
        content,
      });
    const first = post("first");
    const second = post("second");
    db.toggleChannelMessagePin(second.id);
    db.toggleChannelMessageReaction(second.id, "👍");
    assert.equal(db.getChannel(channel.id)?.unreadCount, 2);
    assert.equal(db.markChannelRead(channel.id, undefined, first.id)?.unreadCount, 1);
    assert.equal(db.markChannelRead(channel.id, undefined, "stale")?.unreadCount, 1);
    db.deleteChannelMessage(second.id);
    assert.equal(db.getChannel(channel.id)?.unreadCount, 0);
    post("third");
    assert.equal(db.getChannel(channel.id)?.unreadCount, 1);
  });

  it("recovers only unfinished channel work once and never replays tool effects", async () => {
    const { orchestrator, alpha, beta, gamma, db } = await setupEnv();
    const channel = orchestrator.createChannel({
      name: "recovery",
      topic: "",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id, beta.id, gamma.id],
    });
    const request = db.createChannelMessage({
      channelId: channel.id,
      senderType: "user",
      senderId: "user",
      senderName: "Owner",
      content: "Work",
    });
    db.queueChannelDispatches(
      request.id,
      [alpha, beta, gamma].map((agent) => ({ processId: agent.name, agentId: agent.id })),
    );
    db.advanceChannelDispatch(beta.name, "tool");
    db.advanceChannelDispatch(beta.name, "thinking");
    db.createChannelMessage(
      {
        channelId: channel.id,
        senderType: "agent",
        senderId: gamma.id,
        senderName: gamma.name,
        content: "Done",
        replyToId: request.id,
      },
      undefined,
      gamma.name,
    );
    db.reload();
    db.recoverInterruptedState();
    db.recoverInterruptedState();
    const rows = db.listChannelMessages(channel.id);
    assert.equal(rows.length, 4);
    assert.equal(rows[1]?.content, "Done");
    assert.match(rows[2]?.content ?? "", /Alpha was interrupted .queued/);
    assert.match(rows[3]?.content ?? "", /Beta was interrupted .tool/);
    assert.ok(rows.slice(1).every((row) => row.replyToId === request.id));
  });

  it("rebuilds archived context on edits and deletion", async () => {
    const { orchestrator, alpha, db } = await setupEnv();
    const ch = orchestrator.createChannel({
      name: "notes",
      topic: "Notes",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id],
    });
    const add = (content: string) =>
      db.createChannelMessage({
        channelId: ch.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content,
      });
    const first = add("withdrawnText");
    const second = add("oldProject");
    for (let i = 0; i < 10; i++) add("recent");
    db.compactChannel(ch.id, 8);
    orchestrator.editChannelMessage(second.id, "newProject");
    orchestrator.deleteChannelMessage(first.id);
    const summary = db.getChannel(ch.id)?.compactedSummary ?? "";
    assert.match(summary, /newProject/);
    assert.doesNotMatch(summary, /withdrawnText|oldProject/);
    assert.doesNotMatch(orchestrator.exportChannelMarkdown(ch.id).markdown, /withdrawnText|oldProject/);
  });

  it("keeps the original reply when a regeneration fails outside the recent history window", async () => {
    const { orchestrator, alpha, db } = await setupEnv();
    const ch = orchestrator.createChannel({
      name: "notes",
      topic: "Notes",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id],
    });
    const add = (content: string) =>
      db.createChannelMessage({
        channelId: ch.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content,
      });
    const parent = add("originalQuestion");
    const reply = db.createChannelMessage({
      channelId: ch.id,
      senderType: "agent",
      senderId: alpha.id,
      senderName: "Alpha",
      content: "previousAnswer",
      replyToId: parent.id,
    });
    for (let i = 0; i < 33; i++) add("unrelated request");
    let prompt = "";
    orchestrator.runQuickPrompt = async (_, text) => {
      prompt = text;
      throw new Error("offline");
    };
    await orchestrator.regenerateChannelMessage(reply.id);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(db.getChannelMessage(reply.id)?.content, "previousAnswer");
    assert.match(prompt, /originalQuestion/);
    assert.doesNotMatch(prompt, /unrelated request/);
  });

  it("supports @all/@semua broadcast, broadcast routingMode, and sequential round-table routingMode", async () => {
    const { orchestrator, alpha, beta, gamma } = await setupEnv();
    const channel = orchestrator.createChannel({
      name: "strategy",
      topic: "Product strategy",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id, beta.id, gamma.id],
      routingMode: "lead",
    });

    const dispatched: Array<{ agentId: string; prompt: string }> = [];
    orchestrator.runQuickPrompt = (async (agentId, prompt) => {
      dispatched.push({ agentId, prompt });
      return `Insight from ${agentId}`;
    }) as typeof orchestrator.runQuickPrompt;

    // 1. In lead mode, @all invokes every channel member
    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "@all share your quick take on pricing",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );
    assert.deepEqual(new Set(dispatched.map((d) => d.agentId)), new Set([alpha.id, beta.id, gamma.id]));

    // 2. Broadcast mode invokes all members even without @mention
    dispatched.length = 0;
    orchestrator.updateChannel({ id: channel.id, routingMode: "broadcast" });
    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "What should we ship next?",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );
    assert.deepEqual(new Set(dispatched.map((d) => d.agentId)), new Set([alpha.id, beta.id, gamma.id]));

    // 3. Round-table mode runs members sequentially so later members see earlier replies
    dispatched.length = 0;
    orchestrator.updateChannel({ id: channel.id, routingMode: "round-table" });
    orchestrator.runQuickPrompt = (async (agentId, prompt) => {
      dispatched.push({ agentId, prompt });
      if (agentId === alpha.id) return "Alpha opening proposal: ship v2 API.";
      if (agentId === beta.id) return "Beta response: agree with v2 API, add tests.";
      return "Gamma summary: approved with rollout plan.";
    }) as typeof orchestrator.runQuickPrompt;

    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "Debate the Q4 roadmap",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );

    assert.deepEqual(
      dispatched.map((d) => d.agentId),
      [alpha.id, beta.id, gamma.id],
    );
    assert.ok(dispatched[1]?.prompt.includes("Alpha opening proposal: ship v2 API."));
    assert.ok(dispatched[2]?.prompt.includes("Beta response: agree with v2 API, add tests."));
    assert.ok(dispatched[0]?.prompt.includes("Round-table collaboration mode"));
  });

  it("supports pin (prompt injection + compaction protection), edit, delete, FTS5 search, window lookup, markRead, and Markdown export", async () => {
    const { db, orchestrator, alpha } = await setupEnv();
    const channel = orchestrator.createChannel({
      name: "architecture",
      topic: "System decisions",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id],
    });

    const events: WsServerEvent[] = [];
    orchestrator.subscribe((ev) => events.push(ev));

    const pinnedMsg = db.createChannelMessage({
      channelId: channel.id,
      senderType: "user",
      senderId: "user",
      senderName: "Owner",
      content: "DECISION: Always use PostgreSQL JSONB for audit payloads.",
    });
    const toggledPin = orchestrator.toggleChannelMessagePin(pinnedMsg.id);
    assert.equal(toggledPin?.pinned, true);

    const editableMsg = db.createChannelMessage({
      channelId: channel.id,
      senderType: "user",
      senderId: "user",
      senderName: "Owner",
      content: "Initial draft typo",
    });
    const edited = orchestrator.editChannelMessage(editableMsg.id, "Updated architecture note: Kubernetes");
    assert.equal(edited?.content, "Updated architecture note: Kubernetes");
    assert.ok(edited?.editedAt);

    const strayErr = db.createChannelMessage({
      channelId: channel.id,
      senderType: "system",
      senderId: "system",
      senderName: "System",
      content: "Temporary timeout error",
    });
    assert.equal(orchestrator.deleteChannelMessage(strayErr.id), true);
    assert.ok(events.some((ev) => ev.type === "channel.message.deleted" && ev.messageId === strayErr.id));

    // Seed 14 filler messages and compact: pinned message must survive compaction
    for (let i = 0; i < 14; i += 1) {
      db.createChannelMessage({
        channelId: channel.id,
        senderType: "agent",
        senderId: alpha.id,
        senderName: alpha.name,
        content: `Filler discussion turn #${i} about quarterly vendor pricing`,
      });
    }

    // Verify unreadCount increments for non-user messages and clears on markChannelRead
    const beforeRead = db.getChannel(channel.id);
    assert.ok((beforeRead?.unreadCount ?? 0) >= 14);
    const afterRead = orchestrator.markChannelRead(channel.id);
    assert.equal(afterRead?.unreadCount, 0);

    // Compact channel (keep 8 recent) -> pinned decision must still be unarchived & listed
    orchestrator.compactChannel(channel.id, 8);
    const pinnedList = orchestrator.listPinnedChannelMessages(channel.id);
    assert.equal(pinnedList.length, 1);
    assert.equal(pinnedList[0]?.id, pinnedMsg.id);

    // Pinned decision is injected into agent prompt even after compaction
    let capturedPrompt = "";
    orchestrator.runQuickPrompt = (async (_agentId, prompt) => {
      capturedPrompt = prompt;
      return "Confirmed.";
    }) as typeof orchestrator.runQuickPrompt;
    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "What database format do we use?",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );
    assert.ok(capturedPrompt.includes("Pinned Channel Decisions & Notes"));
    assert.ok(capturedPrompt.includes("PostgreSQL JSONB"));

    // FTS5 search finds both edited and archived historical messages
    const ftsHits = orchestrator.searchChannelMessages(channel.id, "Kubernetes");
    assert.ok(ftsHits.some((h) => h.messageId === editableMsg.id));
    const archivedHits = orchestrator.searchChannelMessages(channel.id, "vendor pricing");
    assert.ok(archivedHits.length >= 1);

    // Window lookup retrieves context around an older archived message
    const windowMsgs = orchestrator.readChannelMessageWindow(channel.id, editableMsg.id, 2, 2);
    assert.ok(windowMsgs.some((m) => m.id === editableMsg.id));

    // Export Markdown includes channel title, pinned section, and transcript
    const exported = orchestrator.exportChannelMarkdown(channel.id);
    assert.ok(exported.fileName.startsWith("sapbot-channel-architecture-"));
    assert.ok(exported.markdown.includes("# #architecture"));
    assert.ok(exported.markdown.includes("## Pinned Messages"));
    assert.ok(exported.markdown.includes("PostgreSQL JSONB"));
  });

  it("auto-compacts long channels, regenerates agent messages, posts routines targeting a channel, and exposes Stage 2 HTTP routes", async () => {
    const { db, orchestrator, alpha } = await setupEnv();
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });
    const info = await bridge.start();
    cleanups.push(() => bridge.stop());

    const channel = orchestrator.createChannel({
      name: "daily-ops",
      topic: "Operations",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id],
    });

    // Seed 41 active messages to trigger auto-compaction on next agent reply
    for (let i = 0; i < 41; i += 1) {
      db.createChannelMessage({
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: `Status check message #${i}`,
      });
    }

    let replyVersion = 1;
    orchestrator.runQuickPrompt = (async () =>
      `Auto reply v${replyVersion++}`) as typeof orchestrator.runQuickPrompt;
    const replies = await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "Run latest ops check",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );
    assert.equal(replies.length, 1);
    const updatedAfterAutoCompact = db.getChannel(channel.id);
    assert.ok(updatedAfterAutoCompact?.compactedSummary.includes("Compacted"));
    assert.ok(db.countActiveChannelMessages(channel.id) <= 13);

    // Routine targeting channel posts its output directly into the channel
    const routine = orchestrator.createRoutine({
      agentId: alpha.id,
      targetChannelId: channel.id,
      name: "Morning Standup",
      prompt: "Summarize server health",
      intervalMinutes: 60,
      enabled: true,
    });
    assert.equal(routine.targetChannelId, channel.id);

    orchestrator.runQuickPrompt = (async () =>
      "All systems green (CPU 12%).") as typeof orchestrator.runQuickPrompt;
    await orchestrator.runRoutineNow(routine.id);
    const afterRoutineMsgs = db.listChannelMessages(channel.id, 50);
    assert.ok(
      afterRoutineMsgs.some(
        (m) => m.senderType === "agent" && m.content.includes("All systems green (CPU 12%)."),
      ),
    );

    // Stage 2 HTTP endpoints work end-to-end
    const baseUrl = `http://127.0.0.1:${info.port}`;
    const headers = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    const searchRes = await fetch(
      `${baseUrl}/api/channels/${encodeURIComponent(channel.id)}/messages/search?q=systems+green`,
      { headers },
    );
    assert.equal(searchRes.status, 200);
    const searchJson = (await searchRes.json()) as { hits: Array<{ messageId: string }> };
    assert.ok(searchJson.hits.length >= 1);

    const targetMsgId = searchJson.hits[0]?.messageId ?? "";
    const originalParent = db.getChannelMessage(targetMsgId)?.replyToId;
    const pinRes = await fetch(`${baseUrl}/api/channel-messages/${encodeURIComponent(targetMsgId)}/pin`, {
      method: "POST",
      headers,
    });
    assert.equal(pinRes.status, 200);

    const pinnedRes = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channel.id)}/pinned`, {
      headers,
    });
    assert.equal(pinnedRes.status, 200);
    const pinnedJson = (await pinnedRes.json()) as { messages: Array<{ id: string }> };
    assert.ok(pinnedJson.messages.some((m) => m.id === targetMsgId));

    const readRes = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channel.id)}/read`, {
      method: "POST",
      headers,
    });
    assert.equal(readRes.status, 200);

    const exportRes = await fetch(`${baseUrl}/api/channels/${encodeURIComponent(channel.id)}/export`, {
      headers,
    });
    assert.equal(exportRes.status, 200);
    const exportJson = (await exportRes.json()) as { fileName: string; markdown: string };
    assert.ok(exportJson.markdown.includes("# #daily-ops"));

    // Regenerate via HTTP removes old reply and triggers fresh reply
    orchestrator.runQuickPrompt = (async () =>
      "Regenerated health report!") as typeof orchestrator.runQuickPrompt;
    const regenRes = await fetch(
      `${baseUrl}/api/channel-messages/${encodeURIComponent(targetMsgId)}/regenerate`,
      { method: "POST", headers },
    );
    assert.equal(regenRes.status, 202);
    await new Promise((r) => setTimeout(r, 80));
    const afterRegen = db.listChannelMessages(channel.id, 50);
    assert.ok(!afterRegen.some((m) => m.id === targetMsgId));
    const replacement = afterRegen.find((m) => m.content.includes("Regenerated health report!"));
    assert.ok(replacement);
    assert.equal(replacement.replyToId, originalParent);
  });
  it("finishes a round table when the first participant mentions the next", async () => {
    const { orchestrator, alpha, beta } = await setupEnv();
    const channel = orchestrator.createChannel({
      name: "round",
      topic: "Review",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id, beta.id],
      routingMode: "round-table",
    });
    const seen: string[] = [];
    orchestrator.runQuickPrompt = async (id) => {
      seen.push(id);
      return id === alpha.id ? "@Beta please review" : "done";
    };
    const send = () =>
      orchestrator.sendChannelMessageAndCollectReplies(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "Review",
          attachmentPaths: [],
        },
        { ownerAuthenticated: true },
      );
    const timer = setTimeout(() => orchestrator.stopChannelDispatch(channel.id), 1000);
    try {
      await send();
      assert.deepEqual(seen, [alpha.id, beta.id]);
    } finally {
      clearTimeout(timer);
    }
  });

  it("avoids private fallback and false delivery when a routine target is unavailable", async () => {
    const { orchestrator, alpha, db } = await setupEnv();
    const channel = orchestrator.createChannel({
      name: "reports",
      topic: "Reports",
      ownerAgentId: alpha.id,
      memberAgentIds: [alpha.id],
    });
    const routine = orchestrator.createRoutine({
      agentId: alpha.id,
      targetChannelId: channel.id,
      name: "Report",
      prompt: "Daily",
      intervalMinutes: 60,
      enabled: true,
    });
    let calls = 0;
    orchestrator.runQuickPrompt = async () => {
      calls++;
      return "";
    };
    orchestrator.updateChannel({ id: channel.id, status: "paused" });
    assert.notEqual((await orchestrator.runRoutineNow(routine.id))?.lastStatus, "completed");
    assert.equal(calls, 0);
    orchestrator.updateChannel({ id: channel.id, status: "active" });
    assert.equal((await orchestrator.runRoutineNow(routine.id))?.lastStatus, "error");
    assert.equal(db.listChannelMessages(channel.id).length, 0);
    orchestrator.deleteChannel(channel.id);
    assert.equal(db.getRoutine(routine.id)?.enabled, false);
  });
});
