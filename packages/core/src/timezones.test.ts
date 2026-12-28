import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTimezoneSelectOptions,
  detectSystemTimezone,
  formatTimezoneOffset,
  formatTimezoneOptionLabel,
  isValidIanaTimezone,
  listIanaTimezones,
  ServerSettingsSchema,
} from "@sapbot/contracts";

describe("Global IANA timezone helpers", () => {
  it("lists official global IANA timezones across all continents", () => {
    const zones = listIanaTimezones();
    assert.ok(zones.length >= 60, `Expected global IANA timezone list, got ${zones.length}`);
    assert.equal(zones[0], "UTC");
    for (const tz of [
      "America/New_York",
      "America/Sao_Paulo",
      "Europe/London",
      "Europe/Berlin",
      "Africa/Cairo",
      "Asia/Dubai",
      "Asia/Kolkata",
      "Asia/Jakarta",
      "Asia/Tokyo",
      "Australia/Sydney",
      "Pacific/Auckland",
    ]) {
      assert.ok(zones.includes(tz), `Missing global timezone ${tz}`);
    }
  });

  it("validates IANA identifiers and formats readable UTC offset labels", () => {
    assert.equal(isValidIanaTimezone("UTC"), true);
    assert.equal(isValidIanaTimezone("America/New_York"), true);
    assert.equal(isValidIanaTimezone("Europe/London"), true);
    assert.equal(isValidIanaTimezone("Asia/Tokyo"), true);
    assert.equal(isValidIanaTimezone("Not/A_Real_Zone"), false);
    assert.equal(isValidIanaTimezone(""), false);

    const fixed = new Date("2026-01-15T12:00:00Z");
    assert.equal(formatTimezoneOffset("UTC", fixed), "UTC");
    assert.equal(formatTimezoneOffset("Asia/Tokyo", fixed), "UTC+09:00");
    assert.equal(formatTimezoneOffset("America/New_York", fixed), "UTC-05:00");
    assert.equal(formatTimezoneOptionLabel("Asia/Tokyo", fixed), "Asia/Tokyo (UTC+09:00)");
    assert.equal(formatTimezoneOptionLabel("UTC", fixed), "UTC (UTC+00:00)");
  });

  it("defaults ServerSettingsSchema.timezone to a valid runtime-detected IANA timezone", () => {
    const detected = detectSystemTimezone();
    assert.equal(isValidIanaTimezone(detected), true);
    const parsed = ServerSettingsSchema.parse({});
    assert.equal(parsed.timezone, detected);
  });

  it("builds deduplicated select options with special host option, detected device zone, and preserved custom value", () => {
    const options = buildTimezoneSelectOptions({
      currentValue: "Europe/Berlin",
      specialOption: { value: "local", label: "Host default timezone (local)" },
      deviceTimezoneLabel: (tz, offset) => `Device · ${tz} (${offset})`,
      now: new Date("2026-01-15T12:00:00Z"),
    });

    assert.equal(options[0]?.value, "local");
    assert.equal(options[1]?.value, detectSystemTimezone());
    const values = options.map((o) => o.value);
    assert.equal(new Set(values).size, values.length, "Expected deduplicated timezone option values");
    assert.ok(values.includes("Europe/Berlin"));
    assert.ok(values.includes("America/Los_Angeles"));
    assert.ok(values.includes("UTC"));
  });
});
