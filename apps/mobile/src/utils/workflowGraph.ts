import type { WorkflowEdge, WorkflowNode, WorkflowStep } from "@sapbot/contracts";

/**
 * Generates linear WorkflowNode[] and WorkflowEdge[] from WorkflowStep[] so Desktop
 * WorkflowGraphCanvas renders mobile-authored workflows without manual layout.
 */
export function buildLinearWorkflowGraph(steps: WorkflowStep[]): {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
} {
  const nodes: WorkflowNode[] = steps.map((step, index) => ({
    id: step.id,
    kind: "agent",
    title: step.name,
    agentId: step.agentId,
    providerId: null,
    model: null,
    promptTemplate: step.promptTemplate,
    conditionExpr: "",
    outputTargetType: "none",
    outputTargetId: null,
    scheduleCron: null,
    x: 40 + index * 220,
    y: 120,
  }));
  const edges: WorkflowEdge[] = [];
  for (let i = 0; i < nodes.length - 1; i += 1) {
    const from = nodes[i];
    const to = nodes[i + 1];
    if (from && to) {
      edges.push({
        id: `edge-${from.id}-${to.id}`,
        fromNodeId: from.id,
        toNodeId: to.id,
        branch: "always",
      });
    }
  }
  return { nodes, edges };
}
