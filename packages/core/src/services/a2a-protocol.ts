import { randomUUID } from "node:crypto";
import type { Agent } from "@sapbot/contracts";

export interface A2AAgentSkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
  inputModes: string[];
  outputModes: string[];
}

export interface A2AAgentCard {
  name: string;
  description: string;
  url: string;
  version: string;
  protocolVersion: string;
  capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
    stateTransitionHistory: boolean;
  };
  authentication: {
    schemes: string[];
  };
  defaultInputModes: string[];
  defaultOutputModes: string[];
  skills: A2AAgentSkill[];
}

export type A2ATaskState = "submitted" | "working" | "completed" | "failed" | "canceled";

export interface A2ATaskMessage {
  role: "user" | "agent";
  parts: Array<{ type: "text"; text: string }>;
  timestamp: string;
}

export interface A2ATaskRecord {
  id: string;
  sessionId: string | null;
  agentId: string | null;
  status: {
    state: A2ATaskState;
    message?: string;
    timestamp: string;
  };
  history: A2ATaskMessage[];
  artifacts: Array<{
    name: string;
    parts: Array<{ type: "text"; text: string }>;
  }>;
  metadata: Record<string, unknown>;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface A2ATaskPersistence {
  upsertTask: (task: A2ATaskRecord, maxTasks?: number) => void;
  getTask: (id: string) => A2ATaskRecord | null;
  listTasks: (limit?: number) => A2ATaskRecord[];
}

export function isA2AEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.SAPBOT_A2A_ENABLED ?? "").trim().toLowerCase();
  return raw !== "0" && raw !== "false" && raw !== "off" && raw !== "no";
}

/**
 * Controls whether unauthenticated `GET /.well-known/agent.json` exposes internal agent
 * skill metadata (IDs, roles, provider tags). Defaults to `false` to prevent leaking
 * internal agent inventory pre-auth; authenticated `POST /api/a2a` (`agent/card`) always
 * returns the complete skill list.
 */
export function isPublicA2ASkillsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.SAPBOT_A2A_PUBLIC_SKILLS ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

export function buildA2AAgentCard(params: {
  hostName: string;
  baseUrl: string;
  version: string;
  agents: readonly Agent[];
  includeSkills?: boolean;
}): A2AAgentCard {
  const includeSkills = params.includeSkills ?? true;
  const skills: A2AAgentSkill[] = includeSkills
    ? params.agents.slice(0, 50).map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: (agent.description || agent.role || `SapBot agent (${agent.model})`).slice(0, 300),
        tags: [agent.providerId, agent.role || "agent"].filter(Boolean),
        inputModes: ["text/plain", "application/json"],
        outputModes: ["text/plain", "application/json"],
      }))
    : [];

  return {
    name: params.hostName || "SapBot",
    description:
      "Local-first multi-agent orchestration host supporting A2A task delegation, MCP tools, Swarms, and Daily Briefs.",
    url: `${params.baseUrl.replace(/\/+$/, "")}/api/a2a`,
    version: params.version || "0.9.1",
    protocolVersion: "0.2.0",
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: true,
    },
    authentication: {
      schemes: ["Bearer"],
    },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills,
  };
}

const MAX_A2A_TASKS = 200;

export interface A2ATaskManagerDeps {
  getAgentCard: (options?: { baseUrl?: string; includeSkills?: boolean }) => A2AAgentCard;
  listAgents: () => Agent[];
  isEstopEngaged: () => boolean;
  executeAgentPrompt?: (agentId: string, prompt: string, signal?: AbortSignal) => Promise<string>;
  abortAgent?: (agentId: string) => void;
  store?: A2ATaskPersistence;
}

function extractTextFromA2AParams(params: Record<string, unknown>): string {
  const msg = params.message as Record<string, unknown> | undefined;
  if (msg && Array.isArray(msg.parts)) {
    const texts = msg.parts
      .map((part) => {
        if (part && typeof part === "object") {
          const p = part as Record<string, unknown>;
          if (typeof p.text === "string") return p.text;
        }
        return "";
      })
      .filter(Boolean);
    if (texts.length > 0) return texts.join("\n").trim();
  }
  if (typeof params.prompt === "string") return params.prompt.trim();
  if (typeof params.input === "string") return params.input.trim();
  return "";
}

/**
 * Standards-compliant JSON-RPC 2.0 A2A Task Delegation manager with optional SQLite persistence
 * and race-safe cancellation semantics.
 */
export class A2ATaskManager {
  readonly #deps: A2ATaskManagerDeps;
  readonly #tasks = new Map<string, A2ATaskRecord>();
  readonly #aborts = new Map<string, AbortController>();
  readonly #canceledIds = new Set<string>();

  constructor(deps: A2ATaskManagerDeps) {
    this.#deps = deps;
  }

  getTask(id: string): A2ATaskRecord | null {
    const inMem = this.#tasks.get(id);
    if (inMem) return inMem;
    if (this.#deps.store) {
      const persisted = this.#deps.store.getTask(id);
      if (persisted) {
        this.#tasks.set(persisted.id, persisted);
        return persisted;
      }
    }
    return null;
  }

  listTasks(limit = 50): A2ATaskRecord[] {
    const safeLimit = Math.max(1, Math.min(200, limit));
    if (this.#deps.store) {
      return this.#deps.store.listTasks(safeLimit);
    }
    return Array.from(this.#tasks.values())
      .sort((a, b) => (b.status.timestamp > a.status.timestamp ? 1 : -1))
      .slice(0, safeLimit);
  }

  cancelTask(id: string): A2ATaskRecord | null {
    const task = this.getTask(id);
    if (!task) return null;
    if (
      task.status.state !== "completed" &&
      task.status.state !== "failed" &&
      task.status.state !== "canceled"
    ) {
      this.#canceledIds.add(id);
      const ctrl = this.#aborts.get(id);
      if (ctrl) {
        try {
          ctrl.abort("a2a_task_canceled");
        } catch {
          // ignore
        }
        this.#aborts.delete(id);
      }
      if (task.agentId) {
        try {
          this.#deps.abortAgent?.(task.agentId);
        } catch {
          // ignore
        }
      }
      task.status = {
        state: "canceled",
        message: "Canceled via A2A tasks/cancel",
        timestamp: new Date().toISOString(),
      };
      this.#storeTask(task);
    }
    return task;
  }

  async handleJsonRpc(raw: unknown, context?: { baseUrl?: string }): Promise<JsonRpcResponse> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request: expected JSON-RPC object." },
      };
    }

    const req = raw as Record<string, unknown>;
    const id = typeof req.id === "string" || typeof req.id === "number" ? req.id : null;
    if (req.jsonrpc !== "2.0" || typeof req.method !== "string" || !req.method.trim()) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Invalid Request: jsonrpc must be '2.0' and method is required." },
      };
    }

    const method = req.method.trim();
    const params =
      req.params && typeof req.params === "object" && !Array.isArray(req.params)
        ? (req.params as Record<string, unknown>)
        : {};

    if (method === "agent/card") {
      return {
        jsonrpc: "2.0",
        id,
        result: this.#deps.getAgentCard({ baseUrl: context?.baseUrl, includeSkills: true }),
      };
    }

    if (method === "tasks/list") {
      const limit = typeof params.limit === "number" ? params.limit : 50;
      return { jsonrpc: "2.0", id, result: { tasks: this.listTasks(limit) } };
    }

    if (method === "tasks/get") {
      const taskId = typeof params.id === "string" ? params.id.trim() : "";
      if (!taskId) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid params: id is required." } };
      }
      const task = this.getTask(taskId);
      if (!task) {
        return { jsonrpc: "2.0", id, error: { code: -32001, message: `Task "${taskId}" not found.` } };
      }
      return { jsonrpc: "2.0", id, result: task };
    }

    if (method === "tasks/cancel") {
      const taskId = typeof params.id === "string" ? params.id.trim() : "";
      if (!taskId) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid params: id is required." } };
      }
      const task = this.cancelTask(taskId);
      if (!task) {
        return { jsonrpc: "2.0", id, error: { code: -32001, message: `Task "${taskId}" not found.` } };
      }
      return { jsonrpc: "2.0", id, result: task };
    }

    if (method === "tasks/send") {
      if (this.#deps.isEstopEngaged()) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32002, message: "Emergency Stop (ESTOP) is engaged; task execution blocked." },
        };
      }
      const prompt = extractTextFromA2AParams(params);
      if (!prompt) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Invalid params: message.parts[].text or prompt is required." },
        };
      }
      const agents = this.#deps.listAgents();
      const requestedAgentId =
        typeof params.agentId === "string"
          ? params.agentId.trim()
          : typeof params.skillId === "string"
            ? params.skillId.trim()
            : "";
      const targetAgent = requestedAgentId
        ? (agents.find((a) => a.id === requestedAgentId) ?? null)
        : (agents[0] ?? null);
      if (requestedAgentId && !targetAgent) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown target agent/skill "${requestedAgentId}".` },
        };
      }

      const suppliedId = typeof params.id === "string" && params.id.trim() ? params.id.trim() : "";
      if (suppliedId && this.getTask(suppliedId)) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Task "${suppliedId}" already exists.` },
        };
      }
      const taskId = suppliedId || randomUUID();
      const now = new Date().toISOString();
      const task: A2ATaskRecord = {
        id: taskId,
        sessionId: typeof params.sessionId === "string" ? params.sessionId : null,
        agentId: targetAgent?.id ?? null,
        status: { state: "submitted", timestamp: now },
        history: [{ role: "user", parts: [{ type: "text", text: prompt }], timestamp: now }],
        artifacts: [],
        metadata:
          params.metadata && typeof params.metadata === "object" && !Array.isArray(params.metadata)
            ? (params.metadata as Record<string, unknown>)
            : {},
      };
      this.#storeTask(task);

      const executeNow =
        params.execute !== false && Boolean(this.#deps.executeAgentPrompt) && Boolean(targetAgent);
      if (executeNow && targetAgent && this.#deps.executeAgentPrompt) {
        const abortCtrl = new AbortController();
        this.#aborts.set(task.id, abortCtrl);
        task.status = { state: "working", timestamp: new Date().toISOString() };
        this.#storeTask(task);
        try {
          const reply = await this.#deps.executeAgentPrompt(targetAgent.id, prompt, abortCtrl.signal);
          if (
            this.#canceledIds.has(task.id) ||
            task.status.state === "canceled" ||
            abortCtrl.signal.aborted
          ) {
            task.status = {
              state: "canceled",
              message: task.status.message || "Canceled via A2A tasks/cancel",
              timestamp: new Date().toISOString(),
            };
          } else {
            const doneAt = new Date().toISOString();
            task.history.push({ role: "agent", parts: [{ type: "text", text: reply }], timestamp: doneAt });
            task.artifacts.push({ name: "response", parts: [{ type: "text", text: reply }] });
            task.status = { state: "completed", timestamp: doneAt };
          }
          this.#storeTask(task);
        } catch (err) {
          if (
            this.#canceledIds.has(task.id) ||
            task.status.state === "canceled" ||
            abortCtrl.signal.aborted
          ) {
            task.status = {
              state: "canceled",
              message: task.status.message || "Canceled via A2A tasks/cancel",
              timestamp: new Date().toISOString(),
            };
          } else {
            task.status = {
              state: "failed",
              message: err instanceof Error ? err.message : String(err),
              timestamp: new Date().toISOString(),
            };
          }
          this.#storeTask(task);
        } finally {
          this.#aborts.delete(task.id);
        }
      }

      return { jsonrpc: "2.0", id, result: task };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  #storeTask(task: A2ATaskRecord): void {
    this.#tasks.set(task.id, task);
    if (this.#tasks.size > MAX_A2A_TASKS) {
      const firstKey = this.#tasks.keys().next().value;
      if (firstKey) {
        this.#tasks.delete(firstKey);
        this.#canceledIds.delete(firstKey);
      }
    }
    this.#deps.store?.upsertTask(task, MAX_A2A_TASKS);
  }
}
