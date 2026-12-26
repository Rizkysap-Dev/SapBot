import type {
  Agent,
  AgentDataTableSummary,
  AgentGovernanceDraft,
  AgentMailItem,
  AttachmentRef,
  BrowserProfileItem,
  Channel,
  ConnectorVaultEntry,
  MemoryItem,
  ProviderAccount,
  ProviderAvailability,
  RoutineItem,
  SharedKvItem,
  SkillSummary,
  UpdateAgentInput,
  UsageSummary,
  VaultItem,
  WorkspaceFileEntry,
} from "@sapbot/contracts";
import { Brain, Clock, FileText, Folder, Globe, Mic, PanelRightOpen, Settings2, X } from "lucide-react";
import { type FormEvent, type MutableRefObject, memo, useCallback, useEffect, useRef, useState } from "react";
import type { EmbeddedBrowserState } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n";
import { buildPreviewAttachmentFromFilePreview } from "../utils/attachmentStaging.js";
import { AttachmentPreviewModal } from "./AttachmentPreviewModal.js";
import { resolveAgentAccentColor } from "./BotAvatar.js";
import { ActivityTab } from "./inspector/ActivityTab.js";
import { AdvancedSubPage } from "./inspector/AdvancedSubPage.js";
import { AgentDataTablesSubPage } from "./inspector/AgentDataTablesSubPage.js";
import { AgentSettingsTab } from "./inspector/AgentSettingsTab.js";
import { BackupModelsSubPage } from "./inspector/BackupModelsSubPage.js";
import { EmbeddedBrowserSubPage } from "./inspector/EmbeddedBrowserSubPage.js";
import { FilesSubPage, type PreviewState } from "./inspector/FilesSubPage.js";
import { FilesTab } from "./inspector/FilesTab.js";
import { FoldersSubPage } from "./inspector/FoldersSubPage.js";
import { MemoriesSubPage } from "./inspector/MemoriesSubPage.js";
import { MemoryTab } from "./inspector/MemoryTab.js";
import { PermissionsSubPage } from "./inspector/PermissionsSubPage.js";
import { RemoteBrowserViewport } from "./inspector/RemoteBrowserViewport.js";
import { RoutinesSubPage } from "./inspector/RoutinesSubPage.js";
import { SharedMailboxKvSubPage } from "./inspector/SharedMailboxKvSubPage.js";
import { SkillsSubPage } from "./inspector/SkillsSubPage.js";
import { Voice3DTab } from "./inspector/Voice3DTab.js";
import { RemoteFolderPickerModal } from "./RemoteFolderPickerModal.js";
import {
  type DynamicInspectorTab,
  InspectorLauncher,
  type InspectorPlusMenuItem,
  ResizableInspectorFrame,
} from "./ResizableInspectorFrame";

export type InspectorSubPage =
  | "root"
  | "permissions"
  | "folders"
  | "backup-models"
  | "advanced"
  | "files"
  | "memories"
  | "skills"
  | "routines"
  | "shared"
  | "data-tables"
  | "browser";

import { scaleBoundsForZoom } from "../utils/platform-labels.js";

export interface RightInspectorProps {
  agent: Agent | null;
  allAgents: Agent[];
  providers: ProviderAvailability[];
  accounts?: ProviderAccount[];
  usageSummary?: UsageSummary | null;
  hiddenModels?: string[];
  browserProfiles?: BrowserProfileItem[];
  isRemote?: boolean;
  platform?: string;
  interfaceZoomPercent?: number | string;
  open: boolean;
  collapsed?: boolean;
  sidebarCollapsed?: boolean;
  contextPercent?: number;
  overlayBlocked: boolean;
  externalFileRequest?: { path: string; nonce: number } | null;
  externalBrowserRequest?: { url: string; nonce: number } | null;
  externalBrowserSlotRef?: MutableRefObject<HTMLDivElement | null>;
  forceBrowserPageNonce?: number;
  forceMemoryPageNonce?: number;
  activeServerId?: string;
  onClose: () => void;
  onToggleCollapse?: () => void;
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onDeleteAgent?: (agentId: string) => Promise<void> | void;
  onStartNewChat: () => Promise<void>;
  onClearHistory: () => Promise<void>;
  onOpenManageProviders: () => void;
  onOpenUsage?: () => void;
  onRefreshProviders?: (forceRefresh?: boolean) => Promise<void> | void;
  liveVoiceMode?: boolean;
  dictating?: boolean;
  onToggleLiveVoice?: () => void;
  onToggleDictation?: () => void;
  governanceDrafts?: AgentGovernanceDraft[];
  onReviewGovernanceDraft?: (draft: AgentGovernanceDraft) => void;
}

type AgentRootTab = "aktivitas" | "berkas" | "memori" | "suara" | "mesin";

export const RightInspector = memo(function RightInspector({
  activeServerId = "local",
  agent,
  allAgents,
  providers,
  accounts = [],
  usageSummary = null,
  hiddenModels,
  browserProfiles = [],
  isRemote = false,
  platform: _platform,
  interfaceZoomPercent = 100,
  open,
  collapsed = false,
  sidebarCollapsed = false,
  contextPercent = 0,
  overlayBlocked,
  externalFileRequest,
  externalBrowserRequest,
  externalBrowserSlotRef,
  forceBrowserPageNonce = 0,
  forceMemoryPageNonce = 0,
  onClose,
  onToggleCollapse,
  onUpdateAgent,
  onDeleteAgent,
  onStartNewChat,
  onClearHistory,
  governanceDrafts = [],
  onReviewGovernanceDraft,
  onOpenManageProviders,
  onOpenUsage,
  onRefreshProviders,
  liveVoiceMode = false,
  dictating = false,
  onToggleLiveVoice,
  onToggleDictation,
}: RightInspectorProps) {
  const { t } = useI18n();
  const isRemoteHost = Boolean(isRemote);
  const [page, setPage] = useState<InspectorSubPage>("root");
  const [rootTab, setRootTab] = useState<AgentRootTab>("aktivitas");
  const [openTabs, setOpenTabs] = useState<AgentRootTab[]>(["aktivitas"]);
  const [remoteFolderOpen, setRemoteFolderOpen] = useState(false);

  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [inspectorError, setInspectorError] = useState<string | null>(null);

  const [subPath, setSubPath] = useState("");
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [transferTargetAgentId, setTransferTargetAgentId] = useState<string>("");
  const [transferToast, setTransferToast] = useState<string | null>(null);

  useEffect(() => {
    if (transferTargetAgentId && agent?.id && transferTargetAgentId === agent.id) {
      setTransferTargetAgentId("");
    }
  }, [agent?.id, transferTargetAgentId]);

  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memorySearchQuery, setMemorySearchQuery] = useState("");
  const [memorySearchHits, setMemorySearchHits] = useState<MemoryItem[] | null>(null);

  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const [mailboxItems, setMailboxItems] = useState<AgentMailItem[]>([]);
  const [sharedKv, setSharedKv] = useState<SharedKvItem[]>([]);
  const [dataTables, setDataTables] = useState<AgentDataTableSummary[]>([]);

  const [browserUrl, setBrowserUrl] = useState("https://github.com");
  const [browserActive, setBrowserActive] = useState(false);
  const [browserState, setBrowserState] = useState<EmbeddedBrowserState | null>(null);
  const [browserProfileId, setBrowserProfileId] = useState("default");
  const [browserError, setBrowserError] = useState<string | null>(null);
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [combinedVaultItems, setCombinedVaultItems] = useState<ConnectorVaultEntry[]>([]);
  const [selectedVaultId, setSelectedVaultId] = useState("");
  const [mediaPreview, setMediaPreview] = useState<{
    att: AttachmentRef;
    initialText?: string;
    initialTruncated?: boolean;
    displayPath?: string;
  } | null>(null);
  const browserSlotRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  const activeBrowserTab =
    browserState?.tabs.find((tb) => tb.tabId === browserState.activeTabId) ?? browserState?.tabs[0] ?? null;
  const activePreviewUrl = activeBrowserTab?.url || browserUrl;
  const activePreviewHost = (() => {
    try {
      return new URL(activePreviewUrl).host || activePreviewUrl;
    } catch {
      return activePreviewUrl;
    }
  })();

  useEffect(() => {
    if (!agent) return;
    setInspectorError(null);
  }, [agent?.id]);

  const openInspectorTab = (tab: AgentRootTab) => {
    setPage("root");
    setOpenTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
    setRootTab(tab);
  };

  const closeInspectorTab = (tab: AgentRootTab) => {
    setOpenTabs((prev) => {
      const next = prev.filter((item) => item !== tab);
      if (rootTab === tab && next.length > 0) {
        const last = next[next.length - 1];
        if (last) setRootTab(last);
      }
      return next;
    });
  };

  const saveToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transferToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (saveToastTimerRef.current) clearTimeout(saveToastTimerRef.current);
      if (transferToastTimerRef.current) clearTimeout(transferToastTimerRef.current);
    };
  }, []);

  const flashSave = (text: string) => {
    setSaveToast(text);
    if (saveToastTimerRef.current) clearTimeout(saveToastTimerRef.current);
    saveToastTimerRef.current = setTimeout(() => {
      setSaveToast((prev) => (prev === text ? null : prev));
    }, 2200);
  };

  const agentId = agent?.id;
  const agentIdRef = useRef(agentId);
  agentIdRef.current = agentId;
  const allAgentsRef = useRef(allAgents);
  allAgentsRef.current = allAgents;
  const tRef = useRef(t);
  tRef.current = t;

  const loadFiles = useCallback(
    async (nextSubPath: string) => {
      if (!agentId) return;
      try {
        setFilesError(null);
        const list = await window.sapbot.listFiles(agentId, nextSubPath || undefined);
        if (agentIdRef.current !== agentId) return;
        setFiles(list);
      } catch (err) {
        if (agentIdRef.current !== agentId) return;
        setFilesError(
          err instanceof Error ? err.message : tRef.current("Failed to list files", "Gagal memuat file"),
        );
      }
    },
    [agentId],
  );

  const loadMemories = useCallback(async () => {
    if (!agentId) return;
    try {
      const items = await window.sapbot.listMemories(agentId);
      if (agentIdRef.current !== agentId) return;
      setMemories(items);
    } catch {
      // Transient load failure handled gracefully without unhandled rejection
    }
  }, [agentId]);

  const loadSkills = useCallback(async () => {
    if (!agentId) return;
    try {
      const list = await window.sapbot.listSkills(agentId);
      if (agentIdRef.current !== agentId) return;
      setSkills(list);
    } catch {
      // Transient load failure handled gracefully
    }
  }, [agentId]);

  const loadRoutines = useCallback(async () => {
    if (!agentId) return;
    try {
      const list = await window.sapbot.listRoutines(agentId);
      if (agentIdRef.current !== agentId) return;
      setRoutines(list);
    } catch {
      // Transient load failure handled gracefully
    }
  }, [agentId]);

  const loadSharedData = useCallback(async () => {
    if (!agentId) return;
    try {
      const [mail, kv] = await Promise.all([
        window.sapbot.listMailbox(agentId),
        window.sapbot.listSharedKv(),
      ]);
      if (agentIdRef.current !== agentId) return;
      setMailboxItems(mail);
      setSharedKv(kv);
      const other = allAgentsRef.current.find((a) => a.id !== agentId);
      if (other) {
        setTransferTargetAgentId((prev) => prev || other.id);
      }
    } catch {
      // Transient load failure handled gracefully
    }
  }, [agentId]);

  const loadAgentDataTables = useCallback(async () => {
    const requestedAgentId = agentId;
    try {
      const tables = await window.sapbot.listAgentDataTables();
      if (requestedAgentId && agentIdRef.current !== requestedAgentId) return;
      setDataTables(tables);
    } catch {
      // Transient load failure handled gracefully
    }
  }, [agentId]);

  useEffect(() => {
    void activeServerId;
    if (!open || !agentId) return;
    let cancelled = false;
    setSubPath("");
    setPreview(null);
    setFiles([]);
    setMemories([]);
    setSkills([]);
    setRoutines([]);
    setMailboxItems([]);
    setSelectedVaultId("");
    void loadFiles("");
    void loadMemories();
    void window.sapbot
      .listChannels()
      .then((list) => {
        if (!cancelled) setChannels(list);
      })
      .catch(() => {});
    void loadSkills();
    void loadRoutines();
    void loadSharedData();
    void loadAgentDataTables();
    void window.sapbot
      .browserGetState()
      .then((st) => {
        if (cancelled) return;
        setBrowserState(st);
        setBrowserActive(st.open);
        if (st.url) setBrowserUrl(st.url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    activeServerId,
    open,
    agentId,
    loadFiles,
    loadMemories,
    loadSkills,
    loadRoutines,
    loadSharedData,
    loadAgentDataTables,
  ]);

  // Lazy-load Vault credentials only when the user actually enters the Browser subpage
  // so opening the Inspector on a Remote VPS never triggers an unexpected Admin PIN modal.
  useEffect(() => {
    void activeServerId;
    if (!open || !agentId || page !== "browser") return;
    let cancelled = false;
    void window.sapbot
      .listVaultItems()
      .then((items) => {
        if (cancelled) return;
        setVaultItems(items);
        const firstItem = items[0];
        if (firstItem) setSelectedVaultId((prev) => prev || firstItem.id);
      })
      .catch(() => {});
    void window.sapbot
      .listCombinedVaultLogins()
      .then((combined) => {
        if (cancelled) return;
        setCombinedVaultItems(combined);
        const firstCombined = combined[0];
        if (firstCombined) setSelectedVaultId((prev) => prev || firstCombined.id);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeServerId, open, agentId, page]);

  useEffect(() => {
    return window.sapbot.onBrowserState((state) => {
      setBrowserState(state);
      setBrowserActive(state.open);
      if (state.url) setBrowserUrl(state.url);
    });
  }, []);

  useEffect(() => {
    if (!open || !agentId) return;
    return window.sapbot.onStreamEvent((event) => {
      if (event.type === "memory.updated" && event.agentId === agentId) {
        void loadMemories();
      } else if (event.type === "routine.updated" && event.agentId === agentId) {
        void loadRoutines();
      } else if (
        event.type === "mailbox.updated" &&
        (event.mail.toAgentId === agentId || event.mail.fromAgentId === agentId)
      ) {
        void loadSharedData();
      }
    });
  }, [open, agentId, loadMemories, loadRoutines, loadSharedData]);

  useEffect(() => {
    const q = memorySearchQuery.trim();
    if (!open || !agentId || q.length < 2) {
      setMemorySearchHits(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void window.sapbot
        .searchMemoriesFts(agentId, q, { limit: 30 })
        .then((hits) => {
          if (!cancelled) setMemorySearchHits(hits);
        })
        .catch(() => {
          if (!cancelled) setMemorySearchHits(null);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, agentId, memorySearchQuery]);

  useEffect(() => {
    if (forceBrowserPageNonce > 0) {
      setPage("browser");
    }
  }, [forceBrowserPageNonce]);

  useEffect(() => {
    if (forceMemoryPageNonce > 0) {
      setPage("root");
      setOpenTabs((prev) => (prev.includes("memori") ? prev : [...prev, "memori"]));
      setRootTab("memori");
    }
  }, [forceMemoryPageNonce]);

  useEffect(() => {
    if (!agent || !externalFileRequest) return;
    let cancelled = false;
    void window.sapbot
      .readFilePreview(agent.id, externalFileRequest.path)
      .then((res) => {
        if (cancelled) return;
        setFilesError(null);
        if (res.isBinary) {
          setMediaPreview({
            att: buildPreviewAttachmentFromFilePreview(externalFileRequest.path, res),
            displayPath: res.resolvedPath ?? externalFileRequest.path,
          });
          return;
        }
        setMediaPreview({
          att: buildPreviewAttachmentFromFilePreview(externalFileRequest.path, res),
          initialText: res.content,
          initialTruncated: res.truncated,
          displayPath: res.resolvedPath ?? externalFileRequest.path,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof Error
            ? err.message
            : tRef.current("Failed to preview referenced file", "Gagal mempratinjau file rujukan");
        setFilesError(msg);
        setInspectorError(msg);
        setPage("files");
      });
    return () => {
      cancelled = true;
    };
  }, [agent, externalFileRequest]);

  useEffect(() => {
    if (!externalBrowserRequest?.url) return;
    let cancelled = false;
    setPage("browser");
    setBrowserUrl(externalBrowserRequest.url);
    setBrowserError(null);
    const frameId = window.requestAnimationFrame(() => {
      const rect = browserSlotRef.current?.getBoundingClientRect();
      const bounds = rect ? scaleBoundsForZoom(rect, interfaceZoomPercent) : undefined;
      void window.sapbot
        .browserOpen(externalBrowserRequest.url, bounds, { profileId: browserProfileId })
        .then((state) => {
          if (cancelled) return;
          setBrowserState(state);
          setBrowserActive(state.open);
          if (state.url) setBrowserUrl(state.url);
        })
        .catch((err) => {
          if (cancelled) return;
          setBrowserError(
            err instanceof Error ? err.message : tRef.current("Browser error", "Galat peramban"),
          );
        });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
    };
  }, [externalBrowserRequest, browserProfileId, interfaceZoomPercent]);

  const activePipOpen = Boolean(activeBrowserTab?.pipOpen);
  useEffect(() => {
    if (isRemoteHost) return;
    if (!open || collapsed || page !== "browser" || !browserActive || activePipOpen || overlayBlocked) {
      if (browserActive) {
        void window.sapbot.browserSetBounds({ x: 0, y: 0, width: 0, height: 0 });
      }
      return;
    }

    const syncBounds = () => {
      const el = browserSlotRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      void window.sapbot.browserSetBounds(scaleBoundsForZoom(rect, interfaceZoomPercent));
    };

    syncBounds();
    const observer = new ResizeObserver(syncBounds);
    if (browserSlotRef.current) {
      observer.observe(browserSlotRef.current);
    }
    const scroller = bodyScrollRef.current;
    scroller?.addEventListener("scroll", syncBounds, { passive: true });
    window.addEventListener("resize", syncBounds);
    return () => {
      observer.disconnect();
      scroller?.removeEventListener("scroll", syncBounds);
      window.removeEventListener("resize", syncBounds);
      void window.sapbot.browserSetBounds({ x: 0, y: 0, width: 0, height: 0 });
    };
  }, [
    isRemoteHost,
    open,
    collapsed,
    page,
    browserActive,
    activePipOpen,
    overlayBlocked,
    interfaceZoomPercent,
  ]);

  if (!open || !agent) return null;

  const handleOpenFile = async (entry: WorkspaceFileEntry) => {
    if (entry.isDirectory) {
      setSubPath(entry.relativePath);
      setPreview(null);
      await loadFiles(entry.relativePath);
      return;
    }
    try {
      const res = await window.sapbot.readFilePreview(agent.id, entry.relativePath);
      setFilesError(null);
      setMediaPreview({
        att: buildPreviewAttachmentFromFilePreview(entry.relativePath, res),
        initialText: res.isBinary ? undefined : res.content,
        initialTruncated: res.truncated,
        displayPath: res.resolvedPath ?? entry.relativePath,
      });
      if (!res.isBinary) {
        setPreview({ ...res, relativePath: entry.relativePath });
      }
    } catch (err) {
      setFilesError(
        err instanceof Error ? err.message : t("Failed to preview file", "Gagal mempratinjau file"),
      );
    }
  };

  const handleTransferFile = async (relativePath: string) => {
    if (!transferTargetAgentId) return;
    try {
      await window.sapbot.transferFile(agent.id, transferTargetAgentId, relativePath);
      const targetName = allAgents.find((a) => a.id === transferTargetAgentId)?.name ?? t("Agent", "Agen");
      setTransferToast(
        t(`Copied ${relativePath} to ${targetName}`, `${relativePath} disalin ke ${targetName}`),
      );
      if (transferToastTimerRef.current) clearTimeout(transferToastTimerRef.current);
      transferToastTimerRef.current = setTimeout(() => setTransferToast(null), 3000);
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : t("Transfer failed", "Transfer gagal"));
    }
  };

  const handleAddMemory = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = memoryDraft.trim();
    if (!trimmed) return;
    try {
      setInspectorError(null);
      await window.sapbot.createMemory({
        agentId: agent.id,
        content: trimmed,
        tags: ["pinned"],
      });
      setMemoryDraft("");
      await loadMemories();
      flashSave(t("Memory saved", "Memori disimpan"));
    } catch (err) {
      setInspectorError(
        err instanceof Error ? err.message : t("Failed to save memory", "Gagal menyimpan memori"),
      );
    }
  };

  const handleNewBrowserTab = async () => {
    try {
      setBrowserError(null);
      const rect = browserSlotRef.current?.getBoundingClientRect();
      const bounds = rect ? scaleBoundsForZoom(rect, interfaceZoomPercent) : undefined;
      const state = await window.sapbot.browserNewTab(browserUrl, browserProfileId, bounds);
      setBrowserState(state);
      setBrowserActive(state.open);
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : t("Failed to open tab", "Gagal membuka tab"));
    }
  };

  const PAGE_TITLES: Record<InspectorSubPage, string> = {
    root: t("Agent Settings", "Pengaturan Agen"),
    permissions: t("Permissions & Access", "Izin & Akses"),
    folders: t("Workspace & Folders", "Ruang Kerja & Folder"),
    "backup-models": t("Backup Models", "Model Cadangan"),
    advanced: t("Advanced Settings", "Pengaturan Lanjutan"),
    files: t("Workspace Files", "File Ruang Kerja"),
    memories: t("Memories", "Memori"),
    skills: t("Skills", "Keahlian"),
    routines: t("Routines & Cron", "Rutinitas & Cron"),
    shared: t("Mailbox & Shared Tables", "Kotak Surat & Tabel Bersama"),
    "data-tables": t("Shared SQLite Data Tables", "Tabel Data SQLite Bersama"),
    browser: t("Embedded Browser", "Peramban Tersemat"),
  };

  const resolvedColor = resolveAgentAccentColor(agent.accent, agent.chatColor);
  const pctClamped = Math.max(0, Math.min(100, contextPercent));

  if (collapsed) {
    const tabIcons = [
      { id: "aktivitas" as const, icon: Clock, label: t("Activity", "Aktivitas") },
      { id: "berkas" as const, icon: FileText, label: t("Files", "Berkas") },
      { id: "memori" as const, icon: Brain, label: t("Memory", "Memori") },
      { id: "suara" as const, icon: Mic, label: t("Voice", "Suara") },
      { id: "mesin" as const, icon: Settings2, label: t("Agent settings", "Pengaturan agen") },
    ];
    return (
      <aside className="sapbot-matte-panel flex h-full w-[62px] shrink-0 flex-col items-center justify-between overflow-hidden rounded-[18px] border py-3 select-none">
        <div className="flex w-full flex-col items-center gap-2.5 px-1.5">
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={t("Expand inspector", "Perluas inspektor")}
              aria-label={t("Expand inspector", "Perluas inspektor")}
              className="k3-cta-secondary flex h-9 w-9 items-center justify-center rounded-xl"
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
          )}

          <div className="my-0.5 h-px w-7 bg-[var(--k3-border-subtle)]" />

          <div className="flex flex-col items-center gap-2">
            {tabIcons.map((tb) => {
              const Icon = tb.icon;
              const active = page === "root" && rootTab === tb.id && openTabs.includes(tb.id);
              return (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => {
                    openInspectorTab(tb.id);
                    onToggleCollapse?.();
                  }}
                  title={tb.label}
                  aria-label={tb.label}
                  className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                    active
                      ? "sapbot-active-chip"
                      : "k3-surface text-[var(--k3-text-tertiary)] hover:border-[var(--k3-border-strong)] hover:text-[var(--k3-text-primary)]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          title={t(`Context window: ${pctClamped}%`, `Jendela konteks: ${pctClamped}%`)}
          aria-label={t(`Context window: ${pctClamped}%`, `Jendela konteks: ${pctClamped}%`)}
          className="sapbot-active-chip rounded-lg border px-2 py-1 font-mono text-[10.5px] font-bold transition hover:brightness-110"
        >
          {pctClamped}%
        </button>
      </aside>
    );
  }

  const TAB_META: Record<AgentRootTab, { label: string; icon: React.ComponentType<{ className?: string }> }> =
    {
      aktivitas: { label: t("Activity", "Aktivitas"), icon: Clock },
      berkas: { label: t("Files", "Berkas"), icon: FileText },
      memori: { label: t("Memory", "Memori"), icon: Brain },
      suara: { label: t("Voice", "Suara"), icon: Mic },
      mesin: { label: t("Settings", "Setelan"), icon: Settings2 },
    };

  const dynamicTabs: DynamicInspectorTab[] = openTabs.map((tabId) => ({
    id: tabId,
    label: TAB_META[tabId].label,
    icon: TAB_META[tabId].icon,
    closable: true,
  }));

  const plusMenuItems: InspectorPlusMenuItem[] = [
    {
      id: "new-browser-tab",
      label: t("New browser tab", "Tab peramban baru"),
      icon: Globe,
      active: page === "browser",
      onSelect: () => {
        setPage("browser");
        if (browserActive) void handleNewBrowserTab();
      },
    },
    {
      id: "files",
      label: t("Files", "Berkas"),
      icon: FileText,
      active: page === "root" && openTabs.includes("berkas") && rootTab === "berkas",
      onSelect: () => openInspectorTab("berkas"),
    },
    {
      id: "agent-settings",
      label: t("Agent settings", "Pengaturan agen"),
      icon: Settings2,
      active: page === "root" && openTabs.includes("mesin") && rootTab === "mesin",
      onSelect: () => openInspectorTab("mesin"),
    },
    {
      id: "voice",
      label: t("Voice", "Suara"),
      icon: Mic,
      active: page === "root" && openTabs.includes("suara") && rootTab === "suara",
      onSelect: () => openInspectorTab("suara"),
    },
    {
      id: "activity",
      label: t("Activity & Telemetry", "Aktivitas & Telemetri"),
      icon: Clock,
      active: page === "root" && openTabs.includes("aktivitas") && rootTab === "aktivitas",
      onSelect: () => openInspectorTab("aktivitas"),
    },
    {
      id: "memories",
      label: t("Memories", "Memori"),
      icon: Brain,
      active: page === "root" && openTabs.includes("memori") && rootTab === "memori",
      onSelect: () => openInspectorTab("memori"),
    },
  ];

  return (
    <ResizableInspectorFrame
      storageKey="sapbot.inspector.width.agent"
      defaultWidth={320}
      minWidth={280}
      maxWidth={760}
      expandedWidth={580}
      reservedHorizontalPx={sidebarCollapsed ? 480 : 720}
      tabs={dynamicTabs}
      activeTabId={openTabs.includes(rootTab) ? rootTab : null}
      onSelectTab={(tabId) => openInspectorTab(tabId as AgentRootTab)}
      onCloseTab={(tabId) => closeInspectorTab(tabId as AgentRootTab)}
      plusMenuItems={plusMenuItems}
      plusMenuTitle={t("Add inspector tab", "Tambah tab inspektor")}
      subPageTitle={page !== "root" ? PAGE_TITLES[page] : null}
      onBackSubPage={() => setPage("root")}
      saveToast={saveToast}
      onToggleRailCollapse={onToggleCollapse}
      railCollapseTitle={t("Shrink inspector to 62px", "Perkecil inspektor ke 62px")}
      onClosePanel={onClose}
      closePanelTitle={t("Close Inspector", "Tutup Inspektor")}
      expandTitle={t("Expand inspector", "Perluas inspektor")}
      shrinkTitle={t("Compact inspector (320px)", "Kembalikan ukuran ringkas (320px)")}
      resizeHandleTitle={t("Drag edge to resize (min 280px)", "Seret tepi untuk atur lebar (min 280px)")}
    >
      <div ref={bodyScrollRef} className="flex flex-1 flex-col overflow-y-auto px-3.5 pb-4 pt-2.5">
        {inspectorError ? (
          <div
            role="alert"
            className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-[11px] text-rose-200"
          >
            <span className="min-w-0 flex-1 break-words">{inspectorError}</span>
            <button
              type="button"
              aria-label={t("Dismiss error", "Tutup galat")}
              onClick={() => setInspectorError(null)}
              className="shrink-0 rounded p-0.5 text-rose-300 hover:bg-rose-500/15 hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {page === "root" ? (
          openTabs.length === 0 ? (
            <InspectorLauncher
              actions={[
                {
                  id: "open-browser",
                  label: t("Open Browser", "Buka Peramban"),
                  icon: Globe,
                  onClick: () => setPage("browser"),
                },
                {
                  id: "open-files",
                  label: t("Open Files", "Buka Berkas"),
                  icon: Folder,
                  onClick: () => openInspectorTab("berkas"),
                },
                {
                  id: "open-settings",
                  label: t("Open Agent settings", "Buka Pengaturan Agen"),
                  icon: Settings2,
                  onClick: () => openInspectorTab("mesin"),
                },
                {
                  id: "open-voice",
                  label: t("Open Voice", "Buka Suara"),
                  icon: Mic,
                  onClick: () => openInspectorTab("suara"),
                },
              ]}
            />
          ) : (
            <div className="space-y-3.5">
              {rootTab === "aktivitas" ? (
                <ActivityTab
                  agent={agent}
                  browserActive={browserActive}
                  activePreviewHost={activePreviewHost}
                  pctClamped={pctClamped}
                  usageSummary={usageSummary}
                  routines={routines}
                  skillsCount={skills.length}
                  mailboxCount={mailboxItems.length}
                  sharedKv={sharedKv}
                  dataTablesCount={dataTables.length}
                  resolvedColor={resolvedColor}
                  onOpenPage={setPage}
                  onOpenTab={openInspectorTab}
                  onOpenUsage={onOpenUsage}
                  onReloadRoutines={loadRoutines}
                  onLoadDataTables={loadAgentDataTables}
                  onSetError={setInspectorError}
                />
              ) : null}

              {rootTab === "berkas" ? (
                <FilesTab
                  agentName={agent.name}
                  subPath={subPath}
                  files={files}
                  onUpDirectory={() => {
                    const parts = subPath.split("/").filter(Boolean);
                    parts.pop();
                    const parent = parts.join("/");
                    setSubPath(parent);
                    setPreview(null);
                    void loadFiles(parent);
                  }}
                  onRefresh={() => void loadFiles(subPath)}
                  onOpenFullManager={() => setPage("files")}
                  onOpenEntry={(entry) => {
                    void handleOpenFile(entry);
                  }}
                />
              ) : null}

              {rootTab === "memori" ? (
                <MemoryTab
                  memories={memories}
                  memoryDraft={memoryDraft}
                  onChangeMemoryDraft={setMemoryDraft}
                  memorySearchQuery={memorySearchQuery}
                  onChangeMemorySearchQuery={setMemorySearchQuery}
                  memorySearchHits={memorySearchHits}
                  resolvedColor={resolvedColor}
                  onAddMemory={handleAddMemory}
                  onReloadMemories={loadMemories}
                  onOpenMemoriesSubPage={() => setPage("memories")}
                  onSetError={setInspectorError}
                />
              ) : null}

              {rootTab === "suara" ? (
                <Voice3DTab
                  agent={agent}
                  liveVoiceMode={liveVoiceMode}
                  dictating={dictating}
                  onToggleLiveVoice={onToggleLiveVoice}
                  onToggleDictation={onToggleDictation}
                  onSetError={setInspectorError}
                />
              ) : null}

              {rootTab === "mesin" ? (
                <AgentSettingsTab
                  agent={agent}
                  allAgents={allAgents}
                  providers={providers}
                  accounts={accounts}
                  usageSummary={usageSummary}
                  hiddenModels={hiddenModels}
                  memoriesCount={memories.length}
                  skillsCount={skills.length}
                  filesCount={files.length}
                  sharedKvCount={sharedKv.length}
                  dataTablesCount={dataTables.length}
                  routinesCount={routines.length}
                  browserActive={browserActive}
                  onUpdateAgent={onUpdateAgent}
                  onDeleteAgent={onDeleteAgent}
                  onOpenManageProviders={onOpenManageProviders}
                  onRefreshProviders={onRefreshProviders}
                  onOpenPage={setPage}
                  onLoadDataTables={loadAgentDataTables}
                  onFlashSave={flashSave}
                  onSetError={setInspectorError}
                  governanceDrafts={governanceDrafts}
                  onReviewGovernanceDraft={onReviewGovernanceDraft}
                />
              ) : null}
            </div>
          )
        ) : null}

        {page === "permissions" ? (
          <PermissionsSubPage
            key={agent.id}
            agent={agent}
            isRemoteHost={isRemoteHost}
            onUpdateAgent={onUpdateAgent}
          />
        ) : null}

        {page === "folders" ? (
          <FoldersSubPage
            agent={agent}
            isRemoteHost={isRemoteHost}
            onUpdateAgent={onUpdateAgent}
            onOpenRemoteFolderPicker={() => setRemoteFolderOpen(true)}
            onSetError={setInspectorError}
          />
        ) : null}

        {page === "backup-models" ? (
          <BackupModelsSubPage
            agent={agent}
            providers={providers}
            onUpdateAgent={onUpdateAgent}
            onFlashSave={flashSave}
            onSetError={setInspectorError}
          />
        ) : null}

        {page === "advanced" ? (
          <AdvancedSubPage
            agent={agent}
            browserProfiles={browserProfiles}
            isRemoteHost={isRemoteHost}
            onUpdateAgent={onUpdateAgent}
            onDeleteAgent={onDeleteAgent}
            onStartNewChat={onStartNewChat}
            onClearHistory={onClearHistory}
            onOpenManageProviders={onOpenManageProviders}
            onOpenFilesPage={() => setPage("files")}
            onFlashSave={flashSave}
            onSetError={setInspectorError}
          />
        ) : null}

        {page === "files" ? (
          <FilesSubPage
            agent={agent}
            allAgents={allAgents}
            isRemoteHost={isRemoteHost}
            subPath={subPath}
            files={files}
            preview={preview}
            filesError={filesError}
            transferTargetAgentId={transferTargetAgentId}
            transferToast={transferToast}
            onChangeTransferTarget={setTransferTargetAgentId}
            onUpDirectory={() => {
              const parts = subPath.split("/").filter(Boolean);
              parts.pop();
              const parent = parts.join("/");
              setSubPath(parent);
              setPreview(null);
              void loadFiles(parent);
            }}
            onOpenEntry={handleOpenFile}
            onTransferFile={handleTransferFile}
            onExpandPreview={(prev) => {
              setMediaPreview({
                att: buildPreviewAttachmentFromFilePreview(prev.relativePath, prev),
                initialText: prev.isBinary ? undefined : prev.content,
                initialTruncated: prev.truncated,
                displayPath: prev.resolvedPath ?? prev.relativePath,
              });
            }}
            onClosePreview={() => setPreview(null)}
            onOpenWorkspaceFile={(relPath, fallbackPaths) => {
              void (async () => {
                const tries = [relPath, ...(fallbackPaths ?? [])];
                let lastErr: unknown = null;
                for (const candidate of tries) {
                  try {
                    const res = await window.sapbot.readFilePreview(agent.id, candidate);
                    setFilesError(null);
                    setMediaPreview({
                      att: buildPreviewAttachmentFromFilePreview(candidate, res),
                      initialText: res.isBinary ? undefined : res.content,
                      initialTruncated: res.truncated,
                      displayPath: res.resolvedPath ?? candidate,
                    });
                    return;
                  } catch (err) {
                    lastErr = err;
                  }
                }
                setFilesError(
                  lastErr instanceof Error
                    ? lastErr.message
                    : t("Failed to preview file", "Gagal mempratinjau file"),
                );
              })();
            }}
            onSetFilesError={setFilesError}
            onFlashSave={flashSave}
          />
        ) : null}

        {page === "memories" ? (
          <MemoriesSubPage
            memories={memories}
            allAgents={allAgents}
            channels={channels}
            memoryDraft={memoryDraft}
            onChangeMemoryDraft={setMemoryDraft}
            memorySearchQuery={memorySearchQuery}
            onChangeMemorySearchQuery={setMemorySearchQuery}
            memorySearchHits={memorySearchHits}
            onAddMemory={handleAddMemory}
            onReloadMemories={loadMemories}
            onFlashSave={flashSave}
            onSetError={setInspectorError}
          />
        ) : null}

        {page === "skills" ? (
          <SkillsSubPage
            skills={skills}
            agentId={agent.id}
            allAgents={allAgents}
            onReloadSkills={loadSkills}
          />
        ) : null}

        {page === "routines" ? (
          <RoutinesSubPage
            agentId={agent.id}
            routines={routines}
            sharedKv={sharedKv}
            onReloadRoutines={loadRoutines}
            onFlashSave={flashSave}
            onSetError={setInspectorError}
          />
        ) : null}

        {page === "shared" ? (
          <SharedMailboxKvSubPage
            agent={agent}
            allAgents={allAgents}
            mailboxItems={mailboxItems}
            onReloadSharedData={loadSharedData}
            onFlashSave={flashSave}
            onSetError={setInspectorError}
          />
        ) : null}

        {page === "data-tables" ? (
          <AgentDataTablesSubPage
            agentId={agent.id}
            dataTables={dataTables}
            onLoadDataTables={loadAgentDataTables}
            onFlashSave={flashSave}
          />
        ) : null}

        {page === "browser" ? (
          <EmbeddedBrowserSubPage
            isRemoteHost={isRemoteHost}
            interfaceZoomPercent={interfaceZoomPercent}
            browserUrl={browserUrl}
            onChangeBrowserUrl={setBrowserUrl}
            browserActive={browserActive}
            onChangeBrowserActive={setBrowserActive}
            browserState={browserState}
            onChangeBrowserState={setBrowserState}
            browserProfileId={browserProfileId}
            onChangeBrowserProfileId={setBrowserProfileId}
            browserProfiles={browserProfiles}
            browserError={browserError}
            onChangeBrowserError={setBrowserError}
            vaultItems={vaultItems}
            combinedVaultItems={combinedVaultItems}
            selectedVaultId={selectedVaultId}
            onChangeSelectedVaultId={setSelectedVaultId}
            browserSlotRef={browserSlotRef}
            externalBrowserSlotRef={externalBrowserSlotRef}
            onNewBrowserTab={handleNewBrowserTab}
            onFlashSave={flashSave}
            activeAgentId={agent?.id ?? null}
            activeAgentName={agent?.name ?? null}
            agents={allAgents}
          />
        ) : null}
      </div>

      {isRemoteHost && browserActive && activeBrowserTab?.pipOpen ? (
        <div
          role="dialog"
          aria-label={t("VPS Browser Pop-out Viewer", "Penampil Browser VPS Mengambang")}
          className="k3-pane fixed right-6 bottom-6 z-50 flex h-[420px] w-[620px] max-w-[90vw] flex-col overflow-hidden rounded-2xl shadow-2xl"
        >
          <RemoteBrowserViewport
            browserActive={browserActive}
            browserState={browserState}
            activeTabId={activeBrowserTab.tabId}
            takeoverActive={Boolean(activeBrowserTab.takeoverActive)}
            recording={Boolean(activeBrowserTab.recording)}
            pipModal
            onClosePip={() => {
              void window.sapbot.browserTogglePip(activeBrowserTab.tabId).catch(() => {});
            }}
            onStateUpdated={(next) => {
              setBrowserState(next);
              setBrowserActive(next.open);
              if (next.url) setBrowserUrl(next.url);
            }}
            onError={(msg) => setBrowserError(msg)}
          />
        </div>
      ) : null}

      <RemoteFolderPickerModal
        open={remoteFolderOpen}
        initialPath={agent?.workspacePath}
        onSelect={(picked) => {
          if (!agent) return;
          if (!agent.allowedFolders.includes(picked)) {
            void onUpdateAgent({
              id: agent.id,
              allowedFolders: [...agent.allowedFolders, picked],
            });
          }
        }}
        onClose={() => setRemoteFolderOpen(false)}
      />

      <AttachmentPreviewModal
        attachment={mediaPreview?.att ?? null}
        initialText={mediaPreview?.initialText}
        initialTruncated={mediaPreview?.initialTruncated}
        displayPath={mediaPreview?.displayPath}
        isRemote={isRemoteHost}
        onClose={() => setMediaPreview(null)}
        onOpenWorkspaceFile={(relPath, fallbackPaths) => {
          void (async () => {
            const tries = [relPath, ...(fallbackPaths ?? [])];
            for (const candidate of tries) {
              try {
                const res = await window.sapbot.readFilePreview(agent.id, candidate);
                setMediaPreview({
                  att: buildPreviewAttachmentFromFilePreview(candidate, res),
                  initialText: res.isBinary ? undefined : res.content,
                  initialTruncated: res.truncated,
                  displayPath: res.resolvedPath ?? candidate,
                });
                return;
              } catch {
                // try next candidate
              }
            }
          })();
        }}
      />
    </ResizableInspectorFrame>
  );
});
