import type { LaunchSwarmInput, SwarmSessionDetail, SwarmWorkerRecord } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import {
  finalizeSubagentWorktree,
  prepareSubagentWorktree,
  type SubagentWorktreeHandle,
} from "../tools/subagent-worktree.js";

const DEFAULT_SWARM_WORKER_TIMEOUT_MS = 10 * 60_000;
const DEFAULT_SWARM_SYNTHESIS_TIMEOUT_MS = 3 * 60_000;

export interface SwarmServiceDeps {
  db: SapBotDatabase;
  isEstopEngaged?: () => boolean;
  workerTimeoutMs?: number;
  synthesisTimeoutMs?: number;
  runQuickPrompt: (
    agentId: string,
    prompt: string,
    history: [],
    overrides: {
      signal?: AbortSignal;
      nonInteractive?: boolean;
      workspacePathOverride?: string;
    },
  ) => Promise<string>;
}

/**
 * Orchestrates multi-agent Swarm sessions: 1 Coordinator + N parallel workers
 * sharing a persistent Swarm coordination board, with optional isolated Git worktrees.
 */
export class SwarmService {
  readonly #deps: SwarmServiceDeps;
  readonly #activeControllers = new Map<string, AbortController>();

  constructor(deps: SwarmServiceDeps) {
    this.#deps = deps;
  }

  dispose(): void {
    this.cancelAllActiveSwarms("Swarm service disposed.");
  }

  cancelAllActiveSwarms(reason = "Cancelled by Emergency Stop (ESTOP)."): number {
    const activeIds = Array.from(this.#activeControllers.keys());
    for (const id of activeIds) {
      const controller = this.#activeControllers.get(id);
      if (controller) {
        controller.abort();
        this.#activeControllers.delete(id);
      }
      const existing = this.#deps.db.swarms.getSwarmDetail(id);
      if (!existing) continue;
      for (const w of existing.workers) {
        if (w.status === "queued" || w.status === "running") {
          this.#deps.db.swarms.updateSwarmWorker(w.id, {
            status: "cancelled",
            error: reason,
            completedAt: new Date().toISOString(),
          });
        }
      }
      this.#deps.db.swarms.postBoardMessage(id, "coordinator", reason);
      this.#deps.db.swarms.updateSwarmSession(id, {
        status: "cancelled",
        summary: existing.summary || reason,
      });
    }
    return activeIds.length;
  }

  cancelSwarm(swarmId: string): SwarmSessionDetail | null {
    const controller = this.#activeControllers.get(swarmId);
    if (controller) {
      controller.abort();
      this.#activeControllers.delete(swarmId);
    }
    const existing = this.#deps.db.swarms.getSwarmDetail(swarmId);
    if (existing?.status !== "running") return existing;
    for (const w of existing.workers) {
      if (w.status === "queued" || w.status === "running") {
        this.#deps.db.swarms.updateSwarmWorker(w.id, {
          status: "cancelled",
          completedAt: new Date().toISOString(),
        });
      }
    }
    this.#deps.db.swarms.postBoardMessage(swarmId, "coordinator", "Swarm cancelled by Owner.");
    this.#deps.db.swarms.updateSwarmSession(swarmId, {
      status: "cancelled",
      summary: existing.summary || "Swarm was cancelled before completion.",
    });
    return this.#deps.db.swarms.getSwarmDetail(swarmId);
  }

  /**
   * Launches a Swarm session, executes all workers concurrently (with optional isolated
   * Git worktrees retained for diff/merge review), and runs a Coordinator synthesis pass.
   */
  async launchSwarm(
    input: LaunchSwarmInput,
    options?: { awaitCompletion?: boolean },
  ): Promise<SwarmSessionDetail> {
    if (this.#deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before launching a Swarm.");
    }
    const detail = this.#deps.db.swarms.createSwarmSession(input);
    const controller = new AbortController();
    this.#activeControllers.set(detail.id, controller);

    const runPromise = this.#executeSwarm(detail, controller.signal).finally(() => {
      if (this.#activeControllers.get(detail.id) === controller) {
        this.#activeControllers.delete(detail.id);
      }
    });

    if (options?.awaitCompletion !== false) {
      await runPromise;
      return this.#deps.db.swarms.getSwarmDetail(detail.id) ?? detail;
    }

    void runPromise.catch(() => {});
    return detail;
  }

  async #executeSwarm(detail: SwarmSessionDetail, signal: AbortSignal): Promise<void> {
    const runWorker = async (worker: SwarmWorkerRecord): Promise<void> => {
      if (signal.aborted) {
        this.#deps.db.swarms.updateSwarmWorker(worker.id, {
          status: "cancelled",
          completedAt: new Date().toISOString(),
        });
        return;
      }

      const agent = this.#deps.db.getAgent(worker.agentId);
      if (!agent) {
        this.#deps.db.swarms.updateSwarmWorker(worker.id, {
          status: "failed",
          error: `Worker agent "${worker.agentId}" not found.`,
          completedAt: new Date().toISOString(),
        });
        return;
      }

      let workspaceOverride: string | undefined;
      let worktreeHandle: SubagentWorktreeHandle | null = null;
      let worktreeBranch: string | null = null;
      let worktreePath: string | null = null;

      if (worker.workspaceMode === "worktree") {
        try {
          if (agent.workspacePath)
            worktreeHandle = await prepareSubagentWorktree(agent.workspacePath, `swarm-${worker.name}`);
        } catch {
          // Setup can fail on a missing commit, permissions or an unavailable Git binary.
        }
        if (!worktreeHandle) {
          const error =
            "Could not create an isolated Git worktree. Check the repository, HEAD and write permissions before retrying.";
          this.#deps.db.swarms.updateSwarmWorker(worker.id, {
            status: "failed",
            error,
            completedAt: new Date().toISOString(),
          });
          this.#deps.db.swarms.postBoardMessage(detail.id, worker.name, error);
          return;
        }
        workspaceOverride = worktreeHandle.worktreePath;
        worktreeBranch = worktreeHandle.branchName;
        worktreePath = worktreeHandle.worktreePath;
      }

      this.#deps.db.swarms.updateSwarmWorker(worker.id, {
        status: "running",
        worktreeBranch,
        worktreePath,
        startedAt: new Date().toISOString(),
      });
      this.#deps.db.swarms.postBoardMessage(
        detail.id,
        worker.name,
        `Started task${worktreeBranch ? ` in isolated worktree ${worktreeBranch}` : ""}: ${worker.taskBrief.slice(0, 200)}`,
      );

      const workerPrompt = [
        `<swarm_assignment swarm_id="${detail.id}" worker="${worker.name}">`,
        `Swarm Goal: ${detail.goal}`,
        `Your Assignment: ${worker.taskBrief}`,
        worktreeBranch ? `Isolated Git Worktree Branch: ${worktreeBranch}` : "",
        "You may coordinate with sibling workers using swarm_read_board and swarm_post_board (discoverable via tool_search).",
        "Return a clear, concrete summary of what you completed and any artifacts/files changed.",
        "</swarm_assignment>",
      ]
        .filter(Boolean)
        .join("\n");

      const workerTimeoutMs = Math.max(5_000, this.#deps.workerTimeoutMs ?? DEFAULT_SWARM_WORKER_TIMEOUT_MS);
      const workerSignal = AbortSignal.any([signal, AbortSignal.timeout(workerTimeoutMs)]);

      try {
        const output = await this.#deps.runQuickPrompt(worker.agentId, workerPrompt, [], {
          signal: workerSignal,
          nonInteractive: true,
          workspacePathOverride: workspaceOverride,
        });
        if (signal.aborted) return;
        this.#deps.db.swarms.updateSwarmWorker(worker.id, {
          status: "completed",
          output,
          completedAt: new Date().toISOString(),
        });
        this.#deps.db.swarms.postBoardMessage(detail.id, worker.name, `Completed:\n${output.slice(0, 2000)}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const status = signal.aborted ? "cancelled" : "failed";
        this.#deps.db.swarms.updateSwarmWorker(worker.id, {
          status,
          error: msg,
          completedAt: new Date().toISOString(),
        });
        this.#deps.db.swarms.postBoardMessage(detail.id, worker.name, `${status.toUpperCase()}: ${msg}`);
      } finally {
        if (worktreeHandle) {
          const finalized = await finalizeSubagentWorktree(worktreeHandle);
          if (!finalized.kept) {
            this.#deps.db.swarms.updateSwarmWorker(worker.id, {
              worktreeBranch: null,
              worktreePath: null,
            });
          }
        }
      }
    };

    // Execute all Swarm workers concurrently
    await Promise.allSettled(detail.workers.map((w) => runWorker(w)));

    if (signal.aborted) {
      this.#deps.db.swarms.updateSwarmSession(detail.id, {
        status: "cancelled",
        summary: "Swarm cancelled.",
      });
      return;
    }

    const latest = this.#deps.db.swarms.getSwarmDetail(detail.id);
    if (!latest) return;

    const completedWorkers = latest.workers.filter((w) => w.status === "completed");
    const failedWorkers = latest.workers.filter((w) => w.status === "failed");
    const allFailed = latest.workers.length > 0 && failedWorkers.length === latest.workers.length;
    const perWorkerCap = Math.max(800, Math.floor(12_000 / Math.max(1, latest.workers.length)));
    const workerDigest = latest.workers
      .map((w) => {
        const rawBody = w.output || w.error || "(no output)";
        const boundedBody =
          rawBody.length > perWorkerCap
            ? `${rawBody.slice(0, perWorkerCap - 24)}… [truncated ${rawBody.length} chars]`
            : rawBody;
        return `### Worker ${w.name} (${w.status}${w.worktreeBranch ? `, branch: ${w.worktreeBranch}` : ""})\n${boundedBody}`;
      })
      .join("\n\n");

    const partialHeader =
      failedWorkers.length > 0 && completedWorkers.length > 0
        ? `Partial completion (${completedWorkers.length}/${latest.workers.length} succeeded, ${failedWorkers.length} failed: ${failedWorkers.map((w) => w.name).join(", ")}).`
        : "";

    if (allFailed) {
      this.#deps.db.swarms.updateSwarmSession(detail.id, { status: "failed", summary: workerDigest });
      return;
    }
    let summary = partialHeader ? `${partialHeader}\n\n${workerDigest}` : workerDigest;
    try {
      const synthPrompt = [
        `<swarm_synthesis swarm_id="${detail.id}">`,
        `Goal: ${detail.goal}`,
        partialHeader || `All ${completedWorkers.length} workers succeeded.`,
        "Worker results (balanced per-worker excerpts):",
        workerDigest.slice(0, 12_500),
        "Synthesize one crisp executive summary for the Owner highlighting completed results, any branches/worktrees ready to merge, and explicitly listing every failed worker item.",
        "</swarm_synthesis>",
      ].join("\n\n");
      const synthesisTimeoutMs = Math.max(
        50,
        this.#deps.synthesisTimeoutMs ?? DEFAULT_SWARM_SYNTHESIS_TIMEOUT_MS,
      );
      const synthSignal = AbortSignal.any([signal, AbortSignal.timeout(synthesisTimeoutMs)]);
      const synth = await this.#deps.runQuickPrompt(detail.coordinatorAgentId, synthPrompt, [], {
        signal: synthSignal,
        nonInteractive: true,
      });
      if (synth.trim()) {
        summary = partialHeader ? `${partialHeader}\n\n${synth.trim()}` : synth.trim();
      }
    } catch {
      // Keep workerDigest fallback if coordinator synthesis fails
    }

    if (signal.aborted || this.#deps.db.swarms.getSwarmDetail(detail.id)?.status !== "running") return;
    this.#deps.db.swarms.postBoardMessage(
      detail.id,
      "coordinator",
      `Final Summary:\n${summary.slice(0, 3000)}`,
    );
    this.#deps.db.swarms.updateSwarmSession(detail.id, {
      status: "completed",
      summary,
    });
  }

  /**
   * Re-runs only failed workers in a Swarm session without repeating workers that already succeeded.
   */
  async retryFailedWorkers(swarmId: string): Promise<SwarmSessionDetail | null> {
    if (this.#deps.isEstopEngaged?.()) {
      throw new Error("Emergency Stop (ESTOP) is active. Release ESTOP before retrying Swarm workers.");
    }
    const existing = this.#deps.db.swarms.getSwarmDetail(swarmId);
    if (!existing) return null;
    if (this.#activeControllers.has(swarmId)) return existing;
    const failed = existing.workers.filter((w) => w.status === "failed");
    if (failed.length === 0) return existing;

    const reopened = this.#deps.db.swarms.reopenSwarmSessionForRetry(swarmId);
    if (!reopened) return existing;
    this.#deps.db.swarms.postBoardMessage(
      swarmId,
      "coordinator",
      `Retrying ${failed.length} failed worker(s): ${failed.map((w) => w.name).join(", ")}`,
    );

    const controller = new AbortController();
    this.#activeControllers.set(swarmId, controller);
    try {
      const updatedDetail = this.#deps.db.swarms.getSwarmDetail(swarmId);
      if (!updatedDetail) return null;
      const retryOnly: SwarmSessionDetail = {
        ...updatedDetail,
        workers: updatedDetail.workers.filter((w) => w.status === "queued"),
      };
      await this.#executeSwarm(retryOnly, controller.signal);
      return this.#deps.db.swarms.getSwarmDetail(swarmId);
    } finally {
      this.#activeControllers.delete(swarmId);
    }
  }
}
