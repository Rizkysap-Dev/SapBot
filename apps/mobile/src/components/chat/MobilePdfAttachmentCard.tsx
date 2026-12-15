import { createElement, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";

export interface MobilePdfAttachmentCardProps {
  uri: string;
  name: string;
  headers: Record<string, string>;
  height?: number;
  downloading?: boolean;
  onDownloadOrShare: () => void;
}

/**
 * Web inline PDF viewer: fetches authenticated PDF bytes via Authorization header into a local Blob URL iframe.
 */
export function MobilePdfAttachmentCard({
  uri,
  name,
  headers,
  height = 360,
  downloading = false,
  onDownloadOrShare,
}: MobilePdfAttachmentCardProps) {
  const palette = useHorizonPalette();
  const { strings } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const authHeader = headers.Authorization ?? "";

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const controller = new AbortController();
    setLoading(true);
    setErrorText(null);

    void (async () => {
      try {
        const res = await fetch(uri, {
          headers: authHeader ? { Authorization: authHeader } : headers,
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : strings.chatPdfLoadFailed;
        if (!/abort/i.test(msg)) setErrorText(msg);
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [uri, authHeader, reloadNonce, strings.chatPdfLoadFailed]);

  return (
    <View style={styles.card}>
      {loading ? (
        <View style={[styles.centerBox, { height }]}>
          <ActivityIndicator color={palette.accent} />
          <Text style={styles.metaText}>{strings.chatPdfLoading}</Text>
        </View>
      ) : blobUrl && !errorText ? (
        createElement("iframe", {
          key: `${uri}:${reloadNonce}`,
          src: blobUrl,
          title: name,
          style: {
            width: "100%",
            height,
            border: "none",
            borderRadius: 8,
            backgroundColor: "#141518",
          },
        })
      ) : (
        <View style={[styles.centerBox, { minHeight: 120 }]}>
          <Text style={styles.errorText}>{errorText ?? strings.chatPdfLoadFailed}</Text>
        </View>
      )}

      <View style={styles.footerRow}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
          <MobileIcon name="file-text" size={14} color={palette.textSecondary} />
          <Text style={styles.fileName} numberOfLines={1}>
            {name}
          </Text>
        </View>
        <View style={styles.actions}>
          <Pressable onPress={() => setReloadNonce((n) => n + 1)} style={styles.pillBtn}>
            <Text style={styles.pillText}>{strings.chatPdfReloadBtn}</Text>
          </Pressable>
          <Pressable
            disabled={downloading}
            onPress={onDownloadOrShare}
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

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    card: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 8,
      gap: 8,
      width: "100%",
    },
    centerBox: {
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      padding: 12,
      borderRadius: 8,
      backgroundColor: palette.card,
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
      color: palette.textMuted,
      fontSize: 11.5,
      textAlign: "center",
    },
    errorText: {
      color: palette.danger,
      fontSize: 11.5,
      textAlign: "center",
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
