import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import type { Agent } from "@sapbot/contracts";
import { strToU8, zipSync } from "fflate";
import {
  BotLoopGuard,
  BrowserSensitiveValueScrubber,
  buildCardAutofillScript,
  buildMacSeatbeltProfile,
  clearRuntimeSecretValues,
  inspectAndExtractSkillZip,
  inspectShellCommand,
  installSkillZipPackage,
  isProtectedProjectConfigPath,
  normalizeShellWord,
  parseVaultCardDetails,
  redactSecretsFromText,
  registerRuntimeSecretValues,
  runSandboxedBrowserScript,
  SapBotDatabase,
  SapBotOrchestrator,
  validateVaultAutofillTargetUrl,
  verifySkillsLockEntry,
  WorkspaceManager,
} from "./index.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearRuntimeSecretValues();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Security Hardening & Emergency Stop Suite", () => {
  it("redacts registered runtime secrets, encoded variants, and token patterns cleanly", () => {
    registerRuntimeSecretValues(["my-top-secret-password-987"]);
    const raw = [
      "Authorization: Bearer abcdef1234567890",
      "Cookie: session=xyz987secret",
      "https://alice:hunter2pass@example.com/hook?api_key=super_secret_val",
      "OPENAI_API_KEY=sk-proj-1234567890abcdefABCDEF",
      "Literal: my-top-secret-password-987",
      "Encoded: my-top-secret-password-987".replace("my", encodeURIComponent("my")),
      `URI: ${encodeURIComponent("my-top-secret-password-987")}`,
    ].join("\n");

    const redacted = redactSecretsFromText(raw);
    assert.equal(redacted.includes("abcdef1234567890"), false);
    assert.equal(redacted.includes("xyz987secret"), false);
    assert.equal(redacted.includes("hunter2pass"), false);
    assert.equal(redacted.includes("super_secret_val"), false);
    assert.equal(redacted.includes("sk-proj-1234567890"), false);
    assert.equal(redacted.includes("my-top-secret-password-987"), false);
    assert.ok(redacted.includes("[REDACTED]"));
  });

  it("scrubs payment card numbers (spaced/raw), CVCs, and clears tab secrets on navigation", () => {
    const scrubber = new BrowserSensitiveValueScrubber();
    scrubber.registerCardSecret("tab-1", {
      cardNumber: "4111 2222 3333 4444",
      cvc: "842",
      cardHolder: "Alex Owner",
    });

    const dirty = "Paid with 4111-2222-3333-4444 (4111222233334444) code 842 ok";
    const scrubbed = scrubber.scrubText("tab-1", dirty);
    assert.equal(scrubbed.includes("4111"), false);
    assert.equal(scrubbed.includes("842"), false);
    assert.ok(scrubbed.includes("•••• 4444"));
    assert.ok(scrubbed.includes("•••"));

    // Untouched tab does not match CVC whole-word 842
    assert.equal(scrubber.scrubText("tab-2", "code 842 ok"), "code 842 ok");
    scrubber.clearTab("tab-1");
    assert.equal(scrubber.scrubText("tab-1", "code 842 ok"), "code 842 ok");
  });

  it("parses Vault card entries and enforces HTTPS origin + non-GET checks in autofill helpers", () => {
    const insecure = validateVaultAutofillTargetUrl("http://checkout.example.com/pay", {
      itemType: "card",
      username: "Alex",
      password: "4111222233334444",
      domain: "example.com",
    });
    assert.equal(insecure.ok, false);

    const parsed = parseVaultCardDetails({
      itemType: "card",
      username: "Alex Owner",
      password: "4111 2222 3333 4444",
      notes: "exp: 09/29\ncvc: 731",
    });
    assert.ok(parsed);
    assert.equal(parsed.cardNumber, "4111222233334444");
    assert.equal(parsed.expiryCombined, "09/29");
    assert.equal(parsed.expiryYear, "2029");
    assert.equal(parsed.cvc, "731");

    const script = buildCardAutofillScript({
      expectedOrigin: "https://checkout.example.com",
      card: parsed,
    });
    assert.match(script, /window\.location\.origin/);
    assert.match(script, /toLowerCase\(\)\s*===\s*"get"/);
  });

  it("normalizes quoted/ANSI-C obfuscated commands and protects repo configs in sandbox mode", () => {
    assert.equal(normalizeShellWord("e'v'al"), "eval");
    assert.equal(normalizeShellWord("c\\url"), "curl");
    assert.equal(normalizeShellWord("$'\\x72\\x6d'"), "rm");

    const root = makeTempDir("sapbot-ast-guard-");
    const agent: Pick<Agent, "permissionMode" | "workspacePath" | "allowedFolders" | "excludedFolders"> = {
      permissionMode: "workspace-only",
      workspacePath: root,
      allowedFolders: [],
      excludedFolders: [],
    };

    const obfEval = inspectShellCommand(`e'v'al "rm -rf /"`, { agent, sharedRoot: root, cwd: root });
    assert.equal(obfEval.verdict, "blocked");

    const b64Pipe = inspectShellCommand(`echo cm0gLXJm | base64 -d | b'a'sh`, {
      agent,
      sharedRoot: root,
      cwd: root,
    });
    assert.equal(b64Pipe.verdict, "dangerous");

    const tamperClaude = inspectShellCommand(`touch ${path.join(root, ".claude", "settings.json")}`, {
      agent,
      sharedRoot: root,
      cwd: root,
    });
    assert.equal(tamperClaude.verdict, "dangerous");
    assert.equal(isProtectedProjectConfigPath(path.join(root, ".git/hooks/pre-commit"), root), true);
    assert.equal(isProtectedProjectConfigPath(path.join(root, "src/index.ts"), root), false);

    if (process.platform === "darwin") {
      const profile = buildMacSeatbeltProfile({ agent, sharedRoot: root });
      assert.match(profile, /\.claude/);
      assert.match(profile, /\.mcp\.json/);
      assert.match(profile, /skills-lock\.json/);
    }
  });

  it("executes multi-step browser scripts safely inside QuickJS WASM sandbox with secret scrubbing", async () => {
    registerRuntimeSecretValues(["secret-token-quickjs-test"]);
    const calls: string[] = [];

    const res = await runSandboxedBrowserScript(
      `
      log("starting step");
      const snap = await snapshot();
      await click("#submit");
      log("leaked: secret-token-quickjs-test");
      return {
        hasProcess: typeof process !== "undefined",
        snapOk: snap.ok,
        token: "secret-token-quickjs-test",
      };
      `,
      async (step) => {
        calls.push(step.action);
        return { ok: true, action: step.action };
      },
      "tab-qjs-1",
    );

    assert.equal(res.ok, true);
    assert.equal(res.stepCount, 2);
    assert.deepEqual(calls, ["snapshot", "click"]);
    const typedResult = res.result as { hasProcess: boolean; snapOk: boolean; token: string };
    assert.equal(typedResult.hasProcess, false);
    assert.equal(typedResult.snapOk, true);
    assert.equal(typedResult.token, "[REDACTED]");
    assert.equal(
      res.logs.some((line) => line.includes("secret-token-quickjs-test")),
      false,
    );
  });

  it("validates skill zip packages against traversal/symlinks/executables and verifies skills-lock.json", () => {
    const dir = makeTempDir("sapbot-skill-zip-");
    const ws = new WorkspaceManager(dir);

    const validZip = zipSync({
      "my-skill/SKILL.md": strToU8(
        "---\nname: My Skill\ndescription: Clean helper\n---\n\nRun checks safely.\n",
      ),
      "my-skill/references/guide.md": strToU8("# Reference"),
    });
    const inspected = inspectAndExtractSkillZip(validZip);
    assert.equal(inspected.slug, "my-skill");
    assert.equal(inspected.files.length, 2);

    const installed = installSkillZipPackage(ws, null, validZip, "https://example.com/my-skill.zip");
    assert.equal(installed.fileCount, 2);
    assert.equal(existsSync(installed.path), true);

    const lockPath = path.join(ws.sharedSkillsRoot, "skills-lock.json");
    const verified = verifySkillsLockEntry(lockPath, "my-skill", inspected.files);
    assert.equal(verified.valid, true);

    const badTraversal = zipSync({
      "../escape.txt": strToU8("nope"),
    });
    assert.throws(() => inspectAndExtractSkillZip(badTraversal), /traversal/i);

    const badEnv = zipSync({
      "SKILL.md": strToU8("---\nname: Test\n---\nbody"),
      ".env": strToU8("SECRET=1"),
    });
    assert.throws(() => inspectAndExtractSkillZip(badEnv), /secret file/i);
  });

  it("enforces BotLoopGuard hop limits, duplicate suppression, and human reset", () => {
    const guard = new BotLoopGuard({ maxHops: 2, maxEventsPerWindow: 10 });
    assert.equal(guard.checkAndRecordAutomatedTurn("ch-1", "reply A").allowed, true);
    assert.equal(guard.checkAndRecordAutomatedTurn("ch-1", "reply A").allowed, false); // duplicate suppressed
    assert.equal(guard.checkAndRecordAutomatedTurn("ch-1", "reply B").allowed, true);
    assert.equal(guard.checkAndRecordAutomatedTurn("ch-1", "reply C").allowed, false); // exceeds maxHops 2

    guard.recordHumanTurn("ch-1");
    assert.equal(guard.checkAndRecordAutomatedTurn("ch-1", "reply C").allowed, true);
  });

  it("enforces global ESTOP pause and deduplicates agent mailbox by idempotencyKey", async () => {
    const dir = makeTempDir("sapbot-estop-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "ws")),
      mode: "local",
      version: "0.2.5",
      routinePollMs: 0,
    });

    try {
      const agent = orchestrator.createAgent({
        name: "Coder",
        role: "dev",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "You are a helpful coding agent.",
        permissionMode: "workspace-only",
      });

      const m1 = await orchestrator.sendAgentMail({
        toAgentId: agent.id,
        fromAgentId: null,
        fromName: "System",
        subject: "Deploy done",
        body: "First notice",
        attachmentPaths: [],
        autoTriggerTurn: false,
        idempotencyKey: "deploy-key-123",
      });
      const m2 = await orchestrator.sendAgentMail({
        toAgentId: agent.id,
        fromAgentId: null,
        fromName: "System",
        subject: "Deploy done",
        body: "Duplicate retry",
        attachmentPaths: [],
        autoTriggerTurn: false,
        idempotencyKey: "deploy-key-123",
      });
      assert.equal(m1.id, m2.id);
      assert.equal(orchestrator.listAgentMail(agent.id).length, 1);

      const engaged = orchestrator.engageEmergencyStop({
        by: "TestOwner",
        reason: "Unit test freeze",
      });
      assert.equal(engaged.engaged, true);
      assert.ok(engaged.filePath && existsSync(engaged.filePath));
      assert.match(readFileSync(engaged.filePath, "utf8"), /Unit test freeze/);

      await assert.rejects(
        () => orchestrator.sendMessage({ agentId: agent.id, prompt: "hello", attachmentPaths: [] }),
        /Emergency Stop \(ESTOP\) is active/i,
      );

      const released = orchestrator.releaseEmergencyStop({ by: "TestOwner" });
      assert.equal(released.engaged, false);
      assert.equal(existsSync(engaged.filePath), false);
    } finally {
      await orchestrator.dispose();
    }
  });
});
