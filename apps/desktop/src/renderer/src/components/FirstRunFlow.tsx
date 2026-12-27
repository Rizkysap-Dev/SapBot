import {
  type BotShape,
  type CreateAgentInput,
  formatProviderDisplayTitle,
  getProviderCapabilities,
  getProviderDescriptor,
  type HostBridgeInfo,
  type InitOwnerAccountInput,
  type MacNodeMode,
  type PersonalSettings,
  type ProviderAuthFlowState,
  type ProviderAvailability,
  type ProviderConnectionTestResult,
  type ProviderCredentialInput,
  type ProviderCredentialSummary,
  supportsTerminalSubscriptionLogin,
} from "@sapbot/contracts";
import {
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  Monitor,
  Server,
  ShieldCheck,
  Sparkles,
  Upload,
  XCircle,
  Zap,
} from "lucide-react";
import { useRef, useState } from "react";
import { diagnoseRemoteConnectionError } from "../../../shared/pairing-diagnostics.js";
import { providerCheckTarget } from "../../../shared/productivity-helpers.js";
import { useI18n } from "../i18n.js";
import { BotAvatar, BotShapeAndColorPicker } from "./BotAvatar.js";
import { BrandIcon } from "./BrandIcon.js";
import { ExpandablePromptEditor } from "./ExpandablePromptEditor.js";
import { K3Checkbox } from "./K3Primitives.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";
import { ProviderAuthFlowCard } from "./ProviderAuthFlowCard.js";
import { ProviderModelPicker } from "./ProviderModelPicker.js";
import { SapBotMark } from "./SapBotMark.js";
import { K3SegmentControl, K3StatusDot } from "./ui/HorizonPrimitives";

export interface FirstRunFlowProps {
  platform: string;
  hasAgents?: boolean;
  bridgeInfo?: HostBridgeInfo | null;
  personalSettings: PersonalSettings;
  providers: ProviderAvailability[];
  credentials: ProviderCredentialSummary[];
  initialProviderId: string;
  initialModel: string;
  hiddenModels?: string[];
  onRefreshProviders: (forceRefresh?: boolean) => Promise<void>;
  onSaveCredential: (input: ProviderCredentialInput) => Promise<void>;
  onInstallCli?: (providerId: string) => Promise<{ ok: boolean; message: string }>;
  onSignInProvider: (
    providerId: string,
    mode?: "browser" | "terminal",
  ) => Promise<{ ok: boolean; message: string; flow?: ProviderAuthFlowState }>;
  onInitOwnerAccount?: (input: InitOwnerAccountInput, adminPin?: string) => Promise<void>;
  onSetBridgeAdminPin?: (pin: string, ownerPassword?: string, currentPin?: string) => Promise<void>;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  onApplyDefaultModel: (providerId: string, model: string) => Promise<void>;
  onCreateAgent?: (input: CreateAgentInput) => Promise<void>;
  onOpenBundleImport?: () => void;
  onEnableComputerUse: (enabled: boolean) => Promise<void>;
  onServerConnected?: () => Promise<void>;
}

type StepKind = "choose" | "plan" | "vps" | "vps-security" | "computer" | "agent";
type PathKind = "free" | "plan" | "vps";
type FirstAgentMode = "create" | "skip" | "import";

const LANGUAGE_CHOICES: Array<{ code: PersonalSettings["language"]; label: string }> = [
  { code: "id", label: "Bahasa Indonesia" },
  { code: "en", label: "English" },
];

export function FirstRunFlow({
  platform,
  hasAgents = false,
  bridgeInfo,
  personalSettings,
  providers,
  credentials,
  initialProviderId,
  initialModel,
  hiddenModels,
  onRefreshProviders,
  onSaveCredential,
  onInstallCli,
  onSignInProvider,
  onInitOwnerAccount,
  onSetBridgeAdminPin,
  onUpdatePersonal,
  onApplyDefaultModel,
  onCreateAgent,
  onOpenBundleImport,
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
  const apiKeyFormRef = useRef<HTMLFormElement | null>(null);
  const [skipProviderWarning, setSkipProviderWarning] = useState(false);
  const [firstBotPermissionMode, setFirstBotPermissionMode] = useState<"workspace-only" | "full-access">(
    "workspace-only",
  );
  const [statusMessage, setStatusMessage] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);
  const providerRevision = useRef(0);
  const [testingProvider, setTestingProvider] = useState(false);
  const [providerTestResult, setProviderTestResult] = useState<ProviderConnectionTestResult | null>(null);
  const [computerUseConsent, setComputerUseConsent] = useState(true);
  const [finishing, setFinishing] = useState(false);

  // First bot setup state (when server has 0 agents yet)
  const [firstAgentMode, setFirstAgentMode] = useState<FirstAgentMode>("create");
  const [agentNameDraft, setAgentNameDraft] = useState("");
  const [agentRoleDraft, setAgentRoleDraft] = useState("");
  const [agentPromptDraft, setAgentPromptDraft] = useState("");

  // Remote VPS + Hybrid Host Node onboarding state
  const [vpsAuthMode, setVpsAuthMode] = useState<"credentials" | "token">("credentials");
  const [vpsName, setVpsName] = useState("");
  const [vpsUrl, setVpsUrl] = useState("");
  const [vpsUsername, setVpsUsername] = useState("");
  const [vpsPassword, setVpsPassword] = useState("");
  const [vpsPairingToken, setVpsPairingToken] = useState("");
  const [vpsToken, setVpsToken] = useState("");
  const [vpsAdminPin, setVpsAdminPin] = useState("");
  const [vpsMacNodeMode, setVpsMacNodeMode] = useState<MacNodeMode>("scoped");
  const [vpsError, setVpsError] = useState<string | null>(null);
  const [vpsConnectedProfileId, setVpsConnectedProfileId] = useState<string | null>(null);
  const [vpsConnectionSig, setVpsConnectionSig] = useState<string | null>(null);

  // Fresh VPS security setup (Owner Account + Admin PIN) before Step 3
  const [vpsNeedsOwnerSetup, setVpsNeedsOwnerSetup] = useState(false);
  const [vpsNeedsPinSetup, setVpsNeedsPinSetup] = useState(false);
  const [secOwnerUsername, setSecOwnerUsername] = useState("owner");
  const [secOwnerPassword, setSecOwnerPassword] = useState("");
  const [secAdminPin, setSecAdminPin] = useState("");
  const [secAdminPinConfirm, setSecAdminPinConfirm] = useState("");
  const [secExistingOwnerPassword, setSecExistingOwnerPassword] = useState("");
  const [secSkipping, setSecSkipping] = useState(false);

  // Inline provider OAuth & CLI install state on Step 3
  const [activeAuthFlow, setActiveAuthFlow] = useState<ProviderAuthFlowState | null>(null);
  const [installingCliId, setInstallingCliId] = useState<string | null>(null);

  const showVpsSecurityStep =
    path === "vps" && (vpsNeedsOwnerSetup || vpsNeedsPinSetup || step === "vps-security");
  const baseSteps: StepKind[] =
    path === "vps"
      ? showVpsSecurityStep
        ? ["choose", "vps", "vps-security", "plan"]
        : ["choose", "vps", "plan"]
      : path === "plan"
        ? isMac
          ? ["choose", "plan", "computer"]
          : ["choose", "plan"]
        : isMac
          ? ["choose", "computer"]
          : ["choose"];
  const steps: StepKind[] = hasAgents ? baseSteps : [...baseSteps, "agent"];
  const stepIndex = Math.max(0, steps.indexOf(step));
  const isLastStep = stepIndex === steps.length - 1;

  const connectedProviders = providers.filter((p) => p.configured || p.available);

  const hostWordEn = isMac ? "Mac" : "Computer";
  const hostWordId = isMac ? "Mac" : "Komputer";

  const currentVpsSig = JSON.stringify({
    vpsAuthMode,
    vpsUrl: vpsUrl.trim(),
    vpsUsername: vpsUsername.trim(),
    vpsPassword,
    vpsPairingToken: vpsPairingToken.trim(),
    vpsToken: vpsToken.trim(),
    vpsAdminPin: vpsAdminPin.trim(),
    vpsMacNodeMode,
  });

  const connectVpsStep = async (): Promise<{ connected: boolean; needsSecurity: boolean }> => {
    setVpsError(null);
    setStatusMessage(null);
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

    if (vpsConnectedProfileId && vpsConnectionSig === currentVpsSig) {
      return { connected: true, needsSecurity: vpsNeedsOwnerSetup || vpsNeedsPinSetup };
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
        pairingToken: vpsPairingToken.trim() || undefined,
        adminPin: vpsAdminPin.trim() || undefined,
        activate: false,
      });
      if (credResult.pendingApproval) {
        setVpsError(
          t(
            "Connection request sent and awaiting Owner approval on the VPS. Approve this device from an already signed-in client, then click Continue again.",
            "Permintaan koneksi terkirim dan menunggu persetujuan Owner di VPS. Setujui perangkat ini dari klien yang sudah masuk, lalu klik Lanjutkan lagi.",
          ),
        );
        return { connected: false, needsSecurity: false };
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
    const connection = await window.sapbot.remote.activateServer(connectedProfileId);
    if (connection.status !== "connected" || connection.activeServerId !== connectedProfileId)
      throw new Error(connection.lastError || t("Server is not connected yet.", "Server belum terhubung."));
    await window.sapbot.remote.updateLocalPersonalSettings({ onboardingCompleted: true }).catch(() => {});
    setVpsConnectedProfileId(connectedProfileId);
    setVpsConnectionSig(currentVpsSig);
    await onServerConnected?.();
    await onRefreshProviders(true);
    setProviderTestResult(null);

    let needsOwner = false;
    let needsPin = false;
    try {
      const latestBridge = (await window.sapbot.getBridgeInfo?.()) ?? bridgeInfo ?? null;
      if (latestBridge) {
        needsOwner = latestBridge.authConfigured === false;
        needsPin = latestBridge.adminPinConfigured === false;
      }
    } catch {
      // Ignore bridge probe failure; user can still continue to provider step
    }
    setVpsNeedsOwnerSetup(needsOwner);
    setVpsNeedsPinSetup(needsPin);
    if (vpsAuthMode === "credentials" && vpsPassword) {
      setSecExistingOwnerPassword(vpsPassword);
    }
    setSecSkipping(false);
    return { connected: true, needsSecurity: needsOwner || needsPin };
  };

  const completeVpsSecurityStep = async (): Promise<boolean> => {
    setVpsError(null);
    setStatusMessage(null);
    if (secSkipping) return true;

    let effectiveOwnerPassword = secExistingOwnerPassword.trim() || undefined;
    if (vpsNeedsOwnerSetup && onInitOwnerAccount) {
      const cleanUser = secOwnerUsername.trim();
      if (cleanUser.length < 2) {
        setVpsError(t("Owner username must be at least 2 characters.", "Username Owner minimal 2 karakter."));
        return false;
      }
      if (secOwnerPassword.length < 8) {
        setVpsError(t("Owner password must be at least 8 characters.", "Password Owner minimal 8 karakter."));
        return false;
      }
      await onInitOwnerAccount({ username: cleanUser, password: secOwnerPassword });
      effectiveOwnerPassword = secOwnerPassword;
      setVpsNeedsOwnerSetup(false);
    }

    if (vpsNeedsPinSetup && onSetBridgeAdminPin) {
      const pin = secAdminPin.trim();
      if (pin.length < 4 || pin.length > 32) {
        setVpsError(t("Admin PIN must be 4 to 32 characters.", "PIN Admin harus 4 sampai 32 karakter."));
        return false;
      }
      if (pin !== secAdminPinConfirm.trim()) {
        setVpsError(t("Admin PIN confirmation does not match.", "Konfirmasi PIN Admin tidak cocok."));
        return false;
      }
      await onSetBridgeAdminPin(pin, effectiveOwnerPassword);
      setVpsNeedsPinSetup(false);
    }

    return true;
  };

  const finishOnboarding = async (skipChanges = false, pathOverride?: PathKind) => {
    const activePath = pathOverride ?? path;
    setFinishing(true);
    setStatusMessage(null);
    setVpsError(null);
    try {
      let effectiveProviderId = selectedProviderId;
      let effectiveModel = selectedModel;

      if (!skipChanges) {
        if (activePath === "free") {
          const localCandidate =
            providers.find((p) => p.id === "ollama" && p.available) ??
            providers.find((p) => p.id === "lmstudio" && p.available);
          if (!localCandidate || !(localCandidate.models[0] || localCandidate.defaultModel))
            throw new Error(
              t(
                "Start Ollama or LM Studio with a local model first.",
                "Jalankan Ollama atau LM Studio dengan model lokal terlebih dahulu.",
              ),
            );
          if (localCandidate) {
            effectiveProviderId = localCandidate.id;
            effectiveModel = localCandidate.models[0] ?? localCandidate.defaultModel ?? "";
            await onApplyDefaultModel(effectiveProviderId, effectiveModel);
          }
        } else if (effectiveProviderId) {
          const prov = providers.find((p) => p.id === effectiveProviderId);
          if (!effectiveModel && prov) {
            effectiveModel = prov.defaultModel ?? prov.models[0] ?? "";
          }
          await onApplyDefaultModel(effectiveProviderId, effectiveModel);
        }

        if (activePath !== "vps" && isMac && computerUseConsent) {
          await onEnableComputerUse(true);
        }

        if (!hasAgents && firstAgentMode === "create" && onCreateAgent) {
          const trimmedName = agentNameDraft.trim();
          if (!trimmedName) {
            setStatusMessage({
              type: "error",
              text: t(
                "Please enter a name for your first bot, or choose 'Skip / Import Bundle'.",
                "Masukkan nama bot pertama Anda, atau pilih 'Lewati / Impor Bundel'.",
              ),
            });
            setFinishing(false);
            return;
          }
          await onCreateAgent({
            name: trimmedName,
            role: agentRoleDraft.trim() || t("Personal AI Assistant", "Asisten AI Pribadi"),
            accent: "emerald",
            avatarShape: defaultBotShape,
            chatColor: botColor,
            providerId: effectiveProviderId || "claude",
            model: effectiveModel || undefined,
            systemPrompt:
              agentPromptDraft.trim() ||
              t(
                "You are a helpful, accurate, and concise personal AI assistant.",
                "Kamu adalah asisten AI pribadi yang akurat, sigap, dan membantu.",
              ),
            permissionMode: firstBotPermissionMode,
          });
        }
      }

      await onUpdatePersonal({
        onboardingCompleted: true,
        language,
        defaultBotShape,
        chatColor: botColor,
      });

      if (!skipChanges && !hasAgents && firstAgentMode === "import") {
        onOpenBundleImport?.();
      }
    } catch (err) {
      setStatusMessage({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : t("Failed to save onboarding settings.", "Gagal menyimpan pengaturan awal."),
      });
      setVpsError(
        err instanceof Error
          ? err.message
          : t("Failed to save onboarding settings.", "Gagal menyimpan pengaturan awal."),
      );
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
        setStatusMessage({
          type: "error",
          text:
            err instanceof Error
              ? err.message
              : t("Failed to update language preference.", "Gagal memperbarui preferensi bahasa."),
        });
        return;
      }
      if (path === "free") {
        const localReady = providers.some(
          (p) => (p.id === "ollama" || p.id === "lmstudio") && p.available && (p.models[0] || p.defaultModel),
        );
        if (!localReady) {
          setStatusMessage({
            type: "error",
            text: t(
              "No running Ollama or LM Studio model detected yet. Start a local model first, or choose AI Plan / API Key.",
              "Belum terdeteksi model Ollama atau LM Studio yang aktif. Jalankan model lokal dulu, atau pilih Paket AI / Kunci API.",
            ),
          });
          return;
        }
      }
    }

    if (step === "plan" && !skipProviderWarning) {
      const selectedProv = providers.find((p) => p.id === selectedProviderId);
      const selectedCred = credentials.find((c) => c.providerId === selectedProviderId);
      const selectedReady = Boolean(
        selectedProv?.configured || selectedProv?.available || selectedCred?.hasApiKey,
      );
      const anyReady = providers.some((p) => {
        const cred = credentials.find((c) => c.providerId === p.id);
        return p.configured || p.available || Boolean(cred?.hasApiKey);
      });
      if (!selectedReady && !anyReady) {
        setStatusMessage({
          type: "error",
          text: t(
            "No AI provider is connected yet. Sign in or add an API key below, or check 'Skip provider for now' to configure it later in Settings.",
            "Belum ada provider AI yang terhubung. Silakan masuk atau isi Kunci API di bawah, atau centang 'Lewati provider dulu' untuk mengatur nanti di Setelan.",
          ),
        });
        return;
      }
    }

    if (step === "vps") {
      setFinishing(true);
      try {
        const result = await connectVpsStep();
        if (!result.connected) return;
        if (result.needsSecurity) {
          setStep("vps-security");
          return;
        }
        setStep("plan");
        return;
      } catch (err) {
        const diag = diagnoseRemoteConnectionError(err);
        const rawMsg =
          err instanceof Error
            ? err.message
            : t("Failed to connect to remote VPS.", "Gagal menghubungkan ke Server VPS.");
        setVpsError(diag ? t(diag.en, diag.id) : rawMsg);
        return;
      } finally {
        setFinishing(false);
      }
    }

    if (step === "vps-security") {
      setFinishing(true);
      try {
        const ok = await completeVpsSecurityStep();
        if (!ok) return;
        setStep("plan");
        return;
      } catch (err) {
        setVpsError(
          err instanceof Error
            ? err.message
            : t("Failed to save VPS security settings.", "Gagal menyimpan keamanan VPS."),
        );
        return;
      } finally {
        setFinishing(false);
      }
    }

    const nextStep = steps[stepIndex + 1];
    if (nextStep) {
      setStep(nextStep);
      return;
    }

    await finishOnboarding();
  };

  const handleSaveInlineKey = async () => {
    if (!apiKeyProviderId || !apiKeyDraft.trim() || testingProvider) return;
    const revision = ++providerRevision.current;
    setStatusMessage(null);
    setProviderTestResult(null);
    try {
      await onSaveCredential({ providerId: apiKeyProviderId, apiKey: apiKeyDraft.trim() });
      await onRefreshProviders(true);
      if (revision !== providerRevision.current) return;
      if (apiKeyProviderId !== selectedProviderId) setSelectedModel("");
      setSelectedProviderId(apiKeyProviderId);
      setStatusMessage({
        type: "success",
        text: t(
          `Saved encrypted API key for ${getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId}. You can now test the connection below.`,
          `Kunci API terenkripsi untuk ${getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId} tersimpan. Anda sekarang bisa menguji koneksi di bawah.`,
        ),
      });
      setApiKeyDraft("");
      setApiKeyProviderId(null);
    } catch (err) {
      setStatusMessage({
        type: "error",
        text: err instanceof Error ? err.message : t("Failed to save API key.", "Gagal menyimpan kunci API."),
      });
    }
  };

  const checkTarget = providerCheckTarget(
    selectedProviderId,
    selectedModel,
    apiKeyDraft.trim() ? apiKeyProviderId : null,
  );
  const handleTestProviderConnection = async () => {
    if (!checkTarget.providerId || testingProvider) return;
    const revision = ++providerRevision.current;
    const target = checkTarget;
    setTestingProvider(true);
    setStatusMessage(null);
    setProviderTestResult(null);
    try {
      if (apiKeyProviderId && apiKeyDraft.trim()) {
        await onSaveCredential({ providerId: apiKeyProviderId, apiKey: apiKeyDraft.trim() });
        if (revision !== providerRevision.current) return;
        setSelectedProviderId(target.providerId);
        setSelectedModel(target.model);
        setApiKeyDraft("");
        setApiKeyProviderId(null);
      }
      const res = await window.sapbot.testProviderConnection(target.providerId, {
        model: target.model || undefined,
        liveTurn: true,
      });
      if (revision !== providerRevision.current) return;
      setProviderTestResult(res);
      await onRefreshProviders(true);
    } catch (err) {
      if (revision !== providerRevision.current) return;
      const message =
        err instanceof Error
          ? err.message
          : t("Failed to test provider connection.", "Gagal menguji koneksi penyedia AI.");
      setProviderTestResult({
        ok: false,
        providerId: target.providerId,
        displayName: getProviderDescriptor(target.providerId)?.displayName ?? target.providerId,
        model: target.model || getProviderDescriptor(target.providerId)?.defaultModel || "",
        configured: false,
        available: false,
        liveChecked: false,
        latencyMs: null,
        detail: message,
      });
    } finally {
      setTestingProvider(false);
    }
  };

  const isUnconfiguredPinError =
    statusMessage?.type === "error" && /admin pin is not configured/i.test(statusMessage.text);

  const statusBanner = statusMessage ? (
    <div
      role={statusMessage.type === "error" ? "alert" : "status"}
      className={`flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-xs ${
        statusMessage.type === "error" ? "k3-badge-danger" : "k3-badge-safe"
      }`}
    >
      <span className="min-w-0 flex-1 break-words">{statusMessage.text}</span>
      {step === "choose" && path === "free" && statusMessage.type === "error" ? (
        <button
          type="button"
          onClick={() => {
            setPath("plan");
            setStatusMessage(null);
          }}
          className="shrink-0 rounded-lg border border-current/35 px-2.5 py-1 text-[11px] font-semibold transition hover:bg-white/10"
        >
          {t("Switch to Cloud AI / API Key", "Ganti ke Cloud AI / Kunci API")}
        </button>
      ) : null}
      {isUnconfiguredPinError && vpsConnectedProfileId ? (
        <button
          type="button"
          onClick={() => {
            setVpsNeedsPinSetup(true);
            setStatusMessage(null);
            setStep("vps-security");
          }}
          className="shrink-0 rounded-lg border border-current/35 px-2.5 py-1 text-[11px] font-semibold transition hover:bg-white/10"
        >
          {t("Set Admin PIN Now →", "Atur PIN Admin Sekarang →")}
        </button>
      ) : null}
    </div>
  ) : null;

  return (
    <MotionDialog
      open={true}
      panelClassName="flex max-h-[90vh] w-full max-w-3xl"
      ariaLabel={t("Welcome to SapBot", "Selamat Datang di SapBot")}
    >
      <div className="k3-pane flex max-h-[90vh] w-full flex-col overflow-hidden rounded-[18px] shadow-2xl">
        {/* Top Onboarding Header */}
        <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-6 py-4">
          <div className="flex items-center gap-3">
            <SapBotMark className="h-8 w-8 text-[var(--k3-text-primary)]" pulse={finishing} />
            <div>
              <h1 className="text-base font-semibold tracking-tight text-[var(--k3-text-primary)]">
                {t("Welcome to SapBot", "Selamat Datang di SapBot")}
              </h1>
              <p className="text-xs text-[var(--k3-text-secondary)]">
                {vpsConnectedProfileId
                  ? t(
                      `Remote VPS Connected · Step ${stepIndex + 1} of ${steps.length}`,
                      `Terhubung ke Server VPS · Langkah ${stepIndex + 1} dari ${steps.length}`,
                    )
                  : t(
                      `Local-first AI workspace on This Computer · Step ${stepIndex + 1} of ${steps.length}`,
                      `Workspace AI lokal di Komputer Ini · Langkah ${stepIndex + 1} dari ${steps.length}`,
                    )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="mr-2 flex items-center gap-1.5">
              {steps.map((s, idx) => (
                <span
                  key={s}
                  className={`h-1.5 rounded-full transition-[width,background-color] duration-200 ease-out ${
                    idx === stepIndex
                      ? "w-6 bg-[#2CE58B]"
                      : idx < stepIndex
                        ? "w-2 bg-[#2CE58B]/50"
                        : "w-2 bg-[var(--k3-border-strong)]"
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => void finishOnboarding(true)}
              disabled={finishing}
              className="k3-cta-secondary sapbot-press px-2.5 py-1 text-xs"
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
                <h2 className="text-lg font-semibold text-[var(--k3-text-primary)]">
                  {t("How would you like to start?", "Bagaimana Anda ingin memulai?")}
                </h2>
                <p className="mt-1 text-xs text-[var(--k3-text-secondary)]">
                  {t(
                    `Choose where to host your workspace. Run it on this ${hostWordEn} or connect to a remote server.`,
                    `Pilih lokasi ruang kerja. Gunakan ${hostWordId} ini atau hubungkan ke server jarak jauh.`,
                  )}
                </p>
              </div>

              {statusBanner}

              <div className="grid gap-3.5 md:grid-cols-3">
                <button
                  type="button"
                  aria-pressed={path === "plan"}
                  onClick={() => setPath("plan")}
                  className={`flex flex-col items-start rounded-[12px] border p-4 text-left transition ${
                    path === "plan"
                      ? "border-[#2CE58B]/60 bg-[#2CE58B]/[0.07]"
                      : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] hover:border-[var(--k3-border-strong)]"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#2CE58B]/25 bg-[#2CE58B]/10 text-[#2CE58B]">
                      <Sparkles className="h-5 w-5" />
                    </span>
                    {path === "plan" && <CheckCircle2 className="h-5 w-5 text-[#2CE58B]" />}
                  </div>
                  <div className="mt-3.5 text-sm font-semibold text-[var(--k3-text-primary)]">
                    {t(`Local ${hostWordEn} • Cloud AI / CLI`, `${hostWordId} Lokal • AI Cloud / CLI`)}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--k3-text-secondary)]">
                    {t(
                      `Your workspace stays on this ${hostWordEn}. Cloud providers process prompts and any attachments sent to them.`,
                      `Ruang kerja tersimpan di ${hostWordId} ini. Penyedia cloud memproses prompt dan lampiran yang dikirim kepadanya.`,
                    )}
                  </p>
                  <div className="mt-auto pt-3 font-mono text-[11px] font-medium text-[#2CE58B]">
                    {t(
                      `${connectedProviders.length} provider${connectedProviders.length === 1 ? "" : "s"} configured or available`,
                      `${connectedProviders.length} penyedia dikonfigurasi atau tersedia`,
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  aria-pressed={path === "free"}
                  onClick={() => setPath("free")}
                  className={`flex flex-col items-start rounded-[12px] border p-4 text-left transition ${
                    path === "free"
                      ? "border-[var(--k3-border-strong)] bg-[var(--k3-bg-elevated)]"
                      : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] hover:border-[var(--k3-border-strong)]"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[var(--k3-text-primary)]">
                      <Cpu className="h-5 w-5" />
                    </span>
                    {path === "free" && <CheckCircle2 className="h-5 w-5 text-[#2CE58B]" />}
                  </div>
                  <div className="mt-3.5 text-sm font-semibold text-[var(--k3-text-primary)]">
                    {t(`Local ${hostWordEn} • Local model`, `${hostWordId} Lokal • Model Gratis`)}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--k3-text-secondary)]">
                    {t(
                      `Run a downloaded model on this ${hostWordEn}. Web tools and connected services may still send data online.`,
                      `Jalankan model yang sudah diunduh di ${hostWordId} ini. Alat web dan layanan terhubung tetap dapat mengirim data ke luar.`,
                    )}
                  </p>
                  <div className="mt-auto pt-3 font-mono text-[11px] font-medium text-[var(--k3-text-secondary)]">
                    {t("Local inference · No subscription", "Model lokal · Tanpa langganan")}
                  </div>
                </button>

                <button
                  type="button"
                  aria-pressed={path === "vps"}
                  onClick={() => setPath("vps")}
                  className={`flex flex-col items-start rounded-[12px] border p-4 text-left transition ${
                    path === "vps"
                      ? "border-[#5E6AD2]/70 bg-[#5E6AD2]/10"
                      : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] hover:border-[var(--k3-border-strong)]"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#5E6AD2]/30 bg-[#5E6AD2]/15 text-[#8A94E8]">
                      <Server className="h-5 w-5" />
                    </span>
                    {path === "vps" && <CheckCircle2 className="h-5 w-5 text-[#8A94E8]" />}
                  </div>
                  <div className="mt-3.5 text-sm font-semibold text-[var(--k3-text-primary)]">
                    {t(
                      `Remote VPS 24/7 + ${isMac ? "Mac" : "Host"} Node`,
                      `Server VPS 24/7 + ${isMac ? "Mac" : "Komputer"} Node`,
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--k3-text-secondary)]">
                    {t(
                      `Connect to your 24/7 Linux VPS (Hostinger/Cloud) and optionally bridge this ${hostWordEn} (Off / Scoped / Full Access).`,
                      `Hubungkan ke VPS Linux 24/7 Anda (Hostinger/Cloud) dengan opsi jembatan Hybrid ${isMac ? "Mac" : "Komputer"} Node (Off / Scoped / Full Access).`,
                    )}
                  </p>
                  <div className="mt-auto pt-3 font-mono text-[11px] font-medium text-[#8A94E8]">
                    {t(
                      `24/7 Cloud + Hybrid ${isMac ? "Mac" : "Host"} Node`,
                      `Cloud 24/7 + Hybrid ${isMac ? "Mac" : "Komputer"} Node`,
                    )}
                  </div>
                </button>
              </div>

              <div className="k3-surface space-y-4 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <label
                      htmlFor="onboarding-language"
                      className="block text-xs font-medium text-[var(--k3-text-primary)]"
                    >
                      {t("Interface Language", "Bahasa Antarmuka")}
                    </label>
                    <p className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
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
                    className="k3-input w-full max-w-[210px] px-3 py-2 text-xs"
                  >
                    {LANGUAGE_CHOICES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="border-t border-[var(--k3-border-subtle)] pt-3">
                  <div className="mb-2 flex items-center gap-2.5">
                    <BotAvatar accent="sky" shape={defaultBotShape} color={botColor} size={28} />
                    <div>
                      <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                        {t("Choose Default Bot Shape & Color", "Pilih Bentuk Default (Bulat) & Warna Bot")}
                      </div>
                      <div className="text-[11px] text-[var(--k3-text-secondary)]">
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
                  <h2 className="text-lg font-semibold text-[var(--k3-text-primary)]">
                    {vpsConnectedProfileId
                      ? t("Connect AI Provider on Your VPS", "Hubungkan Penyedia AI di VPS Anda")
                      : t("Connect your AI provider", "Hubungkan penyedia AI Anda")}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--k3-text-secondary)]">
                    {vpsConnectedProfileId
                      ? t(
                          "Add an API key or sign in on your VPS, select your default model, and test live connectivity before creating your first bot.",
                          "Tambahkan kunci API atau masuk di VPS Anda, pilih model bawaan, lalu uji koneksi langsung sebelum membuat bot pertama.",
                        )
                      : t(
                          "Choose a default model or sign in to one of your subscriptions or API keys.",
                          "Pilih model default atau masuk ke salah satu langganan atau kunci API Anda.",
                        )}
                  </p>
                </div>
                {path !== "vps" && (
                  <button
                    type="button"
                    onClick={() => {
                      setPath("free");
                      setStep(isMac ? "computer" : hasAgents ? "choose" : "agent");
                      if (!isMac && hasAgents) void finishOnboarding(false, "free");
                    }}
                    className="text-xs text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                  >
                    {t("Use free local models instead →", "Gunakan model lokal gratis saja →")}
                  </button>
                )}
              </div>

              {statusBanner}

              <div className="k3-surface p-4">
                <div className="mb-2 text-xs font-medium text-[var(--k3-text-primary)]">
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
                    providerRevision.current++;
                    if (apiKeyProviderId && apiKeyProviderId !== nextProv) {
                      setApiKeyProviderId(null);
                      setApiKeyDraft("");
                    }
                    setSelectedProviderId(nextProv);
                    setSelectedModel(nextModel);
                    setProviderTestResult(null);
                  }}
                />

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--k3-border-subtle)] pt-3">
                  <div className="text-[11px] text-[var(--k3-text-secondary)]">
                    {t(
                      "Verify that this provider and model actually respond before continuing.",
                      "Pastikan penyedia dan model ini benar-benar merespons sebelum melanjutkan.",
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={testingProvider || !checkTarget.providerId}
                    onClick={() => void handleTestProviderConnection()}
                    className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#5E6AD2]/40 bg-[#5E6AD2]/15 px-3 py-1.5 text-xs font-semibold text-[#8A94E8] transition hover:bg-[#5E6AD2]/25 disabled:opacity-50"
                  >
                    {testingProvider ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Zap className="h-3.5 w-3.5" />
                    )}
                    {testingProvider
                      ? t("Testing Connection...", "Menguji Koneksi...")
                      : t("Test AI Connection", "Uji Koneksi AI")}{" "}
                    {getProviderDescriptor(checkTarget.providerId)?.displayName ?? checkTarget.providerId}
                  </button>
                </div>

                {providerTestResult && (
                  <div
                    className={`mt-2.5 flex items-start gap-2 rounded-[10px] border px-3 py-2 text-xs ${
                      providerTestResult.ok
                        ? "border-[#2CE58B]/40 bg-[#2CE58B]/10 text-[#2CE58B]"
                        : "border-[#E5484D]/40 bg-[#E5484D]/10 text-[#E5484D]"
                    }`}
                  >
                    {providerTestResult.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-semibold">
                        {providerTestResult.ok
                          ? t(
                              `Connected (${providerTestResult.displayName}/${providerTestResult.model})${providerTestResult.latencyMs !== null ? ` in ${providerTestResult.latencyMs} ms` : ""}`,
                              `Terhubung (${providerTestResult.displayName}/${providerTestResult.model})${providerTestResult.latencyMs !== null ? ` dalam ${providerTestResult.latencyMs} ms` : ""}`,
                            )
                          : t(
                              `Connection check failed (${providerTestResult.displayName}/${providerTestResult.model})`,
                              `Pemeriksaan koneksi gagal (${providerTestResult.displayName}/${providerTestResult.model})`,
                            )}
                      </div>
                      <div className="break-words text-[11px] opacity-90">{providerTestResult.detail}</div>
                    </div>
                  </div>
                )}
              </div>

              <div className="k3-surface max-h-64 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
                {providers.map((prov) => {
                  const cred = credentials.find((c) => c.providerId === prov.id);
                  const desc = getProviderDescriptor(prov.id);
                  const caps = getProviderCapabilities(prov.id);
                  const isConnected = prov.configured || prov.available || Boolean(cred?.hasApiKey);

                  return (
                    <div
                      key={prov.id}
                      className={`flex items-center justify-between gap-2 p-3 text-xs ${
                        isConnected ? "bg-[#2CE58B]/[0.04]" : "k3-row-hover"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-medium text-[var(--k3-text-primary)]">
                          <K3StatusDot tone={isConnected ? "healthy" : "muted"} />
                          <BrandIcon name={prov.id} size="xs" variant="badge" />
                          <span className="truncate">
                            {formatProviderDisplayTitle(prov.id, prov.displayName)}
                          </span>
                          {isConnected && (
                            <span className="font-mono text-[10px] font-semibold text-[#2CE58B]">
                              {t("Ready", "Siap")}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-[var(--k3-text-secondary)]">
                          {prov.accountLabel || prov.note || desc?.subscriptionLabel || prov.transport}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {desc?.cliBinary && !prov.binaryPath && onInstallCli && (
                          <button
                            type="button"
                            disabled={installingCliId === prov.id}
                            onClick={() => {
                              setStatusMessage(null);
                              setInstallingCliId(prov.id);
                              void onInstallCli(prov.id)
                                .then((res) => {
                                  setStatusMessage({
                                    type: res.ok ? "success" : "error",
                                    text: res.message,
                                  });
                                  void onRefreshProviders(true);
                                })
                                .catch((err) => {
                                  setStatusMessage({
                                    type: "error",
                                    text:
                                      err instanceof Error
                                        ? err.message
                                        : t("Failed to install CLI.", "Gagal memasang CLI."),
                                  });
                                })
                                .finally(() => setInstallingCliId(null));
                            }}
                            className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] disabled:opacity-50"
                          >
                            {installingCliId === prov.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Download className="h-3 w-3" />
                            )}
                            {installingCliId === prov.id
                              ? t("Installing...", "Memasang...")
                              : t("Install CLI", "Pasang CLI")}
                          </button>
                        )}
                        {(caps.headlessAuthSupported || supportsTerminalSubscriptionLogin(prov.id)) && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusMessage(null);
                              void onSignInProvider(prov.id)
                                .then((res) => {
                                  if (res.flow) {
                                    setActiveAuthFlow(res.flow);
                                  }
                                  setStatusMessage({
                                    type: res.ok ? "success" : "error",
                                    text: res.message,
                                  });
                                  void onRefreshProviders(true);
                                })
                                .catch((err) => {
                                  setStatusMessage({
                                    type: "error",
                                    text:
                                      err instanceof Error
                                        ? err.message
                                        : t("Failed to start sign-in.", "Gagal memulai login."),
                                  });
                                });
                            }}
                            className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px]"
                          >
                            <LogIn className="h-3 w-3" />
                            {t("Sign in", "Masuk")}
                          </button>
                        )}
                        {desc?.authType !== "subscription" && desc?.authType !== "local" && (
                          <button
                            type="button"
                            onClick={() => {
                              providerRevision.current++;
                              setProviderTestResult(null);
                              setApiKeyProviderId(prov.id);
                              setApiKeyDraft("");
                              requestAnimationFrame(() => {
                                apiKeyFormRef.current?.scrollIntoView({
                                  behavior: "smooth",
                                  block: "nearest",
                                });
                              });
                            }}
                            className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] hover:border-[#2CE58B]/50"
                          >
                            <KeyRound className="h-3 w-3" />
                            {t("Key", "Kunci")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeAuthFlow && (
                <ProviderAuthFlowCard
                  flow={activeAuthFlow}
                  compact
                  onRefresh={() => void onRefreshProviders(true)}
                  onSubmitted={(updated) => {
                    setActiveAuthFlow(updated ?? null);
                    void onRefreshProviders(true);
                  }}
                  onCancelled={() => setActiveAuthFlow(null)}
                  onDismiss={() => setActiveAuthFlow(null)}
                />
              )}

              {apiKeyProviderId && (
                <form
                  ref={apiKeyFormRef}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveInlineKey();
                  }}
                  className="k3-surface border-[var(--k3-border-strong)] p-3.5"
                >
                  <div className="mb-2 flex items-center justify-between text-xs font-medium text-[var(--k3-text-primary)]">
                    <span>
                      {t("Enter API Key for ", "Masukkan Kunci API untuk ")}
                      {getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        providerRevision.current++;
                        setApiKeyDraft("");
                        setApiKeyProviderId(null);
                      }}
                      className="text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <PasswordInput
                      wrapperClassName="flex-1"
                      value={apiKeyDraft}
                      onChange={(e) => {
                        providerRevision.current++;
                        setProviderTestResult(null);
                        setApiKeyDraft(e.target.value);
                      }}
                      aria-label={t(
                        `API Key for ${getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId}`,
                        `Kunci API untuk ${getProviderDescriptor(apiKeyProviderId)?.displayName ?? apiKeyProviderId}`,
                      )}
                      placeholder="sk-..."
                      className="k3-input w-full px-3 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={testingProvider}
                      className="k3-cta-primary px-3 py-1.5 text-xs transition"
                    >
                      {t("Save Key", "Simpan Kunci")}
                    </button>
                  </div>
                </form>
              )}
              <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-[var(--k3-text-secondary)]">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={skipProviderWarning}
                    onChange={(e) => {
                      setSkipProviderWarning(e.target.checked);
                      if (e.target.checked) setStatusMessage(null);
                    }}
                    className="h-3.5 w-3.5 rounded border-[var(--k3-border-strong)] accent-[#2CE58B]"
                  />
                  <span>
                    {t(
                      "Skip provider for now (I will add API key or CLI later in Settings)",
                      "Lewati provider dulu (saya isi Kunci API atau login CLI nanti di Setelan)",
                    )}
                  </span>
                </label>
              </div>
            </div>
          )}

          {step === "vps" && (
            <form
              id="firstrun-step-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!finishing) void handleNext();
              }}
              className="space-y-4"
            >
              <div>
                <h2 className="text-lg font-semibold text-[var(--k3-text-primary)]">
                  {t("Connect to your 24/7 Remote VPS", "Hubungkan ke Server VPS 24/7 Anda")}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--k3-text-secondary)]">
                  {t(
                    `Control your 24/7 Linux VPS directly from this ${hostWordEn} and choose how this ${hostWordEn} participates as a Hybrid ${isMac ? "Mac" : "Host"} Node.`,
                    `Kendalikan VPS Linux 24/7 Anda langsung dari ${hostWordId} ini dan pilih peran ${hostWordId} Anda sebagai Hybrid ${isMac ? "Mac" : "Komputer"} Node.`,
                  )}
                </p>
              </div>

              {vpsError && (
                <div className="rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2 text-xs text-[#E5484D]">
                  {vpsError}
                </div>
              )}

              <div className="k3-surface space-y-3 p-4">
                <div>
                  <K3SegmentControl
                    value={vpsAuthMode}
                    onChange={setVpsAuthMode}
                    options={[
                      {
                        id: "credentials",
                        label: t("Owner Username & Password", "Username & Password Owner"),
                      },
                      { id: "token", label: t("Pairing URL / Bearer Token", "URL Pairing / Token Bearer") },
                    ]}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="onboard-vps-name"
                      className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                    >
                      {t("Server Label (Optional)", "Nama Server (Opsional)")}
                    </label>
                    <input
                      id="onboard-vps-name"
                      type="text"
                      value={vpsName}
                      onChange={(e) => setVpsName(e.target.value)}
                      placeholder="Hostinger VPS 24/7"
                      className="k3-input w-full px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="onboard-vps-url"
                      className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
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
                      placeholder={t("https://bot.example.com", "https://bot.domain-anda.com")}
                      className="k3-input w-full px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                {vpsAuthMode === "credentials" ? (
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label
                          htmlFor="onboard-vps-user"
                          className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                        >
                          {t("Owner Username", "Username Owner")}
                        </label>
                        <input
                          id="onboard-vps-user"
                          type="text"
                          value={vpsUsername}
                          onChange={(e) => setVpsUsername(e.target.value)}
                          placeholder="owner"
                          className="k3-input w-full px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="onboard-vps-pass"
                          className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                        >
                          {t("Owner Password", "Password Owner")}
                        </label>
                        <PasswordInput
                          id="onboard-vps-pass"
                          value={vpsPassword}
                          onChange={(e) => setVpsPassword(e.target.value)}
                          placeholder="••••••••"
                          className="k3-input w-full px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="onboard-vps-pin-cred"
                          className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                        >
                          {t("Admin PIN (Optional)", "PIN Admin (Opsional)")}
                        </label>
                        <PasswordInput
                          id="onboard-vps-pin-cred"
                          value={vpsAdminPin}
                          onChange={(e) => setVpsAdminPin(e.target.value)}
                          placeholder="1234"
                          className="k3-input w-full px-3 py-2 text-xs"
                        />
                      </div>
                    </div>
                    <div>
                      <label
                        htmlFor="onboard-vps-bootstrap-token"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t(
                          "Bootstrap Pairing Token (only required for first-time setup on a brand-new VPS)",
                          "Bootstrap Pairing Token (hanya wajib untuk setup pertama kali di VPS baru)",
                        )}
                      </label>
                      <PasswordInput
                        id="onboard-vps-bootstrap-token"
                        value={vpsPairingToken}
                        onChange={(e) => setVpsPairingToken(e.target.value)}
                        placeholder={t(
                          "Run sapbot-server --print-pairing on VPS (leave blank if Owner account already exists)",
                          "Jalankan sapbot-server --print-pairing di VPS (kosongkan jika akun Owner sudah ada)",
                        )}
                        className="k3-input w-full px-3 py-2 font-mono text-xs"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="onboard-vps-token"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Bearer Token (if not in URL)", "Token Bearer (jika belum di URL)")}
                      </label>
                      <PasswordInput
                        id="onboard-vps-token"
                        value={vpsToken}
                        onChange={(e) => setVpsToken(e.target.value)}
                        placeholder="sapbot_dev_..."
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="onboard-vps-pin-tok"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Admin PIN (Optional)", "PIN Admin (Opsional)")}
                      </label>
                      <PasswordInput
                        id="onboard-vps-pin-tok"
                        value={vpsAdminPin}
                        onChange={(e) => setVpsAdminPin(e.target.value)}
                        placeholder="1234"
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="k3-surface space-y-2.5 p-4">
                <div>
                  <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                    {t(
                      `Choose Hybrid ${isMac ? "Mac" : "Host"} Node Mode for This ${hostWordEn}`,
                      `Pilih Mode Hybrid ${isMac ? "Mac" : "Host"} Node untuk ${hostWordId} Ini`,
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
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
                          `VPS runs 24/7 alone. Zero access to this ${hostWordEn}.`,
                          `VPS jalan 24/7 sendiri. Tidak bisa menyentuh ${hostWordId} ini.`,
                        ),
                      },
                      {
                        mode: "scoped" as const,
                        title: t("Scoped (Selected Folders)", "Scoped (Folder Pilihan)"),
                        desc: t(
                          `VPS can only touch allowed folders on this ${hostWordEn} + Monitor Relay.`,
                          `VPS hanya bisa akses folder pilihan di ${hostWordId} + Relay Layar ke HP.`,
                        ),
                      },
                      {
                        mode: "full-access" as const,
                        title: t("Full Access (Trusted)", "Full Access (Akses Penuh)"),
                        desc: t(
                          `Full ${hostWordEn} execution for authorized bots + Monitor Relay.`,
                          `Akses penuh ${hostWordId} untuk bot yang diizinkan + Relay Layar ke HP.`,
                        ),
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      onClick={() => setVpsMacNodeMode(opt.mode)}
                      className={`rounded-[10px] border p-3 text-left transition ${
                        vpsMacNodeMode === opt.mode
                          ? "border-[#2CE58B]/60 bg-[#2CE58B]/10 text-[var(--k3-text-primary)]"
                          : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)]"
                      }`}
                    >
                      <div className="text-xs font-semibold text-[var(--k3-text-primary)]">{opt.title}</div>
                      <div className="mt-1 text-[11px] leading-snug text-[var(--k3-text-secondary)]">
                        {opt.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </form>
          )}

          {step === "vps-security" && (
            <form
              id="firstrun-step-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!finishing) void handleNext();
              }}
              className="space-y-4"
            >
              <div className="flex items-start gap-3">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[#2CE58B]/30 bg-[#2CE58B]/15 text-[#2CE58B]">
                  <Lock className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-lg font-semibold text-[var(--k3-text-primary)]">
                    {t("Secure Your New VPS", "Amankan VPS Baru Anda")}
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--k3-text-secondary)]">
                    {t(
                      "Lock down your VPS with an Owner login and Remote Admin PIN before connecting AI providers. Your Admin PIN protects API keys, provider logins, Vault secrets, and privileged actions.",
                      "Kunci VPS Anda dengan akun Owner dan PIN Admin sebelum menghubungkan penyedia AI. PIN Admin melindungi Kunci API, login penyedia AI, brankas rahasia, dan aksi sensitif.",
                    )}
                  </p>
                </div>
              </div>

              {vpsError && (
                <div
                  role="alert"
                  className="rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2 text-xs text-[#E5484D]"
                >
                  {vpsError}
                </div>
              )}

              {vpsNeedsOwnerSetup && (
                <div className="k3-surface space-y-3 p-4">
                  <div>
                    <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                      {t("1. Create Owner Account", "1. Buat Akun Owner")}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                      {t(
                        "Used to sign in from Desktop, Mobile, and Hosted Web Console.",
                        "Digunakan untuk masuk dari Desktop, Mobile, dan Konsol Web.",
                      )}
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="onboard-sec-owner-user"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Owner Username", "Username Owner")}
                      </label>
                      <input
                        id="onboard-sec-owner-user"
                        type="text"
                        value={secOwnerUsername}
                        onChange={(e) => setSecOwnerUsername(e.target.value)}
                        placeholder="owner"
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="onboard-sec-owner-pass"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Owner Password (min 8 chars)", "Password Owner (min 8 karakter)")}
                      </label>
                      <PasswordInput
                        id="onboard-sec-owner-pass"
                        value={secOwnerPassword}
                        onChange={(e) => setSecOwnerPassword(e.target.value)}
                        placeholder="••••••••"
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}

              {vpsNeedsPinSetup && (
                <div className="k3-surface space-y-3 p-4">
                  <div>
                    <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                      {vpsNeedsOwnerSetup
                        ? t("2. Set Remote Admin PIN", "2. Atur PIN Admin Server")
                        : t("Set Remote Admin PIN", "Atur PIN Admin Server")}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                      {t(
                        "Required on VPS hosts before saving API keys, installing CLIs, or creating full-access agents.",
                        "Wajib di VPS sebelum menyimpan Kunci API, memasang CLI, atau membuat bot akses penuh.",
                      )}
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="onboard-sec-pin"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Admin PIN (4–32 chars)", "PIN Admin (4–32 karakter)")}
                      </label>
                      <PasswordInput
                        id="onboard-sec-pin"
                        value={secAdminPin}
                        onChange={(e) => setSecAdminPin(e.target.value)}
                        placeholder="••••••"
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="onboard-sec-pin-confirm"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Confirm Admin PIN", "Konfirmasi PIN Admin")}
                      </label>
                      <PasswordInput
                        id="onboard-sec-pin-confirm"
                        value={secAdminPinConfirm}
                        onChange={(e) => setSecAdminPinConfirm(e.target.value)}
                        placeholder="••••••"
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                  {!vpsNeedsOwnerSetup && vpsAuthMode === "credentials" && !secExistingOwnerPassword ? (
                    <div>
                      <label
                        htmlFor="onboard-sec-existing-pw"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Owner Password", "Password Owner")}
                      </label>
                      <PasswordInput
                        id="onboard-sec-existing-pw"
                        value={secExistingOwnerPassword}
                        onChange={(e) => setSecExistingOwnerPassword(e.target.value)}
                        placeholder="••••••••"
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                  ) : null}
                </div>
              )}

              <div className="flex items-center justify-between pt-1 text-[11px] text-[var(--k3-text-secondary)]">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={secSkipping}
                    onChange={(e) => {
                      setSecSkipping(e.target.checked);
                      if (e.target.checked) setVpsError(null);
                    }}
                    className="h-3.5 w-3.5 rounded border-[var(--k3-border-strong)] accent-[#2CE58B]"
                  />
                  <span>
                    {t(
                      "Skip security setup for now (configure later in Server Settings → Security & Access)",
                      "Lewati dulu (atur nanti di Setelan Server → Keamanan & Akses)",
                    )}
                  </span>
                </label>
              </div>
            </form>
          )}

          {step === "computer" && (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] border border-[#A67BFF]/30 bg-[#A67BFF]/15 text-[#A67BFF]">
                  <Monitor className="h-6 w-6" />
                </span>
                <div>
                  <h2 className="text-lg font-semibold text-[var(--k3-text-primary)]">
                    {t("macOS Computer Use Permissions", "Izin Penggunaan Komputer macOS")}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--k3-text-secondary)]">
                    {t(
                      "When you explicitly allow an agent to control apps or capture screenshots via Computer Use, macOS requires Accessibility and Screen Recording permissions.",
                      "Saat Anda mengizinkan agen mengontrol aplikasi atau mengambil tangkapan layar melalui Penggunaan Komputer, macOS memerlukan izin Aksesibilitas dan Perekaman Layar.",
                    )}
                  </p>
                </div>
              </div>

              {statusBanner}

              <div className="k3-surface flex items-center justify-between gap-3 p-4">
                <div>
                  <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                    {t(
                      "Enable Computer Use capability on This Computer",
                      "Aktifkan kemampuan Penggunaan Komputer di Komputer Ini",
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                    {t(
                      "Individual agents still ask or obey their permission mode before desktop control actions run.",
                      "Setiap agen tetap akan meminta izin atau mengikuti mode izinnya sebelum tindakan kontrol desktop berjalan.",
                    )}
                  </div>
                </div>
                <K3Checkbox
                  ariaLabel={t(
                    "Enable Computer Use capability on This Computer",
                    "Aktifkan kemampuan Penggunaan Komputer di Komputer Ini",
                  )}
                  checked={computerUseConsent}
                  onChange={setComputerUseConsent}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="k3-surface p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k3-text-primary)]">
                    <ShieldCheck className="h-4 w-4 text-[#2CE58B]" />
                    <span>{t("Accessibility Control", "Kontrol Aksesibilitas")}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--k3-text-secondary)]">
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
                          setStatusMessage({
                            type: "error",
                            text:
                              err instanceof Error
                                ? err.message
                                : t("Failed to open System Settings.", "Gagal membuka Pengaturan Sistem."),
                          });
                        })
                    }
                    className="k3-cta-secondary mt-3 px-3 py-1.5 text-[11px]"
                  >
                    {t("Open Accessibility Settings", "Buka Pengaturan Aksesibilitas")}
                  </button>
                </div>

                <div className="k3-surface p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k3-text-primary)]">
                    <Monitor className="h-4 w-4 text-[var(--k3-text-secondary)]" />
                    <span>{t("Screen Recording", "Perekaman Layar")}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--k3-text-secondary)]">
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
                          setStatusMessage({
                            type: "error",
                            text:
                              err instanceof Error
                                ? err.message
                                : t("Failed to open System Settings.", "Gagal membuka Pengaturan Sistem."),
                          });
                        })
                    }
                    className="k3-cta-secondary mt-3 px-3 py-1.5 text-[11px]"
                  >
                    {t("Open Screen Recording Settings", "Buka Pengaturan Perekaman Layar")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === "agent" && (
            <form
              id="firstrun-step-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!finishing) void handleNext();
              }}
              className="space-y-4"
            >
              <div className="flex items-start gap-3">
                <BotAvatar accent="emerald" shape={defaultBotShape} color={botColor} size={42} />
                <div>
                  <h2 className="text-lg font-semibold text-[var(--k3-text-primary)]">
                    {t("Create Your First Agent", "Buat Agen Pertama Anda")}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--k3-text-secondary)]">
                    {t(
                      "An agent is an assistant with its own tasks and isolated workspace. Name your first agent below, start with an empty workspace, or import an existing setup bundle.",
                      "Agen adalah asisten yang memiliki tugas dan ruang kerja terisolasi sendiri. Beri nama agen pertama Anda di bawah, mulai dengan ruang kerja kosong, atau impor bundel setup yang sudah ada.",
                    )}
                  </p>
                </div>
              </div>

              {statusBanner}

              <div className="grid gap-2.5 sm:grid-cols-3">
                <button
                  type="button"
                  aria-pressed={firstAgentMode === "create"}
                  onClick={() => setFirstAgentMode("create")}
                  className={`flex flex-col items-start rounded-[12px] border p-3.5 text-left transition ${
                    firstAgentMode === "create"
                      ? "border-[#2CE58B]/60 bg-[#2CE58B]/10"
                      : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] hover:border-[var(--k3-border-strong)]"
                  }`}
                >
                  <Bot className="h-4 w-4 text-[#2CE58B]" />
                  <div className="mt-2 text-xs font-semibold text-[var(--k3-text-primary)]">
                    {t("Create First Agent Now", "Buat Agen Pertama Sekarang")}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                    {t(
                      "Starts safely in workspace-only mode (customizable anytime).",
                      "Mulai aman di mode workspace-only (bisa diubah kapan saja).",
                    )}
                  </div>
                </button>
                <button
                  type="button"
                  aria-pressed={firstAgentMode === "import"}
                  onClick={() => setFirstAgentMode("import")}
                  className={`flex flex-col items-start rounded-[12px] border p-3.5 text-left transition ${
                    firstAgentMode === "import"
                      ? "border-[#5E6AD2]/60 bg-[#5E6AD2]/10"
                      : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] hover:border-[var(--k3-border-strong)]"
                  }`}
                >
                  <Upload className="h-4 w-4 text-[#8A94E8]" />
                  <div className="mt-2 text-xs font-semibold text-[var(--k3-text-primary)]">
                    {t("Import Setup Bundle", "Impor Bundel Setup")}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                    {t("Restore existing bots & settings.", "Pulihkan bot & pengaturan lama.")}
                  </div>
                </button>
                <button
                  type="button"
                  aria-pressed={firstAgentMode === "skip"}
                  onClick={() => setFirstAgentMode("skip")}
                  className={`flex flex-col items-start rounded-[12px] border p-3.5 text-left transition ${
                    firstAgentMode === "skip"
                      ? "border-[var(--k3-border-strong)] bg-[var(--k3-bg-elevated)]"
                      : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] hover:border-[var(--k3-border-strong)]"
                  }`}
                >
                  <Sparkles className="h-4 w-4 text-[var(--k3-text-secondary)]" />
                  <div className="mt-2 text-xs font-semibold text-[var(--k3-text-primary)]">
                    {t("Start Clean (0 Bots)", "Mulai Kosong (0 Bot)")}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--k3-text-secondary)]">
                    {t("Create your bots later in workspace.", "Buat bot nanti dari ruang kerja.")}
                  </div>
                </button>
              </div>

              {firstAgentMode === "create" && (
                <div className="k3-surface space-y-3 p-4">
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-[var(--k3-text-secondary)]">
                      {t("Quick 1-Click Starter Presets", "Preset Cepat 1-Klik")}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        {
                          name: t("Personal Assistant", "Asisten Pribadi"),
                          role: t("Executive & Daily Chief-of-Staff", "Asisten Harian & Produktivitas"),
                          prompt: t(
                            "You are my personal chief-of-staff AI. Keep answers clear, structured, and proactive.",
                            "Kamu adalah asisten pribadi harian saya. Berikan jawaban yang rapi, ringkas, dan proaktif.",
                          ),
                        },
                        {
                          name: t("Coding Engineer", "Engineer Kode"),
                          role: t("Full-Stack Software Engineer", "Software Engineer Full-Stack"),
                          prompt: t(
                            "You are a pragmatic full-stack engineer. Inspect files before editing and always verify changes with tests.",
                            "Kamu adalah software engineer pragmatis. Periksa file sebelum mengedit dan selalu verifikasi dengan pengujian.",
                          ),
                        },
                        {
                          name: t("Research & Content", "Riset & Konten"),
                          role: t("Research & Content Strategist", "Strategis Riset & Konten"),
                          prompt: t(
                            "You are a sharp researcher and content strategist. Always verify facts and present actionable summaries.",
                            "Kamu adalah periset dan strategis konten. Selalu verifikasi fakta dan sajikan ringkasan yang siap pakai.",
                          ),
                        },
                      ].map((preset) => (
                        <button
                          key={preset.name}
                          type="button"
                          onClick={() => {
                            setAgentNameDraft(preset.name);
                            setAgentRoleDraft(preset.role);
                            setAgentPromptDraft(preset.prompt);
                            setStatusMessage(null);
                          }}
                          className="k3-cta-secondary inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium hover:border-[#2CE58B]/50"
                        >
                          <Sparkles className="h-3 w-3 text-[#2CE58B]" />
                          <span>{preset.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="onboard-agent-name"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Bot Name", "Nama Bot")}
                      </label>
                      <input
                        id="onboard-agent-name"
                        type="text"
                        value={agentNameDraft}
                        onChange={(e) => setAgentNameDraft(e.target.value)}
                        placeholder={t("e.g. Research Assistant", "mis. Asisten Utama")}
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="onboard-agent-role"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Role / Specialty (Optional)", "Peran / Keahlian (Opsional)")}
                      </label>
                      <input
                        id="onboard-agent-role"
                        type="text"
                        value={agentRoleDraft}
                        onChange={(e) => setAgentRoleDraft(e.target.value)}
                        placeholder={t("e.g. Coding & Daily Ops", "mis. Pengodean & Asisten Harian")}
                        className="k3-input w-full px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                  <ExpandablePromptEditor
                    id="onboard-agent-prompt"
                    label={t("Short Instructions (Optional)", "Instruksi Singkat (Opsional)")}
                    modalTitle={t("Agent Instructions", "Instruksi Agen")}
                    rows={3}
                    value={agentPromptDraft}
                    onChange={setAgentPromptDraft}
                    submitFormOnModEnter
                    placeholder={t(
                      "You are a helpful, accurate, and concise personal AI assistant.",
                      "Kamu adalah asisten AI pribadi yang akurat, sigap, dan membantu.",
                    )}
                  />
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-[var(--k3-text-secondary)]">
                      {t("Initial Tool Permission Mode", "Mode Izin Alat Awal")}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        aria-pressed={firstBotPermissionMode === "workspace-only"}
                        onClick={() => setFirstBotPermissionMode("workspace-only")}
                        className={`rounded-[9px] border px-3 py-2 text-left text-[11px] transition ${
                          firstBotPermissionMode === "workspace-only"
                            ? "border-[#2CE58B]/60 bg-[#2CE58B]/10 text-[var(--k3-text-primary)]"
                            : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)]"
                        }`}
                      >
                        <div className="font-semibold">
                          {t("Workspace Only (Recommended)", "Khusus Workspace (Disarankan)")}
                        </div>
                        <div className="mt-0.5 text-[10px] opacity-80">
                          {t("Scoped safely to agent files", "Aman terbatas di folder agen")}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-pressed={firstBotPermissionMode === "full-access"}
                        onClick={() => setFirstBotPermissionMode("full-access")}
                        className={`rounded-[9px] border px-3 py-2 text-left text-[11px] transition ${
                          firstBotPermissionMode === "full-access"
                            ? "border-[#F59E0B]/60 bg-[#F59E0B]/10 text-[var(--k3-text-primary)]"
                            : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)]"
                        }`}
                      >
                        <div className="font-semibold">{t("Full Access", "Akses Penuh")}</div>
                        <div className="mt-0.5 text-[10px] opacity-80">
                          {t("Can run commands across host", "Bisa menjalankan perintah di host")}
                        </div>
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-3 py-2 text-[11px] text-[var(--k3-text-secondary)]">
                    <span>
                      {t("Provider & Model:", "Penyedia & Model:")}{" "}
                      <strong className="font-mono text-[var(--k3-text-primary)]">
                        {selectedProviderId || "claude"}
                        {selectedModel ? ` / ${selectedModel}` : ""}
                      </strong>
                    </span>
                    {providerTestResult?.ok && (
                      <span className="inline-flex items-center gap-1 text-[#2CE58B]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t("Verified", "Terverifikasi")}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between border-t border-[var(--k3-border-subtle)] px-6 py-4">
          {stepIndex > 0 ? (
            <button
              type="button"
              onClick={() => setStep(steps[stepIndex - 1] ?? "choose")}
              className="k3-cta-secondary rounded-full px-4 py-2 text-xs"
            >
              {t("Back", "Kembali")}
            </button>
          ) : (
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Re-runnable anytime from Settings → General",
                "Dapat dijalankan ulang kapan saja dari Pengaturan → Umum",
              )}
            </div>
          )}

          {step === "vps" || step === "vps-security" || step === "agent" ? (
            <button
              type="submit"
              form="firstrun-step-form"
              disabled={finishing}
              className="k3-cta-primary sapbot-press inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs shadow-lg shadow-black/25 transition disabled:opacity-50"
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
          ) : (
            <button
              type="button"
              disabled={finishing}
              onClick={() => void handleNext()}
              className="k3-cta-primary sapbot-press inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs shadow-lg shadow-black/25 transition disabled:opacity-50"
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
          )}
        </div>
      </div>
    </MotionDialog>
  );
}
