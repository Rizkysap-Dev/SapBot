import type { Thread } from "@sapbot/contracts";
import {
  ArchiveRestore,
  Edit3,
  EyeOff,
  GitBranch,
  MessageSquarePlus,
  Minimize2,
  Pin,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n.js";
import { K3Tooltip } from "./K3Primitives.js";
import { SAPBOT_EXIT_TRANSITION, SAPBOT_FAST_SPRING } from "./MotionPrimitives.js";

export interface ThreadTabsBarProps {
  threads: Thread[];
  selectedThreadId: string | null;
  compact?: boolean;
  accentColor?: string;
  onSelectThread: (threadId: string) => void;
  onCreateThread: () => Promise<void>;
  onRenameThread: (threadId: string, title: string) => Promise<void>;
  onSetThreadHidden: (threadId: string, hidden: boolean) => Promise<void>;
  onSetThreadPinned: (threadId: string, pinned: boolean) => Promise<void>;
  onBranchThread: (threadId: string) => Promise<void>;
  onCompactThread: (threadId: string) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
}

export function ThreadTabsBar({
  threads,
  selectedThreadId,
  compact = false,
  accentColor = "#F93498",
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onSetThreadHidden,
  onSetThreadPinned,
  onBranchThread,
  onCompactThread,
  onDeleteThread,
}: ThreadTabsBarProps) {
  const { t } = useI18n();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [hiddenMenuOpen, setHiddenMenuOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ thread: Thread; x: number; y: number } | null>(null);
  const hiddenMenuRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setConfirmDeleteId(null);
    setContextMenu(null);
  }, [selectedThreadId]);

  useEffect(() => {
    if (!contextMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [contextMenu]);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
    }
  }, [renamingId]);

  useEffect(() => {
    if (!hiddenMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (hiddenMenuRef.current && !hiddenMenuRef.current.contains(event.target as Node)) {
        setHiddenMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setHiddenMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [hiddenMenuOpen]);

  const visibleThreads = useMemo(() => {
    const visible = threads.filter((th) => !th.isHidden);
    return [...visible].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [threads]);

  const hiddenThreads = useMemo(() => threads.filter((th) => th.isHidden), [threads]);
  const activeThread = useMemo(
    () => threads.find((th) => th.id === selectedThreadId) ?? null,
    [threads, selectedThreadId],
  );

  const submitRename = async (threadId: string) => {
    const next = titleDraft.trim();
    if (!next) {
      setRenamingId(null);
      return;
    }
    await onRenameThread(threadId, next);
    setRenamingId(null);
  };

  return (
    <div
      className={
        compact
          ? "flex w-full min-w-0 items-center gap-1.5 text-xs"
          : "flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-3 py-1.5 text-xs"
      }
    >
      <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {visibleThreads.map((th) => {
          const active = th.id === selectedThreadId;
          const isEditing = renamingId === th.id;
          return (
            <div
              key={th.id}
              className={`group relative flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 transition ${
                active
                  ? "text-[var(--k3-text-primary)]"
                  : "k3-row-hover border border-transparent bg-transparent text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
              }`}
            >
              {active && (
                <motion.span
                  layoutId={compact ? "sapbot-thread-tab-compact" : "sapbot-thread-tab-full"}
                  transition={SAPBOT_FAST_SPRING}
                  className="sapbot-matte-pill absolute inset-0 rounded-full border border-[var(--k3-border-strong)]"
                />
              )}
              {!isEditing && active && (
                <span
                  style={{ backgroundColor: accentColor }}
                  className="relative z-10 h-1.5 w-1.5 shrink-0 rounded-full"
                />
              )}
              {isEditing ? (
                <input
                  ref={renameInputRef}
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void submitRename(th.id);
                    }
                    if (e.key === "Escape") setRenamingId(null);
                  }}
                  onBlur={() => void submitRename(th.id)}
                  aria-label={t("Edit thread title", "Ubah judul utas")}
                  className="k3-input relative z-10 w-28 rounded px-1.5 py-0.5 text-[11px] focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => onSelectThread(th.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setConfirmDeleteId(null);
                    setContextMenu({
                      thread: th,
                      x: Math.min(e.clientX, Math.max(16, window.innerWidth - 220)),
                      y: Math.min(e.clientY, Math.max(16, window.innerHeight - 260)),
                    });
                  }}
                  onDoubleClick={() => {
                    setRenamingId(th.id);
                    setTitleDraft(th.title);
                  }}
                  title={
                    th.parentThreadId
                      ? `${th.title} (${t("Branched thread • Double-click to rename • Right-click for options", "Utas cabang • Klik ganda ubah nama • Klik kanan opsi")})`
                      : `${th.title} (${t("Double-click to rename • Right-click for options", "Klik ganda ubah nama • Klik kanan opsi")})`
                  }
                  className="sapbot-press relative z-10 flex max-w-[150px] items-center gap-1.5 text-left text-[11px] font-medium"
                >
                  {th.isPinned && <Pin className="h-3 w-3 shrink-0 text-amber-400" />}
                  {th.parentThreadId && <GitBranch className="h-3 w-3 shrink-0 text-violet-400" />}
                  <span className="truncate">{th.title}</span>
                </button>
              )}

              {visibleThreads.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onSetThreadHidden(th.id, true);
                  }}
                  title={t("Hide thread tab", "Sembunyikan tab utas")}
                  aria-label={`${t("Hide thread", "Sembunyikan utas")} ${th.title}`}
                  className="k3-row-hover sapbot-press relative z-10 inline-flex w-0 overflow-hidden items-center justify-center rounded p-0.5 text-[var(--k3-text-tertiary)] opacity-0 transition-all hover:text-[var(--k3-text-primary)] group-hover:ml-0.5 group-hover:w-4 group-hover:opacity-100 group-focus-within:ml-0.5 group-focus-within:w-4 group-focus-within:opacity-100 focus-visible:ml-0.5 focus-visible:w-4 focus-visible:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => void onCreateThread()}
          title={t("Open new thread tab", "Buka tab utas baru")}
          aria-label={t("New thread tab", "Tab utas baru")}
          className={`sapbot-press inline-flex shrink-0 items-center justify-center rounded-full border text-[11px] text-[var(--k3-text-tertiary)] transition hover:border-[var(--k3-border-strong)] hover:text-[var(--k3-text-primary)] ${
            compact
              ? "h-6 w-6 border-transparent hover:bg-[var(--k3-bg-elevated)]"
              : "gap-1 border-dashed border-[var(--k3-border-subtle)] px-2 py-1"
          }`}
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          {!compact && <span>{t("New", "Baru")}</span>}
        </button>
      </div>

      {!compact && (
        <div className="relative flex shrink-0 items-center gap-1">
          {activeThread && (
            <>
              <K3Tooltip content={t("Rename active thread", "Ubah nama utas aktif")} side="bottom">
                <button
                  type="button"
                  onClick={() => {
                    setRenamingId(activeThread.id);
                    setTitleDraft(activeThread.title);
                  }}
                  aria-label={t("Rename active thread", "Ubah nama utas aktif")}
                  className="k3-row-hover rounded p-1 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                >
                  <Edit3 className="h-3 w-3" />
                </button>
              </K3Tooltip>
              <K3Tooltip
                content={
                  activeThread.isPinned
                    ? t("Unpin thread", "Lepas sematan utas")
                    : t("Pin thread", "Sematkan utas")
                }
                side="bottom"
              >
                <button
                  type="button"
                  onClick={() => void onSetThreadPinned(activeThread.id, !activeThread.isPinned)}
                  aria-label={
                    activeThread.isPinned
                      ? t("Unpin thread", "Lepas sematan utas")
                      : t("Pin thread", "Sematkan utas")
                  }
                  className={`k3-row-hover rounded p-1 ${
                    activeThread.isPinned
                      ? "text-amber-400"
                      : "text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                  }`}
                >
                  <Pin className="h-3 w-3" />
                </button>
              </K3Tooltip>
              <K3Tooltip content={t("Fork branch from thread", "Buat cabang dari utas ini")} side="bottom">
                <button
                  type="button"
                  onClick={() => void onBranchThread(activeThread.id)}
                  aria-label={t("Fork branch from thread", "Buat cabang dari utas ini")}
                  className="k3-row-hover rounded p-1 text-[var(--k3-text-tertiary)] hover:text-violet-300"
                >
                  <GitBranch className="h-3 w-3" />
                </button>
              </K3Tooltip>
              <K3Tooltip content={t("Compact context", "Ringkas konteks")} side="bottom">
                <button
                  type="button"
                  onClick={() => void onCompactThread(activeThread.id)}
                  aria-label={t("Compact thread context", "Ringkas konteks utas")}
                  className="k3-row-hover rounded p-1 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                >
                  <Minimize2 className="h-3 w-3" />
                </button>
              </K3Tooltip>
              {visibleThreads.length > 1 && (
                <>
                  <K3Tooltip content={t("Hide active thread", "Sembunyikan utas aktif")} side="bottom">
                    <button
                      type="button"
                      onClick={() => void onSetThreadHidden(activeThread.id, true)}
                      aria-label={t("Hide active thread", "Sembunyikan utas aktif")}
                      className="k3-row-hover rounded p-1 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                    >
                      <EyeOff className="h-3 w-3" />
                    </button>
                  </K3Tooltip>
                  {confirmDeleteId === activeThread.id ? (
                    <div className="flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-950/50 px-1.5 py-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void onDeleteThread(activeThread.id);
                        }}
                        className="font-semibold text-rose-300 hover:text-rose-200"
                      >
                        {t("Delete?", "Hapus?")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        aria-label={t("Cancel delete", "Batal hapus")}
                        className="text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <K3Tooltip
                      content={t("Delete active thread permanently", "Hapus utas aktif secara permanen")}
                      side="bottom"
                    >
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(activeThread.id)}
                        aria-label={t("Delete active thread", "Hapus utas aktif")}
                        className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </K3Tooltip>
                  )}
                </>
              )}
            </>
          )}

          {hiddenThreads.length > 0 && (
            <div ref={hiddenMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setHiddenMenuOpen((v) => !v)}
                aria-expanded={hiddenMenuOpen}
                className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px]"
              >
                <ArchiveRestore className="h-3 w-3" />
                <span>
                  {t("Hidden", "Tersembunyi")} ({hiddenThreads.length})
                </span>
              </button>

              <AnimatePresence>
                {hiddenMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1, transition: SAPBOT_FAST_SPRING }}
                    exit={{ opacity: 0, y: -4, scale: 0.97, transition: SAPBOT_EXIT_TRANSITION }}
                    className="sapbot-matte-panel absolute right-0 top-8 z-40 w-64 rounded-xl border p-2 shadow-2xl"
                  >
                    <div className="k3-eyebrow mb-1.5 flex items-center justify-between px-1">
                      <span>{t("Hidden Threads Recovery", "Pulihkan Utas Tersembunyi")}</span>
                      <button
                        type="button"
                        onClick={() => setHiddenMenuOpen(false)}
                        aria-label={t("Close hidden threads menu", "Tutup menu utas tersembunyi")}
                        className="sapbot-press text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="max-h-52 space-y-1 overflow-y-auto">
                      {hiddenThreads.map((th) => (
                        <div
                          key={th.id}
                          className="k3-surface flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                        >
                          <span className="truncate text-[11px] text-[var(--k3-text-primary)]">
                            {th.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void onSetThreadHidden(th.id, false);
                              onSelectThread(th.id);
                              setHiddenMenuOpen(false);
                            }}
                            className="sapbot-linear-cta sapbot-press shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold transition"
                          >
                            {t("Restore", "Pulihkan")}
                          </button>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}
      {contextMenu && (
        <>
          <button
            type="button"
            aria-label={t("Close thread context menu", "Tutup menu klik kanan utas")}
            onClick={() => setContextMenu(null)}
            className="fixed inset-0 z-50 cursor-default"
          />
          <div
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            className="k3-elevated fixed z-50 w-52 rounded-2xl p-1.5 text-xs shadow-2xl"
          >
            <div className="truncate px-2.5 py-1 text-[10.5px] font-semibold text-[var(--k3-text-tertiary)]">
              {contextMenu.thread.title}
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setRenamingId(contextMenu.thread.id);
                setTitleDraft(contextMenu.thread.title);
                setContextMenu(null);
              }}
              className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--k3-text-primary)]"
            >
              <Edit3 className="h-3.5 w-3.5 text-[var(--k3-text-secondary)]" />
              <span>{t("Rename thread", "Ubah nama utas")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void onSetThreadPinned(contextMenu.thread.id, !contextMenu.thread.isPinned);
                setContextMenu(null);
              }}
              className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--k3-text-primary)]"
            >
              <Pin
                className={`h-3.5 w-3.5 ${contextMenu.thread.isPinned ? "text-amber-400" : "text-[var(--k3-text-secondary)]"}`}
              />
              <span>
                {contextMenu.thread.isPinned
                  ? t("Unpin thread", "Lepas sematan utas")
                  : t("Pin thread", "Sematkan utas")}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void onCompactThread(contextMenu.thread.id);
                setContextMenu(null);
              }}
              className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--k3-text-primary)]"
            >
              <Minimize2 className="h-3.5 w-3.5 text-[var(--k3-text-secondary)]" />
              <span>{t("Compact context", "Ringkas konteks")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void onBranchThread(contextMenu.thread.id);
                setContextMenu(null);
              }}
              className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--k3-text-primary)]"
            >
              <GitBranch className="h-3.5 w-3.5 text-violet-300" />
              <span>{t("Branch thread", "Cabangkan utas")}</span>
            </button>
            {visibleThreads.length > 1 && (
              <>
                <div className="my-1 border-t border-[var(--k3-border-subtle)]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void onSetThreadHidden(contextMenu.thread.id, true);
                    setContextMenu(null);
                  }}
                  className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[var(--k3-text-primary)]"
                >
                  <EyeOff className="h-3.5 w-3.5 text-[var(--k3-text-secondary)]" />
                  <span>{t("Hide thread", "Sembunyikan utas")}</span>
                </button>
                {confirmDeleteId === contextMenu.thread.id ? (
                  <div className="flex items-center justify-between gap-1 rounded-xl border border-rose-500/40 bg-rose-950/50 px-2.5 py-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        void onDeleteThread(contextMenu.thread.id);
                        setContextMenu(null);
                      }}
                      className="font-semibold text-rose-300 hover:text-rose-200"
                    >
                      {t("Confirm Delete", "Ya, Hapus")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setConfirmDeleteId(contextMenu.thread.id)}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-rose-300 hover:bg-rose-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t("Delete thread", "Hapus utas")}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
