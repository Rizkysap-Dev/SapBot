import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const RENDERER_SRC = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return readFileSync(path.join(RENDERER_SRC, relPath), "utf8");
}

describe("UI Audit Phase 4 — WCAG 2.2 AA, Overlay Inheritance & Skeleton States", () => {
  it("gives K3SegmentControl roving tabIndex and Arrow/Home/End keyboard navigation", () => {
    const src = readRenderer("components/ui/HorizonPrimitives.tsx");
    assert.ok(src.includes('role="tablist"'));
    assert.ok(src.includes('role="tab"'));
    assert.ok(src.includes("tabIndex={active ? 0 : -1}"));
    assert.ok(src.includes("handleTabKeyDown"));
    assert.ok(src.includes('"ArrowRight"') && src.includes('"ArrowLeft"'));
    assert.ok(src.includes('"Home"') && src.includes('"End"'));
  });

  it("wraps Voice HUD, Quick Spotlight & Status Pill in .sapbot-root dark theme and localizes Status Pill", () => {
    const hud = readRenderer("components/HudOverlayViews.tsx");
    assert.ok(hud.includes('className="sapbot-root sapbot-always-dark'));

    const spotlightAndPill = readRenderer("components/SpotlightAndPillViews.tsx");
    const matches = spotlightAndPill.match(/sapbot-root sapbot-always-dark/g) ?? [];
    assert.equal(matches.length, 2);
    assert.ok(spotlightAndPill.includes("getPersonalSettings"));
    assert.ok(spotlightAndPill.includes('"ESTOP Active"') && spotlightAndPill.includes('"SapBot Ready"'));
    assert.ok(spotlightAndPill.includes('role="tablist"'));
  });

  it("ensures RemoteDesktopViewer stage has visible focus ring and icon toolbar buttons have aria-label", () => {
    const rdv = readRenderer("components/RemoteDesktopViewer.tsx").replace(/\s+/g, " ");
    assert.ok(rdv.includes("focus-visible:outline-[#3b82f6]"));
    assert.ok(
      rdv.includes(
        'aria-label={paused ? t("Resume stream", "Lanjutkan stream") : t("Pause stream", "Jeda stream")}',
      ),
    );
    assert.ok(rdv.includes('aria-label={t("Reconnect stream", "Sambungkan ulang")}'));
    assert.ok(
      /aria-label=\{\s*fullscreen\s*\?\s*t\("Exit fullscreen",\s*"Keluar layar penuh"\)\s*:\s*t\("Fullscreen",\s*"Layar penuh"\)/.test(
        rdv,
      ),
    );
  });

  it("uses K3Skeleton loading states in ProfileAndMobileTab, MarketplaceCatalogView & RoutinesAndAuditSection", () => {
    const profile = readRenderer("components/settings/personal/ProfileAndMobileTab.tsx");
    assert.ok(profile.includes("K3Skeleton"));
    assert.ok(profile.includes('aria-busy="true"'));

    const market = readRenderer("components/MarketplaceCatalogView.tsx");
    assert.ok(market.includes("K3Skeleton"));
    assert.ok(market.includes("loadingGovernance && governanceItems.length === 0"));

    const audit = readRenderer("components/settings/server/RoutinesAndAuditSection.tsx");
    assert.ok(audit.includes("K3Skeleton"));
    assert.ok(audit.includes("auditLoading && auditLogs.length === 0"));
  });
});
