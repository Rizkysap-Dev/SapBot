import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import * as bridge from "baileys";

it("loads the socket and media adapters and reopens saved pairing state offline", async () => {
  assert.equal(typeof (bridge.default ?? bridge.makeWASocket), "function");
  assert.equal(typeof bridge.fetchLatestBaileysVersion, "function");
  assert.equal(typeof bridge.downloadMediaMessage, "function");
  assert.equal(bridge.DisconnectReason.loggedOut, 401);
  const dir = await mkdtemp(path.join(os.tmpdir(), "bridge-state-"));
  try {
    const first = await bridge.useMultiFileAuthState(dir);
    await first.saveCreds();
    const second = await bridge.useMultiFileAuthState(dir);
    assert.equal(second.state.creds.registrationId, first.state.creds.registrationId);
    assert.deepEqual(second.state.creds.noiseKey.public, first.state.creds.noiseKey.public);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
