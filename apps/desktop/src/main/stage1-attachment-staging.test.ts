import assert from "node:assert/strict";
import { it } from "node:test";
import type { AttachmentRef } from "@sapbot/contracts";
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
