import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BRAND_ICON_REGISTRY,
  PROVIDER_IDS,
  REMOTE_OAUTH_MCP_PRESETS,
  resolveBrandIconSpec,
} from "@sapbot/contracts";
import { WEB_DASHBOARD_JS } from "./index.js";

describe("Stage 5: Authentic Brand Logo SVG Registry (Desktop, Web Console, Mobile)", () => {
  it("resolves every built-in AI provider ID to a dedicated self-hosted SVG brand spec", () => {
    for (const providerId of PROVIDER_IDS) {
      const spec = resolveBrandIconSpec(providerId);
      assert.ok(spec, `Expected BrandIconSpec for built-in provider "${providerId}"`);
      assert.ok(spec.shapes.length > 0, `Expected SVG shapes for "${providerId}"`);
      assert.equal(spec.viewBox, "0 0 24 24");
    }
    assert.ok(BRAND_ICON_REGISTRY.length >= 60);
  });

  it("prevents keyword collisions across compound and short brand names", () => {
    assert.equal(resolveBrandIconSpec("turso")?.id, "turso");
    assert.equal(resolveBrandIconSpec("Turso SQLite")?.id, "turso");
    assert.equal(resolveBrandIconSpec("sqlite")?.id, "sqlite");

    assert.equal(resolveBrandIconSpec("copilot")?.id, "copilot");
    assert.equal(resolveBrandIconSpec("GitHub Copilot")?.id, "copilot");
    assert.equal(resolveBrandIconSpec("GitHub")?.id, "github");

    assert.equal(resolveBrandIconSpec("antigravity")?.id, "antigravity");
    assert.equal(resolveBrandIconSpec("Google Antigravity")?.id, "antigravity");
    assert.equal(resolveBrandIconSpec("gemini")?.id, "gemini");

    assert.equal(resolveBrandIconSpec("anthropic")?.id, "anthropic");
    assert.equal(resolveBrandIconSpec("claude")?.id, "claude");

    assert.equal(resolveBrandIconSpec("Gmail")?.id, "gmail");
    assert.equal(resolveBrandIconSpec("Google Drive")?.id, "google-drive");
    assert.equal(resolveBrandIconSpec("Google Calendar")?.id, "google-calendar");
    assert.equal(resolveBrandIconSpec("Google Workspace")?.id, "google");

    assert.equal(resolveBrandIconSpec("cline")?.id, "cline");
    assert.equal(resolveBrandIconSpec("pi")?.id, "pi");
    // Word-boundary guard: "RapidAPI" must NOT falsely resolve to "pi"
    assert.equal(resolveBrandIconSpec("RapidAPI"), undefined);
  });

  it("preserves authentic multi-color official brand fills for multi-color logos", () => {
    for (const id of [
      "google",
      "gmail",
      "google-drive",
      "google-calendar",
      "slack",
      "figma",
      "mistral",
      "gemini",
      "antigravity",
    ]) {
      const spec = resolveBrandIconSpec(id);
      assert.ok(spec, `Missing multi-color spec for ${id}`);
      assert.equal(spec.multicolor, true, `Expected multicolor=true for ${id}`);
      const fills = new Set(spec.shapes.map((s) => s.fill).filter(Boolean));
      assert.ok(fills.size >= 2, `Expected >=2 distinct fills for ${id}, got ${fills.size}`);
    }
  });

  it("covers all official Remote OAuth MCP presets with authentic brand marks", () => {
    for (const preset of REMOTE_OAUTH_MCP_PRESETS) {
      const spec = resolveBrandIconSpec(preset.name);
      assert.ok(spec, `Missing brand icon spec for MCP preset "${preset.name}"`);
    }
  });

  it("embeds CSP-safe filled SVG brand specs in Hosted Web Console without CDNs or innerHTML", () => {
    assert.ok(WEB_DASHBOARD_JS.includes("BRAND_ICON_SPECS"));
    assert.ok(WEB_DASHBOARD_JS.includes("function brandSvgIcon("));
    assert.ok(WEB_DASHBOARD_JS.includes("resolveWebBrandSpec"));
    assert.equal(WEB_DASHBOARD_JS.includes("cdn.simpleicons.org"), false);
    assert.equal(WEB_DASHBOARD_JS.includes(".innerHTML"), false);
  });
});
