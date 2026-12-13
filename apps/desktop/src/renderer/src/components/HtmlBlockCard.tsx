import type { MessageBlock } from "@sapbot/contracts";
import { Check, CheckSquare, Code2, Copy, Eye, Maximize2, Minimize2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n.js";
import { useActiveIsLight } from "./MarkdownCodeBlock.js";

interface HtmlBlockCardProps {
  block: MessageBlock;
}

export function HtmlBlockCard({ block }: HtmlBlockCardProps) {
  const { t } = useI18n();
  const isLight = useActiveIsLight();
  const [showCode, setShowCode] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  if (block.type === "interaction_summary") {
    return (
      <div className="k3-surface rounded-xl px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
          <CheckSquare className="h-3.5 w-3.5" />
          <span>{block.title}</span>
          <span className="rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-sidebar)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--k3-text-tertiary)]">
            {block.kind}
          </span>
        </div>
        {block.summary && <p className="mt-1 text-[var(--k3-text-secondary)]">{block.summary}</p>}
      </div>
    );
  }

  const rawHtml = block.html;
  const iframeCspMeta =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;\" />";
  const wrappedDoc = /<html[\s>]/i.test(rawHtml)
    ? /<head[\s>]/i.test(rawHtml)
      ? rawHtml.replace(/<head(\s[^>]*)?>/i, (m) => `${m}${iframeCspMeta}`)
      : rawHtml.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${iframeCspMeta}</head>`)
    : `<!doctype html><html><head><meta charset="utf-8" />${iframeCspMeta}<style>html,body{margin:0;padding:12px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:${isLight ? "#ffffff" : "#0e0f12"};color:${isLight ? "#111827" : "#f4f4f5"};line-height:1.5;}</style></head><body>${rawHtml}</body></html>`;

  const heightPx = expanded ? Math.max(460, block.height) : block.height;

  const handleCopyHtml = async () => {
    try {
      await navigator.clipboard.writeText(rawHtml);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard write may fail if document lacks focus.
    }
  };

  return (
    <div className="k3-surface overflow-hidden rounded-xl">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-1.5 text-[11px]">
        <span className="min-w-0 truncate font-semibold text-[var(--k3-text-primary)]">
          {block.title || t("Interactive HTML Output", "Keluaran HTML Interaktif")}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-pressed={showCode}
            onClick={() => setShowCode((v) => !v)}
            className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-0.5"
          >
            {showCode ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            {showCode ? t("Preview", "Pratinjau") : t("Code", "Kode")}
          </button>
          <button
            type="button"
            aria-pressed={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-0.5"
          >
            {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            {expanded ? t("Compact", "Ringkas") : t("Expand", "Perluas")}
          </button>
          <button
            type="button"
            onClick={() => void handleCopyHtml()}
            title={t("Copy HTML", "Salin HTML")}
            aria-label={t("Copy HTML", "Salin HTML")}
            className="k3-cta-secondary rounded p-1 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {showCode ? (
        <pre className="max-h-96 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-[var(--k3-text-secondary)]">
          {rawHtml}
        </pre>
      ) : (
        <iframe
          title={block.title || "HTML Block"}
          sandbox="allow-scripts"
          srcDoc={wrappedDoc}
          style={{ height: `${heightPx}px` }}
          className="w-full border-0 bg-[var(--k3-bg-elevated)] transition-[height] duration-150"
        />
      )}
    </div>
  );
}
