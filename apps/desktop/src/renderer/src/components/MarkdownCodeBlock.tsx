import { defaultLoader, type ShjBuiltinLanguage, type ShjToken, tokenize } from "@speed-highlight/core";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  Maximize2,
  Search,
  WrapText,
  X,
} from "lucide-react";
import mermaid from "mermaid";
import {
  createContext,
  memo,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useI18n } from "../i18n.js";
import { sanitizeSvgMarkup } from "../utils/sanitize-svg.js";
import { MotionDialog } from "./MotionPrimitives.js";

let lastMermaidTheme: "dark" | "default" | null = null;

function ensureMermaidInit(isLight: boolean) {
  const nextTheme = isLight ? "default" : "dark";
  if (lastMermaidTheme === nextTheme) return;
  mermaid.initialize({
    startOnLoad: false,
    theme: nextTheme,
    securityLevel: "strict",
    fontFamily: "Inter, -apple-system, sans-serif",
  });
  lastMermaidTheme = nextTheme;
}

export const MarkdownStreamingContext = createContext<boolean>(false);

export function useIsMarkdownBlockStreaming(): boolean {
  return useContext(MarkdownStreamingContext);
}

const STREAMING_HIGHLIGHT_THROTTLE_MS = 160;

function readCurrentIsLight(): boolean {
  if (typeof document === "undefined") return false;
  if (document.documentElement.dataset.theme === "light") return true;
  if (document.documentElement.dataset.theme === "dark") return false;
  return document.querySelector('[data-theme="light"]') !== null;
}

const themeListeners = new Set<() => void>();
let sharedThemeObserver: MutationObserver | null = null;
let cachedIsLight: boolean = readCurrentIsLight();

function notifyThemeListeners() {
  const next = readCurrentIsLight();
  if (next === cachedIsLight) return;
  cachedIsLight = next;
  for (const listener of themeListeners) {
    listener();
  }
}

function subscribeThemeIsLight(listener: () => void): () => void {
  themeListeners.add(listener);
  if (typeof document !== "undefined" && !sharedThemeObserver && typeof MutationObserver !== "undefined") {
    cachedIsLight = readCurrentIsLight();
    sharedThemeObserver = new MutationObserver(notifyThemeListeners);
    const target = document.querySelector(".sapbot-root") ?? document.documentElement;
    sharedThemeObserver.observe(target, { attributes: true, attributeFilter: ["data-theme"] });
    if (target !== document.documentElement) {
      sharedThemeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme"],
      });
    }
  }
  return () => {
    themeListeners.delete(listener);
    if (themeListeners.size === 0 && sharedThemeObserver) {
      sharedThemeObserver.disconnect();
      sharedThemeObserver = null;
    }
  };
}

export function useActiveIsLight(): boolean {
  return useSyncExternalStore(
    subscribeThemeIsLight,
    () => cachedIsLight,
    () => false,
  );
}

const LANG_ALIASES: Record<string, ShjBuiltinLanguage> = {
  ts: "ts",
  typescript: "ts",
  tsx: "ts",
  mts: "ts",
  cts: "ts",
  js: "js",
  javascript: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  py: "py",
  python: "py",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  bash: "bash",
  yml: "yaml",
  yaml: "yaml",
  md: "md",
  markdown: "md",
  rs: "rs",
  rust: "rs",
  go: "go",
  golang: "go",
  json: "json",
  html: "html",
  xml: "xml",
  svg: "xml",
  css: "css",
  sql: "sql",
  c: "c",
  cpp: "c",
  h: "c",
  java: "java",
  lua: "lua",
  diff: "diff",
  docker: "docker",
  dockerfile: "docker",
  toml: "toml",
  ini: "ini",
  csv: "csv",
  http: "http",
  git: "git",
  regex: "regex",
  log: "log",
  make: "make",
  makefile: "make",
};

interface HighlightToken {
  text: string;
  type?: ShjToken;
}

const PREVIEW_IFRAME_CSP_META =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;\" />";

function buildSvgPreviewDoc(svgSource: string, isLight: boolean): string {
  const bg = isLight ? "#f5f6f8" : "#090a0d";
  const fg = isLight ? "#0f1013" : "#e4e4e7";
  return `<!doctype html><html><head><meta charset="utf-8" />${PREVIEW_IFRAME_CSP_META}<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:${bg};color:${fg};padding:16px;box-sizing:border-box}svg{max-width:100%;height:auto}</style></head><body>${svgSource}</body></html>`;
}

function buildHtmlPreviewDoc(rawHtml: string, isLight = false): string {
  const themeStyle = isLight
    ? "<style>html,body{background:#ffffff;color:#111827;margin:0;padding:12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;}</style>"
    : "<style>html,body{background:#0e0f12;color:#f4f4f5;margin:0;padding:12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;}</style>";
  if (/<html[\s>]/i.test(rawHtml)) {
    if (/<head[\s>]/i.test(rawHtml)) {
      return rawHtml.replace(/<head(\s[^>]*)?>/i, (m) => `${m}${PREVIEW_IFRAME_CSP_META}${themeStyle}`);
    }
    return rawHtml.replace(
      /<html(\s[^>]*)?>/i,
      (m) => `${m}<head>${PREVIEW_IFRAME_CSP_META}${themeStyle}</head>`,
    );
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${PREVIEW_IFRAME_CSP_META}${themeStyle}</head><body>${rawHtml}</body></html>`;
}

export const HighlightedCodeBlock = memo(function HighlightedCodeBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const { t } = useI18n();
  const isLight = useActiveIsLight();
  const isBlockStreaming = useIsMarkdownBlockStreaming();
  const [highlighted, setHighlighted] = useState<{ source: string; items: HighlightToken[] } | null>(null);
  const [copied, setCopied] = useState(false);
  const [wrapLines, setWrapLines] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [expandedOpen, setExpandedOpen] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTokenizedAtRef = useRef(0);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const normalizedLang = LANG_ALIASES[language.toLowerCase()] ?? "plain";
  const canPreview = language.toLowerCase() === "html" || language.toLowerCase() === "svg";

  useEffect(() => {
    let active = true;
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }

    const runTokenize = async () => {
      lastTokenizedAtRef.current = Date.now();
      const collected: HighlightToken[] = [];
      try {
        // Pre-warm loader quietly so unsupported aliases don't reject
        const loader = defaultLoader(normalizedLang);
        if (!loader) {
          if (active) setHighlighted({ source: code, items: [{ text: code }] });
          return;
        }
        await tokenize(code, normalizedLang, (text, type) => {
          collected.push({ text, type });
        });
        if (active) setHighlighted({ source: code, items: collected });
      } catch {
        if (active) setHighlighted({ source: code, items: [{ text: code }] });
      }
    };

    if (!isBlockStreaming) {
      void runTokenize();
    } else {
      const elapsed = Date.now() - lastTokenizedAtRef.current;
      const delay =
        elapsed >= STREAMING_HIGHLIGHT_THROTTLE_MS ? 0 : STREAMING_HIGHLIGHT_THROTTLE_MS - elapsed;
      if (delay === 0) {
        void runTokenize();
      } else {
        highlightTimerRef.current = setTimeout(() => {
          highlightTimerRef.current = null;
          if (active) void runTokenize();
        }, delay);
      }
    }

    return () => {
      active = false;
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, [code, normalizedLang, isBlockStreaming]);

  const unhighlightedTail =
    highlighted && code.startsWith(highlighted.source) ? code.slice(highlighted.source.length) : null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard write unavailable
    }
  };

  return (
    <div className="sapbot-matte-inset my-2.5 overflow-hidden rounded-xl border text-xs shadow-sm">
      <div className="k3-surface flex items-center justify-between border-b border-[color:var(--k3-border-subtle)] px-3 py-1.5 text-[11px] text-[color:var(--k3-text-secondary)]">
        <span className="font-mono font-medium uppercase tracking-wider text-[color:var(--k3-text-primary)]">
          {language || "text"}
        </span>
        <div className="flex items-center gap-1.5">
          {canPreview && (
            <button
              type="button"
              aria-pressed={previewOpen}
              onClick={() => setPreviewOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition ${
                previewOpen ? "sapbot-active-chip" : "k3-row-hover text-[var(--k3-text-secondary)]"
              }`}
            >
              {previewOpen ? <Code2 className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
              <span>{previewOpen ? t("Code", "Kode") : t("Preview", "Pratinjau")}</span>
            </button>
          )}
          <button
            type="button"
            aria-label={t("Toggle line wrap", "Alihkan pembungkusan baris")}
            aria-pressed={wrapLines}
            onClick={() => setWrapLines((v) => !v)}
            title={t("Toggle line wrap", "Alihkan pembungkusan baris")}
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition ${
              wrapLines
                ? "sapbot-active-chip"
                : "k3-row-hover border-transparent text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
            }`}
          >
            <WrapText className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="k3-row-hover inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[var(--k3-text-secondary)]"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? t("Copied", "Tersalin") : t("Copy", "Salin")}</span>
          </button>
          <button
            type="button"
            onClick={() => setExpandedOpen(true)}
            aria-label={t("Expand code block", "Perbesar blok kode")}
            title={t("Expand fullscreen", "Perbesar layar penuh")}
            className="k3-row-hover rounded p-1 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          >
            <Maximize2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {previewOpen ? (
        <div className="sapbot-matte-inset p-2">
          <iframe
            title={`${language} live preview`}
            sandbox={language.toLowerCase() === "svg" ? "" : "allow-scripts"}
            referrerPolicy="no-referrer"
            srcDoc={
              language.toLowerCase() === "svg"
                ? buildSvgPreviewDoc(sanitizeSvgMarkup(code), isLight)
                : buildHtmlPreviewDoc(code, isLight)
            }
            className="sapbot-matte-inset h-64 w-full rounded-lg border"
          />
        </div>
      ) : (
        <pre
          className={`sapbot-matte-inset m-0 overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-[var(--k3-text-primary)] ${
            wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre"
          }`}
        >
          <code className="border-0 bg-transparent p-0 font-mono text-inherit">
            {highlighted && unhighlightedTail !== null ? (
              <>
                {highlighted.items.map((tok, i) => (
                  <span
                    key={`${i}-${tok.type ?? "plain"}`}
                    className={tok.type ? `shj-syn-${tok.type}` : undefined}
                  >
                    {tok.text}
                  </span>
                ))}
                {unhighlightedTail}
              </>
            ) : (
              code
            )}
          </code>
        </pre>
      )}

      <MotionDialog
        open={expandedOpen}
        onClose={() => setExpandedOpen(false)}
        ariaLabel={t(`Expanded ${language || "code"} block`, `Blok ${language || "kode"} penuh`)}
        panelClassName="k3-pane flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-5 py-3">
          <span className="font-mono text-xs font-semibold uppercase tracking-wider text-[var(--k3-text-primary)]">
            {language || "text"} · {code.split("\n").length} {t("lines", "baris")}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setWrapLines((v) => !v)}
              className={`k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs ${
                wrapLines ? "sapbot-active-chip" : ""
              }`}
            >
              <WrapText className="h-3.5 w-3.5" />
              <span>{t("Wrap", "Bungkus")}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? t("Copied", "Tersalin") : t("Copy", "Salin")}</span>
            </button>
            <button
              type="button"
              onClick={() => setExpandedOpen(false)}
              aria-label={t("Close", "Tutup")}
              className="k3-row-hover rounded-lg p-1.5 text-[var(--k3-text-secondary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <pre
            className={`m-0 font-mono text-[12.5px] leading-relaxed text-[var(--k3-text-primary)] ${
              wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre"
            }`}
          >
            <code className="border-0 bg-transparent p-0 font-mono text-inherit">
              {highlighted && unhighlightedTail !== null ? (
                <>
                  {highlighted.items.map((tok, i) => (
                    <span
                      key={`exp-${i}-${tok.type ?? "plain"}`}
                      className={tok.type ? `shj-syn-${tok.type}` : undefined}
                    >
                      {tok.text}
                    </span>
                  ))}
                  {unhighlightedTail}
                </>
              ) : (
                code
              )}
            </code>
          </pre>
        </div>
      </MotionDialog>
    </div>
  );
});

export const MermaidDiagramBlock = memo(function MermaidDiagramBlock({ code }: { code: string }) {
  const { t } = useI18n();
  const isLight = useActiveIsLight();
  const isBlockStreaming = useIsMarkdownBlockStreaming();
  const rawId = useId();
  const safeId = `sapbot_mmd_${rawId.replace(/[^a-zA-Z0-9_]/g, "_")}_${isLight ? "l" : "d"}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const expandedContainerRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showSource, setShowSource] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [svgMarkup, setSvgMarkup] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    // Defer heavy Mermaid SVG layout/parsing until the fenced diagram stops streaming.
    if (isBlockStreaming) return;
    let active = true;
    void (async () => {
      try {
        ensureMermaidInit(isLight);
        const { svg } = await mermaid.render(safeId, code);
        if (!active) return;
        setSvgMarkup(sanitizeSvgMarkup(svg, { allowForeignObject: true }));
        setRenderError(null);
      } catch (err) {
        if (!active) return;
        setRenderError(err instanceof Error ? err.message : "Mermaid syntax incomplete");
      }
    })();
    return () => {
      active = false;
    };
  }, [code, safeId, isLight, isBlockStreaming]);

  useEffect(() => {
    if (!showSource && svgMarkup && containerRef.current) {
      containerRef.current.innerHTML = sanitizeSvgMarkup(svgMarkup, { allowForeignObject: true });
    }
  }, [showSource, svgMarkup]);

  useEffect(() => {
    if (expanded && svgMarkup && expandedContainerRef.current) {
      expandedContainerRef.current.innerHTML = sanitizeSvgMarkup(svgMarkup, { allowForeignObject: true });
    }
  }, [expanded, svgMarkup]);

  return (
    <div className="k3-surface my-2.5 overflow-hidden rounded-xl text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-1.5 text-[11px] text-[var(--k3-text-tertiary)]">
        <span className="font-mono font-semibold text-[var(--k3-text-secondary)]">
          {t("Mermaid", "Mermaid")}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {svgMarkup && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="k3-row-hover inline-flex items-center gap-1 rounded px-2 py-0.5 text-[var(--k3-text-secondary)]"
            >
              <Maximize2 className="h-3 w-3" />
              {t("Expand", "Perluas")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowSource((v) => !v)}
            className="k3-row-hover inline-flex items-center gap-1 rounded px-2 py-0.5 text-[var(--k3-text-secondary)]"
          >
            <Code2 className="h-3 w-3" />
            {showSource || renderError ? t("Diagram", "Diagram") : t("Source", "Sumber")}
          </button>
          <button
            type="button"
            onClick={() => {
              void (async () => {
                try {
                  await navigator.clipboard.writeText(code);
                  setCopied(true);
                  if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                  copyTimerRef.current = setTimeout(() => setCopied(false), 1400);
                } catch {
                  // Ignore clipboard write failure.
                }
              })();
            }}
            className="k3-row-hover inline-flex items-center gap-1 rounded px-2 py-0.5 text-[var(--k3-text-secondary)]"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            {copied ? t("Copied", "Tersalin") : t("Copy", "Salin")}
          </button>
        </div>
      </div>

      {showSource || renderError || (isBlockStreaming && !svgMarkup) ? (
        <div className="p-3">
          {renderError && (
            <div className="mb-2 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-200">
              {t(`Showing Mermaid source (${renderError})`, `Menampilkan sumber Mermaid (${renderError})`)}
            </div>
          )}
          {!renderError && isBlockStreaming && (
            <div className="k3-elevated mb-2 rounded px-2.5 py-1 text-[11px] text-[var(--k3-text-secondary)]">
              {t("Streaming Mermaid diagram...", "Mengalirkan diagram Mermaid...")}
            </div>
          )}
          <pre className="m-0 overflow-x-auto bg-transparent p-0 font-mono text-[12px] text-[var(--k3-text-primary)]">
            <code>{code}</code>
          </pre>
        </div>
      ) : (
        <div
          ref={containerRef}
          className="sapbot-matte-inset flex max-h-[420px] items-center justify-center overflow-auto p-4 [&_svg]:max-w-full"
        />
      )}

      <MotionDialog
        open={Boolean(expanded && svgMarkup)}
        onClose={() => setExpanded(false)}
        panelClassName="flex h-[88vh] w-full max-w-6xl flex-col"
        ariaLabel={t("MERMAID DIAGRAM VIEWER", "PENAMPIL DIAGRAM MERMAID")}
      >
        {svgMarkup ? (
          <div className="flex h-full w-full flex-col">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("MERMAID DIAGRAM VIEWER", "PENAMPIL DIAGRAM MERMAID")}
              </span>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label={t("Close Mermaid viewer", "Tutup penampil Mermaid")}
                className="k3-cta-secondary sapbot-press inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs"
              >
                <X className="h-3.5 w-3.5" />
                {t("Close", "Tutup")}
              </button>
            </div>
            <div
              ref={expandedContainerRef}
              className="sapbot-matte-panel flex flex-1 items-center justify-center overflow-auto rounded-2xl border p-6 [&_svg]:max-w-none"
            />
          </div>
        ) : null}
      </MotionDialog>
    </div>
  );
});

export const MarkdownDataTable = memo(function MarkdownDataTable({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const isBlockStreaming = useIsMarkdownBlockStreaming();
  const tableRef = useRef<HTMLTableElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasFilteredRef = useRef(false);
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const [rowCount, setRowCount] = useState(0);
  const [copiedCsv, setCopiedCsv] = useState(false);
  const [expandedTableOpen, setExpandedTableOpen] = useState(false);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isBlockStreaming && query.trim().length === 0) return;
    const tbl = tableRef.current;
    if (!tbl) return;
    const bodyRows = Array.from(tbl.querySelectorAll("tbody tr"));
    setRowCount((prev) => (prev === bodyRows.length ? prev : bodyRows.length));
    const needle = query.trim().toLowerCase();
    if (!needle && !wasFilteredRef.current) return;
    wasFilteredRef.current = Boolean(needle);
    for (const row of bodyRows) {
      if (!needle) {
        (row as HTMLElement).style.display = "";
      } else {
        const text = (row.textContent ?? "").toLowerCase();
        (row as HTMLElement).style.display = text.includes(needle) ? "" : "none";
      }
    }
  }, [query, children, isBlockStreaming]);

  const serializeCsv = (): string => {
    const tbl = tableRef.current;
    if (!tbl) return "";
    const rows = Array.from(tbl.querySelectorAll("tr"));
    return rows
      .filter((r) => (r as HTMLElement).style.display !== "none")
      .map((r) =>
        Array.from(r.querySelectorAll("th, td"))
          .map((cell) => {
            const val = (cell.textContent ?? "").replace(/\s+/g, " ").trim();
            return val.includes(",") || val.includes('"') ? `"${val.replace(/"/g, '""')}"` : val;
          })
          .join(","),
      )
      .join("\n");
  };

  const handleCopyCsv = async () => {
    const csv = serializeCsv();
    if (!csv) return;
    try {
      await navigator.clipboard.writeText(csv);
      setCopiedCsv(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedCsv(false), 1400);
    } catch {
      // Ignore clipboard write failure.
    }
  };

  const handleDownloadCsv = () => {
    const csv = serializeCsv();
    if (!csv) return;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `sapbot-table-${Date.now()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="k3-surface my-2.5 overflow-hidden rounded-xl text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-3 py-1.5">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
        >
          {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          <span>{t(`Table (${rowCount} rows)`, `Tabel (${rowCount} baris)`)}</span>
        </button>

        <div className="flex items-center gap-1.5">
          {!collapsed && rowCount >= 3 && (
            <div className="k3-input flex items-center gap-1 rounded px-2 py-0.5">
              <Search className="h-3 w-3 text-[var(--k3-text-tertiary)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("Filter rows...", "Saring baris...")}
                aria-label={t("Filter table rows", "Saring baris tabel")}
                className="w-28 bg-transparent text-[11px] text-[var(--k3-text-primary)] placeholder:text-[var(--k3-text-tertiary)] focus:outline-none"
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleCopyCsv()}
            className="k3-row-hover inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[var(--k3-text-secondary)]"
          >
            {copiedCsv ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            CSV
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            title={t("Download CSV", "Unduh CSV")}
            aria-label={t("Download CSV", "Unduh CSV")}
            className="k3-row-hover rounded p-1 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          >
            <Download className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setExpandedTableOpen(true)}
            title={t("Expand table", "Perbesar tabel")}
            aria-label={t("Expand table", "Perbesar tabel")}
            className="k3-row-hover rounded p-1 text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          >
            <Maximize2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="max-h-96 overflow-auto">
          <table ref={tableRef} className="sapbot-md-table w-full border-collapse text-left text-xs">
            {children}
          </table>
        </div>
      )}

      <MotionDialog
        open={expandedTableOpen}
        onClose={() => setExpandedTableOpen(false)}
        ariaLabel={t("Expanded markdown table", "Tabel markdown penuh")}
        panelClassName="k3-pane flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-5 py-3">
          <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
            {t(`Table (${rowCount} rows)`, `Tabel (${rowCount} baris)`)}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyCsv()}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
            >
              {copiedCsv ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t("Download", "Unduh")}</span>
            </button>
            <button
              type="button"
              onClick={() => setExpandedTableOpen(false)}
              aria-label={t("Close", "Tutup")}
              className="k3-row-hover rounded-lg p-1.5 text-[var(--k3-text-secondary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <table className="sapbot-md-table w-full border-collapse text-left text-xs">{children}</table>
        </div>
      </MotionDialog>
    </div>
  );
});
