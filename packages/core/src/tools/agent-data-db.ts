import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { AgentDataQueryResult, AgentDataTableSummary } from "@sapbot/contracts";

const READONLY_PRAGMA_RE =
  /^PRAGMA\s+(table_info|table_xinfo|table_list|index_list|index_info|foreign_key_list)\s*\(/i;
const QUERY_MUTATION_KEYWORD_RE =
  /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE|ATTACH|DETACH|VACUUM|REINDEX|ANALYZE|PRAGMA)\b/i;
const EXECUTE_DISALLOWED_KEYWORD_RE =
  /\b(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE|ATTACH|DETACH|VACUUM|REINDEX|PRAGMA)\b/i;

function normalizeSql(sql: string): string {
  let cur = sql.trimStart();
  while (cur.length > 0) {
    if (cur.startsWith("--")) {
      const nl = cur.search(/\r?\n/);
      if (nl === -1) {
        cur = "";
        break;
      }
      cur = cur.slice(nl).trimStart();
      continue;
    }
    if (cur.startsWith("/*")) {
      const close = cur.indexOf("*/", 2);
      if (close === -1) break;
      cur = cur.slice(close + 2).trimStart();
      continue;
    }
    break;
  }
  return cur.trim();
}

function unquoteIdent(part: string): string {
  const trimmed = part.trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed.slice(1, -1).replace(/""/g, '"');
    }
    if (trimmed.startsWith("`") && trimmed.endsWith("`")) {
      return trimmed.slice(1, -1).replace(/``/g, "`");
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1).replace(/''/g, "'");
    }
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function validateSimpleIdentifier(rawName: string): string {
  const clean = unquoteIdent(rawName);
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(clean)) {
    throw new Error(`Invalid SQLite table name: ${rawName}`);
  }
  const lower = clean.toLowerCase();
  if (lower === "_sapbot_table_meta" || lower.startsWith("sqlite_")) {
    throw new Error(`Statement references protected internal SQLite table: ${clean}`);
  }
  return clean;
}

function validateIdentifier(name: string): string {
  const raw = name.trim();
  const dotIdx = raw.indexOf(".");
  let tablePart = raw;
  if (dotIdx !== -1) {
    const schemaPart = unquoteIdent(raw.slice(0, dotIdx)).toLowerCase();
    tablePart = raw.slice(dotIdx + 1);
    if (schemaPart !== "main") {
      throw new Error(`Disallowed SQLite schema qualifier: ${schemaPart}`);
    }
  }
  return validateSimpleIdentifier(tablePart);
}

interface SqlToken {
  type: "word" | "quoted" | "string" | "punct" | "other";
  value: string;
  upper: string;
}

function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i] ?? "";
    const next = sql[i + 1] ?? "";

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "-" && next === "-") {
      i += 2;
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }

    if (ch === "'") {
      let val = "";
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            val += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        val += sql[i];
        i += 1;
      }
      tokens.push({ type: "string", value: val, upper: val.toUpperCase() });
      continue;
    }

    if (ch === '"' || ch === "`") {
      const quote = ch;
      let val = "";
      i += 1;
      while (i < sql.length) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            val += quote;
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        val += sql[i];
        i += 1;
      }
      tokens.push({ type: "quoted", value: val, upper: val.toUpperCase() });
      continue;
    }

    if (ch === "[") {
      let val = "";
      i += 1;
      while (i < sql.length && sql[i] !== "]") {
        val += sql[i];
        i += 1;
      }
      if (sql[i] === "]") i += 1;
      tokens.push({ type: "quoted", value: val, upper: val.toUpperCase() });
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      let val = ch;
      i += 1;
      while (i < sql.length && /[A-Za-z0-9_$]/.test(sql[i] ?? "")) {
        val += sql[i];
        i += 1;
      }
      tokens.push({ type: "word", value: val, upper: val.toUpperCase() });
      continue;
    }

    if ("().,;".includes(ch)) {
      tokens.push({ type: "punct", value: ch, upper: ch });
      i += 1;
      continue;
    }

    tokens.push({ type: "other", value: ch, upper: ch.toUpperCase() });
    i += 1;
  }

  return tokens;
}

function skipBalancedParens(tokens: SqlToken[], openIdx: number): number {
  if (tokens[openIdx]?.type !== "punct" || tokens[openIdx]?.value !== "(") {
    throw new Error("Expected '(' in SQL CTE clause.");
  }
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i += 1) {
    if (tokens[i]?.type === "punct" && tokens[i]?.value === "(") depth += 1;
    else if (tokens[i]?.type === "punct" && tokens[i]?.value === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  throw new Error("Unclosed '(' in SQL statement.");
}

function skipLeadingWithClause(tokens: SqlToken[], startIdx: number): number {
  let idx = startIdx;
  if (tokens[idx]?.type !== "word" || tokens[idx]?.upper !== "WITH") {
    return idx;
  }
  idx += 1;
  if (tokens[idx]?.type === "word" && tokens[idx]?.upper === "RECURSIVE") {
    idx += 1;
  }
  while (idx < tokens.length) {
    // CTE name
    idx += 1;
    // Optional column list (...)
    if (tokens[idx]?.type === "punct" && tokens[idx]?.value === "(") {
      idx = skipBalancedParens(tokens, idx);
    }
    if (tokens[idx]?.type === "word" && tokens[idx]?.upper === "AS") {
      idx += 1;
    } else {
      throw new Error("Malformed WITH CTE clause.");
    }
    if (tokens[idx]?.type === "word" && tokens[idx]?.upper === "NOT") {
      idx += 1;
    }
    if (tokens[idx]?.type === "word" && tokens[idx]?.upper === "MATERIALIZED") {
      idx += 1;
    }
    idx = skipBalancedParens(tokens, idx);
    if (tokens[idx]?.type === "punct" && tokens[idx]?.value === ",") {
      idx += 1;
      continue;
    }
    break;
  }
  return idx;
}

function isIdentifierToken(token: SqlToken | undefined): token is SqlToken {
  return Boolean(token && (token.type === "word" || token.type === "quoted" || token.type === "string"));
}

function readQualifiedIdentifier(
  tokens: SqlToken[],
  idx: number,
): { name: string; nextIdx: number; qualified: boolean } {
  const first = tokens[idx];
  if (!isIdentifierToken(first)) {
    throw new Error("Expected SQLite identifier.");
  }
  const maybeDot = tokens[idx + 1];
  if (maybeDot?.type === "punct" && maybeDot.value === ".") {
    const second = tokens[idx + 2];
    if (!isIdentifierToken(second)) {
      throw new Error("Expected SQLite identifier after schema qualifier.");
    }
    const schemaPart = first.value.toLowerCase();
    if (schemaPart !== "main") {
      throw new Error(`Disallowed SQLite schema qualifier: ${schemaPart}`);
    }
    return { name: validateSimpleIdentifier(second.value), nextIdx: idx + 3, qualified: true };
  }
  return { name: validateSimpleIdentifier(first.value), nextIdx: idx + 1, qualified: false };
}

type ParsedExecuteTarget = (
  | { kind: "create_table"; tableName: string }
  | { kind: "create_index"; tableName: string }
  | { kind: "drop_table"; tableName: string }
  | { kind: "drop_index"; indexName: string }
  | { kind: "alter_table"; tableName: string; renamedTo: string | null }
  | { kind: "mutate_table"; tableName: string }
) & { referencedTables: string[] };

const CONFLICT_ACTIONS = new Set(["ABORT", "FAIL", "IGNORE", "REPLACE", "ROLLBACK"]);
const FROM_CLAUSE_TERMINATORS = new Set([
  "WHERE",
  "GROUP",
  "HAVING",
  "ORDER",
  "LIMIT",
  "UNION",
  "INTERSECT",
  "EXCEPT",
  "SET",
  "VALUES",
  "RETURNING",
  "WINDOW",
  "ON",
  "USING",
]);

interface CteSpan {
  nameLower: string;
  bodyStart: number;
  bodyEnd: number;
  withEnd: number;
  recursive: boolean;
}

function collectDeclaredCtes(tokens: SqlToken[]): CteSpan[] {
  const spans: CteSpan[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]?.type !== "word" || tokens[i]?.upper !== "WITH") continue;
    let cursor = i + 1;
    let recursive = false;
    if (tokens[cursor]?.type === "word" && tokens[cursor]?.upper === "RECURSIVE") {
      recursive = true;
      cursor += 1;
    }
    const localSpans: CteSpan[] = [];
    while (cursor < tokens.length) {
      const cteTok = tokens[cursor];
      if (!isIdentifierToken(cteTok)) break;
      const nameLower = unquoteIdent(cteTok.value).toLowerCase();
      cursor += 1;
      if (tokens[cursor]?.type === "punct" && tokens[cursor]?.value === "(") {
        cursor = skipBalancedParens(tokens, cursor);
      }
      if (tokens[cursor]?.type === "word" && tokens[cursor]?.upper === "AS") {
        cursor += 1;
      } else {
        break;
      }
      if (tokens[cursor]?.type === "word" && tokens[cursor]?.upper === "NOT") cursor += 1;
      if (tokens[cursor]?.type === "word" && tokens[cursor]?.upper === "MATERIALIZED") cursor += 1;
      if (tokens[cursor]?.type === "punct" && tokens[cursor]?.value === "(") {
        const bodyStart = cursor;
        const bodyEnd = skipBalancedParens(tokens, cursor);
        localSpans.push({ nameLower, bodyStart, bodyEnd, withEnd: tokens.length, recursive });
        cursor = bodyEnd;
      } else {
        break;
      }
      if (tokens[cursor]?.type === "punct" && tokens[cursor]?.value === ",") {
        cursor += 1;
        continue;
      }
      break;
    }
    for (const s of localSpans) {
      spans.push(s);
    }
  }
  return spans;
}

function isActiveCteAtIndex(cteSpans: readonly CteSpan[], nameLower: string, tokIdx: number): boolean {
  for (const span of cteSpans) {
    if (span.nameLower !== nameLower) continue;
    if (tokIdx >= span.bodyEnd) {
      return true;
    }
    if (span.recursive && tokIdx >= span.bodyStart && tokIdx < span.bodyEnd) {
      return true;
    }
  }
  return false;
}

function extractReferencedTables(tokens: SqlToken[]): string[] {
  const cteSpans = collectDeclaredCtes(tokens);
  const refs = new Set<string>();

  const tryReadTableAt = (startIdx: number): number => {
    const tok = tokens[startIdx];
    if (!isIdentifierToken(tok)) return startIdx;
    // Skip table-valued functions e.g. json_each(col) when unquoted word is followed by '('
    if (
      tok.type === "word" &&
      tokens[startIdx + 1]?.type === "punct" &&
      tokens[startIdx + 1]?.value === "("
    ) {
      return startIdx + 1;
    }
    const { name, nextIdx, qualified } = readQualifiedIdentifier(tokens, startIdx);
    if (qualified || !isActiveCteAtIndex(cteSpans, name.toLowerCase(), startIdx)) {
      refs.add(name);
    }
    return nextIdx;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok?.type !== "word") continue;
    if (tok.upper === "JOIN" || tok.upper === "REFERENCES") {
      if (isIdentifierToken(tokens[i + 1])) {
        tryReadTableAt(i + 1);
      }
      continue;
    }
    if (tok.upper === "FROM") {
      let cursor = i + 1;
      while (cursor < tokens.length) {
        const curTok = tokens[cursor];
        if (!curTok) break;
        if (curTok.type === "punct" && curTok.value === "(") {
          cursor = skipBalancedParens(tokens, cursor);
        } else if (isIdentifierToken(curTok)) {
          cursor = tryReadTableAt(cursor);
        } else {
          break;
        }
        // Skip optional alias ("AS alias" or bare "alias") before checking for comma join
        if (tokens[cursor]?.type === "word" && tokens[cursor]?.upper === "AS") {
          cursor += isIdentifierToken(tokens[cursor + 1]) ? 2 : 1;
        } else if (
          isIdentifierToken(tokens[cursor]) &&
          tokens[cursor]?.upper !== "JOIN" &&
          !FROM_CLAUSE_TERMINATORS.has(tokens[cursor]?.upper ?? "")
        ) {
          cursor += 1;
        }
        if (tokens[cursor]?.type === "punct" && tokens[cursor]?.value === ",") {
          cursor += 1;
          continue;
        }
        break;
      }
    }
  }

  return [...refs];
}

function parseExecuteStatement(sql: string): ParsedExecuteTarget {
  const tokens = tokenizeSql(sql);
  if (tokens.length === 0) {
    throw new Error("SQL statement cannot be empty.");
  }
  const referencedTables = extractReferencedTables(tokens);

  let idx = skipLeadingWithClause(tokens, 0);
  const verb = tokens[idx];
  if (verb?.type !== "word") {
    throw new Error("Unsupported SQL statement in execute_data.");
  }

  if (verb.upper === "CREATE") {
    idx += 1;
    if (tokens[idx]?.type === "word" && tokens[idx]?.upper === "UNIQUE") {
      idx += 1;
    }
    const kindTok = tokens[idx];
    if (kindTok?.type === "word" && kindTok.upper === "TABLE") {
      idx += 1;
      if (
        tokens[idx]?.upper === "IF" &&
        tokens[idx + 1]?.upper === "NOT" &&
        tokens[idx + 2]?.upper === "EXISTS"
      ) {
        idx += 3;
      }
      const { name } = readQualifiedIdentifier(tokens, idx);
      return { kind: "create_table", tableName: name, referencedTables };
    }
    if (kindTok?.type === "word" && kindTok.upper === "INDEX") {
      idx += 1;
      if (
        tokens[idx]?.upper === "IF" &&
        tokens[idx + 1]?.upper === "NOT" &&
        tokens[idx + 2]?.upper === "EXISTS"
      ) {
        idx += 3;
      }
      const { nextIdx: afterIdxName } = readQualifiedIdentifier(tokens, idx);
      if (tokens[afterIdxName]?.type !== "word" || tokens[afterIdxName]?.upper !== "ON") {
        throw new Error("Malformed CREATE INDEX statement.");
      }
      const { name: tableName } = readQualifiedIdentifier(tokens, afterIdxName + 1);
      return { kind: "create_index", tableName, referencedTables };
    }
    throw new Error("Unsupported CREATE statement in execute_data.");
  }

  if (verb.upper === "DROP") {
    idx += 1;
    const kindTok = tokens[idx];
    if (kindTok?.type === "word" && kindTok.upper === "TABLE") {
      idx += 1;
      if (tokens[idx]?.upper === "IF" && tokens[idx + 1]?.upper === "EXISTS") {
        idx += 2;
      }
      const { name } = readQualifiedIdentifier(tokens, idx);
      return { kind: "drop_table", tableName: name, referencedTables };
    }
    if (kindTok?.type === "word" && kindTok.upper === "INDEX") {
      idx += 1;
      if (tokens[idx]?.upper === "IF" && tokens[idx + 1]?.upper === "EXISTS") {
        idx += 2;
      }
      const { name } = readQualifiedIdentifier(tokens, idx);
      return { kind: "drop_index", indexName: name, referencedTables };
    }
    throw new Error("Unsupported DROP statement in execute_data.");
  }

  if (verb.upper === "ALTER") {
    idx += 1;
    if (tokens[idx]?.type !== "word" || tokens[idx]?.upper !== "TABLE") {
      throw new Error("Unsupported ALTER statement in execute_data.");
    }
    idx += 1;
    const { name: tableName, nextIdx } = readQualifiedIdentifier(tokens, idx);
    let renamedTo: string | null = null;
    for (let k = nextIdx; k < tokens.length - 2; k += 1) {
      if (
        tokens[k]?.type === "word" &&
        tokens[k]?.upper === "RENAME" &&
        tokens[k + 1]?.type === "word" &&
        tokens[k + 1]?.upper === "TO"
      ) {
        renamedTo = readQualifiedIdentifier(tokens, k + 2).name;
        break;
      }
    }
    return { kind: "alter_table", tableName, renamedTo, referencedTables };
  }

  if (verb.upper === "INSERT" || verb.upper === "REPLACE") {
    idx += 1;
    if (
      tokens[idx]?.type === "word" &&
      tokens[idx]?.upper === "OR" &&
      tokens[idx + 1]?.type === "word" &&
      CONFLICT_ACTIONS.has(tokens[idx + 1]?.upper ?? "")
    ) {
      idx += 2;
    }
    if (tokens[idx]?.type !== "word" || tokens[idx]?.upper !== "INTO") {
      throw new Error(`Malformed ${verb.upper} statement in execute_data.`);
    }
    idx += 1;
    const { name } = readQualifiedIdentifier(tokens, idx);
    return { kind: "mutate_table", tableName: name, referencedTables };
  }

  if (verb.upper === "UPDATE") {
    idx += 1;
    if (
      tokens[idx]?.type === "word" &&
      tokens[idx]?.upper === "OR" &&
      tokens[idx + 1]?.type === "word" &&
      CONFLICT_ACTIONS.has(tokens[idx + 1]?.upper ?? "")
    ) {
      idx += 2;
    }
    const { name } = readQualifiedIdentifier(tokens, idx);
    return { kind: "mutate_table", tableName: name, referencedTables };
  }

  if (verb.upper === "DELETE") {
    idx += 1;
    if (tokens[idx]?.type !== "word" || tokens[idx]?.upper !== "FROM") {
      throw new Error("Malformed DELETE statement in execute_data.");
    }
    idx += 1;
    const { name } = readQualifiedIdentifier(tokens, idx);
    return { kind: "mutate_table", tableName: name, referencedTables };
  }

  throw new Error(`Unsupported SQL statement "${verb.upper}" in execute_data.`);
}

function splitTopLevelStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let mode: "normal" | "single" | "double" | "backtick" | "bracket" | "lineComment" | "blockComment" =
    "normal";

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i] ?? "";
    const next = sql[i + 1] ?? "";

    if (mode === "lineComment") {
      current += ch;
      if (ch === "\n") mode = "normal";
      continue;
    }
    if (mode === "blockComment") {
      current += ch;
      if (ch === "*" && next === "/") {
        current += next;
        i += 1;
        mode = "normal";
      }
      continue;
    }
    if (mode === "single") {
      current += ch;
      if (ch === "'") {
        if (next === "'") {
          current += next;
          i += 1;
        } else {
          mode = "normal";
        }
      }
      continue;
    }
    if (mode === "double") {
      current += ch;
      if (ch === '"') {
        if (next === '"') {
          current += next;
          i += 1;
        } else {
          mode = "normal";
        }
      }
      continue;
    }
    if (mode === "backtick") {
      current += ch;
      if (ch === "`") {
        if (next === "`") {
          current += next;
          i += 1;
        } else {
          mode = "normal";
        }
      }
      continue;
    }
    if (mode === "bracket") {
      current += ch;
      if (ch === "]") mode = "normal";
      continue;
    }

    if (ch === "-" && next === "-") {
      current += "--";
      i += 1;
      mode = "lineComment";
      continue;
    }
    if (ch === "/" && next === "*") {
      current += "/*";
      i += 1;
      mode = "blockComment";
      continue;
    }
    if (ch === "'") {
      current += ch;
      mode = "single";
      continue;
    }
    if (ch === '"') {
      current += ch;
      mode = "double";
      continue;
    }
    if (ch === "`") {
      current += ch;
      mode = "backtick";
      continue;
    }
    if (ch === "[") {
      current += ch;
      mode = "bracket";
      continue;
    }
    if (ch === ";") {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = "";
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

function stripSqlStringsAndComments(sql: string): string {
  let out = "";
  let mode: "normal" | "single" | "lineComment" | "blockComment" = "normal";

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i] ?? "";
    const next = sql[i + 1] ?? "";

    if (mode === "lineComment") {
      if (ch === "\n") {
        out += "\n";
        mode = "normal";
      }
      continue;
    }
    if (mode === "blockComment") {
      if (ch === "*" && next === "/") {
        out += " ";
        i += 1;
        mode = "normal";
      }
      continue;
    }
    if (mode === "single") {
      if (ch === "'") {
        if (next === "'") {
          i += 1;
        } else {
          out += " ";
          mode = "normal";
        }
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      out += " ";
      i += 1;
      mode = "lineComment";
      continue;
    }
    if (ch === "/" && next === "*") {
      out += " ";
      i += 1;
      mode = "blockComment";
      continue;
    }
    if (ch === "'") {
      out += " ";
      mode = "single";
      continue;
    }
    out += ch;
  }

  return out;
}

export class AgentDataDatabase {
  #db: DatabaseSync;
  readonly path: string;

  constructor(dbPath: string) {
    this.path = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.#db = new DatabaseSync(dbPath);
    this.#initDatabase();
  }

  #initDatabase(): void {
    this.#db.exec("PRAGMA journal_mode = WAL;");
    this.#db.exec("PRAGMA busy_timeout = 5000;");
    this.#db.exec("PRAGMA trusted_schema = OFF;");
    this.#db.exec("PRAGMA cell_size_check = ON;");
    this.#db.exec("PRAGMA max_page_count = 65536;");
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS _sapbot_table_meta (
        table_name TEXT PRIMARY KEY,
        owner_agent_id TEXT,
        created_at TEXT NOT NULL
      );
    `);
  }

  checkpoint(): void {
    try {
      this.#db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Ignore if DB is read-only or closed
    }
  }

  close(): void {
    this.#db.close();
  }

  reload(): void {
    try {
      this.#db.close();
    } catch {
      // Ignore if already closed
    }
    if (this.path !== ":memory:") {
      mkdirSync(dirname(this.path), { recursive: true });
    }
    this.#db = new DatabaseSync(this.path);
    this.#initDatabase();
  }

  listTables(): AgentDataTableSummary[] {
    const rows = this.#db
      .prepare(
        `SELECT name, sql FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_sapbot_table_meta'
         ORDER BY name ASC`,
      )
      .all() as Array<{ name: string; sql: string | null }>;

    const metaRows = this.#db
      .prepare("SELECT table_name, owner_agent_id FROM _sapbot_table_meta")
      .all() as Array<{ table_name: string; owner_agent_id: string | null }>;
    const owners = new Map(metaRows.map((m) => [m.table_name, m.owner_agent_id]));

    return rows.map((row) => {
      const safeName = validateIdentifier(row.name);
      const countRow = this.#db.prepare(`SELECT COUNT(*) AS count FROM "${safeName}"`).get() as {
        count: number;
      };
      const colRows = this.#db.prepare(`PRAGMA table_info("${safeName}")`).all() as Array<{ name: string }>;
      return {
        name: safeName,
        ownerAgentId: owners.get(safeName) ?? null,
        rowCount: countRow?.count ?? 0,
        columns: colRows.map((c) => c.name),
        sql: row.sql ?? "",
      };
    });
  }

  queryData(sql: string, params: unknown[] = []): AgentDataQueryResult {
    const statements = splitTopLevelStatements(sql);
    if (statements.length !== 1) {
      throw new Error("query_data accepts a single read-only SQL statement.");
    }
    const clean = normalizeSql(statements[0] ?? "");
    const upper = clean.toUpperCase();
    if (!/^(SELECT|WITH|PRAGMA)\b/.test(upper)) {
      throw new Error("query_data only permits SELECT, WITH, or read-only PRAGMA statements.");
    }

    const inspectable = stripSqlStringsAndComments(clean).trim();
    const inspectableUpper = inspectable.toUpperCase();
    if (inspectableUpper.includes("_SAPBOT_TABLE_META") || /\bLOAD_EXTENSION\s*\(/i.test(inspectable)) {
      throw new Error("Direct queries on internal metadata or extension loading are not permitted.");
    }
    if (/^PRAGMA\b/i.test(inspectable)) {
      if (inspectable.includes("=") || !READONLY_PRAGMA_RE.test(inspectable)) {
        throw new Error("Disallowed SQLite pragma or database command.");
      }
    } else if (QUERY_MUTATION_KEYWORD_RE.test(inspectable)) {
      throw new Error("query_data only permits read-only SELECT, WITH, or metadata PRAGMA statements.");
    }

    this.#db.exec("PRAGMA query_only = ON;");
    try {
      const stmt = this.#db.prepare(clean);
      const rows: Array<Record<string, unknown>> = [];
      for (const row of stmt.iterate(...(params as SQLInputValue[]))) {
        rows.push({ ...(row as Record<string, unknown>) });
        if (rows.length >= 500) break;
      }
      const columns = rows.length > 0 ? Object.keys(rows[0] ?? {}) : [];
      return {
        columns,
        rows,
        rowCount: rows.length,
      };
    } finally {
      try {
        this.#db.exec("PRAGMA query_only = OFF;");
      } catch {
        // Ignore if connection is already closed
      }
    }
  }

  executeData(
    agentId: string | null,
    sql: string,
    params: unknown[] = [],
  ): { changes: number; lastInsertRowid: number | bigint; createdTables: string[] } {
    const statements = splitTopLevelStatements(sql);
    if (statements.length === 0) {
      throw new Error("SQL statement cannot be empty.");
    }
    if (statements.length > 1 && params.length > 0) {
      throw new Error("Parameterized execute_data only supports a single SQL statement.");
    }

    let totalChanges = 0;
    let lastInsertRowid: number | bigint = 0;
    const createdTables: string[] = [];

    this.#db.exec("BEGIN IMMEDIATE;");
    try {
      for (const rawStmt of statements) {
        const clean = normalizeSql(rawStmt);
        if (!clean) continue;
        const inspectable = stripSqlStringsAndComments(clean);
        const inspectableUpper = inspectable.toUpperCase();
        if (
          inspectableUpper.includes("_SAPBOT_TABLE_META") ||
          /\bSQLITE_(?:TEMP_)?(?:MASTER|SCHEMA)\b/i.test(inspectable) ||
          /\bLOAD_EXTENSION\s*\(/i.test(inspectable) ||
          EXECUTE_DISALLOWED_KEYWORD_RE.test(inspectable) ||
          /\bCREATE\s+(?:TEMP|TEMPORARY)\b/i.test(inspectable) ||
          /\b(?:CREATE|DROP)\s+TRIGGER\b/i.test(inspectable)
        ) {
          throw new Error("Statement references protected table or disallowed database operation.");
        }

        const parsed = parseExecuteStatement(clean);
        for (const refTable of parsed.referencedTables) {
          this.#assertOwnerIfAgent(refTable, agentId);
        }
        if (parsed.kind === "create_table") {
          this.#assertOwnerIfAgent(parsed.tableName, agentId);
        } else if (parsed.kind === "drop_index") {
          const idxRow = this.#db
            .prepare("SELECT tbl_name FROM sqlite_master WHERE type = 'index' AND name = ?")
            .get(parsed.indexName) as { tbl_name?: string } | undefined;
          if (idxRow?.tbl_name) {
            this.#assertOwnerIfAgent(validateSimpleIdentifier(idxRow.tbl_name), agentId);
          }
        } else if (parsed.kind === "alter_table") {
          this.#assertOwnerIfAgent(parsed.tableName, agentId);
          if (parsed.renamedTo) {
            this.#assertOwnerIfAgent(parsed.renamedTo, agentId);
          }
        } else {
          this.#assertOwnerIfAgent(parsed.tableName, agentId);
        }

        const stmt = this.#db.prepare(clean);
        const res = stmt.run(...(params as SQLInputValue[]));
        totalChanges += Number(res.changes);
        lastInsertRowid = res.lastInsertRowid;

        if (parsed.kind === "create_table") {
          createdTables.push(parsed.tableName);
          this.#db
            .prepare(
              `INSERT OR IGNORE INTO _sapbot_table_meta (table_name, owner_agent_id, created_at)
               VALUES (?, ?, ?)`,
            )
            .run(parsed.tableName, agentId, new Date().toISOString());
        } else if (parsed.kind === "alter_table" && parsed.renamedTo) {
          this.#db
            .prepare("UPDATE _sapbot_table_meta SET table_name = ? WHERE table_name = ?")
            .run(parsed.renamedTo, parsed.tableName);
        } else if (parsed.kind === "drop_table") {
          this.#db.prepare("DELETE FROM _sapbot_table_meta WHERE table_name = ?").run(parsed.tableName);
        }
      }
      this.#db.exec("COMMIT;");
    } catch (error) {
      try {
        this.#db.exec("ROLLBACK;");
      } catch {
        // Ignore if no active transaction
      }
      throw error;
    }

    return { changes: totalChanges, lastInsertRowid, createdTables };
  }

  deleteTable(tableName: string, requesterAgentId: string | null = null): boolean {
    const cleanName = validateIdentifier(tableName);
    if (cleanName === "_sapbot_table_meta") {
      throw new Error("Cannot delete internal metadata table.");
    }
    this.#db.exec("BEGIN IMMEDIATE;");
    try {
      this.#assertOwnerIfAgent(cleanName, requesterAgentId);
      const exists = this.#db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(cleanName) as { name: string } | undefined;
      if (!exists) {
        this.#db.exec("COMMIT;");
        return false;
      }

      this.#db.exec(`DROP TABLE IF EXISTS "${cleanName}"`);
      this.#db.prepare("DELETE FROM _sapbot_table_meta WHERE table_name = ?").run(cleanName);
      this.#db.exec("COMMIT;");
      return true;
    } catch (error) {
      try {
        this.#db.exec("ROLLBACK;");
      } catch {
        // Ignore if no active transaction
      }
      throw error;
    }
  }

  #assertOwnerIfAgent(tableName: string, agentId: string | null): void {
    if (!agentId) return; // User/admin UI override is allowed
    const meta = this.#db
      .prepare("SELECT owner_agent_id FROM _sapbot_table_meta WHERE table_name = ?")
      .get(tableName) as { owner_agent_id: string | null } | undefined;
    if (meta?.owner_agent_id && meta.owner_agent_id !== agentId) {
      throw new Error(`Table "${tableName}" is owned by another agent (${meta.owner_agent_id}).`);
    }
  }
}
