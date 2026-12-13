import type { AttachmentRef } from "@sapbot/contracts";
import { Download, Film, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n.js";
import { mediaUrlForAttachment } from "../../utils/attachmentStaging.js";
import { triggerAttachmentDownload } from "../AttachmentPreviewModal.js";

export interface VideoAttachmentCardProps {
  attachment: AttachmentRef;
}

type VideoPlaybackState = "idle" | "buffering" | "stalled" | "error";

/**
 * Shared inline `<video>` card with HTTP Range stream retry and codec/network error recovery
 * for both DM chat and Channel messages.
 */
export function VideoAttachmentCard({ attachment }: VideoAttachmentCardProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [playbackState, setPlaybackState] = useState<VideoPlaybackState>("idle");
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const clearStallTimer = () => {
    if (stallTimerRef.current !== null) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  };

  useEffect(() => clearStallTimer, []);

  const baseSrc = mediaUrlForAttachment(attachment);
  const videoSrc = reloadNonce > 0 ? `${baseSrc}&reload=${reloadNonce}` : baseSrc;

  const handleRetry = () => {
    clearStallTimer();
    setErrorReason(null);
    setPlaybackState("buffering");
    setReloadNonce((n) => n + 1);
  };

  return (
    <div className="k3-surface w-full max-w-md overflow-hidden rounded-xl">
      <video
        ref={videoRef}
        key={`${attachment.path}:${reloadNonce}`}
        controls
        playsInline
        preload="metadata"
        src={videoSrc}
        className="max-h-64 w-full bg-black"
        onCanPlay={() => {
          clearStallTimer();
          setErrorReason(null);
          setPlaybackState("idle");
        }}
        onPlaying={() => {
          clearStallTimer();
          setErrorReason(null);
          setPlaybackState("idle");
        }}
        onPause={() => {
          clearStallTimer();
          if (playbackState !== "error") {
            setPlaybackState("idle");
          }
        }}
        onWaiting={() => {
          clearStallTimer();
          stallTimerRef.current = setTimeout(() => {
            setPlaybackState((prev) => (prev === "error" ? prev : "stalled"));
          }, 3500);
        }}
        onStalled={() => {
          clearStallTimer();
          stallTimerRef.current = setTimeout(() => {
            setPlaybackState((prev) => (prev === "error" ? prev : "stalled"));
          }, 3500);
        }}
        onError={(e) => {
          clearStallTimer();
          const code = e.currentTarget.error?.code;
          setPlaybackState("error");
          if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED || code === MediaError.MEDIA_ERR_DECODE) {
            setErrorReason(
              t(
                "Codec or container cannot play inline. Try Download to open natively.",
                "Codec/format video tidak didukung pemutar inline. Gunakan Unduh untuk membuka langsung.",
              ),
            );
          } else {
            setErrorReason(
              t(
                "Video stream interrupted. Try Reload or Download.",
                "Streaming video terputus. Coba Muat Ulang atau Unduh.",
              ),
            );
          }
        }}
      >
        <track kind="captions" />
      </video>

      {(playbackState === "stalled" || playbackState === "error") && (
        <div className="flex items-center justify-between gap-2 border-t border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-200">
          <span className="min-w-0 truncate">
            {errorReason ??
              t(
                "Video buffering is stalled. Reload stream or download.",
                "Buffer video macet. Muat ulang stream atau unduh.",
              )}
          </span>
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-medium text-amber-100 hover:bg-amber-500/20"
          >
            <RefreshCw className="h-3 w-3" />
            {t("Reload", "Muat Ulang")}
          </button>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-2.5 py-1 text-[10px] text-[color:var(--k3-text-secondary)]">
        <span className="flex min-w-0 items-center gap-1.5">
          <Film className="h-3 w-3 shrink-0 text-[color:var(--k3-text-secondary)]" />
          <span className="truncate">{attachment.name}</span>
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex shrink-0 items-center gap-1 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
            title={t("Reload video", "Muat ulang video")}
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => triggerAttachmentDownload(attachment)}
            className="inline-flex shrink-0 items-center gap-1 font-medium text-emerald-300 hover:underline"
            title={t(`Download ${attachment.name}`, `Unduh ${attachment.name}`)}
          >
            <Download className="h-3 w-3" />
            {t("Download", "Unduh")}
          </button>
        </div>
      </div>
    </div>
  );
}
