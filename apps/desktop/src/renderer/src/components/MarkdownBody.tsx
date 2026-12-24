import "@speed-highlight/core/themes/github-dark.css";
import "katex/dist/katex.min.css";
import { FileText, X } from "lucide-react";
import {
  Children,
  type ComponentPropsWithoutRef,
  cloneElement,
  createContext,
  isValidElement,
  memo,
  type ReactNode,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import Markdown, { type Components, defaultUrlTransform, type UrlTransform } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import {
  extractDirectoryContextCandidates,
  isSafeMarkdownImageSrc,
  resolveInlineFileChipTarget,
  resolveWorkspaceFileLinkHref,
} from "../../../shared/attachment-helpers.js";
import { tokenizeMentionSegments } from "../../../shared/channel-ux.js";
import { partitionStreamingMarkdown, stripSpokenTags } from "../../../shared/streaming-markdown.js";
import { useI18n } from "../i18n.js";
import { A2UiBlock, type GenerativeUiActionHandler, McpAppUiBlock } from "./GenerativeUiBlock.js";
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
  mentionAgents?: ReadonlyArray<{ id: string; name: string }>;
  onOpenWorkspaceFile?: (relativePath: string, fallbackPaths?: string[]) => void;
  onOpenExternalLink?: (url: string) => void;
  onGenerativeUiAction?: GenerativeUiActionHandler;
}

function renderMentionNodes(
  children: ReactNode,
  mentionAgents?: ReadonlyArray<{ id: string; name: string }>,
): ReactNode {
  if (!mentionAgents || mentionAgents.length === 0) return children;
  return Children.map(children, (child) => {
    if (typeof child === "string") {
      if (!child.includes("@")) return child;
      const segments = tokenizeMentionSegments(child, mentionAgents);
      if (!segments.some((s) => s.isMention)) return child;
      return segments.map((seg, idx) =>
        seg.isMention ? (
          <span
            key={`m-${idx}`}
            className="inline-block rounded bg-sky-500/15 px-1 font-medium text-sky-400 ring-1 ring-inset ring-sky-500/30"
          >
            {seg.text}
          </span>
        ) : (
          seg.text
        ),
      );
    }
    if (isValidElement<{ children?: ReactNode }>(child) && child.type !== "code" && child.type !== "a") {
      if (child.props.children !== undefined) {
        return cloneElement(child, undefined, renderMentionNodes(child.props.children, mentionAgents));
      }
    }
    return child;
  });
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];
const MarkdownMentionContext = createContext<ReadonlyArray<{ id: string; name: string }> | undefined>(
  undefined,
);

function MentionAwareBlock({
  children,
  Tag,
}: {
  children?: ReactNode;
  Tag: "p" | "li" | "blockquote" | "td" | "th";
}) {
  const mentionAgents = useContext(MarkdownMentionContext);
  return <Tag>{renderMentionNodes(children, mentionAgents)}</Tag>;
}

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
  mentionAgents,
  onOpenWorkspaceFile,
  onOpenExternalLink,
  onGenerativeUiAction,
}: MarkdownBodyProps) {
  const { t } = useI18n();
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const cleanedContent = useMemo(() => stripSpokenTags(content), [content]);
  const cleanedContentRef = useRef(cleanedContent);
  cleanedContentRef.current = cleanedContent;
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
                onClick={() => {
                  const candidates = extractDirectoryContextCandidates(
                    cleanedContentRef.current,
                    inlineFileTarget,
                  );
                  const [primary, ...rest] = candidates;
                  onOpenWorkspaceFile(primary ?? inlineFileTarget, rest.length > 0 ? rest : undefined);
                }}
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
        if (lowerLang === "a2ui" || lowerLang === "sapbot-ui") {
          return <A2UiBlock code={raw} onAction={onGenerativeUiAction} />;
        }
        if (lowerLang === "mcp-app" || lowerLang === "mcp-ui") {
          return <McpAppUiBlock code={raw} onAction={onGenerativeUiAction} />;
        }
        return <HighlightedCodeBlock language={language} code={raw} />;
      },
      table: ({ children }) => <MarkdownDataTable>{children}</MarkdownDataTable>,
      p: ({ children }) => <MentionAwareBlock Tag="p">{children}</MentionAwareBlock>,
      li: ({ children }) => <MentionAwareBlock Tag="li">{children}</MentionAwareBlock>,
      blockquote: ({ children }) => <MentionAwareBlock Tag="blockquote">{children}</MentionAwareBlock>,
      td: ({ children }) => <MentionAwareBlock Tag="td">{children}</MentionAwareBlock>,
      th: ({ children }) => <MentionAwareBlock Tag="th">{children}</MentionAwareBlock>,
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
    [onOpenWorkspaceFile, onOpenExternalLink, onGenerativeUiAction, t],
  );

  return (
    <MarkdownMentionContext.Provider value={mentionAgents}>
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
    </MarkdownMentionContext.Provider>
  );
});
