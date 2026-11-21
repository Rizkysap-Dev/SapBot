import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { resolveDesktopPaths } from "./app-paths.js";

describe("resolveDesktopPaths", () => {
  const appDataDir = "/Users/tester/Library/Application Support";
  const defaultUserDataDir = "/Users/tester/Library/Application Support/SapBot";
  const homedir = "/Users/tester";

  it("isolates unpackaged development mode completely from packaged personal data and port", () => {
    const resolved = resolveDesktopPaths({
      isPackaged: false,
      appDataDir,
      defaultUserDataDir,
      env: {},
      homedir,
    });

    assert.equal(resolved.isDevMode, true);
    assert.equal(resolved.appName, "SapBot (Dev)");
    assert.equal(resolved.userDataDir, path.join(appDataDir, "SapBot-Dev"));
    assert.equal(resolved.workspaceRoot, path.join(homedir, "SapBot-Dev"));
    assert.equal(resolved.bridgePort, 4821);
  });

  it("uses personal production paths and port 4820 when packaged", () => {
    const resolved = resolveDesktopPaths({
      isPackaged: true,
      appDataDir,
      defaultUserDataDir,
      env: {},
      homedir,
    });

    assert.equal(resolved.isDevMode, false);
    assert.equal(resolved.appName, "SapBot");
    assert.equal(resolved.userDataDir, defaultUserDataDir);
    assert.equal(resolved.workspaceRoot, path.join(homedir, "SapBot"));
    assert.equal(resolved.bridgePort, 4820);
  });

  it("respects explicit SAPBOT_DATA_DIR, SAPBOT_WORKSPACE_DIR, and SAPBOT_BRIDGE_PORT overrides", () => {
    const resolved = resolveDesktopPaths({
      isPackaged: false,
      appDataDir,
      defaultUserDataDir,
      env: {
        SAPBOT_DATA_DIR: "/tmp/sapbot-smoke-data",
        SAPBOT_WORKSPACE_DIR: "/tmp/sapbot-smoke-ws",
        SAPBOT_BRIDGE_PORT: "4999",
      },
      homedir,
    });

    assert.equal(resolved.userDataDir, "/tmp/sapbot-smoke-data");
    assert.equal(resolved.workspaceRoot, "/tmp/sapbot-smoke-ws");
    assert.equal(resolved.bridgePort, 4999);
  });
});
