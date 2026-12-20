import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { KnowledgeRagStatus, KnowledgeSourceKind } from "@sapbot/contracts";
import { buildSafeFtsQuery, nowIso, parseJsonArray } from "./row-mappers.js";

export interface KnowledgeDocumentRecord {
  id: string;
  sourceKind: KnowledgeSourceKind;
  filePath: string;
  relativePath: string;
  title: string;
  fileExt: string;
  contentSha256: string;
  byteSize: number;
  chunkCount: number;
  indexedAt: string;
  mtimeIso: string;
}

export interface KnowledgeChunkRecord {
  id: string;
  documentId: string;
  sourceKind: KnowledgeSourceKind;
  filePath: string;
  relativePath: string;
  title: string;
  chunkIndex: number;
  heading: string;
  content: string;
  lineStart: number;
  lineEnd: number;
  embeddingProvider: string;
  embeddingModel: string;
  vector: number[];
  createdAt: string;
}

export interface KnowledgeChunkDraft {
  chunkIndex: number;
  heading: string;
  content: string;
  lineStart: number;
  lineEnd: number;
  embeddingProvider: string;
  embeddingModel: string;
  vector: number[];
}

interface KnowledgeDocRow {
  id: string;
  source_kind: string;
  file_path: string;
  relative_path: string;
  title: string;
  file_ext: string;
  content_sha256: string;
  byte_size: number;
  chunk_count: number;
  indexed_at: string;
  mtime_iso: string;
}

interface KnowledgeChunkJoinedRow {
  id: string;
  document_id: string;
  source_kind: string;
  file_path: string;
  relative_path: string;
  title: string;
  chunk_index: number;
  heading: string;
  content: string;
  line_start: number;
  line_end: number;
  embedding_provider: string;
  embedding_model: string;
  vector_json: string;
  created_at: string;
  rank_score?: number;
}

function normalizeSourceKind(raw: string): KnowledgeSourceKind {
  if (raw === "obsidian" || raw === "workspace") return raw;
  return "shared";
}

function mapChunkJoinedRow(row: KnowledgeChunkJoinedRow): KnowledgeChunkRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    sourceKind: normalizeSourceKind(row.source_kind),
    filePath: row.file_path,
    relativePath: row.relative_path,
    title: row.title,
    chunkIndex: row.chunk_index,
    heading: row.heading ?? "",
    content: row.content,
    lineStart: Math.max(1, row.line_start || 1),
    lineEnd: Math.max(1, row.line_end || row.line_start || 1),
    embeddingProvider: row.embedding_provider,
    embeddingModel: row.embedding_model,
    vector: parseJsonArray<number>(row.vector_json).filter(
      (v) => typeof v === "number" && Number.isFinite(v),
    ),
    createdAt: row.created_at,
  };
}

export class KnowledgeRagStore {
  readonly #db: DatabaseSync;
  readonly #withTransaction: <T>(fn: () => T) => T;

  constructor(db: DatabaseSync, withTransaction: <T>(fn: () => T) => T) {
    this.#db = db;
    this.#withTransaction = withTransaction;
  }

  listDocuments(sourceKind?: KnowledgeSourceKind): KnowledgeDocumentRecord[] {
    const rows = (sourceKind
      ? this.#db
          .prepare("SELECT * FROM knowledge_documents WHERE source_kind = ? ORDER BY indexed_at DESC")
          .all(sourceKind)
      : this.#db
          .prepare("SELECT * FROM knowledge_documents ORDER BY indexed_at DESC")
          .all()) as unknown as KnowledgeDocRow[];

    return rows.map((r) => ({
      id: r.id,
      sourceKind: normalizeSourceKind(r.source_kind),
      filePath: r.file_path,
      relativePath: r.relative_path,
      title: r.title,
      fileExt: r.file_ext,
      contentSha256: r.content_sha256,
      byteSize: r.byte_size,
      chunkCount: r.chunk_count,
      indexedAt: r.indexed_at,
      mtimeIso: r.mtime_iso,
    }));
  }

  upsertDocumentWithChunks(
    doc: Omit<KnowledgeDocumentRecord, "id" | "chunkCount" | "indexedAt">,
    chunks: readonly KnowledgeChunkDraft[],
  ): string {
    const now = nowIso();
    let docId: string = randomUUID();

    this.#withTransaction(() => {
      const existing = this.#db
        .prepare("SELECT id FROM knowledge_documents WHERE file_path = ?")
        .get(doc.filePath) as { id?: string } | undefined;

      if (existing?.id) {
        docId = existing.id;
        this.#db.prepare("DELETE FROM knowledge_chunks WHERE document_id = ?").run(docId);
        this.#db
          .prepare(
            `UPDATE knowledge_documents
             SET source_kind = ?,
                 relative_path = ?,
                 title = ?,
                 file_ext = ?,
                 content_sha256 = ?,
                 byte_size = ?,
                 chunk_count = ?,
                 indexed_at = ?,
                 mtime_iso = ?
             WHERE id = ?`,
          )
          .run(
            doc.sourceKind,
            doc.relativePath,
            doc.title,
            doc.fileExt,
            doc.contentSha256,
            doc.byteSize,
            chunks.length,
            now,
            doc.mtimeIso,
            docId,
          );
      } else {
        this.#db
          .prepare(
            `INSERT INTO knowledge_documents (
               id, source_kind, file_path, relative_path, title, file_ext,
               content_sha256, byte_size, chunk_count, indexed_at, mtime_iso
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            docId,
            doc.sourceKind,
            doc.filePath,
            doc.relativePath,
            doc.title,
            doc.fileExt,
            doc.contentSha256,
            doc.byteSize,
            chunks.length,
            now,
            doc.mtimeIso,
          );
      }

      const insertChunk = this.#db.prepare(
        `INSERT INTO knowledge_chunks (
           id, document_id, chunk_index, heading, content, line_start, line_end,
           embedding_provider, embedding_model, vector_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const ch of chunks) {
        insertChunk.run(
          randomUUID(),
          docId,
          ch.chunkIndex,
          ch.heading,
          ch.content,
          ch.lineStart,
          ch.lineEnd,
          ch.embeddingProvider,
          ch.embeddingModel,
          JSON.stringify(ch.vector),
          now,
        );
      }
    });

    return docId;
  }

  deleteDocumentsByPaths(filePaths: readonly string[]): number {
    if (filePaths.length === 0) return 0;
    let deleted = 0;
    this.#withTransaction(() => {
      const del = this.#db.prepare("DELETE FROM knowledge_documents WHERE file_path = ?");
      for (const fp of filePaths) {
        deleted += Number(del.run(fp).changes ?? 0);
      }
    });
    return deleted;
  }

  getStatus(options: { obsidianConfigured: boolean; sharedRoot: string }): KnowledgeRagStatus {
    const totals = this.#db
      .prepare(
        `SELECT
           COUNT(*) AS doc_count,
           COALESCE(SUM(chunk_count), 0) AS chunk_count,
           MAX(indexed_at) AS last_indexed_at
         FROM knowledge_documents`,
      )
      .get() as { doc_count?: number; chunk_count?: number; last_indexed_at?: string | null } | undefined;

    const bySourceRows = this.#db
      .prepare("SELECT source_kind, COUNT(*) AS cnt FROM knowledge_documents GROUP BY source_kind")
      .all() as Array<{ source_kind: string; cnt: number }>;

    const bySource: Record<string, number> = {};
    for (const r of bySourceRows) {
      bySource[r.source_kind] = Number(r.cnt ?? 0);
    }

    return {
      totalDocuments: Number(totals?.doc_count ?? 0),
      totalChunks: Number(totals?.chunk_count ?? 0),
      bySource,
      lastIndexedAt: totals?.last_indexed_at ?? null,
      obsidianConfigured: options.obsidianConfigured,
      sharedRoot: options.sharedRoot,
    };
  }

  searchChunksFts(
    query: string,
    options?: { limit?: number; sourceKind?: KnowledgeSourceKind },
  ): Array<KnowledgeChunkRecord & { bm25Score: number }> {
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 24)));
    const ftsQuery = buildSafeFtsQuery(query);
    if (!ftsQuery) return [];

    try {
      const sql = options?.sourceKind
        ? `SELECT
             c.*,
             d.source_kind, d.file_path, d.relative_path, d.title,
             bm25(knowledge_chunks_fts, 0.0, 0.0, 2.0, 1.0) AS rank_score
           FROM knowledge_chunks_fts
           JOIN knowledge_chunks c ON c.id = knowledge_chunks_fts.chunk_id
           JOIN knowledge_documents d ON d.id = c.document_id
           WHERE knowledge_chunks_fts MATCH ?
             AND d.source_kind = ?
           ORDER BY rank_score ASC
           LIMIT ?`
        : `SELECT
             c.*,
             d.source_kind, d.file_path, d.relative_path, d.title,
             bm25(knowledge_chunks_fts, 0.0, 0.0, 2.0, 1.0) AS rank_score
           FROM knowledge_chunks_fts
           JOIN knowledge_chunks c ON c.id = knowledge_chunks_fts.chunk_id
           JOIN knowledge_documents d ON d.id = c.document_id
           WHERE knowledge_chunks_fts MATCH ?
           ORDER BY rank_score ASC
           LIMIT ?`;

      const rows = (options?.sourceKind
        ? this.#db.prepare(sql).all(ftsQuery, options.sourceKind, limit)
        : this.#db.prepare(sql).all(ftsQuery, limit)) as unknown as KnowledgeChunkJoinedRow[];

      return rows.map((row) => ({
        ...mapChunkJoinedRow(row),
        bm25Score: Number.isFinite(row.rank_score)
          ? Math.round(Math.abs(row.rank_score ?? 0) * 1000) / 1000
          : 1,
      }));
    } catch {
      return [];
    }
  }

  listAllChunks(options?: { sourceKind?: KnowledgeSourceKind; limit?: number }): KnowledgeChunkRecord[] {
    const limit = Math.max(1, Math.min(5000, Math.floor(options?.limit ?? 2000)));
    const rows = (options?.sourceKind
      ? this.#db
          .prepare(
            `SELECT c.*, d.source_kind, d.file_path, d.relative_path, d.title
               FROM knowledge_chunks c
               JOIN knowledge_documents d ON d.id = c.document_id
               WHERE d.source_kind = ?
               ORDER BY d.indexed_at DESC, c.chunk_index ASC
               LIMIT ?`,
          )
          .all(options.sourceKind, limit)
      : this.#db
          .prepare(
            `SELECT c.*, d.source_kind, d.file_path, d.relative_path, d.title
               FROM knowledge_chunks c
               JOIN knowledge_documents d ON d.id = c.document_id
               ORDER BY d.indexed_at DESC, c.chunk_index ASC
               LIMIT ?`,
          )
          .all(limit)) as unknown as KnowledgeChunkJoinedRow[];
    return rows.map(mapChunkJoinedRow);
  }
}
