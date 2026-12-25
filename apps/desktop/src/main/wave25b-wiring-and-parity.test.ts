import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("Wave 25B — Desktop & Mobile Full Wiring, UX Polish & Ops Parity", () => {
  it("25B-1: enforces cross-iframe event.source check and wires onGenerativeUiAction across Desktop Chat & Channels", () => {
    const genUi = readRepoFile("apps/desktop/src/renderer/src/components/GenerativeUiBlock.tsx");
    assert.ok(genUi.includes("iframeRef"));
    assert.ok(genUi.includes("event.source !== iframeRef.current.contentWindow"));

    const appTsx = readRepoFile("apps/desktop/src/renderer/src/App.tsx");
    assert.ok(appTsx.includes("onMessageGenerativeUiAction"));

    const chatView = readRepoFile("apps/desktop/src/renderer/src/components/chat/ChatWorkspaceView.tsx");
    assert.ok(chatView.includes("onGenerativeUiAction={onMessageGenerativeUiAction}"));

    const msgCard = readRepoFile("apps/desktop/src/renderer/src/components/chat/MessageCard.tsx");
    assert.ok(msgCard.includes("onGenerativeUiAction={onGenerativeUiAction}"));

    const chView = readRepoFile("apps/desktop/src/renderer/src/components/ChannelWorkspaceView.tsx");
    assert.ok(chView.includes("onGenerativeUiAction={onGenerativeUiAction}"));

    const wsMgr = readRepoFile("packages/core/src/workspace/workspace-manager.ts");
    assert.ok(wsMgr.includes("Interactive Generative UI Cards"));
  });

  it("25B-2: subscribes DailyBriefPanel to brief.created with 2-step delete confirm, wires Plugins/A2A/Web Console UI, and fixes settings-nav", () => {
    const briefPanel = readRepoFile("apps/desktop/src/renderer/src/components/DailyBriefPanel.tsx");
    assert.ok(briefPanel.includes('event.type === "brief.created"'));
    assert.ok(briefPanel.includes("confirmDeleteId"));

    const mcpSection = readRepoFile(
      "apps/desktop/src/renderer/src/components/settings/server/McpServersSection.tsx",
    );
    assert.ok(mcpSection.includes("Open Web Console"));
    assert.ok(mcpSection.includes("listUserPlugins"));
    assert.ok(mcpSection.includes("reloadUserPlugins"));
    assert.ok(mcpSection.includes("getA2AAgentCard"));

    const nav = readRepoFile("apps/desktop/src/renderer/src/components/settings/settings-nav.ts");
    assert.ok(nav.includes("Configure 23 coding CLIs"));
    assert.ok(!nav.includes('label: "Profil Browser"'));
    assert.ok(nav.includes("daily brief"));
    assert.ok(nav.includes("a2a agent card"));
  });

  it("25B-3: adds Mobile Daily Brief viewer, Mobile A2UI rendering, Mobile Kanban CRUD, and Docker/VPS env parity", () => {
    const mobileMd = readRepoFile("apps/mobile/src/components/MobileMarkdown.tsx");
    assert.ok(mobileMd.includes("MobileA2UiBlockView"));
    assert.ok(mobileMd.includes('langLower === "a2ui"'));

    const mobileHub = readRepoFile("apps/mobile/src/components/agents/WorkspaceHubTabView.tsx");
    assert.ok(mobileHub.includes('subTab === "brief"'));
    assert.ok(mobileHub.includes("client.deleteIssue"));
    assert.ok(mobileHub.includes("editingIssueId"));
    assert.ok(mobileHub.includes("confirmDeleteBriefId"));

    const compose = readRepoFile("apps/server/docker-compose.yml");
    assert.ok(compose.includes("SAPBOT_A2A_ENABLED"));
    assert.ok(compose.includes("SAPBOT_A2A_PUBLIC_SKILLS"));
    assert.ok(compose.includes("SAPBOT_PLUGINS_DIR"));

    const envExample = readRepoFile("apps/server/.env.example");
    assert.ok(envExample.includes("SAPBOT_A2A_ENABLED"));
    assert.ok(envExample.includes("SAPBOT_PLUGINS_DIR"));

    const doctor = readRepoFile("apps/server/scripts/vps-doctor.sh");
    assert.ok(doctor.includes("SAPBOT_A2A_PUBLIC_SKILLS"));
  });
});
