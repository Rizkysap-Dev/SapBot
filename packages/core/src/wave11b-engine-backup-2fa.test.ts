import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { type Agent, AgentRuntimePolicySchema, UnlockBitwardenInputSchema } from "@sapbot/contracts";
import { classifyAcpPermission } from "./providers/acp-driver.js";
import { buildClaudeCliArgs } from "./providers/claude-cli-driver.js";
import { buildCodexExecArgs } from "./providers/codex-cli-driver.js";
import {
  resolveEffectiveReasoningEffort,
  resolveExternalCliToolPolicy,
} from "./providers/mcp-config-helper.js";
import { buildOpenCodePermissionConfig } from "./providers/opencode-cli-driver.js";
import { buildBitwardenCliArgs } from "./services/connectors-manager.js";
import {
  decryptPortableBackupPayload,
  exportFullPortableBackupZipToFile,
  extractZipArchive,
} from "./services/instance-transfer.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: "agent-w11b",
    name: "Wave11B Tester",
    role: "Engineer",
    description: "",
    accent: "sky",
    avatarShape: "bulat",
    providerId: "codex-cli",
    model: "gpt-5",
    preferredAccountId: null,
    reasoningEffort: "high",
    fastMode: false,
    ultrafast: false,
    chatColor: null,
    chatColorLight: null,
    systemPrompt: "Be helpful",
    workspacePath: "/tmp/ws-w11b",
    permissionMode: "turbo",
    executionSandbox: "host",
    computerUse: false,
    allowAutomation: true,
    allowNewChat: true,
    quickAcknowledgement: true,
    busyMessageMode: "default",
    browserProfile: "shared",
    notificationLevel: "default",
    backupModels: [],
    backupModelsAutomatic: true,
    allowedFolders: [],
    excludedFolders: [],
    pinned: false,
    hidden: false,
    muted: false,
    maxTurnsPerHour: 0,
    monthlyBudgetUsd: 0,
    budgetWarnPercent: 80,
    budgetHardStopEnabled: false,
    parentAgentId: null,
    goals: [],
    status: "idle",
    activeThreadId: null,
    customCommand: null,
    runtimePolicy: AgentRuntimePolicySchema.parse({}),
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

describe("Wave 11B — fastMode, CLI runtimePolicy, Bitwarden 2FA & async streaming backup", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("clamps reasoningEffort via resolveEffectiveReasoningEffort when fastMode/ultrafast are enabled", () => {
    assert.equal(
      resolveEffectiveReasoningEffort({ reasoningEffort: "high", fastMode: false, ultrafast: false }),
      "high",
    );
    assert.equal(
      resolveEffectiveReasoningEffort({ reasoningEffort: "high", fastMode: true, ultrafast: false }),
      "low",
    );
    assert.equal(
      resolveEffectiveReasoningEffort({ reasoningEffort: "minimal", fastMode: true, ultrafast: false }),
      "minimal",
    );
    assert.equal(
      resolveEffectiveReasoningEffort({ reasoningEffort: "max", fastMode: true, ultrafast: true }),
      "minimal",
    );
  });

  it("enforces runtimePolicy toolAllowlist/toolDenylist and fastMode across Claude, Codex, OpenCode, and ACP", () => {
    const readOnlyAutonomousAgent = makeAgent({
      permissionMode: "turbo",
      fastMode: true,
      runtimePolicy: AgentRuntimePolicySchema.parse({
        toolAllowlist: ["read_file", "grep_search"],
        toolDenylist: ["run_command"],
      }),
    });

    const policy = resolveExternalCliToolPolicy(readOnlyAutonomousAgent, false);
    assert.deepEqual(policy, {
      allowShell: false,
      allowWeb: false,
      allowWrite: false,
      allowRead: true,
      hasExplicitToolList: true,
    });

    const claude = buildClaudeCliArgs({
      agent: readOnlyAutonomousAgent,
      threadId: "thread-w11b",
      systemPrompt: "sys",
      prompt: "hi",
      history: [],
      attachments: [],
      signal: new AbortController().signal,
    });
    assert.ok(claude.args.includes("--effort"));
    assert.equal(claude.args[claude.args.indexOf("--effort") + 1], "low");
    assert.ok(claude.args.includes("--disallowedTools"));
    const disallowed = claude.args[claude.args.indexOf("--disallowedTools") + 1] ?? "";
    assert.ok(disallowed.includes("Bash"));
    assert.ok(disallowed.includes("Write"));
    assert.ok(!disallowed.includes("Read"));

    const codexArgs = buildCodexExecArgs({
      agent: readOnlyAutonomousAgent,
      threadId: "thread-w11b",
      systemPrompt: "sys",
      prompt: "hi",
      history: [],
      attachments: [],
      signal: new AbortController().signal,
    });
    assert.equal(codexArgs.includes("--dangerously-bypass-approvals-and-sandbox"), false);
    assert.ok(codexArgs.includes("read-only"));
    assert.ok(codexArgs.includes("shell_tool"));
    assert.ok(codexArgs.includes('web_search="disabled"'));
    assert.ok(codexArgs.includes('model_reasoning_effort="low"'));

    const openCodePerm = buildOpenCodePermissionConfig({
      agent: readOnlyAutonomousAgent,
      disableTools: false,
    });
    assert.equal(openCodePerm?.bash, "deny");
    assert.equal(openCodePerm?.write, "deny");
    assert.equal(openCodePerm?.read, "allow");

    assert.equal(
      classifyAcpPermission(
        { kind: "execute", toolName: "bash", rawInput: { command: "rm -rf /tmp/x" } },
        readOnlyAutonomousAgent,
        "/tmp/ws-w11b",
      ),
      "reject",
    );
    assert.equal(
      classifyAcpPermission(
        {
          kind: "read",
          toolName: "read_file",
          locations: [{ path: "/tmp/ws-w11b/README.md" }],
        },
        readOnlyAutonomousAgent,
        "/tmp/ws-w11b",
      ),
      "allow",
    );
  });

  it("validates and builds Bitwarden 2FA CLI args cleanly across Desktop and Mobile schemas", () => {
    const parsed = UnlockBitwardenInputSchema.parse({
      email: "user@example.com",
      password: "master-password",
      twoFactorMethod: "yubikey",
      twoFactorCode: "vvcccccc",
    });
    assert.equal(parsed.twoFactorMethod, "yubikey");

    assert.deepEqual(
      buildBitwardenCliArgs({
        currentStatus: "unauthenticated",
        email: "user@example.com",
        twoFactorMethod: "authenticator",
        twoFactorCode: "123456",
      }),
      [
        "login",
        "user@example.com",
        "--passwordenv",
        "BW_PASSWORD",
        "--method",
        "0",
        "--code",
        "123456",
        "--raw",
      ],
    );
    assert.deepEqual(
      buildBitwardenCliArgs({
        currentStatus: "unauthenticated",
        email: "user@example.com",
        twoFactorMethod: "email",
        twoFactorCode: "654321",
      }),
      [
        "login",
        "user@example.com",
        "--passwordenv",
        "BW_PASSWORD",
        "--method",
        "1",
        "--code",
        "654321",
        "--raw",
      ],
    );
    assert.deepEqual(
      buildBitwardenCliArgs({
        currentStatus: "locked",
        email: "user@example.com",
      }),
      ["unlock", "--passwordenv", "BW_PASSWORD", "--raw"],
    );
  });

  it("exports encrypted and unencrypted portable backups via async streaming pipeline with full ZIP round-trip", async () => {
    const dir = makeTempDir("sapbot-w11b-backup-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const wsRoot = path.join(dir, "workspace");
    const ws = new WorkspaceManager(wsRoot);
    writeFileSync(path.join(ws.sharedRoot, "report.md"), "# Streamed Backup\n\nAll good!\n", "utf8");

    try {
      const plain = await exportFullPortableBackupZipToFile({
        db,
        workspaceManager: ws,
        environmentId: "env-w11b",
        name: "Wave11B",
        mode: "vps",
        version: "0.6.2",
      });
      const plainBuf = readFileSync(plain.filePath);
      assert.equal(plainBuf.byteLength, plain.byteLength);
      const plainEntries = extractZipArchive(plainBuf);
      assert.ok(plainEntries.has("manifest.json"));
      assert.ok(plainEntries.has("sapbot.db"));
      assert.ok(plainEntries.has("sapbot.db.vault-key"));
      assert.equal(
        plainEntries.get("workspace/Shared/report.md")?.toString("utf8"),
        "# Streamed Backup\n\nAll good!\n",
      );
      plain.cleanup();
      assert.equal(existsSync(plain.filePath), false);

      const encrypted = await exportFullPortableBackupZipToFile({
        db,
        workspaceManager: ws,
        environmentId: "env-w11b",
        name: "Wave11B",
        mode: "vps",
        version: "0.6.2",
        passphrase: "StrongBackupPassword123!",
      });
      const encOuterBuf = readFileSync(encrypted.filePath);
      const encOuterEntries = extractZipArchive(encOuterBuf);
      assert.ok(encOuterEntries.has("manifest.json"));
      const backupEncBuf = encOuterEntries.get("backup.enc");
      assert.ok(backupEncBuf);
      const innerBuf = decryptPortableBackupPayload(backupEncBuf, "StrongBackupPassword123!");
      const innerEntries = extractZipArchive(innerBuf);
      assert.equal(
        innerEntries.get("workspace/Shared/report.md")?.toString("utf8"),
        "# Streamed Backup\n\nAll good!\n",
      );
      encrypted.cleanup();
      assert.equal(existsSync(encrypted.filePath), false);
    } finally {
      db.close();
    }
  });
});
