import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { parseServerCliAction, resolveServerConfig, startSapBotServer } from "./bootstrap.js";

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

describe("@sapbot/server headless bootstrap", () => {
  it("parses CLI flags and resolves data directory configuration", () => {
    assert.deepEqual(parseServerCliAction([]), { kind: "serve" });
    assert.deepEqual(parseServerCliAction(["--print-pairing"]), { kind: "print-pairing" });
    assert.deepEqual(parseServerCliAction(["--export-backup", "/tmp/out.db"]), {
      kind: "export-backup",
      backupDest: path.resolve("/tmp/out.db"),
    });
    assert.deepEqual(
      parseServerCliAction(["--drill-backup", "/tmp/backup.zip", "--passphrase", "drill-secret"]),
      {
        kind: "drill-backup",
        backupSource: path.resolve("/tmp/backup.zip"),
        passphrase: "drill-secret",
      },
    );
    assert.throws(() => parseServerCliAction(["--drill-backup"]));
    assert.throws(() => parseServerCliAction(["--export-backup"]));

    const dir = makeTempDir("sapbot-srv-cfg-");
    const cfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dir,
      SAPBOT_BRIDGE_PORT: "4910",
      SAPBOT_PUBLIC_URL: "https://bot.example.com",
      SAPBOT_COMPUTER_NAME: "VPS Prod",
    });

    assert.equal(cfg.dataDir, path.resolve(dir));
    assert.equal(cfg.dbPath, path.join(path.resolve(dir), "sapbot.db"));
    assert.equal(cfg.vaultKeyFilePath, path.join(path.resolve(dir), ".vault-key"));
    assert.equal(cfg.workspaceRoot, path.join(path.resolve(dir), "SapBot"));
    assert.equal(cfg.port, 4910);
    assert.equal(cfg.publicUrl, "https://bot.example.com");
    assert.equal(cfg.trustProxy, true);
    assert.equal(cfg.computerName, "VPS Prod");
  });

  it("boots headless server, seeds default agent, serves /health & /api/descriptor, and shuts down cleanly", async () => {
    const dataDir = makeTempDir("sapbot-srv-run-");
    const cfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dataDir,
      SAPBOT_BRIDGE_HOST: "127.0.0.1",
      SAPBOT_BRIDGE_PORT: "0",
      SAPBOT_COMPUTER_NAME: "Docker VPS Test",
    });

    const server = await startSapBotServer({ ...cfg, routinePollMs: 0 });
    try {
      const info = await server.bridge.getInfo();
      const baseUrl = `http://127.0.0.1:${info.port}`;

      const healthRes = await fetch(`${baseUrl}/health`);
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean; service: string };
      assert.equal(health.ok, true);
      assert.equal(health.service, "sapbot-host-bridge");

      const descRes = await fetch(`${baseUrl}/api/descriptor`);
      assert.equal(descRes.status, 200);
      const desc = (await descRes.json()) as { mode: string; name: string; environmentId: string };
      assert.equal(desc.mode, "vps");
      assert.equal(desc.name, "Docker VPS Test");
      assert.equal(desc.environmentId, info.environmentId);

      // Fresh server starts cleanly with 0 agents unless explicitly opted in
      assert.equal(server.orchestrator.listAgents().length, 0);
    } finally {
      await server.stop();
    }

    const seededServer = await startSapBotServer({ ...cfg, routinePollMs: 0, seedDefaultAgent: true });
    try {
      assert.ok(seededServer.orchestrator.listAgents().length >= 1);
    } finally {
      await seededServer.stop();
    }
  });

  it("enforces SSRF protection, executes Playwright browser actions, and validates vault domain autofill without leaking secrets", async () => {
    const dataDir = makeTempDir("sapbot-srv-pw-");
    const { PlaywrightBrowserManager, validateVaultOriginForUrl } = await import("./playwright-browser.js");

    let currentUrl = "about:blank";
    let currentTitle = "Mock Page";
    const evalCalls: string[] = [];

    const mockPage = {
      isClosed: () => false,
      url: () => currentUrl,
      title: async () => currentTitle,
      goto: async (url: string) => {
        currentUrl = url;
        currentTitle = `Loaded ${new URL(url).hostname}`;
      },
      evaluate: async (script: string) => {
        evalCalls.push(script);
        if (script.includes('querySelectorAll("a,button,input,select,textarea")')) {
          return {
            bodyText: "Welcome to SapBot Cloud Console",
            elements: [
              {
                index: 0,
                tag: "input",
                role: null,
                text: "Email",
                selector: "#email",
                href: null,
                type: "email",
                value: "",
              },
            ],
          };
        }
        return true;
      },
      screenshot: async () => Buffer.from("89504e470d0a1a0a", "hex"),
      goBack: async () => null,
      goForward: async () => null,
      reload: async () => null,
    };

    const mockContext = {
      route: async () => {},
      pages: () => [mockPage],
      newPage: async () => mockPage,
      close: async () => {},
    };

    const manager = new PlaywrightBrowserManager({
      dataDir,
      resolveDns: false,
      contextFactory: async () => mockContext as never,
      lookupVaultSecret: async (vaultId) => {
        if (vaultId === "vault-github") {
          return {
            username: "demo@sapbot.dev",
            password: "SUPER_SECRET_PASSWORD_999",
            domain: "github.com",
          };
        }
        return null;
      },
    });

    try {
      // 1. SSRF guard blocks private/local addresses (127.0.0.1, localhost, 169.254.169.254, 10.x)
      const ssrfLocal = await manager.executeAction({
        action: "navigate",
        url: "http://127.0.0.1:4820/api/bootstrap",
      });
      assert.equal(ssrfLocal.ok, false);
      assert.ok(String(ssrfLocal.error).includes("Refusing private/local network address"));

      const ssrfMeta = await manager.executeAction({
        action: "navigate",
        url: "http://169.254.169.254/latest/meta-data/",
      });
      assert.equal(ssrfMeta.ok, false);
      assert.ok(String(ssrfMeta.error).includes("Refusing private/local network address"));

      // 2. Public HTTPS navigation & snapshot succeed
      const navRes = await manager.executeAction({
        action: "navigate",
        url: "https://github.com/login",
      });
      assert.equal(navRes.ok, true);
      assert.equal(navRes.url, "https://github.com/login");

      const snapRes = await manager.executeAction({
        action: "snapshot",
      });
      assert.equal(snapRes.ok, true);
      assert.equal(snapRes.textExcerpt, "Welcome to SapBot Cloud Console");

      // 3. Vault autofill succeeds on matching HTTPS domain without returning the password in tool output
      const autofillOk = await manager.executeAction({
        action: "autofill_vault",
        vaultItemId: "vault-github",
      });
      assert.equal(autofillOk.ok, true);
      assert.equal(JSON.stringify(autofillOk).includes("SUPER_SECRET_PASSWORD_999"), false);

      // 4. Vault autofill is rejected when current page origin does not match vault item domain
      await manager.executeAction({
        action: "navigate",
        url: "https://evil-phishing.example.com/login",
      });
      const autofillMismatch = await manager.executeAction({
        action: "autofill_vault",
        vaultItemId: "vault-github",
      });
      assert.equal(autofillMismatch.ok, false);
      assert.ok(String(autofillMismatch.error).includes("does not match current origin"));

      const check = validateVaultOriginForUrl("http://github.com/login", {
        username: "u",
        password: "p",
        domain: "github.com",
      });
      assert.equal(check.ok, false);
    } finally {
      await manager.close();
    }
  });

  it("supports Linux X11 backend in ComputerUseController and RemoteDesktopService for Xvfb VPS Desktop", async () => {
    const { writeFileSync } = await import("node:fs");
    const { DEFAULT_SERVER_SETTINGS } = await import("@sapbot/contracts");
    const { ComputerUseController, RemoteDesktopService } = await import("@sapbot/core");

    const sampleJpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x05, 0x00, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11,
      0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
    ]);
    const samplePng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );

    const execCalls: Array<{ file: string; args: readonly string[] }> = [];
    const cu = new ComputerUseController(true, "linux", async (file, args) => {
      execCalls.push({ file, args });
      if (file === "scrot") {
        const outPath = args[args.length - 1];
        if (outPath) writeFileSync(outPath, samplePng);
        return { stdout: "", stderr: "" };
      }
      if (file === "xdotool" && args[0] === "getactivewindow" && args[1] === "getwindowname") {
        return { stdout: "Chromium - SapBot VPS Desktop\n", stderr: "" };
      }
      if (file === "xclip" && args.includes("-o")) {
        return { stdout: "linux-clipboard-value", stderr: "" };
      }
      return { stdout: "", stderr: "" };
    });

    const statusRes = await cu.execute({ action: "status" });
    assert.equal(statusRes.ok, true);
    assert.ok(statusRes.summary.includes("linux"));

    const winRes = await cu.execute({ action: "active_window" });
    assert.equal(winRes.ok, true);
    assert.equal(winRes.data, "Chromium - SapBot VPS Desktop");

    const shotRes = await cu.execute({ action: "screenshot" });
    assert.equal(shotRes.ok, true);
    assert.ok(shotRes.screenshotDataUrl?.startsWith("data:image/png;base64,"));

    const clickRes = await cu.execute({ action: "click", x: 320, y: 240 });
    assert.equal(clickRes.ok, true);
    assert.ok(
      execCalls.some((c) => c.file === "xdotool" && c.args.join(" ") === "mousemove 320 240 click 1"),
    );

    const keyRes = await cu.execute({ action: "press_keys", keys: ["cmd", "l"] });
    assert.equal(keyRes.ok, true);
    assert.ok(
      execCalls.some((c) => c.file === "xdotool" && c.args.join(" ") === "key --clearmodifiers ctrl+l"),
    );

    const clipRes = await cu.execute({ action: "clipboard_get" });
    assert.equal(clipRes.ok, true);
    assert.equal(clipRes.data, "linux-clipboard-value");

    const rd = new RemoteDesktopService({
      platform: "linux",
      computerUse: cu,
      getServerSettings: () => ({
        ...DEFAULT_SERVER_SETTINGS,
        remoteDesktopEnabled: true,
        remoteControlRequireApproval: false,
      }),
      execRunner: async (file, args) => {
        if (file === "xdpyinfo") {
          return { stdout: "  dimensions:    1280x800 pixels (338x211 millimeters)\n", stderr: "" };
        }
        if (file === "ffmpeg") {
          const outPath = args[args.length - 1];
          if (outPath) writeFileSync(outPath, sampleJpeg);
          return { stdout: "", stderr: "" };
        }
        return { stdout: "", stderr: "" };
      },
    });

    const displays = await rd.listDisplays(true);
    assert.equal(displays.length, 1);
    assert.equal(displays[0]?.width, 1280);
    assert.equal(displays[0]?.height, 800);

    const frame = await rd.captureFrame({ maxWidth: 1280 });
    assert.equal(frame.width, 1280);
    assert.equal(frame.height, 800);
    assert.ok(frame.byteLength > 0);
  });

  it("defaults SAPBOT_BRIDGE_HOST safely to 127.0.0.1 without publicUrl and blocks private/invalid Playwright proxies without fallback", async () => {
    const dir = makeTempDir("sapbot-srv-host-proxy-");
    const localCfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dir,
    });
    assert.equal(localCfg.host, "127.0.0.1");

    const publicCfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dir,
      SAPBOT_PUBLIC_URL: "https://vps.example.com",
    });
    assert.equal(publicCfg.host, "0.0.0.0");

    const desktopCfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dir,
      SAPBOT_DESKTOP_MODE: "1",
    });
    assert.equal(desktopCfg.desktopMode, true);
    assert.equal(desktopCfg.remoteDesktopEnabled, true);
    assert.equal(desktopCfg.remoteControlRequireApproval, false);

    const desktopOptOutCfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dir,
      SAPBOT_DESKTOP_MODE: "1",
      SAPBOT_REMOTE_DESKTOP_ENABLED: "0",
      SAPBOT_REMOTE_CONTROL_REQUIRE_APPROVAL: "1",
    });
    assert.equal(desktopOptOutCfg.remoteDesktopEnabled, false);
    assert.equal(desktopOptOutCfg.remoteControlRequireApproval, true);

    const { PlaywrightBrowserManager } = await import("./playwright-browser.js");
    let contextCreated = false;
    const manager = new PlaywrightBrowserManager({
      dataDir: dir,
      resolveDns: false,
      getProfiles: () => [
        {
          id: "bad-local",
          name: "bad-local",
          proxyUrl: "http://127.0.0.1:8080",
          userAgent: "",
          createdAt: new Date().toISOString(),
        },
        {
          id: "bad-meta",
          name: "bad-meta",
          proxyUrl: "http://169.254.169.254:8080",
          userAgent: "",
          createdAt: new Date().toISOString(),
        },
        {
          id: "bad-scheme",
          name: "bad-scheme",
          proxyUrl: "ftp://proxy.example.com:21",
          userAgent: "",
          createdAt: new Date().toISOString(),
        },
      ],
      contextFactory: async () => {
        contextCreated = true;
        throw new Error("Should not launch context with unsafe proxy");
      },
    });

    try {
      const privateProxy = await manager.executeAction({
        action: "navigate",
        url: "https://example.com",
        profileId: "bad-local",
      });
      assert.equal(privateProxy.ok, false);
      assert.match(String(privateProxy.error), /Refusing private\/local network address/);
      assert.equal(contextCreated, false);

      const metadataProxy = await manager.executeAction({
        action: "navigate",
        url: "https://example.com",
        profileId: "bad-meta",
      });
      assert.equal(metadataProxy.ok, false);
      assert.match(String(metadataProxy.error), /Refusing private\/local network address/);
      assert.equal(contextCreated, false);

      const badSchemeProxy = await manager.executeAction({
        action: "navigate",
        url: "https://example.com",
        profileId: "bad-scheme",
      });
      assert.equal(badSchemeProxy.ok, false);
      assert.match(String(badSchemeProxy.error), /Unsupported browser proxy scheme/);
      assert.equal(contextCreated, false);
    } finally {
      await manager.close();
    }
  });

  it("prints pairing snapshot without starting server, fails fast on port conflict, and evicts closed Playwright contexts", async () => {
    const { readServerPairingSnapshot } = await import("./bootstrap.js");
    const { PlaywrightBrowserManager } = await import("./playwright-browser.js");

    const dataDir = makeTempDir("sapbot-srv-batch1-");
    const cfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dataDir,
      SAPBOT_BRIDGE_HOST: "127.0.0.1",
      SAPBOT_BRIDGE_PORT: "0",
      SAPBOT_COMPUTER_NAME: "Batch1 Server",
    });

    const server = await startSapBotServer({ ...cfg, routinePollMs: 0 });
    try {
      const info = await server.bridge.getInfo();

      // readServerPairingSnapshot works on same db/port without starting another bridge
      const pairing = readServerPairingSnapshot({ ...cfg, port: info.port });
      assert.equal(pairing.environmentId, info.environmentId);
      assert.equal(pairing.name, "Batch1 Server");
      assert.ok(pairing.pairingUrl.includes("#token="));

      // Starting another server on the exact bound port fails fast (failOnPortInUse)
      const secondDataDir = makeTempDir("sapbot-srv-conflict-");
      const conflictCfg = resolveServerConfig({
        SAPBOT_DATA_DIR: secondDataDir,
        SAPBOT_BRIDGE_HOST: "127.0.0.1",
        SAPBOT_BRIDGE_PORT: String(info.port),
      });
      await assert.rejects(() => startSapBotServer({ ...conflictCfg, routinePollMs: 0 }));
    } finally {
      await server.stop();
    }

    // Playwright context close eviction & native setter check
    const closeHandlers: Array<() => void> = [];
    let factoryCalls = 0;
    let autofillScript = "";
    const createMockCtx = () => {
      const mockPage = {
        isClosed: () => false,
        url: () => "https://github.com/login",
        title: async () => "GitHub",
        goto: async () => {},
        evaluate: async (script: string) => {
          if (script.includes("input[type='password']")) autofillScript = script;
          return true;
        },
      };
      return {
        on: (ev: string, cb: () => void) => {
          if (ev === "close") closeHandlers.push(cb);
        },
        route: async () => {},
        pages: () => [mockPage],
        newPage: async () => mockPage,
        close: async () => {},
      };
    };

    const pwDir = makeTempDir("sapbot-pw-evict-");
    const manager = new PlaywrightBrowserManager({
      dataDir: pwDir,
      resolveDns: false,
      contextFactory: async () => {
        factoryCalls += 1;
        return createMockCtx() as never;
      },
      lookupVaultSecret: async () => ({
        username: "u@example.com",
        password: "pw",
        domain: "github.com",
      }),
    });

    try {
      await manager.executeAction({ action: "autofill_vault", vaultItemId: "v1" });
      assert.equal(factoryCalls, 1);
      assert.ok(autofillScript.includes('Object.getOwnPropertyDescriptor(proto, "value")?.set'));

      // Trigger context close event and ensure next action launches a new context cleanly
      for (const cb of closeHandlers) cb();
      await manager.executeAction({ action: "reload" });
      assert.equal(factoryCalls, 2);
    } finally {
      await manager.close();
    }
  });

  it("supports --import-backup with sibling .vault-key and Playwright new_tab/select_tab/close_tab/close/getState", async () => {
    const { existsSync, readFileSync, writeFileSync } = await import("node:fs");
    const { SapBotDatabase } = await import("@sapbot/core");
    const { importServerBackup } = await import("./bootstrap.js");
    const { PlaywrightBrowserManager } = await import("./playwright-browser.js");

    assert.deepEqual(parseServerCliAction(["--import-backup", "/tmp/backup.db"]), {
      kind: "import-backup",
      backupSource: path.resolve("/tmp/backup.db"),
    });
    assert.throws(() => parseServerCliAction(["--import-backup"]));

    const srcDir = makeTempDir("sapbot-srv-imp-src-");
    const destDir = makeTempDir("sapbot-srv-imp-dest-");
    const srcDb = path.join(srcDir, "backup.db");
    const srcKey = path.join(srcDir, ".vault-key");
    const validKeyHex = "a".repeat(64);
    writeFileSync(srcKey, `${validKeyHex}\n`, "utf8");
    const seedDb = new SapBotDatabase(srcDb, { vaultKeyFilePath: srcKey });
    seedDb.setSetting("backup_marker", "ok-123");
    seedDb.close();
    const expectedDbBytes = readFileSync(srcDb);

    const cfg = resolveServerConfig({ SAPBOT_DATA_DIR: destDir });
    const imported = importServerBackup(srcDb, cfg);
    assert.equal(imported.dbPath, cfg.dbPath);
    assert.equal(imported.keyFilePath, `${cfg.dbPath}.vault-key`);
    assert.deepEqual(readFileSync(cfg.dbPath), expectedDbBytes);
    assert.equal(existsSync(cfg.vaultKeyFilePath), true);
    assert.equal(readFileSync(cfg.vaultKeyFilePath, "utf8").trim(), validKeyHex);

    const invalidDb = path.join(srcDir, "not-sqlite.db");
    writeFileSync(invalidDb, "plain-text", "utf8");
    assert.throws(() => importServerBackup(invalidDb, cfg), /not a valid SQLite 3 database/i);

    // Encrypted portable backup export & CLI --import-backup with passphrase verification
    assert.deepEqual(
      parseServerCliAction(["--export-backup", "/tmp/out.db", "--passphrase", "cli-secret-key"]),
      {
        kind: "export-backup",
        backupDest: path.resolve("/tmp/out.db"),
        passphrase: "cli-secret-key",
      },
    );
    assert.deepEqual(parseServerCliAction(["--import-backup", "/tmp/in.db", "--passphrase=cli-secret-key"]), {
      kind: "import-backup",
      backupSource: path.resolve("/tmp/in.db"),
      passphrase: "cli-secret-key",
    });

    const encExportDir = makeTempDir("sapbot-srv-enc-exp-");
    const encDestDir = makeTempDir("sapbot-srv-enc-dest-");
    const encExportDbPath = path.join(encExportDir, "portable-enc.db");
    const reopenSrcDb = new SapBotDatabase(srcDb, { vaultKeyFilePath: srcKey });
    const createdVault = reopenSrcDb.createVaultItem({
      label: "CLI Encrypted Key",
      itemType: "api-key",
      username: "ops",
      secret: "cli_vault_secret_554433",
      domain: "cli.sapbot.local",
      notes: "Encrypted CLI backup test",
      allowedAgentIds: [],
    });
    const encExported = reopenSrcDb.exportPortableBackup(encExportDbPath, {
      passphrase: "my-recovery-passphrase",
    });
    reopenSrcDb.close();
    assert.equal(encExported.encryptedKey, true);
    const rawKeyFile = readFileSync(encExported.keyFilePath, "utf8");
    assert.equal(rawKeyFile.includes(validKeyHex), false);
    assert.equal(rawKeyFile.includes("sapbot-encrypted-vault-key-v1"), true);

    const encCfg = resolveServerConfig({ SAPBOT_DATA_DIR: encDestDir });
    // Missing passphrase must fail closed
    assert.throws(() => importServerBackup(encExportDbPath, encCfg), /Backup vault key is encrypted/i);
    // Wrong passphrase must fail closed
    assert.throws(
      () => importServerBackup(encExportDbPath, encCfg, { passphrase: "wrong-passphrase" }),
      /invalid passphrase or tampered key file/i,
    );
    assert.equal(existsSync(encCfg.dbPath), false);

    // Correct passphrase succeeds and decrypts vault item cleanly
    const encImported = importServerBackup(encExportDbPath, encCfg, {
      passphrase: "my-recovery-passphrase",
    });
    assert.equal(encImported.dbPath, encCfg.dbPath);
    const restoredEncDb = new SapBotDatabase(encCfg.dbPath, {
      vaultKeyFilePath: encCfg.vaultKeyFilePath,
    });
    assert.equal(restoredEncDb.getVaultSecret(createdVault.id)?.secret, "cli_vault_secret_554433");
    restoredEncDb.close();

    // Playwright new_tab, select_tab, close_tab, getState, and close
    let pageCounter = 0;
    const closedPages: string[] = [];
    const createMockPage = () => {
      pageCounter += 1;
      const idx = pageCounter;
      let url = "about:blank";
      let closed = false;
      return {
        isClosed: () => closed,
        url: () => url,
        title: async () => `Tab ${idx} Title`,
        goto: async (next: string) => {
          url = next;
        },
        bringToFront: async () => {},
        close: async () => {
          closed = true;
          closedPages.push(`p${idx}`);
        },
      };
    };

    const mockContext = {
      on: () => {},
      route: async () => {},
      pages: () => [],
      newPage: async () => createMockPage(),
      close: async () => {},
    };

    const pwDir = makeTempDir("sapbot-pw-tabs-");
    const manager = new PlaywrightBrowserManager({
      dataDir: pwDir,
      resolveDns: false,
      contextFactory: async () => mockContext as never,
    });

    try {
      const initialState = (await manager.getState()) as { open: boolean; tabs: unknown[] };
      assert.equal(initialState.open, false);
      assert.equal(initialState.tabs.length, 0);

      const t1 = (await manager.executeAction({
        action: "open",
        url: "https://example.com",
      })) as { ok: boolean; activeTabId: string; tabs: Array<{ id: string }> };
      assert.equal(t1.ok, true);
      assert.equal(t1.tabs.length, 1);

      const t2 = (await manager.executeAction({
        action: "new_tab",
        url: "https://example.org",
      })) as { ok: boolean; activeTabId: string; tabs: Array<{ id: string }> };
      assert.equal(t2.ok, true);
      assert.equal(t2.tabs.length, 2);
      assert.notEqual(t2.activeTabId, t1.activeTabId);

      const selected = (await manager.executeAction({
        action: "select_tab",
        tabId: t1.activeTabId,
      })) as { ok: boolean; activeTabId: string };
      assert.equal(selected.ok, true);
      assert.equal(selected.activeTabId, t1.activeTabId);

      const state = (await manager.getState()) as { open: boolean; activeTabId: string; tabs: unknown[] };
      assert.equal(state.open, true);
      assert.equal(state.activeTabId, t1.activeTabId);
      assert.equal(state.tabs.length, 2);

      const afterCloseTab = (await manager.executeAction({
        action: "close_tab",
        tabId: t1.activeTabId,
      })) as { ok: boolean; activeTabId: string; tabs: Array<{ id: string }> };
      assert.equal(afterCloseTab.ok, true);
      assert.equal(afterCloseTab.tabs.length, 1);
      assert.equal(afterCloseTab.activeTabId, t2.activeTabId);
      assert.deepEqual(closedPages, ["p1"]);

      const afterCloseAll = (await manager.executeAction({ action: "close" })) as {
        ok: boolean;
        open: boolean;
        tabs: unknown[];
      };
      assert.equal(afterCloseAll.ok, true);
      assert.equal(afterCloseAll.open, false);
      assert.equal(afterCloseAll.tabs.length, 0);
    } finally {
      await manager.close();
    }
  });

  it("enforces Playwright takeover lock, captures recorder actions into Playwright scripts, streams frames/inputs, and emits state updates", async () => {
    const { PlaywrightBrowserManager } = await import("./playwright-browser.js");
    const pwDir = makeTempDir("sapbot-pw-parity-");

    let currentUrl = "about:blank";
    let currentTitle = "Blank";
    let recorderInstalled = false;
    let queuedDomEvents: Array<Record<string, unknown>> = [];
    const mouseOps: Array<{ op: string; args: unknown[] }> = [];
    const keyOps: Array<{ op: string; args: unknown[] }> = [];
    const emittedStates: Array<{
      activeTabId: string | null;
      takeoverActive?: boolean;
      recording?: boolean;
    }> = [];

    const mockPage = {
      isClosed: () => false,
      url: () => currentUrl,
      title: async () => currentTitle,
      viewportSize: () => ({ width: 1280, height: 800 }),
      goto: async (next: string) => {
        currentUrl = next;
        currentTitle = `Page ${next}`;
      },
      goBack: async () => {
        currentUrl = "https://example.com/start";
        currentTitle = "Start";
        return null;
      },
      goForward: async () => {
        currentUrl = "https://example.com/next";
        currentTitle = "Next";
        return null;
      },
      reload: async () => null,
      bringToFront: async () => {},
      screenshot: async (opts?: { type?: string }) =>
        Buffer.from(opts?.type === "jpeg" ? "ffd8ffe000104a4649460001" : "89504e470d0a1a0a", "hex"),
      evaluate: async (script: string) => {
        if (script.includes("__sapbotRecorderInstalled")) {
          recorderInstalled = true;
          return true;
        }
        if (script.includes("__sapbotDrainRecorded")) {
          const drained = queuedDomEvents;
          queuedDomEvents = [];
          return drained;
        }
        if (script.includes("__sapbotStopRecorder")) {
          recorderInstalled = false;
          const drained = queuedDomEvents;
          queuedDomEvents = [];
          return drained;
        }
        if (script.includes('querySelectorAll("a,button,input,select,textarea")')) {
          return { bodyText: "Takeover Readable Text", elements: [] };
        }
        return true;
      },
      mouse: {
        move: async (...args: unknown[]) => {
          mouseOps.push({ op: "move", args });
        },
        click: async (...args: unknown[]) => {
          mouseOps.push({ op: "click", args });
        },
        dblclick: async (...args: unknown[]) => {
          mouseOps.push({ op: "dblclick", args });
        },
        down: async (...args: unknown[]) => {
          mouseOps.push({ op: "down", args });
        },
        up: async (...args: unknown[]) => {
          mouseOps.push({ op: "up", args });
        },
        wheel: async (...args: unknown[]) => {
          mouseOps.push({ op: "wheel", args });
        },
      },
      keyboard: {
        press: async (...args: unknown[]) => {
          keyOps.push({ op: "press", args });
        },
        down: async (...args: unknown[]) => {
          keyOps.push({ op: "down", args });
        },
        up: async (...args: unknown[]) => {
          keyOps.push({ op: "up", args });
        },
        type: async (...args: unknown[]) => {
          keyOps.push({ op: "type", args });
        },
      },
    };

    const mockContext = {
      on: () => {},
      route: async () => {},
      pages: () => [],
      newPage: async () => mockPage,
      close: async () => {},
    };

    const manager = new PlaywrightBrowserManager({
      dataDir: pwDir,
      resolveDns: false,
      contextFactory: async () => mockContext as never,
    });
    manager.onStateChange((state) => {
      const activeTab = state.tabs.find((t) => t.tabId === state.activeTabId);
      emittedStates.push({
        activeTabId: state.activeTabId,
        takeoverActive: activeTab?.takeoverActive,
        recording: activeTab?.recording,
      });
    });

    try {
      // 1. Navigate & check navigation history flags (canGoBack / canGoForward)
      const nav1 = (await manager.executeAction({
        action: "open",
        url: "https://example.com/start",
      })) as { ok: boolean; activeTabId: string; tabs: Array<{ canGoBack: boolean; canGoForward: boolean }> };
      assert.equal(nav1.ok, true);
      assert.equal(nav1.tabs[0]?.canGoBack, false);
      assert.equal(nav1.tabs[0]?.canGoForward, false);

      const nav2 = (await manager.executeAction({
        action: "navigate",
        url: "https://example.com/next",
      })) as { tabs: Array<{ canGoBack: boolean; canGoForward: boolean }> };
      assert.equal(nav2.tabs[0]?.canGoBack, true);
      assert.equal(nav2.tabs[0]?.canGoForward, false);

      const backRes = (await manager.executeAction({ action: "back" })) as {
        tabs: Array<{ canGoBack: boolean; canGoForward: boolean }>;
      };
      assert.equal(backRes.tabs[0]?.canGoBack, false);
      assert.equal(backRes.tabs[0]?.canGoForward, true);

      // 2. Takeover lock blocks mutating actions while allowing passive reads
      const lockState = await manager.setTakeover(true, nav1.activeTabId);
      assert.equal(lockState.tabs[0]?.takeoverActive, true);

      const blockedClick = await manager.executeAction({
        action: "click",
        selector: "#submit",
      });
      assert.equal(blockedClick.ok, false);
      assert.match(String(blockedClick.error), /takeover lock is active/i);

      const passiveSnap = await manager.executeAction({ action: "snapshot" });
      assert.equal(passiveSnap.ok, true);
      assert.equal(passiveSnap.textExcerpt, "Takeover Readable Text");

      const passiveShot = await manager.executeAction({ action: "screenshot" });
      assert.equal(passiveShot.ok, true);

      // 3. Viewer frame & input dispatch work while takeover is active
      const frame = await manager.capturePreviewFrame(nav1.activeTabId, { quality: 80 });
      assert.ok(frame.dataUrl.startsWith("data:image/jpeg;base64,"));
      assert.equal(frame.width, 1280);
      assert.equal(frame.height, 800);
      assert.equal(frame.state.tabs[0]?.takeoverActive, true);

      await manager.dispatchViewerInput(nav1.activeTabId, {
        type: "mouse",
        action: "click",
        x: 640,
        y: 400,
        button: "left",
      });
      await manager.dispatchViewerInput(nav1.activeTabId, {
        type: "mouse",
        action: "wheel",
        x: 640,
        y: 400,
        deltaY: 120,
      });
      await manager.dispatchViewerInput(nav1.activeTabId, {
        type: "key",
        action: "press",
        key: "Enter",
        modifiers: ["Control"],
      });
      await manager.dispatchViewerInput(nav1.activeTabId, {
        type: "key",
        action: "type",
        text: "hello",
      });

      assert.equal(mouseOps[0]?.op, "click");
      assert.equal(mouseOps[2]?.op, "wheel");
      assert.deepEqual(
        keyOps.map((k) => k.op),
        ["down", "press", "up", "type"],
      );

      // Unlock takeover
      const unlockState = await manager.setTakeover(false, nav1.activeTabId);
      assert.equal(unlockState.tabs[0]?.takeoverActive, false);

      // 4. Recorder captures actions and generates clean Playwright script
      const recStart = await manager.startRecorder(nav1.activeTabId);
      assert.equal(recStart.tabs[0]?.recording, true);
      assert.equal(recorderInstalled, true);

      queuedDomEvents.push(
        {
          id: "dom-1",
          kind: "type",
          selector: "#username",
          url: "https://example.com/start",
          value: "alice",
          timestamp: "2026-01-01T00:00:01.000Z",
        },
        {
          id: "dom-2",
          kind: "click",
          selector: "#login-btn",
          url: "https://example.com/start",
          value: null,
          timestamp: "2026-01-01T00:00:02.000Z",
        },
      );

      const recStop = await manager.stopRecorder(nav1.activeTabId);
      assert.equal(recorderInstalled, false);
      assert.equal(recStop.tabId, nav1.activeTabId);
      assert.equal(recStop.actions.length, 3);
      assert.ok(recStop.playwrightScript.includes('import { test } from "@playwright/test";'));
      assert.ok(recStop.playwrightScript.includes('await page.locator("#username").first().fill("alice");'));
      assert.ok(recStop.playwrightScript.includes('await page.locator("#login-btn").first().click();'));

      const stateAfterStop = await manager.getState();
      assert.equal(stateAfterStop.tabs[0]?.recording, false);
      assert.ok(emittedStates.some((s) => s.takeoverActive === true));
      assert.ok(emittedStates.some((s) => s.recording === true));
    } finally {
      await manager.close();
    }
  });

  it("wires browser control handlers, browser.state.updated WS events, and /api/voice/status in startSapBotServer", async () => {
    const dataDir = makeTempDir("sapbot-srv-parity-");
    const cfg = resolveServerConfig({
      SAPBOT_DATA_DIR: dataDir,
      SAPBOT_BRIDGE_HOST: "127.0.0.1",
      SAPBOT_BRIDGE_PORT: "0",
    });
    const server = await startSapBotServer({ ...cfg, routinePollMs: 0 });
    try {
      const info = await server.bridge.getInfo();
      const baseUrl = `http://127.0.0.1:${info.port}`;

      const events: string[] = [];
      const unsub = server.orchestrator.subscribe((ev) => {
        if (ev.type === "browser.state.updated") {
          events.push(ev.type);
        }
      });

      const voiceRes = await fetch(`${baseUrl}/api/voice/status`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(voiceRes.status, 200);
      const voice = (await voiceRes.json()) as { speakerMuted: boolean; activeSpeech: boolean };
      assert.equal(typeof voice.speakerMuted, "boolean");
      assert.equal(typeof voice.activeSpeech, "boolean");

      const frameRes = await fetch(`${baseUrl}/api/browser/frame`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(frameRes.status, 200);
      const frame = (await frameRes.json()) as { dataUrl: string; state: { open: boolean } };
      assert.equal(frame.dataUrl, "");
      assert.equal(frame.state.open, false);

      // Exercise wired state change broadcast
      await server.browserManager.setTakeover(true);
      server.orchestrator.notifyBrowserStateUpdated(await server.browserManager.getState());
      assert.ok(events.includes("browser.state.updated"));
      unsub();
    } finally {
      await server.stop();
    }
  });

  it("keeps Chromium sandbox enabled by default and requires explicit SAPBOT_BROWSER_NO_SANDBOX opt-out with warning", async () => {
    const { resolveChromiumSandboxArgs } = await import("@sapbot/core");
    const warnings: string[] = [];

    const defaultRes = resolveChromiumSandboxArgs({
      env: {},
      includeBackgroundNetworking: true,
      logger: (msg) => warnings.push(msg),
    });
    assert.equal(defaultRes.sandboxEnabled, true);
    assert.equal(defaultRes.warning, null);
    assert.ok(!defaultRes.args.includes("--no-sandbox"));
    assert.ok(!defaultRes.args.includes("--disable-setuid-sandbox"));
    assert.ok(defaultRes.args.includes("--disable-dev-shm-usage"));
    assert.ok(defaultRes.args.includes("--disable-background-networking"));
    assert.equal(warnings.length, 0);

    const optOutRes = resolveChromiumSandboxArgs({
      env: { SAPBOT_BROWSER_NO_SANDBOX: "1" },
      includeBackgroundNetworking: true,
      logger: (msg) => warnings.push(msg),
    });
    assert.equal(optOutRes.sandboxEnabled, false);
    assert.ok(optOutRes.warning?.includes("SAPBOT_BROWSER_NO_SANDBOX"));
    assert.ok(optOutRes.args.includes("--no-sandbox"));
    assert.ok(optOutRes.args.includes("--disable-setuid-sandbox"));
    assert.equal(warnings.length, 1);
  });

  it("supports --help/--version CLI flags, rejects unknown flags, rejects symlink workspace archives, and blocks private proxy hostnames via DNS", async () => {
    const { execFileSync } = await import("node:child_process");
    const { mkdirSync, symlinkSync } = await import("node:fs");
    const { getServerCliHelpText, importServerBackup } = await import("./bootstrap.js");
    const { PlaywrightBrowserManager } = await import("./playwright-browser.js");

    assert.deepEqual(parseServerCliAction(["--help"]), { kind: "help" });
    assert.deepEqual(parseServerCliAction(["-h"]), { kind: "help" });
    assert.deepEqual(parseServerCliAction(["--version"]), { kind: "version" });
    assert.deepEqual(parseServerCliAction(["-v"]), { kind: "version" });
    assert.throws(() => parseServerCliAction(["--unknown-flag"]), /Unknown CLI flag/i);
    assert.ok(getServerCliHelpText().includes("--export-backup"));

    // Symlink in .workspace.tar.gz must be rejected before touching destination
    const srcDir = makeTempDir("sapbot-srv-sym-src-");
    const destDir = makeTempDir("sapbot-srv-sym-dest-");
    const sampleWs = path.join(srcDir, "SapBot");
    mkdirSync(sampleWs, { recursive: true });
    symlinkSync("/etc/passwd", path.join(sampleWs, "leak-link"));
    const tarPath = path.join(srcDir, "backup.workspace.tar.gz");
    execFileSync("tar", ["-czf", tarPath, "-C", srcDir, "SapBot"]);

    const seedDbPath = path.join(srcDir, "backup.db");
    const { SapBotDatabase } = await import("@sapbot/core");
    const seedDb = new SapBotDatabase(seedDbPath, {
      vaultKeyFilePath: path.join(srcDir, "backup.db.vault-key"),
    });
    seedDb.close();

    const destCfg = resolveServerConfig({ SAPBOT_DATA_DIR: destDir });
    assert.throws(() => importServerBackup(seedDbPath, destCfg), /symlink|hardlink/i);

    // Playwright proxy validation refuses private/localhost targets cleanly
    const pwDir = makeTempDir("sapbot-pw-proxy-");
    const pwMgr = new PlaywrightBrowserManager({
      dataDir: pwDir,
      getProfiles: () => [
        {
          id: "priv-proxy",
          name: "Private Proxy",
          proxyUrl: "http://localhost:8888",
          userAgent: "",
          createdAt: new Date().toISOString(),
        },
      ],
    });
    const proxyRes = await pwMgr.executeAction({
      action: "new_tab",
      url: "https://example.com",
      profileId: "priv-proxy",
    });
    assert.equal(proxyRes.ok, false);
    assert.match(String(proxyRes.error ?? ""), /private\/local/i);
    await pwMgr.close();
  });

  it("allows human UI tab switching/opening during takeoverActive, blocks agent close_tab on locked tab, and reuses any untracked page", async () => {
    const { PlaywrightBrowserManager } = await import("./playwright-browser.js");
    const pwDir = makeTempDir("sapbot-pw-tab-takeover-");

    const makePage = (initialUrl: string) => {
      let currentUrl = initialUrl;
      let closed = false;
      return {
        isClosed: () => closed,
        close: async () => {
          closed = true;
        },
        on: () => {},
        mainFrame: () => ({}),
        url: () => currentUrl,
        title: async () => `Title ${currentUrl}`,
        viewportSize: () => ({ width: 1280, height: 800 }),
        goto: async (next: string) => {
          currentUrl = next;
        },
        goBack: async () => null,
        goForward: async () => null,
        reload: async () => null,
        bringToFront: async () => {},
        screenshot: async () => Buffer.from("89504e470d0a1a0a", "hex"),
        evaluate: async () => ({ bodyText: "ok", elements: [] }),
        mouse: {
          move: async () => {},
          click: async () => {},
          dblclick: async () => {},
          down: async () => {},
          up: async () => {},
          wheel: async () => {},
        },
        keyboard: { press: async () => {}, down: async () => {}, up: async () => {}, type: async () => {} },
      };
    };

    const page1 = makePage("https://example.com/1");
    const untrackedPage2 = makePage("https://example.com/popup");
    const page3 = makePage("about:blank");
    const pages = [page1, untrackedPage2];
    let newPageCount = 0;

    const mockContext = {
      on: () => {},
      route: async () => {},
      pages: () => pages,
      newPage: async () => {
        newPageCount += 1;
        pages.push(page3);
        return page3;
      },
      close: async () => {},
    };

    const manager = new PlaywrightBrowserManager({
      dataDir: pwDir,
      resolveDns: false,
      contextFactory: async () => mockContext as never,
    });

    try {
      // 1. Open first tab (reuses page1 at index 0), lock it with takeoverActive=true
      const open1 = (await manager.executeAction({
        action: "navigate",
        url: "https://example.com/1",
      })) as { ok: boolean; activeTabId: string };
      assert.equal(open1.ok, true);
      const tab1Id = open1.activeTabId;
      await manager.setTakeover(true, tab1Id);

      // 2. Calling open without tabId or new_tab succeeds even while tab1 has takeoverActive
      const newTabRes = (await manager.executeAction({
        action: "new_tab",
        url: "https://example.com/2",
      })) as { ok: boolean; activeTabId: string; tabs: Array<{ tabId: string; takeoverActive: boolean }> };
      assert.equal(newTabRes.ok, true);
      assert.equal(newTabRes.tabs.length, 2);
      assert.notEqual(newTabRes.activeTabId, tab1Id);

      // 3. select_tab back to locked tab1 succeeds
      const switchRes = (await manager.executeAction({
        action: "select_tab",
        tabId: tab1Id,
      })) as { ok: boolean; activeTabId: string };
      assert.equal(switchRes.ok, true);
      assert.equal(switchRes.activeTabId, tab1Id);

      // 4. AI (agentId set) cannot close the locked tab, while human UI (no agentId) can
      const agentCloseBlocked = await manager.executeAction({ action: "close_tab", tabId: tab1Id }, "ag-1");
      assert.equal(agentCloseBlocked.ok, false);
      assert.match(String(agentCloseBlocked.error), /takeover lock is active/i);

      const uiCloseOk = (await manager.executeAction({
        action: "close_tab",
        tabId: tab1Id,
      })) as { ok: boolean; tabs: Array<{ tabId: string }> };
      assert.equal(uiCloseOk.ok, true);
      assert.equal(uiCloseOk.tabs.length, 1);

      // 5. Untracked page at index 1 in context.pages() is reused cleanly without spawning newPage
      pages.splice(0, pages.length, page3, untrackedPage2);
      const countBeforeReuse = newPageCount;
      const crossProfile = (await manager.executeAction({
        action: "snapshot",
        profileId: "secondary-profile",
      })) as { ok: boolean; tabs: Array<{ url: string }> };
      assert.equal(crossProfile.ok, true);
      assert.equal(newPageCount, countBeforeReuse);
      assert.ok(crossProfile.tabs.some((t) => t.url === "https://example.com/popup"));
    } finally {
      await manager.close();
    }
  });
});

it("preserves committed WAL data, keys and workspace through import and failed verification", async () => {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const { DatabaseSync } = await import("node:sqlite");
  const { SapBotDatabase } = await import("@sapbot/core");
  const { importServerBackup, getServerCliHelpText } = await import("./bootstrap.js");
  const source = path.join(makeTempDir("restore-source-"), "source.db");
  new SapBotDatabase(source).close();
  for (const fail of [false, true]) {
    const cfg = resolveServerConfig({ SAPBOT_DATA_DIR: makeTempDir("restore-target-") });
    const db = new SapBotDatabase(cfg.dbPath);
    db.setSetting("marker", "before");
    db.close();
    const live = new SapBotDatabase(cfg.dbPath);
    live.setSetting("marker", "committed");
    // Capture an uncheckpointed commit, then recreate the on-disk state after abrupt shutdown.
    const base = readFileSync(cfg.dbPath);
    const wal = readFileSync(`${cfg.dbPath}-wal`);
    live.close();
    writeFileSync(cfg.dbPath, base);
    writeFileSync(`${cfg.dbPath}-wal`, wal);
    const key = "b".repeat(64);
    writeFileSync(cfg.vaultKeyFilePath, key);
    const { mkdirSync } = await import("node:fs");
    mkdirSync(cfg.workspaceRoot, { recursive: true });
    const note = path.join(cfg.workspaceRoot, "note.txt");
    writeFileSync(note, "keep");
    let snapshot: string;
    if (fail) {
      const broken = new DatabaseSync(source);
      broken.exec("DROP TABLE prompt_templates; DELETE FROM settings WHERE key='prompt_templates_seeded'");
      broken.close();
      writeFileSync(`${source}.vault-key`, "c".repeat(64));
      assert.throws(() => importServerBackup(source, cfg), /prompt_templates/);
      assert.equal(readFileSync(cfg.vaultKeyFilePath, "utf8"), key);
      assert.equal(readFileSync(note, "utf8"), "keep");
      snapshot = cfg.dbPath;
    } else {
      const result = importServerBackup(source, cfg);
      assert.ok(result.previousBackupPath);
      snapshot = result.previousBackupPath;
    }
    const recovered = new SapBotDatabase(snapshot);
    try {
      assert.equal(recovered.getSetting("marker"), "committed");
    } finally {
      recovered.close();
    }
  }
  assert.match(getServerCliHelpText(), /database is not encrypted/i);
});

it("refuses an import while another writer owns the database", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { SapBotDatabase } = await import("@sapbot/core");
  const { importServerBackup } = await import("./bootstrap.js");
  const cfg = resolveServerConfig({ SAPBOT_DATA_DIR: makeTempDir("busy-target-") });
  const src = path.join(makeTempDir("busy-source-"), "source.db");
  new SapBotDatabase(src).close();
  new SapBotDatabase(cfg.dbPath).close();
  const writer = new DatabaseSync(cfg.dbPath);
  try {
    writer.exec("BEGIN IMMEDIATE");
    assert.throws(() => importServerBackup(src, cfg), /locked|busy|stop the server/i);
    writer.exec("ROLLBACK");
  } finally {
    writer.close();
  }
});
