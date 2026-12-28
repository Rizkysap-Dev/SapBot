import type {
  Agent,
  BrowserProfileItem,
  BrowserRecordedAction,
  BrowserSnapshot,
  ConnectorVaultEntry,
  RunRecordedBrowserSkillResult,
  SaveRecordedBrowserSkillResult,
  VaultItem,
} from "@sapbot/contracts";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  Circle,
  Copy,
  KeyRound,
  MousePointerClick,
  PictureInPicture2,
  Play,
  Plus,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Square,
  Wrench,
  X,
} from "lucide-react";
import { type FormEvent, type MutableRefObject, useState } from "react";
import type { EmbeddedBrowserState } from "../../../../shared/desktop-api.js";
import { useI18n } from "../../i18n";
import { scaleBoundsForZoom } from "../../utils/platform-labels.js";
import { SkillStudioModal } from "../SkillStudioModal.js";
import { RemoteBrowserViewport } from "./RemoteBrowserViewport.js";

export interface EmbeddedBrowserSubPageProps {
  isRemoteHost: boolean;
  interfaceZoomPercent?: number | string;
  browserUrl: string;
  onChangeBrowserUrl: (url: string) => void;
  browserActive: boolean;
  onChangeBrowserActive: (active: boolean) => void;
  browserState: EmbeddedBrowserState | null;
  onChangeBrowserState: (state: EmbeddedBrowserState) => void;
  browserProfileId: string;
  onChangeBrowserProfileId: (profileId: string) => void;
  browserProfiles: BrowserProfileItem[];
  browserError: string | null;
  onChangeBrowserError: (err: string | null) => void;
  vaultItems: VaultItem[];
  combinedVaultItems: ConnectorVaultEntry[];
  selectedVaultId: string;
  onChangeSelectedVaultId: (id: string) => void;
  browserSlotRef: MutableRefObject<HTMLDivElement | null>;
  externalBrowserSlotRef?: MutableRefObject<HTMLDivElement | null>;
  onNewBrowserTab: () => Promise<void>;
  onFlashSave: (text: string) => void;
  activeAgentId?: string | null;
  activeAgentName?: string | null;
  agents?: Agent[];
}

function suggestRecordedSkillSlug(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").replace(/[^a-z0-9]+/gi, "-");
    const clean = host
      .toLowerCase()
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);
    return clean ? `browser-${clean}-flow` : "browser-recorded-flow";
  } catch {
    return "browser-recorded-flow";
  }
}

export function EmbeddedBrowserSubPage({
  isRemoteHost,
  interfaceZoomPercent = 100,
  browserUrl,
  onChangeBrowserUrl,
  browserActive,
  onChangeBrowserActive,
  browserState,
  onChangeBrowserState,
  browserProfileId,
  onChangeBrowserProfileId,
  browserProfiles,
  browserError,
  onChangeBrowserError,
  vaultItems,
  combinedVaultItems,
  selectedVaultId,
  onChangeSelectedVaultId,
  browserSlotRef,
  externalBrowserSlotRef,
  onNewBrowserTab,
  onFlashSave,
  activeAgentId,
  activeAgentName,
  agents = [],
}: EmbeddedBrowserSubPageProps) {
  const { t } = useI18n();
  const [browserSnapshot, setBrowserSnapshot] = useState<BrowserSnapshot | null>(null);
  const [automationSelector, setAutomationSelector] = useState("");
  const [automationValue, setAutomationValue] = useState("");
  const [lastRecordedScript, setLastRecordedScript] = useState<{
    actions: BrowserRecordedAction[];
    playwrightScript: string;
  } | null>(null);
  const [skillSlugDraft, setSkillSlugDraft] = useState("browser-recorded-flow");
  const [skillScope, setSkillScope] = useState<"shared" | "agent">("shared");
  const [savingSkill, setSavingSkill] = useState(false);
  const [savedSkillResult, setSavedSkillResult] = useState<SaveRecordedBrowserSkillResult | null>(null);
  const [runningSkill, setRunningSkill] = useState(false);
  const [lastReplayResult, setLastReplayResult] = useState<RunRecordedBrowserSkillResult | null>(null);
  const [applyingRepair, setApplyingRepair] = useState(false);
  const [studioSkillPath, setStudioSkillPath] = useState<string | null>(null);

  const activeBrowserTab =
    browserState?.tabs.find((tab) => tab.tabId === browserState.activeTabId) ?? browserState?.tabs[0] ?? null;

  const getBrowserBounds = () => {
    const rect = browserSlotRef.current?.getBoundingClientRect();
    return rect ? scaleBoundsForZoom(rect, interfaceZoomPercent) : undefined;
  };

  const handleLaunchBrowser = async (e: FormEvent) => {
    e.preventDefault();
    try {
      onChangeBrowserError(null);
      const bounds = getBrowserBounds();
      if (!browserActive) {
        const state = await window.sapbot.browserOpen(browserUrl, bounds, { profileId: browserProfileId });
        onChangeBrowserState(state);
        onChangeBrowserActive(state.open);
        if (state.url) onChangeBrowserUrl(state.url);
      } else {
        const state = await window.sapbot.browserNavigate(browserUrl, activeBrowserTab?.tabId);
        onChangeBrowserState(state);
        if (state.url) onChangeBrowserUrl(state.url);
      }
    } catch (err) {
      onChangeBrowserError(err instanceof Error ? err.message : t("Browser error", "Galat peramban"));
    }
  };

  const handleSelectBrowserTab = async (tabId: string) => {
    try {
      onChangeBrowserError(null);
      const state = await window.sapbot.browserSelectTab(tabId, getBrowserBounds());
      onChangeBrowserState(state);
      if (state.url) onChangeBrowserUrl(state.url);
    } catch (err) {
      onChangeBrowserError(
        err instanceof Error ? err.message : t("Failed to switch tab", "Gagal pindah tab"),
      );
    }
  };

  const handleCloseBrowserTab = async (tabId: string) => {
    try {
      onChangeBrowserError(null);
      const state = await window.sapbot.browserCloseTab(tabId);
      onChangeBrowserState(state);
      onChangeBrowserActive(state.open);
    } catch (err) {
      onChangeBrowserError(
        err instanceof Error ? err.message : t("Failed to close tab", "Gagal menutup tab"),
      );
    }
  };

  const handleToggleRecorder = async () => {
    if (!activeBrowserTab) return;
    try {
      onChangeBrowserError(null);
      if (activeBrowserTab.recording) {
        const rec = await window.sapbot.browserRecorderStop(activeBrowserTab.tabId);
        setLastRecordedScript({ actions: rec.actions, playwrightScript: rec.playwrightScript });
        setSavedSkillResult(null);
        setLastReplayResult(null);
        setSkillSlugDraft(suggestRecordedSkillSlug(activeBrowserTab.url || browserUrl));
        onFlashSave(
          t(
            `Recorded ${rec.actions.length} browser steps!`,
            `${rec.actions.length} langkah peramban direkam!`,
          ),
        );
      } else {
        setLastRecordedScript(null);
        setSavedSkillResult(null);
        setLastReplayResult(null);
        const nextState = await window.sapbot.browserRecorderStart(activeBrowserTab.tabId);
        onChangeBrowserState(nextState);
        onChangeBrowserActive(nextState.open);
      }
    } catch (err) {
      onChangeBrowserError(err instanceof Error ? err.message : t("Recorder error", "Galat perekam"));
    }
  };

  const handleSaveRecordedSkill = async () => {
    if (!lastRecordedScript || lastRecordedScript.actions.length === 0) return;
    const slug = skillSlugDraft.trim() || "browser-recorded-flow";
    setSavingSkill(true);
    onChangeBrowserError(null);
    try {
      const saved = await window.sapbot.saveRecordedBrowserSkill({
        slug,
        ...(skillScope === "agent" && activeAgentId ? { agentId: activeAgentId } : {}),
        startUrl: activeBrowserTab?.url || browserUrl,
        profileId: browserProfileId || undefined,
        actions: lastRecordedScript.actions,
      });
      setSavedSkillResult(saved);
      setLastReplayResult(null);
      onFlashSave(
        t(
          `Saved deterministic skill "${saved.detail.slug}" (${saved.playbook.steps.length} steps)`,
          `Skill deterministik "${saved.detail.slug}" disimpan (${saved.playbook.steps.length} langkah)`,
        ),
      );
    } catch (err) {
      onChangeBrowserError(
        err instanceof Error
          ? err.message
          : t("Failed to save deterministic skill", "Gagal menyimpan skill deterministik"),
      );
    } finally {
      setSavingSkill(false);
    }
  };

  const handleRunRecordedSkill = async (resumeFromStep = 0) => {
    if (!savedSkillResult) return;
    setRunningSkill(true);
    onChangeBrowserError(null);
    try {
      const res = await window.sapbot.runRecordedBrowserSkill({
        skillPath: savedSkillResult.detail.path,
        ...(activeAgentId ? { agentId: activeAgentId } : {}),
        ...(activeBrowserTab?.tabId ? { tabId: activeBrowserTab.tabId } : {}),
        profileId: browserProfileId || undefined,
        variables: {},
        resumeFromStep,
        autoRepair: true,
        autoApplyRepair: false,
      });
      setLastReplayResult(res);
      if (res.ok) {
        onFlashSave(
          t(
            `Deterministic replay passed (${res.completedSteps}/${res.totalSteps} steps, 0 LLM tokens)!`,
            `Replay deterministik selesai (${res.completedSteps}/${res.totalSteps} langkah, 0 token LLM)!`,
          ),
        );
      }
    } catch (err) {
      onChangeBrowserError(
        err instanceof Error ? err.message : t("Deterministic replay failed", "Replay deterministik gagal"),
      );
    } finally {
      setRunningSkill(false);
    }
  };

  const handleApplyAutoRepair = async () => {
    if (!savedSkillResult || !lastReplayResult || lastReplayResult.repairedPatches.length === 0) return;
    setApplyingRepair(true);
    onChangeBrowserError(null);
    try {
      const updated = await window.sapbot.applyRecordedSkillRepair({
        skillPath: savedSkillResult.detail.path,
        patches: lastReplayResult.repairedPatches,
      });
      setSavedSkillResult((prev) => (prev ? { ...prev, detail: updated } : prev));
      setLastReplayResult((prev) => (prev ? { ...prev, patchApplied: true } : prev));
      onFlashSave(
        t(
          `Applied ${lastReplayResult.repairedPatches.length} auto-repair patch(es) to SKILL.md!`,
          `${lastReplayResult.repairedPatches.length} patch perbaikan otomatis diterapkan ke SKILL.md!`,
        ),
      );
    } catch (err) {
      onChangeBrowserError(
        err instanceof Error
          ? err.message
          : t("Failed to apply repair patch", "Gagal menerapkan patch perbaikan"),
      );
    } finally {
      setApplyingRepair(false);
    }
  };

  const handleCaptureDomSnapshot = async (options?: { preserveError?: boolean }) => {
    try {
      if (!options?.preserveError) {
        onChangeBrowserError(null);
      }
      const res = await window.sapbot.browserAction({
        action: "snapshot",
        tabId: activeBrowserTab?.tabId,
        url: browserUrl,
      });
      if (Array.isArray(res.elements)) {
        setBrowserSnapshot({
          url: String(res.url ?? browserUrl),
          title: String(res.title ?? browserUrl),
          textExcerpt: String(res.textExcerpt ?? res.text ?? ""),
          elements: res.elements as BrowserSnapshot["elements"],
          capturedAt: String(res.capturedAt ?? new Date().toISOString()),
        });
        onChangeBrowserActive(true);
      } else if (res.snapshot) {
        setBrowserSnapshot(res.snapshot as BrowserSnapshot);
        onChangeBrowserActive(true);
      }
    } catch (err) {
      onChangeBrowserError(
        err instanceof Error ? err.message : t("Failed to snapshot DOM", "Gagal mengambil cuplikan DOM"),
      );
    }
  };

  const handleBrowserClickSelector = async () => {
    if (!automationSelector.trim()) return;
    try {
      onChangeBrowserError(null);
      const res = await window.sapbot.browserAction({
        action: "click",
        tabId: activeBrowserTab?.tabId,
        selector: automationSelector.trim(),
      });
      const clickFailed = Boolean(res.error);
      if (clickFailed) onChangeBrowserError(String(res.error));
      await handleCaptureDomSnapshot({ preserveError: clickFailed });
    } catch (err) {
      onChangeBrowserError(err instanceof Error ? err.message : t("Click action failed", "Aksi klik gagal"));
    }
  };

  const handleBrowserTypeSelector = async () => {
    if (!automationSelector.trim()) return;
    try {
      onChangeBrowserError(null);
      const res = await window.sapbot.browserAction({
        action: "type",
        tabId: activeBrowserTab?.tabId,
        selector: automationSelector.trim(),
        text: automationValue,
        submit: false,
      });
      if (res.error) onChangeBrowserError(String(res.error));
    } catch (err) {
      onChangeBrowserError(err instanceof Error ? err.message : t("Type action failed", "Aksi ketik gagal"));
    }
  };

  const handleVaultAutofill = async () => {
    if (!selectedVaultId) return;
    try {
      onChangeBrowserError(null);
      const res = await window.sapbot.browserAction({
        action: "autofill_vault",
        tabId: activeBrowserTab?.tabId,
        vaultItemId: selectedVaultId,
      });
      if (res.error) onChangeBrowserError(String(res.error));
      else onFlashSave(t("Credentials autofilled!", "Kredensial diisi otomatis!"));
    } catch (err) {
      onChangeBrowserError(
        err instanceof Error ? err.message : t("Vault autofill failed", "Isi otomatis brankas gagal"),
      );
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-2">
      <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
        {(browserState?.tabs ?? []).map((tab) => {
          const isActive = tab.tabId === activeBrowserTab?.tabId;
          return (
            <div
              key={tab.tabId}
              className={`flex max-w-[130px] shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10px] ${
                isActive ? "sapbot-active-chip font-medium" : "k3-surface text-[var(--k3-text-tertiary)]"
              }`}
            >
              <button
                type="button"
                onClick={() => void handleSelectBrowserTab(tab.tabId)}
                className="min-w-0 flex-1 truncate text-left"
              >
                {tab.loading ? "..." : tab.title || "Tab"}
              </button>
              <button
                type="button"
                aria-label={`${t("Close tab", "Tutup tab")} ${tab.title}`}
                onClick={() => void handleCloseBrowserTab(tab.tabId)}
                className="shrink-0 text-[var(--k3-text-tertiary)] hover:text-rose-400"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => void onNewBrowserTab()}
          title={t("New browser tab", "Tab peramban baru")}
          aria-label={t("New browser tab", "Tab peramban baru")}
          className="k3-cta-secondary shrink-0 rounded-lg p-1"
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>

      <form onSubmit={handleLaunchBrowser} className="flex items-center gap-1">
        <button
          type="button"
          disabled={!activeBrowserTab?.canGoBack}
          onClick={() => {
            onChangeBrowserError(null);
            void window.sapbot.browserGoBack(activeBrowserTab?.tabId).catch((err) => {
              onChangeBrowserError(
                err instanceof Error ? err.message : t("Browser back failed", "Gagal kembali di peramban"),
              );
            });
          }}
          aria-label={t("Browser Back", "Kembali")}
          className="k3-cta-secondary shrink-0 rounded-lg p-1.5 disabled:opacity-40"
        >
          <ArrowLeft className="h-3 w-3" />
        </button>
        <button
          type="button"
          disabled={!activeBrowserTab?.canGoForward}
          onClick={() => {
            onChangeBrowserError(null);
            void window.sapbot.browserGoForward(activeBrowserTab?.tabId).catch((err) => {
              onChangeBrowserError(
                err instanceof Error ? err.message : t("Browser forward failed", "Gagal maju di peramban"),
              );
            });
          }}
          aria-label={t("Browser Forward", "Maju")}
          className="k3-cta-secondary shrink-0 rounded-lg p-1.5 disabled:opacity-40"
        >
          <ArrowRight className="h-3 w-3" />
        </button>
        <button
          type="button"
          disabled={!browserActive}
          onClick={() => {
            onChangeBrowserError(null);
            void window.sapbot.browserReload(activeBrowserTab?.tabId).catch((err) => {
              onChangeBrowserError(
                err instanceof Error
                  ? err.message
                  : t("Browser reload failed", "Gagal memuat ulang peramban"),
              );
            });
          }}
          aria-label={t("Browser Reload", "Muat ulang")}
          className="k3-cta-secondary shrink-0 rounded-lg p-1.5 disabled:opacity-40"
        >
          <RotateCw className={`h-3 w-3 ${activeBrowserTab?.loading ? "animate-spin" : ""}`} />
        </button>
        <input
          value={browserUrl}
          onChange={(e) => onChangeBrowserUrl(e.target.value)}
          placeholder="https://..."
          aria-label={t("Browser address", "Alamat peramban")}
          className="k3-input min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs"
        />
        <button
          type="submit"
          className="sapbot-linear-cta shrink-0 rounded-xl px-2.5 py-1.5 text-xs font-semibold"
        >
          {browserActive ? t("Go", "Buka") : t("Launch", "Jalankan")}
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5">
        <select
          value={
            browserProfileId === "default" || browserProfiles.some((p) => p.id === browserProfileId)
              ? browserProfileId
              : "__custom__"
          }
          onChange={(e) => {
            const next = e.target.value;
            if (next === "__custom__") {
              if (browserProfileId === "default" || browserProfiles.some((p) => p.id === browserProfileId)) {
                onChangeBrowserProfileId("custom");
              }
            } else {
              onChangeBrowserProfileId(next);
            }
          }}
          aria-label={t("Browser cookie profile partition", "Partisi profil kuki peramban")}
          className="k3-input max-w-[130px] rounded-lg px-2 py-1 text-[10px]"
        >
          <option value="default">{t("default", "bawaan")}</option>
          {browserProfiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.proxyUrl ? " (proxy)" : ""}
            </option>
          ))}
          <option value="__custom__">{t("Custom...", "Kustom...")}</option>
        </select>
        {browserProfileId !== "default" && !browserProfiles.some((p) => p.id === browserProfileId) && (
          <input
            type="text"
            value={browserProfileId}
            onChange={(e) => onChangeBrowserProfileId(e.target.value)}
            placeholder={t("Profile ID", "ID Profil")}
            aria-label={t("Custom browser profile partition", "Partisi profil peramban kustom")}
            className="k3-input w-20 rounded-lg px-2 py-1 font-mono text-[10px]"
          />
        )}
        <button
          type="button"
          disabled={!activeBrowserTab}
          onClick={() => {
            if (!activeBrowserTab) return;
            onChangeBrowserError(null);
            void window.sapbot
              .browserSetTakeover(!activeBrowserTab.takeoverActive, activeBrowserTab.tabId)
              .catch((err) => {
                onChangeBrowserError(
                  err instanceof Error
                    ? err.message
                    : t("Failed to toggle takeover", "Gagal mengubah alih kendali"),
                );
              });
          }}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold disabled:opacity-40 ${
            activeBrowserTab?.takeoverActive
              ? "bg-amber-500 text-[#090A0C]"
              : "k3-cta-secondary hover:border-amber-500/50"
          }`}
        >
          <ShieldCheck className="h-3 w-3" />
          {activeBrowserTab?.takeoverActive
            ? t("Takeover ON", "Alih Kendali AKTIF")
            : t("Takeover", "Alih Kendali")}
        </button>
        <button
          type="button"
          disabled={!activeBrowserTab}
          onClick={() => {
            if (!activeBrowserTab) return;
            onChangeBrowserError(null);
            void window.sapbot.browserTogglePip(activeBrowserTab.tabId).catch((err) => {
              onChangeBrowserError(
                err instanceof Error
                  ? err.message
                  : t("Failed to toggle PiP window", "Gagal mengubah jendela PiP"),
              );
            });
          }}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold disabled:opacity-40 ${
            activeBrowserTab?.pipOpen ? "sapbot-linear-cta" : "k3-cta-secondary"
          }`}
        >
          <PictureInPicture2 className="h-3 w-3" />
          {activeBrowserTab?.pipOpen ? t("Dock PiP", "Tautkan PiP") : "PiP"}
        </button>
        <button
          type="button"
          disabled={!activeBrowserTab}
          onClick={() => void handleToggleRecorder()}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold disabled:opacity-40 ${
            activeBrowserTab?.recording
              ? "sapbot-solid-accent bg-rose-600 text-white hover:bg-rose-700"
              : "k3-cta-secondary hover:border-rose-500/50"
          }`}
        >
          {activeBrowserTab?.recording ? (
            <>
              <Square className="h-2.5 w-2.5 fill-current" />
              {t("Stop Rec", "Hentikan Rekam")}
            </>
          ) : (
            <>
              <Circle className="h-2.5 w-2.5 fill-rose-500 text-rose-500" />
              {t("Record", "Rekam")}
            </>
          )}
        </button>
      </div>

      {activeBrowserTab?.takeoverActive ? (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[10px] text-amber-200">
          {t(
            "Human Takeover Lock active: agent mutations paused for manual login / 2FA.",
            "Kunci Alih Kendali Manusia aktif: mutasi agen dijeda untuk masuk manual / 2FA.",
          )}
        </div>
      ) : null}

      <div className="k3-surface space-y-2 rounded-xl p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="k3-eyebrow min-w-0 flex-1 truncate">
            {t("DOM Automation & Combined Vault", "Otomasi DOM & Brankas Gabungan")}
          </span>
          <button
            type="button"
            onClick={() => void handleCaptureDomSnapshot()}
            className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold"
          >
            <Camera className="h-3 w-3" />
            {t("Snapshot DOM", "Cuplikan DOM")}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <input
            value={automationSelector}
            onChange={(e) => setAutomationSelector(e.target.value)}
            aria-label={t("CSS selector", "Selektor CSS")}
            placeholder={t("CSS selector", "Selektor CSS")}
            className="k3-input min-w-0 w-full rounded px-2 py-1 font-mono text-[11px]"
          />
          <input
            value={automationValue}
            onChange={(e) => setAutomationValue(e.target.value)}
            aria-label={t("Text to type", "Teks untuk diketik")}
            placeholder={t("Text to type", "Teks untuk diketik")}
            className="k3-input min-w-0 w-full rounded px-2 py-1 text-[11px]"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => void handleBrowserClickSelector()}
            className="k3-cta-secondary inline-flex flex-1 items-center justify-center gap-1 rounded py-1 text-[10px]"
          >
            <MousePointerClick className="h-3 w-3" />
            {t("Click", "Klik")}
          </button>
          <button
            type="button"
            onClick={() => void handleBrowserTypeSelector()}
            className="k3-cta-secondary inline-flex flex-1 items-center justify-center gap-1 rounded py-1 text-[10px]"
          >
            {t("Type", "Ketik")}
          </button>
          {combinedVaultItems.length > 0 || vaultItems.length > 0 ? (
            <div className="flex w-full items-center gap-1 pt-0.5">
              <select
                value={selectedVaultId}
                onChange={(e) => onChangeSelectedVaultId(e.target.value)}
                aria-label={t(
                  "Select vault or password manager login",
                  "Pilih kredensial brankas atau pengelola sandi",
                )}
                className="k3-input min-w-0 flex-1 rounded px-2 py-1 text-[10px]"
              >
                {(combinedVaultItems.length > 0
                  ? combinedVaultItems
                  : vaultItems.map((v) => ({
                      id: v.id,
                      source: "local-vault" as const,
                      title: v.label,
                      username: v.username,
                      domain: v.domain,
                      hasSecret: v.hasSecret,
                    }))
                ).map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    [{entry.source}] {entry.title} ({entry.username || entry.domain})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleVaultAutofill()}
                className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-500/20 px-2 py-1 text-[10px] font-medium text-amber-300"
              >
                <KeyRound className="h-3 w-3" />
                {t("Autofill", "Isi Otomatis")}
              </button>
            </div>
          ) : null}
        </div>

        {lastRecordedScript ? (
          <div className="k3-elevated space-y-2 rounded border border-rose-500/30 p-2 text-[10px]">
            <div className="flex items-center justify-between text-rose-300">
              <span className="font-semibold">
                {t("Recorded Workflow", "Alur Terekam")} ({lastRecordedScript.actions.length}{" "}
                {t("steps", "langkah")})
              </span>
              <button
                type="button"
                onClick={() => {
                  onChangeBrowserError(null);
                  void navigator.clipboard
                    .writeText(lastRecordedScript.playwrightScript)
                    .then(() => onFlashSave(t("Playwright script copied!", "Skrip Playwright disalin!")))
                    .catch((err) =>
                      onChangeBrowserError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to copy script", "Gagal menyalin skrip"),
                      ),
                    );
                }}
                className="inline-flex items-center gap-1 text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
              >
                <Copy className="h-3 w-3" />
                {t("Copy", "Salin")}
              </button>
            </div>
            <pre className="max-h-20 overflow-auto font-mono text-[9px] text-[var(--k3-text-secondary)]">
              {lastRecordedScript.playwrightScript}
            </pre>

            <div className="space-y-1.5 border-t border-[var(--k3-border-subtle)] pt-1.5">
              <div className="flex items-center gap-1.5">
                <input
                  value={skillSlugDraft}
                  onChange={(e) => setSkillSlugDraft(e.target.value)}
                  placeholder="browser-workflow-slug"
                  aria-label={t("Skill slug", "Slug skill")}
                  className="k3-input min-w-0 flex-1 rounded px-2 py-1 font-mono text-[10px]"
                />
                {activeAgentId ? (
                  <select
                    value={skillScope}
                    onChange={(e) => setSkillScope(e.target.value === "agent" ? "agent" : "shared")}
                    aria-label={t("Skill scope", "Cakupan skill")}
                    className="k3-input rounded px-1.5 py-1 text-[10px]"
                  >
                    <option value="shared">{t("Shared", "Bersama")}</option>
                    <option value="agent">{activeAgentName || t("Agent", "Agen")}</option>
                  </select>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={savingSkill || lastRecordedScript.actions.length === 0}
                  onClick={() => void handleSaveRecordedSkill()}
                  className="sapbot-linear-cta inline-flex flex-1 items-center justify-center gap-1 rounded px-2 py-1 text-[10px] font-semibold disabled:opacity-50"
                >
                  <Sparkles className="h-3 w-3" />
                  {savingSkill
                    ? t("Saving...", "Menyimpan...")
                    : t("Save as Deterministic Skill", "Simpan Jadi Skill Deterministik")}
                </button>
                {savedSkillResult ? (
                  <>
                    <button
                      type="button"
                      disabled={runningSkill}
                      onClick={() => void handleRunRecordedSkill(0)}
                      className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      {runningSkill
                        ? t("Running...", "Berjalan...")
                        : t("Run (0 Tokens)", "Jalankan (0 Token)")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setStudioSkillPath(savedSkillResult.detail.path)}
                      className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold"
                    >
                      {t("Skill Studio", "Skill Studio")}
                    </button>
                  </>
                ) : null}
              </div>

              {savedSkillResult ? (
                <div className="text-[9.5px] text-emerald-300">
                  {t("Saved:", "Tersimpan:")}{" "}
                  <span className="font-mono">{savedSkillResult.detail.slug}</span> (
                  {savedSkillResult.playbook.parameters.length} {t("params", "parameter")},{" "}
                  {savedSkillResult.playbook.steps.length} {t("steps", "langkah")})
                </div>
              ) : null}

              {lastReplayResult ? (
                <div
                  className={`space-y-1 rounded border p-1.5 text-[9.5px] ${
                    lastReplayResult.ok
                      ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                      : "border-amber-500/35 bg-amber-500/10 text-amber-200"
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>
                      {lastReplayResult.ok
                        ? t(
                            `Replay OK (${lastReplayResult.completedSteps}/${lastReplayResult.totalSteps})`,
                            `Replay Berhasil (${lastReplayResult.completedSteps}/${lastReplayResult.totalSteps})`,
                          )
                        : t(
                            `Stopped at step ${(lastReplayResult.failedAtStep ?? 0) + 1}`,
                            `Berhenti di langkah ${(lastReplayResult.failedAtStep ?? 0) + 1}`,
                          )}
                    </span>
                    <span className="font-mono">{lastReplayResult.durationMs}ms · 0 LLM tokens</span>
                  </div>
                  {lastReplayResult.error ? (
                    <div className="text-rose-300">{lastReplayResult.error}</div>
                  ) : null}
                  {lastReplayResult.failedAtStep !== null ? (
                    <button
                      type="button"
                      disabled={runningSkill}
                      onClick={() => void handleRunRecordedSkill(lastReplayResult.failedAtStep ?? 0)}
                      className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-0.5 text-[9.5px] font-semibold"
                    >
                      <Play className="h-2.5 w-2.5" />
                      {t(
                        `Resume from step ${lastReplayResult.failedAtStep + 1}`,
                        `Lanjutkan dari langkah ${lastReplayResult.failedAtStep + 1}`,
                      )}
                    </button>
                  ) : null}
                  {lastReplayResult.repairedPatches.length > 0 ? (
                    <div className="space-y-1 border-t border-white/10 pt-1">
                      <div className="flex items-center gap-1 font-semibold text-sky-300">
                        <Wrench className="h-3 w-3" />
                        {t(
                          `Auto-Repair recovered ${lastReplayResult.repairedPatches.length} drifted selector(s)`,
                          `Auto-Repair memulihkan ${lastReplayResult.repairedPatches.length} selektor berubah`,
                        )}
                      </div>
                      {lastReplayResult.repairedPatches.map((p) => (
                        <div
                          key={`${p.stepIndex}-${p.newSelector}`}
                          className="truncate font-mono text-[9px]"
                        >
                          #{p.stepIndex + 1}: {p.oldSelector} → {p.newSelector}
                        </div>
                      ))}
                      {lastReplayResult.patchApplied ? (
                        <div className="inline-flex items-center gap-1 text-emerald-300">
                          <Check className="h-3 w-3" />
                          {t("Patch applied to SKILL.md", "Patch diterapkan ke SKILL.md")}
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={applyingRepair}
                          onClick={() => void handleApplyAutoRepair()}
                          className="sapbot-linear-cta inline-flex items-center gap-1 rounded px-2 py-0.5 text-[9.5px] font-semibold disabled:opacity-50"
                        >
                          <Wrench className="h-2.5 w-2.5" />
                          {applyingRepair
                            ? t("Applying...", "Menerapkan...")
                            : t("Apply Patch to SKILL.md", "Terapkan Patch ke SKILL.md")}
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {browserSnapshot ? (
          <div className="k3-elevated max-h-24 overflow-y-auto rounded p-1.5 text-[10px]">
            <div className="font-semibold text-emerald-300">{browserSnapshot.title}</div>
            {browserSnapshot.elements.slice(0, 8).map((el) => (
              <button
                key={`${el.index}-${el.selector}`}
                type="button"
                onClick={() => setAutomationSelector(el.selector)}
                className="block w-full truncate text-left font-mono text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
              >
                [{el.tag}] {el.text || el.selector}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {isRemoteHost ? (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[10.5px] text-sky-200">
          {t(
            "VPS Playwright Browser runs on the remote host and streams live frames below. Enable Takeover or Interact to click, scroll, and type directly.",
            "VPS Playwright Browser berjalan di host remote dan menayangkan frame langsung di bawah. Aktifkan Alih Kendali atau Kendalikan untuk klik, gulir, dan mengetik langsung.",
          )}
        </div>
      ) : null}

      {browserError ? <p className="text-xs text-rose-400">{browserError}</p> : null}

      <div
        ref={(el) => {
          browserSlotRef.current = el;
          if (externalBrowserSlotRef) {
            externalBrowserSlotRef.current = el;
          }
        }}
        className="k3-surface flex min-h-[240px] flex-1 flex-col items-center justify-center overflow-hidden rounded-xl text-center text-xs text-[var(--k3-text-tertiary)]"
      >
        {isRemoteHost ? (
          activeBrowserTab?.pipOpen ? (
            <div className="p-4 text-xs text-[var(--k3-text-tertiary)]">
              {t("VPS browser popped out into floating viewer.", "Browser VPS dibuka di jendela mengambang.")}
            </div>
          ) : (
            <RemoteBrowserViewport
              browserActive={browserActive}
              browserState={browserState}
              activeTabId={activeBrowserTab?.tabId}
              takeoverActive={Boolean(activeBrowserTab?.takeoverActive)}
              recording={Boolean(activeBrowserTab?.recording)}
              onStateUpdated={(next) => {
                onChangeBrowserState(next);
                onChangeBrowserActive(next.open);
                if (next.url) onChangeBrowserUrl(next.url);
              }}
              onError={(msg) => onChangeBrowserError(msg)}
            />
          )
        ) : !browserActive ? (
          t(
            "Click Launch to attach native multi-tab Chromium view.",
            "Klik Jalankan untuk menyematkan tampilan Chromium multi-tab asli.",
          )
        ) : activeBrowserTab?.pipOpen ? (
          t(
            "Tab popped out into floating Picture-in-Picture window.",
            "Tab dibuka sebagai jendela Picture-in-Picture mengambang.",
          )
        ) : (
          t("Browser attached", "Peramban terpasang")
        )}
      </div>

      <SkillStudioModal
        open={Boolean(studioSkillPath)}
        skillPath={studioSkillPath}
        agents={agents}
        defaultAgentId={activeAgentId}
        onClose={() => setStudioSkillPath(null)}
        onSaved={(updated) => {
          setSavedSkillResult((prev) => (prev ? { ...prev, detail: updated } : prev));
        }}
      />
    </div>
  );
}
