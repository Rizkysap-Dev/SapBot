import { BRAND_ICON_REGISTRY, type BrandIconSpec } from "@sapbot/contracts";

/**
 * Self-hosted inline SVG brand mark & monochrome vector icon kit for the
 * SapBot Hosted Web Console (Option B — Horizon Matte K3 V2).
 *
 * Strictly CSP-safe (`default-src 'self'; script-src 'self'; style-src 'self'`)
 * and zero-`innerHTML` in client JS via `document.createElementNS`.
 */

export const SAPBOT_LOGO_SVG = `<svg class="sapbot-logo-svg" viewBox="0 0 64 64" width="24" height="24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="2" y="2" width="60" height="60" rx="15" fill="#141519" stroke="#2C2E35" stroke-width="2.5"/>
  <ellipse cx="32" cy="32" rx="22" ry="9.5" transform="rotate(-26 32 32)" stroke="#8A94E8" stroke-width="2.6" stroke-opacity="0.72"/>
  <circle cx="32" cy="32" r="13.5" fill="#F7F8F8"/>
  <ellipse cx="27.2" cy="30.5" rx="2.3" ry="3.3" fill="#08090A"/>
  <ellipse cx="36.8" cy="30.5" rx="2.3" ry="3.3" fill="#08090A"/>
  <circle cx="50.5" cy="22.8" r="3" fill="#2CE58B"/>
</svg>`;

type IconPathDef =
  | { tag: "path"; d: string }
  | { tag: "circle"; cx: string; cy: string; r: string }
  | { tag: "rect"; x: string; y: string; width: string; height: string; rx?: string }
  | { tag: "line"; x1: string; y1: string; x2: string; y2: string }
  | { tag: "polyline"; points: string };

export const ICON_DEFS: Record<string, IconPathDef[]> = {
  compass: [
    { tag: "circle", cx: "12", cy: "12", r: "9" },
    { tag: "path", d: "M15.8 8.2l-2.3 5.3-5.3 2.3 2.3-5.3 5.3-2.3z" },
  ],
  chat: [
    {
      tag: "path",
      d: "M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.8-.35-4-1L3 21l1.5-5.5a8.5 8.5 0 1 1 16.5-3.5z",
    },
    { tag: "path", d: "M9 12h6" },
    { tag: "path", d: "M12 9v6" },
  ],
  hash: [
    { tag: "line", x1: "4", y1: "9", x2: "20", y2: "9" },
    { tag: "line", x1: "4", y1: "15", x2: "20", y2: "15" },
    { tag: "line", x1: "10", y1: "3", x2: "8", y2: "21" },
    { tag: "line", x1: "16", y1: "3", x2: "14", y2: "21" },
  ],
  kanban: [
    { tag: "rect", x: "3", y: "4", width: "18", height: "16", rx: "2.5" },
    { tag: "line", x1: "9", y1: "4", x2: "9", y2: "20" },
    { tag: "line", x1: "15", y1: "4", x2: "15", y2: "20" },
  ],
  swarms: [
    { tag: "circle", cx: "6", cy: "6", r: "2.5" },
    { tag: "circle", cx: "18", cy: "6", r: "2.5" },
    { tag: "circle", cx: "12", cy: "18", r: "2.5" },
    { tag: "path", d: "M6 8.5v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-2" },
    { tag: "line", x1: "12", y1: "13.5", x2: "12", y2: "15.5" },
  ],
  bell: [
    { tag: "path", d: "M18 8a6 6 0 0 0-12 0c0 7-3 8.5-3 8.5h18s-3-1.5-3-8.5" },
    { tag: "path", d: "M10.3 20a2 2 0 0 0 3.4 0" },
  ],
  shieldCheck: [
    { tag: "path", d: "M12 3l7.5 3v5.5c0 4.6-3.2 8.4-7.5 9.5-4.3-1.1-7.5-4.9-7.5-9.5V6L12 3z" },
    { tag: "polyline", points: "9 12 11 14 15.5 9.5" },
  ],
  shieldAlert: [
    { tag: "path", d: "M12 3l7.5 3v5.5c0 4.6-3.2 8.4-7.5 9.5-4.3-1.1-7.5-4.9-7.5-9.5V6L12 3z" },
    { tag: "line", x1: "12", y1: "8.5", x2: "12", y2: "13" },
    { tag: "circle", cx: "12", cy: "16", r: "0.7" },
  ],
  more: [
    { tag: "circle", cx: "6", cy: "12", r: "1.4" },
    { tag: "circle", cx: "12", cy: "12", r: "1.4" },
    { tag: "circle", cx: "18", cy: "12", r: "1.4" },
  ],
  wifi: [
    { tag: "path", d: "M5 12.6a10 10 0 0 1 14 0" },
    { tag: "path", d: "M8.5 16a5.5 5.5 0 0 1 7 0" },
    { tag: "circle", cx: "12", cy: "19", r: "0.9" },
  ],
  wifiOff: [
    { tag: "line", x1: "3", y1: "3", x2: "21", y2: "21" },
    { tag: "path", d: "M8.5 16a5.5 5.5 0 0 1 5.1-1.3" },
    { tag: "path", d: "M5 12.6a10 10 0 0 1 4.8-2.6" },
    { tag: "path", d: "M14.3 10.1a10 10 0 0 1 4.7 2.5" },
    { tag: "circle", cx: "12", cy: "19", r: "0.9" },
  ],
  octagonAlert: [
    { tag: "path", d: "M7.86 3h8.28L21 7.86v8.28L16.14 21H7.86L3 16.14V7.86L7.86 3z" },
    { tag: "line", x1: "12", y1: "8", x2: "12", y2: "12.5" },
    { tag: "circle", cx: "12", cy: "16", r: "0.7" },
  ],
  refresh: [
    { tag: "path", d: "M20 12a8 8 0 1 1-2.3-5.6" },
    { tag: "polyline", points: "20 4 20 9 15 9" },
  ],
  sun: [
    { tag: "circle", cx: "12", cy: "12", r: "4" },
    { tag: "line", x1: "12", y1: "2.5", x2: "12", y2: "4.5" },
    { tag: "line", x1: "12", y1: "19.5", x2: "12", y2: "21.5" },
    { tag: "line", x1: "4.5", y1: "12", x2: "2.5", y2: "12" },
    { tag: "line", x1: "21.5", y1: "12", x2: "19.5", y2: "12" },
    { tag: "line", x1: "6.3", y1: "6.3", x2: "4.9", y2: "4.9" },
    { tag: "line", x1: "19.1", y1: "19.1", x2: "17.7", y2: "17.7" },
    { tag: "line", x1: "17.7", y1: "6.3", x2: "19.1", y2: "4.9" },
    { tag: "line", x1: "4.9", y1: "19.1", x2: "6.3", y2: "17.7" },
  ],
  moon: [{ tag: "path", d: "M20 14.5A8.5 8.5 0 1 1 9.5 4 6.7 6.7 0 0 0 20 14.5z" }],
  logOut: [
    { tag: "path", d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" },
    { tag: "polyline", points: "16 17 21 12 16 7" },
    { tag: "line", x1: "21", y1: "12", x2: "9", y2: "12" },
  ],
  lock: [
    { tag: "rect", x: "5", y: "11", width: "14", height: "10", rx: "2.5" },
    { tag: "path", d: "M8 11V7.5a4 4 0 0 1 8 0V11" },
  ],
  user: [
    { tag: "circle", cx: "12", cy: "8", r: "3.5" },
    { tag: "path", d: "M5 20a7 7 0 0 1 14 0" },
  ],
  key: [
    { tag: "circle", cx: "8", cy: "15", r: "4" },
    { tag: "path", d: "M11 12l9-9" },
    { tag: "path", d: "M16 7l3 3" },
    { tag: "path", d: "M19 4l2 2" },
  ],
  eye: [
    { tag: "path", d: "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5-9.5-6.5-9.5-6.5z" },
    { tag: "circle", cx: "12", cy: "12", r: "2.7" },
  ],
  copy: [
    { tag: "rect", x: "9", y: "9", width: "11", height: "11", rx: "2" },
    { tag: "path", d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" },
  ],
  check: [{ tag: "polyline", points: "5 12.5 9.5 17 19 7.5" }],
  x: [
    { tag: "line", x1: "18", y1: "6", x2: "6", y2: "18" },
    { tag: "line", x1: "6", y1: "6", x2: "18", y2: "18" },
  ],
  sparkles: [
    { tag: "path", d: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" },
    { tag: "path", d: "M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" },
  ],
  clock: [
    { tag: "circle", cx: "12", cy: "12", r: "9" },
    { tag: "polyline", points: "12 7 12 12 15.5 14" },
  ],
  trash: [
    { tag: "polyline", points: "3 6 5 6 21 6" },
    { tag: "path", d: "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" },
    { tag: "path", d: "M10 11v6" },
    { tag: "path", d: "M14 11v6" },
    { tag: "path", d: "M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" },
  ],
  terminal: [
    { tag: "polyline", points: "6 8 10 12 6 16" },
    { tag: "line", x1: "12.5", y1: "16", x2: "18", y2: "16" },
  ],
  code: [
    { tag: "polyline", points: "8 7 3 12 8 17" },
    { tag: "polyline", points: "16 7 21 12 16 17" },
    { tag: "line", x1: "14", y1: "5", x2: "10", y2: "19" },
  ],
  search: [
    { tag: "circle", cx: "11", cy: "11", r: "7" },
    { tag: "line", x1: "20", y1: "20", x2: "16.2", y2: "16.2" },
  ],
  activity: [{ tag: "polyline", points: "3 12 7 12 10 5 14 19 17 12 21 12" }],
  paperclip: [
    {
      tag: "path",
      d: "M21 11.5l-8.5 8.5a5 5 0 0 1-7.1-7.1L14.5 3.8a3.2 3.2 0 0 1 4.5 4.5l-9.1 9.1a1.5 1.5 0 0 1-2.1-2.1l8.2-8.2",
    },
  ],
  send: [
    { tag: "line", x1: "22", y1: "2", x2: "11", y2: "13" },
    { tag: "path", d: "M22 2l-7 20-4-9-9-4 20-7z" },
  ],
  pause: [
    { tag: "rect", x: "6", y: "5", width: "4", height: "14", rx: "1" },
    { tag: "rect", x: "14", y: "5", width: "4", height: "14", rx: "1" },
  ],
  play: [{ tag: "path", d: "M7 5l12 7-12 7V5z" }],
  laptop: [
    { tag: "rect", x: "4", y: "5", width: "16", height: "11", rx: "2" },
    { tag: "line", x1: "2", y1: "19", x2: "22", y2: "19" },
  ],
  monitor: [
    { tag: "rect", x: "3", y: "4", width: "18", height: "12", rx: "2" },
    { tag: "line", x1: "8", y1: "20", x2: "16", y2: "20" },
    { tag: "line", x1: "12", y1: "16", x2: "12", y2: "20" },
  ],
  smartphone: [
    { tag: "rect", x: "7", y: "3", width: "10", height: "18", rx: "2.5" },
    { tag: "line", x1: "11", y1: "17.5", x2: "13", y2: "17.5" },
  ],
  chevronRight: [{ tag: "polyline", points: "9 6 15 12 9 18" }],
  chevronDown: [{ tag: "polyline", points: "6 9 12 15 18 9" }],
  arrowRight: [
    { tag: "line", x1: "5", y1: "12", x2: "19", y2: "12" },
    { tag: "polyline", points: "13 6 19 12 13 18" },
  ],
  panelClose: [
    { tag: "rect", x: "3", y: "4", width: "18", height: "16", rx: "2.5" },
    { tag: "line", x1: "15", y1: "4", x2: "15", y2: "20" },
    { tag: "polyline", points: "10 9 12.5 12 10 15" },
  ],
  link: [
    { tag: "path", d: "M10 14a4.5 4.5 0 0 1 0-6.4l2.2-2.2a4.5 4.5 0 0 1 6.4 6.4L17 13.4" },
    { tag: "path", d: "M14 10a4.5 4.5 0 0 1 0 6.4l-2.2 2.2a4.5 4.5 0 0 1-6.4-6.4L7 10.6" },
  ],
  helpCircle: [
    { tag: "circle", cx: "12", cy: "12", r: "9" },
    { tag: "path", d: "M9.5 9.2a2.6 2.6 0 0 1 5 .8c0 1.8-2.5 2.2-2.5 3.7" },
    { tag: "circle", cx: "12", cy: "17", r: "0.7" },
  ],
  dollar: [
    { tag: "line", x1: "12", y1: "3", x2: "12", y2: "21" },
    {
      tag: "path",
      d: "M16.5 7.5c0-1.9-2-3-4.5-3s-4.5 1.1-4.5 3 1.7 2.8 4.5 3.5 4.5 1.5 4.5 3.6-2 3.4-4.5 3.4-4.5-1.2-4.5-3.2",
    },
  ],
  folder: [
    { tag: "path", d: "M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" },
  ],
  zap: [{ tag: "path", d: "M13 2L4.5 13h6.5L10 22l9.5-11H13V2z" }],
  signalLow: [
    { tag: "line", x1: "6", y1: "18", x2: "6", y2: "15" },
    { tag: "line", x1: "12", y1: "18", x2: "12", y2: "17.5" },
    { tag: "line", x1: "18", y1: "18", x2: "18", y2: "17.5" },
  ],
  signalMedium: [
    { tag: "line", x1: "6", y1: "18", x2: "6", y2: "14" },
    { tag: "line", x1: "12", y1: "18", x2: "12", y2: "10" },
    { tag: "line", x1: "18", y1: "18", x2: "18", y2: "17.5" },
  ],
  signalHigh: [
    { tag: "line", x1: "6", y1: "18", x2: "6", y2: "14" },
    { tag: "line", x1: "12", y1: "18", x2: "12", y2: "10" },
    { tag: "line", x1: "18", y1: "18", x2: "18", y2: "6" },
  ],
  signalUrgent: [
    { tag: "rect", x: "4", y: "4", width: "16", height: "16", rx: "3" },
    { tag: "line", x1: "12", y1: "8.2", x2: "12", y2: "12.5" },
    { tag: "circle", cx: "12", cy: "15.8", r: "0.7" },
  ],
};

function renderDefToSvgHtml(def: IconPathDef): string {
  switch (def.tag) {
    case "path":
      return `<path d="${def.d}"/>`;
    case "circle":
      return `<circle cx="${def.cx}" cy="${def.cy}" r="${def.r}"/>`;
    case "rect":
      return `<rect x="${def.x}" y="${def.y}" width="${def.width}" height="${def.height}"${def.rx ? ` rx="${def.rx}"` : ""}/>`;
    case "line":
      return `<line x1="${def.x1}" y1="${def.y1}" x2="${def.x2}" y2="${def.y2}"/>`;
    case "polyline":
      return `<polyline points="${def.points}"/>`;
  }
}

export function staticIcon(name: keyof typeof ICON_DEFS, size = 16, cls = "ico"): string {
  const defs = ICON_DEFS[name] ?? ICON_DEFS.compass ?? [];
  const inner = defs.map(renderDefToSvgHtml).join("");
  return `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

const WEB_CONSOLE_BRAND_IDS = new Set([
  "claude",
  "anthropic",
  "openai",
  "antigravity",
  "gemini",
  "grok",
  "deepseek",
  "mistral",
  "ollama",
  "lmstudio",
  "openrouter",
  "copilot",
  "cursor",
  "cline",
  "opencode",
  "kimi",
  "devin",
  "pi",
  "muse",
  "inception",
  "hermes",
  "acp",
  "groq",
  "qwen",
  "perplexity",
  "github",
  "google",
  "gmail",
  "google-drive",
  "google-calendar",
  "slack",
  "discord",
  "telegram",
  "whatsapp",
  "notion",
  "linear",
  "figma",
  "vercel",
  "cloudflare",
  "supabase",
  "stripe",
  "sentry",
  "linkedin",
]);

const WEB_BRAND_SPECS: BrandIconSpec[] = BRAND_ICON_REGISTRY.filter((s) => WEB_CONSOLE_BRAND_IDS.has(s.id));

/**
 * Zero-`innerHTML` client-side SVG icon factory injected into `WEB_DASHBOARD_JS`.
 */
export const CLIENT_ICON_ENGINE_JS = `const SVG_NS = "http://www.w3.org/2000/svg";
const ICON_REGISTRY = ${JSON.stringify(ICON_DEFS)};
const BRAND_ICON_SPECS = ${JSON.stringify(WEB_BRAND_SPECS)};

function resolveWebBrandSpec(rawName) {
  const lower = String(rawName || "").trim().toLowerCase();
  if (!lower) return null;
  for (const spec of BRAND_ICON_SPECS) {
    if (spec.id === lower || spec.aliases.includes(lower)) return spec;
  }
  for (const spec of BRAND_ICON_SPECS) {
    for (const alias of spec.aliases) {
      if (alias.length <= 2) {
        const re = new RegExp("(?:^|[^a-z0-9])" + alias + "(?:$|[^a-z0-9])", "i");
        if (re.test(lower)) return spec;
      } else if (lower.includes(alias)) {
        return spec;
      }
    }
  }
  return null;
}

function brandSvgIcon(rawName, size = 14, tone = "color", className = "ico") {
  const spec = resolveWebBrandSpec(rawName);
  if (!spec) return null;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", spec.viewBox || "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  const useMono = tone === "mono" || Boolean(spec.mono);
  for (const shape of spec.shapes) {
    const node = document.createElementNS(SVG_NS, shape.tag);
    for (const [k, v] of Object.entries(shape)) {
      if (k === "tag" || k === "fill" || v === undefined) continue;
      const attr = k === "fillRule" ? "fill-rule" : k;
      node.setAttribute(attr, String(v));
    }
    node.setAttribute("fill", useMono ? "currentColor" : (shape.fill || spec.color || "currentColor"));
    svg.appendChild(node);
  }
  return svg;
}

function svgIcon(name, size = 16, className = "ico") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", size <= 14 ? "1.8" : "1.65");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  const defs = ICON_REGISTRY[name] || ICON_REGISTRY.compass;
  for (const item of defs) {
    const node = document.createElementNS(SVG_NS, item.tag);
    for (const [k, v] of Object.entries(item)) {
      if (k !== "tag") node.setAttribute(k, String(v));
    }
    svg.appendChild(node);
  }
  return svg;
}

function classifyAgentRole(agentOrName) {
  const raw = String(
    typeof agentOrName === "string"
      ? agentOrName
      : (agentOrName?.role || "") + " " + (agentOrName?.name || ""),
  ).toLowerCase();
  if (/architect|code|dev|eng|build|full/.test(raw)) return { icon: "code", tone: "role-emerald" };
  if (/research|analy|data|search|doc/.test(raw)) return { icon: "search", tone: "role-sky" };
  if (/ops|monitor|sec|infra|sre|watch/.test(raw)) return { icon: "activity", tone: "role-amber" };
  return { icon: "compass", tone: "role-indigo" };
}

function agentRoleAvatar(agentOrName, size = 28) {
  const meta = classifyAgentRole(agentOrName);
  const box = document.createElement("span");
  box.className = "agent-avatar " + meta.tone + (size <= 22 ? " agent-avatar-sm" : "");
  box.appendChild(svgIcon(meta.icon, size <= 22 ? 12 : 14));
  return box;
}

function providerGlyph(providerId, size = 14, tone = "color") {
  return brandSvgIcon(providerId, size, tone, "ico") || svgIcon("key", size);
}

function deviceIcon(platform, size = 16) {
  const p = String(platform || "").toLowerCase();
  if (p.includes("ios") || p.includes("android") || p.includes("mobile") || p.includes("iphone")) {
    return svgIcon("smartphone", size);
  }
  if (p.includes("desktop") || p.includes("mac") || p.includes("win") || p.includes("linux")) {
    return svgIcon("monitor", size);
  }
  return svgIcon("laptop", size);
}

function prioritySignalIcon(priority, size = 13) {
  const p = String(priority || "medium").toLowerCase();
  if (p === "urgent") return svgIcon("signalUrgent", size, "ico prio-urgent");
  if (p === "high") return svgIcon("signalHigh", size, "ico prio-high");
  if (p === "low") return svgIcon("signalLow", size, "ico prio-low");
  return svgIcon("signalMedium", size, "ico prio-medium");
}
`;
