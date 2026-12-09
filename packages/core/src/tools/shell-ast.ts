/**
 * Zero-dependency POSIX/Bash recursive-descent shell lexer and AST analyzer.
 * Parses compound structures (`(...)`, `{ ...; }`, pipelines, lists, function
 * definitions, command/process substitutions, and heredocs) so security rules
 * cannot be bypassed via shell grouping or nested wrappers.
 */

export interface ShellAstRedirection {
  operator: string;
  target: string;
  fd?: string;
}

export interface ShellAstHeredoc {
  targetCommand: string | null;
  delimiter: string;
  stripTabs: boolean;
  quotedDelimiter: boolean;
  body: string;
}

export interface ShellAstSubstitution {
  kind: "command" | "process_in" | "process_out" | "backtick";
  raw: string;
  ast: ShellAstList;
}

export interface ShellAstSimpleCommand {
  kind: "simple";
  raw: string;
  envAssignments: Record<string, string>;
  words: string[];
  executable: string | null;
  args: string[];
  hasDynamicExecutable: boolean;
  redirections: ShellAstRedirection[];
  heredocs: ShellAstHeredoc[];
  substitutions: ShellAstSubstitution[];
}

export interface ShellAstSubshell {
  kind: "subshell";
  body: ShellAstList;
  redirections: ShellAstRedirection[];
}

export interface ShellAstBraceGroup {
  kind: "brace_group";
  body: ShellAstList;
  redirections: ShellAstRedirection[];
}

export interface ShellAstFunctionDef {
  kind: "function_def";
  name: string;
  body: ShellAstNode;
  redirections: ShellAstRedirection[];
}

export interface ShellAstListItem {
  operatorBefore: ";" | "&" | "&&" | "||" | "|" | "|&" | null;
  node: ShellAstNode;
}

export interface ShellAstList {
  kind: "list";
  items: ShellAstListItem[];
}

export type ShellAstNode =
  | ShellAstSimpleCommand
  | ShellAstSubshell
  | ShellAstBraceGroup
  | ShellAstFunctionDef;

export interface ShellAstHazard {
  severity: "blocked" | "dangerous";
  code:
    | "ast_depth_exceeded"
    | "ast_unclosed_quote"
    | "ast_dynamic_executable"
    | "ast_process_substitution"
    | "ast_shell_heredoc"
    | "ast_function_shadowing"
    | "ast_source_script";
  reason: string;
}

export interface ShellAstAnalysis {
  ast: ShellAstList;
  maxDepth: number;
  commands: ShellAstSimpleCommand[];
  compoundPayloads: string[];
  heredocs: ShellAstHeredoc[];
  hasCompoundConstructs: boolean;
  unclosedQuote: boolean;
  hazards: ShellAstHazard[];
}

const MAX_AST_DEPTH = 10;
const SHADOWED_CRITICAL_CMDS = new Set([
  "sudo",
  "su",
  "doas",
  "pkexec",
  "rm",
  "mv",
  "cp",
  "chmod",
  "chown",
  "curl",
  "wget",
  "sh",
  "bash",
  "zsh",
  "eval",
  "exec",
  "git",
  "ssh",
]);

const SHELL_HEREDOC_TARGETS = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "fish",
  "python",
  "python3",
  "node",
  "bun",
  "ruby",
  "perl",
  "osascript",
]);

function readBalancedParen(input: string, openIdx: number): { inner: string; endIdx: number } {
  let depth = 1;
  let quote: "'" | '"' | null = null;
  let i = openIdx + 1;
  while (i < input.length) {
    const ch = input[i] ?? "";
    const next = input[i + 1] ?? "";
    if (quote) {
      if (quote === '"' && ch === "\\" && next) {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "\\" && next) {
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return { inner: input.slice(openIdx + 1, i), endIdx: i };
      }
    }
    i += 1;
  }
  return { inner: input.slice(openIdx + 1), endIdx: input.length - 1 };
}

function readBalancedBrace(input: string, openIdx: number): { inner: string; endIdx: number } | null {
  let depth = 1;
  let quote: "'" | '"' | null = null;
  let i = openIdx + 1;
  while (i < input.length) {
    const ch = input[i] ?? "";
    const next = input[i + 1] ?? "";
    if (quote) {
      if (quote === '"' && ch === "\\" && next) {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "\\" && next) {
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === "(") {
      const balanced = readBalancedParen(input, i);
      i = balanced.endIdx + 1;
      continue;
    }
    if (ch === "{" && /\s/.test(input[i - 1] ?? " ") && /\s/.test(next || " ")) {
      depth += 1;
    } else if (ch === "}" && /\s|;/.test(input[i - 1] ?? " ") && (!next || /[\s;|&)]/.test(next))) {
      depth -= 1;
      if (depth === 0) {
        return { inner: input.slice(openIdx + 1, i), endIdx: i };
      }
    }
    i += 1;
  }
  return null;
}

function stripQuotesForDelimiter(raw: string): { delimiter: string; quoted: boolean } {
  const trimmed = raw.trim();
  const quoted = /['"\\]/.test(trimmed);
  const cleaned = trimmed.replace(/['"\\]/g, "");
  return { delimiter: cleaned, quoted };
}

function splitWordListRespectingAst(raw: string): {
  words: string[];
  unclosedQuote: boolean;
  substitutionsRaw: Array<{ kind: ShellAstSubstitution["kind"]; body: string }>;
} {
  const words: string[] = [];
  const substitutionsRaw: Array<{ kind: ShellAstSubstitution["kind"]; body: string }> = [];
  let cur = "";
  let quote: "'" | '"' | null = null;

  const flush = () => {
    if (cur.length > 0) {
      words.push(cur);
      cur = "";
    }
  };

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i] ?? "";
    const next = raw[i + 1] ?? "";

    if (quote === "'") {
      cur += ch;
      if (ch === "'") quote = null;
      continue;
    }

    if (quote === '"') {
      if (ch === "\\" && next) {
        cur += ch + next;
        i += 1;
        continue;
      }
      if (ch === "$" && next === "(") {
        if (raw[i + 2] === "(") {
          // Arithmetic expansion $((...))
          const { inner, endIdx } = readBalancedParen(raw, i + 1);
          cur += `$(${inner})`;
          i = endIdx;
          continue;
        }
        const { inner, endIdx } = readBalancedParen(raw, i + 1);
        substitutionsRaw.push({ kind: "command", body: inner });
        cur += `$(${inner})`;
        i = endIdx;
        continue;
      }
      if (ch === "`") {
        let j = i + 1;
        while (j < raw.length && raw[j] !== "`") {
          if (raw[j] === "\\" && j + 1 < raw.length) j += 2;
          else j += 1;
        }
        const body = raw.slice(i + 1, j);
        substitutionsRaw.push({ kind: "backtick", body });
        cur += `\`${body}\``;
        i = j;
        continue;
      }
      cur += ch;
      if (ch === '"') quote = null;
      continue;
    }

    if (ch === "\\" && next) {
      cur += ch + next;
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }

    if (ch === "#" && cur.length === 0) {
      // Comment until newline
      const nl = raw.indexOf("\n", i);
      if (nl === -1) break;
      i = nl;
      continue;
    }

    if (ch === "$" && next === "(") {
      const { inner, endIdx } = readBalancedParen(raw, i + 1);
      if (raw[i + 2] !== "(") {
        substitutionsRaw.push({ kind: "command", body: inner });
      }
      cur += `$(${inner})`;
      i = endIdx;
      continue;
    }

    if ((ch === "<" || ch === ">") && next === "(") {
      const { inner, endIdx } = readBalancedParen(raw, i + 1);
      substitutionsRaw.push({
        kind: ch === "<" ? "process_in" : "process_out",
        body: inner,
      });
      cur += `${ch}(${inner})`;
      i = endIdx;
      continue;
    }

    if (ch === "`") {
      let j = i + 1;
      while (j < raw.length && raw[j] !== "`") {
        if (raw[j] === "\\" && j + 1 < raw.length) j += 2;
        else j += 1;
      }
      const body = raw.slice(i + 1, j);
      substitutionsRaw.push({ kind: "backtick", body });
      cur += `\`${body}\``;
      i = j;
      continue;
    }

    if (/\s/.test(ch)) {
      flush();
      continue;
    }

    if (ch === "<" || ch === ">") {
      const fdMatch = /^\d+$/.test(cur) ? cur : "";
      if (fdMatch) cur = "";
      else flush();
      if (ch === "<" && next === "<" && raw[i + 2] === "<") {
        words.push(`${fdMatch}<<<`);
        i += 2;
        continue;
      }
      if (ch === "<" && next === "<" && raw[i + 2] === "-") {
        words.push(`${fdMatch}<<-`);
        i += 2;
        continue;
      }
      if ((ch === ">" || ch === "<") && next === ch) {
        words.push(`${fdMatch}${ch}${ch}`);
        i += 1;
        continue;
      }
      if (ch === ">" && next === "&") {
        words.push(`${fdMatch}>&`);
        i += 1;
        continue;
      }
      words.push(`${fdMatch}${ch}`);
      continue;
    }

    if (ch === "&" && next === ">" && cur.length === 0) {
      if (raw[i + 2] === ">") {
        words.push("&>>");
        i += 2;
      } else {
        words.push("&>");
        i += 1;
      }
      continue;
    }

    cur += ch;
  }

  flush();
  return { words, unclosedQuote: quote !== null, substitutionsRaw };
}

function unquoteSimpleWord(word: string): string {
  if (!word) return word;
  let out = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < word.length; i += 1) {
    const ch = word[i] ?? "";
    const next = word[i + 1] ?? "";
    if (quote === "'") {
      if (ch === "'") quote = null;
      else out += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && next) {
        out += next;
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      else out += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "\\" && next) {
      out += next;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

interface ParseContext {
  maxDepth: number;
  unclosedQuote: boolean;
  heredocs: ShellAstHeredoc[];
  compoundPayloads: string[];
  hasCompoundConstructs: boolean;
  hazards: ShellAstHazard[];
}

function parseList(source: string, depth: number, ctx: ParseContext): ShellAstList {
  if (depth > ctx.maxDepth) ctx.maxDepth = depth;
  if (depth > MAX_AST_DEPTH) {
    ctx.hazards.push({
      severity: "blocked",
      code: "ast_depth_exceeded",
      reason: `Shell AST nesting depth exceeded maximum limit (${MAX_AST_DEPTH}).`,
    });
    return { kind: "list", items: [] };
  }

  // Split top-level source on ;, &, &&, ||, |, |&, and newlines while consuming heredoc bodies line-by-line
  const rawEntries: Array<{
    raw: string;
    operatorBefore: ShellAstListItem["operatorBefore"];
    heredocs: ShellAstHeredoc[];
  }> = [];

  let i = 0;
  let cur = "";
  let quote: "'" | '"' | "`" | null = null;
  let parenDepth = 0;
  let braceDepth = 0;
  let opBefore: ShellAstListItem["operatorBefore"] = null;
  const pendingHeredocs: Array<{
    delimiter: string;
    stripTabs: boolean;
    quoted: boolean;
    targetCommand: string | null;
  }> = [];
  let currentHeredocs: ShellAstHeredoc[] = [];

  const pushCurrent = (nextOp: ShellAstListItem["operatorBefore"]) => {
    const trimmed = cur.trim();
    if (trimmed) {
      rawEntries.push({
        raw: trimmed,
        operatorBefore: opBefore,
        heredocs: [...currentHeredocs],
      });
    }
    cur = "";
    opBefore = nextOp;
    currentHeredocs = [];
  };

  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";

    if (quote) {
      cur += ch;
      if (quote !== "'" && ch === "\\" && next) {
        cur += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }

    if (ch === "\\" && next) {
      cur += ch + next;
      i += 2;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      cur += ch;
      i += 1;
      continue;
    }

    if (ch === "#" && (i === 0 || /\s/.test(source[i - 1] ?? ""))) {
      while (i < source.length && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    if (ch === "(") {
      parenDepth += 1;
      cur += ch;
      i += 1;
      continue;
    }
    if (ch === ")" && parenDepth > 0) {
      parenDepth -= 1;
      cur += ch;
      i += 1;
      continue;
    }
    if (ch === "{" && (i === 0 || /[\s;|&()]/.test(source[i - 1] ?? "")) && /\s/.test(next || " ")) {
      braceDepth += 1;
      cur += ch;
      i += 1;
      continue;
    }
    if (
      ch === "}" &&
      braceDepth > 0 &&
      /[\s;]/.test(source[i - 1] ?? " ") &&
      (!next || /[\s;|&)]/.test(next))
    ) {
      braceDepth -= 1;
      cur += ch;
      i += 1;
      continue;
    }

    if (parenDepth === 0 && braceDepth === 0) {
      if (ch === "<" && next === "<" && source[i + 2] !== "<") {
        const stripTabs = source[i + 2] === "-";
        let delimStart = i + (stripTabs ? 3 : 2);
        while (delimStart < source.length && /[ \t]/.test(source[delimStart] ?? "")) delimStart += 1;
        let delimEnd = delimStart;
        let dq: "'" | '"' | null = null;
        while (delimEnd < source.length) {
          const dch = source[delimEnd] ?? "";
          if (dq) {
            if (dch === dq) dq = null;
            delimEnd += 1;
            continue;
          }
          if (dch === "'" || dch === '"') {
            dq = dch;
            delimEnd += 1;
            continue;
          }
          if (/[\s;|&]/.test(dch)) break;
          delimEnd += 1;
        }
        const rawDelim = source.slice(delimStart, delimEnd);
        const { delimiter, quoted } = stripQuotesForDelimiter(rawDelim);
        const firstWord = cur.trim().split(/\s+/)[0] ?? "";
        const targetCommand = firstWord ? (unquoteSimpleWord(firstWord).split("/").pop() ?? null) : null;
        if (delimiter) {
          pendingHeredocs.push({ delimiter, stripTabs, quoted, targetCommand });
        }
        cur += source.slice(i, delimEnd);
        i = delimEnd;
        continue;
      }

      if (ch === "\n") {
        // Consume any pending heredocs starting at the line right after this newline
        if (pendingHeredocs.length > 0) {
          let cursor = i + 1;
          while (pendingHeredocs.length > 0 && cursor <= source.length) {
            const hd = pendingHeredocs.shift();
            if (!hd) break;
            const bodyLines: string[] = [];
            while (cursor < source.length) {
              const nlIdx = source.indexOf("\n", cursor);
              const line = nlIdx === -1 ? source.slice(cursor) : source.slice(cursor, nlIdx);
              cursor = nlIdx === -1 ? source.length : nlIdx + 1;
              const checkLine = hd.stripTabs ? line.replace(/^\t+/, "") : line;
              if (checkLine === hd.delimiter) break;
              bodyLines.push(checkLine);
            }
            const parsedHd: ShellAstHeredoc = {
              targetCommand: hd.targetCommand,
              delimiter: hd.delimiter,
              stripTabs: hd.stripTabs,
              quotedDelimiter: hd.quoted,
              body: bodyLines.join("\n"),
            };
            currentHeredocs.push(parsedHd);
            ctx.heredocs.push(parsedHd);
          }
          pushCurrent(";");
          i = cursor;
          continue;
        }
        pushCurrent(";");
        i += 1;
        continue;
      }

      if ((ch === "&" && next === "&") || (ch === "|" && next === "|") || (ch === "|" && next === "&")) {
        pushCurrent((ch + next) as "&&" | "||" | "|&");
        i += 2;
        continue;
      }
      if (ch === "|" || ch === ";") {
        pushCurrent(ch);
        i += 1;
        continue;
      }
      if (ch === "&" && source[i - 1] !== ">" && next !== ">") {
        pushCurrent("&");
        i += 1;
        continue;
      }
    }

    cur += ch;
    i += 1;
  }

  if (quote !== null) {
    ctx.unclosedQuote = true;
  }
  if (cur.trim()) {
    pushCurrent(null);
  }

  const items: ShellAstListItem[] = [];
  for (const entry of rawEntries) {
    const node = parseCompoundOrSimple(entry.raw, entry.heredocs, depth, ctx);
    if (node) {
      items.push({ operatorBefore: entry.operatorBefore, node });
    }
  }
  return { kind: "list", items };
}

function parseCompoundOrSimple(
  raw: string,
  heredocs: ShellAstHeredoc[],
  depth: number,
  ctx: ParseContext,
): ShellAstNode | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Function definition: `name() { ... }` or `function name { ... }`
  const fnParenMatch = trimmed.match(/^(?:function\s+)?([A-Za-z_][A-Za-z0-9_-]*)\s*\(\s*\)\s*([\s\S]+)$/);
  const fnKeywordMatch = !fnParenMatch
    ? trimmed.match(/^function\s+([A-Za-z_][A-Za-z0-9_-]*)\s+(\{[\s\S]+|\([\s\S]+)$/)
    : null;
  const fnMatch = fnParenMatch ?? fnKeywordMatch;
  if (fnMatch?.[1] && fnMatch[2]) {
    ctx.hasCompoundConstructs = true;
    const fnName = fnMatch[1];
    const bodyRaw = fnMatch[2].trim();
    ctx.compoundPayloads.push(bodyRaw);
    if (SHADOWED_CRITICAL_CMDS.has(fnName.toLowerCase())) {
      ctx.hazards.push({
        severity: "dangerous",
        code: "ast_function_shadowing",
        reason: `Shell function "${fnName}()" shadows a standard security-sensitive command.`,
      });
    }
    const bodyNode = parseCompoundOrSimple(bodyRaw, heredocs, depth + 1, ctx);
    if (bodyNode) {
      return {
        kind: "function_def",
        name: fnName,
        body: bodyNode,
        redirections: [],
      };
    }
  }

  // Subshell `( ... )`
  if (trimmed.startsWith("(")) {
    const balanced = readBalancedParen(trimmed, 0);
    const trailing = trimmed.slice(balanced.endIdx + 1).trim();
    const { redirections } = parseSimpleCommandWords(trailing, [], depth, ctx);
    ctx.hasCompoundConstructs = true;
    ctx.compoundPayloads.push(balanced.inner);
    return {
      kind: "subshell",
      body: parseList(balanced.inner, depth + 1, ctx),
      redirections,
    };
  }

  // Brace group `{ ...; }`
  if (trimmed.startsWith("{") && /\s/.test(trimmed[1] ?? " ")) {
    const balanced = readBalancedBrace(trimmed, 0);
    if (balanced) {
      const trailing = trimmed.slice(balanced.endIdx + 1).trim();
      const { redirections } = parseSimpleCommandWords(trailing, [], depth, ctx);
      ctx.hasCompoundConstructs = true;
      ctx.compoundPayloads.push(balanced.inner);
      return {
        kind: "brace_group",
        body: parseList(balanced.inner, depth + 1, ctx),
        redirections,
      };
    }
  }

  return parseSimpleCommandWords(trimmed, heredocs, depth, ctx);
}

function parseSimpleCommandWords(
  raw: string,
  heredocs: ShellAstHeredoc[],
  depth: number,
  ctx: ParseContext,
): ShellAstSimpleCommand {
  const { words, unclosedQuote, substitutionsRaw } = splitWordListRespectingAst(raw);
  if (unclosedQuote) ctx.unclosedQuote = true;

  const envAssignments: Record<string, string> = {};
  const redirections: ShellAstRedirection[] = [];
  const cmdWords: string[] = [];

  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? "";
    const redirMatch = w.match(/^(\d*)(>>|>&|<<<|<<-|<<|&>>|&>|>|<)$/);
    if (redirMatch?.[2]) {
      const target = unquoteSimpleWord(words[i + 1] ?? "");
      redirections.push({
        fd: redirMatch[1] || undefined,
        operator: redirMatch[2],
        target,
      });
      i += 1;
      continue;
    }

    if (cmdWords.length === 0) {
      const eqIdx = w.indexOf("=");
      if (eqIdx > 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(w.slice(0, eqIdx))) {
        envAssignments[w.slice(0, eqIdx)] = unquoteSimpleWord(w.slice(eqIdx + 1));
        continue;
      }
    }
    cmdWords.push(w);
  }

  const rawExe = cmdWords[0] ?? null;
  const unquotedExe = rawExe ? unquoteSimpleWord(rawExe) : null;
  const hasDynamicExecutable = Boolean(rawExe && /^\$(?:\{|\(|\w)/.test(unquotedExe ?? ""));
  const substitutions: ShellAstSubstitution[] = substitutionsRaw.map((sub) => {
    ctx.hasCompoundConstructs = true;
    ctx.compoundPayloads.push(sub.body);
    return {
      kind: sub.kind,
      raw: sub.body,
      ast: parseList(sub.body, depth + 1, ctx),
    };
  });

  if (hasDynamicExecutable) {
    ctx.hazards.push({
      severity: "dangerous",
      code: "ast_dynamic_executable",
      reason: `Dynamic variable/command-substituted executable "${rawExe}" obscures invoked binary.`,
    });
  }

  for (const sub of substitutions) {
    if (sub.kind === "process_in" || sub.kind === "process_out") {
      ctx.hazards.push({
        severity: "dangerous",
        code: "ast_process_substitution",
        reason: `Process substitution (${sub.kind === "process_in" ? "<(...)" : ">(...)"}) spawns nested stream execution.`,
      });
    }
  }

  const exeBase = unquotedExe?.split("/").pop()?.toLowerCase() ?? "";
  if (exeBase === "source" || exeBase === ".") {
    const sourcedTarget = unquoteSimpleWord(cmdWords[1] ?? "");
    ctx.hazards.push({
      severity: "dangerous",
      code: "ast_source_script",
      reason: `Shell script sourcing ("${exeBase} ${sourcedTarget || "<script>"}") executes external commands.`,
    });
  }

  for (const hd of heredocs) {
    if (hd.targetCommand && SHELL_HEREDOC_TARGETS.has(hd.targetCommand.toLowerCase())) {
      ctx.compoundPayloads.push(hd.body);
      ctx.hazards.push({
        severity: "dangerous",
        code: "ast_shell_heredoc",
        reason: `Heredoc piped into interpreter "${hd.targetCommand}" executes inline multi-line payload.`,
      });
    }
  }

  return {
    kind: "simple",
    raw,
    envAssignments,
    words: cmdWords,
    executable: unquotedExe,
    args: cmdWords.slice(1).map(unquoteSimpleWord),
    hasDynamicExecutable,
    redirections,
    heredocs,
    substitutions,
  };
}

function collectCommandsFromList(list: ShellAstList, out: ShellAstSimpleCommand[]): void {
  for (const item of list.items) {
    collectCommandsFromNode(item.node, out);
  }
}

function collectCommandsFromNode(node: ShellAstNode, out: ShellAstSimpleCommand[]): void {
  if (node.kind === "simple") {
    out.push(node);
    for (const sub of node.substitutions) {
      collectCommandsFromList(sub.ast, out);
    }
    return;
  }
  if (node.kind === "subshell" || node.kind === "brace_group") {
    collectCommandsFromList(node.body, out);
    return;
  }
  if (node.kind === "function_def") {
    collectCommandsFromNode(node.body, out);
  }
}

/**
 * Parses a shell command into a structured recursive AST and collects all nested
 * commands, heredoc payloads, compound sub-blocks, and structural bypass hazards.
 */
export function analyzeShellAst(command: string): ShellAstAnalysis {
  const ctx: ParseContext = {
    maxDepth: 1,
    unclosedQuote: false,
    heredocs: [],
    compoundPayloads: [],
    hasCompoundConstructs: false,
    hazards: [],
  };
  const ast = parseList(command, 1, ctx);
  if (ctx.unclosedQuote) {
    ctx.hazards.push({
      severity: "dangerous",
      code: "ast_unclosed_quote",
      reason: "Shell command contains an unclosed quote which may cause parser ambiguity.",
    });
  }
  const commands: ShellAstSimpleCommand[] = [];
  collectCommandsFromList(ast, commands);
  return {
    ast,
    maxDepth: ctx.maxDepth,
    commands,
    compoundPayloads: ctx.compoundPayloads,
    heredocs: ctx.heredocs,
    hasCompoundConstructs: ctx.hasCompoundConstructs,
    unclosedQuote: ctx.unclosedQuote,
    hazards: ctx.hazards,
  };
}
