import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  DailyBriefConfigSchema,
  UpdateDailyBriefConfigInputSchema,
  WorkflowNodeSchema,
  WorkflowSchema,
} from "@sapbot/contracts";
import {
  computeNextDailyBriefSchedule,
  evaluateWorkflowCondition,
  executeWorkflowGraph,
  resolveLocalDatePartsDetailed,
  SapBotDatabase,
  validateWorkflowConditionExpression,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Workflow condition evaluator semantics & Daily Brief IANA timezone validation", () => {
  it("evaluates condition operator matrix with distinct v2 notempty/truthy semantics, case-insensitive operators, and strict argument validation", () => {
    const inputs = ["", "no", "false", "tidak", "error", "gagal", "OK"] as const;

    // v2 semantics: notempty is strictly non-empty; truthy excludes English & Indonesian falsy sentinels
    const v2NotEmpty = inputs.map((i) => evaluateWorkflowCondition("notempty", i, { semantics: "v2" }));
    assert.deepEqual(v2NotEmpty, [false, true, true, true, true, true, true]);

    const v2NotEmptyUpper = inputs.map((i) => evaluateWorkflowCondition("NOTEMPTY", i, { semantics: "v2" }));
    assert.deepEqual(v2NotEmptyUpper, [false, true, true, true, true, true, true]);

    const v2NotEmptyCamel = inputs.map((i) => evaluateWorkflowCondition("notEmpty", i, { semantics: "v2" }));
    assert.deepEqual(v2NotEmptyCamel, [false, true, true, true, true, true, true]);

    const v2Truthy = inputs.map((i) => evaluateWorkflowCondition("truthy", i, { semantics: "v2" }));
    assert.deepEqual(v2Truthy, [false, false, false, false, false, false, true]);

    // Empty contains: and malformed minlen:abc NEVER match vacuously
    for (const input of inputs) {
      assert.equal(evaluateWorkflowCondition("contains:", input, { semantics: "v2" }), false);
      assert.equal(evaluateWorkflowCondition("minlen:abc", input, { semantics: "v2" }), false);
      assert.equal(evaluateWorkflowCondition("minlen:-3", input, { semantics: "v2" }), false);
      assert.equal(evaluateWorkflowCondition("equals:", input, { semantics: "v2" }), false);
    }

    // equals:OK still matches only OK
    const eqOk = inputs.map((i) => evaluateWorkflowCondition("equals:OK", i, { semantics: "v2" }));
    assert.deepEqual(eqOk, [false, false, false, false, false, false, true]);

    // Legacy v1 compatibility preserved for existing saved workflows while still fixing NOTEMPTY, contains:, minlen:abc
    assert.equal(evaluateWorkflowCondition("notempty", "false", { semantics: "legacy" }), false);
    assert.equal(evaluateWorkflowCondition("NOTEMPTY", "OK", { semantics: "legacy" }), true);
    assert.equal(evaluateWorkflowCondition("contains:", "OK", { semantics: "legacy" }), false);
    assert.equal(evaluateWorkflowCondition("minlen:abc", "OK", { semantics: "legacy" }), false);

    // Validation & pre-save preview helper
    const badContains = validateWorkflowConditionExpression("contains:", "v2");
    assert.equal(badContains.valid, false);
    assert.ok(badContains.error?.includes("contains:"));

    const badMinlen = validateWorkflowConditionExpression("minlen:abc", "v2");
    assert.equal(badMinlen.valid, false);
    assert.ok(badMinlen.error?.includes("minlen:"));

    const badRegex = validateWorkflowConditionExpression("regex:(a+)+b", "v2");
    assert.equal(badRegex.valid, false);

    const goodNotEmpty = validateWorkflowConditionExpression("notempty", "v2");
    assert.equal(goodNotEmpty.valid, true);
    assert.equal(goodNotEmpty.preview.find((p) => p.input === "false")?.matched, true);
    assert.equal(goodNotEmpty.preview.find((p) => p.input === "")?.matched, false);

    const legacyNotEmpty = validateWorkflowConditionExpression("notempty", "legacy");
    assert.equal(legacyNotEmpty.valid, true);
    assert.ok(legacyNotEmpty.warning?.includes("Legacy v1"));
    assert.equal(legacyNotEmpty.preview.find((p) => p.input === "false")?.matched, false);
  });

  it("executeWorkflowGraph honors node.conditionSemantics ('v2' vs legacy default) cleanly", async () => {
    const runWithInput = async (conditionSemantics: "legacy" | "v2" | undefined, inputText: string) => {
      const nodes = [
        WorkflowNodeSchema.parse({ id: "n1", kind: "trigger", title: "Start", x: 0, y: 0 }),
        WorkflowNodeSchema.parse({
          id: "n2",
          kind: "condition",
          title: "Check",
          conditionExpr: "notempty",
          ...(conditionSemantics ? { conditionSemantics } : {}),
          x: 200,
          y: 0,
        }),
        WorkflowNodeSchema.parse({ id: "n3", kind: "output", title: "YesBranch", x: 400, y: 0 }),
      ];
      const edges = [
        { id: "e1", fromNodeId: "n1", toNodeId: "n2", branch: "always" as const },
        { id: "e2", fromNodeId: "n2", toNodeId: "n3", branch: "yes" as const },
      ];
      const out = await executeWorkflowGraph(
        WorkflowSchema.parse({
          id: "wf-cond",
          name: "Condition Test",
          description: "",
          steps: [],
          nodes,
          edges,
          enabled: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }),
        inputText,
        "ag-1",
        {
          runAgentPrompt: async ({ prompt }) => prompt,
          requestApproval: async () => true,
          deliverOutput: async () => {},
          onProgress: () => {},
        },
      );
      return out.results.find((s) => s.stepId === "n2")?.conditionMatched;
    };

    // Legacy workflow without conditionSemantics preserves old behavior ("false" -> false)
    assert.equal(await runWithInput(undefined, "false"), false);
    // Upgraded v2 workflow treats non-empty string "false" as true under notempty
    assert.equal(await runWithInput("v2", "false"), true);
    assert.equal(await runWithInput("v2", ""), false);
  });

  it("rejects invalid IANA timezones in schema/update, preserves legacy DB rows with warning, and computes global midnight/DST schedules accurately", () => {
    assert.equal(DailyBriefConfigSchema.safeParse({ timezone: "UTC" }).success, true);
    assert.equal(DailyBriefConfigSchema.safeParse({ timezone: "local" }).success, true);
    assert.equal(DailyBriefConfigSchema.safeParse({ timezone: "America/New_York" }).success, true);
    assert.equal(DailyBriefConfigSchema.safeParse({ timezone: "Europe/London" }).success, true);
    assert.equal(DailyBriefConfigSchema.safeParse({ timezone: "Asia/Tokyo" }).success, true);

    // Invalid timezone identifiers rejected on both full config and partial patch/import
    assert.equal(DailyBriefConfigSchema.safeParse({ timezone: "Invalid/Timezone" }).success, false);
    assert.equal(
      UpdateDailyBriefConfigInputSchema.safeParse({ timezone: "Invalid/Timezone" }).success,
      false,
    );
    assert.equal(DailyBriefConfigSchema.safeParse({ timezone: "Mars/Olympus" }).success, false);
    assert.equal(UpdateDailyBriefConfigInputSchema.safeParse({ timezone: "Mars/Olympus" }).success, false);
    assert.equal(DailyBriefConfigSchema.safeParse({ timezone: "" }).success, false);

    // Legacy invalid timezone stored directly in SQLite preserves other fields & reports explicit warning
    const dir = makeTempDir("sapbot-daily-brief-tz-");
    const db = new SapBotDatabase(path.join(dir, "brief.db"));
    try {
      db.setSetting(
        "daily_brief_config_json",
        JSON.stringify({ enabled: true, hour: 9, minute: 30, timezone: "Invalid/Timezone" }),
      );
      const loaded = db.dailyBriefs.getConfig();
      assert.equal(loaded.enabled, true);
      assert.equal(loaded.hour, 9);
      assert.equal(loaded.minute, 30);
      assert.equal(loaded.timezone, "local");

      const diag = db.dailyBriefs.getTimezoneDiagnostics();
      assert.equal(diag.valid, false);
      assert.equal(diag.configuredTimezone, "Invalid/Timezone");
      assert.ok(diag.warning?.includes("Invalid/Timezone"));
    } finally {
      db.close();
    }

    // Cross-continent midnight boundary check (2026-12-29T15:00:00Z === 2026-12-30 00:00 Asia/Tokyo)
    const utcMidnightTokyo = new Date("2026-12-29T15:00:00.000Z");
    const tokyoParts = resolveLocalDatePartsDetailed(utcMidnightTokyo, "Asia/Tokyo");
    assert.equal(tokyoParts.validTimezone, true);
    assert.equal(tokyoParts.dateKey, "2026-12-30");
    assert.equal(tokyoParts.hour, 0);
    assert.equal(tokyoParts.minute, 0);

    const utcParts = resolveLocalDatePartsDetailed(utcMidnightTokyo, "UTC");
    assert.equal(utcParts.dateKey, "2026-12-29");
    assert.equal(utcParts.hour, 15);

    const invalidParts = resolveLocalDatePartsDetailed(utcMidnightTokyo, "Mars/Olympus");
    assert.equal(invalidParts.validTimezone, false);
    assert.equal(invalidParts.fallbackUsed, true);
    assert.ok(invalidParts.warning?.includes("Mars/Olympus"));

    // Next scheduled run across Asia/Tokyo midnight boundary (08:00 JST === 23:00 UTC previous day)
    const nextTokyo = computeNextDailyBriefSchedule(
      { enabled: true, hour: 8, minute: 0, eveningEnabled: false, timezone: "Asia/Tokyo" },
      utcMidnightTokyo,
    );
    assert.equal(nextTokyo.slot, "morning");
    assert.equal(nextTokyo.localDateKey, "2026-12-30");
    assert.equal(nextTokyo.localTime, "08:00");
    assert.equal(nextTokyo.nextRunAtIso, "2026-12-29T23:00:00.000Z");

    // DST spring-forward in Europe/London (2026-03-29 01:00 GMT jumps to 02:00 BST)
    const beforeUkSpringDst = new Date("2026-03-29T00:50:00.000Z"); // 00:50 GMT
    const nextUkSpring = computeNextDailyBriefSchedule(
      { enabled: true, hour: 1, minute: 30, eveningEnabled: false, timezone: "Europe/London" },
      beforeUkSpringDst,
    );
    assert.equal(nextUkSpring.slot, "morning");
    assert.equal(nextUkSpring.localDateKey, "2026-03-29");
    assert.equal(nextUkSpring.localTime, "02:00");
    assert.equal(nextUkSpring.nextRunAtIso, "2026-03-29T01:00:00.000Z");

    // DST spring-forward in America/New_York (2026-03-08 02:00 EST jumps to 03:00 EDT)
    const beforeSpringDst = new Date("2026-03-08T06:50:00.000Z"); // 01:50 EST
    const nextSpring = computeNextDailyBriefSchedule(
      { enabled: true, hour: 2, minute: 30, eveningEnabled: false, timezone: "America/New_York" },
      beforeSpringDst,
    );
    assert.equal(nextSpring.slot, "morning");
    assert.equal(nextSpring.localDateKey, "2026-03-08");
    assert.equal(nextSpring.localTime, "03:00");
    assert.equal(nextSpring.nextRunAtIso, "2026-03-08T07:00:00.000Z");

    // DST fall-back in America/New_York (2026-11-01 02:00 EDT repeats 01:00 EST)
    const beforeFallDst = new Date("2026-11-01T05:00:00.000Z"); // 01:00 EDT
    const nextFall = computeNextDailyBriefSchedule(
      { enabled: true, hour: 1, minute: 30, eveningEnabled: false, timezone: "America/New_York" },
      beforeFallDst,
    );
    assert.equal(nextFall.slot, "morning");
    assert.equal(nextFall.localDateKey, "2026-11-01");
    assert.equal(nextFall.localTime, "01:30");
    assert.equal(nextFall.nextRunAtIso, "2026-11-01T05:30:00.000Z");
  });
});
