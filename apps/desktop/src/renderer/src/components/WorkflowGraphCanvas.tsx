import type {
  Agent,
  Channel,
  MessagingBridge,
  ProviderAvailability,
  WebhookRoute,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeKind,
  WorkflowRun,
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
    colorClass: "sapbot-matte-card border-[#2CE58B]/60",
    badgeClass: "bg-emerald-500/20 text-emerald-300",
    icon: Zap,
  },
  prompt: {
    label: "Prompt",
    labelId: "Prompt",
    colorClass: "sapbot-matte-card border-zinc-600/80",
    badgeClass: "bg-zinc-500/15 text-slate-200",
    icon: StickyNote,
  },
  llm: {
    label: "LLM Call",
    labelId: "Panggilan LLM",
    colorClass: "sapbot-matte-card border-zinc-500/80",
    badgeClass: "bg-zinc-500/15 text-slate-100",
    icon: Cpu,
  },
  agent: {
    label: "Agent",
    labelId: "Agen",
    colorClass: "sapbot-matte-card border-[#FF4D8D]/70",
    badgeClass: "bg-pink-500/20 text-pink-300",
    icon: Bot,
  },
  condition: {
    label: "Condition",
    labelId: "Kondisi",
    colorClass: "sapbot-matte-card border-amber-500/60",
    badgeClass: "bg-amber-500/20 text-amber-300",
    icon: GitBranch,
  },
  approval: {
    label: "Approval",
    labelId: "Persetujuan",
    colorClass: "sapbot-matte-card border-[#FF9829]/75",
    badgeClass: "bg-orange-500/20 text-orange-300",
    icon: ShieldAlert,
  },
  output: {
    label: "Output",
    labelId: "Keluaran",
    colorClass: "sapbot-matte-card border-[#A67BFF]/60",
    badgeClass: "bg-violet-500/20 text-violet-300",
    icon: BellRing,
  },
  note: {
    label: "Note",
    labelId: "Catatan",
    colorClass: "sapbot-matte-card",
    badgeClass: "bg-slate-700 text-slate-300",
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
    conditionExpr: kind === "condition" ? "notEmpty" : "",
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
  cond.conditionExpr = "notEmpty";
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
    <div className="sapbot-matte-card space-y-4 rounded-2xl border p-4">
      {/* Workflow Selector + Metadata Header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {workflows.map((wf) => (
            <button
              key={wf.id}
              type="button"
              onClick={() => {
                dirtyRef.current = false;
                setSelectedWorkflowId(wf.id);
              }}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                selectedWorkflowId === wf.id
                  ? "sapbot-active-chip font-semibold"
                  : "sapbot-matte-card border text-slate-300 hover:border-zinc-500"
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
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
              selectedWorkflowId === "new"
                ? "sapbot-linear-cta font-semibold"
                : "border border-dashed border-slate-700 text-slate-300 hover:border-zinc-500 hover:text-slate-100"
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
            className="sapbot-matte-card w-48 rounded-lg border px-2.5 py-1 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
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
            className="sapbot-matte-card w-44 rounded-lg border px-2.5 py-1 font-mono text-[11px] text-slate-300 focus:border-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSave()}
            className="sapbot-linear-cta inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50"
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
                  className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30"
                >
                  {t("Confirm Delete", "Konfirmasi Hapus")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteWorkflow(false)}
                  className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                >
                  {t("Cancel", "Batal")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteWorkflow(true)}
                aria-label={t("Delete workflow", "Hapus alur kerja")}
                className="rounded-lg border border-rose-500/30 p-1.5 text-rose-400 hover:bg-rose-500/15"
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
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            {t("Add Node:", "Tambah Simpul:")}
          </span>
          {(Object.keys(NODE_KIND_META) as WorkflowNodeKind[]).map((kind) => {
            const meta = NODE_KIND_META[kind];
            const Icon = meta.icon;
            return (
              <button
                key={kind}
                type="button"
                onClick={() => handleAddNode(kind)}
                className="sapbot-matte-pill inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-slate-200 hover:border-zinc-500"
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
            className="sapbot-matte-pill inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] text-slate-200 hover:border-zinc-500"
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
            className="sapbot-matte-card w-52 rounded-lg border px-2.5 py-1 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRun()}
            className="sapbot-linear-cta inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition disabled:opacity-50"
          >
            <Play className="h-3 w-3" />
            {t("Run DAG", "Jalankan DAG")}
          </button>
        </div>
      </div>

      {connectFromNodeId ? (
        <div className="flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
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
            className="rounded border border-amber-400/40 px-2 py-0.5 text-[11px] hover:bg-amber-500/20"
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
          className={`sapbot-dag-canvas relative h-[460px] select-none overflow-hidden rounded-2xl border border-[#1C2034] lg:col-span-8 ${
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
                const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
                const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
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
              const mx = Math.round((from.x + NODE_WIDTH + to.x) / 2);
              const my = Math.round((from.y + to.y + NODE_HEIGHT) / 2);
              return (
                <button
                  key={`badge-${edge.id}`}
                  type="button"
                  onPointerDown={(ev) => ev.stopPropagation()}
                  onClick={() => {
                    dirtyRef.current = true;
                    setEdges((prev) => prev.filter((e) => e.id !== edge.id));
                  }}
                  title={t("Click to remove edge", "Klik untuk menghapus sisi")}
                  style={{ left: mx - 18, top: my - 10 }}
                  className="pointer-events-auto absolute z-10 rounded-full border border-slate-700 bg-slate-900/95 px-1.5 py-0.5 font-mono text-[9px] text-slate-300 hover:border-rose-400 hover:text-rose-300"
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
                <div
                  key={node.id}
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
                  className={`pointer-events-auto absolute z-20 cursor-grab select-none rounded-xl border p-2 shadow-lg transition ${meta.colorClass} ${
                    isSelected ? "ring-2 ring-sky-400" : "hover:border-slate-500"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${meta.badgeClass}`}
                    >
                      <Icon className="h-2.5 w-2.5" />
                      {language === "id" ? meta.labelId : meta.label}
                    </span>
                    {status ? (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-semibold ${
                          status === "completed"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : status === "interrupted"
                              ? "bg-amber-500/20 text-amber-300"
                              : status === "failed"
                                ? "bg-rose-500/20 text-rose-300"
                                : "bg-zinc-500/20 text-slate-200"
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
                    <div className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-white">
                      {node.title}
                    </div>
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-slate-400">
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
                </div>
              );
            })}
          </div>

          {/* Floating Zoom & Pan HUD Controls */}
          <div
            onPointerDown={(ev) => ev.stopPropagation()}
            className="sapbot-matte-panel pointer-events-auto absolute right-3 bottom-3 z-30 flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] shadow-lg"
          >
            <button
              type="button"
              onClick={() => stepZoom(-0.15)}
              title={t("Zoom out", "Perkecil")}
              aria-label={t("Zoom out canvas", "Perkecil kanvas")}
              className="rounded-full p-1 text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-dag-zoom-label="true"
              onClick={resetZoomView}
              title={t("Reset zoom to 100%", "Setel ulang zoom ke 100%")}
              className="min-w-[42px] rounded-full px-1.5 py-0.5 text-center font-mono text-[10.5px] font-semibold text-slate-200 transition hover:bg-slate-800"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => stepZoom(0.15)}
              title={t("Zoom in", "Perbesar")}
              aria-label={t("Zoom in canvas", "Perbesar kanvas")}
              className="rounded-full p-1 text-slate-300 transition hover:bg-slate-800 hover:text-white"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <span className="mx-0.5 h-3.5 w-px bg-slate-800" />
            <button
              type="button"
              onClick={() => fitGraphToViewport(nodes)}
              title={t("Fit graph to canvas", "Paskan graf ke layar")}
              aria-label={t("Fit graph to canvas", "Paskan graf ke layar")}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium text-slate-300 transition hover:bg-slate-800 hover:text-slate-100"
            >
              <Maximize2 className="h-3 w-3" />
              <span>{t("Fit", "Pas")}</span>
            </button>
          </div>
          <div className="sapbot-matte-panel pointer-events-none absolute bottom-3 left-3 z-30 rounded-full border px-2.5 py-1 text-[10px] text-slate-400 shadow-sm">
            {t("Scroll to zoom · Drag canvas to pan", "Gulir untuk zoom · Seret kanvas untuk geser")}
          </div>
        </div>

        {/* Selected Node Property Inspector */}
        <div className="sapbot-matte-card space-y-3 rounded-xl border p-3 lg:col-span-4">
          {selectedNode ? (
            <>
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="text-xs font-bold text-white">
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
                    className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="wf-node-title"
                  className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                >
                  {t("Title", "Judul")}
                </label>
                <input
                  id="wf-node-title"
                  type="text"
                  value={selectedNode.title}
                  onChange={(e) => updateSelectedNode({ title: e.target.value })}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>

              {(selectedNode.kind === "agent" || selectedNode.kind === "llm") && (
                <div className="space-y-2">
                  <div>
                    <label
                      htmlFor="wf-node-agent"
                      className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                    >
                      {t("Target Agent", "Agen Target")}
                    </label>
                    <select
                      id="wf-node-agent"
                      value={selectedNode.agentId ?? ""}
                      onChange={(e) => updateSelectedNode({ agentId: e.target.value || null })}
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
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
                        <label
                          htmlFor="wf-node-provider"
                          className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                        >
                          {t("Provider Override", "Override Penyedia")}
                        </label>
                        <select
                          id="wf-node-provider"
                          value={selectedNode.providerId ?? ""}
                          onChange={(e) => updateSelectedNode({ providerId: e.target.value || null })}
                          className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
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
                        <label
                          htmlFor="wf-node-model"
                          className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                        >
                          {t("Model Override", "Override Model")}
                        </label>
                        <input
                          id="wf-node-model"
                          type="text"
                          value={selectedNode.model ?? ""}
                          onChange={(e) => updateSelectedNode({ model: e.target.value.trim() || null })}
                          placeholder={t("e.g. gpt-5.4", "mis. gpt-5.4")}
                          className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {selectedNode.kind === "trigger" && (
                <div>
                  <label
                    htmlFor="wf-node-cron"
                    className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                  >
                    {t("Cron Schedule (optional)", "Jadwal Cron (opsional)")}
                  </label>
                  <input
                    id="wf-node-cron"
                    type="text"
                    value={selectedNode.scheduleCron ?? ""}
                    onChange={(e) => updateSelectedNode({ scheduleCron: e.target.value || null })}
                    placeholder="*/15 * * * *"
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-emerald-300"
                  />
                  <div className="mt-1 text-[10px] text-slate-500">
                    {t(
                      "5-field cron (min hour day month weekday). Runs automatically when set.",
                      "Cron 5-field (menit jam tanggal bulan hari). Berjalan otomatis jika diisi.",
                    )}
                  </div>
                </div>
              )}

              {selectedNode.kind === "condition" ? (
                <div>
                  <label
                    htmlFor="wf-node-cond"
                    className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                  >
                    {t("Condition Expression", "Ekspresi Kondisi")}
                  </label>
                  <input
                    id="wf-node-cond"
                    type="text"
                    value={selectedNode.conditionExpr}
                    onChange={(e) => updateSelectedNode({ conditionExpr: e.target.value })}
                    placeholder="notempty | equals:OK | contains:ERROR | regex:... | minlen:50"
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-amber-300"
                  />
                </div>
              ) : null}

              {selectedNode.kind === "output" ? (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="wf-node-out-type"
                      className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                    >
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
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                    >
                      <option value="none">{t("Log Only", "Hanya Log")}</option>
                      <option value="channel">{t("Shared Channel", "Kanal Bersama")}</option>
                      <option value="bridge">{t("Messaging Bridge", "Bridge Pesan")}</option>
                      <option value="webhook">{t("Webhook Dispatch", "Kirim Webhook")}</option>
                    </select>
                  </div>
                  {selectedNode.outputTargetType !== "none" ? (
                    <div>
                      <label
                        htmlFor="wf-node-out-id"
                        className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                      >
                        {t("Destination", "Tujuan")}
                      </label>
                      <select
                        id="wf-node-out-id"
                        value={selectedNode.outputTargetId ?? ""}
                        onChange={(e) => updateSelectedNode({ outputTargetId: e.target.value || null })}
                        className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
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

              <div>
                <label
                  htmlFor="wf-node-prompt"
                  className="mb-1 block text-[10px] font-semibold uppercase text-slate-400"
                >
                  {selectedNode.kind === "approval"
                    ? t("Approval Gate Prompt", "Prompt Gerbang Persetujuan")
                    : `${t("Prompt / Template", "Prompt / Templat")} ({{input}}, {{prev}})`}
                </label>
                <textarea
                  id="wf-node-prompt"
                  rows={3}
                  value={selectedNode.promptTemplate}
                  onChange={(e) => updateSelectedNode({ promptTemplate: e.target.value })}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 p-2 font-mono text-[11px] text-slate-100"
                />
              </div>

              {/* Outgoing Edge Builder */}
              <div className="space-y-1.5 border-t border-slate-800 pt-2">
                <div className="text-[10px] font-semibold uppercase text-slate-400">
                  {t("Connect Outgoing Edge", "Hubungkan Sisi Keluar")}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConnectFromNodeId(selectedNode.id);
                      setConnectBranch("always");
                    }}
                    className="sapbot-matte-pill inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] text-slate-200 hover:border-zinc-500"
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
                        className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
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
                        className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300 hover:bg-amber-500/20"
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
            <p className="text-xs text-slate-500">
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
        <div className="sapbot-matte-card rounded-xl border p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-200">
              {t("Latest Run Trace", "Jejak Eksekusi Terbaru")} ({latestRunForSelected.id.slice(0, 8)}) ·{" "}
              {latestRunForSelected.triggeredBy}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {latestRunForSelected.status === "interrupted"
                ? (() => {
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
                          className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                        >
                          {t("Resume from Safe Point", "Lanjutkan dari Titik Aman")}
                        </button>
                        {hasUncertain ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResumeRun(latestRunForSelected, true)}
                            className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
                          >
                            {t("Confirm & Re-run Uncertain Step", "Konfirmasi & Ulangi Langkah Belum Pasti")}
                          </button>
                        ) : null}
                      </>
                    );
                  })()
                : null}
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                  latestRunForSelected.status === "completed"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : latestRunForSelected.status === "interrupted"
                      ? "bg-amber-500/15 text-amber-300"
                      : latestRunForSelected.status === "failed"
                        ? "bg-rose-500/15 text-rose-300"
                        : "bg-sky-500/15 text-sky-300"
                }`}
              >
                {latestRunForSelected.status}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            {latestRunForSelected.stepResults.map((sr) => (
              <div key={sr.stepId} className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 text-xs">
                <div className="flex items-center justify-between font-semibold text-slate-200">
                  <span className="truncate">{sr.stepName}</span>
                  <span
                    className={`text-[10px] ${
                      sr.status === "completed"
                        ? "text-emerald-400"
                        : sr.status === "interrupted"
                          ? "text-amber-400"
                          : sr.status === "failed"
                            ? "text-rose-400"
                            : "text-slate-400"
                    }`}
                  >
                    {sr.status}
                    {sr.status === "interrupted" && sr.sideEffectStatus === "uncertain"
                      ? ` (${t("uncertain", "belum pasti")})`
                      : ""}
                  </span>
                </div>
                <p className="mt-1 line-clamp-3 font-mono text-[10px] text-slate-400">{sr.output}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
