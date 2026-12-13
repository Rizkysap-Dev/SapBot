import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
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

    const tmpAttachmentsDir = path.join(orchestrator.workspaceManager.sharedRoot, ".tmp-attachments");
    await mkdir(tmpAttachmentsDir, { recursive: true });
    const samplePng = path.join(tmpAttachmentsDir, "mockup.png");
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
    assert.equal(received[0]?.attachments?.[0]?.path, await realpath(samplePng));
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

    const generatedPng = path.join(orchestrator.workspaceManager.sharedRoot, "wireframe.png");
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

it("ChannelDispatchService enforces canonical storage checks, per-recipient exclusions, hop-1 workspace bounds, and guest isolation", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-stage1-ch-sec-"));
  const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
  const ws = new WorkspaceManager(path.join(dir, "workspaces"));
  const orchestrator = new SapBotOrchestrator({
    db,
    workspaceManager: ws,
    routinePollMs: 0,
  });

  try {
    const sharedRestrictedDir = path.join(ws.sharedRoot, "restricted");
    const sharedDataDir = path.join(ws.sharedRoot, "Data");
    const tmpDir = path.join(ws.sharedRoot, ".tmp-attachments");
    await mkdir(sharedRestrictedDir, { recursive: true });
    await mkdir(sharedDataDir, { recursive: true });
    await mkdir(tmpDir, { recursive: true });

    const writer = orchestrator.createAgent({
      name: "Writer",
      role: "Writer",
      accent: "sky",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    orchestrator.updateAgent({ id: writer.id, excludedFolders: [sharedRestrictedDir] });
    const reviewer = orchestrator.createAgent({
      name: "Reviewer",
      role: "Reviewer",
      accent: "emerald",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const guest = orchestrator.createAgent({
      name: "Auditor",
      role: "Guest Auditor",
      accent: "amber",
      providerId: "openai",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });

    const channel = orchestrator.createChannel({
      name: "HardenedChannel",
      topic: "Boundary checks",
      instructions: "",
      memberAgentIds: [writer.id, reviewer.id],
    });

    const outsideSecret = path.join(dir, "outside-secret.txt");
    const symlinkEscape = path.join(tmpDir, "escape.png");
    const internalDataFile = path.join(sharedDataDir, "agent-data.db");
    const restrictedFile = path.join(sharedRestrictedDir, "budget.md");
    const sharedTeamFile = path.join(ws.sharedRoot, "team-plan.md");
    const stagedGuestPng = path.join(tmpDir, "guest-shot.png");
    const writerPrivateFile = path.join(writer.workspacePath, "writer-draft.md");

    await writeFile(outsideSecret, "secret");
    await symlink(outsideSecret, symlinkEscape);
    await writeFile(internalDataFile, "sqlite-bytes");
    await writeFile(restrictedFile, "restricted-budget");
    await writeFile(sharedTeamFile, "shared-team-plan");
    await writeFile(stagedGuestPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await writeFile(writerPrivateFile, "writer-private-note");

    // 1. Inbound storage rejects outside, symlink-out, internal Shared/Data, and explicit target exclusions
    const initialMsgCount = orchestrator.listChannelMessages(channel.id).length;
    await assert.rejects(
      orchestrator.sendChannelMessage(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "Outside file",
          attachmentPaths: [outsideSecret],
        },
        { ownerAuthenticated: true },
      ),
      /outside authorized directories/i,
    );
    await assert.rejects(
      orchestrator.sendChannelMessage(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "Symlink escape",
          attachmentPaths: [symlinkEscape],
        },
        { ownerAuthenticated: true },
      ),
      /outside authorized directories/i,
    );
    await assert.rejects(
      orchestrator.sendChannelMessage(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          content: "Internal data",
          attachmentPaths: [internalDataFile],
        },
        { ownerAuthenticated: true },
      ),
      /protected SapBot internal or system file/i,
    );
    await assert.rejects(
      orchestrator.sendChannelMessage(
        {
          channelId: channel.id,
          senderType: "user",
          senderId: "user",
          senderName: "Owner",
          targetAgentId: writer.id,
          content: "Targeted excluded",
          attachmentPaths: [restrictedFile],
        },
        { ownerAuthenticated: true },
      ),
      /excluded folder/i,
    );
    assert.equal(orchestrator.listChannelMessages(channel.id).length, initialMsgCount);

    // 2. Per-recipient exclusion filtering on hop 0 & hop 1 workspace isolation
    const dispatchLog: Array<{ agentId: string; attachmentPaths: string[] }> = [];
    orchestrator.runQuickPrompt = (async (agentId, _prompt, _history, overrides) => {
      dispatchLog.push({
        agentId,
        attachmentPaths: (overrides?.attachments ?? []).map((a) => a.path),
      });
      if (agentId === writer.id) {
        // Attempt to emit an internal path + a workspace-private path; only valid writer path survives
        overrides?.onAttachment?.({
          id: "bad-internal",
          name: "agent-data.db",
          path: internalDataFile,
          mimeType: "application/octet-stream",
          sizeBytes: 12,
        });
        overrides?.onAttachment?.({
          id: "writer-priv",
          name: "writer-draft.md",
          path: writerPrivateFile,
          mimeType: "text/markdown",
          sizeBytes: 19,
        });
        return "@Reviewer please check what I attached";
      }
      return "Ack";
    }) as typeof orchestrator.runQuickPrompt;

    // Mentions both Writer (excludes restrictedFile) and Reviewer (allows restrictedFile)
    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "@Writer @Reviewer inspect budget",
        attachmentPaths: [restrictedFile, sharedTeamFile],
      },
      { ownerAuthenticated: true },
    );

    const writerCall = dispatchLog.find((c) => c.agentId === writer.id);
    const reviewerCalls = dispatchLog.filter((c) => c.agentId === reviewer.id);
    assert.ok(writerCall);
    assert.equal(reviewerCalls.length, 2);
    // Writer (hop 0) must NOT receive restrictedFile, only sharedTeamFile
    assert.deepEqual(writerCall.attachmentPaths, [await realpath(sharedTeamFile)]);
    // Hop 0 parallel Reviewer turn receives [restrictedFile, sharedTeamFile], while Writer's hop 1 mention to Reviewer must NOT receive writer-draft.md
    const expectedHop0Paths = [await realpath(restrictedFile), await realpath(sharedTeamFile)];
    assert.equal(
      reviewerCalls.some((c) => c.attachmentPaths.length === 0),
      true,
      "Expected hop-1 Reviewer turn with [] (private writer-draft.md stripped)",
    );
    assert.equal(
      reviewerCalls.some(
        (c) =>
          c.attachmentPaths.length === expectedHop0Paths.length &&
          c.attachmentPaths.every((p, idx) => p === expectedHop0Paths[idx]),
      ),
      true,
      "Expected hop-0 Reviewer turn with [restrictedFile, sharedTeamFile]",
    );

    // Hop 1 message emitted by Writer keeps writer-draft.md and strips internalDataFile
    const writerReplyMsg = orchestrator.listChannelMessages(channel.id).find((m) => m.senderId === writer.id);
    assert.deepEqual(
      writerReplyMsg?.attachments.map((a) => a.name),
      ["writer-draft.md"],
    );

    // 3. Guest isolation: guest turn receives NO channel/staged/member attachments at all (strict zero-attachment boundary)
    dispatchLog.length = 0;
    await orchestrator.sendChannelMessageAndCollectReplies(
      {
        channelId: channel.id,
        senderType: "user",
        senderId: "user",
        senderName: "Owner",
        content: "@Auditor review this request text only",
        attachmentPaths: [stagedGuestPng, sharedTeamFile, writerPrivateFile],
      },
      { ownerAuthenticated: true },
    );
    assert.equal(dispatchLog.length, 1);
    assert.equal(dispatchLog[0]?.agentId, guest.id);
    assert.deepEqual(dispatchLog[0]?.attachmentPaths, []);
  } finally {
    await orchestrator.disposeAsync();
    db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
