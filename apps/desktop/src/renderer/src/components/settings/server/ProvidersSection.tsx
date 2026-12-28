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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../../i18n";
import { BrandIcon } from "../../BrandIcon.js";
import { K3SegmentControl, K3StatusDot } from "../../ui/HorizonPrimitives.js";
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

  const stopAccountPoll = useCallback(() => {
    if (accountPollTimerRef.current !== null) {
      window.clearTimeout(accountPollTimerRef.current);
      accountPollTimerRef.current = null;
    }
  }, []);

  useEffect(() => stopAccountPoll, [editingProviderId, stopAccountPoll]);

  const startAccountPoll = (providerId: string, baselineCount: number) => {
    stopAccountPoll();
    let ticks = 0;
    const schedule = () => {
      const timer = window.setTimeout(async () => {
        const current = () =>
          accountPollTimerRef.current === timer && editingProviderIdRef.current === providerId;
        if (!current()) return;
        ticks += 1;
        try {
          // The host syncs discovered accounts when the sign-in flow completes.
          const nextAccounts = await window.sapbot.listProviderAccounts(providerId);
          if (!current()) return;
          setProviderAccounts(nextAccounts);
          if (nextAccounts.length > baselineCount) {
            stopAccountPoll();
            await onRefreshProviders?.();
            const usage = await window.sapbot.getUsageSummary(30);
            if (editingProviderIdRef.current === providerId) setProviderUsageSummary(usage);
            return;
          }
        } catch {
          // Retry transient account discovery failures within the tick budget.
        }
        if (!current()) return;
        if (ticks >= 15) stopAccountPoll();
        else schedule();
      }, 2000);
      accountPollTimerRef.current = timer;
    };
    schedule();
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
          if (event.flow.providerId === editingProviderIdRef.current) stopAccountPoll();
          void window.sapbot
            .listProviderAccounts(editingProviderIdRef.current)
            .then(setProviderAccounts)
            .catch(() => {});
          void window.sapbot
            .getUsageSummary(30)
            .then(setProviderUsageSummary)
            .catch(() => {});
          void Promise.resolve(onRefreshProviders?.()).catch(() => {});
        }
      }
    });
    return unsub;
  }, [onRefreshProviders, stopAccountPoll]);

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
        className={`k3-row-hover flex w-full cursor-pointer items-center justify-between gap-2.5 px-3.5 py-2.5 text-left ${
          selected ? "bg-[var(--k3-bg-elevated)]" : ""
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {selected ? (
            <span className="h-5 w-[2.5px] shrink-0 rounded-full bg-[#FF4D8D]" />
          ) : (
            <K3StatusDot tone={prov.available ? "healthy" : "muted"} />
          )}
          <BrandIcon name={prov.id} size="xs" variant="badge" tone={selected ? "color" : "mono"} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className={`truncate text-xs font-semibold ${
                  selected ? "text-[var(--k3-text-primary)]" : "text-[var(--k3-text-secondary)]"
                }`}
              >
                {listTitle}
              </span>
              {selected && prov.available && <K3StatusDot tone="healthy" className="h-1.5 w-1.5" />}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
              {statusText}
            </div>
          </div>
        </div>
        {(prov.accountCount ?? 0) > 1 && (
          <span className="shrink-0 font-mono text-[10.5px] text-[var(--k3-text-secondary)] tabular-nums">
            {prov.accountCount}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <K3SegmentControl
          value={activeTab}
          onChange={setActiveTab}
          options={[
            {
              id: "providers",
              label: `${t("Providers & Accounts", "Penyedia & Akun")} (${connectedProviders.length}/${providers.length})`,
              icon: <Server className="h-3.5 w-3.5" />,
            },
            {
              id: "custom",
              label: `${t("Custom & Local", "Kustom & Lokal")} (${serverSettings.customProviders.length + serverSettings.customAcpAgents.length})`,
              icon: <SlidersHorizontal className="h-3.5 w-3.5" />,
            },
            {
              id: "advanced",
              label: t("Advanced & Diagnostics", "Lanjutan & Diagnostik"),
              icon: <Wrench className="h-3.5 w-3.5" />,
            },
          ]}
        />

        <button
          type="button"
          onClick={() => openAddModal(null)}
          className="k3-cta-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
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
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] px-4 py-3">
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("Default Model", "Model Bawaan")}
              </div>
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
                          className="k3-input max-w-[200px] px-2.5 py-1.5 font-mono text-xs"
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
                        placeholder="claude-sonnet-4-6"
                        className="k3-input w-48 px-2.5 py-1.5 font-mono text-xs"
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
              <div className="flex flex-col border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] lg:max-h-[40rem] lg:border-r lg:border-b-0">
                <div className="border-b border-[var(--k3-border-subtle)] p-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--k3-text-tertiary)]" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t("Search providers...", "Cari penyedia...")}
                      className="k3-input w-full py-1.5 pr-2.5 pl-8 text-xs"
                    />
                  </div>
                </div>

                <div className="flex-1 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
                  {connectedProviders.length > 0 && (
                    <div>
                      <div className="k3-eyebrow bg-[var(--k3-bg-sidebar)] px-3.5 py-1.5 text-[#2CE58B]">
                        {t("Connected", "Terhubung")} ({connectedProviders.length})
                      </div>
                      <div className="divide-y divide-[var(--k3-border-subtle)]">
                        {connectedProviders.map(renderProviderListItem)}
                      </div>
                    </div>
                  )}

                  {availableProviders.length > 0 && (
                    <div>
                      <div className="k3-eyebrow bg-[var(--k3-bg-sidebar)] px-3.5 py-1.5">
                        {t("Available / Needs Setup", "Perlu Diatur / Lainnya")} ({availableProviders.length})
                      </div>
                      <div className="divide-y divide-[var(--k3-border-subtle)]">
                        {availableProviders.map(renderProviderListItem)}
                      </div>
                    </div>
                  )}

                  {filteredProviders.length === 0 && (
                    <div className="p-4 text-center text-xs text-[var(--k3-text-tertiary)]">
                      {t("No matching providers.", "Tidak ada penyedia yang cocok.")}
                    </div>
                  )}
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
                <p className="text-xs text-[var(--k3-text-secondary)]">
                  {t(
                    "Scan localhost for running local model servers and add them in one click.",
                    "Pindai server model lokal yang aktif di server ini untuk langsung ditambahkan.",
                  )}
                </p>
                <button
                  type="button"
                  disabled={probingLocal}
                  onClick={() => void handleRunLocalProbe()}
                  className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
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
                <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                  {localProbes.map((probe) => (
                    <div
                      key={probe.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <K3StatusDot tone={probe.online ? "healthy" : "muted"} />
                        <div>
                          <div className="font-semibold text-[var(--k3-text-primary)]">{probe.name}</div>
                          <div className="font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                            {probe.url}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`font-mono text-[11px] ${
                            probe.online ? "text-[#2CE58B]" : "text-[var(--k3-text-tertiary)]"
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
                            className="k3-cta-secondary px-2.5 py-1 text-[11px] font-medium"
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
            <div className="p-4 text-xs">
              {serverSettings.customProviders.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--k3-text-secondary)]">
                  <span>
                    {t(
                      "No custom OpenAI-compatible providers added yet (e.g. OpenRouter, Groq, Together, vLLM).",
                      "Belum ada penyedia API kustom (mis. OpenRouter, Groq, Together, vLLM).",
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => openAddModal("openai-compatible")}
                    className="k3-cta-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t("Add Endpoint", "Tambah Penyedia")}</span>
                  </button>
                </div>
              ) : (
                <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                  {serverSettings.customProviders.map((cp) => (
                    <div
                      key={cp.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-[var(--k3-text-primary)]">{cp.name}</div>
                        <div className="truncate font-mono text-[11px] text-[var(--k3-text-tertiary)]">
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
                          className="k3-cta-secondary px-2.5 py-1 text-[11px]"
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
                              className="k3-cta-danger px-2 py-0.5 text-[10px] font-semibold"
                            >
                              {t("Delete?", "Hapus?")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmKey(null)}
                              className="k3-cta-secondary px-1.5 py-0.5 text-[10px]"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={t(`Delete provider ${cp.name}`, `Hapus penyedia ${cp.name}`)}
                            onClick={() => setConfirmKey(`custom-prov:${cp.id}`)}
                            className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-rose-500/10 hover:text-[#F05252]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </SettingsCardGroup>

          <SettingsCardGroup title={t("Custom CLI Agents (ACP)", "Agen CLI Kustom (ACP)")}>
            <div className="p-4 text-xs">
              {serverSettings.customAcpAgents.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--k3-text-secondary)]">
                  <span>
                    {t(
                      "No custom CLI agents registered yet.",
                      "Belum ada agen CLI eksternal yang didaftarkan.",
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => openAddModal("acp-agent")}
                    className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{t("Add CLI Agent", "Tambah Agen CLI")}</span>
                  </button>
                </div>
              ) : (
                <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                  {serverSettings.customAcpAgents.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-[var(--k3-text-primary)]">{item.name}</div>
                        <div className="truncate font-mono text-[11px] text-[#2CE58B]">{item.command}</div>
                      </div>
                      {confirmKey === `custom-acp:${item.id}` ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmKey(null);
                              void handleDeleteCustomProvider(item.id, "acp");
                            }}
                            className="k3-cta-danger px-2 py-0.5 text-[10px] font-semibold"
                          >
                            {t("Delete?", "Hapus?")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKey(null)}
                            className="k3-cta-secondary px-1.5 py-0.5 text-[10px]"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={t(`Delete CLI agent ${item.name}`, `Hapus agen CLI ${item.name}`)}
                          onClick={() => setConfirmKey(`custom-acp:${item.id}`)}
                          className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-rose-500/10 hover:text-[#F05252]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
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
