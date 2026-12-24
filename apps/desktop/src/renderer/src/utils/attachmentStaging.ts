import type { AttachmentRef } from "@sapbot/contracts";
import {
  isBlockedStageAttachmentName,
  MAX_COMPOSER_ATTACHMENTS,
  MAX_STAGE_BINARY_BYTES,
  MAX_STAGE_CONTENT_CHARS,
} from "../../../shared/attachment-helpers.js";
import type { FilePreviewResult } from "../../../shared/desktop-api.js";

export {
  BLOCKED_STAGE_ATTACHMENT_EXTENSIONS,
  formatAttachmentSize,
  formatWorkspaceFilePreviewError,
  getNormalizedExtension,
  isBlockedStageAttachmentName,
  isMarkdownFilePath,
  isPastedTextAttachment,
  isPdfAttachment,
  isSafeInlineImageAttachment,
  isSafeMarkdownImageSrc,
  isTextPreviewableAttachment,
  isVideoAttachment,
  MAX_COMPOSER_ATTACHMENTS,
  MAX_STAGE_BINARY_BYTES,
  MAX_STAGE_CONTENT_CHARS,
  MAX_TEXT_PREVIEW_CHARS,
  mediaDownloadUrlForAttachment,
  mediaUrlForAttachment,
  PASTE_AS_ATTACHMENT_THRESHOLD,
  resolveInlineFileChipTarget,
  resolveWorkspaceFileLinkHref,
} from "../../../shared/attachment-helpers.js";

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

export function isAudioAttachment(att: AttachmentRef): boolean {
  const mime = att.mimeType.toLowerCase();
  if (mime.startsWith("audio/")) return true;
  return /\.(?:mp3|wav|ogg|m4a|aac|flac)$/i.test(att.name.trim());
}

/**
 * Converts a binary/media `FilePreviewResult` into an `AttachmentRef` for `AttachmentPreviewModal`.
 */
export function buildPreviewAttachmentFromFilePreview(
  relPath: string,
  res: FilePreviewResult,
): AttachmentRef {
  const targetPath = (res.resolvedPath ?? relPath).trim();
  const baseName = targetPath.split(/[\\/]/).filter(Boolean).pop() ?? targetPath;
  return {
    id: `preview-${baseName}-${targetPath.length}`,
    name: baseName,
    path: targetPath,
    mimeType: res.mimeType ?? "application/octet-stream",
    sizeBytes: res.sizeBytes ?? 0,
  };
}
