import {
  formatProviderDisplayTitle,
  getProviderCapabilities,
  getProviderModels,
  listProviders,
  type ProviderAccount,
  type ProviderAuthFlowState,
  type ProviderAvailability,
  type ProviderCredentialSummary,
  supportsCliSignOut,
  supportsTerminalSubscriptionLogin,
  type UsageSummary,
  type VaultItem,
} from "@sapbot/contracts";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Trash2,
  UserCheck,
  X,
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
import { BrandIcon } from "./BrandIcon.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { ProviderAuthFlowCard } from "./ProviderAuthFlowCard.js";

interface ProvidersModalProps {
  open: boolean;
  availability: ProviderAvailability[];
  credentials: ProviderCredentialSummary[];
  accounts?: ProviderAccount[];
  usageSummary?: UsageSummary | null;
  isRemote?: boolean;
  platform?: string;
  onClose: () => void;
  onRefresh: (forceRefresh?: boolean) => Promise<void>;
}

export function ProvidersModal({
  open,
  availability,
  credentials,
  accounts: externalAccounts,
  usageSummary: externalUsageSummary,
  isRemote = false,
  platform,
  onClose,
  onRefresh,
}: ProvidersModalProps) {
  const { t } = useI18n();
  const isRemoteHost = isRemote || platform === "linux";
  const descriptors = listProviders();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [defaultModelDraft, setDefaultModelDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyProviderId, setBusyProviderId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [loadedAccounts, setLoadedAccounts] = useState<ProviderAccount[]>([]);
  const [loadedUsage, setLoadedUsage] = useState<UsageSummary | null>(null);
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [authFlowsByProvider, setAuthFlowsByProvider] = useState<Record<string, ProviderAuthFlowState>>({});
  const [confirmActionKey, setConfirmActionKey] = useState<string | null>(null);

  const loadAccountDetails = useCallback(async () => {
    try {
      const [acctList, usage, flows, vaultList] = await Promise.all([
        window.sapbot.listProviderAccounts(),
        window.sapbot.getUsageSummary(30),
        window.sapbot.listProviderAuthFlows?.().catch(() => []),
        window.sapbot.listVaultItems?.().catch(() => []),
      ]);
      setLoadedAccounts(acctList);
      setLoadedUsage(usage);
      if (Array.isArray(vaultList)) {
        setVaultItems(vaultList);
      }
      if (Array.isArray(flows)) {
        const next: Record<string, ProviderAuthFlowState> = {};
        for (const f of flows) {
          next[f.providerId] = f;
        }
        setAuthFlowsByProvider(next);
      }
    } catch {
      // Ignore transient IPC errors
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadAccountDetails();
    const unsubscribe = window.sapbot.onStreamEvent?.((event) => {
      if (event.type === "provider.auth.updated") {
        setAuthFlowsByProvider((prev) => ({
          ...prev,
          [event.flow.providerId]: event.flow,
        }));
        if (event.flow.phase === "succeeded") {
          void onRefresh(true);
          void loadAccountDetails();
        }
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, [open, loadAccountDetails, onRefresh]);

  const effectiveAccounts = useMemo(
    () => (loadedAccounts.length > 0 ? loadedAccounts : (externalAccounts ?? [])),
    [loadedAccounts, externalAccounts],
  );
  const effectiveUsage = loadedUsage ?? externalUsageSummary ?? null;
  const usageByAccountMap = useMemo(() => buildUsageByAccountMap(effectiveUsage), [effectiveUsage]);
  const accountsByProvider = useMemo(() => {
    const map = new Map<string, ProviderAccount[]>();
    for (const acc of effectiveAccounts) {
      const list = map.get(acc.providerId) ?? [];
      list.push(acc);
      map.set(acc.providerId, list);
    }
    return map;
  }, [effectiveAccounts]);

  const startEdit = (providerId: string) => {
    const desc = descriptors.find((d) => d.id === providerId);
    const cred = credentials.find((c) => c.providerId === providerId);
    setEditingId(providerId);
    setApiKeyDraft("");
    setBaseUrlDraft(cred?.baseUrl ?? desc?.defaultBaseUrl ?? "");
    setDefaultModelDraft(cred?.defaultModel ?? desc?.defaultModel ?? "");
  };

  const handleSaveCredential = async (providerId: string) => {
    setSaving(true);
    setActionNotice(null);
    try {
      await window.sapbot.saveCredential({
        providerId,
        apiKey: apiKeyDraft.trim() ? apiKeyDraft.trim() : undefined,
        baseUrl: baseUrlDraft.trim() ? baseUrlDraft.trim() : "",
        defaultModel: defaultModelDraft.trim() ? defaultModelDraft.trim() : "",
      });
      setEditingId(null);
      setApiKeyDraft("");
      setActionNotice(
        t(`Saved configuration for ${providerId}.`, `Konfigurasi untuk ${providerId} tersimpan.`),
      );
      await onRefresh(true);
    } catch (err) {
      setActionNotice(
        err instanceof Error
          ? err.message
          : t("Failed to save provider configuration.", "Gagal menyimpan konfigurasi penyedia."),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async (providerId: string) => {
    setSaving(true);
    setActionNotice(null);
    try {
      await window.sapbot.saveCredential({
        providerId,
        apiKey: "",
        baseUrl: "",
        defaultModel: "",
      });
      setActionNotice(
        t(
          `Cleared saved credentials for ${providerId}.`,
          `Kredensial tersimpan untuk ${providerId} dihapus.`,
        ),
      );
      await onRefresh(true);
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : t("Failed to clear credentials.", "Gagal menghapus kredensial."),
      );
    } finally {
      setSaving(false);
    }
  };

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

  const handleSignIn = async (providerId: string, mode: "browser" | "terminal", addNewAccount = false) => {
    setBusyProviderId(providerId);
    setActionNotice(null);
    try {
      const res = await window.sapbot.signInProvider(providerId, { mode, addNewAccount });
      if (unmountedRef.current) return;
      const flow = res.flow;
      if (flow) {
        setAuthFlowsByProvider((prev) => ({
          ...prev,
          [providerId]: flow,
        }));
      }
      setActionNotice(res.message);
      await onRefresh(true);
      await loadAccountDetails();
      for (const delayMs of [3500, 9000]) {
        const timerId = window.setTimeout(() => {
          timersRef.current = timersRef.current.filter((id) => id !== timerId);
          if (unmountedRef.current) return;
          void window.sapbot
            .syncProviderAccounts()
            .then(() => {
              if (unmountedRef.current) return;
              void onRefresh(true);
              void loadAccountDetails();
            })
            .catch(() => {});
        }, delayMs);
        timersRef.current.push(timerId);
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setActionNotice(
          err instanceof Error ? err.message : t("Failed to start login flow.", "Gagal memulai alur masuk."),
        );
      }
    } finally {
      if (!unmountedRef.current) setBusyProviderId(null);
    }
  };

  const handleSignOut = async (providerId: string, accountId?: string) => {
    setBusyProviderId(providerId);
    setActionNotice(null);
    try {
      const res = await window.sapbot.signOutProvider(providerId, accountId);
      setActionNotice(res.message);
      await onRefresh(true);
      await loadAccountDetails();
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : t("Failed to sign out.", "Gagal keluar akun."));
    } finally {
      setBusyProviderId(null);
    }
  };

  const handleActivateAccount = async (providerId: string, accountId: string) => {
    setBusyProviderId(providerId);
    setActionNotice(null);
    try {
      await window.sapbot.activateProviderAccount(accountId);
      await onRefresh(true);
      await loadAccountDetails();
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : t("Failed to switch active account.", "Gagal beralih akun."),
      );
    } finally {
      setBusyProviderId(null);
    }
  };

  const handleInstallCli = async (providerId: string) => {
    setBusyProviderId(providerId);
    setActionNotice(null);
    try {
      const res = await window.sapbot.installCli(providerId);
      setActionNotice(res.output);
      await onRefresh(true);
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : t("Failed to install CLI.", "Gagal memasang CLI."),
      );
    } finally {
      setBusyProviderId(null);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setActionNotice(null);
    try {
      await window.sapbot.syncProviderAccounts();
      await onRefresh(true);
      await loadAccountDetails();
      setActionNotice(
        isRemoteHost
          ? t(
              "Synced host accounts and live model catalogs.",
              "Akun host dan katalog model live berhasil disinkronkan.",
            )
          : t(
              "Synced Mac accounts and live model catalogs.",
              "Akun Mac dan katalog model live berhasil disinkronkan.",
            ),
      );
    } catch (err) {
      setActionNotice(
        err instanceof Error
          ? err.message
          : t("Failed to sync provider accounts.", "Gagal menyinkronkan akun penyedia."),
      );
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <MotionDialog
      open={open}
      onClose={onClose}
      panelClassName="flex max-h-[88vh] w-full max-w-4xl"
      ariaLabel={t("AI Subscriptions, Providers & Local Engines", "Langganan AI, Penyedia & Mesin Lokal")}
    >
      <div className="sapbot-matte-panel flex max-h-[88vh] w-full flex-col overflow-hidden rounded-2xl border shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              {t("AI Subscriptions, Providers & Local Engines", "Langganan AI, Penyedia & Mesin Lokal")}
            </h2>
            <p className="text-xs text-slate-400">
              {t(
                "Connect your Claude Max, ChatGPT Plus/Pro, SuperGrok, Google AI Ultra, or Cursor subscriptions, or configure API keys.",
                "Hubungkan langganan Claude Max, ChatGPT Plus/Pro, SuperGrok, Google AI Ultra, atau Cursor Anda, atau atur kunci API.",
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {isRemoteHost
                ? t("Re-scan Host & Models", "Pindai Host & Model")
                : t("Re-scan Mac & Models", "Pindai Mac & Model")}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("Close providers modal", "Tutup modal penyedia")}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {actionNotice && (
          <div className="sapbot-matte-inset flex items-center justify-between border-b px-5 py-2.5 text-xs text-slate-200">
            <span className="truncate">{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="ml-3 rounded px-1.5 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              {t("Dismiss", "Tutup")}
            </button>
          </div>
        )}

        <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
          {descriptors.map((desc) => {
            const status = availability.find((a) => a.id === desc.id);
            const cred = credentials.find((c) => c.providerId === desc.id);
            const providerAccounts = accountsByProvider.get(desc.id) ?? [];
            const isEditing = editingId === desc.id;
            const isBusy = busyProviderId === desc.id;
            const models = getProviderModels(desc.id, status?.models, status?.modelLabels);
            const caps = getProviderCapabilities(desc.id);
            const needsCliInstallFirst = Boolean(desc.cliBinary && !status?.binaryPath);
            const supportsBrowserSubscription = caps.headlessAuthSupported;
            const supportsTerminalSubscription = supportsTerminalSubscriptionLogin(desc.id);
            const supportsSubscriptionLogin = supportsBrowserSubscription || supportsTerminalSubscription;
            const canAddOAuth =
              caps.supportsMultiAccountOAuth ||
              (status?.authMethod !== "subscription" &&
                providerAccounts.every((a) => a.authType !== "subscription"));

            return (
              <div key={desc.id} className="sapbot-matte-card rounded-xl border p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <BrandIcon
                      name={`${desc.displayName} ${desc.id}`}
                      size="sm"
                      fallbackColor={status?.available ? "#2CE58B" : "#71717A"}
                      className="h-8 w-8"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-100">
                          {formatProviderDisplayTitle(desc.id, desc.displayName)}
                        </span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-400">
                          {desc.transport}
                        </span>
                        <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400">
                          {models.length} model
                        </span>
                        {status?.modelSource === "live" && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
                            Live
                          </span>
                        )}
                        {status?.modelSource === "cache" && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                            Cache
                          </span>
                        )}
                        {status?.available && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            {status.accountLabel ?? t("Ready", "Siap")}
                          </span>
                        )}
                        {status?.authMethod === "subscription" && (
                          <span className="sapbot-matte-inset inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium text-slate-300">
                            <ShieldCheck className="h-3 w-3" />
                            {t("Subscription Connected", "Langganan Terhubung")}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {status?.note ?? desc.description}
                        {cred?.hasApiKey ? t(" • API Key saved", " • Kunci API tersimpan") : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {supportsSubscriptionLogin && (
                      <>
                        {supportsBrowserSubscription && canAddOAuth && (
                          <button
                            type="button"
                            disabled={isBusy || needsCliInstallFirst}
                            title={
                              needsCliInstallFirst
                                ? t(
                                    "Install CLI first to connect your subscription.",
                                    "Pasang CLI dulu untuk menghubungkan langganan.",
                                  )
                                : undefined
                            }
                            onClick={() =>
                              void handleSignIn(
                                desc.id,
                                "browser",
                                status?.authMethod === "subscription" || providerAccounts.length > 0,
                              )
                            }
                            className="sapbot-matte-pill inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-zinc-500 disabled:opacity-45"
                          >
                            {status?.authMethod === "subscription" || providerAccounts.length > 0 ? (
                              <Plus className="h-3.5 w-3.5" />
                            ) : (
                              <ExternalLink className="h-3.5 w-3.5" />
                            )}
                            {status?.authMethod === "subscription" || providerAccounts.length > 0
                              ? t("Add Account", "Tambah Akun")
                              : t("Connect Subscription", "Hubungkan Langganan")}
                          </button>
                        )}
                        {!isRemoteHost && desc.loginCommand ? (
                          <button
                            type="button"
                            disabled={isBusy || needsCliInstallFirst}
                            onClick={() =>
                              void handleSignIn(
                                desc.id,
                                "terminal",
                                status?.authMethod === "subscription" || providerAccounts.length > 0,
                              )
                            }
                            title={t(
                              `Open ${detectDesktopPlatform(platform) === "win32" ? "Terminal / PowerShell" : detectDesktopPlatform(platform) === "linux" ? "Terminal" : "macOS Terminal"} and run: ${desc.loginCommand}`,
                              `Buka ${detectDesktopPlatform(platform) === "win32" ? "Terminal / PowerShell" : detectDesktopPlatform(platform) === "linux" ? "Terminal" : "Terminal macOS"} dan jalankan: ${desc.loginCommand}`,
                            )}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-700 disabled:opacity-50"
                          >
                            <Terminal className="h-3.5 w-3.5" />
                            {t("Terminal Login", "Masuk lewat Terminal")}
                          </button>
                        ) : isRemoteHost && desc.loginCommand ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (!desc.loginCommand) return;
                              void navigator.clipboard
                                .writeText(desc.loginCommand)
                                .then(() =>
                                  setActionNotice(
                                    t(
                                      `Copied VPS CLI command: ${desc.loginCommand} (run inside VPS Terminal / SSH)`,
                                      `Perintah CLI disalin: ${desc.loginCommand} (jalankan di Terminal VPS / SSH)`,
                                    ),
                                  ),
                                )
                                .catch(() => {});
                            }}
                            title={t(
                              `Copy CLI login command for VPS Terminal / SSH: ${desc.loginCommand}`,
                              `Salin perintah login CLI untuk Terminal VPS / SSH: ${desc.loginCommand}`,
                            )}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-700"
                          >
                            <Terminal className="h-3.5 w-3.5" />
                            {t("Copy CLI Cmd", "Salin Perintah CLI")}
                          </button>
                        ) : null}
                      </>
                    )}

                    {!status?.binaryPath && desc.installCommand && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleInstallCli(desc.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {t("Install CLI", "Pasang CLI")}
                      </button>
                    )}

                    {(status?.authMethod === "subscription" ||
                      providerAccounts.some((acc) => acc.authType === "subscription")) &&
                      supportsCliSignOut(desc.id) &&
                      (confirmActionKey === `signout:${desc.id}` ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmActionKey(null);
                              void handleSignOut(desc.id);
                            }}
                            className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                          >
                            {t("Confirm Sign Out", "Konfirmasi Keluar")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmActionKey(null)}
                            className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmActionKey(`signout:${desc.id}`)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-800 px-2 py-1.5 text-xs text-slate-400 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-50"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          {t("Sign Out", "Keluar")}
                        </button>
                      ))}

                    {cred?.hasApiKey &&
                      (confirmActionKey === `clearkey:${desc.id}` ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setConfirmActionKey(null);
                              void handleClearKey(desc.id);
                            }}
                            className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                          >
                            {t("Confirm Clear", "Konfirmasi Hapus")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmActionKey(null)}
                            className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmActionKey(`clearkey:${desc.id}`)}
                          disabled={saving}
                          className="rounded-lg border border-slate-800 px-2.5 py-1.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-rose-300 disabled:opacity-50"
                        >
                          {t("Clear Key", "Hapus Kunci")}
                        </button>
                      ))}

                    <button
                      type="button"
                      onClick={() => (isEditing ? setEditingId(null) : startEdit(desc.id))}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                    >
                      {isEditing ? t("Cancel", "Batal") : t("API Key / Model", "Kunci API / Model")}
                    </button>
                  </div>
                </div>

                {authFlowsByProvider[desc.id] && (
                  <ProviderAuthFlowCard
                    flow={authFlowsByProvider[desc.id] ?? null}
                    onRefresh={() => {
                      void onRefresh();
                      void loadAccountDetails();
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
                        delete next[desc.id];
                        return next;
                      });
                    }}
                    onDismiss={() => {
                      setAuthFlowsByProvider((prev) => {
                        const next = { ...prev };
                        delete next[desc.id];
                        return next;
                      });
                    }}
                    onTerminalFallback={() => {
                      void handleSignIn(desc.id, "terminal", providerAccounts.length > 0);
                    }}
                    onSelectAuthMethod={(authMethodId) => {
                      void window.sapbot
                        .signInProvider(desc.id, {
                          mode: "browser",
                          addNewAccount: providerAccounts.length > 0,
                          authMethodId,
                        })
                        .then((res) => {
                          const flow = res.flow;
                          if (flow) {
                            setAuthFlowsByProvider((prev) => ({
                              ...prev,
                              [desc.id]: flow,
                            }));
                          }
                        })
                        .catch((err) => {
                          setActionNotice(
                            err instanceof Error
                              ? err.message
                              : t("Failed to switch authentication method.", "Gagal mengganti metode masuk."),
                          );
                        });
                    }}
                  />
                )}

                {providerAccounts.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-slate-800/80 pt-2.5">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <UserCheck className="h-3.5 w-3.5 text-slate-400" />
                        {t(
                          `${providerAccounts.length} Connected Accounts (Click to switch active email)`,
                          `${providerAccounts.length} Akun Terhubung (Klik untuk pilih email aktif)`,
                        )}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {providerAccounts.map((acc) => {
                        const stats = getAccountUsageBreakdown(acc, usageByAccountMap);
                        const primaryName = getAccountPrimaryName(acc);
                        const inCooldown =
                          Boolean(acc.cooldownUntil) && Date.parse(acc.cooldownUntil ?? "") > Date.now();
                        return (
                          <div
                            key={acc.id}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 ${
                              acc.isActive
                                ? "border-emerald-500/40 bg-emerald-500/10"
                                : "border-slate-800 bg-slate-900/70"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-xs font-medium text-slate-100">
                                  {primaryName}
                                </span>
                                {acc.plan && (
                                  <span className="rounded bg-slate-800 px-1.5 py-0.2 text-[9px] text-slate-300">
                                    {acc.plan}
                                  </span>
                                )}
                                {inCooldown && (
                                  <span className="rounded bg-amber-500/15 px-1.5 py-0.2 text-[9px] text-amber-300">
                                    {t("Cooldown", "Jeda Limit")}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-400">
                                <span>
                                  SapBot: {formatCompactTokens(stats.sapbotTokens)} tok •{" "}
                                  {formatUsageCostLabel({
                                    providerId: desc.id,
                                    authType: acc.authType,
                                    costUsd: stats.sapbotCostUsd,
                                    turns: stats.sapbotTurns,
                                    t,
                                  })}
                                </span>
                                {stats.cliTokens > 0 && (
                                  <span className="text-slate-300">
                                    CLI: {formatCompactTokens(stats.cliTokens)} tok
                                  </span>
                                )}
                                {stats.quotaUsedPercent !== null && (
                                  <span className="text-amber-300">
                                    {t("Quota:", "Kuota:")} {Math.round(stats.quotaUsedPercent)}%
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {acc.isActive ? (
                                <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                                  {t("Active", "Aktif")}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleActivateAccount(desc.id, acc.id)}
                                  className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-700"
                                >
                                  {t("Use", "Pakai")}
                                </button>
                              )}
                              {confirmActionKey === `acct:${acc.id}` ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setConfirmActionKey(null);
                                      void handleSignOut(desc.id, acc.id);
                                    }}
                                    className="rounded border border-rose-500/50 bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/30"
                                  >
                                    {t("Confirm", "Hapus")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmActionKey(null)}
                                    className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                                  >
                                    {t("Cancel", "Batal")}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmActionKey(`acct:${acc.id}`)}
                                  aria-label={t(`Remove account ${primaryName}`, `Hapus akun ${primaryName}`)}
                                  title={t("Sign out / remove account", "Keluar / hapus akun")}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-300"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isEditing && (
                  <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-slate-800/80 pt-3 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor={`key-${desc.id}`}
                        className="mb-1 block text-[11px] font-medium text-slate-400"
                      >
                        {t("API Key or vault:<id> ", "Kunci API atau vault:<id> ")}
                        {cred?.hasApiKey
                          ? t("(saved • leave blank to keep)", "(tersimpan • kosongkan untuk pertahankan)")
                          : t("(optional for CLI)", "(opsional untuk CLI)")}
                      </label>
                      <input
                        id={`key-${desc.id}`}
                        type={apiKeyDraft.startsWith("vault:") ? "text" : "password"}
                        value={apiKeyDraft}
                        onChange={(e) => setApiKeyDraft(e.target.value)}
                        placeholder={
                          desc.envKeyName
                            ? t(
                                `Or set ${desc.envKeyName} / vault:<id>`,
                                `Atau atur ${desc.envKeyName} / vault:<id>`,
                              )
                            : "sk-... or vault:<id>"
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                      />
                      {vaultItems.length > 0 && (
                        <select
                          aria-label={t("Use Encrypted Vault Secret", "Pakai Rahasia Encrypted Vault")}
                          value={apiKeyDraft.startsWith("vault:") ? apiKeyDraft : ""}
                          onChange={(e) => {
                            if (e.target.value) setApiKeyDraft(e.target.value);
                          }}
                          className="mt-1.5 w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 focus:border-zinc-500 focus:outline-none"
                        >
                          <option value="">
                            {t(
                              "— Pick secret from Vault (vault:<id>) —",
                              "— Pilih rahasia dari Vault (vault:<id>) —",
                            )}
                          </option>
                          {vaultItems.map((item) => (
                            <option key={item.id} value={`vault:${item.id}`}>
                              vault:{item.id.slice(0, 8)} • {item.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={`url-${desc.id}`}
                        className="mb-1 block text-[11px] font-medium text-slate-400"
                      >
                        {desc.id === "acp"
                          ? t("ACP Command", "Perintah ACP")
                          : t("Base URL (optional)", "Base URL (opsional)")}
                      </label>
                      <input
                        id={`url-${desc.id}`}
                        value={baseUrlDraft}
                        onChange={(e) => setBaseUrlDraft(e.target.value)}
                        placeholder={
                          desc.id === "acp"
                            ? t("e.g. opencode acp", "mis. opencode acp")
                            : (desc.defaultBaseUrl ?? t("Default endpoint", "Endpoint default"))
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`model-${desc.id}`}
                        className="mb-1 block text-[11px] font-medium text-slate-400"
                      >
                        {t("Default Model", "Model Default")}
                      </label>
                      <select
                        id={`model-${desc.id}`}
                        value={defaultModelDraft}
                        onChange={(e) => setDefaultModelDraft(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                      >
                        {models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.id})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-between sm:col-span-3">
                      <span className="text-[11px] text-slate-500">
                        {desc.subscriptionLabel
                          ? t(
                              `Subscription supported: ${desc.subscriptionLabel}`,
                              `Langganan didukung: ${desc.subscriptionLabel}`,
                            )
                          : t("Direct API / Local runtime", "API Langsung / Runtime lokal")}
                      </span>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveCredential(desc.id)}
                        className="sapbot-linear-cta sapbot-press rounded-lg px-3.5 py-1.5 text-xs font-semibold transition disabled:opacity-50"
                      >
                        {saving
                          ? t("Saving...", "Menyimpan...")
                          : t("Save Provider Config", "Simpan Konfigurasi Penyedia")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </MotionDialog>
  );
}
