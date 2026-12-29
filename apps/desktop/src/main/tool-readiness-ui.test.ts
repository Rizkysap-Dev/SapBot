import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

describe("Tool readiness UI on Desktop", () => {
  it("shows per-tool readiness rows and a Ready to use now filter", () => {
    const src = readFileSync(
      path.resolve(import.meta.dirname, "../renderer/src/components/settings/server/ProviderAdvancedTab.tsx"),
      "utf8",
    );
    assert.ok(src.includes("Tool readiness"));
    assert.ok(src.includes("Ready to use now"));
    assert.ok(src.includes("readyNowOnly"));
    assert.ok(src.includes("Last used"));
  });
});
