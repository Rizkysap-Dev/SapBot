import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { formatDefaultThreadTitle, formatPlatformShortcut, UI_GLOSSARY } from "../shared/ui-glossary.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

describe("Desktop UI glossary, platform shortcuts, mobile pairing hierarchy, and docs alignment", () => {
  it("formats platform-appropriate shortcuts and localizes only default Main Thread titles", () => {
    assert.equal(formatPlatformShortcut("⌘⇧Space", "darwin"), "⌘⇧Space");
    assert.equal(formatPlatformShortcut("⌘⇧Space", "win32"), "Ctrl+Shift+Space");
    assert.equal(formatPlatformShortcut("⌘,", "linux"), "Ctrl+,");

    assert.equal(formatDefaultThreadTitle("Main Thread", true), "Thread Utama");
    assert.equal(formatDefaultThreadTitle("Main Thread", false), "Main Thread");
    assert.equal(formatDefaultThreadTitle("My Custom Project", true), "My Custom Project");
  });

  it("uses consistent core glossary terms across FirstRunFlow, WorkspaceSidebar, App, and settings search", () => {
    const firstRun = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/FirstRunFlow.tsx"),
      "utf8",
    );
    const sidebar = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/WorkspaceSidebar.tsx"),
      "utf8",
    );
    const app = readFileSync(path.join(REPO_ROOT, "apps/desktop/src/renderer/src/App.tsx"), "utf8");
    const settingsNav = readFileSync(
      path.join(REPO_ROOT, "apps/desktop/src/renderer/src/components/settings/settings-nav.ts"),
      "utf8",
    );

    assert.ok(firstRun.includes(UI_GLOSSARY.createFirstAgent.en));
    assert.ok(firstRun.includes(UI_GLOSSARY.createFirstAgent.id));
    assert.ok(sidebar.includes(UI_GLOSSARY.connectPhone.en));
    assert.ok(sidebar.includes(UI_GLOSSARY.connectPhone.id));
    assert.ok(!sidebar.includes("Pair iPhone"));
    assert.ok(app.includes(UI_GLOSSARY.connectPhone.en));
    assert.ok(app.includes(UI_GLOSSARY.usageAndCosts.en));
    assert.ok(app.includes(UI_GLOSSARY.usageAndCosts.id));
    assert.ok(app.includes("formatPlatformShortcut"));
    // Legacy search terms remain discoverable in settings navigation
    assert.ok(settingsNav.includes("tautkan"));
    assert.ok(settingsNav.includes("iphone"));
  });

  it("leads mobile pairing with one primary QR action and folds advanced server fields into Additional settings", () => {
    const mobilePair = readFileSync(path.join(REPO_ROOT, "apps/mobile/app/index.tsx"), "utf8");
    assert.ok(mobilePair.includes('useState<"account" | "qr">("qr")'));
    assert.ok(mobilePair.includes("showAdvancedOptions"));
    assert.ok(!mobilePair.includes("pairScanVpsQrBtn"));
  });

  it("keeps README, ARCHITECTURE, and SECURITY aligned with package.json version and latest SQLite migration", () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
      version: string;
    };
    const migrations = readFileSync(path.join(REPO_ROOT, "packages/core/src/storage/migrations.ts"), "utf8");
    const versions = Array.from(migrations.matchAll(/^\s*version:\s*(\d+),/gm), (m) => Number(m[1]));
    const latestMigration = Math.max(...versions);

    const readme = readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
    const arch = readFileSync(path.join(REPO_ROOT, "docs/ARCHITECTURE.md"), "utf8");
    const security = readFileSync(path.join(REPO_ROOT, "SECURITY.md"), "utf8");

    const [major, minor] = pkg.version.split(".");
    assert.ok(readme.includes(`Release-v${pkg.version}-`));
    assert.ok(readme.includes(`v1\`–\`v${latestMigration}\``));
    assert.ok(!readme.includes("927 Passing"));
    assert.ok(!arch.includes("927 tests across 173 files"));
    assert.ok(security.includes(`v${major}.${minor}.x`));
  });
});
