import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  reduceStepsAutoExpand,
  resolveChatThinkingAndQueueState,
  resolveMessageStreamingUiState,
} from "../shared/streaming-markdown.js";

describe("Live Thinking Indicator & Queue UI State", () => {
  it("resolves streaming bubble states across empty, spoken-only, reasoning, tool, partial-text, and completed", () => {
    const empty = resolveMessageStreamingUiState({
      status: "streaming",
      content: "",
      reasoning: "",
      toolCalls: [],
    });
    assert.equal(empty.stage, "thinking");
    assert.equal(empty.hasVisibleContent, false);

    const spokenOnly = resolveMessageStreamingUiState({
      status: "streaming",
      content: "<spoken>Sebentar ya, lagi saya cek.</spoken>\n",
      reasoning: "",
      toolCalls: [],
    });
    assert.equal(spokenOnly.stage, "thinking");
    assert.equal(spokenOnly.hasVisibleContent, false);

    const reasoningState = resolveMessageStreamingUiState({
      status: "streaming",
      content: "",
      reasoning: "Line 1\nChecking schema constraints\nAnalyzing migration",
      toolCalls: [],
    });
    assert.equal(reasoningState.stage, "thinking");
    assert.equal(reasoningState.reasoningPreview, "Checking schema constraints Analyzing migration");

    const toolState = resolveMessageStreamingUiState({
      status: "streaming",
      content: "Sebentar...",
      reasoning: "",
      toolCalls: [{ name: "read_file", status: "running" }],
    });
    assert.equal(toolState.stage, "tool");
    assert.equal(toolState.activeToolName, "read_file");
    assert.equal(toolState.hasVisibleContent, true);

    const writingState = resolveMessageStreamingUiState({
      status: "streaming",
      content: "Saya akan memakai alur pemesanan.",
      reasoning: "",
      toolCalls: [],
    });
    assert.equal(writingState.stage, "writing");
    assert.equal(writingState.hasVisibleContent, true);

    const completed = resolveMessageStreamingUiState({
      status: "completed",
      content: "<spoken>Selesai.</spoken>",
      reasoning: "",
      toolCalls: [],
    });
    assert.equal(completed.stage, "idle");
    assert.equal(completed.hasVisibleContent, true);
  });

  it("shows pre-stream thinking card and excludes running items from queued prompts", () => {
    const resSending = resolveChatThinkingAndQueueState({
      queueItems: [
        { status: "running", threadId: "t1" },
        { status: "queued", threadId: "t1" },
      ],
      visibleMessages: [{ role: "user", status: "completed" }],
      hasSelectedAgent: true,
      agentStatus: "idle",
      selectedThreadId: "t1",
      isSendingMessage: true,
      isFilteredOrLoading: false,
    });
    assert.equal(resSending.queuedPrompts.length, 1);
    assert.equal(resSending.queuedPrompts[0]?.status, "queued");
    assert.equal(resSending.showPreStreamThinking, true);

    const resStreamingAssistant = resolveChatThinkingAndQueueState({
      queueItems: [{ status: "running", threadId: "t1" }],
      visibleMessages: [
        { role: "user", status: "completed" },
        { role: "assistant", status: "streaming" },
      ],
      hasSelectedAgent: true,
      agentStatus: "running",
      selectedThreadId: "t1",
      isSendingMessage: false,
      isFilteredOrLoading: false,
    });
    assert.equal(resStreamingAssistant.queuedPrompts.length, 0);
    assert.equal(resStreamingAssistant.showPreStreamThinking, false);
  });

  it("auto-expands steps during streaming, honors manual toggle, auto-collapses on clean finish, and stays open on error", () => {
    const historyClosed = reduceStepsAutoExpand({
      defaultExpandSteps: false,
      prevDefaultExpandSteps: false,
      prevStatus: "completed",
      currentStatus: "completed",
      hasSteps: true,
      hasErrorStep: false,
      prevShowSteps: false,
      userOverrode: false,
    });
    assert.equal(historyClosed.showSteps, false);

    const streamingOpened = reduceStepsAutoExpand({
      defaultExpandSteps: false,
      prevDefaultExpandSteps: false,
      prevStatus: "streaming",
      currentStatus: "streaming",
      hasSteps: true,
      hasErrorStep: false,
      prevShowSteps: false,
      userOverrode: false,
    });
    assert.equal(streamingOpened.showSteps, true);

    const userClosedDuringStream = reduceStepsAutoExpand({
      defaultExpandSteps: false,
      prevDefaultExpandSteps: false,
      prevStatus: "streaming",
      currentStatus: "streaming",
      hasSteps: true,
      hasErrorStep: false,
      prevShowSteps: false,
      userOverrode: true,
    });
    assert.equal(userClosedDuringStream.showSteps, false);
    assert.equal(userClosedDuringStream.userOverrode, true);

    const finishedClean = reduceStepsAutoExpand({
      defaultExpandSteps: false,
      prevDefaultExpandSteps: false,
      prevStatus: "streaming",
      currentStatus: "completed",
      hasSteps: true,
      hasErrorStep: false,
      prevShowSteps: true,
      userOverrode: false,
    });
    assert.equal(finishedClean.showSteps, false);

    const finishedWithError = reduceStepsAutoExpand({
      defaultExpandSteps: false,
      prevDefaultExpandSteps: false,
      prevStatus: "streaming",
      currentStatus: "completed",
      hasSteps: true,
      hasErrorStep: true,
      prevShowSteps: true,
      userOverrode: false,
    });
    assert.equal(finishedWithError.showSteps, true);
  });

  for (const [prevStatus, currentStatus] of [
    ["streaming", "streaming"],
    ["streaming", "completed"],
    ["completed", "completed"],
  ] as const) {
    it(`preserves manual step toggles with expansion enabled (${prevStatus} to ${currentStatus})`, () => {
      const input = {
        defaultExpandSteps: true,
        prevDefaultExpandSteps: true,
        prevStatus,
        currentStatus,
        hasSteps: true,
        hasErrorStep: false,
      };
      assert.deepEqual(reduceStepsAutoExpand({ ...input, prevShowSteps: false, userOverrode: false }), {
        showSteps: true,
        userOverrode: false,
      });
      for (const prevShowSteps of [false, true]) {
        assert.deepEqual(reduceStepsAutoExpand({ ...input, prevShowSteps, userOverrode: true }), {
          showSteps: prevShowSteps,
          userOverrode: true,
        });
      }
    });
  }

  it("resets manual step toggles when the global expansion preference changes", () => {
    const input = {
      prevStatus: "completed",
      currentStatus: "completed",
      hasSteps: true,
      hasErrorStep: false,
      userOverrode: true,
    };
    for (const defaultExpandSteps of [true, false]) {
      const next = reduceStepsAutoExpand({
        ...input,
        defaultExpandSteps,
        prevDefaultExpandSteps: !defaultExpandSteps,
        prevShowSteps: !defaultExpandSteps,
      });
      assert.deepEqual(next, { showSteps: defaultExpandSteps, userOverrode: false });
    }
  });

  it("wires live thinking helpers into MessageCard and ChatWorkspaceView", () => {
    const rendererRoot = path.resolve(import.meta.dirname, "../renderer/src");
    const messageCard = readFileSync(path.join(rendererRoot, "components/chat/MessageCard.tsx"), "utf8");
    const chatView = readFileSync(path.join(rendererRoot, "components/chat/ChatWorkspaceView.tsx"), "utf8");
    assert.ok(messageCard.includes("resolveMessageStreamingUiState"));
    assert.ok(messageCard.includes("reduceStepsAutoExpand"));
    assert.ok(messageCard.includes("StreamingElapsedBadge"));
    assert.ok(chatView.includes("resolveChatThinkingAndQueueState"));
  });
});
