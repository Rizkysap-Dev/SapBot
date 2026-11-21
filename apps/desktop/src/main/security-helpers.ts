import { existsSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, type Shell, type WebContents } from "electron";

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

const authorizedMediaPaths = new Set<string>();

export function authorizeMediaPaths(filePaths: readonly string[]): void {
  for (const raw of filePaths) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.includes("\0") || !path.isAbsolute(trimmed)) continue;
    const ext = path.extname(trimmed).toLowerCase();
    if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) continue;
    authorizedMediaPaths.add(path.resolve(trimmed));
    if (authorizedMediaPaths.size > MAX_AUTHORIZED_MEDIA_PATHS) {
      const oldest = authorizedMediaPaths.values().next().value;
      if (oldest) authorizedMediaPaths.delete(oldest);
    }
  }
}

export async function isAllowedMediaFile(
  candidatePath: string,
  workspaceRoot?: string,
): Promise<string | null> {
  if (!candidatePath.trim() || candidatePath.includes("\0")) return null;
  const ext = path.extname(candidatePath).toLowerCase();
  if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
    return null;
  }

  const effectiveWorkspaceRoot = workspaceRoot?.trim() || path.join(os.homedir(), "SapBot");
  const allowedRoots = [effectiveWorkspaceRoot, path.join(app.getPath("userData"), "attachments")];

  try {
    if (!existsSync(candidatePath)) return null;
    const resolved = await realpath(candidatePath);

    // 1. Always permit explicitly authorized user-picked / message-attached files
    const candidateAbs = path.resolve(candidatePath);
    if (authorizedMediaPaths.has(candidateAbs) || authorizedMediaPaths.has(resolved)) {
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
      if (resolved === normalizedRoot || resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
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

  const isAllowedAppNavigation = (targetUrl: string): boolean => {
    const devUrl = process.env.ELECTRON_RENDERER_URL;
    if (devUrl) {
      try {
        if (new URL(targetUrl).origin === new URL(devUrl).origin) {
          return true;
        }
      } catch {
        // Fall through
      }
    }
    const rendererUrl = pathToFileURL(rendererIndexPath).toString();
    return (
      targetUrl === rendererUrl ||
      targetUrl.startsWith(`${rendererUrl}#`) ||
      targetUrl.startsWith(`${rendererUrl}?`)
    );
  };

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
