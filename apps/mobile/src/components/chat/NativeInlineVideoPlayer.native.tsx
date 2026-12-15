import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import type { NativeInlineVideoPlayerProps } from "./NativeInlineVideoPlayer";

/**
 * Native iOS & Android inline video player powered by `expo-video` with bearer auth headers.
 */
export function NativeInlineVideoPlayer({
  uri,
  name,
  headers,
  downloading = false,
  onOpenVideo,
}: NativeInlineVideoPlayerProps) {
  const palette = useHorizonPalette();
  const { strings } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [status, setStatus] = useState<"idle" | "loading" | "readyToPlay" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const source = useMemo(() => ({ uri, headers }), [uri, headers]);
  const player = useVideoPlayer(source, (instance) => {
    instance.loop = false;
  });

  useEffect(() => {
    setStatus("loading");
    setErrorMsg(null);
    const sub = player.addListener("statusChange", ({ status: nextStatus, error }) => {
      setStatus(nextStatus);
      if (nextStatus === "error") {
        setErrorMsg(error?.message || strings.chatVideoNativeError);
      } else if (nextStatus === "readyToPlay") {
        setErrorMsg(null);
      }
    });
    return () => {
      sub.remove();
    };
  }, [player, strings.chatVideoNativeError]);

  const handleReload = () => {
    setStatus("loading");
    setErrorMsg(null);
    setReloadNonce((n) => n + 1);
    void player.replaceAsync(source).catch((err) => {
      setStatus("error");
      setErrorMsg(err instanceof Error ? err.message : strings.chatVideoNativeError);
    });
  };

  return (
    <View style={styles.card}>
      <View style={styles.playerWrap}>
        <VideoView
          key={`${uri}:${reloadNonce}`}
          player={player}
          style={styles.videoBox}
          nativeControls
          contentFit="contain"
          fullscreenOptions={{ enable: true }}
        />
        {status === "loading" ? (
          <View pointerEvents="none" style={styles.loadingOverlay}>
            <ActivityIndicator color={palette.accent} />
            <Text style={styles.metaText}>{strings.chatVideoLoading}</Text>
          </View>
        ) : null}
      </View>

      {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

      <View style={styles.footerRow}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
          <MobileIcon name="video" size={14} color={palette.textSecondary} />
          <Text style={styles.fileName} numberOfLines={1}>
            {name}
          </Text>
        </View>
        <View style={styles.actions}>
          <Pressable
            onPress={handleReload}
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
              {downloading ? strings.chatDownloadingBtn : strings.chatDownloadShareBtn}
            </Text>
          </Pressable>
        </View>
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
    playerWrap: {
      position: "relative",
      width: "100%",
      height: 220,
      borderRadius: 8,
      overflow: "hidden",
      backgroundColor: "#000000",
    },
    videoBox: {
      width: "100%",
      height: "100%",
    },
    loadingOverlay: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(0,0,0,0.45)",
      gap: 6,
    },
    footerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    fileName: {
      color: palette.text,
      fontSize: 12,
      fontWeight: "600",
      flex: 1,
      minWidth: 0,
    },
    metaText: {
      color: "#E4E4E7",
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
      backgroundColor: palette.dockActiveBg,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    primaryPillText: {
      color: palette.dockActiveFg,
      fontSize: 11,
      fontWeight: "700",
    },
  });
}
