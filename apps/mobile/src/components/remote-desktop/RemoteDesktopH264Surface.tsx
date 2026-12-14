import type { RemoteDesktopVideoPacket } from "@sapbot/contracts";
import { createElement, useEffect, useRef } from "react";
import { View } from "react-native";
import { extractAvcCodecFromAnnexB } from "./h264DecoderHtml";

export interface RemoteDesktopH264SurfaceProps {
  subscribePackets: (listener: (packet: RemoteDesktopVideoPacket) => void) => () => void;
  getBufferedGop: () => RemoteDesktopVideoPacket[];
  onFirstFrame?: (width: number, height: number) => void;
  onUnsupported?: (reason: string) => void;
}

interface WebCanvasElement {
  width: number;
  height: number;
  getContext: (
    kind: "2d",
    opts?: { alpha?: boolean },
  ) => { drawImage: (img: unknown, dx: number, dy: number, dw: number, dh: number) => void } | null;
}

interface WebVideoFrameLike {
  displayWidth: number;
  displayHeight: number;
  close: () => void;
}

interface WebVideoDecoderLike {
  state: string;
  decodeQueueSize: number;
  configure: (cfg: {
    codec: string;
    codedWidth: number;
    codedHeight: number;
    optimizeForLatency?: boolean;
  }) => void;
  decode: (chunk: unknown) => void;
  close: () => void;
}

interface WebCodecsGlobals {
  VideoDecoder?: new (init: {
    output: (frame: WebVideoFrameLike) => void;
    error: (err: unknown) => void;
  }) => WebVideoDecoderLike;
  EncodedVideoChunk?: new (init: { type: "key" | "delta"; timestamp: number; data: Uint8Array }) => unknown;
}

function toTimestampUs(tsIsoOrMs: string | number | undefined): number {
  if (typeof tsIsoOrMs === "number" && Number.isFinite(tsIsoOrMs)) {
    return Math.max(0, Math.round(tsIsoOrMs));
  }
  const parsed = typeof tsIsoOrMs === "string" ? Date.parse(tsIsoOrMs) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 1000) : 0;
}

/**
 * Web canvas H.264 WebCodecs surface decoding zero-copy Annex-B packets from `/ws/remote-desktop?encoding=h264`.
 */
export function RemoteDesktopH264Surface({
  subscribePackets,
  getBufferedGop,
  onFirstFrame,
  onUnsupported,
}: RemoteDesktopH264SurfaceProps) {
  const canvasRef = useRef<WebCanvasElement | null>(null);
  const decoderRef = useRef<{
    decoder: WebVideoDecoderLike;
    codec: string;
    width: number;
    height: number;
    waitingForKey: boolean;
  } | null>(null);
  const errCountRef = useRef(0);
  const firstFrameRef = useRef(false);

  useEffect(() => {
    const g = globalThis as unknown as WebCodecsGlobals;
    const VideoDecoderCtor = g.VideoDecoder;
    const EncodedVideoChunkCtor = g.EncodedVideoChunk;
    if (!VideoDecoderCtor || !EncodedVideoChunkCtor) {
      onUnsupported?.("WebCodecs VideoDecoder unavailable on this browser");
      return;
    }

    const closeDecoder = () => {
      const current = decoderRef.current;
      decoderRef.current = null;
      if (current) {
        try {
          if (current.decoder.state !== "closed") current.decoder.close();
        } catch {
          // Ignore already closed decoder
        }
      }
    };

    const handlePacket = (packet: RemoteDesktopVideoPacket) => {
      if (packet.meta.codec !== "h264") return;
      const { width, height, keyframe, timestamp } = packet.meta;
      let entry = decoderRef.current;
      if (!entry && !keyframe) return;

      const detected = keyframe ? extractAvcCodecFromAnnexB(packet.payload) : null;
      const targetCodec = detected ?? entry?.codec ?? "avc1.42c029";

      if (
        !entry ||
        entry.decoder.state === "closed" ||
        entry.width !== width ||
        entry.height !== height ||
        (detected !== null && entry.codec !== detected)
      ) {
        if (!keyframe) {
          closeDecoder();
          return;
        }
        closeDecoder();
        const decoder = new VideoDecoderCtor({
          output: (videoFrame) => {
            errCountRef.current = 0;
            try {
              const canvas = canvasRef.current;
              if (canvas) {
                if (canvas.width !== videoFrame.displayWidth || canvas.height !== videoFrame.displayHeight) {
                  canvas.width = videoFrame.displayWidth;
                  canvas.height = videoFrame.displayHeight;
                }
                const ctx = canvas.getContext("2d", { alpha: false });
                ctx?.drawImage(videoFrame, 0, 0, canvas.width, canvas.height);
                if (!firstFrameRef.current) {
                  firstFrameRef.current = true;
                  onFirstFrame?.(videoFrame.displayWidth, videoFrame.displayHeight);
                }
              }
            } finally {
              videoFrame.close();
            }
          },
          error: (err) => {
            closeDecoder();
            errCountRef.current += 1;
            if (errCountRef.current >= 3) {
              onUnsupported?.(err instanceof Error ? err.message : "H264 decode error");
            }
          },
        });
        decoder.configure({
          codec: targetCodec,
          codedWidth: width,
          codedHeight: height,
          optimizeForLatency: true,
        });
        entry = { decoder, codec: targetCodec, width, height, waitingForKey: true };
        decoderRef.current = entry;
      }

      if (entry.waitingForKey && !keyframe) return;
      entry.waitingForKey = false;
      if (entry.decoder.decodeQueueSize > 3 && !keyframe) return;

      try {
        entry.decoder.decode(
          new EncodedVideoChunkCtor({
            type: keyframe ? "key" : "delta",
            timestamp: toTimestampUs(timestamp),
            data: packet.payload,
          }),
        );
      } catch (err) {
        errCountRef.current += 1;
        if (errCountRef.current >= 3) {
          onUnsupported?.(err instanceof Error ? err.message : "H264 encode chunk failure");
        }
      }
    };

    for (const pkt of getBufferedGop()) {
      handlePacket(pkt);
    }
    const unsub = subscribePackets(handlePacket);
    return () => {
      unsub();
      closeDecoder();
    };
  }, [subscribePackets, getBufferedGop, onFirstFrame, onUnsupported]);

  return (
    <View pointerEvents="none" style={{ width: "100%", height: "100%" }}>
      {createElement("canvas", {
        ref: canvasRef,
        style: {
          width: "100%",
          height: "100%",
          display: "block",
          objectFit: "contain",
        },
      })}
    </View>
  );
}
