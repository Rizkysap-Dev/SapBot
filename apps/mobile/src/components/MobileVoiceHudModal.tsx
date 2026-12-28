import type { Agent, PersonalSettings, ToolCallRecord, WsServerEvent } from "@sapbot/contracts";
import { extractSpokenForSpeech, formatModelDisplayName } from "@sapbot/contracts";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import { File as ExpoFile, Paths } from "expo-file-system";
import { router } from "expo-router";
import {
  createContext,
  type PropsWithChildren,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { useHost } from "../context/HostContext";
import { useInteractionApprovals } from "../hooks/usePendingDecision";
import { type MobileTranslator, type SapBotMobileStrings, useI18n } from "../i18n";
import { MOBILE_ACCENT_HEX, useHorizonPalette } from "../theme";
import { getNativeAudioMime } from "../utils/chatHelpers";
import { useAppPinLock } from "./AppPinLockGate";
import { MobileBotAvatar } from "./MobileBotAvatar";
import { MobileIcon } from "./MobileIcons";
import { MobileInteractionCard } from "./MobileInteractionCard";
import { MobileMarkdown } from "./MobileMarkdown";
import { MotionPressable, MotionPulseDot, triggerHaptic } from "./MobileMotion";
import { type MobileSpectralState, SpectralHorizonMobile } from "./SpectralHorizonMobile";

const STANDBY_SILENCE_THRESHOLD_DB = -45;
const STANDBY_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
};

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const triplet = (b0 << 16) | ((b1 ?? 0) << 8) | (b2 ?? 0);
    out += BASE64_ALPHABET[(triplet >> 18) & 63] ?? "";
    out += BASE64_ALPHABET[(triplet >> 12) & 63] ?? "";
    out += b1 !== undefined ? (BASE64_ALPHABET[(triplet >> 6) & 63] ?? "") : "=";
    out += b2 !== undefined ? (BASE64_ALPHABET[triplet & 63] ?? "") : "=";
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(cleaned[i] ?? "A");
    const c1 = BASE64_ALPHABET.indexOf(cleaned[i + 1] ?? "A");
    const c2Char = cleaned[i + 2] ?? "=";
    const c3Char = cleaned[i + 3] ?? "=";
    const c2 = c2Char === "=" ? 0 : BASE64_ALPHABET.indexOf(c2Char);
    const c3 = c3Char === "=" ? 0 : BASE64_ALPHABET.indexOf(c3Char);
    const triplet = ((c0 & 63) << 18) | ((c1 & 63) << 12) | ((c2 & 63) << 6) | (c3 & 63);
    out.push((triplet >> 16) & 0xff);
    if (c2Char !== "=") out.push((triplet >> 8) & 0xff);
    if (c3Char !== "=") out.push(triplet & 0xff);
  }
  return new Uint8Array(out);
}

interface WebRecorderLike {
  state: string;
  mimeType?: string;
  ondataavailable: ((ev: { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } }) => void) | null;
  onstop: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface WebAudioStreamLike {
  getTracks: () => Array<{ stop: () => void }>;
}

interface WebHostGlobals {
  navigator?: {
    mediaDevices?: {
      getUserMedia: (constraints: { audio: boolean }) => Promise<WebAudioStreamLike>;
    };
  };
  MediaRecorder?: {
    new (stream: unknown, options?: { mimeType?: string }): WebRecorderLike;
    isTypeSupported?: (mimeType: string) => boolean;
  };
  Audio?: new (
    src?: string,
  ) => {
    play: () => Promise<void>;
    pause: () => void;
    onended: (() => void) | null;
    onerror: (() => void) | null;
  };
  speechSynthesis?: {
    cancel: () => void;
    speak: (utterance: unknown) => void;
  };
  SpeechSynthesisUtterance?: new (
    text: string,
  ) => {
    lang: string;
    onend: (() => void) | null;
    onerror: (() => void) | null;
  };
}

/**
 * Strips any leading wake phrase ("Hai Sap", "Hey Sap", "Halo Sap", "Hi Sap")
 * and returns `{ matchedWake: boolean, command: string }`.
 */
function parseWakePhrase(rawTranscript: string): { matchedWake: boolean; command: string } {
  const cleaned = rawTranscript.replace(/\s+/g, " ").trim();
  if (!cleaned) return { matchedWake: false, command: "" };

  const wakeRegex =
    /^(?:(?:hai|hey|hei|hi|halo|hello|oi|oy|woi|ayo|oke|ok|panggil)[,\s]+(?:sapbot|sap|saap|saab|sub|sab|saf|sat|shap|shab|sahab|sabi|shabi|sharp|shop|isap|hisap)|(?:haisap|heysap|heisap|oisap|woisap|halosap|sapbot|sap))\b[\s,.:;!?-]*/i;
  const match = cleaned.match(wakeRegex);
  if (match) {
    const remainder = cleaned.slice(match[0].length).trim();
    return { matchedWake: true, command: remainder };
  }

  const inlineRegex =
    /\b(?:(?:hai|hey|hei|hi|halo|hello|oi|oy|woi|ayo|oke|ok|panggil)[,\s]+(?:sapbot|sap|saap|saab|sub|sab|saf|sat|shap|shab|sahab|sabi|shabi|sharp|shop|isap|hisap)|(?:haisap|heysap|heisap|oisap|woisap|halosap|sapbot))\b[\s,.:;!?-]*(.*)$/i;
  const inlineMatch = cleaned.match(inlineRegex);
  if (inlineMatch) {
    return { matchedWake: true, command: (inlineMatch[1] ?? "").trim() };
  }

  return { matchedWake: false, command: cleaned };
}

function extractSpokenAndDisplay(rawText: string): { spokenText: string; displayMarkdown: string } {
  const raw = rawText ?? "";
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
  const partialDisplay = raw
    .replace(/<spoken>[\s\S]*$/i, "")
    .replace(/<\/?spoken>/gi, "")
    .trim();
  return {
    spokenText: partialDisplay,
    displayMarkdown: partialDisplay || raw.trim(),
  };
}

function formatToolProgressBadge(
  toolCall: ToolCallRecord,
  t: MobileTranslator,
  strings: SapBotMobileStrings,
): string {
  const args = toolCall.input || "";
  if (toolCall.name === "read_agent_recent_activity") {
    const match = args.match(/"agentQuery"\s*:\s*"([^"]+)"/);
    const target = match?.[1] || strings.chatAgentFallback.toLowerCase();
    return t("voiceToolChecking", { target });
  }
  if (toolCall.name === "delegate_to_agent") {
    const match = args.match(/"targetAgentQuery"\s*:\s*"([^"]+)"/);
    const target = match?.[1] || strings.chatAgentFallback.toLowerCase();
    return t("voiceToolDelegating", { target });
  }
  if (toolCall.name === "call_mcp_tool") {
    const serverMatch = args.match(/"serverQuery"\s*:\s*"([^"]+)"/);
    const toolMatch = args.match(/"toolName"\s*:\s*"([^"]+)"/);
    const target = [serverMatch?.[1], toolMatch?.[1]].filter(Boolean).join(" · ") || "MCP";
    return t("voiceToolCallingMcp", { target });
  }
  if (toolCall.name === "web_search") {
    return strings.voiceToolSearchingWeb;
  }
  return t("voiceToolRunning", { name: toolCall.name });
}

interface MobileVoiceHudContextValue {
  standbyEnabled: boolean;
  modalOpen: boolean;
  openVoiceHud: () => void;
}

const MobileVoiceHudContext = createContext<MobileVoiceHudContextValue | null>(null);

export interface MobileVoiceHudTriggerProps {
  disabled?: boolean;
}

export function MobileVoiceHudTrigger({ disabled = false }: MobileVoiceHudTriggerProps) {
  const palette = useHorizonPalette();
  const { strings } = useI18n();
  const isLight = palette.mode === "light";
  const { host, client } = useHost();
  const hud = useContext(MobileVoiceHudContext);

  if (!host || !client || !hud) {
    return null;
  }

  const { standbyEnabled, openVoiceHud } = hud;

  return (
    <MotionPressable
      accessibilityRole="button"
      accessibilityLabel={strings.voiceTriggerA11y}
      haptic="medium"
      disabled={disabled}
      onPress={openVoiceHud}
      style={[
        styles.triggerPill,
        {
          backgroundColor: standbyEnabled
            ? isLight
              ? "#ECFDF5"
              : "#062118"
            : isLight
              ? "#F5F6F8"
              : "#0E0F12",
          borderColor: standbyEnabled ? (isLight ? "#059669" : "#2CE58B") : isLight ? "#D1D5DB" : "#24252B",
        },
      ]}
    >
      <MobileIcon
        name="mic"
        size={13.5}
        color={standbyEnabled ? (isLight ? "#059669" : "#2CE58B") : isLight ? "#3B53E8" : "#00E5FF"}
      />
      <Text
        numberOfLines={1}
        style={[
          styles.triggerPillText,
          {
            color: standbyEnabled ? (isLight ? "#065F46" : "#6EE7B7") : isLight ? "#2C2E35" : "#F4F4F5",
          },
        ]}
      >
        Hai Sap
      </Text>
      {standbyEnabled ? <MotionPulseDot color={isLight ? "#059669" : "#2CE58B"} size={6} active /> : null}
    </MotionPressable>
  );
}

function VoiceApprovals({ agentId }: { agentId: string }) {
  const { client, pendingInteractions } = useHost();
  const requests = useMemo(
    () => pendingInteractions.filter((item) => item.status === "pending" && item.agentId === agentId),
    [agentId, pendingInteractions],
  );
  const resolve = useInteractionApprovals(requests, client);
  if (!requests.length) return null;
  return (
    <View style={{ gap: 8, marginTop: 12 }}>
      {requests.map((request) => (
        <MobileInteractionCard key={request.id} request={request} onResolve={resolve} />
      ))}
    </View>
  );
}

export function MobileVoiceHudProvider({
  children,
  adminUnlockModal,
}: PropsWithChildren<{ adminUnlockModal: ReactNode }>) {
  const { strings, t } = useI18n();
  const {
    host,
    hostPlatform,
    client,
    agents,
    personalSettings: hostPersonalSettings,
    pendingAdminPinChallenge,
    isChatVoiceActive,
    wsConnectedEpoch,
    subscribeEvents,
  } = useHost();
  const isVpsHost = host?.mode === "vps" || hostPlatform === "linux";
  const { locked: pinLocked } = useAppPinLock();

  const [modalOpen, setModalOpen] = useState(false);
  const hudVisible = modalOpen && !pinLocked;
  const inputBlocked = pinLocked || Boolean(pendingAdminPinChallenge);
  const captureSession = useRef<symbol | null>(null);
  const [settings, setSettings] = useState<PersonalSettings | null>(null);
  const [standbyEnabled, setStandbyEnabled] = useState(false);
  const [appIsActive, setAppIsActive] = useState(() => AppState.currentState === "active");
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [textDraft, setTextDraft] = useState("");
  const [quickTextOpen, setQuickTextOpen] = useState(false);
  const [answerContent, setAnswerContent] = useState("");
  const [toolBadges, setToolBadges] = useState<string[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const modalOpenRef = useRef(false);
  modalOpenRef.current = modalOpen;
  const hudSessionEpochRef = useRef(0);
  const transcribeSeqRef = useRef(0);
  const standbyToggleSeqRef = useRef(0);
  const startingRecordingRef = useRef(false);
  const dispatchingCommandRef = useRef(false);
  const activeRecordingModeRef = useRef(false);
  const standbyEnabledRef = useRef(false);
  standbyEnabledRef.current = standbyEnabled;
  const recordingRef = useRef(false);
  recordingRef.current = recording;
  const transcribingRef = useRef(false);
  transcribingRef.current = transcribing;
  const thinkingRef = useRef(false);
  thinkingRef.current = thinking;
  const speakingRef = useRef(false);
  speakingRef.current = speaking;

  const activeCoordinatorIdRef = useRef<string | null>(null);
  const activeMessageIdRef = useRef<string | null>(null);
  const streamingRawContentRef = useRef<string>("");

  const nativeRecorder = useAudioRecorder(STANDBY_RECORDING_OPTIONS);
  const nativeRecorderRef = useRef(nativeRecorder);
  nativeRecorderRef.current = nativeRecorder;
  const nativePlayer = useAudioPlayer(null);
  const nativePlayerRef = useRef(nativePlayer);
  nativePlayerRef.current = nativePlayer;
  const playerStatus = useAudioPlayerStatus(nativePlayer);

  const openAutoRecordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const webRecorderRef = useRef<WebRecorderLike | null>(null);
  const webStreamRef = useRef<WebAudioStreamLike | null>(null);
  const webAudioRef = useRef<{
    pause: () => void;
    onended: (() => void) | null;
    onerror: (() => void) | null;
  } | null>(null);
  const standbyBusyRef = useRef(false);
  const lastReplyCacheFileRef = useRef<ExpoFile | null>(null);

  const cleanupReplyCacheFile = useCallback(() => {
    const prevFile = lastReplyCacheFileRef.current;
    if (!prevFile) return;
    lastReplyCacheFileRef.current = null;
    try {
      prevFile.delete();
    } catch {
      // Ignore already-deleted cache files
    }
  }, []);

  const cleanupTimersAndMedia = useCallback(() => {
    if (openAutoRecordTimerRef.current) {
      clearTimeout(openAutoRecordTimerRef.current);
      openAutoRecordTimerRef.current = null;
    }
    if (commandTimerRef.current) {
      clearTimeout(commandTimerRef.current);
      commandTimerRef.current = null;
    }
    cleanupReplyCacheFile();
    if (Platform.OS === "web") {
      const rec = webRecorderRef.current;
      if (rec) {
        rec.ondataavailable = null;
        rec.onstop = null;
        if (rec.state === "recording") {
          try {
            rec.stop();
          } catch {
            // Ignore stop error while cleaning up
          }
        }
        webRecorderRef.current = null;
      }
      const stream = webStreamRef.current;
      if (stream) {
        for (const tr of stream.getTracks()) {
          tr.stop();
        }
        webStreamRef.current = null;
      }
      const webGlobals = globalThis as unknown as WebHostGlobals;
      try {
        const audio = webAudioRef.current;
        if (audio) {
          audio.onended = null;
          audio.onerror = null;
          audio.pause();
          webAudioRef.current = null;
        }
        webGlobals.speechSynthesis?.cancel();
      } catch {
        // Ignore web audio cleanup error
      }
    } else {
      try {
        nativePlayerRef.current.pause();
      } catch {
        // Ignore player pause error
      }
      const needsAudioModeReset = activeRecordingModeRef.current || nativeRecorderRef.current.isRecording;
      activeRecordingModeRef.current = false;
      if (nativeRecorderRef.current.isRecording) {
        void nativeRecorderRef.current
          .stop()
          .catch(() => {})
          .finally(() => {
            void setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
            }).catch(() => {});
          });
      } else if (needsAudioModeReset) {
        void setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
      }
    }
  }, [cleanupReplyCacheFile]);

  useEffect(() => {
    mountedRef.current = true;
    const sub = AppState.addEventListener("change", (next) => {
      if (mountedRef.current) {
        setAppIsActive(next === "active");
      }
    });
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      hudSessionEpochRef.current += 1;
      transcribeSeqRef.current += 1;
      standbyToggleSeqRef.current += 1;
      sub.remove();
      cleanupTimersAndMedia();
    };
  }, [cleanupTimersAndMedia]);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    hudSessionEpochRef.current += 1;
    transcribeSeqRef.current += 1;
    standbyToggleSeqRef.current += 1;
    startingRecordingRef.current = false;
    dispatchingCommandRef.current = false;
    thinkingRef.current = false;
    recordingRef.current = false;
    transcribingRef.current = false;
    speakingRef.current = false;
    activeCoordinatorIdRef.current = null;
    activeMessageIdRef.current = null;
    streamingRawContentRef.current = "";
    cleanupTimersAndMedia();
    setModalOpen(false);
    setRecording(false);
    setTranscribing(false);
    setThinking(false);
    setSpeaking(false);
    setTranscript("");
    setTextDraft("");
    setQuickTextOpen(false);
    setAnswerContent("");
    setToolBadges([]);
    setErrorText(null);
  }, [cleanupTimersAndMedia, client]);

  // Keep speaking state synced with native player completion and delete played temp audio
  useEffect(() => {
    if (Platform.OS !== "web" && speaking) {
      const finishedByStatus = playerStatus.didJustFinish;
      const finishedByPosition =
        !playerStatus.playing &&
        playerStatus.currentTime > 0 &&
        playerStatus.duration > 0 &&
        playerStatus.currentTime >= playerStatus.duration - 0.15;
      if (finishedByStatus || finishedByPosition) {
        setSpeaking(false);
        cleanupReplyCacheFile();
      }
    }
  }, [
    cleanupReplyCacheFile,
    playerStatus.currentTime,
    playerStatus.didJustFinish,
    playerStatus.duration,
    playerStatus.playing,
    speaking,
  ]);

  useEffect(() => {
    if (hostPersonalSettings) {
      setSettings(hostPersonalSettings);
      setStandbyEnabled(Boolean(hostPersonalSettings.voiceWakeWordEnabled));
    }
  }, [hostPersonalSettings]);

  // Load & sync personal settings (including voiceWakeWordEnabled standby state)
  useEffect(() => {
    if (!client) {
      setSettings(null);
      setStandbyEnabled(false);
      return;
    }
    let active = true;
    void client
      .getPersonalSettings()
      .then((personal) => {
        if (!active || !mountedRef.current) return;
        setSettings(personal);
        setStandbyEnabled(Boolean(personal.voiceWakeWordEnabled));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [client, wsConnectedEpoch, modalOpen]);

  const toggleStandby = useCallback(() => {
    triggerHaptic("light");
    const hostSession = hostSessionRef.current;
    const seq = ++standbyToggleSeqRef.current;
    const next = !standbyEnabledRef.current;
    setStandbyEnabled(next);
    setSettings((cur) => (cur ? { ...cur, voiceWakeWordEnabled: next } : cur));
    if (client) {
      void client
        .updatePersonalSettings({ voiceWakeWordEnabled: next })
        .then((updated) => {
          if (
            !mountedRef.current ||
            hostSessionRef.current !== hostSession ||
            standbyToggleSeqRef.current !== seq
          ) {
            return;
          }
          setSettings(updated);
          setStandbyEnabled(Boolean(updated.voiceWakeWordEnabled));
        })
        .catch(() => {
          if (
            !mountedRef.current ||
            hostSessionRef.current !== hostSession ||
            standbyToggleSeqRef.current !== seq
          ) {
            return;
          }
          const reverted = !next;
          setStandbyEnabled(reverted);
          setSettings((cur) => (cur ? { ...cur, voiceWakeWordEnabled: reverted } : cur));
        });
    }
  }, [client]);

  const coordinatorAgent: Agent | null = useMemo(() => {
    if (agents.length === 0) return null;
    const preferredId = settings?.voiceCoordinatorAgentId;
    if (preferredId) {
      const found = agents.find((a) => a.id === preferredId);
      if (found) return found;
    }
    return agents.find((a) => !a.hidden) ?? agents[0] ?? null;
  }, [agents, settings?.voiceCoordinatorAgentId]);

  const activeThinkerBadge = useMemo(() => {
    const overrideProvider =
      settings?.voiceOverrideProviderId?.trim() || coordinatorAgent?.providerId || "claude-code";
    const overrideModel = settings?.voiceOverrideModel?.trim();
    const overrideEffort = settings?.voiceOverrideReasoningEffort;
    if (overrideModel) {
      const label = formatModelDisplayName(overrideProvider, overrideModel);
      return overrideEffort ? `${label} · ${overrideEffort}` : label;
    }
    if (coordinatorAgent?.model) {
      const label = formatModelDisplayName(coordinatorAgent.providerId, coordinatorAgent.model);
      return overrideEffort
        ? `${label} · ${overrideEffort}`
        : `${label} · ${coordinatorAgent.reasoningEffort}`;
    }
    return strings.voiceDefaultThinker;
  }, [
    coordinatorAgent,
    settings?.voiceOverrideModel,
    settings?.voiceOverrideProviderId,
    settings?.voiceOverrideReasoningEffort,
    strings.voiceDefaultThinker,
  ]);

  const stopSpeakingReply = useCallback(async (): Promise<number> => {
    const nextEpoch = ++hudSessionEpochRef.current;
    speakingRef.current = false;
    setSpeaking(false);
    cleanupReplyCacheFile();
    if (Platform.OS === "web") {
      const webGlobals = globalThis as unknown as WebHostGlobals;
      try {
        const audio = webAudioRef.current;
        if (audio) {
          audio.onended = null;
          audio.onerror = null;
          audio.pause();
          webAudioRef.current = null;
        }
        webGlobals.speechSynthesis?.cancel();
      } catch {
        // Ignore
      }
    } else {
      try {
        nativePlayerRef.current.pause();
      } catch {
        // Ignore
      }
    }
    if (client) {
      await client.stopVoice().catch(() => {});
    }
    return nextEpoch;
  }, [cleanupReplyCacheFile, client]);

  const speakReplyAloud = useCallback(
    async (fullMessageContent: string, spokenSummary: string) => {
      if (!client || !spokenSummary.trim()) return;
      if (settings?.voiceAutoSpeak === false) return;
      if (!modalOpenRef.current) return;
      const hostSession = hostSessionRef.current;
      const sessionEpoch = ++hudSessionEpochRef.current;
      const isCurrentSpeech = () =>
        mountedRef.current &&
        modalOpenRef.current &&
        hostSessionRef.current === hostSession &&
        hudSessionEpochRef.current === sessionEpoch;

      if (Platform.OS === "web") {
        const webGlobals = globalThis as unknown as WebHostGlobals;
        try {
          const prevAudio = webAudioRef.current;
          if (prevAudio) {
            prevAudio.onended = null;
            prevAudio.onerror = null;
            prevAudio.pause();
            webAudioRef.current = null;
          }
          webGlobals.speechSynthesis?.cancel();
        } catch {
          // Ignore
        }
      } else {
        try {
          nativePlayerRef.current.pause();
        } catch {
          // Ignore
        }
      }

      speakingRef.current = true;
      setSpeaking(true);
      try {
        const synth = await client.synthesizeVoice(fullMessageContent);
        if (!isCurrentSpeech()) {
          return;
        }

        if (synth.ok && synth.audioBase64) {
          const mime = synth.mimeType || "audio/mp4";
          if (Platform.OS === "web") {
            const webGlobals = globalThis as unknown as WebHostGlobals;
            if (webGlobals.Audio) {
              const dataUri = `data:${mime};base64,${synth.audioBase64}`;
              const audio = new webGlobals.Audio(dataUri);
              webAudioRef.current = audio;
              audio.onended = () => {
                if (isCurrentSpeech()) {
                  if (webAudioRef.current === audio) webAudioRef.current = null;
                  speakingRef.current = false;
                  setSpeaking(false);
                }
              };
              audio.onerror = () => {
                if (isCurrentSpeech()) {
                  if (webAudioRef.current === audio) webAudioRef.current = null;
                  speakingRef.current = false;
                  setSpeaking(false);
                }
              };
              await audio.play();
              return;
            }
          } else {
            cleanupReplyCacheFile();
            const ext = mime.includes("mpeg") || mime.includes("mp3") ? "mp3" : "m4a";
            const cacheFile = new ExpoFile(Paths.cache, `sapbot-voice-reply-${Date.now()}.${ext}`);
            cacheFile.write(base64ToBytes(synth.audioBase64));
            lastReplyCacheFileRef.current = cacheFile;
            await setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
            }).catch(() => {});
            if (!isCurrentSpeech()) {
              cleanupReplyCacheFile();
              return;
            }
            nativePlayerRef.current.replace(cacheFile.uri);
            nativePlayerRef.current.play();
            return;
          }
        }

        if (!isCurrentSpeech()) {
          return;
        }

        // Fallback: browser Web Speech API on web or host speaker playback
        if (Platform.OS === "web") {
          const webGlobals = globalThis as unknown as WebHostGlobals;
          const cleanSpoken = extractSpokenForSpeech(spokenSummary || fullMessageContent);
          if (cleanSpoken && webGlobals.speechSynthesis && webGlobals.SpeechSynthesisUtterance) {
            webGlobals.speechSynthesis.cancel();
            const utterance = new webGlobals.SpeechSynthesisUtterance(cleanSpoken);
            utterance.lang = synth.detectedLanguage === "en" ? "en-US" : "id-ID";
            utterance.onend = () => {
              if (isCurrentSpeech()) {
                speakingRef.current = false;
                setSpeaking(false);
              }
            };
            utterance.onerror = () => {
              if (isCurrentSpeech()) {
                speakingRef.current = false;
                setSpeaking(false);
              }
            };
            webGlobals.speechSynthesis.speak(utterance);
            return;
          }
        }

        if (hostPlatform !== "linux") {
          await client.speakVoice(fullMessageContent).catch(() => {});
        } else if (isCurrentSpeech()) {
          setErrorText(strings.voiceTtsUnavailable);
        }
        if (isCurrentSpeech()) {
          speakingRef.current = false;
          setSpeaking(false);
        }
      } catch {
        if (isCurrentSpeech()) {
          speakingRef.current = false;
          setSpeaking(false);
        }
      }
    },
    [cleanupReplyCacheFile, client, hostPlatform, settings?.voiceAutoSpeak, strings.voiceTtsUnavailable],
  );

  // Subscribe to streaming response events from Coordinator Agent
  useEffect(() => {
    if (!client) return;
    const hostSession = hostSessionRef.current;
    const unsubscribe = subscribeEvents((event: WsServerEvent) => {
      if (!mountedRef.current || hostSessionRef.current !== hostSession || !modalOpenRef.current) return;
      const targetId = activeCoordinatorIdRef.current;
      if (!targetId) return;

      if (
        event.type === "message.created" &&
        event.message.agentId === targetId &&
        event.message.role === "assistant" &&
        thinkingRef.current
      ) {
        activeMessageIdRef.current = event.message.id;
        streamingRawContentRef.current = "";
        setAnswerContent("");
        setToolBadges([]);
        return;
      }

      if (
        event.type === "message.delta" &&
        event.agentId === targetId &&
        (thinkingRef.current ||
          (activeMessageIdRef.current !== null && activeMessageIdRef.current === event.messageId))
      ) {
        if (activeMessageIdRef.current !== event.messageId) {
          activeMessageIdRef.current = event.messageId;
          streamingRawContentRef.current = "";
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
        if (event.toolCall) {
          const badge = formatToolProgressBadge(event.toolCall, t, strings);
          setToolBadges((prev) => (prev.includes(badge) ? prev : [...prev, badge]));
        }
        return;
      }

      if (
        event.type === "message.completed" &&
        event.message.agentId === targetId &&
        event.message.role === "assistant" &&
        (thinkingRef.current || activeMessageIdRef.current === event.message.id)
      ) {
        thinkingRef.current = false;
        setThinking(false);
        activeMessageIdRef.current = null;
        if (event.message.status === "interrupted") {
          return;
        }
        const { spokenText, displayMarkdown } = extractSpokenAndDisplay(event.message.content);
        if (event.message.status === "error") {
          setErrorText(displayMarkdown || event.message.content);
          return;
        }
        setAnswerContent(displayMarkdown);
        setToolBadges(event.message.toolCalls.map((tc) => formatToolProgressBadge(tc, t, strings)));
        if (spokenText.trim() && modalOpenRef.current) {
          void speakReplyAloud(event.message.content, spokenText);
        }
        return;
      }

      if (event.type === "turn.error" && event.agentId === targetId && thinkingRef.current) {
        thinkingRef.current = false;
        setThinking(false);
        activeMessageIdRef.current = null;
        setErrorText(event.error);
      }
    });
    return unsubscribe;
  }, [client, speakReplyAloud, strings, subscribeEvents, t]);

  const dispatchVoiceCommand = useCallback(
    async (rawCommand: string) => {
      const trimmed = rawCommand.trim();
      const capture = captureSession.current;
      if (!capture || !trimmed || !client || dispatchingCommandRef.current) return;
      const hostSession = hostSessionRef.current;
      dispatchingCommandRef.current = true;
      try {
        const wakeCheck = parseWakePhrase(trimmed);
        const isWakeOnly = wakeCheck.matchedWake && !wakeCheck.command;
        const cleanCommand = isWakeOnly
          ? strings.voiceWakeCommandPrompt
          : wakeCheck.matchedWake && wakeCheck.command
            ? wakeCheck.command
            : trimmed;
        const sessionEpoch = await stopSpeakingReply();
        const isStillValid = () =>
          mountedRef.current &&
          modalOpenRef.current &&
          hostSessionRef.current === hostSession &&
          hudSessionEpochRef.current === sessionEpoch;
        // A PIN blocks new commands, but a submitted message still owns its result.
        if (captureSession.current !== capture || !isStillValid()) return;

        const target = coordinatorAgent ?? agents[0] ?? null;
        if (!target) {
          setErrorText(strings.voiceNoAgentReady);
          return;
        }

        activeCoordinatorIdRef.current = target.id;
        activeMessageIdRef.current = null;
        streamingRawContentRef.current = "";
        setTranscript(isWakeOnly ? trimmed : cleanCommand);
        setAnswerContent("");
        setToolBadges([]);
        setErrorText(null);
        thinkingRef.current = true;
        setThinking(true);
        triggerHaptic("medium");

        try {
          await client.sendMessage(target.id, cleanCommand, target.activeThreadId ?? undefined, [], {
            voiceTurn: true,
            overrideProviderId: settings?.voiceOverrideProviderId ?? null,
            overrideModel: settings?.voiceOverrideModel ?? null,
            overrideReasoningEffort: settings?.voiceOverrideReasoningEffort ?? null,
          });
        } catch (err) {
          if (isStillValid()) {
            thinkingRef.current = false;
            setThinking(false);
            setErrorText(err instanceof Error ? err.message : strings.voiceSendFailed);
          }
        }
      } finally {
        dispatchingCommandRef.current = false;
      }
    },
    [
      agents,
      client,
      coordinatorAgent,
      settings?.voiceOverrideModel,
      settings?.voiceOverrideProviderId,
      settings?.voiceOverrideReasoningEffort,
      stopSpeakingReply,
      strings.voiceNoAgentReady,
      strings.voiceSendFailed,
      strings.voiceWakeCommandPrompt,
    ],
  );

  const stopAndTranscribeCommandNative = useCallback(async () => {
    const capture = captureSession.current;
    if (!client || !capture) return;
    const hostSession = hostSessionRef.current;
    const sessionEpoch = hudSessionEpochRef.current;
    const transcribeSeq = ++transcribeSeqRef.current;
    const isStillValid = () =>
      captureSession.current === capture &&
      mountedRef.current &&
      modalOpenRef.current &&
      hostSessionRef.current === hostSession &&
      hudSessionEpochRef.current === sessionEpoch;
    const recorder = nativeRecorderRef.current;
    let recordedUri: string | null = null;
    recordingRef.current = false;
    setRecording(false);
    transcribingRef.current = true;
    setTranscribing(true);
    try {
      await recorder.stop();
      recordedUri = recorder.uri ?? null;
      if (!recordedUri || !isStillValid()) return;
      const buf = await new ExpoFile(recordedUri).arrayBuffer();
      if (!isStillValid()) return;
      if (buf.byteLength === 0) {
        setErrorText(strings.voiceEmptyRecording);
        return;
      }
      const nativeMime = getNativeAudioMime(recordedUri);
      const res = await client.transcribeVoice(bytesToBase64(new Uint8Array(buf)), nativeMime);
      if (!isStillValid()) return;
      if (!res.ok) {
        setErrorText(res.error || strings.voiceTranscribeFailed);
        return;
      }
      const { command } = parseWakePhrase(res.transcript);
      const finalCmd = command || res.transcript.trim();
      if (!finalCmd) {
        setErrorText(strings.voiceNoSpeechRetry);
        return;
      }
      await dispatchVoiceCommand(finalCmd);
    } catch (err) {
      if (isStillValid()) {
        setErrorText(err instanceof Error ? err.message : strings.voiceTranscribeFailed);
      }
    } finally {
      if (recordedUri) {
        try {
          new ExpoFile(recordedUri).delete();
        } catch {
          // Ignore temp audio cleanup error
        }
      }
      if (!recordingRef.current) {
        activeRecordingModeRef.current = false;
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
      }
      if (mountedRef.current && transcribeSeqRef.current === transcribeSeq) {
        transcribingRef.current = false;
        setTranscribing(false);
      }
    }
  }, [
    client,
    dispatchVoiceCommand,
    strings.voiceEmptyRecording,
    strings.voiceNoSpeechRetry,
    strings.voiceTranscribeFailed,
  ]);

  const stopActiveRecording = useCallback(() => {
    if (commandTimerRef.current) {
      clearTimeout(commandTimerRef.current);
      commandTimerRef.current = null;
    }
    if (Platform.OS === "web") {
      if (webRecorderRef.current && webRecorderRef.current.state === "recording") {
        recordingRef.current = false;
        setRecording(false);
        transcribingRef.current = true;
        setTranscribing(true);
        webRecorderRef.current.stop();
      } else {
        recordingRef.current = false;
        setRecording(false);
      }
      return;
    }
    if (nativeRecorderRef.current.isRecording) {
      void stopAndTranscribeCommandNative();
    } else {
      recordingRef.current = false;
      setRecording(false);
    }
  }, [stopAndTranscribeCommandNative]);

  const abortActiveRecording = useCallback(() => {
    if (openAutoRecordTimerRef.current) {
      clearTimeout(openAutoRecordTimerRef.current);
      openAutoRecordTimerRef.current = null;
    }
    if (commandTimerRef.current) {
      clearTimeout(commandTimerRef.current);
      commandTimerRef.current = null;
    }
    if (Platform.OS === "web") {
      const rec = webRecorderRef.current;
      if (rec) {
        rec.ondataavailable = null;
        rec.onstop = null;
        if (rec.state === "recording") {
          try {
            rec.stop();
          } catch {
            // Ignore stop error while aborting
          }
        }
        webRecorderRef.current = null;
      }
      const stream = webStreamRef.current;
      if (stream) {
        for (const tr of stream.getTracks()) {
          tr.stop();
        }
        webStreamRef.current = null;
      }
    } else {
      // Standby and in-flight transcription each stop and clean up their own slice.
      const recorder = nativeRecorderRef.current;
      const needsAudioModeReset = activeRecordingModeRef.current;
      activeRecordingModeRef.current = false;
      if (recordingRef.current && recorder.isRecording) {
        const uri = recorder.uri;
        void recorder
          .stop()
          .then(() => {
            if (uri) new ExpoFile(uri).delete();
          })
          .catch(() => {})
          .finally(() => {
            void setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
            }).catch(() => {});
          });
      } else if (needsAudioModeReset) {
        void setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
      }
    }
    recordingRef.current = false;
    transcribingRef.current = false;
    setRecording(false);
    setTranscribing(false);
  }, []);

  // A grant or transcript started before a PIN prompt must stay invalid after it closes.
  useLayoutEffect(() => {
    captureSession.current = inputBlocked ? null : Symbol();
    if (inputBlocked) abortActiveRecording();
  }, [abortActiveRecording, inputBlocked]);

  const startCommandRecording = useCallback(
    async (prefilledCommand?: string) => {
      const capture = captureSession.current;
      if (!client || !capture) return;
      const hostSession = hostSessionRef.current;

      if (prefilledCommand && prefilledCommand.trim().length >= 2) {
        await dispatchVoiceCommand(prefilledCommand.trim());
        return;
      }
      if (startingRecordingRef.current || recordingRef.current || transcribingRef.current) return;
      startingRecordingRef.current = true;
      try {
        const sessionEpoch = await stopSpeakingReply();
        const isStillValid = () =>
          captureSession.current === capture &&
          mountedRef.current &&
          modalOpenRef.current &&
          hostSessionRef.current === hostSession &&
          hudSessionEpochRef.current === sessionEpoch;
        if (!isStillValid()) return;

        setErrorText(null);
        triggerHaptic("light");

        if (Platform.OS !== "web") {
          try {
            const perm = await requestRecordingPermissionsAsync();
            if (!isStillValid()) return;
            if (!perm.granted) {
              setErrorText(strings.voiceMicPermissionRequired);
              return;
            }
            await setAudioModeAsync({
              allowsRecording: true,
              playsInSilentMode: true,
            });
            activeRecordingModeRef.current = true;
            if (!isStillValid()) {
              activeRecordingModeRef.current = false;
              await setAudioModeAsync({
                allowsRecording: false,
                playsInSilentMode: true,
              }).catch(() => {});
              return;
            }
            await nativeRecorderRef.current.prepareToRecordAsync();
            if (!isStillValid()) {
              activeRecordingModeRef.current = false;
              await setAudioModeAsync({
                allowsRecording: false,
                playsInSilentMode: true,
              }).catch(() => {});
              return;
            }
            nativeRecorderRef.current.record();
            recordingRef.current = true;
            setRecording(true);
            commandTimerRef.current = setTimeout(() => {
              commandTimerRef.current = null;
              if (isStillValid() && nativeRecorderRef.current.isRecording) {
                void stopAndTranscribeCommandNative();
              }
            }, 10_000);
          } catch (err) {
            activeRecordingModeRef.current = false;
            await setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
            }).catch(() => {});
            if (isStillValid()) {
              recordingRef.current = false;
              setRecording(false);
              setErrorText(err instanceof Error ? err.message : strings.voiceMicStartFailed);
            }
          }
          return;
        }

        const webGlobals = globalThis as unknown as WebHostGlobals;
        if (!webGlobals.navigator?.mediaDevices?.getUserMedia || !webGlobals.MediaRecorder) {
          setErrorText(strings.voiceWebHttpsRequired);
          return;
        }
        try {
          const stream = await webGlobals.navigator.mediaDevices.getUserMedia({ audio: true });
          if (!isStillValid()) {
            for (const tr of stream.getTracks()) tr.stop();
            return;
          }
          webStreamRef.current = stream;
          const isSupported = webGlobals.MediaRecorder.isTypeSupported?.bind(webGlobals.MediaRecorder);
          const chosenMime = isSupported
            ? (["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => isSupported(m)) ?? "")
            : "";
          const recorder = chosenMime
            ? new webGlobals.MediaRecorder(stream, { mimeType: chosenMime })
            : new webGlobals.MediaRecorder(stream);
          webRecorderRef.current = recorder;
          recordingRef.current = true;
          setRecording(true);
          const chunkPromises: Array<Promise<Uint8Array>> = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) {
              chunkPromises.push(ev.data.arrayBuffer().then((ab) => new Uint8Array(ab)));
            }
          };
          recorder.onstop = async () => {
            for (const tr of stream.getTracks()) tr.stop();
            if (webStreamRef.current === stream) webStreamRef.current = null;
            if (webRecorderRef.current === recorder) webRecorderRef.current = null;
            if (!isStillValid()) return;
            const transcribeSeq = ++transcribeSeqRef.current;
            recordingRef.current = false;
            setRecording(false);
            transcribingRef.current = true;
            setTranscribing(true);
            try {
              const buffers = await Promise.all(chunkPromises);
              if (!isStillValid()) return;
              const totalLen = buffers.reduce((sum, item) => sum + item.length, 0);
              if (totalLen === 0) {
                setErrorText(strings.voiceEmptyRecordingRetry);
                return;
              }
              const merged = new Uint8Array(totalLen);
              let offset = 0;
              for (const chunk of buffers) {
                merged.set(chunk, offset);
                offset += chunk.length;
              }
              const mimeType = recorder.mimeType || chosenMime || "audio/webm";
              const res = await client.transcribeVoice(bytesToBase64(merged), mimeType);
              if (!isStillValid()) return;
              if (!res.ok) {
                setErrorText(res.error || strings.voiceTranscribeFailed);
                return;
              }
              const { command } = parseWakePhrase(res.transcript);
              const finalCmd = command || res.transcript.trim();
              if (!finalCmd) {
                setErrorText(strings.voiceNoSpeechDetected);
                return;
              }
              await dispatchVoiceCommand(finalCmd);
            } catch (err) {
              if (isStillValid()) {
                setErrorText(err instanceof Error ? err.message : strings.voiceTranscribeFailed);
              }
            } finally {
              if (mountedRef.current && transcribeSeqRef.current === transcribeSeq) {
                transcribingRef.current = false;
                setTranscribing(false);
              }
            }
          };
          recorder.start();
          commandTimerRef.current = setTimeout(() => {
            commandTimerRef.current = null;
            if (isStillValid() && recorder.state === "recording") {
              recorder.stop();
            }
          }, 10_000);
        } catch (err) {
          if (isStillValid()) {
            recordingRef.current = false;
            setRecording(false);
            setErrorText(err instanceof Error ? err.message : strings.voiceMicDenied);
          }
        }
      } finally {
        startingRecordingRef.current = false;
      }
    },
    [
      client,
      dispatchVoiceCommand,
      stopAndTranscribeCommandNative,
      stopSpeakingReply,
      strings.voiceEmptyRecordingRetry,
      strings.voiceMicDenied,
      strings.voiceMicPermissionRequired,
      strings.voiceMicStartFailed,
      strings.voiceNoSpeechDetected,
      strings.voiceTranscribeFailed,
      strings.voiceWebHttpsRequired,
    ],
  );

  const dispatchVoiceCommandRef = useRef(dispatchVoiceCommand);
  dispatchVoiceCommandRef.current = dispatchVoiceCommand;
  const startCommandRecordingRef = useRef(startCommandRecording);
  startCommandRecordingRef.current = startCommandRecording;
  const isChatVoiceActiveRef = useRef(isChatVoiceActive);
  isChatVoiceActiveRef.current = isChatVoiceActive;

  // Hands-Free "Hai Sap" Standby Loop while mobile app is foreground active, unlocked, and Standby is ON
  useLayoutEffect(() => {
    if (!standbyEnabled || !client || Platform.OS === "web" || inputBlocked || !appIsActive) {
      return;
    }

    let cancelled = false;
    let loopTimer: ReturnType<typeof setTimeout> | null = null;
    let activeSleepResolve: (() => void) | null = null;

    const sleepAbortable = (ms: number): Promise<void> =>
      new Promise<void>((resolve) => {
        if (cancelled) {
          resolve();
          return;
        }
        const finish = () => {
          if (activeSleepResolve === finish) {
            activeSleepResolve = null;
          }
          resolve();
        };
        activeSleepResolve = finish;
        loopTimer = setTimeout(finish, ms);
      });

    const runStandbySlice = async () => {
      if (cancelled || !standbyEnabledRef.current || AppState.currentState !== "active") return;
      if (
        standbyBusyRef.current ||
        startingRecordingRef.current ||
        recordingRef.current ||
        transcribingRef.current ||
        thinkingRef.current ||
        speakingRef.current ||
        isChatVoiceActiveRef.current() ||
        nativeRecorderRef.current.isRecording
      ) {
        loopTimer = setTimeout(() => void runStandbySlice(), 1500);
        return;
      }

      standbyBusyRef.current = true;
      let standbyUri: string | null = null;
      try {
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted || cancelled || AppState.currentState !== "active") {
          if (!perm.granted) {
            setStandbyEnabled(false);
          }
          return;
        }
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
        await nativeRecorderRef.current.prepareToRecordAsync();
        if (
          cancelled ||
          !standbyEnabledRef.current ||
          recordingRef.current ||
          AppState.currentState !== "active"
        ) {
          return;
        }
        nativeRecorderRef.current.record();

        let sawFiniteMetering = false;
        let peakDb = -Infinity;
        const sampleMetering = () => {
          try {
            const st = nativeRecorderRef.current.getStatus();
            if (typeof st?.metering === "number" && Number.isFinite(st.metering)) {
              sawFiniteMetering = true;
              if (st.metering > peakDb) {
                peakDb = st.metering;
              }
            }
          } catch {
            // Ignore metering read errors on unsupported platforms
          }
        };

        for (let step = 0; step < 7; step += 1) {
          await sleepAbortable(430);
          if (
            cancelled ||
            !standbyEnabledRef.current ||
            recordingRef.current ||
            AppState.currentState !== "active"
          ) {
            break;
          }
          sampleMetering();
        }
        sampleMetering();

        if (
          cancelled ||
          !standbyEnabledRef.current ||
          recordingRef.current ||
          AppState.currentState !== "active"
        ) {
          if (nativeRecorderRef.current.isRecording && !recordingRef.current) {
            await nativeRecorderRef.current.stop().catch(() => {});
            standbyUri = nativeRecorderRef.current.uri ?? null;
          }
          return;
        }

        if (nativeRecorderRef.current.isRecording) {
          await nativeRecorderRef.current.stop();
          standbyUri = nativeRecorderRef.current.uri ?? null;
          // Skip Whisper upload entirely when metering confirms pure ambient silence
          if (sawFiniteMetering && peakDb < STANDBY_SILENCE_THRESHOLD_DB) {
            return;
          }
          if (standbyUri) {
            const buf = await new ExpoFile(standbyUri).arrayBuffer();
            if (
              buf.byteLength > 1000 &&
              !cancelled &&
              !recordingRef.current &&
              !isChatVoiceActiveRef.current()
            ) {
              const res = await client.transcribeVoice(
                bytesToBase64(new Uint8Array(buf)),
                getNativeAudioMime(standbyUri),
                {
                  prompt: "Hai Sap, Hey Sap",
                },
              );
              if (res.ok && res.transcript && !cancelled) {
                const { matchedWake, command } = parseWakePhrase(res.transcript);
                if (matchedWake) {
                  triggerHaptic("success");
                  hudSessionEpochRef.current += 1;
                  modalOpenRef.current = true;
                  setModalOpen(true);
                  if (command.length >= 2) {
                    await dispatchVoiceCommandRef.current(command);
                  } else {
                    await startCommandRecordingRef.current();
                  }
                }
              }
            }
          }
        }
      } catch {
        // Ignore transient slice errors and retry
      } finally {
        if (standbyUri) {
          try {
            new ExpoFile(standbyUri).delete();
          } catch {
            // Ignore temp standby audio cleanup error
          }
        }
        standbyBusyRef.current = false;
        if (
          (cancelled || !standbyEnabledRef.current) &&
          !recordingRef.current &&
          !isChatVoiceActiveRef.current()
        ) {
          await setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          }).catch(() => {});
        }
        if (!cancelled && standbyEnabledRef.current && AppState.currentState === "active") {
          loopTimer = setTimeout(() => void runStandbySlice(), 750);
        }
      }
    };

    loopTimer = setTimeout(() => void runStandbySlice(), 600);

    return () => {
      cancelled = true;
      if (loopTimer) clearTimeout(loopTimer);
      activeSleepResolve?.();
      activeSleepResolve = null;
    };
  }, [appIsActive, client, inputBlocked, standbyEnabled]);

  const openVoiceHud = useCallback(() => {
    if (!host || !client || !captureSession.current) return;
    triggerHaptic("medium");
    if (openAutoRecordTimerRef.current) {
      clearTimeout(openAutoRecordTimerRef.current);
      openAutoRecordTimerRef.current = null;
    }
    const hostSession = hostSessionRef.current;
    const openEpoch = ++hudSessionEpochRef.current;
    modalOpenRef.current = true;
    setModalOpen(true);
    if (
      !startingRecordingRef.current &&
      !recordingRef.current &&
      !transcribingRef.current &&
      !thinkingRef.current
    ) {
      openAutoRecordTimerRef.current = setTimeout(() => {
        openAutoRecordTimerRef.current = null;
        if (
          mountedRef.current &&
          modalOpenRef.current &&
          hostSessionRef.current === hostSession &&
          hudSessionEpochRef.current === openEpoch
        ) {
          void startCommandRecording();
        }
      }, 220);
    }
  }, [client, host, startCommandRecording]);

  const handleCloseVoiceHud = useCallback(() => {
    if (openAutoRecordTimerRef.current) {
      clearTimeout(openAutoRecordTimerRef.current);
      openAutoRecordTimerRef.current = null;
    }
    hudSessionEpochRef.current += 1;
    transcribeSeqRef.current += 1;
    thinkingRef.current = false;
    activeCoordinatorIdRef.current = null;
    activeMessageIdRef.current = null;
    streamingRawContentRef.current = "";
    setThinking(false);
    abortActiveRecording();
    void stopSpeakingReply();
    modalOpenRef.current = false;
    setModalOpen(false);
  }, [abortActiveRecording, stopSpeakingReply]);

  useEffect(() => {
    if (pinLocked && modalOpen) {
      handleCloseVoiceHud();
    }
  }, [handleCloseVoiceHud, modalOpen, pinLocked]);

  const hudContextValue = useMemo<MobileVoiceHudContextValue>(
    () => ({
      standbyEnabled,
      modalOpen,
      openVoiceHud,
    }),
    [modalOpen, openVoiceHud, standbyEnabled],
  );

  const statusText = recording
    ? strings.voiceStatusListening
    : transcribing
      ? strings.voiceStatusTranscribing
      : thinking
        ? toolBadges[toolBadges.length - 1] || strings.voiceStatusThinking
        : speaking
          ? strings.voiceStatusSpeaking
          : standbyEnabled
            ? strings.voiceStatusStandby
            : strings.voiceStatusIdle;

  const spectralState: MobileSpectralState =
    recording || transcribing ? "listening" : thinking ? "thinking" : speaking ? "speaking" : "standby";

  return (
    <MobileVoiceHudContext.Provider value={hudContextValue}>
      {children}
      {/* Present one unlock dialog from the active native modal layer. */}
      {!hudVisible ? adminUnlockModal : null}
      <Modal
        visible={hudVisible}
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={handleCloseVoiceHud}
      >
        <SafeAreaProvider>
          <KeyboardAvoidingView
            style={styles.flexOne}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
          >
            <SafeAreaView style={styles.fullScreenVoid} edges={["top", "bottom"]}>
              {/* Zone 1: Minimal Obsidian Top Header (Zero Clutter) */}
              <View style={styles.topHeaderRow}>
                <View style={styles.agentPillChip}>
                  <View style={styles.avatarCropCircle}>
                    {coordinatorAgent ? (
                      <MobileBotAvatar
                        color={
                          coordinatorAgent.chatColor ||
                          MOBILE_ACCENT_HEX[coordinatorAgent.accent] ||
                          "#00E5FF"
                        }
                        shape={coordinatorAgent.avatarShape}
                        size={24}
                        running={thinking || speaking}
                      />
                    ) : (
                      <MobileIcon name="mic" size={14} color="#00E5FF" />
                    )}
                  </View>
                  <Text numberOfLines={1} style={styles.agentChipTitle}>
                    {coordinatorAgent
                      ? t("voiceModeSuffix", { name: coordinatorAgent.name })
                      : strings.voiceTitleFallback}
                  </Text>
                </View>

                <View style={styles.headerActions}>
                  {Platform.OS !== "web" ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={strings.voiceToggleStandbyA11y}
                      onPress={toggleStandby}
                      style={[
                        styles.standbyChip,
                        {
                          borderColor: standbyEnabled ? "#2CE58B55" : "#222738",
                          backgroundColor: standbyEnabled ? "#072017" : "#0D1018",
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.standbyDot,
                          { backgroundColor: standbyEnabled ? "#2CE58B" : "#868891" },
                        ]}
                      />
                      <Text style={[styles.standbyText, { color: standbyEnabled ? "#2CE58B" : "#9AA4B8" }]}>
                        {standbyEnabled ? strings.voiceStandbyOn : strings.voiceStandby}
                      </Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={strings.voiceTypeTextA11y}
                    onPress={() => setQuickTextOpen((v) => !v)}
                    style={styles.closeCircleBtn}
                  >
                    <MobileIcon name="keyboard" size={14} color={quickTextOpen ? "#00E5FF" : "#9AA4B8"} />
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={strings.voiceCloseModeA11y}
                    onPress={handleCloseVoiceHud}
                    style={styles.closeCircleBtn}
                  >
                    <MobileIcon name="x" size={15} color="#9AA4B8" />
                  </Pressable>
                </View>
              </View>

              {/* Zone 2: Breathable Editorial Copy Zone Strictly Above Wave */}
              <ScrollView
                style={styles.editorialScroll}
                contentContainerStyle={styles.editorialContent}
                keyboardShouldPersistTaps="handled"
              >
                {transcript ? <Text style={styles.userSpokenQuote}>“{transcript}”</Text> : null}

                {toolBadges.length > 0 ? (
                  <View style={styles.badgesWrap}>
                    {toolBadges.slice(-3).map((badge, idx) => (
                      <View key={`${badge}-${idx}`} style={styles.proofChip}>
                        <Text style={styles.proofChipText}>✓ {badge}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                {errorText ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{errorText}</Text>
                  </View>
                ) : null}

                {answerContent ? (
                  <View style={styles.answerZone}>
                    <MobileMarkdown content={answerContent} tone="onDarkBubble" />
                    {coordinatorAgent ? (
                      <Pressable
                        onPress={() => {
                          handleCloseVoiceHud();
                          router.push(`/chat/${encodeURIComponent(coordinatorAgent.id)}`);
                        }}
                        style={styles.openFullChatBtn}
                      >
                        <Text style={styles.openFullChatText}>
                          {t("voiceOpenFullChat", { name: coordinatorAgent.name })}
                        </Text>
                        <MobileIcon name="chevron-right" size={14} color="#9AA4B8" />
                      </Pressable>
                    ) : null}
                  </View>
                ) : (
                  <View style={styles.idleHeadlineWrap}>
                    <Text style={styles.mainEditorialPrompt}>{statusText}</Text>
                    <Text style={styles.subThinkerMeta}>{activeThinkerBadge}</Text>

                    {!thinking && !recording && !transcribing ? (
                      <View style={styles.hintsWrap}>
                        {[
                          strings.voiceHintResearch,
                          isVpsHost ? strings.voiceHintServerVps : strings.voiceHintServerMac,
                        ].map((sample) => (
                          <Pressable
                            key={sample}
                            onPress={() => void dispatchVoiceCommand(sample)}
                            style={styles.hintChip}
                          >
                            <Text style={styles.hintChipText}>“{sample}”</Text>
                          </Pressable>
                        ))}
                      </View>
                    ) : null}
                  </View>
                )}

                {hudVisible && coordinatorAgent ? (
                  <VoiceApprovals key={coordinatorAgent.id} agentId={coordinatorAgent.id} />
                ) : null}
              </ScrollView>

              {/* Zone 3: Dedicated Pure Spectral Horizon Runway (Zero Overlapping Text) */}
              <View style={styles.spectralRunway}>
                <SpectralHorizonMobile
                  state={spectralState}
                  level={recording ? 0.85 : speaking ? 0.8 : 0.42}
                  height={196}
                  bgColor="#030408"
                />
              </View>

              {/* Zone 4: Thumb-Friendly 3-Button Hands-Free Dock (+ Collapsible Quick Input) */}
              <View style={styles.thumbDock}>
                {quickTextOpen ? (
                  <View style={styles.quickInputBar}>
                    <TextInput
                      value={textDraft}
                      onChangeText={setTextDraft}
                      placeholder={strings.voiceQuickInputPlaceholder}
                      placeholderTextColor="#5C6478"
                      returnKeyType="send"
                      onSubmitEditing={() => {
                        const clean = textDraft.trim();
                        if (!clean) return;
                        setTextDraft("");
                        setQuickTextOpen(false);
                        void dispatchVoiceCommand(clean);
                      }}
                      style={styles.composerInput}
                    />
                    <MotionPressable
                      accessibilityRole="button"
                      accessibilityLabel={strings.voiceSendTextA11y}
                      haptic="light"
                      disabled={!textDraft.trim() || thinking}
                      onPress={() => {
                        const clean = textDraft.trim();
                        if (!clean) return;
                        setTextDraft("");
                        setQuickTextOpen(false);
                        void dispatchVoiceCommand(clean);
                      }}
                      style={[styles.sendBtn, { backgroundColor: textDraft.trim() ? "#F5F7FA" : "#121520" }]}
                    >
                      <MobileIcon
                        name="arrow-up"
                        size={16}
                        color={textDraft.trim() ? "#05060A" : "#5C6478"}
                      />
                    </MotionPressable>
                  </View>
                ) : null}

                <View style={styles.controlsCircleRow}>
                  <View style={styles.ctrlCol}>
                    <MotionPressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        speaking ? strings.voiceStopSpeechA11y : strings.voiceTurnOffStandbyA11y
                      }
                      haptic="light"
                      onPress={() => {
                        if (speaking) {
                          void stopSpeakingReply();
                        } else if (recording) {
                          stopActiveRecording();
                        } else {
                          toggleStandby();
                        }
                      }}
                      style={[styles.secondaryCircleBtn, speaking && styles.warnCircleBtn]}
                    >
                      <MobileIcon
                        name={speaking ? "x" : "mic"}
                        size={20}
                        color={speaking ? "#F59E0B" : "#CBD3E1"}
                      />
                    </MotionPressable>
                    <Text style={styles.ctrlLabel}>
                      {speaking ? strings.voiceMute : strings.voiceStandby}
                    </Text>
                  </View>

                  <View style={styles.ctrlCol}>
                    <MotionPressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        recording ? strings.voiceFinishSpeakA11y : strings.voiceStartSpeakA11y
                      }
                      haptic="medium"
                      disabled={transcribing}
                      onPress={() => {
                        if (recording) {
                          stopActiveRecording();
                        } else {
                          void startCommandRecording();
                        }
                      }}
                      style={[
                        styles.primaryCircleBtn,
                        recording && { backgroundColor: "#2CE58B" },
                        thinking && { backgroundColor: "#F59E0B" },
                      ]}
                    >
                      {transcribing || thinking ? (
                        <ActivityIndicator color="#05060A" size="small" />
                      ) : (
                        <MobileIcon name={recording ? "arrow-up" : "mic"} size={22} color="#05060A" />
                      )}
                    </MotionPressable>
                    <Text style={styles.ctrlLabel}>
                      {recording
                        ? strings.send
                        : transcribing || thinking
                          ? strings.voiceProcess
                          : strings.voiceSpeak}
                    </Text>
                  </View>

                  <View style={styles.ctrlCol}>
                    <MotionPressable
                      accessibilityRole="button"
                      accessibilityLabel={strings.voiceCloseScreenA11y}
                      haptic="light"
                      onPress={handleCloseVoiceHud}
                      style={styles.closeCircleLargeBtn}
                    >
                      <MobileIcon name="x" size={20} color="#FF7B6B" />
                    </MotionPressable>
                    <Text style={styles.ctrlLabel}>{strings.close}</Text>
                  </View>
                </View>
              </View>
            </SafeAreaView>
          </KeyboardAvoidingView>
        </SafeAreaProvider>
        {hudVisible ? adminUnlockModal : null}
      </Modal>
    </MobileVoiceHudContext.Provider>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  triggerPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  triggerPillText: {
    fontSize: 11.5,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  fullScreenVoid: {
    flex: 1,
    backgroundColor: "#030408",
    justifyContent: "space-between",
  },
  topHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 10,
    gap: 10,
  },
  agentPillChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#0D1018",
    borderColor: "rgba(255,255,255,0.1)",
    borderWidth: 1,
    borderRadius: 999,
    paddingVertical: 5,
    paddingLeft: 6,
    paddingRight: 12,
    flexShrink: 1,
  },
  avatarCropCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  agentChipTitle: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#F5F7FA",
    flexShrink: 1,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  standbyChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  standbyDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
  },
  standbyText: {
    fontSize: 11,
    fontWeight: "600",
  },
  closeCircleBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "#0D1018",
    borderColor: "rgba(255,255,255,0.12)",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  editorialScroll: {
    flex: 1,
  },
  editorialContent: {
    paddingHorizontal: 22,
    paddingTop: 14,
    paddingBottom: 18,
    gap: 14,
  },
  userSpokenQuote: {
    fontSize: 14.5,
    fontWeight: "500",
    lineHeight: 21,
    color: "#768096",
  },
  badgesWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  proofChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "#0C1018",
    borderColor: "rgba(255,255,255,0.1)",
    borderWidth: 1,
  },
  proofChipText: {
    fontSize: 11.5,
    fontWeight: "500",
    color: "#00E5FF",
  },
  errorBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#240E12",
    borderColor: "#7F1D1D",
    borderWidth: 1,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: "600",
    color: "#FCA5A5",
  },
  answerZone: {
    gap: 12,
  },
  openFullChatBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "#0D1018",
  },
  openFullChatText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#E2E8F4",
  },
  idleHeadlineWrap: {
    gap: 10,
    paddingTop: 6,
  },
  mainEditorialPrompt: {
    fontSize: 20,
    fontWeight: "600",
    lineHeight: 28,
    color: "#F4F4F5",
  },
  subThinkerMeta: {
    fontSize: 12,
    fontWeight: "500",
    color: "#6F788C",
  },
  hintsWrap: {
    gap: 8,
    paddingTop: 10,
  },
  hintChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: "#0B0D14",
    borderColor: "rgba(255,255,255,0.1)",
    borderWidth: 1,
  },
  hintChipText: {
    fontSize: 12.5,
    fontWeight: "500",
    color: "#9AA4B8",
  },
  spectralRunway: {
    width: "100%",
    paddingVertical: 4,
    backgroundColor: "#030408",
  },
  thumbDock: {
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 14,
    backgroundColor: "#030408",
  },
  controlsCircleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingHorizontal: 12,
  },
  ctrlCol: {
    alignItems: "center",
    gap: 6,
  },
  secondaryCircleBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "#0E111A",
    borderColor: "rgba(255,255,255,0.14)",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  warnCircleBtn: {
    borderColor: "#F59E0B66",
    backgroundColor: "#261906",
  },
  primaryCircleBtn: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: "#F5F7FA",
    alignItems: "center",
    justifyContent: "center",
  },
  closeCircleLargeBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "#0E111A",
    borderColor: "#FF4D1A55",
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  ctrlLabel: {
    fontSize: 11.5,
    fontWeight: "500",
    color: "#9AA4B8",
  },
  quickInputBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  composerInput: {
    flex: 1,
    height: 40,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "#0B0D14",
    color: "#F5F7FA",
    paddingHorizontal: 16,
    fontSize: 13,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
});
