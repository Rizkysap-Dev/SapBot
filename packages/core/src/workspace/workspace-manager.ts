import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type {
  Agent,
  McpServer,
  MemoryItem,
  ServerSettings,
  SharedKvItem,
  SkillSummary,
  WorkspaceFileEntry,
} from "@sapbot/contracts";

const MAX_FILE_PREVIEW_BYTES = 128 * 1024;
const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "out", ".next", ".turbo"]);

const UNSAFE_WORKSPACE_ROOTS = new Set([
  "/",
  "/System",
  "/etc",
  "/usr",
  "/bin",
  "/sbin",
  "/Library",
  "/Applications",
  "/private/etc",
  "/private/var",
  "/var",
]);

function isUnsafeWorkspaceRoot(candidatePath: string): boolean {
  const resolved = resolve(candidatePath);
  const home = resolve(homedir());
  if (resolved === home) return true;
  if (UNSAFE_WORKSPACE_ROOTS.has(resolved)) return true;
  const parts = resolved.split(sep).filter(Boolean);
  return parts.length === 0;
}

export class WorkspaceManager {
  readonly baseRoot: string;
  readonly agentsRoot: string;
  readonly sharedRoot: string;
  readonly sharedSkillsRoot: string;

  constructor(baseRoot = join(homedir(), "SapBot")) {
    this.baseRoot = resolve(baseRoot);
    this.agentsRoot = join(this.baseRoot, "Agents");
    this.sharedRoot = join(this.baseRoot, "Shared");
    this.sharedSkillsRoot = join(this.sharedRoot, "Skills");
    mkdirSync(this.agentsRoot, { recursive: true });
    mkdirSync(this.sharedRoot, { recursive: true });
    mkdirSync(this.sharedSkillsRoot, { recursive: true });
  }

  ensureAgentWorkspace(agentName: string, agentId: string, requestedPath?: string): string {
    if (requestedPath && isAbsolute(requestedPath)) {
      const normalized = resolve(requestedPath);
      if (isUnsafeWorkspaceRoot(normalized)) {
        throw new Error(`Refusing unsafe system/home root as agent workspace: ${normalized}`);
      }
      mkdirSync(normalized, { recursive: true });
      return normalized;
    }
    const slug = slugify(agentName) || "agent";
    const suffix = agentId.slice(0, 8);
    const workspacePath = join(this.agentsRoot, `${slug}-${suffix}`);
    mkdirSync(workspacePath, { recursive: true });
    mkdirSync(join(workspacePath, ".sapbot", "skills"), { recursive: true });
    return workspacePath;
  }

  resolveSafePath(rootDir: string, relativePath = ""): string {
    const normalizedRoot = existsSync(rootDir) ? realpathSync(rootDir) : resolve(rootDir);
    const candidate = resolve(normalizedRoot, relativePath);
    let realCandidate = candidate;
    if (existsSync(candidate)) {
      realCandidate = realpathSync(candidate);
    } else {
      let current = candidate;
      const suffix: string[] = [];
      while (!existsSync(current)) {
        const parent = resolve(current, "..");
        if (parent === current) break;
        suffix.unshift(current.slice(parent.length).replace(/^[/\\]+/, ""));
        current = parent;
      }
      if (existsSync(current)) {
        realCandidate = join(realpathSync(current), ...suffix);
      }
    }
    if (realCandidate !== normalizedRoot && !realCandidate.startsWith(`${normalizedRoot}${sep}`)) {
      throw new Error(`Path escapes workspace root: ${relativePath}`);
    }
    return realCandidate;
  }

  /**
   * Converts an absolute path inside `baseRoot` (or a foreign OS `.../SapBot/(Agents|Shared)/...` path)
   * into a normalized POSIX relative path such as `Agents/assistant-1234abcd`.
   */
  toPortableRelativePath(targetPath: string): string | null {
    const trimmed = targetPath.trim();
    if (!trimmed) return null;

    const cleanRelative = (raw: string): string | null => {
      const normalized = raw.replaceAll("\\", "/").replace(/^\/+|\/+$/gu, "");
      if (!normalized) return null;
      const parts = normalized.split("/").filter(Boolean);
      if (parts.length === 0 || parts.some((p) => p === "." || p === "..")) {
        return null;
      }
      if (parts[0] !== "Agents" && parts[0] !== "Shared") {
        return null;
      }
      return parts.join("/");
    };

    const resolvedBase = existsSync(this.baseRoot) ? realpathSync(this.baseRoot) : resolve(this.baseRoot);
    const resolvedTarget = isAbsolute(trimmed) ? resolve(trimmed) : resolve(resolvedBase, trimmed);
    if (resolvedTarget.startsWith(`${resolvedBase}${sep}`)) {
      const rel = relative(resolvedBase, resolvedTarget);
      const cleaned = cleanRelative(rel);
      if (cleaned) return cleaned;
    }

    const slashNorm = trimmed.replaceAll("\\", "/");
    const markerMatch = slashNorm.match(/(?:^|\/)SapBot\/((?:Agents|Shared)\/.+)$/u);
    if (markerMatch?.[1]) {
      return cleanRelative(markerMatch[1]);
    }

    return cleanRelative(slashNorm);
  }

  /**
   * Resolves a stored agent `workspacePath` across macOS and Linux VPS environments.
   * Preserves existing paths on the current host, and re-homes missing `SapBot/(Agents|Shared)/...`
   * paths safely inside the active `baseRoot`.
   */
  resolvePortableWorkspacePath(
    storedPath: string,
    storedRelPath?: string | null,
    ensureExists = true,
  ): { resolvedPath: string; relPath: string | null; relocated: boolean } {
    const trimmed = storedPath.trim();
    const resolvedBase = existsSync(this.baseRoot) ? realpathSync(this.baseRoot) : resolve(this.baseRoot);
    const resolvedTrimmed =
      trimmed && existsSync(trimmed) ? realpathSync(trimmed) : trimmed ? resolve(trimmed) : "";
    const isInsideCurrentBase =
      Boolean(resolvedTrimmed) &&
      (resolvedTrimmed === resolvedBase || resolvedTrimmed.startsWith(`${resolvedBase}${sep}`));

    if (trimmed && existsSync(trimmed) && isInsideCurrentBase) {
      const rel =
        this.toPortableRelativePath(storedRelPath || trimmed) ?? this.toPortableRelativePath(trimmed);
      return { resolvedPath: trimmed, relPath: rel, relocated: false };
    }

    const candidateRel =
      (storedRelPath ? this.toPortableRelativePath(storedRelPath) : null) ??
      (trimmed ? this.toPortableRelativePath(trimmed) : null);

    if (!candidateRel) {
      return { resolvedPath: trimmed, relPath: null, relocated: false };
    }

    const relocatedPath = this.resolveSafePath(this.baseRoot, candidateRel);
    if (ensureExists) {
      mkdirSync(relocatedPath, { recursive: true });
      if (candidateRel.startsWith("Agents/")) {
        mkdirSync(join(relocatedPath, ".sapbot", "skills"), { recursive: true });
      }
    }

    return {
      resolvedPath: relocatedPath,
      relPath: candidateRel,
      relocated: relocatedPath !== trimmed,
    };
  }

  /**
   * Resolves a stored message attachment path across OS migrations when the file has moved
   * with the portable `SapBot/` workspace directory.
   */
  resolvePortableAttachmentPath(rawPath: string): string {
    const trimmed = rawPath.trim();
    if (!trimmed || existsSync(trimmed)) {
      return trimmed;
    }

    const rel = this.toPortableRelativePath(trimmed);
    if (rel) {
      try {
        const candidate = this.resolveSafePath(this.baseRoot, rel);
        if (existsSync(candidate)) {
          return candidate;
        }
      } catch {
        // Ignore paths escaping baseRoot
      }
    }

    const slashNorm = trimmed.replaceAll("\\", "/");
    const tmpMatch = slashNorm.match(/\/(?:\.tmp-attachments|temp-attachments)\/([^/]+)$/u);
    if (tmpMatch?.[1]) {
      const tmpCandidate = join(this.sharedRoot, ".tmp-attachments", tmpMatch[1]);
      if (existsSync(tmpCandidate)) {
        return tmpCandidate;
      }
    }

    return trimmed;
  }

  listFiles(workspacePath: string, subPath = ""): WorkspaceFileEntry[] {
    if (!existsSync(workspacePath)) return [];
    const rootReal = realpathSync(workspacePath);
    const sharedReal = existsSync(this.sharedRoot) ? realpathSync(this.sharedRoot) : resolve(this.sharedRoot);
    const targetDir = this.resolveSafePath(workspacePath, subPath);
    const entries = readdirSync(targetDir, { withFileTypes: true });
    const items: WorkspaceFileEntry[] = [];

    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (targetDir === sharedReal && entry.name === "Data") continue;
      const fullPath = join(targetDir, entry.name);
      try {
        const real = realpathSync(fullPath);
        if (real !== rootReal && !real.startsWith(`${rootReal}${sep}`)) {
          continue;
        }
        const stats = statSync(real);
        items.push({
          name: entry.name,
          relativePath: relative(rootReal, real),
          isDirectory: stats.isDirectory(),
          sizeBytes: stats.isDirectory() ? 0 : stats.size,
          modifiedAt: stats.mtime.toISOString(),
        });
      } catch {
        // Skip unreadable, broken symlinks, or transient entries
      }
    }

    return items.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }

  readFilePreview(workspacePath: string, relativePath: string): { content: string; truncated: boolean } {
    const filePath = this.resolveSafePath(workspacePath, relativePath);
    const stats = statSync(filePath);
    if (stats.isDirectory()) {
      throw new Error("Cannot read a directory as a file.");
    }
    const fd = openSync(filePath, "r");
    try {
      const buf = Buffer.allocUnsafe(MAX_FILE_PREVIEW_BYTES + 1);
      const bytesRead = readSync(fd, buf, 0, MAX_FILE_PREVIEW_BYTES + 1, 0);
      if (bytesRead > MAX_FILE_PREVIEW_BYTES) {
        return {
          content: buf.subarray(0, MAX_FILE_PREVIEW_BYTES).toString("utf8"),
          truncated: true,
        };
      }
      return { content: buf.subarray(0, bytesRead).toString("utf8"), truncated: false };
    } finally {
      closeSync(fd);
    }
  }

  listSkills(workspacePath: string): SkillSummary[] {
    const agentSkillDirs = [
      join(workspacePath, ".sapbot", "skills"),
      join(workspacePath, ".agents", "skills"),
      join(workspacePath, ".claude", "skills"),
    ];
    const results: SkillSummary[] = [];
    const seenPaths = new Set<string>();

    const scanDir = (dir: string, scope: "agent" | "shared") => {
      if (!existsSync(dir)) return;
      const dirReal = realpathSync(dir);
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const skillFile = join(dir, entry.name, "SKILL.md");
        if (!existsSync(skillFile)) continue;
        const real = realpathSync(skillFile);
        if (!real.startsWith(`${dirReal}${sep}`)) continue;
        if (seenPaths.has(real)) continue;
        seenPaths.add(real);
        const parsed = parseSkillFrontmatter(readFileSync(real, "utf8"), basename(join(dir, entry.name)));
        results.push({
          name: parsed.name,
          description: parsed.description,
          path: real,
          scope,
        });
      }
    };

    for (const dir of agentSkillDirs) scanDir(dir, "agent");
    scanDir(this.sharedSkillsRoot, "shared");
    return results;
  }

  transferFile(fromWorkspacePath: string, toWorkspacePath: string, relativePath: string): string {
    const sourceFile = this.resolveSafePath(fromWorkspacePath, relativePath);
    const stat = statSync(sourceFile);
    if (stat.isDirectory()) {
      throw new Error("Directory transfer is not supported; select a file.");
    }
    const baseName = basename(relativePath);
    const inboxDir = this.resolveSafePath(toWorkspacePath, "inbox");
    mkdirSync(inboxDir, { recursive: true });
    let destRelative = join("inbox", baseName);
    let destFile = this.resolveSafePath(toWorkspacePath, destRelative);
    if (existsSync(destFile)) {
      const ext = extname(baseName);
      const stem = ext ? baseName.slice(0, -ext.length) : baseName;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      let counter = 1;
      do {
        const candidateName = `${stem}-${stamp}${counter > 1 ? `-${counter}` : ""}${ext}`;
        destRelative = join("inbox", candidateName);
        destFile = this.resolveSafePath(toWorkspacePath, destRelative);
        counter += 1;
      } while (existsSync(destFile));
    }
    mkdirSync(dirname(destFile), { recursive: true });
    copyFileSync(sourceFile, destFile);
    return destFile;
  }

  buildEffectiveSystemPrompt(
    agent: Agent,
    memories: readonly MemoryItem[],
    skills: readonly SkillSummary[],
    extras?: {
      compactedSummary?: string;
      channelId?: string;
      mcpServers?: readonly McpServer[];
      sharedKv?: readonly SharedKvItem[];
      serverSettings?: ServerSettings;
      activePrompt?: string;
      memoryBudgetChars?: number;
    },
  ): string {
    const parts: string[] = [];
    parts.push(
      `You are ${agent.name}${agent.role ? ` (${agent.role})` : ""}, an autonomous AI teammate in SapBot.`,
      ...(agent.description?.trim() ? [`Summary: ${agent.description.trim()}`] : []),
      `Primary workspace directory: ${agent.workspacePath}`,
      `Shared folder across agents: ${this.sharedRoot}`,
      `Execution parameters: Reasoning Effort=${agent.reasoningEffort}, Fast Mode=${agent.fastMode ? "on" : "off"}, Ultrafast=${agent.ultrafast ? "on" : "off"}, Permission=${agent.permissionMode}.`,
    );

    if (agent.quickAcknowledgement) {
      parts.push(
        "Response style: For complex or multi-file tasks, begin with a brief 1-2 sentence plan before starting edits.",
      );
    }

    if (extras?.serverSettings) {
      const srv = extras.serverSettings;
      if (srv.hostPersonality.trim()) {
        parts.push(
          `Host Personality (${srv.computerName} · Timezone ${srv.timezone}):\n${srv.hostPersonality.trim()}`,
        );
      }
      if (srv.gitCoAuthorEnabled && srv.gitCoAuthorTrailer.trim()) {
        parts.push(`When creating git commits, append trailer: ${srv.gitCoAuthorTrailer.trim()}`);
      }
    }

    if (agent.allowedFolders.length > 0) {
      parts.push(`Additional Allowed Folders:\n${agent.allowedFolders.map((f) => `- ${f}`).join("\n")}`);
    }
    if (agent.excludedFolders.length > 0) {
      parts.push(
        `Excluded Folders (do not modify):\n${agent.excludedFolders.map((f) => `- ${f}`).join("\n")}`,
      );
    }

    if (agent.systemPrompt.trim()) {
      parts.push(`Instructions:\n${agent.systemPrompt.trim()}`);
    }

    if (extras?.compactedSummary?.trim()) {
      parts.push(`Earlier Thread Context Summary:\n${extras.compactedSummary.trim()}`);
    }

    const visibleMemories = memories.filter(
      (m) =>
        (!m.tags.includes("channel-private") ||
          (extras?.channelId ? m.tags.includes(`channel:${extras.channelId}`) : false)) &&
        (extras?.serverSettings?.browsingMemoryEnabled !== false || !m.tags.includes("browsing")),
    );
    if (visibleMemories.length > 0) {
      const selectedMemories = selectRelevantMemoriesWithinBudget(
        visibleMemories,
        extras?.activePrompt ?? "",
        extras?.memoryBudgetChars ?? 6000,
      );
      if (selectedMemories.length > 0) {
        const memoryLines = selectedMemories.map((m) => {
          const tagSuffix = m.tags.length > 0 ? ` [${m.tags.slice(0, 3).join(", ")}]` : "";
          return `- ${m.content}${tagSuffix}`;
        });
        parts.push(`Persistent Memories:\n${memoryLines.join("\n")}`);
      }
    }

    if (skills.length > 0) {
      const skillLines = skills.map((s) => `- ${s.name}: ${s.description || "Skill"} (${s.path})`);
      parts.push(`Available Skills (read SKILL.md when relevant):\n${skillLines.join("\n")}`);
    }

    if (extras?.mcpServers && extras.mcpServers.length > 0) {
      const activeTools = extras.mcpServers
        .filter((srv) => srv.enabled && srv.tools.length > 0)
        .flatMap((srv) => srv.tools.map((t) => `- [${srv.name}] ${t.name}: ${t.description}`));
      if (activeTools.length > 0) {
        parts.push(`Connected MCP Server Tools:\n${activeTools.join("\n")}`);
      }
    }

    if (extras?.sharedKv && extras.sharedKv.length > 0) {
      const kvLines = extras.sharedKv
        .slice(0, 20)
        .map((kv) => `- ${kv.namespace}/${kv.key} = ${kv.value.slice(0, 160)}`);
      parts.push(`Shared Cross-Agent Key-Value Store:\n${kvLines.join("\n")}`);
    }

    return parts.join("\n\n");
  }
}

export function selectRelevantMemoriesWithinBudget(
  memories: readonly MemoryItem[],
  activePrompt: string,
  budgetChars = 6000,
  maxItems = 35,
): MemoryItem[] {
  const safeBudget = Math.max(400, budgetChars);
  const promptTokens = new Set(
    (activePrompt.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((t) => t.length >= 2),
  );

  const scored = memories.map((memory, index) => {
    const contentLower = memory.content.toLowerCase();
    const tagsLower = memory.tags.map((t) => t.toLowerCase());
    let score = 0;

    // 1. Priority tags always float to top
    if (
      tagsLower.includes("pinned") ||
      tagsLower.includes("essential") ||
      tagsLower.includes("core") ||
      tagsLower.includes("user-preference")
    ) {
      score += 50;
    }

    // 2. Lexical overlap with active prompt
    if (promptTokens.size > 0) {
      const memTokens = new Set((contentLower.match(/[\p{L}\p{N}_-]+/gu) ?? []).filter((t) => t.length >= 2));
      let overlap = 0;
      for (const token of promptTokens) {
        if (memTokens.has(token)) {
          overlap += 1;
        } else if (token.length >= 4 && contentLower.includes(token)) {
          overlap += 0.6;
        }
        if (tagsLower.some((tag) => tag.includes(token))) {
          overlap += 1.2;
        }
      }
      score += overlap * 10;
    }

    // 3. Recency tie-breaker (listMemories is ordered by updated_at DESC)
    score += Math.max(0, 15 - index * 0.25);

    return { memory, score, index };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  const selected: MemoryItem[] = [];
  let usedChars = 0;
  for (const entry of scored) {
    if (selected.length >= maxItems) break;
    const itemCost = entry.memory.content.length + 16;
    if (usedChars + itemCost > safeBudget && selected.length > 0) {
      continue;
    }
    selected.push(entry.memory);
    usedChars += itemCost;
  }

  return selected;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 40);
}

function parseSkillFrontmatter(raw: string, fallbackName: string): { name: string; description: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/u);
  if (!match?.[1]) {
    return { name: fallbackName, description: "" };
  }
  const block = match[1];
  const nameMatch = block.match(/^name:\s*(.+)$/mu);
  const descMatch = block.match(/^description:\s*(.+)$/mu);
  return {
    name: stripQuotes(nameMatch?.[1]?.trim() || fallbackName),
    description: stripQuotes(descMatch?.[1]?.trim() || ""),
  };
}

function stripQuotes(text: string): string {
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1);
  }
  return text;
}
