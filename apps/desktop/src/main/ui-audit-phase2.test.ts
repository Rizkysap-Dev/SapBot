import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const RENDERER_SRC = path.resolve(import.meta.dirname, "../renderer/src");

function readRenderer(relPath: string): string {
  return readFileSync(path.join(RENDERER_SRC, relPath), "utf8");
}

describe("UI Audit Phase 2 — Design System Tokens, Navigation, Portals & Forms", () => {
  it("aliases legacy --sapbot-* tokens to --k3-* and syncs custom themes in App.tsx", () => {
    const css = readRenderer("styles/app.css");
    assert.ok(css.includes("--sapbot-canvas: var(--k3-bg-sidebar);"));
    assert.ok(css.includes("--sapbot-frame: var(--k3-bg-pane);"));
    assert.ok(css.includes(".sapbot-root .sapbot-linear-cta {"));

    const k3 = readRenderer("components/K3Primitives.tsx");
    assert.ok(k3.includes("border-[var(--k3-status-safe)] bg-[var(--k3-status-safe)]"));

    const appTsx = readRenderer("App.tsx");
    assert.ok(appTsx.includes('"--k3-bg-sidebar": effectiveTheme.colors.sidebar'));
  });

  it("consolidates Desktop navigation to single Dock source and deduplicates Sidebar agents", () => {
    const appTsx = readRenderer("App.tsx");
    assert.ok(appTsx.includes('aria-current="page"'));
    assert.ok(appTsx.includes("Automation, MCP & Vault"));
    assert.ok(!appTsx.includes("More workspace pages"));

    const sidebar = readRenderer("components/WorkspaceSidebar.tsx");
    assert.ok(!sidebar.includes("More workspace pages"));
    assert.ok(!sidebar.includes('role="listbox"'));
    assert.ok(sidebar.includes("!waitingAgentIds.has(a.id) && !a.pinned && unreadAgentIds?.has(a.id)"));
    assert.ok(
      sidebar.includes(
        "if (a.hidden || a.pinned || waitingAgentIds.has(a.id) || unreadAgentIds?.has(a.id)) continue;",
      ),
    );
  });

  it("portals MotionDialog inside .sapbot-root without duplicate Escape or nested dialog roles", () => {
    const motion = readRenderer("components/MotionPrimitives.tsx");
    assert.ok(motion.includes('document.querySelector(".sapbot-root") ?? document.body'));
    assert.ok(motion.includes("createPortal(dialogTree, portalTarget)"));

    const vault = readRenderer("components/VaultSettingsSection.tsx");
    assert.ok(!vault.includes('data-testid="vault-item-modal"'.replace("vault", "role")));
    assert.ok(!vault.includes('if (ev.key === "Escape" && !saving)'));

    const bundle = readRenderer("components/settings/server/BundleImportWizardModal.tsx");
    assert.ok(!bundle.includes('if (ev.key === "Escape" && !applying)'));
  });

  it("standardizes ConnectService PasswordInput, .k3-cta-primary, K3Checkbox, .k3-input-error & form Enter submission", () => {
    const connectCard = readRenderer("components/ConnectServiceInteractionCard.tsx");
    assert.ok(connectCard.includes("<PasswordInput"));
    assert.ok(connectCard.includes("k3-cta-primary"));

    const sites = readRenderer("components/settings/server/SitesAndStorageSection.tsx");
    assert.ok(sites.includes("<form"));
    assert.ok(sites.includes("k3-input-error"));
    assert.ok(sites.includes("k3-cta-primary"));

    const profileTab = readRenderer("components/settings/personal/ProfileAndMobileTab.tsx");
    assert.ok(profileTab.includes("<K3Checkbox"));
    assert.ok(profileTab.includes("k3-input-error"));

    const checkboxUpgradedFiles = [
      "components/FirstRunFlow.tsx",
      "components/settings/personal/VoiceTab.tsx",
      "components/settings/server/HostAndAgentDefaultsSection.tsx",
      "components/inspector/AdvancedSubPage.tsx",
      "components/inspector/PermissionsSubPage.tsx",
      "components/inspector/MemoriesSubPage.tsx",
    ];
    for (const rel of checkboxUpgradedFiles) {
      assert.ok(readRenderer(rel).includes("<K3Checkbox"));
    }

    const windowPages = readRenderer("components/WindowPagesView.tsx");
    assert.ok(windowPages.includes("<form"));
    const routines = readRenderer("components/RoutineCalendarBoard.tsx");
    assert.ok(routines.includes("{createOpen ? (\n            <form"));
    const channelView = readRenderer("components/ChannelWorkspaceView.tsx");
    assert.ok(channelView.includes("void handleOpenChannelBrowser();\n                      }}"));
  });
});
