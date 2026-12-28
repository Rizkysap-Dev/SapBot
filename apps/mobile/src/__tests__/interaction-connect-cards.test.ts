import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/interaction-connect-cards.fixture.tsx");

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

describe("MobileInteractionCard and MobileConnectServiceCard isolation", () => {
  it("prevents duplicate permission resolves on rapid double taps", () => {
    const res = runScenario("inter-double-tap-permission");
    expect(res.resolveCalls).toBe(1);
  });

  it("prevents duplicate API key resolves on rapid double taps", () => {
    const res = runScenario("inter-double-tap-api-key");
    expect(res.resolveCalls).toBe(1);
  });

  it("ignores stale rejections from a previous interaction request and preserves active submitting lock", () => {
    const res = runScenario("inter-stale-reject-on-request-switch");
    expect(res.hasReq1ErrorOnReq2).toBe(false);
    expect(res.req2AllowStillDisabled).toBe(true);
  });

  it("clears API key secret drafts and errors immediately when switching interaction requests", () => {
    const res = runScenario("inter-reset-secrets-on-request-switch");
    expect(res.secretValueOnReq2).toBe("");
    expect(res.hasErrorOnReq2).toBe(false);
  });

  it("supports permission approval, ask_user answers, and ask_ui typed forms on the active request", () => {
    const res = runScenario("inter-active-happy-path");
    expect(res.permResolved).toBe(true);
    expect(res.askUserResolved).toBe(true);
    expect(res.askUiNumberParsed).toBe(42);
  });

  it("preserves typed MCP secrets and active OAuth flow when parent re-renders the same request ID with new array references", () => {
    const res = runScenario("conn-parent-rerender-preserves-drafts-and-oauth");
    expect(res.secretValueAfterRerender).toBe("sk-typed-in-progress");
    expect(res.manualCallbackVisibleAfterRerender).toBe(true);
  });

  it("clears OAuth clientId, clientSecret, manual callback, and PIN drafts when switching requests or hosts", () => {
    const res = runScenario("conn-switch-resets-client-id-and-secret");
    expect(res.clientIdAfterSwitch).toBe("");
    expect(res.clientSecretAfterSwitch).toBe("");
    expect(res.activeFlowVisibleAfterSwitch).toBe(false);
    expect(res.pinPromptVisibleAfterSwitch).toBe(false);
  });

  it("does not open the OAuth browser URL if the user cancelled while startMcpOAuth was in flight", () => {
    const res = runScenario("conn-mcp-oauth-cancel-aborts-open-url");
    expect(res.openedUrls).toEqual([]);
    expect(res.resolveCalls).toEqual([{ interactionId: "req-mcp-1", approved: false }]);
  });

  it("prevents duplicate startMcpOAuth calls on rapid double taps", () => {
    const res = runScenario("conn-mcp-oauth-double-tap");
    expect(res.startMcpOAuthCalls).toBe(1);
  });

  it("aborts Google connector OAuth and preserves new host secret draft if host switches during configureGoogleWorkspace", () => {
    const res = runScenario("conn-connector-oauth-config-host-switch");
    expect(res.startGoogleOAuthCallsOnA).toBe(0);
    expect(res.openedUrls).toEqual([]);
    expect(res.hostBClientSecret).toBe("host-b-secret");
  });

  it("prevents duplicate connector OAuth configuration and start calls on rapid double taps", () => {
    const res = runScenario("conn-connector-oauth-double-tap");
    expect(res.configureGoogleCalls).toBe(1);
    expect(res.startGoogleOAuthCalls).toBe(1);
  });

  it("prevents duplicate manual OAuth completions and ignores stale completion after cancel", () => {
    const res = runScenario("conn-manual-callback-stale-cancel-and-double-tap");
    expect(res.completeManualCalls).toBe(1);
    expect(res.approvedResolutions).toBe(0);
  });

  it("prevents duplicate mcp_secrets submissions on rapid double taps", () => {
    const res = runScenario("conn-submit-double-tap");
    expect(res.resolveCalls).toBe(1);
  });

  it("does not show an Admin PIN prompt or error on the new host from a stale 403 rejection", () => {
    const res = runScenario("conn-stale-403-on-host-switch");
    expect(res.hasPinPromptOnHostB).toBe(false);
    expect(res.hasErrorOnHostB).toBe(false);
  });

  it("supports mcp_secrets save, manual bearer token save, and Google OAuth manual callback completion on the active host", () => {
    const res = runScenario("conn-active-happy-path");
    expect(res.mcpSecretsResolved).toBe(true);
    expect(res.manualTokenResolved).toBe(true);
    expect(res.googleManualCompleted).toBe(true);
  });
});
