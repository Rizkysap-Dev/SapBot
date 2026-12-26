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

const state = {
  token: localStorage.getItem(STORAGE_TOKEN_KEY) || sessionStorage.getItem(STORAGE_TOKEN_KEY) || "",
  adminPin: "",
  hostInfo: null,
  adminPinConfigured: true,
  bridgePaused: false,
  devices: [],
  providers: [],
  descriptor: null,
  activeNav: "overview",
  drawerOpen: false,
  inspectorCollapsed: false,
  ws: null,
  wsReconnectTimer: null,
  wsReconnectAttempts: 0,
  estopEngaged: false,
  confirmEstop: false,
  overview: null,
  briefs: [],
  briefConfig: null,
  selectedBriefId: null,
  briefConfigOpen: false,
  confirmDeleteBriefId: null,
  agents: [],
  selectedAgentId: null,
  threads: [],
  selectedThreadId: null,
  confirmDeleteThreadId: null,
  messages: [],
  streamingByThread: {},
  stagedAttachments: [],
  sendingChat: false,
  channels: [],
  selectedChannelId: null,
  channelMessages: [],
  projects: [],
  selectedProjectId: "all",
  issues: [],
  confirmDeleteIssueId: null,
  swarms: [],
  artifacts: [],
  expandedArtifactIds: {},
  notifications: [],
  unreadCount: 0,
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

async function api(method, path, body) {
  const headers = { Accept: "application/json" };
  if (state.token) headers.Authorization = "Bearer " + state.token;
  if (state.adminPin) headers["X-SapBot-Admin-Pin"] = state.adminPin;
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
    data = { raw: text };
  }
  if (!res.ok) {
    if (res.status === 401 && state.token) {
      disconnectSession("Session expired or unauthorized. Please sign in again.");
    }
    const errMsg = data.error || "Request failed (" + res.status + ")";
    if (res.status === 403 && /admin pin/i.test(errMsg)) {
      if (/not configured/i.test(errMsg)) {
        state.adminPinConfigured = false;
        updatePinSetupBanner();
        switchNav("security");
      } else {
        openPinPromptModal(errMsg);
      }
    }
    throw new Error(errMsg);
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
  state.token = "";
  localStorage.removeItem(STORAGE_TOKEN_KEY);
  sessionStorage.removeItem(STORAGE_TOKEN_KEY);
  setDrawerOpen(false);
  if (state.ws) {
    try { state.ws.close(); } catch {}
    state.ws = null;
  }
  clearTimeout(state.wsReconnectTimer);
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

async function connectWebSocket() {
  if (!state.token) return;
  if (state.ws) {
    try { state.ws.close(); } catch {}
    state.ws = null;
  }
  try {
    const ticketRes = await api("POST", "/api/auth/ws-ticket", {});
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(proto + "//" + location.host + "/ws?ticket=" + encodeURIComponent(ticketRes.ticket));
    state.ws = ws;
    ws.onopen = () => {
      state.wsReconnectAttempts = 0;
      updateWsUi("live");
    };
    ws.onmessage = (ev) => {
      try {
        handleWsEvent(JSON.parse(ev.data));
      } catch {}
    };
    ws.onclose = () => {
      if (state.token) {
        state.wsReconnectAttempts += 1;
        updateWsUi("reconnecting", state.wsReconnectAttempts);
        clearTimeout(state.wsReconnectTimer);
        state.wsReconnectTimer = setTimeout(() => void connectWebSocket(), 4000);
      } else {
        updateWsUi("http");
      }
    };
  } catch {
    updateWsUi("http");
  }
}

function handleWsEvent(event) {
  if (!event || typeof event.type !== "string") return;
  if (event.type === "message.delta" && event.threadId) {
    const tid = event.threadId;
    const mid = event.messageId || "streaming";
    if (!state.streamingByThread[tid]) state.streamingByThread[tid] = {};
    state.streamingByThread[tid][mid] = (state.streamingByThread[tid][mid] || "") + (event.delta || "");
    if (tid === state.selectedThreadId && state.activeNav === "chat") {
      renderChatMessagesOnly();
    }
  } else if (event.type === "message.completed" || event.type === "message.created") {
    if (event.threadId && state.streamingByThread[event.threadId]) {
      delete state.streamingByThread[event.threadId];
    }
    if (event.threadId && event.threadId === state.selectedThreadId) {
      void loadThreadMessages(state.selectedThreadId, true);
    }
  } else if (event.type === "notification.created") {
    void loadInbox();
  } else if (event.type === "brief.created") {
    void loadOverviewAndBriefs();
  } else if (event.type === "interaction.requested" || event.type === "interaction.resolved") {
    void loadInteractions();
  } else if (event.type === "channel.message.created" && event.channelId === state.selectedChannelId) {
    void loadChannelMessages(state.selectedChannelId, true);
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
    btn.textContent = state.confirmEstop ? "Confirm Engage ESTOP" : "Engage ESTOP";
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

function renderApprovalsStrip() {
  const strip = $("approvals-strip");
  if (!strip) return;
  strip.textContent = "";
  const pending = state.interactions.filter((item) => item.status === "pending");
  if (pending.length === 0) {
    strip.classList.add("hidden");
    return;
  }
  strip.classList.remove("hidden");

  for (const req of pending.slice(0, 5)) {
    const summary = req.actionSummary || req.summary || req.description || req.title || req.toolName || req.kind;
    const card = el("div", { className: "approval-card" }, [
      el("div", { className: "approval-row" }, [
        el("div", {}, [
          el("strong", { text: "Action Required (" + req.kind + "): " }),
          el("span", { text: summary }),
        ]),
      ]),
    ]);

    if (req.kind === "request_api_key") {
      const secretInput = el("input", {
        type: "password",
        className: "input",
        placeholder: "Enter " + (req.keyName || "API key / secret") + "...",
      });
      card.appendChild(
        el("div", { className: "row-gap" }, [
          secretInput,
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: "Save & Approve",
            onClick: () => {
              const secretValue = secretInput.value.trim();
              if (!secretValue) {
                showToast("Enter a secret value first.");
                return;
              }
              void resolveInteraction(req.id, { approved: true, secretValue }, "Secret submitted.");
            },
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Deny",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Secret request denied."),
          }),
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
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: "Submit Answers",
            onClick: () => void resolveInteraction(req.id, { approved: true, answers }, "Answers submitted."),
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Cancel",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Question cancelled."),
          }),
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
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: req.submitLabel || "Submit",
            onClick: () => void resolveInteraction(req.id, { approved: true, answers }, "Form submitted."),
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Cancel",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Form cancelled."),
          }),
        ]),
      );
    } else if (req.kind === "connect_service") {
      let secretVal = "";
      const cBox = el("div", { className: "stack-sm" });
      if (req.authorizeUrl && isSafeHref(req.authorizeUrl)) {
        cBox.appendChild(
          el("a", {
            href: req.authorizeUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            className: "btn btn-secondary btn-sm",
            text: "Open Authorization Link",
          }),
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
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: req.confirmLabel || "Connect Service",
            onClick: () =>
              void resolveInteraction(
                req.id,
                { approved: true, ...(secretVal.trim() ? { secretValue: secretVal.trim() } : {}) },
                "Service connection submitted.",
              ),
          }),
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: req.cancelLabel || "Cancel",
            onClick: () => void resolveInteraction(req.id, { approved: false }, "Connection cancelled."),
          }),
        ]),
      );
    } else {
      const actions = [
        el("button", {
          type: "button",
          className: "btn btn-primary btn-sm",
          text: req.confirmLabel || "Approve",
          onClick: () => void resolveInteraction(req.id, { approved: true }, "Approved."),
        }),
      ];
      if (req.kind === "permission" && req.allowAlways !== false) {
        actions.push(
          el("button", {
            type: "button",
            className: "btn btn-secondary btn-sm",
            text: "Always Allow",
            onClick: () => void resolveInteraction(req.id, { approved: true, alwaysAllow: true }, "Approved (Always Allow)."),
          }),
        );
      }
      actions.push(
        el("button", {
          type: "button",
          className: "btn btn-danger btn-sm",
          text: req.cancelLabel || "Deny",
          onClick: () => void resolveInteraction(req.id, { approved: false }, "Denied."),
        }),
      );
      card.appendChild(el("div", { className: "row-gap" }, actions));
    }

    strip.appendChild(card);
  }
}

function renderOverview() {
  const panel = $("panel-overview");
  panel.textContent = "";
  const ov = state.overview;
  const ovAgents = Array.isArray(ov?.agents) ? ov.agents : state.agents;
  const runningCount = ovAgents.filter((a) => a.status === "running").length;
  const pendingCount = state.interactions.filter((i) => i.status === "pending").length;
  const openIssues = state.issues.filter((i) => i.status !== "done").length;

  const selectedBrief =
    state.briefs.find((b) => b.id === state.selectedBriefId) || state.briefs[0] || null;
  if (selectedBrief && state.selectedBriefId !== selectedBrief.id) {
    state.selectedBriefId = selectedBrief.id;
  }

  const spend30d = Number(ov?.budget?.spentUsd ?? selectedBrief?.stats?.spend30dUsd ?? 0);
  const spend24h = selectedBrief ? Number(selectedBrief.stats?.spend24hUsd || 0) : null;

  panel.appendChild(
    el("div", { className: "kpi-grid" }, [
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "Agents (Running / Total)" }),
        el("div", { className: "kpi-value", text: runningCount + " / " + ovAgents.length }),
      ]),
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "Pending Approvals" }),
        el("div", { className: "kpi-value", text: String(pendingCount) }),
      ]),
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "Open Kanban Issues" }),
        el("div", { className: "kpi-value", text: String(openIssues) }),
      ]),
      el("div", { className: "card" }, [
        el("div", { className: "kpi-label", text: "Monthly Budget Spend" }),
        el("div", { className: "kpi-value", text: "$" + spend30d.toFixed(2) }),
        spend24h !== null
          ? el("div", { className: "kpi-sub", text: "Last 24h: $" + spend24h.toFixed(2) })
          : null,
      ]),
    ]),
  );

  const briefControls = [
    el("button", {
      type: "button",
      className: "btn btn-secondary btn-sm",
      text: state.briefConfigOpen ? "Hide Schedule" : "Schedule Settings",
      onClick: () => {
        state.briefConfigOpen = !state.briefConfigOpen;
        renderOverview();
      },
    }),
    el("button", {
      type: "button",
      className: "btn btn-primary btn-sm",
      text: "Generate Brief Now",
      onClick: async () => {
        try {
          const res = await api("POST", "/api/briefs/generate", { kind: "manual", deliver: true });
          if (res.brief?.id) state.selectedBriefId = res.brief.id;
          showToast("Daily Brief generated.");
          await loadOverviewAndBriefs();
        } catch (err) {
          showToast(err.message);
        }
      },
    }),
  ];

  const briefCard = el("div", { className: "card stack-sm" }, [
    el("div", { className: "row-between" }, [
      el("h3", { text: selectedBrief ? selectedBrief.title : "Chief-of-Staff Daily Brief" }),
      el("div", { className: "row-gap" }, briefControls),
    ]),
  ]);

  if (state.briefConfigOpen && state.briefConfig) {
    const cfg = state.briefConfig;
    const enabledChk = el("input", { type: "checkbox", checked: Boolean(cfg.enabled) });
    const eveningChk = el("input", { type: "checkbox", checked: Boolean(cfg.eveningEnabled) });
    const inboxChk = el("input", { type: "checkbox", checked: cfg.deliverToInbox !== false });
    const morningHour = el("input", { type: "number", min: 0, max: 23, className: "input", value: cfg.hour ?? 8 });
    const morningMin = el("input", { type: "number", min: 0, max: 59, className: "input", value: cfg.minute ?? 0 });
    const eveningHour = el("input", { type: "number", min: 0, max: 23, className: "input", value: cfg.eveningHour ?? 18 });
    const eveningMin = el("input", { type: "number", min: 0, max: 59, className: "input", value: cfg.eveningMinute ?? 0 });
    const tzInput = el("input", { type: "text", className: "input", value: cfg.timezone || "local", placeholder: "Asia/Jakarta or local" });
    const langSel = el("select", { className: "input" }, [
      el("option", { value: "en", text: "English (en)" }),
      el("option", { value: "id", text: "Indonesian (id)" }),
    ]);
    langSel.value = cfg.language === "id" ? "id" : "en";

    const configForm = el(
      "form",
      {
        className: "stack-sm",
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
              language: langSel.value,
              deliverToInbox: inboxChk.checked,
            });
            state.briefConfig = res.config || state.briefConfig;
            showToast("Daily Brief schedule saved.");
            renderOverview();
          } catch (err) {
            showToast(err.message);
          }
        },
      },
      [
        el("div", { className: "brief-config-grid" }, [
          el("label", { className: "field-inline" }, [enabledChk, el("span", { text: "Enable Morning Brief" })]),
          el("label", { className: "field-inline" }, [eveningChk, el("span", { text: "Enable Evening Recap" })]),
          el("label", { className: "field-inline" }, [inboxChk, el("span", { text: "Deliver to Inbox" })]),
          el("label", { className: "field" }, [el("span", { text: "Morning Hour (0-23)" }), morningHour]),
          el("label", { className: "field" }, [el("span", { text: "Morning Minute (0-59)" }), morningMin]),
          el("label", { className: "field" }, [el("span", { text: "Evening Hour (0-23)" }), eveningHour]),
          el("label", { className: "field" }, [el("span", { text: "Evening Minute (0-59)" }), eveningMin]),
          el("label", { className: "field" }, [el("span", { text: "Timezone (IANA / local)" }), tzInput]),
          el("label", { className: "field" }, [el("span", { text: "Brief Language" }), langSel]),
        ]),
        el("div", { className: "row-gap" }, [
          el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Save Schedule" }),
        ]),
      ],
    );
    briefCard.appendChild(configForm);
  }

  if (state.briefs.length > 0) {
    const historySel = el(
      "select",
      {
        className: "input input-sm",
        onChange: (ev) => {
          state.selectedBriefId = ev.target.value;
          state.confirmDeleteBriefId = null;
          renderOverview();
        },
      },
      state.briefs.map((b) => {
        const opt = el("option", {
          value: b.id,
          text: new Date(b.createdAt).toLocaleString() + " · " + b.kind + " · " + b.title,
        });
        if (selectedBrief && b.id === selectedBrief.id) opt.selected = true;
        return opt;
      }),
    );

    const isConfirming = selectedBrief && state.confirmDeleteBriefId === selectedBrief.id;
    briefCard.appendChild(
      el("div", { className: "row-between" }, [
        historySel,
        selectedBrief
          ? el("button", {
              type: "button",
              className: "btn btn-danger btn-sm",
              text: isConfirming ? "Confirm Delete Brief" : "Delete Brief",
              onClick: async () => {
                if (!isConfirming) {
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
            })
          : null,
      ]),
    );
  }

  if (selectedBrief) {
    briefCard.appendChild(el("div", { className: "muted tiny", text: new Date(selectedBrief.createdAt).toLocaleString() }));
    briefCard.appendChild(renderRichContent(selectedBrief.markdown));
  } else {
    briefCard.appendChild(
      el("p", {
        className: "muted",
        text: "No Daily Brief generated yet. Click Generate Brief Now for an instant executive snapshot.",
      }),
    );
  }
  panel.appendChild(briefCard);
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

async function sendChatText(content, attachmentPaths = []) {
  if (!state.selectedAgentId) return;
  const trimmed = String(content || "").trim();
  if (!trimmed && attachmentPaths.length === 0) return;
  state.sendingChat = true;
  renderChatToolbarStatus();
  try {
    const res = await api("POST", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/messages", {
      threadId: state.selectedThreadId || undefined,
      content: trimmed || "Attached files.",
      ...(attachmentPaths.length > 0 ? { attachmentPaths } : {}),
    });
    const resolvedThreadId = res.thread?.id || res.userMessage?.threadId || state.selectedThreadId;
    const isNewThread = resolvedThreadId && resolvedThreadId !== state.selectedThreadId;
    if (resolvedThreadId) {
      state.selectedThreadId = resolvedThreadId;
    }
    if (isNewThread) {
      const tRes = await api("GET", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/threads").catch(() => ({
        threads: state.threads,
      }));
      state.threads = tRes.threads || [];
      renderChat();
    }
    if (state.selectedThreadId) {
      await loadThreadMessages(state.selectedThreadId, true);
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    state.sendingChat = false;
    renderChatToolbarStatus();
  }
}

function renderChatToolbarStatus() {
  const pill = $("chat-stream-pill");
  const stopBtn = $("chat-stop-btn");
  const activeDrafts = state.selectedThreadId ? state.streamingByThread[state.selectedThreadId] : null;
  const isStreaming = Boolean(state.sendingChat || (activeDrafts && Object.keys(activeDrafts).length > 0));
  if (pill) {
    pill.textContent = isStreaming ? "Streaming..." : "Ready";
    pill.className = "pill " + (isStreaming ? "pill-warn" : "pill-muted");
  }
  if (stopBtn) {
    stopBtn.classList.toggle("hidden", !isStreaming);
  }
}

function renderChatMessagesOnly() {
  const msgBox = $("chat-messages-box");
  if (!msgBox) {
    renderChat();
    return;
  }
  const nearBottom = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight < 120;
  msgBox.textContent = "";

  if (!state.selectedAgentId) {
    msgBox.appendChild(el("div", { className: "muted", text: "Select an agent to start chatting." }));
    renderChatToolbarStatus();
    return;
  }

  if (state.messages.length === 0) {
    msgBox.appendChild(el("div", { className: "muted", text: "No messages in this thread yet. Send a prompt below." }));
  }

  const handleUiAction = async (payload) => {
    await sendChatText("UI Action (" + payload.actionId + "): " + JSON.stringify(payload.values));
  };

  for (const msg of state.messages) {
    const bubble = el("div", { className: "msg" + (msg.role === "user" ? " user" : "") }, [
      el("div", { className: "msg-meta", text: msg.role + " · " + new Date(msg.createdAt).toLocaleTimeString() }),
      renderRichContent(msg.content || "", handleUiAction),
    ]);
    const attNode = buildMessageAttachmentsNode(msg.attachments);
    if (attNode) bubble.appendChild(attNode);
    msgBox.appendChild(bubble);
  }

  const threadDrafts = state.selectedThreadId ? state.streamingByThread[state.selectedThreadId] || {} : {};
  for (const draft of Object.values(threadDrafts)) {
    if (!draft) continue;
    msgBox.appendChild(
      el("div", { className: "msg" }, [
        el("div", { className: "msg-meta", text: "assistant · streaming..." }),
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
  const strip = $("chat-staged-strip");
  if (!strip) return;
  strip.textContent = "";
  strip.classList.toggle("hidden", state.stagedAttachments.length === 0);
  for (const att of state.stagedAttachments) {
    strip.appendChild(
      el("button", {
        type: "button",
        className: "att-chip",
        text: att.fileName + " ×",
        onClick: () => {
          state.stagedAttachments = state.stagedAttachments.filter((item) => item.filePath !== att.filePath);
          renderStagedAttachmentsStrip();
        },
      }),
    );
  }
}

function renderChat() {
  const panel = $("panel-chat");
  const prevInput = $("chat-composer-input");
  const preservedDraft = prevInput ? prevInput.value : "";
  const hadFocus = prevInput && document.activeElement === prevInput;

  panel.textContent = "";
  const left = el("div", { className: "list-col" });
  if (state.agents.length === 0) {
    left.appendChild(el("div", { className: "card muted", text: "No agents configured yet." }));
  }
  for (const ag of state.agents) {
    left.appendChild(
      el(
        "button",
        {
          type: "button",
          className: "list-btn" + (ag.id === state.selectedAgentId ? " active" : ""),
          onClick: () => void selectAgent(ag.id),
        },
        [
          el("div", { text: ag.name }),
          el("div", { className: "muted tiny", text: ag.model + " · " + ag.status }),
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
        state.selectedThreadId = ev.target.value || null;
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
          if (!state.selectedAgentId) return;
          try {
            const res = await api("POST", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/threads", {
              title: "Web Thread " + new Date().toLocaleTimeString(),
            });
            if (res.thread) {
              state.threads = [res.thread, ...state.threads];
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
        ? el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: confirmingDel ? "Confirm Delete" : "Delete Thread",
            onClick: async () => {
              if (!confirmingDel) {
                state.confirmDeleteThreadId = state.selectedThreadId;
                renderChat();
                return;
              }
              try {
                await api("DELETE", "/api/threads/" + encodeURIComponent(state.selectedThreadId));
                state.confirmDeleteThreadId = null;
                showToast("Thread deleted.");
                await selectAgent(state.selectedAgentId);
              } catch (err) {
                showToast(err.message);
              }
            },
          })
        : null,
    ]),
    el("div", { className: "row-gap" }, [
      el("span", { id: "chat-stream-pill", className: "pill pill-muted", text: "Ready" }),
      el("button", {
        id: "chat-stop-btn",
        type: "button",
        className: "btn btn-danger btn-sm hidden",
        text: "Stop",
        onClick: async () => {
          if (!state.selectedAgentId) return;
          try {
            await api("POST", "/api/agents/" + encodeURIComponent(state.selectedAgentId) + "/abort", {});
            if (state.selectedThreadId) delete state.streamingByThread[state.selectedThreadId];
            state.sendingChat = false;
            showToast("Aborted agent run.");
            renderChatMessagesOnly();
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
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
        if (res.attachment?.filePath) {
          state.stagedAttachments.push({
            fileName: res.attachment.fileName || file.name,
            filePath: res.attachment.filePath,
          });
          renderStagedAttachmentsStrip();
          showToast("Attached " + file.name);
        }
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  const input = el("input", {
    id: "chat-composer-input",
    type: "text",
    className: "input",
    value: preservedDraft,
    placeholder: state.selectedAgentId ? "Send a message to this agent..." : "Select an agent first",
  });

  const sendForm = el(
    "form",
    {
      className: "chat-composer",
      onSubmit: async (ev) => {
        ev.preventDefault();
        const content = input.value.trim();
        const paths = state.stagedAttachments.map((a) => a.filePath);
        if ((!content && paths.length === 0) || !state.selectedAgentId) return;
        input.value = "";
        state.stagedAttachments = [];
        renderStagedAttachmentsStrip();
        await sendChatText(content, paths);
      },
    },
    [
      fileInput,
      el("button", {
        type: "button",
        className: "btn btn-secondary btn-sm",
        text: "Attach",
        disabled: !state.selectedAgentId,
        onClick: () => fileInput.click(),
      }),
      input,
      el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Send" }),
    ],
  );

  const composerWrap = el("div", { className: "composer-wrap" }, [
    el("div", { id: "chat-staged-strip", className: "staged-strip hidden" }),
    sendForm,
  ]);

  const right = el("div", { className: "chat-shell" }, [toolbar, msgBox, composerWrap]);
  panel.appendChild(el("div", { className: "split-grid" }, [left, right]));
  renderStagedAttachmentsStrip();
  renderChatMessagesOnly();
  if (hadFocus) input.focus();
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

  if (state.channelMessages.length === 0) {
    msgBox.appendChild(el("div", { className: "muted", text: "No messages in this channel yet." }));
  }
  for (const msg of state.channelMessages) {
    const bubble = el("div", { className: "msg" + (msg.senderType === "user" ? " user" : "") }, [
      el("div", { className: "msg-meta", text: msg.senderName + " · " + new Date(msg.createdAt).toLocaleTimeString() }),
      renderRichContent(msg.content || "", handleUiAction),
    ]);
    const attNode = buildMessageAttachmentsNode(msg.attachments);
    if (attNode) bubble.appendChild(attNode);
    msgBox.appendChild(bubble);
  }
  if (nearBottom) {
    msgBox.scrollTop = msgBox.scrollHeight;
  }
}

function renderChannels() {
  const panel = $("panel-channels");
  const prevInput = $("channel-composer-input");
  const preservedDraft = prevInput ? prevInput.value : "";
  const hadFocus = prevInput && document.activeElement === prevInput;

  panel.textContent = "";
  const left = el("div", { className: "list-col" });
  if (state.channels.length === 0) {
    left.appendChild(el("div", { className: "card muted", text: "No collaboration channels yet." }));
  }
  for (const ch of state.channels) {
    left.appendChild(
      el(
        "button",
        {
          type: "button",
          className: "list-btn" + (ch.id === state.selectedChannelId ? " active" : ""),
          onClick: () => void selectChannel(ch.id),
        },
        [
          el("div", { text: "#" + ch.name }),
          el("div", { className: "muted tiny", text: ch.topic || ch.status }),
        ],
      ),
    );
  }

  const msgBox = el("div", { id: "channel-messages-box", className: "chat-messages" });

  const input = el("input", {
    id: "channel-composer-input",
    type: "text",
    className: "input",
    value: preservedDraft,
    placeholder: state.selectedChannelId ? "Message #channel (use @AgentName)..." : "Select a channel first",
  });
  const sendForm = el(
    "form",
    {
      className: "chat-composer",
      onSubmit: async (ev) => {
        ev.preventDefault();
        const content = input.value.trim();
        if (!content || !state.selectedChannelId) return;
        input.value = "";
        try {
          await api("POST", "/api/channels/" + encodeURIComponent(state.selectedChannelId) + "/messages", {
            content,
          });
          await loadChannelMessages(state.selectedChannelId, true);
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [
      input,
      el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Send" }),
    ],
  );

  const right = el("div", { className: "chat-shell" }, [msgBox, el("div", { className: "composer-wrap" }, [sendForm])]);
  panel.appendChild(el("div", { className: "split-grid" }, [left, right]));
  renderChannelMessagesOnly();
  if (hadFocus) input.focus();
}

function renderKanban() {
  const panel = $("panel-kanban");
  panel.textContent = "";

  const projFilter = el(
    "select",
    {
      className: "input input-sm",
      onChange: (ev) => {
        state.selectedProjectId = ev.target.value;
        renderKanban();
      },
    },
    [
      el("option", { value: "all", text: "All Projects (" + state.issues.length + ")" }),
      ...state.projects.map((p) => el("option", { value: p.id, text: p.name })),
    ],
  );
  projFilter.value = state.selectedProjectId;

  const titleInput = el("input", { type: "text", className: "input", placeholder: "New issue title..." });
  const prioritySel = el("select", { className: "input input-sm" }, [
    el("option", { value: "low", text: "Low" }),
    el("option", { value: "medium", text: "Medium" }),
    el("option", { value: "high", text: "High" }),
    el("option", { value: "urgent", text: "Urgent" }),
  ]);
  prioritySel.value = "medium";

  const createBar = el(
    "form",
    {
      className: "card row-gap",
      onSubmit: async (ev) => {
        ev.preventDefault();
        const title = titleInput.value.trim();
        if (!title) return;
        titleInput.value = "";
        try {
          const targetProjectId =
            state.selectedProjectId !== "all" ? state.selectedProjectId : state.projects[0]?.id || null;
          await api("POST", "/api/issues", {
            projectId: targetProjectId,
            title,
            status: "backlog",
            priority: prioritySel.value,
          });
          showToast("Issue created.");
          await loadKanban();
        } catch (err) {
          showToast(err.message);
        }
      },
    },
    [
      projFilter,
      titleInput,
      prioritySel,
      el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Add Issue" }),
    ],
  );
  panel.appendChild(createBar);

  const visibleIssues =
    state.selectedProjectId === "all"
      ? state.issues
      : state.issues.filter((i) => i.projectId === state.selectedProjectId);

  const columns = ["backlog", "in_progress", "review", "blocked", "done"];
  const grid = el("div", { className: "kanban-grid" });
  for (const status of columns) {
    const colIssues = visibleIssues.filter((i) => i.status === status);
    const col = el("div", { className: "kanban-col" }, [
      el("div", { className: "row-between" }, [
        el("strong", { text: status.replace("_", " ").toUpperCase() }),
        el("span", { className: "pill pill-muted", text: String(colIssues.length) }),
      ]),
    ]);
    for (const issue of colIssues) {
      const sel = el("select", {
        className: "input",
        onChange: async (ev) => {
          try {
            await api("PATCH", "/api/issues/" + encodeURIComponent(issue.id), { status: ev.target.value });
            await loadKanban();
          } catch (err) {
            showToast(err.message);
          }
        },
      });
      for (const opt of columns) {
        const o = el("option", { value: opt, text: opt });
        if (opt === issue.status) o.selected = true;
        sel.appendChild(o);
      }
      const confirmingDel = state.confirmDeleteIssueId === issue.id;
      col.appendChild(
        el("div", { className: "issue-card" }, [
          el("div", { text: issue.title }),
          el("div", { className: "row-between" }, [
            el("span", { className: "muted tiny", text: "Priority: " + issue.priority }),
            el("button", {
              type: "button",
              className: "btn btn-danger btn-xs",
              text: confirmingDel ? "Confirm" : "Delete",
              onClick: async () => {
                if (!confirmingDel) {
                  state.confirmDeleteIssueId = issue.id;
                  renderKanban();
                  return;
                }
                try {
                  await api("DELETE", "/api/issues/" + encodeURIComponent(issue.id));
                  state.confirmDeleteIssueId = null;
                  showToast("Issue deleted.");
                  await loadKanban();
                } catch (err) {
                  showToast(err.message);
                }
              },
            }),
          ]),
          sel,
        ]),
      );
    }
    grid.appendChild(col);
  }
  panel.appendChild(grid);
}

function renderSwarmsAndArtifacts() {
  const panel = $("panel-swarms");
  panel.textContent = "";

  const swarmCard = el("div", { className: "card stack-sm" }, [
    el("h3", { text: "Swarm Sessions (" + state.swarms.length + ")" }),
  ]);
  if (state.swarms.length === 0) {
    swarmCard.appendChild(el("p", { className: "muted", text: "No Swarm sessions yet." }));
  } else {
    for (const sw of state.swarms.slice(0, 15)) {
      swarmCard.appendChild(
        el("div", { className: "issue-card" }, [
          el("div", { className: "row-between" }, [
            el("strong", { text: sw.title }),
            el("span", { className: "pill pill-muted", text: sw.status }),
          ]),
          el("div", { className: "muted tiny", text: sw.goal || "" }),
        ]),
      );
    }
  }
  panel.appendChild(swarmCard);

  const artCard = el("div", { className: "card stack-sm" }, [
    el("h3", { text: "Canvas Artifacts (" + state.artifacts.length + ")" }),
  ]);
  if (state.artifacts.length === 0) {
    artCard.appendChild(el("p", { className: "muted", text: "No Canvas artifacts created yet." }));
  } else {
    for (const art of state.artifacts.slice(0, 15)) {
      const fullContent = art.content || "";
      const isExpanded = Boolean(state.expandedArtifactIds[art.id]);
      const isLong = fullContent.length > 1000;
      const preview = isExpanded ? fullContent : fullContent.slice(0, 1000) + (isLong ? "\\n..." : "");
      artCard.appendChild(
        el("div", { className: "issue-card" }, [
          el("div", { className: "row-between" }, [
            el("strong", { text: art.title }),
            el("div", { className: "row-gap" }, [
              el("span", { className: "pill pill-muted", text: art.kind + " · v" + (art.version || 1) }),
              el("button", {
                type: "button",
                className: "btn btn-secondary btn-xs",
                text: "Copy",
                onClick: async () => {
                  try {
                    await navigator.clipboard.writeText(fullContent);
                    showToast("Artifact copied.");
                  } catch {
                    showToast("Clipboard unavailable.");
                  }
                },
              }),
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
  panel.appendChild(artCard);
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
  panel.appendChild(
    el("div", { className: "card row-between" }, [
      el("h3", { text: "Notifications (" + state.unreadCount + " unread)" }),
      el("button", {
        type: "button",
        className: "btn btn-secondary btn-sm",
        text: "Mark All Read",
        onClick: async () => {
          try {
            await api("POST", "/api/notifications/read-all", {});
            await loadInbox();
          } catch (err) {
            showToast(err.message);
          }
        },
      }),
    ]),
  );
  if (state.notifications.length === 0) {
    panel.appendChild(el("div", { className: "card muted", text: "Inbox is empty." }));
    return;
  }
  for (const n of state.notifications) {
    panel.appendChild(
      el("div", { className: "card stack-sm" }, [
        el("div", { className: "row-between" }, [
          el("strong", { text: n.title }),
          el("span", { className: "pill " + (n.readAt ? "pill-muted" : "pill-warn"), text: n.readAt ? "Read" : n.severity }),
        ]),
        renderRichContent(n.body),
        el("div", { className: "muted tiny", text: new Date(n.createdAt).toLocaleString() }),
      ]),
    );
  }
}

async function selectAgent(agentId) {
  state.selectedAgentId = agentId;
  state.confirmDeleteThreadId = null;
  try {
    const res = await api("GET", "/api/agents/" + encodeURIComponent(agentId) + "/threads");
    state.threads = res.threads || [];
    state.selectedThreadId = state.threads[0]?.id || null;
    if (state.selectedThreadId) {
      const mRes = await api("GET", "/api/threads/" + encodeURIComponent(state.selectedThreadId) + "/messages");
      state.messages = mRes.messages || [];
    } else {
      state.messages = [];
    }
    renderChat();
  } catch (err) {
    showToast(err.message);
  }
}

async function loadThreadMessages(threadId, incremental = false) {
  if (!threadId) return;
  try {
    const res = await api("GET", "/api/threads/" + encodeURIComponent(threadId) + "/messages");
    state.messages = res.messages || [];
    if (incremental && $("chat-messages-box")) {
      renderChatMessagesOnly();
    } else {
      renderChat();
    }
  } catch {}
}

async function selectChannel(channelId) {
  state.selectedChannelId = channelId;
  await loadChannelMessages(channelId, false);
}

async function loadChannelMessages(channelId, incremental = false) {
  if (!channelId) return;
  try {
    const res = await api("GET", "/api/channels/" + encodeURIComponent(channelId) + "/messages");
    state.channelMessages = res.messages || [];
    if (incremental && $("channel-messages-box")) {
      renderChannelMessagesOnly();
    } else {
      renderChannels();
    }
  } catch {}
}

async function loadOverviewAndBriefs() {
  const [ovRes, briefRes, estopRes] = await Promise.all([
    api("GET", "/api/command-center/overview").catch(() => null),
    api("GET", "/api/briefs?limit=20").catch(() => ({ briefs: [], config: null })),
    api("GET", "/api/estop").catch(() => ({ engaged: false })),
  ]);
  const overview = ovRes && ovRes.overview ? ovRes.overview : ovRes;
  state.overview = overview;
  state.briefs = briefRes.briefs || [];
  if (briefRes.config) state.briefConfig = briefRes.config;
  state.estopEngaged = Boolean(estopRes.engaged ?? overview?.estop?.engaged);
  updateEstopBanner();
  renderOverview();
}

async function loadAgentsAndChannels() {
  const [agRes, chRes] = await Promise.all([
    api("GET", "/api/agents").catch(() => ({ agents: [] })),
    api("GET", "/api/channels").catch(() => ({ channels: [] })),
  ]);
  state.agents = agRes.agents || [];
  state.channels = chRes.channels || [];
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
}

async function loadKanban() {
  const [projRes, issRes] = await Promise.all([
    api("GET", "/api/projects").catch(() => ({ projects: [] })),
    api("GET", "/api/issues?limit=200").catch(() => ({ issues: [] })),
  ]);
  state.projects = projRes.projects || [];
  state.issues = issRes.issues || [];
  renderKanban();
}

async function loadSwarmsAndArtifacts() {
  const [swRes, artRes] = await Promise.all([
    api("GET", "/api/swarms").catch(() => ({ swarms: [] })),
    api("GET", "/api/artifacts?limit=50").catch(() => ({ artifacts: [] })),
  ]);
  state.swarms = swRes.swarms || [];
  state.artifacts = artRes.artifacts || [];
  renderSwarmsAndArtifacts();
}

async function loadInbox() {
  const res = await api("GET", "/api/notifications?limit=40").catch(() => ({ items: [], unreadCount: 0 }));
  state.notifications = res.items || [];
  state.unreadCount = Number(res.unreadCount || 0);
  renderInbox();
}

async function loadInteractions() {
  const res = await api("GET", "/api/interactions").catch(() => ({ interactions: [] }));
  state.interactions = res.interactions || [];
  renderApprovalsStrip();
  if (state.activeNav === "overview") renderOverview();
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

function openPinPromptModal(descText) {
  const backdrop = $("pin-modal-backdrop");
  const desc = $("pin-modal-desc");
  const input = $("pin-modal-input");
  if (!backdrop || !input) return;
  if (desc && descText) desc.textContent = descText;
  input.value = state.adminPin || "";
  backdrop.classList.remove("hidden");
  setTimeout(() => input.focus(), 20);
}

function closePinPromptModal() {
  const backdrop = $("pin-modal-backdrop");
  if (backdrop) backdrop.classList.add("hidden");
}

async function loadSecurityPanel() {
  try {
    const [infoRes, devRes, provRes] = await Promise.all([
      api("GET", "/api/info"),
      api("GET", "/api/auth/devices").catch(() => ({ devices: [] })),
      api("GET", "/api/providers").catch(() => ({ providers: [] })),
    ]);
    state.hostInfo = infoRes;
    state.adminPinConfigured = infoRes.adminPinConfigured !== false;
    state.bridgePaused = Boolean(infoRes.paused);
    state.devices = Array.isArray(devRes.devices) ? devRes.devices : [];
    state.providers = Array.isArray(provRes.providers) ? provRes.providers : [];
    updatePinSetupBanner();
  } catch {
    // Ignore partial security fetch failures
  }
  renderSecurityPanel();
}

function renderSecurityPanel() {
  const panel = $("panel-security");
  if (!panel) return;
  panel.textContent = "";

  const grid = el("div", { className: "stack" });

  // 1. Admin PIN setup & update card
  const pinCard = el("div", { className: "card stack-sm" });
  pinCard.appendChild(
    el("div", { className: "row-between" }, [
      el("strong", { text: "Remote Admin PIN" }),
      el("span", {
        className: "pill " + (state.adminPinConfigured ? "pill-ok" : "pill-warn"),
        text: state.adminPinConfigured ? "Configured" : "Not Configured",
      }),
    ]),
  );
  pinCard.appendChild(
    el("div", {
      className: "muted tiny",
      text: "Required on remote VPS hosts for ESTOP, privileged approvals, Daily Brief edits, provider keys, and device management.",
    }),
  );

  let newPinVal = "";
  let confirmPinVal = "";
  let ownerPwVal = "";
  let currentPinVal = state.adminPin || "";

  const pinForm = el("form", {
    className: "stack-sm",
    onSubmit: async (ev) => {
      ev.preventDefault();
      const pin = newPinVal.trim();
      if (pin.length < 4 || pin.length > 32) {
        showToast("Admin PIN must be 4 to 32 characters.");
        return;
      }
      if (pin !== confirmPinVal.trim()) {
        showToast("Admin PIN confirmation does not match.");
        return;
      }
      try {
        if (currentPinVal.trim()) {
          state.adminPin = currentPinVal.trim();
          const sideInput = $("admin-pin-input");
          if (sideInput) sideInput.value = state.adminPin;
        }
        await api("POST", "/api/admin/pin", {
          pin,
          ...(ownerPwVal.trim() ? { ownerPassword: ownerPwVal.trim() } : {}),
        });
        state.adminPin = pin;
        state.adminPinConfigured = true;
        const sideInput = $("admin-pin-input");
        if (sideInput) sideInput.value = pin;
        updatePinSetupBanner();
        showToast("Remote Admin PIN saved and unlocked for this session.");
        await loadSecurityPanel();
      } catch (err) {
        showToast(err.message);
      }
    },
  });

  if (state.adminPinConfigured) {
    pinForm.appendChild(
      el("label", { className: "field" }, [
        el("span", { text: "Current Admin PIN" }),
        el("input", {
          type: "password",
          className: "input",
          value: currentPinVal,
          placeholder: "Current Admin PIN",
          onInput: (ev) => { currentPinVal = ev.target.value; },
        }),
      ]),
    );
  } else {
    pinForm.appendChild(
      el("label", { className: "field" }, [
        el("span", { text: "Owner Password (required when signed in with Owner account)" }),
        el("input", {
          type: "password",
          className: "input",
          placeholder: "Enter Owner password (leave blank if using master token)",
          onInput: (ev) => { ownerPwVal = ev.target.value; },
        }),
      ]),
    );
  }

  pinForm.appendChild(
    el("label", { className: "field" }, [
      el("span", { text: state.adminPinConfigured ? "New Admin PIN (4–32 chars)" : "Set Admin PIN (4–32 chars)" }),
      el("input", {
        type: "password",
        className: "input",
        required: true,
        placeholder: "••••••",
        onInput: (ev) => { newPinVal = ev.target.value; },
      }),
    ]),
  );
  pinForm.appendChild(
    el("label", { className: "field" }, [
      el("span", { text: "Confirm Admin PIN" }),
      el("input", {
        type: "password",
        className: "input",
        required: true,
        placeholder: "••••••",
        onInput: (ev) => { confirmPinVal = ev.target.value; },
      }),
    ]),
  );
  pinForm.appendChild(
    el("div", { className: "row-gap" }, [
      el("button", {
        type: "submit",
        className: "btn btn-primary btn-sm",
        text: state.adminPinConfigured ? "Update Admin PIN" : "Set Admin PIN",
      }),
    ]),
  );
  pinCard.appendChild(pinForm);
  grid.appendChild(pinCard);

  // 2. Remote Bridge Pause / Resume card
  const bridgeCard = el("div", { className: "card row-between" }, [
    el("div", {}, [
      el("strong", { text: "Remote Bridge Access" }),
      el("div", {
        className: "muted tiny",
        text: state.bridgePaused
          ? "Bridge is currently PAUSED. Remote clients are blocked until resumed."
          : "Bridge is active and accepting authenticated clients.",
      }),
    ]),
    el("button", {
      type: "button",
      className: state.bridgePaused ? "btn btn-primary btn-sm" : "btn btn-danger btn-sm",
      text: state.bridgePaused ? "Resume Bridge" : "Pause Bridge",
      onClick: async () => {
        try {
          await api("POST", "/api/bridge/pause", { paused: !state.bridgePaused });
          showToast(state.bridgePaused ? "Remote Bridge resumed." : "Remote Bridge paused.");
          await loadSecurityPanel();
        } catch (err) {
          showToast(err.message);
        }
      },
    }),
  ]);
  grid.appendChild(bridgeCard);

  // 3. Quick Provider API Key card
  const provCard = el("div", { className: "card stack-sm" });
  provCard.appendChild(el("strong", { text: "Quick AI Provider API Key" }));
  provCard.appendChild(
    el("div", {
      className: "muted tiny",
      text: "Save an encrypted provider API key directly to this host (requires Admin PIN on remote VPS).",
    }),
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
      el("label", { className: "field" }, [el("span", { text: "Provider" }), provSelect]),
      el("label", { className: "field" }, [
        el("span", { text: "API Key" }),
        el("input", {
          type: "password",
          className: "input",
          required: true,
          placeholder: "sk-...",
          onInput: (ev) => { provKeyVal = ev.target.value; },
        }),
      ]),
      el("div", { className: "row-gap" }, [
        el("button", { type: "submit", className: "btn btn-primary btn-sm", text: "Save API Key" }),
      ]),
    ],
  );
  provCard.appendChild(provForm);
  grid.appendChild(provCard);

  // 4. Connected Devices card
  const devCard = el("div", { className: "card stack-sm" });
  devCard.appendChild(el("strong", { text: "Connected Devices (" + state.devices.length + ")" }));
  if (state.devices.length === 0) {
    devCard.appendChild(el("div", { className: "muted tiny", text: "No registered device sessions yet." }));
  } else {
    for (const dev of state.devices) {
      const actions = [];
      if (dev.status === "pending") {
        actions.push(
          el("button", {
            type: "button",
            className: "btn btn-primary btn-sm",
            text: "Approve",
            onClick: async () => {
              try {
                await api("POST", "/api/auth/devices/" + encodeURIComponent(dev.id) + "/approve", {});
                showToast("Approved " + dev.deviceName);
                await loadSecurityPanel();
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
        );
      }
      if (dev.status !== "revoked" && !dev.current) {
        actions.push(
          el("button", {
            type: "button",
            className: "btn btn-danger btn-sm",
            text: "Revoke",
            onClick: async () => {
              try {
                await api("POST", "/api/auth/devices/" + encodeURIComponent(dev.id) + "/revoke", {});
                showToast("Revoked " + dev.deviceName);
                await loadSecurityPanel();
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
        );
      }
      devCard.appendChild(
        el("div", { className: "row-between" }, [
          el("div", {}, [
            el("div", { text: dev.deviceName + (dev.current ? " (This Browser)" : "") }),
            el("div", { className: "muted tiny mono", text: dev.status + " · " + (dev.platform || "web") }),
          ]),
          el("div", { className: "row-gap" }, actions),
        ]),
      );
    }
  }
  grid.appendChild(devCard);
  panel.appendChild(grid);
}

async function refreshAll() {
  await Promise.all([
    loadOverviewAndBriefs(),
    loadAgentsAndChannels(),
    loadKanban(),
    loadSwarmsAndArtifacts(),
    loadInbox(),
    loadInteractions(),
    loadSecurityPanel(),
  ]);
}

async function enterConsole(token, remember = true) {
  state.token = token;
  if (remember) {
    localStorage.setItem(STORAGE_TOKEN_KEY, token);
    sessionStorage.removeItem(STORAGE_TOKEN_KEY);
  } else {
    sessionStorage.setItem(STORAGE_TOKEN_KEY, token);
    localStorage.removeItem(STORAGE_TOKEN_KEY);
  }
  const info = await api("GET", "/api/info");
  state.hostInfo = info;
  state.adminPinConfigured = info.adminPinConfigured !== false;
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
}

async function toggleEstopAction(forceRelease = false) {
  try {
    if (state.estopEngaged || forceRelease) {
      await api("DELETE", "/api/estop");
      state.confirmEstop = false;
      showToast("Emergency Stop released.");
    } else if (!state.confirmEstop) {
      state.confirmEstop = true;
      updateEstopBanner();
      setTimeout(() => {
        state.confirmEstop = false;
        updateEstopBanner();
      }, 5000);
      return;
    } else {
      await api("POST", "/api/estop", { reason: "Triggered from Web Console", abortActiveRuns: true });
      state.confirmEstop = false;
      showToast("Emergency Stop engaged.");
    }
    await loadOverviewAndBriefs();
  } catch (err) {
    showToast(err.message);
  }
}

function wireEvents() {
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
  if (pinBannerBtn) pinBannerBtn.addEventListener("click", () => switchNav("security"));

  const wsRetryBtn = $("ws-retry-btn");
  if (wsRetryBtn) wsRetryBtn.addEventListener("click", () => void connectWebSocket());

  const estopBannerClear = $("estop-banner-clear-btn");
  if (estopBannerClear) estopBannerClear.addEventListener("click", () => void toggleEstopAction(true));

  const pinModalCancel = $("pin-modal-cancel");
  if (pinModalCancel) pinModalCancel.addEventListener("click", () => closePinPromptModal());

  const pinModalForm = $("pin-modal-form");
  if (pinModalForm) {
    pinModalForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const pinVal = $("pin-modal-input").value.trim();
      if (!pinVal) return;
      state.adminPin = pinVal;
      const sideInput = $("admin-pin-input");
      if (sideInput) sideInput.value = pinVal;
      closePinPromptModal();
      showToast("Admin PIN unlocked for this session — please click the action again to continue.");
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
  if (refreshBtn) refreshBtn.addEventListener("click", () => void refreshAll().then(() => showToast("Refreshed.")));

  const estopBtn = $("estop-btn");
  if (estopBtn) estopBtn.addEventListener("click", () => void toggleEstopAction(false));

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      closePinPromptModal();
      setDrawerOpen(false);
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
      (desc.version || "0.9.1") +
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
    }
  } catch {
    $("host-meta").textContent = "SapBot Host";
  }

  if (state.token) {
    try {
      await enterConsole(state.token);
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
