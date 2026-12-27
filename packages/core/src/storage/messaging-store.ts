import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AgentMailItem,
  AttachmentRef,
  Channel,
  ChannelMessage,
  CreateChannelInput,
  Message,
  MessageBlock,
  MessageRole,
  MessageStatus,
  QueueItem,
  SendAgentMailInput,
  Thread,
  ToolCallRecord,
  UpdateChannelInput,
} from "@sapbot/contracts";
import {
  type AgentMailRow,
  buildMatchSnippet,
  buildSafeFtsQuery,
  type ChannelMessageRow,
  type ChannelRow,
  estimateTokenCount,
  type MessageRow,
  mapAgentMailRow,
  mapChannelMessageRow,
  mapChannelRow,
  mapMessageRow,
  mapQueueRow,
  mapThreadRow,
  nowIso,
  type QueueRow,
  type ThreadRow,
  type WithTransaction,
} from "./row-mappers.js";

export function sliceBoundedUtf16Tail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  let slice = text.slice(-maxChars);
  const firstCode = slice.charCodeAt(0);
  if (firstCode >= 0xdc00 && firstCode <= 0xdfff) {
    slice = slice.slice(1);
  }
  const firstNewline = slice.indexOf("\n");
  if (firstNewline > 0 && firstNewline < Math.min(240, Math.floor(slice.length / 4))) {
    slice = slice.slice(firstNewline + 1);
  }
  return slice;
}

/**
 * Modular SQLite store for threads, messages, pins, reactions, FTS5 search,
 * FIFO message queue, shared channels, channel messages, and agent mailbox.
 */
export class MessagingStore {
  readonly #db: DatabaseSync;
  readonly #withTransaction: WithTransaction;

  constructor(db: DatabaseSync, withTransaction: WithTransaction) {
    this.#db = db;
    this.#withTransaction = withTransaction;
  }

  // ---- Threads, Branching & Compaction ----

  listThreads(agentId: string): Thread[] {
    const rows = this.#db
      .prepare("SELECT * FROM threads WHERE agent_id = ? ORDER BY updated_at DESC")
      .all(agentId) as unknown as ThreadRow[];
    return rows.map(mapThreadRow);
  }

  getThread(threadId: string): Thread | null {
    const row = this.#db.prepare("SELECT * FROM threads WHERE id = ?").get(threadId) as ThreadRow | undefined;
    return row ? mapThreadRow(row) : null;
  }

  createThread(agentId: string, title: string, parentThreadId: string | null = null): Thread {
    const id = randomUUID();
    const now = nowIso();
    this.#withTransaction(() => {
      this.#db
        .prepare(
          "INSERT INTO threads (id, agent_id, title, parent_thread_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(id, agentId, title, parentThreadId, now, now);
      this.#db
        .prepare("UPDATE agents SET active_thread_id = ?, updated_at = ? WHERE id = ?")
        .run(id, now, agentId);
    });
    const thread = this.getThread(id);
    if (!thread) throw new Error("Failed to create thread.");
    return thread;
  }

  renameThread(threadId: string, title: string): Thread {
    const existing = this.getThread(threadId);
    if (!existing) throw new Error(`Thread not found: ${threadId}`);
    const trimmed = title.trim() || existing.title;
    this.#db
      .prepare("UPDATE threads SET title = ?, updated_at = ? WHERE id = ?")
      .run(trimmed, nowIso(), threadId);
    return this.getThread(threadId) ?? existing;
  }

  setThreadHidden(threadId: string, isHidden: boolean): Thread {
    const existing = this.getThread(threadId);
    if (!existing) throw new Error(`Thread not found: ${threadId}`);
    this.#db
      .prepare("UPDATE threads SET is_hidden = ?, updated_at = ? WHERE id = ?")
      .run(isHidden ? 1 : 0, nowIso(), threadId);
    return this.getThread(threadId) ?? existing;
  }

  setThreadPinned(threadId: string, isPinned: boolean): Thread {
    const existing = this.getThread(threadId);
    if (!existing) throw new Error(`Thread not found: ${threadId}`);
    this.#db
      .prepare("UPDATE threads SET is_pinned = ?, updated_at = ? WHERE id = ?")
      .run(isPinned ? 1 : 0, nowIso(), threadId);
    return this.getThread(threadId) ?? existing;
  }

  clearThreadMessages(threadId: string): Thread {
    const thread = this.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);
    return this.#withTransaction(() => {
      if (
        this.#db.prepare("SELECT 1 FROM message_queue WHERE thread_id=? AND status='running'").get(threadId)
      )
        throw new Error("Stop the current turn before clearing this chat.");
      this.#db.prepare("DELETE FROM message_queue WHERE thread_id = ?").run(threadId);
      this.#db.prepare("DELETE FROM provider_sessions WHERE thread_id=?").run(threadId);
      this.#db.prepare("DELETE FROM provider_account_sessions WHERE thread_id=?").run(threadId);
      this.#db.prepare("DELETE FROM messages WHERE thread_id = ?").run(threadId);
      this.#db
        .prepare("UPDATE threads SET compacted_summary = '', token_count = 0, updated_at = ? WHERE id = ?")
        .run(nowIso(), threadId);
      return this.getThread(threadId) ?? thread;
    });
  }

  deleteThread(threadId: string): boolean {
    const existing = this.getThread(threadId);
    if (!existing) return false;
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM bridge_chat_threads WHERE thread_id = ?").run(threadId);
      this.#db.prepare("DELETE FROM message_queue WHERE thread_id = ? AND status = 'queued'").run(threadId);
      this.#db.prepare("DELETE FROM agent_waits WHERE thread_id = ?").run(threadId);
      const result = this.#db.prepare("DELETE FROM threads WHERE id = ?").run(threadId);
      const remaining = this.listThreads(existing.agentId);
      const nextActive = remaining[0]?.id ?? null;
      this.#db
        .prepare(
          "UPDATE agents SET active_thread_id = ?, updated_at = ? WHERE id = ? AND active_thread_id = ?",
        )
        .run(nextActive, nowIso(), existing.agentId, threadId);
      return result.changes > 0;
    });
  }

  branchThread(sourceThreadId: string, upToMessageId?: string, customTitle?: string): Thread {
    const source = this.getThread(sourceThreadId);
    if (!source) throw new Error(`Thread not found: ${sourceThreadId}`);
    const messages = this.listAllMessages(sourceThreadId);
    const cutoffIdx = upToMessageId ? messages.findIndex((m) => m.id === upToMessageId) : -1;
    if (upToMessageId !== undefined && cutoffIdx < 0) {
      throw new Error("The branch point is no longer in this thread. Refresh and select a message.");
    }
    const slice = cutoffIdx >= 0 ? messages.slice(0, cutoffIdx + 1) : messages;

    return this.#withTransaction(() => {
      const nextThread = this.createThread(
        source.agentId,
        customTitle?.trim() || `${source.title} (Branch)`,
        source.id,
      );

      for (const msg of slice) {
        this.createMessage({
          threadId: nextThread.id,
          agentId: source.agentId,
          role: msg.role,
          status: msg.status,
          content: msg.content,
          reasoning: msg.reasoning,
          toolCalls: msg.toolCalls,
          attachments: msg.attachments,
          blocks: msg.blocks,
          reactions: msg.reactions,
          errorMessage: msg.errorMessage,
        });
      }
      return this.getThread(nextThread.id) ?? nextThread;
    });
  }

  pruneThreadToolOutputs(
    threadId: string,
    options?: {
      keepRecentMessages?: number;
      maxToolOutputChars?: number;
    },
  ): { prunedMessages: number; prunedToolCalls: number; tokensSaved: number } {
    const keepRecentMessages = Math.max(2, options?.keepRecentMessages ?? 6);
    const maxToolOutputChars = Math.max(120, options?.maxToolOutputChars ?? 420);
    const allMessages = this.listAllMessages(threadId);
    if (allMessages.length <= keepRecentMessages) {
      return { prunedMessages: 0, prunedToolCalls: 0, tokensSaved: 0 };
    }

    const candidates = allMessages.slice(0, allMessages.length - keepRecentMessages);
    let prunedMessages = 0;
    let prunedToolCalls = 0;
    let tokensSaved = 0;

    this.#withTransaction(() => {
      const now = nowIso();
      const updateStmt = this.#db.prepare(
        "UPDATE messages SET content = ?, reasoning = ?, tool_calls_json = ?, updated_at = ? WHERE id = ?",
      );

      for (const msg of candidates) {
        if (msg.pinned) continue;
        let msgModified = false;
        let nextContent = msg.content;
        let nextReasoning = msg.reasoning;

        const nextToolCalls = msg.toolCalls.map((tc) => {
          const out = tc.output ?? "";
          if (out.length <= maxToolOutputChars) return tc;
          msgModified = true;
          prunedToolCalls += 1;
          const head = out.slice(0, Math.floor(maxToolOutputChars * 0.65)).trimEnd();
          const tail = out.slice(-Math.floor(maxToolOutputChars * 0.25)).trimStart();
          const omittedChars = out.length - head.length - tail.length;
          return {
            ...tc,
            output: `${head}\n...[pruned ${omittedChars} chars of older tool output]...\n${tail}`,
          };
        });

        if (nextReasoning.length > 600) {
          nextReasoning = `${nextReasoning.slice(0, 480).trimEnd()}\n...[earlier reasoning pruned]`;
          msgModified = true;
        }

        if (msg.role === "assistant" && nextContent.length > 3200) {
          const prevTokens = estimateTokenCount(nextContent);
          const head = nextContent.slice(0, 1800).trimEnd();
          const tail = nextContent.slice(-800).trimStart();
          nextContent = `${head}\n\n...[pruned ${nextContent.length - head.length - tail.length} chars from earlier turn]...\n\n${tail}`;
          tokensSaved += Math.max(0, prevTokens - estimateTokenCount(nextContent));
          msgModified = true;
        }

        if (msgModified) {
          prunedMessages += 1;
          updateStmt.run(nextContent, nextReasoning, JSON.stringify(nextToolCalls), now, msg.id);
        }
      }

      if (tokensSaved > 0) {
        this.#db
          .prepare("UPDATE threads SET token_count = MAX(0, token_count - ?), updated_at = ? WHERE id = ?")
          .run(tokensSaved, now, threadId);
      }
    });

    return { prunedMessages, prunedToolCalls, tokensSaved };
  }

  compactThread(
    threadId: string,
    keepRecentCount = 6,
    options?: {
      onArchived?: (rows: Message[]) => void;
      customSummary?: string;
    },
  ): Thread {
    const thread = this.getThread(threadId);
    if (!thread) throw new Error(`Thread not found: ${threadId}`);

    const allMessages = this.listAllMessages(threadId);
    if (allMessages.length <= keepRecentCount) {
      return thread;
    }

    const toCompact = allMessages.slice(0, allMessages.length - keepRecentCount);
    const pending = new Set(
      (
        this.#db
          .prepare(
            "SELECT json_extract(context_json,'$.userMessageId') AS id FROM message_queue WHERE thread_id=? AND status IN ('queued','running')",
          )
          .all(threadId) as Array<{ id: string }>
      ).map((r) => r.id),
    );
    const compactableMessages = toCompact.filter(
      (m) => !m.pinned && m.status !== "streaming" && !pending.has(m.id),
    );
    if (compactableMessages.length === 0) {
      return thread;
    }

    const mentionedFiles = new Set<string>();
    const toolNames = new Set<string>();
    const bulletLines = compactableMessages
      .filter((m) => !(m.role === "user" && m.status === "interrupted"))
      .map((m) => {
        const fileMatches = m.content.match(/(?:\/[\w.-]+)+(?:\.[a-zA-Z0-9]{1,8})?/g) ?? [];
        for (const fileMatch of fileMatches) {
          if (fileMatch.length >= 4 && fileMatch.length <= 120) {
            mentionedFiles.add(fileMatch);
          }
        }
        for (const tc of m.toolCalls) {
          if (tc.name) toolNames.add(tc.name);
        }
        const preview = m.content.replace(/\s+/g, " ").trim().slice(0, 240);
        return `- [${m.role.toUpperCase()}]: ${preview}`;
      });

    const filesLine =
      mentionedFiles.size > 0 ? `Referenced paths: ${Array.from(mentionedFiles).slice(-14).join(", ")}` : "";
    const toolsLine =
      toolNames.size > 0 ? `Tools used: ${Array.from(toolNames).slice(0, 14).join(", ")}` : "";

    const synthesizedBlock = options?.customSummary?.trim()
      ? [
          `Compacted ${compactableMessages.length} earlier messages (${nowIso().slice(0, 16)}):`,
          filesLine,
          toolsLine,
          options.customSummary.trim(),
        ]
          .filter(Boolean)
          .join("\n")
      : [
          `Compacted ${compactableMessages.length} earlier messages (${nowIso().slice(0, 16)}):`,
          filesLine,
          toolsLine,
          ...summaryExcerpts(bulletLines),
        ]
          .filter(Boolean)
          .join("\n");

    const nextSummary = sliceBoundedUtf16Tail(
      [thread.compactedSummary ? `${thread.compactedSummary}\n` : "", synthesizedBlock]
        .filter(Boolean)
        .join("\n"),
      8_000,
    );

    // Preserve full history, search and checkpoint references outside the active AI window.
    this.#withTransaction(() => {
      const archive = this.#db.prepare("UPDATE messages SET archived=1 WHERE id=?");
      for (const msg of compactableMessages) {
        archive.run(msg.id);
      }
      const remaining = this.listAllMessages(threadId);
      const tokenCount =
        estimateTokenCount(nextSummary) +
        remaining.reduce((sum, m) => sum + estimateTokenCount(m.content), 0);
      this.#db
        .prepare("UPDATE threads SET compacted_summary = ?, token_count = ?, updated_at = ? WHERE id = ?")
        .run(nextSummary, tokenCount, nowIso(), threadId);
    });

    options?.onArchived?.(compactableMessages);
    return this.getThread(threadId) ?? thread;
  }

  updateThreadCompactedSummary(threadId: string, nextSummary: string): Thread | null {
    const thread = this.getThread(threadId);
    if (!thread) return null;
    const boundedSummary = sliceBoundedUtf16Tail(nextSummary.trim(), 8_000);
    const remaining = this.listAllMessages(threadId);
    const tokenCount =
      estimateTokenCount(boundedSummary) +
      remaining.reduce((sum, m) => sum + estimateTokenCount(m.content), 0);
    this.#db
      .prepare("UPDATE threads SET compacted_summary = ?, token_count = ?, updated_at = ? WHERE id = ?")
      .run(boundedSummary, tokenCount, nowIso(), threadId);
    return this.getThread(threadId);
  }

  // ---- Messages, Pins & Reactions ----

  listAllMessages(threadId: string): Message[] {
    const rows = this.#db
      .prepare(
        "SELECT rowid AS _rowid, * FROM messages WHERE thread_id = ? AND archived=0 ORDER BY created_at ASC, _rowid ASC",
      )
      .all(threadId) as unknown as MessageRow[];
    return rows.map(mapMessageRow);
  }

  listMessages(threadId: string, limit = 200, includeArchive = false): Message[] {
    const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit) || 200));
    const rows = this.#db
      .prepare(
        `SELECT * FROM (
           SELECT rowid AS _rowid, * FROM messages WHERE thread_id = ? ${includeArchive ? "" : "AND archived=0"} ORDER BY created_at DESC, _rowid DESC LIMIT ?
         ) ORDER BY created_at ASC, _rowid ASC`,
      )
      .all(threadId, safeLimit) as unknown as MessageRow[];
    return rows.map(mapMessageRow);
  }

  readMessageWindow(
    threadId: string,
    options?: {
      aroundMessageId?: string;
      before?: number;
      after?: number;
      limit?: number;
    },
  ): Message[] {
    if (options?.aroundMessageId) {
      const target = this.#db
        .prepare("SELECT rowid AS _rowid, created_at FROM messages WHERE thread_id = ? AND id = ? LIMIT 1")
        .get(threadId, options.aroundMessageId) as { _rowid: number; created_at: string } | undefined;
      if (target) {
        const before = Math.max(0, Math.min(50, Math.floor(options.before ?? 5)));
        const after = Math.max(0, Math.min(50, Math.floor(options.after ?? 5)));
        const beforeRows = (
          this.#db
            .prepare(
              `SELECT rowid AS _rowid, * FROM messages
               WHERE thread_id = ? AND (created_at < ? OR (created_at = ? AND rowid <= ?))
               ORDER BY created_at DESC, rowid DESC LIMIT ?`,
            )
            .all(
              threadId,
              target.created_at,
              target.created_at,
              target._rowid,
              before + 1,
            ) as unknown as MessageRow[]
        ).reverse();
        const afterRows =
          after > 0
            ? (this.#db
                .prepare(
                  `SELECT rowid AS _rowid, * FROM messages
                   WHERE thread_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?))
                   ORDER BY created_at ASC, rowid ASC LIMIT ?`,
                )
                .all(
                  threadId,
                  target.created_at,
                  target.created_at,
                  target._rowid,
                  after,
                ) as unknown as MessageRow[])
            : [];
        return [...beforeRows, ...afterRows].map(mapMessageRow);
      }
    }
    const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 30)));
    return this.listMessages(threadId, limit, true);
  }

  searchMessagesFts(
    agentId: string,
    query: string,
    options?: {
      threadId?: string;
      excludeThreadId?: string;
      role?: MessageRole;
      limit?: number;
    },
  ): Array<{
    messageId: string;
    threadId: string;
    threadTitle: string;
    role: MessageRole;
    createdAt: string;
    snippet: string;
    score: number;
  }> {
    const rawQuery = query.trim();
    const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 20)));
    if (!rawQuery) return [];

    const ftsQuery = buildSafeFtsQuery(rawQuery);
    const results: Array<{
      messageId: string;
      threadId: string;
      threadTitle: string;
      role: MessageRole;
      createdAt: string;
      snippet: string;
      score: number;
    }> = [];
    const seenIds = new Set<string>();

    const extraFilters: string[] = [];
    const extraParams: string[] = [];
    if (options?.threadId) {
      extraFilters.push("m.thread_id = ?");
      extraParams.push(options.threadId);
    }
    if (options?.excludeThreadId) {
      extraFilters.push("m.thread_id != ?");
      extraParams.push(options.excludeThreadId);
    }
    if (options?.role) {
      extraFilters.push("m.role = ?");
      extraParams.push(options.role);
    }
    const extraSql = extraFilters.length > 0 ? ` AND ${extraFilters.join(" AND ")}` : "";

    if (ftsQuery) {
      try {
        const rows = this.#db
          .prepare(
            `SELECT
               m.id AS message_id,
               m.thread_id,
               COALESCE(t.title, 'Thread') AS thread_title,
               m.role,
               m.created_at,
               m.content,
               bm25(messages_fts, 0.0, 0.0, 0.0, 0.0, 2.0, 0.6) AS rank_score
             FROM messages_fts
             JOIN messages m ON m.id = messages_fts.message_id
             LEFT JOIN threads t ON t.id = m.thread_id
             WHERE messages_fts MATCH ? AND m.agent_id = ?${extraSql}
             ORDER BY rank_score ASC, m.created_at DESC
             LIMIT ?`,
          )
          .all(ftsQuery, agentId, ...extraParams, limit) as Array<{
          message_id: string;
          thread_id: string;
          thread_title: string;
          role: MessageRole;
          created_at: string;
          content: string;
          rank_score: number;
        }>;

        for (const row of rows) {
          seenIds.add(row.message_id);
          results.push({
            messageId: row.message_id,
            threadId: row.thread_id,
            threadTitle: row.thread_title,
            role: row.role,
            createdAt: row.created_at,
            snippet: buildMatchSnippet(row.content, rawQuery, 260),
            score: Number.isFinite(row.rank_score) ? Math.round(Math.abs(row.rank_score) * 1000) / 1000 : 1,
          });
        }
      } catch {
        // Fall through to deterministic LIKE fallback
      }
    }

    if (results.length < limit) {
      const remaining = limit - results.length;
      const likePattern = `%${rawQuery.replace(/[\\%_]/g, "\\$&")}%`;
      const likeRows = this.#db
        .prepare(
          `SELECT
             m.id AS message_id,
             m.thread_id,
             COALESCE(t.title, 'Thread') AS thread_title,
             m.role,
             m.created_at,
             m.content
           FROM messages m
           LEFT JOIN threads t ON t.id = m.thread_id
           WHERE m.agent_id = ?${extraSql}
             AND m.status != 'streaming'
             AND (LOWER(m.content) LIKE LOWER(?) ESCAPE '\\' OR LOWER(m.reasoning) LIKE LOWER(?) ESCAPE '\\')
           ORDER BY m.created_at DESC
           LIMIT ?`,
        )
        .all(agentId, ...extraParams, likePattern, likePattern, remaining + seenIds.size) as Array<{
        message_id: string;
        thread_id: string;
        thread_title: string;
        role: MessageRole;
        created_at: string;
        content: string;
      }>;

      for (const row of likeRows) {
        if (seenIds.has(row.message_id)) continue;
        seenIds.add(row.message_id);
        results.push({
          messageId: row.message_id,
          threadId: row.thread_id,
          threadTitle: row.thread_title,
          role: row.role,
          createdAt: row.created_at,
          snippet: buildMatchSnippet(row.content, rawQuery, 260),
          score: 0.25,
        });
        if (results.length >= limit) break;
      }
    }

    return results;
  }

  getMessage(id: string): Message | null {
    const row = this.#db.prepare("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow | undefined;
    return row ? mapMessageRow(row) : null;
  }

  createMessage(params: {
    replyToMessageId?: string;
    id?: string;
    threadId: string;
    agentId: string;
    role: MessageRole;
    status: MessageStatus;
    content: string;
    reasoning?: string;
    toolCalls?: ToolCallRecord[];
    attachments?: AttachmentRef[];
    blocks?: MessageBlock[];
    reactions?: Record<string, string[]>;
    errorMessage?: string | null;
  }): Message {
    return this.#withTransaction(() => {
      const id = params.id ?? randomUUID();
      const now = nowIso();
      const addedTokens = estimateTokenCount(params.content);
      this.#db
        .prepare(
          `INSERT INTO messages (
            id, thread_id, agent_id, role, status, content, reasoning,
            tool_calls_json, attachments_json, blocks_json, reactions_json, error_message, created_at, updated_at,reply_to_message_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          params.threadId,
          params.agentId,
          params.role,
          params.status,
          params.content,
          params.reasoning ?? "",
          JSON.stringify(params.toolCalls ?? []),
          JSON.stringify(params.attachments ?? []),
          JSON.stringify(params.blocks ?? []),
          JSON.stringify(params.reactions ?? {}),
          params.errorMessage ?? null,
          now,
          now,
          params.replyToMessageId ?? null,
        );

      this.#db
        .prepare("UPDATE threads SET token_count = token_count + ?, updated_at = ? WHERE id = ?")
        .run(addedTokens, now, params.threadId);
      const created = this.getMessage(id);
      if (!created) throw new Error("Failed to read created message.");
      return created;
    });
  }

  updateMessage(
    id: string,
    patch: {
      status?: MessageStatus;
      content?: string;
      reasoning?: string;
      toolCalls?: ToolCallRecord[];
      attachments?: AttachmentRef[];
      blocks?: MessageBlock[];
      errorMessage?: string | null;
    },
  ): Message {
    return this.#withTransaction(() => {
      const existing = this.getMessage(id);
      if (!existing) throw new Error(`Message not found: ${id}`);

      const now = nowIso();
      const nextContent = patch.content ?? existing.content;
      const tokenDelta = estimateTokenCount(nextContent) - estimateTokenCount(existing.content);

      this.#db
        .prepare(
          `UPDATE messages
           SET status = ?, content = ?, reasoning = ?, tool_calls_json = ?, attachments_json = ?, blocks_json = ?, error_message = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          patch.status ?? existing.status,
          nextContent,
          patch.reasoning ?? existing.reasoning,
          JSON.stringify(patch.toolCalls ?? existing.toolCalls),
          JSON.stringify(patch.attachments ?? existing.attachments),
          JSON.stringify(patch.blocks ?? existing.blocks),
          patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
          now,
          id,
        );

      if (tokenDelta !== 0) {
        this.#db
          .prepare("UPDATE threads SET token_count = MAX(0, token_count + ?), updated_at = ? WHERE id = ?")
          .run(tokenDelta, now, existing.threadId);
      }

      const updated = this.getMessage(id);
      if (!updated) throw new Error(`Message disappeared: ${id}`);
      return updated;
    });
  }

  /**
   * Finalizes any orphaned `status = 'streaming'` assistant messages in a thread.
   * Messages with visible content become `completed`; empty rows become `interrupted`.
   */
  finalizeStaleStreamingMessages(threadId: string, excludeMessageId?: string): Message[] {
    return this.#withTransaction(() => {
      const rows = (excludeMessageId
        ? this.#db
            .prepare(
              "SELECT * FROM messages WHERE thread_id = ? AND role = 'assistant' AND status = 'streaming' AND id != ?",
            )
            .all(threadId, excludeMessageId)
        : this.#db
            .prepare(
              "SELECT * FROM messages WHERE thread_id = ? AND role = 'assistant' AND status = 'streaming'",
            )
            .all(threadId)) as unknown as MessageRow[];
      if (rows.length === 0) return [];
      const now = nowIso();
      const updated: Message[] = [];
      for (const row of rows) {
        const hasContent = row.content.trim().length > 0;
        const nextStatus: MessageStatus = hasContent ? "completed" : "interrupted";
        const nextError = hasContent
          ? row.error_message
          : (row.error_message ?? "Previous stream did not finalize cleanly.");
        this.#db
          .prepare("UPDATE messages SET status = ?, error_message = ?, updated_at = ? WHERE id = ?")
          .run(nextStatus, nextError, now, row.id);
        const refreshed = this.getMessage(row.id);
        if (refreshed) updated.push(refreshed);
      }
      return updated;
    });
  }

  toggleMessagePin(messageId: string): Message | null {
    const existing = this.getMessage(messageId);
    if (!existing) return null;
    const nextPinned = existing.pinned ? 0 : 1;
    this.#db
      .prepare("UPDATE messages SET pinned = ?, updated_at = ? WHERE id = ?")
      .run(nextPinned, nowIso(), messageId);
    return this.getMessage(messageId);
  }

  toggleMessageReaction(messageId: string, emoji: string, actor = "user"): Message | null {
    return this.#withTransaction(() => {
      const existing = this.getMessage(messageId);
      if (!existing) {
        return null;
      }
      const reactions = { ...existing.reactions };
      const current = reactions[emoji] ?? [];
      if (current.includes(actor)) {
        const filtered = current.filter((a) => a !== actor);
        if (filtered.length === 0) {
          delete reactions[emoji];
        } else {
          reactions[emoji] = filtered;
        }
      } else {
        reactions[emoji] = [...current, actor];
      }
      this.#db
        .prepare("UPDATE messages SET reactions_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(reactions), nowIso(), messageId);
      return this.getMessage(messageId);
    });
  }

  deleteMessage(messageId: string): boolean {
    return this.#withTransaction(() => {
      const existing = this.getMessage(messageId);
      if (!existing) return false;
      const removedTokens = estimateTokenCount(existing.content);
      const res = this.#db.prepare("DELETE FROM messages WHERE id = ?").run(messageId);
      if (res.changes > 0 && removedTokens > 0) {
        this.#db
          .prepare("UPDATE threads SET token_count = MAX(0, token_count - ?), updated_at = ? WHERE id = ?")
          .run(removedTokens, nowIso(), existing.threadId);
      }
      return res.changes > 0;
    });
  }

  removeMessageAttachment(
    messageId: string,
    attachmentId: string,
  ): { updated: Message | null; deleted: boolean } {
    return this.#withTransaction(() => {
      const existing = this.getMessage(messageId);
      if (!existing) return { updated: null, deleted: false };
      const nextAttachments = existing.attachments.filter((att) => att.id !== attachmentId);
      if (nextAttachments.length === existing.attachments.length) {
        return { updated: existing, deleted: false };
      }
      if (nextAttachments.length === 0 && existing.content.trim().length === 0) {
        this.#db.prepare("DELETE FROM messages WHERE id = ?").run(messageId);
        return { updated: null, deleted: true };
      }
      this.#db
        .prepare("UPDATE messages SET attachments_json = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(nextAttachments), nowIso(), messageId);
      return { updated: this.getMessage(messageId), deleted: false };
    });
  }

  listPinnedMessagesForAgent(agentId: string): Array<Message & { threadTitle: string }> {
    const rows = this.#db
      .prepare(
        `SELECT m.*, t.title AS thread_title
         FROM messages m
         LEFT JOIN threads t ON t.id = m.thread_id
         WHERE m.agent_id = ? AND m.pinned = 1
         ORDER BY m.created_at DESC
         LIMIT 100`,
      )
      .all(agentId) as unknown as Array<MessageRow & { thread_title?: string | null }>;
    return rows.map((row) => ({
      ...mapMessageRow(row),
      threadTitle: row.thread_title?.trim() || "Thread",
    }));
  }

  // ---- FIFO Queue ----

  enqueueMessage(params: {
    agentId: string;
    threadId: string;
    prompt: string;
    attachments: AttachmentRef[];
    context?: object;
  }): QueueItem {
    return this.#withTransaction(() => {
      const id = randomUUID();
      const now = nowIso();
      const maxRow = this.#db
        .prepare("SELECT COALESCE(MAX(position), -1) AS max_pos FROM message_queue WHERE agent_id = ?")
        .get(params.agentId) as { max_pos: number };
      const position = maxRow.max_pos + 1;

      this.#db
        .prepare(
          `INSERT INTO message_queue (id, agent_id, thread_id, prompt, attachments_json, status, position, created_at,context_json)
           VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
        )
        .run(
          id,
          params.agentId,
          params.threadId,
          params.prompt,
          JSON.stringify(params.attachments),
          position,
          now,
          params.context ? JSON.stringify(params.context) : null,
        );

      const item = this.getQueueItem(id);
      if (!item) throw new Error("Failed to enqueue message.");
      return item;
    });
  }

  getQueueItem(id: string): QueueItem | null {
    const row = this.#db.prepare("SELECT * FROM message_queue WHERE id = ?").get(id) as QueueRow | undefined;
    return row ? mapQueueRow(row) : null;
  }

  listPendingQueue(agentId: string): QueueItem[] {
    const rows = this.#db
      .prepare(
        "SELECT * FROM message_queue WHERE agent_id = ? AND status IN ('queued', 'running') ORDER BY position ASC",
      )
      .all(agentId) as unknown as QueueRow[];
    return rows.map(mapQueueRow);
  }

  claimNextQueuedItem(agentId: string): QueueItem | null {
    return this.#withTransaction(() => {
      const active = this.#db
        .prepare("SELECT id FROM message_queue WHERE agent_id = ? AND status = 'running' LIMIT 1")
        .get(agentId);
      if (active) {
        return null;
      }
      const next = this.#db
        .prepare(
          "SELECT * FROM message_queue WHERE agent_id = ? AND status = 'queued' ORDER BY position ASC LIMIT 1",
        )
        .get(agentId) as QueueRow | undefined;
      if (!next) {
        return null;
      }
      const now = nowIso();
      this.#db
        .prepare("UPDATE message_queue SET status = 'running', started_at = ? WHERE id = ?")
        .run(now, next.id);
      return this.getQueueItem(next.id);
    });
  }

  finishQueueItem(id: string, status: "completed" | "cancelled" | "failed"): void {
    this.#db
      .prepare("UPDATE message_queue SET status = ?, completed_at = ? WHERE id = ?")
      .run(status, nowIso(), id);
  }

  // A live steer moves the prompt into the active turn without cancelling its visible message.
  cancelQueueItem(id: string, steering = false): boolean {
    return this.#changeQueuedPrompt(id, null, steering);
  }

  updateQueueItemPrompt(id: string, prompt: string): QueueItem | null {
    return prompt.trim() && this.#changeQueuedPrompt(id, prompt.trim(), false) ? this.getQueueItem(id) : null;
  }

  #changeQueuedPrompt(id: string, prompt: string | null, steering: boolean) {
    return this.#withTransaction(() => {
      const item = this.#db
        .prepare(
          "SELECT thread_id, json_extract(context_json,'$.userMessageId') AS message FROM message_queue WHERE id=? AND status='queued'",
        )
        .get(id) as { thread_id: string; message: string | null } | undefined;
      if (!item) return false;
      if (prompt === null)
        this.#db
          .prepare("UPDATE message_queue SET status='cancelled',completed_at=? WHERE id=?")
          .run(nowIso(), id);
      else this.#db.prepare("UPDATE message_queue SET prompt=? WHERE id=?").run(prompt, id);
      if (!steering && item.message) {
        const msg = this.getMessage(item.message);
        if (msg?.role === "user" && msg.threadId === item.thread_id) {
          this.updateMessage(
            msg.id,
            prompt === null
              ? { status: "interrupted", errorMessage: "Cancelled before execution" }
              : { content: prompt },
          );
        }
      }
      return true;
    });
  }

  reorderQueueItem(id: string, direction: "up" | "down"): boolean {
    const target = this.getQueueItem(id);
    if (target?.status !== "queued") return false;
    const queuedItems = this.listPendingQueue(target.agentId).filter((i) => i.status === "queued");
    const idx = queuedItems.findIndex((i) => i.id === id);
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    const swapItem = queuedItems[swapIdx];
    if (idx < 0 || !swapItem) return false;
    return this.#withTransaction(() => {
      this.#db
        .prepare("UPDATE message_queue SET position = ? WHERE id = ?")
        .run(swapItem.position, target.id);
      this.#db
        .prepare("UPDATE message_queue SET position = ? WHERE id = ?")
        .run(target.position, swapItem.id);
      return true;
    });
  }

  promoteQueueItemToFront(id: string): boolean {
    const target = this.getQueueItem(id);
    if (target?.status !== "queued") return false;
    return this.#withTransaction(() => {
      const minRow = this.#db
        .prepare(
          "SELECT MIN(position) AS min_pos FROM message_queue WHERE agent_id = ? AND status = 'queued' AND id != ?",
        )
        .get(target.agentId, id) as { min_pos: number | null } | undefined;
      if (minRow && typeof minRow.min_pos === "number" && target.position >= minRow.min_pos) {
        this.#db
          .prepare("UPDATE message_queue SET position = ? WHERE id = ? AND status = 'queued'")
          .run(minRow.min_pos - 1, id);
      }
      return true;
    });
  }

  // ---- Shared Channels & Agent Mailbox ----

  listChannels(): Channel[] {
    const rows = this.#db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM channel_unread WHERE channel_id=c.id) AS unread_count
         FROM channels c
         ORDER BY c.updated_at DESC`,
      )
      .all() as unknown as ChannelRow[];
    return rows.map(mapChannelRow);
  }

  getChannel(id: string): Channel | null {
    const row = this.#db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM channel_unread WHERE channel_id=c.id) AS unread_count
         FROM channels c
         WHERE c.id = ?`,
      )
      .get(id) as ChannelRow | undefined;
    return row ? mapChannelRow(row) : null;
  }

  createChannel(input: CreateChannelInput): Channel {
    const id = randomUUID();
    const now = nowIso();
    const members = Array.from(
      new Set([...(input.ownerAgentId ? [input.ownerAgentId] : []), ...(input.memberAgentIds ?? [])]),
    );
    this.#db
      .prepare(
        `INSERT INTO channels (
          id, name, topic, instructions, owner_agent_id, member_agent_ids_json,
          status, routing_mode, mirror_to_bridge, browser_policy, keep_memories_in_channel,
          goals_json, compacted_summary, last_read_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, '', ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.topic ?? "",
        input.instructions ?? "",
        input.ownerAgentId ?? null,
        JSON.stringify(members),
        input.routingMode ?? "lead",
        input.mirrorToBridge ? 1 : 0,
        input.browserPolicy ?? "shared",
        input.keepMemoriesInChannel === false ? 0 : 1,
        JSON.stringify(input.goals ?? []),
        // Entries written in the creation millisecond are unread until the first explicit read.
        new Date(Date.parse(now) - 1).toISOString(),
        now,
        now,
      );
    const created = this.getChannel(id);
    if (!created) throw new Error("Failed to create channel");
    return created;
  }

  updateChannel(input: UpdateChannelInput): Channel {
    return this.#withTransaction(() => {
      const existing = this.getChannel(input.id);
      if (!existing) throw new Error(`Channel not found: ${input.id}`);
      const nextName = input.name ?? existing.name;
      const nextTopic = input.topic ?? existing.topic;
      let nextOwner = input.ownerAgentId !== undefined ? input.ownerAgentId : existing.ownerAgentId;
      let nextMembers = Array.from(new Set(input.memberAgentIds ?? existing.memberAgentIds));
      if (input.ownerAgentId !== undefined) {
        if (nextOwner && !nextMembers.includes(nextOwner)) {
          nextMembers = [nextOwner, ...nextMembers];
        }
      } else if (input.memberAgentIds !== undefined && nextOwner && !nextMembers.includes(nextOwner)) {
        nextOwner = nextMembers[0] ?? null;
      }
      const nextStatus = input.status ?? existing.status;
      const nextRoutingMode = input.routingMode ?? existing.routingMode ?? "lead";
      const nextMirrorToBridge =
        input.mirrorToBridge !== undefined ? input.mirrorToBridge : Boolean(existing.mirrorToBridge);
      const nextInstructions = input.instructions !== undefined ? input.instructions : existing.instructions;
      const nextBrowserPolicy =
        input.browserPolicy !== undefined ? input.browserPolicy : existing.browserPolicy;
      const nextKeepMemories =
        input.keepMemoriesInChannel !== undefined
          ? input.keepMemoriesInChannel
          : existing.keepMemoriesInChannel;
      const nextGoals = input.goals !== undefined ? input.goals : existing.goals;

      this.#db
        .prepare(
          `UPDATE channels
           SET name = ?, topic = ?, instructions = ?, owner_agent_id = ?, member_agent_ids_json = ?,
               status = ?, routing_mode = ?, mirror_to_bridge = ?, browser_policy = ?, keep_memories_in_channel = ?, goals_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextName,
          nextTopic,
          nextInstructions,
          nextOwner,
          JSON.stringify(nextMembers),
          nextStatus,
          nextRoutingMode,
          nextMirrorToBridge ? 1 : 0,
          nextBrowserPolicy,
          nextKeepMemories ? 1 : 0,
          JSON.stringify(nextGoals),
          nowIso(),
          input.id,
        );
      return this.getChannel(input.id) ?? existing;
    });
  }

  markChannelRead(channelId: string, timestamp?: string, through?: string): Channel | null {
    const existing = this.getChannel(channelId);
    if (!existing) return null;
    return this.#withTransaction(() => {
      const cursor = through
        ? (this.#db
            .prepare("SELECT created_at,rowid AS seq FROM channel_messages WHERE id=? AND channel_id=?")
            .get(through, channelId) as { created_at: string; seq: number } | undefined)
        : undefined;
      if (through && !cursor) return existing;
      const readAt = cursor?.created_at ?? (timestamp?.trim() || nowIso());
      if (cursor || timestamp) {
        this.#db
          .prepare(`DELETE FROM channel_unread WHERE channel_id=? AND message_id IN (
          SELECT id FROM channel_messages WHERE channel_id=? AND (created_at,rowid)<=(?,?)
        )`)
          .run(channelId, channelId, readAt, cursor?.seq ?? Number.MAX_SAFE_INTEGER);
      } else {
        this.#db.prepare("DELETE FROM channel_unread WHERE channel_id=?").run(channelId);
      }
      this.#db
        .prepare("UPDATE channels SET last_read_at = MAX(COALESCE(last_read_at,''),?) WHERE id = ?")
        .run(readAt, channelId);
      return this.getChannel(channelId);
    });
  }

  countActiveChannelMessages(channelId: string): number {
    const row = this.#db
      .prepare("SELECT COUNT(*) AS cnt FROM channel_messages WHERE channel_id = ? AND archived = 0")
      .get(channelId) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  deleteChannel(id: string): boolean {
    return this.#withTransaction(() => {
      this.#db
        .prepare(
          "DELETE FROM bridge_chat_threads WHERE bridge_id IN (SELECT id FROM messaging_bridges WHERE target_type = 'channel' AND target_id = ?)",
        )
        .run(id);
      this.#db
        .prepare("DELETE FROM messaging_bridges WHERE target_type = 'channel' AND target_id = ?")
        .run(id);
      this.#db.prepare("DELETE FROM webhooks WHERE target_type = 'channel' AND target_id = ?").run(id);
      this.#db
        .prepare("DELETE FROM outbound_deliveries WHERE target_type = 'channel' AND target_id = ?")
        .run(id);
      this.#db
        .prepare(
          "UPDATE routines SET enabled=0, last_status='error', last_output_preview='Target channel deleted. Choose a new destination.' WHERE target_channel_id=?",
        )
        .run(id);
      const changed = this.#db.prepare("DELETE FROM channels WHERE id = ?").run(id).changes > 0;
      if (changed) {
        this.#db
          .prepare("DELETE FROM settings WHERE key IN (?, ?, ?, ?)")
          .run(
            `channel_instructions:${id}`,
            `channel_browser_policy:${id}`,
            `channel_keep_memories:${id}`,
            `channel_compacted_summary:${id}`,
          );
      }
      return changed;
    });
  }

  clearChannelMessages(channelId: string): boolean {
    return this.#withTransaction(() => {
      this.#db.prepare("DELETE FROM channel_messages WHERE channel_id = ?").run(channelId);
      this.#db
        .prepare("UPDATE channels SET compacted_summary = '', updated_at = ? WHERE id = ?")
        .run(nowIso(), channelId);
      return true;
    });
  }

  compactChannel(
    channelId: string,
    keepRecentCount = 8,
    options?: {
      onArchived?: (rows: ChannelMessage[]) => void;
      customSummary?: string;
    },
  ): Channel {
    const channel = this.getChannel(channelId);
    if (!channel) throw new Error(`Channel not found: ${channelId}`);
    const rows = this.#db
      .prepare(
        "SELECT rowid AS _rowid, * FROM channel_messages WHERE channel_id = ? AND archived=0 ORDER BY created_at ASC, _rowid ASC",
      )
      .all(channelId) as unknown as ChannelMessageRow[];
    const allMessages = rows.map(mapChannelMessageRow);
    if (allMessages.length <= keepRecentCount) {
      return channel;
    }

    const toCompact = allMessages.slice(0, allMessages.length - keepRecentCount).filter((m) => !m.pinned);
    if (toCompact.length === 0) {
      return channel;
    }
    const bulletLines = toCompact.map((m) => {
      const preview = m.content.replace(/\s+/g, " ").trim().slice(0, 220);
      return `- [${m.senderName}]: ${preview}`;
    });
    const synthesizedBlock = options?.customSummary?.trim()
      ? [
          `Compacted ${toCompact.length} earlier channel messages (${nowIso().slice(0, 16)}):`,
          options.customSummary.trim(),
        ].join("\n")
      : [
          `Compacted ${toCompact.length} earlier channel messages (${nowIso().slice(0, 16)}):`,
          ...summaryExcerpts(bulletLines),
        ].join("\n");

    const nextSummary = sliceBoundedUtf16Tail(
      [channel.compactedSummary ? `${channel.compactedSummary}\n` : "", synthesizedBlock]
        .filter(Boolean)
        .join("\n"),
      8_000,
    );

    this.#withTransaction(() => {
      const archive = this.#db.prepare("UPDATE channel_messages SET archived=1 WHERE id=?");
      for (const msg of toCompact) {
        archive.run(msg.id);
      }
      this.#db
        .prepare("UPDATE channels SET compacted_summary = ?, updated_at = ? WHERE id = ?")
        .run(nextSummary, nowIso(), channelId);
    });
    options?.onArchived?.(toCompact);
    return this.getChannel(channelId) ?? channel;
  }

  updateChannelCompactedSummary(channelId: string, nextSummary: string): Channel | null {
    const channel = this.getChannel(channelId);
    if (!channel) return null;
    this.#db
      .prepare("UPDATE channels SET compacted_summary = ?, updated_at = ? WHERE id = ?")
      .run(sliceBoundedUtf16Tail(nextSummary, 8_000), nowIso(), channelId);
    return this.getChannel(channelId);
  }

  *iterateChannelHistory(channelId: string): IterableIterator<ChannelMessage> {
    const rows = this.#db
      .prepare("SELECT * FROM channel_messages WHERE channel_id=? ORDER BY created_at, rowid")
      .iterate(channelId);
    for (const row of rows) yield mapChannelMessageRow(row as unknown as ChannelMessageRow);
  }

  listChannelMessages(
    channelId: string,
    limit = 200,
    options?: { before?: string; includeArchive?: boolean },
  ): ChannelMessage[] {
    const size = Math.max(1, Math.min(2000, Math.floor(limit) || 200));
    const cursor = options?.before
      ? (this.#db
          .prepare("SELECT rowid AS seq,created_at FROM channel_messages WHERE id=? AND channel_id=?")
          .get(options.before, channelId) as { seq: number; created_at: string } | undefined)
      : undefined;
    if (options?.before && !cursor) return [];
    const rows = this.#db
      .prepare(`SELECT * FROM channel_messages WHERE channel_id=?
    ${options?.includeArchive ? "" : "AND archived=0"} ${cursor ? "AND (created_at,rowid)<(?,?)" : ""}
    ORDER BY created_at DESC,rowid DESC LIMIT ?`)
      .all(
        channelId,
        ...(cursor ? [cursor.created_at, cursor.seq] : []),
        size,
      ) as unknown as ChannelMessageRow[];
    return rows.reverse().map(mapChannelMessageRow);
  }

  createChannelMessage(params: {
    channelId: string;
    senderType: "user" | "agent" | "system";
    senderId: string;
    senderName: string;
    content: string;
    replyToId?: string | null;
    mentions?: string[];
    attachments?: AttachmentRef[];
  }): ChannelMessage {
    const id = randomUUID();
    const now = nowIso();
    return this.#withTransaction(() => {
      this.#db
        .prepare(
          `INSERT INTO channel_messages (
            id, channel_id, sender_type, sender_id, sender_name, content,
            reply_to_id, mentions_json, reactions_json, attachments_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
        )
        .run(
          id,
          params.channelId,
          params.senderType,
          params.senderId,
          params.senderName,
          params.content,
          params.replyToId ?? null,
          JSON.stringify(params.mentions ?? []),
          JSON.stringify(params.attachments ?? []),
          now,
        );
      this.#db.prepare("UPDATE channels SET updated_at = ? WHERE id = ?").run(now, params.channelId);
      const row = this.#db.prepare("SELECT * FROM channel_messages WHERE id = ?").get(id) as
        | ChannelMessageRow
        | undefined;
      if (!row) throw new Error("Failed to read channel message");
      return mapChannelMessageRow(row);
    });
  }

  toggleChannelMessageReaction(messageId: string, emoji: string, actor = "user"): ChannelMessage | null {
    return this.#withTransaction(() => {
      const row = this.#db.prepare("SELECT * FROM channel_messages WHERE id = ?").get(messageId) as
        | ChannelMessageRow
        | undefined;
      if (!row) {
        return null;
      }
      const msg = mapChannelMessageRow(row);
      const reactions = { ...msg.reactions };
      const list = reactions[emoji] ?? [];
      if (list.includes(actor)) {
        const next = list.filter((a) => a !== actor);
        if (next.length === 0) delete reactions[emoji];
        else reactions[emoji] = next;
      } else {
        reactions[emoji] = [...list, actor];
      }
      this.#db
        .prepare("UPDATE channel_messages SET reactions_json = ? WHERE id = ?")
        .run(JSON.stringify(reactions), messageId);
      const updated = this.#db.prepare("SELECT * FROM channel_messages WHERE id = ?").get(messageId) as
        | ChannelMessageRow
        | undefined;
      return updated ? mapChannelMessageRow(updated) : null;
    });
  }

  getChannelMessage(messageId: string): ChannelMessage | null {
    const row = this.#db.prepare("SELECT * FROM channel_messages WHERE id = ?").get(messageId) as
      | ChannelMessageRow
      | undefined;
    return row ? mapChannelMessageRow(row) : null;
  }

  // Summaries may include generated prose, so redacting individual substrings is insufficient.
  // Rebuild a bounded excerpt from the surviving archive inside the mutation transaction.
  #refreshArchive(channelId: string): void {
    const rows = this.#db
      .prepare(
        "SELECT sender_name, content FROM channel_messages WHERE channel_id=? AND archived=1 ORDER BY created_at DESC, rowid DESC LIMIT 25",
      )
      .all(channelId) as Array<{ sender_name: string; content: string }>;
    const lines = rows
      .reverse()
      .map((row) => `- [${row.sender_name}]: ${row.content.replace(/\s+/g, " ").trim().slice(0, 220)}`);
    this.updateChannelCompactedSummary(
      channelId,
      lines.length ? ["Earlier channel messages:", ...lines].join("\n") : "",
    );
  }

  updateChannelMessage(messageId: string, content: string): ChannelMessage | null {
    return this.#withTransaction(() => {
      const existing = this.getChannelMessage(messageId);
      if (!existing) return null;
      const trimmed = content.trim();
      if (!trimmed && existing.attachments.length === 0) {
        throw new Error("Message content cannot be empty.");
      }
      const now = nowIso();
      this.#db
        .prepare("UPDATE channel_messages SET content = ?, edited_at = ? WHERE id = ?")
        .run(trimmed, now, messageId);
      if (this.#db.prepare("SELECT 1 FROM channel_messages WHERE id=? AND archived=1").get(messageId)) {
        this.#refreshArchive(existing.channelId);
      }
      this.#db.prepare("UPDATE channels SET updated_at = ? WHERE id = ?").run(now, existing.channelId);
      return this.getChannelMessage(messageId);
    });
  }

  deleteChannelMessage(messageId: string): ChannelMessage | null {
    return this.#withTransaction(() => {
      const existing = this.getChannelMessage(messageId);
      if (!existing) return null;
      const deleted = this.#db
        .prepare("DELETE FROM channel_messages WHERE id = ? RETURNING archived")
        .get(messageId);
      if (!deleted) return null;
      if (deleted.archived) this.#refreshArchive(existing.channelId);
      this.#db.prepare("UPDATE channels SET updated_at = ? WHERE id = ?").run(nowIso(), existing.channelId);
      return existing;
    });
  }

  toggleChannelMessagePin(messageId: string): ChannelMessage | null {
    return this.#withTransaction(() => {
      const existing = this.getChannelMessage(messageId);
      if (!existing) return null;
      const nextPinned = existing.pinned ? 0 : 1;
      this.#db.prepare("UPDATE channel_messages SET pinned = ? WHERE id = ?").run(nextPinned, messageId);
      return this.getChannelMessage(messageId);
    });
  }

  listPinnedChannelMessages(channelId: string, limit = 50): ChannelMessage[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit) || 50));
    const rows = this.#db
      .prepare(
        "SELECT * FROM channel_messages WHERE channel_id = ? AND pinned = 1 ORDER BY created_at DESC LIMIT ?",
      )
      .all(channelId, safeLimit) as unknown as ChannelMessageRow[];
    return rows.map(mapChannelMessageRow);
  }

  readChannelMessageWindow(
    channelId: string,
    aroundMessageId: string,
    before = 15,
    after = 15,
  ): ChannelMessage[] {
    const target = this.#db
      .prepare(
        "SELECT rowid AS _rowid, created_at FROM channel_messages WHERE channel_id = ? AND id = ? LIMIT 1",
      )
      .get(channelId, aroundMessageId) as { _rowid: number; created_at: string } | undefined;
    if (!target) return [];
    const safeBefore = Math.max(0, Math.min(100, Math.floor(before)));
    const safeAfter = Math.max(0, Math.min(100, Math.floor(after)));
    const beforeRows = (
      this.#db
        .prepare(
          `SELECT * FROM channel_messages
           WHERE channel_id = ? AND (created_at < ? OR (created_at = ? AND rowid <= ?))
           ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .all(
          channelId,
          target.created_at,
          target.created_at,
          target._rowid,
          safeBefore + 1,
        ) as unknown as ChannelMessageRow[]
    ).reverse();
    const afterRows =
      safeAfter > 0
        ? (this.#db
            .prepare(
              `SELECT * FROM channel_messages
               WHERE channel_id = ? AND (created_at > ? OR (created_at = ? AND rowid > ?))
               ORDER BY created_at ASC, rowid ASC LIMIT ?`,
            )
            .all(
              channelId,
              target.created_at,
              target.created_at,
              target._rowid,
              safeAfter,
            ) as unknown as ChannelMessageRow[])
        : [];
    return [...beforeRows, ...afterRows].map(mapChannelMessageRow);
  }

  searchChannelMessagesFts(
    channelId: string,
    query: string,
    limit = 40,
  ): Array<{
    messageId: string;
    channelId: string;
    senderType: "user" | "agent" | "system";
    senderId: string;
    senderName: string;
    createdAt: string;
    snippet: string;
    score: number;
    pinned: boolean;
  }> {
    const rawQuery = query.trim();
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit) || 40));
    if (!rawQuery) return [];

    const ftsQuery = buildSafeFtsQuery(rawQuery);
    const results: Array<{
      messageId: string;
      channelId: string;
      senderType: "user" | "agent" | "system";
      senderId: string;
      senderName: string;
      createdAt: string;
      snippet: string;
      score: number;
      pinned: boolean;
    }> = [];
    const seenIds = new Set<string>();

    if (ftsQuery) {
      try {
        const rows = this.#db
          .prepare(
            `SELECT
               m.id AS message_id,
               m.channel_id,
               m.sender_type,
               m.sender_id,
               m.sender_name,
               m.created_at,
               m.content,
               m.pinned,
               bm25(channel_messages_fts, 0.0, 0.0, 1.0, 2.0) AS rank_score
             FROM channel_messages_fts
             JOIN channel_messages m ON m.id = channel_messages_fts.message_id
             WHERE channel_messages_fts MATCH ? AND m.channel_id = ?
             ORDER BY rank_score ASC, m.created_at DESC
             LIMIT ?`,
          )
          .all(ftsQuery, channelId, safeLimit) as Array<{
          message_id: string;
          channel_id: string;
          sender_type: "user" | "agent" | "system";
          sender_id: string;
          sender_name: string;
          created_at: string;
          content: string;
          pinned?: number;
          rank_score: number;
        }>;

        for (const row of rows) {
          seenIds.add(row.message_id);
          results.push({
            messageId: row.message_id,
            channelId: row.channel_id,
            senderType: row.sender_type,
            senderId: row.sender_id,
            senderName: row.sender_name,
            createdAt: row.created_at,
            snippet: buildMatchSnippet(row.content, rawQuery, 260),
            score: Number.isFinite(row.rank_score) ? Math.round(Math.abs(row.rank_score) * 1000) / 1000 : 1,
            pinned: row.pinned === 1,
          });
        }
      } catch {
        // Fall through to deterministic LIKE fallback
      }
    }

    if (results.length < safeLimit) {
      const remaining = safeLimit - results.length;
      const likePattern = `%${rawQuery.replace(/[\\%_]/g, "\\$&")}%`;
      const likeRows = this.#db
        .prepare(
          `SELECT id AS message_id, channel_id, sender_type, sender_id, sender_name, created_at, content, pinned
           FROM channel_messages
           WHERE channel_id = ?
             AND (LOWER(content) LIKE LOWER(?) ESCAPE '\\' OR LOWER(sender_name) LIKE LOWER(?) ESCAPE '\\')
           ORDER BY created_at DESC
           LIMIT ?`,
        )
        .all(channelId, likePattern, likePattern, remaining + seenIds.size) as Array<{
        message_id: string;
        channel_id: string;
        sender_type: "user" | "agent" | "system";
        sender_id: string;
        sender_name: string;
        created_at: string;
        content: string;
        pinned?: number;
      }>;

      for (const row of likeRows) {
        if (seenIds.has(row.message_id)) continue;
        seenIds.add(row.message_id);
        results.push({
          messageId: row.message_id,
          channelId: row.channel_id,
          senderType: row.sender_type,
          senderId: row.sender_id,
          senderName: row.sender_name,
          createdAt: row.created_at,
          snippet: buildMatchSnippet(row.content, rawQuery, 260),
          score: 0.25,
          pinned: row.pinned === 1,
        });
        if (results.length >= safeLimit) break;
      }
    }

    return results;
  }

  listAgentMail(toAgentId?: string): AgentMailItem[] {
    const rows = toAgentId
      ? (this.#db
          .prepare("SELECT * FROM agent_mailbox WHERE to_agent_id = ? ORDER BY created_at DESC LIMIT 100")
          .all(toAgentId) as unknown as AgentMailRow[])
      : (this.#db
          .prepare("SELECT * FROM agent_mailbox ORDER BY created_at DESC LIMIT 100")
          .all() as unknown as AgentMailRow[]);
    return rows.map(mapAgentMailRow);
  }

  findAgentMailByIdempotencyKey(toAgentId: string, idempotencyKey: string): AgentMailItem | null {
    const cleanKey = idempotencyKey.trim();
    if (!cleanKey) return null;
    const row = this.#db
      .prepare("SELECT * FROM agent_mailbox WHERE to_agent_id = ? AND idempotency_key = ? LIMIT 1")
      .get(toAgentId, cleanKey) as AgentMailRow | undefined;
    return row ? mapAgentMailRow(row) : null;
  }

  createAgentMail(input: SendAgentMailInput): AgentMailItem {
    const idempotencyKey = input.idempotencyKey?.trim() || null;
    if (idempotencyKey) {
      const existing = this.findAgentMailByIdempotencyKey(input.toAgentId, idempotencyKey);
      if (existing) {
        return existing;
      }
    }
    const id = randomUUID();
    const now = nowIso();
    try {
      this.#db
        .prepare(
          `INSERT INTO agent_mailbox (
            id, from_agent_id, from_name, to_agent_id, subject, body, attachment_paths_json, status, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'unread', ?, ?)`,
        )
        .run(
          id,
          input.fromAgentId ?? null,
          input.fromName,
          input.toAgentId,
          input.subject,
          input.body,
          JSON.stringify(input.attachmentPaths ?? []),
          idempotencyKey,
          now,
        );
    } catch (err) {
      if (idempotencyKey) {
        const existing = this.findAgentMailByIdempotencyKey(input.toAgentId, idempotencyKey);
        if (existing) return existing;
      }
      throw err;
    }
    const row = this.#db.prepare("SELECT * FROM agent_mailbox WHERE id = ?").get(id) as
      | AgentMailRow
      | undefined;
    if (!row) throw new Error("Failed to create agent mail");
    return mapAgentMailRow(row);
  }
}

// Sample across the entire archive for the bounded offline preview, including both ends.
function summaryExcerpts(lines: string[]): string[] {
  return lines.length <= 25
    ? lines
    : Array.from({ length: 25 }, (_, i) => lines[Math.round((i * (lines.length - 1)) / 24)] ?? "");
}
