import {
  type Agent,
  formatModelDisplayName,
  getProviderModels,
  type PersonalSettings,
  type ProviderAvailability,
  type ProviderCredentialSummary,
  type ServerSettings,
  type VaultItem,
  type VoiceStatus,
} from "@sapbot/contracts";
import { ExternalLink, KeyRound, Mic, Play, Plus, ShieldAlert, ShieldCheck, VolumeX } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useI18n } from "../../../i18n";
import { speakWithSafeFallback } from "../../../lib/voice-audio.js";
import { K3Checkbox } from "../../K3Primitives.js";
import { PasswordInput } from "../../PasswordInput.js";
import {
  SettingsCardGroup,
  SettingsSelectRow,
  SettingsSwitchRow,
  SettingsVoiceHealthCard,
  SettingsVoiceMicTestCard,
} from "../SettingsPrimitives.js";

export interface VoiceTabProps {
  personalSettings: PersonalSettings;
  serverSettings: ServerSettings;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  agents: Agent[];
  providers: ProviderAvailability[];
  credentials: ProviderCredentialSummary[];
  vaultItems: VaultItem[];
  onSaveCredential: (input: {
    providerId: string;
    apiKey?: string;
    baseUrl?: string;
    defaultModel?: string;
  }) => Promise<void>;
  onRefreshAutomationData: () => Promise<void>;
  isRemote: boolean;
  platform?: string;
  hostLabelEn: string;
  hostLabelId: string;
  onNotify: (msg: string) => void;
}

type CloudVoiceVendor = "groq" | "elevenlabs" | "gemini" | "openai";

export function VoiceTab({
  personalSettings,
  serverSettings,
  onUpdatePersonal,
  agents,
  providers,
  credentials,
  vaultItems,
  onSaveCredential,
  onRefreshAutomationData,
  isRemote,
  platform,
  hostLabelEn,
  hostLabelId,
  onNotify,
}: VoiceTabProps): React.JSX.Element {
  const { t } = useI18n();
  const [voiceHealthStatus, setVoiceHealthStatus] = useState<VoiceStatus | null>(null);
  const [voiceSttKeyDraft, setVoiceSttKeyDraft] = useState("");
  const [voiceTtsKeyDraft, setVoiceTtsKeyDraft] = useState("");
  const [syncVoiceKeyToProvider, setSyncVoiceKeyToProvider] = useState(false);
  const [savingVoiceKey, setSavingVoiceKey] = useState(false);
  const [voiceWakePhraseDraft, setVoiceWakePhraseDraft] = useState("");
  const [voiceVaultTargetBySlot, setVoiceVaultTargetBySlot] = useState<Record<string, string>>({});
  const [testedTtsEngine, setTestedTtsEngine] = useState<string | null>(null);
  const [lastVoicePreview, setLastVoicePreview] = useState<{
    ok: boolean;
    lang: "id" | "en";
    engine: string;
    requestedEngine?: string;
    voice?: string;
    usedFallback?: boolean;
    fallbackReason?: string | null;
    error?: string | null;
  } | null>(null);

  const coordinatorAgent =
    (personalSettings.voiceCoordinatorAgentId
      ? agents.find((ag) => ag.id === personalSettings.voiceCoordinatorAgentId)
      : null) ??
    agents[0] ??
    null;
  const coordinatorProviderId = coordinatorAgent?.providerId ?? serverSettings.defaultProviderId;
  const coordinatorProvider = providers.find((p) => p.id === coordinatorProviderId);
  const coordinatorProviderName = coordinatorProvider?.displayName ?? coordinatorProviderId;
  const effectiveVoiceProviderId = personalSettings.voiceOverrideProviderId || coordinatorProviderId;
  const activeVoiceProvider = providers.find((p) => p.id === effectiveVoiceProviderId);
  const effectiveVoiceModels = getProviderModels(
    effectiveVoiceProviderId,
    activeVoiceProvider?.models,
    activeVoiceProvider?.modelLabels,
  );
  const defaultEffectiveModelId =
    (!personalSettings.voiceOverrideProviderId ? coordinatorAgent?.model : null) ||
    activeVoiceProvider?.defaultModel ||
    effectiveVoiceModels[0]?.id ||
    "";
  const sortedVoiceProviders = [...providers].sort((a, b) => Number(b.available) - Number(a.available));

  const cloudVendorMeta: Record<
    CloudVoiceVendor,
    {
      name: string;
      vaultLabel: string;
      domain: string;
      placeholder: string;
      portalUrl: string;
      syncProviderCredential?: boolean;
    }
  > = {
    groq: {
      name: "Groq Cloud",
      vaultLabel: "Groq Voice API Key",
      domain: "groq.com",
      placeholder: "gsk_...",
      portalUrl: "https://console.groq.com/keys",
    },
    elevenlabs: {
      name: "ElevenLabs",
      vaultLabel: "ElevenLabs Voice API Key",
      domain: "elevenlabs.io",
      placeholder: "sk_...",
      portalUrl: "https://elevenlabs.io/app/settings/api-keys",
    },
    gemini: {
      name: "Google Gemini",
      vaultLabel: "Gemini Voice API Key",
      domain: "aistudio.google.com",
      placeholder: "AIzaSy...",
      portalUrl: "https://aistudio.google.com/apikey",
      syncProviderCredential: true,
    },
    openai: {
      name: "OpenAI",
      vaultLabel: "OpenAI Voice API Key",
      domain: "openai.com",
      placeholder: "sk-...",
      portalUrl: "https://platform.openai.com/api-keys",
      syncProviderCredential: true,
    },
  };

  const getMatchingVaultItems = (vendor: CloudVoiceVendor) =>
    vaultItems.filter(
      (item) =>
        item.itemType === "api-key" &&
        (item.label.toLowerCase().includes(vendor) || item.domain.toLowerCase().includes(vendor)),
    );

  const resolveDefaultVaultTargetId = (vendor: CloudVoiceVendor): string => {
    const meta = cloudVendorMeta[vendor];
    const matches = getMatchingVaultItems(vendor);
    const exactVoiceItem = matches.find(
      (item) => item.label.trim().toLowerCase() === meta.vaultLabel.trim().toLowerCase(),
    );
    // Default to updating ONLY an exact dedicated Voice item; otherwise create a new Voice-scoped item
    // so unrelated integration keys in Vault are never overwritten accidentally.
    return exactVoiceItem ? exactVoiceItem.id : "__new__";
  };

  const getSelectedVaultTargetId = (slot: "stt" | "tts", vendor: CloudVoiceVendor): string => {
    const key = `${slot}:${vendor}`;
    const chosen = voiceVaultTargetBySlot[key];
    if (chosen === "__new__") return "__new__";
    if (chosen && getMatchingVaultItems(vendor).some((item) => item.id === chosen)) {
      return chosen;
    }
    return resolveDefaultVaultTargetId(vendor);
  };

  const isCloudVendorConfigured = (vendor: CloudVoiceVendor): boolean => {
    const hasVault = vaultItems.some(
      (item) =>
        item.itemType === "api-key" &&
        item.hasSecret &&
        (item.label.toLowerCase().includes(vendor) || item.domain.toLowerCase().includes(vendor)),
    );
    if (hasVault) return true;
    if (vendor === "openai" || vendor === "gemini") {
      const hasCred = credentials.some((c) => c.providerId === vendor && c.hasApiKey);
      const hasProv = providers.some((p) => p.id === vendor && p.configured);
      return hasCred || hasProv;
    }
    return false;
  };

  const handleSaveCloudVoiceKey = async (
    vendor: CloudVoiceVendor,
    rawKey: string,
    clearDraft: () => void,
    targetVaultId: string,
  ) => {
    const trimmed = rawKey.trim();
    if (!trimmed) {
      onNotify(t("Please enter a valid API key first.", "Masukkan Kunci API yang valid terlebih dahulu."));
      return;
    }
    const meta = cloudVendorMeta[vendor];
    setSavingVoiceKey(true);
    try {
      const targetExisting =
        targetVaultId && targetVaultId !== "__new__"
          ? getMatchingVaultItems(vendor).find((item) => item.id === targetVaultId)
          : undefined;
      if (targetExisting) {
        await window.sapbot.updateVaultItem({
          id: targetExisting.id,
          secret: trimmed,
          itemType: "api-key",
        });
      } else {
        await window.sapbot.createVaultItem({
          label: meta.vaultLabel,
          itemType: "api-key",
          domain: meta.domain,
          username: "",
          secret: trimmed,
          notes: `Configured from Voice & Speech Settings (${meta.name})`,
        });
      }
      if (meta.syncProviderCredential && syncVoiceKeyToProvider) {
        await onSaveCredential({
          providerId: vendor,
          apiKey: trimmed,
        });
      }
      await onRefreshAutomationData();
      clearDraft();
      setSyncVoiceKeyToProvider(false);
      if (vendor === "elevenlabs") {
        setTestedTtsEngine(null);
      }
      const targetName = targetExisting ? targetExisting.label : meta.vaultLabel;
      onNotify(
        t(
          `${meta.name} API key saved to Vault item "${targetName}". Run a voice test to verify live connectivity.`,
          `Kunci API ${meta.name} disimpan ke item Vault "${targetName}". Jalankan uji suara untuk memverifikasi koneksi.`,
        ),
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("Failed to save API key.", "Gagal menyimpan Kunci API."),
      );
    } finally {
      setSavingVoiceKey(false);
    }
  };

  const sttCloudVendor: CloudVoiceVendor | null =
    personalSettings.dictationModel === "groq-whisper-large-v3-turbo"
      ? "groq"
      : personalSettings.dictationModel === "elevenlabs-scribe"
        ? "elevenlabs"
        : personalSettings.dictationModel === "gemini-audio"
          ? "gemini"
          : personalSettings.dictationModel === "openai-whisper"
            ? "openai"
            : null;

  const defaultWakePhrases = ["hai sap", "hey sap", "halo sap", "hi sap"];
  const currentPhrases =
    personalSettings.voiceWakePhrases && personalSettings.voiceWakePhrases.length > 0
      ? personalSettings.voiceWakePhrases
      : defaultWakePhrases;
  const handleAddPhrase = () => {
    const normalized = voiceWakePhraseDraft.trim().toLowerCase().slice(0, 60);
    if (!normalized) return;
    if (currentPhrases.some((p) => p.toLowerCase() === normalized)) {
      setVoiceWakePhraseDraft("");
      return;
    }
    void onUpdatePersonal({
      voiceWakePhrases: [...currentPhrases, normalized],
    });
    setVoiceWakePhraseDraft("");
  };

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t('"Hai Sap" Voice Assistant & AI Thinker', 'Asisten Suara "Hai Sap" & Pemikir AI')}
      >
        <SettingsSwitchRow
          title={t(
            'Enable "Hai Sap" Voice Spotlight Assistant',
            'Aktifkan Asisten Voice Spotlight "Hai Sap"',
          )}
          description={t(
            "Summon a floating macOS Voice HUD with a global shortcut or wake word to coordinate agents, delegate tasks, and call MCP tools.",
            "Munculkan HUD Suara melayang di macOS dengan pintasan global atau panggilan suara untuk mengoordinasikan agen, mendelegasikan tugas, dan memanggil MCP.",
          )}
          checked={personalSettings.voiceAssistantEnabled !== false}
          onChange={(checked) => void onUpdatePersonal({ voiceAssistantEnabled: checked })}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Global Voice Spotlight Shortcut", "Pintasan Global Voice Spotlight")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Press this shortcut anywhere on macOS to toggle the floating Hai Sap Voice HUD.",
                "Tekan pintasan ini dari aplikasi mana pun di macOS untuk membuka/menutup HUD Suara Hai Sap.",
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t("Global Voice Shortcut", "Pintasan Suara Global")}
              value={personalSettings.voiceShortcut || "Alt+Space"}
              onChange={(e) => void onUpdatePersonal({ voiceShortcut: e.target.value })}
              className="k3-input rounded-lg px-2.5 py-1.5 text-xs"
            >
              <option value="Alt+Space">
                {platform === "darwin" ? "Option + Space (Alt+Space)" : "Alt + Space"}
              </option>
              <option value="CommandOrControl+Shift+Space">
                {platform === "darwin" ? "⌘ + Shift + Space" : "Ctrl + Shift + Space"}
              </option>
              <option value="CommandOrControl+Alt+Space">
                {platform === "darwin" ? "⌘ + Option + Space" : "Ctrl + Alt + Space"}
              </option>
              <option value="Control+Space">Control + Space</option>
            </select>
            <button
              type="button"
              onClick={() => {
                void window.sapbot.voiceHudShow("ui");
              }}
              className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-full border-cyan-500/40 px-3.5 py-1.5 text-xs font-semibold hover:border-cyan-500/75"
            >
              <Mic className="h-3.5 w-3.5" />
              <span>{t("Open Voice HUD", "Buka HUD Suara")}</span>
            </button>
          </div>
        </div>
        <SettingsVoiceMicTestCard isId={t("en", "id") === "id"} />
        <SettingsVoiceHealthCard
          isId={t("en", "id") === "id"}
          isRemote={isRemote}
          platform={platform}
          wakeEnabled={Boolean(personalSettings.voiceWakeWordEnabled)}
          voiceEnabled={personalSettings.voiceAssistantEnabled !== false}
          onStatusChange={setVoiceHealthStatus}
        />
        <SettingsSwitchRow
          title={t(
            'Hands-Free Wake Word ("Hai Sap" / "Hey Sap")',
            'Mode Panggilan Hands-Free ("Hai Sap" / "Hey Sap")',
          )}
          description={t(
            'Uses local Web Audio RMS Voice Activity Detection (VAD) so silent room audio is never sent to STT APIs. Say "Hai Sap" or "Hey Sap" to summon the HUD hands-free.',
            'Menggunakan deteksi aktivitas suara (VAD) lokal sehingga suara hening tidak dikirim ke API STT. Ucapkan "Hai Sap" atau "Hey Sap" untuk memanggil HUD tanpa menekan tombol.',
          )}
          checked={Boolean(personalSettings.voiceWakeWordEnabled)}
          onChange={(checked) => void onUpdatePersonal({ voiceWakeWordEnabled: checked })}
        />
        <div className="space-y-2.5 border-t border-[var(--k3-border-subtle)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("Custom Wake Phrases", "Frasa Panggilan Kustom (Wake Phrases)")}
              </div>
              <div className="text-[11px] text-[var(--k3-text-tertiary)]">
                {t(
                  "Customize words that summon the Hai Sap HUD when Standby is active.",
                  "Sesuaikan kata panggilan yang membangunkan HUD Hai Sap saat mode Standby aktif.",
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onUpdatePersonal({ voiceWakePhrases: defaultWakePhrases })}
              className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px] font-medium"
            >
              {t("Reset Defaults", "Reset Bawaan")}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {currentPhrases.map((phrase) => (
              <span
                key={phrase}
                className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-200"
              >
                <span>{phrase}</span>
                {currentPhrases.length > 1 ? (
                  <button
                    type="button"
                    aria-label={t(`Remove ${phrase}`, `Hapus ${phrase}`)}
                    onClick={() => {
                      const next = currentPhrases.filter((p) => p !== phrase);
                      if (next.length > 0) {
                        void onUpdatePersonal({ voiceWakePhrases: next });
                      }
                    }}
                    className="text-cyan-300/70 hover:text-white"
                  >
                    ×
                  </button>
                ) : null}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={voiceWakePhraseDraft}
              onChange={(e) => setVoiceWakePhraseDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddPhrase();
                }
              }}
              placeholder={t('Add wake phrase (e.g. "oi sap")', 'Tambah frasa (mis. "oi sap")')}
              className="k3-input min-w-0 flex-1 rounded-lg px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              disabled={!voiceWakePhraseDraft.trim()}
              onClick={handleAddPhrase}
              className="inline-flex items-center gap-1 rounded-lg bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t("Add", "Tambah")}</span>
            </button>
          </div>
        </div>
        <SettingsSelectRow
          title={t("Coordinator Agent", "Agen Koordinator")}
          description={t(
            "Primary agent that receives Hai Sap voice commands and can delegate tasks to specialist agents or read their recent activity.",
            "Agen utama penerima perintah suara Hai Sap yang dapat mendelegasikan tugas ke agen spesialis lain atau membaca aktivitas terbaru mereka.",
          )}
          value={personalSettings.voiceCoordinatorAgentId ?? ""}
          options={[
            {
              value: "",
              label: t(
                `Default First Agent (${agents[0]?.name ?? "SapBot Assistant"})`,
                `Agen Utama Default (${agents[0]?.name ?? "SapBot Assistant"})`,
              ),
            },
            ...agents.map((ag) => ({
              value: ag.id,
              label: `${ag.name} (${ag.role})`,
            })),
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              voiceCoordinatorAgentId: val ? val : null,
            })
          }
        />
        <SettingsSelectRow
          title={t("AI Thinker Provider Override", "Override Penyedia AI Pemikir")}
          description={t(
            "Optionally override the AI provider used specifically when answering Hai Sap voice turns.",
            "Opsional: gunakan penyedia AI khusus saat memproses dan menjawab perintah suara Hai Sap.",
          )}
          value={personalSettings.voiceOverrideProviderId ?? ""}
          options={[
            {
              value: "",
              label: t(
                `Use Coordinator Agent's Default Provider (${coordinatorProviderName})`,
                `Gunakan Penyedia Bawaan Agen Koordinator (${coordinatorProviderName})`,
              ),
            },
            ...sortedVoiceProviders.map((p) => ({
              value: p.id,
              label: `${p.displayName}${
                p.available
                  ? t(" (Connected)", " (Terhubung)")
                  : t(" (Not configured)", " (Belum dikonfigurasi)")
              }`,
            })),
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              voiceOverrideProviderId: val ? (val as PersonalSettings["voiceOverrideProviderId"]) : null,
              voiceOverrideModel: null,
            })
          }
        />
        <SettingsSelectRow
          title={t("AI Thinker Model Override", "Override Model AI Pemikir")}
          description={t(
            `Select an official model from ${activeVoiceProvider?.displayName ?? effectiveVoiceProviderId} for Hai Sap voice turns, or follow the default model.`,
            `Pilih model resmi dari ${activeVoiceProvider?.displayName ?? effectiveVoiceProviderId} untuk giliran suara Hai Sap, atau ikuti model bawaan.`,
          )}
          value={personalSettings.voiceOverrideModel ?? ""}
          options={[
            {
              value: "",
              label: t(
                `Use Default Model (${
                  defaultEffectiveModelId
                    ? formatModelDisplayName(
                        effectiveVoiceProviderId,
                        defaultEffectiveModelId,
                        activeVoiceProvider?.models,
                        activeVoiceProvider?.modelLabels,
                      )
                    : "Auto"
                })`,
                `Gunakan Model Bawaan (${
                  defaultEffectiveModelId
                    ? formatModelDisplayName(
                        effectiveVoiceProviderId,
                        defaultEffectiveModelId,
                        activeVoiceProvider?.models,
                        activeVoiceProvider?.modelLabels,
                      )
                    : "Otomatis"
                })`,
              ),
            },
            ...effectiveVoiceModels.map((m) => ({
              value: m.id,
              label: m.name,
            })),
            ...(personalSettings.voiceOverrideModel &&
            !effectiveVoiceModels.some((m) => m.id === personalSettings.voiceOverrideModel)
              ? [
                  {
                    value: personalSettings.voiceOverrideModel,
                    label: personalSettings.voiceOverrideModel,
                  },
                ]
              : []),
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              voiceOverrideModel: val ? val : null,
            })
          }
        />
        <SettingsSelectRow
          title={t("Voice Reasoning Depth", "Kedalaman Penalaran Suara (Reasoning Effort)")}
          description={t(
            "Choose fast response or deeper multi-step thinking when Hai Sap answers complex requests.",
            "Pilih respons cepat atau pemikiran mendalam bertahap saat Hai Sap menjawab permintaan kompleks.",
          )}
          value={personalSettings.voiceOverrideReasoningEffort ?? ""}
          options={[
            {
              value: "",
              label: t("Follow Coordinator Agent Default", "Ikuti Bawaan Agen Koordinator"),
            },
            {
              value: "low",
              label: t("Low (Fastest voice latency)", "Rendah (Respons suara tercepat)"),
            },
            { value: "medium", label: t("Medium (Balanced)", "Sedang (Seimbang)") },
            {
              value: "high",
              label: t("High (Deep thinking)", "Tinggi (Berpikir mendalam)"),
            },
            {
              value: "xhigh",
              label: t("Max / X-High (Complex research)", "Maksimal / X-High (Riset kompleks)"),
            },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              voiceOverrideReasoningEffort: val
                ? (val as PersonalSettings["voiceOverrideReasoningEffort"])
                : null,
            })
          }
        />
        <SettingsSwitchRow
          title={t(
            "Auto-speak Voice HUD replies (<spoken> summary)",
            "Otomatis bacakan jawaban di HUD Suara (ringkasan <spoken>)",
          )}
          description={t(
            "Speak the concise natural summary aloud while displaying the full Markdown answer in the HUD.",
            "Ucapkan ringkasan lisan yang natural sambil menampilkan jawaban Markdown lengkap di layar HUD.",
          )}
          checked={personalSettings.voiceAutoSpeak !== false}
          onChange={(checked) => void onUpdatePersonal({ voiceAutoSpeak: checked })}
        />
      </SettingsCardGroup>

      <SettingsCardGroup title={t("Dictation (Speech-to-Text)", "Dikte (Ucapan-ke-Teks)")}>
        <SettingsSelectRow
          title={t("Dictation model", "Model dikte")}
          description={t(
            `Choose high-accuracy local Whisper (100% free & offline on your ${hostLabelEn}) or a cloud speech-to-text API.`,
            `Pilih Whisper lokal berakurasi tinggi (100% gratis & berjalan langsung di ${hostLabelId} Anda) atau API transkripsi cloud.`,
          )}
          value={personalSettings.dictationModel}
          options={[
            {
              value: "whisper-turbo",
              label: t(
                "Whisper Large-v3-Turbo Local (Recommended · Free & High Accuracy ID/EN)",
                "Whisper Large-v3-Turbo Lokal (Disarankan · Gratis & Akurat ID/EN)",
              ),
            },
            {
              value: "whisper-small-local",
              label: t(
                "Whisper Small Local (Lightweight & Fast · Free ID/EN)",
                "Whisper Small Lokal (Ringan & Cepat · Gratis ID/EN)",
              ),
            },
            {
              value: "groq-whisper-large-v3-turbo",
              label: t(
                "Groq Whisper Large v3 Turbo (Cloud · Ultra-Fast)",
                "Groq Whisper Large v3 Turbo (Cloud · Super Cepat)",
              ),
            },
            {
              value: "gemini-audio",
              label: t(
                "Google Gemini Flash Audio (Cloud · Smart Mixed ID/EN)",
                "Google Gemini Flash Audio (Cloud · Pintar Bahasa Campuran)",
              ),
            },
            {
              value: "openai-whisper",
              label: "OpenAI GPT-4o Mini Transcribe (Cloud)",
            },
            {
              value: "elevenlabs-scribe",
              label: "ElevenLabs Scribe v2 (Cloud)",
            },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              dictationModel: val as PersonalSettings["dictationModel"],
            })
          }
        />
        {sttCloudVendor === null ? (
          voiceHealthStatus &&
          !(voiceHealthStatus.whisperServerReady || voiceHealthStatus.whisperCliAvailable) ? (
            <div className="border-t border-[var(--k3-border-subtle)] bg-amber-950/25 px-4 py-3">
              <div className="flex items-start gap-2 text-xs font-medium text-amber-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  {t(
                    `Local Whisper engine is not installed or ready on this ${hostLabelEn} yet. Install whisper-cli / GGML model into ~/.sapbot/models/whisper/ or pick a cloud dictation model above.`,
                    `Mesin Whisper lokal belum terpasang atau belum siap di ${hostLabelId} ini. Pasang whisper-cli / model GGML ke ~/.sapbot/models/whisper/ atau pilih model dikte cloud di atas.`,
                  )}
                </span>
              </div>
            </div>
          ) : (
            <div className="border-t border-[var(--k3-border-subtle)] bg-emerald-950/20 px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  {t(
                    `100% Local & Free on your ${hostLabelEn} — No cloud API key setup required (~/.sapbot/models/whisper/).`,
                    `100% Lokal & Gratis di ${hostLabelId} Anda — Tidak memerlukan setup Kunci API Cloud (~/.sapbot/models/whisper/).`,
                  )}
                </span>
              </div>
            </div>
          )
        ) : (
          (() => {
            const meta = cloudVendorMeta[sttCloudVendor];
            const configured = isCloudVendorConfigured(sttCloudVendor);
            const matchingItems = getMatchingVaultItems(sttCloudVendor);
            const selectedTargetId = getSelectedVaultTargetId("stt", sttCloudVendor);
            return (
              <div className="k3-surface space-y-3 border-t border-[var(--k3-border-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-sky-400" />
                    <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                      {t(
                        `${meta.name} Cloud Dictation Setup`,
                        `Pengaturan Kunci API Dikte Cloud (${meta.name})`,
                      )}
                    </span>
                  </div>
                  {configured ? (
                    <span
                      data-testid="voice-stt-key-status-saved"
                      className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {t("Key Saved (Not Tested Yet)", "Kunci Tersimpan (Belum Diuji)")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {t(
                        "No API Key Yet — Auto-Fallback to Local Whisper",
                        "Belum Ada Kunci API — Otomatis Fallback ke Whisper Lokal",
                      )}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--k3-text-tertiary)]">
                  {configured
                    ? t(
                        `A ${meta.name} API key is stored in Vault. Dictation will verify it live on the next recording (or fall back to local Whisper if unavailable).`,
                        `Kunci API ${meta.name} tersimpan di Brankas. Dikte akan mengujinya langsung saat rekaman berikutnya (atau fallback ke Whisper lokal bila gagal).`,
                      )
                    : t(
                        `Paste your ${meta.name} API key directly here. Until configured, SapBot automatically falls back to local Whisper on your ${hostLabelEn} if installed.`,
                        `Tempel Kunci API ${meta.name} Anda langsung di sini. Sebelum diatur, SapBot otomatis memakai Whisper Lokal di ${hostLabelId} Anda jika tersedia.`,
                      )}
                </p>
                {matchingItems.length > 0 && (
                  <label className="block space-y-1 text-[11px]">
                    <span className="font-medium text-[var(--k3-text-secondary)]">
                      {t(
                        "Vault save target (existing secrets never shown)",
                        "Tujuan simpan di Vault (isi rahasia tidak ditampilkan)",
                      )}
                    </span>
                    <select
                      data-testid="voice-vault-target-stt"
                      value={selectedTargetId}
                      onChange={(e) =>
                        setVoiceVaultTargetBySlot((prev) => ({
                          ...prev,
                          [`stt:${sttCloudVendor}`]: e.target.value,
                        }))
                      }
                      className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                    >
                      <option value="__new__">
                        {t(
                          `Create new Vault item: "${meta.vaultLabel}"`,
                          `Buat item Vault baru: "${meta.vaultLabel}"`,
                        )}
                      </option>
                      {matchingItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {t("Update existing:", "Perbarui item yang ada:")} {item.label}
                          {item.domain ? ` (${item.domain})` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <PasswordInput
                    wrapperClassName="min-w-[220px] flex-1"
                    aria-label={t(`${meta.name} API Key`, `Kunci API ${meta.name}`)}
                    value={voiceSttKeyDraft}
                    onChange={(e) => setVoiceSttKeyDraft(e.target.value)}
                    placeholder={
                      configured
                        ? t(
                            `Update ${meta.name} API key (${meta.placeholder})`,
                            `Perbarui Kunci API ${meta.name} (${meta.placeholder})`,
                          )
                        : t(
                            `Enter ${meta.name} API key (${meta.placeholder})`,
                            `Masukkan Kunci API ${meta.name} (${meta.placeholder})`,
                          )
                    }
                    className="k3-input w-full rounded-lg px-3 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={savingVoiceKey || !voiceSttKeyDraft.trim()}
                    onClick={() =>
                      void handleSaveCloudVoiceKey(
                        sttCloudVendor,
                        voiceSttKeyDraft,
                        () => setVoiceSttKeyDraft(""),
                        selectedTargetId,
                      )
                    }
                    className="k3-cta-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                  >
                    <span>
                      {savingVoiceKey
                        ? t("Saving...", "Menyimpan...")
                        : t("Save API Key", "Simpan Kunci API")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.sapbot.openExternalUrl(meta.portalUrl)}
                    className="k3-cta-secondary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{t("Get API Key", "Dapatkan Kunci API")}</span>
                  </button>
                </div>
                {meta.syncProviderCredential ? (
                  <K3Checkbox
                    checked={syncVoiceKeyToProvider}
                    onChange={setSyncVoiceKeyToProvider}
                    label={
                      <span className="text-[11px] text-[var(--k3-text-secondary)]">
                        {t(
                          `Also update my main ${meta.name} LLM provider credential with this key`,
                          `Perbarui juga kredensial penyedia LLM ${meta.name} utama saya dengan kunci ini`,
                        )}
                      </span>
                    }
                  />
                ) : null}
              </div>
            );
          })()
        )}
        <SettingsSelectRow
          title={t("Spoken language", "Bahasa lisan")}
          description={t(
            "Supports automatic bilingual Indonesian + English + mixed code-switching detection with agent name vocabulary hints.",
            "Mendukung deteksi otomatis dua bahasa (Indonesia + Inggris + campuran) beserta petunjuk kosakata nama agen.",
          )}
          value={
            personalSettings.spokenLanguage === "id" || personalSettings.spokenLanguage === "en"
              ? personalSettings.spokenLanguage
              : "auto"
          }
          options={[
            {
              value: "auto",
              label: t(
                "Auto Bilingual (Indonesian + English + Mixed)",
                "Otomatis 2 Bahasa (Indonesia + Inggris + Campuran)",
              ),
            },
            { value: "id", label: "Bahasa Indonesia (Fokus Akurasi Indonesia)" },
            { value: "en", label: "English (Fokus Bahasa Inggris)" },
          ]}
          onChange={(val) => void onUpdatePersonal({ spokenLanguage: val })}
        />
      </SettingsCardGroup>

      <SettingsCardGroup title={t("Spoken Replies (Text-to-Speech)", "Balasan Lisan (Teks-ke-Ucapan)")}>
        <SettingsSwitchRow
          title={t("Read agent replies aloud automatically", "Bacakan balasan agen otomatis")}
          description={t(
            "Speak completed replies in the active main chat window (off by default so typed chat & dictation stay silent).",
            "Bacakan balasan di jendela chat aktif (mati secara default agar chat ketik & dikte mic tetap diam).",
          )}
          checked={personalSettings.readRepliesAloud}
          onChange={(checked) => void onUpdatePersonal({ readRepliesAloud: checked })}
        />
        <SettingsSwitchRow
          title={t("Live Voice Two-Way Loop", "Mode Live Voice Dua Arah")}
          description={t(
            "Warning: while active, clicking the chat microphone sends transcripts immediately (without entering the draft box), speaks replies aloud, and re-arms the mic.",
            "Perhatian: saat aktif, tombol mikrofon di chat langsung mengirim hasil dikte (tanpa masuk kotak draf), membacakan balasan, lalu mengaktifkan ulang mikrofon.",
          )}
          checked={personalSettings.liveVoiceMode}
          onChange={(checked) => void onUpdatePersonal({ liveVoiceMode: checked })}
        />
        <SettingsSelectRow
          title={t("Speech synthesis engine", "Mesin sintesis suara")}
          description={t(
            "Local macOS system voice (auto-switches Indonesian & English voice) or ElevenLabs multilingual cloud TTS.",
            "Suara sistem macOS lokal (otomatis memilih suara Indonesia & Inggris) atau TTS cloud multibahasa ElevenLabs.",
          )}
          value={personalSettings.speechModel}
          options={[
            {
              value: "supertonic-local",
              label: t(
                "macOS System Voice (Damayanti / Samantha · Local & Offline)",
                "Suara Sistem macOS (Damayanti / Samantha · Lokal & Offline)",
              ),
            },
            {
              value: "kokoro-local",
              label: t(
                "Kokoro Local TTS (OpenAI-Compatible HTTP · Linux/Mac)",
                "Kokoro TTS Lokal (HTTP Kompatibel OpenAI · Linux/Mac)",
              ),
            },
            {
              value: "piper-local",
              label: t(
                "Piper Neural TTS CLI (Linux VPS / Offline .onnx)",
                "Piper Neural TTS CLI (Linux VPS / Offline .onnx)",
              ),
            },
            {
              value: "elevenlabs-flash-v2.5",
              label: "ElevenLabs Flash v2.5 Multilingual (Cloud)",
            },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              speechModel: val as PersonalSettings["speechModel"],
            })
          }
        />
        {personalSettings.speechModel === "kokoro-local" ? (
          <div className="k3-surface space-y-2 border-t border-[var(--k3-border-subtle)] p-4">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--k3-text-primary)]">
                {t("Kokoro Local TTS Endpoint", "Endpoint Kokoro TTS Lokal")}
              </span>
              <input
                type="url"
                value={personalSettings.localTtsEndpoint}
                onChange={(e) => void onUpdatePersonal({ localTtsEndpoint: e.target.value })}
                placeholder="http://127.0.0.1:8880/v1/audio/speech"
                className="k3-input w-full px-3 py-1.5 font-mono text-xs"
              />
            </label>
          </div>
        ) : personalSettings.speechModel === "piper-local" ? (
          <div className="k3-surface space-y-2 border-t border-[var(--k3-border-subtle)] p-4">
            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--k3-text-primary)]">
                {t("Piper Voice Model Path (.onnx)", "Path Model Suara Piper (.onnx)")}
              </span>
              <input
                type="text"
                value={personalSettings.piperVoiceModelPath}
                onChange={(e) => void onUpdatePersonal({ piperVoiceModelPath: e.target.value })}
                placeholder="/opt/piper/models/id_ID-news_tts-medium.onnx"
                className="k3-input w-full px-3 py-1.5 font-mono text-xs"
              />
            </label>
          </div>
        ) : null}
        {personalSettings.speechModel === "elevenlabs-flash-v2.5" ? (
          (() => {
            const meta = cloudVendorMeta.elevenlabs;
            const configured = isCloudVendorConfigured("elevenlabs");
            const verifiedLive = testedTtsEngine === "elevenlabs-flash-v2.5";
            const matchingItems = getMatchingVaultItems("elevenlabs");
            const selectedTargetId = getSelectedVaultTargetId("tts", "elevenlabs");
            return (
              <div className="k3-surface space-y-3 border-t border-[var(--k3-border-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-sky-400" />
                    <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                      {t("ElevenLabs Cloud TTS Setup", "Pengaturan Kunci API Suara Cloud (ElevenLabs)")}
                    </span>
                  </div>
                  {verifiedLive ? (
                    <span
                      data-testid="voice-tts-key-status-verified"
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {t("Verified Live (ElevenLabs)", "Teruji Langsung (ElevenLabs)")}
                    </span>
                  ) : configured ? (
                    <span
                      data-testid="voice-tts-key-status-saved"
                      className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-300"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {t("Key Saved (Not Tested Yet)", "Kunci Tersimpan (Belum Diuji)")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {t(
                        "No API Key Yet — Auto-Fallback to macOS Voice",
                        "Belum Ada Kunci API — Otomatis Fallback ke Suara Lokal Mac",
                      )}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--k3-text-tertiary)]">
                  {configured
                    ? t(
                        "An ElevenLabs API key is stored in Vault. Click Test ID/EN Voice below to verify live ElevenLabs playback (falls back to macOS voice if offline or key is rejected).",
                        "Kunci API ElevenLabs tersimpan di Brankas. Klik Uji Suara ID/EN di bawah untuk memastikan pemutaran langsung ElevenLabs (akan fallback ke suara Mac jika offline atau kunci ditolak).",
                      )
                    : t(
                        "Paste your ElevenLabs API key directly below. Until saved, SapBot automatically speaks using your macOS system voice (Damayanti / Samantha) so voice replies always work.",
                        "Tempel Kunci API ElevenLabs Anda langsung di bawah ini. Sebelum disimpan, SapBot otomatis membacakan jawaban memakai suara lokal Mac (Damayanti / Samantha) agar suara balik tidak pernah gagal.",
                      )}
                </p>
                {matchingItems.length > 0 && (
                  <label className="block space-y-1 text-[11px]">
                    <span className="font-medium text-[var(--k3-text-secondary)]">
                      {t(
                        "Vault save target (existing secrets never shown)",
                        "Tujuan simpan di Vault (isi rahasia tidak ditampilkan)",
                      )}
                    </span>
                    <select
                      data-testid="voice-vault-target-tts"
                      value={selectedTargetId}
                      onChange={(e) =>
                        setVoiceVaultTargetBySlot((prev) => ({
                          ...prev,
                          "tts:elevenlabs": e.target.value,
                        }))
                      }
                      className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                    >
                      <option value="__new__">
                        {t(
                          `Create new Vault item: "${meta.vaultLabel}"`,
                          `Buat item Vault baru: "${meta.vaultLabel}"`,
                        )}
                      </option>
                      {matchingItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {t("Update existing:", "Perbarui item yang ada:")} {item.label}
                          {item.domain ? ` (${item.domain})` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <PasswordInput
                    wrapperClassName="min-w-[220px] flex-1"
                    aria-label={t("ElevenLabs API Key", "Kunci API ElevenLabs")}
                    value={voiceTtsKeyDraft}
                    onChange={(e) => setVoiceTtsKeyDraft(e.target.value)}
                    placeholder={
                      configured
                        ? t("Update ElevenLabs API key (sk_...)", "Perbarui Kunci API ElevenLabs (sk_...)")
                        : t("Enter ElevenLabs API key (sk_...)", "Masukkan Kunci API ElevenLabs (sk_...)")
                    }
                    className="k3-input w-full rounded-lg px-3 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={savingVoiceKey || !voiceTtsKeyDraft.trim()}
                    onClick={() =>
                      void handleSaveCloudVoiceKey(
                        "elevenlabs",
                        voiceTtsKeyDraft,
                        () => setVoiceTtsKeyDraft(""),
                        selectedTargetId,
                      )
                    }
                    className="k3-cta-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                  >
                    <span>
                      {savingVoiceKey
                        ? t("Saving...", "Menyimpan...")
                        : t("Save API Key", "Simpan Kunci API")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.sapbot.openExternalUrl(meta.portalUrl)}
                    className="k3-cta-secondary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>{t("Get API Key", "Dapatkan Kunci API")}</span>
                  </button>
                </div>
              </div>
            );
          })()
        ) : (
          <div className="border-t border-[var(--k3-border-subtle)] bg-emerald-950/20 px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                {t(
                  "100% Local macOS Voice — Automatically switches between Indonesian (Damayanti) and English (Samantha) without any API key.",
                  "100% Suara Lokal macOS — Otomatis berganti antara suara Bahasa Indonesia (Damayanti) dan Inggris (Samantha) tanpa memerlukan Kunci API.",
                )}
              </span>
            </div>
          </div>
        )}
        {personalSettings.speechModel === "elevenlabs-flash-v2.5" ? (
          <>
            <SettingsSelectRow
              title={t("Indonesian ElevenLabs Voice", "Suara ElevenLabs (Bahasa Indonesia)")}
              description={t(
                "Distinct ElevenLabs voice preset used when replies are detected as Indonesian (or paste a custom Voice ID below).",
                "Preset suara ElevenLabs unik saat balasan berbahasa Indonesia (atau tempel Voice ID kustom di bawah).",
              )}
              value={
                ["Charlotte", "Sarah", "Rachel", "Elli", "Dorothy", "Daniel", "Josh", "Adam"].includes(
                  personalSettings.speechVoiceId || "",
                )
                  ? personalSettings.speechVoiceId
                  : "Charlotte"
              }
              options={[
                { value: "Charlotte", label: "Charlotte (Multilingual Female · Default ID)" },
                { value: "Sarah", label: "Sarah (Natural Female)" },
                { value: "Rachel", label: "Rachel (Warm Female)" },
                { value: "Elli", label: "Elli (Bright Female)" },
                { value: "Dorothy", label: "Dorothy (Soft Female)" },
                { value: "Daniel", label: "Daniel (Male)" },
                { value: "Josh", label: "Josh (Male)" },
                { value: "Adam", label: "Adam (Deep Male)" },
              ]}
              onChange={(val) => void onUpdatePersonal({ speechVoiceId: val })}
            />
            <SettingsSelectRow
              title={t("English ElevenLabs Voice", "Suara ElevenLabs (Bahasa Inggris)")}
              description={t(
                "Distinct ElevenLabs voice preset used when replies are detected as English.",
                "Preset suara ElevenLabs unik saat balasan berbahasa Inggris.",
              )}
              value={
                ["Sarah", "Rachel", "Charlotte", "Elli", "Dorothy", "Daniel", "Josh", "Adam"].includes(
                  personalSettings.speechVoiceEn || "",
                )
                  ? personalSettings.speechVoiceEn
                  : "Sarah"
              }
              options={[
                { value: "Sarah", label: "Sarah (Natural Female · Default EN)" },
                { value: "Rachel", label: "Rachel (Warm Female)" },
                { value: "Charlotte", label: "Charlotte (Multilingual Female)" },
                { value: "Elli", label: "Elli (Bright Female)" },
                { value: "Dorothy", label: "Dorothy (Soft Female)" },
                { value: "Daniel", label: "Daniel (Male)" },
                { value: "Josh", label: "Josh (Male)" },
                { value: "Adam", label: "Adam (Deep Male)" },
              ]}
              onChange={(val) => void onUpdatePersonal({ speechVoiceEn: val })}
            />
            <div className="k3-surface grid grid-cols-1 gap-3 border-t border-[var(--k3-border-subtle)] p-4 sm:grid-cols-2">
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-[var(--k3-text-primary)]">
                  {t("Custom ElevenLabs Voice ID (Indonesian)", "Voice ID Kustom ElevenLabs (Indonesia)")}
                </span>
                <input
                  data-testid="voice-custom-elevenlabs-id"
                  type="text"
                  value={personalSettings.speechVoiceId || ""}
                  onChange={(e) => void onUpdatePersonal({ speechVoiceId: e.target.value })}
                  placeholder="XB0fDUnXU5powFXDhCwa"
                  className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-medium text-[var(--k3-text-primary)]">
                  {t("Custom ElevenLabs Voice ID (English)", "Voice ID Kustom ElevenLabs (Inggris)")}
                </span>
                <input
                  type="text"
                  value={personalSettings.speechVoiceEn || ""}
                  onChange={(e) => void onUpdatePersonal({ speechVoiceEn: e.target.value })}
                  placeholder="EXAVITQu4vr4xnSDxMaL"
                  className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                />
              </label>
            </div>
          </>
        ) : (
          <>
            <SettingsSelectRow
              title={t("Indonesian Voice (Bahasa Indonesia)", "Suara Bahasa Indonesia")}
              description={t(
                "Local macOS voice used when replies are detected as Indonesian (supports Enhanced voices installed in macOS Accessibility → Spoken Content).",
                "Suara lokal macOS saat balasan berbahasa Indonesia (mendukung suara Enhanced yang terpasang di macOS Accessibility → Spoken Content).",
              )}
              value={personalSettings.speechVoiceId || "Damayanti"}
              options={[
                {
                  value: "Damayanti",
                  label: t(
                    "Damayanti (Indonesian Female · Default)",
                    "Damayanti (Wanita · Bahasa Indonesia · Bawaan)",
                  ),
                },
                { value: "Samantha", label: "Samantha" },
                { value: "Victoria", label: "Victoria" },
                { value: "Alex", label: "Alex" },
                { value: "Daniel", label: "Daniel" },
              ]}
              onChange={(val) => void onUpdatePersonal({ speechVoiceId: val })}
            />
            <SettingsSelectRow
              title={t("English Voice", "Suara Bahasa Inggris")}
              description={t(
                "Local macOS voice used automatically when replies are detected as English.",
                "Suara lokal macOS yang otomatis digunakan ketika balasan lisan terdeteksi berbahasa Inggris.",
              )}
              value={personalSettings.speechVoiceEn || "Samantha"}
              options={[
                {
                  value: "Samantha",
                  label: t("Samantha (English Female 1 · Default)", "Samantha (Wanita · Inggris 1 · Bawaan)"),
                },
                {
                  value: "Victoria",
                  label: t("Victoria (English Female 2)", "Victoria (Wanita · Inggris 2)"),
                },
                { value: "Alex", label: t("Alex (English Male 1)", "Alex (Pria · Inggris 1)") },
                {
                  value: "Daniel",
                  label: t("Daniel (English Male 2)", "Daniel (Pria · Inggris 2)"),
                },
                { value: "Damayanti", label: "Damayanti" },
              ]}
              onChange={(val) => void onUpdatePersonal({ speechVoiceEn: val })}
            />
          </>
        )}
        <div className="space-y-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("Test Bilingual Voice Output", "Uji Keluaran Suara 2 Bahasa")}
              </div>
              <div className="text-[11px] text-[var(--k3-text-tertiary)]">
                {t(
                  "Preview selected engine and display the actual engine, voice, host, and any fallback reason.",
                  "Uji mesin terpilih dan tampilkan mesin aktual, suara, host, serta alasan fallback bila terjadi.",
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const sampleId =
                    "Halo, saya Hai Sap. Saya siap membantu mengoordinasikan agen dan pekerjaan Anda hari ini.";
                  try {
                    const res = await speakWithSafeFallback(window.sapbot, sampleId, {
                      language: "id",
                      speechSpeed: personalSettings.speechSpeed,
                    });
                    setLastVoicePreview({
                      ok: res.ok,
                      lang: "id",
                      engine: res.engine,
                      requestedEngine: res.requestedEngine ?? personalSettings.speechModel,
                      voice: res.voice,
                      usedFallback: res.usedFallback,
                      fallbackReason: res.fallbackReason,
                      error: res.error,
                    });
                    if (res.ok && !res.usedFallback) {
                      setTestedTtsEngine(res.engine);
                    }
                    if (res.ok) {
                      const fbNote = res.usedFallback
                        ? t(
                            ` · Fallback: ${res.fallbackReason ?? "selected engine unavailable"}`,
                            ` · Fallback: ${res.fallbackReason ?? "mesin pilihan tidak tersedia"}`,
                          )
                        : "";
                      onNotify(
                        t(
                          `Played via ${res.engine} (${res.voice ?? "default"})${fbNote}`,
                          `Diputar via ${res.engine} (${res.voice ?? "bawaan"})${fbNote}`,
                        ),
                      );
                    } else {
                      onNotify(res.error ?? t("Voice playback failed.", "Gagal memutar suara."));
                    }
                  } catch (err) {
                    onNotify(
                      err instanceof Error
                        ? err.message
                        : t("Voice playback failed.", "Gagal memutar suara."),
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{t("Test ID Voice", "Uji Suara ID")}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const sampleEn =
                    "Hello, I am Hai Sap. I am ready to coordinate your agents and workflows today.";
                  try {
                    const res = await speakWithSafeFallback(window.sapbot, sampleEn, {
                      language: "en",
                      speechSpeed: personalSettings.speechSpeed,
                    });
                    setLastVoicePreview({
                      ok: res.ok,
                      lang: "en",
                      engine: res.engine,
                      requestedEngine: res.requestedEngine ?? personalSettings.speechModel,
                      voice: res.voice,
                      usedFallback: res.usedFallback,
                      fallbackReason: res.fallbackReason,
                      error: res.error,
                    });
                    if (res.ok && !res.usedFallback) {
                      setTestedTtsEngine(res.engine);
                    }
                    if (res.ok) {
                      const fbNote = res.usedFallback
                        ? t(
                            ` · Fallback: ${res.fallbackReason ?? "selected engine unavailable"}`,
                            ` · Fallback: ${res.fallbackReason ?? "mesin pilihan tidak tersedia"}`,
                          )
                        : "";
                      onNotify(
                        t(
                          `Played via ${res.engine} (${res.voice ?? "default"})${fbNote}`,
                          `Diputar via ${res.engine} (${res.voice ?? "bawaan"})${fbNote}`,
                        ),
                      );
                    } else {
                      onNotify(res.error ?? t("Voice playback failed.", "Gagal memutar suara."));
                    }
                  } catch (err) {
                    onNotify(
                      err instanceof Error
                        ? err.message
                        : t("Voice playback failed.", "Gagal memutar suara."),
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{t("Test EN Voice", "Uji Suara EN")}</span>
              </button>
              <button
                type="button"
                title={t("Stop speaking", "Hentikan suara")}
                onClick={() => {
                  if (typeof window.speechSynthesis !== "undefined") {
                    window.speechSynthesis.cancel();
                  }
                  void window.sapbot.voiceStopSpeaking().catch(() => {});
                  onNotify(t("Stopped voice playback.", "Pemutaran suara dihentikan."));
                }}
                className="k3-cta-secondary inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs"
              >
                <VolumeX className="h-3.5 w-3.5" />
                <span>{t("Stop", "Hentikan")}</span>
              </button>
            </div>
          </div>
          {lastVoicePreview && (
            <div
              data-testid="voice-preview-result"
              className={`rounded-xl border px-3 py-2 font-mono text-[11px] ${
                !lastVoicePreview.ok
                  ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                  : lastVoicePreview.usedFallback
                    ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
                    : "border-emerald-500/30 bg-emerald-950/20 text-emerald-200"
              }`}
            >
              <div>
                {t("Actual engine:", "Mesin aktual:")} <strong>{lastVoicePreview.engine}</strong> ·{" "}
                {t("Voice:", "Suara:")} <strong>{lastVoicePreview.voice ?? "default"}</strong> ·{" "}
                {t("Host:", "Host:")} <strong>{hostLabelEn}</strong>
              </div>
              {lastVoicePreview.usedFallback && (
                <div className="mt-0.5 text-[10.5px] text-amber-300">
                  {t("Fallback active:", "Fallback aktif:")}{" "}
                  {lastVoicePreview.fallbackReason ??
                    t("Selected engine was unavailable.", "Mesin pilihan tidak tersedia.")}
                </div>
              )}
              {!lastVoicePreview.ok && lastVoicePreview.error && (
                <div className="mt-0.5 text-[10.5px] text-rose-300">{lastVoicePreview.error}</div>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Speech speed", "Kecepatan bicara")} ({personalSettings.speechSpeed.toFixed(2)}x)
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Adjust playback rate from 0.5x to 2.0x.",
                "Atur kecepatan pemutaran dari 0.5x hingga 2.0x.",
              )}
            </div>
          </div>
          <input
            aria-label={t("Speech speed", "Kecepatan bicara")}
            type="range"
            min="0.5"
            max="2.0"
            step="0.05"
            value={personalSettings.speechSpeed}
            onChange={(e) => void onUpdatePersonal({ speechSpeed: Number(e.target.value) })}
            className="w-44 accent-emerald-500"
          />
        </div>
      </SettingsCardGroup>
    </div>
  );
}
