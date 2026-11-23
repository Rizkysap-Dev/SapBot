import { useEffect, useState } from "react";
import { Image, type ImageStyle, Platform, type StyleProp, View } from "react-native";
import { useHorizonPalette } from "../../theme";

export function AuthenticatedImage({
  uri,
  headers,
  style,
}: {
  uri: string;
  headers: Record<string, string>;
  style: StyleProp<ImageStyle>;
}) {
  const palette = useHorizonPalette();
  const [webBlobUrl, setWebBlobUrl] = useState<string | null>(null);
  const authHeader = headers.Authorization ?? "";

  useEffect(() => {
    if (Platform.OS !== "web") return;
    let active = true;
    let createdUrl: string | null = null;
    const controller = new AbortController();

    void (async () => {
      try {
        const res = await fetch(uri, {
          headers: authHeader ? { Authorization: authHeader } : headers,
          signal: controller.signal,
        });
        if (!res.ok || !active) return;
        const blob = await res.blob();
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setWebBlobUrl(createdUrl);
      } catch {
        // Ignore aborted or unreachable image fetch
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [uri, authHeader]);

  if (Platform.OS === "web") {
    if (!webBlobUrl) {
      return <View style={[style, { backgroundColor: palette.surfaceActive }]} />;
    }
    return <Image source={{ uri: webBlobUrl }} style={style} resizeMode="contain" />;
  }

  return <Image source={{ uri, headers }} style={style} resizeMode="contain" />;
}
