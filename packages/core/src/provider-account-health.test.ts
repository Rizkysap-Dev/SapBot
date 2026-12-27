import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { type AccountUsageLimits, getProviderDescriptor } from "@sapbot/contracts";
import { extractAccountIdentityFromDir } from "./providers/account-discovery.js";
import {
  CONFIRMED_AUTH_TTL_MS,
  clearConfirmedProviderAuth,
  getConfirmedProviderAuth,
  listConfirmedProviderAuths,
  recordConfirmedProviderAuth,
} from "./providers/auth-confirmation-store.js";
import { signOutProviderCli } from "./providers/cli-discovery.js";
import { invokeAcpLogout, probeProviderAuthStatus } from "./providers/provider-status-probe.js";
import { clearUsageLimitsCache, setCachedAccountUsageLimits } from "./providers/usage-limits.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Provider account health", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    clearUsageLimitsCache();
    while (cleanups.length) cleanups.pop()?.();
  });
  function root() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-account-health-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
  }
  function env(key: string, value: string) {
    const before = process.env[key];
    process.env[key] = value;
    cleanups.push(() => {
      if (before === undefined) delete process.env[key];
      else process.env[key] = before;
    });
  }
  function database(dir: string) {
    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    return db;
  }
  function script(dir: string, name: string, body: string) {
    const file = path.join(dir, name);
    writeFileSync(file, `#!${process.execPath}\n${body}`, { mode: 0o755 });
    return file;
  }
  function rpcScript(dir: string, result: unknown, fail = false, initFail = false) {
    return script(
      dir,
      "agy",
      `
import readline from "node:readline";
readline.createInterface({input:process.stdin}).on("line",(line)=>{const m=JSON.parse(line);if(m.method==="initialize") console.log(JSON.stringify({jsonrpc:"2.0",id:m.id,${initFail ? 'error:{message:"init rejected"}' : "result:{}"}}));else console.log(JSON.stringify({jsonrpc:"2.0",id:m.id,${fail ? 'error:{message:"logout rejected"}' : `result:${JSON.stringify(result)}`}}));});
`,
    );
  }
  function limits(percent: number, reset: string | null): AccountUsageLimits {
    return {
      checkedAt: new Date().toISOString(),
      windows: [
        {
          id: "session",
          kind: "session",
          label: "Session",
          usedPercent: percent,
          resetsAt: reset,
          windowDurationMins: 300,
        },
      ],
      unavailableReason: null,
      unavailableMessage: null,
    };
  }
  function pool() {
    const dir = root(),
      db = database(dir);
    const accounts = ["first", "second"].map((label, i) => {
      const profileDir = path.join(dir, label);
      mkdirSync(profileDir);
      writeFileSync(
        path.join(profileDir, "auth.json"),
        JSON.stringify({ tokens: { access_token: "test-only" } }),
      );
      return db.createProviderAccount({
        priority: 0,
        providerId: "codex",
        label,
        authType: "subscription",
        profileDir,
        activate: i === 0,
      });
    });
    return { db, accounts, dir };
  }

  for (const payload of [
    { id_token_email: "person@example.test" },
    { client_secret: "application-secret" },
    { email: "person@example.test" },
  ]) {
    it(`does not infer Antigravity login from metadata ${Object.keys(payload).join()}`, () => {
      const dir = root();
      mkdirSync(path.join(dir, "antigravity-cli"));
      writeFileSync(path.join(dir, "antigravity-cli", "antigravity-oauth-token"), JSON.stringify(payload));
      writeFileSync(path.join(dir, "oauth_creds.json"), JSON.stringify(payload));
      assert.equal(extractAccountIdentityFromDir("antigravity", dir).signedIn, false);
    });
  }
  for (const token of [{ access_token: "test-access" }, { token: { refresh_token: "test-refresh" } }]) {
    it(`recognizes actual Antigravity token fields ${Object.keys(token).join()}`, () => {
      const dir = root();
      mkdirSync(path.join(dir, "antigravity-cli"));
      writeFileSync(path.join(dir, "antigravity-cli", "antigravity-oauth-token"), JSON.stringify(token));
      assert.equal(extractAccountIdentityFromDir("antigravity", dir).signedIn, true);
    });
  }
  for (const sessionId of [undefined, "", " ", 123, "verified-session"]) {
    it(`ACP probe validates session ID ${JSON.stringify(sessionId)}`, async () => {
      const dir = root();
      const binary = rpcScript(dir, { sessionId });
      const descriptor = getProviderDescriptor("antigravity");
      assert.ok(descriptor);
      const probe = await probeProviderAuthStatus(descriptor, binary, { profileDir: dir, timeoutMs: 2000 });
      assert.equal(probe.signedIn, sessionId === "verified-session");
      assert.equal(probe.authRequired, false);
    });
  }
  for (const timestamp of [
    null,
    "invalid",
    new Date(Date.now() - CONFIRMED_AUTH_TTL_MS - 1000).toISOString(),
    new Date(Date.now() + 86400000).toISOString(),
  ]) {
    it(`does not reuse stale or malformed auth confirmation ${timestamp}`, () => {
      const dir = root(),
        store = path.join(dir, "confirmed");
      env("SAPBOT_CONFIRMED_AUTH_DIR", store);
      recordConfirmedProviderAuth({ providerId: "antigravity", profileDir: dir });
      const file = path.join(store, readdirSync(store)[0] ?? "missing");
      const record = JSON.parse(readFileSync(file, "utf8"));
      record.confirmedAt = timestamp;
      writeFileSync(file, JSON.stringify(record));
      assert.equal(getConfirmedProviderAuth("antigravity", dir), null);
      assert.deepEqual(listConfirmedProviderAuths(), []);
      assert.equal(extractAccountIdentityFromDir("antigravity", dir).signedIn, false);
      clearConfirmedProviderAuth("antigravity");
      assert.deepEqual(readdirSync(store), []);
    });
  }
  it("retains fresh protocol evidence but rejects it after the profile is removed", () => {
    const dir = root(),
      profile = path.join(dir, "profile");
    mkdirSync(profile);
    env("SAPBOT_CONFIRMED_AUTH_DIR", path.join(dir, "confirmed"));
    recordConfirmedProviderAuth({ providerId: "antigravity", profileDir: profile });
    assert.ok(getConfirmedProviderAuth("antigravity", profile));
    assert.equal(listConfirmedProviderAuths().length, 1);
    rmSync(profile, { recursive: true });
    assert.equal(getConfirmedProviderAuth("antigravity", profile), null);
    assert.equal(listConfirmedProviderAuths().length, 0);
  });
  it("clears expired records without clearing providers that share a name prefix", () => {
    const dir = root();
    env("SAPBOT_CONFIRMED_AUTH_DIR", path.join(dir, "confirmed"));
    recordConfirmedProviderAuth({ providerId: "pi", profileDir: dir });
    recordConfirmedProviderAuth({ providerId: "pi-custom", profileDir: dir });
    clearConfirmedProviderAuth("pi");
    assert.equal(getConfirmedProviderAuth("pi", dir), null);
    assert.ok(getConfirmedProviderAuth("pi-custom", dir));
  });
  for (const state of ["success", "rpc-error", "result-false", "init-error", "exit"]) {
    it(`ACP logout reports ${state} accurately`, async () => {
      const dir = root();
      const binary =
        state === "exit"
          ? script(dir, "agy", "process.exit(0)")
          : rpcScript(dir, state !== "result-false", state === "rpc-error", state === "init-error");
      const result = await invokeAcpLogout(binary, [], {}, "logout", 2000);
      assert.equal(result.ok, state === "success");
    });
  }
  it("failed subscription logout retains the account and profile and returns the provider failure", async () => {
    const dir = root();
    rpcScript(dir, {}, true);
    env("PATH", `${dir}${path.delimiter}${process.env.PATH ?? ""}`);
    env("SAPBOT_CONFIRMED_AUTH_DIR", path.join(dir, "confirmed"));
    const db = database(dir),
      orchestrator = new SapBotOrchestrator({
        db,
        workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
        routinePollMs: 0,
      });
    cleanups.push(() => orchestrator.dispose());
    const profile = path.join(dir, "profile");
    mkdirSync(profile);
    const account = db.createProviderAccount({
      priority: 0,
      activate: false,
      providerId: "antigravity",
      label: "Retained",
      authType: "subscription",
      profileDir: profile,
    });
    recordConfirmedProviderAuth({ providerId: "antigravity", profileDir: profile });
    const result = await orchestrator.signOutProvider("antigravity", account.id);
    assert.equal(result.ok, false);
    assert.match(result.message, /logout rejected/);
    assert.equal(db.listProviderAccounts("antigravity").length, 1);
    assert.equal(existsSync(profile), true);
    assert.equal(getConfirmedProviderAuth("antigravity", profile), null);
  });
  it("successful scoped logout removes only the target account", async () => {
    const dir = root();
    rpcScript(dir, {});
    env("PATH", `${dir}${path.delimiter}${process.env.PATH ?? ""}`);
    env("SAPBOT_CONFIRMED_AUTH_DIR", path.join(dir, "confirmed"));
    const db = database(dir),
      orchestrator = new SapBotOrchestrator({
        db,
        workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
        routinePollMs: 0,
      });
    cleanups.push(() => orchestrator.dispose());
    const accounts = ["a", "b"].map((label) =>
      db.createProviderAccount({
        priority: 0,
        activate: false,
        providerId: "antigravity",
        label,
        authType: "subscription",
        profileDir: dir,
      }),
    );
    const result = await orchestrator.signOutProvider("antigravity", accounts[0]?.id);
    assert.equal(result.ok, true);
    assert.equal(db.listProviderAccounts("antigravity")[0]?.id, accounts[1]?.id);
  });
  it("removes an API account locally and leaves credentials intact for an invalid account ID", async () => {
    const dir = root(),
      db = database(dir),
      orchestrator = new SapBotOrchestrator({
        db,
        workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
        routinePollMs: 0,
      });
    cleanups.push(() => orchestrator.dispose());
    const account = db.createProviderAccount({
      priority: 0,
      activate: false,
      providerId: "openai",
      label: "API",
      authType: "api-key",
      apiKey: "test-only",
    });
    assert.equal((await orchestrator.signOutProvider("openai", "missing")).ok, false);
    assert.equal(db.listProviderAccounts().length, 1);
    assert.equal((await orchestrator.signOutProvider("openai", account.id)).ok, true);
    const entry = db.listAuditLogs().logs.find((log) => log.action === "Sign Out");
    assert.equal(entry?.detail, `openai account=${account.id}`);
    assert.equal(db.listProviderAccounts().length, 0);
  });
  it("does not claim logout for a provider without a supported command", async () => {
    const dir = root();
    script(dir, "pi", "process.exit(0)");
    env("PATH", `${dir}${path.delimiter}${process.env.PATH ?? ""}`);
    const result = await signOutProviderCli("pi", { profileDir: dir });
    assert.equal(result.ok, false);
    assert.match(result.message, /native logout|no supported logout/);
  });
  it("routes away from the same exhausted live quota displayed in the account list", () => {
    const { db, accounts } = pool();
    const a = accounts[0],
      b = accounts[1];
    assert.ok(a && b);
    setCachedAccountUsageLimits(
      "codex",
      a.profileDir,
      limits(99, new Date(Date.now() + 3600000).toISOString()),
    );
    setCachedAccountUsageLimits(
      "codex",
      b.profileDir,
      limits(10, new Date(Date.now() + 3600000).toISOString()),
    );
    assert.equal(db.listProviderAccounts("codex").find((x) => x.id === a.id)?.quotaUsedPercent, 99);
    assert.equal(db.pickAvailableAccount("codex", a.id).accountId, b.id);
  });
  it("reports all usable accounts limited even when an invalid profile remains in the pool", () => {
    const { db, accounts, dir } = pool();
    const reset = new Date(Date.now() + 3600000).toISOString();
    for (const a of accounts) setCachedAccountUsageLimits("codex", a.profileDir, limits(99, reset));
    db.createProviderAccount({
      priority: 0,
      activate: false,
      providerId: "codex",
      label: "Missing",
      authType: "subscription",
      profileDir: path.join(dir, "missing"),
    });
    const picked = db.pickAvailableAccount("codex");
    assert.equal(picked.allAccountsLimited, true);
    assert.equal(picked.nextResetAt, reset);
  });
  it("ignores an expired short quota window without ignoring an exhausted weekly window", () => {
    const { db, accounts } = pool();
    const a = accounts[0],
      b = accounts[1];
    assert.ok(a && b);
    const cached = limits(100, new Date(Date.now() - 1000).toISOString());
    const firstWindow = cached.windows[0];
    assert.ok(firstWindow);
    cached.windows.push({
      ...firstWindow,
      id: "weekly",
      kind: "weekly",
      label: "Weekly",
      usedPercent: 98,
      resetsAt: new Date(Date.now() + 3600000).toISOString(),
    });
    setCachedAccountUsageLimits("codex", a.profileDir, cached);
    assert.equal(db.listProviderAccounts("codex").find((x) => x.id === a.id)?.quotaUsedPercent, 98);
    assert.equal(db.pickAvailableAccount("codex", a.id).accountId, b.id);
  });
  it("does not let an old quota reset erase a new rate-limit cooldown", () => {
    const { db, accounts } = pool();
    const a = accounts[0],
      b = accounts[1];
    assert.ok(a && b);
    setCachedAccountUsageLimits(
      "codex",
      a.profileDir,
      limits(100, new Date(Date.now() - 1000).toISOString()),
    );
    db.markProviderAccountRateLimited(a.id, 120, "429");
    assert.equal(db.pickAvailableAccount("codex", a.id).accountId, b.id);
  });
  it("does not prefer a deleted subscription profile over a signed-in account", () => {
    const { db, accounts } = pool();
    const a = accounts[0],
      b = accounts[1];
    assert.ok(a?.profileDir && b);
    rmSync(a.profileDir, { recursive: true });
    assert.equal(db.pickAvailableAccount("codex", a.id).accountId, b.id);
  });
  it("clears both antigravity-cli and antigravity-acp tokens on confirmed whole-provider signOutProvider", async () => {
    const dir = root();
    rpcScript(dir, {});
    env("PATH", `${dir}${path.delimiter}${process.env.PATH ?? ""}`);
    env("SAPBOT_CONFIRMED_AUTH_DIR", path.join(dir, "confirmed"));
    const gemHome = path.join(dir, ".gemini");
    mkdirSync(path.join(gemHome, "antigravity-cli"), { recursive: true });
    mkdirSync(path.join(gemHome, "antigravity-acp"), { recursive: true });
    writeFileSync(
      path.join(gemHome, "antigravity-cli", "antigravity-oauth-token"),
      JSON.stringify({ token: { refresh_token: "1//cli-rt" }, id_token_email: "agy@example.com" }),
    );
    writeFileSync(
      path.join(gemHome, "antigravity-acp", "antigravity-oauth-token"),
      JSON.stringify({ token: { refresh_token: "1//acp-rt" }, id_token_email: "agy@example.com" }),
    );
    writeFileSync(path.join(gemHome, "antigravity-acp", ".sapbot-token-imported"), "");
    assert.equal(extractAccountIdentityFromDir("antigravity", gemHome).signedIn, true);
    const db = database(dir),
      orchestrator = new SapBotOrchestrator({
        db,
        workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
        routinePollMs: 0,
      });
    cleanups.push(() => orchestrator.dispose());
    db.createProviderAccount({
      priority: 0,
      activate: true,
      providerId: "antigravity",
      label: "agy@example.com",
      email: "agy@example.com",
      authType: "subscription",
      profileDir: gemHome,
    });
    assert.equal(db.listProviderAccounts("antigravity").length, 1);

    const res = await orchestrator.signOutProvider("antigravity");
    assert.equal(res.ok, true);
    assert.equal(db.listProviderAccounts("antigravity").length, 0);
    assert.equal(existsSync(path.join(gemHome, "antigravity-cli", "antigravity-oauth-token")), false);
    assert.equal(existsSync(path.join(gemHome, "antigravity-acp", "antigravity-oauth-token")), false);
    assert.equal(existsSync(path.join(gemHome, "antigravity-acp", ".sapbot-token-imported")), false);
    assert.equal(extractAccountIdentityFromDir("antigravity", gemHome).signedIn, false);
  });
});
