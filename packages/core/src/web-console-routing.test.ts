import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { WEB_DASHBOARD_JS } from "./server/web-dashboard.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

// Exercise the shipped script, replacing only browser boot and presentation dependencies.
function consoleClient(request: (url: string, options: RequestInit) => Promise<Response>) {
  const nodes = new Map<string, ElementStub>();
  let form: ElementStub;
  const controls: ElementStub[] = [];
  class ElementStub {
    classList = { add() {}, remove() {}, toggle() {} };
    textContent = "";
    className = "";
    remove() {}
    value = "";
    handlers = new Map<string, (event: { preventDefault(): void; target: ElementStub }) => Promise<void>>();
    constructor(readonly tag: string) {
      controls.push(this);
      if (tag === "form") form = this;
    }
    setAttribute(key: string, value: string) {
      if (key === "id") nodes.set(value, this);
    }
    appendChild(_child: unknown) {}
    addEventListener(
      name: string,
      callback: (event: { preventDefault(): void; target: ElementStub }) => Promise<void>,
    ) {
      this.handlers.set(name, callback);
    }
    fire(name: string) {
      return this.handlers.get(name)?.({ preventDefault() {}, target: this });
    }
  }
  nodes.set("panel-channels", new ElementStub("div"));
  const dom = {
    getElementById: (id: string) => nodes.get(id),
    createElement: (tag: string) => new ElementStub(tag),
    createTextNode: String,
  };
  nodes.set("console-view", new ElementStub("div"));
  nodes.set("auth-view", new ElementStub("div"));
  const storage = { getItem: () => null, removeItem() {} };
  const script = WEB_DASHBOARD_JS.slice(
    WEB_DASHBOARD_JS.indexOf("const STORAGE_TOKEN_KEY"),
    WEB_DASHBOARD_JS.lastIndexOf("void boot();"),
  );
  const init = new Function(
    "fetch",
    "document",
    "localStorage",
    "sessionStorage",
    script +
      `
 const errors=[];
 showToast=(text)=>errors.push(text);
 const svgIcon=()=>{};
 renderChannelMessagesOnly=renderChatMessagesOnly=renderChat=()=>{};
 return {state,errors,selectAgent,disconnectSession,renderMemoryCorrectionDrawer,handleWsEvent,sendChatText,selectChannel,renderChannels,revoke:revokeDevice,set requestAdminUnlockModal(fn){requestAdminUnlockModal=fn;}};
 `,
  );
  return {
    app: init(request, dom, storage, storage),
    control: (name: string) => {
      const node = controls.findLast(
        (el) => el.textContent === name || el.tag === name || el.className === name,
      );
      assert.ok(node);
      return node;
    },
    input: () => {
      const input = nodes.get("channel-composer-input");
      assert.ok(input);
      return input;
    },
    submit: () => form.fire("submit"),
  };
}

it("routes chat and device operations through the local host and finalizes only the matching stream", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "console-host-"));
  const db = new SapBotDatabase(path.join(dir, "test.db"));
  const host = new SapBotOrchestrator({
    db,
    workspaceManager: new WorkspaceManager(path.join(dir, "work")),
    routinePollMs: 0,
  });
  const bridge = new HostBridgeServer({ orchestrator: host, host: "127.0.0.1", port: 0 });
  try {
    const agent = host.createAgent({
      name: "Writer",
      role: "Editor",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
    const thread = db.listThreads(agent.id)[0] ?? db.createThread(agent.id, "Draft");
    const prompts: string[] = [];
    host.sendMessage = async (input) => {
      prompts.push(input.prompt);
      return { thread } as Awaited<ReturnType<typeof host.sendMessage>>;
    };
    const info = await bridge.start();
    const { app } = consoleClient((url, options) => fetch(`http://127.0.0.1:${info.port}${url}`, options));
    Object.assign(app.state, {
      token: info.token,
      selectedAgentId: agent.id,
      selectedThreadId: thread.id,
      activeNav: "chat",
    });
    await app.sendChatText("hello");
    assert.deepEqual(prompts, ["hello"]);
    const message = db.createMessage({
      agentId: agent.id,
      threadId: thread.id,
      role: "assistant",
      content: "AB",
      status: "completed",
    });
    for (const textDelta of ["A", "B"])
      app.handleWsEvent({
        type: "message.delta",
        messageId: message.id,
        threadId: thread.id,
        agentId: agent.id,
        textDelta,
      });
    const drafts = app.state.streamingByThread[thread.id];
    assert.equal(drafts[message.id], "AB");
    drafts.other = "still running";
    app.handleWsEvent({ type: "message.completed", message });
    assert.deepEqual(app.state.streamingByThread[thread.id], { other: "still running" });
    const pin = String(Math.floor(Math.random() * 800000 + 100000));
    bridge.setAdminPin(pin);
    app.requestAdminUnlockModal = async () => ({ pin });
    const user = db.createAuthUser({ username: "fixture", password: crypto.randomUUID() });
    const owner = db.createAuthDeviceSession({ userId: user.id, deviceName: "Owner", status: "active" });
    const target = db.createAuthDeviceSession({ userId: user.id, deviceName: "Tablet", status: "active" });
    app.state.token = owner.token;
    await app.revoke(target.device.id);
    assert.equal(db.listAuthDevices().find((d) => d.id === target.device.id)?.status, "revoked");
    assert.deepEqual(app.errors, []);
  } finally {
    await bridge.stop();
    await host.disposeAsync();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("keeps drafts, uploads and replies with their channel through races and failed sends", async () => {
  const sent: unknown[] = [];
  let fail = true;
  const { app, input, submit } = consoleClient(async (url, opts) => {
    if (url.endsWith("/read")) return Response.json({});
    if (opts.method === "POST") {
      sent.push([url, JSON.parse(String(opts.body))]);
      return fail ? Response.json({ error: "offline" }, { status: 503 }) : Response.json({});
    }
    if (url.includes("/A/")) await new Promise((resolve) => setTimeout(resolve, 15));
    return Response.json({ messages: [{ channelId: url.includes("/A/") ? "A" : "B" }] });
  });
  app.state.channels = [
    { id: "A", name: "Alpha" },
    { id: "B", name: "Beta" },
  ];
  app.state.activeNav = "channels";
  await app.selectChannel("A");
  input().value = "draft A";
  await input().fire("input");
  const draft = app.state.channelDrafts.get("A");
  draft.attachments.push({
    fileName: "a.txt",
    filePath: "/fixture/a.txt",
  });
  draft.reply = { id: "parent", senderName: "Owner", content: "Question" };
  await Promise.all([app.selectChannel("A"), app.selectChannel("B")]);
  assert.equal(app.state.channelMessages[0].channelId, "B");
  assert.equal(input().value, "");
  await submit();
  assert.equal(sent.length, 0);
  await app.selectChannel("A");
  await submit();
  assert.equal(input().value, "draft A");
  fail = false;
  await submit();
  assert.equal(input().value, "");
  assert.deepEqual(sent[0], [
    "/api/channels/A/messages",
    { content: "draft A", attachmentPaths: ["/fixture/a.txt"], replyToId: "parent" },
  ]);
  assert.deepEqual(sent[0], sent[1]);
});

it("prevents duplicate submissions and keeps changes made while waiting for acknowledgement", async () => {
  let accept!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    accept = resolve;
  });
  let requests = 0;
  const { app, input, submit } = consoleClient(async (url, opts) => {
    if (opts.method !== "POST" || url.endsWith("/read")) return Response.json({ messages: [] });
    requests++;
    return pending;
  });
  app.state.channels = [{ id: "A", name: "Alpha" }];
  app.state.activeNav = "channels";
  await app.selectChannel("A");
  input().value = "first";
  await input().fire("input");
  const first = submit();
  const duplicate = submit();
  input().value = "second";
  await input().fire("input");
  const draft = app.state.channelDrafts.get("A");
  const attachment = { fileName: "next.txt", filePath: "/fixture/next.txt" };
  draft.attachments.push(attachment);
  accept(Response.json({}));
  await Promise.all([first, duplicate]);
  assert.equal(requests, 1);
  assert.equal(input().value, "second");
  assert.deepEqual(draft.attachments, [attachment]);
});

it("keeps a rejected prompt editable without redirecting the new selection", async () => {
  let rejectSend!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    rejectSend = resolve;
  });
  const { app } = consoleClient(() => pending);
  Object.assign(app.state, { selectedAgentId: "owner", selectedThreadId: "A" });
  let accepted = false;
  const request = app.sendChatText("draft", [], () => {
    accepted = true;
  });
  const draft = app.state.chatDrafts.get(JSON.stringify(["owner", "A"]));
  assert.equal(draft.pending, true);
  app.state.selectedThreadId = "B";
  rejectSend(Response.json({ error: "offline" }, { status: 503 }));
  await request;
  assert.equal(accepted, false);
  assert.equal(draft.pending, false);
  assert.equal(app.state.selectedThreadId, "B");
  assert.equal(app.errors.length, 1);
});

it("acknowledges only visible channel history and keeps edits out of unread counts", async () => {
  const reads: string[] = [];
  const { app } = consoleClient(async (url, options) => {
    if (options.method === "POST") reads.push(url);
    return Response.json({ messages: [{ id: "first", channelId: "A" }] });
  });
  app.state.channels = [
    { id: "A", name: "Alpha", unreadCount: 1 },
    { id: "B", name: "Beta", unreadCount: 0 },
  ];
  app.state.activeNav = "overview";
  await app.selectChannel("A");
  assert.deepEqual(reads, []);
  const message = { channelId: "B", senderType: "agent", id: "second" };
  for (const change of ["created", "created", "updated"]) {
    app.handleWsEvent({ type: "channel.message", change, message, unreadCount: 1 });
  }
  assert.equal(app.state.channels[1].unreadCount, 1);
  app.state.activeNav = "channels";
  await app.selectChannel("A");
  assert.deepEqual(reads, ["/api/channels/A/read?through=first"]);
  app.handleWsEvent({
    type: "channel.message",
    change: "updated",
    message: { ...message, channelId: "A" },
    unreadCount: 0,
  });
  assert.equal(app.state.channelMessages.length, 1);
  assert.equal(reads.length, 1);
});

it("discards correction drafts and late previews on agent changes and disconnect", async () => {
  const calls: string[] = [];
  const { app, control, submit } = consoleClient(async (url, opts) => {
    if (opts.method === "POST") {
      calls.push(url);
      assert.equal(JSON.parse(String(opts.body)).mode, "global-preference");
      return Response.json({ preview: { revision: "v1" } });
    }
    return Response.json({ threads: [] });
  });
  const state = app.state;
  state.selectedAgentId = "A";
  state.memoryCorrectionOpen = true;
  app.renderMemoryCorrectionDrawer();
  const field = control("textarea");
  field.value = "Draft for A";
  await field.fire("input");
  await control("Global Preference").fire("click");
  const late = control("Preview Impact").fire("click");
  await control("drawer-backdrop").fire("click");
  await app.selectAgent("B");
  await late;
  assert.equal(state.memoryCorrectionPreview, null);
  assert.equal(state.memoryCorrectionMode, "project-only");
  state.memoryCorrectionOpen = true;
  app.renderMemoryCorrectionDrawer();
  assert.equal(control("textarea").value, "");
  await submit();
  assert.deepEqual(calls, ["/api/memories/correction-preview"]);
  const next = control("textarea");
  next.value = "Draft for B";
  await next.fire("input");
  app.disconnectSession("");
  assert.equal(state.memoryCorrectionDraft, "");
  assert.equal(state.memoryCorrectionOpen, false);
});
