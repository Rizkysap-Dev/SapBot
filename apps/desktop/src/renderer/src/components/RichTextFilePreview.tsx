import { useState } from "react";
import { isMarkdownFilePath } from "../../../shared/attachment-helpers.js";
import { useI18n } from "../i18n.js";
import { MarkdownBody } from "./MarkdownBody.js";
import { HighlightedCodeBlock } from "./MarkdownCodeBlock.js";

const CODE_LANG_BY_EXT: Record<string, string> = {
  ".ts": "ts",
  ".tsx": "tsx",
  ".js": "js",
  ".jsx": "jsx",
  ".mjs": "js",
  ".cjs": "js",
  ".json": "json",
  ".py": "py",
  ".sh": "bash",
  ".bash": "bash",
  ".zsh": "bash",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".toml": "toml",
  ".sql": "sql",
  ".html": "html",
  ".css": "css",
  ".xml": "xml",
};

function detectCodeLanguage(filePath: string): string | null {
  const clean = filePath.trim().split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot < 0) return null;
  return CODE_LANG_BY_EXT[clean.slice(dot).toLowerCase()] ?? null;
}

export interface RichTextFilePreviewProps {
  filePath: string;
  content: string;
  onOpenWorkspaceFile?: (relativePath: string, fallbackPaths?: string[]) => void;
  className?: string;
  rawClassName?: string;
}

/**
 * Shared text/Markdown/code document viewer with an automatic `Preview` / `Raw` toggle
 * for `.md`, `.markdown`, and `.mdx` files and syntax highlighting for code files.
 */
export function RichTextFilePreview({
  filePath,
  content,
  onOpenWorkspaceFile,
  className = "text-[13.5px] leading-relaxed text-[var(--k3-text-primary)]",
  rawClassName = "whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-[var(--k3-text-secondary)]",
}: RichTextFilePreviewProps) {
  const { t } = useI18n();
  const isMarkdown = isMarkdownFilePath(filePath);
  const codeLang = isMarkdown ? null : detectCodeLanguage(filePath);
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");

  if (!isMarkdown) {
    if (codeLang) {
      return <HighlightedCodeBlock language={codeLang} code={content} />;
    }
    return <pre className={rawClassName}>{content}</pre>;
  }

  return (
    <div className="space-y-2.5">
      <div className="inline-flex items-center rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-0.5 text-[10.5px]">
        <button
          type="button"
          onClick={() => setViewMode("rendered")}
          aria-pressed={viewMode === "rendered"}
          className={`rounded-md px-2 py-0.5 font-medium transition ${
            viewMode === "rendered"
              ? "sapbot-active-chip text-[var(--k3-text-primary)]"
              : "text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          }`}
        >
          {t("Preview", "Pratinjau")}
        </button>
        <button
          type="button"
          onClick={() => setViewMode("raw")}
          aria-pressed={viewMode === "raw"}
          className={`rounded-md px-2 py-0.5 font-medium transition ${
            viewMode === "raw"
              ? "sapbot-active-chip text-[var(--k3-text-primary)]"
              : "text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          }`}
        >
          {t("Raw", "Mentah")}
        </button>
      </div>
      {viewMode === "rendered" ? (
        <div className={className}>
          <MarkdownBody content={content} onOpenWorkspaceFile={onOpenWorkspaceFile} />
        </div>
      ) : (
        <pre className={rawClassName}>{content}</pre>
      )}
    </div>
  );
}
