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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

export async function stageDroppedFiles(
  files: readonly File[],
  t: (en: string, id: string) => string,
  remainingSlots = MAX_COMPOSER_ATTACHMENTS,
): Promise<{ staged: AttachmentRef[]; previews: Record<string, string>; errors: string[] }> {
  const staged: AttachmentRef[] = [];
  const previews: Record<string, string> = {};
  const errors: string[] = [];

  if (remainingSlots <= 0) {
    errors.push(
      t(
        `Maximum ${MAX_COMPOSER_ATTACHMENTS} attachments per message.`,
        `Maksimal ${MAX_COMPOSER_ATTACHMENTS} lampiran per pesan.`,
      ),
    );
    return { staged, previews, errors };
  }

  const slice = files.slice(0, remainingSlots);
  if (files.length > remainingSlots) {
    errors.push(
      t(
        `Only the first ${remainingSlots} file(s) were added (max ${MAX_COMPOSER_ATTACHMENTS}).`,
        `Hanya ${remainingSlots} berkas pertama yang ditambahkan (maksimal ${MAX_COMPOSER_ATTACHMENTS}).`,
      ),
    );
  }

  for (const file of slice) {
    const fileName = file.name?.trim() || `attachment-${Date.now()}`;
    const blockedExt = isBlockedStageAttachmentName(fileName);
    if (blockedExt) {
      errors.push(
        t(
          `"${fileName}" was rejected: active/script file type (${blockedExt}) is blocked.`,
          `"${fileName}" ditolak: tipe berkas aktif/skrip (${blockedExt}) diblokir.`,
        ),
      );
      continue;
    }
    if (file.size === 0) {
      errors.push(
        t(
          `"${fileName}" is empty and cannot be attached.`,
          `"${fileName}" kosong dan tidak dapat dilampirkan.`,
        ),
      );
      continue;
    }
    if (file.size > MAX_STAGE_BINARY_BYTES) {
      errors.push(
        t(
          `"${fileName}" exceeds the 9 MB staged file limit.`,
          `"${fileName}" melebihi batas ukuran unggah 9 MB.`,
        ),
      );
      continue;
    }

    try {
      const dataUrl = await readFileAsDataUrl(file);
      const b64 = dataUrl.split(",")[1] ?? "";
      if (!b64 || b64.length > MAX_STAGE_CONTENT_CHARS) {
        errors.push(
          t(
            `"${fileName}" exceeds the 12M character transfer limit.`,
            `"${fileName}" melebihi batas transfer 12 juta karakter.`,
          ),
        );
        continue;
      }
      const ref = await window.sapbot.stageTempAttachment(fileName, b64, false);
      if (file.type.startsWith("image/") && file.type !== "image/svg+xml" && dataUrl) {
        previews[ref.id] = dataUrl;
      }
      staged.push(ref);
    } catch (err) {
      errors.push(
        err instanceof Error
          ? err.message
          : t(`Failed to stage "${fileName}".`, `Gagal menyiapkan "${fileName}".`),
      );
    }
  }

  return { staged, previews, errors };
}
