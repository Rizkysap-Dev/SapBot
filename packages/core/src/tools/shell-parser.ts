import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { analyzeShellAst } from "./shell-ast.js";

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

export function unwrapCommandSegment(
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

const PURE_READ_EXES = new Set([
  "ls",
  "pwd",
  "which",
  "echo",
  "cat",
  "head",
  "tail",
  "wc",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "stat",
  "file",
  "sort",
  "uniq",
  "cut",
  "tr",
  "diff",
  "tree",
  "du",
  "df",
  "basename",
  "dirname",
]);

const FIND_UNSAFE_FLAGS = new Set([
  "-exec",
  "-execdir",
  "-ok",
  "-okdir",
  "-delete",
  "-fls",
  "-fprint",
  "-fprint0",
  "-fprintf",
]);

const READ_ONLY_GIT_SUBCOMMANDS = new Set(["status", "log", "diff", "show", "branch"]);
const READ_ONLY_GH_SUBCOMMANDS: Record<string, Set<string>> = {
  repo: new Set(["view", "list"]),
  pr: new Set(["view", "list", "diff", "status", "checks"]),
  issue: new Set(["view", "list", "status"]),
  release: new Set(["view", "list"]),
  run: new Set(["view", "list"]),
};
const GH_UNSAFE_FLAGS = new Set([
  "-w",
  "--web",
  "-e",
  "--editor",
  "-o",
  "--output",
  "--clobber",
  "-x",
  "--method",
  "-f",
  "--field",
  "-F",
  "--raw-field",
  "--input",
  "--watch",
]);
const GIT_BRANCH_UNSAFE_FLAGS = new Set([
  "-d",
  "-D",
  "-m",
  "-M",
  "-c",
  "-C",
  "-f",
  "--delete",
  "--move",
  "--copy",
  "--force",
  "--set-upstream-to",
  "-u",
  "--unset-upstream",
  "--edit-description",
  "--create-reflog",
]);

const MAX_READ_ONLY_SYMLINK_DEPTH = 24;

function pathEntryExistsSync(targetPath: string): boolean {
  try {
    lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

function resolveCanonicalReadOnlyPath(targetPath: string, depth = 0): string {
  if (depth > MAX_READ_ONLY_SYMLINK_DEPTH) {
    throw new Error("Too many levels of symbolic links.");
  }
  const abs = resolve(targetPath);
  if (existsSync(abs)) {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  }
  let current = abs;
  const suffixParts: string[] = [];
  while (!pathEntryExistsSync(current)) {
    const parent = resolve(current, "..");
    if (parent === current) break;
    suffixParts.unshift(current.slice(parent.length).replace(/^[/\\]+/, ""));
    current = parent;
  }
  if (pathEntryExistsSync(current)) {
    try {
      return resolve(realpathSync(current), ...suffixParts);
    } catch {
      try {
        const st = lstatSync(current);
        if (st.isSymbolicLink()) {
          const linkTarget = readlinkSync(current);
          const resolvedTarget = isAbsolute(linkTarget) ? linkTarget : resolve(dirname(current), linkTarget);
          const joined = suffixParts.length > 0 ? resolve(resolvedTarget, ...suffixParts) : resolvedTarget;
          return resolveCanonicalReadOnlyPath(joined, depth + 1);
        }
      } catch {
        return abs;
      }
      return abs;
    }
  }
  return abs;
}

function isWithinCanonicalRoots(candidatePath: string, canonicalRoots: readonly string[]): boolean {
  try {
    const canonical = resolveCanonicalReadOnlyPath(candidatePath);
    return canonicalRoots.some((root) => canonical === root || canonical.startsWith(`${root}${sep}`));
  } catch {
    return false;
  }
}

function isPathAllowedForReadOnlyShell(
  rawArg: string,
  canonicalRoots?: readonly string[],
  cwd?: string,
): boolean {
  const trimmed = rawArg.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith("$") || trimmed === "~" || trimmed.startsWith("~/")) {
    return false;
  }
  if (/(?:^|[\\/])\.\.(?:$|[\\/])/.test(trimmed) || trimmed === "..") {
    return false;
  }
  if (isAbsolute(trimmed)) {
    if (!canonicalRoots || canonicalRoots.length === 0) {
      return false;
    }
    return isWithinCanonicalRoots(trimmed, canonicalRoots);
  }
  if (canonicalRoots && canonicalRoots.length > 0 && cwd) {
    const absCandidate = resolve(cwd, trimmed);
    if (pathEntryExistsSync(absCandidate)) {
      return isWithinCanonicalRoots(absCandidate, canonicalRoots);
    }
  }
  return true;
}

const ATTACHED_FLAG_PATH_RE = /^-[a-zA-Z]+((?:[/~$]|\.\.).*)$/;

function isSafeOperandToken(rawArg: string, canonicalRoots?: readonly string[], cwd?: string): boolean {
  if (!rawArg) return true;
  if (rawArg.startsWith("-")) {
    const eqIdx = rawArg.indexOf("=");
    if (eqIdx > 0) {
      const valuePart = rawArg.slice(eqIdx + 1);
      if (
        valuePart.startsWith("/") ||
        valuePart.startsWith("~") ||
        valuePart.startsWith("$") ||
        /(?:^|[\\/])\.\.(?:$|[\\/])/.test(valuePart) ||
        valuePart === ".."
      ) {
        return isPathAllowedForReadOnlyShell(valuePart, canonicalRoots, cwd);
      }
      if (
        canonicalRoots &&
        canonicalRoots.length > 0 &&
        cwd &&
        pathEntryExistsSync(resolve(cwd, valuePart))
      ) {
        return isPathAllowedForReadOnlyShell(valuePart, canonicalRoots, cwd);
      }
      return true;
    }
    const attachedMatch = rawArg.match(ATTACHED_FLAG_PATH_RE);
    if (attachedMatch?.[1]) {
      return isPathAllowedForReadOnlyShell(attachedMatch[1], canonicalRoots, cwd);
    }
    return true;
  }
  const eqIdx = rawArg.indexOf("=");
  const valuePart = eqIdx > 0 ? rawArg.slice(eqIdx + 1) : rawArg;
  if (
    valuePart.startsWith("/") ||
    valuePart.startsWith("~") ||
    valuePart.startsWith("$") ||
    /(?:^|[\\/])\.\.(?:$|[\\/])/.test(valuePart) ||
    valuePart === ".."
  ) {
    return isPathAllowedForReadOnlyShell(valuePart, canonicalRoots, cwd);
  }
  return isPathAllowedForReadOnlyShell(valuePart, canonicalRoots, cwd);
}

/**
 * Returns true strictly for benign, side-effect-free inspection shell commands
 * confined to relative/workspace paths with no write redirections, subshells, or
 * mutating flags/pipelines.
 */
export function isReadOnlySafeShellCommand(
  command: string,
  options?: {
    allowWorkspaceChecks?: boolean;
    workspaceRoots?: string[];
    cwd?: string;
  },
): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;

  const ast = analyzeShellAst(trimmed);
  if (ast.hasCompoundConstructs || ast.unclosedQuote || ast.heredocs.length > 0 || ast.hazards.length > 0) {
    return false;
  }

  const canonicalRoots = options?.workspaceRoots
    ?.filter((r) => r.trim())
    .map((r) => resolveCanonicalReadOnlyPath(r));
  const resolvedCwd = options?.cwd?.trim() ? resolve(options.cwd.trim()) : undefined;
  if (resolvedCwd && canonicalRoots && canonicalRoots.length > 0) {
    if (!isWithinCanonicalRoots(resolvedCwd, canonicalRoots)) {
      return false;
    }
  }

  const segments = tokenizeShellCommand(trimmed);
  if (segments.length === 0) return false;

  for (const seg of segments) {
    if (seg.operatorBefore === "&") return false;
    if (seg.subshells.length > 0) return false;
    if (seg.redirections.some((r) => r.operator !== "<")) return false;
    if (seg.redirections.some((r) => !isPathAllowedForReadOnlyShell(r.target, canonicalRoots, resolvedCwd))) {
      return false;
    }
    if (Object.keys(seg.envAssignments).length > 0) return false;

    const rawExe = seg.executable?.split("/").pop()?.toLowerCase() ?? "";
    if (!rawExe) return false;
    if (rawExe !== "command" && rawExe !== "time" && WRAPPER_EXES.has(rawExe)) {
      return false;
    }

    const { exe, effectiveArgs } =
      rawExe === "command" || rawExe === "time"
        ? unwrapCommandSegment(seg.executable, seg.args)
        : { exe: rawExe, effectiveArgs: seg.args };
    if (!exe || WRAPPER_EXES.has(exe)) return false;

    for (const arg of effectiveArgs) {
      if (!isSafeOperandToken(arg, canonicalRoots, resolvedCwd)) {
        return false;
      }
    }

    if (PURE_READ_EXES.has(exe)) {
      if (exe === "sort") {
        if (effectiveArgs.some((a) => a === "-o" || a.startsWith("-o") || a.startsWith("--output"))) {
          return false;
        }
      }
      if (exe === "rg") {
        if (effectiveArgs.some((a) => a === "--pre" || a.startsWith("--pre="))) {
          return false;
        }
      }
      if (exe === "uniq") {
        const positionals = effectiveArgs.filter((a) => !a.startsWith("-"));
        if (positionals.length > 1) return false;
      }
      continue;
    }

    if (exe === "find") {
      if (effectiveArgs.some((a) => FIND_UNSAFE_FLAGS.has(a.toLowerCase()))) {
        return false;
      }
      continue;
    }

    if (exe === "git") {
      let idx = 0;
      let unsafeGlobal = false;
      while (idx < effectiveArgs.length) {
        const tok = effectiveArgs[idx] ?? "";
        if (tok === "--no-pager" || tok === "--literal-pathspecs") {
          idx += 1;
          continue;
        }
        if (tok === "-C") {
          const dirArg = effectiveArgs[idx + 1] ?? "";
          if (!dirArg || !isPathAllowedForReadOnlyShell(dirArg, canonicalRoots, resolvedCwd)) {
            unsafeGlobal = true;
            break;
          }
          idx += 2;
          continue;
        }
        if (tok.startsWith("-")) {
          unsafeGlobal = true;
          break;
        }
        break;
      }
      if (unsafeGlobal) return false;
      const sub = (effectiveArgs[idx] ?? "").toLowerCase();
      if (!READ_ONLY_GIT_SUBCOMMANDS.has(sub)) return false;
      const subArgs = effectiveArgs.slice(idx + 1);
      if (subArgs.some((a) => a.startsWith("--output") || a === "--ext-diff" || a === "--textconv")) {
        return false;
      }
      if (sub === "branch") {
        if (subArgs.some((a) => GIT_BRANCH_UNSAFE_FLAGS.has(a))) return false;
        const hasNonFlag = subArgs.some((a) => !a.startsWith("-"));
        const isListOnly = subArgs.some((a) => a === "--list" || a === "-l");
        if (hasNonFlag && !isListOnly) return false;
      }
      continue;
    }

    if (exe === "gh") {
      const first = (effectiveArgs[0] ?? "").toLowerCase();
      if (!first || first.startsWith("-")) return false;
      const hasUnsafeFlag = effectiveArgs.some((arg) => {
        const lowerFlag = arg.split("=")[0]?.toLowerCase() ?? "";
        return GH_UNSAFE_FLAGS.has(lowerFlag);
      });
      if (hasUnsafeFlag) return false;
      if (first === "status") {
        continue;
      }
      const second = (effectiveArgs[1] ?? "").toLowerCase();
      if (!second || second.startsWith("-")) return false;
      const allowedActions = READ_ONLY_GH_SUBCOMMANDS[first];
      if (!allowedActions?.has(second)) return false;
      continue;
    }

    if (options?.allowWorkspaceChecks) {
      if (exe === "bun") {
        const first = (effectiveArgs[0] ?? "").toLowerCase();
        if (first === "test") continue;
      }
      if (exe === "tsc") {
        const hasNoEmit = effectiveArgs.some((a) => a.toLowerCase() === "--noemit");
        const hasWatch = effectiveArgs.some((a) => a === "-w" || a === "--watch");
        if (hasNoEmit && !hasWatch) continue;
      }
    }

    return false;
  }

  return true;
}

interface PositionedShellWord {
  raw: string;
  start: number;
  end: number;
}

const GIT_GLOBAL_FLAGS_WITH_ARG = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
  "--exec-path",
]);

function splitTopLevelCommandRanges(command: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  let segStart = 0;
  let quote: "'" | '"' | "`" | null = null;
  let dollarParenDepth = 0;

  const pushSegment = (end: number) => {
    let s = segStart;
    let e = end;
    while (s < e && /\s/.test(command[s] ?? "")) s += 1;
    while (e > s && /\s/.test(command[e - 1] ?? "")) e -= 1;
    if (e > s) {
      ranges.push({ start: s, end: e });
    }
  };

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] ?? "";
    const next = command[i + 1] ?? "";

    if (quote) {
      if (quote !== "'" && ch === "\\" && next) {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "\\" && next) {
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }

    if (ch === "$" && next === "(") {
      dollarParenDepth += 1;
      i += 1;
      continue;
    }

    if (dollarParenDepth > 0) {
      if (ch === ")") {
        dollarParenDepth -= 1;
      }
      continue;
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      pushSegment(i);
      i += 1;
      segStart = i + 1;
      continue;
    }
    if (ch === "|" || ch === ";" || ch === "\n" || ch === "(" || ch === ")") {
      pushSegment(i);
      segStart = i + 1;
      continue;
    }
    if (ch === "&" && command[i - 1] !== ">" && next !== ">") {
      pushSegment(i);
      segStart = i + 1;
    }
  }

  pushSegment(command.length);
  return ranges;
}

function scanWordsWithOffsets(command: string, segStart: number, segEnd: number): PositionedShellWord[] {
  const words: PositionedShellWord[] = [];
  let wordStart = -1;
  let quote: "'" | '"' | null = null;
  let subshellDepth = 0;

  const flushWord = (endIdx: number) => {
    if (wordStart >= 0 && endIdx > wordStart) {
      words.push({
        raw: command.slice(wordStart, endIdx),
        start: wordStart,
        end: endIdx,
      });
    }
    wordStart = -1;
  };

  for (let i = segStart; i < segEnd; i += 1) {
    const ch = command[i] ?? "";
    const next = i + 1 < segEnd ? (command[i + 1] ?? "") : "";

    if (quote) {
      if (quote === '"' && ch === "\\" && next) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === "$" && next === "(") {
      if (wordStart < 0) wordStart = i;
      subshellDepth += 1;
      i += 1;
      continue;
    }
    if (subshellDepth > 0) {
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
      if (ch === "\\" && next) {
        i += 1;
        continue;
      }
      if (ch === ")") {
        subshellDepth -= 1;
      }
      continue;
    }

    if (/\s/.test(ch)) {
      flushWord(i);
      continue;
    }

    if (ch === ">" || ch === "<" || (ch === "2" && next === ">") || (ch === "&" && next === ">")) {
      flushWord(i);
      let opLen = 1;
      if ((ch === "2" || ch === "&") && next === ">") {
        opLen = command[i + 2] === ">" ? 3 : 2;
      } else if ((ch === ">" && next === ">") || (ch === "<" && (next === "<" || next === "-"))) {
        opLen = next === "<" && command[i + 2] === "<" ? 3 : 2;
        if (ch === "<" && next === "<" && command[i + 2] === "-") {
          opLen = 3;
        }
      }
      words.push({
        raw: command.slice(i, i + opLen),
        start: i,
        end: i + opLen,
      });
      i += opLen - 1;
      continue;
    }

    if (wordStart < 0) {
      wordStart = i;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "\\" && next) {
      i += 1;
    }
  }

  flushWord(segEnd);
  return words;
}

function unwrapWordIndex(words: PositionedShellWord[]): number {
  let idx = 0;
  while (idx < words.length) {
    const normalized = normalizeShellWord(words[idx]?.raw ?? "");
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(normalized)) {
      idx += 1;
      continue;
    }
    break;
  }

  let hops = 0;
  while (idx < words.length && hops < 8) {
    const exe = normalizeShellWord(words[idx]?.raw ?? "")
      .split(/[\\/]/)
      .pop()
      ?.toLowerCase();
    if (!exe || !WRAPPER_EXES.has(exe)) {
      return idx;
    }
    hops += 1;
    idx += 1;
    if (exe === "env") {
      while (idx < words.length) {
        const tok = normalizeShellWord(words[idx]?.raw ?? "");
        if (tok === "--") {
          idx += 1;
          break;
        }
        if (tok === "-u" || tok === "--unset" || tok === "-C" || tok === "--chdir" || tok === "-S") {
          idx += 2;
          continue;
        }
        if (tok.startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
          idx += 1;
          continue;
        }
        break;
      }
    } else if (exe === "nice") {
      while (idx < words.length) {
        const tok = normalizeShellWord(words[idx]?.raw ?? "");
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
    } else if (exe === "timeout" || exe === "xargs" || exe === "stdbuf") {
      while (idx < words.length) {
        const tok = normalizeShellWord(words[idx]?.raw ?? "");
        if (tok === "--") {
          idx += 1;
          break;
        }
        if (
          (exe === "timeout" &&
            (tok === "-k" || tok === "--kill-after" || tok === "-s" || tok === "--signal")) ||
          (exe === "xargs" &&
            (tok === "-n" || tok === "-P" || tok === "-I" || tok === "-d" || tok === "-E")) ||
          (exe === "stdbuf" && (tok === "-i" || tok === "-o" || tok === "-e"))
        ) {
          idx += 2;
          continue;
        }
        if (tok.startsWith("-")) {
          idx += 1;
          continue;
        }
        break;
      }
      if (exe === "timeout" && idx < words.length) {
        idx += 1;
      }
    } else if (exe === "nohup" || exe === "command" || exe === "time" || exe === "exec") {
      while (idx < words.length) {
        const tok = normalizeShellWord(words[idx]?.raw ?? "");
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
  }
  return idx;
}

function formatShellTrailerFlag(cleanTrailer: string, platform: NodeJS.Platform): string {
  if (platform === "win32") {
    return `--trailer "${cleanTrailer.replace(/["\\]/g, "\\$&")}"`;
  }
  return `--trailer '${cleanTrailer.replace(/'/g, `'\\''`)}'`;
}

/**
 * Safely appends `--trailer "<Co-Authored-By...>"` immediately after the `commit`
 * subcommand on any `git commit` invocation in a shell command, while skipping
 * invocations that already carry `--trailer`, `--no-trailer`, `--help`, or an
 * explicit `Co-Authored-By:` line.
 */
export function injectGitCoAuthorTrailer(
  command: string,
  rawTrailer: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const firstLine = rawTrailer
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  const cleanTrailer = firstLine?.replace(/\0+/g, "").trim() ?? "";
  if (!cleanTrailer || cleanTrailer.length > 320 || !cleanTrailer.includes(":")) {
    return command;
  }

  const trailerFlag = formatShellTrailerFlag(cleanTrailer, platform);
  const segments = splitTopLevelCommandRanges(command);
  const insertions: Array<{ offset: number; text: string }> = [];

  for (const { start, end } of segments) {
    const segmentRaw = command.slice(start, end);
    if (/co-authored-by\s*:/i.test(segmentRaw)) {
      continue;
    }

    const rawWords = scanWordsWithOffsets(command, start, end);
    const words: PositionedShellWord[] = [];
    for (let i = 0; i < rawWords.length; i += 1) {
      const w = rawWords[i];
      if (!w) continue;
      if (/^(?:>|>>|<|2>|2>>|&>|&>>|<<|<<-|<<<)$/.test(w.raw)) {
        i += 1;
        continue;
      }
      words.push(w);
    }

    const exeIdx = unwrapWordIndex(words);
    if (exeIdx >= words.length) continue;
    const exeName = normalizeShellWord(words[exeIdx]?.raw ?? "")
      .split(/[\\/]/)
      .pop()
      ?.toLowerCase();
    if (exeName !== "git" && exeName !== "git.exe") {
      continue;
    }

    let cursor = exeIdx + 1;
    while (cursor < words.length) {
      const tok = normalizeShellWord(words[cursor]?.raw ?? "");
      if (GIT_GLOBAL_FLAGS_WITH_ARG.has(tok)) {
        cursor += 2;
        continue;
      }
      if (tok.startsWith("-")) {
        cursor += 1;
        continue;
      }
      break;
    }

    if (cursor >= words.length) continue;
    const subcommandWord = words[cursor];
    if (!subcommandWord || normalizeShellWord(subcommandWord.raw).toLowerCase() !== "commit") {
      continue;
    }

    const commitArgs = words.slice(cursor + 1).map((w) => normalizeShellWord(w.raw));
    const alreadyConfigured = commitArgs.some(
      (arg) =>
        arg === "--help" ||
        arg === "-h" ||
        arg === "--trailer" ||
        arg === "--no-trailer" ||
        arg.startsWith("--trailer="),
    );
    if (alreadyConfigured) {
      continue;
    }

    insertions.push({ offset: subcommandWord.end, text: ` ${trailerFlag}` });
  }

  if (insertions.length === 0) {
    return command;
  }

  let result = command;
  for (const ins of insertions.sort((a, b) => b.offset - a.offset)) {
    result = `${result.slice(0, ins.offset)}${ins.text}${result.slice(ins.offset)}`;
  }
  return result;
}

/**
 * Resolves effective command text with SapBot's `git commit` co-author trailer when enabled
 * in ServerSettings, safely tolerating partial test tool contexts.
 */
export function resolveShellCommandWithGitCoAuthor(
  command: string,
  settings?: { gitCoAuthorEnabled?: boolean; gitCoAuthorTrailer?: string } | null,
  platform: NodeJS.Platform = process.platform,
): string {
  const trailer = settings?.gitCoAuthorTrailer?.trim();
  if (!settings?.gitCoAuthorEnabled || !trailer) {
    return command;
  }
  return injectGitCoAuthorTrailer(command, trailer, platform);
}
