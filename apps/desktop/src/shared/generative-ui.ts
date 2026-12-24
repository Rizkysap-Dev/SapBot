export type A2UiKind = "card" | "form" | "checklist" | "metrics" | "table";

export interface A2UiMetric {
  label: string;
  value: string;
  delta?: string;
  tone?: "neutral" | "positive" | "warning" | "danger";
}

export interface A2UiField {
  name: string;
  label: string;
  type: "text" | "textarea" | "select" | "checkbox" | "number";
  placeholder?: string;
  defaultValue?: string | boolean;
  options?: string[];
  required?: boolean;
}

export interface A2UiChecklistItem {
  id: string;
  label: string;
  checked: boolean;
  detail?: string;
}

export interface A2UiAction {
  id: string;
  label: string;
  style: "primary" | "secondary" | "danger";
  payload?: string;
}

export interface A2UiSpec {
  kind: A2UiKind;
  title: string;
  subtitle?: string;
  badge?: string;
  metrics: A2UiMetric[];
  fields: A2UiField[];
  items: A2UiChecklistItem[];
  columns: string[];
  rows: string[][];
  actions: A2UiAction[];
}

export interface McpAppUiDescriptor {
  uri: string;
  serverId?: string;
  title: string;
  height: number;
  html?: string;
}

function asTrimmedString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

/**
 * Parse and validate an agent-generated `a2ui` / `sapbot-ui` declarative UI JSON payload.
 * Returns `null` when the payload is malformed or not a JSON object.
 */
export function parseA2UiSpec(rawCode: string): A2UiSpec | null {
  const trimmed = rawCode.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const rawKind = asTrimmedString(obj.kind, 24)?.toLowerCase();
  const kind: A2UiKind =
    rawKind === "form" || rawKind === "checklist" || rawKind === "metrics" || rawKind === "table"
      ? rawKind
      : "card";
  const title = asTrimmedString(obj.title, 160);
  if (!title) return null;

  const metrics: A2UiMetric[] = Array.isArray(obj.metrics)
    ? obj.metrics
        .slice(0, 12)
        .map((m): A2UiMetric | null => {
          if (!m || typeof m !== "object") return null;
          const r = m as Record<string, unknown>;
          const label = asTrimmedString(r.label, 80);
          const value = typeof r.value === "number" ? String(r.value) : asTrimmedString(r.value, 80);
          if (!label || !value) return null;
          const toneRaw = asTrimmedString(r.tone, 20);
          const tone =
            toneRaw === "positive" || toneRaw === "warning" || toneRaw === "danger" ? toneRaw : "neutral";
          return { label, value, delta: asTrimmedString(r.delta, 40), tone };
        })
        .filter((x): x is A2UiMetric => x !== null)
    : [];

  const fields: A2UiField[] = Array.isArray(obj.fields)
    ? obj.fields
        .slice(0, 20)
        .map((f, idx): A2UiField | null => {
          if (!f || typeof f !== "object") return null;
          const r = f as Record<string, unknown>;
          const name = asTrimmedString(r.name, 64) ?? `field_${idx + 1}`;
          const label = asTrimmedString(r.label, 120);
          if (!label) return null;
          const rawType = asTrimmedString(r.type, 20);
          const type: A2UiField["type"] =
            rawType === "textarea" || rawType === "select" || rawType === "checkbox" || rawType === "number"
              ? rawType
              : "text";
          const options = Array.isArray(r.options)
            ? r.options
                .slice(0, 30)
                .map((opt) => asTrimmedString(opt, 120))
                .filter((x): x is string => Boolean(x))
            : undefined;
          return {
            name,
            label,
            type,
            placeholder: asTrimmedString(r.placeholder, 160),
            defaultValue:
              typeof r.defaultValue === "boolean" ? r.defaultValue : asTrimmedString(r.defaultValue, 400),
            options,
            required: Boolean(r.required),
          };
        })
        .filter((x): x is A2UiField => x !== null)
    : [];

  const items: A2UiChecklistItem[] = Array.isArray(obj.items)
    ? obj.items
        .slice(0, 40)
        .map((item, idx): A2UiChecklistItem | null => {
          if (typeof item === "string") {
            const label = asTrimmedString(item, 240);
            return label ? { id: `item_${idx + 1}`, label, checked: false } : null;
          }
          if (!item || typeof item !== "object") return null;
          const r = item as Record<string, unknown>;
          const label = asTrimmedString(r.label, 240);
          if (!label) return null;
          return {
            id: asTrimmedString(r.id, 64) ?? `item_${idx + 1}`,
            label,
            checked: Boolean(r.checked),
            detail: asTrimmedString(r.detail, 240),
          };
        })
        .filter((x): x is A2UiChecklistItem => x !== null)
    : [];

  const columns: string[] = Array.isArray(obj.columns)
    ? obj.columns
        .slice(0, 12)
        .map((c) => asTrimmedString(c, 80))
        .filter((x): x is string => Boolean(x))
    : [];

  const rows: string[][] = Array.isArray(obj.rows)
    ? obj.rows
        .slice(0, 50)
        .filter((r): r is unknown[] => Array.isArray(r))
        .map((r) =>
          r.slice(0, 12).map((cell) => {
            if (typeof cell === "string") return cell.slice(0, 200);
            if (typeof cell === "number" || typeof cell === "boolean") return String(cell);
            return "";
          }),
        )
    : [];

  const actions: A2UiAction[] = Array.isArray(obj.actions)
    ? obj.actions
        .slice(0, 8)
        .map((a, idx): A2UiAction | null => {
          if (!a || typeof a !== "object") return null;
          const r = a as Record<string, unknown>;
          const label = asTrimmedString(r.label, 64);
          if (!label) return null;
          const rawStyle = asTrimmedString(r.style, 20);
          const style: A2UiAction["style"] =
            rawStyle === "primary" || rawStyle === "danger" ? rawStyle : "secondary";
          return {
            id: asTrimmedString(r.id, 64) ?? `action_${idx + 1}`,
            label,
            style,
            payload: asTrimmedString(r.payload, 1000),
          };
        })
        .filter((x): x is A2UiAction => x !== null)
    : [];

  return {
    kind,
    title,
    subtitle: asTrimmedString(obj.subtitle, 400),
    badge: asTrimmedString(obj.badge, 40),
    metrics,
    fields,
    items,
    columns,
    rows,
    actions,
  };
}

/**
 * Parse an MCP Apps `ui://` widget descriptor block (`mcp-app` / `mcp-ui`).
 * Strictly requires a `ui://` URI scheme to prevent arbitrary URL embedding.
 */
export function parseMcpAppBlock(rawCode: string): McpAppUiDescriptor | null {
  const trimmed = rawCode.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const uri = asTrimmedString(obj.uri ?? obj.mcpAppUri, 500);
  if (!uri || !/^ui:\/\/[a-zA-Z0-9._:/-]+$/i.test(uri)) return null;

  const rawHeight = typeof obj.height === "number" && Number.isFinite(obj.height) ? obj.height : 320;
  const height = Math.max(180, Math.min(720, Math.round(rawHeight)));

  return {
    uri,
    serverId: asTrimmedString(obj.serverId, 120),
    title: asTrimmedString(obj.title, 160) ?? uri,
    height,
    html: typeof obj.html === "string" && obj.html.trim().length > 0 ? obj.html : undefined,
  };
}

/**
 * Wraps MCP App `ui://` HTML inside a zero-network, strictly CSP-hardened iframe srcDoc
 * with a minimal `window.sapbotApp.emitAction(action, payload)` postMessage bridge.
 */
export function buildMcpAppSandboxedSrcDoc(rawHtml: string, isLight: boolean): string {
  const cspMeta =
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;\" />";
  const bridgeScript =
    "<script>window.sapbotApp=Object.freeze({emitAction:function(action,payload){try{window.parent.postMessage({type:'sapbot-mcp-app-action',action:String(action||'action').slice(0,80),payload:payload&&typeof payload==='object'?payload:{}},'*');}catch(_){}}});</script>";
  const baseStyle = `<style>html,body{margin:0;padding:12px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:${isLight ? "#ffffff" : "#0e0f12"};color:${isLight ? "#111827" : "#f4f4f5"};line-height:1.5;}</style>`;
  if (/<html[\s>]/i.test(rawHtml)) {
    if (/<head(\s[^>]*)?>/i.test(rawHtml)) {
      return rawHtml.replace(/<head(\s[^>]*)?>/i, (m) => `${m}${cspMeta}${bridgeScript}`);
    }
    return rawHtml.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${cspMeta}${bridgeScript}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8" />${cspMeta}${baseStyle}${bridgeScript}</head><body>${rawHtml}</body></html>`;
}
