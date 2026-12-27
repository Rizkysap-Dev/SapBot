import type {
  Agent,
  MemoryCorrectionApplyMode,
  MemoryCorrectionImpactPreview,
  MemoryItem,
  SkillStudioDetail,
  SkillSummary,
} from "@sapbot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useI18n } from "../../i18n";
import { useHorizonPalette } from "../../theme";
import { KeyboardSheetModal } from "../KeyboardSheetModal";

interface AgentInspectorModalProps {
  visible: boolean;
  agent: Agent | null;
  client: SapBotMobileClient | null;
  onClose: () => void;
}

type InspectorTab = "memories" | "skills" | "permissions" | "models";

export function AgentInspectorModal({ visible, agent, client, onClose }: AgentInspectorModalProps) {
  const palette = useHorizonPalette();
  const { language } = useI18n();
  const tr = (en: string, id: string) => (language === "id" ? id : en);

  const [tab, setTab] = useState<InspectorTab>("memories");
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [selectedSkillPath, setSelectedSkillPath] = useState<string | null>(null);
  const [selectedSkillDetail, setSelectedSkillDetail] = useState<SkillStudioDetail | null>(null);
  const [loadingSkillDetail, setLoadingSkillDetail] = useState(false);
  const [skillUrlInput, setSkillUrlInput] = useState("");
  const [installingSkill, setInstallingSkill] = useState(false);
  const [loading, setLoading] = useState(false);
  const [newMemory, setNewMemory] = useState("");
  const [savingMem, setSavingMem] = useState(false);
  const [impactPreview, setImpactPreview] = useState<MemoryCorrectionImpactPreview | null>(null);
  const previewRequest = useRef(0);
  const [correctionMode, setCorrectionMode] = useState<MemoryCorrectionApplyMode>("project-only");
  const [loadingImpact, setLoadingImpact] = useState(false);
  const [applyingImpact, setApplyingImpact] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetPreview = useCallback(() => {
    previewRequest.current++;
    setLoadingImpact(false);
    setImpactPreview(null);
  }, []);
  useEffect(() => {
    resetPreview();
    setNewMemory("");
    setCorrectionMode("project-only");
  }, [visible, agent?.id, client, resetPreview]);

  const loadData = useCallback(async () => {
    if (!client || !agent) return;
    setLoading(true);
    setError(null);
    try {
      const [mems, sks] = await Promise.all([
        client.listMemories(agent.id).catch(() => []),
        client.listSkills(agent.id).catch(() => []),
      ]);
      setMemories(mems);
      setSkills(sks);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [client, agent]);

  useEffect(() => {
    if (visible && agent && client) {
      void loadData();
    }
  }, [visible, agent, client, loadData]);

  const handleAddMemory = async () => {
    if (!client || !agent || !newMemory.trim() || savingMem) return;
    setSavingMem(true);
    setError(null);
    try {
      await client.createMemory({
        agentId: agent.id,
        content: newMemory.trim(),
        tags: ["mobile"],
      });
      setNewMemory("");
      setImpactPreview(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingMem(false);
    }
  };

  const handlePreviewCorrectionImpact = async () => {
    if (!client || !agent || !newMemory.trim() || loadingImpact) return;
    const request = ++previewRequest.current;
    setImpactPreview(null);
    setLoadingImpact(true);
    setError(null);
    try {
      const preview = await client.previewMemoryCorrectionImpact({
        agentId: agent.id,
        newContent: newMemory.trim(),
        mode: correctionMode,
        scope: "private",
      });
      if (request !== previewRequest.current) return;
      if (!preview.revision)
        throw new Error(
          tr("Update the host to preview corrections.", "Perbarui host untuk meninjau koreksi."),
        );
      setImpactPreview(preview);
    } catch (err) {
      if (request !== previewRequest.current) return;
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (request === previewRequest.current) setLoadingImpact(false);
    }
  };

  const handleApplyScopedCorrection = async (mode: MemoryCorrectionApplyMode) => {
    if (!client || !agent || !newMemory.trim() || applyingImpact) return;
    if (!impactPreview?.revision) return;
    const expectedRevision = impactPreview.revision;
    resetPreview();
    const request = previewRequest.current;
    setApplyingImpact(true);
    setError(null);
    try {
      const result = await client.applyMemoryCorrectionWithScope({
        expectedRevision,
        agentId: agent.id,
        newContent: newMemory.trim(),
        mode,
        tags: ["mobile", "corrected"],
        scope: "private",
      });
      if (request !== previewRequest.current) return;
      if (!result.applied) throw new Error(tr("Correction was not applied.", "Koreksi tidak diterapkan."));
      setCorrectionMode("project-only");
      setNewMemory("");
      setImpactPreview(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplyingImpact(false);
    }
  };

  const handleDeleteMemory = async (memId: string) => {
    if (!client) return;
    try {
      await client.deleteMemory(memId);
      setMemories((prev) => prev.filter((m) => m.id !== memId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleSkillDetail = async (skillPath: string) => {
    if (!client) return;
    if (selectedSkillPath === skillPath) {
      setSelectedSkillPath(null);
      setSelectedSkillDetail(null);
      return;
    }
    setSelectedSkillPath(skillPath);
    setSelectedSkillDetail(null);
    setLoadingSkillDetail(true);
    setError(null);
    try {
      const detail = await client.getSkillStudioDetail(skillPath);
      setSelectedSkillDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSkillDetail(false);
    }
  };

  const handleDeleteSkill = async (skillPath: string) => {
    if (!client) return;
    setError(null);
    try {
      await client.deleteSkill(skillPath);
      setSkills((prev) => prev.filter((s) => s.path !== skillPath));
      if (selectedSkillPath === skillPath) {
        setSelectedSkillPath(null);
        setSelectedSkillDetail(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInstallSkillFromUrl = async () => {
    if (!client || !agent || !skillUrlInput.trim() || installingSkill) return;
    setInstallingSkill(true);
    setError(null);
    try {
      await client.installSkillFromUrl(skillUrlInput.trim(), agent.id);
      setSkillUrlInput("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingSkill(false);
    }
  };

  if (!agent) return null;

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: "memories", label: `${tr("Memories", "Memori")} (${memories.length})` },
    { id: "skills", label: `${tr("Skills", "Skill")} (${skills.length})` },
    { id: "permissions", label: tr("Permissions", "Izin") },
    { id: "models", label: tr("Models", "Model") },
  ];

  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
              {agent.name}
            </Text>
            <Text style={[styles.subtitle, { color: palette.textMuted }]} numberOfLines={1}>
              {tr("Agent Inspector", "Inspektor Agen")} · {agent.role || "Assistant"}
            </Text>
          </View>
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={[styles.closeBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Text style={{ color: palette.text, fontSize: 12, fontWeight: "600" }}>
              {tr("Close", "Tutup")}
            </Text>
          </Pressable>
        </View>
      }
    >
      {/* Segment tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
        <View style={styles.tabRow}>
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => setTab(item.id)}
                style={[
                  styles.tabPill,
                  {
                    backgroundColor: active ? palette.accent : palette.surface,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text
                  style={{
                    color: active ? palette.dockActiveFg : palette.textSecondary,
                    fontSize: 11.5,
                    fontWeight: "600",
                  }}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      {error ? <Text style={[styles.errorText, { color: palette.danger }]}>{error}</Text> : null}

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={palette.accent} />
        </View>
      ) : tab === "memories" ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
            {(
              [
                { mode: "project-only", label: tr("Private", "Pribadi") },
                { mode: "global-preference", label: tr("Global", "Global") },
              ] as const
            ).map((opt) => (
              <Pressable
                key={opt.mode}
                disabled={applyingImpact || savingMem}
                accessibilityState={{ selected: correctionMode === opt.mode }}
                onPress={() => {
                  resetPreview();
                  setCorrectionMode(opt.mode);
                }}
                style={[
                  styles.tabPill,
                  {
                    backgroundColor: opt.mode === correctionMode ? palette.accent : palette.card,
                    borderColor: opt.mode === correctionMode ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text
                  style={{
                    color: opt.mode === correctionMode ? palette.dockActiveFg : palette.text,
                    fontSize: 11,
                    fontWeight: "600",
                  }}
                >
                  {opt.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.addRow}>
            <TextInput
              editable={!applyingImpact && !savingMem}
              value={newMemory}
              onChangeText={(val) => {
                setNewMemory(val);
                resetPreview();
              }}
              placeholder={tr("Add or correct a durable memory...", "Tambah atau koreksi memori permanen...")}
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                {
                  color: palette.text,
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                },
              ]}
            />
            <Pressable
              disabled={applyingImpact || savingMem || loadingImpact || !newMemory.trim()}
              onPress={() => void handlePreviewCorrectionImpact()}
              style={[
                styles.addBtn,
                { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border },
              ]}
            >
              <Text style={{ color: palette.text, fontSize: 12, fontWeight: "600" }}>
                {loadingImpact ? "..." : tr("Impact", "Dampak")}
              </Text>
            </Pressable>
            <Pressable
              disabled={
                savingMem ||
                loadingImpact ||
                applyingImpact ||
                !!impactPreview ||
                correctionMode !== "project-only" ||
                !newMemory.trim()
              }
              onPress={() => void handleAddMemory()}
              style={[styles.addBtn, { backgroundColor: palette.accent }]}
            >
              <Text style={{ color: palette.dockActiveFg, fontSize: 12, fontWeight: "700" }}>
                {savingMem ? "..." : tr("Save", "Simpan")}
              </Text>
            </Pressable>
          </View>

          {impactPreview ? (
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.accent }]}>
              <Text style={[styles.cardBody, { color: palette.text, fontWeight: "600" }]}>
                {impactPreview.hasImpact
                  ? tr(
                      `Impact: ${impactPreview.affectedMemories.length} conflict(s), ${impactPreview.readerAgentIds.length} reader(s), ${impactPreview.potentiallyAffectedRoutines.length} routine(s)`,
                      `Dampak: ${impactPreview.affectedMemories.length} bentrok, ${impactPreview.readerAgentIds.length} pembaca, ${impactPreview.potentiallyAffectedRoutines.length} rutinitas`,
                    )
                  : tr("No conflicting memories in this scope.", "Tidak ada memori bentrok di cakupan ini.")}
              </Text>
              {impactPreview.potentiallyAffectedRoutines.length > 0 ? (
                <Text style={[styles.metaText, { color: palette.textMuted }]}>
                  {tr("Routines (not auto-rescheduled): ", "Rutinitas (tidak dijadwal ulang): ")}
                  {impactPreview.potentiallyAffectedRoutines.map((r) => r.name).join(", ")}
                </Text>
              ) : null}
              <Text style={[styles.metaText, { color: palette.text }]}>
                {impactPreview.targetScope === "shared-global"
                  ? tr("Visible to all agents.", "Terlihat oleh semua agen.")
                  : tr(
                      `Direct shares retained for ${impactPreview.retainedAgentIds.length} agents and ${impactPreview.retainedChannelIds.length} channels. Removed for ${impactPreview.removedAgentIds.length} agents and ${impactPreview.removedChannelIds.length} channels.`,
                      `Akses dipertahankan untuk ${impactPreview.retainedAgentIds.length} agen dan ${impactPreview.retainedChannelIds.length} kanal. Dicabut untuk ${impactPreview.removedAgentIds.length} agen dan ${impactPreview.removedChannelIds.length} kanal.`,
                    )}
              </Text>
              <Pressable
                disabled={applyingImpact}
                onPress={() => void handleApplyScopedCorrection(correctionMode)}
                style={[styles.addBtn, { backgroundColor: palette.accent }]}
              >
                <Text style={{ color: palette.dockActiveFg }}>
                  {tr("Apply reviewed correction", "Terapkan koreksi yang ditinjau")}
                </Text>
              </Pressable>
              <Pressable onPress={resetPreview} style={styles.tabPill}>
                <Text style={{ color: palette.text }}>{tr("Close preview", "Tutup pratinjau")}</Text>
              </Pressable>
            </View>
          ) : null}

          {memories.length === 0 ? (
            <Text style={[styles.emptyText, { color: palette.textMuted }]}>
              {tr("No memories stored for this agent yet.", "Belum ada memori tersimpan.")}
            </Text>
          ) : (
            memories.map((m) => (
              <View
                key={m.id}
                style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Text style={[styles.cardBody, { color: palette.text }]}>{m.content}</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.metaText, { color: palette.textMuted }]}>
                    {m.scope} {m.tags.length > 0 ? `· ${m.tags.join(", ")}` : ""}
                  </Text>
                  <Pressable onPress={() => void handleDeleteMemory(m.id)} hitSlop={8}>
                    <Text style={{ color: palette.danger, fontSize: 11, fontWeight: "600" }}>
                      {tr("Delete", "Hapus")}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </View>
      ) : tab === "skills" ? (
        <View style={{ gap: 8 }}>
          <View style={styles.addRow}>
            <TextInput
              value={skillUrlInput}
              onChangeText={setSkillUrlInput}
              placeholder={tr("owner/repo or https://.../SKILL.md", "owner/repo atau https://.../SKILL.md")}
              placeholderTextColor={palette.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  flex: 1,
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  color: palette.text,
                },
              ]}
            />
            <Pressable
              onPress={() => void handleInstallSkillFromUrl()}
              disabled={installingSkill || !skillUrlInput.trim()}
              style={[
                styles.addBtn,
                {
                  backgroundColor: palette.accent,
                  opacity: installingSkill || !skillUrlInput.trim() ? 0.5 : 1,
                },
              ]}
            >
              <Text style={{ color: "#fff", fontSize: 12, fontWeight: "700" }}>
                {installingSkill ? "..." : tr("Install", "Pasang")}
              </Text>
            </Pressable>
          </View>
          {skills.length === 0 ? (
            <Text style={[styles.emptyText, { color: palette.textMuted }]}>
              {tr("No local skills installed for this agent.", "Belum ada skill lokal untuk agen ini.")}
            </Text>
          ) : (
            skills.map((sk) => {
              const isExpanded = selectedSkillPath === sk.path;
              return (
                <Pressable
                  key={sk.path}
                  onPress={() => void handleToggleSkillDetail(sk.path)}
                  style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}
                >
                  <View style={styles.cardFooter}>
                    <Text style={[styles.cardTitle, { color: palette.text }]}>{sk.name}</Text>
                    <Text style={[styles.metaText, { color: palette.textMuted }]}>
                      {sk.scope} {isExpanded ? "▲" : "▼"}
                    </Text>
                  </View>
                  {sk.description ? (
                    <Text style={[styles.cardBody, { color: palette.textSecondary }]}>{sk.description}</Text>
                  ) : null}
                  {isExpanded ? (
                    <View
                      style={{
                        marginTop: 8,
                        paddingTop: 8,
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: palette.border,
                        gap: 6,
                      }}
                    >
                      {loadingSkillDetail ? (
                        <ActivityIndicator size="small" color={palette.accent} />
                      ) : selectedSkillDetail ? (
                        <>
                          <View style={styles.cardFooter}>
                            <Text
                              style={[
                                styles.metaText,
                                {
                                  color: selectedSkillDetail.securityPassed ? "#2CE58B" : palette.danger,
                                  fontWeight: "600",
                                },
                              ]}
                            >
                              {selectedSkillDetail.securityPassed
                                ? tr("Security OK", "Keamanan OK")
                                : tr("Security Alert", "Peringatan Keamanan")}
                            </Text>
                            {!selectedSkillDetail.readOnly ? (
                              <Pressable onPress={() => void handleDeleteSkill(sk.path)} hitSlop={8}>
                                <Text style={{ color: palette.danger, fontSize: 11, fontWeight: "600" }}>
                                  {tr("Delete", "Hapus")}
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                          <Text
                            style={[
                              styles.monoText,
                              { color: palette.textSecondary, fontSize: 11, lineHeight: 16 },
                            ]}
                          >
                            {selectedSkillDetail.content.slice(0, 1400)}
                            {selectedSkillDetail.content.length > 1400 ? "\n…" : ""}
                          </Text>
                        </>
                      ) : null}
                    </View>
                  ) : null}
                </Pressable>
              );
            })
          )}
        </View>
      ) : tab === "permissions" ? (
        <View style={{ gap: 8 }}>
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>
              {tr("Permission Mode", "Mode Izin")}: {agent.permissionMode.toUpperCase()}
            </Text>
            <Text style={[styles.metaText, { color: palette.textSecondary }]}>
              {agent.permissionMode === "turbo"
                ? tr(
                    "Turbo Mode active — unrestricted autonomous execution without confirmation prompts.",
                    "Mode Turbo aktif — eksekusi otonom bebas penuh tanpa popup konfirmasi.",
                  )
                : tr(
                    `Automation: ${agent.allowAutomation ? "On" : "Off"} · Computer Use: ${agent.computerUse ? "On" : "Off"}`,
                    `Otomasi: ${agent.allowAutomation ? "Aktif" : "Mati"} · Computer Use: ${agent.computerUse ? "Aktif" : "Mati"}`,
                  )}
            </Text>
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>
              {tr("Workspace & Allowed Folders", "Workspace & Folder Diizinkan")}
            </Text>
            <Text style={[styles.monoText, { color: palette.textSecondary }]}>{agent.workspacePath}</Text>
            {agent.allowedFolders.length > 0 ? (
              agent.allowedFolders.map((folder) => (
                <Text key={folder} style={[styles.monoText, { color: palette.textMuted }]}>
                  • {folder}
                </Text>
              ))
            ) : (
              <Text style={[styles.metaText, { color: palette.textMuted }]}>
                {tr("No extra folders mounted.", "Tidak ada folder tambahan.")}
              </Text>
            )}
          </View>
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>
              {tr("Primary Provider & Model", "Provider & Model Utama")}
            </Text>
            <Text style={[styles.monoText, { color: palette.textSecondary }]}>
              {agent.providerId} / {agent.model || "default"} ({agent.reasoningEffort})
            </Text>
          </View>

          <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>
              {tr("Backup Model Failover Chain", "Rantai Model Cadangan")} ({agent.backupModels.length})
            </Text>
            {agent.backupModels.length === 0 ? (
              <Text style={[styles.metaText, { color: palette.textMuted }]}>
                {tr("No per-agent backup models configured.", "Belum ada model cadangan khusus agen ini.")}
              </Text>
            ) : (
              agent.backupModels.map((b, idx) => (
                <Text
                  key={`${b.providerId}-${b.model}-${idx}`}
                  style={[styles.monoText, { color: palette.textSecondary }]}
                >
                  {idx + 1}. {b.providerId} / {b.model}
                </Text>
              ))
            )}
          </View>
        </View>
      )}
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: 11.5,
  },
  closeBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  tabRow: {
    flexDirection: "row",
    gap: 6,
  },
  tabPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  centerBox: {
    paddingVertical: 24,
    alignItems: "center",
  },
  addRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12.5,
  },
  addBtn: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 5,
  },
  cardTitle: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  cardBody: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  cardFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  metaText: {
    fontSize: 11,
  },
  monoText: {
    fontSize: 11.5,
    fontFamily: "monospace",
  },
  emptyText: {
    textAlign: "center",
    fontSize: 12,
    paddingVertical: 18,
  },
  errorText: {
    fontSize: 12,
    marginBottom: 8,
  },
});
