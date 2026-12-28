import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/bridges-webhooks-section.fixture.tsx");

function runScenario(name: string): Record<string, unknown> {
  const proc = Bun.spawnSync([process.execPath, fixturePath, name], {
    cwd: path.resolve(import.meta.dir, "../.."),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, NODE_ENV: "test" },
  });
  const stdout = proc.stdout.toString().trim();
  const stderr = proc.stderr.toString().trim();
  if (proc.exitCode !== 0) {
    throw new Error(
      `Scenario "${name}" failed (exit ${proc.exitCode}):\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`,
    );
  }
  const lastLine = stdout.split("\n").pop() ?? "";
  return JSON.parse(lastLine) as Record<string, unknown>;
}

describe("Mobile BridgesWebhooksSection isolation", () => {
  it("clears previous host bridges, webhooks, drafts, and modals immediately on host switch", () => {
    const res = runScenario("host-switch-reset");
    expect(res.bridgesOpenAfterSwitch).toBe(false);
    expect(res.webhooksOpenAfterSwitch).toBe(false);
    expect(res.summaryAfterSwitch).toContain('"bridges":0,"webhooks":0');
    expect(res.botTokenAfterReopen).toBe("");
    expect(res.webhookSecretAfterReopen).toBe("");
    expect(res.createBridgeDisabledWithZeroTargets).toBe(true);
    expect(res.createWebhookDisabledWithZeroTargets).toBe(true);
  });

  it("ignores stale loadAllData responses from a previous host", () => {
    const res = runScenario("stale-load-host-switch");
    expect(res.bridgeTexts).toContain("Bridge B");
    expect(res.bridgeTexts).not.toContain("Bridge A");
    expect(res.webhookTexts).toContain("Hook B");
    expect(res.webhookTexts).not.toContain("Hook A");
  });

  it("keeps the latest refresh result when loadAllData requests finish out of order", () => {
    const res = runScenario("stale-refresh-order");
    expect(res.bridgeTexts).toContain("Bridge Fresh");
    expect(res.bridgeTexts).not.toContain("Bridge Stale");
    expect(res.webhookTexts).toContain("Hook Fresh");
    expect(res.webhookTexts).not.toContain("Hook Stale");
  });

  it("does not leak an old host Admin PIN or insert an old host bridge after host switch", () => {
    const res = runScenario("bridge-create-pin-leak-host-switch");
    expect(res.pinUpdatesOnHostB).toEqual([]);
    expect(res.hostBBridgeTexts).toContain("Bridge B");
    expect(res.hostBBridgeTexts).not.toContain("Bridge Created On A");
    expect(res.hostBDraftName).toBe("Draft For B");
  });

  it("does not wipe the new host Admin PIN or show a stale PIN prompt on an old host 403 error", () => {
    const res = runScenario("bridge-403-pin-wipe-host-switch");
    expect(res.pinUpdatesOnHostB).toEqual([]);
    expect(res.hasPinPromptOnHostB).toBe(false);
    expect(res.hasErrorBannerOnHostB).toBe(false);
  });

  it("clears pending Admin PIN retry prompts when switching hosts", () => {
    const res = runScenario("bridge-pending-pin-host-switch");
    expect(res.hasPinPromptOnHostA).toBe(true);
    expect(res.hasPinPromptOnHostB).toBe(false);
    expect(res.pinDraftAfterSwitch).toBe("");
  });

  it("prevents duplicate bridge creations on rapid double taps", () => {
    const res = runScenario("bridge-create-double-tap");
    expect(res.createBridgeCalls).toBe(1);
    expect(res.bridgeTexts).toContain("Telegram Ops");
  });

  it("prevents duplicate bridge deletions on rapid double taps", () => {
    const res = runScenario("bridge-delete-double-tap");
    expect(res.deleteBridgeCalls).toBe(1);
    expect(res.bridgeTexts).not.toContain("Bridge A");
  });

  it("ignores stale destructive delete confirmation after switching hosts", () => {
    const res = runScenario("bridge-delete-stale-confirm");
    expect(res.deleteBridgeCallsOnA).toBe(0);
    expect(res.deleteBridgeCallsOnB).toBe(0);
    expect(res.hostBBridgeTexts).toContain("Shared Bridge On B");
  });

  it("does not apply an old host WhatsApp QR connect response to a matching bridge ID on the new host", () => {
    const res = runScenario("bridge-ws-and-wa-host-switch");
    expect(res.hostBImageUris).toEqual([]);
    expect(res.hostBBridgeTexts).not.toContain("awaiting_qr");
  });

  it("does not leak an old host Admin PIN or insert an old host webhook after host switch", () => {
    const res = runScenario("webhook-create-pin-leak-host-switch");
    expect(res.pinUpdatesOnHostB).toEqual([]);
    expect(res.hostBWebhookTexts).toContain("Hook B");
    expect(res.hostBWebhookTexts).not.toContain("Hook Created On A");
    expect(res.hostBDraftWebhookName).toBe("Webhook Draft B");
  });

  it("prevents duplicate webhook creations on rapid double taps", () => {
    const res = runScenario("webhook-create-double-tap");
    expect(res.createWebhookCalls).toBe(1);
    expect(res.webhookTexts).toContain("Deploy Hook");
  });

  it("does not remove a matching webhook ID on the new host when an old host delete finishes", () => {
    const res = runScenario("webhook-delete-host-switch");
    expect(res.hostBWebhookTexts).toContain("Shared Hook On B");
  });

  it("supports bridge and webhook creation, live WS bridge updates, WhatsApp connect, copy, and deletion on the active host", () => {
    const res = runScenario("active-host-happy-path");
    expect(res.createdBridgeVisible).toBe(true);
    expect(res.wsUpdatedIdentityVisible).toBe(true);
    expect(res.waQrVisible).toBe(true);
    expect(res.createdWebhookVisible).toBe(true);
    expect(res.copiedNoticeVisible).toBe(true);
    expect(res.deletedBridgeRemoved).toBe(true);
    expect(res.deletedWebhookRemoved).toBe(true);
  });
});
