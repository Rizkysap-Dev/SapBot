import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  checkGitHubReleasesUpdate,
  compareSemver,
  computeTotpCode,
  HostBridgeServer,
  restoreInstanceBundle,
  SapBotDatabase,
  SapBotOrchestrator,
  selectReleaseForTrack,
  WorkspaceManager,
} from "./index.js";

const tempRoots: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 49999;
      srv.close(() => resolve(port));
    });
  });
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Phase 4: Hosted Sites HTTP Server, Bundle Transfer, Updater, ComputerUse & Skills", () => {
  it("HostedSitesManager persists in SQLite v7, serves HTML/CSS/SPA fallback, blocks traversal, and stops cleanly", async () => {
    const root = makeTempDir("sapbot-p4-sites-");
    const siteDir = path.join(root, "public_site");
    mkdirSync(path.join(siteDir, "styles"), { recursive: true });
    writeFileSync(path.join(siteDir, "index.html"), "<h1>SapBot Local Site</h1>", "utf8");
    writeFileSync(path.join(siteDir, "styles", "app.css"), "body { color: #10b981; }", "utf8");

    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "workspace"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });

    const port = await getFreePort();
    const created = await orchestrator.createHostedSite({
      name: "Docs Preview",
      localPort: port,
      directoryPath: siteDir,
      autoStart: true,
    });

    assert.equal(created.status, "running");
    assert.equal(orchestrator.listHostedSites().length, 1);

    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.headers.get("content-type")?.includes("text/html"));
    assert.ok((await htmlRes.text()).includes("SapBot Local Site"));

    const cssRes = await fetch(`http://127.0.0.1:${port}/styles/app.css`);
    assert.equal(cssRes.status, 200);
    assert.ok(cssRes.headers.get("content-type")?.includes("text/css"));
    assert.ok((await cssRes.text()).includes("#10b981"));

    // Extensionless SPA route falls back cleanly to index.html
    const spaRes = await fetch(`http://127.0.0.1:${port}/dashboard/settings`);
    assert.equal(spaRes.status, 200);
    assert.ok((await spaRes.text()).includes("SapBot Local Site"));

    // Missing file with explicit extension returns 404
    const missingRes = await fetch(`http://127.0.0.1:${port}/nonexistent.js`);
    assert.equal(missingRes.status, 404);

    // Path traversal outside directory must return 403 Forbidden (never serve system files or SPA)
    const traversalRes = await fetch(`http://127.0.0.1:${port}/..%2f..%2fetc%2fpasswd`);
    assert.equal(traversalRes.status, 403);
    assert.ok(!(await traversalRes.text()).includes("root:"));

    const stopped = await orchestrator.stopHostedSite(created.id);
    assert.equal(stopped?.status, "stopped");

    const restarted = await orchestrator.startHostedSite(created.id);
    assert.equal(restarted?.status, "running");

    const deleted = await orchestrator.deleteHostedSite(created.id);
    assert.equal(deleted, true);
    assert.equal(orchestrator.listHostedSites().length, 0);

    orchestrator.dispose();
    db.close();
  });

  it("Marketplace SKILL.md installer and Instance Bundle export/import roundtrip cleanly", () => {
    const srcRoot = makeTempDir("sapbot-p4-bundle-src-");
    const dstRoot = makeTempDir("sapbot-p4-bundle-dst-");

    const srcDb = new SapBotDatabase(path.join(srcRoot, "sapbot.db"));
    const srcWs = new WorkspaceManager(path.join(srcRoot, "workspace"));
    const srcOrch = new SapBotOrchestrator({ db: srcDb, workspaceManager: srcWs, routinePollMs: 0 });

    const agent = srcOrch.createAgent({
      name: "Release Engineer",
      role: "CI & Packaging",
      accent: "emerald",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "Automate releases safely.",
      permissionMode: "workspace-only",
    });

    const skill = srcOrch.installMarketplaceSkill({
      slug: "clean-architecture",
      name: "Clean Architecture",
      description: "Strict modular package boundaries",
      instructions: "# Clean Architecture\nAlways validate boundaries.",
    });
    assert.equal(skill.scope, "shared");
    assert.equal(
      srcOrch.listSkills(agent.id).some((s) => s.name === "Clean Architecture"),
      true,
    );

    srcOrch.createPromptTemplate({
      command: "audit",
      title: "Security Audit",
      description: "Inspect repository vulnerabilities",
      content: "Scan all routes and SQL queries.",
    });
    srcOrch.createRoutine({
      agentId: agent.id,
      name: "Nightly Summary",
      intervalMinutes: 1440,
      cronExpression: "0 2 * * *",
      prompt: "Summarize daily commits",
      enabled: true,
    });
    srcOrch.createWorkflow({
      name: "Build & Ship",
      description: "Typecheck then release",
      steps: [],
      nodes: [],
      edges: [],
    });
    srcOrch.createMcpServer({
      name: "GitHub MCP",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      env: { GITHUB_TOKEN: "secret-should-not-leak" },
      headers: {},
      enabled: true,
    });
    srcOrch.updatePersonalSettings({ language: "en", macBookNotch: false });

    const bundle = srcOrch.exportInstanceBundle("0.4.0");
    assert.equal(bundle.format, "sapbot-bundle-v1");
    assert.equal(bundle.agents.length, 1);
    assert.ok(bundle.skills.length >= 1);
    assert.deepEqual(bundle.mcpServers[0]?.env, {});

    srcOrch.dispose();
    srcDb.close();

    // Restore into completely fresh target DB & Workspace
    const dstDb = new SapBotDatabase(path.join(dstRoot, "sapbot.db"));
    const dstWs = new WorkspaceManager(path.join(dstRoot, "workspace"));
    const result = restoreInstanceBundle(dstDb, dstWs, bundle);

    assert.equal(result.ok, true);
    assert.equal(result.importedAgents, 1);
    assert.equal(result.importedPromptTemplates, 1);
    assert.equal(result.importedRoutines, 1);
    assert.equal(result.importedWorkflows, 1);
    assert.equal(result.importedMcpServers, 1);
    assert.ok(result.importedSkills >= 1);
    assert.equal(dstDb.getPersonalSettings().language, "en");
    assert.equal(dstDb.getPersonalSettings().macBookNotch, false);

    // Idempotent second restore creates zero duplicate records
    const repeat = restoreInstanceBundle(dstDb, dstWs, bundle);
    assert.equal(repeat.importedAgents, 0);
    assert.equal(repeat.importedPromptTemplates, 0);
    assert.equal(repeat.importedWorkflows, 0);
    assert.equal(repeat.importedMcpServers, 0);

    dstDb.close();
  });

  it("Updater service semver comparator and track filter select correct releases", async () => {
    assert.equal(compareSemver("0.10.0", "0.2.0"), 1);
    assert.equal(compareSemver("1.0.0", "1.0.0-beta.1"), 1);
    assert.equal(compareSemver("0.1.0", "0.1.0"), 0);

    const mockReleases = [
      {
        tag_name: "v0.3.0-preview.1",
        prerelease: true,
        draft: false,
        html_url: "https://example.com/v0.3.0-preview.1",
        body: "Preview build",
        published_at: "2026-11-16T00:00:00Z",
      },
      {
        tag_name: "v0.2.0",
        prerelease: false,
        draft: false,
        html_url: "https://example.com/v0.2.0",
        body: "Stable release",
        published_at: "2026-11-15T00:00:00Z",
      },
    ];

    const stableRes = selectReleaseForTrack(mockReleases, "0.1.0", "Stable");
    assert.equal(stableRes.status, "update-available");
    assert.equal(stableRes.latestVersion, "0.2.0");

    const previewRes = selectReleaseForTrack(mockReleases, "0.2.0", "Preview");
    assert.equal(previewRes.status, "update-available");
    assert.equal(previewRes.latestVersion, "0.3.0-preview.1");

    const offlineLocal = await checkGitHubReleasesUpdate({
      currentVersion: "0.1.0",
      track: "Stable",
      repoSlug: "",
    });
    assert.equal(offlineLocal.status, "up-to-date");
  });

  it("ComputerUse tool exposure, status action, and Voice transcription validation behave cleanly", async () => {
    const root = makeTempDir("sapbot-p4-cua-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "workspace"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });

    const agent = orch.createAgent({
      name: "Desktop Helper",
      role: "Automation",
      accent: "sky",
      providerId: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "Help on desktop.",
      permissionMode: "workspace-only",
    });

    assert.equal(
      orch.toolEngine.listOpenAiToolSpecs(agent).some((t) => t.function.name === "computer_use"),
      false,
    );

    const enabledAgent = orch.updateAgent({ id: agent.id, computerUse: true });
    assert.ok(enabledAgent);
    assert.equal(
      orch.toolEngine.listOpenAiToolSpecs(enabledAgent).some((t) => t.function.name === "computer_use"),
      true,
    );

    const statusRes = await orch.executeComputerUseAction({ action: "status" });
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.action, "status");

    const blockedClick = await orch.executeComputerUseAction({ action: "click", x: 10, y: 20 });
    assert.equal(blockedClick.ok, false);
    assert.ok(blockedClick.summary.includes("disabled"));

    const emptyStt = await orch.transcribeAudio({
      audioBase64: "",
      mimeType: "audio/webm",
      language: "auto",
    });
    assert.equal(emptyStt.ok, false);

    orch.dispose();
    db.close();
  });

  it("supports versioned local skill library tools, site tools, channel/bug/video tools, and Standard Webhooks HMAC verification", async () => {
    const root = makeTempDir("sapbot-fasec-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "workspace"));
    const orch = new SapBotOrchestrator({ db, workspaceManager: ws, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator: orch, host: "127.0.0.1", port: 0 });
    const bridgeInfo = await bridge.start();

    try {
      const agent = orch.createAgent({
        name: "Builder",
        role: "Engineer",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-5.4",
        systemPrompt: "Build & publish",
        permissionMode: "full-access",
      });

      const ctx = {
        agent,
        threadId: agent.activeThreadId ?? "t1",
        messageId: "m1",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // 1. Versioned Skills tools
      const createdSkill = JSON.parse(
        (
          await orch.toolEngine.executeTool(
            "create_skill",
            {
              name: "Deploy Audit",
              description: "Checklist v1",
              content: "## Step 1\nVerify tests",
            },
            ctx,
          )
        ).content,
      ) as { ok: boolean; slug: string; version: number };
      assert.equal(createdSkill.ok, true);
      assert.equal(createdSkill.version, 1);

      const revisedSkill = JSON.parse(
        (
          await orch.toolEngine.executeTool(
            "revise_skill",
            {
              nameOrSlug: "deploy-audit",
              content: "## Step 1\nVerify tests\n## Step 2\nCheck rollback",
              changelog: "Added rollback step",
            },
            ctx,
          )
        ).content,
      ) as { ok: boolean; version: number };
      assert.equal(revisedSkill.ok, true);
      assert.equal(revisedSkill.version, 2);

      const snapV1 = JSON.parse(
        (
          await orch.toolEngine.executeTool(
            "read_local_skill",
            { nameOrSlug: "deploy-audit", version: 1 },
            ctx,
          )
        ).content,
      ) as { content: string; version: number };
      assert.equal(snapV1.version, 1);
      assert.ok(!snapV1.content.includes("rollback"));

      const installed = JSON.parse(
        (await orch.toolEngine.executeTool("install_local_skill", { nameOrSlug: "deploy-audit" }, ctx))
          .content,
      ) as { ok: boolean; installedPath: string };
      assert.equal(installed.ok, true);
      assert.equal(existsSync(installed.installedPath), true);

      const skillList = JSON.parse(
        (await orch.toolEngine.executeTool("list_local_skills", {}, ctx)).content,
      ) as Array<{
        slug: string;
        version: number;
      }>;
      assert.ok(skillList.some((s) => s.slug === "deploy-audit" && s.version === 2));

      // 2. Hosted Sites tools (publish_site, list_sites, replace_site, delete_site)
      const siteV1Dir = path.join(agent.workspacePath, "dist-v1");
      const siteV2Dir = path.join(agent.workspacePath, "dist-v2");
      mkdirSync(siteV1Dir, { recursive: true });
      mkdirSync(siteV2Dir, { recursive: true });
      writeFileSync(path.join(siteV1Dir, "index.html"), "<h1>Version One</h1>", "utf8");
      writeFileSync(path.join(siteV2Dir, "index.html"), "<h1>Version Two</h1>", "utf8");
      const sitePort = await getFreePort();

      const published = JSON.parse(
        (
          await orch.toolEngine.executeTool(
            "publish_site",
            { name: "Docs", directoryPath: "dist-v1", localPort: sitePort },
            ctx,
          )
        ).content,
      ) as { id: string; url: string };
      const htmlV1 = await (await fetch(published.url)).text();
      assert.ok(htmlV1.includes("Version One"));

      await orch.toolEngine.executeTool(
        "replace_site",
        { siteId: published.id, directoryPath: "dist-v2" },
        ctx,
      );
      const htmlV2 = await (await fetch(published.url)).text();
      assert.ok(htmlV2.includes("Version Two"));

      const listedSites = JSON.parse(
        (await orch.toolEngine.executeTool("list_sites", {}, ctx)).content,
      ) as Array<{
        id: string;
      }>;
      assert.equal(listedSites.length, 1);

      await orch.toolEngine.executeTool("delete_site", { siteId: published.id }, ctx);
      assert.equal(orch.listHostedSites().length, 0);

      // 3. Channel + Bug Report + Online Video SSRF tools
      const createdCh = JSON.parse(
        (
          await orch.toolEngine.executeTool(
            "create_channel",
            { name: "Release Squad", topic: "Ship v2" },
            ctx,
          )
        ).content,
      ) as { id: string; name: string };
      assert.equal(createdCh.name, "Release Squad");

      const updatedCh = JSON.parse(
        (
          await orch.toolEngine.executeTool(
            "update_channel",
            { channelId: createdCh.id, topic: "Ship v3", status: "paused" },
            ctx,
          )
        ).content,
      ) as { topic: string; status: string };
      assert.equal(updatedCh.topic, "Ship v3");
      assert.equal(updatedCh.status, "paused");

      const bugRes = JSON.parse(
        (
          await orch.toolEngine.executeTool(
            "report_bug",
            { title: "Test Bug", summary: "Repro details" },
            ctx,
          )
        ).content,
      ) as { ok: boolean; reportPath: string };
      assert.equal(bugRes.ok, true);
      assert.equal(existsSync(bugRes.reportPath), true);

      const ssrfBlocked = await orch.toolEngine.executeTool(
        "inspect_online_video",
        { url: "http://127.0.0.1:8080/private.mp4" },
        ctx,
      );
      assert.equal(ssrfBlocked.isError, true);
      assert.ok(ssrfBlocked.content.includes("Refusing private/local network"));

      // 4. Standard Webhooks HMAC-SHA256 verification via HostBridgeServer
      const rawKey = Buffer.from("super-signing-secret-key");
      const whsec = `whsec_${rawKey.toString("base64")}`;
      const chActive = orch.createChannel({
        name: "Alerts",
        topic: "Webhooks",
        memberAgentIds: [agent.id],
      });
      const hook = orch.createWebhook({
        name: "GitHub Hook",
        slug: "std-hmac",
        secret: whsec,
        targetType: "channel",
        targetId: chActive.id,
        promptTemplate: "Received: {{payload}}",
        enabled: true,
      });
      assert.equal(hook.slug, "std-hmac");

      const bodyStr = JSON.stringify({ event: "push", ref: "main" });
      const msgId = "msg_test_123";
      const tsSec = String(Math.floor(Date.now() / 1000));
      const sigB64 = createHmac("sha256", rawKey)
        .update(`${msgId}.${tsSec}.${bodyStr}`, "utf8")
        .digest("base64");

      const baseHttp = `http://127.0.0.1:${bridgeInfo.port}`;
      const badSigRes = await fetch(`${baseHttp}/webhooks/std-hmac`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "webhook-id": msgId,
          "webhook-timestamp": tsSec,
          "webhook-signature": "v1,invalidsignature",
        },
        body: bodyStr,
      });
      assert.equal(badSigRes.status, 401);

      const goodSigRes = await fetch(`${baseHttp}/webhooks/std-hmac`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "webhook-id": msgId,
          "webhook-timestamp": tsSec,
          "webhook-signature": `v1,${sigB64}`,
        },
        body: bodyStr,
      });
      assert.equal(goodSigRes.status, 202);
      const chMessages = db.listChannelMessages(chActive.id, 10);
      assert.ok(chMessages.some((m) => m.content.includes("push")));
    } finally {
      await bridge.stop();
      orch.dispose();
      db.close();
    }
  });

  it("supports Vault RFC 6238 TOTP generation, .zip instance archive roundtrip, maxTurnsPerHour rate limits, and new connectors", async () => {
    const srcRoot = makeTempDir("sapbot-fased-src-");
    const dstRoot = makeTempDir("sapbot-fased-dst-");
    const db1 = new SapBotDatabase(path.join(srcRoot, "sapbot.db"));
    const ws1 = new WorkspaceManager(path.join(srcRoot, "workspace"));
    const orch1 = new SapBotOrchestrator({ db: db1, workspaceManager: ws1, routinePollMs: 0 });

    const db2 = new SapBotDatabase(path.join(dstRoot, "sapbot.db"));
    const ws2 = new WorkspaceManager(path.join(dstRoot, "workspace"));
    const orch2 = new SapBotOrchestrator({ db: db2, workspaceManager: ws2, routinePollMs: 0 });

    try {
      // 1. RFC 6238 TOTP verification ("12345678901234567890" = base32 "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" at t=59s -> 287082)
      const vec = computeTotpCode("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000);
      assert.equal(vec?.code, "287082");

      const vaultItem = orch1.createVaultItem({
        label: "GitHub 2FA",
        itemType: "login",
        username: "demo@example.com",
        secret: "super-pass",
        totpSecret: "JBSWY3DPEHPK3PXP",
        domain: "github.com",
        notes: "",
      });
      assert.equal(vaultItem.hasTotp, true);
      const otpToolRes = await orch1.toolEngine.executeTool(
        "get_vault_totp",
        { vaultItemId: vaultItem.id },
        {
          agent: orch1.createAgent({
            name: "VaultTester",
            role: "QA",
            accent: "amber",
            providerId: "openai",
            model: "gpt-5.4",
            systemPrompt: "Test",
            permissionMode: "full-access",
          }),
          threadId: "t-otp",
          messageId: "m-otp",
          signal: new AbortController().signal,
          serverSettings: db1.getServerSettings(),
          emitBlock: () => {},
          addAttachment: () => {},
        },
      );
      const parsedOtp = JSON.parse(otpToolRes.content) as { code: string; remainingSeconds: number };
      assert.equal(parsedOtp.code.length, 6);
      assert.equal(parsedOtp.remainingSeconds >= 1 && parsedOtp.remainingSeconds <= 30, true);

      // 2. .zip instance archive roundtrip
      const zipBuf = orch1.exportInstanceZip("0.9.9");
      assert.equal(zipBuf[0], 0x50);
      assert.equal(zipBuf[1], 0x4b);
      const importRes = orch2.importInstanceZip(zipBuf);
      assert.equal(importRes.ok, true);
      assert.equal(importRes.importedAgents, 1);
      assert.equal(orch2.listAgents()[0]?.name, "VaultTester");

      // 3. Per-agent maxTurnsPerHour rate-limit enforcement
      const limitedAgent = orch2.createAgent({
        name: "Rate Limited",
        role: "Bot",
        accent: "rose",
        providerId: "openai",
        model: "gpt-5.4",
        systemPrompt: "Hi",
        permissionMode: "full-access",
      });
      // Inject a timestamp via execute after setting maxTurnsPerHour = 1 without valid key -> still counts turn attempt or enforce directly
      orch2.updateAgent({ id: limitedAgent.id, maxTurnsPerHour: 1 });
      const errEvents: string[] = [];
      orch2.subscribe((ev) => {
        if (ev.type === "turn.error" && ev.agentId === limitedAgent.id) {
          errEvents.push(ev.error);
        }
      });
      await orch2.sendMessage({ agentId: limitedAgent.id, prompt: "Turn 1", attachmentPaths: [] });
      await new Promise((r) => setTimeout(r, 80));
      await orch2.sendMessage({ agentId: limitedAgent.id, prompt: "Turn 2", attachmentPaths: [] });
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(errEvents.some((e) => e.includes("Rate limit reached")));

      // 4. Proton Pass / Composio / Apple Apps connector status check
      const pp = await orch1.getProtonPassStatus();
      assert.equal(typeof pp.cliAvailable, "boolean");
      assert.equal(orch1.getComposioStatus().configured, false);
      db1.saveConnectorConfig("composio", { apiKey: "comp_test", accountLabel: "qa@composio" });
      assert.equal(orch1.getComposioStatus().configured, true);
      assert.equal(orch1.disconnectComposio().configured, false);
    } finally {
      orch1.dispose();
      db1.close();
      orch2.dispose();
      db2.close();
    }
  });
});
