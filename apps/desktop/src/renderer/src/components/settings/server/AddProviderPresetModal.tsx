import type { LocalServerProbeResult, ServerSettings, VaultItem } from "@sapbot/contracts";
import { ArrowLeft, Bot, ChevronRight, Globe2, HardDrive, Loader2, Plus, X } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { useI18n } from "../../../i18n";
import { PasswordInput } from "../../PasswordInput.js";

export type ProviderPresetKind =
  | "ollama"
  | "lmstudio"
  | "openrouter"
  | "groq"
  | "together"
  | "openai-compatible"
  | "acp-agent";

interface PresetDefinition {
  id: ProviderPresetKind;
  category: "local" | "cloud" | "agent";
  titleEn: string;
  titleId: string;
  descEn: string;
  descId: string;
  defaultName: string;
  defaultUrl: string;
  defaultModel: string;
  requiresKey: boolean;
}

const PRESETS: readonly PresetDefinition[] = [
  {
    id: "ollama",
    category: "local",
    titleEn: "Ollama (Local Models)",
    titleId: "Ollama (Model Lokal)",
    descEn: "Connect local Ollama inference server on port 11434.",
    descId: "Hubungkan server model lokal Ollama di port 11434.",
    defaultName: "Ollama Lokal",
    defaultUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen2.5-coder:latest",
    requiresKey: false,
  },
  {
    id: "lmstudio",
    category: "local",
    titleEn: "LM Studio (Local Server)",
    titleId: "LM Studio (Server Lokal)",
    descEn: "Connect LM Studio local OpenAI server on port 1234.",
    descId: "Hubungkan server lokal LM Studio di port 1234.",
    defaultName: "LM Studio",
    defaultUrl: "http://127.0.0.1:1234/v1",
    defaultModel: "local-model",
    requiresKey: false,
  },
  {
    id: "openrouter",
    category: "cloud",
    titleEn: "OpenRouter",
    titleId: "OpenRouter",
    descEn: "Access hundreds of models through one OpenRouter API key.",
    descId: "Akses ratusan model lewat satu API Key OpenRouter.",
    defaultName: "OpenRouter Custom",
    defaultUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-4.6",
    requiresKey: true,
  },
  {
    id: "groq",
    category: "cloud",
    titleEn: "Groq Cloud",
    titleId: "Groq Cloud",
    descEn: "Ultra-fast inference via Groq OpenAI-compatible API.",
    descId: "Inferensi super cepat lewat API Groq.",
    defaultName: "Groq",
    defaultUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    requiresKey: true,
  },
  {
    id: "together",
    category: "cloud",
    titleEn: "Together AI",
    titleId: "Together AI",
    descEn: "Run open-weights frontier models via Together AI.",
    descId: "Jalankan model open-source frontier lewat Together AI.",
    defaultName: "Together AI",
    defaultUrl: "https://api.together.xyz/v1",
    defaultModel: "Qwen/Qwen2.5-Coder-32B-Instruct",
    requiresKey: true,
  },
  {
    id: "openai-compatible",
    category: "cloud",
    titleEn: "Custom OpenAI-Compatible API",
    titleId: "API Kompatibel OpenAI Kustom",
    descEn: "vLLM, LiteLLM proxy, Fireworks, Azure gateway, or any /v1 URL.",
    descId: "vLLM, proxy LiteLLM, atau alamat API /v1 kustom apa pun.",
    defaultName: "",
    defaultUrl: "",
    defaultModel: "gpt-4o",
    requiresKey: false,
  },
  {
    id: "acp-agent",
    category: "agent",
    titleEn: "Custom CLI Agent (ACP / Advanced)",
    titleId: "Agen CLI Kustom (ACP / Lanjutan)",
    descEn: "Register an external command-line coding agent supporting ACP.",
    descId: "Daftarkan perintah aplikasi CLI eksternal yang mendukung protokol ACP.",
    defaultName: "",
    defaultUrl: "",
    defaultModel: "default",
    requiresKey: false,
  },
];

export interface AddProviderPresetModalProps {
  open: boolean;
  initialPreset?: ProviderPresetKind | null;
  localProbes: LocalServerProbeResult[];
  serverSettings: ServerSettings;
  vaultItems: VaultItem[];
  onClose: () => void;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  onSaveCredential: (input: {
    providerId: string;
    apiKey?: string;
    baseUrl?: string;
    defaultModel?: string;
  }) => Promise<void>;
  onRefresh: () => Promise<void>;
  onCreated: (newProviderId: string) => void;
  onNotify: (msg: string) => void;
}

export function AddProviderPresetModal({
  open,
  initialPreset = null,
  localProbes,
  serverSettings,
  vaultItems,
  onClose,
  onUpdateServer,
  onSaveCredential,
  onRefresh,
  onCreated,
  onNotify,
}: AddProviderPresetModalProps): React.JSX.Element | null {
  const { t } = useI18n();
  const [selectedPreset, setSelectedPreset] = useState<ProviderPresetKind | null>(initialPreset);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [command, setCommand] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (initialPreset) {
      applyPreset(initialPreset);
    } else {
      setSelectedPreset(null);
      setName("");
      setBaseUrl("");
      setModel("");
      setApiKey("");
      setCommand("");
    }
  }, [open, initialPreset]);

  const applyPreset = (kind: ProviderPresetKind) => {
    const def = PRESETS.find((p) => p.id === kind);
    setSelectedPreset(kind);
    setFormError(null);
    setApiKey("");
    setCommand("");
    if (!def) return;
    setName(def.defaultName);
    const probe = localProbes.find((p) => p.id === kind);
    const probedUrl = probe?.url
      ? probe.url.endsWith("/v1")
        ? probe.url
        : `${probe.url.replace(/\/+$/, "")}/v1`
      : def.defaultUrl;
    setBaseUrl(probedUrl);
    setModel(probe?.models[0] ?? def.defaultModel);
  };

  if (!open) return null;

  const currentDef = selectedPreset ? PRESETS.find((p) => p.id === selectedPreset) : null;
  const isAcp = selectedPreset === "acp-agent";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!name.trim()) {
      setFormError(t("Provider name is required.", "Nama penyedia wajib diisi."));
      return;
    }

    if (isAcp) {
      if (!command.trim()) {
        setFormError(t("CLI executable command is required.", "Perintah CLI eksekusi wajib diisi."));
        return;
      }
      setSaving(true);
      try {
        const newId = `acp-${crypto.randomUUID().slice(0, 8)}`;
        const next = [
          ...serverSettings.customAcpAgents,
          {
            id: newId,
            name: name.trim(),
            command: command.trim(),
            args: [],
            workingDirectory: "",
          },
        ];
        await onUpdateServer({ customAcpAgents: next });
        await onRefresh();
        onNotify(t("Added custom CLI agent!", "Agen CLI kustom berhasil ditambahkan!"));
        onCreated(newId);
        onClose();
      } catch (err) {
        setFormError(
          err instanceof Error
            ? err.message
            : t("Failed to add custom CLI agent.", "Gagal menambahkan agen CLI kustom."),
        );
      } finally {
        setSaving(false);
      }
      return;
    }

    const cleanUrl = baseUrl.trim();
    if (!cleanUrl || (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://"))) {
      setFormError(
        t(
          "Valid Server URL starting with http:// or https:// is required.",
          "URL Server wajib diisi dan diawali http:// atau https://.",
        ),
      );
      return;
    }

    if (currentDef?.requiresKey && !apiKey.trim()) {
      setFormError(
        t(
          `An API key is required for ${currentDef.titleEn}.`,
          `Kunci API wajib diisi untuk ${currentDef.titleId}.`,
        ),
      );
      return;
    }

    setSaving(true);
    try {
      const newId = `custom-${crypto.randomUUID().slice(0, 8)}`;
      const mod = model.trim() || "gpt-4o";
      const next = [
        ...serverSettings.customProviders,
        {
          id: newId,
          name: name.trim(),
          baseUrl: cleanUrl,
          apiKeyHasValue: Boolean(apiKey.trim()),
          defaultModel: mod,
          models: [mod],
        },
      ];
      await onUpdateServer({ customProviders: next });
      if (apiKey.trim()) {
        await onSaveCredential({
          providerId: newId,
          apiKey: apiKey.trim(),
          baseUrl: cleanUrl,
          defaultModel: mod,
        });
      }
      await onRefresh();
      onNotify(t(`Added provider "${name.trim()}"!`, `Penyedia "${name.trim()}" ditambahkan!`));
      onCreated(newId);
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : t("Failed to add provider.", "Gagal menambahkan penyedia."),
      );
    } finally {
      setSaving(false);
    }
  };

  const renderPresetList = (category: PresetDefinition["category"], label: string) => {
    const items = PRESETS.filter((p) => p.category === category);
    return (
      <div className="space-y-1.5">
        <div className="px-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">{label}</div>
        <div className="space-y-1.5">
          {items.map((item) => {
            const probe = localProbes.find((p) => p.id === item.id);
            const Icon = item.category === "local" ? HardDrive : item.category === "agent" ? Bot : Globe2;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => applyPreset(item.id)}
                className="flex w-full items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-left transition hover:border-slate-600 hover:bg-slate-900"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800/80 text-slate-300">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-100">
                      {t(item.titleEn, item.titleId)}
                    </span>
                    {probe && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          probe.online ? "bg-emerald-500/15 text-emerald-300" : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {probe.online
                          ? t(
                              `Running (${probe.models.length} models)`,
                              `Aktif (${probe.models.length} model)`,
                            )
                          : t("Offline", "Luring")}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{t(item.descEn, item.descId)}</div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={t("Add Provider", "Tambah Penyedia")}
    >
      <div className="sapbot-matte-card w-full max-w-lg overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0d1016] shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            {selectedPreset && !initialPreset && (
              <button
                type="button"
                onClick={() => {
                  setSelectedPreset(null);
                  setFormError(null);
                }}
                aria-label={t("Back to preset list", "Kembali ke daftar preset")}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <h3 className="text-sm font-bold text-slate-100">
              {selectedPreset
                ? t(currentDef?.titleEn ?? "Add Provider", currentDef?.titleId ?? "Tambah Penyedia")
                : t("Add New Provider", "Tambah Penyedia Baru")}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Tutup")}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!selectedPreset ? (
          <div className="max-h-[75vh] space-y-4 overflow-y-auto p-5">
            {renderPresetList("local", t("Local Model Servers", "Server Model Lokal"))}
            {renderPresetList("cloud", t("Cloud & OpenAI-Compatible APIs", "API Cloud & Kompatibel OpenAI"))}
            {renderPresetList("agent", t("Advanced / CLI Agents", "Lanjutan / Agen CLI"))}
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-5">
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold text-slate-300">
                {isAcp ? t("Agent Label", "Nama Agen") : t("Provider Name", "Nama Penyedia")}
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  isAcp
                    ? t("e.g. My Custom Agent", "mis. Agen Kustom Saya")
                    : t("e.g. OpenRouter / Ollama Lokal", "mis. OpenRouter / Ollama Lokal")
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
            </label>

            {isAcp ? (
              <div>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold text-slate-300">
                    {t("CLI Command", "Perintah CLI Eksekusi")}
                  </span>
                  <input
                    type="text"
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="/usr/local/bin/my-agent --acp"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
                <p className="mt-1 text-[11px] text-slate-400">
                  {t(
                    "Full path or binary name of a CLI supporting Agent Client Protocol (ACP) over stdio.",
                    "Path lengkap atau nama aplikasi CLI di server yang mendukung protokol ACP.",
                  )}
                </p>
              </div>
            ) : (
              <>
                <label className="block">
                  <span className="mb-1 block text-[11px] font-semibold text-slate-300">
                    {t("Server / Base URL", "Alamat URL Server")}
                  </span>
                  <input
                    type="text"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-semibold text-slate-300">
                      {t("Default Model ID", "ID Model Bawaan")}
                    </span>
                    <input
                      type="text"
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="gpt-4o"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                  </label>
                  <div>
                    <div className="mb-1 block text-[11px] font-semibold text-slate-300">
                      {currentDef?.requiresKey
                        ? t("API Key", "Kunci API")
                        : t("API Key (Optional)", "Kunci API (Opsional)")}
                    </div>
                    <PasswordInput
                      aria-label={t("API Key", "Kunci API")}
                      masked={!apiKey.startsWith("vault:")}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={t("sk-... or vault:<id>", "sk-... atau kosongkan")}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>

                {vaultItems.length > 0 && (
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-medium text-slate-400">
                      {t("Or pick API Key from Vault", "Atau pilih Kunci API dari Vault")}
                    </span>
                    <select
                      value={apiKey.startsWith("vault:") ? apiKey : ""}
                      onChange={(e) => {
                        if (e.target.value) setApiKey(e.target.value);
                      }}
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-300"
                    >
                      <option value="">{t("Choose Vault item...", "Pilih item Vault...")}</option>
                      {vaultItems.map((item) => (
                        <option key={item.id} value={`vault:${item.id}`}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}

            {formError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {formError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {t("Cancel", "Batal")}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                <span>{saving ? t("Saving...", "Menyimpan...") : t("Add Provider", "Tambahkan")}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
