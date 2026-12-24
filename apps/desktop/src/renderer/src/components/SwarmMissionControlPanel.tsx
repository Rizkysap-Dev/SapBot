import type {
  Agent,
  ExternalAgent,
  InvokeExternalAgentResult,
  SwarmSession,
  SwarmSessionDetail,
} from "@sapbot/contracts";
import { Bot, GitBranch, Globe, Play, Plus, RefreshCw, Send, Square, Trash2, Users } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { K3Checkbox } from "./K3Primitives.js";
import { K3SegmentControl, K3StatusDot, type K3StatusTone } from "./ui/HorizonPrimitives";

interface SwarmMissionControlPanelProps {
  agents: Agent[];
  onFlash: (msg: string) => void;
}

interface WorkerDraft {
  id: string;
  agentId: string;
  name: string;
  taskBrief: string;
}

function statusToTone(status: string): K3StatusTone {
  if (status === "completed") return "healthy";
  if (status === "running" || status === "queued") return "warning";
  if (status === "failed" || status === "cancelled") return "danger";
  return "muted";
}

export function SwarmMissionControlPanel({
  agents,
  onFlash,
}: SwarmMissionControlPanelProps): React.JSX.Element {
  const { t } = useI18n();
  const [subView, setSubView] = useState<"swarms" | "external">("swarms");

  // Swarm state
  const [swarms, setSwarms] = useState<SwarmSession[]>([]);
  const [selectedSwarmId, setSelectedSwarmId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<SwarmSessionDetail | null>(null);
  const [loadingSwarms, setLoadingSwarms] = useState(true);
  const [launching, setLaunching] = useState(false);

  // Launch form state
  const [showLaunchForm, setShowLaunchForm] = useState(false);
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [coordinatorAgentId, setCoordinatorAgentId] = useState(agents[0]?.id ?? "");
  const [useWorktrees, setUseWorktrees] = useState(false);
  const [workers, setWorkers] = useState<WorkerDraft[]>(() => [
    {
      id: "w-1",
      agentId: agents[0]?.id ?? "",
      name: "researcher",
      taskBrief: "",
    },
    {
      id: "w-2",
      agentId: agents[1]?.id ?? agents[0]?.id ?? "",
      name: "builder",
      taskBrief: "",
    },
  ]);

  // Board composer state
  const [boardInput, setBoardInput] = useState("");
  const [postingBoard, setPostingBoard] = useState(false);
  const [confirmCancelSwarmId, setConfirmCancelSwarmId] = useState<string | null>(null);

  // External BYOA / AG-UI state
  const [externalAgents, setExternalAgents] = useState<ExternalAgent[]>([]);
  const [loadingExternal, setLoadingExternal] = useState(false);
  const [extName, setExtName] = useState("");
  const [extRole, setExtRole] = useState("External Agent");
  const [extProtocol, setExtProtocol] = useState<"ag-ui" | "http-json">("ag-ui");
  const [extEndpointUrl, setExtEndpointUrl] = useState("");
  const [extAuthToken, setExtAuthToken] = useState("");
  const [creatingExt, setCreatingExt] = useState(false);
  const [invokePrompts, setInvokePrompts] = useState<Record<string, string>>({});
  const [invokeResults, setInvokeResults] = useState<Record<string, InvokeExternalAgentResult>>({});
  const [invokingId, setInvokingId] = useState<string | null>(null);

  useEffect(() => {
    if (!coordinatorAgentId && agents[0]) {
      setCoordinatorAgentId(agents[0].id);
    }
  }, [agents, coordinatorAgentId]);

  const loadSwarms = useCallback(async () => {
    setLoadingSwarms(true);
    try {
      const list = await window.sapbot.listSwarmSessions(30);
      setSwarms(list);
      const first = list[0];
      if (first && !selectedSwarmId) {
        setSelectedSwarmId(first.id);
      }
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSwarms(false);
    }
  }, [onFlash, selectedSwarmId]);

  const loadDetail = useCallback(
    async (id: string) => {
      try {
        const detail = await window.sapbot.getSwarmDetail(id);
        setSelectedDetail(detail);
      } catch (err) {
        onFlash(err instanceof Error ? err.message : String(err));
      }
    },
    [onFlash],
  );

  const loadExternalAgents = useCallback(async () => {
    setLoadingExternal(true);
    try {
      const list = await window.sapbot.listExternalAgents();
      setExternalAgents(list);
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingExternal(false);
    }
  }, [onFlash]);

  useEffect(() => {
    if (subView === "swarms") {
      void loadSwarms();
    } else {
      void loadExternalAgents();
    }
  }, [subView, loadSwarms, loadExternalAgents]);

  useEffect(() => {
    if (!selectedSwarmId) {
      setSelectedDetail(null);
      return;
    }
    void loadDetail(selectedSwarmId);
  }, [selectedSwarmId, loadDetail]);

  // Poll active swarm every 3s while running
  useEffect(() => {
    if (subView !== "swarms" || !selectedSwarmId || !selectedDetail || selectedDetail.status !== "running") {
      return;
    }
    const timer = window.setInterval(() => {
      void loadDetail(selectedSwarmId);
      void loadSwarms();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [subView, selectedSwarmId, selectedDetail, loadDetail, loadSwarms]);

  const handleLaunchSwarm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!coordinatorAgentId || !title.trim() || !goal.trim()) {
      onFlash(t("Fill in title, goal, and coordinator agent.", "Lengkapi judul, tujuan, dan koordinator."));
      return;
    }
    const validWorkers = workers.filter((w) => w.agentId && w.name.trim() && w.taskBrief.trim());
    if (validWorkers.length === 0) {
      onFlash(t("Add at least one worker with a task brief.", "Tambahkan minimal satu worker dengan tugas."));
      return;
    }
    setLaunching(true);
    try {
      const created = await window.sapbot.launchSwarm(
        {
          title: title.trim(),
          goal: goal.trim(),
          coordinatorAgentId,
          workers: validWorkers.map((w) => ({
            agentId: w.agentId,
            name: w.name.trim(),
            taskBrief: w.taskBrief.trim(),
            workspaceMode: useWorktrees ? "worktree" : "inherit",
          })),
        },
        false,
      );
      setShowLaunchForm(false);
      setTitle("");
      setGoal("");
      setSelectedSwarmId(created.id);
      setSelectedDetail(created);
      onFlash(t("Swarm launched in parallel.", "Swarm dijalankan secara paralel."));
      await loadSwarms();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handlePostBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSwarmId || !boardInput.trim() || postingBoard) return;
    setPostingBoard(true);
    try {
      await window.sapbot.postSwarmBoardMessage(selectedSwarmId, "Owner", boardInput.trim());
      setBoardInput("");
      await loadDetail(selectedSwarmId);
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setPostingBoard(false);
    }
  };

  const handleCancelSwarm = async (swarmId: string) => {
    try {
      await window.sapbot.cancelSwarm(swarmId);
      onFlash(t("Swarm cancelled.", "Swarm dibatalkan."));
      await loadDetail(swarmId);
      await loadSwarms();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateExternalAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extName.trim() || !extEndpointUrl.trim()) {
      onFlash(t("Name and Endpoint URL are required.", "Nama dan Endpoint URL wajib diisi."));
      return;
    }
    setCreatingExt(true);
    try {
      await window.sapbot.createExternalAgent({
        name: extName.trim(),
        role: extRole.trim() || "External Agent",
        protocol: extProtocol,
        endpointUrl: extEndpointUrl.trim(),
        authToken: extAuthToken.trim() || undefined,
        headers: {},
        capabilities: [],
        enabled: true,
      });
      setExtName("");
      setExtRole("External Agent");
      setExtEndpointUrl("");
      setExtAuthToken("");
      onFlash(t("External agent registered.", "Agen eksternal terdaftar."));
      await loadExternalAgents();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingExt(false);
    }
  };

  const handleDeleteExternal = async (id: string) => {
    try {
      await window.sapbot.deleteExternalAgent(id);
      onFlash(t("External agent removed.", "Agen eksternal dihapus."));
      await loadExternalAgents();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInvokeExternal = async (id: string) => {
    const prompt = (invokePrompts[id] ?? "").trim();
    if (!prompt) return;
    setInvokingId(id);
    try {
      const result = await window.sapbot.invokeExternalAgent(id, prompt);
      setInvokeResults((prev) => ({ ...prev, [id]: result }));
      if (!result.ok && result.error) {
        onFlash(result.error);
      }
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setInvokingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <K3SegmentControl<"swarms" | "external">
          value={subView}
          onChange={setSubView}
          options={[
            {
              id: "swarms",
              label: t("Swarm Missions", "Misi Swarm"),
              icon: <Users className="h-3.5 w-3.5" />,
            },
            {
              id: "external",
              label: t("BYOA / AG-UI Agents", "Agen Eksternal (AG-UI)"),
              icon: <Globe className="h-3.5 w-3.5" />,
            },
          ]}
        />

        {subView === "swarms" ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadSwarms()}
              disabled={loadingSwarms}
              className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingSwarms ? "animate-spin" : ""}`} />
              <span>{t("Refresh", "Muat Ulang")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLaunchForm((v) => !v)}
              className="k3-cta-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("New Swarm", "Swarm Baru")}</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void loadExternalAgents()}
            disabled={loadingExternal}
            className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingExternal ? "animate-spin" : ""}`} />
            <span>{t("Refresh", "Muat Ulang")}</span>
          </button>
        )}
      </div>

      {subView === "swarms" ? (
        <div className="space-y-4">
          {showLaunchForm ? (
            <form onSubmit={handleLaunchSwarm} className="k3-pane space-y-4 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
                  {t("Launch Parallel Agent Swarm", "Jalankan Swarm Agen Paralel")}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowLaunchForm(false)}
                  className="text-xs text-[var(--k3-text-muted)] hover:text-[var(--k3-text-primary)]"
                >
                  {t("Close", "Tutup")}
                </button>
              </div>

              {agents.length === 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                  {t(
                    "Create at least one agent in the sidebar first before launching a Swarm mission.",
                    "Buat minimal satu agen di sidebar terlebih dahulu sebelum meluncurkan misi Swarm.",
                  )}
                </div>
              )}
              <div className="grid gap-3 md:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="text-[var(--k3-text-secondary)]">{t("Mission Title", "Judul Misi")}</span>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t("e.g. Launch Campaign Audit", "cth. Audit Kampanye Produk")}
                    className="k3-input w-full px-3 py-1.5 text-xs"
                  />
                </label>

                <label className="space-y-1 text-xs">
                  <span className="text-[var(--k3-text-secondary)]">
                    {t("Coordinator Agent", "Agen Koordinator")}
                  </span>
                  <select
                    value={coordinatorAgentId}
                    onChange={(e) => setCoordinatorAgentId(e.target.value)}
                    className="k3-input w-full px-3 py-1.5 text-xs"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="text-[var(--k3-text-secondary)]">
                  {t("Shared Mission Goal", "Tujuan Misi Bersama")}
                </span>
                <textarea
                  rows={2}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                  placeholder={t(
                    "Describe the end deliverable the coordinator will synthesize...",
                    "Jelaskan hasil akhir yang akan disintesis oleh koordinator...",
                  )}
                  className="k3-input w-full px-3 py-2 text-xs"
                />
              </label>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--k3-text-secondary)]">
                    {t("Parallel Workers", "Worker Paralel")} ({workers.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setWorkers((prev) => [
                        ...prev,
                        {
                          id: `w-${Date.now()}`,
                          agentId: agents[0]?.id ?? "",
                          name: `worker-${prev.length + 1}`,
                          taskBrief: "",
                        },
                      ])
                    }
                    className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{t("Add Worker", "Tambah Worker")}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {workers.map((w, idx) => (
                    <div
                      key={w.id}
                      className="k3-surface grid gap-2 p-2.5 md:grid-cols-[160px_140px_1fr_auto]"
                    >
                      <select
                        value={w.agentId}
                        onChange={(e) =>
                          setWorkers((prev) =>
                            prev.map((item) =>
                              item.id === w.id ? { ...item, agentId: e.target.value } : item,
                            ),
                          )
                        }
                        className="k3-input px-2 py-1 text-xs"
                      >
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>

                      <input
                        type="text"
                        value={w.name}
                        onChange={(e) =>
                          setWorkers((prev) =>
                            prev.map((item) => (item.id === w.id ? { ...item, name: e.target.value } : item)),
                          )
                        }
                        placeholder={t("Worker label", "Nama worker")}
                        className="k3-input px-2 py-1 text-xs"
                      />

                      <input
                        type="text"
                        value={w.taskBrief}
                        onChange={(e) =>
                          setWorkers((prev) =>
                            prev.map((item) =>
                              item.id === w.id ? { ...item, taskBrief: e.target.value } : item,
                            ),
                          )
                        }
                        placeholder={t(`Task for worker ${idx + 1}...`, `Tugas untuk worker ${idx + 1}...`)}
                        className="k3-input px-2 py-1 text-xs"
                      />

                      <button
                        type="button"
                        disabled={workers.length <= 1}
                        onClick={() => setWorkers((prev) => prev.filter((item) => item.id !== w.id))}
                        className="rounded p-1.5 text-[var(--k3-text-muted)] hover:text-[var(--k3-status-danger)] disabled:opacity-30"
                        title={t("Remove worker", "Hapus worker")}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <K3Checkbox
                  checked={useWorktrees}
                  onChange={setUseWorktrees}
                  label={t(
                    "Isolate each worker in its own Git worktree",
                    "Isolasi tiap worker dalam Git worktree terpisah",
                  )}
                  className="text-xs text-[var(--k3-text-secondary)]"
                />

                <button
                  type="submit"
                  disabled={launching || agents.length === 0}
                  className="k3-cta-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold disabled:opacity-45"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>
                    {launching ? t("Launching...", "Memulai...") : t("Launch Swarm", "Mulai Swarm")}
                  </span>
                </button>
              </div>
            </form>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
            <div className="k3-pane space-y-2 p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--k3-text-muted)]">
                {t("Swarm Sessions", "Sesi Swarm")} ({swarms.length})
              </div>
              {swarms.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--k3-text-muted)]">
                  {t(
                    "No swarms yet. Click New Swarm to run multiple agents in parallel.",
                    "Belum ada sesi swarm. Klik Swarm Baru untuk menjalankan banyak agen secara paralel.",
                  )}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {swarms.map((s) => {
                    const active = s.id === selectedSwarmId;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedSwarmId(s.id)}
                        className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                          active
                            ? "border-[var(--k3-accent)] bg-[var(--k3-accent-soft)]"
                            : "border-transparent bg-[var(--k3-surface-1)] hover:border-[var(--k3-border)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-[var(--k3-text-primary)]">
                            {s.title}
                          </span>
                          <K3StatusDot tone={statusToTone(s.status)} />
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--k3-text-muted)]">
                          <span>{s.status}</span>
                          <span>{new Date(s.createdAt).toLocaleTimeString()}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="k3-pane space-y-4 p-4">
              {!selectedDetail ? (
                <div className="py-10 text-center text-xs text-[var(--k3-text-muted)]">
                  {t(
                    "Select a swarm session to inspect workers and board messages.",
                    "Pilih sesi swarm untuk melihat worker dan papan koordinasi.",
                  )}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--k3-border)] pb-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <K3StatusDot tone={statusToTone(selectedDetail.status)} />
                        <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
                          {selectedDetail.title}
                        </h3>
                        <span className="rounded bg-[var(--k3-surface-2)] px-1.5 py-0.5 text-[10px] font-medium uppercase text-[var(--k3-text-secondary)]">
                          {selectedDetail.status}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--k3-text-secondary)]">{selectedDetail.goal}</p>
                    </div>

                    {selectedDetail.status === "running" &&
                      (confirmCancelSwarmId === selectedDetail.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmCancelSwarmId(null);
                              void handleCancelSwarm(selectedDetail.id);
                            }}
                            className="k3-cta-danger inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
                          >
                            <Square className="h-3 w-3" />
                            <span>{t("Confirm Cancel", "Konfirmasi Batal")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCancelSwarmId(null)}
                            className="k3-cta-secondary px-2.5 py-1.5 text-xs"
                          >
                            {t("Keep", "Lanjut")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCancelSwarmId(selectedDetail.id)}
                          className="k3-cta-danger inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
                        >
                          <Square className="h-3 w-3" />
                          <span>{t("Cancel Swarm", "Batalkan")}</span>
                        </button>
                      ))}
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--k3-text-muted)]">
                      {t("Workers", "Worker")} ({selectedDetail.workers.length})
                    </div>
                    <div className="grid gap-2.5 md:grid-cols-2">
                      {selectedDetail.workers.map((worker) => (
                        <div key={worker.id} className="k3-surface space-y-1.5 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <Bot className="h-3.5 w-3.5 text-[var(--k3-text-secondary)]" />
                              <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                                {worker.name}
                              </span>
                            </div>
                            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--k3-text-secondary)]">
                              <K3StatusDot tone={statusToTone(worker.status)} />
                              {worker.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-[var(--k3-text-secondary)]">{worker.taskBrief}</p>
                          {worker.worktreeBranch ? (
                            <div className="inline-flex items-center gap-1 rounded bg-[var(--k3-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--k3-text-muted)]">
                              <GitBranch className="h-3 w-3" />
                              {worker.worktreeBranch}
                            </div>
                          ) : null}
                          {worker.output ? (
                            <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded bg-[var(--k3-surface-0)] p-2 text-[11px] text-[var(--k3-text-primary)]">
                              {worker.output}
                            </pre>
                          ) : worker.error ? (
                            <p className="text-[11px] text-[var(--k3-status-danger)]">{worker.error}</p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>

                  {selectedDetail.summary ? (
                    <div className="space-y-1.5 rounded-lg border border-[var(--k3-border)] bg-[var(--k3-surface-1)] p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--k3-accent)]">
                        {t("Coordinator Synthesis", "Sintesis Koordinator")}
                      </div>
                      <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap text-xs text-[var(--k3-text-primary)]">
                        {selectedDetail.summary}
                      </pre>
                    </div>
                  ) : null}

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--k3-text-muted)]">
                      {t("Shared Coordination Board", "Papan Koordinasi Bersama")} (
                      {selectedDetail.board.length})
                    </div>
                    <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-[var(--k3-border)] bg-[var(--k3-surface-0)] p-2.5">
                      {selectedDetail.board.map((msg) => (
                        <div
                          key={`${msg.swarmId}-${msg.seq}`}
                          className="space-y-0.5 border-b border-[var(--k3-border)] pb-1.5 last:border-b-0"
                        >
                          <div className="flex items-center justify-between text-[10px] text-[var(--k3-text-muted)]">
                            <span className="font-semibold text-[var(--k3-text-secondary)]">
                              #{msg.seq} · {msg.author}
                            </span>
                            <span>{new Date(msg.createdAt).toLocaleTimeString()}</span>
                          </div>
                          <p className="whitespace-pre-wrap text-xs text-[var(--k3-text-primary)]">
                            {msg.content}
                          </p>
                        </div>
                      ))}
                    </div>

                    <form onSubmit={handlePostBoard} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={boardInput}
                        onChange={(e) => setBoardInput(e.target.value)}
                        placeholder={t(
                          "Post a coordination note to the swarm board...",
                          "Kirim catatan ke papan koordinasi swarm...",
                        )}
                        className="k3-input flex-1 px-3 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={postingBoard || !boardInput.trim()}
                        className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>{t("Post", "Kirim")}</span>
                      </button>
                    </form>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
          <form onSubmit={handleCreateExternalAgent} className="k3-pane space-y-3 p-4">
            <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
              {t("Register External Agent (BYOA / AG-UI)", "Daftar Agen Eksternal (BYOA / AG-UI)")}
            </h3>
            <p className="text-xs text-[var(--k3-text-muted)]">
              {t(
                "Connect LangGraph, CrewAI, AutoGen, or custom HTTP/AG-UI endpoints so SapBot agents can delegate tasks directly to them.",
                "Hubungkan endpoint LangGraph, CrewAI, AutoGen, atau HTTP/AG-UI agar agen SapBot dapat mendelegasikan tugas langsung ke sana.",
              )}
            </p>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--k3-text-secondary)]">{t("Agent Name", "Nama Agen")}</span>
              <input
                type="text"
                value={extName}
                onChange={(e) => setExtName(e.target.value)}
                placeholder="LangGraph Research Agent"
                className="k3-input w-full px-3 py-1.5 text-xs"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--k3-text-secondary)]">{t("Role", "Peran")}</span>
              <input
                type="text"
                value={extRole}
                onChange={(e) => setExtRole(e.target.value)}
                placeholder="External Research Specialist"
                className="k3-input w-full px-3 py-1.5 text-xs"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--k3-text-secondary)]">{t("Protocol", "Protokol")}</span>
              <select
                value={extProtocol}
                onChange={(e) => setExtProtocol(e.target.value as "ag-ui" | "http-json")}
                className="k3-input w-full px-3 py-1.5 text-xs"
              >
                <option value="ag-ui">AG-UI (SSE / JSON)</option>
                <option value="http-json">HTTP JSON Webhook</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--k3-text-secondary)]">{t("Endpoint URL", "URL Endpoint")}</span>
              <input
                type="url"
                value={extEndpointUrl}
                onChange={(e) => setExtEndpointUrl(e.target.value)}
                placeholder="https://agent.example.com/ag-ui"
                className="k3-input w-full px-3 py-1.5 text-xs"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-[var(--k3-text-secondary)]">
                {t("Bearer Token (Vault Encrypted)", "Token Bearer (Terenkripsi Vault)")}
              </span>
              <input
                type="password"
                value={extAuthToken}
                onChange={(e) => setExtAuthToken(e.target.value)}
                placeholder={t("Optional secret token", "Token rahasia opsional")}
                className="k3-input w-full px-3 py-1.5 text-xs"
              />
            </label>

            <button
              type="submit"
              disabled={creatingExt}
              className="k3-cta-primary w-full py-2 text-xs font-semibold"
            >
              {creatingExt
                ? t("Saving...", "Menyimpan...")
                : t("Register External Agent", "Simpan Agen Eksternal")}
            </button>
          </form>

          <div className="k3-pane space-y-3 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--k3-text-muted)]">
              {t("Connected External Agents", "Agen Eksternal Terhubung")} ({externalAgents.length})
            </div>

            {externalAgents.length === 0 ? (
              <p className="py-10 text-center text-xs text-[var(--k3-text-muted)]">
                {t(
                  "No external BYOA / AG-UI agents registered yet.",
                  "Belum ada agen eksternal BYOA / AG-UI.",
                )}
              </p>
            ) : (
              <div className="space-y-3">
                {externalAgents.map((ea) => {
                  const res = invokeResults[ea.id];
                  return (
                    <div key={ea.id} className="k3-surface space-y-2.5 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                              {ea.name}
                            </span>
                            <span className="rounded bg-[var(--k3-surface-2)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--k3-text-secondary)]">
                              {ea.protocol}
                            </span>
                            {ea.hasAuthToken ? (
                              <span className="text-[10px] text-[var(--k3-status-success)]">Vault Auth</span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-[var(--k3-text-muted)]">
                            {ea.endpointUrl}
                          </div>
                          {ea.role ? (
                            <p className="mt-0.5 text-xs text-[var(--k3-text-secondary)]">{ea.role}</p>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleDeleteExternal(ea.id)}
                          className="rounded p-1 text-[var(--k3-text-muted)] hover:text-[var(--k3-status-danger)]"
                          title={t("Delete", "Hapus")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={invokePrompts[ea.id] ?? ""}
                          onChange={(e) => setInvokePrompts((prev) => ({ ...prev, [ea.id]: e.target.value }))}
                          placeholder={t(
                            "Send test prompt to this agent...",
                            "Kirim prompt uji ke agen ini...",
                          )}
                          className="k3-input flex-1 px-2.5 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={invokingId === ea.id || !(invokePrompts[ea.id] ?? "").trim()}
                          onClick={() => void handleInvokeExternal(ea.id)}
                          className="k3-cta-secondary inline-flex items-center gap-1 px-3 py-1 text-xs font-medium"
                        >
                          <Play className="h-3 w-3" />
                          <span>
                            {invokingId === ea.id ? t("Running...", "Berjalan...") : t("Test", "Uji")}
                          </span>
                        </button>
                      </div>

                      {res ? (
                        <div className="rounded bg-[var(--k3-surface-0)] p-2 text-xs">
                          <div className="mb-1 flex items-center justify-between text-[10px] text-[var(--k3-text-muted)]">
                            <span>
                              {res.ok ? "OK" : "ERROR"} · {res.eventsCount} events
                            </span>
                            <span>{res.durationMs}ms</span>
                          </div>
                          <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap text-[11px] text-[var(--k3-text-primary)]">
                            {res.ok ? res.output : (res.error ?? "Invocation failed.")}
                          </pre>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
