import {
  type Agent,
  type Artifact,
  computeIssueCompletionPercent,
  type IssuePriority,
  type IssueSortOrder,
  type IssueStatus,
  type IssueStatusCounts,
  type IssueSummaryStats,
  type Project,
  type ProjectIssue,
  type ProjectIssueComment,
} from "@sapbot/contracts";
import {
  FileText,
  FolderPlus,
  GripVertical,
  KanbanSquare,
  List,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { suggestIssueAutoTriage } from "../../../shared/productivity-helpers.js";
import { useI18n } from "../i18n.js";
import { MotionDialog } from "./MotionPrimitives.js";

export interface ProjectKanbanBoardProps {
  agents: Agent[];
  onOpenAgentChat: (agentId: string) => void;
  onFlash: (msg: string) => void;
}

const COLUMNS: ReadonlyArray<{
  status: IssueStatus;
  labelEn: string;
  labelId: string;
  accentClass: string;
}> = [
  { status: "backlog", labelEn: "Backlog", labelId: "Backlog", accentClass: "text-zinc-300" },
  { status: "in_progress", labelEn: "In Progress", labelId: "Dikerjakan", accentClass: "text-sky-300" },
  { status: "review", labelEn: "Review", labelId: "Review Owner", accentClass: "text-amber-300" },
  { status: "blocked", labelEn: "Blocked", labelId: "Terhambat", accentClass: "text-rose-300" },
  { status: "done", labelEn: "Done", labelId: "Selesai", accentClass: "text-emerald-300" },
];

const PRIORITY_BADGE: Record<IssuePriority, string> = {
  urgent: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  high: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  medium: "border-sky-500/35 bg-sky-500/10 text-sky-300",
  low: "border-zinc-500/30 bg-zinc-500/10 text-zinc-400",
};

const DESKTOP_KANBAN_PAGE_SIZE = 100;

function deriveDesktopIssueStats(list: readonly ProjectIssue[]): IssueSummaryStats {
  const byStatus: IssueStatusCounts = { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 };
  for (const issue of list) {
    byStatus[issue.status] += 1;
  }
  const total = list.length;
  const done = byStatus.done;
  return {
    total,
    open: Math.max(0, total - done),
    done,
    completionPercent: computeIssueCompletionPercent(done, total),
    byStatus,
  };
}

function mergeIssuesById(
  existing: readonly ProjectIssue[],
  incoming: readonly ProjectIssue[],
): ProjectIssue[] {
  const seen = new Set<string>();
  const merged: ProjectIssue[] = [];
  for (const item of existing) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

export function ProjectKanbanBoard({
  agents,
  onOpenAgentChat,
  onFlash,
}: ProjectKanbanBoardProps): React.JSX.Element {
  const onFlashRef = useRef(onFlash);
  onFlashRef.current = onFlash;
  const { t } = useI18n();
  const [projects, setProjects] = useState<Project[]>([]);
  const [issues, setIssues] = useState<ProjectIssue[]>([]);
  const [issueStats, setIssueStats] = useState<IssueSummaryStats | null>(null);
  const [hasMoreIssues, setHasMoreIssues] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<"kanban" | "list">("kanban");
  const [selectedProjectId, setSelectedProjectId] = useState<string>("all");
  const [filterAgentId, setFilterAgentId] = useState<string>("all");
  const [filterPriority, setFilterPriority] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortOrder, setSortOrder] = useState<IssueSortOrder>("priority_desc");
  const loadSeqRef = useRef(0);

  // Quick Create Project
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectDesc, setNewProjectDesc] = useState("");
  const [newProjectBudget, setNewProjectBudget] = useState("0");

  // Quick Create Issue
  const [newIssueOpen, setNewIssueOpen] = useState(false);
  const [newIssueTitle, setNewIssueTitle] = useState("");
  const [newIssueDesc, setNewIssueDesc] = useState("");
  const [newIssueCriteria, setNewIssueCriteria] = useState("");
  const [newIssuePriority, setNewIssuePriority] = useState<IssuePriority>("medium");
  const [newIssueAssignee, setNewIssueAssignee] = useState<string>("");

  // Active Issue Detail Modal + Drag-and-Drop
  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  const [comments, setComments] = useState<ProjectIssueComment[]>([]);
  const [linkedArtifacts, setLinkedArtifacts] = useState<Artifact[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [confirmDeleteIssueId, setConfirmDeleteIssueId] = useState<string | null>(null);
  const [dispatchBusyId, setDispatchBusyId] = useState<string | null>(null);
  const [draggingIssueId, setDraggingIssueId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<IssueStatus | null>(null);
  const [editingIssue, setEditingIssue] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editCriteria, setEditCriteria] = useState("");
  const [savingIssueEdit, setSavingIssueEdit] = useState(false);

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const buildFilter = useCallback(
    (overrides?: { cursor?: string; offset?: number; limit?: number }) => ({
      ...(selectedProjectId !== "all" ? { projectId: selectedProjectId } : {}),
      ...(filterAgentId === "unassigned"
        ? { unassigned: true }
        : filterAgentId !== "all"
          ? { assigneeAgentId: filterAgentId }
          : {}),
      ...(filterPriority !== "all" ? { priority: filterPriority as IssuePriority } : {}),
      ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
      sort: sortOrder,
      limit: overrides?.limit ?? DESKTOP_KANBAN_PAGE_SIZE,
      ...(overrides?.cursor ? { cursor: overrides.cursor } : {}),
      ...(overrides?.offset !== undefined && overrides.offset > 0 ? { offset: overrides.offset } : {}),
    }),
    [selectedProjectId, filterAgentId, filterPriority, searchQuery, sortOrder],
  );

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadingMore(false);
    try {
      const filter = buildFilter();
      const [projList, page] = await Promise.all([
        window.sapbot.listProjects(),
        typeof window.sapbot.listIssuesPage === "function"
          ? window.sapbot.listIssuesPage(filter)
          : window.sapbot.listIssues(filter).then((list) => {
              const stats = deriveDesktopIssueStats(list);
              return {
                issues: list,
                total: stats.total,
                loaded: list.length,
                offset: 0,
                limit: filter.limit,
                hasMore: false,
                nextOffset: null,
                nextCursor: null,
                stats,
              };
            }),
      ]);
      if (seq !== loadSeqRef.current) return;
      setProjects(projList);
      setIssues(page.issues);
      setIssueStats(page.stats);
      setHasMoreIssues(page.hasMore);
      setNextCursor(page.nextCursor);
      setNextOffset(page.nextOffset);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      onFlashRef.current(
        err instanceof Error ? err.message : t("Failed to load board.", "Gagal memuat papan tugas."),
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [buildFilter, t]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMoreIssues || typeof window.sapbot.listIssuesPage !== "function") return;
    const seq = loadSeqRef.current;
    setLoadingMore(true);
    try {
      const page = await window.sapbot.listIssuesPage(
        buildFilter({
          cursor: nextCursor ?? undefined,
          offset: nextCursor ? undefined : (nextOffset ?? issues.length),
        }),
      );
      if (seq !== loadSeqRef.current) return;
      setIssues((prev) => mergeIssuesById(prev, page.issues));
      setIssueStats(page.stats);
      setHasMoreIssues(page.hasMore && page.issues.length > 0);
      setNextCursor(page.nextCursor);
      setNextOffset(page.nextOffset);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      onFlashRef.current(
        err instanceof Error ? err.message : t("Failed to load more issues.", "Gagal memuat tiket lainnya."),
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingMore(false);
      }
    }
  }, [buildFilter, hasMoreIssues, issues.length, loadingMore, nextCursor, nextOffset, t]);

  useEffect(() => {
    void loadData();
    const unsub = window.sapbot.onStreamEvent((ev) => {
      if (ev.type === "project.updated") {
        setProjects((prev) => {
          const exists = prev.some((p) => p.id === ev.project.id);
          return exists ? prev.map((p) => (p.id === ev.project.id ? ev.project : p)) : [ev.project, ...prev];
        });
      } else if (ev.type === "issue.updated") {
        setIssues((prev) => {
          const exists = prev.some((i) => i.id === ev.issue.id);
          return exists ? prev.map((i) => (i.id === ev.issue.id ? ev.issue : i)) : [ev.issue, ...prev];
        });
      }
    });
    return unsub;
  }, [loadData]);

  const activeIssue = useMemo(
    () => (activeIssueId ? (issues.find((i) => i.id === activeIssueId) ?? null) : null),
    [activeIssueId, issues],
  );

  useEffect(() => {
    if (!activeIssueId || !activeIssue) {
      setComments([]);
      setLinkedArtifacts([]);
      return;
    }
    let cancelled = false;
    void window.sapbot
      .listIssueComments(activeIssueId)
      .then((list) => {
        if (!cancelled) setComments(list);
      })
      .catch(() => {});
    const filter = activeIssue.projectId
      ? { projectId: activeIssue.projectId, limit: 8 }
      : activeIssue.assigneeAgentId
        ? { agentId: activeIssue.assigneeAgentId, limit: 8 }
        : { limit: 6 };
    void window.sapbot
      .listArtifacts(filter)
      .then((list) => {
        if (!cancelled) setLinkedArtifacts(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeIssueId, activeIssue?.projectId, activeIssue?.assigneeAgentId]);

  const filteredIssues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return issues.filter((issue) => {
      if (selectedProjectId !== "all" && issue.projectId !== selectedProjectId) return false;
      if (filterAgentId === "unassigned" && issue.assigneeAgentId !== null) return false;
      if (
        filterAgentId !== "all" &&
        filterAgentId !== "unassigned" &&
        issue.assigneeAgentId !== filterAgentId
      ) {
        return false;
      }
      if (filterPriority !== "all" && issue.priority !== filterPriority) return false;
      if (q && !`${issue.title} ${issue.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [issues, selectedProjectId, filterAgentId, filterPriority, searchQuery]);

  const effectiveStats = useMemo(
    () => issueStats ?? deriveDesktopIssueStats(filteredIssues),
    [issueStats, filteredIssues],
  );

  const handleCreateProject = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    try {
      const created = await window.sapbot.createProject({
        name: newProjectName.trim(),
        description: newProjectDesc.trim(),
        status: "active",
        budgetUsd: Math.max(0, Number(newProjectBudget) || 0),
      });
      setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      setSelectedProjectId(created.id);
      setNewProjectName("");
      setNewProjectDesc("");
      setNewProjectBudget("0");
      setNewProjectOpen(false);
      onFlash(t(`Project "${created.name}" created.`, `Proyek "${created.name}" dibuat.`));
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateIssue = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!newIssueTitle.trim()) return;
    try {
      const created = await window.sapbot.createIssue({
        title: newIssueTitle.trim(),
        description: newIssueDesc.trim(),
        acceptanceCriteria: newIssueCriteria.trim(),
        projectId: selectedProjectId !== "all" ? selectedProjectId : null,
        status: "backlog",
        priority: newIssuePriority,
        assigneeAgentId: newIssueAssignee || null,
        estimatedCostUsd: 0,
      });
      setIssues((prev) => [created, ...prev.filter((i) => i.id !== created.id)]);
      setNewIssueTitle("");
      setNewIssueDesc("");
      setNewIssueCriteria("");
      setNewIssuePriority("medium");
      setNewIssueAssignee("");
      setNewIssueOpen(false);
      onFlash(t("Issue added to board.", "Tiket ditambahkan ke papan."));
      void loadData();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpdateIssue = async (
    issueId: string,
    patch: {
      title?: string;
      description?: string;
      acceptanceCriteria?: string;
      status?: IssueStatus;
      priority?: IssuePriority;
      assigneeAgentId?: string | null;
    },
  ): Promise<boolean> => {
    try {
      const updated = await window.sapbot.updateIssue({ id: issueId, ...patch });
      if (!updated) {
        onFlash(t("This issue is no longer available.", "Tiket ini sudah tidak tersedia."));
        return false;
      }
      setIssues((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      void loadData();
      return true;
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  const handleStartEditIssue = (issue: ProjectIssue): void => {
    setEditTitle(issue.title);
    setEditDesc(issue.description ?? "");
    setEditCriteria(issue.acceptanceCriteria ?? "");
    setEditingIssue(true);
  };

  const handleSaveIssueEdit = async (): Promise<void> => {
    if (!activeIssue || !editTitle.trim()) return;
    setSavingIssueEdit(true);
    try {
      const saved = await handleUpdateIssue(activeIssue.id, {
        title: editTitle.trim(),
        description: editDesc.trim(),
        acceptanceCriteria: editCriteria.trim(),
      });
      if (!saved) return;
      setEditingIssue(false);
      onFlash(t("Issue updated.", "Tiket diperbarui."));
    } finally {
      setSavingIssueEdit(false);
    }
  };

  const handleRunIssueWithAgent = async (issue: ProjectIssue): Promise<void> => {
    const targetId = issue.assigneeAgentId ?? agents[0]?.id;
    if (!targetId) {
      onFlash(t("Assign an agent first.", "Pilih agen penanggung jawab dulu."));
      return;
    }
    setDispatchBusyId(issue.id);
    try {
      const updated = await window.sapbot.updateIssue({
        id: issue.id,
        status: "in_progress",
        assigneeAgentId: targetId,
      });
      if (updated) {
        setIssues((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      }
      const prompt = [
        t(
          `Please work on the following Kanban issue (Issue ID: \`${issue.id}\`):`,
          `Tolong kerjakan tiket Kanban berikut (Issue ID: \`${issue.id}\`):`,
        ),
        `**${issue.title}** (${t("Priority", "Prioritas")}: ${issue.priority})`,
        issue.description ? `\n### ${t("Description", "Deskripsi")}\n${issue.description}` : "",
        issue.acceptanceCriteria ? `\n### Kriteria Selesai\n${issue.acceptanceCriteria}` : "",
        `\nPerbarui status tiket lewat \`update_issue\` (pindahkan ke \`review\` atau \`done\`) dan tambahkan catatan hasil kerja saat selesai.`,
      ]
        .filter(Boolean)
        .join("\n");
      await window.sapbot.sendMessage({ agentId: targetId, prompt, attachmentPaths: [] });
      onFlash(t("Issue dispatched to assigned agent!", "Tiket dikirim ke agen penanggung jawab!"));
      onOpenAgentChat(targetId);
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    } finally {
      setDispatchBusyId(null);
    }
  };

  const handleAddComment = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!activeIssue || !commentDraft.trim()) return;
    try {
      const added = await window.sapbot.addIssueComment({
        issueId: activeIssue.id,
        author: "Owner",
        body: commentDraft.trim(),
      });
      setComments((prev) => [...prev, added]);
      setCommentDraft("");
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteIssue = async (id: string): Promise<void> => {
    try {
      await window.sapbot.deleteIssue(id);
      setIssues((prev) => prev.filter((i) => i.id !== id));
      setConfirmDeleteIssueId(null);
      if (activeIssueId === id) setActiveIssueId(null);
      onFlash(t("Issue deleted.", "Tiket dihapus."));
      void loadData();
    } catch (err) {
      onFlash(err instanceof Error ? err.message : String(err));
    }
  };

  const activeSubtasks = useMemo(
    () => (activeIssue ? issues.filter((i) => i.parentIssueId === activeIssue.id) : []),
    [activeIssue, issues],
  );

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("Filter by project", "Filter berdasarkan proyek")}
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="k3-input px-2.5 py-1.5 text-xs"
          >
            <option value="all">
              {t(`All Projects (${projects.length})`, `Semua Proyek (${projects.length})`)}
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label={t("Filter by agent", "Filter berdasarkan agen")}
            value={filterAgentId}
            onChange={(e) => setFilterAgentId(e.target.value)}
            className="k3-input px-2.5 py-1.5 text-xs"
          >
            <option value="all">{t("All Agents", "Semua Agen")}</option>
            <option value="unassigned">{t("Unassigned", "Belum Ditugaskan")}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            aria-label={t("Filter by priority", "Filter berdasarkan prioritas")}
            value={filterPriority}
            onChange={(e) => setFilterPriority(e.target.value)}
            className="k3-input px-2.5 py-1.5 text-xs"
          >
            <option value="all">{t("All Priorities", "Semua Prioritas")}</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <input
            type="search"
            aria-label={t("Search issues", "Cari tiket")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("Search issues...", "Cari tiket...")}
            className="k3-input w-40 px-2.5 py-1.5 text-xs"
          />

          <select
            aria-label={t("Sort issues", "Urutkan tiket")}
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as IssueSortOrder)}
            className="k3-input px-2.5 py-1.5 text-xs"
          >
            <option value="priority_desc">{t("Sort: Priority", "Urut: Prioritas")}</option>
            <option value="open_first">{t("Sort: Open first", "Urut: Terbuka dulu")}</option>
            <option value="updated_desc">{t("Sort: Updated", "Urut: Terbaru diubah")}</option>
            <option value="created_desc">{t("Sort: Newest", "Urut: Terbaru dibuat")}</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-surface-1)] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("kanban")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                viewMode === "kanban"
                  ? "bg-[var(--k3-surface-2)] text-[var(--k3-text-primary)]"
                  : "text-[var(--k3-text-tertiary)]"
              }`}
            >
              <KanbanSquare className="h-3.5 w-3.5" />
              <span>Kanban</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                viewMode === "list"
                  ? "bg-[var(--k3-surface-2)] text-[var(--k3-text-primary)]"
                  : "text-[var(--k3-text-tertiary)]"
              }`}
            >
              <List className="h-3.5 w-3.5" />
              <span>{t("List", "Daftar")}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setNewProjectOpen((p) => !p);
              setNewIssueOpen(false);
            }}
            className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>{t("New Project", "Proyek Baru")}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNewIssueOpen((p) => !p);
              setNewProjectOpen(false);
            }}
            className="k3-cta-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t("New Issue", "Tiket Baru")}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            aria-label={t("Refresh board", "Segarkan papan")}
            className="k3-cta-secondary p-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Inline New Project Form */}
      {newProjectOpen && (
        <form onSubmit={(e) => void handleCreateProject(e)} className="k3-pane space-y-3 rounded-2xl p-4">
          <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
            {t("Create Project", "Buat Proyek Baru")}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder={t(
                "Project name (e.g. Affiliate Batch #2)",
                "Nama proyek (mis. Affiliate Batch #2)",
              )}
              className="k3-input px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              value={newProjectDesc}
              onChange={(e) => setNewProjectDesc(e.target.value)}
              placeholder={t("Short goal / description", "Tujuan singkat / deskripsi")}
              className="k3-input px-3 py-1.5 text-xs"
            />
            <input
              type="number"
              min={0}
              step="0.5"
              value={newProjectBudget}
              onChange={(e) => setNewProjectBudget(e.target.value)}
              placeholder={t("Budget USD (optional)", "Anggaran USD (opsional)")}
              className="k3-input px-3 py-1.5 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNewProjectOpen(false)}
              className="k3-cta-secondary px-3 py-1 text-xs"
            >
              {t("Cancel", "Batal")}
            </button>
            <button
              type="submit"
              disabled={!newProjectName.trim()}
              className="k3-cta-primary px-3.5 py-1 text-xs disabled:opacity-50"
            >
              {t("Create Project", "Buat Proyek")}
            </button>
          </div>
        </form>
      )}

      {/* Inline New Issue Form */}
      {newIssueOpen && (
        <form onSubmit={(e) => void handleCreateIssue(e)} className="k3-pane space-y-3 rounded-2xl p-4">
          <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
            {t("Create Tracked Issue", "Buat Tiket Tugas Baru")}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={newIssueTitle}
              onChange={(e) => setNewIssueTitle(e.target.value)}
              placeholder={t("Issue title...", "Judul tiket...")}
              className="k3-input sm:col-span-1 px-3 py-1.5 text-xs"
            />
            <select
              value={newIssuePriority}
              onChange={(e) => setNewIssuePriority(e.target.value as IssuePriority)}
              className="k3-input px-3 py-1.5 text-xs"
            >
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            <select
              value={newIssueAssignee}
              onChange={(e) => setNewIssueAssignee(e.target.value)}
              className="k3-input px-3 py-1.5 text-xs"
            >
              <option value="">{t("Unassigned", "Belum ditugaskan")}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <textarea
            rows={2}
            value={newIssueDesc}
            onChange={(e) => setNewIssueDesc(e.target.value)}
            placeholder={t("Description & context...", "Deskripsi & konteks...")}
            className="k3-input w-full px-3 py-1.5 text-xs"
          />
          <input
            type="text"
            value={newIssueCriteria}
            onChange={(e) => setNewIssueCriteria(e.target.value)}
            placeholder={t("Acceptance criteria (definition of done)...", "Kriteria selesai (opsional)...")}
            className="k3-input w-full px-3 py-1.5 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNewIssueOpen(false)}
              className="k3-cta-secondary px-3 py-1 text-xs"
            >
              {t("Cancel", "Batal")}
            </button>
            <button
              type="submit"
              disabled={!newIssueTitle.trim()}
              className="k3-cta-primary px-3.5 py-1 text-xs disabled:opacity-50"
            >
              {t("Add Issue", "Tambah Tiket")}
            </button>
          </div>
        </form>
      )}

      {/* Accurate dataset summary & pagination bar */}
      <div className="k3-pane flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px] text-[var(--k3-text-secondary)]">
        <span className="font-mono">
          {t(
            `Showing ${filteredIssues.length} of ${Math.max(filteredIssues.length, effectiveStats.total)} tasks · ${effectiveStats.open} open · ${effectiveStats.completionPercent}% done`,
            `Menampilkan ${filteredIssues.length} dari ${Math.max(filteredIssues.length, effectiveStats.total)} tugas · ${effectiveStats.open} terbuka · ${effectiveStats.completionPercent}% selesai`,
          )}
        </span>
        {hasMoreIssues && (
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void handleLoadMore()}
            className="k3-cta-secondary px-2.5 py-1 text-[11px] disabled:opacity-50"
          >
            {loadingMore
              ? t("Loading...", "Memuat...")
              : t(
                  `Load more (${Math.max(0, effectiveStats.total - filteredIssues.length)} remaining)`,
                  `Muat lagi (${Math.max(0, effectiveStats.total - filteredIssues.length)} tersisa)`,
                )}
          </button>
        )}
      </div>

      {/* Board / List */}
      {viewMode === "kanban" ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {COLUMNS.map((col) => {
            const colIssues = filteredIssues.filter((i) => i.status === col.status);
            const serverColTotal = effectiveStats.byStatus[col.status];
            const colCountLabel =
              hasMoreIssues && serverColTotal > colIssues.length
                ? `${colIssues.length}/${serverColTotal}`
                : String(Math.max(colIssues.length, serverColTotal));
            const isDropTarget = dragOverStatus === col.status;
            return (
              <section
                key={col.status}
                aria-label={t(`${col.labelEn} column`, `Kolom ${col.labelId}`)}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOverStatus !== col.status) setDragOverStatus(col.status);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDragOverStatus((curr) => (curr === col.status ? null : curr));
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const droppedId = e.dataTransfer.getData("text/plain") || draggingIssueId;
                  setDragOverStatus(null);
                  setDraggingIssueId(null);
                  if (!droppedId) return;
                  const existing = issues.find((i) => i.id === droppedId);
                  if (existing && existing.status !== col.status) {
                    void handleUpdateIssue(droppedId, { status: col.status });
                  }
                }}
                className={`k3-pane flex min-h-[320px] flex-col rounded-2xl p-3 transition ${
                  isDropTarget ? "ring-2 ring-sky-400/70 bg-sky-500/5" : ""
                }`}
              >
                <div className="mb-2.5 flex items-center justify-between px-1">
                  <span className={`text-xs font-semibold ${col.accentClass}`}>
                    {t(col.labelEn, col.labelId)}
                  </span>
                  <span className="rounded-full bg-[var(--k3-surface-2)] px-2 py-0.5 font-mono text-[10px] text-[var(--k3-text-secondary)]">
                    {colCountLabel}
                  </span>
                </div>
                <div className="flex-1 space-y-2 overflow-y-auto">
                  {colIssues.length === 0 ? (
                    <div
                      className={`rounded-xl border border-dashed p-3 text-center text-[11px] ${
                        isDropTarget
                          ? "border-sky-400/70 text-sky-300"
                          : "border-[var(--k3-border-subtle)] text-[var(--k3-text-tertiary)]"
                      }`}
                    >
                      {isDropTarget ? t("Drop issue here", "Lepas tiket di sini") : t("Empty", "Kosong")}
                    </div>
                  ) : (
                    colIssues.map((issue) => {
                      const assignee = issue.assigneeAgentId ? agentById.get(issue.assigneeAgentId) : null;
                      const isDragging = draggingIssueId === issue.id;
                      return (
                        <article
                          key={issue.id}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData("text/plain", issue.id);
                            e.dataTransfer.effectAllowed = "move";
                            setDraggingIssueId(issue.id);
                          }}
                          onDragEnd={() => {
                            setDraggingIssueId(null);
                            setDragOverStatus(null);
                          }}
                          className={`k3-surface cursor-grab space-y-2 rounded-xl border border-[var(--k3-border-subtle)] p-3 transition hover:border-[var(--k3-border-strong)] active:cursor-grabbing ${
                            isDragging ? "opacity-50 ring-1 ring-sky-400/50" : ""
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-1">
                              <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)] opacity-60" />
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingIssue(false);
                                  setActiveIssueId(issue.id);
                                }}
                                className="line-clamp-2 text-left text-xs font-semibold text-[var(--k3-text-primary)] hover:underline"
                              >
                                {issue.title}
                              </button>
                            </div>
                            <span
                              className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9.5px] uppercase ${PRIORITY_BADGE[issue.priority]}`}
                            >
                              {issue.priority}
                            </span>
                          </div>
                          {issue.description && (
                            <p className="line-clamp-2 text-[11px] text-[var(--k3-text-secondary)]">
                              {issue.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 text-[10px] text-[var(--k3-text-tertiary)]">
                            <span className="truncate font-medium text-[var(--k3-text-secondary)]">
                              {assignee ? assignee.name : t("Unassigned", "Belum ditugaskan")}
                            </span>
                            {issue.commentsCount > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <MessageSquare className="h-3 w-3" />
                                {issue.commentsCount}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-1.5 border-t border-[var(--k3-border-subtle)] pt-2">
                            <select
                              aria-label={t(`Move status for ${issue.title}`, `Ubah status ${issue.title}`)}
                              value={issue.status}
                              onChange={(e) =>
                                void handleUpdateIssue(issue.id, { status: e.target.value as IssueStatus })
                              }
                              className="k3-input max-w-[115px] px-1.5 py-0.5 text-[10px]"
                            >
                              {COLUMNS.map((c) => (
                                <option key={c.status} value={c.status}>
                                  {t(c.labelEn, c.labelId)}
                                </option>
                              ))}
                            </select>
                            {issue.status !== "done" && (
                              <button
                                type="button"
                                disabled={dispatchBusyId === issue.id}
                                onClick={() => void handleRunIssueWithAgent(issue)}
                                title={t("Dispatch & Run with Assigned Agent", "Jalankan dengan Agen")}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                              >
                                <Play className="h-2.5 w-2.5" />
                                <span>{t("Run", "Jalan")}</span>
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="k3-pane divide-y divide-[var(--k3-border-subtle)] rounded-2xl">
          {filteredIssues.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--k3-text-tertiary)]">
              {t("No issues match your filters.", "Tidak ada tiket yang cocok dengan filter.")}
            </div>
          ) : (
            filteredIssues.map((issue) => {
              const assignee = issue.assigneeAgentId ? agentById.get(issue.assigneeAgentId) : null;
              return (
                <div
                  key={issue.id}
                  className="k3-row-hover flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setActiveIssueId(issue.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate font-semibold text-[var(--k3-text-primary)]">{issue.title}</div>
                    <div className="truncate text-[11px] text-[var(--k3-text-tertiary)]">
                      {assignee ? assignee.name : t("Unassigned", "Belum ditugaskan")} · {issue.createdBy}
                    </div>
                  </button>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${PRIORITY_BADGE[issue.priority]}`}
                    >
                      {issue.priority}
                    </span>
                    <select
                      value={issue.status}
                      onChange={(e) =>
                        void handleUpdateIssue(issue.id, { status: e.target.value as IssueStatus })
                      }
                      className="k3-input px-2 py-1 text-[11px]"
                    >
                      {COLUMNS.map((c) => (
                        <option key={c.status} value={c.status}>
                          {t(c.labelEn, c.labelId)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Issue Detail Modal */}
      <MotionDialog
        open={Boolean(activeIssue)}
        onClose={() => {
          setActiveIssueId(null);
          setEditingIssue(false);
          setConfirmDeleteIssueId(null);
        }}
        panelClassName="w-full max-w-2xl"
        ariaLabel={activeIssue?.title ?? t("Issue Details", "Detail Tiket")}
      >
        {activeIssue && (
          <div className="k3-elevated max-h-[82vh] overflow-y-auto rounded-2xl p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--k3-border-subtle)] pb-3">
              <div className="min-w-0 flex-1">
                <div className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                  ID: {activeIssue.id} · {t("Created by", "Dibuat oleh")} {activeIssue.createdBy}
                </div>
                {editingIssue ? (
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    aria-label={t("Edit issue title", "Ubah judul tiket")}
                    className="k3-input mt-1 w-full px-2.5 py-1.5 text-sm font-semibold"
                  />
                ) : (
                  <h2 className="mt-0.5 text-base font-bold text-[var(--k3-text-primary)]">
                    {activeIssue.title}
                  </h2>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!editingIssue ? (
                  <button
                    type="button"
                    onClick={() => handleStartEditIssue(activeIssue)}
                    className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>{t("Edit", "Edit")}</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={savingIssueEdit || !editTitle.trim()}
                      onClick={() => void handleSaveIssueEdit()}
                      className="k3-cta-primary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{savingIssueEdit ? t("Saving...", "Menyimpan...") : t("Save", "Simpan")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingIssue(false)}
                      className="k3-cta-secondary px-2 py-1.5 text-xs"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditingIssue(false);
                    setActiveIssueId(null);
                  }}
                  className="k3-cta-secondary p-1.5"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-xs">
                <span className="text-[11px] text-[var(--k3-text-tertiary)]">{t("Status", "Status")}</span>
                <select
                  value={activeIssue.status}
                  onChange={(e) =>
                    void handleUpdateIssue(activeIssue.id, { status: e.target.value as IssueStatus })
                  }
                  className="k3-input w-full px-2.5 py-1.5 text-xs"
                >
                  {COLUMNS.map((c) => (
                    <option key={c.status} value={c.status}>
                      {t(c.labelEn, c.labelId)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[11px] text-[var(--k3-text-tertiary)]">
                  {t("Priority", "Prioritas")}
                </span>
                <select
                  value={activeIssue.priority}
                  onChange={(e) =>
                    void handleUpdateIssue(activeIssue.id, { priority: e.target.value as IssuePriority })
                  }
                  className="k3-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="urgent">Urgent</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="text-[11px] text-[var(--k3-text-tertiary)]">
                  {t("Assignee", "Penanggung Jawab")}
                </span>
                <select
                  value={activeIssue.assigneeAgentId ?? ""}
                  onChange={(e) =>
                    void handleUpdateIssue(activeIssue.id, {
                      assigneeAgentId: e.target.value || null,
                    })
                  }
                  className="k3-input w-full px-2.5 py-1.5 text-xs"
                >
                  <option value="">{t("Unassigned", "Belum ditugaskan")}</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {editingIssue ? (
              <div className="mt-4 space-y-3">
                <label className="block space-y-1 text-xs">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                    {t("Description", "Deskripsi")}
                  </span>
                  <textarea
                    rows={4}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    placeholder={t("Issue description...", "Deskripsi tiket...")}
                    className="k3-input w-full rounded-xl p-2.5 text-xs"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                    {t("Acceptance Criteria", "Kriteria Selesai")}
                  </span>
                  <textarea
                    rows={3}
                    value={editCriteria}
                    onChange={(e) => setEditCriteria(e.target.value)}
                    placeholder={t("Acceptance criteria...", "Kriteria selesai...")}
                    className="k3-input w-full rounded-xl p-2.5 text-xs"
                  />
                </label>
              </div>
            ) : (
              <>
                {activeIssue.description && (
                  <div className="mt-4 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                      {t("Description", "Deskripsi")}
                    </div>
                    <div className="whitespace-pre-wrap rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-surface-1)] p-3 text-xs text-[var(--k3-text-primary)]">
                      {activeIssue.description}
                    </div>
                  </div>
                )}

                {activeIssue.acceptanceCriteria && (
                  <div className="mt-3 space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                      {t("Acceptance Criteria", "Kriteria Selesai")}
                    </div>
                    <div className="whitespace-pre-wrap rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-surface-1)] p-3 text-xs text-[var(--k3-text-secondary)]">
                      {activeIssue.acceptanceCriteria}
                    </div>
                  </div>
                )}
              </>
            )}

            {activeSubtasks.length > 0 && (
              <div className="mt-3 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                  {t(`Subtasks (${activeSubtasks.length})`, `Subtugas (${activeSubtasks.length})`)}
                </div>
                <div className="space-y-1">
                  {activeSubtasks.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setActiveIssueId(sub.id)}
                      className="k3-surface k3-row-hover flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs"
                    >
                      <span className="truncate font-medium text-[var(--k3-text-primary)]">{sub.title}</span>
                      <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                        {sub.status}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {linkedArtifacts.length > 0 && (
              <div className="mt-3 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                  {t(
                    `Linked Canvas Artifacts (${linkedArtifacts.length})`,
                    `Artifak Kanvas Terkait (${linkedArtifacts.length})`,
                  )}
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {linkedArtifacts.slice(0, 6).map((art) => {
                    const targetAgentId = art.agentId ?? activeIssue.assigneeAgentId ?? agents[0]?.id;
                    return (
                      <button
                        key={art.id}
                        type="button"
                        onClick={() => {
                          if (targetAgentId) {
                            onOpenAgentChat(targetAgentId);
                          }
                        }}
                        title={t(
                          "Open linked artifact in agent workspace",
                          "Buka artifak terkait di ruang kerja agen",
                        )}
                        className="k3-surface k3-row-hover flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--k3-border-subtle)] px-2.5 py-1.5 text-left text-xs transition"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                          <span className="truncate font-medium text-[var(--k3-text-primary)]">
                            {art.title}
                          </span>
                        </div>
                        <span className="shrink-0 rounded bg-[var(--k3-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                          {art.kind} · v{art.version}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Comments */}
            <div className="mt-4 space-y-2 border-t border-[var(--k3-border-subtle)] pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                {t(`Comments & Updates (${comments.length})`, `Komentar & Progres (${comments.length})`)}
              </div>
              <div className="max-h-48 space-y-1.5 overflow-y-auto">
                {comments.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-surface-1)] px-3 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between text-[10px] text-[var(--k3-text-tertiary)]">
                      <span className="font-semibold text-[var(--k3-text-secondary)]">{c.author}</span>
                      <span>{new Date(c.createdAt).toLocaleString()}</span>
                    </div>
                    <div className="mt-1 whitespace-pre-wrap text-[var(--k3-text-primary)]">{c.body}</div>
                  </div>
                ))}
              </div>
              <form onSubmit={(e) => void handleAddComment(e)} className="flex gap-2">
                <input
                  type="text"
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  placeholder={t(
                    "Add a review note or update...",
                    "Tambahkan catatan review atau progres...",
                  )}
                  className="k3-input min-w-0 flex-1 px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={!commentDraft.trim()}
                  className="k3-cta-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{t("Post", "Kirim")}</span>
                </button>
              </form>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-[var(--k3-border-subtle)] pt-3">
              {confirmDeleteIssueId === activeIssue.id ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleDeleteIssue(activeIssue.id)}
                    className="k3-cta-danger px-3 py-1 text-xs"
                  >
                    {t("Confirm Delete", "Yakin Hapus?")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteIssueId(null)}
                    className="k3-cta-secondary px-2.5 py-1 text-xs"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteIssueId(activeIssue.id)}
                  className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t("Delete Issue", "Hapus Tiket")}</span>
                </button>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const suggestion = suggestIssueAutoTriage(activeIssue, agents);
                    void handleUpdateIssue(activeIssue.id, {
                      priority: suggestion.priority,
                      assigneeAgentId: suggestion.assigneeAgentId,
                    }).then((saved) => {
                      if (!saved) return;
                      onFlash(
                        t(
                          `Auto-Triage applied: ${suggestion.reason}`,
                          `Auto-Triage diterapkan: ${suggestion.reasonId}`,
                        ),
                      );
                    });
                  }}
                  className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  <span>{t("Auto-Triage", "Auto-Triage")}</span>
                </button>
                <button
                  type="button"
                  disabled={dispatchBusyId === activeIssue.id}
                  onClick={() => void handleRunIssueWithAgent(activeIssue)}
                  className="k3-cta-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{t("Run with Assigned Agent", "Jalankan dengan Agen")}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </MotionDialog>
    </div>
  );
}
