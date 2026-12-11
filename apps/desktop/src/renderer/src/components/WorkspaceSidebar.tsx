import {
  type Agent,
  type Channel,
  formatModelDisplayName,
  formatVoiceShortcutLabel,
  getProviderDescriptor,
  type HostBridgeInfo,
  type InteractionRequest,
  type PersonalSettings,
  type ProviderAvailability,
  type ServerSettings,
  type SidebarSection,
} from "@sapbot/contracts";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bell,
  BellOff,
  CalendarClock,
  ChartArea,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Ellipsis,
  Eye,
  EyeOff,
  FolderOpen,
  FolderPlus,
  GalleryVerticalEnd,
  Layers,
  ListChecks,
  MessageSquare,
  Mic,
  Monitor,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  Search,
  Server,
  Settings,
  Smartphone,
  Star,
  Store,
  Trash2,
  Waypoints,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { RemoteConnectionState } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n";
import type { HubTab } from "./AutomationHubModal.js";
import { ACCENT_HEX, BotAvatar, ChannelLogo } from "./BotAvatar.js";
import { K3Tooltip } from "./K3Primitives.js";
import { SAPBOT_FAST_SPRING } from "./MotionPrimitives.js";
import type { RailPageId } from "./WorkspacePageRail.js";

function StatusDot({ status }: { status: Agent["status"] }) {
  const { t } = useI18n();
  if (status === "running") {
    return (
      <span className="relative flex h-2.5 w-2.5" title={t("Running", "Berjalan")}>
        <span className="sapbot-live-ring absolute inline-flex h-full w-full rounded-full bg-[#2CE58B]" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#2CE58B]" />
      </span>
    );
  }
  if (status === "error") {
    return <span className="inline-flex h-2.5 w-2.5 rounded-full bg-[#FB2B3E]" title={t("Error", "Galat")} />;
  }
  return <span className="inline-flex h-2 w-2 rounded-full bg-[#14C16F]/80" title={t("Idle", "Siaga")} />;
}

export interface WorkspaceSidebarProps {
  agents: Agent[];
  channels: Channel[];
  providers: ProviderAvailability[];
  pendingInteractions: InteractionRequest[];
  selectedAgentId: string | null;
  selectedChannelId: string | null;
  serverSettings: ServerSettings;
  personalSettings: PersonalSettings;
  bridgeInfo: HostBridgeInfo | null;
  remoteState?: RemoteConnectionState | null;
  activePage?: RailPageId;
  sidebarCollapsed?: boolean;
  requestNewChannelNonce?: number;
  unreadAgentIds?: Set<string>;
  unreadChannelIds?: Set<string>;
  onSelectPage?: (page: RailPageId) => void;
  onToggleCollapse?: () => void;
  onSelectAgent: (agent: Agent) => void;
  onSelectChannel: (channelId: string) => void;
  onCreateNewThread?: (agentId: string) => void;
  onOpenNewAgentModal: () => void;
  onOpenGlobalSearch: () => void;
  onUpdateAgent: (patch: {
    id: string;
    pinned?: boolean;
    hidden?: boolean;
    muted?: boolean;
  }) => Promise<void>;
  onDuplicateAgent: (agentId: string) => Promise<void>;
  onDeleteAgent: (agentId: string) => Promise<void>;
  onClearAgentError?: (agentId: string) => Promise<void> | void;
  onCreateChannel: (name: string) => Promise<void>;
  onDeleteChannel?: (channelId: string) => Promise<void>;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  onOpenHub: (tab: HubTab) => void;
  onOpenPairModal: () => void;
  onOpenServerSettings: () => void;
  onOpenServerSwitcher?: () => void;
}

export const WorkspaceSidebar = memo(function WorkspaceSidebar({
  agents,
  channels,
  providers,
  pendingInteractions,
  selectedAgentId,
  selectedChannelId,
  serverSettings,
  personalSettings,
  bridgeInfo,
  remoteState,
  activePage = "agents",
  sidebarCollapsed = false,
  requestNewChannelNonce = 0,
  unreadAgentIds,
  unreadChannelIds,
  onSelectPage,
  onToggleCollapse,
  onSelectAgent,
  onSelectChannel,
  onCreateNewThread,
  onOpenNewAgentModal,
  onOpenGlobalSearch,
  onUpdateAgent,
  onDuplicateAgent,
  onDeleteAgent,
  onClearAgentError,
  onCreateChannel,
  onDeleteChannel,
  onUpdatePersonal,
  onOpenHub,
  onOpenPairModal,
  onOpenServerSettings,
  onOpenServerSwitcher,
}: WorkspaceSidebarProps) {
  const { strings, t } = useI18n();
  const reducedMotion = useReducedMotion();
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [morePagesOpen, setMorePagesOpen] = useState(false);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [creatingSection, setCreatingSection] = useState(false);
  const [newSectionName, setNewSectionName] = useState("");
  const [newSectionParentId, setNewSectionParentId] = useState<string | null>(null);
  const [renamingSectionId, setRenamingSectionId] = useState<string | null>(null);
  const [sectionTitleDraft, setSectionTitleDraft] = useState("");
  const [dragAgentId, setDragAgentId] = useState<string | null>(null);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [hiddenExpanded, setHiddenExpanded] = useState(false);
  const [confirmDeleteAgentId, setConfirmDeleteAgentId] = useState<string | null>(null);
  const [confirmDeleteSectionId, setConfirmDeleteSectionId] = useState<string | null>(null);
  const [confirmDeleteChannelId, setConfirmDeleteChannelId] = useState<string | null>(null);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const renameSectionInputRef = useRef<HTMLInputElement | null>(null);
  const newChannelInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (renamingSectionId) {
      renameSectionInputRef.current?.focus();
    }
  }, [renamingSectionId]);

  useEffect(() => {
    if (requestNewChannelNonce > 0) {
      setCreatingChannel(true);
    }
  }, [requestNewChannelNonce]);

  useEffect(() => {
    if (creatingChannel) {
      newChannelInputRef.current?.scrollIntoView({ block: "nearest" });
      newChannelInputRef.current?.focus();
    }
  }, [creatingChannel]);

  useEffect(() => {
    setConfirmDeleteAgentId(null);
  }, [openMenuKey]);

  useEffect(() => {
    if (!openMenuKey && !morePagesOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenuKey(null);
        setMorePagesOpen(false);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest("[data-agent-menu]")) setOpenMenuKey(null);
      if (!target?.closest("[data-more-pages]")) setMorePagesOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [openMenuKey, morePagesOpen]);

  const layout = personalSettings.sidebarLayout;
  const sortMode = personalSettings.sidebarChatOrder;

  const manualOrderIndex = useMemo(() => {
    const map = new Map<string, number>();
    layout.order.forEach((id, index) => {
      map.set(id, index);
    });
    return map;
  }, [layout.order]);

  const filteredAgents = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    const matching = q
      ? agents.filter((a) => a.name.toLowerCase().includes(q) || a.role.toLowerCase().includes(q))
      : agents;

    return [...matching].sort((a, b) => {
      if (sortMode === "alphabetical") {
        return a.name.localeCompare(b.name);
      }
      if (sortMode === "recent") {
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      }
      const idxA = manualOrderIndex.get(a.id);
      const idxB = manualOrderIndex.get(b.id);
      if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
      if (idxA !== undefined) return -1;
      if (idxB !== undefined) return 1;
      return 0;
    });
  }, [agents, sidebarSearch, sortMode, manualOrderIndex]);

  const waitingAgentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of pendingInteractions) {
      if (item.status === "pending") ids.add(item.agentId);
    }
    for (const a of agents) {
      if (a.status === "error") ids.add(a.id);
    }
    return ids;
  }, [pendingInteractions, agents]);

  const needsYouAgents = useMemo(
    () => filteredAgents.filter((a) => !a.hidden && waitingAgentIds.has(a.id)),
    [filteredAgents, waitingAgentIds],
  );

  const needsYouChannels = useMemo(
    () => channels.filter((ch) => unreadChannelIds?.has(ch.id)),
    [channels, unreadChannelIds],
  );

  const unreadAgents = useMemo(
    () => filteredAgents.filter((a) => !a.hidden && unreadAgentIds?.has(a.id)),
    [filteredAgents, unreadAgentIds],
  );

  const pinnedAgents = useMemo(() => filteredAgents.filter((a) => !a.hidden && a.pinned), [filteredAgents]);

  const hiddenAgents = useMemo(() => filteredAgents.filter((a) => a.hidden), [filteredAgents]);

  const sectionIdsSet = useMemo(() => new Set(layout.sections.map((s) => s.id)), [layout.sections]);

  const sectionGroups = useMemo(() => {
    const groups = new Map<string, Agent[]>();
    for (const sec of layout.sections) groups.set(sec.id, []);
    const unassigned: Agent[] = [];

    for (const a of filteredAgents) {
      if (a.hidden || a.pinned) continue;
      const assigned = layout.agentAssignments[a.id];
      if (assigned && sectionIdsSet.has(assigned)) {
        groups.get(assigned)?.push(a);
      } else {
        unassigned.push(a);
      }
    }
    return { groups, unassigned };
  }, [filteredAgents, layout.sections, layout.agentAssignments, sectionIdsSet]);

  const cycleSortMode = () => {
    const next: PersonalSettings["sidebarChatOrder"] =
      sortMode === "recent" ? "alphabetical" : sortMode === "alphabetical" ? "manual" : "recent";
    void onUpdatePersonal({ sidebarChatOrder: next }).catch((err) => {
      setSidebarError(
        err instanceof Error ? err.message : t("Failed to sort agents", "Gagal mengurutkan agen"),
      );
    });
  };

  const handleMoveAgentOrder = async (agent: Agent, direction: "up" | "down") => {
    const groupList = agent.pinned
      ? pinnedAgents
      : (() => {
          const assigned = layout.agentAssignments[agent.id];
          if (assigned && sectionIdsSet.has(assigned)) {
            return sectionGroups.groups.get(assigned) ?? [];
          }
          return sectionGroups.unassigned;
        })();

    const idxInGroup = groupList.findIndex((a) => a.id === agent.id);
    if (idxInGroup < 0) return;
    const swapIdx = direction === "up" ? idxInGroup - 1 : idxInGroup + 1;
    const neighbor = groupList[swapIdx];
    if (!neighbor) return;

    const currentAgentOrder = filteredAgents.map((a) => a.id);
    for (const a of agents) {
      if (!currentAgentOrder.includes(a.id)) currentAgentOrder.push(a.id);
    }

    const posA = currentAgentOrder.indexOf(agent.id);
    const posB = currentAgentOrder.indexOf(neighbor.id);
    if (posA < 0 || posB < 0) return;

    const nextAgentOrder = [...currentAgentOrder];
    nextAgentOrder[posA] = neighbor.id;
    nextAgentOrder[posB] = agent.id;

    const sectionIds = layout.order.filter((id) => sectionIdsSet.has(id));
    setOpenMenuKey(null);
    try {
      setSidebarError(null);
      await onUpdatePersonal({
        sidebarChatOrder: "manual",
        sidebarLayout: {
          ...layout,
          order: [...sectionIds, ...nextAgentOrder],
        },
      });
    } catch (err) {
      setSidebarError(
        err instanceof Error ? err.message : t("Failed to reorder agent", "Gagal memindah urutan agen"),
      );
    }
  };

  const handleCreateSection = async (explicitParentId?: string | null) => {
    const name = newSectionName.trim();
    if (!name) return;
    const parentId = explicitParentId ?? newSectionParentId ?? null;
    const section: SidebarSection = { id: `sec-${Date.now()}`, name, parentId };
    try {
      setSidebarError(null);
      await onUpdatePersonal({
        sidebarLayout: {
          ...layout,
          sections: [...layout.sections, section],
          order: [...layout.order, section.id],
        },
      });
      setNewSectionName("");
      setNewSectionParentId(null);
      setCreatingSection(false);
    } catch (err) {
      setSidebarError(
        err instanceof Error ? err.message : t("Failed to create section", "Gagal membuat bagian"),
      );
    }
  };

  const handleToggleCollapseSection = async (sectionId: string) => {
    const collapsed = new Set(layout.collapsedSectionIds);
    if (collapsed.has(sectionId)) collapsed.delete(sectionId);
    else collapsed.add(sectionId);
    try {
      setSidebarError(null);
      await onUpdatePersonal({
        sidebarLayout: {
          ...layout,
          collapsedSectionIds: Array.from(collapsed),
        },
      });
    } catch (err) {
      setSidebarError(
        err instanceof Error ? err.message : t("Failed to update section", "Gagal memperbarui bagian"),
      );
    }
  };

  const handleRenameSection = async (sectionId: string) => {
    const name = sectionTitleDraft.trim();
    if (!name) {
      setRenamingSectionId(null);
      return;
    }
    try {
      setSidebarError(null);
      await onUpdatePersonal({
        sidebarLayout: {
          ...layout,
          sections: layout.sections.map((s) => (s.id === sectionId ? { ...s, name } : s)),
        },
      });
      setRenamingSectionId(null);
    } catch (err) {
      setSidebarError(
        err instanceof Error ? err.message : t("Failed to rename section", "Gagal mengganti nama bagian"),
      );
    }
  };

  const handleDeleteSection = async (sectionId: string) => {
    const removeIds = new Set<string>([sectionId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const sec of layout.sections) {
        if (sec.parentId && removeIds.has(sec.parentId) && !removeIds.has(sec.id)) {
          removeIds.add(sec.id);
          changed = true;
        }
      }
    }
    const nextAssignments = { ...layout.agentAssignments };
    for (const [agentId, secId] of Object.entries(nextAssignments)) {
      if (removeIds.has(secId)) delete nextAssignments[agentId];
    }
    try {
      setSidebarError(null);
      await onUpdatePersonal({
        sidebarLayout: {
          ...layout,
          sections: layout.sections.filter((s) => !removeIds.has(s.id)),
          order: layout.order.filter((id) => !removeIds.has(id)),
          agentAssignments: nextAssignments,
          collapsedSectionIds: layout.collapsedSectionIds.filter((id) => !removeIds.has(id)),
        },
      });
      setConfirmDeleteSectionId(null);
    } catch (err) {
      setSidebarError(
        err instanceof Error ? err.message : t("Failed to delete section", "Gagal menghapus bagian"),
      );
    }
  };

  const handleMoveAgentToSection = async (agentId: string, sectionId: string | null) => {
    const nextAssignments = { ...layout.agentAssignments };
    if (!sectionId) delete nextAssignments[agentId];
    else nextAssignments[agentId] = sectionId;
    try {
      setSidebarError(null);
      await onUpdatePersonal({
        sidebarLayout: {
          ...layout,
          agentAssignments: nextAssignments,
        },
      });
      setOpenMenuKey(null);
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : t("Failed to move agent", "Gagal memindah agen"));
    }
  };

  const submitNewChannel = async () => {
    const trimmed = newChannelName.trim();
    if (!trimmed) return;
    try {
      setSidebarError(null);
      await onCreateChannel(trimmed);
      setNewChannelName("");
      setCreatingChannel(false);
    } catch (err) {
      setSidebarError(
        err instanceof Error ? err.message : t("Failed to create channel", "Gagal membuat kanal"),
      );
    }
  };

  const getAgentSubtitle = (agent: Agent) => {
    if (agent.role.trim()) return agent.role.trim();
    const descriptor = getProviderDescriptor(agent.providerId);
    const provStatus = providers.find((p) => p.id === agent.providerId);
    const friendlyModel = formatModelDisplayName(
      agent.providerId,
      agent.model,
      provStatus?.models,
      provStatus?.modelLabels,
    );
    return `${descriptor?.displayName ?? agent.providerId}${friendlyModel ? ` · ${friendlyModel}` : ""}`;
  };

  const renderAgentMenuDropdown = (agent: Agent, align: "left" | "right" = "right") => (
    <motion.div
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={SAPBOT_FAST_SPRING}
      data-agent-menu="open"
      data-agent-dropdown="open"
      className={`k3-elevated absolute ${
        align === "left" ? "left-0" : "right-2"
      } top-10 z-50 w-48 rounded-xl border p-1 text-xs shadow-2xl`}
    >
      <button
        type="button"
        onClick={() => {
          setOpenMenuKey(null);
          void onUpdateAgent({ id: agent.id, pinned: !agent.pinned });
        }}
        className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
      >
        <Pin className="h-3 w-3 text-amber-400" />
        <span>{agent.pinned ? t("Unpin chat", "Lepas sematan") : t("Pin to top", "Sematkan ke atas")}</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setOpenMenuKey(null);
          void onUpdateAgent({ id: agent.id, hidden: !agent.hidden });
        }}
        className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
      >
        <EyeOff className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
        <span>
          {agent.hidden
            ? t("Unhide chat", "Tampilkan obrolan")
            : t("Hide from sidebar", "Sembunyikan dari sidebar")}
        </span>
      </button>
      <button
        type="button"
        onClick={() => {
          setOpenMenuKey(null);
          void onUpdateAgent({ id: agent.id, muted: !agent.muted });
        }}
        className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
      >
        {agent.muted ? (
          <Bell className="h-3 w-3 text-emerald-400" />
        ) : (
          <BellOff className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
        )}
        <span>
          {agent.muted
            ? t("Unmute notifications", "Bunyikan notifikasi")
            : t("Mute notifications", "Bisukan notifikasi")}
        </span>
      </button>
      {onCreateNewThread && (
        <button
          type="button"
          onClick={() => {
            setOpenMenuKey(null);
            onCreateNewThread(agent.id);
          }}
          className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
        >
          <MessageSquare className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
          <span>{t("New Thread", "Utas Baru")}</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          setOpenMenuKey(null);
          void onDuplicateAgent(agent.id);
        }}
        className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
      >
        <Copy className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
        <span>{t("Duplicate agent", "Duplikat agen")}</span>
      </button>
      {!agent.hidden && (
        <div className="my-1 flex items-center gap-1 border-t border-[color:var(--k3-border-subtle)] pt-1">
          <button
            type="button"
            onClick={() => void handleMoveAgentOrder(agent, "up")}
            className="k3-row-hover flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[color:var(--k3-text-primary)]"
          >
            <ArrowUp className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
            <span>{t("Move up", "Naik")}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleMoveAgentOrder(agent, "down")}
            className="k3-row-hover flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[color:var(--k3-text-primary)]"
          >
            <ArrowDown className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
            <span>{t("Move down", "Turun")}</span>
          </button>
        </div>
      )}

      {layout.sections.length > 0 && (
        <div className="my-1 border-t border-[color:var(--k3-border-subtle)] pt-1">
          <div className="px-2 py-0.5 text-[10px] font-semibold uppercase text-[color:var(--k3-text-tertiary)]">
            {t("Move to section", "Pindah ke bagian")}
          </div>
          <button
            type="button"
            onClick={() => void handleMoveAgentToSection(agent.id, null)}
            className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1 text-left text-[11px] text-[color:var(--k3-text-secondary)]"
          >
            <FolderOpen className="h-3 w-3 text-[color:var(--k3-text-tertiary)]" />
            <span>{t("Unassigned", "Belum Ditetapkan")}</span>
          </button>
          {layout.sections.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => void handleMoveAgentToSection(agent.id, sec.id)}
              className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1 text-left text-[11px] text-[color:var(--k3-text-secondary)]"
            >
              <FolderOpen className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
              <span className="truncate">{sec.name}</span>
            </button>
          ))}
        </div>
      )}

      <div className="my-1 border-t border-[color:var(--k3-border-subtle)] pt-1">
        {confirmDeleteAgentId === agent.id ? (
          <div className="flex items-center gap-1 px-1.5 py-1">
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteAgentId(null);
                setOpenMenuKey(null);
                void onDeleteAgent(agent.id).catch((err) => {
                  setSidebarError(
                    err instanceof Error ? err.message : t("Failed to delete agent", "Gagal menghapus agen"),
                  );
                });
              }}
              className="flex-1 rounded-lg bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
            >
              {t("Confirm Delete", "Konfirmasi Hapus")}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteAgentId(null)}
              className="k3-cta-secondary rounded-lg px-2 py-1 text-[11px]"
            >
              {t("Cancel", "Batal")}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDeleteAgentId(agent.id)}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-400 hover:bg-rose-500/15"
          >
            <Trash2 className="h-3 w-3" />
            <span>{t("Delete agent", "Hapus agen")}</span>
          </button>
        )}
      </div>
    </motion.div>
  );

  const renderAgentRow = (agent: Agent, scope: string, inHiddenGroup = false) => {
    const active = !selectedChannelId && agent.id === selectedAgentId;
    const hasPending = pendingInteractions.some(
      (item) => item.agentId === agent.id && item.status === "pending",
    );
    const hasUnread = Boolean(unreadAgentIds?.has(agent.id));
    const menuKey = `${scope}:${agent.id}`;
    const menuOpen = openMenuKey === menuKey;

    return (
      <div
        key={menuKey}
        className={`group relative flex w-full items-center gap-2 rounded-xl border px-2 py-1.5 text-left transition ${
          menuOpen ? "z-50" : ""
        } ${
          active
            ? "sapbot-active-row font-semibold"
            : hasPending
              ? "k3-row-hover border-amber-500/35 bg-amber-500/[0.06]"
              : "k3-row-hover border-transparent"
        }`}
      >
        <button
          type="button"
          draggable
          onDragStart={() => setDragAgentId(agent.id)}
          onDragEnd={() => setDragAgentId(null)}
          onClick={() => onSelectAgent(agent)}
          className="sapbot-press flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          {active && <span className="h-5 w-[3px] shrink-0 rounded-full bg-[#3B82F6]" />}
          <BotAvatar
            accent={agent.accent}
            shape={agent.avatarShape}
            color={agent.chatColor}
            size={28}
            running={agent.status === "running"}
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="truncate text-[12.5px] font-semibold text-[color:var(--k3-text-primary)]">
                {agent.name}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {agent.pinned && (
                  <span title={t("Pinned", "Disematkan")} className="text-amber-400">
                    <Star className="h-3 w-3 fill-current" />
                  </span>
                )}
                {hasUnread && (
                  <span
                    title={t("Unread response", "Balasan belum dibaca")}
                    className="h-2 w-2 rounded-full bg-[var(--sapbot-accent)]"
                  />
                )}
                {hasPending && (
                  <span
                    title={t("Waiting for approval or input", "Menunggu persetujuan atau masukan")}
                    className="text-amber-400"
                  >
                    <AlertCircle className="h-3.5 w-3.5" />
                  </span>
                )}
                {agent.muted && <BellOff className="h-3 w-3 text-[color:var(--k3-text-tertiary)]" />}
                {(agent.permissionMode === "turbo" || serverSettings.globalTurboModeEnabled) && (
                  <span
                    title={
                      serverSettings.globalTurboModeEnabled && agent.permissionMode !== "turbo"
                        ? t("Global Turbo Mode Active", "Mode Turbo Global Aktif")
                        : t("Turbo Mode Active", "Mode Turbo Aktif")
                    }
                    className="rounded border border-amber-500/40 bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold tracking-wider text-amber-300"
                  >
                    TURBO
                  </span>
                )}
                {agent.fastMode && <Zap className="h-3 w-3 text-amber-400" />}
                <StatusDot status={agent.status} />
              </div>
            </div>
            <div className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
              {getAgentSubtitle(agent)}
            </div>
          </div>
        </button>

        {scope === "needs" && agent.status === "error" && onClearAgentError ? (
          <K3Tooltip content={t("Dismiss error notice", "Tutup notifikasi error")} side="bottom">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onClearAgentError(agent.id);
              }}
              aria-label={t(`Dismiss error for ${agent.name}`, `Tutup notifikasi error untuk ${agent.name}`)}
              className="rounded-lg p-1 text-amber-300/80 transition hover:bg-amber-500/20 hover:text-amber-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </K3Tooltip>
        ) : (
          /* Quick hover & keyboard focus actions */
          <div
            data-agent-menu={menuOpen ? "open" : undefined}
            className={`flex items-center gap-0.5 transition-opacity ${
              menuOpen
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100"
            }`}
          >
            {inHiddenGroup ? (
              <K3Tooltip content={t("Unhide agent", "Tampilkan kembali agen")} side="bottom">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onUpdateAgent({ id: agent.id, hidden: false });
                  }}
                  aria-label={t(`Unhide ${agent.name}`, `Tampilkan kembali ${agent.name}`)}
                  className="k3-row-hover rounded-lg p-1 text-emerald-400"
                >
                  <Eye className="h-3.5 w-3.5" />
                </button>
              </K3Tooltip>
            ) : (
              <K3Tooltip content={t("Agent sidebar actions", "Tindakan sidebar agen")} side="bottom">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenuKey(menuOpen ? null : menuKey);
                  }}
                  aria-label={t(`Actions for ${agent.name}`, `Tindakan untuk ${agent.name}`)}
                  aria-expanded={menuOpen}
                  className="k3-row-hover rounded-lg p-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </K3Tooltip>
            )}
          </div>
        )}

        {menuOpen && renderAgentMenuDropdown(agent)}
      </div>
    );
  };

  /* ==================== COLLAPSED RAIL (62px Dual-Collapsible) ==================== */
  if (sidebarCollapsed) {
    const visibleAgents = agents.filter((a) => !a.hidden);
    return (
      <aside className="k3-pane flex h-full w-[62px] shrink-0 flex-col items-center justify-between overflow-hidden rounded-[18px] py-3 select-none">
        <div className="flex w-full flex-col items-center gap-2.5 px-1.5">
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={t("Expand sidebar", "Perluas bilah sisi")}
              aria-label={t("Expand sidebar", "Perluas bilah sisi")}
              className="k3-cta-secondary app-no-drag flex h-9 w-9 items-center justify-center rounded-xl transition"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}

          <div className="k3-hairline my-0.5 h-px w-7" />

          <div className="flex max-h-[54vh] flex-col items-center gap-2 overflow-y-auto py-0.5">
            {visibleAgents.map((agent) => {
              const active = !selectedChannelId && agent.id === selectedAgentId;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => onSelectAgent(agent)}
                  title={agent.name}
                  aria-label={agent.name}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex h-10 w-10 items-center justify-center rounded-2xl border transition ${
                    active ? "sapbot-active-row" : "k3-row-hover border-transparent"
                  }`}
                >
                  {active && (
                    <span className="absolute top-2 bottom-2 left-0.5 w-[3px] rounded-full bg-[#3B82F6]" />
                  )}
                  <BotAvatar
                    accent={agent.accent}
                    shape={agent.avatarShape}
                    color={agent.chatColor}
                    size={30}
                    running={agent.status === "running"}
                  />
                </button>
              );
            })}
          </div>

          {channels.length > 0 && (
            <>
              <div className="k3-hairline my-0.5 h-px w-7" />
              <div className="flex flex-col items-center gap-1.5">
                {channels.slice(0, 4).map((ch) => {
                  const active = selectedChannelId === ch.id;
                  const memberColors = agents
                    .filter((a) => ch.memberAgentIds.includes(a.id))
                    .map((a) => a.chatColor || ACCENT_HEX[a.accent] || "#71717A");
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onSelectChannel(ch.id)}
                      title={ch.name}
                      aria-label={t(`Channel ${ch.name}`, `Kanal ${ch.name}`)}
                      aria-current={active ? "page" : undefined}
                      className={`relative flex h-9 w-9 items-center justify-center rounded-xl border transition hover:scale-105 ${
                        active ? "sapbot-active-row" : "k3-row-hover border-transparent"
                      }`}
                    >
                      {active && (
                        <span className="absolute top-1.5 bottom-1.5 left-0.5 w-[2.5px] rounded-full bg-[#2CE58B]" />
                      )}
                      <ChannelLogo
                        channelId={ch.id}
                        channelName={ch.name}
                        active={active}
                        size={28}
                        memberColors={memberColors}
                      />
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!personalSettings.voiceAssistantEnabled) {
                void onUpdatePersonal({ voiceAssistantEnabled: true });
              }
              void window.sapbot.voiceHudShow("ui");
            }}
            title={
              personalSettings.voiceAssistantEnabled !== false && personalSettings.voiceWakeWordEnabled
                ? t(
                    'Summon "Hai Sap" Voice Assistant (Standby ON)',
                    'Panggil Asisten Suara "Hai Sap" (Standby AKTIF)',
                  )
                : t('Summon "Hai Sap" Voice Assistant', 'Panggil Asisten Suara "Hai Sap"')
            }
            aria-label={t('Summon "Hai Sap" Voice Assistant', 'Panggil Asisten Suara "Hai Sap"')}
            className={`relative flex h-8 w-8 items-center justify-center rounded-xl border transition ${
              personalSettings.voiceAssistantEnabled !== false && personalSettings.voiceWakeWordEnabled
                ? "border-sky-500/50 bg-sky-500/15 text-sky-300 hover:border-sky-400 hover:text-white"
                : "k3-cta-secondary"
            }`}
          >
            <Mic className="h-3.5 w-3.5" />
            {personalSettings.voiceAssistantEnabled !== false && personalSettings.voiceWakeWordEnabled ? (
              <span className="absolute -top-0.5 -right-0.5 flex h-2 w-2">
                <span className="sapbot-live-ring absolute inline-flex h-full w-full rounded-full bg-[#2CE58B]" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#2CE58B]" />
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={onOpenNewAgentModal}
            title={t("New Agent", "Agen Baru")}
            aria-label={t("New Agent", "Agen Baru")}
            className="k3-cta-secondary flex h-8 w-8 items-center justify-center rounded-xl"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenPairModal}
            title={t("Pair iPhone", "Tautkan Ponsel")}
            aria-label={t("Pair iPhone", "Tautkan Ponsel")}
            className="k3-cta-secondary flex h-8 w-8 items-center justify-center rounded-xl"
          >
            <Smartphone className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => (onSelectPage ? onSelectPage("settings") : onOpenServerSettings())}
            title={strings.settings}
            aria-label={strings.settings}
            className="k3-cta-secondary flex h-8 w-8 items-center justify-center rounded-full text-[10.5px] font-bold"
          >
            {serverSettings.computerName.slice(0, 2).toUpperCase()}
          </button>
        </div>
      </aside>
    );
  }

  /* ==================== EXPANDED HORIZON MATTE SIDEBAR (w-[246px]) ==================== */
  return (
    <aside className="k3-pane flex h-full w-[246px] shrink-0 flex-col overflow-hidden rounded-[18px] select-none">
      {/* Compact Header Actions + Explicit Collapse Button */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-[color:var(--k3-border-subtle)] px-3">
        <span className="font-mono text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-secondary)] uppercase">
          {t("Agents & Channels", "Agen & Kanal")}
        </span>
        <div className="flex items-center gap-1">
          <K3Tooltip
            content={t("Filter agents (Double-click for ⌘K search)", "Saring agen (Klik 2x pencarian ⌘K)")}
            side="bottom"
          >
            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => !v);
              }}
              onDoubleClick={onOpenGlobalSearch}
              aria-label={t("Filter agents", "Saring agen")}
              aria-expanded={searchOpen || Boolean(sidebarSearch)}
              className={`app-no-drag sapbot-press flex h-7 w-7 items-center justify-center rounded-lg border transition ${
                searchOpen || sidebarSearch ? "sapbot-active-chip" : "k3-cta-secondary"
              }`}
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          </K3Tooltip>
          <K3Tooltip content={t("New Agent", "Agen Baru")} side="bottom">
            <button
              type="button"
              onClick={onOpenNewAgentModal}
              aria-label={t("New agent", "Agen baru")}
              className="k3-cta-secondary app-no-drag sapbot-press flex h-7 w-7 items-center justify-center rounded-lg transition"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </K3Tooltip>
          {onToggleCollapse && (
            <K3Tooltip content={t("Shrink sidebar to 62px", "Perkecil sidebar ke 62px")} side="bottom">
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={t("Collapse sidebar", "Ciutkan bilah sisi")}
                className="k3-cta-secondary app-no-drag sapbot-press flex h-7 w-7 items-center justify-center rounded-lg transition"
              >
                <PanelLeftClose className="h-3.5 w-3.5" />
              </button>
            </K3Tooltip>
          )}
        </div>
      </div>

      {sidebarError && (
        <div
          role="alert"
          className="mx-2.5 mt-2 flex items-start justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200"
        >
          <span className="min-w-0 flex-1 break-words">{sidebarError}</span>
          <button
            type="button"
            onClick={() => setSidebarError(null)}
            aria-label={t("Dismiss error", "Tutup galat")}
            className="shrink-0 rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Primary Workspace Mode Strip (Horizon Matte — Fits Cleanly Inside 246px Without Truncation) */}
      {onSelectPage && (
        <div className="relative px-2.5 pb-2">
          <div className="k3-surface flex items-center gap-0.5 rounded-[10px] p-[3px]">
            <button
              type="button"
              onClick={() => onSelectPage("agents")}
              className={`sapbot-press inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-[7px] px-1.5 py-1 text-[10.5px] font-medium transition ${
                activePage === "agents"
                  ? "sapbot-active-chip font-semibold"
                  : "text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
              }`}
            >
              <MessageSquare className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{t("Chats", "Obrolan")}</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectPage("workflows")}
              className={`sapbot-press inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-[7px] px-1.5 py-1 text-[10.5px] font-medium transition ${
                activePage === "workflows"
                  ? "sapbot-active-chip font-semibold"
                  : "text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
              }`}
            >
              <Waypoints className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{t("Flows", "Alur")}</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectPage("library")}
              className={`sapbot-press inline-flex min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-[7px] px-1.5 py-1 text-[10.5px] font-medium transition ${
                activePage === "library"
                  ? "sapbot-active-chip font-semibold"
                  : "text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
              }`}
            >
              <GalleryVerticalEnd className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{strings.library}</span>
            </button>

            <div data-more-pages="true" className="relative shrink-0">
              <button
                type="button"
                onClick={() => setMorePagesOpen((v) => !v)}
                title={t("More workspace pages", "Halaman workspace lainnya")}
                aria-label={t("More workspace pages", "Halaman workspace lainnya")}
                aria-expanded={morePagesOpen}
                className={`sapbot-press flex h-6 w-6 items-center justify-center rounded-[7px] border transition ${
                  morePagesOpen
                    ? "sapbot-linear-cta border-transparent"
                    : "k3-cta-secondary text-[color:var(--k3-text-secondary)]"
                }`}
              >
                <Ellipsis className="h-3.5 w-3.5" />
              </button>
              <AnimatePresence>
                {morePagesOpen && (
                  <motion.div
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                    transition={SAPBOT_FAST_SPRING}
                    className="k3-elevated absolute right-0 top-8 z-50 w-52 rounded-xl p-1.5 text-xs shadow-2xl"
                  >
                    {[
                      {
                        id: "remote-desktop" as const,
                        label: t("Remote Screen", "Layar VPS"),
                        icon: Monitor,
                      },
                      { id: "tasks" as const, label: strings.tasks, icon: ListChecks },
                      { id: "routines" as const, label: strings.routines, icon: Workflow },
                      { id: "schedule" as const, label: strings.schedule, icon: CalendarClock },
                      { id: "usage" as const, label: strings.usage, icon: ChartArea },
                      { id: "marketplace" as const, label: strings.marketplace, icon: Store },
                    ].map((item) => {
                      const Icon = item.icon;
                      const isItemActive = activePage === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setMorePagesOpen(false);
                            onSelectPage(item.id);
                          }}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                            isItemActive
                              ? "sapbot-active-chip font-semibold"
                              : "k3-row-hover text-[color:var(--k3-text-primary)]"
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-secondary)]" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                    <div className="my-1 border-t border-[color:var(--k3-border-subtle)]" />
                    <button
                      type="button"
                      onClick={() => {
                        setMorePagesOpen(false);
                        onOpenHub("mcp");
                      }}
                      className="k3-row-hover flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-emerald-400 transition"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      <span>{t("Automation, MCP & Vault", "Otomasi, MCP & Brankas")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMorePagesOpen(false);
                        onOpenGlobalSearch();
                      }}
                      className="k3-row-hover flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
                    >
                      <span>{t("Global Search", "Pencarian Global")}</span>
                      <span className="font-mono text-[10px] text-[color:var(--k3-text-tertiary)]">⌘K</span>
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      )}

      {/* Expandable Filter & Section Controls */}
      {(searchOpen || sidebarSearch || creatingSection) && (
        <div className="border-b border-[color:var(--k3-border-subtle)] px-3 py-2.5">
          <div className="flex items-center gap-1.5">
            <div className="k3-input flex min-w-0 flex-1 items-center gap-1.5 rounded-xl px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-[color:var(--k3-text-tertiary)]" />
              <input
                value={sidebarSearch}
                onChange={(e) => setSidebarSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    if (sidebarSearch) {
                      setSidebarSearch("");
                    } else {
                      setSearchOpen(false);
                    }
                  }
                }}
                placeholder={t("Filter agents...", "Saring agen...")}
                aria-label={t("Filter agents", "Saring agen")}
                className="min-w-0 flex-1 bg-transparent text-xs text-[color:var(--k3-text-primary)] placeholder:text-[color:var(--k3-text-tertiary)] focus:outline-none"
              />
              {sidebarSearch ? (
                <button
                  type="button"
                  onClick={() => setSidebarSearch("")}
                  aria-label={t("Clear agent filter", "Hapus filter agen")}
                  className="text-[color:var(--k3-text-tertiary)] hover:text-[color:var(--k3-text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onOpenNewAgentModal}
              title={t("New Agent", "Agen Baru")}
              className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-semibold"
            >
              <Plus className="h-3 w-3" />
              <span>{t("New", "Baru")}</span>
            </button>
          </div>

          <div className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-[color:var(--k3-text-secondary)]">
            <button
              type="button"
              onClick={cycleSortMode}
              className="k3-row-hover rounded px-1.5 py-0.5 hover:text-[color:var(--k3-text-primary)]"
            >
              {t("Sort:", "Urut:")}{" "}
              {sortMode === "recent"
                ? t("Recent", "Terbaru")
                : sortMode === "alphabetical"
                  ? "A–Z"
                  : t("Manual", "Manual")}
            </button>
            <button
              type="button"
              onClick={() => setCreatingSection((v) => !v)}
              className="k3-row-hover inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:text-[color:var(--k3-text-primary)]"
            >
              <FolderPlus className="h-3 w-3" />
              <span>{t("Section", "Bagian")}</span>
            </button>
          </div>

          {creatingSection && (
            <div className="mt-1.5 space-y-1 px-0.5">
              {newSectionParentId && (
                <div className="flex items-center justify-between text-[10px] text-[color:var(--k3-text-secondary)]">
                  <span>
                    {t("Inside:", "Di dalam:")}{" "}
                    {layout.sections.find((s) => s.id === newSectionParentId)?.name ?? ""}
                  </span>
                  <button
                    type="button"
                    aria-label={t("Clear parent folder", "Hapus folder induk")}
                    onClick={() => setNewSectionParentId(null)}
                  >
                    ×
                  </button>
                </div>
              )}
              <div className="flex items-center gap-1">
                <input
                  value={newSectionName}
                  onChange={(e) => setNewSectionName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCreateSection();
                    if (e.key === "Escape") {
                      setCreatingSection(false);
                      setNewSectionParentId(null);
                    }
                  }}
                  placeholder={t("Project folder name...", "Nama folder proyek...")}
                  aria-label={t("Project folder name", "Nama folder proyek")}
                  className="k3-input min-w-0 flex-1 rounded-lg px-2 py-1 text-xs focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateSection()}
                  className="sapbot-linear-cta rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                >
                  {t("Add", "Tambah")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Scrollable Sections List */}
      <div className="flex-1 space-y-3 overflow-y-auto px-2.5 py-3">
        {/* Needs You Group (Agents waiting/errored + Hidden needing input + Unread channels) */}
        {(needsYouAgents.length > 0 || needsYouChannels.length > 0) && (
          <div className="space-y-0.5 rounded-xl border border-amber-500/25 bg-amber-500/5 p-1">
            <div className="flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-amber-300">
              <span>{t("Needs you", "Butuh perhatian Anda")}</span>
              <div className="flex items-center gap-1.5">
                {onClearAgentError && needsYouAgents.some((a) => a.status === "error") && (
                  <button
                    type="button"
                    onClick={() => {
                      for (const errAgent of needsYouAgents) {
                        if (errAgent.status === "error") {
                          void onClearAgentError(errAgent.id);
                        }
                      }
                    }}
                    className="rounded px-1.5 py-0.5 text-[9.5px] font-semibold normal-case tracking-normal text-amber-200 transition hover:bg-amber-500/20"
                  >
                    {t("Clear", "Bersihkan")}
                  </button>
                )}
                <span>{needsYouAgents.length + needsYouChannels.length}</span>
              </div>
            </div>
            {needsYouAgents.map((a) => renderAgentRow(a, "needs"))}
            {needsYouChannels.map((ch) => (
              <button
                key={`ny-ch-${ch.id}`}
                type="button"
                onClick={() => onSelectChannel(ch.id)}
                className="k3-row-hover flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-xs text-[color:var(--k3-text-primary)]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ChannelLogo
                    channelId={ch.id}
                    channelName={ch.name}
                    active={selectedChannelId === ch.id}
                    size={22}
                  />
                  <span className="truncate font-medium">{ch.name}</span>
                </span>
                <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--sapbot-accent)]" />
              </button>
            ))}
          </div>
        )}

        {/* Unread Group */}
        {unreadAgents.length > 0 && (
          <div className="k3-surface space-y-0.5 rounded-xl p-1">
            <div className="flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-secondary)]">
              <span>{t("Unread", "Belum Dibaca")}</span>
              <span>{unreadAgents.length}</span>
            </div>
            {unreadAgents.map((a) => renderAgentRow(a, "unread"))}
          </div>
        )}

        {/* Pinned Agents (consistent row layout matching regular Agents & Needs You sections) */}
        {pinnedAgents.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between px-2.5 pb-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
              <span>{t("Pinned", "Disematkan")}</span>
              <span>{pinnedAgents.length}</span>
            </div>
            {pinnedAgents.map((agent) => renderAgentRow(agent, "pinned"))}
          </div>
        )}

        {sidebarSearch.trim() && filteredAgents.length === 0 && (
          <div className="k3-surface rounded-xl border-dashed px-3 py-4 text-center text-xs text-[color:var(--k3-text-secondary)]">
            <p>{t("No matching agents", "Tidak ada agen yang cocok")}</p>
            <button
              type="button"
              onClick={() => setSidebarSearch("")}
              className="k3-cta-secondary mt-2 rounded-lg px-2.5 py-1 text-[11px] font-medium"
            >
              {t("Clear filter", "Hapus filter")}
            </button>
          </div>
        )}

        {/* Custom Project Sections (up to 3 nesting levels + drag-drop target) */}
        {(() => {
          const renderSectionBranch = (section: SidebarSection, depth: number): React.JSX.Element => {
            const items = sectionGroups.groups.get(section.id) ?? [];
            const children = layout.sections.filter((s) => s.parentId === section.id);
            const collapsed = layout.collapsedSectionIds.includes(section.id);
            const isConfirmingDelete = confirmDeleteSectionId === section.id;
            return (
              <div
                key={section.id}
                role="listbox"
                aria-label={section.name}
                onDragOver={(e) => {
                  if (dragAgentId) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragAgentId) {
                    const dropped = dragAgentId;
                    setDragAgentId(null);
                    void handleMoveAgentToSection(dropped, section.id);
                  }
                }}
                style={{ paddingLeft: depth > 0 ? `${Math.min(depth, 2) * 12}px` : undefined }}
                className="space-y-1"
              >
                <div className="group flex items-center justify-between px-2 py-0.5">
                  {renamingSectionId === section.id ? (
                    <div className="flex flex-1 items-center gap-1">
                      <input
                        ref={renameSectionInputRef}
                        value={sectionTitleDraft}
                        onChange={(e) => setSectionTitleDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void handleRenameSection(section.id);
                          if (e.key === "Escape") setRenamingSectionId(null);
                        }}
                        aria-label={t("Rename section", "Ganti nama bagian")}
                        className="k3-input min-w-0 flex-1 rounded px-1.5 py-0.5 text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRenameSection(section.id)}
                        className="text-[10px] text-[color:var(--k3-text-primary)]"
                      >
                        {t("Save", "Simpan")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleToggleCollapseSection(section.id)}
                      aria-expanded={!collapsed}
                      className="flex min-w-0 flex-1 items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-3 w-3 shrink-0" />
                      ) : (
                        <ChevronDown className="h-3 w-3 shrink-0" />
                      )}
                      <span className="truncate">{section.name}</span>
                      <span className="ml-1 text-[color:var(--k3-text-tertiary)]">{items.length}</span>
                    </button>
                  )}

                  {renamingSectionId !== section.id && (
                    <div
                      className={`flex items-center gap-0.5 transition-opacity ${
                        isConfirmingDelete
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100"
                      }`}
                    >
                      {isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSection(section.id)}
                            className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                          >
                            {t("Confirm", "Hapus")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSectionId(null)}
                            className="rounded px-1 py-0.5 text-[10px] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </>
                      ) : (
                        <>
                          {depth < 2 && (
                            <button
                              type="button"
                              onClick={() => {
                                setNewSectionParentId(section.id);
                                setCreatingSection(true);
                              }}
                              title={t("Add subfolder", "Tambah subfolder")}
                              aria-label={t(
                                `Add subfolder inside ${section.name}`,
                                `Tambah subfolder di dalam ${section.name}`,
                              )}
                              className="rounded p-0.5 text-[color:var(--k3-text-tertiary)] hover:text-[color:var(--k3-text-primary)]"
                            >
                              <FolderPlus className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingSectionId(section.id);
                              setSectionTitleDraft(section.name);
                            }}
                            title={t("Rename section", "Ganti nama bagian")}
                            aria-label={t(`Rename ${section.name}`, `Ganti nama ${section.name}`)}
                            className="rounded p-0.5 text-[color:var(--k3-text-tertiary)] hover:text-[color:var(--k3-text-primary)]"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteSectionId(section.id)}
                            title={t("Delete section", "Hapus bagian")}
                            aria-label={t(`Delete ${section.name}`, `Hapus ${section.name}`)}
                            className="rounded p-0.5 text-[color:var(--k3-text-tertiary)] hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                {!collapsed && (
                  <>
                    {items.map((a) => renderAgentRow(a, `sec-${section.id}`))}
                    {depth < 2 && children.map((child) => renderSectionBranch(child, depth + 1))}
                  </>
                )}
              </div>
            );
          };

          const rootSections = layout.sections.filter((s) => !s.parentId || !sectionIdsSet.has(s.parentId));
          return rootSections.map((sec) => renderSectionBranch(sec, 0));
        })()}

        {/* Main Agent List */}
        {sectionGroups.unassigned.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between px-2.5 pb-0.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
                {layout.sections.length > 0 ? t("Other Agents", "Agen Lainnya") : t("Agents", "Agen")}
              </span>
            </div>
            {sectionGroups.unassigned.map((a) => renderAgentRow(a, "main"))}
          </div>
        )}

        {/* Hidden Agents Group */}
        {hiddenAgents.length > 0 && (
          <div className="space-y-1 border-t border-[color:var(--k3-border-subtle)] pt-2">
            <button
              type="button"
              onClick={() => setHiddenExpanded((v) => !v)}
              aria-expanded={hiddenExpanded}
              className="flex w-full items-center justify-between px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)] hover:text-[color:var(--k3-text-primary)]"
            >
              <span className="inline-flex items-center gap-1">
                {hiddenExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                <span>{t("Hidden Chats", "Obrolan Tersembunyi")}</span>
              </span>
              <span>{hiddenAgents.length}</span>
            </button>
            {hiddenExpanded && hiddenAgents.map((a) => renderAgentRow(a, "hidden", true))}
          </div>
        )}

        {/* Shared Multi-Agent Collaboration Channels */}
        <div className="space-y-1 border-t border-[color:var(--k3-border-subtle)] pt-3">
          <div className="flex items-center justify-between px-2.5 pb-1">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[color:var(--k3-text-tertiary)]">
              {t("Collaboration Channels", "Kanal Kolaborasi")}
            </span>
            <button
              type="button"
              onClick={() => setCreatingChannel((v) => !v)}
              aria-label={t("New channel", "Kanal baru")}
              aria-expanded={creatingChannel}
              className="k3-row-hover rounded-md p-0.5 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {creatingChannel && (
            <div className="flex items-center gap-1 px-1.5 pb-1.5">
              <input
                ref={newChannelInputRef}
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitNewChannel();
                  if (e.key === "Escape") setCreatingChannel(false);
                }}
                placeholder={t("channel-name", "nama-kanal")}
                aria-label={t("Channel name", "Nama kanal")}
                className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1 text-xs focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void submitNewChannel()}
                className="sapbot-linear-cta rounded-lg px-2.5 py-1 text-[11px] font-semibold"
              >
                {t("Add", "Tambah")}
              </button>
            </div>
          )}

          {channels.map((ch) => {
            const active = selectedChannelId === ch.id;
            const memberColors = agents
              .filter((a) => ch.memberAgentIds.includes(a.id))
              .map((a) => a.chatColor || ACCENT_HEX[a.accent] || "#71717A");
            const isConfirmingChannelDelete = confirmDeleteChannelId === ch.id;
            return (
              <div
                key={ch.id}
                className={`group flex w-full items-center justify-between rounded-xl border px-2 py-1.5 text-left text-xs transition ${
                  active
                    ? "sapbot-active-row font-semibold"
                    : "k3-row-hover border-transparent text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectChannel(ch.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <ChannelLogo
                    channelId={ch.id}
                    channelName={ch.name}
                    active={active}
                    size={26}
                    memberColors={memberColors}
                  />
                  <span className="truncate font-medium">{ch.name}</span>
                  {unreadChannelIds?.has(ch.id) && (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--sapbot-accent)]" />
                  )}
                </button>
                <div className="ml-1 flex items-center gap-1.5">
                  {!isConfirmingChannelDelete && (
                    <span className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                      {t(`${ch.memberAgentIds.length} agents`, `${ch.memberAgentIds.length} agen`)}
                    </span>
                  )}
                  {onDeleteChannel &&
                    (isConfirmingChannelDelete ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteChannelId(null);
                            void Promise.resolve(onDeleteChannel(ch.id)).catch((err) => {
                              setSidebarError(
                                err instanceof Error
                                  ? err.message
                                  : t("Failed to delete channel", "Gagal menghapus kanal"),
                              );
                            });
                          }}
                          className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                        >
                          {t("Delete", "Hapus")}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteChannelId(null);
                          }}
                          className="rounded px-1 py-0.5 text-[10px] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        title={t("Delete channel", "Hapus channel")}
                        aria-label={t(`Delete channel ${ch.name}`, `Hapus kanal ${ch.name}`)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteChannelId(ch.id);
                        }}
                        className="rounded p-0.5 text-[color:var(--k3-text-tertiary)] opacity-0 transition hover:text-rose-400 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Compact Horizon Matte "Hai Sap" Mini-Pill Dock Bar (K2 · 07B) */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-3 py-2">
        <button
          type="button"
          onClick={() => {
            if (!personalSettings.voiceAssistantEnabled) {
              void onUpdatePersonal({ voiceAssistantEnabled: true });
            }
            void window.sapbot.voiceHudShow("ui");
          }}
          title={t(
            `Summon "Hai Sap" Voice Assistant & start listening now (${formatVoiceShortcutLabel(personalSettings.voiceShortcut, "en")})`,
            `Panggil Asisten Suara "Hai Sap" & langsung bicara sekarang (${formatVoiceShortcutLabel(personalSettings.voiceShortcut, "id")})`,
          )}
          className="k3-cta-secondary flex min-w-0 flex-1 items-center gap-2 rounded-full px-2.5 py-1.5 text-left transition hover:border-cyan-400/45"
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400/25 via-emerald-400/20 to-indigo-500/30 text-cyan-200">
            <Mic className="h-3 w-3" />
          </span>
          <span className="truncate text-[11.5px] font-semibold text-[color:var(--k3-text-primary)]">
            Hai Sap
          </span>
          <span className="ml-auto shrink-0 text-[10px] font-medium text-[color:var(--k3-text-tertiary)]">
            {t("Speak", "Bicara")}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            const isStandbyOn =
              personalSettings.voiceAssistantEnabled !== false &&
              Boolean(personalSettings.voiceWakeWordEnabled);
            void onUpdatePersonal({
              voiceAssistantEnabled: true,
              voiceWakeWordEnabled: !isStandbyOn,
            });
          }}
          title={
            personalSettings.voiceAssistantEnabled !== false && personalSettings.voiceWakeWordEnabled
              ? t(
                  'Hands-Free Standby is ON (Say "Hai Sap" anytime). Click to turn OFF.',
                  'Standby Panggilan "Hai Sap" AKTIF (Bisa dipanggil kapan saja). Klik untuk MATIKAN.',
                )
              : t(
                  'Hands-Free Standby is OFF. Click to turn ON so you can say "Hai Sap" hands-free.',
                  'Standby Panggilan "Hai Sap" MATI. Klik untuk HIDUPKAN agar bisa dipanggil tanpa tombol.',
                )
          }
          className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 transition ${
            personalSettings.voiceAssistantEnabled !== false && personalSettings.voiceWakeWordEnabled
              ? "border-[#2CE58B]/40 bg-[#2CE58B]/10 text-[#2CE58B] hover:bg-[#2CE58B]/20"
              : "k3-cta-secondary text-[color:var(--k3-text-secondary)]"
          }`}
        >
          <span className="relative flex h-2 w-2">
            {personalSettings.voiceAssistantEnabled !== false && personalSettings.voiceWakeWordEnabled ? (
              <span className="sapbot-live-ring absolute inline-flex h-full w-full rounded-full bg-[#2CE58B]" />
            ) : null}
            <span
              className={`relative inline-flex h-2 w-2 rounded-full ${
                personalSettings.voiceAssistantEnabled !== false && personalSettings.voiceWakeWordEnabled
                  ? "bg-[#2CE58B]"
                  : "bg-[var(--k3-border-strong)]"
              }`}
            />
          </span>
          <span className="text-[10.5px] font-semibold">Standby</span>
        </button>
      </div>

      {/* Compact Paper Footer Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[color:var(--k3-border-subtle)] px-3 py-2.5">
        <button
          type="button"
          onClick={onOpenServerSwitcher ?? onOpenServerSettings}
          title={t(
            "Switch Server (Local Mac / Remote VPS) or Pull Backup",
            "Pilih Server (Mac Lokal / VPS Remote) atau Tarik Backup",
          )}
          className="k3-row-hover flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1.5 py-1 text-left transition"
        >
          {(() => {
            const isRemote = Boolean(remoteState && remoteState.activeServerId !== "local");
            const displayName = isRemote
              ? (remoteState?.activeProfile?.name ?? serverSettings.computerName)
              : serverSettings.computerName;
            return (
              <>
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    isRemote
                      ? "bg-sky-500/20 text-sky-400"
                      : "k3-elevated text-[color:var(--k3-text-primary)]"
                  }`}
                >
                  {displayName.slice(0, 2).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-[color:var(--k3-text-primary)]">
                      {displayName}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1 py-0.2 text-[9px] font-bold uppercase ${
                        isRemote
                          ? "bg-sky-500/20 text-sky-400"
                          : "k3-surface text-[color:var(--k3-text-secondary)]"
                      }`}
                    >
                      {isRemote ? "VPS" : t("Mac", "Mac")}
                    </span>
                  </div>
                  <div
                    className={`flex items-center gap-1 truncate font-mono text-[10px] ${
                      isRemote && remoteState?.status === "error"
                        ? "text-rose-400"
                        : isRemote && remoteState?.status === "reconnecting"
                          ? "text-amber-400"
                          : "text-emerald-400"
                    }`}
                  >
                    <Server className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">
                      {(() => {
                        if (isRemote) {
                          const targetUrl = remoteState?.activeUrl ?? remoteState?.activeProfile?.url;
                          if (targetUrl) {
                            try {
                              return new URL(targetUrl).host;
                            } catch {
                              return targetUrl;
                            }
                          }
                          return t("Remote VPS", "VPS Remote");
                        }
                        const firstUrl = bridgeInfo?.lanUrls?.[0];
                        if (firstUrl) {
                          try {
                            return new URL(firstUrl).hostname;
                          } catch {
                            return `:${bridgeInfo?.port}`;
                          }
                        }
                        return bridgeInfo ? t("Local · Live", "Lokal · Aktif") : t("Local Host", "Mac Lokal");
                      })()}
                    </span>
                  </div>
                </div>
              </>
            );
          })()}
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenPairModal}
            title={
              remoteState && remoteState.activeServerId !== "local"
                ? t("VPS Connection & Pair iPhone", "Koneksi VPS & Tautkan Ponsel")
                : t("Pair iPhone", "Tautkan Ponsel")
            }
            aria-label={t("Pair iPhone", "Tautkan Ponsel")}
            className="k3-cta-secondary relative flex h-8 w-8 items-center justify-center rounded-xl transition"
          >
            <Smartphone className="h-3.5 w-3.5" />
            {bridgeInfo && (
              <span
                className={`absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${
                  bridgeInfo.paused
                    ? "bg-amber-400"
                    : remoteState && remoteState.activeServerId !== "local"
                      ? "bg-sky-400"
                      : "bg-[#2CE58B]"
                }`}
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => (onSelectPage ? onSelectPage("settings") : onOpenServerSettings())}
            title={strings.settings}
            aria-label={strings.settings}
            className="k3-cta-secondary flex h-8 w-8 items-center justify-center rounded-xl transition"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
});
