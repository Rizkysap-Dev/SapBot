import {
  type Agent,
  formatProviderDisplayTitle,
  getProviderDescriptor,
  type LocalServerProbeResult,
  type ProviderAccount,
  type ProviderAuthFlowState,
  type ProviderAvailability,
  type ProviderCredentialSummary,
  type ReadinessDiagnosticsSummary,
  type ServerSettings,
  type UsageSummary,
  type VaultItem,
} from "@sapbot/contracts";
import { Plus, RefreshCw, Search, Server, SlidersHorizontal, Trash2, Wrench } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../../i18n";
import { SettingsCardGroup, SettingsSelectRow } from "../SettingsPrimitives.js";
import { AddProviderPresetModal, type ProviderPresetKind } from "./AddProviderPresetModal.js";
import { ProviderAdvancedTab } from "./ProviderAdvancedTab.js";
import { ProviderDetailPanel } from "./ProviderDetailPanel.js";

export { McpServersSection, type McpServersSectionProps } from "./McpServersSection.js";

type ProviderSubTab = "providers" | "custom" | "advanced";

export interface ProvidersSectionProps {
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  agents?: Agent[];
  providers: ProviderAvailability[];
  credentials: ProviderCredentialSummary[];
  vaultItems: VaultItem[];
  isRemoteLinux: boolean;
  onSaveCredential: (input: {
    providerId: string;
    apiKey?: string;
    baseUrl?: string;
    defaultModel?: string;
  }) => Promise<void>;
  onInstallCli: (providerId: string) => Promise<{ ok: boolean; output: string }>;
  onRemoveCli?: (providerId: string) => Promise<{ ok: boolean; output: string }>;
  onRefreshAutomationData: () => Promise<void>;
  onRefreshProviders?: (forceRefresh?: boolean) => Promise<void> | void;
  scheduleDebouncedUpdate: (key: string, fn: () => void, delayMs?: number) => void;
  flushDebouncedUpdate: (key: string, fn: () => void) => void;
  onNotify: (msg: string) => void;
}

export function ProvidersSection({
  serverSettings,
  onUpdateServer,
  agents,
  providers,
  credentials,
  vaultItems,
  isRemoteLinux,
  onSaveCredential,
  onInstallCli,
  onRemoveCli,
  onRefreshAutomationData,
  onRefreshProviders,
  scheduleDebouncedUpdate,
  flushDebouncedUpdate,
  onNotify,
}: ProvidersSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<ProviderSubTab>("providers");
  const [editingProviderId, setEditingProviderId] = useState<string>(() => {
    const firstConnected = providers.find((p) => p.available);
    return firstConnected?.id ?? providers[0]?.id ?? "claude";
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addInitialPreset, setAddInitialPreset] = useState<ProviderPresetKind | null>(null);

  const [localProbes, setLocalProbes] = useState<LocalServerProbeResult[]>([]);
  const [probingLocal, setProbingLocal] = useState(false);
  const [providerAccounts, setProviderAccounts] = useState<ProviderAccount[]>([]);
  const [providerUsageSummary, setProviderUsageSummary] = useState<UsageSummary | null>(null);
  const [authFlowsByProvider, setAuthFlowsByProvider] = useState<Record<string, ProviderAuthFlowState>>({});
  const [readiness, setReadiness] = useState<ReadinessDiagnosticsSummary | null>(null);
  const [loadingReadiness, setLoadingReadiness] = useState(false);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [serverDefaultModelDraft, setServerDefaultModelDraft] = useState(serverSettings.defaultModel);

  const accountPollTimerRef = useRef<number | null>(null);
  const editingProviderIdRef = useRef(editingProviderId);
  editingProviderIdRef.current = editingProviderId;

  useEffect(() => {
    setServerDefaultModelDraft(serverSettings.defaultModel);
  }, [serverSettings.defaultModel]);

  useEffect(() => {
    if (!providers.some((p) => p.id === editingProviderId) && providers[0]) {
      setEditingProviderId(providers[0].id);
    }
  }, [providers, editingProviderId]);

  useEffect(() => {
    return () => {
      if (accountPollTimerRef.current !== null) {
        window.clearInterval(accountPollTimerRef.current);
        accountPollTimerRef.current = null;
      }
    };
  }, []);

  const stopAccountPoll = () => {
    if (accountPollTimerRef.current !== null) {
      window.clearInterval(accountPollTimerRef.current);
      accountPollTimerRef.current = null;
    }
  };

  const startAccountPoll = (providerId: string, baselineCount: number) => {
    stopAccountPoll();
    let ticks = 0;
    accountPollTimerRef.current = window.setInterval(() => {
      ticks += 1;
      void window.sapbot
        .syncProviderAccounts()
        .then(async () => {
          const nextAccounts = await window.sapbot.listProviderAccounts(providerId);
          setProviderAccounts(nextAccounts);
          setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
          await onRefreshAutomationData();
          if (nextAccounts.length > baselineCount || ticks >= 15) {
            stopAccountPoll();
          }
        })
        .catch(() => {
          if (ticks >= 15) stopAccountPoll();
        });
    }, 2000);
  };

  useEffect(() => {
    void window.sapbot
      .listProviderAuthFlows?.()
      .then((flows) => {
        if (Array.isArray(flows)) {
          const next: Record<string, ProviderAuthFlowState> = {};
          for (const f of flows) {
            next[f.providerId] = f;
          }
          setAuthFlowsByProvider(next);
        }
      })
      .catch(() => {});

    const unsub = window.sapbot.onStreamEvent((event) => {
      if (event.type === "provider.auth.updated") {
        setAuthFlowsByProvider((prev) => ({
          ...prev,
          [event.flow.providerId]: event.flow,
        }));
        if (event.flow.phase === "succeeded") {
          void window.sapbot
            .listProviderAccounts(editingProviderIdRef.current)
            .then(setProviderAccounts)
            .catch(() => {});
          void window.sapbot
            .getUsageSummary(30)
            .then(setProviderUsageSummary)
            .catch(() => {});
          void onRefreshAutomationData();
        }
      }
    });
    return unsub;
  }, [onRefreshAutomationData]);

  useEffect(() => {
    void Promise.all([
      window.sapbot.listProviderAccounts(editingProviderId),
      window.sapbot.getUsageSummary(30),
    ])
      .then(([accts, usage]) => {
        setProviderAccounts(accts);
        setProviderUsageSummary(usage);
      })
      .catch(() => {});
  }, [editingProviderId]);

  useEffect(() => {
    void window.sapbot
      .getReadinessDiagnostics({ forceRefresh: false })
      .then(setReadiness)
      .catch(() => {});
  }, []);

  const handleRunLocalProbe = async () => {
    setProbingLocal(true);
    try {
      const res = await window.sapbot.probeLocalServers();
      setLocalProbes(res);
      onNotify(t(`Probed ${res.length} local model servers.`, `${res.length} server model lokal diperiksa.`));
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : t("Failed to probe local servers.", "Gagal memeriksa server lokal."),
      );
    } finally {
      setProbingLocal(false);
    }
  };

  const handleLoadReadiness = async (forceRefresh = false) => {
    setLoadingReadiness(true);
    try {
      const summary = await window.sapbot.getReadinessDiagnostics({ forceRefresh });
      setReadiness(summary);
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : t("Failed to run readiness check.", "Gagal menjalankan pemeriksaan kesiapan."),
      );
    } finally {
      setLoadingReadiness(false);
    }
  };

  const handleDeleteCustomProvider = async (customId: string, kind: "openai-compatible" | "acp") => {
    try {
      if (kind === "openai-compatible") {
        await onUpdateServer({
          customProviders: serverSettings.customProviders.filter((x) => x.id !== customId),
        });
      } else {
        await onUpdateServer({
          customAcpAgents: serverSettings.customAcpAgents.filter((x) => x.id !== customId),
        });
      }
      await onRefreshAutomationData();
      await onRefreshProviders?.(true);
      onNotify(t("Removed custom provider.", "Penyedia kustom dihapus."));
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : t("Failed to delete custom provider.", "Gagal menghapus penyedia kustom."),
      );
    }
  };

  const openAddModal = (preset: ProviderPresetKind | null = null) => {
    setAddInitialPreset(preset);
    setAddModalOpen(true);
    if (localProbes.length === 0) {
      void window.sapbot
        .probeLocalServers()
        .then(setLocalProbes)
        .catch(() => {});
    }
  };

  const filteredProviders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return providers;
    return providers.filter((p) => {
      const desc = getProviderDescriptor(p.id);
      return `${p.displayName} ${p.id} ${desc?.cliName ?? ""} ${desc?.subscriptionLabel ?? ""} ${p.activeAccountEmail ?? ""} ${p.accountLabel ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [providers, searchQuery]);

  const connectedProviders = useMemo(() => filteredProviders.filter((p) => p.available), [filteredProviders]);
  const availableProviders = useMemo(
    () => filteredProviders.filter((p) => !p.available),
    [filteredProviders],
  );

  const activeProv = providers.find((p) => p.id === editingProviderId);
  const activeCred = credentials.find((c) => c.providerId === editingProviderId);

  const renderProviderListItem = (prov: ProviderAvailability) => {
    const selected = editingProviderId === prov.id;
    const desc = getProviderDescriptor(prov.id);
    const listTitle = formatProviderDisplayTitle(prov.id, prov.displayName);
    const statusText =
      prov.activeAccountEmail ??
      prov.accountLabel ??
      (prov.available
        ? t("Connected", "Terhubung")
        : desc?.subscriptionLabel
          ? `${desc.subscriptionLabel}${prov.binaryPath === null && desc.cliBinary ? ` · ${t("Install CLI", "Pasang CLI")}` : ""}`
          : desc?.authType === "local"
            ? t("Local server", "Server lokal")
            : t("API Key", "Kunci API"));

    return (
      <button
        type="button"
        key={prov.id}
        onClick={() => setEditingProviderId(prov.id)}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left transition ${
          selected
            ? "bg-emerald-500/15 text-slate-50 ring-1 ring-inset ring-emerald-500/40"
            : "hover:bg-slate-900/70"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                prov.available ? "bg-emerald-400" : "bg-slate-600"
              }`}
            />
            <span className="truncate text-xs font-semibold text-slate-100">{listTitle}</span>
            {(prov.accountCount ?? 0) > 1 && (
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                {prov.accountCount}
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate pl-4 text-[11px] text-slate-400">{statusText}</div>
        </div>
      </button>
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950/90 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("providers")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "providers"
                ? "bg-slate-800 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Server className="h-3.5 w-3.5" />
            <span>
              {t("Providers & Accounts", "Penyedia & Akun")} ({connectedProviders.length}/{providers.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("custom")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "custom"
                ? "bg-slate-800 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              {t("Custom & Local", "Kustom & Lokal")} (
              {serverSettings.customProviders.length + serverSettings.customAcpAgents.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("advanced")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              activeTab === "advanced"
                ? "bg-slate-800 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Wrench className="h-3.5 w-3.5" />
            <span>{t("Advanced & Diagnostics", "Lanjutan & Diagnostik")}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => openAddModal(null)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C] transition hover:bg-emerald-400"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t("Add Provider", "Tambah Penyedia")}</span>
        </button>
      </div>

      {activeTab === "providers" && (
        <>
          {/* Compact Default Provider Bar */}
          <SettingsCardGroup title={t("Default for New Agents", "Penyedia Bawaan Agen Baru")}>
            <SettingsSelectRow
              title={t("Default Provider", "Penyedia Bawaan")}
              description={t(
                "Used automatically when you create a new agent.",
                "Otomatis dipakai saat membuat agen baru.",
              )}
              value={serverSettings.defaultProviderId}
              options={providers.map((p) => ({
                value: p.id,
                label: `${p.displayName} (${p.available ? t("Ready", "Siap") : t("Needs setup", "Belum diatur")})`,
              }))}
              onChange={(val) => {
                const nextProv = providers.find((p) => p.id === val);
                const nextModel =
                  nextProv?.defaultModel ?? nextProv?.models[0] ?? serverSettings.defaultModel;
                setServerDefaultModelDraft(nextModel);
                void onUpdateServer({ defaultProviderId: val, defaultModel: nextModel });
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 px-4 py-3">
              <div className="text-xs font-semibold text-slate-200">{t("Default Model", "Model Bawaan")}</div>
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const activeDefaultProv = providers.find((p) => p.id === serverSettings.defaultProviderId);
                  const presets = activeDefaultProv?.models ?? [];
                  return (
                    <>
                      {presets.length > 0 && (
                        <select
                          aria-label={t("Preset default model", "Pilih model bawaan")}
                          value={presets.includes(serverDefaultModelDraft) ? serverDefaultModelDraft : ""}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            setServerDefaultModelDraft(e.target.value);
                            void onUpdateServer({ defaultModel: e.target.value });
                          }}
                          className="max-w-[200px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200"
                        >
                          {!presets.includes(serverDefaultModelDraft) && (
                            <option value="">{t("Custom...", "Kustom...")}</option>
                          )}
                          {presets.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        aria-label={t("Default model ID", "ID model bawaan")}
                        value={serverDefaultModelDraft}
                        onChange={(e) => {
                          const val = e.target.value;
                          setServerDefaultModelDraft(val);
                          scheduleDebouncedUpdate("serverDefaultModel", () => {
                            if (val.trim()) void onUpdateServer({ defaultModel: val.trim() });
                          });
                        }}
                        onBlur={() =>
                          flushDebouncedUpdate("serverDefaultModel", () => {
                            const trimmed = serverDefaultModelDraft.trim();
                            if (trimmed && trimmed !== serverSettings.defaultModel) {
                              void onUpdateServer({ defaultModel: trimmed });
                            }
                          })
                        }
                        placeholder="claude-sonnet-5-5"
                        className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                      />
                    </>
                  );
                })()}
              </div>
            </div>
          </SettingsCardGroup>

          {/* Master-Detail Provider View */}
          <SettingsCardGroup title={t("Providers & Connections", "Daftar Penyedia & Koneksi")}>
            <div className="grid grid-cols-1 lg:grid-cols-[17.5rem_minmax(0,1fr)]">
              {/* Left Sidebar List */}
              <div className="flex flex-col border-b border-slate-800/80 bg-slate-950/40 lg:max-h-[38rem] lg:border-r lg:border-b-0">
                <div className="border-b border-slate-800/70 p-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-500" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t("Search providers...", "Cari penyedia...")}
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pr-2.5 pl-8 text-xs text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex-1 divide-y divide-slate-800/40 overflow-y-auto">
                  {connectedProviders.length > 0 && (
                    <div>
                      <div className="bg-slate-950/80 px-3.5 py-1.5 text-[10px] font-semibold tracking-wider text-emerald-400 uppercase">
                        {t("Connected", "Terhubung")} ({connectedProviders.length})
                      </div>
                      <div className="divide-y divide-slate-800/40">
                        {connectedProviders.map(renderProviderListItem)}
                      </div>
                    </div>
                  )}

                  {availableProviders.length > 0 && (
                    <div>
                      <div className="bg-slate-950/80 px-3.5 py-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                        {t("Available / Needs Setup", "Perlu Diatur / Lainnya")} ({availableProviders.length})
                      </div>
                      <div className="divide-y divide-slate-800/40">
                        {availableProviders.map(renderProviderListItem)}
                      </div>
                    </div>
                  )}

                  {filteredProviders.length === 0 && (
                    <div className="p-4 text-center text-xs text-slate-500">
                      {t("No matching providers.", "Tidak ada penyedia yang cocok.")}
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-800/70 p-2">
                  <button
                    type="button"
                    onClick={() => openAddModal(null)}
                    className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/10"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    <span>{t("Add Custom Provider", "Tambah Penyedia Kustom")}</span>
                  </button>
                </div>
              </div>

              {/* Right Contextual Detail Panel */}
              <div className="min-w-0">
                <ProviderDetailPanel
                  providerId={editingProviderId}
                  serverSettings={serverSettings}
                  onUpdateServer={onUpdateServer}
                  agents={agents}
                  availability={activeProv}
                  credential={activeCred}
                  vaultItems={vaultItems}
                  isRemoteLinux={isRemoteLinux}
                  accounts={providerAccounts}
                  usageSummary={providerUsageSummary}
                  authFlow={authFlowsByProvider[editingProviderId]}
                  onSetAccounts={setProviderAccounts}
                  onSetUsageSummary={setProviderUsageSummary}
                  onSetAuthFlow={(pid, flow) =>
                    setAuthFlowsByProvider((prev) => {
                      if (!flow) {
                        const next = { ...prev };
                        delete next[pid];
                        return next;
                      }
                      return { ...prev, [pid]: flow };
                    })
                  }
                  onStartAccountPoll={startAccountPoll}
                  onSaveCredential={onSaveCredential}
                  onInstallCli={onInstallCli}
                  onRemoveCli={onRemoveCli}
                  onRefreshAutomationData={onRefreshAutomationData}
                  onRefreshProviders={onRefreshProviders}
                  onDeleteCustomProvider={handleDeleteCustomProvider}
                  onNotify={onNotify}
                />
              </div>
            </div>
          </SettingsCardGroup>
        </>
      )}

      {activeTab === "custom" && (
        <div className="space-y-6">
          <SettingsCardGroup
            title={t(
              "Local Model Servers (Ollama · LM Studio · vLLM)",
              "Server Model Lokal (Ollama · LM Studio · vLLM)",
            )}
          >
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">
                  {t(
                    "Scan localhost for running local model servers and add them in one click.",
                    "Pindai server model lokal yang aktif di server ini untuk langsung ditambahkan.",
                  )}
                </p>
                <button
                  type="button"
                  disabled={probingLocal}
                  onClick={() => void handleRunLocalProbe()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${probingLocal ? "animate-spin" : ""}`} />
                  <span>
                    {probingLocal
                      ? t("Scanning...", "Memindai...")
                      : t("Scan Local Servers", "Pindai Server Lokal")}
                  </span>
                </button>
              </div>
              {localProbes.length > 0 && (
                <div className="space-y-2">
                  {localProbes.map((probe) => (
                    <div
                      key={probe.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-slate-200">{probe.name}</div>
                        <div className="font-mono text-[10px] text-slate-500">{probe.url}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                            probe.online
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {probe.online
                            ? `${t("Running", "Aktif")} (${probe.latencyMs ?? 0}ms)`
                            : t("Offline", "Luring")}
                        </span>
                        {(probe.id === "ollama" || probe.id === "lmstudio") && (
                          <button
                            type="button"
                            onClick={() => openAddModal(probe.id as ProviderPresetKind)}
                            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                          >
                            {t("Configure", "Tambahkan")}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </SettingsCardGroup>

          <SettingsCardGroup title={t("Custom Cloud Endpoints", "Penyedia API Kustom")}>
            <div className="space-y-2.5 p-4 text-xs">
              {serverSettings.customProviders.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                  <span>
                    {t(
                      "No custom OpenAI-compatible providers added yet (e.g. OpenRouter, Groq, Together, vLLM).",
                      "Belum ada penyedia API kustom (mis. OpenRouter, Groq, Together, vLLM).",
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => openAddModal("openai-compatible")}
                    className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t("Add Endpoint", "Tambah Penyedia")}</span>
                  </button>
                </div>
              ) : (
                serverSettings.customProviders.map((cp) => (
                  <div
                    key={cp.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-100">{cp.name}</div>
                      <div className="truncate font-mono text-[11px] text-slate-400">
                        {cp.baseUrl} · {cp.defaultModel}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProviderId(cp.id);
                          setActiveTab("providers");
                        }}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                      >
                        {t("Configure", "Atur")}
                      </button>
                      {confirmKey === `custom-prov:${cp.id}` ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmKey(null);
                              void handleDeleteCustomProvider(cp.id, "openai-compatible");
                            }}
                            className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                          >
                            {t("Delete?", "Hapus?")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKey(null)}
                            className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmKey(`custom-prov:${cp.id}`)}
                          className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </SettingsCardGroup>

          <SettingsCardGroup title={t("Custom CLI Agents (ACP)", "Agen CLI Kustom (ACP)")}>
            <div className="space-y-2.5 p-4 text-xs">
              {serverSettings.customAcpAgents.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400">
                  <span>
                    {t(
                      "No custom CLI agents registered yet.",
                      "Belum ada agen CLI eksternal yang didaftarkan.",
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => openAddModal("acp-agent")}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t("Add CLI Agent", "Tambah Agen CLI")}</span>
                  </button>
                </div>
              ) : (
                serverSettings.customAcpAgents.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-100">{item.name}</div>
                      <div className="truncate font-mono text-[11px] text-emerald-400">{item.command}</div>
                    </div>
                    {confirmKey === `custom-acp:${item.id}` ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmKey(null);
                            void handleDeleteCustomProvider(item.id, "acp");
                          }}
                          className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                        >
                          {t("Delete?", "Hapus?")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmKey(null)}
                          className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmKey(`custom-acp:${item.id}`)}
                        className="rounded p-1 text-rose-400 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </SettingsCardGroup>
        </div>
      )}

      {activeTab === "advanced" && (
        <ProviderAdvancedTab
          serverSettings={serverSettings}
          providers={providers}
          readiness={readiness}
          loadingReadiness={loadingReadiness}
          onLoadReadiness={handleLoadReadiness}
          onUpdateServer={onUpdateServer}
        />
      )}

      <AddProviderPresetModal
        open={addModalOpen}
        initialPreset={addInitialPreset}
        localProbes={localProbes}
        serverSettings={serverSettings}
        vaultItems={vaultItems}
        onClose={() => setAddModalOpen(false)}
        onUpdateServer={onUpdateServer}
        onSaveCredential={onSaveCredential}
        onRefresh={async () => {
          await onRefreshAutomationData();
          await onRefreshProviders?.(true);
        }}
        onCreated={(newId) => {
          setEditingProviderId(newId);
          setActiveTab("providers");
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
