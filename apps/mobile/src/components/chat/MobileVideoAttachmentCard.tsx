import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";

export interface MobileVideoAttachmentCardProps {
  uri: string;
  name: string;
  headers: Record<string, string>;
  downloading?: boolean;
  onOpenVideo: () => void;
}

/**
 * Shared video attachment card for Mobile DM chat, Channels, and file preview modals.
 * Streams authenticated blob URLs with stall recovery on Web and delegates to native viewer on iOS/Android.
 */
export function MobileVideoAttachmentCard({
  uri,
  name,
  headers,
  downloading = false,
  onOpenVideo,
}: MobileVideoAttachmentCardProps) {
  const palette = useHorizonPalette();
  const { strings } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [webBlobUrl, setWebBlobUrl] = useState<string | null>(null);
  const [webLoading, setWebLoading] = useState(Platform.OS === "web");
  const [webError, setWebError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authHeader = headers.Authorization ?? "";

  const clearStallTimer = () => {
    if (stallTimerRef.current !== null) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  };

  useEffect(() => clearStallTimer, []);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    let active = true;
    let objectUrl: string | null = null;
    const controller = new AbortController();
    setWebLoading(true);
    setWebError(null);

    void (async () => {
      try {
        const res = await fetch(uri, {
          headers: authHeader ? { Authorization: authHeader } : headers,
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setWebBlobUrl(objectUrl);
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : strings.chatVideoStalledNotice;
        if (!/abort/i.test(msg)) {
          setWebError(strings.chatVideoStalledNotice);
        }
      } finally {
        if (active) setWebLoading(false);
      }
    })();

    return () => {
      active = false;
      clearStallTimer();
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [uri, authHeader, reloadNonce, strings.chatVideoStalledNotice]);

  if (Platform.OS === "web") {
    return (
      <View style={styles.card}>
        {webLoading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator color={palette.accent} />
            <Text style={styles.metaText}>{strings.chatVideoLoading}</Text>
          </View>
        ) : webBlobUrl && !webError ? (
          createElement("video", {
            key: `${uri}:${reloadNonce}`,
            src: webBlobUrl,
            controls: true,
            playsInline: true,
            preload: "metadata",
            style: { width: "100%", maxHeight: 240, backgroundColor: "#000000", borderRadius: 8 },
            onCanPlay: () => {
              clearStallTimer();
              setWebError(null);
            },
            onPlaying: () => {
              clearStallTimer();
              setWebError(null);
            },
            onWaiting: () => {
              clearStallTimer();
              stallTimerRef.current = setTimeout(() => {
                setWebError(strings.chatVideoStalledNotice);
              }, 3500);
            },
            onStalled: () => {
              clearStallTimer();
              stallTimerRef.current = setTimeout(() => {
                setWebError(strings.chatVideoStalledNotice);
              }, 3500);
            },
            onError: () => {
              clearStallTimer();
              setWebError(strings.chatVideoUnsupportedCodec);
            },
          })
        ) : null}

        {webError ? <Text style={styles.errorText}>{webError}</Text> : null}

        <View style={styles.footerRow}>
          <Text style={styles.fileName} numberOfLines={1}>
            🎬 {name}
          </Text>
          <View style={styles.actions}>
            <Pressable
              onPress={() => setReloadNonce((n) => n + 1)}
              style={styles.pillBtn}
              accessibilityLabel={strings.chatVideoReloadBtn}
            >
              <Text style={styles.pillText}>{strings.chatVideoReloadBtn}</Text>
            </Pressable>
            <Pressable
              disabled={downloading}
              onPress={onOpenVideo}
              style={[styles.primaryPillBtn, downloading && { opacity: 0.5 }]}
            >
              <Text style={styles.primaryPillText}>
                {downloading ? strings.chatDownloadingBtn : strings.chatDownloadBtn}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <View style={styles.nativeRow}>
        <View style={styles.iconBadge}>
          <MobileIcon name="play" size={14} color={palette.accent} />
        </View>
        <View style={styles.nativeInfo}>
          <Text style={styles.fileName} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.metaText}>{strings.chatVideoOpenBtn}</Text>
        </View>
        <Pressable
          disabled={downloading}
          onPress={onOpenVideo}
          style={[styles.primaryPillBtn, downloading && { opacity: 0.5 }]}
        >
          <Text style={styles.primaryPillText}>
            {downloading ? strings.chatDownloadingBtn : strings.chatVideoOpenBtn}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    card: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 8,
      gap: 6,
      width: "100%",
    },
    loadingBox: {
      paddingVertical: 18,
      alignItems: "center",
      gap: 6,
    },
    footerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    nativeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    iconBadge: {
      width: 32,
      height: 32,
      borderRadius: 9,
      backgroundColor: palette.accentSoft,
      alignItems: "center",
      justifyContent: "center",
    },
    nativeInfo: {
      flex: 1,
      gap: 2,
    },
    fileName: {
      color: palette.text,
      fontSize: 12,
      fontWeight: "600",
      flexShrink: 1,
    },
    metaText: {
      color: palette.textMuted,
      fontSize: 11,
    },
    errorText: {
      color: palette.danger,
      fontSize: 11,
    },
    actions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    pillBtn: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 9,
      paddingVertical: 4,
    },
    pillText: {
      color: palette.textSecondary,
      fontSize: 11,
      fontWeight: "600",
    },
    primaryPillBtn: {
      borderRadius: 99,
      backgroundColor: palette.accent,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    primaryPillText: {
      color: "#FFFFFF",
      fontSize: 11,
      fontWeight: "700",
    },
  });
}
