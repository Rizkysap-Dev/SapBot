import type {
  Agent,
  AgentWait,
  AttachmentRef,
  CreateAgentInput,
  McpServer,
  MessagingBridge,
  ProviderAvailability,
  QueueItem,
  RoutineFlowLink,
  RoutineItem,
  SharedKvItem,
  SkillSummary,
  SystemMetrics,
  TaskLease,
  UsageSummary,
  WebhookRoute,
  Workflow,
  WorkflowRun,
  WorkspaceFileEntry,
} from "@sapbot/contracts";
import {
  Activity,
  ArrowLeft,
  ChartArea,
  CheckSquare,
  Cpu,
  Database,
  Download,
  FileText,
  Folder,
  GalleryVerticalEnd,
  HardDrive,
  Image,
  List,
  ListChecks,
  Maximize2,
  RefreshCw,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RemoteConnectionState } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n";
import { formatFileSize } from "../utils/account-format";
import { buildPreviewAttachmentFromFilePreview } from "../utils/attachmentStaging.js";
import { AttachmentPreviewModal } from "./AttachmentPreviewModal";
import { CommandCenterView } from "./CommandCenterView";
import { K3Skeleton } from "./K3Primitives.js";
import { MarketplaceCatalogView } from "./MarketplaceCatalogView";
import { MeetingsPageView } from "./MeetingsPageView";
import { ProjectKanbanBoard } from "./ProjectKanbanBoard";
import { RemoteDesktopViewer } from "./RemoteDesktopViewer";
import { RichTextFilePreview } from "./RichTextFilePreview";
import { RoutineCalendarBoard } from "./RoutineCalendarBoard";
import { SkillStudioModal } from "./SkillStudioModal.js";
import { UsageLimitsPanel } from "./UsageLimitsPanel";
import { WorkflowGraphCanvas } from "./WorkflowGraphCanvas";
import type { RailPageId } from "./WorkspacePageRail";

interface WindowPagesViewProps {
  page: Exclude<RailPageId, "agents" | "settings" | "server-settings">;
  agents: Agent[];
  providers: ProviderAvailability[];
  defaultProviderId?: string;
  routines: RoutineItem[];
  workflows: Workflow[];
  workflowRuns: WorkflowRun[];
  webhooks: WebhookRoute[];
  bridges: MessagingBridge[];
  mcpServers: McpServer[];
  sharedKv: SharedKvItem[];
  remoteState?: RemoteConnectionState | null;
  onRefreshData: () => Promise<void>;
  onCreateAgent: (input: CreateAgentInput) => Promise<void>;
  onOpenAgentChat: (agentId: string) => void;
  onOpenServerSwitcher?: () => void;
  onOpenConnectorsSettings?: () => void;
  onOpenMcpSettings?: () => void;
  onBackToAgents: () => void;
}

export function WindowPagesView({
  page,
  agents,
  providers,
  defaultProviderId = "claude",
  routines,
  workflows,
  workflowRuns,
  webhooks,
  bridges,
  mcpServers,
  sharedKv,
  remoteState,
  onRefreshData,
  onCreateAgent,
  onOpenAgentChat,
  onOpenServerSwitcher,
  onOpenConnectorsSettings,
  onOpenMcpSettings,
  onBackToAgents,
}: WindowPagesViewProps): React.JSX.Element {
  const { t } = useI18n();
  const [statusMsg, setStatusMsg] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [usageDays, setUsageDays] = useState<number>(30);
  const [usageChartMetric, setUsageChartMetric] = useState<"tokens" | "cost">("tokens");
  const [exportingUsage, setExportingUsage] = useState(false);
  const [refreshingUsageLimits, setRefreshingUsageLimits] = useState(false);
  const [queueByAgent, setQueueByAgent] = useState<Record<string, QueueItem[]>>({});
  const [taskLeases, setTaskLeases] = useState<TaskLease[]>([]);
  const [installedSkills, setInstalledSkills] = useState<SkillSummary[]>([]);
  const [skillsStats, setSkillsStats] = useState<
    Array<{ name: string; scope: string; description: string; path: string; agentsCount: number }>
  >([]);
  const [skillStudioPath, setSkillStudioPath] = useState<string | null>(null);
  const [libraryViewMode, setLibraryViewMode] = useState<"grid" | "list">("grid");
  const [librarySourceTab, setLibrarySourceTab] = useState<"workspace" | "chat-media">("workspace");
  const [chatMediaItems, setChatMediaItems] = useState<
    Array<{
      id: string;
      messageId: string;
      threadId: string;
      threadTitle: string;
      agentName: string;
      createdAt: string;
      att: AttachmentRef;
    }>
  >([]);
  const [selectedMediaIds, setSelectedMediaIds] = useState<Set<string>>(() => new Set());

  // Routine flows + waits state
  const [routineFlows, setRoutineFlows] = useState<RoutineFlowLink[]>([]);
  const [agentWaits, setAgentWaits] = useState<AgentWait[]>([]);

  // Quick task dispatch state
  const [taskAgentId, setTaskAgentId] = useState(agents[0]?.id ?? "");
  const [taskPrompt, setTaskPrompt] = useState("");
  const [tasksSubTab, setTasksSubTab] = useState<"board" | "queues">("board");

  // Library files state
  const [libraryAgentId, setLibraryAgentId] = useState(agents[0]?.id ?? "");
  const [librarySubPath, setLibrarySubPath] = useState("");
  const [libraryFiles, setLibraryFiles] = useState<WorkspaceFileEntry[]>([]);
  const [filePreview, setFilePreview] = useState<{
    path: string;
    content: string;
    truncated?: boolean;
  } | null>(null);
  const [mediaFilePreview, setMediaFilePreview] = useState<{
    att: AttachmentRef;
    initialText?: string;
    initialTruncated?: boolean;
    displayPath?: string;
  } | null>(null);
  const [kvNs, setKvNs] = useState("default");
  const [kvKey, setKvKey] = useState("");
  const [kvValue, setKvValue] = useState("");
  const [confirmClearUsage, setConfirmClearUsage] = useState(false);
  const [confirmDeleteMedia, setConfirmDeleteMedia] = useState(false);
  const [confirmDeleteKvKey, setConfirmDeleteKvKey] = useState<string | null>(null);

  const agentIdsKey = useMemo(() => agents.map((a) => a.id).join(","), [agents]);

  useEffect(() => {
    const validIds = new Set(agents.map((a) => a.id));
    const firstId = agents[0]?.id ?? "";
    setTaskAgentId((prev) => (prev && validIds.has(prev) ? prev : firstId));
    setLibraryAgentId((prev) => (prev && validIds.has(prev) ? prev : firstId));
  }, [agents]);

  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
    };
  }, []);

  const agentsRef = useRef(agents);
  agentsRef.current = agents;

  useEffect(() => {
    let cancelled = false;
    const currentAgents = agentsRef.current;
    if (page === "routines" || page === "schedule") {
      void window.sapbot
        .listRoutineFlowLinks()
        .then((links) => {
          if (!cancelled) setRoutineFlows(links);
        })
        .catch(() => {});
      void window.sapbot
        .listAgentWaits()
        .then((waits) => {
          if (!cancelled) setAgentWaits(waits);
        })
        .catch(() => {});
      const unsub = window.sapbot.onStreamEvent((event) => {
        if (cancelled) return;
        if (event.type === "wait.upserted") {
          setAgentWaits((prev) => {
            const exists = prev.some((w) => w.id === event.wait.id);
            return exists
              ? prev.map((w) => (w.id === event.wait.id ? event.wait : w))
              : [event.wait, ...prev];
          });
        } else if (event.type === "routine.updated") {
          void onRefreshData();
        }
      });
      return () => {
        cancelled = true;
        unsub();
      };
    }
    if (page === "usage") {
      void window.sapbot
        .getSystemMetrics()
        .then((m) => {
          if (!cancelled) setMetrics(m);
        })
        .catch(() => {});
      void window.sapbot
        .getUsageSummary(usageDays)
        .then((u) => {
          if (!cancelled) setUsageSummary(u);
        })
        .catch(() => {});
      void Promise.all(
        currentAgents.map(async (ag) => ({
          agentId: ag.id,
          skills: await window.sapbot.listSkills(ag.id).catch(() => [] as SkillSummary[]),
        })),
      ).then((groups) => {
        if (cancelled) return;
        const grouped = new Map<
          string,
          { name: string; scope: string; description: string; path: string; agentIds: Set<string> }
        >();
        for (const g of groups) {
          for (const sk of g.skills) {
            const key = `${sk.scope}:${sk.name}`;
            const curr = grouped.get(key) ?? {
              name: sk.name,
              scope: sk.scope,
              description: sk.description,
              path: sk.path,
              agentIds: new Set<string>(),
            };
            curr.agentIds.add(g.agentId);
            grouped.set(key, curr);
          }
        }
        setSkillsStats(
          [...grouped.values()].map((item) => ({
            name: item.name,
            scope: item.scope,
            description: item.description,
            path: item.path,
            agentsCount: item.agentIds.size,
          })),
        );
      });
      const unsub = window.sapbot.onStreamEvent((event) => {
        if (cancelled) return;
        if (event.type === "usage.recorded") {
          void window.sapbot
            .getUsageSummary(usageDays)
            .then((u) => {
              if (!cancelled) setUsageSummary(u);
            })
            .catch(() => {});
        }
      });
      return () => {
        cancelled = true;
        unsub();
      };
    }
    if (page === "tasks") {
      const refreshQueues = () => {
        void Promise.all(
          agentsRef.current.map(
            async (a) => [a.id, await window.sapbot.listQueue(a.id).catch(() => [])] as const,
          ),
        ).then((entries) => {
          if (!cancelled) setQueueByAgent(Object.fromEntries(entries));
        });
        void window.sapbot
          .listTaskLeases({ includeTerminal: true })
          .then((leases) => {
            if (!cancelled) setTaskLeases(leases);
          })
          .catch(() => {});
      };
      refreshQueues();
      const unsub = window.sapbot.onStreamEvent((event) => {
        if (cancelled) return;
        if (event.type === "queue.updated") {
          setQueueByAgent((prev) => ({ ...prev, [event.agentId]: event.items }));
        } else if (event.type === "taskLease.updated") {
          setTaskLeases((prev) => {
            const next = [event.lease, ...prev.filter((l) => l.id !== event.lease.id)];
            return next;
          });
        }
      });
      return () => {
        cancelled = true;
        unsub();
      };
    }
    if (page === "marketplace") {
      if (typeof window.sapbot.listAllSkills === "function") {
        void window.sapbot
          .listAllSkills({ includeArchived: true })
          .then((skills) => {
            if (!cancelled) setInstalledSkills(skills);
          })
          .catch(() => {
            if (!cancelled) setInstalledSkills([]);
          });
      } else if (currentAgents.length === 0) {
        setInstalledSkills([]);
      } else {
        void Promise.all(
          currentAgents.map((a) => window.sapbot.listSkills(a.id).catch(() => [] as SkillSummary[])),
        ).then((groups) => {
          if (cancelled) return;
          const seen = new Map<string, SkillSummary>();
          for (const list of groups) {
            for (const sk of list) {
              const key = `${sk.scope}:${sk.name}`;
              if (!seen.has(key)) {
                seen.set(key, sk);
              }
            }
          }
          setInstalledSkills([...seen.values()]);
        });
      }
    }
    return () => {
      cancelled = true;
    };
  }, [page, agentIdsKey, usageDays]);

  useEffect(() => {
    if (page !== "library" || !libraryAgentId) {
      if (page === "library") setLibraryFiles([]);
      return;
    }
    let cancelled = false;
    void window.sapbot
      .listFiles(libraryAgentId, librarySubPath || undefined)
      .then((files) => {
        if (!cancelled) setLibraryFiles(files);
      })
      .catch(() => {
        if (!cancelled) setLibraryFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [page, libraryAgentId, librarySubPath]);

  useEffect(() => {
    if (page !== "library" || librarySourceTab !== "chat-media") return;
    let cancelled = false;
    void (async () => {
      const currentAgents = agentsRef.current;
      const perAgentGroups = await Promise.all(
        currentAgents.map(async (ag) => {
          const agThreads = await window.sapbot.listThreads(ag.id).catch(() => []);
          const threadMsgs = await Promise.all(
            agThreads.slice(0, 10).map(async (th) => ({
              th,
              msgs: await window.sapbot.listMessages(th.id, 100).catch(() => []),
            })),
          );
          const items: typeof chatMediaItems = [];
          for (const { th, msgs } of threadMsgs) {
            for (const m of msgs) {
              for (const att of m.attachments ?? []) {
                items.push({
                  id: `${m.id}:${att.id}`,
                  messageId: m.id,
                  threadId: th.id,
                  threadTitle: th.title,
                  agentName: ag.name,
                  createdAt: m.createdAt,
                  att,
                });
              }
            }
          }
          return items;
        }),
      );
      if (cancelled) return;
      const collected = perAgentGroups.flat();
      collected.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setChatMediaItems(collected);
    })();
    return () => {
      cancelled = true;
    };
  }, [page, librarySourceTab, agentIdsKey]);

  const flash = useCallback((msg: string, tone?: "success" | "error") => {
    const inferredTone: "success" | "error" =
      tone ??
      (/failed|error|denied|invalid|required|must|cannot|unable|timeout|assign an agent|create an agent|gagal|ditolak|salah|tidak valid|wajib|harus|tidak dapat|pilih agen|buat agen/i.test(
        msg,
      )
        ? "error"
        : "success");
    const next = { text: msg, tone: inferredTone };
    setStatusMsg(next);
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    if (inferredTone !== "error") {
      flashTimerRef.current = window.setTimeout(
        () => setStatusMsg((prev) => (prev?.text === msg && prev?.tone === inferredTone ? null : prev)),
        3600,
      );
    }
  }, []);

  const handleExportRoutinesIcs = async () => {
    try {
      const ics = await window.sapbot.exportRoutinesIcs();
      const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sapbot-routines.ics";
      a.click();
      URL.revokeObjectURL(url);
      flash(t("Exported sapbot-routines.ics calendar feed!", "Umpan kalender sapbot-routines.ics diekspor!"));
    } catch (err) {
      flash(
        err instanceof Error
          ? err.message
          : t("Failed to export calendar feed.", "Gagal mengekspor umpan kalender."),
      );
    }
  };

  if (page === "remote-desktop") {
    return (
      <RemoteDesktopViewer
        remoteState={remoteState ?? null}
        onOpenServerSwitcher={() => onOpenServerSwitcher?.()}
        onBackToAgents={onBackToAgents}
      />
    );
  }

  return (
    <div className="no-drag flex flex-1 flex-col overflow-y-auto px-6 pt-5 pb-14 text-[color:var(--k3-text-primary)]">
      <div
        className={
          page === "command-center" ||
          page === "routines" ||
          page === "schedule" ||
          page === "marketplace" ||
          page === "workflows" ||
          page === "tasks"
            ? "mx-auto w-full max-w-[1440px] space-y-5"
            : "mx-auto w-full max-w-5xl space-y-6"
        }
      >
        {/* Top Bar */}
        <header className="flex items-center justify-between border-b border-[color:var(--k3-border-subtle)] pb-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToAgents}
              className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t("Agents", "Agen")}</span>
            </button>
            <div>
              <h1 className="text-xl font-bold capitalize text-[var(--k3-text-primary)]">
                {page === "command-center"
                  ? t("Command Center", "Pusat Komando")
                  : page === "routines"
                    ? t("Routines", "Rutinitas")
                    : page === "workflows"
                      ? t("Workflows", "Alur Kerja")
                      : page === "tasks"
                        ? t("Tasks", "Tugas")
                        : page === "meetings"
                          ? t("Meetings", "Catatan Rapat")
                          : page === "schedule"
                            ? t("Routines & Schedule", "Rutinitas & Jadwal")
                            : page === "usage"
                              ? t("Usage", "Penggunaan")
                              : page === "library"
                                ? t("Library", "Pustaka")
                                : t("Marketplace", "Marketplace")}
              </h1>
              <p className="text-xs text-[color:var(--k3-text-secondary)]">
                {page === "command-center" &&
                  t(
                    "Unified fleet cockpit, live host health, active task locks, and interactive memory graph.",
                    "Kokpit terpadu armada agen, kesehatan host langsung, kunci tugas aktif, dan peta relasi memori.",
                  )}
                {page === "routines" &&
                  t(
                    "Automated cron & interval routines across all agents on this computer.",
                    "Rutinitas cron & interval otomatis di seluruh agen pada komputer ini.",
                  )}
                {page === "workflows" &&
                  t(
                    "Multi-step agent pipelines with automatic context handoff.",
                    "Pipeline agen multi-langkah dengan estafet konteks otomatis.",
                  )}
                {page === "tasks" &&
                  t(
                    "Live agent execution board, active queues, and instant task dispatch.",
                    "Papan eksekusi agen langsung, antrean aktif, dan pengiriman tugas instan.",
                  )}
                {page === "meetings" &&
                  t(
                    "Searchable archive of meeting transcripts, summaries, and 1-click action item dispatch to agents.",
                    "Arsip catatan rapat yang dapat dicari, ringkasan, dan kirim action item 1-klik ke agen.",
                  )}
                {page === "schedule" &&
                  t(
                    "Chronological timeline of upcoming scheduled runs and cron triggers.",
                    "Linimasa kronologis eksekusi terjadwal dan pemicu cron mendatang.",
                  )}
                {page === "usage" &&
                  t(
                    "Machine CPU/RAM/Storage telemetry and provider quota status.",
                    "Telemetri CPU/RAM/Penyimpanan mesin dan status kuota penyedia.",
                  )}
                {page === "library" &&
                  t(
                    "Workspace files explorer, cross-agent file transfer, and shared tables.",
                    "Penjelajah berkas ruang kerja, transfer berkas antar-agen, dan tabel bersama.",
                  )}
                {page === "marketplace" &&
                  t(
                    "One-click agent templates, MCP connectors, and reusable skills.",
                    "Templat agen sekali klik, konektor MCP, dan skill yang dapat digunakan ulang.",
                  )}
              </p>
            </div>
          </div>
          {statusMsg ? (
            <div
              role={statusMsg.tone === "error" ? "alert" : "status"}
              className={`flex max-w-md items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium ${
                statusMsg.tone === "error"
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
                  : "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
              }`}
            >
              <span className="min-w-0 flex-1 break-words">{statusMsg.text}</span>
              <button
                type="button"
                onClick={() => setStatusMsg(null)}
                aria-label={t("Dismiss message", "Tutup pesan")}
                className="shrink-0 rounded p-0.5 opacity-80 transition hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}
        </header>

        {/* ==================== COMMAND CENTER PAGE ==================== */}
        {page === "command-center" ? (
          <CommandCenterView agents={agents} onOpenAgentChat={onOpenAgentChat} onFlash={flash} />
        ) : null}

        {/* ==================== ROUTINES PAGE ==================== */}
        {page === "routines" || page === "schedule" ? (
          <RoutineCalendarBoard
            agents={agents}
            routines={routines}
            routineFlows={routineFlows}
            agentWaits={agentWaits}
            sharedKv={sharedKv}
            onRefreshFlows={setRoutineFlows}
            onRefreshWaits={setAgentWaits}
            onRefreshData={onRefreshData}
            onExportIcs={handleExportRoutinesIcs}
            onFlash={flash}
          />
        ) : null}

        {/* ==================== MEETINGS PAGE ==================== */}
        {page === "meetings" ? (
          <MeetingsPageView agents={agents} onOpenAgentChat={onOpenAgentChat} onFlash={flash} />
        ) : null}

        {/* ==================== WORKFLOWS PAGE ==================== */}
        {page === "workflows" ? (
          <div className="space-y-6">
            <WorkflowGraphCanvas
              workflows={workflows}
              workflowRuns={workflowRuns}
              agents={agents}
              bridges={bridges}
              webhooks={webhooks}
              onRefresh={onRefreshData}
              onNotify={flash}
            />
          </div>
        ) : null}

        {/* ==================== TASKS PAGE ==================== */}
        {page === "tasks" ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setTasksSubTab("board")}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                  tasksSubTab === "board"
                    ? "bg-emerald-500 text-[#090A0C]"
                    : "k3-cta-secondary text-[var(--k3-text-secondary)]"
                }`}
              >
                {t("Project Kanban & Issues", "Papan Kanban & Tiket Proyek")}
              </button>
              <button
                type="button"
                onClick={() => setTasksSubTab("queues")}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                  tasksSubTab === "queues"
                    ? "bg-emerald-500 text-[#090A0C]"
                    : "k3-cta-secondary text-[var(--k3-text-secondary)]"
                }`}
              >
                {t("Live Queues & Leases", "Antrean Langsung & Leases")}
              </button>
            </div>

            {tasksSubTab === "board" ? (
              <ProjectKanbanBoard agents={agents} onOpenAgentChat={onOpenAgentChat} onFlash={flash} />
            ) : (
              <div className="space-y-6">
                <div className="k3-pane rounded-2xl p-5">
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--k3-text-primary)]">
                    <ListChecks className="h-4 w-4 text-emerald-400" />
                    <span>{t("Quick Task Dispatcher", "Pengirim Tugas Cepat")}</span>
                  </div>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!taskAgentId || !taskPrompt.trim()) return;
                      try {
                        await window.sapbot.sendMessage({
                          agentId: taskAgentId,
                          prompt: taskPrompt.trim(),
                          attachmentPaths: [],
                        });
                        setTaskPrompt("");
                        flash(t("Task dispatched to agent!", "Tugas dikirim ke agen!"));
                      } catch (err) {
                        flash(
                          err instanceof Error
                            ? err.message
                            : t("Failed to dispatch task.", "Gagal mengirim tugas."),
                        );
                      }
                    }}
                    className="flex flex-wrap gap-2 sm:flex-nowrap"
                  >
                    <select
                      aria-label={t("Target agent", "Agen tujuan")}
                      value={taskAgentId}
                      onChange={(e) => setTaskAgentId(e.target.value)}
                      className="k3-input rounded-xl px-3 py-2 text-xs focus:outline-none"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {t("Assign to:", "Tugaskan ke:")} {a.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      aria-label={t("Task prompt", "Perintah tugas")}
                      value={taskPrompt}
                      onChange={(e) => setTaskPrompt(e.target.value)}
                      placeholder={t(
                        "Describe a background task for the agent to run...",
                        "Jelaskan tugas latar belakang untuk dijalankan agen...",
                      )}
                      className="k3-input min-w-0 flex-1 rounded-xl px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={!taskAgentId || !taskPrompt.trim()}
                      className="k3-cta-primary sapbot-press inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>{t("Dispatch Task", "Kirim Tugas")}</span>
                    </button>
                  </form>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {agents.map((agent) => {
                    const q = queueByAgent[agent.id] ?? [];
                    return (
                      <div
                        key={agent.id}
                        className="k3-surface flex flex-col justify-between rounded-2xl p-4"
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-[var(--k3-text-primary)]">
                              {agent.name}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                agent.status === "running"
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "k3-elevated text-[color:var(--k3-text-secondary)]"
                              }`}
                            >
                              {agent.status === "running"
                                ? t("running", "berjalan")
                                : agent.status === "error"
                                  ? t("error", "galat")
                                  : t("idle", "siaga")}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-[color:var(--k3-text-secondary)]">
                            {agent.providerId} · {agent.model}
                          </div>
                          <div className="mt-3 space-y-1.5">
                            {q.map((item) => (
                              <div
                                key={item.id}
                                className="rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-2 text-xs text-[color:var(--k3-text-secondary)]"
                              >
                                {item.prompt}
                              </div>
                            ))}
                            {q.length === 0 ? (
                              <div className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                                {t("No queued tasks waiting.", "Tidak ada tugas dalam antrean.")}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenAgentChat(agent.id)}
                          className="k3-cta-secondary mt-4 w-full rounded-xl py-1.5 text-xs font-medium"
                        >
                          {t("Open Agent Conversation", "Buka Percakapan Agen")}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {taskLeases.length > 0 ? (
                  <div className="k3-pane rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-semibold text-[var(--k3-text-primary)]">
                        {t("Active & Recent Task Leases", "Task Lease Aktif & Terbaru")}
                      </div>
                      <span className="font-mono text-xs text-[color:var(--k3-text-secondary)]">
                        {taskLeases.filter((l) => l.status === "claimed").length} {t("claimed", "diklaim")}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {taskLeases.slice(0, 25).map((lease) => (
                        <div
                          key={lease.id}
                          className="k3-surface flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                  lease.status === "claimed"
                                    ? "bg-amber-500/20 text-amber-300"
                                    : lease.status === "completed"
                                      ? "bg-emerald-500/20 text-emerald-300"
                                      : "k3-elevated text-[color:var(--k3-text-secondary)]"
                                }`}
                              >
                                {lease.status}
                              </span>
                              <span className="truncate font-semibold text-[color:var(--k3-text-primary)]">
                                {lease.title || lease.taskKey}
                              </span>
                              <span className="font-mono text-[10px] text-[color:var(--k3-text-tertiary)]">
                                #{lease.fencingToken}
                              </span>
                            </div>
                            <div className="font-mono text-[10.5px] text-[color:var(--k3-text-secondary)]">
                              {lease.namespace}/{lease.taskKey} ·{" "}
                              {lease.holderAgentName ?? lease.holderAgentId ?? t("unassigned", "bebas")}
                              {lease.expiresAt
                                ? ` · ${t("exp", "kedaluwarsa")} ${new Date(lease.expiresAt).toLocaleTimeString()}`
                                : ""}
                            </div>
                          </div>
                          {lease.status === "claimed" ? (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const released = await window.sapbot.releaseTaskLease(lease.id);
                                  if (released) {
                                    setTaskLeases((prev) =>
                                      prev.map((item) => (item.id === released.id ? released : item)),
                                    );
                                    flash(t("Task lease released.", "Lease tugas dilepaskan."));
                                  }
                                } catch (err) {
                                  flash(err instanceof Error ? err.message : String(err));
                                }
                              }}
                              className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-900/50"
                            >
                              {t("Force Release", "Paksa Lepas")}
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {/* ==================== SCHEDULE PAGE (unified in RoutineCalendarBoard) ==================== */}

        {/* ==================== USAGE PAGE ==================== */}
        {page === "usage" ? (
          <div className="space-y-6">
            <UsageLimitsPanel
              usageSummary={usageSummary}
              providers={providers}
              refreshing={refreshingUsageLimits}
              onRefreshLimits={async () => {
                setRefreshingUsageLimits(true);
                try {
                  setUsageSummary(await window.sapbot.refreshUsageSummary());
                  flash(t("Live provider quota limits updated.", "Kuota live provider diperbarui."));
                } catch (err) {
                  flash(
                    err instanceof Error
                      ? err.message
                      : t("Failed to refresh quota limits.", "Gagal memeriksa kuota live."),
                  );
                } finally {
                  setRefreshingUsageLimits(false);
                }
              }}
            />

            {/* Real LLM Token & Cost Summary */}
            <div className="k3-pane rounded-2xl p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--k3-text-primary)]">
                    {t("LLM Usage, Tokens & Estimated Cost", "Penggunaan LLM, Token & Estimasi Biaya")}
                  </h2>
                  <p className="text-xs text-[color:var(--k3-text-secondary)]">
                    {t("Recorded live from SQLite", "Tercatat langsung dari SQLite")}{" "}
                    <code className="text-sky-300">usage_events</code> {t("per turn", "per giliran")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] p-0.5 text-[11px]">
                    {[
                      { label: "7d", days: 7 },
                      { label: "30d", days: 30 },
                      { label: "90d", days: 90 },
                      { label: t("All", "Semua"), days: 3650 },
                    ].map((opt) => (
                      <button
                        key={opt.days}
                        type="button"
                        onClick={async () => {
                          setUsageDays(opt.days);
                          try {
                            setUsageSummary(await window.sapbot.getUsageSummary(opt.days));
                          } catch {
                            // keep previous summary
                          }
                        }}
                        className={`rounded-lg px-2 py-1 font-medium transition ${
                          usageDays === opt.days
                            ? "bg-[var(--sapbot-accent)] text-[color:var(--k3-bg-sidebar)]"
                            : "text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={exportingUsage}
                    onClick={async () => {
                      setExportingUsage(true);
                      try {
                        const res = await window.sapbot.exportUsageEvents(usageDays, "csv");
                        const blob = new Blob([res.content], { type: res.contentType });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = res.filename;
                        a.click();
                        URL.revokeObjectURL(url);
                        flash(
                          t(
                            `Exported ${res.recordCount} usage records (${res.filename}).`,
                            `Mengekspor ${res.recordCount} catatan penggunaan (${res.filename}).`,
                          ),
                        );
                      } catch (err) {
                        flash(
                          err instanceof Error
                            ? err.message
                            : t("Failed to export CSV.", "Gagal mengekspor CSV."),
                        );
                      } finally {
                        setExportingUsage(false);
                      }
                    }}
                    className="k3-cta-secondary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs hover:border-emerald-500/40 hover:text-emerald-400 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                  <button
                    type="button"
                    disabled={exportingUsage}
                    onClick={async () => {
                      setExportingUsage(true);
                      try {
                        const res = await window.sapbot.exportUsageEvents(usageDays, "json");
                        const blob = new Blob([res.content], { type: res.contentType });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = res.filename;
                        a.click();
                        URL.revokeObjectURL(url);
                        flash(
                          t(
                            `Exported ${res.recordCount} usage records (${res.filename}).`,
                            `Mengekspor ${res.recordCount} catatan penggunaan (${res.filename}).`,
                          ),
                        );
                      } catch (err) {
                        flash(
                          err instanceof Error
                            ? err.message
                            : t("Failed to export JSON.", "Gagal mengekspor JSON."),
                        );
                      } finally {
                        setExportingUsage(false);
                      }
                    }}
                    className="k3-cta-secondary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs hover:border-sky-500/40 hover:text-sky-400 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    JSON
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setRefreshingUsageLimits(true);
                      try {
                        await window.sapbot.syncProviderAccounts();
                        setUsageSummary(await window.sapbot.refreshUsageSummary(usageDays));
                        flash(
                          remoteState && remoteState.activeServerId !== "local"
                            ? t(
                                "Synced VPS CLI accounts & live quotas.",
                                "Akun CLI VPS & kuota live disinkronkan.",
                              )
                            : t(
                                "Synced Mac CLI accounts & live quotas.",
                                "Akun CLI Mac & kuota live disinkronkan.",
                              ),
                        );
                      } catch (err) {
                        flash(
                          err instanceof Error
                            ? err.message
                            : t("Failed to sync accounts.", "Gagal menyinkronkan akun."),
                        );
                      } finally {
                        setRefreshingUsageLimits(false);
                      }
                    }}
                    className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs hover:border-sky-500/40 hover:text-sky-400"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t("Sync Accounts", "Sinkronkan Akun")}
                  </button>
                  {confirmClearUsage ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          setConfirmClearUsage(false);
                          try {
                            await window.sapbot.clearUsageEvents();
                            setUsageSummary(await window.sapbot.getUsageSummary(usageDays));
                            flash(t("Cleared usage history.", "Riwayat penggunaan dibersihkan."));
                          } catch (err) {
                            flash(
                              err instanceof Error
                                ? err.message
                                : t("Failed to clear usage history.", "Gagal menghapus riwayat penggunaan."),
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-500/50 bg-rose-600/30 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-600/50"
                      >
                        {t("Confirm Clear", "Konfirmasi Hapus")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearUsage(false)}
                        className="k3-cta-secondary rounded-xl px-2.5 py-1.5 text-xs"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearUsage(true)}
                      className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs hover:border-rose-500/40 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t("Clear Usage", "Hapus Penggunaan")}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                {!usageSummary ? (
                  <>
                    <K3Skeleton className="h-20 rounded-xl" />
                    <K3Skeleton className="h-20 rounded-xl" />
                    <K3Skeleton className="h-20 rounded-xl" />
                    <K3Skeleton className="h-20 rounded-xl" />
                  </>
                ) : (
                  <>
                    <div className="k3-surface rounded-xl p-3.5">
                      <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t("Total Tokens", "Total Token")}
                      </div>
                      <div className="mt-1 text-xl font-bold text-[var(--k3-text-primary)]">
                        {usageSummary.totalTokens.toLocaleString()}
                      </div>
                      <div className="mt-0.5 text-[10px] text-sky-400">
                        {usageSummary.totalInputTokens.toLocaleString()} {t("in", "masuk")} ·{" "}
                        {usageSummary.totalOutputTokens.toLocaleString()} {t("out", "keluar")}
                      </div>
                    </div>
                    <div className="k3-surface rounded-xl p-3.5">
                      <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t("Estimated Cost", "Estimasi Biaya")}
                      </div>
                      <div className="mt-1 text-xl font-bold text-emerald-400">
                        ${usageSummary.totalCostUsd.toFixed(4)}
                      </div>
                      <div className="mt-0.5 text-[10px] text-[color:var(--k3-text-tertiary)]">
                        {t("Across all models", "Di semua model")}
                      </div>
                    </div>
                    <div className="k3-surface rounded-xl p-3.5">
                      <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t("Completed Turns", "Giliran Selesai")}
                      </div>
                      <div className="mt-1 text-xl font-bold text-[var(--k3-text-primary)]">
                        {usageSummary.totalTurns}
                      </div>
                      <div className="mt-0.5 text-[10px] text-[color:var(--k3-text-tertiary)]">
                        {usageSummary.byProvider.length} {t("providers used", "penyedia digunakan")}
                      </div>
                    </div>
                    <div className="k3-surface rounded-xl p-3.5">
                      <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t("Active Agents", "Agen Aktif")}
                      </div>
                      <div className="mt-1 text-xl font-bold text-[var(--k3-text-primary)]">
                        {usageSummary.byAgent.length}
                      </div>
                      <div className="mt-0.5 text-[10px] text-[color:var(--k3-text-tertiary)]">
                        {agents.length} {t("total on host", "total di host")}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {usageSummary?.budget ||
              usageSummary?.dailyBudget ||
              (usageSummary?.agentBudgets && Object.keys(usageSummary.agentBudgets).length > 0) ? (
                <div className="k3-surface mt-5 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                      {t("3-Level Budget Caps (UTC)", "Batas Anggaran 3-Level (UTC)")}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                      {usageSummary.dailyBudget ? (
                        <span>
                          {t("Daily:", "Harian:")} ${usageSummary.dailyBudget.spentUsd.toFixed(4)}
                          {usageSummary.dailyBudget.limitUsd > 0
                            ? ` / $${usageSummary.dailyBudget.limitUsd.toFixed(2)} (${usageSummary.dailyBudget.percentUsed.toFixed(1)}%)`
                            : ` (${t("Unlimited", "Tanpa Batas")})`}
                        </span>
                      ) : null}
                      {usageSummary.budget ? (
                        <span>
                          {t("Monthly:", "Bulanan:")} ${usageSummary.budget.spentUsd.toFixed(4)}
                          {usageSummary.budget.limitUsd > 0
                            ? ` / $${usageSummary.budget.limitUsd.toFixed(2)} (${usageSummary.budget.percentUsed.toFixed(1)}%)`
                            : ` (${t("Unlimited", "Tanpa Batas")})`}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {usageSummary.dailyBudget && usageSummary.dailyBudget.limitUsd > 0 ? (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--k3-border-subtle)]">
                      <div
                        style={{ width: `${Math.min(100, usageSummary.dailyBudget.percentUsed)}%` }}
                        className={`h-full rounded-full transition-[width] ${
                          usageSummary.dailyBudget.status === "exceeded"
                            ? "bg-rose-500"
                            : usageSummary.dailyBudget.status === "warning"
                              ? "bg-amber-400"
                              : "bg-sky-400"
                        }`}
                      />
                    </div>
                  ) : null}
                  {usageSummary.budget && usageSummary.budget.limitUsd > 0 ? (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--k3-border-subtle)]">
                      <div
                        style={{ width: `${Math.min(100, usageSummary.budget.percentUsed)}%` }}
                        className={`h-full rounded-full transition-[width] ${
                          usageSummary.budget.status === "exceeded"
                            ? "bg-rose-500"
                            : usageSummary.budget.status === "warning"
                              ? "bg-amber-400"
                              : "bg-emerald-400"
                        }`}
                      />
                    </div>
                  ) : null}
                  {Object.entries(usageSummary.agentBudgets ?? {}).some(([, b]) => b.limitUsd > 0) ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {Object.entries(usageSummary.agentBudgets ?? {})
                        .filter(([, b]) => b.limitUsd > 0)
                        .map(([agentId, budget]) => {
                          const agentName = agents.find((a) => a.id === agentId)?.name ?? agentId;
                          return (
                            <div key={agentId} className="k3-surface rounded-lg px-3 py-2 text-xs space-y-1">
                              <div className="flex items-center justify-between">
                                <span className="font-medium text-[color:var(--k3-text-primary)]">
                                  {agentName}
                                </span>
                                <span className="font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                                  ${budget.spentUsd.toFixed(3)} / ${budget.limitUsd.toFixed(2)}
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--k3-border-subtle)]">
                                <div
                                  style={{ width: `${Math.min(100, budget.percentUsed)}%` }}
                                  className={`h-full rounded-full ${
                                    budget.status === "exceeded"
                                      ? "bg-rose-500"
                                      : budget.status === "warning"
                                        ? "bg-amber-400"
                                        : "bg-emerald-400"
                                  }`}
                                />
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {usageSummary?.recentDaily && usageSummary.recentDaily.length > 0 && (
                <div className="k3-surface mt-5 rounded-xl p-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                      {usageChartMetric === "cost"
                        ? t("Daily Cost Trend (USD)", "Tren Biaya Harian (USD)")
                        : t("Daily Token Trend", "Tren Token Harian")}
                    </div>
                    <div className="inline-flex items-center rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setUsageChartMetric("tokens")}
                        className={`rounded-md px-2 py-0.5 font-medium ${
                          usageChartMetric === "tokens"
                            ? "bg-[var(--sapbot-accent)] text-[color:var(--k3-bg-sidebar)]"
                            : "text-[color:var(--k3-text-secondary)]"
                        }`}
                      >
                        {t("Tokens", "Token")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setUsageChartMetric("cost")}
                        className={`rounded-md px-2 py-0.5 font-medium ${
                          usageChartMetric === "cost"
                            ? "bg-[var(--sapbot-accent)] text-[color:var(--k3-bg-sidebar)]"
                            : "text-[color:var(--k3-text-secondary)]"
                        }`}
                      >
                        {t("Cost ($)", "Biaya ($)")}
                      </button>
                    </div>
                  </div>
                  <div className="flex h-28 items-end gap-2">
                    {(() => {
                      const days = usageSummary.recentDaily.slice(-14);
                      const maxVal =
                        usageChartMetric === "cost"
                          ? Math.max(0.0001, ...days.map((d) => d.costUsd))
                          : Math.max(1, ...days.map((d) => d.inputTokens + d.outputTokens));
                      return days.map((d, idx) => {
                        const totalTokens = d.inputTokens + d.outputTokens;
                        const val = usageChartMetric === "cost" ? d.costUsd : totalTokens;
                        const pct = Math.max(6, Math.round((val / maxVal) * 100));
                        const isLatest = idx === days.length - 1;
                        return (
                          <div
                            key={d.date}
                            className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                          >
                            <div className="flex w-full flex-1 items-end justify-center">
                              <div
                                title={`${d.date}: ${totalTokens.toLocaleString()} token ($${d.costUsd.toFixed(4)})`}
                                style={{ height: `${pct}%`, minHeight: 6 }}
                                className={`w-full max-w-8 rounded-t-md transition-[height,background-color] duration-200 ${
                                  isLatest
                                    ? usageChartMetric === "cost"
                                      ? "bg-emerald-400"
                                      : "bg-[var(--sapbot-accent)]"
                                    : usageChartMetric === "cost"
                                      ? "bg-emerald-500/45 hover:bg-emerald-400"
                                      : "bg-zinc-500/45 hover:bg-[var(--sapbot-accent)]"
                                }`}
                              />
                            </div>
                            <span className="text-[9px] text-[color:var(--k3-text-tertiary)]">
                              {d.date.slice(5)}
                            </span>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              )}

              {usageSummary && (usageSummary.byProvider.length > 0 || usageSummary.byAgent.length > 0) && (
                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="k3-surface rounded-xl p-3.5">
                    <div className="mb-2 text-xs font-semibold text-[color:var(--k3-text-primary)]">
                      {t("By Provider", "Berdasarkan Penyedia")}
                    </div>
                    <div className="divide-y divide-[color:var(--k3-border-subtle)] text-xs">
                      {usageSummary.byProvider.map((row) => (
                        <div key={row.providerId} className="flex items-center justify-between py-1.5">
                          <span className="font-medium text-[color:var(--k3-text-primary)]">
                            {row.providerId}
                          </span>
                          <span className="font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                            {(row.inputTokens + row.outputTokens).toLocaleString()} tok · $
                            {row.costUsd.toFixed(4)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="k3-surface rounded-xl p-3.5">
                    <div className="mb-2 text-xs font-semibold text-[color:var(--k3-text-primary)]">
                      {t("By Agent", "Berdasarkan Agen")}
                    </div>
                    <div className="divide-y divide-[color:var(--k3-border-subtle)] text-xs">
                      {usageSummary.byAgent.map((row) => (
                        <div key={row.agentId} className="flex items-center justify-between py-1.5">
                          <span className="font-medium text-[color:var(--k3-text-primary)]">
                            {row.agentName}
                          </span>
                          <span className="font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                            {row.turns} {t("turns", "giliran")} · ${row.costUsd.toFixed(4)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {usageSummary &&
                ((usageSummary.byModel?.length ?? 0) > 0 ||
                  (usageSummary.byProject?.length ?? 0) > 0 ||
                  (usageSummary.byWorkflow?.length ?? 0) > 0) && (
                  <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                    {(usageSummary.byModel?.length ?? 0) > 0 ? (
                      <div className="k3-surface rounded-xl p-3.5">
                        <div className="mb-2 text-xs font-semibold text-[color:var(--k3-text-primary)]">
                          {t("By Model", "Berdasarkan Model")}
                        </div>
                        <div className="divide-y divide-[color:var(--k3-border-subtle)] text-xs">
                          {(usageSummary.byModel ?? []).slice(0, 12).map((row) => (
                            <div
                              key={`${row.providerId}:${row.model}`}
                              className="flex items-center justify-between gap-2 py-1.5"
                            >
                              <span className="truncate font-mono text-[11px] text-[color:var(--k3-text-primary)]">
                                {row.model}{" "}
                                <span className="text-[color:var(--k3-text-tertiary)]">
                                  ({row.providerId})
                                </span>
                              </span>
                              <span className="shrink-0 font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                                {(row.inputTokens + row.outputTokens).toLocaleString()} tok · $
                                {row.costUsd.toFixed(4)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {(usageSummary.byProject?.length ?? 0) > 0 ||
                    (usageSummary.byWorkflow?.length ?? 0) > 0 ? (
                      <div className="k3-surface rounded-xl p-3.5">
                        <div className="mb-2 text-xs font-semibold text-[color:var(--k3-text-primary)]">
                          {t("By Project & Workflow", "Berdasarkan Proyek & Alur Kerja")}
                        </div>
                        <div className="divide-y divide-[color:var(--k3-border-subtle)] text-xs">
                          {(usageSummary.byProject ?? []).map((row) => (
                            <div
                              key={`p-${row.projectId}`}
                              className="flex items-center justify-between py-1.5"
                            >
                              <span className="truncate font-medium text-[color:var(--k3-text-primary)]">
                                {t("Project:", "Proyek:")} {row.projectName}
                              </span>
                              <span className="shrink-0 font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                                ${row.costUsd.toFixed(4)}
                                {row.budgetUsd > 0 ? ` / $${row.budgetUsd.toFixed(2)}` : ""}
                              </span>
                            </div>
                          ))}
                          {(usageSummary.byWorkflow ?? []).map((row) => (
                            <div
                              key={`w-${row.workflowId}`}
                              className="flex items-center justify-between py-1.5"
                            >
                              <span className="truncate font-medium text-[color:var(--k3-text-primary)]">
                                {t("Workflow:", "Alur:")} {row.workflowName}
                              </span>
                              <span className="shrink-0 font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                                ${row.costUsd.toFixed(4)}
                                {row.budgetUsd > 0 ? ` / $${row.budgetUsd.toFixed(2)}` : ""}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}

              {usageSummary && usageSummary.byAccount.length > 0 && (
                <div className="k3-surface mt-5 rounded-xl p-3.5">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                      {t("By Account / Email", "Berdasarkan Akun / Email")}
                    </span>
                    <span className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                      {usageSummary.byAccount.length} {t("accounts tracked", "akun terpantau")}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                    {usageSummary.byAccount.map((acc) => {
                      const sapbotTokens = acc.inputTokens + acc.outputTokens;
                      const cliTokens = acc.cliInputTokens + acc.cliOutputTokens;
                      const quotaPct =
                        acc.quotaUsedPercent !== null
                          ? Math.min(100, Math.max(0, Math.round(acc.quotaUsedPercent)))
                          : null;
                      return (
                        <div key={acc.accountId} className="k3-elevated rounded-lg p-2.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate font-semibold text-[color:var(--k3-text-primary)]">
                                {acc.email ?? acc.label}
                              </span>
                              <span className="k3-surface rounded px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
                                {acc.providerId}
                              </span>
                              {acc.plan && (
                                <span className="k3-surface rounded px-1.5 py-0.5 text-[10px] text-[color:var(--k3-text-secondary)]">
                                  {acc.plan}
                                </span>
                              )}
                            </div>
                            <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-400">
                              {acc.costUsd > 0
                                ? `~est. $${acc.costUsd.toFixed(4)}`
                                : t("Plan quota / $0", "Kuota / $0")}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
                            <span>
                              SapBot: {sapbotTokens.toLocaleString()} tok ({acc.turns} {t("turns", "giliran")}
                              )
                            </span>
                            {cliTokens > 0 && (
                              <span className="text-sky-300/90">
                                CLI: {cliTokens.toLocaleString()} tok ({acc.cliSessions}{" "}
                                {t("sessions", "sesi")})
                              </span>
                            )}
                          </div>
                          {quotaPct !== null && (
                            <div className="mt-1.5">
                              <div className="flex items-center justify-between text-[10px] text-amber-300">
                                <span>
                                  {acc.quotaWindowMinutes && acc.quotaWindowMinutes <= 360
                                    ? t(
                                        `${Math.max(1, Math.round(acc.quotaWindowMinutes / 60))}h CLI Quota`,
                                        `Kuota CLI ${Math.max(1, Math.round(acc.quotaWindowMinutes / 60))}j`,
                                      )
                                    : t("Daily / Rolling CLI Quota", "Kuota Harian / Bergulir CLI")}
                                </span>
                                <span>
                                  {quotaPct}%
                                  {acc.quotaResetsAt
                                    ? ` · ${t("Resets", "Reset")} ${new Date(
                                        acc.quotaResetsAt,
                                      ).toLocaleTimeString([], {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                      })}`
                                    : ""}
                                </span>
                              </div>
                              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--k3-border-subtle)]">
                                <div
                                  style={{ width: `${quotaPct}%` }}
                                  className={`h-full rounded-full ${
                                    quotaPct >= 85
                                      ? "bg-rose-400"
                                      : quotaPct >= 60
                                        ? "bg-amber-400"
                                        : "bg-emerald-400"
                                  }`}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {usageSummary?.recentRecords && usageSummary.recentRecords.length > 0 && (
                <div className="k3-surface mt-5 rounded-xl p-3.5">
                  <div className="mb-2 text-xs font-semibold text-[color:var(--k3-text-primary)]">
                    {t("Recent Turns", "Giliran Terbaru")}
                  </div>
                  <div className="max-h-52 space-y-1 overflow-y-auto text-[11px]">
                    {usageSummary.recentRecords.slice(0, 20).map((rec) => {
                      const acct = rec.accountId
                        ? usageSummary.byAccount.find((a) => a.accountId === rec.accountId)
                        : null;
                      return (
                        <div
                          key={rec.id}
                          className="flex items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] py-1 font-mono"
                        >
                          <span className="truncate text-[color:var(--k3-text-secondary)]">
                            {rec.agentName} · {rec.providerId}/{rec.model}
                            {acct ? (
                              <span className="ml-1.5 text-sky-300">({acct.email ?? acct.label})</span>
                            ) : null}
                          </span>
                          <span className="shrink-0 text-[color:var(--k3-text-secondary)]">
                            {(rec.inputTokens ?? 0) + (rec.outputTokens ?? 0) > 0
                              ? `${rec.inputTokens ?? 0}+${rec.outputTokens ?? 0}`
                              : "0"}{" "}
                            tok · ${(rec.estimatedCostUsd ?? 0).toFixed(4)} · {rec.durationMs ?? 0}ms
                            {typeof rec.llmMs === "number" || typeof rec.toolMs === "number" ? (
                              <span className="ml-1 text-[10px] text-[color:var(--k3-text-tertiary)]">
                                (Q:{rec.queueMs ?? 0} AI:{rec.llmMs ?? 0} T:{rec.toolMs ?? 0}ms)
                              </span>
                            ) : null}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {metrics ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                <div className="k3-surface rounded-2xl p-4">
                  <div className="flex items-center gap-2 text-xs text-[color:var(--k3-text-secondary)]">
                    <Cpu className="h-4 w-4 text-emerald-400" />
                    <span>{t("CPU Load", "Beban CPU")}</span>
                  </div>
                  <div className="mt-2 text-lg font-bold text-[var(--k3-text-primary)]">
                    {metrics.cpuModel}
                  </div>
                  <div className="mt-1 text-xs text-emerald-400">
                    {metrics.cpuCores} {t("Cores", "Inti")} · {t("1m Avg:", "Rata2 1m:")} {metrics.loadAvg1m}
                  </div>
                </div>
                <div className="k3-surface rounded-2xl p-4">
                  <div className="flex items-center gap-2 text-xs text-[color:var(--k3-text-secondary)]">
                    <Activity className="h-4 w-4 text-sky-400" />
                    <span>{t("System Memory", "Memori Sistem")}</span>
                  </div>
                  <div className="mt-2 text-lg font-bold text-[var(--k3-text-primary)]">
                    {metrics.usedMemoryPercent}% {t("Used", "Terpakai")}
                  </div>
                  <div className="mt-1 text-xs text-sky-400">
                    {metrics.freeMemoryGb} GB {t("free of", "tersedia dari")} {metrics.totalMemoryGb} GB
                  </div>
                </div>
                <div className="k3-surface rounded-2xl p-4">
                  <div className="flex items-center gap-2 text-xs text-[color:var(--k3-text-secondary)]">
                    <HardDrive className="h-4 w-4 text-violet-400" />
                    <span>{t("Workspace Disk", "Disk Ruang Kerja")}</span>
                  </div>
                  <div className="mt-2 text-lg font-bold text-[var(--k3-text-primary)]">
                    {((metrics.workspaceDiskBytes ?? 0) / 1024).toFixed(1)} KB
                  </div>
                  <div className="mt-1 text-xs text-violet-400">
                    {agents.length} {t("Agent Workspaces", "Ruang Kerja Agen")}
                  </div>
                </div>
                <div className="k3-surface rounded-2xl p-4">
                  <div className="flex items-center gap-2 text-xs text-[color:var(--k3-text-secondary)]">
                    <ChartArea className="h-4 w-4 text-amber-400" />
                    <span>{t("Host Uptime", "Waktu Aktif Host")}</span>
                  </div>
                  <div className="mt-2 text-lg font-bold text-[var(--k3-text-primary)]">
                    {metrics.uptimeHours} {t("hours", "jam")}
                  </div>
                  <div className="mt-1 text-xs text-amber-400">
                    {metrics.platform} ({metrics.arch})
                  </div>
                </div>
              </div>
            ) : null}

            <div className="k3-pane rounded-2xl p-5">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-[var(--k3-text-primary)]">
                    {t("Skills Breakdown", "Rincian Skill")}
                  </div>
                  <div className="text-xs text-[color:var(--k3-text-secondary)]">
                    {t(
                      "Active SKILL.md capabilities distributed across agents and shared library.",
                      "Kemampuan SKILL.md aktif yang terpasang di agen dan pustaka bersama.",
                    )}
                  </div>
                </div>
                <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-violet-300">
                  {skillsStats.length} {t("skills", "skill")}
                </span>
              </div>
              {skillsStats.length === 0 ? (
                <p className="text-xs text-[color:var(--k3-text-tertiary)]">
                  {t("No skills installed yet.", "Belum ada skill yang terpasang.")}
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                  {skillsStats.map((sk) => (
                    <button
                      key={`${sk.scope}:${sk.name}`}
                      type="button"
                      onClick={() => setSkillStudioPath(sk.path)}
                      title={t(`Open ${sk.name} in Skill Studio`, `Buka ${sk.name} di Studio Skill`)}
                      className="k3-surface k3-row-hover rounded-xl p-3 text-left text-xs transition"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-[color:var(--k3-text-primary)]">
                          {sk.name}
                        </span>
                        <span className="k3-elevated shrink-0 rounded px-1.5 py-0.5 text-[10px] text-violet-400">
                          {sk.scope}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-[color:var(--k3-text-secondary)]">
                        {sk.description}
                      </p>
                      <div className="mt-1.5 flex items-center justify-between text-[10px]">
                        <span className="text-emerald-400">
                          {sk.agentsCount} {t("agents enabled", "agen aktif")}
                        </span>
                        <span className="text-[color:var(--k3-text-tertiary)]">{t("Edit →", "Edit →")}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="k3-pane rounded-2xl p-5">
              <div className="mb-3 text-sm font-semibold text-[var(--k3-text-primary)]">
                {t("Provider Status & Rate Limits", "Status Penyedia & Batas Laju")}
              </div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                {providers.map((p) => (
                  <div
                    key={p.id}
                    className="k3-surface flex items-center justify-between rounded-xl p-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-[color:var(--k3-text-primary)]">{p.displayName}</div>
                      <div className="text-[10px] text-[color:var(--k3-text-tertiary)]">
                        {p.models?.[0] ?? t("Default", "Bawaan")}
                      </div>
                    </div>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        p.available
                          ? "bg-emerald-500/20 text-emerald-400"
                          : "k3-elevated text-[color:var(--k3-text-secondary)]"
                      }`}
                    >
                      {p.available ? t("Ready", "Siap") : t("Offline", "Luring")}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {/* ==================== LIBRARY PAGE ==================== */}
        {page === "library" ? (
          <div className="space-y-6">
            <div className="k3-pane rounded-2xl p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLibrarySourceTab("workspace")}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      librarySourceTab === "workspace"
                        ? "sapbot-active-chip font-semibold"
                        : "k3-cta-secondary"
                    }`}
                  >
                    <GalleryVerticalEnd className="h-3.5 w-3.5" />
                    <span>{t("Workspace Files", "Berkas Ruang Kerja")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLibrarySourceTab("chat-media")}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      librarySourceTab === "chat-media"
                        ? "sapbot-active-chip font-semibold"
                        : "k3-cta-secondary"
                    }`}
                  >
                    <Image className="h-3.5 w-3.5" />
                    <span>
                      {t("Cross-Chat Media", "Media Lintas Chat")} ({chatMediaItems.length})
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {librarySourceTab === "workspace" && agents.length > 0 && (
                    <select
                      aria-label={t("Workspace agent", "Agen ruang kerja")}
                      value={libraryAgentId}
                      onChange={(e) => {
                        setLibraryAgentId(e.target.value);
                        setLibrarySubPath("");
                      }}
                      className="k3-input rounded-xl px-3 py-1.5 text-xs"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {librarySourceTab === "chat-media" && selectedMediaIds.size > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const chosen = chatMediaItems.filter((item) => selectedMediaIds.has(item.id));
                          for (const item of chosen) {
                            const link = document.createElement("a");
                            link.href = `sapbot-media://local?download=1&path=${encodeURIComponent(item.att.path)}`;
                            link.download = item.att.name;
                            link.click();
                          }
                          flash(
                            t(
                              `Downloaded ${chosen.length} selected items.`,
                              `Mengunduh ${chosen.length} item terpilih.`,
                            ),
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {t("Download", "Unduh")} ({selectedMediaIds.size})
                        </span>
                      </button>
                      {confirmDeleteMedia ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmDeleteMedia(false);
                              const chosen = chatMediaItems.filter((item) => selectedMediaIds.has(item.id));
                              try {
                                await Promise.all(
                                  chosen.map((item) =>
                                    window.sapbot.removeMessageAttachment(item.messageId, item.att.id),
                                  ),
                                );
                                const removedIds = new Set(chosen.map((item) => item.id));
                                setChatMediaItems((prev) => prev.filter((item) => !removedIds.has(item.id)));
                                setSelectedMediaIds(new Set());
                                flash(
                                  t(
                                    `Removed ${chosen.length} media attachment(s).`,
                                    `Menghapus ${chosen.length} lampiran media.`,
                                  ),
                                );
                              } catch (err) {
                                flash(
                                  err instanceof Error
                                    ? err.message
                                    : t(
                                        "Failed to remove media attachments.",
                                        "Gagal menghapus lampiran media.",
                                      ),
                                );
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-xl border border-rose-500/50 bg-rose-600/30 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-600/50"
                          >
                            {t("Confirm Delete", "Konfirmasi Hapus")} ({selectedMediaIds.size})
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteMedia(false)}
                            className="k3-cta-secondary rounded-xl px-2.5 py-1.5 text-xs"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteMedia(true)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>
                            {t("Delete", "Hapus")} ({selectedMediaIds.size})
                          </span>
                        </button>
                      )}
                    </>
                  )}

                  <div className="k3-surface inline-flex rounded-xl p-0.5">
                    <button
                      type="button"
                      onClick={() => setLibraryViewMode("grid")}
                      title={t("Grid View", "Tampilan Grid")}
                      aria-label={t("Grid View", "Tampilan Grid")}
                      className={`rounded-lg border p-1.5 transition ${
                        libraryViewMode === "grid"
                          ? "sapbot-active-chip"
                          : "border-transparent text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                      }`}
                    >
                      <GalleryVerticalEnd className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLibraryViewMode("list")}
                      title={t("List View", "Tampilan Daftar")}
                      aria-label={t("List View", "Tampilan Daftar")}
                      className={`rounded-lg border p-1.5 transition ${
                        libraryViewMode === "list"
                          ? "sapbot-active-chip"
                          : "border-transparent text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                      }`}
                    >
                      <List className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {librarySourceTab === "workspace" ? (
                <>
                  {agents.length === 0 ? (
                    <div className="k3-surface rounded-2xl p-6 text-center">
                      <Folder className="mx-auto h-6 w-6 text-[color:var(--k3-text-tertiary)]" />
                      <p className="mt-2 text-xs font-semibold text-[color:var(--k3-text-primary)]">
                        {t("No agents yet", "Belum ada agen")}
                      </p>
                      <p className="mt-1 text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t(
                          "Create your first agent to browse its isolated workspace files here.",
                          "Buat agen pertama Anda untuk menelusuri berkas ruang kerjanya di sini.",
                        )}
                      </p>
                    </div>
                  ) : (
                    <>
                      {librarySubPath && (
                        <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-3 py-1.5 text-[11px]">
                          <div className="flex min-w-0 items-center gap-1.5 font-mono text-[color:var(--k3-text-secondary)]">
                            <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span className="truncate">/{librarySubPath}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const parent = librarySubPath.split("/").slice(0, -1).join("/");
                              setLibrarySubPath(parent);
                            }}
                            className="k3-cta-secondary shrink-0 rounded-lg px-2 py-0.5 text-[10.5px] font-medium"
                          >
                            {t("↑ Up", "↑ Kembali")}
                          </button>
                        </div>
                      )}
                      {libraryFiles.length === 0 ? (
                        <div className="k3-surface rounded-2xl p-5 text-center text-xs text-[color:var(--k3-text-secondary)]">
                          {t("This folder is currently empty.", "Folder ini masih kosong.")}
                        </div>
                      ) : (
                        <div
                          className={
                            libraryViewMode === "grid"
                              ? "grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
                              : "space-y-1.5"
                          }
                        >
                          {libraryFiles.map((file) => (
                            <button
                              key={file.relativePath}
                              type="button"
                              onClick={async () => {
                                if (file.isDirectory) {
                                  setLibrarySubPath(file.relativePath);
                                  return;
                                }
                                try {
                                  const res = await window.sapbot.readFilePreview(
                                    libraryAgentId,
                                    file.relativePath,
                                  );
                                  const att = buildPreviewAttachmentFromFilePreview(file.relativePath, res);
                                  setMediaFilePreview({
                                    att,
                                    initialText: res.isBinary ? undefined : res.content,
                                    initialTruncated: res.truncated,
                                    displayPath: res.resolvedPath ?? file.relativePath,
                                  });
                                  if (!res.isBinary) {
                                    setFilePreview({
                                      path: res.resolvedPath ?? file.relativePath,
                                      content: res.content,
                                      truncated: res.truncated,
                                    });
                                  }
                                } catch (err) {
                                  flash(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to preview file.", "Gagal mempratinjau berkas."),
                                  );
                                }
                              }}
                              className={`k3-surface k3-row-hover flex items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs ${
                                libraryViewMode === "grid" ? "flex-col items-start gap-2" : "w-full"
                              }`}
                            >
                              <span className="flex w-full items-center gap-2 truncate font-mono text-[color:var(--k3-text-primary)]">
                                {file.isDirectory ? (
                                  <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                                ) : (
                                  <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                )}
                                <span className="truncate">{file.relativePath}</span>
                              </span>
                              <span className="shrink-0 text-[10px] text-[color:var(--k3-text-tertiary)]">
                                {file.isDirectory
                                  ? t("Open folder ›", "Buka folder ›")
                                  : formatFileSize(file.sizeBytes)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  {filePreview ? (
                    <div className="k3-surface mt-3 rounded-xl p-3">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-mono text-[11px] font-semibold text-emerald-300">
                          {filePreview.path}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setMediaFilePreview({
                                att: {
                                  id: `lib:${filePreview.path}`,
                                  name: filePreview.path.split("/").pop() || filePreview.path,
                                  mimeType: filePreview.path.toLowerCase().endsWith(".md")
                                    ? "text/markdown"
                                    : "text/plain",
                                  path: filePreview.path,
                                  sizeBytes: filePreview.content.length,
                                },
                                initialText: filePreview.content,
                                initialTruncated: filePreview.truncated,
                                displayPath: filePreview.path,
                              })
                            }
                            aria-label={t("Open in full reader", "Buka di pembaca penuh")}
                            title={t("Open in full reader", "Buka di pembaca penuh")}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-[color:var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[color:var(--k3-text-primary)]"
                          >
                            <Maximize2 className="h-3 w-3" />
                            <span>{t("Expand", "Perbesar")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setFilePreview(null)}
                            aria-label={t("Close preview", "Tutup pratinjau")}
                            className="shrink-0 rounded p-0.5 text-[color:var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[color:var(--k3-text-primary)]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="max-h-56 overflow-auto">
                        <RichTextFilePreview
                          filePath={filePreview.path}
                          content={filePreview.content}
                          rawClassName="whitespace-pre-wrap break-words font-mono text-[11px] text-[color:var(--k3-text-secondary)]"
                        />
                      </div>
                    </div>
                  ) : null}
                </>
              ) : chatMediaItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[color:var(--k3-border-subtle)] py-10 text-center text-xs text-[color:var(--k3-text-tertiary)]">
                  {t(
                    "No media or file attachments shared across conversations yet.",
                    "Belum ada media atau lampiran berkas di seluruh percakapan.",
                  )}
                </div>
              ) : (
                <div
                  className={
                    libraryViewMode === "grid"
                      ? "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
                      : "space-y-2"
                  }
                >
                  {chatMediaItems.map((item) => {
                    const checked = selectedMediaIds.has(item.id);
                    const isImage =
                      item.att.mimeType.startsWith("image/") ||
                      /\.(png|jpe?g|gif|webp|svg)$/iu.test(item.att.name);
                    const toggleCheck = () => {
                      setSelectedMediaIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(item.id)) next.delete(item.id);
                        else next.add(item.id);
                        return next;
                      });
                    };
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-3 text-xs transition ${
                          checked ? "border-sky-500/60 bg-sky-500/10" : "k3-surface k3-row-hover"
                        } ${libraryViewMode === "list" ? "flex items-center justify-between gap-3" : "space-y-2"}`}
                      >
                        {libraryViewMode === "grid" && isImage && (
                          <img
                            src={`sapbot-media://local?path=${encodeURIComponent(item.att.path)}`}
                            alt={item.att.name}
                            className="h-36 w-full rounded-lg border border-[color:var(--k3-border-subtle)] object-cover"
                          />
                        )}
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <button
                            type="button"
                            onClick={toggleCheck}
                            aria-label={t(`Select ${item.att.name}`, `Pilih ${item.att.name}`)}
                            aria-pressed={checked}
                            className="shrink-0 text-[color:var(--k3-text-secondary)] hover:text-sky-400"
                          >
                            {checked ? (
                              <CheckSquare className="h-4 w-4 text-sky-400" />
                            ) : (
                              <Square className="h-4 w-4" />
                            )}
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold text-[color:var(--k3-text-primary)]">
                              {item.att.name}
                            </div>
                            <div className="truncate text-[10px] text-[color:var(--k3-text-secondary)]">
                              {item.agentName} · {item.threadTitle}
                            </div>
                          </div>
                        </div>
                        <a
                          href={`sapbot-media://local?download=1&path=${encodeURIComponent(item.att.path)}`}
                          download={item.att.name}
                          className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[10px]"
                        >
                          <Download className="h-3 w-3" />
                          <span>{formatFileSize(item.att.sizeBytes)}</span>
                        </a>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="k3-pane rounded-2xl p-5">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--k3-text-primary)]">
                <Database className="h-4 w-4 text-sky-400" />
                <span>{t("Shared Tables (Key-Value Store)", "Tabel Bersama (Penyimpanan Kunci-Nilai)")}</span>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!kvKey.trim()) return;
                  try {
                    await window.sapbot.setSharedKv({
                      namespace: kvNs.trim() || "default",
                      key: kvKey.trim(),
                      value: kvValue,
                    });
                    setKvKey("");
                    setKvValue("");
                    await onRefreshData();
                    flash(t("Saved to Shared Table!", "Disimpan ke Tabel Bersama!"));
                  } catch (err) {
                    flash(
                      err instanceof Error
                        ? err.message
                        : t("Failed to save Shared Table entry.", "Gagal menyimpan entri Tabel Bersama."),
                    );
                  }
                }}
                className="grid grid-cols-1 gap-2 sm:grid-cols-3"
              >
                <input
                  type="text"
                  aria-label={t("Namespace", "Namespace")}
                  value={kvNs}
                  onChange={(e) => setKvNs(e.target.value)}
                  placeholder={t("Namespace", "Namespace")}
                  className="k3-input rounded-xl px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  aria-label={t("Key", "Kunci")}
                  value={kvKey}
                  onChange={(e) => setKvKey(e.target.value)}
                  placeholder={t("Key", "Kunci")}
                  className="k3-input rounded-xl px-2.5 py-1.5 text-xs"
                />
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    aria-label={t("Value", "Nilai")}
                    value={kvValue}
                    onChange={(e) => setKvValue(e.target.value)}
                    placeholder={t("Value", "Nilai")}
                    className="k3-input min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={!kvKey.trim()}
                    className="k3-cta-primary sapbot-press shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition"
                  >
                    {t("Set", "Simpan")}
                  </button>
                </div>
              </form>
              <div className="mt-3 space-y-1.5">
                {sharedKv.map((item) => {
                  const fullKey = `${item.namespace}:${item.key}`;
                  return (
                    <div
                      key={fullKey}
                      className="k3-surface flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1 break-all">
                        <span className="k3-elevated rounded px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
                          {item.namespace}
                        </span>
                        <span className="ml-2 font-mono font-semibold text-[var(--k3-text-primary)]">
                          {item.key}
                        </span>
                        <span className="ml-2 text-[color:var(--k3-text-secondary)]">= {item.value}</span>
                      </div>
                      {confirmDeleteKvKey === fullKey ? (
                        <div className="inline-flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmDeleteKvKey(null);
                              try {
                                await window.sapbot.deleteSharedKv(item.namespace, item.key);
                                await onRefreshData();
                              } catch (err) {
                                flash(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to delete entry.", "Gagal menghapus entri."),
                                );
                              }
                            }}
                            className="rounded-lg border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                          >
                            {t("Confirm", "Hapus?")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKvKey(null)}
                            className="k3-cta-secondary rounded-lg px-2 py-0.5 text-[10px]"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={t(`Delete ${item.key}`, `Hapus ${item.key}`)}
                          onClick={() => setConfirmDeleteKvKey(fullKey)}
                          className="shrink-0 text-rose-400 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {/* ==================== MARKETPLACE PAGE ==================== */}
        {page === "marketplace" ? (
          <MarketplaceCatalogView
            agents={agents}
            mcpServers={mcpServers}
            bridges={bridges}
            installedSkills={installedSkills}
            defaultProviderId={defaultProviderId}
            onCreateAgent={onCreateAgent}
            onOpenAgentChat={onOpenAgentChat}
            onRefreshData={onRefreshData}
            onInstalledSkillsChanged={setInstalledSkills}
            onOpenConnectorsSettings={onOpenConnectorsSettings}
            onOpenMcpSettings={onOpenMcpSettings}
            onFlash={flash}
          />
        ) : null}
      </div>

      <AttachmentPreviewModal
        attachment={mediaFilePreview?.att ?? null}
        initialText={mediaFilePreview?.initialText}
        initialTruncated={mediaFilePreview?.initialTruncated}
        displayPath={mediaFilePreview?.displayPath}
        isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
        onClose={() => setMediaFilePreview(null)}
      />

      <SkillStudioModal
        open={Boolean(skillStudioPath)}
        skillPath={skillStudioPath}
        agents={agents}
        onClose={() => setSkillStudioPath(null)}
        onSaved={() => void onRefreshData()}
      />
    </div>
  );
}
