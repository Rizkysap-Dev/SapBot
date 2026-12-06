import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Agent } from "@sapbot/contracts";
import {
  expandHome,
  isBlockedVaultEnvKey,
  isProtectedInternalPath,
  isProtectedSapBotSystemFile,
  isWithinDir,
  realOrResolved,
  resolveAuthorizedPath,
  stripHostSecretEnv,
} from "./tool-security.js";

export interface ShellRedirection {
  operator: ">" | ">>" | "<" | "2>" | "2>>" | "&>" | "&>>";
  target: string;
}

export interface ShellSegment {
  raw: string;
  operatorBefore: "|" | "&&" | "||" | ";" | "&" | null;
  envAssignments: Record<string, string>;
  executable: string | null;
  args: string[];
  redirections: ShellRedirection[];
  subshells: string[];
}

export interface ShellInspectionResult {
  verdict: "safe" | "dangerous" | "blocked";
  reasons: string[];
  segments: ShellSegment[];
  referencedPaths: string[];
}

export interface PersistentShellState {
  agentId: string;
  threadId: string;
  cwd: string;
  env: Record<string, string>;
  commandCount: number;
  updatedAt: number;
}

export interface ShellPersistenceMarkers {
  begin: string;
  end: string;
  envSep: string;
}

const DEFAULT_PERSISTENCE_MARKERS: ShellPersistenceMarkers = {
  begin: "__SAPBOT_SHELL_STATE_BEGIN_9f3a__",
  end: "__SAPBOT_SHELL_STATE_END_9f3a__",
  envSep: "__SAPBOT_SHELL_ENV_SEP_9f3a__",
};

const ALLOWED_SYSTEM_WRITE_PREFIXES = [
  "/tmp",
  "/private/tmp",
  "/var/folders",
  "/private/var/folders",
  "/dev/null",
  "/dev/tty",
  "/dev/zero",
  "/dev/stdout",
  "/dev/stderr",
];

function decodeAnsiCEscapes(body: string): string {
  return body
    .replace(/\\x([0-9a-fA-F]{1,2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\0([0-7]{1,3})/g, (_, oct: string) => String.fromCharCode(Number.parseInt(oct, 8)))
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\(['"\\])/g, "$1");
}

/**
 * Unquotes and normalizes a single shell word token according to POSIX/Bash quoting
 * semantics (`'...'`, `"..."`, `$'...'`, `$"..."`, backslash escapes, and concatenated
 * segments like `e'v'al` or `c\url`) so obfuscated executables resolve truthfully.
 */
export function normalizeShellWord(token: string): string {
  if (!token) return token;
  let out = "";
  let i = 0;
  while (i < token.length) {
    const ch = token[i] ?? "";
    const next = token[i + 1] ?? "";
    if (ch === "$" && next === "'") {
      const closeIdx = (() => {
        let j = i + 2;
        while (j < token.length) {
          if (token[j] === "\\" && j + 1 < token.length) {
            j += 2;
            continue;
          }
          if (token[j] === "'") return j;
          j += 1;
        }
        return -1;
      })();
      if (closeIdx !== -1) {
        out += decodeAnsiCEscapes(token.slice(i + 2, closeIdx));
        i = closeIdx + 1;
        continue;
      }
    }
    if (ch === "$" && next === '"') {
      i += 1;
      continue;
    }
    if (ch === "'") {
      const closeIdx = token.indexOf("'", i + 1);
      if (closeIdx !== -1) {
        out += token.slice(i + 1, closeIdx);
        i = closeIdx + 1;
        continue;
      }
    }
    if (ch === '"') {
      let j = i + 1;
      let inner = "";
      while (j < token.length) {
        const d = token[j] ?? "";
        const dn = token[j + 1] ?? "";
        if (d === "\\" && (dn === '"' || dn === "\\" || dn === "$" || dn === "`")) {
          inner += dn;
          j += 2;
          continue;
        }
        if (d === '"') break;
        inner += d;
        j += 1;
      }
      if (j < token.length && token[j] === '"') {
        out += inner;
        i = j + 1;
        continue;
      }
    }
    if (ch === "\\" && next) {
      out += next;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function stripOuterQuotes(token: string): string {
  return normalizeShellWord(token);
}

function extractSubshells(command: string): string[] {
  const results: string[] = [];
  let quote: "'" | '"' | null = null;
  let i = 0;
  while (i < command.length) {
    const ch = command[i] ?? "";
    const next = command[i + 1] ?? "";
    if (quote === "'") {
      if (ch === "'") quote = null;
      i += 1;
      continue;
    }
    if (ch === "\\" && next) {
      i += 2;
      continue;
    }
    if (!quote && (ch === "'" || ch === '"')) {
      quote = ch;
      i += 1;
      continue;
    }
    if (quote === '"' && ch === '"') {
      quote = null;
      i += 1;
      continue;
    }
    if ((ch === "$" || ch === "<" || ch === ">") && next === "(") {
      let depth = 1;
      const start = i + 2;
      i += 2;
      while (i < command.length && depth > 0) {
        if (command[i] === "(" && command[i - 1] !== "\\") depth += 1;
        else if (command[i] === ")" && command[i - 1] !== "\\") depth -= 1;
        i += 1;
      }
      const inner = command.slice(start, Math.max(start, i - 1)).trim();
      if (inner) results.push(inner);
      continue;
    }
    if (ch === "`") {
      const start = i + 1;
      i += 1;
      while (i < command.length && !(command[i] === "`" && command[i - 1] !== "\\")) {
        i += 1;
      }
      const inner = command.slice(start, i).trim();
      if (inner) results.push(inner);
    }
    i += 1;
  }
  return results;
}

/**
 * Structural shell tokenizer that splits pipelines and compound command lists
 * while respecting single/double quotes, escapes, and subshell expressions.
 */
export function tokenizeShellCommand(command: string): ShellSegment[] {
  const rawSegments: Array<{ raw: string; operatorBefore: ShellSegment["operatorBefore"] }> = [];
  let current = "";
  let operatorBefore: ShellSegment["operatorBefore"] = null;
  let quote: "'" | '"' | "`" | null = null;
  let parenDepth = 0;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] ?? "";
    const next = command[i + 1] ?? "";

    if (quote) {
      current += ch;
      if (quote !== "'" && ch === "\\" && next) {
        current += next;
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "\\" && next) {
      current += ch + next;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === "(") {
      parenDepth += 1;
      current += ch;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      current += ch;
      continue;
    }

    if (parenDepth === 0) {
      if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
        const op = (ch + next) as "&&" | "||";
        if (current.trim()) {
          rawSegments.push({ raw: current.trim(), operatorBefore });
        }
        current = "";
        operatorBefore = op;
        i += 1;
        continue;
      }
      if (ch === "|" || ch === ";" || ch === "\n") {
        const op: ShellSegment["operatorBefore"] = ch === "|" ? "|" : ";";
        if (current.trim()) {
          rawSegments.push({ raw: current.trim(), operatorBefore });
        }
        current = "";
        operatorBefore = op;
        continue;
      }
      if (ch === "&" && command[i - 1] !== ">" && next !== ">") {
        if (current.trim()) {
          rawSegments.push({ raw: current.trim(), operatorBefore });
        }
        current = "";
        operatorBefore = "&";
        continue;
      }
    }

    current += ch;
  }

  if (current.trim()) {
    rawSegments.push({ raw: current.trim(), operatorBefore });
  }

  return rawSegments.map(({ raw, operatorBefore: op }) => parseSingleSegment(raw, op));
}

function tokenizeWords(segment: string): string[] {
  const words: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  let subshellDepth = 0;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? "";
    const next = segment[i + 1] ?? "";

    if (quote) {
      cur += ch;
      if (quote === '"' && ch === "\\" && next) {
        cur += next;
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === "$" && next === "(") {
      subshellDepth += 1;
      cur += "$( ";
      i += 1;
      continue;
    }
    if (ch === ")" && subshellDepth > 0) {
      subshellDepth -= 1;
      cur += ")";
      continue;
    }

    if (subshellDepth === 0 && /\s/.test(ch)) {
      if (cur.length > 0) {
        words.push(cur);
        cur = "";
      }
      continue;
    }

    if (
      subshellDepth === 0 &&
      (ch === ">" || ch === "<" || (ch === "2" && next === ">") || (ch === "&" && next === ">"))
    ) {
      if (cur.length > 0) {
        words.push(cur);
        cur = "";
      }
      if ((ch === "2" || ch === "&") && next === ">") {
        if (segment[i + 2] === ">") {
          words.push(`${ch}>>`);
          i += 2;
        } else {
          words.push(`${ch}>`);
          i += 1;
        }
        continue;
      }
      if (ch === ">" && next === ">") {
        words.push(">>");
        i += 1;
        continue;
      }
      words.push(ch);
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }

    if (ch === "\\" && next) {
      cur += next;
      i += 1;
      continue;
    }

    cur += ch;
  }

  if (cur.length > 0) {
    words.push(cur);
  }
  return words;
}

function parseSingleSegment(raw: string, operatorBefore: ShellSegment["operatorBefore"]): ShellSegment {
  const cleaned = raw.replace(/^\(+|\)+$/g, "").trim();
  const words = tokenizeWords(cleaned);
  const envAssignments: Record<string, string> = {};
  const args: string[] = [];
  const redirections: ShellRedirection[] = [];
  let executable: string | null = null;

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] ?? "";
    if (
      word === ">" ||
      word === ">>" ||
      word === "<" ||
      word === "2>" ||
      word === "2>>" ||
      word === "&>" ||
      word === "&>>"
    ) {
      const target = stripOuterQuotes(words[i + 1] ?? "");
      if (target) {
        redirections.push({ operator: word, target });
      }
      i += 1;
      continue;
    }

    if (!executable && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      const eq = word.indexOf("=");
      const key = word.slice(0, eq);
      const val = stripOuterQuotes(word.slice(eq + 1));
      envAssignments[key] = val;
      continue;
    }

    const unquoted = stripOuterQuotes(word);
    if (!executable) {
      executable = unquoted;
    } else {
      args.push(unquoted);
    }
  }

  return {
    raw,
    operatorBefore,
    envAssignments,
    executable,
    args,
    redirections,
    subshells: extractSubshells(raw),
  };
}

const FORK_BOMB_RE = /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/;
const SUDOERS_RE = /\/etc\/sudoers\b/i;

function isRootOrHomeTarget(rawTarget: string): boolean {
  const cleaned = rawTarget.trim().replace(/\/+$/, "");
  const home = homedir().replace(/\/+$/, "");
  return (
    cleaned === "" ||
    cleaned === "/" ||
    cleaned === "/*" ||
    cleaned === "~" ||
    cleaned === "~/*" ||
    cleaned === "$HOME" ||
    cleaned === `${"$"}{HOME}` ||
    cleaned === home
  );
}

const PROTECTED_INTERNAL_FILE_RE =
  /(?:^|[/\s"'])(?:sapbot\.db|agent-data\.db|\.vault-key)(?:$|[\s"'\-;)>|&:,*])/i;

const WRAPPER_EXES = new Set([
  "env",
  "command",
  "nohup",
  "nice",
  "time",
  "timeout",
  "xargs",
  "exec",
  "stdbuf",
]);

function unwrapCommandSegment(
  executable: string | null | undefined,
  args: string[],
): { exe: string; effectiveArgs: string[] } {
  let curExe = executable?.split("/").pop()?.toLowerCase() ?? "";
  let curArgs = [...args];
  let hops = 0;
  while (curExe && WRAPPER_EXES.has(curExe) && curArgs.length > 0 && hops < 8) {
    hops += 1;
    let idx = 0;
    if (curExe === "env") {
      while (idx < curArgs.length) {
        const tok = curArgs[idx] ?? "";
        if (tok === "--") {
          idx += 1;
          break;
        }
        if (tok === "-u" || tok === "--unset" || tok === "-C" || tok === "--chdir" || tok === "-S") {
          idx += 2;
          continue;
        }
        if (tok.startsWith("-")) {
          idx += 1;
          continue;
        }
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
          idx += 1;
          continue;
        }
        break;
      }
    } else if (curExe === "nice") {
      while (idx < curArgs.length) {
        const tok = curArgs[idx] ?? "";
        if (tok === "--") {
          idx += 1;
          break;
        }
        if (tok === "-n" || tok === "--adjustment") {
          idx += 2;
          continue;
        }
        if (tok.startsWith("-")) {
          idx += 1;
          continue;
        }
        break;
      }
    } else if (curExe === "timeout") {
      let consumedDuration = false;
      while (idx < curArgs.length) {
        const tok = curArgs[idx] ?? "";
        if (tok === "--") {
          idx += 1;
          break;
        }
        if (tok === "-k" || tok === "--kill-after" || tok === "-s" || tok === "--signal") {
          idx += 2;
          continue;
        }
        if (tok.startsWith("-")) {
          idx += 1;
          continue;
        }
        if (!consumedDuration && /^\d+(?:\.\d+)?[smhd]?$/i.test(tok)) {
          consumedDuration = true;
          idx += 1;
          continue;
        }
        break;
      }
    } else {
      while (idx < curArgs.length) {
        const tok = curArgs[idx] ?? "";
        if (tok === "--") {
          idx += 1;
          break;
        }
        if (tok.startsWith("-")) {
          idx += 1;
          continue;
        }
        break;
      }
    }
    const nextCmd = curArgs[idx];
    if (!nextCmd) break;
    curExe = nextCmd.split("/").pop()?.toLowerCase() ?? "";
    curArgs = curArgs.slice(idx + 1);
  }
  return { exe: curExe, effectiveArgs: curArgs };
}

/**
 * Inspects a shell command structurally for catastrophic/blocked operations,
 * dangerous privilege/destructive patterns, and workspace path escapes.
 */
export function inspectShellCommand(
  command: string,
  options?: {
    agent?: Pick<Agent, "permissionMode" | "workspacePath" | "allowedFolders" | "excludedFolders">;
    sharedRoot?: string;
    cwd?: string;
  },
  depth = 0,
): ShellInspectionResult {
  const reasons: string[] = [];
  const referencedPaths: string[] = [];
  let verdict: ShellInspectionResult["verdict"] = "safe";
  if (depth > 4) {
    return { verdict, reasons, segments: [], referencedPaths };
  }

  const promoteVerdict = (next: ShellInspectionResult["verdict"], reason: string) => {
    reasons.push(reason);
    if (next === "blocked") {
      verdict = "blocked";
    } else if (next === "dangerous" && verdict === "safe") {
      verdict = "dangerous";
    }
  };

  if (FORK_BOMB_RE.test(command)) {
    promoteVerdict("blocked", "Command contains a shell fork bomb pattern.");
  }
  if (SUDOERS_RE.test(command)) {
    promoteVerdict("blocked", "Command attempts to read or modify /etc/sudoers.");
  }
  if (/\b(?:csrutil\s+disable|spctl\s+--master-disable)\b/i.test(command)) {
    promoteVerdict("blocked", "Command attempts to disable macOS system security controls.");
  }
  const normalizedProtectedCheck = command.replace(/["'\\]/g, "");
  if (PROTECTED_INTERNAL_FILE_RE.test(command) || PROTECTED_INTERNAL_FILE_RE.test(normalizedProtectedCheck)) {
    promoteVerdict("blocked", "Command references protected SapBot database or vault key files.");
  }

  const topSegments = tokenizeShellCommand(command);
  const allSegments: ShellSegment[] = [...topSegments];
  for (const seg of topSegments) {
    for (const sub of seg.subshells) {
      allSegments.push(...tokenizeShellCommand(sub));
    }
  }

  // Detect curl/wget/base64 piped directly into a shell or script interpreter
  for (let i = 0; i < topSegments.length - 1; i += 1) {
    const cur = topSegments[i];
    const next = topSegments[i + 1];
    const curExe = cur?.executable?.split("/").pop()?.toLowerCase() ?? "";
    const nextExe = next?.executable?.split("/").pop()?.toLowerCase() ?? "";
    const isShellTarget =
      nextExe === "sh" ||
      nextExe === "bash" ||
      nextExe === "zsh" ||
      nextExe === "dash" ||
      nextExe === "ksh" ||
      nextExe === "python" ||
      nextExe === "python3" ||
      nextExe === "node" ||
      nextExe === "bun";
    if (
      next?.operatorBefore === "|" &&
      (curExe === "curl" || curExe === "wget" || curExe === "fetch") &&
      isShellTarget
    ) {
      promoteVerdict("dangerous", `Remote script execution pipeline detected (${curExe} | ${nextExe}).`);
    }
    if (
      next?.operatorBefore === "|" &&
      curExe === "base64" &&
      cur?.args.some((a) => a === "-d" || a === "--decode" || a === "-D") &&
      isShellTarget
    ) {
      promoteVerdict("dangerous", `Decoded payload piped into interpreter (${curExe} -d | ${nextExe}).`);
    }
  }

  const baseCwd = options?.cwd ?? options?.agent?.workspacePath ?? process.cwd();

  for (const seg of allSegments) {
    for (const envKey of Object.keys(seg.envAssignments)) {
      if (envKey === "DYLD_INSERT_LIBRARIES" || envKey === "LD_PRELOAD" || envKey.startsWith("SAPBOT_")) {
        promoteVerdict("blocked", `Disallowed environment variable override: ${envKey}`);
      }
    }

    const { exe, effectiveArgs } = unwrapCommandSegment(seg.executable, seg.args);
    if (!exe) continue;

    if (exe === "sudo" || exe === "su" || exe === "doas" || exe === "pkexec") {
      promoteVerdict("dangerous", `Privilege escalation command "${exe}" requires explicit approval.`);
    }

    if (exe === "osascript" && /administrator\s+privileges/i.test(seg.raw)) {
      promoteVerdict("dangerous", "osascript with administrator privileges requires explicit approval.");
    }

    if (
      exe === "mkfs" ||
      exe.startsWith("mkfs.") ||
      (exe === "diskutil" &&
        effectiveArgs.some((a) => /^(eraseDisk|partitionDisk|apfs\s+deleteContainer)$/i.test(a)))
    ) {
      promoteVerdict("blocked", `Disk formatting command "${exe}" is blocked.`);
    }

    if (exe === "dd" && effectiveArgs.some((a) => /^of=\/dev\/(?:r?disk|sd|nvme)/i.test(a))) {
      promoteVerdict("blocked", "Raw block device write via dd is blocked.");
    }

    if (exe === "shutdown" || exe === "reboot" || exe === "halt" || exe === "poweroff") {
      promoteVerdict("dangerous", `System power command "${exe}" requires explicit approval.`);
    }

    if (exe === "rm") {
      const flags = effectiveArgs.filter((a) => a.startsWith("-")).join("");
      const hasRecursive = /r/i.test(flags) || effectiveArgs.includes("--recursive");
      const hasForce = /f/i.test(flags) || effectiveArgs.includes("--force");
      const targets = effectiveArgs.filter((a) => !a.startsWith("-"));
      for (const target of targets) {
        if (isRootOrHomeTarget(target)) {
          promoteVerdict("blocked", `Refusing destructive rm target "${target}".`);
        } else if (hasRecursive && (hasForce || target.includes("..") || target.startsWith("/"))) {
          promoteVerdict(
            "dangerous",
            `Recursive deletion "rm ${effectiveArgs.join(" ")}" requires explicit approval.`,
          );
        }
      }
    }

    if (exe === "git") {
      const sub = effectiveArgs[0]?.toLowerCase() ?? "";
      if (
        sub === "push" &&
        effectiveArgs.some((a) => a === "--force" || a === "-f" || a === "--force-with-lease")
      ) {
        promoteVerdict("dangerous", "Force git push requires explicit approval.");
      }
      if (sub === "reset" && effectiveArgs.includes("--hard")) {
        promoteVerdict("dangerous", "git reset --hard requires explicit approval.");
      }
      if (sub === "clean" && effectiveArgs.some((a) => /^-[a-z]*f/i.test(a))) {
        promoteVerdict("dangerous", "git clean -f requires explicit approval.");
      }
    }

    if (exe === "chmod" || exe === "chown") {
      if (effectiveArgs.includes("-R") && effectiveArgs.some((a) => isRootOrHomeTarget(a))) {
        promoteVerdict("blocked", `Refusing recursive ${exe} on root or home directory.`);
      }
    }

    // Collect candidate file paths from arguments and redirections
    const candidateTokens: Array<{ path: string; isWrite: boolean }> = [];
    for (const redir of seg.redirections) {
      const isWrite = redir.operator !== "<";
      candidateTokens.push({ path: redir.target, isWrite });
    }
    const MUTATING_EXES = new Set([
      "rm",
      "mv",
      "cp",
      "mkdir",
      "touch",
      "tee",
      "chmod",
      "chown",
      "ln",
      "truncate",
      "sed",
      "perl",
      "python",
      "python3",
      "node",
      "ruby",
      "curl",
      "wget",
      "tar",
      "unzip",
      "rsync",
      "install",
      "dd",
      "git",
    ]);
    const isMutatingExe = MUTATING_EXES.has(exe);

    for (const rawArg of effectiveArgs) {
      if (!rawArg || rawArg.includes("://")) continue;
      // Extract value part from `--flag=/path` or `key=/path` operands
      const eqIdx = rawArg.indexOf("=");
      const arg = eqIdx > 0 ? rawArg.slice(eqIdx + 1) : rawArg;
      if (!arg || arg.startsWith("-")) continue;
      const homeExpandedArg = arg.replace(/^\$\{?HOME\}?(?=\/|$)/, homedir());
      if (homeExpandedArg.startsWith("$")) {
        if (isMutatingExe) {
          promoteVerdict(
            "dangerous",
            `Mutating command "${exe}" references unexpanded variable "${rawArg}".`,
          );
        }
        continue;
      }
      if (
        homeExpandedArg.startsWith("/") ||
        homeExpandedArg.startsWith("~/") ||
        homeExpandedArg.includes("..")
      ) {
        candidateTokens.push({ path: homeExpandedArg, isWrite: isMutatingExe });
      }
    }

    // Inspect inline shell/interpreter evaluation payloads (`sh -c "..."`, `python3 -c "..."`, `node -e "..."`, `eval "..."`)
    const INLINE_SHELL_EXES = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "eval"]);
    const INLINE_SCRIPT_EXES = new Set([
      "python",
      "python2",
      "python3",
      "node",
      "bun",
      "deno",
      "perl",
      "ruby",
      "php",
    ]);
    if (INLINE_SHELL_EXES.has(exe) || INLINE_SCRIPT_EXES.has(exe)) {
      const inlinePayloads: string[] = [];
      for (let idx = 0; idx < effectiveArgs.length; idx += 1) {
        const a = effectiveArgs[idx] ?? "";
        if (exe === "eval") {
          inlinePayloads.push(a);
        } else if (a === "-c" || a === "-lc" || a === "-e" || a === "--eval") {
          const next = effectiveArgs[idx + 1];
          if (next) inlinePayloads.push(next);
        }
      }
      for (const payload of inlinePayloads) {
        if (INLINE_SHELL_EXES.has(exe)) {
          const nested = inspectShellCommand(payload, options, depth + 1);
          for (const r of nested.reasons) {
            promoteVerdict(
              nested.verdict === "blocked"
                ? "blocked"
                : nested.verdict === "dangerous"
                  ? "dangerous"
                  : "safe",
              r,
            );
          }
          referencedPaths.push(...nested.referencedPaths);
        } else {
          // Script payload: scan embedded paths referencing sensitive roots or excluded/internal files
          const embeddedPaths = payload.match(/(?:~\/|\$\{?HOME\}?\/|\/)[^\s"'`;),]+/g) ?? [];
          for (const rawPath of embeddedPaths) {
            const expandedEmbedded = rawPath.replace(/^\$\{?HOME\}?(?=\/|$)/, homedir());
            candidateTokens.push({ path: expandedEmbedded, isWrite: true });
          }
        }
      }
    }

    const sensitiveCredentialRoots = [
      join(homedir(), ".ssh"),
      join(homedir(), ".aws"),
      join(homedir(), ".gnupg"),
      join(homedir(), ".kube"),
      join(homedir(), ".docker"),
      join(homedir(), ".npmrc"),
      join(homedir(), ".netrc"),
      join(homedir(), ".git-credentials"),
      join(homedir(), "Library", "Keychains"),
    ];

    for (const cand of candidateTokens) {
      if (cand.path.startsWith("/dev/")) continue;
      const expanded = expandHome(cand.path);
      const resolved = isAbsolute(expanded) ? resolve(expanded) : resolve(baseCwd, expanded);
      referencedPaths.push(resolved);

      if (options?.sharedRoot && isProtectedSapBotSystemFile(resolved, options.sharedRoot)) {
        promoteVerdict("blocked", `Access denied: "${cand.path}" points to SapBot internal system storage.`);
        continue;
      }

      if (options?.agent) {
        const canonical = realOrResolved(resolved);
        for (const excluded of options.agent.excludedFolders) {
          if (excluded.trim() && isWithinDir(canonical, expandHome(excluded))) {
            promoteVerdict("blocked", `Command references excluded folder "${excluded}".`);
          }
        }

        if (options.agent.permissionMode !== "full-access") {
          for (const credRoot of sensitiveCredentialRoots) {
            if (isWithinDir(canonical, credRoot)) {
              promoteVerdict(
                "blocked",
                `Access denied: "${cand.path}" points to a protected credential path.`,
              );
            }
          }
        }

        if (options.agent.permissionMode !== "full-access" && options.sharedRoot) {
          if (isProtectedInternalPath(canonical, options.sharedRoot)) {
            promoteVerdict("blocked", `Command references protected internal SapBot data directory.`);
          } else if (cand.isWrite && isProtectedProjectConfigPath(canonical, options.agent.workspacePath)) {
            promoteVerdict(
              "dangerous",
              `Write target "${cand.path}" modifies protected agent/repository configuration.`,
            );
          } else if (cand.isWrite) {
            const allowedRoots = [
              options.agent.workspacePath,
              options.sharedRoot,
              ...options.agent.allowedFolders.filter((f) => f.trim()).map(expandHome),
              ...ALLOWED_SYSTEM_WRITE_PREFIXES,
            ];
            const allowed = allowedRoots.some((root) => isWithinDir(canonical, root));
            if (!allowed) {
              promoteVerdict(
                "blocked",
                `Write target "${cand.path}" is outside the agent workspace and allowed folders.`,
              );
            }
          }
        }
      }
    }
  }

  return {
    verdict,
    reasons: Array.from(new Set(reasons)),
    segments: topSegments,
    referencedPaths: Array.from(new Set(referencedPaths)),
  };
}

function escapeSeatbeltString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

const PROTECTED_REPO_CONFIG_DIRS = [
  ".claude",
  ".codex",
  ".cursor",
  ".gemini",
  ".git/hooks",
  ".github/workflows",
  ".sapbot",
] as const;

const PROTECTED_REPO_CONFIG_FILES = [".mcp.json", ".git/config", "skills-lock.json"] as const;

export function isProtectedProjectConfigPath(resolvedPath: string, workspacePath?: string): boolean {
  const normalized = realOrResolved(resolvedPath).replace(/\\/g, "/");
  const normalizedRoot = workspacePath ? realOrResolved(workspacePath).replace(/\\/g, "/") : "";
  const rel =
    normalizedRoot && normalized.startsWith(`${normalizedRoot}/`)
      ? normalized.slice(normalizedRoot.length + 1)
      : normalized;
  for (const dir of PROTECTED_REPO_CONFIG_DIRS) {
    if (
      rel === dir ||
      rel.startsWith(`${dir}/`) ||
      normalized.includes(`/${dir}/`) ||
      normalized.endsWith(`/${dir}`)
    ) {
      return true;
    }
  }
  for (const file of PROTECTED_REPO_CONFIG_FILES) {
    if (rel === file || normalized.endsWith(`/${file}`)) {
      return true;
    }
  }
  return false;
}

export function canUseMacSeatbelt(): boolean {
  return process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");
}

/**
 * Builds a macOS Seatbelt (`/usr/bin/sandbox-exec`) profile that confines file writes
 * to the agent's workspace, allowed folders, and system temporary directories, while
 * blocking access to excluded folders and internal SapBot database/vault files.
 */
export function buildMacSeatbeltProfile(params: {
  agent: Pick<Agent, "workspacePath" | "allowedFolders" | "excludedFolders"> & {
    permissionMode?: Agent["permissionMode"];
  };
  sharedRoot: string;
}): string {
  const allowedWriteSubpaths = new Set<string>([
    realOrResolved(params.agent.workspacePath),
    realOrResolved(params.sharedRoot),
    ...params.agent.allowedFolders.filter((f) => f.trim()).map((f) => realOrResolved(expandHome(f))),
    "/tmp",
    "/private/tmp",
    "/var/folders",
    "/private/var/folders",
    "/private/var/tmp",
    "/dev",
  ]);

  const deniedSubpaths = new Set<string>([
    ...params.agent.excludedFolders.filter((f) => f.trim()).map((f) => realOrResolved(expandHome(f))),
    realOrResolved(join(params.sharedRoot, "Data")),
  ]);

  if (params.agent.permissionMode !== "full-access") {
    for (const rel of [".ssh", ".aws", ".gnupg", ".kube", ".docker", "Library/Keychains"]) {
      deniedSubpaths.add(realOrResolved(join(homedir(), rel)));
    }
  }

  const lines: string[] = ["(version 1)", "(allow default)", "(deny file-write*)", "(allow file-write*"];
  for (const subpath of allowedWriteSubpaths) {
    lines.push(`  (subpath "${escapeSeatbeltString(subpath)}")`);
  }
  lines.push(")");

  for (const denied of deniedSubpaths) {
    lines.push(`(deny file-read* file-write* (subpath "${escapeSeatbeltString(denied)}"))`);
  }

  if (params.agent.permissionMode !== "full-access") {
    for (const relFile of [".npmrc", ".netrc", ".git-credentials"]) {
      const targetFile = realOrResolved(join(homedir(), relFile));
      lines.push(`(deny file-read* file-write* (literal "${escapeSeatbeltString(targetFile)}"))`);
    }
    const workspaceResolved = realOrResolved(params.agent.workspacePath);
    for (const relCfgDir of PROTECTED_REPO_CONFIG_DIRS) {
      lines.push(
        `(deny file-write* (subpath "${escapeSeatbeltString(join(workspaceResolved, relCfgDir))}"))`,
      );
    }
    for (const relCfgFile of PROTECTED_REPO_CONFIG_FILES) {
      lines.push(
        `(deny file-write* (literal "${escapeSeatbeltString(join(workspaceResolved, relCfgFile))}"))`,
      );
    }
  }

  const dotSapbot = realOrResolved(join(homedir(), ".sapbot"));
  const dotSapbotServer = realOrResolved(join(homedir(), ".sapbot-server"));
  const baseWorkspaceRoot = realOrResolved(dirname(params.sharedRoot));
  const sharedDataDir = realOrResolved(join(params.sharedRoot, "Data"));
  const macAppSupportSapbot = realOrResolved(join(homedir(), "Library", "Application Support", "SapBot"));
  const macAppSupportSapbotHyphenDev = realOrResolved(
    join(homedir(), "Library", "Application Support", "SapBot-Dev"),
  );
  const macAppSupportSapbotDev = realOrResolved(
    join(homedir(), "Library", "Application Support", "SapBot Dev"),
  );
  const macProviderAccountsDir = realOrResolved(
    join(homedir(), "Library", "Application Support", "SapBot", "provider-accounts"),
  );
  const macHyphenDevProviderAccountsDir = realOrResolved(
    join(homedir(), "Library", "Application Support", "SapBot-Dev", "provider-accounts"),
  );
  const macDevProviderAccountsDir = realOrResolved(
    join(homedir(), "Library", "Application Support", "SapBot Dev", "provider-accounts"),
  );
  const configProviderAccountsDir = realOrResolved(join(homedir(), ".config", "SapBot", "provider-accounts"));
  const dotSapbotProviderAccountsDir = realOrResolved(join(dotSapbot, "provider-accounts"));

  const protectedDirs = [
    dotSapbot,
    dotSapbotServer,
    baseWorkspaceRoot,
    sharedDataDir,
    macAppSupportSapbot,
    macAppSupportSapbotHyphenDev,
    macAppSupportSapbotDev,
  ];
  if (process.env.SAPBOT_DATA_DIR?.trim()) {
    protectedDirs.push(realOrResolved(process.env.SAPBOT_DATA_DIR.trim()));
  }
  if (process.env.SAPBOT_DB_PATH?.trim()) {
    protectedDirs.push(realOrResolved(dirname(process.env.SAPBOT_DB_PATH.trim())));
  }

  for (const dir of protectedDirs) {
    for (const file of [
      "sapbot.db",
      "sapbot.db-wal",
      "sapbot.db-shm",
      "sapbot.db.vault-key",
      "agent-data.db",
      "agent-data.db-wal",
      "agent-data.db-shm",
      ".vault-key",
    ]) {
      lines.push(`(deny file-read* file-write* (literal "${escapeSeatbeltString(join(dir, file))}"))`);
    }
  }
  if (process.env.SAPBOT_VAULT_KEY_PATH?.trim()) {
    lines.push(
      `(deny file-read* file-write* (literal "${escapeSeatbeltString(realOrResolved(process.env.SAPBOT_VAULT_KEY_PATH.trim()))}"))`,
    );
  }
  lines.push(`(deny file-read* file-write* (subpath "${escapeSeatbeltString(macProviderAccountsDir)}"))`);
  lines.push(
    `(deny file-read* file-write* (subpath "${escapeSeatbeltString(macHyphenDevProviderAccountsDir)}"))`,
  );
  lines.push(`(deny file-read* file-write* (subpath "${escapeSeatbeltString(macDevProviderAccountsDir)}"))`);
  lines.push(`(deny file-read* file-write* (subpath "${escapeSeatbeltString(configProviderAccountsDir)}"))`);
  lines.push(
    `(deny file-read* file-write* (subpath "${escapeSeatbeltString(dotSapbotProviderAccountsDir)}"))`,
  );

  return lines.join("\n");
}

/**
 * Manages per-(agentId, threadId) persistent working directories and exported
 * environment variables across `run_command` invocations.
 */
export class ShellSessionManager {
  readonly #sessions = new Map<string, PersistentShellState>();
  readonly #maxSessions = 200;

  #key(agentId: string, threadId: string): string {
    return `${agentId}::${threadId || "default"}`;
  }

  getSession(agentId: string, threadId: string, defaultCwd: string): PersistentShellState {
    const key = this.#key(agentId, threadId);
    const existing = this.#sessions.get(key);
    if (existing && existsSync(existing.cwd)) {
      return existing;
    }
    const created: PersistentShellState = {
      agentId,
      threadId: threadId || "default",
      cwd: defaultCwd,
      env: existing?.env ? { ...existing.env } : {},
      commandCount: existing?.commandCount ?? 0,
      updatedAt: Date.now(),
    };
    this.#sessions.set(key, created);
    this.#pruneIfNeeded();
    return created;
  }

  resetSession(agentId: string, threadId: string): void {
    this.#sessions.delete(this.#key(agentId, threadId));
  }

  clearThread(threadId: string): void {
    if (!threadId) return;
    const suffix = `::${threadId}`;
    for (const key of this.#sessions.keys()) {
      if (key.endsWith(suffix)) {
        this.#sessions.delete(key);
      }
    }
  }

  clearAgent(agentId: string): void {
    if (!agentId) return;
    const prefix = `${agentId}::`;
    for (const key of this.#sessions.keys()) {
      if (key.startsWith(prefix)) {
        this.#sessions.delete(key);
      }
    }
  }

  /**
   * Wraps a POSIX shell command with an EXIT trap so that working directory (`cd`)
   * and `export` changes are captured and persisted even when the command exits.
   */
  wrapPosixCommandForPersistence(command: string): {
    wrappedCommand: string;
    capturesEnv: boolean;
    markers: ShellPersistenceMarkers;
  } {
    const nonce = randomBytes(8).toString("hex");
    const markers: ShellPersistenceMarkers = {
      begin: `__SAPBOT_SHELL_STATE_BEGIN_${nonce}__`,
      end: `__SAPBOT_SHELL_STATE_END_${nonce}__`,
      envSep: `__SAPBOT_SHELL_ENV_SEP_${nonce}__`,
    };
    const capturesEnv = /\b(?:export|unset)\b|[A-Za-z_][A-Za-z0-9_]*=/.test(command);
    const envCaptureSnippet = capturesEnv
      ? `printf '%s\\n' "${markers.envSep}"; export -p 2>/dev/null || true;`
      : "";
    const wrappedCommand = [
      `__sapbot_exit_trap() {`,
      `  __sapbot_ec=$?`,
      `  printf '\\n${markers.begin}\\n%s\\n' "$(pwd -P 2>/dev/null || pwd)"`,
      `  ${envCaptureSnippet}`,
      `  printf '${markers.end}\\n'`,
      `  exit $__sapbot_ec`,
      `}`,
      `trap __sapbot_exit_trap EXIT`,
      command,
    ].join("\n");
    return { wrappedCommand, capturesEnv, markers };
  }

  /**
   * Strips the state capture block from `stdout` and updates the thread's persistent
   * shell session (`cwd` and `env`) if valid and authorized.
   */
  extractAndApplyState(params: {
    agent: Agent;
    threadId: string;
    sharedRoot: string;
    rawStdout: string;
    baseEnv: Record<string, string | undefined>;
    markers?: ShellPersistenceMarkers;
  }): { cleanStdout: string; state: PersistentShellState } {
    const { agent, threadId, sharedRoot, rawStdout, baseEnv } = params;
    const markers = params.markers ?? DEFAULT_PERSISTENCE_MARKERS;
    const session = this.getSession(agent.id, threadId, agent.workspacePath);
    const startIdx = rawStdout.lastIndexOf(markers.begin);
    if (startIdx === -1) {
      session.commandCount += 1;
      session.updatedAt = Date.now();
      return { cleanStdout: rawStdout, state: session };
    }

    const endIdx = rawStdout.indexOf(markers.end, startIdx);
    const cleanStdout =
      endIdx !== -1
        ? `${rawStdout.slice(0, startIdx).replace(/\n$/, "")}${rawStdout.slice(endIdx + markers.end.length)}`
        : rawStdout.slice(0, startIdx).replace(/\n$/, "");

    const payload =
      endIdx !== -1
        ? rawStdout.slice(startIdx + markers.begin.length, endIdx).trim()
        : rawStdout.slice(startIdx + markers.begin.length).trim();

    const [pwdPart, envPart] = payload.split(markers.envSep);
    const candidatePwd = pwdPart?.trim();
    if (candidatePwd && existsSync(candidatePwd)) {
      try {
        const authorizedPwd = resolveAuthorizedPath(agent, sharedRoot, candidatePwd, "write");
        session.cwd = authorizedPwd;
      } catch {
        // Keep previous authorized cwd if command attempted to cd outside workspace bounds
      }
    }

    if (envPart) {
      const parsedExports = parsePosixExportOutput(envPart);
      for (const [k, v] of Object.entries(parsedExports)) {
        if (isBlockedVaultEnvKey(k) || k === "PWD" || k === "OLDPWD" || k === "SHLVL" || k === "_") {
          continue;
        }
        if (baseEnv[k] !== v) {
          session.env[k] = v;
        }
      }
    }

    session.commandCount += 1;
    session.updatedAt = Date.now();
    return { cleanStdout, state: session };
  }

  #pruneIfNeeded(): void {
    if (this.#sessions.size <= this.#maxSessions) return;
    const sorted = Array.from(this.#sessions.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    while (this.#sessions.size > this.#maxSessions && sorted.length > 0) {
      const oldest = sorted.shift();
      if (oldest) this.#sessions.delete(oldest[0]);
    }
  }
}

function parsePosixExportOutput(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    const match = trimmed.match(
      /^(?:export|declare\s+-[a-zA-Z]+|typeset\s+-[a-zA-Z]+)\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)$/,
    );
    if (!match) continue;
    const key = match[1];
    let val = match[2]?.trim() ?? "";
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
    }
    if (key) {
      result[key] = val;
    }
  }
  return result;
}

const DOCKER_HOST_ONLY_ENV_KEYS = new Set([
  "HOME",
  "PATH",
  "TMPDIR",
  "TEMP",
  "TMP",
  "SHELL",
  "USER",
  "LOGNAME",
  "PWD",
  "OLDPWD",
  "HISTFILE",
  "SSH_AUTH_SOCK",
  "SSH_AGENT_PID",
  "DOCKER_HOST",
]);

let cachedDockerProbe: { bin: string; ok: boolean; checkedAt: number } | null = null;

/**
 * Resolves the Docker CLI binary path if present on the host (respecting `SAPBOT_DOCKER_BIN`).
 */
export function resolveDockerBinary(): string | null {
  const override = process.env.SAPBOT_DOCKER_BIN?.trim();
  if (override) {
    return existsSync(override) ? override : null;
  }
  const candidates = ["/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/usr/bin/docker"];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  try {
    const resolved = execFileSync(process.platform === "win32" ? "where" : "which", ["docker"], {
      timeout: 1500,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split(/\r?\n/)[0]
      ?.trim();
    return resolved && existsSync(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

/**
 * Checks whether the Docker daemon is reachable for running isolated agent containers.
 */
export function isDockerSandboxAvailable(options?: { bypassCache?: boolean }): boolean {
  const bin = resolveDockerBinary();
  if (!bin) return false;
  const now = Date.now();
  if (
    !options?.bypassCache &&
    cachedDockerProbe &&
    cachedDockerProbe.bin === bin &&
    now - cachedDockerProbe.checkedAt < 10_000
  ) {
    return cachedDockerProbe.ok;
  }
  let ok = false;
  try {
    execFileSync(bin, ["info", "--format", "{{.ServerVersion}}"], {
      timeout: 2500,
      stdio: "ignore",
    });
    ok = true;
  } catch {
    ok = false;
  }
  cachedDockerProbe = { bin, ok, checkedAt: now };
  return ok;
}

function translateDockerHostPath(containerPath: string): string {
  const hostDataDirRaw = process.env.SAPBOT_DOCKER_HOST_DATA_DIR?.trim();
  if (!hostDataDirRaw) {
    return containerPath;
  }
  const containerDataDirRaw =
    process.env.SAPBOT_DOCKER_CONTAINER_DATA_DIR?.trim() ||
    process.env.SAPBOT_DATA_DIR?.trim() ||
    "/data/sapbot";
  const containerRoot = realOrResolved(containerDataDirRaw);
  const hostRoot = resolve(hostDataDirRaw);
  if (containerPath === containerRoot) {
    return hostRoot;
  }
  if (isWithinDir(containerPath, containerRoot)) {
    const rel = relative(containerRoot, containerPath);
    return join(hostRoot, rel);
  }
  return containerPath;
}

/**
 * Builds a hardened `docker run` invocation for executing an agent shell command
 * inside an ephemeral, capability-dropped container mounted only to authorized paths.
 */
export function buildDockerSandboxInvocation(params: {
  agent: Agent;
  sharedRoot: string;
  cwd: string;
  command: string;
  env?: Record<string, string | undefined>;
  image?: string;
  dockerBin?: string;
  useEnvFile?: boolean;
}): { bin: string; args: string[]; containerName: string; cleanup: () => void } {
  const { agent, sharedRoot, cwd, command } = params;
  const bin = params.dockerBin?.trim() || resolveDockerBinary() || "docker";
  const image =
    params.image?.trim() || process.env.SAPBOT_DOCKER_SANDBOX_IMAGE?.trim() || "node:22-bookworm-slim";
  const containerName = `sapbot-sbx-${randomBytes(6).toString("hex")}`;

  const realWorkspace = realOrResolved(agent.workspacePath);
  const realSharedRoot = realOrResolved(sharedRoot);
  const realCwd = realOrResolved(cwd);

  const args: string[] = [
    "run",
    "--rm",
    "--name",
    containerName,
    "-i",
    "--init",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    "--pids-limit=256",
    "--memory=2g",
    "--cpus=2",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,size=256m",
    "-e",
    "HOME=/tmp",
    "-e",
    "HISTFILE=/dev/null",
  ];

  if (
    process.platform === "linux" &&
    typeof process.getuid === "function" &&
    typeof process.getgid === "function"
  ) {
    args.push("--user", `${process.getuid()}:${process.getgid()}`);
  }

  const networkOverride = process.env.SAPBOT_DOCKER_NETWORK?.trim();
  if (networkOverride) {
    args.push("--network", networkOverride);
  } else if (process.env.SAPBOT_DOCKER_ALLOW_NETWORK !== "1") {
    args.push("--network", "none");
  }

  // Mount primary workspace at its canonical path (translating source path when running inside a container)
  args.push("-v", `${translateDockerHostPath(realWorkspace)}:${realWorkspace}:rw`);

  // Mount shared folder when distinct and not blocked, while masking internal Data/ SQLite dir
  if (
    realSharedRoot !== realWorkspace &&
    existsSync(realSharedRoot) &&
    !isWithinDir(realWorkspace, realSharedRoot)
  ) {
    const sharedMode = agent.permissionMode === "full-access" ? "rw" : "ro";
    args.push("-v", `${translateDockerHostPath(realSharedRoot)}:${realSharedRoot}:${sharedMode}`);
    const internalDataDir = join(realSharedRoot, "Data");
    if (existsSync(internalDataDir)) {
      args.push("--tmpfs", `${internalDataDir}:ro,size=1m`);
    }
  }

  // Mount explicitly allowed folders (skipping protected SapBot internal/system/credential/root paths)
  const dangerousMountRoots = new Set<string>([
    realOrResolved("/"),
    realOrResolved(homedir()),
    realOrResolved(join(homedir(), ".sapbot")),
    realOrResolved(join(homedir(), ".sapbot-server")),
    realOrResolved(join(homedir(), ".ssh")),
    realOrResolved(join(homedir(), ".aws")),
    realOrResolved(join(homedir(), ".gnupg")),
    realOrResolved(join(homedir(), ".kube")),
    realOrResolved(join(homedir(), ".docker")),
    realOrResolved(join(homedir(), "Library", "Keychains")),
  ]);
  const mountedSet = new Set([realWorkspace, realSharedRoot]);
  for (const rawAllowed of agent.allowedFolders) {
    const trimmed = rawAllowed.trim();
    if (!trimmed) continue;
    const candidate = realOrResolved(expandHome(trimmed));
    if (
      mountedSet.has(candidate) ||
      !existsSync(candidate) ||
      dangerousMountRoots.has(candidate) ||
      isProtectedInternalPath(candidate, sharedRoot) ||
      isProtectedSapBotSystemFile(candidate, sharedRoot)
    ) {
      continue;
    }
    mountedSet.add(candidate);
    args.push("-v", `${translateDockerHostPath(candidate)}:${candidate}:rw`);
  }

  const safeCwd = Array.from(mountedSet).some((root) => isWithinDir(realCwd, root)) ? realCwd : realWorkspace;

  // Mask excluded folders/files that fall inside mounted roots
  for (const rawExcluded of agent.excludedFolders) {
    const trimmed = rawExcluded.trim();
    if (!trimmed) continue;
    const excluded = realOrResolved(expandHome(trimmed));
    if (
      existsSync(excluded) &&
      (isWithinDir(excluded, realWorkspace) ||
        Array.from(mountedSet).some((root) => isWithinDir(excluded, root)))
    ) {
      try {
        if (statSync(excluded).isDirectory()) {
          args.push("--tmpfs", `${excluded}:ro,size=1m`);
        } else {
          args.push("-v", `/dev/null:${excluded}:ro`);
        }
      } catch {
        args.push("--tmpfs", `${excluded}:ro,size=1m`);
      }
    }
  }

  // Forward only safe, non-host-specific, non-secret env vars
  let cleanup = () => {};
  if (params.env) {
    const safeEnv = stripHostSecretEnv(params.env);
    const filteredEntries: Array<[string, string]> = [];
    for (const [key, val] of Object.entries(safeEnv)) {
      if (val === undefined) continue;
      if (DOCKER_HOST_ONLY_ENV_KEYS.has(key) || isBlockedVaultEnvKey(key)) continue;
      if (key.includes("\n") || key.includes("\r") || val.includes("\n") || val.includes("\r")) continue;
      filteredEntries.push([key, val]);
    }
    if (params.useEnvFile && filteredEntries.length > 0) {
      const envTempDir = mkdtempSync(join(tmpdir(), "sapbot-docker-env-"));
      const envFilePath = join(envTempDir, "sandbox.env");
      writeFileSync(envFilePath, `${filteredEntries.map(([k, v]) => `${k}=${v}`).join("\n")}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      args.push("--env-file", envFilePath);
      cleanup = () => {
        try {
          rmSync(envTempDir, { recursive: true, force: true });
        } catch {
          // Ignore temp cleanup failure
        }
      };
    } else {
      for (const [key, val] of filteredEntries) {
        args.push("-e", `${key}=${val}`);
      }
    }
  }

  args.push("-w", safeCwd, image, "/bin/sh", "-lc", command);
  return { bin, args, containerName, cleanup };
}
