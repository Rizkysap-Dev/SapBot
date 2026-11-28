import {
  getProviderDescriptor,
  getProviderModels,
  type LocalServerProbeResult,
  type McpServer,
  type ProviderAccount,
  type ProviderAuthFlowState,
  type ProviderAvailability,
  type ProviderConnectionTestResult,
  type ProviderCredentialSummary,
  type ReadinessDiagnosticsSummary,
  type ServerSettings,
  type UsageSummary,
  type VaultItem,
} from "@sapbot/contracts";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  XCircle,
  Zap,
} from "lucide-react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../../i18n";
import {
  buildUsageByAccountMap,
  formatCompactTokens,
  formatUsdShort,
  getAccountPrimaryName,
  getAccountUsageBreakdown,
} from "../../../utils/account-format.js";
import { BrandIcon } from "../../BrandIcon.js";
import { PasswordInput } from "../../PasswordInput.js";
import { ProviderAuthFlowCard } from "../../ProviderAuthFlowCard.js";
import { SettingsCardGroup, SettingsSelectRow } from "../SettingsPrimitives.js";

export interface ProvidersSectionProps {
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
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
  const [localProbes, setLocalProbes] = useState<LocalServerProbeResult[]>([]);
  const [probingLocal, setProbingLocal] = useState(false);
  const [editingProviderId, setEditingProviderId] = useState<string>("claude");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [defaultModelDraft, setDefaultModelDraft] = useState("");
  const [installingProviderId, setInstallingProviderId] = useState<string | null>(null);
  const [cliActionBanner, setCliActionBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionTestResult, setConnectionTestResult] = useState<ProviderConnectionTestResult | null>(null);
  const [providerAccounts, setProviderAccounts] = useState<ProviderAccount[]>([]);
  const [providerUsageSummary, setProviderUsageSummary] = useState<UsageSummary | null>(null);
  const [authFlowsByProvider, setAuthFlowsByProvider] = useState<Record<string, ProviderAuthFlowState>>({});
  const [newAccountAuthType, setNewAccountAuthType] = useState<"api-key" | "subscription">("api-key");
  const [newAccountLabel, setNewAccountLabel] = useState("");
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<ReadinessDiagnosticsSummary | null>(null);
  const [loadingReadiness, setLoadingReadiness] = useState(false);

  const [serverDefaultModelDraft, setServerDefaultModelDraft] = useState(serverSettings.defaultModel);
  const [backupProviderDraft, setBackupProviderDraft] = useState<string>(
    providers[0]?.id ?? serverSettings.defaultProviderId,
  );
  const [backupModelDraft, setBackupModelDraft] = useState<string>(
    providers[0]?.models[0] ?? providers[0]?.defaultModel ?? "",
  );
  const [customProvName, setCustomProvName] = useState("");
  const [customProvUrl, setCustomProvUrl] = useState("");
  const [customProvModel, setCustomProvModel] = useState("gpt-4o");
  const [customProvApiKey, setCustomProvApiKey] = useState("");
  const [acpName, setAcpName] = useState("");
  const [acpCommand, setAcpCommand] = useState("");

  const accountPollTimerRef = useRef<number | null>(null);
  const editingProviderIdRef = useRef(editingProviderId);
  editingProviderIdRef.current = editingProviderId;
  const credentialsRef = useRef(credentials);
  credentialsRef.current = credentials;
  const providersRef = useRef(providers);
  providersRef.current = providers;

  useEffect(() => {
    setServerDefaultModelDraft(serverSettings.defaultModel);
  }, [serverSettings.defaultModel]);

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

  useEffect(() => {
    void window.sapbot
      .getReadinessDiagnostics({ forceRefresh: false })
      .then(setReadiness)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const cred = credentialsRef.current.find((c) => c.providerId === editingProviderId);
    const descriptor = getProviderDescriptor(editingProviderId);
    const provAvail = providersRef.current.find((p) => p.id === editingProviderId);
    setConfirmKey(null);
    setConnectionTestResult(null);
    setCliActionBanner(null);
    setApiKeyDraft("");
    setBaseUrlDraft(cred?.baseUrl ?? descriptor?.defaultBaseUrl ?? provAvail?.defaultBaseUrl ?? "");
    setDefaultModelDraft(cred?.defaultModel ?? descriptor?.defaultModel ?? provAvail?.defaultModel ?? "");
    setNewAccountAuthType(descriptor?.loginCommand ? "subscription" : "api-key");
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

  const activeDesc = getProviderDescriptor(editingProviderId);
  const activeProv = providers.find((p) => p.id === editingProviderId);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Default Provider & Context Tuning", "Penyedia Bawaan & Penyetelan Konteks")}
      >
        <SettingsSelectRow
          title={t("Default provider for new agents", "Penyedia bawaan untuk agen baru")}
          description={t(
            "Primary coding harness selected when creating a new agent.",
            "Harness pengodean utama yang dipilih saat membuat agen baru.",
          )}
          value={serverSettings.defaultProviderId}
          options={providers.map((p) => ({
            value: p.id,
            label: `${p.displayName} (${p.available ? t("Ready", "Siap") : t("Not configured", "Belum dikonfigurasi")})`,
          }))}
          onChange={(val) => {
            const nextProv = providers.find((p) => p.id === val);
            const nextModel = nextProv?.defaultModel ?? nextProv?.models[0] ?? serverSettings.defaultModel;
            setServerDefaultModelDraft(nextModel);
            void onUpdateServer({ defaultProviderId: val, defaultModel: nextModel });
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/70 p-4">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-200">
              {t("Default model for new agents", "Model bawaan untuk agen baru")}
            </div>
            <div className="text-[11px] text-slate-400">
              {t(
                "Model pre-selected when hiring a new agent on this host.",
                "Model yang otomatis dipilih saat membuat agen baru di host ini.",
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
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
        <div className="space-y-2.5 border-t border-slate-800/70 p-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-slate-200">
                {t("Host fallback backup models", "Model cadangan fallback host")} (
                {serverSettings.backupModels.length}/8)
              </div>
              <div className="text-[11px] text-slate-400">
                {t(
                  "Global failover chain used if an agent's primary model encounters rate limits or outages.",
                  "Rantai failover global saat model utama agen terkena batas kuota atau gangguan.",
                )}
              </div>
            </div>
          </div>
          {serverSettings.backupModels.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {serverSettings.backupModels.map((bm, idx) => (
                <span
                  key={`${bm.providerId}:${bm.model}:${idx}`}
                  className="sapbot-matte-inset inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] text-slate-200"
                >
                  <span>
                    {idx + 1}. {bm.providerId}/{bm.model}
                  </span>
                  <button
                    type="button"
                    aria-label={t("Remove backup model", "Hapus model cadangan")}
                    onClick={() =>
                      void onUpdateServer({
                        backupModels: serverSettings.backupModels.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {serverSettings.backupModels.length < 8 && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t("Backup provider", "Penyedia cadangan")}
                value={backupProviderDraft}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setBackupProviderDraft(nextId);
                  const prov = providers.find((p) => p.id === nextId);
                  setBackupModelDraft(prov?.models[0] ?? prov?.defaultModel ?? "");
                }}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
              <input
                aria-label={t("Backup model ID", "ID model cadangan")}
                type="text"
                value={backupModelDraft}
                onChange={(e) => setBackupModelDraft(e.target.value)}
                placeholder={t("Backup model ID", "ID model cadangan")}
                className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
              <button
                type="button"
                onClick={() => {
                  const modelId = backupModelDraft.trim();
                  if (!modelId) return;
                  const exists = serverSettings.backupModels.some(
                    (b) => b.providerId === backupProviderDraft && b.model === modelId,
                  );
                  if (exists) return;
                  void onUpdateServer({
                    backupModels: [
                      ...serverSettings.backupModels,
                      { providerId: backupProviderDraft, model: modelId },
                    ],
                  });
                }}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
              >
                + {t("Add Backup", "Tambah Cadangan")}
              </button>
            </div>
          )}
        </div>
        <SettingsSelectRow
          title={t("Claude Auto-Compact Window", "Jendela Ringkas Otomatis Claude")}
          description={t(
            "Token threshold before automatic conversation compaction triggers.",
            "Ambang batas token sebelum peringkasan percakapan otomatis berjalan.",
          )}
          value={String(serverSettings.claudeCompactWindowTokens)}
          options={[
            { value: "64000", label: t("64,000 tokens", "64.000 token") },
            { value: "128000", label: t("128,000 tokens (Default)", "128.000 token (Bawaan)") },
            { value: "200000", label: t("200,000 tokens", "200.000 token") },
          ]}
          onChange={(val) => void onUpdateServer({ claudeCompactWindowTokens: Number(val) })}
        />
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          `All Coding Agent Providers & Subscriptions (${providers.length})`,
          `Semua Penyedia Agen Pengodean & Langganan (${providers.length})`,
        )}
      >
        <div className="grid grid-cols-1 gap-2.5 p-4 md:grid-cols-2">
          {providers.map((prov) => {
            const desc = getProviderDescriptor(prov.id);
            const selected = editingProviderId === prov.id;
            const catalogModels = getProviderModels(prov.id, prov.models, prov.modelLabels);
            return (
              <button
                type="button"
                key={prov.id}
                onClick={() => setEditingProviderId(prov.id)}
                className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                  selected ? "sapbot-active-chip" : "sapbot-matte-inset hover:border-zinc-500"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${prov.available ? "bg-emerald-400" : "bg-slate-600"}`}
                    />
                    <span className="text-xs font-semibold text-white">{prov.displayName}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-400 uppercase">
                      {desc?.cliName ?? prov.transport}
                    </span>
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[9px] text-slate-400">
                      {catalogModels.length} {t("models", "model")}
                    </span>
                    {prov.modelSource === "live" && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                        Live
                      </span>
                    )}
                    {prov.modelSource === "cache" && (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                        Cache
                      </span>
                    )}
                    {(prov.accountCount ?? 0) > 1 && (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                        {prov.accountCount ?? 0} {t("accounts", "akun")}
                      </span>
                    )}
                  </div>
                  <span
                    className={`max-w-44 truncate rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      prov.authMethod === "subscription"
                        ? "bg-sky-500/15 text-sky-300"
                        : prov.available
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "text-slate-400"
                    }`}
                  >
                    {prov.activeAccountEmail ??
                      prov.accountLabel ??
                      (prov.available ? t("Connected", "Terhubung") : t("Setup", "Atur"))}
                  </span>
                </div>
                <p className="mt-1 line-clamp-1 text-[11px] text-slate-400">
                  {prov.note ?? desc?.onboardingDescription ?? ""}
                </p>
              </button>
            );
          })}
        </div>

        <div className="sapbot-matte-inset space-y-4 border-t p-4">
          {/* 1. Selected Provider Header + CLI Status */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-100">
                  {activeDesc?.displayName ?? activeProv?.displayName ?? editingProviderId}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    activeProv?.available
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  {activeProv?.available ? t("Ready", "Siap") : t("Not Configured", "Belum Diatur")}
                </span>
                {activeDesc?.subscriptionLabel && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                    <ShieldCheck className="h-3 w-3" />
                    {activeDesc.subscriptionLabel}
                  </span>
                )}
                {activeDesc?.cliBinary && (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                      activeProv?.binaryPath
                        ? "bg-emerald-500/10 text-emerald-300"
                        : "bg-amber-500/10 text-amber-300"
                    }`}
                  >
                    {activeProv?.binaryPath
                      ? t(`CLI Ready (${activeDesc.cliBinary})`, `CLI Siap (${activeDesc.cliBinary})`)
                      : t(
                          `CLI Not Installed (${activeDesc.cliBinary})`,
                          `CLI Belum Terpasang (${activeDesc.cliBinary})`,
                        )}
                  </span>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                {activeDesc?.signInMessage ?? activeDesc?.description ?? activeProv?.note ?? ""}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={syncingAccounts}
                onClick={async () => {
                  setSyncingAccounts(true);
                  try {
                    await window.sapbot.syncProviderAccounts();
                    setProviderAccounts(await window.sapbot.listProviderAccounts(editingProviderId));
                    setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
                    if (onRefreshProviders) {
                      await onRefreshProviders(true);
                    } else {
                      await onRefreshAutomationData();
                    }
                    onNotify(
                      isRemoteLinux
                        ? t(
                            "Synced host accounts & live model catalogs.",
                            "Akun host & katalog model live tersinkron.",
                          )
                        : t(
                            "Synced Mac accounts & live model catalogs.",
                            "Akun Mac & katalog model live tersinkron.",
                          ),
                    );
                  } catch (err) {
                    onNotify(
                      err instanceof Error
                        ? err.message
                        : t("Failed to sync host accounts.", "Gagal menyinkronkan akun host."),
                    );
                  } finally {
                    setSyncingAccounts(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingAccounts ? "animate-spin" : ""}`} />
                <span>{t("Sync", "Sinkronkan")}</span>
              </button>

              {activeDesc?.installCommand && (
                <button
                  type="button"
                  disabled={installingProviderId === editingProviderId}
                  onClick={async () => {
                    setInstallingProviderId(editingProviderId);
                    setCliActionBanner(null);
                    try {
                      const res = await onInstallCli(editingProviderId);
                      setCliActionBanner({ ok: res.ok, text: res.output });
                      await onRefreshProviders?.(true);
                      onNotify(
                        res.ok
                          ? t(
                              `${activeDesc?.displayName ?? editingProviderId} CLI installed/updated.`,
                              `CLI ${activeDesc?.displayName ?? editingProviderId} berhasil dipasang/diperbarui.`,
                            )
                          : res.output.slice(0, 120),
                      );
                    } catch (err) {
                      const msg =
                        err instanceof Error
                          ? err.message
                          : t("Failed to install CLI.", "Gagal memasang CLI.");
                      setCliActionBanner({ ok: false, text: msg });
                      onNotify(msg);
                    } finally {
                      setInstallingProviderId(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>
                    {installingProviderId === editingProviderId
                      ? t("Installing...", "Memasang...")
                      : activeProv?.binaryPath
                        ? t("Update CLI", "Perbarui CLI")
                        : t("Install CLI", "Pasang CLI")}
                  </span>
                </button>
              )}

              {onRemoveCli &&
                activeDesc?.installCommand &&
                activeProv?.binaryPath &&
                (confirmKey === `cli-remove:${editingProviderId}` ? (
                  <span className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={installingProviderId === editingProviderId}
                      onClick={async () => {
                        setConfirmKey(null);
                        setInstallingProviderId(editingProviderId);
                        try {
                          const res = await onRemoveCli(editingProviderId);
                          setCliActionBanner({ ok: res.ok, text: res.output });
                          await onRefreshProviders?.(true);
                        } catch (err) {
                          const msg =
                            err instanceof Error
                              ? err.message
                              : t("Failed to remove CLI.", "Gagal menghapus CLI.");
                          setCliActionBanner({ ok: false, text: msg });
                        } finally {
                          setInstallingProviderId(null);
                        }
                      }}
                      className="sapbot-solid-accent rounded-xl bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                    >
                      {t("Confirm", "Konfirmasi")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmKey(null)}
                      className="rounded-xl border border-slate-700 px-2 py-1.5 text-xs text-slate-400 hover:bg-slate-800"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    aria-label={t("Remove CLI", "Hapus CLI")}
                    title={t("Remove CLI", "Hapus CLI")}
                    disabled={installingProviderId === editingProviderId}
                    onClick={() => setConfirmKey(`cli-remove:${editingProviderId}`)}
                    className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-1.5 text-rose-300 hover:bg-rose-900/50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ))}
            </div>
          </div>

          {cliActionBanner && (
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] ${
                cliActionBanner.ok
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-200"
              }`}
            >
              <div className="break-words font-mono">{cliActionBanner.text}</div>
            </div>
          )}

          {/* 2. Unified Authentication & Multi-Account Pool */}
          <div className="space-y-3 rounded-2xl border border-slate-800/90 bg-slate-950/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  {t(
                    `Connected Accounts & Pool (${providerAccounts.length})`,
                    `Akun Terhubung & Multi-Akun (${providerAccounts.length})`,
                  )}
                </div>
                <div className="text-[11px] text-slate-400">
                  {t(
                    "Add 1 or multiple accounts for this provider—SapBot auto-rotates on rate limits (HTTP 429) or quota exhaustion.",
                    "Bisa hubungkan 1 atau banyak akun untuk penyedia ini—SapBot otomatis berpindah akun saat limit (HTTP 429) atau kuota habis.",
                  )}
                </div>
              </div>

              {activeDesc?.loginCommand && (
                <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => setNewAccountAuthType("subscription")}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      newAccountAuthType === "subscription"
                        ? "bg-sky-500/20 text-sky-200"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {t("Subscription (OAuth)", "Langganan (OAuth)")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewAccountAuthType("api-key")}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      newAccountAuthType === "api-key"
                        ? "bg-emerald-500/20 text-emerald-200"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {t("API Key", "Kunci API")}
                  </button>
                </div>
              )}
            </div>

            {providerAccounts.length > 0 && (
              <div className="space-y-1.5">
                {(() => {
                  const usageMap = buildUsageByAccountMap(providerUsageSummary);
                  return providerAccounts.map((acc) => {
                    const stats = getAccountUsageBreakdown(acc, usageMap);
                    const primaryEmail = getAccountPrimaryName(acc);
                    return (
                      <div
                        key={acc.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/75 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                acc.isActive
                                  ? "bg-emerald-400"
                                  : acc.cooldownUntil
                                    ? "bg-amber-400"
                                    : "bg-slate-600"
                              }`}
                            />
                            <span className="truncate font-semibold text-slate-100">{primaryEmail}</span>
                            {acc.email && acc.label !== acc.email && (
                              <span className="text-[10px] text-slate-400">({acc.label})</span>
                            )}
                            {acc.plan && (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                                {acc.plan}
                              </span>
                            )}
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                              {acc.authType}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pl-4 font-mono text-[10px] text-slate-400">
                            <span>
                              SapBot: {formatCompactTokens(stats.sapbotTokens)} tok ·{" "}
                              {formatUsdShort(stats.sapbotCostUsd)} ({stats.sapbotTurns}{" "}
                              {t("turns", "giliran")})
                            </span>
                            {stats.cliTokens > 0 && (
                              <span className="text-sky-300/90">
                                CLI: {formatCompactTokens(stats.cliTokens)} tok ({stats.cliSessions}{" "}
                                {t("sessions", "sesi")})
                              </span>
                            )}
                            {stats.quotaUsedPercent !== null && (
                              <span className="text-amber-300">
                                {t("Quota:", "Kuota:")} {Math.round(stats.quotaUsedPercent)}%
                              </span>
                            )}
                            {acc.cooldownUntil ? (
                              <span className="text-rose-300">· {t("cooldown", "jeda")}</span>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {!acc.isActive ? (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await window.sapbot.activateProviderAccount(acc.id);
                                  setProviderAccounts(
                                    await window.sapbot.listProviderAccounts(editingProviderId),
                                  );
                                  setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
                                  await onRefreshAutomationData();
                                  onNotify(
                                    t(`Activated account ${primaryEmail}`, `Akun ${primaryEmail} diaktifkan`),
                                  );
                                } catch (err) {
                                  onNotify(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to activate account.", "Gagal mengaktifkan akun."),
                                  );
                                }
                              }}
                              className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-sky-500/25"
                            >
                              {t("Use Now", "Pakai Sekarang")}
                            </button>
                          ) : (
                            <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                              {t("Active", "Aktif")}
                            </span>
                          )}
                          {confirmKey === `account:${acc.id}` ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  setConfirmKey(null);
                                  try {
                                    if (acc.authType === "api-key") {
                                      await window.sapbot.deleteProviderAccount(acc.id);
                                    } else {
                                      await window.sapbot.signOutProvider(editingProviderId, acc.id);
                                    }
                                    setProviderAccounts(
                                      await window.sapbot.listProviderAccounts(editingProviderId),
                                    );
                                    setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
                                    await onRefreshAutomationData();
                                  } catch (err) {
                                    onNotify(
                                      err instanceof Error
                                        ? err.message
                                        : t("Failed to remove account.", "Gagal menghapus akun."),
                                    );
                                  }
                                }}
                                className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                              >
                                {t("Remove?", "Hapus?")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmKey(null)}
                                className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                              >
                                {t("Cancel", "Batal")}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              aria-label={t(`Remove account ${primaryEmail}`, `Hapus akun ${primaryEmail}`)}
                              title={t("Remove account", "Hapus akun")}
                              onClick={() => setConfirmKey(`account:${acc.id}`)}
                              className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            )}

            {/* Add / Sign In Row */}
            {activeDesc?.loginCommand && newAccountAuthType === "subscription" ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    aria-label={t("Account label (optional)", "Label akun (opsional)")}
                    type="text"
                    value={newAccountLabel}
                    onChange={(e) => setNewAccountLabel(e.target.value)}
                    placeholder={t(
                      "Optional label (e.g. Personal, Work #2)",
                      "Label opsional (mis. Akun Pribadi, Akun #2)",
                    )}
                    className="min-w-[180px] flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={installingProviderId === editingProviderId}
                    onClick={async () => {
                      setInstallingProviderId(editingProviderId);
                      try {
                        const res = await window.sapbot.signInProvider(editingProviderId, {
                          mode: "browser",
                          addNewAccount: providerAccounts.length > 0,
                          label: newAccountLabel.trim() || undefined,
                        });
                        if (res.flow) {
                          setAuthFlowsByProvider((prev) => ({
                            ...prev,
                            [editingProviderId]: res.flow as ProviderAuthFlowState,
                          }));
                        }
                        setNewAccountLabel("");
                        onNotify(res.message.slice(0, 120));
                        await onRefreshAutomationData();
                        startAccountPoll(editingProviderId, providerAccounts.length);
                      } catch (err) {
                        onNotify(
                          err instanceof Error
                            ? err.message
                            : t("Failed to start browser sign-in.", "Gagal memulai masuk lewat browser."),
                        );
                      } finally {
                        setInstallingProviderId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500/20 px-3.5 py-1.5 text-xs font-semibold text-sky-200 ring-1 ring-sky-500/40 hover:bg-sky-500/30 disabled:opacity-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>
                      {providerAccounts.length > 0
                        ? t("Add Another Account (OAuth)", "+ Tambah Akun Baru (OAuth)")
                        : t("Connect Account (OAuth)", "Hubungkan Akun (OAuth)")}
                    </span>
                  </button>
                  {!isRemoteLinux ? (
                    <button
                      type="button"
                      disabled={installingProviderId === editingProviderId}
                      onClick={async () => {
                        setInstallingProviderId(editingProviderId);
                        try {
                          const res = await window.sapbot.signInProvider(editingProviderId, {
                            mode: "terminal",
                            addNewAccount: providerAccounts.length > 0,
                            label: newAccountLabel.trim() || undefined,
                          });
                          if (res.flow) {
                            setAuthFlowsByProvider((prev) => ({
                              ...prev,
                              [editingProviderId]: res.flow as ProviderAuthFlowState,
                            }));
                          }
                          setNewAccountLabel("");
                          onNotify(res.message.slice(0, 120));
                          await onRefreshAutomationData();
                          startAccountPoll(editingProviderId, providerAccounts.length);
                        } catch (err) {
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to start terminal sign-in.", "Gagal memulai masuk lewat terminal."),
                          );
                        } finally {
                          setInstallingProviderId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      <span>{t("Terminal", "Terminal")}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const cmd =
                          editingProviderId === "codex"
                            ? "codex login --device-auth"
                            : activeDesc.loginCommand;
                        if (!cmd) return;
                        void navigator.clipboard
                          .writeText(cmd)
                          .then(() =>
                            onNotify(
                              t(
                                `Copied CLI command: ${cmd} (run inside VPS Terminal / SSH)`,
                                `Perintah CLI disalin: ${cmd} (jalankan di Terminal VPS / SSH)`,
                              ),
                            ),
                          )
                          .catch(() => {});
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      <span>{t("Copy CLI Cmd", "Salin Perintah")}</span>
                    </button>
                  )}
                  {activeProv?.authMethod === "subscription" &&
                    activeDesc?.logoutCommand &&
                    (confirmKey === `provider:${editingProviderId}` ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={installingProviderId === editingProviderId}
                          onClick={async () => {
                            setInstallingProviderId(editingProviderId);
                            setConfirmKey(null);
                            try {
                              const res = await window.sapbot.signOutProvider(editingProviderId);
                              setProviderAccounts(
                                await window.sapbot.listProviderAccounts(editingProviderId),
                              );
                              setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
                              onNotify(res.message.slice(0, 120));
                              await onRefreshAutomationData();
                            } catch (err) {
                              onNotify(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to sign out provider.", "Gagal keluar dari penyedia."),
                              );
                            } finally {
                              setInstallingProviderId(null);
                            }
                          }}
                          className="rounded-xl border border-rose-500/50 bg-rose-600/30 px-2.5 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-600/50 disabled:opacity-50"
                        >
                          {t("Confirm Sign Out", "Konfirmasi Keluar")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmKey(null)}
                          className="rounded-xl border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-300"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={installingProviderId === editingProviderId}
                        onClick={() => setConfirmKey(`provider:${editingProviderId}`)}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-900/50"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>{t("Sign Out", "Keluar")}</span>
                      </button>
                    ))}
                </div>

                {authFlowsByProvider[editingProviderId] && (
                  <ProviderAuthFlowCard
                    flow={authFlowsByProvider[editingProviderId] ?? null}
                    onRefresh={() => {
                      void window.sapbot
                        .listProviderAccounts(editingProviderId)
                        .then(setProviderAccounts)
                        .catch(() => {});
                      void onRefreshAutomationData();
                    }}
                    onSubmitted={(updated) => {
                      if (updated) {
                        setAuthFlowsByProvider((prev) => ({
                          ...prev,
                          [updated.providerId]: updated,
                        }));
                      }
                    }}
                    onCancelled={() => {
                      setAuthFlowsByProvider((prev) => {
                        const next = { ...prev };
                        delete next[editingProviderId];
                        return next;
                      });
                    }}
                    onDismiss={() => {
                      setAuthFlowsByProvider((prev) => {
                        const next = { ...prev };
                        delete next[editingProviderId];
                        return next;
                      });
                    }}
                    onTerminalFallback={
                      isRemoteLinux
                        ? undefined
                        : () => {
                            void window.sapbot
                              .signInProvider(editingProviderId, {
                                mode: "terminal",
                                addNewAccount: providerAccounts.length > 0,
                              })
                              .then((res) => {
                                if (res.flow) {
                                  setAuthFlowsByProvider((prev) => ({
                                    ...prev,
                                    [editingProviderId]: res.flow as ProviderAuthFlowState,
                                  }));
                                }
                              })
                              .catch((err) => {
                                onNotify(
                                  err instanceof Error
                                    ? err.message
                                    : t("Failed to launch terminal login.", "Gagal membuka login terminal."),
                                );
                              });
                          }
                    }
                    onSelectAuthMethod={(authMethodId) => {
                      void window.sapbot
                        .signInProvider(editingProviderId, {
                          mode: "browser",
                          addNewAccount: providerAccounts.length > 0,
                          authMethodId,
                        })
                        .then((res) => {
                          if (res.flow) {
                            setAuthFlowsByProvider((prev) => ({
                              ...prev,
                              [editingProviderId]: res.flow as ProviderAuthFlowState,
                            }));
                          }
                        })
                        .catch((err) => {
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to start authentication.", "Gagal memulai autentikasi."),
                          );
                        });
                    }}
                  />
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  aria-label={t("Account label (optional)", "Label akun (opsional)")}
                  type="text"
                  value={newAccountLabel}
                  onChange={(e) => setNewAccountLabel(e.target.value)}
                  placeholder={t(
                    "Label (optional, e.g. Work Key #2)",
                    "Label opsional (untuk Multi-Akun, mis. Kunci #2)",
                  )}
                  className="w-56 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                />
                <PasswordInput
                  wrapperClassName="min-w-[200px] flex-1"
                  aria-label={t("API key or Vault reference", "Kunci API atau referensi Vault")}
                  masked={!apiKeyDraft.startsWith("vault:")}
                  value={apiKeyDraft}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                  placeholder={`${activeDesc?.envKeyName ?? "API_KEY"} (sk-... ${t("or", "atau")} vault:<id>)`}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 font-mono text-xs text-slate-100"
                />
                {vaultItems.length > 0 && (
                  <select
                    aria-label={t("Pick Vault secret", "Pilih rahasia Vault")}
                    value={apiKeyDraft.startsWith("vault:") ? apiKeyDraft : ""}
                    onChange={(e) => {
                      if (e.target.value) setApiKeyDraft(e.target.value);
                    }}
                    className="w-36 rounded-xl border border-slate-800 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-300"
                  >
                    <option value="">{t("Vault...", "Vault...")}</option>
                    {vaultItems.map((item) => (
                      <option key={item.id} value={`vault:${item.id}`}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={!apiKeyDraft.trim()}
                  onClick={async () => {
                    const secret = apiKeyDraft.trim();
                    if (!secret) return;
                    try {
                      if (newAccountLabel.trim()) {
                        await window.sapbot.createProviderAccount({
                          providerId: editingProviderId,
                          label: newAccountLabel.trim(),
                          authType: "api-key",
                          apiKey: secret,
                          priority: 0,
                          activate: true,
                        });
                        setNewAccountLabel("");
                        setApiKeyDraft("");
                        setProviderAccounts(await window.sapbot.listProviderAccounts(editingProviderId));
                        setProviderUsageSummary(await window.sapbot.getUsageSummary(30));
                        await onRefreshProviders?.(true);
                        onNotify(t("Added API Key account to pool!", "Akun Kunci API ditambahkan ke pool!"));
                      } else {
                        await onSaveCredential({
                          providerId: editingProviderId,
                          apiKey: secret,
                          baseUrl: baseUrlDraft.trim() || undefined,
                          defaultModel: defaultModelDraft.trim() || undefined,
                        });
                        setApiKeyDraft("");
                        setProviderAccounts(await window.sapbot.listProviderAccounts(editingProviderId));
                        await onRefreshProviders?.(true);
                        onNotify(
                          t(
                            `Saved ${activeDesc?.displayName ?? editingProviderId} API key!`,
                            `Kunci API ${activeDesc?.displayName ?? editingProviderId} tersimpan!`,
                          ),
                        );
                      }
                    } catch (err) {
                      onNotify(
                        err instanceof Error
                          ? err.message
                          : t("Failed to save API key.", "Gagal menyimpan kunci API."),
                      );
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>
                    {newAccountLabel.trim()
                      ? t("Add Account", "Tambah Akun")
                      : t("Save API Key", "Simpan Kunci API")}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* 3. Default Model, Base URL & Live Connection Verification */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <div className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                {t("Default Model", "Model Bawaan")}
              </div>
              <input
                type="text"
                list="sapbot-default-models-list"
                aria-label={t("Default Model ID", "ID Model Bawaan")}
                value={defaultModelDraft}
                placeholder={activeDesc?.defaultModel ?? activeProv?.defaultModel ?? "model-id"}
                onChange={(e) => setDefaultModelDraft(e.target.value)}
                className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
              />
              <datalist id="sapbot-default-models-list">
                {getProviderModels(editingProviderId, activeProv?.models, activeProv?.modelLabels).map(
                  (m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.id})
                    </option>
                  ),
                )}
              </datalist>
            </div>
            <div>
              <div className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                {t("Base URL Override (Optional)", "Timpa URL Dasar (Opsional)")}
              </div>
              <input
                aria-label={t("Base URL Override", "Timpa URL Dasar")}
                type="text"
                value={baseUrlDraft}
                onChange={(e) => setBaseUrlDraft(e.target.value)}
                placeholder={activeDesc?.defaultBaseUrl ?? activeProv?.defaultBaseUrl ?? "https://api..."}
                className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={testingConnection}
              onClick={async () => {
                setTestingConnection(true);
                setConnectionTestResult(null);
                try {
                  if (apiKeyDraft.trim() || baseUrlDraft.trim() || defaultModelDraft.trim()) {
                    await onSaveCredential({
                      providerId: editingProviderId,
                      apiKey: apiKeyDraft.trim() || undefined,
                      baseUrl: baseUrlDraft.trim() || undefined,
                      defaultModel: defaultModelDraft.trim() || undefined,
                    });
                    if (apiKeyDraft.trim()) {
                      setApiKeyDraft("");
                    }
                  }
                  const res = await window.sapbot.testProviderConnection(editingProviderId, {
                    model: defaultModelDraft.trim() || undefined,
                    liveTurn: true,
                  });
                  setConnectionTestResult(res);
                  await onRefreshProviders?.(true);
                  onNotify(
                    res.ok
                      ? t(
                          `${res.displayName} connected${res.latencyMs !== null ? ` (${res.latencyMs} ms)` : ""}!`,
                          `${res.displayName} terhubung${res.latencyMs !== null ? ` (${res.latencyMs} ms)` : ""}!`,
                        )
                      : res.detail,
                  );
                } catch (err) {
                  const message =
                    err instanceof Error
                      ? err.message
                      : t("Failed to test provider connection.", "Gagal menguji koneksi penyedia.");
                  setConnectionTestResult({
                    ok: false,
                    providerId: editingProviderId,
                    displayName: activeDesc?.displayName ?? activeProv?.displayName ?? editingProviderId,
                    model:
                      defaultModelDraft.trim() || activeDesc?.defaultModel || activeProv?.defaultModel || "",
                    configured: Boolean(activeProv?.configured),
                    available: false,
                    liveChecked: false,
                    latencyMs: null,
                    detail: message,
                  });
                  onNotify(message);
                } finally {
                  setTestingConnection(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50"
            >
              {testingConnection ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
              ) : (
                <Zap className="h-3.5 w-3.5 text-sky-400" />
              )}
              {testingConnection ? t("Testing...", "Menguji...") : t("Test Connection", "Uji Koneksi")}
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await onSaveCredential({
                    providerId: editingProviderId,
                    apiKey: apiKeyDraft.trim() || undefined,
                    baseUrl: baseUrlDraft.trim() || undefined,
                    defaultModel: defaultModelDraft.trim() || undefined,
                  });
                  setApiKeyDraft("");
                  setProviderAccounts(await window.sapbot.listProviderAccounts(editingProviderId));
                  await onRefreshProviders?.(true);
                  onNotify(
                    t(
                      `Saved ${activeDesc?.displayName ?? editingProviderId} settings!`,
                      `Pengaturan ${activeDesc?.displayName ?? editingProviderId} tersimpan!`,
                    ),
                  );
                } catch (err) {
                  onNotify(
                    err instanceof Error
                      ? err.message
                      : t("Failed to save provider settings.", "Gagal menyimpan pengaturan penyedia."),
                  );
                }
              }}
              className="sapbot-linear-cta rounded-xl px-4 py-1.5 text-xs font-semibold transition"
            >
              {t("Save Model & Settings", "Simpan Model & Pengaturan")}
            </button>
          </div>

          {connectionTestResult && connectionTestResult.providerId === editingProviderId && (
            <div
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                connectionTestResult.ok
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-200"
              }`}
            >
              {connectionTestResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="font-semibold">
                  {connectionTestResult.ok
                    ? t(
                        `Connected to ${connectionTestResult.displayName}/${connectionTestResult.model}${connectionTestResult.latencyMs !== null ? ` in ${connectionTestResult.latencyMs} ms` : ""}`,
                        `Terhubung ke ${connectionTestResult.displayName}/${connectionTestResult.model}${connectionTestResult.latencyMs !== null ? ` dalam ${connectionTestResult.latencyMs} ms` : ""}`,
                      )
                    : t(
                        `Connection failed (${connectionTestResult.displayName}/${connectionTestResult.model})`,
                        `Koneksi gagal (${connectionTestResult.displayName}/${connectionTestResult.model})`,
                      )}
                </div>
                <div className="break-words text-[11px] opacity-90">{connectionTestResult.detail}</div>
              </div>
            </div>
          )}
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          "Local Model Server Probes (Ollama · LM Studio · vLLM)",
          "Pemeriksaan Server Model Lokal (Ollama · LM Studio · vLLM)",
        )}
      >
        <div className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-400">
              {t(
                "Automatically detect local inference servers running on localhost.",
                "Deteksi otomatis server inferensi lokal yang berjalan di localhost.",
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
                  ? t("Probing...", "Memeriksa...")
                  : t("Probe Local Servers", "Periksa Server Lokal")}
              </span>
            </button>
          </div>
          {localProbes.length > 0 ? (
            <div className="space-y-2">
              {localProbes.map((probe) => (
                <div
                  key={probe.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-200">{probe.name}</div>
                    <div className="font-mono text-[10px] text-slate-500">{probe.url}</div>
                  </div>
                  <div className="text-right">
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                        probe.online ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {probe.online
                        ? `${t("Online", "Daring")} (${probe.latencyMs ?? 0}ms)`
                        : t("Offline", "Luring")}
                    </span>
                    {probe.models.length > 0 ? (
                      <div className="mt-1 text-[10px] text-slate-400">
                        {probe.models.slice(0, 3).join(", ")}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          "Custom OpenAI Endpoints & ACP Command Agents",
          "Endpoint OpenAI Kustom & Agen Perintah ACP",
        )}
      >
        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              aria-label={t("Custom provider name", "Nama penyedia kustom")}
              type="text"
              value={customProvName}
              onChange={(e) => setCustomProvName(e.target.value)}
              placeholder={t("Provider Name (e.g. Together AI)", "Nama Penyedia (mis. Together AI)")}
              className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            />
            <input
              aria-label={t("Custom provider base URL", "URL dasar penyedia kustom")}
              type="text"
              value={customProvUrl}
              onChange={(e) => setCustomProvUrl(e.target.value)}
              placeholder="https://api.together.xyz/v1"
              className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            />
            <PasswordInput
              aria-label={t("Custom provider API key", "Kunci API penyedia kustom")}
              value={customProvApiKey}
              onChange={(e) => setCustomProvApiKey(e.target.value)}
              placeholder={t("API Key (stored encrypted)", "Kunci API (tersimpan terenkripsi)")}
              className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            />
            <div className="flex min-w-0 gap-2">
              <input
                aria-label={t("Custom provider default model", "Model bawaan penyedia kustom")}
                type="text"
                value={customProvModel}
                onChange={(e) => setCustomProvModel(e.target.value)}
                placeholder={t("Default model", "Model bawaan")}
                className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!customProvName.trim() || !customProvUrl.trim()) return;
                  try {
                    const newId = `custom-${crypto.randomUUID().slice(0, 8)}`;
                    const mod = customProvModel.trim() || "gpt-4o";
                    const next = [
                      ...serverSettings.customProviders,
                      {
                        id: newId,
                        name: customProvName.trim(),
                        baseUrl: customProvUrl.trim(),
                        apiKeyHasValue: Boolean(customProvApiKey.trim()),
                        defaultModel: mod,
                        models: [mod],
                      },
                    ];
                    await onUpdateServer({ customProviders: next });
                    if (customProvApiKey.trim()) {
                      await onSaveCredential({
                        providerId: newId,
                        apiKey: customProvApiKey.trim(),
                        baseUrl: customProvUrl.trim(),
                        defaultModel: mod,
                      });
                    }
                    await onRefreshAutomationData();
                    setCustomProvName("");
                    setCustomProvUrl("");
                    setCustomProvApiKey("");
                    onNotify(t("Added custom provider endpoint!", "Endpoint penyedia kustom ditambahkan!"));
                  } catch (err) {
                    onNotify(
                      err instanceof Error
                        ? err.message
                        : t("Failed to add custom provider.", "Gagal menambahkan penyedia kustom."),
                    );
                  }
                }}
                className="shrink-0 whitespace-nowrap rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C]"
              >
                {t("Add", "Tambah")}
              </button>
            </div>
          </div>

          {serverSettings.customProviders.map((cp) => (
            <div
              key={cp.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
            >
              <div className="min-w-0 flex-1">
                <span className="font-semibold text-slate-200">{cp.name}</span>
                <span className="ml-2 break-all font-mono text-[11px] text-slate-400">{cp.baseUrl}</span>
              </div>
              {confirmKey === `custom-prov:${cp.id}` ? (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmKey(null);
                      try {
                        await onUpdateServer({
                          customProviders: serverSettings.customProviders.filter((x) => x.id !== cp.id),
                        });
                        await onRefreshAutomationData();
                      } catch (err) {
                        onNotify(
                          err instanceof Error
                            ? err.message
                            : t("Failed to remove custom provider.", "Gagal menghapus penyedia kustom."),
                        );
                      }
                    }}
                    className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                  >
                    {t("Delete?", "Hapus?")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmKey(null)}
                    className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label={t(`Delete custom provider ${cp.name}`, `Hapus penyedia kustom ${cp.name}`)}
                  onClick={() => setConfirmKey(`custom-prov:${cp.id}`)}
                  className="text-rose-400 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}

          <div className="border-t border-slate-800 pt-3">
            <div className="mb-2 text-xs font-semibold text-slate-300">
              {t("Custom ACP Command Agents", "Agen Perintah ACP Kustom")}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[12rem_minmax(0,1fr)_auto]">
              <input
                aria-label={t("Custom ACP agent name", "Nama agen ACP kustom")}
                type="text"
                value={acpName}
                onChange={(e) => setAcpName(e.target.value)}
                placeholder={t("Agent Label (e.g. My Custom ACP)", "Label Agen (mis. ACP Kustom Saya)")}
                className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
              />
              <input
                aria-label={t("Custom ACP executable command", "Perintah eksekusi ACP kustom")}
                type="text"
                value={acpCommand}
                onChange={(e) => setAcpCommand(e.target.value)}
                placeholder={t(
                  "Executable command (e.g. /usr/local/bin/my-agent --acp)",
                  "Perintah eksekusi (mis. /usr/local/bin/my-agent --acp)",
                )}
                className="min-w-0 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!acpName.trim() || !acpCommand.trim()) return;
                  try {
                    const next = [
                      ...serverSettings.customAcpAgents,
                      {
                        id: `acp-${crypto.randomUUID().slice(0, 8)}`,
                        name: acpName.trim(),
                        command: acpCommand.trim(),
                        args: [],
                        workingDirectory: "",
                      },
                    ];
                    await onUpdateServer({ customAcpAgents: next });
                    await onRefreshAutomationData();
                    setAcpName("");
                    setAcpCommand("");
                    onNotify(t("Added custom ACP agent!", "Agen ACP kustom ditambahkan!"));
                  } catch (err) {
                    onNotify(
                      err instanceof Error
                        ? err.message
                        : t("Failed to add custom ACP agent.", "Gagal menambahkan agen ACP kustom."),
                    );
                  }
                }}
                className="shrink-0 whitespace-nowrap rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C]"
              >
                {t("Add ACP", "Tambah ACP")}
              </button>
            </div>
            {serverSettings.customAcpAgents.map((item) => (
              <div
                key={item.id}
                className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-slate-200">{item.name}</span>
                  <span className="ml-2 break-all font-mono text-[11px] text-emerald-400">
                    {item.command}
                  </span>
                </div>
                {confirmKey === `custom-acp:${item.id}` ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={async () => {
                        setConfirmKey(null);
                        try {
                          await onUpdateServer({
                            customAcpAgents: serverSettings.customAcpAgents.filter((x) => x.id !== item.id),
                          });
                          await onRefreshAutomationData();
                        } catch (err) {
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to remove custom ACP agent.", "Gagal menghapus agen ACP kustom."),
                          );
                        }
                      }}
                      className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                    >
                      {t("Delete?", "Hapus?")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmKey(null)}
                      className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={t(
                      `Delete custom ACP agent ${item.name}`,
                      `Hapus agen ACP kustom ${item.name}`,
                    )}
                    onClick={() => setConfirmKey(`custom-acp:${item.id}`)}
                    className="text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t("Visible / Hidden Models in Picker", "Model Terlihat / Tersembunyi di Pemilih Model")}
      >
        <div className="space-y-2 p-4 text-xs">
          <p className="text-slate-400">
            {t(
              "Uncheck models to hide them from the agent model picker dropdown. Currently hidden:",
              "Hapus centang model untuk menyembunyikannya dari daftar pilih model agen. Saat ini tersembunyi:",
            )}{" "}
            <span className="font-semibold text-amber-300">{serverSettings.hiddenModels.length}</span>
          </p>
          <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto md:grid-cols-2">
            {providers.flatMap((prov) =>
              getProviderModels(prov.id, prov.models, prov.modelLabels).map((m) => {
                const key = `${prov.id}:${m.id}`;
                const hidden =
                  serverSettings.hiddenModels.includes(key) || serverSettings.hiddenModels.includes(m.id);
                return (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 hover:border-slate-700"
                  >
                    <span className="min-w-0 truncate pr-2">
                      <span className="font-medium text-slate-200">{m.name}</span>{" "}
                      <span className="font-mono text-[10px] text-slate-500">({prov.displayName})</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={!hidden}
                      onChange={() => {
                        const next = hidden
                          ? serverSettings.hiddenModels.filter((x) => x !== key && x !== m.id)
                          : [...serverSettings.hiddenModels, key];
                        void onUpdateServer({ hiddenModels: next });
                      }}
                      className="h-3.5 w-3.5 accent-emerald-500"
                    />
                  </label>
                );
              }),
            )}
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          "Per-Agent Readiness & Connectivity Diagnostics",
          "Diagnostik Kesiapan & Konektivitas Per Agen",
        )}
      >
        <div className="space-y-3 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-200">
                {readiness
                  ? t(
                      `Ready: ${readiness.counts.ready} • Needs Config: ${readiness.counts.needsConfig} • Unverified: ${readiness.counts.unverified}`,
                      `Siap: ${readiness.counts.ready} • Perlu Konfigurasi: ${readiness.counts.needsConfig} • Belum Terverifikasi: ${readiness.counts.unverified}`,
                    )
                  : t(
                      "Check provider auth, observed quota, host reachability, MCP servers, and skills per agent.",
                      "Periksa otentikasi penyedia, kuota teramati, konektivitas host, server MCP, dan skill per agen.",
                    )}
              </div>
              {readiness && (
                <div className="text-[11px] text-slate-400">
                  {t("Host mode:", "Mode host:")} {readiness.hostMode} • Mac Node:{" "}
                  {readiness.macNodeConnected ? (readiness.macNodeMode ?? "connected") : "offline"}
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={loadingReadiness}
              onClick={() => void handleLoadReadiness(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingReadiness ? "animate-spin" : ""}`} />
              <span>{t("Run Readiness Check", "Periksa Kesiapan")}</span>
            </button>
          </div>

          {readiness && readiness.agents.length > 0 && (
            <div className="space-y-2">
              {readiness.agents.map((rep) => (
                <div
                  key={rep.agentId}
                  className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-100">{rep.agentName}</span>
                      <span className="ml-2 text-[11px] text-slate-400">
                        {rep.providerId}/{rep.model || "default"}
                      </span>
                    </div>
                    <span
                      className={
                        rep.status === "ready"
                          ? "rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300"
                          : rep.status === "needs_config"
                            ? "rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300"
                            : "rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300"
                      }
                    >
                      {rep.status === "ready"
                        ? t("Ready", "Siap")
                        : rep.status === "needs_config"
                          ? t("Needs Config", "Perlu Konfigurasi")
                          : t("Unverified", "Belum Terverifikasi")}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {rep.checks.map((chk) => (
                      <span
                        key={chk.area}
                        title={chk.detail}
                        className={
                          chk.status === "ready"
                            ? "rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-200"
                            : chk.status === "needs_config"
                              ? "rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-200"
                              : "rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200"
                        }
                      >
                        {chk.label}: {chk.status}
                      </span>
                    ))}
                  </div>
                  {rep.blockers.length > 0 && (
                    <div className="text-[11px] text-rose-300">{rep.blockers.join(" • ")}</div>
                  )}
                  {rep.warnings.length > 0 && (
                    <div className="text-[11px] text-amber-300">{rep.warnings.join(" • ")}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingsCardGroup>
    </div>
  );
}

export interface McpServersSectionProps {
  mcpServers: McpServer[];
  onRefreshAutomationData: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function McpServersSection({
  mcpServers,
  onRefreshAutomationData,
  onNotify,
}: McpServersSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [expandedMcpIds, setExpandedMcpIds] = useState<Record<string, boolean>>({});
  const [mcpName, setMcpName] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [confirmMcpId, setConfirmMcpId] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("Add MCP Server (STDIO or HTTP)", "Tambah Server MCP (STDIO atau HTTP)")}>
        <div className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              aria-label={t("MCP server name", "Nama server MCP")}
              value={mcpName}
              onChange={(e) => setMcpName(e.target.value)}
              placeholder={t(
                "Server Name (e.g. Filesystem / Postgres)",
                "Nama Server (mis. Filesystem / Postgres)",
              )}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            />
            <select
              aria-label={t("MCP transport", "Transpor MCP")}
              value={mcpTransport}
              onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
            >
              <option value="stdio">{t("STDIO Process", "Proses STDIO")}</option>
              <option value="http">{t("HTTP JSON-RPC", "HTTP JSON-RPC")}</option>
            </select>
            {mcpTransport === "stdio" ? (
              <input
                type="text"
                aria-label={t("MCP command", "Perintah MCP")}
                value={mcpCommand}
                onChange={(e) => setMcpCommand(e.target.value)}
                placeholder={t("Command (e.g. npx)", "Perintah (mis. npx)")}
                className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
              />
            ) : (
              <input
                type="text"
                aria-label={t("MCP URL", "URL MCP")}
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.target.value)}
                placeholder="http://localhost:8080/mcp"
                className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
              />
            )}
          </div>
          {mcpTransport === "stdio" ? (
            <input
              type="text"
              aria-label={t("MCP arguments", "Argumen MCP")}
              value={mcpArgs}
              onChange={(e) => setMcpArgs(e.target.value)}
              placeholder={t(
                "Arguments space-separated (e.g. -y @modelcontextprotocol/server-filesystem ~/Workspace)",
                "Argumen dipisah spasi (mis. -y @modelcontextprotocol/server-filesystem ~/Workspace)",
              )}
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
            />
          ) : null}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={async () => {
                if (!mcpName.trim()) {
                  onNotify(t("Server name is required.", "Nama server wajib diisi."));
                  return;
                }
                if (mcpTransport === "stdio" && !mcpCommand.trim()) {
                  onNotify(t("Command is required for stdio MCP.", "Perintah wajib diisi untuk MCP stdio."));
                  return;
                }
                if (mcpTransport === "http" && !mcpUrl.trim()) {
                  onNotify(t("URL is required for HTTP MCP.", "URL wajib diisi untuk MCP HTTP."));
                  return;
                }
                const parsedArgs: string[] = [];
                if (mcpTransport === "stdio" && mcpArgs.trim()) {
                  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
                  for (const match of mcpArgs.matchAll(re)) {
                    const token = match[1] ?? match[2] ?? match[3] ?? "";
                    if (token) parsedArgs.push(token);
                  }
                }
                try {
                  await window.sapbot.createMcpServer({
                    name: mcpName.trim(),
                    transport: mcpTransport,
                    command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
                    args: parsedArgs,
                    env: {},
                    url: mcpTransport === "http" ? mcpUrl.trim() : null,
                    headers: {},
                    enabled: true,
                  });
                  setMcpName("");
                  setMcpCommand("");
                  setMcpArgs("");
                  setMcpUrl("");
                  await onRefreshAutomationData();
                  onNotify(t("MCP Server registered & probed!", "Server MCP terdaftar & diuji!"));
                } catch (err) {
                  onNotify(
                    err instanceof Error
                      ? err.message
                      : t("Failed to add MCP server", "Gagal menambahkan server MCP"),
                  );
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("Add MCP Server", "Tambah Server MCP")}</span>
            </button>
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          `Connected MCP Servers (${mcpServers.length})`,
          `Server MCP Terhubung (${mcpServers.length})`,
        )}
      >
        <div className="space-y-2 p-4">
          {mcpServers.map((srv) => {
            const isExpanded = Boolean(expandedMcpIds[srv.id]);
            const isDeferred = srv.tools.length > 8;
            return (
              <div key={srv.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <BrandIcon
                      name={srv.name}
                      size="sm"
                      fallbackColor={srv.status === "connected" ? "#2CE58B" : "#71717A"}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">{srv.name}</span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 uppercase">
                          {srv.transport}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            srv.status === "connected"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {srv.status === "connected" ? t("connected", "terhubung") : srv.status} ·{" "}
                          {srv.tools.length} {t("tools", "alat")}
                        </span>
                        {isDeferred ? (
                          <span
                            title={t(
                              "Overflow tools beyond 8 are deferred and unlocked on demand via tool_search.",
                              "Alat di atas 8 ditunda dan dibuka sesuai kebutuhan lewat tool_search.",
                            )}
                            className="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300"
                          >
                            {t("tool_search deferred", "tool_search ditunda")}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 truncate font-mono text-[11px] text-slate-400">
                        {srv.transport === "stdio" ? `${srv.command} ${srv.args.join(" ")}` : srv.url}
                      </div>
                      {srv.lastError ? (
                        <div className="mt-1 text-[11px] text-rose-400">{srv.lastError}</div>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {srv.tools.length > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMcpIds((prev) => ({
                            ...prev,
                            [srv.id]: !prev[srv.id],
                          }))
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                      >
                        {isExpanded
                          ? t("Hide tools", "Sembunyikan alat")
                          : t(`Tools (${srv.tools.length})`, `Alat (${srv.tools.length})`)}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await window.sapbot.probeMcpServer(srv.id);
                          await onRefreshAutomationData();
                          onNotify(t(`Probed ${srv.name}`, `Berhasil memeriksa ${srv.name}`));
                        } catch (err) {
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : t("Failed to probe MCP server.", "Gagal memeriksa server MCP."),
                          );
                        }
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                    >
                      {t("Probe", "Uji")}
                    </button>
                    {confirmMcpId === srv.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmMcpId(null);
                            try {
                              await window.sapbot.deleteMcpServer(srv.id);
                              await onRefreshAutomationData();
                            } catch (err) {
                              onNotify(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to delete MCP server.", "Gagal menghapus server MCP."),
                              );
                            }
                          }}
                          className="rounded border border-rose-500/50 bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-600/50"
                        >
                          {t("Delete?", "Hapus?")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmMcpId(null)}
                          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={t(`Delete ${srv.name}`, `Hapus ${srv.name}`)}
                        onClick={() => setConfirmMcpId(srv.id)}
                        className="rounded-lg p-1 text-rose-400 hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {isExpanded && srv.tools.length > 0 ? (
                  <div className="mt-2.5 max-h-48 space-y-1.5 overflow-y-auto border-t border-slate-800/80 pt-2.5">
                    {srv.tools.map((tool, idx) => (
                      <div
                        key={`${srv.id}-${tool.name}`}
                        className="flex items-start justify-between gap-2 rounded-lg border border-slate-800/60 bg-slate-900/60 px-2.5 py-1.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] font-semibold text-emerald-300">
                              {tool.name}
                            </span>
                            {idx >= 8 ? (
                              <span className="rounded bg-amber-500/15 px-1 py-0.5 font-mono text-[9px] text-amber-300">
                                deferred
                              </span>
                            ) : null}
                          </div>
                          {tool.description ? (
                            <p className="mt-0.5 text-[10.5px] leading-snug text-slate-400">
                              {tool.description}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
          {mcpServers.length === 0 ? (
            <p className="text-xs text-slate-500">
              {t("No MCP servers configured yet.", "Belum ada server MCP yang dikonfigurasi.")}
            </p>
          ) : null}
        </div>
      </SettingsCardGroup>
    </div>
  );
}
