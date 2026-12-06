import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ManagedRuntimePlatform = "darwin-arm64" | "darwin-x64" | "linux-x64" | "linux-arm64";

export interface ManagedInstallResult {
  ok: boolean;
  output: string;
  binaryPath?: string | null;
  version?: string | null;
}

export interface ManagedInstallerDeps {
  fetchImpl?: typeof fetch;
  runtimesRoot?: string;
  platform?: NodeJS.Platform;
  arch?: string;
}

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA256_DIGEST_RE = /^sha256:([0-9a-f]{64})$/i;

export function resolveManagedRuntimePlatform(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ManagedRuntimePlatform | null {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (platform === "darwin" && arch === "x64") return "darwin-x64";
  if (platform === "linux" && arch === "x64") return "linux-x64";
  if (platform === "linux" && arch === "arm64") return "linux-arm64";
  return null;
}

export function getManagedRuntimesRoot(explicitRoot?: string): string {
  if (explicitRoot?.trim()) {
    return explicitRoot.trim();
  }
  const dataDir = process.env.SAPBOT_DATA_DIR?.trim();
  if (dataDir) {
    return path.join(dataDir, "provider-runtimes");
  }
  const home = os.homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "SapBot", "provider-runtimes");
  }
  return path.join(home, ".sapbot", "provider-runtimes");
}

async function computeFileSha256(filePath: string): Promise<string> {
  const { createReadStream } = await import("node:fs");
  const hash = createHash("sha256");
  const stream = createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

async function downloadToFile(
  url: string,
  destPath: string,
  fetchImpl: typeof fetch,
  expectedSha256?: string | null,
): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") {
    throw new Error(`Refusing non-HTTPS runtime download URL: ${url}`);
  }
  const response = await fetchImpl(url, {
    headers: {
      "User-Agent": "SapBot-Runtime-Installer/1.0",
      Accept: "*/*",
    },
    redirect: "follow",
  });
  if (!response.ok || !response.body) {
    throw new Error(`Download failed (${response.status} ${response.statusText}) for ${url}`);
  }
  await mkdir(path.dirname(destPath), { recursive: true });
  const ws = createWriteStream(destPath);
  await pipeline(response.body as unknown as NodeJS.ReadableStream, ws);

  const info = await stat(destPath);
  if (info.size <= 0) {
    throw new Error(`Downloaded runtime archive is empty: ${url}`);
  }

  if (expectedSha256) {
    const actual = await computeFileSha256(destPath);
    if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
      throw new Error(
        `SHA-256 verification failed for ${path.basename(destPath)} (expected ${expectedSha256}, got ${actual}).`,
      );
    }
  }
}

async function findExecutableRecursive(
  rootDir: string,
  candidateNames: readonly string[],
): Promise<string | null> {
  const queue: string[] = [rootDir];
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) continue;
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(fullPath);
        continue;
      }
      if (candidateNames.includes(entry.name)) {
        return fullPath;
      }
    }
  }
  return null;
}

const ANTIGRAVITY_ASSET_SUFFIX: Record<ManagedRuntimePlatform, string> = {
  "darwin-arm64": "mac_arm64",
  "darwin-x64": "mac_x64",
  "linux-x64": "linux_x64",
  "linux-arm64": "linux_arm64",
};

const GROK_TARGET_SUFFIX: Record<ManagedRuntimePlatform, string> = {
  "darwin-arm64": "macos-aarch64",
  "darwin-x64": "macos-x86_64",
  "linux-x64": "linux-x86_64",
  "linux-arm64": "linux-aarch64",
};

const MISTRAL_TARGET_SUFFIX: Record<ManagedRuntimePlatform, string> = {
  "darwin-arm64": "darwin-aarch64",
  "darwin-x64": "darwin-x86_64",
  "linux-x64": "linux-x86_64",
  "linux-arm64": "linux-aarch64",
};

interface GitHubLatestRelease {
  tag_name?: unknown;
  assets?: Array<{
    name?: unknown;
    browser_download_url?: unknown;
    digest?: unknown;
  }>;
}

async function fetchLatestGitHubAsset(
  repo: string,
  matchAssetName: (version: string) => string,
  fetchImpl: typeof fetch,
): Promise<{ version: string; assetName: string; url: string; sha256: string | null }> {
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const response = await fetchImpl(apiUrl, {
    headers: {
      "User-Agent": "SapBot-Runtime-Installer/1.0",
      Accept: "application/vnd.github+json",
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub release lookup failed (${response.status}) for ${repo}`);
  }
  const release = (await response.json()) as GitHubLatestRelease;
  const rawTag = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  const version = rawTag.replace(/^v/i, "");
  if (!version || !SEMVER_RE.test(version)) {
    throw new Error(`Invalid release tag "${rawTag}" from ${repo}`);
  }
  const expectedName = matchAssetName(version);
  const asset = (release.assets ?? []).find((entry) => entry.name === expectedName);
  const downloadUrl =
    typeof asset?.browser_download_url === "string" && asset.browser_download_url.startsWith("https://")
      ? asset.browser_download_url
      : `https://github.com/${repo}/releases/download/${encodeURIComponent(rawTag)}/${encodeURIComponent(expectedName)}`;
  const rawDigest = typeof asset?.digest === "string" ? asset.digest.trim() : "";
  const shaMatch = rawDigest.match(SHA256_DIGEST_RE);
  return {
    version,
    assetName: expectedName,
    url: downloadUrl,
    sha256: shaMatch?.[1] ?? null,
  };
}

async function moveAcrossMounts(src: string, dest: string, isDirectory: boolean): Promise<void> {
  try {
    await rename(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code !== "EXDEV") throw err;
    await cp(src, dest, { recursive: isDirectory, force: true });
    await rm(src, { recursive: true, force: true });
  }
}

async function createStagingDir(runtimesRoot: string, providerId: string): Promise<string> {
  const stagingRoot = path.join(runtimesRoot, ".staging");
  await mkdir(stagingRoot, { recursive: true });
  return mkdtemp(path.join(stagingRoot, `${providerId}-`));
}

async function installTarballRuntime(params: {
  providerId: string;
  platform: ManagedRuntimePlatform;
  version: string;
  url: string;
  expectedSha256: string | null;
  candidateBinaries: readonly string[];
  targetBinaryName: string;
  deps: ManagedInstallerDeps;
  preserveTreeInBin?: boolean;
}): Promise<ManagedInstallResult> {
  const fetchImpl = params.deps.fetchImpl ?? fetch;
  const runtimesRoot = getManagedRuntimesRoot(params.deps.runtimesRoot);
  const stagingParent = await createStagingDir(runtimesRoot, params.providerId);
  const archivePath = path.join(stagingParent, "archive.tar.gz");
  const extractDir = path.join(stagingParent, "extract");
  const installDir = path.join(runtimesRoot, params.providerId, params.platform, params.version);
  const binDir = path.join(installDir, "bin");

  try {
    await downloadToFile(params.url, archivePath, fetchImpl, params.expectedSha256);
    await mkdir(extractDir, { recursive: true });
    await execFileAsync("tar", ["-xzf", archivePath, "-C", extractDir], {
      timeout: 60_000,
    });

    const foundBin = await findExecutableRecursive(extractDir, params.candidateBinaries);
    if (!foundBin) {
      throw new Error(
        `Archive for ${params.providerId} did not contain executable (${params.candidateBinaries.join(", ")}).`,
      );
    }

    if (existsSync(installDir)) {
      await rm(installDir, { recursive: true, force: true });
    }
    await mkdir(path.dirname(installDir), { recursive: true });

    if (params.preserveTreeInBin) {
      const sourceDir = path.dirname(foundBin);
      await mkdir(installDir, { recursive: true });
      await moveAcrossMounts(sourceDir, binDir, true);
    } else {
      await mkdir(binDir, { recursive: true });
      await moveAcrossMounts(foundBin, path.join(binDir, params.targetBinaryName), false);
    }

    const finalBin = path.join(binDir, params.targetBinaryName);
    await chmod(finalBin, 0o755);

    return {
      ok: true,
      version: params.version,
      binaryPath: finalBin,
      output: `Installed ${params.providerId} v${params.version} (${params.platform}) to ${finalBin}`,
    };
  } finally {
    await rm(stagingParent, { recursive: true, force: true }).catch(() => {});
  }
}

export async function installManagedProviderRuntime(
  providerId: string,
  deps: ManagedInstallerDeps = {},
): Promise<ManagedInstallResult | null> {
  const platform = resolveManagedRuntimePlatform(deps.platform, deps.arch);
  const fetchImpl = deps.fetchImpl ?? fetch;

  if (providerId === "antigravity") {
    if (!platform) {
      return {
        ok: false,
        output: `Antigravity CLI has no prebuilt binary for ${deps.platform ?? process.platform}/${deps.arch ?? process.arch}.`,
      };
    }
    const release = await fetchLatestGitHubAsset(
      "google-antigravity/antigravity-cli",
      () => `agy_cli_${ANTIGRAVITY_ASSET_SUFFIX[platform]}.tar.gz`,
      fetchImpl,
    );
    return installTarballRuntime({
      providerId: "antigravity",
      platform,
      version: release.version,
      url: release.url,
      expectedSha256: release.sha256,
      candidateBinaries: ["antigravity", "agy"],
      targetBinaryName: "antigravity",
      deps,
    });
  }

  if (providerId === "grok") {
    if (!platform) {
      return {
        ok: false,
        output: `Grok CLI has no prebuilt binary for ${deps.platform ?? process.platform}/${deps.arch ?? process.arch}. Set XAI_API_KEY instead.`,
      };
    }
    const versionRes = await fetchImpl("https://x.ai/cli/stable", {
      headers: { "User-Agent": "SapBot-Runtime-Installer/1.0" },
    });
    if (!versionRes.ok) {
      throw new Error(`Failed to fetch Grok CLI version (${versionRes.status})`);
    }
    const version = (await versionRes.text()).trim().replace(/^v/i, "");
    if (!SEMVER_RE.test(version)) {
      throw new Error(`Unexpected Grok CLI version string: "${version}"`);
    }

    const assetName = `grok-${version}-${GROK_TARGET_SUFFIX[platform]}`;
    const url = `https://x.ai/cli/${assetName}`;
    const runtimesRoot = getManagedRuntimesRoot(deps.runtimesRoot);
    const stagingParent = await createStagingDir(runtimesRoot, "grok");
    const tempBin = path.join(stagingParent, "grok");
    const installDir = path.join(runtimesRoot, "grok", platform, version);
    const binDir = path.join(installDir, "bin");
    const finalBin = path.join(binDir, "grok");

    try {
      await downloadToFile(url, tempBin, fetchImpl, null);
      if (existsSync(installDir)) {
        await rm(installDir, { recursive: true, force: true });
      }
      await mkdir(binDir, { recursive: true });
      await moveAcrossMounts(tempBin, finalBin, false);
      await chmod(finalBin, 0o755);
      return {
        ok: true,
        version,
        binaryPath: finalBin,
        output: `Installed Grok CLI v${version} (${platform}) to ${finalBin}`,
      };
    } finally {
      await rm(stagingParent, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (providerId === "mistral") {
    if (!platform) {
      return {
        ok: false,
        output: `Mistral Vibe ACP has no prebuilt binary for ${deps.platform ?? process.platform}/${deps.arch ?? process.arch}.`,
      };
    }
    const release = await fetchLatestGitHubAsset(
      "mistralai/mistral-vibe",
      (version) => `vibe-acp-${MISTRAL_TARGET_SUFFIX[platform]}-${version}.tar.gz`,
      fetchImpl,
    );
    return installTarballRuntime({
      providerId: "mistral",
      platform,
      version: release.version,
      url: release.url,
      expectedSha256: release.sha256,
      candidateBinaries: ["vibe-acp", "vibe"],
      targetBinaryName: "vibe-acp",
      preserveTreeInBin: true,
      deps,
    });
  }

  return null;
}

export async function removeManagedProviderRuntime(
  providerId: string,
  explicitRoot?: string,
): Promise<boolean> {
  const roots = explicitRoot?.trim()
    ? [explicitRoot.trim()]
    : Array.from(
        new Set([
          getManagedRuntimesRoot(),
          ...(process.env.SAPBOT_DATA_DIR?.trim()
            ? [path.join(process.env.SAPBOT_DATA_DIR.trim(), "provider-runtimes")]
            : []),
          path.join(os.homedir(), "Library", "Application Support", "SapBot", "provider-runtimes"),
          path.join(os.homedir(), ".sapbot", "provider-runtimes"),
        ]),
      );

  let removedAny = false;
  for (const root of roots) {
    const providerDir = path.join(root, providerId);
    if (existsSync(providerDir)) {
      await rm(providerDir, { recursive: true, force: true });
      removedAny = true;
    }
  }
  return removedAny;
}
