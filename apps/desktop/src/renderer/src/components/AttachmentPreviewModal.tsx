import type { AttachmentRef } from "@sapbot/contracts";
import {
  Check,
  Copy,
  Download,
  FileCode,
  FileText,
  Folder,
  Loader2,
  Type,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n.js";
import {
  formatAttachmentSize,
  isAudioAttachment,
  isPdfAttachment,
  isSafeInlineImageAttachment,
  isTextPreviewableAttachment,
  isVideoAttachment,
  MAX_TEXT_PREVIEW_CHARS,
  mediaDownloadUrlForAttachment,
  mediaUrlForAttachment,
} from "../utils/attachmentStaging.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { RichTextFilePreview } from "./RichTextFilePreview.js";

export interface AttachmentPreviewModalProps {
  attachment: AttachmentRef | null;
  initialText?: string;
  initialTruncated?: boolean;
  displayPath?: string;
  isRemote?: boolean;
  onClose: () => void;
  onOpenWorkspaceFile?: (relativePath: string, fallbackPaths?: string[]) => void;
  onInsertIntoComposer?: (text: string, attachment: AttachmentRef) => void;
}

export function triggerAttachmentDownload(att: AttachmentRef): void {
  const link = document.createElement("a");
  link.href = mediaDownloadUrlForAttachment(att);
  link.download = att.name;
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function AttachmentPreviewModal({
  attachment,
  initialText,
  initialTruncated = false,
  displayPath,
  isRemote = false,
  onClose,
  onOpenWorkspaceFile,
  onInsertIntoComposer,
}: AttachmentPreviewModalProps) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [detectedBinary, setDetectedBinary] = useState(false);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);

  const isImage = attachment ? isSafeInlineImageAttachment(attachment) : false;
  const isVideo = attachment ? isVideoAttachment(attachment) : false;
  const isAudio = attachment ? isAudioAttachment(attachment) : false;
  const isPdf = attachment ? isPdfAttachment(attachment) : false;
  const isText = attachment ? initialText !== undefined || isTextPreviewableAttachment(attachment) : false;

  useEffect(() => {
    setZoom(1);
    setError(null);
    setTextContent(null);
    setTruncated(false);
    setDetectedBinary(false);
    setCopied(false);

    if (!attachment) {
      setLoading(false);
      setPdfBlobUrl(null);
      return;
    }

    if (initialText !== undefined) {
      const clipped = initialText.length > MAX_TEXT_PREVIEW_CHARS;
      setTextContent(clipped ? initialText.slice(0, MAX_TEXT_PREVIEW_CHARS) : initialText);
      setTruncated(clipped || initialTruncated);
      setLoading(false);
      setPdfBlobUrl(null);
      return;
    }

    if (isImage || isVideo || isAudio || (!isText && !isPdf)) {
      setLoading(false);
      setPdfBlobUrl(null);
      return;
    }

    const controller = new AbortController();
    let createdObjectUrl: string | null = null;
    setLoading(true);

    void (async () => {
      try {
        const res = await fetch(mediaDownloadUrlForAttachment(attachment), {
          method: "GET",
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(
            t(
              `Failed to load attachment preview (HTTP ${res.status}).`,
              `Gagal memuat pratinjau lampiran (HTTP ${res.status}).`,
            ),
          );
        }

        if (isPdf) {
          const buf = await res.arrayBuffer();
          if (controller.signal.aborted) return;
          const pdfBlob = new Blob([buf], { type: "application/pdf" });
          createdObjectUrl = URL.createObjectURL(pdfBlob);
          setPdfBlobUrl(createdObjectUrl);
          setLoading(false);
          return;
        }

        const raw = await res.text();
        if (controller.signal.aborted) return;
        if (raw.includes("\0")) {
          setDetectedBinary(true);
          setLoading(false);
          return;
        }
        const clipped = raw.length > MAX_TEXT_PREVIEW_CHARS;
        setTextContent(clipped ? raw.slice(0, MAX_TEXT_PREVIEW_CHARS) : raw);
        setTruncated(clipped);
        setLoading(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(
          err instanceof Error
            ? err.message
            : t("Failed to load attachment preview.", "Gagal memuat pratinjau lampiran."),
        );
        setLoading(false);
      }
    })();

    return () => {
      controller.abort();
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [attachment, initialText, initialTruncated, isImage, isPdf, isText, t]);

  const resolvedDisplayPath = displayPath || attachment?.path || "";

  const handleCopyPath = async () => {
    if (!resolvedDisplayPath) return;
    try {
      await navigator.clipboard.writeText(resolvedDisplayPath);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyText = async () => {
    if (!textContent) return;
    try {
      await navigator.clipboard.writeText(textContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(t("Failed to copy text to clipboard.", "Gagal menyalin teks ke papan klip."));
    }
  };

  const handleRevealLocal = async () => {
    if (!attachment || isRemote) return;
    try {
      await window.sapbot.revealInFinder(attachment.path);
    } catch {
      triggerAttachmentDownload(attachment);
    }
  };

  const canRevealLocal = !isRemote;
  const sizeLabel = formatAttachmentSize(attachment?.sizeBytes);

  return (
    <MotionDialog
      open={Boolean(attachment)}
      onClose={onClose}
      panelClassName={
        isImage || isPdf || isText
          ? "flex h-[88vh] w-full max-w-5xl flex-col"
          : "flex w-full max-w-lg flex-col"
      }
      ariaLabel={attachment?.name ?? t("Attachment preview", "Pratinjau lampiran")}
    >
      {attachment ? (
        <div
          className="k3-pane flex h-full w-full flex-col overflow-hidden shadow-2xl"
          onWheel={
            isImage
              ? (e) => {
                  if (e.metaKey || e.ctrlKey) {
                    e.preventDefault();
                    const delta = e.deltaY < 0 ? 0.2 : -0.2;
                    setZoom((prev) => Math.min(4, Math.max(0.25, Number((prev + delta).toFixed(2)))));
                  }
                }
              : undefined
          }
        >
          <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-4 py-2.5 text-xs text-[var(--k3-text-primary)]">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {isText ? (
                <FileText className="h-4 w-4 shrink-0 text-[#5E6AD2]" />
              ) : isPdf ? (
                <FileCode className="h-4 w-4 shrink-0 text-[#FF9829]" />
              ) : (
                <FileText className="h-4 w-4 shrink-0 text-[var(--k3-text-secondary)]" />
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{attachment.name}</span>
                  {sizeLabel ? (
                    <span className="shrink-0 rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--k3-text-secondary)]">
                      {sizeLabel}
                    </span>
                  ) : null}
                </div>
                {resolvedDisplayPath && resolvedDisplayPath !== attachment.name ? (
                  <button
                    type="button"
                    onClick={() => void handleCopyPath()}
                    title={t("Click to copy full path", "Klik untuk menyalin jalur lengkap")}
                    className="block max-w-full truncate font-mono text-[10.5px] text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-secondary)]"
                  >
                    {copiedPath ? t("Path copied!", "Jalur disalin!") : resolvedDisplayPath}
                  </button>
                ) : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {isImage ? (
                <>
                  <button
                    type="button"
                    aria-label={t("Zoom out", "Perkecil")}
                    onClick={() => setZoom((prev) => Math.max(0.25, Number((prev - 0.25).toFixed(2))))}
                    className="k3-cta-secondary sapbot-press p-1.5"
                    title={t("Zoom out", "Perkecil")}
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-11 text-center font-mono text-[11px]">{Math.round(zoom * 100)}%</span>
                  <button
                    type="button"
                    aria-label={t("Zoom in", "Perbesar")}
                    onClick={() => setZoom((prev) => Math.min(4, Number((prev + 0.25).toFixed(2))))}
                    className="k3-cta-secondary sapbot-press p-1.5"
                    title={t("Zoom in", "Perbesar")}
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("Reset zoom to 100%", "Setel ulang zoom ke 100%")}
                    onClick={() => setZoom(1)}
                    className="k3-cta-secondary sapbot-press px-2 py-1 text-[11px]"
                  >
                    100%
                  </button>
                </>
              ) : null}

              {isText && textContent !== null && !detectedBinary ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopyText()}
                    className="k3-cta-secondary sapbot-press inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-[#2CE58B]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copied ? t("Copied", "Tersalin") : t("Copy text", "Salin teks")}
                  </button>
                  {onInsertIntoComposer ? (
                    <button
                      type="button"
                      onClick={() => {
                        onInsertIntoComposer(textContent, attachment);
                        onClose();
                      }}
                      className="sapbot-press inline-flex items-center gap-1 rounded-[8px] border border-[#5E6AD2]/40 bg-[#5E6AD2]/15 px-2.5 py-1 text-[11px] text-[#8A94E8] hover:bg-[#5E6AD2]/25"
                    >
                      <Type className="h-3.5 w-3.5" />
                      {t("Edit as text", "Ubah jadi teks")}
                    </button>
                  ) : null}
                </>
              ) : null}

              {canRevealLocal ? (
                <button
                  type="button"
                  onClick={() => void handleRevealLocal()}
                  className="k3-cta-secondary sapbot-press inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
                >
                  <Folder className="h-3.5 w-3.5" />
                  {t("Show in Finder", "Buka di Finder")}
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => triggerAttachmentDownload(attachment)}
                className="k3-cta-secondary sapbot-press inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
              >
                <Download className="h-3.5 w-3.5" />
                {t("Download", "Unduh")}
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label={t("Close preview", "Tutup pratinjau")}
                className="k3-cta-secondary sapbot-press p-1.5"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="relative flex min-h-0 flex-1 flex-col overflow-auto p-4">
            {isImage ? (
              <div className="relative flex flex-1 overflow-auto p-2">
                <button
                  type="button"
                  aria-label={t("Close image preview", "Tutup pratinjau gambar")}
                  onClick={onClose}
                  className="absolute inset-0 cursor-zoom-out"
                />
                <img
                  src={mediaUrlForAttachment(attachment)}
                  alt={attachment.name}
                  style={{
                    transform: `scale(${zoom})`,
                    transformOrigin: "center center",
                  }}
                  className="relative z-10 m-auto max-h-full max-w-full rounded-[10px] object-contain transition-transform duration-150"
                />
              </div>
            ) : isVideo ? (
              <div className="flex flex-1 items-center justify-center p-2">
                <video
                  src={mediaUrlForAttachment(attachment)}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[72vh] max-w-full rounded-[10px] bg-black"
                >
                  <track kind="captions" />
                </video>
              </div>
            ) : isAudio ? (
              <div className="k3-surface flex flex-col items-center gap-3 rounded-[10px] p-6">
                <span className="text-xs font-medium text-[var(--k3-text-primary)]">{attachment.name}</span>
                <audio
                  src={mediaUrlForAttachment(attachment)}
                  controls
                  preload="metadata"
                  className="w-full max-w-md"
                >
                  <track kind="captions" />
                </audio>
              </div>
            ) : loading ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-[var(--k3-text-secondary)]">
                <Loader2 className="h-5 w-5 animate-spin text-[#5E6AD2]" />
                <span>{t("Loading file preview...", "Memuat pratinjau berkas...")}</span>
              </div>
            ) : error ? (
              <div className="space-y-3 rounded-[10px] border border-[#E5484D]/35 bg-[#E5484D]/10 p-4 text-xs text-[#E5484D]">
                <p>{error}</p>
                <button
                  type="button"
                  onClick={() => triggerAttachmentDownload(attachment)}
                  className="k3-cta-danger inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t("Download file instead", "Unduh berkas saja")}
                </button>
              </div>
            ) : isPdf && pdfBlobUrl ? (
              <iframe
                title={attachment.name}
                src={pdfBlobUrl}
                className="h-full min-h-[60vh] w-full rounded-[10px] border border-[var(--k3-border-subtle)] bg-white"
              />
            ) : isText && !detectedBinary && textContent !== null ? (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                {truncated ? (
                  <div className="rounded-[8px] border border-[#FF9829]/35 bg-[#FF9829]/10 px-3 py-1.5 text-[11px] text-[#FF9829]">
                    {t(
                      `Preview truncated to ${MAX_TEXT_PREVIEW_CHARS.toLocaleString()} characters. Download to inspect the complete file.`,
                      `Pratinjau dipotong pada ${MAX_TEXT_PREVIEW_CHARS.toLocaleString()} karakter. Unduh berkas untuk melihat seluruh isi.`,
                    )}
                  </div>
                ) : null}
                <div className="k3-surface min-h-0 flex-1 overflow-auto p-5 select-text">
                  <RichTextFilePreview
                    filePath={attachment.name || attachment.path}
                    content={textContent || t("(Empty text file)", "(Berkas teks kosong)")}
                    onOpenWorkspaceFile={onOpenWorkspaceFile}
                    rawClassName="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--k3-text-primary)]"
                  />
                </div>
              </div>
            ) : (
              <div className="k3-surface flex flex-col items-start gap-3 p-4 text-xs text-[var(--k3-text-secondary)]">
                <div className="font-semibold text-[var(--k3-text-primary)]">
                  {t(
                    "Binary or unsupported inline preview",
                    "Berkas biner / belum mendukung pratinjau langsung",
                  )}
                </div>
                <div className="space-y-1 text-[11px] text-[var(--k3-text-secondary)]">
                  <div>
                    {t("File:", "Berkas:")}{" "}
                    <span className="font-mono text-[var(--k3-text-primary)]">{attachment.name}</span>
                  </div>
                  <div>
                    {t("Type:", "Tipe:")}{" "}
                    <span className="font-mono text-[var(--k3-text-primary)]">
                      {attachment.mimeType || "application/octet-stream"}
                    </span>
                  </div>
                  {sizeLabel ? (
                    <div>
                      {t("Size:", "Ukuran:")}{" "}
                      <span className="font-mono text-[var(--k3-text-primary)]">{sizeLabel}</span>
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {canRevealLocal ? (
                    <button
                      type="button"
                      onClick={() => void handleRevealLocal()}
                      className="k3-cta-secondary sapbot-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                    >
                      <Folder className="h-3.5 w-3.5" />
                      {t("Show in Finder", "Buka di Finder")}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => triggerAttachmentDownload(attachment)}
                    className="k3-cta-primary sapbot-press inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t("Download file", "Unduh berkas")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </MotionDialog>
  );
}
