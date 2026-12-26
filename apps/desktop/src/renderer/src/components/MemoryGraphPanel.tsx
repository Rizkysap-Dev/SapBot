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
import { K3Checkbox } from "./K3Primitives.js";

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
  agent: { fill: "#2CE58B", stroke: "#6ee7b7", text: "text-emerald-300" },
  memory: { fill: "#5E6AD2", stroke: "#a5b4fc", text: "text-indigo-300" },
  channel: { fill: "#29E0D4", stroke: "#67e8f9", text: "text-cyan-300" },
  skill: { fill: "#FF9829", stroke: "#fcd34d", text: "text-amber-300" },
};

export function MemoryGraphPanel({ agents }: MemoryGraphPanelProps): React.JSX.Element {
  const { t } = useI18n();
  const [graph, setGraph] = useState<MemoryGraphResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [agentFilter, setAgentFilter] = useState<string>("");
  const [scopeFilter, setScopeFilter] = useState<MemoryScope | "">("");
  const [includeTagLinks, setIncludeTagLinks] = useState(true);
  const [includeSuperseded, setIncludeSuperseded] = useState(true);
  const [asOfInput, setAsOfInput] = useState<string>("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const [timelineRatio, setTimelineRatio] = useState(100);

  const loadGraph = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const parsedAsOf = asOfInput ? new Date(asOfInput) : null;
      const asOfIso =
        parsedAsOf && Number.isFinite(parsedAsOf.getTime()) ? parsedAsOf.toISOString() : undefined;
      const next = await window.sapbot.getMemoryGraph({
        agentId: agentFilter || undefined,
        scope: scopeFilter || undefined,
        asOf: asOfIso,
        includeSuperseded,
        includeTagLinks,
        limit: 220,
      });
      setGraph(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [agentFilter, scopeFilter, asOfInput, includeSuperseded, includeTagLinks]);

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
            className="k3-input px-3 py-1.5 text-xs"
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
            className="k3-input px-3 py-1.5 text-xs"
          >
            <option value="">{t("All Scopes", "Semua Cakupan")}</option>
            <option value="private">private</option>
            <option value="channel">channel</option>
            <option value="shared-agent">shared-agent</option>
            <option value="shared-global">shared-global</option>
          </select>

          <div className="k3-surface flex items-center px-2.5 py-1.5">
            <K3Checkbox
              checked={includeTagLinks}
              onChange={setIncludeTagLinks}
              label={t("Tag Cross-Links", "Tautan Tag")}
              className="text-xs text-[var(--k3-text-secondary)]"
            />
          </div>

          <div className="k3-surface flex items-center px-2.5 py-1.5">
            <K3Checkbox
              checked={includeSuperseded}
              onChange={setIncludeSuperseded}
              label={t("Superseded History", "Riwayat Digantikan")}
              className="text-xs text-[var(--k3-text-secondary)]"
            />
          </div>

          <div className="k3-surface flex items-center gap-1.5 px-2.5 py-1">
            <Clock className="h-3.5 w-3.5 text-amber-400" />
            <input
              type="datetime-local"
              value={asOfInput}
              onChange={(e) => setAsOfInput(e.target.value)}
              aria-label={t("Time-travel snapshot as of", "Potret memori pada waktu")}
              title={t(
                "Time-travel: inspect facts valid at this timestamp",
                "Time-travel: lihat fakta yang berlaku pada waktu ini",
              )}
              className="bg-transparent font-mono text-[11px] text-[var(--k3-text-primary)] focus:outline-none"
            />
            {asOfInput ? (
              <button
                type="button"
                onClick={() => setAsOfInput("")}
                className="text-[10px] text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
              >
                {t("Now", "Kini")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {graph ? (
            <span className="k3-surface px-2.5 py-1 font-mono text-[11px] text-[var(--k3-text-secondary)]">
              {graph.usedWalSideReader ? t("Live Reader", "Pembaca Langsung") : t("Primary DB", "DB Utama")} ·{" "}
              {visibleNodes.length} {t("nodes", "node")} · {visibleEdges.length} {t("edges", "relasi")}
            </span>
          ) : null}

          <button
            type="button"
            onClick={() => void loadGraph()}
            disabled={loading}
            className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{t("Refresh", "Muat Ulang")}</span>
          </button>
        </div>
      </div>

      {/* Chronological Timeline Bar */}
      {sortedTimestamps.length > 1 ? (
        <div className="k3-pane flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--k3-text-primary)]">
            <Clock className="h-3.5 w-3.5 text-[#5E6AD2]" />
            <span>{t("Timeline Explorer", "Eksplorasi Kronologis")}</span>
          </div>
          <input
            type="range"
            min={5}
            max={100}
            value={timelineRatio}
            onChange={(e) => setTimelineRatio(Number(e.target.value))}
            aria-label={t("Chronological timeline filter", "Filter waktu kronologis")}
            className="min-w-[180px] flex-1 accent-[#5E6AD2]"
          />
          <span className="font-mono text-[11px] text-[var(--k3-text-secondary)]">
            {cutoffIso
              ? `${t("Up to", "Hingga")} ${new Date(cutoffIso).toLocaleString()}`
              : t("Showing All Time", "Semua Waktu")}
          </span>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-lg border border-[#F05252]/40 bg-[#F05252]/10 p-4 text-xs text-[#F05252]">
          {error}
        </div>
      ) : null}

      {/* Main Graph + Inspector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="k3-pane relative overflow-hidden lg:col-span-2">
          {/* Legend + Zoom */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-3.5 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-3 text-[var(--k3-text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#2CE58B]" />
                {t("Agent", "Agen")} ({graph?.stats.agentNodes ?? 0})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#5E6AD2]" />
                {t("Memory", "Memori")} ({graph?.stats.memoryNodes ?? 0})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#29E0D4]" />
                {t("Channel", "Kanal")} ({graph?.stats.channelNodes ?? 0})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#FF9829]" />
                {t("Skill", "Skill")} ({graph?.stats.skillNodes ?? 0})
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))}
                title={t("Zoom out", "Perkecil")}
                className="k3-cta-secondary p-1 text-[var(--k3-text-secondary)]"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="w-10 text-center font-mono text-[var(--k3-text-secondary)]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
                title={t("Zoom in", "Perbesar")}
                className="k3-cta-secondary p-1 text-[var(--k3-text-secondary)]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={resetViewport}
                title={t("Reset view", "Reset tampilan")}
                className="k3-cta-secondary p-1 text-[var(--k3-text-secondary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div
            className="relative h-[480px] w-full overflow-hidden cursor-grab bg-[var(--k3-bg-sidebar)] active:cursor-grabbing"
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
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-[color:var(--k3-text-tertiary)]">
                <Network className="h-8 w-8 text-[color:var(--k3-text-tertiary)]" />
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
                            : edge.kind === "supersedes"
                              ? "#f59e0b"
                              : edge.kind === "shared_agent" || edge.kind === "shared_channel"
                                ? "#2dd4bf"
                                : edge.kind === "tag_link"
                                  ? "#64748b"
                                  : "#334155"
                        }
                        strokeWidth={
                          highlighted
                            ? 2
                            : edge.kind === "supersedes"
                              ? 1.6
                              : edge.kind === "tag_link"
                                ? 1
                                : 1.2
                        }
                        strokeDasharray={
                          edge.kind === "supersedes" ? "5 3" : edge.kind === "tag_link" ? "3 3" : undefined
                        }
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
                      className="group absolute flex flex-col items-center rounded-lg p-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3b82f6]"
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
                        <span className="mt-1 max-w-[120px] truncate rounded border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-1 text-[10px] font-medium text-[color:var(--k3-text-primary)]">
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
        <div className="k3-pane flex flex-col justify-between p-4">
          {selectedNode ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  {selectedNode.kind === "agent" && <Bot className="h-4 w-4 text-[#2CE58B]" />}
                  {selectedNode.kind === "memory" && <Sparkles className="h-4 w-4 text-[#5E6AD2]" />}
                  {selectedNode.kind === "channel" && <Hash className="h-4 w-4 text-[#29E0D4]" />}
                  {selectedNode.kind === "skill" && <Wrench className="h-4 w-4 text-[#FF9829]" />}
                  <span className="k3-eyebrow">{selectedNode.kind}</span>
                </div>
                {selectedNode.scope ? (
                  <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                    {selectedNode.scope}
                  </span>
                ) : null}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">{selectedNode.label}</h3>
                {selectedNode.timestamp ? (
                  <div className="mt-0.5 font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                    {new Date(selectedNode.timestamp).toLocaleString()}
                  </div>
                ) : null}
                {(selectedNode.validFrom || selectedNode.validUntil || selectedNode.supersededById) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                    {selectedNode.validFrom ? (
                      <span className="rounded bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 font-mono text-[var(--k3-text-secondary)]">
                        {t("From", "Sejak")}: {new Date(selectedNode.validFrom).toLocaleDateString()}
                      </span>
                    ) : null}
                    {selectedNode.validUntil ? (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-amber-300">
                        {t("Until", "Hingga")}: {new Date(selectedNode.validUntil).toLocaleDateString()}
                      </span>
                    ) : null}
                    {selectedNode.supersededById ? (
                      <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-semibold text-rose-300">
                        {t("Superseded", "Digantikan")}
                      </span>
                    ) : null}
                  </div>
                )}
              </div>

              {selectedNode.subtitle ? (
                <div className="k3-surface max-h-40 overflow-y-auto p-3 text-xs leading-relaxed text-[var(--k3-text-secondary)]">
                  {selectedNode.subtitle}
                </div>
              ) : null}

              {selectedNode.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {selectedNode.tags.map((tag) => (
                    <span key={tag} className="font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="border-t border-[var(--k3-border-subtle)] pt-3">
                <div className="k3-eyebrow mb-2">
                  {t("Connected Nodes", "Node Terhubung")} ({connectedEdges.length})
                </div>
                <div className="k3-surface max-h-44 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
                  {connectedEdges.map((edge) => {
                    const otherId = edge.source === selectedNode.id ? edge.target : edge.source;
                    const other = positionedMap.get(otherId);
                    if (!other) return null;
                    return (
                      <button
                        key={edge.id}
                        type="button"
                        onClick={() => setSelectedNodeId(other.id)}
                        className="k3-row-hover flex w-full items-center justify-between px-3 py-2 text-left text-xs text-[var(--k3-text-primary)]"
                      >
                        <span className="truncate">{other.label}</span>
                        <span className="ml-2 shrink-0 font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                          {edge.kind}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 py-12 text-center text-xs text-[var(--k3-text-tertiary)]">
              <Network className="h-7 w-7 text-[var(--k3-text-tertiary)]" />
              <div className="font-medium text-[var(--k3-text-primary)]">
                {t("Select a Node to Inspect", "Pilih Node untuk Inspeksi")}
              </div>
              <p className="max-w-xs text-[11px] text-[var(--k3-text-secondary)]">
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
