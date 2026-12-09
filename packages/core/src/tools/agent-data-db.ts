import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue, constants as sqliteConstants } from "node:sqlite";
import type { AgentDataQueryResult, AgentDataTableSummary } from "@sapbot/contracts";

const DEFAULT_QUERY_TIMEOUT_MS = 5_000;
const ALLOWED_READONLY_PRAGMA_NAMES = new Set([
  "table_info",
  "table_xinfo",
  "table_list",
  "index_list",
  "index_info",
  "foreign_key_list",
]);

const SQLITE_AUTH = {
  OK: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_OK ?? 0,
  DENY: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_DENY ?? 1,
  CREATE_INDEX: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_CREATE_INDEX ?? 1,
  CREATE_TABLE: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_CREATE_TABLE ?? 2,
  DELETE: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_DELETE ?? 9,
  DROP_INDEX: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_DROP_INDEX ?? 10,
  DROP_TABLE: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_DROP_TABLE ?? 11,
  INSERT: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_INSERT ?? 18,
  PRAGMA: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_PRAGMA ?? 19,
  READ: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_READ ?? 20,
  SELECT: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_SELECT ?? 21,
  UPDATE: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_UPDATE ?? 23,
  ATTACH: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_ATTACH ?? 24,
  DETACH: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_DETACH ?? 25,
  ALTER_TABLE: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_ALTER_TABLE ?? 26,
  REINDEX: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_REINDEX ?? 27,
  FUNCTION: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_FUNCTION ?? 31,
  RECURSIVE: (sqliteConstants as Record<string, number | undefined>)?.SQLITE_RECURSIVE ?? 33,
} as const;

const AGENT_DATA_QUERY_WORKER_SCRIPT = `
import { readFileSync } from "node:fs";
import { constants as sqliteConstants, DatabaseSync } from "node:sqlite";

try {
  const { dbPath, sql, params } = JSON.parse(readFileSync(0, "utf8"));
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA trusted_schema = OFF;");
  db.exec("PRAGMA query_only = ON;");
  if (typeof db.setAuthorizer === "function") {
    const allowedPragmas = new Set([
      "table_info",
      "table_xinfo",
      "table_list",
      "index_list",
      "index_info",
      "foreign_key_list",
    ]);
    const OK = sqliteConstants?.SQLITE_OK ?? 0;
    const DENY = sqliteConstants?.SQLITE_DENY ?? 1;
    const PRAGMA = sqliteConstants?.SQLITE_PRAGMA ?? 19;
    const READ = sqliteConstants?.SQLITE_READ ?? 20;
    const SELECT = sqliteConstants?.SQLITE_SELECT ?? 21;
    const FUNCTION = sqliteConstants?.SQLITE_FUNCTION ?? 31;
    const RECURSIVE = sqliteConstants?.SQLITE_RECURSIVE ?? 33;
    db.setAuthorizer((action, arg1, arg2, arg3) => {
      if (arg3 && arg3 !== "main") return DENY;
      if (action === SELECT || action === RECURSIVE) return OK;
      if (action === READ) {
        return String(arg1 ?? "").toLowerCase() === "_sapbot_table_meta" ? DENY : OK;
      }
      if (action === FUNCTION) {
        return String(arg2 ?? "").toLowerCase() === "load_extension" ? DENY : OK;
      }
      if (action === PRAGMA) {
        return allowedPragmas.has(String(arg1 ?? "").toLowerCase()) ? OK : DENY;
      }
      return DENY;
    });
  }
  const stmt = db.prepare(sql);
  const rows = [];
  for (const row of stmt.iterate(...(Array.isArray(params) ? params : []))) {
    const cleanRow = {};
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === "bigint") {
        const asNum = Number(v);
        cleanRow[k] = Number.isSafeInteger(asNum) ? asNum : v.toString();
      } else if (v instanceof Uint8Array) {
        cleanRow[k] = Array.from(v);
      } else {
        cleanRow[k] = v;
      }
    }
    rows.push(cleanRow);
    if (rows.length >= 500) break;
  }
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  db.close();
  process.stdout.write(JSON.stringify({ ok: true, result: { columns, rows, rowCount: rows.length } }));
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }));
  process.exitCode = 1;
}
`;

const AGENT_DATA_MUTATE_WORKER_SCRIPT = `
import { readFileSync } from "node:fs";
import { constants as sqliteConstants, DatabaseSync } from "node:sqlite";

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const db = new DatabaseSync(input.dbPath);
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA trusted_schema = OFF;");
  db.exec("PRAGMA cell_size_check = ON;");
  db.exec("PRAGMA max_page_count = 65536;");
  let authMode = "internal";
  if (typeof db.setAuthorizer === "function") {
    const OK = sqliteConstants?.SQLITE_OK ?? 0;
    const DENY = sqliteConstants?.SQLITE_DENY ?? 1;
    const CREATE_INDEX = sqliteConstants?.SQLITE_CREATE_INDEX ?? 1;
    const CREATE_TABLE = sqliteConstants?.SQLITE_CREATE_TABLE ?? 2;
    const DELETE = sqliteConstants?.SQLITE_DELETE ?? 9;
    const DROP_INDEX = sqliteConstants?.SQLITE_DROP_INDEX ?? 10;
    const DROP_TABLE = sqliteConstants?.SQLITE_DROP_TABLE ?? 11;
    const INSERT = sqliteConstants?.SQLITE_INSERT ?? 18;
    const PRAGMA = sqliteConstants?.SQLITE_PRAGMA ?? 19;
    const READ = sqliteConstants?.SQLITE_READ ?? 20;
    const SELECT = sqliteConstants?.SQLITE_SELECT ?? 21;
    const UPDATE = sqliteConstants?.SQLITE_UPDATE ?? 23;
    const ATTACH = sqliteConstants?.SQLITE_ATTACH ?? 24;
    const DETACH = sqliteConstants?.SQLITE_DETACH ?? 25;
    const ALTER_TABLE = sqliteConstants?.SQLITE_ALTER_TABLE ?? 26;
    const REINDEX = sqliteConstants?.SQLITE_REINDEX ?? 27;
    const FUNCTION = sqliteConstants?.SQLITE_FUNCTION ?? 31;
    const RECURSIVE = sqliteConstants?.SQLITE_RECURSIVE ?? 33;
    const DDL_ACTIONS = new Set([CREATE_TABLE, CREATE_INDEX, DROP_TABLE, DROP_INDEX, ALTER_TABLE, REINDEX]);
    db.setAuthorizer((action, arg1, arg2, arg3) => {
      if (action === ATTACH || action === DETACH) return DENY;
      if (action === FUNCTION && String(arg2 ?? "").toLowerCase() === "load_extension") return DENY;
      if (authMode === "internal") return OK;
      if (arg3 && arg3 !== "main") return DENY;
      if (action === PRAGMA) return DENY;
      const tbl = String(arg1 ?? "").toLowerCase();
      const isMeta = tbl === "_sapbot_table_meta";
      if (isMeta) return DENY;
      const isCatalog = tbl === "sqlite_master" || tbl === "sqlite_schema" || tbl.startsWith("sqlite_temp_");
      if (authMode === "execute_dml") {
        if (isCatalog) return DENY;
        return action === SELECT || action === RECURSIVE || action === READ || action === INSERT || action === UPDATE || action === DELETE || action === FUNCTION ? OK : DENY;
      }
      if (authMode === "execute_ddl") {
        if (DDL_ACTIONS.has(action)) return OK;
        if (isCatalog && (action === READ || action === INSERT || action === UPDATE || action === DELETE || action === SELECT)) return OK;
        return action === SELECT || action === RECURSIVE || action === READ || action === INSERT || action === FUNCTION ? OK : DENY;
      }
      return DENY;
    });
  }

  db.exec("BEGIN IMMEDIATE;");
  try {
    if (input.action === "delete_table") {
      const cleanName = String(input.tableName ?? "");
      const exists = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(cleanName);
      if (!exists) {
        db.exec("COMMIT;");
        db.close();
        process.stdout.write(JSON.stringify({ ok: true, result: { dropped: false } }));
        process.exit(0);
      }
      db.exec('DROP TABLE IF EXISTS "' + cleanName + '"');
      db.prepare("DELETE FROM _sapbot_table_meta WHERE table_name = ?").run(cleanName);
      db.exec("COMMIT;");
      db.close();
      process.stdout.write(JSON.stringify({ ok: true, result: { dropped: true } }));
      process.exit(0);
    }

    let totalChanges = 0;
    let lastInsertRowid = 0;
    const createdTables = [];
    const params = Array.isArray(input.params) ? input.params : [];
    for (const plan of input.statements) {
      authMode = plan.mode;
      let res;
      try {
        res = db.prepare(plan.sql).run(...params);
      } finally {
        authMode = "internal";
      }
      totalChanges += Number(res.changes ?? 0);
      lastInsertRowid = Number(res.lastInsertRowid ?? 0);
      if (plan.kind === "create_table" && plan.tableName) {
        createdTables.push(plan.tableName);
        db.prepare("INSERT OR IGNORE INTO _sapbot_table_meta (table_name, owner_agent_id, created_at) VALUES (?, ?, ?)").run(
          plan.tableName,
          input.agentId ?? null,
          new Date().toISOString(),
        );
      } else if (plan.kind === "alter_table" && plan.renamedTo && plan.tableName) {
        db.prepare("UPDATE _sapbot_table_meta SET table_name = ? WHERE table_name = ?").run(
          plan.renamedTo,
          plan.tableName,
        );
      } else if (plan.kind === "drop_table" && plan.tableName) {
        db.prepare("DELETE FROM _sapbot_table_meta WHERE table_name = ?").run(plan.tableName);
      }
    }
    db.exec("COMMIT;");
    db.close();
    process.stdout.write(JSON.stringify({ ok: true, result: { changes: totalChanges, lastInsertRowid, createdTables } }));
  } catch (err) {
    try { db.exec("ROLLBACK;"); } catch {}
    throw err;
  }
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: err && err.message ? err.message : String(err) }));
  process.exitCode = 1;
}
`;

export interface AgentDataDatabaseOptions {
  queryTimeoutMs?: number;
}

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
  #closed = false;
  #authorizerMode: "internal" | "execute_ddl" | "execute_dml" | "query" = "internal";
  readonly path: string;
  readonly #queryTimeoutMs: number;

  constructor(dbPath: string, options?: AgentDataDatabaseOptions) {
    this.path = dbPath;
    this.#queryTimeoutMs = Math.max(10, Math.floor(options?.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS));
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.#db = new DatabaseSync(dbPath);
    this.#initDatabase();
  }

  #initDatabase(): void {
    this.#closed = false;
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
    this.#attachAuthorizer(this.#db);
  }

  #attachAuthorizer(db: DatabaseSync): void {
    const maybeAuthorizable = db as unknown as {
      setAuthorizer?: (
        cb: (
          actionCode: number,
          arg1: string | null,
          arg2: string | null,
          dbName: string | null,
          triggerOrView: string | null,
        ) => number,
      ) => void;
    };
    if (typeof maybeAuthorizable.setAuthorizer !== "function") {
      return;
    }

    maybeAuthorizable.setAuthorizer((actionCode, arg1, arg2, dbName) => {
      if (actionCode === SQLITE_AUTH.ATTACH || actionCode === SQLITE_AUTH.DETACH) {
        return SQLITE_AUTH.DENY;
      }
      if (actionCode === SQLITE_AUTH.FUNCTION && String(arg2 ?? "").toLowerCase() === "load_extension") {
        return SQLITE_AUTH.DENY;
      }

      const mode = this.#authorizerMode;
      if (mode === "internal") {
        return SQLITE_AUTH.OK;
      }

      if (dbName && dbName !== "main") {
        return SQLITE_AUTH.DENY;
      }

      const targetLower = String(arg1 ?? "").toLowerCase();
      const isInternalCatalog =
        targetLower === "sqlite_master" ||
        targetLower === "sqlite_schema" ||
        targetLower === "sqlite_temp_master" ||
        targetLower === "sqlite_temp_schema";

      if (mode === "query") {
        if (actionCode === SQLITE_AUTH.SELECT || actionCode === SQLITE_AUTH.RECURSIVE) {
          return SQLITE_AUTH.OK;
        }
        if (actionCode === SQLITE_AUTH.READ) {
          return targetLower === "_sapbot_table_meta" ? SQLITE_AUTH.DENY : SQLITE_AUTH.OK;
        }
        if (actionCode === SQLITE_AUTH.FUNCTION) {
          return SQLITE_AUTH.OK;
        }
        if (actionCode === SQLITE_AUTH.PRAGMA) {
          return ALLOWED_READONLY_PRAGMA_NAMES.has(targetLower) ? SQLITE_AUTH.OK : SQLITE_AUTH.DENY;
        }
        return SQLITE_AUTH.DENY;
      }

      // execute_ddl / execute_dml modes
      if (targetLower === "_sapbot_table_meta") {
        return SQLITE_AUTH.DENY;
      }
      if (actionCode === SQLITE_AUTH.PRAGMA) {
        return SQLITE_AUTH.DENY;
      }
      if (mode === "execute_dml") {
        if (isInternalCatalog) {
          return SQLITE_AUTH.DENY;
        }
        if (
          actionCode === SQLITE_AUTH.SELECT ||
          actionCode === SQLITE_AUTH.RECURSIVE ||
          actionCode === SQLITE_AUTH.READ ||
          actionCode === SQLITE_AUTH.INSERT ||
          actionCode === SQLITE_AUTH.UPDATE ||
          actionCode === SQLITE_AUTH.DELETE ||
          actionCode === SQLITE_AUTH.FUNCTION
        ) {
          return SQLITE_AUTH.OK;
        }
        return SQLITE_AUTH.DENY;
      }

      // execute_ddl: allow DDL operations and SQLite's own internal catalog writes during DDL
      if (
        actionCode === SQLITE_AUTH.CREATE_TABLE ||
        actionCode === SQLITE_AUTH.CREATE_INDEX ||
        actionCode === SQLITE_AUTH.DROP_TABLE ||
        actionCode === SQLITE_AUTH.DROP_INDEX ||
        actionCode === SQLITE_AUTH.ALTER_TABLE ||
        actionCode === SQLITE_AUTH.REINDEX ||
        actionCode === SQLITE_AUTH.SELECT ||
        actionCode === SQLITE_AUTH.RECURSIVE ||
        actionCode === SQLITE_AUTH.FUNCTION
      ) {
        return SQLITE_AUTH.OK;
      }
      if (
        actionCode === SQLITE_AUTH.READ ||
        actionCode === SQLITE_AUTH.INSERT ||
        actionCode === SQLITE_AUTH.UPDATE ||
        actionCode === SQLITE_AUTH.DELETE
      ) {
        if (isInternalCatalog) {
          return SQLITE_AUTH.OK;
        }
        // Allow SELECT/subquery reads/inserts needed for CREATE TABLE ... AS SELECT
        return actionCode === SQLITE_AUTH.READ || actionCode === SQLITE_AUTH.INSERT
          ? SQLITE_AUTH.OK
          : SQLITE_AUTH.DENY;
      }
      return SQLITE_AUTH.DENY;
    });
  }

  checkpoint(): void {
    try {
      this.#db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Ignore if DB is read-only or closed
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#db.close();
    } catch {
      // Ignore if SQLite handle is already closed
    }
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

  #prepareReadOnlyQuery(sql: string): string {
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
    return clean;
  }

  #executeInMemoryQuery(clean: string, params: unknown[]): AgentDataQueryResult {
    this.#db.exec("PRAGMA query_only = ON;");
    this.#authorizerMode = "query";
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
      this.#authorizerMode = "internal";
      try {
        this.#db.exec("PRAGMA query_only = OFF;");
      } catch {
        // Ignore if connection is already closed
      }
    }
  }

  #buildWorkerEnv(): NodeJS.ProcessEnv {
    return process.versions.electron ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" } : process.env;
  }

  #parseWorkerOutput(stdoutRaw: string, stderrRaw: string, exitCode: number | null): AgentDataQueryResult {
    const stdout = stdoutRaw.trim();
    if (!stdout) {
      const stderr = stderrRaw.trim();
      throw new Error(stderr || `Agent data query worker failed with exit code ${exitCode ?? "unknown"}.`);
    }

    let payload: { ok: boolean; result?: AgentDataQueryResult; error?: string };
    try {
      payload = JSON.parse(stdout) as typeof payload;
    } catch {
      throw new Error(`Unexpected response from agent data query worker: ${stdout.slice(0, 200)}`);
    }

    if (!payload.ok || !payload.result) {
      throw new Error(payload.error || "Agent data query failed.");
    }
    return payload.result;
  }

  async #spawnIsolatedWorker<T>(
    script: string,
    payload: unknown,
    timeoutMs: number,
    label: string,
  ): Promise<T> {
    const inputJson = JSON.stringify(payload);
    const maxBuffer = 16 * 1024 * 1024;
    return new Promise<T>((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: this.#buildWorkerEnv(),
        stdio: ["pipe", "pipe", "pipe"],
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let stdoutLen = 0;
      let stderrLen = 0;
      let settled = false;
      let timedOut = false;

      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      };

      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore already exited worker
        }
        finishReject(new Error(`${label} timed out after ${timeoutMs}ms and was terminated.`));
      }, timeoutMs);
      timer.unref();

      child.stdout.on("data", (chunk: Buffer) => {
        stdoutLen += chunk.byteLength;
        if (stdoutLen > maxBuffer) {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore
          }
          finishReject(new Error(`${label} stdout exceeded maxBuffer limit.`));
          return;
        }
        stdoutChunks.push(chunk);
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderrLen += chunk.byteLength;
        if (stderrLen <= maxBuffer) {
          stderrChunks.push(chunk);
        }
      });

      child.on("error", (err) => {
        finishReject(err);
      });

      child.on("close", (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (timedOut || signal === "SIGKILL") {
          reject(new Error(`${label} timed out after ${timeoutMs}ms and was terminated.`));
          return;
        }
        const stdout = Buffer.concat(stdoutChunks).toString("utf8").trim();
        const stderr = Buffer.concat(stderrChunks).toString("utf8").trim();
        if (!stdout) {
          reject(new Error(stderr || `${label} failed with exit code ${code ?? "unknown"}.`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as { ok: boolean; result?: T; error?: string };
          if (!parsed.ok) {
            reject(new Error(parsed.error || `${label} failed.`));
            return;
          }
          resolve(parsed.result as T);
        } catch {
          reject(new Error(`Unexpected response from ${label}: ${stdout.slice(0, 200)}`));
        }
      });

      child.stdin.on("error", () => {
        // Ignore EPIPE if worker exits early
      });
      child.stdin.end(inputJson, "utf8");
    });
  }

  queryData(sql: string, params: unknown[] = [], options?: { timeoutMs?: number }): AgentDataQueryResult {
    const clean = this.#prepareReadOnlyQuery(sql);
    if (this.path !== ":memory:") {
      const timeoutMs = Math.max(10, Math.floor(options?.timeoutMs ?? this.#queryTimeoutMs));
      return this.#runIsolatedFileQuery(clean, params, timeoutMs);
    }
    return this.#executeInMemoryQuery(clean, params);
  }

  async queryDataAsync(
    sql: string,
    params: unknown[] = [],
    options?: { timeoutMs?: number },
  ): Promise<AgentDataQueryResult> {
    const clean = this.#prepareReadOnlyQuery(sql);
    if (this.path !== ":memory:") {
      const timeoutMs = Math.max(10, Math.floor(options?.timeoutMs ?? this.#queryTimeoutMs));
      return this.#runIsolatedFileQueryAsync(clean, params, timeoutMs);
    }
    return this.#executeInMemoryQuery(clean, params);
  }

  #runIsolatedFileQuery(sql: string, params: unknown[], timeoutMs: number): AgentDataQueryResult {
    const res = spawnSync(process.execPath, ["--input-type=module", "-e", AGENT_DATA_QUERY_WORKER_SCRIPT], {
      input: JSON.stringify({ dbPath: this.path, sql, params }),
      env: this.#buildWorkerEnv(),
      encoding: "utf8",
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      maxBuffer: 16 * 1024 * 1024,
    });

    const errCode = (res.error as NodeJS.ErrnoException | undefined)?.code;
    if (errCode === "ETIMEDOUT" || res.signal === "SIGKILL") {
      throw new Error(`Agent data query timed out after ${timeoutMs}ms and was terminated.`);
    }
    if (res.error) {
      throw res.error;
    }

    return this.#parseWorkerOutput(res.stdout ?? "", res.stderr ?? "", res.status);
  }

  #runIsolatedFileQueryAsync(
    sql: string,
    params: unknown[],
    timeoutMs: number,
  ): Promise<AgentDataQueryResult> {
    return this.#spawnIsolatedWorker<AgentDataQueryResult>(
      AGENT_DATA_QUERY_WORKER_SCRIPT,
      { dbPath: this.path, sql, params },
      timeoutMs,
      "Agent data query",
    );
  }

  async executeDataAsync(
    agentId: string | null,
    sql: string,
    params: unknown[] = [],
    options?: { timeoutMs?: number },
  ): Promise<{ changes: number; lastInsertRowid: number | bigint; createdTables: string[] }> {
    const plan = this.#prepareExecutePlan(agentId, sql, params);
    if (this.path !== ":memory:") {
      const timeoutMs = Math.max(10, Math.floor(options?.timeoutMs ?? this.#queryTimeoutMs));
      const res = await this.#spawnIsolatedWorker<{
        changes: number;
        lastInsertRowid: number;
        createdTables: string[];
      }>(
        AGENT_DATA_MUTATE_WORKER_SCRIPT,
        { dbPath: this.path, action: "execute", agentId, statements: plan, params },
        timeoutMs,
        "Agent data write",
      );
      return res;
    }
    return this.executeData(agentId, sql, params);
  }

  async deleteTableAsync(
    tableName: string,
    requesterAgentId: string | null = null,
    options?: { timeoutMs?: number },
  ): Promise<boolean> {
    const cleanName = validateIdentifier(tableName);
    if (cleanName === "_sapbot_table_meta") {
      throw new Error("Cannot delete internal metadata table.");
    }
    this.#assertOwnerIfAgent(cleanName, requesterAgentId);
    if (this.path !== ":memory:") {
      const timeoutMs = Math.max(10, Math.floor(options?.timeoutMs ?? this.#queryTimeoutMs));
      const res = await this.#spawnIsolatedWorker<{ dropped: boolean }>(
        AGENT_DATA_MUTATE_WORKER_SCRIPT,
        { dbPath: this.path, action: "delete_table", tableName: cleanName },
        timeoutMs,
        "Agent data delete",
      );
      return Boolean(res.dropped);
    }
    return this.deleteTable(cleanName, requesterAgentId);
  }

  #prepareExecutePlan(
    agentId: string | null,
    sql: string,
    params: unknown[] = [],
  ): Array<{
    sql: string;
    mode: "execute_dml" | "execute_ddl";
    kind: string;
    tableName: string;
    renamedTo?: string | null;
  }> {
    const statements = splitTopLevelStatements(sql);
    if (statements.length === 0) {
      throw new Error("SQL statement cannot be empty.");
    }
    if (statements.length > 1 && params.length > 0) {
      throw new Error("Parameterized execute_data only supports a single SQL statement.");
    }
    const plan: Array<{
      sql: string;
      mode: "execute_dml" | "execute_ddl";
      kind: string;
      tableName: string;
      renamedTo?: string | null;
    }> = [];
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

      plan.push({
        sql: clean,
        mode: parsed.kind === "mutate_table" ? "execute_dml" : "execute_ddl",
        kind: parsed.kind,
        tableName: "tableName" in parsed ? parsed.tableName : "",
        renamedTo: "renamedTo" in parsed ? parsed.renamedTo : null,
      });
    }
    return plan;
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

        this.#authorizerMode = parsed.kind === "mutate_table" ? "execute_dml" : "execute_ddl";
        let res: { changes: number | bigint; lastInsertRowid: number | bigint };
        try {
          const stmt = this.#db.prepare(clean);
          res = stmt.run(...(params as SQLInputValue[]));
        } finally {
          this.#authorizerMode = "internal";
        }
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
