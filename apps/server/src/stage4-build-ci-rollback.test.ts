import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";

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
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Stage 4 — Build, CI/CD, Docker, Release & Rollback Hardening", () => {
  it("verify-release-tag.mjs validates tag against root + workspace versions and CHANGELOG.md", () => {
    const rootPkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
      version: string;
    };
    const passRes = spawnSync("node", ["scripts/verify-release-tag.mjs", "--tag", `v${rootPkg.version}`], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(passRes.status, 0, passRes.stderr);
    assert.ok(passRes.stdout.includes("PASS:"));

    const badTag = spawnSync("node", ["scripts/verify-release-tag.mjs", "--tag", "v99.99.99"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.notEqual(badTag.status, 0);
    assert.ok(badTag.stderr.includes("does not match root package.json version"));

    const sandbox = makeTempDir("sapbot-tag-check-");
    mkdirSync(path.join(sandbox, "scripts"), { recursive: true });
    copyFileSync(
      path.join(REPO_ROOT, "scripts/verify-release-tag.mjs"),
      path.join(sandbox, "scripts/verify-release-tag.mjs"),
    );
    writeFileSync(path.join(sandbox, "package.json"), JSON.stringify({ name: "sapbot", version: "1.2.3" }));
    writeFileSync(path.join(sandbox, "CHANGELOG.md"), "# Changelog\n\n## [Unreleased]\n");
    const missingChangelog = spawnSync("node", ["scripts/verify-release-tag.mjs", "--tag", "v1.2.3"], {
      cwd: sandbox,
      encoding: "utf8",
    });
    assert.notEqual(missingChangelog.status, 0);
    assert.ok(missingChangelog.stderr.includes("does not contain a heading section"));
  });

  it("stage-server-bundle.mjs resolves production deps and generates standalone bundle artifacts", () => {
    const manifestDir = makeTempDir("sapbot-prod-manifest-");
    const manifestPath = path.join(manifestDir, "package.json");
    const manifestRes = spawnSync(
      "node",
      ["scripts/stage-server-bundle.mjs", "--manifest-out", manifestPath],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    assert.equal(manifestRes.status, 0, manifestRes.stderr);

    const prodPkg = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: unknown;
    };
    assert.equal(prodPkg.devDependencies, undefined);
    assert.ok(prodPkg.dependencies);
    assert.equal(prodPkg.dependencies["@sapbot/contracts"], undefined);
    assert.equal(prodPkg.dependencies["@sapbot/core"], undefined);
    for (const [dep, ver] of Object.entries(prodPkg.dependencies)) {
      assert.notEqual(ver, "catalog:", `Expected resolved version for ${dep}`);
    }

    const sandboxRoot = makeTempDir("sapbot-bundle-stage-");
    const stageOut = path.join(sandboxRoot, "out/sapbot-server");
    mkdirSync(path.join(sandboxRoot, "scripts"), { recursive: true });
    mkdirSync(path.join(sandboxRoot, "apps/server/dist"), { recursive: true });
    mkdirSync(path.join(sandboxRoot, "apps/server/desktop"), { recursive: true });
    mkdirSync(path.join(sandboxRoot, "apps/server/scripts"), { recursive: true });
    copyFileSync(
      path.join(REPO_ROOT, "scripts/stage-server-bundle.mjs"),
      path.join(sandboxRoot, "scripts/stage-server-bundle.mjs"),
    );
    writeFileSync(path.join(sandboxRoot, "apps/server/dist/index.mjs"), "// built\n");
    writeFileSync(path.join(sandboxRoot, "package.json"), readFileSync(path.join(REPO_ROOT, "package.json")));
    writeFileSync(
      path.join(sandboxRoot, "apps/server/package.json"),
      readFileSync(path.join(REPO_ROOT, "apps/server/package.json")),
    );
    for (const file of [
      "Dockerfile.bundle",
      "docker-compose.yml",
      "Caddyfile",
      ".env.example",
      "README.md",
    ]) {
      copyFileSync(path.join(REPO_ROOT, "apps/server", file), path.join(sandboxRoot, "apps/server", file));
    }
    copyFileSync(
      path.join(REPO_ROOT, "apps/server/desktop/sapbot-entrypoint.sh"),
      path.join(sandboxRoot, "apps/server/desktop/sapbot-entrypoint.sh"),
    );
    copyFileSync(
      path.join(REPO_ROOT, "apps/server/scripts/backup-pull.sh"),
      path.join(sandboxRoot, "apps/server/scripts/backup-pull.sh"),
    );

    const stageRes = spawnSync("node", ["scripts/stage-server-bundle.mjs", "--stage-dir", stageOut], {
      cwd: sandboxRoot,
      encoding: "utf8",
    });
    assert.equal(stageRes.status, 0, stageRes.stderr);

    assert.ok(existsSync(path.join(stageOut, "Dockerfile")));
    assert.ok(existsSync(path.join(stageOut, ".env.example")));
    assert.ok(existsSync(path.join(stageOut, "docker-compose.yml")));

    const standaloneCompose = readFileSync(path.join(stageOut, "docker-compose.yml"), "utf8");
    assert.ok(standaloneCompose.includes("context: ."));
    assert.ok(standaloneCompose.includes("dockerfile: Dockerfile"));
    assert.ok(!standaloneCompose.includes("context: ../.."));

    const bundleDockerfile = readFileSync(path.join(stageOut, "Dockerfile"), "utf8");
    assert.ok(bundleDockerfile.includes("COPY dist ./apps/server/dist"));
    assert.ok(!bundleDockerfile.includes("COPY packages ./packages"));
  });

  it("enforces full-history secret scans, pinned container deps, compose versioning, and mobile lint restrictions", () => {
    const ciYml = readFileSync(path.join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    const buildYml = readFileSync(path.join(REPO_ROOT, ".github/workflows/build-platforms.yml"), "utf8");
    const dockerfile = readFileSync(path.join(REPO_ROOT, "apps/server/Dockerfile"), "utf8");
    const compose = readFileSync(path.join(REPO_ROOT, "apps/server/docker-compose.yml"), "utf8");
    const biome = readFileSync(path.join(REPO_ROOT, "biome.json"), "utf8");
    const checklist = readFileSync(path.join(REPO_ROOT, "docs/release-checklist.md"), "utf8");

    assert.ok(ciYml.includes("fetch-depth: 0"));
    assert.ok(buildYml.includes("fetch-depth: 0"));
    assert.ok(buildYml.includes("bun run audit:deps"));
    assert.ok(buildYml.includes("verify-release-tag.mjs"));
    assert.ok(buildYml.includes("stage-server-bundle.mjs"));
    assert.match(
      buildYml,
      /build-windows:[\s\S]*runs-on:\s*windows-latest[\s\S]*- name: Build Windows installer\s*\n\s*shell:\s*bash/,
    );

    assert.ok(dockerfile.includes("AS prod-deps"));
    assert.ok(!dockerfile.includes("COPY --from=builder /app/node_modules"));
    assert.ok(
      dockerfile.includes(
        "ghcr.io/astral-sh/uv:0.6.14@sha256:3362a526af7eca2fcd8604e6a07e873fb6e4286d8837cb753503558ce1213664",
      ),
    );
    assert.ok(dockerfile.includes("GH_CLI_VERSION=2.106.1"));

    assert.ok(compose.includes("SAPBOT_IMAGE_TAG"));
    assert.ok(biome.includes("apps/mobile/**"));
    assert.ok(checklist.includes("v23"));
    assert.ok(checklist.includes("forward-only"));
  });

  it("bin/sapbot-cli.mjs advertises estop in --help output", () => {
    const cli = spawnSync("node", ["bin/sapbot-cli.mjs", "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    assert.equal(cli.status, 0);
    assert.ok(cli.stdout.includes("sapbot-cli estop [status|on [reason]|off]"));
  });

  it("shell scripts pass bash -n syntax checks", () => {
    for (const script of [
      "scripts/install-mac.sh",
      "scripts/verify-release.sh",
      "apps/server/scripts/backup-pull.sh",
    ]) {
      const check = spawnSync("bash", ["-n", script], { cwd: REPO_ROOT, encoding: "utf8" });
      assert.equal(check.status, 0, `${script} failed bash -n: ${check.stderr}`);
    }
  });

  it("backup-pull.sh generates and verifies .sha256 manifest and prunes matching checksum files", () => {
    const sandbox = makeTempDir("sapbot-backup-pull-");
    const mockBin = path.join(sandbox, "bin");
    const dataDir = path.join(sandbox, "data");
    const backupDir = path.join(sandbox, "backups");
    mkdirSync(mockBin, { recursive: true });
    mkdirSync(path.join(dataDir, "SapBot"), { recursive: true });
    mkdirSync(backupDir, { recursive: true });
    writeFileSync(path.join(dataDir, "SapBot/note.txt"), "hello\n");

    // Pre-create an older backup that should be pruned when KEEP=1
    writeFileSync(path.join(backupDir, "sapbot-backup-20200101-000000Z.db"), "old-db");
    writeFileSync(path.join(backupDir, "sapbot-backup-20200101-000000Z.db.sha256"), "old-sha");
    writeFileSync(path.join(backupDir, "sapbot-backup-20200101-000000Z.db.vault-key"), "old-key");

    writeFileSync(
      path.join(mockBin, "node"),
      `#!/usr/bin/env bash
if [ "$2" = "--export-backup" ]; then
  printf 'sqlite-dummy-bytes' > "$3"
  printf 'vault-key-dummy' > "$3.vault-key"
  exit 0
fi
exit 1
`,
    );
    chmodSync(path.join(mockBin, "node"), 0o755);

    // Mask docker so backup-pull exercises local non-docker path deterministically
    writeFileSync(path.join(mockBin, "docker"), "#!/usr/bin/env bash\nexit 1\n");
    chmodSync(path.join(mockBin, "docker"), 0o755);

    const res = spawnSync("bash", [path.join(REPO_ROOT, "apps/server/scripts/backup-pull.sh")], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PATH: `${mockBin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        SAPBOT_BACKUP_DIR: backupDir,
        SAPBOT_BACKUP_KEEP: "1",
        SAPBOT_DATA_DIR: dataDir,
      },
      encoding: "utf8",
    });

    assert.equal(res.status, 0, res.stderr);
    assert.ok(res.stdout.includes("Saved and verified portable backup"));
    assert.equal(existsSync(path.join(backupDir, "sapbot-backup-20200101-000000Z.db")), false);
    assert.equal(existsSync(path.join(backupDir, "sapbot-backup-20200101-000000Z.db.sha256")), false);
  });

  it("install-mac.sh restores prior SapBot.app bundle when post-install launch check fails", () => {
    const sandbox = makeTempDir("sapbot-mac-rollback-");
    const fakeRepo = path.join(sandbox, "repo");
    const mockBin = path.join(sandbox, "bin");
    const installDest = path.join(sandbox, "Applications/SapBot.app");

    mkdirSync(path.join(fakeRepo, "scripts"), { recursive: true });
    mkdirSync(path.join(fakeRepo, "apps/desktop/build"), { recursive: true });
    mkdirSync(path.join(fakeRepo, "apps/desktop/release/mac-arm64/SapBot.app/Contents/MacOS"), {
      recursive: true,
    });
    mkdirSync(path.join(installDest, "Contents/MacOS"), { recursive: true });
    mkdirSync(mockBin, { recursive: true });

    copyFileSync(
      path.join(REPO_ROOT, "scripts/install-mac.sh"),
      path.join(fakeRepo, "scripts/install-mac.sh"),
    );
    writeFileSync(path.join(fakeRepo, "apps/desktop/build/entitlements.mac.plist"), "<plist/>\n");
    writeFileSync(path.join(fakeRepo, "apps/desktop/release/mac-arm64/SapBot.app/marker.txt"), "new-v0.3.7");
    writeFileSync(path.join(installDest, "marker.txt"), "old-v0.3.6");

    const mocks: Record<string, string> = {
      uname: `#!/usr/bin/env bash
if [ "$1" = "-m" ]; then echo "arm64"; else echo "Darwin"; fi`,
      security: "#!/usr/bin/env bash\nexit 0\n",
      codesign: "#!/usr/bin/env bash\nexit 0\n",
      file: "#!/usr/bin/env bash\necho 'empty'\n",
      ditto: `#!/usr/bin/env bash
mkdir -p "$(dirname "$2")"
cp -R "$1" "$2"`,
      pgrep: "#!/usr/bin/env bash\nexit 1\n",
      open: "#!/usr/bin/env bash\nexit 0\n",
      osascript: "#!/usr/bin/env bash\nexit 0\n",
      sleep: "#!/usr/bin/env bash\nexit 0\n",
    };
    for (const [cmd, script] of Object.entries(mocks)) {
      const p = path.join(mockBin, cmd);
      writeFileSync(p, script);
      chmodSync(p, 0o755);
    }

    const res = spawnSync("bash", [path.join(fakeRepo, "scripts/install-mac.sh"), "--skip-pack"], {
      cwd: fakeRepo,
      env: {
        ...process.env,
        PATH: `${mockBin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        SAPBOT_INSTALL_DEST: installDest,
      },
      encoding: "utf8",
    });

    assert.notEqual(res.status, 0);
    assert.ok(res.stderr.includes("Restoring previous"));
    assert.equal(readFileSync(path.join(installDest, "marker.txt"), "utf8"), "old-v0.3.6");
  });
});
