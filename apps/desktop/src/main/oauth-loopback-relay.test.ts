import assert from "node:assert/strict";
import net from "node:net";
import { afterEach, describe, it } from "node:test";
import { awaitLoopbackOAuthCallback, cancelLoopbackOAuthRelay } from "./oauth-loopback-relay.js";

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("Could not determine free port"));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

describe("Desktop OAuth Loopback Relay", () => {
  afterEach(() => {
    cancelLoopbackOAuthRelay();
  });

  it("captures remote OAuth loopback redirects and ignores favicon requests", async () => {
    const port = await getFreePort();
    const waitPromise = awaitLoopbackOAuthCallback(port, 5000);

    // Wait briefly for server socket bind
    await new Promise((r) => setTimeout(r, 50));

    const favRes = await fetch(`http://127.0.0.1:${port}/favicon.ico`);
    assert.equal(favRes.status, 204);

    const callbackRes = await fetch(`http://127.0.0.1:${port}/auth/callback?code=oauth_123&state=st_456`);
    assert.equal(callbackRes.status, 200);
    const html = await callbackRes.text();
    assert.ok(html.includes("Login Berhasil"));

    const relayed = await waitPromise;
    assert.equal(relayed.ok, true);
    assert.equal(relayed.callbackUrl, `http://127.0.0.1:${port}/auth/callback?code=oauth_123&state=st_456`);
  });

  it("returns cancelled when explicitly cancelled", async () => {
    const port = await getFreePort();
    const waitPromise = awaitLoopbackOAuthCallback(port, 5000);
    await new Promise((r) => setTimeout(r, 50));
    cancelLoopbackOAuthRelay(port);
    const relayed = await waitPromise;
    assert.equal(relayed.ok, false);
    assert.equal(relayed.reason, "cancelled");
  });
});
