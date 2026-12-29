import type { PreAuthRouteContext } from "./routes/route-context.js";
import { CLIENT_ICON_ENGINE_JS } from "./web-dashboard/icons.js";
import { WEB_DASHBOARD_CSS } from "./web-dashboard/styles.js";
import { WEB_DASHBOARD_HTML } from "./web-dashboard/template.js";

export { WEB_DASHBOARD_CSS, WEB_DASHBOARD_HTML };

const WEB_DASHBOARD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self' ws: wss:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export function isWebDashboardEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.SAPBOT_WEB_DASHBOARD ?? "").trim().toLowerCase();
  return raw !== "0" && raw !== "false" && raw !== "off" && raw !== "no";
}

function writeDashboardAsset(
  ctx: PreAuthRouteContext,
  contentType: string,
  body: string,
  cacheControl = "no-store",
): void {
  ctx.res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Security-Policy": WEB_DASHBOARD_CSP,
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cache-Control": cacheControl,
  });
  ctx.res.end(body);
}

export const WEB_DASHBOARD_JS = `${CLIENT_ICON_ENGINE_JS}
const STORAGE_TOKEN_KEY = "sapbot.web.token";
const STORAGE_THEME_KEY = "sapbot.web.theme";

function readStoredSession() {
  const sessionTok = sessionStorage.getItem(STORAGE_TOKEN_KEY) || "";
  if (sessionTok) return { token: sessionTok, storage: "session" };
  const localTok = localStorage.getItem(STORAGE_TOKEN_KEY) || "";
  if (localTok) return { token: localTok, storage: "local" };
  return { token: "", storage: null };
}

const initialSession = readStoredSession();

function createSyncState() {
  return { status: "idle", error: null, lastSyncedAt: null, hasLoadedOnce: false };
}

const KANBAN_PAGE_SIZE = 100;
const KANBAN_COL_RENDER_STEP = 100;

function createKanbanColLimits() {
  return {
    backlog: KANBAN_COL_RENDER_STEP,
    in_progress: KANBAN_COL_RENDER_STEP,
    review: KANBAN_COL_RENDER_STEP,
    blocked: KANBAN_COL_RENDER_STEP,
    done: KANBAN_COL_RENDER_STEP,
  };
}

function computeIssueCompletionPct(doneCount, totalCount) {
  const total = Math.max(0, Math.trunc(Number(totalCount) || 0));
  const done = Math.max(0, Math.min(total, Math.trunc(Number(doneCount) || 0)));
  if (total === 0 || done === 0) return 0;
  if (done >= total) return 100;
  return Math.min(99, Math.floor((done / total) * 100));
}

function deriveIssueStatsFromList(list) {
  const byStatus = { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 };
  const arr = Array.isArray(list) ? list : [];
  for (const item of arr) {
    const st = item && typeof item.status === "string" && Object.prototype.hasOwnProperty.call(byStatus, item.status)
      ? item.status
      : "backlog";
    byStatus[st] += 1;
  }
  const total = arr.length;
  const done = byStatus.done;
  return {
    total,
    open: Math.max(0, total - done),
    done,
    completionPercent: computeIssueCompletionPct(done, total),
    byStatus,
  };
}

function normalizeIssueStats(rawStats, fallbackList) {
  if (rawStats && typeof rawStats === "object" && typeof rawStats.total === "number" && Number.isFinite(rawStats.total)) {
    const rawBy = rawStats.byStatus && typeof rawStats.byStatus === "object" ? rawStats.byStatus : {};
    const byStatus = {
      backlog: Math.max(0, Math.trunc(Number(rawBy.backlog) || 0)),
      in_progress: Math.max(0, Math.trunc(Number(rawBy.in_progress) || 0)),
      review: Math.max(0, Math.trunc(Number(rawBy.review) || 0)),
      blocked: Math.max(0, Math.trunc(Number(rawBy.blocked) || 0)),
      done: Math.max(0, Math.trunc(Number(rawBy.done) || 0)),
    };
    const total = Math.max(0, Math.trunc(rawStats.total));
    const done = typeof rawStats.done === "number" && Number.isFinite(rawStats.done)
      ? Math.max(0, Math.min(total, Math.trunc(rawStats.done)))
      : Math.min(total, byStatus.done);
    const open = Math.max(0, total - done);
    return {
      total,
      open,
      done,
      completionPercent: computeIssueCompletionPct(done, total),
      byStatus,
    };
  }
  return deriveIssueStatsFromList(fallbackList);
}

function isJsonRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function invalidResponseError(label) {
  return Object.assign(new Error("Invalid " + label + " response."), { code: "INVALID_RESPONSE" });
}

function requireArrayField(payload, field, label) {
  if (!isJsonRecord(payload) || !Array.isArray(payload[field])) {
    throw invalidResponseError(label || field);
  }
  return payload[field];
}

function requireObjectField(payload, field, label) {
  if (!isJsonRecord(payload) || !isJsonRecord(payload[field])) {
    throw invalidResponseError(label || field);
  }
  return payload[field];
}

function looksLikeOverview(value) {
  return (
    isJsonRecord(value) &&
    (Array.isArray(value.agents) || isJsonRecord(value.issues) || isJsonRecord(value.budget) || isJsonRecord(value.estop))
  );
}

function unwrapOverviewPayload(ovRes) {
  const overview = ovRes && ovRes.overview ? ovRes.overview : ovRes;
  if (!looksLikeOverview(overview)) {
    throw invalidResponseError("overview");
  }
  return overview;
}

function isInvalidPayloadError(err) {
  const message = String((err && err.message) || err || "");
  return Boolean(
    (err && err.code === "INVALID_RESPONSE") ||
      message === "Invalid JSON response." ||
      (message.indexOf("Invalid ") === 0 && message.indexOf(" response.") !== -1),
  );
}

function markSyncFailure(prev, message, invalid) {
  const hasLoadedOnce = Boolean(prev && prev.hasLoadedOnce);
  return {
    status: hasLoadedOnce ? (invalid ? "invalid" : "stale") : "failed",
    error: message,
    lastSyncedAt: prev ? prev.lastSyncedAt : null,
    hasLoadedOnce,
  };
}

function kanbanSnapshotTrusted() {
  return state.kanbanSync.status !== "stale" && state.kanbanSync.status !== "invalid";
}

const state = {
  token: initialSession.token,
  tokenStorage: initialSession.storage,
  adminPin: "",
  hostInfo: null,
  adminPinConfigured: true,
  adminUnlockStatus: null,
  hasPasskeys: false,
  passkeys: [],
  passkeyRpId: "",
  bridgePaused: false,
  advancedSecurityOpen: false,
  securityPinResetMode: false,
  devices: [],
  providers: [],
  descriptor: null,
  activeNav: "overview",
  drawerOpen: false,
  inspectorCollapsed: false,
  ws: null,
  wsConnectSeq: 0,
  wsHasConnectedOnce: false,
  wsReconnectTimer: null,
  wsReconnectAttempts: 0,
  wsHeartbeatTimer: null,
  wsPongTimer: null,
  wsLastSequence: 0,
  estopEngaged: false,
  estopBusy: false,
  overview: null,
  overviewSync: createSyncState(),
  overviewLoadSeq: 0,
  readiness: null,
  readinessLoading: false,
  briefs: [],
  briefConfig: null,
  selectedBriefId: null,
  briefConfigOpen: false,
  confirmDeleteBriefId: null,
  memoryCorrectionGeneration: 0,
  memoryCorrectionOpen: false,
  memoryCorrectionDraft: "",
  memoryCorrectionMode: "project-only",
  memoryCorrectionPreview: null,
  agents: [],
  selectedAgentId: null,
  threads: [],
  selectedThreadId: null,
  confirmDeleteThreadId: null,
  messages: [],
  streamingByThread: {},
  chatDrafts: new Map(),
  threadLoad: 0,
  agentLoad: 0,
  channels: [],
  selectedChannelId: null,
  channelMessages: [],
  channelPinnedMessages: [],
  channelPinnedOpen: false,
  channelSearchOpen: false,
  channelSearchQuery: "",
  channelSearchHits: [],
  channelLoad: 0,
  loadedChannelId: null,
  channelJump: 0,
  channelHasEarlier: false,
  channelStreamingByChannel: {},
  channelStatusByChannel: {},
  channelEditorMode: null,
  channelDrafts: new Map(),
  projects: [],
  selectedProjectId: "all",
  issues: [],
  issueStats: null,
  globalIssueStats: null,
  kanbanHasMore: false,
  kanbanNextCursor: null,
  kanbanNextOffset: null,
  kanbanLoadingMore: false,
  kanbanSearch: "",
  kanbanSort: "priority_desc",
  kanbanSearchTimer: null,
  kanbanColRenderLimits: createKanbanColLimits(),
  kanbanDrafts: new Map(),
  kanbanPendingPatchIds: new Set(),
  kanbanCreateBusy: false,
  kanbanSync: createSyncState(),
  kanbanLoadSeq: 0,
  confirmDeleteIssueId: null,
  swarms: [],
  swarmsTotal: null,
  artifacts: [],
  artifactsTotal: null,
  swarmsSync: createSyncState(),
  swarmsLoadSeq: 0,
  expandedArtifactIds: {},
  notifications: [],
  unreadCount: 0,
  inboxSync: createSyncState(),
  inboxLoadSeq: 0,
  inboxFilter: "all",
  agentsSync: createSyncState(),
  agentsLoadSeq: 0,
  kanbanUi: null,
  interactions: [],
};

const $ = (id) => document.getElementById(id);

function setTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.documentElement.classList.add("theme-switching");
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(STORAGE_THEME_KEY, next);
  const iconName = next === "dark" ? "sun" : "moon";
  for (const btnId of ["theme-toggle-btn", "auth-theme-toggle-btn"]) {
    const btn = $(btnId);
    if (btn) {
      btn.textContent = "";
      btn.appendChild(svgIcon(iconName, 14));
      btn.setAttribute("title", next === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode");
    }
  }
  const darkSeg = $("sheet-theme-dark");
  const lightSeg = $("sheet-theme-light");
  if (darkSeg) darkSeg.classList.toggle("active", next === "dark");
  if (lightSeg) lightSeg.classList.toggle("active", next === "light");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => document.documentElement.classList.remove("theme-switching"));
  });
}

function setDrawerOpen(open) {
  state.drawerOpen = Boolean(open);
  const sheet = $("console-sidebar");
  const backdrop = $("sidebar-backdrop");
  const moreBtn = $("mobile-more-btn");
  if (sheet) {
    sheet.classList.toggle("hidden", !state.drawerOpen);
    sheet.classList.toggle("drawer-open", state.drawerOpen);
  }
  if (backdrop) backdrop.classList.toggle("hidden", !state.drawerOpen);
  if (moreBtn) moreBtn.setAttribute("aria-expanded", state.drawerOpen ? "true" : "false");
}

function updatePasswordStrength(pw) {
  const barsWrap = $("setup-pw-bars");
  const label = $("setup-pw-strength-label");
  if (!barsWrap || !label) return;
  const val = String(pw || "");
  let score = 0;
  if (val.length >= 8) score += 1;
  if (val.length >= 12) score += 1;
  if (/[A-Z]/.test(val) && /[a-z]/.test(val)) score += 1;
  if (/\\d/.test(val)) score += 1;
  if (/[^A-Za-z0-9]/.test(val)) score += 1;
  const bars = barsWrap.querySelectorAll(".pw-bar");
  const cls = score <= 2 ? "filled-weak" : score === 3 ? "filled-med" : "filled-strong";
  bars.forEach((b, idx) => {
    b.className = "pw-bar" + (idx < score ? " " + cls : "");
  });
  if (!val) {
    label.textContent = "";
  } else if (score <= 2) {
    label.textContent = "Weak · " + val.length + " chars";
  } else if (score === 3) {
    label.textContent = "Good · " + val.length + " chars";
  } else {
    label.textContent = "Strong · " + val.length + " chars";
  }
}

function showToast(msg) {
  const bar = $("toast-bar");
  if (!bar) return;
  bar.textContent = msg;
  bar.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => bar.classList.add("hidden"), 4000);
}

function showAuthError(msg) {
  const elNode = $("auth-error");
  if (!elNode) return;
  if (!msg) {
    elNode.classList.add("hidden");
    elNode.textContent = "";
    return;
  }
  elNode.textContent = msg;
  elNode.classList.remove("hidden");
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "className") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "checked") node.checked = Boolean(v);
    else if (k === "disabled") node.disabled = Boolean(v);
    else if (k === "value") node.value = v === undefined || v === null ? "" : String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

function isSafeHref(url) {
  const raw = String(url || "").trim();
  return /^https?:\\/\\//i.test(raw) || /^mailto:/i.test(raw);
}

function appendInlineMarkdown(parent, text) {
  const src = String(text || "");
  const tokenRe = /\\*\\*([^*]+)\\*\\*|\`([^\`]+)\`|\\[([^\\]]+)\\]\\(([^)\\s]+)\\)|\\*([^*]+)\\*/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenRe.exec(src)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(src.slice(lastIndex, match.index)));
    }
    if (match[1] !== undefined) {
      parent.appendChild(el("strong", { text: match[1] }));
    } else if (match[2] !== undefined) {
      parent.appendChild(el("code", { className: "md-inline", text: match[2] }));
    } else if (match[3] !== undefined && match[4] !== undefined) {
      if (isSafeHref(match[4])) {
        parent.appendChild(
          el("a", { href: match[4], target: "_blank", rel: "noopener noreferrer", text: match[3] }),
        );
      } else {
        parent.appendChild(document.createTextNode(match[0]));
      }
    } else if (match[5] !== undefined) {
      parent.appendChild(el("em", { text: match[5] }));
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < src.length) {
    parent.appendChild(document.createTextNode(src.slice(lastIndex)));
  }
}

function renderA2UiCard(rawJson, onUiAction) {
  let spec = null;
  try {
    spec = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return null;

  const card = el("div", { className: "a2ui-card" });
  const title = typeof spec.title === "string" ? spec.title : "Interactive Card";
  card.appendChild(el("strong", { text: title }));
  if (typeof spec.summary === "string" && spec.summary.trim()) {
    card.appendChild(el("div", { className: "muted tiny", text: spec.summary }));
  }

  const metrics = Array.isArray(spec.metrics) ? spec.metrics : Array.isArray(spec.stats) ? spec.stats : [];
  if (metrics.length > 0) {
    const grid = el("div", { className: "a2ui-stats" });
    for (const item of metrics.slice(0, 8)) {
      if (!item || typeof item !== "object") continue;
      grid.appendChild(
        el("div", { className: "a2ui-stat" }, [
          el("div", { className: "tiny muted", text: String(item.label || item.name || "Metric") }),
          el("div", { className: "mono", text: String(item.value ?? "") }),
        ]),
      );
    }
    card.appendChild(grid);
  }

  const fieldValues = {};
  const fields = Array.isArray(spec.fields) ? spec.fields : [];
  for (const field of fields.slice(0, 12)) {
    if (!field || typeof field !== "object") continue;
    const key = String(field.name || field.id || field.label || "field");
    fieldValues[key] = field.defaultValue ?? "";
    const inputEl =
      Array.isArray(field.options) && field.options.length > 0
        ? el(
            "select",
            {
              className: "input",
              onChange: (ev) => {
                fieldValues[key] = ev.target.value;
              },
            },
            field.options.map((opt) => {
              const val = typeof opt === "object" && opt !== null ? String(opt.value ?? opt.label ?? "") : String(opt);
              const lbl = typeof opt === "object" && opt !== null ? String(opt.label ?? opt.value ?? "") : String(opt);
              return el("option", { value: val, text: lbl });
            }),
          )
        : el("input", {
            type: field.type === "number" ? "number" : "text",
            className: "input",
            value: String(fieldValues[key]),
            placeholder: String(field.placeholder || ""),
            onInput: (ev) => {
              fieldValues[key] = ev.target.value;
            },
          });
    card.appendChild(el("label", { className: "field" }, [el("span", { text: String(field.label || key) }), inputEl]));
  }

  const actions = Array.isArray(spec.actions) ? spec.actions : [];
  if (actions.length > 0) {
    const row = el("div", { className: "row-gap" });
    for (const act of actions.slice(0, 6)) {
      if (!act || typeof act !== "object") continue;
      const label = String(act.label || act.id || "Submit");
      const actionId = String(act.id || label);
      row.appendChild(
        el("button", {
          type: "button",
          className: "btn btn-sm " + (act.variant === "danger" ? "btn-danger" : act.variant === "secondary" ? "btn-secondary" : "btn-primary"),
          text: label,
          onClick: () => {
            const payload = { actionId, label, values: { ...fieldValues } };
            if (typeof onUiAction === "function") {
              void onUiAction(payload);
            } else if (navigator.clipboard?.writeText) {
              void navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
              showToast("Copied action payload.");
            }
          },
        }),
      );
    }
    card.appendChild(row);
  }
  return card;
}

function renderRichContent(markdown, onUiAction) {
  const root = el("div", { className: "md-body" });
  const lines = String(markdown || "").replace(/\\r\\n/g, "\\n").split("\\n");
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code blocks & a2ui blocks
    const fenceMatch = /^\`\`\`([a-zA-Z0-9_-]*)/.exec(line.trim());
    if (fenceMatch) {
      const lang = (fenceMatch[1] || "").toLowerCase();
      const buf = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("\`\`\`")) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const codeText = buf.join("\\n");
      if (lang === "a2ui") {
        const card = renderA2UiCard(codeText, onUiAction);
        if (card) {
          root.appendChild(card);
          continue;
        }
      }
      root.appendChild(
        el("div", { className: "md-code-wrap" }, [
          el("div", { className: "md-code-head" }, [
            el("span", { className: "mono", text: lang || "code" }),
            el("button", {
              type: "button",
              className: "btn btn-secondary btn-xs",
              text: "Copy",
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(codeText);
                  showToast("Code copied.");
                } catch {
                  showToast("Clipboard unavailable.");
                }
              },
            }),
          ]),
          el("pre", { className: "md-code-body", text: codeText }),
        ]),
      );
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\\*{3,}|_{3,})$/.test(line.trim())) {
      root.appendChild(el("hr"));
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\\s+(.+)$/.exec(line.trim());
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length);
      const h = el("h" + level);
      appendInlineMarkdown(h, headingMatch[2]);
      root.appendChild(h);
      i += 1;
      continue;
    }

    // Markdown table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\\s*\\|?[\\s:-]+\\|[\\s|:-]+$/.test(lines[i + 1])
    ) {
      const parseCells = (row) =>
        row
          .trim()
          .replace(/^\\|/, "")
          .replace(/\\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseCells(line);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        bodyRows.push(parseCells(lines[i]));
        i += 1;
      }
      const table = el("table", { className: "md-table" });
      const thead = el("thead");
      const headTr = el("tr");
      for (const cell of headers) {
        const th = el("th");
        appendInlineMarkdown(th, cell);
        headTr.appendChild(th);
      }
      thead.appendChild(headTr);
      table.appendChild(thead);
      const tbody = el("tbody");
      for (const r of bodyRows) {
        const tr = el("tr");
        for (let c = 0; c < headers.length; c += 1) {
          const td = el("td");
          appendInlineMarkdown(td, r[c] || "");
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      root.appendChild(el("div", { className: "md-table-wrap" }, [table]));
      continue;
    }

    // Blockquote
    if (/^>\\s?/.test(line.trim())) {
      const qLines = [];
      while (i < lines.length && /^>\\s?/.test(lines[i].trim())) {
        qLines.push(lines[i].trim().replace(/^>\\s?/, ""));
        i += 1;
      }
      const bq = el("blockquote");
      appendInlineMarkdown(bq, qLines.join(" "));
      root.appendChild(bq);
      continue;
    }

    // Unordered list
    if (/^\\s*[-*+]\\s+/.test(line)) {
      const ul = el("ul");
      while (i < lines.length && /^\\s*[-*+]\\s+/.test(lines[i])) {
        const li = el("li");
        appendInlineMarkdown(li, lines[i].replace(/^\\s*[-*+]\\s+/, ""));
        ul.appendChild(li);
        i += 1;
      }
      root.appendChild(ul);
      continue;
    }

    // Ordered list
    if (/^\\s*\\d+\\.\\s+/.test(line)) {
      const ol = el("ol");
      while (i < lines.length && /^\\s*\\d+\\.\\s+/.test(lines[i])) {
        const li = el("li");
        appendInlineMarkdown(li, lines[i].replace(/^\\s*\\d+\\.\\s+/, ""));
        ol.appendChild(li);
        i += 1;
      }
      root.appendChild(ol);
      continue;
    }

    // Paragraph
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("\`\`\`") &&
      !/^(#{1,4})\\s+/.test(lines[i].trim()) &&
      !/^\\s*[-*+]\\s+/.test(lines[i]) &&
      !/^\\s*\\d+\\.\\s+/.test(lines[i]) &&
      !/^>\\s?/.test(lines[i].trim())
    ) {
      pLines.push(lines[i]);
      i += 1;
    }
    const p = el("p");
    appendInlineMarkdown(p, pLines.join("\\n"));
    root.appendChild(p);
  }
  return root;
}

function webauthnSupported() {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential === "function" &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.credentials)
  );
}

function b64uToBytes(str) {
  const clean = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = "=".repeat((4 - (clean.length % 4)) % 4);
  const bin = atob(clean + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64u(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

function defaultPasskeyDeviceLabel() {
  const ua = String(navigator.userAgent || "");
  if (/iPhone/i.test(ua)) return "iPhone Safari";
  if (/iPad/i.test(ua)) return "iPad Safari";
  if (/Macintosh|Mac OS/i.test(ua)) return /Chrome/i.test(ua) ? "Mac Chrome" : "Mac Safari";
  if (/Android/i.test(ua)) return "Android Browser";
  if (/Windows/i.test(ua)) return "Windows Browser";
  return "Web Browser Passkey";
}

async function signInWithPasskeyFlow() {
  if (!webauthnSupported()) {
    throw new Error("Passkeys are not supported in this browser.");
  }
  const optsRes = await fetch("/api/auth/passkeys/login/options", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: "{}",
  });
  const opts = await optsRes.json().catch(() => ({}));
  if (!optsRes.ok) {
    throw new Error(opts.error || "Passkey login is unavailable.");
  }
  const publicKey = {
    challenge: b64uToBytes(opts.challenge),
    rpId: opts.rpId,
    timeout: opts.timeout || 60000,
    userVerification: opts.userVerification || "preferred",
    allowCredentials: Array.isArray(opts.allowCredentials)
      ? opts.allowCredentials.map((c) => ({
          id: b64uToBytes(c.id),
          type: "public-key",
          ...(Array.isArray(c.transports) ? { transports: c.transports } : {}),
        }))
      : [],
  };
  const cred = await navigator.credentials.get({ publicKey });
  if (!cred || !cred.response) {
    throw new Error("Passkey sign-in was canceled.");
  }
  const verifyRes = await fetch("/api/auth/passkeys/login/verify", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      challenge: opts.challenge,
      credentialId: cred.id,
      clientDataJSON: bytesToB64u(cred.response.clientDataJSON),
      authenticatorData: bytesToB64u(cred.response.authenticatorData),
      signature: bytesToB64u(cred.response.signature),
      deviceName: "Web Console (" + defaultPasskeyDeviceLabel() + ")",
      platform: navigator.platform || "web",
    }),
  });
  const data = await verifyRes.json().catch(() => ({}));
  if (!verifyRes.ok && verifyRes.status !== 202) {
    throw new Error(data.error || "Passkey verification failed.");
  }
  return data;
}

async function registerPasskeyFlow(label) {
  if (!webauthnSupported()) {
    throw new Error("Passkeys require HTTPS (or localhost) in a WebAuthn-capable browser.");
  }
  const opts = await api("POST", "/api/auth/passkeys/register/options", {});
  const publicKey = {
    challenge: b64uToBytes(opts.challenge),
    rp: opts.rp,
    user: {
      id: b64uToBytes(opts.user.id),
      name: opts.user.name,
      displayName: opts.user.displayName,
    },
    pubKeyCredParams: opts.pubKeyCredParams,
    excludeCredentials: Array.isArray(opts.excludeCredentials)
      ? opts.excludeCredentials.map((c) => ({
          id: b64uToBytes(c.id),
          type: "public-key",
          ...(Array.isArray(c.transports) ? { transports: c.transports } : {}),
        }))
      : [],
    authenticatorSelection: opts.authenticatorSelection,
    timeout: opts.timeout || 60000,
    attestation: opts.attestation || "none",
  };
  const cred = await navigator.credentials.create({ publicKey });
  if (!cred || !cred.response) {
    throw new Error("Passkey registration was canceled.");
  }
  const transports =
    typeof cred.response.getTransports === "function" ? cred.response.getTransports() : [];
  return api(
    "POST",
    "/api/auth/passkeys/register/verify",
    {
      challenge: opts.challenge,
      label: (label || defaultPasskeyDeviceLabel()).trim(),
      clientDataJSON: bytesToB64u(cred.response.clientDataJSON),
      attestationObject: bytesToB64u(cred.response.attestationObject),
      transports,
    },
    { skipPinPrompt: true },
  );
}

async function unlockAdminWithPasskeyFlow() {
  if (!webauthnSupported()) {
    throw new Error("Passkeys are not supported in this browser.");
  }
  const opts = await api("POST", "/api/admin/unlock/passkey/options", {}, { skipPinPrompt: true });
  const publicKey = {
    challenge: b64uToBytes(opts.challenge),
    rpId: opts.rpId,
    timeout: opts.timeout || 60000,
    userVerification: opts.userVerification || "preferred",
    allowCredentials: Array.isArray(opts.allowCredentials)
      ? opts.allowCredentials.map((c) => ({
          id: b64uToBytes(c.id),
          type: "public-key",
          ...(Array.isArray(c.transports) ? { transports: c.transports } : {}),
        }))
      : [],
  };
  const cred = await navigator.credentials.get({ publicKey });
  if (!cred || !cred.response) {
    throw new Error("Passkey verification was canceled.");
  }
  const verified = await api(
    "POST",
    "/api/admin/unlock/passkey/verify",
    {
      challenge: opts.challenge,
      credentialId: cred.id,
      clientDataJSON: bytesToB64u(cred.response.clientDataJSON),
      authenticatorData: bytesToB64u(cred.response.authenticatorData),
      signature: bytesToB64u(cred.response.signature),
    },
    { skipPinPrompt: true },
  );
  state.adminUnlockStatus = verified;
  return verified;
}

async function api(method, path, body, opts) {
  const options = opts || {};
  const executeOnce = async (extraHeaders) => {
    const headers = { Accept: "application/json", ...(extraHeaders || {}) };
    if (state.token) headers.Authorization = "Bearer " + state.token;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      if (res.ok) {
        throw Object.assign(new Error("Invalid JSON response."), { code: "INVALID_RESPONSE" });
      }
      data = { raw: text };
    }
    return { res, data };
  };

  let { res, data } = await executeOnce();
  // A superseded ticket response must not sign out a newer session.
  if (options.isCurrent && !options.isCurrent()) return;
  if (!res.ok) {
    if (res.status === 401 && state.token) {
      disconnectSession("Session expired or unauthorized. Please sign in again.");
    }
    const errMsg = data.error || "Request failed (" + res.status + ")";
    const isBypassPath =
      path === "/api/admin/unlock" ||
      path === "/api/admin/lock" ||
      path === "/api/admin/pin" ||
      path.startsWith("/api/admin/unlock/passkey/");
    const isNotConfigured =
      data.code === "ADMIN_PIN_NOT_CONFIGURED" || /not configured/i.test(errMsg);
    const isPinChallenge =
      res.status === 403 &&
      !isNotConfigured &&
      (data.code === "ADMIN_PIN_REQUIRED" || /admin pin/i.test(errMsg));

    if (res.status === 403 && isNotConfigured) {
      state.adminPinConfigured = false;
      updatePinSetupBanner();
      switchNav("security");
      throw new Error(errMsg);
    }

    if (!options.skipPinPrompt && !isBypassPath && isPinChallenge) {
      const unlocked = await requestAdminUnlockModal(errMsg, data.tier);
      if (unlocked) {
        const retryHeaders = unlocked.passkeyProofToken
          ? { "X-SapBot-Passkey-Proof": unlocked.passkeyProofToken }
          : unlocked.pin
            ? { "X-SapBot-Admin-Pin": unlocked.pin }
            : {};
        const retried = await executeOnce(retryHeaders);
        res = retried.res;
        data = retried.data;
        if (res.ok) {
          return data;
        }
        throw new Error(data.error || "Request failed (" + res.status + ")");
      }
    }
    throw Object.assign(new Error(errMsg), { status: res.status });
  }
  return data;
}

async function downloadMediaFile(filePath, fileName) {
  try {
    const headers = {};
    if (state.token) headers.Authorization = "Bearer " + state.token;
    const res = await fetch("/api/media?download=1&path=" + encodeURIComponent(filePath), { headers });
    if (!res.ok) throw new Error("Failed to download attachment (" + res.status + ")");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName || "attachment";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    showToast(err.message);
  }
}

function disconnectSession(reason) {
  resetMemoryCorrection();
  state.token = "";
  state.tokenStorage = null;
  state.threadLoad++;
  state.agentLoad++;
  state.channelLoad++;
  state.kanbanLoadSeq++;
  state.swarmsLoadSeq++;
  state.inboxLoadSeq++;
  state.agentsLoadSeq++;
  state.overviewLoadSeq++;
  state.loadedChannelId = null;
  state.chatDrafts?.clear();
  state.channelDrafts?.clear();
  state.kanbanDrafts?.clear();
  state.kanbanPendingPatchIds?.clear();
  state.kanbanCreateBusy = false;
  state.projects = [];
  state.selectedProjectId = "all";
  state.issues = [];
  state.issueStats = null;
  state.globalIssueStats = null;
  state.kanbanHasMore = false;
  state.kanbanNextCursor = null;
  state.kanbanNextOffset = null;
  state.kanbanLoadingMore = false;
  state.kanbanSearch = "";
  state.kanbanSort = "priority_desc";
  clearTimeout(state.kanbanSearchTimer);
  state.kanbanSearchTimer = null;
  state.kanbanColRenderLimits = { backlog: 100, in_progress: 100, review: 100, blocked: 100, done: 100 };
  state.confirmDeleteIssueId = null;
  state.kanbanSync = { status: "idle", error: null, lastSyncedAt: null, hasLoadedOnce: false };
  state.swarms = [];
  state.swarmsTotal = null;
  state.artifacts = [];
  state.artifactsTotal = null;
  state.swarmsSync = { status: "idle", error: null, lastSyncedAt: null, hasLoadedOnce: false };
  state.notifications = [];
  state.unreadCount = 0;
  state.inboxSync = { status: "idle", error: null, lastSyncedAt: null, hasLoadedOnce: false };
  state.agents = [];
  state.channels = [];
  state.agentsSync = { status: "idle", error: null, lastSyncedAt: null, hasLoadedOnce: false };
  state.overview = null;
  state.overviewSync = { status: "idle", error: null, lastSyncedAt: null, hasLoadedOnce: false };
  state.kanbanUi = null;
  state.streamingByThread = {};
  state.selectedChannelId = state.selectedAgentId = state.selectedThreadId = null;
  state.messages = [];
  state.channelMessages = [];
  state.adminPin = "";
  state.advancedSecurityOpen = false;
  state.securityPinResetMode = false;
  localStorage.removeItem(STORAGE_TOKEN_KEY);
  sessionStorage.removeItem(STORAGE_TOKEN_KEY);
  setDrawerOpen(false);
  state.wsConnectSeq += 1;
  state.wsHasConnectedOnce = false;
  state.wsReconnectAttempts = 0;
  state.wsLastSequence = 0;
  clearTimeout(state.wsReconnectTimer);
  state.wsReconnectTimer = null;
  closeWebSocket();
  $("console-view").classList.add("hidden");
  $("auth-view").classList.remove("hidden");
  if (reason) showAuthError(reason);
}

function updateWsUi(status, attempt = 0) {
  const badge = $("ws-badge");
  const banner = $("ws-reconnecting-banner");
  const bannerText = $("ws-reconnecting-text");
  if (badge) {
    badge.textContent = "";
    badge.appendChild(svgIcon(status === "reconnecting" ? "wifiOff" : "wifi", 13));
    const lbl = document.createElement("span");
    lbl.id = "ws-badge-label";
    if (status === "live") {
      lbl.textContent = "WS Connected";
      badge.className = "pill pill-ok";
    } else if (status === "reconnecting") {
      lbl.textContent = "WS Reconnecting...";
      badge.className = "pill pill-warn";
    } else {
      lbl.textContent = "HTTP";
      badge.className = "pill pill-muted";
    }
    badge.appendChild(lbl);
  }
  if (banner) {
    const show = status === "reconnecting";
    banner.classList.toggle("hidden", !show);
    if (show && bannerText) {
      const hostLabel = window.location.host || "host";
      bannerText.textContent =
        "Connection to " +
        hostLabel +
        " interrupted. Reconnecting automatically" +
        (attempt > 0 ? " (attempt " + attempt + ")" : "") +
        "...";
    }
  }
}

function stopWsHeartbeat() {
  clearInterval(state.wsHeartbeatTimer);
  clearTimeout(state.wsPongTimer);
  state.wsHeartbeatTimer = null;
  state.wsPongTimer = null;
}

function startWsHeartbeat(ws) {
  stopWsHeartbeat();
  state.wsHeartbeatTimer = setInterval(() => {
    if (state.ws !== ws || ws.readyState !== 1) return;
    try { ws.send("ping"); } catch {}
    clearTimeout(state.wsPongTimer);
    state.wsPongTimer = setTimeout(() => {
      if (state.ws === ws) {
        try { ws.close(); } catch {}
      }
    }, 10000);
  }, 20000);
}

function reconcileDashboardAfterReconnect() {
  state.streamingByThread = {};
  state.channelStreamingByChannel = {};
  void loadAgentsAndChannels();
  void loadOverviewAndBriefs();
  if (state.selectedThreadId) void loadThreadMessages(state.selectedThreadId, true);
  if (state.selectedChannelId) void loadChannelMessages(state.selectedChannelId, true);
}

function closeWebSocket() {
  stopWsHeartbeat();
  const ws = state.ws;
  if (!ws) return;
  state.ws = null;
  ws.onopen = ws.onmessage = ws.onclose = null;
  try { ws.close(); } catch {}
}

function scheduleWsReconnect(seq) {
  if (seq !== state.wsConnectSeq || !state.token) return;
  clearTimeout(state.wsReconnectTimer);
  const base = Math.min(30000, 1500 * 2 ** Math.min(state.wsReconnectAttempts, 5));
  const delay = Math.min(30000, Math.round(base * (0.8 + Math.random() * 0.4)));
  state.wsReconnectAttempts += 1;
  updateWsUi("reconnecting", state.wsReconnectAttempts);
  state.wsReconnectTimer = setTimeout(() => {
    if (seq === state.wsConnectSeq) void connectWebSocket();
  }, delay);
}

async function connectWebSocket() {
  clearTimeout(state.wsReconnectTimer);
  state.wsReconnectTimer = null;
  const seq = ++state.wsConnectSeq;
  closeWebSocket();
  const token = state.token;
  if (!token) return;
  const isCurrent = () => seq === state.wsConnectSeq && token === state.token;
  try {
    const ticketRes = await api("POST", "/api/auth/ws-ticket", {}, { isCurrent, skipPinPrompt: true });
    if (!isCurrent()) return;
    if (!ticketRes?.ticket) throw new Error("Missing WebSocket ticket");
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(proto + "//" + location.host + "/ws?ticket=" + encodeURIComponent(ticketRes.ticket));
    state.ws = ws;
    ws.onopen = () => {
      if (state.ws !== ws) return;
      clearTimeout(state.wsReconnectTimer);
      state.wsReconnectTimer = null;
      state.wsReconnectAttempts = 0;
      updateWsUi("live");
      startWsHeartbeat(ws);
      const isReconnect = Boolean(state.wsHasConnectedOnce);
      state.wsHasConnectedOnce = true;
      if (isReconnect) {
        reconcileDashboardAfterReconnect();
      }
    };
    ws.onmessage = (ev) => {
      if (state.ws !== ws) return;
      if (ev.data === "pong") {
        clearTimeout(state.wsPongTimer);
        state.wsPongTimer = null;
        return;
      }
      try {
        const event = JSON.parse(ev.data);
        if (typeof event?.sequence === "number") {
          if (state.wsLastSequence && event.sequence > state.wsLastSequence + 1) {
            reconcileDashboardAfterReconnect();
          }
          state.wsLastSequence = event.sequence;
        }
        handleWsEvent(event);
      } catch {}
    };
    ws.onclose = (ev) => {
      if (state.ws !== ws) return;
      state.ws = null;
      stopWsHeartbeat();
      if (ev.code === 4001 || !state.token) {
        disconnectSession("Session expired or unauthorized. Please sign in again.");
        return;
      }
      scheduleWsReconnect(seq);
    };
  } catch (err) {
    if (!isCurrent()) return;
    if (err.status === 401) {
      disconnectSession("Session expired or unauthorized. Please sign in again.");
      return;
    }
    if (err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
      updateWsUi("http");
      return;
    }
    scheduleWsReconnect(seq);
  }
}

function handleWsEvent(event) {
  if (!event || typeof event.type !== "string") return;
  if (event.type === "message.delta" && event.threadId) {
    const tid = event.threadId;
    const mid = event.messageId;
    if (!mid || (!event.textDelta && !event.resetText)) return;
    if (!state.streamingByThread[tid]) state.streamingByThread[tid] = {};
    state.streamingByThread[tid][mid] = (event.resetText ? "" : state.streamingByThread[tid][mid] || "") + (event.textDelta || "");
    if (tid === state.selectedThreadId && state.activeNav === "chat") {
      renderChatMessagesOnly();
    }
  } else if (event.type === "message.completed" || event.type === "message.created") {
    const message = event.message;
    if (!message) return;
    const drafts = state.streamingByThread[message.threadId];
    if (drafts && event.type === "message.completed") {
      delete drafts[message.id];
      if (!Object.keys(drafts).length) delete state.streamingByThread[message.threadId];
    }
    if (message.threadId === state.selectedThreadId) {
      const index = state.messages.findIndex((item) => item.id === message.id);
      if (index < 0) state.messages.push(message);
      else state.messages[index] = message;
      if (state.activeNav === "chat") renderChatMessagesOnly();
      if (event.type === "message.completed") void loadThreadMessages(message.threadId, true);
    }
  } else if (event.type === "notification.created") {
    void loadInbox();
  } else if (event.type === "brief.created") {
    void loadOverviewAndBriefs();
  } else if (event.type === "interaction.requested" || event.type === "interaction.resolved") {
    void loadInteractions();
  } else if (event.type === "channel.message" && event.message) {
    const msg = event.message;
    const chId = msg.channelId;
    const selected = chId === state.selectedChannelId;
    if (typeof event.unreadCount === "number") {
      state.channels = state.channels.map(c => c.id === chId ? {...c, unreadCount:event.unreadCount} : c);
    }
    if (selected) {
      if (event.change === "updated") state.channelJump++;
      const idx = state.channelMessages.findIndex(m => m.id === msg.id);
      if (idx >= 0) state.channelMessages[idx] = msg;
      else if (event.change !== "updated") state.channelMessages.push(msg);
      state.channelPinnedMessages = state.channelPinnedMessages.filter(m => m.id !== msg.id);
      if (msg.pinned) state.channelPinnedMessages.unshift(msg);
      if (state.activeNav === "channels") {
        if (state.channelPinnedOpen) renderChannels();
        else renderChannelMessagesOnly();
        if (event.change !== "updated" && idx < 0 && msg.senderType !== "user") markVisibleChannelRead();
      }
    } else if (state.activeNav === "channels" && event.change !== "updated") renderChannels();
  } else if (event.type === "channel.message.deleted") {
    if (typeof event.unreadCount === "number") {
      state.channels = state.channels.map(c => c.id === event.channelId ? {...c, unreadCount:event.unreadCount} : c);
    }
    if (event.channelId === state.selectedChannelId) {
      state.channelJump++;
      state.channelMessages = state.channelMessages.filter(m => m.id !== event.messageId);
      state.channelPinnedMessages = state.channelPinnedMessages.filter(m => m.id !== event.messageId);
    }
    if (state.activeNav === "channels") renderChannels();
  } else if (event.type === "channel.agent.delta" && event.channelId && event.processId) {
    const chId = event.channelId;
    if (!state.channelStreamingByChannel[chId]) state.channelStreamingByChannel[chId] = {};
    const prev = state.channelStreamingByChannel[chId][event.processId] || {
      agentId: event.agentId,
      agentName: event.agentName || event.agentId,
      text: "",
    };
    state.channelStreamingByChannel[chId][event.processId] = {
      agentId: event.agentId,
      agentName: event.agentName || prev.agentName,
      text: prev.text + (event.textDelta || ""),
    };
    if (chId === state.selectedChannelId && state.activeNav === "channels") {
      renderChannelMessagesOnly();
    }
  } else if (event.type === "channel.agent.status" && event.channelId && event.processId) {
    const chId = event.channelId;
    if (!state.channelStatusByChannel[chId]) state.channelStatusByChannel[chId] = {};
    if (event.stage === "completed" || event.stage === "failed" || event.stage === "aborted") {
      delete state.channelStatusByChannel[chId][event.processId];
      if (state.channelStreamingByChannel[chId]) {
        delete state.channelStreamingByChannel[chId][event.processId];
      }
    } else {
      state.channelStatusByChannel[chId][event.processId] = {
        agentId: event.agentId,
        agentName: event.agentName || event.agentId,
        stage: event.stage,
        toolName: event.toolName || "",
      };
    }
    if (chId === state.selectedChannelId && state.activeNav === "channels") {
      renderChannels();
    }
  } else if (event.type === "channel.upserted" && event.channel) {
    const idx = state.channels.findIndex((c) => c.id === event.channel.id);
    if (idx >= 0) {
      state.channels[idx] = event.channel;
    } else {
      state.channels.unshift(event.channel);
    }
    if (event.historyChanged && event.channel.id === state.selectedChannelId) {
      void loadChannelMessages(state.selectedChannelId, true);
    } else if (state.activeNav === "channels") {
      renderChannels();
    }
  } else if (event.type === "channel.deleted" && event.channelId) {
    state.channels = state.channels.filter((c) => c.id !== event.channelId);
    state.channelDrafts.delete(event.channelId);
    if (state.selectedChannelId === event.channelId) {
      void selectChannel(state.channels[0]?.id || null);
    }
    if (state.activeNav === "channels") renderChannels();
  } else if (event.type === "estop.updated" && event.status) {
    state.estopEngaged = Boolean(event.status.engaged);
    updateEstopBanner();
  } else if (event.type === "turn.error") {
    if (event.threadId) {
      delete state.streamingByThread[event.threadId];
      if (event.threadId === state.selectedThreadId && state.activeNav === "chat") {
        renderChatMessagesOnly();
      }
    }
    showToast(event.error || event.message || "Turn failed.");
  } else if (event.type === "agent.upserted" || event.type === "agent.deleted") {
    void loadAgentsAndChannels();
  } else if (event.type === "thread.upserted") {
    if (event.thread?.agentId === state.selectedAgentId && state.selectedAgentId) {
      const agentId = state.selectedAgentId;
      void api("GET", "/api/agents/" + encodeURIComponent(agentId) + "/threads")
        .then((tRes) => {
          if (state.selectedAgentId !== agentId || !Array.isArray(tRes.threads)) return;
          state.threads = tRes.threads;
          if (state.activeNav === "chat") renderChat();
        })
        .catch(() => {});
    }
  } else if (event.type === "issue.upserted") {
    if (state.activeNav === "kanban") void loadKanban();
  }
}

function updateEstopBanner() {
  const pill = $("estop-pill");
  const btn = $("estop-btn");
  const combo = $("estop-combo");
  const banner = $("estop-engaged-banner");
  if (combo) combo.classList.toggle("engaged", Boolean(state.estopEngaged));
  if (banner) banner.classList.toggle("hidden", !state.estopEngaged);
  if (!pill || !btn) return;
  pill.textContent = "";
  pill.appendChild(svgIcon("octagonAlert", 13));
  const lbl = document.createElement("span");
  if (state.estopEngaged) {
    lbl.textContent = "ESTOP ENGAGED";
    pill.className = "estop-state-label pill-danger";
    btn.textContent = "Clear ESTOP";
  } else {
    lbl.textContent = "ESTOP Clear";
    pill.className = "estop-state-label pill-ok";
    btn.textContent = "Engage ESTOP";
  }
  pill.appendChild(lbl);
}

async function resolveInteraction(interactionId, payload, toastLabel) {
  try {
    await api("POST", "/api/interactions/resolve", {
      interactionId,
      ...payload,
    });
    showToast(toastLabel || (payload.approved === false ? "Request denied." : "Request approved."));
    await loadInteractions();
  } catch (err) {
    showToast(err.message);
  }
}

function buildApprovalCard(req) {
  const summary = req.actionSummary || req.summary || req.description || req.title || req.toolName || req.kind;
  const kindIconName =
    req.kind === "connect_service"
      ? "link"
      : req.kind === "request_api_key"
        ? "key"
        : req.kind === "ask_user" || req.kind === "ask_ui"
          ? "helpCircle"
          : "shieldAlert";

  const head = el("div", { className: "approval-head" }, [
    el("span", { className: "agent-avatar role-amber" }, [svgIcon(kindIconName, 14)]),
    el("div", { className: "min-w-0 stack-sm" }, [
      el("div", { className: "row-gap" }, [
        el("span", { className: "approval-kind-badge", text: req.kind || "permission" }),
        req.agentName ? el("span", { className: "tiny muted mono", text: req.agentName }) : null,
      ]),
      el("div", { className: "fw-600", text: summary }),
    ]),
  ]);

  const card = el("div", { className: "approval-card" }, [head]);

  if (req.kind === "request_api_key") {
    const secretInput = el("input", {
      type: "password",
      className: "input",
      placeholder: "Enter " + (req.keyName || "API key / secret") + "...",
    });
    card.appendChild(
      el("div", { className: "row-gap" }, [
        secretInput,
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary btn-sm",
            onClick: () => {
              const secretValue = secretInput.value.trim();
              if (!secretValue) {
                showToast("Enter a secret value first.");
                return;
              }
              void resolveInteraction(req.id, { approved: true, secretValue }, "Secret submitted.");
            },
          },
          [svgIcon("check", 13), el("span", { text: "Save & Approve" })],
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-danger btn-sm",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Secret request denied."),
          },
          [svgIcon("x", 13), el("span", { text: "Deny" })],
        ),
      ]),
    );
  } else if (req.kind === "ask_user") {
    const answers = {};
    const qBox = el("div", { className: "stack-sm" });
    for (const q of req.questions || []) {
      const qKey = q.id || q.question || "answer";
      const qInput =
        Array.isArray(q.options) && q.options.length > 0
          ? el(
              "select",
              {
                className: "input",
                onChange: (ev) => {
                  answers[qKey] = ev.target.value;
                },
              },
              q.options.map((opt, idx) => {
                const val = typeof opt === "object" && opt !== null ? String(opt.value ?? opt.label ?? "") : String(opt);
                const lbl = typeof opt === "object" && opt !== null ? String(opt.label ?? opt.value ?? "") : String(opt);
                if (idx === 0) answers[qKey] = val;
                return el("option", { value: val, text: lbl });
              }),
            )
          : el("input", {
              type: "text",
              className: "input",
              placeholder: "Type your answer...",
              onInput: (ev) => {
                answers[qKey] = ev.target.value;
              },
            });
      qBox.appendChild(el("label", { className: "field" }, [el("span", { text: q.question || q.header || qKey }), qInput]));
    }
    card.appendChild(qBox);
    card.appendChild(
      el("div", { className: "row-gap" }, [
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary btn-sm",
            onClick: () => void resolveInteraction(req.id, { approved: true, answers }, "Answers submitted."),
          },
          [svgIcon("check", 13), el("span", { text: "Submit Answers" })],
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-danger btn-sm",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Question cancelled."),
          },
          [svgIcon("x", 13), el("span", { text: "Cancel" })],
        ),
      ]),
    );
  } else if (req.kind === "ask_ui") {
    const answers = {};
    const fBox = el("div", { className: "stack-sm" });
    for (const f of req.fields || []) {
      const fKey = f.name || f.id || f.label || "value";
      answers[fKey] = f.defaultValue ?? "";
      const fInput = el("input", {
        type: f.type === "password" ? "password" : "text",
        className: "input",
        value: String(answers[fKey]),
        placeholder: f.placeholder || "",
        onInput: (ev) => {
          answers[fKey] = ev.target.value;
        },
      });
      fBox.appendChild(el("label", { className: "field" }, [el("span", { text: f.label || fKey }), fInput]));
    }
    card.appendChild(fBox);
    card.appendChild(
      el("div", { className: "row-gap" }, [
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary btn-sm",
            onClick: () => void resolveInteraction(req.id, { approved: true, answers }, "Form submitted."),
          },
          [svgIcon("check", 13), el("span", { text: req.submitLabel || "Submit" })],
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-danger btn-sm",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Form cancelled."),
          },
          [svgIcon("x", 13), el("span", { text: "Cancel" })],
        ),
      ]),
    );
  } else if (req.kind === "connect_service") {
    let secretVal = "";
    const cBox = el("div", { className: "stack-sm" });
    if (req.authorizeUrl && isSafeHref(req.authorizeUrl)) {
      cBox.appendChild(
        el(
          "a",
          {
            href: req.authorizeUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            className: "btn btn-secondary btn-sm",
          },
          [svgIcon("link", 13), el("span", { text: "Open Authorization Link" })],
        ),
      );
    }
    cBox.appendChild(
      el("input", {
        type: "password",
        className: "input",
        placeholder: req.secretLabel || "Optional access token / API key",
        onInput: (ev) => {
          secretVal = ev.target.value;
        },
      }),
    );
    card.appendChild(cBox);
    card.appendChild(
      el("div", { className: "row-gap" }, [
        el(
          "button",
          {
            type: "button",
            className: "btn btn-primary btn-sm",
            onClick: () =>
              void resolveInteraction(
                req.id,
                { approved: true, ...(secretVal.trim() ? { secretValue: secretVal.trim() } : {}) },
                "Service connection submitted.",
              ),
          },
          [svgIcon("check", 13), el("span", { text: req.confirmLabel || "Connect Service" })],
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-danger btn-sm",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Connection cancelled."),
          },
          [svgIcon("x", 13), el("span", { text: req.cancelLabel || "Cancel" })],
        ),
      ]),
    );
  } else {
    const actions = [
      el(
        "button",
        {
          type: "button",
          className: "btn btn-primary btn-sm",
          onClick: () => void resolveInteraction(req.id, { approved: true }, "Approved."),
        },
        [svgIcon("check", 13), el("span", { text: req.confirmLabel || "Approve" })],
      ),
    ];
    if (req.kind === "permission" && req.allowAlways !== false) {
      actions.push(
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-sm",
            onClick: () => void resolveInteraction(req.id, { approved: true, alwaysAllow: true }, "Approved (Always Allow)."),
          },
          [svgIcon("shieldCheck", 13), el("span", { text: "Always Allow" })],
        ),
      );
    }
    actions.push(
      el(
        "button",
        {
          type: "button",
          className: "btn btn-danger btn-sm",
          onClick: () => void resolveInteraction(req.id, { approved: false }, "Denied."),
        },
        [svgIcon("x", 13), el("span", { text: req.cancelLabel || "Deny" })],
      ),
    );
    card.appendChild(el("div", { className: "row-gap" }, actions));
  }

  return card;
}

function renderApprovalsStrip() {
  const strip = $("approvals-strip");
  if (!strip) return;
  strip.textContent = "";
  const pending = state.interactions.filter((item) => item.status === "pending");
  if (pending.length === 0 || state.activeNav === "overview") {
    strip.classList.add("hidden");
    return;
  }
  strip.classList.remove("hidden");
  for (const req of pending.slice(0, 5)) {
    strip.appendChild(buildApprovalCard(req));
  }
}

function buildWebTimezoneSelect(currentValue) {
  const FALLBACK_ZONES = [
    "UTC", "Pacific/Honolulu", "America/Anchorage", "America/Los_Angeles", "America/Vancouver",
    "America/Denver", "America/Chicago", "America/Mexico_City", "America/New_York", "America/Toronto",
    "America/Bogota", "America/Sao_Paulo", "America/Argentina/Buenos_Aires", "Europe/London",
    "Europe/Paris", "Europe/Berlin", "Europe/Amsterdam", "Europe/Madrid", "Europe/Rome",
    "Europe/Stockholm", "Europe/Warsaw", "Europe/Athens", "Europe/Istanbul", "Africa/Lagos",
    "Africa/Cairo", "Africa/Johannesburg", "Africa/Nairobi", "Asia/Riyadh", "Asia/Dubai",
    "Asia/Karachi", "Asia/Kolkata", "Asia/Dhaka", "Asia/Bangkok", "Asia/Ho_Chi_Minh",
    "Asia/Jakarta", "Asia/Singapore", "Asia/Kuala_Lumpur", "Asia/Manila", "Asia/Makassar",
    "Asia/Hong_Kong", "Asia/Taipei", "Asia/Shanghai", "Asia/Jayapura", "Asia/Seoul",
    "Asia/Tokyo", "Australia/Perth", "Australia/Sydney", "Pacific/Auckland",
  ];
  const now = new Date();
  const formatOffset = (tz) => {
    if (!tz || tz.toUpperCase() === "UTC") return "UTC+00:00";
    try {
      const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(now);
      const raw = (parts.find((p) => p.type === "timeZoneName") || {}).value || "";
      if (!raw || raw === "GMT" || raw === "UTC") return "UTC+00:00";
      const m = /^GMT([+-])(\\d{1,2})(?::?(\\d{2}))?$/.exec(raw);
      return m ? "UTC" + m[1] + m[2].padStart(2, "0") + ":" + (m[3] || "00").padStart(2, "0") : raw.replace(/^GMT/, "UTC");
    } catch {
      return "";
    }
  };
  let zones = [...FALLBACK_ZONES];
  try {
    if (typeof Intl.supportedValuesOf === "function") {
      const supported = Intl.supportedValuesOf("timeZone");
      if (Array.isArray(supported) && supported.length > 0) zones = [...FALLBACK_ZONES, ...supported];
    }
  } catch {}
  let deviceTz = "";
  try {
    deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {}
  const current = String(currentValue || "local").trim() || "local";
  const emitted = new Set();
  const select = el("select", { className: "input", "aria-label": "IANA Timezone" });
  const addOpt = (value, label) => {
    if (emitted.has(value)) return;
    emitted.add(value);
    select.appendChild(el("option", { value, text: label }));
  };
  addOpt("local", "Host default timezone (local)");
  if (deviceTz) {
    const off = formatOffset(deviceTz);
    addOpt(deviceTz, "Device timezone · " + deviceTz + (off ? " (" + off + ")" : ""));
  }
  const sorted = Array.from(new Set(["UTC", ...zones, ...(current !== "local" ? [current] : [])])).sort((a, b) =>
    a === "UTC" ? -1 : b === "UTC" ? 1 : a.localeCompare(b),
  );
  for (const tz of sorted) {
    const off = formatOffset(tz);
    addOpt(tz, tz + (off ? " (" + off + ")" : ""));
  }
  select.value = current;
  return select;
}

function buildScheduleDrawer() {
  const cfg = state.briefConfig || {
    enabled: true,
    hour: 8,
    minute: 0,
    eveningEnabled: false,
    eveningHour: 18,
    eveningMinute: 0,
    timezone: "local",
    language: "en",
    deliverToInbox: true,
  };
  let selectedLang = cfg.language === "id" ? "id" : "en";
  const enabledChk = el("input", { type: "checkbox", checked: Boolean(cfg.enabled) });
  const eveningChk = el("input", { type: "checkbox", checked: Boolean(cfg.eveningEnabled) });
  const inboxChk = el("input", { type: "checkbox", checked: cfg.deliverToInbox !== false });
  const dailyProofChk = el("input", { type: "checkbox", checked: Boolean(cfg.requireDailyProof) });
  let selectedBriefMode = cfg.briefMode === "delta" ? "delta" : "full";
  const morningHour = el("input", { type: "number", min: 0, max: 23, className: "input", value: cfg.hour ?? 8 });
  const morningMin = el("input", { type: "number", min: 0, max: 59, className: "input", value: cfg.minute ?? 0 });
  const eveningHour = el("input", { type: "number", min: 0, max: 23, className: "input", value: cfg.eveningHour ?? 18 });
  const eveningMin = el("input", { type: "number", min: 0, max: 59, className: "input", value: cfg.eveningMinute ?? 0 });
  const tzInput = buildWebTimezoneSelect(cfg.timezone || "local");

  const fullModeBtn = el("button", { type: "button", className: "tab-btn" + (selectedBriefMode === "full" ? " active" : ""), text: "Full" });
  const deltaModeBtn = el("button", { type: "button", className: "tab-btn" + (selectedBriefMode === "delta" ? " active" : ""), text: "Delta (Changes Only)" });
  fullModeBtn.addEventListener("click", () => {
    selectedBriefMode = "full";
    fullModeBtn.classList.add("active");
    deltaModeBtn.classList.remove("active");
  });
  deltaModeBtn.addEventListener("click", () => {
    selectedBriefMode = "delta";
    deltaModeBtn.classList.add("active");
    fullModeBtn.classList.remove("active");
  });

  const enBtn = el("button", { type: "button", className: "tab-btn" + (selectedLang === "en" ? " active" : ""), text: "English (en)" });
  const idBtn = el("button", { type: "button", className: "tab-btn" + (selectedLang === "id" ? " active" : ""), text: "Indonesian (id)" });
  enBtn.addEventListener("click", () => {
    selectedLang = "en";
    enBtn.classList.add("active");
    idBtn.classList.remove("active");
  });
  idBtn.addEventListener("click", () => {
    selectedLang = "id";
    idBtn.classList.add("active");
    enBtn.classList.remove("active");
  });

  const closeDrawer = () => {
    state.briefConfigOpen = false;
    renderOverview();
  };

  const form = el(
    "form",
    {
      className: "schedule-drawer",
      role: "dialog",
      onSubmit: async (ev) => {
        ev.preventDefault();
        try {
          const res = await api("PUT", "/api/briefs/config", {
            enabled: enabledChk.checked,
            hour: Number(morningHour.value) || 0,
            minute: Number(morningMin.value) || 0,
            eveningEnabled: eveningChk.checked,
            eveningHour: Number(eveningHour.value) || 0,
            eveningMinute: Number(eveningMin.value) || 0,
            timezone: tzInput.value.trim() || "local",
            language: selectedLang,
            briefMode: selectedBriefMode,
            requireDailyProof: dailyProofChk.checked,
            deliverToInbox: inboxChk.checked,
          });
          state.briefConfig = res.config || state.briefConfig;
          state.briefConfigOpen = false;
          showToast("Daily Brief schedule saved.");
          renderOverview();
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [
      el("div", { className: "drawer-head" }, [
        el("div", { className: "row-gap" }, [
          el("span", { className: "agent-avatar role-indigo" }, [svgIcon("clock", 15)]),
          el("div", {}, [
            el("div", { className: "fw-600", text: "Brief Schedule Settings" }),
            el("div", { className: "tiny mono muted", text: "Chief of Staff · Automated Synthesis" }),
          ]),
        ]),
        el(
          "button",
          { type: "button", className: "btn btn-icon btn-secondary", onClick: closeDrawer },
          [svgIcon("x", 14)],
        ),
      ]),
      el("div", { className: "drawer-body" }, [
        el("label", { className: "toggle-card" }, [
          el("div", {}, [
            el("div", { className: "fw-600", text: "Enable Morning Brief" }),
            el("div", { className: "tiny muted", text: "Synthesize overnight runs & blockers" }),
          ]),
          enabledChk,
        ]),
        el("label", { className: "toggle-card" }, [
          el("div", {}, [
            el("div", { className: "fw-600", text: "Enable Evening Recap" }),
            el("div", { className: "tiny muted", text: "Daily spend summary & Kanban velocity" }),
          ]),
          eveningChk,
        ]),
        el("label", { className: "toggle-card" }, [
          el("div", {}, [
            el("div", { className: "fw-600", text: "Deliver to Notifications Inbox" }),
            el("div", { className: "tiny muted", text: "Push brief digest alert to console & mobile" }),
          ]),
          inboxChk,
        ]),
        el("div", { className: "time-grid" }, [
          el("div", { className: "field" }, [
            el("span", { className: "eyebrow", text: "Morning Time" }),
            el("div", { className: "time-inputs" }, [morningHour, el("span", { className: "mono muted", text: ":" }), morningMin]),
          ]),
          el("div", { className: "field" }, [
            el("span", { className: "eyebrow", text: "Evening Time" }),
            el("div", { className: "time-inputs" }, [eveningHour, el("span", { className: "mono muted", text: ":" }), eveningMin]),
          ]),
        ]),
        el("label", { className: "field" }, [
          el("span", { className: "eyebrow", text: "IANA Timezone" }),
          tzInput,
        ]),
        el("div", { className: "field" }, [
          el("span", { className: "eyebrow", text: "Brief Mode" }),
          el("div", { className: "tab-strip" }, [fullModeBtn, deltaModeBtn]),
        ]),
        el("label", { className: "toggle-card" }, [
          el("div", {}, [
            el("div", { className: "fw-600", text: "Require Quiet-Day Proof (Delta Mode)" }),
            el("div", { className: "tiny muted", text: "Notify even when no changes occurred since last brief" }),
          ]),
          dailyProofChk,
        ]),
        el("div", { className: "field" }, [
          el("span", { className: "eyebrow", text: "Brief Language" }),
          el("div", { className: "tab-strip" }, [enBtn, idBtn]),
        ]),
      ]),
      el("div", { className: "drawer-foot" }, [
        el("button", { type: "button", className: "btn btn-secondary btn-sm", text: "Cancel", onClick: closeDrawer }),
        el(
          "button",
          { type: "submit", className: "btn btn-primary btn-sm" },
          [svgIcon("check", 14), el("span", { text: "Save Schedule" })],
        ),
      ]),
    ],
  );

  const backdrop = el("div", { className: "drawer-backdrop", onClick: closeDrawer });
  return el("div", { id: "brief-schedule-drawer-root" }, [backdrop, form]);
}

function renderOverview() {
  const panel = $("panel-overview");
  panel.textContent = "";
  const overviewBanner = buildSyncBanner("overview-sync-banner", "overview", state.overviewSync, loadOverviewAndBriefs);
  if (overviewBanner) panel.appendChild(overviewBanner);
  const ov = state.overview;
  const ovAgents = Array.isArray(ov?.agents) ? ov.agents : state.agents;
  const runningCount = state.estopEngaged ? 0 : ovAgents.filter((a) => a.status === "running").length;
  const pendingItems = state.interactions.filter((i) => i.status === "pending");
  const pendingCount = pendingItems.length;
  const overviewIssueStats = state.globalIssueStats
    ? state.globalIssueStats
    : ov && ov.issues && typeof ov.issues === "object"
      ? normalizeIssueStats(ov.issues, state.issues)
      : deriveIssueStatsFromList(state.issues);
  const totalIssues = overviewIssueStats.total;
  const doneIssues = overviewIssueStats.done;
  const openIssues = overviewIssueStats.open;

  const selectedBrief =
    state.briefs.find((b) => b.id === state.selectedBriefId) || state.briefs[0] || null;
  if (selectedBrief && state.selectedBriefId !== selectedBrief.id) {
    state.selectedBriefId = selectedBrief.id;
  }

  const spend30d = Number(ov?.budget?.spentUsd ?? selectedBrief?.stats?.spend30dUsd ?? 0);
  const budgetCap = Number(ov?.budget?.monthlyLimitUsd ?? ov?.budget?.limitUsd ?? 100);
  const spendPct = budgetCap > 0 ? Math.min(100, Math.round((spend30d / budgetCap) * 100)) : 0;
  const spend24h = selectedBrief ? Number(selectedBrief.stats?.spend24hUsd || 0) : null;
  const issuePct = overviewIssueStats.completionPercent;

  const generateBriefNow = async () => {
    try {
      const cfg = state.briefConfig || {};
      const res = await api("POST", "/api/briefs/generate", {
        kind: "manual",
        deliver: true,
        mode: cfg.briefMode === "delta" ? "delta" : "full",
        requireDailyProof: Boolean(cfg.requireDailyProof),
      });
      if (res.brief?.id) state.selectedBriefId = res.brief.id;
      showToast("Daily Brief generated.");
      await loadOverviewAndBriefs();
    } catch (err) {
      showToast(err.message);
    }
  };

  // Editorial Center Column
  const mainCol = el("div", { className: "overview-main" });

  // Brief Top Eyebrow + History Pills + Inspector Reopen Button
  const topMetaRow = el("div", { className: "row-between" }, [
    el("span", { className: "eyebrow", text: "Chief-of-Staff Daily Brief" }),
    el("div", { className: "row-gap" }, [
      state.briefs.length > 0
        ? el(
            "div",
            { className: "brief-history-pills" },
            state.briefs.slice(0, 3).map((b) =>
              el("button", {
                type: "button",
                className: "brief-pill" + (selectedBrief && b.id === selectedBrief.id ? " active" : ""),
                text: new Date(b.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " · " + (b.kind || "brief"),
                onClick: () => {
                  state.selectedBriefId = b.id;
                  state.confirmDeleteBriefId = null;
                  renderOverview();
                },
              }),
            ),
          )
        : null,
      state.inspectorCollapsed
        ? el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => {
                state.inspectorCollapsed = false;
                renderOverview();
              },
            },
            [svgIcon("panelClose", 14), el("span", { text: "Show Inspector" })],
          )
        : null,
    ]),
  ]);

  const isConfirmingDel = selectedBrief && state.confirmDeleteBriefId === selectedBrief.id;
  const briefActions = el("div", { className: "row-gap" }, [
    selectedBrief
      ? el(
          "button",
          {
            type: "button",
            className: isConfirmingDel ? "btn btn-danger btn-sm" : "btn btn-secondary btn-sm",
            title: isConfirmingDel ? "Click again to confirm deletion" : "Delete this brief",
            onClick: async () => {
              if (!isConfirmingDel) {
                state.confirmDeleteBriefId = selectedBrief.id;
                renderOverview();
                return;
              }
              try {
                await api("DELETE", "/api/briefs/" + encodeURIComponent(selectedBrief.id));
                state.confirmDeleteBriefId = null;
                state.selectedBriefId = null;
                showToast("Brief deleted.");
                await loadOverviewAndBriefs();
              } catch (err) {
                showToast(err.message);
              }
            },
          },
          [svgIcon("trash", 14), isConfirmingDel ? el("span", { text: "Confirm Delete" }) : null],
        )
      : null,
    el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm btn-pill",
        onClick: () => {
          state.briefConfigOpen = !state.briefConfigOpen;
          renderOverview();
        },
      },
      [svgIcon("clock", 14), el("span", { text: "Schedule" })],
    ),
    el(
      "button",
      {
        type: "button",
        className: "btn btn-primary btn-sm btn-pill",
        onClick: () => void generateBriefNow(),
      },
      [svgIcon("sparkles", 14), el("span", { text: "Generate Now" })],
    ),
  ]);

  if (selectedBrief) {
    mainCol.appendChild(
      el("div", { className: "brief-header" }, [
        topMetaRow,
        el("h2", { className: "brief-title", text: selectedBrief.title || "Daily Executive Brief" }),
        el("div", { className: "row-between" }, [
          el("div", {
            className: "tiny mono muted",
            text:
              new Date(selectedBrief.createdAt).toLocaleString() +
              (spend24h !== null ? " · 24h spend $" + spend24h.toFixed(2) : ""),
          }),
          briefActions,
        ]),
      ]),
    );
    mainCol.appendChild(el("div", { className: "brief-reader-card" }, [renderRichContent(selectedBrief.markdown)]));
  } else {
    mainCol.appendChild(topMetaRow);
    mainCol.appendChild(
      el("div", { className: "empty-state-card" }, [
        el("span", { className: "empty-icon-capsule" }, [svgIcon("compass", 20)]),
        el("span", { className: "eyebrow", text: "Chief-of-Staff Daily Brief" }),
        el("h3", { text: "No Daily Brief generated yet" }),
        el("p", {
          className: "muted tiny",
          text: "Your Chief of Staff hasn't synthesized a brief on this host yet. Configure a provider key or generate your first executive snapshot.",
        }),
        el("div", { className: "row-gap" }, [
          el(
            "button",
            { type: "button", className: "btn btn-primary btn-sm btn-pill", onClick: () => void generateBriefNow() },
            [svgIcon("sparkles", 14), el("span", { text: "Generate First Brief" })],
          ),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm btn-pill",
              onClick: () => {
                state.briefConfigOpen = true;
                renderOverview();
              },
            },
            [svgIcon("clock", 14), el("span", { text: "Configure Schedule" })],
          ),
        ]),
      ]),
    );
  }

  // Right Collapsible Live Inspector Rail
  const rail = el("aside", { className: "overview-rail", id: "overview-live-inspector" });
  rail.appendChild(
    el("div", { className: "row-between" }, [
      el("span", {
        className: state.estopEngaged ? "eyebrow prio-urgent" : "eyebrow",
        text: state.estopEngaged ? "ESTOP Active" : "Live Inspector",
      }),
      el(
        "button",
        {
          type: "button",
          className: "btn btn-secondary btn-xs",
          onClick: () => {
            state.inspectorCollapsed = true;
            renderOverview();
          },
        },
        [svgIcon("panelClose", 13), el("span", { text: "Collapse" })],
      ),
    ]),
  );

  // 2x2 Hairline Telemetry Grid with 3px Micro-Progress Bars
  const kpiGrid = el("div", { className: "inspector-kpi-grid" }, [
    el("div", { className: "inspector-kpi-cell" }, [
      el("span", { className: "kpi-label", text: "Active Agents" }),
      el("div", { className: "inspector-kpi-val", text: runningCount + " / " + ovAgents.length }),
      el("span", {
        className: "tiny mono " + (state.estopEngaged ? "prio-urgent" : runningCount > 0 ? "role-emerald" : "muted"),
        text: state.estopEngaged ? "halted" : runningCount > 0 ? "running" : "idle",
      }),
    ]),
    el("div", { className: "inspector-kpi-cell" }, [
      el("div", { className: "row-between" }, [
        el("span", { className: "kpi-label", text: "Monthly Spend" }),
        el("span", { className: "tiny mono muted", text: spendPct + "%" }),
      ]),
      el("div", { className: "inspector-kpi-val", text: "$" + spend30d.toFixed(2) }),
      el("progress", {
        className: "k3-progress" + (spendPct >= 80 ? " k3-progress-warn" : ""),
        max: "100",
        value: String(spendPct),
      }),
    ]),
    el("div", { className: "inspector-kpi-cell" }, [
      el("span", { className: "kpi-label", text: "Pending Approvals" }),
      el("div", { className: "inspector-kpi-val" + (pendingCount > 0 ? " prio-high" : ""), text: String(pendingCount) }),
      el("span", { className: "tiny mono muted", text: pendingCount > 0 ? "awaiting" : "all clear" }),
    ]),
    el("div", { className: "inspector-kpi-cell" }, [
      el("div", { className: "row-between" }, [
        el("span", { className: "kpi-label", text: "Open Issues" }),
        el("span", { className: "tiny mono muted", text: issuePct + "%" }),
      ]),
      el("div", { className: "inspector-kpi-val", text: String(openIssues) }),
      el("progress", {
        className: "k3-progress k3-progress-safe",
        max: "100",
        value: String(issuePct),
      }),
    ]),
  ]);
  rail.appendChild(kpiGrid);

  // Inspector Pending Approvals
  rail.appendChild(
    el("div", { className: "stack-sm" }, [
      el("div", { className: "row-between" }, [
        el("strong", { text: "Pending Approvals" }),
        el("span", { className: "tiny mono " + (pendingCount > 0 ? "prio-high" : "muted"), text: pendingCount + " awaiting" }),
      ]),
      ...(pendingCount > 0
        ? pendingItems.slice(0, 4).map((req) => buildApprovalCard(req))
        : [
            el("div", { className: "empty-state-inline" }, [
              svgIcon("check", 15, "ico role-emerald"),
              el("span", { text: "All clear — no actions awaiting approval" }),
            ]),
          ]),
    ]),
  );

  // Inspector Live Agent Fleet with Role Avatar Badges
  const fleetList = el("div", { className: "fleet-list" });
  if (ovAgents.length === 0) {
    fleetList.appendChild(
      el("div", { className: "stack-sm" }, [
        el("div", { className: "empty-state-inline" }, [
          svgIcon("compass", 15),
          el("span", { text: "No agents deployed yet" }),
        ]),
        el(
          "button",
          { type: "button", className: "btn btn-primary btn-sm btn-pill", onClick: () => switchNav("security") },
          [svgIcon("shieldCheck", 14), el("span", { text: "Open Security & Setup" })],
        ),
      ]),
    );
  } else {
    for (const ag of ovAgents.slice(0, 8)) {
      const isRunning = !state.estopEngaged && ag.status === "running";
      const dotCls = state.estopEngaged ? "halted" : isRunning ? "running" : "";
      fleetList.appendChild(
        el("div", { className: "fleet-row" }, [
          el("div", { className: "fleet-identity" }, [
            el("span", { className: "fleet-avatar-wrap" }, [
              agentRoleAvatar(ag, 28),
              el("span", { className: "fleet-live-dot " + dotCls }),
            ]),
            el("div", { className: "min-w-0" }, [
              el("div", { className: "fw-600 truncate", text: ag.name }),
              el("div", { className: "tiny mono muted truncate", text: ag.model || "default" }),
            ]),
          ]),
          state.estopEngaged
            ? el("span", { className: "tiny mono prio-urgent", text: "Halted" })
            : el(
                "button",
                {
                  type: "button",
                  className: "btn btn-secondary btn-xs",
                  onClick: () => {
                    switchNav("chat");
                    void selectAgent(ag.id);
                  },
                },
                [el("span", { text: "Open Chat" }), svgIcon("arrowRight", 12)],
              ),
        ]),
      );
    }
  }
  rail.appendChild(
    el("div", { className: "stack-sm" }, [
      el("div", { className: "row-between" }, [
        el("strong", { text: "Live Agent Fleet" }),
        el("span", { className: "tiny mono muted", text: runningCount + " / " + ovAgents.length + " running" }),
      ]),
      fleetList,
    ]),
  );

  // Compact Capability Readiness Card (read-only cached diagnostics from /api/readiness)
  const rd = state.readiness;
  const rdHostCaps = Array.isArray(rd?.hostCapabilities) ? rd.hostCapabilities : [];
  const rdSummaryText = rd
    ? "Ready: " +
      (rd.counts?.ready ?? 0) +
      " · Setup: " +
      (rd.counts?.needsConfig ?? 0) +
      " · Unverified: " +
      (rd.counts?.unverified ?? 0)
    : state.readinessLoading
      ? "Checking readiness..."
      : "Not checked yet";
  const rdCapsWrap = el("div", { className: "row-gap flex-wrap" });
  for (const cap of rdHostCaps.slice(0, 6)) {
    const capTone =
      cap.status === "ready" ? "role-emerald" : cap.status === "needs_config" ? "prio-urgent" : "prio-high";
    const capState =
      cap.status === "ready" ? "OK" : cap.status === "needs_config" ? cap.reason || "Setup" : "Check";
    rdCapsWrap.appendChild(
      el("span", {
        className: "tiny mono badge " + capTone,
        title: cap.checkedAt ? cap.detail + " (" + cap.checkedAt + ")" : cap.detail,
        text: cap.label + ": " + capState,
      }),
    );
  }
  rail.appendChild(
    el("div", { className: "stack-sm", id: "overview-readiness-card" }, [
      el("div", { className: "row-between" }, [
        el("strong", { text: "Capability Readiness" }),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-xs",
            disabled: state.readinessLoading,
            onClick: async () => {
              state.readinessLoading = true;
              renderOverview();
              try {
                const res = await api("GET", "/api/readiness?refresh=1");
                state.readiness = res && res.readiness ? res.readiness : res;
              } catch (err) {
                showToast(err.message);
              } finally {
                state.readinessLoading = false;
                renderOverview();
              }
            },
          },
          [el("span", { text: state.readinessLoading ? "Checking..." : "Re-check" })],
        ),
      ]),
      el("div", { className: "tiny mono muted", text: rdSummaryText }),
      rdHostCaps.length > 0 ? rdCapsWrap : null,
      Array.isArray(rd?.tools) && rd.tools.length > 0
        ? el("div", { className: "stack-sm", id: "overview-tool-readiness" }, [
            el("div", { className: "tiny mono muted", text: "Tool readiness" }),
            ...rd.tools.slice(0, 8).map((tool) =>
              el("div", {
                className: "tiny mono",
                title: tool.detail,
                text:
                  tool.name +
                  ": " +
                  tool.status +
                  " · " +
                  tool.impact +
                  " · " +
                  tool.cost +
                  (tool.lastUsedAt ? " · last used " + String(tool.lastUsedAt).slice(0, 10) : " · never used"),
              }),
            ),
          ])
        : null,
    ]),
  );

  const grid = el("div", { className: "overview-grid" + (state.inspectorCollapsed ? " inspector-collapsed" : "") }, [
    mainCol,
    state.inspectorCollapsed ? null : rail,
  ]);
  panel.appendChild(grid);

  if (state.briefConfigOpen) {
    panel.appendChild(buildScheduleDrawer());
  }
}

function buildMessageAttachmentsNode(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;
  const wrap = el("div", { className: "msg-attachments" });
  for (const att of attachments) {
    const name = att.fileName || att.name || "attachment";
    const filePath = att.filePath || att.path || "";
    wrap.appendChild(
      el("button", {
        type: "button",
        className: "att-chip",
        text: "File: " + name,
        onClick: () => {
          if (filePath) void downloadMediaFile(filePath, name);
        },
      }),
    );
  }
  return wrap;
}

function composerDraft(drafts, key) {
  if (!drafts.has(key)) drafts.set(key, { text: "", attachments: [], reply: null, pending: false });
  return drafts.get(key);
}

function chatDraft() {
  return composerDraft(state.chatDrafts, JSON.stringify([state.selectedAgentId, state.selectedThreadId]));
}

function acknowledgeDraft(draft, submitted) {
  if (draft.text === submitted.text) draft.text = "";
  if (draft.reply === submitted.reply) draft.reply = null;
  draft.attachments = draft.attachments.filter((item) => !submitted.attachments.includes(item));
}

async function sendChatText(content, attachmentPaths = [], onAccepted) {
  if (!state.selectedAgentId) return;
  const trimmed = String(content || "").trim();
  if (!trimmed && attachmentPaths.length === 0) return;
  const agentId = state.selectedAgentId;
  const threadId = state.selectedThreadId;
  const draft = chatDraft();
  if (draft.pending) return;
  draft.pending = true;
  renderChatToolbarStatus();
  try {
    const res = await api("POST", "/api/agents/" + encodeURIComponent(agentId) + "/messages", {
      threadId: threadId || undefined,
      prompt: trimmed || "Attached files.",
      ...(attachmentPaths.length > 0 ? { attachmentPaths } : {}),
    });
    onAccepted?.();
    if (agentId !== state.selectedAgentId || threadId !== state.selectedThreadId) return;
    const resolvedThreadId = res.thread?.id || res.userMessage?.threadId || state.selectedThreadId;
    const isNewThread = resolvedThreadId && resolvedThreadId !== state.selectedThreadId;
    if (resolvedThreadId) {
      if (isNewThread) resetMemoryCorrection();
      state.selectedThreadId = resolvedThreadId;
    }
    if (isNewThread) {
      const tRes = await api("GET", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/threads").catch(() => ({
        threads: state.threads,
      }));
      if (state.selectedAgentId !== agentId || state.selectedThreadId !== resolvedThreadId) return;
      state.threads = Array.isArray(tRes.threads) ? tRes.threads : state.threads;
      renderChat();
    }
    if (state.selectedThreadId) {
      await loadThreadMessages(state.selectedThreadId, true);
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    draft.pending = false;
    renderChatToolbarStatus();
  }
}

function renderChatToolbarStatus() {
  const pill = $("chat-stream-pill");
  const stopBtn = $("chat-stop-btn");
  const activeDrafts = state.selectedThreadId ? state.streamingByThread[state.selectedThreadId] : null;
  const isStreaming = Boolean(chatDraft().pending || (activeDrafts && Object.keys(activeDrafts).length > 0));
  if (pill) {
    pill.textContent = isStreaming ? "Streaming..." : "Ready";
    pill.className = "pill " + (isStreaming ? "pill-warn" : "pill-muted");
  }
  if (stopBtn) {
    stopBtn.classList.toggle("hidden", !isStreaming);
  }
}

function buildToolCallPills(msg) {
  const calls = Array.isArray(msg?.toolCalls)
    ? msg.toolCalls
    : Array.isArray(msg?.metadata?.toolCalls)
      ? msg.metadata.toolCalls
      : [];
  if (calls.length === 0) return null;
  const wrap = el("div", { className: "stack-sm" });
  for (const tc of calls.slice(0, 6)) {
    const label = String(tc.name || tc.toolName || "tool");
    const target = tc.summary || tc.path || tc.command || "";
    const ms = tc.durationMs ? String(tc.durationMs) + "ms" : "";
    const det = el("details", { className: "tool-pill" }, [
      el("summary", {}, [
        el("span", { className: "row-gap" }, [
          svgIcon(tc.error ? "x" : "check", 13, tc.error ? "ico prio-urgent" : "ico role-emerald"),
          el("span", { text: label + (target ? " · " + target : "") }),
        ]),
        el("span", { className: "row-gap" }, [
          ms ? el("span", { className: "tertiary", text: ms }) : null,
          svgIcon("chevronDown", 13),
        ]),
      ]),
      el("div", {
        className: "tool-pill-body",
        text: typeof tc.output === "string" ? tc.output.slice(0, 1200) : JSON.stringify(tc.input ?? tc, null, 2),
      }),
    ]);
    wrap.appendChild(det);
  }
  return wrap;
}

function renderChatMessagesOnly() {
  const msgBox = $("chat-messages-box");
  if (!msgBox) {
    renderChat();
    return;
  }
  const nearBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 120;
  msgBox.textContent = "";

  const activeAgent = state.agents.find((a) => a.id === state.selectedAgentId) || null;
  if (!state.selectedAgentId) {
    msgBox.appendChild(
      el("div", { className: "empty-state-card" }, [
        el("span", { className: "empty-icon-capsule" }, [svgIcon("chat", 20)]),
        el("div", { className: "fw-600", text: "Select an agent to start chatting" }),
        el("div", { className: "tiny muted", text: "Choose any live agent from the rail to inspect threads or send a prompt." }),
      ]),
    );
    renderChatToolbarStatus();
    return;
  }

  if (state.messages.length === 0) {
    msgBox.appendChild(
      el("div", { className: "empty-state-card" }, [
        agentRoleAvatar(activeAgent || "Agent", 28),
        el("div", { className: "fw-600", text: "Start a conversation with " + (activeAgent?.name || "this agent") }),
        el("div", { className: "tiny muted", text: "Messages stream live over WebSocket with Markdown, code blocks, and A2UI action cards." }),
      ]),
    );
  }

  const handleUiAction = async (payload) => {
    await sendChatText("UI Action (" + payload.actionId + "): " + JSON.stringify(payload.values));
  };

  for (const msg of state.messages) {
    if (state.streamingByThread[msg.threadId]?.[msg.id]) continue;
    const isUser = msg.role === "user";
    const head = el("div", { className: "msg-head" }, [
      el("div", { className: "msg-author" }, [
        isUser ? svgIcon("user", 14) : agentRoleAvatar(activeAgent || "Assistant", 22),
        el("span", { text: isUser ? "You" : activeAgent?.name || "Assistant" }),
        !isUser && activeAgent?.model ? el("span", { className: "msg-model-chip", text: activeAgent.model }) : null,
      ]),
      el("span", { className: "tiny mono tertiary", text: new Date(msg.createdAt).toLocaleTimeString() }),
    ]);

    const bubble = el("div", { className: "msg" + (isUser ? " user" : "") }, [head]);
    const toolPills = !isUser ? buildToolCallPills(msg) : null;
    if (toolPills) bubble.appendChild(toolPills);
    bubble.appendChild(renderRichContent(msg.content || "", handleUiAction));

    const attNode = buildMessageAttachmentsNode(msg.attachments);
    if (attNode) bubble.appendChild(attNode);

    if (!isUser && msg.content) {
      const tokens = msg.usage?.totalTokens || msg.tokensUsed || null;
      const cost = typeof msg.costUsd === "number" ? "$" + msg.costUsd.toFixed(4) : null;
      const metaText = [tokens ? tokens + " tokens" : null, cost].filter(Boolean).join(" · ");
      bubble.appendChild(
        el("div", { className: "msg-footer" }, [
          el("span", { text: metaText || "Response complete" }),
          el(
            "button",
            {
              type: "button",
              className: "btn btn-ghost btn-xs",
              onClick: async () => {
                try {
                  await navigator.clipboard.writeText(msg.content || "");
                  showToast("Response copied.");
                } catch {
                  showToast("Clipboard unavailable.");
                }
              },
            },
            [svgIcon("copy", 12), el("span", { text: "Copy" })],
          ),
        ]),
      );
    }
    msgBox.appendChild(bubble);
  }

  const threadDrafts = state.selectedThreadId ? state.streamingByThread[state.selectedThreadId] || {} : {};
  for (const draft of Object.values(threadDrafts)) {
    if (!draft) continue;
    msgBox.appendChild(
      el("div", { className: "msg" }, [
        el("div", { className: "msg-head" }, [
          el("div", { className: "msg-author" }, [
            agentRoleAvatar(activeAgent || "Assistant", 22),
            el("span", { text: activeAgent?.name || "Assistant" }),
            el("span", { className: "pill pill-accent tiny", text: "Streaming" }),
          ]),
        ]),
        renderRichContent(draft, handleUiAction),
      ]),
    );
  }

  renderChatToolbarStatus();
  if (nearBottom) {
    msgBox.scrollTop = msgBox.scrollHeight;
  }
}

function renderStagedAttachmentsStrip() {
  const draft = chatDraft();
  const strip = $("chat-staged-strip");
  if (!strip) return;
  strip.textContent = "";
  strip.classList.toggle("hidden", draft.attachments.length === 0);
  for (const att of draft.attachments) {
    strip.appendChild(
      el(
        "button",
        {
          type: "button",
          className: "att-chip",
          onClick: () => {
            draft.attachments = draft.attachments.filter((item) => item.filePath !== att.filePath);
            renderStagedAttachmentsStrip();
          },
        },
        [svgIcon("paperclip", 12), el("span", { text: att.fileName + " ×" })],
      ),
    );
  }
}

function resetMemoryCorrection() {
  state.memoryCorrectionGeneration++;
  state.memoryCorrectionOpen = false;
  state.memoryCorrectionDraft = "";
  state.memoryCorrectionMode = "project-only";
  state.memoryCorrectionPreview = null;
  $("memory-correction-drawer-root")?.remove();
}

function renderMemoryCorrectionDrawer() {
  const closeDrawer = () => {
    resetMemoryCorrection();
    renderChat();
  };
  const activeAgent = state.agents.find((a) => a.id === state.selectedAgentId) || null;
  const contentInput = el("textarea", {
    className: "input",
    rows: 3,
    value: state.memoryCorrectionDraft || "",
    placeholder: "Enter corrected durable fact (e.g. Release day is Thursday)...",
    onInput: (ev) => {
      state.memoryCorrectionGeneration++;
      if (previewNode) previewNode.hidden = true;
      applyButton.disabled = true;
      state.memoryCorrectionDraft = ev.target.value;
      state.memoryCorrectionPreview = null;
    },
  });
  const modes = [
    { id: "project-only", label: "This Scope" },
    { id: "global-preference", label: "Global Preference" },
  ];
  const modeButtons = modes.map((m) =>
    el("button", {
      type: "button",
      className: "tab-btn" + (state.memoryCorrectionMode === m.id ? " active" : ""),
      text: m.label,
      onClick: () => {
        state.memoryCorrectionGeneration++;
        state.memoryCorrectionPreview = null;
        state.memoryCorrectionMode = m.id;
        renderChat();
      },
    }),
  );

  const previewNode = state.memoryCorrectionPreview
    ? el("div", { className: "toggle-card" }, [
        el("div", {}, [
          el("div", {
            className: "fw-600",
            text: state.memoryCorrectionPreview.hasImpact
              ? "Impact: " +
                state.memoryCorrectionPreview.affectedMemories.length +
                " conflicting memory item(s), " +
                state.memoryCorrectionPreview.readerAgentIds.length +
                " reader agent(s), " +
                state.memoryCorrectionPreview.potentiallyAffectedRoutines.length +
                " routine(s)"
              : "No conflicting memories or routines detected in this scope.",
          }),
          el("div", { className: "tiny muted", text: state.memoryCorrectionPreview.targetScope === "shared-global"
            ? "Visible to all agents."
            : "Direct shares retained: " + state.memoryCorrectionPreview.retainedAgentIds.length + " agents, " + state.memoryCorrectionPreview.retainedChannelIds.length + " channels. Removed: " + state.memoryCorrectionPreview.removedAgentIds.length + " agents, " + state.memoryCorrectionPreview.removedChannelIds.length + " channels." }),
          state.memoryCorrectionPreview.potentiallyAffectedRoutines.length > 0
            ? el("div", {
                className: "tiny muted",
                text:
                  "Affected routines (not auto-rescheduled): " +
                  state.memoryCorrectionPreview.potentiallyAffectedRoutines.map((r) => r.name).join(", "),
              })
            : el("div", {
                className: "tiny muted",
                text: "All conflicting memories in the selected scope are superseded atomically.",
              }),
        ]),
      ])
    : null;

  const applyButton = el("button", {
    type: "submit", className: "btn btn-primary btn-sm", text: "Apply Correction",
    disabled: !state.memoryCorrectionPreview?.revision,
  });
  const correctionInput = () => ({
    agentId: state.selectedAgentId,
    newContent: state.memoryCorrectionDraft.trim(),
    mode: state.memoryCorrectionMode,
    scope: "private",
    threadId: state.selectedThreadId || null,
  });
  const form = el(
    "form",
    {
      className: "schedule-drawer",
      role: "dialog",
      onSubmit: async (ev) => {
        ev.preventDefault();
        const expectedRevision = state.memoryCorrectionPreview?.revision;
        if (!expectedRevision || applyButton.disabled || !state.selectedAgentId) return;
        const generation = ++state.memoryCorrectionGeneration;
        state.memoryCorrectionPreview = null;
        applyButton.disabled = true;
        try {
          const res = await api("POST", "/api/memories/correction-apply", { ...correctionInput(), expectedRevision });
          if (generation !== state.memoryCorrectionGeneration) return;
          if (!res.result?.applied) throw new Error("Correction was not applied. Preview again.");
          closeDrawer();
          showToast("Memory correction applied (" + res.result.supersededMemoryIds.length + " superseded).");
        } catch (err) {
          if (generation !== state.memoryCorrectionGeneration) return;
          renderChat();
          showToast(err.message);
        }
      },
    },
    [
      el("div", { className: "drawer-head" }, [
        el("div", { className: "row-gap" }, [
          el("span", { className: "agent-avatar role-indigo" }, [svgIcon("shield", 15)]),
          el("div", {}, [
            el("div", { className: "fw-600", text: "Memory Correction Impact" }),
            el("div", {
              className: "tiny mono muted",
              text: activeAgent ? activeAgent.name : "Select an agent",
            }),
          ]),
        ]),
        el(
          "button",
          { type: "button", className: "btn btn-icon btn-secondary", onClick: closeDrawer },
          [svgIcon("x", 14)],
        ),
      ]),
      el("div", { className: "drawer-body" }, [
        el("label", { className: "field" }, [
          el("span", { className: "eyebrow", text: "Corrected Fact or Preference" }),
          contentInput,
        ]),
        el("div", { className: "field" }, [
          el("span", { className: "eyebrow", text: "Scope Mode" }),
          el("div", { className: "tab-strip" }, modeButtons),
        ]),
        previewNode,
      ]),
      el("div", { className: "drawer-foot" }, [
        el("button", {
          type: "button",
          className: "btn btn-secondary btn-sm",
          text: "Preview Impact",
          disabled: !state.selectedAgentId,
          onClick: async () => {
            const text = (state.memoryCorrectionDraft || "").trim();
            if (!text || !state.selectedAgentId) {
              showToast("Enter corrected memory text first.");
              return;
            }
            const generation = ++state.memoryCorrectionGeneration;
            state.memoryCorrectionPreview = null;
            applyButton.disabled = true;
            try {
              const res = await api("POST", "/api/memories/correction-preview", correctionInput());
              if (generation !== state.memoryCorrectionGeneration) return;
              if (!res.preview?.revision) throw new Error("Update the host to preview this correction.");
              state.memoryCorrectionPreview = res.preview;
              renderChat();
            } catch (err) {
              if (generation === state.memoryCorrectionGeneration) {
                renderChat();
                showToast(err.message);
              }
            }
          },
        }),
        applyButton,
      ]),
    ],
  );
  const backdrop = el("div", { className: "drawer-backdrop", onClick: closeDrawer });
  return el("div", { id: "memory-correction-drawer-root" }, [backdrop, form]);
}

function renderChat() {
  const panel = $("panel-chat");
  const prevInput = $("chat-composer-input");
  const draft = chatDraft();
  const hadFocus = prevInput && document.activeElement === prevInput;

  panel.textContent = "";
  const agentsBanner = buildSyncBanner("agents-sync-banner", "agents & channels", state.agentsSync, loadAgentsAndChannels);
  if (agentsBanner) panel.appendChild(agentsBanner);
  const onlineCount = state.agents.filter((a) => a.status === "running").length;
  const left = el("div", { className: "list-col" }, [
    el("div", { className: "rail-head" }, [
      el("span", { className: "eyebrow", text: "Live Agents" }),
      el("span", { className: "tiny mono role-emerald", text: onlineCount + " online" }),
    ]),
  ]);
  if (state.agents.length === 0) {
    left.appendChild(el("div", { className: "empty-state-inline", text: "No agents configured yet." }));
  }
  for (const ag of state.agents) {
    const isRunning = !state.estopEngaged && ag.status === "running";
    left.appendChild(
      el(
        "button",
        {
          type: "button",
          className: "list-btn" + (ag.id === state.selectedAgentId ? " active" : ""),
          onClick: () => void selectAgent(ag.id),
        },
        [
          el("div", { className: "agent-list-row" }, [
            el("span", { className: "fleet-avatar-wrap" }, [
              agentRoleAvatar(ag, 28),
              el("span", { className: "fleet-live-dot " + (state.estopEngaged ? "halted" : isRunning ? "running" : "") }),
            ]),
            el("div", { className: "min-w-0" }, [
              el("div", { className: "fw-600 truncate", text: ag.name }),
              el("div", { className: "muted tiny mono truncate", text: ag.model || "default" }),
            ]),
          ]),
        ],
      ),
    );
  }

  // Thread toolbar
  const threadSel = el(
    "select",
    {
      className: "input input-sm",
      disabled: !state.selectedAgentId || state.threads.length === 0,
      onChange: (ev) => {
        resetMemoryCorrection();
        state.selectedThreadId = ev.target.value || null;
        state.messages = [];
        renderChat();
        state.confirmDeleteThreadId = null;
        void loadThreadMessages(state.selectedThreadId, true);
      },
    },
    state.threads.length > 0
      ? state.threads.map((th) => {
          const opt = el("option", { value: th.id, text: th.title || "Untitled Thread" });
          if (th.id === state.selectedThreadId) opt.selected = true;
          return opt;
        })
      : [el("option", { value: "", text: "New Thread (auto)" })],
  );

  const confirmingDel = state.selectedThreadId && state.confirmDeleteThreadId === state.selectedThreadId;
  const toolbar = el("div", { className: "chat-toolbar" }, [
    el("div", { className: "row-gap" }, [
      threadSel,
      el("button", {
        type: "button",
        className: "btn btn-secondary btn-sm",
        text: "+ New Thread",
        disabled: !state.selectedAgentId,
        onClick: async () => {
          const agentId = state.selectedAgentId;
          if (!agentId) return;
          try {
            const res = await api("POST", "/api/agents/" + encodeURIComponent(agentId) + "/threads", {
              title: "Web Thread " + new Date().toLocaleTimeString(),
            });
            if (res.thread && state.selectedAgentId === agentId) {
              state.threads = [res.thread, ...state.threads];
              resetMemoryCorrection();
              state.selectedThreadId = res.thread.id;
              state.messages = [];
              state.confirmDeleteThreadId = null;
              renderChat();
            }
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
      state.selectedThreadId
        ? el(
            "button",
            {
              type: "button",
              className: "btn btn-danger btn-sm",
              onClick: async () => {
                if (!confirmingDel) {
                  state.confirmDeleteThreadId = state.selectedThreadId;
                  renderChat();
                  return;
                }
                try {
                  const key = JSON.stringify([state.selectedAgentId, state.selectedThreadId]);
                  await api("DELETE", "/api/threads/" + encodeURIComponent(state.selectedThreadId));
                  state.chatDrafts.delete(key);
                  if (key !== JSON.stringify([state.selectedAgentId, state.selectedThreadId])) return;
                  state.confirmDeleteThreadId = null;
                  showToast("Thread deleted.");
                  await selectAgent(state.selectedAgentId);
                } catch (err) {
                  showToast(err.message);
                }
              },
            },
            [svgIcon("trash", 13), el("span", { text: confirmingDel ? "Confirm Delete" : "Delete" })],
          )
        : null,
    ]),
    el("div", { className: "row-gap" }, [
      el("button", {
        type: "button",
        className: "btn btn-secondary btn-sm",
        text: "Memory Impact",
        disabled: !state.selectedAgentId,
        onClick: () => {
          if (state.memoryCorrectionOpen) resetMemoryCorrection();
          else state.memoryCorrectionOpen = true;
          renderChat();
        },
      }),
      el("span", { id: "chat-stream-pill", className: "pill pill-muted", text: "Ready" }),
      el(
        "button",
        {
          id: "chat-stop-btn",
          type: "button",
          className: "btn btn-danger btn-sm hidden",
          onClick: async () => {
            if (!state.selectedAgentId) return;
            try {
              const agentId = state.selectedAgentId;
              const threadId = state.selectedThreadId;
              await api("POST", "/api/agents/" + encodeURIComponent(agentId) + "/abort", {});
              if (threadId) delete state.streamingByThread[threadId];
              if (agentId !== state.selectedAgentId || threadId !== state.selectedThreadId) return;
              showToast("Aborted agent run.");
              renderChatMessagesOnly();
            } catch (err) {
              showToast(err.message);
            }
          },
        },
        [svgIcon("pause", 12), el("span", { text: "Stop" })],
      ),
    ]),
  ]);

  const msgBox = el("div", { id: "chat-messages-box", className: "chat-messages" });

  const fileInput = el("input", {
    type: "file",
    className: "hidden",
    onChange: async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = "";
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) {
        showToast("File too large (max 8 MB).");
        return;
      }
      try {
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const str = String(reader.result || "");
            const idx = str.indexOf(",");
            resolve(idx >= 0 ? str.slice(idx + 1) : str);
          };
          reader.onerror = () => reject(new Error("Failed to read file."));
          reader.readAsDataURL(file);
        });
        const res = await api("POST", "/api/attachments/stage", {
          fileName: file.name,
          content: base64,
          isText: false,
        });
        const stagedPath = res.attachment?.path || res.attachment?.filePath || "";
        const stagedName = res.attachment?.name || res.attachment?.fileName || file.name;
        if (stagedPath) {
          draft.attachments.push({
            fileName: stagedName,
            filePath: stagedPath,
          });
          renderStagedAttachmentsStrip();
          showToast("Attached " + file.name);
        } else {
          showToast("Attachment upload did not return a file path.");
        }
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  const activeAgent = state.agents.find((a) => a.id === state.selectedAgentId);
  const input = el("input", {
    id: "chat-composer-input",
    type: "text",
    className: "input",
    value: draft.text,
    onInput: (ev) => { draft.text = ev.target.value; },
    placeholder: activeAgent ? "Send a message to " + activeAgent.name + "..." : "Select an agent first",
  });

  const sendForm = el(
    "form",
    {
      className: "chat-composer",
      onSubmit: async (ev) => {
        ev.preventDefault();
        const content = input.value.trim();
        if ((!content && !draft.attachments.length) || !state.selectedAgentId || draft.pending || chatDraft() !== draft) return;
        const submitted = { ...draft, attachments: draft.attachments.slice() };
        await sendChatText(content, submitted.attachments.map((item) => item.filePath), () => {
          acknowledgeDraft(draft, submitted);
          if (chatDraft() === draft) renderChat();
        });
      },
    },
    [
      fileInput,
      el(
        "button",
        {
          type: "button",
          className: "btn btn-secondary btn-sm",
          disabled: !state.selectedAgentId,
          onClick: () => fileInput.click(),
        },
        [svgIcon("paperclip", 14), el("span", { text: "Attach" })],
      ),
      input,
      el(
        "button",
        { type: "submit", className: "btn btn-primary btn-sm" },
        [el("span", { text: "Send" }), svgIcon("send", 13)],
      ),
    ],
  );

  const composerWrap = el("div", { className: "composer-wrap" }, [
    el("div", { id: "chat-staged-strip", className: "staged-strip hidden" }),
    sendForm,
  ]);

  const right = el("div", { className: "chat-shell" }, [toolbar, msgBox, composerWrap]);
  panel.appendChild(el("div", { className: "split-grid" }, [left, right]));
  if (state.memoryCorrectionOpen) {
    panel.appendChild(renderMemoryCorrectionDrawer());
  }
  renderStagedAttachmentsStrip();
  renderChatMessagesOnly();
  if (hadFocus) input.focus();
}

async function extendChannelHistory(targetId) {
  const id = state.selectedChannelId;
  const token = ++state.channelJump;
  let anchor = state.channelMessages[0]?.id;
  const pages = [];
  const seen = new Set();
  let more = false;
  while (anchor && !seen.has(anchor)) {
    seen.add(anchor);
    const win = await api("GET", "/api/channels/" + encodeURIComponent(id) +
      "/messages/window?around=" + encodeURIComponent(anchor) + "&before=100&after=0");
    if (id !== state.selectedChannelId || token !== state.channelJump) return;
    const page = win.messages || [];
    if (page.at(-1)?.id !== anchor) throw new Error("Channel history changed. Refresh the channel.");
    page.pop();
    more = page.length === 100;
    pages.push(page);
    if (!targetId || page.some(row => row.id === targetId)) break;
    if (!more) throw new Error("The message is no longer available.");
    anchor = page[0].id;
  }
  const combined = [...pages.reverse().flat(), ...state.channelMessages];
  state.channelMessages = Array.from(new Map(combined.map(row => [row.id,row])).values());
  state.channelHasEarlier = more;
  renderChannelMessagesOnly();
  const target = $("web-ch-msg-" + (targetId || anchor));
  if (target) target.scrollIntoView({block:targetId ? "center" : "start"});
}

function renderChannelMessagesOnly() {
  const msgBox = $("channel-messages-box");
  if (!msgBox) {
    renderChannels();
    return;
  }
  const nearBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 120;
  msgBox.textContent = "";

  const handleUiAction = async (payload) => {
    if (!state.selectedChannelId) return;
    try {
      await api("POST", "/api/channels/" + encodeURIComponent(state.selectedChannelId) + "/messages", {
        content: "UI Action (" + payload.actionId + "): " + JSON.stringify(payload.values),
      });
      await loadChannelMessages(state.selectedChannelId, true);
    } catch (err) {
      showToast(err.message);
    }
  };

  const activeCh = state.channels.find((c) => c.id === state.selectedChannelId) || null;
  if (activeCh?.compactedSummary) {
    msgBox.appendChild(
      el("div", { className: "channel-quote-box" }, [
        el("div", { className: "fw-600", text: "Compacted Earlier Context" }),
        el("div", { className: "tiny muted", text: activeCh.compactedSummary.slice(0, 320) }),
      ]),
    );
  }

  if (state.channelHasEarlier && state.channelMessages.length) {
    msgBox.appendChild(el("button", {type:"button", className:"btn btn-sm", text:"Load earlier messages",
      onClick:()=>void extendChannelHistory().catch(err=>showToast(err.message))}));
  }
  const msgById = new Map(state.channelMessages.map((m) => [m.id, m]));
  const streamingEntries = Object.entries(state.channelStreamingByChannel[state.selectedChannelId] || {});

  if (state.channelMessages.length === 0 && streamingEntries.length === 0) {
    msgBox.appendChild(
      el("div", { className: "empty-state-card" }, [
        el("span", { className: "empty-icon-capsule" }, [svgIcon("hash", 20)]),
        el("div", { className: "fw-600", text: "No messages in this channel yet" }),
        el("div", {
          className: "tiny muted",
          text: "Mention @AgentName or @all to coordinate multi-agent tasks.",
        }),
      ]),
    );
  }

  for (const msg of state.channelMessages) {
    const isUser = msg.senderType === "user";
    const isAgent = msg.senderType === "agent";
    const isLead = Boolean(activeCh && activeCh.ownerAgentId && msg.senderId === activeCh.ownerAgentId);
    const head = el("div", { className: "msg-head" }, [
      el("div", { className: "msg-author" }, [
        isUser ? svgIcon("user", 14) : agentRoleAvatar(msg.senderName || "Agent", 22),
        el("span", { text: msg.senderName || (isUser ? "Owner" : "Agent") }),
        isUser ? el("span", { className: "msg-model-chip", text: "Owner" }) : null,
        isLead ? el("span", { className: "pill tiny pill-ok", text: "Lead" }) : null,
        msg.pinned ? el("span", { className: "pill tiny pill-warn", text: "Pinned" }) : null,
        msg.editedAt ? el("span", { className: "tiny muted", text: "(edited)" }) : null,
      ]),
      el("span", { className: "tiny mono tertiary", text: new Date(msg.createdAt).toLocaleTimeString() }),
    ]);

    const parts = [head];
    const quotedParent = msg.replyToId ? msgById.get(msg.replyToId) : null;
    if (quotedParent) {
      parts.push(
        el("div", { className: "channel-quote-box" }, [
          el("strong", { text: quotedParent.senderName + ": " }),
          el("span", { text: (quotedParent.content || "").replace(/\\s+/g, " ").slice(0, 140) }),
        ]),
      );
    }
    parts.push(renderRichContent(msg.content || "", handleUiAction));

    const attNode = buildMessageAttachmentsNode(msg.attachments);
    if (attNode) parts.push(attNode);

    const reactions = Object.entries(msg.reactions || {}).filter(([, users]) => Array.isArray(users) && users.length > 0);
    const actionNodes = [];
    for (const [emoji, users] of reactions) {
      actionNodes.push(
        el("button", {
          type: "button",
          className: "channel-action-chip active",
          text: emoji + " " + users.length,
          onClick: async () => {
            try {
              await api("POST", "/api/channel-messages/" + encodeURIComponent(msg.id) + "/react", {
                emoji,
                actor: "user",
              });
            } catch (err) {
              showToast(err.message);
            }
          },
        }),
      );
    }
    for (const quickEmoji of ["👍", "🚀", "✅"]) {
      actionNodes.push(
        el("button", {
          type: "button",
          className: "channel-action-chip",
          text: quickEmoji,
          onClick: async () => {
            try {
              await api("POST", "/api/channel-messages/" + encodeURIComponent(msg.id) + "/react", {
                emoji: quickEmoji,
                actor: "user",
              });
            } catch (err) {
              showToast(err.message);
            }
          },
        }),
      );
    }
    actionNodes.push(
      el("button", {
        type: "button",
        className: "channel-action-chip" + (msg.pinned ? " active" : ""),
        text: msg.pinned ? "Unpin" : "Pin",
        onClick: async () => {
          try {
            await api("POST", "/api/channel-messages/" + encodeURIComponent(msg.id) + "/pin");
            if (state.channelPinnedOpen && state.selectedChannelId) {
              await loadChannelPinnedMessages(state.selectedChannelId);
            }
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    );
    actionNodes.push(
      el("button", {
        type: "button",
        className: "channel-action-chip",
        text: "Quote",
        onClick: () => {
          composerDraft(state.channelDrafts, msg.channelId).reply = {
            id: msg.id,
            senderName: msg.senderName || "User",
            content: (msg.content || "").replace(/\\s+/g, " ").slice(0, 140),
          };
          renderChannels();
        },
      }),
    );
    if (isAgent) {
      actionNodes.push(
        el("button", {
          type: "button",
          className: "channel-action-chip",
          text: "Regenerate",
          onClick: async () => {
            try {
              await api("POST", "/api/channel-messages/" + encodeURIComponent(msg.id) + "/regenerate");
              showToast("Regenerating reply...");
            } catch (err) {
              showToast(err.message);
            }
          },
        }),
      );
    }
    actionNodes.push(
      el("button", {
        type: "button",
        className: "channel-action-chip",
        text: "Delete",
        onClick: async () => {
          try {
            await api("DELETE", "/api/channel-messages/" + encodeURIComponent(msg.id));
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    );
    parts.push(el("div", { className: "channel-msg-actions" }, actionNodes));

    const bubble = el("div", { id: "web-ch-msg-" + msg.id, className: "msg" + (isUser ? " user" : "") }, parts);
    msgBox.appendChild(bubble);
  }

  for (const [, draft] of streamingEntries) {
    if (!draft.text || !draft.text.trim()) continue;
    const head = el("div", { className: "msg-head" }, [
      el("div", { className: "msg-author" }, [
        agentRoleAvatar(draft.agentName || "Agent", 22),
        el("span", { text: draft.agentName || "Agent" }),
        el("span", { className: "pill tiny pill-ok", text: "Streaming..." }),
      ]),
    ]);
    msgBox.appendChild(el("div", { className: "msg" }, [head, renderRichContent(draft.text, handleUiAction)]));
  }

  if (nearBottom) {
    msgBox.scrollTop = msgBox.scrollHeight;
  }
}

async function loadChannelPinnedMessages(channelId) {
  if (!channelId) return;
  try {
    const res = await api("GET", "/api/channels/" + encodeURIComponent(channelId) + "/pinned");
    if (channelId !== state.selectedChannelId) return;
    state.channelPinnedMessages = requireArrayField(res, "messages", "pinned messages");
    if (state.activeNav === "channels") renderChannels();
  } catch {}
}

async function runWebChannelSearch(channelId, query) {
  state.channelSearchQuery = query;
  if (!channelId || !query.trim()) {
    state.channelSearchHits = [];
    renderChannels();
    return;
  }
  try {
    const res = await api(
      "GET",
      "/api/channels/" + encodeURIComponent(channelId) + "/messages/search?q=" + encodeURIComponent(query.trim()),
    );
    if (channelId !== state.selectedChannelId || query !== state.channelSearchQuery) return;
    state.channelSearchHits = requireArrayField(res, "hits", "channel search");
    renderChannels();
  } catch (err) {
    showToast(err.message);
  }
}

function renderChannelEditorPanel(activeCh) {
  const isCreate = state.channelEditorMode === "create";
  const nameInput = el("input", {
    type: "text",
    className: "input input-sm",
    value: isCreate ? "" : activeCh?.name || "",
    placeholder: "Channel name (e.g. engineering)",
  });
  const topicInput = el("input", {
    type: "text",
    className: "input input-sm",
    value: isCreate ? "" : activeCh?.topic || "",
    placeholder: "Topic / purpose",
  });
  const routingSel = el("select", { className: "input input-sm" }, [
    el("option", { value: "lead", text: "Routing: Lead-First (Default)" }),
    el("option", { value: "broadcast", text: "Routing: Broadcast (@all parallel)" }),
    el("option", { value: "round-table", text: "Routing: Round-Table (Sequential)" }),
  ]);
  routingSel.value = isCreate ? "lead" : activeCh?.routingMode || "lead";

  const leadSel = el("select", { className: "input input-sm" }, [
    el("option", { value: "", text: "Channel Lead: Auto (First Member)" }),
    ...state.agents.map((ag) => el("option", { value: ag.id, text: "Lead: " + ag.name })),
  ]);
  leadSel.value = isCreate ? state.agents[0]?.id || "" : activeCh?.ownerAgentId || "";

  const instructionsInput = el("input", {
    type: "text",
    className: "input input-sm",
    value: isCreate ? "" : activeCh?.instructions || "",
    placeholder: "Shared channel instructions (optional)",
  });

  const mirrorCheck = el("input", { type: "checkbox" });
  mirrorCheck.checked = Boolean(!isCreate && activeCh?.mirrorToBridge);

  const selectedMemberIds = new Set(
    isCreate
      ? state.agents.slice(0, 2).map((a) => a.id)
      : [
          ...(activeCh?.ownerAgentId ? [activeCh.ownerAgentId] : []),
          ...(activeCh?.memberAgentIds || []),
        ],
  );
  const memberChipsWrap = el("div", { className: "channel-member-checks" });
  const renderMemberChips = () => {
    memberChipsWrap.textContent = "";
    for (const ag of state.agents) {
      const active = selectedMemberIds.has(ag.id);
      memberChipsWrap.appendChild(
        el("button", {
          type: "button",
          className: "channel-member-chip" + (active ? " selected" : ""),
          text: (active ? "✓ " : "+ ") + ag.name,
          onClick: () => {
            if (selectedMemberIds.has(ag.id)) selectedMemberIds.delete(ag.id);
            else selectedMemberIds.add(ag.id);
            renderMemberChips();
          },
        }),
      );
    }
  };
  renderMemberChips();

  const actions = [
    el("button", {
      type: "button",
      className: "btn btn-primary btn-sm",
      text: isCreate ? "Create Channel" : "Save Changes",
      onClick: async () => {
        const cleanName = nameInput.value.trim();
        if (!cleanName) {
          showToast("Channel name is required.");
          return;
        }
        try {
          if (isCreate) {
            const res = await api("POST", "/api/channels", {
              name: cleanName,
              topic: topicInput.value.trim(),
              instructions: instructionsInput.value.trim(),
              ownerAgentId: leadSel.value || null,
              memberAgentIds: Array.from(selectedMemberIds),
              routingMode: routingSel.value,
              mirrorToBridge: mirrorCheck.checked,
            });
            state.channelEditorMode = null;
            if (res.channel?.id) {
              state.channels.unshift(res.channel);
              await selectChannel(res.channel.id);
            }
            showToast("Channel created.");
          } else if (activeCh) {
            await api("PATCH", "/api/channels/" + encodeURIComponent(activeCh.id), {
              name: cleanName,
              topic: topicInput.value.trim(),
              instructions: instructionsInput.value.trim(),
              ownerAgentId: leadSel.value || null,
              memberAgentIds: Array.from(selectedMemberIds),
              routingMode: routingSel.value,
              mirrorToBridge: mirrorCheck.checked,
            });
            state.channelEditorMode = null;
            await loadAgentsAndChannels();
            showToast("Channel updated.");
          }
        } catch (err) {
          showToast(err.message);
        }
      },
    }),
    el("button", {
      type: "button",
      className: "btn btn-sm",
      text: "Cancel",
      onClick: () => {
        state.channelEditorMode = null;
        renderChannels();
      },
    }),
  ];

  if (!isCreate && activeCh) {
    actions.push(
      el("button", {
        type: "button",
        className: "btn btn-sm",
        text: activeCh.status === "paused" ? "Resume" : "Pause",
        onClick: async () => {
          try {
            await api("PATCH", "/api/channels/" + encodeURIComponent(activeCh.id), {
              status: activeCh.status === "paused" ? "active" : "paused",
            });
            await loadAgentsAndChannels();
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
      el("button", {
        type: "button",
        className: "btn btn-sm",
        text: "Compact",
        onClick: async () => {
          try {
            await api("POST", "/api/channels/" + encodeURIComponent(activeCh.id) + "/compact");
            await loadChannelMessages(activeCh.id, true);
            showToast("Channel compacted.");
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
      el("button", {
        type: "button",
        className: "btn btn-sm",
        text: "Clear History",
        onClick: async () => {
          try {
            await api("POST", "/api/channels/" + encodeURIComponent(activeCh.id) + "/clear");
            if (activeCh.id !== state.selectedChannelId) return;
            state.channelMessages = [];
            renderChannels();
            showToast("Channel history cleared.");
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
      el("button", {
        type: "button",
        className: "btn btn-danger btn-sm",
        text: "Delete Channel",
        onClick: async () => {
          try {
            await api("DELETE", "/api/channels/" + encodeURIComponent(activeCh.id));
            state.channelEditorMode = null;
            await loadAgentsAndChannels();
            showToast("Channel deleted.");
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    );
  }

  return el("div", { className: "channel-editor-panel" }, [
    el("div", { className: "fw-600 tiny", text: isCreate ? "Create New Channel" : "Edit Channel Settings" }),
    el("div", { className: "channel-editor-grid" }, [nameInput, topicInput, routingSel, leadSel]),
    instructionsInput,
    el("label", { className: "row-gap tiny muted" }, [
      mirrorCheck,
      el("span", { text: "Mirror messages to connected Telegram/Discord/Slack/WhatsApp bridges" }),
    ]),
    memberChipsWrap,
    el("div", { className: "channel-toolbar-actions" }, actions),
  ]);
}

function renderChannels() {
  const panel = $("panel-channels");
  const prevInput = $("channel-composer-input");
  const channelId = state.selectedChannelId;
  const draft = composerDraft(state.channelDrafts, channelId);
  const hadFocus = prevInput && document.activeElement === prevInput;

  panel.textContent = "";
  const channelsBanner = buildSyncBanner("channels-sync-banner", "agents & channels", state.agentsSync, loadAgentsAndChannels);
  if (channelsBanner) panel.appendChild(channelsBanner);
  const left = el("div", { className: "list-col" }, [
    el("div", { className: "rail-head" }, [
      el("span", { className: "eyebrow", text: "Channels" }),
      el("button", {
        type: "button",
        className: "btn btn-sm",
        text: "+ New",
        onClick: () => {
          state.channelEditorMode = state.channelEditorMode === "create" ? null : "create";
          renderChannels();
        },
      }),
    ]),
  ]);
  if (state.channels.length === 0) {
    left.appendChild(el("div", { className: "empty-state-inline", text: "No collaboration channels yet." }));
  }
  for (const ch of state.channels) {
    const unread = ch.unreadCount || 0;
    left.appendChild(
      el(
        "button",
        {
          type: "button",
          className: "list-btn" + (ch.id === state.selectedChannelId ? " active" : ""),
          onClick: () => void selectChannel(ch.id),
        },
        [
          el("div", { className: "row-gap" }, [
            svgIcon("hash", 13, "ico muted"),
            el("span", { className: "fw-600 truncate", text: ch.name }),
            unread > 0 ? el("span", { className: "channel-unread-pill", text: String(unread) }) : null,
          ]),
          el("div", {
            className: "muted tiny truncate",
            text:
              (ch.routingMode && ch.routingMode !== "lead" ? "[" + ch.routingMode + "] " : "") +
              (ch.topic || ch.status || "Channel"),
          }),
        ],
      ),
    );
  }

  const activeCh = state.channels.find((c) => c.id === state.selectedChannelId) || null;
  const activeMemberIds = activeCh
    ? Array.from(
        new Set([...(activeCh.ownerAgentId ? [activeCh.ownerAgentId] : []), ...(activeCh.memberAgentIds || [])]),
      )
    : [];
  const activeMembers = state.agents.filter((ag) => activeMemberIds.includes(ag.id));
  const liveStatuses = Object.entries(state.channelStatusByChannel[state.selectedChannelId] || {});
  const runningAgentIds = new Set(liveStatuses.map(([, s]) => s.agentId));

  const header = el("div", { className: "channel-header" }, [
    el("div", { className: "row-gap min-w-0" }, [
      svgIcon("hash", 16),
      el("strong", { text: activeCh ? activeCh.name : "Select a channel" }),
      activeCh?.routingMode && activeCh.routingMode !== "lead"
        ? el("span", { className: "pill pill-muted tiny", text: activeCh.routingMode })
        : null,
      activeCh?.status && activeCh.status !== "active"
        ? el("span", { className: "pill pill-warn tiny", text: activeCh.status })
        : null,
      activeCh?.topic ? el("span", { className: "tiny muted truncate", text: activeCh.topic }) : null,
    ]),
    el("div", { className: "channel-toolbar-actions" }, [
      el(
        "div",
        { className: "participant-pills" },
        activeMembers.slice(0, 5).map((ag) => {
          const isRunning = runningAgentIds.has(ag.id);
          const isLead = activeCh && ag.id === activeCh.ownerAgentId;
          return el("span", { className: "pill pill-muted tiny" }, [
            el("span", {
              className:
                "status-dot " + (isRunning ? "status-dot-warn" : ag.status === "error" ? "status-dot-danger" : "status-dot-safe"),
            }),
            el("span", { text: ag.name + (isLead ? " ★" : "") }),
          ]);
        }),
      ),
      activeCh
        ? el("button", {
            type: "button",
            className: "btn btn-sm",
            text: "Pinned",
            onClick: () => {
              state.channelPinnedOpen = !state.channelPinnedOpen;
              if (state.channelPinnedOpen) {
                void loadChannelPinnedMessages(activeCh.id);
              } else {
                renderChannels();
              }
            },
          })
        : null,
      activeCh
        ? el("button", {
            type: "button",
            className: "btn btn-sm",
            text: "Search",
            onClick: () => {
              state.channelSearchOpen = !state.channelSearchOpen;
              if (!state.channelSearchOpen) {
                state.channelSearchQuery = "";
                state.channelSearchHits = [];
              }
              renderChannels();
            },
          })
        : null,
      activeCh
        ? el("button", {
            type: "button",
            className: "btn btn-sm",
            text: "Export .md",
            onClick: async () => {
              try {
                const exp = await api("GET", "/api/channels/" + encodeURIComponent(activeCh.id) + "/export");
                const blob = new Blob([exp.markdown || ""], { type: "text/markdown;charset=utf-8" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = exp.fileName || "channel.md";
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              } catch (err) {
                showToast(err.message);
              }
            },
          })
        : null,
      activeCh
        ? el("button", {
            type: "button",
            className: "btn btn-sm",
            text: "Settings",
            onClick: () => {
              state.channelEditorMode = state.channelEditorMode === "edit" ? null : "edit";
              renderChannels();
            },
          })
        : null,
      activeCh && liveStatuses.length > 0
        ? el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Stop",
            onClick: async () => {
              try {
                await api("POST", "/api/channels/" + encodeURIComponent(activeCh.id) + "/stop", {});
                state.channelStatusByChannel[activeCh.id] = {};
                state.channelStreamingByChannel[activeCh.id] = {};
                renderChannels();
              } catch (err) {
                showToast(err.message);
              }
            },
          })
        : null,
    ]),
  ]);

  const rightChildren = [header];

  if (state.channelEditorMode) {
    rightChildren.push(renderChannelEditorPanel(activeCh));
  }

  if (state.channelPinnedOpen && activeCh) {
    const pinnedNodes = [
      el("div", { className: "row-gap" }, [
        el("strong", { className: "tiny", text: "Pinned Decisions (" + state.channelPinnedMessages.length + ")" }),
      ]),
    ];
    if (state.channelPinnedMessages.length === 0) {
      pinnedNodes.push(el("div", { className: "tiny muted", text: "No pinned messages in this channel yet." }));
    } else {
      for (const pm of state.channelPinnedMessages) {
        pinnedNodes.push(
          el("div", { className: "channel-quote-box" }, [
            el("strong", { text: pm.senderName + ": " }),
            el("span", { text: (pm.content || "").slice(0, 220) }),
          ]),
        );
      }
    }
    rightChildren.push(el("div", { className: "channel-pinned-drawer" }, pinnedNodes));
  }

  if (state.channelSearchOpen && activeCh) {
    const searchInput = el("input", {
      type: "search",
      className: "input input-sm",
      value: state.channelSearchQuery,
      placeholder: "Search full channel history (FTS5)...",
      onKeydown: (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          void runWebChannelSearch(activeCh.id, searchInput.value);
        }
      },
    });
    const searchRow = el("div", { className: "channel-subbar" }, [
      searchInput,
      el("button", {
        type: "button",
        className: "btn btn-sm",
        text: "Find",
        onClick: () => void runWebChannelSearch(activeCh.id, searchInput.value),
      }),
    ]);
    rightChildren.push(searchRow);
    if (state.channelSearchHits.length > 0) {
      rightChildren.push(
        el(
          "div",
          { className: "channel-search-results" },
          state.channelSearchHits.slice(0, 15).map((hit) =>
            el("button", {
              type: "button",
              className: "list-btn",
              onClick: async () => {
                const targetEl = $("web-ch-msg-" + hit.messageId);
                if (targetEl) {
                  targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
                  return;
                }
                try {
                  await extendChannelHistory(hit.messageId);
                } catch (err) {
                  showToast(err.message);
                }
              },
            }, [
              el("div", { className: "fw-600 tiny", text: hit.senderName + " · " + new Date(hit.createdAt).toLocaleString() }),
              el("div", { className: "tiny muted truncate", text: hit.snippet }),
            ]),
          ),
        ),
      );
    }
  }

  const msgBox = el("div", { id: "channel-messages-box", className: "chat-messages" });
  rightChildren.push(msgBox);

  if (liveStatuses.length > 0 && activeCh) {
    rightChildren.push(
      el(
        "div",
        { className: "channel-live-strip" },
        liveStatuses.map(([pid, st]) =>
          el("span", { className: "pill pill-warn tiny" }, [
            el("span", {
              text:
                st.agentName +
                ": " +
                (st.stage === "tool" && st.toolName ? "Tool " + st.toolName : st.stage),
            }),
            el("button", {
              type: "button",
              className: "channel-action-chip",
              text: "×",
              onClick: async () => {
                try {
                  await api("POST", "/api/channels/" + encodeURIComponent(activeCh.id) + "/stop", {
                    processId: pid,
                  });
                } catch (err) {
                  showToast(err.message);
                }
              },
            }),
          ]),
        ),
      ),
    );
  }

  const input = el("input", {
    id: "channel-composer-input",
    type: "text",
    className: "input",
    value: draft.text,
    onInput: (ev) => { draft.text = ev.target.value; },
    placeholder: activeCh ? "Message #" + activeCh.name + " (use @AgentName or @all)..." : "Select a channel first",
  });

  const fileInput = el("input", {
    type: "file",
    className: "channel-file-input-hidden",
    onChange: async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) {
        showToast("File too large (max 8 MB).");
        return;
      }
      try {
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const str = String(reader.result || "");
            const idx = str.indexOf(",");
            resolve(idx >= 0 ? str.slice(idx + 1) : str);
          };
          reader.onerror = () => reject(new Error("Failed to read file."));
          reader.readAsDataURL(file);
        });
        const res = await api("POST", "/api/attachments/stage", {
          fileName: file.name,
          content: base64,
          isText: false,
        });
        const stagedPath = res.attachment?.path || res.attachment?.filePath || "";
        const stagedName = res.attachment?.name || res.attachment?.fileName || file.name;
        if (stagedPath) {
          draft.attachments.push({
            fileName: stagedName,
            filePath: stagedPath,
          });
          renderChannels();
        } else {
          showToast("Attachment upload did not return a file path.");
        }
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  const composerTopNodes = [];
  if (draft.reply) {
    composerTopNodes.push(
      el("div", { className: "channel-reply-banner" }, [
        el("span", {
          className: "truncate",
          text: "Replying to " + draft.reply.senderName + ": " + draft.reply.content,
        }),
        el("button", {
          type: "button",
          className: "channel-action-chip",
          text: "Cancel",
          onClick: () => {
            draft.reply = null;
            renderChannels();
          },
        }),
      ]),
    );
  }
  if (draft.attachments.length > 0) {
    composerTopNodes.push(
      el(
        "div",
        { className: "channel-toolbar-actions" },
        draft.attachments.map((att, idx) =>
          el("span", { className: "pill pill-muted tiny" }, [
            el("span", { text: att.fileName }),
            el("button", {
              type: "button",
              className: "channel-action-chip",
              text: "×",
              onClick: () => {
                draft.attachments.splice(idx, 1);
                renderChannels();
              },
            }),
          ]),
        ),
      ),
    );
  }

  const sendForm = el(
    "form",
    {
      className: "chat-composer",
      onSubmit: async (ev) => {
        ev.preventDefault();
        const content = input.value.trim();
        if (!channelId || state.selectedChannelId !== channelId || draft.pending || (!content && !draft.attachments.length)) return;
        const submitted = { ...draft, attachments: draft.attachments.slice() };
        const paths = submitted.attachments.map((item) => item.filePath);
        draft.pending = true;
        try {
          await api("POST", "/api/channels/" + encodeURIComponent(channelId) + "/messages", {
            content,
            ...(submitted.reply ? { replyToId: submitted.reply.id } : {}),
            ...(paths.length ? { attachmentPaths: paths } : {}),
          });
          acknowledgeDraft(draft, submitted);
          if (state.selectedChannelId === channelId) {
            renderChannels();
            await loadChannelMessages(channelId, true);
          }
        } catch (err) {
          showToast(err.message);
        } finally {
          draft.pending = false;
        }
      },
    },
    [
      fileInput,
      el("button", {
        type: "button",
        className: "btn btn-sm",
        title: "Attach file",
        onClick: () => fileInput.click(),
      }, [svgIcon("paperclip", 13)]),
      el("button", {
        type: "button",
        className: "btn btn-sm",
        text: "@all",
        onClick: () => {
          const cur = input.value;
          input.value = cur.trim() ? cur.trimEnd() + " @all " : "@all ";
          draft.text = input.value;
          input.focus();
        },
      }),
      input,
      el(
        "button",
        { type: "submit", className: "btn btn-primary btn-sm" },
        [el("span", { text: "Send" }), svgIcon("send", 13)],
      ),
    ],
  );

  rightChildren.push(el("div", { className: "composer-wrap" }, [...composerTopNodes, sendForm]));
  const right = el("div", { className: "chat-shell" }, rightChildren);
  panel.appendChild(el("div", { className: "split-grid" }, [left, right]));
  renderChannelMessagesOnly();
  if (hadFocus) input.focus();
}

function buildSyncBanner(id, resourceLabel, sync, onRetry) {
  if (!sync || (sync.status !== "stale" && sync.status !== "failed" && sync.status !== "invalid")) return null;
  const isSnapshot = sync.status === "stale" || sync.status === "invalid";
  const prefix = sync.status === "invalid"
    ? "Invalid " + resourceLabel + " response (showing last synced snapshot" + (sync.lastSyncedAt ? " · " + sync.lastSyncedAt.slice(11, 19) + "Z" : "") + "): "
    : isSnapshot
    ? "Stale " + resourceLabel + " (showing last synced snapshot" + (sync.lastSyncedAt ? " · " + sync.lastSyncedAt.slice(11, 19) + "Z" : "") + "): "
    : "Failed to load " + resourceLabel + ": ";
  return el("div", { id, className: "alert " + (isSnapshot ? "alert-warn" : "alert-danger") + " row-between", role: "alert" }, [
    el("span", { text: prefix + (sync.error || "Request failed.") }),
    el(
      "button",
      {
        id: id + "-retry-btn",
        type: "button",
        className: "btn btn-secondary btn-xs",
        onClick: () => void onRetry(),
      },
      [svgIcon("refresh", 12), el("span", { text: "Retry" })],
    ),
  ]);
}

const KANBAN_COLUMNS = [
  { id: "backlog", label: "BACKLOG", dot: "" },
  { id: "in_progress", label: "IN PROGRESS", dot: "status-dot-accent" },
  { id: "review", label: "REVIEW", dot: "status-dot-safe" },
  { id: "blocked", label: "BLOCKED", dot: "status-dot-warn" },
  { id: "done", label: "DONE", dot: "status-dot-safe" },
];

function ensureKanbanShell(panel) {
  if (state.kanbanUi && state.kanbanUi.panel === panel && panel.contains(state.kanbanUi.toolbar)) {
    return state.kanbanUi;
  }
  panel.textContent = "";

  const saveDraft = () => {
    state.kanbanDrafts.set(state.selectedProjectId, {
      title: titleInput.value,
      priority: prioritySel.value,
    });
  };

  const restoreDraft = (projectId) => {
    const saved = state.kanbanDrafts.get(projectId);
    titleInput.value = saved ? saved.title : "";
    prioritySel.value = saved ? saved.priority : "medium";
  };

  const projFilter = el("select", {
    className: "input input-sm",
    "aria-label": "Filter by project",
    onChange: (ev) => {
      saveDraft();
      state.selectedProjectId = ev.target.value;
      restoreDraft(state.selectedProjectId);
      state.kanbanColRenderLimits = createKanbanColLimits();
      renderKanban();
      if (state.kanbanSync.status !== "stale" && state.kanbanSync.status !== "invalid") {
        void loadKanban({ preserveLoaded: false });
      }
    },
  });

  const searchInput = el("input", {
    type: "search",
    className: "input input-sm kanban-search-input",
    placeholder: "Search issues...",
    "aria-label": "Search issues",
    value: state.kanbanSearch,
    onInput: (ev) => {
      state.kanbanSearch = ev.target.value;
      state.kanbanColRenderLimits = createKanbanColLimits();
      clearTimeout(state.kanbanSearchTimer);
      renderKanban();
      state.kanbanSearchTimer = setTimeout(() => {
        void loadKanban({ preserveLoaded: false });
      }, 180);
    },
  });

  const sortSelect = el(
    "select",
    {
      className: "input input-sm kanban-sort-select",
      "aria-label": "Sort issues",
      onChange: (ev) => {
        state.kanbanSort = ev.target.value || "priority_desc";
        state.kanbanColRenderLimits = createKanbanColLimits();
        void loadKanban({ preserveLoaded: false });
      },
    },
    [
      el("option", { value: "priority_desc", text: "Sort: Priority" }),
      el("option", { value: "open_first", text: "Sort: Open first" }),
      el("option", { value: "updated_desc", text: "Sort: Updated" }),
      el("option", { value: "created_desc", text: "Sort: Newest" }),
    ],
  );
  sortSelect.value = state.kanbanSort;

  const titleInput = el("input", {
    type: "text",
    className: "input kanban-title-input",
    placeholder: "New issue title...",
    onInput: () => saveDraft(),
  });

  const prioritySel = el(
    "select",
    {
      className: "input input-sm",
      onChange: () => saveDraft(),
    },
    [
      el("option", { value: "low", text: "Low" }),
      el("option", { value: "medium", text: "Medium" }),
      el("option", { value: "high", text: "High" }),
      el("option", { value: "urgent", text: "Urgent" }),
    ],
  );
  prioritySel.value = "medium";

  const submitBtn = el("button", { type: "submit", className: "btn btn-primary btn-sm" }, [
    el("span", { text: "+ Add Issue" }),
  ]);

  const toolbar = el(
    "form",
    {
      className: "kanban-toolbar",
      onSubmit: async (ev) => {
        ev.preventDefault();
        if (state.kanbanCreateBusy) return;
        const title = titleInput.value.trim();
        if (!title) return;
        const scopeKey = state.selectedProjectId;
        const priority = prioritySel.value;
        state.kanbanCreateBusy = true;
        submitBtn.disabled = true;
        try {
          const targetProjectId =
            scopeKey !== "all" ? scopeKey : state.projects[0]?.id || null;
          await api("POST", "/api/issues", {
            projectId: targetProjectId,
            title,
            status: "backlog",
            priority,
          });
          state.kanbanDrafts.delete(scopeKey);
          if (state.selectedProjectId === scopeKey) {
            titleInput.value = "";
            prioritySel.value = "medium";
          }
          showToast("Issue created.");
          await loadKanban({ preserveLoaded: true });
          if (state.selectedProjectId !== "all" || String(state.kanbanSearch || "").trim()) {
            void loadOverviewAndBriefs();
          }
        } catch (err) {
          saveDraft();
          showToast(err.message);
        } finally {
          state.kanbanCreateBusy = false;
          submitBtn.disabled = false;
        }
      },
    },
    [
      el("div", { className: "kanban-controls-row" }, [
        svgIcon("folder", 15, "ico muted"),
        projFilter,
        searchInput,
        sortSelect,
      ]),
      el("div", { className: "kanban-create-inline" }, [
        titleInput,
        prioritySel,
        submitBtn,
      ]),
    ],
  );

  const bannerSlot = el("div", { id: "kanban-banner-slot" });
  const summaryText = el("span", { id: "kanban-summary-text", className: "tiny mono muted" });
  const summaryActionSlot = el("div", { className: "row-gap" });
  const loadMoreBtn = el(
    "button",
    {
      id: "kanban-load-more-btn",
      type: "button",
      className: "btn btn-secondary btn-xs",
      onClick: () => void loadMoreKanbanIssues(),
    },
    [el("span", { text: "Load more" })],
  );
  const summaryBar = el("div", { id: "kanban-summary-bar", className: "kanban-summary-bar" }, [
    summaryText,
    summaryActionSlot,
  ]);

  const grid = el("div", { className: "kanban-grid" });
  const cols = {};
  for (const colDef of KANBAN_COLUMNS) {
    const countEl = el("span", { className: "pill pill-muted mono tiny", text: "0" });
    const bodyEl = el("div", { className: "kanban-col-body" });
    const footEl = el("div", { className: "kanban-col-foot" });
    const colEl = el("div", { className: "kanban-col", "data-col-status": colDef.id }, [
      el("div", { className: "kanban-col-head" }, [
        el("div", { className: "row-gap" }, [
          el("span", { className: "status-dot " + colDef.dot }),
          el("span", { className: "eyebrow", text: colDef.label }),
        ]),
        countEl,
      ]),
      bodyEl,
      footEl,
    ]);
    grid.appendChild(colEl);
    cols[colDef.id] = {
      colEl,
      countEl,
      bodyEl,
      footEl,
      renderedIds: [],
      lastEmptyText: null,
      lastHiddenCount: 0,
    };
  }
  const gridSlot = el("div", { id: "kanban-grid-slot" }, [grid]);
  panel.appendChild(toolbar);
  panel.appendChild(bannerSlot);
  panel.appendChild(summaryBar);
  panel.appendChild(gridSlot);

  restoreDraft(state.selectedProjectId);
  state.kanbanUi = {
    panel,
    toolbar,
    projFilter,
    searchInput,
    sortSelect,
    titleInput,
    prioritySel,
    submitBtn,
    bannerSlot,
    summaryBar,
    summaryText,
    summaryActionSlot,
    loadMoreBtn,
    gridSlot,
    cols,
    cardPool: new Map(),
    projectsSig: "",
    lastHasMoreBtn: false,
  };
  return state.kanbanUi;
}

function upsertKanbanCard(issue, ui) {
  const prevStatus = issue.status;
  const isPatching = state.kanbanPendingPatchIds.has(issue.id);
  const confirmingDel = state.confirmDeleteIssueId === issue.id;
  const prio = String(issue.priority || "medium").toLowerCase();
  const prioTone =
    prio === "urgent"
      ? "prio-urgent"
      : prio === "high"
        ? "prio-high"
        : prio === "low"
          ? "prio-low"
          : "prio-medium";
  const assigneeLabel = issue.assigneeName || issue.agentName || issue.title || "Agent";

  const existing = ui.cardPool.get(issue.id);
  if (existing) {
    existing.issueRef.current = issue;
    if (existing.title !== issue.title) {
      existing.titleEl.textContent = issue.title;
      existing.title = issue.title;
    }
    if (existing.status !== prevStatus) {
      existing.sel.value = prevStatus;
      for (const opt of existing.options) {
        opt.selected = opt.value === prevStatus;
      }
      existing.status = prevStatus;
    }
    if (existing.disabled !== isPatching) {
      existing.sel.disabled = isPatching;
      existing.disabled = isPatching;
    }
    if (existing.confirmingDel !== confirmingDel) {
      existing.delBtn.className = confirmingDel ? "btn btn-danger btn-xs" : "btn btn-ghost btn-xs";
      existing.delBtn.setAttribute("title", confirmingDel ? "Confirm delete" : "Delete issue");
      existing.delBtn.replaceChildren(
        svgIcon("trash", 12),
        ...(confirmingDel ? [el("span", { text: "Confirm" })] : []),
      );
      existing.confirmingDel = confirmingDel;
    }
    if (existing.prio !== prio) {
      existing.prioTag.className = "prio-tag " + prioTone;
      existing.prioTag.replaceChildren(prioritySignalIcon(prio, 13), el("span", { text: prio }));
      existing.prio = prio;
    }
    if (existing.assigneeLabel !== assigneeLabel) {
      existing.avatarSlot.replaceChildren(agentRoleAvatar(assigneeLabel, 22));
      existing.assigneeLabel = assigneeLabel;
    }
    return existing.card;
  }

  const issueRef = { current: issue };
  const options = [];
  const sel = el("select", {
    className: "kanban-status-select",
    disabled: isPatching,
    onChange: async (ev) => {
      const curr = issueRef.current;
      const oldStatus = curr.status;
      const nextStatus = ev.target.value;
      if (nextStatus === oldStatus || state.kanbanPendingPatchIds.has(curr.id)) {
        sel.value = oldStatus;
        return;
      }
      state.kanbanPendingPatchIds.add(curr.id);
      sel.disabled = true;
      try {
        await api("PATCH", "/api/issues/" + encodeURIComponent(curr.id), { status: nextStatus });
        curr.status = nextStatus;
        await loadKanban({ preserveLoaded: true });
        if (state.selectedProjectId !== "all" || String(state.kanbanSearch || "").trim()) {
          void loadOverviewAndBriefs();
        }
      } catch (err) {
        sel.value = oldStatus;
        showToast(err.message);
        renderKanban();
      } finally {
        state.kanbanPendingPatchIds.delete(curr.id);
        sel.disabled = false;
      }
    },
  });
  for (const opt of KANBAN_COLUMNS) {
    const o = el("option", { value: opt.id, text: opt.label.toLowerCase().replace("_", " ") });
    if (opt.id === prevStatus) o.selected = true;
    options.push(o);
    sel.appendChild(o);
  }
  sel.value = prevStatus;

  const delBtn = el(
    "button",
    {
      type: "button",
      className: confirmingDel ? "btn btn-danger btn-xs" : "btn btn-ghost btn-xs",
      title: confirmingDel ? "Confirm delete" : "Delete issue",
      onClick: async () => {
        const curr = issueRef.current;
        if (state.confirmDeleteIssueId !== curr.id) {
          state.confirmDeleteIssueId = curr.id;
          renderKanban();
          return;
        }
        try {
          await api("DELETE", "/api/issues/" + encodeURIComponent(curr.id));
          state.confirmDeleteIssueId = null;
          showToast("Issue deleted.");
          await loadKanban({ preserveLoaded: true });
          if (state.selectedProjectId !== "all" || String(state.kanbanSearch || "").trim()) {
            void loadOverviewAndBriefs();
          }
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [svgIcon("trash", 12), confirmingDel ? el("span", { text: "Confirm" }) : null],
  );

  const titleEl = el("div", { className: "fw-600", text: issue.title });
  const prioTag = el("span", { className: "prio-tag " + prioTone }, [
    prioritySignalIcon(prio, 13),
    el("span", { text: prio }),
  ]);
  const avatarSlot = el("span", {}, [agentRoleAvatar(assigneeLabel, 22)]);
  const card = el("div", { className: "issue-card" }, [
    el("div", { className: "issue-card-top" }, [titleEl, delBtn]),
    el("div", { className: "issue-card-foot" }, [
      prioTag,
      el("div", { className: "row-gap" }, [sel, avatarSlot]),
    ]),
  ]);

  ui.cardPool.set(issue.id, {
    card,
    issueRef,
    titleEl,
    title: issue.title,
    sel,
    options,
    status: prevStatus,
    disabled: isPatching,
    delBtn,
    confirmingDel,
    prioTag,
    prio,
    avatarSlot,
    assigneeLabel,
  });
  return card;
}

function renderKanban() {
  const panel = $("panel-kanban");
  const ui = ensureKanbanShell(panel);

  const globalTotal = state.globalIssueStats
    ? state.globalIssueStats.total
    : state.overview?.issues && typeof state.overview.issues.total === "number"
      ? state.overview.issues.total
      : state.issues.length;

  const nextSig =
    String(globalTotal) +
    "|" +
    state.selectedProjectId +
    "|" +
    state.projects.map((p) => p.id + ":" + p.name).join(",");
  if (ui.projectsSig !== nextSig) {
    ui.projectsSig = nextSig;
    const frag = document.createDocumentFragment();
    frag.appendChild(el("option", { value: "all", text: "All Projects (" + globalTotal + ")" }));
    let hasSelected = state.selectedProjectId === "all";
    for (const p of state.projects) {
      if (p.id === state.selectedProjectId) hasSelected = true;
      frag.appendChild(el("option", { value: p.id, text: p.name }));
    }
    if (!hasSelected) {
      frag.appendChild(el("option", { value: state.selectedProjectId, text: "Project " + state.selectedProjectId }));
    }
    ui.projFilter.replaceChildren(frag);
    ui.projFilter.value = state.selectedProjectId;
  }

  if (ui.sortSelect.value !== state.kanbanSort) {
    ui.sortSelect.value = state.kanbanSort;
  }

  const banner = buildSyncBanner("kanban-sync-banner", "tasks", state.kanbanSync, () =>
    loadKanban({ preserveLoaded: true }),
  );
  if (banner) ui.bannerSlot.replaceChildren(banner);
  else ui.bannerSlot.replaceChildren();

  const searchLower = String(state.kanbanSearch || "").trim().toLowerCase();
  const visibleIssues = [];
  const buckets = { backlog: [], in_progress: [], review: [], blocked: [], done: [] };
  const liveIds = new Set();
  for (const issue of state.issues) {
    liveIds.add(issue.id);
    if (state.selectedProjectId !== "all" && issue.projectId !== state.selectedProjectId) continue;
    if (searchLower) {
      const hay = (String(issue.title || "") + " " + String(issue.description || "")).toLowerCase();
      if (!hay.includes(searchLower)) continue;
    }
    visibleIssues.push(issue);
    const colKey = Object.prototype.hasOwnProperty.call(buckets, issue.status) ? issue.status : "backlog";
    buckets[colKey].push(issue);
  }

  // Prune removed issues from card pool so memory stays bounded across refreshes/project switches
  if (ui.cardPool.size > liveIds.size) {
    for (const id of ui.cardPool.keys()) {
      if (!liveIds.has(id)) ui.cardPool.delete(id);
    }
  }

  const scopedStats = state.issueStats && kanbanSnapshotTrusted()
    ? state.issueStats
    : deriveIssueStatsFromList(visibleIssues);
  const loadedCount = visibleIssues.length;
  const totalCount = Math.max(loadedCount, scopedStats.total);
  const remainingServer = Math.max(0, totalCount - loadedCount);

  ui.summaryText.textContent =
    "Showing " +
    loadedCount +
    " of " +
    totalCount +
    " tasks · " +
    scopedStats.open +
    " open · " +
    scopedStats.completionPercent +
    "% done";

  if (state.kanbanHasMore) {
    ui.loadMoreBtn.disabled = state.kanbanLoadingMore;
    const btnText = state.kanbanLoadingMore
      ? "Loading..."
      : remainingServer > 0
        ? "Load more (" + remainingServer + " remaining)"
        : "Load more";
    ui.loadMoreBtn.textContent = btnText;
    if (!ui.lastHasMoreBtn) {
      ui.summaryActionSlot.replaceChildren(ui.loadMoreBtn);
      ui.lastHasMoreBtn = true;
    }
  } else if (ui.lastHasMoreBtn) {
    ui.summaryActionSlot.replaceChildren();
    ui.lastHasMoreBtn = false;
  }

  const emptyColText =
    state.kanbanSync.status === "failed"
      ? "Unavailable (retry above)"
      : state.kanbanSync.status === "empty"
        ? "No issues (confirmed empty)"
        : "No issues";

  for (const colDef of KANBAN_COLUMNS) {
    const colUi = ui.cols[colDef.id];
    const colIssues = buckets[colDef.id];
    const serverColTotal =
      state.issueStats && kanbanSnapshotTrusted()
        ? Number(scopedStats.byStatus[colDef.id] ?? colIssues.length)
        : colIssues.length;
    const badgeText =
      state.kanbanHasMore && serverColTotal > colIssues.length
        ? colIssues.length + "/" + serverColTotal
        : String(Math.max(colIssues.length, serverColTotal));
    if (colUi.countEl.textContent !== badgeText) {
      colUi.countEl.textContent = badgeText;
    }

    const colCap = state.kanbanColRenderLimits[colDef.id] || KANBAN_COL_RENDER_STEP;
    const shown = colIssues.length > colCap ? colIssues.slice(0, colCap) : colIssues;
    const nextIds = shown.map((item) => item.id);
    const hiddenLoaded = Math.max(0, colIssues.length - shown.length);

    if (nextIds.length === 0) {
      if (colUi.renderedIds.length > 0 || colUi.lastEmptyText !== emptyColText) {
        colUi.bodyEl.replaceChildren(el("div", { className: "tiny tertiary", text: emptyColText }));
        colUi.renderedIds = [];
        colUi.lastEmptyText = emptyColText;
      }
    } else {
      const cards = shown.map((issue) => upsertKanbanCard(issue, ui));
      let sameOrder = colUi.renderedIds.length === nextIds.length && colUi.lastEmptyText === null;
      if (sameOrder) {
        for (let i = 0; i < nextIds.length; i += 1) {
          if (colUi.renderedIds[i] !== nextIds[i]) {
            sameOrder = false;
            break;
          }
        }
      }
      if (!sameOrder) {
        colUi.bodyEl.replaceChildren(...cards);
        colUi.renderedIds = nextIds;
        colUi.lastEmptyText = null;
      }
    }

    if (hiddenLoaded > 0) {
      if (colUi.lastHiddenCount !== hiddenLoaded) {
        colUi.footEl.replaceChildren(
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-xs kanban-col-more-btn",
              onClick: () => {
                state.kanbanColRenderLimits[colDef.id] =
                  (state.kanbanColRenderLimits[colDef.id] || KANBAN_COL_RENDER_STEP) + KANBAN_COL_RENDER_STEP;
                renderKanban();
              },
            },
            [el("span", { text: "Show more (+" + hiddenLoaded + " loaded)" })],
          ),
        );
        colUi.lastHiddenCount = hiddenLoaded;
      }
    } else if (colUi.lastHiddenCount !== 0) {
      colUi.footEl.replaceChildren();
      colUi.lastHiddenCount = 0;
    }
  }
}

function renderSwarmsAndArtifacts() {
  const panel = $("panel-swarms");
  panel.textContent = "";
  const swarmsBanner = buildSyncBanner("swarms-sync-banner", "swarms & artifacts", state.swarmsSync, loadSwarmsAndArtifacts);
  if (swarmsBanner) panel.appendChild(swarmsBanner);

  const swarmCountLabel =
    typeof state.swarmsTotal === "number" && state.swarmsTotal > state.swarms.length
      ? state.swarms.length + " of " + state.swarmsTotal
      : String(state.swarms.length);
  const swarmCol = el("div", { className: "card stack-sm" }, [
    el("div", { className: "row-between" }, [
      el("div", { className: "row-gap" }, [
        svgIcon("swarms", 16),
        el("strong", { text: "Swarm Sessions (" + swarmCountLabel + ")" }),
      ]),
      el("span", { className: "tiny mono muted", text: "Multi-agent runs" }),
    ]),
  ]);
  if (state.swarms.length === 0) {
    swarmCol.appendChild(
      el("div", { className: "empty-state-inline" }, [
        svgIcon("swarms", 15),
        el("span", { text: "No Swarm sessions yet." }),
      ]),
    );
  } else {
    for (const sw of state.swarms.slice(0, 15)) {
      const running = String(sw.status || "").toLowerCase() === "running";
      swarmCol.appendChild(
        el("div", { className: "swarm-item-card" }, [
          el("div", { className: "row-between" }, [
            el("strong", { text: sw.title }),
            el("span", { className: "pill tiny " + (running ? "pill-ok" : "pill-muted"), text: sw.status || "completed" }),
          ]),
          sw.goal ? el("div", { className: "muted tiny", text: sw.goal }) : null,
        ]),
      );
    }
  }

  const artCountLabel =
    typeof state.artifactsTotal === "number" && state.artifactsTotal > state.artifacts.length
      ? state.artifacts.length + " of " + state.artifactsTotal
      : String(state.artifacts.length);
  const artCol = el("div", { className: "card stack-sm" }, [
    el("div", { className: "row-between" }, [
      el("div", { className: "row-gap" }, [
        svgIcon("code", 16),
        el("strong", { text: "Canvas Artifacts (" + artCountLabel + ")" }),
      ]),
      el("span", { className: "tiny mono muted", text: "Auto-synced" }),
    ]),
  ]);
  if (state.artifacts.length === 0) {
    artCol.appendChild(
      el("div", { className: "empty-state-inline" }, [
        svgIcon("code", 15),
        el("span", { text: "No Canvas artifacts created yet." }),
      ]),
    );
  } else {
    for (const art of state.artifacts.slice(0, 15)) {
      const fullContent = art.content || "";
      const isExpanded = Boolean(state.expandedArtifactIds[art.id]);
      const isLong = fullContent.length > 1000;
      const preview = isExpanded ? fullContent : fullContent.slice(0, 1000) + (isLong ? "\\n..." : "");
      artCol.appendChild(
        el("div", { className: "artifact-item-card" }, [
          el("div", { className: "row-between" }, [
            el("div", { className: "row-gap min-w-0" }, [
              el("strong", { className: "truncate", text: art.title }),
              el("span", { className: "pill pill-muted mono tiny", text: art.kind + " · v" + (art.version || 1) }),
            ]),
            el("div", { className: "row-gap" }, [
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-secondary btn-xs",
                  onClick: async () => {
                    try {
                      await navigator.clipboard.writeText(fullContent);
                      showToast("Artifact copied.");
                    } catch {
                      showToast("Clipboard unavailable.");
                    }
                  },
                },
                [svgIcon("copy", 12), el("span", { text: "Copy" })],
              ),
              isLong
                ? el("button", {
                    type: "button",
                    className: "btn btn-secondary btn-xs",
                    text: isExpanded ? "Collapse" : "Expand",
                    onClick: () => {
                      state.expandedArtifactIds[art.id] = !isExpanded;
                      renderSwarmsAndArtifacts();
                    },
                  })
                : null,
            ]),
          ]),
          art.kind === "markdown" || art.kind === "document"
            ? renderRichContent(preview)
            : el("pre", { className: "code-pre", text: preview }),
        ]),
      );
    }
  }
  panel.appendChild(el("div", { className: "swarms-split" }, [swarmCol, artCol]));
}

function renderInbox() {
  const panel = $("panel-inbox");
  panel.textContent = "";
  const badge = $("nav-unread-badge");
  const mobileBadge = $("mobile-unread-badge");
  for (const node of [badge, mobileBadge]) {
    if (!node) continue;
    if (state.unreadCount > 0) {
      node.textContent = String(state.unreadCount);
      node.classList.remove("hidden");
    } else {
      node.classList.add("hidden");
    }
  }

  const shell = el("div", { className: "inbox-shell" });
  const inboxBanner = buildSyncBanner("inbox-sync-banner", "notifications", state.inboxSync, loadInbox);
  if (inboxBanner) shell.appendChild(inboxBanner);
  const filters = [
    ["all", "All"],
    ["unread", "Unread (" + state.unreadCount + ")"],
    ["approvals", "Approvals"],
    ["system", "System"],
  ];

  shell.appendChild(
    el("div", { className: "row-between" }, [
      el("div", { className: "row-gap" }, [
        el("h3", { className: "brief-title", text: "Notifications" }),
        el(
          "div",
          { className: "inbox-filter-pills" },
          filters.map(([id, lbl]) =>
            el("button", {
              type: "button",
              className: "brief-pill" + (state.inboxFilter === id ? " active" : ""),
              text: lbl,
              onClick: () => {
                state.inboxFilter = id;
                renderInbox();
              },
            }),
          ),
        ),
      ]),
      el(
        "button",
        {
          type: "button",
          className: "btn btn-secondary btn-sm",
          onClick: async () => {
            try {
              await api("POST", "/api/notifications/read-all", {});
              await loadInbox();
            } catch (err) {
              showToast(err.message);
            }
          },
        },
        [svgIcon("check", 13), el("span", { text: "Mark All Read" })],
      ),
    ]),
  );

  const pendingApprovals = state.interactions.filter((item) => item.status === "pending");
  if (pendingApprovals.length > 0 && (state.inboxFilter === "all" || state.inboxFilter === "approvals")) {
    shell.appendChild(
      el("div", { className: "card stack-sm" }, [
        el("div", { className: "row-between" }, [
          el("div", { className: "row-gap" }, [
            el("span", { className: "status-dot status-dot-warn" }),
            el("strong", { text: "Pending Approvals (" + pendingApprovals.length + " awaiting)" }),
          ]),
          el("span", { className: "tiny mono prio-high", text: "Action required" }),
        ]),
        ...pendingApprovals.slice(0, 5).map((req) => buildApprovalCard(req)),
      ]),
    );
  }

  const filtered = state.notifications.filter((n) => {
    if (state.inboxFilter === "unread") return !n.readAt;
    if (state.inboxFilter === "approvals") return /approv|pin|permission/i.test((n.title || "") + " " + (n.body || ""));
    if (state.inboxFilter === "system") return /brief|tls|host|system|health|backup/i.test((n.title || "") + " " + (n.body || ""));
    return true;
  });

  if (filtered.length === 0) {
    const emptyTitle =
      state.inboxSync.status === "failed"
        ? "Could not load notifications"
        : state.notifications.length === 0
          ? "Inbox is empty"
          : "No notifications match this filter";
    shell.appendChild(
      el("div", { className: "empty-state-card" }, [
        el("span", { className: "empty-icon-capsule" }, [svgIcon("bell", 20)]),
        el("div", { className: "fw-600", text: emptyTitle }),
        el("div", { className: "tiny muted", text: "Alerts, brief digests, and approval requests appear here in real time." }),
      ]),
    );
    panel.appendChild(shell);
    return;
  }

  for (const n of filtered) {
    const isUnread = !n.readAt;
    shell.appendChild(
      el("div", { className: "notif-card" + (isUnread ? " unread" : "") }, [
        el("div", { className: "row-between" }, [
          el("div", { className: "row-gap min-w-0" }, [
            el("span", {
              className: "pill tiny mono " + (isUnread ? (n.severity === "warn" || n.severity === "error" ? "pill-warn" : "pill-accent") : "pill-muted"),
              text: isUnread ? (n.severity || "info") + " · unread" : "Read",
            }),
            el("strong", { className: "truncate", text: n.title }),
          ]),
          el("span", { className: "muted tiny mono", text: new Date(n.createdAt).toLocaleString() }),
        ]),
        renderRichContent(n.body),
      ]),
    );
  }
  panel.appendChild(shell);
}

async function selectAgent(agentId) {
  const generation = ++state.agentLoad;
  resetMemoryCorrection();
  state.selectedAgentId = agentId;
  state.selectedThreadId = null;
  state.messages = [];
  state.threads = [];
  renderChat();
  state.confirmDeleteThreadId = null;
  try {
    const res = await api("GET", "/api/agents/" + encodeURIComponent(agentId) + "/threads");
    if (generation !== state.agentLoad || state.selectedAgentId !== agentId) return;
    state.threads = requireArrayField(res, "threads", "threads");
    resetMemoryCorrection();
    state.selectedThreadId = state.threads[0]?.id || null;
    if (state.selectedThreadId) {
      renderChat();
      await loadThreadMessages(state.selectedThreadId, true);
    } else {
      renderChat();
    }
  } catch (err) {
    showToast(err.message);
  }
}

async function loadThreadMessages(threadId, incremental = false) {
  if (!threadId || threadId !== state.selectedThreadId) return;
  const generation = ++state.threadLoad;
  try {
    const res = await api("GET", "/api/threads/" + encodeURIComponent(threadId) + "/messages");
    if (generation !== state.threadLoad || threadId !== state.selectedThreadId) return;
    state.messages = requireArrayField(res, "messages", "messages");
    if (incremental && $("chat-messages-box")) {
      renderChatMessagesOnly();
    } else {
      renderChat();
    }
  } catch {}
}

function markVisibleChannelRead() {
  const id = state.selectedChannelId;
  if (!id || state.loadedChannelId !== id || state.activeNav !== "channels" || document.hidden) return;
  const last = state.channelMessages.at(-1);
  if (!last?.id) return;
  void api("POST", "/api/channels/" + encodeURIComponent(id) + "/read?through=" + encodeURIComponent(last.id)).catch(() => {});
}

async function selectChannel(channelId) {
  state.loadedChannelId = null;
  state.channelJump++;
  state.selectedChannelId = channelId;
  state.channelMessages = [];
  state.channelPinnedMessages = [];
  state.channelSearchQuery = "";
  state.channelSearchHits = [];
  state.channelSearchOpen = false;
  state.channelEditorMode = null;
  state.channelPinnedOpen = false;
  renderChannels();
  if (!channelId) return;
  await loadChannelMessages(channelId, false);
}

async function loadChannelMessages(channelId, incremental = false) {
  if (!channelId || state.selectedChannelId !== channelId) return;
  const generation = ++state.channelLoad;
  try {
    const res = await api("GET", "/api/channels/" + encodeURIComponent(channelId) + "/messages");
    if (generation !== state.channelLoad || channelId !== state.selectedChannelId) return;
    state.channelMessages = requireArrayField(res, "messages", "channel messages");
    state.channelHasEarlier = state.channelMessages.length >= 200;
    state.loadedChannelId = channelId;
    state.channelJump++;
    if (incremental && $("channel-messages-box")) {
      renderChannelMessagesOnly();
    } else {
      renderChannels();
    }
    markVisibleChannelRead();
  } catch {}
}

async function loadOverviewAndBriefs() {
  const seq = ++state.overviewLoadSeq;
  const [ovRes, briefRes, estopRes, rdRes] = await Promise.allSettled([
    api("GET", "/api/command-center/overview"),
    api("GET", "/api/briefs?limit=20"),
    api("GET", "/api/estop"),
    api("GET", "/api/readiness"),
  ]);
  if (seq !== state.overviewLoadSeq) return { ok: true };
  let firstError = null;
  let invalid = false;
  if (ovRes.status === "fulfilled") {
    try {
      const overview = unwrapOverviewPayload(ovRes.value);
      state.overview = overview;
      if (overview.issues && typeof overview.issues === "object") {
        state.globalIssueStats = normalizeIssueStats(overview.issues, state.issues);
      }
    } catch (err) {
      firstError = err.message || "Invalid overview response.";
      invalid = true;
    }
  } else {
    firstError = ovRes.reason?.message || "Failed to load overview.";
    invalid = isInvalidPayloadError(ovRes.reason);
  }
  if (briefRes.status === "fulfilled") {
    try {
      state.briefs = requireArrayField(briefRes.value, "briefs", "briefs");
      if (briefRes.value.config) state.briefConfig = briefRes.value.config;
    } catch (err) {
      if (!firstError) firstError = err.message || "Invalid briefs response.";
      invalid = true;
    }
  } else if (!firstError) {
    firstError = briefRes.reason?.message || "Failed to load briefs.";
    invalid = isInvalidPayloadError(briefRes.reason);
  }
  if (rdRes.status === "fulfilled" && isJsonRecord(rdRes.value)) {
    state.readiness = rdRes.value.readiness ? rdRes.value.readiness : rdRes.value.summary ? rdRes.value.summary : rdRes.value;
  }
  if (estopRes.status === "fulfilled" && isJsonRecord(estopRes.value) && typeof estopRes.value.engaged === "boolean") {
    state.estopEngaged = estopRes.value.engaged;
  } else if (state.overview && state.overview.estop && typeof state.overview.estop.engaged === "boolean") {
    state.estopEngaged = Boolean(state.overview.estop.engaged);
  }
  if (firstError) {
    state.overviewSync = markSyncFailure(state.overviewSync, firstError, invalid);
  } else {
    state.overviewSync = {
      status: "complete",
      error: null,
      lastSyncedAt: new Date().toISOString(),
      hasLoadedOnce: true,
    };
  }
  updateEstopBanner();
  renderOverview();
  return { ok: !firstError, error: firstError };
}

async function loadAgentsAndChannels() {
  const seq = ++state.agentsLoadSeq;
  const [agRes, chRes] = await Promise.allSettled([
    api("GET", "/api/agents"),
    api("GET", "/api/channels"),
  ]);
  if (seq !== state.agentsLoadSeq) return { ok: true };
  let firstError = null;
  let invalid = false;
  if (agRes.status === "fulfilled") {
    try {
      state.agents = requireArrayField(agRes.value, "agents", "agents");
    } catch (err) {
      firstError = err.message || "Invalid agents response.";
      invalid = true;
    }
  } else {
    firstError = agRes.reason?.message || "Failed to load agents.";
    invalid = isInvalidPayloadError(agRes.reason);
  }
  if (chRes.status === "fulfilled") {
    try {
      state.channels = requireArrayField(chRes.value, "channels", "channels");
    } catch (err) {
      if (!firstError) firstError = err.message || "Invalid channels response.";
      invalid = true;
    }
  } else if (!firstError) {
    firstError = chRes.reason?.message || "Failed to load channels.";
    invalid = isInvalidPayloadError(chRes.reason);
  }
  if (firstError) {
    state.agentsSync = markSyncFailure(state.agentsSync, firstError, invalid);
  } else {
    state.agentsSync = {
      status: state.agents.length === 0 && state.channels.length === 0 ? "empty" : "complete",
      error: null,
      lastSyncedAt: new Date().toISOString(),
      hasLoadedOnce: true,
    };
  }
  if (!state.selectedAgentId && state.agents[0]) {
    await selectAgent(state.agents[0].id);
  } else if (!$("chat-messages-box")) {
    renderChat();
  }
  if (!state.selectedChannelId && state.channels[0]) {
    await selectChannel(state.channels[0].id);
  } else if (!$("channel-messages-box")) {
    renderChannels();
  }
  return { ok: !firstError, error: firstError };
}

function buildIssuesApiUrl(opts = {}) {
  const qs = new URLSearchParams();
  if (state.selectedProjectId && state.selectedProjectId !== "all") {
    qs.set("projectId", state.selectedProjectId);
  }
  const search = String(state.kanbanSearch || "").trim();
  if (search) qs.set("search", search);
  if (state.kanbanSort && state.kanbanSort !== "priority_desc") {
    qs.set("sort", state.kanbanSort);
  }
  const limit = Math.max(1, Math.min(500, Math.floor(opts.limit || KANBAN_PAGE_SIZE)));
  qs.set("limit", String(limit));
  if (opts.cursor) {
    qs.set("cursor", String(opts.cursor));
  } else if (typeof opts.offset === "number" && opts.offset > 0) {
    qs.set("offset", String(Math.floor(opts.offset)));
  }
  return "/api/issues?" + qs.toString();
}

function dedupeIssuesById(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

async function loadKanban(opts = {}) {
  const seq = ++state.kanbanLoadSeq;
  state.kanbanLoadingMore = false;
  const preserveLoaded = opts && opts.preserveLoaded === true;
  if (!preserveLoaded) {
    state.kanbanColRenderLimits = createKanbanColLimits();
  }
  const targetLimit =
    preserveLoaded && state.issues.length > KANBAN_PAGE_SIZE
      ? Math.min(500, state.issues.length)
      : KANBAN_PAGE_SIZE;
  const isUnfilteredScope =
    state.selectedProjectId === "all" && !String(state.kanbanSearch || "").trim();

  const [projRes, issRes] = await Promise.allSettled([
    api("GET", "/api/projects"),
    api("GET", buildIssuesApiUrl({ limit: targetLimit })),
  ]);
  if (seq !== state.kanbanLoadSeq) return { ok: true };
  let firstError = null;
  let invalid = false;
  if (projRes.status === "fulfilled") {
    try {
      state.projects = requireArrayField(projRes.value, "projects", "projects");
    } catch (err) {
      firstError = err.message || "Invalid projects response.";
      invalid = true;
    }
  } else {
    firstError = projRes.reason?.message || "Failed to load projects.";
    invalid = isInvalidPayloadError(projRes.reason);
  }
  if (issRes.status === "fulfilled") {
    try {
      const rawList = requireArrayField(issRes.value, "issues", "issues");
      state.issues = dedupeIssuesById(rawList);
      const stats = normalizeIssueStats(issRes.value?.stats, state.issues);
      state.issueStats = stats;
      if (isUnfilteredScope) {
        state.globalIssueStats = stats;
      }
      state.kanbanHasMore = Boolean(issRes.value?.hasMore);
      state.kanbanNextCursor =
        typeof issRes.value?.nextCursor === "string" && issRes.value.nextCursor
          ? issRes.value.nextCursor
          : null;
      state.kanbanNextOffset =
        typeof issRes.value?.nextOffset === "number" && Number.isFinite(issRes.value.nextOffset)
          ? issRes.value.nextOffset
          : state.kanbanHasMore
            ? state.issues.length
            : null;
    } catch (err) {
      if (!firstError) firstError = err.message || "Invalid issues response.";
      invalid = true;
    }
  } else if (!firstError) {
    firstError = issRes.reason?.message || "Failed to load issues.";
    invalid = isInvalidPayloadError(issRes.reason);
  } else if (issRes.status !== "fulfilled") {
    invalid = invalid || isInvalidPayloadError(issRes.reason);
  }
  if (firstError) {
    state.kanbanSync = markSyncFailure(state.kanbanSync, firstError, invalid);
  } else {
    const totalCount = state.issueStats ? state.issueStats.total : state.issues.length;
    state.kanbanSync = {
      status: totalCount === 0 && state.issues.length === 0 ? "empty" : "complete",
      error: null,
      lastSyncedAt: new Date().toISOString(),
      hasLoadedOnce: true,
    };
  }
  renderKanban();
  if (state.activeNav === "overview") renderOverview();
  return { ok: !firstError, error: firstError };
}

async function loadMoreKanbanIssues() {
  if (state.kanbanLoadingMore || !state.kanbanHasMore) return { ok: true };
  const seq = state.kanbanLoadSeq;
  const scopeSig = state.selectedProjectId + "|" + state.kanbanSearch + "|" + state.kanbanSort;
  const isUnfilteredScope =
    state.selectedProjectId === "all" && !String(state.kanbanSearch || "").trim();
  state.kanbanLoadingMore = true;
  renderKanban();
  try {
    const url = buildIssuesApiUrl({
      limit: KANBAN_PAGE_SIZE,
      cursor: state.kanbanNextCursor || undefined,
      offset: state.kanbanNextCursor ? undefined : (state.kanbanNextOffset ?? state.issues.length),
    });
    const res = await api("GET", url);
    if (
      seq !== state.kanbanLoadSeq ||
      scopeSig !== state.selectedProjectId + "|" + state.kanbanSearch + "|" + state.kanbanSort
    ) {
      return { ok: true };
    }
    const nextPage = requireArrayField(res, "issues", "issues");
    state.issues = dedupeIssuesById([...state.issues, ...nextPage]);
    const stats = normalizeIssueStats(res?.stats, state.issues);
    state.issueStats = stats;
    if (isUnfilteredScope) {
      state.globalIssueStats = stats;
    }
    state.kanbanHasMore = Boolean(res?.hasMore) && nextPage.length > 0;
    state.kanbanNextCursor =
      typeof res?.nextCursor === "string" && res.nextCursor ? res.nextCursor : null;
    state.kanbanNextOffset =
      typeof res?.nextOffset === "number" && Number.isFinite(res.nextOffset)
        ? res.nextOffset
        : state.kanbanHasMore
          ? state.issues.length
          : null;
    // Expand column render windows so newly fetched page items are immediately reachable
    const nextVisibleFloor = Math.max(KANBAN_COL_RENDER_STEP, state.issues.length);
    for (const colDef of KANBAN_COLUMNS) {
      if ((state.kanbanColRenderLimits[colDef.id] || KANBAN_COL_RENDER_STEP) < nextVisibleFloor) {
        state.kanbanColRenderLimits[colDef.id] = nextVisibleFloor;
      }
    }
    return { ok: true };
  } catch (err) {
    if (seq === state.kanbanLoadSeq) {
      const message = err.message || "Failed to load more issues.";
      state.kanbanSync = markSyncFailure(state.kanbanSync, message, isInvalidPayloadError(err));
      showToast(message);
    }
    return { ok: false, error: err.message || "Failed to load more issues." };
  } finally {
    if (seq === state.kanbanLoadSeq) {
      state.kanbanLoadingMore = false;
      renderKanban();
      if (state.activeNav === "overview") renderOverview();
    }
  }
}

async function loadSwarmsAndArtifacts() {
  const seq = ++state.swarmsLoadSeq;
  const [swRes, artRes] = await Promise.allSettled([
    api("GET", "/api/swarms"),
    api("GET", "/api/artifacts?limit=50"),
  ]);
  if (seq !== state.swarmsLoadSeq) return { ok: true };
  let firstError = null;
  let invalid = false;
  if (swRes.status === "fulfilled") {
    try {
      state.swarms = requireArrayField(swRes.value, "swarms", "swarms");
      state.swarmsTotal =
        typeof swRes.value?.total === "number" && Number.isFinite(swRes.value.total)
          ? swRes.value.total
          : state.swarms.length;
    } catch (err) {
      firstError = err.message || "Invalid swarms response.";
      invalid = true;
    }
  } else {
    firstError = swRes.reason?.message || "Failed to load swarms.";
    invalid = isInvalidPayloadError(swRes.reason);
  }
  if (artRes.status === "fulfilled") {
    try {
      state.artifacts = requireArrayField(artRes.value, "artifacts", "artifacts");
      state.artifactsTotal =
        typeof artRes.value?.total === "number" && Number.isFinite(artRes.value.total)
          ? artRes.value.total
          : state.artifacts.length;
    } catch (err) {
      if (!firstError) firstError = err.message || "Invalid artifacts response.";
      invalid = true;
    }
  } else if (!firstError) {
    firstError = artRes.reason?.message || "Failed to load artifacts.";
    invalid = isInvalidPayloadError(artRes.reason);
  }
  if (firstError) {
    state.swarmsSync = markSyncFailure(state.swarmsSync, firstError, invalid);
  } else {
    state.swarmsSync = {
      status: state.swarms.length === 0 && state.artifacts.length === 0 ? "empty" : "complete",
      error: null,
      lastSyncedAt: new Date().toISOString(),
      hasLoadedOnce: true,
    };
  }
  renderSwarmsAndArtifacts();
  return { ok: !firstError, error: firstError };
}

async function loadInbox() {
  const seq = ++state.inboxLoadSeq;
  try {
    const res = await api("GET", "/api/notifications?limit=40");
    if (seq !== state.inboxLoadSeq) return { ok: true };
    state.notifications = requireArrayField(res, "items", "notifications");
    state.unreadCount =
      typeof res?.unreadCount === "number" && Number.isFinite(res.unreadCount)
        ? res.unreadCount
        : state.notifications.filter((item) => item && !item.readAt).length;
    state.inboxSync = {
      status: state.notifications.length === 0 ? "empty" : "complete",
      error: null,
      lastSyncedAt: new Date().toISOString(),
      hasLoadedOnce: true,
    };
    renderInbox();
    return { ok: true, error: null };
  } catch (err) {
    if (seq !== state.inboxLoadSeq) return { ok: true };
    const msg = err?.message || "Failed to load notifications.";
    state.inboxSync = markSyncFailure(state.inboxSync, msg, isInvalidPayloadError(err));
    renderInbox();
    return { ok: false, error: msg };
  }
}

async function loadInteractions() {
  try {
    const res = await api("GET", "/api/interactions");
    state.interactions = requireArrayField(res, "interactions", "interactions");
    renderApprovalsStrip();
    if (state.activeNav === "overview") renderOverview();
    return { ok: true, error: null };
  } catch (err) {
    renderApprovalsStrip();
    if (state.activeNav === "overview") renderOverview();
    return { ok: false, error: err?.message || "Failed to load interactions." };
  }
}

function updatePinSetupBanner() {
  const banner = $("pin-setup-banner");
  const badge = $("nav-pin-badge");
  const moreStatus = $("more-pin-status");
  const show = state.adminPinConfigured === false;
  if (banner) banner.classList.toggle("hidden", !show);
  if (badge) badge.classList.toggle("hidden", !show);
  if (moreStatus) {
    moreStatus.textContent = show ? "Not Set" : "Configured";
    moreStatus.className = "pill tiny " + (show ? "pill-warn" : "pill-ok");
  }
}

let pinModalResolver = null;

function openPinPromptModal(descText, tier) {
  const backdrop = $("pin-modal-backdrop");
  const title = $("pin-modal-title");
  const desc = $("pin-modal-desc");
  const input = $("pin-modal-input");
  const passkeyBtn = $("pin-modal-passkey-btn");
  if (!backdrop || !input) return;
  if (title) {
    title.textContent = tier === "critical" ? "Critical Confirmation Required" : "Unlock Admin Session";
  }
  if (desc && descText) desc.textContent = descText;
  if (passkeyBtn) {
    const showPasskey = webauthnSupported() && Boolean(state.hasPasskeys || state.passkeys.length > 0);
    passkeyBtn.classList.toggle("hidden", !showPasskey);
  }
  input.value = state.adminPin || "";
  backdrop.classList.remove("hidden");
  setTimeout(() => input.focus(), 20);
}

function requestAdminUnlockModal(descText, tier) {
  return new Promise((resolve) => {
    if (pinModalResolver) {
      const prev = pinModalResolver;
      pinModalResolver = null;
      prev(null);
    }
    pinModalResolver = resolve;
    openPinPromptModal(descText, tier);
  });
}

function closePinPromptModal(resolution) {
  const backdrop = $("pin-modal-backdrop");
  if (backdrop) backdrop.classList.add("hidden");
  if (pinModalResolver) {
    const resolve = pinModalResolver;
    pinModalResolver = null;
    resolve(resolution || null);
  }
}

async function loadSecurityPanel() {
  try {
    const [infoRes, devRes, provRes, unlockRes, passkeyRes] = await Promise.all([
      api("GET", "/api/info"),
      api("GET", "/api/auth/devices").catch(() => ({ devices: [] })),
      api("GET", "/api/providers").catch(() => ({ providers: [] })),
      api("GET", "/api/admin/unlock-status", undefined, { skipPinPrompt: true }).catch(() => null),
      api("GET", "/api/auth/passkeys", undefined, { skipPinPrompt: true }).catch(() => ({ passkeys: [], rpId: "" })),
    ]);
    state.hostInfo = infoRes;
    state.adminPinConfigured = infoRes.adminPinConfigured !== false;
    state.adminUnlockStatus = unlockRes;
    state.hasPasskeys = Boolean(infoRes.hasPasskeys || (passkeyRes?.passkeys?.length || 0) > 0);
    state.passkeys = Array.isArray(passkeyRes?.passkeys) ? passkeyRes.passkeys : state.passkeys;
    state.passkeyRpId = passkeyRes?.rpId || "";
    state.bridgePaused = Boolean(infoRes.paused);
    state.devices = Array.isArray(devRes.devices) ? devRes.devices : state.devices;
    state.providers = Array.isArray(provRes.providers) ? provRes.providers : state.providers;
    updatePinSetupBanner();
  } catch {
    // Ignore partial security fetch failures
  }
  renderSecurityPanel();
}

async function revokeDevice(deviceId) {
  return api("DELETE", "/api/auth/devices/" + encodeURIComponent(deviceId));
}

function renderSecurityPanel() {
  const panel = $("panel-security");
  if (!panel) return;
  panel.textContent = "";

  const shell = el("div", { className: "security-shell" });
  shell.appendChild(
    el("div", { className: "row-between" }, [
      el("div", {}, [
        el("span", { className: "eyebrow", text: "Host Governance & Credentials" }),
        el("h3", { className: "brief-title", text: "Security & Setup" }),
      ]),
      el("div", { className: "row-gap" }, [
        el("span", {
          className: "pill pill-muted mono tiny",
          text: (window.location.host || "localhost") + " · " + (state.hostInfo?.mode || "local").toUpperCase(),
        }),
        el("span", {
          className: "pill tiny " + (state.adminPinConfigured ? "pill-ok" : "pill-warn"),
          text: state.adminPinConfigured ? "Hardened Host" : "PIN Setup Needed",
        }),
      ]),
    ]),
  );

  const currentComfort =
    state.adminUnlockStatus?.comfortLevel || state.hostInfo?.securityComfortLevel || "comfortable";
  const currentTtl =
    typeof state.adminUnlockStatus?.ttlMinutes === "number"
      ? state.adminUnlockStatus.ttlMinutes
      : typeof state.hostInfo?.adminUnlockTtlMinutes === "number"
        ? state.hostInfo.adminUnlockTtlMinutes
        : 30;
  const sessionUnlocked = Boolean(state.adminUnlockStatus?.unlocked);
  const remainingMins = sessionUnlocked
    ? Math.max(1, Math.ceil((state.adminUnlockStatus?.remainingSeconds || 0) / 60))
    : 0;
  const comfortLabel =
    currentComfort === "comfortable"
      ? "Comfortable"
      : currentComfort === "balanced"
        ? "Balanced"
        : "Strict";
  const ttlLabel =
    currentTtl === 0
      ? "Always ask"
      : currentTtl >= 60
        ? Math.round(currentTtl / 60) + "h"
        : currentTtl + "m";
  const hasPasskey = state.passkeys.length > 0;
  const overallStatusClass = state.bridgePaused
    ? "pill-danger"
    : state.adminPinConfigured
      ? "pill-ok"
      : "pill-warn";
  const overallStatusText = state.bridgePaused
    ? "Bridge Paused"
    : state.adminPinConfigured
      ? "Protected"
      : "PIN Setup Needed";

  // 1. Compact Security Status Card (Always Visible)
  const primaryActions = [];
  if (!hasPasskey) {
    primaryActions.push(
      el(
        "button",
        {
          type: "button",
          className: "btn btn-primary btn-sm",
          disabled: !webauthnSupported(),
          onClick: async () => {
            try {
              await registerPasskeyFlow(defaultPasskeyDeviceLabel());
              showToast("Passkey enabled! You can now sign in and unlock with Face ID / Touch ID.");
              await loadSecurityPanel();
            } catch (err) {
              showToast(err.message || "Passkey registration failed.");
            }
          },
        },
        [svgIcon("shieldCheck", 13), el("span", { text: "Enable Passkey (Face ID / Touch ID)" })],
      ),
    );
  }
  if (!state.adminPinConfigured) {
    primaryActions.push(
      el(
        "button",
        {
          type: "button",
          className: hasPasskey ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm",
          onClick: () => {
            state.advancedSecurityOpen = true;
            renderSecurityPanel();
            const detailsEl = $("advanced-security-accordion");
            if (detailsEl) detailsEl.setAttribute("open", "");
            const pinField = $("security-new-pin-input");
            if (pinField) pinField.focus();
          },
        },
        [svgIcon("key", 13), el("span", { text: "Set 6-Digit PIN" })],
      ),
    );
  } else if (sessionUnlocked) {
    primaryActions.push(
      el("button", {
        type: "button",
        className: "btn btn-secondary btn-sm",
        text: "Lock Session Now",
        onClick: async () => {
          try {
            state.adminPin = "";
            const sideInput = $("admin-pin-input");
            if (sideInput) sideInput.value = "";
            await api("POST", "/api/admin/lock", {}, { skipPinPrompt: true });
            showToast("Security session locked on this browser.");
            await loadSecurityPanel();
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    );
  } else {
    primaryActions.push(
      el("button", {
        type: "button",
        className: hasPasskey ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm",
        text:
          webauthnSupported() && (state.hasPasskeys || hasPasskey)
            ? "Unlock with Passkey / PIN"
            : "Unlock Session",
        onClick: async () => {
          const unlocked = await requestAdminUnlockModal(
            "Verify once with Passkey (Face ID / Touch ID) or your 6-digit Security PIN to unlock sensitive actions.",
            "sensitive",
          );
          if (unlocked) {
            showToast("Security session unlocked.");
            await loadSecurityPanel();
          }
        },
      }),
    );
  }

  const statusCard = el("div", { id: "security-status-card", className: "card stack-sm" }, [
    el("div", { className: "security-card-head" }, [
      el("div", { className: "row-gap" }, [
        el("span", { className: "agent-avatar role-emerald" }, [svgIcon("shieldCheck", 15)]),
        el("div", {}, [
          el("strong", { text: "Security Status" }),
          el("div", {
            className: "muted tiny",
            text: "2-Secret Model: Owner Password for account & PIN reset · 1 6-digit PIN + Passkey for everything else.",
          }),
        ]),
      ]),
      el("span", {
        className: "pill tiny " + overallStatusClass,
        text: overallStatusText,
      }),
    ]),
    el("div", { className: "security-status-grid" }, [
      el("div", { className: "security-status-tile" }, [
        el("span", { className: "eyebrow", text: "6-Digit PIN" }),
        el("span", {
          className: "security-status-val",
          text: state.adminPinConfigured
            ? sessionUnlocked
              ? "Unlocked · ~" + remainingMins + "m"
              : "Active · Locked"
            : "Not Set",
        }),
      ]),
      el("div", { className: "security-status-tile" }, [
        el("span", { className: "eyebrow", text: "Passkey" }),
        el("span", {
          className: "security-status-val",
          text: hasPasskey
            ? "Active (" + state.passkeys.length + ")"
            : webauthnSupported()
              ? "Off"
              : "HTTPS Needed",
        }),
      ]),
      el("div", { className: "security-status-tile" }, [
        el("span", { className: "eyebrow", text: "Comfort Mode" }),
        el("span", {
          className: "security-status-val",
          text: comfortLabel + " · " + ttlLabel,
        }),
      ]),
    ]),
    el("div", { className: "row-gap" }, primaryActions),
  ]);

  // 2. Advanced Security Collapsible Accordion (Collapsed by default)
  // 2a. 6-Digit Security PIN Subsection (supports legacy PIN verification & Owner Password reset)
  let newPinVal = "";
  let confirmPinVal = "";
  let ownerPwVal = "";
  let currentPinVal = state.adminPin || "";

  const pinForm = el("form", {
    className: "stack-sm",
    onSubmit: async (ev) => {
      ev.preventDefault();
      const pin = newPinVal.trim();
      if (!/^\\d{6}$/.test(pin)) {
        showToast("Security PIN must be exactly 6 numeric digits.");
        return;
      }
      if (pin !== confirmPinVal.trim()) {
        showToast("Security PIN confirmation does not match.");
        return;
      }
      const useOwnerReset = !state.adminPinConfigured || state.securityPinResetMode;
      if (state.adminPinConfigured && !useOwnerReset && !currentPinVal.trim()) {
        showToast("Enter your current PIN, or switch to Reset with Owner Password.");
        return;
      }
      if (state.adminPinConfigured && useOwnerReset && !ownerPwVal.trim()) {
        showToast("Enter your Owner Account Password to reset the Security PIN.");
        return;
      }
      try {
        const body = { pin };
        if (useOwnerReset) {
          if (ownerPwVal.trim()) body.ownerPassword = ownerPwVal.trim();
        } else {
          body.currentPin = currentPinVal.trim();
          state.adminPin = currentPinVal.trim();
          const sideInput = $("admin-pin-input");
          if (sideInput) sideInput.value = state.adminPin;
        }
        await api("POST", "/api/admin/pin", body, { skipPinPrompt: useOwnerReset });
        state.adminPin = pin;
        state.adminPinConfigured = true;
        state.securityPinResetMode = false;
        const sideInput = $("admin-pin-input");
        if (sideInput) sideInput.value = pin;
        updatePinSetupBanner();
        showToast("6-digit Security PIN saved and unlocked for this session.");
        await loadSecurityPanel();
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  if (state.adminPinConfigured) {
    if (state.securityPinResetMode) {
      pinForm.appendChild(
        el("label", { className: "field" }, [
          el("span", { className: "eyebrow", text: "Owner Account Password (for PIN Reset)" }),
          el("input", {
            type: "password",
            className: "input",
            required: true,
            placeholder: "Enter Owner Account Password",
            onInput: (ev) => {
              ownerPwVal = ev.target.value;
            },
          }),
        ]),
      );
      pinForm.appendChild(
        el("button", {
          type: "button",
          className: "security-inline-link",
          text: "Use current PIN instead",
          onClick: () => {
            state.securityPinResetMode = false;
            renderSecurityPanel();
          },
        }),
      );
    } else {
      pinForm.appendChild(
        el("label", { className: "field" }, [
          el("span", { className: "eyebrow", text: "Current PIN (6 digits or legacy 4–32 chars)" }),
          el("input", {
            type: "password",
            inputmode: "numeric",
            className: "input",
            value: currentPinVal,
            placeholder: "Enter current PIN",
            onInput: (ev) => {
              currentPinVal = ev.target.value;
            },
          }),
        ]),
      );
      pinForm.appendChild(
        el("button", {
          type: "button",
          className: "security-inline-link",
          text: "Forgot PIN? Reset with Owner Password",
          onClick: () => {
            state.securityPinResetMode = true;
            renderSecurityPanel();
          },
        }),
      );
    }
  } else {
    pinForm.appendChild(
      el("label", { className: "field" }, [
        el("span", { className: "eyebrow", text: "Owner Password (required when signed in with Owner account)" }),
        el("input", {
          type: "password",
          className: "input",
          placeholder: "Enter Owner password (leave blank if using master token)",
          onInput: (ev) => {
            ownerPwVal = ev.target.value;
          },
        }),
      ]),
    );
  }

  pinForm.appendChild(
    el("label", { className: "field" }, [
      el("span", {
        className: "eyebrow",
        text: state.adminPinConfigured ? "New 6-Digit Security PIN" : "Set 6-Digit Security PIN",
      }),
      el("input", {
        id: "security-new-pin-input",
        type: "password",
        inputmode: "numeric",
        maxlength: 6,
        className: "input",
        required: true,
        placeholder: "6 digits (e.g. 482910)",
        onInput: (ev) => {
          newPinVal = ev.target.value;
        },
      }),
    ]),
  );
  pinForm.appendChild(
    el("label", { className: "field" }, [
      el("span", { className: "eyebrow", text: "Confirm 6-Digit Security PIN" }),
      el("input", {
        type: "password",
        inputmode: "numeric",
        maxlength: 6,
        className: "input",
        required: true,
        placeholder: "Re-enter 6 digits",
        onInput: (ev) => {
          confirmPinVal = ev.target.value;
        },
      }),
    ]),
  );
  pinForm.appendChild(
    el("div", { className: "row-gap" }, [
      el(
        "button",
        { type: "submit", className: "btn btn-primary btn-sm" },
        [
          svgIcon("check", 13),
          el("span", {
            text: state.adminPinConfigured
              ? state.securityPinResetMode
                ? "Reset 6-Digit PIN"
                : "Update 6-Digit PIN"
              : "Set 6-Digit PIN",
          }),
        ],
      ),
    ]),
  );

  const pinSubsection = el("div", { className: "security-subsection" }, [
    el("div", { className: "security-card-head" }, [
      el("div", {}, [
        el("strong", { text: "6-Digit Security PIN" }),
        el("div", {
          className: "muted tiny",
          text: "Used for Vault, host settings, approvals, ESTOP, and checkpoint restores. Legacy 4–32 char PINs still verify until replaced.",
        }),
      ]),
      el("span", {
        className: "pill tiny " + (state.adminPinConfigured ? "pill-ok" : "pill-warn"),
        text: state.adminPinConfigured ? "Configured" : "Not Set",
      }),
    ]),
    pinForm,
  ]);

  // 2b. Owner Account Password Subsection
  let curOwnerPwVal = "";
  let newOwnerPwVal = "";
  let confirmOwnerPwVal = "";
  const ownerPwForm = el(
    "form",
    {
      className: "stack-sm",
      onSubmit: async (ev) => {
        ev.preventDefault();
        if (!curOwnerPwVal) {
          showToast("Enter your current Owner Account Password.");
          return;
        }
        if (newOwnerPwVal.length < 8) {
          showToast("New Owner Password must be at least 8 characters.");
          return;
        }
        if (newOwnerPwVal !== confirmOwnerPwVal) {
          showToast("New Owner Password confirmation does not match.");
          return;
        }
        try {
          await api(
            "POST",
            "/api/auth/change-password",
            { currentPassword: curOwnerPwVal, newPassword: newOwnerPwVal },
            { skipPinPrompt: true },
          );
          curOwnerPwVal = "";
          newOwnerPwVal = "";
          confirmOwnerPwVal = "";
          showToast("Owner Account Password updated.");
          renderSecurityPanel();
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [
      el("label", { className: "field" }, [
        el("span", { className: "eyebrow", text: "Current Owner Password" }),
        el("input", {
          type: "password",
          className: "input",
          required: true,
          placeholder: "Current Owner Password",
          onInput: (ev) => {
            curOwnerPwVal = ev.target.value;
          },
        }),
      ]),
      el("label", { className: "field" }, [
        el("span", { className: "eyebrow", text: "New Owner Password (min 8 chars)" }),
        el("input", {
          type: "password",
          className: "input",
          required: true,
          minlength: 8,
          placeholder: "Letters, numbers & symbols",
          onInput: (ev) => {
            newOwnerPwVal = ev.target.value;
          },
        }),
      ]),
      el("label", { className: "field" }, [
        el("span", { className: "eyebrow", text: "Confirm New Owner Password" }),
        el("input", {
          type: "password",
          className: "input",
          required: true,
          minlength: 8,
          placeholder: "Re-enter new password",
          onInput: (ev) => {
            confirmOwnerPwVal = ev.target.value;
          },
        }),
      ]),
      el("div", { className: "row-gap" }, [
        el("button", { type: "submit", className: "btn btn-secondary btn-sm" }, [
          svgIcon("lock", 13),
          el("span", { text: "Update Owner Password" }),
        ]),
      ]),
    ],
  );

  const ownerPwSubsection = el("div", { className: "security-subsection" }, [
    el("div", {}, [
      el("strong", { text: "Owner Account Password" }),
      el("div", {
        className: "muted tiny",
        text: "Reserved for new device sign-ins, updating your Owner Password, and resetting a forgotten 6-digit PIN.",
      }),
    ]),
    ownerPwForm,
  ]);

  // 2c. Passkeys Management Subsection
  let passkeyLabelVal = defaultPasskeyDeviceLabel();
  const passkeyListWrap = el("div", { className: "device-list" });
  if (state.passkeys.length === 0) {
    passkeyListWrap.appendChild(
      el("div", {
        className: "muted tiny",
        text: "No passkeys registered yet. Add one on this device to sign in and unlock with Face ID / Touch ID.",
      }),
    );
  } else {
    for (const pk of state.passkeys) {
      passkeyListWrap.appendChild(
        el("div", { className: "device-row" }, [
          el("div", { className: "min-w-0" }, [
            el("strong", { text: pk.label || "Passkey" }),
            el("div", {
              className: "muted tiny mono",
              text:
                "Added " +
                String(pk.createdAt || "").slice(0, 10) +
                (pk.lastUsedAt ? " · Last used " + String(pk.lastUsedAt).slice(0, 10) : ""),
            }),
          ]),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Remove",
            onClick: async () => {
              try {
                await api("DELETE", "/api/auth/passkeys/" + encodeURIComponent(pk.id));
                showToast("Passkey removed.");
                await loadSecurityPanel();
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
        ]),
      );
    }
  }

  const passkeySubsection = el("div", { className: "security-subsection" }, [
    el("div", { className: "security-card-head" }, [
      el("div", {}, [
        el("strong", { text: "Passkeys (Face ID / Touch ID)" }),
        el("div", {
          className: "muted tiny",
          text: webauthnSupported()
            ? "WebAuthn passkeys on " + (state.passkeyRpId || window.location.hostname) + " for 1-tap sign-in & unlock."
            : "Passkeys require HTTPS (or localhost) in a WebAuthn-compatible browser.",
        }),
      ]),
      el("span", {
        className: "pill tiny " + (hasPasskey ? "pill-ok" : "pill-muted"),
        text: state.passkeys.length + " Active",
      }),
    ]),
    passkeyListWrap,
    el(
      "form",
      {
        className: "row-gap",
        onSubmit: async (ev) => {
          ev.preventDefault();
          try {
            await registerPasskeyFlow(passkeyLabelVal);
            showToast("Passkey registered! You can now use Face ID / Touch ID on this device.");
            await loadSecurityPanel();
          } catch (err) {
            showToast(err.message || "Passkey registration failed.");
          }
        },
      },
      [
        el("input", {
          type: "text",
          className: "input flex-1",
          value: passkeyLabelVal,
          placeholder: "Device label (e.g. iPhone Safari)",
          onInput: (ev) => {
            passkeyLabelVal = ev.target.value;
          },
        }),
        el("button", {
          type: "submit",
          className: "btn btn-secondary btn-sm",
          disabled: !webauthnSupported(),
          text: "Add Passkey",
        }),
      ],
    ),
  ]);

  // 2d. Security Comfort Level & Unlock Session Duration Subsection
  const comfortSubsection = el("div", { className: "security-subsection" }, [
    el("div", {}, [
      el("strong", { text: "Comfort Level & Session Duration" }),
      el("div", {
        className: "muted tiny",
        text:
          currentComfort === "comfortable"
            ? "Comfortable: daily chat, channels, workflows, MCP & skills run without PIN; Vault & host settings unlock once per session."
            : currentComfort === "balanced"
              ? "Balanced: daily workspace runs without PIN; integrations, Vault & settings unlock once per session."
              : "Strict: all protected host mutations require an unlocked session or direct PIN confirmation.",
      }),
    ]),
    el("div", { className: "stack-xs" }, [
      el("span", { className: "eyebrow", text: "Comfort Level" }),
      el(
        "div",
        { className: "row-gap" },
        [
          { id: "comfortable", label: "Comfortable" },
          { id: "balanced", label: "Balanced" },
          { id: "strict", label: "Strict" },
        ].map((opt) =>
          el("button", {
            type: "button",
            className: "btn btn-sm " + (currentComfort === opt.id ? "btn-primary" : "btn-secondary"),
            text: opt.label,
            onClick: async () => {
              if (currentComfort === opt.id) return;
              try {
                await api("PATCH", "/api/settings/server", { securityComfortLevel: opt.id });
                showToast("Security comfort level set to " + opt.label + ".");
                await loadSecurityPanel();
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
        ),
      ),
    ]),
    el("div", { className: "stack-xs" }, [
      el("span", { className: "eyebrow", text: "Unlock Session Duration" }),
      el(
        "div",
        { className: "row-gap" },
        [
          { ttl: 0, label: "Always ask" },
          { ttl: 15, label: "15m" },
          { ttl: 30, label: "30m" },
          { ttl: 60, label: "1h" },
          { ttl: 480, label: "8h" },
        ].map((opt) =>
          el("button", {
            type: "button",
            className: "btn btn-sm " + (currentTtl === opt.ttl ? "btn-primary" : "btn-secondary"),
            text: opt.label,
            onClick: async () => {
              if (currentTtl === opt.ttl) return;
              try {
                await api("PATCH", "/api/settings/server", { adminUnlockTtlMinutes: opt.ttl });
                showToast("Unlock session duration updated.");
                await loadSecurityPanel();
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
        ),
      ),
    ]),
  ]);

  // 2e. Remote Bridge Kill-Switch Subsection
  const bridgeSubsection = el("div", { className: "security-subsection" }, [
    el("div", { className: "security-card-head" }, [
      el("div", {}, [
        el("strong", { text: "Bridge Kill-Switch" }),
        el("div", {
          className: "muted tiny",
          text: state.bridgePaused
            ? "Bridge is currently PAUSED. Remote clients are blocked until resumed."
            : "Bridge is active and accepting authenticated clients.",
        }),
      ]),
      el("span", {
        className: "pill tiny " + (state.bridgePaused ? "pill-danger" : "pill-ok"),
        text: state.bridgePaused ? "Paused" : "Active",
      }),
    ]),
    el("div", { className: "row-gap" }, [
      el(
        "button",
        {
          type: "button",
          className: state.bridgePaused ? "btn btn-primary btn-sm" : "btn btn-danger btn-sm",
          onClick: async () => {
            try {
              await api("POST", "/api/bridge/pause", { paused: !state.bridgePaused });
              showToast(state.bridgePaused ? "Remote Bridge resumed." : "Remote Bridge paused.");
              await loadSecurityPanel();
            } catch (err) {
              showToast(err.message);
            }
          },
        },
        [
          svgIcon(state.bridgePaused ? "play" : "pause", 13),
          el("span", { text: state.bridgePaused ? "Resume Bridge" : "Pause Bridge" }),
        ],
      ),
    ]),
  ]);

  const advancedAccordion = el(
    "details",
    {
      id: "advanced-security-accordion",
      className: "card security-accordion",
      ...(state.advancedSecurityOpen ? { open: "" } : {}),
      onToggle: (ev) => {
        state.advancedSecurityOpen = Boolean(ev.target && ev.target.open);
      },
    },
    [
      el("summary", { className: "security-accordion-summary" }, [
        el("div", { className: "row-gap min-w-0" }, [
          el("span", { className: "agent-avatar role-indigo" }, [svgIcon("lock", 15)]),
          el("div", { className: "min-w-0" }, [
            el("strong", { text: "Advanced Security" }),
            el("div", {
              className: "muted tiny",
              text: "6-digit PIN, Owner Password, Passkeys, Comfort Mode & Bridge Kill-Switch",
            }),
          ]),
        ]),
        el("span", { className: "security-accordion-chevron" }, [svgIcon("chevronRight", 15)]),
      ]),
      el("div", { className: "security-accordion-body" }, [
        pinSubsection,
        ownerPwSubsection,
        passkeySubsection,
        comfortSubsection,
        bridgeSubsection,
      ]),
    ],
  );

  // 3. Quick Provider API Key card + 6-provider monochrome glyph grid
  const provCard = el("div", { className: "card stack-sm" });
  const configuredIds = new Set(
    (state.providers || [])
      .filter((p) => p && (p.configured || p.hasApiKey || p.status === "ready" || p.connected))
      .map((p) => String(p.id || p.providerId || "").toLowerCase()),
  );
  provCard.appendChild(
    el("div", { className: "security-card-head" }, [
      el("div", { className: "row-gap" }, [
        el("span", { className: "agent-avatar role-amber" }, [svgIcon("key", 15)]),
        el("div", {}, [
          el("strong", { text: "Quick AI Provider API Key" }),
          el("div", {
            className: "muted tiny",
            text: "Save an encrypted provider API key directly to this host (requires Admin PIN on remote VPS).",
          }),
        ]),
      ]),
      el("span", { className: "tiny mono role-emerald", text: configuredIds.size + " active" }),
    ]),
  );

  let selectedProv = "anthropic";
  let provKeyVal = "";
  const provOptions = [
    ["anthropic", "Anthropic (Claude)"],
    ["openai", "OpenAI"],
    ["gemini", "Google Gemini"],
    ["openrouter", "OpenRouter"],
    ["xai", "xAI (Grok)"],
    ["deepseek", "DeepSeek"],
    ["groq", "Groq"],
  ];
  const provSelect = el(
    "select",
    {
      className: "input",
      onChange: (ev) => { selectedProv = ev.target.value; },
    },
    provOptions.map(([id, label]) => el("option", { value: id, text: label })),
  );
  const provForm = el(
    "form",
    {
      className: "stack-sm",
      onSubmit: async (ev) => {
        ev.preventDefault();
        if (!provKeyVal.trim()) return;
        try {
          await api("POST", "/api/providers/credentials", {
            providerId: selectedProv,
            apiKey: provKeyVal.trim(),
          });
          provKeyVal = "";
          showToast("Saved encrypted API key for " + selectedProv + ".");
          await loadSecurityPanel();
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [
      el("label", { className: "field" }, [el("span", { className: "eyebrow", text: "Provider" }), provSelect]),
      el("label", { className: "field" }, [
        el("span", { className: "eyebrow", text: "API Key" }),
        el("input", {
          type: "password",
          className: "input",
          required: true,
          placeholder: "sk-...",
          onInput: (ev) => { provKeyVal = ev.target.value; },
        }),
      ]),
      el("div", { className: "row-gap" }, [
        el(
          "button",
          { type: "submit", className: "btn btn-primary btn-sm" },
          [svgIcon("check", 13), el("span", { text: "Save API Key" })],
        ),
      ]),
    ],
  );
  provCard.appendChild(provForm);

  const badgeProviders = [
    ["anthropic", "Anthropic"],
    ["openai", "OpenAI"],
    ["gemini", "Gemini"],
    ["xai", "xAI"],
    ["deepseek", "DeepSeek"],
    ["groq", "Groq"],
  ];
  provCard.appendChild(
    el(
      "div",
      { className: "provider-pill-grid" },
      badgeProviders.map(([pid, pname]) => {
        const isOn = configuredIds.has(pid) || configuredIds.has(pname.toLowerCase());
        return el("div", { className: "provider-pill" + (isOn ? " active" : "") }, [
          el("span", { className: "row-gap" }, [providerGlyph(pid, 13), el("span", { text: pname })]),
          el("span", { className: "status-dot " + (isOn ? "status-dot-safe" : "") }),
        ]);
      }),
    ),
  );

  // 4. Connected Devices card with Laptop / Monitor / Smartphone Icons
  const pendingDevs = state.devices.filter((d) => d.status === "pending").length;
  const devCard = el("div", { className: "card stack-sm" }, [
    el("div", { className: "security-card-head" }, [
      el("div", { className: "row-gap" }, [
        svgIcon("monitor", 16),
        el("strong", { text: "Connected Devices (" + state.devices.length + ")" }),
      ]),
      pendingDevs > 0
        ? el("span", { className: "tiny mono prio-high", text: pendingDevs + " pending approval" })
        : el("span", { className: "tiny mono muted", text: "Paired sessions" }),
    ]),
  ]);
  if (state.devices.length === 0) {
    devCard.appendChild(
      el("div", { className: "empty-state-inline" }, [
        svgIcon("laptop", 15),
        el("span", { text: "No registered device sessions yet." }),
      ]),
    );
  } else {
    const devList = el("div", { className: "device-list" });
    for (const dev of state.devices) {
      const actions = [];
      if (dev.status === "pending") {
        actions.push(
          el(
            "button",
            {
              type: "button",
              className: "btn btn-primary btn-xs",
              onClick: async () => {
                try {
                  await api("POST", "/api/auth/devices/" + encodeURIComponent(dev.id) + "/approve", {});
                  showToast("Approved " + dev.deviceName);
                  await loadSecurityPanel();
                } catch (err) {
                  showToast(err.message);
                }
              },
            },
            [svgIcon("check", 12), el("span", { text: "Approve" })],
          ),
        );
      }
      if (dev.status !== "revoked" && !dev.current) {
        actions.push(
          el(
            "button",
            {
              type: "button",
              className: "btn btn-danger btn-xs",
              onClick: async () => {
                try {
                  await revokeDevice(dev.id);
                  showToast("Revoked " + dev.deviceName);
                  await loadSecurityPanel();
                } catch (err) {
                  showToast(err.message);
                }
              },
            },
            [svgIcon("x", 12), el("span", { text: "Revoke" })],
          ),
        );
      }
      if (dev.current) {
        actions.push(el("span", { className: "pill pill-ok tiny mono", text: "Current" }));
      }
      devList.appendChild(
        el("div", { className: "device-row" + (dev.status === "pending" ? " pending" : "") }, [
          el("div", { className: "row-gap min-w-0" }, [
            el("span", { className: "agent-avatar" }, [deviceIcon(dev.platform || dev.deviceName, 15)]),
            el("div", { className: "min-w-0" }, [
              el("div", { className: "fw-600 truncate", text: dev.deviceName + (dev.current ? " (This Browser)" : "") }),
              el("div", {
                className: "tiny mono " + (dev.status === "pending" ? "prio-high" : dev.status === "revoked" ? "prio-urgent" : "muted"),
                text: dev.status + " · " + (dev.platform || "web"),
              }),
            ]),
          ]),
          el("div", { className: "row-gap" }, actions),
        ]),
      );
    }
    devCard.appendChild(devList);
  }

  const leftCol = el("div", { className: "security-col" }, [statusCard, advancedAccordion]);
  const rightCol = el("div", { className: "security-col" }, [provCard, devCard]);
  shell.appendChild(el("div", { className: "security-grid" }, [leftCol, rightCol]));
  panel.appendChild(shell);
}

async function refreshAll() {
  const results = await Promise.all([
    loadOverviewAndBriefs(),
    loadAgentsAndChannels(),
    loadKanban({ preserveLoaded: true }),
    loadSwarmsAndArtifacts(),
    loadInbox(),
    loadInteractions(),
    loadSecurityPanel(),
  ]);
  const errors = results
    .filter((r) => r && typeof r === "object" && r.ok === false && r.error)
    .map((r) => r.error);
  return { ok: errors.length === 0, errors };
}

async function enterConsole(token, remember) {
  const persist = typeof remember === "boolean" ? remember : state.tokenStorage === "local";
  state.token = token;
  state.tokenStorage = persist ? "local" : "session";
  if (persist) {
    localStorage.setItem(STORAGE_TOKEN_KEY, token);
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
  } else {
    sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
    localStorage.removeItem(STORAGE_TOKEN_KEY);
  }
  const info = await api("GET", "/api/info");
  state.hostInfo = info;
  state.adminPinConfigured = info.adminPinConfigured !== false;
  state.hasPasskeys = Boolean(info.hasPasskeys);
  state.bridgePaused = Boolean(info.paused);
  updatePinSetupBanner();
  const hostLabel = (info.hostName || info.name || "SapBot") + " · " + (window.location.host || info.mode || "local") + (info.version ? " · v" + info.version : "");
  $("sidebar-host").textContent = hostLabel;
  const moreHost = $("more-sheet-host");
  const moreMeta = $("more-sheet-meta");
  if (moreHost) moreHost.textContent = info.hostName || info.name || "SapBot Host";
  if (moreMeta) moreMeta.textContent = (window.location.host || "localhost") + " · " + (info.mode || "local").toUpperCase();
  $("auth-view").classList.add("hidden");
  $("console-view").classList.remove("hidden");
  showAuthError("");
  await refreshAll();
  void connectWebSocket();
}

function switchNav(navId) {
  state.activeNav = navId;
  setDrawerOpen(false);
  const titles = {
    overview: "Overview & Daily Brief",
    chat: "Agent Chat",
    channels: "Channels",
    kanban: "Kanban Board",
    swarms: "Swarms & Canvas",
    inbox: "Notifications",
    security: "Security & Setup",
  };
  const pageTitle = $("page-title");
  if (pageTitle) pageTitle.textContent = titles[navId] || "SapBot";
  for (const btn of document.querySelectorAll("[data-nav]")) {
    btn.classList.toggle("active", btn.getAttribute("data-nav") === navId);
  }
  const mobilePrimary = ["overview", "chat", "kanban", "inbox"];
  for (const mBtn of document.querySelectorAll("[data-mobile-nav]")) {
    mBtn.classList.toggle("active", mBtn.getAttribute("data-mobile-nav") === navId);
  }
  const moreBtn = $("mobile-more-btn");
  if (moreBtn) moreBtn.classList.toggle("active", !mobilePrimary.includes(navId));
  for (const id of Object.keys(titles)) {
    const panelEl = $("panel-" + id);
    if (panelEl) panelEl.classList.toggle("hidden", id !== navId);
  }
  renderApprovalsStrip();
  if (navId === "overview") renderOverview();
  if (navId === "channels") markVisibleChannelRead();
}

async function toggleEstopAction(forceRelease = false) {
  if (state.estopBusy) return;
  const release = state.estopEngaged || forceRelease;
  if (release && !window.confirm("Release Emergency Stop and allow queued work to start?")) return;
  state.estopBusy = true;
  try {
    const status = release
      ? await api("DELETE", "/api/estop")
      : await api("POST", "/api/estop", { reason: "Triggered from Web Console", abortActiveRuns: true });
    state.estopEngaged = status.engaged;
    updateEstopBanner();
    if (status.engaged === release) throw new Error("The host did not confirm the change.");
    showToast(release ? "Emergency Stop released." : "Emergency Stop engaged.");
    await loadOverviewAndBriefs();
  } catch (err) {
    showToast(err.message);
  } finally {
    state.estopBusy = false;
  }
}

function wireEvents() {
  document.addEventListener("visibilitychange", () => {
    markVisibleChannelRead();
    if (document.visibilityState === "visible" && state.token && !state.ws) void connectWebSocket();
  });
  if (typeof window.addEventListener === "function") {
    window.addEventListener("online", () => {
      if (state.token && !state.ws) void connectWebSocket();
    });
  }
  setTheme(localStorage.getItem(STORAGE_THEME_KEY) === "light" ? "light" : "dark");

  const menuBtn = $("menu-toggle-btn");
  if (menuBtn) menuBtn.addEventListener("click", () => setDrawerOpen(!state.drawerOpen));
  const moreBtn = $("mobile-more-btn");
  if (moreBtn) moreBtn.addEventListener("click", () => setDrawerOpen(!state.drawerOpen));
  const closeBtn = $("sidebar-close-btn");
  if (closeBtn) closeBtn.addEventListener("click", () => setDrawerOpen(false));
  const backdrop = $("sidebar-backdrop");
  if (backdrop) backdrop.addEventListener("click", () => setDrawerOpen(false));

  for (const btn of document.querySelectorAll("[data-mobile-nav]")) {
    btn.addEventListener("click", () => switchNav(btn.getAttribute("data-mobile-nav")));
  }
  for (const btn of document.querySelectorAll("[data-sheet-nav]")) {
    btn.addEventListener("click", () => switchNav(btn.getAttribute("data-sheet-nav")));
  }

  for (const btn of document.querySelectorAll("[data-toggle-pw]")) {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-toggle-pw");
      const inp = targetId ? $(targetId) : null;
      if (!inp) return;
      const showing = inp.type === "text";
      inp.type = showing ? "password" : "text";
      btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });
  }

  const setupPw = $("setup-password");
  if (setupPw) {
    setupPw.addEventListener("input", (ev) => updatePasswordStrength(ev.target.value));
  }

  const copyCmd = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied: " + text);
    } catch {
      showToast("Clipboard unavailable.");
    }
  };
  const copyPairingBtn = $("copy-pairing-cmd-btn");
  if (copyPairingBtn) {
    copyPairingBtn.addEventListener("click", () => void copyCmd("sapbot-server --print-pairing"));
  }
  for (const btn of document.querySelectorAll("[data-copy-text]")) {
    btn.addEventListener("click", () => void copyCmd(btn.getAttribute("data-copy-text") || ""));
  }

  for (const btn of document.querySelectorAll("[data-auth-tab]")) {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-auth-tab");
      for (const b of document.querySelectorAll("[data-auth-tab]")) {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      }
      $("login-form").classList.toggle("hidden", target !== "login");
      $("setup-form").classList.toggle("hidden", target !== "setup");
      $("token-form").classList.toggle("hidden", target !== "token");
      showAuthError("");
    });
  }

  $("login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    showAuthError("");
    try {
      const res = await api("POST", "/api/auth/login", {
        username: $("login-username").value.trim(),
        password: $("login-password").value,
        deviceName: "Web Console (" + navigator.platform + ")",
      });
      if (res.pendingApproval) {
        showAuthError("Device pending owner approval. Approve this device from an already signed-in SapBot Desktop, Mobile, or Web Console session and retry.");
        return;
      }
      await enterConsole(res.token, Boolean($("login-remember")?.checked));
    } catch (err) {
      showAuthError(err.message);
    }
  });

  const passkeyLoginBtn = $("passkey-login-btn");
  if (passkeyLoginBtn) {
    passkeyLoginBtn.addEventListener("click", async () => {
      showAuthError("");
      passkeyLoginBtn.disabled = true;
      try {
        const res = await signInWithPasskeyFlow();
        if (res.pendingApproval) {
          showAuthError("Device pending owner approval. Approve this device from an existing SapBot session and retry.");
          return;
        }
        await enterConsole(res.token, Boolean($("login-remember")?.checked));
      } catch (err) {
        showAuthError(err.message || "Passkey sign-in failed.");
      } finally {
        passkeyLoginBtn.disabled = false;
      }
    });
  }

  $("setup-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    showAuthError("");
    try {
      const pairingToken = $("setup-pairing").value.trim();
      const res = await api("POST", "/api/auth/setup", {
        username: $("setup-username").value.trim(),
        password: $("setup-password").value,
        deviceName: "Web Console Owner",
        ...(pairingToken ? { pairingToken } : {}),
      });
      await enterConsole(res.token, Boolean($("setup-remember")?.checked));
    } catch (err) {
      showAuthError(err.message);
    }
  });

  $("token-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    showAuthError("");
    const tok = $("token-input").value.trim();
    if (!tok) return;
    try {
      await enterConsole(tok, Boolean($("token-remember")?.checked));
    } catch (err) {
      disconnectSession(err.message);
    }
  });

  const pinBannerBtn = $("pin-setup-banner-btn");
  if (pinBannerBtn) {
    pinBannerBtn.addEventListener("click", () => {
      state.advancedSecurityOpen = true;
      switchNav("security");
      renderSecurityPanel();
    });
  }

  const wsRetryBtn = $("ws-retry-btn");
  if (wsRetryBtn) wsRetryBtn.addEventListener("click", () => void connectWebSocket());

  const estopBannerClear = $("estop-banner-clear-btn");
  if (estopBannerClear) estopBannerClear.addEventListener("click", () => void toggleEstopAction(true));

  const pinModalCancel = $("pin-modal-cancel");
  if (pinModalCancel) pinModalCancel.addEventListener("click", () => closePinPromptModal(null));

  const pinModalPasskeyBtn = $("pin-modal-passkey-btn");
  if (pinModalPasskeyBtn) {
    pinModalPasskeyBtn.addEventListener("click", async () => {
      pinModalPasskeyBtn.disabled = true;
      try {
        const verified = await unlockAdminWithPasskeyFlow();
        closePinPromptModal({ passkeyProofToken: verified.criticalProofToken, sessionUnlocked: Boolean(verified.unlocked) });
      } catch (err) {
        showToast(err.message || "Passkey unlock failed.");
      } finally {
        pinModalPasskeyBtn.disabled = false;
      }
    });
  }

  const pinModalForm = $("pin-modal-form");
  if (pinModalForm) {
    pinModalForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const pinVal = $("pin-modal-input").value.trim();
      if (!pinVal) return;
      try {
        const statusData = await api("POST", "/api/admin/unlock", { pin: pinVal }, { skipPinPrompt: true });
        state.adminUnlockStatus = statusData;
        state.adminPin = pinVal;
        const sideInput = $("admin-pin-input");
        if (sideInput) sideInput.value = pinVal;
        closePinPromptModal({ pin: pinVal, sessionUnlocked: Boolean(statusData?.unlocked) });
      } catch (err) {
        showToast(err.message || "Invalid Admin PIN.");
      }
    });
  }

  for (const btn of document.querySelectorAll("[data-nav]")) {
    btn.addEventListener("click", () => switchNav(btn.getAttribute("data-nav")));
  }

  const adminPinInp = $("admin-pin-input");
  if (adminPinInp) {
    adminPinInp.addEventListener("input", (ev) => {
      state.adminPin = ev.target.value.trim();
    });
  }

  const toggleTheme = () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    setTheme(next);
  };
  const themeBtn = $("theme-toggle-btn");
  if (themeBtn) themeBtn.addEventListener("click", toggleTheme);
  const authThemeBtn = $("auth-theme-toggle-btn");
  if (authThemeBtn) authThemeBtn.addEventListener("click", toggleTheme);
  const sheetDark = $("sheet-theme-dark");
  if (sheetDark) sheetDark.addEventListener("click", () => setTheme("dark"));
  const sheetLight = $("sheet-theme-light");
  if (sheetLight) sheetLight.addEventListener("click", () => setTheme("light"));

  const doLogout = async () => {
    try { await api("POST", "/api/auth/logout", {}); } catch {}
    disconnectSession("");
  };
  const logoutBtn = $("logout-btn");
  if (logoutBtn) logoutBtn.addEventListener("click", () => void doLogout());
  const sheetLogoutBtn = $("sheet-logout-btn");
  if (sheetLogoutBtn) sheetLogoutBtn.addEventListener("click", () => void doLogout());

  const refreshBtn = $("refresh-btn");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      void refreshAll().then((res) => {
        if (res && res.ok === false) {
          showToast("Refresh failed: " + (res.errors[0] || "Some panels could not be updated."));
        } else {
          showToast("Refreshed.");
        }
      });
    });
  }

  const estopBtn = $("estop-btn");
  if (estopBtn) estopBtn.addEventListener("click", () => void toggleEstopAction(false));

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      closePinPromptModal();
      setDrawerOpen(false);
      if (state.briefConfigOpen) {
        state.briefConfigOpen = false;
        renderOverview();
      }
      return;
    }
    if (!state.token || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const tag = (ev.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || ev.target?.isContentEditable) return;
    const map = { "1": "overview", "2": "chat", "3": "channels", "4": "kanban", "5": "swarms", "6": "inbox", "7": "security" };
    if (map[ev.key]) switchNav(map[ev.key]);
  });
}

async function boot() {
  wireEvents();
  try {
    const desc = await fetch("/api/descriptor").then((r) => r.json());
    state.descriptor = desc;
    $("host-meta").textContent =
      (desc.name || desc.hostName || "SapBot Host") +
      " · v" +
      (desc.version || "0.12.0") +
      " · " +
      (desc.authConfigured === false ? "Setup Required" : (desc.mode || "local").toUpperCase());
    const dot = $("host-meta-dot");
    if (dot && desc.authConfigured === false) {
      dot.className = "status-dot status-dot-warn";
    }
    const isRemoteHost =
      desc.mode === "vps" ||
      !["localhost", "127.0.0.1", "::1"].includes(String(window.location.hostname || "").toLowerCase());
    if (isRemoteHost) {
      const lbl = $("setup-pairing-label");
      const inp = $("setup-pairing");
      const hint = $("setup-pairing-hint");
      if (lbl) lbl.textContent = "Bootstrap Pairing Token (required for remote VPS)";
      if (inp) {
        inp.required = true;
        inp.placeholder = "Paste pairing token from sapbot-server --print-pairing";
      }
      if (hint) hint.classList.remove("hidden");
    }
    if (desc.authConfigured === false) {
      const setupBtn = document.querySelector('[data-auth-tab="setup"]');
      if (setupBtn) setupBtn.click();
    } else if (webauthnSupported()) {
      fetch("/api/auth/passkeys/status")
        .then((r) => (r.ok ? r.json() : null))
        .then((pkStatus) => {
          if (pkStatus && pkStatus.hasPasskeys) {
            state.hasPasskeys = true;
            const pkBtn = $("passkey-login-btn");
            if (pkBtn) pkBtn.classList.remove("hidden");
          }
        })
        .catch(() => {});
    }
  } catch {
    $("host-meta").textContent = "SapBot Host";
  }

  if (state.token) {
    try {
      await enterConsole(state.token, state.tokenStorage === "local");
    } catch {
      disconnectSession("");
    }
  }
}

void boot();
`;

/**
 * Serves the self-contained SapBot Hosted Web Dashboard directly from `@sapbot/server`
 * on `GET /` and `GET /dashboard` (with strict CSP & no unauthenticated API exposure).
 */
export function handlePublicWebDashboardRoutes(ctx: PreAuthRouteContext): boolean {
  if (ctx.method !== "GET" && ctx.method !== "HEAD") return false;
  if (!isWebDashboardEnabled()) return false;

  if (ctx.pathname === "/" || ctx.pathname === "/dashboard" || ctx.pathname === "/dashboard/") {
    writeDashboardAsset(ctx, "text/html; charset=utf-8", ctx.method === "HEAD" ? "" : WEB_DASHBOARD_HTML);
    return true;
  }

  if (ctx.pathname === "/dashboard/app.css") {
    writeDashboardAsset(ctx, "text/css; charset=utf-8", ctx.method === "HEAD" ? "" : WEB_DASHBOARD_CSS);
    return true;
  }

  if (ctx.pathname === "/dashboard/app.js") {
    writeDashboardAsset(
      ctx,
      "application/javascript; charset=utf-8",
      ctx.method === "HEAD" ? "" : WEB_DASHBOARD_JS,
    );
    return true;
  }

  return false;
}
