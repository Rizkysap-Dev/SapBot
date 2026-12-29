import {
  type Agent,
  type Artifact,
  computeIssueCompletionPercent,
  type DailyBriefConfig,
  type DailyBriefRecord,
  type IssuePriority,
  type IssueStatus,
  type IssueStatusCounts,
  type IssueSummaryStats,
  type KnowledgeRagStatus,
  type KnowledgeSearchHit,
  type Project,
  type ProjectIssue,
  type SwarmSession,
  type SwarmSessionDetail,
} from "@sapbot/contracts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useI18n } from "../../i18n";
import type { HorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import { MobileMarkdown } from "../MobileMarkdown";
import { MotionPressable } from "../MobileMotion";

export type WorkspaceHubSubTab = "brief" | "kanban" | "swarm" | "rag" | "canvas";

export interface WorkspaceHubTabViewProps {
  client: SapBotMobileClient;
  agents: Agent[];
  sessionAdminPin: string;
  palette: HorizonPalette;
  initialSubTab?: WorkspaceHubSubTab;
  filterAgentId?: string | null;
  filterThreadId?: string | null;
}

const ISSUE_STATUSES: IssueStatus[] = ["backlog", "in_progress", "review", "blocked", "done"];
const MOBILE_KANBAN_PAGE_SIZE = 100;

function deriveMobileIssueStats(list: readonly ProjectIssue[]): IssueSummaryStats {
  const byStatus: IssueStatusCounts = { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 };
  for (const item of list) {
    byStatus[item.status] += 1;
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

function mergeMobileIssues(
  existing: readonly ProjectIssue[],
  incoming: readonly ProjectIssue[],
): ProjectIssue[] {
  const seen = new Set<string>();
  const out: ProjectIssue[] = [];
  for (const item of existing) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

function adjustMobileIssueStats(
  prev: IssueSummaryStats | null,
  fromStatus: IssueStatus | null,
  toStatus: IssueStatus | null,
): IssueSummaryStats | null {
  if (!prev) return null;
  const byStatus: IssueStatusCounts = { ...prev.byStatus };
  let total = prev.total;
  if (fromStatus) {
    byStatus[fromStatus] = Math.max(0, byStatus[fromStatus] - 1);
    total = Math.max(0, total - 1);
  }
  if (toStatus) {
    byStatus[toStatus] += 1;
    total += 1;
  }
  const done = Math.min(total, byStatus.done);
  return {
    total,
    open: Math.max(0, total - done),
    done,
    completionPercent: computeIssueCompletionPercent(done, total),
    byStatus,
  };
}

export function WorkspaceHubTabView({
  client,
  agents,
  sessionAdminPin,
  palette,
  initialSubTab = "kanban",
  filterAgentId = null,
  filterThreadId = null,
}: WorkspaceHubTabViewProps) {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const [subTab, setSubTab] = useState<WorkspaceHubSubTab>(initialSubTab);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Daily Brief state
  const [briefs, setBriefs] = useState<DailyBriefRecord[]>([]);
  const [briefConfig, setBriefConfig] = useState<DailyBriefConfig | null>(null);
  const [savingBriefMode, setSavingBriefMode] = useState(false);
  const [selectedBriefId, setSelectedBriefId] = useState<string | null>(null);
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [confirmDeleteBriefId, setConfirmDeleteBriefId] = useState<string | null>(null);

  // Kanban state
  const [projects, setProjects] = useState<Project[]>([]);
  const [issues, setIssues] = useState<ProjectIssue[]>([]);
  const [issueStats, setIssueStats] = useState<IssueSummaryStats | null>(null);
  const [globalIssueTotal, setGlobalIssueTotal] = useState<number | null>(null);
  const [kanbanHasMore, setKanbanHasMore] = useState(false);
  const [kanbanNextCursor, setKanbanNextCursor] = useState<string | null>(null);
  const [kanbanNextOffset, setKanbanNextOffset] = useState<number | null>(null);
  const [loadingMoreIssues, setLoadingMoreIssues] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("all");
  const [newProjectName, setNewProjectName] = useState("");
  const [newIssueTitle, setNewIssueTitle] = useState("");
  const [newIssuePriority, setNewIssuePriority] = useState<IssuePriority>("medium");
  const [editingIssueId, setEditingIssueId] = useState<string | null>(null);
  const [editIssueTitle, setEditIssueTitle] = useState("");
  const [editIssueDesc, setEditIssueDesc] = useState("");
  const [editIssuePriority, setEditIssuePriority] = useState<IssuePriority>("medium");
  const [confirmDeleteIssueId, setConfirmDeleteIssueId] = useState<string | null>(null);

  // Swarm state
  const [swarms, setSwarms] = useState<SwarmSession[]>([]);
  const [selectedSwarm, setSelectedSwarm] = useState<SwarmSessionDetail | null>(null);
  const [swarmTitle, setSwarmTitle] = useState("");
  const [swarmGoal, setSwarmGoal] = useState("");
  const [confirmCancelSwarmId, setConfirmCancelSwarmId] = useState<string | null>(null);

  // RAG state
  const [ragStatus, setRagStatus] = useState<KnowledgeRagStatus | null>(null);
  const [ragQuery, setRagQuery] = useState("");
  const [ragHits, setRagHits] = useState<KnowledgeSearchHit[]>([]);
  const [ragBusy, setRagBusy] = useState(false);

  // Canvas Artifacts state
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [activeArtifact, setActiveArtifact] = useState<Artifact | null>(null);
  const [artifactTitleDraft, setArtifactTitleDraft] = useState("");
  const [artifactContentDraft, setArtifactContentDraft] = useState("");
  const [editingArtifact, setEditingArtifact] = useState(false);

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const canvasSessionRef = useRef(0);
  const loadSeqRef = useRef(0);
  const briefModeSeqRef = useRef(0);
  const issueStatusSeqRef = useRef(new Map<string, number>());
  const swarmDetailSeqRef = useRef(0);
  const ragSearchSeqRef = useRef(0);

  const generatingBriefSessionRef = useRef<number | null>(null);
  const creatingProjectSessionRef = useRef<number | null>(null);
  const creatingIssueSessionRef = useRef<number | null>(null);
  const updatingIssueSessionRef = useRef<number | null>(null);
  const launchingSwarmSessionRef = useRef<number | null>(null);
  const ragBusySessionRef = useRef<number | null>(null);
  const savingArtifactSessionRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      canvasSessionRef.current += 1;
      loadSeqRef.current += 1;
      briefModeSeqRef.current += 1;
      swarmDetailSeqRef.current += 1;
      ragSearchSeqRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    canvasSessionRef.current += 1;
    loadSeqRef.current += 1;
    briefModeSeqRef.current += 1;
    swarmDetailSeqRef.current += 1;
    ragSearchSeqRef.current += 1;
    issueStatusSeqRef.current.clear();
    generatingBriefSessionRef.current = null;
    creatingProjectSessionRef.current = null;
    creatingIssueSessionRef.current = null;
    updatingIssueSessionRef.current = null;
    launchingSwarmSessionRef.current = null;
    ragBusySessionRef.current = null;
    savingArtifactSessionRef.current = null;

    setNotice(null);
    setLoading(false);
    setBriefs([]);
    setBriefConfig(null);
    setSavingBriefMode(false);
    setSelectedBriefId(null);
    setGeneratingBrief(false);
    setConfirmDeleteBriefId(null);
    setProjects([]);
    setIssues([]);
    setIssueStats(null);
    setGlobalIssueTotal(null);
    setKanbanHasMore(false);
    setKanbanNextCursor(null);
    setKanbanNextOffset(null);
    setLoadingMoreIssues(false);
    setSelectedProjectId("all");
    setNewProjectName("");
    setNewIssueTitle("");
    setNewIssuePriority("medium");
    setEditingIssueId(null);
    setEditIssueTitle("");
    setEditIssueDesc("");
    setEditIssuePriority("medium");
    setConfirmDeleteIssueId(null);
    setSwarms([]);
    setSelectedSwarm(null);
    setSwarmTitle("");
    setSwarmGoal("");
    setConfirmCancelSwarmId(null);
    setRagStatus(null);
    setRagQuery("");
    setRagHits([]);
    setRagBusy(false);
    setArtifacts([]);
    setActiveArtifact(null);
    setArtifactTitleDraft("");
    setArtifactContentDraft("");
    setEditingArtifact(false);
  }, [client]);

  useLayoutEffect(() => {
    canvasSessionRef.current += 1;
    savingArtifactSessionRef.current = null;
    setArtifacts([]);
    setActiveArtifact(null);
    setArtifactTitleDraft("");
    setArtifactContentDraft("");
    setEditingArtifact(false);
  }, [client, filterAgentId, filterThreadId]);

  const loadSubTab = useCallback(async () => {
    const hostSession = hostSessionRef.current;
    const canvasSession = canvasSessionRef.current;
    const seq = ++loadSeqRef.current;
    const isCurrent = () =>
      mountedRef.current && hostSessionRef.current === hostSession && loadSeqRef.current === seq;

    setLoading(true);
    setNotice(null);
    try {
      if (subTab === "brief") {
        const res = await client.listDailyBriefs(20);
        if (!isCurrent()) return;
        setBriefs(res.briefs);
        setBriefConfig(res.config);
        setSelectedBriefId((prev) =>
          prev && res.briefs.some((b) => b.id === prev) ? prev : (res.briefs[0]?.id ?? null),
        );
      } else if (subTab === "kanban") {
        const filter = {
          ...(selectedProjectId !== "all" ? { projectId: selectedProjectId } : {}),
          limit: MOBILE_KANBAN_PAGE_SIZE,
        };
        const [projList, page] = await Promise.all([
          client.listProjects(),
          typeof client.listIssuesPage === "function"
            ? client.listIssuesPage(filter)
            : client.listIssues(filter).then((list) => {
                const stats = deriveMobileIssueStats(list);
                return {
                  issues: list,
                  total: stats.total,
                  loaded: list.length,
                  offset: 0,
                  limit: MOBILE_KANBAN_PAGE_SIZE,
                  hasMore: false,
                  nextOffset: null,
                  nextCursor: null,
                  stats,
                };
              }),
        ]);
        if (!isCurrent()) return;
        setProjects(projList);
        setIssues(page.issues);
        setIssueStats(page.stats);
        if (selectedProjectId === "all") {
          setGlobalIssueTotal(page.stats.total);
        }
        setKanbanHasMore(page.hasMore);
        setKanbanNextCursor(page.nextCursor);
        setKanbanNextOffset(page.nextOffset);
        setLoadingMoreIssues(false);
      } else if (subTab === "swarm") {
        const list = await client.listSwarmSessions(20);
        if (!isCurrent()) return;
        setSwarms(list);
        if (list[0]) {
          const detailSeq = ++swarmDetailSeqRef.current;
          const detail = await client.getSwarmDetail(list[0].id);
          if (!isCurrent() || swarmDetailSeqRef.current !== detailSeq) return;
          setSelectedSwarm(detail);
        } else {
          swarmDetailSeqRef.current += 1;
          setSelectedSwarm(null);
        }
      } else if (subTab === "rag") {
        const status = await client.getKnowledgeRagStatus();
        if (!isCurrent()) return;
        setRagStatus(status);
      } else if (subTab === "canvas") {
        const list = await client.listArtifacts({
          ...(filterThreadId
            ? { threadId: filterThreadId }
            : filterAgentId
              ? { agentId: filterAgentId }
              : {}),
          limit: 50,
        });
        if (!isCurrent() || canvasSessionRef.current !== canvasSession) return;
        setArtifacts(list);
        setActiveArtifact((prev) =>
          prev && list.some((a) => a.id === prev.id)
            ? (list.find((a) => a.id === prev.id) ?? null)
            : (list[0] ?? null),
        );
      }
    } catch (err) {
      if (!isCurrent()) return;
      setNotice(
        err instanceof Error ? err.message : tRef.current("Failed to load data.", "Gagal memuat data."),
      );
    } finally {
      if (isCurrent()) {
        setLoading(false);
      }
    }
  }, [client, subTab, selectedProjectId, filterAgentId, filterThreadId]);

  const handleLoadMoreIssues = useCallback(async () => {
    if (loadingMoreIssues || !kanbanHasMore || typeof client.listIssuesPage !== "function") return;
    const hostSession = hostSessionRef.current;
    const seq = loadSeqRef.current;
    const isCurrent = () =>
      mountedRef.current && hostSessionRef.current === hostSession && loadSeqRef.current === seq;
    setLoadingMoreIssues(true);
    try {
      const page = await client.listIssuesPage({
        ...(selectedProjectId !== "all" ? { projectId: selectedProjectId } : {}),
        limit: MOBILE_KANBAN_PAGE_SIZE,
        ...(kanbanNextCursor ? { cursor: kanbanNextCursor } : { offset: kanbanNextOffset ?? issues.length }),
      });
      if (!isCurrent()) return;
      setIssues((prev) => mergeMobileIssues(prev, page.issues));
      setIssueStats(page.stats);
      if (selectedProjectId === "all") {
        setGlobalIssueTotal(page.stats.total);
      }
      setKanbanHasMore(page.hasMore && page.issues.length > 0);
      setKanbanNextCursor(page.nextCursor);
      setKanbanNextOffset(page.nextOffset);
    } catch (err) {
      if (!isCurrent()) return;
      setNotice(
        err instanceof Error
          ? err.message
          : tRef.current("Failed to load more issues.", "Gagal memuat tiket lainnya."),
      );
    } finally {
      if (isCurrent()) {
        setLoadingMoreIssues(false);
      }
    }
  }, [
    client,
    issues.length,
    kanbanHasMore,
    kanbanNextCursor,
    kanbanNextOffset,
    loadingMoreIssues,
    selectedProjectId,
  ]);

  useEffect(() => {
    void loadSubTab();
  }, [loadSubTab]);

  const visibleIssues =
    selectedProjectId === "all" ? issues : issues.filter((i) => i.projectId === selectedProjectId);

  return (
    <View style={styles.root}>
      {/* Sub-tab Pills */}
      <View style={styles.pillBar}>
        {(
          [
            { id: "brief", label: t("Brief", "Brief") },
            { id: "kanban", label: t("Kanban", "Kanban") },
            { id: "swarm", label: t("Swarm", "Swarm") },
            { id: "rag", label: t("RAG", "RAG") },
            { id: "canvas", label: t("Canvas", "Kanvas") },
          ] as const
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <MotionPressable
              key={tab.id}
              haptic="light"
              onPress={() => setSubTab(tab.id)}
              style={[
                styles.subPill,
                {
                  backgroundColor: active ? palette.accent : palette.card,
                  borderColor: active ? palette.accent : palette.border,
                },
              ]}
            >
              <Text style={[styles.subPillText, { color: active ? "#FFFFFF" : palette.textMuted }]}>
                {tab.label}
              </Text>
            </MotionPressable>
          );
        })}
        <MotionPressable haptic="light" onPress={() => void loadSubTab()} style={styles.refreshBtn}>
          <MobileIcon name="refresh-cw" size={14} color={palette.textMuted} />
        </MotionPressable>
      </View>

      {notice ? <Text style={[styles.noticeText, { color: palette.accent }]}>{notice}</Text> : null}

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {loading ? <ActivityIndicator color={palette.accent} style={{ marginVertical: 14 }} /> : null}

        {/* DAILY BRIEF */}
        {subTab === "brief" ? (
          <View style={styles.sectionStack}>
            <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                  {t("Chief-of-Staff Daily Brief", "Ringkasan Harian Chief-of-Staff")}
                </Text>
                <MotionPressable
                  haptic="medium"
                  disabled={generatingBrief}
                  onPress={async () => {
                    const session = hostSessionRef.current;
                    if (generatingBrief || generatingBriefSessionRef.current === session) return;
                    const isCurrent = () => mountedRef.current && hostSessionRef.current === session;
                    generatingBriefSessionRef.current = session;
                    setGeneratingBrief(true);
                    try {
                      const created = await client.generateDailyBrief({
                        kind: "manual",
                        deliver: true,
                        mode: briefConfig?.briefMode ?? "full",
                        requireDailyProof: briefConfig?.requireDailyProof ?? false,
                      });
                      if (!isCurrent()) return;
                      setBriefs((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
                      setSelectedBriefId(created.id);
                      setNotice(tRef.current("Daily Brief generated.", "Daily Brief berhasil dibuat."));
                    } catch (err) {
                      if (!isCurrent()) return;
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : tRef.current("Failed to generate brief.", "Gagal membuat brief."),
                      );
                    } finally {
                      if (generatingBriefSessionRef.current === session) {
                        generatingBriefSessionRef.current = null;
                      }
                      if (isCurrent()) {
                        setGeneratingBrief(false);
                      }
                    }
                  }}
                  style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={[styles.smallBtnText, { color: palette.onAccent }]}>
                    {generatingBrief ? t("Generating...", "Membuat...") : t("Generate Now", "Buat Sekarang")}
                  </Text>
                </MotionPressable>
              </View>
              <View style={styles.chipRow}>
                {(
                  [
                    { id: "full", label: t("Full Brief", "Penuh") },
                    { id: "delta", label: t("Delta (Changes Only)", "Mode Perubahan") },
                  ] as const
                ).map((modeOpt) => {
                  const active = (briefConfig?.briefMode ?? "full") === modeOpt.id;
                  return (
                    <MotionPressable
                      key={modeOpt.id}
                      haptic="light"
                      disabled={savingBriefMode}
                      onPress={async () => {
                        const session = hostSessionRef.current;
                        const modeSeq = ++briefModeSeqRef.current;
                        const isCurrent = () =>
                          mountedRef.current &&
                          hostSessionRef.current === session &&
                          briefModeSeqRef.current === modeSeq;
                        setSavingBriefMode(true);
                        try {
                          const updated = await client.updateDailyBriefConfig(
                            { briefMode: modeOpt.id },
                            sessionAdminPin || undefined,
                          );
                          if (!isCurrent()) return;
                          setBriefConfig(updated);
                          setNotice(
                            modeOpt.id === "delta"
                              ? tRef.current(
                                  "Switched Daily Brief to Delta mode.",
                                  "Daily Brief beralih ke Mode Perubahan.",
                                )
                              : tRef.current(
                                  "Switched Daily Brief to Full mode.",
                                  "Daily Brief beralih ke Mode Penuh.",
                                ),
                          );
                        } catch (err) {
                          if (!isCurrent()) return;
                          setNotice(
                            err instanceof Error
                              ? err.message
                              : tRef.current("Failed to update brief mode.", "Gagal mengubah mode brief."),
                          );
                        } finally {
                          if (isCurrent()) {
                            setSavingBriefMode(false);
                          }
                        }
                      }}
                      style={[
                        styles.filterChip,
                        {
                          borderColor: active ? palette.accent : palette.border,
                          backgroundColor: active ? palette.accentSurface : palette.surface,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: palette.text }]}>{modeOpt.label}</Text>
                    </MotionPressable>
                  );
                })}
              </View>
              {briefs.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipRow}
                >
                  {briefs.slice(0, 12).map((b) => (
                    <MotionPressable
                      key={b.id}
                      haptic="light"
                      onPress={() => {
                        setSelectedBriefId(b.id);
                        setConfirmDeleteBriefId(null);
                      }}
                      style={[
                        styles.filterChip,
                        {
                          borderColor: selectedBriefId === b.id ? palette.accent : palette.border,
                          backgroundColor: selectedBriefId === b.id ? palette.accentSurface : palette.surface,
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: palette.text }]}>
                        {b.dateKey} · {b.kind}
                      </Text>
                    </MotionPressable>
                  ))}
                </ScrollView>
              ) : null}
            </View>

            {(() => {
              const activeBrief = briefs.find((b) => b.id === selectedBriefId) ?? briefs[0] ?? null;
              if (!activeBrief) {
                return (
                  <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                    {t(
                      "No Daily Briefs yet. Tap Generate Now for an instant snapshot.",
                      "Belum ada Daily Brief. Ketuk Buat Sekarang untuk ringkasan instan.",
                    )}
                  </Text>
                );
              }
              const confirming = confirmDeleteBriefId === activeBrief.id;
              return (
                <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
                  <View style={styles.cardHeader}>
                    <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                      {activeBrief.title}
                    </Text>
                    <MotionPressable
                      haptic="warning"
                      onPress={async () => {
                        if (!confirming) {
                          setConfirmDeleteBriefId(activeBrief.id);
                          return;
                        }
                        const session = hostSessionRef.current;
                        const isCurrent = () => mountedRef.current && hostSessionRef.current === session;
                        try {
                          await client.deleteDailyBrief(activeBrief.id, sessionAdminPin || undefined);
                          if (!isCurrent()) return;
                          setConfirmDeleteBriefId(null);
                          setBriefs((prev) => {
                            const next = prev.filter((b) => b.id !== activeBrief.id);
                            setSelectedBriefId(next[0]?.id ?? null);
                            return next;
                          });
                          setNotice(tRef.current("Brief deleted.", "Brief dihapus."));
                        } catch (err) {
                          if (!isCurrent()) return;
                          setNotice(
                            err instanceof Error
                              ? err.message
                              : tRef.current("Delete failed.", "Gagal menghapus."),
                          );
                        }
                      }}
                      style={[
                        styles.smallSecondaryBtn,
                        {
                          borderColor: palette.danger,
                          backgroundColor: confirming ? palette.danger : "transparent",
                        },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: confirming ? "#FFFFFF" : palette.danger }]}>
                        {confirming ? t("Confirm", "Yakin") : t("Delete", "Hapus")}
                      </Text>
                    </MotionPressable>
                  </View>
                  <Text style={[styles.metaText, { color: palette.textMuted }]}>
                    {new Date(activeBrief.createdAt).toLocaleString()} · $
                    {activeBrief.stats.spend24hUsd.toFixed(2)} (24h) · {activeBrief.stats.openIssues}{" "}
                    {t("open issues", "tiket aktif")}
                  </Text>
                  <MobileMarkdown content={activeBrief.markdown} />
                </View>
              );
            })()}
          </View>
        ) : null}

        {/* KANBAN */}
        {subTab === "kanban" ? (
          <View style={styles.sectionStack}>
            <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                {t("Quick Create Project / Issue", "Buat Proyek / Tiket Cepat")}
              </Text>
              <View style={styles.inlineRow}>
                <TextInput
                  value={newProjectName}
                  onChangeText={setNewProjectName}
                  placeholder={t("New project name...", "Nama proyek baru...")}
                  placeholderTextColor={palette.textMuted}
                  style={[styles.input, { flex: 1, color: palette.text, borderColor: palette.border }]}
                />
                <MotionPressable
                  haptic="light"
                  onPress={async () => {
                    const name = newProjectName.trim();
                    const session = hostSessionRef.current;
                    if (!name || creatingProjectSessionRef.current === session) return;
                    const isCurrent = () => mountedRef.current && hostSessionRef.current === session;
                    creatingProjectSessionRef.current = session;
                    try {
                      const created = await client.createProject({ name });
                      if (!isCurrent()) return;
                      setProjects((prev) => [created, ...prev]);
                      setSelectedProjectId(created.id);
                      setNewProjectName("");
                      setNotice(tRef.current("Project created.", "Proyek dibuat."));
                    } catch (err) {
                      if (!isCurrent()) return;
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : tRef.current("Failed to create project.", "Gagal membuat proyek."),
                      );
                    } finally {
                      if (creatingProjectSessionRef.current === session) {
                        creatingProjectSessionRef.current = null;
                      }
                    }
                  }}
                  style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={[styles.smallBtnText, { color: palette.onAccent }]}>
                    + {t("Project", "Proyek")}
                  </Text>
                </MotionPressable>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                <MotionPressable
                  haptic="light"
                  onPress={() => setSelectedProjectId("all")}
                  style={[
                    styles.filterChip,
                    {
                      borderColor: selectedProjectId === "all" ? palette.accent : palette.border,
                      backgroundColor: selectedProjectId === "all" ? palette.accentSurface : palette.surface,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: palette.text }]}>
                    {t("All", "Semua")} ({globalIssueTotal ?? issues.length})
                  </Text>
                </MotionPressable>
                {projects.map((p) => (
                  <MotionPressable
                    key={p.id}
                    haptic="light"
                    onPress={() => setSelectedProjectId(p.id)}
                    style={[
                      styles.filterChip,
                      {
                        borderColor: selectedProjectId === p.id ? palette.accent : palette.border,
                        backgroundColor: selectedProjectId === p.id ? palette.accentSurface : palette.surface,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: palette.text }]}>{p.name}</Text>
                  </MotionPressable>
                ))}
              </ScrollView>

              <View style={styles.inlineRow}>
                <TextInput
                  value={newIssueTitle}
                  onChangeText={setNewIssueTitle}
                  placeholder={t("New issue title...", "Judul tiket baru...")}
                  placeholderTextColor={palette.textMuted}
                  style={[styles.input, { flex: 1, color: palette.text, borderColor: palette.border }]}
                />
                <MotionPressable
                  haptic="light"
                  onPress={() =>
                    setNewIssuePriority((prev) =>
                      prev === "low"
                        ? "medium"
                        : prev === "medium"
                          ? "high"
                          : prev === "high"
                            ? "urgent"
                            : "low",
                    )
                  }
                  style={[styles.smallSecondaryBtn, { borderColor: palette.border }]}
                >
                  <Text style={[styles.chipText, { color: palette.amber }]}>{newIssuePriority}</Text>
                </MotionPressable>
                <MotionPressable
                  haptic="light"
                  onPress={async () => {
                    const title = newIssueTitle.trim();
                    const session = hostSessionRef.current;
                    if (!title || creatingIssueSessionRef.current === session) return;
                    const isCurrent = () => mountedRef.current && hostSessionRef.current === session;
                    creatingIssueSessionRef.current = session;
                    try {
                      const created = await client.createIssue({
                        title,
                        projectId: selectedProjectId !== "all" ? selectedProjectId : null,
                        priority: newIssuePriority,
                      });
                      if (!isCurrent()) return;
                      setIssues((prev) => [created, ...prev]);
                      setIssueStats((prev) => adjustMobileIssueStats(prev, null, created.status));
                      setGlobalIssueTotal((prev) => (prev !== null ? prev + 1 : null));
                      setNewIssueTitle("");
                      setNotice(tRef.current("Issue added.", "Tiket ditambahkan."));
                    } catch (err) {
                      if (!isCurrent()) return;
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : tRef.current("Failed to create issue.", "Gagal membuat tiket."),
                      );
                    } finally {
                      if (creatingIssueSessionRef.current === session) {
                        creatingIssueSessionRef.current = null;
                      }
                    }
                  }}
                  style={[styles.smallPrimaryBtn, { backgroundColor: palette.emeraldSolid }]}
                >
                  <Text style={[styles.smallBtnText, { color: palette.onEmerald }]}>
                    + {t("Issue", "Tiket")}
                  </Text>
                </MotionPressable>
              </View>
            </View>

            {(() => {
              const stats = issueStats ?? deriveMobileIssueStats(visibleIssues);
              const totalCount = Math.max(visibleIssues.length, stats.total);
              return (
                <View style={styles.inlineRow}>
                  <Text style={[styles.metaText, { color: palette.textMuted, flex: 1 }]}>
                    {t(
                      `Showing ${visibleIssues.length} of ${totalCount} · ${stats.open} open · ${stats.completionPercent}% done`,
                      `Menampilkan ${visibleIssues.length} dari ${totalCount} · ${stats.open} terbuka · ${stats.completionPercent}% selesai`,
                    )}
                  </Text>
                </View>
              );
            })()}

            {visibleIssues.length === 0 ? (
              <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                {t("No issues in this board yet.", "Belum ada tiket di papan ini.")}
              </Text>
            ) : (
              visibleIssues.map((issue) => {
                const isEditing = editingIssueId === issue.id;
                const isConfirmDel = confirmDeleteIssueId === issue.id;
                return (
                  <View
                    key={issue.id}
                    style={[
                      styles.card,
                      {
                        backgroundColor: palette.card,
                        borderColor: isEditing ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    {isEditing ? (
                      <View style={styles.sectionStack}>
                        <TextInput
                          value={editIssueTitle}
                          onChangeText={setEditIssueTitle}
                          placeholder={t("Issue title...", "Judul tiket...")}
                          placeholderTextColor={palette.textMuted}
                          style={[styles.input, { color: palette.text, borderColor: palette.border }]}
                        />
                        <TextInput
                          value={editIssueDesc}
                          onChangeText={setEditIssueDesc}
                          multiline
                          placeholder={t("Description (optional)...", "Deskripsi (opsional)...")}
                          placeholderTextColor={palette.textMuted}
                          style={[
                            styles.input,
                            styles.textArea,
                            { color: palette.text, borderColor: palette.border },
                          ]}
                        />
                        <View style={styles.inlineRow}>
                          <MotionPressable
                            haptic="light"
                            onPress={() =>
                              setEditIssuePriority((prev) =>
                                prev === "low"
                                  ? "medium"
                                  : prev === "medium"
                                    ? "high"
                                    : prev === "high"
                                      ? "urgent"
                                      : "low",
                              )
                            }
                            style={[styles.smallSecondaryBtn, { borderColor: palette.border }]}
                          >
                            <Text style={[styles.chipText, { color: palette.amber }]}>
                              {editIssuePriority}
                            </Text>
                          </MotionPressable>
                          <MotionPressable
                            haptic="light"
                            onPress={() => setEditingIssueId(null)}
                            style={[styles.smallSecondaryBtn, { borderColor: palette.border }]}
                          >
                            <Text style={[styles.chipText, { color: palette.textMuted }]}>
                              {t("Cancel", "Batal")}
                            </Text>
                          </MotionPressable>
                          <MotionPressable
                            haptic="medium"
                            onPress={async () => {
                              const title = editIssueTitle.trim();
                              const session = hostSessionRef.current;
                              if (!title || updatingIssueSessionRef.current === session) return;
                              const isCurrent = () =>
                                mountedRef.current && hostSessionRef.current === session;
                              updatingIssueSessionRef.current = session;
                              try {
                                const updated = await client.updateIssue(issue.id, {
                                  title,
                                  description: editIssueDesc,
                                  priority: editIssuePriority,
                                });
                                if (!isCurrent()) return;
                                if (updated) {
                                  setIssues((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
                                }
                                setEditingIssueId(null);
                                setNotice(tRef.current("Issue updated.", "Tiket diperbarui."));
                              } catch (err) {
                                if (!isCurrent()) return;
                                setNotice(
                                  err instanceof Error
                                    ? err.message
                                    : tRef.current("Failed to update issue.", "Gagal memperbarui tiket."),
                                );
                              } finally {
                                if (updatingIssueSessionRef.current === session) {
                                  updatingIssueSessionRef.current = null;
                                }
                              }
                            }}
                            style={[styles.smallPrimaryBtn, { backgroundColor: palette.emeraldSolid }]}
                          >
                            <Text style={[styles.smallBtnText, { color: palette.onEmerald }]}>
                              {t("Save", "Simpan")}
                            </Text>
                          </MotionPressable>
                        </View>
                      </View>
                    ) : (
                      <>
                        <View style={styles.cardHeader}>
                          <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                            {issue.title}
                          </Text>
                          <Text style={[styles.badgeText, { color: palette.amber }]}>{issue.priority}</Text>
                        </View>
                        {issue.description ? (
                          <Text numberOfLines={3} style={[styles.bodySub, { color: palette.textMuted }]}>
                            {issue.description}
                          </Text>
                        ) : null}
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          contentContainerStyle={styles.chipRow}
                        >
                          {ISSUE_STATUSES.map((st) => {
                            const active = issue.status === st;
                            return (
                              <MotionPressable
                                key={st}
                                haptic="light"
                                onPress={async () => {
                                  if (active) return;
                                  const session = hostSessionRef.current;
                                  const nextSeq = (issueStatusSeqRef.current.get(issue.id) ?? 0) + 1;
                                  issueStatusSeqRef.current.set(issue.id, nextSeq);
                                  const isCurrent = () =>
                                    mountedRef.current &&
                                    hostSessionRef.current === session &&
                                    issueStatusSeqRef.current.get(issue.id) === nextSeq;
                                  try {
                                    const updated = await client.updateIssue(issue.id, { status: st });
                                    if (!isCurrent()) return;
                                    if (updated) {
                                      setIssues((prev) =>
                                        prev.map((i) => (i.id === updated.id ? updated : i)),
                                      );
                                      setIssueStats((prev) =>
                                        adjustMobileIssueStats(prev, issue.status, updated.status),
                                      );
                                    }
                                  } catch (err) {
                                    if (!isCurrent()) return;
                                    setNotice(
                                      err instanceof Error
                                        ? err.message
                                        : tRef.current("Status update failed.", "Gagal ubah status."),
                                    );
                                  }
                                }}
                                style={[
                                  styles.filterChip,
                                  {
                                    borderColor: active ? palette.accent : palette.border,
                                    backgroundColor: active ? palette.accentSurface : palette.surface,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.chipText,
                                    { color: active ? palette.text : palette.textMuted },
                                  ]}
                                >
                                  {st.replace("_", " ")}
                                </Text>
                              </MotionPressable>
                            );
                          })}
                        </ScrollView>
                        <View style={styles.inlineRow}>
                          <MotionPressable
                            haptic="light"
                            onPress={() => {
                              setEditingIssueId(issue.id);
                              setEditIssueTitle(issue.title);
                              setEditIssueDesc(issue.description ?? "");
                              setEditIssuePriority(issue.priority);
                              setConfirmDeleteIssueId(null);
                            }}
                            style={[styles.smallSecondaryBtn, { borderColor: palette.border }]}
                          >
                            <Text style={[styles.chipText, { color: palette.text }]}>
                              {t("Edit", "Edit")}
                            </Text>
                          </MotionPressable>
                          <MotionPressable
                            haptic="warning"
                            onPress={async () => {
                              if (!isConfirmDel) {
                                setConfirmDeleteIssueId(issue.id);
                                return;
                              }
                              const session = hostSessionRef.current;
                              const isCurrent = () =>
                                mountedRef.current && hostSessionRef.current === session;
                              try {
                                await client.deleteIssue(issue.id);
                                if (!isCurrent()) return;
                                setConfirmDeleteIssueId(null);
                                setIssues((prev) => prev.filter((i) => i.id !== issue.id));
                                setIssueStats((prev) => adjustMobileIssueStats(prev, issue.status, null));
                                setGlobalIssueTotal((prev) => (prev !== null ? Math.max(0, prev - 1) : null));
                                setNotice(tRef.current("Issue deleted.", "Tiket dihapus."));
                              } catch (err) {
                                if (!isCurrent()) return;
                                setNotice(
                                  err instanceof Error
                                    ? err.message
                                    : tRef.current("Failed to delete issue.", "Gagal menghapus tiket."),
                                );
                              }
                            }}
                            style={[
                              styles.smallSecondaryBtn,
                              {
                                borderColor: palette.danger,
                                backgroundColor: isConfirmDel ? palette.danger : "transparent",
                              },
                            ]}
                          >
                            <Text
                              style={[styles.chipText, { color: isConfirmDel ? "#FFFFFF" : palette.danger }]}
                            >
                              {isConfirmDel ? t("Confirm Delete", "Yakin Hapus") : t("Delete", "Hapus")}
                            </Text>
                          </MotionPressable>
                        </View>
                      </>
                    )}
                  </View>
                );
              })
            )}
            {kanbanHasMore ? (
              <MotionPressable
                haptic="light"
                disabled={loadingMoreIssues}
                onPress={() => void handleLoadMoreIssues()}
                style={[styles.smallSecondaryBtn, { borderColor: palette.border, alignItems: "center" }]}
              >
                <Text style={[styles.chipText, { color: palette.text }]}>
                  {loadingMoreIssues
                    ? t("Loading...", "Memuat...")
                    : t(
                        `Load more (${Math.max(0, (issueStats?.total ?? visibleIssues.length) - visibleIssues.length)} remaining)`,
                        `Muat lagi (${Math.max(0, (issueStats?.total ?? visibleIssues.length) - visibleIssues.length)} tersisa)`,
                      )}
                </Text>
              </MotionPressable>
            ) : null}
          </View>
        ) : null}

        {/* SWARM */}
        {subTab === "swarm" ? (
          <View style={styles.sectionStack}>
            <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                {t("Launch Multi-Agent Swarm", "Jalankan Swarm Multi-Agen")}
              </Text>
              <TextInput
                value={swarmTitle}
                onChangeText={setSwarmTitle}
                placeholder={t("Swarm title...", "Judul swarm...")}
                placeholderTextColor={palette.textMuted}
                style={[styles.input, { color: palette.text, borderColor: palette.border }]}
              />
              <TextInput
                value={swarmGoal}
                onChangeText={setSwarmGoal}
                multiline
                placeholder={t("Swarm goal & brief...", "Tujuan & arahan swarm...")}
                placeholderTextColor={palette.textMuted}
                style={[styles.input, styles.textArea, { color: palette.text, borderColor: palette.border }]}
              />
              <MotionPressable
                haptic="medium"
                disabled={agents.length === 0 || !swarmTitle.trim() || !swarmGoal.trim()}
                onPress={async () => {
                  const lead = agents[0];
                  const title = swarmTitle.trim();
                  const goal = swarmGoal.trim();
                  const session = hostSessionRef.current;
                  if (!lead || !title || !goal || launchingSwarmSessionRef.current === session) return;
                  const isCurrent = () => mountedRef.current && hostSessionRef.current === session;
                  launchingSwarmSessionRef.current = session;
                  try {
                    const launched = await client.launchSwarm({
                      coordinatorAgentId: lead.id,
                      title,
                      goal,
                      workers: agents.slice(0, 2).map((a, idx) => ({
                        name: `worker-${idx + 1}`,
                        agentId: a.id,
                        taskBrief: goal,
                        workspaceMode: "inherit",
                      })),
                    });
                    if (!isCurrent()) return;
                    swarmDetailSeqRef.current += 1;
                    setSelectedSwarm(launched);
                    setSwarms((prev) => [launched, ...prev]);
                    setSwarmTitle("");
                    setSwarmGoal("");
                    setNotice(tRef.current("Swarm launched!", "Swarm dimulai!"));
                  } catch (err) {
                    if (!isCurrent()) return;
                    setNotice(
                      err instanceof Error
                        ? err.message
                        : tRef.current("Swarm launch failed.", "Gagal memulai swarm."),
                    );
                  } finally {
                    if (launchingSwarmSessionRef.current === session) {
                      launchingSwarmSessionRef.current = null;
                    }
                  }
                }}
                style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent, alignSelf: "flex-start" }]}
              >
                <Text style={[styles.smallBtnText, { color: palette.onAccent }]}>
                  {t("Launch Swarm", "Mulai Swarm")}
                </Text>
              </MotionPressable>
            </View>

            {swarms.length === 0 ? (
              <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                {t("No swarm sessions yet.", "Belum ada sesi swarm.")}
              </Text>
            ) : (
              swarms.map((s) => (
                <MotionPressable
                  key={s.id}
                  haptic="light"
                  onPress={async () => {
                    const session = hostSessionRef.current;
                    const detailSeq = ++swarmDetailSeqRef.current;
                    const isCurrent = () =>
                      mountedRef.current &&
                      hostSessionRef.current === session &&
                      swarmDetailSeqRef.current === detailSeq;
                    setConfirmCancelSwarmId(null);
                    try {
                      const detail = await client.getSwarmDetail(s.id);
                      if (!isCurrent()) return;
                      setSelectedSwarm(detail);
                    } catch (err) {
                      if (!isCurrent()) return;
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : tRef.current("Failed to load swarm detail.", "Gagal memuat detail swarm."),
                      );
                    }
                  }}
                  style={[
                    styles.card,
                    {
                      backgroundColor: palette.card,
                      borderColor: selectedSwarm?.id === s.id ? palette.accent : palette.border,
                    },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>{s.title}</Text>
                    <Text style={[styles.badgeText, { color: palette.emerald }]}>{s.status}</Text>
                  </View>
                  <Text numberOfLines={2} style={[styles.bodySub, { color: palette.textMuted }]}>
                    {s.goal}
                  </Text>
                </MotionPressable>
              ))
            )}

            {selectedSwarm ? (
              <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.accent }]}>
                <View style={styles.cardHeader}>
                  <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                    {selectedSwarm.title} ({selectedSwarm.workers.length} {t("workers", "worker")})
                  </Text>
                  {selectedSwarm.status === "running" ? (
                    confirmCancelSwarmId === selectedSwarm.id ? (
                      <MotionPressable
                        haptic="warning"
                        onPress={async () => {
                          const session = hostSessionRef.current;
                          const isCurrent = () => mountedRef.current && hostSessionRef.current === session;
                          const targetId = selectedSwarm.id;
                          setConfirmCancelSwarmId(null);
                          try {
                            await client.cancelSwarm(targetId);
                            if (!isCurrent()) return;
                            await loadSubTab();
                          } catch (err) {
                            if (!isCurrent()) return;
                            setNotice(
                              err instanceof Error
                                ? err.message
                                : tRef.current("Failed to cancel swarm.", "Gagal membatalkan swarm."),
                            );
                          }
                        }}
                        style={[styles.smallPrimaryBtn, { backgroundColor: palette.dangerSolid }]}
                      >
                        <Text style={[styles.smallBtnText, { color: palette.onDanger }]}>
                          {t("Confirm Cancel", "Konfirmasi Batal")}
                        </Text>
                      </MotionPressable>
                    ) : (
                      <MotionPressable
                        haptic="light"
                        onPress={() => setConfirmCancelSwarmId(selectedSwarm.id)}
                        style={[styles.smallSecondaryBtn, { borderColor: palette.danger }]}
                      >
                        <Text style={[styles.chipText, { color: palette.danger }]}>
                          {t("Cancel", "Batalkan")}
                        </Text>
                      </MotionPressable>
                    )
                  ) : null}
                </View>
                {selectedSwarm.workers.map((w) => (
                  <Text key={w.id} style={[styles.bodySub, { color: palette.textMuted }]}>
                    • {w.name}: {w.status} {w.output ? `— ${w.output.slice(0, 120)}` : ""}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {/* RAG */}
        {subTab === "rag" ? (
          <View style={styles.sectionStack}>
            <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
              <View style={styles.cardHeader}>
                <Text style={[styles.cardTitle, { color: palette.text }]}>
                  {t("Knowledge Base RAG", "Indeks Pengetahuan (RAG)")}
                </Text>
                <MotionPressable
                  haptic="light"
                  disabled={ragBusy}
                  onPress={async () => {
                    const session = hostSessionRef.current;
                    if (ragBusy || ragBusySessionRef.current === session) return;
                    const isCurrent = () => mountedRef.current && hostSessionRef.current === session;
                    ragBusySessionRef.current = session;
                    setRagBusy(true);
                    try {
                      const res = await client.reindexKnowledgeBase(
                        { force: true },
                        sessionAdminPin || undefined,
                      );
                      if (!isCurrent()) return;
                      setNotice(
                        tRef.current(
                          `Indexed ${res.indexedFiles} docs (${res.totalChunksIndexed} chunks).`,
                          `Mengindeks ${res.indexedFiles} dokumen (${res.totalChunksIndexed} potongan).`,
                        ),
                      );
                      await loadSubTab();
                    } catch (err) {
                      if (!isCurrent()) return;
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : tRef.current("Re-index failed.", "Gagal re-index."),
                      );
                    } finally {
                      if (ragBusySessionRef.current === session) {
                        ragBusySessionRef.current = null;
                      }
                      if (isCurrent()) {
                        setRagBusy(false);
                      }
                    }
                  }}
                  style={[styles.smallSecondaryBtn, { borderColor: palette.accent }]}
                >
                  <Text style={[styles.chipText, { color: palette.accent }]}>
                    {ragBusy ? t("Indexing...", "Mengindeks...") : t("Re-index", "Indeks Ulang")}
                  </Text>
                </MotionPressable>
              </View>
              {ragStatus ? (
                <Text style={[styles.bodySub, { color: palette.textMuted }]}>
                  {t(
                    `${ragStatus.totalDocuments} documents · ${ragStatus.totalChunks} vector chunks`,
                    `${ragStatus.totalDocuments} dokumen · ${ragStatus.totalChunks} potongan vektor`,
                  )}
                </Text>
              ) : null}

              <View style={styles.inlineRow}>
                <TextInput
                  value={ragQuery}
                  onChangeText={setRagQuery}
                  placeholder={t("Search docs, notes, Obsidian...", "Cari dokumen, catatan, Obsidian...")}
                  placeholderTextColor={palette.textMuted}
                  style={[styles.input, { flex: 1, color: palette.text, borderColor: palette.border }]}
                />
                <MotionPressable
                  haptic="light"
                  disabled={ragBusy || !ragQuery.trim()}
                  onPress={async () => {
                    const query = ragQuery.trim();
                    const session = hostSessionRef.current;
                    if (!query || ragBusy || ragBusySessionRef.current === session) return;
                    const searchSeq = ++ragSearchSeqRef.current;
                    const isCurrent = () =>
                      mountedRef.current &&
                      hostSessionRef.current === session &&
                      ragSearchSeqRef.current === searchSeq;
                    ragBusySessionRef.current = session;
                    setRagBusy(true);
                    try {
                      const hits = await client.searchKnowledgeBase(query, { limit: 10 });
                      if (!isCurrent()) return;
                      setRagHits(hits);
                    } catch (err) {
                      if (!isCurrent()) return;
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : tRef.current("Search failed.", "Pencarian gagal."),
                      );
                    } finally {
                      if (ragBusySessionRef.current === session) {
                        ragBusySessionRef.current = null;
                      }
                      if (isCurrent()) {
                        setRagBusy(false);
                      }
                    }
                  }}
                  style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={[styles.smallBtnText, { color: palette.onAccent }]}>
                    {t("Search", "Cari")}
                  </Text>
                </MotionPressable>
              </View>
            </View>

            {ragHits.map((hit, idx) => (
              <View
                key={`${hit.relativePath}-${idx}`}
                style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}
              >
                <View style={styles.cardHeader}>
                  <Text numberOfLines={1} style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                    {hit.relativePath}
                  </Text>
                  <Text style={[styles.badgeText, { color: palette.emerald }]}>
                    {Math.round(hit.score * 100)}%
                  </Text>
                </View>
                <Text style={[styles.bodySub, { color: palette.textMuted }]}>{hit.excerpt}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* CANVAS ARTIFACTS */}
        {subTab === "canvas" ? (
          <View style={styles.sectionStack}>
            <View style={styles.inlineRow}>
              <MotionPressable
                haptic="light"
                onPress={() => {
                  setActiveArtifact(null);
                  setArtifactTitleDraft("");
                  setArtifactContentDraft("");
                  setEditingArtifact(true);
                }}
                style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={[styles.smallBtnText, { color: palette.onAccent }]}>
                  + {t("New Artifact", "Artifak Baru")}
                </Text>
              </MotionPressable>
              {activeArtifact && !editingArtifact ? (
                <MotionPressable
                  haptic="light"
                  onPress={() => {
                    setArtifactTitleDraft(activeArtifact.title);
                    setArtifactContentDraft(activeArtifact.content);
                    setEditingArtifact(true);
                  }}
                  style={[styles.smallSecondaryBtn, { borderColor: palette.border }]}
                >
                  <Text style={[styles.chipText, { color: palette.text }]}>{t("Edit", "Edit")}</Text>
                </MotionPressable>
              ) : null}
            </View>

            {editingArtifact ? (
              <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.accent }]}>
                <TextInput
                  value={artifactTitleDraft}
                  onChangeText={setArtifactTitleDraft}
                  placeholder={t("Artifact title...", "Judul artifak...")}
                  placeholderTextColor={palette.textMuted}
                  style={[styles.input, { color: palette.text, borderColor: palette.border }]}
                />
                <TextInput
                  value={artifactContentDraft}
                  onChangeText={setArtifactContentDraft}
                  multiline
                  placeholder={t("Markdown, code, plan, or diff...", "Markdown, kode, rencana, atau diff...")}
                  placeholderTextColor={palette.textMuted}
                  style={[
                    styles.input,
                    styles.textAreaLarge,
                    { color: palette.text, borderColor: palette.border },
                  ]}
                />
                <View style={styles.inlineRow}>
                  <MotionPressable
                    haptic="light"
                    onPress={() => setEditingArtifact(false)}
                    style={[styles.smallSecondaryBtn, { borderColor: palette.border }]}
                  >
                    <Text style={[styles.chipText, { color: palette.textMuted }]}>
                      {t("Cancel", "Batal")}
                    </Text>
                  </MotionPressable>
                  <MotionPressable
                    haptic="medium"
                    disabled={!artifactTitleDraft.trim()}
                    onPress={async () => {
                      const title = artifactTitleDraft.trim();
                      const canvasSession = canvasSessionRef.current;
                      if (!title || savingArtifactSessionRef.current === canvasSession) return;
                      const isCurrent = () =>
                        mountedRef.current && canvasSessionRef.current === canvasSession;
                      savingArtifactSessionRef.current = canvasSession;
                      try {
                        if (activeArtifact) {
                          const updated = await client.updateArtifact(activeArtifact.id, {
                            title,
                            content: artifactContentDraft,
                            editedBy: "Owner",
                          });
                          if (!isCurrent()) return;
                          if (updated) {
                            setActiveArtifact(updated);
                            setArtifacts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
                          }
                        } else {
                          const created = await client.createArtifact({
                            title,
                            kind: "markdown",
                            content: artifactContentDraft,
                            agentId: filterAgentId ?? agents[0]?.id ?? null,
                            threadId: filterThreadId ?? null,
                            createdBy: "Owner",
                          });
                          if (!isCurrent()) return;
                          setActiveArtifact(created);
                          setArtifacts((prev) => [created, ...prev]);
                        }
                        setEditingArtifact(false);
                        setNotice(tRef.current("Artifact saved.", "Artifak disimpan."));
                      } catch (err) {
                        if (!isCurrent()) return;
                        setNotice(
                          err instanceof Error
                            ? err.message
                            : tRef.current("Failed to save artifact.", "Gagal menyimpan artifak."),
                        );
                      } finally {
                        if (savingArtifactSessionRef.current === canvasSession) {
                          savingArtifactSessionRef.current = null;
                        }
                      }
                    }}
                    style={[styles.smallPrimaryBtn, { backgroundColor: palette.emeraldSolid }]}
                  >
                    <Text style={[styles.smallBtnText, { color: palette.onEmerald }]}>
                      {t("Save", "Simpan")}
                    </Text>
                  </MotionPressable>
                </View>
              </View>
            ) : null}

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {artifacts.map((a) => (
                <MotionPressable
                  key={a.id}
                  haptic="light"
                  onPress={() => {
                    setEditingArtifact(false);
                    setActiveArtifact(a);
                  }}
                  style={[
                    styles.filterChip,
                    {
                      borderColor: activeArtifact?.id === a.id ? palette.accent : palette.border,
                      backgroundColor: activeArtifact?.id === a.id ? palette.accentSurface : palette.card,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: palette.text }]}>
                    {a.title} (v{a.version})
                  </Text>
                </MotionPressable>
              ))}
            </ScrollView>

            {activeArtifact && !editingArtifact ? (
              <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
                <View style={styles.cardHeader}>
                  <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                    {activeArtifact.title}
                  </Text>
                  <Text style={[styles.badgeText, { color: palette.textMuted }]}>
                    {activeArtifact.kind} · v{activeArtifact.version}
                  </Text>
                </View>
                <Text selectable style={[styles.codePreview, { color: palette.text }]}>
                  {activeArtifact.content}
                </Text>
              </View>
            ) : artifacts.length === 0 && !editingArtifact ? (
              <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                {t("No Canvas artifacts yet.", "Belum ada artifak Kanvas.")}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, gap: 10 },
  pillBar: { flexDirection: "row", alignItems: "center", gap: 6 },
  subPill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 7,
    alignItems: "center",
  },
  subPillText: { fontSize: 11.5, fontWeight: "700" },
  refreshBtn: { padding: 6 },
  noticeText: { fontSize: 12, fontWeight: "600", paddingHorizontal: 2 },
  content: { paddingBottom: 28, gap: 10 },
  sectionStack: { gap: 10 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8 },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTitle: { fontSize: 13, fontWeight: "700" },
  bodySub: { fontSize: 12, lineHeight: 17 },
  metaText: { fontSize: 11 },
  badgeText: { fontSize: 10.5, fontWeight: "700", textTransform: "uppercase" },
  inlineRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  chipRow: { gap: 6, paddingVertical: 2 },
  filterChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { fontSize: 11.5, fontWeight: "600" },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12.5 },
  textArea: { minHeight: 72, textAlignVertical: "top" },
  textAreaLarge: { minHeight: 140, textAlignVertical: "top", fontFamily: "monospace" },
  smallPrimaryBtn: { borderRadius: 10, paddingHorizontal: 11, paddingVertical: 8 },
  smallSecondaryBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  smallBtnText: { fontSize: 11.5, fontWeight: "700" },
  emptyText: { fontSize: 12.5, textAlign: "center", paddingVertical: 24 },
  codePreview: { fontSize: 12, lineHeight: 18 },
});
