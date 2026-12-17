import { File as ExpoFile, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { useOptionalAppPinLock } from "../AppPinLockGate";
import { MobileIcon } from "../MobileIcons";
import type { MobilePdfAttachmentCardProps } from "./MobilePdfAttachmentCard";

/**
 * Native iOS & Android inline PDF viewer.
 * Downloads authenticated PDF bytes to cache; renders inline via WKWebView on iOS and offers instant native Share/open on Android.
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
  const pinLock = useOptionalAppPinLock();
  const styles = useMemo(() => createStyles(palette), [palette]);

  const [cachedUri, setCachedUri] = useState<string | null>(null);
  const [byteSize, setByteSize] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const authHeader = headers.Authorization ?? "";

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let createdCacheFile: ExpoFile | null = null;
    setLoading(true);
    setErrorText(null);
    setCachedUri(null);

    void (async () => {
      try {
        const res = await fetch(uri, {
          headers: authHeader ? { Authorization: authHeader } : headers,
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (!active) return;
        const safeName = name.replace(/[^a-zA-Z0-9._-]+/g, "_") || `document-${Date.now()}.pdf`;
        const fileName = safeName.toLowerCase().endsWith(".pdf") ? safeName : `${safeName}.pdf`;
        const cacheFile = new ExpoFile(Paths.cache, `pdf-${Date.now()}-${fileName}`);
        cacheFile.write(new Uint8Array(buf));
        createdCacheFile = cacheFile;
        setByteSize(buf.byteLength);
        setCachedUri(cacheFile.uri);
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
      try {
        createdCacheFile?.delete();
      } catch {
        // Ignore cache cleanup error
      }
    };
  }, [uri, name, authHeader, reloadNonce, strings.chatPdfLoadFailed]);

  const handleOpenCachedPdf = async () => {
    if (!cachedUri) {
      onDownloadOrShare();
      return;
    }
    const openFn = async () => {
      const canNativeShare = await Sharing.isAvailableAsync().catch(() => false);
      if (canNativeShare) {
        await Sharing.shareAsync(cachedUri, {
          mimeType: "application/pdf",
          dialogTitle: name,
          UTI: "com.adobe.pdf",
        });
        return;
      }
      await Share.share({ url: cachedUri, title: name });
    };
    try {
      await (pinLock ? pinLock.runWithPickerGuard(openFn) : openFn());
    } catch {
      onDownloadOrShare();
    }
  };

  const formattedSize =
    byteSize >= 1_048_576
      ? `${(byteSize / 1_048_576).toFixed(1)} MB`
      : byteSize > 0
        ? `${Math.max(1, Math.round(byteSize / 1024))} KB`
        : "";

  return (
    <View style={styles.card}>
      {loading ? (
        <View style={[styles.centerBox, { height }]}>
          <ActivityIndicator color={palette.accent} />
          <Text style={styles.metaText}>{strings.chatPdfLoading}</Text>
        </View>
      ) : errorText ? (
        <View style={[styles.centerBox, { minHeight: 120 }]}>
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      ) : Platform.OS === "ios" && cachedUri ? (
        <View style={[styles.webviewWrap, { height }]}>
          <WebView
            key={`${cachedUri}:${reloadNonce}`}
            source={{ uri: cachedUri }}
            originWhitelist={["*"]}
            allowFileAccess
            allowingReadAccessToURL={Paths.cache.uri}
            scalesPageToFit
            style={styles.webview}
            onError={() => setErrorText(strings.chatPdfLoadFailed)}
          />
        </View>
      ) : (
        <View style={[styles.centerBox, { minHeight: 132 }]}>
          <Text style={styles.fileBadge}>PDF{formattedSize ? ` · ${formattedSize}` : ""}</Text>
          <Text style={styles.metaText}>{strings.chatPdfAndroidHint}</Text>
          <Pressable onPress={() => void handleOpenCachedPdf()} style={styles.primaryPillBtn}>
            <Text style={styles.primaryPillText}>{strings.chatPdfOpenBtn}</Text>
          </Pressable>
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
            onPress={() => void handleOpenCachedPdf()}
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
      gap: 8,
      width: "100%",
    },
    webviewWrap: {
      width: "100%",
      borderRadius: 8,
      overflow: "hidden",
      backgroundColor: "#FFFFFF",
    },
    webview: {
      flex: 1,
      backgroundColor: "transparent",
    },
    centerBox: {
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      padding: 12,
      borderRadius: 8,
      backgroundColor: palette.card,
    },
    fileBadge: {
      color: palette.text,
      fontSize: 13,
      fontWeight: "700",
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
