import {
  type BotShape,
  getProviderDescriptor,
  type MacNodeMode,
  type PersonalSettings,
  type ProviderAvailability,
  type ProviderCredentialInput,
  type ProviderCredentialSummary,
} from "@sapbot/contracts";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  KeyRound,
  LogIn,
  Monitor,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n.js";
import { BotAvatar, BotShapeAndColorPicker } from "./BotAvatar.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { ProviderModelPicker } from "./ProviderModelPicker.js";
import { SapBotMark } from "./SapBotMark.js";

export interface FirstRunFlowProps {
  platform: string;
  personalSettings: PersonalSettings;
  providers: ProviderAvailability[];
  credentials: ProviderCredentialSummary[];
  initialProviderId: string;
  initialModel: string;
  hiddenModels?: string[];
  onRefreshProviders: (forceRefresh?: boolean) => Promise<void>;
  onSaveCredential: (input: ProviderCredentialInput) => Promise<void>;
  onSignInProvider: (
    providerId: string,
    mode?: "browser" | "terminal",
  ) => Promise<{ ok: boolean; message: string }>;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  onApplyDefaultModel: (providerId: string, model: string) => Promise<void>;
  onEnableComputerUse: (enabled: boolean) => Promise<void>;
  onServerConnected?: () => Promise<void>;
}

type StepKind = "choose" | "plan" | "vps" | "computer";
type PathKind = "free" | "plan" | "vps";

const LANGUAGE_CHOICES: Array<{ code: PersonalSettings["language"]; label: string }> = [
  { code: "id", label: "🇮🇩 Bahasa Indonesia" },
  { code: "en", label: "🇺🇸 English" },
];

export function FirstRunFlow({
  platform,
  personalSettings,
  providers,
  credentials,
  initialProviderId,
  initialModel,
  hiddenModels,
  onRefreshProviders,
  onSaveCredential,
  onSignInProvider,
  onUpdatePersonal,
  onApplyDefaultModel,
  onEnableComputerUse,
  onServerConnected,
}: FirstRunFlowProps) {
  const { language: uiLanguage, t } = useI18n();
  const isMac = platform === "darwin";
  const [path, setPath] = useState<PathKind>("plan");
  const [step, setStep] = useState<StepKind>("choose");
  const [language, setLanguage] = useState<PersonalSettings["language"]>(personalSettings.language);
  const [defaultBotShape, setDefaultBotShape] = useState<BotShape>(
    personalSettings.defaultBotShape ?? "bulat",
  );
  const prefersLight =
    personalSettings.appearanceMode === "light" ||
    (personalSettings.appearanceMode === "system" &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: light)").matches);
  const [botColor, setBotColor] = useState<string>(
    personalSettings.chatColor ?? (prefersLight ? "#111216" : "#F8FAFC"),
  );
  const [selectedProviderId, setSelectedProviderId] = useState(initialProviderId || "claude");
  const [selectedModel, setSelectedModel] = useState(initialModel || "");
  const [apiKeyProviderId, setApiKeyProviderId] = useState<string | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [computerUseConsent, setComputerUseConsent] = useState(true);
  const [finishing, setFinishing] = useState(false);

  // Remote VPS + Hybrid Mac Node onboarding state
  const [vpsAuthMode, setVpsAuthMode] = useState<"credentials" | "token">("credentials");
  const [vpsName, setVpsName] = useState("");
  const [vpsUrl, setVpsUrl] = useState("");
  const [vpsUsername, setVpsUsername] = useState("");
  const [vpsPassword, setVpsPassword] = useState("");
  const [vpsToken, setVpsToken] = useState("");
  const [vpsAdminPin, setVpsAdminPin] = useState("");
  const [vpsMacNodeMode, setVpsMacNodeMode] = useState<MacNodeMode>("scoped");
  const [vpsError, setVpsError] = useState<string | null>(null);

  const steps: StepKind[] =
    path === "vps"
      ? ["choose", "vps"]
      : path === "plan"
        ? isMac
          ? ["choose", "plan", "computer"]
          : ["choose", "plan"]
        : isMac
          ? ["choose", "computer"]
          : ["choose"];
  const stepIndex = Math.max(0, steps.indexOf(step));
  const isLastStep = stepIndex === steps.length - 1;

  const connectedProviders = providers.filter((p) => p.configured || p.available);

  const hostWordEn = isMac ? "Mac" : "Computer";
  const hostWordId = isMac ? "Mac" : "Komputer";

  const finishOnboarding = async (skipChanges = false, pathOverride?: PathKind) => {
    const activePath = pathOverride ?? path;
    setFinishing(true);
    setStatusMessage(null);
    setVpsError(null);
    try {
      if (!skipChanges && activePath === "vps") {
        if (!window.sapbot.remote) {
          throw new Error(
            t(
              "Remote VPS manager is unavailable in this environment.",
              "Manajer VPS Remote tidak tersedia di lingkungan ini.",
            ),
          );
        }
        const trimmedUrl = vpsUrl.trim();
        if (!trimmedUrl) {
          throw new Error(
            t("Please enter your VPS URL or Pairing URL.", "Masukkan URL VPS atau URL Pairing Anda."),
          );
        }
        let connectedProfileId: string;
        if (vpsAuthMode === "credentials") {
          if (!vpsUsername.trim() || !vpsPassword) {
            throw new Error(
              t(
                "Please enter your VPS Owner username and password.",
                "Masukkan username dan password Owner VPS Anda.",
              ),
            );
          }
          const credResult = await window.sapbot.remote.connectWithCredentials({
            name: vpsName.trim() || undefined,
            url: trimmedUrl,
            username: vpsUsername.trim(),
            password: vpsPassword,
            adminPin: vpsAdminPin.trim() || undefined,
            activate: false,
          });
          if (credResult.pendingApproval) {
            setVpsError(
              t(
                "Connection request sent and awaiting Owner approval on the VPS. Approve this device from an already signed-in client, then click Finish again.",
                "Permintaan koneksi terkirim dan menunggu persetujuan Owner di VPS. Setujui perangkat ini dari klien yang sudah masuk, lalu klik Selesai lagi.",
              ),
            );
            return;
          }
          connectedProfileId = credResult.profile.id;
        } else {
          const tokenResult = await window.sapbot.remote.connectWithToken({
            name: vpsName.trim() || undefined,
            urlOrPairingUrl: trimmedUrl,
            token: vpsToken.trim() || undefined,
            adminPin: vpsAdminPin.trim() || undefined,
            activate: false,
          });
          connectedProfileId = tokenResult.profile.id;
        }
        await window.sapbot.remote.updateMacNodeConfig({
          mode: vpsMacNodeMode,
          enabled: vpsMacNodeMode !== "off",
        });
        await onUpdatePersonal({
          onboardingCompleted: true,
          language,
          defaultBotShape,
          chatColor: botColor,
        });
        await window.sapbot.remote.activateServer(connectedProfileId);
        await onServerConnected?.();
        return;
      } else if (!skipChanges) {
        if (activePath === "free") {
          const localCandidate =
            providers.find((p) => p.id === "ollama" && p.available) ??
            providers.find((p) => p.id === "lmstudio" && p.available) ??
            providers.find((p) => p.id === "ollama");
          if (localCandidate) {
            await onApplyDefaultModel(
              localCandidate.id,
              localCandidate.models[0] ?? localCandidate.defaultModel ?? "",
            );
          }
        } else if (selectedProviderId) {
          await onApplyDefaultModel(selectedProviderId, selectedModel);
        }
        if (isMac && computerUseConsent) {
          await onEnableComputerUse(true);
        }
      }

      await onUpdatePersonal({
        onboardingCompleted: true,
        language,
        defaultBotShape,
        chatColor: botColor,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t("Failed to save onboarding settings.", "Gagal menyimpan pengaturan awal.");
      setStatusMessage(msg);
      setVpsError(msg);
    } finally {
      setFinishing(false);
    }
  };

  const handleNext = async () => {
    setStatusMessage(null);
    setVpsError(null);
    if (step === "choose") {
      try {
        await onUpdatePersonal({ language });
      } catch (err) {
        setStatusMessage(
          err instanceof Error
            ? err.message
            : t("Failed to update language preference.", "Gagal memperbarui preferensi bahasa."),
        );
        return;
      }
      if (path === "vps") {
        setStep("vps");
        return;
      }
      if (path === "plan") {
        setStep("plan");
        return;
      }
      if (isMac) {
        setStep("computer");
        return;
      }
      await finishOnboarding();
      return;
    }

    if (step === "plan") {
      if (isMac) {
        setStep("computer");
        return;
      }
      await finishOnboarding();
      return;
    }

    await finishOnboarding();
  };

  const handleSaveInlineKey = async () => {
    if (!apiKeyProviderId || !apiKeyDraft.trim()) return;
    setStatusMessage(null);
    try {
      await onSaveCredential({ providerId: apiKeyProviderId, apiKey: apiKeyDraft.trim() });
      await onRefreshProviders(true);
      setSelectedProviderId(apiKeyProviderId);
      setStatusMessage(
        t(
          `Saved encrypted API key for ${getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId}.`,
          `Kunci API terenkripsi untuk ${getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId} tersimpan.`,
        ),
      );
      setApiKeyDraft("");
      setApiKeyProviderId(null);
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : t("Failed to save API key.", "Gagal menyimpan kunci API."),
      );
    }
  };

  return (
    <MotionDialog
      open={true}
      panelClassName="flex max-h-[90vh] w-full max-w-3xl"
      ariaLabel={t("Welcome to SapBot", "Selamat Datang di SapBot")}
    >
      <div className="sapbot-matte-panel flex max-h-[90vh] w-full flex-col overflow-hidden rounded-[24px] border shadow-2xl">
        {/* Top Onboarding Header */}
        <div className="flex items-center justify-between border-b border-slate-800/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <SapBotMark className="h-8 w-8 text-slate-100" pulse={finishing} />
            <div>
              <h1 className="text-base font-semibold tracking-tight text-slate-100">
                {t("Welcome to SapBot", "Selamat Datang di SapBot")}
              </h1>
              <p className="text-xs text-slate-400">
                {t(
                  `Local-first AI workspace on This Computer • Step ${stepIndex + 1} of ${steps.length}`,
                  `Workspace AI lokal di Komputer Ini • Langkah ${stepIndex + 1} dari ${steps.length}`,
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="mr-2 flex items-center gap-1.5">
              {steps.map((s, idx) => (
                <span
                  key={s}
                  className={`h-2 rounded-full transition-[width,background-color] duration-200 ease-out ${
                    idx === stepIndex
                      ? "w-6 bg-emerald-400"
                      : idx < stepIndex
                        ? "w-2 bg-emerald-500/50"
                        : "w-2 bg-slate-700"
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => void finishOnboarding(true)}
              disabled={finishing}
              className="sapbot-press rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              {t("Skip setup", "Lewati penyiapan")}
            </button>
          </div>
        </div>

        {/* Step Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {step === "choose" && (
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-slate-100">
                  {t("How would you like to start?", "Bagaimana Anda ingin memulai?")}
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  {t(
                    `Choose whether to run 100% locally on this ${hostWordEn}, or connect this ${hostWordEn} to your 24/7 Remote VPS (with optional Hybrid ${isMac ? "Mac" : "Host"} Node).`,
                    `Pilih apakah ingin berjalan 100% lokal di ${hostWordId} ini, atau hubungkan ${hostWordId} ini ke Server VPS 24/7 Anda (dengan opsi Hybrid ${isMac ? "Mac" : "Komputer"} Node).`,
                  )}
                </p>
              </div>

              <div className="grid gap-3.5 md:grid-cols-3">
                <button
                  type="button"
                  onClick={() => setPath("plan")}
                  className={`flex flex-col items-start rounded-2xl border p-4 text-left transition ${
                    path === "plan"
                      ? "sapbot-active-chip ring-1 ring-zinc-400/50"
                      : "sapbot-matte-card hover:border-zinc-500"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                      <Sparkles className="h-5 w-5" />
                    </span>
                    {path === "plan" && <CheckCircle2 className="h-5 w-5 text-emerald-400" />}
                  </div>
                  <div className="mt-3.5 text-sm font-semibold text-slate-100">
                    {t(`Local ${hostWordEn} • Cloud AI / CLI`, `${hostWordId} Lokal • Paket AI / CLI`)}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    {t(
                      `Run 100% on this ${hostWordEn} using Claude Code, Codex / ChatGPT, Gemini CLI, Copilot, OpenCode, or API keys.`,
                      `Jalan 100% di ${hostWordId} ini menggunakan Claude Code, Codex / ChatGPT, Gemini CLI, Copilot, OpenCode, atau kunci API.`,
                    )}
                  </p>
                  <div className="sapbot-matte-inset mt-3 rounded-lg border px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                    {t(
                      `${connectedProviders.length} provider${connectedProviders.length === 1 ? "" : "s"} detected ready`,
                      `${connectedProviders.length} penyedia terdeteksi siap`,
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPath("free")}
                  className={`flex flex-col items-start rounded-2xl border p-4 text-left transition ${
                    path === "free"
                      ? "sapbot-active-chip ring-1 ring-zinc-400/50"
                      : "sapbot-matte-card hover:border-zinc-500"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="sapbot-matte-inset inline-flex h-10 w-10 items-center justify-center rounded-xl border text-slate-200">
                      <Cpu className="h-5 w-5" />
                    </span>
                    {path === "free" && <CheckCircle2 className="h-5 w-5 text-emerald-400" />}
                  </div>
                  <div className="mt-3.5 text-sm font-semibold text-slate-100">
                    {t(`Local ${hostWordEn} • Offline Free`, `${hostWordId} Lokal • Model Gratis`)}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    {t(
                      `Zero sign-in required. Run completely offline on Ollama or LM Studio on this ${hostWordEn}.`,
                      `Tanpa login. Berjalan 100% luring dengan Ollama atau LM Studio langsung di ${hostWordId} ini.`,
                    )}
                  </p>
                  <div className="sapbot-matte-inset mt-3 rounded-lg border px-2.5 py-1 text-[11px] font-medium text-slate-300">
                    {t("100% offline • No subscription", "100% luring • Tanpa langganan")}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setPath("vps")}
                  className={`flex flex-col items-start rounded-2xl border p-4 text-left transition ${
                    path === "vps"
                      ? "sapbot-active-chip ring-1 ring-sky-400/60"
                      : "sapbot-matte-card hover:border-zinc-500"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300">
                      <Server className="h-5 w-5" />
                    </span>
                    {path === "vps" && <CheckCircle2 className="h-5 w-5 text-sky-400" />}
                  </div>
                  <div className="mt-3.5 text-sm font-semibold text-slate-100">
                    {t(
                      `Remote VPS 24/7 + ${isMac ? "Mac" : "Host"} Node`,
                      `Server VPS 24/7 + ${isMac ? "Mac" : "Komputer"} Node`,
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    {t(
                      `Connect to your 24/7 Linux VPS (Hostinger/Cloud) and optionally bridge this ${hostWordEn} (Off / Scoped / Full Access).`,
                      `Hubungkan ke VPS Linux 24/7 Anda (Hostinger/Cloud) dengan opsi jembatan Hybrid ${isMac ? "Mac" : "Komputer"} Node (Off / Scoped / Full Access).`,
                    )}
                  </p>
                  <div className="sapbot-matte-inset mt-3 rounded-lg border px-2.5 py-1 text-[11px] font-medium text-sky-300">
                    {t(
                      `24/7 Cloud + Hybrid ${isMac ? "Mac" : "Host"} Node`,
                      `Cloud 24/7 + Hybrid ${isMac ? "Mac" : "Komputer"} Node`,
                    )}
                  </div>
                </button>
              </div>

              <div className="sapbot-matte-card space-y-4 rounded-2xl border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <label htmlFor="onboarding-language" className="block text-xs font-medium text-slate-200">
                      {t("Interface Language", "Bahasa Antarmuka")}
                    </label>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {t(
                        "You can change this anytime in Settings → Appearance.",
                        "Anda dapat mengubahnya kapan saja di Pengaturan → Tampilan.",
                      )}
                    </p>
                  </div>
                  <select
                    id="onboarding-language"
                    value={language}
                    onChange={(e) => {
                      const next = e.target.value as PersonalSettings["language"];
                      setLanguage(next);
                      void onUpdatePersonal({ language: next });
                    }}
                    className="w-full max-w-[210px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                  >
                    {LANGUAGE_CHOICES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="border-t border-slate-800/80 pt-3">
                  <div className="mb-2 flex items-center gap-2.5">
                    <BotAvatar accent="sky" shape={defaultBotShape} color={botColor} size={28} />
                    <div>
                      <div className="text-xs font-semibold text-slate-100">
                        {t("Choose Default Bot Shape & Color", "Pilih Bentuk Default (Bulat) & Warna Bot")}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {t(
                          "Round is default; mix white, near-black, blue, or vibrant styles anytime.",
                          "Bulat adalah default; bebas ubah ke bentuk & warna lain kapan saja.",
                        )}
                      </div>
                    </div>
                  </div>
                  <BotShapeAndColorPicker
                    compact
                    language={uiLanguage}
                    shape={defaultBotShape}
                    color={botColor}
                    onChangeShape={setDefaultBotShape}
                    onChangeColor={setBotColor}
                  />
                </div>
              </div>
            </div>
          )}

          {step === "plan" && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-semibold text-slate-100">
                    {t("Connect your AI provider", "Hubungkan penyedia AI Anda")}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {t(
                      "Choose a default model or sign in to one of your subscriptions or API keys.",
                      "Pilih model default atau masuk ke salah satu langganan atau kunci API Anda.",
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPath("free");
                    setStep(isMac ? "computer" : "choose");
                    if (!isMac) void finishOnboarding(false, "free");
                  }}
                  className="text-xs text-slate-400 hover:text-slate-200"
                >
                  {t("Use free local models instead →", "Gunakan model lokal gratis saja →")}
                </button>
              </div>

              {statusMessage && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  {statusMessage}
                </div>
              )}

              <div className="sapbot-matte-card rounded-2xl border p-4">
                <div className="mb-2 text-xs font-medium text-slate-300">
                  {t("Default Assistant Provider & Model", "Penyedia & Model Asisten Default")}
                </div>
                <ProviderModelPicker
                  providerId={selectedProviderId}
                  model={selectedModel}
                  availability={providers}
                  hiddenModels={hiddenModels}
                  variant="form"
                  onRefreshProviders={onRefreshProviders}
                  onSelect={(nextProv, nextModel) => {
                    setSelectedProviderId(nextProv);
                    setSelectedModel(nextModel);
                  }}
                />
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {providers.slice(0, 10).map((prov) => {
                  const cred = credentials.find((c) => c.providerId === prov.id);
                  const isConnected = prov.configured || prov.available || Boolean(cred?.hasApiKey);
                  return (
                    <div
                      key={prov.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border p-3 text-xs ${
                        isConnected ? "border-emerald-500/35 bg-emerald-500/5" : "sapbot-matte-card"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-slate-100">
                          <Terminal className="h-3.5 w-3.5 text-slate-400" />
                          <span className="truncate">{prov.displayName}</span>
                          {isConnected && (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                              {t("Ready", "Siap")}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-400">
                          {prov.accountLabel || prov.note || prov.transport}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {prov.transport !== "openai-api" && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusMessage(null);
                              void onSignInProvider(prov.id)
                                .then((res) => {
                                  setStatusMessage(res.message);
                                  void onRefreshProviders(true);
                                })
                                .catch((err) => {
                                  setStatusMessage(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to start sign-in.", "Gagal memulai login."),
                                  );
                                });
                            }}
                            className="sapbot-matte-pill inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] text-slate-200 hover:border-zinc-500"
                          >
                            <LogIn className="h-3 w-3" />
                            {t("Sign in", "Masuk")}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setApiKeyProviderId(prov.id);
                            setApiKeyDraft("");
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:border-emerald-500/50"
                        >
                          <KeyRound className="h-3 w-3" />
                          {t("Key", "Kunci")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {apiKeyProviderId && (
                <div className="sapbot-matte-card rounded-xl border border-zinc-500/60 p-3.5">
                  <div className="mb-2 flex items-center justify-between text-xs font-medium text-slate-200">
                    <span>
                      {t("Enter API Key for ", "Masukkan Kunci API untuk ")}
                      {getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId}
                    </span>
                    <button
                      type="button"
                      onClick={() => setApiKeyProviderId(null)}
                      className="text-slate-400 hover:text-slate-200"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      aria-label={t(
                        `API Key for ${getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId}`,
                        `Kunci API untuk ${getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId}`,
                      )}
                      placeholder="sk-..."
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveInlineKey()}
                      className="sapbot-linear-cta rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                    >
                      {t("Save Key", "Simpan Kunci")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === "vps" && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-100">
                  {t("Connect to your 24/7 Remote VPS", "Hubungkan ke Server VPS 24/7 Anda")}
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  {t(
                    `Control your 24/7 Linux VPS directly from this ${hostWordEn} and choose how this ${hostWordEn} participates as a Hybrid ${isMac ? "Mac" : "Host"} Node.`,
                    `Kendalikan VPS Linux 24/7 Anda langsung dari ${hostWordId} ini dan pilih peran ${hostWordId} Anda sebagai Hybrid ${isMac ? "Mac" : "Komputer"} Node.`,
                  )}
                </p>
              </div>

              {vpsError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {vpsError}
                </div>
              )}

              <div className="sapbot-matte-card space-y-3 rounded-2xl border p-4">
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setVpsAuthMode("credentials")}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                      vpsAuthMode === "credentials"
                        ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50"
                        : "bg-slate-900/70 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {t("Owner Username & Password", "Username & Password Owner")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setVpsAuthMode("token")}
                    className={`rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                      vpsAuthMode === "token"
                        ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50"
                        : "bg-slate-900/70 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {t("Pairing URL / Bearer Token", "URL Pairing / Token Bearer")}
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="onboard-vps-name"
                      className="mb-1 block text-[11px] font-medium text-slate-300"
                    >
                      {t("Server Label (Optional)", "Nama Server (Opsional)")}
                    </label>
                    <input
                      id="onboard-vps-name"
                      type="text"
                      value={vpsName}
                      onChange={(e) => setVpsName(e.target.value)}
                      placeholder="Hostinger VPS 24/7"
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="onboard-vps-url"
                      className="mb-1 block text-[11px] font-medium text-slate-300"
                    >
                      {vpsAuthMode === "credentials"
                        ? t("VPS URL (HTTPS / IP / Tailscale)", "URL VPS (HTTPS / IP / Tailscale)")
                        : t(
                            "VPS URL or Full Pairing URL (#token=...)",
                            "URL VPS atau URL Pairing (#token=...)",
                          )}
                    </label>
                    <input
                      id="onboard-vps-url"
                      type="text"
                      value={vpsUrl}
                      onChange={(e) => setVpsUrl(e.target.value)}
                      placeholder="https://bot.domain-anda.com"
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                    />
                  </div>
                </div>

                {vpsAuthMode === "credentials" ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label
                        htmlFor="onboard-vps-user"
                        className="mb-1 block text-[11px] font-medium text-slate-300"
                      >
                        {t("Owner Username", "Username Owner")}
                      </label>
                      <input
                        id="onboard-vps-user"
                        type="text"
                        value={vpsUsername}
                        onChange={(e) => setVpsUsername(e.target.value)}
                        placeholder="owner"
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="onboard-vps-pass"
                        className="mb-1 block text-[11px] font-medium text-slate-300"
                      >
                        {t("Owner Password", "Password Owner")}
                      </label>
                      <input
                        id="onboard-vps-pass"
                        type="password"
                        value={vpsPassword}
                        onChange={(e) => setVpsPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="onboard-vps-pin-cred"
                        className="mb-1 block text-[11px] font-medium text-slate-300"
                      >
                        {t("Admin PIN (Optional)", "PIN Admin (Opsional)")}
                      </label>
                      <input
                        id="onboard-vps-pin-cred"
                        type="password"
                        value={vpsAdminPin}
                        onChange={(e) => setVpsAdminPin(e.target.value)}
                        placeholder="1234"
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="onboard-vps-token"
                        className="mb-1 block text-[11px] font-medium text-slate-300"
                      >
                        {t("Bearer Token (if not in URL)", "Token Bearer (jika belum di URL)")}
                      </label>
                      <input
                        id="onboard-vps-token"
                        type="password"
                        value={vpsToken}
                        onChange={(e) => setVpsToken(e.target.value)}
                        placeholder="sapbot_dev_..."
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="onboard-vps-pin-tok"
                        className="mb-1 block text-[11px] font-medium text-slate-300"
                      >
                        {t("Admin PIN (Optional)", "PIN Admin (Opsional)")}
                      </label>
                      <input
                        id="onboard-vps-pin-tok"
                        type="password"
                        value={vpsAdminPin}
                        onChange={(e) => setVpsAdminPin(e.target.value)}
                        placeholder="1234"
                        className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="sapbot-matte-card space-y-2.5 rounded-2xl border p-4">
                <div>
                  <div className="text-xs font-semibold text-slate-100">
                    {t(
                      "Choose Hybrid Mac Node Mode for This Mac",
                      "Pilih Mode Hybrid Mac Node untuk Mac Ini",
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {t(
                      "You can change this or trigger the 1-Tap Kill-Switch anytime from the top-left Server Switcher.",
                      "Anda bisa mengubah ini atau menekan 1-Tap Kill-Switch kapan saja dari tombol Server Switcher di kiri atas.",
                    )}
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-3">
                  {(
                    [
                      {
                        mode: "off" as const,
                        title: t("Off (100% Isolated)", "Off (Putus Total)"),
                        desc: t(
                          "VPS runs 24/7 alone. Zero access to this Mac.",
                          "VPS jalan 24/7 sendiri. Tidak bisa menyentuh Mac ini.",
                        ),
                      },
                      {
                        mode: "scoped" as const,
                        title: t("Scoped (Selected Folders)", "Scoped (Folder Pilihan)"),
                        desc: t(
                          "VPS can only touch allowed folders on this Mac + Monitor Relay.",
                          "VPS hanya bisa akses folder pilihan di Mac + Relay Layar ke HP.",
                        ),
                      },
                      {
                        mode: "full-access" as const,
                        title: t("Full Access (Trusted)", "Full Access (Akses Penuh)"),
                        desc: t(
                          "Full Mac execution for authorized bots + Monitor Relay.",
                          "Akses penuh Mac untuk bot yang diizinkan + Relay Layar ke HP.",
                        ),
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      onClick={() => setVpsMacNodeMode(opt.mode)}
                      className={`rounded-xl border p-3 text-left transition ${
                        vpsMacNodeMode === opt.mode
                          ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-100"
                          : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <div className="text-xs font-semibold">{opt.title}</div>
                      <div className="mt-1 text-[11px] leading-snug text-slate-400">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === "computer" && (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-300">
                  <Monitor className="h-6 w-6" />
                </span>
                <div>
                  <h2 className="text-lg font-semibold text-slate-100">
                    {t("macOS Computer Use Permissions", "Izin Penggunaan Komputer macOS")}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    {t(
                      "When you explicitly allow an agent to control apps or capture screenshots via Computer Use, macOS requires Accessibility and Screen Recording permissions.",
                      "Saat Anda mengizinkan agen mengontrol aplikasi atau mengambil tangkapan layar melalui Penggunaan Komputer, macOS memerlukan izin Aksesibilitas dan Perekaman Layar.",
                    )}
                  </p>
                </div>
              </div>

              <label className="sapbot-matte-card flex cursor-pointer items-center justify-between rounded-2xl border p-4">
                <div>
                  <div className="text-xs font-semibold text-slate-100">
                    {t(
                      "Enable Computer Use capability on This Computer",
                      "Aktifkan kemampuan Penggunaan Komputer di Komputer Ini",
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {t(
                      "Individual agents still ask or obey their permission mode before desktop control actions run.",
                      "Setiap agen tetap akan meminta izin atau mengikuti mode izinnya sebelum tindakan kontrol desktop berjalan.",
                    )}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={computerUseConsent}
                  onChange={(e) => setComputerUseConsent(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sapbot-matte-card rounded-2xl border p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" />
                    <span>{t("Accessibility Control", "Kontrol Aksesibilitas")}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t(
                      "Needed for mouse clicks, typing, and window actions.",
                      "Diperlukan untuk klik mouse, pengetikan, dan aksi jendela.",
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void window.sapbot
                        .openExternalUrl(
                          "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
                        )
                        .catch((err) => {
                          setStatusMessage(
                            err instanceof Error
                              ? err.message
                              : t("Failed to open System Settings.", "Gagal membuka Pengaturan Sistem."),
                          );
                        })
                    }
                    className="mt-3 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] text-slate-200 hover:bg-slate-800"
                  >
                    {t("Open Accessibility Settings", "Buka Pengaturan Aksesibilitas")}
                  </button>
                </div>

                <div className="sapbot-matte-card rounded-2xl border p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <Monitor className="h-4 w-4 text-slate-400" />
                    <span>{t("Screen Recording", "Perekaman Layar")}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {t(
                      "Needed for screen capture and Remote Desktop streaming.",
                      "Diperlukan untuk tangkapan layar dan streaming Desktop Jarak Jauh.",
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void window.sapbot
                        .openExternalUrl(
                          "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
                        )
                        .catch((err) => {
                          setStatusMessage(
                            err instanceof Error
                              ? err.message
                              : t("Failed to open System Settings.", "Gagal membuka Pengaturan Sistem."),
                          );
                        })
                    }
                    className="mt-3 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] text-slate-200 hover:bg-slate-800"
                  >
                    {t("Open Screen Recording Settings", "Buka Pengaturan Perekaman Layar")}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between border-t border-slate-800/80 px-6 py-4">
          {stepIndex > 0 ? (
            <button
              type="button"
              onClick={() => setStep(steps[stepIndex - 1] ?? "choose")}
              className="sapbot-matte-pill rounded-full border px-4 py-2 text-xs font-medium text-slate-300 hover:border-zinc-500"
            >
              {t("Back", "Kembali")}
            </button>
          ) : (
            <div className="text-[11px] text-slate-500">
              {t(
                "Re-runnable anytime from Settings → General",
                "Dapat dijalankan ulang kapan saja dari Pengaturan → Umum",
              )}
            </div>
          )}

          <button
            type="button"
            disabled={finishing}
            onClick={() => void handleNext()}
            className="sapbot-linear-cta sapbot-press inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold shadow-lg shadow-black/25 transition disabled:opacity-50"
          >
            {isLastStep ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>{t("Finish & Open SapBot", "Selesai & Buka SapBot")}</span>
              </>
            ) : (
              <>
                <span>{t("Continue", "Lanjutkan")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>
    </MotionDialog>
  );
}
