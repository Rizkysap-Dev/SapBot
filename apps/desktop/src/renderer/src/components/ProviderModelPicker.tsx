import {
  formatModelDisplayName,
  formatProviderDisplayTitle,
  getProviderCapabilities,
  getProviderDescriptor,
  getProviderModels,
  listProviders,
  type ProviderAccount,
  type ProviderAuthFlowState,
  type ProviderAvailability,
  supportsTerminalSubscriptionLogin,
  type UsageSummary,
} from "@sapbot/contracts";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Cpu,
  Download,
  KeyRound,
  LogIn,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Terminal,
  Trash2,
  UserCheck,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n.js";
import {
  buildUsageByAccountMap,
  formatCompactTokens,
  formatUsageCostLabel,
  getAccountPrimaryName,
  getAccountUsageBreakdown,
} from "../utils/account-format.js";
import { detectDesktopPlatform } from "../utils/platform-labels.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { ProviderAuthFlowCard } from "./ProviderAuthFlowCard.js";

export interface ProviderModelPickerProps {
  providerId: string;
  model: string;
  availability: ProviderAvailability[];
  hiddenModels?: string[];
  accounts?: ProviderAccount[];
  selectedAccountId?: string | null;
  onSelect: (providerId: string, model: string) => void;
  onSelectAccount?: (accountId: string | null) => void;
  onOpenManageProviders?: () => void;
  onRefreshProviders?: (forceRefresh?: boolean) => Promise<void> | void;
  variant?: "header" | "inspector" | "form" | "inline";
  disabled?: boolean;
}

const ALL_PROVIDERS = listProviders();

export function ProviderModelPicker({
  providerId,
  model,
  availability,
  hiddenModels,
  accounts: externalAccounts,
  selectedAccountId,
  onSelect,
  onSelectAccount,
  onOpenManageProviders,
  onRefreshProviders,
  variant = "inspector",
  disabled = false,
}: ProviderModelPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [activeProviderId, setActiveProviderId] = useState<string>(providerId);
  const [providerQuery, setProviderQuery] = useState("");
  const [modelQuery, setModelQuery] = useState("");
  const [customModelInput, setCustomModelInput] = useState("");
  const [authStatusMsg, setAuthStatusMsg] = useState<string | null>(null);
  const [busyAuth, setBusyAuth] = useState(false);
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [liveAvailabilityOverride, setLiveAvailabilityOverride] = useState<ProviderAvailability[] | null>(
    null,
  );
  const [loadedAccounts, setLoadedAccounts] = useState<ProviderAccount[]>([]);
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [authFlowsByProvider, setAuthFlowsByProvider] = useState<Record<string, ProviderAuthFlowState>>({});
  const [showOlderModels, setShowOlderModels] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const effectiveAvailability = useMemo(
    () =>
      liveAvailabilityOverride && liveAvailabilityOverride.length > 0
        ? liveAvailabilityOverride
        : availability,
    [liveAvailabilityOverride, availability],
  );

  useEffect(() => {
    setLiveAvailabilityOverride(null);
  }, [availability]);

  const loadAccountData = useCallback(async () => {
    try {
      const [acctList, usage, flows] = await Promise.all([
        window.sapbot.listProviderAccounts(),
        window.sapbot.getUsageSummary(30),
        window.sapbot.listProviderAuthFlows?.().catch(() => []),
      ]);
      setLoadedAccounts(acctList);
      setUsageSummary(usage);
      if (Array.isArray(flows)) {
        const next: Record<string, ProviderAuthFlowState> = {};
        for (const f of flows) {
          next[f.providerId] = f;
        }
        setAuthFlowsByProvider(next);
      }
    } catch {
      // Ignore transient IPC errors when loading account metadata
    }
  }, []);

  const handleRefreshModels = useCallback(async () => {
    setRefreshingModels(true);
    try {
      const fresh = await window.sapbot.listProviders({ forceRefresh: true });
      setLiveAvailabilityOverride(fresh);
      await onRefreshProviders?.(true);
      const activeFresh = fresh.find((p) => p.id === activeProviderId);
      if (activeFresh) {
        setAuthStatusMsg(
          t(
            `Synced ${activeFresh.models.length} models (${activeFresh.modelSource === "live" ? "Live" : "Catalog"}).`,
            `${activeFresh.models.length} model disinkronkan (${activeFresh.modelSource === "live" ? "Live" : "Katalog"}).`,
          ),
        );
      }
    } catch (err) {
      setAuthStatusMsg(
        err instanceof Error
          ? err.message
          : t("Failed to refresh models.", "Gagal menyegarkan daftar model."),
      );
    } finally {
      setRefreshingModels(false);
    }
  }, [activeProviderId, onRefreshProviders, t]);

  const onRefreshProvidersRef = useRef(onRefreshProviders);
  onRefreshProvidersRef.current = onRefreshProviders;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setRefreshingModels(true);
    void window.sapbot
      .listProviders({ forceRefresh: true })
      .then((fresh) => {
        if (cancelled || unmountedRef.current) return;
        setLiveAvailabilityOverride(fresh);
        void onRefreshProvidersRef.current?.(false);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled && !unmountedRef.current) {
          setRefreshingModels(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveProviderId(providerId);
    setCustomModelInput(model);
    setModelQuery("");
    setShowOlderModels(false);
    setAuthStatusMsg(null);
    void loadAccountData();
    const unsubscribe = window.sapbot.onStreamEvent?.((event) => {
      if (event.type === "provider.auth.updated") {
        setAuthFlowsByProvider((prev) => ({
          ...prev,
          [event.flow.providerId]: event.flow,
        }));
        if (event.flow.phase === "succeeded") {
          void loadAccountData();
          void onRefreshProviders?.(true);
        }
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, [open, providerId, model, loadAccountData, onRefreshProviders]);

  const effectiveAccounts = useMemo(() => {
    return loadedAccounts.length > 0 ? loadedAccounts : (externalAccounts ?? []);
  }, [loadedAccounts, externalAccounts]);

  const usageByAccountMap = useMemo(() => buildUsageByAccountMap(usageSummary), [usageSummary]);

  const accountsByProvider = useMemo(() => {
    const map = new Map<string, ProviderAccount[]>();
    for (const acc of effectiveAccounts) {
      const list = map.get(acc.providerId) ?? [];
      list.push(acc);
      map.set(acc.providerId, list);
    }
    return map;
  }, [effectiveAccounts]);

  const availabilityById = useMemo(() => {
    const map = new Map<string, ProviderAvailability>();
    for (const item of effectiveAvailability) {
      map.set(item.id, item);
    }
    return map;
  }, [effectiveAvailability]);

  const mergedProviders = useMemo(() => {
    const builtInIds = new Set<string>(ALL_PROVIDERS.map((p) => p.id));
    type PickerProviderEntry = {
      id: string;
      displayName: string;
      cliName: string;
      description: string;
      onboardingDescription: string;
      defaultModel: string;
      loginCommand?: string | null;
      installCommand?: string | null;
      models: ReadonlyArray<{ id: string }>;
    };
    const builtIn: PickerProviderEntry[] = ALL_PROVIDERS;
    const extras: PickerProviderEntry[] = effectiveAvailability
      .filter((a) => !builtInIds.has(a.id))
      .map((a) => ({
        id: a.id,
        displayName: a.displayName,
        cliName: a.customKind === "acp" ? "acp" : "custom",
        description: a.note ?? "Custom configured endpoint or ACP agent",
        onboardingDescription: a.customKind === "acp" ? "Custom ACP command" : "Custom OpenAI-compatible URL",
        defaultModel: a.defaultModel ?? a.models[0] ?? "default",
        models: (a.models.length > 0 ? a.models : [a.defaultModel ?? "default"]).map((id) => ({
          id,
        })),
      }));
    return [...builtIn, ...extras];
  }, [effectiveAvailability]);

  const currentProviderDesc =
    getProviderDescriptor(providerId) ?? mergedProviders.find((p) => p.id === providerId);
  const currentAvail = availabilityById.get(providerId);
  const currentModelDisplay = formatModelDisplayName(
    providerId,
    model,
    currentAvail?.models,
    currentAvail?.modelLabels,
  );

  const activeProviderDesc =
    getProviderDescriptor(activeProviderId) ?? mergedProviders.find((p) => p.id === activeProviderId);
  const activeAvail = availabilityById.get(activeProviderId);
  const activeProviderAccounts = accountsByProvider.get(activeProviderId) ?? [];
  const currentProviderAccounts = accountsByProvider.get(providerId) ?? [];
  const currentPreferredAccount = selectedAccountId
    ? (currentProviderAccounts.find((a) => a.id === selectedAccountId) ?? null)
    : null;
  const currentTriggerAccountText =
    (currentPreferredAccount ? getAccountPrimaryName(currentPreferredAccount) : null) ??
    currentAvail?.activeAccountEmail ??
    currentAvail?.accountLabel ??
    null;

  const filteredProviders = useMemo(() => {
    const q = providerQuery.trim().toLowerCase();
    if (!q) return mergedProviders;
    return mergedProviders.filter(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        p.cliName.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.onboardingDescription.toLowerCase().includes(q),
    );
  }, [mergedProviders, providerQuery]);

  const activeModels = useMemo(() => {
    const hiddenSet = new Set(hiddenModels ?? []);
    const rawList = getProviderModels(
      activeProviderId,
      activeAvail?.models,
      activeAvail?.modelLabels,
      activeAvail?.modelBadges,
    );
    const list =
      hiddenSet.size === 0
        ? rawList
        : rawList.filter((m) => !hiddenSet.has(m.id) && !hiddenSet.has(`${activeProviderId}:${m.id}`));
    const q = modelQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q),
    );
  }, [
    activeProviderId,
    activeAvail?.models,
    activeAvail?.modelLabels,
    activeAvail?.modelBadges,
    hiddenModels,
    modelQuery,
  ]);

  const { visibleModels, hiddenOlderCount } = useMemo(() => {
    const q = modelQuery.trim();
    if (q.length > 0 || showOlderModels) {
      return { visibleModels: activeModels, hiddenOlderCount: 0 };
    }
    const older = activeModels.filter(
      (m) => m.legacy && !(providerId === activeProviderId && m.id === model),
    );
    if (older.length === 0) {
      return { visibleModels: activeModels, hiddenOlderCount: 0 };
    }
    const olderIds = new Set(older.map((m) => m.id));
    return {
      visibleModels: activeModels.filter((m) => !olderIds.has(m.id)),
      hiddenOlderCount: older.length,
    };
  }, [activeModels, activeProviderId, model, modelQuery, providerId, showOlderModels]);

  const timersRef = useRef<number[]>([]);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  const handleQuickSignIn = async (mode: "browser" | "terminal", addNewAccount = false) => {
    setBusyAuth(true);
    setAuthStatusMsg(null);
    try {
      const res = await window.sapbot.signInProvider(activeProviderId, {
        mode,
        addNewAccount,
      });
      if (unmountedRef.current) return;
      const flow = res.flow;
      if (flow) {
        setAuthFlowsByProvider((prev) => ({
          ...prev,
          [activeProviderId]: flow,
        }));
      }
      setAuthStatusMsg(res.message);
      onRefreshProviders?.();
      for (const delayMs of [3500, 9000]) {
        const timerId = window.setTimeout(() => {
          timersRef.current = timersRef.current.filter((id) => id !== timerId);
          if (unmountedRef.current) return;
          void window.sapbot
            .syncProviderAccounts()
            .then(() => {
              if (unmountedRef.current) return;
              void loadAccountData();
              onRefreshProviders?.();
            })
            .catch(() => {});
        }, delayMs);
        timersRef.current.push(timerId);
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setAuthStatusMsg(
          err instanceof Error ? err.message : t("Failed to start login", "Gagal memulai proses masuk"),
        );
      }
    } finally {
      if (!unmountedRef.current) setBusyAuth(false);
    }
  };

  const handleSyncAccounts = async () => {
    setSyncingAccounts(true);
    setAuthStatusMsg(null);
    try {
      await window.sapbot.syncProviderAccounts();
      await loadAccountData();
      onRefreshProviders?.();
    } catch (err) {
      setAuthStatusMsg(
        err instanceof Error ? err.message : t("Failed to sync accounts", "Gagal menyinkronkan akun"),
      );
    } finally {
      setSyncingAccounts(false);
    }
  };

  const handleSelectOrActivateAccount = async (accountId: string) => {
    setBusyAuth(true);
    setAuthStatusMsg(null);
    try {
      if (onSelectAccount) {
        onSelectAccount(accountId);
      } else {
        await window.sapbot.activateProviderAccount(accountId);
      }
      await loadAccountData();
      onRefreshProviders?.();
    } catch (err) {
      setAuthStatusMsg(
        err instanceof Error ? err.message : t("Failed to switch account", "Gagal mengganti akun"),
      );
    } finally {
      setBusyAuth(false);
    }
  };

  const handleSignOutAccount = async (accountId: string) => {
    setBusyAuth(true);
    setAuthStatusMsg(null);
    try {
      const res = await window.sapbot.signOutProvider(activeProviderId, accountId);
      setAuthStatusMsg(res.message);
      if (res.ok && selectedAccountId === accountId) {
        onSelectAccount?.(null);
      }
      await loadAccountData();
      onRefreshProviders?.();
    } catch (err) {
      setAuthStatusMsg(
        err instanceof Error ? err.message : t("Failed to remove account", "Gagal menghapus akun"),
      );
    } finally {
      setBusyAuth(false);
    }
  };

  const handleQuickInstall = async () => {
    setBusyAuth(true);
    setAuthStatusMsg(null);
    try {
      const res = await window.sapbot.installCli(activeProviderId);
      setAuthStatusMsg(res.output);
      onRefreshProviders?.();
    } catch (err) {
      setAuthStatusMsg(err instanceof Error ? err.message : t("Failed to install CLI", "Gagal memasang CLI"));
    } finally {
      setBusyAuth(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      {variant === "header" ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((prev) => !prev)}
          title={t("Switch AI Provider & Model", "Ganti Penyedia & Model AI")}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-xs text-slate-200 transition hover:border-slate-700 hover:bg-slate-800/90 disabled:opacity-50"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              currentAvail?.available
                ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]"
                : "bg-amber-400"
            }`}
          />
          <span className="font-semibold text-slate-100">
            {currentProviderDesc?.displayName ?? providerId}
          </span>
          <span className="text-slate-600">/</span>
          <span className="max-w-44 truncate font-medium text-emerald-300">{currentModelDisplay}</span>
          {currentTriggerAccountText && (
            <span className="hidden max-w-36 truncate rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-sky-300 sm:inline">
              {currentTriggerAccountText}
            </span>
          )}
          <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
        </button>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((prev) => !prev)}
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2.5 text-left transition hover:border-slate-700 hover:bg-slate-900 disabled:opacity-50"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  currentAvail?.available
                    ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.7)]"
                    : "bg-amber-400"
                }`}
              />
              <span className="truncate text-xs font-semibold text-slate-100">{currentModelDisplay}</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                {currentProviderDesc?.displayName ?? providerId}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-2 truncate font-mono text-[10px] text-slate-400">
              <span>{model || currentProviderDesc?.defaultModel}</span>
              {currentTriggerAccountText && (
                <>
                  <span>•</span>
                  <span className="truncate text-emerald-400/90">{currentTriggerAccountText}</span>
                </>
              )}
              {(currentAvail?.accountCount ?? currentProviderAccounts.length) > 1 && (
                <span className="rounded bg-slate-800 px-1 text-[9px] text-sky-300">
                  +{Math.max(0, (currentAvail?.accountCount ?? currentProviderAccounts.length) - 1)}{" "}
                  {t("more", "lainnya")}
                </span>
              )}
            </div>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
        </button>
      )}

      <MotionDialog
        open={open}
        onClose={() => setOpen(false)}
        panelClassName="w-full max-w-3xl"
        ariaLabel={t("Select AI Provider & Model", "Pilih Penyedia & Model AI")}
      >
        <div className="sapbot-matte-panel relative z-10 flex h-[560px] w-full flex-col overflow-hidden rounded-2xl border shadow-2xl">
          {/* Top Bar */}
          <div className="flex items-center justify-between border-b border-slate-800/90 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400">
                <Cpu className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  {t("Select AI Provider & Model", "Pilih Penyedia & Model AI")}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {t(
                    "Choose a coding harness, subscription account, or model for this agent",
                    "Pilih harness kode, akun langganan, atau model untuk agen ini",
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t("Close provider and model picker", "Tutup pemilih penyedia dan model")}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Main 2-Column Picker Body */}
          <div className="flex min-h-0 flex-1 divide-x divide-slate-800/80">
            {/* Left Rail: Providers */}
            <div className="flex w-64 shrink-0 flex-col bg-slate-900/40">
              <div className="border-b border-slate-800/70 p-2.5">
                <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5">
                  <Search className="h-3.5 w-3.5 text-slate-500" />
                  <input
                    value={providerQuery}
                    onChange={(e) => setProviderQuery(e.target.value)}
                    aria-label={t("Filter AI providers", "Saring penyedia AI")}
                    placeholder={t("Filter providers...", "Saring penyedia...")}
                    className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex-1 space-y-0.5 overflow-y-auto p-2">
                {filteredProviders.map((prov) => {
                  const avail = availabilityById.get(prov.id);
                  const isSelected = activeProviderId === prov.id;
                  const isCurrentAgentProvider = providerId === prov.id;

                  return (
                    <button
                      key={prov.id}
                      type="button"
                      onClick={() => {
                        setActiveProviderId(prov.id);
                        setCustomModelInput(prov.id === providerId ? model : prov.defaultModel);
                        setAuthStatusMsg(null);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                        isSelected
                          ? "bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40"
                          : "text-slate-300 hover:bg-slate-800/60"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              avail?.available
                                ? "bg-emerald-400"
                                : avail?.configured
                                  ? "bg-amber-400"
                                  : "bg-slate-600"
                            }`}
                          />
                          <span className="truncate text-xs font-medium">
                            {formatProviderDisplayTitle(prov.id, prov.displayName)}
                          </span>
                          {isCurrentAgentProvider && (
                            <span className="rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] font-semibold text-emerald-300">
                              {t("Active", "Aktif")}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate pl-4 text-[10px] text-slate-500">
                          {avail?.activeAccountEmail ?? avail?.accountLabel ?? prov.onboardingDescription}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {(avail?.accountCount ?? accountsByProvider.get(prov.id)?.length ?? 0) > 1 && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-300">
                            {avail?.accountCount ?? accountsByProvider.get(prov.id)?.length}{" "}
                            {t("accts", "akun")}
                          </span>
                        )}
                        <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
                          {
                            getProviderModels(prov.id, avail?.models, avail?.modelLabels, avail?.modelBadges)
                              .length
                          }
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Column: Provider Status + Model List */}
            <div className="flex min-w-0 flex-1 flex-col">
              {/* Selected Provider Banner & Subscription Login Bar */}
              <div className="border-b border-slate-800/80 bg-slate-900/50 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-100">
                        {activeProviderDesc?.displayName ?? activeAvail?.displayName ?? activeProviderId}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          activeAvail?.available
                            ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                            : "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30"
                        }`}
                      >
                        {activeAvail?.available
                          ? (activeAvail.accountLabel ?? t("Connected & Ready", "Terhubung & Siap"))
                          : t("Needs Setup / Login", "Perlu Penyiapan / Masuk")}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {activeAvail?.note ?? activeProviderDesc?.description ?? ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeProviderDesc &&
                      (() => {
                        const activeCaps = getProviderCapabilities(activeProviderDesc.id);
                        const needsCliFirst = Boolean(
                          getProviderDescriptor(activeProviderDesc.id)?.cliBinary && !activeAvail?.binaryPath,
                        );
                        const showBrowser = activeCaps.headlessAuthSupported;
                        const showTerminal = supportsTerminalSubscriptionLogin(activeProviderDesc.id);
                        if (!showBrowser && !showTerminal) return null;
                        return (
                          <>
                            {showBrowser &&
                              (activeCaps.supportsMultiAccountOAuth ||
                                activeProviderAccounts.every((a) => a.authType !== "subscription")) && (
                                <button
                                  type="button"
                                  disabled={busyAuth || needsCliFirst}
                                  title={
                                    needsCliFirst
                                      ? t(
                                          "Install CLI first to connect your account.",
                                          "Pasang CLI dulu untuk menghubungkan akun.",
                                        )
                                      : undefined
                                  }
                                  onClick={() =>
                                    void handleQuickSignIn("browser", activeProviderAccounts.length > 0)
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-[#090A0C] transition hover:bg-emerald-400 disabled:opacity-45"
                                >
                                  {activeProviderAccounts.length > 0 ? (
                                    <Plus className="h-3 w-3" />
                                  ) : (
                                    <LogIn className="h-3 w-3" />
                                  )}
                                  <span>
                                    {activeProviderAccounts.length > 0
                                      ? t("Add Account", "Tambah Akun")
                                      : t("Connect Account", "Hubungkan Akun")}
                                  </span>
                                </button>
                              )}
                            {showTerminal && activeProviderDesc.loginCommand && (
                              <button
                                type="button"
                                disabled={busyAuth || needsCliFirst}
                                onClick={() =>
                                  void handleQuickSignIn("terminal", activeProviderAccounts.length > 0)
                                }
                                title={t(
                                  `Run "${activeProviderDesc.loginCommand}" in ${detectDesktopPlatform() === "win32" ? "Terminal / PowerShell" : detectDesktopPlatform() === "linux" ? "Terminal" : "macOS Terminal"}`,
                                  `Jalankan "${activeProviderDesc.loginCommand}" di ${detectDesktopPlatform() === "win32" ? "Terminal / PowerShell" : detectDesktopPlatform() === "linux" ? "Terminal" : "Terminal macOS"}`,
                                )}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-45"
                              >
                                <Terminal className="h-3 w-3 text-sky-400" />
                                <span>{t("Terminal Login", "Masuk lewat Terminal")}</span>
                              </button>
                            )}
                          </>
                        );
                      })()}

                    <button
                      type="button"
                      disabled={syncingAccounts}
                      onClick={() => void handleSyncAccounts()}
                      title={t("Sync CLI accounts on this Mac", "Sinkronkan akun CLI di Mac ini")}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${syncingAccounts ? "animate-spin" : ""}`} />
                      <span>{t("Sync", "Sinkronkan")}</span>
                    </button>

                    {!activeAvail?.binaryPath && activeProviderDesc?.installCommand && (
                      <button
                        type="button"
                        disabled={busyAuth}
                        onClick={() => void handleQuickInstall()}
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" />
                        <span>{t("Install CLI", "Pasang CLI")}</span>
                      </button>
                    )}

                    {onOpenManageProviders && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onOpenManageProviders();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800"
                      >
                        <KeyRound className="h-3 w-3 text-amber-400" />
                        <span>{t("API Key / Settings", "Kunci API / Pengaturan")}</span>
                      </button>
                    )}
                  </div>
                </div>

                {activeAvail?.compatibilityNote &&
                  (activeAvail.compatibilityStatus === "broken" ||
                    activeAvail.compatibilityStatus === "unsupported") && (
                    <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>{activeAvail.compatibilityNote}</span>
                    </div>
                  )}

                {authStatusMsg && !authFlowsByProvider[activeProviderId] && (
                  <div className="mt-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-200">
                    {authStatusMsg}
                  </div>
                )}

                {authFlowsByProvider[activeProviderId] && (
                  <ProviderAuthFlowCard
                    flow={authFlowsByProvider[activeProviderId] ?? null}
                    compact
                    onRefresh={() => {
                      void loadAccountData();
                      onRefreshProviders?.();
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
                        delete next[activeProviderId];
                        return next;
                      });
                    }}
                    onDismiss={() => {
                      setAuthFlowsByProvider((prev) => {
                        const next = { ...prev };
                        delete next[activeProviderId];
                        return next;
                      });
                    }}
                    onTerminalFallback={() => {
                      void handleQuickSignIn("terminal", activeProviderAccounts.length > 0);
                    }}
                    onSelectAuthMethod={(authMethodId) => {
                      void window.sapbot
                        .signInProvider(activeProviderId, {
                          mode: "browser",
                          addNewAccount: activeProviderAccounts.length > 0,
                          authMethodId,
                        })
                        .then((res) => {
                          const flow = res.flow;
                          if (flow) {
                            setAuthFlowsByProvider((prev) => ({
                              ...prev,
                              [activeProviderId]: flow,
                            }));
                          }
                        })
                        .catch((err) => {
                          setAuthStatusMsg(
                            err instanceof Error
                              ? err.message
                              : t("Failed to switch authentication method", "Gagal mengganti metode masuk"),
                          );
                        });
                    }}
                  />
                )}

                {activeProviderAccounts.length > 0 && (
                  <div className="sapbot-matte-card mt-2.5 rounded-xl border p-2">
                    <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                      <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <UserCheck className="h-3 w-3 text-sky-400" />
                        {t(
                          `Accounts (${activeProviderAccounts.length}) • Select email & view usage`,
                          `Akun (${activeProviderAccounts.length}) • Pilih email & lihat pemakaian`,
                        )}
                      </span>
                      {onSelectAccount && selectedAccountId && (
                        <button
                          type="button"
                          onClick={() => onSelectAccount(null)}
                          className="text-[10px] text-sky-400 hover:underline"
                        >
                          {t("Use Auto Pool", "Ikuti Pool Otomatis")}
                        </button>
                      )}
                    </div>
                    <div className="max-h-28 space-y-1 overflow-y-auto pr-0.5">
                      {activeProviderAccounts.map((acc) => {
                        const isPinnedHere = Boolean(onSelectAccount && selectedAccountId === acc.id);
                        const isChosenAcc =
                          onSelectAccount && selectedAccountId ? isPinnedHere : acc.isActive;
                        const inCooldown =
                          Boolean(acc.cooldownUntil) && Date.parse(acc.cooldownUntil ?? "") > Date.now();
                        const stats = getAccountUsageBreakdown(acc, usageByAccountMap);
                        const displayEmail = getAccountPrimaryName(acc);

                        return (
                          <div
                            key={acc.id}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 transition ${
                              isChosenAcc
                                ? "border-emerald-500/50 bg-emerald-500/10"
                                : "border-slate-800/80 bg-slate-900/60 hover:border-slate-700"
                            }`}
                          >
                            <button
                              type="button"
                              disabled={busyAuth}
                              onClick={() => void handleSelectOrActivateAccount(acc.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                    inCooldown
                                      ? "bg-amber-400"
                                      : isChosenAcc
                                        ? "bg-emerald-400"
                                        : "bg-slate-500"
                                  }`}
                                />
                                <span className="truncate text-[11px] font-semibold text-slate-100">
                                  {displayEmail}
                                </span>
                                {acc.plan && (
                                  <span className="rounded bg-slate-800 px-1 py-0.2 text-[9px] text-slate-300">
                                    {acc.plan}
                                  </span>
                                )}
                                {isPinnedHere ? (
                                  <span className="rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] font-semibold text-emerald-300">
                                    {t("Agent Pin", "Pin Agen")}
                                  </span>
                                ) : isChosenAcc ? (
                                  <span className="rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] font-semibold text-emerald-300">
                                    {t("Global Default", "Default Global")}
                                  </span>
                                ) : acc.isActive ? (
                                  <span className="rounded bg-slate-800 px-1 py-0.2 text-[9px] text-slate-300">
                                    {t("Global Default", "Default Global")}
                                  </span>
                                ) : null}
                                {inCooldown && (
                                  <span className="rounded bg-amber-500/15 px-1 py-0.2 text-[9px] text-amber-300">
                                    {t("Cooldown", "Jeda Limit")}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 pl-3 font-mono text-[10px] text-slate-400">
                                <span>
                                  SapBot: {formatCompactTokens(stats.sapbotTokens)} tok •{" "}
                                  {formatUsageCostLabel({
                                    providerId: activeProviderId,
                                    authType: acc.authType,
                                    costUsd: stats.sapbotCostUsd,
                                    turns: stats.sapbotTurns,
                                    t,
                                  })}
                                </span>
                                {stats.cliTokens > 0 && (
                                  <span className="text-sky-300/90">
                                    CLI: {formatCompactTokens(stats.cliTokens)} tok ({stats.cliSessions})
                                  </span>
                                )}
                                {stats.quotaUsedPercent !== null && (
                                  <span className="text-amber-300/90">
                                    {t("Quota:", "Kuota:")} {Math.round(stats.quotaUsedPercent)}%
                                  </span>
                                )}
                              </div>
                            </button>
                            <button
                              type="button"
                              disabled={busyAuth}
                              onClick={() => void handleSignOutAccount(acc.id)}
                              aria-label={t(`Remove account ${displayEmail}`, `Hapus akun ${displayEmail}`)}
                              title={t("Sign out / remove this account", "Keluar / hapus akun ini")}
                              className="shrink-0 rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-rose-300"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Search Models Input + Live Model Sync Button */}
                <div className="mt-2.5 flex items-center gap-2">
                  <div className="sapbot-matte-card flex flex-1 items-center gap-2 rounded-lg border px-2.5 py-1.5">
                    <Search className="h-3.5 w-3.5 text-slate-500" />
                    <input
                      value={modelQuery}
                      onChange={(e) => setModelQuery(e.target.value)}
                      aria-label={t("Search models", "Cari model")}
                      placeholder={t(
                        `Search ${activeProviderDesc?.displayName ?? activeProviderId} models...`,
                        `Cari model ${activeProviderDesc?.displayName ?? activeProviderId}...`,
                      )}
                      className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={refreshingModels}
                    onClick={() => void handleRefreshModels()}
                    title={t(
                      "Fetch latest live models from this provider/CLI",
                      "Ambil daftar model terbaru secara live dari penyedia/CLI ini",
                    )}
                    className="sapbot-matte-pill inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${refreshingModels ? "animate-spin" : ""}`} />
                    <span>{t("Sync Models", "Sinkronkan")}</span>
                    {activeAvail?.modelSource === "live" && (
                      <span
                        title={t(
                          "Listed live by provider/CLI (not yet runtime-tested)",
                          "Terdaftar live dari penyedia/CLI (belum diuji langsung)",
                        )}
                        className="rounded bg-emerald-500/20 px-1 py-0.2 text-[9px] font-semibold text-emerald-300"
                      >
                        {t("Listed Live", "Terdaftar Live")}
                      </span>
                    )}
                    {activeAvail?.modelSource === "cache" && (
                      <span
                        title={t("Loaded from local CLI cache", "Dimuat dari cache CLI lokal")}
                        className="rounded bg-sky-500/20 px-1 py-0.2 text-[9px] font-semibold text-sky-300"
                      >
                        Cache
                      </span>
                    )}
                    {(!activeAvail?.modelSource || activeAvail.modelSource === "catalog") && (
                      <span
                        title={t("Static built-in catalog", "Katalog bawaan (belum diuji)")}
                        className="rounded bg-slate-800 px-1 py-0.2 text-[9px] text-slate-400"
                      >
                        {t("Catalog", "Katalog")}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {/* Models List */}
              <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
                {visibleModels.map((m) => {
                  const isChosen = providerId === activeProviderId && model === m.id;
                  const isDefault = (activeAvail?.defaultModel ?? activeProviderDesc?.defaultModel) === m.id;

                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onSelect(activeProviderId, m.id);
                        setOpen(false);
                      }}
                      className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-left transition ${
                        isChosen
                          ? "border-emerald-500/60 bg-emerald-500/10"
                          : "border-slate-800/90 bg-slate-900/50 hover:border-slate-700 hover:bg-slate-900"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-100">{m.name}</span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                            {m.id}
                          </span>
                          {isDefault && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-medium text-slate-300">
                              Default
                            </span>
                          )}
                          {m.isNew && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                              {t("New", "Baru")}
                            </span>
                          )}
                          {m.free && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                              <Sparkles className="h-2.5 w-2.5" />
                              {t("Free", "Gratis")}
                            </span>
                          )}
                          {m.fastModeSupported && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-medium text-sky-300">
                              <Zap className="h-2.5 w-2.5" />
                              {t("Fast Tier", "Tier Cepat")}
                            </span>
                          )}
                          {m.ultrafastSupported && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
                              <Zap className="h-2.5 w-2.5" />
                              {t("Ultrafast", "Ultra Cepat")}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400">{m.description}</p>
                        {m.supportedReasoningEfforts && m.supportedReasoningEfforts.length > 0 && (
                          <div className="mt-1.5 flex items-center gap-1 text-[10px] text-slate-500">
                            <span>{t("Reasoning levels:", "Tingkat penalaran:")}</span>
                            {m.supportedReasoningEfforts.map((lvl) => (
                              <span
                                key={lvl}
                                className="rounded border border-slate-800 bg-slate-950 px-1.5 py-0.2 font-mono text-[9px] text-slate-400 uppercase"
                              >
                                {lvl}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="mt-0.5 shrink-0">
                        {isChosen ? (
                          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-[#090A0C]">
                            <Check className="h-3.5 w-3.5" />
                          </span>
                        ) : (
                          <span className="rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1 text-[10px] font-medium text-slate-300">
                            {t("Select", "Pilih")}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
                {hiddenOlderCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowOlderModels(true)}
                    className="mt-1 flex w-full items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/30 py-2 text-[11px] font-medium text-slate-400 transition hover:border-slate-700 hover:bg-slate-900/60 hover:text-slate-200"
                  >
                    {t(
                      `Show ${hiddenOlderCount} older model${hiddenOlderCount === 1 ? "" : "s"}`,
                      `Tampilkan ${hiddenOlderCount} model lama`,
                    )}
                  </button>
                )}
                {showOlderModels && modelQuery.trim().length === 0 && activeModels.some((m) => m.legacy) && (
                  <button
                    type="button"
                    onClick={() => setShowOlderModels(false)}
                    className="mt-1 flex w-full items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/20 py-1.5 text-[11px] text-slate-500 transition hover:text-slate-300"
                  >
                    {t("Hide older models", "Sembunyikan model lama")}
                  </button>
                )}
              </div>

              {/* Custom Model ID Footer */}
              <div className="border-t border-slate-800/80 bg-slate-900/40 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 text-[11px] font-medium text-slate-400">
                    {t("Custom Model ID:", "ID Model Kustom:")}
                  </span>
                  <input
                    value={customModelInput}
                    onChange={(e) => setCustomModelInput(e.target.value)}
                    aria-label={t("Custom model ID", "ID model kustom")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && customModelInput.trim()) {
                        onSelect(activeProviderId, customModelInput.trim());
                        setOpen(false);
                      }
                    }}
                    placeholder={activeProviderDesc?.defaultModel ?? "model-id"}
                    className="sapbot-matte-card flex-1 rounded-lg border px-2.5 py-1 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-zinc-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!customModelInput.trim()}
                    onClick={() => {
                      if (!customModelInput.trim()) return;
                      onSelect(activeProviderId, customModelInput.trim());
                      setOpen(false);
                    }}
                    className="sapbot-press rounded-lg bg-emerald-500 px-3 py-1 text-xs font-semibold text-[#090A0C] transition hover:bg-emerald-400 disabled:opacity-40"
                  >
                    {t("Use Model", "Gunakan Model")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </MotionDialog>
    </div>
  );
}
