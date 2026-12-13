import { useState } from "react";
import { isMarkdownFilePath } from "../../../shared/attachment-helpers.js";
import { useI18n } from "../i18n.js";
import { MarkdownBody } from "./MarkdownBody.js";

export interface RichTextFilePreviewProps {
  filePath: string;
  content: string;
  onOpenWorkspaceFile?: (relativePath: string) => void;
  className?: string;
  rawClassName?: string;
}

/**
 * Shared text/Markdown document viewer with an automatic `Preview` / `Raw` toggle
 * for `.md`, `.markdown`, and `.mdx` files.
 */
export function RichTextFilePreview({
  filePath,
  content,
  onOpenWorkspaceFile,
  className = "text-[13px] leading-relaxed text-[var(--k3-text-primary)]",
  rawClassName = "whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-[var(--k3-text-secondary)]",
}: RichTextFilePreviewProps) {
  const { t } = useI18n();
  const isMarkdown = isMarkdownFilePath(filePath);
  const [viewMode, setViewMode] = useState<"rendered" | "raw">("rendered");

  if (!isMarkdown) {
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
