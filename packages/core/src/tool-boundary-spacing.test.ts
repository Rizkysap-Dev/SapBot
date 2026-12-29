import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveTextDeltaAfterToolBoundary } from "./runtime/turn-runner.js";

describe("TurnRunner — Tool-Call to Text-Delta Boundary Spacing", () => {
  it("inserts a paragraph separator when resuming text directly after punctuation and a tool call", () => {
    const prev = "Saya akan cek kanal #testing di SapBot.";
    const incoming = "Konfirmasi penghapusan sudah diterima.";
    const res = resolveTextDeltaAfterToolBoundary(prev, incoming, true);
    assert.equal(res, "\n\nKonfirmasi penghapusan sudah diterima.");
  });

  it("does not alter normal continuous streaming deltas without a tool-call boundary", () => {
    assert.equal(resolveTextDeltaAfterToolBoundary("Hello,", " Owner", false), " Owner");
    assert.equal(resolveTextDeltaAfterToolBoundary("SapBot.", "Konfirmasi", false), "Konfirmasi");
  });

  it("does not insert redundant spacing when whitespace or newlines already exist at the boundary", () => {
    assert.equal(resolveTextDeltaAfterToolBoundary("Selesai.\n", "Lanjut.", true), "Lanjut.");
    assert.equal(resolveTextDeltaAfterToolBoundary("Selesai.", "\nLanjut.", true), "\nLanjut.");
    assert.equal(resolveTextDeltaAfterToolBoundary("Selesai. ", "Lanjut.", true), "Lanjut.");
    assert.equal(resolveTextDeltaAfterToolBoundary("", "Awal.", true), "Awal.");
  });
});
