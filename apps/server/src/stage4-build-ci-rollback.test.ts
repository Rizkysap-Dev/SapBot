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
import { MIGRATIONS } from "../../../packages/core/src/storage/migrations.js";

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
    writeFileSync(path.join(sandboxRoot, "apps/server/dist/transfer-worker.mjs"), "// worker\n");
    writeFileSync(path.join(sandboxRoot, "apps/server/dist/index.mjs"), "// built\n");
    writeFileSync(path.join(sandboxRoot, "package.json"), readFileSync(path.join(REPO_ROOT, "package.json")));
    writeFileSync(
      path.join(sandboxRoot, "apps/server/package.json"),
      readFileSync(path.join(REPO_ROOT, "apps/server/package.json")),
    );
    for (const file of [
      "production-lock.json",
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

    assert.ok(existsSync(path.join(stageOut, "dist/transfer-worker.mjs")));
    assert.ok(existsSync(path.join(stageOut, "Dockerfile")));
    assert.ok(existsSync(path.join(stageOut, ".env.example")));
    assert.ok(existsSync(path.join(stageOut, "docker-compose.yml")));

    const standaloneCompose = readFileSync(path.join(stageOut, "docker-compose.yml"), "utf8");
    assert.ok(standaloneCompose.includes("context: ."));
    assert.ok(standaloneCompose.includes("dockerfile: Dockerfile"));
    assert.ok(!standaloneCompose.includes("context: ../.."));

    const bundleDockerfile = readFileSync(path.join(stageOut, "Dockerfile"), "utf8");
    const lock = JSON.parse(readFileSync(path.join(stageOut, "package-lock.json"), "utf8"));
    assert.deepEqual(lock.packages[""].dependencies, prodPkg.dependencies);
    for (const recipe of [
      bundleDockerfile,
      readFileSync(path.join(REPO_ROOT, "apps/server/Dockerfile"), "utf8"),
    ]) {
      assert.match(recipe, /COPY .*lock.json .*package-lock.json/);
      assert.ok(recipe.includes("npm ci --omit=dev"));
    }
    assert.ok(bundleDockerfile.includes("COPY dist ./apps/server/dist"));
    assert.ok(!bundleDockerfile.includes("COPY packages ./packages"));
  });

  it("enforces full-history secret scans, pinned container deps, compose versioning, and mobile lint restrictions", () => {
    const ciYml = readFileSync(path.join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8");
    const buildYml = readFileSync(path.join(REPO_ROOT, ".github/workflows/build-platforms.yml"), "utf8");
    const bunGlobal = globalThis as unknown as { Bun?: { YAML?: { parse: (s: string) => unknown } } };
    if (bunGlobal.Bun?.YAML?.parse) {
      assert.ok(bunGlobal.Bun.YAML.parse(ciYml), "ci.yml must be valid YAML");
      assert.ok(bunGlobal.Bun.YAML.parse(buildYml), "build-platforms.yml must be valid YAML");
    }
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
    const version = Math.max(...MIGRATIONS.map((m) => m.version));
    assert.ok(checklist.includes(`latest migration (\`v${version}\`)`));
    for (const pipeline of [ciYml, buildYml]) {
      const build = pipeline.indexOf("bun run build");
      assert.ok(build >= 0 && pipeline.indexOf("SAPBOT_REQUIRE_PRELOAD=1") > build);
    }
    assert.ok(buildYml.includes("verify --print-certs"));
    assert.ok(buildYml.includes("needs.build-android.outputs.apk_sha256"));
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

  it("Wave 13E — hardens CI release pipeline, Android keystore signing, notarization JSON check & default updater feed", async () => {
    const buildYml = readFileSync(path.join(REPO_ROOT, ".github/workflows/build-platforms.yml"), "utf8");
    const notarizeSrc = readFileSync(path.join(REPO_ROOT, "apps/desktop/build/notarize.mjs"), "utf8");
    const updaterTabSrc = readFileSync(
      path.join(
        REPO_ROOT,
        "apps/desktop/src/renderer/src/components/settings/personal/ComputerAndUpdatesTab.tsx",
      ),
      "utf8",
    );

    // 13E-1: Android keystore signing + versioned APK output
    assert.ok(buildYml.includes("ANDROID_KEYSTORE_BASE64"));
    assert.ok(buildYml.includes("signingConfigs.release"));
    assert.ok(buildYml.includes(`SapBot-$\{APP_VERSION}-android.apk`));

    // 13E-2: GH_REPO on gh release steps, prerelease handling, macOS APPLE_* unset, and notarytool JSON status
    const ghRepoMatches = buildYml.match(/GH_REPO:\s*\$\{\{\s*github\.repository\s*\}\}/g) ?? [];
    assert.ok(
      ghRepoMatches.length >= 6,
      `Expected GH_REPO on all gh release steps, found ${ghRepoMatches.length}`,
    );
    assert.ok(buildYml.includes("--prerelease --latest=false"));
    assert.ok(buildYml.includes("APPLE_KEYCHAIN_PROFILE APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID"));
    assert.ok(notarizeSrc.includes('"--output-format", "json"'));
    assert.ok(notarizeSrc.includes('parsed?.status !== "Accepted"'));

    // 13E-3: Updater defaults to Rizkysap-Dev/SapBot, supports SAPBOT_UPDATE_REPO=off, and UI handles unavailable status
    const { DEFAULT_UPDATE_REPO_SLUG, checkGitHubReleasesUpdate } = await import(
      "../../../packages/core/src/services/updater-service.js"
    );
    assert.equal(DEFAULT_UPDATE_REPO_SLUG, "Rizkysap-Dev/SapBot");

    const prevEnv = process.env.SAPBOT_UPDATE_REPO;
    try {
      process.env.SAPBOT_UPDATE_REPO = "off";
      const optedOut = await checkGitHubReleasesUpdate({
        currentVersion: "0.7.0",
        track: "Stable",
      });
      assert.equal(optedOut.status, "up-to-date");
    } finally {
      if (prevEnv === undefined) {
        delete process.env.SAPBOT_UPDATE_REPO;
      } else {
        process.env.SAPBOT_UPDATE_REPO = prevEnv;
      }
    }
    assert.ok(updaterTabSrc.includes('res.status === "unavailable"'));
  });

  it("Wave 13E — ensures ARM64 bundle prod-deps, pinned UID/GID 10001, find -H Chrome lock sweep, CLI bundling, Caddy loopback bind, clean asar & strict tag check", () => {
    const dockerfile = readFileSync(path.join(REPO_ROOT, "apps/server/Dockerfile"), "utf8");
    const dockerfileBundle = readFileSync(path.join(REPO_ROOT, "apps/server/Dockerfile.bundle"), "utf8");
    const entrypoint = readFileSync(path.join(REPO_ROOT, "apps/server/desktop/sapbot-entrypoint.sh"), "utf8");
    const compose = readFileSync(path.join(REPO_ROOT, "apps/server/docker-compose.yml"), "utf8");
    const electronBuilder = readFileSync(path.join(REPO_ROOT, "apps/desktop/electron-builder.yml"), "utf8");
    const cliSrc = readFileSync(path.join(REPO_ROOT, "bin/sapbot-cli.mjs"), "utf8");
    const backupPullSrc = readFileSync(path.join(REPO_ROOT, "apps/server/scripts/backup-pull.sh"), "utf8");

    // 13E-4: root overrides forwarded to production manifest & Dockerfile.bundle builds prod-deps inside target arch
    const manifestDir = makeTempDir("sapbot-13e-manifest-");
    const manifestPath = path.join(manifestDir, "package.json");
    const manifestRes = spawnSync(
      "node",
      ["scripts/stage-server-bundle.mjs", "--manifest-out", manifestPath],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    assert.equal(manifestRes.status, 0, manifestRes.stderr);
    const prodPkg = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      overrides?: Record<string, string>;
    };
    assert.ok(prodPkg.overrides?.tar, "Expected root overrides forwarded to server production package.json");
    assert.ok(dockerfileBundle.includes("AS prod-deps"));
    assert.ok(
      dockerfileBundle.includes("COPY --from=prod-deps /prod-server/node_modules ./apps/server/node_modules"),
    );

    // 13E-5: Windows APPDATA, paired endpoint/token, awaited SIGINT abort, and CLI in Dockerfiles
    assert.ok(cliSrc.includes("process.env.APPDATA"));
    assert.ok(cliSrc.includes("resolveBridgeEndpoint"));
    assert.ok(cliSrc.includes("Promise.race([abortReq, waitCap])"));
    assert.ok(dockerfile.includes("COPY bin/sapbot-cli.mjs ./bin/sapbot-cli.mjs"));
    assert.ok(dockerfile.includes("ln -sf /app/bin/sapbot-cli.mjs /usr/local/bin/sapbot-cli"));
    assert.ok(dockerfileBundle.includes("COPY bin/sapbot-cli.mjs ./bin/sapbot-cli.mjs"));
    assert.ok(dockerfileBundle.includes("ln -sf /app/bin/sapbot-cli.mjs /usr/local/bin/sapbot-cli"));

    // 13E-6: backup-pull.sh resolves server entry relative to script and avoids passing passphrase value in docker exec argv
    assert.ok(backupPullSrc.includes('docker exec -e SAPBOT_BACKUP_PASSPHRASE "$CONTAINER_NAME"'));
    assert.ok(!backupPullSrc.includes('SAPBOT_BACKUP_PASSPHRASE="$SAPBOT_BACKUP_PASSPHRASE"'));
    assert.ok(backupPullSrc.includes(`$\{SCRIPT_DIR}/../dist/index.mjs`));

    // 13E-7: pinned UID/GID 10001 and `find -H` for symlinked browser dirs
    assert.ok(dockerfile.includes("groupadd --system --gid 10001 sapbot"));
    assert.ok(dockerfile.includes("useradd --system --uid 10001 --gid 10001"));
    assert.ok(dockerfileBundle.includes("groupadd --system --gid 10001 sapbot"));
    assert.ok(dockerfileBundle.includes("useradd --system --uid 10001 --gid 10001"));
    assert.ok(entrypoint.includes(`find -H "$\{USER_HOME}/.config/chromium"`));

    // 13E-8: Caddy loopback bind default, clean electron-builder asar, and verify-release-tag version constant checks
    assert.ok(compose.includes(`"$\{SAPBOT_BIND_HOST:-127.0.0.1}:80:80"`));
    assert.ok(compose.includes(`"$\{SAPBOT_BIND_HOST:-127.0.0.1}:443:443"`));
    assert.ok(electronBuilder.includes('"!node_modules/@sapbot/**"'));
    assert.ok(electronBuilder.includes('"!node_modules/@types/**"'));

    const sandbox = makeTempDir("sapbot-13e-tag-");
    mkdirSync(path.join(sandbox, "scripts"), { recursive: true });
    mkdirSync(path.join(sandbox, "apps/server/src"), { recursive: true });
    copyFileSync(
      path.join(REPO_ROOT, "scripts/verify-release-tag.mjs"),
      path.join(sandbox, "scripts/verify-release-tag.mjs"),
    );
    writeFileSync(path.join(sandbox, "package.json"), JSON.stringify({ name: "sapbot", version: "1.2.3" }));
    writeFileSync(path.join(sandbox, "CHANGELOG.md"), "# Changelog\n\n## [1.2.3] - 2026-12-17\n");
    writeFileSync(
      path.join(sandbox, "apps/server/src/bootstrap.ts"),
      'export const SERVER_VERSION = "0.0.1";\n',
    );
    const driftRes = spawnSync("node", ["scripts/verify-release-tag.mjs", "--tag", "v1.2.3"], {
      cwd: sandbox,
      encoding: "utf8",
    });
    assert.notEqual(driftRes.status, 0);
    assert.ok(driftRes.stderr.includes("SERVER_VERSION"));
  });
});
