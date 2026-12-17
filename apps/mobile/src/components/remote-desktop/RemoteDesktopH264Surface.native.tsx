import type { RemoteDesktopVideoPacket } from "@sapbot/contracts";
import { type ComponentType, type Ref, useEffect, useRef } from "react";
import { View } from "react-native";
import { WebView, type WebViewMessageEvent, type WebViewProps } from "react-native-webview";
import { bytesToBase64 } from "../../utils/chatHelpers";
import { REMOTE_DESKTOP_H264_PLAYER_HTML } from "./h264DecoderHtml";
import type { RemoteDesktopH264SurfaceProps } from "./RemoteDesktopH264Surface";

interface WebViewImperativeHandle {
  injectJavaScript: (script: string) => void;
}

const RefCapableWebView = WebView as unknown as ComponentType<
  WebViewProps & { ref?: Ref<WebViewImperativeHandle | null> }
>;

/**
 * Native iOS & Android high-FPS H.264 Remote Desktop decoder backed by WebCodecs inside an embedded WebView canvas.
 */
export function RemoteDesktopH264Surface({
  subscribePackets,
  getBufferedGop,
  onFirstFrame,
  onUnsupported,
}: RemoteDesktopH264SurfaceProps) {
  const webViewRef = useRef<WebViewImperativeHandle | null>(null);
  const readyRef = useRef(false);

  const pushPacketToWebView = (packet: RemoteDesktopVideoPacket) => {
    if (!readyRef.current || !webViewRef.current || packet.meta.codec !== "h264") return;
    const b64 = bytesToBase64(packet.payload);
    const keyFlag = packet.meta.keyframe ? 1 : 0;
    const w = Math.max(1, Math.round(packet.meta.width));
    const h = Math.max(1, Math.round(packet.meta.height));
    const parsedTs = Date.parse(packet.meta.timestamp);
    const ts = Math.max(0, Math.round((Number.isFinite(parsedTs) ? parsedTs : Date.now()) * 1000));
    webViewRef.current.injectJavaScript(
      `window.__sapbotH264Push && window.__sapbotH264Push(${JSON.stringify(b64)},${keyFlag},${w},${h},${ts});true;`,
    );
  };

  const pushRef = useRef(pushPacketToWebView);
  pushRef.current = pushPacketToWebView;

  useEffect(() => {
    return subscribePackets((pkt) => {
      pushRef.current(pkt);
    });
  }, [subscribePackets]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as Record<string, unknown>;
      if (msg.type === "ready" && msg.supported) {
        readyRef.current = true;
        for (const pkt of getBufferedGop()) {
          pushRef.current(pkt);
        }
      } else if (msg.type === "firstFrame") {
        const w = typeof msg.width === "number" ? msg.width : 0;
        const h = typeof msg.height === "number" ? msg.height : 0;
        onFirstFrame?.(w, h);
      } else if (msg.type === "unsupported") {
        const reason = typeof msg.reason === "string" ? msg.reason : "H.264 WebCodecs unsupported";
        onUnsupported?.(reason);
      }
    } catch {
      // Ignore non-JSON webview noise
    }
  };

  return (
    <View pointerEvents="none" style={{ width: "100%", height: "100%", backgroundColor: "#07080B" }}>
      <RefCapableWebView
        ref={webViewRef}
        source={{ html: REMOTE_DESKTOP_H264_PLAYER_HTML, baseUrl: "https://localhost" }}
        originWhitelist={["*"]}
        javaScriptEnabled
        scrollEnabled={false}
        bounces={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        onMessage={handleMessage}
        style={{ flex: 1, backgroundColor: "#07080B" }}
      />
    </View>
  );
}
