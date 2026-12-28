import { Check, Columns2, Copy, FileCode2, Rows3, X } from "lucide-react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n.js";

export interface DiffLine {
  kind: "context" | "add" | "del" | "hunk";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface ParsedDiffFile {
  path: string;
  additions: number;
  deletions: number;
  lines: DiffLine[];
}

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

/**
 * Parses a standard unified Git diff (`diff --git ...` / `@@ -a,b +c,d @@`) into
 * structured per-file hunks with exact old/new line numbers.
 */
export function parseUnifiedDiff(rawDiff: string): ParsedDiffFile[] {
  const files: ParsedDiffFile[] = [];
  if (!rawDiff.trim()) return files;

  let current: ParsedDiffFile | null = null;
  let oldLine = 0;
  let newLine = 0;

  const pushFile = (filePath: string): ParsedDiffFile => {
    const file: ParsedDiffFile = {
      path: filePath || "diff",
      additions: 0,
      deletions: 0,
      lines: [],
    };
    files.push(file);
    return file;
  };

  for (const rawLine of rawDiff.split(/\r?\n/)) {
    if (rawLine.startsWith("diff --git ")) {
      const m = rawLine.match(/^diff --git a\/(.+?) b\/(.+)$/);
      current = pushFile(m?.[2] ?? m?.[1] ?? rawLine.slice(11));
      continue;
    }
    if (rawLine.startsWith("+++ b/") || rawLine.startsWith("+++ ")) {
      const nextPath = rawLine.startsWith("+++ b/") ? rawLine.slice(6) : rawLine.slice(4);
      if (!current) {
        current = pushFile(nextPath);
      } else if (nextPath && nextPath !== "/dev/null") {
        current.path = nextPath;
      }
      continue;
    }
    if (
      rawLine.startsWith("--- ") ||
      rawLine.startsWith("index ") ||
      rawLine.startsWith("new file mode") ||
      rawLine.startsWith("deleted file mode") ||
      rawLine.startsWith("similarity index") ||
      rawLine.startsWith("rename from ") ||
      rawLine.startsWith("rename to ")
    ) {
      continue;
    }
    if (rawLine.startsWith("@@ ")) {
      if (!current) {
        current = pushFile("changes");
      }
      const m = rawLine.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      oldLine = m?.[1] ? Number.parseInt(m[1], 10) : 1;
      newLine = m?.[2] ? Number.parseInt(m[2], 10) : 1;
      current.lines.push({ kind: "hunk", oldLine: null, newLine: null, text: rawLine });
      continue;
    }
    if (!current) continue;

    if (rawLine.startsWith("+")) {
      current.additions += 1;
      current.lines.push({ kind: "add", oldLine: null, newLine, text: rawLine.slice(1) });
      newLine += 1;
    } else if (rawLine.startsWith("-")) {
      current.deletions += 1;
      current.lines.push({ kind: "del", oldLine, newLine: null, text: rawLine.slice(1) });
      oldLine += 1;
    } else if (rawLine.startsWith(" ")) {
      current.lines.push({ kind: "context", oldLine, newLine, text: rawLine.slice(1) });
      oldLine += 1;
      newLine += 1;
    } else if (rawLine.startsWith("\\ No newline")) {
      current.lines.push({ kind: "hunk", oldLine: null, newLine: null, text: rawLine });
    }
  }

  return files;
}

/**
 * Aligns unified diff lines into side-by-side Split view rows, pairing consecutive
 * deletions and additions across left & right columns cleanly.
 */
export function buildSplitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line) break;
    if (line.kind === "hunk" || line.kind === "context") {
      rows.push({ left: line, right: line });
      i += 1;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]?.kind === "del") {
      const item = lines[i];
      if (item) dels.push(item);
      i += 1;
    }
    while (i < lines.length && lines[i]?.kind === "add") {
      const item = lines[i];
      if (item) adds.push(item);
      i += 1;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k += 1) {
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}

/**
 * Synthesizes a clean unified diff directly from an `edit_file` or `write_file` tool call payload
 * so users can inspect every inline file mutation visually in Unified or Split view.
 */
export function buildToolCallUnifiedDiff(toolName: string, rawInput?: string): string | null {
  if (!rawInput) return null;
  const lower = toolName.toLowerCase();
  if (lower !== "edit_file" && lower !== "write_file") return null;
  let parsed: Record<string, unknown>;
  try {
    const val: unknown = JSON.parse(rawInput);
    if (!val || typeof val !== "object" || Array.isArray(val)) return null;
    parsed = val as Record<string, unknown>;
  } catch {
    return null;
  }

  const filePath = String(parsed.path ?? parsed.file_path ?? parsed.filePath ?? "file").trim() || "file";
  if (lower === "write_file") {
    const content = typeof parsed.content === "string" ? parsed.content : "";
    const contentLines = content.split(/\r?\n/);
    const body = contentLines.map((l) => `+${l}`).join("\n");
    return `diff --git a/${filePath} b/${filePath}\n--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${contentLines.length} @@\n${body}`;
  }

  const edits: Array<{ oldStr: string; newStr: string }> = [];
  if (Array.isArray(parsed.edits)) {
    for (const item of parsed.edits) {
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        const oldStr = String(rec.old_text ?? rec.oldText ?? rec.target ?? rec.search ?? "");
        const newStr = String(rec.new_text ?? rec.newText ?? rec.replacement ?? rec.replace ?? "");
        if (oldStr || newStr) edits.push({ oldStr, newStr });
      }
    }
  } else {
    const oldStr = String(parsed.old_text ?? parsed.oldText ?? parsed.target ?? parsed.search ?? "");
    const newStr = String(parsed.new_text ?? parsed.newText ?? parsed.replacement ?? parsed.replace ?? "");
    if (oldStr || newStr) edits.push({ oldStr, newStr });
  }

  if (edits.length === 0) return null;

  const hunks = edits.map((e, idx) => {
    const oldLines = e.oldStr ? e.oldStr.split(/\r?\n/) : [];
    const newLines = e.newStr ? e.newStr.split(/\r?\n/) : [];
    const header = `@@ -1,${oldLines.length} +1,${newLines.length} @@ edit #${idx + 1}`;
    const body = [...oldLines.map((l) => `-${l}`), ...newLines.map((l) => `+${l}`)].join("\n");
    return `${header}\n${body}`;
  });
  return `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n${hunks.join("\n")}`;
}

export interface VisualDiffViewerModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  diffText: string;
  truncated?: boolean;
  loading?: boolean;
  error?: string | null;
  onClose: () => void;
}

export function VisualDiffViewerModal({
  open,
  title,
  subtitle,
  diffText,
  truncated = false,
  loading = false,
  error = null,
  onClose,
}: VisualDiffViewerModalProps): React.JSX.Element | null {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState<"split" | "unified">("split");
  const [selectedFileIdx, setSelectedFileIdx] = useState<number>(0);
  const [copied, setCopied] = useState(false);

  const parsedFiles = useMemo(() => parseUnifiedDiff(diffText), [diffText]);

  useEffect(() => {
    setSelectedFileIdx(0);
  }, [diffText, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeFile = parsedFiles[selectedFileIdx] ?? parsedFiles[0] ?? null;
  const splitRows = activeFile ? buildSplitRows(activeFile.lines) : [];
  const totalAdditions = parsedFiles.reduce((acc, f) => acc + f.additions, 0);
  const totalDeletions = parsedFiles.reduce((acc, f) => acc + f.deletions, 0);

  const handleCopyDiff = async () => {
    try {
      await navigator.clipboard.writeText(diffText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="flex h-[86vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[var(--k3-border-strong)] bg-[var(--k3-bg-surface)] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileCode2 className="h-4 w-4 shrink-0 text-[var(--sapbot-accent)]" />
              <h2 className="truncate text-sm font-semibold text-[var(--k3-text-primary)]">{title}</h2>
              {parsedFiles.length > 0 ? (
                <span className="font-mono text-[11px]">
                  <span className="text-emerald-400">+{totalAdditions}</span>{" "}
                  <span className="text-rose-400">-{totalDeletions}</span>
                </span>
              ) : null}
            </div>
            {subtitle ? (
              <div className="mt-0.5 truncate text-[11px] text-[var(--k3-text-tertiary)]">{subtitle}</div>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode("split")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                  viewMode === "split"
                    ? "bg-[var(--sapbot-accent)] text-[color:var(--sapbot-on-accent)]"
                    : "text-[var(--k3-text-secondary)]"
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" />
                {t("Split", "Berdampingan")}
              </button>
              <button
                type="button"
                onClick={() => setViewMode("unified")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                  viewMode === "unified"
                    ? "bg-[var(--sapbot-accent)] text-[color:var(--sapbot-on-accent)]"
                    : "text-[var(--k3-text-secondary)]"
                }`}
              >
                <Rows3 className="h-3.5 w-3.5" />
                {t("Unified", "Terpadu")}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyDiff()}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? t("Copied", "Disalin") : t("Copy Diff", "Salin Diff")}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("Close diff viewer", "Tutup penampil diff")}
              className="k3-cta-secondary rounded-lg p-1.5"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* File Selector Tabs */}
        {parsedFiles.length > 1 ? (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-4 py-2">
            {parsedFiles.map((file, idx) => (
              <button
                key={`${file.path}-${idx}`}
                type="button"
                onClick={() => setSelectedFileIdx(idx)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                  selectedFileIdx === idx
                    ? "border-[var(--sapbot-accent)] bg-[var(--sapbot-accent)]/15 text-[var(--k3-text-primary)]"
                    : "border-[var(--k3-border-subtle)] text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-elevated)]"
                }`}
              >
                <span className="max-w-[260px] truncate">{file.path}</span>
                <span className="text-emerald-400">+{file.additions}</span>
                <span className="text-rose-400">-{file.deletions}</span>
              </button>
            ))}
          </div>
        ) : null}

        {truncated ? (
          <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-300">
            {t(
              "Diff output was truncated at 250KB for responsiveness.",
              "Tampilan diff dipotong pada 250KB agar tetap responsif.",
            )}
          </div>
        ) : null}

        {/* Diff Body */}
        <div className="min-h-0 flex-1 overflow-auto font-mono text-[12px] leading-relaxed">
          {loading ? (
            <div className="p-8 text-center text-xs text-[var(--k3-text-secondary)]">
              {t("Loading diff...", "Memuat diff...")}
            </div>
          ) : error ? (
            <div className="p-6 text-xs text-rose-400">{error}</div>
          ) : !activeFile ? (
            <div className="p-8 text-center text-xs text-[var(--k3-text-tertiary)]">
              {t("No text diff changes found.", "Tidak ada perubahan diff teks.")}
            </div>
          ) : viewMode === "unified" ? (
            <div className="min-w-[640px]">
              <div className="sticky top-0 z-10 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-1.5 text-[11px] font-semibold text-[var(--k3-text-primary)]">
                {activeFile.path}
              </div>
              {activeFile.lines.map((line, idx) => (
                <div
                  key={`u-${idx}`}
                  className={`flex items-stretch border-b border-transparent px-2 ${
                    line.kind === "add"
                      ? "bg-emerald-500/12 text-emerald-200"
                      : line.kind === "del"
                        ? "bg-rose-500/12 text-rose-200"
                        : line.kind === "hunk"
                          ? "bg-sky-500/10 text-sky-300"
                          : "text-[var(--k3-text-primary)]"
                  }`}
                >
                  <span className="w-11 shrink-0 select-none pr-2 text-right text-[10px] text-[var(--k3-text-tertiary)]">
                    {line.oldLine ?? ""}
                  </span>
                  <span className="w-11 shrink-0 select-none pr-2 text-right text-[10px] text-[var(--k3-text-tertiary)]">
                    {line.newLine ?? ""}
                  </span>
                  <span className="w-5 shrink-0 select-none text-center font-bold">
                    {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                  </span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{line.text || " "}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="min-w-[820px]">
              <div className="sticky top-0 z-10 grid grid-cols-2 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] text-[11px] font-semibold text-[var(--k3-text-primary)]">
                <div className="border-r border-[var(--k3-border-subtle)] px-3 py-1.5">
                  {t("Before", "Sebelum")} · {activeFile.path}
                </div>
                <div className="px-3 py-1.5">
                  {t("After", "Sesudah")} · {activeFile.path}
                </div>
              </div>
              {splitRows.map((row, idx) => (
                <div
                  key={`s-${idx}`}
                  className="grid grid-cols-2 border-b border-[var(--k3-border-subtle)]/30"
                >
                  <div
                    className={`flex items-stretch border-r border-[var(--k3-border-subtle)] px-2 ${
                      row.left?.kind === "del"
                        ? "bg-rose-500/12 text-rose-200"
                        : row.left?.kind === "hunk"
                          ? "bg-sky-500/10 text-sky-300"
                          : "text-[var(--k3-text-primary)]"
                    }`}
                  >
                    <span className="w-10 shrink-0 select-none pr-2 text-right text-[10px] text-[var(--k3-text-tertiary)]">
                      {row.left?.oldLine ?? ""}
                    </span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                      {row.left?.text ?? ""}
                    </span>
                  </div>
                  <div
                    className={`flex items-stretch px-2 ${
                      row.right?.kind === "add"
                        ? "bg-emerald-500/12 text-emerald-200"
                        : row.right?.kind === "hunk"
                          ? "bg-sky-500/10 text-sky-300"
                          : "text-[var(--k3-text-primary)]"
                    }`}
                  >
                    <span className="w-10 shrink-0 select-none pr-2 text-right text-[10px] text-[var(--k3-text-tertiary)]">
                      {row.right?.newLine ?? ""}
                    </span>
                    <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                      {row.right?.text ?? ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
