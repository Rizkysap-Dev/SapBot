import type {
  Agent,
  RoutineItem,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowStepResult,
} from "@sapbot/contracts";
import { computeNextRunIso } from "../runtime/cron.js";

/**
 * Evaluates a workflow Condition node expression safely without arbitrary code execution.
 * Supports:
 * - `equals:<expected>` (case-insensitive trimmed string match)
 * - `contains:<substring>`
 * - `regex:<pattern>`
 * - `minlen:<number>`
 * - `notempty` / `truthy` (default when empty)
 */
const MAX_CONDITION_REGEX_LENGTH = 256;
const MAX_CONDITION_REGEX_INPUT = 8_192;
const DEFAULT_WORKFLOW_NODE_TIMEOUT_MS = 5 * 60_000;

function readTrailingQuantifier(
  pattern: string,
  idx: number,
): { hasRepetition: boolean; endIdx: number } | null {
  const ch = pattern[idx];
  if (ch === "+" || ch === "*") {
    const endIdx = pattern[idx + 1] === "?" || pattern[idx + 1] === "+" ? idx + 2 : idx + 1;
    return { hasRepetition: true, endIdx };
  }
  if (ch === "?") {
    const endIdx = pattern[idx + 1] === "?" ? idx + 2 : idx + 1;
    return { hasRepetition: false, endIdx };
  }
  if (ch === "{") {
    const braceClose = pattern.indexOf("}", idx + 1);
    if (braceClose > idx + 1) {
      const inner = pattern.slice(idx + 1, braceClose);
      if (/^\d+(?:,\d*)?$/.test(inner)) {
        const [minStr, maxStr] = inner.split(",");
        const min = Number(minStr);
        const hasRepetition = maxStr === "" || Number(maxStr ?? min) > 1 || min > 1;
        const endIdx = pattern[braceClose + 1] === "?" ? braceClose + 2 : braceClose + 1;
        return { hasRepetition, endIdx };
      }
    }
  }
  return null;
}

export function isUnsafeRegexPattern(pattern: string): boolean {
  if (pattern.length > MAX_CONDITION_REGEX_LENGTH) return true;
  // Reject backreferences which make regex matching NP-complete in general
  if (/\\[1-9]|\\k</.test(pattern)) return true;

  const stack: Array<{ hasQuantifier: boolean; hasAlternation: boolean }> = [];
  let inCharClass = false;
  let consecutiveWildcards = 0;

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (!ch) continue;
    if (ch === "\\") {
      consecutiveWildcards = 0;
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      consecutiveWildcards = 0;
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      consecutiveWildcards = 0;
      stack.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === "|") {
      consecutiveWildcards = 0;
      const top = stack[stack.length - 1];
      if (top) top.hasAlternation = true;
      continue;
    }
    if (ch === ")") {
      consecutiveWildcards = 0;
      const frame = stack.pop();
      const quant = readTrailingQuantifier(pattern, i + 1);
      if (quant) {
        if (quant.hasRepetition && frame && (frame.hasQuantifier || frame.hasAlternation)) {
          return true;
        }
        const parent = stack[stack.length - 1];
        if (parent && (quant.hasRepetition || frame?.hasQuantifier)) {
          parent.hasQuantifier = true;
        }
        i = quant.endIdx - 1;
      } else if (frame?.hasQuantifier) {
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
      }
      continue;
    }
    if (ch === ".") {
      const quant = readTrailingQuantifier(pattern, i + 1);
      if (quant?.hasRepetition) {
        consecutiveWildcards += 1;
        if (consecutiveWildcards >= 2) return true;
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
        i = quant.endIdx - 1;
        continue;
      }
    }
    const quant = readTrailingQuantifier(pattern, i + 1);
    if (quant) {
      if (quant.hasRepetition) {
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
      }
      i = quant.endIdx - 1;
    } else if (ch !== "^" && ch !== "$") {
      consecutiveWildcards = 0;
    }
  }

  return false;
}

export function evaluateWorkflowCondition(expr: string, input: string): boolean {
  const trimmed = expr.trim();
  if (!trimmed || trimmed === "truthy" || trimmed === "notempty") {
    return input.trim().length > 0 && !/^(false|no|0|none|fail|failed|rejected)$/i.test(input.trim());
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("equals:")) {
    return input.trim().toLowerCase() === trimmed.slice(7).trim().toLowerCase();
  }
  if (lower.startsWith("contains:")) {
    return input.toLowerCase().includes(trimmed.slice(9).trim().toLowerCase());
  }
  if (lower.startsWith("regex:")) {
    const pattern = trimmed.slice(6).trim();
    if (!pattern) return false;
    if (isUnsafeRegexPattern(pattern)) {
      return input.slice(0, MAX_CONDITION_REGEX_INPUT).toLowerCase().includes(pattern.toLowerCase());
    }
    try {
      const rx = new RegExp(pattern, "i");
      return rx.test(input.slice(0, MAX_CONDITION_REGEX_INPUT));
    } catch {
      return false;
    }
  }
  if (lower.startsWith("minlen:")) {
    const threshold = Number.parseInt(trimmed.slice(7).trim(), 10);
    return Number.isFinite(threshold) ? input.trim().length >= threshold : input.trim().length > 0;
  }
  return input.toLowerCase().includes(lower);
}

export function validateWorkflowDag(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): { valid: true; orderedNodes: WorkflowNode[] } | { valid: false; error: string } {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, WorkflowEdge[]>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }

  for (const edge of edges) {
    if (!byId.has(edge.fromNodeId) || !byId.has(edge.toNodeId)) {
      return {
        valid: false,
        error: `Workflow edge "${edge.id}" references missing node (${edge.fromNodeId} -> ${edge.toNodeId}).`,
      };
    }
    if (edge.fromNodeId === edge.toNodeId) {
      return {
        valid: false,
        error: `Workflow contains self-loop edge on node "${edge.fromNodeId}".`,
      };
    }
    inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1);
    outgoing.get(edge.fromNodeId)?.push(edge);
  }

  const queue: WorkflowNode[] = nodes
    .filter((node) => (inDegree.get(node.id) ?? 0) === 0)
    .sort((a, b) => (a.kind === "trigger" ? -1 : b.kind === "trigger" ? 1 : a.x - b.x));

  const visited = new Set<string>();
  const orderedNodes: WorkflowNode[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current.id)) continue;
    visited.add(current.id);
    orderedNodes.push(current);

    for (const edge of outgoing.get(current.id) ?? []) {
      const nextDegree = (inDegree.get(edge.toNodeId) ?? 1) - 1;
      inDegree.set(edge.toNodeId, nextDegree);
      if (nextDegree <= 0) {
        const nextNode = byId.get(edge.toNodeId);
        if (nextNode && !visited.has(nextNode.id)) {
          queue.push(nextNode);
        }
      }
    }
  }

  if (visited.size < nodes.length) {
    const cycleNodes = nodes.filter((n) => !visited.has(n.id)).map((n) => n.title || n.id);
    return {
      valid: false,
      error: `Workflow graph contains a cycle involving: ${cycleNodes.join(", ")}.`,
    };
  }

  return { valid: true, orderedNodes };
}

/**
 * Computes a deterministic topological execution order for a DAG of WorkflowNodes.
 * Cycles are broken gracefully by appending unvisited remaining nodes at the end.
 */
export function sortWorkflowNodesTopologically(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, WorkflowEdge[]>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }

  for (const edge of edges) {
    if (!byId.has(edge.fromNodeId) || !byId.has(edge.toNodeId)) continue;
    inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1);
    outgoing.get(edge.fromNodeId)?.push(edge);
  }

  const queue: WorkflowNode[] = nodes
    .filter((node) => (inDegree.get(node.id) ?? 0) === 0)
    .sort((a, b) => (a.kind === "trigger" ? -1 : b.kind === "trigger" ? 1 : a.x - b.x));

  const visited = new Set<string>();
  const ordered: WorkflowNode[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current.id)) continue;
    visited.add(current.id);
    ordered.push(current);

    for (const edge of outgoing.get(current.id) ?? []) {
      const nextDegree = (inDegree.get(edge.toNodeId) ?? 1) - 1;
      inDegree.set(edge.toNodeId, nextDegree);
      if (nextDegree <= 0) {
        const nextNode = byId.get(edge.toNodeId);
        if (nextNode && !visited.has(nextNode.id)) {
          queue.push(nextNode);
        }
      }
    }
  }

  for (const node of nodes) {
    if (!visited.has(node.id)) {
      ordered.push(node);
    }
  }
  return ordered;
}

export interface WorkflowDagRunnerHooks {
  runAgentPrompt: (params: {
    agentId: string;
    prompt: string;
    overrideProviderId?: string | null;
    overrideModel?: string | null;
    signal?: AbortSignal;
  }) => Promise<string>;
  requestApproval: (params: {
    workflowName: string;
    nodeTitle: string;
    previewText: string;
    agentId: string;
    signal?: AbortSignal;
  }) => Promise<boolean>;
  deliverOutput: (params: {
    targetType: "none" | "channel" | "bridge" | "webhook";
    targetId: string | null;
    content: string;
    stepId?: string;
    deliveryKey?: string | null;
    signal?: AbortSignal;
  }) => Promise<void> | Promise<{ deliveredImmediately: boolean; deliveryId?: string } | undefined>;
  onProgress: (results: WorkflowStepResult[]) => void;
  signal?: AbortSignal;
  nodeTimeoutMs?: number;
  runId?: string;
  previousResults?: WorkflowStepResult[];
  confirmUncertainSideEffects?: boolean;
  rerunUncertainStepIds?: readonly string[];
  hasCompletedDelivery?: (deliveryKey: string) => boolean | Promise<boolean>;
  triggerNodeId?: string;
}

async function runWithAbortAndTimeout<T>(
  promiseFactory: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<T> {
  if (parentSignal?.aborted) {
    throw new Error("Workflow execution was aborted.");
  }
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parentSignal?.reason ?? new Error("Workflow aborted"));
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promiseFactory(controller.signal),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(`Workflow step timed out after ${timeoutMs}ms.`);
          controller.abort(timeoutErr);
          reject(timeoutErr);
        }, timeoutMs);
        controller.signal.addEventListener(
          "abort",
          () => {
            reject(
              controller.signal.reason instanceof Error
                ? controller.signal.reason
                : new Error("Workflow execution was aborted."),
            );
          },
          { once: true },
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

/**
 * Executes either a DAG (`workflow.nodes` + `workflow.edges`) or legacy sequential `workflow.steps`.
 */
export async function executeWorkflowGraph(
  workflow: Workflow,
  initialInput: string,
  fallbackAgentId: string,
  hooks: WorkflowDagRunnerHooks,
): Promise<{
  status: "completed" | "interrupted" | "failed";
  results: WorkflowStepResult[];
  finalOutput: string;
}> {
  const nodeTimeoutMs = Math.max(1_000, hooks.nodeTimeoutMs ?? DEFAULT_WORKFLOW_NODE_TIMEOUT_MS);
  const previousByStepId = new Map((hooks.previousResults ?? []).map((prev) => [prev.stepId, prev] as const));
  const confirmedUncertainIds = new Set(hooks.rerunUncertainStepIds ?? []);
  const allowAllUncertain = Boolean(hooks.confirmUncertainSideEffects);

  const checkUncertainGuard = (prev: WorkflowStepResult | undefined, stepTitle: string): void => {
    if (prev?.status !== "interrupted") return;
    if (prev.sideEffectStatus === "none" || prev.sideEffectStatus === "confirmed") return;
    if (!allowAllUncertain && !confirmedUncertainIds.has(prev.stepId)) {
      throw new Error(
        `Workflow step "${stepTitle}" (${prev.stepId}) was interrupted with uncertain side effects. Explicit owner confirmation is required before re-running it.`,
      );
    }
  };

  if (workflow.nodes.length === 0) {
    const results: WorkflowStepResult[] = workflow.steps.map((s) => {
      const prev = previousByStepId.get(s.id);
      if (prev?.status === "completed") {
        return { ...prev };
      }
      return {
        stepId: s.id,
        stepName: s.name,
        agentId: s.agentId,
        status: prev?.status === "interrupted" ? "interrupted" : "pending",
        output: prev?.status === "interrupted" ? prev.output : "",
        startedAt: prev?.startedAt ?? null,
        completedAt: null,
        sideEffectStatus: prev?.sideEffectStatus,
        deliveryKey: prev?.deliveryKey ?? null,
      };
    });

    for (const s of workflow.steps) {
      checkUncertainGuard(previousByStepId.get(s.id), s.name);
    }

    let prevOutput = initialInput;
    for (let i = 0; i < workflow.steps.length; i += 1) {
      const step = workflow.steps[i];
      const slot = results[i];
      if (!step || !slot) continue;
      if (slot.status === "completed") {
        prevOutput = slot.output;
        continue;
      }
      if (hooks.signal?.aborted) {
        slot.status = "failed";
        slot.output = "Workflow execution was aborted.";
        slot.completedAt = new Date().toISOString();
        hooks.onProgress([...results]);
        return { status: "failed", results, finalOutput: prevOutput };
      }
      slot.status = "running";
      slot.sideEffectStatus = "uncertain";
      slot.startedAt = new Date().toISOString();
      slot.completedAt = null;
      hooks.onProgress([...results]);

      try {
        const prompt = step.promptTemplate
          .replace(/\{\{\s*input\s*\}\}/gi, () => initialInput)
          .replace(/\{\{\s*(?:prev|previous)\s*\}\}/gi, () => prevOutput);
        const answer = await runWithAbortAndTimeout(
          (signal) =>
            hooks.runAgentPrompt({
              agentId: step.agentId,
              prompt,
              signal,
            }),
          nodeTimeoutMs,
          hooks.signal,
        );
        prevOutput = answer;
        slot.status = "completed";
        slot.sideEffectStatus = "confirmed";
        slot.output = answer;
        slot.completedAt = new Date().toISOString();
        hooks.onProgress([...results]);
      } catch (err) {
        slot.status = "failed";
        slot.output = err instanceof Error ? err.message : "Step execution error";
        slot.completedAt = new Date().toISOString();
        hooks.onProgress([...results]);
        return { status: "failed", results, finalOutput: prevOutput };
      }
    }
    return { status: "completed", results, finalOutput: prevOutput };
  }

  const validation = validateWorkflowDag(workflow.nodes, workflow.edges);
  if (!validation.valid) {
    const failedResults: WorkflowStepResult[] = workflow.nodes.map((n, index) => ({
      stepId: n.id,
      stepName: n.title,
      agentId: n.agentId ?? fallbackAgentId,
      status: index === 0 ? "failed" : "pending",
      output: index === 0 ? validation.error : "",
      startedAt: index === 0 ? new Date().toISOString() : null,
      completedAt: index === 0 ? new Date().toISOString() : null,
    }));
    hooks.onProgress(failedResults);
    return { status: "failed", results: failedResults, finalOutput: validation.error };
  }

  const orderedNodes = validation.orderedNodes;
  for (const node of orderedNodes) {
    const prev = previousByStepId.get(node.id);
    if (
      node.kind === "trigger" ||
      node.kind === "prompt" ||
      node.kind === "condition" ||
      node.kind === "note" ||
      node.kind === "approval"
    ) {
      continue;
    }
    if (node.kind === "output" && prev?.deliveryKey && hooks.hasCompletedDelivery) {
      const delivered = await hooks.hasCompletedDelivery(prev.deliveryKey);
      if (delivered) continue;
    }
    checkUncertainGuard(prev, node.title);
  }

  const incomingEdges = new Map<string, WorkflowEdge[]>();
  const outgoingEdges = new Map<string, WorkflowEdge[]>();
  for (const node of orderedNodes) {
    incomingEdges.set(node.id, []);
    outgoingEdges.set(node.id, []);
  }
  for (const edge of workflow.edges) {
    incomingEdges.get(edge.toNodeId)?.push(edge);
    outgoingEdges.get(edge.fromNodeId)?.push(edge);
  }

  const results: WorkflowStepResult[] = orderedNodes.map((n) => {
    const prev = previousByStepId.get(n.id);
    if (prev?.status === "completed") {
      return { ...prev };
    }
    return {
      stepId: n.id,
      stepName: n.title,
      agentId: n.agentId ?? fallbackAgentId,
      status: prev?.status === "interrupted" ? "interrupted" : "pending",
      output: prev?.status === "interrupted" ? prev.output : "",
      startedAt: prev?.startedAt ?? null,
      completedAt: null,
      sideEffectStatus: prev?.sideEffectStatus,
      deliveryKey: prev?.deliveryKey ?? null,
    };
  });

  const nodeOutputs = new Map<string, string>();
  const activeEdges = new Set<string>();
  let latestOutput = initialInput;

  // If a specific triggerNodeId is provided (e.g. a multi-trigger workflow fired by a specific webhook/schedule),
  // restrict execution to nodes reachable from that trigger node via BFS.
  let reachableFromTrigger: Set<string> | null = null;
  if (hooks.triggerNodeId && orderedNodes.some((n) => n.id === hooks.triggerNodeId)) {
    reachableFromTrigger = new Set<string>([hooks.triggerNodeId]);
    const bfsQueue: string[] = [hooks.triggerNodeId];
    while (bfsQueue.length > 0) {
      const currentId = bfsQueue.shift();
      if (!currentId) continue;
      for (const edge of outgoingEdges.get(currentId) ?? []) {
        if (!reachableFromTrigger.has(edge.toNodeId)) {
          reachableFromTrigger.add(edge.toNodeId);
          bfsQueue.push(edge.toNodeId);
        }
      }
    }
  }

  for (let i = 0; i < orderedNodes.length; i += 1) {
    const node = orderedNodes[i];
    const slot = results[i];
    if (!node || !slot) continue;

    // Fast-forward already completed steps during safe resume while reconstructing active edges and outputs
    if (slot.status === "completed") {
      const skipped = slot.output === "(skipped: upstream branch did not fire)";
      if (!skipped) {
        nodeOutputs.set(node.id, slot.forwardedOutput ?? slot.output);
        latestOutput = slot.forwardedOutput ?? slot.output;
        if (node.kind === "condition") {
          const matched =
            slot.conditionMatched !== undefined ? slot.conditionMatched : slot.output.startsWith("yes:");
          for (const edge of outgoingEdges.get(node.id) ?? []) {
            if (
              edge.branch === "always" ||
              (matched && edge.branch === "yes") ||
              (!matched && edge.branch === "no")
            ) {
              activeEdges.add(edge.id);
            }
          }
        } else {
          for (const edge of outgoingEdges.get(node.id) ?? []) {
            activeEdges.add(edge.id);
          }
        }
      }
      continue;
    }

    if (hooks.signal?.aborted) {
      slot.status = "failed";
      slot.output = "Workflow execution was aborted.";
      slot.completedAt = new Date().toISOString();
      hooks.onProgress([...results]);
      return { status: "failed", results, finalOutput: latestOutput };
    }

    // Skip nodes outside the triggered subgraph when triggerNodeId is specified
    if (reachableFromTrigger && !reachableFromTrigger.has(node.id)) {
      slot.status = "completed";
      slot.sideEffectStatus = "none";
      slot.output = "(skipped: upstream branch did not fire)";
      slot.completedAt = new Date().toISOString();
      hooks.onProgress([...results]);
      continue;
    }

    // Skip conditional branch targets whose incoming edges did not fire when incoming edges exist
    const incoming = incomingEdges.get(node.id) ?? [];
    if (incoming.length > 0 && !incoming.some((e) => activeEdges.has(e.id))) {
      slot.status = "completed";
      slot.sideEffectStatus = "none";
      slot.output = "(skipped: upstream branch did not fire)";
      slot.completedAt = new Date().toISOString();
      hooks.onProgress([...results]);
      continue;
    }

    const upstreamInputs = incoming
      .filter((e) => activeEdges.has(e.id))
      .map((e) => nodeOutputs.get(e.fromNodeId) ?? "")
      .filter(Boolean);
    const prevText =
      incoming.length > 0
        ? upstreamInputs.join("\n\n")
        : workflow.edges.length === 0
          ? latestOutput
          : initialInput;

    if (node.kind === "note") {
      nodeOutputs.set(node.id, prevText);
      slot.status = "completed";
      slot.sideEffectStatus = "none";
      slot.forwardedOutput = prevText;
      slot.output = node.promptTemplate || "(note)";
      slot.completedAt = new Date().toISOString();
      for (const edge of outgoingEdges.get(node.id) ?? []) activeEdges.add(edge.id);
      hooks.onProgress([...results]);
      continue;
    }

    const deliveryKey =
      node.kind === "output"
        ? slot.deliveryKey ||
          (hooks.runId ? `wf:${hooks.runId}:step:${node.id}` : `wf:${workflow.id}:step:${node.id}`)
        : null;

    slot.status = "running";
    slot.startedAt = new Date().toISOString();
    slot.completedAt = null;
    slot.deliveryKey = deliveryKey;
    slot.sideEffectStatus =
      node.kind === "llm" || node.kind === "agent" || node.kind === "output" ? "uncertain" : "none";
    hooks.onProgress([...results]);

    try {
      let outputText = prevText;
      const resolvedPrompt = (node.promptTemplate || "{{previous}}")
        .replace(/\{\{\s*input\s*\}\}/gi, () => initialInput)
        .replace(/\{\{\s*(?:prev|previous)\s*\}\}/gi, () => prevText);

      if (node.kind === "trigger" || node.kind === "prompt") {
        outputText = node.promptTemplate.trim() ? resolvedPrompt : initialInput || prevText;
        slot.sideEffectStatus = "none";
        for (const edge of outgoingEdges.get(node.id) ?? []) activeEdges.add(edge.id);
      } else if (node.kind === "llm" || node.kind === "agent") {
        outputText = await runWithAbortAndTimeout(
          (signal) =>
            hooks.runAgentPrompt({
              agentId: node.agentId ?? fallbackAgentId,
              prompt: resolvedPrompt,
              overrideProviderId: node.providerId,
              overrideModel: node.model,
              signal,
            }),
          nodeTimeoutMs,
          hooks.signal,
        );
        slot.sideEffectStatus = "confirmed";
        for (const edge of outgoingEdges.get(node.id) ?? []) activeEdges.add(edge.id);
      } else if (node.kind === "condition") {
        const matched = evaluateWorkflowCondition(node.conditionExpr, prevText);
        slot.conditionMatched = matched;
        outputText = prevText;
        slot.sideEffectStatus = "none";
        for (const edge of outgoingEdges.get(node.id) ?? []) {
          if (
            edge.branch === "always" ||
            (matched && edge.branch === "yes") ||
            (!matched && edge.branch === "no")
          ) {
            activeEdges.add(edge.id);
          }
        }
      } else if (node.kind === "approval") {
        const approved = await runWithAbortAndTimeout(
          (signal) =>
            hooks.requestApproval({
              workflowName: workflow.name,
              nodeTitle: node.title,
              previewText: resolvedPrompt || prevText,
              agentId: node.agentId ?? fallbackAgentId,
              signal,
            }),
          nodeTimeoutMs,
          hooks.signal,
        );
        if (!approved) {
          slot.status = "failed";
          slot.sideEffectStatus = "none";
          slot.output = "Rejected during workflow approval gate.";
          slot.completedAt = new Date().toISOString();
          hooks.onProgress([...results]);
          return { status: "failed", results, finalOutput: prevText };
        }
        outputText = prevText;
        slot.sideEffectStatus = "confirmed";
        for (const edge of outgoingEdges.get(node.id) ?? []) activeEdges.add(edge.id);
      } else if (node.kind === "output") {
        const textToDeliver = node.promptTemplate.trim() ? resolvedPrompt : prevText;
        const alreadySent =
          deliveryKey && hooks.hasCompletedDelivery ? await hooks.hasCompletedDelivery(deliveryKey) : false;
        if (!alreadySent) {
          const delivery = await runWithAbortAndTimeout<
            | undefined
            | {
                deliveredImmediately: boolean;
                deliveryId?: string;
              }
          >(
            (signal) =>
              hooks
                .deliverOutput({
                  signal,
                  targetType: node.outputTargetType,
                  targetId: node.outputTargetId,
                  content: textToDeliver,
                  stepId: node.id,
                  deliveryKey,
                })
                .then((result) => result ?? undefined),
            Math.min(nodeTimeoutMs, 60_000),
            hooks.signal,
          );
          if (delivery && !delivery.deliveredImmediately) {
            slot.deliveryId = delivery.deliveryId;
            slot.status = "interrupted";
            slot.sideEffectStatus = "pending";
            slot.output = textToDeliver;
            hooks.onProgress([...results]);
            return { status: "interrupted", results, finalOutput: latestOutput };
          }
        }
        outputText = textToDeliver;
        slot.sideEffectStatus = "confirmed";
        for (const edge of outgoingEdges.get(node.id) ?? []) activeEdges.add(edge.id);
      }

      nodeOutputs.set(node.id, outputText);
      latestOutput = outputText;
      slot.status = "completed";
      slot.output = outputText;
      slot.completedAt = new Date().toISOString();
      hooks.onProgress([...results]);
    } catch (err) {
      slot.status = "failed";
      slot.output = err instanceof Error ? err.message : "Node failed";
      slot.completedAt = new Date().toISOString();
      hooks.onProgress([...results]);
      return { status: "failed", results, finalOutput: latestOutput };
    }
  }

  return { status: "completed", results, finalOutput: latestOutput };
}

function escapeIcsText(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function formatIcsDateUtc(iso: string): string {
  const parsedMs = Date.parse(iso);
  const date = Number.isFinite(parsedMs) ? new Date(parsedMs) : new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

const ICS_WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

function buildCronIcsRrule(cronExpression: string | null | undefined): string | null {
  const expr = cronExpression?.trim();
  if (!expr) return null;
  const parts = expr.split(/\s+/);
  if (parts.length !== 5) return null;
  const [minField, hourField, domField, monField, dowField] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (domField !== "*" || monField !== "*") {
    return null;
  }

  // */N * * * * -> every N minutes
  const stepMinMatch = minField.match(/^\*\/(\d+)$/);
  if (stepMinMatch && hourField === "*" && dowField === "*") {
    const interval = Math.max(1, Math.min(59, Number(stepMinMatch[1])));
    return `RRULE:FREQ=MINUTELY;INTERVAL=${interval}`;
  }

  const parsedMinute = /^\d+$/.test(minField) ? Number(minField) : null;
  if (parsedMinute === null || parsedMinute < 0 || parsedMinute > 59) {
    return null;
  }

  // M */N * * * -> every N hours at minute M
  const stepHourMatch = hourField.match(/^\*\/(\d+)$/);
  if ((hourField === "*" || stepHourMatch) && dowField === "*") {
    const interval = stepHourMatch ? Math.max(1, Math.min(23, Number(stepHourMatch[1]))) : 1;
    return `RRULE:FREQ=HOURLY;INTERVAL=${interval};BYMINUTE=${parsedMinute}`;
  }

  const parsedHour = /^\d+$/.test(hourField) ? Number(hourField) : null;
  if (parsedHour === null || parsedHour < 0 || parsedHour > 23) {
    return null;
  }

  if (dowField === "*") {
    return `RRULE:FREQ=DAILY;BYHOUR=${parsedHour};BYMINUTE=${parsedMinute}`;
  }

  // Specific days of week (0-7 where 0 and 7 are SU)
  const dayTokens = dowField.split(",").map((d) => d.trim());
  const byDays: string[] = [];
  for (const tok of dayTokens) {
    if (!/^\d+$/.test(tok)) return null;
    const idx = Number(tok) === 7 ? 0 : Number(tok);
    const code = ICS_WEEKDAYS[idx];
    if (!code) return null;
    if (!byDays.includes(code)) byDays.push(code);
  }
  if (byDays.length === 0) return null;
  return `RRULE:FREQ=WEEKLY;BYDAY=${byDays.join(",")};BYHOUR=${parsedHour};BYMINUTE=${parsedMinute}`;
}

/**
 * Generates an RFC 5545 iCalendar (`.ics`) feed of all enabled scheduled routines
 * so the user can subscribe or import them into Apple Calendar / Google Calendar.
 */
export function generateRoutinesIcsCalendar(
  routines: RoutineItem[],
  agents: Agent[],
  timeZone?: string,
): string {
  const agentMap = new Map(agents.map((a) => [a.id, a.name]));
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SapBot//Scheduled Routines//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:SapBot Routines",
  ];

  for (const routine of routines) {
    if (!routine.enabled) continue;
    const startIso = routine.nextRunAt ?? routine.createdAt;
    const parsedStartMs = Date.parse(startIso);
    const safeStartMs = Number.isFinite(parsedStartMs) ? parsedStartMs : Date.now();
    const startDate = formatIcsDateUtc(new Date(safeStartMs).toISOString());
    const endDate = formatIcsDateUtc(new Date(safeStartMs + 15 * 60_000).toISOString());
    const agentName = agentMap.get(routine.agentId) ?? "SapBot Agent";

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${routine.id}@sapbot.local`);
    lines.push(`DTSTAMP:${formatIcsDateUtc(routine.createdAt)}`);
    let zone: Intl.DateTimeFormat | null = null;
    if (routine.cronExpression && timeZone) {
      try {
        zone = new Intl.DateTimeFormat("sv-SE", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23",
        });
      } catch {
        zone = null;
      }
    }
    const formatLocal = (ms: number) => zone?.format(ms).replace(/[-:]/g, "").replace(" ", "T");
    const tz = zone ? `;TZID=${zone.resolvedOptions().timeZone}` : "";
    lines.push(`DTSTART${tz}:${formatLocal(safeStartMs) ?? startDate}`);
    lines.push(`DTEND${tz}:${formatLocal(safeStartMs + 900000) ?? endDate}`);
    lines.push(`SUMMARY:${escapeIcsText(`[${agentName}] ${routine.name}`)}`);
    // Do not publish the private task prompt to calendar subscribers.
    const cronRrule = buildCronIcsRrule(routine.cronExpression);
    if (cronRrule) {
      lines.push(cronRrule);
    } else if (routine.cronExpression?.trim()) {
      // Preserve non-uniform schedules as the next 12 real occurrences.
      let cursor = new Date(safeStartMs);
      for (let i = 0; i < 11; i++) {
        try {
          cursor = new Date(
            computeNextRunIso(routine.cronExpression, routine.intervalMinutes, cursor, timeZone),
          );
          lines.push(`RDATE:${formatIcsDateUtc(cursor.toISOString())}`);
        } catch {
          break;
        }
      }
    } else {
      const rawInterval = Number(routine.intervalMinutes);
      const safeMinutes = Number.isFinite(rawInterval) && rawInterval >= 1 ? Math.floor(rawInterval) : 60;
      if (safeMinutes >= 1440 && safeMinutes % 1440 === 0) {
        lines.push(`RRULE:FREQ=DAILY;INTERVAL=${Math.round(safeMinutes / 1440)}`);
      } else if (safeMinutes >= 60 && safeMinutes % 60 === 0) {
        lines.push(`RRULE:FREQ=HOURLY;INTERVAL=${Math.round(safeMinutes / 60)}`);
      } else {
        lines.push(`RRULE:FREQ=MINUTELY;INTERVAL=${safeMinutes}`);
      }
    }
    if (routine.cronExpression?.trim()) {
      lines.push(`X-SAPBOT-CRON:${escapeIcsText(routine.cronExpression.trim())}`);
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}
