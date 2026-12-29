import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { DEFAULT_SERVER_SETTINGS, PROVIDER_IDS } from "@sapbot/contracts";
import { WebSocket } from "ws";
import type { ProviderDriver } from "./providers/driver.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { pruneBoundedMap, terminateChildProcess } from "./runtime/resource-guards.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { ComputerUseController } from "./services/computer-use.js";
import { ConnectorsManager } from "./services/connectors-manager.js";
import { decryptPortableBackupPayload, encryptPortableBackupPayload } from "./services/instance-transfer.js";
import { reindexKnowledgeBase } from "./services/knowledge-rag-service.js";
import { RemoteDesktopService } from "./services/remote-desktop.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

async function withHost(
  test: (host: {
    db: SapBotDatabase;
    orchestrator: SapBotOrchestrator;
    bridge: HostBridgeServer;
    url: string;
    token: string;
    workspaceManager: WorkspaceManager;
  }) => Promise<void>,
) {
  const root = await mkdtemp(path.join(os.tmpdir(), "sapbot-guards-"));
  const db = new SapBotDatabase(path.join(root, "host.db"));
  const workspaceManager = new WorkspaceManager(path.join(root, "workspace"));
  const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
  const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0, version: "test-version" });
  try {
    const info = await bridge.start();
    await test({
      db,
      orchestrator,
      bridge,
      url: `http://127.0.0.1:${info.port}`,
      token: info.token,
      workspaceManager,
    });
  } finally {
    await bridge.stop();
    orchestrator.dispose();
    db.close();
    await rm(root, { recursive: true, force: true });
  }
}

describe("Server resource guards", () => {
  it("prunes stale entries before evicting the oldest remaining cache key", () => {
    const entries = new Map([
      ["first", 10],
      ["expired", 0],
      ["last", 20],
    ]);
    pruneBoundedMap(entries, 3, (value) => value === 0);
    assert.deepEqual([...entries.keys()], ["first", "last"]);
    entries.set("new", 30);
    pruneBoundedMap(entries, 3);
    assert.deepEqual([...entries.keys()], ["last", "new"]);
  });

  it("bounds each long-lived provider cache and skips overlapping verification ticks", () => {
    const source = (file: string) => readFileSync(path.join(import.meta.dirname, file), "utf8");
    assert.match(source("providers/cli-discovery.ts"), /pruneBoundedMap\(commandVersionCache, 256/);
    assert.match(source("providers/model-sync.ts"), /pruneBoundedMap\(syncCache, 128/);
    assert.match(source("runtime/orchestrator.ts"), /pruneBoundedMap\(this.pendingProfileLabels, 128/);
    assert.match(
      source("providers/provider-auth-flow.ts"),
      /if \(record.verificationInFlight\) return;\s*record.verificationInFlight = true;[\s\S]*?\.finally\(\(\) => \{\s*record.verificationInFlight = false/,
    );
    const docker = source("tools/shell-guardrails.ts");
    assert.match(docker, /missingDocker\.path === process.env.PATH/);
    assert.match(docker, /missingDocker = \{ path: process.env.PATH, expiresAt: Date.now\(\) \+ 60_000 \}/);
    assert.match(docker, /resolveDockerBinary\(options\)/);
  });

  it("reuses the disk scan and releases approval checks after a failure", () =>
    withHost(async ({ db, orchestrator }) => {
      let scans = 0;
      db.listAgents = () => {
        scans++;
        return [];
      };
      assert.equal(orchestrator.getSystemMetrics().workspaceDiskBytes, 0);
      orchestrator.getSystemMetrics();
      assert.equal(scans, 1);
      const cache = orchestrator as unknown as { workspaceUsage: { expiresAt: number } };
      cache.workspaceUsage.expiresAt = 0;
      orchestrator.getSystemMetrics();
      assert.equal(scans, 2);
      let attempts = 0;
      orchestrator.notificationService.checkPendingApprovalEscalations = async () => {
        attempts++;
        if (attempts === 1) throw new Error("transient");
        return { escalatedCount: 1 };
      };
      const first = orchestrator.checkApprovalEscalations();
      const overlap = orchestrator.checkApprovalEscalations();
      await assert.rejects(first, /transient/);
      assert.equal((await overlap).escalatedCount, 0);
      assert.equal((await orchestrator.checkApprovalEscalations()).escalatedCount, 1);
      assert.equal(attempts, 2);
    }));

  it("limits authenticated voice clients to four and sheds a backlogged socket", () =>
    withHost(async ({ bridge, url, token }) => {
      const connect = async () => {
        const ws = new WebSocket(`${url.replace("http:", "ws:")}/ws/voice-realtime`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        await once(ws, "open");
        return ws;
      };
      const sockets: WebSocket[] = [];
      try {
        for (let i = 0; i < 4; i++) sockets.push(await connect());
        await assert.rejects(connect(), /429/);
        const hub = bridge as unknown as { wsHub: { voiceWss: { clients: Set<WebSocket> } } };
        const [serverSocket] = hub.wsHub.voiceWss.clients;
        assert.ok(serverSocket);
        Object.defineProperty(serverSocket, "bufferedAmount", { value: 1_048_577 });
        const first = sockets[0];
        assert.ok(first);
        const closed = once(first, "close", { signal: AbortSignal.timeout(2000) });
        first.send(JSON.stringify({ type: "session.start", agentId: "demo" }));
        assert.equal((await closed)[0], 1013);
      } finally {
        for (const ws of sockets) ws.terminate();
      }
    }));

  it("serializes voice turns, cancels the old prompt and keeps only the newest replacement", () =>
    withHost(async ({ orchestrator, url, token }) => {
      const ws = new WebSocket(`${url.replace("http:", "ws:")}/ws/voice-realtime`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      await once(ws, "open");
      const prompts: string[] = [];
      const completed: string[] = [];
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      let firstSignal: AbortSignal | undefined;
      orchestrator.runQuickPrompt = async (_agent, text, _history, options) => {
        prompts.push(text);
        if (text === "first") {
          firstSignal = options?.signal;
          await blocked;
        }
        return text;
      };
      orchestrator.synthesizeSpeechAudio = async () => {
        throw new Error("text only");
      };
      ws.on("message", (data) => {
        const message = JSON.parse(String(data));
        if (message.type === "turn.completed") completed.push(message.reply);
      });
      const until = async (ready: () => boolean) => {
        for (let n = 0; n < 200 && !ready(); n++) await wait(5);
        assert.ok(ready());
      };
      try {
        const commit = (text: string) => ws.send(JSON.stringify({ type: "turn.commit", text }));
        ws.send(JSON.stringify({ type: "session.start", agentId: "demo" }));
        commit("first");
        await until(() => !!firstSignal);
        commit("middle");
        commit("latest");
        // The pong confirms that both replacement frames reached the server.
        const pong = once(ws, "pong", { signal: AbortSignal.timeout(2000) });
        ws.ping();
        await pong;
        assert.equal(firstSignal?.aborted, true);
        assert.deepEqual(prompts, ["first"]);
        release();
        await until(() => completed.length === 1);
        assert.deepEqual(prompts, ["first", "latest"]);
        assert.deepEqual(completed, ["latest"]);
      } finally {
        release();
        ws.terminate();
      }
    }));

  it("shares external probes, evicts on disconnect and checks local vault permissions on every read", async () => {
    let reads = 0;
    const db = {
      getConnectorConfig: () => {
        reads++;
        return null;
      },
      deleteConnectorConfig: () => {},
      saveConnectorConfig: () => {},
      listVaultItems: () => [{ id: "one", allowedAgentIds: ["a"], label: "A" }],
    } as unknown as SapBotDatabase;
    const manager = new ConnectorsManager(db);
    let probes = 0;
    manager.listOnePasswordLogins = async () => {
      probes++;
      return [];
    };
    manager.listBitwardenLogins = manager.listProtonPassLogins = async () => [];
    const [a, b] = await Promise.all([
      manager.listCombinedVaultLogins("a"),
      manager.listCombinedVaultLogins("b"),
    ]);
    assert.equal(probes, 1);
    assert.equal(a.length, 1);
    assert.equal(b.length, 0);
    await manager.listCombinedVaultLogins("a");
    assert.equal(probes, 1);
    // Stub the external command boundary. Never inspect credentials on the test machine.
    const probe = manager as unknown as { probeGitHub: () => Promise<unknown> };
    probe.probeGitHub = async () => {
      db.getConnectorConfig("github");
      return {};
    };
    await Promise.all(Array.from({ length: 12 }, () => manager.getGitHubStatus()));
    await manager.getGitHubStatus();
    assert.equal(reads, 1);
    await manager.disconnectGitHub();
    await manager.listCombinedVaultLogins();
    assert.equal(reads, 2);
    assert.equal(probes, 2);
  });

  it("shares forced availability refreshes, limits concurrency and scopes the cooldown to credentials", async () => {
    let active = 0,
      peak = 0,
      calls = 0;
    const driver = {
      checkAvailability: async () => {
        calls++;
        peak = Math.max(peak, ++active);
        await wait(2);
        active--;
        return { models: [] };
      },
    } as unknown as ProviderDriver;
    const registry = new ProviderRegistry(Object.fromEntries(PROVIDER_IDS.map((id) => [id, driver])));
    let key = "one";
    const refresh = () =>
      registry.listAvailability(
        (providerId) => ({ providerId, apiKey: key, baseUrl: null, defaultModel: null }),
        { forceRefresh: true },
      );
    await Promise.all(Array.from({ length: 12 }, refresh));
    await refresh();
    assert.equal(calls, PROVIDER_IDS.length);
    assert.ok(peak > 1 && peak <= 4);
    key = "two";
    await refresh();
    assert.equal(calls, 2 * PROVIDER_IDS.length);
  });

  it("reuses one async reindex per database and releases the mutex on completion", () =>
    withHost(async ({ db, workspaceManager }) => {
      await writeFile(
        path.join(workspaceManager.sharedRoot, "guard.md"),
        "A shared reference for the resource guard test.",
      );
      const index = () => reindexKnowledgeBase({ db, workspaceManager, force: true });
      const first = index();
      assert.equal(first, index());
      const result = await first;
      assert.ok(result.indexedFiles >= 1);
      const next = index();
      assert.notEqual(first, next);
      await next;
    }));

  it("serves health from memory across pause changes without touching SQLite", () =>
    withHost(async ({ bridge, db, url }) => {
      for (const paused of [false, true, false]) {
        bridge.setPaused(paused);
        const original = db.getSetting;
        let reads = 0;
        db.getSetting = () => {
          reads++;
          throw new Error("Unexpected database access");
        };
        try {
          const response = await fetch(`${url}/health`);
          assert.equal(response.status, 200);
          assert.deepEqual(await response.json(), {
            ok: true,
            service: "sapbot-host-bridge",
            version: "test-version",
            paused,
          });
          assert.equal(reads, 0);
        } finally {
          db.getSetting = original;
        }
      }
    }));

  it("sends SIGKILL only if the child has not exited after SIGTERM", async () => {
    const signals: unknown[] = [];
    const child = {
      exitCode: null as number | null,
      signalCode: null,
      kill: (signal?: NodeJS.Signals | number) => {
        signals.push(signal);
        return true;
      },
    };
    terminateChildProcess(child, 5);
    await wait(25);
    assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
    terminateChildProcess(child, 5);
    child.exitCode = 0;
    await wait(25);
    assert.deepEqual(signals, ["SIGTERM", "SIGKILL", "SIGTERM"]);
  });

  it("rejects simultaneous transfers with 409 and releases the lock after a failed drill", () =>
    withHost(async ({ db, bridge, url, token }) => {
      bridge.setAdminPin("123456");
      let started!: () => void, release!: () => void;
      const entered = new Promise<void>((resolve) => {
        started = resolve;
      });
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      db.drillLiveSnapshot = async () => {
        started();
        await pending;
        throw new Error("Synthetic drill failure");
      };
      const headers = { Authorization: `Bearer ${token}`, "X-SapBot-Admin-Pin": "123456" };
      const drill = fetch(`${url}/api/backup/drill`, { method: "POST", headers });
      try {
        await entered;
        const overlap = await fetch(`${url}/api/bundle/preview`, { method: "POST", headers, body: "{}" });
        assert.equal(overlap.status, 409);
        assert.equal((await fetch(`${url}/health`)).status, 200);
      } finally {
        release();
      }
      assert.ok((await drill).status >= 400);
      const result = await fetch(`${url}/api/bundle/export?format=json`, { headers });
      assert.equal(result.status, 200);
      assert.ok(((await result.json()) as { bundle: unknown }).bundle);
    }));

  it("keeps concurrent PIN attempts subject to lockout and rejects a changed hash during verification", () =>
    withHost(async ({ bridge }) => {
      bridge.setAdminPin("111111");
      const old = bridge.verifyLocalAdminPin("111111", "Test rotation");
      bridge.setAdminPin("222222");
      assert.equal((await old).ok, false);
      const checks = await Promise.all(
        ["123456", "123456", "123456", "222222"].map((pin) =>
          bridge.verifyLocalAdminPin(pin, "Test lockout"),
        ),
      );
      assert.ok(checks.every((c) => !c.ok));
      assert.match(checks[3]?.error ?? "", /too many/i);
    }));

  it("restores an encrypted backup through the worker and reopens the live database", () =>
    withHost(async ({ bridge, db, orchestrator, url, token }) => {
      bridge.setAdminPin("123456");
      const passphrase = "synthetic-passphrase";
      db.setSetting("guard_test", "before");
      const bytes = orchestrator.exportFullPortableBackupZip("local", { passphrase });
      db.setSetting("guard_test", "after");
      const restore = (password: string) =>
        fetch(`${url}/api/backup/full/restore`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "X-SapBot-Admin-Pin": "123456",
            "X-SapBot-Backup-Passphrase": password,
          },
          body: new Uint8Array(bytes),
        });
      assert.ok((await restore("wrong-passphrase")).status >= 400);
      assert.equal(db.getSetting("guard_test"), "after");
      const result = await restore(passphrase);
      assert.equal(result.status, 200, await result.text());
      assert.equal(db.getSetting("guard_test"), "before");
      assert.equal((await fetch(`${url}/health`)).status, 200);
    }));

  it("coalesces identical Linux captures and serializes different widths", async () => {
    let active = 0,
      peak = 0,
      calls = 0;
    const service = new RemoteDesktopService({
      platform: "linux",
      computerUse: new ComputerUseController(false),
      getServerSettings: () => DEFAULT_SERVER_SETTINGS,
      detectDisplays: async () => [],
      execRunner: async (_bin, args) => {
        calls++;
        peak = Math.max(peak, ++active);
        await wait(5);
        const dest = args.at(-1);
        assert.ok(dest);
        await writeFile(dest, Buffer.from([255, 216, 255, 217]));
        active--;
        return { stdout: "", stderr: "" };
      },
    });
    const capture = (maxWidth: number) => service.captureFrame({ maxWidth, requireEnabled: false });
    await Promise.all([capture(640), capture(640), capture(960)]);
    await capture(640);
    assert.equal(calls, 2);
    assert.equal(peak, 1);
    service.closeAllSessions();
    await capture(640);
    assert.equal(calls, 3);
  });

  it("rejects excessive backup KDF cost before deriving the key", () => {
    const envelope = JSON.parse(
      encryptPortableBackupPayload(Buffer.from("test"), "test-passphrase").toString("utf8"),
    );
    envelope.kdfParams.N = 131072;
    assert.throws(
      () => decryptPortableBackupPayload(Buffer.from(JSON.stringify(envelope)), "test-passphrase"),
      /unsafe KDF/,
    );
  });
});
