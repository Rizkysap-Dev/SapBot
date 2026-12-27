import type { Thread, WsServerEvent } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";

export interface ThreadApplicationServiceDeps {
  db: SapBotDatabase;
  emit: (event: WsServerEvent) => void;
  clearToolThreadScope: (threadId: string) => void;
  reconcileClearedThread: (agentId: string) => void;
  clearCompactionThreadState: (threadId: string) => void;
}

/**
 * Domain application service owning thread lifecycle operations (create, rename,
 * hide, pin, clear, delete, and branch) so the orchestrator stays a thin facade
 * while preserving exact transactional event ordering.
 */
export class ThreadApplicationService {
  readonly #deps: ThreadApplicationServiceDeps;

  constructor(deps: ThreadApplicationServiceDeps) {
    this.#deps = deps;
  }

  listThreads(agentId: string): Thread[] {
    return this.#deps.db.listThreads(agentId);
  }

  clearThreadMessages(threadId: string): Thread {
    const updated = this.#deps.db.clearThreadMessages(threadId);
    this.#deps.clearToolThreadScope(threadId);
    this.#deps.reconcileClearedThread(updated.agentId);
    this.#deps.emit({ type: "thread.upserted", historyChanged: true, thread: updated });
    return updated;
  }

  createThread(agentId: string, title?: string): Thread {
    const agent = this.#deps.db.getAgent(agentId);
    const existing = this.#deps.db.listThreads(agentId);
    if (existing.length >= 1 && agent && !agent.allowNewChat) {
      throw new Error(`New chats are disabled for agent "${agent.name}".`);
    }
    const resolvedTitle = title?.trim() || `Thread ${existing.length + 1}`;
    const thread = this.#deps.db.createThread(agentId, resolvedTitle);
    const refreshedAgent = this.#deps.db.getAgent(agentId);
    if (refreshedAgent) {
      this.#deps.emit({ type: "agent.upserted", agent: refreshedAgent });
    }
    this.#deps.emit({ type: "thread.upserted", thread });
    return thread;
  }

  renameThread(threadId: string, title: string): Thread {
    const updated = this.#deps.db.renameThread(threadId, title);
    this.#deps.emit({ type: "thread.upserted", thread: updated });
    return updated;
  }

  setThreadHidden(threadId: string, isHidden: boolean): Thread {
    const updated = this.#deps.db.setThreadHidden(threadId, isHidden);
    this.#deps.emit({ type: "thread.upserted", thread: updated });
    return updated;
  }

  setThreadPinned(threadId: string, isPinned: boolean): Thread {
    const updated = this.#deps.db.setThreadPinned(threadId, isPinned);
    this.#deps.emit({ type: "thread.upserted", thread: updated });
    return updated;
  }

  deleteThread(threadId: string): boolean {
    const existing = this.#deps.db.getThread(threadId);
    this.#deps.clearToolThreadScope(threadId);
    this.#deps.clearCompactionThreadState(threadId);
    const ok = this.#deps.db.deleteThread(threadId);
    if (ok && existing) {
      const agent = this.#deps.db.getAgent(existing.agentId);
      if (agent) {
        this.#deps.emit({ type: "agent.upserted", agent });
      }
    }
    return ok;
  }

  branchThread(threadId: string, upToMessageId?: string, title?: string): Thread {
    const branched = this.#deps.db.branchThread(threadId, upToMessageId, title);
    const agent = this.#deps.db.getAgent(branched.agentId);
    if (agent) {
      this.#deps.emit({ type: "agent.upserted", agent });
    }
    this.#deps.emit({ type: "thread.upserted", thread: branched });
    return branched;
  }
}
