import type {
  Agent,
  Channel,
  HostBridgeInfo,
  InitOwnerAccountInput,
  MacNodeStatus,
  McpServer,
  MessagingBridge,
  PersonalSettings,
  ProviderAvailability,
  ProviderCredentialSummary,
  RoutineItem,
  ServerSettings,
  SystemMetrics,
  ThemePalette,
  UpdateAgentInput,
  VaultItem,
  WebhookRoute,
  Workflow,
} from "@sapbot/contracts";
import { ArrowLeft, Search, X } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppInfo, RemoteConnectionState } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n";
import { AppearanceTab } from "./settings/personal/AppearanceTab.js";
import { AppBehaviorTab, ComputerUseTab, UpdatesTab } from "./settings/personal/ComputerAndUpdatesTab.js";
import { GeneralTab } from "./settings/personal/GeneralTab.js";
import { NotificationsTab } from "./settings/personal/NotificationsTab.js";
import {
  MobileConnectTab,
  ProfileTab,
  ServerSecurityAccessSection,
} from "./settings/personal/ProfileAndMobileTab.js";
import { VoiceTab } from "./settings/personal/VoiceTab.js";
import { BrowserProfilesSection, ConnectorsSection } from "./settings/server/ConnectorsAndBrowserSection.js";
import {
  HostAgentDefaultsSection,
  HostGeneralSection,
  HostMemorySection,
  HostPersonalitySection,
} from "./settings/server/HostAndAgentDefaultsSection.js";
import { McpServersSection, ProvidersSection } from "./settings/server/ProvidersSection.js";
import { AuditLogSection, RoutinesSummarySection } from "./settings/server/RoutinesAndAuditSection.js";
import {
  HostedSitesSection,
  ImportHistorySection,
  StorageSection,
  TransferBackupSection,
} from "./settings/server/SitesAndStorageSection.js";
import { RemoteDesktopSecuritySection, VaultSection } from "./settings/server/VaultAndSecuritySection.js";
import {
  buildNavMetaId,
  localizeSettingsNavItem,
  PERSONAL_NAV_ITEMS,
  type PersonalTabId,
  SEARCH_INDEX,
  SERVER_NAV_ITEMS,
  type ServerSectionId,
} from "./settings/settings-nav.js";
import { K3SegmentControl, K3StatusDot } from "./ui/HorizonPrimitives";

export type { PersonalTabId, ServerSectionId };

interface SettingsPageProps {
  initialMode: "personal" | "server";
  initialPersonalTab?: PersonalTabId;
  initialServerSection?: ServerSectionId;
  personalSettings: PersonalSettings;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  appInfo: AppInfo | null;
  bridgeInfo: HostBridgeInfo | null;
  onRotateBridgeToken: (adminPin?: string) => Promise<void>;
  onSetBridgePaused: (paused: boolean, adminPin?: string) => Promise<void>;
  onSetBridgeAdminPin: (pin: string, ownerPassword?: string, currentPin?: string) => Promise<void>;
  onClearBridgeAdminPin: (currentPin?: string) => Promise<void>;
  onInitOwnerAccount?: (input: InitOwnerAccountInput, adminPin?: string) => Promise<void>;
  providers: ProviderAvailability[];
  credentials: ProviderCredentialSummary[];
  onSaveCredential: (input: {
    providerId: string;
    apiKey?: string;
    baseUrl?: string;
    defaultModel?: string;
  }) => Promise<void>;
  onInstallCli: (providerId: string) => Promise<{ ok: boolean; output: string }>;
  onRemoveCli?: (providerId: string) => Promise<{ ok: boolean; output: string }>;
  onImportCliHistory: (agentId: string) => Promise<string>;
  agents: Agent[];
  channels: Channel[];
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onEditAgent?: (agent: Agent) => void;
  onDeleteAgent?: (agentId: string) => Promise<void>;
  onDuplicateAgent?: (agentId: string) => Promise<void>;
  themes: ThemePalette[];
  activeThemeId: string;
  onSelectTheme: (themeId: string) => Promise<void>;
  mcpServers: McpServer[];
  vaultItems: VaultItem[];
  routines: RoutineItem[];
  workflows: Workflow[];
  webhooks: WebhookRoute[];
  bridges: MessagingBridge[];
  remoteState?: RemoteConnectionState | null;
  onOpenServerSwitcher?: () => void;
  onOpenRemoteDesktop?: () => void;
  onOpenAutomationHub?: () => void;
  onRefreshAutomationData: () => Promise<void>;
  onRefreshProviders?: (forceRefresh?: boolean) => Promise<void> | void;
  onBackToWorkspace: () => void;
}

export function SettingsPage({
  initialMode,
  initialPersonalTab,
  initialServerSection,
  personalSettings,
  onUpdatePersonal,
  serverSettings,
  onUpdateServer,
  appInfo,
  bridgeInfo,
  onRotateBridgeToken,
  onSetBridgePaused,
  onSetBridgeAdminPin,
  onClearBridgeAdminPin,
  onInitOwnerAccount,
  providers,
  credentials,
  onSaveCredential,
  onInstallCli,
  onRemoveCli,
  onImportCliHistory,
  agents,
  channels,
  onUpdateAgent,
  onEditAgent,
  onDeleteAgent,
  onDuplicateAgent,
  themes,
  activeThemeId,
  onSelectTheme,
  mcpServers,
  vaultItems,
  routines,
  workflows,
  webhooks,
  bridges,
  remoteState,
  onOpenServerSwitcher,
  onOpenRemoteDesktop,
  onOpenAutomationHub,
  onRefreshAutomationData,
  onRefreshProviders,
  onBackToWorkspace,
}: SettingsPageProps): React.JSX.Element {
  const isRemote = Boolean(remoteState && remoteState.activeServerId !== "local");
  const isRemoteLinux = isRemote || appInfo?.platform === "linux" || bridgeInfo?.platform === "linux";
  const localDesktopPlatform =
    !isRemote && appInfo?.platform
      ? appInfo.platform
      : typeof navigator !== "undefined" && navigator.userAgent.toLowerCase().includes("windows")
        ? "win32"
        : "darwin";
  const hostLabelEn = isRemote
    ? "VPS"
    : appInfo?.platform === "darwin"
      ? "Mac"
      : appInfo?.platform === "win32"
        ? "Windows"
        : "computer";
  const hostLabelId = isRemote
    ? "VPS"
    : appInfo?.platform === "darwin"
      ? "Mac"
      : appInfo?.platform === "win32"
        ? "Windows"
        : "komputer";
  const rdTarget = isRemote ? ("host" as const) : undefined;
  const normalizeServerSection = (section?: ServerSectionId): ServerSectionId => {
    if (!section) return "general";
    if (section === "personality") return "general";
    if (section === "import") return "transfer";
    return section;
  };
  const [mode, setMode] = useState<"personal" | "server">(initialMode);
  const [personalTab, setPersonalTab] = useState<PersonalTabId>(initialPersonalTab ?? "general");
  const [serverSection, setServerSection] = useState<ServerSectionId>(() =>
    normalizeServerSection(initialServerSection),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [statusBanner, setStatusBanner] = useState<{
    type: "error" | "success" | "info";
    text: string;
  } | null>(null);

  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [cuaStatus, setCuaStatus] = useState<{ enabled: boolean; platform: string }>({
    enabled: false,
    platform: "darwin",
  });
  const [localMacPersonal, setLocalMacPersonal] = useState<PersonalSettings | null>(null);
  const [macNodeStatus, setMacNodeStatus] = useState<MacNodeStatus | null>(null);
  const debounceTimersRef = useRef<Record<string, { timer: number; fn: () => void }>>({});
  const notifyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (initialPersonalTab) {
      setPersonalTab(initialPersonalTab);
    }
  }, [initialPersonalTab]);

  useEffect(() => {
    if (initialServerSection) {
      setServerSection(normalizeServerSection(initialServerSection));
    }
  }, [initialServerSection]);

  const activeServerId = remoteState?.activeServerId ?? "local";

  useEffect(() => {
    setMetrics(null);
    setCuaStatus({ enabled: false, platform: localDesktopPlatform });
    if (!isRemote || !window.sapbot.remote) {
      setLocalMacPersonal(null);
      setMacNodeStatus(null);
      return;
    }
    let cancelled = false;
    void window.sapbot.remote
      .getLocalPersonalSettings()
      .then((res) => {
        if (!cancelled) setLocalMacPersonal(res);
      })
      .catch(() => {});
    void window.sapbot.remote
      .getMacNodeStatus()
      .then((res) => {
        if (!cancelled) setMacNodeStatus(res.status);
      })
      .catch(() => {});
    const offMacNode = window.sapbot.remote.onMacNodeState((res) => {
      if (!cancelled) setMacNodeStatus(res.status);
    });
    return () => {
      cancelled = true;
      offMacNode();
    };
  }, [isRemote, activeServerId, localDesktopPlatform]);

  useEffect(() => {
    let cancelled = false;
    void window.sapbot
      .getComputerUseStatus()
      .then((status) => {
        if (!cancelled) setCuaStatus(status);
      })
      .catch(() => {});
    void window.sapbot
      .getSystemMetrics()
      .then((nextMetrics) => {
        if (!cancelled) setMetrics(nextMetrics);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeServerId]);

  useEffect(() => {
    return () => {
      const pending = Object.values(debounceTimersRef.current);
      debounceTimersRef.current = {};
      for (const entry of pending) {
        window.clearTimeout(entry.timer);
        try {
          entry.fn();
        } catch {
          // Ignore unmount flush rejection
        }
      }
      if (notifyTimerRef.current !== null) {
        window.clearTimeout(notifyTimerRef.current);
        notifyTimerRef.current = null;
      }
    };
  }, []);

  const macBehaviorSettings = (isRemote ? localMacPersonal : null) ?? personalSettings;
  const updateMacAppBehavior = async (patch: Partial<PersonalSettings>) => {
    if (isRemote && window.sapbot.remote?.updateLocalPersonalSettings) {
      const updated = await window.sapbot.remote.updateLocalPersonalSettings(patch);
      setLocalMacPersonal(updated);
      return;
    }
    await onUpdatePersonal(patch);
  };

  const scheduleDebouncedUpdate = (key: string, fn: () => void, delayMs = 300) => {
    const existing = debounceTimersRef.current[key];
    if (existing !== undefined) {
      window.clearTimeout(existing.timer);
    }
    const timer = window.setTimeout(() => {
      delete debounceTimersRef.current[key];
      fn();
    }, delayMs);
    debounceTimersRef.current[key] = { timer, fn };
  };

  const flushDebouncedUpdate = (key: string, fn: () => void) => {
    const existing = debounceTimersRef.current[key];
    if (existing !== undefined) {
      window.clearTimeout(existing.timer);
      delete debounceTimersRef.current[key];
    }
    fn();
  };

  const notify = (msg: string, level?: "error" | "success" | "info") => {
    const inferredLevel: "error" | "success" | "info" =
      level ??
      (/failed|error|denied|invalid|mismatch|required|must be|cannot|unable|timeout|timed out|gagal|ditolak|salah|tidak valid|tidak cocok|wajib|harus|tidak dapat/i.test(
        msg,
      )
        ? "error"
        : "success");
    const nextBanner = { type: inferredLevel, text: msg };
    setStatusBanner(nextBanner);
    if (notifyTimerRef.current !== null) window.clearTimeout(notifyTimerRef.current);
    if (inferredLevel !== "error") {
      notifyTimerRef.current = window.setTimeout(() => {
        setStatusBanner((prev) => (prev?.text === msg && prev?.type === inferredLevel ? null : prev));
      }, 4200);
    }
  };

  const { strings } = useI18n();
  const isId = personalSettings.language === "id";
  const t = (en: string, id: string) => (isId ? id : en);

  const navMetaId = useMemo(
    () => buildNavMetaId(strings.agents, strings.hostedSites),
    [strings.agents, strings.hostedSites],
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter((row) => {
      return (
        row.title.toLowerCase().includes(q) ||
        row.titleId.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        row.descriptionId.toLowerCase().includes(q) ||
        row.keywords.toLowerCase().includes(q)
      );
    });
  }, [searchQuery]);

  const activeHeader = useMemo(() => {
    if (mode === "personal") {
      const found = PERSONAL_NAV_ITEMS.find((i) => i.id === personalTab) ?? {
        id: "general",
        label: "General",
        description: "",
      };
      return localizeSettingsNavItem(
        found as { id: string; label: string; description: string; group?: string },
        "personal",
        isId,
        navMetaId,
      );
    }
    const found = SERVER_NAV_ITEMS.find((i) => i.id === serverSection) ?? {
      id: "general",
      label: "General",
      description: "",
    };
    return localizeSettingsNavItem(
      found as { id: string; label: string; description: string; group?: string },
      "server",
      isId,
      navMetaId,
    );
  }, [mode, personalTab, serverSection, isId, navMetaId]);

  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-hidden text-[var(--k3-text-primary)]">
      <aside className="k3-pane flex w-[252px] shrink-0 flex-col overflow-hidden select-none">
        <div className="space-y-2.5 border-b border-[var(--k3-border-subtle)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onBackToWorkspace}
              className="no-drag inline-flex shrink-0 items-center gap-1.5 rounded-[8px] px-2 py-1 text-xs font-medium text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t("Back to Chat", "Kembali ke Obrolan")}</span>
            </button>
            <span className="max-w-[104px] truncate rounded-[6px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--k3-text-secondary)]">
              {mode === "personal" ? t("Personal", "Pribadi") : serverSettings.computerName}
            </span>
          </div>

          <div className="no-drag">
            <K3SegmentControl
              value={mode}
              onChange={setMode}
              fullWidth
              options={[
                { id: "personal", label: t("Personal", "Pribadi") },
                {
                  id: "server",
                  label: isRemote ? t("VPS Host", "Host VPS") : t("This Computer", "Komputer Ini"),
                },
              ]}
            />
          </div>

          <div className="no-drag relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[var(--k3-text-tertiary)]" />
            <input
              aria-label={t("Search settings...", "Cari pengaturan...")}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("Search settings...", "Cari pengaturan...")}
              className="k3-input w-full py-1.5 pr-8 pl-8 text-xs"
            />
            {searchQuery.trim() ? (
              <button
                type="button"
                aria-label={t("Clear search", "Hapus pencarian")}
                onClick={() => setSearchQuery("")}
                className="absolute top-1.5 right-2 rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </div>

          {searchQuery.trim() ? (
            searchResults.length > 0 ? (
              <div className="k3-surface no-drag max-h-52 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto p-1 shadow-xl">
                {searchResults.map((row, idx) => {
                  const displayTitle = isId ? row.titleId : row.title;
                  const displayDescription = isId ? row.descriptionId : row.description;
                  return (
                    <button
                      key={`${row.tab}-${idx}`}
                      type="button"
                      onClick={() => {
                        setMode(row.mode);
                        if (row.mode === "personal") {
                          setPersonalTab(row.tab as PersonalTabId);
                        } else {
                          setServerSection(normalizeServerSection(row.tab as ServerSectionId));
                        }
                        setSearchQuery("");
                      }}
                      className="k3-row-hover flex w-full flex-col rounded-[7px] px-2.5 py-1.5 text-left"
                    >
                      <span className="text-xs font-medium text-[#8A94E8]">{displayTitle}</span>
                      <span className="line-clamp-1 text-[10px] text-[var(--k3-text-secondary)]">
                        {displayDescription}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="k3-surface no-drag flex flex-col items-center gap-1.5 rounded-xl px-3 py-3 text-center text-[11px] text-[var(--k3-text-secondary)]">
                <span>
                  {t(
                    `No matching settings for "${searchQuery.trim()}".`,
                    `Tidak ada pengaturan yang cocok dengan "${searchQuery.trim()}".`,
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="text-[10.5px] font-medium text-sky-400 hover:text-sky-300"
                >
                  {t("Clear search", "Hapus pencarian")}
                </button>
              </div>
            )
          ) : null}
        </div>

        <div className="no-drag flex-1 space-y-0.5 overflow-y-auto p-2.5">
          {mode === "personal"
            ? PERSONAL_NAV_ITEMS.map((rawItem, idx) => {
                const item = localizeSettingsNavItem(rawItem, "personal", isId, navMetaId);
                const prevRaw = idx > 0 ? PERSONAL_NAV_ITEMS[idx - 1] : undefined;
                const prevGroup = prevRaw
                  ? localizeSettingsNavItem(prevRaw, "personal", isId, navMetaId).group
                  : undefined;
                const Icon = item.icon;
                const showGroupHeader = item.group && item.group !== prevGroup;
                const active = personalTab === item.id;
                return (
                  <div key={item.id}>
                    {showGroupHeader ? <div className="k3-eyebrow mt-3 mb-1 px-2.5">{item.group}</div> : null}
                    <button
                      type="button"
                      onClick={() => setPersonalTab(item.id)}
                      className={`relative flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-left text-xs font-medium transition ${
                        active
                          ? "bg-[var(--k3-bg-hover)] font-semibold text-[var(--k3-text-primary)]"
                          : "text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
                      }`}
                    >
                      {active && (
                        <span className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-[#5E6AD2]" />
                      )}
                      <Icon className="h-4 w-4 shrink-0 text-[var(--k3-text-secondary)]" />
                      <span>{item.label}</span>
                    </button>
                  </div>
                );
              })
            : SERVER_NAV_ITEMS.map((rawItem, idx) => {
                const item = localizeSettingsNavItem(rawItem, "server", isId, navMetaId);
                const prevRaw = idx > 0 ? SERVER_NAV_ITEMS[idx - 1] : undefined;
                const prevGroup = prevRaw
                  ? localizeSettingsNavItem(prevRaw, "server", isId, navMetaId).group
                  : undefined;
                const Icon = item.icon;
                const showGroupHeader = item.group && item.group !== prevGroup;
                const active = serverSection === item.id;
                return (
                  <div key={item.id}>
                    {showGroupHeader ? <div className="k3-eyebrow mt-3 mb-1 px-2.5">{item.group}</div> : null}
                    <button
                      type="button"
                      onClick={() => setServerSection(item.id)}
                      className={`relative flex w-full items-center gap-2.5 rounded-[8px] px-3 py-2 text-left text-xs font-medium transition ${
                        active
                          ? "bg-[var(--k3-bg-hover)] font-semibold text-[var(--k3-text-primary)]"
                          : "text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
                      }`}
                    >
                      {active && (
                        <span className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-[#5E6AD2]" />
                      )}
                      <Icon className="h-4 w-4 shrink-0 text-[var(--k3-text-secondary)]" />
                      <span>{item.label}</span>
                    </button>
                  </div>
                );
              })}
        </div>

        {bridgeInfo && (
          <div className="no-drag border-t border-[var(--k3-border-subtle)] p-3">
            <div className="k3-surface px-3 py-2">
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#2CE58B]">
                <K3StatusDot tone="healthy" />
                <span>HostBridge :{bridgeInfo.port}</span>
              </div>
              {bridgeInfo.lanUrls[0] && (
                <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--k3-text-secondary)]">
                  {bridgeInfo.lanUrls[0]}
                </div>
              )}
            </div>
          </div>
        )}
      </aside>

      <main className="k3-pane no-drag flex-1 overflow-y-auto px-7 pt-6 pb-14">
        <div
          className={`mx-auto space-y-6 ${
            mode === "server" &&
            [
              "providers",
              "connectors",
              "mcp",
              "vault",
              "routines",
              "audit",
              "storage",
              "sites",
              "browser-profiles",
            ].includes(serverSection)
              ? "max-w-6xl"
              : "max-w-3xl"
          }`}
        >
          <header className="flex items-start justify-between gap-3 border-b border-[var(--k3-border-subtle)] pb-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="k3-eyebrow">
                  {mode === "personal" ? strings.personalSettings : serverSettings.computerName}
                </span>
              </div>
              <h1 className="mt-1.5 text-xl font-bold text-[var(--k3-text-primary)]">{activeHeader.label}</h1>
              <p className="mt-0.5 text-xs text-[var(--k3-text-secondary)]">{activeHeader.description}</p>
            </div>
            {statusBanner ? (
              <div
                role={statusBanner.type === "error" ? "alert" : "status"}
                className={`flex max-w-md items-center gap-2 rounded-[9px] border px-3 py-1.5 text-xs font-medium ${
                  statusBanner.type === "error"
                    ? "k3-badge-danger"
                    : statusBanner.type === "info"
                      ? "border-sky-500/35 bg-sky-500/10 text-sky-200"
                      : "k3-badge-safe"
                }`}
              >
                <span className="min-w-0 flex-1 break-words">{statusBanner.text}</span>
                <button
                  type="button"
                  onClick={() => setStatusBanner(null)}
                  aria-label={t("Dismiss notification", "Tutup notifikasi")}
                  className="shrink-0 rounded p-0.5 opacity-80 transition hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}
          </header>

          {mode === "personal" && personalTab === "general" ? (
            <GeneralTab
              personalSettings={personalSettings}
              onUpdatePersonal={onUpdatePersonal}
              platform={localDesktopPlatform}
            />
          ) : null}

          {mode === "personal" && personalTab === "appearance" ? (
            <AppearanceTab
              personalSettings={personalSettings}
              onUpdatePersonal={onUpdatePersonal}
              platform={localDesktopPlatform}
              agents={agents}
              onUpdateAgent={onUpdateAgent}
              themes={themes}
              activeThemeId={activeThemeId}
              onSelectTheme={onSelectTheme}
            />
          ) : null}

          {mode === "personal" && personalTab === "notifications" ? (
            <NotificationsTab
              personalSettings={personalSettings}
              serverSettings={serverSettings}
              platform={localDesktopPlatform}
              onUpdatePersonal={onUpdatePersonal}
              agents={agents}
              onUpdateAgent={onUpdateAgent}
              onNotify={notify}
            />
          ) : null}

          {mode === "personal" && personalTab === "voice" ? (
            <VoiceTab
              personalSettings={personalSettings}
              serverSettings={serverSettings}
              onUpdatePersonal={onUpdatePersonal}
              agents={agents}
              providers={providers}
              credentials={credentials}
              vaultItems={vaultItems}
              onSaveCredential={onSaveCredential}
              onRefreshAutomationData={onRefreshAutomationData}
              isRemote={isRemote}
              platform={localDesktopPlatform}
              hostLabelEn={hostLabelEn}
              hostLabelId={hostLabelId}
              onNotify={notify}
            />
          ) : null}

          {mode === "personal" && personalTab === "profile" ? (
            <ProfileTab
              personalSettings={personalSettings}
              onUpdatePersonal={onUpdatePersonal}
              agents={agents}
              channels={channels}
              workflows={workflows}
              routines={routines}
              scheduleDebouncedUpdate={scheduleDebouncedUpdate}
              flushDebouncedUpdate={flushDebouncedUpdate}
            />
          ) : null}

          {mode === "personal" && personalTab === "mobile-connect" ? (
            <MobileConnectTab
              bridgeInfo={bridgeInfo}
              isRemote={isRemote}
              activeServerId={activeServerId}
              platform={localDesktopPlatform}
              onRotateBridgeToken={onRotateBridgeToken}
              onSetBridgePaused={onSetBridgePaused}
              onSetBridgeAdminPin={onSetBridgeAdminPin}
              onClearBridgeAdminPin={onClearBridgeAdminPin}
              onInitOwnerAccount={onInitOwnerAccount}
              onOpenSecuritySettings={() => {
                setMode("server");
                setServerSection("security");
              }}
              onNotify={notify}
            />
          ) : null}

          {mode === "personal" && personalTab === "app-behavior" ? (
            <AppBehaviorTab
              isRemote={isRemote}
              localPlatform={localDesktopPlatform}
              personalSettings={personalSettings}
              macBehaviorSettings={macBehaviorSettings}
              onUpdatePersonal={onUpdatePersonal}
              updateMacAppBehavior={updateMacAppBehavior}
            />
          ) : null}

          {mode === "personal" && personalTab === "computer-use" ? (
            <ComputerUseTab
              isRemoteLinux={isRemoteLinux}
              cuaStatus={cuaStatus}
              onCuaStatusChange={setCuaStatus}
              onNotify={notify}
            />
          ) : null}

          {mode === "personal" && personalTab === "updates" ? (
            <UpdatesTab
              personalSettings={personalSettings}
              onUpdatePersonal={onUpdatePersonal}
              appInfo={appInfo}
              isRemote={isRemote}
              remoteState={remoteState}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "general" ? (
            <div className="space-y-6">
              <HostGeneralSection
                serverSettings={serverSettings}
                appInfo={appInfo}
                onUpdateServer={onUpdateServer}
                scheduleDebouncedUpdate={scheduleDebouncedUpdate}
                flushDebouncedUpdate={flushDebouncedUpdate}
              />
              <HostPersonalitySection
                serverSettings={serverSettings}
                onUpdateServer={onUpdateServer}
                scheduleDebouncedUpdate={scheduleDebouncedUpdate}
                flushDebouncedUpdate={flushDebouncedUpdate}
              />
            </div>
          ) : null}

          {mode === "server" && serverSection === "security" ? (
            <ServerSecurityAccessSection
              bridgeInfo={bridgeInfo}
              serverSettings={serverSettings}
              onUpdateServer={onUpdateServer}
              isRemote={isRemote}
              activeServerId={activeServerId}
              platform={localDesktopPlatform}
              onRotateBridgeToken={onRotateBridgeToken}
              onSetBridgePaused={onSetBridgePaused}
              onSetBridgeAdminPin={onSetBridgeAdminPin}
              onClearBridgeAdminPin={onClearBridgeAdminPin}
              onInitOwnerAccount={onInitOwnerAccount}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "agents" ? (
            <HostAgentDefaultsSection
              serverSettings={serverSettings}
              onUpdateServer={onUpdateServer}
              agents={agents}
              providers={providers}
              onEditAgent={onEditAgent}
              onDeleteAgent={onDeleteAgent}
              onDuplicateAgent={onDuplicateAgent}
              hostLabelEn={hostLabelEn}
              hostLabelId={hostLabelId}
              scheduleDebouncedUpdate={scheduleDebouncedUpdate}
              flushDebouncedUpdate={flushDebouncedUpdate}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "memory" ? (
            <HostMemorySection serverSettings={serverSettings} onUpdateServer={onUpdateServer} />
          ) : null}

          {mode === "server" && serverSection === "providers" ? (
            <ProvidersSection
              serverSettings={serverSettings}
              onUpdateServer={onUpdateServer}
              agents={agents}
              providers={providers}
              credentials={credentials}
              vaultItems={vaultItems}
              isRemoteLinux={isRemoteLinux}
              onSaveCredential={onSaveCredential}
              onInstallCli={onInstallCli}
              onRemoveCli={onRemoveCli}
              onRefreshAutomationData={onRefreshAutomationData}
              onRefreshProviders={onRefreshProviders}
              scheduleDebouncedUpdate={scheduleDebouncedUpdate}
              flushDebouncedUpdate={flushDebouncedUpdate}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "mcp" ? (
            <McpServersSection
              mcpServers={mcpServers}
              onRefreshAutomationData={onRefreshAutomationData}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "vault" ? (
            <VaultSection
              agents={agents}
              vaultItems={vaultItems}
              onRefreshAutomationData={onRefreshAutomationData}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "desktop" ? (
            <RemoteDesktopSecuritySection
              serverSettings={serverSettings}
              onUpdateServer={onUpdateServer}
              isRemoteLinux={isRemoteLinux}
              rdTarget={rdTarget}
              onOpenRemoteDesktop={onOpenRemoteDesktop}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "browser-profiles" ? (
            <BrowserProfilesSection
              hostKey={remoteState?.activeServerId ?? "local"}
              serverSettings={serverSettings}
              vaultItems={vaultItems}
              onUpdateServer={onUpdateServer}
              onRefreshAutomationData={onRefreshAutomationData}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "connectors" ? (
            <ConnectorsSection isRemote={isRemote} macNodeStatus={macNodeStatus} onNotify={notify} />
          ) : null}

          {mode === "server" && serverSection === "storage" ? (
            <StorageSection
              metrics={metrics}
              agents={agents}
              appInfo={appInfo}
              isRemote={isRemote}
              onNotify={notify}
            />
          ) : null}

          {mode === "server" && serverSection === "sites" ? (
            <HostedSitesSection appInfo={appInfo} isRemote={isRemote} onNotify={notify} />
          ) : null}

          {mode === "server" && serverSection === "transfer" ? (
            <div className="space-y-6">
              <TransferBackupSection
                serverSettings={serverSettings}
                appInfo={appInfo}
                isRemote={isRemote}
                remoteState={remoteState}
                onOpenServerSwitcher={onOpenServerSwitcher}
                onRefreshAutomationData={onRefreshAutomationData}
                onNotify={notify}
              />
              <ImportHistorySection
                agents={agents}
                isRemote={isRemote}
                onImportCliHistory={onImportCliHistory}
                onNotify={notify}
              />
            </div>
          ) : null}

          {mode === "server" && serverSection === "routines" ? (
            <RoutinesSummarySection
              routines={routines}
              webhooks={webhooks}
              bridges={bridges}
              onOpenAutomationHub={onOpenAutomationHub}
            />
          ) : null}

          {mode === "server" && serverSection === "audit" ? (
            <AuditLogSection bridgeInfo={bridgeInfo} isRemote={isRemote} onNotify={notify} />
          ) : null}
        </div>
      </main>
    </div>
  );
}
