import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { formatWorkspaceFilePreviewError } from "../shared/attachment-helpers.js";

const DESKTOP_SRC = path.resolve(import.meta.dirname, "..");

describe("channel & chat UX regression fixes (ENOENT error, container-query header, inline code wrap)", () => {
  const tId = (_en: string, id: string) => id;
  const tEn = (en: string, _id: string) => en;

  it("formats ENOENT errors cleanly using the primary contextual path instead of misleading fallback agent paths", () => {
    const rawFallbackErr = new Error(
      "ENOENT: no such file or directory, stat '/data/sapbot/SapBot/Agents/content-creator-3689e47c/README_FACT_SUMMARY.md'",
    );
    const primary = "/data/sapbot/SapBot/Shared/affiliate-benchmark-v2/README_FACT_SUMMARY.md";

    const idMsg = formatWorkspaceFilePreviewError(primary, rawFallbackErr, tId);
    assert.match(idMsg, /README_FACT_SUMMARY\.md/);
    assert.match(idMsg, /affiliate-benchmark-v2\/README_FACT_SUMMARY\.md/);
    assert.doesNotMatch(idMsg, /ENOENT|content-creator-3689e47c/);

    const enMsg = formatWorkspaceFilePreviewError(primary, rawFallbackErr, tEn);
    assert.match(enMsg, /not been created yet or was not found/i);
    assert.doesNotMatch(enMsg, /ENOENT|content-creator-3689e47c/);
  });

  it("formats bare filename ENOENT cleanly and strips Electron IPC prefixes for non-ENOENT errors", () => {
    const bareMsg = formatWorkspaceFilePreviewError(
      "NOTES.md",
      new Error("ENOENT: no such file or directory"),
      tId,
    );
    assert.match(bareMsg, /NOTES\.md/);
    assert.match(bareMsg, /Shared/);
    assert.doesNotMatch(bareMsg, /ENOENT/);

    const protectedErr = formatWorkspaceFilePreviewError(
      "Shared/Data/sapbot.db",
      new Error(
        "Error invoking remote method 'sapbot:readFilePreview': Error: Access to protected file denied.",
      ),
      tEn,
    );
    assert.equal(protectedErr, "Access to protected file denied.");
  });

  it("uses @container responsive header & overflow menu in ChannelWorkspaceView to prevent split-pane collisions", () => {
    const src = readFileSync(
      path.join(DESKTOP_SRC, "renderer/src/components/ChannelWorkspaceView.tsx"),
      "utf8",
    );
    assert.match(src, /className="@container relative flex min-h-0 min-w-0 flex-1 flex-col"/);
    assert.match(src, /@\[760px\]:grid @\[760px\]:grid-cols-\[minmax\(0,1fr\)_auto_minmax\(0,1fr\)\]/);
    assert.match(src, /@\[640px\]:hidden/);
    assert.match(src, /formatWorkspaceFilePreviewError/);
    assert.match(src, /overflow-x-hidden overflow-y-auto/);
    assert.match(src, /max-w-\[min\(100%,42rem\)\] min-w-0/);
  });

  it("wraps long inline code tokens inside prose without breaking fenced code block scrolling", () => {
    const css = readFileSync(path.join(DESKTOP_SRC, "renderer/src/styles/app.css"), "utf8");
    assert.match(css, /\.sapbot-prose code \{[\s\S]*?overflow-wrap:\s*anywhere;/);
    assert.match(css, /\.sapbot-prose pre code \{[\s\S]*?overflow-wrap:\s*normal;/);

    const msgCard = readFileSync(
      path.join(DESKTOP_SRC, "renderer/src/components/chat/MessageCard.tsx"),
      "utf8",
    );
    assert.match(msgCard, /max-w-\[min\(100%,48rem\)\] min-w-0/);
  });
});
