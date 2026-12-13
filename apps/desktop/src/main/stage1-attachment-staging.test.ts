import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import type { AttachmentRef } from "@sapbot/contracts";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  formatAttachmentSize,
  isBlockedStageAttachmentName,
  isMarkdownFilePath,
  isPastedTextAttachment,
  isPdfAttachment,
  isSafeInlineImageAttachment,
  isSafeMarkdownImageSrc,
  isTextPreviewableAttachment,
  isVideoAttachment,
  mediaDownloadUrlForAttachment,
  mediaUrlForAttachment,
  PASTE_AS_ATTACHMENT_THRESHOLD,
  resolveInlineFileChipTarget,
  resolveWorkspaceFileLinkHref,
} from "../shared/attachment-helpers.js";
import { serveLocalMediaRequest } from "./media-protocol.js";

it("attachmentStaging helpers block active/script extensions and classify safe media URLs", () => {
  assert.equal(isBlockedStageAttachmentName("evil.html"), ".html");
  assert.equal(isBlockedStageAttachmentName("vector.SVG"), ".svg");
  assert.equal(isBlockedStageAttachmentName("payload.sh "), ".sh");
  assert.equal(isBlockedStageAttachmentName("notes.md"), null);
  assert.equal(isBlockedStageAttachmentName("photo.png"), null);

  const pngAtt: AttachmentRef = {
    id: "att-1",
    name: "photo.png",
    path: "/tmp/shared/.tmp-attachments/photo.png",
    mimeType: "image/png",
    sizeBytes: 128,
  };
  const svgAtt: AttachmentRef = {
    id: "att-2",
    name: "icon.svg",
    path: "/tmp/shared/icon.svg",
    mimeType: "image/svg+xml",
    sizeBytes: 64,
  };
  const mp4Att: AttachmentRef = {
    id: "att-3",
    name: "demo.mp4",
    path: "/tmp/shared/demo.mp4",
    mimeType: "video/mp4",
    sizeBytes: 1024,
  };

  assert.equal(isSafeInlineImageAttachment(pngAtt), true);
  assert.equal(isSafeInlineImageAttachment(svgAtt), false);
  assert.equal(isVideoAttachment(mp4Att), true);
  assert.equal(isVideoAttachment(pngAtt), false);
  assert.equal(
    mediaUrlForAttachment(pngAtt),
    "sapbot-media://local?path=%2Ftmp%2Fshared%2F.tmp-attachments%2Fphoto.png",
  );
  assert.equal(
    mediaDownloadUrlForAttachment(pngAtt),
    "sapbot-media://local?download=1&path=%2Ftmp%2Fshared%2F.tmp-attachments%2Fphoto.png",
  );
});

it("isSafeMarkdownImageSrc allows safe image URIs and blocks SVG, file://, javascript:, http:, and obfuscated URIs", () => {
  for (const allowed of [
    "sapbot-media://local?path=%2Ftmp%2Fshot.png",
    "blob:https://app.sapbot.local/1234-5678",
    "https://cdn.example.com/images/photo.webp",
    "data:image/png;base64,iVBORw0KGgo=",
    "data:image/jpeg;base64,/9j/4AAQ",
    "data:image/jpg;base64,AAAA",
    "data:image/webp;base64,UklGRg==",
    "data:image/gif;base64,R0lGODlh",
    "data:image/bmp;base64,Qk0=",
    "data:image/avif;base64,AAAA",
  ]) {
    assert.equal(isSafeMarkdownImageSrc(allowed), true, `Expected allowed: ${allowed}`);
  }

  for (const blocked of [
    "",
    "   ",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "data:image/svg+xml,<svg onload=alert(1)>",
    "data:text/html;base64,PHNjcmlwdD4=",
    "data:image/png,raw-not-base64",
    "file:///etc/passwd",
    "http://insecure.example.com/img.png",
    "javascript:alert(1)",
    "vbscript:msgbox(1)",
    "/local/relative/path.png",
    "https://example.com/x.png\n",
  ]) {
    assert.equal(isSafeMarkdownImageSrc(blocked), false, `Expected blocked: ${blocked}`);
  }
});

const SYNTHETIC_PNG_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const SYNTHETIC_BLOB_URI = "blob:https://app.sapbot.local/synthetic-fixture-id";
const SYNTHETIC_MEDIA_URI = "sapbot-media://local?path=%2Ftmp%2Fsynthetic-fixture.png";
const SYNTHETIC_HTTPS_URI = "https://example.invalid/synthetic-photo.webp";

it("MarkdownBody renders safe raster data/blob/sapbot-media/https img src and drops unsafe sources through real react-markdown", async () => {
  const markdownBodyPath = "../renderer/src/components/MarkdownBody.js";
  const { MarkdownBody } = (await import(markdownBodyPath)) as {
    MarkdownBody: ComponentType<{ content: string }>;
  };
  const markdown = [
    `![png-data](${SYNTHETIC_PNG_DATA_URI})`,
    `![blob-img](${SYNTHETIC_BLOB_URI})`,
    `![media-img](${SYNTHETIC_MEDIA_URI})`,
    `![https-img](${SYNTHETIC_HTTPS_URI})`,
    "![svg-data](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+)",
    "![file-img](file:///tmp/synthetic-secret.png)",
    "![http-img](http://example.invalid/insecure.png)",
    "![js-img](javascript:alert(1))",
    "[safe-link](https://example.invalid/docs)",
    "[js-link](javascript:alert(1))",
  ].join("\n\n");

  const html = renderToStaticMarkup(createElement(MarkdownBody, { content: markdown }));

  assert.ok(html.includes(`src="${SYNTHETIC_PNG_DATA_URI}"`), "data:image/png;base64 must render");
  assert.ok(html.includes(`src="${SYNTHETIC_BLOB_URI}"`), "blob: image src must render");
  assert.ok(
    html.includes('src="sapbot-media://local?path=%2Ftmp%2Fsynthetic-fixture.png"'),
    "sapbot-media: image src must render",
  );
  assert.ok(html.includes(`src="${SYNTHETIC_HTTPS_URI}"`), "https: image src must render");

  assert.equal(html.includes("svg+xml"), false, "data:image/svg+xml must be dropped");
  assert.equal(html.includes("file://"), false, "file:// image src must be dropped");
  assert.equal(html.includes("http://example.invalid"), false, "http:// image src must be dropped");
  assert.equal(html.includes("javascript:"), false, "javascript: URIs must be dropped");

  assert.ok(
    html.includes('href="https://example.invalid/docs"'),
    "defaultUrlTransform must preserve https link hrefs",
  );
  assert.ok(html.includes(">safe-link</a>"), "safe link label must render");
  assert.ok(html.includes('href=""'), "defaultUrlTransform must strip javascript: href on links");
});

it("classifies text, pasted-text, and PDF attachments safely while excluding active HTML/SVG inline previews", () => {
  const txtAtt: AttachmentRef = {
    id: "txt-1",
    name: "1796584735155-pasted-text.txt",
    path: "/tmp/shared/.tmp-attachments/1796584735155-pasted-text.txt",
    mimeType: "text/plain",
    sizeBytes: 5120,
  };
  const pdfAtt: AttachmentRef = {
    id: "pdf-1",
    name: "spec.pdf",
    path: "/tmp/shared/spec.pdf",
    mimeType: "application/pdf",
    sizeBytes: 2_097_152,
  };
  const htmlAtt: AttachmentRef = {
    id: "html-1",
    name: "page.html",
    path: "/tmp/shared/page.html",
    mimeType: "text/html",
    sizeBytes: 100,
  };
  const zipAtt: AttachmentRef = {
    id: "zip-1",
    name: "bundle.zip",
    path: "/tmp/shared/bundle.zip",
    mimeType: "application/zip",
    sizeBytes: 4096,
  };

  assert.equal(isTextPreviewableAttachment(txtAtt), true);
  assert.equal(isPastedTextAttachment(txtAtt), true);
  assert.equal(isPdfAttachment(pdfAtt), true);
  assert.equal(isTextPreviewableAttachment(pdfAtt), false);
  assert.equal(isTextPreviewableAttachment(htmlAtt), false);
  assert.equal(isTextPreviewableAttachment(zipAtt), false);
  assert.equal(formatAttachmentSize(5120), "5.0 KB");
  assert.equal(formatAttachmentSize(2_097_152), "2.0 MB");
  assert.equal(PASTE_AS_ATTACHMENT_THRESHOLD, 12_000);
});

it("resolveWorkspaceFileLinkHref, resolveInlineFileChipTarget, and MarkdownBody support clickable .md links and chips", async () => {
  assert.equal(isMarkdownFilePath("report.md"), true);
  assert.equal(isMarkdownFilePath("docs/plan.MDX#L12"), true);
  assert.equal(isMarkdownFilePath("notes.txt"), false);

  assert.equal(resolveWorkspaceFileLinkHref("workspace:docs/report.md"), "docs/report.md");
  assert.equal(
    resolveWorkspaceFileLinkHref("file:///data/sapbot/Agents/a/report.md"),
    "/data/sapbot/Agents/a/report.md",
  );
  assert.equal(resolveWorkspaceFileLinkHref("./summary.md"), "summary.md");
  assert.equal(resolveWorkspaceFileLinkHref("https://example.com/report.md"), null);
  assert.equal(resolveWorkspaceFileLinkHref("javascript:alert(1)"), null);

  assert.equal(resolveInlineFileChipTarget("docs/report.md"), "docs/report.md");
  assert.equal(resolveInlineFileChipTarget("bun run lint"), null);
  assert.equal(resolveInlineFileChipTarget("index.ts"), null);

  const markdownBodyPath = "../renderer/src/components/MarkdownBody.js";
  const { MarkdownBody } = (await import(markdownBodyPath)) as {
    MarkdownBody: ComponentType<{ content: string; onOpenWorkspaceFile?: (relativePath: string) => void }>;
  };

  const mdContent = [
    "[File Link](file:///tmp/synthetic-report.md)",
    "[Workspace Link](workspace:docs/summary.md)",
    "Inline path `outputs/notes.md` here.",
  ].join("\n\n");

  const html = renderToStaticMarkup(
    createElement(MarkdownBody, {
      content: mdContent,
      onOpenWorkspaceFile: () => {},
    }),
  );

  assert.ok(
    html.includes("<button") && html.includes("File Link"),
    "file:// link renders as workspace button",
  );
  assert.ok(html.includes("Workspace Link"), "workspace: link renders as workspace button");
  assert.ok(html.includes("outputs/notes.md"), "inline .md code token renders as clickable button");
});

it("serveLocalMediaRequest serves HTTP 206 byte ranges, 416 invalid ranges, and HEAD responses", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-media-proto-"));
  try {
    const mp4Path = path.join(dir, "sample.mp4");
    writeFileSync(mp4Path, "ABCDEFGHIJKLMNOP", "utf8");

    const rangeRes = serveLocalMediaRequest(mp4Path, {
      method: "GET",
      headers: new Headers({ range: "bytes=3-8" }),
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get("accept-ranges"), "bytes");
    assert.equal(rangeRes.headers.get("content-type"), "video/mp4");
    assert.equal(rangeRes.headers.get("content-range"), "bytes 3-8/16");
    assert.equal(rangeRes.headers.get("content-length"), "6");
    assert.equal(await rangeRes.text(), "DEFGHI");

    const headRes = serveLocalMediaRequest(mp4Path, {
      method: "HEAD",
      headers: new Headers(),
    });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("content-length"), "16");
    assert.equal(await headRes.text(), "");

    const badRangeRes = serveLocalMediaRequest(mp4Path, {
      method: "GET",
      headers: new Headers({ range: "bytes=999-" }),
    });
    assert.equal(badRangeRes.status, 416);
    assert.equal(badRangeRes.headers.get("content-range"), "bytes */16");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
