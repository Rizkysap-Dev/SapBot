import type { Agent, EstopStatus, MeetingNoteRecord } from "@sapbot/contracts";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { File as ExpoFile } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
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
}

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
}: EstopAndMeetingsSectionProps) {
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

  const MAX_MEETING_DURATION_MS = 15 * 60 * 1000;
  const MAX_MEETING_AUDIO_BYTES = 18 * 1024 * 1024;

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

  // Ensure recorder, temp audio file, timer, and audio mode are cleaned up on unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (maxDurationTimerRef.current) {
        clearTimeout(maxDurationTimerRef.current);
        maxDurationTimerRef.current = null;
      }
      if (recordingRef.current) {
        recordingRef.current = false;
        const rec = recorderRef.current;
        void Promise.resolve(rec.stop())
          .then(() => {
            const uri = rec.uri;
            if (uri) {
              try {
                new ExpoFile(uri).delete();
              } catch {
                // Ignore temp cleanup errors on unmount
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            void setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
            }).catch(() => {});
          });
      }
      setChatVoiceActive(false);
    };
  }, [setChatVoiceActive]);

  useEffect(() => {
    if (sessionAdminPin && !estopPinDraft) {
      setEstopPinDraft(sessionAdminPin);
    }
  }, [estopPinDraft, sessionAdminPin]);

  const loadNotes = useCallback(async () => {
    if (!client) return;
    setLoadingNotes(true);
    try {
      const list = await client.listMeetingNotes(undefined, 15);
      setNotes(list);
    } catch {
      // Ignore on legacy hosts that don't expose /api/meetings yet
    } finally {
      setLoadingNotes(false);
    }
  }, [client]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const handleToggleEstop = async (pinOverride?: string) => {
    if (estopBusy) return;
    if (estopStatus?.engaged && !confirmRelease) {
      setConfirmRelease(true);
      return;
    }
    setConfirmRelease(false);
    setEstopBusy(true);
    setEstopError(null);
    const pin = (pinOverride ?? estopPinDraft).trim() || undefined;
    try {
      if (estopStatus?.engaged) {
        const status = await onReleaseEstop(pin);
        if (status?.engaged !== false)
          throw new Error(isEn ? "Emergency Stop is still active." : "Penghentian darurat masih aktif.");
      } else {
        await onEngageEstop("Triggered from SapBot Mobile", pin);
      }
      if (pin) onSetSessionAdminPin(pin);
      setNeedsPinPrompt(false);
    } catch (err) {
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setEstopError(err instanceof Error ? err.message : String(err));
    } finally {
      setEstopBusy(false);
    }
  };

  const handleRecordMeeting = async () => {
    if (!client || summarizing) return;
    if (Platform.OS === "web") {
      setMeetingError(
        isEn
          ? "Paste transcript or use desktop app on Web preview."
          : "Tempel transkrip atau gunakan aplikasi desktop saat pratinjau Web.",
      );
      return;
    }

    if (recording) {
      if (maxDurationTimerRef.current) {
        clearTimeout(maxDurationTimerRef.current);
        maxDurationTimerRef.current = null;
      }
      recordingRef.current = false;
      setRecording(false);
      setSummarizing(true);
      setMeetingError(null);
      let recordedUri: string | null = null;
      try {
        await nativeRecorder.stop();
        recordedUri = nativeRecorder.uri ?? null;
        if (!recordedUri) {
          if (mountedRef.current) {
            setMeetingError(isEn ? "No audio captured." : "Tidak ada audio yang terekam.");
          }
          return;
        }
        const buf = await new ExpoFile(recordedUri).arrayBuffer();
        if (buf.byteLength === 0) {
          if (mountedRef.current) {
            setMeetingError(isEn ? "Recorded audio was empty." : "Rekaman audio kosong.");
          }
          return;
        }
        if (buf.byteLength > MAX_MEETING_AUDIO_BYTES) {
          if (mountedRef.current) {
            setMeetingError(
              isEn
                ? "Recording exceeds 18 MB limit. Try a shorter clip or paste a transcript."
                : "Rekaman melebihi batas 18 MB. Coba rekaman lebih singkat atau tempel transkrip.",
            );
          }
          return;
        }
        const mimeType = getNativeAudioMime(recordedUri);
        const note = await client.summarizeMeetingAudio({
          agentId: agents[0]?.id,
          title: meetingTitle.trim() || undefined,
          audioBase64: bytesToBase64(new Uint8Array(buf)),
          mimeType,
          audioSources: ["microphone"],
          postToThread: false,
          saveToMemory: true,
        });
        if (mountedRef.current) {
          setNotes((prev) => [note, ...prev]);
          setMeetingTitle("");
        }
      } catch (err) {
        if (mountedRef.current) {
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
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => {});
        if (mountedRef.current) {
          setSummarizing(false);
        }
      }
      return;
    }

    setMeetingError(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setMeetingError(strings.chatMicPermDictation);
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await nativeRecorder.prepareToRecordAsync();
      nativeRecorder.record();
      recordingRef.current = true;
      setRecording(true);
      if (maxDurationTimerRef.current) {
        clearTimeout(maxDurationTimerRef.current);
      }
      maxDurationTimerRef.current = setTimeout(() => {
        maxDurationTimerRef.current = null;
        if (!mountedRef.current || !recordingRef.current) return;
        setMeetingError(
          isEn
            ? "Reached 15-minute safety limit — stopping and summarizing recording..."
            : "Mencapai batas aman 15 menit — menghentikan dan merangkum rekaman...",
        );
        void handleRecordMeeting();
      }, MAX_MEETING_DURATION_MS);
    } catch (err) {
      recordingRef.current = false;
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
      setMeetingError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSummarizeTranscript = async () => {
    const clean = manualTranscript.trim();
    if (!client || !clean || summarizing) return;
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
      setNotes((prev) => [note, ...prev]);
      setManualTranscript("");
      setMeetingTitle("");
    } catch (err) {
      setMeetingError(err instanceof Error ? err.message : String(err));
    } finally {
      setSummarizing(false);
    }
  };

  const engaged = Boolean(estopStatus?.engaged);

  return (
    <MotionEntrance offsetY={8}>
      <View style={styles.card}>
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
            <Text style={{ color: palette.danger }}>{isEn ? "Cancel release" : "Batalkan pelepasan"}</Text>
          </MotionPressable>
        )}
        {estopError ? <Text style={{ color: palette.danger, fontSize: 11 }}>{estopError}</Text> : null}

        <View style={styles.divider} />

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
                borderColor: recording ? palette.danger : palette.accent,
                backgroundColor: recording ? palette.danger : palette.surface,
              },
              (!client || summarizing) && styles.disabled,
            ]}
          >
            <Text style={[styles.pillBtnText, recording && { color: "#FFFFFF" }]}>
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
            style={[styles.pillBtn, { alignItems: "center" }, (!client || summarizing) && styles.disabled]}
          >
            <Text style={styles.pillBtnText}>
              {isEn ? "Summarize Text to Memory" : "Ringkas Teks ke Memori"}
            </Text>
          </MotionPressable>
        ) : null}

        {meetingError ? <Text style={{ color: palette.danger, fontSize: 11 }}>{meetingError}</Text> : null}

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
              <MotionPressable
                haptic="warning"
                onPress={() => {
                  if (!client) return;
                  void client.deleteMeetingNote(note.id).then((ok) => {
                    if (ok) setNotes((prev) => prev.filter((n) => n.id !== note.id));
                  });
                }}
              >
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
      </View>
    </MotionEntrance>
  );
}
