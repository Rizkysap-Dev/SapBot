import { existsSync, realpathSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app, type Shell, type WebContents } from "electron";
import { isPathWithinRoot, isTrustedAppUrl, normalizeMediaPathKey } from "./path-guards.js";

export { isPathWithinRoot, isTrustedAppUrl };

export const ALLOWED_MEDIA_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".svg",
  ".mp4",
  ".webm",
  ".mov",
  ".m4v",
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".pdf",
]);

export const MAX_LOCAL_MEDIA_BYTES = 25 * 1024 * 1024;
const MAX_AUTHORIZED_MEDIA_PATHS = 2000;

const BLOCKED_ATTACHMENT_DOWNLOAD_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".mhtml",
  ".svg",
  ".svgz",
  ".swf",
]);

const authorizedMediaPaths = new Set<string>();
const authorizedDownloadPaths = new Set<string>();
const authorizedPickedPaths = new Set<string>();

function addBoundedNormalizedPath(target: Set<string>, rawPath: string): void {
  const key = normalizeMediaPathKey(rawPath);
  target.add(key);
  if (target.size > MAX_AUTHORIZED_MEDIA_PATHS) {
    const oldest = target.values().next().value;
    if (oldest) target.delete(oldest);
  }
}

function canonicalizePickedPath(rawPath: string): string {
  try {
    return existsSync(rawPath) ? realpathSync(rawPath) : rawPath;
  } catch {
    return rawPath;
  }
}

export function authorizePickedAttachmentPaths(filePaths: readonly string[]): void {
  for (const raw of filePaths) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.includes("\0") || !path.isAbsolute(trimmed)) continue;
    addBoundedNormalizedPath(authorizedPickedPaths, canonicalizePickedPath(trimmed));
  }
}

export function isAuthorizedPickedAttachmentPath(candidatePath: string): boolean {
  const trimmed = candidatePath.trim();
  if (!trimmed || trimmed.includes("\0") || !path.isAbsolute(trimmed)) return false;
  return authorizedPickedPaths.has(normalizeMediaPathKey(canonicalizePickedPath(trimmed)));
}

export function authorizeMediaPaths(filePaths: readonly string[]): void {
  for (const raw of filePaths) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.includes("\0") || !path.isAbsolute(trimmed)) continue;
    const ext = path.extname(trimmed).toLowerCase();
    const key = normalizeMediaPathKey(trimmed);
    const lowerBase = path.basename(trimmed).toLowerCase();
    if (
      !BLOCKED_ATTACHMENT_DOWNLOAD_EXTENSIONS.has(ext) &&
      !lowerBase.endsWith(".vault-key") &&
      !lowerBase.endsWith(".db") &&
      !lowerBase.endsWith(".sqlite")
    ) {
      authorizedDownloadPaths.add(key);
      if (authorizedDownloadPaths.size > MAX_AUTHORIZED_MEDIA_PATHS) {
        const oldestDl = authorizedDownloadPaths.values().next().value;
        if (oldestDl) authorizedDownloadPaths.delete(oldestDl);
      }
    }
    if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) continue;
    authorizedMediaPaths.add(key);
    if (authorizedMediaPaths.size > MAX_AUTHORIZED_MEDIA_PATHS) {
      const oldest = authorizedMediaPaths.values().next().value;
      if (oldest) authorizedMediaPaths.delete(oldest);
    }
  }
}

export async function isAllowedMediaFile(
  candidatePath: string,
  workspaceRoot?: string,
  options?: { allowDownloads?: boolean },
): Promise<string | null> {
  if (!candidatePath.trim() || candidatePath.includes("\0")) return null;
  const ext = path.extname(candidatePath).toLowerCase();
  if (options?.allowDownloads) {
    if (BLOCKED_ATTACHMENT_DOWNLOAD_EXTENSIONS.has(ext)) {
      return null;
    }
    const lowerBase = path.basename(candidatePath).toLowerCase();
    if (lowerBase.endsWith(".vault-key") || lowerBase.endsWith(".db") || lowerBase.endsWith(".sqlite")) {
      return null;
    }
  } else if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
    return null;
  }

  const effectiveWorkspaceRoot = workspaceRoot?.trim() || path.join(os.homedir(), "SapBot");
  const allowedRoots = [effectiveWorkspaceRoot, path.join(app.getPath("userData"), "attachments")];

  try {
    if (!existsSync(candidatePath)) return null;
    const resolved = await realpath(candidatePath);

    // 1. Always permit explicitly authorized user-picked / message-attached files
    const candidateKey = normalizeMediaPathKey(candidatePath);
    const resolvedKey = normalizeMediaPathKey(resolved);
    const allowedSet = options?.allowDownloads ? authorizedDownloadPaths : authorizedMediaPaths;
    if (allowedSet.has(candidateKey) || allowedSet.has(resolvedKey)) {
      const st = await stat(resolved);
      if (st.isFile() && st.size <= MAX_LOCAL_MEDIA_BYTES) {
        return resolved;
      }
      return null;
    }

    // 2. Otherwise restrict strictly to SapBot managed directories
    for (const root of allowedRoots) {
      if (!existsSync(root)) continue;
      const normalizedRoot = await realpath(root);
      if (isPathWithinRoot(resolved, normalizedRoot)) {
        const st = await stat(resolved);
        if (st.isFile() && st.size <= MAX_LOCAL_MEDIA_BYTES) {
          return resolved;
        }
        return null;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function isHttpOrHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function hardenAppWebContents(wc: WebContents, rendererIndexPath: string, electronShell: Shell): void {
  wc.setWindowOpenHandler(({ url }) => {
    if (isHttpOrHttpsUrl(url)) {
      void electronShell.openExternal(url);
    }
    return { action: "deny" };
  });

  const isAllowedAppNavigation = (targetUrl: string): boolean =>
    isTrustedAppUrl(targetUrl, rendererIndexPath);

  wc.on("will-navigate", (event, targetUrl) => {
    if (!isAllowedAppNavigation(targetUrl)) {
      event.preventDefault();
    }
  });

  wc.on("will-redirect", (event, targetUrl) => {
    if (!isAllowedAppNavigation(targetUrl)) {
      event.preventDefault();
    }
  });
}
