import type {
  Agent,
  AttachmentRef,
  Channel,
  ChannelMessage,
  ChannelMessageSearchHit,
  ChannelRoutingMode,
  InteractionRequest,
  MemoryItem,
  PersonalSettings,
  SharedKvItem,
  WorkspaceFileEntry,
} from "@sapbot/contracts";
import {
  connectChannelHistory,
  mergeHistoryPage,
  readEarlierChannelHistory,
  reconcileChannelPin,
} from "@sapbot/contracts";
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AtSign,
  Brain,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crown,
  Download,
  Eraser,
  FileText,
  Folder,
  GitCompare,
  Globe,
  Layers,
  ListChecks,
  Loader2,
  Maximize2,
  Mic,
  MoreHorizontal,
  PanelRight,
  Paperclip,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  Quote,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Shield,
  Shrink,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type React from "react";
import {
  type ClipboardEvent,
  type DragEvent,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type ChannelLiveActivityEntry,
  filterChannelMentionAgents,
  findAtMentionToken,
  formatCompactToolLabel,
  insertAtMentionText,
  tokenizeMentionSegments,
} from "../../../shared/channel-ux.js";
import {
  createChatAutoScrollState,
  handleScrollUpdate,
  handleUserScrollIntentUp,
  handleUserWheelUp,
  markProgrammaticSnap,
} from "../../../shared/chat-scroll-state.js";
import {
  createDebouncedDraftStorage,
  createRafScrollScheduler,
  createRafTextareaResizer,
} from "../../../shared/composer-perf.js";
import type { EmbeddedBrowserState } from "../../../shared/desktop-api.js";
import { useI18n } from "../i18n.js";
import { type ActiveMeetingRecorderHandle, startMeetingAudioRecording } from "../lib/meeting-recorder.js";
import {
  buildPreviewAttachmentFromFilePreview,
  formatAttachmentSize,
  formatWorkspaceFilePreviewError,
  isBlockedStageAttachmentName,
  isSafeInlineImageAttachment,
  isVideoAttachment,
  MAX_COMPOSER_ATTACHMENTS,
  mediaUrlForAttachment,
  PASTE_AS_ATTACHMENT_THRESHOLD,
  stageDroppedFiles,
} from "../utils/attachmentStaging.js";
import { scaleBoundsForZoom } from "../utils/platform-labels.js";
import { AttachmentPreviewModal } from "./AttachmentPreviewModal.js";
import { ACCENT_HEX, BotAvatar, ChannelLogo, resolveAgentAccentColor } from "./BotAvatar.js";
import { VideoAttachmentCard } from "./chat/VideoAttachmentCard.js";
import { ExpandablePromptEditor } from "./ExpandablePromptEditor.js";
import type { GenerativeUiActionHandler } from "./GenerativeUiBlock.js";
import { GoalsEditor } from "./GoalsEditor.js";
import { InteractionCards } from "./InteractionCards.js";
import { RemoteBrowserViewport } from "./inspector/RemoteBrowserViewport.js";
import { K3Switch } from "./K3Primitives.js";
import { MarkdownBody } from "./MarkdownBody.js";
import { MotionDialog } from "./MotionPrimitives.js";
import {
  type DynamicInspectorTab,
  InspectorLauncher,
  type InspectorPlusMenuItem,
  ResizableInspectorFrame,
} from "./ResizableInspectorFrame";
import { VisualDiffViewerModal } from "./VisualDiffViewerModal.js";

interface ChannelWorkspaceViewProps {
  serverId: string;
  retries: import("@sapbot/contracts").SendChannelMessageInput[];
  setRetries: React.Dispatch<React.SetStateAction<import("@sapbot/contracts").SendChannelMessageInput[]>>;
  channel: Channel;
  channels?: Channel[];
  agents: Agent[];
  personalSettings?: PersonalSettings;
  liveActivities: Readonly<Record<string, ChannelLiveActivityEntry>>;
  unreadChannelIds?: ReadonlySet<string>;
  isRemote?: boolean;
  overlayBlocked?: boolean;
  sidebarCollapsed?: boolean;
  interfaceZoomPercent?: number | string;
  onSelectChannel?: (channelId: string) => void;
  onChannelUpdated: () => Promise<void>;
  onDeleteChannel?: (channelId: string) => Promise<void>;
  pendingInteractions?: InteractionRequest[];
  onResolveInteraction?: (interactionId: string) => void;
  canvasOpen?: boolean;
  canvasArtifactCount?: number;
  onToggleCanvas?: () => void;
}

interface ChannelReplyTarget {
  id: string;
  senderName: string;
  senderType: ChannelMessage["senderType"];
  content: string;
}

const QUICK_REACTIONS = ["👍", "🚀", "🔥", "✅"];
type ChannelPanelTab = "anggota" | "antrean" | "berkas" | "memori" | "browser" | "pengaturan";

type TranslateFn = (en: string, id: string) => string;

function ChannelMessageAttachments({
  msgAttachments,
  isUser,
  onPreviewAttachment,
  t,
}: {
  msgAttachments: AttachmentRef[] | undefined;
  isUser: boolean;
  onPreviewAttachment: (att: AttachmentRef) => void;
  t: TranslateFn;
}) {
  if (!msgAttachments || msgAttachments.length === 0) return null;
  return (
    <div className={`mt-2 flex flex-wrap gap-2 ${isUser ? "justify-end" : ""}`}>
      {msgAttachments.map((att) => {
        if (isSafeInlineImageAttachment(att)) {
          return (
            <button
              key={att.id}
              type="button"
              onClick={() => onPreviewAttachment(att)}
              title={t(`Preview ${att.name}`, `Pratinjau ${att.name}`)}
              aria-label={t(`Preview ${att.name}`, `Pratinjau ${att.name}`)}
              className="k3-surface group/media relative overflow-hidden rounded-xl transition hover:border-[color:var(--k3-border-strong)]"
            >
              <img
                src={mediaUrlForAttachment(att)}
                alt={att.name}
                className="max-h-56 max-w-[280px] object-contain"
              />
              <span className="absolute right-1.5 bottom-1.5 rounded border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[color:var(--k3-text-primary)] opacity-85 group-hover/media:opacity-100">
                {att.name}
              </span>
            </button>
          );
        }
        if (isVideoAttachment(att)) {
          return <VideoAttachmentCard key={att.id} attachment={att} />;
        }
        const sizeLabel = formatAttachmentSize(att.sizeBytes);
        return (
          <button
            key={att.id}
            type="button"
            onClick={() => onPreviewAttachment(att)}
            title={t(`Preview ${att.name}`, `Pratinjau ${att.name}`)}
            aria-label={t(`Preview ${att.name}`, `Pratinjau ${att.name}`)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition hover:brightness-110 ${
              isUser
                ? "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] text-[color:var(--k3-text-primary)]"
                : "k3-surface k3-row-hover text-[color:var(--k3-text-primary)]"
            }`}
          >
            <Paperclip className="h-3 w-3 shrink-0" />
            <span className="max-w-[200px] truncate">{att.name}</span>
            {sizeLabel ? <span className="text-[10px] opacity-70">{sizeLabel}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

const ChannelMessageRow = memo(function ChannelMessageRow({
  msg,
  senderAgent,
  mentionAgents,
  accentHex,
  isMsgSenderOwner,
  isMsgSenderGuest,
  onInviteMember,
  quotedParent,
  isHighlighted = false,
  onJumpToMessage,
  isCopied,
  isEditing,
  editDraft,
  onChangeEditDraft,
  onSaveEdit,
  onCancelEdit,
  onStartEdit,
  onTogglePin,
  onRegenerate,
  onDeleteMessage,
  isConfirmingDelete,
  onConfirmDelete,
  onCancelDelete,
  onReact,
  onCopy,
  onQuote,
  onPreviewAttachment,
  onOpenExternalLink,
  onOpenWorkspaceFile,
  onGenerativeUiAction,
  t,
}: {
  msg: ChannelMessage;
  senderAgent?: Agent;
  mentionAgents: Agent[];
  accentHex: string;
  isMsgSenderOwner: boolean;
  isMsgSenderGuest: boolean;
  onInviteMember?: (agentId: string) => void;
  quotedParent?: ChannelMessage;
  isHighlighted?: boolean;
  onJumpToMessage?: (messageId: string) => void;
  isCopied: boolean;
  isEditing?: boolean;
  editDraft?: string;
  onChangeEditDraft?: (val: string) => void;
  onSaveEdit?: () => void | Promise<void>;
  onCancelEdit?: () => void;
  onStartEdit?: (msg: ChannelMessage) => void;
  onTogglePin?: (msg: ChannelMessage) => void | Promise<void>;
  onRegenerate?: (msg: ChannelMessage) => void | Promise<void>;
  onDeleteMessage?: (msg: ChannelMessage) => void | Promise<void>;
  isConfirmingDelete?: boolean;
  onConfirmDelete?: (messageId: string) => void;
  onCancelDelete?: () => void;
  onReact: (messageId: string, emoji: string) => void | Promise<void>;
  onCopy: (msg: ChannelMessage) => void | Promise<void>;
  onQuote: (msg: ChannelMessage) => void;
  onPreviewAttachment: (att: AttachmentRef) => void;
  onOpenExternalLink: (url: string) => void;
  onOpenWorkspaceFile: (relativePath: string, preferredAgentId?: string, fallbackPaths?: string[]) => void;
  onGenerativeUiAction?: GenerativeUiActionHandler;
  t: TranslateFn;
}) {
  const handleRowWorkspaceFile = useCallback(
    (relPath: string, fallbackPaths?: string[]) => {
      onOpenWorkspaceFile(relPath, senderAgent?.id, fallbackPaths);
    },
    [onOpenWorkspaceFile, senderAgent?.id],
  );

  const buildFloatingActions = (alignRight: boolean) => (
    <div
      className={`pointer-events-none absolute top-full ${
        alignRight ? "right-0" : "left-0"
      } z-30 max-w-full pt-1.5 opacity-0 transition-opacity duration-150 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100`}
    >
      <div
        style={{
          backgroundColor: "var(--sapbot-surface, #141518)",
          borderColor: "var(--sapbot-border, #24252B)",
        }}
        className="flex flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] shadow-lg shadow-black/25"
      >
        <div className="flex flex-wrap items-center gap-0.5">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              type="button"
              key={emoji}
              aria-label={t(`React with ${emoji}`, `Beri reaksi ${emoji}`)}
              onClick={() => onReact(msg.id, emoji)}
              className="k3-row-hover rounded-full px-1.5 py-0.5 text-[11px] opacity-80 transition hover:opacity-100"
            >
              {emoji}
            </button>
          ))}
        </div>

        <span className="k3-hairline h-3.5 w-px" aria-hidden="true" />

        <div className="flex flex-wrap items-center gap-1 text-[color:var(--k3-text-secondary)]">
          {msg.content ? (
            <button
              type="button"
              onClick={() => onCopy(msg)}
              title={t("Copy message markdown", "Salin markdown pesan")}
              className="k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:text-[color:var(--k3-text-primary)]"
            >
              {isCopied ? <Check className="h-3 w-3 text-[#14C16F]" /> : <Copy className="h-3 w-3" />}
              {isCopied ? t("Copied", "Disalin") : t("Copy", "Salin")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onQuote(msg)}
            title={t("Quote reply in composer", "Kutip balasan ke kolom pesan")}
            className="k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:text-[color:var(--k3-text-primary)]"
          >
            <Quote className="h-3 w-3" />
            {t("Quote", "Kutip")}
          </button>
          {onTogglePin ? (
            <button
              type="button"
              onClick={() => void onTogglePin(msg)}
              title={
                msg.pinned
                  ? t("Unpin message", "Lepas sematan pesan")
                  : t("Pin message to channel context", "Sematkan pesan ke konteks kanal")
              }
              className={`k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${
                msg.pinned ? "text-amber-300" : "hover:text-[color:var(--k3-text-primary)]"
              }`}
            >
              {msg.pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
              {msg.pinned ? t("Unpin", "Lepas") : t("Pin", "Sematkan")}
            </button>
          ) : null}
          {msg.senderType === "user" && onStartEdit ? (
            <button
              type="button"
              onClick={() => onStartEdit(msg)}
              title={t("Edit message", "Edit pesan")}
              className="k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:text-[color:var(--k3-text-primary)]"
            >
              <Pencil className="h-3 w-3" />
              {t("Edit", "Edit")}
            </button>
          ) : null}
          {msg.senderType === "agent" && onRegenerate ? (
            <button
              type="button"
              onClick={() => void onRegenerate(msg)}
              title={t("Regenerate agent reply", "Buat ulang jawaban agen")}
              className="k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:text-[color:var(--k3-text-primary)]"
            >
              <RefreshCw className="h-3 w-3" />
              {t("Regenerate", "Ulangi")}
            </button>
          ) : null}
          {onDeleteMessage && onConfirmDelete ? (
            isConfirmingDelete ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-950/60 px-2 py-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => void onDeleteMessage(msg)}
                  className="font-semibold text-rose-300 hover:text-rose-200"
                >
                  {t("Delete?", "Hapus?")}
                </button>
                <button
                  type="button"
                  onClick={() => onCancelDelete?.()}
                  aria-label={t("Cancel delete message", "Batal hapus pesan")}
                  className="text-[color:var(--k3-text-secondary)] hover:text-white"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => onConfirmDelete(msg.id)}
                title={t("Delete message", "Hapus pesan")}
                aria-label={t("Delete message", "Hapus pesan")}
                className="k3-row-hover inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] hover:text-rose-400"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )
          ) : null}
        </div>
      </div>
    </div>
  );

  if (msg.senderType === "user") {
    const userReactions = Object.entries(msg.reactions ?? {}).filter(([, users]) => users.length > 0);
    return (
      <div
        id={`ch-msg-${msg.id}`}
        className={`flex flex-col items-end pb-1 transition-all ${
          isHighlighted ? "rounded-2xl ring-2 ring-sky-400/70 ring-offset-2 ring-offset-transparent" : ""
        }`}
      >
        <div className="group/msg relative inline-flex max-w-[min(100%,36rem)] min-w-0 flex-col items-end">
          <div className="sapbot-user-bubble w-fit max-w-full min-w-0 overflow-hidden rounded-[18px] rounded-br-[4px] border px-4 py-2.5 text-[14.5px] leading-relaxed">
            {quotedParent && (
              <button
                type="button"
                onClick={() => onJumpToMessage?.(quotedParent.id)}
                title={t("Jump to quoted message", "Lompat ke pesan yang dikutip")}
                className="mb-2 block w-full rounded-lg border-l-2 border-white/40 bg-black/20 px-2.5 py-1 text-left text-xs opacity-90 transition hover:bg-black/30"
              >
                <div className="text-[10.5px] font-semibold">{quotedParent.senderName}</div>
                <div className="line-clamp-2 opacity-80">{quotedParent.content}</div>
              </button>
            )}
            {isEditing ? (
              <div className="min-w-[240px] space-y-2">
                <textarea
                  value={editDraft ?? ""}
                  onChange={(e) => onChangeEditDraft?.(e.target.value)}
                  rows={3}
                  className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs focus:outline-none"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => onCancelEdit?.()}
                    className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px]"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSaveEdit?.()}
                    className="sapbot-linear-cta rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                  >
                    {t("Save", "Simpan")}
                  </button>
                </div>
              </div>
            ) : msg.content.trim().length > 0 ? (
              <MarkdownBody
                content={msg.content}
                mentionAgents={mentionAgents}
                onOpenWorkspaceFile={handleRowWorkspaceFile}
                onGenerativeUiAction={onGenerativeUiAction}
              />
            ) : null}
            {(msg.pinned || msg.editedAt) && !isEditing ? (
              <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] opacity-75">
                {msg.pinned ? (
                  <span className="inline-flex items-center gap-0.5 text-amber-300">
                    <Pin className="h-2.5 w-2.5" />
                    {t("Pinned", "Disematkan")}
                  </span>
                ) : null}
                {msg.editedAt ? <span>({t("edited", "diedit")})</span> : null}
              </div>
            ) : null}
            <ChannelMessageAttachments
              msgAttachments={msg.attachments}
              isUser
              onPreviewAttachment={onPreviewAttachment}
              t={t}
            />
          </div>
          {userReactions.length > 0 && (
            <div className="mt-1.5 flex flex-wrap justify-end gap-1">
              {userReactions.map(([emoji, users]) => (
                <button
                  type="button"
                  key={emoji}
                  onClick={() => onReact(msg.id, emoji)}
                  className="k3-surface k3-row-hover rounded-full px-2 py-0.5 text-[10px] text-[color:var(--k3-text-primary)] transition"
                >
                  {emoji} {users.length}
                </button>
              ))}
            </div>
          )}
          {buildFloatingActions(true)}
        </div>
      </div>
    );
  }

  const agentReactions = Object.entries(msg.reactions ?? {}).filter(([, users]) => users.length > 0);
  return (
    <div
      id={`ch-msg-${msg.id}`}
      className={`flex flex-col items-start space-y-1.5 pb-1 transition-all ${
        isHighlighted ? "rounded-2xl ring-2 ring-sky-400/70 ring-offset-2 ring-offset-transparent" : ""
      }`}
    >
      <div className="flex items-center gap-2 px-0.5">
        {senderAgent ? (
          <BotAvatar
            accent={senderAgent.accent}
            shape={senderAgent.avatarShape}
            color={senderAgent.chatColor}
            size={20}
          />
        ) : null}
        <span
          style={senderAgent ? { color: accentHex } : undefined}
          className="text-xs font-semibold text-[color:var(--k3-text-primary)]"
        >
          {msg.senderName}
        </span>
        {isMsgSenderOwner && (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-300">
            <Crown className="h-2.5 w-2.5" />
            {t("Lead", "Ketua")}
          </span>
        )}
        {isMsgSenderGuest && senderAgent && (
          <>
            <span
              title={t(
                "One-time Guest reply (no channel history or channel tools).",
                "Balasan Tamu sekali pakai (tanpa riwayat atau alat kanal).",
              )}
              className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-sky-300"
            >
              {t("Guest", "Tamu")}
            </span>
            {onInviteMember ? (
              <button
                type="button"
                onClick={() => onInviteMember(senderAgent.id)}
                className="inline-flex items-center gap-1 rounded-full border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 text-[9.5px] font-medium text-[color:var(--k3-text-secondary)] hover:border-emerald-400/50 hover:text-emerald-300"
              >
                <UserPlus className="h-2.5 w-2.5" />
                {t("Add to channel", "Tambah ke kanal")}
              </button>
            ) : null}
          </>
        )}
        {senderAgent?.role && (
          <span className="text-[11px] text-[color:var(--k3-text-tertiary)]">· {senderAgent.role}</span>
        )}
        {msg.pinned && (
          <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-300">
            <Pin className="h-2.5 w-2.5" />
            {t("Pinned", "Disematkan")}
          </span>
        )}
        {msg.editedAt && (
          <span className="text-[10px] text-[color:var(--k3-text-tertiary)]">({t("edited", "diedit")})</span>
        )}
        <span className="text-[10.5px] text-[color:var(--k3-text-tertiary)]">
          {new Date(msg.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
      </div>

      <div className="group/msg relative inline-flex w-fit max-w-[min(100%,42rem)] min-w-0 flex-col items-start">
        <div className="k3-surface w-fit max-w-full min-w-0 overflow-hidden rounded-[18px] rounded-bl-[4px] px-4 py-3 text-[14.5px] leading-relaxed text-[color:var(--k3-text-primary)]">
          {quotedParent && (
            <button
              type="button"
              onClick={() => onJumpToMessage?.(quotedParent.id)}
              title={t("Jump to quoted message", "Lompat ke pesan yang dikutip")}
              className="mb-2 block w-full rounded-lg border-l-2 border-[color:var(--k3-border-strong)] bg-[var(--k3-bg-sidebar)] px-2.5 py-1.5 text-left text-xs text-[color:var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)]"
            >
              <div className="text-[10.5px] font-semibold text-[color:var(--k3-text-primary)]">
                {quotedParent.senderName}
              </div>
              <div className="line-clamp-2 text-[color:var(--k3-text-secondary)]">{quotedParent.content}</div>
            </button>
          )}
          {msg.content.trim().length > 0 ? (
            <MarkdownBody
              content={msg.content}
              mentionAgents={mentionAgents}
              onOpenExternalLink={onOpenExternalLink}
              onOpenWorkspaceFile={handleRowWorkspaceFile}
              onGenerativeUiAction={onGenerativeUiAction}
            />
          ) : null}
          <ChannelMessageAttachments
            msgAttachments={msg.attachments}
            isUser={false}
            onPreviewAttachment={onPreviewAttachment}
            t={t}
          />
          {agentReactions.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {agentReactions.map(([emoji, users]) => (
                <button
                  type="button"
                  key={emoji}
                  onClick={() => onReact(msg.id, emoji)}
                  className="k3-surface k3-row-hover rounded-full px-2 py-0.5 text-[11px] text-[color:var(--k3-text-primary)]"
                >
                  {emoji} {users.length}
                </button>
              ))}
            </div>
          )}
        </div>
        {buildFloatingActions(false)}
      </div>
    </div>
  );
});

const ChannelMessagesStream = memo(function ChannelMessagesStream({
  messages,
  agents,
  ownerAgentId,
  memberAgentIds,
  onInviteMember,
  compactedSummary,
  channelName,
  hasActiveProcesses,
  highlightedMessageId,
  onJumpToMessage,
  copiedMessageId,
  editingMessageId,
  editingMessageDraft,
  onChangeEditDraft,
  onSaveEdit,
  onCancelEdit,
  onStartEdit,
  onTogglePin,
  onRegenerate,
  onDeleteMessage,
  confirmDeleteMsgId,
  onConfirmDeleteMsgId,
  onReact,
  onCopy,
  onQuote,
  onPreviewAttachment,
  onOpenExternalLink,
  onOpenWorkspaceFile,
  onGenerativeUiAction,
  t,
}: {
  messages: ChannelMessage[];
  agents: Agent[];
  ownerAgentId: string | null | undefined;
  memberAgentIds: readonly string[];
  onInviteMember?: (agentId: string) => void;
  compactedSummary?: string;
  channelName: string;
  hasActiveProcesses: boolean;
  highlightedMessageId?: string | null;
  onJumpToMessage?: (messageId: string) => void;
  copiedMessageId: string | null;
  editingMessageId?: string | null;
  editingMessageDraft?: string;
  onChangeEditDraft?: (val: string) => void;
  onSaveEdit?: () => void | Promise<void>;
  onCancelEdit?: () => void;
  onStartEdit?: (msg: ChannelMessage) => void;
  onTogglePin?: (msg: ChannelMessage) => void | Promise<void>;
  onRegenerate?: (msg: ChannelMessage) => void | Promise<void>;
  onDeleteMessage?: (msg: ChannelMessage) => void | Promise<void>;
  confirmDeleteMsgId?: string | null;
  onConfirmDeleteMsgId?: (messageId: string | null) => void;
  onReact: (messageId: string, emoji: string) => void | Promise<void>;
  onCopy: (msg: ChannelMessage) => void | Promise<void>;
  onQuote: (msg: ChannelMessage) => void;
  onPreviewAttachment: (att: AttachmentRef) => void;
  onOpenExternalLink: (url: string) => void;
  onOpenWorkspaceFile: (relativePath: string, preferredAgentId?: string, fallbackPaths?: string[]) => void;
  onGenerativeUiAction?: GenerativeUiActionHandler;
  t: TranslateFn;
}) {
  const memberSet = useMemo(() => new Set(memberAgentIds), [memberAgentIds]);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const messagesById = useMemo(() => new Map(messages.map((item) => [item.id, item])), [messages]);
  const agentLookup = useMemo(() => {
    const byId = new Map<string, Agent>();
    const byName = new Map<string, Agent>();
    for (const agent of agents) {
      byId.set(agent.id, agent);
      byName.set(agent.name, agent);
    }
    return { byId, byName };
  }, [agents]);

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl space-y-6">
      {compactedSummary?.trim() ? (
        <div className="k3-surface rounded-xl border border-[color:var(--k3-border-subtle)] px-3.5 py-2.5 text-xs">
          <button
            type="button"
            onClick={() => setSummaryExpanded((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left font-medium text-[color:var(--k3-text-primary)]"
          >
            <span className="flex items-center gap-1.5">
              <Shrink className="h-3.5 w-3.5 text-sky-400" />
              <span>{t("Compacted Earlier Channel Context", "Ringkasan Konteks Kanal Sebelumnya")}</span>
            </span>
            <ChevronRight
              className={`h-3.5 w-3.5 text-[color:var(--k3-text-secondary)] transition-transform ${
                summaryExpanded ? "rotate-90" : ""
              }`}
            />
          </button>
          {summaryExpanded ? (
            <div className="mt-2 border-t border-[color:var(--k3-border-subtle)] pt-2 text-[11.5px] leading-relaxed text-[color:var(--k3-text-secondary)] whitespace-pre-wrap">
              {compactedSummary}
            </div>
          ) : null}
        </div>
      ) : null}

      {messages.map((msg, idx) => {
        const senderAgent =
          msg.senderType === "agent"
            ? (agentLookup.byId.get(msg.senderId) ?? agentLookup.byName.get(msg.senderName))
            : undefined;
        const accentHex = senderAgent
          ? resolveAgentAccentColor(senderAgent.accent, senderAgent.chatColor)
          : "#71717A";
        const quotedParent = msg.replyToId ? messagesById.get(msg.replyToId) : undefined;
        const isSenderMember = Boolean(
          senderAgent && (senderAgent.id === ownerAgentId || memberSet.has(senderAgent.id)),
        );
        const row = (
          <ChannelMessageRow
            key={msg.id}
            msg={msg}
            senderAgent={senderAgent}
            mentionAgents={agents}
            accentHex={accentHex}
            isMsgSenderOwner={Boolean(senderAgent && senderAgent.id === ownerAgentId)}
            isMsgSenderGuest={Boolean(senderAgent && !isSenderMember)}
            onInviteMember={onInviteMember}
            quotedParent={quotedParent}
            isHighlighted={highlightedMessageId === msg.id}
            onJumpToMessage={onJumpToMessage}
            isCopied={copiedMessageId === msg.id}
            isEditing={editingMessageId === msg.id}
            editDraft={editingMessageId === msg.id ? editingMessageDraft : undefined}
            onChangeEditDraft={onChangeEditDraft}
            onSaveEdit={onSaveEdit}
            onCancelEdit={onCancelEdit}
            onStartEdit={onStartEdit}
            onTogglePin={onTogglePin}
            onRegenerate={onRegenerate}
            onDeleteMessage={onDeleteMessage}
            isConfirmingDelete={confirmDeleteMsgId === msg.id}
            onConfirmDelete={(id) => onConfirmDeleteMsgId?.(id)}
            onCancelDelete={() => onConfirmDeleteMsgId?.(null)}
            onReact={onReact}
            onCopy={onCopy}
            onQuote={onQuote}
            onPreviewAttachment={onPreviewAttachment}
            onOpenExternalLink={onOpenExternalLink}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            onGenerativeUiAction={onGenerativeUiAction}
            t={t}
          />
        );
        return (
          <div key={msg.id} className={idx < messages.length - 12 ? "sapbot-message-item" : undefined}>
            {row}
          </div>
        );
      })}

      {messages.length === 0 && !hasActiveProcesses && (
        <div className="k3-surface rounded-2xl py-14 text-center text-xs text-[color:var(--k3-text-secondary)]">
          {t(
            `No messages in ${channelName} yet. Click @ to summon an agent in this channel.`,
            `Belum ada pesan di ${channelName}. Klik @ atau ketik @NamaAgen untuk memanggil agen.`,
          )}
        </div>
      )}
    </div>
  );
});

export function ChannelWorkspaceView({
  serverId,
  retries,
  setRetries,
  channel,
  channels,
  agents,
  personalSettings,
  liveActivities,
  unreadChannelIds,
  isRemote = false,
  overlayBlocked = false,
  sidebarCollapsed = false,
  interfaceZoomPercent = 100,
  onSelectChannel,
  onChannelUpdated,
  onDeleteChannel,
  pendingInteractions = [],
  onResolveInteraction,
  canvasOpen = false,
  canvasArtifactCount = 0,
  onToggleCanvas,
}: ChannelWorkspaceViewProps): React.ReactElement {
  const { t } = useI18n();
  const [messages, setMessages] = useState<ChannelMessage[]>([]);
  const [sharedKv, setSharedKv] = useState<SharedKvItem[]>([]);
  const [composerText, setComposerText] = useState("");
  const [composerCursor, setComposerCursor] = useState(0);
  const composerTextRef = useRef(composerText);
  composerTextRef.current = composerText;
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceTranscribing, setVoiceTranscribing] = useState(false);
  const voiceRecorderRef = useRef<ActiveMeetingRecorderHandle | null>(null);
  const [channelDiffModal, setChannelDiffModal] = useState<{
    open: boolean;
    title: string;
    diffText: string;
    loading: boolean;
    error: string | null;
  }>({ open: false, title: "", diffText: "", loading: false, error: null });

  const handleToggleChannelVoice = useCallback(async () => {
    if (voiceRecording) {
      const active = voiceRecorderRef.current;
      voiceRecorderRef.current = null;
      setVoiceRecording(false);
      if (!active) return;
      setVoiceTranscribing(true);
      try {
        const audio = await active.stop();
        const res = await window.sapbot.voiceTranscribe({
          audioBase64: audio.audioBase64,
          mimeType: audio.mimeType,
          language: "auto",
        });
        const spoken = res.transcript?.trim();
        if (spoken) {
          setComposerText((prev) => (prev.trim() ? `${prev.trimEnd()} ${spoken}` : spoken));
          requestAnimationFrame(() => composerInputRef.current?.focus());
        }
      } catch (err) {
        setSendError(
          err instanceof Error ? err.message : t("Voice transcription failed.", "Transkripsi suara gagal."),
        );
      } finally {
        setVoiceTranscribing(false);
      }
      return;
    }
    try {
      const handle = await startMeetingAudioRecording({ includeSystemAudio: false });
      voiceRecorderRef.current = handle;
      setVoiceRecording(true);
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Microphone unavailable.", "Mikrofon tidak tersedia."),
      );
    }
  }, [voiceRecording, t]);

  const handleOpenChannelDiff = useCallback(async () => {
    const candidateAgents = [
      ...(channel.ownerAgentId ? agents.filter((a) => a.id === channel.ownerAgentId) : []),
      ...agents.filter((a) => channel.memberAgentIds.includes(a.id) && a.id !== channel.ownerAgentId),
    ];
    if (candidateAgents.length === 0 && agents[0]) candidateAgents.push(agents[0]);
    if (candidateAgents.length === 0) return;
    setChannelDiffModal({
      open: true,
      title: t(`Worktree Diff · #${channel.name}`, `Diff Worktree · #${channel.name}`),
      diffText: "",
      loading: true,
      error: null,
    });
    try {
      let foundAgent: Agent | null = null;
      let foundBranch = "";
      for (const candidate of candidateAgents) {
        const worktrees = await window.sapbot.listAgentWorktrees(candidate.id).catch(() => []);
        if (worktrees.length > 0 && worktrees[0]) {
          foundAgent = candidate;
          foundBranch = worktrees[0].branchName;
          break;
        }
      }
      if (!foundAgent || !foundBranch) {
        setChannelDiffModal((prev) => ({
          ...prev,
          loading: false,
          error: t(
            `No active Git worktree diffs found for members of #${channel.name}.`,
            `Belum ada diff Git worktree aktif untuk anggota #${channel.name}.`,
          ),
        }));
        return;
      }
      const diffRes = await window.sapbot.getAgentWorktreeDiff(foundAgent.id, foundBranch);
      setChannelDiffModal({
        open: true,
        title: `${foundAgent.name} · ${foundBranch}`,
        diffText: diffRes.diff,
        loading: false,
        error: diffRes.diff.trim() ? null : t("No uncommitted diff lines.", "Tidak ada perubahan diff."),
      });
    } catch (err) {
      setChannelDiffModal((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : t("Failed to load worktree diff.", "Gagal memuat diff."),
      }));
    }
  }, [agents, channel.memberAgentIds, channel.name, channel.ownerAgentId, t]);
  const draftStorageKey = `sapbot.channel.draft.${serverId}.${channel.id}`;
  const draftStorageKeyRef = useRef(draftStorageKey);
  draftStorageKeyRef.current = draftStorageKey;
  const attachmentDraftKey = `sapbot.channel.attachments.${serverId}.${channel.id}`;
  const attachmentDraftKeyRef = useRef(attachmentDraftKey);
  attachmentDraftKeyRef.current = attachmentDraftKey;
  const draftStorageRef = useRef<ReturnType<typeof createDebouncedDraftStorage> | null>(null);
  if (!draftStorageRef.current) {
    draftStorageRef.current = createDebouncedDraftStorage(250);
  }
  const textareaResizerRef = useRef<ReturnType<typeof createRafTextareaResizer> | null>(null);
  if (!textareaResizerRef.current) {
    textareaResizerRef.current = createRafTextareaResizer();
  }

  const updateComposerText = useCallback((next: string | ((prev: string) => string)) => {
    setComposerText((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      const key = draftStorageKeyRef.current;
      if (!resolved) {
        draftStorageRef.current?.scheduleWrite(key, "");
        draftStorageRef.current?.flush(key);
      } else {
        draftStorageRef.current?.scheduleWrite(key, resolved);
      }
      return resolved;
    });
  }, []);

  useEffect(() => {
    return () => {
      draftStorageRef.current?.flush();
      textareaResizerRef.current?.cancel();
    };
  }, []);

  const [attachments, setAttachmentsState] = useState<AttachmentRef[]>([]);
  const setAttachments = useCallback(
    (next: AttachmentRef[] | ((prev: AttachmentRef[]) => AttachmentRef[])) => {
      setAttachmentsState((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        const key = attachmentDraftKeyRef.current;
        try {
          if (resolved.length > 0)
            window.localStorage.setItem(
              key,
              JSON.stringify({ expires: Date.now() + 86400000, items: resolved }),
            );
          else window.localStorage.removeItem(key);
        } catch {
          // Ignore storage quota issues
        }
        return resolved;
      });
    },
    [],
  );

  const [imagePreviews, setImagePreviews] = useState<Record<string, string>>({});
  const stagedTextByIdRef = useRef<Record<string, string>>({});
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [stagingFiles, setStagingFiles] = useState(false);
  const [previewChip, setPreviewChip] = useState<{
    att: AttachmentRef;
    initialText?: string;
    initialTruncated?: boolean;
    displayPath?: string;
  } | null>(null);
  const dragDepthRef = useRef(0);
  const [targetAgentId, setTargetAgentId] = useState<string>("");
  const [replyTarget, setReplyTarget] = useState<ChannelReplyTarget | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const loadFailedRef = useRef(false);
  loadFailedRef.current = loadFailed;
  const [channelFailures, setChannelFailures] = useState<
    Record<
      string,
      {
        agentId: string;
        agentName: string;
        lastStage?: string;
        toolName?: string;
        error: string;
        updatedAt: string;
      }
    >
  >({});
  const [channelSwitcherOpen, setChannelSwitcherOpen] = useState(false);
  const [channelSearchOpen, setChannelSearchOpen] = useState(false);
  const [channelSearchQuery, setChannelSearchQuery] = useState("");
  const [ftsSearchHits, setFtsSearchHits] = useState<ChannelMessageSearchHit[]>([]);
  const [ftsSearching, setFtsSearching] = useState(false);
  const [pinnedMessages, setPinnedMessages] = useState<ChannelMessage[]>([]);
  const [pinnedDrawerOpen, setPinnedDrawerOpen] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageDraft, setEditingMessageDraft] = useState("");
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null);
  const [exportingMd, setExportingMd] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesCacheRef = useRef<Map<string, ChannelMessage[]>>(new Map());
  const channelSwitcherRef = useRef<HTMLDivElement | null>(null);
  const channelSwitcherMenuRef = useRef<HTMLDivElement | null>(null);
  const channelSwitcherTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [confirmClearHistorySettings, setConfirmClearHistorySettings] = useState(false);
  const [confirmRemoveMemberId, setConfirmRemoveMemberId] = useState<string | null>(null);
  const [confirmDeleteMemoryId, setConfirmDeleteMemoryId] = useState<string | null>(null);
  const [editChannelOpen, setEditChannelOpen] = useState(false);
  const [editNameDraft, setEditNameDraft] = useState(channel.name);
  const [editTopicDraft, setEditTopicDraft] = useState(channel.topic ?? "");
  const [panelOpen, setPanelOpen] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem("sapbot.channel.inspectorOpen");
      if (saved === "0") return false;
      if (saved === "1") return true;
    } catch {
      // Ignore storage access errors
    }
    return typeof window !== "undefined" ? window.innerWidth >= 1280 : true;
  });
  const togglePanelOpen = useCallback((nextOrUpdater: boolean | ((prev: boolean) => boolean)) => {
    setPanelOpen((prev) => {
      const next = typeof nextOrUpdater === "function" ? nextOrUpdater(prev) : nextOrUpdater;
      try {
        window.localStorage.setItem("sapbot.channel.inspectorOpen", next ? "1" : "0");
      } catch {
        // Ignore storage write errors
      }
      return next;
    });
  }, []);
  const [panelTab, setPanelTab] = useState<ChannelPanelTab>("anggota");
  const panelTabRef = useRef<ChannelPanelTab>(panelTab);
  panelTabRef.current = panelTab;
  const [openPanelTabs, setOpenPanelTabs] = useState<ChannelPanelTab[]>(["anggota", "berkas", "pengaturan"]);
  const [settingsNameDraft, setSettingsNameDraft] = useState(channel.name);
  const [settingsTopicDraft, setSettingsTopicDraft] = useState(channel.topic ?? "");
  const [settingsInstructionsDraft, setSettingsInstructionsDraft] = useState(channel.instructions ?? "");
  const [compacting, setCompacting] = useState(false);
  const [confirmCompactChannel, setConfirmCompactChannel] = useState(false);
  const [streamingDrafts, setStreamingDrafts] = useState<
    Record<string, { agentId: string; agentName: string; guest?: boolean; text: string }>
  >({});
  const [channelRoutineCount, setChannelRoutineCount] = useState(0);
  const [channelMoreMenuOpen, setChannelMoreMenuOpen] = useState(false);
  const channelMoreMenuRef = useRef<HTMLDivElement | null>(null);
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);
  const [composerModalOpen, setComposerModalOpen] = useState(false);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [dismissedMentionStart, setDismissedMentionStart] = useState<number | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollInnerRef = useRef<HTMLDivElement | null>(null);
  const scrollStateRef = useRef(createChatAutoScrollState(true));
  const touchStartYRef = useRef<number | null>(null);
  const isNearBottomRef = useRef(true);
  const composerBoxRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const mentionBackdropRef = useRef<HTMLDivElement | null>(null);
  const [channelFiles, setChannelFiles] = useState<Array<{ agentId: string; entry: WorkspaceFileEntry }>>([]);
  const [sharedSubPath, setSharedSubPath] = useState<string>("Shared");
  const [sharedFiles, setSharedFiles] = useState<WorkspaceFileEntry[]>([]);
  const [channelMemories, setChannelMemories] = useState<Array<{ agentId: string; item: MemoryItem }>>([]);
  const [memoryAgentTarget, setMemoryAgentTarget] = useState<string>("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [browserUrlDraft, setBrowserUrlDraft] = useState("https://example.com");
  const [browserInfo, setBrowserInfo] = useState<{ open: boolean; url: string; title: string } | null>(null);
  const [browserState, setBrowserState] = useState<EmbeddedBrowserState | null>(null);
  const channelBrowserSlotRef = useRef<HTMLDivElement | null>(null);
  const channelInspectorBodyRef = useRef<HTMLDivElement | null>(null);

  const ownerAgent = useMemo(
    () => (channel.ownerAgentId ? (agents.find((a) => a.id === channel.ownerAgentId) ?? null) : null),
    [agents, channel.ownerAgentId],
  );
  const memberAgents = useMemo(() => {
    const memberSet = new Set(channel.memberAgentIds);
    const list = agents.filter((a) => a.id === channel.ownerAgentId || memberSet.has(a.id));
    if (!channel.ownerAgentId) return list;
    return [...list].sort((a, b) =>
      a.id === channel.ownerAgentId ? -1 : b.id === channel.ownerAgentId ? 1 : 0,
    );
  }, [agents, channel.memberAgentIds, channel.ownerAgentId]);
  const nonMemberAgents = useMemo(() => {
    const memberSet = new Set(channel.memberAgentIds);
    return agents.filter((a) => a.id !== channel.ownerAgentId && !memberSet.has(a.id));
  }, [agents, channel.memberAgentIds, channel.ownerAgentId]);

  const rawCaretMention = useMemo(
    () => (channel.status === "active" ? findAtMentionToken(composerText, composerCursor) : null),
    [channel.status, composerText, composerCursor],
  );
  const activeCaretMention =
    rawCaretMention && dismissedMentionStart === rawCaretMention.tokenStart ? null : rawCaretMention;

  useEffect(() => {
    if (!rawCaretMention) {
      setDismissedMentionStart(null);
      return;
    }
    if (dismissedMentionStart !== null && dismissedMentionStart !== rawCaretMention.tokenStart) {
      setDismissedMentionStart(null);
    }
  }, [rawCaretMention, dismissedMentionStart]);

  const showMentionMenu = channel.status === "active" && (Boolean(activeCaretMention) || mentionPickerOpen);
  const mentionOptions = useMemo(
    () =>
      showMentionMenu ? filterChannelMentionAgents(agents, channel, activeCaretMention?.query ?? "") : [],
    [showMentionMenu, agents, channel, activeCaretMention?.query],
  );
  const showAllMentionOption = useMemo(() => {
    if (!showMentionMenu || memberAgents.length === 0) return false;
    const q = (activeCaretMention?.query ?? "").trim().toLowerCase();
    return !q || "all".includes(q) || "everyone".includes(q) || "semua".includes(q);
  }, [showMentionMenu, memberAgents.length, activeCaretMention?.query]);
  const mentionDropdownCount = mentionOptions.length + (showAllMentionOption ? 1 : 0);

  useEffect(() => {
    setMentionActiveIndex((prev) => {
      if (mentionDropdownCount === 0) return 0;
      return prev >= mentionDropdownCount ? 0 : prev;
    });
  }, [mentionDropdownCount]);

  useEffect(() => {
    if (!showMentionMenu) {
      setMentionActiveIndex(0);
    }
  }, [showMentionMenu]);

  const switcherChannels = useMemo(
    () => (channels && channels.length > 0 ? channels : [channel]),
    [channels, channel],
  );
  const activeProcesses = useMemo(
    () => Object.values(liveActivities).filter((entry) => entry.channelId === channel.id),
    [channel.id, liveActivities],
  );
  const groupedActiveProcesses = useMemo(() => {
    const rank = (stage: ChannelLiveActivityEntry["stage"]) =>
      stage === "tool" ? 0 : stage === "thinking" ? 1 : 2;
    const byAgent = new Map<
      string,
      { primary: ChannelLiveActivityEntry; processIds: string[]; count: number }
    >();
    for (const proc of activeProcesses) {
      const existing = byAgent.get(proc.agentId);
      if (!existing) {
        byAgent.set(proc.agentId, { primary: proc, processIds: [proc.processId], count: 1 });
      } else {
        existing.processIds.push(proc.processId);
        existing.count += 1;
        if (
          rank(proc.stage) < rank(existing.primary.stage) ||
          (rank(proc.stage) === rank(existing.primary.stage) &&
            (proc.updatedAt ?? "") > (existing.primary.updatedAt ?? ""))
        ) {
          existing.primary = proc;
        }
      }
    }
    return [...byAgent.values()];
  }, [activeProcesses]);
  const displayedMessages = useMemo(() => {
    const q = channelSearchQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) => m.content.toLowerCase().includes(q) || m.senderName.toLowerCase().includes(q),
    );
  }, [messages, channelSearchQuery]);
  const directTargetAgent = useMemo(
    () => (targetAgentId ? (agents.find((a) => a.id === targetAgentId) ?? null) : null),
    [agents, targetAgentId],
  );
  const jumpVersion = useRef(0);
  const handleJumpToChannelMessage = useCallback(
    async (messageId: string) => {
      const scrollAndFlash = () => {
        const el = document.getElementById(`ch-msg-${messageId}`);
        if (!el) return false;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        setHighlightedMessageId(messageId);
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = setTimeout(() => setHighlightedMessageId(null), 1800);
        return true;
      };
      const jump = ++jumpVersion.current;
      const version = channelRequest.current;
      const valid = () =>
        jumpVersion.current === jump &&
        channelRequest.current === version &&
        channelIdRef.current === channel.id;
      setChannelSearchQuery("");
      const snapshot = messagesCacheRef.current.get(channel.id) ?? [];
      try {
        const result = await connectChannelHistory(
          messageId,
          snapshot,
          (anchor, before, after) =>
            window.sapbot.readChannelMessageWindow(channel.id, anchor, before, after),
          valid,
        );
        if (!result || !valid()) return;
        if (result.hasEarlier !== undefined) setHasMore(result.hasEarlier);
        if (result.rows.length) {
          suppressNextChannelAutoScrollRef.current = true;
          scrollStateRef.current.pinnedToBottom = false;
          isNearBottomRef.current = false;
          channelScrollSchedulerRef.current?.cancel();
          setMessages((prev) => {
            const next = mergeHistoryPage(result.rows, prev, snapshot);
            messagesCacheRef.current.set(channel.id, next);
            return next;
          });
        }
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (valid()) scrollAndFlash();
          }),
        );
      } catch (err) {
        if (valid()) setSendError(err instanceof Error ? err.message : String(err));
      }
    },
    [channel.id],
  );
  const mentionListId = useId();
  const mentionListOpen = showMentionMenu && mentionDropdownCount > 0;
  const composerMentionSegments = useMemo(
    () => tokenizeMentionSegments(composerText, agents),
    [composerText, agents],
  );
  const hasComposerMention = useMemo(
    () => composerMentionSegments.some((seg) => seg.isMention),
    [composerMentionSegments],
  );

  useEffect(() => {
    if (mentionListOpen) {
      document.getElementById(`${mentionListId}-${mentionActiveIndex}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [mentionListOpen, mentionListId, mentionActiveIndex]);

  // Auto-resize composer textarea on animation frame
  useEffect(() => {
    textareaResizerRef.current?.schedule(composerInputRef.current, 144);
    if (mentionBackdropRef.current && composerInputRef.current) {
      mentionBackdropRef.current.scrollTop = composerInputRef.current.scrollTop;
    }
  }, [composerText]);

  // Dismiss @mention popover on Escape or outside pointerdown
  useEffect(() => {
    if (!showMentionMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (composerBoxRef.current && !composerBoxRef.current.contains(e.target as Node)) {
        setMentionPickerOpen(false);
        if (activeCaretMention) {
          setDismissedMentionStart(activeCaretMention.tokenStart);
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMentionPickerOpen(false);
        if (activeCaretMention) {
          setDismissedMentionStart(activeCaretMention.tokenStart);
        }
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [showMentionMenu, activeCaretMention]);

  // Dismiss compact channel header overflow menu on Escape or outside pointerdown
  useEffect(() => {
    if (!channelMoreMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (channelMoreMenuRef.current && !channelMoreMenuRef.current.contains(e.target as Node)) {
        setChannelMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setChannelMoreMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [channelMoreMenuOpen]);

  // Dismiss header channel switcher on Escape or outside pointerdown
  useEffect(() => {
    if (!channelSwitcherOpen) return;
    channelSwitcherMenuRef.current
      ?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
      ?.focus();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !channelSwitcherRef.current?.contains(target) &&
        !channelSwitcherMenuRef.current?.contains(target)
      ) {
        setChannelSwitcherOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setChannelSwitcherOpen(false);
        channelSwitcherTriggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [channelSwitcherOpen]);

  const channelIdRef = useRef(channel.id);
  channelIdRef.current = channel.id;

  const memberAgentIdsKey = JSON.stringify(
    (memberAgents.length ? memberAgents : agents.slice(0, 1)).map((agent) => agent.id),
  );
  const routineAgentIdsKey = JSON.stringify(channel.memberAgentIds);
  const agentNames = useMemo(() => new Map(agents.map((agent) => [agent.id, agent.name])), [agents]);
  const inspectorTab = panelOpen && openPanelTabs.includes(panelTab) ? panelTab : null;
  const extrasSequence = useRef(0);
  const loadChannelExtras = useCallback(async () => {
    const sequence = ++extrasSequence.current;
    const current = () => sequence === extrasSequence.current && channelIdRef.current === channel.id;
    if (!inspectorTab) return;
    const ids = JSON.parse(memberAgentIdsKey) as string[];
    if (inspectorTab === "berkas") {
      const [files, shared] = await Promise.all([
        Promise.all(
          ids.map(async (agentId) => {
            const entries = await window.sapbot.listFiles(agentId).catch(() => [] as WorkspaceFileEntry[]);
            return entries
              .filter((entry) => !entry.isDirectory)
              .slice(0, 15)
              .map((entry) => ({ agentId, entry }));
          }),
        ),
        ids[0] ? window.sapbot.listFiles(ids[0], sharedSubPath).catch(() => []) : [],
      ]);
      if (!current()) return;
      setChannelFiles(files.flat());
      setSharedFiles(shared);
    } else if (inspectorTab === "memori" || inspectorTab === "pengaturan") {
      const memories = await Promise.all(
        ids.map(async (agentId) => {
          const items = await window.sapbot.listMemories(agentId).catch(() => [] as MemoryItem[]);
          return items.map((item) => ({ agentId, item }));
        }),
      );
      if (current()) setChannelMemories(memories.flat());
    } else if (inspectorTab === "browser") {
      const state = await window.sapbot.browserGetState().catch(() => null);
      if (!current() || !state) return;
      setBrowserState(state);
      setBrowserInfo({ open: state.open, url: state.url, title: state.title });
      if (state.url && state.url !== "about:blank") setBrowserUrlDraft(state.url);
    }
  }, [channel.id, inspectorTab, memberAgentIdsKey, sharedSubPath]);

  const channelRequest = useRef(0);
  const [hasMore, setHasMore] = useState(false);
  const [paging, setPaging] = useState(false);
  const prependHeight = useRef<number | null>(null);
  const suppressNextChannelAutoScrollRef = useRef(false);
  useLayoutEffect(() => {
    const node = scrollContainerRef.current;
    if (node && prependHeight.current !== null) {
      node.scrollTop += node.scrollHeight - prependHeight.current;
      scrollStateRef.current.lastScrollTop = node.scrollTop;
      scrollStateRef.current.lastScrollHeight = node.scrollHeight;
      prependHeight.current = null;
    }
  }, [messages]);
  const loadEarlier = async () => {
    const first = messages[0];
    if (!first || paging) return;
    const version = channelRequest.current;
    setPaging(true);
    try {
      const page = await readEarlierChannelHistory(first.id, (anchor, before, after) =>
        window.sapbot.readChannelMessageWindow(channel.id, anchor, before, after),
      );
      if (version !== channelRequest.current) return;
      setHasMore(page.length === 100);
      if (page.length) {
        suppressNextChannelAutoScrollRef.current = true;
        scrollStateRef.current.pinnedToBottom = false;
        isNearBottomRef.current = false;
        channelScrollSchedulerRef.current?.cancel();
        prependHeight.current = scrollContainerRef.current?.scrollHeight ?? null;
        setMessages((prev) => {
          const next = mergeHistoryPage(page, prev, messages);
          messagesCacheRef.current.set(channel.id, next);
          return next;
        });
      }
    } catch (e) {
      if (version !== channelRequest.current) return;
      setSendError(e instanceof Error ? e.message : String(e));
    } finally {
      setPaging(false);
    }
  };
  const loadMessages = useCallback(
    async (reset = false) => {
      const version = ++channelRequest.current;
      const snapshot = messagesCacheRef.current.get(channel.id) ?? [];
      if (reset) {
        messagesCacheRef.current.delete(channel.id);
        setMessages([]);
        setHasMore(false);
      }
      const targetChannelId = channel.id;
      try {
        const [list, kvList] = await Promise.all([
          window.sapbot.listChannelMessages(targetChannelId, 200),
          window.sapbot.listSharedKv().catch(() => [] as SharedKvItem[]),
        ]);
        if (version !== channelRequest.current || channelIdRef.current !== targetChannelId) return;
        if (reset || !snapshot.length || list.length < 200) setHasMore(list.length === 200);
        setMessages((prev) => {
          const next = mergeHistoryPage(list, prev, snapshot);
          messagesCacheRef.current.set(targetChannelId, next);
          return next;
        });
        setSharedKv(kvList);
        if (!document.hidden) void window.sapbot.markChannelRead?.(targetChannelId).catch(() => {});
        if (loadFailedRef.current) {
          setLoadFailed(false);
          setSendError(null);
        }
      } catch (err) {
        if (version !== channelRequest.current || channelIdRef.current !== targetChannelId) return;
        setLoadFailed(true);
        setSendError(
          err instanceof Error
            ? err.message
            : t("Failed to load channel messages.", "Gagal memuat pesan kanal."),
        );
      }
    },
    [channel.id, t],
  );

  useEffect(() => {
    scrollStateRef.current = createChatAutoScrollState(true);
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    setConfirmDelete(false);
    setConfirmClearHistory(false);
    setConfirmClearHistorySettings(false);
    setConfirmRemoveMemberId(null);
    setConfirmDeleteMemoryId(null);
    setEditChannelOpen(false);
    setSending(false);
    setMessages(messagesCacheRef.current.get(channel.id) ?? []);
    setChannelSearchOpen(false);
    setChannelSearchQuery("");
    setFtsSearchHits([]);
    setPinnedDrawerOpen(false);
    setEditingMessageId(null);
    setEditingMessageDraft("");
    setConfirmDeleteMsgId(null);
    void window.sapbot
      .listPinnedChannelMessages?.(channel.id)
      .then((list) => {
        if (channelIdRef.current === channel.id) setPinnedMessages(list ?? []);
      })
      .catch(() => {});
    setSendError(null);
    setLoadFailed(false);
    setMentionPickerOpen(false);
    setDismissedMentionStart(null);
    setChannelSwitcherOpen(false);
    setInviteOpen(false);
    setSharedSubPath("Shared");
    setReplyTarget(null);
    stagedTextByIdRef.current = {};
    draftStorageRef.current?.flush();
    try {
      const restoredDraft = window.localStorage.getItem(draftStorageKey) ?? "";
      setComposerText(restoredDraft);
      setComposerCursor(restoredDraft.length);
      const rawAtts = window.localStorage.getItem(attachmentDraftKey);
      const data = rawAtts ? JSON.parse(rawAtts) : null;
      const parsedAtts: unknown = data?.expires > Date.now() ? data.items : [];
      if (rawAtts && !(data?.expires > Date.now())) window.localStorage.removeItem(attachmentDraftKey);
      setAttachmentsState(
        Array.isArray(parsedAtts)
          ? parsedAtts.filter((item): item is AttachmentRef =>
              Boolean(item && typeof item === "object" && typeof (item as AttachmentRef).path === "string"),
            )
          : [],
      );
    } catch {
      setComposerText("");
      setComposerCursor(0);
      setAttachmentsState([]);
    }
    setImagePreviews({});
    setReplyTarget(null);
    setCopiedMessageId(null);
    setIsDraggingFiles(false);
    setPreviewChip(null);
    setStreamingDrafts({});
    setChannelFailures({});
    setConfirmCompactChannel(false);
    dragDepthRef.current = 0;
    void loadMessages();
    const pendingDeltas = new Map<
      string,
      { agentId: string; agentName: string; guest?: boolean; text: string }
    >();
    let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null;
    const flushPendingChannelDeltas = () => {
      if (deltaFlushTimer) {
        clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      }
      if (pendingDeltas.size === 0) return;
      const batch = [...pendingDeltas.entries()];
      pendingDeltas.clear();
      setStreamingDrafts((prev) => {
        const next = { ...prev };
        for (const [processId, delta] of batch) {
          const existing = next[processId];
          next[processId] = {
            agentId: delta.agentId,
            agentName: delta.agentName || existing?.agentName || delta.agentId,
            guest: delta.guest ?? existing?.guest,
            text: `${existing?.text ?? ""}${delta.text}`,
          };
        }
        return next;
      });
    };

    const unsub = window.sapbot.onStreamEvent((event) => {
      if (event.type === "channel.upserted" && event.historyChanged && event.channel.id === channel.id) {
        pendingDeltas.clear();
        setStreamingDrafts({});
        void loadMessages(true);
        return;
      }
      if (loadFailedRef.current) {
        const matchesChannel =
          (event.type === "channel.message" && event.message.channelId === channel.id) ||
          (event.type === "channel.agent.status" && event.channelId === channel.id);
        if (matchesChannel) {
          void loadMessages();
        }
      }
      if (event.type === "channel.message" && event.message.channelId === channel.id) {
        if (event.change === "updated") jumpVersion.current++;
        flushPendingChannelDeltas();
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === event.message.id);
          if (idx < 0 && event.change === "updated") return prev;
          const next =
            idx >= 0 ? prev.map((item, i) => (i === idx ? event.message : item)) : [...prev, event.message];
          messagesCacheRef.current.set(channel.id, next);
          return next;
        });
        setPinnedMessages((prev) => reconcileChannelPin(prev, event.message));
        if (
          event.change !== "updated" &&
          !document.hidden &&
          !loadFailedRef.current &&
          event.message.senderType !== "user"
        ) {
          void window.sapbot.markChannelRead?.(channel.id).catch(() => {});
        }
      } else if (event.type === "channel.message.deleted" && event.channelId === channel.id) {
        jumpVersion.current++;
        setMessages((prev) => {
          const next = prev.filter((m) => m.id !== event.messageId);
          messagesCacheRef.current.set(channel.id, next);
          return next;
        });
        setPinnedMessages((prev) => prev.filter((p) => p.id !== event.messageId));
      } else if (event.type === "channel.agent.delta" && event.channelId === channel.id) {
        const existing = pendingDeltas.get(event.processId);
        pendingDeltas.set(event.processId, {
          agentId: event.agentId,
          agentName: event.agentName || existing?.agentName || event.agentId,
          guest: event.guest ?? existing?.guest,
          text: `${existing?.text ?? ""}${event.textDelta}`,
        });
        if (!deltaFlushTimer) {
          deltaFlushTimer = setTimeout(flushPendingChannelDeltas, 40);
        }
      } else if (event.type === "channel.agent.status" && event.channelId === channel.id) {
        if (event.stage === "failed") {
          setChannelFailures((prev) => ({
            ...prev,
            [event.agentId]: {
              agentId: event.agentId,
              agentName: event.agentName || event.agentId,
              lastStage: event.lastStage,
              toolName: event.toolName,
              error: event.error || t("Execution failed", "Eksekusi gagal"),
              updatedAt: event.updatedAt,
            },
          }));
        } else if (event.stage === "queued" || event.stage === "thinking" || event.stage === "completed") {
          setChannelFailures((prev) => {
            if (!(event.agentId in prev)) return prev;
            const next = { ...prev };
            delete next[event.agentId];
            return next;
          });
        }
        if (event.stage === "completed" || event.stage === "failed" || event.stage === "aborted") {
          pendingDeltas.delete(event.processId);
          if (event.stage === "completed" && panelTabRef.current === "berkas") {
            void loadChannelExtrasRef.current();
          }
          flushPendingChannelDeltas();
          setStreamingDrafts((prev) => {
            if (!(event.processId in prev)) return prev;
            const next = { ...prev };
            delete next[event.processId];
            return next;
          });
        }
      }
    });
    let prevConnStatus: string | null = null;
    const unsubConn = window.sapbot.remote?.onConnectionState((conn) => {
      const transitionedToConnected =
        prevConnStatus !== null && prevConnStatus !== "connected" && conn.status === "connected";
      prevConnStatus = conn.status;
      if (conn.status === "connected" && (loadFailedRef.current || transitionedToConnected)) {
        if (transitionedToConnected) {
          pendingDeltas.clear();
          setStreamingDrafts({});
        }
        void loadMessages(transitionedToConnected);
      }
    });
    return () => {
      if (deltaFlushTimer) {
        clearTimeout(deltaFlushTimer);
        deltaFlushTimer = null;
      }
      pendingDeltas.clear();
      unsub();
      unsubConn?.();
    };
  }, [channel.id, loadMessages]);

  useEffect(() => {
    if (!editChannelOpen) {
      setEditNameDraft(channel.name);
      setEditTopicDraft(channel.topic ?? "");
    }
    setSettingsNameDraft(channel.name);
    setSettingsTopicDraft(channel.topic ?? "");
    setSettingsInstructionsDraft(channel.instructions ?? "");
  }, [channel.id, channel.name, channel.topic, channel.instructions, editChannelOpen]);

  useEffect(() => {
    const validIds = new Set(agents.map((a) => a.id));
    setMemoryAgentTarget((prev) => {
      if (prev && validIds.has(prev)) return prev;
      return channel.memberAgentIds[0] ?? agents[0]?.id ?? "";
    });
  }, [channel.id, channel.memberAgentIds, agents]);

  useEffect(() => {
    void loadChannelExtras();
    return () => {
      extrasSequence.current++;
    };
  }, [loadChannelExtras]);

  const lastChannelMsgContent = messages[messages.length - 1]?.content ?? "";
  const streamingDraftLength = useMemo(
    () => Object.values(streamingDrafts).reduce((sum, item) => sum + item.text.length, 0),
    [streamingDrafts],
  );
  const channelScrollSchedulerRef = useRef<ReturnType<typeof createRafScrollScheduler> | null>(null);
  if (!channelScrollSchedulerRef.current) {
    channelScrollSchedulerRef.current = createRafScrollScheduler();
  }
  const snapChannelToBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    markProgrammaticSnap(scrollStateRef.current, {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    });
    isNearBottomRef.current = true;
    el.scrollTop = el.scrollHeight;
    scrollStateRef.current.lastScrollTop = el.scrollTop;
  }, []);

  const scheduleChannelSnapToBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || !scrollStateRef.current.pinnedToBottom) return;
    channelScrollSchedulerRef.current?.schedule(el, (nextTop) => {
      if (!scrollStateRef.current.pinnedToBottom) return;
      markProgrammaticSnap(scrollStateRef.current, {
        scrollTop: nextTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      });
      scrollStateRef.current.lastScrollTop = nextTop;
      isNearBottomRef.current = true;
    });
  }, []);

  const pinAndSnapChannelToBottom = useCallback(() => {
    scrollStateRef.current.pinnedToBottom = true;
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
    snapChannelToBottom();
    scheduleChannelSnapToBottom();
  }, [snapChannelToBottom, scheduleChannelSnapToBottom]);

  useEffect(() => {
    const scheduler = channelScrollSchedulerRef.current;
    return () => scheduler?.cancel();
  }, []);
  useEffect(() => {
    void lastChannelMsgContent;
    void streamingDraftLength;
    if (suppressNextChannelAutoScrollRef.current) {
      suppressNextChannelAutoScrollRef.current = false;
      return;
    }
    if (!scrollStateRef.current.pinnedToBottom) return;
    scheduleChannelSnapToBottom();
  }, [messages.length, lastChannelMsgContent, streamingDraftLength, scheduleChannelSnapToBottom]);

  useEffect(() => {
    const inner = scrollInnerRef.current;
    const scroller = scrollContainerRef.current;
    if ((!inner && !scroller) || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (suppressNextChannelAutoScrollRef.current) {
        suppressNextChannelAutoScrollRef.current = false;
        return;
      }
      if (!scrollStateRef.current.pinnedToBottom) return;
      scheduleChannelSnapToBottom();
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "PageUp" && e.key !== "Home") return;
      const target = e.target as HTMLElement | null;
      if (!target || !scrollContainerRef.current?.contains(target)) return;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      handleUserScrollIntentUp(scrollStateRef.current);
      isNearBottomRef.current = false;
      channelScrollSchedulerRef.current?.cancel();
    };
    window.addEventListener("keydown", onKeyDown);
    if (inner) observer.observe(inner);
    if (scroller) observer.observe(scroller);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      observer.disconnect();
    };
  }, [channel.id, scheduleChannelSnapToBottom]);

  useEffect(() => {
    if (inspectorTab !== "pengaturan") return;
    let cancelled = false;
    const ids = JSON.parse(routineAgentIdsKey) as string[];
    void Promise.all(ids.map((id) => window.sapbot.listRoutines(id).catch(() => []))).then((groups) => {
      if (!cancelled) setChannelRoutineCount(groups.reduce((sum, g) => sum + g.length, 0));
    });
    return () => {
      cancelled = true;
    };
  }, [inspectorTab, routineAgentIdsKey]);

  const openPanel = (tab: ChannelPanelTab) => {
    setOpenPanelTabs((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
    setPanelTab(tab);
  };

  const closePanel = (tab: ChannelPanelTab) => {
    setOpenPanelTabs((prev) => {
      const next = prev.filter((item) => item !== tab);
      if (panelTab === tab) {
        const last = next[next.length - 1];
        if (last) setPanelTab(last);
      }
      return next;
    });
  };

  useEffect(() => {
    const q = channelSearchQuery.trim();
    if (!channelSearchOpen || !q) {
      setFtsSearchHits([]);
      setFtsSearching(false);
      return;
    }
    let cancelled = false;
    setFtsSearching(true);
    const timer = window.setTimeout(() => {
      void window.sapbot
        .searchChannelMessages?.(channel.id, q, 40)
        .then((hits) => {
          if (!cancelled) setFtsSearchHits(hits ?? []);
        })
        .catch(() => {
          if (!cancelled) setFtsSearchHits([]);
        })
        .finally(() => {
          if (!cancelled) setFtsSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [channel.id, channelSearchOpen, channelSearchQuery]);

  const saveChannelField = async (patch: {
    name?: string;
    topic?: string;
    instructions?: string;
    routingMode?: ChannelRoutingMode;
    mirrorToBridge?: boolean;
    keepMemoriesInChannel?: boolean;
    goals?: Channel["goals"];
  }) => {
    try {
      setSendError(null);
      await window.sapbot.updateChannel({ id: channel.id, ...patch });
      await onChannelUpdated();
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to update channel.", "Gagal memperbarui kanal."),
      );
    }
  };

  const handleCompactChannel = async () => {
    setCompacting(true);
    try {
      setSendError(null);
      await window.sapbot.compactChannel(channel.id);
      setConfirmCompactChannel(false);
      await onChannelUpdated();
      await loadMessages();
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : t("Failed to compact channel.", "Gagal meringkas konteks kanal."),
      );
    } finally {
      setCompacting(false);
    }
  };

  const handleStopChannelDispatch = async (processId?: string) => {
    try {
      setSendError(null);
      await window.sapbot.stopChannelDispatch(channel.id, processId);
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to stop active agent.", "Gagal menghentikan agen."),
      );
    }
  };

  const handleInviteMember = useCallback(
    (agentId: string) => {
      if (channel.memberAgentIds.includes(agentId) || channel.ownerAgentId === agentId) return;
      void window.sapbot
        .updateChannel({
          id: channel.id,
          memberAgentIds: [...channel.memberAgentIds, agentId],
        })
        .then(() => onChannelUpdated())
        .catch((err) => {
          setSendError(
            err instanceof Error
              ? err.message
              : t("Failed to add member to channel.", "Gagal menambahkan anggota ke kanal."),
          );
        });
    },
    [channel.id, channel.memberAgentIds, channel.ownerAgentId, onChannelUpdated, t],
  );

  const handlePickChannelAttachments = async () => {
    if (channel.status !== "active" || stagingFiles) return;
    try {
      setSendError(null);
      const picked = await window.sapbot.pickAttachments();
      if (picked.length === 0) return;
      const remaining = Math.max(0, MAX_COMPOSER_ATTACHMENTS - attachments.length);
      if (remaining <= 0) {
        setSendError(
          t(
            `Maximum ${MAX_COMPOSER_ATTACHMENTS} attachments per message.`,
            `Maksimal ${MAX_COMPOSER_ATTACHMENTS} lampiran per pesan.`,
          ),
        );
        return;
      }
      const rejected: string[] = [];
      const accepted: AttachmentRef[] = [];
      for (const att of picked) {
        const blockedExt = isBlockedStageAttachmentName(att.name);
        if (blockedExt) {
          rejected.push(`${att.name} (${blockedExt})`);
          continue;
        }
        if (accepted.length < remaining) {
          accepted.push(att);
        }
      }
      if (accepted.length > 0) {
        setAttachments((prev) => [...prev, ...accepted]);
      }
      if (rejected.length > 0 || picked.length > remaining) {
        const notes: string[] = [];
        if (rejected.length > 0) {
          notes.push(
            t(
              `Blocked active/script file(s): ${rejected.join(", ")}.`,
              `Berkas aktif/skrip ditolak: ${rejected.join(", ")}.`,
            ),
          );
        }
        if (picked.length > remaining) {
          notes.push(
            t(
              `Only ${remaining} more attachment(s) allowed (max ${MAX_COMPOSER_ATTACHMENTS}).`,
              `Maksimal ${MAX_COMPOSER_ATTACHMENTS} lampiran per pesan.`,
            ),
          );
        }
        setSendError(notes.join(" "));
      }
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to pick attachments.", "Gagal memilih lampiran."),
      );
    }
  };

  const handleDropChannelFiles = async (files: File[]) => {
    if (channel.status !== "active" || files.length === 0) return;
    setSendError(null);
    setStagingFiles(true);
    try {
      const remaining = Math.max(0, MAX_COMPOSER_ATTACHMENTS - attachments.length);
      const { staged, previews, errors } = await stageDroppedFiles(files, t, remaining);
      if (Object.keys(previews).length > 0) {
        setImagePreviews((prev) => ({ ...prev, ...previews }));
      }
      if (staged.length > 0) {
        setAttachments((prev) => [...prev, ...staged]);
      }
      if (errors.length > 0) {
        setSendError(errors.join(" "));
      }
    } finally {
      setStagingFiles(false);
    }
  };

  const handleSend = async () => {
    const trimmed = composerText.trim();
    if ((!trimmed && attachments.length === 0) || sending || channel.status !== "active") return;
    setSending(true);
    setSendError(null);
    const text = composerText;
    const pendingAttachments = attachments;
    const pendingReply = replyTarget;
    updateComposerText("");
    setComposerCursor(0);
    setAttachments([]);
    setImagePreviews({});
    stagedTextByIdRef.current = {};
    setReplyTarget(null);
    setMentionPickerOpen(false);
    setDismissedMentionStart(null);
    pinAndSnapChannelToBottom();
    const payload = {
      channelId: channel.id,
      senderType: "user" as const,
      senderId: "user",
      senderName: t("You", "Anda"),
      content: text,
      replyToId: pendingReply?.id ?? null,
      attachmentPaths: pendingAttachments.map((a) => a.path),
      targetAgentId: targetAgentId || undefined,
    };
    try {
      await window.sapbot.sendChannelMessage(payload);
      await loadMessages();
    } catch (err) {
      setRetries((prev) => [...prev, payload]);
      setSendError(
        err instanceof Error
          ? err.message
          : t("Failed to send channel message.", "Gagal mengirim pesan kanal."),
      );
    } finally {
      setSending(false);
    }
  };

  const handleUpdateStatus = async (status: Channel["status"]) => {
    try {
      setSendError(null);
      await window.sapbot.updateChannel({
        id: channel.id,
        status,
      });
      await onChannelUpdated();
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to update status.", "Gagal mengubah status kanal."),
      );
    }
  };

  const handleSaveChannelDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editNameDraft.trim();
    if (!trimmed) {
      setSendError(t("Channel name cannot be empty.", "Nama kanal tidak boleh kosong."));
      return;
    }
    try {
      setSendError(null);
      await window.sapbot.updateChannel({
        id: channel.id,
        name: trimmed,
        topic: editTopicDraft.trim(),
      });
      setEditChannelOpen(false);
      await onChannelUpdated();
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : t("Failed to update channel details.", "Gagal menyimpan detail kanal."),
      );
    }
  };

  const handleClearChannelHistory = async () => {
    try {
      setSendError(null);
      await window.sapbot.clearChannelHistory(channel.id);
      setMessages([]);
      setConfirmClearHistory(false);
      setConfirmClearHistorySettings(false);
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : t("Failed to clear channel history.", "Gagal menghapus riwayat kanal."),
      );
    }
  };

  const handleUpdateBrowserPolicy = async (browserPolicy: Channel["browserPolicy"]) => {
    try {
      setSendError(null);
      await window.sapbot.updateChannel({
        id: channel.id,
        browserPolicy,
      });
      await onChannelUpdated();
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : t("Failed to update browser policy.", "Gagal mengubah kebijakan peramban."),
      );
    }
  };

  const handleAddChannelMemory = async () => {
    const content = memoryDraft.trim();
    const agentId = memoryAgentTarget || channel.memberAgentIds[0] || agents[0]?.id;
    if (!content || !agentId) return;
    try {
      setSendError(null);
      await window.sapbot.createMemory({
        agentId,
        content,
        tags: channel.keepMemoriesInChannel
          ? ["channel-private", `channel:${channel.id}`, channel.name]
          : ["channel", channel.name],
      });
      setMemoryDraft("");
      await loadChannelExtras();
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to save memory.", "Gagal menyimpan memori."),
      );
    }
  };

  const handleDeleteChannelMemory = async (memoryId: string) => {
    try {
      setSendError(null);
      await window.sapbot.deleteMemory(memoryId);
      setChannelMemories((prev) => prev.filter((item) => item.item.id !== memoryId));
      setConfirmDeleteMemoryId(null);
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to delete memory.", "Gagal menghapus memori."),
      );
    }
  };

  const syncChannelBrowserBounds = useCallback(() => {
    const el = channelBrowserSlotRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    void window.sapbot.browserSetBounds(scaleBoundsForZoom(rect, interfaceZoomPercent));
  }, [interfaceZoomPercent]);

  useEffect(() => {
    return window.sapbot.onBrowserState((state) => {
      setBrowserState(state);
      setBrowserInfo({ open: state.open, url: state.url, title: state.title });
      if (state.url && state.url !== "about:blank") {
        setBrowserUrlDraft(state.url);
      }
    });
  }, []);

  useEffect(() => {
    if (isRemote) return;
    const browserVisible =
      !overlayBlocked &&
      panelOpen &&
      openPanelTabs.includes("browser") &&
      panelTab === "browser" &&
      Boolean(browserInfo?.open);
    if (!browserVisible) {
      if (browserInfo?.open) {
        void window.sapbot.browserSetBounds({ x: 0, y: 0, width: 0, height: 0 });
      }
      return;
    }
    const frameId = window.requestAnimationFrame(syncChannelBrowserBounds);
    const observer = new ResizeObserver(syncChannelBrowserBounds);
    if (channelBrowserSlotRef.current) {
      observer.observe(channelBrowserSlotRef.current);
    }
    const scroller = channelInspectorBodyRef.current;
    scroller?.addEventListener("scroll", syncChannelBrowserBounds, { passive: true });
    window.addEventListener("resize", syncChannelBrowserBounds);
    return () => {
      window.cancelAnimationFrame(frameId);
      observer.disconnect();
      scroller?.removeEventListener("scroll", syncChannelBrowserBounds);
      window.removeEventListener("resize", syncChannelBrowserBounds);
      void window.sapbot.browserSetBounds({ x: 0, y: 0, width: 0, height: 0 });
    };
  }, [
    isRemote,
    overlayBlocked,
    panelOpen,
    openPanelTabs,
    panelTab,
    browserInfo?.open,
    syncChannelBrowserBounds,
  ]);

  const handleOpenChannelBrowser = async () => {
    const targetUrl = browserUrlDraft.trim() || "https://example.com";
    try {
      setSendError(null);
      const rect = channelBrowserSlotRef.current?.getBoundingClientRect();
      const bounds =
        rect && rect.width > 0 && rect.height > 0
          ? scaleBoundsForZoom(rect, interfaceZoomPercent)
          : { x: 0, y: 0, width: 0, height: 0 };
      const res = await window.sapbot.browserOpen(targetUrl, bounds);
      setBrowserState(res);
      setBrowserInfo({ open: res.open, url: res.url, title: res.title });
      if (!isRemote) {
        window.requestAnimationFrame(syncChannelBrowserBounds);
      }
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to open browser.", "Gagal membuka peramban."),
      );
    }
  };

  const handleCloseChannelBrowser = async () => {
    try {
      setSendError(null);
      await window.sapbot.browserClose();
      setBrowserInfo((prev) => (prev ? { ...prev, open: false } : null));
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to close browser.", "Gagal menutup peramban."),
      );
    }
  };

  const handleChangeOwner = async (ownerAgentId: string) => {
    try {
      setSendError(null);
      await window.sapbot.updateChannel({
        id: channel.id,
        ownerAgentId: ownerAgentId || null,
      });
      await onChannelUpdated();
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : t("Failed to change task owner.", "Gagal mengganti pemilik tugas."),
      );
    }
  };

  const toggleMember = async (agentId: string) => {
    const exists = channel.memberAgentIds.includes(agentId) || channel.ownerAgentId === agentId;
    const next = exists
      ? channel.memberAgentIds.filter((id) => id !== agentId)
      : [...channel.memberAgentIds, agentId];
    const nextOwner = exists && channel.ownerAgentId === agentId ? (next[0] ?? null) : undefined;
    try {
      setSendError(null);
      await window.sapbot.updateChannel({
        id: channel.id,
        memberAgentIds: next,
        ...(nextOwner !== undefined ? { ownerAgentId: nextOwner } : {}),
      });
      setConfirmRemoveMemberId(null);
      await onChannelUpdated();
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : t("Failed to update channel members.", "Gagal memperbarui anggota kanal."),
      );
    }
  };

  const handleReact = useCallback(
    async (messageId: string, emoji: string) => {
      try {
        const updated = await window.sapbot.reactChannelMessage(messageId, emoji);
        if (updated && updated.channelId === channelIdRef.current) {
          setMessages((prev) => {
            const next = prev.map((m) => (m.id === updated.id ? updated : m));
            messagesCacheRef.current.set(channelIdRef.current, next);
            return next;
          });
        }
      } catch (err) {
        setSendError(
          err instanceof Error
            ? err.message
            : t("Failed to react to message.", "Gagal memberi reaksi pada pesan."),
        );
      }
    },
    [t],
  );

  const handleTogglePinMessage = useCallback(
    async (msg: ChannelMessage) => {
      try {
        setSendError(null);
        const updated = await window.sapbot.toggleChannelMessagePin(msg.id);
        if (updated && updated.channelId === channelIdRef.current) {
          setMessages((prev) => {
            const next = prev.map((m) => (m.id === updated.id ? updated : m));
            messagesCacheRef.current.set(channelIdRef.current, next);
            return next;
          });
          setPinnedMessages((prev) => reconcileChannelPin(prev, updated));
        }
      } catch (err) {
        setSendError(
          err instanceof Error ? err.message : t("Failed to toggle pin.", "Gagal mengubah sematan pesan."),
        );
      }
    },
    [t],
  );

  const handleStartEditMessage = useCallback((msg: ChannelMessage) => {
    setEditingMessageId(msg.id);
    setEditingMessageDraft(msg.content);
  }, []);

  const handleSaveEditMessage = useCallback(async () => {
    if (!editingMessageId) return;
    try {
      setSendError(null);
      const updated = await window.sapbot.editChannelMessage(editingMessageId, editingMessageDraft);
      if (updated) {
        setMessages((prev) => {
          const next = prev.map((m) => (m.id === updated.id ? updated : m));
          messagesCacheRef.current.set(channelIdRef.current, next);
          return next;
        });
      }
      setEditingMessageId(null);
      setEditingMessageDraft("");
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : t("Failed to edit message.", "Gagal mengedit pesan."),
      );
    }
  }, [editingMessageId, editingMessageDraft, t]);

  const handleDeleteSingleMessage = useCallback(
    async (msg: ChannelMessage) => {
      try {
        setSendError(null);
        await window.sapbot.deleteChannelMessage(msg.id);
        setMessages((prev) => {
          const next = prev.filter((m) => m.id !== msg.id);
          messagesCacheRef.current.set(channelIdRef.current, next);
          return next;
        });
        setPinnedMessages((prev) => prev.filter((p) => p.id !== msg.id));
        setConfirmDeleteMsgId(null);
      } catch (err) {
        setSendError(
          err instanceof Error ? err.message : t("Failed to delete message.", "Gagal menghapus pesan."),
        );
      }
    },
    [t],
  );

  const handleRegenerateMessage = useCallback(
    async (msg: ChannelMessage) => {
      try {
        setSendError(null);
        await window.sapbot.regenerateChannelMessage(msg.id);
      } catch (err) {
        setSendError(
          err instanceof Error ? err.message : t("Failed to regenerate reply.", "Gagal mengulang jawaban."),
        );
      }
    },
    [t],
  );

  const handleExportChannelMarkdown = useCallback(async () => {
    if (exportingMd) return;
    setExportingMd(true);
    try {
      setSendError(null);
      const res = await window.sapbot.exportChannelMarkdown(channel.id);
      const blob = new Blob([res.markdown], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.fileName || `channel-${channel.name}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : t("Failed to export channel notes.", "Gagal mengekspor notulen kanal."),
      );
    } finally {
      setExportingMd(false);
    }
  }, [channel.id, channel.name, exportingMd, t]);

  const handlePreviewChannelAttachment = useCallback((att: AttachmentRef) => {
    setPreviewChip({ att });
  }, []);

  const handleOpenChannelExternalLink = useCallback((url: string) => {
    void window.sapbot.openExternalUrl(url).catch((err) => {
      setSendError(err instanceof Error ? err.message : String(err));
    });
  }, []);

  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const memberAgentsRef = useRef(memberAgents);
  memberAgentsRef.current = memberAgents;
  const loadChannelExtrasRef = useRef(loadChannelExtras);
  loadChannelExtrasRef.current = loadChannelExtras;

  const handleOpenChannelWorkspaceFile = useCallback(
    (relPath: string, preferredAgentId?: string, fallbackPaths?: string[]) => {
      const preferred = preferredAgentId
        ? agentsRef.current.find((a) => a.id === preferredAgentId)
        : undefined;
      const candidateAgents = [
        ...(preferred ? [preferred] : []),
        ...memberAgentsRef.current.filter((a) => a.id !== preferred?.id),
        ...(preferred || memberAgentsRef.current.length > 0 || !agentsRef.current[0]
          ? []
          : [agentsRef.current[0]]),
      ];
      if (candidateAgents.length === 0) return;
      const pathTries = [relPath, ...(fallbackPaths ?? [])];
      void (async () => {
        let firstErr: unknown = null;
        let lastErr: unknown = null;
        for (const tryPath of pathTries) {
          for (const candidateAgent of candidateAgents) {
            try {
              const res = await window.sapbot.readFilePreview(candidateAgent.id, tryPath);
              setSendError(null);
              setPreviewChip({
                att: buildPreviewAttachmentFromFilePreview(tryPath, res),
                initialText: res.isBinary ? undefined : res.content,
                initialTruncated: res.truncated,
                displayPath: res.resolvedPath ?? tryPath,
              });
              return;
            } catch (err) {
              if (firstErr === null) firstErr = err;
              lastErr = err;
            }
          }
        }
        setSendError(formatWorkspaceFilePreviewError(relPath, firstErr ?? lastErr, t));
      })();
    },
    [t],
  );

  const handleCopyMessage = useCallback(
    async (msg: ChannelMessage) => {
      if (!msg.content) return;
      try {
        await navigator.clipboard.writeText(msg.content);
        setCopiedMessageId(msg.id);
        window.setTimeout(() => {
          setCopiedMessageId((curr) => (curr === msg.id ? null : curr));
        }, 1600);
      } catch (err) {
        setSendError(
          err instanceof Error ? err.message : t("Failed to copy message.", "Gagal menyalin pesan."),
        );
      }
    },
    [t],
  );

  const handleQuoteMessage = useCallback((msg: ChannelMessage) => {
    const preview = msg.content.replace(/\s+/g, " ").trim().slice(0, 180) || msg.attachments?.[0]?.name || "";
    setReplyTarget({
      id: msg.id,
      senderName: msg.senderName,
      senderType: msg.senderType,
      content: preview,
    });
    requestAnimationFrame(() => composerInputRef.current?.focus());
  }, []);

  const insertMention = (agentName: string) => {
    const { nextText, nextCursorIndex } = insertAtMentionText(
      composerText,
      composerCursor,
      agentName,
      activeCaretMention,
    );
    updateComposerText(nextText);
    setComposerCursor(nextCursorIndex);
    setMentionPickerOpen(false);
    setDismissedMentionStart(null);
    requestAnimationFrame(() => {
      const el = composerInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCursorIndex, nextCursorIndex);
    });
  };

  const channelTabMeta: Record<
    ChannelPanelTab,
    { label: string; icon: React.ComponentType<{ className?: string }> }
  > = {
    anggota: { label: t("Team", "Tim"), icon: Users },
    antrean: { label: t("Queue", "Antrean"), icon: ListChecks },
    berkas: { label: t("Files", "Berkas"), icon: FileText },
    memori: { label: t("Memory", "Memori"), icon: Brain },
    browser: { label: t("Browser", "Peramban"), icon: Globe },
    pengaturan: { label: t("Settings", "Setelan"), icon: Settings2 },
  };

  const channelPlusItems: InspectorPlusMenuItem[] = (
    [
      { id: "browser", label: t("New browser tab", "Tab peramban baru") },
      { id: "berkas", label: t("Channel files", "Berkas kanal") },
      { id: "pengaturan", label: t("Channel settings", "Pengaturan kanal") },
      { id: "anggota", label: t("Members", "Anggota") },
      { id: "antrean", label: t("Queue & owner", "Antrean & pemilik") },
      { id: "memori", label: t("Channel memory", "Memori kanal") },
    ] as const
  ).map((item) => ({
    id: item.id,
    label: item.label,
    icon: channelTabMeta[item.id].icon,
    active: openPanelTabs.includes(item.id) && panelTab === item.id,
    onSelect: () => openPanel(item.id),
  }));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-transparent">
      {/* Main Collaboration Stream */}
      <section
        aria-label={t("Channel stream", "Alur kanal")}
        className="@container relative flex min-h-0 min-w-0 flex-1 flex-col"
        onDragEnter={(e: DragEvent<HTMLElement>) => {
          if (channel.status !== "active" || !Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          dragDepthRef.current += 1;
          setIsDraggingFiles(true);
        }}
        onDragOver={(e: DragEvent<HTMLElement>) => {
          if (channel.status !== "active" || !Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "copy";
          if (!isDraggingFiles) setIsDraggingFiles(true);
        }}
        onDragLeave={(e: DragEvent<HTMLElement>) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          e.preventDefault();
          e.stopPropagation();
          dragDepthRef.current = 0;
          setIsDraggingFiles(false);
        }}
        onDrop={(e: DragEvent<HTMLElement>) => {
          const files = Array.from(e.dataTransfer?.files ?? []);
          if (files.length === 0 && !isDraggingFiles) return;
          e.preventDefault();
          e.stopPropagation();
          dragDepthRef.current = 0;
          setIsDraggingFiles(false);
          if (channel.status === "active" && files.length > 0) {
            void handleDropChannelFiles(files);
          }
        }}
      >
        {isDraggingFiles && channel.status === "active" && (
          <div className="k3-pane pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-emerald-500/80 p-6 text-center shadow-2xl">
            <div className="flex flex-col items-center gap-2">
              <Paperclip className="h-6 w-6 text-emerald-500" />
              <p className="text-sm font-semibold text-[color:var(--k3-text-primary)]">
                {t(
                  `Drop files or images to attach to #${channel.name}`,
                  `Lepaskan berkas atau gambar untuk dilampirkan ke #${channel.name}`,
                )}
              </p>
              <p className="text-xs text-[color:var(--k3-text-secondary)]">
                {t(
                  "Max 9 MB per file · Active scripts/HTML/SVG blocked",
                  "Maks 9 MB per berkas · Skrip aktif/HTML/SVG diblokir",
                )}
              </p>
            </div>
          </div>
        )}
        {/* Channel Header */}
        <header className="app-drag-region relative z-30 flex h-13 shrink-0 items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] px-3 @[760px]:grid @[760px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @[760px]:px-4">
          <div className="hidden min-w-0 items-center gap-1.5 overflow-hidden @[760px]:flex">
            {ownerAgent && (
              <span
                title={t(
                  `Channel Lead: ${ownerAgent.name} (handles messages without @mention)`,
                  `Ketua Kanal: ${ownerAgent.name} (menangani pesan tanpa @sebut)`,
                )}
                className="app-no-drag hidden min-w-0 max-w-[170px] shrink items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10.5px] font-medium text-amber-300 @[840px]:inline-flex"
              >
                <Crown className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">{ownerAgent.name}</span>
              </span>
            )}
            {channel.status !== "active" && (
              <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300 uppercase">
                {channel.status === "paused" ? t("Paused", "Dijeda") : t("Archived", "Diarsipkan")}
              </span>
            )}
            {channel.routingMode && channel.routingMode !== "lead" && (
              <span
                title={
                  channel.routingMode === "round-table"
                    ? t(
                        "Round-Table: agents reply sequentially",
                        "Diskusi Berantai: agen menjawab bergantian",
                      )
                    : t("Broadcast: all members reply in parallel", "Siaran: semua anggota menjawab paralel")
                }
                className="app-no-drag hidden shrink-0 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 @[920px]:inline-flex"
              >
                {channel.routingMode === "round-table"
                  ? t("Round-Table", "Berantai")
                  : t("Broadcast", "Siaran")}
              </span>
            )}
          </div>

          <div
            ref={channelSwitcherRef}
            className="app-no-drag flex min-w-0 max-w-full shrink items-center justify-start @[760px]:justify-center"
          >
            <button
              ref={channelSwitcherTriggerRef}
              type="button"
              onClick={() => setChannelSwitcherOpen((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={channelSwitcherOpen}
              aria-label={t("Switch collaboration channel", "Pindah kanal kolaborasi")}
              title={t("Switch channel", "Ganti kanal")}
              className="k3-cta-secondary sapbot-press inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full px-2.5 py-1 transition @[560px]:px-3"
            >
              <ChannelLogo
                channelId={channel.id}
                channelName={channel.name}
                active
                size={20}
                memberColors={memberAgents.map((a) => a.chatColor || ACCENT_HEX[a.accent] || "#71717A")}
              />
              <span className="min-w-0 truncate text-[13px] font-semibold text-[color:var(--k3-text-primary)]">
                #{channel.name}
              </span>
              <span className="hidden shrink-0 text-[11px] text-[color:var(--k3-text-secondary)] @[580px]:inline">
                · {t(`${memberAgents.length} agents`, `${memberAgents.length} agen`)}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-secondary)] transition-transform ${
                  channelSwitcherOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          </div>

          {channelSwitcherOpen && (
            <div
              ref={channelSwitcherMenuRef}
              role="listbox"
              aria-label={t("Available channels", "Daftar kanal")}
              onKeyDown={(event) => {
                const options = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'),
                );
                const current = options.indexOf(document.activeElement as HTMLButtonElement);
                const next =
                  event.key === "ArrowDown"
                    ? (current + 1) % options.length
                    : event.key === "ArrowUp"
                      ? (current - 1 + options.length) % options.length
                      : -1;
                if (options[next]) {
                  event.preventDefault();
                  options[next].focus();
                }
              }}
              className="k3-elevated app-no-drag absolute top-full left-1/2 z-50 mt-2 w-72 max-w-[calc(100%-1.5rem)] -translate-x-1/2 overflow-hidden rounded-2xl p-1.5 shadow-2xl"
            >
              <div className="px-2.5 py-1 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-secondary)] uppercase">
                {t("Switch Channel", "Pilih Kanal")}
              </div>
              <div className="max-h-64 divide-y divide-[color:var(--k3-border-subtle)] overflow-y-auto">
                {switcherChannels.map((ch) => {
                  const isCurrent = ch.id === channel.id;
                  const chOwner = ch.ownerAgentId ? agents.find((a) => a.id === ch.ownerAgentId) : null;
                  const chMembers = agents.filter(
                    (a) => a.id === ch.ownerAgentId || ch.memberAgentIds.includes(a.id),
                  );
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      role="option"
                      aria-selected={isCurrent}
                      onClick={() => {
                        setChannelSwitcherOpen(false);
                        if (isCurrent) {
                          channelSwitcherTriggerRef.current?.focus();
                        } else {
                          onSelectChannel?.(ch.id);
                        }
                      }}
                      className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                        isCurrent ? "sapbot-active-row" : "k3-row-hover"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <ChannelLogo
                          channelId={ch.id}
                          channelName={ch.name}
                          active={isCurrent}
                          size={18}
                          memberColors={chMembers.map(
                            (a) => a.chatColor || ACCENT_HEX[a.accent] || "#71717A",
                          )}
                        />
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-[color:var(--k3-text-primary)]">
                            #{ch.name}
                          </div>
                          <div className="truncate text-[10.5px] text-[color:var(--k3-text-secondary)]">
                            {chOwner
                              ? t(`Lead: ${chOwner.name}`, `Ketua: ${chOwner.name}`)
                              : ch.topic || t(`${chMembers.length} agents`, `${chMembers.length} agen`)}
                          </div>
                        </div>
                      </div>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {ch.status !== "active" && (
                          <span className="text-[10.5px] text-[color:var(--k3-text-secondary)]">
                            {ch.status === "paused" ? t("Paused", "Dijeda") : t("Archived", "Diarsipkan")}
                          </span>
                        )}
                        {!isCurrent && unreadChannelIds?.has(ch.id) && (
                          <span className="h-2 w-2 rounded-full bg-sky-400">
                            <span className="sr-only">{t("Unread", "Belum dibaca")}</span>
                          </span>
                        )}
                        {isCurrent && <Check className="h-3.5 w-3.5 text-[#14C16F]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="app-no-drag flex shrink-0 items-center justify-end gap-1.5">
            {onToggleCanvas ? (
              <button
                type="button"
                onClick={onToggleCanvas}
                aria-pressed={canvasOpen}
                title={t("Channel Canvas Artifacts", "Kanvas Artifak Kanal")}
                aria-label={t("Channel Canvas Artifacts", "Kanvas Artifak Kanal")}
                className={`relative rounded-full border p-1.5 transition ${
                  canvasOpen ? "sapbot-active-chip" : "k3-cta-secondary"
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                {canvasArtifactCount > 0 ? (
                  <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[var(--sapbot-accent)] px-0.5 font-mono text-[9px] font-bold text-[color:var(--sapbot-on-accent)]">
                    {canvasArtifactCount}
                  </span>
                ) : null}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void handleOpenChannelDiff()}
              title={t("Inspect Worktree Visual Diff", "Lihat Visual Diff Worktree")}
              aria-label={t("Inspect Worktree Visual Diff", "Lihat Visual Diff Worktree")}
              className="k3-cta-secondary hidden rounded-full p-1.5 @[640px]:inline-flex"
            >
              <GitCompare className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPinnedDrawerOpen((v) => !v)}
              title={t("Pinned channel decisions", "Pesan disematkan di kanal")}
              aria-label={t("Pinned channel decisions", "Pesan disematkan di kanal")}
              aria-pressed={pinnedDrawerOpen}
              className={`relative rounded-full border p-1.5 transition ${
                pinnedDrawerOpen ? "sapbot-active-chip" : "k3-cta-secondary"
              }`}
            >
              <Pin className="h-3.5 w-3.5" />
              {pinnedMessages.length > 0 ? (
                <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-amber-500 px-0.5 font-mono text-[9px] font-bold text-black">
                  {pinnedMessages.length}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              disabled={exportingMd}
              onClick={() => void handleExportChannelMarkdown()}
              title={t("Export channel notes (.md)", "Ekspor notulen kanal (.md)")}
              aria-label={t("Export channel notes (.md)", "Ekspor notulen kanal (.md)")}
              className="k3-cta-secondary hidden rounded-full p-1.5 disabled:opacity-50 @[640px]:inline-flex"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setChannelSearchOpen((v) => {
                  if (v) setChannelSearchQuery("");
                  return !v;
                });
              }}
              title={t("Search messages in channel", "Cari pesan di kanal")}
              aria-label={t("Search messages in channel", "Cari pesan di kanal")}
              aria-pressed={channelSearchOpen}
              className={`rounded-full border p-1.5 transition ${
                channelSearchOpen || channelSearchQuery ? "sapbot-active-chip" : "k3-cta-secondary"
              }`}
            >
              <Search className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setEditChannelOpen((v) => !v)}
              title={t("Edit channel name & topic", "Edit nama & topik kanal")}
              aria-label={t("Edit channel name & topic", "Edit nama & topik kanal")}
              aria-expanded={editChannelOpen}
              className="k3-cta-secondary hidden rounded-full p-1.5 @[640px]:inline-flex"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            {confirmClearHistory ? (
              <div className="flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-950/50 px-2 py-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => void handleClearChannelHistory()}
                  className="font-semibold text-rose-300 hover:text-rose-200"
                >
                  {t("Clear?", "Hapus?")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearHistory(false)}
                  aria-label={t("Cancel clear history", "Batal bersihkan riwayat")}
                  className="text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearHistory(true)}
                title={t("Clear channel history", "Bersihkan riwayat kanal")}
                aria-label={t("Clear channel history", "Bersihkan riwayat kanal")}
                className="k3-cta-secondary hidden rounded-full p-1.5 text-[color:var(--k3-text-secondary)] hover:border-rose-400 hover:text-rose-400 @[640px]:inline-flex"
              >
                <Eraser className="h-3.5 w-3.5" />
              </button>
            )}
            <div ref={channelMoreMenuRef} className="relative @[640px]:hidden">
              <button
                type="button"
                onClick={() => setChannelMoreMenuOpen((v) => !v)}
                aria-expanded={channelMoreMenuOpen}
                aria-label={t("More channel actions", "Tindakan kanal lainnya")}
                title={t("More channel actions", "Tindakan kanal lainnya")}
                className={`rounded-full border p-1.5 transition ${
                  channelMoreMenuOpen ? "sapbot-active-chip" : "k3-cta-secondary"
                }`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
              {channelMoreMenuOpen && (
                <div className="k3-elevated absolute right-0 top-full z-50 mt-2 w-48 rounded-xl p-1 text-xs shadow-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setChannelMoreMenuOpen(false);
                      void handleOpenChannelDiff();
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                  >
                    <GitCompare className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                    <span>{t("Worktree Visual Diff", "Visual Diff Worktree")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChannelMoreMenuOpen(false);
                      void handleExportChannelMarkdown();
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                  >
                    <Download className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                    <span>{t("Export notes (.md)", "Ekspor notulen (.md)")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChannelMoreMenuOpen(false);
                      setEditChannelOpen((v) => !v);
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[color:var(--k3-text-primary)]"
                  >
                    <Pencil className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                    <span>{t("Edit channel", "Edit kanal")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChannelMoreMenuOpen(false);
                      setConfirmClearHistory(true);
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-rose-400"
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    <span>{t("Clear history", "Bersihkan riwayat")}</span>
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => togglePanelOpen((v) => !v)}
              aria-pressed={panelOpen}
              aria-label={t("Toggle Inspector", "Buka/tutup Inspektor")}
              title={t("Inspector", "Inspektor")}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium transition @[460px]:px-3 ${
                panelOpen ? "sapbot-active-chip" : "k3-cta-secondary"
              }`}
            >
              <PanelRight className="h-3.5 w-3.5 @[460px]:hidden" />
              <span className="hidden @[460px]:inline">{t("Inspector", "Inspektor")}</span>
            </button>
          </div>
        </header>

        {pinnedDrawerOpen && (
          <div className="border-b border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-4 py-2.5 text-xs">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-amber-300">
                <Pin className="h-3.5 w-3.5" />
                {t(
                  `Pinned Decisions (${pinnedMessages.length}) — always included in AI context`,
                  `Keputusan Disematkan (${pinnedMessages.length}) — selalu terbaca konteks AI`,
                )}
              </span>
              <button
                type="button"
                onClick={() => setPinnedDrawerOpen(false)}
                aria-label={t("Close pinned messages", "Tutup pesan disematkan")}
                className="k3-row-hover rounded p-0.5 text-[color:var(--k3-text-secondary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {pinnedMessages.length === 0 ? (
              <p className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                {t(
                  "No pinned messages yet. Hover any message and click Pin to preserve important decisions.",
                  "Belum ada pesan disematkan. Arahkan kursor ke pesan lalu klik Sematkan untuk menyimpan keputusan penting.",
                )}
              </p>
            ) : (
              <div className="max-h-40 space-y-1.5 overflow-y-auto">
                {pinnedMessages.map((pm) => (
                  <div
                    key={pm.id}
                    className="k3-surface flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => void handleJumpToChannelMessage(pm.id)}
                      className="min-w-0 flex-1 text-left hover:opacity-90"
                    >
                      <span className="font-semibold text-[color:var(--k3-text-primary)]">
                        {pm.senderName}:{" "}
                      </span>
                      <span className="line-clamp-1 text-[color:var(--k3-text-secondary)]">{pm.content}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTogglePinMessage(pm)}
                      title={t("Unpin", "Lepas sematan")}
                      className="shrink-0 rounded p-1 text-[color:var(--k3-text-tertiary)] hover:text-amber-300"
                    >
                      <PinOff className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {channelSearchOpen && (
          <div className="border-b border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] text-xs">
            <div className="flex items-center gap-2 px-4 py-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-secondary)]" />
              <input
                type="search"
                value={channelSearchQuery}
                onChange={(e) => setChannelSearchQuery(e.target.value)}
                aria-label={t("Search messages in channel", "Cari pesan di kanal")}
                placeholder={t(
                  `Search full history in #${channel.name} (FTS5)...`,
                  `Cari seluruh riwayat #${channel.name} (FTS5)...`,
                )}
                className="min-w-0 flex-1 bg-transparent text-xs text-[color:var(--k3-text-primary)] placeholder:text-[color:var(--k3-text-tertiary)] focus:outline-none"
              />
              {ftsSearching ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[color:var(--k3-text-secondary)]" />
              ) : channelSearchQuery.trim() ? (
                <span className="shrink-0 font-mono text-[10.5px] text-[color:var(--k3-text-tertiary)]">
                  {ftsSearchHits.length} {t("matches", "hasil")}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setChannelSearchQuery("");
                  setFtsSearchHits([]);
                  setChannelSearchOpen(false);
                }}
                aria-label={t("Close channel search", "Tutup pencarian kanal")}
                className="k3-row-hover shrink-0 rounded p-1 text-[color:var(--k3-text-secondary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {channelSearchQuery.trim() && ftsSearchHits.length > 0 && (
              <div className="max-h-44 divide-y divide-[color:var(--k3-border-subtle)] overflow-y-auto border-t border-[color:var(--k3-border-subtle)] px-3 py-1">
                {ftsSearchHits.slice(0, 15).map((hit) => (
                  <button
                    key={hit.messageId}
                    type="button"
                    onClick={() => void handleJumpToChannelMessage(hit.messageId)}
                    className="k3-row-hover flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="font-semibold text-[color:var(--k3-text-primary)]">
                        {hit.senderName}
                        {hit.pinned ? " 📌" : ""}
                      </span>
                      <span className="font-mono text-[10px] text-[color:var(--k3-text-tertiary)]">
                        {new Date(hit.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="line-clamp-1 text-[11px] text-[color:var(--k3-text-secondary)]">
                      {hit.snippet}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {editChannelOpen && (
          <form
            onSubmit={(e) => void handleSaveChannelDetails(e)}
            className="flex flex-wrap items-center gap-2 border-b border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-5 py-2.5 text-xs"
          >
            <input
              type="text"
              value={editNameDraft}
              onChange={(e) => setEditNameDraft(e.target.value)}
              aria-label={t("Channel name", "Nama kanal")}
              placeholder={t("Channel name", "Nama kanal")}
              className="k3-input w-44 rounded-lg px-2.5 py-1 focus:outline-none"
            />
            <input
              type="text"
              value={editTopicDraft}
              onChange={(e) => setEditTopicDraft(e.target.value)}
              aria-label={t("Channel topic", "Topik kanal")}
              placeholder={t("Channel topic or brief...", "Topik atau ringkasan kanal...")}
              className="k3-input min-w-52 flex-1 rounded-lg px-2.5 py-1 focus:outline-none"
            />
            <button
              type="submit"
              className="sapbot-linear-cta inline-flex items-center gap-1 rounded-lg px-3 py-1 font-semibold"
            >
              <Check className="h-3.5 w-3.5" />
              {t("Save", "Simpan")}
            </button>
            <button
              type="button"
              onClick={() => setEditChannelOpen(false)}
              className="k3-cta-secondary rounded-lg px-2.5 py-1"
            >
              {t("Cancel", "Batal")}
            </button>
          </form>
        )}

        {retries.length > 0 && (
          <div className="mx-5 mt-2 space-y-1.5">
            {retries.map((item, index) => (
              <div
                key={`${(item.content ?? "").slice(0, 24)}-${index}`}
                role="alert"
                className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-950/25 px-3 py-1.5 text-xs text-rose-200"
              >
                <span className="min-w-0 flex-1 truncate">
                  <strong className="font-semibold">{t("Send failed", "Gagal terkirim")}</strong> ·{" "}
                  {item.content || item.attachmentPaths?.[0]}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={sending}
                    onClick={async () => {
                      setSending(true);
                      try {
                        await window.sapbot.sendChannelMessage(item);
                        setRetries((prev) => prev.filter((x) => x !== item));
                        setSendError(null);
                        await loadMessages();
                      } catch (e) {
                        setSendError(e instanceof Error ? e.message : String(e));
                      } finally {
                        setSending(false);
                      }
                    }}
                    className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-rose-100 transition hover:bg-rose-500/35 disabled:opacity-50"
                  >
                    {t("Retry", "Coba lagi")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRetries((prev) => prev.filter((x) => x !== item))}
                    className="k3-cta-secondary rounded-lg px-2 py-0.5 text-[11px] transition"
                  >
                    {t("Dismiss", "Tutup")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {sendError && (
          <div
            role="alert"
            className="mx-5 mt-2 flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/35 px-3 py-1.5 text-xs text-rose-200"
          >
            <span className="min-w-0 flex-1 break-words">{sendError}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              {loadFailed ? (
                <button
                  type="button"
                  onClick={() => void loadMessages()}
                  className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/35"
                >
                  {t("Retry", "Muat ulang")}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setSendError(null);
                  setLoadFailed(false);
                }}
                className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
                aria-label={t("Dismiss error", "Tutup error")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Messages Canvas */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <section
            ref={scrollContainerRef}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need to focus the history to page through it.
            tabIndex={0}
            aria-label={t("Conversation history", "Riwayat percakapan")}
            onWheel={(e) => {
              const el = e.currentTarget;
              const res = handleUserWheelUp(scrollStateRef.current, e.deltaY, {
                scrollTop: el.scrollTop,
                scrollHeight: el.scrollHeight,
                clientHeight: el.clientHeight,
              });
              if (res.unpinned) {
                isNearBottomRef.current = false;
                channelScrollSchedulerRef.current?.cancel();
              }
            }}
            onTouchStart={(e) => {
              touchStartYRef.current = e.touches[0]?.clientY ?? null;
            }}
            onTouchMove={(e) => {
              const prevY = touchStartYRef.current;
              const nextY = e.touches[0]?.clientY ?? null;
              touchStartYRef.current = nextY;
              if (prevY !== null && nextY !== null && nextY > prevY + 2) {
                handleUserScrollIntentUp(scrollStateRef.current);
                isNearBottomRef.current = false;
                channelScrollSchedulerRef.current?.cancel();
              }
            }}
            onScroll={() => {
              const el = scrollContainerRef.current;
              if (!el) return;
              const update = handleScrollUpdate(scrollStateRef.current, {
                scrollTop: el.scrollTop,
                scrollHeight: el.scrollHeight,
                clientHeight: el.clientHeight,
              });
              isNearBottomRef.current = update.pinnedToBottom;
              if (update.shouldCancelScheduled) {
                channelScrollSchedulerRef.current?.cancel();
              } else if (update.shouldSnapToBottom) {
                scheduleChannelSnapToBottom();
              }
              setShowScrollBottom(update.showScrollToBottom && messages.length > 0);
            }}
            style={{ overflowAnchor: "none" }}
            className="flex-1 overflow-x-hidden overflow-y-auto px-5 pt-6 pb-10 focus:outline-none"
          >
            <div ref={scrollInnerRef} className="min-w-0 space-y-5">
              {hasMore && (
                <div className="flex justify-center pb-1">
                  <button
                    className="k3-cta-secondary rounded-full px-3.5 py-1 text-[11px] font-medium transition disabled:opacity-50"
                    type="button"
                    disabled={paging}
                    onClick={() => void loadEarlier()}
                  >
                    {paging
                      ? t("Loading earlier messages...", "Memuat pesan sebelumnya...")
                      : t("Load earlier messages", "Muat pesan sebelumnya")}
                  </button>
                </div>
              )}
              {loadFailed && messages.length === 0 ? (
                <div className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-6 text-center text-xs">
                  <p className="font-semibold text-[var(--k3-text-primary)]">
                    {t(
                      "Could not load channel messages right now.",
                      "Belum bisa memuat pesan kanal saat ini.",
                    )}
                  </p>
                  <p className="text-[11px] text-rose-200/75">{sendError}</p>
                  <button
                    type="button"
                    onClick={() => void loadMessages()}
                    className="k3-cta-primary inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t("Retry loading messages", "Coba muat ulang pesan")}</span>
                  </button>
                </div>
              ) : null}
              <ChannelMessagesStream
                messages={displayedMessages}
                agents={agents}
                ownerAgentId={channel.ownerAgentId}
                memberAgentIds={channel.memberAgentIds}
                onInviteMember={handleInviteMember}
                compactedSummary={channel.compactedSummary}
                channelName={channel.name}
                hasActiveProcesses={activeProcesses.length > 0 || streamingDraftLength > 0 || loadFailed}
                highlightedMessageId={highlightedMessageId}
                onJumpToMessage={(id) => void handleJumpToChannelMessage(id)}
                copiedMessageId={copiedMessageId}
                editingMessageId={editingMessageId}
                editingMessageDraft={editingMessageDraft}
                onChangeEditDraft={setEditingMessageDraft}
                onSaveEdit={handleSaveEditMessage}
                onCancelEdit={() => {
                  setEditingMessageId(null);
                  setEditingMessageDraft("");
                }}
                onStartEdit={handleStartEditMessage}
                onTogglePin={handleTogglePinMessage}
                onRegenerate={handleRegenerateMessage}
                onDeleteMessage={handleDeleteSingleMessage}
                confirmDeleteMsgId={confirmDeleteMsgId}
                onConfirmDeleteMsgId={setConfirmDeleteMsgId}
                onReact={handleReact}
                onCopy={handleCopyMessage}
                onQuote={handleQuoteMessage}
                onPreviewAttachment={handlePreviewChannelAttachment}
                onOpenExternalLink={handleOpenChannelExternalLink}
                onOpenWorkspaceFile={handleOpenChannelWorkspaceFile}
                onGenerativeUiAction={(summary, payload) => {
                  const content = `${summary}\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``;
                  void window.sapbot
                    .sendChannelMessage({
                      channelId: channel.id,
                      senderType: "user",
                      senderId: "user",
                      senderName: t("You", "Anda"),
                      content,
                      attachmentPaths: [],
                    })
                    .then(() => loadMessages())
                    .catch((err) => {
                      setSendError(err instanceof Error ? err.message : String(err));
                    });
                }}
                t={t}
              />
              {Object.entries(streamingDrafts).map(([processId, draft]) => {
                if (!draft.text.trim()) return null;
                const draftAgent = agents.find((a) => a.id === draft.agentId);
                const draftColor = draftAgent
                  ? resolveAgentAccentColor(draftAgent.accent, draftAgent.chatColor)
                  : "#71717A";
                return (
                  <div key={processId} className="mx-auto mt-6 max-w-3xl">
                    <div className="mb-1.5 flex items-center gap-2">
                      {draftAgent ? (
                        <BotAvatar
                          accent={draftAgent.accent}
                          shape={draftAgent.avatarShape}
                          color={draftAgent.chatColor}
                          size={20}
                          running
                        />
                      ) : (
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                      )}
                      <span style={{ color: draftColor }} className="text-xs font-semibold">
                        {draft.agentName}
                      </span>
                      {draft.guest ? (
                        <span className="inline-flex items-center rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-sky-300">
                          {t("Guest", "Tamu")}
                        </span>
                      ) : null}
                      <span className="inline-flex items-center gap-1 text-[10.5px] text-emerald-300">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                        {t("Streaming...", "Mengetik...")}
                      </span>
                    </div>
                    <div className="k3-surface w-fit max-w-[min(100%,42rem)] min-w-0 overflow-hidden rounded-[18px] rounded-bl-[4px] px-4 py-3 text-[14.5px] leading-relaxed text-[color:var(--k3-text-primary)]">
                      <MarkdownBody
                        content={draft.text}
                        isStreaming
                        mentionAgents={agents}
                        onOpenExternalLink={handleOpenChannelExternalLink}
                        onOpenWorkspaceFile={(rel) => handleOpenChannelWorkspaceFile(rel, draft.agentId)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {showScrollBottom && (
            <button
              type="button"
              onClick={() => {
                pinAndSnapChannelToBottom();
              }}
              aria-label={t("Scroll to latest messages", "Gulir ke pesan terbaru")}
              className="k3-elevated sapbot-press absolute bottom-3 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[color:var(--k3-text-primary)] shadow-lg"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              <span>{t("Latest messages", "Pesan terbaru")}</span>
            </button>
          )}
        </div>

        {groupedActiveProcesses.length > 0 && (
          <div
            role="status"
            aria-live="polite"
            className="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-2 px-5 pt-1"
          >
            {groupedActiveProcesses.map(({ primary: proc, processIds, count }) => {
              const ag = agents.find((a) => a.id === proc.agentId);
              const compactTool = formatCompactToolLabel(proc.toolName, 32);
              const stageLabel =
                proc.stage === "queued"
                  ? t("Queued", "Antre")
                  : proc.stage === "tool"
                    ? compactTool
                      ? t(`Tool: ${compactTool}`, `Alat: ${compactTool}`)
                      : t("Running tool...", "Menjalankan alat...")
                    : t("Thinking...", "Berpikir...");
              return (
                <div
                  key={proc.agentId}
                  title={proc.toolName || stageLabel}
                  className="k3-surface inline-flex max-w-[270px] min-w-0 items-center gap-2 overflow-hidden rounded-full px-3 py-1 text-xs text-[color:var(--k3-text-primary)] shadow-sm"
                >
                  {ag ? (
                    <BotAvatar
                      accent={ag.accent}
                      shape={ag.avatarShape}
                      color={ag.chatColor}
                      size={16}
                      running={proc.stage !== "queued"}
                    />
                  ) : (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400" />
                  )}
                  <span className="max-w-[110px] shrink-0 truncate font-semibold">{proc.agentName}</span>
                  {count > 1 ? (
                    <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[color:var(--k3-text-secondary)]">
                      ×{count}
                    </span>
                  ) : null}
                  <span
                    className={`inline-flex min-w-0 items-center gap-1 text-[11px] ${
                      proc.stage === "queued"
                        ? "text-[color:var(--k3-text-secondary)]"
                        : proc.stage === "tool"
                          ? "text-amber-300"
                          : "text-emerald-300"
                    }`}
                  >
                    {proc.stage === "queued" ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[color:var(--k3-text-tertiary)]" />
                    ) : (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    )}
                    <span className="min-w-0 truncate">{stageLabel}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      for (const pid of processIds) {
                        void handleStopChannelDispatch(pid);
                      }
                    }}
                    title={t(`Stop ${proc.agentName}`, `Hentikan ${proc.agentName}`)}
                    aria-label={t(`Stop ${proc.agentName}`, `Hentikan ${proc.agentName}`)}
                    className="ml-0.5 shrink-0 rounded-full p-0.5 text-[color:var(--k3-text-tertiary)] hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                  </button>
                </div>
              );
            })}
            {activeProcesses.length > 1 ? (
              <button
                type="button"
                onClick={() => void handleStopChannelDispatch()}
                className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-950/40 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-900/60"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                {t("Stop all", "Hentikan semua")}
              </button>
            ) : null}
          </div>
        )}

        {Object.values(channelFailures).length > 0 && (
          <div role="alert" className="mx-auto flex w-full max-w-3xl flex-col gap-1.5 px-5 pt-1.5">
            {Object.values(channelFailures).map((fail) => (
              <div
                key={fail.agentId}
                className="flex items-start justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-rose-300">{fail.agentName}</span>
                  {fail.lastStage ? (
                    <span
                      title={fail.toolName || fail.lastStage}
                      className="ml-1.5 font-mono text-[10.5px] text-rose-300/80"
                    >
                      ({fail.lastStage}
                      {fail.toolName ? `:${formatCompactToolLabel(fail.toolName, 28)}` : ""})
                    </span>
                  ) : null}
                  <span className="ml-1.5 break-words">{fail.error}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {channel.status === "active" && (
                    <button
                      type="button"
                      onClick={() => {
                        const slug = fail.agentName.replace(/\s+/g, "");
                        setChannelFailures((prev) => {
                          const next = { ...prev };
                          delete next[fail.agentId];
                          return next;
                        });
                        void window.sapbot
                          .sendChannelMessage({
                            channelId: channel.id,
                            senderType: "user",
                            senderId: "user",
                            senderName: t("You", "Anda"),
                            content: t(
                              `@${slug} please retry and continue your last interrupted step.`,
                              `@${slug} silakan coba lagi dan lanjutkan langkah terakhir yang terhenti.`,
                            ),
                            attachmentPaths: [],
                            targetAgentId: fail.agentId,
                          })
                          .then(() => loadMessages())
                          .catch((err) => {
                            setSendError(
                              err instanceof Error
                                ? err.message
                                : t("Failed to retry agent.", "Gagal memicu ulang agen."),
                            );
                          });
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>{t("Retry", "Coba Lagi")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setChannelFailures((prev) => {
                        const next = { ...prev };
                        delete next[fail.agentId];
                        return next;
                      })
                    }
                    aria-label={t(`Dismiss error for ${fail.agentName}`, `Tutup error ${fail.agentName}`)}
                    className="shrink-0 rounded p-0.5 text-rose-300/80 hover:bg-rose-500/20 hover:text-rose-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {(() => {
          const channelInteractions = pendingInteractions.filter(
            (item) => item.status === "pending" && item.channelId === channel.id,
          );
          if (channelInteractions.length === 0) return null;
          return (
            <div className="mx-auto w-full max-w-3xl px-5 pt-2">
              <InteractionCards
                interactions={channelInteractions}
                onResolved={(interactionId) => onResolveInteraction?.(interactionId)}
              />
            </div>
          );
        })()}

        {/* Paper MK-0 Minimal Capsule Composer + Floating Mention Popover */}
        <div className="px-5 pt-2 pb-4">
          <div ref={composerBoxRef} className="relative mx-auto max-w-3xl">
            {mentionListOpen && (
              <div
                id={mentionListId}
                role="listbox"
                aria-label={t("Mention or summon agent", "Sebut atau panggil agen")}
                className="k3-elevated absolute bottom-full left-0 z-40 mb-2.5 w-80 overflow-hidden rounded-2xl p-1.5 shadow-2xl"
              >
                <div className="flex items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] px-2.5 py-1.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-secondary)] uppercase">
                  <span className="truncate">{t("Summon agent (@)", "Panggil agen (@)")}</span>
                  <span className="shrink-0 font-mono text-[9.5px] text-[color:var(--k3-text-tertiary)]">
                    {t("↑↓ Navigate • ↵ Select", "↑↓ Pilih • ↵")}
                  </span>
                </div>
                <div className="max-h-60 divide-y divide-[color:var(--k3-border-subtle)] overflow-y-auto">
                  {showAllMentionOption && (
                    <button
                      key="__all__"
                      id={`${mentionListId}-0`}
                      type="button"
                      role="option"
                      aria-selected={mentionActiveIndex === 0}
                      onMouseEnter={() => setMentionActiveIndex(0)}
                      onClick={() => insertMention("all")}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                        mentionActiveIndex === 0 ? "sapbot-active-row" : "k3-row-hover"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-sky-500/20 text-sky-300">
                          <Users className="h-3 w-3" />
                        </span>
                        <span className="truncate font-semibold text-sky-300">@all</span>
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-sky-300">
                          {t("Everyone", "Semua")}
                        </span>
                      </span>
                      <span className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t(`${memberAgents.length} members`, `${memberAgents.length} anggota`)}
                      </span>
                    </button>
                  )}
                  {mentionOptions.map((a, rawIdx) => {
                    const idx = rawIdx + (showAllMentionOption ? 1 : 0);
                    const active = idx === mentionActiveIndex;
                    const isOwner = a.id === channel.ownerAgentId;
                    const isMember = isOwner || channel.memberAgentIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        id={`${mentionListId}-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onMouseEnter={() => setMentionActiveIndex(idx)}
                        onClick={() => insertMention(a.name)}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                          active ? "sapbot-active-row" : "k3-row-hover"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <BotAvatar accent={a.accent} shape={a.avatarShape} color={a.chatColor} size={18} />
                          <span className="truncate font-semibold text-[color:var(--k3-text-primary)]">
                            @{a.name.replace(/\s+/g, "")}
                          </span>
                          {isOwner ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-300">
                              <Crown className="h-2.5 w-2.5" />
                              {t("Lead", "Ketua")}
                            </span>
                          ) : !isMember ? (
                            <span className="k3-surface shrink-0 rounded px-1.5 py-0.5 text-[9.5px] text-[color:var(--k3-text-secondary)]">
                              {t("Guest", "Tamu")}
                            </span>
                          ) : null}
                        </span>
                        <span className="truncate text-[11px] text-[color:var(--k3-text-secondary)]">
                          {a.role || a.providerId}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {replyTarget && (
              <div className="k3-surface mb-2 flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <Quote className="h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-secondary)]" />
                  <div className="min-w-0">
                    <span className="font-semibold text-[color:var(--k3-text-primary)]">
                      {replyTarget.senderName}:{" "}
                    </span>
                    <span className="truncate text-[color:var(--k3-text-secondary)]">
                      {replyTarget.content}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  aria-label={t("Cancel quote reply", "Batal kutip balasan")}
                  className="k3-row-hover shrink-0 rounded p-0.5 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {(attachments.length > 0 || stagingFiles) && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                {attachments.map((att) => {
                  const sizeLabel = formatAttachmentSize(att.sizeBytes);
                  return (
                    <span
                      key={att.id}
                      className="k3-surface inline-flex items-center gap-1 rounded-lg pr-1.5 text-xs text-[color:var(--k3-text-primary)]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewChip({
                            att,
                            initialText: stagedTextByIdRef.current[att.id],
                          })
                        }
                        title={t(`Preview ${att.name}`, `Pratinjau ${att.name}`)}
                        className="inline-flex items-center gap-1.5 py-1 pl-2.5 text-left hover:text-white"
                      >
                        {imagePreviews[att.id] ? (
                          <img
                            src={imagePreviews[att.id]}
                            alt={att.name}
                            className="h-5 w-5 rounded object-cover"
                          />
                        ) : isSafeInlineImageAttachment(att) ? (
                          <img
                            src={mediaUrlForAttachment(att)}
                            alt={att.name}
                            className="h-5 w-5 rounded object-cover"
                          />
                        ) : (
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-secondary)]" />
                        )}
                        <span className="max-w-[180px] truncate">{att.name}</span>
                        {sizeLabel ? (
                          <span className="font-mono text-[10px] text-[color:var(--k3-text-secondary)]">
                            {sizeLabel}
                          </span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachments((prev) => prev.filter((item) => item.id !== att.id));
                          delete stagedTextByIdRef.current[att.id];
                          setImagePreviews((prev) => {
                            if (!(att.id in prev)) return prev;
                            const next = { ...prev };
                            delete next[att.id];
                            return next;
                          });
                        }}
                        aria-label={t(`Remove ${att.name}`, `Hapus ${att.name}`)}
                        className="rounded p-0.5 text-[color:var(--k3-text-secondary)] hover:text-rose-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  );
                })}
                {stagingFiles && (
                  <span className="k3-surface inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-[color:var(--k3-text-secondary)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{t("Staging attachment...", "Menyiapkan lampiran...")}</span>
                  </span>
                )}
              </div>
            )}

            {directTargetAgent && (
              <div className="mb-2 flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/35 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                  <span>
                    {t("Direct target:", "Target:")} @{directTargetAgent.name.replace(/\s+/g, "")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTargetAgentId("")}
                    aria-label={t("Clear direct target", "Hapus target langsung")}
                    className="rounded-full p-0.5 hover:bg-sky-400/20"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              </div>
            )}

            <div className="k3-surface flex items-end gap-2 rounded-[26px] px-3 py-2 shadow-lg shadow-black/15 focus-within:border-[color:var(--k3-border-strong)]">
              <button
                type="button"
                disabled={channel.status !== "active" || stagingFiles}
                onClick={() => void handlePickChannelAttachments()}
                aria-label={t("Attach files", "Lampirkan berkas")}
                title={t("Attach files", "Lampirkan berkas")}
                className="k3-cta-secondary flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition disabled:opacity-40"
              >
                <Paperclip className="h-4 w-4" />
              </button>

              <button
                type="button"
                disabled={channel.status !== "active" || voiceTranscribing}
                onClick={() => void handleToggleChannelVoice()}
                aria-pressed={voiceRecording}
                aria-label={
                  voiceRecording
                    ? t("Stop voice dictation", "Hentikan dikte suara")
                    : t("Voice dictation", "Dikte suara")
                }
                title={
                  voiceRecording
                    ? t("Stop & transcribe voice", "Hentikan & transkripsi suara")
                    : t("Voice dictation", "Dikte suara")
                }
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition disabled:opacity-40 ${
                  voiceRecording
                    ? "border-rose-500/60 bg-rose-500/20 text-rose-300 animate-pulse"
                    : "k3-cta-secondary"
                }`}
              >
                {voiceTranscribing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : voiceRecording ? (
                  <Square className="h-3.5 w-3.5" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <div className="relative min-w-0 flex-1">
                {hasComposerMention ? (
                  <div
                    ref={mentionBackdropRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 max-h-36 overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words py-1 text-sm leading-5 text-[color:var(--k3-text-primary)] [overflow-wrap:anywhere] [scrollbar-gutter:stable]"
                  >
                    {composerMentionSegments.map((seg, idx) =>
                      seg.isMention ? (
                        <span key={`cm-${idx}`} className="rounded-[4px] bg-sky-500/20 text-sky-400">
                          {seg.text}
                        </span>
                      ) : (
                        <span key={`ct-${idx}`}>{seg.text}</span>
                      ),
                    )}
                    {composerText.endsWith("\n") ? "\u200b" : null}
                  </div>
                ) : null}
                <textarea
                  ref={composerInputRef}
                  aria-autocomplete="list"
                  aria-controls={mentionListOpen ? mentionListId : undefined}
                  aria-activedescendant={
                    mentionListOpen ? `${mentionListId}-${mentionActiveIndex}` : undefined
                  }
                  value={composerText}
                  onScroll={(e) => {
                    if (mentionBackdropRef.current) {
                      mentionBackdropRef.current.scrollTop = e.currentTarget.scrollTop;
                    }
                  }}
                  onChange={(e) => {
                    updateComposerText(e.target.value);
                    setComposerCursor(e.target.selectionStart ?? e.target.value.length);
                  }}
                  onClick={(e) => setComposerCursor(e.currentTarget.selectionStart ?? composerText.length)}
                  onKeyUp={(e) => setComposerCursor(e.currentTarget.selectionStart ?? composerText.length)}
                  onSelect={(e) => setComposerCursor(e.currentTarget.selectionStart ?? composerText.length)}
                  onPaste={(e: ClipboardEvent<HTMLTextAreaElement>) => {
                    const items = Array.from(e.clipboardData.items ?? []);
                    const imgItem = items.find((i) => i.type.startsWith("image/"));
                    if (imgItem) {
                      const file = imgItem.getAsFile();
                      if (file) {
                        e.preventDefault();
                        void handleDropChannelFiles([file]);
                        return;
                      }
                    }
                    const pastedText = e.clipboardData.getData("text/plain");
                    if (pastedText && pastedText.length > PASTE_AS_ATTACHMENT_THRESHOLD) {
                      e.preventDefault();
                      if (attachments.length >= MAX_COMPOSER_ATTACHMENTS) {
                        setSendError(
                          t(
                            `Maximum ${MAX_COMPOSER_ATTACHMENTS} attachments per message.`,
                            `Maksimal ${MAX_COMPOSER_ATTACHMENTS} lampiran per pesan.`,
                          ),
                        );
                        return;
                      }
                      setStagingFiles(true);
                      void window.sapbot
                        .stageTempAttachment("pasted-text.txt", pastedText, true)
                        .then((ref) => {
                          stagedTextByIdRef.current[ref.id] = pastedText;
                          setSendError(null);
                          setAttachments((prev) => [...prev, ref].slice(0, MAX_COMPOSER_ATTACHMENTS));
                        })
                        .catch((err) => {
                          setSendError(
                            err instanceof Error
                              ? err.message
                              : t("Failed to attach pasted text.", "Gagal melampirkan teks."),
                          );
                        })
                        .finally(() => setStagingFiles(false));
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (showMentionMenu && mentionDropdownCount > 0) {
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setMentionActiveIndex((idx) => (idx + 1) % mentionDropdownCount);
                        return;
                      }
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setMentionActiveIndex(
                          (idx) => (idx - 1 + mentionDropdownCount) % mentionDropdownCount,
                        );
                        return;
                      }
                      if (e.key === "Enter" || e.key === "Tab") {
                        e.preventDefault();
                        if (showAllMentionOption && mentionActiveIndex === 0) {
                          insertMention("all");
                          return;
                        }
                        const agentIdx = mentionActiveIndex - (showAllMentionOption ? 1 : 0);
                        const chosen = mentionOptions[agentIdx];
                        if (chosen) insertMention(chosen.name);
                        return;
                      }
                      if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        setMentionPickerOpen(false);
                        if (activeCaretMention) {
                          setDismissedMentionStart(activeCaretMention.tokenStart);
                        }
                        return;
                      }
                    }
                    if (personalSettings?.sendShortcut === "mod-enter") {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        void handleSend();
                      }
                    } else if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  title={
                    personalSettings?.sendShortcut === "mod-enter"
                      ? t("⌘+Enter to send · Enter newline", "⌘+Enter untuk kirim · Enter baris baru")
                      : t("Enter to send · Shift+Enter newline", "Enter untuk kirim · Shift+Enter baris baru")
                  }
                  rows={1}
                  disabled={channel.status !== "active"}
                  placeholder={
                    channel.status === "active"
                      ? t(
                          `Message ${channel.name}... Type @AgentName to delegate`,
                          `@NamaAgen tolong lanjutkan tugas di ${channel.name}...`,
                        )
                      : t(
                          `Channel is ${channel.status}. Resume channel to post messages.`,
                          `Channel sedang ${channel.status}. Lanjutkan di panel Antrean untuk mengirim pesan.`,
                        )
                  }
                  className={`relative z-10 block max-h-36 min-h-[24px] w-full resize-none bg-transparent py-1 text-sm leading-5 [overflow-wrap:anywhere] [scrollbar-gutter:stable] placeholder:text-[color:var(--k3-text-tertiary)] focus:outline-none ${
                    hasComposerMention
                      ? "text-transparent caret-[color:var(--k3-text-primary)] selection:bg-sky-500/30"
                      : "text-[color:var(--k3-text-primary)]"
                  }`}
                />
              </div>

              {(composerText.length > 140 || composerText.split("\n").length >= 3) && (
                <button
                  type="button"
                  disabled={channel.status !== "active"}
                  onClick={() => setComposerModalOpen(true)}
                  aria-label={t("Expand channel composer", "Perbesar kotak pesan kanal")}
                  title={t("Expand composer to full editor", "Perbesar editor pesan")}
                  className="k3-row-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)] disabled:opacity-40"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              )}

              <button
                type="button"
                disabled={channel.status !== "active"}
                onClick={() => {
                  if (showMentionMenu) {
                    setMentionPickerOpen(false);
                    if (activeCaretMention) setDismissedMentionStart(activeCaretMention.tokenStart);
                  } else {
                    setMentionPickerOpen(true);
                  }
                  requestAnimationFrame(() => composerInputRef.current?.focus());
                }}
                aria-expanded={showMentionMenu}
                aria-label={t("Quick @mention", "Penyebutan cepat @")}
                title={t("Quick @mention", "Penyebutan cepat @")}
                className="k3-row-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)] disabled:opacity-40"
              >
                <AtSign className="h-4 w-4" />
              </button>

              {activeProcesses.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleStopChannelDispatch()}
                  aria-label={t("Stop active channel agents", "Hentikan agen aktif di kanal")}
                  title={t("Stop active runs", "Hentikan proses berjalan")}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-rose-500/45 bg-rose-500/15 px-3 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/25"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>{t("Stop", "Hentikan")}</span>
                </button>
              )}

              <button
                type="button"
                disabled={
                  sending ||
                  stagingFiles ||
                  (!composerText.trim() && attachments.length === 0) ||
                  channel.status !== "active"
                }
                onClick={() => void handleSend()}
                className="sapbot-linear-cta inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition disabled:opacity-40"
              >
                <ArrowUp className="h-3.5 w-3.5" />
                <span>{sending ? t("Sending...", "Mengirim...") : t("Send", "Kirim")}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Right Channel Inspector Panel (K2 · 01I + 01K · resizable, min 262px) */}
      {panelOpen && (
        <ResizableInspectorFrame
          storageKey="sapbot.inspector.width.channel"
          defaultWidth={320}
          minWidth={280}
          maxWidth={760}
          expandedWidth={580}
          reservedHorizontalPx={sidebarCollapsed ? 480 : 720}
          className="k3-pane relative flex h-full shrink-0 flex-col overflow-hidden border-l"
          tabs={openPanelTabs.map(
            (id): DynamicInspectorTab => ({
              id,
              label: channelTabMeta[id].label,
              icon: channelTabMeta[id].icon,
              closable: true,
            }),
          )}
          activeTabId={openPanelTabs.includes(panelTab) ? panelTab : null}
          onSelectTab={(id) => openPanel(id as ChannelPanelTab)}
          onCloseTab={(id) => closePanel(id as ChannelPanelTab)}
          plusMenuItems={channelPlusItems}
          plusMenuTitle={t("Add inspector tab", "Tambah tab inspektor")}
          onClosePanel={() => togglePanelOpen(false)}
          closePanelTitle={t("Close Inspector", "Tutup Inspektor")}
          expandTitle={t("Expand inspector", "Perluas inspektor")}
          shrinkTitle={t("Compact inspector (320px)", "Kembalikan ukuran ringkas (320px)")}
          resizeHandleTitle={t("Drag edge to resize (min 280px)", "Seret tepi untuk atur lebar (min 280px)")}
        >
          {openPanelTabs.length === 0 ? (
            <InspectorLauncher
              actions={[
                {
                  id: "browser",
                  label: t("Open Browser", "Buka Peramban"),
                  icon: Globe,
                  onClick: () => openPanel("browser"),
                },
                {
                  id: "files",
                  label: t("Open Files", "Buka Berkas"),
                  icon: Folder,
                  onClick: () => openPanel("berkas"),
                },
                {
                  id: "settings",
                  label: t("Open Channel settings", "Buka Pengaturan Kanal"),
                  icon: Settings2,
                  onClick: () => openPanel("pengaturan"),
                },
              ]}
            />
          ) : (
            <div ref={channelInspectorBodyRef} className="flex-1 space-y-4 overflow-y-auto p-3.5">
              {panelTab === "pengaturan" ? (
                <div className="space-y-3">
                  <div className="flex flex-col items-center gap-2 pt-1">
                    <div className="text-xs font-bold text-[color:var(--k3-text-primary)]">
                      {t("Channel settings", "Pengaturan kanal")}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(memberAgents.length > 4 ? memberAgents.slice(0, 3) : memberAgents.slice(0, 4)).map(
                        (a) => (
                          <BotAvatar
                            key={a.id}
                            accent={a.accent}
                            shape={a.avatarShape}
                            color={a.chatColor}
                            size={22}
                          />
                        ),
                      )}
                      {memberAgents.length > 4 ? (
                        <span className="k3-surface flex h-[22px] w-[22px] items-center justify-center rounded-full text-[9px] font-bold text-[color:var(--k3-text-primary)]">
                          +{memberAgents.length - 3}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="channel-settings-name"
                      className="block px-0.5 text-[11px] font-medium text-[color:var(--k3-text-secondary)]"
                    >
                      {t("Name", "Nama")}
                    </label>
                    <input
                      id="channel-settings-name"
                      type="text"
                      value={settingsNameDraft}
                      onChange={(e) => setSettingsNameDraft(e.target.value)}
                      onBlur={() => {
                        const v = settingsNameDraft.trim();
                        if (v && v !== channel.name) void saveChannelField({ name: v });
                      }}
                      className="k3-input w-full rounded-xl px-3 py-2 text-xs focus:outline-none"
                    />
                  </div>

                  <ExpandablePromptEditor
                    id="channel-settings-title"
                    label={t("Topic / Goal", "Topik / Tujuan Kanal")}
                    modalTitle={t(`#${channel.name} · Channel Topic`, `#${channel.name} · Topik Kanal`)}
                    rows={2}
                    value={settingsTopicDraft}
                    onChange={setSettingsTopicDraft}
                    dirty={settingsTopicDraft.trim() !== (channel.topic ?? "")}
                    onSave={async (val) => {
                      await saveChannelField({ topic: val.trim() });
                    }}
                    onRevert={() => setSettingsTopicDraft(channel.topic ?? "")}
                    placeholder={t(
                      "Channel purpose or coordination topic...",
                      "Tujuan atau topik koordinasi kanal...",
                    )}
                  />

                  <ExpandablePromptEditor
                    id="channel-settings-instructions"
                    label={t("Instructions", "Instruksi Kanal")}
                    modalTitle={t(
                      `#${channel.name} · Channel Instructions`,
                      `#${channel.name} · Instruksi Kanal`,
                    )}
                    modalSubtitle={t(
                      "Shared rules every member agent follows in this channel",
                      "Aturan bersama yang diikuti semua agen anggota di kanal ini",
                    )}
                    rows={5}
                    value={settingsInstructionsDraft}
                    onChange={setSettingsInstructionsDraft}
                    dirty={settingsInstructionsDraft !== (channel.instructions ?? "")}
                    onSave={async (val) => {
                      await saveChannelField({ instructions: val });
                    }}
                    onRevert={() => setSettingsInstructionsDraft(channel.instructions ?? "")}
                    placeholder={t(
                      "Shared rules every member agent follows in this channel...",
                      "Aturan bersama yang diikuti semua agen di kanal ini...",
                    )}
                  />

                  <GoalsEditor
                    goals={channel.goals ?? []}
                    title={t("Channel Goals", "Target Kanal")}
                    onChange={(nextGoals) => void saveChannelField({ goals: nextGoals })}
                  />

                  <div className="space-y-1">
                    <label
                      htmlFor="channel-settings-routing"
                      className="block px-0.5 text-[11px] font-medium text-[color:var(--k3-text-secondary)]"
                    >
                      {t("Collaboration Routing Mode", "Mode Routing Kolaborasi")}
                    </label>
                    <select
                      id="channel-settings-routing"
                      value={channel.routingMode ?? "lead"}
                      onChange={(e) =>
                        void saveChannelField({ routingMode: e.target.value as ChannelRoutingMode })
                      }
                      className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="lead">
                        {t("Lead-First (unmentioned -> Channel Lead)", "Ketua Kanal (tanpa @ -> Ketua)")}
                      </option>
                      <option value="broadcast">
                        {t("Broadcast (all members reply in parallel)", "Siaran (semua anggota paralel)")}
                      </option>
                      <option value="round-table">
                        {t(
                          "Round-Table (sequential team discussion)",
                          "Diskusi Berantai (bergantian berurutan)",
                        )}
                      </option>
                    </select>
                  </div>

                  <div className="k3-surface flex items-start justify-between gap-3 rounded-xl p-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                        {t("Mirror channel to connected bridges", "Mirror pesan kanal ke Bridge eksternal")}
                      </div>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-[color:var(--k3-text-secondary)]">
                        {t(
                          "Forward channel posts and agent replies to enabled Telegram, Discord, Slack, or WhatsApp bridges targeting this channel.",
                          "Teruskan pesan kanal & balasan agen ke bridge Telegram/Discord/Slack/WhatsApp yang mengarah ke kanal ini.",
                        )}
                      </p>
                    </div>
                    <K3Switch
                      checked={Boolean(channel.mirrorToBridge)}
                      ariaLabel={t(
                        "Mirror channel to connected bridges",
                        "Mirror pesan kanal ke Bridge eksternal",
                      )}
                      activeColor="#14C16F"
                      className="mt-0.5"
                      onChange={() =>
                        void saveChannelField({
                          mirrorToBridge: !channel.mirrorToBridge,
                        })
                      }
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="channel-settings-browser"
                      className="block px-0.5 text-[11px] font-medium text-[color:var(--k3-text-secondary)]"
                    >
                      {t("Browser", "Peramban")}
                    </label>
                    <select
                      id="channel-settings-browser"
                      value={channel.browserPolicy}
                      onChange={(e) =>
                        void handleUpdateBrowserPolicy(e.target.value as Channel["browserPolicy"])
                      }
                      className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="shared">{t("Every member (shared)", "Setiap anggota (bersama)")}</option>
                      <option value="unrestricted">{t("Unrestricted", "Tanpa batas")}</option>
                      <option value="restricted">{t("Restricted / Safe", "Terbatas / Aman")}</option>
                    </select>
                  </div>

                  <div className="k3-surface flex items-start justify-between gap-3 rounded-xl p-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                        {t("Keep memories in this channel", "Simpan memori di kanal ini")}
                      </div>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-[color:var(--k3-text-secondary)]">
                        {t(
                          "Agents save findings here as channel memory. Other chats can't read it.",
                          "Agen menyimpan temuan di sini sebagai memori kanal. Chat lain tidak melihatnya.",
                        )}
                      </p>
                    </div>
                    <K3Switch
                      checked={channel.keepMemoriesInChannel}
                      ariaLabel={t("Keep memories in this channel", "Simpan memori di kanal ini")}
                      activeColor="#14C16F"
                      className="mt-0.5"
                      onChange={() =>
                        void saveChannelField({
                          keepMemoriesInChannel: !channel.keepMemoriesInChannel,
                        })
                      }
                    />
                  </div>

                  <div className="k3-surface overflow-hidden rounded-xl">
                    <button
                      type="button"
                      onClick={() => openPanel("memori")}
                      className="k3-row-hover flex w-full items-center justify-between px-3 py-2.5 text-xs text-[color:var(--k3-text-primary)]"
                    >
                      <span className="flex items-center gap-2">
                        <Brain className="h-3.5 w-3.5 text-violet-400" />
                        {t("Memories", "Memori")}
                      </span>
                      <span className="flex items-center gap-1 text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t(`${channelMemories.length} saved`, `${channelMemories.length} tersimpan`)}
                        <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    </button>
                    <div className="flex w-full items-center justify-between border-t border-[color:var(--k3-border-subtle)] px-3 py-2.5 text-xs text-[color:var(--k3-text-primary)]">
                      <span className="flex items-center gap-2">
                        <CalendarClock className="h-3.5 w-3.5 text-emerald-400" />
                        {t("Routines", "Rutinitas")}
                      </span>
                      <span className="text-[11px] text-[color:var(--k3-text-secondary)]">
                        {t(`${channelRoutineCount} configured`, `${channelRoutineCount} diatur`)}
                      </span>
                    </div>
                  </div>

                  <div className="k3-surface flex items-center justify-between gap-3 rounded-xl p-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                        {t("New conversation", "Percakapan baru")}
                      </div>
                      <p className="mt-0.5 text-[10.5px] text-[color:var(--k3-text-secondary)]">
                        {t(
                          "Members forget old messages. Settings stay.",
                          "Anggota melupakan pesan lama. Pengaturan tetap ada.",
                        )}
                      </p>
                    </div>
                    {confirmClearHistorySettings ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleClearChannelHistory()}
                          className="rounded-lg border border-rose-500/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30"
                        >
                          {t("Clear?", "Hapus?")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearHistorySettings(false)}
                          aria-label={t("Cancel new conversation", "Batal mulai percakapan baru")}
                          className="k3-cta-secondary rounded-lg px-2 py-1 text-[11px]"
                        >
                          {t("No", "Tidak")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearHistorySettings(true)}
                        className="k3-cta-secondary shrink-0 rounded-lg px-3 py-1 text-[11px] font-semibold"
                      >
                        {t("Start", "Mulai")}
                      </button>
                    )}
                  </div>

                  <div className="k3-surface flex items-center justify-between gap-3 rounded-xl p-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
                        {t("Compact context", "Ringkas konteks")}
                      </div>
                      <p className="mt-0.5 text-[10.5px] text-[color:var(--k3-text-secondary)]">
                        {t(
                          "Keep the 8 newest messages and summarize older messages with AI.",
                          "Simpan 8 pesan terbaru dan rangkum pesan lama dengan AI.",
                        )}
                      </p>
                    </div>
                    {confirmCompactChannel ? (
                      <div className="flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-950/40 px-2 py-1 text-[11px]">
                        <button
                          type="button"
                          disabled={compacting}
                          onClick={() => void handleCompactChannel()}
                          className="font-semibold text-amber-200 hover:text-amber-100 disabled:opacity-50"
                        >
                          {compacting ? t("Compacting...", "Meringkas...") : t("Confirm", "Ya, Ringkas")}
                        </button>
                        <button
                          type="button"
                          disabled={compacting}
                          onClick={() => setConfirmCompactChannel(false)}
                          aria-label={t("Cancel compact", "Batal ringkas")}
                          className="text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={compacting}
                        onClick={() => setConfirmCompactChannel(true)}
                        className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold disabled:opacity-50"
                      >
                        <Shrink className="h-3 w-3" />
                        {compacting ? t("Compacting...", "Meringkas...") : t("Compact", "Ringkas")}
                      </button>
                    )}
                  </div>

                  {channel.compactedSummary ? (
                    <div className="k3-surface rounded-xl p-2.5 text-[10.5px] leading-relaxed text-[color:var(--k3-text-secondary)]">
                      <div className="mb-1 font-semibold text-[color:var(--k3-text-primary)]">
                        {t("Compacted summary", "Ringkasan konteks")}
                      </div>
                      <p className="line-clamp-6 whitespace-pre-wrap">{channel.compactedSummary}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {panelTab === "anggota" ? (
                <>
                  <div className="space-y-2">
                    <div className="px-0.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
                      {t(
                        `Agents in This Channel (${memberAgents.length})`,
                        `Agen di Kanal Ini (${memberAgents.length})`,
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {memberAgents.map((a) => {
                        const isLead = a.id === channel.ownerAgentId;
                        const agentLiveProcs = activeProcesses.filter((p) => p.agentId === a.id);
                        const agentLiveProc = agentLiveProcs[0];
                        const rawTool = formatCompactToolLabel(agentLiveProc?.toolName, 34);
                        const countSuffix = agentLiveProcs.length > 1 ? ` (${agentLiveProcs.length})` : "";
                        const liveStatusLabel = agentLiveProc
                          ? agentLiveProc.stage === "queued"
                            ? t("Queued in turn", "Mengantre giliran") + countSuffix
                            : agentLiveProc.stage === "tool"
                              ? (rawTool || t("Running tool", "Menjalankan alat")) + countSuffix
                              : t("Thinking...", "Berpikir...") + countSuffix
                          : null;
                        const idleLabel =
                          a.status === "running"
                            ? t("Active", "Aktif")
                            : a.status === "error"
                              ? t("Error", "Gagal")
                              : t("Ready", "Siaga");
                        const roleLine = `${a.role || a.providerId}${
                          a.parentAgentId
                            ? ` · ↑ ${agents.find((m) => m.id === a.parentAgentId)?.name ?? t("Manager", "Atasan")}`
                            : ""
                        } · ${idleLabel}`;

                        return (
                          <div
                            key={a.id}
                            className={`k3-surface group flex items-start gap-2.5 rounded-xl px-3 py-2.5 ${
                              agentLiveProc?.stage === "tool" ? "border-amber-500/35" : ""
                            }`}
                          >
                            <BotAvatar
                              accent={a.accent}
                              shape={a.avatarShape}
                              color={a.chatColor}
                              size={28}
                              running={Boolean(agentLiveProc && agentLiveProc.stage !== "queued")}
                            />
                            <div className="min-w-0 flex-1 space-y-0.5">
                              {/* Baris 1: Nama Agen (lebar penuh) + Lencana Ketua / Titik Status + Aksi Hover Tanpa Sita Ruang */}
                              <div className="flex min-w-0 items-center justify-between gap-1.5">
                                <span
                                  title={a.name}
                                  className="min-w-0 flex-1 truncate text-xs font-semibold text-[color:var(--k3-text-primary)]"
                                >
                                  {a.name}
                                </span>

                                <div className="flex shrink-0 items-center gap-1">
                                  {isLead ? (
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-amber-500/35 bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-300">
                                      <Crown className="h-2.5 w-2.5" />
                                      {t("Lead", "Ketua")}
                                    </span>
                                  ) : (
                                    <span
                                      aria-hidden="true"
                                      className={`h-2 w-2 shrink-0 rounded-full ${
                                        agentLiveProc
                                          ? agentLiveProc.stage === "tool"
                                            ? "bg-amber-400 animate-pulse"
                                            : "bg-sky-400 animate-pulse"
                                          : a.status === "error"
                                            ? "bg-rose-400"
                                            : "bg-[#2CE58B]"
                                      }`}
                                    />
                                  )}

                                  {confirmRemoveMemberId === a.id ? (
                                    <div className="flex items-center gap-1 rounded border border-rose-500/40 bg-rose-950/50 px-1.5 py-0.5 text-[10px]">
                                      <button
                                        type="button"
                                        onClick={() => void toggleMember(a.id)}
                                        className="font-semibold text-rose-300 hover:text-rose-200"
                                      >
                                        {t("Remove", "Keluarkan")}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRemoveMemberId(null)}
                                        aria-label={t("Cancel remove member", "Batal keluarkan anggota")}
                                        className="text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                                      {!isLead && (
                                        <button
                                          type="button"
                                          onClick={() => void handleChangeOwner(a.id)}
                                          title={t("Set as Channel Lead", "Jadikan Ketua Kanal")}
                                          aria-label={t(
                                            `Set ${a.name} as Channel Lead`,
                                            `Jadikan ${a.name} Ketua Kanal`,
                                          )}
                                          className="rounded px-1.5 py-0.5 text-[10px] font-medium text-[color:var(--k3-text-secondary)] transition hover:bg-amber-500/15 hover:text-amber-400"
                                        >
                                          {t("Lead", "Ketua")}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRemoveMemberId(a.id)}
                                        title={t("Remove from channel", "Keluarkan dari kanal")}
                                        aria-label={t(
                                          `Remove ${a.name} from channel`,
                                          `Keluarkan ${a.name} dari kanal`,
                                        )}
                                        className="rounded p-0.5 text-[color:var(--k3-text-tertiary)] transition hover:text-rose-400"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>

                              {/* Baris 2: Peran atau Aktivitas Tool Live (Terklip Penuh di Baris Sendiri, Anti-Tabrakan) */}
                              {liveStatusLabel ? (
                                <div
                                  title={agentLiveProc?.toolName || liveStatusLabel}
                                  className={`flex min-w-0 items-center gap-1.5 text-[10.5px] font-medium ${
                                    agentLiveProc?.stage === "tool"
                                      ? "text-amber-300"
                                      : agentLiveProc?.stage === "queued"
                                        ? "text-[color:var(--k3-text-secondary)]"
                                        : "text-emerald-400"
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                      agentLiveProc?.stage === "tool"
                                        ? "bg-amber-400"
                                        : agentLiveProc?.stage === "queued"
                                          ? "bg-[color:var(--k3-text-tertiary)]"
                                          : "bg-emerald-400"
                                    }`}
                                  />
                                  <span className="min-w-0 flex-1 truncate">{liveStatusLabel}</span>
                                </div>
                              ) : (
                                <div
                                  title={roleLine}
                                  className={`truncate text-[10.5px] ${
                                    a.status === "error"
                                      ? "text-rose-400"
                                      : "text-[color:var(--k3-text-secondary)]"
                                  }`}
                                >
                                  {roleLine}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <p className="px-0.5 text-[10.5px] leading-relaxed text-[color:var(--k3-text-tertiary)]">
                      {ownerAgent
                        ? t(
                            `Channel Lead (${ownerAgent.name}) handles messages without @mention; explicit @Agent still takes precedence.`,
                            `Ketua Kanal (${ownerAgent.name}) menangani pesan tanpa @sebut; @NamaAgen eksplisit tetap diprioritaskan.`,
                          )
                        : t(
                            "No Channel Lead selected. First member handles unmentioned messages unless @Agent is tagged.",
                            "Belum ada Ketua Kanal. Anggota pertama menangani pesan tanpa @sebut.",
                          )}
                    </p>

                    <button
                      type="button"
                      onClick={() => setInviteOpen((v) => !v)}
                      aria-expanded={inviteOpen}
                      className="flex w-full items-center gap-2 rounded-xl border border-dashed border-[color:var(--k3-border-subtle)] px-3 py-2 text-xs text-[color:var(--k3-text-secondary)] transition hover:border-[color:var(--k3-border-strong)] hover:text-[color:var(--k3-text-primary)]"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>{t("Invite agent to channel...", "Undang agen ke kanal...")}</span>
                    </button>

                    {inviteOpen && nonMemberAgents.length > 0 && (
                      <div className="k3-elevated space-y-1 rounded-xl p-2">
                        {nonMemberAgents.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => void toggleMember(a.id)}
                            className="k3-row-hover flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs text-[color:var(--k3-text-primary)]"
                          >
                            <span className="flex items-center gap-2">
                              <BotAvatar
                                accent={a.accent}
                                shape={a.avatarShape}
                                color={a.chatColor}
                                size={20}
                              />
                              <span>{a.name}</span>
                            </span>
                            <Plus className="h-3.5 w-3.5 text-[#14C16F]" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Shared KV Context Summary matching MK-0 */}
                  <div className="space-y-2 border-t border-[color:var(--k3-border-subtle)] pt-3">
                    <div className="px-0.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
                      {t("Shared Context (Shared KV)", "Konteks Bersama (Shared KV)")}
                    </div>
                    {sharedKv.length === 0 ? (
                      <div className="k3-surface rounded-xl px-3 py-2.5 text-[11px] text-[color:var(--k3-text-tertiary)]">
                        {t("No shared context variables set.", "Belum ada variabel konteks bersama.")}
                      </div>
                    ) : (
                      <div className="k3-surface space-y-1.5 rounded-xl p-3">
                        {sharedKv.slice(0, 6).map((item) => (
                          <div
                            key={`${item.namespace}:${item.key}`}
                            className="flex items-center justify-between gap-2 text-[11px]"
                          >
                            <span className="truncate font-mono text-[color:var(--k3-text-secondary)]">
                              {item.key}
                            </span>
                            <span className="max-w-[120px] truncate font-mono text-[color:var(--k3-text-primary)]">
                              {item.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              ) : null}

              {panelTab === "antrean" ? (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="channel-queue-owner"
                      className="block px-0.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase"
                    >
                      {t("Channel Lead (Owner)", "Ketua Kanal (Pemilik)")}
                    </label>
                    <select
                      id="channel-queue-owner"
                      value={channel.ownerAgentId ?? ""}
                      onChange={(e) => void handleChangeOwner(e.target.value)}
                      className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="">{t("None (First Member)", "Tidak Ada (Anggota Pertama)")}</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="channel-queue-target"
                      className="block px-0.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase"
                    >
                      {t("Direct Target", "Arahkan Langsung")}
                    </label>
                    <select
                      id="channel-queue-target"
                      value={targetAgentId}
                      onChange={(e) => setTargetAgentId(e.target.value)}
                      className="k3-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      <option value="">{t("Auto (@mentions)", "Otomatis (@sebut)")}</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2 border-t border-[color:var(--k3-border-subtle)] pt-3">
                    <div className="px-0.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
                      {t("Channel Status", "Status Kanal")}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {channel.status === "active" ? (
                        <button
                          type="button"
                          onClick={() => void handleUpdateStatus("paused")}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
                        >
                          <Pause className="h-3.5 w-3.5" />
                          {t("Pause", "Jeda")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleUpdateStatus("active")}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <Play className="h-3.5 w-3.5" />
                          {t("Resume", "Lanjutkan")}
                        </button>
                      )}

                      {channel.status !== "archived" ? (
                        <button
                          type="button"
                          onClick={() => void handleUpdateStatus("archived")}
                          className="k3-cta-secondary inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs"
                        >
                          <Archive className="h-3.5 w-3.5" />
                          {t("Archive", "Arsipkan")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleUpdateStatus("active")}
                          className="k3-cta-secondary inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          {t("Restore", "Pulihkan")}
                        </button>
                      )}
                    </div>

                    {onDeleteChannel &&
                      (confirmDelete ? (
                        <div className="flex gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void onDeleteChannel(channel.id)}
                            className="sapbot-solid-accent flex-1 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            {t("Confirm Delete", "Konfirmasi Hapus")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            className="k3-cta-secondary rounded-xl px-3 py-1.5 text-xs"
                          >
                            {t("Cancel", "Batal")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {t("Delete Channel", "Hapus Kanal")}
                        </button>
                      ))}
                  </div>
                </div>
              ) : null}

              {panelTab === "berkas" ? (
                <div className="space-y-3">
                  <div className="k3-surface rounded-xl p-3 text-xs text-[color:var(--k3-text-secondary)]">
                    <div className="mb-1 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
                      {t("Channel Topic", "Topik Kanal")}
                    </div>
                    <p className="leading-relaxed">
                      {channel.topic ||
                        t(
                          "Shared collaboration thread across multiple SapBot workspace agents.",
                          "Utas kolaborasi bersama lintas agen SapBot.",
                        )}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <span className="min-w-0 flex-1 truncate text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
                        {sharedSubPath === "Shared"
                          ? `${t("Shared Workspace Files", "Berkas Ruang Bersama (Shared)")} (${sharedFiles.length})`
                          : `/${sharedSubPath} (${sharedFiles.length})`}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {sharedSubPath !== "Shared" ? (
                          <button
                            type="button"
                            onClick={() => {
                              const parts = sharedSubPath.split("/").filter(Boolean);
                              parts.pop();
                              setSharedSubPath(parts.length > 0 ? parts.join("/") : "Shared");
                            }}
                            aria-label={t("Up folder", "Ke folder induk")}
                            title={t("Up folder", "Ke folder induk")}
                            className="text-[10px] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                          >
                            <ArrowLeft className="h-3 w-3" />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void loadChannelExtras()}
                          aria-label={t("Refresh channel files", "Segarkan berkas kanal")}
                          title={t("Refresh channel files", "Segarkan berkas kanal")}
                          className="text-[10px] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                        >
                          <RefreshCw className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    {sharedFiles.length === 0 ? (
                      <div className="k3-surface rounded-xl p-3 text-[11px] text-[color:var(--k3-text-tertiary)]">
                        {t("No files in this Shared folder yet.", "Belum ada berkas di folder Shared ini.")}
                      </div>
                    ) : (
                      <div className="max-h-56 space-y-1 overflow-y-auto">
                        {sharedFiles.map((entry) => (
                          <button
                            key={entry.relativePath}
                            type="button"
                            onClick={() => {
                              if (entry.isDirectory) {
                                setSharedSubPath(entry.relativePath);
                                return;
                              }
                              handleOpenChannelWorkspaceFile(entry.relativePath);
                            }}
                            className="k3-surface k3-row-hover flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px]"
                          >
                            <span className="flex min-w-0 items-center gap-1.5 truncate font-mono text-[color:var(--k3-text-primary)]">
                              {entry.isDirectory ? (
                                <Folder className="h-3 w-3 shrink-0 text-amber-400" />
                              ) : (
                                <FileText className="h-3 w-3 shrink-0 text-[color:var(--k3-text-secondary)]" />
                              )}
                              <span className="truncate">{entry.name}</span>
                            </span>
                            <span className="k3-elevated shrink-0 rounded px-1.5 py-0.5 text-[9px] text-[color:var(--k3-text-secondary)]">
                              {entry.isDirectory ? t("Folder", "Folder") : "Shared"}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-0.5">
                      <span className="text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-tertiary)] uppercase">
                        {t("Member Workspace Files", "Berkas Ruang Kerja Anggota")} ({channelFiles.length})
                      </span>
                    </div>
                    {channelFiles.length === 0 ? (
                      <div className="k3-surface rounded-xl p-3 text-[11px] text-[color:var(--k3-text-tertiary)]">
                        {t(
                          "No root workspace files created by channel agents yet.",
                          "Belum ada berkas langsung di folder pribadi agen kanal.",
                        )}
                      </div>
                    ) : (
                      <div className="max-h-56 space-y-1 overflow-y-auto">
                        {channelFiles.map(({ agentId, entry }) => (
                          <button
                            key={`${agentId}:${entry.relativePath}`}
                            type="button"
                            onClick={() => handleOpenChannelWorkspaceFile(entry.relativePath, agentId)}
                            className="k3-surface k3-row-hover flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px]"
                          >
                            <span className="flex min-w-0 items-center gap-1.5 truncate font-mono text-[color:var(--k3-text-primary)]">
                              <FileText className="h-3 w-3 shrink-0 text-[color:var(--k3-text-secondary)]" />
                              <span className="truncate">{entry.relativePath}</span>
                            </span>
                            <span className="k3-elevated shrink-0 rounded px-1.5 py-0.5 text-[9px] text-[color:var(--k3-text-secondary)]">
                              {agentNames.get(agentId) ?? agentId}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="k3-surface rounded-xl p-3 text-[11px] text-[color:var(--k3-text-secondary)]">
                    {t(
                      `${messages.length} messages loaded for ${memberAgents.length} member agents.`,
                      `${messages.length} pesan dimuat untuk ${memberAgents.length} agen anggota.`,
                    )}
                  </div>
                </div>
              ) : null}

              {panelTab === "memori" ? (
                <div className="space-y-3">
                  <div className="k3-surface space-y-2 rounded-xl p-3">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-secondary)] uppercase">
                      <Brain className="h-3.5 w-3.5 text-violet-400" />
                      <span>{t("Add Shared Channel Memory", "Tambah Memori Kanal Bersama")}</span>
                    </div>
                    <select
                      aria-label={t("Target agent for channel memory", "Agen target memori kanal")}
                      value={memoryAgentTarget}
                      onChange={(e) => setMemoryAgentTarget(e.target.value)}
                      className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                    >
                      {(memberAgents.length > 0 ? memberAgents : agents).map((ag) => (
                        <option key={ag.id} value={ag.id}>
                          {ag.name}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={memoryDraft}
                        onChange={(e) => setMemoryDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleAddChannelMemory();
                          }
                        }}
                        aria-label={t("Channel memory content", "Isi memori kanal")}
                        placeholder={t("Fact or decision to remember...", "Fakta atau keputusan penting...")}
                        className="k3-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void handleAddChannelMemory()}
                        className="rounded-lg bg-violet-500/20 px-2.5 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/30"
                      >
                        {t("Add", "Tambah")}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {channelMemories.length === 0 ? (
                      <div className="k3-surface rounded-xl p-3 text-[11px] text-[color:var(--k3-text-tertiary)]">
                        {t(
                          "No memories recorded for channel members yet.",
                          "Belum ada memori untuk anggota kanal ini.",
                        )}
                      </div>
                    ) : (
                      channelMemories.map(({ agentId, item }) => (
                        <div key={item.id} className="k3-surface rounded-xl p-2.5 text-xs">
                          <div className="mb-1 flex items-center justify-between text-[10px]">
                            <span className="font-semibold text-violet-300">
                              {agentNames.get(agentId) ?? agentId}
                            </span>
                            {confirmDeleteMemoryId === item.id ? (
                              <div className="flex items-center gap-1 rounded border border-rose-500/40 bg-rose-950/50 px-1.5 py-0.5 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteChannelMemory(item.id)}
                                  className="font-semibold text-rose-300 hover:text-rose-200"
                                >
                                  {t("Delete?", "Hapus?")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteMemoryId(null)}
                                  aria-label={t("Cancel delete memory", "Batal hapus memori")}
                                  className="text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteMemoryId(item.id)}
                                aria-label={t("Delete memory", "Hapus memori")}
                                className="text-[color:var(--k3-text-tertiary)] hover:text-rose-400"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] leading-relaxed text-[color:var(--k3-text-secondary)]">
                            {item.content}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ) : null}

              {panelTab === "browser" ? (
                <div className="space-y-3">
                  <div className="k3-surface space-y-2 rounded-xl p-3">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-secondary)] uppercase">
                      <Shield className="h-3.5 w-3.5 text-[color:var(--k3-text-secondary)]" />
                      <span>{t("Channel Browser Policy", "Kebijakan Peramban Kanal")}</span>
                    </div>
                    <select
                      aria-label={t("Channel Browser Policy", "Kebijakan Peramban Kanal")}
                      value={channel.browserPolicy}
                      onChange={(e) =>
                        void handleUpdateBrowserPolicy(e.target.value as Channel["browserPolicy"])
                      }
                      className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                    >
                      <option value="shared">{t("Shared Session (Default)", "Sesi Bersama (Bawaan)")}</option>
                      <option value="unrestricted">
                        {t("Unrestricted Web Access", "Akses Web Tanpa Batas")}
                      </option>
                      <option value="restricted">
                        {t("Restricted / Safe Mode", "Mode Terbatas / Aman")}
                      </option>
                    </select>
                    <p className="text-[10px] text-[color:var(--k3-text-tertiary)]">
                      {t(
                        "Controls how member agents browse URLs during channel workflows.",
                        "Mengatur cara agen anggota membuka URL selama kolaborasi kanal.",
                      )}
                    </p>
                  </div>

                  <div className="k3-surface space-y-2 rounded-xl p-3">
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-[color:var(--k3-text-secondary)] uppercase">
                      <Globe className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{t("Launch Shared Browser", "Buka Peramban Bersama")}</span>
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleOpenChannelBrowser();
                      }}
                      className="space-y-2"
                    >
                      <input
                        type="url"
                        value={browserUrlDraft}
                        onChange={(e) => setBrowserUrlDraft(e.target.value)}
                        placeholder="https://..."
                        className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          className="k3-cta-secondary inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                        >
                          <Globe className="h-3.5 w-3.5" />
                          <span>
                            {isRemote
                              ? t("Open in VPS Browser", "Buka di Peramban VPS")
                              : t("Open in Embedded Browser", "Buka di Peramban Tersemat")}
                          </span>
                        </button>
                        {browserInfo?.open ? (
                          <button
                            type="button"
                            onClick={() => void handleCloseChannelBrowser()}
                            className="k3-cta-secondary rounded-lg px-2.5 py-1.5 text-xs font-medium"
                          >
                            {t("Close", "Tutup")}
                          </button>
                        ) : null}
                      </div>
                    </form>
                    {browserInfo?.open ? (
                      isRemote ? (
                        <div className="flex h-64 w-full flex-col overflow-hidden rounded-lg border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)]">
                          <RemoteBrowserViewport
                            compact
                            browserActive={Boolean(browserInfo.open)}
                            browserState={browserState}
                            activeTabId={browserState?.activeTabId}
                            takeoverActive={Boolean(
                              browserState?.tabs.find((tab) => tab.tabId === browserState.activeTabId)
                                ?.takeoverActive,
                            )}
                            recording={Boolean(
                              browserState?.tabs.find((tab) => tab.tabId === browserState.activeTabId)
                                ?.recording,
                            )}
                            onStateUpdated={(next) => {
                              setBrowserState(next);
                              setBrowserInfo({ open: next.open, url: next.url, title: next.title });
                            }}
                            onError={(msg) => setSendError(msg)}
                          />
                        </div>
                      ) : (
                        <div
                          ref={channelBrowserSlotRef}
                          className="h-64 w-full overflow-hidden rounded-lg border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)]"
                        />
                      )
                    ) : null}
                    {browserInfo && (
                      <div className="k3-surface rounded-lg p-2 text-[10px] text-[color:var(--k3-text-secondary)]">
                        <div className="truncate font-semibold text-[color:var(--k3-text-primary)]">
                          {browserInfo.title || t("Browser ready", "Peramban siap")}
                        </div>
                        <div className="truncate font-mono">{browserInfo.url || "about:blank"}</div>
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </ResizableInspectorFrame>
      )}
      <MotionDialog
        open={composerModalOpen}
        onClose={() => setComposerModalOpen(false)}
        ariaLabel={t(`Compose message for #${channel.name}`, `Tulis pesan untuk #${channel.name}`)}
        panelClassName="k3-pane flex h-[78vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[color:var(--k3-text-primary)]">
              {t(`Compose message · #${channel.name}`, `Tulis pesan · #${channel.name}`)}
            </h3>
            <p className="text-[11px] text-[color:var(--k3-text-tertiary)]">
              {t(
                `${composerText.length.toLocaleString()} chars · ${composerText ? composerText.split("\n").length : 0} lines · ⌘+Enter to send`,
                `${composerText.length.toLocaleString()} karakter · ${composerText ? composerText.split("\n").length : 0} baris · ⌘+Enter untuk kirim`,
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setComposerModalOpen(false)}
            aria-label={t("Close expanded composer", "Tutup editor pesan")}
            className="k3-row-hover rounded-lg p-1.5 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {memberAgents.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  const slug = a.name.replace(/\s+/g, "");
                  updateComposerText((prev) => `${prev}${prev && !/\s$/.test(prev) ? " " : ""}@${slug} `);
                }}
                className="k3-surface k3-row-hover rounded-full px-2 py-0.5 text-[11px] font-medium text-sky-300"
              >
                @{a.name.replace(/\s+/g, "")}
              </button>
            ))}
          </div>
          <textarea
            value={composerText}
            onChange={(e) => updateComposerText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (
                  !sending &&
                  !stagingFiles &&
                  channel.status === "active" &&
                  (composerText.trim() || attachments.length > 0)
                ) {
                  setComposerModalOpen(false);
                  void handleSend();
                }
              }
            }}
            placeholder={t(
              `Write a longer channel briefing for #${channel.name}...`,
              `Tulis arahan panjang untuk #${channel.name}...`,
            )}
            className="k3-input min-h-0 flex-1 resize-none rounded-xl p-3.5 text-sm leading-relaxed text-[color:var(--k3-text-primary)] focus:outline-none"
          />
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[color:var(--k3-border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => setComposerModalOpen(false)}
            className="k3-cta-secondary rounded-lg px-3 py-1.5 text-xs font-medium"
          >
            {t("Back to inline", "Kembali ke inline")}
          </button>
          <button
            type="button"
            disabled={
              sending ||
              stagingFiles ||
              (!composerText.trim() && attachments.length === 0) ||
              channel.status !== "active"
            }
            onClick={() => {
              setComposerModalOpen(false);
              void handleSend();
            }}
            className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            <span>{sending ? t("Sending...", "Mengirim...") : t("Send message", "Kirim pesan")}</span>
          </button>
        </div>
      </MotionDialog>

      <AttachmentPreviewModal
        attachment={previewChip?.att ?? null}
        initialText={previewChip?.initialText}
        initialTruncated={previewChip?.initialTruncated}
        displayPath={previewChip?.displayPath}
        isRemote={isRemote}
        onOpenWorkspaceFile={(rel, fallbacks) => handleOpenChannelWorkspaceFile(rel, undefined, fallbacks)}
        onClose={() => setPreviewChip(null)}
        onInsertIntoComposer={
          previewChip && attachments.some((item) => item.id === previewChip.att.id)
            ? (text, att) => {
                updateComposerText((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${text}` : text));
                setAttachments((prev) => prev.filter((item) => item.id !== att.id));
                delete stagedTextByIdRef.current[att.id];
                requestAnimationFrame(() => composerInputRef.current?.focus());
              }
            : undefined
        }
      />
      <VisualDiffViewerModal
        open={channelDiffModal.open}
        title={channelDiffModal.title}
        diffText={channelDiffModal.diffText}
        loading={channelDiffModal.loading}
        error={channelDiffModal.error}
        onClose={() => setChannelDiffModal((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}
