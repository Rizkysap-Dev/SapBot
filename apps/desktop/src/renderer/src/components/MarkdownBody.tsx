import "@speed-highlight/core/themes/github-dark.css";
import "katex/dist/katex.min.css";
import { FileText, X } from "lucide-react";
import { type ComponentPropsWithoutRef, memo, useMemo, useState } from "react";
import Markdown, { type Components, defaultUrlTransform, type UrlTransform } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import {
  isSafeMarkdownImageSrc,
  resolveInlineFileChipTarget,
  resolveWorkspaceFileLinkHref,
} from "../../../shared/attachment-helpers.js";
import { partitionStreamingMarkdown, stripSpokenTags } from "../../../shared/streaming-markdown.js";
import { useI18n } from "../i18n.js";
import { MarkdownChartBlock } from "./MarkdownChartBlock.js";
import {
  HighlightedCodeBlock,
  MarkdownDataTable,
  MarkdownStreamingContext,
  MermaidDiagramBlock,
} from "./MarkdownCodeBlock.js";
import { MotionDialog } from "./MotionPrimitives.js";

const markdownUrlTransform: UrlTransform = (url, key, node) => {
  if (key === "src" && node.tagName === "img") {
    return isSafeMarkdownImageSrc(url) ? url : "";
  }
  if (key === "href" && node.tagName === "a" && resolveWorkspaceFileLinkHref(url)) {
    return url.trim();
  }
  return defaultUrlTransform(url);
};

interface MarkdownBodyProps {
  content: string;
  isStreaming?: boolean;
  onOpenWorkspaceFile?: (relativePath: string) => void;
  onOpenExternalLink?: (url: string) => void;
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

const MemoizedMarkdownBlock = memo(function MemoizedMarkdownBlock({
  block,
  components,
}: {
  block: string;
  components: Components;
}) {
  return (
    <Markdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      urlTransform={markdownUrlTransform}
      components={components}
    >
      {block}
    </Markdown>
  );
});

export const MarkdownBody = memo(function MarkdownBody({
  content,
  isStreaming = false,
  onOpenWorkspaceFile,
  onOpenExternalLink,
}: MarkdownBodyProps) {
  const { t } = useI18n();
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const cleanedContent = useMemo(() => stripSpokenTags(content), [content]);
  const { stableBlocks, tailBlock } = useMemo(
    () => partitionStreamingMarkdown(cleanedContent, isStreaming),
    [cleanedContent, isStreaming],
  );

  const markdownComponents = useMemo<Components>(
    () => ({
      pre: ({ children }) => <>{children}</>,
      code: ({ className, children, ...props }: ComponentPropsWithoutRef<"code">) => {
        const match = /language-([^\s]+)/.exec(className ?? "");
        const raw = String(children).replace(/\n$/, "");
        const isBlock = Boolean(match) || raw.includes("\n");
        if (!isBlock) {
          const inlineFileTarget = onOpenWorkspaceFile ? resolveInlineFileChipTarget(raw) : null;
          if (inlineFileTarget && onOpenWorkspaceFile) {
            return (
              <button
                type="button"
                onClick={() => onOpenWorkspaceFile(inlineFileTarget)}
                title={t(`Preview ${inlineFileTarget}`, `Pratinjau ${inlineFileTarget}`)}
                className="k3-cta-secondary mx-0.5 inline-flex max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[12px] font-medium hover:border-sky-400/50 hover:text-sky-200"
              >
                <FileText className="h-3 w-3 shrink-0" />
                <span className="truncate">{raw}</span>
              </button>
            );
          }
          return (
            <code className={className} {...props}>
              {children}
            </code>
          );
        }
        const language = (match?.[1] ?? "text").trim();
        const lowerLang = language.toLowerCase();
        if (lowerLang === "mermaid") {
          return <MermaidDiagramBlock code={raw} />;
        }
        if (lowerLang === "chart") {
          return <MarkdownChartBlock code={raw} />;
        }
        return <HighlightedCodeBlock language={language} code={raw} />;
      },
      table: ({ children }) => <MarkdownDataTable>{children}</MarkdownDataTable>,
      img: ({ src, alt }) => {
        if (!src || !isSafeMarkdownImageSrc(src)) return null;
        return (
          <button
            type="button"
            onClick={() => setLightboxImage({ src, alt: alt ?? t("Image", "Gambar") })}
            aria-label={t(`Preview ${alt || "image"}`, `Pratinjau ${alt || "gambar"}`)}
            className="k3-surface group my-2 block max-w-full overflow-hidden rounded-xl text-left"
          >
            <img
              src={src}
              alt={alt ?? t("Image", "Gambar")}
              className="max-h-80 max-w-full object-contain transition group-hover:opacity-90"
            />
            {alt && <div className="px-2.5 py-1 text-[11px] text-[var(--k3-text-tertiary)]">{alt}</div>}
          </button>
        );
      },
      a: ({ href, children }) => {
        const workspaceTarget = resolveWorkspaceFileLinkHref(href);
        if (workspaceTarget && onOpenWorkspaceFile) {
          return (
            <button
              type="button"
              onClick={() => onOpenWorkspaceFile(workspaceTarget)}
              className="k3-cta-secondary mx-0.5 inline-flex max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium"
            >
              <FileText className="h-3 w-3 shrink-0" />
              <span className="truncate">{children}</span>
            </button>
          );
        }
        return (
          <a
            href={href}
            onClick={(event) => {
              event.preventDefault();
              if (href && (href.startsWith("http://") || href.startsWith("https://"))) {
                if (onOpenExternalLink) {
                  onOpenExternalLink(href);
                } else {
                  void window.sapbot.openExternalUrl(href);
                }
              }
            }}
          >
            {children}
          </a>
        );
      },
    }),
    [onOpenWorkspaceFile, onOpenExternalLink, t],
  );

  return (
    <div className="sapbot-prose break-words">
      {stableBlocks.map((block, idx) => (
        <MemoizedMarkdownBlock key={idx} block={block} components={markdownComponents} />
      ))}
      {tailBlock ? (
        <MarkdownStreamingContext.Provider value={isStreaming}>
          <MemoizedMarkdownBlock block={tailBlock} components={markdownComponents} />
        </MarkdownStreamingContext.Provider>
      ) : null}

      <MotionDialog
        open={Boolean(lightboxImage && isSafeMarkdownImageSrc(lightboxImage.src))}
        onClose={() => setLightboxImage(null)}
        panelClassName="flex flex-col items-center max-w-[90vw]"
        ariaLabel={lightboxImage?.alt ?? t("Image preview", "Pratinjau gambar")}
      >
        {lightboxImage && isSafeMarkdownImageSrc(lightboxImage.src) ? (
          <div className="flex flex-col items-center">
            <div className="mb-3 flex w-full max-w-4xl items-center justify-between gap-4">
              <span className="truncate text-xs text-[var(--k3-text-secondary)]">{lightboxImage.alt}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label={t("Close image preview", "Tutup pratinjau gambar")}
                className="sapbot-press k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs"
              >
                <X className="h-3.5 w-3.5" />
                {t("Close", "Tutup")}
              </button>
            </div>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.alt}
              className="max-h-[85vh] max-w-[90vw] rounded-2xl border border-[var(--k3-border-subtle)] object-contain shadow-2xl"
            />
          </div>
        ) : null}
      </MotionDialog>
    </div>
  );
});
