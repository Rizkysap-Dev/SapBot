import type {
  Agent,
  KnowledgeArchitectureSummary,
  KnowledgeConflictPolicy,
  KnowledgeHostAuthority,
  KnowledgeRagStatus,
  KnowledgeSearchHit,
  KnowledgeSharingPolicy,
  ProviderAvailability,
  ServerSettings,
} from "@sapbot/contracts";
import {
  buildTimezoneSelectOptions,
  DEFAULT_HOST_PERSONALITY,
  formatModelDisplayName,
  getProviderDescriptor,
  MAX_HOST_PERSONALITY_LENGTH,
} from "@sapbot/contracts";
import { Copy, Database, Pencil, RefreshCw, Search, ShieldCheck, Trash2 } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AppInfo } from "../../../../../shared/desktop-api.js";
import { useI18n } from "../../../i18n";
import { ExpandablePromptEditor } from "../../ExpandablePromptEditor.js";
import { K3Checkbox } from "../../K3Primitives.js";
import { TurboWarningModal } from "../../TurboWarningModal.js";
import { SettingsCardGroup, SettingsSelectRow, SettingsSwitchRow } from "../SettingsPrimitives.js";

export interface HostGeneralSectionProps {
  serverSettings: ServerSettings;
  appInfo?: AppInfo | null;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  scheduleDebouncedUpdate: (key: string, fn: () => void, delayMs?: number) => void;
  flushDebouncedUpdate: (key: string, fn: () => void) => void;
}

export function HostGeneralSection({
  serverSettings,
  appInfo,
  onUpdateServer,
  scheduleDebouncedUpdate,
  flushDebouncedUpdate,
}: HostGeneralSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [computerNameDraft, setComputerNameDraft] = useState(serverSettings.computerName);

  useEffect(() => {
    setComputerNameDraft(serverSettings.computerName);
  }, [serverSettings.computerName]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("Host Identity", "Identitas Host")}>
        <div className="space-y-3 p-4">
          <div>
            <div className="mb-1 block text-[11px] font-medium text-[var(--k3-text-tertiary)]">
              {t("Host Name", "Nama Host")}
            </div>
            <input
              aria-label={t("Computer Name", "Nama Komputer")}
              type="text"
              value={computerNameDraft}
              onChange={(e) => {
                const val = e.target.value;
                setComputerNameDraft(val);
                scheduleDebouncedUpdate("computerName", () => {
                  void onUpdateServer({ computerName: val });
                });
              }}
              onBlur={() =>
                flushDebouncedUpdate("computerName", () => {
                  if (computerNameDraft !== serverSettings.computerName) {
                    void onUpdateServer({ computerName: computerNameDraft });
                  }
                })
              }
              className="k3-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </div>
          {appInfo?.workspaceRoot ? (
            <div className="rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-3 py-2 text-[11px]">
              <div className="font-medium text-[var(--k3-text-tertiary)]">
                {t("Workspace Root", "Direktori Induk Workspace")}
              </div>
              <div className="mt-0.5 truncate font-mono text-[var(--k3-text-primary)]">
                {appInfo.workspaceRoot}
              </div>
            </div>
          ) : null}
        </div>
      </SettingsCardGroup>
    </div>
  );
}

export interface HostPersonalitySectionProps {
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  scheduleDebouncedUpdate: (key: string, fn: () => void, delayMs?: number) => void;
  flushDebouncedUpdate: (key: string, fn: () => void) => void;
}

export function HostPersonalitySection({
  serverSettings,
  onUpdateServer,
}: HostPersonalitySectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [hostPersonalityDraft, setHostPersonalityDraft] = useState(serverSettings.hostPersonality);

  useEffect(() => {
    setHostPersonalityDraft(serverSettings.hostPersonality);
  }, [serverSettings.hostPersonality]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Host-Wide Personality & Instructions", "Kepribadian & Instruksi Seluruh Host")}
      >
        <div className="space-y-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--k3-text-tertiary)]">
              {t(
                `These base instructions are shared with every agent running on ${serverSettings.computerName}.`,
                `Instruksi dasar ini dibagikan ke setiap agen yang berjalan di ${serverSettings.computerName}.`,
              )}
            </p>
            {hostPersonalityDraft !== DEFAULT_HOST_PERSONALITY ? (
              <button
                type="button"
                onClick={() => {
                  setHostPersonalityDraft(DEFAULT_HOST_PERSONALITY);
                  void onUpdateServer({ hostPersonality: DEFAULT_HOST_PERSONALITY });
                }}
                className="k3-cta-secondary rounded-lg px-2 py-0.5 text-[10px] font-medium"
              >
                {t("Reset Default", "Reset Bawaan")}
              </button>
            ) : null}
          </div>
          <ExpandablePromptEditor
            id="host-personality-editor"
            ariaLabel={t("Host-wide personality and instructions", "Kepribadian dan instruksi seluruh host")}
            modalTitle={t(
              `Host Personality · ${serverSettings.computerName}`,
              `Kepribadian Host · ${serverSettings.computerName}`,
            )}
            modalSubtitle={t(
              "Shared across every agent running on this host",
              "Dibagikan ke setiap agen yang berjalan di host ini",
            )}
            rows={7}
            monospace
            maxLength={MAX_HOST_PERSONALITY_LENGTH}
            value={hostPersonalityDraft}
            onChange={(val) => setHostPersonalityDraft(val.slice(0, MAX_HOST_PERSONALITY_LENGTH))}
            dirty={hostPersonalityDraft !== serverSettings.hostPersonality}
            onSave={async (val) => {
              await onUpdateServer({ hostPersonality: val.slice(0, MAX_HOST_PERSONALITY_LENGTH) });
            }}
            onRevert={() => setHostPersonalityDraft(serverSettings.hostPersonality)}
          />
        </div>
      </SettingsCardGroup>
    </div>
  );
}

export interface HostAgentDefaultsSectionProps {
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  agents: Agent[];
  providers: ProviderAvailability[];
  onEditAgent?: (agent: Agent) => void;
  onDeleteAgent?: (agentId: string) => Promise<void>;
  onDuplicateAgent?: (agentId: string) => Promise<void>;
  hostLabelEn: string;
  hostLabelId: string;
  scheduleDebouncedUpdate: (key: string, fn: () => void, delayMs?: number) => void;
  flushDebouncedUpdate: (key: string, fn: () => void) => void;
  onNotify: (msg: string) => void;
}

export function HostAgentDefaultsSection({
  serverSettings,
  onUpdateServer,
  agents,
  providers,
  onEditAgent,
  onDeleteAgent,
  onDuplicateAgent,
  hostLabelEn,
  hostLabelId,
  scheduleDebouncedUpdate,
  flushDebouncedUpdate,
  onNotify,
}: HostAgentDefaultsSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [confirmAgentId, setConfirmAgentId] = useState<string | null>(null);
  const [turboWarningOpen, setTurboWarningOpen] = useState(false);
  const [gitCoAuthorTrailerDraft, setGitCoAuthorTrailerDraft] = useState(serverSettings.gitCoAuthorTrailer);
  const [monthlyBudgetDraft, setMonthlyBudgetDraft] = useState(() =>
    String(serverSettings.monthlyBudgetUsd ?? 0),
  );
  const [dailyBudgetDraft, setDailyBudgetDraft] = useState(() => String(serverSettings.dailyBudgetUsd ?? 0));
  const [maxTurnCostDraft, setMaxTurnCostDraft] = useState(() => String(serverSettings.maxTurnCostUsd ?? 0));
  const [budgetWarnPctDraft, setBudgetWarnPctDraft] = useState(() =>
    String(serverSettings.budgetWarnPercent ?? 80),
  );

  useEffect(() => {
    setGitCoAuthorTrailerDraft(serverSettings.gitCoAuthorTrailer);
  }, [serverSettings.gitCoAuthorTrailer]);

  useEffect(() => {
    setMonthlyBudgetDraft(String(serverSettings.monthlyBudgetUsd ?? 0));
  }, [serverSettings.monthlyBudgetUsd]);

  useEffect(() => {
    setDailyBudgetDraft(String(serverSettings.dailyBudgetUsd ?? 0));
  }, [serverSettings.dailyBudgetUsd]);

  useEffect(() => {
    setMaxTurnCostDraft(String(serverSettings.maxTurnCostUsd ?? 0));
  }, [serverSettings.maxTurnCostUsd]);

  useEffect(() => {
    setBudgetWarnPctDraft(String(serverSettings.budgetWarnPercent ?? 80));
  }, [serverSettings.budgetWarnPercent]);

  const timezoneOptions = useMemo(
    () =>
      buildTimezoneSelectOptions({
        currentValue: serverSettings.timezone,
        deviceTimezoneLabel: (tz, offset) =>
          t(`Device timezone · ${tz} (${offset})`, `Zona perangkat · ${tz} (${offset})`),
      }),
    [serverSettings.timezone, t],
  );

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t(
          `Agents on This ${hostLabelEn} (${agents.length})`,
          `Agen di ${hostLabelId} Ini (${agents.length})`,
        )}
      >
        <div className="divide-y divide-[var(--k3-border-subtle)]">
          {agents.length === 0 ? (
            <div className="p-4 text-xs text-[var(--k3-text-tertiary)]">
              {t(
                `No agents yet on this ${hostLabelEn}. Return to the workspace to create your first agent.`,
                `Belum ada agen di ${hostLabelId} ini. Kembali ke ruang kerja untuk membuat agen pertama Anda.`,
              )}
            </div>
          ) : (
            agents.map((ag) => {
              const provDesc = getProviderDescriptor(ag.providerId);
              const provStatus = providers.find((p) => p.id === ag.providerId);
              const friendlyModel = formatModelDisplayName(
                ag.providerId,
                ag.model,
                provStatus?.models,
                provStatus?.modelLabels,
              );
              return (
                <div
                  key={ag.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[var(--k3-text-primary)]">{ag.name}</span>
                      {ag.role && <span className="text-[var(--k3-text-tertiary)]">• {ag.role}</span>}
                      <span className="k3-elevated rounded px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                        {provDesc?.displayName ?? provStatus?.displayName ?? ag.providerId} · {friendlyModel}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                      {ag.workspacePath}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {onEditAgent && (
                      <button
                        type="button"
                        onClick={() => onEditAgent(ag)}
                        className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                      >
                        <Pencil className="h-3 w-3" />
                        {t("Edit", "Edit")}
                      </button>
                    )}
                    {onDuplicateAgent && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await onDuplicateAgent(ag.id);
                            onNotify(t(`Duplicated ${ag.name}`, `Menduplikasi ${ag.name}`));
                          } catch (err) {
                            onNotify(
                              err instanceof Error
                                ? err.message
                                : t(`Failed to duplicate ${ag.name}.`, `Gagal menduplikasi ${ag.name}.`),
                            );
                          }
                        }}
                        className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                      >
                        <Copy className="h-3 w-3" />
                        {t("Duplicate", "Duplikat")}
                      </button>
                    )}
                    {onDeleteAgent &&
                      (confirmAgentId === ag.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmAgentId(null);
                              try {
                                await onDeleteAgent(ag.id);
                                onNotify(t(`Deleted ${ag.name}`, `Menghapus ${ag.name}`));
                              } catch (err) {
                                onNotify(
                                  err instanceof Error
                                    ? err.message
                                    : t(`Failed to delete ${ag.name}.`, `Gagal menghapus ${ag.name}.`),
                                );
                              }
                            }}
                            className="rounded-lg border border-rose-500/50 bg-rose-600/30 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-600/50"
                          >
                            {t("Confirm Delete", "Konfirmasi Hapus")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmAgentId(null)}
                            className="k3-cta-secondary rounded-lg px-2 py-1 text-[11px]"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmAgentId(ag.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-950/40 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-900/50"
                        >
                          <Trash2 className="h-3 w-3" />
                          {t("Delete", "Hapus")}
                        </button>
                      ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          `Default Agent Behavior on This ${hostLabelEn}`,
          `Perilaku Agen Bawaan di ${hostLabelId} Ini`,
        )}
      >
        <SettingsSwitchRow
          title={t("Global Turbo Mode (All Agents)", "Mode Turbo Global (Semua Agen)")}
          description={t(
            "Temporarily run all Owner turns across every agent without permission popups while keeping hard blocks (sapbot.db, .vault-key, /etc/sudoers, rm -rf /, Governance, Budget Cap, ESTOP) locked.",
            "Jalankan seluruh giliran Owner di semua agen tanpa konfirmasi izin, sambil tetap mengunci larangan mutlak (sapbot.db, .vault-key, /etc/sudoers, rm -rf /, Governance, Budget Cap, ESTOP).",
          )}
          checked={Boolean(serverSettings.globalTurboModeEnabled)}
          onChange={(checked) => {
            if (checked) {
              setTurboWarningOpen(true);
            } else {
              void onUpdateServer({ globalTurboModeEnabled: false });
            }
          }}
        />
        <TurboWarningModal
          open={turboWarningOpen}
          scope="global"
          onCancel={() => setTurboWarningOpen(false)}
          onConfirm={() => {
            setTurboWarningOpen(false);
            void onUpdateServer({
              globalTurboModeEnabled: true,
              globalTurboAcknowledgedAt: new Date().toISOString(),
            });
          }}
        />
        <SettingsSelectRow
          title={t("Host timezone", "Zona waktu host")}
          description={t(
            "IANA timezone used for cron routines, daily briefs, and timestamps.",
            "Zona waktu IANA untuk rutinitas cron, brief harian, dan stempel waktu.",
          )}
          value={serverSettings.timezone}
          options={timezoneOptions}
          onChange={(val) => void onUpdateServer({ timezone: val })}
        />
        <SettingsSelectRow
          title={t("Max turns per run", "Maksimum langkah per eksekusi")}
          description={t(
            "Safety limit on consecutive tool/reasoning steps in a single turn.",
            "Batas aman langkah alat/penalaran berurutan dalam satu giliran.",
          )}
          value={String(serverSettings.maxTurnLimit)}
          options={[
            { value: "20", label: t("20 steps", "20 langkah") },
            { value: "40", label: t("40 steps (Default)", "40 langkah (Bawaan)") },
            { value: "80", label: t("80 steps", "80 langkah") },
            { value: "150", label: t("150 steps", "150 langkah") },
          ]}
          onChange={(val) => void onUpdateServer({ maxTurnLimit: Number(val) })}
        />
        <SettingsSelectRow
          title={t("Max parallel tasks", "Maksimum tugas paralel")}
          description={t(
            `Maximum concurrent agent turns running simultaneously on this ${hostLabelEn}.`,
            `Jumlah maksimum giliran agen yang berjalan bersamaan di ${hostLabelId} ini.`,
          )}
          value={String(serverSettings.maxParallelTasks)}
          options={[
            { value: "2", label: t("2 concurrent tasks", "2 tugas bersamaan") },
            { value: "4", label: t("4 concurrent tasks", "4 tugas bersamaan") },
            { value: "8", label: t("8 concurrent tasks", "8 tugas bersamaan") },
          ]}
          onChange={(val) => void onUpdateServer({ maxParallelTasks: Number(val) })}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] px-4 py-3">
          <div>
            <div className="text-xs font-medium text-[var(--k3-text-primary)]">
              {t("Global monthly budget cap (USD)", "Batas anggaran bulanan global (USD)")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Server-wide UTC monthly spend cap across all agents (0 = unlimited).",
                "Batas pengeluaran UTC bulanan seluruh server untuk semua agen (0 = tanpa batas).",
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="number"
              aria-label={t("Global monthly budget cap (USD)", "Batas anggaran bulanan global (USD)")}
              min={0}
              max={1000000}
              step="1"
              value={monthlyBudgetDraft}
              onChange={(e) => {
                const raw = e.target.value;
                setMonthlyBudgetDraft(raw);
                const numeric = Number(raw);
                if (raw.trim() !== "" && Number.isFinite(numeric)) {
                  const clamped = Math.max(0, Math.min(1000000, numeric));
                  scheduleDebouncedUpdate("monthlyBudgetUsd", () => {
                    void onUpdateServer({ monthlyBudgetUsd: clamped });
                  });
                }
              }}
              onBlur={() => {
                const numeric = Number(monthlyBudgetDraft);
                const clamped =
                  monthlyBudgetDraft.trim() !== "" && Number.isFinite(numeric)
                    ? Math.max(0, Math.min(1000000, numeric))
                    : 0;
                setMonthlyBudgetDraft(String(clamped));
                flushDebouncedUpdate("monthlyBudgetUsd", () => {
                  if (clamped !== (serverSettings.monthlyBudgetUsd ?? 0)) {
                    void onUpdateServer({ monthlyBudgetUsd: clamped });
                  }
                });
              }}
              className="k3-input w-24 rounded-lg px-2.5 py-1 text-right font-mono text-xs"
            />
            {(serverSettings.monthlyBudgetUsd ?? 0) > 0 ||
            Number(monthlyBudgetDraft) > 0 ||
            (serverSettings.dailyBudgetUsd ?? 0) > 0 ||
            Number(dailyBudgetDraft) > 0 ? (
              <>
                <label className="flex items-center gap-1.5 text-[11px] text-[var(--k3-text-secondary)]">
                  <span>{t("Warn %", "Peringatan %")}</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={budgetWarnPctDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setBudgetWarnPctDraft(raw);
                      const numeric = Number(raw);
                      if (raw.trim() !== "" && Number.isFinite(numeric)) {
                        const clamped = Math.max(1, Math.min(100, numeric));
                        scheduleDebouncedUpdate("budgetWarnPercent", () => {
                          void onUpdateServer({ budgetWarnPercent: clamped });
                        });
                      }
                    }}
                    onBlur={() => {
                      const numeric = Number(budgetWarnPctDraft);
                      const clamped =
                        budgetWarnPctDraft.trim() !== "" && Number.isFinite(numeric)
                          ? Math.max(1, Math.min(100, numeric))
                          : 80;
                      setBudgetWarnPctDraft(String(clamped));
                      flushDebouncedUpdate("budgetWarnPercent", () => {
                        if (clamped !== (serverSettings.budgetWarnPercent ?? 80)) {
                          void onUpdateServer({ budgetWarnPercent: clamped });
                        }
                      });
                    }}
                    className="k3-input w-14 rounded-lg px-1.5 py-0.5 text-right font-mono text-xs"
                  />
                </label>
                <K3Checkbox
                  checked={Boolean(serverSettings.budgetHardStopEnabled)}
                  onChange={(checked) => void onUpdateServer({ budgetHardStopEnabled: checked })}
                  label={
                    <span className="text-[11px] text-[var(--k3-text-secondary)]">
                      {t("Hard stop", "Blokir 100%")}
                    </span>
                  }
                />
              </>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="text-sm font-medium text-[var(--k3-text-primary)]">
              {t(
                "Global daily cap & mid-turn circuit breaker ($ USD)",
                "Batas harian global & pemutus biaya tengah-giliran ($ USD)",
              )}
            </div>
            <div className="text-xs text-[var(--k3-text-tertiary)]">
              {t(
                "UTC daily spend cap and single-turn emergency fuse (0 = unlimited).",
                "Batas pengeluaran harian UTC dan sekring darurat per satu giliran (0 = tanpa batas).",
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--k3-text-secondary)]">
              <span>{t("Daily $", "Harian $")}</span>
              <input
                type="number"
                aria-label={t("Global daily budget cap (USD)", "Batas anggaran harian global (USD)")}
                min={0}
                max={1000000}
                step="0.5"
                value={dailyBudgetDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setDailyBudgetDraft(raw);
                  const numeric = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(numeric)) {
                    const clamped = Math.max(0, Math.min(1000000, numeric));
                    scheduleDebouncedUpdate("dailyBudgetUsd", () => {
                      void onUpdateServer({ dailyBudgetUsd: clamped });
                    });
                  }
                }}
                onBlur={() => {
                  const numeric = Number(dailyBudgetDraft);
                  const clamped =
                    dailyBudgetDraft.trim() !== "" && Number.isFinite(numeric)
                      ? Math.max(0, Math.min(1000000, numeric))
                      : 0;
                  setDailyBudgetDraft(String(clamped));
                  flushDebouncedUpdate("dailyBudgetUsd", () => {
                    if (clamped !== (serverSettings.dailyBudgetUsd ?? 0)) {
                      void onUpdateServer({ dailyBudgetUsd: clamped });
                    }
                  });
                }}
                className="k3-input w-20 rounded-lg px-2 py-1 text-right font-mono text-xs"
              />
            </label>
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--k3-text-secondary)]">
              <span>{t("Max / Turn $", "Maks / Giliran $")}</span>
              <input
                type="number"
                aria-label={t("Mid-turn cost circuit breaker (USD)", "Pemutus biaya tengah-giliran (USD)")}
                min={0}
                max={10000}
                step="0.1"
                value={maxTurnCostDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setMaxTurnCostDraft(raw);
                  const numeric = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(numeric)) {
                    const clamped = Math.max(0, Math.min(10000, numeric));
                    scheduleDebouncedUpdate("maxTurnCostUsd", () => {
                      void onUpdateServer({ maxTurnCostUsd: clamped });
                    });
                  }
                }}
                onBlur={() => {
                  const numeric = Number(maxTurnCostDraft);
                  const clamped =
                    maxTurnCostDraft.trim() !== "" && Number.isFinite(numeric)
                      ? Math.max(0, Math.min(10000, numeric))
                      : 0;
                  setMaxTurnCostDraft(String(clamped));
                  flushDebouncedUpdate("maxTurnCostUsd", () => {
                    if (clamped !== (serverSettings.maxTurnCostUsd ?? 0)) {
                      void onUpdateServer({ maxTurnCostUsd: clamped });
                    }
                  });
                }}
                className="k3-input w-20 rounded-lg px-2 py-1 text-right font-mono text-xs"
              />
            </label>
          </div>
        </div>
        <SettingsSwitchRow
          title={t(
            "Allow local scripts & automation by default",
            "Izinkan skrip lokal & otomasi secara bawaan",
          )}
          description={t(
            "Permit newly created agents to execute local shell scripts and routines.",
            "Izinkan agen yang baru dibuat menjalankan skrip shell lokal dan rutinitas.",
          )}
          checked={serverSettings.defaultAllowAutomation}
          onChange={(checked) => void onUpdateServer({ defaultAllowAutomation: checked })}
        />
        <SettingsSwitchRow
          title={t(
            "Allow starting new chat threads by default",
            "Izinkan memulai utas obrolan baru secara bawaan",
          )}
          description={t(
            "Enable the New Chat action on newly created agents.",
            "Aktifkan tombol Obrolan Baru pada agen yang baru dibuat.",
          )}
          checked={serverSettings.defaultAllowNewChat}
          onChange={(checked) => void onUpdateServer({ defaultAllowNewChat: checked })}
        />
        <SettingsSelectRow
          title={t("Default busy message handling", "Penanganan pesan saat agen sibuk")}
          description={t(
            "What happens when you send another prompt while a newly created agent is already running.",
            "Perilaku bawaan saat mengirim pesan baru ketika agen masih berjalan.",
          )}
          value={serverSettings.defaultBusyMessageMode}
          options={[
            { value: "queue", label: t("Queue after current turn", "Antre setelah giliran aktif") },
            {
              value: "steer",
              label: t("Steer active turn immediately", "Arahkan giliran aktif langsung"),
            },
            { value: "default", label: t("Follow runtime default", "Ikuti bawaan runtime") },
          ]}
          onChange={(val) =>
            void onUpdateServer({
              defaultBusyMessageMode: val as ServerSettings["defaultBusyMessageMode"],
            })
          }
        />
        <SettingsSwitchRow
          title={t("Quick acknowledgement before long tasks", "Konfirmasi cepat sebelum tugas panjang")}
          description={t(
            "Ask agents to outline their plan before starting multi-file edits.",
            "Minta agen menjelaskan ringkasan rencana sebelum memulai pengeditan banyak berkas.",
          )}
          checked={serverSettings.defaultQuickAcknowledgement}
          onChange={(checked) => void onUpdateServer({ defaultQuickAcknowledgement: checked })}
        />
        <SettingsSwitchRow
          title={t(
            "Add SapBot co-author trailer to Git commits",
            "Tambahkan trailer co-author SapBot pada commit Git",
          )}
          description={t(
            "Append Co-Authored-By trailer when an agent creates a Git commit.",
            "Sertakan trailer Co-Authored-By saat agen membuat commit Git.",
          )}
          checked={serverSettings.gitCoAuthorEnabled}
          onChange={(checked) => void onUpdateServer({ gitCoAuthorEnabled: checked })}
        />
        {serverSettings.gitCoAuthorEnabled && (
          <div className="border-t border-[var(--k3-border-subtle)] px-4 py-3">
            <div className="mb-1 text-[11px] font-medium text-[var(--k3-text-tertiary)]">
              {t("Custom Git Co-Author Trailer", "Trailer Co-Author Git Kustom")}
            </div>
            <input
              type="text"
              aria-label={t("Custom Git Co-Author Trailer", "Trailer Co-Author Git Kustom")}
              value={gitCoAuthorTrailerDraft}
              onChange={(e) => {
                const val = e.target.value;
                setGitCoAuthorTrailerDraft(val);
                scheduleDebouncedUpdate("gitCoAuthorTrailer", () => {
                  void onUpdateServer({ gitCoAuthorTrailer: val });
                });
              }}
              onBlur={() =>
                flushDebouncedUpdate("gitCoAuthorTrailer", () => {
                  if (gitCoAuthorTrailerDraft !== serverSettings.gitCoAuthorTrailer) {
                    void onUpdateServer({ gitCoAuthorTrailer: gitCoAuthorTrailerDraft });
                  }
                })
              }
              placeholder="Co-Authored-By: SapBot <365882615+sapbot-ai@users.noreply.github.com>"
              className="k3-input w-full rounded-xl px-3 py-1.5 font-mono text-xs"
            />
          </div>
        )}
      </SettingsCardGroup>
    </div>
  );
}

export interface HostMemorySectionProps {
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
}

export function HostMemorySection({
  serverSettings,
  onUpdateServer,
}: HostMemorySectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [arch, setArch] = useState<KnowledgeArchitectureSummary | null>(null);
  const [vaultDraft, setVaultDraft] = useState("");
  const [backupDraft, setBackupDraft] = useState("");
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [ragStatus, setRagStatus] = useState<KnowledgeRagStatus | null>(null);
  const [ragBusy, setRagBusy] = useState(false);
  const [ragNotice, setRagNotice] = useState<string | null>(null);
  const [ragQuery, setRagQuery] = useState("");
  const [ragSearching, setRagSearching] = useState(false);
  const [ragHits, setRagHits] = useState<KnowledgeSearchHit[] | null>(null);

  const loadArchitecture = useCallback(async () => {
    try {
      const [summary, indexStatus] = await Promise.all([
        window.sapbot.getKnowledgeArchitectureSummary(),
        window.sapbot.getKnowledgeRagStatus().catch(() => null),
      ]);
      setArch(summary);
      setVaultDraft(summary.config.obsidianVaultPath ?? "");
      setBackupDraft(summary.config.backupTargetPath ?? "");
      if (indexStatus) setRagStatus(indexStatus);
    } catch {
      // Ignore if host session is unavailable
    }
  }, []);

  useEffect(() => {
    void loadArchitecture();
  }, [loadArchitecture]);

  const updateKnowledgeCfg = async (patch: Parameters<typeof window.sapbot.updateKnowledgeSyncConfig>[0]) => {
    setSyncNotice(null);
    try {
      await window.sapbot.updateKnowledgeSyncConfig(patch);
      await loadArchitecture();
      setSyncNotice(t("Knowledge governance config saved.", "Konfigurasi tata kelola pengetahuan disimpan."));
    } catch (err) {
      setSyncNotice(
        err instanceof Error ? err.message : t("Failed to save config.", "Gagal menyimpan setelan."),
      );
    }
  };

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("Agent Memory & Skill Learning", "Memori Agen & Pembelajaran Skill")}>
        <SettingsSelectRow
          title={t("Memory capacity per agent", "Kapasitas memori per agen")}
          description={t(
            "Maximum persistent memory items stored for each agent.",
            "Jumlah maksimum item memori persisten yang disimpan untuk setiap agen.",
          )}
          value={String(serverSettings.memoryLimitPerAgent)}
          options={[
            { value: "50", label: t("50 memories", "50 memori") },
            { value: "200", label: t("200 memories (Recommended)", "200 memori (Disarankan)") },
            { value: "500", label: t("500 memories", "500 memori") },
            { value: "1000", label: t("1,000 memories", "1.000 memori") },
          ]}
          onChange={(val) => void onUpdateServer({ memoryLimitPerAgent: Number(val) })}
        />
        <SettingsSelectRow
          title={t("Background memory review frequency", "Frekuensi peninjauan memori latar belakang")}
          description={t(
            "Controls scheduled curation of durable facts from turns. Auto-profile memory, browsing context, and skill learning below remain controlled independently by their own toggles.",
            "Mengatur kurasi berkala fakta penting dari percakapan. Memori profil otomatis, konteks peramban, dan pembelajaran skill di bawah tetap diatur secara terpisah oleh tombol masing-masing.",
          )}
          value={serverSettings.memoryReviewFrequency}
          options={[
            { value: "every-turn", label: t("Every turn (Real-time)", "Setiap giliran (Real-time)") },
            { value: "daily", label: t("Daily (Recommended)", "Harian (Disarankan)") },
            { value: "weekly", label: t("Weekly", "Mingguan") },
            {
              value: "manual",
              label: t("Scheduled review off (Manual remember)", "Review berkala nonaktif (Ingat manual)"),
            },
          ]}
          onChange={(val) =>
            void onUpdateServer({
              memoryReviewFrequency: val as ServerSettings["memoryReviewFrequency"],
            })
          }
        />
        {serverSettings.memoryReviewFrequency === "manual" && (
          <div
            data-testid="memory-review-manual-note"
            className="border-t border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-4 py-2.5 text-[11px] text-[var(--k3-text-secondary)]"
          >
            {t(
              "Scheduled turn-review is off. Explicit remember commands and any enabled toggles below (auto-profile / skill learning / browsing context) still run independently.",
              "Peninjauan berkala nonaktif. Perintah ingat manual dan tombol di bawah yang masih aktif (profil otomatis / pembelajaran skill / konteks peramban) tetap berjalan secara terpisah.",
            )}
          </div>
        )}
        <SettingsSwitchRow
          title={t("Automatic user profile learning", "Pembelajaran profil pengguna otomatis")}
          description={t(
            "Update the agent's user profile memory when you directly state your name, role, or working preferences.",
            "Perbarui memori profil pengguna saat Anda menyatakan langsung nama, peran, atau preferensi kerja.",
          )}
          checked={serverSettings.autoProfileMemoryEnabled !== false}
          onChange={(checked) => void onUpdateServer({ autoProfileMemoryEnabled: checked })}
        />
        <SettingsSwitchRow
          title={t(
            "Automatic skill learning from memory review",
            "Pembelajaran skill otomatis dari peninjauan memori",
          )}
          description={t(
            "Synthesize reusable SKILL.md files when an agent solves a recurring workflow.",
            "Buat berkas SKILL.md yang dapat digunakan ulang saat agen menyelesaikan alur kerja berulang.",
          )}
          checked={serverSettings.skillLearningFromMemory}
          onChange={(checked) => void onUpdateServer({ skillLearningFromMemory: checked })}
        />
        <SettingsSwitchRow
          title={t(
            "Include web & browser context in agent memory",
            "Sertakan konteks web & peramban dalam memori agen",
          )}
          description={t(
            "Allow agents to retain and recall visited URLs and research findings across sessions.",
            "Izinkan agen menyimpan dan mengingat URL serta temuan riset web lintas sesi.",
          )}
          checked={serverSettings.browsingMemoryEnabled}
          onChange={(checked) => void onUpdateServer({ browsingMemoryEnabled: checked })}
        />
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          "Knowledge Layers & Obsidian Sync Governance",
          "Pemisahan Layer Pengetahuan & Tata Kelola Sinkronisasi Obsidian",
        )}
      >
        <div className="space-y-4 p-4 text-xs">
          {arch && (
            <div className="grid grid-cols-1 divide-y divide-[var(--k3-border-subtle)] overflow-hidden rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] sm:grid-cols-2 sm:divide-y-0">
              {arch.layers.map((layer) => (
                <div
                  key={layer.layer}
                  className="space-y-1 border-b border-[var(--k3-border-subtle)] p-3 sm:odd:border-r [&:nth-last-child(-n+2)]:sm:border-b-0 last:border-b-0"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold text-[var(--k3-text-primary)]">
                    <span className="min-w-0 truncate">{layer.label}</span>
                    <span className="shrink-0 rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                      {layer.itemCount}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                    {layer.storageLocation}
                  </div>
                  <div className="text-[11px] text-[var(--k3-text-secondary)]">{layer.syncMode}</div>
                  <div className="text-[10px] text-[var(--k3-text-tertiary)]">{layer.isolationRule}</div>
                </div>
              ))}
            </div>
          )}

          {arch && (
            <div className="space-y-3 rounded-xl border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--k3-text-primary)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    {t("Obsidian Vault & Cross-Host Authority", "Brankas Obsidian & Otoritas Host")}
                  </span>
                </div>
                {arch.syncHalted && (
                  <span className="rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                    {t("Sync Halted (Open Conflict)", "Sinkronisasi Dihentikan (Ada Konflik)")}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="space-y-1 text-[11px]">
                  <span className="text-[var(--k3-text-tertiary)]">
                    {t("Obsidian Vault Folder", "Folder Brankas Obsidian")}
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={vaultDraft}
                      onChange={(e) => setVaultDraft(e.target.value)}
                      placeholder="/srv/sapbot/obsidian-vault"
                      className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => void updateKnowledgeCfg({ obsidianVaultPath: vaultDraft || null })}
                      className="k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[11px]"
                    >
                      {t("Save", "Simpan")}
                    </button>
                  </div>
                </label>
                <label className="space-y-1 text-[11px]">
                  <span className="text-[var(--k3-text-tertiary)]">
                    {t("Mirror / Backup Folder", "Folder Cadangan / Mirror")}
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={backupDraft}
                      onChange={(e) => setBackupDraft(e.target.value)}
                      placeholder="/Users/owner/ObsidianBackup"
                      className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => void updateKnowledgeCfg({ backupTargetPath: backupDraft || null })}
                      className="k3-cta-secondary shrink-0 rounded-lg px-2.5 py-1 text-[11px]"
                    >
                      {t("Save", "Simpan")}
                    </button>
                  </div>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <label className="space-y-1 text-[11px]">
                  <span className="text-[var(--k3-text-tertiary)]">
                    {t("Primary Authority Host", "Host Otoritas Utama")}
                  </span>
                  <select
                    value={arch.config.primaryAuthorityHost}
                    onChange={(e) =>
                      void updateKnowledgeCfg({
                        primaryAuthorityHost: e.target.value as KnowledgeHostAuthority,
                      })
                    }
                    className="k3-input w-full rounded-lg px-2 py-1.5 text-[11px]"
                  >
                    <option value="vps">vps (Recommended 24/7)</option>
                    <option value="mac">mac</option>
                    <option value="local">local</option>
                  </select>
                </label>
                <label className="space-y-1 text-[11px]">
                  <span className="text-[var(--k3-text-tertiary)]">
                    {t("Conflict Policy", "Kebijakan Konflik")}
                  </span>
                  <select
                    value={arch.config.conflictPolicy}
                    onChange={(e) =>
                      void updateKnowledgeCfg({
                        conflictPolicy: e.target.value as KnowledgeConflictPolicy,
                      })
                    }
                    className="k3-input w-full rounded-lg px-2 py-1.5 text-[11px]"
                  >
                    <option value="manual-review">manual-review (Never silent overwrite)</option>
                    <option value="halt-sync">halt-sync (Stop on divergence)</option>
                    <option value="keep-primary-flag-secondary">keep-primary-flag-secondary</option>
                  </select>
                </label>
                <label className="space-y-1 text-[11px]">
                  <span className="text-[var(--k3-text-tertiary)]">
                    {t("Sharing Policy", "Kebijakan Berbagi")}
                  </span>
                  <select
                    value={arch.config.sharingPolicy}
                    onChange={(e) =>
                      void updateKnowledgeCfg({
                        sharingPolicy: e.target.value as KnowledgeSharingPolicy,
                      })
                    }
                    className="k3-input w-full rounded-lg px-2 py-1.5 text-[11px]"
                  >
                    <option value="channel-isolated">channel-isolated</option>
                    <option value="owner-curated">owner-curated</option>
                    <option value="shared-org">shared-org</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <K3Checkbox
                  checked={arch.config.twoWaySyncEnabled}
                  onChange={(checked) => void updateKnowledgeCfg({ twoWaySyncEnabled: checked })}
                  label={t("Enable Two-Way Obsidian Sync", "Aktifkan Sinkronisasi Dua Arah")}
                  className="text-[11px] text-[var(--k3-text-secondary)]"
                />
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={async () => {
                    setSyncBusy(true);
                    setSyncNotice(null);
                    try {
                      const scan = await window.sapbot.scanAndSyncKnowledgeVault();
                      await loadArchitecture();
                      setSyncNotice(
                        `Scanned ${scan.scannedFiles} note(s): +${scan.copiedToBackup} backed up, ${scan.openConflicts} open conflict(s).`,
                      );
                    } catch (err) {
                      setSyncNotice(err instanceof Error ? err.message : "Sync failed.");
                    } finally {
                      setSyncBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${syncBusy ? "animate-spin" : ""}`} />
                  <span>{t("Scan & Sync Notes", "Pindai & Sinkronkan")}</span>
                </button>
              </div>

              {syncNotice && <div className="text-[11px] text-sky-300">{syncNotice}</div>}

              {arch.conflicts.filter((c) => c.status === "open").length > 0 && (
                <div className="space-y-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5">
                  <div className="font-semibold text-amber-200">
                    {t("Open Markdown Sync Conflicts", "Konflik Sinkronisasi Markdown Terbuka")}
                  </div>
                  {arch.conflicts
                    .filter((c) => c.status === "open")
                    .map((conflict) => (
                      <div
                        key={conflict.id}
                        className="k3-elevated flex flex-wrap items-center justify-between gap-2 rounded px-2.5 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-[var(--k3-text-primary)]">
                            {conflict.relativePath}
                          </div>
                          <div className="text-[10px] text-[var(--k3-text-tertiary)]">
                            Primary {conflict.primaryHash.slice(0, 8)} vs Secondary{" "}
                            {conflict.secondaryHash.slice(0, 8)}
                          </div>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              await window.sapbot.resolveKnowledgeConflict({
                                conflictId: conflict.id,
                                resolution: "keep_primary",
                              });
                              await loadArchitecture();
                            }}
                            className="rounded bg-emerald-500/20 px-2 py-1 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/30"
                          >
                            {t("Keep Primary", "Pakai Primary")}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await window.sapbot.resolveKnowledgeConflict({
                                conflictId: conflict.id,
                                resolution: "keep_secondary",
                              });
                              await loadArchitecture();
                            }}
                            className="rounded bg-sky-500/20 px-2 py-1 text-[10px] font-medium text-sky-200 hover:bg-sky-500/30"
                          >
                            {t("Keep Secondary", "Pakai Secondary")}
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          "Document & Knowledge Base RAG Index (Obsidian + Shared/)",
          "Indeks RAG Dokumen & Basis Pengetahuan (Obsidian + Shared/)",
        )}
      >
        <div className="space-y-3 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-sky-400" />
              <div>
                <div className="font-semibold text-[var(--k3-text-primary)]">
                  {t(
                    `${ragStatus?.totalDocuments ?? 0} indexed files · ${ragStatus?.totalChunks ?? 0} searchable chunks`,
                    `${ragStatus?.totalDocuments ?? 0} berkas terindeks · ${ragStatus?.totalChunks ?? 0} potongan siap cari`,
                  )}
                </div>
                <div className="text-[11px] text-[var(--k3-text-tertiary)]">
                  Obsidian: {ragStatus?.bySource?.obsidian ?? 0} · Shared/: {ragStatus?.bySource?.shared ?? 0}
                  {ragStatus?.lastIndexedAt
                    ? ` · ${t("Updated", "Diperbarui")} ${new Date(ragStatus.lastIndexedAt).toLocaleString()}`
                    : ` · ${t("Not indexed yet", "Belum diindeks")}`}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={ragBusy}
              onClick={async () => {
                setRagBusy(true);
                setRagNotice(null);
                try {
                  const res = await window.sapbot.reindexKnowledgeBase({ force: false });
                  setRagStatus(res.status);
                  const partialSuffix = res.truncated
                    ? t(
                        ` Partial scan: ${res.skippedOverflowFiles} additional file(s) deferred; existing index preserved.`,
                        ` Pemindaian parsial: ${res.skippedOverflowFiles} berkas lain ditunda; indeks lama dipertahankan.`,
                      )
                    : "";
                  const skippedOfficeCount = res.skippedUnsupportedCount ?? 0;
                  const officeSummary = Object.entries(res.skippedUnsupportedByExt ?? {})
                    .sort((a, b) => b[1] - a[1])
                    .map(([ext, count]) => `${ext}: ${count}`)
                    .join(", ");
                  const officeSuffix =
                    skippedOfficeCount > 0
                      ? t(
                          ` Skipped ${skippedOfficeCount} Office file(s) (${officeSummary}) — convert to Markdown or PDF to make searchable.`,
                          ` Melewati ${skippedOfficeCount} file Office (${officeSummary}) — konversi ke Markdown atau PDF agar bisa dicari.`,
                        )
                      : "";
                  setRagNotice(
                    t(
                      `Indexed ${res.indexedFiles} changed file(s), skipped ${res.unchangedFiles} unchanged, removed ${res.removedFiles} deleted (${res.durationMs}ms).`,
                      `Mengindeks ${res.indexedFiles} berkas baru/berubah, melewati ${res.unchangedFiles} tetap, menghapus ${res.removedFiles} usang (${res.durationMs}ms).`,
                    ) +
                      partialSuffix +
                      officeSuffix,
                  );
                } catch (err) {
                  setRagNotice(
                    err instanceof Error ? err.message : t("Re-index failed.", "Indeks ulang gagal."),
                  );
                } finally {
                  setRagBusy(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-[11px] font-semibold text-[#090A0C] hover:bg-sky-400 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${ragBusy ? "animate-spin" : ""}`} />
              <span>{ragBusy ? t("Indexing...", "Mengindeks...") : t("Re-index Now", "Indeks Ulang")}</span>
            </button>
          </div>

          {ragNotice ? <div className="text-[11px] text-emerald-300">{ragNotice}</div> : null}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!ragQuery.trim()) return;
              setRagSearching(true);
              setRagNotice(null);
              try {
                const hits = await window.sapbot.searchKnowledgeBase(ragQuery.trim(), {
                  limit: 6,
                  autoIndex: true,
                });
                setRagHits(hits);
                const latestStatus = await window.sapbot.getKnowledgeRagStatus().catch(() => null);
                if (latestStatus) setRagStatus(latestStatus);
              } catch (err) {
                setRagNotice(err instanceof Error ? err.message : t("Search failed.", "Pencarian gagal."));
              } finally {
                setRagSearching(false);
              }
            }}
            className="flex items-center gap-2"
          >
            <input
              type="search"
              value={ragQuery}
              onChange={(e) => setRagQuery(e.target.value)}
              placeholder={t(
                "Test knowledge_search across Obsidian notes, PDFs, CSVs, and Shared/ docs...",
                "Uji knowledge_search lintas catatan Obsidian, PDF, CSV, dan dokumen Shared/...",
              )}
              className="k3-input min-w-0 flex-1 rounded-lg px-3 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={ragSearching || !ragQuery.trim()}
              className="k3-cta-secondary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              <span>{ragSearching ? t("Searching...", "Mencari...") : t("Search", "Cari")}</span>
            </button>
          </form>

          {ragHits !== null ? (
            ragHits.length === 0 ? (
              <div className="rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-3 py-2 text-[11px] text-[var(--k3-text-tertiary)]">
                {t("No matching passages found.", "Tidak ditemukan potongan dokumen yang cocok.")}
              </div>
            ) : (
              <div className="space-y-1.5">
                {ragHits.map((hit) => (
                  <div
                    key={hit.chunkId}
                    className="space-y-1 rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                      <span className="font-mono font-semibold text-sky-300">{hit.citation}</span>
                      <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                        {hit.searchMode} · {hit.score}
                      </span>
                    </div>
                    {hit.heading ? (
                      <div className="text-[10.5px] font-medium text-[var(--k3-text-secondary)]">
                        {hit.heading}
                      </div>
                    ) : null}
                    <div className="line-clamp-3 whitespace-pre-wrap text-[11px] text-[var(--k3-text-primary)]">
                      {hit.excerpt}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : null}
        </div>
      </SettingsCardGroup>
    </div>
  );
}
