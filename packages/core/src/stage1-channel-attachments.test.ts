import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { type AttachmentRef, SendChannelMessageInputSchema } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { MAX_STAGED_ATTACHMENT_CHARS, validateStagedAttachmentInput } from "./tools/tool-security.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

it("SendChannelMessageInputSchema allows attachment-only messages and rejects empty payloads", () => {
  const withAttachment = SendChannelMessageInputSchema.parse({
    channelId: "ch-1",
    content: "   ",
    attachmentPaths: ["/tmp/screenshot.png"],
  });
  assert.equal(withAttachment.content, "");
  assert.deepEqual(withAttachment.attachmentPaths, ["/tmp/screenshot.png"]);

  assert.throws(() => {
    SendChannelMessageInputSchema.parse({
      channelId: "ch-1",
      content: "   ",
      attachmentPaths: [],
    });
  }, /Message content or at least one attachment is required/);
});

it("validateStagedAttachmentInput blocks active/script extensions and enforces size limits", () => {
  for (const blockedName of [
    "evil.html",
    "page.HTM",
    "vector.svg",
    "run.sh",
    "payload.js",
    "app.exe",
    "x.html.",
  ]) {
    assert.throws(() => {
      validateStagedAttachmentInput(blockedName, Buffer.from("hello").toString("base64"), false);
    }, /blocked for security reasons/i);
  }

  assert.throws(() => {
    validateStagedAttachmentInput("big.txt", "a".repeat(MAX_STAGED_ATTACHMENT_CHARS + 1), true);
  }, /character limit/i);

  assert.throws(() => {
    validateStagedAttachmentInput("empty.txt", "", true);
  }, /cannot be empty/i);

  const ok = validateStagedAttachmentInput("notes.md", "# Hello", true);
  assert.equal(ok.safeFileName, "notes.md");
  assert.equal(ok.buffer.toString("utf8"), "# Hello");
});

it("ChannelDispatchService forwards channel attachments to runQuickPrompt on hop 0", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-stage1-ch-att-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
    routinePollMs: 0,
  });

  try {
    const agent = orchestrator.createAgent({
      name: "Reviewer",
      role: "Code Reviewer",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const channel = orchestrator.createChannel({
      name: "DesignReview",
      topic: "Review screenshots",
      instructions: "",
      memberAgentIds: [agent.id],
    });

    const samplePng = path.join(dir, "mockup.png");
    await writeFile(samplePng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const received: Array<{ prompt: string; attachments?: AttachmentRef[] }> = [];
    orchestrator.runQuickPrompt = (async (_agentId, prompt, _history, overrides) => {
      received.push({ prompt, attachments: overrides?.attachments });
      return "Reviewed mockup.";
    }) as typeof orchestrator.runQuickPrompt;

    const replies = await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "",
        attachmentPaths: [samplePng],
      },
      { ownerAuthenticated: true },
    );

    assert.equal(replies.length, 1);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.attachments?.length, 1);
    assert.equal(received[0]?.attachments?.[0]?.name, "mockup.png");
    assert.match(received[0]?.prompt ?? "", /\[Attachments: mockup\.png\]/);
  } finally {
    await orchestrator.disposeAsync();
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it("ChannelDispatchService saves agent attachments via onAttachment and forwards to hop 1 mentions", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-stage1-ch-agent-att-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
    routinePollMs: 0,
  });

  try {
    const designer = orchestrator.createAgent({
      name: "Designer",
      role: "UI Designer",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const reviewer = orchestrator.createAgent({
      name: "Security",
      role: "Security Reviewer",
      accent: "emerald",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const channel = orchestrator.createChannel({
      name: "Stage1Review",
      topic: "Design & security check",
      instructions: "",
      memberAgentIds: [designer.id, reviewer.id],
    });

    const generatedPng = path.join(dir, "wireframe.png");
    await writeFile(generatedPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const calls: Array<{ agentId: string; attachments?: AttachmentRef[] }> = [];
    orchestrator.runQuickPrompt = (async (agentId, _prompt, _history, overrides) => {
      calls.push({ agentId, attachments: overrides?.attachments });
      if (agentId === designer.id) {
        overrides?.onAttachment?.({
          id: "att-gen-1",
          name: "wireframe.png",
          path: generatedPng,
          mimeType: "image/png",
          sizeBytes: 4,
        });
        return "@Security please inspect the attached wireframe.";
      }
      return "Looks safe.";
    }) as typeof orchestrator.runQuickPrompt;

    const replies = await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "@Designer create a wireframe",
        attachmentPaths: [],
      },
      { ownerAuthenticated: true },
    );

    assert.equal(replies.length, 2);
    assert.equal(replies[0]?.attachments?.length, 1);
    assert.equal(replies[0]?.attachments?.[0]?.name, "wireframe.png");
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.agentId, reviewer.id);
    assert.equal(calls[1]?.attachments?.length, 1);
    assert.equal(calls[1]?.attachments?.[0]?.name, "wireframe.png");
  } finally {
    await orchestrator.disposeAsync();
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
