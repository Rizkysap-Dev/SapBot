import {
  type Agent,
  type AgentGovernanceDraft,
  BOT_COLOR_PRESETS,
  BOT_SHAPES,
  findModelOption,
  type ProviderAccount,
  type ProviderAvailability,
  type ReasoningEffort,
  type UpdateAgentInput,
  type UsageSummary,
} from "@sapbot/contracts";
import {
  ArrowLeftRight,
  Bell,
  Brain,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  Folder,
  FolderOpen,
  Globe,
  Lock,
  Pencil,
  Share2,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import {
  buildUsageByAccountMap,
  formatCompactTokens,
  getAccountPrimaryName,
  getAccountUsageBreakdown,
} from "../../utils/account-format";
import { BotAvatar, BotShapeAndColorPicker, resolveAgentAccentColor } from "../BotAvatar.js";
import { GoalsEditor, getValidParentCandidates } from "../GoalsEditor.js";
import { ProviderModelPicker } from "../ProviderModelPicker";
import type { InspectorSubPage } from "../RightInspector.js";

function InspectorLinkRow({
  icon,
  label,
  value,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="k3-row-hover flex w-full items-center justify-between gap-2 border-t border-[var(--k3-border-subtle)] px-3 py-2.5 text-left text-xs first:border-t-0"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 text-[var(--k3-text-primary)]">
        <span className="shrink-0">{icon}</span>
        <span className="truncate font-medium">{label}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1 text-[var(--k3-text-tertiary)]">
        {value ? <span className="max-w-[96px] truncate text-[11px]">{value}</span> : null}
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
      </div>
    </button>
  );
}

export interface AgentSettingsTabProps {
  agent: Agent;
  allAgents?: Agent[];
  providers: ProviderAvailability[];
  accounts: ProviderAccount[];
  usageSummary: UsageSummary | null;
  hiddenModels?: string[];
  memoriesCount: number;
  skillsCount: number;
  filesCount: number;
  sharedKvCount: number;
  dataTablesCount: number;
  routinesCount: number;
  browserActive: boolean;
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onDeleteAgent?: (agentId: string) => Promise<void> | void;
  onOpenManageProviders: () => void;
  onRefreshProviders?: (forceRefresh?: boolean) => Promise<void> | void;
  onOpenPage: (page: InspectorSubPage) => void;
  onLoadDataTables: () => Promise<void>;
  onFlashSave: (text: string) => void;
  onSetError?: (err: string | null) => void;
  governanceDrafts?: AgentGovernanceDraft[];
  onReviewGovernanceDraft?: (draft: AgentGovernanceDraft) => void;
}

export function AgentSettingsTab({
  agent,
  allAgents = [],
  providers,
  accounts,
  usageSummary,
  hiddenModels,
  memoriesCount,
  skillsCount,
  filesCount,
  sharedKvCount,
  dataTablesCount,
  routinesCount,
  browserActive,
  onUpdateAgent,
  onDeleteAgent,
  onOpenManageProviders,
  onRefreshProviders,
  onOpenPage,
  onLoadDataTables,
  onFlashSave,
  onSetError,
  governanceDrafts = [],
  onReviewGovernanceDraft,
}: AgentSettingsTabProps) {
  const { language, t } = useI18n();

  const saveAgentPatch = async (patch: UpdateAgentInput, flashLabel?: string) => {
    try {
      onSetError?.(null);
      await onUpdateAgent(patch);
      if (flashLabel) onFlashSave(flashLabel);
    } catch (err) {
      onSetError?.(
        err instanceof Error
          ? err.message
          : t("Failed to save agent changes.", "Gagal menyimpan perubahan agen."),
      );
    }
  };
  const [nameDraft, setNameDraft] = useState(agent.name);
  const [roleDraft, setRoleDraft] = useState(agent.role);
  const [descriptionDraft, setDescriptionDraft] = useState(agent.description ?? "");
  const [mandateDraft, setMandateDraft] = useState(agent.mandatePolicy ?? "");
  const [instructionsDraft, setInstructionsDraft] = useState(agent.systemPrompt);
  const [avatarEditorOpen, setAvatarEditorOpen] = useState(false);
  const [colorThemeMode, setColorThemeMode] = useState<"dark" | "light">("dark");
  const [confirmDeleteAgent, setConfirmDeleteAgent] = useState(false);

  useEffect(() => {
    setNameDraft(agent.name);
    setRoleDraft(agent.role);
    setDescriptionDraft(agent.description ?? "");
    setMandateDraft(agent.mandatePolicy ?? "");
    setInstructionsDraft(agent.systemPrompt);
    setConfirmDeleteAgent(false);
  }, [agent.id, agent.name, agent.role, agent.description, agent.mandatePolicy, agent.systemPrompt]);

  const resolvedColor = resolveAgentAccentColor(agent.accent, agent.chatColor);
  const permissionLabels: Record<Agent["permissionMode"], string> = {
    "workspace-only": t("Workspace only", "Hanya ruang kerja"),
    ask: t("Ask before acting", "Tanya sebelum bertindak"),
    "full-access": t("Full access", "Akses penuh"),
    turbo: t("Turbo Mode", "Mode Turbo"),
  };

  return (
    <div className="space-y-4">
      <div className="k3-surface space-y-3 rounded-2xl p-3.5">
        <div className="flex flex-col items-center pt-1">
          <div className="relative">
            <BotAvatar
              accent={agent.accent}
              shape={agent.avatarShape}
              color={colorThemeMode === "light" ? (agent.chatColorLight ?? agent.chatColor) : agent.chatColor}
              size={54}
              running={agent.status === "running"}
            />
            <button
              type="button"
              onClick={() => setAvatarEditorOpen((v) => !v)}
              title={t("Customize avatar & color", "Ubah avatar & warna")}
              className="k3-elevated absolute -right-1 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full text-[var(--k3-text-primary)] shadow hover:border-[var(--k3-border-strong)]"
            >
              <Pencil className="h-3 w-3" />
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="space-y-1">
            <label
              htmlFor="agent-settings-name"
              className="block px-0.5 text-[11px] font-medium text-[var(--k3-text-tertiary)]"
            >
              {t("Name", "Nama")}
            </label>
            <input
              id="agent-settings-name"
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={() => {
                if (nameDraft.trim() && nameDraft.trim() !== agent.name) {
                  void saveAgentPatch({ id: agent.id, name: nameDraft.trim() }, t("Saved", "Disimpan"));
                }
              }}
              placeholder={t("Agent Name", "Nama Agen")}
              className="k3-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="agent-settings-title"
              className="block px-0.5 text-[11px] font-medium text-[var(--k3-text-tertiary)]"
            >
              {t("Title", "Judul")}
            </label>
            <input
              id="agent-settings-title"
              type="text"
              value={roleDraft}
              onChange={(e) => setRoleDraft(e.target.value)}
              onBlur={() => {
                if (roleDraft.trim() !== agent.role) {
                  void saveAgentPatch({ id: agent.id, role: roleDraft.trim() }, t("Saved", "Disimpan"));
                }
              }}
              placeholder={t(
                "Short role summary (e.g. Fleet Builder)",
                "Ringkasan peran singkat (mis. Perancang Agen)",
              )}
              className="k3-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="agent-settings-description"
              className="block px-0.5 text-[11px] font-medium text-[var(--k3-text-tertiary)]"
            >
              {t("Description", "Deskripsi")}
            </label>
            <textarea
              id="agent-settings-description"
              rows={3}
              value={descriptionDraft}
              onChange={(e) => setDescriptionDraft(e.target.value)}
              onBlur={() => {
                if (descriptionDraft !== (agent.description ?? "")) {
                  void saveAgentPatch(
                    { id: agent.id, description: descriptionDraft },
                    t("Saved", "Disimpan"),
                  );
                }
              }}
              placeholder={t(
                "What this agent specializes in and when collaborators should delegate to it...",
                "Keahlian utama agen ini dan kapan rekan tim harus mendelegasikan tugas...",
              )}
              className="k3-input w-full rounded-xl p-2.5 text-xs leading-relaxed"
            />
          </div>

          {allAgents.length > 1 ? (
            <div className="space-y-1">
              <label
                htmlFor="agent-settings-parent"
                className="block px-0.5 text-[11px] font-medium text-[var(--k3-text-tertiary)]"
              >
                {t("Reports To", "Melapor Ke")}
              </label>
              <select
                id="agent-settings-parent"
                value={agent.parentAgentId ?? ""}
                onChange={(e) => {
                  void saveAgentPatch(
                    {
                      id: agent.id,
                      parentAgentId: e.target.value || null,
                    },
                    t("Saved", "Disimpan"),
                  );
                }}
                className="k3-input w-full rounded-xl px-3 py-2 text-xs"
              >
                <option value="">{t("Direct to Owner", "Langsung ke Owner")}</option>
                {getValidParentCandidates(agent.id, allAgents).map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                    {candidate.role ? ` (${candidate.role})` : ""}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <GoalsEditor
            goals={agent.goals ?? []}
            onChange={(nextGoals) => {
              void saveAgentPatch({ id: agent.id, goals: nextGoals }, t("Saved", "Disimpan"));
            }}
          />
        </div>

        {avatarEditorOpen ? (
          <div className="space-y-2.5 border-t border-[var(--k3-border-subtle)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="k3-eyebrow">{t("Shape & Color", "Bentuk & Warna")}</span>
              <div className="flex items-center gap-1.5">
                <div className="k3-elevated inline-flex rounded-lg p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setColorThemeMode("dark")}
                    className={`rounded-md px-2 py-0.5 font-medium transition ${
                      colorThemeMode === "dark"
                        ? "sapbot-active-chip font-semibold"
                        : "text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                    }`}
                  >
                    {t("Dark", "Gelap")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setColorThemeMode("light")}
                    className={`rounded-md px-2 py-0.5 font-medium transition ${
                      colorThemeMode === "light"
                        ? "sapbot-active-chip font-semibold"
                        : "text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                    }`}
                  >
                    {t("Light", "Terang")}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextColor =
                      BOT_COLOR_PRESETS[Math.floor(Math.random() * BOT_COLOR_PRESETS.length)]?.hex ??
                      resolvedColor;
                    const nextShape =
                      BOT_SHAPES[Math.floor(Math.random() * BOT_SHAPES.length)]?.id ?? "bulat";
                    void saveAgentPatch(
                      {
                        id: agent.id,
                        avatarShape: nextShape,
                        chatColor: nextColor,
                      },
                      t("Shuffled", "Diacak"),
                    );
                  }}
                  title={t("Shuffle shape & color", "Acak bentuk & warna")}
                  className="k3-cta-secondary rounded-lg p-1"
                >
                  <Shuffle className="h-3 w-3" />
                </button>
              </div>
            </div>

            <BotShapeAndColorPicker
              compact
              language={language}
              shape={agent.avatarShape ?? "bulat"}
              color={colorThemeMode === "light" ? (agent.chatColorLight ?? resolvedColor) : resolvedColor}
              onChangeShape={(nextShape) => void saveAgentPatch({ id: agent.id, avatarShape: nextShape })}
              onChangeColor={(hex) =>
                void saveAgentPatch(
                  colorThemeMode === "light"
                    ? { id: agent.id, chatColorLight: hex }
                    : { id: agent.id, chatColor: hex },
                )
              }
            />
          </div>
        ) : null}
      </div>

      {(() => {
        const pendingDrafts = governanceDrafts.filter(
          (draft) => draft.agentId === agent.id && draft.status === "pending",
        );
        if (pendingDrafts.length === 0) return null;
        return (
          <div className="space-y-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-200">
                <Lock className="h-3.5 w-3.5 text-amber-300" />
                {t("Pending Governance Draft", "Draf Tata Kelola Menunggu Persetujuan")}
              </div>
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                {pendingDrafts.length}
              </span>
            </div>
            {pendingDrafts.map((draft) => (
              <div
                key={draft.id}
                className="k3-surface space-y-1.5 rounded-xl border border-amber-500/25 p-2.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2 text-[var(--k3-text-secondary)]">
                  <span>
                    {t("Proposed by", "Diusulkan oleh")}{" "}
                    <strong className="text-[var(--k3-text-primary)]">{draft.proposedByAgentName}</strong>
                  </span>
                  <span className="text-[10px] text-amber-200/80">{draft.sourceTool}</span>
                </div>
                <div className="line-clamp-2 font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                  {draft.proposedMandatePolicy.trim() ||
                    (draft.proposedSystemPromptLocked
                      ? t("Requests system prompt lock", "Meminta penguncian system prompt")
                      : t("Governance proposal", "Usulan tata kelola"))}
                </div>
                {onReviewGovernanceDraft ? (
                  <button
                    type="button"
                    onClick={() => onReviewGovernanceDraft(draft)}
                    className="w-full rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-950 transition hover:bg-amber-400"
                  >
                    {t("Review Full Draft & Enter Admin PIN", "Tinjau Draf Penuh & Masukkan Admin PIN")}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        );
      })()}

      <div className="k3-surface space-y-2 rounded-2xl p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="k3-eyebrow text-[var(--k3-text-secondary)]">
              {t("Owner Mandate & Safety Lock", "Mandat Owner & Kunci Keamanan")}
            </div>
            <p className="text-[10px] text-[var(--k3-text-tertiary)]">
              {t(
                "Locked against agent self-edit tools; Admin PIN required on remote hosts.",
                "Dilindungi dari perubahan oleh tool agen; butuh Admin PIN di host remote.",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const nextLocked = !agent.systemPromptLocked;
              void saveAgentPatch(
                { id: agent.id, systemPromptLocked: nextLocked },
                nextLocked
                  ? t("Instructions locked by Owner", "Instruksi dikunci Owner")
                  : t("Instructions lock disabled", "Kunci instruksi dimatikan"),
              );
            }}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
              agent.systemPromptLocked
                ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
                : "k3-cta-secondary"
            }`}
          >
            {agent.systemPromptLocked
              ? t("Prompt Locked", "Prompt Terkunci")
              : t("Lock Prompt", "Kunci Prompt")}
          </button>
        </div>
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[10px] font-medium text-[var(--k3-text-tertiary)]">
            {t("Owner Core Mandate Policy", "Kebijakan Mandat Inti Owner")}
          </span>
          <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
            {mandateDraft.length}/8,000
          </span>
        </div>
        <textarea
          rows={2}
          maxLength={8000}
          value={mandateDraft}
          onChange={(e) => setMandateDraft(e.target.value.slice(0, 8000))}
          onBlur={() => {
            const clipped = mandateDraft.slice(0, 8000);
            if (clipped !== (agent.mandatePolicy ?? "")) {
              void saveAgentPatch(
                { id: agent.id, mandatePolicy: clipped },
                t("Owner mandate saved", "Mandat Owner disimpan"),
              );
            }
          }}
          placeholder={t(
            "Non-negotiable Owner rules injected ahead of agent instructions...",
            "Aturan wajib dari Owner yang selalu disisipkan di atas instruksi agen...",
          )}
          className="k3-input w-full rounded-xl p-2 text-xs"
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-1">
          <span className="k3-eyebrow">
            {t("Instructions", "Instruksi")}
            {agent.systemPromptLocked ? (
              <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] text-amber-300">
                {t("Locked", "Terkunci")}
              </span>
            ) : null}
          </span>
          <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
            {instructionsDraft.length}/16,000
          </span>
        </div>
        <textarea
          rows={3}
          value={instructionsDraft}
          onChange={(e) => setInstructionsDraft(e.target.value)}
          onBlur={() => {
            if (instructionsDraft !== agent.systemPrompt) {
              void saveAgentPatch(
                { id: agent.id, systemPrompt: instructionsDraft },
                t("Instructions saved", "Instruksi disimpan"),
              );
            }
          }}
          placeholder={t(
            "Write custom instructions, coding conventions, or persona rules for this agent...",
            "Tulis instruksi khusus, konvensi kode, atau aturan persona untuk agen ini...",
          )}
          className="k3-input w-full rounded-xl p-2.5 text-xs"
        />
      </div>

      <div className="space-y-1.5">
        <div className="k3-eyebrow px-1">{t("Brain", "Otak Model")}</div>
        <div className="k3-surface overflow-hidden rounded-2xl">
          <div className="border-b border-[var(--k3-border-subtle)] p-2.5">
            <div className="mb-1.5 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs text-[var(--k3-text-secondary)]">
                <Cpu className="h-3.5 w-3.5 text-emerald-400" />
                <span>{t("Primary Model", "Model Utama")}</span>
              </div>
              <button
                type="button"
                onClick={onOpenManageProviders}
                className="text-[10px] font-medium text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
              >
                {t("Subscriptions & Keys", "Langganan & Kunci")}
              </button>
            </div>
            <ProviderModelPicker
              variant="inline"
              providerId={agent.providerId}
              model={agent.model}
              availability={providers}
              hiddenModels={hiddenModels}
              accounts={accounts}
              selectedAccountId={agent.preferredAccountId ?? null}
              onSelect={(nextProv, nextMod) => {
                void saveAgentPatch(
                  {
                    id: agent.id,
                    providerId: nextProv,
                    model: nextMod,
                    ...(nextProv !== agent.providerId ? { preferredAccountId: null } : {}),
                  },
                  t("Model updated", "Model diperbarui"),
                );
              }}
              onSelectAccount={(nextAccountId) => {
                void saveAgentPatch(
                  {
                    id: agent.id,
                    preferredAccountId: nextAccountId,
                  },
                  t("Account updated", "Akun diperbarui"),
                );
              }}
              onOpenManageProviders={onOpenManageProviders}
              onRefreshProviders={onRefreshProviders}
            />
          </div>

          {(() => {
            const provAccounts = accounts.filter((a) => a.providerId === agent.providerId);
            if (provAccounts.length === 0) return null;
            const usageMap = buildUsageByAccountMap(usageSummary);
            return (
              <div className="flex items-center justify-between gap-2.5 border-b border-[var(--k3-border-subtle)] px-3 py-2.5">
                <span className="shrink-0 text-xs text-[var(--k3-text-tertiary)]">
                  {t("Account / Email", "Akun / Email")}
                </span>
                <select
                  aria-label={t("Preferred account", "Akun pilihan")}
                  value={agent.preferredAccountId ?? ""}
                  onChange={(e) => {
                    const val = e.target.value.trim() || null;
                    void saveAgentPatch(
                      { id: agent.id, preferredAccountId: val },
                      t("Account updated", "Akun diperbarui"),
                    );
                  }}
                  className="k3-input min-w-0 max-w-[126px] truncate rounded-lg px-2 py-1 text-[11px]"
                >
                  <option value="">
                    {t("Auto (Active + Pool Rotation)", "Otomatis (Aktif + Rotasi Pool)")}
                  </option>
                  {provAccounts.map((acc) => {
                    const stats = getAccountUsageBreakdown(acc, usageMap);
                    const totalTok = stats.sapbotTokens + stats.cliTokens;
                    return (
                      <option key={acc.id} value={acc.id}>
                        {getAccountPrimaryName(acc)}
                        {totalTok > 0 ? ` (${formatCompactTokens(totalTok)} tok)` : ""}
                      </option>
                    );
                  })}
                </select>
              </div>
            );
          })()}

          <div className="space-y-1.5 border-b border-[var(--k3-border-subtle)] px-3 py-2.5">
            <span className="block text-xs text-[var(--k3-text-tertiary)]">
              {t("Reasoning effort", "Tingkat penalaran")}
            </span>
            <div className="grid grid-cols-4 gap-0.5 rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-0.5 text-[10px]">
              {(
                findModelOption(
                  agent.providerId,
                  agent.model,
                  providers.find((p) => p.id === agent.providerId)?.models,
                )?.supportedReasoningEfforts ??
                (["low", "medium", "high", "max"] as readonly ReasoningEffort[])
              ).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => void saveAgentPatch({ id: agent.id, reasoningEffort: level })}
                  className={`truncate rounded-md px-1.5 py-1 text-center font-semibold capitalize transition ${
                    agent.reasoningEffort === level
                      ? "sapbot-active-chip font-semibold"
                      : "text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-3 py-2">
            <div className="flex items-center gap-1.5 text-xs text-[var(--k3-text-tertiary)]">
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              <span>{t("Fast mode", "Mode cepat")}</span>
            </div>
            <button
              type="button"
              onClick={() => void saveAgentPatch({ id: agent.id, fastMode: !agent.fastMode })}
              className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold transition ${
                agent.fastMode
                  ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40"
                  : "k3-elevated text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
              }`}
            >
              {agent.fastMode ? t("Fast ON", "Cepat AKTIF") : t("Standard", "Standar")}
            </button>
          </div>

          <InspectorLinkRow
            icon={<ArrowLeftRight className="h-3.5 w-3.5 text-[var(--k3-text-tertiary)]" />}
            label={t("Backup models", "Model cadangan")}
            value={
              agent.backupModels.length > 0
                ? t(`${agent.backupModels.length} configured`, `${agent.backupModels.length} diatur`)
                : t("None", "Tidak ada")
            }
            onClick={() => onOpenPage("backup-models")}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="k3-eyebrow px-1">{t("What it knows", "Pengetahuan")}</div>
        <div className="k3-surface overflow-hidden rounded-2xl">
          <InspectorLinkRow
            icon={<Brain className="h-3.5 w-3.5 text-violet-400" />}
            label={t("Memories", "Memori")}
            value={String(memoriesCount)}
            onClick={() => onOpenPage("memories")}
          />
          <InspectorLinkRow
            icon={<Sparkles className="h-3.5 w-3.5 text-amber-400" />}
            label={t("Skills", "Keahlian")}
            value={String(skillsCount)}
            onClick={() => onOpenPage("skills")}
          />
          <InspectorLinkRow
            icon={<Folder className="h-3.5 w-3.5 text-emerald-400" />}
            label={t("Workspace files", "File ruang kerja")}
            value={String(filesCount)}
            onClick={() => onOpenPage("files")}
          />
          <InspectorLinkRow
            icon={<Share2 className="h-3.5 w-3.5 text-[var(--k3-text-tertiary)]" />}
            label={t("Mailbox & Shared KV", "Kotak Surat & KV Bersama")}
            value={String(sharedKvCount)}
            onClick={() => onOpenPage("shared")}
          />
          <InspectorLinkRow
            icon={<Database className="h-3.5 w-3.5 text-emerald-400" />}
            label={t("Shared SQLite tables", "Tabel SQLite Bersama")}
            value={String(dataTablesCount)}
            onClick={() => {
              void onLoadDataTables();
              onOpenPage("data-tables");
            }}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="k3-eyebrow px-1">{t("What it does", "Kemampuan")}</div>
        <div className="k3-surface overflow-hidden rounded-2xl">
          <InspectorLinkRow
            icon={<Clock className="h-3.5 w-3.5 text-emerald-400" />}
            label={t("Routines & Cron", "Rutinitas & Cron")}
            value={String(routinesCount)}
            onClick={() => onOpenPage("routines")}
          />
          <InspectorLinkRow
            icon={<Globe className="h-3.5 w-3.5 text-cyan-400" />}
            label={t("Embedded Browser & CDP", "Peramban Tersemat & CDP")}
            value={browserActive ? t("Active", "Aktif") : t("Open", "Buka")}
            onClick={() => onOpenPage("browser")}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="k3-eyebrow px-1">{t("Rules", "Aturan")}</div>
        <div className="k3-surface overflow-hidden rounded-2xl">
          <InspectorLinkRow
            icon={<ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />}
            label={t("Permissions", "Izin")}
            value={permissionLabels[agent.permissionMode]}
            onClick={() => onOpenPage("permissions")}
          />
          <InspectorLinkRow
            icon={<FolderOpen className="h-3.5 w-3.5 text-amber-400" />}
            label={t("Folders", "Folder")}
            value={
              agent.allowedFolders.length > 0
                ? t(`+${agent.allowedFolders.length} folders`, `+${agent.allowedFolders.length} folder`)
                : t("Workspace", "Ruang Kerja")
            }
            onClick={() => onOpenPage("folders")}
          />
          <InspectorLinkRow
            icon={<SlidersHorizontal className="h-3.5 w-3.5 text-[var(--k3-text-tertiary)]" />}
            label={t("Advanced", "Lanjutan")}
            value=""
            onClick={() => onOpenPage("advanced")}
          />
        </div>
      </div>

      <div className="k3-surface overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--k3-text-secondary)]">
            <Bell className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
            <span className="truncate">{t("Notifications", "Notifikasi")}</span>
          </div>
          <select
            aria-label={t("Notifications", "Notifikasi")}
            value={agent.notificationLevel}
            onChange={(e) =>
              void saveAgentPatch({
                id: agent.id,
                notificationLevel: e.target.value as Agent["notificationLevel"],
              })
            }
            className="k3-input min-w-0 max-w-[140px] shrink-0 truncate rounded-lg px-2.5 py-1 text-[11px]"
          >
            <option value="default">{t("Follow computer", "Ikuti komputer")}</option>
            <option value="all">{t("All messages", "Semua pesan")}</option>
            <option value="mentions">{t("Mentions only", "Hanya penyebutan")}</option>
            <option value="muted">{t("Muted", "Dibisukan")}</option>
          </select>
        </div>
      </div>

      {onDeleteAgent && (
        <div>
          {!confirmDeleteAgent ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteAgent(true)}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-300 transition hover:border-rose-500/50 hover:bg-rose-500/15"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {t("Delete Agent", "Hapus Agen")} · {agent.name}
              </span>
            </button>
          ) : (
            <div className="space-y-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3">
              <p className="text-center text-[11px] text-rose-200">
                {t("Permanently delete", "Hapus permanen")} <strong>{agent.name}</strong>{" "}
                {t("and its threads?", "dan semua utasnya?")}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAgent(false)}
                  className="k3-cta-secondary flex-1 rounded-xl py-1.5 text-xs font-medium"
                >
                  {t("Cancel", "Batal")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteAgent(false);
                    void onDeleteAgent(agent.id);
                  }}
                  className="sapbot-solid-accent flex-1 rounded-xl bg-rose-600 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  {t("Confirm Delete", "Konfirmasi Hapus")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
