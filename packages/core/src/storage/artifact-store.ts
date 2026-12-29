import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type {
  AddArtifactCommentInput,
  Artifact,
  ArtifactComment,
  ArtifactCommentStatus,
  ArtifactKind,
  ArtifactVersion,
  CreateArtifactInput,
  ResolveArtifactCommentInput,
  RestoreArtifactVersionInput,
  UpdateArtifactInput,
} from "@sapbot/contracts";
import { nowIso, type WithTransaction } from "./row-mappers.js";

export interface ListArtifactsFilter {
  agentId?: string;
  threadId?: string;
  channelId?: string;
  projectId?: string;
  kind?: ArtifactKind;
  limit?: number;
}

interface ArtifactRow {
  id: string;
  title: string;
  kind: ArtifactKind;
  language: string | null;
  content: string;
  version: number;
  agent_id: string | null;
  thread_id: string | null;
  channel_id: string | null;
  project_id: string | null;
  pinned: number;
  unresolved_comments_count?: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface ArtifactVersionRow {
  id: string;
  artifact_id: string;
  version: number;
  title: string;
  content: string;
  summary: string;
  edited_by: string;
  created_at: string;
}

interface ArtifactCommentRow {
  id: string;
  artifact_id: string;
  version: number;
  quote: string;
  line_start: number | null;
  line_end: number | null;
  author: string;
  author_agent_id: string | null;
  body: string;
  status: ArtifactCommentStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

function mapArtifactRow(row: ArtifactRow): Artifact {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    language: row.language ?? null,
    content: row.content,
    version: Number(row.version ?? 1),
    agentId: row.agent_id ?? null,
    threadId: row.thread_id ?? null,
    channelId: row.channel_id ?? null,
    projectId: row.project_id ?? null,
    pinned: row.pinned === 1,
    unresolvedCommentsCount: Number(row.unresolved_comments_count ?? 0),
    createdBy: row.created_by ?? "Owner",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapVersionRow(row: ArtifactVersionRow): ArtifactVersion {
  return {
    id: row.id,
    artifactId: row.artifact_id,
    version: Number(row.version),
    title: row.title,
    content: row.content,
    summary: row.summary ?? "",
    editedBy: row.edited_by ?? "Owner",
    createdAt: row.created_at,
  };
}

function mapCommentRow(row: ArtifactCommentRow): ArtifactComment {
  return {
    id: row.id,
    artifactId: row.artifact_id,
    version: Number(row.version ?? 1),
    quote: row.quote ?? "",
    lineStart: row.line_start ?? null,
    lineEnd: row.line_end ?? null,
    author: row.author,
    authorAgentId: row.author_agent_id ?? null,
    body: row.body,
    status: row.status,
    resolvedBy: row.resolved_by ?? null,
    resolvedAt: row.resolved_at ?? null,
    createdAt: row.created_at,
  };
}

const ARTIFACT_SELECT = `
  SELECT a.*,
    (SELECT COUNT(*) FROM artifact_comments c WHERE c.artifact_id = a.id AND c.status = 'open') AS unresolved_comments_count
  FROM artifacts a
`;

/**
 * Wave 17A SQLite persistence for persistent side-by-side Artifacts / Canvas documents,
 * forward-only version snapshots, and Google Docs-style inline review comments.
 */
export class ArtifactStore {
  readonly #db: DatabaseSync;
  readonly #withTransaction: WithTransaction;

  constructor(db: DatabaseSync, withTransaction: WithTransaction) {
    this.#db = db;
    this.#withTransaction = withTransaction;
  }

  listArtifacts(filter?: ListArtifactsFilter): Artifact[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.agentId) {
      clauses.push("a.agent_id = ?");
      params.push(filter.agentId);
    }
    if (filter?.threadId) {
      clauses.push("a.thread_id = ?");
      params.push(filter.threadId);
    }
    if (filter?.channelId) {
      clauses.push("a.channel_id = ?");
      params.push(filter.channelId);
    }
    if (filter?.projectId) {
      clauses.push("a.project_id = ?");
      params.push(filter.projectId);
    }
    if (filter?.kind) {
      clauses.push("a.kind = ?");
      params.push(filter.kind);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(200, Math.round(filter?.limit ?? 100)));
    params.push(limit);
    const rows = this.#db
      .prepare(`${ARTIFACT_SELECT} ${where} ORDER BY a.pinned DESC, a.updated_at DESC LIMIT ?`)
      .all(...params) as unknown as ArtifactRow[];
    return rows.map(mapArtifactRow);
  }

  countArtifacts(filter?: Omit<ListArtifactsFilter, "limit">): number {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter?.agentId) {
      clauses.push("a.agent_id = ?");
      params.push(filter.agentId);
    }
    if (filter?.threadId) {
      clauses.push("a.thread_id = ?");
      params.push(filter.threadId);
    }
    if (filter?.channelId) {
      clauses.push("a.channel_id = ?");
      params.push(filter.channelId);
    }
    if (filter?.projectId) {
      clauses.push("a.project_id = ?");
      params.push(filter.projectId);
    }
    if (filter?.kind) {
      clauses.push("a.kind = ?");
      params.push(filter.kind);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const row = this.#db.prepare(`SELECT COUNT(*) AS cnt FROM artifacts a ${where}`).get(...params) as
      | { cnt?: number }
      | undefined;
    return Math.max(0, Number(row?.cnt ?? 0));
  }

  getArtifact(id: string): Artifact | null {
    const row = this.#db.prepare(`${ARTIFACT_SELECT} WHERE a.id = ?`).get(id) as ArtifactRow | undefined;
    return row ? mapArtifactRow(row) : null;
  }

  createArtifact(input: CreateArtifactInput): Artifact {
    return this.#withTransaction(() => {
      const id = randomUUID();
      const now = nowIso();
      const createdBy = input.createdBy?.trim() || "Owner";
      const title = input.title.trim();
      const content = input.content ?? "";
      this.#db
        .prepare(
          `INSERT INTO artifacts (
            id, title, kind, language, content, version,
            agent_id, thread_id, channel_id, project_id, pinned,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          title,
          input.kind ?? "markdown",
          input.language ?? null,
          content,
          input.agentId ?? null,
          input.threadId ?? null,
          input.channelId ?? null,
          input.projectId ?? null,
          input.pinned ? 1 : 0,
          createdBy,
          now,
          now,
        );

      this.#db
        .prepare(
          `INSERT INTO artifact_versions (
            id, artifact_id, version, title, content, summary, edited_by, created_at
          ) VALUES (?, ?, 1, ?, ?, ?, ?, ?)`,
        )
        .run(randomUUID(), id, title, content, input.summary?.trim() || "Initial version", createdBy, now);

      const created = this.getArtifact(id);
      if (!created) throw new Error("Failed to create artifact.");
      return created;
    });
  }

  updateArtifact(input: UpdateArtifactInput): Artifact | null {
    return this.#withTransaction(() => {
      const existing = this.getArtifact(input.id);
      if (!existing) return null;

      const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
      const nextKind = input.kind ?? existing.kind;
      const nextLanguage = input.language !== undefined ? input.language : existing.language;
      const nextContent = input.content !== undefined ? input.content : existing.content;
      const nextPinned = input.pinned !== undefined ? input.pinned : existing.pinned;
      const contentOrTitleChanged = nextTitle !== existing.title || nextContent !== existing.content;
      const nextVersion = contentOrTitleChanged ? existing.version + 1 : existing.version;
      const now = nowIso();
      const editedBy = input.editedBy?.trim() || "Owner";

      this.#db
        .prepare(
          `UPDATE artifacts SET
            title = ?, kind = ?, language = ?, content = ?, version = ?, pinned = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextTitle, nextKind, nextLanguage, nextContent, nextVersion, nextPinned ? 1 : 0, now, input.id);

      if (contentOrTitleChanged) {
        this.#db
          .prepare(
            `INSERT INTO artifact_versions (
              id, artifact_id, version, title, content, summary, edited_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            randomUUID(),
            input.id,
            nextVersion,
            nextTitle,
            nextContent,
            input.summary?.trim() || `Updated to v${nextVersion}`,
            editedBy,
            now,
          );
      }

      return this.getArtifact(input.id);
    });
  }

  deleteArtifact(id: string): boolean {
    return this.#db.prepare("DELETE FROM artifacts WHERE id = ?").run(id).changes > 0;
  }

  listVersions(artifactId: string): ArtifactVersion[] {
    const rows = this.#db
      .prepare("SELECT * FROM artifact_versions WHERE artifact_id = ? ORDER BY version DESC")
      .all(artifactId) as unknown as ArtifactVersionRow[];
    return rows.map(mapVersionRow);
  }

  restoreVersion(input: RestoreArtifactVersionInput): Artifact | null {
    return this.#withTransaction(() => {
      const existing = this.getArtifact(input.artifactId);
      if (!existing) return null;
      const target = this.#db
        .prepare("SELECT * FROM artifact_versions WHERE artifact_id = ? AND version = ?")
        .get(input.artifactId, input.version) as ArtifactVersionRow | undefined;
      if (!target) {
        throw new Error(`Version v${input.version} not found for artifact "${input.artifactId}".`);
      }

      const nextVersion = existing.version + 1;
      const now = nowIso();
      const restoredBy = input.restoredBy?.trim() || "Owner";

      this.#db
        .prepare("UPDATE artifacts SET title = ?, content = ?, version = ?, updated_at = ? WHERE id = ?")
        .run(target.title, target.content, nextVersion, now, input.artifactId);

      this.#db
        .prepare(
          `INSERT INTO artifact_versions (
            id, artifact_id, version, title, content, summary, edited_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          input.artifactId,
          nextVersion,
          target.title,
          target.content,
          `Restored from v${input.version}`,
          restoredBy,
          now,
        );

      return this.getArtifact(input.artifactId);
    });
  }

  listComments(artifactId: string, status?: ArtifactCommentStatus): ArtifactComment[] {
    const rows = status
      ? (this.#db
          .prepare(
            "SELECT * FROM artifact_comments WHERE artifact_id = ? AND status = ? ORDER BY created_at ASC",
          )
          .all(artifactId, status) as unknown as ArtifactCommentRow[])
      : (this.#db
          .prepare("SELECT * FROM artifact_comments WHERE artifact_id = ? ORDER BY created_at ASC")
          .all(artifactId) as unknown as ArtifactCommentRow[]);
    return rows.map(mapCommentRow);
  }

  addComment(input: AddArtifactCommentInput): ArtifactComment {
    const artifact = this.getArtifact(input.artifactId);
    if (!artifact) {
      throw new Error(`Artifact not found: "${input.artifactId}"`);
    }
    const id = randomUUID();
    const now = nowIso();
    const version = input.version ?? artifact.version;
    this.#db
      .prepare(
        `INSERT INTO artifact_comments (
          id, artifact_id, version, quote, line_start, line_end,
          author, author_agent_id, body, status, resolved_by, resolved_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL, ?)`,
      )
      .run(
        id,
        input.artifactId,
        version,
        (input.quote ?? "").slice(0, 500),
        input.lineStart ?? null,
        input.lineEnd ?? null,
        input.author.trim(),
        input.authorAgentId ?? null,
        input.body.trim(),
        now,
      );
    const row = this.#db.prepare("SELECT * FROM artifact_comments WHERE id = ?").get(id) as
      | ArtifactCommentRow
      | undefined;
    if (!row) throw new Error("Failed to create artifact comment.");
    return mapCommentRow(row);
  }

  resolveComment(input: ResolveArtifactCommentInput): ArtifactComment | null {
    const existing = this.#db.prepare("SELECT * FROM artifact_comments WHERE id = ?").get(input.commentId) as
      | ArtifactCommentRow
      | undefined;
    if (!existing) return null;
    const now = nowIso();
    const resolvedBy = input.status === "resolved" ? input.resolvedBy?.trim() || "Owner" : null;
    const resolvedAt = input.status === "resolved" ? now : null;
    this.#db
      .prepare("UPDATE artifact_comments SET status = ?, resolved_by = ?, resolved_at = ? WHERE id = ?")
      .run(input.status, resolvedBy, resolvedAt, input.commentId);
    const row = this.#db.prepare("SELECT * FROM artifact_comments WHERE id = ?").get(input.commentId) as
      | ArtifactCommentRow
      | undefined;
    return row ? mapCommentRow(row) : null;
  }
}
