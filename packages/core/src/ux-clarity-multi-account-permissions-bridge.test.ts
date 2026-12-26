import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  OutboundDeliverySummarySchema,
  resolveEffectivePermissionDetails,
  resolveEffectiveTurnAgent,
} from "@sapbot/contracts";
import { setCachedAccountUsageLimits } from "./providers/usage-limits.js";
import { BridgeIngressService } from "./runtime/bridge-ingress-service.js";
import { RoutineWorkflowService } from "./runtime/routine-workflow-service.js";
import { SapBotDatabase } from "./storage/database.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("UX Clarity — Multi-Account Routing, Permission Source, Memory Label & Outbound Uncertainty", () => {
  it("U01: resolves effective permission mode and explicit source across global-turbo, agent-setting, guest-restricted, and tools-disabled", () => {
    const baseAgent = {
      id: "agent-1",
      name: "Builder",
      permissionMode: "workspace-only" as const,
      allowedFolders: ["/tmp/work"],
      computerUse: true,
      allowAutomation: true,
    };

    const agentSetting = resolveEffectivePermissionDetails(baseAgent, { globalTurboModeEnabled: false });
    assert.deepEqual(agentSetting, {
      effectiveMode: "workspace-only",
      configuredMode: "workspace-only",
      source: "agent-setting",
    });

    const globalTurbo = resolveEffectivePermissionDetails(baseAgent, { globalTurboModeEnabled: true });
    assert.deepEqual(globalTurbo, {
      effectiveMode: "turbo",
      configuredMode: "workspace-only",
      source: "global-turbo",
    });

    const agentAlreadyTurbo = resolveEffectivePermissionDetails(
      { permissionMode: "turbo" },
      { globalTurboModeEnabled: true },
    );
    assert.deepEqual(agentAlreadyTurbo, {
      effectiveMode: "turbo",
      configuredMode: "turbo",
      source: "agent-setting",
    });

    const guest = resolveEffectivePermissionDetails(
      baseAgent,
      { globalTurboModeEnabled: true },
      { isGuest: true },
    );
    assert.deepEqual(guest, {
      effectiveMode: "ask",
      configuredMode: "workspace-only",
      source: "guest-restricted",
    });

    const noTools = resolveEffectivePermissionDetails(
      baseAgent,
      { globalTurboModeEnabled: true },
      { disableTools: true },
    );
    assert.deepEqual(noTools, {
      effectiveMode: "ask",
      configuredMode: "workspace-only",
      source: "tools-disabled",
    });

    const turned = resolveEffectiveTurnAgent(baseAgent as never, { globalTurboModeEnabled: true });
    assert.equal(turned.permissionMode, "turbo");
  });

  it("U08: returns structured selectionReason, skippedAccountCount, and nextResetAt across healthy, preferred, round-robin, cooldown-failover, quota-failover, and fallback-limited pools", () => {
    const root = makeTempDir("sapbot-u08-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));

    // Empty pool -> none
    const emptyPick = db.pickAvailableAccount("openai");
    assert.equal(emptyPick.selectionReason, "none");
    assert.equal(emptyPick.skippedAccountCount, 0);

    // Two API-key accounts
    const accA = db.createProviderAccount({
      providerId: "openai",
      label: "Primary Key",
      authType: "api-key",
      apiKey: "sk-test-a",
      priority: 0,
      activate: true,
    });
    const accB = db.createProviderAccount({
      providerId: "openai",
      label: "Backup Key",
      authType: "api-key",
      apiKey: "sk-test-b",
      priority: 1,
      activate: false,
    });

    const primaryPick = db.pickAvailableAccount("openai", null, undefined, "failover");
    assert.equal(primaryPick.accountId, accA.id);
    assert.equal(primaryPick.selectionReason, "active-healthy");
    assert.equal(primaryPick.skippedAccountCount, 0);

    const preferredPick = db.pickAvailableAccount("openai", accB.id, undefined, "failover");
    assert.equal(preferredPick.accountId, accB.id);
    assert.equal(preferredPick.selectionReason, "preferred-healthy");

    // Round-robin after touching accA
    db.touchProviderAccountLastUsed(accA.id);
    const rrPick = db.pickAvailableAccount("openai", null, undefined, "round-robin");
    assert.equal(rrPick.accountId, accB.id);
    assert.equal(rrPick.selectionReason, "round-robin");

    // Cooldown failover on accA
    db.markProviderAccountRateLimited(accA.id, 180, "HTTP 429");
    const cooldownFailover = db.pickAvailableAccount("openai", accA.id, undefined, "failover");
    assert.equal(cooldownFailover.accountId, accB.id);
    assert.equal(cooldownFailover.selectionReason, "cooldown-failover");
    assert.equal(cooldownFailover.skippedAccountCount, 1);
    assert.ok(cooldownFailover.nextResetAt);

    // Clear cooldown on accA and test quota-failover using isolated per-test profileDirs
    db.markProviderAccountUsed(accA.id);
    const resetIso = new Date(Date.now() + 3_600_000).toISOString();
    const accC = db.createProviderAccount({
      providerId: "anthropic",
      label: "Anthropic 1",
      authType: "api-key",
      apiKey: "sk-ant-1",
      profileDir: path.join(root, "p1"),
      priority: 0,
      activate: true,
    });
    const accD = db.createProviderAccount({
      providerId: "anthropic",
      label: "Anthropic 2",
      authType: "api-key",
      apiKey: "sk-ant-2",
      profileDir: path.join(root, "p2"),
      priority: 1,
      activate: false,
    });
    setCachedAccountUsageLimits("anthropic", accC.profileDir, {
      checkedAt: new Date().toISOString(),
      unavailableReason: null,
      unavailableMessage: null,
      windows: [
        {
          id: "5h",
          kind: "session",
          label: "5-hour",
          usedPercent: 99,
          resetsAt: resetIso,
          windowDurationMins: 300,
        },
      ],
    });
    const quotaFailover = db.pickAvailableAccount("anthropic", accC.id, undefined, "failover");
    assert.equal(quotaFailover.accountId, accD.id);
    assert.equal(quotaFailover.selectionReason, "quota-failover");
    assert.equal(quotaFailover.skippedAccountCount, 1);
    assert.equal(quotaFailover.nextResetAt, resetIso);

    // All limited -> fallback-limited
    db.markProviderAccountRateLimited(accD.id, 600, "429");
    const allLimited = db.pickAvailableAccount("anthropic", null, undefined, "failover");
    assert.equal(allLimited.allAccountsLimited, true);
    assert.equal(allLimited.selectionReason, "fallback-limited");
    assert.ok(allLimited.nextResetAt);

    db.close();
  });

  it("U15: marks timed-out outbound deliveries as uncertain (distinct from failed), prevents blind replay, and reconciles workflows safely", async () => {
    const root = makeTempDir("sapbot-u15-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));

    let sendCalls = 0;
    const bridge = new BridgeIngressService({
      db,
      isDisposed: () => false,
      sendChannelMessage: async () => {
        sendCalls += 1;
        const err = new Error("Request timed out");
        err.name = "TimeoutError";
        throw err;
      },
    } as unknown as ConstructorParameters<typeof BridgeIngressService>[0]);

    await assert.rejects(
      bridge.deliverOrEnqueueOutbound({
        targetType: "channel",
        targetId: "room-1",
        payload: { content: "hello", deliveryKey: "k-timeout-1" },
      }),
      /timed out/i,
    );

    const found = db.findOutboundByKey("k-timeout-1");
    assert.equal(found?.status, "uncertain");

    const recent = db.listRecentOutboundDeliveries(10);
    assert.equal(recent.length, 1);
    const parsed = OutboundDeliverySummarySchema.parse(recent[0]);
    assert.equal(parsed.status, "uncertain");
    assert.match(parsed.lastError ?? "", /uncertain/i);

    // Calling again with same deliveryKey does NOT blindly double-send
    const second = await bridge.deliverOrEnqueueOutbound({
      targetType: "channel",
      targetId: "room-1",
      payload: { content: "hello", deliveryKey: "k-timeout-1" },
    });
    assert.equal(second.deliveredImmediately, false);
    assert.equal(sendCalls, 1);

    // AutomationHealthSummary still surfaces uncertain deliveries
    const rws = new RoutineWorkflowService({
      db,
      emit: () => {},
      isDisposed: () => false,
    } as unknown as ConstructorParameters<typeof RoutineWorkflowService>[0]);
    const health = rws.getAutomationHealthSummary();
    assert.equal(health.counts.pendingOrFailedDeliveries, 1);
    assert.equal(health.pendingOrFailedDeliveries[0]?.status, "uncertain");

    db.close();
  });

  it("U07+U08+U01+U15 UI guards: settings, provider pool summary, chat permission badge, and outbound queue clarity markers exist", () => {
    const defaultsSrc = readFileSync(
      path.join(
        REPO_ROOT,
        "apps/desktop/src/renderer/src/components/settings/server/HostAndAgentDefaultsSection.tsx",
      ),
      "utf8",
    );
    assert.ok(defaultsSrc.includes("Scheduled review off (Manual remember)"));
    assert.ok(defaultsSrc.includes("Review berkala nonaktif (Ingat manual)"));
    assert.ok(defaultsSrc.includes('data-testid="memory-review-manual-note"'));

    const providerSrc = readFileSync(
      path.join(
        REPO_ROOT,
        "apps/desktop/src/renderer/src/components/settings/server/ProviderDetailPanel.tsx",
      ),
      "utf8",
    );
    assert.ok(providerSrc.includes('data-testid="provider-pool-routing-summary"'));
    assert.ok(providerSrc.includes("Next reset:"));

    const chatSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/chat/ChatWorkspaceView.tsx"),
      "utf8",
    );
    assert.ok(chatSrc.includes("resolveEffectivePermissionDetails"));
    assert.ok(chatSrc.includes('data-testid="chat-header-permission-badge"'));
    assert.ok(chatSrc.includes("data-permission-source={perm.source}"));

    const hubSrc = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/AutomationHubModal.tsx"),
      "utf8",
    );
    assert.ok(hubSrc.includes('data-testid="outbound-delivery-uncertain-warning"'));
    assert.ok(hubSrc.includes("Delivery uncertain (timeout)"));
    assert.ok(hubSrc.includes("Status belum pasti (timeout)"));

    const turnRunnerSrc = readFileSync(
      path.join(REPO_ROOT, "packages/core/src/runtime/turn-runner.ts"),
      "utf8",
    );
    assert.ok(turnRunnerSrc.includes("model-override-no-fallback"));
    assert.ok(turnRunnerSrc.includes("pickedAccount.selectionReason"));
  });
});
