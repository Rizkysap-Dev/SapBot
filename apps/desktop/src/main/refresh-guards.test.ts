import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

function renderer(file: string) {
  return readFileSync(path.resolve(import.meta.dirname, "../renderer/src", `${file}.tsx`), "utf8");
}

describe("Desktop refresh guards", () => {
  it("shares automatic reads per server and bypasses the cooldown for mutations", () => {
    const app = renderer("App");
    assert.match(app, /!afterMutation && last\?\.serverId === serverId/);
    assert.match(app, /if \(last.pending\) return last.pending/);
    assert.match(app, /Date.now\(\) - last.refreshedAt < 15_000/);
    assert.match(app, /refreshAfterMutation = useCallback\(\(\) => refreshAutomationData\(true\)/);
    assert.doesNotMatch(
      renderer("components/WindowPagesView"),
      /"routine.updated"\) \{\s*void onRefreshData/,
    );
    assert.match(renderer("components/AutomationHubModal"), /\}, \[open, t\]\);\s*const firstAgentId/);
  });

  it("uses stable membership and only loads data for the selected inspector tab", () => {
    const view = renderer("components/ChannelWorkspaceView");
    assert.match(view, /inspectorTab = panelOpen && openPanelTabs.includes\(panelTab\)/);
    assert.match(view, /if \(!inspectorTab\) return;[\s\S]*?JSON.parse\(memberAgentIdsKey\)/);
    assert.match(view, /\[channel.id, inspectorTab, memberAgentIdsKey, sharedSubPath\]/);
    assert.match(view, /if \(inspectorTab !== "pengaturan"\) return/);
    assert.doesNotMatch(
      view.slice(view.indexOf("const openPanel ="), view.indexOf("const closePanel =")),
      /loadChannelExtras/,
    );
  });

  it("reschedules account polling only after the scoped request settles", () => {
    const source = renderer("components/settings/server/ProvidersSection");
    const poll = source.slice(
      source.indexOf("const startAccountPoll"),
      source.indexOf(".listProviderAuthFlows"),
    );
    assert.match(
      poll,
      /window.setTimeout[\s\S]+await window.sapbot.listProviderAccounts\(providerId\)[\s\S]+else schedule\(\)/,
    );
    assert.match(poll, /accountPollTimerRef.current === timer/);
    assert.doesNotMatch(poll, /setInterval|syncProviderAccounts|onRefreshAutomationData/);
  });

  it("stops frame polling when hidden and applies agent events without another list request", () => {
    const viewport = renderer("components/inspector/RemoteBrowserViewport");
    assert.match(viewport, /clearInterval\(timer\);\s*if \(document.hidden\) return/);
    assert.match(viewport, /removeEventListener\("visibilitychange", updateVisibility\)/);
    assert.match(viewport, /interactiveEnabled, takeoverActive, fetchFrame\]/);
    const hud = renderer("components/HudOverlayViews");
    const update = hud
      .slice(hud.indexOf('if (event.type === "agent.upserted"'))
      .split('if (event.type === "message.created"')[0];
    assert.ok(update);
    assert.match(update, /agentChanges.current.set/);
    assert.match(update, /list.delete\(id\)/);
    assert.doesNotMatch(update, /listAgents/);
  });
});
