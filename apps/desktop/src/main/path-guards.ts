import path from "node:path";
import { pathToFileURL } from "node:url";

export function normalizeMediaPathKey(filePath: string, platform = process.platform): string {
  const resolved = platform === "win32" ? path.win32.resolve(filePath) : path.resolve(filePath);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function isPathWithinRoot(
  candidatePath: string,
  rootPath: string,
  platform = process.platform,
): boolean {
  const sep = platform === "win32" ? "\\" : path.sep;
  const candidateNorm = normalizeMediaPathKey(candidatePath, platform);
  const rootNorm = normalizeMediaPathKey(rootPath, platform);
  const rootTrimmed = rootNorm.endsWith(sep) ? rootNorm : `${rootNorm}${sep}`;
  return candidateNorm === rootNorm || candidateNorm.startsWith(rootTrimmed);
}

export function normalizeRemoteApiPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (
    !trimmed ||
    !trimmed.startsWith("/api/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\r") ||
    trimmed.includes("\n") ||
    trimmed.includes("\\")
  ) {
    return null;
  }
  const [pathOnly] = trimmed.split(/[?#]/, 1);
  if (!pathOnly) return null;
  for (const segment of pathOnly.split("/")) {
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (decoded === ".." || decoded.includes("/") || decoded.includes("\\")) {
      return null;
    }
  }
  try {
    const parsed = new URL(trimmed, "http://sapbot.local");
    if (parsed.origin !== "http://sapbot.local") {
      return null;
    }
    if (!parsed.pathname.startsWith("/api/")) {
      return null;
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

export function isTrustedAppUrl(targetUrl: string, rendererIndexPath: string): boolean {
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
}
