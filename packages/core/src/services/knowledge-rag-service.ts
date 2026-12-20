import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import type {
  KnowledgeRagIndexResult,
  KnowledgeRagStatus,
  KnowledgeSearchHit,
  KnowledgeSourceKind,
} from "@sapbot/contracts";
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
  "Data",
  "Agents",
  "Skills",
]);

const SECRET_FILENAME_PATTERN =
  /^(?:\.env(?:\..+)?|\.vault-key|id_rsa.*|id_ed25519.*|.*\.(?:pem|key|p12|pfx|jks))$/i;
const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB cap per file
const MAX_FILES_PER_SCAN = 1000;
const MAX_CHUNKS_PER_FILE = 120;
const TARGET_CHUNK_CHARS = 1000;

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
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function extractPdfStringsFromStream(streamText: string): string[] {
  const parts: string[] = [];
  // Extract Tj literal strings: (Hello world) Tj
  const tjRegex = /\(((?:\\.|[^\\)]){1,500})\)\s*Tj/g;
  for (const match of streamText.matchAll(tjRegex)) {
    const decoded = unescapePdfString(match[1] ?? "").trim();
    if (decoded) parts.push(decoded);
  }
  // Extract TJ arrays: [(Hello) -20 ( world)] TJ
  const tjArrRegex = /\[([\s\S]{1,4000}?)\]\s*TJ/g;
  for (const match of streamText.matchAll(tjArrRegex)) {
    const inner = match[1] ?? "";
    const segs: string[] = [];
    for (const sMatch of inner.matchAll(/\(((?:\\.|[^\\)]){1,300})\)/g)) {
      const seg = unescapePdfString(sMatch[1] ?? "");
      if (seg) segs.push(seg);
    }
    const joined = segs.join("").trim();
    if (joined) parts.push(joined);
  }
  return parts;
}

/**
 * Extracts readable text from a PDF file using `pdftotext` when installed on the host,
 * with a built-in zero-dependency pure-TS PDF stream & FlateDecode extractor fallback.
 */
export function extractTextFromPdfFile(filePath: string, rawBuffer?: Buffer): string {
  try {
    const out = execFileSync("pdftotext", ["-layout", filePath, "-"], {
      timeout: 8_000,
      maxBuffer: 4 * 1024 * 1024,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    if (out.trim().length > 0) {
      return out.trim();
    }
  } catch {
    // pdftotext unavailable or unreadable — use pure-TS fallback
  }

  const buf = rawBuffer ?? readFileSync(filePath);
  const latin = buf.toString("latin1");
  const chunks: string[] = [];

  // 1. Direct uncompressed content streams
  chunks.push(...extractPdfStringsFromStream(latin));

  // 2. FlateDecode compressed streams
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let streamCount = 0;
  for (const match of latin.matchAll(streamRegex)) {
    streamCount += 1;
    if (streamCount > 80) break;
    const body = match[1];
    if (!body || body.length < 4 || body.length > 512 * 1024) continue;
    try {
      const inflated = inflateSync(Buffer.from(body, "latin1")).toString("latin1");
      chunks.push(...extractPdfStringsFromStream(inflated));
    } catch {
      // Non-deflate or image stream — skip safely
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
    .join("");

  return cleaned.replace(/[ \t]{2,}/g, " ").trim();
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

function discoverFilesInRoot(params: {
  rootDir: string;
  sourceKind: KnowledgeSourceKind;
  sharedRoot: string;
  maxFiles: number;
}): DiscoveredFile[] {
  const { rootDir, sourceKind, sharedRoot, maxFiles } = params;
  if (!existsSync(rootDir)) return [];

  const out: DiscoveredFile[] = [];
  const walk = (dir: string) => {
    if (out.length >= maxFiles) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= maxFiles) break;
      if (entry.isSymbolicLink()) continue;
      const name = String(entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIR_NAMES.has(name) || name.startsWith(".")) continue;
        walk(path.join(dir, name));
        continue;
      }
      if (!entry.isFile()) continue;
      if (SECRET_FILENAME_PATTERN.test(name)) continue;

      const ext = path.extname(name).toLowerCase();
      if (ext !== ".pdf" && !INDEXABLE_TEXT_EXTS.has(ext)) continue;

      const absPath = path.resolve(dir, name);
      if (
        isProtectedSapBotSystemFile(absPath, sharedRoot) ||
        isProtectedInternalPath(absPath, sharedRoot) ||
        isWithinDir(absPath, path.join(sharedRoot, "Data"))
      ) {
        continue;
      }

      try {
        const st = statSync(absPath);
        if (st.size <= 0 || st.size > MAX_FILE_BYTES) continue;
        const rel = path.relative(rootDir, absPath).replaceAll("\\", "/");
        if (rel.includes(".conflict-")) continue;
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

  walk(rootDir);
  return out;
}

function sha256Buffer(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Incrementally indexes Obsidian Vault + `Shared/` documents (Markdown, text, CSV, code, PDF)
 * using SHA-256 change detection so unchanged files are skipped in milliseconds.
 */
export async function reindexKnowledgeBase(params: {
  db: SapBotDatabase;
  workspaceManager: WorkspaceManager;
  force?: boolean;
  embeddingConfig?: EmbeddingProviderConfig;
}): Promise<KnowledgeRagIndexResult> {
  const startedAt = Date.now();
  const { db, workspaceManager, force = false } = params;
  const config = db.getKnowledgeSyncConfig();
  const warnings: string[] = [];

  const discovered: DiscoveredFile[] = [];
  if (config.obsidianVaultPath && existsSync(config.obsidianVaultPath)) {
    discovered.push(
      ...discoverFilesInRoot({
        rootDir: config.obsidianVaultPath,
        sourceKind: "obsidian",
        sharedRoot: workspaceManager.sharedRoot,
        maxFiles: MAX_FILES_PER_SCAN,
      }),
    );
  }
  const sharedDocsDir = path.join(workspaceManager.sharedRoot, "Shared");
  const effectiveSharedRoot = existsSync(sharedDocsDir) ? sharedDocsDir : workspaceManager.sharedRoot;
  discovered.push(
    ...discoverFilesInRoot({
      rootDir: effectiveSharedRoot,
      sourceKind: "shared",
      sharedRoot: workspaceManager.sharedRoot,
      maxFiles: Math.max(0, MAX_FILES_PER_SCAN - discovered.length),
    }),
  );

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

  for (const file of uniqueByPath.values()) {
    try {
      const buf = readFileSync(file.absPath);
      const hash = sha256Buffer(buf);
      const prev = existingByPath.get(file.absPath);
      if (!force && prev && prev.contentSha256 === hash && prev.sourceKind === file.sourceKind) {
        unchangedFiles += 1;
        continue;
      }

      const extractedText =
        file.ext === ".pdf" ? extractTextFromPdfFile(file.absPath, buf) : buf.toString("utf8");
      const textChunks = chunkDocumentText(extractedText, file.ext);
      if (textChunks.length === 0) {
        unchangedFiles += 1;
        continue;
      }

      const chunkDrafts: KnowledgeChunkDraft[] = textChunks.map((ch) => {
        const composite = `${file.title}\n${ch.heading}\n${ch.content}`;
        const vec = computeLocalSemanticVector(composite, LOCAL_EMBEDDING_DIMS);
        return {
          chunkIndex: ch.chunkIndex,
          heading: ch.heading,
          content: ch.content,
          lineStart: ch.lineStart,
          lineEnd: ch.lineEnd,
          embeddingProvider: LOCAL_EMBEDDING_PROVIDER,
          embeddingModel: LOCAL_EMBEDDING_MODEL,
          vector: vec,
        };
      });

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

  // Prune documents removed from disk
  const stalePaths: string[] = [];
  for (const doc of existingDocs) {
    if (!uniqueByPath.has(doc.filePath)) {
      stalePaths.push(doc.filePath);
    }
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
  const query = params.query.trim();
  const limit = Math.max(1, Math.min(30, Math.floor(params.limit ?? 8)));
  if (!query) return [];

  if (params.autoIndex !== false) {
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
    }
  }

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

  // 2. Vector Cosine retrieval
  const queryVecRes = await generateEmbeddingVector(query, {
    ...params.embeddingConfig,
    preferredProvider: "local",
  });
  const localQueryVec = queryVecRes.vector;

  const allChunks = params.db.knowledgeRag.listAllChunks({
    sourceKind: params.sourceKind,
    limit: 2000,
  });
  const chunkById = new Map(allChunks.map((c) => [c.id, c]));
  for (const h of ftsHits) {
    if (!chunkById.has(h.id)) chunkById.set(h.id, h);
  }

  const vectorScored: Array<{ id: string; sim: number }> = [];
  for (const ch of chunkById.values()) {
    const vec =
      ch.vector.length === localQueryVec.length
        ? ch.vector
        : computeLocalSemanticVector(`${ch.title}\n${ch.heading}\n${ch.content}`, LOCAL_EMBEDDING_DIMS);
    const sim = cosineSimilarity(localQueryVec, vec);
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

  const out: KnowledgeSearchHit[] = [];
  for (const item of ranked) {
    const ch = chunkById.get(item.id);
    if (!ch) continue;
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

  return out;
}
