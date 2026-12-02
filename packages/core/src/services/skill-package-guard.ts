import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";

const MAX_SKILL_ZIP_BYTES = 10 * 1024 * 1024;
const MAX_SKILL_UNCOMPRESSED_BYTES = 10 * 1024 * 1024;
const MAX_SKILL_ENTRY_COUNT = 200;

const BLOCKED_ARCHIVE_EXTENSIONS = new Set([".zip", ".tar", ".tgz", ".gz", ".7z", ".rar", ".bz2", ".xz"]);

export interface ExtractedSkillPackageFile {
  relativePath: string;
  content: Uint8Array;
}

export interface InspectedSkillPackage {
  slug: string;
  name: string;
  description: string;
  instructions: string;
  files: ExtractedSkillPackageFile[];
  computedHash: string;
  totalBytes: number;
}

export interface SkillsLockEntry {
  source: string;
  sourceType: "zip" | "url" | "local";
  skillPath: string;
  computedHash: string;
  updatedAt: string;
}

export interface SkillsLockfile {
  version: 1;
  skills: Record<string, SkillsLockEntry>;
}

function validateSkillEntryPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, "/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.includes("\0")
  ) {
    throw new Error(`Unsafe archive entry path "${rawPath}".`);
  }
  const segments = normalized.split("/").filter((s) => s.length > 0);
  if (segments.length === 0) {
    throw new Error(`Invalid empty archive entry path "${rawPath}".`);
  }
  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      throw new Error(`Path traversal segment in skill archive: "${rawPath}".`);
    }
    const lower = seg.toLowerCase();
    if (lower === ".git" || lower === "node_modules" || lower === "__pycache__") {
      throw new Error(`Disallowed directory "${seg}" inside skill archive.`);
    }
    if (lower === ".env" || lower.startsWith(".env.")) {
      throw new Error(`Disallowed secret file "${seg}" inside skill archive.`);
    }
    if (lower.includes("private") && lower.includes("key")) {
      throw new Error(`Disallowed key file "${seg}" inside skill archive.`);
    }
  }
  const ext = path.extname(segments[segments.length - 1] ?? "").toLowerCase();
  if (BLOCKED_ARCHIVE_EXTENSIONS.has(ext)) {
    throw new Error(`Nested archive "${normalized}" is not allowed inside skill packages.`);
  }
  return segments.join("/");
}

/**
 * Inspects ZIP central-directory headers to detect symlinks (0o120000) or executable bits (0o111)
 * that could smuggle arbitrary host binaries or path escapes inside skill bundles.
 */
function scanZipCentralDirectoryAttributes(zipBytes: Uint8Array): void {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  for (let i = 0; i <= zipBytes.length - 46; i += 1) {
    if (
      zipBytes[i] === 0x50 &&
      zipBytes[i + 1] === 0x4b &&
      zipBytes[i + 2] === 0x01 &&
      zipBytes[i + 3] === 0x02
    ) {
      const nameLen = view.getUint16(i + 28, true);
      const extraLen = view.getUint16(i + 30, true);
      const commentLen = view.getUint16(i + 32, true);
      const extAttr = view.getUint32(i + 38, true);
      const unixMode = (extAttr >>> 16) & 0xffff;
      const entryNameEnd = Math.min(zipBytes.length, i + 46 + nameLen);
      const entryName = new TextDecoder().decode(zipBytes.subarray(i + 46, entryNameEnd));
      const isDir = entryName.endsWith("/");

      if ((unixMode & 0o170000) === 0o120000) {
        throw new Error(`Symlink entry "${entryName}" is forbidden inside skill packages.`);
      }
      if (!isDir && (unixMode & 0o111) !== 0) {
        throw new Error(`Executable file mode on "${entryName}" is forbidden inside skill packages.`);
      }
      i += 45 + nameLen + extraLen + commentLen;
    }
  }
}

export function computeSkillFilesHash(files: readonly ExtractedSkillPackageFile[]): string {
  const hash = createHash("sha256");
  const sorted = [...files].sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  for (const file of sorted) {
    hash.update(file.relativePath);
    hash.update("\0");
    hash.update(file.content);
    hash.update("\0");
  }
  return hash.digest("hex");
}

/**
 * Validates and extracts a skill `.zip` package using strict archive bounds, symlink/traversal/
 * nested-archive denial, `SKILL.md` frontmatter verification, and deterministic SHA-256 hashing.
 */
export function inspectAndExtractSkillZip(zipBytes: Uint8Array): InspectedSkillPackage {
  if (zipBytes.byteLength === 0 || zipBytes.byteLength > MAX_SKILL_ZIP_BYTES) {
    throw new Error(`Skill package size must be between 1 byte and ${MAX_SKILL_ZIP_BYTES} bytes.`);
  }

  scanZipCentralDirectoryAttributes(zipBytes);

  let entryCount = 0;
  let totalBytes = 0;
  const unpacked = unzipSync(zipBytes, {
    filter: (file) => {
      entryCount += 1;
      if (entryCount > MAX_SKILL_ENTRY_COUNT) {
        throw new Error(`Skill archive exceeds max ${MAX_SKILL_ENTRY_COUNT} entries.`);
      }
      if (file.originalSize > MAX_SKILL_UNCOMPRESSED_BYTES) {
        throw new Error(`Skill archive entry "${file.name}" exceeds uncompressed size limit.`);
      }
      totalBytes += file.originalSize;
      if (totalBytes > MAX_SKILL_UNCOMPRESSED_BYTES) {
        throw new Error(
          `Skill archive total uncompressed size exceeds ${MAX_SKILL_UNCOMPRESSED_BYTES} bytes.`,
        );
      }
      if (!file.name.endsWith("/")) {
        validateSkillEntryPath(file.name);
      }
      return !file.name.endsWith("/");
    },
  });

  const rawEntries: ExtractedSkillPackageFile[] = [];
  for (const [rawName, content] of Object.entries(unpacked)) {
    const cleanRel = validateSkillEntryPath(rawName);
    rawEntries.push({ relativePath: cleanRel, content });
  }
  if (rawEntries.length === 0) {
    throw new Error("Skill archive contains no files.");
  }

  // Normalize single top-level wrapper folder if every file shares one parent folder
  const firstParts = new Set(rawEntries.map((f) => f.relativePath.split("/")[0]));
  const hasRootSkillMd = rawEntries.some((f) => f.relativePath === "SKILL.md");
  const normalizedEntries =
    !hasRootSkillMd && firstParts.size === 1
      ? rawEntries.map((f) => ({
          relativePath: f.relativePath.split("/").slice(1).join("/"),
          content: f.content,
        }))
      : rawEntries;

  const skillMdEntry = normalizedEntries.find((f) => f.relativePath === "SKILL.md");
  if (!skillMdEntry) {
    throw new Error("Skill archive must contain SKILL.md at root or inside a single top-level folder.");
  }

  const markdown = new TextDecoder().decode(skillMdEntry.content);
  const fmMatch = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const frontmatter = fmMatch?.[1] ?? "";
  const instructions = (fmMatch?.[2] ?? markdown).trim();
  const nameMatch = frontmatter.match(/^name:\s*["']?(.+?)["']?\s*$/m);
  const descMatch = frontmatter.match(/^description:\s*["']?(.+?)["']?\s*$/m);

  const name = nameMatch?.[1]?.trim() || "";
  if (!name) {
    throw new Error("Skill archive SKILL.md frontmatter must declare a valid `name`.");
  }
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "imported-skill";

  return {
    slug,
    name,
    description: descMatch?.[1]?.trim() || `Skill ${name}`,
    instructions,
    files: normalizedEntries,
    computedHash: computeSkillFilesHash(normalizedEntries),
    totalBytes: normalizedEntries.reduce((acc, item) => acc + item.content.byteLength, 0),
  };
}

export function readSkillsLockfile(lockPath: string): SkillsLockfile {
  if (!existsSync(lockPath)) {
    return { version: 1, skills: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as Partial<SkillsLockfile>;
    return {
      version: 1,
      skills: parsed && typeof parsed.skills === "object" && parsed.skills ? parsed.skills : {},
    };
  } catch {
    return { version: 1, skills: {} };
  }
}

export function upsertSkillsLockEntry(
  lockPath: string,
  slug: string,
  entry: SkillsLockEntry,
): SkillsLockfile {
  const current = readSkillsLockfile(lockPath);
  current.skills[slug] = entry;
  mkdirSync(path.dirname(lockPath), { recursive: true });
  writeFileSync(lockPath, `${JSON.stringify(current, null, 2)}\n`, "utf8");
  return current;
}

export function verifySkillsLockEntry(
  lockPath: string,
  slug: string,
  actualFiles: readonly ExtractedSkillPackageFile[],
): { valid: boolean; reason?: string } {
  const lock = readSkillsLockfile(lockPath);
  const entry = lock.skills[slug];
  if (!entry) {
    return { valid: false, reason: `Skill "${slug}" has no entry in skills-lock.json.` };
  }
  const actualHash = computeSkillFilesHash(actualFiles);
  if (actualHash !== entry.computedHash) {
    return {
      valid: false,
      reason: `Skill "${slug}" hash mismatch (expected ${entry.computedHash}, got ${actualHash}).`,
    };
  }
  return { valid: true };
}
