import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { WsServerEvent } from "@sapbot/contracts";
import type { SapBotOrchestrator } from "@sapbot/core";
import type { RemoteConnectionState } from "../shared/desktop-api.js";
import {
  createRemoteBridgeDesktopApi,
  type RemoteBridgeTransport,
} from "../shared/remote-bridge-desktop-api.js";
import { emptyPill, subscribeStatusPill } from "../shared/status-pill.js";
import { setupElectronMock } from "./test-electron-mock.js";

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const component = (name: string) =>
  readFileSync(join(import.meta.dirname, "../renderer/src/components", `${name}.tsx`), "utf8");

describe("Desktop refresh triggers", () => {
  it("keeps flash identity changes out of all six panel loaders and polls by running status", () => {
    const pages = component("WindowPagesView");
    assert.match(pages, /const flash = useCallback\([\s\S]*?\},\s*\[\],?\s*\);/);
    for (const name of [
      "CommandCenterView",
      "DailyBriefPanel",
      "MultiHostCockpitPanel",
      "SwarmMissionControlPanel",
      "MeetingsPageView",
      "ProjectKanbanBoard",
    ]) {
      const panel = component(name);
      assert.match(panel, /const onFlashRef = useRef\(onFlash\)/, name);
      assert.ok(panel.includes("onFlashRef.current = onFlash;"), name);
      assert.ok(panel.includes("onFlashRef.current("), name);
      assert.doesNotMatch(panel, /\[[^[\]]*\bonFlash\b[^[\]]*\]/, name);
    }
    const swarm = component("SwarmMissionControlPanel");
    assert.ok(swarm.includes('const isRunning = selectedDetail?.status === "running"'));
    assert.ok(swarm.includes("[subView, selectedSwarmId, isRunning, loadDetail, loadSwarms]"));
  });

  it("keeps streaming channel deltas out of the failed history recovery path", () => {
    const workspace = component("ChannelWorkspaceView");
    const start = workspace.indexOf(
      "const matchesChannel =",
      workspace.indexOf("if (loadFailedRef.current)"),
    );
    assert.ok(start > 0);
    const recovery = workspace.slice(start, workspace.indexOf("if (matchesChannel)", start));
    assert.match(recovery, /channel\.agent\.status/);
    assert.match(recovery, /channel\.message/);
    assert.doesNotMatch(recovery, /channel\.agent\.delta/);
    assert.ok(workspace.includes('event.type === "channel.agent.delta" && event.channelId === channel.id'));
  });

  it("applies stream events while a single pill snapshot is loading and deduplicates connection updates", async () => {
    let stream!: (event: WsServerEvent) => void;
    let connection!: (state: Pick<RemoteConnectionState, "activeServerId" | "status">) => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reads = 0;
    let personalReads = 0;
    let state = emptyPill();
    const connected = { activeServerId: "server", status: "connected" } as const;
    const api = {
      listAgents: async () => {
        reads++;
        await waiting;
        return [{ id: "old" }];
      },
      getEstopStatus: async () => ({ engaged: false }),
      listInteractions: async () => [{ id: "old", status: "pending" }],
      getPersonalSettings: async () => {
        personalReads++;
        return { language: "en" };
      },
      onStreamEvent: (cb: typeof stream) => {
        stream = cb;
        return () => {};
      },
      remote: {
        onConnectionState: (cb: typeof connection) => {
          connection = cb;
          return () => {};
        },
        getConnectionState: async () => connected,
      },
    };
    const pill = subscribeStatusPill(
      api as unknown as Parameters<typeof subscribeStatusPill>[0],
      () => true,
      (s) => {
        state = s;
      },
    );
    try {
      await flush();
      for (let i = 0; i < 100; i++) {
        connection(connected);
        stream({ type: "agent.upserted", agent: { id: "new", name: `Agent ${i}` } } as WsServerEvent);
        stream({ type: "interaction.requested", interaction: { id: "new" } } as WsServerEvent);
      }
      stream({ type: "agent.deleted", agentId: "old" });
      stream({ type: "interaction.resolved", interactionId: "old", status: "resolved" } as WsServerEvent);
      stream({ type: "estop.updated", status: { engaged: true } } as WsServerEvent);
      await pill.sync();
      assert.equal(reads, 1);
      assert.equal(state.pending.size, 1);
      release();
      await flush();
      await pill.sync();
      assert.deepEqual(
        state.agents.map((agent) => agent.name),
        ["Agent 99"],
      );
      assert.deepEqual([...state.pending], ["new"]);
      assert.equal(state.estop?.engaged, true);
      assert.equal(state.language, "en");
      assert.equal(reads, 1);
      assert.equal(personalReads, 1);
      connection({ activeServerId: "other", status: "connecting" });
      assert.equal(reads, 1);
      assert.equal(state.agents.length, 0);
      connection({ activeServerId: "other", status: "connected" });
      await flush();
      assert.equal(reads, 2);
      assert.match(component("SpotlightAndPillViews"), /setInterval\(sync, 45_000\)/);
    } finally {
      pill.dispose();
    }
  });

  it("coalesces identical settings writes, retries a failed sync and scopes the cache to the active server", async () => {
    const writes: unknown[] = [];
    let server!: (state: { activeServerId: string }) => void;
    let fail = true;
    let language = "en";
    let localVoice = "first";
    const api = createRemoteBridgeDesktopApi({
      onStreamEvent: () => () => {},
      request: async () => ({ settings: { language, voiceCoordinatorAgentId: localVoice } }),
      onConnectionState: (cb: typeof server) => {
        server = cb;
        return () => {};
      },
      syncLocalPersonalSettings: async (patch: unknown) => {
        writes.push(patch);
        if (fail) throw new Error("Temporary failure");
      },
    } as unknown as RemoteBridgeTransport);
    server({ activeServerId: "first" });
    await api.getPersonalSettings();
    fail = false;
    await Promise.all(Array.from({ length: 25 }, () => api.getPersonalSettings()));
    localVoice = "second";
    await api.getPersonalSettings();
    assert.deepEqual(writes, [{ language: "en" }, { language: "en" }]);
    language = "id";
    await api.getPersonalSettings();
    await api.updatePersonalSettings({ language: "id" });
    server({ activeServerId: "first" });
    await api.getPersonalSettings();
    assert.equal(writes.length, 3);
    server({ activeServerId: "second" });
    await api.getPersonalSettings();
    assert.deepEqual(writes.slice(2), [{ language: "id" }, { language: "id" }]);
  });
});

describe("Desktop remote manager recovery", () => {
  it("broadcasts a connected snapshot once and bounds both retry paths, including terminal Mac Node closes", async () => {
    const bunTest = (await import("bun:test" as string)) as {
      mock: { module: Parameters<typeof setupElectronMock>[0] };
    };
    setupElectronMock(bunTest.mock.module);
    const { DesktopRemoteManager } = await import("./remote-manager.js");
    const root = mkdtempSync(join(tmpdir(), "sapbot-retry-"));
    const saved = {
      WebSocket: globalThis.WebSocket,
      fetch: globalThis.fetch,
      setTimeout: globalThis.setTimeout,
    };
    const sockets: Socket[] = [];
    class Socket {
      static OPEN = 1;
      static CONNECTING = 0;
      readyState = 1;
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      onclose?: (event: { code: number; reason: string }) => void;
      constructor(public url: string) {
        sockets.push(this);
        queueMicrotask(() => this.onopen?.());
      }
      send() {}
      close(code = 1000) {
        this.readyState = 3;
        this.onclose?.({ code, reason: "" });
      }
    }
    const closeAndCapture = (socket: Socket, code: number) => {
      const timers: { delay: number; run: () => void }[] = [];
      globalThis.setTimeout = ((run: () => void, delay: number) => {
        timers.push({ run, delay });
        return { unref: () => {} };
      }) as unknown as typeof setTimeout;
      try {
        socket.close(code);
      } finally {
        globalThis.setTimeout = saved.setTimeout;
      }
      return timers;
    };
    writeFileSync(
      join(root, "remote-servers.json"),
      JSON.stringify({
        activeServerId: "vps",
        profiles: [
          {
            id: "vps",
            name: "Test",
            mode: "vps",
            url: "https://host.example.com",
            tokenPlain: "test",
            environmentId: "env",
            fallbackUrls: [],
            routeMode: "auto",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
    );
    const manager = new DesktopRemoteManager(root, {
      workspaceManager: { baseRoot: root, sharedRoot: root },
      getServerSettings: () => ({ computerName: "Test" }),
    } as unknown as SapBotOrchestrator);
    const emitted: string[] = [];
    manager.onConnectionState((state) => emitted.push(state.status));
    globalThis.WebSocket = Socket as unknown as typeof WebSocket;
    globalThis.fetch = (async () =>
      Response.json({
        environmentId: "env",
        mode: "vps",
        ticket: "test",
        agents: [],
        interactions: [],
        engaged: false,
      })) as typeof fetch;
    try {
      await manager.activateServer("vps");
      await flush();
      assert.deepEqual(emitted, ["connecting", "connected"]);
      const primary = sockets[0];
      assert.ok(primary);
      manager.updateMacNodeConfig({ enabled: true, mode: "scoped" });
      await flush();
      for (const base of [2000, 4000, 8000, 16000, 30000, 30000]) {
        const socket = sockets.at(-1);
        assert.ok(socket);
        assert.match(socket.url, /\/ws\/mac-node/);
        const timers = closeAndCapture(socket, 1006);
        assert.equal(timers.length, 1);
        const retry = timers[0];
        assert.ok(retry && retry.delay >= base * 0.8 && retry.delay <= Math.min(30000, base * 1.2));
        retry.run();
        await flush();
      }
      const recovered = sockets.at(-1);
      assert.ok(recovered);
      recovered.onmessage?.({ data: '{"type":"auth.ok"}' });
      const retry = closeAndCapture(recovered, 1006)[0];
      assert.ok(retry && retry.delay >= 1600 && retry.delay <= 2400);
      retry.run();
      await flush();
      for (const code of [4001, 4003]) {
        const socket = sockets.at(-1);
        assert.ok(socket && socket.readyState === 1);
        assert.deepEqual(closeAndCapture(socket, code), []);
        manager.updateMacNodeConfig({ enabled: true, mode: "scoped" });
        await flush();
      }
      const mainRetry = closeAndCapture(primary, 1006);
      assert.equal(mainRetry.length, 1);
      assert.ok(mainRetry[0] && mainRetry[0].delay >= 800 && mainRetry[0].delay <= 1200);
    } finally {
      manager.dispose();
      Object.assign(globalThis, saved);
      rmSync(root, { recursive: true, force: true });
    }
  });
});
