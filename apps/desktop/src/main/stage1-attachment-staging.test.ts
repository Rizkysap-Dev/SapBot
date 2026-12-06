import assert from "node:assert/strict";
import { it } from "node:test";
import type { AttachmentRef } from "@sapbot/contracts";
import { type ComponentType, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  isBlockedStageAttachmentName,
  isSafeInlineImageAttachment,
  isSafeMarkdownImageSrc,
  isVideoAttachment,
  mediaDownloadUrlForAttachment,
  mediaUrlForAttachment,
} from "../shared/attachment-helpers.js";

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
