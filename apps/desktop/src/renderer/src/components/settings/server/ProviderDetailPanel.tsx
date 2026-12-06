import {
  type Agent,
  formatProviderDisplayTitle,
  getProviderCapabilities,
  getProviderDescriptor,
  getProviderModels,
  type ProviderAccount,
  type ProviderAuthFlowState,
  type ProviderAvailability,
  type ProviderConnectionTestResult,
  type ProviderCredentialSummary,
  type ProviderPoolStrategy,
  type ServerSettings,
  supportsCliSignOut,
  supportsTerminalSubscriptionLogin,
  type UsageSummary,
  type VaultItem,
} from "@sapbot/contracts";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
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
import { useEffect, useState } from "react";
import { useI18n } from "../../../i18n";
import {
  buildUsageByAccountMap,
  formatCompactTokens,
  formatUsageCostLabel,
  getAccountPrimaryName,
  getAccountUsageBreakdown,
} from "../../../utils/account-format.js";
import { PasswordInput } from "../../PasswordInput.js";
import { ProviderAuthFlowCard } from "../../ProviderAuthFlowCard.js";

function getLocalizedProviderGuidance(
  providerId: string,
  t: (en: string, id: string) => string,
  fallbackText: string,
): string {
  switch (providerId) {
    case "antigravity":
      return t(
        "Install Antigravity CLI (antigravity) to sign in with Google AI Pro / Ultra via OAuth, or enter GEMINI_API_KEY.",
        "Pasang Antigravity CLI lalu masuk dengan Google (AI Pro / Ultra), atau masukkan GEMINI_API_KEY.",
      );
    case "codex":
      return t(
        "Sign in with your ChatGPT Plus/Pro/Team account via browser OAuth, or enter OPENAI_API_KEY.",
        "Masuk dengan akun ChatGPT Plus / Pro / Team lewat browser, atau masukkan OPENAI_API_KEY.",
      );
    case "claude":
      return t(
        "Sign in with Claude Pro / Max subscription or enter ANTHROPIC_API_KEY.",
        "Masuk dengan langganan Claude Pro / Max atau masukkan ANTHROPIC_API_KEY.",
      );
    case "grok":
      return t(
        "Enter XAI_API_KEY for instant access, or install Grok CLI to sign in with SuperGrok.",
        "Masukkan XAI_API_KEY untuk langsung aktif, atau pasang Grok CLI untuk login SuperGrok.",
      );
    case "opencode":
      return t(
        "Built-in free coding models work immediately with no login. Optionally save OPENCODE_API_KEY for paid models.",
        "Model coding gratis bawaan langsung siap pakai tanpa perlu login. Bisa tambah OPENCODE_API_KEY jika perlu.",
      );
    case "gemini":
      return t(
        "Sign in with your Google account via Gemini CLI or enter GEMINI_API_KEY.",
        "Masuk dengan akun Google lewat Gemini CLI atau masukkan GEMINI_API_KEY.",
      );
    case "mistral":
      return t(
        "Authenticate Mistral Vibe ACP in your browser or enter MISTRAL_API_KEY.",
        "Masuk dengan akun Mistral AI Studio lewat browser atau masukkan MISTRAL_API_KEY.",
      );
    case "cursor":
      return t(
        "Sign in with Cursor Pro / Ultra or add a CURSOR_API_KEY.",
        "Masuk dengan akun Cursor Pro / Ultra atau tambahkan CURSOR_API_KEY.",
      );
    case "copilot":
      return t(
        "Sign in with your GitHub Copilot subscription or enter GITHUB_TOKEN.",
        "Masuk dengan langganan GitHub Copilot atau masukkan GITHUB_TOKEN.",
      );
    case "ollama":
      return t(
        "Connect your local Ollama server (no API key required).",
        "Hubungkan ke server Ollama lokal Anda (tanpa kunci API).",
      );
    case "lmstudio":
      return t(
        "Connect your local LM Studio OpenAI-compatible server (no API key required).",
        "Hubungkan ke server lokal LM Studio (tanpa kunci API).",
      );
    default:
      return fallbackText;
  }
}

const DEVICE_CODE_BACKUP_PROVIDERS = new Set(["codex", "copilot", "hermes", "grok", "kimi", "cline"]);

export interface ProviderDetailPanelProps {
  providerId: string;
  serverSettings?: ServerSettings;
  onUpdateServer?: (patch: Partial<ServerSettings>) => Promise<void>;
  agents?: Agent[];
  availability: ProviderAvailability | undefined;
  credential: ProviderCredentialSummary | undefined;
  vaultItems: VaultItem[];
  isRemoteLinux: boolean;
  accounts: ProviderAccount[];
  usageSummary: UsageSummary | null;
  authFlow: ProviderAuthFlowState | undefined;
  onSetAccounts: (accounts: ProviderAccount[]) => void;
  onSetUsageSummary: (summary: UsageSummary) => void;
  onSetAuthFlow: (providerId: string, flow: ProviderAuthFlowState | null) => void;
  onStartAccountPoll: (providerId: string, baselineCount: number) => void;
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
  onDeleteCustomProvider?: (providerId: string, kind: "openai-compatible" | "acp") => Promise<void>;
  onNotify: (msg: string) => void;
}

export function ProviderDetailPanel({
  providerId,
  serverSettings,
  onUpdateServer,
  agents = [],
  availability,
  credential,
  vaultItems,
  isRemoteLinux,
  accounts,
  usageSummary,
  authFlow,
  onSetAccounts,
  onSetUsageSummary,
  onSetAuthFlow,
  onStartAccountPoll,
  onSaveCredential,
  onInstallCli,
  onRemoveCli,
  onRefreshAutomationData,
  onRefreshProviders,
  onDeleteCustomProvider,
  onNotify,
}: ProviderDetailPanelProps): React.JSX.Element {
  const { t } = useI18n();
  const desc = getProviderDescriptor(providerId);
  const caps = getProviderCapabilities(providerId);

  const supportsOAuth = availability?.headlessAuthSupported ?? caps.headlessAuthSupported;
  const supportsTerminalLogin = supportsTerminalSubscriptionLogin(providerId);
  const supportsSubscriptionSection = supportsOAuth || supportsTerminalLogin;
  const supportsMultiOAuth = availability?.supportsMultiAccountOAuth ?? caps.supportsMultiAccountOAuth;
  const supportsInstall = Boolean(
    desc?.installCommand || availability?.supportsManagedInstall || caps.supportsManagedInstall,
  );
  const needsCliInstallFirst = Boolean(desc?.cliBinary && !availability?.binaryPath);
  const supportsApiKey = Boolean(
    desc?.requiresApiKey ||
      desc?.envKeyName ||
      desc?.authType === "subscription-or-key" ||
      availability?.isCustom,
  );

  const [authTab, setAuthTab] = useState<"subscription" | "api-key">(
    supportsSubscriptionSection ? "subscription" : "api-key",
  );
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [defaultModelDraft, setDefaultModelDraft] = useState("");
  const [newAccountLabel, setNewAccountLabel] = useState("");
  const [busyCli, setBusyCli] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [cliBanner, setCliBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const [testResult, setTestResult] = useState<ProviderConnectionTestResult | null>(null);
  const [confirmKey, setConfirmKey] = useState<string | null>(null);

  useEffect(() => {
    setConfirmKey(null);
    setCliBanner(null);
    setTestResult(null);
    setApiKeyDraft("");
    setNewAccountLabel("");
    setBaseUrlDraft(credential?.baseUrl ?? desc?.defaultBaseUrl ?? availability?.defaultBaseUrl ?? "");
    setDefaultModelDraft(credential?.defaultModel ?? desc?.defaultModel ?? availability?.defaultModel ?? "");
    setAuthTab(supportsSubscriptionSection ? "subscription" : "api-key");
  }, [providerId, supportsSubscriptionSection]);

  const hasExistingOAuth = accounts.some((acc) => acc.authType === "subscription");
  const canAddAnotherOAuth = supportsMultiOAuth || !hasExistingOAuth;

  const startLogin = async (options: {
    mode: "browser" | "terminal";
    preferDeviceCode?: boolean;
    authMethodId?: string;
  }) => {
    setBusyCli(true);
    try {
      const addNew = supportsMultiOAuth && accounts.length > 0;
      const res = await window.sapbot.signInProvider(providerId, {
        mode: options.mode,
        addNewAccount: addNew,
        label: newAccountLabel.trim() || undefined,
        authMethodId: options.authMethodId,
        preferDeviceCode: options.preferDeviceCode,
      });
      if (res.flow) {
        onSetAuthFlow(providerId, res.flow);
      }
      setNewAccountLabel("");
      onNotify(res.message.slice(0, 140));
      await onRefreshAutomationData();
      onStartAccountPoll(providerId, accounts.length);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("Failed to start sign-in.", "Gagal memulai proses login."),
      );
    } finally {
      setBusyCli(false);
    }
  };

  const handleInstallCli = async () => {
    setBusyCli(true);
    setCliBanner(null);
    try {
      const res = await onInstallCli(providerId);
      setCliBanner({ ok: res.ok, text: res.output });
      await onRefreshProviders?.(true);
      if (res.ok && supportsOAuth) {
        setAuthTab("subscription");
      }
      onNotify(
        res.ok
          ? t(
              `${desc?.displayName ?? providerId} CLI installed!`,
              `CLI ${desc?.displayName ?? providerId} berhasil dipasang!`,
            )
          : res.output.slice(0, 140),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("Failed to install CLI.", "Gagal memasang CLI.");
      setCliBanner({ ok: false, text: msg });
      onNotify(msg);
    } finally {
      setBusyCli(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-100">
              {formatProviderDisplayTitle(providerId, availability?.displayName)}
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                availability?.available ? "bg-emerald-500/15 text-emerald-300" : "bg-slate-800 text-slate-400"
              }`}
            >
              {availability?.available ? t("Ready", "Siap") : t("Needs Setup", "Perlu Diatur")}
            </span>
            {desc?.subscriptionLabel && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                <ShieldCheck className="h-3 w-3" />
                {desc.subscriptionLabel}
              </span>
            )}
            {desc?.cliBinary && (
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                  availability?.binaryPath
                    ? "bg-emerald-500/10 text-emerald-300"
                    : "bg-amber-500/15 text-amber-300"
                }`}
              >
                {availability?.binaryPath
                  ? t(`CLI Ready (${desc.cliBinary})`, `CLI Siap (${desc.cliBinary})`)
                  : t(`CLI Missing (${desc.cliBinary})`, `CLI Belum Terpasang (${desc.cliBinary})`)}
              </span>
            )}
            {availability?.isCustom && (
              <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
                {availability.customKind === "acp"
                  ? t("Custom CLI Agent", "Agen CLI Kustom")
                  : t("Custom Endpoint", "Penyedia Kustom")}
              </span>
            )}
          </div>
          <p className="text-[11px] leading-relaxed text-slate-400">
            {getLocalizedProviderGuidance(
              providerId,
              t,
              desc?.signInMessage ?? desc?.description ?? availability?.note ?? "",
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={syncing}
            onClick={async () => {
              setSyncing(true);
              try {
                await window.sapbot.syncProviderAccounts();
                onSetAccounts(await window.sapbot.listProviderAccounts(providerId));
                onSetUsageSummary(await window.sapbot.getUsageSummary(30));
                if (onRefreshProviders) {
                  await onRefreshProviders(true);
                } else {
                  await onRefreshAutomationData();
                }
                onNotify(
                  t("Synced provider status & models.", "Status penyedia & katalog model tersinkron."),
                );
              } catch (err) {
                onNotify(
                  err instanceof Error
                    ? err.message
                    : t("Failed to sync provider.", "Gagal menyinkronkan penyedia."),
                );
              } finally {
                setSyncing(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
            <span>{t("Sync", "Sinkronkan")}</span>
          </button>

          {supportsInstall && (
            <button
              type="button"
              disabled={busyCli}
              onClick={() => void handleInstallCli()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                needsCliInstallFirst
                  ? "bg-amber-500 text-[#090A0C] hover:bg-amber-400"
                  : "border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
              }`}
            >
              <Download className="h-3.5 w-3.5" />
              <span>
                {busyCli
                  ? t("Installing...", "Memasang...")
                  : availability?.binaryPath
                    ? t("Update CLI", "Perbarui CLI")
                    : t("Install CLI", "Pasang CLI")}
              </span>
            </button>
          )}

          {onRemoveCli &&
            supportsInstall &&
            availability?.binaryPath &&
            (confirmKey === `cli-remove:${providerId}` ? (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={busyCli}
                  onClick={async () => {
                    setConfirmKey(null);
                    setBusyCli(true);
                    try {
                      const res = await onRemoveCli(providerId);
                      setCliBanner({ ok: res.ok, text: res.output });
                      await onRefreshProviders?.(true);
                    } catch (err) {
                      setCliBanner({
                        ok: false,
                        text:
                          err instanceof Error
                            ? err.message
                            : t("Failed to remove CLI.", "Gagal menghapus CLI."),
                      });
                    } finally {
                      setBusyCli(false);
                    }
                  }}
                  className="rounded-xl bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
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
                onClick={() => setConfirmKey(`cli-remove:${providerId}`)}
                className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-1.5 text-rose-300 hover:bg-rose-900/50"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ))}

          {availability?.isCustom &&
            availability.customKind &&
            onDeleteCustomProvider &&
            (confirmKey === `custom-del:${providerId}` ? (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmKey(null);
                    const kind = availability?.customKind;
                    if (kind) void onDeleteCustomProvider(providerId, kind);
                  }}
                  className="rounded-xl bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white"
                >
                  {t("Delete?", "Hapus?")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmKey(null)}
                  className="rounded-xl border border-slate-700 px-2 py-1.5 text-xs text-slate-400"
                >
                  {t("Cancel", "Batal")}
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmKey(`custom-del:${providerId}`)}
                className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-900/50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t("Delete", "Hapus")}</span>
              </button>
            ))}
        </div>
      </div>

      {cliBanner && (
        <div
          className={`rounded-xl border px-3 py-2 text-[11px] ${
            cliBanner.ok
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          <div className="break-words font-mono">{cliBanner.text}</div>
        </div>
      )}

      {/* Step 1 focus card when CLI is not yet installed */}
      {needsCliInstallFirst && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-semibold">
                {t(
                  `Step 1: Install ${desc?.displayName ?? providerId} CLI on this host`,
                  `Langkah 1: Pasang CLI ${desc?.displayName ?? providerId} terlebih dahulu`,
                )}
              </div>
              <p className="text-[11px] text-amber-200/80">
                {supportsInstall
                  ? t(
                      "Click Install CLI to download the runtime automatically before connecting an account.",
                      "Klik tombol Pasang CLI di atas agar aplikasi langsung mengunduh runtime-nya sebelum masuk akun.",
                    )
                  : t(
                      "Install the CLI binary on this server, or switch to API Key below if available.",
                      "Pasang binary CLI ini di server, atau gunakan Kunci API di bawah jika tersedia.",
                    )}
              </p>
            </div>
            {supportsInstall && (
              <button
                type="button"
                disabled={busyCli}
                onClick={() => void handleInstallCli()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-amber-400 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {busyCli ? t("Installing...", "Memasang...") : t("Install CLI Now", "Pasang CLI Sekarang")}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* No-auth / free built-in info banner */}
      {caps.noAuthRequired && (
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <span className="font-semibold">{t("No account login required.", "Tidak wajib login akun.")}</span>{" "}
          <span className="text-[11px] text-emerald-200/85">
            {providerId === "opencode"
              ? t(
                  "Free built-in models work right away. Add an API key below only if you use OpenCode Go paid tiers.",
                  "Model gratis bawaan sudah langsung siap dipakai. Kunci API di bawah hanya opsional untuk tier berbayar.",
                )
              : t(
                  "Point this provider to your local server URL and test the connection.",
                  "Pastikan URL server lokal aktif lalu uji koneksi di bawah.",
                )}
          </span>
        </div>
      )}

      {/* Contextual Authentication & Connected Accounts Card */}
      {supportsSubscriptionSection || supportsApiKey || accounts.length > 0 ? (
        <div className="space-y-3 rounded-2xl border border-slate-800/90 bg-slate-950/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-100">
                {accounts.length > 0
                  ? t(`Connected Accounts (${accounts.length})`, `Akun Terhubung (${accounts.length})`)
                  : t("Connection & Credentials", "Koneksi & Kredensial")}
              </div>
              <div className="text-[11px] text-slate-400">
                {supportsMultiOAuth
                  ? (serverSettings?.providerPoolStrategies?.[providerId] ?? "failover") === "round-robin"
                    ? t(
                        "Rotating turns across healthy accounts (agents with a personal pin stay pinned).",
                        "Giliran dibagi rata bergantian ke akun sehat (agen dengan pin pribadi tetap mengikuti pin-nya).",
                      )
                    : t(
                        "Uses Active default first and switches automatically on quota >= 95% or HTTP 429.",
                        "Memakai akun Aktif terlebih dahulu lalu pindah otomatis saat kuota >= 95% atau limit 429.",
                      )
                  : supportsSubscriptionSection
                    ? t(
                        supportsApiKey
                          ? "Connect your subscription account or enter an API key."
                          : "Connect your subscription account via CLI sign-in.",
                        supportsApiKey
                          ? "Masuk dengan akun langganan Anda, atau masukkan Kunci API."
                          : "Masuk dengan akun langganan Anda lewat CLI.",
                      )
                    : t(
                        "Manage your API keys (or Vault secrets) for this provider.",
                        "Atur Kunci API (atau referensi Vault) untuk penyedia ini.",
                      )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onUpdateServer && (supportsMultiOAuth || accounts.length > 1) && (
                <div
                  className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-0.5"
                  title={t("Multi-account rotation strategy", "Strategi pemakaian banyak akun")}
                >
                  {(["failover", "round-robin"] as const).map((strategy: ProviderPoolStrategy) => {
                    const current = serverSettings?.providerPoolStrategies?.[providerId] ?? "failover";
                    const selected = current === strategy;
                    return (
                      <button
                        key={strategy}
                        type="button"
                        onClick={() => {
                          void onUpdateServer({
                            providerPoolStrategies: {
                              ...(serverSettings?.providerPoolStrategies ?? {}),
                              [providerId]: strategy,
                            },
                          });
                          onNotify(
                            strategy === "round-robin"
                              ? t("Switched to Round-Robin account rotation", "Mode Rotasi (Bagi Rata) aktif")
                              : t("Switched to Active + Failover mode", "Mode Failover (Akun Utama) aktif"),
                          );
                        }}
                        className={`rounded-lg px-2 py-1 text-[10.5px] font-medium transition ${
                          selected ? "bg-amber-500/20 text-amber-200" : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {strategy === "failover" ? t("Failover", "Failover") : t("Round-Robin", "Rotasi")}
                      </button>
                    );
                  })}
                </div>
              )}

              {supportsSubscriptionSection && supportsApiKey && (
                <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-0.5">
                  <button
                    type="button"
                    onClick={() => setAuthTab("subscription")}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      authTab === "subscription"
                        ? "bg-sky-500/20 text-sky-200"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {t("Account Login", "Login Akun")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthTab("api-key")}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                      authTab === "api-key"
                        ? "bg-emerald-500/20 text-emerald-200"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {t("API Key", "Kunci API")}
                  </button>
                </div>
              )}
            </div>
          </div>

          {accounts.length > 0 && (
            <div className="space-y-1.5">
              {(() => {
                const usageMap = buildUsageByAccountMap(usageSummary);
                return accounts.map((acc) => {
                  const stats = getAccountUsageBreakdown(acc, usageMap);
                  const primaryEmail = getAccountPrimaryName(acc);
                  const pinnedAgents = agents.filter(
                    (ag) => ag.providerId === providerId && ag.preferredAccountId === acc.id,
                  );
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
                            {acc.authType === "subscription"
                              ? t("OAuth", "OAuth")
                              : t("API Key", "Kunci API")}
                          </span>
                          {pinnedAgents.length > 0 && (
                            <span
                              title={pinnedAgents.map((a) => a.name).join(", ")}
                              className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-medium text-violet-300"
                            >
                              {t("Pinned:", "Dipin:")}{" "}
                              {pinnedAgents.length === 1
                                ? pinnedAgents[0]?.name
                                : `${pinnedAgents.length} ${t("agents", "agen")}`}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pl-4 font-mono text-[10px] text-slate-400">
                          <span>
                            SapBot: {formatCompactTokens(stats.sapbotTokens)} tok ·{" "}
                            {formatUsageCostLabel({
                              providerId,
                              authType: acc.authType,
                              costUsd: stats.sapbotCostUsd,
                              turns: stats.sapbotTurns,
                              t,
                            })}{" "}
                            ({stats.sapbotTurns} {t("turns", "giliran")})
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
                                onSetAccounts(await window.sapbot.listProviderAccounts(providerId));
                                onSetUsageSummary(await window.sapbot.getUsageSummary(30));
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
                                  await window.sapbot.deleteProviderAccount(acc.id);
                                  onNotify(
                                    t(
                                      "Removed from SapBot. The native CLI session was not revoked.",
                                      "Dihapus dari SapBot. Sesi CLI bawaan tidak dicabut.",
                                    ),
                                  );
                                  onSetAccounts(await window.sapbot.listProviderAccounts(providerId));
                                  onSetUsageSummary(await window.sapbot.getUsageSummary(30));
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
                              {t("Remove from SapBot?", "Hapus dari SapBot?")}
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
                              `Remove account ${primaryEmail} from SapBot`,
                              `Hapus akun ${primaryEmail} dari SapBot`,
                            )}
                            title={t(
                              "Remove from SapBot only; native CLI sign-out is separate.",
                              "Hapus dari SapBot saja; logout CLI dilakukan terpisah.",
                            )}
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

          {/* Subscription / Account Login Section (always visible even before CLI install) */}
          {supportsSubscriptionSection && (!supportsApiKey || authTab === "subscription") ? (
            <div className="space-y-2.5">
              {!canAddAnotherOAuth ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-[11px] text-slate-300">
                  {t(
                    "This CLI stores one active OAuth login session per host. Remove the existing session to switch accounts, or add extra API Keys in the API Key tab.",
                    "CLI penyedia ini hanya menyimpan 1 akun OAuth aktif. Hapus sesi yang ada untuk ganti akun, atau gunakan tab Kunci API untuk cadangan.",
                  )}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    {supportsOAuth && supportsMultiOAuth && (
                      <input
                        aria-label={t("Account label (optional)", "Label akun (opsional)")}
                        type="text"
                        value={newAccountLabel}
                        onChange={(e) => setNewAccountLabel(e.target.value)}
                        placeholder={t(
                          "Optional label (e.g. Personal, Account #2)",
                          "Label akun opsional (mis. Pribadi, Akun #2)",
                        )}
                        className="min-w-[180px] flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                      />
                    )}
                    {supportsOAuth && (
                      <button
                        type="button"
                        disabled={busyCli || needsCliInstallFirst}
                        title={
                          needsCliInstallFirst
                            ? t(
                                "Install the CLI first to enable browser login.",
                                "Pasang CLI terlebih dahulu untuk login browser.",
                              )
                            : undefined
                        }
                        onClick={() => void startLogin({ mode: "browser" })}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500/20 px-3.5 py-1.5 text-xs font-semibold text-sky-200 ring-1 ring-sky-500/40 hover:bg-sky-500/30 disabled:opacity-45"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>
                          {hasExistingOAuth
                            ? t("Add Another Account", "+ Tambah Akun Baru")
                            : t("Sign In with Browser", "Hubungkan Akun (Browser)")}
                        </span>
                      </button>
                    )}

                    {needsCliInstallFirst && supportsInstall && (
                      <button
                        type="button"
                        disabled={busyCli}
                        onClick={() => void handleInstallCli()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-amber-400 disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {busyCli ? t("Installing...", "Memasang...") : t("Install CLI", "Pasang CLI")}
                        </span>
                      </button>
                    )}

                    {!isRemoteLinux && desc?.loginCommand && (
                      <button
                        type="button"
                        disabled={busyCli || needsCliInstallFirst}
                        onClick={() => void startLogin({ mode: "terminal" })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-45"
                      >
                        <Terminal className="h-3.5 w-3.5" />
                        <span>{t("Terminal", "Terminal")}</span>
                      </button>
                    )}
                  </div>

                  {needsCliInstallFirst && (
                    <div className="text-[11px] text-amber-200/85">
                      {supportsInstall
                        ? t(
                            `CLI (${desc?.cliBinary}) is not installed on this host yet. Click "Install CLI" first, then sign in with your ${desc?.subscriptionLabel ?? "subscription"} account.`,
                            `CLI (${desc?.cliBinary}) belum terpasang di host ini. Klik "Pasang CLI" terlebih dahulu lalu masuk dengan akun ${desc?.subscriptionLabel ?? "langganan"} Anda.`,
                          )
                        : t(
                            `Install "${desc?.cliBinary}" on this host${desc?.installCommand ? ` (${desc.installCommand})` : ""} to sign in with your ${desc?.subscriptionLabel ?? "subscription"} account.`,
                            `Pasang "${desc?.cliBinary}" di host ini${desc?.installCommand ? ` (${desc.installCommand})` : ""} untuk masuk dengan akun ${desc?.subscriptionLabel ?? "langganan"}.`,
                          )}
                    </div>
                  )}

                  {/* Subtle secondary fallbacks */}
                  <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] text-slate-400">
                    {!needsCliInstallFirst && DEVICE_CODE_BACKUP_PROVIDERS.has(providerId) && (
                      <button
                        type="button"
                        disabled={busyCli}
                        onClick={() => void startLogin({ mode: "browser", preferDeviceCode: true })}
                        className="inline-flex items-center gap-1 underline decoration-slate-600 underline-offset-2 hover:text-slate-200"
                      >
                        <KeyRound className="h-3 w-3" />
                        <span>{t("Alternative: Use device code", "Alternatif: Gunakan kode perangkat")}</span>
                      </button>
                    )}
                    {isRemoteLinux && desc?.loginCommand && (
                      <button
                        type="button"
                        onClick={() => {
                          const cmd =
                            providerId === "codex" ? "codex login --device-auth" : desc?.loginCommand;
                          if (!cmd) return;
                          void navigator.clipboard
                            .writeText(cmd)
                            .then(() => onNotify(t(`Copied command: ${cmd}`, `Perintah disalin: ${cmd}`)))
                            .catch(() => {});
                        }}
                        className="inline-flex items-center gap-1 underline decoration-slate-600 underline-offset-2 hover:text-slate-200"
                      >
                        <Terminal className="h-3 w-3" />
                        <span>{t("Copy SSH command", "Salin perintah SSH")}</span>
                      </button>
                    )}
                  </div>
                </>
              )}

              {(availability?.authMethod === "subscription" || hasExistingOAuth) &&
                supportsCliSignOut(providerId) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {confirmKey === `provider:${providerId}` ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busyCli}
                          onClick={async () => {
                            setConfirmKey(null);
                            setBusyCli(true);
                            try {
                              const res = await window.sapbot.signOutProvider(providerId);
                              onSetAccounts(await window.sapbot.listProviderAccounts(providerId));
                              onSetUsageSummary(await window.sapbot.getUsageSummary(30));
                              onNotify(res.message.slice(0, 120));
                              await onRefreshAutomationData();
                            } catch (err) {
                              onNotify(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to sign out.", "Gagal keluar."),
                              );
                            } finally {
                              setBusyCli(false);
                            }
                          }}
                          className="rounded-xl border border-rose-500/50 bg-rose-600/30 px-2.5 py-1.5 text-xs font-semibold text-rose-200 disabled:opacity-50"
                        >
                          {t("Confirm Sign Out", "Konfirmasi Keluar")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmKey(null)}
                          className="rounded-xl border border-slate-700 px-2 py-1.5 text-xs text-slate-300"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busyCli}
                        onClick={() => setConfirmKey(`provider:${providerId}`)}
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-900/50 disabled:opacity-50"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>{t("Sign Out", "Keluar")}</span>
                      </button>
                    )}
                  </div>
                )}

              {authFlow && (
                <ProviderAuthFlowCard
                  flow={authFlow}
                  onRefresh={() => {
                    void window.sapbot
                      .listProviderAccounts(providerId)
                      .then(onSetAccounts)
                      .catch(() => {});
                    void onRefreshAutomationData();
                  }}
                  onSubmitted={(updated) => {
                    if (updated) onSetAuthFlow(updated.providerId, updated);
                  }}
                  onCancelled={() => onSetAuthFlow(providerId, null)}
                  onDismiss={() => onSetAuthFlow(providerId, null)}
                  onTerminalFallback={isRemoteLinux ? undefined : () => void startLogin({ mode: "terminal" })}
                  onSelectAuthMethod={(authMethodId) => void startLogin({ mode: "browser", authMethodId })}
                />
              )}
            </div>
          ) : supportsApiKey ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label={t("Account label (optional)", "Label akun (opsional)")}
                type="text"
                value={newAccountLabel}
                onChange={(e) => setNewAccountLabel(e.target.value)}
                placeholder={t("Label (optional, e.g. Work Key)", "Label opsional (mis. Kunci Kerja)")}
                className="w-52 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
              />
              <PasswordInput
                wrapperClassName="min-w-[200px] flex-1"
                aria-label={t("API key or Vault reference", "Kunci API atau Vault")}
                masked={!apiKeyDraft.startsWith("vault:")}
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={`${desc?.envKeyName ?? "API_KEY"} (sk-... ${t("or", "atau")} vault:<id>)`}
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
                        providerId,
                        label: newAccountLabel.trim(),
                        authType: "api-key",
                        apiKey: secret,
                        priority: 0,
                        activate: true,
                      });
                      setNewAccountLabel("");
                      setApiKeyDraft("");
                      onSetAccounts(await window.sapbot.listProviderAccounts(providerId));
                      onSetUsageSummary(await window.sapbot.getUsageSummary(30));
                      await onRefreshProviders?.(true);
                      onNotify(t("Added API key account!", "Kunci API ditambahkan ke daftar akun!"));
                    } else {
                      await onSaveCredential({
                        providerId,
                        apiKey: secret,
                        baseUrl: baseUrlDraft.trim() || undefined,
                        defaultModel: defaultModelDraft.trim() || undefined,
                      });
                      setApiKeyDraft("");
                      onSetAccounts(await window.sapbot.listProviderAccounts(providerId));
                      await onRefreshProviders?.(true);
                      onNotify(
                        t(
                          `Saved ${desc?.displayName ?? providerId} API key!`,
                          `Kunci API ${desc?.displayName ?? providerId} tersimpan!`,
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
          ) : null}
        </div>
      ) : null}

      {/* Default Model, Custom Endpoint URL & Test Connection */}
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
            placeholder={desc?.defaultModel ?? availability?.defaultModel ?? "model-id"}
            onChange={(e) => setDefaultModelDraft(e.target.value)}
            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
          />
          <datalist id="sapbot-default-models-list">
            {getProviderModels(providerId, availability?.models, availability?.modelLabels).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.id})
              </option>
            ))}
          </datalist>
        </div>
        {(desc?.supportsCustomBaseUrl ||
          availability?.supportsCustomBaseUrl ||
          desc?.authType === "local") && (
          <div>
            <div className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
              {desc?.authType === "local"
                ? t("Local Server URL", "Alamat Server Lokal")
                : t("Custom Server URL (Optional)", "URL Server Khusus (Opsional)")}
            </div>
            <input
              aria-label={t("Custom Server URL", "URL Server Khusus")}
              type="text"
              value={baseUrlDraft}
              onChange={(e) => setBaseUrlDraft(e.target.value)}
              placeholder={desc?.defaultBaseUrl ?? availability?.defaultBaseUrl ?? "https://api..."}
              className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={testing}
          onClick={async () => {
            setTesting(true);
            setTestResult(null);
            try {
              if (apiKeyDraft.trim() || baseUrlDraft.trim() || defaultModelDraft.trim()) {
                await onSaveCredential({
                  providerId,
                  apiKey: apiKeyDraft.trim() || undefined,
                  baseUrl: baseUrlDraft.trim() || undefined,
                  defaultModel: defaultModelDraft.trim() || undefined,
                });
                if (apiKeyDraft.trim()) setApiKeyDraft("");
              }
              const res = await window.sapbot.testProviderConnection(providerId, {
                model: defaultModelDraft.trim() || undefined,
                liveTurn: true,
              });
              setTestResult(res);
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
                  : t("Failed to test connection.", "Gagal menguji koneksi.");
              setTestResult({
                ok: false,
                providerId,
                displayName: desc?.displayName ?? availability?.displayName ?? providerId,
                model: defaultModelDraft.trim() || desc?.defaultModel || availability?.defaultModel || "",
                configured: Boolean(availability?.configured),
                available: false,
                liveChecked: false,
                latencyMs: null,
                detail: message,
              });
              onNotify(message);
            } finally {
              setTesting(false);
            }
          }}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
          ) : (
            <Zap className="h-3.5 w-3.5 text-sky-400" />
          )}
          {testing ? t("Testing...", "Menguji...") : t("Test Connection", "Uji Koneksi")}
        </button>
        <button
          type="button"
          onClick={async () => {
            try {
              await onSaveCredential({
                providerId,
                apiKey: apiKeyDraft.trim() || undefined,
                baseUrl: baseUrlDraft.trim() || undefined,
                defaultModel: defaultModelDraft.trim() || undefined,
              });
              setApiKeyDraft("");
              onSetAccounts(await window.sapbot.listProviderAccounts(providerId));
              await onRefreshProviders?.(true);
              onNotify(
                t(
                  `Saved ${desc?.displayName ?? providerId} settings!`,
                  `Pengaturan ${desc?.displayName ?? providerId} tersimpan!`,
                ),
              );
            } catch (err) {
              onNotify(
                err instanceof Error
                  ? err.message
                  : t("Failed to save settings.", "Gagal menyimpan pengaturan."),
              );
            }
          }}
          className="sapbot-linear-cta rounded-xl px-4 py-1.5 text-xs font-semibold transition"
        >
          {t("Save Settings", "Simpan Pengaturan")}
        </button>
      </div>

      {testResult && testResult.providerId === providerId && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            testResult.ok
              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-semibold">
              {testResult.ok
                ? t(
                    `${testResult.liveChecked ? "Verified" : "Connected"}: ${testResult.displayName}/${testResult.model}${testResult.latencyMs !== null ? ` in ${testResult.latencyMs} ms` : ""}`,
                    `${testResult.liveChecked ? "Berhasil Diuji" : "Terhubung"}: ${testResult.displayName}/${testResult.model}${testResult.latencyMs !== null ? ` dalam ${testResult.latencyMs} ms` : ""}`,
                  )
                : t(
                    `Test failed (${testResult.displayName}/${testResult.model})`,
                    `Uji koneksi gagal (${testResult.displayName}/${testResult.model})`,
                  )}
            </div>
            <div className="break-words text-[11px] opacity-90">{testResult.detail}</div>
          </div>
        </div>
      )}
    </div>
  );
}
