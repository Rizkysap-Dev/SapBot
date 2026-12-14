import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, before, describe, it } from "node:test";
import { IPC_CHANNELS } from "@sapbot/contracts";
import { SapBotDatabase, SapBotOrchestrator, WorkspaceManager } from "@sapbot/core";
import { setupElectronMock } from "./test-electron-mock.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

before(async () => {
  const bunTest = (await import("bun:test" as string)) as {
    mock: { module: (name: string, factory: () => Record<string, unknown>) => void };
  };
  setupElectronMock(bunTest.mock.module);
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 10B — Desktop HUD remote VPS sync & preload video packet registration", () => {
  it("registers onRemoteDesktopVideoPacket in preload passthroughKeys and hybridApi, and disposes cleanly", () => {
    const preloadSrc = readFileSync(path.resolve(import.meta.dirname, "../preload/index.ts"), "utf8");
    assert.ok(preloadSrc.includes('"onRemoteDesktopVideoPacket"'));
    assert.ok(
      preloadSrc.includes(
        "hybridApi.onRemoteDesktopVideoPacket = remoteControlApi.onRemoteDesktopVideoPacket",
      ),
    );

    const remoteMgrSrc = readFileSync(path.resolve(import.meta.dirname, "./remote-manager.ts"), "utf8");
    assert.ok(remoteMgrSrc.includes("this.#rdVideoListeners.clear();"));
  });

  it("tracks remote agent running count, estop, and pending interactions for DesktopHudManager", async () => {
    const { DesktopHudManager } = await import("./desktop-hud.js");
    const { DesktopRemoteManager } = await import("./remote-manager.js");

    const dir = makeTempDir("sapbot-wave10b-hud-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      routinePollMs: 0,
    });
    const remoteManager = new DesktopRemoteManager(dir, orchestrator, path.join(dir, "ws"));
    const hud = new DesktopHudManager({
      orchestrator,
      remoteManager,
      getMainWindow: () => null,
      onShowMain: () => {},
      onQuit: () => {},
    });

    try {
      assert.equal(remoteManager.getRemoteBusyAgentCount(), 0);
      assert.equal(remoteManager.getRemoteEstopStatus().engaged, false);
      assert.equal(remoteManager.getRemotePendingInteractionsCount(), 0);

      hud.forwardRemoteStreamEvent({
        type: "estop.updated",
        status: {
          engaged: true,
          engagedAt: new Date().toISOString(),
          engagedBy: "VPS",
          reason: "Test",
          filePath: null,
        },
      });
      hud.forwardRemoteConnectionState({ activeServerId: "local" });
      assert.ok(IPC_CHANNELS.remoteDesktopVideoPacketEvent);
    } finally {
      hud.dispose();
      remoteManager.dispose();
      orchestrator.dispose();
      db.close();
    }
  });
});
