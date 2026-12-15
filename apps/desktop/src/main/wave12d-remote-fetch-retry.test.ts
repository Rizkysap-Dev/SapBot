import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  executeWithTransientGetRetry,
  isIdempotentHttpMethod,
  isTransientFetchError,
} from "./remote-manager.js";

describe("Remote Manager Idempotent GET Retry & Channel Auto-Reload", () => {
  it("classifies idempotent methods and transient TypeError fetch failures accurately", () => {
    assert.equal(isIdempotentHttpMethod("get"), true);
    assert.equal(isIdempotentHttpMethod("HEAD"), true);
    assert.equal(isIdempotentHttpMethod("OPTIONS"), true);
    assert.equal(isIdempotentHttpMethod("POST"), false);
    assert.equal(isIdempotentHttpMethod("PATCH"), false);
    assert.equal(isIdempotentHttpMethod("DELETE"), false);

    const fetchErr = new TypeError("fetch failed");
    (fetchErr as TypeError & { cause?: { code?: string } }).cause = { code: "ECONNRESET" };
    assert.equal(isTransientFetchError(fetchErr), true);
    assert.equal(isTransientFetchError(new Error("socket hang up")), true);
    assert.equal(isTransientFetchError(new Error("Admin PIN is required")), false);
  });

  it("retries transient fetch errors for GET requests without duplicating mutating POST requests", async () => {
    let getAttempts = 0;
    const result = await executeWithTransientGetRetry(
      "GET",
      async () => {
        getAttempts += 1;
        if (getAttempts < 3) {
          throw new TypeError("fetch failed");
        }
        return { ok: true, count: getAttempts };
      },
      { delaysMs: [1, 1] },
    );
    assert.deepEqual(result, { ok: true, count: 3 });

    let postAttempts = 0;
    await assert.rejects(
      () =>
        executeWithTransientGetRetry(
          "POST",
          async () => {
            postAttempts += 1;
            throw new TypeError("fetch failed");
          },
          { delaysMs: [1, 1] },
        ),
      /fetch failed/,
    );
    assert.equal(postAttempts, 1);
  });

  it("wires ChannelWorkspaceView loadFailed auto-reload and manual retry button", () => {
    const channelViewSrc = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/components/ChannelWorkspaceView.tsx"),
      "utf8",
    );
    assert.ok(channelViewSrc.includes("loadFailedRef.current"));
    assert.ok(channelViewSrc.includes("onConnectionState"));
    assert.ok(channelViewSrc.includes('t("Retry", "Muat ulang")'));
  });
});
