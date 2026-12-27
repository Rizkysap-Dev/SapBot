import type {
  Agent,
  EstopStatus,
  MeetingNoteRecord,
  PersonalSettings,
  ScreenContextCaptureResult,
  ScreenWindowInfo,
} from "@sapbot/contracts";
import {
  ArrowUpRight,
  Camera,
  Check,
  Crosshair,
  ExternalLink,
  FileText,
  Loader2,
  Mic,
  Monitor,
  OctagonAlert,
  Play,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildSpotlightQuickActionPrompt,
  SPOTLIGHT_QUICK_ACTIONS,
  type SpotlightQuickActionId,
  spotlightSource,
} from "../../../shared/productivity-helpers.js";
import { type ActiveMeetingRecorderHandle, startMeetingAudioRecording } from "../lib/meeting-recorder.js";
import { BotAvatar } from "./BotAvatar.js";
import { K3Checkbox } from "./K3Primitives.js";
import { MarkdownBody } from "./MarkdownBody.js";

function formatClockSeconds(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function QuickSpotlightHud() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>("");
  const [settings, setSettings] = useState<PersonalSettings | null>(null);
  const [mode, setMode] = useState<"chat" | "capture" | "meeting">("chat");
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyStatus, setReplyStatus] = useState<"idle" | "streaming" | "done" | "error">("idle");
  const [errorText, setErrorText] = useState<string | null>(null);

  // Screen Context / OCR state
  const [windows, setWindows] = useState<ScreenWindowInfo[]>([]);
  const [loadingWindows, setLoadingWindows] = useState(false);
  const [capturingContext, setCapturingContext] = useState(false);
  const [capturedContext, setCapturedContext] = useState<ScreenContextCaptureResult | null>(null);

  // Meeting Notes Recorder state
  const [meetingTitle, setMeetingTitle] = useState("");
  const [includeSystemAudio, setIncludeSystemAudio] = useState(true);
  const [recordingMeeting, setRecordingMeeting] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [summarizingMeeting, setSummarizingMeeting] = useState(false);
  const [meetingNotes, setMeetingNotes] = useState<MeetingNoteRecord[]>([]);
  const [manualTranscript, setManualTranscript] = useState("");

  const recorderRef = useRef<ActiveMeetingRecorderHandle | null>(null);
  const activeThreadIdRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  const isId = settings?.language !== "en";

  const refreshAll = useCallback(async () => {
    try {
      const [agentList, personal, notes] = await Promise.all([
        window.sapbot.listAgents(),
        window.sapbot.getPersonalSettings(),
        window.sapbot.listMeetingNotes(undefined, 15).catch(() => []),
      ]);
      const visibleAgents = agentList;
      setAgents(visibleAgents);
      setSettings(personal);
      setMeetingNotes(notes);
      setSelectedAgentId((prev) => {
        if (prev && visibleAgents.some((a) => a.id === prev)) return prev;
        if (
          personal.voiceCoordinatorAgentId &&
          visibleAgents.some((a) => a.id === personal.voiceCoordinatorAgentId)
        ) {
          return personal.voiceCoordinatorAgentId;
        }
        return visibleAgents[0]?.id ?? "";
      });
    } catch {
      // Ignore refresh error on initial mount
    }
  }, []);

  const loadWindows = useCallback(async () => {
    setLoadingWindows(true);
    try {
      const list = await window.sapbot.screenContextListWindows();
      setWindows(list);
    } catch {
      setWindows([]);
    } finally {
      setLoadingWindows(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
    const offTrigger = window.sapbot.onSpotlightTrigger((payload) => {
      if (payload.open) {
        if (payload.mode) {
          setMode(payload.mode);
          if (payload.mode === "capture") {
            void loadWindows();
          }
        }
        void refreshAll();
        setTimeout(() => {
          inputRef.current?.focus();
        }, 60);
      }
    });

    const offStream = window.sapbot.onStreamEvent((event) => {
      const tid = activeThreadIdRef.current;
      if (!tid) return;
      if (
        event.type === "message.created" &&
        event.message.threadId === tid &&
        event.message.role === "assistant"
      ) {
        setReplyText(event.message.content ?? "");
        setReplyStatus("streaming");
      } else if (event.type === "message.delta" && event.threadId === tid) {
        if (event.resetText) setReplyText("");
        if (event.textDelta) {
          setReplyText((prev) => prev + event.textDelta);
          setReplyStatus("streaming");
        }
      } else if (
        event.type === "message.completed" &&
        event.message.threadId === tid &&
        event.message.role === "assistant"
      ) {
        setReplyText(event.message.content ?? "");
        if (event.message.status === "error") {
          setErrorText(event.message.errorMessage || "Turn failed.");
          setReplyStatus("error");
        } else {
          setReplyStatus("done");
        }
      } else if (event.type === "turn.error" && event.threadId === tid) {
        setErrorText(event.error);
        setReplyStatus("error");
      }
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void window.sapbot.spotlightHide();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      offTrigger();
      offStream();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [loadWindows, refreshAll]);

  useEffect(() => {
    if (!recordingMeeting) return;
    const timer = setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [recordingMeeting]);

  const handleCaptureWindow = async (win: ScreenWindowInfo) => {
    setCapturingContext(true);
    setErrorText(null);
    try {
      const res = await window.sapbot.screenContextCaptureWindow({
        windowId: win.windowId,
        sourceId: win.id,
        windowTitle: win.name,
        appName: win.ownerName,
      });
      if (!res.ok) {
        setErrorText(res.error || "Capture failed.");
      } else {
        setCapturedContext(res);
        setMode("chat");
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setCapturingContext(false);
    }
  };

  const handlePickAreaOcr = async () => {
    setCapturingContext(true);
    setErrorText(null);
    try {
      const res = await window.sapbot.screenContextPickArea();
      if (res.cancelled) {
        return;
      }
      if (!res.ok) {
        setErrorText(res.error || "Area capture failed.");
      } else {
        setCapturedContext(res);
        setMode("chat");
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setCapturingContext(false);
    }
  };

  const handleInspectElement = async () => {
    setCapturingContext(true);
    setErrorText(null);
    try {
      const res = await window.sapbot.screenContextInspectElement();
      if (!res.ok) {
        setErrorText(res.error || "Element inspection unavailable.");
      } else {
        setCapturedContext(res);
        setMode("chat");
        setTimeout(() => inputRef.current?.focus(), 50);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setCapturingContext(false);
    }
  };

  const handleSendQuickPrompt = async (overridePrompt?: string) => {
    const cleanPrompt = (overridePrompt ?? prompt).trim();
    if (!cleanPrompt && !capturedContext) return;
    if (!selectedAgentId || sending) return;

    setSending(true);
    setErrorText(null);
    setReplyText("");
    setReplyStatus("streaming");

    try {
      const thread = activeThreadId
        ? null
        : await window.sapbot.createThread(
            selectedAgentId,
            cleanPrompt ? `Spotlight: ${cleanPrompt.slice(0, 40)}` : "Spotlight Screen Context",
          );
      const targetThreadId = thread?.id ?? activeThreadId;
      if (!targetThreadId) throw new Error("Unable to resolve thread.");
      setActiveThreadId(targetThreadId);
      activeThreadIdRef.current = targetThreadId;

      let attachmentPaths: string[] = [];
      if (capturedContext?.imageDataUrl) {
        const captureName = `${capturedContext.appName || "spotlight-capture"}.png`;
        const base64Body = capturedContext.imageDataUrl.replace(/^data:[^;]+;base64,/, "");
        const staged = await window.sapbot.stageTempAttachment(captureName, base64Body, false);
        attachmentPaths = [staged.path];
      } else if (capturedContext?.imagePath) {
        attachmentPaths = [capturedContext.imagePath];
      }

      const contextHeader = capturedContext
        ? [
            `[Konteks Layar: ${capturedContext.appName || ""} — ${capturedContext.windowTitle || capturedContext.sourceKind}]`,
            capturedContext.ocrText.trim()
              ? `OCR Text:\n\`\`\`text\n${capturedContext.ocrText.trim().slice(0, 6_000)}\n\`\`\``
              : "",
          ]
            .filter(Boolean)
            .join("\n")
        : "";

      const fullPrompt = [
        contextHeader,
        cleanPrompt || (isId ? "Tolong analisa konteks layar ini." : "Please analyze this screen context."),
      ]
        .filter(Boolean)
        .join("\n\n");

      await window.sapbot.sendMessage({
        agentId: selectedAgentId,
        threadId: targetThreadId,
        prompt: fullPrompt,
        attachmentPaths,
      });
      setPrompt("");
      setCapturedContext(null);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
      setReplyStatus("error");
    } finally {
      setSending(false);
    }
  };

  const actionSource = spotlightSource(prompt, capturedContext);
  const sourceLabel = {
    screen: isId ? "Layar" : "Screen",
    "screen-and-text": isId ? "Layar dan teks" : "Screen and text",
    text: isId ? "Teks" : "Text",
    clipboard: isId ? "Papan klip" : "Clipboard",
  }[actionSource.kind];
  const actionAgent = agents.find((agent) => agent.id === selectedAgentId);
  const handleQuickContextAction = async (actionId: SpotlightQuickActionId) => {
    if (!selectedAgentId || sending) return;
    let sourceText: string = actionSource.text;
    if (actionSource.kind === "clipboard" && navigator.clipboard?.readText) {
      try {
        sourceText = (await navigator.clipboard.readText()).trim();
      } catch {
        // Clipboard permission denied or unavailable
      }
    }
    if (!sourceText && !capturedContext) {
      setErrorText(
        isId
          ? "Salin teks ke clipboard, tangkap layar (OCR), atau ketik teks terlebih dahulu."
          : "Copy text to your clipboard, capture a screen region (OCR), or type a prompt first.",
      );
      return;
    }
    const composed = buildSpotlightQuickActionPrompt(actionId, sourceText, isId);
    await handleSendQuickPrompt(composed);
  };

  const handleToggleMeetingRecording = async () => {
    if (recordingMeeting) {
      if (!recorderRef.current) return;
      setRecordingMeeting(false);
      setSummarizingMeeting(true);
      setErrorText(null);
      try {
        const audio = await recorderRef.current.stop();
        recorderRef.current = null;
        void window.sapbot.statusPillSetMeetingRecording?.(false).catch(() => {});
        const note = await window.sapbot.summarizeMeetingAudio({
          agentId: selectedAgentId || undefined,
          threadId: activeThreadId || undefined,
          title: meetingTitle.trim() || undefined,
          durationSeconds: audio.durationSeconds,
          audioBase64: audio.audioBase64,
          mimeType: audio.mimeType,
          audioSources: audio.audioSources,
          postToThread: Boolean(activeThreadId),
          saveToMemory: true,
        });
        setMeetingNotes((prev) => [note, ...prev]);
        setMeetingTitle("");
        setRecordingSeconds(0);
      } catch (err) {
        setErrorText(err instanceof Error ? err.message : String(err));
      } finally {
        void window.sapbot.statusPillSetMeetingRecording?.(false).catch(() => {});
        setSummarizingMeeting(false);
      }
      return;
    }

    setErrorText(null);
    setRecordingSeconds(0);
    try {
      const handle = await startMeetingAudioRecording({ includeSystemAudio });
      recorderRef.current = handle;
      setRecordingMeeting(true);
      void window.sapbot.statusPillSetMeetingRecording?.(true).catch(() => {});
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSummarizeManualTranscript = async () => {
    const clean = manualTranscript.trim();
    if (!clean || summarizingMeeting) return;
    setSummarizingMeeting(true);
    setErrorText(null);
    try {
      const note = await window.sapbot.summarizeMeetingAudio({
        agentId: selectedAgentId || undefined,
        threadId: activeThreadId || undefined,
        title: meetingTitle.trim() || undefined,
        transcript: clean,
        durationSeconds: Math.max(1, Math.round(clean.split(/\s+/).length / 2.2)),
        audioSources: ["microphone"],
        postToThread: Boolean(activeThreadId),
        saveToMemory: true,
      });
      setMeetingNotes((prev) => [note, ...prev]);
      setManualTranscript("");
      setMeetingTitle("");
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    } finally {
      setSummarizingMeeting(false);
    }
  };

  return (
    <div
      data-theme="dark"
      className="sapbot-root sapbot-always-dark flex h-screen w-screen items-start justify-center bg-transparent p-2 text-[var(--k3-text-primary)] select-none"
    >
      <div className="k3-pane flex max-h-[456px] w-full flex-col overflow-hidden rounded-2xl shadow-2xl backdrop-blur-2xl">
        {/* Header Bar */}
        <div
          className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-3.5 py-2.5"
          style={{ WebkitAppRegion: "drag" } as Record<string, string>}
        >
          <div
            className="flex items-center gap-2"
            style={{ WebkitAppRegion: "no-drag" } as Record<string, string>}
          >
            <Sparkles className="h-4 w-4 text-sky-400" />
            <span className="text-xs font-semibold tracking-tight text-[var(--k3-text-primary)]">
              SapBot Quick Spotlight
            </span>
            <select
              aria-label={isId ? "Pilih agen" : "Select agent"}
              value={selectedAgentId}
              onChange={(e) => {
                setSelectedAgentId(e.target.value);
                setActiveThreadId(null);
              }}
              className="k3-input rounded-lg px-2 py-0.5 text-[11px] focus-visible:outline-2 focus-visible:outline-[#3b82f6] focus:outline-none"
            >
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>

          <div
            role="tablist"
            aria-label={isId ? "Mode Quick Spotlight" : "Quick Spotlight modes"}
            className="flex items-center gap-1"
            style={{ WebkitAppRegion: "no-drag" } as Record<string, string>}
          >
            {(
              [
                { id: "chat", label: isId ? "Tanya" : "Ask", icon: Send },
                { id: "capture", label: "OCR / Window", icon: Camera },
                { id: "meeting", label: isId ? "Rapat" : "Meeting", icon: FileText },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setMode(tab.id);
                    if (tab.id === "capture") void loadWindows();
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                    active
                      ? "bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40"
                      : "text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  {tab.label}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                void window.sapbot.focusMainWindow(selectedAgentId || undefined);
                void window.sapbot.spotlightHide();
              }}
              aria-label={isId ? "Buka Jendela Utama" : "Open Main Window"}
              title={isId ? "Buka Jendela Utama" : "Open Main Window"}
              className="ml-1 rounded-lg p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void window.sapbot.spotlightHide()}
              aria-label={isId ? "Tutup" : "Close"}
              title="Esc"
              className="rounded-lg p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Error strip */}
        {errorText ? (
          <div className="flex items-center justify-between bg-rose-950/70 px-3.5 py-1.5 text-[11px] text-rose-200">
            <span className="truncate">{errorText}</span>
            <button
              type="button"
              aria-label={isId ? "Tutup peringatan" : "Dismiss error"}
              onClick={() => setErrorText(null)}
              className="ml-2 text-rose-300 hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : null}

        {/* Mode 1: Chat / Quick Ask */}
        {mode === "chat" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3.5">
            {capturedContext ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-3 py-1.5 text-[11px]">
                <div className="flex min-w-0 items-center gap-2">
                  {capturedContext.imageDataUrl ? (
                    <img
                      src={capturedContext.imageDataUrl}
                      alt="Captured"
                      className="h-7 w-10 rounded border border-emerald-500/40 object-cover"
                    />
                  ) : null}
                  <div className="min-w-0">
                    <div className="truncate font-medium text-emerald-200">
                      {capturedContext.appName || "Screen"} ·{" "}
                      {capturedContext.windowTitle || capturedContext.sourceKind}
                    </div>
                    <div className="truncate text-[10px] text-emerald-300/80">
                      {capturedContext.ocrText
                        ? `${capturedContext.ocrText.slice(0, 90)}…`
                        : capturedContext.engine}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={isId ? "Hapus konteks layar" : "Remove captured context"}
                  onClick={() => setCapturedContext(null)}
                  className="text-emerald-300 hover:text-[var(--k3-text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}

            {agents.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <span>
                  {isId
                    ? "Belum ada agen di workspace ini. Buat agen pertama di jendela utama SapBot dulu."
                    : "No agents in this workspace yet. Create your first agent in the main SapBot window."}
                </span>
                <button
                  type="button"
                  onClick={() => void window.sapbot.focusMainWindow()}
                  className="k3-cta-primary shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                >
                  {isId ? "Buka SapBot →" : "Open SapBot →"}
                </button>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--k3-text-tertiary)]">
                {isId ? "Aksi Cepat" : "Quick Actions"} · {sourceLabel}
                {actionAgent ? ` → ${actionAgent.name} (${actionAgent.providerId})` : ""}
              </span>
              {SPOTLIGHT_QUICK_ACTIONS.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  disabled={sending || !selectedAgentId}
                  onClick={() => void handleQuickContextAction(action.id)}
                  className="k3-cta-secondary inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium transition hover:border-sky-400/60 hover:text-sky-300 disabled:opacity-40"
                >
                  <Sparkles className="h-2.5 w-2.5 text-sky-400" />
                  <span>{isId ? action.labelId : action.labelEn}</span>
                </button>
              ))}
            </div>

            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSendQuickPrompt();
                  }
                }}
                placeholder={
                  isId
                    ? "Ketik pertanyaan atau suruh SapBot (Enter kirim, Esc tutup)..."
                    : "Ask SapBot anything (Enter to send, Esc to close)..."
                }
                className="k3-input flex-1 resize-none rounded-xl px-3 py-2 text-xs focus-visible:outline-2 focus-visible:outline-[#3b82f6] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handlePickAreaOcr()}
                disabled={capturingContext}
                title={isId ? "Tunjuk Area / Jendela (OCR)" : "Pick Screen Area / Window (OCR)"}
                className="k3-cta-secondary flex h-10 items-center gap-1 rounded-xl px-2.5 text-[11px] font-medium"
              >
                {capturingContext ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Crosshair className="h-3.5 w-3.5 text-sky-400" />
                )}
                OCR
              </button>
              <button
                type="button"
                onClick={() => void handleSendQuickPrompt()}
                disabled={sending || !selectedAgentId || (!prompt.trim() && !capturedContext)}
                className="flex h-10 items-center gap-1 rounded-xl bg-sky-500 px-3 text-xs font-semibold text-[#05060A] transition hover:bg-sky-400 disabled:opacity-40"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {isId ? "Kirim" : "Send"}
              </button>
            </div>

            {replyText || replyStatus === "streaming" ? (
              <div className="k3-surface min-h-0 flex-1 overflow-y-auto rounded-xl p-3 text-xs leading-relaxed">
                {replyText ? (
                  <MarkdownBody content={replyText} />
                ) : (
                  <div className="flex items-center gap-2 text-[var(--k3-text-secondary)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                    <span>{isId ? "Sedang memproses..." : "Thinking..."}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--k3-border-subtle)] text-[11px] text-[var(--k3-text-tertiary)]">
                {isId
                  ? "Tips: Klik OCR untuk mengambil teks jendela dengan Apple Vision gratis tanpa snapshot penuh desktop."
                  : "Tip: Click OCR to extract window/region text locally with Apple Vision without sending the full desktop."}
              </div>
            )}
          </div>
        ) : null}

        {/* Mode 2: Window Capture & OCR Picker */}
        {mode === "capture" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePickAreaOcr()}
                disabled={capturingContext}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3 py-1.5 text-xs font-semibold text-[#05060A] hover:bg-sky-400 disabled:opacity-50"
              >
                {capturingContext ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Crosshair className="h-3.5 w-3.5" />
                )}
                {isId ? "Tunjuk Area / Jendela (Interaktif)" : "Pick Area / Window (Interactive)"}
              </button>
              <button
                type="button"
                onClick={() => void handleInspectElement()}
                disabled={capturingContext}
                className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
              >
                <Monitor className="h-3.5 w-3.5 text-emerald-400" />
                {isId ? "Inspect Elemen Kursor (AX)" : "Inspect Cursor Element (AX)"}
              </button>
              <button
                type="button"
                onClick={() => void loadWindows()}
                disabled={loadingWindows}
                className="ml-auto text-[11px] text-sky-400 hover:underline"
              >
                {loadingWindows
                  ? isId
                    ? "Memuat..."
                    : "Loading..."
                  : isId
                    ? "Refresh Jendela"
                    : "Refresh Windows"}
              </button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 overflow-y-auto pr-1">
              {windows.map((win) => (
                <button
                  key={win.id}
                  type="button"
                  onClick={() => void handleCaptureWindow(win)}
                  className="k3-surface k3-row-hover flex items-center gap-2.5 rounded-xl p-2 text-left transition hover:border-[var(--k3-border-strong)]"
                >
                  {win.thumbnailDataUrl ? (
                    <img
                      src={win.thumbnailDataUrl}
                      alt={win.name}
                      className="h-11 w-16 shrink-0 rounded border border-[var(--k3-border-strong)] object-cover"
                    />
                  ) : (
                    <div className="flex h-11 w-16 shrink-0 items-center justify-center rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] text-[var(--k3-text-tertiary)]">
                      <Monitor className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-[var(--k3-text-primary)]">
                      {win.name}
                    </div>
                    <div className="truncate text-[10px] text-[var(--k3-text-secondary)]">
                      {win.ownerName || `Window #${win.windowId}`}
                    </div>
                  </div>
                </button>
              ))}
              {!loadingWindows && windows.length === 0 ? (
                <div className="col-span-2 flex items-center justify-center py-8 text-xs text-[var(--k3-text-tertiary)]">
                  {isId ? "Tidak ada jendela aktif terdeteksi." : "No active desktop windows detected."}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Mode 3: Meeting Notes Recorder */}
        {mode === "meeting" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={meetingTitle}
                onChange={(e) => setMeetingTitle(e.target.value)}
                placeholder={isId ? "Judul rapat (opsional)..." : "Meeting title (optional)..."}
                className="k3-input min-w-[180px] flex-1 rounded-xl px-3 py-1.5 text-xs focus-visible:outline-2 focus-visible:outline-[#3b82f6] focus:outline-none"
              />
              <K3Checkbox
                checked={includeSystemAudio}
                onChange={setIncludeSystemAudio}
                disabled={recordingMeeting}
                label={isId ? "Audio Sistem" : "System Audio"}
                className="text-[11px] text-[var(--k3-text-secondary)]"
              />
              <button
                type="button"
                onClick={() => void handleToggleMeetingRecording()}
                disabled={summarizingMeeting}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  recordingMeeting
                    ? "bg-rose-500 text-white hover:bg-rose-400"
                    : "bg-emerald-500 text-[#05060A] hover:bg-emerald-400"
                } disabled:opacity-50`}
              >
                {summarizingMeeting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : recordingMeeting ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <Mic className="h-3.5 w-3.5" />
                )}
                {summarizingMeeting
                  ? isId
                    ? "Meringkas..."
                    : "Summarizing..."
                  : recordingMeeting
                    ? `${isId ? "Stop" : "Stop"} (${formatClockSeconds(recordingSeconds)})`
                    : isId
                      ? "Rekam Rapat"
                      : "Record Meeting"}
              </button>
            </div>

            {/* Optional quick paste transcript */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={manualTranscript}
                onChange={(e) => setManualTranscript(e.target.value)}
                placeholder={
                  isId
                    ? "Atau tempel transkrip rapat singkat untuk langsung diringkas..."
                    : "Or paste a short transcript to summarize..."
                }
                className="k3-input flex-1 rounded-xl px-3 py-1 text-[11px] focus-visible:outline-2 focus-visible:outline-[#3b82f6] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleSummarizeManualTranscript()}
                disabled={summarizingMeeting || !manualTranscript.trim()}
                className="k3-cta-secondary rounded-xl px-2.5 py-1 text-[11px] font-medium disabled:opacity-40"
              >
                {isId ? "Ringkas Teks" : "Summarize Text"}
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
              {meetingNotes.map((note) => (
                <div key={note.id} className="k3-surface rounded-xl p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--k3-text-primary)]">{note.title}</span>
                    <div className="flex items-center gap-2 text-[10px] text-zinc-400">
                      <span>{formatClockSeconds(Math.round(note.durationSeconds))}</span>
                      <button
                        type="button"
                        aria-label={isId ? "Hapus catatan rapat" : "Delete meeting note"}
                        onClick={() => {
                          void window.sapbot.deleteMeetingNote(note.id).then((ok) => {
                            if (ok) setMeetingNotes((prev) => prev.filter((n) => n.id !== note.id));
                          });
                        }}
                        className="text-zinc-500 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--k3-text-secondary)]">{note.summary}</p>
                  {note.actionItems.length > 0 ? (
                    <ul className="mt-1.5 space-y-0.5 text-[11px] text-emerald-300/90">
                      {note.actionItems.map((item, idx) => (
                        <li key={`${note.id}-a-${idx}`} className="flex items-start gap-1">
                          <Check className="mt-0.5 h-3 w-3 shrink-0" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
              {meetingNotes.length === 0 ? (
                <div className="flex items-center justify-center py-8 text-xs text-zinc-500">
                  {isId ? "Belum ada catatan rapat tersimpan." : "No saved meeting notes yet."}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function NonFocusStatusPillHud() {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [estop, setEstop] = useState<EstopStatus | null>(null);
  const [openInteractionsCount, setOpenInteractionsCount] = useState(0);
  const [language, setLanguage] = useState<"en" | "id">("id");
  const isId = language !== "en";

  const sync = useCallback(async () => {
    try {
      const [list, estopStatus, interactions, personal] = await Promise.all([
        window.sapbot.listAgents(),
        window.sapbot.getEstopStatus(),
        window.sapbot.listInteractions(),
        window.sapbot.getPersonalSettings().catch(() => null),
      ]);
      setAgents(list);
      setEstop(estopStatus);
      setOpenInteractionsCount(interactions.length);
      if (personal?.language === "en" || personal?.language === "id") {
        setLanguage(personal.language);
      }
    } catch {
      // Ignore sync race
    }
  }, []);

  useEffect(() => {
    const syncIfVisible = () => {
      if (typeof document === "undefined" || !document.hidden) {
        void sync();
      }
    };
    syncIfVisible();
    const offStream = window.sapbot.onStreamEvent((event) => {
      if (
        event.type === "agent.upserted" ||
        event.type === "agent.deleted" ||
        event.type === "interaction.requested" ||
        event.type === "interaction.resolved" ||
        event.type === "estop.updated"
      ) {
        syncIfVisible();
      }
    });
    const offRemoteConn = window.sapbot.remote?.onConnectionState(() => {
      syncIfVisible();
    });
    const onVisibility = () => {
      if (!document.hidden) {
        void sync();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    const timer = setInterval(() => {
      syncIfVisible();
    }, 8_000);
    return () => {
      offStream();
      offRemoteConn?.();
      document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(timer);
    };
  }, [sync]);

  const runningAgents = useMemo(() => agents.filter((a) => a.status === "running"), [agents]);
  const primaryRunning = runningAgents[0] ?? null;

  return (
    <div
      data-theme="dark"
      className="sapbot-root sapbot-always-dark flex h-screen w-screen items-center justify-center bg-transparent px-2 select-none"
    >
      <div
        className="k3-pane flex h-10 w-full items-center justify-between gap-2 rounded-full px-3 text-xs text-[var(--k3-text-primary)] shadow-xl backdrop-blur-xl"
        style={{ WebkitAppRegion: "drag" } as Record<string, string>}
      >
        {estop?.engaged ? (
          <div className="flex min-w-0 items-center gap-2">
            <OctagonAlert className="h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span className="truncate text-[11px] font-semibold text-rose-200">
              {isId ? "ESTOP Aktif" : "ESTOP Active"}
            </span>
          </div>
        ) : openInteractionsCount > 0 ? (
          <div className="flex min-w-0 items-center gap-2">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 animate-pulse text-amber-400" />
            <span className="truncate text-[11px] font-medium text-amber-200">
              {isId ? `${openInteractionsCount} butuh persetujuan` : `${openInteractionsCount} need approval`}
            </span>
          </div>
        ) : primaryRunning ? (
          <div className="flex min-w-0 items-center gap-2">
            <BotAvatar shape={primaryRunning.avatarShape} accent={primaryRunning.accent} size={18} />
            <span className="truncate text-[11px] font-medium text-sky-200">
              {isId ? `${primaryRunning.name} berjalan…` : `${primaryRunning.name} running…`}
            </span>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span className="truncate text-[11px] font-medium text-[var(--k3-text-secondary)]">
              {isId ? "SapBot Siap" : "SapBot Ready"}
            </span>
          </div>
        )}

        <div
          className="flex shrink-0 items-center gap-1"
          style={{ WebkitAppRegion: "no-drag" } as Record<string, string>}
        >
          {estop?.engaged ? (
            <button
              type="button"
              onClick={() => {
                void window.sapbot
                  .releaseEmergencyStop()
                  .then(() => sync())
                  .catch(() => {
                    // Release failed (e.g. Admin PIN required on VPS): focus main window for PIN entry
                    void window.sapbot.focusMainWindow(primaryRunning?.id).catch(() => {});
                  });
              }}
              className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/35"
            >
              <Play className="h-2.5 w-2.5" />
              {isId ? "Lanjutkan" : "Resume"}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void window.sapbot.spotlightShow("pill", "chat")}
                title="Quick Spotlight"
                aria-label="Quick Spotlight"
                className="k3-cta-secondary inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
              >
                <Sparkles className="h-2.5 w-2.5 text-sky-400" />
                Spotlight
              </button>
              <button
                type="button"
                onClick={() => void window.sapbot.focusMainWindow(primaryRunning?.id)}
                aria-label={isId ? "Buka Jendela" : "Open Window"}
                title={isId ? "Buka Jendela" : "Open Window"}
                className="rounded-full p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
              >
                <ArrowUpRight className="h-3 w-3" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void window.sapbot.statusPillHide()}
            aria-label={isId ? "Sembunyikan Bilah Status" : "Hide Status Pill"}
            title={isId ? "Sembunyikan" : "Hide"}
            className="rounded-full p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-elevated)] hover:text-[var(--k3-text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  );
}
