import { afterEach, describe, expect, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

mock.module("react-native", () => ({ Platform: { OS: "ios" }, Alert: { alert: () => {} } }));
mock.module("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
const { SapBotMobileClient } = await import("../client");

const original = {
  fetch: globalThis.fetch,
  WebSocket: globalThis.WebSocket,
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
};
afterEach(() => {
  Object.assign(globalThis, original);
});
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function setup() {
  const timers = new Map<number, { run: () => void; delay: number }>();
  let id = 0;
  globalThis.setTimeout = ((run: () => void, delay: number) => {
    timers.set(++id, { run, delay });
    return id;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((key: number) => {
    timers.delete(key);
  }) as typeof clearTimeout;
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 1;
    sent: string[] = [];
    onopen?: () => void;
    onclose?: (ev: { code: number; reason: string }) => void;
    onerror?: () => void;
    onmessage?: (ev: { data: string }) => void;
    constructor(public url: string) {
      sockets.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close(code = 1000, reason = "") {
      this.readyState = 3;
      this.onclose?.({ code, reason });
    }
    message(type: string) {
      this.onmessage?.({ data: JSON.stringify({ type, frame: {} }) });
    }
  }
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  const client = new SapBotMobileClient({ name: "Test", url: "https://host.example.com", token: "test" });
  const retry = () => {
    expect(timers.size).toBe(1);
    const entry = Array.from(timers)[0];
    if (!entry) throw new Error("Missing reconnect timer");
    const [key, timer] = entry;
    timers.delete(key);
    timer.run();
    return timer.delay;
  };
  return { client, timers, sockets, retry };
}

describe("Mobile socket recovery", () => {
  it("backs off on 503, network errors and invalid tickets and only sends legacy auth after a 404", async () => {
    const { client, timers, sockets, retry } = setup();
    let calls = 0;
    const attempts: number[] = [];
    globalThis.fetch = (async () => {
      calls++;
      if (calls === 1) return Response.json({}, { status: 503 });
      if (calls === 2) throw new Error("timeout");
      if (calls === 3) return Response.json({ ticket: " " });
      return Response.json({}, { status: 404 });
    }) as typeof fetch;
    const stop = client.connectWebSocket(
      () => {},
      undefined,
      undefined,
      (attempt) => attempts.push(attempt),
    );
    try {
      for (const base of [1500, 3000, 6000]) {
        await flush();
        expect(sockets).toHaveLength(0);
        const delay = retry();
        expect(delay).toBeGreaterThanOrEqual(base * 0.8);
        expect(delay).toBeLessThanOrEqual(base * 1.2);
      }
      await flush();
      expect(attempts).toEqual([1, 2, 3]);
      expect(sockets).toHaveLength(1);
      expect(sockets[0]?.url).toBe("wss://host.example.com/ws");
      sockets[0]?.onopen?.();
      expect(sockets[0]?.sent).toEqual([JSON.stringify({ type: "auth", token: "test" })]);
      sockets[0]?.close(1006);
      sockets[0]?.close(1006);
      expect(timers.size).toBe(1);
    } finally {
      stop();
    }
    expect(timers.size).toBe(0);
  });

  it("does not downgrade or retry rejected device credentials", async () => {
    const { client, timers, sockets } = setup();
    globalThis.fetch = (async () => Response.json({ error: "revoked" }, { status: 401 })) as typeof fetch;
    const errors: string[] = [];
    const stop = client.connectWebSocket(
      () => {},
      undefined,
      (reason) => errors.push(reason),
    );
    await flush();
    expect(errors).toEqual(["revoked"]);
    expect(sockets).toHaveLength(0);
    expect(timers.size).toBe(0);
    stop();
  });

  it("retries Private LAN HTTP 403 ticket failures without treating them as revoked tokens", async () => {
    const { client, timers, sockets } = setup();
    globalThis.fetch = (async () => Response.json({ error: "forbidden" }, { status: 403 })) as typeof fetch;
    const errors: string[] = [];
    const stop = client.connectWebSocket(
      () => {},
      undefined,
      (reason) => errors.push(reason),
    );
    await flush();
    expect(errors).toEqual([]);
    expect(sockets).toHaveLength(0);
    expect(timers.size).toBe(1);
    stop();
  });

  it("coalesces stream probes, drops stale callbacks and cancels retries on close", async () => {
    const { client, timers, sockets } = setup();
    let resolveTicket!: (ticket: Response) => void;
    let requests = 0;
    globalThis.fetch = (() => {
      requests++;
      return new Promise<Response>((resolve) => {
        resolveTicket = resolve;
      });
    }) as typeof fetch;
    const frames: unknown[] = [];
    const errors: string[] = [];
    const states: string[] = [];
    const stream = client.connectRemoteDesktopStream(
      {},
      {
        onFrame: (frame) => frames.push(frame),
        onError: (error) => errors.push(error),
        onStateChange: (state) => states.push(state),
      },
    );
    try {
      stream.probe();
      stream.probe();
      expect(requests).toBe(1);
      resolveTicket(Response.json({ ticket: "first" }));
      await flush();
      const first = sockets[0];
      if (!first) throw new Error("Missing initial socket");
      first.close(1006);
      first.close(1006);
      expect(timers.size).toBe(1);
      const delay = Array.from(timers.values())[0]?.delay;
      expect(delay).toBeGreaterThanOrEqual(1200);
      expect(delay).toBeLessThanOrEqual(1800);
      stream.probe();
      stream.probe();
      expect(requests).toBe(2);
      resolveTicket(Response.json({ ticket: "second" }));
      await flush();
      expect(timers.size).toBe(0);
      const second = sockets[1];
      if (!second) throw new Error("Missing replacement socket");
      second.message("auth.ok");
      second.message("frame");
      first.onopen?.();
      first.message("frame");
      first.onerror?.();
      first.close(4003, "Admin PIN required");
      expect(frames).toHaveLength(1);
      expect(states.at(-1)).toBe("connected");
      expect(errors).toEqual([]);
      expect(stream.sendInput({ type: "keyboard", action: "type", text: "a" })).toBe(true);
      second.close(1006);
      expect(timers.size).toBe(1);
    } finally {
      stream.close();
    }
    stream.probe();
    expect(timers.size).toBe(0);
    expect(requests).toBe(2);
  });

  it("does not reopen a stream when a ticket arrives after disposal", async () => {
    const { client, timers, sockets } = setup();
    globalThis.fetch = (async () => Response.json({ ticket: "late" })) as typeof fetch;
    const stream = client.connectRemoteDesktopStream({}, { onFrame: () => {} });
    stream.close();
    await flush();
    expect(sockets).toHaveLength(0);
    expect(timers.size).toBe(0);
  });

  it("gates automatic route discovery on repeated failures and a per-selection cooldown", () => {
    const host = readFileSync(resolve(import.meta.dir, "../context/HostContext.tsx"), "utf8");
    const start = host.indexOf("disconnect = client.connectWebSocket(");
    const callback = host.slice(start, host.indexOf("void runRouteFailover()", start));
    expect(callback).toContain("attempt < 2");
    expect(callback).toContain('cur.routeMode === "pinned"');
    expect(callback).toContain("last.epoch === hostEpoch.current");
    expect(callback).toContain("now - last.at < 30_000");
    expect(host.match(/\brunRouteFailover\(\)/g)).toHaveLength(1);
  });
});
