import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getCliDefaultPath,
  getDesktopHeaderLeftInsetPx,
  getFileManagerLabel,
  scaleBoundsForZoom,
} from "../shared/platform-labels.js";
import { isPathWithinRoot, normalizeRemoteApiPath } from "./path-guards.js";

describe("Wave 3 Desktop Remediation (IPC Traversal, Windows Media Case, Platform Labels & Zoom)", () => {
  it("normalizeRemoteApiPath rejects traversal, encoded dots, backslashes, protocol-relative URLs, and non-/api paths", () => {
    assert.equal(normalizeRemoteApiPath("/api/agents"), "/api/agents");
    assert.equal(normalizeRemoteApiPath("/api/usage?days=30"), "/api/usage?days=30");
    assert.equal(normalizeRemoteApiPath("/api/agents/../admin/pin"), null);
    assert.equal(normalizeRemoteApiPath("/api/%2e%2e/admin/pin"), null);
    assert.equal(normalizeRemoteApiPath("//evil.example/api/agents"), null);
    assert.equal(normalizeRemoteApiPath("/api\\secret"), null);
    assert.equal(normalizeRemoteApiPath("/health"), null);
    assert.equal(normalizeRemoteApiPath("/api/test\r\nHost: evil"), null);
  });

  it("isPathWithinRoot compares Windows drive/folder paths case-insensitively without bypassing POSIX sensitivity", () => {
    assert.equal(
      isPathWithinRoot("C:\\Users\\Alice\\SapBot\\workspace\\photo.png", "c:\\users\\alice\\sapbot", "win32"),
      true,
    );
    assert.equal(
      isPathWithinRoot("C:\\Users\\Alice\\SapBotOther\\photo.png", "C:\\Users\\Alice\\SapBot", "win32"),
      false,
    );
    assert.equal(isPathWithinRoot("/Users/alice/SapBot/a.png", "/Users/alice/SapBot", "darwin"), true);
    assert.equal(isPathWithinRoot("/Users/Alice/SapBot/a.png", "/Users/alice/SapBot", "darwin"), false);
  });

  it("scaleBoundsForZoom and platform helpers behave accurately across macOS, Windows, and Linux", () => {
    assert.deepEqual(scaleBoundsForZoom({ left: 100, top: 80, width: 400, height: 300 }, "125"), {
      x: 125,
      y: 100,
      width: 500,
      height: 375,
    });
    assert.deepEqual(scaleBoundsForZoom({ left: 100, top: 80, width: 400, height: 300 }, 100), {
      x: 100,
      y: 80,
      width: 400,
      height: 300,
    });
    assert.equal(getFileManagerLabel("win32").en, "File Explorer");
    assert.equal(getFileManagerLabel("darwin").en, "Finder");
    assert.ok(getCliDefaultPath("win32").includes("%LocalAppData%"));
    assert.ok(getCliDefaultPath("linux").startsWith("/opt/SapBot"));
    assert.equal(getDesktopHeaderLeftInsetPx("100", "darwin"), 80);
    assert.equal(getDesktopHeaderLeftInsetPx("80", "darwin"), 103);
    assert.equal(getDesktopHeaderLeftInsetPx("120", "darwin"), 65);
    assert.equal(getDesktopHeaderLeftInsetPx("100", "win32"), undefined);
    assert.equal(getDesktopHeaderLeftInsetPx("100", "linux"), undefined);
  });
});
