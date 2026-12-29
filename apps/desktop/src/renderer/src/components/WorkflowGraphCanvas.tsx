import {
  type Agent,
  type Channel,
  type MessagingBridge,
  type ProviderAvailability,
  validateWorkflowConditionExpression,
  type WebhookRoute,
  type Workflow,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowNodeKind,
  type WorkflowRun,
} from "@sapbot/contracts";
import {
  BellRing,
  Bot,
  CheckCircle2,
  Cpu,
  GitBranch,
  LayoutGrid,
  Link2,
  Maximize2,
  Play,
  Plus,
  Save,
  ShieldAlert,
  StickyNote,
  Trash2,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { BotAvatar } from "./BotAvatar.js";
import { ExpandablePromptEditor } from "./ExpandablePromptEditor.js";
import { K3StatusDot } from "./ui/HorizonPrimitives";

interface WorkflowGraphCanvasProps {
  workflows: Workflow[];
  workflowRuns: WorkflowRun[];
  agents: Agent[];
  providers?: ProviderAvailability[];
  channels?: Channel[];
  bridges?: MessagingBridge[];
  webhooks?: WebhookRoute[];
  onRefresh: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

const NODE_KIND_META: Record<
  WorkflowNodeKind,
  { label: string; labelId: string; colorClass: string; badgeClass: string; icon: typeof Zap }
> = {
  trigger: {
    label: "Trigger",
    labelId: "Pemicu",
    colorClass: "border-[#2CE58B]/55 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#2CE58B]/15 text-[#2CE58B]",
    icon: Zap,
  },
  prompt: {
    label: "Prompt",
    labelId: "Prompt",
    colorClass: "border-[var(--k3-border-strong)] bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[var(--k3-bg-elevated)] text-[var(--k3-text-primary)]",
    icon: StickyNote,
  },
  llm: {
    label: "LLM Call",
    labelId: "Panggilan LLM",
    colorClass: "border-[#5E6AD2]/60 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#5E6AD2]/15 text-[#8A94E8]",
    icon: Cpu,
  },
  agent: {
    label: "Agent",
    labelId: "Agen",
    colorClass: "border-[#FF4D8D]/65 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#FF4D8D]/15 text-[#FF4D8D]",
    icon: Bot,
  },
  condition: {
    label: "Condition",
    labelId: "Kondisi",
    colorClass: "border-[#FF9829]/60 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#FF9829]/15 text-[#FF9829]",
    icon: GitBranch,
  },
  approval: {
    label: "Approval",
    labelId: "Persetujuan",
    colorClass: "border-[#FF9829]/75 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#FF9829]/20 text-[#FF9829]",
    icon: ShieldAlert,
  },
  http: {
    label: "HTTP Request",
    labelId: "Permintaan HTTP",
    colorClass: "border-[#38BDF8]/65 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#38BDF8]/15 text-[#38BDF8]",
    icon: Link2,
  },
  loop: {
    label: "Loop / Map",
    labelId: "Perulangan",
    colorClass: "border-[#14B8A6]/65 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#14B8A6]/15 text-[#14B8A6]",
    icon: LayoutGrid,
  },
  subworkflow: {
    label: "Subworkflow",
    labelId: "Sub-Alur",
    colorClass: "border-[#C084FC]/65 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#C084FC]/15 text-[#C084FC]",
    icon: GitBranch,
  },
  output: {
    label: "Output",
    labelId: "Keluaran",
    colorClass: "border-[#A67BFF]/60 bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[#A67BFF]/15 text-[#A67BFF]",
    icon: BellRing,
  },
  note: {
    label: "Note",
    labelId: "Catatan",
    colorClass: "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)]",
    badgeClass: "bg-[var(--k3-bg-elevated)] text-[var(--k3-text-secondary)]",
    icon: StickyNote,
  },
};

const NODE_WIDTH = 176;
const NODE_HEIGHT = 68;

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2.0;

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value * 100) / 100));
}

function makeNode(kind: WorkflowNodeKind, x: number, y: number, defaultAgentId: string | null): WorkflowNode {
  return {
    id: `node-${crypto.randomUUID().slice(0, 8)}`,
    kind,
    title: NODE_KIND_META[kind].label,
    agentId: kind === "agent" ? defaultAgentId : null,
    providerId: null,
    model: null,
    promptTemplate: kind === "prompt" || kind === "agent" || kind === "llm" ? "{{prev}}" : "",
    conditionExpr: kind === "condition" ? "notempty" : "",
    ...(kind === "condition" ? { conditionSemantics: "v2" as const } : {}),
    outputTargetType: "none",
    outputTargetId: null,
    scheduleCron: null,
    x,
    y,
  };
}

function defaultStarterGraph(defaultAgentId: string | null): {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
} {
  const trigger = makeNode("trigger", 40, 120, defaultAgentId);
  trigger.title = "Manual / Webhook Start";
  const agent = makeNode("agent", 270, 120, defaultAgentId);
  agent.title = "Analyze Input";
  agent.promptTemplate = "Analyze this input cleanly:\n{{input}}";
  const cond = makeNode("condition", 500, 120, defaultAgentId);
  cond.title = "Has Findings?";
  cond.conditionExpr = "notempty";
  cond.conditionSemantics = "v2";
  const out = makeNode("output", 730, 80, defaultAgentId);
  out.title = "Deliver Report";
  return {
    nodes: [trigger, agent, cond, out],
    edges: [
      {
        id: `edge-${crypto.randomUUID().slice(0, 6)}`,
        fromNodeId: trigger.id,
        toNodeId: agent.id,
        branch: "always",
      },
      {
        id: `edge-${crypto.randomUUID().slice(0, 6)}`,
        fromNodeId: agent.id,
        toNodeId: cond.id,
        branch: "always",
      },
      { id: `edge-${crypto.randomUUID().slice(0, 6)}`, fromNodeId: cond.id, toNodeId: out.id, branch: "yes" },
    ],
  };
}

function hydrateNodesFromWorkflow(wf: Workflow): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  if (wf.nodes.length > 0) {
    return {
      nodes: wf.nodes.map((n) => ({ ...n })),
      edges: wf.edges.map((e) => ({ ...e })),
    };
  }
  const synthesizedNodes: WorkflowNode[] = wf.steps.map((step, index) => ({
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
  const synthesizedEdges: WorkflowEdge[] = [];
  for (let i = 0; i < synthesizedNodes.length - 1; i += 1) {
    const from = synthesizedNodes[i];
    const to = synthesizedNodes[i + 1];
    if (from && to) {
      synthesizedEdges.push({
        id: `edge-${i}`,
        fromNodeId: from.id,
        toNodeId: to.id,
        branch: "always",
      });
    }
  }
  return { nodes: synthesizedNodes, edges: synthesizedEdges };
}

export function WorkflowGraphCanvas({
  workflows,
  workflowRuns,
  agents,
  providers = [],
  channels = [],
  bridges = [],
  webhooks = [],
  onRefresh,
  onNotify,
}: WorkflowGraphCanvasProps) {
  const { language, t } = useI18n();
  const defaultAgentId = agents[0]?.id ?? null;

  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | "new">(
    () => workflows[0]?.id ?? "new",
  );
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [webhookSlug, setWebhookSlug] = useState("");
  const [nodes, setNodes] = useState<WorkflowNode[]>([]);
  const [edges, setEdges] = useState<WorkflowEdge[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [connectFromNodeId, setConnectFromNodeId] = useState<string | null>(null);
  const [connectBranch, setConnectBranch] = useState<"always" | "yes" | "no">("always");
  const [runInput, setRunInput] = useState(() =>
    t(
      "Analyze project status and report next actions.",
      "Analisis status proyek dan laporkan langkah berikutnya.",
    ),
  );
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [confirmDeleteWorkflow, setConfirmDeleteWorkflow] = useState(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  zoomRef.current = zoom;
  panRef.current = pan;

  const draggingRef = useRef<{
    nodeId: string;
    offsetX: number;
    offsetY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const panningRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const dirtyRef = useRef(false);
  const loadedWorkflowIdRef = useRef<string | null>(null);

  const fitGraphToViewport = useCallback((targetNodes: WorkflowNode[]) => {
    const container = canvasRef.current;
    if (!container || targetNodes.length === 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const minX = Math.min(...targetNodes.map((n) => n.x));
    const minY = Math.min(...targetNodes.map((n) => n.y));
    const maxX = Math.max(...targetNodes.map((n) => n.x + NODE_WIDTH));
    const maxY = Math.max(...targetNodes.map((n) => n.y + NODE_HEIGHT));
    const graphW = Math.max(1, maxX - minX);
    const graphH = Math.max(1, maxY - minY);
    const pad = 40;
    const availW = Math.max(180, container.clientWidth - pad * 2);
    const availH = Math.max(180, container.clientHeight - pad * 2);
    const nextZoom = clampZoom(Math.min(1, availW / graphW, availH / graphH));
    const centeredX = Math.round((container.clientWidth - graphW * nextZoom) / 2 - minX * nextZoom);
    const centeredY = Math.round((container.clientHeight - graphH * nextZoom) / 2 - minY * nextZoom);
    setZoom(nextZoom);
    setPan({ x: centeredX, y: centeredY });
  }, []);

  const stepZoom = useCallback((delta: number) => {
    const container = canvasRef.current;
    const oldZoom = zoomRef.current;
    const nextZoom = clampZoom(oldZoom + delta);
    if (nextZoom === oldZoom || !container) {
      setZoom(nextZoom);
      return;
    }
    const vx = container.clientWidth / 2;
    const vy = container.clientHeight / 2;
    const oldPan = panRef.current;
    const wx = (vx - oldPan.x) / oldZoom;
    const wy = (vy - oldPan.y) / oldZoom;
    setZoom(nextZoom);
    setPan({
      x: Math.round(vx - wx * nextZoom),
      y: Math.round(vy - wy * nextZoom),
    });
  }, []);

  const resetZoomView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    const container = canvasRef.current;
    if (!container) return;
    // Cursor-anchored wheel zoom; blocks outer page scroll while zooming the DAG canvas.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = container.getBoundingClientRect();
      const vx = event.clientX - rect.left;
      const vy = event.clientY - rect.top;
      const oldZoom = zoomRef.current;
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.008 : 0.0022));
      const nextZoom = clampZoom(oldZoom * factor);
      if (nextZoom === oldZoom) return;
      const oldPan = panRef.current;
      const wx = (vx - oldPan.x) / oldZoom;
      const wy = (vy - oldPan.y) / oldZoom;
      setZoom(nextZoom);
      setPan({
        x: vx - wx * nextZoom,
        y: vy - wy * nextZoom,
      });
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, []);

  const loadSelectedWorkflow = useCallback(
    (wfId: string | "new") => {
      if (wfId === "new") {
        const starter = defaultStarterGraph(defaultAgentId);
        setName(t("New Visual DAG Workflow", "Alur Kerja DAG Visual Baru"));
        setDescription(t("Multi-branch visual automation graph", "Graf otomasi visual bercabang"));
        setWebhookSlug("");
        setNodes(starter.nodes);
        setEdges(starter.edges);
        setSelectedNodeId(starter.nodes[0]?.id ?? null);
        setConnectFromNodeId(null);
        dirtyRef.current = false;
        loadedWorkflowIdRef.current = "new";
        requestAnimationFrame(() => fitGraphToViewport(starter.nodes));
        return;
      }
      const found = workflows.find((w) => w.id === wfId);
      if (!found) return;
      const graph = hydrateNodesFromWorkflow(found);
      setName(found.name);
      setDescription(found.description);
      setWebhookSlug(found.webhookSlug ?? "");
      setNodes(graph.nodes);
      setEdges(graph.edges);
      setSelectedNodeId((prev) =>
        prev && graph.nodes.some((n) => n.id === prev) ? prev : (graph.nodes[0]?.id ?? null),
      );
      setConnectFromNodeId(null);
      dirtyRef.current = false;
      loadedWorkflowIdRef.current = wfId;
      requestAnimationFrame(() => fitGraphToViewport(graph.nodes));
    },
    [defaultAgentId, fitGraphToViewport, t, workflows],
  );

  useEffect(() => {
    if (selectedWorkflowId !== "new") {
      const stillExists = workflows.some((w) => w.id === selectedWorkflowId);
      if (!stillExists) {
        const fallback = workflows[0]?.id ?? "new";
        dirtyRef.current = false;
        setSelectedWorkflowId(fallback);
        loadSelectedWorkflow(fallback);
        return;
      }
    }
    const selectionChanged = loadedWorkflowIdRef.current !== selectedWorkflowId;
    if (selectionChanged || (!dirtyRef.current && selectedWorkflowId !== "new")) {
      loadSelectedWorkflow(selectedWorkflowId);
    }
  }, [selectedWorkflowId, workflows, loadSelectedWorkflow]);

  const latestRunForSelected = useMemo(() => {
    if (selectedWorkflowId === "new") return null;
    return workflowRuns.find((r) => r.workflowId === selectedWorkflowId) ?? null;
  }, [selectedWorkflowId, workflowRuns]);

  const stepStatusMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!latestRunForSelected) return map;
    for (const sr of latestRunForSelected.stepResults) {
      map.set(sr.stepId, sr.status);
    }
    return map;
  }, [latestRunForSelected]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

  const updateSelectedNode = (patch: Partial<WorkflowNode>) => {
    if (!selectedNodeId) return;
    dirtyRef.current = true;
    setNodes((prev) => prev.map((n) => (n.id === selectedNodeId ? { ...n, ...patch } : n)));
  };

  const handleAddNode = (kind: WorkflowNodeKind) => {
    const offset = nodes.length * 24;
    const node = makeNode(kind, 60 + (offset % 320), 60 + ((offset * 2) % 200), defaultAgentId);
    dirtyRef.current = true;
    setNodes((prev) => [...prev, node]);
    setSelectedNodeId(node.id);
  };

  const handleDeleteNode = (nodeId: string) => {
    dirtyRef.current = true;
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setEdges((prev) => prev.filter((e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId));
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(null);
    }
    if (connectFromNodeId === nodeId) {
      setConnectFromNodeId(null);
    }
  };

  const handleAutoLayout = () => {
    const incomingCount = new Map<string, number>();
    for (const n of nodes) incomingCount.set(n.id, 0);
    for (const e of edges) {
      incomingCount.set(e.toNodeId, (incomingCount.get(e.toNodeId) ?? 0) + 1);
    }
    const levelMap = new Map<string, number>();
    const visited = new Set<string>();
    const queue = nodes.filter((n) => (incomingCount.get(n.id) ?? 0) === 0).map((n) => n.id);
    for (const q of queue) {
      levelMap.set(q, 0);
      visited.add(q);
    }

    const drainBfs = (startQueue: string[]) => {
      let cursor = 0;
      while (cursor < startQueue.length) {
        const curr = startQueue[cursor];
        cursor += 1;
        if (!curr) continue;
        const lvl = levelMap.get(curr) ?? 0;
        for (const edge of edges) {
          if (edge.fromNodeId !== curr) continue;
          if (!visited.has(edge.toNodeId)) {
            visited.add(edge.toNodeId);
            levelMap.set(edge.toNodeId, lvl + 1);
            startQueue.push(edge.toNodeId);
          } else {
            // Only advance column if it doesn't exceed node count (guards cycles)
            const currentToLvl = levelMap.get(edge.toNodeId) ?? 0;
            if (lvl + 1 > currentToLvl && lvl + 1 < nodes.length) {
              levelMap.set(edge.toNodeId, lvl + 1);
            }
          }
        }
      }
    };

    drainBfs(queue);

    // Seed any disconnected cyclic components that had no zero-in-degree root
    for (const node of nodes) {
      if (!visited.has(node.id)) {
        visited.add(node.id);
        levelMap.set(node.id, 0);
        drainBfs([node.id]);
      }
    }

    const rowCounters = new Map<number, number>();
    dirtyRef.current = true;
    setNodes((prev) =>
      prev.map((n) => {
        const col = levelMap.get(n.id) ?? 0;
        const row = rowCounters.get(col) ?? 0;
        rowCounters.set(col, row + 1);
        return {
          ...n,
          x: 36 + col * 225,
          y: 36 + row * 104,
        };
      }),
    );
  };

  const handleSave = async (): Promise<Workflow | null> => {
    if (!name.trim() || nodes.length === 0) return null;
    for (const node of nodes) {
      if (node.kind === "condition") {
        const validation = validateWorkflowConditionExpression(
          node.conditionExpr,
          node.conditionSemantics ?? "legacy",
        );
        if (!validation.valid) {
          onNotify?.(
            t(
              `Invalid condition on "${node.title}": ${validation.error ?? "Check syntax."}`,
              `Kondisi tidak valid pada "${node.title}": ${validation.error ?? "Periksa sintaks."}`,
            ),
          );
          setSelectedNodeId(node.id);
          return null;
        }
      }
    }
    setBusy(true);
    try {
      const legacySteps = nodes
        .filter((n) => n.kind === "agent" || n.kind === "prompt" || n.kind === "llm")
        .map((n) => ({
          id: n.id,
          name: n.title,
          agentId: n.agentId || defaultAgentId || "default",
          promptTemplate: n.promptTemplate || "{{prev}}",
        }));

      if (selectedWorkflowId === "new") {
        const created = await window.sapbot.createWorkflow({
          name: name.trim(),
          description: description.trim(),
          steps: legacySteps,
          nodes,
          edges,
          webhookSlug: webhookSlug.trim() || null,
        });
        dirtyRef.current = false;
        loadedWorkflowIdRef.current = created.id;
        await onRefresh();
        setSelectedWorkflowId(created.id);
        onNotify?.(t(`Created DAG workflow "${created.name}"`, `Alur kerja DAG "${created.name}" dibuat`));
        return created;
      }
      const updated = await window.sapbot.updateWorkflow({
        id: selectedWorkflowId,
        name: name.trim(),
        description: description.trim(),
        steps: legacySteps,
        nodes,
        edges,
        webhookSlug: webhookSlug.trim() || null,
      });
      dirtyRef.current = false;
      await onRefresh();
      if (updated) {
        onNotify?.(
          t(
            `Saved DAG workflow "${updated.name}" (rev ${updated.graphRevision})`,
            `Alur kerja DAG "${updated.name}" disimpan (rev ${updated.graphRevision})`,
          ),
        );
      }
      return updated ?? null;
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : t("Failed to save workflow", "Gagal menyimpan alur kerja"),
      );
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleRun = async () => {
    setBusy(true);
    try {
      let targetWorkflowId = selectedWorkflowId;
      if (selectedWorkflowId === "new" || dirtyRef.current) {
        const saved = await handleSave();
        if (!saved) return;
        targetWorkflowId = saved.id;
      }
      if (targetWorkflowId === "new") return;
      const run = await window.sapbot.runWorkflow(targetWorkflowId, runInput);
      await onRefresh();
      onNotify?.(
        t(
          `Workflow run ${run.status}: ${run.stepResults.length} steps processed`,
          `Eksekusi alur kerja ${run.status}: ${run.stepResults.length} langkah diproses`,
        ),
      );
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : t("Workflow execution failed", "Eksekusi alur kerja gagal"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResumeRun = async (run: WorkflowRun, confirmUncertainSideEffects: boolean) => {
    setBusy(true);
    try {
      const resumed = await window.sapbot.resumeWorkflowRun(run.id, {
        confirmUncertainSideEffects,
      });
      await onRefresh();
      onNotify?.(
        t(
          `Resumed workflow run ${resumed.id.slice(0, 8)} from safe checkpoint`,
          `Melanjutkan eksekusi alur kerja ${resumed.id.slice(0, 8)} dari titik aman`,
        ),
      );
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? err.message
          : t("Failed to resume interrupted workflow", "Gagal melanjutkan alur kerja yang terputus"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResolveApproval = async (run: WorkflowRun, approved: boolean) => {
    setBusy(true);
    try {
      const updated = await window.sapbot.resolveWorkflowApproval(run.id, { approved });
      await onRefresh();
      onNotify?.(
        approved
          ? t(
              `Approved workflow run ${updated.id.slice(0, 8)} — resuming execution`,
              `Menyetujui alur kerja ${updated.id.slice(0, 8)} — melanjutkan eksekusi`,
            )
          : t(
              `Rejected workflow run ${updated.id.slice(0, 8)}`,
              `Menolak alur kerja ${updated.id.slice(0, 8)}`,
            ),
      );
    } catch (err) {
      onNotify?.(
        err instanceof Error
          ? err.message
          : t("Failed to resolve workflow approval", "Gagal memproses persetujuan alur kerja"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleNodeClick = (nodeId: string) => {
    if (connectFromNodeId) {
      if (connectFromNodeId !== nodeId) {
        const duplicate = edges.some(
          (e) => e.fromNodeId === connectFromNodeId && e.toNodeId === nodeId && e.branch === connectBranch,
        );
        if (!duplicate) {
          dirtyRef.current = true;
          setEdges((prev) => [
            ...prev,
            {
              id: `edge-${crypto.randomUUID().slice(0, 8)}`,
              fromNodeId: connectFromNodeId,
              toNodeId: nodeId,
              branch: connectBranch,
            },
          ]);
        }
      }
      setConnectFromNodeId(null);
      return;
    }
    setSelectedNodeId(nodeId);
  };

  const handleCanvasPointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0) return;
    panningRef.current = {
      startX: ev.clientX,
      startY: ev.clientY,
      originX: panRef.current.x,
      originY: panRef.current.y,
    };
    setIsPanning(true);
  };

  const handleCanvasPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    const panState = panningRef.current;
    if (panState) {
      setPan({
        x: Math.round(panState.originX + (ev.clientX - panState.startX)),
        y: Math.round(panState.originY + (ev.clientY - panState.startY)),
      });
      return;
    }
    const drag = draggingRef.current;
    const container = canvasRef.current;
    if (!drag || !container) return;
    if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) > 4) {
      drag.moved = true;
    }
    const rect = container.getBoundingClientRect();
    const worldX = (ev.clientX - rect.left - panRef.current.x) / zoomRef.current;
    const worldY = (ev.clientY - rect.top - panRef.current.y) / zoomRef.current;
    const nextX = Math.round(worldX - drag.offsetX);
    const nextY = Math.round(worldY - drag.offsetY);
    dirtyRef.current = true;
    setNodes((prev) => prev.map((n) => (n.id === drag.nodeId ? { ...n, x: nextX, y: nextY } : n)));
  };

  const stopDragging = () => {
    draggingRef.current = null;
    panningRef.current = null;
    setIsPanning(false);
  };

  return (
    <div className="k3-pane space-y-4 p-4">
      {/* Workflow Selector + Metadata Header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--k3-border-subtle)] pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {workflows.map((wf) => (
            <button
              key={wf.id}
              type="button"
              onClick={() => {
                dirtyRef.current = false;
                setSelectedWorkflowId(wf.id);
              }}
              className={`rounded-[8px] border px-2.5 py-1 text-xs font-medium transition ${
                selectedWorkflowId === wf.id
                  ? "border-[#5E6AD2]/60 bg-[#5E6AD2]/15 font-semibold text-[var(--k3-text-primary)]"
                  : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)] hover:text-[var(--k3-text-primary)]"
              }`}
            >
              {wf.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              dirtyRef.current = false;
              setSelectedWorkflowId("new");
            }}
            className={`inline-flex items-center gap-1 rounded-[8px] px-2.5 py-1 text-xs font-medium ${
              selectedWorkflowId === "new"
                ? "k3-cta-primary"
                : "border border-dashed border-[var(--k3-border-strong)] text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
            }`}
          >
            <Plus className="h-3 w-3" />
            {t("New DAG", "DAG Baru")}
          </button>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => {
              dirtyRef.current = true;
              setName(e.target.value);
            }}
            placeholder={t("Workflow Name", "Nama Alur Kerja")}
            aria-label={t("Workflow name", "Nama alur kerja")}
            className="k3-input w-48 px-2.5 py-1 text-xs"
          />
          <input
            type="text"
            value={webhookSlug}
            onChange={(e) => {
              dirtyRef.current = true;
              setWebhookSlug(e.target.value);
            }}
            placeholder={t("Webhook slug (optional)", "Slug webhook (opsional)")}
            aria-label={t("Webhook trigger slug", "Slug pemicu webhook")}
            className="k3-input w-44 px-2.5 py-1 font-mono text-[11px]"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSave()}
            className="k3-cta-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs transition disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {t("Save Graph", "Simpan Graf")}
          </button>
          {selectedWorkflowId !== "new" ? (
            confirmDeleteWorkflow ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await window.sapbot.deleteWorkflow(selectedWorkflowId);
                      setConfirmDeleteWorkflow(false);
                      await onRefresh();
                      setSelectedWorkflowId("new");
                      onNotify?.(t("Deleted workflow.", "Alur kerja dihapus."));
                    } catch (err) {
                      onNotify?.(
                        err instanceof Error
                          ? err.message
                          : t("Failed to delete workflow.", "Gagal menghapus alur kerja."),
                      );
                    }
                  }}
                  className="k3-cta-danger px-2 py-1 text-[11px]"
                >
                  {t("Confirm Delete", "Konfirmasi Hapus")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteWorkflow(false)}
                  className="k3-cta-secondary px-2 py-1 text-[11px]"
                >
                  {t("Cancel", "Batal")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteWorkflow(true)}
                aria-label={t("Delete workflow", "Hapus alur kerja")}
                className="k3-cta-danger p-1.5"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )
          ) : null}
        </div>
      </div>

      {/* Node Palette & Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="k3-eyebrow mr-1">{t("Add Node:", "Tambah Simpul:")}</span>
          {(Object.keys(NODE_KIND_META) as WorkflowNodeKind[]).map((kind) => {
            const meta = NODE_KIND_META[kind];
            const Icon = meta.icon;
            return (
              <button
                key={kind}
                type="button"
                onClick={() => handleAddNode(kind)}
                className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px]"
              >
                <Icon className="h-3 w-3" />
                {language === "id" ? meta.labelId : meta.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleAutoLayout}
            className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
          >
            <LayoutGrid className="h-3 w-3" />
            {t("Auto Layout", "Tata Letak Otomatis")}
          </button>
          <input
            type="text"
            value={runInput}
            onChange={(e) => setRunInput(e.target.value)}
            placeholder={t("Run payload...", "Payload eksekusi...")}
            aria-label={t("Workflow run payload", "Payload eksekusi alur kerja")}
            className="k3-input w-52 px-2.5 py-1 text-xs"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRun()}
            className="k3-cta-primary inline-flex items-center gap-1 px-3 py-1 text-xs transition disabled:opacity-50"
          >
            <Play className="h-3 w-3" />
            {t("Run DAG", "Jalankan DAG")}
          </button>
        </div>
      </div>

      {connectFromNodeId ? (
        <div className="flex items-center justify-between rounded-[10px] border border-[#FF9829]/40 bg-[#FF9829]/10 px-3 py-1.5 text-xs text-[#FF9829]">
          <span>
            {t("Linking edge (branch:", "Menghubungkan sisi (cabang:")} <strong>{connectBranch}</strong>){" "}
            {t(
              "— click target node to connect, or click Cancel.",
              "— klik simpul target untuk menghubungkan, atau klik Batal.",
            )}
          </span>
          <button
            type="button"
            onClick={() => setConnectFromNodeId(null)}
            className="rounded border border-[#FF9829]/40 px-2 py-0.5 text-[11px] hover:bg-[#FF9829]/20"
          >
            {t("Cancel", "Batal")}
          </button>
        </div>
      ) : null}

      {/* Main Split: Interactive Canvas + Node Property Inspector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* DAG Visual Canvas — Interactive Zoom & Pan */}
        <div
          ref={canvasRef}
          data-dag-canvas="true"
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={stopDragging}
          onPointerLeave={stopDragging}
          style={{
            backgroundPosition: `${pan.x}px ${pan.y}px, 0 0`,
            backgroundSize: `${Math.round(20 * zoom)}px ${Math.round(20 * zoom)}px, 100% 100%`,
          }}
          className={`sapbot-dag-canvas relative h-[460px] select-none overflow-hidden rounded-[14px] border border-[var(--k3-border-subtle)] lg:col-span-8 ${
            isPanning ? "cursor-grabbing" : "cursor-grab"
          }`}
        >
          <div
            data-dag-viewport="true"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "0 0",
            }}
            className="pointer-events-none absolute inset-0 origin-top-left"
          >
            {/* SVG Directed Bezier Edges */}
            <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
              <title>{t("Workflow DAG Edges", "Sisi DAG Alur Kerja")}</title>
              <defs>
                <marker id="arrow-always" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill="#71717A" />
                </marker>
                <marker id="arrow-yes" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill="#34d399" />
                </marker>
                <marker id="arrow-no" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill="#fbbf24" />
                </marker>
              </defs>
              {edges.map((edge) => {
                const from = nodes.find((n) => n.id === edge.fromNodeId);
                const to = nodes.find((n) => n.id === edge.toNodeId);
                if (!from || !to) return null;
                const x1 = from.x + NODE_WIDTH;
                const y1 = from.y + NODE_HEIGHT / 2;
                const x2 = to.x;
                const y2 = to.y + NODE_HEIGHT / 2;
                const isSelfLoop = from.id === to.id;
                const isBackward = !isSelfLoop && x2 < x1 - 12;
                const d = isSelfLoop
                  ? `M ${x1} ${y1} C ${x1 + 56} ${y1 - 84}, ${x2 - 56} ${y2 - 84}, ${x2} ${y2}`
                  : isBackward
                    ? `M ${x1} ${y1} C ${x1 + 60} ${Math.min(y1, y2) - 88}, ${x2 - 60} ${Math.min(y1, y2) - 88}, ${x2} ${y2}`
                    : `M ${x1} ${y1} C ${x1 + Math.max(40, Math.abs(x2 - x1) * 0.5)} ${y1}, ${x2 - Math.max(40, Math.abs(x2 - x1) * 0.5)} ${y2}, ${x2} ${y2}`;
                const fromStatus = stepStatusMap.get(from.id);
                const toStatus = stepStatusMap.get(to.id);
                const isFlowing =
                  fromStatus === "running" ||
                  toStatus === "running" ||
                  (fromStatus === "completed" && toStatus === "pending");
                const stroke = isFlowing
                  ? "#34d399"
                  : edge.branch === "yes"
                    ? "#34d399"
                    : edge.branch === "no"
                      ? "#fbbf24"
                      : "#71717A";
                return (
                  <path
                    key={edge.id}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isFlowing ? 2.5 : 2}
                    strokeDasharray={!isFlowing && edge.branch === "no" ? "5 3" : undefined}
                    className={isFlowing ? "sapbot-dag-edge-active" : undefined}
                    markerEnd={`url(#arrow-${isFlowing ? "yes" : edge.branch})`}
                  />
                );
              })}
            </svg>

            {/* Clickable Edge Remove/Label Badges */}
            {edges.map((edge) => {
              const from = nodes.find((n) => n.id === edge.fromNodeId);
              const to = nodes.find((n) => n.id === edge.toNodeId);
              if (!from || !to) return null;
              const isSelfLoop = from.id === to.id;
              const isBackward = !isSelfLoop && to.x < from.x + NODE_WIDTH - 12;
              const mx = Math.round((from.x + NODE_WIDTH + to.x) / 2);
              const my =
                isSelfLoop || isBackward
                  ? Math.round(Math.min(from.y, to.y) + NODE_HEIGHT / 2 - 64)
                  : Math.round((from.y + to.y + NODE_HEIGHT) / 2);
              return (
                <button
                  key={`badge-${edge.id}`}
                  type="button"
                  onPointerDown={(ev) => ev.stopPropagation()}
                  onClick={() => {
                    dirtyRef.current = true;
                    setEdges((prev) => prev.filter((e) => e.id !== edge.id));
                  }}
                  aria-label={t(`Remove ${edge.branch} edge`, `Hapus sisi ${edge.branch}`)}
                  title={t("Click to remove edge", "Klik untuk menghapus sisi")}
                  style={{ left: mx, top: my }}
                  className="pointer-events-auto absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--k3-border-strong)] bg-[var(--k3-bg-pane)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--k3-text-secondary)] hover:border-[#E5484D] hover:text-[#E5484D]"
                >
                  {edge.branch} ×
                </button>
              );
            })}

            {/* Positioned Nodes */}
            {nodes.map((node) => {
              const meta = NODE_KIND_META[node.kind] ?? NODE_KIND_META.note;
              const Icon = meta.icon;
              const isSelected = selectedNodeId === node.id;
              const status = stepStatusMap.get(node.id);
              const assignedAgent = node.agentId ? agents.find((a) => a.id === node.agentId) : null;
              return (
                <button
                  key={node.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={(ev) => {
                    if (ev.detail === 0) handleNodeClick(node.id);
                  }}
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    const container = canvasRef.current;
                    if (!container) return;
                    const rect = container.getBoundingClientRect();
                    const worldX = (ev.clientX - rect.left - panRef.current.x) / zoomRef.current;
                    const worldY = (ev.clientY - rect.top - panRef.current.y) / zoomRef.current;
                    draggingRef.current = {
                      nodeId: node.id,
                      offsetX: worldX - node.x,
                      offsetY: worldY - node.y,
                      startX: ev.clientX,
                      startY: ev.clientY,
                      moved: false,
                    };
                  }}
                  onPointerUp={(ev) => {
                    ev.stopPropagation();
                    const drag = draggingRef.current;
                    if (drag && drag.nodeId === node.id && !drag.moved) {
                      handleNodeClick(node.id);
                    }
                    draggingRef.current = null;
                  }}
                  style={{ left: node.x, top: node.y, width: NODE_WIDTH, minHeight: NODE_HEIGHT }}
                  className={`pointer-events-auto absolute z-20 cursor-grab select-none rounded-[10px] border p-2 text-left shadow-lg transition outline-none focus-visible:ring-2 focus-visible:ring-[#3b82f6] ${meta.colorClass} ${
                    isSelected ? "ring-2 ring-[#5E6AD2]" : "hover:border-[var(--k3-border-strong)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${meta.badgeClass}`}
                    >
                      <Icon className="h-2.5 w-2.5" />
                      {language === "id" ? meta.labelId : meta.label}
                    </span>
                    {status ? (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-semibold ${
                          status === "completed"
                            ? "bg-[#2CE58B]/15 text-[#2CE58B]"
                            : status === "interrupted"
                              ? "bg-[#FF9829]/15 text-[#FF9829]"
                              : status === "failed"
                                ? "bg-[#E5484D]/15 text-[#E5484D]"
                                : "bg-[var(--k3-bg-elevated)] text-[var(--k3-text-primary)]"
                        }`}
                      >
                        <CheckCircle2 className="h-2.5 w-2.5" />
                        {status}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    {assignedAgent ? (
                      <BotAvatar
                        accent={assignedAgent.accent}
                        shape={assignedAgent.avatarShape}
                        color={assignedAgent.chatColor}
                        size={18}
                      />
                    ) : null}
                    <div className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-[var(--k3-text-primary)]">
                      {node.title}
                    </div>
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-[var(--k3-text-secondary)]">
                    {assignedAgent
                      ? `@${assignedAgent.name}${node.providerId ? ` • ${node.providerId}` : ""}`
                      : node.kind === "trigger" && node.scheduleCron
                        ? `cron: ${node.scheduleCron}`
                        : node.kind === "condition"
                          ? node.conditionExpr || "notempty"
                          : node.kind === "output" && node.outputTargetType !== "none"
                            ? `-> ${node.outputTargetType}`
                            : node.kind}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Floating Zoom & Pan HUD Controls */}
          <div
            onPointerDown={(ev) => ev.stopPropagation()}
            className="k3-elevated pointer-events-auto absolute right-3 bottom-3 z-30 flex items-center gap-1 rounded-full px-2 py-1 text-[11px] shadow-lg"
          >
            <button
              type="button"
              onClick={() => stepZoom(-0.15)}
              title={t("Zoom out", "Perkecil")}
              aria-label={t("Zoom out canvas", "Perkecil kanvas")}
              className="rounded-full p-1 text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-dag-zoom-label="true"
              onClick={resetZoomView}
              title={t("Reset zoom to 100%", "Setel ulang zoom ke 100%")}
              className="min-w-[42px] rounded-full px-1.5 py-0.5 text-center font-mono text-[10.5px] font-semibold text-[var(--k3-text-primary)] transition hover:bg-[var(--k3-bg-hover)]"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => stepZoom(0.15)}
              title={t("Zoom in", "Perbesar")}
              aria-label={t("Zoom in canvas", "Perbesar kanvas")}
              className="rounded-full p-1 text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <span className="mx-0.5 h-3.5 w-px bg-[var(--k3-border-subtle)]" />
            <button
              type="button"
              onClick={() => fitGraphToViewport(nodes)}
              title={t("Fit graph to canvas", "Paskan graf ke layar")}
              aria-label={t("Fit graph to canvas", "Paskan graf ke layar")}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
            >
              <Maximize2 className="h-3 w-3" />
              <span>{t("Fit", "Pas")}</span>
            </button>
          </div>
          <div className="k3-elevated pointer-events-none absolute bottom-3 left-3 z-30 rounded-full px-2.5 py-1 text-[10px] text-[var(--k3-text-secondary)] shadow-sm">
            {t("Scroll to zoom · Drag canvas to pan", "Gulir untuk zoom · Seret kanvas untuk geser")}
          </div>
        </div>

        {/* Selected Node Property Inspector */}
        <div className="k3-surface space-y-3 p-3.5 lg:col-span-4">
          {selectedNode ? (
            <>
              <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] pb-2">
                <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                  {t("Node Inspector", "Inspektur Simpul")} (
                  {language === "id"
                    ? NODE_KIND_META[selectedNode.kind].labelId
                    : NODE_KIND_META[selectedNode.kind].label}
                  )
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleDeleteNode(selectedNode.id)}
                    aria-label={t("Delete selected node", "Hapus simpul terpilih")}
                    className="rounded p-1 text-[#E5484D] hover:bg-[#E5484D]/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="wf-node-title" className="k3-eyebrow mb-1 block">
                  {t("Title", "Judul")}
                </label>
                <input
                  id="wf-node-title"
                  type="text"
                  value={selectedNode.title}
                  onChange={(e) => updateSelectedNode({ title: e.target.value })}
                  className="k3-input w-full px-2.5 py-1.5 text-xs"
                />
              </div>

              {(selectedNode.kind === "agent" || selectedNode.kind === "llm") && (
                <div className="space-y-2">
                  <div>
                    <label htmlFor="wf-node-agent" className="k3-eyebrow mb-1 block">
                      {t("Target Agent", "Agen Target")}
                    </label>
                    <select
                      id="wf-node-agent"
                      value={selectedNode.agentId ?? ""}
                      onChange={(e) => updateSelectedNode({ agentId: e.target.value || null })}
                      className="k3-input w-full px-2.5 py-1.5 text-xs"
                    >
                      <option value="">{t("-- Select Agent --", "-- Pilih Agen --")}</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({a.providerId})
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedNode.kind === "llm" && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="wf-node-provider" className="k3-eyebrow mb-1 block">
                          {t("Provider Override", "Override Penyedia")}
                        </label>
                        <select
                          id="wf-node-provider"
                          value={selectedNode.providerId ?? ""}
                          onChange={(e) => updateSelectedNode({ providerId: e.target.value || null })}
                          className="k3-input w-full px-2 py-1.5 text-xs"
                        >
                          <option value="">{t("(Agent default)", "(Bawaan agen)")}</option>
                          {providers.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.displayName}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="wf-node-model" className="k3-eyebrow mb-1 block">
                          {t("Model Override", "Override Model")}
                        </label>
                        <input
                          id="wf-node-model"
                          type="text"
                          value={selectedNode.model ?? ""}
                          onChange={(e) => updateSelectedNode({ model: e.target.value.trim() || null })}
                          placeholder={t("e.g. gpt-5.4", "mis. gpt-5.4")}
                          className="k3-input w-full px-2 py-1.5 font-mono text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {selectedNode.kind === "trigger" && (
                <div>
                  <label htmlFor="wf-node-cron" className="k3-eyebrow mb-1 block">
                    {t("Cron Schedule (optional)", "Jadwal Cron (opsional)")}
                  </label>
                  <input
                    id="wf-node-cron"
                    type="text"
                    value={selectedNode.scheduleCron ?? ""}
                    onChange={(e) => updateSelectedNode({ scheduleCron: e.target.value || null })}
                    placeholder="*/15 * * * *"
                    className="k3-input w-full px-2.5 py-1.5 font-mono text-[11px] text-[#2CE58B]"
                  />
                  <div className="mt-1 text-[10px] text-[var(--k3-text-tertiary)]">
                    {t(
                      "5-field cron (min hour day month weekday). Runs automatically when set.",
                      "Cron 5-field (menit jam tanggal bulan hari). Berjalan otomatis jika diisi.",
                    )}
                  </div>
                </div>
              )}

              {selectedNode.kind === "condition"
                ? (() => {
                    const semantics = selectedNode.conditionSemantics ?? "legacy";
                    const validation = validateWorkflowConditionExpression(
                      selectedNode.conditionExpr,
                      semantics,
                    );
                    return (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="wf-node-cond" className="k3-eyebrow block">
                            {t("Condition Expression", "Ekspresi Kondisi")}
                          </label>
                          {semantics === "legacy" ? (
                            <button
                              type="button"
                              onClick={() => updateSelectedNode({ conditionSemantics: "v2" })}
                              className="rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--k3-text-primary)] hover:bg-[var(--k3-bg-hover)]"
                              title={t(
                                "Upgrade from Legacy v1 (notempty=truthy) to v2 (strict notempty vs bilingual truthy)",
                                "Tingkatkan dari Legacy v1 (notempty=truthy) ke v2 (notempty ketat vs truthy dwibahasa)",
                              )}
                            >
                              {t("Legacy v1 · Upgrade to v2", "Legacy v1 · Naik ke v2")}
                            </button>
                          ) : (
                            <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">v2</span>
                          )}
                        </div>
                        <input
                          id="wf-node-cond"
                          type="text"
                          value={selectedNode.conditionExpr}
                          onChange={(e) => updateSelectedNode({ conditionExpr: e.target.value })}
                          placeholder="notempty | truthy | equals:OK | contains:ERROR | regex:... | minlen:50"
                          className="k3-input w-full px-2.5 py-1.5 font-mono text-[11px] text-[#FF9829]"
                        />
                        {!validation.valid && validation.error ? (
                          <div className="rounded-[6px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-2 py-1 text-[10px] text-[#E5484D]">
                            {validation.error}
                          </div>
                        ) : validation.warning ? (
                          <div className="rounded-[6px] border border-[#FF9829]/30 bg-[#FF9829]/10 px-2 py-1 text-[10px] text-[var(--k3-text-secondary)]">
                            {validation.warning}
                          </div>
                        ) : (
                          <div className="text-[10px] text-[var(--k3-text-tertiary)]">
                            {t(
                              "notempty = any non-whitespace text; truthy = excludes false/no/0/fail/error/tidak/gagal.",
                              "notempty = teks apa pun yang terisi; truthy = menolak false/no/0/fail/error/tidak/gagal.",
                            )}
                          </div>
                        )}
                        <div className="rounded-[6px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-2">
                          <div className="mb-1 text-[10px] font-medium text-[var(--k3-text-secondary)]">
                            {t("Sample evaluation preview", "Pratinjau hasil evaluasi")}
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {validation.preview.map((sample) => (
                              <span
                                key={sample.input || "__empty__"}
                                className="inline-flex items-center gap-1 rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--k3-text-primary)]"
                              >
                                <span>{sample.input ? `"${sample.input}"` : '""'}</span>
                                <span>→</span>
                                <span
                                  className={
                                    sample.matched ? "font-semibold" : "text-[var(--k3-text-tertiary)]"
                                  }
                                >
                                  {sample.matched ? "YES" : "NO"}
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })()
                : null}

              {selectedNode.kind === "approval" ? (
                <label className="flex items-center gap-2 rounded-[8px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-2.5 py-2 text-[11px] text-[var(--k3-text-primary)]">
                  <input
                    type="checkbox"
                    checked={Boolean(selectedNode.durableApproval)}
                    onChange={(e) => updateSelectedNode({ durableApproval: e.target.checked })}
                    className="h-3.5 w-3.5 accent-[#FF9829]"
                  />
                  <span>
                    {t(
                      "Durable hibernation (survives restarts until approved)",
                      "Hibernasi persisten (bertahan meski server restart hingga disetujui)",
                    )}
                  </span>
                </label>
              ) : null}

              {selectedNode.kind === "http" ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label htmlFor="wf-node-http-method" className="k3-eyebrow mb-1 block">
                        {t("Method", "Metode")}
                      </label>
                      <select
                        id="wf-node-http-method"
                        value={selectedNode.httpMethod ?? "GET"}
                        onChange={(e) =>
                          updateSelectedNode({
                            httpMethod: e.target.value as WorkflowNode["httpMethod"],
                          })
                        }
                        className="k3-input w-full px-2 py-1.5 text-xs"
                      >
                        <option value="GET">GET</option>
                        <option value="POST">POST</option>
                        <option value="PUT">PUT</option>
                        <option value="PATCH">PATCH</option>
                        <option value="DELETE">DELETE</option>
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label htmlFor="wf-node-http-url" className="k3-eyebrow mb-1 block">
                        {t("URL (SSRF-guarded)", "URL (dilindungi SSRF)")}
                      </label>
                      <input
                        id="wf-node-http-url"
                        type="url"
                        value={selectedNode.httpUrl ?? ""}
                        onChange={(e) => updateSelectedNode({ httpUrl: e.target.value || null })}
                        placeholder="https://api.example.com/v1/items"
                        className="k3-input w-full px-2.5 py-1.5 font-mono text-[11px]"
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              {selectedNode.kind === "loop" ? (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="wf-node-loop-delim" className="k3-eyebrow mb-1 block">
                      {t("Split Mode", "Pemisah Item")}
                    </label>
                    <input
                      id="wf-node-loop-delim"
                      type="text"
                      value={selectedNode.loopDelimiter ?? "\\n"}
                      onChange={(e) => updateSelectedNode({ loopDelimiter: e.target.value || "\n" })}
                      placeholder="\\n or json or ,"
                      className="k3-input w-full px-2.5 py-1.5 font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label htmlFor="wf-node-loop-max" className="k3-eyebrow mb-1 block">
                      {t("Max Items", "Maks. Item")}
                    </label>
                    <input
                      id="wf-node-loop-max"
                      type="number"
                      min={1}
                      max={100}
                      value={selectedNode.loopMaxItems ?? 25}
                      onChange={(e) =>
                        updateSelectedNode({
                          loopMaxItems: Math.max(1, Math.min(100, Number(e.target.value) || 25)),
                        })
                      }
                      className="k3-input w-full px-2.5 py-1.5 font-mono text-[11px]"
                    />
                  </div>
                </div>
              ) : null}

              {selectedNode.kind === "subworkflow" ? (
                <div>
                  <label htmlFor="wf-node-subwf" className="k3-eyebrow mb-1 block">
                    {t("Target Subworkflow", "Sub-Alur Target")}
                  </label>
                  <select
                    id="wf-node-subwf"
                    value={selectedNode.subworkflowId ?? ""}
                    onChange={(e) => updateSelectedNode({ subworkflowId: e.target.value || null })}
                    className="k3-input w-full px-2.5 py-1.5 text-xs"
                  >
                    <option value="">{t("-- Select Workflow --", "-- Pilih Alur Kerja --")}</option>
                    {workflows
                      .filter((w) => w.id !== selectedWorkflowId)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                  </select>
                </div>
              ) : null}

              {selectedNode.kind === "output" ? (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="wf-node-out-type" className="k3-eyebrow mb-1 block">
                      {t("Target Type", "Jenis Target")}
                    </label>
                    <select
                      id="wf-node-out-type"
                      value={selectedNode.outputTargetType}
                      onChange={(e) =>
                        updateSelectedNode({
                          outputTargetType: e.target.value as WorkflowNode["outputTargetType"],
                          outputTargetId: null,
                        })
                      }
                      className="k3-input w-full px-2 py-1.5 text-xs"
                    >
                      <option value="none">{t("Log Only", "Hanya Log")}</option>
                      <option value="channel">{t("Shared Channel", "Kanal Bersama")}</option>
                      <option value="bridge">{t("Messaging Bridge", "Bridge Pesan")}</option>
                      <option value="webhook">{t("Webhook Dispatch", "Kirim Webhook")}</option>
                    </select>
                  </div>
                  {selectedNode.outputTargetType !== "none" ? (
                    <div>
                      <label htmlFor="wf-node-out-id" className="k3-eyebrow mb-1 block">
                        {t("Destination", "Tujuan")}
                      </label>
                      <select
                        id="wf-node-out-id"
                        value={selectedNode.outputTargetId ?? ""}
                        onChange={(e) => updateSelectedNode({ outputTargetId: e.target.value || null })}
                        className="k3-input w-full px-2 py-1.5 text-xs"
                      >
                        <option value="">{t("-- Pick --", "-- Pilih --")}</option>
                        {selectedNode.outputTargetType === "channel" &&
                          channels.map((c) => (
                            <option key={c.id} value={c.id}>
                              #{c.name}
                            </option>
                          ))}
                        {selectedNode.outputTargetType === "bridge" &&
                          bridges.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.platform}: {b.name}
                            </option>
                          ))}
                        {selectedNode.outputTargetType === "webhook" &&
                          webhooks.map((w) => (
                            <option key={w.id} value={w.id}>
                              /{w.slug}
                            </option>
                          ))}
                      </select>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <ExpandablePromptEditor
                id="wf-node-prompt"
                label={
                  selectedNode.kind === "approval"
                    ? t("Approval Gate Prompt", "Prompt Gerbang Persetujuan")
                    : t("Prompt / Template", "Prompt / Templat")
                }
                modalTitle={t(
                  `Node Prompt · ${selectedNode.title || selectedNode.id}`,
                  `Prompt Node · ${selectedNode.title || selectedNode.id}`,
                )}
                rows={4}
                monospace
                insertVariables={selectedNode.kind === "approval" ? undefined : ["{{input}}", "{{prev}}"]}
                value={selectedNode.promptTemplate}
                onChange={(val) => updateSelectedNode({ promptTemplate: val })}
              />

              {/* Outgoing Edge Builder */}
              <div className="space-y-1.5 border-t border-[var(--k3-border-subtle)] pt-2">
                <div className="k3-eyebrow">{t("Connect Outgoing Edge", "Hubungkan Sisi Keluar")}</div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConnectFromNodeId(selectedNode.id);
                      setConnectBranch("always");
                    }}
                    className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px]"
                  >
                    <Link2 className="h-3 w-3" />
                    {t("Always", "Selalu")} {"->"}
                  </button>
                  {selectedNode.kind === "condition" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setConnectFromNodeId(selectedNode.id);
                          setConnectBranch("yes");
                        }}
                        className="inline-flex items-center gap-1 rounded-[7px] border border-[#2CE58B]/40 bg-[#2CE58B]/10 px-2 py-1 text-[11px] text-[#2CE58B] hover:bg-[#2CE58B]/20"
                      >
                        <Link2 className="h-3 w-3" />
                        {t("If YES", "Jika YA")} {"->"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConnectFromNodeId(selectedNode.id);
                          setConnectBranch("no");
                        }}
                        className="inline-flex items-center gap-1 rounded-[7px] border border-[#FF9829]/40 bg-[#FF9829]/10 px-2 py-1 text-[11px] text-[#FF9829] hover:bg-[#FF9829]/20"
                      >
                        <Link2 className="h-3 w-3" />
                        {t("If NO", "Jika TIDAK")} {"->"}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-[var(--k3-text-tertiary)]">
              {t(
                "Click a node on the canvas to configure it.",
                "Klik simpul di kanvas untuk mengonfigurasinya.",
              )}
            </p>
          )}
        </div>
      </div>

      {/* Latest Run Live Step Trace */}
      {latestRunForSelected ? (
        <div className="k3-surface p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2 font-semibold text-[var(--k3-text-primary)]">
              <K3StatusDot
                tone={
                  latestRunForSelected.status === "completed"
                    ? "healthy"
                    : latestRunForSelected.status === "interrupted" ||
                        latestRunForSelected.status === "waiting_approval"
                      ? "warning"
                      : latestRunForSelected.status === "failed"
                        ? "danger"
                        : "info"
                }
              />
              {t("Latest Run Trace", "Jejak Eksekusi Terbaru")} ({latestRunForSelected.id.slice(0, 8)}) ·{" "}
              {latestRunForSelected.triggeredBy}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {latestRunForSelected.status === "waiting_approval" ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResolveApproval(latestRunForSelected, true)}
                    className="rounded-[8px] border border-[#2CE58B]/40 bg-[#2CE58B]/15 px-2.5 py-1 text-[11px] font-semibold text-[#2CE58B] hover:bg-[#2CE58B]/25 disabled:opacity-50"
                  >
                    {t("Approve & Resume", "Setujui & Lanjutkan")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleResolveApproval(latestRunForSelected, false)}
                    className="rounded-[8px] border border-[#E5484D]/40 bg-[#E5484D]/15 px-2.5 py-1 text-[11px] font-semibold text-[#E5484D] hover:bg-[#E5484D]/25 disabled:opacity-50"
                  >
                    {t("Reject", "Tolak")}
                  </button>
                </>
              ) : latestRunForSelected.stepResults.some((s) => s.sideEffectStatus === "pending") ? (
                <span
                  role="status"
                  className="inline-flex items-center rounded-[8px] border border-amber-400/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-200"
                >
                  {t("Awaiting delivery", "Menunggu pengiriman")}
                </span>
              ) : latestRunForSelected.status === "interrupted" ? (
                (() => {
                  const hasUncertain = latestRunForSelected.stepResults.some(
                    (sr) =>
                      sr.status === "interrupted" &&
                      sr.sideEffectStatus !== "none" &&
                      sr.sideEffectStatus !== "confirmed",
                  );
                  return (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResumeRun(latestRunForSelected, false)}
                        className="rounded-[8px] border border-[#2CE58B]/40 bg-[#2CE58B]/15 px-2.5 py-1 text-[11px] font-semibold text-[#2CE58B] hover:bg-[#2CE58B]/25 disabled:opacity-50"
                      >
                        {t("Resume from Safe Point", "Lanjutkan dari Titik Aman")}
                      </button>
                      {hasUncertain ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResumeRun(latestRunForSelected, true)}
                          className="rounded-[8px] border border-[#FF9829]/40 bg-[#FF9829]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FF9829] hover:bg-[#FF9829]/25 disabled:opacity-50"
                        >
                          {t("Confirm & Re-run Uncertain Step", "Konfirmasi & Ulangi Langkah Belum Pasti")}
                        </button>
                      ) : null}
                    </>
                  );
                })()
              ) : null}
              <span
                className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  latestRunForSelected.status === "completed"
                    ? "bg-[#2CE58B]/15 text-[#2CE58B]"
                    : latestRunForSelected.status === "interrupted" ||
                        latestRunForSelected.status === "waiting_approval"
                      ? "bg-[#FF9829]/15 text-[#FF9829]"
                      : latestRunForSelected.status === "failed"
                        ? "bg-[#E5484D]/15 text-[#E5484D]"
                        : "bg-[#5E6AD2]/15 text-[#8A94E8]"
                }`}
              >
                {latestRunForSelected.status}
              </span>
            </div>
          </div>
          <div className="k3-pane divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
            {latestRunForSelected.stepResults.map((sr) => (
              <div key={sr.stepId} className="k3-row-hover px-3 py-2 text-xs">
                <div className="flex items-center justify-between font-semibold text-[var(--k3-text-primary)]">
                  <span className="truncate">{sr.stepName}</span>
                  <span
                    className={`font-mono text-[10px] ${
                      sr.status === "completed"
                        ? "text-[#2CE58B]"
                        : sr.status === "interrupted"
                          ? "text-[#FF9829]"
                          : sr.status === "failed"
                            ? "text-[#E5484D]"
                            : "text-[var(--k3-text-secondary)]"
                    }`}
                  >
                    {sr.sideEffectStatus === "pending" ? t("queued", "menunggu") : sr.status}
                    {sr.status === "interrupted" && sr.sideEffectStatus === "uncertain"
                      ? ` (${t("uncertain", "belum pasti")})`
                      : ""}
                  </span>
                </div>
                <p className="mt-1 line-clamp-3 font-mono text-[10px] text-[var(--k3-text-secondary)]">
                  {sr.output}
                </p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
