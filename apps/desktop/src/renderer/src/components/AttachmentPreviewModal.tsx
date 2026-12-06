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
  isPdfAttachment,
  isSafeInlineImageAttachment,
  isTextPreviewableAttachment,
  MAX_TEXT_PREVIEW_CHARS,
  mediaDownloadUrlForAttachment,
  mediaUrlForAttachment,
} from "../utils/attachmentStaging.js";
import { MotionDialog } from "./MotionPrimitives.js";

export interface AttachmentPreviewModalProps {
  attachment: AttachmentRef | null;
  initialText?: string;
  isRemote?: boolean;
  onClose: () => void;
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
  isRemote = false,
  onClose,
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

  const isImage = attachment ? isSafeInlineImageAttachment(attachment) : false;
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
      setTruncated(clipped);
      setLoading(false);
      setPdfBlobUrl(null);
      return;
    }

    if (isImage || (!isText && !isPdf)) {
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
  }, [attachment, initialText, isImage, isPdf, isText, t]);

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
          className="sapbot-matte-panel flex h-full w-full flex-col overflow-hidden rounded-2xl border shadow-2xl"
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5 text-xs text-slate-200">
            <div className="flex min-w-0 items-center gap-2">
              {isText ? (
                <FileText className="h-4 w-4 shrink-0 text-sky-400" />
              ) : isPdf ? (
                <FileCode className="h-4 w-4 shrink-0 text-amber-400" />
              ) : (
                <FileText className="h-4 w-4 shrink-0 text-slate-400" />
              )}
              <span className="truncate font-medium">{attachment.name}</span>
              {sizeLabel ? (
                <span className="shrink-0 rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {sizeLabel}
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {isImage ? (
                <>
                  <button
                    type="button"
                    aria-label={t("Zoom out", "Perkecil")}
                    onClick={() => setZoom((prev) => Math.max(0.25, Number((prev - 0.25).toFixed(2))))}
                    className="sapbot-press rounded-lg border border-slate-700 p-1.5 hover:bg-slate-800"
                    title={t("Zoom out", "Perkecil")}
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-11 text-center font-mono text-[11px]">{Math.round(zoom * 100)}%</span>
                  <button
                    type="button"
                    aria-label={t("Zoom in", "Perbesar")}
                    onClick={() => setZoom((prev) => Math.min(4, Number((prev + 0.25).toFixed(2))))}
                    className="sapbot-press rounded-lg border border-slate-700 p-1.5 hover:bg-slate-800"
                    title={t("Zoom in", "Perbesar")}
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("Reset zoom to 100%", "Setel ulang zoom ke 100%")}
                    onClick={() => setZoom(1)}
                    className="sapbot-press rounded-lg border border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-800"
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
                    className="sapbot-press inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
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
                      className="sapbot-press inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] text-sky-200 hover:bg-sky-500/25"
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
                  className="sapbot-press inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                >
                  <Folder className="h-3.5 w-3.5" />
                  {t("Show in Finder", "Buka di Finder")}
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => triggerAttachmentDownload(attachment)}
                className="sapbot-press inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                {t("Download", "Unduh")}
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label={t("Close preview", "Tutup pratinjau")}
                className="sapbot-press rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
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
                  className="fixed inset-0 cursor-zoom-out"
                />
                <img
                  src={mediaUrlForAttachment(attachment)}
                  alt={attachment.name}
                  style={{
                    transform: `scale(${zoom})`,
                    transformOrigin: "center center",
                  }}
                  className="relative z-10 m-auto max-h-full max-w-full rounded-xl object-contain transition-transform duration-150"
                />
              </div>
            ) : loading ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                <span>{t("Loading file preview...", "Memuat pratinjau berkas...")}</span>
              </div>
            ) : error ? (
              <div className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
                <p>{error}</p>
                <button
                  type="button"
                  onClick={() => triggerAttachmentDownload(attachment)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/30"
                >
                  <Download className="h-3.5 w-3.5" />
                  {t("Download file instead", "Unduh berkas saja")}
                </button>
              </div>
            ) : isPdf && pdfBlobUrl ? (
              <iframe
                title={attachment.name}
                src={pdfBlobUrl}
                className="h-full min-h-[60vh] w-full rounded-xl border border-slate-800 bg-white"
              />
            ) : isText && !detectedBinary && textContent !== null ? (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                {truncated ? (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
                    {t(
                      `Preview truncated to ${MAX_TEXT_PREVIEW_CHARS.toLocaleString()} characters. Download to inspect the complete file.`,
                      `Pratinjau dipotong pada ${MAX_TEXT_PREVIEW_CHARS.toLocaleString()} karakter. Unduh berkas untuk melihat seluruh isi.`,
                    )}
                  </div>
                ) : null}
                <pre className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-800/80 bg-black/40 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-slate-200 select-text">
                  {textContent || t("(Empty text file)", "(Berkas teks kosong)")}
                </pre>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-300">
                <div className="font-semibold text-slate-100">
                  {t(
                    "Binary or unsupported inline preview",
                    "Berkas biner / belum mendukung pratinjau langsung",
                  )}
                </div>
                <div className="space-y-1 text-[11px] text-slate-400">
                  <div>
                    {t("File:", "Berkas:")}{" "}
                    <span className="font-mono text-slate-200">{attachment.name}</span>
                  </div>
                  <div>
                    {t("Type:", "Tipe:")}{" "}
                    <span className="font-mono text-slate-200">
                      {attachment.mimeType || "application/octet-stream"}
                    </span>
                  </div>
                  {sizeLabel ? (
                    <div>
                      {t("Size:", "Ukuran:")} <span className="font-mono text-slate-200">{sizeLabel}</span>
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {canRevealLocal ? (
                    <button
                      type="button"
                      onClick={() => void handleRevealLocal()}
                      className="sapbot-press inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
                    >
                      <Folder className="h-3.5 w-3.5" />
                      {t("Show in Finder", "Buka di Finder")}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => triggerAttachmentDownload(attachment)}
                    className="sapbot-press inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/20 px-3 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/30"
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
