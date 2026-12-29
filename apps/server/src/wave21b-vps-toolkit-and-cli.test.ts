import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  parseServerCliAction,
  readServerPairingSnapshot,
  renderPairingTerminalQr,
  resolveServerConfig,
  startSapBotServer,
} from "./bootstrap.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const CLI_PATH = path.join(REPO_ROOT, "bin/sapbot-cli.mjs");
const SCRIPTS_DIR = path.join(REPO_ROOT, "apps/server/scripts");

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

describe("Wave 21B — VPS Fresh-Start Toolkit, Slim Docker + Terminal QR Pairing & Upgraded sapbot-cli", () => {
  it("caps each desktop daemon log at one MiB and keeps draining output", () => {
    if (process.platform === "win32") return;
    const script = readFileSync(path.join(REPO_ROOT, "apps/server/desktop/sapbot-entrypoint.sh"), "utf8");
    for (const name of ["xvfb", "openbox", "pcmanfm", "tint2"]) {
      assert.ok(script.includes(`| capture_daemon_log /tmp/${name}.log`));
    }
    const capture = script.match(/capture_daemon_log\(\) \{[\s\S]*?\n {2}\}/)?.[0];
    assert.ok(capture);
    const log = path.join(makeTempDir("sapbot-log-"), "desktop.log");
    const result = spawnSync("sh", ["-c", `${capture}\ncapture_daemon_log "$1"`, "sh", log], {
      input: Buffer.alloc(3 * 1024 * 1024, 65),
      timeout: 5000,
    });
    assert.equal(result.status, 0);
    assert.equal(result.error, undefined);
    assert.equal(readFileSync(log).byteLength, 1_048_576);
  });

  it("21B-1: emits top-level pairingToken and renders a scannable terminal QR code for --print-pairing", async () => {
    assert.deepEqual(parseServerCliAction(["--print-pairing", "--json"]), {
      kind: "print-pairing",
      jsonOnly: true,
    });

    const dataDir = makeTempDir("sapbot-wave21b-pair-");
    const cfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dataDir,
      SAPBOT_BRIDGE_HOST: "127.0.0.1",
      SAPBOT_BRIDGE_PORT: "4820",
      SAPBOT_COMPUTER_NAME: "Wave21B VPS",
    });

    const pairing = readServerPairingSnapshot(cfg);
    assert.ok(pairing.pairingToken.length >= 32, "pairingToken should be exposed at top level");
    assert.ok(
      pairing.pairingUrl.includes(`#token=${pairing.pairingToken}`),
      "pairingUrl fragment should embed the exact pairingToken",
    );

    const qr = await renderPairingTerminalQr(pairing.pairingUrl);
    const lines = qr.trim().split("\n");
    assert.ok(lines.length >= 12, "Terminal QR should span multiple rows");
    assert.ok(/[▀▄█ ]/.test(qr), "Terminal QR should contain Unicode half-block modules");
  });

  it("21B-2: slims amd64 Dockerfiles (no duplicate Chromium) and bypasses Xvfb desktop stack for one-off CLI flags", () => {
    const dockerfile = readFileSync(path.join(REPO_ROOT, "apps/server/Dockerfile"), "utf8");
    const dockerfileBundle = readFileSync(path.join(REPO_ROOT, "apps/server/Dockerfile.bundle"), "utf8");
    const entrypoint = readFileSync(path.join(REPO_ROOT, "apps/server/desktop/sapbot-entrypoint.sh"), "utf8");

    for (const [label, src] of [
      ["Dockerfile", dockerfile],
      ["Dockerfile.bundle", dockerfileBundle],
    ] as const) {
      assert.ok(
        !/tini \\\n\s+chromium \\/.test(src),
        `${label} should not unconditionally install Debian chromium alongside google-chrome-stable on amd64`,
      );
      assert.ok(
        src.includes("google-chrome-stable") &&
          src.includes("else \\\n       apt-get install -y --no-install-recommends chromium;"),
        `${label} should install google-chrome-stable on amd64 and chromium only on non-amd64`,
      );
    }

    assert.ok(entrypoint.includes('IS_ONE_OFF_CLI="1"'));
    assert.ok(
      entrypoint.includes(
        "--print-pairing|--export-backup|--import-backup|--drill-backup|--help|-h|--version|-v",
      ),
    );
    assert.ok(entrypoint.includes("IS_ONE_OFF_CLI") && entrypoint.includes('!= "1"'));
  });

  it("21B-3: validates VPS scripts with bash -n and detects .env bind/domain mismatches in vps-doctor.sh", () => {
    for (const scriptName of ["backup-pull.sh", "backup-restore.sh", "vps-doctor.sh"]) {
      const scriptPath = path.join(SCRIPTS_DIR, scriptName);
      assert.ok(existsSync(scriptPath), `${scriptName} should exist`);
      const check = spawnSync("bash", ["-n", scriptPath], { encoding: "utf8" });
      assert.equal(check.status, 0, `${scriptName} failed bash -n: ${check.stderr}`);
    }

    const tmpDir = makeTempDir("sapbot-wave21b-doctor-");
    const envPath = path.join(tmpDir, ".env");
    writeFileSync(
      envPath,
      [
        "SAPBOT_PUBLIC_URL=https://bot.sapdev.dev",
        "SAPBOT_BIND_HOST=127.0.0.1",
        "SAPBOT_DOMAIN=wrong.example.com",
        "SAPBOT_TRUST_PROXY=false",
      ].join("\n"),
      "utf8",
    );

    const doctor = spawnSync(
      "bash",
      [path.join(SCRIPTS_DIR, "vps-doctor.sh"), "--env-file", envPath, "--data-dir", tmpDir, "--json"],
      { encoding: "utf8" },
    );
    assert.equal(doctor.status, 0, doctor.stderr);
    const report = JSON.parse(doctor.stdout) as {
      ok: boolean;
      warn: number;
      checks: Array<{ id: string; status: string; message: string }>;
    };
    assert.equal(report.ok, true);
    assert.ok(report.warn >= 3);
    assert.ok(report.checks.some((c) => c.id === "env.bind_mismatch" && c.status === "warn"));
    assert.ok(report.checks.some((c) => c.id === "env.domain_mismatch" && c.status === "warn"));
    assert.ok(report.checks.some((c) => c.id === "env.trust_proxy" && c.status === "warn"));
    for (const domain of ["bot.example.com", ":80"]) {
      writeFileSync(
        envPath,
        `SAPBOT_CLOUDFLARED=1\nSAPBOT_PUBLIC_URL=https://bot.example.com\nSAPBOT_DOMAIN=${domain}\n`,
      );
      const checks = JSON.parse(
        spawnSync(
          "bash",
          [path.join(SCRIPTS_DIR, "vps-doctor.sh"), "--env-file", envPath, "--data-dir", tmpDir, "--json"],
          { encoding: "utf8" },
        ).stdout,
      ).checks as typeof report.checks;
      assert.equal(
        checks.find((c) => c.id === "env.cloudflared_tls")?.status,
        domain === ":80" ? "pass" : "warn",
      );
      assert.ok(!checks.some((c) => c.id === "env.bind_mismatch" || c.id === "env.domain_mismatch"));
    }
  });

  it("21B-4: supports profiles, login, doctor, --version, --format, stdin piping, and v0.8 commands in sapbot-cli.mjs", async () => {
    const cliDir = makeTempDir("sapbot-wave21b-cli-");
    const cfgPath = path.join(cliDir, "config.json");
    const baseEnv = {
      ...process.env,
      SAPBOT_CLI_CONFIG: cfgPath,
      SAPBOT_BRIDGE_URL: "",
      SAPBOT_BRIDGE_TOKEN: "",
      SAPBOT_BRIDGE_PORT: "",
      SAPBOT_DB_PATH: "",
      SAPBOT_DATA_DIR: "",
    };

    const runCli = (
      args: string[],
      input?: string,
    ): Promise<{ status: number | null; stdout: string; stderr: string }> =>
      new Promise((resolve, reject) => {
        const child = spawn("node", [CLI_PATH, ...args], {
          env: baseEnv,
          stdio: ["pipe", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => {
          stdout += String(chunk);
        });
        child.stderr.on("data", (chunk) => {
          stderr += String(chunk);
        });
        child.on("error", reject);
        child.on("close", (code) => resolve({ status: code, stdout, stderr }));
        if (input !== undefined) {
          child.stdin.write(input);
        }
        child.stdin.end();
      });

    // --version
    const ver = await runCli(["--version"]);
    assert.equal(ver.status, 0, ver.stderr);
    assert.match(ver.stdout.trim(), /^sapbot-cli \d+\.\d+\.\d+$/);

    // host add / list / use / remove
    const addRes = await runCli([
      "host",
      "add",
      "staging",
      "https://staging.example.com",
      "--token",
      "tok_stage",
    ]);
    assert.equal(addRes.status, 0, addRes.stderr);
    assert.equal(JSON.parse(addRes.stdout).active, true);

    const listTable = await runCli(["--format", "table", "host", "list"]);
    assert.equal(listTable.status, 0, listTable.stderr);
    assert.ok(
      listTable.stdout.includes("staging") && listTable.stdout.includes("https://staging.example.com"),
    );

    // Spin up live SapBot server and test login via pairingUrl + doctor + v0.8 commands + stdin piping
    const serverDataDir = makeTempDir("sapbot-wave21b-srv-");
    const serverCfg = resolveServerConfig({
      SAPBOT_DATA_DIR: serverDataDir,
      SAPBOT_BRIDGE_HOST: "127.0.0.1",
      SAPBOT_BRIDGE_PORT: "0",
      SAPBOT_COMPUTER_NAME: "CLI Test Server",
    });
    const server = await startSapBotServer({ ...serverCfg, routinePollMs: 0 });
    try {
      const info = await server.bridge.getInfo();
      const pairing = readServerPairingSnapshot({ ...serverCfg, port: info.port });
      const localPairUrl = pairing.pairingUrl.replace(
        /url=[^&#]+/,
        `url=${encodeURIComponent(`http://127.0.0.1:${info.port}`)}`,
      );

      const loginRes = await runCli(["login", localPairUrl, "--name", "local-test"]);
      assert.equal(loginRes.status, 0, loginRes.stderr);
      const loginJson = JSON.parse(loginRes.stdout);
      assert.equal(loginJson.ok, true);
      assert.equal(loginJson.profile, "local-test");
      assert.equal(loginJson.verified, true);

      const doctorRes = await runCli(["doctor", "--profile", "local-test"]);
      assert.equal(doctorRes.status, 0, doctorRes.stderr);
      const doctorJson = JSON.parse(doctorRes.stdout);
      assert.equal(doctorJson.ok, true);
      assert.ok(
        doctorJson.checks.some(
          (c: { id: string; status: string }) => c.id === "health" && c.status === "pass",
        ),
      );
      assert.ok(
        doctorJson.checks.some((c: { id: string; status: string }) => c.id === "auth" && c.status === "pass"),
      );

      // Create agent directly to test agents list (--format plain), projects create, issues update, artifacts, knowledge, notifications, stdin send
      const agent = server.orchestrator.createAgent({
        name: "CLI Worker",
        role: "Engineer",
        accent: "sky",
        providerId: "claude",
        systemPrompt: "Test",
        permissionMode: "workspace-only",
      });

      const agentsPlain = await runCli(["--format", "plain", "agents", "list"]);
      assert.equal(agentsPlain.status, 0, agentsPlain.stderr);
      assert.ok(agentsPlain.stdout.includes(agent.id) && agentsPlain.stdout.includes("CLI Worker"));

      const projCreate = await runCli([
        "projects",
        "create",
        "Wave 21B Project",
        "--description",
        "CLI project",
      ]);
      assert.equal(projCreate.status, 0, projCreate.stderr);
      const projId = JSON.parse(projCreate.stdout).project.id;

      const issueCreate = await runCli(["issues", "create", projId, "Ship Wave 21B CLI"]);
      assert.equal(issueCreate.status, 0, issueCreate.stderr);
      const issueId = JSON.parse(issueCreate.stdout).issue.id;

      const issueUpdate = await runCli([
        "issues",
        "update",
        issueId,
        "--status",
        "in_progress",
        "--priority",
        "high",
      ]);
      assert.equal(issueUpdate.status, 0, issueUpdate.stderr);
      const updatedIssue = JSON.parse(issueUpdate.stdout).issue;
      assert.equal(updatedIssue.status, "in_progress");
      assert.equal(updatedIssue.priority, "high");

      const knowledgeStatus = await runCli(["knowledge", "status"]);
      assert.equal(knowledgeStatus.status, 0, knowledgeStatus.stderr);
      assert.ok(JSON.parse(knowledgeStatus.stdout).status);

      const notifList = await runCli(["notifications", "list"]);
      assert.equal(notifList.status, 0, notifList.stderr);
      assert.ok(Array.isArray(JSON.parse(notifList.stdout).items));

      const notifReadAll = await runCli(["notifications", "read", "all"]);
      assert.equal(notifReadAll.status, 0, notifReadAll.stderr);
      assert.equal(typeof JSON.parse(notifReadAll.stdout).updated, "number");

      const createdArtifact = server.orchestrator.createArtifact({
        title: "CLI Spec",
        kind: "markdown",
        content: "# Wave 21B",
        agentId: agent.id,
        projectId: projId,
      });
      const artList = await runCli(["artifacts", "list", "--project", projId]);
      assert.equal(artList.status, 0, artList.stderr);
      assert.ok(
        JSON.parse(artList.stdout).artifacts.some((a: { id: string }) => a.id === createdArtifact.id),
      );

      const artGet = await runCli(["artifacts", "get", createdArtifact.id]);
      assert.equal(artGet.status, 0, artGet.stderr);
      assert.equal(JSON.parse(artGet.stdout).artifact.title, "CLI Spec");

      // Test stdin piping on agents send
      const stdinSend = await runCli(["agents", "send", agent.id], "Piped prompt from stdin");
      assert.equal(stdinSend.status, 0, stdinSend.stderr);
      const sentPayload = JSON.parse(stdinSend.stdout);
      assert.equal(sentPayload.userMessage.content, "Piped prompt from stdin");

      // Cleanup profile
      const rmRes = await runCli(["host", "remove", "local-test"]);
      assert.equal(rmRes.status, 0, rmRes.stderr);
      assert.equal(JSON.parse(rmRes.stdout).removed, "local-test");
    } finally {
      await server.stop();
    }
  });

  it("21B-5: backup-pull.sh and backup-restore.sh round-trip DB, workspace, .cli-home, and browser-profiles locally", async () => {
    const srcDataDir = makeTempDir("sapbot-wave21b-bkp-src-");
    const backupDir = makeTempDir("sapbot-wave21b-bkp-out-");
    const dstDataDir = makeTempDir("sapbot-wave21b-bkp-dst-");

    // Initialize a real DB + workspace + .cli-home + browser-profiles
    const cfg = resolveServerConfig({
      SAPBOT_DATA_DIR: srcDataDir,
      SAPBOT_BRIDGE_HOST: "127.0.0.1",
      SAPBOT_BRIDGE_PORT: "0",
    });
    const srv = await startSapBotServer({ ...cfg, routinePollMs: 0 });
    srv.orchestrator.createAgent({
      name: "Backup Bot",
      role: "Ops",
      accent: "emerald",
      providerId: "claude",
      systemPrompt: "Backup test",
      permissionMode: "workspace-only",
    });
    await srv.stop();

    mkdirSync(path.join(srcDataDir, ".cli-home/.codex"), { recursive: true });
    writeFileSync(path.join(srcDataDir, ".cli-home/.codex/auth.json"), '{"ok":true}', "utf8");
    mkdirSync(path.join(srcDataDir, "browser-profiles/default"), { recursive: true });
    writeFileSync(path.join(srcDataDir, "browser-profiles/default/prefs.json"), '{"theme":"dark"}', "utf8");

    // Ensure server dist exists for local backup-pull/restore script invocation
    const pullRes = spawnSync("bash", [path.join(SCRIPTS_DIR, "backup-pull.sh"), "--out-dir", backupDir], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        SAPBOT_DATA_DIR: srcDataDir,
        SAPBOT_CONTAINER_NAME: "__nonexistent_test_container__",
      },
      encoding: "utf8",
    });
    assert.equal(pullRes.status, 0, `backup-pull failed:\n${pullRes.stdout}\n${pullRes.stderr}`);

    const match = pullRes.stdout.match(/Saved and verified portable backup:\s+(\S+\.db)/);
    assert.ok(match?.[1], `Expected saved backup path in output: ${pullRes.stdout}`);
    const dbBackupPath = match[1];
    const basePrefix = dbBackupPath.replace(/\.db$/, "");
    assert.ok(existsSync(`${basePrefix}.cli-home.tar.gz`), "Expected .cli-home.tar.gz archive");
    assert.ok(
      existsSync(`${basePrefix}.browser-profiles.tar.gz`),
      "Expected browser-profiles.tar.gz archive",
    );

    const restoreRes = spawnSync(
      "bash",
      [path.join(SCRIPTS_DIR, "backup-restore.sh"), dbBackupPath, "--data-dir", dstDataDir, "--all"],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, SAPBOT_CONTAINER_NAME: "__nonexistent_test_container__" },
        encoding: "utf8",
      },
    );
    assert.equal(restoreRes.status, 0, `backup-restore failed:\n${restoreRes.stdout}\n${restoreRes.stderr}`);

    assert.equal(readFileSync(path.join(dstDataDir, ".cli-home/.codex/auth.json"), "utf8"), '{"ok":true}');
    assert.equal(
      readFileSync(path.join(dstDataDir, "browser-profiles/default/prefs.json"), "utf8"),
      '{"theme":"dark"}',
    );
  });
});
