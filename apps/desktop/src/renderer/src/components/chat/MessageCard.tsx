import {
  type AttachmentRef,
  isDarkBotHex,
  type Message,
  type PersonalSettings,
  type TurnCheckpoint,
} from "@sapbot/contracts";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  GitBranch,
  History,
  Maximize2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  Quote,
  RotateCcw,
  SmilePlus,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { formatCompactToolLabel } from "../../../../shared/channel-ux.js";
import { describeChatFailure } from "../../../../shared/chat-recovery.js";
import {
  createChatAutoScrollState,
  handleScrollUpdate,
  handleUserWheelUp,
  markProgrammaticSnap,
} from "../../../../shared/chat-scroll-state.js";
import { createRafScrollScheduler } from "../../../../shared/composer-perf.js";
import { extractMessageDeliverables } from "../../../../shared/productivity-helpers.js";
import {
  reduceStepsAutoExpand,
  resolveMessageStreamingUiState,
  STEPS_LOG_DISPLAY_LIMITS,
  truncateTextForDisplay,
} from "../../../../shared/streaming-markdown.js";
import { useI18n } from "../../i18n.js";
import {
  isSafeInlineImageAttachment,
  isVideoAttachment,
  mediaUrlForAttachment,
} from "../../utils/attachmentStaging.js";
import type { ReplyQuoteTarget } from "../ChatComposer.js";
import type { GenerativeUiActionHandler } from "../GenerativeUiBlock.js";
import { HtmlBlockCard } from "../HtmlBlockCard.js";
import { MarkdownBody } from "../MarkdownBody.js";
import { MotionDialog, SAPBOT_EXIT_TRANSITION, SAPBOT_FAST_SPRING } from "../MotionPrimitives.js";
import { buildToolCallUnifiedDiff, VisualDiffViewerModal } from "../VisualDiffViewerModal.js";
import { VideoAttachmentCard } from "./VideoAttachmentCard.js";

const QUICK_REACTIONS = ["👍", "🚀", "🔥", "❤️"];

export function isImageAttachment(att: AttachmentRef): boolean {
  return isSafeInlineImageAttachment(att);
}

export function isSvgAttachment(att: AttachmentRef): boolean {
  return att.mimeType.toLowerCase() === "image/svg+xml" || /\.svg$/iu.test(att.name);
}

export { isVideoAttachment, mediaUrlForAttachment };

export function StreamingElapsedBadge({ startIso }: { startIso?: string }) {
  const { t } = useI18n();
  const [elapsedSec, setElapsedSec] = useState(() => {
    const started = startIso ? Date.parse(startIso) : NaN;
    return Number.isFinite(started) ? Math.max(0, Math.floor((Date.now() - started) / 1000)) : 0;
  });

  useEffect(() => {
    const started = startIso ? Date.parse(startIso) : NaN;
    const baseMs = Number.isFinite(started) ? started : Date.now();
    const update = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [startIso]);

  return (
    <span className="font-mono text-[10.5px] tabular-nums text-[color:var(--k3-text-tertiary)]">
      {elapsedSec >= 60
        ? `${Math.floor(elapsedSec / 60)}${t("m", "m")} ${elapsedSec % 60}${t("s", "d")}`
        : `${elapsedSec}${t("s", "d")}`}
    </span>
  );
}

export function StepsDrawerCard({
  toolCalls,
  reasoning,
  hasReasoning,
  isStreaming = false,
}: {
  toolCalls: Message["toolCalls"];
  reasoning: string;
  hasReasoning: boolean;
  isStreaming?: boolean;
}) {
  const { t } = useI18n();
  const [showFullLog, setShowFullLog] = useState(false);
  const [fullLogModalOpen, setFullLogModalOpen] = useState(false);
  const [collapsedToolIds, setCollapsedToolIds] = useState<Set<string>>(() => new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toolDiffState, setToolDiffState] = useState<{ title: string; diff: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollStateRef = useRef(createChatAutoScrollState(true));
  const scrollSchedulerRef = useRef<ReturnType<typeof createRafScrollScheduler> | null>(null);
  if (!scrollSchedulerRef.current) {
    scrollSchedulerRef.current = createRafScrollScheduler();
  }

  const hiddenToolCount =
    !showFullLog && toolCalls.length > STEPS_LOG_DISPLAY_LIMITS.maxToolCallsCollapsed
      ? toolCalls.length - STEPS_LOG_DISPLAY_LIMITS.maxToolCallsCollapsed
      : 0;
  const visibleToolCalls =
    hiddenToolCount > 0 ? toolCalls.slice(-STEPS_LOG_DISPLAY_LIMITS.maxToolCallsCollapsed) : toolCalls;
  const reasoningDisplay = showFullLog
    ? { text: reasoning, truncated: false, hiddenChars: 0 }
    : truncateTextForDisplay(reasoning, STEPS_LOG_DISPLAY_LIMITS.maxReasoningChars, true);
  const hasAnyBudgetTruncation =
    hiddenToolCount > 0 ||
    reasoningDisplay.truncated ||
    visibleToolCalls.some(
      (tool) =>
        (tool.input?.length ?? 0) > STEPS_LOG_DISPLAY_LIMITS.maxToolInputChars ||
        (tool.output?.length ?? 0) > STEPS_LOG_DISPLAY_LIMITS.maxToolOutputChars,
    );

  const buildFullLogText = () => {
    const parts: string[] = [];
    for (const tool of toolCalls) {
      parts.push(`[${tool.status.toUpperCase()}] ${tool.name}`);
      if (tool.input) parts.push(`Input:\n${tool.input}`);
      if (tool.output) parts.push(`Output:\n${tool.output}`);
      parts.push("");
    }
    if (hasReasoning) {
      parts.push("--- Reasoning ---");
      parts.push(reasoning);
    }
    return parts.join("\n").trim();
  };

  const copySnippet = (id: string, text: string) => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedId(id);
        window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
      })
      .catch(() => {});
  };

  useEffect(() => {
    const scheduler = scrollSchedulerRef.current;
    return () => scheduler?.cancel();
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!isStreaming || !scrollStateRef.current.pinnedToBottom || !el) return;
    scrollSchedulerRef.current?.schedule(el, (nextTop) => {
      if (!scrollStateRef.current.pinnedToBottom) return;
      markProgrammaticSnap(scrollStateRef.current, {
        scrollTop: nextTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      });
      scrollStateRef.current.lastScrollTop = nextTop;
    });
  }, [isStreaming, toolCalls.length, reasoning]);

  const toggleToolCollapsed = (id: string) => {
    setCollapsedToolIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <>
      <div
        ref={scrollRef}
        data-steps-drawer="true"
        onWheel={(e) => {
          const el = e.currentTarget;
          const res = handleUserWheelUp(scrollStateRef.current, e.deltaY, {
            scrollTop: el.scrollTop,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
          });
          if (res.unpinned) {
            scrollSchedulerRef.current?.cancel();
          }
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const update = handleScrollUpdate(scrollStateRef.current, {
            scrollTop: el.scrollTop,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
          });
          if (update.shouldCancelScheduled) {
            scrollSchedulerRef.current?.cancel();
          }
        }}
        style={{ overflowAnchor: "none" }}
        className="k3-surface max-h-80 overflow-y-auto overflow-x-hidden space-y-2 rounded-2xl p-3 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] pb-1.5 text-[10.5px] text-[color:var(--k3-text-secondary)]">
          <span>
            {hiddenToolCount > 0
              ? t(
                  `Showing latest ${visibleToolCalls.length} of ${toolCalls.length} tool steps`,
                  `Menampilkan ${visibleToolCalls.length} langkah alat terbaru dari ${toolCalls.length}`,
                )
              : t(
                  `${toolCalls.length} tool step${toolCalls.length === 1 ? "" : "s"}${hasReasoning ? " · reasoning" : ""}`,
                  `${toolCalls.length} langkah alat${hasReasoning ? " · penalaran" : ""}`,
                )}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => copySnippet("__all__", buildFullLogText())}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
            >
              {copiedId === "__all__" ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{copiedId === "__all__" ? t("Copied", "Tersalin") : t("Copy", "Salin")}</span>
            </button>
            <button
              type="button"
              onClick={() => setFullLogModalOpen(true)}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium"
            >
              <Maximize2 className="h-3 w-3" />
              <span>{t("Expand log", "Perbesar log")}</span>
            </button>
          </div>
        </div>
        {visibleToolCalls.map((tool) => {
          const isToolCollapsed = collapsedToolIds.has(tool.id);
          const statusLabel =
            tool.status === "error"
              ? t("error", "galat")
              : tool.status === "completed"
                ? t("completed", "selesai")
                : t("running", "berjalan");
          const inputDisplay =
            tool.input !== undefined
              ? showFullLog
                ? { text: tool.input, truncated: false, hiddenChars: 0 }
                : truncateTextForDisplay(tool.input, STEPS_LOG_DISPLAY_LIMITS.maxToolInputChars)
              : null;
          const outputDisplay = tool.output
            ? showFullLog
              ? { text: tool.output, truncated: false, hiddenChars: 0 }
              : truncateTextForDisplay(tool.output, STEPS_LOG_DISPLAY_LIMITS.maxToolOutputChars)
            : null;
          return (
            <div
              key={tool.id}
              className="space-y-1 border-b border-[color:var(--k3-border-subtle)] pb-2 last:border-b-0 last:pb-0"
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggleToolCollapsed(tool.id)}
                  aria-expanded={!isToolCollapsed}
                  title={tool.name}
                  className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-[11.5px] font-medium text-[color:var(--k3-text-primary)] hover:text-white"
                >
                  {isToolCollapsed ? (
                    <ChevronRight className="h-3 w-3 shrink-0 text-[color:var(--k3-text-tertiary)]" />
                  ) : (
                    <ChevronDown className="h-3 w-3 shrink-0 text-[color:var(--k3-text-tertiary)]" />
                  )}
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      tool.status === "error"
                        ? "bg-[#FB2B3E]"
                        : tool.status === "completed"
                          ? "bg-[#14C16F]"
                          : "bg-[#F59312]"
                    }`}
                  />
                  <span className="min-w-0 truncate">{formatCompactToolLabel(tool.name, 48)}</span>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  {(() => {
                    const synthesizedDiff = buildToolCallUnifiedDiff(tool.name, tool.input);
                    if (!synthesizedDiff) return null;
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          setToolDiffState({
                            title: `${tool.name} · ${formatCompactToolLabel(tool.name, 48)}`,
                            diff: synthesizedDiff,
                          })
                        }
                        title={t(
                          "Inspect visual diff (Unified / Split)",
                          "Lihat diff visual (Terpadu / Berdampingan)",
                        )}
                        className="inline-flex items-center gap-1 rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-sky-300 hover:border-sky-400/50"
                      >
                        <FileCode2 className="h-3 w-3" />
                        {t("Diff", "Diff")}
                      </button>
                    );
                  })()}
                  {(tool.input || tool.output) && (
                    <button
                      type="button"
                      onClick={() =>
                        copySnippet(
                          tool.id,
                          [
                            tool.name,
                            tool.input ? `Input:\n${tool.input}` : "",
                            tool.output ? `Output:\n${tool.output}` : "",
                          ]
                            .filter(Boolean)
                            .join("\n\n"),
                        )
                      }
                      aria-label={t(`Copy ${tool.name} log`, `Salin log ${tool.name}`)}
                      title={t("Copy step", "Salin langkah")}
                      className="rounded p-0.5 text-[color:var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[color:var(--k3-text-primary)]"
                    >
                      {copiedId === tool.id ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  )}
                  <span
                    className={`shrink-0 font-mono text-[10px] ${
                      tool.status === "error" ? "text-rose-400" : "text-[color:var(--k3-text-tertiary)]"
                    }`}
                  >
                    {statusLabel}
                  </span>
                </div>
              </div>
              {!isToolCollapsed && inputDisplay && (
                <pre className="ml-4 whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-[color:var(--k3-text-secondary)] [overflow-wrap:anywhere]">
                  {inputDisplay.text}
                </pre>
              )}
              {!isToolCollapsed && outputDisplay && (
                <pre
                  className={`ml-4 max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border px-2.5 py-1.5 font-mono text-[10.5px] leading-relaxed [overflow-wrap:anywhere] ${
                    tool.status === "error"
                      ? "border-rose-500/30 bg-rose-950/30 text-rose-300"
                      : "border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] text-[color:var(--k3-text-secondary)]"
                  }`}
                >
                  {outputDisplay.text}
                </pre>
              )}
            </div>
          );
        })}
        {hasReasoning && (
          <pre
            className={`whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[color:var(--k3-text-secondary)] [overflow-wrap:anywhere] ${
              toolCalls.length > 0 ? "border-t border-[color:var(--k3-border-subtle)] pt-2" : ""
            }`}
          >
            {reasoningDisplay.text}
          </pre>
        )}
        {(hasAnyBudgetTruncation || showFullLog) && (
          <div className="flex justify-end gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setShowFullLog((prev) => !prev)}
              className="k3-cta-secondary rounded-lg px-2.5 py-0.5 text-[10.5px] font-medium transition"
            >
              {showFullLog
                ? t("Collapse long log", "Ringkas log penuh")
                : t("Show full log", "Tampilkan log penuh")}
            </button>
          </div>
        )}
      </div>

      <MotionDialog
        open={fullLogModalOpen}
        onClose={() => setFullLogModalOpen(false)}
        ariaLabel={t("Full execution steps log", "Log langkah eksekusi penuh")}
        panelClassName="k3-pane flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[color:var(--k3-text-primary)]">
              {t("Execution Steps & Tool Log", "Log Langkah Eksekusi & Alat")}
            </h3>
            <p className="text-[11px] text-[color:var(--k3-text-tertiary)]">
              {t(`${toolCalls.length} tool call(s)`, `${toolCalls.length} pemanggilan alat`)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => copySnippet("__modal_all__", buildFullLogText())}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
            >
              {copiedId === "__modal_all__" ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>
                {copiedId === "__modal_all__" ? t("Copied", "Tersalin") : t("Copy all", "Salin semua")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setFullLogModalOpen(false)}
              aria-label={t("Close log", "Tutup log")}
              className="k3-row-hover rounded-lg p-1.5 text-[color:var(--k3-text-secondary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5 text-xs">
          {toolCalls.map((tool) => (
            <div key={`modal-${tool.id}`} className="k3-surface space-y-2 rounded-xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-[color:var(--k3-text-primary)] break-all">
                  {tool.name}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] ${
                    tool.status === "error"
                      ? "bg-rose-500/20 text-rose-300"
                      : tool.status === "completed"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-amber-500/20 text-amber-300"
                  }`}
                >
                  {tool.status}
                </span>
              </div>
              {tool.input ? (
                <pre className="whitespace-pre-wrap break-words rounded-lg border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-2.5 font-mono text-[11px] leading-relaxed text-[color:var(--k3-text-secondary)] [overflow-wrap:anywhere]">
                  {tool.input}
                </pre>
              ) : null}
              {tool.output ? (
                <pre
                  className={`whitespace-pre-wrap break-words rounded-lg border p-2.5 font-mono text-[11px] leading-relaxed [overflow-wrap:anywhere] ${
                    tool.status === "error"
                      ? "border-rose-500/30 bg-rose-950/30 text-rose-200"
                      : "border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] text-[color:var(--k3-text-primary)]"
                  }`}
                >
                  {tool.output}
                </pre>
              ) : null}
            </div>
          ))}
          {hasReasoning ? (
            <div className="k3-surface space-y-1.5 rounded-xl p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--k3-text-tertiary)]">
                {t("Reasoning", "Penalaran")}
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[color:var(--k3-text-secondary)] [overflow-wrap:anywhere]">
                {reasoning}
              </pre>
            </div>
          ) : null}
        </div>
      </MotionDialog>
      <VisualDiffViewerModal
        open={toolDiffState !== null}
        title={toolDiffState?.title ?? ""}
        diffText={toolDiffState?.diff ?? ""}
        onClose={() => setToolDiffState(null)}
      />
    </>
  );
}

function ArtifactResult({ id, version, title }: { id: string; version: number; title: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setContent(null);
    setUnavailable(false);
    window.sapbot
      .listArtifactVersions(id)
      .then((rows) => {
        if (!active) return;
        const match = rows.find((row) => row.artifactId === id && row.version === version);
        if (match) setContent(match.content);
        else setUnavailable(true);
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [open, id, version]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[10.5px] text-[color:var(--k3-text-primary)]"
      >
        <span className="truncate">{title}</span> v{version}
      </button>
      <MotionDialog
        open={open}
        onClose={() => setOpen(false)}
        ariaLabel={title}
        panelClassName="k3-pane flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 p-4">
          <h3 className="truncate font-semibold">
            {title} · v{version}
          </h3>
          <button type="button" className="k3-cta-secondary px-3 py-1" onClick={() => setOpen(false)}>
            {t("Close", "Tutup")}
          </button>
        </div>
        <pre className="overflow-auto whitespace-pre-wrap break-words p-4 text-sm">
          {unavailable
            ? t("This version is unavailable.", "Versi ini tidak tersedia.")
            : (content ?? t("Loading…", "Memuat…"))}
        </pre>
      </MotionDialog>
    </>
  );
}

export interface MessageCardProps {
  message: Message;
  isSuperseded?: boolean;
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
  onOpenWorkspaceFile: (relativePath: string, fallbackPaths?: string[]) => void;
  onOpenExternalLink: (url: string) => void;
  onGenerativeUiAction?: GenerativeUiActionHandler;
  onOpenMediaLightbox?: (att: AttachmentRef) => void;
  onOpenAttachmentPreview?: (att: AttachmentRef) => void;
  onOpenContextMenu?: (message: Message, x: number, y: number) => void;
  onClearAgentError?: () => void;
  onRetry?: (message: Message) => void;
  onEditMessage?: (message: Message) => void;
  onDelete: (messageId: string) => void;
  checkpoint?: TurnCheckpoint;
  isRestoringCheckpoint?: boolean;
  onRestoreCheckpoint?: (checkpoint: TurnCheckpoint, tree: string) => void | Promise<void>;
}

export function MessageCard({
  message,
  isSuperseded = false,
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
  onGenerativeUiAction,
  onOpenMediaLightbox,
  onOpenAttachmentPreview,
  onOpenContextMenu,
  onClearAgentError,
  onRetry,
  onEditMessage,
  onDelete,
  checkpoint,
  isRestoringCheckpoint = false,
  onRestoreCheckpoint,
}: MessageCardProps) {
  const { t } = useI18n();
  const failure =
    message.errorMessage || message.status === "interrupted" || message.status === "error"
      ? describeChatFailure(message.errorMessage, message.status === "interrupted", t)
      : null;
  const retryAt = failure?.seconds ? Date.parse(message.updatedAt) + failure.seconds * 1000 : 0;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!retryAt || retryAt <= Date.now()) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= retryAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [retryAt]);
  const waitSeconds = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const hasReasoning = message.reasoning.trim().length > 0;
  const hasTools = message.toolCalls.length > 0;
  const hasSteps = hasReasoning || hasTools;
  const deliverables = useMemo(() => extractMessageDeliverables(message), [message]);
  const stepCount = message.toolCalls.length + (hasReasoning && !hasTools ? 1 : 0);
  const hasErrorStep = message.toolCalls.some((tc) => tc.status === "error");
  const [showSteps, setShowSteps] = useState(
    () => defaultExpandSteps || (message.status === "streaming" && hasSteps),
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [plan, setPlan] = useState<{ id: string; tree: string; count: number } | null>(null);
  const [previewError, setPreviewError] = useState("");
  const restoreId = checkpoint?.restoredSafetyCheckpointId ?? checkpoint?.id;
  const confirmUndoCheckpoint = plan?.id === restoreId ? plan : null;
  const [showCheckpointFiles, setShowCheckpointFiles] = useState(false);
  const [checkpointDiffModal, setCheckpointDiffModal] = useState<{
    open: boolean;
    loading: boolean;
    diff: string;
    truncated: boolean;
    error: string | null;
  }>({ open: false, loading: false, diff: "", truncated: false, error: null });
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const userStepsOverrideRef = useRef(false);
  const prevStatusRef = useRef(message.status);
  const prevDefaultExpandRef = useRef(defaultExpandSteps);

  useEffect(() => {
    const next = reduceStepsAutoExpand({
      defaultExpandSteps,
      prevDefaultExpandSteps: prevDefaultExpandRef.current,
      prevStatus: prevStatusRef.current,
      currentStatus: message.status,
      hasSteps,
      hasErrorStep,
      prevShowSteps: showSteps,
      userOverrode: userStepsOverrideRef.current,
    });
    prevDefaultExpandRef.current = defaultExpandSteps;
    prevStatusRef.current = message.status;
    userStepsOverrideRef.current = next.userOverrode;
    if (next.showSteps !== showSteps) {
      setShowSteps(next.showSteps);
    }
  }, [defaultExpandSteps, message.status, hasSteps, hasErrorStep, showSteps]);

  useEffect(() => {
    if (!confirmDelete) return;
    const timer = setTimeout(() => setConfirmDelete(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmDelete]);

  useEffect(() => {
    if (!confirmUndoCheckpoint) return;
    const timer = setTimeout(() => setPlan(null), 5000);
    return () => clearTimeout(timer);
  }, [confirmUndoCheckpoint]);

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
            className="k3-surface k3-row-hover rounded-full px-2 py-0.5 text-[10px] text-[color:var(--k3-text-primary)] transition"
          >
            {emoji} {Array.isArray(actors) ? actors.length : Number(actors) || 1}
          </button>
        ))}
      </div>
    ) : null;

  // Render hover toolbar in an out-of-flow floating pill so showing/hiding it never shifts messages.
  const actionFooter = (
    <div
      className={`k3-elevated flex w-max flex-nowrap items-center gap-1 rounded-full border text-[11px] ${
        compactActions ? "px-2 py-0.5" : "px-2.5 py-1"
      }`}
    >
      <div className="relative flex items-center">
        <button
          type="button"
          onClick={() => setReactionsOpen((prev) => !prev)}
          aria-expanded={reactionsOpen}
          aria-label={t("Add reaction", "Beri reaksi")}
          title={t("Add reaction", "Beri reaksi")}
          className="k3-row-hover inline-flex items-center justify-center rounded-full p-1 text-[color:var(--k3-text-secondary)] transition hover:text-[color:var(--k3-text-primary)]"
        >
          <SmilePlus className="h-3.5 w-3.5" />
        </button>
        {reactionsOpen && (
          <div className="k3-elevated absolute bottom-full left-0 mb-1.5 flex items-center gap-0.5 rounded-full px-1.5 py-0.5">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                type="button"
                key={emoji}
                aria-label={t(`React with ${emoji}`, `Beri reaksi ${emoji}`)}
                onClick={() => {
                  setReactionsOpen(false);
                  onReact(message.id, emoji);
                }}
                className="k3-row-hover rounded-full px-1.5 py-0.5 text-[11px] opacity-85 transition hover:opacity-100"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
      </div>

      <span className="k3-hairline h-3.5 w-px shrink-0" aria-hidden="true" />

      <div className="flex flex-nowrap items-center gap-1 text-[color:var(--k3-text-secondary)]">
        {message.content && (
          <>
            <button
              type="button"
              onClick={() => onCopy(message.content)}
              title={t("Copy message markdown", "Salin markdown pesan")}
              className="k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:text-[color:var(--k3-text-primary)]"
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
              className="k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:text-[color:var(--k3-text-primary)]"
            >
              <Quote className="h-3 w-3" />
              {t("Quote", "Kutip")}
            </button>
          </>
        )}
        {message.role === "user" && message.content && onEditMessage && (
          <button
            type="button"
            onClick={() => onEditMessage(message)}
            title={t("Edit message in composer", "Ubah pesan di kolom ketik")}
            className="k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:text-[color:var(--k3-text-primary)]"
          >
            <Pencil className="h-3 w-3" />
            {t("Edit", "Ubah")}
          </button>
        )}
        {onRetry &&
          (!failure || message.role === "user") &&
          ((message.role === "user" && Boolean(message.content)) ||
            (message.role === "assistant" && message.status !== "streaming")) && (
            <button
              type="button"
              onClick={() => onRetry(message)}
              title={
                message.role === "user"
                  ? t("Resend this message", "Kirim ulang pesan ini")
                  : t("Retry response", "Coba ulangi respons")
              }
              className="k3-row-hover inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] hover:text-emerald-400"
            >
              <RotateCcw className="h-3 w-3" />
              {message.role === "user" ? t("Resend", "Kirim Ulang") : t("Retry", "Coba Lagi")}
            </button>
          )}
        <div className="relative flex items-center">
          <button
            type="button"
            onClick={() => {
              setMoreActionsOpen((prev) => !prev);
              setConfirmDelete(false);
            }}
            aria-expanded={moreActionsOpen}
            aria-label={t("More message actions", "Aksi pesan lainnya")}
            title={t(
              "More actions (Pin, Branch, TTS, Delete)",
              "Aksi lainnya (Sematkan, Cabangkan, TTS, Hapus)",
            )}
            className={`k3-row-hover inline-flex items-center justify-center rounded-full p-1 transition ${
              moreActionsOpen || message.pinned
                ? "text-amber-400"
                : "text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
            }`}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
          {moreActionsOpen && (
            <>
              <button
                type="button"
                aria-label={t("Close actions menu", "Tutup menu aksi")}
                onClick={() => {
                  setMoreActionsOpen(false);
                  setConfirmDelete(false);
                }}
                className="fixed inset-0 z-30 cursor-default"
              />
              <div className="k3-elevated absolute bottom-full right-0 z-40 mb-1.5 w-44 rounded-xl border p-1 text-[11px] shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    setMoreActionsOpen(false);
                    onTogglePin(message.id);
                  }}
                  className={`k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left ${
                    message.pinned ? "text-amber-400" : "text-[color:var(--k3-text-primary)]"
                  }`}
                >
                  <Pin className="h-3 w-3 shrink-0" />
                  <span>
                    {message.pinned ? t("Unpin message", "Lepas sematan") : t("Pin message", "Sematkan")}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreActionsOpen(false);
                    onBranchFromHere(message.id);
                  }}
                  className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
                >
                  <GitBranch className="h-3 w-3 shrink-0" />
                  <span>{t("Branch from here", "Cabangkan dari sini")}</span>
                </button>
                {message.content ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreActionsOpen(false);
                      onSpeak(message.content);
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[color:var(--k3-text-primary)]"
                  >
                    <Volume2 className="h-3 w-3 shrink-0" />
                    <span>{t("Read aloud (TTS)", "Bacakan lantang (TTS)")}</span>
                  </button>
                ) : null}
                <div className="my-1 border-t border-[color:var(--k3-border-subtle)]" />
                {confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setMoreActionsOpen(false);
                      onDelete(message.id);
                    }}
                    className="sapbot-solid-accent flex w-full items-center gap-2 rounded-lg bg-rose-600 px-2.5 py-1.5 text-left font-semibold text-white hover:bg-rose-700"
                  >
                    <Trash2 className="h-3 w-3 shrink-0" />
                    <span>{t("Confirm delete", "Konfirmasi hapus")}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-rose-400"
                  >
                    <Trash2 className="h-3 w-3 shrink-0" />
                    <span>{t("Delete message", "Hapus pesan")}</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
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
                className="k3-surface group/media relative overflow-hidden rounded-xl transition hover:border-[color:var(--k3-border-strong)]"
              >
                <img
                  src={mediaUrlForAttachment(att)}
                  alt={att.name}
                  className="max-h-56 max-w-[280px] object-contain"
                />
                <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[color:var(--k3-text-primary)] opacity-0 transition-opacity group-hover/media:opacity-100 group-focus-visible/media:opacity-100">
                  {isSvgAttachment(att) ? "SVG" : att.name}
                </span>
              </button>
            );
          }
          if (isVideoAttachment(att)) {
            return <VideoAttachmentCard key={att.id} attachment={att} />;
          }
          return (
            <button
              key={att.id}
              type="button"
              onClick={() =>
                onOpenAttachmentPreview
                  ? onOpenAttachmentPreview(att)
                  : void onOpenWorkspaceFile(att.path || att.name)
              }
              title={t(`Preview ${att.name}`, `Pratinjau ${att.name}`)}
              aria-label={t(`Preview ${att.name}`, `Pratinjau ${att.name}`)}
              className={`inline-flex min-w-0 max-w-[220px] items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] transition ${
                isUserSolid
                  ? isDarkBotHex(userColor)
                    ? "bg-black/20 text-white hover:bg-black/30"
                    : "bg-black/10 text-[#090A0C] hover:bg-black/15"
                  : "k3-surface k3-row-hover text-[color:var(--k3-text-primary)]"
              }`}
            >
              <Paperclip className="h-3 w-3 shrink-0" />
              <span className="truncate">{att.name}</span>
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
        className="flex flex-col items-end pb-1"
        onContextMenu={(e) => {
          if (!onOpenContextMenu) return;
          e.preventDefault();
          onOpenContextMenu(message, e.clientX, e.clientY);
        }}
      >
        <div className="group/msg relative inline-flex max-w-[min(100%,78%)] min-w-0 flex-col items-end">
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
            className={`w-fit max-w-full rounded-[18px] rounded-br-[4px] border px-4 py-2.5 text-[13.5px] leading-relaxed ${
              message.pinned
                ? "border-amber-500/40 bg-[var(--k3-bg-elevated)] text-[color:var(--k3-text-primary)]"
                : bubbleStyle === "minimal"
                  ? "border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] text-[color:var(--k3-text-primary)]"
                  : "sapbot-solid-accent sapbot-user-bubble"
            }`}
          >
            {(() => {
              const quoteMatch = message.content.match(
                /^>\s*(?:\[([^\]]+)\]:\s*)?([^\n]+)(?:\n\n([\s\S]*))?$/,
              );
              if (quoteMatch && quoteMatch[3] !== undefined) {
                const quoteAuthor = quoteMatch[1]?.trim();
                const quoteBody = quoteMatch[2]?.trim() ?? "";
                const mainBody = quoteMatch[3];
                return (
                  <div className="space-y-2">
                    <div
                      className={`rounded-lg border-l-2 px-2.5 py-1.5 text-xs ${
                        isSolidUser
                          ? "border-white/50 bg-black/20 text-white/90"
                          : "border-[var(--sapbot-accent)] bg-[var(--k3-bg-sidebar)] text-[color:var(--k3-text-secondary)]"
                      }`}
                    >
                      {quoteAuthor ? (
                        <div className="mb-0.5 text-[10.5px] font-semibold opacity-90">{quoteAuthor}</div>
                      ) : null}
                      <div className="line-clamp-3 whitespace-pre-wrap break-words">{quoteBody}</div>
                    </div>
                    <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">
                      {mainBody}
                    </div>
                  </div>
                );
              }
              return (
                <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed">
                  {message.content}
                </div>
              );
            })()}
            {renderAttachmentGallery(message.attachments, isSolidUser)}
          </div>
          {reactionBadges}
          <div className="pointer-events-none absolute top-full right-0 z-30 pt-1.5 opacity-0 transition-opacity duration-150 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100">
            {actionFooter}
          </div>
        </div>
      </motion.div>
    );
  }

  const isStreamingMessage = message.status === "streaming" && !isSuperseded;
  const {
    stage: streamingStage,
    hasVisibleContent,
    activeToolName,
    reasoningPreview,
  } = resolveMessageStreamingUiState(message);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: "easeOut" } }}
      className="flex flex-col items-start space-y-2 pb-1"
      onContextMenu={(e) => {
        if (!onOpenContextMenu) return;
        e.preventDefault();
        onOpenContextMenu(message, e.clientX, e.clientY);
      }}
    >
      {hasSteps && (
        <div className="w-full max-w-3xl space-y-2">
          <button
            type="button"
            onClick={() => {
              userStepsOverrideRef.current = true;
              setShowSteps((v) => !v);
            }}
            aria-expanded={showSteps}
            className="k3-cta-secondary sapbot-press inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11.5px] font-medium transition"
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
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0, transition: SAPBOT_FAST_SPRING }}
                exit={{ opacity: 0, y: -4, transition: SAPBOT_EXIT_TRANSITION }}
              >
                <StepsDrawerCard
                  toolCalls={message.toolCalls}
                  reasoning={message.reasoning}
                  hasReasoning={hasReasoning}
                  isStreaming={isStreamingMessage}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      <div className="group/msg relative inline-flex w-fit max-w-[min(100%,48rem)] min-w-0 flex-col items-start">
        <div
          className={`w-fit max-w-full min-w-0 space-y-2 overflow-hidden rounded-[18px] rounded-bl-[4px] border px-4 py-3.5 ${
            message.pinned
              ? "k3-surface border-amber-500/40"
              : bubbleStyle === "minimal"
                ? "border-transparent bg-transparent px-1"
                : "k3-surface"
          }`}
        >
          {deliverables.length > 0 && !isStreamingMessage ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-2.5 py-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-[color:var(--k3-status-safe)]">
                <Sparkles className="h-3 w-3" />
                {t("Deliverables", "Hasil Kerja")}:
              </span>
              {deliverables.map((item) =>
                item.kind === "file" ? (
                  <button
                    key={`${item.kind}:${item.target}`}
                    type="button"
                    onClick={() => onOpenWorkspaceFile(item.target)}
                    title={item.target}
                    className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-emerald-500/30 bg-[var(--k3-bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[color:var(--k3-text-primary)] transition hover:border-emerald-400"
                  >
                    <FileCode2 className="h-3 w-3 shrink-0 text-emerald-400" />
                    <span className="truncate">{item.label}</span>
                  </button>
                ) : item.kind === "url" ? (
                  <button
                    key={`${item.kind}:${item.target}`}
                    type="button"
                    onClick={() => onOpenExternalLink(item.target)}
                    title={item.target}
                    className="inline-flex max-w-[14rem] items-center gap-1 rounded-full border border-sky-500/30 bg-[var(--k3-bg-elevated)] px-2 py-0.5 text-[10.5px] text-[color:var(--k3-text-primary)] transition hover:border-sky-400"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                ) : (
                  item.version && (
                    <ArtifactResult
                      key={JSON.stringify([item.target, item.version])}
                      id={item.target}
                      title={item.label}
                      version={item.version}
                    />
                  )
                ),
              )}
            </div>
          ) : null}

          {hasVisibleContent &&
          (!message.errorMessage || message.content.trim() !== message.errorMessage.trim()) ? (
            <MarkdownBody
              content={message.content}
              isStreaming={isStreamingMessage}
              onOpenWorkspaceFile={onOpenWorkspaceFile}
              onOpenExternalLink={onOpenExternalLink}
              onGenerativeUiAction={onGenerativeUiAction}
            />
          ) : null}

          {isStreamingMessage && (
            <div role="status" aria-live="polite" className={hasVisibleContent ? "pt-1" : "space-y-1.5"}>
              <div className="flex items-center justify-between gap-2 text-xs text-[color:var(--k3-text-secondary)]">
                <span className="inline-flex min-w-0 items-center gap-2">
                  {streamingStage === "tool" ? (
                    <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-amber-400" />
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1" aria-hidden="true">
                      <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      <span className="sapbot-typing-dot h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    </span>
                  )}
                  <span
                    title={activeToolName || undefined}
                    className="truncate font-medium text-[color:var(--k3-text-primary)]"
                  >
                    {streamingStage === "tool" && activeToolName
                      ? (() => {
                          const compact = formatCompactToolLabel(activeToolName, 36);
                          return t(`Running ${compact}...`, `Menjalankan ${compact}...`);
                        })()
                      : streamingStage === "writing"
                        ? t("Writing response...", "Sedang menulis respons...")
                        : t("Thinking...", "Sedang berpikir...")}
                  </span>
                </span>
                <StreamingElapsedBadge startIso={message.createdAt} />
              </div>
              {!hasVisibleContent && !showSteps && reasoningPreview && (
                <div className="line-clamp-2 rounded-lg border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-2.5 py-1.5 text-[11px] italic text-[color:var(--k3-text-secondary)]">
                  {reasoningPreview}
                </div>
              )}
            </div>
          )}

          {message.blocks && message.blocks.length > 0 && (
            <div className="space-y-2 pt-1">
              {message.blocks.map((block) => (
                <HtmlBlockCard key={block.id} block={block} />
              ))}
            </div>
          )}

          {renderAttachmentGallery(message.attachments, false)}

          {failure && (
            <div className="flex items-start justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              <div className="flex min-w-0 items-start gap-2">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <div className="break-words [overflow-wrap:anywhere]">
                  <span role="status">{failure.summary}</span>
                  {waitSeconds > 0 && (
                    <span>
                      {" "}
                      {t(`Try again in ${waitSeconds}s.`, `Coba lagi dalam ${waitSeconds} detik.`)}
                    </span>
                  )}
                  {failure.reference && (
                    <details className="mt-1">
                      <summary className="cursor-pointer">{t("Technical details", "Detail teknis")}</summary>
                      <code>{failure.reference}</code>
                    </details>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {onRetry && (
                  <button
                    type="button"
                    onClick={() => onRetry(message)}
                    disabled={waitSeconds > 0}
                    title={t("Retry previous prompt", "Coba kirim ulang prompt sebelumnya")}
                    className="k3-badge-safe inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition hover:opacity-85"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{t("Retry", "Coba Lagi")}</span>
                  </button>
                )}
                {onClearAgentError && (
                  <button
                    type="button"
                    onClick={onClearAgentError}
                    title={t("Clear agent attention status", "Hapus status butuh perhatian")}
                    className="k3-badge-danger inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition hover:opacity-85"
                  >
                    <X className="h-3 w-3" />
                    <span>{t("Mark as seen", "Tandai sudah dilihat")}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {checkpoint && checkpoint.filesChanged.length > 0 && (
            <div className="k3-surface mt-1 rounded-xl px-3 py-2 text-[11px] text-[color:var(--k3-text-secondary)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  aria-expanded={showCheckpointFiles}
                  onClick={() => setShowCheckpointFiles((v) => !v)}
                  className="inline-flex items-center gap-1.5 font-medium text-[color:var(--k3-text-primary)] hover:opacity-80"
                >
                  {checkpoint.restoredAt ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <History className="h-3.5 w-3.5 text-sky-400" />
                  )}
                  <span>
                    {checkpoint.restoredAt
                      ? t(
                          `Restored (${checkpoint.filesChanged.length} file${checkpoint.filesChanged.length === 1 ? "" : "s"} reverted)`,
                          `Dipulihkan (${checkpoint.filesChanged.length} file dikembalikan)`,
                        )
                      : t(
                          `Checkpoint · ${checkpoint.filesChanged.length} file${checkpoint.filesChanged.length === 1 ? "" : "s"} changed`,
                          `Checkpoint · ${checkpoint.filesChanged.length} file diubah`,
                        )}
                  </span>
                  {showCheckpointFiles ? (
                    <ChevronDown className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
                  ) : (
                    <ChevronRight className="h-3 w-3 text-[color:var(--k3-text-secondary)]" />
                  )}
                </button>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      setCheckpointDiffModal({
                        open: true,
                        loading: true,
                        diff: "",
                        truncated: false,
                        error: null,
                      });
                      try {
                        const res = await window.sapbot.getCheckpointDiff(checkpoint.id);
                        setCheckpointDiffModal({
                          open: true,
                          loading: false,
                          diff: res.diff,
                          truncated: res.truncated,
                          error: null,
                        });
                      } catch (err) {
                        setCheckpointDiffModal({
                          open: true,
                          loading: false,
                          diff: "",
                          truncated: false,
                          error:
                            err instanceof Error
                              ? err.message
                              : t("Failed to load checkpoint diff", "Gagal memuat diff checkpoint"),
                        });
                      }
                    }}
                    className="k3-cta-secondary inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium text-sky-300 transition hover:border-sky-400/50"
                  >
                    <FileCode2 className="h-3 w-3" />
                    <span>{t("View Diff", "Lihat Diff")}</span>
                  </button>
                  {onRestoreCheckpoint &&
                    (!checkpoint.restoredAt || checkpoint.restoredSafetyCheckpointId) && (
                      <div className="flex items-center gap-1.5">
                        {previewError && (
                          <span role="alert" className="text-[10.5px] font-medium text-rose-300">
                            {previewError}
                          </span>
                        )}
                        {confirmUndoCheckpoint ? (
                          <>
                            <button
                              type="button"
                              disabled={isRestoringCheckpoint}
                              onClick={() => {
                                setPlan(null);
                                void onRestoreCheckpoint(checkpoint, confirmUndoCheckpoint.tree);
                              }}
                              className="k3-badge-warn inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition hover:opacity-85 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>
                                {isRestoringCheckpoint
                                  ? t("Restoring...", "Memulihkan...")
                                  : t(
                                      `Restore ${confirmUndoCheckpoint.count} files including later edits`,
                                      `Pulihkan ${confirmUndoCheckpoint.count} file termasuk perubahan sesudahnya`,
                                    )}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPlan(null)}
                              className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                            >
                              {t("Cancel", "Batal")}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={isRestoringCheckpoint}
                            onClick={async () => {
                              if (!restoreId) return;
                              setPreviewError("");
                              try {
                                setPlan({
                                  id: restoreId,
                                  ...(await window.sapbot.previewCheckpoint(restoreId)),
                                });
                              } catch (e) {
                                setPreviewError(e instanceof Error ? e.message : String(e));
                              }
                            }}
                            title={t(
                              "Revert workspace files back to before this agent turn",
                              "Kembalikan file workspace ke kondisi sebelum giliran agen ini",
                            )}
                            className="k3-cta-secondary inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition hover:border-amber-400/50 hover:text-amber-300 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>
                              {checkpoint.restoredSafetyCheckpointId
                                ? t("Undo restore", "Batalkan pemulihan")
                                : t("Undo Turn", "Batalkan Perubahan")}
                            </span>
                          </button>
                        )}
                      </div>
                    )}
                </div>
              </div>

              {showCheckpointFiles && (
                <ul className="mt-1.5 space-y-0.5 border-t border-[color:var(--k3-border-subtle)] pt-1.5 font-mono text-[10.5px] text-[color:var(--k3-text-secondary)]">
                  {checkpoint.filesChanged.slice(0, 20).map((f) => (
                    <li key={`${f.status}:${f.path}`} className="flex items-center gap-1.5 truncate">
                      <span
                        className={
                          f.status === "added"
                            ? "text-emerald-400"
                            : f.status === "deleted"
                              ? "text-rose-400"
                              : "text-amber-300"
                        }
                      >
                        {f.status === "added" ? "+" : f.status === "deleted" ? "-" : "~"}
                      </span>
                      <span className="truncate">{f.path}</span>
                    </li>
                  ))}
                  {checkpoint.filesChanged.length > 20 && (
                    <li className="text-[color:var(--k3-text-tertiary)]">
                      +{checkpoint.filesChanged.length - 20} {t("more files", "file lainnya")}
                    </li>
                  )}
                </ul>
              )}
              <VisualDiffViewerModal
                open={checkpointDiffModal.open}
                title={t(
                  `Checkpoint Diff · ${checkpoint.filesChanged.length} file(s)`,
                  `Diff Checkpoint · ${checkpoint.filesChanged.length} file`,
                )}
                subtitle={checkpoint.workspacePath}
                diffText={checkpointDiffModal.diff}
                truncated={checkpointDiffModal.truncated}
                loading={checkpointDiffModal.loading}
                error={checkpointDiffModal.error}
                onClose={() => setCheckpointDiffModal((prev) => ({ ...prev, open: false }))}
              />
            </div>
          )}

          {reactionBadges}
        </div>

        <div className="pointer-events-none absolute top-full left-0 z-30 pt-1.5 opacity-0 transition-opacity duration-150 group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 group-focus-within/msg:pointer-events-auto group-focus-within/msg:opacity-100">
          {actionFooter}
        </div>
      </div>
    </motion.div>
  );
}

export const MemoizedMessageCard = memo(MessageCard);
