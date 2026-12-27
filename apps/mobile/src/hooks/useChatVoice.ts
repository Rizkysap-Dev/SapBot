import { extractSpokenForSpeech } from "@sapbot/contracts";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import { File as ExpoFile, Paths } from "expo-file-system";
import { type MutableRefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import type { SapBotMobileClient } from "../client";
import type { SapBotMobileStrings } from "../i18n";
import {
  base64ToBytes,
  bytesToBase64,
  getNativeAudioMime,
  type WebAudioStreamLike,
  type WebHostGlobals,
  type WebRecorderLike,
} from "../utils/chatHelpers";

export function useChatVoice({
  client,
  scopeKey,
  mountedRef,
  strings,
  onTranscript,
  onError,
  onVoiceActivityChange,
}: {
  client: SapBotMobileClient | null;
  scopeKey?: string | null;
  mountedRef: MutableRefObject<boolean>;
  strings: SapBotMobileStrings;
  onTranscript: (transcript: string) => void;
  onError: (msg: string | null) => void;
  onVoiceActivityChange?: (busy: boolean) => void;
}) {
  const [dictating, setDictating] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const clientRef = useRef(client);
  clientRef.current = client;
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    const busy = Boolean(dictating || transcribingVoice || speakingMessageId);
    onVoiceActivityChange?.(busy);
    return () => {
      onVoiceActivityChange?.(false);
    };
  }, [dictating, transcribingVoice, speakingMessageId, onVoiceActivityChange]);

  const dictationSessionRef = useRef(0);
  const startingSessionRef = useRef<number | null>(null);
  const activeDictationSessionRef = useRef<number | null>(null);
  const transcribingSessionRef = useRef<number | null>(null);
  const nativeAudioRecordingModeRef = useRef(false);
  const speechReqSeqRef = useRef(0);
  const lastSpeechFileRef = useRef<ExpoFile | null>(null);
  const webSpeechAudioRef = useRef<{
    pause: () => void;
    onended: (() => void) | null;
    onerror: (() => void) | null;
  } | null>(null);

  const chatAudioPlayer = useAudioPlayer(null);
  const chatAudioStatus = useAudioPlayerStatus(chatAudioPlayer);
  const chatPlayerRef = useRef(chatAudioPlayer);
  chatPlayerRef.current = chatAudioPlayer;

  const dictationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dictationRecorderRef = useRef<WebRecorderLike | null>(null);
  const dictationStreamRef = useRef<WebAudioStreamLike | null>(null);
  const nativeAudioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const nativeRecorderRef = useRef(nativeAudioRecorder);
  nativeRecorderRef.current = nativeAudioRecorder;

  const resetNativeAudioModeIfIdle = useCallback(async () => {
    if (Platform.OS === "web") return;
    if (startingSessionRef.current !== null || activeDictationSessionRef.current !== null) return;
    if (!nativeAudioRecordingModeRef.current && !nativeRecorderRef.current.isRecording) return;
    nativeAudioRecordingModeRef.current = false;
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
    }).catch(() => {});
  }, []);

  const cleanupSpeechCacheFile = useCallback(() => {
    const prev = lastSpeechFileRef.current;
    lastSpeechFileRef.current = null;
    if (prev) {
      try {
        prev.delete();
      } catch {
        // Ignore cleanup errors
      }
    }
  }, []);

  const stopChatSpeech = useCallback(() => {
    speechReqSeqRef.current += 1;
    if (Platform.OS === "web") {
      const webAudio = webSpeechAudioRef.current;
      if (webAudio) {
        webAudio.onended = null;
        webAudio.onerror = null;
        try {
          webAudio.pause();
        } catch {
          // Ignore pause error
        }
        webSpeechAudioRef.current = null;
      }
      const webGlobals = globalThis as unknown as WebHostGlobals;
      try {
        webGlobals.speechSynthesis?.cancel();
      } catch {
        // Ignore speechSynthesis cancel error
      }
    } else {
      try {
        chatPlayerRef.current.pause();
      } catch {
        // Ignore audio player pause error
      }
      cleanupSpeechCacheFile();
    }
    if (mountedRef.current) {
      setSpeakingMessageId(null);
    }
  }, [cleanupSpeechCacheFile, mountedRef]);

  useEffect(() => {
    if (chatAudioStatus.didJustFinish) {
      cleanupSpeechCacheFile();
      if (mountedRef.current) {
        setSpeakingMessageId(null);
      }
    }
  }, [chatAudioStatus.didJustFinish, cleanupSpeechCacheFile, mountedRef]);

  const cleanupVoiceResources = useCallback(() => {
    const hadNativeRecording =
      Platform.OS !== "web" && (nativeRecorderRef.current.isRecording || nativeAudioRecordingModeRef.current);

    stopChatSpeech();
    dictationSessionRef.current += 1;
    startingSessionRef.current = null;
    activeDictationSessionRef.current = null;
    transcribingSessionRef.current = null;

    if (dictationTimerRef.current) {
      clearTimeout(dictationTimerRef.current);
      dictationTimerRef.current = null;
    }

    const webRecorder = dictationRecorderRef.current;
    dictationRecorderRef.current = null;
    if (webRecorder) {
      webRecorder.ondataavailable = null;
      webRecorder.onstop = null;
      if (webRecorder.state === "recording") {
        try {
          webRecorder.stop();
        } catch {
          // Ignore recorder stop error during cleanup
        }
      }
    }
    const webStream = dictationStreamRef.current;
    dictationStreamRef.current = null;
    if (webStream) {
      for (const tr of webStream.getTracks()) tr.stop();
    }

    if (Platform.OS !== "web") {
      const recorder = nativeRecorderRef.current;
      if (recorder.isRecording) {
        void Promise.resolve(recorder.stop())
          .then(() => {
            const uri = recorder.uri;
            if (uri) {
              try {
                new ExpoFile(uri).delete();
              } catch {
                // Ignore temp audio cleanup error
              }
            }
          })
          .catch(() => {});
      }
      if (hadNativeRecording) {
        nativeAudioRecordingModeRef.current = false;
        void setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
      }
    }

    if (mountedRef.current) {
      setDictating(false);
      setTranscribingVoice(false);
    }
  }, [mountedRef, stopChatSpeech]);

  useLayoutEffect(() => {
    return () => {
      cleanupVoiceResources();
    };
  }, [scopeKey, client, cleanupVoiceResources]);

  const stopAndTranscribeNative = useCallback(
    async (sessionOverride?: number) => {
      const session = sessionOverride ?? activeDictationSessionRef.current;
      if (session === null || transcribingSessionRef.current === session) return;
      if (dictationSessionRef.current !== session) return;

      const activeClient = clientRef.current;
      const recorder = nativeRecorderRef.current;
      const isCurrent = () => mountedRef.current && dictationSessionRef.current === session;

      activeDictationSessionRef.current = null;
      transcribingSessionRef.current = session;
      let recordedUri: string | null = null;
      if (mountedRef.current) {
        setTranscribingVoice(true);
      }

      try {
        await recorder.stop();
        recordedUri = recorder.uri ?? null;
        if (!activeClient || !recordedUri || !isCurrent()) return;
        const buf = await new ExpoFile(recordedUri).arrayBuffer();
        if (!isCurrent()) return;
        if (buf.byteLength === 0) {
          onErrorRef.current(strings.chatVoiceEmpty);
          return;
        }
        const nativeMime = getNativeAudioMime(recordedUri);
        const res = await activeClient.transcribeVoice(bytesToBase64(new Uint8Array(buf)), nativeMime);
        if (!isCurrent()) return;
        if (res.transcript) {
          onTranscriptRef.current(res.transcript);
        } else if (!res.ok && res.error) {
          onErrorRef.current(res.error);
        }
      } catch (err) {
        if (isCurrent()) {
          onErrorRef.current(err instanceof Error ? err.message : strings.chatTranscribeFailed);
        }
      } finally {
        if (recordedUri) {
          try {
            new ExpoFile(recordedUri).delete();
          } catch {
            // Ignore temp audio cleanup error
          }
        }
        if (transcribingSessionRef.current === session) {
          transcribingSessionRef.current = null;
        }
        await resetNativeAudioModeIfIdle();
        if (isCurrent()) {
          setDictating(false);
          setTranscribingVoice(false);
        }
      }
    },
    [mountedRef, resetNativeAudioModeIfIdle, strings.chatTranscribeFailed, strings.chatVoiceEmpty],
  );

  useEffect(() => {
    if (Platform.OS === "web") return;
    const sub = AppState.addEventListener("change", (nextState) => {
      const activeSession = activeDictationSessionRef.current;
      if (nextState === "background" && activeSession !== null && nativeRecorderRef.current.isRecording) {
        if (dictationTimerRef.current) {
          clearTimeout(dictationTimerRef.current);
          dictationTimerRef.current = null;
        }
        void stopAndTranscribeNative(activeSession);
      }
    });
    return () => {
      sub.remove();
    };
  }, [stopAndTranscribeNative]);

  const handleVoiceDictation = useCallback(async () => {
    const activeClient = clientRef.current;
    if (
      !activeClient ||
      transcribingVoice ||
      transcribingSessionRef.current !== null ||
      startingSessionRef.current !== null
    ) {
      return;
    }

    if (dictating || activeDictationSessionRef.current !== null) {
      if (dictationTimerRef.current) {
        clearTimeout(dictationTimerRef.current);
        dictationTimerRef.current = null;
      }
      if (Platform.OS === "web") {
        const recorder = dictationRecorderRef.current;
        if (recorder && recorder.state === "recording") {
          transcribingSessionRef.current = activeDictationSessionRef.current;
          setTranscribingVoice(true);
          recorder.stop();
        } else {
          activeDictationSessionRef.current = null;
          dictationRecorderRef.current = null;
          if (dictationStreamRef.current) {
            for (const tr of dictationStreamRef.current.getTracks()) tr.stop();
            dictationStreamRef.current = null;
          }
          setDictating(false);
        }
      } else if (nativeRecorderRef.current.isRecording && activeDictationSessionRef.current !== null) {
        await stopAndTranscribeNative(activeDictationSessionRef.current);
      } else {
        activeDictationSessionRef.current = null;
        await resetNativeAudioModeIfIdle();
        setDictating(false);
      }
      return;
    }

    const session = ++dictationSessionRef.current;
    const isCurrent = () => mountedRef.current && dictationSessionRef.current === session;

    if (Platform.OS !== "web") {
      startingSessionRef.current = session;
      let audioModeEnabled = false;
      try {
        const perm = await requestRecordingPermissionsAsync();
        if (!isCurrent()) return;
        if (!perm.granted) {
          onErrorRef.current(strings.chatMicPermDictation);
          return;
        }
        nativeAudioRecordingModeRef.current = true;
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
        audioModeEnabled = true;
        if (!isCurrent()) return;
        onErrorRef.current(null);
        await nativeRecorderRef.current.prepareToRecordAsync();
        if (!isCurrent()) return;
        nativeRecorderRef.current.record();
        activeDictationSessionRef.current = session;
        setDictating(true);
        dictationTimerRef.current = setTimeout(() => {
          dictationTimerRef.current = null;
          if (isCurrent() && nativeRecorderRef.current.isRecording) {
            void stopAndTranscribeNative(session);
          }
        }, 60_000);
      } catch (err) {
        if (isCurrent()) {
          setDictating(false);
          onErrorRef.current(err instanceof Error ? err.message : strings.chatDictationStartFailed);
        }
      } finally {
        if (startingSessionRef.current === session) {
          startingSessionRef.current = null;
        }
        if (audioModeEnabled && activeDictationSessionRef.current !== session) {
          await resetNativeAudioModeIfIdle();
        }
      }
      return;
    }

    const webGlobals = globalThis as unknown as WebHostGlobals;
    if (!webGlobals.navigator?.mediaDevices?.getUserMedia || !webGlobals.MediaRecorder) {
      onErrorRef.current(strings.chatWebRecordUnsupported);
      return;
    }
    let acquiredStream: WebAudioStreamLike | null = null;
    startingSessionRef.current = session;
    try {
      onErrorRef.current(null);
      const stream = await webGlobals.navigator.mediaDevices.getUserMedia({ audio: true });
      acquiredStream = stream;
      if (!isCurrent()) {
        for (const tr of stream.getTracks()) tr.stop();
        return;
      }
      dictationStreamRef.current = stream;
      const isSupported = webGlobals.MediaRecorder.isTypeSupported?.bind(webGlobals.MediaRecorder);
      const chosenMime = isSupported
        ? (["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => isSupported(m)) ?? "")
        : "";
      const recorder = chosenMime
        ? new webGlobals.MediaRecorder(stream, { mimeType: chosenMime })
        : new webGlobals.MediaRecorder(stream);
      dictationRecorderRef.current = recorder;
      activeDictationSessionRef.current = session;
      setDictating(true);
      const chunkPromises: Array<Promise<Uint8Array>> = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          chunkPromises.push(ev.data.arrayBuffer().then((ab) => new Uint8Array(ab)));
        }
      };
      recorder.onstop = async () => {
        for (const tr of stream.getTracks()) tr.stop();
        if (dictationStreamRef.current === stream) {
          dictationStreamRef.current = null;
        }
        if (dictationRecorderRef.current === recorder) {
          dictationRecorderRef.current = null;
        }
        if (activeDictationSessionRef.current === session) {
          activeDictationSessionRef.current = null;
        }
        if (!isCurrent()) return;
        transcribingSessionRef.current = session;
        setTranscribingVoice(true);
        try {
          const buffers = await Promise.all(chunkPromises);
          if (!isCurrent()) return;
          const totalLen = buffers.reduce((sum, item) => sum + item.length, 0);
          if (totalLen === 0) {
            onErrorRef.current(strings.chatVoiceEmptyRetry);
            return;
          }
          const merged = new Uint8Array(totalLen);
          let offset = 0;
          for (const chunk of buffers) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          const mimeType = recorder.mimeType || chosenMime || "audio/webm";
          const res = await activeClient.transcribeVoice(bytesToBase64(merged), mimeType);
          if (!isCurrent()) return;
          if (res.transcript) {
            onTranscriptRef.current(res.transcript);
          } else if (!res.ok && res.error) {
            onErrorRef.current(res.error);
          }
        } catch (err) {
          if (isCurrent()) {
            onErrorRef.current(err instanceof Error ? err.message : strings.chatTranscribeFailed);
          }
        } finally {
          if (transcribingSessionRef.current === session) {
            transcribingSessionRef.current = null;
          }
          if (isCurrent()) {
            setDictating(false);
            setTranscribingVoice(false);
          }
        }
      };
      recorder.start();
      dictationTimerRef.current = setTimeout(() => {
        dictationTimerRef.current = null;
        if (isCurrent() && recorder.state === "recording") {
          transcribingSessionRef.current = session;
          setTranscribingVoice(true);
          recorder.stop();
        }
      }, 60_000);
    } catch (err) {
      if (acquiredStream) {
        for (const tr of acquiredStream.getTracks()) tr.stop();
        if (dictationStreamRef.current === acquiredStream) {
          dictationStreamRef.current = null;
        }
      }
      if (activeDictationSessionRef.current === session) {
        activeDictationSessionRef.current = null;
      }
      if (isCurrent()) {
        setDictating(false);
        setTranscribingVoice(false);
        onErrorRef.current(err instanceof Error ? err.message : strings.chatMicDenied);
      }
    } finally {
      if (startingSessionRef.current === session) {
        startingSessionRef.current = null;
      }
    }
  }, [
    dictating,
    mountedRef,
    resetNativeAudioModeIfIdle,
    stopAndTranscribeNative,
    strings.chatDictationStartFailed,
    strings.chatMicDenied,
    strings.chatMicPermDictation,
    strings.chatTranscribeFailed,
    strings.chatVoiceEmptyRetry,
    strings.chatWebRecordUnsupported,
    transcribingVoice,
  ]);

  const handleSpeakMessage = useCallback(
    async (messageId: string, content: string) => {
      const activeClient = clientRef.current;
      if (!activeClient) return;
      if (speakingMessageId === messageId) {
        stopChatSpeech();
        return;
      }
      stopChatSpeech();
      const seq = ++speechReqSeqRef.current;
      onErrorRef.current(null);
      setSpeakingMessageId(messageId);
      try {
        const synth = await activeClient.synthesizeVoice(content);
        if (!mountedRef.current || speechReqSeqRef.current !== seq) return;
        if (synth.ok && synth.audioBase64) {
          const mime = synth.mimeType || "audio/mp4";
          if (Platform.OS === "web") {
            const webGlobals = globalThis as unknown as WebHostGlobals;
            if (webGlobals.Audio) {
              const audio = new webGlobals.Audio(`data:${mime};base64,${synth.audioBase64}`);
              webSpeechAudioRef.current = audio;
              audio.onended = () => {
                if (mountedRef.current && speechReqSeqRef.current === seq) {
                  setSpeakingMessageId(null);
                }
              };
              audio.onerror = () => {
                if (mountedRef.current && speechReqSeqRef.current === seq) {
                  setSpeakingMessageId(null);
                }
              };
              await audio.play();
              if (!mountedRef.current || speechReqSeqRef.current !== seq) {
                try {
                  audio.pause();
                } catch {
                  // Ignore pause error
                }
              }
              return;
            }
          } else {
            cleanupSpeechCacheFile();
            const ext = mime.includes("mpeg") || mime.includes("mp3") ? "mp3" : "m4a";
            const cacheFile = new ExpoFile(Paths.cache, `sapbot-chat-tts-${Date.now()}.${ext}`);
            cacheFile.write(base64ToBytes(synth.audioBase64));
            lastSpeechFileRef.current = cacheFile;
            await setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
            }).catch(() => {});
            if (!mountedRef.current || speechReqSeqRef.current !== seq) {
              cleanupSpeechCacheFile();
              return;
            }
            chatPlayerRef.current.replace(cacheFile.uri);
            chatPlayerRef.current.play();
            return;
          }
        }

        if (Platform.OS === "web") {
          const webGlobals = globalThis as unknown as WebHostGlobals;
          const cleanSpoken = extractSpokenForSpeech(content);
          if (cleanSpoken && webGlobals.speechSynthesis && webGlobals.SpeechSynthesisUtterance) {
            webGlobals.speechSynthesis.cancel();
            const utterance = new webGlobals.SpeechSynthesisUtterance(cleanSpoken);
            utterance.lang = synth.detectedLanguage === "en" ? "en-US" : "id-ID";
            utterance.onend = () => {
              if (mountedRef.current && speechReqSeqRef.current === seq) {
                setSpeakingMessageId(null);
              }
            };
            utterance.onerror = () => {
              if (mountedRef.current && speechReqSeqRef.current === seq) {
                setSpeakingMessageId(null);
              }
            };
            webGlobals.speechSynthesis.speak(utterance);
            return;
          }
        }

        if (mountedRef.current && speechReqSeqRef.current === seq) {
          setSpeakingMessageId(null);
          onErrorRef.current(strings.chatTtsUnavailable);
        }
      } catch (err) {
        if (mountedRef.current && speechReqSeqRef.current === seq) {
          setSpeakingMessageId(null);
          onErrorRef.current(err instanceof Error ? err.message : strings.chatSpeakFailed);
        }
      }
    },
    [
      cleanupSpeechCacheFile,
      mountedRef,
      speakingMessageId,
      stopChatSpeech,
      strings.chatSpeakFailed,
      strings.chatTtsUnavailable,
    ],
  );

  return {
    dictating,
    transcribingVoice,
    speakingMessageId,
    handleVoiceDictation,
    handleSpeakMessage,
    cleanupVoiceResources,
  };
}
