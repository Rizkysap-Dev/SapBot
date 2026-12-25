import { Check, Code2, Copy, Eye, Loader2, Maximize2, Minimize2, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  buildMcpAppSandboxedSrcDoc,
  parseA2UiSpec,
  parseMcpAppBlock,
} from "../../../shared/generative-ui.js";
import { useI18n } from "../i18n.js";
import { HighlightedCodeBlock, useActiveIsLight } from "./MarkdownCodeBlock.js";

export type GenerativeUiActionHandler = (summary: string, payload: Record<string, unknown>) => void;

export function A2UiBlock({ code, onAction }: { code: string; onAction?: GenerativeUiActionHandler }) {
  const { t } = useI18n();
  const spec = useMemo(() => parseA2UiSpec(code), [code]);
  const [formValues, setFormValues] = useState<Record<string, string | boolean>>({});
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!spec) return;
    const initForm: Record<string, string | boolean> = {};
    for (const field of spec.fields) {
      initForm[field.name] =
        field.defaultValue !== undefined
          ? field.defaultValue
          : field.type === "checkbox"
            ? false
            : field.type === "select"
              ? (field.options?.[0] ?? "")
              : "";
    }
    setFormValues(initForm);
    const initChecks: Record<string, boolean> = {};
    for (const item of spec.items) {
      initChecks[item.id] = item.checked;
    }
    setCheckedMap(initChecks);
  }, [spec]);

  if (!spec) {
    return <HighlightedCodeBlock language="json" code={code} />;
  }

  const dispatchAction = (actionId: string, label: string, extra?: Record<string, unknown>) => {
    const payload = {
      a2uiTitle: spec.title,
      actionId,
      label,
      ...(spec.fields.length > 0 ? { form: formValues } : {}),
      ...(spec.items.length > 0 ? { checklist: checkedMap } : {}),
      ...(extra ?? {}),
    };
    const summary = `[A2UI: ${spec.title}] ${label}`;
    if (onAction) {
      onAction(summary, payload);
      setFeedback(t(`Sent: ${label}`, `Terkirim: ${label}`));
    } else {
      void navigator.clipboard?.writeText(JSON.stringify(payload, null, 2)).catch(() => {});
      setFeedback(t(`Copied response (${label})`, `Respons disalin (${label})`));
    }
  };

  return (
    <div className="k3-surface my-2 space-y-3 rounded-xl border border-[color:var(--k3-border-subtle)] p-3.5 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span className="font-semibold text-[color:var(--k3-text-primary)]">{spec.title}</span>
            <span className="rounded bg-[var(--k3-bg-elevated)] px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-[color:var(--k3-text-tertiary)]">
              {spec.badge || spec.kind}
            </span>
          </div>
          {spec.subtitle ? (
            <p className="mt-0.5 text-[11.5px] text-[color:var(--k3-text-secondary)]">{spec.subtitle}</p>
          ) : null}
        </div>
        {feedback ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-300">
            <Check className="h-3 w-3" />
            {feedback}
          </span>
        ) : null}
      </div>

      {spec.metrics.length > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {spec.metrics.map((m) => (
            <div
              key={m.label}
              className="rounded-lg border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-2.5 py-2"
            >
              <div className="text-[10px] uppercase text-[color:var(--k3-text-tertiary)]">{m.label}</div>
              <div
                className={`mt-0.5 font-mono text-sm font-bold ${
                  m.tone === "positive"
                    ? "text-emerald-400"
                    : m.tone === "warning"
                      ? "text-amber-300"
                      : m.tone === "danger"
                        ? "text-rose-400"
                        : "text-[color:var(--k3-text-primary)]"
                }`}
              >
                {m.value}
              </div>
              {m.delta ? (
                <div className="text-[10px] text-[color:var(--k3-text-tertiary)]">{m.delta}</div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {spec.items.length > 0 && (
        <div className="space-y-1.5">
          {spec.items.map((item) => {
            const checked = Boolean(checkedMap[item.id]);
            return (
              <label
                key={item.id}
                className="flex cursor-pointer items-start gap-2 rounded-lg border border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-2.5 py-1.5"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setCheckedMap((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                  className="mt-0.5 accent-[var(--sapbot-accent)]"
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={
                      checked
                        ? "text-[color:var(--k3-text-tertiary)] line-through"
                        : "text-[color:var(--k3-text-primary)]"
                    }
                  >
                    {item.label}
                  </span>
                  {item.detail ? (
                    <span className="block text-[10.5px] text-[color:var(--k3-text-tertiary)]">
                      {item.detail}
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
      )}

      {spec.columns.length > 0 && spec.rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-[color:var(--k3-border-subtle)]">
          <table className="w-full border-collapse text-left text-[11.5px]">
            <thead>
              <tr className="bg-[var(--k3-bg-elevated)]">
                {spec.columns.map((col) => (
                  <th
                    key={col}
                    className="border-b border-[color:var(--k3-border-subtle)] px-2.5 py-1.5 font-semibold"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {spec.rows.map((row, rIdx) => (
                <tr key={rIdx} className="border-b border-[color:var(--k3-border-subtle)] last:border-b-0">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 text-[color:var(--k3-text-secondary)]">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {spec.fields.length > 0 && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            dispatchAction("submit", t("Submit", "Kirim"));
          }}
        >
          {spec.fields.map((field) => {
            const fieldId = `a2ui-field-${field.name}`;
            return (
              <div key={field.name} className="space-y-1">
                <label
                  htmlFor={fieldId}
                  className="block text-[11px] font-medium text-[color:var(--k3-text-secondary)]"
                >
                  {field.label}
                </label>
                {field.type === "textarea" ? (
                  <textarea
                    id={fieldId}
                    rows={2}
                    required={field.required}
                    placeholder={field.placeholder}
                    value={String(formValues[field.name] ?? "")}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                  />
                ) : field.type === "select" ? (
                  <select
                    id={fieldId}
                    value={String(formValues[field.name] ?? "")}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    {(field.options ?? []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : field.type === "checkbox" ? (
                  <span className="flex items-center gap-2 pt-0.5">
                    <input
                      id={fieldId}
                      type="checkbox"
                      checked={Boolean(formValues[field.name])}
                      onChange={(e) => setFormValues((prev) => ({ ...prev, [field.name]: e.target.checked }))}
                    />
                    <span className="text-[11px] text-[color:var(--k3-text-tertiary)]">
                      {field.placeholder || field.label}
                    </span>
                  </span>
                ) : (
                  <input
                    id={fieldId}
                    type={field.type === "number" ? "number" : "text"}
                    required={field.required}
                    placeholder={field.placeholder}
                    value={String(formValues[field.name] ?? "")}
                    onChange={(e) => setFormValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                    className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
                  />
                )}
              </div>
            );
          })}
          {spec.actions.length === 0 && (
            <button type="submit" className="sapbot-linear-cta rounded-lg px-3 py-1.5 text-xs font-semibold">
              {t("Submit", "Kirim")}
            </button>
          )}
        </form>
      )}

      {spec.actions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {spec.actions.map((act) => (
            <button
              key={act.id}
              type="button"
              onClick={() =>
                dispatchAction(act.id, act.label, act.payload ? { payload: act.payload } : undefined)
              }
              className={
                act.style === "primary"
                  ? "sapbot-linear-cta rounded-lg px-3 py-1 text-xs font-semibold"
                  : act.style === "danger"
                    ? "k3-cta-danger rounded-lg px-3 py-1 text-xs font-semibold"
                    : "k3-cta-secondary rounded-lg px-3 py-1 text-xs font-medium"
              }
            >
              {act.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function McpAppUiBlock({ code, onAction }: { code: string; onAction?: GenerativeUiActionHandler }) {
  const { t } = useI18n();
  const isLight = useActiveIsLight();
  const descriptor = useMemo(() => parseMcpAppBlock(code), [code]);
  const [loadedHtml, setLoadedHtml] = useState<string | null>(descriptor?.html ?? null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (!descriptor) return;
    if (descriptor.html) {
      setLoadedHtml(descriptor.html);
      setLoadError(null);
      return;
    }
    if (!descriptor.serverId) {
      setLoadError(
        t(
          "MCP App resource requires serverId or inline html.",
          "Resource MCP App memerlukan serverId atau html.",
        ),
      );
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void window.sapbot
      .readMcpResource(descriptor.serverId, descriptor.uri)
      .then((results) => {
        if (cancelled) return;
        const firstText = results.find((r) => typeof r.text === "string" && r.text.trim().length > 0)?.text;
        if (firstText) {
          setLoadedHtml(firstText);
        } else {
          setLoadError(
            t("MCP App resource returned no HTML content.", "Resource MCP App tidak mengembalikan HTML."),
          );
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [descriptor, t]);

  useEffect(() => {
    if (!descriptor || !onAction) return;
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = event.data as Record<string, unknown> | null;
      if (data?.type !== "sapbot-mcp-app-action") return;
      const action = typeof data.action === "string" ? data.action.slice(0, 80) : "action";
      const payload =
        data.payload && typeof data.payload === "object" && !Array.isArray(data.payload)
          ? (data.payload as Record<string, unknown>)
          : {};
      onAction(`[MCP App: ${descriptor.title}] ${action}`, {
        uri: descriptor.uri,
        action,
        payload,
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [descriptor, onAction]);

  if (!descriptor) {
    return <HighlightedCodeBlock language="json" code={code} />;
  }

  const srcDoc = loadedHtml ? buildMcpAppSandboxedSrcDoc(loadedHtml, isLight) : null;
  const heightPx = expanded ? Math.max(480, descriptor.height) : descriptor.height;

  return (
    <div className="k3-surface my-2 overflow-hidden rounded-xl border border-[color:var(--k3-border-subtle)]">
      <div className="flex items-center justify-between gap-2 border-b border-[color:var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-1.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-400" />
          <span className="truncate font-semibold text-[color:var(--k3-text-primary)]">
            {descriptor.title}
          </span>
          <span className="hidden shrink-0 font-mono text-[10px] text-[color:var(--k3-text-tertiary)] sm:inline">
            {descriptor.uri}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-0.5"
          >
            {showSource ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
            {showSource ? t("Preview", "Pratinjau") : t("Source", "Sumber")}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-0.5"
          >
            {expanded ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(loadedHtml ?? code).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              });
            }}
            aria-label={t("Copy MCP App source", "Salin kode MCP App")}
            className="k3-cta-secondary rounded p-1"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 p-6 text-xs text-[color:var(--k3-text-secondary)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>{t("Loading MCP App UI...", "Memuat UI MCP App...")}</span>
        </div>
      ) : loadError ? (
        <div className="p-3 text-xs text-rose-300">{loadError}</div>
      ) : showSource ? (
        <pre className="max-h-96 overflow-auto p-3 font-mono text-[11px] text-[color:var(--k3-text-secondary)]">
          {loadedHtml ?? code}
        </pre>
      ) : srcDoc ? (
        <iframe
          ref={iframeRef}
          title={descriptor.title}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
          style={{ height: `${heightPx}px` }}
          className="block w-full border-0 bg-transparent"
        />
      ) : null}
    </div>
  );
}
