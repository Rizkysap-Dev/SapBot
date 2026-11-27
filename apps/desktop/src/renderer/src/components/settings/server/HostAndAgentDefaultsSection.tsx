import {
  type Agent,
  DEFAULT_HOST_PERSONALITY,
  formatModelDisplayName,
  getProviderDescriptor,
  MAX_HOST_PERSONALITY_LENGTH,
  type ProviderAvailability,
  type ServerSettings,
} from "@sapbot/contracts";
import { Copy, Trash2 } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useI18n } from "../../../i18n";
import { SettingsCardGroup, SettingsSelectRow, SettingsSwitchRow } from "../SettingsPrimitives.js";

export interface HostGeneralSectionProps {
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  scheduleDebouncedUpdate: (key: string, fn: () => void, delayMs?: number) => void;
  flushDebouncedUpdate: (key: string, fn: () => void) => void;
}

export function HostGeneralSection({
  serverSettings,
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
            <div className="mb-1 block text-[11px] font-medium text-slate-400">
              {t("Computer Name", "Nama Komputer")}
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
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
          </div>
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
  scheduleDebouncedUpdate,
  flushDebouncedUpdate,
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
            <p className="text-xs text-slate-400">
              {t(
                `These base instructions are shared with every agent running on ${serverSettings.computerName}.`,
                `Instruksi dasar ini dibagikan ke setiap agen yang berjalan di ${serverSettings.computerName}.`,
              )}
            </p>
            <div className="flex items-center gap-2">
              {hostPersonalityDraft !== DEFAULT_HOST_PERSONALITY ? (
                <button
                  type="button"
                  onClick={() => {
                    setHostPersonalityDraft(DEFAULT_HOST_PERSONALITY);
                    void onUpdateServer({ hostPersonality: DEFAULT_HOST_PERSONALITY });
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-slate-500 hover:text-white"
                >
                  {t("Reset Default", "Reset Bawaan")}
                </button>
              ) : null}
              <span className="font-mono text-[10px] text-slate-500">
                {hostPersonalityDraft.length}/{MAX_HOST_PERSONALITY_LENGTH.toLocaleString()}
              </span>
            </div>
          </div>
          <textarea
            aria-label={t("Host-wide personality and instructions", "Kepribadian dan instruksi seluruh host")}
            rows={6}
            maxLength={MAX_HOST_PERSONALITY_LENGTH}
            value={hostPersonalityDraft}
            onChange={(e) => {
              const val = e.target.value.slice(0, MAX_HOST_PERSONALITY_LENGTH);
              setHostPersonalityDraft(val);
              scheduleDebouncedUpdate("hostPersonality", () => {
                void onUpdateServer({ hostPersonality: val });
              });
            }}
            onBlur={() =>
              flushDebouncedUpdate("hostPersonality", () => {
                if (hostPersonalityDraft !== serverSettings.hostPersonality) {
                  void onUpdateServer({ hostPersonality: hostPersonalityDraft });
                }
              })
            }
            className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-100 focus:border-emerald-500/60 focus:outline-none"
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
  const [gitCoAuthorTrailerDraft, setGitCoAuthorTrailerDraft] = useState(serverSettings.gitCoAuthorTrailer);

  useEffect(() => {
    setGitCoAuthorTrailerDraft(serverSettings.gitCoAuthorTrailer);
  }, [serverSettings.gitCoAuthorTrailer]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t(`Agents on This Computer (${agents.length})`, `Agen di Komputer Ini (${agents.length})`)}
      >
        <div className="divide-y divide-slate-800/80">
          {agents.length === 0 ? (
            <div className="p-4 text-xs text-slate-400">
              {t(
                "No agents remaining on this computer. Return to the workspace to create a new agent.",
                "Tidak ada agen tersisa di komputer ini. Kembali ke ruang kerja untuk membuat agen baru.",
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
                      <span className="font-semibold text-white">{ag.name}</span>
                      {ag.role && <span className="text-slate-400">• {ag.role}</span>}
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                        {provDesc?.displayName ?? provStatus?.displayName ?? ag.providerId} · {friendlyModel}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                      {ag.workspacePath}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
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
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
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
                            className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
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
        title={t("Default Agent Behavior on This Computer", "Perilaku Agen Bawaan di Komputer Ini")}
      >
        <SettingsSelectRow
          title={t("Host timezone", "Zona waktu host")}
          description={t(
            "Timezone used for cron routines and timestamps.",
            "Zona waktu yang digunakan untuk rutinitas cron dan stempel waktu.",
          )}
          value={serverSettings.timezone}
          options={[
            { value: "Asia/Jakarta", label: "Asia/Jakarta (WIB · UTC+7)" },
            { value: "Asia/Makassar", label: "Asia/Makassar (WITA · UTC+8)" },
            { value: "Asia/Singapore", label: "Asia/Singapore (UTC+8)" },
            { value: "UTC", label: "UTC" },
            { value: "America/Los_Angeles", label: "America/Los_Angeles (PT)" },
          ]}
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
          <div className="border-t border-slate-800/70 px-4 py-3">
            <div className="mb-1 text-[11px] font-medium text-slate-400">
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
              placeholder="Co-Authored-By: SapBot <agent@sapbot.local>"
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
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
            "How often SapBot curates durable facts and user preferences from completed turns.",
            "Seberapa sering SapBot mengkurasi fakta penting dan preferensi pengguna dari giliran yang selesai.",
          )}
          value={serverSettings.memoryReviewFrequency}
          options={[
            { value: "every-turn", label: t("Every turn (Real-time)", "Setiap giliran (Real-time)") },
            { value: "daily", label: t("Daily (Recommended)", "Harian (Disarankan)") },
            { value: "weekly", label: t("Weekly", "Mingguan") },
            {
              value: "manual",
              label: t("Manual only (Explicit remember)", "Manual saja (Perintah ingat eksplisit)"),
            },
          ]}
          onChange={(val) =>
            void onUpdateServer({
              memoryReviewFrequency: val as ServerSettings["memoryReviewFrequency"],
            })
          }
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
    </div>
  );
}
