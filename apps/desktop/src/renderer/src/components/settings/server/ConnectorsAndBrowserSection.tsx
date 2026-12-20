import type {
  MacNodeStatus,
  MediaImageProvider,
  MediaVoiceProvider,
  ServerSettings,
  VaultItem,
  WebSearchProvider,
} from "@sapbot/contracts";
import { Trash2 } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useI18n } from "../../../i18n";
import { BrowserProxiesPanel } from "../../BrowserProxiesPanel";
import { ConnectorsPanel } from "../../ConnectorsPanel";
import { SettingsCardGroup } from "../SettingsPrimitives.js";

const WEB_SEARCH_PROVIDER_OPTIONS: Array<{ value: WebSearchProvider; labelEn: string; labelId: string }> = [
  {
    value: "auto",
    labelEn: "Auto (Tavily → Brave → Exa → Perplexity → SearXNG → DuckDuckGo)",
    labelId: "Otomatis (Tavily → Brave → Exa → Perplexity → SearXNG → DuckDuckGo)",
  },
  {
    value: "tavily",
    labelEn: "Tavily Search API (Recommended for AI research)",
    labelId: "Tavily Search API (Disarankan untuk riset AI)",
  },
  { value: "brave", labelEn: "Brave Search API", labelId: "Brave Search API" },
  { value: "exa", labelEn: "Exa Semantic Search API", labelId: "Exa Semantic Search API" },
  {
    value: "perplexity",
    labelEn: "Perplexity Sonar (reuses Perplexity key if set)",
    labelId: "Perplexity Sonar (otomatis pakai kunci Perplexity jika ada)",
  },
  { value: "searxng", labelEn: "SearXNG (Self-Hosted)", labelId: "SearXNG (Self-Hosted)" },
  {
    value: "duckduckgo",
    labelEn: "DuckDuckGo HTML (No API key)",
    labelId: "DuckDuckGo HTML (Tanpa kunci API)",
  },
];

const MEDIA_IMAGE_PROVIDER_OPTIONS: Array<{
  value: MediaImageProvider;
  labelEn: string;
  labelId: string;
}> = [
  {
    value: "auto",
    labelEn: "Auto (Gemini → OpenAI → OpenAI-Compatible)",
    labelId: "Otomatis (Gemini → OpenAI → OpenAI-Compatible)",
  },
  {
    value: "gemini",
    labelEn: "Gemini Native Image / Nano Banana & Imagen",
    labelId: "Gemini Native Image / Nano Banana & Imagen",
  },
  { value: "openai", labelEn: "OpenAI Image (gpt-image-1)", labelId: "OpenAI Image (gpt-image-1)" },
  {
    value: "openai-compatible",
    labelEn: "OpenAI-Compatible / Flux Endpoint",
    labelId: "OpenAI-Compatible / Endpoint Flux",
  },
];

const MEDIA_VOICE_PROVIDER_OPTIONS: Array<{
  value: MediaVoiceProvider;
  labelEn: string;
  labelId: string;
}> = [
  { value: "auto", labelEn: "Auto (ElevenLabs → OpenAI TTS)", labelId: "Otomatis (ElevenLabs → OpenAI TTS)" },
  { value: "elevenlabs", labelEn: "ElevenLabs (Flash v2.5)", labelId: "ElevenLabs (Flash v2.5)" },
  { value: "openai", labelEn: "OpenAI TTS (gpt-4o-mini-tts)", labelId: "OpenAI TTS (gpt-4o-mini-tts)" },
];

export interface BrowserProfilesSectionProps {
  serverSettings: ServerSettings;
  vaultItems?: VaultItem[];
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  onRefreshAutomationData?: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function BrowserProfilesSection({
  serverSettings,
  vaultItems = [],
  onUpdateServer,
  onRefreshAutomationData,
  onNotify,
}: BrowserProfilesSectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [profileNameDraft, setProfileNameDraft] = useState("");
  const [profileProxyDraft, setProfileProxyDraft] = useState("");
  const [profileUserAgentDraft, setProfileUserAgentDraft] = useState("");
  const [confirmProfileId, setConfirmProfileId] = useState<string | null>(null);
  const [searxngUrlDraft, setSearxngUrlDraft] = useState(serverSettings.webSearchSearxngUrl ?? "");
  const [quickKeyDraft, setQuickKeyDraft] = useState("");
  const [savingSearchKey, setSavingSearchKey] = useState(false);
  const [mediaImageModelDraft, setMediaImageModelDraft] = useState(serverSettings.mediaImageModel ?? "");
  const [mediaImageBaseUrlDraft, setMediaImageBaseUrlDraft] = useState(
    serverSettings.mediaImageBaseUrl ?? "",
  );
  const [mediaVoiceModelDraft, setMediaVoiceModelDraft] = useState(serverSettings.mediaVoiceModel ?? "");
  const [mediaVoiceIdDraft, setMediaVoiceIdDraft] = useState(serverSettings.mediaVoiceId ?? "");

  useEffect(() => {
    setSearxngUrlDraft(serverSettings.webSearchSearxngUrl ?? "");
  }, [serverSettings.webSearchSearxngUrl]);

  useEffect(() => {
    setMediaImageModelDraft(serverSettings.mediaImageModel ?? "");
  }, [serverSettings.mediaImageModel]);

  useEffect(() => {
    setMediaImageBaseUrlDraft(serverSettings.mediaImageBaseUrl ?? "");
  }, [serverSettings.mediaImageBaseUrl]);

  useEffect(() => {
    setMediaVoiceModelDraft(serverSettings.mediaVoiceModel ?? "");
  }, [serverSettings.mediaVoiceModel]);

  useEffect(() => {
    setMediaVoiceIdDraft(serverSettings.mediaVoiceId ?? "");
  }, [serverSettings.mediaVoiceId]);

  const apiKeyVaultItems = vaultItems.filter((item) => item.itemType === "api-key");
  const selectedProvider = serverSettings.webSearchProvider ?? "auto";

  const handleSaveQuickSearchKey = async (): Promise<void> => {
    const cleanKey = quickKeyDraft.trim();
    if (!cleanKey) return;
    setSavingSearchKey(true);
    try {
      const providerTag =
        selectedProvider === "auto" || selectedProvider === "duckduckgo" || selectedProvider === "searxng"
          ? "tavily"
          : selectedProvider;
      const created = await window.sapbot.createVaultItem({
        label: `Web Search API Key (${providerTag})`,
        itemType: "api-key",
        username: "",
        secret: cleanKey,
        domain: providerTag,
        notes: "Saved from Server Settings → Web Search & Deep Research",
        allowedAgentIds: [],
      });
      await onUpdateServer({ webSearchVaultItemId: created.id });
      await onRefreshAutomationData?.();
      setQuickKeyDraft("");
      onNotify(
        t(
          "Search API key encrypted in Vault and linked.",
          "Kunci API pencarian terenkripsi di Vault dan terhubung.",
        ),
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : t("Failed to save search API key.", "Gagal menyimpan kunci API pencarian."),
      );
    } finally {
      setSavingSearchKey(false);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Web Search & Deep Research Engine", "Mesin Pencarian Web & Deep Research")}
      >
        <div className="space-y-3 p-4">
          <p className="text-xs text-[var(--k3-text-secondary)]">
            {t(
              "Powers both web_search and parallel deep_research tools. API keys are stored encrypted inside the AES-256-GCM Vault (or read from TAVILY_API_KEY / BRAVE_SEARCH_API_KEY / EXA_API_KEY / PERPLEXITY_API_KEY).",
              "Digunakan oleh tool web_search dan deep_research paralel. Kunci API disimpan terenkripsi di Vault AES-256-GCM (atau otomatis dibaca dari env/kredensial Perplexity).",
            )}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--k3-text-secondary)]">
                {t("Search Provider", "Penyedia Pencarian")}
              </span>
              <select
                aria-label={t("Search Provider", "Penyedia Pencarian")}
                value={selectedProvider}
                onChange={(e) => {
                  const next = e.target.value as WebSearchProvider;
                  void onUpdateServer({ webSearchProvider: next });
                  onNotify(t("Web search provider updated.", "Penyedia pencarian web diperbarui."));
                }}
                className="k3-input w-full px-3 py-1.5 text-xs"
              >
                {WEB_SEARCH_PROVIDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.labelEn, opt.labelId)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--k3-text-secondary)]">
                {t("Linked Vault API Key (Encrypted)", "Kunci API Vault Terkait (Terenkripsi)")}
              </span>
              <select
                aria-label={t("Linked Vault API Key", "Kunci API Vault Terkait")}
                value={serverSettings.webSearchVaultItemId ?? ""}
                onChange={(e) => {
                  void onUpdateServer({ webSearchVaultItemId: e.target.value });
                  onNotify(t("Search Vault key updated.", "Kunci Vault pencarian diperbarui."));
                }}
                className="k3-input w-full px-3 py-1.5 text-xs"
              >
                <option value="">
                  {t(
                    "Auto-detect from Vault / Perplexity / Env",
                    "Deteksi otomatis dari Vault / Perplexity / Env",
                  )}
                </option>
                {apiKeyVaultItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label} {item.domain ? `(${item.domain})` : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveQuickSearchKey();
              }}
              className="flex gap-2"
            >
              <input
                type="password"
                aria-label={t(
                  "Save new Search API Key into Vault",
                  "Simpan kunci API pencarian baru ke Vault",
                )}
                value={quickKeyDraft}
                onChange={(e) => setQuickKeyDraft(e.target.value)}
                placeholder={t(
                  "Paste API key to store in Vault...",
                  "Tempel kunci API untuk disimpan ke Vault...",
                )}
                className="k3-input min-w-0 flex-1 px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={!quickKeyDraft.trim() || savingSearchKey}
                className="k3-cta-primary shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {savingSearchKey ? t("Saving...", "Menyimpan...") : t("Save Key", "Simpan Kunci")}
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onUpdateServer({ webSearchSearxngUrl: searxngUrlDraft.trim() });
                onNotify(t("SearXNG URL saved.", "URL SearXNG tersimpan."));
              }}
              className="flex gap-2"
            >
              <input
                type="url"
                aria-label={t("Optional SearXNG Base URL", "URL SearXNG Opsional")}
                value={searxngUrlDraft}
                onChange={(e) => setSearxngUrlDraft(e.target.value)}
                placeholder={t(
                  "Optional SearXNG URL (https://search.example.com)",
                  "URL SearXNG opsional (https://search.example.com)",
                )}
                className="k3-input min-w-0 flex-1 px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={searxngUrlDraft.trim() === (serverSettings.webSearchSearxngUrl ?? "").trim()}
                className="k3-cta-secondary shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {t("Save URL", "Simpan URL")}
              </button>
            </form>
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t("Native Media Generation (Image & Voiceover)", "Generasi Media Native (Gambar & Voiceover)")}
      >
        <div className="space-y-3 p-4">
          <p className="text-xs text-[var(--k3-text-secondary)]">
            {t(
              "Powers generate_image, edit_image, and generate_voiceover tools directly via API (automatically reuses existing Gemini / OpenAI provider credentials or Vault API keys).",
              "Digunakan oleh tool generate_image, edit_image, dan generate_voiceover langsung lewat API (otomatis memakai kunci Gemini / OpenAI yang sudah tersimpan di Provider atau Vault).",
            )}
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--k3-text-secondary)]">
                {t("Image Provider", "Penyedia Gambar")}
              </span>
              <select
                aria-label={t("Image Provider", "Penyedia Gambar")}
                value={serverSettings.mediaImageProvider ?? "auto"}
                onChange={(e) => {
                  void onUpdateServer({ mediaImageProvider: e.target.value as MediaImageProvider });
                  onNotify(t("Image provider updated.", "Penyedia gambar diperbarui."));
                }}
                className="k3-input w-full px-3 py-1.5 text-xs"
              >
                {MEDIA_IMAGE_PROVIDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.labelEn, opt.labelId)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--k3-text-secondary)]">
                {t("Image Vault API Key (Optional)", "Kunci Vault Gambar (Opsional)")}
              </span>
              <select
                aria-label={t("Image Vault API Key", "Kunci Vault Gambar")}
                value={serverSettings.mediaImageVaultItemId ?? ""}
                onChange={(e) => {
                  void onUpdateServer({ mediaImageVaultItemId: e.target.value });
                  onNotify(t("Image Vault key updated.", "Kunci Vault gambar diperbarui."));
                }}
                className="k3-input w-full px-3 py-1.5 text-xs"
              >
                <option value="">
                  {t(
                    "Auto-reuse Gemini / OpenAI Provider or Vault",
                    "Otomatis pakai Provider Gemini / OpenAI atau Vault",
                  )}
                </option>
                {apiKeyVaultItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label} {item.domain ? `(${item.domain})` : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onUpdateServer({ mediaImageModel: mediaImageModelDraft.trim() });
                onNotify(t("Image model saved.", "Model gambar tersimpan."));
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                aria-label={t("Optional Image Model Override", "Model Gambar Opsional")}
                value={mediaImageModelDraft}
                onChange={(e) => setMediaImageModelDraft(e.target.value)}
                placeholder={t(
                  "Model override (default: gemini-2.5-flash-image / gpt-image-1)",
                  "Override model (bawaan: gemini-2.5-flash-image / gpt-image-1)",
                )}
                className="k3-input min-w-0 flex-1 px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={mediaImageModelDraft.trim() === (serverSettings.mediaImageModel ?? "").trim()}
                className="k3-cta-secondary shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {t("Save", "Simpan")}
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onUpdateServer({ mediaImageBaseUrl: mediaImageBaseUrlDraft.trim() });
                onNotify(t("Custom image endpoint saved.", "Endpoint gambar kustom tersimpan."));
              }}
              className="flex gap-2"
            >
              <input
                type="url"
                aria-label={t("Optional OpenAI-Compatible Image Base URL", "URL Endpoint Gambar Kustom")}
                value={mediaImageBaseUrlDraft}
                onChange={(e) => setMediaImageBaseUrlDraft(e.target.value)}
                placeholder={t(
                  "Optional Flux / OpenAI-compatible base URL",
                  "URL Flux / OpenAI-compatible (opsional)",
                )}
                className="k3-input min-w-0 flex-1 px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={mediaImageBaseUrlDraft.trim() === (serverSettings.mediaImageBaseUrl ?? "").trim()}
                className="k3-cta-secondary shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {t("Save", "Simpan")}
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-[var(--k3-border-subtle)] pt-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--k3-text-secondary)]">
                {t("Voiceover Provider", "Penyedia Voiceover")}
              </span>
              <select
                aria-label={t("Voiceover Provider", "Penyedia Voiceover")}
                value={serverSettings.mediaVoiceProvider ?? "auto"}
                onChange={(e) => {
                  void onUpdateServer({ mediaVoiceProvider: e.target.value as MediaVoiceProvider });
                  onNotify(t("Voiceover provider updated.", "Penyedia voiceover diperbarui."));
                }}
                className="k3-input w-full px-3 py-1.5 text-xs"
              >
                {MEDIA_VOICE_PROVIDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {t(opt.labelEn, opt.labelId)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--k3-text-secondary)]">
                {t("Voiceover Vault API Key (Optional)", "Kunci Vault Voiceover (Opsional)")}
              </span>
              <select
                aria-label={t("Voiceover Vault API Key", "Kunci Vault Voiceover")}
                value={serverSettings.mediaVoiceVaultItemId ?? ""}
                onChange={(e) => {
                  void onUpdateServer({ mediaVoiceVaultItemId: e.target.value });
                  onNotify(t("Voiceover Vault key updated.", "Kunci Vault voiceover diperbarui."));
                }}
                className="k3-input w-full px-3 py-1.5 text-xs"
              >
                <option value="">
                  {t(
                    "Auto-reuse ElevenLabs Vault / OpenAI Provider",
                    "Otomatis pakai Vault ElevenLabs / OpenAI",
                  )}
                </option>
                {apiKeyVaultItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label} {item.domain ? `(${item.domain})` : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onUpdateServer({ mediaVoiceModel: mediaVoiceModelDraft.trim() });
                onNotify(t("Voiceover model saved.", "Model voiceover tersimpan."));
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                aria-label={t("Optional Voiceover Model", "Model Voiceover Opsional")}
                value={mediaVoiceModelDraft}
                onChange={(e) => setMediaVoiceModelDraft(e.target.value)}
                placeholder={t(
                  "Model (default: eleven_flash_v2_5 / gpt-4o-mini-tts)",
                  "Model (bawaan: eleven_flash_v2_5 / gpt-4o-mini-tts)",
                )}
                className="k3-input min-w-0 flex-1 px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={mediaVoiceModelDraft.trim() === (serverSettings.mediaVoiceModel ?? "").trim()}
                className="k3-cta-secondary shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {t("Save", "Simpan")}
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onUpdateServer({ mediaVoiceId: mediaVoiceIdDraft.trim() });
                onNotify(t("Default Voice ID saved.", "Voice ID bawaan tersimpan."));
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                aria-label={t("Default Voice ID or Name", "Voice ID atau Nama Suara Bawaan")}
                value={mediaVoiceIdDraft}
                onChange={(e) => setMediaVoiceIdDraft(e.target.value)}
                placeholder={t(
                  "Voice ID / name (e.g. nova or ElevenLabs ID)",
                  "Voice ID / nama (mis. nova atau ID ElevenLabs)",
                )}
                className="k3-input min-w-0 flex-1 px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={mediaVoiceIdDraft.trim() === (serverSettings.mediaVoiceId ?? "").trim()}
                className="k3-cta-secondary shrink-0 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {t("Save", "Simpan")}
              </button>
            </form>
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t("Named Browser Profiles & Proxy Routing", "Profil Peramban Bernama & Rute Proksi")}
      >
        <div className="space-y-3 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!profileNameDraft.trim()) return;
              const next = [
                ...serverSettings.browserProfiles,
                {
                  id: crypto.randomUUID(),
                  name: profileNameDraft.trim(),
                  proxyUrl: profileProxyDraft.trim(),
                  userAgent: profileUserAgentDraft.trim(),
                  createdAt: new Date().toISOString(),
                },
              ];
              void onUpdateServer({ browserProfiles: next });
              setProfileNameDraft("");
              setProfileProxyDraft("");
              setProfileUserAgentDraft("");
              onNotify(t("Browser profile created!", "Profil peramban berhasil dibuat!"));
            }}
            className="grid grid-cols-1 gap-2 sm:grid-cols-3"
          >
            <input
              type="text"
              aria-label={t("Browser profile name", "Nama profil peramban")}
              value={profileNameDraft}
              onChange={(e) => setProfileNameDraft(e.target.value)}
              placeholder={t(
                "Profile Name (e.g. Trading / Social Media)",
                "Nama Profil (mis. Trading / Media Sosial)",
              )}
              className="k3-input px-3 py-1.5 text-xs"
            />
            <input
              type="text"
              aria-label={t("Optional proxy URL", "URL proksi opsional")}
              value={profileProxyDraft}
              onChange={(e) => setProfileProxyDraft(e.target.value)}
              placeholder={t(
                "Optional Proxy (http://127.0.0.1:7890)",
                "Proksi Opsional (http://127.0.0.1:7890)",
              )}
              className="k3-input px-3 py-1.5 font-mono text-xs"
            />
            <div className="flex gap-2">
              <input
                type="text"
                aria-label={t("Optional User-Agent override", "User-Agent kustom opsional")}
                value={profileUserAgentDraft}
                onChange={(e) => setProfileUserAgentDraft(e.target.value)}
                placeholder={t("Optional User-Agent override", "User-Agent kustom (opsional)")}
                className="k3-input min-w-0 flex-1 px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={!profileNameDraft.trim()}
                className="k3-cta-primary shrink-0 px-3.5 py-1.5 text-xs disabled:opacity-50"
              >
                {t("Add Profile", "Tambah Profil")}
              </button>
            </div>
          </form>

          {serverSettings.browserProfiles.length > 0 && (
            <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
              {serverSettings.browserProfiles.map((prof) => (
                <div
                  key={prof.id}
                  className="k3-row-hover flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-[var(--k3-text-primary)]">{prof.name}</div>
                    <div className="truncate font-mono text-[10px] text-[var(--k3-text-secondary)]">
                      {prof.proxyUrl
                        ? `${t("Proxy", "Proksi")}: ${prof.proxyUrl}`
                        : t(
                            "Direct connection · Isolated cookie jar",
                            "Koneksi langsung · Cookie terisolasi",
                          )}
                    </div>
                    {prof.userAgent ? (
                      <div className="mt-0.5 truncate font-mono text-[10px] text-[#8A94E8]">
                        UA: {prof.userAgent}
                      </div>
                    ) : null}
                  </div>
                  {confirmProfileId === prof.id ? (
                    <div className="inline-flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmProfileId(null);
                          void onUpdateServer({
                            browserProfiles: serverSettings.browserProfiles.filter((p) => p.id !== prof.id),
                          });
                        }}
                        className="k3-cta-danger px-2 py-0.5 text-[10px]"
                      >
                        {t("Delete?", "Hapus?")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmProfileId(null)}
                        className="k3-cta-secondary px-1.5 py-0.5 text-[10px]"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label={t(`Delete profile ${prof.name}`, `Hapus profil ${prof.name}`)}
                      onClick={() => setConfirmProfileId(prof.id)}
                      className="shrink-0 text-[#E5484D] hover:opacity-80"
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

      <SettingsCardGroup
        title={t(
          "Browser Proxy Relays (HTTP / HTTPS / SOCKS5)",
          "Relay Proksi Peramban (HTTP / HTTPS / SOCKS5)",
        )}
      >
        <div className="p-4">
          <BrowserProxiesPanel onNotify={onNotify} />
        </div>
      </SettingsCardGroup>
    </div>
  );
}

export interface ConnectorsSectionProps {
  isRemote: boolean;
  macNodeStatus: MacNodeStatus | null;
  onNotify: (msg: string) => void;
}

export function ConnectorsSection({
  isRemote,
  macNodeStatus,
  onNotify,
}: ConnectorsSectionProps): React.JSX.Element {
  const { t } = useI18n();

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t(
          "Enterprise Connectors & External Password Managers",
          "Konektor Enterprise & Pengelola Kata Sandi Eksternal",
        )}
      >
        <div className="p-4">
          <ConnectorsPanel
            isRemote={isRemote}
            macNodeConnected={Boolean(macNodeStatus?.connected)}
            macNodeAppleAllowed={Boolean(macNodeStatus?.allowAppleAutomation)}
            onNotify={onNotify}
          />
        </div>
      </SettingsCardGroup>
    </div>
  );
}
