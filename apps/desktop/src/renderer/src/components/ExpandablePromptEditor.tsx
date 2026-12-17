import { Check, Columns2, Copy, Eye, Maximize2, Pencil, RotateCcw, Save, X } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n.js";
import { isSubmitShortcut } from "./K3Primitives.js";
import { MarkdownBody } from "./MarkdownBody.js";
import { MotionDialog } from "./MotionPrimitives.js";

export interface ExpandablePromptEditorProps {
  id?: string;
  label?: React.ReactNode;
  ariaLabel?: string;
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  maxLength?: number;
  monospace?: boolean;
  insertVariables?: readonly string[];
  dirty?: boolean;
  saving?: boolean;
  onSave?: (value: string) => void | Promise<void>;
  onRevert?: () => void;
  saveLabel?: string;
  enableMarkdownPreview?: boolean;
  modalTitle?: string;
  modalSubtitle?: string;
  submitFormOnModEnter?: boolean;
  disabled?: boolean;
  className?: string;
  textareaClassName?: string;
}

type EditorViewMode = "edit" | "split" | "preview";

/**
 * Reusable ergonomic long-text / instruction editor.
 * Provides a comfortable inline resizable textarea + a 1-click Expand Fullscreen Modal (`Cmd+Shift+E`)
 * with Edit / Split / Markdown Preview modes, monospace toggle, variable insert chips, char/line/token stats,
 * Copy, Revert, and explicit Save (`Cmd+S`).
 */
export function ExpandablePromptEditor({
  id,
  label,
  ariaLabel,
  value,
  onChange,
  placeholder,
  rows = 4,
  maxLength,
  monospace = false,
  insertVariables,
  dirty = false,
  saving = false,
  onSave,
  onRevert,
  saveLabel,
  enableMarkdownPreview = true,
  modalTitle,
  modalSubtitle,
  submitFormOnModEnter = false,
  disabled = false,
  className = "",
  textareaClassName = "",
}: ExpandablePromptEditorProps) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [viewMode, setViewMode] = useState<EditorViewMode>("edit");
  const [useMono, setUseMono] = useState(monospace);
  const [copied, setCopied] = useState(false);
  const inlineRef = useRef<HTMLTextAreaElement | null>(null);
  const modalRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setUseMono(monospace);
  }, [monospace]);

  useEffect(() => {
    if (expanded && viewMode !== "preview") {
      const timer = window.setTimeout(() => modalRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [expanded, viewMode]);

  const handleChange = useCallback(
    (next: string) => {
      onChange(maxLength ? next.slice(0, maxLength) : next);
    },
    [maxLength, onChange],
  );

  const insertToken = useCallback(
    (token: string, targetRef: React.RefObject<HTMLTextAreaElement | null>) => {
      const el = targetRef.current;
      if (!el) {
        handleChange(
          value ? `${value}${value.endsWith(" ") || value.endsWith("\n") ? "" : " "}${token}` : token,
        );
        return;
      }
      const start = el.selectionStart ?? value.length;
      const end = el.selectionEnd ?? value.length;
      const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
      handleChange(next);
      window.requestAnimationFrame(() => {
        el.focus();
        const nextPos = Math.min(next.length, start + token.length);
        el.setSelectionRange(nextPos, nextPos);
      });
    },
    [handleChange, value],
  );

  const handleCopy = useCallback(async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  }, [value]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>, isModal: boolean) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        setExpanded((v) => !v);
        return;
      }
      if (mod && e.key.toLowerCase() === "s" && onSave) {
        e.preventDefault();
        if (!saving && !disabled) {
          void onSave(value);
        }
        return;
      }
      if (!isModal && submitFormOnModEnter && isSubmitShortcut(e)) {
        e.preventDefault();
        e.currentTarget.form?.requestSubmit();
      }
    },
    [disabled, onSave, saving, submitFormOnModEnter, value],
  );

  const lineCount = value ? value.split("\n").length : 0;
  const approxTokens = value ? Math.max(1, Math.ceil(value.length / 4)) : 0;
  const resolvedModalTitle =
    modalTitle || (typeof label === "string" ? label : ariaLabel || t("Prompt Editor", "Editor Prompt"));

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {label ? (
            id ? (
              <label
                htmlFor={id}
                className="truncate text-[11px] font-medium text-[var(--k3-text-secondary)]"
              >
                {label}
              </label>
            ) : (
              <span className="truncate text-[11px] font-medium text-[var(--k3-text-secondary)]">
                {label}
              </span>
            )
          ) : null}
          {dirty ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-300">
              {t("Unsaved", "Belum disimpan")}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {maxLength ? (
            <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
              {value.length.toLocaleString()}/{maxLength.toLocaleString()}
            </span>
          ) : value.length > 0 ? (
            <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
              {value.length.toLocaleString()}
            </span>
          ) : null}
          {value ? (
            <button
              type="button"
              onClick={() => void handleCopy()}
              title={t("Copy text", "Salin teks")}
              aria-label={t("Copy text", "Salin teks")}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px]"
            >
              {copied ? <Check className="h-3 w-3 text-[#2CE58B]" /> : <Copy className="h-3 w-3" />}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setExpanded(true)}
            title={t("Expand editor (⌘⇧E)", "Perbesar editor (⌘⇧E)")}
            aria-label={t(`Expand ${resolvedModalTitle}`, `Perbesar ${resolvedModalTitle}`)}
            className="k3-cta-secondary inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium hover:border-sky-400/50 hover:text-sky-200"
          >
            <Maximize2 className="h-3 w-3" />
            <span>{t("Expand", "Perbesar")}</span>
          </button>
        </div>
      </div>

      {insertVariables && insertVariables.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 px-0.5">
          <span className="text-[10px] text-[var(--k3-text-tertiary)]">{t("Insert:", "Sisipkan:")}</span>
          {insertVariables.map((v) => (
            <button
              key={v}
              type="button"
              disabled={disabled}
              onClick={() => insertToken(v, inlineRef)}
              className="k3-cta-secondary rounded px-1.5 py-0.5 font-mono text-[10px] text-sky-300 hover:border-sky-400/50"
            >
              {v}
            </button>
          ))}
        </div>
      ) : null}

      <textarea
        ref={inlineRef}
        id={id}
        aria-label={ariaLabel}
        rows={rows}
        maxLength={maxLength}
        disabled={disabled}
        value={value}
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={(e) => handleKeyDown(e, false)}
        placeholder={placeholder}
        className={`k3-input w-full resize-y rounded-xl p-2.5 text-xs leading-relaxed ${
          useMono ? "font-mono" : ""
        } ${textareaClassName}`}
      />

      {onSave && dirty ? (
        <div className="flex items-center justify-end gap-1.5 pt-0.5">
          {onRevert ? (
            <button
              type="button"
              disabled={saving}
              onClick={onRevert}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px]"
            >
              <RotateCcw className="h-3 w-3" />
              {t("Revert", "Batalkan")}
            </button>
          ) : null}
          <button
            type="button"
            disabled={saving || disabled}
            onClick={() => void onSave(value)}
            className="k3-cta-primary inline-flex items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-medium disabled:opacity-50"
          >
            <Save className="h-3 w-3" />
            {saving ? t("Saving...", "Menyimpan...") : (saveLabel ?? t("Save", "Simpan"))}
          </button>
        </div>
      ) : null}

      <MotionDialog
        open={expanded}
        onClose={() => setExpanded(false)}
        ariaLabel={resolvedModalTitle}
        panelClassName="flex h-[86vh] w-full max-w-5xl flex-col"
      >
        <div className="k3-pane flex h-full w-full flex-col overflow-hidden shadow-2xl">
          {/* Modal Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-5 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-sm font-semibold text-[var(--k3-text-primary)]">
                  {resolvedModalTitle}
                </h3>
                {dirty ? (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    {t("Unsaved changes", "Perubahan belum disimpan")}
                  </span>
                ) : null}
              </div>
              {modalSubtitle ? (
                <p className="truncate text-[11px] text-[var(--k3-text-tertiary)]">{modalSubtitle}</p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {enableMarkdownPreview ? (
                <div className="inline-flex items-center rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-0.5 text-[11px]">
                  {(
                    [
                      { id: "edit", label: t("Edit", "Edit"), icon: Pencil },
                      { id: "split", label: t("Split", "Belah"), icon: Columns2 },
                      { id: "preview", label: t("Preview", "Pratinjau"), icon: Eye },
                    ] as const
                  ).map((mode) => {
                    const Icon = mode.icon;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setViewMode(mode.id)}
                        aria-pressed={viewMode === mode.id}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                          viewMode === mode.id
                            ? "sapbot-active-chip text-[var(--k3-text-primary)]"
                            : "text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                        <span>{mode.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <button
                type="button"
                onClick={() => setUseMono((v) => !v)}
                aria-pressed={useMono}
                title={t("Toggle monospace font", "Ganti font monospace")}
                className={`rounded-lg border px-2 py-1 font-mono text-[11px] transition ${
                  useMono ? "sapbot-active-chip" : "k3-cta-secondary"
                }`}
              >
                Mono
              </button>

              <button
                type="button"
                onClick={() => void handleCopy()}
                disabled={!value}
                className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] disabled:opacity-40"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-[#2CE58B]" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? t("Copied", "Tersalin") : t("Copy", "Salin")}
              </button>

              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label={t("Close expanded editor", "Tutup editor layar penuh")}
                className="k3-cta-secondary rounded-lg p-1.5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Optional Variable Insert Strip */}
          {insertVariables && insertVariables.length > 0 && viewMode !== "preview" ? (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-5 py-2">
              <span className="text-[11px] text-[var(--k3-text-tertiary)]">
                {t("Quick variables:", "Variabel cepat:")}
              </span>
              {insertVariables.map((v) => (
                <button
                  key={v}
                  type="button"
                  disabled={disabled}
                  onClick={() => insertToken(v, modalRef)}
                  className="k3-cta-secondary rounded-md px-2 py-0.5 font-mono text-[11px] text-sky-300 hover:border-sky-400/50"
                >
                  + {v}
                </button>
              ))}
            </div>
          ) : null}

          {/* Editor / Split / Preview Body */}
          <div className="flex min-h-0 flex-1 overflow-hidden p-4">
            {viewMode === "preview" ? (
              <div className="k3-surface min-h-0 flex-1 overflow-y-auto rounded-xl p-5 text-[13.5px] leading-relaxed text-[var(--k3-text-primary)] select-text">
                {value.trim() ? (
                  <MarkdownBody content={value} />
                ) : (
                  <p className="text-xs text-[var(--k3-text-tertiary)]">
                    {t("Nothing to preview yet.", "Belum ada isi untuk dipratinjau.")}
                  </p>
                )}
              </div>
            ) : viewMode === "split" ? (
              <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2">
                <textarea
                  ref={modalRef}
                  aria-label={ariaLabel || resolvedModalTitle}
                  maxLength={maxLength}
                  disabled={disabled}
                  value={value}
                  onChange={(e) => handleChange(e.target.value)}
                  onKeyDown={(e) => handleKeyDown(e, true)}
                  placeholder={placeholder}
                  className={`k3-input h-full w-full resize-none rounded-xl p-4 text-[13px] leading-relaxed ${
                    useMono ? "font-mono" : ""
                  }`}
                />
                <div className="k3-surface min-h-0 overflow-y-auto rounded-xl p-4 text-[13.5px] leading-relaxed text-[var(--k3-text-primary)] select-text">
                  {value.trim() ? (
                    <MarkdownBody content={value} />
                  ) : (
                    <p className="text-xs text-[var(--k3-text-tertiary)]">
                      {t("Markdown preview appears here...", "Pratinjau Markdown tampil di sini...")}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <textarea
                ref={modalRef}
                aria-label={ariaLabel || resolvedModalTitle}
                maxLength={maxLength}
                disabled={disabled}
                value={value}
                onChange={(e) => handleChange(e.target.value)}
                onKeyDown={(e) => handleKeyDown(e, true)}
                placeholder={placeholder}
                className={`k3-input h-full w-full resize-none rounded-xl p-4 text-[13px] leading-relaxed ${
                  useMono ? "font-mono" : ""
                }`}
              />
            )}
          </div>

          {/* Modal Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--k3-border-subtle)] px-5 py-3 text-[11px]">
            <div className="flex flex-wrap items-center gap-3 font-mono text-[var(--k3-text-tertiary)]">
              <span>
                {maxLength
                  ? `${value.length.toLocaleString()} / ${maxLength.toLocaleString()} ${t("chars", "karakter")}`
                  : `${value.length.toLocaleString()} ${t("chars", "karakter")}`}
              </span>
              <span>
                {lineCount.toLocaleString()} {t("lines", "baris")}
              </span>
              <span>
                ~{approxTokens.toLocaleString()} {t("tokens", "token")}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {onSave && dirty && onRevert ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={onRevert}
                  className="k3-cta-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t("Revert", "Batalkan")}
                </button>
              ) : null}
              {onSave ? (
                <button
                  type="button"
                  disabled={saving || disabled || !dirty}
                  onClick={async () => {
                    await onSave(value);
                    setExpanded(false);
                  }}
                  className="k3-cta-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? t("Saving...", "Menyimpan...") : (saveLabel ?? t("Save (⌘S)", "Simpan (⌘S)"))}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="k3-cta-primary rounded-lg px-4 py-1.5 text-xs font-semibold"
                >
                  {t("Done", "Selesai")}
                </button>
              )}
            </div>
          </div>
        </div>
      </MotionDialog>
    </div>
  );
}
