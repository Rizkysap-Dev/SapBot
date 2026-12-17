import type { UpdateCheckResult } from "@sapbot/contracts";

interface SemverParts {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

export function parseSemver(raw: string): SemverParts | null {
  const clean = raw.trim().replace(/^v/i, "");
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

function comparePrerelease(aPre: string, bPre: string): number {
  const aParts = aPre.split(".");
  const bParts = bPre.split(".");
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i += 1) {
    const aPart = aParts[i];
    const bPart = bParts[i];
    if (aPart === undefined) return -1;
    if (bPart === undefined) return 1;
    if (aPart === bPart) continue;
    const aIsNum = /^\d+$/.test(aPart);
    const bIsNum = /^\d+$/.test(bPart);
    if (aIsNum && bIsNum) {
      const aNum = Number(aPart);
      const bNum = Number(bPart);
      if (aNum !== bNum) return aNum > bNum ? 1 : -1;
      continue;
    }
    if (aIsNum !== bIsNum) {
      return aIsNum ? -1 : 1;
    }
    return aPart < bPart ? -1 : 1;
  }
  return 0;
}

export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return aRaw.localeCompare(bRaw);
  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;
  if (a.prerelease === b.prerelease) return 0;
  if (a.prerelease === null) return 1;
  if (b.prerelease === null) return -1;
  return comparePrerelease(a.prerelease, b.prerelease);
}

export interface GitHubReleasePayload {
  tag_name?: string;
  name?: string;
  html_url?: string;
  body?: string;
  prerelease?: boolean;
  draft?: boolean;
  published_at?: string;
}

export function selectReleaseForTrack(
  releases: readonly GitHubReleasePayload[],
  currentVersion: string,
  track: "Stable" | "Preview",
  checkedAt = new Date().toISOString(),
): UpdateCheckResult {
  const candidates = releases.filter((r) => !r.draft && (track === "Preview" || !r.prerelease));
  if (candidates.length === 0) {
    return {
      status: "up-to-date",
      track,
      currentVersion,
      latestVersion: currentVersion,
      releaseUrl: null,
      releaseNotes: null,
      publishedAt: null,
      checkedAt,
      error: null,
    };
  }

  let best: GitHubReleasePayload = candidates[0] as GitHubReleasePayload;
  for (const rel of candidates.slice(1)) {
    const bestTag = best.tag_name ?? best.name ?? "0.0.0";
    const relTag = rel.tag_name ?? rel.name ?? "0.0.0";
    if (compareSemver(relTag, bestTag) > 0) {
      best = rel;
    }
  }

  const latestTag = (best.tag_name ?? best.name ?? currentVersion).replace(/^v/i, "");
  const isNewer = compareSemver(latestTag, currentVersion) > 0;

  return {
    status: isNewer ? "update-available" : "up-to-date",
    track,
    currentVersion,
    latestVersion: latestTag,
    releaseUrl: best.html_url ?? null,
    releaseNotes: best.body ?? null,
    publishedAt: best.published_at ?? null,
    checkedAt,
    error: null,
  };
}

export const DEFAULT_UPDATE_REPO_SLUG = "Rizkysap-Dev/SapBot";

function resolveUpdateRepoSlug(explicitSlug?: string): string {
  if (explicitSlug !== undefined) {
    const trimmed = explicitSlug.trim();
    return /^(off|none|false|disabled|0)$/i.test(trimmed) ? "" : trimmed;
  }
  const envVal = process.env.SAPBOT_UPDATE_REPO;
  if (envVal !== undefined) {
    const trimmed = envVal.trim();
    if (/^(off|none|false|disabled|0)$/i.test(trimmed)) {
      return "";
    }
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return DEFAULT_UPDATE_REPO_SLUG;
}

export async function checkGitHubReleasesUpdate(options: {
  currentVersion: string;
  track: "Stable" | "Preview";
  repoSlug?: string;
}): Promise<UpdateCheckResult> {
  const checkedAt = new Date().toISOString();
  const repoSlug = resolveUpdateRepoSlug(options.repoSlug);
  const slugParts = repoSlug.split("/");
  const isValidSlug =
    slugParts.length === 2 &&
    /^[A-Za-z0-9._-]+$/u.test(slugParts[0] ?? "") &&
    /^[A-Za-z0-9._-]+$/u.test(slugParts[1] ?? "") &&
    slugParts[0] !== "." &&
    slugParts[0] !== ".." &&
    slugParts[1] !== "." &&
    slugParts[1] !== "..";
  if (!isValidSlug) {
    return {
      status: "up-to-date",
      track: options.track,
      currentVersion: options.currentVersion,
      latestVersion: options.currentVersion,
      releaseUrl: null,
      releaseNotes:
        "Local clean-room build active. Set SAPBOT_UPDATE_REPO=owner/repo for GitHub Releases feed.",
      publishedAt: null,
      checkedAt,
      error: null,
    };
  }

  try {
    const response = await fetch(`https://api.github.com/repos/${repoSlug}/releases?per_page=10`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "SapBot-Desktop-Updater",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return {
        status: "unavailable",
        track: options.track,
        currentVersion: options.currentVersion,
        latestVersion: null,
        releaseUrl: null,
        releaseNotes: null,
        publishedAt: null,
        checkedAt,
        error: `GitHub Releases returned HTTP ${response.status}`,
      };
    }
    const payload = (await response.json()) as GitHubReleasePayload[];
    return selectReleaseForTrack(payload, options.currentVersion, options.track, checkedAt);
  } catch (err) {
    return {
      status: "unavailable",
      track: options.track,
      currentVersion: options.currentVersion,
      latestVersion: null,
      releaseUrl: null,
      releaseNotes: null,
      publishedAt: null,
      checkedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
