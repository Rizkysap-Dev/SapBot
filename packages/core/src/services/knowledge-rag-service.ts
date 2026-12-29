import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { type Dirent, existsSync } from "node:fs";
import { access, stat as fileStat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { setImmediate as yieldToLoop } from "node:timers/promises";
import { promisify } from "node:util";
import { inflate, inflateRaw } from "node:zlib";
import type {
  KnowledgeRagIndexResult,
  KnowledgeRagStatus,
  KnowledgeSearchHit,
  KnowledgeSourceKind,
} from "@sapbot/contracts";
import { TaskPool } from "../runtime/resource-guards.js";
import type { SapBotDatabase } from "../storage/database.js";
import type { KnowledgeChunkDraft } from "../storage/knowledge-rag-store.js";
import { isProtectedInternalPath, isProtectedSapBotSystemFile, isWithinDir } from "../tools/tool-security.js";
import type { WorkspaceManager } from "../workspace/workspace-manager.js";
import {
  computeLocalSemanticVector,
  cosineSimilarity,
  type EmbeddingProviderConfig,
  generateEmbeddingVector,
  LOCAL_EMBEDDING_DIMS,
  LOCAL_EMBEDDING_MODEL,
  LOCAL_EMBEDDING_PROVIDER,
  reciprocalRankFusion,
} from "./embedding-service.js";

const INDEXABLE_TEXT_EXTS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".csv",
  ".tsv",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".html",
  ".htm",
  ".xml",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".sh",
  ".sql",
  ".go",
  ".rs",
  ".java",
  ".rb",
]);

const UNSUPPORTED_OFFICE_EXTS = new Set([
  ".docx",
  ".doc",
  ".xlsx",
  ".xls",
  ".pptx",
  ".ppt",
  ".odt",
  ".ods",
  ".odp",
  ".rtf",
  ".pages",
  ".numbers",
  ".key",
]);

const SKIP_DIR_NAMES = new Set([
  ".git",
  ".obsidian",
  ".trash",
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".turbo",
  "__pycache__",
  ".venv",
  "venv",
]);

const SHARED_INTERNAL_SKIP_DIR_NAMES = new Set(["Data", "Agents", "Skills"]);

const SECRET_FILENAME_PATTERN =
  /^(?:\.env(?:\..+)?|\.vault-key|id_rsa.*|id_ed25519.*|.*\.(?:pem|key|p12|pfx|jks))$/i;
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB cap per file
const MAX_FILES_PER_SCAN = 1000;
const MAX_CHUNKS_PER_FILE = 240;
const TARGET_CHUNK_CHARS = 1000;
const MAX_REMOTE_EMBED_CHUNKS_PER_RUN = 80;
const REMOTE_EMBED_CONCURRENCY = 4;

function hasRemoteEmbeddingProvider(config?: EmbeddingProviderConfig): boolean {
  if (!config || config.preferredProvider === "local") return false;
  return Boolean(config.openaiApiKey?.trim() || config.geminiApiKey?.trim() || config.ollamaBaseUrl?.trim());
}

interface DiscoveredFile {
  sourceKind: KnowledgeSourceKind;
  absPath: string;
  relativePath: string;
  title: string;
  ext: string;
  byteSize: number;
  mtimeIso: string;
}

function unescapePdfString(raw: string): string {
  return raw
    .replace(/\\\r?\n/g, "")
    .replace(/\\([0-7]{1,3})/g, (_m, oct: string) => String.fromCharCode(Number.parseInt(oct, 8) & 0xff))
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\b/g, "\b")
    .replace(/\\f/g, "\f")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function decodePdfHexString(hexRaw: string): string {
  const cleaned = hexRaw.replace(/\s+/g, "");
  if (cleaned.length < 2) return "";
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    const val = Number.parseInt(padded.slice(i, i + 2), 16);
    if (Number.isFinite(val)) bytes.push(val);
  }
  if (bytes.length === 0) return "";
  // UTF-16BE BOM (FE FF) — common in Google Docs, Chrome print-to-PDF, and Unicode/Indonesian PDFs
  if (bytes.length >= 4 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      const codeUnit = ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
      if (codeUnit > 0) out += String.fromCharCode(codeUnit);
    }
    return out;
  }
  return Buffer.from(bytes).toString("latin1");
}

function extractPdfStringsFromStream(streamText: string): string[] {
  const parts: string[] = [];
  // Extract Tj / ' / " literal strings: (Hello world) Tj, (Hello) ', 0 0 (Hello) "
  const tjRegex = /\(((?:\\.|[^\\)]){1,500})\)\s*(?:Tj|'|"|\b)/g;
  for (const match of streamText.matchAll(tjRegex)) {
    const full = match[0];
    if (!/\)\s*(?:Tj|'|")$/.test(full)) continue;
    const decoded = unescapePdfString(match[1] ?? "").trim();
    if (decoded) parts.push(decoded);
  }
  // Extract Tj hex strings: <48656C6C6F> Tj or <FEFF00480069> Tj
  const tjHexRegex = /<([0-9A-Fa-f\s]{2,1200})>\s*(?:Tj|'|")/g;
  for (const match of streamText.matchAll(tjHexRegex)) {
    const decoded = decodePdfHexString(match[1] ?? "").trim();
    if (decoded) parts.push(decoded);
  }
  // Extract TJ arrays: [(Hello) -20 ( world)] TJ or [<FEFF...> -10 <...>] TJ
  const tjArrRegex = /\[([\s\S]{1,4000}?)\]\s*TJ/g;
  for (const match of streamText.matchAll(tjArrRegex)) {
    const inner = match[1] ?? "";
    const segs: string[] = [];
    for (const sMatch of inner.matchAll(/\(((?:\\.|[^\\)]){1,300})\)|<([0-9A-Fa-f\s]{2,600})>/g)) {
      const seg =
        sMatch[1] !== undefined
          ? unescapePdfString(sMatch[1])
          : sMatch[2] !== undefined
            ? decodePdfHexString(sMatch[2])
            : "";
      if (seg) segs.push(seg);
    }
    const joined = segs.join("").trim();
    if (joined) parts.push(joined);
  }
  return parts;
}

const pdfPool = new TaskPool(2);
const execFileAsync = promisify(execFile);
const inflateAsync = promisify(inflate);
const inflateRawAsync = promisify(inflateRaw);
const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

const MAX_PDF_STREAMS = 200;
const MAX_PDF_DECODED_STREAM_BYTES = 4 * 1024 * 1024;

function normalizePdfFilterName(name: string): string {
  const clean = name.replace(/^\/+/, "").trim();
  if (clean === "A85") return "ASCII85Decode";
  if (clean === "AHx") return "ASCIIHexDecode";
  if (clean === "Fl") return "FlateDecode";
  return clean;
}

function parsePdfStreamFilters(precedingChunk: string): string[] {
  const dictStart = precedingChunk.lastIndexOf("<<");
  if (dictStart === -1) return [];
  const dictText = precedingChunk.slice(dictStart);
  const arrayMatch = dictText.match(/\/Filter\s*\[([\s\S]*?)\]/);
  if (arrayMatch?.[1]) {
    return Array.from(arrayMatch[1].matchAll(/\/([A-Za-z0-9]+)/g))
      .map((m) => normalizePdfFilterName(m[1] ?? ""))
      .filter(Boolean);
  }
  const singleMatch = dictText.match(/\/Filter\s*\/([A-Za-z0-9]+)/);
  if (singleMatch?.[1]) {
    return [normalizePdfFilterName(singleMatch[1])];
  }
  return [];
}

function decodePdfAscii85(input: Buffer): Buffer | null {
  const str = input.toString("latin1");
  const out: number[] = [];
  const tuple: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    // Skip whitespace
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 12 || ch === 0) continue;
    // End-of-data marker ~>
    if (ch === 126) {
      if (str.charCodeAt(i + 1) === 62) break;
      return null;
    }
    // Special 'z' shorthand for four zero bytes
    if (ch === 122) {
      if (tuple.length !== 0) return null;
      out.push(0, 0, 0, 0);
      continue;
    }
    if (ch < 33 || ch > 117) return null;
    tuple.push(ch - 33);
    if (tuple.length === 5) {
      let val = 0;
      for (const digit of tuple) {
        val = val * 85 + digit;
      }
      if (val > 0xffffffff) return null;
      out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
      tuple.length = 0;
    }
  }
  if (tuple.length === 1) return null;
  if (tuple.length > 1) {
    const count = tuple.length;
    while (tuple.length < 5) tuple.push(84);
    let val = 0;
    for (const digit of tuple) {
      val = val * 85 + digit;
    }
    if (val > 0xffffffff) return null;
    const bytes = [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
    for (let k = 0; k < count - 1; k += 1) {
      out.push(bytes[k] ?? 0);
    }
  }
  return Buffer.from(out);
}

function decodePdfAsciiHex(input: Buffer): Buffer | null {
  const str = input.toString("latin1");
  let hex = "";
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i] ?? "";
    if (ch === ">") break;
    if (/\s/.test(ch)) continue;
    if (!/[0-9a-fA-F]/.test(ch)) return null;
    hex += ch;
  }
  if (hex.length % 2 === 1) hex += "0";
  return Buffer.from(hex, "hex");
}

async function decodeFlateBuffer(buf: Buffer): Promise<Buffer | null> {
  try {
    return await inflateAsync(buf, { maxOutputLength: MAX_PDF_DECODED_STREAM_BYTES });
  } catch {
    try {
      return await inflateRawAsync(buf, { maxOutputLength: MAX_PDF_DECODED_STREAM_BYTES });
    } catch {
      return null;
    }
  }
}

export interface PdfExtractionResult {
  text: string;
  method: "pdftotext" | "pure-ts";
  status: "complete" | "partial" | "empty" | "unreadable";
  warnings: string[];
  streamsTotal: number;
  streamsDecoded: number;
  streamsTruncated: boolean;
  unsupportedFilters: string[];
}

/**
 * Extracts readable text and structured diagnostics from a PDF file using `pdftotext`
 * when installed on the host, with a built-in zero-dependency pure-TS PDF filter pipeline
 * (`ASCII85Decode`, `ASCIIHexDecode`, `FlateDecode`, and chained filters) fallback.
 */
export function extractPdfDetailed(
  filePath: string,
  rawBuffer?: Buffer,
  options?: { disablePdftotext?: boolean },
): Promise<PdfExtractionResult> {
  return pdfPool.run(() => extractPdfWithDetails(filePath, rawBuffer, options));
}

/**
 * Extracts readable text from a PDF file using `pdftotext` when installed on the host,
 * with a built-in zero-dependency pure-TS PDF stream & filter-pipeline extractor fallback.
 */
export async function extractTextFromPdfFile(filePath: string, rawBuffer?: Buffer): Promise<string> {
  const result = await extractPdfDetailed(filePath, rawBuffer);
  return result.text;
}

async function extractPdfWithDetails(
  filePath: string,
  rawBuffer?: Buffer,
  options?: { disablePdftotext?: boolean },
): Promise<PdfExtractionResult> {
  if (!options?.disablePdftotext) {
    try {
      const { stdout: out } = await execFileAsync("pdftotext", ["-layout", filePath, "-"], {
        timeout: 8_000,
        maxBuffer: MAX_PDF_DECODED_STREAM_BYTES,
        encoding: "utf8",
        killSignal: "SIGKILL",
      });
      if (out.trim().length > 0) {
        return {
          text: out.trim(),
          method: "pdftotext",
          status: "complete",
          warnings: [],
          streamsTotal: 0,
          streamsDecoded: 0,
          streamsTruncated: false,
          unsupportedFilters: [],
        };
      }
    } catch {
      // pdftotext unavailable or unreadable — use pure-TS fallback
    }
  }

  const buf = rawBuffer ?? (await readFile(filePath));
  const latin = buf.toString("latin1");
  const chunks: string[] = [];
  const warnings: string[] = [];
  const unsupportedFilters = new Set<string>();
  const isEncrypted = /\/Encrypt\b/.test(latin);

  // 1. Direct uncompressed content streams
  chunks.push(...extractPdfStringsFromStream(latin));

  // 2. Filtered & compressed PDF streams (supports optional newline before endstream and chained /Filter arrays)
  const streamRegex = /stream(?:\r\n|\n)([\s\S]*?)(?:\r?\n)?endstream/g;
  let streamsTotal = 0;
  let streamsDecoded = 0;
  let streamsTruncated = false;

  for (const match of latin.matchAll(streamRegex)) {
    streamsTotal += 1;
    if (streamsTotal > MAX_PDF_STREAMS) {
      streamsTruncated = true;
      continue;
    }
    const body = match[1];
    if (!body || body.length < 2 || body.length > 512 * 1024) continue;

    const matchIndex = match.index ?? 0;
    const preceding = latin.slice(Math.max(0, matchIndex - 1024), matchIndex);
    const filters = parsePdfStreamFilters(preceding);
    let current: Buffer | null = Buffer.from(body, "latin1");

    if (filters.length > 0) {
      let supported = true;
      for (const filter of filters) {
        if (!current) break;
        if (filter === "ASCII85Decode") {
          current = decodePdfAscii85(current);
        } else if (filter === "ASCIIHexDecode") {
          current = decodePdfAsciiHex(current);
        } else if (filter === "FlateDecode") {
          current = await decodeFlateBuffer(current);
        } else {
          unsupportedFilters.add(filter);
          supported = false;
          current = null;
          break;
        }
      }
      if (supported && current) {
        streamsDecoded += 1;
        chunks.push(...extractPdfStringsFromStream(current.toString("latin1")));
      }
    } else {
      // Unfiltered or indirect-filter stream: attempt safe zlib inflate if bytes look like zlib
      const decoded = await decodeFlateBuffer(current);
      if (decoded) {
        streamsDecoded += 1;
        chunks.push(...extractPdfStringsFromStream(decoded.toString("latin1")));
      }
    }
  }

  const cleaned = chunks
    .join("\n")
    .split("")
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126) || code >= 160) {
        return ch;
      }
      return " ";
    })
    .join("")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  if (streamsTruncated) {
    warnings.push(
      `PDF contains ${streamsTotal} streams; pure-TS fallback processed the first ${MAX_PDF_STREAMS} streams. Install pdftotext for full extraction.`,
    );
  }
  if (isEncrypted && !cleaned) {
    warnings.push("PDF appears to be encrypted (/Encrypt dictionary detected); text could not be extracted.");
  }
  if (unsupportedFilters.size > 0 && !cleaned) {
    warnings.push(
      `PDF contains unsupported stream filter(s): ${Array.from(unsupportedFilters).join(", ")}. Install pdftotext or use OCR for scanned/image PDFs.`,
    );
  }
  if (!cleaned) {
    if (warnings.length === 0) {
      warnings.push(
        "No extractable text was found in this PDF (it may be scanned/image-only, use custom font encodings without ToUnicode maps, or require pdftotext/OCR).",
      );
    }
    return {
      text: "",
      method: "pure-ts",
      status: buf.length > 0 ? "unreadable" : "empty",
      warnings,
      streamsTotal,
      streamsDecoded,
      streamsTruncated,
      unsupportedFilters: Array.from(unsupportedFilters),
    };
  }

  return {
    text: cleaned,
    method: "pure-ts",
    status: streamsTruncated ? "partial" : "complete",
    warnings,
    streamsTotal,
    streamsDecoded,
    streamsTruncated,
    unsupportedFilters: Array.from(unsupportedFilters),
  };
}

export interface TextChunk {
  chunkIndex: number;
  heading: string;
  content: string;
  lineStart: number;
  lineEnd: number;
}

/**
 * Splits a document into Markdown-heading-aware, line-numbered overlapping chunks
 * so every RAG search hit carries an accurate file + line-range citation.
 */
export function chunkDocumentText(rawText: string, fileExt = ".md"): TextChunk[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const lines = normalized.split("\n");
  const isMarkdown = fileExt === ".md" || fileExt === ".markdown";
  const chunks: TextChunk[] = [];

  let currentHeading = "";
  let buffer: string[] = [];
  let bufferChars = 0;
  let chunkStartLine = 1;

  const flush = (endLine: number) => {
    const content = buffer.join("\n").trim();
    if (!content) {
      buffer = [];
      bufferChars = 0;
      return;
    }
    chunks.push({
      chunkIndex: chunks.length,
      heading: currentHeading,
      content,
      lineStart: chunkStartLine,
      lineEnd: Math.max(chunkStartLine, endLine),
    });
    // Preserve ~2 lines of overlap for cross-boundary recall
    const overlapLines = buffer.length > 2 ? buffer.slice(-2) : [];
    const overlapStart = Math.max(chunkStartLine, endLine - overlapLines.length + 1);
    buffer = overlapLines;
    bufferChars = overlapLines.reduce((acc, l) => acc + l.length + 1, 0);
    chunkStartLine = overlapStart;
  };

  for (let i = 0; i < lines.length; i += 1) {
    if (chunks.length >= MAX_CHUNKS_PER_FILE) break;
    const lineNo = i + 1;
    const line = lines[i] ?? "";

    if (isMarkdown) {
      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch?.[2]) {
        if (bufferChars >= 180) {
          flush(lineNo - 1);
          buffer = [];
          bufferChars = 0;
          chunkStartLine = lineNo;
        }
        currentHeading = headingMatch[2].trim().slice(0, 160);
      }
    }

    if (line.length > TARGET_CHUNK_CHARS * 1.5) {
      if (buffer.length > 0) {
        flush(lineNo - 1);
        buffer = [];
        bufferChars = 0;
      }
      // Split long single-line minified text (JSON/CSV/HTML) into overlapping slices
      const step = Math.max(400, TARGET_CHUNK_CHARS - 120);
      for (let pos = 0; pos < line.length && chunks.length < MAX_CHUNKS_PER_FILE; pos += step) {
        const slice = line.slice(pos, pos + TARGET_CHUNK_CHARS).trim();
        if (!slice) continue;
        chunks.push({
          chunkIndex: chunks.length,
          heading: currentHeading,
          content: slice,
          lineStart: lineNo,
          lineEnd: lineNo,
        });
      }
      continue;
    }

    if (buffer.length === 0) {
      chunkStartLine = lineNo;
    }
    buffer.push(line);
    bufferChars += line.length + 1;

    if (bufferChars >= TARGET_CHUNK_CHARS) {
      flush(lineNo);
    }
  }

  if (buffer.length > 0 && chunks.length < MAX_CHUNKS_PER_FILE) {
    const content = buffer.join("\n").trim();
    if (content) {
      chunks.push({
        chunkIndex: chunks.length,
        heading: currentHeading,
        content,
        lineStart: chunkStartLine,
        lineEnd: lines.length,
      });
    }
  }

  return chunks;
}

interface DiscoverRootResult {
  files: DiscoveredFile[];
  truncated: boolean;
  skippedOverflowFiles: number;
  skippedUnsupportedCount: number;
  skippedUnsupportedByExt: Record<string, number>;
}

const MAX_OVERFLOW_COUNT = 5_000;

export async function discoverFilesInRoot(params: {
  rootDir: string;
  sourceKind: KnowledgeSourceKind;
  sharedRoot: string;
  maxFiles: number;
}): Promise<DiscoverRootResult> {
  const { rootDir, sourceKind, sharedRoot, maxFiles } = params;
  if (!(await exists(rootDir))) {
    return {
      files: [],
      truncated: false,
      skippedOverflowFiles: 0,
      skippedUnsupportedCount: 0,
      skippedUnsupportedByExt: {},
    };
  }

  const out: DiscoveredFile[] = [];
  let truncated = false;
  let skippedOverflowFiles = 0;
  let skippedUnsupportedCount = 0;
  const skippedUnsupportedByExt: Record<string, number> = {};

  const walk = async (dir: string): Promise<void> => {
    if (skippedOverflowFiles >= MAX_OVERFLOW_COUNT) return;
    let entries: Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skippedOverflowFiles >= MAX_OVERFLOW_COUNT) break;
      if (entry.isSymbolicLink()) continue;
      const name = String(entry.name);
      if (entry.isDirectory()) {
        if (
          SKIP_DIR_NAMES.has(name) ||
          (sourceKind === "shared" && SHARED_INTERNAL_SKIP_DIR_NAMES.has(name)) ||
          name.startsWith(".")
        ) {
          continue;
        }
        await walk(path.join(dir, name));
        continue;
      }
      if (!entry.isFile()) continue;
      if (SECRET_FILENAME_PATTERN.test(name)) continue;

      const ext = path.extname(name).toLowerCase();
      if (ext !== ".pdf" && !INDEXABLE_TEXT_EXTS.has(ext)) {
        if (UNSUPPORTED_OFFICE_EXTS.has(ext)) {
          skippedUnsupportedCount += 1;
          skippedUnsupportedByExt[ext] = (skippedUnsupportedByExt[ext] ?? 0) + 1;
        }
        continue;
      }

      const absPath = path.resolve(dir, name);
      if (
        isProtectedSapBotSystemFile(absPath, sharedRoot) ||
        isProtectedInternalPath(absPath, sharedRoot) ||
        isWithinDir(absPath, path.join(sharedRoot, "Data"))
      ) {
        continue;
      }

      try {
        const st = await fileStat(absPath);
        if (st.size <= 0 || st.size > MAX_FILE_BYTES) continue;
        const rel = path.relative(rootDir, absPath).replaceAll("\\", "/");
        if (rel.includes(".conflict-")) continue;
        if (out.length >= maxFiles) {
          truncated = true;
          skippedOverflowFiles += 1;
          continue;
        }
        out.push({
          sourceKind,
          absPath,
          relativePath: `${sourceKind === "obsidian" ? "Obsidian" : "Shared"}/${rel}`,
          title: path.basename(name, ext) || name,
          ext,
          byteSize: st.size,
          mtimeIso: st.mtime.toISOString(),
        });
      } catch {
        // Ignore unreadable file
      }
    }
  };

  await walk(rootDir);
  return {
    files: out,
    truncated,
    skippedOverflowFiles,
    skippedUnsupportedCount,
    skippedUnsupportedByExt,
  };
}

function sha256Buffer(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Incrementally indexes Obsidian Vault + `Shared/` documents (Markdown, text, CSV, code, PDF)
 * using SHA-256 change detection so unchanged files are skipped in milliseconds.
 */
interface ReindexParams {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  force?: boolean;
  embeddingConfig?: EmbeddingProviderConfig;
  maxFilesPerScan?: number;
}
interface ReindexInFlightState {
  promise: Promise<KnowledgeRagIndexResult>;
  force: boolean;
  queuedForced?: {
    params: ReindexParams;
    promise: Promise<KnowledgeRagIndexResult>;
  };
}
const reindexInFlight = new WeakMap<SapBotDatabase, ReindexInFlightState>();
export function reindexKnowledgeBase(params: ReindexParams): Promise<KnowledgeRagIndexResult> {
  const running = reindexInFlight.get(params.db);
  if (running) {
    if (params.force && !running.force) {
      if (running.queuedForced) {
        running.queuedForced.params = params;
        return running.queuedForced.promise;
      }
      const queuedEntry: NonNullable<ReindexInFlightState["queuedForced"]> = {
        params,
        promise: Promise.resolve() as unknown as Promise<KnowledgeRagIndexResult>,
      };
      const nextPromise = running.promise
        .then(
          () => undefined,
          () => undefined,
        )
        .then(() => {
          const nextState: ReindexInFlightState = {
            promise: nextPromise,
            force: true,
          };
          reindexInFlight.set(params.db, nextState);
          return indexDocuments({ ...queuedEntry.params, force: true }).finally(() => {
            if (reindexInFlight.get(params.db) === nextState) {
              reindexInFlight.delete(params.db);
            }
          });
        });
      queuedEntry.promise = nextPromise;
      running.queuedForced = queuedEntry;
      return nextPromise;
    }
    return running.queuedForced ? running.queuedForced.promise : running.promise;
  }

  const state: ReindexInFlightState = {
    promise: Promise.resolve() as unknown as Promise<KnowledgeRagIndexResult>,
    force: Boolean(params.force),
  };
  const work = indexDocuments(params).finally(() => {
    if (reindexInFlight.get(params.db) === state && !state.queuedForced) {
      reindexInFlight.delete(params.db);
    }
  });
  state.promise = work;
  reindexInFlight.set(params.db, state);
  return work;
}

async function indexDocuments(params: ReindexParams): Promise<KnowledgeRagIndexResult> {
  const startedAt = Date.now();
  const { db, workspaceManager, force = false } = params;
  const scanLimit = Math.max(1, params.maxFilesPerScan ?? MAX_FILES_PER_SCAN);
  const config = db.getKnowledgeSyncConfig();
  const warnings: string[] = [];

  const discovered: DiscoveredFile[] = [];
  let truncated = false;
  let skippedOverflowFiles = 0;
  let skippedUnsupportedCount = 0;
  const skippedUnsupportedByExt: Record<string, number> = {};
  const mergeUnsupported = (byExt: Record<string, number>, count: number) => {
    skippedUnsupportedCount += count;
    for (const [ext, n] of Object.entries(byExt)) {
      skippedUnsupportedByExt[ext] = (skippedUnsupportedByExt[ext] ?? 0) + n;
    }
  };

  const obsidianConfiguredAndPresent = Boolean(
    config.obsidianVaultPath && (await exists(config.obsidianVaultPath)),
  );
  if (obsidianConfiguredAndPresent && config.obsidianVaultPath) {
    const obsRes = await discoverFilesInRoot({
      rootDir: config.obsidianVaultPath,
      sourceKind: "obsidian",
      sharedRoot: workspaceManager.sharedRoot,
      maxFiles: scanLimit,
    });
    discovered.push(...obsRes.files);
    if (obsRes.truncated) truncated = true;
    skippedOverflowFiles += obsRes.skippedOverflowFiles;
    mergeUnsupported(obsRes.skippedUnsupportedByExt, obsRes.skippedUnsupportedCount);
  }
  const sharedDocsDir = path.join(workspaceManager.sharedRoot, "Shared");
  const effectiveSharedRoot = (await exists(sharedDocsDir)) ? sharedDocsDir : workspaceManager.sharedRoot;
  const sharedRes = await discoverFilesInRoot({
    rootDir: effectiveSharedRoot,
    sourceKind: "shared",
    sharedRoot: workspaceManager.sharedRoot,
    maxFiles: Math.max(0, scanLimit - discovered.length),
  });
  discovered.push(...sharedRes.files);
  if (sharedRes.truncated) truncated = true;
  skippedOverflowFiles += sharedRes.skippedOverflowFiles;
  mergeUnsupported(sharedRes.skippedUnsupportedByExt, sharedRes.skippedUnsupportedCount);

  if (truncated) {
    warnings.push(
      `Partial scan: reached ${scanLimit}-file limit (${skippedOverflowFiles} additional file(s) deferred; existing index entries still present on disk were preserved).`,
    );
  }
  if (skippedUnsupportedCount > 0) {
    const extSummary = Object.entries(skippedUnsupportedByExt)
      .sort((a, b) => b[1] - a[1])
      .map(([ext, count]) => `${ext}: ${count}`)
      .join(", ");
    warnings.push(
      `Skipped ${skippedUnsupportedCount} Office/rich-document file(s) (${extSummary}) because only text, Markdown, code, CSV, and PDF are indexed. Convert to Markdown or PDF to make them searchable.`,
    );
  }

  // Deduplicate by resolved absolute path (e.g. if Obsidian vault sits inside Shared)
  const uniqueByPath = new Map<string, DiscoveredFile>();
  for (const item of discovered) {
    if (!uniqueByPath.has(item.absPath)) {
      uniqueByPath.set(item.absPath, item);
    }
  }

  const existingDocs = db.knowledgeRag.listDocuments();
  const existingByPath = new Map(existingDocs.map((d) => [d.filePath, d]));

  let indexedFiles = 0;
  let unchangedFiles = 0;
  let totalChunksIndexed = 0;
  let remoteChunksEmbedded = 0;
  const useRemoteEmbeddings = hasRemoteEmbeddingProvider(params.embeddingConfig);

  for (const file of uniqueByPath.values()) {
    await yieldToLoop();
    try {
      const buf = await readFile(file.absPath);
      const hash = sha256Buffer(buf);
      const prev = existingByPath.get(file.absPath);
      if (!force && prev && prev.contentSha256 === hash && prev.sourceKind === file.sourceKind) {
        unchangedFiles += 1;
        continue;
      }

      const extractedText =
        file.ext === ".pdf" ? await extractTextFromPdfFile(file.absPath, buf) : buf.toString("utf8");
      const textChunks = chunkDocumentText(extractedText, file.ext);
      if (textChunks.length === 0) {
        // Clear any stale chunks and record the empty/unreadable content hash so
        // subsequent incremental reindex runs do not repeatedly re-extract the same file.
        db.knowledgeRag.upsertDocumentWithChunks(
          {
            sourceKind: file.sourceKind,
            filePath: file.absPath,
            relativePath: file.relativePath,
            title: file.title,
            fileExt: file.ext,
            contentSha256: hash,
            byteSize: file.byteSize,
            mtimeIso: file.mtimeIso,
          },
          [],
        );
        unchangedFiles += 1;
        continue;
      }

      const chunkDrafts: KnowledgeChunkDraft[] = new Array(textChunks.length);
      if (useRemoteEmbeddings && remoteChunksEmbedded < MAX_REMOTE_EMBED_CHUNKS_PER_RUN) {
        for (let i = 0; i < textChunks.length; i += REMOTE_EMBED_CONCURRENCY) {
          const batch = textChunks.slice(i, i + REMOTE_EMBED_CONCURRENCY);
          await Promise.all(
            batch.map(async (ch, offset) => {
              const idx = i + offset;
              const composite = `${file.title}\n${ch.heading}\n${ch.content}`;
              if (remoteChunksEmbedded < MAX_REMOTE_EMBED_CHUNKS_PER_RUN) {
                remoteChunksEmbedded += 1;
                const vecRes = await generateEmbeddingVector(composite, params.embeddingConfig);
                chunkDrafts[idx] = {
                  chunkIndex: ch.chunkIndex,
                  heading: ch.heading,
                  content: ch.content,
                  lineStart: ch.lineStart,
                  lineEnd: ch.lineEnd,
                  embeddingProvider: vecRes.provider,
                  embeddingModel: vecRes.model,
                  vector: vecRes.vector,
                };
                return;
              }
              const vec = computeLocalSemanticVector(composite, LOCAL_EMBEDDING_DIMS);
              chunkDrafts[idx] = {
                chunkIndex: ch.chunkIndex,
                heading: ch.heading,
                content: ch.content,
                lineStart: ch.lineStart,
                lineEnd: ch.lineEnd,
                embeddingProvider: LOCAL_EMBEDDING_PROVIDER,
                embeddingModel: LOCAL_EMBEDDING_MODEL,
                vector: vec,
              };
            }),
          );
        }
      } else {
        for (let idx = 0; idx < textChunks.length; idx += 1) {
          const ch = textChunks[idx];
          if (!ch) continue;
          const composite = `${file.title}\n${ch.heading}\n${ch.content}`;
          const vec = computeLocalSemanticVector(composite, LOCAL_EMBEDDING_DIMS);
          chunkDrafts[idx] = {
            chunkIndex: ch.chunkIndex,
            heading: ch.heading,
            content: ch.content,
            lineStart: ch.lineStart,
            lineEnd: ch.lineEnd,
            embeddingProvider: LOCAL_EMBEDDING_PROVIDER,
            embeddingModel: LOCAL_EMBEDDING_MODEL,
            vector: vec,
          };
        }
      }

      db.knowledgeRag.upsertDocumentWithChunks(
        {
          sourceKind: file.sourceKind,
          filePath: file.absPath,
          relativePath: file.relativePath,
          title: file.title,
          fileExt: file.ext,
          contentSha256: hash,
          byteSize: file.byteSize,
          mtimeIso: file.mtimeIso,
        },
        chunkDrafts,
      );
      indexedFiles += 1;
      totalChunksIndexed += chunkDrafts.length;
    } catch (err) {
      warnings.push(`Skipped ${file.relativePath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Prune documents removed from disk (when scan is partial/truncated, never prune files that still exist on disk under active roots)
  const stalePaths: string[] = [];
  for (const doc of existingDocs) {
    if (uniqueByPath.has(doc.filePath)) continue;
    if (truncated) {
      const sourceRevoked =
        (doc.sourceKind === "obsidian" && !obsidianConfiguredAndPresent) ||
        (doc.sourceKind === "obsidian" &&
          config.obsidianVaultPath &&
          !isWithinDir(doc.filePath, config.obsidianVaultPath));
      const diskStat = sourceRevoked ? null : await fileStat(doc.filePath).catch(() => null);
      if (!sourceRevoked && diskStat?.isFile() && diskStat.size > 0) {
        continue;
      }
    }
    stalePaths.push(doc.filePath);
  }
  const removedFiles = db.knowledgeRag.deleteDocumentsByPaths(stalePaths);

  const status = getKnowledgeRagStatus({ db, workspaceManager });
  return {
    scannedFiles: uniqueByPath.size,
    indexedFiles,
    unchangedFiles,
    removedFiles,
    totalChunksIndexed,
    durationMs: Math.max(0, Date.now() - startedAt),
    truncated,
    skippedOverflowFiles,
    skippedUnsupportedCount,
    skippedUnsupportedByExt,
    warnings,
    status,
  };
}

export function getKnowledgeRagStatus(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
}): KnowledgeRagStatus {
  const config = params.db.getKnowledgeSyncConfig();
  return params.db.knowledgeRag.getStatus({
    obsidianConfigured: Boolean(config.obsidianVaultPath && existsSync(config.obsidianVaultPath)),
    sharedRoot: params.workspaceManager.sharedRoot,
  });
}

async function isIndexedDocumentFreshOnDisk(
  doc: { filePath: string; mtimeIso: string; byteSize: number } | undefined,
  fallbackFilePath: string,
): Promise<"fresh" | "changed" | "missing"> {
  const targetPath = doc?.filePath || fallbackFilePath;
  if (!targetPath) return "missing";
  try {
    const stat = await fileStat(targetPath);
    if (!stat.isFile()) return "missing";
    if (!doc) return "fresh";
    if (stat.size !== doc.byteSize || stat.mtime.toISOString() !== doc.mtimeIso) {
      return "changed";
    }
    return "fresh";
  } catch {
    return "missing";
  }
}

export interface KnowledgeSearchDiagnostics {
  autoIndex: boolean;
  reindexed: boolean;
  sourceFilter: KnowledgeSourceKind | "all";
  obsidianConfigured: boolean;
  obsidianVaultExists: boolean;
  totalIndexedDocuments: number;
  indexedDocumentsInScope: number;
  indexedBySource: Record<string, number>;
  lastIndexedAt: string | null;
  indexAgeSeconds: number | null;
  staleDocumentCount: number;
  missingDocumentCount: number;
  unindexedFileCount: number;
  movedDocumentCount: number;
  filteredOutStaleHitCount: number;
  localScanPerformed: boolean;
  localScanHitCount: number;
  embeddingProvider: string;
  remoteEmbeddingConfigured: boolean;
  status: "ok" | "empty" | "stale_index" | "unindexed_sources" | "unconfigured";
  hint?: string;
}

export interface KnowledgeLocalScanHit {
  sourceKind: KnowledgeSourceKind;
  filePath: string;
  relativePath: string;
  title: string;
  lineStart: number;
  lineEnd: number;
  excerpt: string;
  citation: string;
}

export interface KnowledgeSearchWithDiagnosticsResult {
  hits: KnowledgeSearchHit[];
  localScanHits: KnowledgeLocalScanHit[];
  diagnostics: KnowledgeSearchDiagnostics;
}

const MAX_LOCAL_SCAN_FILES = 200;
const MAX_LOCAL_SCAN_BYTES = 256 * 1024;
const MAX_MOVE_HASH_FILES = 50;

async function discoverScopedKnowledgeFiles(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  sourceKind?: KnowledgeSourceKind;
}): Promise<DiscoveredFile[]> {
  const config = params.db.getKnowledgeSyncConfig();
  const files: DiscoveredFile[] = [];

  if (
    (!params.sourceKind || params.sourceKind === "obsidian") &&
    config.obsidianVaultPath &&
    (await exists(config.obsidianVaultPath))
  ) {
    const obsRes = await discoverFilesInRoot({
      rootDir: config.obsidianVaultPath,
      sourceKind: "obsidian",
      sharedRoot: params.workspaceManager.sharedRoot,
      maxFiles: MAX_FILES_PER_SCAN,
    });
    files.push(...obsRes.files);
  }

  if (!params.sourceKind || params.sourceKind === "shared") {
    const sharedDocsDir = path.join(params.workspaceManager.sharedRoot, "Shared");
    const effectiveSharedRoot = (await exists(sharedDocsDir))
      ? sharedDocsDir
      : params.workspaceManager.sharedRoot;
    const sharedRes = await discoverFilesInRoot({
      rootDir: effectiveSharedRoot,
      sourceKind: "shared",
      sharedRoot: params.workspaceManager.sharedRoot,
      maxFiles: MAX_FILES_PER_SCAN,
    });
    files.push(...sharedRes.files);
  }

  return files;
}

function queryTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^\p{L}\p{N}_-]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
}

async function scanAllowedFilesForQuery(params: {
  files: readonly DiscoveredFile[];
  query: string;
  limit: number;
}): Promise<KnowledgeLocalScanHit[]> {
  const tokens = queryTokens(params.query);
  const needle = params.query.trim().toLowerCase();
  if (!needle) return [];
  const hits: KnowledgeLocalScanHit[] = [];
  let scanned = 0;
  for (const file of params.files) {
    if (scanned >= MAX_LOCAL_SCAN_FILES || hits.length >= params.limit) break;
    if (!INDEXABLE_TEXT_EXTS.has(file.ext)) continue;
    scanned += 1;
    try {
      const buf = await readFile(file.absPath);
      const text = buf.subarray(0, MAX_LOCAL_SCAN_BYTES).toString("utf8");
      const lower = text.toLowerCase();
      const matched =
        lower.includes(needle) || (tokens.length > 0 && tokens.every((token) => lower.includes(token)));
      if (!matched) continue;
      const lines = text.split(/\r?\n/);
      let lineStart = 1;
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]?.toLowerCase() ?? "";
        if (line.includes(needle) || tokens.some((token) => line.includes(token))) {
          lineStart = i + 1;
          break;
        }
      }
      const excerpt = (lines[lineStart - 1] ?? text).slice(0, 700);
      hits.push({
        sourceKind: file.sourceKind,
        filePath: file.absPath,
        relativePath: file.relativePath,
        title: file.title,
        lineStart,
        lineEnd: lineStart,
        excerpt,
        citation: `[${file.relativePath}:L${lineStart}-L${lineStart}]`,
      });
    } catch {
      // Skip unreadable files during the read-only fallback scan.
    }
  }
  return hits;
}

async function countMovedDocuments(params: {
  missingDocs: ReadonlyArray<{ contentSha256: string }>;
  unindexedFiles: readonly DiscoveredFile[];
}): Promise<number> {
  if (params.missingDocs.length === 0 || params.unindexedFiles.length === 0) return 0;
  const missingHashes = new Set(params.missingDocs.map((doc) => doc.contentSha256).filter(Boolean));
  if (missingHashes.size === 0) return 0;
  let moved = 0;
  let hashed = 0;
  for (const file of params.unindexedFiles) {
    if (hashed >= MAX_MOVE_HASH_FILES) break;
    hashed += 1;
    try {
      const hash = sha256Buffer(await readFile(file.absPath));
      if (missingHashes.has(hash)) {
        moved += 1;
        missingHashes.delete(hash);
      }
    } catch {
      // Ignore unreadable candidates.
    }
  }
  return moved;
}

/**
 * Hybrid RAG search over indexed Obsidian + `Shared/` documents combining SQLite FTS5 BM25
 * and Cosine Vector Similarity via Reciprocal Rank Fusion (RRF), returning both cited hits
 * and read-only index freshness/coverage diagnostics without mutating existing indexes when
 * `autoIndex` is false.
 */
export async function searchKnowledgeBaseWithDiagnostics(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  query: string;
  limit?: number;
  sourceKind?: KnowledgeSourceKind;
  autoIndex?: boolean;
  embeddingConfig?: EmbeddingProviderConfig;
}): Promise<KnowledgeSearchWithDiagnosticsResult> {
  const query = params.query.trim();
  const limit = Math.max(1, Math.min(30, Math.floor(params.limit ?? 8)));
  const autoIndex = params.autoIndex !== false;
  const sourceFilter: KnowledgeSourceKind | "all" = params.sourceKind ?? "all";
  const config = params.db.getKnowledgeSyncConfig();
  const obsidianConfigured = Boolean(config.obsidianVaultPath?.trim());
  const obsidianVaultExists = Boolean(config.obsidianVaultPath && (await exists(config.obsidianVaultPath)));

  const buildEmptyDiagnostics = (
    overrides?: Partial<KnowledgeSearchDiagnostics>,
  ): KnowledgeSearchDiagnostics => {
    const ragStatus = getKnowledgeRagStatus({
      db: params.db,
      workspaceManager: params.workspaceManager,
    });
    const lastMs = ragStatus.lastIndexedAt ? Date.parse(ragStatus.lastIndexedAt) : Number.NaN;
    const indexAgeSeconds = Number.isFinite(lastMs)
      ? Math.max(0, Math.round((Date.now() - lastMs) / 1000))
      : null;
    const indexedDocumentsInScope = params.sourceKind
      ? Number(ragStatus.bySource[params.sourceKind] ?? 0)
      : ragStatus.totalDocuments;
    return {
      autoIndex,
      reindexed: false,
      sourceFilter,
      obsidianConfigured,
      obsidianVaultExists,
      totalIndexedDocuments: ragStatus.totalDocuments,
      indexedDocumentsInScope,
      indexedBySource: ragStatus.bySource,
      lastIndexedAt: ragStatus.lastIndexedAt,
      indexAgeSeconds,
      staleDocumentCount: 0,
      missingDocumentCount: 0,
      unindexedFileCount: 0,
      movedDocumentCount: 0,
      filteredOutStaleHitCount: 0,
      localScanPerformed: false,
      localScanHitCount: 0,
      embeddingProvider: params.embeddingConfig?.preferredProvider ?? LOCAL_EMBEDDING_PROVIDER,
      remoteEmbeddingConfigured: hasRemoteEmbeddingProvider(params.embeddingConfig),
      status: "empty",
      ...overrides,
    };
  };

  if (!query) {
    return { hits: [], localScanHits: [], diagnostics: buildEmptyDiagnostics() };
  }

  let reindexedThisCall = false;
  if (autoIndex) {
    const status = getKnowledgeRagStatus({
      db: params.db,
      workspaceManager: params.workspaceManager,
    });
    const lastMs = status.lastIndexedAt ? Date.parse(status.lastIndexedAt) : 0;
    const isStale = status.totalDocuments === 0 || !Number.isFinite(lastMs) || Date.now() - lastMs > 30_000;
    if (isStale) {
      await reindexKnowledgeBase({
        db: params.db,
        workspaceManager: params.workspaceManager,
        embeddingConfig: params.embeddingConfig,
      });
      reindexedThisCall = true;
    }
  }

  const runQueryPass = async (
    allowReindexOnDrift: boolean,
  ): Promise<{
    hits: KnowledgeSearchHit[];
    staleDocumentCount: number;
    missingDocumentCount: number;
    filteredOutStaleHitCount: number;
    indexedPaths: Set<string>;
    docs: ReturnType<SapBotDatabase["knowledgeRag"]["listDocuments"]>;
    freshnessCache: Map<string, "fresh" | "changed" | "missing">;
  }> => {
    const docs = params.db.knowledgeRag.listDocuments(params.sourceKind);
    const docById = new Map(docs.map((d) => [d.id, d]));
    const indexedPaths = new Set(docs.map((d) => d.filePath));

    // 1. FTS5 BM25 retrieval
    const ftsHits = params.db.knowledgeRag.searchChunksFts(query, {
      limit: Math.min(60, limit * 4),
      sourceKind: params.sourceKind,
    });
    const bm25ScoreById = new Map<string, number>();
    const bm25Ranks = ftsHits.map((h, idx) => {
      bm25ScoreById.set(h.id, h.bm25Score);
      return { id: h.id, rank: idx + 1 };
    });

    // 2. Vector Cosine retrieval — use real neural embeddings when chunks are indexed with a remote provider
    const allChunks = params.db.knowledgeRag.listAllChunks({
      sourceKind: params.sourceKind,
      limit: 2000,
    });
    const chunkById = new Map(allChunks.map((c) => [c.id, c]));
    for (const h of ftsHits) {
      if (!chunkById.has(h.id)) chunkById.set(h.id, h);
    }

    const hasRemoteIndexedChunks = Array.from(chunkById.values()).some(
      (c) => c.embeddingProvider !== LOCAL_EMBEDDING_PROVIDER && c.vector.length > 0,
    );
    const queryVecRes =
      hasRemoteIndexedChunks && hasRemoteEmbeddingProvider(params.embeddingConfig)
        ? await generateEmbeddingVector(query, params.embeddingConfig)
        : {
            provider: LOCAL_EMBEDDING_PROVIDER,
            model: LOCAL_EMBEDDING_MODEL,
            dimensions: LOCAL_EMBEDDING_DIMS,
            vector: computeLocalSemanticVector(query, LOCAL_EMBEDDING_DIMS),
          };
    const localQueryVec =
      queryVecRes.provider === LOCAL_EMBEDDING_PROVIDER
        ? queryVecRes.vector
        : computeLocalSemanticVector(query, LOCAL_EMBEDDING_DIMS);

    const vectorScored: Array<{ id: string; sim: number }> = [];
    for (const ch of chunkById.values()) {
      let sim = 0;
      if (
        ch.embeddingProvider === queryVecRes.provider &&
        ch.embeddingModel === queryVecRes.model &&
        ch.vector.length === queryVecRes.vector.length
      ) {
        sim = cosineSimilarity(queryVecRes.vector, ch.vector);
      } else if (
        ch.embeddingProvider === LOCAL_EMBEDDING_PROVIDER &&
        ch.vector.length === localQueryVec.length
      ) {
        sim = cosineSimilarity(localQueryVec, ch.vector);
      } else {
        const localFallback = computeLocalSemanticVector(
          `${ch.title}\n${ch.heading}\n${ch.content}`,
          LOCAL_EMBEDDING_DIMS,
        );
        sim = cosineSimilarity(localQueryVec, localFallback);
      }
      if (sim >= 0.14) {
        vectorScored.push({ id: ch.id, sim });
      }
    }
    vectorScored.sort((a, b) => b.sim - a.sim);

    const vectorScoreById = new Map<string, number>();
    const vectorRanks = vectorScored.slice(0, Math.min(60, limit * 4)).map((entry, idx) => {
      vectorScoreById.set(entry.id, Math.round(entry.sim * 1000) / 1000);
      return { id: entry.id, rank: idx + 1 };
    });

    // 3. Reciprocal Rank Fusion (RRF)
    const rrfScores = reciprocalRankFusion(
      [
        { weight: 1.0, items: bm25Ranks },
        { weight: 1.05, items: vectorRanks },
      ],
      60,
    );

    const ranked = Array.from(rrfScores.entries())
      .map(([id, score]) => ({ id, score: Math.round(score * 10_000) / 10_000 }))
      .sort((a, b) => b.score - a.score);

    // Verify source file existence & version (mtime + size) before returning citations.
    // Also detect newly modified/deleted indexed docs even if the new content hasn't been indexed yet.
    const freshnessCache = new Map<string, "fresh" | "changed" | "missing">();
    let staleDocumentCount = 0;
    let missingDocumentCount = 0;
    for (const doc of docs) {
      const state = await isIndexedDocumentFreshOnDisk(doc, doc.filePath);
      freshnessCache.set(doc.id, state);
      if (state === "changed") staleDocumentCount += 1;
      else if (state === "missing") missingDocumentCount += 1;
    }

    if ((staleDocumentCount > 0 || missingDocumentCount > 0) && allowReindexOnDrift) {
      await reindexKnowledgeBase({
        db: params.db,
        workspaceManager: params.workspaceManager,
        embeddingConfig: params.embeddingConfig,
      });
      reindexedThisCall = true;
      return runQueryPass(false);
    }

    const out: KnowledgeSearchHit[] = [];
    let filteredOutStaleHitCount = 0;
    for (const item of ranked) {
      const ch = chunkById.get(item.id);
      if (!ch) continue;
      const doc = docById.get(ch.documentId);
      let state = freshnessCache.get(ch.documentId);
      if (!state) {
        state = await isIndexedDocumentFreshOnDisk(doc, ch.filePath);
        freshnessCache.set(ch.documentId, state);
      }
      if (state !== "fresh") {
        filteredOutStaleHitCount += 1;
        continue;
      }

      const hasBm25 = bm25ScoreById.has(ch.id);
      const hasVec = vectorScoreById.has(ch.id);
      const citation = `[${ch.relativePath}:L${ch.lineStart}-L${ch.lineEnd}]`;
      out.push({
        chunkId: ch.id,
        documentId: ch.documentId,
        sourceKind: ch.sourceKind,
        filePath: ch.filePath,
        relativePath: ch.relativePath,
        title: ch.title,
        heading: ch.heading,
        lineStart: ch.lineStart,
        lineEnd: ch.lineEnd,
        excerpt: ch.content.slice(0, 700),
        citation,
        score: item.score,
        searchMode: hasBm25 && hasVec ? "hybrid" : hasVec ? "vector" : "bm25",
        ...(hasBm25 ? { bm25Score: bm25ScoreById.get(ch.id) } : {}),
        ...(hasVec ? { vectorScore: vectorScoreById.get(ch.id) } : {}),
      });
      if (out.length >= limit) break;
    }

    return {
      hits: out,
      staleDocumentCount,
      missingDocumentCount,
      filteredOutStaleHitCount,
      indexedPaths,
      docs,
      freshnessCache,
    };
  };

  const pass = await runQueryPass(autoIndex && !reindexedThisCall);
  const discoveredFiles = await discoverScopedKnowledgeFiles({
    db: params.db,
    workspaceManager: params.workspaceManager,
    sourceKind: params.sourceKind,
  });
  const unindexedFiles = discoveredFiles.filter((file) => !pass.indexedPaths.has(file.absPath));
  const unindexedFileCount = unindexedFiles.length;
  const missingDocs = pass.docs.filter((doc) => pass.freshnessCache.get(doc.id) === "missing");
  const movedDocumentCount = await countMovedDocuments({
    missingDocs,
    unindexedFiles,
  });

  let status: KnowledgeSearchDiagnostics["status"];
  let hint: string | undefined;

  if (params.sourceKind === "obsidian" && (!obsidianConfigured || !obsidianVaultExists)) {
    status = "unconfigured";
    hint = !obsidianConfigured
      ? "Obsidian vault path is not configured in Knowledge Sync settings."
      : "Configured Obsidian vault directory does not exist on disk.";
  } else if (pass.hits.length > 0) {
    status = "ok";
    if (pass.staleDocumentCount > 0 || pass.missingDocumentCount > 0 || unindexedFileCount > 0) {
      hint = `Some files in scope are out of sync with the index (${pass.staleDocumentCount} modified, ${pass.missingDocumentCount} missing, ${unindexedFileCount} unindexed, ${movedDocumentCount} possibly moved). Re-run with autoIndex=true or reindex after verifying embedding settings.`;
    }
  } else if (
    pass.staleDocumentCount > 0 ||
    pass.missingDocumentCount > 0 ||
    pass.filteredOutStaleHitCount > 0
  ) {
    status = "stale_index";
    hint = `Index drift detected (${pass.staleDocumentCount} modified, ${pass.missingDocumentCount} missing, ${movedDocumentCount} possibly moved, ${pass.filteredOutStaleHitCount} matched hit(s) filtered out) while autoIndex=${String(autoIndex)}. Re-run with autoIndex=true or reindex after verifying embedding settings.`;
  } else if (unindexedFileCount > 0) {
    status = "unindexed_sources";
    hint = `Found ${unindexedFileCount} indexable file(s) on disk not yet in the index while autoIndex=${String(autoIndex)}. Re-run with autoIndex=true or reindex after verifying embedding settings.`;
  } else {
    status = "empty";
  }

  let localScanHits: KnowledgeLocalScanHit[] = [];
  const shouldScanDisk =
    !autoIndex &&
    status !== "unconfigured" &&
    (status === "stale_index" || status === "unindexed_sources" || pass.hits.length === 0);
  if (shouldScanDisk) {
    localScanHits = await scanAllowedFilesForQuery({
      files: discoveredFiles,
      query,
      limit,
    });
    if (localScanHits.length > 0 && pass.hits.length === 0) {
      hint = `${hint ? `${hint} ` : ""}Read-only local scan found ${localScanHits.length} on-disk match(es). The term exists in allowed documents, but the index is not current. Do not conclude the documents lack this content.`;
    } else if (localScanHits.length === 0 && (status === "stale_index" || status === "unindexed_sources")) {
      hint = `${hint ? `${hint} ` : ""}Read-only local scan found no on-disk matches for this query.`;
    }
  }

  return {
    hits: pass.hits,
    localScanHits,
    diagnostics: buildEmptyDiagnostics({
      reindexed: reindexedThisCall,
      staleDocumentCount: pass.staleDocumentCount,
      missingDocumentCount: pass.missingDocumentCount,
      unindexedFileCount,
      movedDocumentCount,
      filteredOutStaleHitCount: pass.filteredOutStaleHitCount,
      localScanPerformed: shouldScanDisk,
      localScanHitCount: localScanHits.length,
      status,
      ...(hint ? { hint } : {}),
    }),
  };
}

/**
 * Hybrid RAG search over indexed Obsidian + `Shared/` documents combining SQLite FTS5 BM25
 * and Cosine Vector Similarity via Reciprocal Rank Fusion (RRF), returning exact file & line citations.
 */
export async function searchKnowledgeBase(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  query: string;
  limit?: number;
  sourceKind?: KnowledgeSourceKind;
  autoIndex?: boolean;
  embeddingConfig?: EmbeddingProviderConfig;
}): Promise<KnowledgeSearchHit[]> {
  const result = await searchKnowledgeBaseWithDiagnostics(params);
  return result.hits;
}
