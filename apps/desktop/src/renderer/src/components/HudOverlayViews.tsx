import {
  type Agent,
  formatVoiceShortcutLabel,
  type InteractionRequest,
  type PersonalSettings,
  type ProviderAvailability,
} from "@sapbot/contracts";
import { ArrowUpRight, Check, Circle, Loader2, Mic, Pencil, RotateCcw, Send, VolumeX, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type BandpassPcmCaptureHandle,
  blobToBase64,
  createBandpassPcmCapture,
  encodeMonoWav16k,
  speakWithSafeFallback,
} from "../lib/voice-audio.js";
import { BotAvatar } from "./BotAvatar.js";
import { InteractionCards } from "./InteractionCards.js";
import { MarkdownBody } from "./MarkdownBody.js";
import { SAPBOT_EXIT_TRANSITION, SAPBOT_FAST_SPRING } from "./MotionPrimitives.js";
import { SpectralHorizonCanvas, type SpectralVoiceState } from "./SpectralHorizonCanvas.js";
import { NonFocusStatusPillHud, QuickSpotlightHud } from "./SpotlightAndPillViews.js";

interface CuaHighlight {
  id: number;
  x: number;
  y: number;
  action: string;
  label?: string;
}

export type HudSurfaceKind = "cua-overlay" | "voice-hud" | "spotlight" | "status-pill";

interface VoiceTurnEntry {
  id: string;
  userMessageId: string | null;
  userPrompt: string;
  assistantMessageId: string | null;
  rawContent: string;
  answerContent: string;
  answerReasoning: string;
  toolBadges: string[];
  status: "thinking" | "completed" | "error";
  errorText: string | null;
}

function extractSpokenAndDisplay(rawContent: string): {
  spokenText: string;
  displayMarkdown: string;
} {
  const raw = rawContent ?? "";
  const matches = Array.from(raw.matchAll(/<spoken>([\s\S]*?)<\/spoken>/gi));
  if (matches.length > 0) {
    let spokenText = "";
    for (let i = matches.length - 1; i >= 0; i -= 1) {
      const candidate = (matches[i]?.[1] ?? "").replace(/\s+/g, " ").trim();
      if (candidate) {
        spokenText = candidate;
        break;
      }
    }
    const displayMarkdown = raw
      .replace(/<spoken>[\s\S]*?<\/spoken>/gi, "")
      .replace(/<spoken>[\s\S]*$/i, "")
      .trim();
    return {
      spokenText: spokenText || displayMarkdown,
      displayMarkdown: displayMarkdown || spokenText,
    };
  }
  const cleanDisplay = raw
    .replace(/<spoken>[\s\S]*$/i, "")
    .replace(/<\/?spoken>/gi, "")
    .trim();
  return {
    spokenText: cleanDisplay,
    displayMarkdown: cleanDisplay,
  };
}

const CLIENT_DEFAULT_WAKE_PHRASES = [
  "hai sap",
  "hey sap",
  "halo sap",
  "hi sap",
  "hei sap",
  "oi sap",
  "woi sap",
  "oy sap",
  "oke sap",
  "ok sap",
  "ayo sap",
  "panggil sap",
  "sapbot",
  "hai sapbot",
  "hey sapbot",
  "halo sapbot",
  "oi sapbot",
  "woi sapbot",
  "hai sub",
  "hey sub",
  "oi sub",
  "hai sab",
  "hey sab",
  "oi sab",
  "hai saf",
  "hey saf",
  "oi saf",
  "hai sat",
  "hey sat",
  "hai shap",
  "hey shap",
  "hai shab",
  "hey shab",
  "oi shab",
  "hai sahab",
  "oi sahab",
  "hai sabi",
  "hey sabi",
  "oi sabi",
  "hai shabi",
  "hai sharp",
  "hey sharp",
  "hai shop",
  "hey shop",
  "hai saap",
  "hey saap",
  "halo saap",
  "oi saap",
  "woi saap",
  "hai saab",
  "hey saab",
  "oi saab",
  "hai isap",
  "hey isap",
  "halo isap",
  "oi isap",
  "woi isap",
  "hai hisap",
  "hey hisap",
  "oi hisap",
];

function matchWakePhraseClient(
  transcript: string,
  customPhrases?: string[],
): { matched: boolean; wakePhrase: string | null; commandText: string } {
  const raw = transcript.trim();
  if (!raw) return { matched: false, wakePhrase: null, commandText: "" };
  const phrases = Array.from(
    new Set([
      ...(customPhrases ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean),
      ...CLIENT_DEFAULT_WAKE_PHRASES,
    ]),
  ).sort((a, b) => b.length - a.length);

  const strippedLead = raw.replace(/^[^a-zA-Z0-9]+/, "");
  const normalized = strippedLead.toLowerCase().replace(/\s+/g, " ");

  const stripTrailingWakeRepeats = (rawCmd: string): string => {
    let current = rawCmd
      .replace(/^[^a-zA-Z0-9]+/, "")
      .replace(/[.,!?;:-]+$/, "")
      .trim();
    for (let pass = 0; pass < 3 && current; pass += 1) {
      let stripped = false;
      for (const p of phrases) {
        const esc = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s,.-]+");
        const leadRx = new RegExp(`^${esc}(?:$|[\\s,.:;!?-]+(.*))`, "i");
        const lm = leadRx.exec(current);
        if (lm) {
          current = (lm[1] ?? "")
            .replace(/^[^a-zA-Z0-9]+/, "")
            .replace(/[.,!?;:-]+$/, "")
            .trim();
          stripped = true;
          break;
        }
      }
      if (!stripped) break;
    }
    return rawCmd && current
      ? rawCmd.slice(rawCmd.toLowerCase().lastIndexOf(current.toLowerCase()))
      : current;
  };

  for (const phrase of phrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s,.-]+");
    const rx = new RegExp(`^${escaped}(?:$|(?=[\\s,.:;!?-])[\\s,.:;!?-]*(.*))`, "i");
    const m = rx.exec(strippedLead);
    if (m) {
      return {
        matched: true,
        wakePhrase: phrase,
        commandText: stripTrailingWakeRepeats((m[1] ?? "").trim()),
      };
    }
    if (normalized === phrase) {
      return { matched: true, wakePhrase: phrase, commandText: "" };
    }
  }

  for (const phrase of phrases) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s,.-]+");
    const inlineRx = new RegExp(`\\b${escaped}\\b(?:[\\s,.:;!?-]*(.*))?$`, "i");
    const inlineMatch = inlineRx.exec(strippedLead);
    if (inlineMatch) {
      return {
        matched: true,
        wakePhrase: phrase,
        commandText: stripTrailingWakeRepeats((inlineMatch[1] ?? "").trim()),
      };
    }
  }

  const standaloneSapRx = /^(?:sap|saap|saab|isap|hisap|sub|sab|saf)(?:[\s,.:;!?-]+(.*))?$/i;
  const standaloneMatch = standaloneSapRx.exec(strippedLead);
  if (standaloneMatch) {
    return {
      matched: true,
      wakePhrase: "sap",
      commandText: stripTrailingWakeRepeats((standaloneMatch[1] ?? "").trim()),
    };
  }

  return { matched: false, wakePhrase: null, commandText: raw };
}

function formatToolProgressBadge(
  tc: { name: string; input?: string; inputSummary?: string },
  isId: boolean,
): string {
  const name = tc.name;
  const rawInput = tc.input ?? tc.inputSummary ?? "";
  if (name === "delegate_to_agent") {
    let target = "";
    try {
      const parsed = JSON.parse(rawInput || "{}") as {
        targetAgentName?: string;
        targetAgentId?: string;
      };
      target = parsed.targetAgentName || parsed.targetAgentId || "";
    } catch {
      target = "";
    }
    return isId
      ? `Mendelegasikan ke ${target || "agen spesialis"}...`
      : `Delegating to ${target || "specialist agent"}...`;
  }
  if (name === "read_agent_recent_activity") {
    return isId ? "Membaca konteks & riwayat agen lain..." : "Reading cross-agent activity...";
  }
  if (name.startsWith("mcp_")) {
    const clean = name.replace(/^mcp_/, "").replace(/_/g, " ");
    return isId ? `Memanggil MCP (${clean})...` : `Calling MCP (${clean})...`;
  }
  return isId ? `Menjalankan ${name}...` : `Running ${name}...`;
}

function VoiceSpotlightHud() {
  const [settings, setSettings] = useState<PersonalSettings | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [providers, setProviders] = useState<ProviderAvailability[]>([]);
  const [hudVisible, setHudVisible] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [wakeMonitoring, setWakeMonitoring] = useState(false);
  const [rmsLevel, setRmsLevel] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [pendingConfirmCommand, setPendingConfirmCommand] = useState<string | null>(null);
  const [inputDraft, setInputDraft] = useState("");
  const [textInputOpen, setTextInputOpen] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [answerContent, setAnswerContent] = useState("");
  const [answerReasoning, setAnswerReasoning] = useState("");
  const [toolBadges, setToolBadges] = useState<string[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [voiceTurns, setVoiceTurns] = useState<VoiceTurnEntry[]>([]);
  const [pendingInteractions, setPendingInteractions] = useState<InteractionRequest[]>([]);

  const settingsRef = useRef<PersonalSettings | null>(null);
  settingsRef.current = settings;
  const agentsRef = useRef<Agent[]>([]);
  agentsRef.current = agents;
  const activeMessageIdRef = useRef<string | null>(null);
  activeMessageIdRef.current = activeMessageId;
  const streamingRawContentRef = useRef("");
  const streamingReasoningRef = useRef("");
  const activeCoordinatorIdRef = useRef<string | null>(null);
  const voiceTurnsRef = useRef<VoiceTurnEntry[]>([]);
  voiceTurnsRef.current = voiceTurns;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const recordingRef = useRef(false);
  recordingRef.current = recording;
  const transcribingRef = useRef(false);
  transcribingRef.current = transcribing;
  const thinkingRef = useRef(false);
  thinkingRef.current = thinking;
  const speakingRef = useRef(false);
  speakingRef.current = speaking;
  const globalSpeakingRef = useRef(false);
  const speakingCooldownUntilRef = useRef(0);
  const hudVisibleRef = useRef(hudVisible);
  hudVisibleRef.current = hudVisible;
  const pendingConfirmRef = useRef<string | null>(null);
  pendingConfirmRef.current = pendingConfirmCommand;

  const stopRecordingFnRef = useRef<(() => void) | null>(null);
  const captureHandleRef = useRef<BandpassPcmCaptureHandle | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const wakeStopRef = useRef<(() => void) | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const interimSpeechTextRef = useRef("");
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textInputElRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (textInputOpen) {
      textInputElRef.current?.focus();
    }
  }, [textInputOpen]);

  const isId = (settings?.language ?? "id") === "id";
  const isIdRef = useRef(isId);
  isIdRef.current = isId;

  const coordinatorAgent = useMemo(() => {
    if (agents.length === 0) return null;
    if (settings?.voiceCoordinatorAgentId) {
      const found = agents.find((a) => a.id === settings.voiceCoordinatorAgentId);
      if (found) return found;
    }
    return agents[0] ?? null;
  }, [agents, settings?.voiceCoordinatorAgentId]);

  useEffect(() => {
    activeCoordinatorIdRef.current = coordinatorAgent?.id ?? null;
  }, [coordinatorAgent]);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [voiceTurns, answerContent, answerReasoning, errorText]);

  const coordinatorPendingInteractions = useMemo(
    () =>
      pendingInteractions.filter(
        (item) => item.status === "pending" && (!coordinatorAgent || item.agentId === coordinatorAgent.id),
      ),
    [pendingInteractions, coordinatorAgent],
  );

  const activeThinkerBadge = useMemo(() => {
    if (!coordinatorAgent) return "SapBot";
    const provId = settings?.voiceOverrideProviderId || coordinatorAgent.providerId;
    const provName = providers.find((p) => p.id === provId)?.displayName ?? provId;
    const modelLabel = settings?.voiceOverrideModel || coordinatorAgent.model || "";
    return modelLabel
      ? `${coordinatorAgent.name} · ${provName} (${modelLabel})`
      : `${coordinatorAgent.name} · ${provName}`;
  }, [coordinatorAgent, providers, settings?.voiceOverrideModel, settings?.voiceOverrideProviderId]);

  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const lastRefreshAtRef = useRef<number>(0);
  const agentChanges = useRef(new Map<string, Agent | null>());
  const lastRemoteConnKeyRef = useRef<string | null>(null);

  const refreshState = useCallback(async (options?: { force?: boolean }) => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const now = Date.now();
    if (!options?.force && lastRefreshAtRef.current > 0 && now - lastRefreshAtRef.current < 1500) {
      return;
    }
    const run = (async () => {
      try {
        const [personal, agentList, providerList, interactions] = await Promise.all([
          window.sapbot.getPersonalSettings(),
          window.sapbot.listAgents(),
          window.sapbot.listProviders(),
          window.sapbot.listInteractions().catch(() => [] as InteractionRequest[]),
        ]);
        // Preserve events received while the initial snapshot was in flight.
        const snapshot = new Map(agentList.map((agent) => [agent.id, agent]));
        for (const [id, agent] of agentChanges.current) {
          if (agent) snapshot.set(id, agent);
          else snapshot.delete(id);
        }
        settingsRef.current = personal;
        agentsRef.current = [...snapshot.values()];
        setSettings(personal);
        setAgents(agentsRef.current);
        setProviders(providerList);
        setPendingInteractions(interactions.filter((item) => item.status === "pending"));
        lastRefreshAtRef.current = Date.now();
      } catch {
        // Ignore transient load error
      } finally {
        agentChanges.current.clear();
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = run;
    return run;
  }, []);

  const clearPendingConfirm = useCallback(() => {
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    pendingConfirmRef.current = null;
    setPendingConfirmCommand(null);
  }, []);

  const stopActiveRecording = useCallback(() => {
    stopRecordingFnRef.current?.();
  }, []);

  const stopBargeIn = useCallback(async () => {
    speakingRef.current = false;
    setSpeaking(false);
    await window.sapbot.voiceStopSpeaking().catch(() => {});
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const lastDispatchedRef = useRef<{ prompt: string; at: number }>({ prompt: "", at: 0 });
  const spokenMessageIdsRef = useRef<Set<string>>(new Set());
  const lastTriggerAtRef = useRef<number>(0);
  const hudSessionEpochRef = useRef<number>(0);
  const startCommandRecordingRef = useRef<(() => Promise<void>) | null>(null);
  const dispatchVoiceCommandRef = useRef<((rawPrompt: string) => Promise<void>) | null>(null);
  const textInputOpenRef = useRef(false);
  textInputOpenRef.current = textInputOpen;

  const resetHudOnHide = useCallback(() => {
    hudVisibleRef.current = false;
    hudSessionEpochRef.current += 1;
    setHudVisible(false);
    setTextInputOpen(false);
    setInputDraft("");
    clearPendingConfirm();
    stopActiveRecording();
    void stopBargeIn();
  }, [clearPendingConfirm, stopActiveRecording, stopBargeIn]);

  const dispatchVoiceCommand = useCallback(
    async (rawPrompt: string) => {
      clearPendingConfirm();
      const prompt = rawPrompt.trim();
      if (!prompt) return;

      // Deduplicate identical voice commands dispatched within 4 seconds
      const now = Date.now();
      const normPrompt = prompt
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, " ")
        .trim();
      if (
        normPrompt &&
        normPrompt === lastDispatchedRef.current.prompt &&
        now - lastDispatchedRef.current.at < 4000
      ) {
        return;
      }
      lastDispatchedRef.current = { prompt: normPrompt, at: now };

      const currentSettings = settingsRef.current;

      // If User only called the wake phrase ("Hai Sap", "Oi Sap", "Halo Sap") without a command,
      // greet immediately locally and open the mic instead of burning an LLM turn in thread history.
      const wakeOnlyCheck = matchWakePhraseClient(prompt, currentSettings?.voiceWakePhrases);
      if (wakeOnlyCheck.matched && !wakeOnlyCheck.commandText) {
        const greetEpoch = hudSessionEpochRef.current;
        await stopBargeIn();
        if (!hudVisibleRef.current || hudSessionEpochRef.current !== greetEpoch) {
          return;
        }
        const greetText = isIdRef.current
          ? "Ya, halo! Ada yang bisa saya bantu?"
          : "Yes, I'm here. How can I help?";
        setErrorText(null);
        setLiveTranscript(prompt);
        setAnswerContent(greetText);
        setAnswerReasoning("");
        setToolBadges([]);
        speakingRef.current = true;
        setSpeaking(true);
        try {
          if (currentSettings?.voiceAutoSpeak !== false) {
            const greetRes = await speakWithSafeFallback(window.sapbot, greetText, {
              language: isIdRef.current ? "id" : "en",
              speechSpeed: currentSettings?.speechSpeed,
            });
            if (!greetRes.ok && greetRes.error && greetRes.error !== "Speech cancelled.") {
              setErrorText(greetRes.error);
            }
          }
        } catch (err) {
          setErrorText(err instanceof Error ? err.message : "Failed to play voice greeting.");
        } finally {
          speakingRef.current = false;
          setSpeaking(false);
        }
        await new Promise((resolve) => setTimeout(resolve, 380));
        if (!hudVisibleRef.current || hudSessionEpochRef.current !== greetEpoch) {
          return;
        }
        await startCommandRecordingRef.current?.();
        return;
      }

      const targetAgent =
        (currentSettings?.voiceCoordinatorAgentId
          ? agentsRef.current.find((a) => a.id === currentSettings.voiceCoordinatorAgentId)
          : null) ??
        agentsRef.current[0] ??
        null;
      if (!targetAgent) {
        setErrorText(
          isIdRef.current ? "Belum ada agen aktif untuk menjawab." : "No active agent available to respond.",
        );
        return;
      }

      await stopBargeIn();
      const turnId = `vturn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const newEntry: VoiceTurnEntry = {
        id: turnId,
        userMessageId: null,
        userPrompt: prompt,
        assistantMessageId: null,
        rawContent: "",
        answerContent: "",
        answerReasoning: "",
        toolBadges: [],
        status: "thinking",
        errorText: null,
      };
      const nextTurns = [...voiceTurnsRef.current.slice(-11), newEntry];
      voiceTurnsRef.current = nextTurns;
      setVoiceTurns(nextTurns);

      setErrorText(null);
      setLiveTranscript(prompt);
      setInputDraft("");
      if (!thinkingRef.current) {
        setAnswerContent("");
        setAnswerReasoning("");
        streamingRawContentRef.current = "";
        streamingReasoningRef.current = "";
        setToolBadges([]);
        activeMessageIdRef.current = null;
        setActiveMessageId(null);
      }
      thinkingRef.current = true;
      setThinking(true);

      try {
        const sendRes = await window.sapbot.sendMessage({
          agentId: targetAgent.id,
          prompt,
          attachmentPaths: [],
          voiceTurn: true,
          overrideProviderId: currentSettings?.voiceOverrideProviderId ?? null,
          overrideModel: currentSettings?.voiceOverrideModel ?? null,
          overrideReasoningEffort: currentSettings?.voiceOverrideReasoningEffort ?? null,
        });
        if (sendRes?.userMessage?.id) {
          const bound = voiceTurnsRef.current.map((t) =>
            t.id === turnId ? { ...t, userMessageId: sendRes.userMessage?.id ?? null } : t,
          );
          voiceTurnsRef.current = bound;
          setVoiceTurns(bound);
        }
      } catch (err) {
        const errMsg =
          err instanceof Error
            ? err.message
            : isIdRef.current
              ? "Gagal mengirim perintah suara."
              : "Failed to dispatch voice command.";
        const updated = voiceTurnsRef.current.map((t) =>
          t.id === turnId ? { ...t, status: "error" as const, errorText: errMsg } : t,
        );
        voiceTurnsRef.current = updated;
        setVoiceTurns(updated);
        const stillThinking = updated.some((t) => t.status === "thinking");
        thinkingRef.current = stillThinking;
        setThinking(stillThinking);
        setErrorText(errMsg);
      }
    },
    [clearPendingConfirm, stopBargeIn],
  );
  dispatchVoiceCommandRef.current = dispatchVoiceCommand;

  const startCommandRecording = useCallback(async () => {
    if (!hudVisibleRef.current || recordingRef.current || transcribingRef.current) return;
    const entryEpoch = hudSessionEpochRef.current;
    recordingRef.current = true;
    clearPendingConfirm();
    // Release any background wake-word stream synchronously before claiming the mic
    wakeStopRef.current?.();
    await stopBargeIn();
    if (!hudVisibleRef.current || hudSessionEpochRef.current !== entryEpoch) {
      recordingRef.current = false;
      return;
    }
    setErrorText(null);
    setLiveTranscript("");
    interimSpeechTextRef.current = "";

    if (!navigator.mediaDevices?.getUserMedia) {
      recordingRef.current = false;
      setErrorText(
        isIdRef.current
          ? "Mikrofon tidak tersedia di lingkungan ini."
          : "Microphone capture is not available in this runtime.",
      );
      return;
    }

    let acquiredStream: MediaStream | null = null;
    let livePreviewTimer: ReturnType<typeof setInterval> | null = null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!hudVisibleRef.current || hudSessionEpochRef.current !== entryEpoch) {
        for (const track of stream.getTracks()) track.stop();
        recordingRef.current = false;
        setRecording(false);
        return;
      }
      acquiredStream = stream;
      mediaStreamRef.current = stream;

      const recordedChunks: Float32Array[] = [];
      let totalSamples = 0;
      let lastPreviewSamples = 0;
      let livePreviewInFlight = false;
      let captureSampleRate = 48_000;
      let hasSpoken = false;
      let maxPeakRms = 0;
      let speechFrames = 0;
      let noiseFloor = 0.0025;
      let lastVoiceAt = Date.now();
      let lastMeterUpdateAt = 0;
      const startedAt = Date.now();
      let finalized = false;

      // Parallel Web Speech interim transcript preview (supplementary if available)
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
        const Ctor = winAny.SpeechRecognition || winAny.webkitSpeechRecognition;
        if (Ctor) {
          const recog = new Ctor();
          recog.continuous = true;
          recog.interimResults = true;
          const personal = settingsRef.current;
          recog.lang =
            personal?.spokenLanguage === "en"
              ? "en-US"
              : personal?.spokenLanguage === "id"
                ? "id-ID"
                : personal?.language === "en"
                  ? "en-US"
                  : "id-ID";
          recog.onresult = (ev) => {
            const parts: string[] = [];
            for (let i = 0; i < ev.results.length; i += 1) {
              const seg = ev.results[i]?.[0]?.transcript?.trim();
              if (seg) parts.push(seg);
            }
            if (parts.length > 0 && !finalized) {
              const text = parts.join(" ").trim();
              interimSpeechTextRef.current = text;
              setLiveTranscript(text);
            }
          };
          recog.onerror = () => {};
          recog.start();
          speechRecRef.current = recog;
        }
      } catch {
        // Ignore if Web Speech API is unavailable
      }

      // Real-time local Whisper streaming preview (works reliably in Electron even without Web Speech API)
      livePreviewTimer = setInterval(() => {
        if (
          finalized ||
          livePreviewInFlight ||
          !hasSpoken ||
          recordedChunks.length === 0 ||
          totalSamples - lastPreviewSamples < Math.floor(captureSampleRate * 0.35)
        ) {
          return;
        }
        livePreviewInFlight = true;
        const snapshotSamples = totalSamples;
        const maxPreviewSamples = captureSampleRate * 14;
        const previewChunks: Float32Array[] = [];
        let collected = 0;
        for (let i = recordedChunks.length - 1; i >= 0 && collected < maxPreviewSamples; i -= 1) {
          const c = recordedChunks[i];
          if (!c) continue;
          previewChunks.unshift(c);
          collected += c.length;
        }
        const previewRate = captureSampleRate;
        void (async () => {
          try {
            const wavBlob = encodeMonoWav16k(previewChunks, previewRate);
            const base64 = await blobToBase64(wavBlob);
            if (finalized) return;
            const personal = settingsRef.current;
            const res = await window.sapbot.voiceTranscribe({
              audioBase64: base64,
              mimeType: "audio/wav",
              language: personal?.spokenLanguage || "auto",
              model: personal?.dictationModel || "whisper-turbo",
              purpose: "command",
            });
            lastPreviewSamples = snapshotSamples;
            if (!finalized && res.ok && res.transcript.trim()) {
              setLiveTranscript(res.transcript.trim());
            }
          } catch {
            // Ignore transient live preview errors
          } finally {
            livePreviewInFlight = false;
          }
        })();
      }, 750);

      const finishRecording = async () => {
        if (finalized) return;
        finalized = true;
        if (livePreviewTimer) {
          clearInterval(livePreviewTimer);
          livePreviewTimer = null;
        }
        stopRecordingFnRef.current = null;
        const activeCapture = captureHandleRef.current;
        captureHandleRef.current = null;
        if (activeCapture) {
          await activeCapture.stop().catch(() => {});
        }
        if (speechRecRef.current) {
          try {
            speechRecRef.current.stop();
          } catch {
            // Ignore
          }
          speechRecRef.current = null;
        }
        for (const track of stream.getTracks()) track.stop();
        mediaStreamRef.current = null;
        setRmsLevel(0);
        recordingRef.current = false;
        setRecording(false);
        void window.sapbot.voiceHudSetListening(false).catch(() => {});

        const fallbackText = interimSpeechTextRef.current.trim();
        interimSpeechTextRef.current = "";
        if (recordedChunks.length === 0 && !fallbackText) return;
        if (!hasSpoken && maxPeakRms < 0.0035 && !fallbackText) {
          setErrorText(
            isIdRef.current
              ? 'Suara belum terdengar. Panggil "Hai Sap" atau klik mikrofon untuk mencoba lagi.'
              : 'No speech detected. Say "Hey Sap" or click the mic button to try again.',
          );
          return;
        }

        transcribingRef.current = true;
        setTranscribing(true);
        try {
          let finalText = "";
          let sttError: string | null = null;
          if (recordedChunks.length > 0) {
            const wavBlob = encodeMonoWav16k(recordedChunks, captureSampleRate);
            const base64 = await blobToBase64(wavBlob);
            const personal = settingsRef.current;
            const res = await window.sapbot.voiceTranscribe({
              audioBase64: base64,
              mimeType: "audio/wav",
              language: personal?.spokenLanguage || "auto",
              model: personal?.dictationModel || "whisper-turbo",
              purpose: "command",
            });
            if (res.ok && res.transcript.trim()) {
              finalText = res.transcript.trim();
            } else if (!res.ok && res.error) {
              sttError = res.error;
            }
          }
          if (!finalText && fallbackText) {
            finalText = fallbackText;
          }
          if (finalText) {
            const wakeCheck = matchWakePhraseClient(finalText, settingsRef.current?.voiceWakePhrases);
            if (wakeCheck.matched && !wakeCheck.commandText) {
              await dispatchVoiceCommand(finalText);
              return;
            }
            const cleanedCommand =
              wakeCheck.matched && wakeCheck.commandText ? wakeCheck.commandText : finalText;
            setLiveTranscript(cleanedCommand);
            pendingConfirmRef.current = cleanedCommand;
            setPendingConfirmCommand(cleanedCommand);
            if (confirmTimerRef.current) {
              clearTimeout(confirmTimerRef.current);
            }
            confirmTimerRef.current = setTimeout(() => {
              confirmTimerRef.current = null;
              if (pendingConfirmRef.current === cleanedCommand) {
                pendingConfirmRef.current = null;
                setPendingConfirmCommand(null);
                void dispatchVoiceCommand(cleanedCommand);
              }
            }, 1500);
          } else if (sttError) {
            setErrorText(sttError);
          } else {
            setErrorText(
              isIdRef.current
                ? "Suara belum terdengar jelas. Silakan klik tombol mikrofon atau ketik perintah Anda di bawah."
                : "Could not hear clear speech. Click the microphone button to speak again or type below.",
            );
          }
        } catch (err) {
          setErrorText(
            err instanceof Error
              ? err.message
              : isIdRef.current
                ? "Transkripsi suara gagal."
                : "Voice transcription failed.",
          );
        } finally {
          transcribingRef.current = false;
          setTranscribing(false);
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
          if (now - lastMeterUpdateAt >= 48) {
            lastMeterUpdateAt = now;
            setRmsLevel(Math.min(1, rms * 10));
          }
          const speechThreshold = Math.max(0.004, noiseFloor * 2.2);
          if (!hasSpoken && rms < speechThreshold * 0.75) {
            noiseFloor = noiseFloor * 0.92 + Math.min(rms, 0.012) * 0.08;
          }
          if (rms > speechThreshold) {
            speechFrames += 1;
            if (speechFrames >= 2) hasSpoken = true;
            lastVoiceAt = now;
          } else if (hasSpoken && rms > Math.max(0.003, noiseFloor * 1.4)) {
            lastVoiceAt = now;
          }
          if (hasSpoken && now - lastVoiceAt >= 1500 && now - startedAt >= 900) {
            void finishRecording();
          } else if (!hasSpoken && now - startedAt >= 10_000) {
            void finishRecording();
          } else if (totalSamples >= maxSamples) {
            void finishRecording();
          }
        },
      });

      captureHandleRef.current = capture;
      captureSampleRate = capture.sampleRate || 48_000;
      stopRecordingFnRef.current = () => {
        void finishRecording();
      };
      setRecording(true);
      void window.sapbot.voiceHudSetListening(true).catch(() => {});
    } catch (err) {
      if (livePreviewTimer) {
        clearInterval(livePreviewTimer);
        livePreviewTimer = null;
      }
      stopRecordingFnRef.current = null;
      const activeCapture = captureHandleRef.current;
      captureHandleRef.current = null;
      if (activeCapture) {
        await activeCapture.stop().catch(() => {});
      }
      if (speechRecRef.current) {
        try {
          speechRecRef.current.stop();
        } catch {
          // Ignore
        }
        speechRecRef.current = null;
      }
      if (acquiredStream) {
        for (const track of acquiredStream.getTracks()) track.stop();
      }
      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) track.stop();
        mediaStreamRef.current = null;
      }
      setRmsLevel(0);
      recordingRef.current = false;
      setRecording(false);
      void window.sapbot.voiceHudSetListening(false).catch(() => {});
      setErrorText(
        err instanceof Error
          ? err.message
          : isIdRef.current
            ? "Tidak dapat mengakses mikrofon."
            : "Could not access microphone.",
      );
    }
  }, [clearPendingConfirm, dispatchVoiceCommand, stopBargeIn]);
  startCommandRecordingRef.current = startCommandRecording;

  // Hands-free local PCM Ring-Buffer + Pre-Roll Wake Word detector ("Hai Sap" / "Oi Sap" / "Hey Sap")
  useEffect(() => {
    const wakeEnabled =
      Boolean(settings?.voiceAssistantEnabled !== false) &&
      Boolean(settings?.voiceWakeWordEnabled) &&
      !recording &&
      !transcribing &&
      !pendingConfirmCommand &&
      !thinking &&
      !speaking;
    if (!wakeEnabled) {
      wakeStopRef.current?.();
      wakeStopRef.current = null;
      setWakeMonitoring(false);
      void window.sapbot.voiceHudReportStandby({ active: false, error: null }).catch(() => {});
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let captureHandle: BandpassPcmCaptureHandle | null = null;

    const cleanupWakeMonitor = () => {
      cancelled = true;
      setWakeMonitoring(false);
      void window.sapbot.voiceHudReportStandby({ active: false, error: null }).catch(() => {});
      if (captureHandle) {
        const handle = captureHandle;
        captureHandle = null;
        void handle.stop().catch(() => {});
      }
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
        stream = null;
      }
    };
    wakeStopRef.current = cleanupWakeMonitor;

    const startWakeMonitor = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          stream = null;
          return;
        }

        let sampleRate = 48_000;
        let chunkBlockSamples = 128;
        let preRollMaxBlocks = Math.max(12, Math.ceil((0.5 * sampleRate) / chunkBlockSamples));
        const preRollRing: Float32Array[] = [];
        let burstChunks: Float32Array[] = [];
        let isCapturingBurst = false;
        let isProcessingWakeClip = false;
        let pendingBurst: { chunks: Float32Array[]; activeCount: number; peakVal: number } | null = null;
        let burstStartedAt = 0;
        let lastVoiceAt = 0;
        let noiseFloor = 0.0012;
        let consecutiveOnsetBlocks = 0;
        let activeSpeechBlocks = 0;
        let burstPeak = 0;

        const finalizeWakeBurst = async (
          chunksToSend: Float32Array[],
          activeCount: number,
          peakVal: number,
        ) => {
          if (cancelled || activeCount < 2 || peakVal < 0.0045) {
            return;
          }
          if (isProcessingWakeClip) {
            // Keep only the latest modulated burst so ambient spikes never drop a real wake call
            pendingBurst = { chunks: chunksToSend, activeCount, peakVal };
            return;
          }
          isProcessingWakeClip = true;
          try {
            const wavBlob = encodeMonoWav16k(chunksToSend, sampleRate);
            const base64 = await blobToBase64(wavBlob);
            const personal = settingsRef.current;
            const res = await window.sapbot.voiceTranscribe({
              audioBase64: base64,
              mimeType: "audio/wav",
              language: personal?.spokenLanguage || "auto",
              model: personal?.dictationModel || "whisper-turbo",
              purpose: "wake",
            });
            if (cancelled || !res.ok || !res.transcript.trim()) return;
            const matched = matchWakePhraseClient(res.transcript, personal?.voiceWakePhrases);
            if (matched.matched) {
              pendingBurst = null;
              cleanupWakeMonitor();
              setErrorText(null);
              setAnswerReasoning("");
              setToolBadges([]);
              hudVisibleRef.current = true;
              setHudVisible(true);
              const wakeEpoch = hudSessionEpochRef.current;
              await window.sapbot.voiceHudShow("wake-word");
              if (!hudVisibleRef.current || hudSessionEpochRef.current !== wakeEpoch) {
                return;
              }
              if (matched.commandText.length >= 2) {
                setLiveTranscript(matched.commandText);
                await dispatchVoiceCommand(matched.commandText);
              } else {
                const greetText = isIdRef.current
                  ? "Ya, halo! Ada yang bisa saya bantu?"
                  : "Yes, I'm here. How can I help?";
                setLiveTranscript(res.transcript);
                setAnswerContent(greetText);
                speakingRef.current = true;
                setSpeaking(true);
                try {
                  if (personal?.voiceAutoSpeak !== false) {
                    const greetRes = await speakWithSafeFallback(window.sapbot, greetText, {
                      language: isIdRef.current ? "id" : "en",
                      speechSpeed: personal?.speechSpeed,
                    });
                    if (!greetRes.ok && greetRes.error && greetRes.error !== "Speech cancelled.") {
                      setErrorText(greetRes.error);
                    }
                  }
                } catch (err) {
                  setErrorText(err instanceof Error ? err.message : "Failed to play voice greeting.");
                } finally {
                  speakingRef.current = false;
                  setSpeaking(false);
                }
                await new Promise((resolve) => setTimeout(resolve, 380));
                if (!hudVisibleRef.current || hudSessionEpochRef.current !== wakeEpoch) {
                  return;
                }
                await startCommandRecording();
              }
            }
          } catch {
            // Ignore background wake-word check errors
          } finally {
            isProcessingWakeClip = false;
            if (!cancelled && pendingBurst) {
              const next = pendingBurst;
              pendingBurst = null;
              void finalizeWakeBurst(next.chunks, next.activeCount, next.peakVal);
            }
          }
        };

        captureHandle = await createBandpassPcmCapture({
          stream,
          onChunk: (chunk, rms, rate) => {
            const nextRate = rate || sampleRate;
            const nextBlockSamples = Math.max(128, chunk.length || chunkBlockSamples);
            if (nextRate !== sampleRate || nextBlockSamples !== chunkBlockSamples) {
              sampleRate = nextRate;
              chunkBlockSamples = nextBlockSamples;
              preRollMaxBlocks = Math.max(12, Math.ceil((0.5 * sampleRate) / chunkBlockSamples));
            }
            if (
              cancelled ||
              recordingRef.current ||
              transcribingRef.current ||
              pendingConfirmRef.current ||
              thinkingRef.current ||
              speakingRef.current ||
              globalSpeakingRef.current ||
              Date.now() < speakingCooldownUntilRef.current
            ) {
              burstChunks = [];
              isCapturingBurst = false;
              consecutiveOnsetBlocks = 0;
              activeSpeechBlocks = 0;
              burstPeak = 0;
              return;
            }

            let blockPeak = 0;
            for (let i = 0; i < chunk.length; i += 1) {
              const abs = Math.abs(chunk[i] ?? 0);
              if (abs > blockPeak) blockPeak = abs;
            }
            preRollRing.push(chunk);
            if (preRollRing.length > preRollMaxBlocks) {
              preRollRing.shift();
            }

            const now = Date.now();
            const triggerThreshold = Math.max(0.0022, noiseFloor * 2.2);

            if (!isCapturingBurst) {
              if (rms > triggerThreshold) {
                consecutiveOnsetBlocks += 1;
                if (consecutiveOnsetBlocks >= 2) {
                  isCapturingBurst = true;
                  burstStartedAt = now;
                  lastVoiceAt = now;
                  activeSpeechBlocks = consecutiveOnsetBlocks;
                  burstPeak = blockPeak;
                  burstChunks = [...preRollRing];
                  consecutiveOnsetBlocks = 0;
                }
              } else {
                consecutiveOnsetBlocks = 0;
                noiseFloor = noiseFloor * 0.94 + Math.min(rms, 0.01) * 0.06;
              }
            } else {
              burstChunks.push(chunk);
              if (blockPeak > burstPeak) burstPeak = blockPeak;
              if (rms > triggerThreshold) {
                activeSpeechBlocks += 1;
                lastVoiceAt = now;
              } else if (rms > Math.max(0.0018, noiseFloor * 1.4)) {
                lastVoiceAt = now;
              }
              if (now - lastVoiceAt >= 650 || now - burstStartedAt >= 4500) {
                const captured = burstChunks;
                const activeCount = activeSpeechBlocks;
                const peakVal = burstPeak;
                burstChunks = [];
                isCapturingBurst = false;
                activeSpeechBlocks = 0;
                burstPeak = 0;
                void finalizeWakeBurst(captured, activeCount, peakVal);
              }
            }
          },
        });

        if (cancelled) {
          cleanupWakeMonitor();
          return;
        }
        sampleRate = captureHandle.sampleRate || 48_000;
        preRollMaxBlocks = Math.max(12, Math.ceil((0.5 * sampleRate) / chunkBlockSamples));
        setWakeMonitoring(true);
        void window.sapbot.voiceHudReportStandby({ active: true, error: null }).catch(() => {});
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : isIdRef.current
              ? "Mikrofon Standby tidak dapat diakses."
              : "Standby microphone unavailable.";
        setWakeMonitoring(false);
        void window.sapbot.voiceHudReportStandby({ active: false, error: msg }).catch(() => {});
        if (hudVisibleRef.current) {
          setErrorText(msg);
        }
      }
    };

    void startWakeMonitor();

    return () => {
      cleanupWakeMonitor();
      if (wakeStopRef.current === cleanupWakeMonitor) {
        wakeStopRef.current = null;
      }
    };
  }, [
    dispatchVoiceCommand,
    pendingConfirmCommand,
    recording,
    settings?.voiceAssistantEnabled,
    settings?.voiceWakeWordEnabled,
    speaking,
    startCommandRecording,
    thinking,
    transcribing,
  ]);

  useEffect(() => {
    void refreshState({ force: true });
    const offRemoteState = window.sapbot.remote?.onConnectionState((connState) => {
      const connKey = `${connState.activeServerId}:${connState.status}:${connState.activeUrl ?? ""}`;
      if (connKey === lastRemoteConnKeyRef.current) {
        return;
      }
      lastRemoteConnKeyRef.current = connKey;
      if (connState.status === "connected" || connState.status === "local") {
        void refreshState({ force: true });
      }
    });
    const offVoiceSpeaking = window.sapbot.onVoiceSpeakingChanged(({ speaking: active }) => {
      globalSpeakingRef.current = active;
      if (!active) {
        speakingCooldownUntilRef.current = Date.now() + 350;
      }
    });
    const offSettingsSync = window.sapbot.onVoiceHudSettingsSync((payload) => {
      const current = settingsRef.current;
      if (
        current &&
        (current.voiceAssistantEnabled !== false) === payload.voiceAssistantEnabled &&
        Boolean(current.voiceWakeWordEnabled) === payload.voiceWakeWordEnabled
      ) {
        return;
      }
      void refreshState({ force: true });
    });
    const offTrigger = window.sapbot.onVoiceHudTrigger((payload) => {
      hudVisibleRef.current = payload.open;
      setHudVisible(payload.open);
      const syncPromise = refreshState({ force: payload.open });
      if (payload.open) {
        setTextInputOpen(false);
        setInputDraft("");
      }
      if (
        payload.open &&
        (payload.trigger === "shortcut" || payload.trigger === "tray" || payload.trigger === "ui")
      ) {
        const now = Date.now();
        if (now - lastTriggerAtRef.current < 400) {
          return;
        }
        lastTriggerAtRef.current = now;
        void (async () => {
          if (!settingsRef.current) {
            await syncPromise;
          }
          await startCommandRecording();
        })();
      } else if (!payload.open) {
        resetHudOnHide();
      }
    });

    const offStream = window.sapbot.onStreamEvent((event) => {
      if (event.type === "interaction.requested") {
        setPendingInteractions((prev) => [
          ...prev.filter((item) => item.id !== event.interaction.id),
          event.interaction,
        ]);
        return;
      }
      if (event.type === "interaction.resolved") {
        setPendingInteractions((prev) => prev.filter((item) => item.id !== event.interactionId));
        return;
      }
      if (event.type === "agent.upserted" || event.type === "agent.deleted") {
        const id = event.type === "agent.deleted" ? event.agentId : event.agent.id;
        const agent = event.type === "agent.deleted" ? null : event.agent;
        if (refreshInFlightRef.current) agentChanges.current.set(id, agent);
        const list = new Map(agentsRef.current.map((current) => [current.id, current]));
        if (agent) list.set(id, agent);
        else list.delete(id);
        agentsRef.current = [...list.values()];
        setAgents(agentsRef.current);
        return;
      }
      if (event.type === "message.created") {
        if (event.voiceTurn === false) {
          return;
        }
        const targetId = activeCoordinatorIdRef.current;
        const matchedIdx = event.replyToMessageId
          ? voiceTurnsRef.current.findIndex((t) => t.userMessageId === event.replyToMessageId)
          : voiceTurnsRef.current.findIndex((t) => t.status === "thinking" && t.assistantMessageId === null);
        if (
          targetId &&
          event.message.agentId === targetId &&
          event.message.role === "assistant" &&
          (matchedIdx !== -1 || (!event.replyToMessageId && thinkingRef.current))
        ) {
          activeMessageIdRef.current = event.message.id;
          setActiveMessageId(event.message.id);
          streamingRawContentRef.current = "";
          streamingReasoningRef.current = "";
          setAnswerContent("");
          setAnswerReasoning("");
          setToolBadges([]);
          if (matchedIdx !== -1) {
            const updated = [...voiceTurnsRef.current];
            const targetTurn = updated[matchedIdx];
            if (targetTurn) {
              updated[matchedIdx] = {
                ...targetTurn,
                assistantMessageId: event.message.id,
              };
              voiceTurnsRef.current = updated;
              setVoiceTurns(updated);
            }
          }
        }
        return;
      }
      if (event.type === "message.delta") {
        const targetId = activeCoordinatorIdRef.current;
        if (targetId && event.agentId === targetId) {
          const isHudVoiceTurn =
            voiceTurnsRef.current.some(
              (t) =>
                t.assistantMessageId === event.messageId ||
                (t.status === "thinking" && t.assistantMessageId === null),
            ) || thinkingRef.current;
          if (!isHudVoiceTurn) {
            return;
          }
          if (activeMessageIdRef.current !== event.messageId) {
            activeMessageIdRef.current = event.messageId;
            setActiveMessageId(event.messageId);
            streamingRawContentRef.current = "";
            streamingReasoningRef.current = "";
          }
          if (event.resetText) {
            streamingRawContentRef.current = "";
            setAnswerContent("");
          }
          if (event.textDelta) {
            streamingRawContentRef.current += event.textDelta;
            const { displayMarkdown } = extractSpokenAndDisplay(streamingRawContentRef.current);
            setAnswerContent(displayMarkdown);
          }
          if (event.reasoningDelta) {
            streamingReasoningRef.current += event.reasoningDelta;
            setAnswerReasoning(streamingReasoningRef.current);
          }
          let nextBadge: string | null = null;
          if (event.toolCall) {
            const badge = formatToolProgressBadge(event.toolCall, isIdRef.current);
            nextBadge = badge;
            setToolBadges((prev) => (prev.includes(badge) ? prev : [...prev, badge]));
          }

          let turnIdx = voiceTurnsRef.current.findIndex((t) => t.assistantMessageId === event.messageId);
          if (turnIdx === -1) {
            turnIdx = voiceTurnsRef.current.findIndex(
              (t) => t.status === "thinking" && t.assistantMessageId === null,
            );
          }
          if (turnIdx !== -1) {
            const updated = [...voiceTurnsRef.current];
            const currentTurn = updated[turnIdx];
            if (currentTurn) {
              const nextRaw = (event.resetText ? "" : currentTurn.rawContent) + (event.textDelta ?? "");
              const { displayMarkdown } = extractSpokenAndDisplay(nextRaw);
              const nextReasoning = currentTurn.answerReasoning + (event.reasoningDelta ?? "");
              const nextBadges =
                nextBadge && !currentTurn.toolBadges.includes(nextBadge)
                  ? [...currentTurn.toolBadges, nextBadge]
                  : currentTurn.toolBadges;
              updated[turnIdx] = {
                ...currentTurn,
                assistantMessageId: event.messageId,
                rawContent: nextRaw,
                answerContent: displayMarkdown,
                answerReasoning: nextReasoning,
                toolBadges: nextBadges,
              };
              voiceTurnsRef.current = updated;
              setVoiceTurns(updated);
            }
          }
        }
        return;
      }
      if (event.type === "message.completed") {
        if (event.voiceTurn === false) {
          return;
        }
        const targetId = activeCoordinatorIdRef.current;
        const hasMatchingTurn = voiceTurnsRef.current.some(
          (t) =>
            t.assistantMessageId === event.message.id ||
            (t.status === "thinking" && t.assistantMessageId === null),
        );
        if (
          targetId &&
          event.message.agentId === targetId &&
          event.message.role === "assistant" &&
          (hasMatchingTurn || (thinkingRef.current && voiceTurnsRef.current.length === 0))
        ) {
          const isErrorMsg = event.message.status === "error";
          const isInterruptedMsg = event.message.status === "interrupted";
          const { spokenText, displayMarkdown } = extractSpokenAndDisplay(event.message.content);
          const completedBadges = event.message.toolCalls.map((tc) =>
            formatToolProgressBadge(tc, isIdRef.current),
          );

          let turnIdx = voiceTurnsRef.current.findIndex((t) => t.assistantMessageId === event.message.id);
          if (turnIdx === -1) {
            turnIdx = voiceTurnsRef.current.findIndex(
              (t) => t.status === "thinking" && t.assistantMessageId === null,
            );
          }
          if (turnIdx !== -1) {
            const updated = [...voiceTurnsRef.current];
            const currentTurn = updated[turnIdx];
            if (currentTurn) {
              updated[turnIdx] = {
                ...currentTurn,
                assistantMessageId: event.message.id,
                rawContent: event.message.content,
                answerContent: isErrorMsg ? "" : displayMarkdown,
                answerReasoning: event.message.reasoning ?? currentTurn.answerReasoning,
                toolBadges: completedBadges,
                status: isErrorMsg ? "error" : "completed",
                errorText: isErrorMsg ? displayMarkdown || event.message.content : null,
              };
              voiceTurnsRef.current = updated;
              setVoiceTurns(updated);
            }
          }

          const hasMoreThinking = voiceTurnsRef.current.some((t) => t.status === "thinking");
          thinkingRef.current = hasMoreThinking;
          setThinking(hasMoreThinking);
          activeMessageIdRef.current = null;
          setActiveMessageId(null);

          if (isErrorMsg || isInterruptedMsg) {
            if (isErrorMsg) {
              setErrorText(displayMarkdown || event.message.content);
            }
            return;
          }

          setAnswerContent(displayMarkdown);
          setAnswerReasoning(event.message.reasoning ?? "");
          setToolBadges(completedBadges);

          // Deduplicate TTS playback per assistant message ID
          if (spokenMessageIdsRef.current.has(event.message.id)) {
            return;
          }
          spokenMessageIdsRef.current.add(event.message.id);

          if (turnIdx !== -1 && settingsRef.current?.voiceAutoSpeak !== false && spokenText.trim()) {
            speakingRef.current = true;
            setSpeaking(true);
            void (async () => {
              try {
                const res = await speakWithSafeFallback(window.sapbot, event.message.content, {
                  language: isIdRef.current ? "id" : "en",
                  speechSpeed: settingsRef.current?.speechSpeed,
                });
                if (!res.ok && res.error && res.error !== "Speech cancelled.") {
                  setErrorText(res.error);
                }
              } catch (err) {
                setErrorText(
                  err instanceof Error
                    ? err.message
                    : isIdRef.current
                      ? "Gagal membacakan balasan suara."
                      : "Failed to speak reply aloud.",
                );
              } finally {
                speakingRef.current = false;
                setSpeaking(false);
              }
            })();
          }
        }
        return;
      }
      if (event.type === "turn.error") {
        const targetId = activeCoordinatorIdRef.current;
        if (targetId && event.agentId === targetId && thinkingRef.current) {
          const turnIdx = voiceTurnsRef.current.findIndex((t) => t.status === "thinking");
          if (turnIdx !== -1) {
            const updated = [...voiceTurnsRef.current];
            const currentTurn = updated[turnIdx];
            if (currentTurn) {
              updated[turnIdx] = {
                ...currentTurn,
                status: "error",
                errorText: event.error,
              };
              voiceTurnsRef.current = updated;
              setVoiceTurns(updated);
            }
          }
          const hasMoreThinking = voiceTurnsRef.current.some((t) => t.status === "thinking");
          thinkingRef.current = hasMoreThinking;
          setThinking(hasMoreThinking);
          activeMessageIdRef.current = null;
          setActiveMessageId(null);
          setErrorText(event.error);
        }
      }
    });

    const onKeyDown = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        resetHudOnHide();
        void window.sapbot.voiceHudHide();
        return;
      }
      if (ev.key === "Enter" && pendingConfirmRef.current && !textInputOpenRef.current) {
        const tag = (ev.target as HTMLElement | null)?.tagName?.toLowerCase();
        if (tag !== "input" && tag !== "textarea") {
          ev.preventDefault();
          void dispatchVoiceCommandRef.current?.(pendingConfirmRef.current);
          return;
        }
      }
      if (ev.code === "Space" && speakingRef.current) {
        const tag = (ev.target as HTMLElement | null)?.tagName?.toLowerCase();
        if (tag !== "input" && tag !== "textarea") {
          ev.preventDefault();
          void stopBargeIn().then(() => startCommandRecording());
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      offRemoteState?.();
      offTrigger();
      offSettingsSync();
      offVoiceSpeaking();
      offStream();
      window.removeEventListener("keydown", onKeyDown);
      clearPendingConfirm();
      stopActiveRecording();
    };
  }, [
    clearPendingConfirm,
    refreshState,
    resetHudOnHide,
    startCommandRecording,
    stopActiveRecording,
    stopBargeIn,
  ]);

  const statusLabel = recording
    ? isId
      ? "Mendengarkan... Bicaralah dengan santai (ID / EN)"
      : "Listening... Speak naturally (ID / EN)"
    : transcribing
      ? isId
        ? "Mentranskripsi ucapan..."
        : "Transcribing speech..."
      : pendingConfirmCommand
        ? isId
          ? "Memeriksa teks (otomatis terkirim 1,5 dtk)"
          : "Reviewing transcript (auto-sending in 1.5s)"
        : thinking
          ? toolBadges[toolBadges.length - 1] ||
            (isId ? "Sedang berpikir & menganalisis..." : "Thinking & analyzing...")
          : speaking
            ? isId
              ? "Membacakan jawaban..."
              : "Speaking reply..."
            : wakeMonitoring
              ? isId
                ? 'Siap · Ucapkan "Hai Sap" atau tekan tombol mikrofon'
                : 'Ready · Say "Hey Sap" or click the mic button'
              : isId
                ? "Siap menerima perintah suara atau teks"
                : "Ready for voice or text command";

  const spectralState: SpectralVoiceState =
    recording || transcribing ? "listening" : thinking ? "thinking" : speaking ? "speaking" : "standby";
  const spectralLevel = recording ? Math.min(1.4, Math.max(0.18, rmsLevel * 4.8)) : speaking ? 0.85 : 0;

  const lastTurn = voiceTurns.length > 0 ? voiceTurns[voiceTurns.length - 1] : null;
  const displayedAnswer = answerContent || lastTurn?.answerContent || "";
  const displayedPrompt = liveTranscript || lastTurn?.userPrompt || "";

  return (
    <div className="h-screen w-screen bg-transparent select-none">
      <motion.div
        data-theme="dark"
        initial={{ opacity: 0, y: -10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: SAPBOT_FAST_SPRING }}
        className="sapbot-root sapbot-always-dark flex h-full w-full flex-col overflow-hidden rounded-[24px] border border-white/15 bg-[#030408] text-[#F5F7FA]"
      >
        {/* Zone 1: Minimal Draggable Header (Zero Divider Clutter, Matching K2 · 07A) */}
        <div
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
          className="flex shrink-0 items-center justify-between gap-2 px-6 pt-4 pb-2"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {coordinatorAgent ? (
              <div className="h-7 w-7 shrink-0 overflow-hidden rounded-full">
                <BotAvatar
                  accent={coordinatorAgent.accent}
                  shape={coordinatorAgent.avatarShape}
                  color={coordinatorAgent.chatColor}
                  size={28}
                  running={thinking || speaking}
                />
              </div>
            ) : null}
            <span className="truncate text-[13.5px] font-semibold tracking-tight text-[#E8EDF5]">
              {coordinatorAgent ? `${coordinatorAgent.name} · Main Agent` : "Kira · Main Agent"}
            </span>
          </div>

          <div
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
            className="flex shrink-0 items-center gap-2"
          >
            <button
              type="button"
              aria-pressed={
                settings?.voiceAssistantEnabled !== false && Boolean(settings?.voiceWakeWordEnabled)
              }
              onClick={() => {
                const nextWake = !(
                  settings?.voiceAssistantEnabled !== false && settings?.voiceWakeWordEnabled
                );
                void window.sapbot
                  .updatePersonalSettings({
                    voiceAssistantEnabled: true,
                    voiceWakeWordEnabled: nextWake,
                  })
                  .then((updated) => {
                    settingsRef.current = updated;
                    setSettings(updated);
                  });
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0D1018] px-2.5 py-1 text-[11px] font-medium text-[#D2DAE8] transition hover:border-white/25 focus-visible:outline-2 focus-visible:outline-[#3b82f6]"
              title={
                isId
                  ? 'Aktifkan/Matikan Standby Panggilan Suara "Hai Sap" tanpa sentuh'
                  : 'Toggle Hands-Free "Hai Sap" Wake Word Standby'
              }
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  recording
                    ? "animate-pulse bg-[#00E5FF]"
                    : thinking
                      ? "animate-pulse bg-[#FFD84D]"
                      : speaking ||
                          (settings?.voiceAssistantEnabled !== false && settings?.voiceWakeWordEnabled)
                        ? "animate-pulse bg-[#2CE58B]"
                        : "bg-zinc-600"
                }`}
              />
              <span>
                {recording
                  ? isId
                    ? "Mendengarkan · ID/EN Auto"
                    : "Listening · Auto"
                  : transcribing
                    ? isId
                      ? "Memproses Suara..."
                      : "Transcribing..."
                    : thinking
                      ? isId
                        ? "Memproses..."
                        : "Thinking..."
                      : speaking
                        ? isId
                          ? "Menjawab · Audio Aktif"
                          : "Speaking · Live"
                        : settings?.voiceAssistantEnabled !== false && settings?.voiceWakeWordEnabled
                          ? "Standby · ON"
                          : `Standby · ${formatVoiceShortcutLabel(settings?.voiceShortcut, isId ? "id" : "en")}`}
              </span>
            </button>

            {coordinatorAgent ? (
              <button
                type="button"
                aria-label={isId ? "Buka di Jendela Utama SapBot" : "Open in SapBot Main Window"}
                onClick={() => {
                  resetHudOnHide();
                  void window.sapbot.focusMainWindow(coordinatorAgent.id);
                  void window.sapbot.voiceHudHide();
                }}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-[#0D1018] text-[#8A93A6] hover:border-white/20 hover:text-white focus-visible:outline-2 focus-visible:outline-[#3b82f6]"
                title={isId ? "Buka di Jendela Utama SapBot" : "Open in SapBot Main Window"}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            ) : null}

            <button
              type="button"
              aria-label={isId ? "Tutup Voice HUD" : "Close Voice HUD"}
              onClick={() => {
                resetHudOnHide();
                void window.sapbot.voiceHudHide();
              }}
              className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-[#0D1018] text-[#8A93A6] hover:border-white/20 hover:text-white focus-visible:outline-2 focus-visible:outline-[#3b82f6]"
              title={isId ? "Tutup (Esc)" : "Close (Esc)"}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Zone 2: Clean Editorial Copy Zone (Zero Inner Card Clutter or Wave Overlap) */}
        <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto px-6 pt-3 pb-3 select-text">
          {recording || transcribing ? (
            <div className="space-y-2 py-1">
              <p className="text-[17.5px] leading-[1.35] font-semibold text-[#F8FAFC]">
                {liveTranscript
                  ? `“${liveTranscript}”`
                  : transcribing
                    ? isId
                      ? "Memproses rekaman suara Anda..."
                      : "Transcribing your voice recording..."
                    : isId
                      ? "Mendengarkan perintah suara Anda..."
                      : "Listening to your voice command..."}
              </p>
              <p className="text-xs text-[#848E9F]">
                {transcribing
                  ? isId
                    ? "Mengubah ucapan menjadi teks..."
                    : "Converting speech to text..."
                  : isId
                    ? "Deteksi bahasa otomatis · Whisper Live aktif"
                    : "Auto language detection · Whisper Live active"}
              </p>
            </div>
          ) : pendingConfirmCommand ? (
            <div className="space-y-2 py-1">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-cyan-200">
                <Check className="h-3 w-3" />
                <span>
                  {isId
                    ? "Memeriksa teks (kirim otomatis 1,5 dtk · klik Edit jika salah)"
                    : "Reviewing transcript (auto-sending in 1.5s · click Edit to fix)"}
                </span>
              </div>
              <p className="text-[17.5px] leading-[1.35] font-semibold text-[#F8FAFC]">
                “{pendingConfirmCommand}”
              </p>
            </div>
          ) : thinking ? (
            <div className="space-y-2.5 py-1">
              <div className="flex items-center gap-2.5 text-[13.5px] font-medium text-[#E2E8F4]">
                <Check className="h-3.5 w-3.5 shrink-0 text-[#2CE58B]" />
                <span className="truncate">
                  {displayedPrompt
                    ? isId
                      ? `1. Perintah: “${displayedPrompt}”`
                      : `1. Command: “${displayedPrompt}”`
                    : isId
                      ? `1. Perintah diterima · ${coordinatorAgent?.name ?? "Kira"}`
                      : `1. Voice command received · ${coordinatorAgent?.name ?? "Kira"}`}
                </span>
              </div>
              <div className="flex items-center gap-2.5 text-[13.5px] font-medium text-[#E2E8F4]">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#00E5FF]" />
                <span className="truncate">
                  {toolBadges.length > 0
                    ? `2. ${toolBadges[toolBadges.length - 1]}`
                    : isId
                      ? "2. Menganalisis konteks & menyiapkan eksekusi..."
                      : "2. Analyzing context & executing task..."}
                </span>
              </div>
              <div className="flex items-center gap-2.5 text-[13.5px] font-medium text-[#6B7285]">
                <Circle className="h-3 w-3 shrink-0" />
                <span>{isId ? "3. Menyusun ringkasan suara" : "3. Preparing spoken summary"}</span>
              </div>
            </div>
          ) : displayedAnswer ? (
            <div className="space-y-2 py-1">
              {errorText ? (
                <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
                  {errorText}
                </div>
              ) : null}
              {displayedPrompt ? (
                <p className="truncate text-xs font-medium text-[#768096]">“{displayedPrompt}”</p>
              ) : null}
              <div className="text-[13.5px] leading-relaxed text-[#F8FAFC]">
                <MarkdownBody content={displayedAnswer} />
              </div>
            </div>
          ) : errorText ? (
            <div className="space-y-1.5 py-1">
              <div className="text-sm font-semibold text-rose-300">
                {isId ? "Gagal memproses suara" : "Voice error"}
              </div>
              <p className="text-xs leading-relaxed text-rose-200/80">{errorText}</p>
            </div>
          ) : (
            <div className="space-y-2 py-2">
              <div className="text-[17.5px] leading-[1.35] font-semibold tracking-tight text-[#F8FAFC]">
                {isId ? "Siap mendengarkan perintah suara." : "Ready to listen to your command."}
              </div>
              <p className="text-[12.5px] text-[#848E9F]">{statusLabel}</p>
            </div>
          )}

          {coordinatorPendingInteractions.length > 0 ? (
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-300">
                <span>
                  {isId
                    ? `Butuh Persetujuan / Koneksi Anda (${coordinatorPendingInteractions.length})`
                    : `Action Required (${coordinatorPendingInteractions.length})`}
                </span>
                {coordinatorAgent ? (
                  <button
                    type="button"
                    onClick={() => {
                      resetHudOnHide();
                      void window.sapbot.focusMainWindow(coordinatorAgent.id);
                      void window.sapbot.voiceHudHide();
                    }}
                    className="rounded-full border border-amber-400/35 bg-amber-500/10 px-2.5 py-0.5 text-[10.5px] text-amber-200 hover:bg-amber-500/20"
                  >
                    {isId ? "Buka di Chat Utama" : "Open in Main Chat"}
                  </button>
                ) : null}
              </div>
              <InteractionCards
                interactions={coordinatorPendingInteractions}
                onResolved={(interactionId) =>
                  setPendingInteractions((prev) => prev.filter((item) => item.id !== interactionId))
                }
              />
            </div>
          ) : null}
        </div>

        {/* Zone 3: Pure Dedicated Three.js 3D Spectral Horizon Runway */}
        <div className="shrink-0 bg-[#030408]">
          <SpectralHorizonCanvas
            state={spectralState}
            level={spectralLevel}
            height={128}
            horizon={0.46}
            bgColor="#030408"
            ariaLabel={statusLabel}
            onClick={() => {
              if (transcribing) return;
              if (speaking) {
                void stopBargeIn().then(() => startCommandRecording());
                return;
              }
              if (recording) {
                stopActiveRecording();
              } else {
                void startCommandRecording();
              }
            }}
          />
        </div>

        {/* Zone 4: Clean Footer Action Bar (Strictly Below Reflection, Matching K2 · 07A) */}
        <div className="shrink-0 bg-[#030408] px-6 pt-2 pb-4 space-y-2.5">
          {textInputOpen ? (
            <form
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!inputDraft.trim()) return;
                void dispatchVoiceCommand(inputDraft);
                setTextInputOpen(false);
              }}
              className="flex items-center gap-2"
            >
              <input
                ref={textInputElRef}
                type="text"
                value={inputDraft}
                onChange={(ev) => setInputDraft(ev.target.value)}
                aria-label={isId ? "Ketik perintah suara" : "Type voice command"}
                placeholder={isId ? "Ketik perintah ke Hai Sap..." : "Type a command to Hai Sap..."}
                className="min-w-0 flex-1 rounded-full border border-white/15 bg-[#0D1018] px-3.5 py-1.5 text-xs text-[#F5F7FA] placeholder:text-zinc-500 focus:border-cyan-400/50 focus-visible:outline-2 focus-visible:outline-[#3b82f6] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!inputDraft.trim()}
                className="shrink-0 rounded-full bg-[#F5F7FA] px-3.5 py-1.5 text-xs font-semibold text-[#05060A] disabled:opacity-40"
              >
                {isId ? "Kirim" : "Send"}
              </button>
              <button
                type="button"
                onClick={() => setTextInputOpen(false)}
                className="shrink-0 rounded-full border border-white/15 bg-[#0E1018] px-3 py-1.5 text-xs font-medium text-[#C9D2E3]"
              >
                {isId ? "Tutup" : "Close"}
              </button>
            </form>
          ) : pendingConfirmCommand && !recording && !transcribing ? (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11px] font-medium text-[#646E82]">{activeThinkerBadge}</span>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const draft = pendingConfirmCommand;
                    clearPendingConfirm();
                    setInputDraft(draft);
                    setTextInputOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#0E1018] px-3 py-1.5 text-xs font-medium text-[#C9D2E3] transition hover:border-white/30"
                >
                  <Pencil className="h-3 w-3" />
                  <span>{isId ? "Edit" : "Edit"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearPendingConfirm();
                    void startCommandRecording();
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#0E1018] px-3 py-1.5 text-xs font-medium text-[#C9D2E3] transition hover:border-white/30"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{isId ? "Ulangi" : "Retry"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearPendingConfirm();
                    setLiveTranscript("");
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#0E1018] px-3 py-1.5 text-xs font-medium text-[#C9D2E3] transition hover:border-rose-400/40 hover:text-rose-200"
                >
                  <X className="h-3 w-3" />
                  <span>{isId ? "Batal" : "Cancel"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void dispatchVoiceCommand(pendingConfirmCommand)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F7FA] px-3.5 py-1.5 text-xs font-semibold text-[#05060A] transition hover:bg-white"
                >
                  <Send className="h-3 w-3" />
                  <span>{isId ? "Kirim" : "Send"}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-[11px] font-medium text-[#646E82]">{activeThinkerBadge}</span>

              <div className="flex shrink-0 items-center gap-2">
                {speaking ? (
                  <button
                    type="button"
                    onClick={() => void stopBargeIn()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#0E1018] px-3.5 py-1.5 text-xs font-medium text-[#C9D2E3] hover:border-white/30"
                  >
                    <VolumeX className="h-3.5 w-3.5" />
                    <span>{isId ? "Hentikan Suara" : "Stop Voice"}</span>
                  </button>
                ) : thinking && coordinatorAgent ? (
                  <button
                    type="button"
                    onClick={() => {
                      void window.sapbot.abortAgent(coordinatorAgent.id);
                      thinkingRef.current = false;
                      setThinking(false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#0E1018] px-3.5 py-1.5 text-xs font-medium text-[#C9D2E3] hover:border-white/30"
                  >
                    <span>{isId ? "Hentikan" : "Stop"}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setTextInputOpen(true)}
                    className="rounded-full border border-white/15 bg-[#0E1018] px-3.5 py-1.5 text-xs font-medium text-[#C9D2E3] transition hover:border-white/30"
                  >
                    {isId ? "Mode Ketik" : "Type Mode"}
                  </button>
                )}

                <button
                  type="button"
                  disabled={transcribing}
                  onClick={() => {
                    if (recording) {
                      stopActiveRecording();
                    } else {
                      void startCommandRecording();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#F5F7FA] px-4 py-1.5 text-xs font-semibold text-[#05060A] transition hover:bg-white disabled:opacity-50"
                >
                  {transcribing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{isId ? "Memproses..." : "Processing..."}</span>
                    </>
                  ) : recording ? (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      <span>{isId ? "Kirim Sekarang" : "Send Now"}</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      <span>{isId ? "Mulai Bicara" : "Start Speaking"}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}

export function HudOverlayViews({ surface }: { surface: HudSurfaceKind }) {
  const [highlight, setHighlight] = useState<CuaHighlight | null>(null);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    document.body.style.overflow = "hidden";
    const rootEl = document.getElementById("root");
    if (rootEl) {
      rootEl.style.background = "transparent";
    }

    if (surface !== "cua-overlay") {
      return;
    }

    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    let highlightSeq = 0;
    const unsubscribe = window.sapbot.onStreamEvent((event) => {
      if (event.type === "cua.highlight") {
        highlightSeq += 1;
        setHighlight({
          id: highlightSeq,
          x: event.x,
          y: event.y,
          action: event.action,
          label: event.label,
        });
        if (clearTimer) clearTimeout(clearTimer);
        clearTimer = setTimeout(() => {
          setHighlight(null);
        }, 1800);
      }
    });
    return () => {
      if (clearTimer) clearTimeout(clearTimer);
      unsubscribe();
    };
  }, [surface]);

  if (surface === "voice-hud") {
    return <VoiceSpotlightHud />;
  }
  if (surface === "spotlight") {
    return <QuickSpotlightHud />;
  }
  if (surface === "status-pill") {
    return <NonFocusStatusPillHud />;
  }

  const maxLeft = typeof window !== "undefined" ? Math.max(0, window.innerWidth - 44) : 4000;
  const maxTop = typeof window !== "undefined" ? Math.max(0, window.innerHeight - 44) : 4000;
  const flipLabelLeft = Boolean(
    highlight && typeof window !== "undefined" && highlight.x > window.innerWidth - 180,
  );

  return (
    <div className="pointer-events-none relative h-screen w-screen overflow-hidden bg-transparent select-none">
      <AnimatePresence>
        {highlight ? (
          <motion.div
            key={highlight.id}
            initial={{ opacity: 0, scale: 0.84 }}
            animate={{ opacity: 1, scale: 1, transition: SAPBOT_FAST_SPRING }}
            exit={{ opacity: 0, scale: 0.9, transition: SAPBOT_EXIT_TRANSITION }}
            style={{
              left: Math.max(0, Math.min(highlight.x - 22, maxLeft)),
              top: Math.max(0, Math.min(highlight.y - 22, maxTop)),
            }}
            className={`absolute flex items-center gap-2 ${flipLabelLeft ? "flex-row-reverse" : ""}`}
          >
            <div className="h-11 w-11 motion-safe:animate-ping rounded-full border-2 border-emerald-400 bg-emerald-400/20" />
            <span className="rounded-lg border border-emerald-500/60 bg-[#05060A]/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 shadow-lg">
              {highlight.action} ({highlight.x}, {highlight.y})
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
