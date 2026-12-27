import {
  type Agent,
  type AvatarAccent,
  type BotShape,
  type CrossAgentActivityAccess,
  type GoalItem,
  listProviders,
  type PermissionMode,
  type ProviderAccount,
  type ProviderAvailability,
} from "@sapbot/contracts";
import { FolderOpen, Trash2, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useI18n } from "../i18n.js";
import { ACCENT_HEX, BotAvatar, BotShapeAndColorPicker } from "./BotAvatar.js";
import { ExpandablePromptEditor } from "./ExpandablePromptEditor.js";
import { GoalsEditor, getValidParentCandidates } from "./GoalsEditor.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { RemoteFolderPickerModal } from "./RemoteFolderPickerModal.js";
import { TurboWarningModal } from "./TurboWarningModal.js";

interface AgentModalProps {
  open: boolean;
  editingAgent: Agent | null;
  agents?: Agent[];
  availability: ProviderAvailability[];
  accounts?: ProviderAccount[];
  isRemote?: boolean;
  defaultProviderId?: string;
  defaultModel?: string;
  defaultBotShape?: BotShape;
  defaultChatColor?: string;
  onClose: () => void;
  onCreated: (agent: Agent) => void;
  onUpdated: (agent: Agent) => void;
  onDeleted: (agentId: string) => void;
  onRefreshProviders?: (forceRefresh?: boolean) => Promise<void> | void;
  onOpenManageProviders?: () => void;
}

export function AgentModal({
  open,
  editingAgent,
  agents = [],
  availability,
  accounts = [],
  isRemote = false,
  defaultProviderId,
  defaultModel,
  defaultBotShape,
  defaultChatColor,
  onClose,
  onCreated,
  onUpdated,
  onDeleted,
  onRefreshProviders,
  onOpenManageProviders,
}: AgentModalProps) {
  const { language, t } = useI18n();
  const providers = listProviders();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [description, setDescription] = useState("");
  const [mandatePolicy, setMandatePolicy] = useState("");
  const [providerId, setProviderId] = useState<string>("claude");
  const [model, setModel] = useState("");
  const [preferredAccountId, setPreferredAccountId] = useState<string | null>(null);
  const [workspacePath, setWorkspacePath] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("workspace-only");
  const [crossAgentActivityAccess, setCrossAgentActivityAccess] = useState<CrossAgentActivityAccess>("full");
  const [accent, setAccent] = useState<AvatarAccent>("sky");
  const [avatarShape, setAvatarShape] = useState<BotShape>(defaultBotShape ?? "bulat");
  const [chatColor, setChatColor] = useState<string>(defaultChatColor ?? ACCENT_HEX.sky);
  const [parentAgentId, setParentAgentId] = useState<string | null>(null);
  const [goals, setGoals] = useState<GoalItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [remoteFolderOpen, setRemoteFolderOpen] = useState(false);
  const [turboWarningOpen, setTurboWarningOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmDelete(false);
    if (editingAgent) {
      setName(editingAgent.name);
      setRole(editingAgent.role);
      setDescription(editingAgent.description ?? "");
      setMandatePolicy(editingAgent.mandatePolicy ?? "");
      setProviderId(editingAgent.providerId);
      setModel(editingAgent.model);
      setPreferredAccountId(editingAgent.preferredAccountId ?? null);
      setWorkspacePath(editingAgent.workspacePath);
      setSystemPrompt(editingAgent.systemPrompt);
      setPermissionMode(editingAgent.permissionMode);
      setCrossAgentActivityAccess(editingAgent.crossAgentActivityAccess ?? "full");
      setAccent(editingAgent.accent);
      setAvatarShape(editingAgent.avatarShape ?? "bulat");
      setChatColor(editingAgent.chatColor ?? ACCENT_HEX[editingAgent.accent] ?? "#71717A");
      setParentAgentId(editingAgent.parentAgentId ?? null);
      setGoals(editingAgent.goals ?? []);
    } else {
      const preferredProvider =
        defaultProviderId && providers.some((p) => p.id === defaultProviderId)
          ? defaultProviderId
          : (availability.find((p) => p.available)?.id ?? "claude");
      const defaultDesc = providers.find((p) => p.id === preferredProvider);
      setName("");
      setRole("");
      setDescription("");
      setMandatePolicy("");
      setProviderId(preferredProvider);
      setModel(
        preferredProvider === defaultProviderId && defaultModel?.trim()
          ? defaultModel.trim()
          : (defaultDesc?.defaultModel ?? ""),
      );
      setPreferredAccountId(null);
      setWorkspacePath("");
      setSystemPrompt("");
      setPermissionMode("workspace-only");
      setCrossAgentActivityAccess("full");
      setAccent("sky");
      setAvatarShape(defaultBotShape ?? "bulat");
      setChatColor(defaultChatColor ?? "#1E1F25");
      setParentAgentId(null);
      setGoals([]);
    }
  }, [open, editingAgent, availability, defaultProviderId, defaultModel, defaultBotShape, defaultChatColor]);

  const selectedProvider = providers.find((p) => p.id === providerId);
  const selectedAvailability = availability.find((a) => a.id === providerId);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError(t("Agent name is required.", "Nama agen wajib diisi."));
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (editingAgent) {
        const updated = await window.sapbot.updateAgent({
          id: editingAgent.id,
          name: name.trim(),
          role: role.trim(),
          description: description.trim(),
          mandatePolicy: mandatePolicy.trim().slice(0, 8000),
          providerId,
          model: model.trim() || selectedProvider?.defaultModel || undefined,
          preferredAccountId,
          systemPrompt: systemPrompt.trim().slice(0, 16000),
          permissionMode,
          crossAgentActivityAccess,
          accent,
          avatarShape,
          chatColor,
          parentAgentId,
          goals,
        });
        onUpdated(updated);
      } else {
        const created = await window.sapbot.createAgent({
          name: name.trim(),
          role: role.trim(),
          description: description.trim() || undefined,
          mandatePolicy: mandatePolicy.trim().slice(0, 8000) || undefined,
          accent,
          avatarShape,
          chatColor,
          providerId,
          model: model.trim() || selectedProvider?.defaultModel || undefined,
          preferredAccountId,
          workspacePath: workspacePath.trim() || undefined,
          systemPrompt: systemPrompt.trim().slice(0, 16000),
          permissionMode,
          crossAgentActivityAccess,
          parentAgentId,
          goals,
        });
        onCreated(created);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to save agent.", "Gagal menyimpan agen."));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!editingAgent) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    try {
      await window.sapbot.deleteAgent(editingAgent.id);
      onDeleted(editingAgent.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Failed to delete agent.", "Gagal menghapus agen."));
    } finally {
      setSaving(false);
    }
  };

  const handleBrowseFolder = async () => {
    setError(null);
    if (isRemote) {
      setRemoteFolderOpen(true);
      return;
    }
    try {
      const dir = await window.sapbot.pickDirectory();
      if (dir) {
        setWorkspacePath(dir);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("Failed to choose workspace folder.", "Gagal memilih folder workspace."),
      );
    }
  };

  return (
    <MotionDialog
      open={open}
      onClose={onClose}
      panelClassName="flex max-h-[90vh] w-full max-w-2xl"
      ariaLabel={editingAgent ? t("Edit Agent", "Edit Agen") : t("Create New Agent", "Buat Agen Baru")}
    >
      <div className="k3-pane flex max-h-[90vh] w-full flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-[var(--k3-text-primary)]">
              {editingAgent ? t("Edit Agent", "Edit Agen") : t("Create New Agent", "Buat Agen Baru")}
            </h2>
            <p className="text-xs text-[var(--k3-text-secondary)]">
              {t(
                "Each agent gets an isolated workspace, thread memory, and independent queue.",
                "Setiap agen mendapatkan workspace terisolasi, memori thread, dan antrean mandiri.",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close modal", "Tutup modal")}
            className="rounded-[8px] p-1.5 text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {error && (
            <div className="rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2 text-xs text-[#E5484D]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="agent-name"
                className="mb-1 block text-xs font-medium text-[var(--k3-text-secondary)]"
              >
                {t("Name", "Nama")}
              </label>
              <input
                id="agent-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("e.g. Fullstack Architect", "mis. Arsitek Fullstack")}
                className="k3-input w-full px-3 py-2"
                required
              />
            </div>

            <div>
              <label
                htmlFor="agent-role"
                className="mb-1 block text-xs font-medium text-[var(--k3-text-secondary)]"
              >
                {t("Role / Specialty", "Peran / Spesialisasi")}
              </label>
              <input
                id="agent-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder={t("e.g. TypeScript & Trading Systems", "mis. TypeScript & Sistem Otomasi")}
                className="k3-input w-full px-3 py-2"
              />
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-[var(--k3-text-secondary)]">
              {t("AI Provider & Model", "Penyedia & Model AI")}
            </span>
            <ProviderModelPicker
              variant="inline"
              providerId={providerId}
              model={model || selectedProvider?.defaultModel || ""}
              availability={availability}
              accounts={accounts}
              selectedAccountId={preferredAccountId}
              onRefreshProviders={onRefreshProviders}
              onOpenManageProviders={onOpenManageProviders}
              onSelect={(nextProviderId, nextModelId) => {
                if (nextProviderId !== providerId) {
                  setPreferredAccountId(null);
                }
                setProviderId(nextProviderId);
                setModel(nextModelId);
              }}
              onSelectAccount={setPreferredAccountId}
            />
            {selectedAvailability?.note && (
              <p className="mt-1.5 text-[11px] text-[var(--k3-text-secondary)]">
                {selectedAvailability.note}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="agent-workspace"
              className="mb-1 block text-xs font-medium text-[var(--k3-text-secondary)]"
            >
              {t("Workspace Folder ", "Folder Workspace ")}
              {editingAgent
                ? t("(fixed after creation)", "(tetap setelah dibuat)")
                : t("(optional)", "(opsional)")}
            </label>
            <div className="flex gap-2">
              <input
                id="agent-workspace"
                value={workspacePath}
                readOnly={Boolean(editingAgent)}
                onChange={(e) => setWorkspacePath(e.target.value)}
                placeholder="~/SapBot/Agents/<auto>"
                className="k3-input flex-1 px-3 py-2 text-xs read-only:opacity-70"
              />
              {!editingAgent && (
                <button
                  type="button"
                  onClick={handleBrowseFolder}
                  className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  {t("Choose", "Pilih")}
                </button>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="border-t border-[var(--k3-border-subtle)] pt-3">
              <div className="k3-eyebrow mb-1.5">{t("Execution Safety", "Izin Eksekusi")}</div>
              <label
                htmlFor="agent-perm"
                className="mb-1 block text-xs font-medium text-[var(--k3-text-secondary)]"
              >
                {t("Permission Mode", "Mode Izin")}
              </label>
              <select
                id="agent-perm"
                value={permissionMode}
                onChange={(e) => {
                  const next = e.target.value as PermissionMode;
                  if (next === "turbo" && permissionMode !== "turbo") {
                    setTurboWarningOpen(true);
                    return;
                  }
                  setPermissionMode(next);
                }}
                className="k3-input w-full px-3 py-2"
              >
                <option value="workspace-only">
                  {t("Smart Workspace (Recommended)", "Smart Workspace (Disarankan)")}
                </option>
                <option value="ask">
                  {t("Conservative (Ask Before Acting)", "Ketat (Tanya Sebelum Aksi)")}
                </option>
                <option value="full-access">{t("Full Access (Autonomous)", "Akses Penuh (Otonom)")}</option>
                <option value="turbo">
                  {t(
                    "Turbo Mode (Unprompted · Dangerous & External)",
                    "Mode Turbo (Tanpa Tanya · Shell & Aksi Eksternal)",
                  )}
                </option>
              </select>

              <label
                htmlFor="agent-cross-agent-access"
                className="mb-1 mt-3 block text-xs font-medium text-[var(--k3-text-secondary)]"
              >
                {t("Cross-Agent Activity Visibility", "Akses Aktivitas Antar-Agen")}
              </label>
              <select
                id="agent-cross-agent-access"
                value={crossAgentActivityAccess}
                onChange={(e) => setCrossAgentActivityAccess(e.target.value as CrossAgentActivityAccess)}
                className="k3-input w-full px-3 py-2"
              >
                <option value="full">
                  {t(
                    "Full Activity (Transcripts, Routines & Shared Memories)",
                    "Aktivitas Penuh (Transkrip, Rutinitas & Memori Bersama)",
                  )}
                </option>
                <option value="progress-only">
                  {t(
                    "Progress Only (Status, Routines & Shared Memories — Hide Private Chats)",
                    "Progres Saja (Status, Rutinitas & Memori Bersama — Sembunyikan Chat Pribadi)",
                  )}
                </option>
                <option value="off">
                  {t(
                    "Private (Block Other Agents from Reading Activity)",
                    "Privat (Blokir Agen Lain Membaca Aktivitas)",
                  )}
                </option>
              </select>
            </div>

            <div className="border-t border-[var(--k3-border-subtle)] pt-3">
              <div className="k3-eyebrow mb-2">{t("Bot Appearance", "Tampilan Bot")}</div>
              <div className="k3-surface p-3">
                <div className="mb-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <BotAvatar accent={accent} shape={avatarShape} color={chatColor} size={34} />
                    <div>
                      <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                        {name.trim() || t("Bot Preview", "Pratinjau Bot")}
                      </div>
                      <div className="text-[10.5px] text-[var(--k3-text-secondary)]">
                        {t("Preview with live shape & contrast", "Pratinjau bentuk & kontras mata otomatis")}
                      </div>
                    </div>
                  </div>
                </div>
                <BotShapeAndColorPicker
                  compact
                  language={language}
                  shape={avatarShape}
                  color={chatColor}
                  onChangeShape={setAvatarShape}
                  onChangeColor={setChatColor}
                />
              </div>
            </div>
          </div>

          <ExpandablePromptEditor
            id="agent-description"
            label={t("Description (optional)", "Deskripsi (opsional)")}
            modalTitle={t("Agent Description", "Deskripsi Agen")}
            rows={2}
            value={description}
            onChange={setDescription}
            submitFormOnModEnter
            placeholder={t(
              "What this agent specializes in and when collaborators should delegate to it...",
              "Keahlian utama agen ini dan kapan rekan tim perlu mendelegasikan tugas...",
            )}
          />

          <ExpandablePromptEditor
            id="agent-prompt"
            label={t("System Instructions (optional)", "Instruksi Sistem (opsional)")}
            modalTitle={t("Agent System Instructions", "Instruksi Sistem Agen")}
            rows={4}
            maxLength={16000}
            value={systemPrompt}
            onChange={setSystemPrompt}
            submitFormOnModEnter
            placeholder={t(
              "Core instructions, tone, or workflow rules...",
              "Instruksi utama, gaya bahasa, atau aturan alur kerja...",
            )}
          />

          <ExpandablePromptEditor
            id="agent-mandate"
            label={t("Owner Mandate Policy (optional)", "Kebijakan Mandat Owner (opsional)")}
            modalTitle={t("Owner Mandate Policy", "Kebijakan Mandat Owner")}
            rows={2}
            maxLength={8000}
            value={mandatePolicy}
            onChange={setMandatePolicy}
            submitFormOnModEnter
            placeholder={t(
              "Non-negotiable Owner rules injected ahead of agent instructions...",
              "Aturan wajib Owner yang selalu disisipkan di atas instruksi agen...",
            )}
          />

          {agents.length > 0 ? (
            <div>
              <label
                htmlFor="agent-parent"
                className="mb-1 block text-xs font-medium text-[var(--k3-text-secondary)]"
              >
                {t("Reports To (Org Hierarchy)", "Melapor Ke (Hierarki Tim)")}
              </label>
              <select
                id="agent-parent"
                value={parentAgentId ?? ""}
                onChange={(e) => setParentAgentId(e.target.value || null)}
                className="k3-input w-full px-3 py-2 text-xs"
              >
                <option value="">{t("Top-level / Direct to Owner", "Puncak / Langsung ke Owner")}</option>
                {getValidParentCandidates(editingAgent?.id ?? null, agents).map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name}
                    {candidate.role ? ` (${candidate.role})` : ""}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <GoalsEditor goals={goals} onChange={setGoals} />

          <div className="flex items-center justify-between border-t border-[var(--k3-border-subtle)] pt-4">
            {editingAgent ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={saving}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] border px-3 py-2 text-xs font-medium transition disabled:opacity-50 ${
                    confirmDelete
                      ? "sapbot-solid-accent border-[#E5484D] bg-[#E5484D] text-white hover:opacity-90"
                      : "k3-cta-danger"
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {confirmDelete
                    ? t("Confirm Delete Agent", "Konfirmasi Hapus Agen")
                    : t("Delete Agent", "Hapus Agen")}
                </button>
                {confirmDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg px-2 py-1.5 text-xs text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                )}
              </div>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="k3-cta-secondary sapbot-press px-3.5 py-2 text-xs"
              >
                {t("Cancel", "Batal")}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="k3-cta-primary sapbot-press px-4 py-2 text-xs transition disabled:opacity-50"
              >
                {saving
                  ? t("Saving...", "Menyimpan...")
                  : editingAgent
                    ? t("Save Changes", "Simpan Perubahan")
                    : t("Create Agent", "Buat Agen")}
              </button>
            </div>
          </div>
        </form>
      </div>
      <RemoteFolderPickerModal
        open={remoteFolderOpen}
        initialPath={workspacePath.trim() || undefined}
        onSelect={(chosen) => setWorkspacePath(chosen)}
        onClose={() => setRemoteFolderOpen(false)}
      />
      <TurboWarningModal
        open={turboWarningOpen}
        scope="agent"
        targetName={name.trim() || editingAgent?.name}
        onCancel={() => setTurboWarningOpen(false)}
        onConfirm={() => {
          setTurboWarningOpen(false);
          setPermissionMode("turbo");
        }}
      />
    </MotionDialog>
  );
}
