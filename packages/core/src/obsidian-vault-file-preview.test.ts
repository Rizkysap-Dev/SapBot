import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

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

describe("Obsidian / SapBrain knowledge vault file preview resolution", () => {
  it("allows read-only preview of configured Obsidian vault files by absolute, relative, nested, and extensionless paths", () => {
    const root = makeTempDir("sapbot-vault-preview-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "SapBot"));
    const vaultDir = path.join(root, "obsidian-vault");
    const inboxDir = path.join(vaultDir, "Inbox");
    const allowedDir = path.join(root, "extra-docs");
    const allowedNestedDir = path.join(allowedDir, "notes");
    mkdirSync(inboxDir, { recursive: true });
    mkdirSync(allowedNestedDir, { recursive: true });

    writeFileSync(path.join(vaultDir, "ABOUT_OWNER.md"), "# Owner Profile\nGlobal user.\n");
    writeFileSync(path.join(vaultDir, "DECISION_LOG.md"), "# Decision Log\nD01 approved.\n");
    writeFileSync(path.join(inboxDir, "PROPOSAL-2026-12-29.md"), "# Proposal\nPending review.\n");
    writeFileSync(path.join(allowedNestedDir, "ALLOWED_NOTE.md"), "# Allowed Note\nReadable.\n");

    db.saveKnowledgeSyncConfig({
      ...db.getKnowledgeSyncConfig(),
      obsidianVaultPath: vaultDir,
    });

    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });
    const agent = orch.createAgent({
      name: "Chief of Staff",
      role: "Assistant",
      accent: "emerald",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "Assist the user.",
      permissionMode: "workspace-only",
    });
    orch.updateAgent({ id: agent.id, allowedFolders: [allowedDir] });

    try {
      // 1. Absolute path inside configured vault
      const absPreview = orch.readFilePreview(agent.id, path.join(vaultDir, "ABOUT_OWNER.md"));
      assert.equal(absPreview.isBinary, false);
      assert.match(absPreview.content, /Owner Profile/);

      // 2. Extensionless absolute path inside configured vault
      const absNoExtPreview = orch.readFilePreview(agent.id, path.join(vaultDir, "DECISION_LOG"));
      assert.match(absNoExtPreview.content, /D01 approved/);

      // 3. Bare filename and extensionless note name
      const barePreview = orch.readFilePreview(agent.id, "ABOUT_OWNER.md");
      assert.match(barePreview.content, /Global user/);

      const wikilinkPreview = orch.readFilePreview(agent.id, "DECISION_LOG");
      assert.match(wikilinkPreview.content, /Decision Log/);

      // 4. Vault-prefixed relative path & nested Inbox note (bare and relative)
      const prefixedPreview = orch.readFilePreview(agent.id, "obsidian-vault/ABOUT_OWNER.md");
      assert.match(prefixedPreview.content, /Owner Profile/);

      const nestedRelPreview = orch.readFilePreview(agent.id, "Inbox/PROPOSAL-2026-12-29.md");
      assert.match(nestedRelPreview.content, /Pending review/);

      const nestedBarePreview = orch.readFilePreview(agent.id, "PROPOSAL-2026-12-29.md");
      assert.match(nestedBarePreview.content, /Pending review/);

      // 5. Bare filename inside agent.allowedFolders nested subfolder
      const allowedBarePreview = orch.readFilePreview(agent.id, "ALLOWED_NOTE.md");
      assert.match(allowedBarePreview.content, /Readable/);
    } finally {
      orch.dispose();
      db.close();
    }
  });

  it("blocks .git, .env, traversal, symlink escapes, and unconfigured external directories", () => {
    const root = makeTempDir("sapbot-vault-security-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "SapBot"));
    const vaultDir = path.join(root, "obsidian-vault");
    const vaultGitDir = path.join(vaultDir, ".git");
    const outsideDir = path.join(root, "outside");
    mkdirSync(vaultGitDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });

    const outsideSecret = path.join(outsideDir, "secret.md");
    writeFileSync(outsideSecret, "TOP SECRET\n");
    writeFileSync(path.join(vaultGitDir, "config"), '[remote "origin"]\nurl = https://token@example.com\n');
    writeFileSync(path.join(vaultDir, ".env"), "API_KEY=secret\n");
    symlinkSync(outsideSecret, path.join(vaultDir, "escape-link.md"));
    symlinkSync(path.join(vaultGitDir, "config"), path.join(vaultDir, "git-link.md"));

    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });
    const agent = orch.createAgent({
      name: "Security Test Agent",
      role: "Tester",
      accent: "sky",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "Test security.",
      permissionMode: "workspace-only",
    });

    try {
      // Unconfigured vault path must still be rejected
      assert.throws(
        () => orch.readFilePreview(agent.id, path.join(vaultDir, "ABOUT_OWNER.md")),
        /escapes workspace root/i,
      );

      // Now configure obsidianVaultPath
      db.saveKnowledgeSyncConfig({
        ...db.getKnowledgeSyncConfig(),
        obsidianVaultPath: vaultDir,
      });

      // Sensitive files inside vault must stay blocked
      assert.throws(() => orch.readFilePreview(agent.id, path.join(vaultGitDir, "config")), /protected/i);
      assert.throws(() => orch.readFilePreview(agent.id, ".git/config"), /protected/i);
      assert.throws(() => orch.readFilePreview(agent.id, "obsidian-vault/.git/config"), /protected/i);
      assert.throws(() => orch.readFilePreview(agent.id, path.join(vaultDir, ".env")), /protected/i);
      assert.throws(() => orch.readFilePreview(agent.id, "git-link.md"), /protected/i);

      // Symlink escape and path traversal must stay blocked
      assert.throws(
        () => orch.readFilePreview(agent.id, path.join(vaultDir, "escape-link.md")),
        /escapes workspace root/i,
      );
      assert.throws(() => orch.readFilePreview(agent.id, "escape-link.md"), /escapes workspace root/i);
      assert.throws(() => orch.readFilePreview(agent.id, outsideSecret), /escapes workspace root/i);
      assert.throws(
        () => orch.readFilePreview(agent.id, "../../outside/secret.md"),
        /escapes workspace root/i,
      );
    } finally {
      orch.dispose();
      db.close();
    }
  });
});
