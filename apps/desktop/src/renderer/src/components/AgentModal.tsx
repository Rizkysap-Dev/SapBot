import {
  type Agent,
  type AvatarAccent,
  type BotShape,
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
import { GoalsEditor, getValidParentCandidates } from "./GoalsEditor.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { RemoteFolderPickerModal } from "./RemoteFolderPickerModal.js";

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
}: AgentModalProps) {
  const { language, t } = useI18n();
  const providers = listProviders();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [providerId, setProviderId] = useState<string>("claude");
  const [model, setModel] = useState("");
  const [preferredAccountId, setPreferredAccountId] = useState<string | null>(null);
  const [workspacePath, setWorkspacePath] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("workspace-only");
  const [accent, setAccent] = useState<AvatarAccent>("sky");
  const [avatarShape, setAvatarShape] = useState<BotShape>(defaultBotShape ?? "bulat");
  const [chatColor, setChatColor] = useState<string>(defaultChatColor ?? ACCENT_HEX.sky);
  const [parentAgentId, setParentAgentId] = useState<string | null>(null);
  const [goals, setGoals] = useState<GoalItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [remoteFolderOpen, setRemoteFolderOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmDelete(false);
    if (editingAgent) {
      setName(editingAgent.name);
      setRole(editingAgent.role);
      setProviderId(editingAgent.providerId);
      setModel(editingAgent.model);
      setPreferredAccountId(editingAgent.preferredAccountId ?? null);
      setWorkspacePath(editingAgent.workspacePath);
      setSystemPrompt(editingAgent.systemPrompt);
      setPermissionMode(editingAgent.permissionMode);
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
          providerId,
          model: model.trim() || selectedProvider?.defaultModel || undefined,
          preferredAccountId,
          systemPrompt: systemPrompt.trim(),
          permissionMode,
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
          accent,
          avatarShape,
          chatColor,
          providerId,
          model: model.trim() || selectedProvider?.defaultModel || undefined,
          preferredAccountId,
          workspacePath: workspacePath.trim() || undefined,
          systemPrompt: systemPrompt.trim(),
          permissionMode,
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
      panelClassName="flex max-h-[90vh] w-full max-w-xl"
      ariaLabel={editingAgent ? t("Edit Agent", "Edit Agen") : t("Create New Agent", "Buat Agen Baru")}
    >
      <div className="sapbot-matte-panel flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              {editingAgent ? t("Edit Agent", "Edit Agen") : t("Create New Agent", "Buat Agen Baru")}
            </h2>
            <p className="text-xs text-slate-400">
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
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="agent-name" className="mb-1 block text-xs font-medium text-slate-300">
                {t("Name", "Nama")}
              </label>
              <input
                id="agent-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("e.g. Fullstack Architect", "mis. Arsitek Fullstack")}
                className="sapbot-matte-card w-full rounded-lg border px-3 py-2 text-slate-100 placeholder:text-slate-600 focus:border-zinc-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <label htmlFor="agent-role" className="mb-1 block text-xs font-medium text-slate-300">
                {t("Role / Specialty", "Peran / Spesialisasi")}
              </label>
              <input
                id="agent-role"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder={t("e.g. TypeScript & Trading Systems", "mis. TypeScript & Sistem Otomasi")}
                className="sapbot-matte-card w-full rounded-lg border px-3 py-2 text-slate-100 placeholder:text-slate-600 focus:border-zinc-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-300">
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
              <p className="mt-1.5 text-[11px] text-slate-400">{selectedAvailability.note}</p>
            )}
          </div>

          <div>
            <label htmlFor="agent-workspace" className="mb-1 block text-xs font-medium text-slate-300">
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
                className="sapbot-matte-card flex-1 rounded-lg border px-3 py-2 text-xs text-slate-200 placeholder:text-slate-600 focus:border-zinc-500 focus:outline-none read-only:opacity-70"
              />
              {!editingAgent && (
                <button
                  type="button"
                  onClick={handleBrowseFolder}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  {t("Choose", "Pilih")}
                </button>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="agent-perm" className="mb-1 block text-xs font-medium text-slate-300">
                {t("Permission Mode", "Mode Izin")}
              </label>
              <select
                id="agent-perm"
                value={permissionMode}
                onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
                className="sapbot-matte-card w-full rounded-lg border px-3 py-2 text-slate-100 focus:border-zinc-500 focus:outline-none"
              >
                <option value="workspace-only">
                  {t("Smart Workspace (Recommended)", "Smart Workspace (Disarankan)")}
                </option>
                <option value="ask">
                  {t("Conservative (Ask Before Acting)", "Ketat (Tanya Sebelum Aksi)")}
                </option>
                <option value="full-access">{t("Full Access (Autonomous)", "Akses Penuh (Otonom)")}</option>
              </select>
            </div>

            <div className="sapbot-matte-card rounded-xl border p-3">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <BotAvatar accent={accent} shape={avatarShape} color={chatColor} size={34} />
                  <div>
                    <div className="text-xs font-semibold text-slate-100">
                      {name.trim() || t("Bot Preview", "Pratinjau Bot")}
                    </div>
                    <div className="text-[10.5px] text-slate-400">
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

          <div>
            <label htmlFor="agent-prompt" className="mb-1 block text-xs font-medium text-slate-300">
              {t("System Instructions (optional)", "Instruksi Sistem (opsional)")}
            </label>
            <textarea
              id="agent-prompt"
              rows={3}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              placeholder={t(
                "Core instructions, tone, or workflow rules...",
                "Instruksi utama, gaya bahasa, atau aturan alur kerja...",
              )}
              className="sapbot-matte-card w-full rounded-lg border px-3 py-2 text-slate-100 placeholder:text-slate-600 focus:border-zinc-500 focus:outline-none"
            />
          </div>

          {agents.length > 0 ? (
            <div>
              <label htmlFor="agent-parent" className="mb-1 block text-xs font-medium text-slate-300">
                {t("Reports To (Org Hierarchy)", "Melapor Ke (Hierarki Tim)")}
              </label>
              <select
                id="agent-parent"
                value={parentAgentId ?? ""}
                onChange={(e) => setParentAgentId(e.target.value || null)}
                className="sapbot-matte-card w-full rounded-lg border px-3 py-2 text-xs text-slate-100"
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

          <div className="flex items-center justify-between border-t border-slate-800 pt-4">
            {editingAgent ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDelete()}
                  disabled={saving}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition disabled:opacity-50 ${
                    confirmDelete
                      ? "sapbot-solid-accent border-rose-500 bg-rose-600 text-white hover:bg-rose-500"
                      : "border-rose-500/30 bg-rose-950/40 text-rose-300 hover:bg-rose-900/50"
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
                    className="rounded-lg px-2 py-1.5 text-xs text-slate-400 hover:text-slate-200"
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
                className="sapbot-press rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
              >
                {t("Cancel", "Batal")}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="sapbot-linear-cta sapbot-press rounded-lg px-4 py-2 text-xs font-semibold transition disabled:opacity-50"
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
    </MotionDialog>
  );
}
