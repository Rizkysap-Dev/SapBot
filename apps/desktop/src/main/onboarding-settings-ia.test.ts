import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("Desktop First-Run Onboarding & Settings Information Architecture", () => {
  it("routes Admin PIN, Owner Account, and Language search queries to the exact owning tabs", () => {
    const nav = readRepoFile("apps/desktop/src/renderer/src/components/settings/settings-nav.ts");

    // Server -> Security & Access exists in SERVER_NAV_ITEMS
    assert.ok(nav.includes('id: "security"'), "SERVER_NAV_ITEMS must include Server -> Security & Access");
    assert.ok(nav.includes('label: "Security & Access"'));
    assert.ok(nav.includes('label: "Integrations & Connectors"'));
    assert.ok(nav.includes('label: "Pencarian, Media & Browser"'));

    // Hollow standalone tabs consolidated
    const serverNavBlock = nav.slice(
      nav.indexOf("export const SERVER_NAV_ITEMS"),
      nav.indexOf("export const SEARCH_INDEX"),
    );
    assert.ok(!serverNavBlock.includes('id: "personality"'), "Personality should be merged into General");
    assert.ok(!serverNavBlock.includes('id: "import"'), "Import CLI Sessions should be merged into Transfer");

    // SEARCH_INDEX routes Admin PIN -> server/security, NOT desktop
    const searchBlock = nav.slice(
      nav.indexOf("export const SEARCH_INDEX"),
      nav.indexOf("export function buildNavMetaId"),
    );
    assert.ok(
      searchBlock.includes(
        'mode: "server",\n    tab: "security",\n    title: "Owner Account, Remote Admin PIN',
      ),
      "Admin PIN and Owner Account search row must route to server -> security",
    );
    assert.ok(
      searchBlock.includes('mode: "personal",\n    tab: "appearance",\n    title: "Interface Language'),
      "Interface Language search row must route to personal -> appearance",
    );

    const desktopEntryStart = searchBlock.indexOf('tab: "desktop"');
    const desktopEntryEnd = searchBlock.indexOf("},", desktopEntryStart);
    const desktopEntry = searchBlock.slice(desktopEntryStart, desktopEntryEnd);
    assert.ok(
      !desktopEntry.includes("admin pin") && !desktopEntry.includes("touch id"),
      "Remote Desktop search entry must not capture Admin PIN or Touch ID keywords",
    );

    // Web search & Integrations keywords indexed
    assert.ok(searchBlock.includes("tavily brave exa perplexity searxng"));
    assert.ok(searchBlock.includes("google workspace gmail calendar drive linkedin composio"));
  });

  it("provides inline VPS Security setup, bootstrap pairing token, CLI install, and single skip checkbox in FirstRunFlow", () => {
    const firstRun = readRepoFile("apps/desktop/src/renderer/src/components/FirstRunFlow.tsx");
    assert.ok(firstRun.includes('step === "vps-security"'));
    assert.ok(firstRun.includes("onboard-vps-bootstrap-token"));
    assert.ok(firstRun.includes("ProviderAuthFlowCard"));
    assert.ok(firstRun.includes("Install CLI"));
    assert.ok(firstRun.includes("diagnoseRemoteConnectionError"));
    assert.ok(firstRun.includes("Set Admin PIN Now"));

    const skipOccurrences = firstRun.match(
      /Skip provider for now \(I will add API key or CLI later in Settings\)/g,
    );
    assert.equal(
      skipOccurrences?.length,
      1,
      "Skip provider checkbox should render exactly once (only on the provider step)",
    );
  });

  it("wires ServerSecurityAccessSection, persistent error banners, Automation Hub CTA, and PairPhoneModal deep-link", () => {
    const settingsPage = readRepoFile("apps/desktop/src/renderer/src/components/SettingsPage.tsx");
    assert.ok(settingsPage.includes('serverSection === "security"'));
    assert.ok(settingsPage.includes("<ServerSecurityAccessSection"));
    assert.ok(settingsPage.includes('if (inferredLevel !== "error")'));

    const routines = readRepoFile(
      "apps/desktop/src/renderer/src/components/settings/server/RoutinesAndAuditSection.tsx",
    );
    assert.ok(routines.includes("Open Automation Hub"));

    const pairModal = readRepoFile("apps/desktop/src/renderer/src/components/PairPhoneModal.tsx");
    assert.ok(pairModal.includes("onOpenSecuritySettings"));
    assert.ok(pairModal.includes("Server Settings → Security & Access"));

    const switcher = readRepoFile("apps/desktop/src/renderer/src/components/ServerSwitcherModal.tsx");
    assert.ok(switcher.includes("server-switcher-bootstrap-token"));
  });
});
