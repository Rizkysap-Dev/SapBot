import {
  type Agent,
  type AttachmentRef,
  type Channel,
  DEFAULT_PERSONAL_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  type DesktopServerProfile,
  type HostBridgeInfo,
  type InteractionRequest,
  isDarkBotHex,
  type McpServer,
  type MemorySearchHit,
  type Message,
  type MessageSearchHit,
  type MessagingBridge,
  type PersonalSettings,
  type ProviderAccount,
  type ProviderAvailability,
  type ProviderCredentialSummary,
  type QueueItem,
  type ReasoningEffort,
  type RoutineItem,
  type ServerSettings,
  type SharedKvItem,
  type ThemePalette,
  type Thread,
  type UpdateAgentInput,
  type UsageSummary,
  type VaultItem,
  type WebhookRoute,
  type Workflow,
  type WorkflowRun,
  type WsServerEvent,
} from "@sapbot/contracts";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bell,
  CalendarClock,
  ChartArea,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eraser,
  ExternalLink,
  Film,
  FolderOpen,
  GitBranch,
  HelpCircle,
  ListChecks,
  MessageSquare,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelRight,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  QrCode,
  Quote,
  Search,
  Settings,
  Sparkles,
  Store,
  Sun,
  Trash2,
  Users,
  Volume2,
  Waypoints,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AppInfo, RemoteConnectionState } from "../../shared/desktop-api.js";
import { type AdminPinPromptRequest, AdminPinUnlockModal } from "./components/AdminPinUnlockModal.js";
import { AgentModal } from "./components/AgentModal.js";
import { AutomationHubModal, type HubTab } from "./components/AutomationHubModal.js";
import { ACCENT_HEX, BotAvatar, ChannelLogo } from "./components/BotAvatar.js";
import { ChannelWorkspaceView } from "./components/ChannelWorkspaceView.js";
import { ChatComposer, type ChatComposerHandle, type ReplyQuoteTarget } from "./components/ChatComposer.js";
import { FirstRunFlow } from "./components/FirstRunFlow.js";
import { HtmlBlockCard } from "./components/HtmlBlockCard.js";
import { InteractionCards } from "./components/InteractionCards.js";
import { MarkdownBody } from "./components/MarkdownBody.js";
import {
  MotionDialog,
  MotionReveal,
  SAPBOT_EXIT_TRANSITION,
  SAPBOT_FAST_SPRING,
  suppressThemeTransitions,
  useOpenDialogCount,
} from "./components/MotionPrimitives.js";
import { PairPhoneModal } from "./components/PairPhoneModal.js";
import { ProviderModelPicker } from "./components/ProviderModelPicker.js";
import { ProvidersModal } from "./components/ProvidersModal.js";
import { RightInspector } from "./components/RightInspector.js";
import { SapBotMark } from "./components/SapBotMark.js";
import { ServerSwitcherModal } from "./components/ServerSwitcherModal.js";
import { SettingsPage } from "./components/SettingsPage.js";
import { ThreadTabsBar } from "./components/ThreadTabsBar.js";
import { WindowPagesView } from "./components/WindowPagesView.js";
import type { RailPageId } from "./components/WorkspacePageRail.js";
import { WorkspaceSidebar } from "./components/WorkspaceSidebar.js";
import { I18nProvider, useI18n } from "./i18n.js";
import {
  type BandpassPcmCaptureHandle,
  blobToBase64,
  createBandpassPcmCapture,
  encodeMonoWav16k,
  speakWithSafeFallback,
} from "./lib/voice-audio.js";
import { playTaskCompletionSound, playUiInteractionSound } from "./sound-fx.js";

const QUICK_REACTIONS = ["👍", "🚀", "🔥", "❤️"];

function isImageAttachment(att: AttachmentRef): boolean {
  const mime = att.mimeType.toLowerCase();
  const lower = att.name.toLowerCase();
  return (
    (mime.startsWith("image/") && mime !== "image/svg+xml") ||
    /\.(png|jpe?g|gif|webp|bmp|avif)$/iu.test(lower)
  );
}

function isSvgAttachment(att: AttachmentRef): boolean {
  return att.mimeType.toLowerCase() === "image/svg+xml" || /\.svg$/iu.test(att.name);
}

function isVideoAttachment(att: AttachmentRef): boolean {
  const mime = att.mimeType.toLowerCase();
  return mime.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/iu.test(att.name);
}

function mediaUrlForAttachment(att: AttachmentRef): string {
  return `sapbot-media://local?path=${encodeURIComponent(att.path)}`;
}

function StepsDrawerCard({
  toolCalls,
  reasoning,
  hasReasoning,
}: {
  toolCalls: Message["toolCalls"];
  reasoning: string;
  hasReasoning: boolean;
}) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Prevent wheel scroll inside the bounded steps drawer from chaining to the outer chat scroller.
    const handleWheel = (event: WheelEvent) => {
      if (el.scrollHeight <= el.clientHeight + 1) return;
      const atTop = el.scrollTop <= 0;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) {
        event.preventDefault();
      }
      event.stopPropagation();
    };
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, []);

  return (
    <div
      ref={scrollRef}
      data-steps-drawer="true"
      className="sapbot-matte-card max-h-80 overflow-y-auto overflow-x-hidden overscroll-contain space-y-2 rounded-2xl border p-3 text-xs"
    >
      {toolCalls.map((tool) => {
        const statusLabel =
          tool.status === "error"
            ? t("error", "galat")
            : tool.status === "completed"
              ? t("completed", "selesai")
              : t("running", "berjalan");
        const outputPreview =
          tool.output && tool.output.length > 2400
            ? `${tool.output.slice(0, 2400)}\n… (${tool.output.length - 2400} ${t("more chars", "karakter lagi")})`
            : tool.output;
        return (
          <div
            key={tool.id}
            className="space-y-1 border-b border-slate-800/40 pb-2 last:border-b-0 last:pb-0"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-mono text-[11.5px] font-medium text-slate-200">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    tool.status === "error"
                      ? "bg-[#FB2B3E]"
                      : tool.status === "completed"
                        ? "bg-[#14C16F]"
                        : "bg-[#F59312]"
                  }`}
                />
                {tool.name}
              </span>
              <span
                className={`font-mono text-[10px] ${
                  tool.status === "error" ? "text-rose-400" : "text-slate-500"
                }`}
              >
                {statusLabel}
              </span>
            </div>
            {tool.input !== undefined && (
              <pre className="ml-3.5 whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-slate-400 [overflow-wrap:anywhere]">
                {tool.input}
              </pre>
            )}
            {outputPreview && (
              <pre
                className={`ml-3.5 max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border px-2.5 py-1.5 font-mono text-[10.5px] leading-relaxed [overflow-wrap:anywhere] ${
                  tool.status === "error"
                    ? "border-rose-500/30 bg-rose-950/20 text-rose-300"
                    : "border-slate-800/80 bg-slate-950/40 text-slate-300"
                }`}
              >
                {outputPreview}
              </pre>
            )}
          </div>
        );
      })}
      {hasReasoning && (
        <pre className="whitespace-pre-wrap break-words border-t border-slate-800/70 pt-2 font-mono text-[11px] leading-relaxed text-slate-400 [overflow-wrap:anywhere]">
          {reasoning}
        </pre>
      )}
    </div>
  );
}

interface MessageCardProps {
  message: Message;
  defaultExpandSteps: boolean;
  compactActions: boolean;
  bubbleStyle: PersonalSettings["bubbleStyle"];
  userColor: string;
  onTogglePin: (messageId: string) => void;
  onReact: (messageId: string, emoji: string) => void;
  onBranchFromHere: (messageId: string) => void;
  onSpeak: (text: string) => void;
  onCopy: (text: string) => void;
  onQuoteReply: (target: ReplyQuoteTarget) => void;
  onOpenWorkspaceFile: (relativePath: string) => void;
  onOpenExternalLink: (url: string) => void;
  onOpenMediaLightbox?: (att: AttachmentRef) => void;
  onOpenContextMenu?: (message: Message, x: number, y: number) => void;
  onClearAgentError?: () => void;
  onDelete: (messageId: string) => void;
}

function MessageCard({
  message,
  defaultExpandSteps,
  compactActions,
  bubbleStyle,
  userColor,
  onTogglePin,
  onReact,
  onBranchFromHere,
  onSpeak,
  onCopy,
  onQuoteReply,
  onOpenWorkspaceFile,
  onOpenExternalLink,
  onOpenMediaLightbox,
  onOpenContextMenu,
  onClearAgentError,
  onDelete,
}: MessageCardProps) {
  const { t } = useI18n();
  const [showSteps, setShowSteps] = useState(defaultExpandSteps);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setShowSteps(defaultExpandSteps);
  }, [defaultExpandSteps]);

  useEffect(() => {
    if (!confirmDelete) return;
    const timer = setTimeout(() => setConfirmDelete(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmDelete]);

  const reactionEntries = Object.entries(message.reactions ?? {});
  const reactionBadges =
    reactionEntries.length > 0 ? (
      <div
        className={`mt-1.5 flex flex-wrap items-center gap-1 ${
          message.role === "user" ? "justify-end" : "justify-start"
        }`}
      >
        {reactionEntries.map(([emoji, actors]) => (
          <button
            type="button"
            key={emoji}
            aria-label={t(`Toggle reaction ${emoji}`, `Alihkan reaksi ${emoji}`)}
            onClick={() => onReact(message.id, emoji)}
            className="sapbot-matte-pill rounded-full border px-2 py-0.5 text-[10px] text-slate-200 hover:border-zinc-500"
          >
            {emoji} {Array.isArray(actors) ? actors.length : Number(actors) || 1}
          </button>
        ))}
      </div>
    ) : null;

  // Render hover toolbar in an out-of-flow floating pill so showing/hiding it never shifts messages.
  const actionFooter = (
    <div
      style={{
        backgroundColor: "var(--sapbot-surface, #141518)",
        borderColor: "var(--sapbot-border, #24252B)",
      }}
      className={`flex flex-wrap items-center gap-1.5 rounded-full border text-[11px] shadow-lg shadow-black/25 ${
        compactActions ? "px-2 py-0.5" : "px-2.5 py-1"
      }`}
    >
      <div className="flex flex-wrap items-center gap-0.5">
        {QUICK_REACTIONS.map((emoji) => (
          <button
            type="button"
            key={emoji}
            aria-label={t(`React with ${emoji}`, `Beri reaksi ${emoji}`)}
            onClick={() => onReact(message.id, emoji)}
            className="rounded-full px-1.5 py-0.5 text-[11px] opacity-80 transition hover:bg-slate-700/60 hover:opacity-100"
          >
            {emoji}
          </button>
        ))}
      </div>

      <span className="h-3.5 w-px bg-slate-700/70" aria-hidden="true" />

      <div className="flex flex-wrap items-center gap-1 text-slate-400">
        {message.content && (
          <>
            <button
              type="button"
              onClick={() => onCopy(message.content)}
              title={t("Copy message markdown", "Salin markdown pesan")}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:bg-slate-700/60 hover:text-slate-200"
            >
              <Copy className="h-3 w-3" />
              {t("Copy", "Salin")}
            </button>
            <button
              type="button"
              onClick={() =>
                onQuoteReply({
                  id: message.id,
                  role: message.role,
                  content: message.content.replace(/\s+/g, " ").trim().slice(0, 180),
                })
              }
              title={t("Quote reply in composer", "Kutip balasan ke kolom pesan")}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:bg-slate-700/60 hover:text-slate-100"
            >
              <Quote className="h-3 w-3" />
              {t("Quote", "Kutip")}
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => onTogglePin(message.id)}
          title={
            message.pinned ? t("Unpin message", "Lepas sematan pesan") : t("Pin message", "Sematkan pesan")
          }
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:bg-slate-700/60 ${
            message.pinned ? "text-amber-300" : "text-slate-400"
          }`}
        >
          <Pin className="h-3 w-3" />
          {message.pinned ? t("Pinned", "Disematkan") : t("Pin", "Sematkan")}
        </button>
        <button
          type="button"
          onClick={() => onBranchFromHere(message.id)}
          title={t("Branch conversation from this message", "Buat cabang percakapan dari pesan ini")}
          className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:bg-slate-700/60 hover:text-slate-100"
        >
          <GitBranch className="h-3 w-3" />
          {t("Branch", "Cabangkan")}
        </button>
        {message.content && (
          <button
            type="button"
            onClick={() => onSpeak(message.content)}
            title={t("Read aloud (macOS TTS)", "Bacakan lantang (TTS macOS)")}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:bg-slate-700/60 hover:text-emerald-300"
          >
            <Volume2 className="h-3 w-3" />
            TTS
          </button>
        )}
        {confirmDelete ? (
          <button
            type="button"
            onClick={() => {
              setConfirmDelete(false);
              onDelete(message.id);
            }}
            className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
          >
            {t("Confirm delete", "Konfirmasi hapus")}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            title={t("Delete message", "Hapus pesan")}
            aria-label={t("Delete message", "Hapus pesan")}
            className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] hover:bg-slate-700/60 hover:text-rose-400"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );

  const renderAttachmentGallery = (atts: AttachmentRef[], isUserSolid = false) => {
    if (atts.length === 0) return null;
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        {atts.map((att) => {
          if (isImageAttachment(att) || isSvgAttachment(att)) {
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => onOpenMediaLightbox?.(att)}
                title={t(`Zoom ${att.name}`, `Perbesar ${att.name}`)}
                aria-label={t(`Preview ${att.name}`, `Pratinjau ${att.name}`)}
                className="sapbot-matte-card group/media relative overflow-hidden rounded-xl border transition hover:border-zinc-500"
              >
                <img
                  src={mediaUrlForAttachment(att)}
                  alt={att.name}
                  className="max-h-56 max-w-[280px] object-contain"
                />
                <span className="absolute right-1.5 bottom-1.5 rounded bg-slate-950/80 px-1.5 py-0.5 text-[10px] text-slate-200 opacity-85 group-hover/media:opacity-100">
                  {isSvgAttachment(att) ? "SVG" : att.name}
                </span>
              </button>
            );
          }
          if (isVideoAttachment(att)) {
            return (
              <div
                key={att.id}
                className="w-full max-w-md overflow-hidden rounded-xl border border-slate-800 bg-black"
              >
                <video
                  controls
                  preload="metadata"
                  src={mediaUrlForAttachment(att)}
                  className="max-h-64 w-full"
                >
                  <track kind="captions" />
                </video>
                <div className="flex items-center gap-1.5 bg-slate-900/90 px-2.5 py-1 text-[10px] text-slate-300">
                  <Film className="h-3 w-3 text-slate-300" />
                  <span className="truncate">{att.name}</span>
                </div>
              </div>
            );
          }
          return (
            <button
              key={att.id}
              type="button"
              onClick={() => void onOpenWorkspaceFile(att.name)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition hover:brightness-110 ${
                isUserSolid
                  ? isDarkBotHex(userColor)
                    ? "bg-black/20 text-white"
                    : "bg-black/10 text-[#090A0C]"
                  : "sapbot-matte-inset border text-slate-200"
              }`}
            >
              <Paperclip className="h-3 w-3" />
              {att.name}
            </button>
          );
        })}
      </div>
    );
  };

  if (message.role === "user") {
    const isSolidUser = !message.pinned && bubbleStyle === "filled";
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: "easeOut" } }}
        className="group relative flex flex-col items-end pb-1"
        onContextMenu={(e) => {
          if (!onOpenContextMenu) return;
          e.preventDefault();
          onOpenContextMenu(message, e.clientX, e.clientY);
        }}
      >
        <div
          style={
            isSolidUser
              ? {
                  borderColor: isDarkBotHex(userColor)
                    ? userColor.toUpperCase() === "#1E1F25"
                      ? "#32343E"
                      : "transparent"
                    : "rgba(17, 18, 22, 0.14)",
                  backgroundColor: userColor,
                  color: isDarkBotHex(userColor) ? "#FFFFFF" : "#090A0C",
                }
              : undefined
          }
          className={`w-fit max-w-[78%] rounded-[18px] rounded-br-[4px] border px-4 py-2.5 text-[15px] leading-relaxed ${
            message.pinned
              ? "border-amber-500/40 bg-slate-900/90 text-slate-100"
              : bubbleStyle === "minimal"
                ? "border-slate-800 bg-slate-900/60 text-slate-100"
                : "sapbot-solid-accent sapbot-user-bubble"
          }`}
        >
          <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">
            {message.content}
          </div>
          {renderAttachmentGallery(message.attachments, isSolidUser)}
        </div>
        {reactionBadges}
        <div className="pointer-events-none absolute top-full right-0 z-30 max-w-full pt-1.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
          {actionFooter}
        </div>
      </motion.div>
    );
  }

  const hasReasoning = message.reasoning.trim().length > 0;
  const hasTools = message.toolCalls.length > 0;
  const hasSteps = hasReasoning || hasTools;
  const stepCount = message.toolCalls.length + (hasReasoning && !hasTools ? 1 : 0);
  const hasErrorStep = message.toolCalls.some((tc) => tc.status === "error");

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: "easeOut" } }}
      className="group flex flex-col items-start space-y-2 pb-1"
      onContextMenu={(e) => {
        if (!onOpenContextMenu) return;
        e.preventDefault();
        onOpenContextMenu(message, e.clientX, e.clientY);
      }}
    >
      {/* Paper 7K-0 / GR-0 Compact Inline Working Steps Pill */}
      {hasSteps && (
        <div className="w-full max-w-3xl space-y-2">
          <button
            type="button"
            onClick={() => setShowSteps((v) => !v)}
            aria-expanded={showSteps}
            className="sapbot-matte-pill sapbot-press inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11.5px] font-medium text-slate-300 transition hover:border-zinc-500 hover:text-slate-100"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                hasErrorStep
                  ? "bg-[#FB2B3E]"
                  : message.status === "streaming"
                    ? "animate-pulse bg-[var(--sapbot-text)]"
                    : "bg-[#14C16F]"
              }`}
            />
            <span>
              {message.status === "streaming"
                ? t(`Working · ${stepCount} steps`, `Bekerja · ${stepCount} langkah`)
                : t(`${stepCount} steps`, `${stepCount} langkah`)}
            </span>
            {showSteps ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          </button>

          <AnimatePresence initial={false}>
            {showSteps && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto", transition: SAPBOT_FAST_SPRING }}
                exit={{ opacity: 0, height: 0, transition: SAPBOT_EXIT_TRANSITION }}
                className="overflow-hidden"
              >
                <StepsDrawerCard
                  toolCalls={message.toolCalls}
                  reasoning={message.reasoning}
                  hasReasoning={hasReasoning}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      <div className="relative w-full max-w-3xl">
        <div
          className={`w-full space-y-2 rounded-[18px] rounded-bl-[4px] border px-4 py-3.5 ${
            message.pinned
              ? "sapbot-matte-card border-amber-500/40"
              : bubbleStyle === "minimal"
                ? "border-transparent bg-transparent px-1"
                : "sapbot-matte-card"
          }`}
        >
          {message.content ? (
            <MarkdownBody
              content={message.content}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
              onOpenExternalLink={onOpenExternalLink}
            />
          ) : message.status === "streaming" ? (
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1" aria-hidden="true">
                <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-zinc-400" />
                <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-zinc-400" />
                <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-zinc-400" />
              </span>
              {t("Thinking...", "Sedang berpikir...")}
            </div>
          ) : null}

          {message.blocks && message.blocks.length > 0 && (
            <div className="space-y-2 pt-1">
              {message.blocks.map((block) => (
                <HtmlBlockCard key={block.id} block={block} />
              ))}
            </div>
          )}

          {renderAttachmentGallery(message.attachments, false)}

          {message.errorMessage && (
            <div className="flex items-start justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              <div className="flex min-w-0 items-start gap-2">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span className="break-words [overflow-wrap:anywhere]">{message.errorMessage}</span>
              </div>
              {onClearAgentError && (
                <button
                  type="button"
                  onClick={onClearAgentError}
                  title={t("Clear agent attention status", "Hapus status butuh perhatian")}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-400/30 bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-medium text-rose-100 transition hover:bg-rose-500/30"
                >
                  <X className="h-3 w-3" />
                  <span>{t("Dismiss", "Bersihkan")}</span>
                </button>
              )}
            </div>
          )}

          {message.status === "interrupted" && (
            <div className="text-[11px] font-medium text-amber-400">
              {t("Interrupted by user", "Dihentikan oleh pengguna")}
            </div>
          )}

          {reactionBadges}
        </div>

        <div className="pointer-events-none absolute top-full left-0 z-30 max-w-full pt-1.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
          {actionFooter}
        </div>
      </div>
    </motion.div>
  );
}

const MemoizedMessageCard = memo(MessageCard);

const LOGO_COLOR_HEX: Record<PersonalSettings["logoColor"], string> = {
  emerald: "#2CE58B",
  violet: "#A67BFF",
  sky: "#3B9EFF",
  amber: "#FF9829",
  rose: "#FF4D8D",
  cyan: "#29E0D4",
};

export function App() {
  const [activePage, setActivePage] = useState<RailPageId>("agents");
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);

  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [pinnedOnlyFilter, setPinnedOnlyFilter] = useState(false);

  const [threads, setThreads] = useState<Thread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [pendingInteractions, setPendingInteractions] = useState<InteractionRequest[]>([]);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [credentials, setCredentials] = useState<ProviderCredentialSummary[]>([]);
  const [providerAccounts, setProviderAccounts] = useState<ProviderAccount[]>([]);
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [bridgeInfo, setBridgeInfo] = useState<HostBridgeInfo | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);

  const [themes, setThemes] = useState<ThemePalette[]>([]);
  const [activeThemeId, setActiveThemeId] = useState<string>("horizon-matte-dark");
  const [personalSettings, setPersonalSettings] = useState<PersonalSettings>(DEFAULT_PERSONAL_SETTINGS);
  const [serverSettings, setServerSettings] = useState<ServerSettings>(DEFAULT_SERVER_SETTINGS);

  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRoute[]>([]);
  const [bridges, setBridges] = useState<MessagingBridge[]>([]);
  const [sharedKv, setSharedKv] = useState<SharedKvItem[]>([]);

  const composerRef = useRef<ChatComposerHandle | null>(null);
  const inspectorBrowserSlotRef = useRef<HTMLDivElement | null>(null);
  const [forceBrowserPageNonce, setForceBrowserPageNonce] = useState(0);
  const [forceMemoryPageNonce, setForceMemoryPageNonce] = useState(0);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const suppressNextAutoScrollRef = useRef(false);
  const [replyTarget, setReplyTarget] = useState<ReplyQuoteTarget | null>(null);
  const [attachments, setAttachments] = useState<AttachmentRef[]>([]);
  const [dictating, setDictating] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [dictationSeconds, setDictationSeconds] = useState(0);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [headerSearchOpen, setHeaderSearchOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [modelBarOpen, setModelBarOpen] = useState(false);
  const [externalFileRequest, setExternalFileRequest] = useState<{ path: string; nonce: number } | null>(
    null,
  );
  const [externalBrowserRequest, setExternalBrowserRequest] = useState<{ url: string; nonce: number } | null>(
    null,
  );
  const [systemPrefersLight, setSystemPrefersLight] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: light)").matches
      : false,
  );
  const workspaceBootstrappedRef = useRef(false);
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [providersModalOpen, setProvidersModalOpen] = useState(false);
  const [pairModalOpen, setPairModalOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notificationsPopoverRef = useRef<HTMLDivElement | null>(null);
  const [serverSwitcherOpen, setServerSwitcherOpen] = useState(false);
  const [remoteState, setRemoteState] = useState<RemoteConnectionState | null>(null);
  const prevServerIdRef = useRef<string | null>(null);
  const [remoteProfiles, setRemoteProfiles] = useState<DesktopServerProfile[]>([]);
  const [hubModalOpen, setHubModalOpen] = useState(false);
  const [hubInitialTab, setHubInitialTab] = useState<HubTab>("mcp");
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [ftsMessages, setFtsMessages] = useState<MessageSearchHit[]>([]);
  const [ftsMemories, setFtsMemories] = useState<MemorySearchHit[]>([]);
  const [ftsSearching, setFtsSearching] = useState(false);
  const [sideQuestionOpen, setSideQuestionOpen] = useState(false);

  useEffect(() => {
    const q = globalSearchQuery.trim();
    if (!globalSearchOpen || !selectedAgentId || q.length < 2) {
      setFtsMessages([]);
      setFtsMemories([]);
      setFtsSearching(false);
      return;
    }
    let cancelled = false;
    setFtsSearching(true);
    const timer = setTimeout(() => {
      void Promise.all([
        window.sapbot.searchMessagesFts(selectedAgentId, q, { limit: 25 }).catch(() => []),
        window.sapbot.searchMemoriesFts(selectedAgentId, q, { limit: 15 }).catch(() => []),
      ])
        .then(([msgHits, memHits]) => {
          if (cancelled) return;
          setFtsMessages(msgHits);
          setFtsMemories(memHits);
        })
        .finally(() => {
          if (!cancelled) setFtsSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [globalSearchOpen, globalSearchQuery, selectedAgentId]);
  const [sideQuestionPrompt, setSideQuestionPrompt] = useState("");
  const [sideQuestionAnswer, setSideQuestionAnswer] = useState<string | null>(null);
  const [sideQuestionLoading, setSideQuestionLoading] = useState(false);
  const [unreadAgentIds, setUnreadAgentIds] = useState<Set<string>>(() => new Set());
  const [unreadChannelIds, setUnreadChannelIds] = useState<Set<string>>(() => new Set());
  const [teachingTaskActive, setTeachingTaskActive] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<{ att: AttachmentRef; zoom: number } | null>(null);
  const [contextMenuState, setContextMenuState] = useState<{
    message: Message;
    x: number;
    y: number;
  } | null>(null);
  const [confirmContextDelete, setConfirmContextDelete] = useState(false);
  const [allPinsOpen, setAllPinsOpen] = useState(false);
  const [allPinsList, setAllPinsList] = useState<Array<Message & { threadTitle: string }>>([]);
  const [editingQueueId, setEditingQueueId] = useState<string | null>(null);
  const [editingQueueDraft, setEditingQueueDraft] = useState("");
  const [confirmClearThread, setConfirmClearThread] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [loadingThreadMessages, setLoadingThreadMessages] = useState(false);
  const [adminPinPromptState, setAdminPinPromptState] = useState<{
    request: AdminPinPromptRequest;
    resolve: (result: { pin: string; saveToProfile?: boolean } | null) => void;
  } | null>(null);
  const adminPinPromptRef = useRef(adminPinPromptState);
  adminPinPromptRef.current = adminPinPromptState;
  const openDialogCount = useOpenDialogCount();

  useEffect(() => {
    const remote = window.sapbot?.remote;
    if (!remote?.setAdminPinPrompter) return;
    const unregister = remote.setAdminPinPrompter((context) => {
      return new Promise<{ pin: string; saveToProfile?: boolean } | null>((resolve) => {
        adminPinPromptRef.current?.resolve(null);
        setAdminPinPromptState({ request: context, resolve });
      });
    });
    return () => {
      unregister();
      adminPinPromptRef.current?.resolve(null);
      setAdminPinPromptState(null);
    };
  }, []);

  useEffect(() => {
    void selectedAgentId;
    void selectedThreadId;
    setReplyTarget(null);
    setConfirmClearThread(false);
  }, [selectedAgentId, selectedThreadId]);

  useEffect(() => {
    setConfirmContextDelete(false);
  }, [contextMenuState]);

  useEffect(() => {
    if (!confirmClearThread) return;
    const timer = setTimeout(() => setConfirmClearThread(false), 4500);
    return () => clearTimeout(timer);
  }, [confirmClearThread]);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setGlobalSearchOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setGlobalSearchOpen(false);
        setSideQuestionOpen(false);
        setLightboxMedia(null);
        setContextMenuState(null);
        setConfirmContextDelete(false);
        setAllPinsOpen(false);
        setHeaderMenuOpen(false);
        setNotificationsOpen(false);
        setConfirmClearThread(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!notificationsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (notificationsPopoverRef.current && target && !notificationsPopoverRef.current.contains(target)) {
        setNotificationsOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [notificationsOpen]);

  useEffect(() => {
    const unsubscribeHud = window.sapbot.onHudFocusAgent((agentId) => {
      setSelectedChannelId(null);
      setSelectedAgentId(agentId);
      setUnreadAgentIds((prev) => {
        if (!prev.has(agentId)) return prev;
        const next = new Set(prev);
        next.delete(agentId);
        return next;
      });
      setActivePage("agents");
    });
    return unsubscribeHud;
  }, []);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollInnerRef = useRef<HTMLDivElement | null>(null);
  const pendingPrependScrollRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const isNearBottomRef = useRef(true);
  const dictationCaptureRef = useRef<BandpassPcmCaptureHandle | null>(null);
  const stopDictationFnRef = useRef<(() => void) | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const speechRecognitionRef = useRef<{ stop: () => void } | null>(null);
  const speechRecognitionTextRef = useRef("");
  const dictationTimerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const usageRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (usageRefreshTimerRef.current) {
        clearTimeout(usageRefreshTimerRef.current);
        usageRefreshTimerRef.current = null;
      }
      if (dictationTimerIntervalRef.current) {
        clearInterval(dictationTimerIntervalRef.current);
        dictationTimerIntervalRef.current = null;
      }
      stopDictationFnRef.current = null;
      if (dictationCaptureRef.current) {
        void dictationCaptureRef.current.stop().catch(() => {});
        dictationCaptureRef.current = null;
      }
      if (speechRecognitionRef.current) {
        try {
          speechRecognitionRef.current.stop();
        } catch {
          // Ignore speech recognition stop errors
        }
        speechRecognitionRef.current = null;
      }
      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) {
          track.stop();
        }
        mediaStreamRef.current = null;
      }
    };
  }, []);
  const t = useCallback(
    (en: string, id: string) => (personalSettings.language === "id" ? id : en),
    [personalSettings.language],
  );
  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );
  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) ?? null,
    [channels, selectedChannelId],
  );
  const selectedThread = useMemo(
    () => threads.find((t) => t.id === selectedThreadId) ?? null,
    [threads, selectedThreadId],
  );
  const activeTheme = useMemo(
    () => themes.find((t) => t.id === activeThemeId) ?? themes[0] ?? null,
    [themes, activeThemeId],
  );
  const effectiveAppearance: "dark" | "light" =
    personalSettings.appearanceMode === "system"
      ? systemPrefersLight
        ? "light"
        : "dark"
      : personalSettings.appearanceMode;
  const effectiveChatBubbleColor = selectedAgent
    ? effectiveAppearance === "light"
      ? (personalSettings.chatColorLight ??
        selectedAgent.chatColorLight ??
        personalSettings.chatColor ??
        selectedAgent.chatColor ??
        ACCENT_HEX[selectedAgent.accent])
      : (personalSettings.chatColor ?? selectedAgent.chatColor ?? ACCENT_HEX[selectedAgent.accent])
    : (personalSettings.chatColor ?? (effectiveAppearance === "light" ? "#111216" : "#1E1F25"));
  const effectiveTheme = useMemo(() => {
    if (activeTheme && activeTheme.appearance === effectiveAppearance) {
      return activeTheme;
    }
    return themes.find((item) => item.appearance === effectiveAppearance) ?? activeTheme;
  }, [activeTheme, themes, effectiveAppearance]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = (event: MediaQueryListEvent) => setSystemPrefersLight(event.matches);
    setSystemPrefersLight(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.theme = effectiveAppearance;
    document.documentElement.classList.toggle("dark", effectiveAppearance === "dark");
    document.documentElement.classList.toggle("light", effectiveAppearance === "light");
    document.documentElement.style.colorScheme = effectiveAppearance;
    const canvasBg = personalSettings.transparentWindow
      ? "transparent"
      : (effectiveTheme?.colors.canvas ?? (effectiveAppearance === "light" ? "#ECEEF2" : "#08090A"));
    document.documentElement.style.backgroundColor = canvasBg;
    document.body.style.backgroundColor = canvasBg;
    document.body.style.color =
      effectiveTheme?.colors.text ?? (effectiveAppearance === "light" ? "#0F1013" : "#F4F4F5");
  }, [effectiveAppearance, effectiveTheme, personalSettings.transparentWindow]);

  useEffect(() => {
    try {
      window.localStorage.setItem("sapbot.language", personalSettings.language);
    } catch {
      // Ignore storage failures
    }
  }, [personalSettings.language]);

  const refreshChannels = useCallback(async () => {
    const chList = await window.sapbot.listChannels();
    setChannels(chList);
  }, []);

  const refreshAutomationData = useCallback(async () => {
    const currentAgents = await window.sapbot.listAgents();
    setAgents(currentAgents);
    const routineLists = await Promise.all(currentAgents.map((a) => window.sapbot.listRoutines(a.id)));
    const [
      mcpList,
      vaultList,
      wfList,
      wfRunList,
      whList,
      bridgeList,
      kvList,
      provList,
      credList,
      acctList,
      usage,
    ] = await Promise.all([
      window.sapbot.listMcpServers(),
      window.sapbot.listVaultItems(),
      window.sapbot.listWorkflows(),
      window.sapbot.listWorkflowRuns(),
      window.sapbot.listWebhooks(),
      window.sapbot.listBridges(),
      window.sapbot.listSharedKv(),
      window.sapbot.listProviders(),
      window.sapbot.listCredentials(),
      window.sapbot.listProviderAccounts(),
      window.sapbot.getUsageSummary(30),
    ]);
    setRoutines(routineLists.flat());
    setMcpServers(mcpList);
    setVaultItems(vaultList);
    setWorkflows(wfList);
    setWorkflowRuns(wfRunList);
    setWebhooks(whList);
    setBridges(bridgeList);
    setSharedKv(kvList);
    setProviders(provList);
    setCredentials(credList);
    setProviderAccounts(acctList);
    setUsageSummary(usage);
  }, []);

  const loadMetadata = useCallback(async () => {
    const [info, bridge, chList, themeList, currThemeId, personal, server] = await Promise.all([
      window.sapbot.getAppInfo(),
      window.sapbot.getBridgeInfo(),
      window.sapbot.listChannels(),
      window.sapbot.listThemes(),
      window.sapbot.getActiveThemeId(),
      window.sapbot.getPersonalSettings(),
      window.sapbot.getServerSettings(),
    ]);
    if (window.sapbot.remote) {
      const [connState, profilesRes] = await Promise.all([
        window.sapbot.remote.getConnectionState().catch(() => null),
        window.sapbot.remote.listProfiles().catch(() => ({ activeServerId: "local", profiles: [] })),
      ]);
      if (connState) {
        prevServerIdRef.current = connState.activeServerId;
        setRemoteState(connState);
      }
      setRemoteProfiles(profilesRes.profiles);
    }
    setAppInfo(info);
    setBridgeInfo(bridge);
    setChannels(chList);
    setThemes(themeList);
    setActiveThemeId(currThemeId);
    setPersonalSettings(personal);
    setServerSettings(server);
    await refreshAutomationData();
    return { channels: chList, personal, themes: themeList, activeThemeId: currThemeId };
  }, [refreshAutomationData]);

  const refreshProviders = useCallback(async (forceRefresh = false) => {
    const [provList, credList, acctList] = await Promise.all([
      window.sapbot.listProviders(forceRefresh ? { forceRefresh: true } : undefined),
      window.sapbot.listCredentials(),
      window.sapbot.listProviderAccounts(),
    ]);
    setProviders(provList);
    setCredentials(credList);
    setProviderAccounts(acctList);
  }, []);

  const activeServerId = remoteState?.activeServerId ?? "local";

  const reloadForServerSwitch = useCallback(async () => {
    setThreads([]);
    setMessages([]);
    setQueueItems([]);
    setPendingInteractions([]);
    setSelectedThreadId(null);
    try {
      const [nextAgents] = await Promise.all([window.sapbot.listAgents(), loadMetadata()]);
      setAgents(nextAgents);
      setSelectedChannelId(null);
      const firstAgent = nextAgents[0] ?? null;
      setSelectedAgentId(firstAgent?.id ?? null);
      setSelectedThreadId(firstAgent?.activeThreadId ?? null);
      setBannerError(null);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to reload active server workspace.");
    }
  }, [loadMetadata]);

  useEffect(() => {
    if (!window.sapbot?.remote) return;
    return window.sapbot.remote.onConnectionState((state) => {
      setRemoteState(state);
      void window.sapbot.remote
        ?.listProfiles()
        .then((res) => setRemoteProfiles(res.profiles))
        .catch(() => {});
    });
  }, []);

  useEffect(() => {
    const nextServerId = remoteState?.activeServerId;
    if (!nextServerId) return;
    if (prevServerIdRef.current === null) {
      prevServerIdRef.current = nextServerId;
      return;
    }
    if (prevServerIdRef.current !== nextServerId) {
      prevServerIdRef.current = nextServerId;
      void reloadForServerSwitch();
    }
  }, [remoteState?.activeServerId, reloadForServerSwitch]);

  useEffect(() => {
    if (!window.sapbot) {
      setBannerError("SapBot preload bridge failed to initialize.");
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [initialAgents, meta] = await Promise.all([window.sapbot.listAgents(), loadMetadata()]);
        if (cancelled) return;
        setAgents(initialAgents);

        let restored = false;
        if (meta.personal.restoreLastWorkspace) {
          try {
            const activeSrv =
              (await window.sapbot.remote?.getConnectionState().catch(() => null))?.activeServerId ?? "local";
            const raw =
              window.localStorage.getItem(`sapbot.lastWorkspace.${activeSrv}`) ??
              (activeSrv === "local" ? window.localStorage.getItem("sapbot.lastWorkspace") : null);
            if (raw) {
              const saved = JSON.parse(raw) as {
                agentId?: string | null;
                threadId?: string | null;
                channelId?: string | null;
              };
              if (saved.channelId && meta.channels.some((c) => c.id === saved.channelId)) {
                setSelectedChannelId(saved.channelId);
                setSelectedAgentId(null);
                setSelectedThreadId(null);
                restored = true;
              } else if (saved.agentId) {
                const matched = initialAgents.find((a) => a.id === saved.agentId);
                if (matched) {
                  setSelectedChannelId(null);
                  setSelectedAgentId(matched.id);
                  setSelectedThreadId(saved.threadId ?? matched.activeThreadId ?? null);
                  restored = true;
                }
              }
            }
          } catch {
            // Ignore corrupt workspace cache
          }
        }

        if (!restored && initialAgents[0]) {
          setSelectedAgentId(initialAgents[0].id);
          setSelectedThreadId(initialAgents[0].activeThreadId ?? null);
        }
        workspaceBootstrappedRef.current = true;
      } catch (err) {
        if (!cancelled) {
          setBannerError(err instanceof Error ? err.message : "Failed to load SapBot workspace");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadMetadata]);

  useEffect(() => {
    if (!workspaceBootstrappedRef.current) return;
    const storageKey = `sapbot.lastWorkspace.${activeServerId}`;
    try {
      if (personalSettings.restoreLastWorkspace) {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify({
            agentId: selectedAgentId,
            threadId: selectedThreadId,
            channelId: selectedChannelId,
          }),
        );
      } else {
        window.localStorage.removeItem(storageKey);
      }
    } catch {
      // Ignore storage quota issues
    }
  }, [
    activeServerId,
    personalSettings.restoreLastWorkspace,
    selectedAgentId,
    selectedThreadId,
    selectedChannelId,
  ]);

  const selectedAgentIdRef = useRef(selectedAgentId);
  selectedAgentIdRef.current = selectedAgentId;
  const selectedChannelIdRef = useRef(selectedChannelId);
  selectedChannelIdRef.current = selectedChannelId;
  const selectedThreadIdRef = useRef(selectedThreadId);
  selectedThreadIdRef.current = selectedThreadId;
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const personalSettingsRef = useRef(personalSettings);
  personalSettingsRef.current = personalSettings;
  const liveVoiceUserMessageIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    void activeServerId;
    if (!selectedAgentId) {
      setThreads([]);
      setQueueItems([]);
      setPendingInteractions([]);
      return;
    }
    let cancelled = false;
    const targetAgentId = selectedAgentId;
    void (async () => {
      try {
        const [agentThreads, pending, interactions] = await Promise.all([
          window.sapbot.listThreads(targetAgentId),
          window.sapbot.listQueue(targetAgentId),
          window.sapbot.listInteractions(targetAgentId),
        ]);
        if (cancelled || selectedAgentIdRef.current !== targetAgentId) return;
        setThreads(agentThreads);
        setQueueItems(pending);
        setPendingInteractions(interactions.filter((item) => item.status === "pending"));
        const visibleThreads = agentThreads.filter((t) => !t.isHidden);
        const currentThreadId = selectedThreadIdRef.current;
        const currentAgent = agentsRef.current.find((a) => a.id === targetAgentId);
        const targetThread =
          agentThreads.find((t) => t.id === currentThreadId)?.id ??
          visibleThreads.find((t) => t.id === currentAgent?.activeThreadId)?.id ??
          visibleThreads[0]?.id ??
          agentThreads[0]?.id ??
          null;
        setSelectedThreadId(targetThread);
      } catch (err) {
        if (!cancelled) {
          setBannerError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedAgentId, activeServerId]);

  useEffect(() => {
    void activeServerId;
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    setLoadingEarlier(false);
    if (!selectedThreadId) {
      setMessages([]);
      setHasEarlierMessages(false);
      setLoadingThreadMessages(false);
      return;
    }
    let cancelled = false;
    const targetThreadId = selectedThreadId;
    setLoadingThreadMessages(true);
    void window.sapbot
      .readMessageWindow(targetThreadId, { limit: 61 })
      .then((loaded) => {
        if (cancelled || selectedThreadIdRef.current !== targetThreadId) return;
        if (loaded.length > 60) {
          setHasEarlierMessages(true);
          setMessages(loaded.slice(loaded.length - 60));
        } else {
          setHasEarlierMessages(false);
          setMessages(loaded);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setBannerError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled && selectedThreadIdRef.current === targetThreadId) {
          setLoadingThreadMessages(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedThreadId, activeServerId]);

  useEffect(() => {
    if (!window.sapbot) return;
    const unsubscribe = window.sapbot.onStreamEvent((event: WsServerEvent) => {
      const currentAgentId = selectedAgentIdRef.current;
      const currentThreadId = selectedThreadIdRef.current;
      const currentPersonal = personalSettingsRef.current;

      if (event.type === "agent.upserted") {
        setAgents((prev) => {
          const exists = prev.some((a) => a.id === event.agent.id);
          return exists
            ? prev.map((a) => (a.id === event.agent.id ? event.agent : a))
            : [...prev, event.agent];
        });
        return;
      }

      if (event.type === "agent.deleted") {
        const remaining = agentsRef.current.filter((a) => a.id !== event.agentId);
        setAgents(remaining);
        if (currentAgentId === event.agentId) {
          const fallback = remaining[0] ?? null;
          setSelectedAgentId(fallback?.id ?? null);
          setSelectedThreadId(fallback?.activeThreadId ?? null);
          if (!fallback) {
            setThreads([]);
            setMessages([]);
            setQueueItems([]);
          }
        }
        return;
      }

      if (event.type === "channel.upserted") {
        setChannels((prev) => {
          const exists = prev.some((c) => c.id === event.channel.id);
          return exists
            ? prev.map((c) => (c.id === event.channel.id ? event.channel : c))
            : [...prev, event.channel];
        });
        return;
      }

      if (event.type === "channel.deleted") {
        setChannels((prev) => prev.filter((c) => c.id !== event.channelId));
        setSelectedChannelId((curr) => (curr === event.channelId ? null : curr));
        return;
      }

      if (event.type === "thread.upserted") {
        if (event.thread.agentId === currentAgentId) {
          setThreads((prev) => {
            const exists = prev.some((t) => t.id === event.thread.id);
            return exists
              ? prev.map((t) => (t.id === event.thread.id ? event.thread : t))
              : [event.thread, ...prev];
          });
        }
        return;
      }

      if (event.type === "queue.updated" && event.agentId === currentAgentId) {
        setQueueItems(event.items);
        return;
      }

      if (event.type === "message.created") {
        if (
          event.message.role === "assistant" &&
          (event.message.agentId !== currentAgentId || selectedChannelIdRef.current !== null)
        ) {
          setUnreadAgentIds((prev) => {
            if (prev.has(event.message.agentId)) return prev;
            const next = new Set(prev);
            next.add(event.message.agentId);
            return next;
          });
        }
        if (event.message.threadId === currentThreadId) {
          setMessages((prev) =>
            prev.some((m) => m.id === event.message.id) ? prev : [...prev, event.message],
          );
        }
        return;
      }

      if (event.type === "channel.message") {
        if (event.message.channelId !== selectedChannelIdRef.current) {
          setUnreadChannelIds((prev) => {
            if (prev.has(event.message.channelId)) return prev;
            const next = new Set(prev);
            next.add(event.message.channelId);
            return next;
          });
        }
        return;
      }

      if (event.type === "message.delta" && event.threadId === currentThreadId) {
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== event.messageId) return msg;
            const incomingTool = event.toolCall;
            const nextToolCalls = incomingTool
              ? (() => {
                  const idx = msg.toolCalls.findIndex((t) => t.id === incomingTool.id);
                  if (idx >= 0) {
                    const copy = [...msg.toolCalls];
                    copy[idx] = incomingTool;
                    return copy;
                  }
                  return [...msg.toolCalls, incomingTool];
                })()
              : msg.toolCalls;

            return {
              ...msg,
              content: event.textDelta ? msg.content + event.textDelta : msg.content,
              reasoning: event.reasoningDelta ? msg.reasoning + event.reasoningDelta : msg.reasoning,
              toolCalls: nextToolCalls,
            };
          }),
        );
        return;
      }

      if (event.type === "message.completed") {
        const replyId = event.replyToMessageId;
        const isLiveVoiceTurn = Boolean(replyId && liveVoiceUserMessageIdsRef.current.has(replyId));
        if (replyId) {
          liveVoiceUserMessageIdsRef.current.delete(replyId);
        }
        const isHudVoiceTurn = Boolean(event.voiceTurn) && !isLiveVoiceTurn;
        if (
          event.message.role === "assistant" &&
          event.message.status === "completed" &&
          !currentPersonal.serverMuted
        ) {
          playTaskCompletionSound(currentPersonal.taskSound);
          const shouldAutoSpeak =
            isLiveVoiceTurn ||
            (currentPersonal.readRepliesAloud &&
              !isHudVoiceTurn &&
              event.message.threadId === currentThreadId);
          if (shouldAutoSpeak && event.message.content.trim()) {
            void (async () => {
              const lang: "id" | "en" =
                currentPersonal.spokenLanguage === "id" ||
                (currentPersonal.spokenLanguage === "auto" && currentPersonal.language === "id")
                  ? "id"
                  : "en";
              const res = await speakWithSafeFallback(window.sapbot, event.message.content, {
                language: lang,
                speechSpeed: currentPersonal.speechSpeed,
              }).catch((err) => ({
                ok: false,
                engine: "error" as const,
                error: err instanceof Error ? err.message : "TTS failed",
              }));
              if (!res.ok && res.error && res.error !== "Speech cancelled.") {
                setBannerError(res.error);
              }
            })().finally(() => {
              if (isLiveVoiceTurn && personalSettingsRef.current.liveVoiceMode) {
                window.dispatchEvent(new CustomEvent("sapbot:live-voice-rearm"));
              }
            });
          }
        }
        if (event.message.threadId === currentThreadId) {
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === event.message.id);
            return exists
              ? prev.map((m) => (m.id === event.message.id ? event.message : m))
              : [...prev, event.message];
          });
        }
        return;
      }

      if (event.type === "message.block" && event.threadId === currentThreadId) {
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== event.messageId) return msg;
            const current = msg.blocks ?? [];
            const exists = current.some((b) => b.id === event.block.id);
            return {
              ...msg,
              blocks: exists
                ? current.map((b) => (b.id === event.block.id ? event.block : b))
                : [...current, event.block],
            };
          }),
        );
        return;
      }

      if (event.type === "interaction.requested") {
        setPendingInteractions((prev) => [
          ...prev.filter((i) => i.id !== event.interaction.id),
          event.interaction,
        ]);
        return;
      }

      if (event.type === "interaction.resolved") {
        setPendingInteractions((prev) => prev.filter((i) => i.id !== event.interactionId));
        return;
      }

      if (event.type === "bridge.upserted") {
        setBridges((prev) => {
          const exists = prev.some((b) => b.id === event.bridge.id);
          return exists
            ? prev.map((b) => (b.id === event.bridge.id ? event.bridge : b))
            : [...prev, event.bridge];
        });
        return;
      }

      if (event.type === "usage.recorded") {
        if (usageRefreshTimerRef.current) {
          clearTimeout(usageRefreshTimerRef.current);
        }
        usageRefreshTimerRef.current = setTimeout(() => {
          usageRefreshTimerRef.current = null;
          if (unmountedRef.current) return;
          void window.sapbot
            .getUsageSummary(30)
            .then((summary) => {
              if (!unmountedRef.current) setUsageSummary(summary);
            })
            .catch(() => {});
        }, 500);
        return;
      }

      if (event.type === "mcp.updated") {
        setMcpServers((prev) => {
          const exists = prev.some((s) => s.id === event.server.id);
          return exists
            ? prev.map((s) => (s.id === event.server.id ? event.server : s))
            : [...prev, event.server];
        });
        return;
      }

      if (event.type === "workflow.run.updated") {
        setWorkflowRuns((prev) => {
          const exists = prev.some((r) => r.id === event.run.id);
          return exists ? prev.map((r) => (r.id === event.run.id ? event.run : r)) : [event.run, ...prev];
        });
        return;
      }

      if (event.type === "routine.updated") {
        if (event.routine) {
          const nextRoutine = event.routine;
          setRoutines((prev) => {
            const exists = prev.some((r) => r.id === nextRoutine.id);
            return exists
              ? prev.map((r) => (r.id === nextRoutine.id ? nextRoutine : r))
              : [...prev, nextRoutine];
          });
        } else {
          void window.sapbot
            .listRoutines(event.agentId)
            .then((agentRoutines) => {
              if (!unmountedRef.current) {
                setRoutines((prev) => [...prev.filter((r) => r.agentId !== event.agentId), ...agentRoutines]);
              }
            })
            .catch(() => {});
        }
        return;
      }

      if (event.type === "turn.error" && event.agentId === currentAgentId) {
        setBannerError(event.error);
      }
    });
    return unsubscribe;
  }, []);

  const lastMessage = messages[messages.length - 1];
  const lastMessageContent = lastMessage?.content ?? "";
  const lastMessageReasoning = lastMessage?.reasoning ?? "";
  const lastMessageToolCount = lastMessage?.toolCalls.length ?? 0;
  const lastMessageBlockCount = lastMessage?.blocks?.length ?? 0;
  const lastMessageError = lastMessage?.errorMessage ?? "";
  const lastMessageStatus = lastMessage?.status ?? "";
  const pendingInteractionCount = pendingInteractions.length;

  useLayoutEffect(() => {
    const pending = pendingPrependScrollRef.current;
    const scroller = chatScrollRef.current;
    if (pending && scroller) {
      pendingPrependScrollRef.current = null;
      scroller.scrollTop = pending.scrollTop + (scroller.scrollHeight - pending.scrollHeight);
    }
  }, [messages]);

  useEffect(() => {
    void lastMessageContent;
    void lastMessageReasoning;
    void lastMessageToolCount;
    void lastMessageBlockCount;
    void lastMessageError;
    void lastMessageStatus;
    void pendingInteractionCount;
    void loadingThreadMessages;
    if (suppressNextAutoScrollRef.current) {
      suppressNextAutoScrollRef.current = false;
      return;
    }
    if (!isNearBottomRef.current) return;
    const scroller = chatScrollRef.current;
    if (scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    } else {
      bottomRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    }
  }, [
    messages.length,
    lastMessageContent,
    lastMessageReasoning,
    lastMessageToolCount,
    lastMessageBlockCount,
    lastMessageError,
    lastMessageStatus,
    pendingInteractionCount,
    loadingThreadMessages,
  ]);

  useEffect(() => {
    const inner = scrollInnerRef.current;
    if (!inner || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (suppressNextAutoScrollRef.current || !isNearBottomRef.current) return;
      const scroller = chatScrollRef.current;
      if (scroller) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, [selectedThreadId, selectedAgentId]);

  const handleUpdatePersonal = async (patch: Partial<PersonalSettings>) => {
    try {
      const updated = await window.sapbot.updatePersonalSettings(patch);
      if (patch.appearanceMode) {
        const targetAppearance: "dark" | "light" =
          patch.appearanceMode === "system" ? (systemPrefersLight ? "light" : "dark") : patch.appearanceMode;
        const currentTheme = themes.find((item) => item.id === activeThemeId);
        if (currentTheme) {
          try {
            window.localStorage.setItem(`sapbot.lastTheme.${currentTheme.appearance}`, currentTheme.id);
          } catch {
            // ignore storage errors
          }
        }
        let nextThemeId: string | null = null;
        if (!currentTheme || currentTheme.appearance !== targetAppearance) {
          let preferredId: string | null = null;
          try {
            preferredId = window.localStorage.getItem(`sapbot.lastTheme.${targetAppearance}`);
          } catch {
            preferredId = null;
          }
          const fallbackTheme =
            (preferredId
              ? themes.find((item) => item.id === preferredId && item.appearance === targetAppearance)
              : null) ?? themes.find((item) => item.appearance === targetAppearance);
          if (fallbackTheme) {
            nextThemeId = await window.sapbot.setActiveThemeId(fallbackTheme.id);
          }
        }
        suppressThemeTransitions(() => {
          setPersonalSettings(updated);
          if (nextThemeId) setActiveThemeId(nextThemeId);
        });
        return;
      }
      setPersonalSettings(updated);
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to update personal settings", "Gagal memperbarui pengaturan pribadi"),
      );
    }
  };

  const handleSelectTheme = async (themeId: string) => {
    try {
      const id = await window.sapbot.setActiveThemeId(themeId);
      const chosen = themes.find((item) => item.id === id);
      let updatedPersonal: PersonalSettings | null = null;
      if (chosen) {
        try {
          window.localStorage.setItem(`sapbot.lastTheme.${chosen.appearance}`, chosen.id);
        } catch {
          // ignore storage errors
        }
        if (chosen.appearance !== effectiveAppearance) {
          updatedPersonal = await window.sapbot.updatePersonalSettings({
            appearanceMode: chosen.appearance,
          });
        }
      }
      suppressThemeTransitions(() => {
        setActiveThemeId(id);
        if (updatedPersonal) setPersonalSettings(updatedPersonal);
      });
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to apply theme", "Gagal menerapkan tema"),
      );
    }
  };

  const handleUpdateServer = async (patch: Partial<ServerSettings>) => {
    try {
      const updated = await window.sapbot.updateServerSettings(patch);
      setServerSettings(updated);
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to update server settings", "Gagal memperbarui pengaturan server"),
      );
    }
  };

  const handleUpdateAgent = async (input: UpdateAgentInput) => {
    try {
      const updated = await window.sapbot.updateAgent(input);
      setAgents((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to update agent", "Gagal memperbarui agen"),
      );
    }
  };

  const handleDuplicateAgent = async (agentId: string) => {
    try {
      const copy = await window.sapbot.duplicateAgent(agentId);
      setAgents((prev) => [...prev, copy]);
      setSelectedAgentId(copy.id);
      setSelectedThreadId(copy.activeThreadId ?? null);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to duplicate agent", "Gagal menggandakan agen"),
      );
    }
  };

  const handleClearAgentError = useCallback(async (agentId: string) => {
    try {
      const updated = await window.sapbot.clearAgentError(agentId);
      if (updated) {
        setAgents((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      }
    } catch {
      // Ignore transient clear error failures
    }
  }, []);

  const onDismissSelectedAgentError = useCallback(() => {
    const id = selectedAgentIdRef.current;
    if (id) void handleClearAgentError(id);
  }, [handleClearAgentError]);

  const handleDeleteAgent = async (agentId: string) => {
    try {
      await window.sapbot.deleteAgent(agentId);
      try {
        const prefix = `sapbot.draft.${agentId}.`;
        for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
          const key = window.localStorage.key(i);
          if (key?.startsWith(prefix)) {
            window.localStorage.removeItem(key);
          }
        }
      } catch {
        // Ignore storage cleanup errors
      }
      const remaining = agentsRef.current.filter((a) => a.id !== agentId);
      setAgents(remaining);
      if (selectedAgentIdRef.current === agentId) {
        const fallback = remaining[0] ?? null;
        setSelectedAgentId(fallback?.id ?? null);
        setSelectedThreadId(fallback?.activeThreadId ?? null);
        if (!fallback) {
          setThreads([]);
          setMessages([]);
          setQueueItems([]);
        }
      }
      await refreshChannels();
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to delete agent", "Gagal menghapus agen"),
      );
    }
  };

  const handleCreateChannel = async (name: string) => {
    if (!name.trim()) return;
    try {
      const ch = await window.sapbot.createChannel({
        name: name.trim().toLowerCase().replace(/\s+/g, "-"),
        topic: t("Shared multi-agent workspace channel", "Channel workspace multi-agen bersama"),
        ownerAgentId: selectedAgentId ?? agents[0]?.id ?? null,
        memberAgentIds: agents.map((a) => a.id),
      });
      await refreshChannels();
      setSelectedChannelId(ch.id);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to create channel", "Gagal membuat kanal"),
      );
    }
  };

  const handleDeleteChannel = async (channelId: string) => {
    try {
      await window.sapbot.deleteChannel(channelId);
      setSelectedChannelId((curr) => (curr === channelId ? null : curr));
      await refreshChannels();
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to delete channel", "Gagal menghapus kanal"),
      );
    }
  };

  const handleSend = useCallback(
    async (rawDraft: string, options?: { fromLiveVoice?: boolean }): Promise<boolean> => {
      if (!selectedAgent) return false;
      const prompt = rawDraft.trim();
      if (!prompt && attachments.length === 0) return false;

      const isLiveVoiceSend = Boolean(options?.fromLiveVoice && personalSettingsRef.current.liveVoiceMode);
      const currentReplyTarget = replyTarget;
      const fullPrompt = currentReplyTarget
        ? `> [${currentReplyTarget.role}]: ${currentReplyTarget.content}\n\n${prompt}`
        : prompt;

      setBannerError(null);
      playUiInteractionSound(personalSettings.soundFeedback, personalSettings.soundTheme);
      setReplyTarget(null);
      const currentAttachments = attachments;
      setAttachments([]);

      try {
        const res = await window.sapbot.sendMessage({
          agentId: selectedAgent.id,
          threadId: selectedThreadId ?? undefined,
          prompt: fullPrompt || t("Inspect attached files.", "Periksa file terlampir."),
          attachmentPaths: currentAttachments.map((att) => att.path),
          voiceTurn: isLiveVoiceSend,
        });
        if (isLiveVoiceSend && res.userMessage?.id) {
          if (liveVoiceUserMessageIdsRef.current.size > 50) {
            liveVoiceUserMessageIdsRef.current.clear();
          }
          liveVoiceUserMessageIdsRef.current.add(res.userMessage.id);
        }
        if (selectedThreadId !== res.thread.id) {
          setSelectedThreadId(res.thread.id);
        }
        return true;
      } catch (err) {
        if (currentReplyTarget) {
          setReplyTarget(currentReplyTarget);
        }
        if (currentAttachments.length > 0) {
          setAttachments(currentAttachments);
        }
        setBannerError(
          err instanceof Error ? err.message : t("Failed to dispatch turn", "Gagal mengirim giliran"),
        );
        return false;
      }
    },
    [
      selectedAgent,
      attachments,
      replyTarget,
      personalSettings.soundFeedback,
      personalSettings.soundTheme,
      selectedThreadId,
      t,
    ],
  );

  const handleLoadEarlierMessages = useCallback(async () => {
    const targetThreadId = selectedThreadIdRef.current;
    const oldest = messages[0];
    if (!targetThreadId || !oldest || loadingEarlier) return;
    setLoadingEarlier(true);
    const scroller = chatScrollRef.current;
    const prevScrollHeight = scroller?.scrollHeight ?? 0;
    const prevScrollTop = scroller?.scrollTop ?? 0;
    try {
      const windowMsgs = await window.sapbot.readMessageWindow(targetThreadId, {
        aroundMessageId: oldest.id,
        before: 50,
        after: 0,
      });
      if (selectedThreadIdRef.current !== targetThreadId) return;
      const oldestIdx = windowMsgs.findIndex((m) => m.id === oldest.id);
      const strictlyEarlier = oldestIdx >= 0 ? windowMsgs.slice(0, oldestIdx) : windowMsgs;
      setHasEarlierMessages(strictlyEarlier.length >= 50);
      if (strictlyEarlier.length > 0) {
        suppressNextAutoScrollRef.current = true;
        pendingPrependScrollRef.current = { scrollHeight: prevScrollHeight, scrollTop: prevScrollTop };
        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const uniqueEarlier = strictlyEarlier.filter((m) => !existingIds.has(m.id));
          return uniqueEarlier.length > 0 ? [...uniqueEarlier, ...prev] : prev;
        });
      }
    } catch (err) {
      pendingPrependScrollRef.current = null;
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to load earlier messages", "Gagal memuat pesan sebelumnya"),
      );
    } finally {
      setLoadingEarlier(false);
    }
  }, [messages, loadingEarlier, t]);

  const handlePickFiles = async () => {
    try {
      const picked = await window.sapbot.pickAttachments();
      if (picked.length > 0) {
        setAttachments((prev) => [...prev, ...picked]);
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to pick attachments", "Gagal memilih lampiran"),
      );
    }
  };

  const handleNewThread = async () => {
    if (!selectedAgent) return;
    try {
      const thread = await window.sapbot.createThread(
        selectedAgent.id,
        t(`Session ${threads.length + 1}`, `Sesi ${threads.length + 1}`),
      );
      setSelectedThreadId(thread.id);
      setMessages([]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : t("Failed to create thread", "Gagal membuat utas"));
    }
  };

  const handleCreateNewThreadForAgent = async (agentId: string) => {
    try {
      setSelectedChannelId(null);
      setSelectedAgentId(agentId);
      setUnreadAgentIds((prev) => {
        if (!prev.has(agentId)) return prev;
        const next = new Set(prev);
        next.delete(agentId);
        return next;
      });
      setActivePage("agents");
      const agentThreads = await window.sapbot.listThreads(agentId);
      const created = await window.sapbot.createThread(
        agentId,
        t(`Session ${agentThreads.length + 1}`, `Sesi ${agentThreads.length + 1}`),
      );
      setThreads([created, ...agentThreads]);
      setSelectedThreadId(created.id);
      setMessages([]);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to create new chat", "Gagal membuat obrolan baru"),
      );
    }
  };

  const handleOpenAllPins = async () => {
    if (!selectedAgent) return;
    try {
      const pins = await window.sapbot.listAllPinsForAgent(selectedAgent.id);
      setAllPinsList(pins);
      setAllPinsOpen(true);
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to load pinned messages", "Gagal memuat pesan disematkan"),
      );
    }
  };

  const handleTeachTask = async () => {
    if (!selectedAgent) return;
    try {
      const state = await window.sapbot.browserGetState();
      if (teachingTaskActive) {
        if (!state.activeTabId) {
          setTeachingTaskActive(false);
          return;
        }
        const rec = await window.sapbot.browserRecorderStop(state.activeTabId);
        setTeachingTaskActive(false);
        const now = new Date();
        const slug = `taught-task-${now.getTime().toString(36)}`;
        const stepsText = rec.actions
          .map((act, idx) =>
            `${idx + 1}. \`${act.kind}\` ${act.selector || act.url || ""} ${act.value || ""}`.trim(),
          )
          .join("\n");
        await window.sapbot.installMarketplaceSkill({
          slug,
          name: `Taught Task (${now.toLocaleTimeString()})`,
          description: `Recorded ${rec.actions.length} interactive browser steps`,
          instructions: `# Recorded Browser Workflow\n\n## Steps\n${stepsText || "1. Open browser and inspect page"}\n\n## Playwright Reference\n\`\`\`ts\n${rec.playwrightScript}\n\`\`\`\n`,
          agentId: selectedAgent.id,
        });
        composerRef.current?.appendText(
          `${t(
            `[Saved recorded workflow skill "${slug}" (${rec.actions.length} steps)]`,
            `[Menyimpan skill tugas rekaman "${slug}" (${rec.actions.length} langkah)]`,
          )} `,
          "\n",
        );
        return;
      }

      setInspectorOpen(true);
      setInspectorCollapsed(false);
      setForceBrowserPageNonce((n) => n + 1);
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      });
      if (unmountedRef.current) return;
      const rect = inspectorBrowserSlotRef.current?.getBoundingClientRect();
      const bounds =
        rect && rect.width > 40 && rect.height > 40
          ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
          : {
              x: Math.max(24, window.innerWidth - 436),
              y: 120,
              width: 400,
              height: Math.max(280, window.innerHeight - 240),
            };
      let activeTabId = state.activeTabId;
      if (!state.open || !activeTabId) {
        const opened = await window.sapbot.browserOpen(
          state.url && state.url !== "about:blank" ? state.url : "https://example.com",
          bounds,
        );
        activeTabId = opened.activeTabId;
      }
      if (activeTabId) {
        await window.sapbot.browserRecorderStart(activeTabId);
        setTeachingTaskActive(true);
      }
    } catch (error) {
      setBannerError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleDismissTeachTask = async () => {
    setTeachingTaskActive(false);
    try {
      const state = await window.sapbot.browserGetState();
      if (state.activeTabId) {
        await window.sapbot.browserRecorderStop(state.activeTabId);
      }
    } catch {
      // Ignore if recorder is already stopped
    }
  };

  const handleSaveQueueEdit = async (itemId: string) => {
    const trimmed = editingQueueDraft.trim();
    if (!trimmed) return;
    try {
      const updated = await window.sapbot.updateQueueItem(itemId, trimmed);
      if (updated) {
        setQueueItems((prev) => prev.map((q) => (q.id === itemId ? updated : q)));
      }
      setEditingQueueId(null);
      setEditingQueueDraft("");
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to update queued item", "Gagal memperbarui item antrean"),
      );
    }
  };

  const handleReorderQueue = async (itemId: string, direction: "up" | "down") => {
    if (!selectedAgent) return;
    try {
      const ok = await window.sapbot.reorderQueueItem(itemId, direction);
      if (ok) {
        setQueueItems(await window.sapbot.listQueue(selectedAgent.id));
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to reorder queue", "Gagal mengurutkan antrean"),
      );
    }
  };

  const handleSteerQueueNow = async (itemId: string) => {
    if (!selectedAgent) return;
    try {
      const ok = await window.sapbot.steerQueueItemNow(itemId);
      if (ok) {
        setQueueItems(await window.sapbot.listQueue(selectedAgent.id));
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to steer queued item", "Gagal mengarahkan antrean"),
      );
    }
  };

  const handleClearThread = async () => {
    if (!selectedThreadId) return;
    try {
      await window.sapbot.clearThreadMessages(selectedThreadId);
      setMessages([]);
      setHasEarlierMessages(false);
      setConfirmClearThread(false);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to clear thread", "Gagal membersihkan utas"),
      );
    }
  };

  const handleCompactThread = async (threadId?: string) => {
    const targetId = threadId ?? selectedThreadId;
    if (!targetId) return;
    try {
      const updated = await window.sapbot.compactThread(targetId);
      if (updated) {
        setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to compact thread", "Gagal memadatkan utas"),
      );
    }
  };

  const handleBranchThread = useCallback(async (fromMessageId?: string, threadId?: string) => {
    const targetId = threadId ?? selectedThreadIdRef.current;
    if (!targetId) return;
    try {
      const branched = await window.sapbot.branchThread(targetId, fromMessageId);
      if (branched) {
        setThreads((prev) => [branched, ...prev]);
        setSelectedThreadId(branched.id);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleTogglePin = useCallback(async (messageId: string) => {
    try {
      const updated = await window.sapbot.toggleMessagePin(messageId);
      if (updated) {
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleReactMessage = useCallback(async (messageId: string, emoji: string) => {
    try {
      const updated = await window.sapbot.reactMessage(messageId, emoji);
      if (updated) {
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleDeleteMessage = useCallback(async (messageId: string) => {
    try {
      const ok = await window.sapbot.deleteMessage(messageId);
      if (ok) {
        setMessages((prev) => prev.filter((m) => m.id !== messageId));
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const onMessageTogglePin = useCallback((id: string) => void handleTogglePin(id), [handleTogglePin]);
  const onMessageReact = useCallback(
    (id: string, emoji: string) => void handleReactMessage(id, emoji),
    [handleReactMessage],
  );
  const onMessageBranch = useCallback((id: string) => void handleBranchThread(id), [handleBranchThread]);
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;

  const onMessageSpeak = useCallback((text: string) => {
    void (async () => {
      const currentPersonal = personalSettingsRef.current;
      const lang: "id" | "en" =
        currentPersonal.spokenLanguage === "id" ||
        (currentPersonal.spokenLanguage === "auto" && currentPersonal.language === "id")
          ? "id"
          : "en";
      const res = await speakWithSafeFallback(window.sapbot, text, {
        language: lang,
        speechSpeed: currentPersonal.speechSpeed,
      }).catch((err) => ({
        ok: false,
        engine: "error" as const,
        error: err instanceof Error ? err.message : "TTS failed",
      }));
      if (!res.ok && res.error && res.error !== "Speech cancelled.") {
        setBannerError(res.error);
      }
    })();
  }, []);
  const onMessageCopy = useCallback((text: string) => {
    void navigator.clipboard.writeText(text).catch((err) => {
      setBannerError(err instanceof Error ? err.message : String(err));
    });
  }, []);
  const onMessageQuoteReply = useCallback((target: ReplyQuoteTarget) => setReplyTarget(target), []);
  const onMessageOpenWorkspaceFile = useCallback((relativePath: string) => {
    setInspectorOpen(true);
    setInspectorCollapsed(false);
    setExternalFileRequest((prev) => ({
      path: relativePath,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, []);
  const onMessageOpenExternalLink = useCallback((url: string) => {
    if (personalSettingsRef.current.externalLinkTarget === "sapbot-browser") {
      setInspectorOpen(true);
      setInspectorCollapsed(false);
      setExternalBrowserRequest((prev) => ({
        url,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    } else {
      void window.sapbot.openExternalUrl(url).catch((err) => {
        setBannerError(err instanceof Error ? err.message : String(err));
      });
    }
  }, []);
  const onMessageOpenMediaLightbox = useCallback(
    (att: AttachmentRef) => setLightboxMedia({ att, zoom: 1 }),
    [],
  );
  const onMessageOpenContextMenu = useCallback(
    (targetMsg: Message, x: number, y: number) => setContextMenuState({ message: targetMsg, x, y }),
    [],
  );
  const onMessageDelete = useCallback((id: string) => void handleDeleteMessage(id), [handleDeleteMessage]);

  const handleRenameThread = async (threadId: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      const updated = await window.sapbot.renameThread(threadId, trimmed);
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to rename thread", "Gagal mengganti nama utas"),
      );
    }
  };

  const handleSetThreadHidden = async (threadId: string, hidden: boolean) => {
    try {
      const updated = await window.sapbot.setThreadHidden(threadId, hidden);
      setThreads((prev) => {
        const next = prev.map((t) => (t.id === updated.id ? updated : t));
        if (hidden && selectedThreadId === threadId) {
          const nextVisible = next.find((t) => !t.isHidden);
          if (nextVisible) setSelectedThreadId(nextVisible.id);
        }
        return next;
      });
    } catch (err) {
      setBannerError(
        err instanceof Error
          ? err.message
          : t("Failed to update thread visibility", "Gagal memperbarui visibilitas utas"),
      );
    }
  };

  const handleSetThreadPinned = async (threadId: string, pinned: boolean) => {
    try {
      const updated = await window.sapbot.setThreadPinned(threadId, pinned);
      setThreads((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to pin thread", "Gagal menyematkan utas"),
      );
    }
  };

  const handleDeleteThread = async (threadId?: string) => {
    const targetId = threadId ?? selectedThreadId;
    if (!targetId || threads.length <= 1) return;
    try {
      const ok = await window.sapbot.deleteThread(targetId);
      if (ok) {
        const remaining = threads.filter((t) => t.id !== targetId);
        setThreads(remaining);
        if (selectedThreadId === targetId) {
          const nextVisible = remaining.find((t) => !t.isHidden) ?? remaining[0];
          setSelectedThreadId(nextVisible?.id ?? null);
        }
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : t("Failed to delete thread", "Gagal menghapus utas"),
      );
    }
  };

  const handleAskSideQuestion = async () => {
    if (!selectedAgent || !sideQuestionPrompt.trim()) return;
    setSideQuestionLoading(true);
    setSideQuestionAnswer(null);
    try {
      const answer = await window.sapbot.askSideQuestion(
        selectedAgent.id,
        sideQuestionPrompt.trim(),
        selectedThreadId ?? undefined,
      );
      setSideQuestionAnswer(answer || t("No response.", "Tidak ada respons."));
    } catch (err) {
      setSideQuestionAnswer(
        err instanceof Error
          ? `${t("Error", "Galat")}: ${err.message}`
          : t("Failed to run side question.", "Gagal menjalankan pertanyaan sampingan."),
      );
    } finally {
      setSideQuestionLoading(false);
    }
  };

  const handleVoiceDictationRef = useRef<(() => Promise<void>) | null>(null);
  const handleVoiceDictation = async () => {
    if (dictating && stopDictationFnRef.current) {
      stopDictationFnRef.current();
      return;
    }
    if (transcribing) return;

    void window.sapbot.voiceStopSpeaking().catch(() => {});
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    if (navigator.mediaDevices?.getUserMedia) {
      let acquiredStream: MediaStream | null = null;
      try {
        setBannerError(null);
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        acquiredStream = stream;
        if (unmountedRef.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        mediaStreamRef.current = stream;
        speechRecognitionTextRef.current = "";

        const recordedChunks: Float32Array[] = [];
        let totalSamples = 0;
        let captureSampleRate = 48_000;
        let hasSpoken = false;
        let maxPeakRms = 0;
        let speechFrames = 0;
        let noiseFloor = 0.003;
        let lastVoiceAt = Date.now();
        const startedAt = Date.now();
        let finalized = false;

        // Start parallel Web Speech API recognition as a zero-config local fallback
        try {
          const winAny = window as unknown as {
            SpeechRecognition?: new () => {
              continuous: boolean;
              interimResults: boolean;
              lang: string;
              onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
              onerror: (() => void) | null;
              start: () => void;
              stop: () => void;
            };
            webkitSpeechRecognition?: new () => {
              continuous: boolean;
              interimResults: boolean;
              lang: string;
              onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
              onerror: (() => void) | null;
              start: () => void;
              stop: () => void;
            };
          };
          const SpeechRecCtor = winAny.SpeechRecognition || winAny.webkitSpeechRecognition;
          if (SpeechRecCtor) {
            const recog = new SpeechRecCtor();
            recog.continuous = true;
            recog.interimResults = true;
            const currentPersonal = personalSettingsRef.current;
            recog.lang =
              currentPersonal.spokenLanguage === "id"
                ? "id-ID"
                : currentPersonal.spokenLanguage === "en"
                  ? "en-US"
                  : currentPersonal.language === "id"
                    ? "id-ID"
                    : "en-US";
            recog.onresult = (ev) => {
              const parts: string[] = [];
              for (let i = 0; i < ev.results.length; i += 1) {
                const seg = ev.results[i]?.[0]?.transcript?.trim();
                if (seg) parts.push(seg);
              }
              if (parts.length > 0) {
                speechRecognitionTextRef.current = parts.join(" ").trim();
              }
            };
            recog.onerror = () => {};
            recog.start();
            speechRecognitionRef.current = recog;
          }
        } catch {
          // Ignore if Web Speech API is unavailable in this runtime
        }

        const finishDictation = async () => {
          if (finalized) return;
          finalized = true;
          stopDictationFnRef.current = null;
          if (dictationTimerIntervalRef.current) {
            clearInterval(dictationTimerIntervalRef.current);
            dictationTimerIntervalRef.current = null;
          }
          const activeCapture = dictationCaptureRef.current;
          dictationCaptureRef.current = null;
          if (activeCapture) {
            await activeCapture.stop().catch(() => {});
          }
          if (speechRecognitionRef.current) {
            try {
              speechRecognitionRef.current.stop();
            } catch {
              // Ignore
            }
            speechRecognitionRef.current = null;
          }
          for (const track of stream.getTracks()) track.stop();
          if (mediaStreamRef.current === stream) {
            mediaStreamRef.current = null;
          }
          if (unmountedRef.current) {
            return;
          }
          setDictating(false);
          setDictationSeconds(0);
          const webSpeechFallback = speechRecognitionTextRef.current.trim();
          speechRecognitionTextRef.current = "";

          if (recordedChunks.length === 0 && !webSpeechFallback) return;
          if (!hasSpoken && maxPeakRms < 0.005 && !webSpeechFallback) {
            return;
          }

          setTranscribing(true);
          try {
            let finalTranscript = "";
            let backendError: string | null = null;

            if (recordedChunks.length > 0) {
              const wavBlob = encodeMonoWav16k(recordedChunks, captureSampleRate);
              const audioBase64 = await blobToBase64(wavBlob);
              const res = await window.sapbot.voiceTranscribe({
                audioBase64,
                mimeType: "audio/wav",
                language: personalSettingsRef.current.spokenLanguage,
                model: personalSettingsRef.current.dictationModel,
                purpose: "command",
              });
              if (res.ok && res.transcript.trim()) {
                finalTranscript = res.transcript.trim();
              } else if (!res.ok && res.error) {
                backendError = res.error;
              }
            }

            if (!finalTranscript && webSpeechFallback) {
              finalTranscript = webSpeechFallback;
            }

            if (unmountedRef.current) return;

            if (finalTranscript) {
              if (personalSettingsRef.current.liveVoiceMode) {
                await handleSendRef.current(finalTranscript, { fromLiveVoice: true });
              } else {
                composerRef.current?.appendText(finalTranscript);
              }
            } else if (backendError) {
              setBannerError(backendError);
            }
          } catch (err) {
            if (!unmountedRef.current) {
              if (webSpeechFallback) {
                if (personalSettingsRef.current.liveVoiceMode) {
                  await handleSendRef.current(webSpeechFallback, { fromLiveVoice: true });
                } else {
                  composerRef.current?.appendText(webSpeechFallback);
                }
              } else {
                setBannerError(
                  err instanceof Error
                    ? err.message
                    : t("Voice transcription failed.", "Transkripsi suara gagal."),
                );
              }
            }
          } finally {
            if (!unmountedRef.current) {
              setTranscribing(false);
            }
          }
        };

        const capture = await createBandpassPcmCapture({
          stream,
          onChunk: (chunk, rms, sampleRate) => {
            if (finalized) return;
            captureSampleRate = sampleRate || 48_000;
            const maxSamples = captureSampleRate * 60;
            if (totalSamples < maxSamples) {
              recordedChunks.push(chunk);
              totalSamples += chunk.length;
            }
            if (rms > maxPeakRms) maxPeakRms = rms;
            const now = Date.now();
            const speechThreshold = Math.max(0.008, noiseFloor * 2.2);
            if (!hasSpoken && rms < speechThreshold * 0.75) {
              noiseFloor = noiseFloor * 0.92 + Math.min(rms, 0.015) * 0.08;
            }
            if (rms > speechThreshold) {
              speechFrames += 1;
              if (speechFrames >= 2) hasSpoken = true;
              lastVoiceAt = now;
            } else if (hasSpoken && rms > Math.max(0.006, noiseFloor * 1.4)) {
              lastVoiceAt = now;
            }
            const silenceThresholdMs = personalSettingsRef.current.liveVoiceMode ? 1400 : 3200;
            if (hasSpoken && now - lastVoiceAt >= silenceThresholdMs && now - startedAt >= 1000) {
              void finishDictation();
            } else if (totalSamples >= maxSamples) {
              void finishDictation();
            }
          },
        });

        dictationCaptureRef.current = capture;
        captureSampleRate = capture.sampleRate || 48_000;
        stopDictationFnRef.current = () => {
          void finishDictation();
        };

        setDictationSeconds(0);
        setDictating(true);
        if (dictationTimerIntervalRef.current) {
          clearInterval(dictationTimerIntervalRef.current);
        }
        dictationTimerIntervalRef.current = setInterval(() => {
          setDictationSeconds((s) => s + 1);
        }, 1000);
        return;
      } catch (err) {
        stopDictationFnRef.current = null;
        if (dictationTimerIntervalRef.current) {
          clearInterval(dictationTimerIntervalRef.current);
          dictationTimerIntervalRef.current = null;
        }
        const activeCapture = dictationCaptureRef.current;
        dictationCaptureRef.current = null;
        if (activeCapture) {
          await activeCapture.stop().catch(() => {});
        }
        if (speechRecognitionRef.current) {
          try {
            speechRecognitionRef.current.stop();
          } catch {
            // Ignore speech recognition stop errors
          }
          speechRecognitionRef.current = null;
        }
        if (acquiredStream) {
          for (const track of acquiredStream.getTracks()) track.stop();
          if (mediaStreamRef.current === acquiredStream) {
            mediaStreamRef.current = null;
          }
        }
        if (!unmountedRef.current) {
          setDictating(false);
          setTranscribing(false);
          setBannerError(
            err instanceof Error
              ? err.message
              : t(
                  "Microphone access denied for voice dictation.",
                  "Akses mikrofon ditolak untuk dikte suara.",
                ),
          );
        }
        return;
      }
    }

    setBannerError(
      t(
        "Microphone recording is unavailable in this environment.",
        "Perekaman mikrofon tidak tersedia di lingkungan ini.",
      ),
    );
  };
  handleVoiceDictationRef.current = handleVoiceDictation;

  useEffect(() => {
    const onRearm = () => {
      if (personalSettings.liveVoiceMode && !dictating && !transcribing) {
        void handleVoiceDictationRef.current?.();
      }
    };
    window.addEventListener("sapbot:live-voice-rearm", onRearm);
    return () => window.removeEventListener("sapbot:live-voice-rearm", onRearm);
  }, [dictating, transcribing, personalSettings.liveVoiceMode]);

  const visibleMessages = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    return messages.filter((msg) => {
      if (pinnedOnlyFilter && !msg.pinned) return false;
      if (q && !msg.content.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [messages, chatSearchQuery, pinnedOnlyFilter]);

  const showOnboarding = appInfo !== null && !personalSettings.onboardingCompleted;
  const anyModalOpen =
    openDialogCount > 0 ||
    showOnboarding ||
    agentModalOpen ||
    providersModalOpen ||
    pairModalOpen ||
    notificationsOpen ||
    hubModalOpen ||
    globalSearchOpen ||
    Boolean(lightboxMedia) ||
    Boolean(contextMenuState) ||
    allPinsOpen ||
    headerMenuOpen ||
    sideQuestionOpen;
  const contextPercent = selectedThread
    ? Math.min(100, Math.round((selectedThread.tokenCount / Math.max(1, selectedThread.contextLimit)) * 100))
    : 0;
  const logoAccentHex =
    LOGO_COLOR_HEX[personalSettings.logoColor] ?? (effectiveAppearance === "light" ? "#111216" : "#F4F5F7");

  return (
    <I18nProvider language={personalSettings.language}>
      <div
        data-theme={effectiveAppearance}
        data-transparent={personalSettings.transparentWindow ? "true" : "false"}
        style={
          {
            "--sapbot-canvas":
              effectiveTheme?.colors.canvas ?? (effectiveAppearance === "light" ? "#F5F6F8" : "#08090A"),
            "--sapbot-frame":
              effectiveTheme?.colors.frame ?? (effectiveAppearance === "light" ? "#FFFFFF" : "#0E0F12"),
            "--sapbot-sidebar":
              effectiveTheme?.colors.sidebar ?? (effectiveAppearance === "light" ? "#FFFFFF" : "#0E0F12"),
            "--sapbot-surface":
              effectiveTheme?.colors.surface ?? (effectiveAppearance === "light" ? "#F5F6F8" : "#141518"),
            "--sapbot-text":
              effectiveTheme?.colors.text ?? (effectiveAppearance === "light" ? "#0F1013" : "#F4F4F5"),
            "--sapbot-text-muted":
              effectiveTheme?.colors.textMuted ?? (effectiveAppearance === "light" ? "#6B6D76" : "#93959D"),
            "--sapbot-border":
              effectiveTheme?.colors.border ?? (effectiveAppearance === "light" ? "#E2E4E9" : "#1F2025"),
            "--sapbot-accent":
              effectiveTheme?.colors.accent ?? (effectiveAppearance === "light" ? "#111216" : "#F4F5F7"),
            "--sapbot-code-font":
              personalSettings.codeFont === "SF Mono"
                ? "'SF Mono', ui-monospace, Menlo, monospace"
                : personalSettings.codeFont === "Fira Code"
                  ? "'Fira Code', ui-monospace, 'SF Mono', Menlo, monospace"
                  : personalSettings.codeFont === "Menlo"
                    ? "Menlo, ui-monospace, 'SF Mono', monospace"
                    : "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
            backgroundColor: personalSettings.transparentWindow
              ? "transparent"
              : effectiveTheme?.id.startsWith("horizon-matte")
                ? effectiveAppearance === "light"
                  ? "#E8EEFA"
                  : "#050508"
                : (effectiveTheme?.colors.canvas ??
                  (effectiveAppearance === "light" ? "#E8EEFA" : "#050508")),
            color: "var(--sapbot-text)",
            zoom: `${personalSettings.interfaceSize}%`,
            fontFamily:
              personalSettings.interfaceFont === "Inter"
                ? "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
                : personalSettings.interfaceFont === "Plus Jakarta Sans"
                  ? "'Plus Jakarta Sans', -apple-system, sans-serif"
                  : personalSettings.interfaceFont === "SF Pro Display"
                    ? "'SF Pro Display', -apple-system, BlinkMacSystemFont, sans-serif"
                    : "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif",
          } as React.CSSProperties
        }
        className={`sapbot-root relative flex h-screen w-screen flex-col overflow-hidden text-slate-100 ${
          personalSettings.transparentWindow ? "bg-transparent" : "bg-slate-950"
        }`}
      >
        {/* Horizon Matte Canvas Stage with Rounded Bottom Corners */}
        <div
          style={
            effectiveTheme &&
            !effectiveTheme.id.startsWith("horizon-matte") &&
            !personalSettings.transparentWindow
              ? { background: effectiveTheme.colors.canvas }
              : undefined
          }
          className="sapbot-horizon-stage flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-b-[28px] px-3 pt-1.5 pb-3"
        >
          {/* Horizon Unified Top Bar (macOS traffic-light safe padding on left) */}
          <header className="app-drag-region flex h-10 shrink-0 items-center justify-between gap-3 px-2 pl-[74px]">
            <div className="app-no-drag flex items-center gap-2.5">
              <SapBotMark className="h-6 w-6 shrink-0" accentColor={logoAccentHex} />
              <span className="sapbot-display text-[15px] font-bold tracking-tight text-slate-100">
                SapBot
              </span>
            </div>

            <nav className="app-no-drag flex items-center gap-5 text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setSelectedChannelId(null);
                  setActivePage("agents");
                }}
                className={`inline-flex items-center gap-1.5 transition ${
                  activePage === "agents" && !selectedChannel
                    ? "font-semibold text-slate-100"
                    : "text-slate-400 hover:text-slate-100"
                }`}
              >
                {activePage === "agents" && !selectedChannel && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--sapbot-accent)]" />
                )}
                <span>{t("Workspace", "Ruang Kerja")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePage("agents");
                  if (!selectedChannelId && channels[0]?.id) {
                    setSelectedChannelId(channels[0].id);
                  }
                }}
                className={`inline-flex items-center gap-1.5 transition ${
                  activePage === "agents" && selectedChannel
                    ? "font-semibold text-slate-100"
                    : "text-slate-400 hover:text-slate-100"
                }`}
              >
                {activePage === "agents" && selectedChannel && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--sapbot-accent)]" />
                )}
                <span>{t("Team Channels", "Kanal Tim")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActivePage(activePage === "usage" ? "agents" : "usage")}
                className={`inline-flex items-center gap-1.5 transition ${
                  activePage !== "agents" &&
                  activePage !== "settings" &&
                  activePage !== "server-settings" &&
                  activePage !== "remote-desktop"
                    ? "font-semibold text-slate-100"
                    : "text-slate-400 hover:text-slate-100"
                }`}
              >
                {activePage !== "agents" &&
                  activePage !== "settings" &&
                  activePage !== "server-settings" &&
                  activePage !== "remote-desktop" && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--sapbot-accent)]" />
                  )}
                <span>{t("Usage & Host", "Penggunaan & Host")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActivePage(activePage === "remote-desktop" ? "agents" : "remote-desktop")}
                className={`inline-flex items-center gap-1.5 transition ${
                  activePage === "remote-desktop"
                    ? "font-semibold text-slate-100"
                    : "text-slate-400 hover:text-slate-100"
                }`}
              >
                {activePage === "remote-desktop" ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--sapbot-accent)]" />
                ) : remoteState && remoteState.activeServerId !== "local" ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                ) : null}
                <span>{t("Remote Screen", "Layar VPS")}</span>
              </button>
            </nav>

            <div className="app-no-drag flex items-center gap-2">
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(true)}
                title={t("Global Search (⌘K)", "Pencarian Global (⌘K)")}
                aria-label={t("Global Search", "Pencarian Global")}
                className="sapbot-matte-pill flex h-8 w-8 items-center justify-center rounded-full border text-slate-300 transition hover:border-zinc-500 hover:text-slate-100"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
              <div ref={notificationsPopoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => setNotificationsOpen((prev) => !prev)}
                  aria-expanded={notificationsOpen}
                  aria-haspopup="dialog"
                  title={t("Notifications & Paired iPhone", "Notifikasi & Tautan iPhone")}
                  aria-label={t("Notifications & Paired iPhone", "Notifikasi & Tautan iPhone")}
                  className="sapbot-matte-pill relative flex h-8 w-8 items-center justify-center rounded-full border text-slate-300 transition hover:border-zinc-500 hover:text-slate-100"
                >
                  <Bell className="h-3.5 w-3.5" />
                  {pendingInteractions.length > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#FF4D8D]" />
                  )}
                </button>

                {notificationsOpen && (
                  <div
                    role="dialog"
                    aria-label={t("Notifications & Paired iPhone", "Notifikasi & Tautan iPhone")}
                    className="sapbot-matte-card absolute right-0 top-10 z-50 w-80 rounded-2xl border p-3 shadow-2xl"
                  >
                    <div className="mb-2 flex items-center justify-between border-b border-slate-800/80 pb-2">
                      <span className="text-xs font-semibold text-slate-100">
                        {t("Notifications", "Notifikasi")}
                      </span>
                      {pendingInteractions.length > 0 ? (
                        <span className="rounded-full bg-[#FF4D8D]/20 px-2 py-0.5 text-[10px] font-semibold text-[#FF88B4]">
                          {pendingInteractions.length} {t("pending", "tertunda")}
                        </span>
                      ) : null}
                    </div>

                    {pendingInteractions.length === 0 ? (
                      <div className="rounded-xl bg-slate-900/60 px-3 py-3 text-[11px] text-slate-400">
                        {t(
                          "No pending approvals or prompts right now.",
                          "Tidak ada persetujuan atau pertanyaan agen yang tertunda.",
                        )}
                      </div>
                    ) : (
                      <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
                        {pendingInteractions.map((item) => {
                          const targetAgent = agents.find((a) => a.id === item.agentId);
                          const summary =
                            item.kind === "permission"
                              ? `${item.toolName}: ${item.actionSummary}`
                              : item.kind === "request_api_key"
                                ? `${item.keyName}: ${item.description}`
                                : item.title;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setSelectedChannelId(null);
                                setSelectedAgentId(item.agentId);
                                setActivePage("agents");
                                setNotificationsOpen(false);
                              }}
                              className="w-full rounded-xl border border-slate-800/80 bg-slate-900/70 px-2.5 py-2 text-left transition hover:border-cyan-400/50 hover:bg-slate-900"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-200">
                                <span className="truncate">{targetAgent?.name ?? item.agentId}</span>
                                <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-300">
                                  {item.kind === "permission"
                                    ? t("Approval", "Izin")
                                    : item.kind === "request_api_key"
                                      ? t("Secret", "Kunci")
                                      : t("Prompt", "Pertanyaan")}
                                </span>
                              </div>
                              <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-400">{summary}</div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="mt-2.5 border-t border-slate-800/80 pt-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setNotificationsOpen(false);
                          setPairModalOpen(true);
                        }}
                        className="flex w-full items-center justify-between rounded-xl border border-slate-700/80 bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-400/50 hover:text-white"
                      >
                        <span className="inline-flex items-center gap-2">
                          <QrCode className="h-3.5 w-3.5 text-cyan-300" />
                          <span>{t("Paired iPhone & Mobile Connect", "Tautan iPhone & Mobile Connect")}</span>
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* Main Workspace Container (3 Floating Matte Cards or Settings View) */}
          <div className="flex min-h-0 flex-1 gap-3">
            {/* Full-Window Settings View (Personal Settings & Server Settings) */}
            {activePage === "settings" || activePage === "server-settings" ? (
              <SettingsPage
                initialMode={activePage === "server-settings" ? "server" : "personal"}
                personalSettings={personalSettings}
                onUpdatePersonal={handleUpdatePersonal}
                serverSettings={serverSettings}
                onUpdateServer={handleUpdateServer}
                appInfo={appInfo}
                bridgeInfo={bridgeInfo}
                onRotateBridgeToken={async (adminPin) => {
                  const updated = await window.sapbot.rotateBridgeToken(adminPin);
                  setBridgeInfo(updated);
                }}
                onSetBridgePaused={async (paused, adminPin) => {
                  const updated = await window.sapbot.setBridgePaused(paused, adminPin);
                  setBridgeInfo(updated);
                }}
                onSetBridgeAdminPin={async (pin, ownerPassword, currentPin) => {
                  const updated = await window.sapbot.setBridgeAdminPin(pin, ownerPassword, currentPin);
                  setBridgeInfo(updated);
                }}
                onClearBridgeAdminPin={async (currentPin) => {
                  const updated = await window.sapbot.clearBridgeAdminPin(currentPin);
                  setBridgeInfo(updated);
                }}
                providers={providers}
                credentials={credentials}
                onSaveCredential={async (input) => {
                  await window.sapbot.saveCredential(input);
                  await refreshProviders(true);
                }}
                onInstallCli={async (providerId) => {
                  const res = await window.sapbot.installCli(providerId);
                  await refreshProviders(true);
                  return res;
                }}
                onRemoveCli={async (providerId) => {
                  const res = await window.sapbot.removeCli(providerId);
                  await refreshProviders(true);
                  return res;
                }}
                onImportCliHistory={async (agentId) => {
                  const res = await window.sapbot.importCliHistory(agentId);
                  return (
                    res.summary ||
                    `Imported ${res.importedThreads} threads (${res.importedMessages} messages)`
                  );
                }}
                agents={agents}
                channels={channels}
                onUpdateAgent={handleUpdateAgent}
                onDeleteAgent={handleDeleteAgent}
                onDuplicateAgent={handleDuplicateAgent}
                themes={themes}
                activeThemeId={effectiveTheme?.id ?? activeThemeId}
                onSelectTheme={handleSelectTheme}
                mcpServers={mcpServers}
                vaultItems={vaultItems}
                routines={routines}
                workflows={workflows}
                webhooks={webhooks}
                bridges={bridges}
                remoteState={remoteState}
                onOpenServerSwitcher={() => setServerSwitcherOpen(true)}
                onOpenRemoteDesktop={() => setActivePage("remote-desktop")}
                onRefreshAutomationData={refreshAutomationData}
                onRefreshProviders={refreshProviders}
                onBackToWorkspace={() => setActivePage("agents")}
              />
            ) : (
              /* Unified Paper Workspace Shell: Persistent Sidebar + Active Mode (Chat / Channel / Workflows / Library / Pages) */
              <>
                <WorkspaceSidebar
                  agents={agents}
                  channels={channels}
                  providers={providers}
                  pendingInteractions={pendingInteractions}
                  unreadAgentIds={unreadAgentIds}
                  unreadChannelIds={unreadChannelIds}
                  selectedAgentId={selectedAgentId}
                  selectedChannelId={selectedChannelId}
                  serverSettings={serverSettings}
                  personalSettings={personalSettings}
                  bridgeInfo={bridgeInfo}
                  remoteState={remoteState}
                  activePage={activePage}
                  sidebarCollapsed={sidebarCollapsed}
                  onSelectPage={(page) => setActivePage(page)}
                  onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
                  onSelectAgent={(agent) => {
                    setSelectedChannelId(null);
                    setSelectedAgentId(agent.id);
                    setSelectedThreadId(agent.activeThreadId ?? null);
                    setUnreadAgentIds((prev) => {
                      if (!prev.has(agent.id)) return prev;
                      const next = new Set(prev);
                      next.delete(agent.id);
                      return next;
                    });
                    setBannerError(null);
                    setActivePage("agents");
                  }}
                  onCreateNewThread={(agentId) => void handleCreateNewThreadForAgent(agentId)}
                  onSelectChannel={(channelId) => {
                    setSelectedChannelId(channelId);
                    setUnreadChannelIds((prev) => {
                      if (!prev.has(channelId)) return prev;
                      const next = new Set(prev);
                      next.delete(channelId);
                      return next;
                    });
                    setActivePage("agents");
                  }}
                  onOpenNewAgentModal={() => {
                    setEditingAgent(null);
                    setAgentModalOpen(true);
                  }}
                  onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
                  onUpdateAgent={(patch) => handleUpdateAgent(patch)}
                  onDuplicateAgent={(agentId) => handleDuplicateAgent(agentId)}
                  onDeleteAgent={(agentId) => handleDeleteAgent(agentId)}
                  onClearAgentError={handleClearAgentError}
                  onCreateChannel={(name) => handleCreateChannel(name)}
                  onDeleteChannel={(channelId) => handleDeleteChannel(channelId)}
                  onUpdatePersonal={(patch) => handleUpdatePersonal(patch)}
                  onOpenHub={(tab) => {
                    setHubInitialTab(tab);
                    setHubModalOpen(true);
                  }}
                  onOpenPairModal={() => setPairModalOpen(true)}
                  onOpenServerSettings={() => setActivePage("server-settings")}
                  onOpenServerSwitcher={() => setServerSwitcherOpen(true)}
                />

                {activePage !== "agents" ? (
                  <div className="sapbot-matte-panel flex min-w-0 flex-1 overflow-hidden rounded-[18px] border">
                    <WindowPagesView
                      page={activePage}
                      agents={agents}
                      providers={providers}
                      defaultProviderId={serverSettings.defaultProviderId}
                      routines={routines}
                      workflows={workflows}
                      workflowRuns={workflowRuns}
                      webhooks={webhooks}
                      bridges={bridges}
                      mcpServers={mcpServers}
                      sharedKv={sharedKv}
                      remoteState={remoteState}
                      onRefreshData={refreshAutomationData}
                      onCreateAgent={async (input) => {
                        const created = await window.sapbot.createAgent(input);
                        setAgents((prev) => [...prev, created]);
                        setSelectedAgentId(created.id);
                      }}
                      onOpenAgentChat={(agentId) => {
                        setSelectedChannelId(null);
                        setSelectedAgentId(agentId);
                        setUnreadAgentIds((prev) => {
                          if (!prev.has(agentId)) return prev;
                          const next = new Set(prev);
                          next.delete(agentId);
                          return next;
                        });
                        setActivePage("agents");
                      }}
                      onOpenServerSwitcher={() => setServerSwitcherOpen(true)}
                      onBackToAgents={() => setActivePage("agents")}
                    />
                  </div>
                ) : selectedChannel ? (
                  <div className="sapbot-matte-panel flex min-w-0 flex-1 overflow-hidden rounded-[18px] border">
                    <ChannelWorkspaceView
                      channel={selectedChannel}
                      agents={agents}
                      isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
                      onChannelUpdated={refreshChannels}
                      onDeleteChannel={handleDeleteChannel}
                    />
                  </div>
                ) : (
                  <main className="sapbot-matte-panel flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] border">
                    {selectedAgent ? (
                      <>
                        {/* Clean Chat Header Bar */}
                        <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-slate-800/70 px-4">
                          <div className="app-no-drag flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                            <ThreadTabsBar
                              compact
                              accentColor={selectedAgent.chatColor || ACCENT_HEX[selectedAgent.accent]}
                              threads={threads}
                              selectedThreadId={selectedThreadId}
                              onSelectThread={(threadId) => setSelectedThreadId(threadId)}
                              onCreateThread={handleNewThread}
                              onRenameThread={handleRenameThread}
                              onSetThreadHidden={handleSetThreadHidden}
                              onSetThreadPinned={handleSetThreadPinned}
                              onBranchThread={(threadId) => handleBranchThread(undefined, threadId)}
                              onCompactThread={(threadId) => handleCompactThread(threadId)}
                              onDeleteThread={(threadId) => handleDeleteThread(threadId)}
                            />
                          </div>

                          {/* Centered Bot-HQ Agent Pill */}
                          <button
                            type="button"
                            onClick={() => setModelBarOpen((v) => !v)}
                            title={t(
                              "Click to toggle quick model & effort controls",
                              "Klik untuk membuka pengaturan cepat model & penalaran",
                            )}
                            className="sapbot-matte-pill app-no-drag inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 transition hover:border-zinc-500"
                          >
                            <BotAvatar
                              accent={selectedAgent.accent}
                              shape={selectedAgent.avatarShape}
                              color={selectedAgent.chatColor}
                              size={22}
                            />
                            <span className="max-w-44 truncate text-[13px] font-semibold text-slate-100">
                              {selectedAgent.name}
                            </span>
                          </button>

                          {/* Right Actions — Paper Clean Silhouette (Overflow Menu + Main Pill) */}
                          <div className="app-no-drag relative flex flex-1 items-center justify-end gap-1.5">
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => setHeaderMenuOpen((v) => !v)}
                                aria-label={t("Thread actions", "Tindakan obrolan")}
                                aria-expanded={headerMenuOpen}
                                title={t(
                                  "Search, side question & thread tools",
                                  "Cari, tanya sampingan & pengaturan",
                                )}
                                className={`relative flex h-8 w-8 items-center justify-center rounded-full border transition ${
                                  headerMenuOpen ||
                                  headerSearchOpen ||
                                  chatSearchQuery ||
                                  pinnedOnlyFilter ||
                                  sideQuestionOpen
                                    ? "sapbot-active-chip"
                                    : "sapbot-matte-pill text-slate-400 hover:border-zinc-500 hover:text-slate-100"
                                }`}
                              >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                                {(chatSearchQuery || pinnedOnlyFilter) && (
                                  <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[var(--sapbot-accent)]" />
                                )}
                              </button>

                              {headerMenuOpen && (
                                <>
                                  <button
                                    type="button"
                                    aria-label={t("Close menu", "Tutup menu")}
                                    onClick={() => setHeaderMenuOpen(false)}
                                    className="fixed inset-0 z-30 cursor-default"
                                  />
                                  <div className="absolute right-0 top-10 z-40 w-52 rounded-2xl border border-slate-700 bg-slate-900 p-1.5 text-xs shadow-2xl">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setHeaderMenuOpen(false);
                                        setHeaderSearchOpen((v) => !v);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                                    >
                                      <Search className="h-3.5 w-3.5 text-slate-300" />
                                      <span>{t("Search chat", "Cari obrolan")}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setHeaderMenuOpen(false);
                                        setSideQuestionOpen((v) => !v);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                                    >
                                      <HelpCircle className="h-3.5 w-3.5 text-[#8F59F9]" />
                                      <span>{t("Ephemeral side question", "Tanya sampingan cepat")}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setHeaderMenuOpen(false);
                                        setPinnedOnlyFilter((v) => !v);
                                      }}
                                      className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                                    >
                                      <span className="flex items-center gap-2">
                                        <Pin className="h-3.5 w-3.5 text-[#F59312]" />
                                        <span>{t("Pinned messages only", "Pesan disematkan saja")}</span>
                                      </span>
                                      {pinnedOnlyFilter && (
                                        <span className="h-1.5 w-1.5 rounded-full bg-[#F59312]" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setHeaderMenuOpen(false);
                                        void handleOpenAllPins();
                                      }}
                                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                                    >
                                      <Pin className="h-3.5 w-3.5 text-slate-300" />
                                      <span>
                                        {t("All pins (across threads)", "Semua sematan (semua utas)")}
                                      </span>
                                    </button>
                                    <div className="my-1 border-t border-slate-800" />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setHeaderMenuOpen(false);
                                        setEditingAgent(selectedAgent);
                                        setAgentModalOpen(true);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-slate-200 hover:bg-slate-800"
                                    >
                                      <Settings className="h-3.5 w-3.5 text-slate-400" />
                                      <span>{t("Configure agent", "Atur agen")}</span>
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => setInspectorOpen((v) => !v)}
                              aria-label={t("Toggle workspace inspector", "Buka/tutup inspektor workspace")}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-xs font-medium transition ${
                                inspectorOpen
                                  ? "sapbot-active-chip"
                                  : "sapbot-matte-pill text-slate-300 hover:border-zinc-500"
                              }`}
                            >
                              <PanelRight className="h-3.5 w-3.5" />
                              <span>{t("Inspect", "Inspeksi")}</span>
                            </button>
                          </div>
                        </header>

                        {/* Expandable Quick Model, Effort & Thread Actions Strip (opened by clicking center Agent Pill) */}
                        {modelBarOpen && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 px-4 py-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <ProviderModelPicker
                                variant="header"
                                providerId={selectedAgent.providerId}
                                model={selectedAgent.model}
                                availability={providers}
                                hiddenModels={serverSettings.hiddenModels}
                                accounts={providerAccounts}
                                selectedAccountId={selectedAgent.preferredAccountId ?? null}
                                onSelect={(nextProv, nextMod) =>
                                  void handleUpdateAgent({
                                    id: selectedAgent.id,
                                    providerId: nextProv,
                                    model: nextMod,
                                    ...(nextProv !== selectedAgent.providerId
                                      ? { preferredAccountId: null }
                                      : {}),
                                  })
                                }
                                onSelectAccount={(nextAccountId) =>
                                  void handleUpdateAgent({
                                    id: selectedAgent.id,
                                    preferredAccountId: nextAccountId,
                                  })
                                }
                                onOpenManageProviders={() => setProvidersModalOpen(true)}
                                onRefreshProviders={refreshProviders}
                              />

                              <select
                                aria-label={t("Reasoning effort", "Tingkat penalaran")}
                                value={selectedAgent.reasoningEffort}
                                onChange={(e) =>
                                  void handleUpdateAgent({
                                    id: selectedAgent.id,
                                    reasoningEffort: e.target.value as ReasoningEffort,
                                  })
                                }
                                title={t("Reasoning Effort", "Tingkat Penalaran")}
                                className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 focus:border-zinc-500 focus:outline-none"
                              >
                                <option value="none">{t("Effort: None", "Penalaran: Mati")}</option>
                                <option value="minimal">{t("Effort: Minimal", "Penalaran: Minimal")}</option>
                                <option value="low">{t("Effort: Low", "Penalaran: Rendah")}</option>
                                <option value="medium">{t("Effort: Medium", "Penalaran: Sedang")}</option>
                                <option value="high">{t("Effort: High", "Penalaran: Tinggi")}</option>
                                <option value="xhigh">{t("Effort: xHigh", "Penalaran: xTinggi")}</option>
                                <option value="max">{t("Effort: Max", "Penalaran: Maks")}</option>
                                <option value="ultra">{t("Effort: Ultra", "Penalaran: Ultra")}</option>
                              </select>

                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdateAgent({
                                    id: selectedAgent.id,
                                    fastMode: !selectedAgent.fastMode,
                                  })
                                }
                                title={t("Toggle Fast Mode", "Alihkan Mode Cepat")}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                                  selectedAgent.fastMode
                                    ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                                    : "border-slate-800 text-slate-400 hover:bg-slate-800"
                                }`}
                              >
                                <Zap className="h-3 w-3" />
                                {t("Fast", "Cepat")}
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  void handleUpdateAgent({
                                    id: selectedAgent.id,
                                    ultrafast: !selectedAgent.ultrafast,
                                  })
                                }
                                title={t("Toggle Ultrafast Tier", "Alihkan Tier Ultra Cepat")}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                                  selectedAgent.ultrafast
                                    ? "border-cyan-500/40 bg-cyan-500/15 text-cyan-300"
                                    : "border-slate-800 text-slate-400 hover:bg-slate-800"
                                }`}
                              >
                                <Zap className="h-3 w-3" />
                                {t("Ultrafast", "Ultra Cepat")}
                              </button>

                              {selectedThread && (
                                <div className="sapbot-matte-card flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] text-slate-400">
                                  <span>
                                    {t("Ctx", "Ktk")}: {Math.round(selectedThread.tokenCount / 1000)}k/
                                    {Math.round(selectedThread.contextLimit / 1000)}k ({contextPercent}%)
                                  </span>
                                  {confirmClearThread ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setConfirmClearThread(false);
                                          void handleClearThread();
                                        }}
                                        className="inline-flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/30"
                                      >
                                        {t("Confirm?", "Yakin?")}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmClearThread(false)}
                                        className="rounded px-1 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                                      >
                                        {t("Cancel", "Batal")}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmClearThread(true)}
                                      title={t("Clear thread messages", "Bersihkan pesan thread")}
                                      className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-slate-700"
                                    >
                                      <Eraser className="h-2.5 w-2.5" />
                                      {t("Clear", "Bersihkan")}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            <ThreadTabsBar
                              threads={threads}
                              selectedThreadId={selectedThreadId}
                              onSelectThread={(threadId) => setSelectedThreadId(threadId)}
                              onCreateThread={handleNewThread}
                              onRenameThread={handleRenameThread}
                              onSetThreadHidden={handleSetThreadHidden}
                              onSetThreadPinned={handleSetThreadPinned}
                              onBranchThread={(threadId) => handleBranchThread(undefined, threadId)}
                              onCompactThread={(threadId) => handleCompactThread(threadId)}
                              onDeleteThread={(threadId) => handleDeleteThread(threadId)}
                            />
                          </div>
                        )}

                        {/* Expandable Chat Search Bar */}
                        {headerSearchOpen && (
                          <div className="flex items-center gap-2 border-b border-slate-800/70 bg-slate-900/40 px-4 py-2">
                            <Search className="h-3.5 w-3.5 text-slate-400" />
                            <input
                              aria-label={t("Search messages in thread", "Cari pesan di utas ini")}
                              value={chatSearchQuery}
                              onChange={(e) => setChatSearchQuery(e.target.value)}
                              placeholder={t(
                                "Search messages in this thread...",
                                "Cari pesan di utas ini...",
                              )}
                              className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                            />
                            <button
                              type="button"
                              aria-label={t("Close thread search", "Tutup pencarian utas")}
                              onClick={() => {
                                setChatSearchQuery("");
                                setHeaderSearchOpen(false);
                              }}
                              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}

                        {sideQuestionOpen && (
                          <div className="border-b border-violet-500/30 bg-violet-950/20 px-4 py-2.5">
                            <div className="mx-auto max-w-3xl space-y-2">
                              <div className="flex items-center gap-2">
                                <HelpCircle className="h-4 w-4 text-violet-400" />
                                <span className="text-xs font-semibold text-violet-200">
                                  {t("Ephemeral Side Question", "Pertanyaan Sampingan Cepat")}
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  {t(
                                    "Answers using current thread context without saving to conversation history.",
                                    "Menjawab menggunakan konteks thread saat ini tanpa menyimpan ke riwayat percakapan.",
                                  )}
                                </span>
                                <button
                                  type="button"
                                  aria-label={t("Close side question", "Tutup tanya sampingan")}
                                  onClick={() => setSideQuestionOpen(false)}
                                  className="ml-auto text-slate-400 hover:text-slate-200"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  aria-label={t("Side question prompt", "Pertanyaan sampingan")}
                                  value={sideQuestionPrompt}
                                  onChange={(e) => setSideQuestionPrompt(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") void handleAskSideQuestion();
                                  }}
                                  placeholder={t(
                                    "Ask a quick question on the side...",
                                    "Tanyakan sesuatu secara cepat...",
                                  )}
                                  className="flex-1 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={sideQuestionLoading || !sideQuestionPrompt.trim()}
                                  onClick={() => void handleAskSideQuestion()}
                                  className="rounded-xl bg-violet-500 px-3 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-violet-400 disabled:opacity-40"
                                >
                                  {sideQuestionLoading ? t("Asking...", "Bertanya...") : t("Ask", "Tanya")}
                                </button>
                              </div>
                              {sideQuestionAnswer && (
                                <div className="rounded-xl border border-violet-500/30 bg-slate-900/90 p-3 text-xs leading-relaxed text-slate-200">
                                  <p className="whitespace-pre-wrap">{sideQuestionAnswer}</p>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {bannerError && (
                          <div
                            role="alert"
                            className="flex items-center justify-between border-b border-rose-500/30 bg-rose-950/60 px-4 py-2 text-xs text-rose-200"
                          >
                            <span>{bannerError}</span>
                            <button
                              type="button"
                              aria-label={t("Dismiss error", "Tutup galat")}
                              onClick={() => setBannerError(null)}
                              className="rounded p-0.5 hover:bg-rose-900/50"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}

                        {selectedThread?.compactedSummary && (
                          <div className="border-b border-slate-800/70 bg-slate-900/40 px-4 py-1.5 text-[11px] text-slate-400">
                            <strong className="text-slate-200">
                              {t("Compacted Summary Active:", "Ringkasan Padat Aktif:")}
                            </strong>{" "}
                            <span className="line-clamp-1">{selectedThread.compactedSummary}</span>
                          </div>
                        )}

                        <div
                          ref={chatScrollRef}
                          onScroll={(e) => {
                            const el = e.currentTarget;
                            const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
                            isNearBottomRef.current = near;
                            setShowScrollToBottom(!near && el.scrollHeight > el.clientHeight + 80);
                          }}
                          style={
                            personalSettings.chatBackground === "grid"
                              ? {
                                  backgroundImage:
                                    "radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px)",
                                  backgroundSize: "20px 20px",
                                }
                              : personalSettings.chatBackground === "dots"
                                ? {
                                    backgroundImage:
                                      "radial-gradient(rgba(148, 163, 184, 0.16) 1.5px, transparent 1.5px)",
                                    backgroundSize: "16px 16px",
                                  }
                                : personalSettings.chatBackground === "aurora"
                                  ? {
                                      backgroundImage:
                                        "radial-gradient(circle at 20% 15%, rgba(148, 163, 184, 0.08), transparent 45%), radial-gradient(circle at 80% 80%, rgba(16, 185, 129, 0.08), transparent 45%)",
                                    }
                                  : undefined
                          }
                          className="flex-1 overflow-y-auto px-4 pt-5 pb-14"
                        >
                          <div ref={scrollInnerRef} className="mx-auto max-w-3xl space-y-8">
                            {loadingThreadMessages && visibleMessages.length === 0 ? (
                              <div className="sapbot-matte-card flex items-center justify-center gap-2 rounded-2xl border p-8 text-xs text-slate-400">
                                <span className="h-2 w-2 animate-pulse rounded-full bg-slate-400" />
                                <span>{t("Loading conversation...", "Memuat percakapan...")}</span>
                              </div>
                            ) : visibleMessages.length === 0 ? (
                              <MotionReveal className="sapbot-matte-card rounded-2xl border p-8 text-center">
                                <div className="mx-auto mb-3 flex justify-center">
                                  <BotAvatar
                                    accent={selectedAgent.accent}
                                    shape={selectedAgent.avatarShape}
                                    color={selectedAgent.chatColor}
                                    size={46}
                                    running={selectedAgent.status === "running"}
                                  />
                                </div>
                                <h2 className="sapbot-display text-sm font-semibold text-slate-100">
                                  {pinnedOnlyFilter
                                    ? t(
                                        "No pinned messages in this thread",
                                        "Tidak ada pesan yang disematkan di thread ini",
                                      )
                                    : chatSearchQuery
                                      ? t(
                                          `No messages matching "${chatSearchQuery}"`,
                                          `Tidak ada pesan yang cocok dengan "${chatSearchQuery}"`,
                                        )
                                      : t(`${selectedAgent.name} is ready`, `${selectedAgent.name} siap`)}
                                </h2>
                                <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-400">
                                  {selectedAgent.role ||
                                    t("Workspace-isolated AI agent.", "Agen AI terisolasi workspace.")}{" "}
                                  {t("Messages run inside ", "Pesan berjalan di dalam ")}
                                  <code className="text-slate-200">{selectedAgent.workspacePath}</code>{" "}
                                  {t(
                                    "and stay synced live with your paired iPhone.",
                                    "dan tetap tersinkronisasi langsung dengan iPhone yang dipasangkan.",
                                  )}
                                </p>
                                {!pinnedOnlyFilter && !chatSearchQuery && (
                                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                                    {[
                                      t(
                                        "Summarize the repository architecture",
                                        "Ringkas arsitektur repositori",
                                      ),
                                      t(
                                        "Find and fix any TypeScript or lint issues",
                                        "Temukan dan perbaiki masalah TypeScript atau lint",
                                      ),
                                      t(
                                        "Run the test suite and report coverage",
                                        "Jalankan rangkaian tes dan laporkan cakupannya",
                                      ),
                                    ].map((starter) => (
                                      <button
                                        key={starter}
                                        type="button"
                                        onClick={() => composerRef.current?.setText(starter)}
                                        className="sapbot-matte-inset sapbot-press inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs text-slate-300 transition hover:border-zinc-500 hover:text-slate-100"
                                      >
                                        <Sparkles className="h-3 w-3 text-slate-400" />
                                        {starter}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </MotionReveal>
                            ) : (
                              <>
                                {hasEarlierMessages && !chatSearchQuery && !pinnedOnlyFilter && (
                                  <div className="flex justify-center pb-2">
                                    <button
                                      type="button"
                                      disabled={loadingEarlier}
                                      onClick={() => void handleLoadEarlierMessages()}
                                      className="sapbot-matte-pill rounded-full border px-3.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-zinc-500 hover:text-slate-100 disabled:opacity-50"
                                    >
                                      {loadingEarlier
                                        ? t("Loading earlier messages...", "Memuat pesan sebelumnya...")
                                        : t("Load earlier messages", "Muat pesan sebelumnya")}
                                    </button>
                                  </div>
                                )}
                                {visibleMessages.map((msg) => (
                                  <MemoizedMessageCard
                                    key={msg.id}
                                    message={msg}
                                    defaultExpandSteps={personalSettings.showAgentSteps}
                                    compactActions={personalSettings.compactMessageActions}
                                    bubbleStyle={personalSettings.bubbleStyle}
                                    userColor={effectiveChatBubbleColor}
                                    onTogglePin={onMessageTogglePin}
                                    onReact={onMessageReact}
                                    onBranchFromHere={onMessageBranch}
                                    onSpeak={onMessageSpeak}
                                    onCopy={onMessageCopy}
                                    onQuoteReply={onMessageQuoteReply}
                                    onOpenWorkspaceFile={onMessageOpenWorkspaceFile}
                                    onOpenExternalLink={onMessageOpenExternalLink}
                                    onOpenMediaLightbox={onMessageOpenMediaLightbox}
                                    onOpenContextMenu={onMessageOpenContextMenu}
                                    onClearAgentError={
                                      selectedAgent.status === "error" && msg.errorMessage
                                        ? onDismissSelectedAgentError
                                        : undefined
                                    }
                                    onDelete={onMessageDelete}
                                  />
                                ))}
                              </>
                            )}
                            <InteractionCards
                              interactions={pendingInteractions.filter(
                                (item) =>
                                  item.agentId === selectedAgent.id &&
                                  (!selectedThreadId || item.threadId === selectedThreadId),
                              )}
                              onResolved={(interactionId) =>
                                setPendingInteractions((prev) =>
                                  prev.filter((item) => item.id !== interactionId),
                                )
                              }
                            />
                            <div ref={bottomRef} className="h-8 shrink-0" />
                          </div>
                        </div>

                        <div className="relative px-4 pt-1.5 pb-3.5">
                          <AnimatePresence>
                            {showScrollToBottom && (
                              <motion.button
                                type="button"
                                initial={{ opacity: 0, y: 8, scale: 0.95 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 8, scale: 0.95 }}
                                transition={SAPBOT_FAST_SPRING}
                                onClick={() => {
                                  const scroller = chatScrollRef.current;
                                  if (scroller) {
                                    scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
                                  } else {
                                    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
                                  }
                                  isNearBottomRef.current = true;
                                  setShowScrollToBottom(false);
                                }}
                                aria-label={t("Jump to latest messages", "Lompat ke pesan terbaru")}
                                className="sapbot-matte-pill sapbot-press absolute -top-11 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[11px] font-medium text-slate-100 shadow-lg"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                                <span>{t("Latest messages", "Pesan terbaru")}</span>
                              </motion.button>
                            )}
                          </AnimatePresence>
                          <div className="mx-auto max-w-3xl space-y-2">
                            {queueItems.length > 0 && (
                              <div className="sapbot-matte-card space-y-1.5 rounded-2xl border p-2.5">
                                <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
                                  <span>
                                    {t("Queued Prompts", "Antrean Prompt")} ({queueItems.length})
                                  </span>
                                </div>
                                <div className="space-y-1.5">
                                  {queueItems.map((item, idx) => {
                                    const isEditing = editingQueueId === item.id;
                                    return (
                                      <div
                                        key={item.id}
                                        className="sapbot-matte-inset flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-[11px] text-slate-200"
                                      >
                                        {isEditing ? (
                                          <form
                                            onSubmit={(e) => {
                                              e.preventDefault();
                                              void handleSaveQueueEdit(item.id);
                                            }}
                                            className="flex flex-1 items-center gap-1.5"
                                          >
                                            <input
                                              type="text"
                                              value={editingQueueDraft}
                                              onChange={(e) => setEditingQueueDraft(e.target.value)}
                                              className="sapbot-matte-inset flex-1 rounded-lg border px-2 py-0.5 text-[11px] text-slate-100 focus:border-zinc-500 focus:outline-none"
                                            />
                                            <button
                                              type="submit"
                                              className="sapbot-matte-pill rounded-lg border p-1 text-slate-200 hover:border-zinc-500"
                                              title={t("Save", "Simpan")}
                                            >
                                              <Check className="h-3 w-3" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingQueueId(null);
                                                setEditingQueueDraft("");
                                              }}
                                              className="rounded-lg p-1 text-slate-500 hover:text-slate-300"
                                            >
                                              <X className="h-3 w-3" />
                                            </button>
                                          </form>
                                        ) : (
                                          <>
                                            <span className="min-w-0 flex-1 truncate">{item.prompt}</span>
                                            {item.status === "queued" && (
                                              <div className="flex shrink-0 items-center gap-1">
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setEditingQueueId(item.id);
                                                    setEditingQueueDraft(item.prompt);
                                                  }}
                                                  title={t("Edit queued prompt", "Edit prompt antrean")}
                                                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                                                >
                                                  <Pencil className="h-3 w-3" />
                                                </button>
                                                <button
                                                  type="button"
                                                  disabled={idx === 0}
                                                  onClick={() => void handleReorderQueue(item.id, "up")}
                                                  title={t("Move up", "Geser naik")}
                                                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-30"
                                                >
                                                  <ArrowUp className="h-3 w-3" />
                                                </button>
                                                <button
                                                  type="button"
                                                  disabled={idx === queueItems.length - 1}
                                                  onClick={() => void handleReorderQueue(item.id, "down")}
                                                  title={t("Move down", "Geser turun")}
                                                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 disabled:opacity-30"
                                                >
                                                  <ArrowDown className="h-3 w-3" />
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => void handleSteerQueueNow(item.id)}
                                                  title={t(
                                                    "Steer active run now",
                                                    "Arahkan sesi aktif sekarang",
                                                  )}
                                                  className="rounded bg-amber-500/15 p-1 text-amber-300 hover:bg-amber-500/25"
                                                >
                                                  <Zap className="h-3 w-3" />
                                                </button>
                                                <button
                                                  type="button"
                                                  aria-label={t(
                                                    "Cancel queued prompt",
                                                    "Batalkan prompt antrean",
                                                  )}
                                                  onClick={() => void window.sapbot.cancelQueueItem(item.id)}
                                                  className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                                                >
                                                  <X className="h-3 w-3" />
                                                </button>
                                              </div>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {teachingTaskActive && (
                              <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200">
                                <span>
                                  {t(
                                    "Teaching mode active: interact with the browser pane, then click Stop & Save Skill.",
                                    "Mode ajari aktif: lakukan langkah di panel peramban, lalu klik Berhenti & Simpan Skill.",
                                  )}
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleTeachTask()}
                                    className="sapbot-solid-accent rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
                                  >
                                    {t("Stop & Save Skill", "Berhenti & Simpan Skill")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDismissTeachTask()}
                                    className="rounded-lg border border-rose-400/30 px-2 py-1 text-[11px] hover:bg-rose-500/20"
                                  >
                                    {t("Dismiss", "Tutup")}
                                  </button>
                                </div>
                              </div>
                            )}

                            <ChatComposer
                              ref={composerRef}
                              agent={selectedAgent}
                              allAgents={agents}
                              threads={threads}
                              selectedThreadId={selectedThreadId}
                              accentColor={effectiveChatBubbleColor}
                              contextPercent={contextPercent}
                              contextLabel={
                                selectedThread
                                  ? `${Math.round(selectedThread.tokenCount / 1000)}k/${Math.round(
                                      selectedThread.contextLimit / 1000,
                                    )}k`
                                  : undefined
                              }
                              personalSettings={personalSettings}
                              attachments={attachments}
                              replyTo={replyTarget}
                              dictating={dictating}
                              transcribing={transcribing}
                              dictationSeconds={dictationSeconds}
                              onClearReplyTo={() => setReplyTarget(null)}
                              onPickAttachments={() => void handlePickFiles()}
                              onAddAttachments={(refs) => setAttachments((prev) => [...prev, ...refs])}
                              onRemoveAttachment={(id) =>
                                setAttachments((prev) => prev.filter((item) => item.id !== id))
                              }
                              onTeachTask={() => void handleTeachTask()}
                              onToggleDictation={handleVoiceDictation}
                              onSend={handleSend}
                              onAbort={() => void window.sapbot.abortAgent(selectedAgent.id).catch(() => {})}
                              onRunSlashAction={async (action) => {
                                if (action === "new") await handleNewThread();
                                else if (action === "compact") await handleCompactThread();
                                else if (action === "fork") await handleBranchThread();
                              }}
                            />
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                        <SapBotMark className="mb-4 h-14 w-14 text-slate-100" accentColor={logoAccentHex} />
                        <h1 className="text-lg font-semibold text-slate-100">
                          {t("Welcome to SapBot", "Selamat Datang di SapBot")}
                        </h1>
                        <p className="mt-1 max-w-sm text-xs text-slate-400">
                          {t(
                            "Create your first personal workspace agent to get started.",
                            "Buat agen workspace pribadi pertama Anda untuk memulai.",
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAgent(null);
                            setAgentModalOpen(true);
                          }}
                          className="sapbot-linear-cta mt-4 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition"
                        >
                          <Plus className="h-4 w-4" />
                          {t("Create Agent", "Buat Agen")}
                        </button>
                      </div>
                    )}
                  </main>
                )}

                <RightInspector
                  activeServerId={activeServerId}
                  agent={selectedAgent}
                  allAgents={agents}
                  providers={providers}
                  accounts={providerAccounts}
                  usageSummary={usageSummary}
                  hiddenModels={serverSettings.hiddenModels}
                  browserProfiles={serverSettings.browserProfiles}
                  isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
                  platform={appInfo?.platform}
                  open={
                    activePage === "agents" && !selectedChannel && inspectorOpen && selectedAgent !== null
                  }
                  collapsed={inspectorCollapsed}
                  contextPercent={contextPercent}
                  overlayBlocked={anyModalOpen}
                  externalFileRequest={externalFileRequest}
                  externalBrowserRequest={externalBrowserRequest}
                  externalBrowserSlotRef={inspectorBrowserSlotRef}
                  forceBrowserPageNonce={forceBrowserPageNonce}
                  forceMemoryPageNonce={forceMemoryPageNonce}
                  onClose={() => setInspectorOpen(false)}
                  onToggleCollapse={() => setInspectorCollapsed((v) => !v)}
                  onUpdateAgent={handleUpdateAgent}
                  onDeleteAgent={handleDeleteAgent}
                  onStartNewChat={handleNewThread}
                  onClearHistory={handleClearThread}
                  onOpenManageProviders={() => setProvidersModalOpen(true)}
                  onOpenUsage={() => setActivePage("usage")}
                  onRefreshProviders={refreshProviders}
                  liveVoiceMode={personalSettings.liveVoiceMode}
                  dictating={dictating}
                  onToggleDictation={() => void handleVoiceDictation()}
                  onToggleLiveVoice={() =>
                    void handleUpdatePersonal({ liveVoiceMode: !personalSettings.liveVoiceMode })
                  }
                />
              </>
            )}
          </div>
        </div>

        {/* Obsidian Bottom Circle Dock Navigation */}
        <nav
          aria-label={t("Primary navigation", "Navigasi utama")}
          className="sapbot-obsidian-dock flex h-[62px] shrink-0 items-center justify-between gap-3 px-6 select-none"
        >
          <div className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-tight text-slate-100">
            {activePage === "settings" || activePage === "server-settings"
              ? t("Settings · Theme & Bots", "Pengaturan · Tampilan & Bot")
              : activePage === "remote-desktop"
                ? t("Remote Screen · Peek & Control", "Layar VPS · Intip & Kendali")
                : activePage === "workflows"
                  ? t("DAG Workflows", "Alur Kerja DAG")
                  : activePage === "usage"
                    ? t("Usage & Telemetry", "Usage & Telemetri")
                    : activePage === "tasks"
                      ? t("Tasks & Queue", "Tugas & Antrean")
                      : activePage === "library"
                        ? t("Library & Files", "Pustaka & SQLite")
                        : activePage === "routines" || activePage === "schedule"
                          ? t("Schedule & Routines", "Jadwal & Rutinitas")
                          : activePage === "marketplace"
                            ? t("Marketplace & Hub", "Pasar & Hub")
                            : selectedChannel
                              ? selectedChannel.name
                              : t("Main Chat", "Obrolan Utama")}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {(
              [
                {
                  id: "chat",
                  label: t("Chat", "Obrolan Utama"),
                  icon: MessageSquare,
                  active: activePage === "agents" && !selectedChannel,
                  onClick: () => {
                    setSelectedChannelId(null);
                    setActivePage("agents");
                  },
                },
                {
                  id: "channels",
                  label: t("Team Channels", "Kanal Tim"),
                  icon: Users,
                  active: activePage === "agents" && Boolean(selectedChannel),
                  onClick: () => {
                    setActivePage("agents");
                    if (channels[0]?.id) setSelectedChannelId(channels[0].id);
                  },
                },
                {
                  id: "usage",
                  label: t("Usage & Telemetry", "Usage & Telemetri"),
                  icon: ChartArea,
                  active: activePage === "usage",
                  onClick: () => setActivePage("usage"),
                },
                {
                  id: "tasks",
                  label: t("Tasks & Queue", "Tugas & Antrean"),
                  icon: ListChecks,
                  active: activePage === "tasks",
                  onClick: () => setActivePage("tasks"),
                },
                {
                  id: "routines",
                  label: t("Schedule & Routines", "Jadwal & Rutinitas"),
                  icon: CalendarClock,
                  active: activePage === "routines" || activePage === "schedule",
                  onClick: () => setActivePage("routines"),
                },
                {
                  id: "workflows",
                  label: t("Visual DAG", "Alur Kerja DAG"),
                  icon: Waypoints,
                  active: activePage === "workflows",
                  onClick: () => setActivePage("workflows"),
                },
                {
                  id: "library",
                  label: t("Library & SQLite", "Pustaka & SQLite"),
                  icon: FolderOpen,
                  active: activePage === "library",
                  onClick: () => setActivePage("library"),
                },
                {
                  id: "remote-desktop",
                  label: t("Remote Screen", "Layar VPS"),
                  icon: Monitor,
                  active: activePage === "remote-desktop",
                  onClick: () => setActivePage("remote-desktop"),
                },
                {
                  id: "marketplace",
                  label: t("Marketplace & Hub", "Marketplace & Hub"),
                  icon: Store,
                  active: activePage === "marketplace",
                  onClick: () => setActivePage("marketplace"),
                },
              ] as const
            ).map((btn) => {
              const Icon = btn.icon;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={btn.onClick}
                  title={btn.label}
                  aria-label={btn.label}
                  className={`sapbot-press relative flex h-9 w-9 items-center justify-center rounded-full border transition ${
                    btn.active
                      ? effectiveAppearance === "light"
                        ? "sapbot-solid-accent border-transparent text-white"
                        : "border-transparent text-[#090A0C]"
                      : "sapbot-matte-pill text-slate-400 hover:border-zinc-500 hover:text-slate-100"
                  }`}
                >
                  {btn.active ? (
                    <motion.span
                      layoutId="sapbot-obsidian-dock-active"
                      transition={SAPBOT_FAST_SPRING}
                      className={`absolute inset-0 rounded-full border ${
                        effectiveAppearance === "light"
                          ? "border-[#111216] bg-[#111216]"
                          : "border-white bg-[#F4F5F7]"
                      }`}
                    />
                  ) : null}
                  <span className="relative z-10 flex items-center justify-center">
                    <Icon className="h-4 w-4" />
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <button
              type="button"
              onClick={() =>
                void handleUpdatePersonal({
                  appearanceMode: effectiveAppearance === "light" ? "dark" : "light",
                })
              }
              title={
                effectiveAppearance === "light"
                  ? t("Switch to Dark Matte", "Ganti ke Mode Gelap Matte")
                  : t("Switch to Light Matte", "Ganti ke Mode Terang Matte")
              }
              aria-label={t("Toggle Dark or Light Mode", "Ganti Mode Gelap atau Terang")}
              className="sapbot-matte-pill sapbot-press flex h-8 w-8 items-center justify-center rounded-full border text-slate-400 transition hover:border-zinc-500 hover:text-slate-100"
            >
              {effectiveAppearance === "light" ? (
                <Moon className="h-3.5 w-3.5" />
              ) : (
                <Sun className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setPairModalOpen(true)}
              title={t("Pair iPhone QR", "Tautkan iPhone QR")}
              aria-label={t("Pair iPhone QR", "Tautkan iPhone QR")}
              className="sapbot-matte-pill flex h-8 w-8 items-center justify-center rounded-full border text-slate-400 transition hover:border-zinc-500 hover:text-slate-100"
            >
              <QrCode className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setActivePage(activePage === "settings" ? "agents" : "settings")}
              title={t("Settings", "Pengaturan")}
              aria-label={t("Settings", "Pengaturan")}
              className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                activePage === "settings" || activePage === "server-settings"
                  ? effectiveAppearance === "light"
                    ? "sapbot-solid-accent border-[#111216] bg-[#111216] text-white"
                    : "border-white bg-[#F4F5F7] text-[#090A0C]"
                  : "sapbot-matte-pill text-slate-400 hover:border-zinc-500 hover:text-slate-100"
              }`}
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (remoteState && remoteState.activeServerId !== "local") {
                  setServerSwitcherOpen(true);
                } else {
                  setPairModalOpen(true);
                }
              }}
              title={
                remoteState && remoteState.activeServerId !== "local"
                  ? t("VPS Host & Server Switcher", "Host VPS & Pemilihan Server")
                  : t("Mac Host & Pair iPhone QR", "Host Mac & Tautkan iPhone QR")
              }
              className="sapbot-matte-pill inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-zinc-500"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  remoteState && remoteState.activeServerId !== "local"
                    ? remoteState.status === "connected"
                      ? "bg-[#2CE58B]"
                      : remoteState.status === "connecting" || remoteState.status === "reconnecting"
                        ? "bg-amber-400 animate-pulse"
                        : "bg-rose-400"
                    : bridgeInfo?.paused
                      ? "bg-amber-400"
                      : "bg-[#2CE58B]"
                }`}
              />
              <span className="max-w-[140px] truncate">
                {remoteState && remoteState.activeServerId !== "local"
                  ? remoteState.activeProfile?.name || serverSettings.computerName
                  : serverSettings.computerName}
              </span>
            </button>
          </div>
        </nav>

        <AgentModal
          open={agentModalOpen}
          editingAgent={editingAgent}
          availability={providers}
          accounts={providerAccounts}
          isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
          defaultProviderId={serverSettings.defaultProviderId}
          defaultModel={serverSettings.defaultModel}
          defaultBotShape={personalSettings.defaultBotShape}
          defaultChatColor={
            effectiveAppearance === "light"
              ? (personalSettings.chatColorLight ?? personalSettings.chatColor ?? "#111216")
              : (personalSettings.chatColor ?? "#1E1F25")
          }
          onClose={() => setAgentModalOpen(false)}
          onCreated={(agent) => {
            setAgents((prev) => [...prev.filter((a) => a.id !== agent.id), agent]);
            setSelectedAgentId(agent.id);
            setSelectedThreadId(agent.activeThreadId ?? null);
          }}
          onUpdated={(agent) => {
            setAgents((prev) => prev.map((a) => (a.id === agent.id ? agent : a)));
          }}
          onDeleted={(agentId) => {
            const remaining = agentsRef.current.filter((a) => a.id !== agentId);
            setAgents(remaining);
            if (selectedAgentIdRef.current === agentId) {
              const fallback = remaining[0] ?? null;
              setSelectedAgentId(fallback?.id ?? null);
              setSelectedThreadId(fallback?.activeThreadId ?? null);
            }
          }}
          onRefreshProviders={refreshProviders}
        />

        <ProvidersModal
          open={providersModalOpen}
          availability={providers}
          credentials={credentials}
          accounts={providerAccounts}
          usageSummary={usageSummary}
          isRemote={Boolean(remoteState && remoteState.activeServerId !== "local")}
          platform={appInfo?.platform}
          onClose={() => setProvidersModalOpen(false)}
          onRefresh={refreshProviders}
        />

        <PairPhoneModal
          open={pairModalOpen}
          bridgeInfo={bridgeInfo}
          onClose={() => setPairModalOpen(false)}
          onRotateToken={async (adminPin) => {
            const updated = await window.sapbot.rotateBridgeToken(adminPin);
            setBridgeInfo(updated);
          }}
          onTogglePaused={async (paused, adminPin) => {
            const updated = await window.sapbot.setBridgePaused(paused, adminPin);
            setBridgeInfo(updated);
          }}
        />

        <ServerSwitcherModal
          open={serverSwitcherOpen}
          localComputerName={serverSettings.computerName}
          bridgeInfo={bridgeInfo}
          remoteState={remoteState}
          profiles={remoteProfiles}
          onClose={() => setServerSwitcherOpen(false)}
          onServerChanged={reloadForServerSwitch}
          onOpenServerSettings={() => setActivePage("server-settings")}
          onOpenRemoteDesktop={() => {
            setServerSwitcherOpen(false);
            setActivePage("remote-desktop");
          }}
        />

        <AutomationHubModal
          open={hubModalOpen}
          initialTab={hubInitialTab}
          agents={agents}
          channels={channels}
          providers={providers}
          activeThemeId={effectiveTheme?.id ?? activeThemeId}
          onThemeChange={(themeId) => {
            void handleSelectTheme(themeId);
          }}
          onRefreshAgents={async () => {
            setAgents(await window.sapbot.listAgents());
          }}
          onClose={() => setHubModalOpen(false)}
        />

        <MotionDialog
          open={globalSearchOpen}
          onClose={() => setGlobalSearchOpen(false)}
          panelClassName="w-full max-w-xl"
          ariaLabel={t("Global Search", "Pencarian Global")}
        >
          <div className="sapbot-matte-panel w-full overflow-hidden rounded-2xl border shadow-2xl">
            <div className="flex items-center gap-2.5 border-b border-slate-800 px-4 py-3">
              <Search className="h-4 w-4 text-slate-300" />
              <input
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setGlobalSearchOpen(false);
                }}
                placeholder={t(
                  "Search agents, threads, channels, pages, or settings...",
                  "Cari agen, thread, channel, halaman, atau pengaturan...",
                )}
                className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setGlobalSearchOpen(false)}
                className="rounded border border-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 hover:text-slate-200"
              >
                ESC
              </button>
            </div>

            <div className="max-h-96 space-y-3 overflow-y-auto p-3 text-xs">
              {selectedAgentId && globalSearchQuery.trim().length >= 2 && (
                <>
                  <div>
                    <div className="flex items-center justify-between px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      <span>
                        {t("Messages (FTS5)", "Pesan (FTS5)")}
                        {selectedAgent ? ` · ${selectedAgent.name}` : ""}
                      </span>
                      {ftsSearching && (
                        <span className="font-mono text-[10px] text-slate-400">
                          {t("searching...", "mencari...")}
                        </span>
                      )}
                    </div>
                    {ftsMessages.length > 0 ? (
                      <div className="space-y-1">
                        {ftsMessages.map((hit) => (
                          <button
                            key={hit.messageId}
                            type="button"
                            onClick={() => {
                              setActivePage("agents");
                              setSelectedChannelId(null);
                              setSelectedAgentId(selectedAgentId);
                              setSelectedThreadId(hit.threadId);
                              setGlobalSearchOpen(false);
                            }}
                            className="flex w-full flex-col gap-0.5 rounded-xl px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-slate-100">{hit.threadTitle}</span>
                              <span className="shrink-0 font-mono text-[10px] text-slate-500">
                                {hit.role}
                              </span>
                            </div>
                            <span className="line-clamp-2 text-[11px] text-slate-400">{hit.snippet}</span>
                          </button>
                        ))}
                      </div>
                    ) : !ftsSearching ? (
                      <div className="px-3 py-1 text-[11px] text-slate-500">
                        {t("No matching messages.", "Tidak ada pesan yang cocok.")}
                      </div>
                    ) : null}
                  </div>

                  {ftsMemories.length > 0 && (
                    <div>
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        {t("Memories (FTS5)", "Memori (FTS5)")}
                      </div>
                      <div className="space-y-1">
                        {ftsMemories.map((mem) => (
                          <button
                            key={mem.id}
                            type="button"
                            onClick={() => {
                              setActivePage("agents");
                              setSelectedChannelId(null);
                              setInspectorOpen(true);
                              setInspectorCollapsed(false);
                              setForceMemoryPageNonce((n) => n + 1);
                              setGlobalSearchOpen(false);
                            }}
                            className="flex w-full flex-col gap-1 rounded-xl px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                          >
                            <span className="line-clamp-2 text-[11px] text-slate-200">{mem.content}</span>
                            {mem.tags.length > 0 && (
                              <span className="flex flex-wrap gap-1">
                                {mem.tags.map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded border border-slate-700 px-1 py-0.5 font-mono text-[9.5px] text-slate-400"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              <div>
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {t("Agents", "Agen")}
                </div>
                <div className="space-y-1">
                  {agents
                    .filter((a) => {
                      const q = globalSearchQuery.trim().toLowerCase();
                      return (
                        !q ||
                        a.name.toLowerCase().includes(q) ||
                        a.role.toLowerCase().includes(q) ||
                        a.model.toLowerCase().includes(q)
                      );
                    })
                    .map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setActivePage("agents");
                          setSelectedChannelId(null);
                          setSelectedAgentId(a.id);
                          setGlobalSearchOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <BotAvatar accent={a.accent} shape={a.avatarShape} color={a.chatColor} size={20} />
                          <span>{a.name}</span>
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {a.providerId} • {a.model}
                        </span>
                      </button>
                    ))}
                </div>
              </div>

              {channels.length > 0 && (
                <div>
                  <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {t("Shared Channels", "Channel Bersama")}
                  </div>
                  <div className="space-y-1">
                    {channels
                      .filter((c) => {
                        const q = globalSearchQuery.trim().toLowerCase();
                        return !q || c.name.toLowerCase().includes(q);
                      })
                      .map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setActivePage("agents");
                            setSelectedChannelId(c.id);
                            setGlobalSearchOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                        >
                          <span className="flex items-center gap-2 font-medium">
                            <ChannelLogo
                              channelId={c.id}
                              channelName={c.name}
                              size={18}
                              memberColors={agents
                                .filter((a) => c.memberAgentIds.includes(a.id))
                                .map((a) => a.chatColor || ACCENT_HEX[a.accent] || "#71717A")}
                            />
                            <span>{c.name}</span>
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {c.memberAgentIds.length} {t("members", "anggota")}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              <div>
                <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {t("Pages & Settings", "Halaman & Pengaturan")}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      {
                        id: "agents" as RailPageId,
                        label: t("Agents & Chats Workspace", "Ruang Kerja Agen & Obrolan"),
                      },
                      {
                        id: "routines" as RailPageId,
                        label: t("Routines & Schedules", "Rutinitas & Jadwal"),
                      },
                      {
                        id: "workflows" as RailPageId,
                        label: t("Workflows & Pipelines", "Alur Kerja & Pipeline"),
                      },
                      {
                        id: "tasks" as RailPageId,
                        label: t("Queued & Background Tasks", "Tugas Antrean & Latar Belakang"),
                      },
                      {
                        id: "schedule" as RailPageId,
                        label: t("Schedule Calendar", "Kalender Jadwal"),
                      },
                      {
                        id: "usage" as RailPageId,
                        label: t("Usage, Tokens & Telemetry", "Penggunaan, Token & Telemetri"),
                      },
                      {
                        id: "library" as RailPageId,
                        label: t("Library & Shared KV", "Pustaka & KV Bersama"),
                      },
                      {
                        id: "remote-desktop" as RailPageId,
                        label: t("Remote Screen (Peek & Control)", "Layar VPS (Intip & Kendali)"),
                      },
                      {
                        id: "marketplace" as RailPageId,
                        label: t("Agents, Apps & Skills Marketplace", "Marketplace Agen, Aplikasi & Skill"),
                      },
                      {
                        id: "settings" as RailPageId,
                        label: t("Personal Settings & Themes", "Pengaturan Pribadi & Tema"),
                      },
                      {
                        id: "server-settings" as RailPageId,
                        label: t("Computer / Server Settings", "Pengaturan Komputer / Server"),
                      },
                    ] as const
                  )
                    .filter((item) => {
                      const q = globalSearchQuery.trim().toLowerCase();
                      return !q || item.label.toLowerCase().includes(q);
                    })
                    .map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActivePage(item.id);
                          setGlobalSearchOpen(false);
                        }}
                        className="sapbot-matte-card rounded-xl border px-3 py-2 text-left text-slate-300 hover:border-zinc-500 hover:text-slate-100"
                      >
                        {item.label}
                      </button>
                    ))}
                </div>
              </div>
            </div>
          </div>
        </MotionDialog>

        <MotionDialog
          open={Boolean(lightboxMedia)}
          onClose={() => setLightboxMedia(null)}
          panelClassName="flex h-[88vh] w-full max-w-6xl flex-col"
          ariaLabel={lightboxMedia?.att.name ?? t("Media preview", "Pratinjau media")}
        >
          {lightboxMedia ? (
            <div
              className="flex h-full w-full flex-col"
              onWheel={(e) => {
                if (e.metaKey || e.ctrlKey) {
                  e.preventDefault();
                  const delta = e.deltaY < 0 ? 0.2 : -0.2;
                  setLightboxMedia((prev) =>
                    prev
                      ? { ...prev, zoom: Math.min(4, Math.max(0.25, Number((prev.zoom + delta).toFixed(2)))) }
                      : null,
                  );
                }
              }}
            >
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/90 px-4 py-2 text-xs text-slate-200">
                <span className="truncate font-medium">{lightboxMedia.att.name}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={t("Zoom out", "Perkecil")}
                    onClick={() =>
                      setLightboxMedia((prev) =>
                        prev
                          ? { ...prev, zoom: Math.max(0.25, Number((prev.zoom - 0.25).toFixed(2))) }
                          : null,
                      )
                    }
                    className="sapbot-press rounded-lg border border-slate-700 p-1.5 hover:bg-slate-800"
                    title={t("Zoom out", "Perkecil")}
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-12 text-center font-mono text-[11px]">
                    {Math.round(lightboxMedia.zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    aria-label={t("Zoom in", "Perbesar")}
                    onClick={() =>
                      setLightboxMedia((prev) =>
                        prev ? { ...prev, zoom: Math.min(4, Number((prev.zoom + 0.25).toFixed(2))) } : null,
                      )
                    }
                    className="sapbot-press rounded-lg border border-slate-700 p-1.5 hover:bg-slate-800"
                    title={t("Zoom in", "Perbesar")}
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("Reset zoom to 100%", "Setel ulang zoom ke 100%")}
                    onClick={() => setLightboxMedia((prev) => (prev ? { ...prev, zoom: 1 } : null))}
                    className="sapbot-press rounded-lg border border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-800"
                  >
                    100%
                  </button>
                  <button
                    type="button"
                    aria-label={t("Close image preview", "Tutup pratinjau gambar")}
                    onClick={() => setLightboxMedia(null)}
                    className="sapbot-press rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="relative flex flex-1 overflow-auto p-6">
                <button
                  type="button"
                  aria-label={t("Close image preview", "Tutup pratinjau gambar")}
                  onClick={() => setLightboxMedia(null)}
                  className="fixed inset-0 cursor-zoom-out"
                />
                <img
                  src={mediaUrlForAttachment(lightboxMedia.att)}
                  alt={lightboxMedia.att.name}
                  style={{
                    transform: `scale(${lightboxMedia.zoom})`,
                    transformOrigin: "center center",
                  }}
                  className="relative z-10 m-auto max-h-full max-w-full rounded-xl object-contain transition-transform duration-150"
                />
              </div>
            </div>
          ) : null}
        </MotionDialog>

        <MotionDialog
          open={allPinsOpen}
          onClose={() => setAllPinsOpen(false)}
          panelClassName="w-full max-w-lg"
          ariaLabel={t("All Pinned Messages", "Semua Pesan Disematkan")}
        >
          <div className="sapbot-matte-panel w-full rounded-2xl border p-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2 font-semibold text-slate-100">
                <Pin className="h-4 w-4 text-amber-400" />
                <span>{t("All Pinned Messages", "Semua Pesan Disematkan")}</span>
              </div>
              <button
                type="button"
                aria-label={t("Close pinned messages", "Tutup pesan disematkan")}
                onClick={() => setAllPinsOpen(false)}
                className="sapbot-press rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
              {allPinsList.length === 0 ? (
                <p className="py-8 text-center text-slate-500">
                  {t(
                    "No pinned messages across threads yet.",
                    "Belum ada pesan disematkan di utas mana pun.",
                  )}
                </p>
              ) : (
                allPinsList.map((pin) => (
                  <button
                    key={pin.id}
                    type="button"
                    onClick={() => {
                      setSelectedThreadId(pin.threadId);
                      setAllPinsOpen(false);
                    }}
                    className="sapbot-matte-card sapbot-press block w-full rounded-xl border p-3 text-left transition hover:border-zinc-500"
                  >
                    <div className="mb-1 flex items-center justify-between text-[10px] text-amber-300">
                      <span className="font-semibold">{pin.threadTitle}</span>
                      <span className="inline-flex items-center gap-1 text-slate-300">
                        <ExternalLink className="h-3 w-3" />
                        {t("Jump to thread", "Buka utas")}
                      </span>
                    </div>
                    <div className="line-clamp-3 whitespace-pre-wrap text-slate-200">{pin.content}</div>
                  </button>
                ))
              )}
            </div>
          </div>
        </MotionDialog>

        {contextMenuState &&
          (() => {
            const zoomFactor = Math.max(0.5, (Number(personalSettings.interfaceSize) || 100) / 100);
            const clampedLeft = Math.max(
              8,
              Math.min(contextMenuState.x / zoomFactor, window.innerWidth / zoomFactor - 208),
            );
            const clampedTop = Math.max(
              8,
              Math.min(contextMenuState.y / zoomFactor, window.innerHeight / zoomFactor - 248),
            );
            return (
              <>
                <button
                  type="button"
                  aria-label={t("Close context menu", "Tutup menu konteks")}
                  onClick={() => setContextMenuState(null)}
                  className="fixed inset-0 z-40 cursor-default"
                />
                <div
                  style={{ left: clampedLeft, top: clampedTop }}
                  className="sapbot-matte-panel fixed z-50 w-48 rounded-xl border p-1.5 text-xs shadow-2xl"
                >
                  {contextMenuState.message.content && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(contextMenuState.message.content)
                          .catch(() => setBannerError(t("Failed to copy message.", "Gagal menyalin pesan.")));
                        setContextMenuState(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                    >
                      <Copy className="h-3.5 w-3.5 text-slate-400" />
                      <span>{t("Copy markdown", "Salin markdown")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void handleTogglePin(contextMenuState.message.id);
                      setContextMenuState(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                  >
                    <Pin className="h-3.5 w-3.5 text-amber-400" />
                    <span>
                      {contextMenuState.message.pinned
                        ? t("Unpin message", "Lepas sematan")
                        : t("Pin message", "Sematkan pesan")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleBranchThread(contextMenuState.message.id);
                      setContextMenuState(null);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                  >
                    <GitBranch className="h-3.5 w-3.5 text-slate-300" />
                    <span>{t("Branch thread here", "Cabangkan utas di sini")}</span>
                  </button>
                  {contextMenuState.message.content && (
                    <button
                      type="button"
                      onClick={() => {
                        void speakWithSafeFallback(window.sapbot, contextMenuState.message.content, {
                          language: personalSettings.language,
                          speechSpeed: personalSettings.speechSpeed,
                        })
                          .then((res) => {
                            if (!res.ok && res.error) {
                              setBannerError(res.error);
                            }
                          })
                          .catch((err) =>
                            setBannerError(
                              err instanceof Error
                                ? err.message
                                : t("Voice playback failed.", "Pemutaran suara gagal."),
                            ),
                          );
                        setContextMenuState(null);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{t("Speak aloud", "Bacakan lantang")}</span>
                    </button>
                  )}
                  <div className="my-1 border-t border-slate-800" />
                  {confirmContextDelete ? (
                    <div className="flex items-center gap-1 px-1 py-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          void handleDeleteMessage(contextMenuState.message.id);
                          setContextMenuState(null);
                        }}
                        className="flex-1 rounded-lg bg-rose-500/20 px-2 py-1 text-left font-semibold text-rose-200 hover:bg-rose-500/30"
                      >
                        {t("Confirm delete", "Yakin hapus")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmContextDelete(false)}
                        className="rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmContextDelete(true)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/15"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t("Delete message", "Hapus pesan")}</span>
                    </button>
                  )}
                </div>
              </>
            );
          })()}

        {showOnboarding && appInfo && (
          <FirstRunFlow
            platform={appInfo.platform}
            personalSettings={personalSettings}
            providers={providers}
            credentials={credentials}
            initialProviderId={selectedAgent?.providerId ?? "claude"}
            initialModel={selectedAgent?.model ?? ""}
            hiddenModels={serverSettings.hiddenModels}
            onRefreshProviders={refreshProviders}
            onSaveCredential={async (input) => {
              await window.sapbot.saveCredential(input);
              await refreshProviders(true);
            }}
            onSignInProvider={(id, mode) => window.sapbot.signInProvider(id, mode)}
            onUpdatePersonal={handleUpdatePersonal}
            onApplyDefaultModel={async (providerId, model) => {
              const target = selectedAgent ?? agents[0];
              if (target) await handleUpdateAgent({ id: target.id, providerId, model });
            }}
            onEnableComputerUse={async (enabled) => {
              await window.sapbot.setComputerUseEnabled(enabled);
            }}
            onServerConnected={reloadForServerSwitch}
          />
        )}

        <AdminPinUnlockModal
          request={adminPinPromptState?.request ?? null}
          onResolve={(result) => {
            const current = adminPinPromptState;
            setAdminPinPromptState(null);
            current?.resolve(result);
          }}
        />
      </div>
    </I18nProvider>
  );
}
