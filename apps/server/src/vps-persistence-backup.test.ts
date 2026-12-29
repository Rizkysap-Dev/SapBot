import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const SERVER_ROOT = path.resolve(import.meta.dirname, "..");

describe("VPS Docker persistence and backup scripts", () => {
  it("persists CLI home files and fails fast when the data directory is not writable", () => {
    const entrypoint = readFileSync(path.join(SERVER_ROOT, "desktop/sapbot-entrypoint.sh"), "utf8");
    const dockerfile = readFileSync(path.join(SERVER_ROOT, "Dockerfile"), "utf8");
    const bundle = readFileSync(path.join(SERVER_ROOT, "Dockerfile.bundle"), "utf8");
    const compose = readFileSync(path.join(SERVER_ROOT, "docker-compose.yml"), "utf8");

    for (const snippet of [
      "chown -R 10001:10001",
      "PLAYWRIGHT_BROWSERS_PATH",
      ".claude.json",
      ".gitconfig",
      ".git-credentials",
      ".npmrc",
      ".local/share/opencode",
      ".config/github-copilot",
      ".ssh",
      ".gnupg",
      "--drill-backup",
    ]) {
      assert.ok(entrypoint.includes(snippet), `entrypoint should persist or handle ${snippet}`);
    }
    assert.ok(dockerfile.includes("PLAYWRIGHT_BROWSERS_PATH=/data/sapbot/.cache/ms-playwright"));
    assert.ok(bundle.includes("PLAYWRIGHT_BROWSERS_PATH=/data/sapbot/.cache/ms-playwright"));
    assert.ok(compose.includes("stop_grace_period: 20s"));
  });

  it("includes provider auth, GitHub CLI config, and plugins in backup and restore scripts", () => {
    const pull = readFileSync(path.join(SERVER_ROOT, "scripts/backup-pull.sh"), "utf8");
    const restore = readFileSync(path.join(SERVER_ROOT, "scripts/backup-restore.sh"), "utf8");
    for (const snippet of ["provider-accounts", "provider-auth-confirmed", ".config/gh", "plugins"]) {
      assert.ok(pull.includes(snippet), `backup-pull should include ${snippet}`);
      assert.ok(restore.includes(snippet), `backup-restore should include ${snippet}`);
    }
    assert.ok(restore.includes("docker stop"));
    assert.ok(restore.includes("chown -R 10001:10001"));
    assert.ok(restore.includes("--import-backup"));
    assert.ok(restore.includes("assert_safe_tar"));
  });
});
