import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { WEB_DASHBOARD_HTML, WEB_DASHBOARD_JS } from "@sapbot/core";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("Stage 2 — Hosted Web Console v2, Server Auth Copy & Mobile UX", () => {
  it("provides Security & Setup panel, Admin PIN setup/modal, remember-session, and bootstrap pairing hints in Web Console v2", () => {
    assert.doesNotMatch(
      WEB_DASHBOARD_HTML,
      /<script[^>]*>[^<\s]/i,
      "Web Console HTML must preserve strict CSP",
    );
    assert.ok(WEB_DASHBOARD_HTML.includes('data-nav="security"'));
    assert.ok(WEB_DASHBOARD_HTML.includes('id="panel-security"'));
    assert.ok(WEB_DASHBOARD_HTML.includes('id="pin-setup-banner"'));
    assert.ok(WEB_DASHBOARD_HTML.includes('id="pin-modal-backdrop"'));
    assert.ok(WEB_DASHBOARD_HTML.includes("sapbot-server --print-pairing"));
    assert.ok(WEB_DASHBOARD_HTML.includes('id="login-remember"'));

    assert.ok(WEB_DASHBOARD_JS.includes("renderSecurityPanel"));
    assert.ok(WEB_DASHBOARD_JS.includes("openPinPromptModal"));
    assert.ok(WEB_DASHBOARD_JS.includes("/api/admin/pin"));
    assert.ok(WEB_DASHBOARD_JS.includes("/api/bridge/pause"));
    assert.ok(WEB_DASHBOARD_JS.includes("/api/providers/credentials"));
    assert.ok(WEB_DASHBOARD_JS.includes('req.kind === "connect_service"'));
    assert.ok(
      !WEB_DASHBOARD_JS.includes("Approve this device from Desktop or CLI"),
      "Pending approval hint must not reference non-existent CLI device approval",
    );
  });

  it("includes actionable VPS hints and mode-aware copy in server routes and startup output", () => {
    const authRoutes = readRepoFile("packages/core/src/server/routes/auth-routes.ts");
    assert.ok(authRoutes.includes("sapbot-server --print-pairing"));
    assert.ok(authRoutes.includes("Enter your verified owner password"));

    const agentsRoutes = readRepoFile("packages/core/src/server/routes/agents-threads-routes.ts");
    assert.ok(agentsRoutes.includes("Remote Desktop approval must be resolved on the VPS host."));

    const serverIndex = readRepoFile("apps/server/src/index.ts");
    assert.ok(serverIndex.includes("webConsoleUrl"));
    assert.ok(serverIndex.includes("--print-pairing"));
  });

  it("fixes Mobile 5-tab bar math, ProvidersVault Admin PIN prompt, onboarding dock/setup fallback, and Resume Bridge UI", () => {
    const mobileAgents = readRepoFile("apps/mobile/app/agents.tsx");
    assert.ok(mobileAgents.includes("/ TAB_ORDER.length"));
    assert.ok(mobileAgents.includes('params.tab === "workspace"'));

    const mobileIndex = readRepoFile("apps/mobile/app/index.tsx");
    assert.ok(mobileIndex.includes("hideDock={!host || isAddHostFlow}"));
    assert.ok(mobileIndex.includes('if (diag.suggestedAuthMode === "setup")'));

    const mobileDiag = readRepoFile("apps/mobile/src/pairingDiagnostics.ts");
    assert.ok(mobileDiag.includes("sapbot-server --print-pairing"));
    assert.ok(mobileDiag.includes("Server Settings → Security & Access"));

    const providersVault = readRepoFile("apps/mobile/src/components/settings/ProvidersVaultSection.tsx");
    assert.ok(providersVault.includes("BiometricRemotePinButton"));
    assert.ok(providersVault.includes("isAdminPinRequiredError"));
    assert.ok(providersVault.includes("handleDeleteVaultItem"));

    const mcpConn = readRepoFile("apps/mobile/src/components/settings/McpConnectorsSection.tsx");
    assert.ok(mcpConn.includes('from "../agents/shared"'));

    const mobileSettings = readRepoFile("apps/mobile/app/settings.tsx");
    assert.ok(mobileSettings.includes("Remote Admin PIN Not Configured"));
    assert.ok(mobileSettings.includes("onSetSessionAdminPin={setSessionAdminPin}"));

    const mobileShell = readRepoFile("apps/mobile/src/components/MobileShell.tsx");
    assert.ok(mobileShell.includes("setBridgePaused(false"));
    assert.ok(mobileShell.includes("Resume Bridge"));
  });
});
