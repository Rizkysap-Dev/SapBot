import type { AttachmentRef } from "@sapbot/contracts";

export const MAX_STAGE_BINARY_BYTES = 9_000_000;
export const MAX_STAGE_CONTENT_CHARS = 12_000_000;
export const MAX_COMPOSER_ATTACHMENTS = 10;

export const BLOCKED_STAGE_ATTACHMENT_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".mhtml",
  ".svg",
  ".svgz",
  ".swf",
  ".hta",
  ".exe",
  ".dll",
  ".com",
  ".msi",
  ".msp",
  ".scr",
  ".pif",
  ".cpl",
  ".app",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
  ".appimage",
  ".run",
  ".bin",
  ".jar",
  ".lnk",
  ".reg",
  ".bat",
  ".cmd",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".mjs",
  ".cjs",
  ".wsf",
  ".wsh",
  ".ps1",
  ".psm1",
  ".psd1",
  ".sh",
  ".bash",
  ".zsh",
  ".csh",
  ".ksh",
  ".fish",
  ".command",
  ".tool",
  ".scpt",
  ".applescript",
  ".py",
  ".pyc",
  ".rb",
  ".pl",
  ".php",
  ".asp",
  ".aspx",
  ".jsp",
]);

export function getNormalizedExtension(fileName: string): string {
  const cleaned = fileName.trim().replace(/[. ]+$/, "");
  const dotIdx = cleaned.lastIndexOf(".");
  if (dotIdx <= 0) return "";
  return cleaned.slice(dotIdx).toLowerCase();
}

export function isBlockedStageAttachmentName(fileName: string): string | null {
  const ext = getNormalizedExtension(fileName);
  if (ext && BLOCKED_STAGE_ATTACHMENT_EXTENSIONS.has(ext)) {
    return ext;
  }
  return null;
}

export function isSafeInlineImageAttachment(att: AttachmentRef): boolean {
  const mime = att.mimeType.toLowerCase();
  const lower = att.name.toLowerCase();
  if (mime === "image/svg+xml" || /\.svgz?$/iu.test(lower)) {
    return false;
  }
  return mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp|avif)$/iu.test(lower);
}

export function isVideoAttachment(att: AttachmentRef): boolean {
  const mime = att.mimeType.toLowerCase();
  return mime.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/iu.test(att.name);
}

export function mediaUrlForAttachment(att: AttachmentRef): string {
  return `sapbot-media://local?path=${encodeURIComponent(att.path)}`;
}

export function mediaDownloadUrlForAttachment(att: AttachmentRef): string {
  return `sapbot-media://local?download=1&path=${encodeURIComponent(att.path)}`;
}
