import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { type CliImportResult, getProviderDescriptor, type ProviderId } from "@sapbot/contracts";
import {
  buildAugmentedEnv,
  invalidateDynamicBinDirsCache,
  openMacTerminalCommand,
  resolveExecutable,
} from "../providers/cli-discovery.js";
import type { SapBotDatabase } from "../storage/database.js";
import { installManagedProviderRuntime, removeManagedProviderRuntime } from "./managed-runtime-installer.js";

const execFileAsync = promisify(execFile);
const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;

const CLI_INSTALL_PACKAGES: Partial<Record<ProviderId, string>> = {
  claude: "@anthropic-ai/claude-code",
  codex: "@openai/codex",
  opencode: "opencode-ai",
  gemini: "@google/gemini-cli",
  cline: "cline",
  copilot: "@github/copilot",
  devin: "@cognitionai/devin-cli",
  pi: "@mariozechner/pi-coding-agent",
};

const LINUX_SHELL_INSTALLERS: Partial<Record<ProviderId, string>> = {
  cursor: "curl -fsSL https://cursor.com/install | bash",
  kimi: "uv tool install kimi-cli",
  mistral: "uv tool install mistral-vibe",
  hermes: "curl -fsSL https://nousresearch.com/install-hermes.sh | sh",
};

export async function installOrUpdateCliProvider(
  providerId: string,
): Promise<{ ok: boolean; output: string }> {
  const npmPkg = CLI_INSTALL_PACKAGES[providerId as ProviderId];
  const descriptor = getProviderDescriptor(providerId);

  if (!npmPkg) {
    // 1) Try native managed runtime installer first for Antigravity, Grok, and Mistral (binary fallback)
    if (providerId === "antigravity" || providerId === "grok") {
      try {
        const managed = await installManagedProviderRuntime(providerId);
        if (managed?.ok) {
          invalidateDynamicBinDirsCache();
          return { ok: true, output: managed.output };
        }
        if (managed && !managed.ok) {
          return { ok: false, output: managed.output };
        }
      } catch (err) {
        return {
          ok: false,
          output:
            err instanceof Error
              ? err.message
              : `Failed to download managed ${descriptor?.displayName ?? providerId} runtime.`,
        };
      }
    }

    const shellCmd = LINUX_SHELL_INSTALLERS[providerId as ProviderId];
    if (shellCmd) {
      // Run non-interactive shell installers directly when headless or on Linux; fallback to managed/Terminal if needed
      try {
        const { stdout, stderr } = await execFileAsync("/bin/sh", ["-c", shellCmd], {
          env: buildAugmentedEnv(),
          timeout: 120_000,
        });
        invalidateDynamicBinDirsCache();
        return {
          ok: true,
          output: `${stdout}\n${stderr}`.trim() || `Installed ${descriptor?.displayName ?? providerId} CLI.`,
        };
      } catch (err) {
        if (providerId === "mistral") {
          try {
            const managed = await installManagedProviderRuntime("mistral");
            if (managed?.ok) {
              invalidateDynamicBinDirsCache();
              return { ok: true, output: managed.output };
            }
          } catch {
            // Fall through to surface original installer error
          }
        }
        if (process.platform === "darwin" && descriptor?.installCommand) {
          const termRes = await openMacTerminalCommand(
            descriptor.installCommand,
            `Install ${descriptor.displayName} CLI`,
          );
          if (termRes.ok) {
            return { ok: true, output: termRes.message };
          }
        }
        return {
          ok: false,
          output:
            err instanceof Error
              ? err.message
              : `Failed to install ${descriptor?.displayName ?? providerId} CLI on ${process.platform}.`,
        };
      }
    }

    if (process.platform === "darwin" && descriptor?.installCommand) {
      const termRes = await openMacTerminalCommand(
        descriptor.installCommand,
        `Install ${descriptor.displayName} CLI`,
      );
      return {
        ok: termRes.ok,
        output: termRes.message,
      };
    }

    return {
      ok: false,
      output: `Automatic package installation is not available for "${descriptor?.displayName ?? providerId}" on ${process.platform}.`,
    };
  }

  const bunBin = await resolveExecutable("bun");
  const npmBin = await resolveExecutable("npm");
  const runner = bunBin ?? npmBin;
  if (!runner) {
    if (process.platform === "darwin" && descriptor?.installCommand) {
      const termRes = await openMacTerminalCommand(
        descriptor.installCommand,
        `Install ${descriptor.displayName} CLI`,
      );
      return { ok: termRes.ok, output: termRes.message };
    }
    return { ok: false, output: "Neither bun nor npm was found in PATH." };
  }

  const args = ["install", "-g", npmPkg];
  try {
    const { stdout, stderr } = await execFileAsync(runner, args, {
      env: buildAugmentedEnv(),
      timeout: 120_000,
      ...(process.platform === "win32" ? { shell: true } : {}),
    });
    invalidateDynamicBinDirsCache();
    return {
      ok: true,
      output: `${stdout}\n${stderr}`.trim() || `Successfully installed ${npmPkg}`,
    };
  } catch (err) {
    if (process.platform === "darwin" && descriptor?.installCommand) {
      const termRes = await openMacTerminalCommand(
        descriptor.installCommand,
        `Install ${descriptor.displayName} CLI`,
      );
      if (termRes.ok) {
        return { ok: true, output: termRes.message };
      }
    }
    return {
      ok: false,
      output: err instanceof Error ? err.message : `Failed to install ${npmPkg}`,
    };
  }
}

export async function removeCliProvider(providerId: string): Promise<{ ok: boolean; output: string }> {
  const npmPkg = CLI_INSTALL_PACKAGES[providerId as ProviderId];
  const descriptor = getProviderDescriptor(providerId);
  const removedManaged = await removeManagedProviderRuntime(providerId);
  if (removedManaged) {
    invalidateDynamicBinDirsCache();
  }

  if (!npmPkg) {
    if (removedManaged) {
      return {
        ok: true,
        output: `Removed managed runtime for ${descriptor?.displayName ?? providerId}.`,
      };
    }
    return {
      ok: false,
      output: descriptor?.cliBinary
        ? `Automatic uninstall is not mapped for "${providerId}". Remove "${descriptor.cliBinary}" manually if needed.`
        : `Provider "${providerId}" does not manage an external CLI package.`,
    };
  }

  const bunBin = await resolveExecutable("bun");
  const npmBin = await resolveExecutable("npm");
  const candidates: Array<{ runner: string; args: string[] }> = [];
  if (npmBin) {
    candidates.push({ runner: npmBin, args: ["uninstall", "-g", npmPkg] });
  }
  if (bunBin) {
    candidates.push({ runner: bunBin, args: ["remove", "-g", npmPkg] });
  }
  if (candidates.length === 0) {
    return { ok: false, output: "Neither npm nor bun was found in PATH." };
  }

  const outputs: string[] = [];
  let succeeded = false;
  for (const item of candidates) {
    try {
      const { stdout, stderr } = await execFileAsync(item.runner, item.args, {
        env: buildAugmentedEnv(),
        timeout: 60_000,
        ...(process.platform === "win32" ? { shell: true } : {}),
      });
      const text = `${stdout}\n${stderr}`.trim();
      if (text) outputs.push(text);
      succeeded = true;
    } catch (err) {
      outputs.push(err instanceof Error ? err.message : `Failed to uninstall ${npmPkg}`);
    }
  }

  return {
    ok: succeeded,
    output: outputs.join("\n").trim() || (succeeded ? `Removed ${npmPkg}` : `Could not remove ${npmPkg}`),
  };
}

function loadImportedHashes(db: SapBotDatabase, targetAgentId: string): Record<string, string> {
  const raw = db.getSetting(`cli_importer_hashes:${targetAgentId}`);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof val === "string") {
        result[key] = val;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export async function importExternalCliSessions(
  db: SapBotDatabase,
  targetAgentId: string,
  maxFiles = 12,
  options?: { roots?: string[] },
): Promise<CliImportResult> {
  const safeMaxFiles = Math.max(1, Math.min(100, Math.floor(maxFiles) || 12));
  const home = os.homedir();
  const candidateRoots = options?.roots ?? [
    path.join(home, ".claude", "projects"),
    path.join(home, ".codex", "sessions"),
    path.join(home, ".grok", "sessions"),
    path.join(home, ".hermes", "sessions"),
    path.join(home, ".hermes"),
    path.join(home, ".cursor", "chats"),
    path.join(home, ".cursor", "projects"),
  ];

  const sourcesScanned: string[] = [];
  let importedThreads = 0;
  let importedMessages = 0;

  const seenPaths = new Set<string>();
  const transcriptFiles: string[] = [];
  for (const root of candidateRoots) {
    if (!existsSync(root)) continue;
    sourcesScanned.push(root);
    const rootFiles: string[] = [];
    await collectTranscriptFiles(root, rootFiles, safeMaxFiles);
    for (const candidate of rootFiles) {
      const resolved = path.resolve(candidate);
      if (seenPaths.has(resolved)) continue;
      seenPaths.add(resolved);
      transcriptFiles.push(resolved);
    }
  }

  const importedHashes = loadImportedHashes(db, targetAgentId);
  let hashesChanged = false;

  for (const filePath of transcriptFiles) {
    const fileStat = await stat(filePath).catch(() => null);
    if (!fileStat?.isFile() || fileStat.size > MAX_IMPORT_FILE_BYTES) continue;
    const raw = await readFile(filePath, "utf8").catch(() => "");
    if (!raw.trim()) continue;

    const contentHash = createHash("sha256").update(raw, "utf8").digest("hex");
    if (importedHashes[filePath] === contentHash) {
      continue;
    }

    const extracted: Array<{ role: "user" | "assistant"; content: string }> = [];
    if (filePath.endsWith(".json")) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        const rows = Array.isArray(parsed)
          ? parsed
          : parsed &&
              typeof parsed === "object" &&
              Array.isArray((parsed as { messages?: unknown[] }).messages)
            ? (parsed as { messages: unknown[] }).messages
            : [];
        for (const item of rows) {
          if (item && typeof item === "object") {
            const msg = extractRoleAndContent(item as Record<string, unknown>);
            if (msg && msg.content.trim().length > 0) {
              extracted.push(msg);
            }
          }
        }
      } catch {
        // Ignore invalid JSON transcripts
      }
    } else {
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{")) continue;
        try {
          const obj = JSON.parse(trimmed) as Record<string, unknown>;
          const msg = extractRoleAndContent(obj);
          if (msg && msg.content.trim().length > 0) {
            extracted.push(msg);
          }
        } catch {
          // Ignore malformed lines
        }
      }
    }

    if (extracted.length === 0) continue;

    const baseName = path.basename(filePath, path.extname(filePath)).slice(0, 28);
    const thread = db.createThread(targetAgentId, `Imported: ${baseName}`);
    importedThreads++;

    for (const item of extracted.slice(0, 60)) {
      db.createMessage({
        threadId: thread.id,
        agentId: targetAgentId,
        role: item.role,
        status: "completed",
        content: item.content.slice(0, 12_000),
      });
      importedMessages++;
    }

    importedHashes[filePath] = contentHash;
    hashesChanged = true;
  }

  if (hashesChanged) {
    db.setSetting(`cli_importer_hashes:${targetAgentId}`, JSON.stringify(importedHashes));
  }

  return {
    importedThreads,
    importedMessages,
    sourcesScanned,
    summary:
      importedThreads > 0
        ? `Imported ${importedThreads} session(s) (${importedMessages} messages) across external CLIs.`
        : "No new external CLI transcripts found across Claude, Codex, Grok, Hermes, or Cursor.",
  };
}

async function collectTranscriptFiles(dir: string, out: string[], limit: number, depth = 0): Promise<void> {
  if (depth > 3 || out.length >= limit) return;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (out.length >= limit) return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectTranscriptFiles(full, out, limit, depth + 1);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".jsonl") ||
        (entry.name.endsWith(".json") && /chat|session|history/i.test(entry.name)))
    ) {
      out.push(full);
    }
  }
}

function extractRoleAndContent(
  obj: Record<string, unknown>,
): { role: "user" | "assistant"; content: string } | null {
  const type = typeof obj.type === "string" ? obj.type : "";
  const message =
    obj.message && typeof obj.message === "object" ? (obj.message as Record<string, unknown>) : obj;
  const rawRole = typeof message.role === "string" ? message.role : type;
  const role =
    rawRole === "user" || rawRole === "human" ? "user" : rawRole === "assistant" ? "assistant" : null;
  if (!role) return null;

  if (typeof message.content === "string") {
    return { role, content: message.content };
  }
  if (Array.isArray(message.content)) {
    const text = message.content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
    if (text) return { role, content: text };
  }
  return null;
}
