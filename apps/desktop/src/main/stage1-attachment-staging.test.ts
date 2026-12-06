import assert from "node:assert/strict";
import { it } from "node:test";
import type { AttachmentRef } from "@sapbot/contracts";
import {
  isBlockedStageAttachmentName,
  isSafeInlineImageAttachment,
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
