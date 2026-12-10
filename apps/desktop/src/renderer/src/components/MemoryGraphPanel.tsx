import type {
  Agent,
  MemoryGraphEdge,
  MemoryGraphNode,
  MemoryGraphResult,
  MemoryScope,
} from "@sapbot/contracts";
import {
  Bot,
  Clock,
  Hash,
  Network,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wrench,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n";

interface MemoryGraphPanelProps {
  agents: Agent[];
}

interface PositionedNode extends MemoryGraphNode {
  x: number;
  y: number;
}

const VIEW_WIDTH = 960;
const VIEW_HEIGHT = 600;
const CENTER_X = VIEW_WIDTH / 2;
const CENTER_Y = VIEW_HEIGHT / 2;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

function layoutGraphNodes(nodes: MemoryGraphNode[], edges: MemoryGraphEdge[]): Map<string, PositionedNode> {
  const positioned = new Map<string, PositionedNode>();
  const agentNodes = nodes.filter((n) => n.kind === "agent");
  const channelNodes = nodes.filter((n) => n.kind === "channel");
  const skillNodes = nodes.filter((n) => n.kind === "skill");
  const memoryNodes = nodes.filter((n) => n.kind === "memory");

  const agentAngleMap = new Map<string, number>();
  agentNodes.forEach((node, idx) => {
    const angle = (idx / Math.max(1, agentNodes.length)) * Math.PI * 2 - Math.PI / 2;
    agentAngleMap.set(node.id, angle);
    const radius = agentNodes.length === 1 ? 0 : 145;
    positioned.set(node.id, {
      ...node,
      x: CENTER_X + Math.cos(angle) * radius,
      y: CENTER_Y + Math.sin(angle) * radius,
    });
  });

  channelNodes.forEach((node, idx) => {
    const span = Math.PI * 0.8;
    const angle = -Math.PI + 0.35 + (idx / Math.max(1, channelNodes.length)) * span;
    positioned.set(node.id, {
      ...node,
      x: CENTER_X + Math.cos(angle) * 245,
      y: CENTER_Y + Math.sin(angle) * 215,
    });
  });

  skillNodes.forEach((node, idx) => {
    const angle = -Math.PI * 0.35 + (idx / Math.max(1, skillNodes.length)) * Math.PI * 0.7;
    positioned.set(node.id, {
      ...node,
      x: CENTER_X + Math.cos(angle) * 285,
      y: CENTER_Y + Math.sin(angle) * 230,
    });
  });

  memoryNodes.forEach((node, idx) => {
    const ownerAngle = node.agentId ? agentAngleMap.get(`agent:${node.agentId}`) : undefined;
    const jitter = (hashString(node.id) - 0.5) * 1.15;
    const baseAngle =
      ownerAngle !== undefined ? ownerAngle + jitter : (idx / Math.max(1, memoryNodes.length)) * Math.PI * 2;
    const radius = 215 + hashString(`${node.id}:r`) * 110;
    positioned.set(node.id, {
      ...node,
      x: Math.max(46, Math.min(VIEW_WIDTH - 46, CENTER_X + Math.cos(baseAngle) * radius)),
      y: Math.max(44, Math.min(VIEW_HEIGHT - 44, CENTER_Y + Math.sin(baseAngle) * radius)),
    });
  });

  // Lightweight deterministic overlap relaxation (zero animation loop / GPU cost)
  const nodeList = Array.from(positioned.values());
  const byId = positioned;
  for (let iter = 0; iter < 18; iter += 1) {
    for (let i = 0; i < nodeList.length; i += 1) {
      const a = nodeList[i];
      if (!a) continue;
      for (let j = i + 1; j < nodeList.length; j += 1) {
        const b = nodeList[j];
        if (!b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;
        const minDist = a.kind === "memory" && b.kind === "memory" ? 30 : 44;
        if (distSq > 0.01 && distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const push = ((minDist - dist) / dist) * 0.35;
          const ox = dx * push;
          const oy = dy * push;
          if (a.kind !== "agent") {
            a.x -= ox;
            a.y -= oy;
          }
          if (b.kind !== "agent") {
            b.x += ox;
            b.y += oy;
          }
        }
      }
    }
    for (const edge of edges) {
      const src = byId.get(edge.source);
      const dst = byId.get(edge.target);
      if (!src || !dst || src.kind === "agent" || dst.kind === "agent") continue;
      if (edge.kind === "tag_link") {
        const dx = dst.x - src.x;
        const dy = dst.y - src.y;
        src.x += dx * 0.015;
        src.y += dy * 0.015;
        dst.x -= dx * 0.015;
        dst.y -= dy * 0.015;
      }
    }
    for (const n of nodeList) {
      n.x = Math.max(42, Math.min(VIEW_WIDTH - 42, n.x));
      n.y = Math.max(40, Math.min(VIEW_HEIGHT - 40, n.y));
    }
  }

  return positioned;
}

const NODE_COLORS: Record<MemoryGraphNode["kind"], { fill: string; stroke: string; text: string }> = {
  agent: { fill: "#10b981", stroke: "#6ee7b7", text: "text-emerald-300" },
  memory: { fill: "#6366f1", stroke: "#a5b4fc", text: "text-indigo-300" },
  channel: { fill: "#06b6d4", stroke: "#67e8f9", text: "text-cyan-300" },
  skill: { fill: "#f59e0b", stroke: "#fcd34d", text: "text-amber-300" },
};

export function MemoryGraphPanel({ agents }: MemoryGraphPanelProps): React.JSX.Element {
  const { t } = useI18n();
  const [graph, setGraph] = useState<MemoryGraphResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [agentFilter, setAgentFilter] = useState<string>("");
  const [scopeFilter, setScopeFilter] = useState<MemoryScope | "">("");
  const [includeTagLinks, setIncludeTagLinks] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const [timelineRatio, setTimelineRatio] = useState(100);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await window.sapbot.getMemoryGraph({
        agentId: agentFilter || undefined,
        scope: scopeFilter || undefined,
        includeTagLinks,
        limit: 220,
      });
      setGraph(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [agentFilter, scopeFilter, includeTagLinks]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  const sortedTimestamps = useMemo(() => {
    if (!graph) return [] as string[];
    const set = new Set<string>();
    for (const node of graph.nodes) {
      if (node.kind === "memory" && node.timestamp) {
        set.add(node.timestamp);
      }
    }
    return Array.from(set).sort();
  }, [graph]);

  const cutoffIso = useMemo(() => {
    if (sortedTimestamps.length === 0 || timelineRatio >= 100) return null;
    const idx = Math.max(
      0,
      Math.min(sortedTimestamps.length - 1, Math.floor((timelineRatio / 100) * sortedTimestamps.length)),
    );
    return sortedTimestamps[idx] ?? null;
  }, [sortedTimestamps, timelineRatio]);

  const visibleNodes = useMemo(() => {
    if (!graph) return [] as MemoryGraphNode[];
    if (!cutoffIso) return graph.nodes;
    return graph.nodes.filter((n) => n.kind !== "memory" || !n.timestamp || n.timestamp <= cutoffIso);
  }, [graph, cutoffIso]);

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(() => {
    if (!graph) return [] as MemoryGraphEdge[];
    return graph.edges.filter((e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target));
  }, [graph, visibleNodeIds]);

  const positionedMap = useMemo(
    () => layoutGraphNodes(visibleNodes, visibleEdges),
    [visibleNodes, visibleEdges],
  );

  const selectedNode = selectedNodeId ? (positionedMap.get(selectedNodeId) ?? null) : null;

  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [] as MemoryGraphEdge[];
    return visibleEdges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id);
  }, [selectedNode, visibleEdges]);

  const connectedNeighborIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of connectedEdges) {
      ids.add(e.source);
      ids.add(e.target);
    }
    return ids;
  }, [connectedEdges]);

  const resetViewport = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  return (
    <div className="space-y-4">
      {/* Controls Bar */}
      <div className="sapbot-matte-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            aria-label={t("Filter by agent", "Filter agen")}
            className="rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500/60 focus:outline-none"
          >
            <option value="">{t("All Agents", "Semua Agen")}</option>
            {agents.map((ag) => (
              <option key={ag.id} value={ag.id}>
                {ag.name}
              </option>
            ))}
          </select>

          <select
            value={scopeFilter}
            onChange={(e) => setScopeFilter((e.target.value || "") as MemoryScope | "")}
            aria-label={t("Filter by memory scope", "Filter cakupan memori")}
            className="rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500/60 focus:outline-none"
          >
            <option value="">{t("All Scopes", "Semua Cakupan")}</option>
            <option value="private">private</option>
            <option value="channel">channel</option>
            <option value="shared-agent">shared-agent</option>
            <option value="shared-global">shared-global</option>
          </select>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={includeTagLinks}
              onChange={(e) => setIncludeTagLinks(e.target.checked)}
              className="accent-emerald-500"
            />
            <span>{t("Tag Cross-Links", "Tautan Tag")}</span>
          </label>
        </div>

        <div className="flex items-center gap-2">
          {graph ? (
            <span className="rounded-lg border border-slate-700/80 bg-slate-900/70 px-2.5 py-1 text-[11px] text-slate-400">
              {graph.usedWalSideReader ? "WAL Side Reader" : "Primary DB"} · {visibleNodes.length}{" "}
              {t("nodes", "node")} · {visibleEdges.length} {t("edges", "relasi")}
            </span>
          ) : null}

          <button
            type="button"
            onClick={() => void loadGraph()}
            disabled={loading}
            className="sapbot-matte-pill inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{t("Refresh", "Muat Ulang")}</span>
          </button>
        </div>
      </div>

      {/* Chronological Timeline Bar */}
      {sortedTimestamps.length > 1 ? (
        <div className="sapbot-matte-card flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-2.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
            <Clock className="h-3.5 w-3.5 text-indigo-400" />
            <span>{t("Timeline Explorer", "Eksplorasi Kronologis")}</span>
          </div>
          <input
            type="range"
            min={5}
            max={100}
            value={timelineRatio}
            onChange={(e) => setTimelineRatio(Number(e.target.value))}
            aria-label={t("Chronological timeline filter", "Filter waktu kronologis")}
            className="min-w-[180px] flex-1 accent-indigo-500"
          />
          <span className="text-[11px] text-slate-400">
            {cutoffIso
              ? `${t("Up to", "Hingga")} ${new Date(cutoffIso).toLocaleString()}`
              : t("Showing All Time", "Semua Waktu")}
          </span>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
          {error}
        </div>
      ) : null}

      {/* Main Graph + Inspector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="sapbot-matte-card relative overflow-hidden rounded-2xl border lg:col-span-2">
          {/* Legend + Zoom */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-3.5 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-3 text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                {t("Agent", "Agen")} ({graph?.stats.agentNodes ?? 0})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" />
                {t("Memory", "Memori")} ({graph?.stats.memoryNodes ?? 0})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-cyan-500" />
                {t("Channel", "Kanal")} ({graph?.stats.channelNodes ?? 0})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                {t("Skill", "Skill")} ({graph?.stats.skillNodes ?? 0})
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
                title={t("Zoom out", "Perkecil")}
                className="rounded-lg border border-slate-700/80 bg-slate-900/80 p-1 text-slate-300 hover:text-white"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="w-10 text-center text-slate-400">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
                title={t("Zoom in", "Perbesar")}
                className="rounded-lg border border-slate-700/80 bg-slate-900/80 p-1 text-slate-300 hover:text-white"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={resetViewport}
                title={t("Reset view", "Reset tampilan")}
                className="rounded-lg border border-slate-700/80 bg-slate-900/80 p-1 text-slate-300 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div
            className="relative h-[480px] w-full overflow-hidden cursor-grab bg-[#080b12] active:cursor-grabbing"
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest("[data-graph-node]")) return;
              setDragStart({ x: e.clientX, y: e.clientY, ox: pan.x, oy: pan.y });
            }}
            onPointerMove={(e) => {
              if (!dragStart) return;
              setPan({
                x: dragStart.ox + (e.clientX - dragStart.x),
                y: dragStart.oy + (e.clientY - dragStart.y),
              });
            }}
            onPointerUp={() => setDragStart(null)}
            onPointerLeave={() => setDragStart(null)}
          >
            {visibleNodes.length === 0 && !loading ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-slate-500">
                <Network className="h-8 w-8 text-slate-600" />
                <span>
                  {t(
                    "No memory graph nodes match the active filter yet.",
                    "Belum ada node peta memori yang sesuai dengan filter ini.",
                  )}
                </span>
              </div>
            ) : (
              <div
                style={{
                  width: VIEW_WIDTH,
                  height: VIEW_HEIGHT,
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: "0 0",
                }}
                className="relative select-none"
              >
                <svg
                  width={VIEW_WIDTH}
                  height={VIEW_HEIGHT}
                  viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
                  className="pointer-events-none absolute inset-0"
                  aria-hidden="true"
                >
                  {visibleEdges.map((edge) => {
                    const src = positionedMap.get(edge.source);
                    const dst = positionedMap.get(edge.target);
                    if (!src || !dst) return null;
                    const highlighted =
                      selectedNode && (edge.source === selectedNode.id || edge.target === selectedNode.id);
                    const dimmed = selectedNode && !highlighted;
                    return (
                      <line
                        key={edge.id}
                        x1={src.x}
                        y1={src.y}
                        x2={dst.x}
                        y2={dst.y}
                        stroke={
                          highlighted
                            ? "#38bdf8"
                            : edge.kind === "shared_agent" || edge.kind === "shared_channel"
                              ? "#2dd4bf"
                              : edge.kind === "tag_link"
                                ? "#64748b"
                                : "#334155"
                        }
                        strokeWidth={highlighted ? 2 : edge.kind === "tag_link" ? 1 : 1.2}
                        strokeDasharray={edge.kind === "tag_link" ? "3 3" : undefined}
                        strokeOpacity={dimmed ? 0.15 : highlighted ? 0.95 : 0.45}
                      />
                    );
                  })}
                </svg>

                {Array.from(positionedMap.values()).map((node) => {
                  const palette = NODE_COLORS[node.kind];
                  const isSelected = selectedNode?.id === node.id;
                  const isConnected = connectedNeighborIds.has(node.id);
                  const dimmed = Boolean(selectedNode && !isSelected && !isConnected);
                  const sizePx =
                    node.kind === "agent"
                      ? 28
                      : node.kind === "channel"
                        ? 22
                        : node.kind === "skill"
                          ? 20
                          : 14;
                  const showLabel =
                    node.kind !== "memory" || isSelected || isConnected || visibleNodes.length <= 28;

                  return (
                    <button
                      key={node.id}
                      type="button"
                      data-graph-node={node.id}
                      aria-label={`${node.kind}: ${node.label}`}
                      onClick={() => setSelectedNodeId((prev) => (prev === node.id ? null : node.id))}
                      style={{
                        left: node.x,
                        top: node.y,
                        transform: "translate(-50%, -50%)",
                        opacity: dimmed ? 0.22 : 1,
                      }}
                      className="group absolute flex flex-col items-center focus:outline-none"
                    >
                      <span
                        style={{
                          width: sizePx + (isSelected ? 6 : 0),
                          height: sizePx + (isSelected ? 6 : 0),
                          backgroundColor: palette.fill,
                          borderColor: isSelected ? "#ffffff" : palette.stroke,
                        }}
                        className="rounded-full border-2 shadow-sm transition-transform group-hover:scale-110"
                      />
                      {showLabel ? (
                        <span className="mt-1 max-w-[120px] truncate rounded bg-slate-950/80 px-1 text-[10px] font-medium text-slate-200">
                          {node.label}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Node Inspector */}
        <div className="sapbot-matte-card flex flex-col justify-between rounded-2xl border p-4">
          {selectedNode ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  {selectedNode.kind === "agent" && <Bot className="h-4 w-4 text-emerald-400" />}
                  {selectedNode.kind === "memory" && <Sparkles className="h-4 w-4 text-indigo-400" />}
                  {selectedNode.kind === "channel" && <Hash className="h-4 w-4 text-cyan-400" />}
                  {selectedNode.kind === "skill" && <Wrench className="h-4 w-4 text-amber-400" />}
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {selectedNode.kind}
                  </span>
                </div>
                {selectedNode.scope ? (
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                    {selectedNode.scope}
                  </span>
                ) : null}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-white">{selectedNode.label}</h3>
                {selectedNode.timestamp ? (
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {new Date(selectedNode.timestamp).toLocaleString()}
                  </div>
                ) : null}
              </div>

              {selectedNode.subtitle ? (
                <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-950/70 p-2.5 text-xs leading-relaxed text-slate-300">
                  {selectedNode.subtitle}
                </div>
              ) : null}

              {selectedNode.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {selectedNode.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-slate-700/70 bg-slate-900/90 px-2 py-0.5 text-[10px] text-slate-300"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="border-t border-slate-800/80 pt-3">
                <div className="mb-1.5 text-[11px] font-semibold text-slate-400">
                  {t("Connected Nodes", "Node Terhubung")} ({connectedEdges.length})
                </div>
                <div className="max-h-44 space-y-1 overflow-y-auto">
                  {connectedEdges.map((edge) => {
                    const otherId = edge.source === selectedNode.id ? edge.target : edge.source;
                    const other = positionedMap.get(otherId);
                    if (!other) return null;
                    return (
                      <button
                        key={edge.id}
                        type="button"
                        onClick={() => setSelectedNodeId(other.id)}
                        className="flex w-full items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-2.5 py-1.5 text-left text-xs text-slate-300 hover:border-slate-600"
                      >
                        <span className="truncate">{other.label}</span>
                        <span className="ml-2 shrink-0 text-[10px] text-slate-500">{edge.kind}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-center text-xs text-slate-500">
              <Network className="h-7 w-7 text-slate-600" />
              <div className="font-medium text-slate-300">
                {t("Select a Node to Inspect", "Pilih Node untuk Inspeksi")}
              </div>
              <p className="max-w-xs text-[11px] text-slate-500">
                {t(
                  "Click any agent, memory, channel, or skill node in the graph to explore its connections, tags, and chronological trail.",
                  "Klik node agen, memori, kanal, atau skill di peta untuk menelusuri relasi, tag, dan jejak waktunya.",
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
