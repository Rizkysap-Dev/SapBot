import type { Agent, EstopStatus, MeetingNoteRecord } from "@sapbot/contracts";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { File as ExpoFile } from "expo-file-system";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
import { type SapBotMobileStrings, useI18n } from "../../i18n";
import type { SettingsStyles } from "../../styles/settingsStyles";
import type { HorizonPalette } from "../../theme";
import { bytesToBase64, getNativeAudioMime } from "../../utils/chatHelpers";
import { isAdminPinRequiredError } from "../agents/shared";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { MotionEntrance, MotionPressable } from "../MobileMotion";

interface EstopAndMeetingsSectionProps {
  client: SapBotMobileClient | null;
  agents: Agent[];
  estopStatus: EstopStatus | null;
  sessionAdminPin: string;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  onSetSessionAdminPin: (pin: string) => void;
  onEngageEstop: (reason?: string, adminPin?: string | null) => Promise<EstopStatus | null>;
  onReleaseEstop: (adminPin?: string | null) => Promise<EstopStatus | null>;
  sectionMode?: "all" | "estop" | "meetings";
}

const MAX_MEETING_DURATION_MS = 15 * 60 * 1000;
const MAX_MEETING_AUDIO_BYTES = 18 * 1024 * 1024;

export function EstopAndMeetingsSection({
  client,
  agents,
  estopStatus,
  sessionAdminPin,
  palette,
  strings,
  styles,
  onSetSessionAdminPin,
  onEngageEstop,
  onReleaseEstop,
  sectionMode = "all",
}: EstopAndMeetingsSectionProps) {
  const showEstop = sectionMode === "all" || sectionMode === "estop";
  const showMeetings = sectionMode === "all" || sectionMode === "meetings";
  const { language } = useI18n();
  const { setChatVoiceActive } = useHost();
  const isEn = language === "en";
  const [confirmRelease, setConfirmRelease] = useState(false);
  useEffect(() => setConfirmRelease(false), [client, estopStatus?.engagedAt]);
  const [estopBusy, setEstopBusy] = useState(false);
  const [estopPinDraft, setEstopPinDraft] = useState(sessionAdminPin);
  const [needsPinPrompt, setNeedsPinPrompt] = useState(false);
  const [estopError, setEstopError] = useState<string | null>(null);

  const [notes, setNotes] = useState<MeetingNoteRecord[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [meetingTitle, setMeetingTitle] = useState("");
  const [manualTranscript, setManualTranscript] = useState("");
  const [recording, setRecording] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [meetingError, setMeetingError] = useState<string | null>(null);

  const nativeRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderRef = useRef(nativeRecorder);
  recorderRef.current = nativeRecorder;
  const recordingRef = useRef(false);
  const maxDurationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const clientRef = useRef(client);
  clientRef.current = client;
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const meetingTitleRef = useRef(meetingTitle);
  meetingTitleRef.current = meetingTitle;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const sessionAdminPinRef = useRef(sessionAdminPin);
  sessionAdminPinRef.current = sessionAdminPin;

  const hostSessionRef = useRef(0);
  const loadNotesSeqRef = useRef(0);
  const meetingSessionRef = useRef(0);
  const startingMeetingSessionRef = useRef<number | null>(null);
  const activeMeetingSessionRef = useRef<number | null>(null);
  const summarizingSessionRef = useRef<number | null>(null);
  const estopBusySessionRef = useRef<number | null>(null);
  const deletingNoteIdsRef = useRef(new Set<string>());
  const nativeAudioRecordingModeRef = useRef(false);

  useEffect(() => {
    recordingRef.current = recording;
  }, [recording]);

  // Coordinate with standby wake-word voice listener so microphone sessions never collide.
  useEffect(() => {
    setChatVoiceActive(recording || summarizing);
    return () => {
      setChatVoiceActive(false);
    };
  }, [recording, summarizing, setChatVoiceActive]);

  const resetNativeAudioModeIfIdle = useCallback(async () => {
    if (Platform.OS === "web") return;
    if (startingMeetingSessionRef.current !== null || activeMeetingSessionRef.current !== null) return;
    if (!nativeAudioRecordingModeRef.current && !recorderRef.current.isRecording) return;
    nativeAudioRecordingModeRef.current = false;
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
    }).catch(() => {});
  }, []);

  const cleanupMeetingRecording = useCallback(() => {
    const hadNativeRecording =
      Platform.OS !== "web" &&
      (recordingRef.current || recorderRef.current.isRecording || nativeAudioRecordingModeRef.current);

    meetingSessionRef.current += 1;
    startingMeetingSessionRef.current = null;
    activeMeetingSessionRef.current = null;
    recordingRef.current = false;

    if (maxDurationTimerRef.current) {
      clearTimeout(maxDurationTimerRef.current);
      maxDurationTimerRef.current = null;
    }

    const rec = recorderRef.current;
    if (rec.isRecording) {
      void Promise.resolve(rec.stop())
        .then(() => {
          const uri = rec.uri;
          if (uri) {
            try {
              new ExpoFile(uri).delete();
            } catch {
              // Ignore temp cleanup errors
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
  }, []);

  // Ensure recorder, temp audio file, timer, and audio mode are cleaned up on unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      loadNotesSeqRef.current += 1;
      cleanupMeetingRecording();
      setChatVoiceActive(false);
    };
  }, [cleanupMeetingRecording, setChatVoiceActive]);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    loadNotesSeqRef.current += 1;
    summarizingSessionRef.current = null;
    estopBusySessionRef.current = null;
    deletingNoteIdsRef.current.clear();
    cleanupMeetingRecording();
    setConfirmRelease(false);
    setEstopBusy(false);
    setEstopPinDraft(sessionAdminPinRef.current);
    setNeedsPinPrompt(false);
    setEstopError(null);
    setNotes([]);
    setLoadingNotes(false);
    setMeetingTitle("");
    setManualTranscript("");
    setRecording(false);
    setSummarizing(false);
    setMeetingError(null);
    return () => {
      cleanupMeetingRecording();
    };
  }, [client, cleanupMeetingRecording]);

  useEffect(() => {
    if (sessionAdminPin && !estopPinDraft) {
      setEstopPinDraft(sessionAdminPin);
    }
  }, [estopPinDraft, sessionAdminPin]);

  const loadNotes = useCallback(async () => {
    if (!client) return;
    const hostSession = hostSessionRef.current;
    const seq = ++loadNotesSeqRef.current;
    const isCurrent = () =>
      mountedRef.current && hostSessionRef.current === hostSession && loadNotesSeqRef.current === seq;
    setLoadingNotes(true);
    try {
      const list = await client.listMeetingNotes(undefined, 15);
      if (!isCurrent()) return;
      setNotes(list);
    } catch {
      // Ignore on legacy hosts that don't expose /api/meetings yet
    } finally {
      if (isCurrent()) {
        setLoadingNotes(false);
      }
    }
  }, [client]);

  useEffect(() => {
    if (!showMeetings) return;
    void loadNotes();
  }, [loadNotes, showMeetings]);

  const handleToggleEstop = async (pinOverride?: string) => {
    const hostSession = hostSessionRef.current;
    if (estopBusy || estopBusySessionRef.current === hostSession) return;
    if (estopStatus?.engaged && !confirmRelease) {
      setConfirmRelease(true);
      return;
    }
    const isCurrent = () => mountedRef.current && hostSessionRef.current === hostSession;
    setConfirmRelease(false);
    estopBusySessionRef.current = hostSession;
    setEstopBusy(true);
    setEstopError(null);
    const pin = (pinOverride ?? estopPinDraft).trim() || undefined;
    try {
      if (estopStatus?.engaged) {
        const status = await onReleaseEstop(pin);
        if (!isCurrent()) return;
        if (status?.engaged !== false)
          throw new Error(isEn ? "Emergency Stop is still active." : "Penghentian darurat masih aktif.");
      } else {
        await onEngageEstop("Triggered from SapBot Mobile", pin);
        if (!isCurrent()) return;
      }
      if (pin) onSetSessionAdminPin(pin);
      setNeedsPinPrompt(false);
    } catch (err) {
      if (!isCurrent()) return;
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setEstopError(err instanceof Error ? err.message : String(err));
    } finally {
      if (estopBusySessionRef.current === hostSession) {
        estopBusySessionRef.current = null;
      }
      if (isCurrent()) {
        setEstopBusy(false);
      }
    }
  };

  const stopAndSummarizeMeeting = useCallback(
    async (sessionOverride?: number, reachedLimit = false) => {
      const activeClient = clientRef.current;
      const hostSession = hostSessionRef.current;
      const session = sessionOverride ?? activeMeetingSessionRef.current;
      if (
        !activeClient ||
        session === null ||
        activeMeetingSessionRef.current !== session ||
        meetingSessionRef.current !== session ||
        summarizingSessionRef.current === hostSession
      ) {
        return;
      }

      const isHostCurrent = () =>
        mountedRef.current && hostSessionRef.current === hostSession && clientRef.current === activeClient;
      const isMeetingCurrent = () => isHostCurrent() && meetingSessionRef.current === session;

      if (maxDurationTimerRef.current) {
        clearTimeout(maxDurationTimerRef.current);
        maxDurationTimerRef.current = null;
      }
      activeMeetingSessionRef.current = null;
      recordingRef.current = false;
      summarizingSessionRef.current = hostSession;
      if (mountedRef.current) {
        setRecording(false);
        setSummarizing(true);
        setMeetingError(
          reachedLimit
            ? isEnRef.current
              ? "Reached 15-minute safety limit — stopping and summarizing recording..."
              : "Mencapai batas aman 15 menit — menghentikan dan merangkum rekaman..."
            : null,
        );
      }

      let recordedUri: string | null = null;
      try {
        const rec = recorderRef.current;
        await rec.stop();
        recordedUri = rec.uri ?? null;
        if (!isMeetingCurrent()) return;
        if (!recordedUri) {
          setMeetingError(isEnRef.current ? "No audio captured." : "Tidak ada audio yang terekam.");
          return;
        }
        const buf = await new ExpoFile(recordedUri).arrayBuffer();
        if (!isMeetingCurrent()) return;
        if (buf.byteLength === 0) {
          setMeetingError(isEnRef.current ? "Recorded audio was empty." : "Rekaman audio kosong.");
          return;
        }
        if (buf.byteLength > MAX_MEETING_AUDIO_BYTES) {
          setMeetingError(
            isEnRef.current
              ? "Recording exceeds 18 MB limit. Try a shorter clip or paste a transcript."
              : "Rekaman melebihi batas 18 MB. Coba rekaman lebih singkat atau tempel transkrip.",
          );
          return;
        }
        const mimeType = getNativeAudioMime(recordedUri);
        const note = await activeClient.summarizeMeetingAudio({
          agentId: agentsRef.current[0]?.id,
          title: meetingTitleRef.current.trim() || undefined,
          audioBase64: bytesToBase64(new Uint8Array(buf)),
          mimeType,
          audioSources: ["microphone"],
          postToThread: false,
          saveToMemory: true,
        });
        if (!isHostCurrent()) return;
        setNotes((prev) => [note, ...prev]);
        setMeetingTitle("");
        if (reachedLimit) {
          setMeetingError(null);
        }
      } catch (err) {
        if (isHostCurrent()) {
          setMeetingError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (recordedUri) {
          try {
            new ExpoFile(recordedUri).delete();
          } catch {
            // Ignore cleanup failure
          }
        }
        if (summarizingSessionRef.current === hostSession) {
          summarizingSessionRef.current = null;
        }
        await resetNativeAudioModeIfIdle();
        if (isHostCurrent()) {
          setSummarizing(false);
        }
      }
    },
    [resetNativeAudioModeIfIdle],
  );

  const handleRecordMeeting = async () => {
    const activeClient = clientRef.current;
    const hostSession = hostSessionRef.current;
    if (!activeClient || summarizing || summarizingSessionRef.current === hostSession) return;
    if (Platform.OS === "web") {
      setMeetingError(
        isEn
          ? "Paste transcript or use desktop app on Web preview."
          : "Tempel transkrip atau gunakan aplikasi desktop saat pratinjau Web.",
      );
      return;
    }

    if (recording || recordingRef.current || activeMeetingSessionRef.current !== null) {
      await stopAndSummarizeMeeting();
      return;
    }

    if (startingMeetingSessionRef.current !== null) return;

    const session = ++meetingSessionRef.current;
    const isMeetingCurrent = () =>
      mountedRef.current &&
      hostSessionRef.current === hostSession &&
      clientRef.current === activeClient &&
      meetingSessionRef.current === session;

    startingMeetingSessionRef.current = session;
    setMeetingError(null);
    let audioModeEnabled = false;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!isMeetingCurrent()) return;
      if (!perm.granted) {
        setMeetingError(strings.chatMicPermDictation);
        return;
      }
      nativeAudioRecordingModeRef.current = true;
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      audioModeEnabled = true;
      if (!isMeetingCurrent()) return;
      await recorderRef.current.prepareToRecordAsync();
      if (!isMeetingCurrent()) return;
      recorderRef.current.record();
      activeMeetingSessionRef.current = session;
      recordingRef.current = true;
      setRecording(true);
      if (maxDurationTimerRef.current) {
        clearTimeout(maxDurationTimerRef.current);
      }
      maxDurationTimerRef.current = setTimeout(() => {
        maxDurationTimerRef.current = null;
        if (!isMeetingCurrent() || !recordingRef.current) return;
        void stopAndSummarizeMeeting(session, true);
      }, MAX_MEETING_DURATION_MS);
    } catch (err) {
      if (activeMeetingSessionRef.current === session) {
        activeMeetingSessionRef.current = null;
      }
      recordingRef.current = false;
      if (isMeetingCurrent()) {
        setRecording(false);
        setMeetingError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (startingMeetingSessionRef.current === session) {
        startingMeetingSessionRef.current = null;
      }
      if (audioModeEnabled && activeMeetingSessionRef.current !== session) {
        await resetNativeAudioModeIfIdle();
      }
    }
  };

  const handleSummarizeTranscript = async () => {
    const clean = manualTranscript.trim();
    const hostSession = hostSessionRef.current;
    if (!client || !clean || summarizing || summarizingSessionRef.current === hostSession) return;
    const isCurrent = () => mountedRef.current && hostSessionRef.current === hostSession;
    summarizingSessionRef.current = hostSession;
    setSummarizing(true);
    setMeetingError(null);
    try {
      const note = await client.summarizeMeetingAudio({
        agentId: agents[0]?.id,
        title: meetingTitle.trim() || undefined,
        transcript: clean,
        durationSeconds: Math.max(1, Math.round(clean.split(/\s+/).length / 2.2)),
        audioSources: ["microphone"],
        postToThread: false,
        saveToMemory: true,
      });
      if (!isCurrent()) return;
      setNotes((prev) => [note, ...prev]);
      setManualTranscript("");
      setMeetingTitle("");
    } catch (err) {
      if (!isCurrent()) return;
      setMeetingError(err instanceof Error ? err.message : String(err));
    } finally {
      if (summarizingSessionRef.current === hostSession) {
        summarizingSessionRef.current = null;
      }
      if (isCurrent()) {
        setSummarizing(false);
      }
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    const hostSession = hostSessionRef.current;
    if (!client || deletingNoteIdsRef.current.has(noteId)) return;
    const isCurrent = () => mountedRef.current && hostSessionRef.current === hostSession;
    deletingNoteIdsRef.current.add(noteId);
    setMeetingError(null);
    try {
      const ok = await client.deleteMeetingNote(noteId);
      if (!isCurrent()) return;
      if (ok) {
        setNotes((prev) => prev.filter((n) => n.id !== noteId));
      }
    } catch (err) {
      if (!isCurrent()) return;
      setMeetingError(err instanceof Error ? err.message : String(err));
    } finally {
      deletingNoteIdsRef.current.delete(noteId);
    }
  };

  const engaged = Boolean(estopStatus?.engaged);

  return (
    <MotionEntrance offsetY={8}>
      <View style={styles.card}>
        {showEstop ? (
          <>
            {/* Emergency Stop Card Section */}
            <Text style={styles.cardEyebrow}>{strings.estopSectionTitle.toUpperCase()}</Text>
            <View style={styles.rowBetween}>
              <Text
                numberOfLines={1}
                style={[
                  styles.kvTitle,
                  { flex: 1, minWidth: 0, color: engaged ? palette.danger : palette.emerald },
                ]}
              >
                {engaged ? strings.estopEngagedBanner : isEn ? "Normal · Ready" : "Normal · Siap"}
              </Text>
              <MotionPressable
                haptic="warning"
                disabled={estopBusy || !client}
                onPress={() => void handleToggleEstop()}
                style={[
                  styles.pillBtn,
                  {
                    flexShrink: 0,
                    borderColor: engaged ? palette.emerald : palette.danger,
                    backgroundColor: engaged ? palette.emerald : palette.danger,
                  },
                  (estopBusy || !client) && styles.disabled,
                ]}
              >
                <Text
                  style={[
                    styles.pillBtnText,
                    { color: engaged && palette.mode !== "light" ? "#05060A" : "#FFFFFF" },
                  ]}
                >
                  {estopBusy
                    ? "..."
                    : engaged
                      ? confirmRelease
                        ? isEn
                          ? "Confirm release"
                          : "Konfirmasi pelepasan"
                        : strings.estopReleaseBtn
                      : strings.estopEngageBtn}
                </Text>
              </MotionPressable>
            </View>

            {needsPinPrompt ? (
              <View style={{ gap: 6 }}>
                <BiometricRemotePinButton
                  disabled={estopBusy}
                  onUnlocked={(pin) => {
                    setEstopPinDraft(pin);
                    void handleToggleEstop(pin);
                  }}
                />
                <TextInput
                  value={estopPinDraft}
                  onChangeText={setEstopPinDraft}
                  secureTextEntry
                  placeholder="Owner Admin PIN"
                  placeholderTextColor={palette.textMuted}
                  style={{
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: palette.borderStrong,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    color: palette.text,
                    fontSize: 12,
                  }}
                />
                <MotionPressable
                  haptic="light"
                  onPress={() => void handleToggleEstop(estopPinDraft)}
                  style={styles.pillBtn}
                >
                  <Text style={styles.pillBtnText}>
                    {isEn ? "Confirm ESTOP with PIN" : "Konfirmasi ESTOP dengan PIN"}
                  </Text>
                </MotionPressable>
              </View>
            ) : null}

            {engaged && confirmRelease && (
              <MotionPressable onPress={() => setConfirmRelease(false)}>
                <Text style={{ color: palette.danger }}>
                  {isEn ? "Cancel release" : "Batalkan pelepasan"}
                </Text>
              </MotionPressable>
            )}
            {estopError ? <Text style={{ color: palette.danger, fontSize: 11 }}>{estopError}</Text> : null}
          </>
        ) : null}

        {showEstop && showMeetings ? <View style={styles.divider} /> : null}

        {showMeetings ? (
          <>
            {/* Meeting Notes Recorder Section */}
            <View style={styles.rowBetween}>
              <Text style={styles.cardEyebrow}>{strings.meetingsSectionTitle.toUpperCase()}</Text>
              {loadingNotes ? <ActivityIndicator size="small" color={palette.accent} /> : null}
            </View>

            <TextInput
              value={meetingTitle}
              onChangeText={setMeetingTitle}
              placeholder={isEn ? "Meeting title (optional)" : "Judul rapat (opsional)"}
              placeholderTextColor={palette.textMuted}
              style={{
                borderRadius: 10,
                borderWidth: 1,
                borderColor: palette.borderStrong,
                paddingHorizontal: 10,
                paddingVertical: 7,
                color: palette.text,
                fontSize: 12,
              }}
            />

            <View style={{ flexDirection: "row", gap: 8 }}>
              <MotionPressable
                haptic="light"
                disabled={!client || summarizing}
                onPress={() => void handleRecordMeeting()}
                style={[
                  styles.pillBtn,
                  {
                    flex: 1,
                    alignItems: "center",
                    borderColor: recording ? palette.dangerSolid : palette.accent,
                    backgroundColor: recording ? palette.dangerSolid : palette.surface,
                  },
                  (!client || summarizing) && styles.disabled,
                ]}
              >
                <Text style={[styles.pillBtnText, recording && { color: palette.onDanger }]}>
                  {summarizing
                    ? isEn
                      ? "Summarizing..."
                      : "Meringkas..."
                    : recording
                      ? isEn
                        ? "Stop & Summarize Audio"
                        : "Stop & Ringkas Audio"
                      : isEn
                        ? "Record Meeting Audio"
                        : "Rekam Audio Rapat"}
                </Text>
              </MotionPressable>
            </View>

            <ExpandableTextArea
              label={isEn ? "Meeting transcript" : "Transkrip rapat"}
              modalTitle={isEn ? "Meeting Transcript" : "Transkrip Rapat"}
              minHeight={68}
              value={manualTranscript}
              onChangeText={setManualTranscript}
              placeholder={
                isEn
                  ? "Or paste a meeting transcript to summarize..."
                  : "Atau tempel transkrip rapat untuk diringkas..."
              }
            />

            {manualTranscript.trim().length > 0 ? (
              <MotionPressable
                haptic="light"
                disabled={!client || summarizing}
                onPress={() => void handleSummarizeTranscript()}
                style={[
                  styles.pillBtn,
                  { alignItems: "center" },
                  (!client || summarizing) && styles.disabled,
                ]}
              >
                <Text style={styles.pillBtnText}>
                  {isEn ? "Summarize Text to Memory" : "Ringkas Teks ke Memori"}
                </Text>
              </MotionPressable>
            ) : null}

            {meetingError ? (
              <Text style={{ color: palette.danger, fontSize: 11 }}>{meetingError}</Text>
            ) : null}

            {notes.slice(0, 5).map((note) => (
              <View
                key={note.id}
                style={{
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: palette.border,
                  padding: 9,
                  gap: 4,
                }}
              >
                <View style={styles.rowBetween}>
                  <Text style={[styles.kvTitle, { flex: 1 }]} numberOfLines={1}>
                    {note.title}
                  </Text>
                  <MotionPressable haptic="warning" onPress={() => void handleDeleteNote(note.id)}>
                    <Text style={{ color: palette.danger, fontSize: 11, fontWeight: "600" }}>
                      {strings.deleteText}
                    </Text>
                  </MotionPressable>
                </View>
                <Text style={styles.muted} numberOfLines={3}>
                  {note.summary}
                </Text>
                {note.actionItems.slice(0, 3).map((item, idx) => (
                  <Text key={`${note.id}-${idx}`} style={{ color: palette.emerald, fontSize: 11 }}>
                    • {item}
                  </Text>
                ))}
              </View>
            ))}
          </>
        ) : null}
      </View>
    </MotionEntrance>
  );
}
