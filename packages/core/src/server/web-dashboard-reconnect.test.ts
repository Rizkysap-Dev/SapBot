import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { WEB_DASHBOARD_JS } from "./web-dashboard.js";

function dashboard() {
  const timers = new Map<number, { run: () => void; delay: number }>();
  const tickets: Array<(response: Response | PromiseLike<Response>) => void> = [];
  const sockets: Socket[] = [];
  const events: unknown[] = [];
  const statuses: string[] = [];
  let id = 0;
  class Socket {
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    closed = false;
    readyState = 1;
    constructor(public url: string) {
      sockets.push(this);
    }
    send() {}
    close() {
      this.closed = true;
      this.readyState = 3;
      this.onclose?.({ code: 1000 });
    }
  }
  const state = {
    token: "test",
    wsConnectSeq: 0,
    wsHasConnectedOnce: false,
    wsReconnectAttempts: 0,
    wsReconnectTimer: null,
    wsHeartbeatTimer: null,
    wsPongTimer: null,
    wsLastSequence: 0,
    streamingByThread: {} as Record<string, Record<string, string>>,
    channelStreamingByChannel: {} as Record<string, Record<string, unknown>>,
    selectedThreadId: null as string | null,
    selectedChannelId: null as string | null,
    activeNav: "chat",
    ws: null,
    chatDrafts: new Map(),
    channelDrafts: new Map(),
  };
  const reconcileCalls = {
    agentsAndChannels: 0,
    overviewAndBriefs: 0,
    threadMessages: [] as string[],
    channelMessages: [] as string[],
  };
  const source = (from: string, to: string) => {
    const start = WEB_DASHBOARD_JS.indexOf(from);
    const end = WEB_DASHBOARD_JS.indexOf(to, start);
    assert.ok(start !== -1 && end > start);
    return WEB_DASHBOARD_JS.slice(start, end);
  };
  const code = [
    source("async function api(", "async function downloadMediaFile("),
    source("function disconnectSession(", "function updateWsUi("),
    source("function stopWsHeartbeat(", "function handleWsEvent("),
    "({connectWebSocket,disconnectSession})",
  ].join("\n");
  const noop = () => {};
  const client = runInNewContext(code, {
    state,
    WebSocket: Socket,
    location: { protocol: "https:", host: "example.test" },
    fetch: () => new Promise<Response>((resolve) => tickets.push(resolve)),
    handleWsEvent: (event: unknown) => events.push(event),
    updateWsUi: (status: string) => statuses.push(status),
    setTimeout: (run: () => void, delay: number) => {
      timers.set(++id, { run, delay });
      return id;
    },
    clearTimeout: (timer: number) => timers.delete(timer),
    setInterval: (run: () => void, delay: number) => {
      timers.set(++id, { run, delay });
      return id;
    },
    clearInterval: (timer: number) => timers.delete(timer),
    loadAgentsAndChannels: async () => {
      reconcileCalls.agentsAndChannels += 1;
    },
    loadOverviewAndBriefs: async () => {
      reconcileCalls.overviewAndBriefs += 1;
    },
    loadThreadMessages: async (threadId: string) => {
      reconcileCalls.threadMessages.push(threadId);
    },
    loadChannelMessages: async (channelId: string) => {
      reconcileCalls.channelMessages.push(channelId);
    },
    resetMemoryCorrection: noop,
    setDrawerOpen: noop,
    showAuthError: noop,
    STORAGE_TOKEN_KEY: "test",
    localStorage: { removeItem: noop },
    sessionStorage: { removeItem: noop },
    $: () => ({ classList: { add: noop, remove: noop } }),
  }) as { connectWebSocket: () => Promise<void>; disconnectSession: () => void };
  const reply = (status = 200, ticket = "ticket") => {
    const resolve = tickets.shift();
    assert.ok(resolve);
    resolve(Response.json({ ticket }, { status }));
  };
  const open = async () => {
    const pending = client.connectWebSocket();
    reply();
    await pending;
    const ws = sockets.at(-1);
    assert.ok(ws);
    ws.onopen?.();
    return ws;
  };
  return { ...client, open, reply, timers, events, sockets, tickets, statuses, state, reconcileCalls };
}

describe("Hosted Web Console socket lifecycle", () => {
  it("detaches the old socket and ignores queued callbacks after a manual retry", async () => {
    const web = dashboard();
    const old = await web.open();
    const { onclose, onmessage, onopen } = old;
    const next = await web.open();
    assert.equal(old.closed, true);
    assert.deepEqual([old.onopen, old.onmessage, old.onclose], [null, null, null]);
    onclose?.({ code: 1006 });
    onmessage?.({ data: '{"type":"stale"}' });
    onopen?.();
    next.onmessage?.({ data: '{"type":"current"}' });
    assert.equal(web.timers.size, 1);
    assert.deepEqual(web.statuses, ["live", "live"]);
    assert.equal(web.events.length, 1);
    assert.equal(JSON.stringify(web.events[0]), '{"type":"current"}');
    next.onclose?.({ code: 4001 });
    assert.equal(web.timers.size, 0);
    assert.equal(web.state.token, "");
  });

  it("ignores stale tickets, including a delayed 401, and cancels connections at sign-out", async () => {
    const web = dashboard();
    const first = web.connectWebSocket();
    const second = web.connectWebSocket();
    const latest = web.connectWebSocket();
    web.reply(200, "old");
    web.reply(401);
    web.reply(200, "new");
    await Promise.all([first, second, latest]);
    assert.equal(web.sockets.length, 1);
    assert.equal(web.sockets[0]?.url, "wss://example.test/ws?ticket=new");
    const pending = web.connectWebSocket();
    web.disconnectSession();
    web.reply();
    await pending;
    assert.equal(web.sockets.length, 1);
    assert.equal(web.timers.size, 0);
  });

  it("retries network failures but leaves HTTP authorization failures for user action", async () => {
    const web = dashboard();
    const pending = web.connectWebSocket();
    const reply = web.tickets.shift();
    assert.ok(reply);
    reply(Promise.reject(new Error("Offline")));
    await pending;
    assert.equal(web.timers.size, 1);
    const retry = web.connectWebSocket();
    web.reply(403);
    await retry;
    assert.equal(web.timers.size, 0);
    assert.equal(web.sockets.length, 0);
    assert.equal(web.statuses.at(-1), "http");
  });

  it("backs off on failed ticket requests, caps the delay and cancels a queued retry on success", async () => {
    const web = dashboard();
    for (const base of [1500, 3000, 6000, 12000, 24000, 30000, 30000]) {
      const pending = web.connectWebSocket();
      web.reply(503);
      await pending;
      assert.equal(web.timers.size, 1);
      const retry = Array.from(web.timers.values())[0];
      assert.ok(retry && retry.delay >= base * 0.8 && retry.delay <= Math.min(30000, base * 1.2));
    }
    const stale = Array.from(web.timers.values())[0];
    const ws = await web.open();
    stale?.run();
    assert.equal(web.tickets.length, 0);
    assert.equal(web.timers.size, 1);
    ws.onclose?.({ code: 1006 });
    assert.equal(web.state.wsReconnectAttempts, 1);
    const retry = Array.from(web.timers.values())[0];
    assert.ok(retry && retry.delay >= 1200 && retry.delay <= 1800);
    retry.run();
    assert.equal(web.tickets.length, 1);
    web.disconnectSession();
    web.reply(503);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(web.timers.size, 0);
  });

  it("stages attachments from host path and name fields", async () => {
    const { WEB_DASHBOARD_JS } = await import("./web-dashboard.js");
    assert.match(WEB_DASHBOARD_JS, /res\.attachment\?\.path \|\| res\.attachment\?\.filePath/);
    assert.match(WEB_DASHBOARD_JS, /res\.attachment\?\.name \|\| res\.attachment\?\.fileName/);
    assert.match(WEB_DASHBOARD_JS, /ws\.send\("ping"\)/);
    assert.match(WEB_DASHBOARD_JS, /event\.type === "estop.updated"/);
  });

  it("only reconciles on actual reconnects via wsHasConnectedOnce and resets on sign-out", async () => {
    const web = dashboard();
    web.state.selectedThreadId = "thread-1";
    web.state.selectedChannelId = "chan-1";
    web.state.streamingByThread = { "thread-1": { "msg-1": "partial" } };

    // First open after page boot must not trigger duplicate reconciliation.
    assert.equal(web.state.wsHasConnectedOnce, false);
    await web.open();
    assert.equal(web.state.wsHasConnectedOnce, true);
    assert.equal(web.reconcileCalls.agentsAndChannels, 0);
    assert.equal(web.reconcileCalls.overviewAndBriefs, 0);
    assert.deepEqual(web.reconcileCalls.threadMessages, []);
    assert.deepEqual(web.reconcileCalls.channelMessages, []);
    assert.deepEqual(web.state.streamingByThread, { "thread-1": { "msg-1": "partial" } });

    // Reconnect open reconciles state and clears stale streaming drafts.
    await web.open();
    assert.equal(web.reconcileCalls.agentsAndChannels, 1);
    assert.equal(web.reconcileCalls.overviewAndBriefs, 1);
    assert.deepEqual(web.reconcileCalls.threadMessages, ["thread-1"]);
    assert.deepEqual(web.reconcileCalls.channelMessages, ["chan-1"]);
    assert.deepEqual(Object.keys(web.state.streamingByThread), []);

    // Signing out resets wsHasConnectedOnce so the next fresh session does not reconcile on first open.
    web.disconnectSession();
    assert.equal(web.state.wsHasConnectedOnce, false);
    web.state.token = "fresh-token";
    await web.open();
    assert.equal(web.state.wsHasConnectedOnce, true);
    assert.equal(web.reconcileCalls.agentsAndChannels, 1);
  });

  it("clears streaming draft and re-renders active chat thread on turn.error", () => {
    const start = WEB_DASHBOARD_JS.indexOf("function handleWsEvent(");
    const end = WEB_DASHBOARD_JS.indexOf("function updateEstopBanner(", start);
    assert.ok(start !== -1 && end > start);
    const toasts: string[] = [];
    let renderChatMessagesCalls = 0;
    const state = {
      activeNav: "chat",
      selectedThreadId: "thread-active",
      streamingByThread: {
        "thread-active": { "msg-1": "halfway..." },
        "thread-other": { "msg-2": "still running..." },
      } as Record<string, Record<string, string>>,
    };
    const { handleWsEvent } = runInNewContext(`${WEB_DASHBOARD_JS.slice(start, end)}\n({handleWsEvent})`, {
      state,
      showToast: (msg: string) => toasts.push(msg),
      renderChatMessagesOnly: () => {
        renderChatMessagesCalls += 1;
      },
    }) as { handleWsEvent: (event: Record<string, unknown>) => void };

    // Inactive thread clears its streaming state without re-rendering the active thread.
    handleWsEvent({ type: "turn.error", threadId: "thread-other", error: "Other thread failed" });
    assert.equal(state.streamingByThread["thread-other"], undefined);
    assert.ok(state.streamingByThread["thread-active"]);
    assert.equal(renderChatMessagesCalls, 0);
    assert.deepEqual(toasts, ["Other thread failed"]);

    // Active thread clears its streaming bubble and triggers re-render.
    handleWsEvent({ type: "turn.error", threadId: "thread-active", error: "Model timeout" });
    assert.equal(state.streamingByThread["thread-active"], undefined);
    assert.equal(renderChatMessagesCalls, 1);
    assert.deepEqual(toasts, ["Other thread failed", "Model timeout"]);
  });
});
