import type {
  Agent,
  AttachmentRef,
  CreatePromptTemplateInput,
  PersonalSettings,
  PromptTemplate,
  SkillSummary,
  Thread,
  WorkspaceFileEntry,
} from "@sapbot/contracts";
import {
  ArrowUp,
  Bookmark,
  Bot,
  Check,
  Edit3,
  FileText,
  GitBranch,
  Globe,
  Loader2,
  Maximize2,
  Mic,
  Paperclip,
  Plus,
  Reply,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
  type ClipboardEvent,
  type DragEvent,
  forwardRef,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { createDebouncedDraftStorage, createRafTextareaResizer } from "../../../shared/composer-perf.js";
import { useI18n } from "../i18n";
import {
  formatAttachmentSize,
  isSafeInlineImageAttachment,
  MAX_COMPOSER_ATTACHMENTS,
  mediaUrlForAttachment,
  PASTE_AS_ATTACHMENT_THRESHOLD,
  stageDroppedFiles,
} from "../utils/attachmentStaging.js";
import { AttachmentPreviewModal } from "./AttachmentPreviewModal.js";
import { ExpandablePromptEditor } from "./ExpandablePromptEditor.js";
import { MotionDialog, SAPBOT_EXIT_TRANSITION, SAPBOT_FAST_SPRING } from "./MotionPrimitives.js";
import { SpectralHorizonCanvas } from "./SpectralHorizonCanvas.js";

export interface ReplyQuoteTarget {
  id: string;
  role: string;
  content: string;
}

export interface ChatComposerHandle {
  setText: (value: string) => void;
  appendText: (snippet: string, separator?: string) => void;
  dropFiles: (files: File[]) => Promise<void>;
}

export interface ChatComposerProps {
  agent: Agent;
  allAgents: Agent[];
  threads: Thread[];
  serverId: string;
  selectedThreadId: string | null;
  accentColor?: string;
  contextPercent?: number;
  contextLabel?: string;
  personalSettings: PersonalSettings;
  isRemote?: boolean;
  attachments: AttachmentRef[];
  replyTo: ReplyQuoteTarget | null;
  dictating: boolean;
  transcribing?: boolean;
  dictationSeconds?: number;
  onClearReplyTo: () => void;
  onPickAttachments: () => void;
  onAddAttachments?: (refs: AttachmentRef[]) => void;
  onRemoveAttachment: (id: string) => void;
  onTeachTask?: () => void;
  onToggleDictation: () => void;
  onSend: (rawDraft: string) => Promise<boolean>;
  onAbort: () => void;
  onRunSlashAction: (action: "new" | "compact" | "fork") => Promise<void>;
}

type AutocompleteItem =
  | { kind: "file"; key: string; label: string; detail: string; insertText: string }
  | { kind: "agent"; key: string; label: string; detail: string; insertText: string }
  | { kind: "thread"; key: string; label: string; detail: string; insertText: string }
  | { kind: "tab"; key: string; label: string; detail: string; insertText: string }
  | { kind: "skill"; key: string; label: string; detail: string; insertText: string }
  | {
      kind: "template";
      key: string;
      label: string;
      detail: string;
      insertText: string;
      template: PromptTemplate;
    }
  | {
      kind: "command";
      key: string;
      label: string;
      detail: string;
      action: "new" | "compact" | "fork" | "templates";
    };

export const ChatComposer = forwardRef<ChatComposerHandle, ChatComposerProps>(function ChatComposer(
  {
    agent,
    allAgents,
    threads,
    serverId,
    selectedThreadId,
    contextPercent = 0,
    contextLabel,
    personalSettings,
    isRemote = false,
    attachments,
    replyTo,
    dictating,
    transcribing = false,
    dictationSeconds = 0,
    onClearReplyTo,
    onPickAttachments,
    onAddAttachments,
    onRemoveAttachment,
    onTeachTask,
    onToggleDictation,
    onSend,
    onAbort,
    onRunSlashAction,
  },
  ref,
) {
  const { t } = useI18n();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const plusMenuRef = useRef<HTMLDivElement | null>(null);
  const micPressStartRef = useRef<number | null>(null);
  const micStartedOnPressRef = useRef(false);
  const suppressNextMicClickRef = useRef(false);
  const draftStorageKey = `sapbot.draft.${serverId}.${agent.id}.${selectedThreadId ?? "main"}`;
  const [composerText, setComposerText] = useState("");
  const composerTextRef = useRef(composerText);
  composerTextRef.current = composerText;
  const draftStorageKeyRef = useRef(draftStorageKey);
  draftStorageKeyRef.current = draftStorageKey;
  const draftStorageRef = useRef<ReturnType<typeof createDebouncedDraftStorage> | null>(null);
  if (!draftStorageRef.current) {
    draftStorageRef.current = createDebouncedDraftStorage(250);
  }
  const textareaResizerRef = useRef<ReturnType<typeof createRafTextareaResizer> | null>(null);
  if (!textareaResizerRef.current) {
    textareaResizerRef.current = createRafTextareaResizer();
  }

  useEffect(() => {
    draftStorageRef.current?.flush();
    try {
      setComposerText(window.localStorage.getItem(draftStorageKey) ?? "");
    } catch {
      setComposerText("");
    }
  }, [draftStorageKey]);

  useEffect(() => {
    return () => {
      draftStorageRef.current?.flush();
      textareaResizerRef.current?.cancel();
    };
  }, []);

  const updateComposerText = useCallback((next: string) => {
    composerTextRef.current = next;
    setComposerText(next);
    const key = draftStorageKeyRef.current;
    if (!next) {
      draftStorageRef.current?.scheduleWrite(key, "");
      draftStorageRef.current?.flush(key);
      return;
    }
    draftStorageRef.current?.scheduleWrite(key, next);
  }, []);

  const [cursorIndex, setCursorIndex] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [dismissedAnchor, setDismissedAnchor] = useState<{
    prefix: "@" | "/" | "$";
    tokenStart: number;
  } | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileEntry[]>([]);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [browserTabs, setBrowserTabs] = useState<Array<{ id: string; title: string; url: string }>>([]);
  const [templates, setTemplates] = useState<PromptTemplate[]>([]);
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [composerModalOpen, setComposerModalOpen] = useState(false);
  const [imagePreviews, setImagePreviews] = useState<Record<string, string>>({});
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [stagingDrop, setStagingDrop] = useState(false);
  const [previewChip, setPreviewChip] = useState<{ att: AttachmentRef; initialText?: string } | null>(null);
  const stagedTextByIdRef = useRef<Record<string, string>>({});

  // Auto-resize composer textarea smoothly up to 160px on animation frame
  useEffect(() => {
    textareaResizerRef.current?.schedule(textareaRef.current, 160);
  }, [composerText]);

  useEffect(() => {
    if (!plusMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (plusMenuRef.current && !plusMenuRef.current.contains(e.target as Node)) {
        setPlusMenuOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setPlusMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [plusMenuOpen]);

  // Prompt template editor state
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [tplCmd, setTplCmd] = useState("");
  const [tplTitle, setTplTitle] = useState("");
  const [tplDesc, setTplDesc] = useState("");
  const [tplContent, setTplContent] = useState("");
  const [tplError, setTplError] = useState<string | null>(null);

  const lastAutocompleteRefreshRef = useRef(0);

  const refreshAutocompleteSources = useCallback(async () => {
    lastAutocompleteRefreshRef.current = Date.now();
    try {
      const [files, sharedFiles, agentSkills, promptList, browserState] = await Promise.all([
        window.sapbot.listFiles(agent.id).catch(() => [] as WorkspaceFileEntry[]),
        window.sapbot.listFiles(agent.id, "Shared").catch(() => [] as WorkspaceFileEntry[]),
        window.sapbot.listSkills(agent.id).catch(() => [] as SkillSummary[]),
        window.sapbot.listPromptTemplates().catch(() => [] as PromptTemplate[]),
        window.sapbot.browserGetState().catch(() => null),
      ]);
      const seenPaths = new Set<string>();
      const combinedFiles: WorkspaceFileEntry[] = [];
      for (const f of files) {
        if (f.isDirectory || seenPaths.has(f.relativePath)) continue;
        seenPaths.add(f.relativePath);
        combinedFiles.push(f);
      }
      for (const sf of sharedFiles) {
        if (sf.isDirectory) continue;
        const normalizedRel = sf.relativePath.startsWith("Shared/")
          ? sf.relativePath
          : `Shared/${sf.relativePath.replace(/^\/+/, "")}`;
        if (seenPaths.has(normalizedRel)) continue;
        seenPaths.add(normalizedRel);
        combinedFiles.push({ ...sf, relativePath: normalizedRel });
      }
      setWorkspaceFiles(combinedFiles);
      setSkills(agentSkills);
      setTemplates(promptList);
      setBrowserTabs(
        (browserState?.tabs ?? []).map((tab) => ({
          id: tab.tabId,
          title: tab.title,
          url: tab.url,
        })),
      );
    } catch {
      // Ignore transient load failures
    }
  }, [agent.id]);

  useEffect(() => {
    void refreshAutocompleteSources();
  }, [refreshAutocompleteSources]);

  // Detect active `@query`, `/query`, or `$skill` token right before caret
  const rawTriggerMatch = useMemo(() => {
    const before = composerText.slice(0, Math.min(cursorIndex, composerText.length));
    const match = before.match(/(^|\s)([@/$])([^\s]*)$/);
    if (!match?.[2]) return null;
    const prefix = match[2] as "@" | "/" | "$";
    const query = (match[3] ?? "").toLowerCase();
    const tokenStart = before.length - (match[2].length + (match[3]?.length ?? 0));
    return { prefix, query, tokenStart, tokenEnd: before.length };
  }, [composerText, cursorIndex]);

  const triggerMatch =
    rawTriggerMatch &&
    dismissedAnchor &&
    dismissedAnchor.prefix === rawTriggerMatch.prefix &&
    dismissedAnchor.tokenStart === rawTriggerMatch.tokenStart
      ? null
      : rawTriggerMatch;

  useEffect(() => {
    if (!rawTriggerMatch) {
      setDismissedAnchor(null);
      return;
    }
    if (Date.now() - lastAutocompleteRefreshRef.current > 8_000) {
      void refreshAutocompleteSources();
    }
    if (
      dismissedAnchor &&
      (dismissedAnchor.prefix !== rawTriggerMatch.prefix ||
        dismissedAnchor.tokenStart !== rawTriggerMatch.tokenStart)
    ) {
      setDismissedAnchor(null);
    }
  }, [rawTriggerMatch, dismissedAnchor, refreshAutocompleteSources]);

  useEffect(() => {
    if (triggerMatch?.prefix !== "@") return;
    void window.sapbot
      .browserGetState()
      .then((browserState) => {
        setBrowserTabs(
          (browserState?.tabs ?? []).map((tab) => ({
            id: tab.tabId,
            title: tab.title,
            url: tab.url,
          })),
        );
      })
      .catch(() => {});
  }, [triggerMatch?.prefix]);

  useEffect(() => {
    const activeIds = new Set(attachments.map((att) => att.id));
    for (const key of Object.keys(stagedTextByIdRef.current)) {
      if (!activeIds.has(key)) {
        delete stagedTextByIdRef.current[key];
      }
    }
    setImagePreviews((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      if (activeIds.size === 0) return {};
      let changed = false;
      const next: Record<string, string> = {};
      for (const k of keys) {
        const preview = prev[k];
        if (activeIds.has(k) && preview !== undefined) {
          next[k] = preview;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [attachments]);

  const items: AutocompleteItem[] = useMemo(() => {
    if (!triggerMatch) return [];
    const { prefix, query } = triggerMatch;

    if (prefix === "$") {
      return skills
        .filter((sk) => !query || sk.name.toLowerCase().includes(query))
        .slice(0, 12)
        .map((sk) => ({
          kind: "skill" as const,
          key: `dollar-skill-${sk.path}`,
          label: `$${sk.name}`,
          detail: sk.description || `${sk.scope} skill`,
          insertText: `Use skill "${sk.name}": `,
        }));
    }

    if (prefix === "@") {
      const list: AutocompleteItem[] = [];
      for (const a of allAgents) {
        if (!query || a.name.toLowerCase().includes(query) || a.role.toLowerCase().includes(query)) {
          list.push({
            kind: "agent",
            key: `agent-${a.id}`,
            label: `@${a.name}`,
            detail: a.role || t("Agent", "Agen"),
            insertText: `@${a.name} `,
          });
        }
      }
      for (const tb of browserTabs) {
        if (!query || tb.title.toLowerCase().includes(query) || tb.url.toLowerCase().includes(query)) {
          list.push({
            kind: "tab",
            key: `tab-${tb.id}`,
            label: tb.title || tb.url,
            detail: `${t("Browser tab", "Tab peramban")} · ${tb.url}`,
            insertText: `[${tb.title || "Browser Tab"}](${tb.url}) `,
          });
        }
      }
      for (const f of workspaceFiles) {
        if (!query || f.relativePath.toLowerCase().includes(query) || f.name.toLowerCase().includes(query)) {
          list.push({
            kind: "file",
            key: `file-${f.relativePath}`,
            label: f.relativePath,
            detail: t("Workspace file", "Berkas ruang kerja"),
            insertText: `[${f.name}](workspace:${f.relativePath}) `,
          });
        }
      }
      for (const th of threads.filter((x) => !x.isHidden && x.id !== selectedThreadId)) {
        if (!query || th.title.toLowerCase().includes(query)) {
          list.push({
            kind: "thread",
            key: `thread-${th.id}`,
            label: th.title,
            detail: t("Thread reference", "Referensi utas"),
            insertText: `[Thread: ${th.title}] `,
          });
        }
      }
      return list.slice(0, 12);
    }

    // Slash menu: Quick commands + Prompt Templates + Skills
    const slashItems: AutocompleteItem[] = [];
    const quickCommands: Array<{
      cmd: string;
      detail: string;
      action: "new" | "compact" | "fork" | "templates";
    }> = [
      {
        cmd: "new",
        detail: t("Start a new conversation thread", "Mulai utas percakapan baru"),
        action: "new",
      },
      {
        cmd: "compact",
        detail: t("Summarize & compact current thread", "Ringkas & padatkan utas saat ini"),
        action: "compact",
      },
      {
        cmd: "fork",
        detail: t("Branch conversation into a new thread", "Cabangkan percakapan ke utas baru"),
        action: "fork",
      },
      {
        cmd: "templates",
        detail: t("Manage custom /slash prompt templates", "Kelola templat prompt /slash kustom"),
        action: "templates",
      },
    ];
    for (const qc of quickCommands) {
      if (!query || qc.cmd.includes(query)) {
        slashItems.push({
          kind: "command",
          key: `cmd-${qc.cmd}`,
          label: `/${qc.cmd}`,
          detail: qc.detail,
          action: qc.action,
        });
      }
    }
    for (const tpl of templates) {
      if (!query || tpl.command.toLowerCase().includes(query) || tpl.title.toLowerCase().includes(query)) {
        slashItems.push({
          kind: "template",
          key: `tpl-${tpl.id}`,
          label: `/${tpl.command}`,
          detail: `${tpl.title}${tpl.description ? ` — ${tpl.description}` : ""}`,
          insertText: `${tpl.content}\n`,
          template: tpl,
        });
      }
    }
    for (const sk of skills) {
      if (!query || sk.name.toLowerCase().includes(query)) {
        slashItems.push({
          kind: "skill",
          key: `skill-${sk.path}`,
          label: `/${sk.name}`,
          detail: sk.description || `${sk.scope} skill`,
          insertText: `Use skill "${sk.name}": `,
        });
      }
    }
    return slashItems.slice(0, 14);
  }, [triggerMatch, allAgents, browserTabs, workspaceFiles, threads, selectedThreadId, templates, skills, t]);

  useEffect(() => {
    setActiveIndex(0);
  }, [triggerMatch?.prefix, triggerMatch?.query]);

  const submitDraft = async () => {
    const rawDraft = composerTextRef.current;
    if (!rawDraft.trim() && attachments.length === 0) return;
    updateComposerText("");
    await onSend(rawDraft);
  };

  const applySelection = (item: AutocompleteItem) => {
    if (!triggerMatch) return;
    const before = composerText.slice(0, triggerMatch.tokenStart);
    const after = composerText.slice(triggerMatch.tokenEnd);

    if (item.kind === "command") {
      updateComposerText(`${before}${after}`.trimStart());
      setDismissedAnchor(null);
      if (item.action === "templates") {
        setTemplatesModalOpen(true);
      } else {
        void onRunSlashAction(item.action);
        requestAnimationFrame(() => textareaRef.current?.focus());
      }
      return;
    }

    const nextText = `${before}${item.insertText}${after}`;
    updateComposerText(nextText);
    setDismissedAnchor(null);
    const nextPos = before.length + item.insertText.length;
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
        setCursorIndex(nextPos);
      }
    });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (triggerMatch && items.length > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((idx) => (idx + 1) % items.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((idx) => (idx - 1 + items.length) % items.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        const chosen = items[activeIndex];
        if (chosen) applySelection(chosen);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissedAnchor({ prefix: triggerMatch.prefix, tokenStart: triggerMatch.tokenStart });
        return;
      }
    }

    if (personalSettings.sendShortcut === "mod-enter") {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        void submitDraft();
      }
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitDraft();
    }
  };

  const resetTemplateDraft = () => {
    setEditingTplId(null);
    setTplCmd("");
    setTplTitle("");
    setTplDesc("");
    setTplContent("");
    setTplError(null);
  };

  const handleSaveTemplate = async () => {
    if (savingTpl) return;
    const cleanCmd = tplCmd.trim().replace(/^\/+/, "").toLowerCase();
    if (!cleanCmd || !tplTitle.trim() || !tplContent.trim()) {
      setTplError(
        t("Command, title, and prompt content are required.", "Perintah, judul, dan isi prompt wajib diisi."),
      );
      return;
    }
    setSavingTpl(true);
    try {
      setTplError(null);
      if (editingTplId) {
        const updated = await window.sapbot.updatePromptTemplate({
          id: editingTplId,
          command: cleanCmd,
          title: tplTitle.trim(),
          description: tplDesc.trim(),
          content: tplContent.trim(),
        });
        if (updated) {
          setTemplates((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        }
      } else {
        const input: CreatePromptTemplateInput = {
          command: cleanCmd,
          title: tplTitle.trim(),
          description: tplDesc.trim(),
          content: tplContent.trim(),
        };
        const created = await window.sapbot.createPromptTemplate(input);
        setTemplates((prev) => [...prev, created]);
      }
      resetTemplateDraft();
    } catch (err) {
      setTplError(
        err instanceof Error ? err.message : t("Failed to save template.", "Gagal menyimpan templat."),
      );
    } finally {
      setSavingTpl(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      const ok = await window.sapbot.deletePromptTemplate(id);
      if (ok) {
        setTemplates((prev) => prev.filter((item) => item.id !== id));
        if (editingTplId === id) {
          resetTemplateDraft();
        }
      }
    } catch (err) {
      setTplError(
        err instanceof Error ? err.message : t("Failed to delete template.", "Gagal menghapus templat."),
      );
    }
  };

  const handleDropFiles = useCallback(
    async (files: File[]) => {
      if (!onAddAttachments || files.length === 0) return;
      setDropError(null);
      setStagingDrop(true);
      try {
        const remainingSlots = Math.max(0, MAX_COMPOSER_ATTACHMENTS - attachments.length);
        const { staged, previews, errors } = await stageDroppedFiles(files, t, remainingSlots);
        if (Object.keys(previews).length > 0) {
          setImagePreviews((prev) => ({ ...prev, ...previews }));
        }
        if (staged.length > 0) {
          onAddAttachments(staged);
        }
        if (errors.length > 0) {
          setDropError(errors.join(" "));
        }
      } finally {
        setStagingDrop(false);
      }
    },
    [attachments.length, onAddAttachments, t],
  );

  useImperativeHandle(
    ref,
    () => ({
      setText: (value: string) => {
        updateComposerText(value);
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(value.length, value.length);
        });
      },
      appendText: (snippet: string, separator = " ") => {
        const curr = composerTextRef.current;
        updateComposerText(`${curr}${curr ? separator : ""}${snippet}`);
      },
      dropFiles: handleDropFiles,
    }),
    [updateComposerText, handleDropFiles],
  );

  return (
    <div className="w-full">
      <section
        aria-label={t("Message composer", "Kotak pesan")}
        className="relative w-full"
        onDragEnter={(e: DragEvent<HTMLElement>) => {
          if (!onAddAttachments || !Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingFiles(true);
        }}
        onDragOver={(e: DragEvent<HTMLElement>) => {
          if (!onAddAttachments || !Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "copy";
          if (!isDraggingFiles) setIsDraggingFiles(true);
        }}
        onDragLeave={(e: DragEvent<HTMLElement>) => {
          if (!onAddAttachments) return;
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingFiles(false);
        }}
        onDrop={(e: DragEvent<HTMLElement>) => {
          if (!onAddAttachments) return;
          const files = Array.from(e.dataTransfer?.files ?? []);
          if (files.length === 0 && !isDraggingFiles) return;
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingFiles(false);
          if (files.length > 0) {
            void handleDropFiles(files);
          }
        }}
      >
        {isDraggingFiles && (
          <div className="sapbot-matte-panel pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[26px] border-2 border-dashed border-emerald-500/80 px-4 text-center shadow-lg">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--k3-text-primary)]">
              <Paperclip className="h-4 w-4 shrink-0 text-emerald-500" />
              <span>
                {t(
                  "Drop files or images here to attach",
                  "Lepaskan berkas atau gambar di sini untuk melampirkan",
                )}
              </span>
            </div>
          </div>
        )}
        {/* @ / Slash Autocomplete Popover */}
        {triggerMatch && items.length > 0 && (
          <div className="k3-pane absolute bottom-full left-0 z-40 mb-2 w-full max-w-lg overflow-hidden rounded-2xl shadow-2xl">
            <div className="k3-eyebrow flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-3 py-1.5">
              <span>
                {triggerMatch.prefix === "@"
                  ? t(
                      "Mention Agent, Browser Tab, File or Thread",
                      "Sebut Agen, Tab Peramban, Berkas, atau Utas",
                    )
                  : triggerMatch.prefix === "$"
                    ? t("Invoke Skill ($)", "Panggil Skill ($)")
                    : t(
                        "Slash Commands, Prompt Templates & Skills",
                        "Perintah Garis Miring, Templat Prompt & Skill",
                      )}
              </span>
              <span className="font-mono text-[var(--k3-text-tertiary)]">
                {t("↑↓ Navigate • ↵ Select", "↑↓ Navigasi • ↵ Pilih")}
              </span>
            </div>
            <div className="max-h-60 overflow-y-auto p-1">
              {items.map((item, idx) => {
                const selected = idx === activeIndex;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => applySelection(item)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      selected
                        ? "sapbot-active-row font-medium"
                        : "k3-row-hover text-[var(--k3-text-secondary)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {item.kind === "file" ? (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
                      ) : item.kind === "agent" ? (
                        <Bot className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : item.kind === "thread" ? (
                        <GitBranch className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                      ) : item.kind === "tab" ? (
                        <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
                      ) : item.kind === "skill" ? (
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      ) : item.kind === "template" ? (
                        <Bookmark className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                      ) : (
                        <Zap className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                      )}
                      <span className="truncate font-mono font-medium">{item.label}</span>
                    </div>
                    <span className="truncate text-[11px] text-[var(--k3-text-tertiary)]">{item.detail}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Quote Reply Bar */}
        {replyTo && (
          <div className="k3-surface mb-2 flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-xs">
            <div className="flex min-w-0 items-center gap-2 text-[var(--k3-text-primary)]">
              <Reply className="h-3.5 w-3.5 shrink-0" />
              <span className="font-semibold capitalize">
                {t(`Replying to ${replyTo.role}:`, `Membalas ${replyTo.role}:`)}
              </span>
              <span className="truncate text-[var(--k3-text-secondary)]">{replyTo.content}</span>
            </div>
            <button
              type="button"
              onClick={onClearReplyTo}
              aria-label={t("Clear quoted reply", "Hapus kutipan balasan")}
              className="k3-row-hover rounded p-0.5 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Drop / Paste Validation Alert */}
        {dropError && (
          <div
            role="alert"
            className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-950/45 px-3 py-1.5 text-xs text-rose-200"
          >
            <span className="break-words">{dropError}</span>
            <button
              type="button"
              onClick={() => setDropError(null)}
              aria-label={t("Dismiss attachment error", "Tutup galat lampiran")}
              className="rounded p-0.5 text-rose-300 hover:bg-rose-500/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Attachment Chips */}
        {(attachments.length > 0 || stagingDrop) && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {attachments.map((att) => {
              const previewSrc =
                imagePreviews[att.id] ??
                (isSafeInlineImageAttachment(att) ? mediaUrlForAttachment(att) : undefined);
              const sizeLabel = formatAttachmentSize(att.sizeBytes);
              return (
                <span
                  key={att.id}
                  className="k3-surface inline-flex items-center gap-1 rounded-lg pr-1.5 text-xs text-[var(--k3-text-primary)]"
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
                    className="inline-flex items-center gap-1.5 py-1 pl-2.5 text-left hover:text-[var(--k3-text-primary)]"
                  >
                    {previewSrc ? (
                      <img src={previewSrc} alt={att.name} className="h-5 w-5 rounded object-cover" />
                    ) : (
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
                    )}
                    <span className="max-w-[180px] truncate">{att.name}</span>
                    {sizeLabel ? (
                      <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                        {sizeLabel}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(att.id)}
                    aria-label={t(`Remove ${att.name}`, `Hapus ${att.name}`)}
                    className="rounded p-0.5 text-[var(--k3-text-tertiary)] hover:text-rose-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
            {stagingDrop && (
              <span className="k3-elevated inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-[var(--k3-text-secondary)]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t("Staging attachment...", "Menyiapkan lampiran...")}</span>
              </span>
            )}
          </div>
        )}

        {/* K2 · 07B Inline In-Place 3D Spectral Voice Dictation Morph (Zero Stacked Cards) */}
        {dictating || transcribing ? (
          <motion.div
            key="composer-spectral-morph"
            initial={{ opacity: 0, y: 4, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: SAPBOT_FAST_SPRING }}
            role="status"
            aria-live="polite"
            className="sapbot-always-dark overflow-hidden rounded-[22px] border border-cyan-400/35 bg-[#030408] shadow-xl shadow-black/40 select-none"
          >
            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2.5">
                {dictating ? (
                  <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#FF4D1A]" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-300" />
                )}
                <span className="font-mono text-[11px] font-semibold text-cyan-300">
                  {`${Math.floor(dictationSeconds / 60)
                    .toString()
                    .padStart(2, "0")}:${String(dictationSeconds % 60).padStart(2, "0")}`}
                </span>
                <span className="truncate text-xs font-medium text-[#E4E4E7]">
                  {dictating
                    ? t("Listening for voice command...", "Mendengarkan perintah suara...")
                    : t("Transcribing speech to text...", "Memproses suara ke teks...")}
                </span>
                <span
                  data-testid="chat-dictation-mode-pill"
                  className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                    personalSettings.liveVoiceMode
                      ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                      : "border-cyan-400/35 bg-cyan-500/10 text-cyan-200"
                  }`}
                >
                  {personalSettings.liveVoiceMode
                    ? t("Auto-send", "Langsung kirim")
                    : t("Into draft", "Masuk draf")}
                </span>
              </div>
              {dictating ? (
                <button
                  type="button"
                  onClick={onToggleDictation}
                  className="sapbot-linear-cta inline-flex shrink-0 items-center gap-1 rounded-full px-3.5 py-1 text-[11px] font-semibold transition"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>
                    {personalSettings.liveVoiceMode
                      ? t("Send Now", "Kirim Langsung")
                      : t("Use Text", "Pakai Teks")}
                  </span>
                </button>
              ) : null}
            </div>
            <SpectralHorizonCanvas
              state={dictating ? "listening" : "thinking"}
              level={dictating ? 0.78 : 0.45}
              height={56}
              horizon={0.44}
              bgColor="#030408"
              ariaLabel={
                dictating
                  ? t("Live voice dictation spectral wave", "Gelombang spektral dikte suara")
                  : t("Transcribing voice spectral wave", "Gelombang transkripsi suara")
              }
            />
          </motion.div>
        ) : (
          /* Composer Input Box — Pill Composer (99px rounded matte bar, zero black frame, zero glass) */
          <div className="sapbot-matte-pill relative flex items-end gap-2 rounded-[26px] border px-3 py-2 shadow-lg shadow-black/15 focus-within:border-[#3b82f6] focus-within:ring-2 focus-within:ring-[#3b82f6]/20">
            <div ref={plusMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setPlusMenuOpen((v) => !v)}
                aria-expanded={plusMenuOpen}
                aria-haspopup="menu"
                aria-label={t("Attach or insert prompt", "Lampirkan atau sisipkan prompt")}
                title={t(
                  "Attach files or open prompt templates (/)",
                  "Lampirkan berkas atau templat prompt (/)",
                )}
                className="k3-cta-secondary flex h-8 w-8 items-center justify-center rounded-full"
              >
                <Plus className="h-4 w-4" />
              </button>

              {plusMenuOpen && (
                <div className="k3-pane absolute bottom-11 left-0 z-40 w-52 rounded-2xl p-1.5 text-xs shadow-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      onPickAttachments();
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--k3-text-primary)]"
                  >
                    <Paperclip className="h-3.5 w-3.5 text-[var(--k3-text-secondary)]" />
                    <span>{t("Attach files...", "Lampirkan berkas...")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlusMenuOpen(false);
                      setTemplatesModalOpen(true);
                    }}
                    className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[var(--k3-text-primary)]"
                  >
                    <Bookmark className="h-3.5 w-3.5 text-[#14C16F]" />
                    <span>{t("Prompt Templates (/)", "Templat Prompt (/)")}</span>
                  </button>
                  {onTeachTask && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlusMenuOpen(false);
                        onTeachTask();
                      }}
                      className="k3-row-hover flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-amber-300"
                    >
                      <Wand2 className="h-3.5 w-3.5 text-amber-400" />
                      <span>{t("Teach a task", "Ajari tugas baru")}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <textarea
              ref={textareaRef}
              rows={1}
              value={composerText}
              onChange={(e) => {
                updateComposerText(e.target.value);
                setCursorIndex(e.target.selectionStart ?? e.target.value.length);
              }}
              onPaste={(e: ClipboardEvent<HTMLTextAreaElement>) => {
                const items = Array.from(e.clipboardData.items ?? []);
                const imgItem = items.find((i) => i.type.startsWith("image/"));
                if (imgItem && onAddAttachments) {
                  const file = imgItem.getAsFile();
                  if (file) {
                    e.preventDefault();
                    if (attachments.length >= MAX_COMPOSER_ATTACHMENTS) {
                      setDropError(
                        t(
                          `Maximum ${MAX_COMPOSER_ATTACHMENTS} attachments per message.`,
                          `Maksimal ${MAX_COMPOSER_ATTACHMENTS} lampiran per pesan.`,
                        ),
                      );
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => {
                      const dataUrl = typeof reader.result === "string" ? reader.result : "";
                      const b64 = dataUrl.split(",")[1];
                      if (!b64) return;
                      const ext = file.type.includes("jpeg") ? "jpg" : "png";
                      void window.sapbot
                        .stageTempAttachment(`pasted-image.${ext}`, b64, false)
                        .then((ref) => {
                          setDropError(null);
                          setImagePreviews((prev) => ({ ...prev, [ref.id]: dataUrl }));
                          onAddAttachments([ref]);
                        })
                        .catch((err) => {
                          setDropError(
                            err instanceof Error
                              ? err.message
                              : t("Failed to attach pasted image.", "Gagal melampirkan gambar."),
                          );
                        });
                    };
                    reader.readAsDataURL(file);
                    return;
                  }
                }
                const pastedText = e.clipboardData.getData("text/plain");
                if (pastedText && pastedText.length > PASTE_AS_ATTACHMENT_THRESHOLD && onAddAttachments) {
                  e.preventDefault();
                  if (attachments.length >= MAX_COMPOSER_ATTACHMENTS) {
                    setDropError(
                      t(
                        `Maximum ${MAX_COMPOSER_ATTACHMENTS} attachments per message.`,
                        `Maksimal ${MAX_COMPOSER_ATTACHMENTS} lampiran per pesan.`,
                      ),
                    );
                    return;
                  }
                  void window.sapbot
                    .stageTempAttachment("pasted-text.txt", pastedText, true)
                    .then((ref) => {
                      stagedTextByIdRef.current[ref.id] = pastedText;
                      setDropError(null);
                      onAddAttachments([ref]);
                    })
                    .catch((err) => {
                      setDropError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to attach pasted text.", "Gagal melampirkan teks."),
                      );
                    });
                }
              }}
              onClick={(e) => setCursorIndex((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
              onKeyUp={(e) => setCursorIndex((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
              onKeyDown={handleKeyDown}
              title={
                personalSettings.sendShortcut === "mod-enter"
                  ? t(
                      "⌘+Enter to send · @ for files/agents · / for prompts",
                      "⌘+Enter untuk kirim · @ berkas/agen · / prompt",
                    )
                  : t(
                      "Enter to send · Shift+Enter newline · @ files/agents · / prompts",
                      "Enter untuk kirim · Shift+Enter baris baru · @ berkas/agen · / prompt",
                    )
              }
              placeholder={t(
                `Message ${agent.name}... (or type /command)`,
                `Pesan untuk ${agent.name}... (atau ketik /perintah)`,
              )}
              className="max-h-40 min-h-[24px] flex-1 resize-none bg-transparent py-1 text-[13px] text-[var(--k3-text-primary)] placeholder:text-[var(--k3-text-tertiary)] focus:outline-none"
            />

            {(composerText.length > 140 || composerText.split("\n").length >= 3) && (
              <button
                type="button"
                onClick={() => setComposerModalOpen(true)}
                aria-label={t("Expand message composer", "Perbesar kotak pesan")}
                title={t("Expand composer to full editor", "Perbesar editor pesan")}
                className="k3-row-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--k3-text-secondary)] transition hover:text-[var(--k3-text-primary)]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Pure Context Ring Indicator Icon */}
            {(() => {
              const pct = Math.max(0, Math.min(100, contextPercent));
              const r = 7;
              const circ = 2 * Math.PI * r;
              const dash = (pct / 100) * circ;
              const ringColor = pct >= 85 ? "#FB2B3E" : pct >= 60 ? "#F59312" : "#14C16F";
              return (
                <span
                  role="img"
                  title={t(
                    `Context window: ${pct}%${contextLabel ? ` (${contextLabel})` : ""}`,
                    `Jendela konteks: ${pct}%${contextLabel ? ` (${contextLabel})` : ""}`,
                  )}
                  aria-label={t(`Context ${pct}%`, `Konteks ${pct}%`)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--k3-text-tertiary)] select-none"
                >
                  <svg className="h-[18px] w-[18px] -rotate-90" viewBox="0 0 20 20" aria-hidden="true">
                    <circle
                      cx="10"
                      cy="10"
                      r={r}
                      fill="none"
                      stroke="currentColor"
                      strokeOpacity="0.32"
                      strokeWidth="2.4"
                    />
                    <circle
                      cx="10"
                      cy="10"
                      r={r}
                      fill="none"
                      stroke={ringColor}
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeDasharray={`${Math.max(dash, pct > 0 ? 3 : 0)} ${circ}`}
                    />
                  </svg>
                </span>
              );
            })()}

            <button
              type="button"
              disabled={transcribing}
              onPointerDown={(e) => {
                if (e.button !== 0 || transcribing) return;
                try {
                  e.currentTarget.setPointerCapture?.(e.pointerId);
                } catch {
                  // Ignore synthetic pointer events without active pointerId.
                }
                if (!dictating) {
                  micPressStartRef.current = Date.now();
                  micStartedOnPressRef.current = true;
                  suppressNextMicClickRef.current = true;
                  onToggleDictation();
                } else {
                  micPressStartRef.current = null;
                  micStartedOnPressRef.current = false;
                }
              }}
              onPointerUp={(e) => {
                try {
                  if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                } catch {
                  // Ignore release errors.
                }
                if (micStartedOnPressRef.current && micPressStartRef.current !== null) {
                  const heldMs = Date.now() - micPressStartRef.current;
                  micPressStartRef.current = null;
                  micStartedOnPressRef.current = false;
                  if (heldMs >= 300) {
                    onToggleDictation();
                  }
                }
              }}
              onPointerCancel={() => {
                micPressStartRef.current = null;
                micStartedOnPressRef.current = false;
                suppressNextMicClickRef.current = false;
              }}
              onPointerLeave={(e) => {
                if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                  micPressStartRef.current = null;
                  micStartedOnPressRef.current = false;
                  suppressNextMicClickRef.current = false;
                }
              }}
              onClick={() => {
                if (suppressNextMicClickRef.current) {
                  suppressNextMicClickRef.current = false;
                  return;
                }
                if (!transcribing) {
                  onToggleDictation();
                }
              }}
              data-testid="chat-mic-button"
              data-mic-mode={personalSettings.liveVoiceMode ? "auto-send" : "draft"}
              aria-label={
                dictating
                  ? t("Stop voice dictation", "Hentikan dikte suara")
                  : transcribing
                    ? t("Transcribing voice...", "Sedang memproses suara...")
                    : personalSettings.liveVoiceMode
                      ? t(
                          "Live Voice (sends immediately after speaking)",
                          "Live Voice (langsung kirim setelah bicara)",
                        )
                      : t(
                          "Voice dictation (inserts into draft — click or hold to talk)",
                          "Dikte suara (masuk draf — klik atau tahan untuk bicara)",
                        )
              }
              title={
                dictating
                  ? t("Click to finish speaking", "Klik untuk selesai bicara")
                  : transcribing
                    ? t("Transcribing voice...", "Sedang memproses suara...")
                    : personalSettings.liveVoiceMode
                      ? t(
                          "Live Voice active → Sends immediately after speaking (no draft review)",
                          "Live Voice aktif → Langsung kirim setelah bicara (tanpa masuk draf)",
                        )
                      : t(
                          "Voice dictation → Inserts into draft (click or hold to talk)",
                          "Dikte suara → Masuk ke draf (klik atau tahan untuk bicara)",
                        )
              }
              className={`sapbot-press relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition ${
                dictating
                  ? "border-rose-400/50 bg-rose-500/20 text-rose-300"
                  : transcribing
                    ? "cursor-wait border-amber-400/40 bg-amber-500/15 text-amber-300"
                    : personalSettings.liveVoiceMode
                      ? "border-amber-400/45 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                      : "k3-cta-secondary text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
              }`}
            >
              {dictating ? (
                <span className="sapbot-live-ring pointer-events-none absolute inset-0 rounded-full bg-rose-500/35" />
              ) : personalSettings.liveVoiceMode && !transcribing ? (
                <span
                  data-testid="chat-mic-autosend-dot"
                  className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400"
                />
              ) : null}
              {transcribing ? (
                <Loader2 className="relative z-10 h-4 w-4 animate-spin" />
              ) : (
                <Mic className="relative z-10 h-4 w-4" />
              )}
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              <AnimatePresence initial={false}>
                {agent.status === "running" && (
                  <motion.button
                    key="stop-turn"
                    type="button"
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1, transition: SAPBOT_FAST_SPRING }}
                    exit={{ opacity: 0, scale: 0.9, transition: SAPBOT_EXIT_TRANSITION }}
                    onClick={onAbort}
                    aria-label={t("Stop running turn", "Hentikan proses berjalan")}
                    title={t("Stop", "Hentikan")}
                    className={`sapbot-press flex h-8 w-8 items-center justify-center rounded-full transition ${
                      !composerText.trim() && attachments.length === 0
                        ? "sapbot-linear-cta"
                        : "border border-rose-500/40 bg-rose-500/15 text-rose-400 hover:bg-rose-500/25"
                    }`}
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                  </motion.button>
                )}
              </AnimatePresence>
              {(agent.status !== "running" || Boolean(composerText.trim() || attachments.length > 0)) &&
                (() => {
                  const canSend = Boolean(composerText.trim() || attachments.length > 0);
                  return (
                    <button
                      type="button"
                      onClick={() => void submitDraft()}
                      disabled={!canSend}
                      aria-label={t("Send message", "Kirim pesan")}
                      className={`sapbot-press inline-flex h-8 items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition ${
                        canSend
                          ? "sapbot-linear-cta"
                          : "border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] cursor-not-allowed text-[var(--k3-text-tertiary)] opacity-75"
                      }`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                      <span>{t("Send", "Kirim")}</span>
                    </button>
                  );
                })()}
            </div>
          </div>
        )}
      </section>

      {/* Prompt Templates Manager Modal */}
      <MotionDialog
        open={templatesModalOpen}
        onClose={() => setTemplatesModalOpen(false)}
        panelClassName="flex max-h-[85vh] w-full max-w-2xl"
        ariaLabel={t("Prompt Templates (/slash commands)", "Templat Prompt (perintah /slash)")}
      >
        <div className="k3-pane flex max-h-[85vh] w-full flex-col overflow-hidden rounded-2xl shadow-2xl">
          <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Bookmark className="h-4 w-4 text-[var(--k3-text-secondary)]" />
              <h2 className="text-sm font-semibold text-[var(--k3-text-primary)]">
                {t("Prompt Templates (/slash commands)", "Templat Prompt (perintah /slash)")}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setTemplatesModalOpen(false)}
              aria-label={t("Close templates dialog", "Tutup dialog templat")}
              className="k3-row-hover rounded-lg p-1 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
            <div className="space-y-2">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="k3-surface flex items-start justify-between gap-3 rounded-xl p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--k3-text-primary)]">
                        /{tpl.command}
                      </span>
                      <span className="truncate font-semibold text-[var(--k3-text-primary)]">
                        {tpl.title}
                      </span>
                    </div>
                    {tpl.description && (
                      <div className="mt-1 text-[11px] text-[var(--k3-text-tertiary)]">{tpl.description}</div>
                    )}
                    <pre className="mt-1.5 whitespace-pre-wrap rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] p-2 font-mono text-[11px] text-[var(--k3-text-secondary)]">
                      {tpl.content}
                    </pre>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        updateComposerText(`${composerText ? `${composerText}\n` : ""}${tpl.content}`);
                        setTemplatesModalOpen(false);
                        requestAnimationFrame(() => textareaRef.current?.focus());
                      }}
                      className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px]"
                    >
                      {t("Insert", "Sisipkan")}
                    </button>
                    {tpl.category === "custom" && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTplId(tpl.id);
                            setTplCmd(tpl.command);
                            setTplTitle(tpl.title);
                            setTplDesc(tpl.description);
                            setTplContent(tpl.content);
                            setTplError(null);
                          }}
                          aria-label={t(`Edit template ${tpl.command}`, `Sunting templat ${tpl.command}`)}
                          className="k3-row-hover rounded-lg p-1.5 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTemplate(tpl.id)}
                          aria-label={t(`Delete template ${tpl.command}`, `Hapus templat ${tpl.command}`)}
                          className="rounded-lg p-1.5 text-[var(--k3-text-tertiary)] hover:bg-rose-500/15 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!savingTpl) void handleSaveTemplate();
              }}
              className="k3-surface rounded-xl p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--k3-text-primary)]">
                  {editingTplId
                    ? t("Edit Custom Prompt Template", "Sunting Templat Prompt Kustom")
                    : t("Create Custom Prompt Template", "Buat Templat Prompt Kustom")}
                </span>
                {editingTplId && (
                  <button
                    type="button"
                    onClick={resetTemplateDraft}
                    className="k3-cta-secondary rounded-lg px-2 py-0.5 text-[11px]"
                  >
                    {t("Cancel Edit", "Batal Sunting")}
                  </button>
                )}
              </div>
              {tplError && (
                <div role="alert" className="text-rose-300">
                  {tplError}
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label htmlFor="tpl-cmd" className="block text-[11px] text-[var(--k3-text-tertiary)]">
                    {t("Slash command (e.g. standup)", "Perintah slash (mis. standup)")}
                  </label>
                  <input
                    id="tpl-cmd"
                    value={tplCmd}
                    onChange={(e) => setTplCmd(e.target.value)}
                    placeholder="standup"
                    className="k3-input mt-1 w-full rounded-lg px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="tpl-title" className="block text-[11px] text-[var(--k3-text-tertiary)]">
                    {t("Display title", "Judul tampilan")}
                  </label>
                  <input
                    id="tpl-title"
                    value={tplTitle}
                    onChange={(e) => setTplTitle(e.target.value)}
                    placeholder={t("Daily Standup Notes", "Catatan Standup Harian")}
                    className="k3-input mt-1 w-full rounded-lg px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="tpl-desc" className="block text-[11px] text-[var(--k3-text-tertiary)]">
                  {t("Short description (optional)", "Deskripsi singkat (opsional)")}
                </label>
                <input
                  id="tpl-desc"
                  value={tplDesc}
                  onChange={(e) => setTplDesc(e.target.value)}
                  placeholder={t(
                    "Generate concise yesterday / today / blockers summary",
                    "Buat ringkasan kemarin / hari ini / kendala secara singkat",
                  )}
                  className="k3-input mt-1 w-full rounded-lg px-2.5 py-1.5"
                />
              </div>
              <ExpandablePromptEditor
                id="tpl-content"
                label={t("Prompt body", "Isi prompt")}
                modalTitle={t("Prompt Template Body", "Isi Templat Prompt")}
                rows={4}
                value={tplContent}
                onChange={setTplContent}
                placeholder={t("Write a concise update...", "Tulis pembaruan singkat...")}
              />
              <button
                type="submit"
                disabled={savingTpl}
                className="sapbot-linear-cta sapbot-press inline-flex items-center gap-1 rounded-lg px-3 py-1.5 font-semibold transition disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {savingTpl
                  ? t("Saving...", "Menyimpan...")
                  : editingTplId
                    ? t("Update Template", "Perbarui Templat")
                    : t("Save Template", "Simpan Templat")}
              </button>
            </form>
          </div>
        </div>
      </MotionDialog>

      <MotionDialog
        open={composerModalOpen}
        onClose={() => setComposerModalOpen(false)}
        ariaLabel={t(`Compose message for ${agent.name}`, `Tulis pesan untuk ${agent.name}`)}
        panelClassName="k3-pane flex h-[78vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold text-[var(--k3-text-primary)]">
              {t(`Compose message · ${agent.name}`, `Tulis pesan · ${agent.name}`)}
            </h3>
            <p className="text-[11px] text-[var(--k3-text-tertiary)]">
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
            className="k3-row-hover rounded-lg p-1.5 text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col p-4">
          <textarea
            value={composerText}
            onChange={(e) => updateComposerText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (composerText.trim() || attachments.length > 0) {
                  setComposerModalOpen(false);
                  void submitDraft();
                }
              }
            }}
            placeholder={t(
              `Write a longer message or prompt for ${agent.name}...`,
              `Tulis pesan atau prompt panjang untuk ${agent.name}...`,
            )}
            className="k3-input min-h-0 flex-1 resize-none rounded-xl p-3.5 text-sm leading-relaxed text-[var(--k3-text-primary)] focus:outline-none"
          />
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-[var(--k3-border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => setComposerModalOpen(false)}
            className="k3-cta-secondary rounded-lg px-3 py-1.5 text-xs font-medium"
          >
            {t("Back to inline", "Kembali ke inline")}
          </button>
          <button
            type="button"
            disabled={!composerText.trim() && attachments.length === 0}
            onClick={() => {
              setComposerModalOpen(false);
              void submitDraft();
            }}
            className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            <span>{t("Send message", "Kirim pesan")}</span>
          </button>
        </div>
      </MotionDialog>

      <AttachmentPreviewModal
        attachment={previewChip?.att ?? null}
        initialText={previewChip?.initialText}
        isRemote={isRemote}
        onClose={() => setPreviewChip(null)}
        onInsertIntoComposer={(text, att) => {
          const cur = composerTextRef.current;
          const nextText = cur.trim() ? `${cur.trimEnd()}\n\n${text}` : text;
          updateComposerText(nextText);
          onRemoveAttachment(att.id);
          requestAnimationFrame(() => textareaRef.current?.focus());
        }}
      />
    </div>
  );
});
