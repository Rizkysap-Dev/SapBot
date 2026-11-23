import {
  type Agent,
  type AgentDataQueryResult,
  type AgentDataTableSummary,
  type AgentMailItem,
  BOT_COLOR_PRESETS,
  BOT_SHAPES,
  type BrowserProfileItem,
  type BrowserRecordedAction,
  type BrowserSnapshot,
  type ConnectorVaultEntry,
  findModelOption,
  formatModelDisplayName,
  getProviderDescriptor,
  getProviderModels,
  type MemoryItem,
  type ProviderAccount,
  type ProviderAvailability,
  type ReasoningEffort,
  type RoutineItem,
  type SharedKvItem,
  type SkillSummary,
  type UpdateAgentInput,
  type UsageSummary,
  type VaultItem,
  type WorkspaceFileEntry,
} from "@sapbot/contracts";
import {
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  Bell,
  BookOpen,
  Brain,
  Camera,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  KeyRound,
  Mail,
  Mic,
  MicOff,
  MousePointerClick,
  PanelRightOpen,
  Pause,
  Pencil,
  PictureInPicture2,
  Play,
  Plus,
  RotateCw,
  Send,
  Settings2,
  Share2,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import { type FormEvent, type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import type { EmbeddedBrowserState, FilePreviewResult } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n";
import { speakWithSafeFallback } from "../lib/voice-audio.js";
import {
  buildUsageByAccountMap,
  formatCompactTokens,
  formatFileSize,
  formatUsdShort,
  getAccountPrimaryName,
  getAccountUsageBreakdown,
} from "../utils/account-format";
import { BotAvatar, BotShapeAndColorPicker, resolveAgentAccentColor } from "./BotAvatar.js";
import { RemoteBrowserViewport } from "./inspector/RemoteBrowserViewport.js";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { RemoteFolderPickerModal } from "./RemoteFolderPickerModal.js";
import {
  type DynamicInspectorTab,
  InspectorLauncher,
  type InspectorPlusMenuItem,
  ResizableInspectorFrame,
} from "./ResizableInspectorFrame";
import { SpectralHorizonCanvas } from "./SpectralHorizonCanvas.js";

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
  open: boolean;
  collapsed?: boolean;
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
}

type AgentRootTab = "aktivitas" | "berkas" | "memori" | "suara" | "mesin";

interface PreviewState extends FilePreviewResult {
  relativePath: string;
}

export function RightInspector({
  activeServerId = "local",
  agent,
  allAgents,
  providers,
  accounts = [],
  usageSummary = null,
  hiddenModels,
  browserProfiles = [],
  isRemote = false,
  platform,
  open,
  collapsed = false,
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
  onOpenManageProviders,
  onOpenUsage,
  onRefreshProviders,
  liveVoiceMode = false,
  dictating = false,
  onToggleLiveVoice,
  onToggleDictation,
}: RightInspectorProps) {
  const { language, t } = useI18n();
  const isRemoteHost = isRemote || platform === "linux";
  const [page, setPage] = useState<InspectorSubPage>("root");
  const [rootTab, setRootTab] = useState<AgentRootTab>("aktivitas");
  const [openTabs, setOpenTabs] = useState<AgentRootTab[]>(["aktivitas"]);
  const [remoteFolderOpen, setRemoteFolderOpen] = useState(false);
  const permissionLabels: Record<Agent["permissionMode"], string> = {
    "workspace-only": t("Workspace only", "Hanya ruang kerja"),
    ask: t("Ask before acting", "Tanya sebelum bertindak"),
    "full-access": t("Full access", "Akses penuh"),
  };

  // Agent identity, title, description & instructions draft
  const [nameDraft, setNameDraft] = useState("");
  const [roleDraft, setRoleDraft] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [instructionsDraft, setInstructionsDraft] = useState("");
  const [avatarEditorOpen, setAvatarEditorOpen] = useState(false);
  const [voiceTestText, setVoiceTestText] = useState(
    t(
      "Hello! I am ready to collaborate in your workspace.",
      "Halo! Saya siap membantu pekerjaan di ruang kerja Anda.",
    ),
  );
  const [speakingSample, setSpeakingSample] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const [confirmDeleteAgent, setConfirmDeleteAgent] = useState(false);
  const [confirmClearChat, setConfirmClearChat] = useState(false);
  const [confirmClearBackups, setConfirmClearBackups] = useState(false);
  const [confirmDeleteMemoryId, setConfirmDeleteMemoryId] = useState<string | null>(null);
  const [confirmDeleteRoutineId, setConfirmDeleteRoutineId] = useState<string | null>(null);
  const [confirmDropTableName, setConfirmDropTableName] = useState<string | null>(null);
  const [colorThemeMode, setColorThemeMode] = useState<"dark" | "light">("dark");

  // Backup model draft
  const [backupProvider, setBackupProvider] = useState<string>("codex");
  const [backupModel, setBackupModel] = useState("gpt-5.4");
  const [customBackupModel, setCustomBackupModel] = useState("");

  // Folders draft
  const [excludeFolderDraft, setExcludeFolderDraft] = useState("");

  // Files state
  const [subPath, setSubPath] = useState("");
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [transferTargetAgentId, setTransferTargetAgentId] = useState<string>("");
  const [transferToast, setTransferToast] = useState<string | null>(null);

  // Memories state
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [memoryDraft, setMemoryDraft] = useState("");
  const [memorySearchQuery, setMemorySearchQuery] = useState("");
  const [memorySearchHits, setMemorySearchHits] = useState<MemoryItem[] | null>(null);

  // Skills state
  const [skills, setSkills] = useState<SkillSummary[]>([]);

  // Routines state
  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const [routineName, setRoutineName] = useState("");
  const [routinePrompt, setRoutinePrompt] = useState("");
  const [routineMinutes, setRoutineMinutes] = useState(60);
  const [routineCron, setRoutineCron] = useState("");

  // Shared KV & Mailbox state
  const [mailboxItems, setMailboxItems] = useState<AgentMailItem[]>([]);
  const [mailToAgentId, setMailToAgentId] = useState<string>("");
  const [mailSubject, setMailSubject] = useState("");
  const [mailBody, setMailBody] = useState("");
  const [mailTriggerTurn] = useState(true);
  const [sharedKv, setSharedKv] = useState<SharedKvItem[]>([]);
  const [kvNamespace, setKvNamespace] = useState("global");
  const [kvKey, setKvKey] = useState("");
  const [kvValue, setKvValue] = useState("");

  // Shared SQLite Data Tables state
  const [dataTables, setDataTables] = useState<AgentDataTableSummary[]>([]);
  const [selectedTableName, setSelectedTableName] = useState("");
  const [tableSql, setTableSql] = useState("");
  const [tableResult, setTableResult] = useState<AgentDataQueryResult | null>(null);
  const [tableError, setTableError] = useState<string | null>(null);

  // Embedded browser & CDP automation state
  const [browserUrl, setBrowserUrl] = useState("https://github.com");
  const [browserActive, setBrowserActive] = useState(false);
  const [browserState, setBrowserState] = useState<EmbeddedBrowserState | null>(null);
  const [browserProfileId, setBrowserProfileId] = useState("default");
  const [browserError, setBrowserError] = useState<string | null>(null);
  const [browserSnapshot, setBrowserSnapshot] = useState<BrowserSnapshot | null>(null);
  const [automationSelector, setAutomationSelector] = useState("");
  const [automationValue, setAutomationValue] = useState("");
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [combinedVaultItems, setCombinedVaultItems] = useState<ConnectorVaultEntry[]>([]);
  const [selectedVaultId, setSelectedVaultId] = useState("");
  const [lastRecordedScript, setLastRecordedScript] = useState<{
    actions: BrowserRecordedAction[];
    playwrightScript: string;
  } | null>(null);
  const browserSlotRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  const activeBrowserTab =
    browserState?.tabs.find((t) => t.tabId === browserState.activeTabId) ?? browserState?.tabs[0] ?? null;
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
    setNameDraft(agent.name);
    setRoleDraft(agent.role);
    setDescriptionDraft(agent.description ?? "");
    setInstructionsDraft(agent.systemPrompt);
    setConfirmDeleteAgent(false);
    setConfirmClearChat(false);
    setConfirmClearBackups(false);
    setConfirmDeleteMemoryId(null);
    setConfirmDeleteRoutineId(null);
    setConfirmDropTableName(null);
    setInspectorError(null);
  }, [agent?.id, agent?.name, agent?.role, agent?.description, agent?.systemPrompt]);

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
    const items = await window.sapbot.listMemories(agentId);
    if (agentIdRef.current !== agentId) return;
    setMemories(items);
  }, [agentId]);

  const loadSkills = useCallback(async () => {
    if (!agentId) return;
    const list = await window.sapbot.listSkills(agentId);
    if (agentIdRef.current !== agentId) return;
    setSkills(list);
  }, [agentId]);

  const loadRoutines = useCallback(async () => {
    if (!agentId) return;
    const list = await window.sapbot.listRoutines(agentId);
    if (agentIdRef.current !== agentId) return;
    setRoutines(list);
  }, [agentId]);

  const loadSharedData = useCallback(async () => {
    if (!agentId) return;
    const [mail, kv] = await Promise.all([window.sapbot.listMailbox(agentId), window.sapbot.listSharedKv()]);
    if (agentIdRef.current !== agentId) return;
    setMailboxItems(mail);
    setSharedKv(kv);
    const other = allAgentsRef.current.find((a) => a.id !== agentId);
    if (other) {
      setMailToAgentId((prev) => prev || other.id);
      setTransferTargetAgentId((prev) => prev || other.id);
    }
  }, [agentId]);

  const loadAgentDataTables = useCallback(async () => {
    const tables = await window.sapbot.listAgentDataTables();
    setDataTables(tables);
  }, []);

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
    void loadFiles("");
    void loadMemories();
    void loadSkills();
    void loadRoutines();
    void loadSharedData();
    void loadAgentDataTables();
    void window.sapbot.listVaultItems().then((items) => {
      if (cancelled) return;
      setVaultItems(items);
      const firstItem = items[0];
      if (firstItem) setSelectedVaultId((prev) => prev || firstItem.id);
    });
    void window.sapbot
      .listCombinedVaultLogins()
      .then((combined) => {
        if (cancelled) return;
        setCombinedVaultItems(combined);
        const firstCombined = combined[0];
        if (firstCombined) setSelectedVaultId((prev) => prev || firstCombined.id);
      })
      .catch(() => {});
    void window.sapbot.browserGetState().then((st) => {
      if (cancelled) return;
      setBrowserState(st);
      setBrowserActive(st.open);
      if (st.url) setBrowserUrl(st.url);
    });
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
    setPage("files");
    void window.sapbot
      .readFilePreview(agent.id, externalFileRequest.path)
      .then((res) => {
        if (cancelled) return;
        setFilesError(null);
        setPreview({ ...res, relativePath: externalFileRequest.path });
      })
      .catch((err) => {
        if (cancelled) return;
        setFilesError(
          err instanceof Error
            ? err.message
            : tRef.current("Failed to preview referenced file", "Gagal mempratinjau file rujukan"),
        );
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
      const bounds = rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : undefined;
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
  }, [externalBrowserRequest, browserProfileId]);

  // Keep native WebContentsView bounds synced with the browser slot div (Local Mac only)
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
      void window.sapbot.browserSetBounds({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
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
  }, [isRemoteHost, open, collapsed, page, browserActive, activePipOpen, overlayBlocked]);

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
      setPreview({ ...res, relativePath: entry.relativePath });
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

  const handleAddRoutine = async (e: FormEvent) => {
    e.preventDefault();
    if (!routineName.trim() || !routinePrompt.trim()) return;
    try {
      setInspectorError(null);
      await window.sapbot.createRoutine({
        agentId: agent.id,
        name: routineName.trim(),
        prompt: routinePrompt.trim(),
        intervalMinutes: Math.max(1, Number(routineMinutes) || 60),
        cronExpression: routineCron.trim() || null,
        enabled: true,
      });
      setRoutineName("");
      setRoutinePrompt("");
      setRoutineCron("");
      await loadRoutines();
      flashSave(t("Routine created", "Rutinitas dibuat"));
    } catch (err) {
      setInspectorError(
        err instanceof Error ? err.message : t("Failed to create routine", "Gagal membuat rutinitas"),
      );
    }
  };

  const handleSendMail = async (e: FormEvent) => {
    e.preventDefault();
    if (!mailToAgentId || !mailSubject.trim() || !mailBody.trim()) return;
    try {
      setInspectorError(null);
      await window.sapbot.sendMailbox({
        fromAgentId: agent.id,
        fromName: agent.name,
        toAgentId: mailToAgentId,
        subject: mailSubject.trim(),
        body: mailBody.trim(),
        attachmentPaths: [],
        autoTriggerTurn: mailTriggerTurn,
      });
      setMailSubject("");
      setMailBody("");
      await loadSharedData();
      flashSave(t("Agent mail sent", "Surat agen terkirim"));
    } catch (err) {
      setInspectorError(
        err instanceof Error ? err.message : t("Failed to send mail", "Gagal mengirim surat"),
      );
    }
  };

  const handleSaveKv = async (e: FormEvent) => {
    e.preventDefault();
    if (!kvKey.trim()) return;
    try {
      setInspectorError(null);
      await window.sapbot.setSharedKv({
        namespace: kvNamespace.trim() || "global",
        key: kvKey.trim(),
        value: kvValue,
        updatedByAgentId: agent.id,
      });
      setKvKey("");
      setKvValue("");
      await loadSharedData();
      flashSave(t("Key saved", "Kunci disimpan"));
    } catch (err) {
      setInspectorError(
        err instanceof Error ? err.message : t("Failed to save key", "Gagal menyimpan kunci"),
      );
    }
  };

  const getBrowserBounds = () => {
    const rect = browserSlotRef.current?.getBoundingClientRect();
    return rect ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height } : undefined;
  };

  const handleLaunchBrowser = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setBrowserError(null);
      const bounds = getBrowserBounds();
      if (!browserActive) {
        const state = await window.sapbot.browserOpen(browserUrl, bounds, { profileId: browserProfileId });
        setBrowserState(state);
        setBrowserActive(state.open);
        if (state.url) setBrowserUrl(state.url);
      } else {
        const state = await window.sapbot.browserNavigate(browserUrl, activeBrowserTab?.tabId);
        setBrowserState(state);
        if (state.url) setBrowserUrl(state.url);
      }
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : t("Browser error", "Galat peramban"));
    }
  };

  const handleNewBrowserTab = async () => {
    try {
      setBrowserError(null);
      const state = await window.sapbot.browserNewTab(browserUrl, browserProfileId, getBrowserBounds());
      setBrowserState(state);
      setBrowserActive(state.open);
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : t("Failed to open tab", "Gagal membuka tab"));
    }
  };

  const handleSelectBrowserTab = async (tabId: string) => {
    try {
      setBrowserError(null);
      const state = await window.sapbot.browserSelectTab(tabId, getBrowserBounds());
      setBrowserState(state);
      if (state.url) setBrowserUrl(state.url);
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : t("Failed to switch tab", "Gagal pindah tab"));
    }
  };

  const handleCloseBrowserTab = async (tabId: string) => {
    try {
      setBrowserError(null);
      const state = await window.sapbot.browserCloseTab(tabId);
      setBrowserState(state);
      setBrowserActive(state.open);
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : t("Failed to close tab", "Gagal menutup tab"));
    }
  };

  const handleToggleRecorder = async () => {
    if (!activeBrowserTab) return;
    try {
      setBrowserError(null);
      if (activeBrowserTab.recording) {
        const rec = await window.sapbot.browserRecorderStop(activeBrowserTab.tabId);
        setLastRecordedScript({ actions: rec.actions, playwrightScript: rec.playwrightScript });
        flashSave(
          t(
            `Recorded ${rec.actions.length} browser steps!`,
            `${rec.actions.length} langkah peramban direkam!`,
          ),
        );
      } else {
        setLastRecordedScript(null);
        const nextState = await window.sapbot.browserRecorderStart(activeBrowserTab.tabId);
        setBrowserState(nextState);
        setBrowserActive(nextState.open);
      }
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : t("Recorder error", "Galat perekam"));
    }
  };

  const handleCaptureDomSnapshot = async () => {
    try {
      setBrowserError(null);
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
        setBrowserActive(true);
      } else if (res.snapshot) {
        setBrowserSnapshot(res.snapshot as BrowserSnapshot);
        setBrowserActive(true);
      }
    } catch (err) {
      setBrowserError(
        err instanceof Error ? err.message : t("Failed to snapshot DOM", "Gagal mengambil cuplikan DOM"),
      );
    }
  };

  const handleBrowserClickSelector = async () => {
    if (!automationSelector.trim()) return;
    try {
      setBrowserError(null);
      const res = await window.sapbot.browserAction({
        action: "click",
        tabId: activeBrowserTab?.tabId,
        selector: automationSelector.trim(),
      });
      if (res.error) setBrowserError(String(res.error));
      await handleCaptureDomSnapshot();
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : t("Click action failed", "Aksi klik gagal"));
    }
  };

  const handleBrowserTypeSelector = async () => {
    if (!automationSelector.trim()) return;
    try {
      setBrowserError(null);
      const res = await window.sapbot.browserAction({
        action: "type",
        tabId: activeBrowserTab?.tabId,
        selector: automationSelector.trim(),
        text: automationValue,
        submit: false,
      });
      if (res.error) setBrowserError(String(res.error));
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : t("Type action failed", "Aksi ketik gagal"));
    }
  };

  const handleVaultAutofill = async () => {
    if (!selectedVaultId) return;
    try {
      setBrowserError(null);
      const res = await window.sapbot.browserAction({
        action: "autofill_vault",
        tabId: activeBrowserTab?.tabId,
        vaultItemId: selectedVaultId,
      });
      if (res.error) setBrowserError(String(res.error));
      else flashSave(t("Credentials autofilled!", "Kredensial diisi otomatis!"));
    } catch (err) {
      setBrowserError(
        err instanceof Error ? err.message : t("Vault autofill failed", "Isi otomatis brankas gagal"),
      );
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
  const providerDesc = getProviderDescriptor(agent.providerId);
  const pctClamped = Math.max(0, Math.min(100, contextPercent));
  const agentUsage = usageSummary?.byAgent.find((item) => item.agentId === agent.id);
  const agentTotalTokens = (agentUsage?.inputTokens ?? 0) + (agentUsage?.outputTokens ?? 0);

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
              className="sapbot-matte-card flex h-9 w-9 items-center justify-center rounded-xl border text-slate-300 transition hover:border-zinc-500 hover:text-slate-100"
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
          )}

          <div className="my-0.5 h-px w-7 bg-slate-800" />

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
                      : "sapbot-matte-card text-slate-400 hover:border-zinc-500 hover:text-slate-200"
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

  const handleOpenVoiceFromLauncher = () => {
    openInspectorTab("suara");
  };

  return (
    <ResizableInspectorFrame
      storageKey="sapbot.inspector.width.agent"
      defaultWidth={262}
      minWidth={262}
      maxWidth={760}
      expandedWidth={580}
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
      shrinkTitle={t("Compact inspector (262px)", "Kembalikan ukuran minimal (262px)")}
      resizeHandleTitle={t("Drag edge to resize (min 262px)", "Seret tepi untuk atur lebar (min 262px)")}
    >
      {/* Panel Body */}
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
              className="shrink-0 rounded p-0.5 text-rose-300 hover:bg-rose-900/50 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}
        {/* ==================== ROOT INSPECTOR (Launcher or Active Dynamic Tab) ==================== */}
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
                  onClick: handleOpenVoiceFromLauncher,
                },
              ]}
            />
          ) : (
            <div className="space-y-3.5">
              {/* 4A. TAB AKTIVITAS */}
              {rootTab === "aktivitas" ? (
                <div className="space-y-3.5">
                  {/* Gradient Live Browser / WebView Preview Card */}
                  <button
                    type="button"
                    onClick={() => setPage("browser")}
                    className="sapbot-preview-gradient block w-full overflow-hidden rounded-2xl border p-3 text-left transition hover:brightness-105"
                  >
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-full bg-[#14C16F]" />
                        <span className="truncate text-[11px] font-semibold text-slate-100">
                          {browserActive
                            ? t("Live · WebView", "Langsung · WebView")
                            : t("Live · Browser", "Langsung · Browser")}
                        </span>
                      </div>
                      <span className="truncate font-mono text-[10.5px] text-slate-400">
                        {activePreviewHost}
                      </span>
                    </div>

                    <div className="grid grid-cols-12 gap-2">
                      <div className="col-span-7 space-y-1.5 rounded-xl border border-[#E2E8F0] bg-white p-2.5 shadow-sm">
                        <div className="h-2 w-14 rounded-full bg-[#27272A]" />
                        <div className="h-1.5 w-full rounded-full bg-[#E2E8F0]" />
                        <div className="h-1.5 w-4/5 rounded-full bg-[#E2E8F0]" />
                      </div>
                      <div
                        style={{ backgroundColor: "#161B26" }}
                        className="col-span-5 space-y-1.5 rounded-xl border border-slate-700/60 p-2.5"
                      >
                        <div className="h-1.5 w-10 rounded-full bg-[#14C16F]" />
                        <div className="h-1.5 w-full rounded-full bg-[#334155]" />
                        <div className="h-1.5 w-3/4 rounded-full bg-[#334155]" />
                      </div>
                    </div>
                  </button>

                  {/* Compact Agent Header Row */}
                  <div className="flex items-start justify-between gap-2 px-0.5 pt-0.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <BotAvatar
                        accent={agent.accent}
                        shape={agent.avatarShape}
                        color={agent.chatColor}
                        size={34}
                        running={agent.status === "running"}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-bold text-slate-100">{agent.name}</div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          {agent.model ? (
                            <span className="sapbot-matte-card max-w-[130px] truncate rounded border px-1.5 py-0.2 font-mono text-[9.5px] text-slate-300">
                              {agent.model}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openInspectorTab("mesin")}
                      className="sapbot-matte-pill shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-zinc-500"
                    >
                      {t("Settings", "Atur")}
                    </button>
                  </div>
                  {/* Context Spectrum Card */}
                  <div className="sapbot-matte-card rounded-xl border p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-400">
                        {t("Context Window", "Jendela Konteks")}
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-100">{pctClamped}%</span>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-0.5">
                      {Array.from({ length: 20 }, (_, idx) => {
                        const threshold = (idx + 1) * 5;
                        const filled = pctClamped >= threshold - 2;
                        const barColor = !filled
                          ? "#24252B"
                          : idx < 4
                            ? "#FB5B6D"
                            : idx < 11
                              ? "#E2E8F0"
                              : "#2CE58B";
                        return (
                          <span
                            key={idx}
                            style={{ backgroundColor: barColor }}
                            className="h-2.5 w-1.5 rounded-full transition-colors"
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Pemakaian Sesi & Akses Cepat Usage (K2 · 01A / 01F / 01H) */}
                  <div className="sapbot-matte-card rounded-xl border p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="font-mono text-[9.5px] font-semibold tracking-wider text-slate-400 uppercase">
                        {t("Session Usage", "Pemakaian Sesi")}
                      </span>
                      {onOpenUsage && (
                        <button
                          type="button"
                          onClick={onOpenUsage}
                          className="sapbot-matte-pill rounded-full border px-2.5 py-0.5 text-[10px] font-semibold text-slate-200 transition hover:border-zinc-500"
                        >
                          {t("Open Usage ↗", "Buka Usage ↗")}
                        </button>
                      )}
                    </div>
                    <div className="space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">{t("Agent Tokens", "Token Agen")}</span>
                        <span className="font-mono font-semibold text-slate-100">
                          {formatCompactTokens(agentTotalTokens)} · {formatUsdShort(agentUsage?.costUsd ?? 0)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">{t("Total Turns", "Total Giliran")}</span>
                        <span className="font-mono text-slate-200">{agentUsage?.turns ?? 0}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">{t("Browser CDP", "Browser CDP")}</span>
                        <span className="font-mono text-emerald-400">
                          {browserActive ? activePreviewHost : t("Ready", "Siaga")}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                        {t("Upcoming (Routines)", "Mendatang (Rutinitas)")}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPage("routines")}
                        className="text-[11px] font-medium text-slate-400 hover:text-slate-100"
                      >
                        {t("Manage", "Kelola")}
                      </button>
                    </div>
                    {routines.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => setPage("routines")}
                        className="sapbot-matte-card flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs text-slate-400 transition hover:border-zinc-500 hover:text-slate-200"
                      >
                        <span className="flex items-center gap-2">
                          <Clock className="h-3.5 w-3.5" />
                          {t("Add scheduled routine...", "Tambah rutinitas terjadwal...")}
                        </span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <div className="space-y-1.5">
                        {routines.slice(0, 3).map((r) => (
                          <div
                            key={r.id}
                            className="sapbot-matte-card flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-slate-100">{r.name}</div>
                                <div className="truncate text-[10.5px] text-slate-400">
                                  {r.cronExpression ||
                                    t(`Every ${r.intervalMinutes} min`, `Tiap ${r.intervalMinutes} menit`)}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={r.enabled}
                              aria-label={t(`Toggle ${r.name}`, `Alihkan ${r.name}`)}
                              onClick={() =>
                                void window.sapbot
                                  .toggleRoutine(r.id, !r.enabled)
                                  .then(loadRoutines)
                                  .catch((err) =>
                                    setInspectorError(
                                      err instanceof Error
                                        ? err.message
                                        : t("Failed to update routine", "Gagal memperbarui rutinitas"),
                                    ),
                                  )
                              }
                              style={{ backgroundColor: r.enabled ? resolvedColor : undefined }}
                              className={`relative h-5 w-9 shrink-0 rounded-full transition ${
                                r.enabled ? "" : "bg-slate-700"
                              }`}
                            >
                              <span
                                className={`block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                                  r.enabled ? "translate-x-4" : "translate-x-0.5"
                                }`}
                              />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="px-0.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                      {t("Active Channels & Skills", "Kanal & Skill Aktif")}
                    </div>
                    <div className="sapbot-matte-card overflow-hidden rounded-xl border">
                      <button
                        type="button"
                        onClick={() => setPage("skills")}
                        className="flex w-full items-center justify-between border-b border-slate-800/70 px-3 py-2.5 text-xs transition hover:bg-slate-800/50"
                      >
                        <span className="flex items-center gap-2 text-slate-200">
                          <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
                          {t("MCP Servers & SKILL.md", "Server MCP & SKILL.md")}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] text-slate-400">
                          {t(`${skills.length} active`, `${skills.length} aktif`)}
                          <ChevronRight className="h-3.5 w-3.5" />
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPage("shared")}
                        className="flex w-full items-center justify-between border-b border-slate-800/70 px-3 py-2.5 text-xs transition hover:bg-slate-800/50"
                      >
                        <span className="flex items-center gap-2 text-slate-200">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#14C16F]" />
                          {t("Mailbox & Shared KV", "Kotak Surat & KV Bersama")}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] text-slate-400">
                          {mailboxItems.length + sharedKv.length}
                          <ChevronRight className="h-3.5 w-3.5" />
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void loadAgentDataTables().catch((err) =>
                            setInspectorError(
                              err instanceof Error
                                ? err.message
                                : t("Failed to load SQLite tables", "Gagal memuat tabel SQLite"),
                            ),
                          );
                          setPage("data-tables");
                        }}
                        className="flex w-full items-center justify-between px-3 py-2.5 text-xs transition hover:bg-slate-800/50"
                      >
                        <span className="flex items-center gap-2 text-slate-200">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#8F59F9]" />
                          {t("Shared SQLite Tables", "Tabel SQLite Bersama")}
                        </span>
                        <span className="flex items-center gap-1 text-[11px] text-slate-400">
                          {dataTables.length}
                          <ChevronRight className="h-3.5 w-3.5" />
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                        {t("Engine & Model", "Mesin & Model")}
                      </span>
                      <button
                        type="button"
                        onClick={() => openInspectorTab("mesin")}
                        className="text-[11px] font-medium text-slate-400 hover:text-slate-100"
                      >
                        {t("Configure", "Atur")}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => openInspectorTab("mesin")}
                      className="sapbot-matte-card w-full space-y-2 rounded-xl border p-3 text-left transition hover:border-zinc-500"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Provider</span>
                        <span className="font-semibold text-slate-100">
                          {providerDesc?.displayName ?? agent.providerId}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-t border-slate-800/70 pt-2 text-xs">
                        <span className="text-slate-400">{t("Primary Model", "Model Utama")}</span>
                        <span className="rounded-md bg-slate-800/90 px-2 py-0.5 font-mono text-[10.5px] text-slate-200">
                          {agent.model || providerDesc?.defaultModel || "auto"}
                        </span>
                      </div>
                      {agent.backupModels.length > 0 && (
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>{t("Failover Chain", "Failover Cadangan")}</span>
                          <span className="max-w-[165px] truncate font-mono text-slate-300">
                            {agent.backupModels.map((b) => b.model).join(" → ")}
                          </span>
                        </div>
                      )}
                    </button>
                  </div>
                </div>
              ) : null}

              {/* 4B. TAB BERKAS */}
              {rootTab === "berkas" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-medium text-slate-400">
                      {t(`Files in ${agent.name} Workspace`, `Berkas di Ruang Kerja ${agent.name}`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPage("files")}
                      className="text-[11px] font-medium text-slate-300 hover:text-white hover:underline"
                    >
                      {t("Full Manager", "Manajer Penuh")} ›
                    </button>
                  </div>
                  {files.length === 0 ? (
                    <div className="sapbot-matte-card rounded-xl border p-4 text-center text-xs text-slate-400">
                      {t(
                        "No files in this workspace folder yet.",
                        "Belum ada berkas di folder workspace ini.",
                      )}
                    </div>
                  ) : (
                    <div className="sapbot-matte-card overflow-hidden rounded-xl border divide-y divide-slate-800/60">
                      {files.slice(0, 14).map((entry) => (
                        <button
                          key={entry.relativePath}
                          type="button"
                          onClick={() => {
                            void handleOpenFile(entry);
                            if (!entry.isDirectory) setPage("files");
                          }}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-slate-800/50"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {entry.isDirectory ? (
                              <Folder className="h-3.5 w-3.5 shrink-0 text-[#FD690F]" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                            )}
                            <span className="truncate font-mono text-[11.5px] text-slate-200">
                              {entry.name}
                            </span>
                          </span>
                          <span className="shrink-0 text-[10px] text-slate-500">
                            {entry.isDirectory ? t("folder", "folder") : formatFileSize(entry.sizeBytes || 0)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {/* 4C. TAB MEMORI */}
              {rootTab === "memori" ? (
                <div className="space-y-3">
                  <form onSubmit={handleAddMemory} className="flex items-center gap-1.5">
                    <input
                      type="text"
                      aria-label={t("Add permanent agent memory", "Tambah memori permanen agen")}
                      value={memoryDraft}
                      onChange={(e) => setMemoryDraft(e.target.value)}
                      placeholder={t("Add permanent agent memory...", "Tambah memori permanen agen...")}
                      className="sapbot-matte-card min-w-0 flex-1 rounded-xl border px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label={t("Save memory", "Simpan memori")}
                      style={{ backgroundColor: resolvedColor }}
                      className="sapbot-solid-accent rounded-xl px-3 py-2 text-xs font-semibold text-white transition hover:brightness-110"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </form>

                  <input
                    type="search"
                    aria-label={t("Search memories", "Cari memori")}
                    value={memorySearchQuery}
                    onChange={(e) => setMemorySearchQuery(e.target.value)}
                    placeholder={t("Search memories (FTS5)...", "Cari memori (FTS5)...")}
                    className="sapbot-matte-inset w-full rounded-xl border px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
                  />

                  {(() => {
                    const displayedMemories = memorySearchHits ?? memories;
                    if (displayedMemories.length === 0) {
                      return (
                        <div className="sapbot-matte-card rounded-xl border p-4 text-center text-xs text-slate-400">
                          {memorySearchHits
                            ? t("No matching memories found.", "Tidak ada memori yang cocok.")
                            : t("No saved memories yet.", "Belum ada memori tersimpan.")}
                        </div>
                      );
                    }
                    return (
                      <div className="space-y-1.5">
                        {displayedMemories.slice(0, 12).map((mem) => (
                          <div
                            key={mem.id}
                            className="sapbot-matte-card group flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs text-slate-200"
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="break-words leading-relaxed">{mem.content}</p>
                              {mem.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {mem.tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="rounded-md border border-slate-700/80 bg-slate-900/70 px-1.5 py-0.5 font-mono text-[9.5px] text-slate-400"
                                    >
                                      #{tag}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                            {confirmDeleteMemoryId === mem.id ? (
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setConfirmDeleteMemoryId(null);
                                    try {
                                      setInspectorError(null);
                                      await window.sapbot.deleteMemory(mem.id);
                                      await loadMemories();
                                    } catch (err) {
                                      setInspectorError(
                                        err instanceof Error
                                          ? err.message
                                          : t("Failed to delete memory", "Gagal menghapus memori"),
                                      );
                                    }
                                  }}
                                  className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/30"
                                >
                                  {t("Delete?", "Hapus?")}
                                </button>
                                <button
                                  type="button"
                                  aria-label={t("Cancel delete", "Batal hapus")}
                                  onClick={() => setConfirmDeleteMemoryId(null)}
                                  className="rounded px-1 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                                >
                                  ✕
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={t("Delete memory", "Hapus memori")}
                                onClick={() => setConfirmDeleteMemoryId(mem.id)}
                                title={t("Delete memory", "Hapus memori")}
                                className="shrink-0 rounded p-0.5 text-slate-500 opacity-0 transition hover:text-rose-400 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => setPage("memories")}
                    className="sapbot-matte-card flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs text-slate-300 hover:border-zinc-500"
                  >
                    <span>
                      {t("Open full Memory & Notes manager", "Buka manajer Memori & Catatan lengkap")}
                    </span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}

              {/* 4C-2. TAB SUARA 3D (K2 · 07B — Zona Teks & Gelombang Spektral Terpisah) */}
              {rootTab === "suara" ? (
                <div className="space-y-3 pt-1">
                  {/* Card 1: Pitch Obsidian 2-Zone Spectral Stage */}
                  <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#030408]">
                    {/* Zone 1: Clean Top Header & Action Controls (Zero Overlap with Wave) */}
                    <div className="flex items-center justify-between gap-2.5 px-4 pt-3.5 pb-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="shrink-0 overflow-hidden rounded-full">
                          <BotAvatar
                            accent={agent.accent}
                            shape={agent.avatarShape}
                            color={agent.chatColor}
                            size={30}
                            running={dictating || speakingSample || agent.status === "running"}
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white">
                            {t("Live Voice Mode", "Mode Suara Langsung")} · {agent.name}
                          </div>
                          <div className="truncate text-[11px] text-slate-400">
                            {dictating
                              ? t("Listening via microphone...", "Mendengarkan melalui mikrofon...")
                              : speakingSample
                                ? t("Speaking preview aloud...", "Membacakan pratinjau suara...")
                                : liveVoiceMode
                                  ? t("Hands-free session active", "Sesi live hands-free aktif")
                                  : t("Ready for voice session", "Siap untuk sesi suara")}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onToggleDictation?.()}
                        disabled={!onToggleDictation}
                        className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                          dictating ? "bg-rose-500 text-white" : "bg-[#F5F7FA] text-[#05060A] hover:bg-white"
                        }`}
                      >
                        {dictating ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                        <span>{dictating ? t("Stop", "Stop") : t("Speak", "Bicara")}</span>
                      </button>
                    </div>

                    {/* Zone 2: Dedicated Pure Three.js 3D Spectral Horizon Canvas */}
                    <SpectralHorizonCanvas
                      state={
                        dictating
                          ? "listening"
                          : speakingSample
                            ? "speaking"
                            : liveVoiceMode
                              ? "speaking"
                              : "standby"
                      }
                      level={dictating ? 0.85 : speakingSample ? 0.78 : liveVoiceMode ? 0.48 : 0}
                      height={128}
                      horizon={0.45}
                      bgColor="#030408"
                      onClick={() => onToggleDictation?.()}
                      ariaLabel={t("Toggle voice dictation", "Mulai atau hentikan dikte suara")}
                    />
                  </div>

                  {/* Card 2: Compacttightly-spaced Voice Controls (Zero Large Gaps) */}
                  <div className="space-y-2">
                    {onToggleLiveVoice ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0D0F16] px-3.5 py-2.5">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-200">
                            {t("In-Chat Live Voice Loop", "Mode Suara Chat (Live Loop)")}
                          </div>
                          <div className="truncate text-[10.5px] text-slate-500">
                            {t(
                              "Speak replies only for Live Voice mic turns (typed chat stays silent)",
                              "Balas suara khusus input Live Voice (ketik & dikte tetap teks)",
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={onToggleLiveVoice}
                          className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                            liveVoiceMode
                              ? "border-[#2CE58B]/40 bg-[#2CE58B]/15 text-[#2CE58B]"
                              : "border-white/10 bg-[#05060A] text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          {liveVoiceMode ? t("Live ON", "AKTIF") : t("Live OFF", "MATI")}
                        </button>
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0D0F16] px-3.5 py-2.5">
                      <span className="text-xs text-slate-300">
                        {t("Language Detection", "Bahasa & Aksentuasi")}
                      </span>
                      <span className="text-xs font-semibold text-cyan-300">
                        {t("Auto (ID / EN)", "Otomatis (ID / EN)")}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0D0F16] px-3.5 py-2.5">
                      <span className="text-xs text-slate-300">
                        {t("Floating Voice HUD ('Hai Sap')", "Spotlight Global ('Hai Sap')")}
                      </span>
                      <button
                        type="button"
                        onClick={() => void window.sapbot.voiceHudShow("ui")}
                        className="rounded-full border border-white/10 bg-[#05060A] px-3 py-1 text-[11px] font-semibold text-amber-300 hover:border-amber-400/40"
                      >
                        {t("Summon HUD", "Buka HUD")}
                      </button>
                    </div>
                  </div>

                  {/* Card 3: Clean 2-Row Inline TTS Sound Check (No Narrow Horizontal Overflow) */}
                  <div className="space-y-2.5 rounded-2xl border border-white/10 bg-[#0D0F16] p-3">
                    <div className="flex items-center justify-between text-[10.5px] font-semibold tracking-wider text-slate-400 uppercase">
                      <span>{t("TTS Sound Check", "Uji Suara Balasan (TTS)")}</span>
                      <Volume2 className="h-3.5 w-3.5 text-cyan-300" />
                    </div>
                    <input
                      type="text"
                      aria-label={t("Speech preview text", "Teks pratinjau suara")}
                      value={voiceTestText}
                      onChange={(e) => setVoiceTestText(e.target.value)}
                      className="w-full min-w-0 rounded-xl border border-white/10 bg-[#05060A] px-3 py-2 text-xs text-slate-200 focus:border-cyan-400/50 focus:outline-none"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          if (!voiceTestText.trim()) return;
                          setSpeakingSample(true);
                          setInspectorError(null);
                          try {
                            const res = await speakWithSafeFallback(window.sapbot, voiceTestText.trim(), {
                              language: language === "id" ? "id" : "en",
                            });
                            if (!res.ok && res.error && res.error !== "Speech cancelled.") {
                              setInspectorError(res.error);
                            }
                          } catch (err) {
                            setInspectorError(
                              err instanceof Error
                                ? err.message
                                : t("Speech preview failed", "Pratinjau suara gagal"),
                            );
                          } finally {
                            setSpeakingSample(false);
                          }
                        }}
                        className="flex-1 inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                        title={t("Speak Preview", "Putar Suara")}
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                        <span>{t("Speak Preview", "Putar Suara")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSpeakingSample(false);
                          void window.sapbot
                            .voiceStopSpeaking()
                            .catch((err) =>
                              setInspectorError(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to stop voice", "Gagal menghentikan suara"),
                              ),
                            );
                        }}
                        className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-xl border border-white/10 bg-[#05060A] px-3 text-xs text-slate-300 hover:text-white"
                        title={t("Stop", "Stop")}
                      >
                        <VolumeX className="h-3.5 w-3.5" />
                        <span>{t("Stop", "Stop")}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* 4D. TAB MESIN / AGENT SETTINGS */}
              {rootTab === "mesin" ? (
                <div className="space-y-4">
                  {/* Centered Avatar with Pencil badge + Name / Title / Description inputs */}
                  <div className="sapbot-matte-card space-y-3 rounded-2xl border p-3.5">
                    <div className="flex flex-col items-center pt-1">
                      <div className="relative">
                        <BotAvatar
                          accent={agent.accent}
                          shape={agent.avatarShape}
                          color={
                            colorThemeMode === "light"
                              ? (agent.chatColorLight ?? agent.chatColor)
                              : agent.chatColor
                          }
                          size={54}
                          running={agent.status === "running"}
                        />
                        <button
                          type="button"
                          onClick={() => setAvatarEditorOpen((v) => !v)}
                          title={t("Customize avatar & color", "Ubah avatar & warna")}
                          className="sapbot-matte-card absolute -right-1 -bottom-1 flex h-6 w-6 items-center justify-center rounded-full border text-slate-200 shadow hover:border-zinc-500"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="agent-settings-name"
                          className="block px-0.5 text-[11px] font-medium text-slate-400"
                        >
                          {t("Name", "Nama")}
                        </label>
                        <input
                          id="agent-settings-name"
                          type="text"
                          value={nameDraft}
                          onChange={(e) => setNameDraft(e.target.value)}
                          onBlur={() => {
                            if (nameDraft.trim() && nameDraft.trim() !== agent.name) {
                              void onUpdateAgent({ id: agent.id, name: nameDraft.trim() });
                              flashSave(t("Saved", "Disimpan"));
                            }
                          }}
                          placeholder={t("Agent Name", "Nama Agen")}
                          className="sapbot-matte-inset w-full rounded-xl border px-3 py-2 text-xs font-semibold text-slate-100 focus:border-zinc-500 focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="agent-settings-title"
                          className="block px-0.5 text-[11px] font-medium text-slate-400"
                        >
                          {t("Title", "Judul")}
                        </label>
                        <input
                          id="agent-settings-title"
                          type="text"
                          value={roleDraft}
                          onChange={(e) => setRoleDraft(e.target.value)}
                          onBlur={() => {
                            if (roleDraft.trim() !== agent.role) {
                              void onUpdateAgent({ id: agent.id, role: roleDraft.trim() });
                              flashSave(t("Saved", "Disimpan"));
                            }
                          }}
                          placeholder={t(
                            "Short role summary (e.g. Fleet Builder)",
                            "Ringkasan peran singkat (mis. Perancang Agen)",
                          )}
                          className="sapbot-matte-inset w-full rounded-xl border px-3 py-2 text-xs text-slate-200 focus:border-zinc-500 focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="agent-settings-description"
                          className="block px-0.5 text-[11px] font-medium text-slate-400"
                        >
                          {t("Description", "Deskripsi")}
                        </label>
                        <textarea
                          id="agent-settings-description"
                          rows={3}
                          value={descriptionDraft}
                          onChange={(e) => setDescriptionDraft(e.target.value)}
                          onBlur={() => {
                            if (descriptionDraft !== (agent.description ?? "")) {
                              void onUpdateAgent({ id: agent.id, description: descriptionDraft });
                              flashSave(t("Saved", "Disimpan"));
                            }
                          }}
                          placeholder={t(
                            "What this agent specializes in and when collaborators should delegate to it...",
                            "Keahlian utama agen ini dan kapan rekan tim harus mendelegasikan tugas...",
                          )}
                          className="sapbot-matte-inset w-full rounded-xl border p-2.5 text-xs leading-relaxed text-slate-200 placeholder-slate-600 focus:border-zinc-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Collapsible Avatar Shape & Color Studio (triggered by pencil badge or Chat color row) */}
                    {avatarEditorOpen ? (
                      <div className="space-y-2.5 border-t border-slate-800/70 pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                            {t("Shape & Color", "Bentuk & Warna")}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <div className="sapbot-matte-inset inline-flex rounded-lg border p-0.5 text-[10px]">
                              <button
                                type="button"
                                onClick={() => setColorThemeMode("dark")}
                                className={`rounded-md px-2 py-0.5 font-medium transition ${
                                  colorThemeMode === "dark"
                                    ? "sapbot-active-chip font-semibold"
                                    : "text-slate-500 hover:text-slate-300"
                                }`}
                              >
                                {t("Dark", "Gelap")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setColorThemeMode("light")}
                                className={`rounded-md px-2 py-0.5 font-medium transition ${
                                  colorThemeMode === "light"
                                    ? "sapbot-active-chip font-semibold"
                                    : "text-slate-500 hover:text-slate-300"
                                }`}
                              >
                                {t("Light", "Terang")}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const nextColor =
                                  BOT_COLOR_PRESETS[Math.floor(Math.random() * BOT_COLOR_PRESETS.length)]
                                    ?.hex ?? resolvedColor;
                                const nextShape =
                                  BOT_SHAPES[Math.floor(Math.random() * BOT_SHAPES.length)]?.id ?? "bulat";
                                void onUpdateAgent({
                                  id: agent.id,
                                  avatarShape: nextShape,
                                  chatColor: nextColor,
                                });
                                flashSave(t("Shuffled", "Diacak"));
                              }}
                              title={t("Shuffle shape & color", "Acak bentuk & warna")}
                              className="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-400 hover:text-white"
                            >
                              <Shuffle className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <BotShapeAndColorPicker
                          compact
                          language={language}
                          shape={agent.avatarShape ?? "bulat"}
                          color={
                            colorThemeMode === "light"
                              ? (agent.chatColorLight ?? resolvedColor)
                              : resolvedColor
                          }
                          onChangeShape={(nextShape) =>
                            void onUpdateAgent({ id: agent.id, avatarShape: nextShape })
                          }
                          onChangeColor={(hex) =>
                            void onUpdateAgent(
                              colorThemeMode === "light"
                                ? { id: agent.id, chatColorLight: hex }
                                : { id: agent.id, chatColor: hex },
                            )
                          }
                        />
                      </div>
                    ) : null}
                  </div>

                  {/* Instructions collapsible editor row + Brain */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                        {t("Instructions", "Instruksi")}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {instructionsDraft.length}/16,000
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      value={instructionsDraft}
                      onChange={(e) => setInstructionsDraft(e.target.value)}
                      onBlur={() => {
                        if (instructionsDraft !== agent.systemPrompt) {
                          void onUpdateAgent({ id: agent.id, systemPrompt: instructionsDraft });
                          flashSave(t("Instructions saved", "Instruksi disimpan"));
                        }
                      }}
                      placeholder={t(
                        "Write custom instructions, coding conventions, or persona rules for this agent...",
                        "Tulis instruksi khusus, konvensi kode, atau aturan persona untuk agen ini...",
                      )}
                      className="sapbot-matte-card w-full rounded-xl border p-2.5 text-xs text-slate-200 placeholder-slate-600 focus:border-zinc-500 focus:outline-none"
                    />
                  </div>

                  {/* Group: Brain (Provider, Model, Reasoning Effort, Fast Mode, Backup Models) */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      {t("Brain", "Otak Model")}
                    </div>
                    <div className="sapbot-matte-card overflow-hidden rounded-2xl border">
                      {/* Interactive Provider & Model Picker */}
                      <div className="border-b border-slate-800/70 p-2.5">
                        <div className="mb-1.5 flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-xs text-slate-300">
                            <Cpu className="h-3.5 w-3.5 text-emerald-400" />
                            <span>{t("Primary Model", "Model Utama")}</span>
                          </div>
                          <button
                            type="button"
                            onClick={onOpenManageProviders}
                            className="text-[10px] font-medium text-slate-400 hover:text-slate-200"
                          >
                            {t("Subscriptions & Keys", "Langganan & Kunci")}
                          </button>
                        </div>
                        <ProviderModelPicker
                          variant="inline"
                          providerId={agent.providerId}
                          model={agent.model}
                          availability={providers}
                          hiddenModels={hiddenModels}
                          accounts={accounts}
                          selectedAccountId={agent.preferredAccountId ?? null}
                          onSelect={(nextProv, nextMod) => {
                            void onUpdateAgent({
                              id: agent.id,
                              providerId: nextProv,
                              model: nextMod,
                              ...(nextProv !== agent.providerId ? { preferredAccountId: null } : {}),
                            });
                            flashSave(t("Model updated", "Model diperbarui"));
                          }}
                          onSelectAccount={(nextAccountId) => {
                            void onUpdateAgent({
                              id: agent.id,
                              preferredAccountId: nextAccountId,
                            });
                            flashSave(t("Account updated", "Akun diperbarui"));
                          }}
                          onOpenManageProviders={onOpenManageProviders}
                          onRefreshProviders={onRefreshProviders}
                        />
                      </div>

                      {/* Preferred Account / Email Selector */}
                      {(() => {
                        const provAccounts = accounts.filter((a) => a.providerId === agent.providerId);
                        if (provAccounts.length === 0) return null;
                        const usageMap = buildUsageByAccountMap(usageSummary);
                        return (
                          <div className="flex items-center justify-between gap-2.5 border-b border-slate-800/70 px-3 py-2.5">
                            <span className="shrink-0 text-xs text-slate-400">
                              {t("Account / Email", "Akun / Email")}
                            </span>
                            <select
                              aria-label={t("Preferred account", "Akun pilihan")}
                              value={agent.preferredAccountId ?? ""}
                              onChange={(e) => {
                                const val = e.target.value.trim() || null;
                                void onUpdateAgent({ id: agent.id, preferredAccountId: val });
                                flashSave(t("Account updated", "Akun diperbarui"));
                              }}
                              className="sapbot-matte-inset min-w-0 max-w-[126px] truncate rounded-lg border px-2 py-1 text-[11px] text-slate-200 focus:border-zinc-500 focus:outline-none"
                            >
                              <option value="">
                                {t("Auto (Active + Pool Rotation)", "Otomatis (Aktif + Rotasi Pool)")}
                              </option>
                              {provAccounts.map((acc) => {
                                const stats = getAccountUsageBreakdown(acc, usageMap);
                                const totalTok = stats.sapbotTokens + stats.cliTokens;
                                return (
                                  <option key={acc.id} value={acc.id}>
                                    {getAccountPrimaryName(acc)}
                                    {totalTok > 0 ? ` (${formatCompactTokens(totalTok)} tok)` : ""}
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                        );
                      })()}

                      {/* Reasoning Effort */}
                      <div className="flex items-center justify-between border-b border-slate-800/70 px-3 py-2">
                        <span className="text-xs text-slate-400">
                          {t("Reasoning effort", "Tingkat penalaran")}
                        </span>
                        <div className="sapbot-matte-inset flex flex-wrap justify-end gap-0.5 rounded-lg border p-0.5 text-[10px]">
                          {(
                            findModelOption(
                              agent.providerId,
                              agent.model,
                              providers.find((p) => p.id === agent.providerId)?.models,
                            )?.supportedReasoningEfforts ??
                            (["low", "medium", "high", "max"] as readonly ReasoningEffort[])
                          ).map((level) => (
                            <button
                              key={level}
                              type="button"
                              onClick={() => void onUpdateAgent({ id: agent.id, reasoningEffort: level })}
                              className={`rounded-md px-2 py-0.5 font-semibold capitalize transition ${
                                agent.reasoningEffort === level
                                  ? "sapbot-active-chip font-semibold"
                                  : "text-slate-400 hover:text-slate-200"
                              }`}
                            >
                              {level}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Fast Mode Toggle */}
                      <div className="flex items-center justify-between border-b border-slate-800/70 px-3 py-2">
                        <div className="flex items-center gap-1.5 text-xs text-slate-400">
                          <Zap className="h-3.5 w-3.5 text-amber-400" />
                          <span>{t("Fast mode", "Mode cepat")}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onUpdateAgent({ id: agent.id, fastMode: !agent.fastMode })}
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-semibold transition ${
                            agent.fastMode
                              ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40"
                              : "bg-slate-900 text-slate-500 hover:text-slate-300"
                          }`}
                        >
                          {agent.fastMode ? t("Fast ON", "Cepat AKTIF") : t("Standard", "Standar")}
                        </button>
                      </div>

                      {/* Backup Models Sub-Page Row */}
                      <InspectorLinkRow
                        icon={<ArrowLeftRight className="h-3.5 w-3.5 text-slate-400" />}
                        label={t("Backup models", "Model cadangan")}
                        value={
                          agent.backupModels.length > 0
                            ? t(
                                `${agent.backupModels.length} configured`,
                                `${agent.backupModels.length} diatur`,
                              )
                            : t("None", "Tidak ada")
                        }
                        onClick={() => setPage("backup-models")}
                      />
                    </div>
                  </div>

                  {/* Group: What it knows (Memories, Skills, Files, Tables) */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      {t("What it knows", "Pengetahuan")}
                    </div>
                    <div className="sapbot-matte-card overflow-hidden rounded-2xl border">
                      <InspectorLinkRow
                        icon={<Brain className="h-3.5 w-3.5 text-violet-400" />}
                        label={t("Memories", "Memori")}
                        value={String(memories.length)}
                        onClick={() => setPage("memories")}
                      />
                      <InspectorLinkRow
                        icon={<Sparkles className="h-3.5 w-3.5 text-amber-400" />}
                        label={t("Skills", "Keahlian")}
                        value={String(skills.length)}
                        onClick={() => setPage("skills")}
                      />
                      <InspectorLinkRow
                        icon={<Folder className="h-3.5 w-3.5 text-emerald-400" />}
                        label={t("Workspace files", "File ruang kerja")}
                        value={String(files.length)}
                        onClick={() => setPage("files")}
                      />
                      <InspectorLinkRow
                        icon={<Share2 className="h-3.5 w-3.5 text-slate-400" />}
                        label={t("Mailbox & Shared KV", "Kotak Surat & KV Bersama")}
                        value={String(sharedKv.length)}
                        onClick={() => setPage("shared")}
                      />
                      <InspectorLinkRow
                        icon={<Database className="h-3.5 w-3.5 text-emerald-400" />}
                        label={t("Shared SQLite tables", "Tabel SQLite Bersama")}
                        value={String(dataTables.length)}
                        onClick={() => {
                          void loadAgentDataTables();
                          setPage("data-tables");
                        }}
                      />
                    </div>
                  </div>

                  {/* Group: What it does (Routines, Embedded Browser) */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      {t("What it does", "Kemampuan")}
                    </div>
                    <div className="sapbot-matte-card overflow-hidden rounded-2xl border">
                      <InspectorLinkRow
                        icon={<Clock className="h-3.5 w-3.5 text-emerald-400" />}
                        label={t("Routines & Cron", "Rutinitas & Cron")}
                        value={String(routines.length)}
                        onClick={() => setPage("routines")}
                      />
                      <InspectorLinkRow
                        icon={<Globe className="h-3.5 w-3.5 text-cyan-400" />}
                        label={t("Embedded Browser & CDP", "Peramban Tersemat & CDP")}
                        value={browserActive ? t("Active", "Aktif") : t("Open", "Buka")}
                        onClick={() => setPage("browser")}
                      />
                    </div>
                  </div>

                  {/* Group: Rules (Permissions, Folders, Advanced) */}
                  <div className="space-y-1.5">
                    <div className="px-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      {t("Rules", "Aturan")}
                    </div>
                    <div className="sapbot-matte-card overflow-hidden rounded-2xl border">
                      <InspectorLinkRow
                        icon={<ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />}
                        label={t("Permissions", "Izin")}
                        value={permissionLabels[agent.permissionMode]}
                        onClick={() => setPage("permissions")}
                      />
                      <InspectorLinkRow
                        icon={<FolderOpen className="h-3.5 w-3.5 text-amber-400" />}
                        label={t("Folders", "Folder")}
                        value={
                          agent.allowedFolders.length > 0
                            ? t(
                                `+${agent.allowedFolders.length} folders`,
                                `+${agent.allowedFolders.length} folder`,
                              )
                            : t("Workspace", "Ruang Kerja")
                        }
                        onClick={() => setPage("folders")}
                      />
                      <InspectorLinkRow
                        icon={<SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />}
                        label={t("Advanced", "Lanjutan")}
                        value=""
                        onClick={() => setPage("advanced")}
                      />
                    </div>
                  </div>

                  {/* Notification Level */}
                  <div className="sapbot-matte-card overflow-hidden rounded-2xl border">
                    <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
                      <div className="flex shrink-0 items-center gap-1.5 text-xs text-slate-300">
                        <Bell className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span>{t("Notifications", "Notifikasi")}</span>
                      </div>
                      <select
                        aria-label={t("Notifications", "Notifikasi")}
                        value={agent.notificationLevel}
                        onChange={(e) =>
                          void onUpdateAgent({
                            id: agent.id,
                            notificationLevel: e.target.value as Agent["notificationLevel"],
                          })
                        }
                        className="sapbot-matte-inset min-w-0 max-w-[148px] truncate rounded-lg border px-2.5 py-1 text-[11px] text-slate-200 focus:border-zinc-500 focus:outline-none"
                      >
                        <option value="default">{t("Follow computer", "Ikuti komputer")}</option>
                        <option value="all">{t("All messages", "Semua pesan")}</option>
                        <option value="mentions">{t("Mentions only", "Hanya penyebutan")}</option>
                        <option value="muted">{t("Muted", "Dibisukan")}</option>
                      </select>
                    </div>
                  </div>

                  {/* Delete Agent Quick Action */}
                  {onDeleteAgent && (
                    <div>
                      {!confirmDeleteAgent ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAgent(true)}
                          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-300 transition hover:border-rose-500/50 hover:bg-rose-500/15"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">
                            {t("Delete Agent", "Hapus Agen")} · {agent.name}
                          </span>
                        </button>
                      ) : (
                        <div className="space-y-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-3">
                          <p className="text-center text-[11px] text-rose-200">
                            {t("Permanently delete", "Hapus permanen")} <strong>{agent.name}</strong>{" "}
                            {t("and its threads?", "dan semua utasnya?")}
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAgent(false)}
                              className="sapbot-matte-inset flex-1 rounded-xl border py-1.5 text-xs font-medium text-slate-200 hover:border-zinc-500"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteAgent(false);
                                void onDeleteAgent(agent.id);
                              }}
                              className="sapbot-solid-accent flex-1 rounded-xl bg-rose-600 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
                            >
                              {t("Confirm Delete", "Konfirmasi Hapus")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )
        ) : null}

        {/* ==================== SUB-PAGE: PERMISSIONS ==================== */}
        {page === "permissions" ? (
          <div className="space-y-4">
            <div className="sapbot-matte-card rounded-2xl border p-3.5 space-y-3">
              <div>
                <div className="mb-1.5 block text-xs font-semibold text-slate-200">
                  {t("Access Level", "Tingkat Akses")}
                </div>
                <select
                  aria-label={t("Access Level", "Tingkat Akses")}
                  value={agent.permissionMode}
                  onChange={(e) =>
                    void onUpdateAgent({
                      id: agent.id,
                      permissionMode: e.target.value as Agent["permissionMode"],
                    })
                  }
                  className="sapbot-matte-inset w-full rounded-xl border px-3 py-2 text-xs text-slate-100"
                >
                  <option value="workspace-only">
                    {t(
                      "Workspace only (Confined to agent folders)",
                      "Hanya ruang kerja (Terbatas pada folder agen)",
                    )}
                  </option>
                  <option value="ask">
                    {t(
                      "Ask before acting (Prompt before outside edits)",
                      "Tanya sebelum bertindak (Konfirmasi sebelum ubah di luar folder)",
                    )}
                  </option>
                  <option value="full-access">
                    {t("Full access (Unrestricted local tools)", "Akses penuh (Alat lokal tanpa batas)")}
                  </option>
                </select>
                <p className="mt-2 text-[11px] text-slate-400">
                  {agent.permissionMode === "workspace-only" &&
                    t(
                      "Agent tools are restricted to its own workspace directory and any added folders.",
                      "Alat agen dibatasi hanya pada direktori ruang kerjanya sendiri dan folder tambahan.",
                    )}
                  {agent.permissionMode === "ask" &&
                    t(
                      "Agent can read files and asks before executing destructive shell commands.",
                      "Agen dapat membaca file dan meminta persetujuan sebelum menjalankan perintah shell berisiko.",
                    )}
                  {agent.permissionMode === "full-access" &&
                    (isRemoteHost
                      ? t(
                          "Agent has full autonomous access to run commands and edit files on this host.",
                          "Agen memiliki akses otonom penuh untuk menjalankan perintah dan mengedit file di host ini.",
                        )
                      : t(
                          "Agent has full autonomous access to run commands and edit files on this Mac.",
                          "Agen memiliki akses otonom penuh untuk menjalankan perintah dan mengedit file di Mac ini.",
                        ))}
                </p>
              </div>

              <div className="flex items-center justify-between border-t border-slate-800 pt-3">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    {t("Computer Use", "Kontrol Komputer")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {isRemoteHost
                      ? t(
                          "Allow this agent to capture screenshots and control desktop apps on this host.",
                          "Izinkan agen ini mengambil tangkapan layar dan mengontrol aplikasi desktop di host ini.",
                        )
                      : t(
                          "Allow this agent to capture screenshots and control macOS apps.",
                          "Izinkan agen ini mengambil tangkapan layar dan mengontrol aplikasi macOS.",
                        )}
                  </div>
                </div>
                <input
                  type="checkbox"
                  aria-label={t(
                    "Computer Use (Screenshots & UI)",
                    "Penggunaan Komputer (Tangkapan Layar & UI)",
                  )}
                  checked={agent.computerUse}
                  onChange={(e) => void onUpdateAgent({ id: agent.id, computerUse: e.target.checked })}
                  className="h-4 w-4 accent-emerald-500"
                />
              </div>

              <div className="flex items-center justify-between border-t border-slate-800 pt-3">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    {t("Local scripts & automation", "Skrip lokal & otomasi")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t(
                      "Allow this agent to run scheduled routines and local bash scripts.",
                      "Izinkan agen ini menjalankan rutinitas terjadwal dan skrip bash lokal.",
                    )}
                  </div>
                </div>
                <input
                  type="checkbox"
                  aria-label={t("Local scripts & automation", "Skrip lokal & otomasi")}
                  checked={agent.allowAutomation}
                  onChange={(e) => void onUpdateAgent({ id: agent.id, allowAutomation: e.target.checked })}
                  className="h-4 w-4 accent-emerald-500"
                />
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    {t("Execution Sandbox", "Sandbox Eksekusi")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t(
                      "Isolate shell commands inside an ephemeral Docker container (requires Docker).",
                      "Isolasi perintah shell di dalam container Docker sementara (butuh Docker).",
                    )}
                  </div>
                </div>
                <select
                  aria-label={t("Execution Sandbox", "Sandbox Eksekusi")}
                  value={agent.executionSandbox ?? "host"}
                  onChange={(e) =>
                    void onUpdateAgent({
                      id: agent.id,
                      executionSandbox: e.target.value as "host" | "docker",
                    })
                  }
                  className="sapbot-matte-inset rounded-lg border px-2.5 py-1 text-xs text-slate-100"
                >
                  <option value="host">{t("Host (OS Sandbox)", "Host (Sandbox OS)")}</option>
                  <option value="docker">{t("Docker Container", "Container Docker")}</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-800/80 pt-3">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    {t("Max Turns / Hour (Rate Limit)", "Batas Maksimal Putaran / Jam")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t("0 = unlimited turns per hour.", "0 = tanpa batas putaran per jam.")}
                  </div>
                </div>
                <input
                  type="number"
                  aria-label={t("Max Turns / Hour (Rate Limit)", "Batas Maksimal Putaran / Jam")}
                  min={0}
                  max={500}
                  value={agent.maxTurnsPerHour ?? 0}
                  onChange={(e) => {
                    const parsed = Math.max(0, Math.min(500, Number(e.target.value) || 0));
                    void onUpdateAgent({ id: agent.id, maxTurnsPerHour: parsed });
                  }}
                  className="sapbot-matte-inset w-20 rounded-lg border px-2.5 py-1 text-right font-mono text-xs text-slate-100"
                />
              </div>
            </div>
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: FOLDERS ==================== */}
        {page === "folders" ? (
          <div className="space-y-4">
            <div className="sapbot-matte-card rounded-2xl border p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    {t("Additional Allowed Folders", "Folder Tambahan yang Diizinkan")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t(
                      "Directories this agent can read and edit besides its own workspace.",
                      "Direktori yang dapat dibaca dan diedit agen ini selain ruang kerjanya sendiri.",
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    setInspectorError(null);
                    if (isRemoteHost) {
                      setRemoteFolderOpen(true);
                      return;
                    }
                    try {
                      const picked = await window.sapbot.pickDirectory();
                      if (!picked) return;
                      if (!agent.allowedFolders.includes(picked)) {
                        await onUpdateAgent({
                          id: agent.id,
                          allowedFolders: [...agent.allowedFolders, picked],
                        });
                      }
                    } catch (err) {
                      setInspectorError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to add folder.", "Gagal menambah folder."),
                      );
                    }
                  }}
                  className="sapbot-matte-pill shrink-0 rounded-xl border px-2.5 py-1 text-xs font-semibold text-slate-200 hover:border-zinc-500"
                >
                  {t("+ Add Folder", "+ Tambah Folder")}
                </button>
              </div>
              <div className="space-y-1.5">
                {agent.allowedFolders.map((dir) => (
                  <div
                    key={dir}
                    className="sapbot-matte-inset flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate font-mono text-[11px] text-slate-200">{dir}</span>
                    <button
                      type="button"
                      aria-label={t(`Remove allowed folder ${dir}`, `Hapus folder diizinkan ${dir}`)}
                      title={t("Remove folder", "Hapus folder")}
                      onClick={() =>
                        void onUpdateAgent({
                          id: agent.id,
                          allowedFolders: agent.allowedFolders.filter((d) => d !== dir),
                        })
                      }
                      className="shrink-0 text-rose-400 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {agent.allowedFolders.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    {t(
                      "Only primary workspace folder is mounted.",
                      "Hanya folder ruang kerja utama yang terpasang.",
                    )}
                  </p>
                ) : null}
              </div>

              <div className="border-t border-slate-800/70 pt-3">
                <div className="mb-1.5 text-xs font-semibold text-slate-200">
                  {t("Excluded Folders", "Folder Dikecualikan")}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    aria-label={t("Folder pattern to exclude", "Pola folder yang dikecualikan")}
                    value={excludeFolderDraft}
                    onChange={(e) => setExcludeFolderDraft(e.target.value)}
                    placeholder={t("e.g. node_modules or .env", "mis. node_modules atau .env")}
                    className="sapbot-matte-inset flex-1 rounded-xl border px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = excludeFolderDraft.trim();
                      if (!trimmed) return;
                      if (!agent.excludedFolders.includes(trimmed)) {
                        void onUpdateAgent({
                          id: agent.id,
                          excludedFolders: [...agent.excludedFolders, trimmed],
                        });
                      }
                      setExcludeFolderDraft("");
                    }}
                    className="sapbot-matte-pill rounded-xl border px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-zinc-500"
                  >
                    {t("Exclude", "Kecualikan")}
                  </button>
                </div>
                <div className="mt-2 space-y-1">
                  {agent.excludedFolders.map((ex) => (
                    <div
                      key={ex}
                      className="sapbot-matte-inset flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-xs"
                    >
                      <span className="truncate font-mono text-[11px] text-rose-300">{ex}</span>
                      <button
                        type="button"
                        aria-label={t(`Remove excluded folder ${ex}`, `Hapus pengecualian folder ${ex}`)}
                        title={t("Remove exclusion", "Hapus pengecualian")}
                        onClick={() =>
                          void onUpdateAgent({
                            id: agent.id,
                            excludedFolders: agent.excludedFolders.filter((d) => d !== ex),
                          })
                        }
                        className="shrink-0 text-slate-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: BACKUP MODELS ==================== */}
        {page === "backup-models" ? (
          <div className="space-y-4">
            <div className="sapbot-matte-card rounded-2xl border p-3.5 space-y-3.5">
              {/* Primary Model Reference */}
              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold tracking-wider text-emerald-300 uppercase">
                    {t("Primary Model", "Model Utama")}
                  </span>
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                    {getProviderDescriptor(agent.providerId)?.displayName ??
                      providers.find((p) => p.id === agent.providerId)?.displayName ??
                      agent.providerId}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    {(() => {
                      const primaryProv = providers.find((p) => p.id === agent.providerId);
                      return formatModelDisplayName(
                        agent.providerId,
                        agent.model,
                        primaryProv?.models,
                        primaryProv?.modelLabels,
                      );
                    })()}
                  </span>
                  <span className="font-mono text-[10px] text-emerald-300/80">{agent.model}</span>
                </div>
              </div>

              {/* Automatic Switch Behavior Toggle */}
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2.5">
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    {t("Switch automatically", "Beralih otomatis")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {agent.backupModelsAutomatic !== false
                      ? t(
                          "Automatically fail over when rate-limited or offline",
                          "Otomatis beralih saat terkena batas kecepatan atau luring",
                        )
                      : t(
                          "Keep list saved without automatic failover",
                          "Simpan daftar tanpa peralihan otomatis",
                        )}
                  </div>
                </div>
                <input
                  type="checkbox"
                  aria-label={t("Switch automatically", "Beralih otomatis")}
                  checked={agent.backupModelsAutomatic !== false}
                  onChange={(e) =>
                    void onUpdateAgent({
                      id: agent.id,
                      backupModelsAutomatic: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-emerald-500"
                />
              </div>

              {/* Ordered Backup Model List */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    {t("Fallback Order", "Urutan Cadangan")} ({agent.backupModels.length}/8)
                  </span>
                  {agent.backupModels.length > 0 &&
                    (confirmClearBackups ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmClearBackups(false);
                            try {
                              await onUpdateAgent({ id: agent.id, backupModels: [] });
                            } catch (err) {
                              setInspectorError(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to clear backup models.", "Gagal menghapus model cadangan."),
                              );
                            }
                          }}
                          className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/30"
                        >
                          {t("Confirm", "Konfirmasi")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearBackups(false)}
                          className="text-[10px] text-slate-400 hover:text-slate-200"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearBackups(true)}
                        className="text-[10px] text-rose-400 hover:text-rose-300"
                      >
                        {t("Clear all", "Hapus semua")}
                      </button>
                    ))}
                </div>

                {agent.backupModels.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-3 py-4 text-center text-xs text-slate-500">
                    {t(
                      "No backup models configured yet. Add up to 8 fallback models below.",
                      "Belum ada model cadangan diatur. Tambahkan hingga 8 model cadangan di bawah.",
                    )}
                  </div>
                ) : (
                  agent.backupModels.map((bm, i) => {
                    const provStatus = providers.find((p) => p.id === bm.providerId);
                    const provDesc = getProviderDescriptor(bm.providerId);
                    const friendlyName = formatModelDisplayName(
                      bm.providerId,
                      bm.model,
                      provStatus?.models,
                      provStatus?.modelLabels,
                    );
                    return (
                      <div
                        key={`${bm.providerId}-${bm.model}-${i}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="sapbot-matte-inset rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-200">
                              #{i + 1}
                            </span>
                            <span className="truncate font-semibold text-slate-100">{friendlyName}</span>
                            {provStatus?.available ? (
                              <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-400" />
                            ) : (
                              <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[9px] text-amber-300">
                                {t("Setup", "Atur")}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
                            <span>{provDesc?.displayName ?? bm.providerId}</span>
                            <span>•</span>
                            <span className="truncate font-mono text-slate-500">{bm.model}</span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={i === 0}
                            aria-label={t(`Move ${friendlyName} up`, `Naikkan ${friendlyName}`)}
                            title={t("Move up", "Naikkan")}
                            onClick={() => {
                              if (i === 0) return;
                              const next = [...agent.backupModels];
                              const temp = next[i - 1];
                              if (!temp || !next[i]) return;
                              next[i - 1] = next[i];
                              next[i] = temp;
                              void onUpdateAgent({ id: agent.id, backupModels: next });
                            }}
                            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={i === agent.backupModels.length - 1}
                            aria-label={t(`Move ${friendlyName} down`, `Turunkan ${friendlyName}`)}
                            title={t("Move down", "Turunkan")}
                            onClick={() => {
                              if (i >= agent.backupModels.length - 1) return;
                              const next = [...agent.backupModels];
                              const temp = next[i + 1];
                              if (!temp || !next[i]) return;
                              next[i + 1] = next[i];
                              next[i] = temp;
                              void onUpdateAgent({ id: agent.id, backupModels: next });
                            }}
                            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={t(
                              `Remove backup model ${friendlyName}`,
                              `Hapus model cadangan ${friendlyName}`,
                            )}
                            title={t("Remove backup model", "Hapus model cadangan")}
                            onClick={() =>
                              void onUpdateAgent({
                                id: agent.id,
                                backupModels: agent.backupModels.filter((_, idx) => idx !== i),
                              })
                            }
                            className="rounded p-1 text-rose-400 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Add Backup Model Selector */}
              {agent.backupModels.length < 8 && (
                <div className="space-y-2 border-t border-slate-800 pt-3">
                  <div className="text-[11px] font-semibold text-slate-300">
                    {t("Add Backup Model", "Tambah Model Cadangan")}
                  </div>
                  <select
                    aria-label={t("Backup provider", "Penyedia cadangan")}
                    value={backupProvider}
                    onChange={(e) => {
                      const p = e.target.value;
                      setBackupProvider(p);
                      const provAvail = providers.find((item) => item.id === p);
                      const firstMod =
                        getProviderModels(p, provAvail?.models, provAvail?.modelLabels)[0]?.id ??
                        getProviderDescriptor(p)?.defaultModel ??
                        provAvail?.defaultModel ??
                        "default";
                      setBackupModel(firstMod);
                    }}
                    className="w-full rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName} {p.available ? t("(Ready)", "(Siap)") : t("(Setup)", "(Atur)")}
                      </option>
                    ))}
                  </select>

                  <div className="flex gap-1.5">
                    <select
                      aria-label={t("Backup model", "Model cadangan")}
                      value={backupModel}
                      onChange={(e) => setBackupModel(e.target.value)}
                      className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      {(() => {
                        const backupProvAvail = providers.find((p) => p.id === backupProvider);
                        return getProviderModels(
                          backupProvider,
                          backupProvAvail?.models,
                          backupProvAvail?.modelLabels,
                        ).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} ({m.id})
                          </option>
                        ));
                      })()}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const targetModel = customBackupModel.trim() || backupModel.trim();
                        if (!targetModel) return;
                        const exists = agent.backupModels.some(
                          (bm) => bm.providerId === backupProvider && bm.model === targetModel,
                        );
                        if (exists) {
                          flashSave(t("Already in list", "Sudah ada di daftar"));
                          return;
                        }
                        void onUpdateAgent({
                          id: agent.id,
                          backupModels: [
                            ...agent.backupModels,
                            { providerId: backupProvider, model: targetModel },
                          ],
                        });
                        setCustomBackupModel("");
                        flashSave(t("Backup added", "Cadangan ditambahkan"));
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t("Add", "Tambah")}
                    </button>
                  </div>

                  <input
                    type="text"
                    aria-label={t("Custom backup model ID", "ID model cadangan kustom")}
                    value={customBackupModel}
                    onChange={(e) => setCustomBackupModel(e.target.value)}
                    placeholder={t(
                      "Or type custom model ID (optional)...",
                      "Atau ketik ID model kustom (opsional)...",
                    )}
                    className="w-full rounded-xl border border-slate-800/80 bg-slate-900/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 placeholder:text-slate-600"
                  />
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: ADVANCED ==================== */}
        {page === "advanced" ? (
          <div className="space-y-4">
            <div className="sapbot-matte-card rounded-2xl border p-3.5 space-y-3 text-xs">
              <div>
                <div className="mb-1 block font-semibold text-slate-200">
                  {t("When agent is busy", "Saat agen sedang sibuk")}
                </div>
                <select
                  aria-label={t("When agent is busy", "Saat agen sedang sibuk")}
                  value={agent.busyMessageMode}
                  onChange={(e) =>
                    void onUpdateAgent({
                      id: agent.id,
                      busyMessageMode: e.target.value as Agent["busyMessageMode"],
                    })
                  }
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="default">{t("Follow app default", "Ikuti bawaan aplikasi")}</option>
                  <option value="queue">{t("Queue message", "Antrekan pesan")}</option>
                  <option value="steer">{t("Steer running turn", "Arahkan giliran berjalan")}</option>
                </select>
              </div>

              <div>
                <div className="mb-1 block font-semibold text-slate-200">
                  {t("Browser profile", "Profil peramban")}
                </div>
                <select
                  aria-label={t("Browser profile", "Profil peramban")}
                  value={agent.browserProfile}
                  onChange={(e) => void onUpdateAgent({ id: agent.id, browserProfile: e.target.value })}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="shared">
                    {isRemoteHost
                      ? t("Shared host profile", "Profil host bersama")
                      : t("Shared computer profile", "Profil komputer bersama")}
                  </option>
                  <option value="agent">
                    {t("Agent's own isolated profile", "Profil terisolasi milik agen sendiri")}
                  </option>
                  {browserProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.proxyUrl ? " (proxy)" : ""}
                    </option>
                  ))}
                  {agent.browserProfile !== "shared" &&
                    agent.browserProfile !== "agent" &&
                    !browserProfiles.some((p) => p.id === agent.browserProfile) && (
                      <option value={agent.browserProfile}>{agent.browserProfile}</option>
                    )}
                </select>
              </div>

              <div className="border-t border-slate-800 pt-2.5">
                <div className="font-semibold text-slate-200">
                  {t("Working directory", "Direktori kerja")}
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-slate-400">
                  {agent.workspacePath}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setInspectorError(null);
                    if (isRemoteHost) {
                      setPage("files");
                      return;
                    }
                    void window.sapbot.revealInFinder(agent.workspacePath).catch((err) => {
                      setInspectorError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to open Finder", "Gagal membuka Finder"),
                      );
                    });
                  }}
                  className="mt-2 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                >
                  {isRemoteHost
                    ? t("Browse VPS Files", "Jelajahi File VPS")
                    : t("Reveal in Finder", "Tampilkan di Finder")}
                </button>
              </div>

              <div className="flex items-center justify-between border-t border-slate-800 pt-2.5">
                <div>
                  <div className="font-semibold text-slate-200">
                    {t("Allow agent to start new chat", "Izinkan agen memulai obrolan baru")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t(
                      "Can reset context when switching topics",
                      "Dapat mengatur ulang konteks saat mengganti topik",
                    )}
                  </div>
                </div>
                <input
                  type="checkbox"
                  aria-label={t("Allow agent to start new chat", "Izinkan agen memulai obrolan baru")}
                  checked={agent.allowNewChat}
                  onChange={(e) => void onUpdateAgent({ id: agent.id, allowNewChat: e.target.checked })}
                  className="h-4 w-4 accent-emerald-500"
                />
              </div>

              <div className="flex items-center justify-between border-t border-slate-800 pt-2.5">
                <div>
                  <div className="font-semibold text-slate-200">
                    {t("Quick acknowledgement", "Konfirmasi cepat")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {t("Show plan before long tasks", "Tampilkan rencana sebelum tugas panjang")}
                  </div>
                </div>
                <input
                  type="checkbox"
                  aria-label={t("Quick acknowledgement", "Konfirmasi cepat")}
                  checked={agent.quickAcknowledgement}
                  onChange={(e) =>
                    void onUpdateAgent({ id: agent.id, quickAcknowledgement: e.target.checked })
                  }
                  className="h-4 w-4 accent-emerald-500"
                />
              </div>

              <div className="space-y-2 border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setInspectorError(null);
                    void onStartNewChat().catch((err) => {
                      setInspectorError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to start new chat", "Gagal memulai obrolan baru"),
                      );
                    });
                  }}
                  className="w-full rounded-xl border border-slate-700 bg-slate-800 py-2 font-semibold text-slate-200 hover:bg-slate-700"
                >
                  {t("Start a new chat thread", "Mulai utas obrolan baru")}
                </button>
                {confirmClearChat ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearChat(false);
                        setInspectorError(null);
                        void onClearHistory()
                          .then(() => flashSave(t("Chat history deleted", "Riwayat obrolan dihapus")))
                          .catch((err) => {
                            setInspectorError(
                              err instanceof Error
                                ? err.message
                                : t("Failed to delete chat history", "Gagal menghapus riwayat obrolan"),
                            );
                          });
                      }}
                      className="sapbot-solid-accent flex-1 rounded-xl border border-rose-500 bg-rose-600 py-2 text-xs font-semibold text-white hover:bg-rose-500"
                    >
                      {t("Confirm Delete History", "Konfirmasi Hapus Riwayat")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearChat(false)}
                      className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearChat(true)}
                    className="w-full rounded-xl border border-rose-500/40 bg-rose-500/15 py-2 font-semibold text-rose-300 hover:bg-rose-500/25"
                  >
                    {t("Delete chat history", "Hapus riwayat obrolan")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenManageProviders}
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2 text-slate-400 hover:text-slate-200"
                >
                  {t("Manage computer providers...", "Kelola penyedia komputer...")}
                </button>
                {onDeleteAgent && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirmDeleteAgent) {
                        setConfirmDeleteAgent(true);
                        return;
                      }
                      setConfirmDeleteAgent(false);
                      void onDeleteAgent(agent.id);
                    }}
                    className={`w-full rounded-xl border py-2 font-semibold transition ${
                      confirmDeleteAgent
                        ? "sapbot-solid-accent border-rose-500 bg-rose-600 text-white hover:bg-rose-500"
                        : "border-rose-500/40 bg-rose-950/40 text-rose-300 hover:bg-rose-900/50"
                    }`}
                  >
                    {confirmDeleteAgent
                      ? `${t("Confirm Delete", "Konfirmasi Hapus")} ${agent.name}`
                      : `${t("Delete Agent", "Hapus Agen")} (${agent.name})`}
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: FILES ==================== */}
        {page === "files" ? (
          <div className="flex flex-1 flex-col gap-3">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-[11px] text-slate-300">
                  {subPath ? `/${subPath}` : `/ (${t("Workspace Root", "Akar Ruang Kerja")})`}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {subPath ? (
                  <button
                    type="button"
                    onClick={() => {
                      const parts = subPath.split("/").filter(Boolean);
                      parts.pop();
                      const parent = parts.join("/");
                      setSubPath(parent);
                      setPreview(null);
                      void loadFiles(parent);
                    }}
                    className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                    title={t("Up directory", "Ke folder induk")}
                    aria-label={t("Up directory", "Ke folder induk")}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setFilesError(null);
                    if (isRemoteHost) {
                      void navigator.clipboard
                        .writeText(agent.workspacePath)
                        .then(() => flashSave(t("VPS workspace path copied", "Jalur workspace VPS disalin")))
                        .catch(() => {});
                      return;
                    }
                    void window.sapbot.revealInFinder(agent.workspacePath).catch((err) => {
                      setFilesError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to open Finder", "Gagal membuka Finder"),
                      );
                    });
                  }}
                  className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                  title={
                    isRemoteHost
                      ? t("Copy VPS path", "Salin jalur VPS")
                      : t("Reveal in Finder", "Tampilkan di Finder")
                  }
                  aria-label={
                    isRemoteHost
                      ? t("Copy VPS path", "Salin jalur VPS")
                      : t("Reveal in Finder", "Tampilkan di Finder")
                  }
                >
                  {isRemoteHost ? <Copy className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            {allAgents.length > 1 ? (
              <div className="sapbot-matte-card flex items-center justify-between rounded-xl border px-2.5 py-1.5 text-[11px]">
                <span className="text-slate-400">{t("Transfer target:", "Target transfer:")}</span>
                <select
                  aria-label={t("Transfer target agent", "Agen target transfer")}
                  value={transferTargetAgentId}
                  onChange={(e) => setTransferTargetAgentId(e.target.value)}
                  className="rounded border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 focus:outline-none"
                >
                  {allAgents
                    .filter((a) => a.id !== agent.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                </select>
              </div>
            ) : null}

            {transferToast ? (
              <p className="rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11px] text-emerald-300">
                {transferToast}
              </p>
            ) : null}

            {filesError ? (
              <p className="rounded-lg bg-rose-500/10 p-2 text-xs text-rose-300">{filesError}</p>
            ) : null}

            <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
              {files.map((entry) => (
                <div
                  key={entry.relativePath}
                  className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-300 transition hover:bg-slate-800/70"
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenFile(entry)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {entry.isDirectory ? (
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    )}
                    <span className="truncate">{entry.name}</span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    {!entry.isDirectory ? (
                      <span className="font-mono text-[10px] text-slate-500">
                        {formatFileSize(entry.sizeBytes)}
                      </span>
                    ) : null}
                    {!entry.isDirectory && transferTargetAgentId ? (
                      <button
                        type="button"
                        onClick={() => void handleTransferFile(entry.relativePath)}
                        title={t(
                          "Copy file to target agent workspace",
                          "Salin file ke ruang kerja agen target",
                        )}
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-emerald-500/20 hover:text-emerald-300"
                      >
                        {t("Send", "Kirim")}
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            {preview ? (
              <div className="sapbot-matte-card flex flex-1 flex-col overflow-hidden rounded-xl border">
                <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5">
                  <span className="truncate font-mono text-[11px] text-emerald-300">
                    {preview.relativePath}
                  </span>
                </div>
                <pre className="flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                  {preview.content}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: MEMORIES ==================== */}
        {page === "memories" ? (
          <div className="flex flex-1 flex-col gap-3">
            <form onSubmit={handleAddMemory} className="space-y-2">
              <textarea
                rows={3}
                value={memoryDraft}
                onChange={(e) => setMemoryDraft(e.target.value)}
                aria-label={t("New persistent fact or preference", "Fakta atau preferensi permanen baru")}
                placeholder={t(
                  "Save a persistent fact or preference for this agent...",
                  "Simpan fakta atau preferensi permanen untuk agen ini...",
                )}
                className="sapbot-matte-card w-full rounded-xl border p-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
              />
              <button
                type="submit"
                className="sapbot-linear-cta inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition"
              >
                <Plus className="h-3.5 w-3.5" />
                {t("Save Memory", "Simpan Memori")}
              </button>
            </form>

            <input
              type="search"
              value={memorySearchQuery}
              onChange={(e) => setMemorySearchQuery(e.target.value)}
              aria-label={t("Search memories", "Cari memori")}
              placeholder={t("Search memories (FTS5)...", "Cari memori (FTS5)...")}
              className="sapbot-matte-inset w-full rounded-xl border px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
            />

            <div className="flex-1 space-y-2 overflow-y-auto">
              {(memorySearchHits ?? memories).map((mem) => (
                <div
                  key={mem.id}
                  className="sapbot-matte-card group relative rounded-xl border p-3 text-xs text-slate-200"
                >
                  <p className="break-words whitespace-pre-wrap pr-6 leading-relaxed">{mem.content}</p>
                  {mem.tags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {mem.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-slate-700/80 bg-slate-900/70 px-1.5 py-0.5 font-mono text-[9.5px] text-slate-400"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                  {confirmDeleteMemoryId === mem.id ? (
                    <div className="mt-2 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          setConfirmDeleteMemoryId(null);
                          setInspectorError(null);
                          try {
                            await window.sapbot.deleteMemory(mem.id);
                            await loadMemories();
                            flashSave(t("Memory deleted", "Memori dihapus"));
                          } catch (err) {
                            setInspectorError(
                              err instanceof Error
                                ? err.message
                                : t("Failed to delete memory", "Gagal menghapus memori"),
                            );
                          }
                        }}
                        className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                      >
                        {t("Confirm Delete", "Hapus")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteMemoryId(null)}
                        className="rounded-md border border-slate-700 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteMemoryId(mem.id)}
                      aria-label={t("Delete memory", "Hapus memori")}
                      title={t("Delete memory", "Hapus memori")}
                      className="absolute top-2.5 right-2.5 rounded p-1 text-slate-500 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: SKILLS ==================== */}
        {page === "skills" ? (
          <div className="space-y-2.5">
            {skills.map((skill) => (
              <div key={skill.path} className="sapbot-matte-card rounded-xl border p-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                    <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
                    {skill.name}
                  </span>
                  <span className="sapbot-matte-inset rounded-full border px-2 py-0.5 text-[10px] uppercase text-slate-400">
                    {skill.scope}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400">{skill.description}</p>
              </div>
            ))}
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: ROUTINES ==================== */}
        {page === "routines" ? (
          <div className="flex flex-1 flex-col gap-3">
            <form onSubmit={handleAddRoutine} className="sapbot-matte-card space-y-2 rounded-xl border p-3">
              <input
                value={routineName}
                onChange={(e) => setRoutineName(e.target.value)}
                aria-label={t("Routine title", "Judul rutinitas")}
                placeholder={t(
                  "Routine title (e.g. Daily Standup Digest)",
                  "Judul rutinitas (mis. Ringkasan Harian)",
                )}
                className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
              />
              <textarea
                rows={2}
                value={routinePrompt}
                onChange={(e) => setRoutinePrompt(e.target.value)}
                aria-label={t("Routine prompt", "Prompt rutinitas")}
                placeholder={t(
                  "Prompt to execute automatically...",
                  "Prompt untuk dijalankan secara otomatis...",
                )}
                className="sapbot-matte-inset w-full rounded-lg border p-2 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={routineCron}
                  onChange={(e) => setRoutineCron(e.target.value)}
                  aria-label={t("Cron expression", "Ekspresi cron")}
                  placeholder="Cron (*/15 * * * *)"
                  className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 font-mono text-xs text-slate-100"
                />
                <input
                  type="number"
                  min={1}
                  max={43200}
                  value={routineMinutes}
                  onChange={(e) => setRoutineMinutes(Number(e.target.value))}
                  aria-label={t("Interval in minutes", "Interval dalam menit")}
                  className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 text-xs text-slate-100"
                />
              </div>
              <button
                type="submit"
                className="sapbot-linear-cta w-full rounded-lg py-1.5 text-xs font-semibold transition"
              >
                {t("Create Routine", "Buat Rutinitas")}
              </button>
            </form>

            <div className="flex-1 space-y-2 overflow-y-auto">
              {routines.map((r) => {
                const notes = sharedKv.filter(
                  (kv) => kv.namespace === `routine:${r.id}` || kv.namespace === `routine_agent:${agent.id}`,
                );
                return (
                  <div key={r.id} className="sapbot-matte-card rounded-xl border p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold text-slate-100">{r.name}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          title={
                            r.enabled
                              ? t("Pause routine", "Jeda rutinitas")
                              : t("Resume routine", "Lanjutkan rutinitas")
                          }
                          aria-label={
                            r.enabled
                              ? t(`Pause routine ${r.name}`, `Jeda rutinitas ${r.name}`)
                              : t(`Resume routine ${r.name}`, `Lanjutkan rutinitas ${r.name}`)
                          }
                          onClick={async () => {
                            setInspectorError(null);
                            try {
                              await window.sapbot.toggleRoutine(r.id, !r.enabled);
                              await loadRoutines();
                            } catch (err) {
                              setInspectorError(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to update routine", "Gagal memperbarui rutinitas"),
                              );
                            }
                          }}
                          className={`rounded p-1 ${
                            r.enabled
                              ? "text-amber-400 hover:bg-amber-500/15"
                              : "text-slate-300 hover:bg-slate-800"
                          }`}
                        >
                          {r.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          title={t("Run routine now", "Jalankan rutinitas sekarang")}
                          aria-label={t(`Run routine ${r.name} now`, `Jalankan rutinitas ${r.name} sekarang`)}
                          onClick={async () => {
                            setInspectorError(null);
                            try {
                              await window.sapbot.runRoutineNow(r.id);
                              await loadRoutines();
                              flashSave(t("Routine triggered", "Rutinitas dijalankan"));
                            } catch (err) {
                              setInspectorError(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to run routine", "Gagal menjalankan rutinitas"),
                              );
                            }
                          }}
                          className="rounded p-1 text-emerald-400 hover:bg-emerald-500/15"
                        >
                          <Play className="h-3.5 w-3.5" />
                        </button>
                        {confirmDeleteRoutineId === r.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                setConfirmDeleteRoutineId(null);
                                setInspectorError(null);
                                try {
                                  await window.sapbot.deleteRoutine(r.id);
                                  await loadRoutines();
                                  flashSave(t("Routine deleted", "Rutinitas dihapus"));
                                } catch (err) {
                                  setInspectorError(
                                    err instanceof Error
                                      ? err.message
                                      : t("Failed to delete routine", "Gagal menghapus rutinitas"),
                                  );
                                }
                              }}
                              className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                            >
                              {t("Delete", "Hapus")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRoutineId(null)}
                              className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRoutineId(r.id)}
                            aria-label={t(`Delete routine ${r.name}`, `Hapus rutinitas ${r.name}`)}
                            title={t("Delete routine", "Hapus rutinitas")}
                            className="rounded p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 line-clamp-2 text-slate-400">{r.prompt}</p>
                    {notes.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1 border-t border-slate-800/70 pt-2">
                        {notes.slice(0, 6).map((kv) => (
                          <span
                            key={`${kv.namespace}:${kv.key}`}
                            className="rounded border border-slate-800 bg-slate-900/70 px-1.5 py-0.5 text-[10px]"
                          >
                            <span className="font-mono text-emerald-300">{kv.key}:</span>{" "}
                            <span className="text-slate-300">{kv.value}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: SHARED (MAILBOX & KV) ==================== */}
        {page === "shared" ? (
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto">
            <div className="sapbot-matte-card rounded-xl border p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <Mail className="h-3.5 w-3.5 text-emerald-400" />
                {t("Agent-to-Agent Mailbox", "Kotak Surat Antar-Agen")}
              </div>
              <form onSubmit={handleSendMail} className="space-y-2">
                <select
                  aria-label={t("Recipient agent", "Agen penerima")}
                  value={mailToAgentId}
                  onChange={(e) => setMailToAgentId(e.target.value)}
                  className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="">{t("Select recipient agent...", "Pilih agen penerima...")}</option>
                  {allAgents
                    .filter((a) => a.id !== agent.id)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {t("To:", "Kepada:")} {a.name}
                      </option>
                    ))}
                </select>
                <input
                  value={mailSubject}
                  onChange={(e) => setMailSubject(e.target.value)}
                  aria-label={t("Mail subject", "Subjek surat")}
                  placeholder={t("Subject", "Subjek")}
                  className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-100"
                />
                <textarea
                  rows={2}
                  value={mailBody}
                  onChange={(e) => setMailBody(e.target.value)}
                  aria-label={t("Mail message payload", "Isi pesan surat")}
                  placeholder={t("Message payload...", "Isi pesan...")}
                  className="sapbot-matte-inset w-full rounded-lg border p-2 text-xs text-slate-100"
                />
                <button
                  type="submit"
                  className="sapbot-linear-cta inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition"
                >
                  <Send className="h-3 w-3" />
                  {t("Send Agent Mail", "Kirim Surat Agen")}
                </button>
              </form>
              {mailboxItems.length > 0 ? (
                <div className="mt-3 space-y-1.5">
                  {mailboxItems.slice(0, 4).map((m) => (
                    <div key={m.id} className="sapbot-matte-inset rounded-lg border p-2 text-[11px]">
                      <div className="font-semibold text-emerald-300">{m.subject}</div>
                      <div className="text-slate-400">{m.body}</div>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="sapbot-matte-card rounded-xl border p-3">
              <div className="mb-2 text-xs font-semibold text-slate-200">
                {t("Shared KV Store", "Penyimpanan KV Bersama")}
              </div>
              <form onSubmit={handleSaveKv} className="space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={kvNamespace}
                    onChange={(e) => setKvNamespace(e.target.value)}
                    aria-label="Namespace"
                    placeholder="Namespace"
                    className="sapbot-matte-inset rounded-lg border px-2 py-1 text-xs text-slate-100"
                  />
                  <input
                    value={kvKey}
                    onChange={(e) => setKvKey(e.target.value)}
                    aria-label={t("Key", "Kunci")}
                    placeholder={t("Key", "Kunci")}
                    className="sapbot-matte-inset rounded-lg border px-2 py-1 text-xs text-slate-100"
                  />
                </div>
                <input
                  value={kvValue}
                  onChange={(e) => setKvValue(e.target.value)}
                  aria-label={t("Value", "Nilai")}
                  placeholder={t("Value", "Nilai")}
                  className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 text-xs text-slate-100"
                />
                <button
                  type="submit"
                  className="sapbot-linear-cta w-full rounded-lg py-1.5 text-xs font-semibold transition"
                >
                  {t("Save Key", "Simpan Kunci")}
                </button>
              </form>
            </div>
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: SHARED SQLITE DATA TABLES ==================== */}
        {page === "data-tables" ? (
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-300">
                {t("Tables in agent-data.db", "Tabel di agent-data.db")} ({dataTables.length})
              </span>
              <button
                type="button"
                onClick={() => void loadAgentDataTables()}
                className="sapbot-matte-pill rounded-lg border px-2.5 py-1 text-[10px] text-slate-300 hover:border-zinc-500"
              >
                {t("Refresh", "Segarkan")}
              </button>
            </div>

            {dataTables.length === 0 ? (
              <div className="sapbot-matte-card rounded-xl border border-dashed p-4 text-center text-slate-500">
                {t(
                  "No tables yet. Agents can create tables with",
                  "Belum ada tabel. Agen dapat membuat tabel dengan",
                )}{" "}
                <code className="text-slate-200">execute_data</code>.
              </div>
            ) : (
              <div className="space-y-1.5">
                {dataTables.map((tbl) => {
                  const isOwner = !tbl.ownerAgentId || tbl.ownerAgentId === agent.id;
                  const active = selectedTableName === tbl.name;
                  return (
                    <div
                      key={tbl.name}
                      className={`rounded-xl border p-2.5 transition ${
                        active ? "sapbot-active-chip" : "sapbot-matte-card"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const sql = `SELECT * FROM "${tbl.name.replace(/"/g, '""')}" LIMIT 50`;
                            setSelectedTableName(tbl.name);
                            setTableSql(sql);
                            setTableError(null);
                            try {
                              const res = await window.sapbot.queryAgentData(sql);
                              setTableResult(res);
                            } catch (err) {
                              setTableError(
                                err instanceof Error ? err.message : t("Query failed", "Kueri gagal"),
                              );
                            }
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5 font-mono font-semibold text-slate-100">
                            <Database className="h-3.5 w-3.5 text-emerald-400" />
                            <span className="truncate">{tbl.name}</span>
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            {tbl.rowCount} {t("rows", "baris")} ·{" "}
                            {tbl.columns.join(", ") || t("no columns", "tanpa kolom")}
                          </div>
                        </button>
                        {isOwner &&
                          (confirmDropTableName === tbl.name ? (
                            <div className="inline-flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  setConfirmDropTableName(null);
                                  setTableError(null);
                                  try {
                                    await window.sapbot.deleteAgentDataTable(tbl.name);
                                    if (selectedTableName === tbl.name) {
                                      setSelectedTableName("");
                                      setTableResult(null);
                                    }
                                    await loadAgentDataTables();
                                    flashSave(t("Table dropped", "Tabel dihapus"));
                                  } catch (err) {
                                    setTableError(
                                      err instanceof Error
                                        ? err.message
                                        : t("Drop failed", "Gagal menghapus"),
                                    );
                                  }
                                }}
                                className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                              >
                                {t("Drop", "Hapus")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDropTableName(null)}
                                className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                              >
                                {t("Cancel", "Batal")}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              title={t("Drop table", "Hapus tabel")}
                              aria-label={t(`Drop table ${tbl.name}`, `Hapus tabel ${tbl.name}`)}
                              onClick={() => setConfirmDropTableName(tbl.name)}
                              className="shrink-0 rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="sapbot-matte-card space-y-2 rounded-xl border p-2.5">
              <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                {t("Read-Only SQL Query", "Kueri SQL Baca-Saja")}
              </div>
              <textarea
                rows={2}
                value={tableSql}
                onChange={(e) => setTableSql(e.target.value)}
                aria-label={t("Read-only SQL query", "Kueri SQL baca-saja")}
                placeholder='SELECT * FROM "my_table" LIMIT 50'
                className="sapbot-matte-inset w-full rounded-lg border p-2 font-mono text-[11px] text-slate-100"
              />
              <button
                type="button"
                disabled={!tableSql.trim()}
                onClick={async () => {
                  setTableError(null);
                  try {
                    const res = await window.sapbot.queryAgentData(tableSql);
                    setTableResult(res);
                  } catch (err) {
                    setTableError(err instanceof Error ? err.message : t("Query error", "Galat kueri"));
                  }
                }}
                className="sapbot-linear-cta w-full rounded-lg py-1.5 font-semibold transition disabled:opacity-40"
              >
                {t("Run SELECT Query", "Jalankan Kueri SELECT")}
              </button>
              {tableError && <div className="text-[11px] text-rose-400">{tableError}</div>}
              {tableResult && (
                <div className="sapbot-matte-card max-h-60 overflow-auto rounded-lg border p-2">
                  <div className="mb-1 text-[10px] text-slate-400">
                    {tableResult.rowCount} {t(tableResult.rowCount === 1 ? "row" : "rows", "baris")}
                  </div>
                  <table className="w-full border-collapse font-mono text-[10px]">
                    <thead>
                      <tr className="border-b border-slate-800 text-left text-slate-200">
                        {tableResult.columns.map((col) => (
                          <th key={col} className="pr-2 pb-1 font-semibold">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {tableResult.rows.map((row, idx) => (
                        <tr key={idx} className="border-b border-slate-900/80 text-slate-300">
                          {tableResult.columns.map((col) => (
                            <td key={col} className="max-w-36 truncate py-1 pr-2">
                              {String(row[col] ?? "NULL")}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {/* ==================== SUB-PAGE: EMBEDDED BROWSER ==================== */}
        {page === "browser" ? (
          <div className="flex flex-1 flex-col gap-2">
            {/* Multi-tab strip */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {(browserState?.tabs ?? []).map((tab) => {
                const isActive = tab.tabId === activeBrowserTab?.tabId;
                return (
                  <div
                    key={tab.tabId}
                    className={`flex max-w-[130px] shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[10px] ${
                      isActive
                        ? "sapbot-active-chip font-medium"
                        : "border-slate-800 bg-slate-900/70 text-slate-400"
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
                      className="shrink-0 text-slate-500 hover:text-rose-400"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={() => void handleNewBrowserTab()}
                title={t("New browser tab", "Tab peramban baru")}
                aria-label={t("New browser tab", "Tab peramban baru")}
                className="shrink-0 rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-300 hover:border-zinc-500 hover:text-slate-100"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            {/* Navigation + Address Bar */}
            <form onSubmit={handleLaunchBrowser} className="flex items-center gap-1">
              <button
                type="button"
                disabled={!activeBrowserTab?.canGoBack}
                onClick={() => {
                  setBrowserError(null);
                  void window.sapbot.browserGoBack(activeBrowserTab?.tabId).catch((err) => {
                    setBrowserError(
                      err instanceof Error
                        ? err.message
                        : t("Browser back failed", "Gagal kembali di peramban"),
                    );
                  });
                }}
                aria-label={t("Browser Back", "Kembali")}
                className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 disabled:opacity-40"
              >
                <ArrowLeft className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={!activeBrowserTab?.canGoForward}
                onClick={() => {
                  setBrowserError(null);
                  void window.sapbot.browserGoForward(activeBrowserTab?.tabId).catch((err) => {
                    setBrowserError(
                      err instanceof Error
                        ? err.message
                        : t("Browser forward failed", "Gagal maju di peramban"),
                    );
                  });
                }}
                aria-label={t("Browser Forward", "Maju")}
                className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 disabled:opacity-40"
              >
                <ArrowRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                disabled={!browserActive}
                onClick={() => {
                  setBrowserError(null);
                  void window.sapbot.browserReload(activeBrowserTab?.tabId).catch((err) => {
                    setBrowserError(
                      err instanceof Error
                        ? err.message
                        : t("Browser reload failed", "Gagal memuat ulang peramban"),
                    );
                  });
                }}
                aria-label={t("Browser Reload", "Muat ulang")}
                className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 disabled:opacity-40"
              >
                <RotateCw className={`h-3 w-3 ${activeBrowserTab?.loading ? "animate-spin" : ""}`} />
              </button>
              <input
                value={browserUrl}
                onChange={(e) => setBrowserUrl(e.target.value)}
                placeholder="https://..."
                aria-label={t("Browser address", "Alamat peramban")}
                className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
              />
              <button
                type="submit"
                className="rounded-xl bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-[#090A0C]"
              >
                {browserActive ? t("Go", "Buka") : t("Launch", "Jalankan")}
              </button>
            </form>

            {/* Profile + Takeover + PiP + Recorder Controls */}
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
                    if (
                      browserProfileId === "default" ||
                      browserProfiles.some((p) => p.id === browserProfileId)
                    ) {
                      setBrowserProfileId("custom");
                    }
                  } else {
                    setBrowserProfileId(next);
                  }
                }}
                aria-label={t("Browser cookie profile partition", "Partisi profil kuki peramban")}
                className="max-w-[130px] rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[10px] text-slate-200"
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
                  onChange={(e) => setBrowserProfileId(e.target.value)}
                  placeholder={t("Profile ID", "ID Profil")}
                  aria-label={t("Custom browser profile partition", "Partisi profil peramban kustom")}
                  className="w-20 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[10px] text-slate-300"
                />
              )}
              <button
                type="button"
                disabled={!activeBrowserTab}
                onClick={() => {
                  if (!activeBrowserTab) return;
                  setBrowserError(null);
                  void window.sapbot
                    .browserSetTakeover(!activeBrowserTab.takeoverActive, activeBrowserTab.tabId)
                    .catch((err) => {
                      setBrowserError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to toggle takeover", "Gagal mengubah alih kendali"),
                      );
                    });
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold disabled:opacity-40 ${
                  activeBrowserTab?.takeoverActive
                    ? "bg-amber-500 text-[#090A0C]"
                    : "border border-slate-800 bg-slate-900 text-slate-300 hover:border-amber-500/50"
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
                  setBrowserError(null);
                  void window.sapbot.browserTogglePip(activeBrowserTab.tabId).catch((err) => {
                    setBrowserError(
                      err instanceof Error
                        ? err.message
                        : t("Failed to toggle PiP window", "Gagal mengubah jendela PiP"),
                    );
                  });
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold disabled:opacity-40 ${
                  activeBrowserTab?.pipOpen
                    ? "sapbot-linear-cta"
                    : "border border-slate-800 bg-slate-900 text-slate-300 hover:border-zinc-500"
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
                    ? "sapbot-solid-accent bg-rose-500 text-white"
                    : "border border-slate-800 bg-slate-900 text-slate-300 hover:border-rose-500/50"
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

            <div className="sapbot-matte-card space-y-2 rounded-xl border p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase text-slate-400">
                  {t("DOM Automation & Combined Vault", "Otomasi DOM & Brankas Gabungan")}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCaptureDomSnapshot()}
                  className="sapbot-matte-inset inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold text-slate-200"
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
                  className="sapbot-matte-inset rounded border px-2 py-1 font-mono text-[11px]"
                />
                <input
                  value={automationValue}
                  onChange={(e) => setAutomationValue(e.target.value)}
                  aria-label={t("Text to type", "Teks untuk diketik")}
                  placeholder={t("Text to type", "Teks untuk diketik")}
                  className="sapbot-matte-inset rounded border px-2 py-1 text-[11px]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleBrowserClickSelector()}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-slate-800 py-1 text-[10px] text-slate-200"
                >
                  <MousePointerClick className="h-3 w-3" />
                  {t("Click", "Klik")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleBrowserTypeSelector()}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-slate-800 py-1 text-[10px] text-slate-200"
                >
                  {t("Type", "Ketik")}
                </button>
                {combinedVaultItems.length > 0 || vaultItems.length > 0 ? (
                  <div className="flex w-full items-center gap-1 pt-0.5">
                    <select
                      value={selectedVaultId}
                      onChange={(e) => setSelectedVaultId(e.target.value)}
                      aria-label={t(
                        "Select vault or password manager login",
                        "Pilih kredensial brankas atau pengelola sandi",
                      )}
                      className="min-w-0 flex-1 rounded border border-slate-800 bg-slate-950 px-2 py-1 text-[10px] text-slate-200"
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
                <div className="space-y-1 rounded border border-rose-500/30 bg-slate-950 p-2 text-[10px]">
                  <div className="flex items-center justify-between text-rose-300">
                    <span className="font-semibold">
                      {t("Playwright Script", "Skrip Playwright")} ({lastRecordedScript.actions.length}{" "}
                      {t("steps", "langkah")})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setBrowserError(null);
                        void navigator.clipboard
                          .writeText(lastRecordedScript.playwrightScript)
                          .then(() => flashSave(t("Playwright script copied!", "Skrip Playwright disalin!")))
                          .catch((err) =>
                            setBrowserError(
                              err instanceof Error
                                ? err.message
                                : t("Failed to copy script", "Gagal menyalin skrip"),
                            ),
                          );
                      }}
                      className="inline-flex items-center gap-1 text-slate-300 hover:text-slate-100"
                    >
                      <Copy className="h-3 w-3" />
                      {t("Copy", "Salin")}
                    </button>
                  </div>
                  <pre className="max-h-20 overflow-auto font-mono text-[9px] text-slate-300">
                    {lastRecordedScript.playwrightScript}
                  </pre>
                </div>
              ) : null}

              {browserSnapshot ? (
                <div className="max-h-24 overflow-y-auto rounded border border-slate-800 bg-slate-950 p-1.5 text-[10px]">
                  <div className="font-semibold text-emerald-300">{browserSnapshot.title}</div>
                  {browserSnapshot.elements.slice(0, 8).map((el) => (
                    <button
                      key={`${el.index}-${el.selector}`}
                      type="button"
                      onClick={() => setAutomationSelector(el.selector)}
                      className="block w-full truncate text-left font-mono text-slate-400 hover:text-slate-200"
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
              className="sapbot-matte-card flex min-h-[240px] flex-1 flex-col items-center justify-center overflow-hidden rounded-xl border text-center text-xs text-slate-500"
            >
              {isRemoteHost ? (
                activeBrowserTab?.pipOpen ? (
                  <div className="p-4 text-xs text-slate-400">
                    {t(
                      "VPS browser popped out into floating viewer.",
                      "Browser VPS dibuka di jendela mengambang.",
                    )}
                  </div>
                ) : (
                  <RemoteBrowserViewport
                    browserActive={browserActive}
                    browserState={browserState}
                    activeTabId={activeBrowserTab?.tabId}
                    takeoverActive={Boolean(activeBrowserTab?.takeoverActive)}
                    recording={Boolean(activeBrowserTab?.recording)}
                    onStateUpdated={(next) => {
                      setBrowserState(next);
                      setBrowserActive(next.open);
                      if (next.url) setBrowserUrl(next.url);
                    }}
                    onError={(msg) => setBrowserError(msg)}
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

            {isRemoteHost && browserActive && activeBrowserTab?.pipOpen ? (
              <div
                role="dialog"
                aria-label={t("VPS Browser Pop-out Viewer", "Penampil Browser VPS Mengambang")}
                className="fixed right-6 bottom-6 z-50 flex h-[420px] w-[620px] max-w-[90vw] flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-950 shadow-2xl"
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
          </div>
        ) : null}
      </div>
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
    </ResizableInspectorFrame>
  );
}

function InspectorLinkRow({
  icon,
  label,
  value,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-between border-t border-slate-800/70 px-3 py-2.5 text-left text-xs transition first:border-t-0 hover:bg-white/[0.04]"
    >
      <div className="flex items-center gap-2 text-slate-200">
        {icon}
        <span className="font-medium">{label}</span>
      </div>
      <div className="flex items-center gap-1.5 text-slate-400">
        {value ? <span className="text-[11px]">{value}</span> : null}
        <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
      </div>
    </button>
  );
}
