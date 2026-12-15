import {
  type Agent,
  formatModelDisplayName,
  getProviderDescriptor,
  getProviderModels,
  type ProviderAvailability,
  type UpdateAgentInput,
} from "@sapbot/contracts";
import { ArrowDown, ArrowUp, CheckCircle2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n.js";
import { K3Switch } from "../K3Primitives.js";

export interface BackupModelsSubPageProps {
  agent: Agent;
  providers: ProviderAvailability[];
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onFlashSave: (text: string) => void;
  onSetError: (err: string | null) => void;
}

export function BackupModelsSubPage({
  agent,
  providers,
  onUpdateAgent,
  onFlashSave,
  onSetError,
}: BackupModelsSubPageProps) {
  const { t } = useI18n();
  const [confirmClearBackups, setConfirmClearBackups] = useState(false);
  const initialBackupProvider = providers[0]?.id ?? "codex";
  const [backupProvider, setBackupProvider] = useState<string>(initialBackupProvider);
  const [backupModel, setBackupModel] = useState<string>(() => {
    const provAvail = providers.find((item) => item.id === initialBackupProvider);
    return (
      getProviderModels(initialBackupProvider, provAvail?.models, provAvail?.modelLabels)[0]?.id ??
      getProviderDescriptor(initialBackupProvider)?.defaultModel ??
      provAvail?.defaultModel ??
      "default"
    );
  });
  const [customBackupModel, setCustomBackupModel] = useState("");

  return (
    <div className="space-y-4">
      <div className="sapbot-matte-card rounded-2xl border p-3.5 space-y-3.5">
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="shrink-0 text-[10px] font-bold tracking-wider text-emerald-300 uppercase">
              {t("Primary Model", "Model Utama")}
            </span>
            <span className="min-w-0 truncate rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
              {getProviderDescriptor(agent.providerId)?.displayName ??
                providers.find((p) => p.id === agent.providerId)?.displayName ??
                agent.providerId}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--k3-text-primary)]">
              {(() => {
                const primaryProv = providers.find((p) => p.id === agent.providerId);
                return formatModelDisplayName(
                  agent.providerId,
                  agent.model,
                  primaryProv?.models,
                  primaryProv?.modelLabels,
                );
              })()}
            </span>
            <span
              title={agent.model}
              className="max-w-[116px] shrink-0 truncate font-mono text-[10px] text-emerald-300 opacity-85"
            >
              {agent.model}
            </span>
          </div>
        </div>

        <div className="k3-surface flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Switch automatically", "Beralih otomatis")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {agent.backupModelsAutomatic !== false
                ? t(
                    "Automatically fail over when rate-limited or offline",
                    "Otomatis beralih saat terkena batas kecepatan atau luring",
                  )
                : t("Keep list saved without automatic failover", "Simpan daftar tanpa peralihan otomatis")}
            </div>
          </div>
          <K3Switch
            checked={agent.backupModelsAutomatic !== false}
            ariaLabel={t("Switch automatically", "Beralih otomatis")}
            onChange={(checked) =>
              void onUpdateAgent({
                id: agent.id,
                backupModelsAutomatic: checked,
              })
            }
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-0.5">
            <span className="k3-eyebrow">
              {t("Fallback Order", "Urutan Cadangan")} ({agent.backupModels.length}/8)
            </span>
            {agent.backupModels.length > 0 &&
              (confirmClearBackups ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmClearBackups(false);
                      try {
                        await onUpdateAgent({ id: agent.id, backupModels: [] });
                      } catch (err) {
                        onSetError(
                          err instanceof Error
                            ? err.message
                            : t("Failed to clear backup models.", "Gagal menghapus model cadangan."),
                        );
                      }
                    }}
                    className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/30"
                  >
                    {t("Confirm", "Konfirmasi")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearBackups(false)}
                    className="text-[10px] text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearBackups(true)}
                  className="text-[10px] text-rose-400 hover:text-rose-300"
                >
                  {t("Clear all", "Hapus semua")}
                </button>
              ))}
          </div>

          {agent.backupModels.length === 0 ? (
            <div className="k3-surface rounded-xl border-dashed px-3 py-4 text-center text-xs text-[var(--k3-text-tertiary)]">
              {t(
                "No backup models configured yet. Add up to 8 fallback models below.",
                "Belum ada model cadangan diatur. Tambahkan hingga 8 model cadangan di bawah.",
              )}
            </div>
          ) : (
            agent.backupModels.map((bm, i) => {
              const provStatus = providers.find((p) => p.id === bm.providerId);
              const provDesc = getProviderDescriptor(bm.providerId);
              const friendlyName = formatModelDisplayName(
                bm.providerId,
                bm.model,
                provStatus?.models,
                provStatus?.modelLabels,
              );
              return (
                <div
                  key={`${bm.providerId}-${bm.model}-${i}`}
                  className="k3-surface flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="k3-elevated shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--k3-text-primary)]">
                        #{i + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-semibold text-[var(--k3-text-primary)]">
                        {friendlyName}
                      </span>
                      {provStatus?.available ? (
                        <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                      ) : (
                        <span className="shrink-0 rounded bg-amber-500/15 px-1 py-0.5 text-[9px] text-amber-300">
                          {t("Setup", "Atur")}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] text-[var(--k3-text-tertiary)]">
                      <span className="shrink-0">{provDesc?.displayName ?? bm.providerId}</span>
                      <span className="shrink-0">•</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[var(--k3-text-tertiary)]">
                        {bm.model}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={i === 0}
                      aria-label={t(`Move ${friendlyName} up`, `Naikkan ${friendlyName}`)}
                      title={t("Move up", "Naikkan")}
                      onClick={() => {
                        if (i === 0) return;
                        const next = [...agent.backupModels];
                        const temp = next[i - 1];
                        if (!temp || !next[i]) return;
                        next[i - 1] = next[i];
                        next[i] = temp;
                        void onUpdateAgent({ id: agent.id, backupModels: next });
                      }}
                      className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)] disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={i === agent.backupModels.length - 1}
                      aria-label={t(`Move ${friendlyName} down`, `Turunkan ${friendlyName}`)}
                      title={t("Move down", "Turunkan")}
                      onClick={() => {
                        if (i >= agent.backupModels.length - 1) return;
                        const next = [...agent.backupModels];
                        const temp = next[i + 1];
                        if (!temp || !next[i]) return;
                        next[i + 1] = next[i];
                        next[i] = temp;
                        void onUpdateAgent({ id: agent.id, backupModels: next });
                      }}
                      className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)] disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={t(
                        `Remove backup model ${friendlyName}`,
                        `Hapus model cadangan ${friendlyName}`,
                      )}
                      title={t("Remove backup model", "Hapus model cadangan")}
                      onClick={() =>
                        void onUpdateAgent({
                          id: agent.id,
                          backupModels: agent.backupModels.filter((_, idx) => idx !== i),
                        })
                      }
                      className="rounded p-1 text-rose-400 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {agent.backupModels.length < 8 && (
          <div className="space-y-2 border-t border-[var(--k3-border-subtle)] pt-3">
            <div className="text-[11px] font-semibold text-[var(--k3-text-secondary)]">
              {t("Add Backup Model", "Tambah Model Cadangan")}
            </div>
            <select
              aria-label={t("Backup provider", "Penyedia cadangan")}
              value={backupProvider}
              onChange={(e) => {
                const p = e.target.value;
                setBackupProvider(p);
                const provAvail = providers.find((item) => item.id === p);
                const firstMod =
                  getProviderModels(p, provAvail?.models, provAvail?.modelLabels)[0]?.id ??
                  getProviderDescriptor(p)?.defaultModel ??
                  provAvail?.defaultModel ??
                  "default";
                setBackupModel(firstMod);
              }}
              className="k3-input w-full rounded-xl px-2.5 py-1.5 text-xs"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName} {p.available ? t("(Ready)", "(Siap)") : t("(Setup)", "(Atur)")}
                </option>
              ))}
            </select>

            <div className="flex gap-1.5">
              <select
                aria-label={t("Backup model", "Model cadangan")}
                value={backupModel}
                onChange={(e) => setBackupModel(e.target.value)}
                className="k3-input min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs"
              >
                {(() => {
                  const backupProvAvail = providers.find((p) => p.id === backupProvider);
                  return getProviderModels(
                    backupProvider,
                    backupProvAvail?.models,
                    backupProvAvail?.modelLabels,
                  ).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.id})
                    </option>
                  ));
                })()}
              </select>
              <button
                type="button"
                onClick={async () => {
                  const targetModel = customBackupModel.trim() || backupModel.trim();
                  if (!targetModel) return;
                  const exists = agent.backupModels.some(
                    (bm) => bm.providerId === backupProvider && bm.model === targetModel,
                  );
                  if (exists) {
                    onSetError(t("Already in list", "Sudah ada di daftar"));
                    return;
                  }
                  try {
                    onSetError(null);
                    await onUpdateAgent({
                      id: agent.id,
                      backupModels: [
                        ...agent.backupModels,
                        { providerId: backupProvider, model: targetModel },
                      ],
                    });
                    setCustomBackupModel("");
                    onFlashSave(t("Backup added", "Cadangan ditambahkan"));
                  } catch (err) {
                    onSetError(
                      err instanceof Error
                        ? err.message
                        : t("Failed to add backup model.", "Gagal menambahkan model cadangan."),
                    );
                  }
                }}
                className="k3-cta-primary inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" />
                {t("Add", "Tambah")}
              </button>
            </div>

            <input
              type="text"
              aria-label={t("Custom backup model ID", "ID model cadangan kustom")}
              value={customBackupModel}
              onChange={(e) => setCustomBackupModel(e.target.value)}
              placeholder={t(
                "Or type custom model ID (optional)...",
                "Atau ketik ID model kustom (opsional)...",
              )}
              className="k3-input w-full rounded-xl px-2.5 py-1.5 font-mono text-[11px]"
            />
          </div>
        )}
      </div>
    </div>
  );
}
