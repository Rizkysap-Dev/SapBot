import type { AttachmentRef } from "@sapbot/contracts";

export const MAX_STAGE_BINARY_BYTES = 9_000_000;
export const MAX_STAGE_CONTENT_CHARS = 12_000_000;
export const MAX_COMPOSER_ATTACHMENTS = 10;
export const PASTE_AS_ATTACHMENT_THRESHOLD = 12_000;
export const MAX_TEXT_PREVIEW_CHARS = 200_000;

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

const TEXT_PREVIEW_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".mdx",
  ".json",
  ".jsonl",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".conf",
  ".cfg",
  ".log",
  ".csv",
  ".tsv",
  ".sql",
  ".xml",
  ".css",
  ".scss",
  ".less",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".c",
  ".cpp",
  ".cc",
  ".h",
  ".hpp",
  ".swift",
  ".kt",
  ".sh",
  ".zsh",
  ".bash",
  ".rb",
  ".php",
  ".diff",
  ".patch",
  ".dockerfile",
]);

const UNSAFE_INLINE_PREVIEW_MIME_TYPES = new Set(["text/html", "application/xhtml+xml", "image/svg+xml"]);

export function isPdfAttachment(att: AttachmentRef): boolean {
  const mime = att.mimeType.toLowerCase();
  return mime === "application/pdf" || getNormalizedExtension(att.name) === ".pdf";
}

export function isTextPreviewableAttachment(att: AttachmentRef): boolean {
  if (isSafeInlineImageAttachment(att) || isVideoAttachment(att) || isPdfAttachment(att)) {
    return false;
  }
  const mime = att.mimeType.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  if (UNSAFE_INLINE_PREVIEW_MIME_TYPES.has(mime)) {
    return false;
  }
  const ext = getNormalizedExtension(att.name);
  if (
    ext === ".html" ||
    ext === ".htm" ||
    ext === ".xhtml" ||
    ext === ".mhtml" ||
    ext === ".svg" ||
    ext === ".svgz"
  ) {
    return false;
  }
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/ld+json" ||
    mime === "application/xml" ||
    mime === "application/javascript" ||
    mime === "application/typescript" ||
    mime === "application/x-yaml" ||
    mime === "application/yaml" ||
    mime === "application/toml"
  ) {
    return true;
  }
  if (TEXT_PREVIEW_EXTENSIONS.has(ext)) {
    return true;
  }
  const base = att.name.trim().toLowerCase();
  return base === "dockerfile" || base === "makefile" || base === "readme" || base === "license";
}

export function isPastedTextAttachment(att: AttachmentRef): boolean {
  const lower = att.name.trim().toLowerCase();
  return lower === "pasted-text.txt" || lower.endsWith("-pasted-text.txt");
}

export function formatAttachmentSize(sizeBytes?: number | null): string {
  if (!sizeBytes || !Number.isFinite(sizeBytes) || sizeBytes <= 0) return "";
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function mediaUrlForAttachment(att: AttachmentRef): string {
  return `sapbot-media://local?path=${encodeURIComponent(att.path)}`;
}

export function mediaDownloadUrlForAttachment(att: AttachmentRef): string {
  return `sapbot-media://local?download=1&path=${encodeURIComponent(att.path)}`;
}

const SAFE_DATA_IMAGE_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif);base64,[a-z0-9+/=\s]+$/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates Markdown `<img src>` URIs to permit only `sapbot-media:`, `blob:`, `https:`,
 * or base64-encoded raster `data:image/(png|jpeg|jpg|webp|gif|bmp|avif)` URIs.
 * Rejects `data:image/svg+xml`, `file://`, `http://`, `javascript:`, and relative paths.
 */
export function isSafeMarkdownImageSrc(rawSrc: string | undefined | null): boolean {
  if (!rawSrc || hasControlChar(rawSrc)) return false;
  const trimmed = rawSrc.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase().startsWith("data:")) {
    return SAFE_DATA_IMAGE_URL_RE.test(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "sapbot-media:" || parsed.protocol === "blob:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const MARKDOWN_EXTS = new Set([".md", ".markdown", ".mdx"]);
const INLINE_CHIP_DOC_EXT_RE =
  /\.(?:md|markdown|mdx|txt|csv|pdf|json|yaml|yml|toml|log|png|jpe?g|webp|gif|mp4|mov|webm)(?:[?#][^\s]*)?$/i;
const INLINE_CHIP_PATH_CODE_EXT_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|py|sh|sql|html|css|xml|svg)(?:[?#][^\s]*)?$/i;

/** Return true when a file path or name refers to a Markdown document (`.md`, `.markdown`, `.mdx`). */
export function isMarkdownFilePath(filePath: string | undefined | null): boolean {
  if (!filePath) return false;
  const withoutHashOrQuery = filePath.trim().split(/[?#]/)[0]?.trim() ?? "";
  if (!withoutHashOrQuery) return false;
  const lastDot = withoutHashOrQuery.lastIndexOf(".");
  if (lastDot < 0) return false;
  return MARKDOWN_EXTS.has(withoutHashOrQuery.slice(lastDot).toLowerCase());
}

/**
 * Extract a local or workspace file reference from a Markdown link `href`
 * (`workspace:...`, `file:///...`, `/abs/path`, or relative file paths like `docs/report.md`).
 * Returns null for web URLs (`http:`, `https:`), mailto links, hash anchors, and dangerous schemes.
 */
export function resolveWorkspaceFileLinkHref(rawHref: string | undefined | null): string | null {
  if (!rawHref || hasControlChar(rawHref)) return null;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  if (/^workspace:/i.test(trimmed)) {
    const rel = trimmed.slice("workspace:".length).trim().replace(/^\.\//, "");
    return rel || null;
  }
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "file:") return null;
      if (parsed.hostname && parsed.hostname.toLowerCase() !== "localhost") {
        return null;
      }
      return decodeURIComponent(parsed.pathname);
    } catch {
      return null;
    }
  }
  if (/^(?:https?|mailto|javascript|vbscript|data|blob):/i.test(trimmed) || trimmed.includes("://")) {
    return null;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return null;
  }
  return trimmed.replace(/^\.\//, "") || null;
}

/**
 * Return a workspace file path when an inline code span (e.g. `` `report.md` ``) cleanly names
 * a previewable document path without spaces or shell metacharacters.
 */
export function resolveInlineFileChipTarget(rawCode: string | undefined | null): string | null {
  if (!rawCode || hasControlChar(rawCode)) return null;
  const trimmed = rawCode.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (/[;&|><`$()[\]"'=]/.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) return null;
  if (/^workspace:/i.test(trimmed)) {
    return resolveWorkspaceFileLinkHref(trimmed);
  }
  const hasPathSep = trimmed.includes("/") || trimmed.includes("\\");
  if (!INLINE_CHIP_DOC_EXT_RE.test(trimmed) && !(hasPathSep && INLINE_CHIP_PATH_CODE_EXT_RE.test(trimmed))) {
    return null;
  }
  return resolveWorkspaceFileLinkHref(trimmed);
}

/**
 * Extract likely directory paths mentioned in the same Markdown message so bare filename chips
 * like `` `README_FACT_SUMMARY.md` `` automatically resolve against nearby folder context
 * (e.g. `` `/data/sapbot/SapBot/Shared/affiliate-benchmark-v2/` ``).
 */
export function extractDirectoryContextCandidates(
  markdownContent: string | undefined | null,
  targetPath: string,
): string[] {
  const cleanTarget = targetPath.trim();
  if (!cleanTarget || cleanTarget.includes("/") || cleanTarget.includes("\\")) {
    return cleanTarget ? [cleanTarget] : [];
  }
  if (!markdownContent) return [cleanTarget];

  const dirMatches: Array<{ dir: string; index: number }> = [];
  // Match absolute Unix paths or Shared/Agents relative directory references ending in `/` or inside backticks
  const dirRe =
    /(?:`((?:\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/?|(?:Shared|Agents)\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/?))`|(\/(?:data|Users|home|opt|srv|var|tmp)\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*\/))/g;
  for (const m of markdownContent.matchAll(dirRe)) {
    const raw = (m[1] ?? m[2] ?? "").trim();
    if (!raw || raw.includes("..")) continue;
    // Skip paths that themselves end with a known file extension (take their parent directory instead)
    const stripped = raw.replace(/\/+$/, "");
    if (!stripped) continue;
    let dir = stripped;
    if (INLINE_CHIP_DOC_EXT_RE.test(stripped)) {
      const lastSlash = stripped.lastIndexOf("/");
      if (lastSlash <= 0) continue;
      dir = stripped.slice(0, lastSlash);
    }
    if (dir) {
      dirMatches.push({ dir, index: m.index ?? 0 });
    }
  }

  if (dirMatches.length === 0) return [cleanTarget];

  const targetPos = markdownContent.indexOf(cleanTarget);
  const before =
    targetPos >= 0 ? dirMatches.filter((d) => d.index < targetPos).sort((a, b) => b.index - a.index) : [];
  const after =
    targetPos >= 0
      ? dirMatches.filter((d) => d.index >= targetPos).sort((a, b) => a.index - b.index)
      : dirMatches;

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...before, ...after]) {
    const joined = `${item.dir}/${cleanTarget}`;
    if (!seen.has(joined)) {
      seen.add(joined);
      out.push(joined);
    }
  }
  out.push(cleanTarget);
  return out;
}

/**
 * Format workspace file preview errors into concise, user-friendly messages without exposing
 * misleading raw fallback `ENOENT: stat '/.../Agents/<other-agent>/...'` paths when a referenced
 * file does not exist yet.
 */
export function formatWorkspaceFilePreviewError(
  primaryPath: string,
  error: unknown,
  t: (en: string, id: string) => string,
): string {
  const cleanPath = primaryPath.trim();
  const baseName = cleanPath.split(/[\\/]/).filter(Boolean).pop() || cleanPath || "file";
  const rawMessage = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const stripped = rawMessage
    .replace(/^Error invoking remote method '[^']+':\s*/i, "")
    .replace(/^Error:\s*/i, "")
    .trim();

  const isNotFound =
    !stripped || /\bENOENT\b|no such file or directory|file not found|\bnot found\b|\b404\b/i.test(stripped);

  if (isNotFound) {
    if (cleanPath.includes("/") || cleanPath.includes("\\")) {
      return t(
        `File "${baseName}" has not been created yet or was not found at "${cleanPath}".`,
        `Berkas "${baseName}" belum tersedia atau tidak ditemukan di "${cleanPath}".`,
      );
    }
    return t(
      `File "${baseName}" was not found in the workspace or Shared folder yet.`,
      `Berkas "${baseName}" belum ditemukan di ruang kerja maupun folder Shared.`,
    );
  }

  return (
    stripped ||
    t(`File "${baseName}" could not be opened.`, `Berkas "${baseName}" tidak ditemukan atau gagal dibuka.`)
  );
}
