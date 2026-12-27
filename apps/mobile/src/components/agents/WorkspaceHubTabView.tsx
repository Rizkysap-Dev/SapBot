import type {
  Agent,
  Artifact,
  DailyBriefConfig,
  DailyBriefRecord,
  IssuePriority,
  IssueStatus,
  KnowledgeRagStatus,
  KnowledgeSearchHit,
  Project,
  ProjectIssue,
  SwarmSession,
  SwarmSessionDetail,
} from "@sapbot/contracts";
import { useCallback, useEffect, useState } from "react";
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

  const loadSubTab = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      if (subTab === "brief") {
        const res = await client.listDailyBriefs(20);
        setBriefs(res.briefs);
        setBriefConfig(res.config);
        setSelectedBriefId((prev) =>
          prev && res.briefs.some((b) => b.id === prev) ? prev : (res.briefs[0]?.id ?? null),
        );
      } else if (subTab === "kanban") {
        const [projList, issueList] = await Promise.all([client.listProjects(), client.listIssues()]);
        setProjects(projList);
        setIssues(issueList);
      } else if (subTab === "swarm") {
        const list = await client.listSwarmSessions(20);
        setSwarms(list);
        if (list[0]) {
          const detail = await client.getSwarmDetail(list[0].id);
          setSelectedSwarm(detail);
        }
      } else if (subTab === "rag") {
        const status = await client.getKnowledgeRagStatus();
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
        setArtifacts(list);
        setActiveArtifact((prev) =>
          prev && list.some((a) => a.id === prev.id)
            ? (list.find((a) => a.id === prev.id) ?? null)
            : (list[0] ?? null),
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : t("Failed to load data.", "Gagal memuat data."));
    } finally {
      setLoading(false);
    }
  }, [client, subTab, filterAgentId, filterThreadId, t]);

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
                    setGeneratingBrief(true);
                    try {
                      const created = await client.generateDailyBrief({
                        kind: "manual",
                        deliver: true,
                        mode: briefConfig?.briefMode ?? "full",
                        requireDailyProof: briefConfig?.requireDailyProof ?? false,
                      });
                      setBriefs((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
                      setSelectedBriefId(created.id);
                      setNotice(t("Daily Brief generated.", "Daily Brief berhasil dibuat."));
                    } catch (err) {
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : t("Failed to generate brief.", "Gagal membuat brief."),
                      );
                    } finally {
                      setGeneratingBrief(false);
                    }
                  }}
                  style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={styles.smallBtnText}>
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
                        setSavingBriefMode(true);
                        try {
                          const updated = await client.updateDailyBriefConfig(
                            { briefMode: modeOpt.id },
                            sessionAdminPin || undefined,
                          );
                          setBriefConfig(updated);
                          setNotice(
                            modeOpt.id === "delta"
                              ? t(
                                  "Switched Daily Brief to Delta mode.",
                                  "Daily Brief beralih ke Mode Perubahan.",
                                )
                              : t("Switched Daily Brief to Full mode.", "Daily Brief beralih ke Mode Penuh."),
                          );
                        } catch (err) {
                          setNotice(
                            err instanceof Error
                              ? err.message
                              : t("Failed to update brief mode.", "Gagal mengubah mode brief."),
                          );
                        } finally {
                          setSavingBriefMode(false);
                        }
                      }}
                      style={[
                        styles.filterChip,
                        {
                          borderColor: active ? palette.accent : palette.border,
                          backgroundColor: active ? palette.accentSoft : palette.surface,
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
                          backgroundColor: selectedBriefId === b.id ? palette.accentSoft : palette.surface,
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
                        try {
                          await client.deleteDailyBrief(activeBrief.id, sessionAdminPin || undefined);
                          setConfirmDeleteBriefId(null);
                          setBriefs((prev) => {
                            const next = prev.filter((b) => b.id !== activeBrief.id);
                            setSelectedBriefId(next[0]?.id ?? null);
                            return next;
                          });
                          setNotice(t("Brief deleted.", "Brief dihapus."));
                        } catch (err) {
                          setNotice(
                            err instanceof Error ? err.message : t("Delete failed.", "Gagal menghapus."),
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
                    if (!newProjectName.trim()) return;
                    try {
                      const created = await client.createProject({ name: newProjectName.trim() });
                      setProjects((prev) => [created, ...prev]);
                      setSelectedProjectId(created.id);
                      setNewProjectName("");
                      setNotice(t("Project created.", "Proyek dibuat."));
                    } catch (err) {
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : t("Failed to create project.", "Gagal membuat proyek."),
                      );
                    }
                  }}
                  style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={styles.smallBtnText}>+ {t("Project", "Proyek")}</Text>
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
                      backgroundColor: selectedProjectId === "all" ? palette.accentSoft : palette.surface,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: palette.text }]}>
                    {t("All", "Semua")} ({issues.length})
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
                        backgroundColor: selectedProjectId === p.id ? palette.accentSoft : palette.surface,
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
                    if (!newIssueTitle.trim()) return;
                    try {
                      const created = await client.createIssue({
                        title: newIssueTitle.trim(),
                        projectId: selectedProjectId !== "all" ? selectedProjectId : null,
                        priority: newIssuePriority,
                      });
                      setIssues((prev) => [created, ...prev]);
                      setNewIssueTitle("");
                      setNotice(t("Issue added.", "Tiket ditambahkan."));
                    } catch (err) {
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : t("Failed to create issue.", "Gagal membuat tiket."),
                      );
                    }
                  }}
                  style={[styles.smallPrimaryBtn, { backgroundColor: palette.emerald }]}
                >
                  <Text style={[styles.smallBtnText, { color: "#05060A" }]}>+ {t("Issue", "Tiket")}</Text>
                </MotionPressable>
              </View>
            </View>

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
                              if (!editIssueTitle.trim()) return;
                              try {
                                const updated = await client.updateIssue(issue.id, {
                                  title: editIssueTitle.trim(),
                                  description: editIssueDesc,
                                  priority: editIssuePriority,
                                });
                                if (updated) {
                                  setIssues((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
                                }
                                setEditingIssueId(null);
                                setNotice(t("Issue updated.", "Tiket diperbarui."));
                              } catch (err) {
                                setNotice(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to update issue.", "Gagal memperbarui tiket."),
                                );
                              }
                            }}
                            style={[styles.smallPrimaryBtn, { backgroundColor: palette.emerald }]}
                          >
                            <Text style={[styles.smallBtnText, { color: "#05060A" }]}>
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
                                  try {
                                    const updated = await client.updateIssue(issue.id, { status: st });
                                    if (updated) {
                                      setIssues((prev) =>
                                        prev.map((i) => (i.id === updated.id ? updated : i)),
                                      );
                                    }
                                  } catch (err) {
                                    setNotice(
                                      err instanceof Error
                                        ? err.message
                                        : t("Status update failed.", "Gagal ubah status."),
                                    );
                                  }
                                }}
                                style={[
                                  styles.filterChip,
                                  {
                                    borderColor: active ? palette.accent : palette.border,
                                    backgroundColor: active ? palette.accentSoft : palette.surface,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.chipText,
                                    { color: active ? palette.accent : palette.textMuted },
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
                              try {
                                await client.deleteIssue(issue.id);
                                setConfirmDeleteIssueId(null);
                                setIssues((prev) => prev.filter((i) => i.id !== issue.id));
                                setNotice(t("Issue deleted.", "Tiket dihapus."));
                              } catch (err) {
                                setNotice(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to delete issue.", "Gagal menghapus tiket."),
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
                  if (!lead) return;
                  try {
                    const launched = await client.launchSwarm({
                      coordinatorAgentId: lead.id,
                      title: swarmTitle.trim(),
                      goal: swarmGoal.trim(),
                      workers: agents.slice(0, 2).map((a, idx) => ({
                        name: `worker-${idx + 1}`,
                        agentId: a.id,
                        taskBrief: swarmGoal.trim(),
                        workspaceMode: "inherit",
                      })),
                    });
                    setSelectedSwarm(launched);
                    setSwarms((prev) => [launched, ...prev]);
                    setSwarmTitle("");
                    setSwarmGoal("");
                    setNotice(t("Swarm launched!", "Swarm dimulai!"));
                  } catch (err) {
                    setNotice(
                      err instanceof Error ? err.message : t("Swarm launch failed.", "Gagal memulai swarm."),
                    );
                  }
                }}
                style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent, alignSelf: "flex-start" }]}
              >
                <Text style={styles.smallBtnText}>{t("Launch Swarm", "Mulai Swarm")}</Text>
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
                    try {
                      const detail = await client.getSwarmDetail(s.id);
                      setSelectedSwarm(detail);
                    } catch (err) {
                      setNotice(
                        err instanceof Error
                          ? err.message
                          : t("Failed to load swarm detail.", "Gagal memuat detail swarm."),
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
                          setConfirmCancelSwarmId(null);
                          try {
                            await client.cancelSwarm(selectedSwarm.id);
                            await loadSubTab();
                          } catch (err) {
                            setNotice(
                              err instanceof Error
                                ? err.message
                                : t("Failed to cancel swarm.", "Gagal membatalkan swarm."),
                            );
                          }
                        }}
                        style={[styles.smallPrimaryBtn, { backgroundColor: palette.danger }]}
                      >
                        <Text style={styles.smallBtnText}>{t("Confirm Cancel", "Konfirmasi Batal")}</Text>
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
                    setRagBusy(true);
                    try {
                      const res = await client.reindexKnowledgeBase(
                        { force: true },
                        sessionAdminPin || undefined,
                      );
                      setNotice(
                        t(
                          `Indexed ${res.indexedFiles} docs (${res.totalChunksIndexed} chunks).`,
                          `Mengindeks ${res.indexedFiles} dokumen (${res.totalChunksIndexed} potongan).`,
                        ),
                      );
                      await loadSubTab();
                    } catch (err) {
                      setNotice(
                        err instanceof Error ? err.message : t("Re-index failed.", "Gagal re-index."),
                      );
                    } finally {
                      setRagBusy(false);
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
                    setRagBusy(true);
                    try {
                      const hits = await client.searchKnowledgeBase(ragQuery.trim(), { limit: 10 });
                      setRagHits(hits);
                    } finally {
                      setRagBusy(false);
                    }
                  }}
                  style={[styles.smallPrimaryBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={styles.smallBtnText}>{t("Search", "Cari")}</Text>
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
                <Text style={styles.smallBtnText}>+ {t("New Artifact", "Artifak Baru")}</Text>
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
                      try {
                        if (activeArtifact) {
                          const updated = await client.updateArtifact(activeArtifact.id, {
                            title: artifactTitleDraft.trim(),
                            content: artifactContentDraft,
                            editedBy: "Owner",
                          });
                          if (updated) {
                            setActiveArtifact(updated);
                            setArtifacts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
                          }
                        } else {
                          const created = await client.createArtifact({
                            title: artifactTitleDraft.trim(),
                            kind: "markdown",
                            content: artifactContentDraft,
                            agentId: filterAgentId ?? agents[0]?.id ?? null,
                            threadId: filterThreadId ?? null,
                            createdBy: "Owner",
                          });
                          setActiveArtifact(created);
                          setArtifacts((prev) => [created, ...prev]);
                        }
                        setEditingArtifact(false);
                        setNotice(t("Artifact saved.", "Artifak disimpan."));
                      } catch (err) {
                        setNotice(
                          err instanceof Error
                            ? err.message
                            : t("Failed to save artifact.", "Gagal menyimpan artifak."),
                        );
                      }
                    }}
                    style={[styles.smallPrimaryBtn, { backgroundColor: palette.emerald }]}
                  >
                    <Text style={[styles.smallBtnText, { color: "#05060A" }]}>{t("Save", "Simpan")}</Text>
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
                      backgroundColor: activeArtifact?.id === a.id ? palette.accentSoft : palette.card,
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
  smallBtnText: { color: "#FFFFFF", fontSize: 11.5, fontWeight: "700" },
  emptyText: { fontSize: 12.5, textAlign: "center", paddingVertical: 24 },
  codePreview: { fontSize: 12, lineHeight: 18 },
});
