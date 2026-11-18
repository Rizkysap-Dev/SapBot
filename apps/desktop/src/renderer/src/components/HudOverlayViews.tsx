import type { Agent, PersonalSettings, ProviderAvailability } from "@sapbot/contracts";
import {
  ArrowUpRight,
  Bot,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MarkdownBody } from "./MarkdownBody.js";
import { SAPBOT_EXIT_TRANSITION, SAPBOT_FAST_SPRING } from "./MotionPrimitives.js";

interface CuaHighlight {
  x: number;
  y: number;
  action: string;
  label?: string;
}

export type HudSurfaceKind = "cua-overlay" | "voice-hud";

function extractSpokenAndDisplay(rawContent: string): {
  spokenText: string;
  displayMarkdown: string;
} {
  const raw = rawContent ?? "";
  const match = raw.match(/<spoken>([\s\S]*?)<\/spoken>/i);
  if (match?.[1]) {
    const spokenText = match[1].replace(/\s+/g, " ").trim();
    const displayMarkdown = raw.replace(/<spoken>[\s\S]*?<\/spoken>/gi, "").trim();
    return {
      spokenText: spokenText || displayMarkdown,
      displayMarkdown: displayMarkdown || spokenText,
    };
  }
  const cleanDisplay = raw.replace(/<\/?spoken>/gi, "").trim();
  return {
    spokenText: cleanDisplay,
    displayMarkdown: cleanDisplay,
  };
}

function matchWakePhraseClient(
  transcript: string,
  customPhrases?: string[],
): { matched: boolean; wakePhrase: string | null; commandText: string } {
  const raw = transcript.trim();
  if (!raw) return { matched: false, wakePhrase: null, commandText: "" };
  const phrases = (
    customPhrases && customPhrases.length > 0
      ? customPhrases
      : ["hai sap", "hey sap", "halo sap", "hi sap", "hei sap", "oke sap"]
  )
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length);
  const normalized = raw
    .toLowerCase()
    .replace(/^[^a-z0-9]+/gi, "")
    .replace(/\s+/g, " ");
  for (const phrase of phrases) {
    if (normalized === phrase || normalized.startsWith(`${phrase} `) || normalized.startsWith(`${phrase},`)) {
      const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s,.:;!?-]+");
      const prefixRegex = new RegExp(`^[^a-z0-9]*${escaped}[\\s,.:;!?-]*`, "i");
      const commandText = raw.replace(prefixRegex, "").trim();
      return { matched: true, wakePhrase: phrase, commandText };
    }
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

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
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
  const [inputDraft, setInputDraft] = useState("");
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [answerContent, setAnswerContent] = useState("");
  const [answerReasoning, setAnswerReasoning] = useState("");
  const [toolBadges, setToolBadges] = useState<string[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);

  const settingsRef = useRef<PersonalSettings | null>(null);
  settingsRef.current = settings;
  const agentsRef = useRef<Agent[]>([]);
  agentsRef.current = agents;
  const activeMessageIdRef = useRef<string | null>(null);
  activeMessageIdRef.current = activeMessageId;
  const streamingRawContentRef = useRef("");
  const streamingReasoningRef = useRef("");
  const activeCoordinatorIdRef = useRef<string | null>(null);
  const recordingRef = useRef(false);
  recordingRef.current = recording;
  const transcribingRef = useRef(false);
  transcribingRef.current = transcribing;
  const thinkingRef = useRef(false);
  thinkingRef.current = thinking;
  const speakingRef = useRef(false);
  speakingRef.current = speaking;
  const hudVisibleRef = useRef(hudVisible);
  hudVisibleRef.current = hudVisible;

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCleanupRef = useRef<(() => void) | null>(null);
  const wakeStopRef = useRef<(() => void) | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const interimSpeechTextRef = useRef("");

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

  const activeThinkerBadge = useMemo(() => {
    if (!coordinatorAgent) return "SapBot";
    const provId = settings?.voiceOverrideProviderId || coordinatorAgent.providerId;
    const provName = providers.find((p) => p.id === provId)?.displayName ?? provId;
    const modelLabel = settings?.voiceOverrideModel || coordinatorAgent.model || "";
    return modelLabel
      ? `${coordinatorAgent.name} · ${provName} (${modelLabel})`
      : `${coordinatorAgent.name} · ${provName}`;
  }, [coordinatorAgent, providers, settings?.voiceOverrideModel, settings?.voiceOverrideProviderId]);

  const refreshState = useCallback(async () => {
    try {
      const [personal, agentList, providerList] = await Promise.all([
        window.sapbot.getPersonalSettings(),
        window.sapbot.listAgents(),
        window.sapbot.listProviders(),
      ]);
      settingsRef.current = personal;
      agentsRef.current = agentList;
      setSettings(personal);
      setAgents(agentList);
      setProviders(providerList);
    } catch {
      // Ignore transient load error
    }
  }, []);

  const stopActiveRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
  }, []);

  const stopBargeIn = useCallback(async () => {
    setSpeaking(false);
    await window.sapbot.voiceStopSpeaking().catch(() => {});
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const dispatchVoiceCommand = useCallback(
    async (rawPrompt: string) => {
      const prompt = rawPrompt.trim();
      if (!prompt) return;
      const currentSettings = settingsRef.current;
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
      setErrorText(null);
      setLiveTranscript(prompt);
      setInputDraft("");
      setAnswerContent("");
      setAnswerReasoning("");
      streamingRawContentRef.current = "";
      streamingReasoningRef.current = "";
      setToolBadges([]);
      setActiveMessageId(null);
      setThinking(true);

      try {
        await window.sapbot.sendMessage({
          agentId: targetAgent.id,
          prompt,
          attachmentPaths: [],
          voiceTurn: true,
          overrideProviderId: currentSettings?.voiceOverrideProviderId ?? null,
          overrideModel: currentSettings?.voiceOverrideModel ?? null,
          overrideReasoningEffort: currentSettings?.voiceOverrideReasoningEffort ?? null,
        });
      } catch (err) {
        setThinking(false);
        setErrorText(
          err instanceof Error
            ? err.message
            : isIdRef.current
              ? "Gagal mengirim perintah suara."
              : "Failed to dispatch voice command.",
        );
      }
    },
    [stopBargeIn],
  );

  const startCommandRecording = useCallback(async () => {
    if (recordingRef.current) return;
    // Release any background wake-word stream synchronously before claiming the mic
    wakeStopRef.current?.();
    await stopBargeIn();
    setErrorText(null);
    setLiveTranscript("");
    interimSpeechTextRef.current = "";

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setErrorText(
        isIdRef.current
          ? "Mikrofon tidak tersedia di lingkungan ini."
          : "Microphone capture is not available in this runtime.",
      );
      return;
    }

    let acquiredStream: MediaStream | null = null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      acquiredStream = stream;
      mediaStreamRef.current = stream;
      const chunks: Blob[] = [];
      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";
      const recorder = MediaRecorder.isTypeSupported(preferredMime)
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      // Parallel Web Speech interim transcript preview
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
            if (parts.length > 0) {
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

      // Web Audio RMS meter + auto-stop on silence after speech (2.4s human pause tolerance)
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 512;
          source.connect(analyser);
          const samples = new Uint8Array(analyser.fftSize);
          let hasSpoken = false;
          let speechFrames = 0;
          let lastVoiceAt = Date.now();
          const startedAt = Date.now();

          const timer = setInterval(() => {
            if (recorder.state !== "recording") return;
            analyser.getByteTimeDomainData(samples);
            let sumSq = 0;
            for (let i = 0; i < samples.length; i += 1) {
              const norm = ((samples[i] ?? 128) - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / samples.length);
            setRmsLevel(Math.min(1, rms * 9));
            const now = Date.now();
            if (rms > 0.02) {
              speechFrames += 1;
              if (speechFrames >= 2) hasSpoken = true;
              lastVoiceAt = now;
            }
            if (hasSpoken && now - lastVoiceAt >= 2400 && now - startedAt >= 1200) {
              if (recorder.state === "recording") {
                recorder.stop();
              }
            } else if (!hasSpoken && now - startedAt >= 10000) {
              if (recorder.state === "recording") {
                recorder.stop();
              }
            }
          }, 90);

          audioCleanupRef.current = () => {
            clearInterval(timer);
            setRmsLevel(0);
            void audioCtx.close().catch(() => {});
          };
        }
      } catch {
        // Ignore AudioContext errors
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = async () => {
        audioCleanupRef.current?.();
        audioCleanupRef.current = null;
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
        mediaRecorderRef.current = null;
        setRecording(false);
        void window.sapbot.voiceHudSetListening(false).catch(() => {});

        const blob = new Blob(chunks, { type: recorder.mimeType || preferredMime });
        const fallbackText = interimSpeechTextRef.current.trim();
        interimSpeechTextRef.current = "";
        if (blob.size === 0 && !fallbackText) return;

        setTranscribing(true);
        try {
          let finalText = "";
          let sttError: string | null = null;
          if (blob.size > 0) {
            const base64 = await blobToBase64(blob);
            const personal = settingsRef.current;
            const res = await window.sapbot.voiceTranscribe({
              audioBase64: base64,
              mimeType: blob.type || "audio/webm",
              language: personal?.spokenLanguage || "auto",
              model: personal?.dictationModel || "whisper-turbo",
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
            const cleanedCommand =
              wakeCheck.matched && wakeCheck.commandText ? wakeCheck.commandText : finalText;
            setLiveTranscript(cleanedCommand);
            await dispatchVoiceCommand(cleanedCommand);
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
          setTranscribing(false);
        }
      };

      recorder.start(200);
      setRecording(true);
      void window.sapbot.voiceHudSetListening(true).catch(() => {});
    } catch (err) {
      audioCleanupRef.current?.();
      audioCleanupRef.current = null;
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
      mediaRecorderRef.current = null;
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
  }, [dispatchVoiceCommand, stopBargeIn]);

  // Hands-free local RMS VAD Wake Word detector ("Hai Sap" / "Hey Sap")
  useEffect(() => {
    const wakeEnabled =
      Boolean(settings?.voiceAssistantEnabled !== false) &&
      Boolean(settings?.voiceWakeWordEnabled) &&
      !hudVisible;
    if (!wakeEnabled) {
      wakeStopRef.current?.();
      wakeStopRef.current = null;
      setWakeMonitoring(false);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let vadInterval: ReturnType<typeof setInterval> | null = null;
    let clipRecorder: MediaRecorder | null = null;
    let clipChunks: Blob[] = [];
    let isCapturingBurst = false;
    let burstStartedAt = 0;
    let lastVoiceAt = 0;

    const cleanupWakeMonitor = () => {
      cancelled = true;
      setWakeMonitoring(false);
      if (vadInterval) {
        clearInterval(vadInterval);
        vadInterval = null;
      }
      if (clipRecorder && clipRecorder.state !== "inactive") {
        try {
          clipRecorder.stop();
        } catch {
          // Ignore
        }
      }
      clipRecorder = null;
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
        stream = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    };
    wakeStopRef.current = cleanupWakeMonitor;

    const startWakeMonitor = async () => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return;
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
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          for (const t of stream.getTracks()) t.stop();
          stream = null;
          return;
        }
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        setWakeMonitoring(true);

        const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : "audio/webm";

        vadInterval = setInterval(() => {
          if (
            cancelled ||
            recordingRef.current ||
            transcribingRef.current ||
            thinkingRef.current ||
            speakingRef.current ||
            hudVisibleRef.current
          ) {
            return;
          }
          analyser.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i += 1) {
            const norm = ((samples[i] ?? 128) - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / samples.length);
          const now = Date.now();

          if (!isCapturingBurst && rms > 0.032) {
            try {
              if (!stream) return;
              isCapturingBurst = true;
              burstStartedAt = now;
              lastVoiceAt = now;
              clipChunks = [];
              clipRecorder = new MediaRecorder(stream, { mimeType: preferredMime });
              clipRecorder.ondataavailable = (ev) => {
                if (ev.data.size > 0) clipChunks.push(ev.data);
              };
              clipRecorder.onstop = async () => {
                const durationMs = Date.now() - burstStartedAt;
                const blob = new Blob(clipChunks, { type: preferredMime });
                clipChunks = [];
                isCapturingBurst = false;
                if (cancelled || durationMs < 450 || blob.size === 0) return;
                try {
                  const base64 = await blobToBase64(blob);
                  const personal = settingsRef.current;
                  const res = await window.sapbot.voiceTranscribe({
                    audioBase64: base64,
                    mimeType: blob.type || "audio/webm",
                    language: personal?.spokenLanguage || "auto",
                    model: personal?.dictationModel || "whisper-turbo",
                  });
                  if (!res.ok || !res.transcript.trim()) return;
                  const matched = matchWakePhraseClient(res.transcript, personal?.voiceWakePhrases);
                  if (matched.matched) {
                    cleanupWakeMonitor();
                    setHudVisible(true);
                    await window.sapbot.voiceHudShow("wake-word");
                    if (matched.commandText.length >= 3) {
                      setLiveTranscript(matched.commandText);
                      await dispatchVoiceCommand(matched.commandText);
                    } else {
                      await startCommandRecording();
                    }
                  }
                } catch {
                  // Ignore background wake-word check errors
                }
              };
              clipRecorder.start();
            } catch {
              isCapturingBurst = false;
            }
          } else if (isCapturingBurst) {
            if (rms > 0.025) {
              lastVoiceAt = now;
            }
            if (now - lastVoiceAt >= 900 || now - burstStartedAt >= 4200) {
              if (clipRecorder && clipRecorder.state === "recording") {
                clipRecorder.stop();
              }
            }
          }
        }, 110);
      } catch {
        setWakeMonitoring(false);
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
    hudVisible,
    settings?.voiceAssistantEnabled,
    settings?.voiceWakeWordEnabled,
    startCommandRecording,
  ]);

  useEffect(() => {
    void refreshState();
    const offTrigger = window.sapbot.onVoiceHudTrigger((payload) => {
      setHudVisible(payload.open);
      const syncPromise = refreshState();
      if (payload.open && (payload.trigger === "shortcut" || payload.trigger === "tray")) {
        void (async () => {
          if (!settingsRef.current) {
            await syncPromise;
          }
          await startCommandRecording();
        })();
      } else if (!payload.open) {
        stopActiveRecording();
      }
    });

    const offStream = window.sapbot.onStreamEvent((event) => {
      if (event.type === "agent.upserted" || event.type === "agent.deleted") {
        void window.sapbot
          .listAgents()
          .then((list) => {
            agentsRef.current = list;
            setAgents(list);
          })
          .catch(() => {});
        return;
      }
      if (event.type === "message.delta") {
        const targetId = activeCoordinatorIdRef.current;
        if (targetId && event.agentId === targetId) {
          if (!activeMessageIdRef.current || activeMessageIdRef.current === event.messageId) {
            if (activeMessageIdRef.current !== event.messageId) {
              activeMessageIdRef.current = event.messageId;
              setActiveMessageId(event.messageId);
              streamingRawContentRef.current = "";
              streamingReasoningRef.current = "";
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
            if (event.toolCall) {
              const badge = formatToolProgressBadge(event.toolCall, isIdRef.current);
              setToolBadges((prev) => (prev.includes(badge) ? prev : [...prev, badge]));
            }
          }
        }
        return;
      }
      if (event.type === "message.completed") {
        const targetId = activeCoordinatorIdRef.current;
        if (
          targetId &&
          event.message.agentId === targetId &&
          event.message.role === "assistant" &&
          (thinkingRef.current || activeMessageIdRef.current === event.message.id)
        ) {
          setThinking(false);
          const { spokenText, displayMarkdown } = extractSpokenAndDisplay(event.message.content);
          setAnswerContent(displayMarkdown);
          setAnswerReasoning(event.message.reasoning ?? "");
          setToolBadges(event.message.toolCalls.map((tc) => formatToolProgressBadge(tc, isIdRef.current)));
          if (settingsRef.current?.voiceAutoSpeak !== false && spokenText.trim()) {
            setSpeaking(true);
            void window.sapbot
              .voiceSpeak(event.message.content)
              .then((res) => {
                if (!res.ok && res.error) {
                  setErrorText(res.error);
                }
              })
              .catch((err) => {
                setErrorText(
                  err instanceof Error
                    ? err.message
                    : isIdRef.current
                      ? "Gagal membacakan balasan suara."
                      : "Failed to speak reply aloud.",
                );
              })
              .finally(() => {
                setSpeaking(false);
              });
          }
        }
        return;
      }
      if (event.type === "turn.error") {
        const targetId = activeCoordinatorIdRef.current;
        if (targetId && event.agentId === targetId && thinkingRef.current) {
          setThinking(false);
          setErrorText(event.error);
        }
      }
    });

    const onKeyDown = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        stopActiveRecording();
        void stopBargeIn();
        void window.sapbot.voiceHudHide();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      offTrigger();
      offStream();
      window.removeEventListener("keydown", onKeyDown);
      stopActiveRecording();
    };
  }, [refreshState, startCommandRecording, stopActiveRecording, stopBargeIn]);

  const statusLabel = recording
    ? isId
      ? "Mendengarkan... Bicaralah dengan santai (ID / EN)"
      : "Listening... Speak naturally (ID / EN)"
    : transcribing
      ? isId
        ? "Mentranskripsi ucapan..."
        : "Transcribing speech..."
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

  return (
    <div className="flex h-screen w-screen flex-col items-center justify-start bg-transparent p-3 select-none">
      <motion.div
        initial={{ opacity: 0, y: -12, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: SAPBOT_FAST_SPRING }}
        className="flex max-h-[472px] w-full max-w-[536px] flex-col overflow-hidden rounded-3xl border border-slate-700/80 bg-slate-950/95 text-slate-100 shadow-2xl backdrop-blur-2xl"
      >
        {/* Top Draggable Header Bar */}
        <div
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
          className="flex items-center justify-between border-b border-slate-800/80 px-4 py-2.5"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span
                className={`absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  recording
                    ? "animate-ping bg-rose-400"
                    : thinking
                      ? "animate-ping bg-amber-400"
                      : speaking
                        ? "animate-ping bg-emerald-400"
                        : "bg-sky-400"
                }`}
              />
              <span
                className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                  recording
                    ? "bg-rose-500"
                    : thinking
                      ? "bg-amber-400"
                      : speaking
                        ? "bg-emerald-400"
                        : "bg-sky-400"
                }`}
              />
            </span>
            <span className="text-xs font-bold tracking-tight text-slate-100">Hai Sap</span>
            <span className="truncate rounded-full border border-slate-800 bg-slate-900/90 px-2 py-0.5 text-[10px] font-medium text-slate-400">
              {activeThinkerBadge}
            </span>
          </div>

          <div
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
            className="flex items-center gap-1.5"
          >
            {speaking ? (
              <button
                type="button"
                onClick={() => void stopBargeIn()}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25"
                title={isId ? "Hentikan suara (Barge-in)" : "Stop speaking (Barge-in)"}
              >
                <VolumeX className="h-3.5 w-3.5" />
                <span>{isId ? "Stop Bicara" : "Stop Voice"}</span>
              </button>
            ) : null}
            {coordinatorAgent ? (
              <button
                type="button"
                onClick={() => {
                  void window.sapbot.focusMainWindow(coordinatorAgent.id);
                  void window.sapbot.voiceHudHide();
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/80 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                title={isId ? "Buka di Jendela Utama SapBot" : "Open in SapBot Main Window"}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                stopActiveRecording();
                void stopBargeIn();
                void window.sapbot.voiceHudHide();
              }}
              className="rounded-xl border border-slate-800 bg-slate-900/80 p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              title={isId ? "Tutup (Esc)" : "Close (Esc)"}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Orb + Waveform + Status */}
        <div className="flex items-center gap-3.5 border-b border-slate-800/60 bg-slate-900/40 px-4 py-3">
          <button
            type="button"
            onClick={() => {
              if (recording) {
                stopActiveRecording();
              } else {
                void startCommandRecording();
              }
            }}
            disabled={transcribing}
            className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border transition ${
              recording
                ? "border-rose-400/70 bg-rose-500/20 text-rose-300 shadow-lg shadow-rose-500/20"
                : thinking
                  ? "border-amber-400/60 bg-amber-500/15 text-amber-300"
                  : speaking
                    ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-300"
                    : "border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25"
            }`}
            title={
              recording
                ? isId
                  ? "Klik untuk selesai bicara & kirim"
                  : "Click to stop recording & send"
                : isId
                  ? "Klik untuk mulai bicara"
                  : "Click to start speaking"
            }
          >
            {transcribing || thinking ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : recording ? (
              <Square className="h-4 w-4 fill-current" />
            ) : speaking ? (
              <Volume2 className="h-5 w-5 animate-pulse" />
            ) : (
              <Mic className="h-5 w-5" />
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-semibold text-slate-200">{statusLabel}</span>
              {recording ? (
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-0.5">
                    {[0.35, 0.65, 1, 0.75, 0.45].map((mult, idx) => {
                      const h = Math.max(4, Math.min(20, Math.round(4 + rmsLevel * 18 * mult)));
                      return (
                        <span
                          key={idx}
                          style={{ height: `${h}px` }}
                          className="w-1 rounded-full bg-rose-400 transition-all duration-75"
                        />
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => stopActiveRecording()}
                    className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/30"
                    title={
                      isId
                        ? "Selesai bicara dan langsung kirim perintah"
                        : "Finish speaking and send command immediately"
                    }
                  >
                    <Send className="h-3 w-3" />
                    <span>{isId ? "Selesai & Kirim" : "Done & Send"}</span>
                  </button>
                </div>
              ) : null}
            </div>
            {liveTranscript ? (
              <p className="mt-1 line-clamp-2 text-xs text-sky-200/90 italic">“{liveTranscript}”</p>
            ) : (
              <p className="mt-0.5 truncate text-[11px] text-slate-400">
                {isId
                  ? 'Contoh: "Tanyakan ke Researcher progres riset hari ini" atau "Buat catatan di Notion"'
                  : 'Example: "Ask Researcher about today\'s progress" or "Create a page in Notion"'}
              </p>
            )}
          </div>
        </div>

        {/* Delegation / Tool Call Progress Pills */}
        {toolBadges.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/60 bg-slate-900/25 px-4 py-2">
            {toolBadges.slice(-3).map((badge, index) => (
              <span
                key={`${badge}-${index}`}
                className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 text-[10px] font-medium text-indigo-300"
              >
                <Sparkles className="h-3 w-3 shrink-0" />
                <span>{badge}</span>
              </span>
            ))}
          </div>
        ) : null}

        {/* Scrollable Answer / Reasoning Area */}
        <div className="min-h-[140px] flex-1 overflow-y-auto px-4 py-3 select-text">
          {errorText ? (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              {errorText}
            </div>
          ) : answerContent ? (
            <div className="space-y-2 text-xs leading-relaxed text-slate-100">
              <MarkdownBody content={answerContent} />
            </div>
          ) : thinking ? (
            <div className="flex flex-col items-center justify-center py-8 text-center text-slate-400">
              <Bot className="mb-2 h-6 w-6 animate-bounce text-sky-400" />
              <div className="text-xs font-medium text-slate-200">
                {isId ? "Hai Sap sedang memproses..." : "Hai Sap is processing..."}
              </div>
              {answerReasoning ? (
                <p className="mt-1.5 max-w-md line-clamp-3 text-[11px] text-slate-400">{answerReasoning}</p>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-7 text-center text-slate-400">
              <Sparkles className="mb-2 h-5 w-5 text-sky-400/80" />
              <p className="max-w-sm text-xs text-slate-300">
                {isId
                  ? "Bisa berbahasa Indonesia, Inggris, maupun campuran. Hai Sap dapat membaca konteks lintas agen, mendelegasikan tugas, dan memanggil MCP."
                  : "Supports Indonesian, English, and mixed speech. Hai Sap can read cross-agent context, delegate tasks, and call MCP tools."}
              </p>
            </div>
          )}
        </div>

        {/* Quick Text / Follow-up Input Footer */}
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            if (!inputDraft.trim() || thinking) return;
            void dispatchVoiceCommand(inputDraft);
          }}
          className="flex items-center gap-2 border-t border-slate-800/80 bg-slate-900/60 px-3.5 py-2.5"
        >
          <input
            type="text"
            value={inputDraft}
            onChange={(ev) => setInputDraft(ev.target.value)}
            placeholder={
              isId
                ? "Ketik perintah ke Hai Sap atau tekan ikon mikrofon..."
                : "Type a command to Hai Sap or click the mic..."
            }
            className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          {thinking && coordinatorAgent ? (
            <button
              type="button"
              onClick={() => {
                void window.sapbot.abortAgent(coordinatorAgent.id);
                setThinking(false);
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/25"
            >
              <MicOff className="h-3.5 w-3.5" />
              <span>{isId ? "Batal" : "Abort"}</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!inputDraft.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{isId ? "Kirim" : "Send"}</span>
            </button>
          )}
        </form>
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

    if (surface !== "cua-overlay") {
      return;
    }

    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = window.sapbot.onStreamEvent((event) => {
      if (event.type === "cua.highlight") {
        setHighlight({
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

  return (
    <div className="pointer-events-none relative h-screen w-screen overflow-hidden bg-transparent select-none">
      <AnimatePresence>
        {highlight ? (
          <motion.div
            key={`${highlight.x}-${highlight.y}-${highlight.action}`}
            initial={{ opacity: 0, scale: 0.84 }}
            animate={{ opacity: 1, scale: 1, transition: SAPBOT_FAST_SPRING }}
            exit={{ opacity: 0, scale: 0.9, transition: SAPBOT_EXIT_TRANSITION }}
            style={{ left: highlight.x - 22, top: highlight.y - 22 }}
            className="absolute flex items-center gap-2"
          >
            <div className="h-11 w-11 animate-ping rounded-full border-2 border-emerald-400 bg-emerald-400/20" />
            <span className="rounded-lg border border-emerald-500/60 bg-slate-950/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 shadow-lg">
              {highlight.action} ({highlight.x}, {highlight.y})
            </span>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
