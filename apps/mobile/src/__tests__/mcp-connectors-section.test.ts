import { describe, expect, it } from "bun:test";
import path from "node:path";

const fixturePath = path.resolve(import.meta.dir, "../../test/mcp-connectors-section.fixture.tsx");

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

describe("Mobile McpConnectorsSection isolation", () => {
  it("clears previous host servers, connector statuses, sensitive drafts, and OAuth/PIN prompts immediately on host switch", () => {
    const res = runScenario("host-switch-reset-secrets");
    expect(res.textsAfterSwitch).not.toContain("MCP Server A");
    expect(res.textsAfterSwitch).not.toContain("gh-user-a");
    expect(res.textsAfterSwitch).not.toContain("ABCD-1234");
    expect(res.hasPinPromptAfterSwitch).toBe(false);
    expect(res.bwPasswordAfterReopen).toBe("");
    expect(res.bwEmailAfterReopen).toBe("");
    expect(res.bwTwoFactorAfterReopen).toBe("");
    expect(res.googleSecretAfterReopen).toBe("");
    expect(res.linkedinSecretAfterReopen).toBe("");
  });

  it("ignores stale loadData responses from a previous host", () => {
    const res = runScenario("stale-load-host-switch");
    expect(res.texts).toContain("MCP Server B");
    expect(res.texts).not.toContain("MCP Server A");
    expect(res.texts.some((t: string) => t.includes("gh-user-b"))).toBe(true);
    expect(res.texts.some((t: string) => t.includes("gh-user-a"))).toBe(false);
  });

  it("keeps the latest refresh result when loadData requests finish out of order", () => {
    const res = runScenario("stale-refresh-order");
    expect(res.texts).toContain("MCP Fresh");
    expect(res.texts).not.toContain("MCP Stale");
    expect(res.texts.some((t: string) => t.includes("gh-fresh"))).toBe(true);
    expect(res.texts.some((t: string) => t.includes("gh-stale"))).toBe(false);
  });

  it("does not poll the new host with an old host GitHub device flow ID after switching hosts", () => {
    const res = runScenario("github-device-flow-host-switch");
    expect(res.hostBGhPollFlowIds).toEqual([]);
    expect(res.hasHostACodeOnHostB).toBe(false);
  });

  it("does not store ghFlow or open the browser when an old host startGitHubDeviceFlow resolves after host switch", () => {
    const res = runScenario("github-start-in-flight-host-switch");
    expect(res.openedUrls).toEqual([]);
    expect(res.hostBGhPollFlowIds).toEqual([]);
    expect(res.hasHostACodeOnHostB).toBe(false);
  });

  it("does not open OAuth browser or show active OAuth banner on the new host when an old host startMcpOAuth resolves", () => {
    const res = runScenario("mcp-oauth-host-switch");
    expect(res.openedUrls).toEqual([]);
    expect(res.hasCancelOAuthOnHostB).toBe(false);
    expect(res.mcpOAuthPollCallsOnA).toBe(0);
  });

  it("aborts connector OAuth and preserves new host secret draft when configureGoogleWorkspace resolves after host switch", () => {
    const res = runScenario("connector-oauth-config-host-switch");
    expect(res.startGoogleOAuthCallsOnA).toBe(0);
    expect(res.openedUrls).toEqual([]);
    expect(res.hostBGoogleSecretDraft).toBe("secret-for-host-B");
    expect(res.hostBTexts.some((t: string) => t.includes("a@company.example"))).toBe(false);
  });

  it("does not start OAuth after host switch when preset createMcpServer resolves late", () => {
    const res = runScenario("preset-create-host-switch");
    expect(res.startMcpOAuthCallsOnA).toBe(0);
    expect(res.openedUrls).toEqual([]);
    expect(res.hostBTexts).not.toContain("Notion Workspace");
  });

  it("prevents duplicate MCP server creation on rapid preset double taps", () => {
    const res = runScenario("preset-double-tap");
    expect(res.createMcpCallsOnA).toBe(1);
  });

  it("releases busy state cleanly after completing a connector-sync MCP preset", () => {
    const res = runScenario("connector-sync-preset-releases-busy");
    expect(res.createMcpCallsOnA).toBe(1);
    expect(res.syncNoticeVisible).toBe(true);
    expect(res.anyButtonStillDisabled).toBe(false);
  });

  it("ignores stale Bitwarden unlock result from a previous host", () => {
    const res = runScenario("bitwarden-unlock-host-switch");
    expect(res.hostBShowsUnlocked).toBe(false);
    expect(res.hostBUnlockFormStillOpen).toBe(true);
    expect(res.hostBTexts.some((t: string) => t.includes("mcpBwUnlockedCount"))).toBe(false);
  });

  it("ignores stale Google Workspace and GitHub disconnect results from a previous host", () => {
    const res = runScenario("disconnect-host-switch");
    expect(res.hostBGoogleStillConnected).toBe(true);
    expect(res.hostBGitHubStillConnected).toBe(true);
    expect(res.hostBTexts.some((t: string) => t.includes("disconnected"))).toBe(false);
  });

  it("does not pop up an Admin PIN prompt on the new host from a stale 403 delete error", () => {
    const res = runScenario("stale-403-pin-prompt-host-switch");
    expect(res.hasPinPromptOnHostB).toBe(false);
    expect(res.hasErrorNoticeOnHostB).toBe(false);
  });

  it("prevents duplicate MCP server deletions on rapid double taps", () => {
    const res = runScenario("delete-mcp-double-tap");
    expect(res.deleteMcpCallsOnA).toBe(1);
  });

  it("supports probing, disconnecting, deleting MCP servers, unlocking Bitwarden, and disconnecting connectors on the active host", () => {
    const res = runScenario("active-host-happy-path");
    expect(res.probedCount).toBe(1);
    expect(res.oauthDisconnected).toBe(true);
    expect(res.serverDeleted).toBe(true);
    expect(res.bitwardenUnlocked).toBe(true);
    expect(res.googleDisconnected).toBe(true);
    expect(res.linkedinDisconnected).toBe(true);
  });
});
