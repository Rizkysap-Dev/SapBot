#!/usr/bin/env node
/**
 * SapBot Local CLI (`sapbot-cli.mjs`)
 * Talks to the running SapBot desktop instance via its authenticated local HTTP/WebSocket bridge.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";

const CLI_VERSION = "0.11.0";
let cachedCliAdminPin = "";
let selectedProfileName = "";
let explicitHostOverride = "";
let explicitTokenOverride = "";

function getCliConfigPath() {
  const override = process.env.SAPBOT_CLI_CONFIG?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), ".sapbot", "config.json");
}

function loadCliConfig() {
  const cfgPath = getCliConfigPath();
  if (!existsSync(cfgPath)) {
    return { activeProfile: "", profiles: {} };
  }
  try {
    const parsed = JSON.parse(readFileSync(cfgPath, "utf8"));
    const profiles =
      parsed && typeof parsed.profiles === "object" && parsed.profiles && !Array.isArray(parsed.profiles)
        ? parsed.profiles
        : {};
    const activeProfile = typeof parsed?.activeProfile === "string" ? parsed.activeProfile : "";
    return { activeProfile, profiles };
  } catch {
    return { activeProfile: "", profiles: {} };
  }
}

function saveCliConfig(config) {
  const cfgPath = getCliConfigPath();
  mkdirSync(path.dirname(cfgPath), { recursive: true, mode: 0o700 });
  writeFileSync(cfgPath, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(cfgPath, 0o600);
  } catch {
    // Ignore on filesystems without POSIX mode bits
  }
}

function resolveActiveProfile() {
  const cfg = loadCliConfig();
  const requested = selectedProfileName || process.env.SAPBOT_PROFILE?.trim() || "";
  if (requested) {
    const entry = cfg.profiles[requested];
    if (!entry) {
      throw new Error(`Unknown host profile "${requested}". Run: sapbot-cli host list`);
    }
    return { name: requested, ...entry };
  }
  if (cfg.activeProfile && cfg.profiles[cfg.activeProfile]) {
    return { name: cfg.activeProfile, ...cfg.profiles[cfg.activeProfile] };
  }
  return null;
}

function parsePairingOrHostUrl(rawInput) {
  const trimmed = String(rawInput || "").trim();
  if (!trimmed) throw new Error("Missing server URL or pairing URL.");
  if (/^sapbot:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    const urlParam = parsed.searchParams.get("url")?.trim();
    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
    const tokenParam = hashParams.get("token")?.trim() || parsed.searchParams.get("token")?.trim() || "";
    const nameParam = parsed.searchParams.get("name")?.trim() || "";
    if (!urlParam) {
      throw new Error("Pairing URL is missing the 'url' parameter.");
    }
    return {
      url: urlParam.replace(/\/+$/, ""),
      token: tokenParam,
      suggestedName: nameParam,
    };
  }
  const parsed = new URL(trimmed);
  const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
  const tokenParam = hashParams.get("token")?.trim() || "";
  parsed.hash = "";
  return {
    url: parsed.toString().replace(/\/+$/, ""),
    token: tokenParam,
    suggestedName: parsed.hostname || "default",
  };
}

async function readPipedStdin(hasPromptArgs) {
  if (process.stdin.isTTY) return "";
  return new Promise((resolve) => {
    const chunks = [];
    let settled = false;
    let idleTimer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      process.stdin.removeListener("data", onData);
      process.stdin.removeListener("end", onEnd);
      process.stdin.removeListener("error", onEnd);
      process.stdin.pause();
      resolve(Buffer.concat(chunks).toString("utf8").trim());
    };
    const onData = (chunk) => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
    };
    const onEnd = () => finish();
    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.on("error", onEnd);
    process.stdin.resume();
    if (hasPromptArgs) {
      idleTimer = setTimeout(() => {
        if (chunks.length === 0) finish();
      }, 40);
    }
  });
}

function formatCellValue(val) {
  if (val === null || val === undefined) return "";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val).replace(/\s+/g, " ").trim();
}

function extractPrimaryRows(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    for (const key of [
      "agents",
      "projects",
      "issues",
      "swarms",
      "notifications",
      "briefs",
      "plugins",
      "tasks",
      "items",
      "artifacts",
      "channels",
      "workflows",
      "routines",
      "interactions",
      "memories",
      "skills",
      "hits",
      "profiles",
      "logs",
      "auditLogs",
      "sites",
      "messages",
      "checks",
    ]) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  return null;
}

function formatCliOutput(data, format = "json") {
  if (format === "json") {
    return JSON.stringify(data, null, 2);
  }
  const rows = extractPrimaryRows(data);
  if (rows) {
    if (rows.length === 0) return format === "table" ? "(empty)" : "";
    const preferredCols = [
      "id",
      "name",
      "title",
      "status",
      "priority",
      "kind",
      "category",
      "providerId",
      "model",
      "url",
      "active",
      "read",
      "createdAt",
    ];
    const allKeys = new Set();
    for (const row of rows) {
      if (row && typeof row === "object") {
        for (const k of Object.keys(row)) allKeys.add(k);
      }
    }
    const cols = [
      ...preferredCols.filter((k) => allKeys.has(k)),
      ...[...allKeys].filter((k) => !preferredCols.includes(k)),
    ].slice(0, 8);
    if (format === "plain") {
      return rows
        .map((row) =>
          cols.map((c) => formatCellValue(row && typeof row === "object" ? row[c] : row)).join("\t"),
        )
        .join("\n");
    }
    const widths = cols.map((c) =>
      Math.min(
        48,
        Math.max(c.length, ...rows.map((r) => formatCellValue(r && typeof r === "object" ? r[c] : r).length)),
      ),
    );
    const pad = (s, w) => (s.length > w ? `${s.slice(0, Math.max(1, w - 1))}…` : s.padEnd(w, " "));
    const header = cols.map((c, idx) => pad(c.toUpperCase(), widths[idx])).join("  ");
    const sep = widths.map((w) => "-".repeat(w)).join("  ");
    const body = rows.map((r) =>
      cols
        .map((c, idx) => pad(formatCellValue(r && typeof r === "object" ? r[c] : r), widths[idx]))
        .join("  "),
    );
    return [header, sep, ...body].join("\n");
  }
  if (data && typeof data === "object") {
    const entries = Object.entries(data);
    if (format === "plain") {
      return entries.map(([k, v]) => `${k}\t${formatCellValue(v)}`).join("\n");
    }
    const keyWidth = Math.min(32, Math.max(4, ...entries.map(([k]) => k.length)));
    return entries.map(([k, v]) => `${k.padEnd(keyWidth, " ")}  ${formatCellValue(v)}`).join("\n");
  }
  return String(data ?? "");
}

function getDbCandidates() {
  const dataDir = process.env.SAPBOT_DATA_DIR?.trim();
  const appData = process.env.APPDATA?.trim() || path.join(os.homedir(), "AppData", "Roaming");
  return [
    process.env.SAPBOT_DB_PATH?.trim() || "",
    dataDir ? path.join(path.resolve(dataDir), "sapbot.db") : "",
    path.join(os.homedir(), ".sapbot-server", "sapbot.db"),
    path.join(appData, "SapBot", "sapbot.db"),
    path.join(appData, "SapBot-Dev", "sapbot.db"),
    path.join(appData, "@sapbot", "desktop", "sapbot.db"),
    path.join(os.homedir(), "Library", "Application Support", "SapBot", "sapbot.db"),
    path.join(os.homedir(), "Library", "Application Support", "SapBot-Dev", "sapbot.db"),
    path.join(os.homedir(), "Library", "Application Support", "@sapbot", "desktop", "sapbot.db"),
    path.join(os.homedir(), "Library", "Application Support", "SapBot Desktop", "sapbot.db"),
    path.join(os.homedir(), ".config", "SapBot", "sapbot.db"),
    path.join(os.homedir(), ".config", "SapBot-Dev", "sapbot.db"),
    path.join(os.homedir(), ".config", "@sapbot", "desktop", "sapbot.db"),
  ].filter(Boolean);
}

function resolveBridgeEndpoint() {
  if (explicitHostOverride) {
    return {
      baseUrl: explicitHostOverride.replace(/\/+$/, ""),
      dbPath: null,
      profile: null,
    };
  }
  if (selectedProfileName) {
    const prof = resolveActiveProfile();
    if (prof?.url) {
      return { baseUrl: prof.url.replace(/\/+$/, ""), dbPath: null, profile: prof };
    }
  }
  if (process.env.SAPBOT_BRIDGE_URL?.trim()) {
    return {
      baseUrl: process.env.SAPBOT_BRIDGE_URL.trim().replace(/\/+$/, ""),
      dbPath: null,
      profile: null,
    };
  }
  const activeProf = resolveActiveProfile();
  if (activeProf?.url && !process.env.SAPBOT_BRIDGE_PORT?.trim() && !process.env.SAPBOT_DB_PATH?.trim()) {
    return {
      baseUrl: activeProf.url.replace(/\/+$/, ""),
      dbPath: null,
      profile: activeProf,
    };
  }
  if (process.env.SAPBOT_BRIDGE_PORT?.trim()) {
    const port = Number(process.env.SAPBOT_BRIDGE_PORT.trim());
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      return { baseUrl: `http://127.0.0.1:${port}`, dbPath: null, profile: null };
    }
  }
  for (const dbPath of getDbCandidates()) {
    const runtimeBridgePath = path.join(path.dirname(dbPath), "runtime-bridge.json");
    if (!existsSync(runtimeBridgePath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(runtimeBridgePath, "utf8"));
      if (typeof parsed?.port === "number" && parsed.port > 0 && parsed.port <= 65535) {
        return { baseUrl: `http://127.0.0.1:${parsed.port}`, dbPath, profile: null };
      }
    } catch {
      // Ignore malformed runtime-bridge.json and continue fallback scan
    }
  }
  return { baseUrl: "http://127.0.0.1:4820", dbPath: null, profile: null };
}

function resolveWsUrl(baseUrl) {
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

async function resolveBridgeToken(preferredDbPath = null, profile = null) {
  if (explicitTokenOverride) {
    return explicitTokenOverride;
  }
  if (profile?.token) {
    return String(profile.token).trim();
  }
  if (process.env.SAPBOT_BRIDGE_TOKEN?.trim()) {
    return process.env.SAPBOT_BRIDGE_TOKEN.trim();
  }
  if (!preferredDbPath && !process.env.SAPBOT_DB_PATH?.trim()) {
    const activeProf = resolveActiveProfile();
    if (activeProf?.token) {
      return String(activeProf.token).trim();
    }
  }
  const candidates = preferredDbPath
    ? [preferredDbPath, ...getDbCandidates().filter((p) => p !== preferredDbPath)]
    : getDbCandidates();
  for (const dbPath of candidates) {
    if (!existsSync(dbPath)) continue;
    let db = null;
    try {
      const { DatabaseSync } = await import("node:sqlite");
      db = new DatabaseSync(dbPath, { open: true, readOnly: true });
      const row = db.prepare("SELECT value FROM settings WHERE key = 'bridge_auth_token'").get();
      if (row?.value) return String(row.value);
    } catch {
      // Keep scanning
    } finally {
      try {
        db?.close();
      } catch {
        // Ignore close errors
      }
    }
  }
  throw new Error(
    "Missing SAPBOT_BRIDGE_TOKEN and could not read local bridge_auth_token from SapBot DB. Run 'sapbot-cli login <url>' or pass --token.",
  );
}

function extractGlobalCliOptions(rawArgs) {
  let adminPin = "";
  let hostUrl = "";
  let bridgeToken = "";
  let profileName = "";
  let format = "json";
  const remaining = [];
  let stopParsing = false;
  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (stopParsing) {
      remaining.push(arg);
      continue;
    }
    if (arg === "--") {
      stopParsing = true;
      remaining.push(arg);
      continue;
    }
    if (arg === "--admin-pin") {
      if (i + 1 >= rawArgs.length) {
        throw new Error("--admin-pin requires a PIN value.");
      }
      const nextVal = rawArgs[++i];
      if (!nextVal || nextVal.startsWith("--")) {
        throw new Error("--admin-pin requires a PIN value.");
      }
      adminPin = nextVal.trim();
      continue;
    }
    if (arg.startsWith("--admin-pin=")) {
      const nextVal = arg.slice("--admin-pin=".length).trim();
      if (!nextVal) {
        throw new Error("--admin-pin requires a PIN value.");
      }
      adminPin = nextVal;
      continue;
    }
    if (arg === "--host") {
      if (i + 1 >= rawArgs.length) {
        throw new Error("--host requires a server URL.");
      }
      const nextVal = rawArgs[++i];
      if (!nextVal || nextVal.startsWith("--")) {
        throw new Error("--host requires a server URL.");
      }
      hostUrl = nextVal.trim();
      continue;
    }
    if (arg.startsWith("--host=")) {
      const nextVal = arg.slice("--host=".length).trim();
      if (!nextVal) {
        throw new Error("--host requires a server URL.");
      }
      hostUrl = nextVal;
      continue;
    }
    if (arg === "--token") {
      if (i + 1 >= rawArgs.length) {
        throw new Error("--token requires a bearer token.");
      }
      const nextVal = rawArgs[++i];
      if (!nextVal || nextVal.startsWith("--")) {
        throw new Error("--token requires a bearer token.");
      }
      bridgeToken = nextVal.trim();
      continue;
    }
    if (arg.startsWith("--token=")) {
      const nextVal = arg.slice("--token=".length).trim();
      if (!nextVal) {
        throw new Error("--token requires a bearer token.");
      }
      bridgeToken = nextVal;
      continue;
    }
    if (arg === "--profile" || arg === "-p") {
      if (i + 1 >= rawArgs.length) {
        throw new Error("--profile requires a profile name.");
      }
      const nextVal = rawArgs[++i];
      if (!nextVal || nextVal.startsWith("-")) {
        throw new Error("--profile requires a profile name.");
      }
      profileName = nextVal.trim();
      continue;
    }
    if (arg.startsWith("--profile=")) {
      const nextVal = arg.slice("--profile=".length).trim();
      if (!nextVal) {
        throw new Error("--profile requires a profile name.");
      }
      profileName = nextVal;
      continue;
    }
    if (arg === "--format" || arg === "-f") {
      if (i + 1 >= rawArgs.length) {
        throw new Error("--format requires one of: json, table, plain.");
      }
      const nextVal = rawArgs[++i].trim().toLowerCase();
      if (!["json", "table", "plain"].includes(nextVal)) {
        throw new Error(`Invalid --format "${nextVal}". Expected json, table, or plain.`);
      }
      format = nextVal;
      continue;
    }
    if (arg.startsWith("--format=")) {
      const nextVal = arg.slice("--format=".length).trim().toLowerCase();
      if (!["json", "table", "plain"].includes(nextVal)) {
        throw new Error(`Invalid --format "${nextVal}". Expected json, table, or plain.`);
      }
      format = nextVal;
      continue;
    }
    remaining.push(arg);
  }
  return { adminPin, hostUrl, bridgeToken, profileName, format, args: remaining };
}

function getEffectiveAdminPin(explicitAdminPin) {
  return explicitAdminPin?.trim() || cachedCliAdminPin || process.env.SAPBOT_ADMIN_PIN?.trim() || "";
}

function parseAdminPinError(status, text) {
  if (status !== 403) {
    return { isPinError: false, isNotConfigured: false, message: text };
  }
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  const message = typeof parsed?.error === "string" ? parsed.error : text;
  const isNotConfigured = /not configured/i.test(message);
  const isPinError =
    parsed?.adminPinRequired === true || /admin\s*pin/i.test(message) || /adminPinRequired/i.test(text);
  return { isPinError, isNotConfigured, message };
}

async function promptMaskedInput(promptLabel) {
  if (!process.stdin.isTTY) return "";

  if (typeof process.stdin.setRawMode !== "function") {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = await rl.question(promptLabel);
      return answer.trim();
    } finally {
      rl.close();
    }
  }

  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    let value = "";

    const cleanup = () => {
      stdin.removeListener("data", onData);
      try {
        stdin.setRawMode(wasRaw);
      } catch {
        // Ignore raw mode restore errors
      }
      stdin.pause();
    };

    const onData = (chunk) => {
      const input = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      for (const ch of input) {
        if (ch === "\u0003") {
          process.stderr.write("\n");
          cleanup();
          reject(new Error("Prompt cancelled."));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          process.stderr.write("\n");
          cleanup();
          resolve(value.trim());
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) {
            value = value.slice(0, -1);
          }
          continue;
        }
        if (ch >= " ") {
          value += ch;
        }
      }
    };

    process.stderr.write(promptLabel);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

function promptAdminPinMasked() {
  return promptMaskedInput("Enter Remote Admin PIN: ");
}

async function promptLine(label) {
  if (!process.stdin.isTTY) return "";
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(label)).trim();
  } finally {
    rl.close();
  }
}

async function resolveInteractionInteractively(interaction, apiOptions) {
  if (!interaction?.id) return false;
  const kind = interaction.kind || "permission";
  process.stderr.write(
    `\n[Interaction ${interaction.id}] (${kind}) ${interaction.toolName ? `[${interaction.toolName}] ` : ""}${interaction.actionSummary || interaction.title || "Action requires approval"}\n`,
  );
  if (interaction.details) {
    process.stderr.write(`  Details: ${String(interaction.details).slice(0, 300)}\n`);
  }

  if (kind === "request_api_key") {
    const keyName = interaction.keyName || "secret";
    const secretValue = await promptMaskedInput(`Enter secret value for "${keyName}" (blank to deny): `);
    await api(
      "POST",
      "/api/interactions/resolve",
      secretValue
        ? { interactionId: interaction.id, approved: true, secretValue }
        : { interactionId: interaction.id, approved: false },
      apiOptions,
    );
    return true;
  }

  if (kind === "ask_user" || kind === "ask_ui") {
    const answers = {};
    const fields =
      kind === "ask_ui" && Array.isArray(interaction.formFields) && interaction.formFields.length > 0
        ? interaction.formFields.map((f) => ({ id: f.name || f.label, label: f.label || f.name }))
        : Array.isArray(interaction.questions) && interaction.questions.length > 0
          ? interaction.questions.map((q) => ({ id: q.id || q.question, label: q.question }))
          : [{ id: "answer", label: interaction.prompt || "Response" }];
    for (const f of fields) {
      const val = await promptLine(`  ${f.label}: `);
      if (val) answers[f.id] = val;
    }
    const approved = Object.keys(answers).length > 0;
    await api(
      "POST",
      "/api/interactions/resolve",
      { interactionId: interaction.id, approved, ...(approved ? { answers } : {}) },
      apiOptions,
    );
    return true;
  }

  const choice = (await promptLine("  Approve? [y]es / [n]o / [a]lways (default y): ")).toLowerCase();
  const approved =
    choice === "" || choice === "y" || choice === "yes" || choice === "a" || choice === "always";
  const alwaysAllow = choice === "a" || choice === "always";
  await api(
    "POST",
    "/api/interactions/resolve",
    { interactionId: interaction.id, approved, ...(alwaysAllow ? { alwaysAllow: true } : {}) },
    apiOptions,
  );
  return true;
}

async function api(method, pathname, body, options = {}) {
  const endpoint = resolveBridgeEndpoint();
  const token = await resolveBridgeToken(endpoint.dbPath, endpoint.profile);
  const timeoutMsRaw = Number(process.env.SAPBOT_CLI_TIMEOUT_MS?.trim() || "30000");
  const timeoutMs = Number.isFinite(timeoutMsRaw) && timeoutMsRaw > 0 ? timeoutMsRaw : 30000;
  const baseUrl = endpoint.baseUrl;

  const executeRequest = async (adminPin) => {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${token}`,
        ...(adminPin ? { "X-SapBot-Admin-Pin": adminPin } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { res, text };
  };

  let adminPin = getEffectiveAdminPin(options.adminPin);
  let { res, text } = await executeRequest(adminPin);

  if (!res.ok) {
    const pinInfo = parseAdminPinError(res.status, text);
    if (pinInfo.isPinError && !pinInfo.isNotConfigured && process.stdin.isTTY) {
      const promptedPin = await promptAdminPinMasked();
      if (promptedPin) {
        cachedCliAdminPin = promptedPin;
        adminPin = promptedPin;
        ({ res, text } = await executeRequest(adminPin));
      }
    }
  }

  if (!res.ok) {
    const pinInfo = parseAdminPinError(res.status, text);
    if (pinInfo.isPinError && !pinInfo.isNotConfigured) {
      throw new Error(
        `HTTP ${res.status}: ${pinInfo.message} (Hint: pass --admin-pin <pin> or set SAPBOT_ADMIN_PIN)`,
      );
    }
    throw new Error(`HTTP ${res.status}: ${text}`);
  }

  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON response from ${pathname}: ${text.slice(0, 200)}`);
  }
}

function parseAgentSendArgs(rest) {
  let agentId = "";
  let wait = false;
  let stream = false;
  let json = false;
  let threadId = null;
  const attachmentPaths = [];
  let timeoutSec = 120;
  const promptParts = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--wait" || arg === "-w") {
      wait = true;
    } else if (arg === "--stream") {
      stream = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--thread") {
      if (i + 1 >= rest.length) throw new Error("--thread requires a threadId.");
      threadId = rest[++i];
    } else if (arg.startsWith("--thread=")) {
      threadId = arg.slice("--thread=".length);
    } else if (arg === "--attach") {
      if (i + 1 >= rest.length) throw new Error("--attach requires a file path.");
      attachmentPaths.push(rest[++i]);
    } else if (arg.startsWith("--attach=")) {
      attachmentPaths.push(arg.slice("--attach=".length));
    } else if (arg === "--timeout") {
      if (i + 1 >= rest.length) {
        throw new Error("--timeout requires a positive number of seconds.");
      }
      const parsed = Number(rest[++i]);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --timeout value: ${rest[i]}. Must be a positive number of seconds.`);
      }
      timeoutSec = parsed;
    } else if (arg.startsWith("--timeout=")) {
      const raw = arg.slice("--timeout=".length);
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --timeout value: ${raw}. Must be a positive number of seconds.`);
      }
      timeoutSec = parsed;
    } else if (!agentId) {
      agentId = arg;
    } else {
      promptParts.push(arg);
    }
  }
  return {
    agentId,
    wait,
    stream,
    json,
    threadId,
    attachmentPaths,
    timeoutMs: Math.round(timeoutSec * 1000),
    prompt: promptParts.join(" "),
  };
}

function parseInteractionApproveArgs(rest) {
  let interactionId = "";
  let answer;
  let secretValue;
  let alwaysAllow = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--answer") {
      if (i + 1 >= rest.length) {
        throw new Error("--answer requires a value.");
      }
      answer = rest[++i];
    } else if (arg.startsWith("--answer=")) {
      answer = arg.slice("--answer=".length);
    } else if (arg === "--secret") {
      if (i + 1 >= rest.length) {
        throw new Error("--secret requires a value.");
      }
      secretValue = rest[++i];
    } else if (arg.startsWith("--secret=")) {
      secretValue = arg.slice("--secret=".length);
    } else if (arg === "--always" || arg === "--always-allow") {
      alwaysAllow = true;
    } else if (!interactionId) {
      interactionId = arg;
    } else {
      throw new Error(`Unexpected argument for interactions approve: ${arg}`);
    }
  }
  return { interactionId, answer, secretValue, alwaysAllow };
}

function parseInteractionAnswerPayload(rawAnswer) {
  const trimmed = rawAnswer.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Fall back to wrapping plain text in an answers record
    }
  }
  return { answer: rawAnswer };
}

function formatMessageBlock(block) {
  if (!block || typeof block !== "object") return "";
  if (block.type === "interaction_summary") {
    const title = typeof block.title === "string" && block.title ? block.title : block.kind || "Interaction";
    const summary = typeof block.summary === "string" ? block.summary : "";
    return summary ? `\n[${title}] ${summary}\n` : `\n[${title}]\n`;
  }
  if (block.type === "html") {
    const title = typeof block.title === "string" && block.title ? block.title : "Visual";
    return `\n[block:html] ${title}\n`;
  }
  if (typeof block.text === "string" && block.text) return block.text;
  if (typeof block.content === "string" && block.content) return block.content;
  return `\n[block:${typeof block.type === "string" ? block.type : "unknown"}]\n`;
}

async function waitForAssistantReply(threadId, userMessageId, timeoutMs, apiOptions) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const data = await api(
      "GET",
      `/api/threads/${encodeURIComponent(threadId)}/messages`,
      undefined,
      apiOptions,
    );
    const messages = Array.isArray(data?.messages) ? data.messages : [];
    const hasReplyCorrelation = messages.some(
      (m) => typeof m?.replyToMessageId === "string" && m.replyToMessageId.length > 0,
    );
    let reply = messages.find(
      (m) =>
        m.replyToMessageId === userMessageId &&
        m.role === "assistant" &&
        (m.status === "completed" || m.status === "error" || m.status === "interrupted"),
    );
    if (!reply && !hasReplyCorrelation) {
      const userIdx = messages.findIndex((m) => m.id === userMessageId);
      if (userIdx >= 0) {
        reply = messages
          .slice(userIdx + 1)
          .find(
            (m) =>
              m.role === "assistant" &&
              (m.status === "completed" || m.status === "error" || m.status === "interrupted"),
          );
      }
    }
    if (reply) {
      return reply;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for assistant reply.`);
}

async function streamAgentSend({
  agentId,
  prompt,
  threadId = null,
  attachmentPaths = [],
  json = false,
  timeoutMs,
  adminPin,
}) {
  if (typeof globalThis.WebSocket !== "function") {
    throw new Error("Built-in WebSocket is unavailable; Node.js 22+ is required for --stream.");
  }

  const endpoint = resolveBridgeEndpoint();
  const token = await resolveBridgeToken(endpoint.dbPath, endpoint.profile);
  const wsUrl = resolveWsUrl(endpoint.baseUrl);
  const ws = new globalThis.WebSocket(wsUrl);

  let targetThreadId = threadId || null;
  let targetUserMessageId = null;
  let activeAssistantMessageId = null;
  const bufferedEvents = [];
  let hasStreamedOutput = false;
  let endsWithNewline = true;
  let settled = false;
  let authSettled = false;
  let timeoutTimer = null;
  let promptingInteraction = false;

  let resolveAuth;
  let rejectAuth;
  const authReady = new Promise((resolve, reject) => {
    resolveAuth = resolve;
    rejectAuth = reject;
  });

  let resolveStream;
  let rejectStream;
  const streamDone = new Promise((resolve, reject) => {
    resolveStream = resolve;
    rejectStream = reject;
  });

  let sigIntHandled = false;
  const onSigInt = () => {
    if (settled || sigIntHandled) return;
    sigIntHandled = true;
    if (!targetUserMessageId) {
      fail(new Error("Interrupted before request ID was available. Stop not confirmed."));
      return;
    }
    const abortReq = api(
      "POST",
      `/api/agents/${encodeURIComponent(agentId)}/turns/${encodeURIComponent(targetUserMessageId)}/abort`,
      undefined,
      { adminPin },
    ).catch(() => null);
    const waitCap = new Promise((resolve) => setTimeout(() => resolve(null), 2000));
    void Promise.race([abortReq, waitCap]).then((result) => {
      fail(
        new Error(
          result?.aborted
            ? "Interrupted by SIGINT. Stop request accepted."
            : "Interrupted by SIGINT. Stop not confirmed.",
        ),
      );
    });
  };

  const armTimeout = () => {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (settled || promptingInteraction) return;
    timeoutTimer = setTimeout(() => {
      fail(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for streamed reply.`));
    }, timeoutMs);
  };

  const cleanup = () => {
    process.removeListener("SIGINT", onSigInt);
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
  };

  process.on("SIGINT", onSigInt);

  const closeSocket = (code = 1000, reason = "done") => {
    try {
      if (ws.readyState === globalThis.WebSocket.OPEN || ws.readyState === globalThis.WebSocket.CONNECTING) {
        ws.close(code, reason);
      }
    } catch {
      // Ignore WebSocket close errors
    }
  };

  const fail = (err) => {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    if (!authSettled) {
      authSettled = true;
      rejectAuth(errorObj);
    }
    if (!settled) {
      settled = true;
      cleanup();
      closeSocket(1000, "error");
      rejectStream(errorObj);
    }
  };

  const succeed = () => {
    if (settled) return;
    settled = true;
    cleanup();
    if (!json && hasStreamedOutput && !endsWithNewline) {
      process.stdout.write("\n");
      endsWithNewline = true;
    }
    closeSocket(1000, "done");
    resolveStream();
  };

  const handleEvent = (event) => {
    if (settled || !event || typeof event !== "object") return;
    if (!targetThreadId || !targetUserMessageId) {
      bufferedEvents.push(event);
      return;
    }

    if (
      event.type === "message.created" &&
      event.message?.role === "assistant" &&
      event.message.threadId === targetThreadId &&
      (event.replyToMessageId ?? event.message.replyToMessageId) === targetUserMessageId
    ) {
      activeAssistantMessageId = event.message.id;
      return;
    }
    if (event.type === "interaction.requested" && event.interaction) {
      const inter = event.interaction;
      if (
        inter.threadId === targetThreadId &&
        activeAssistantMessageId &&
        inter.messageId === activeAssistantMessageId
      ) {
        if (json) {
          process.stdout.write(`${JSON.stringify(event)}\n`);
          return;
        }
        if (process.stdin.isTTY) {
          promptingInteraction = true;
          if (timeoutTimer) clearTimeout(timeoutTimer);
          void resolveInteractionInteractively(inter, { adminPin })
            .catch((err) => {
              process.stderr.write(
                `\n[Interaction resolve failed] ${err instanceof Error ? err.message : String(err)}\n`,
              );
            })
            .finally(() => {
              promptingInteraction = false;
              armTimeout();
            });
        } else {
          process.stderr.write(
            `\n[Approval needed] Run: sapbot-cli interactions approve ${inter.id} (or deny)\n`,
          );
        }
      }
      return;
    }

    if (event.type === "message.delta" && event.threadId === targetThreadId) {
      if (!activeAssistantMessageId || event.messageId !== activeAssistantMessageId) {
        return;
      }
      if (json) {
        process.stdout.write(`${JSON.stringify(event)}\n`);
        return;
      }
      if (typeof event.toolCall === "string" && event.toolCall.length > 0) {
        process.stderr.write(`\n[tool] ${event.toolCall}\n`);
      }
      if (typeof event.textDelta === "string" && event.textDelta.length > 0) {
        process.stdout.write(event.textDelta);
        hasStreamedOutput = true;
        endsWithNewline = event.textDelta.endsWith("\n");
      }
      return;
    }

    if (event.type === "message.block" && event.threadId === targetThreadId) {
      if (!activeAssistantMessageId || event.messageId !== activeAssistantMessageId) {
        return;
      }
      if (json) {
        process.stdout.write(`${JSON.stringify(event)}\n`);
        return;
      }
      const formatted = formatMessageBlock(event.block);
      if (formatted) {
        process.stdout.write(formatted);
        hasStreamedOutput = true;
        endsWithNewline = formatted.endsWith("\n");
      }
      return;
    }

    if (
      event.type === "turn.error" &&
      event.threadId === targetThreadId &&
      activeAssistantMessageId &&
      event.messageId === activeAssistantMessageId
    ) {
      if (json) {
        process.stdout.write(`${JSON.stringify(event)}\n`);
      }
      const errorMsg = typeof event.error === "string" && event.error ? event.error : "Agent turn failed.";
      fail(new Error(errorMsg));
      return;
    }

    if (
      event.type === "queue.updated" &&
      event.cancelledUserMessageId &&
      event.cancelledUserMessageId === targetUserMessageId
    ) {
      fail(new Error("Queued turn was cancelled."));
      return;
    }

    if (event.type === "message.completed") {
      const msg = event.message;
      if (!msg || msg.threadId !== targetThreadId) return;
      if (msg.id === targetUserMessageId && msg.role === "user" && msg.status === "interrupted") {
        fail(new Error("Queued turn was cancelled."));
        return;
      }
      if (msg.role && msg.role !== "assistant") return;
      if ((event.replyToMessageId ?? msg.replyToMessageId) !== targetUserMessageId) {
        return;
      }
      if (json) {
        process.stdout.write(`${JSON.stringify(event)}\n`);
      }
      if (msg.status === "error") {
        fail(
          new Error(
            typeof msg.errorMessage === "string" && msg.errorMessage
              ? msg.errorMessage
              : "Agent turn failed.",
          ),
        );
        return;
      }
      if (!json && !hasStreamedOutput && typeof msg.content === "string" && msg.content.length > 0) {
        process.stdout.write(msg.content);
        hasStreamedOutput = true;
        endsWithNewline = msg.content.endsWith("\n");
      }
      if (!json && msg.status === "interrupted") {
        process.stderr.write("\n[interrupted]\n");
      }
      succeed();
    }
  };

  armTimeout();

  ws.addEventListener("open", () => {
    try {
      ws.send(JSON.stringify({ type: "auth", token }));
    } catch (err) {
      fail(err);
    }
  });

  ws.addEventListener("message", (msgEvent) => {
    let rawText = "";
    if (typeof msgEvent.data === "string") {
      rawText = msgEvent.data;
    } else if (msgEvent.data instanceof ArrayBuffer) {
      rawText = Buffer.from(msgEvent.data).toString("utf8");
    } else if (ArrayBuffer.isView(msgEvent.data)) {
      rawText = Buffer.from(
        msgEvent.data.buffer,
        msgEvent.data.byteOffset,
        msgEvent.data.byteLength,
      ).toString("utf8");
    }
    if (!rawText || rawText === "pong") return;

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;

    if (!authSettled) {
      if (parsed.type === "auth.ok") {
        authSettled = true;
        resolveAuth();
        return;
      }
      if (parsed.type === "error") {
        fail(new Error(typeof parsed.error === "string" ? parsed.error : "WebSocket authentication failed."));
        return;
      }
      if (typeof parsed.type === "string") {
        authSettled = true;
        resolveAuth();
      }
    }

    handleEvent(parsed);
  });

  ws.addEventListener("error", () => {
    fail(new Error(`WebSocket connection error on ${wsUrl}.`));
  });

  ws.addEventListener("close", (closeEvent) => {
    if (!authSettled) {
      fail(
        new Error(
          `WebSocket authentication failed (code ${closeEvent.code}${closeEvent.reason ? `: ${closeEvent.reason}` : ""}).`,
        ),
      );
      return;
    }
    if (!settled) {
      fail(
        new Error(
          `WebSocket disconnected before completion (code ${closeEvent.code}${closeEvent.reason ? `: ${closeEvent.reason}` : ""}).`,
        ),
      );
    }
  });

  try {
    await authReady;
    const result = await api(
      "POST",
      `/api/agents/${encodeURIComponent(agentId)}/messages`,
      {
        prompt,
        separateTurn: true,
        attachmentPaths,
        ...(threadId ? { threadId } : {}),
      },
      { adminPin },
    );
    if (!result?.thread?.id || !result?.userMessage?.id) {
      throw new Error("Missing thread or message ID in send response.");
    }
    targetThreadId = result.thread.id;
    targetUserMessageId = result?.userMessage?.id ?? null;

    while (bufferedEvents.length > 0 && !settled) {
      handleEvent(bufferedEvents.shift());
    }
  } catch (err) {
    fail(err);
  }

  await streamDone;
}

async function watchInteractionsLive({ agentId = "", json = false, apiOptions = {} }) {
  if (typeof globalThis.WebSocket !== "function") {
    throw new Error("Built-in WebSocket is unavailable; Node.js 22+ is required for live watch.");
  }
  const endpoint = resolveBridgeEndpoint();
  const token = await resolveBridgeToken(endpoint.dbPath, endpoint.profile);
  const wsUrl = resolveWsUrl(endpoint.baseUrl);
  const ws = new globalThis.WebSocket(wsUrl);
  const seenIds = new Set();

  const qs = agentId ? `?agentId=${encodeURIComponent(agentId)}` : "";
  const initial = await api("GET", `/api/interactions${qs}`, undefined, apiOptions);
  const initialItems = Array.isArray(initial?.interactions) ? initial.interactions : [];
  for (const inter of initialItems) {
    if (!inter?.id) continue;
    seenIds.add(inter.id);
    if (json || !process.stdin.isTTY) {
      process.stdout.write(`${JSON.stringify({ type: "interaction.pending", interaction: inter })}\n`);
    } else {
      await resolveInteractionInteractively(inter, apiOptions);
    }
  }

  let queue = Promise.resolve();
  await new Promise((resolve, reject) => {
    let closed = false;
    const stop = () => {
      if (closed) return;
      closed = true;
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
      try {
        ws.close(1000, "done");
      } catch {
        // Ignore close errors
      }
      resolve();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);

    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ type: "auth", token }));
      if (!json) {
        process.stderr.write(`Watching live interactions on ${endpoint.baseUrl} (Ctrl+C to exit)...\n`);
      }
    });

    ws.addEventListener("message", (msgEvent) => {
      const raw = typeof msgEvent.data === "string" ? msgEvent.data : String(msgEvent.data ?? "");
      if (!raw || raw === "pong") return;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (parsed?.type === "error") {
        closed = true;
        reject(new Error(parsed.error || "WebSocket authentication failed."));
        return;
      }
      if (parsed?.type === "interaction.requested" && parsed.interaction) {
        const inter = parsed.interaction;
        if (agentId && inter.agentId !== agentId) return;
        if (inter.id && seenIds.has(inter.id)) return;
        if (inter.id) seenIds.add(inter.id);
        if (json || !process.stdin.isTTY) {
          process.stdout.write(`${JSON.stringify(parsed)}\n`);
        } else {
          queue = queue.then(() =>
            resolveInteractionInteractively(inter, apiOptions).catch((err) => {
              process.stderr.write(
                `[Interaction resolve failed] ${err instanceof Error ? err.message : String(err)}\n`,
              );
            }),
          );
        }
      }
    });

    ws.addEventListener("error", () => {
      if (!closed) {
        closed = true;
        reject(new Error(`WebSocket connection error on ${wsUrl}.`));
      }
    });
    ws.addEventListener("close", () => {
      if (!closed) {
        closed = true;
        resolve();
      }
    });
  });
}

function printUsage() {
  console.log(
    [
      `SapBot CLI v${CLI_VERSION}`,
      "",
      "Options:",
      "  --host <url>             Target SapBot bridge URL (overrides SAPBOT_BRIDGE_URL)",
      "  --token <token>          Bearer token for remote host (overrides SAPBOT_BRIDGE_TOKEN)",
      "  --profile, -p <name>     Use a named host profile from ~/.sapbot/config.json",
      "  --format, -f <mode>      Output format: json (default), table, plain",
      "  --admin-pin <pin>        Admin PIN for privileged operations (or set SAPBOT_ADMIN_PIN)",
      "  --version, -v            Print CLI version",
      "",
      "Usage:",
      "  sapbot-cli login <url-or-pairing-url> [--name <profile>] [--token <token>]",
      "  sapbot-cli host add <name> <url> [--token <token>] [--use]",
      "  sapbot-cli host use <name>",
      "  sapbot-cli host list",
      "  sapbot-cli host remove <name>",
      "  sapbot-cli doctor",
      "  sapbot-cli status",
      "  sapbot-cli usage [days]",
      "  sapbot-cli agents list",
      "  sapbot-cli agents send <agentId> [--wait] [--stream] [--json] [--thread <id>] [--attach <path>] [--timeout <sec>] [prompt...]",
      "  sapbot-cli agents abort <agentId>",
      "  sapbot-cli agents clear-error <agentId>",
      "  sapbot-cli agents queue <agentId>",
      "  sapbot-cli agents queue cancel <itemId>",
      "  sapbot-cli agents queue edit <itemId> <prompt...>",
      "  sapbot-cli agents queue steer <itemId>",
      "  sapbot-cli agents queue move <itemId> <up|down>",
      "  sapbot-cli memories list <agentId>",
      "  sapbot-cli memories search <agentId> <query...>",
      "  sapbot-cli skills list <agentId>",
      "  sapbot-cli knowledge status",
      "  sapbot-cli knowledge reindex [--force]",
      "  sapbot-cli knowledge search <query...> [--limit <n>] [--source <obsidian|shared|workspace>]",
      "  sapbot-cli notifications list [--unread] [--limit <n>] [--category <cat>]",
      "  sapbot-cli notifications read <id|all>",
      "  sapbot-cli briefs list [--limit <n>]",
      "  sapbot-cli briefs generate [--kind <morning|evening|manual>] [--no-deliver]",
      "  sapbot-cli briefs config [--enable|--disable] [--hour <0-23>] [--minute <0-59>] [--timezone <tz>]",
      "  sapbot-cli plugins list",
      "  sapbot-cli plugins reload",
      "  sapbot-cli a2a card",
      "  sapbot-cli a2a tasks [--limit <n>]",
      "  sapbot-cli a2a send <prompt...> [--agent <id>] [--no-execute]",
      "  sapbot-cli a2a get <taskId>",
      "  sapbot-cli a2a cancel <taskId>",
      "  sapbot-cli projects list",
      "  sapbot-cli projects create <name...> [--description <text>]",
      "  sapbot-cli issues list [projectId]",
      "  sapbot-cli issues create <projectId> <title...>",
      "  sapbot-cli issues update <issueId> [--status <status>] [--title <title>] [--priority <priority>] [--assignee <agentId>]",
      "  sapbot-cli artifacts list [--agent <id>] [--thread <id>] [--project <id>] [--kind <kind>] [--limit <n>]",
      "  sapbot-cli artifacts get <artifactId>",
      "  sapbot-cli swarms list",
      "  sapbot-cli swarms get <swarmId>",
      "  sapbot-cli swarms launch <coordinatorAgentId> <title> --goal <goal> --worker <agentId>:<taskBrief>",
      "  sapbot-cli swarms cancel <swarmId>",
      "  sapbot-cli evals run",
      "  sapbot-cli interactions list [agentId]",
      "  sapbot-cli interactions watch [agentId] [--once] [--stream] [--json]",
      "  sapbot-cli interactions approve <id> [--always] [--answer <text>] [--secret <value>]",
      "  sapbot-cli interactions deny <id>",
      "  sapbot-cli audit list [--category <cat>] [--limit <n>]",
      "  sapbot-cli threads messages <threadId>",
      "  sapbot-cli channels list",
      "  sapbot-cli channels send <channelId> <message...>",
      "  sapbot-cli workflows list",
      "  sapbot-cli workflows run <workflowId> [input...]",
      "  sapbot-cli routines list",
      "  sapbot-cli routines run <routineId>",
      "  sapbot-cli sites list",
      "  sapbot-cli estop [status|on [reason]|off]",
    ].join("\n"),
  );
}

async function main() {
  const { adminPin, hostUrl, bridgeToken, profileName, format, args } = extractGlobalCliOptions(
    process.argv.slice(2),
  );
  selectedProfileName = profileName;
  explicitHostOverride = hostUrl;
  explicitTokenOverride = bridgeToken;
  if (hostUrl) {
    process.env.SAPBOT_BRIDGE_URL = hostUrl;
  }
  if (bridgeToken) {
    process.env.SAPBOT_BRIDGE_TOKEN = bridgeToken;
  }
  const emit = (payload) => {
    console.log(formatCliOutput(payload, format));
  };
  const apiOptions = { adminPin };
  const [group, sub, ...rest] = args;

  if (group === "--version" || group === "-v" || group === "version") {
    console.log(`sapbot-cli ${CLI_VERSION}`);
    return;
  }

  if (!group || group === "--help" || group === "-h") {
    printUsage();
    return;
  }

  if (group === "host" || group === "hosts") {
    const cfg = loadCliConfig();
    if (sub === "list" || !sub) {
      const profiles = Object.entries(cfg.profiles).map(([name, entry]) => ({
        name,
        url: entry.url,
        hasToken: Boolean(entry.token),
        active: cfg.activeProfile === name,
        updatedAt: entry.updatedAt || "",
      }));
      emit({ configPath: getCliConfigPath(), activeProfile: cfg.activeProfile || null, profiles });
      return;
    }
    if (sub === "add") {
      let name = "";
      let url = "";
      let token = bridgeToken || "";
      let setActive = false;
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--use" || a === "--default") {
          setActive = true;
        } else if (a === "--token" && rest[i + 1]) {
          token = rest[++i].trim();
        } else if (a.startsWith("--token=")) {
          token = a.slice("--token=".length).trim();
        } else if (!name) {
          name = a.trim();
        } else if (!url) {
          url = a.trim();
        }
      }
      if (!name || !url) {
        throw new Error("Usage: host add <name> <url> [--token <token>] [--use]");
      }
      const parsed = parsePairingOrHostUrl(url);
      const effectiveToken = token || parsed.token;
      cfg.profiles[name] = {
        url: parsed.url,
        ...(effectiveToken ? { token: effectiveToken } : {}),
        updatedAt: new Date().toISOString(),
      };
      if (setActive || !cfg.activeProfile) {
        cfg.activeProfile = name;
      }
      saveCliConfig(cfg);
      emit({
        ok: true,
        profile: name,
        url: parsed.url,
        hasToken: Boolean(effectiveToken),
        active: cfg.activeProfile === name,
      });
      return;
    }
    if (sub === "use") {
      const [name] = rest;
      if (!name) throw new Error("Usage: host use <name>");
      if (!cfg.profiles[name]) {
        throw new Error(`Profile "${name}" not found. Run: sapbot-cli host list`);
      }
      cfg.activeProfile = name;
      saveCliConfig(cfg);
      emit({ ok: true, activeProfile: name, url: cfg.profiles[name].url });
      return;
    }
    if (sub === "remove" || sub === "rm" || sub === "delete") {
      const [name] = rest;
      if (!name) throw new Error("Usage: host remove <name>");
      if (!cfg.profiles[name]) {
        throw new Error(`Profile "${name}" not found.`);
      }
      delete cfg.profiles[name];
      if (cfg.activeProfile === name) {
        cfg.activeProfile = Object.keys(cfg.profiles)[0] || "";
      }
      saveCliConfig(cfg);
      emit({ ok: true, removed: name, activeProfile: cfg.activeProfile || null });
      return;
    }
    throw new Error("Usage: host <add|use|list|remove>");
  }

  if (group === "login") {
    const loginArgs = [sub, ...rest].filter(Boolean);
    let rawTarget = "";
    let customName = "";
    let loginToken = bridgeToken || "";
    let skipVerify = false;
    for (let i = 0; i < loginArgs.length; i++) {
      const a = loginArgs[i];
      if (a === "--name" && loginArgs[i + 1]) {
        customName = loginArgs[++i].trim();
      } else if (a.startsWith("--name=")) {
        customName = a.slice("--name=".length).trim();
      } else if (a === "--token" && loginArgs[i + 1]) {
        loginToken = loginArgs[++i].trim();
      } else if (a.startsWith("--token=")) {
        loginToken = a.slice("--token=".length).trim();
      } else if (a === "--no-verify") {
        skipVerify = true;
      } else if (!rawTarget) {
        rawTarget = a;
      }
    }
    if (!rawTarget) {
      throw new Error("Usage: login <url-or-pairing-url> [--name <profile>] [--token <token>]");
    }
    const parsed = parsePairingOrHostUrl(rawTarget);
    let effectiveToken = loginToken || parsed.token;
    if (!effectiveToken && process.stdin.isTTY) {
      effectiveToken = await promptMaskedInput("Enter SapBot Bridge Token: ");
    }
    if (!effectiveToken) {
      throw new Error("Missing token. Pass --token <token> or provide a pairing URL containing #token=...");
    }
    let serverInfo = null;
    if (!skipVerify) {
      const res = await fetch(`${parsed.url}/api/info`, {
        headers: { Authorization: `Bearer ${effectiveToken}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        throw new Error(`Login verification failed (HTTP ${res.status}): ${await res.text()}`);
      }
      serverInfo = await res.json();
    }
    const profileKey =
      (customName || serverInfo?.name || parsed.suggestedName || "default")
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "default";
    const cfg = loadCliConfig();
    cfg.profiles[profileKey] = {
      url: parsed.url,
      token: effectiveToken,
      updatedAt: new Date().toISOString(),
    };
    cfg.activeProfile = profileKey;
    saveCliConfig(cfg);
    emit({
      ok: true,
      profile: profileKey,
      url: parsed.url,
      verified: !skipVerify,
      server: serverInfo
        ? { name: serverInfo.name, mode: serverInfo.mode, version: serverInfo.version }
        : null,
    });
    return;
  }

  if (group === "doctor") {
    const checks = [];
    let endpoint;
    try {
      endpoint = resolveBridgeEndpoint();
      checks.push({
        id: "endpoint",
        status: "pass",
        message: `Target endpoint: ${endpoint.baseUrl}${endpoint.profile ? ` (profile: ${endpoint.profile.name})` : ""}`,
      });
    } catch (err) {
      checks.push({
        id: "endpoint",
        status: "fail",
        message: err instanceof Error ? err.message : String(err),
      });
      emit({ ok: false, cliVersion: CLI_VERSION, checks });
      process.exitCode = 1;
      return;
    }

    const t0 = Date.now();
    try {
      const healthRes = await fetch(`${endpoint.baseUrl}/health`, {
        signal: AbortSignal.timeout(5000),
      });
      const latencyMs = Date.now() - t0;
      checks.push({
        id: "health",
        status: healthRes.ok ? "pass" : "fail",
        message: `GET /health -> HTTP ${healthRes.status} (${latencyMs}ms)`,
      });
    } catch (err) {
      checks.push({
        id: "health",
        status: "fail",
        message: `Unable to reach ${endpoint.baseUrl}/health: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    try {
      const info = await api("GET", "/api/info", undefined, apiOptions);
      checks.push({
        id: "auth",
        status: "pass",
        message: `Authenticated as ${info?.name || "SapBot"} (${info?.mode || "unknown"} v${info?.version || "?"})`,
      });
    } catch (err) {
      checks.push({
        id: "auth",
        status: "fail",
        message: err instanceof Error ? err.message : String(err),
      });
    }

    try {
      const estop = await api("GET", "/api/estop", undefined, apiOptions);
      checks.push({
        id: "estop",
        status: estop?.engaged ? "warn" : "pass",
        message: estop?.engaged ? `ESTOP is ENGAGED (${estop.reason || "no reason"})` : "ESTOP is disengaged",
      });
    } catch {
      // Ignore if older server lacks /api/estop
    }

    const ok = checks.every((c) => c.status !== "fail");
    emit({ ok, cliVersion: CLI_VERSION, endpoint: endpoint.baseUrl, checks });
    if (!ok) process.exitCode = 1;
    return;
  }

  if (group === "status") {
    emit(await api("GET", "/api/info", undefined, apiOptions));
    return;
  }
  if (group === "agents" && sub === "list") {
    emit(await api("GET", "/api/agents", undefined, apiOptions));
    return;
  }
  if (group === "agents" && sub === "send") {
    const parsedSend = parseAgentSendArgs(rest);
    const { agentId, wait, stream, json, threadId, attachmentPaths, timeoutMs } = parsedSend;
    const stdinText = await readPipedStdin(Boolean(parsedSend.prompt));
    const prompt =
      parsedSend.prompt && stdinText
        ? `${parsedSend.prompt}\n\n${stdinText}`
        : parsedSend.prompt || stdinText;
    if (!agentId || !prompt) {
      throw new Error(
        "Usage: agents send <agentId> [--wait] [--stream] [--json] [--thread <id>] [--attach <path>] [--timeout <sec>] [prompt] (or pipe stdin)",
      );
    }
    if (stream) {
      await streamAgentSend({
        agentId,
        prompt,
        threadId,
        attachmentPaths,
        json,
        timeoutMs,
        adminPin,
      });
      return;
    }
    const result = await api(
      "POST",
      `/api/agents/${encodeURIComponent(agentId)}/messages`,
      {
        prompt,
        separateTurn: true,
        attachmentPaths,
        ...(threadId ? { threadId } : {}),
      },
      apiOptions,
    );
    if (wait && result?.thread?.id && result?.userMessage?.id) {
      const assistantMessage = await waitForAssistantReply(
        result.thread.id,
        result.userMessage.id,
        timeoutMs,
        apiOptions,
      );
      emit({ ...result, assistantMessage });
      return;
    }
    emit(result);
    return;
  }
  if (group === "agents" && sub === "abort") {
    const [agentId] = rest;
    if (!agentId) throw new Error("Usage: agents abort <agentId>");
    console.log(
      JSON.stringify(
        await api("POST", `/api/agents/${encodeURIComponent(agentId)}/abort`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "agents" && sub === "clear-error") {
    const [agentId] = rest;
    if (!agentId) throw new Error("Usage: agents clear-error <agentId>");
    console.log(
      JSON.stringify(
        await api("POST", `/api/agents/${encodeURIComponent(agentId)}/clear-error`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "agents" && sub === "queue") {
    const [qSub, qTarget, ...qRest] = rest;
    if (!qSub) throw new Error("Usage: agents queue <agentId|cancel|edit|steer|move> ...");
    if (qSub === "cancel") {
      if (!qTarget) throw new Error("Usage: agents queue cancel <itemId>");
      console.log(
        JSON.stringify(
          await api("DELETE", `/api/queue/${encodeURIComponent(qTarget)}`, undefined, apiOptions),
          null,
          2,
        ),
      );
      return;
    }
    if (qSub === "edit") {
      const prompt = qRest.join(" ").trim();
      if (!qTarget || !prompt) throw new Error("Usage: agents queue edit <itemId> <prompt...>");
      console.log(
        JSON.stringify(
          await api("PATCH", `/api/queue/${encodeURIComponent(qTarget)}`, { prompt }, apiOptions),
          null,
          2,
        ),
      );
      return;
    }
    if (qSub === "steer") {
      if (!qTarget) throw new Error("Usage: agents queue steer <itemId>");
      console.log(
        JSON.stringify(
          await api("POST", `/api/queue/${encodeURIComponent(qTarget)}/steer`, undefined, apiOptions),
          null,
          2,
        ),
      );
      return;
    }
    if (qSub === "move") {
      const direction = (qRest[0] || "").toLowerCase();
      if (!qTarget || (direction !== "up" && direction !== "down")) {
        throw new Error("Usage: agents queue move <itemId> <up|down>");
      }
      console.log(
        JSON.stringify(
          await api("POST", `/api/queue/${encodeURIComponent(qTarget)}/reorder`, { direction }, apiOptions),
          null,
          2,
        ),
      );
      return;
    }
    const agentId = qSub === "list" ? qTarget : qSub;
    if (!agentId) throw new Error("Usage: agents queue <agentId>");
    console.log(
      JSON.stringify(
        await api("GET", `/api/agents/${encodeURIComponent(agentId)}/queue`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "interactions" && sub === "list") {
    const [agentId] = rest;
    const qs = agentId ? `?agentId=${encodeURIComponent(agentId)}` : "";
    console.log(JSON.stringify(await api("GET", `/api/interactions${qs}`, undefined, apiOptions), null, 2));
    return;
  }
  if (group === "interactions" && sub === "watch") {
    let agentId = "";
    let once = false;
    let streamLive = false;
    let jsonOut = false;
    for (const a of rest) {
      if (a === "--once") once = true;
      else if (a === "--stream" || a === "--live") streamLive = true;
      else if (a === "--json") jsonOut = true;
      else if (!agentId) agentId = a;
    }
    if (!once && (streamLive || process.stdin.isTTY)) {
      await watchInteractionsLive({ agentId, json: jsonOut, apiOptions });
      return;
    }
    const qs = agentId ? `?agentId=${encodeURIComponent(agentId)}` : "";
    const data = await api("GET", `/api/interactions${qs}`, undefined, apiOptions);
    const items = Array.isArray(data?.interactions) ? data.interactions : [];
    emit({ interactions: items });
    return;
  }
  if (group === "interactions" && sub === "approve") {
    const { interactionId, answer, secretValue, alwaysAllow } = parseInteractionApproveArgs(rest);
    if (!interactionId) {
      throw new Error("Usage: interactions approve <id> [--always] [--answer <text>] [--secret <value>]");
    }
    const body = {
      interactionId,
      approved: true,
      ...(alwaysAllow ? { alwaysAllow: true } : {}),
      ...(answer !== undefined ? { answers: parseInteractionAnswerPayload(answer) } : {}),
      ...(secretValue !== undefined ? { secretValue } : {}),
    };
    console.log(JSON.stringify(await api("POST", "/api/interactions/resolve", body, apiOptions), null, 2));
    return;
  }
  if (group === "audit" && sub === "list") {
    let category;
    let limit;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "--category" && rest[i + 1]) category = rest[++i];
      else if (rest[i] === "--limit" && rest[i + 1]) limit = rest[++i];
    }
    const params = new URLSearchParams();
    if (category) params.set("category", category);
    if (limit) params.set("limit", limit);
    const qs = params.toString();
    console.log(
      JSON.stringify(
        await api("GET", `/api/audit-logs${qs ? `?${qs}` : ""}`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "interactions" && sub === "deny") {
    const [interactionId] = rest;
    if (!interactionId) {
      throw new Error("Usage: interactions deny <id>");
    }
    console.log(
      JSON.stringify(
        await api("POST", "/api/interactions/resolve", { interactionId, approved: false }, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "threads" && sub === "messages") {
    const [threadId] = rest;
    if (!threadId) throw new Error("Usage: threads messages <threadId>");
    console.log(
      JSON.stringify(
        await api("GET", `/api/threads/${encodeURIComponent(threadId)}/messages`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "channels" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/channels", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "channels" && sub === "send") {
    const [channelId, ...msgParts] = rest;
    if (!channelId || msgParts.length === 0) {
      throw new Error("Usage: channels send <channelId> <message>");
    }
    console.log(
      JSON.stringify(
        await api(
          "POST",
          `/api/channels/${encodeURIComponent(channelId)}/messages`,
          {
            content: msgParts.join(" "),
            attachmentPaths: [],
          },
          apiOptions,
        ),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "workflows" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/workflows", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "workflows" && sub === "run") {
    const [workflowId, ...inputParts] = rest;
    if (!workflowId) throw new Error("Usage: workflows run <workflowId> [input]");
    console.log(
      JSON.stringify(
        await api(
          "POST",
          `/api/workflows/${encodeURIComponent(workflowId)}/run`,
          {
            input: inputParts.join(" "),
          },
          apiOptions,
        ),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "routines" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/routines", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "routines" && sub === "run") {
    const [routineId] = rest;
    if (!routineId) throw new Error("Usage: routines run <routineId>");
    console.log(
      JSON.stringify(
        await api("POST", `/api/routines/${encodeURIComponent(routineId)}/run`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "sites" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/sites", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "usage") {
    const days = sub && /^\d+$/.test(sub) ? `?days=${sub}` : "";
    console.log(JSON.stringify(await api("GET", `/api/usage${days}`, undefined, apiOptions), null, 2));
    return;
  }
  if (group === "memories" && sub === "list") {
    const [agentId] = rest;
    if (!agentId) throw new Error("Usage: memories list <agentId>");
    console.log(
      JSON.stringify(
        await api("GET", `/api/agents/${encodeURIComponent(agentId)}/memories`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "memories" && sub === "search") {
    const [agentId, ...queryParts] = rest;
    const query = queryParts.join(" ").trim();
    if (!agentId || !query) throw new Error("Usage: memories search <agentId> <query...>");
    console.log(
      JSON.stringify(
        await api(
          "GET",
          `/api/agents/${encodeURIComponent(agentId)}/memories/search?q=${encodeURIComponent(query)}`,
          undefined,
          apiOptions,
        ),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "skills" && sub === "list") {
    const [agentId] = rest;
    if (!agentId) throw new Error("Usage: skills list <agentId>");
    console.log(
      JSON.stringify(
        await api("GET", `/api/agents/${encodeURIComponent(agentId)}/skills`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "projects" && sub === "list") {
    emit(await api("GET", "/api/projects", undefined, apiOptions));
    return;
  }
  if (group === "projects" && sub === "create") {
    let description = "";
    const nameParts = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if ((a === "--description" || a === "-d") && rest[i + 1]) {
        description = rest[++i];
      } else if (a.startsWith("--description=")) {
        description = a.slice("--description=".length);
      } else {
        nameParts.push(a);
      }
    }
    const name = nameParts.join(" ").trim();
    if (!name) throw new Error("Usage: projects create <name...> [--description <text>]");
    emit(await api("POST", "/api/projects", { name, description }, apiOptions));
    return;
  }
  if (group === "issues" && sub === "list") {
    const [projectId] = rest;
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    emit(await api("GET", `/api/issues${qs}`, undefined, apiOptions));
    return;
  }
  if (group === "issues" && sub === "create") {
    const [projectId, ...titleParts] = rest;
    const title = titleParts.join(" ").trim();
    if (!projectId || !title) throw new Error("Usage: issues create <projectId> <title...>");
    emit(await api("POST", "/api/issues", { projectId, title, description: "" }, apiOptions));
    return;
  }
  if (group === "issues" && sub === "update") {
    let issueId = "";
    const patch = {};
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === "--status" && rest[i + 1]) patch.status = rest[++i];
      else if (a.startsWith("--status=")) patch.status = a.slice("--status=".length);
      else if (a === "--title" && rest[i + 1]) patch.title = rest[++i];
      else if (a.startsWith("--title=")) patch.title = a.slice("--title=".length);
      else if (a === "--description" && rest[i + 1]) patch.description = rest[++i];
      else if (a.startsWith("--description=")) patch.description = a.slice("--description=".length);
      else if (a === "--priority" && rest[i + 1]) patch.priority = rest[++i];
      else if (a.startsWith("--priority=")) patch.priority = a.slice("--priority=".length);
      else if (a === "--assignee" && rest[i + 1]) patch.assigneeAgentId = rest[++i];
      else if (a.startsWith("--assignee=")) patch.assigneeAgentId = a.slice("--assignee=".length);
      else if (!issueId) issueId = a;
    }
    if (!issueId || Object.keys(patch).length === 0) {
      throw new Error(
        "Usage: issues update <issueId> [--status <status>] [--title <title>] [--priority <priority>] [--assignee <agentId>]",
      );
    }
    emit(await api("PATCH", `/api/issues/${encodeURIComponent(issueId)}`, patch, apiOptions));
    return;
  }
  if (group === "swarms" && sub === "list") {
    emit(await api("GET", "/api/swarms", undefined, apiOptions));
    return;
  }
  if (group === "swarms" && sub === "get") {
    const [swarmId] = rest;
    if (!swarmId) throw new Error("Usage: swarms get <swarmId>");
    emit(await api("GET", `/api/swarms/${encodeURIComponent(swarmId)}`, undefined, apiOptions));
    return;
  }
  if (group === "swarms" && sub === "launch") {
    let coordinatorAgentId = "";
    let title = "";
    let goal = "";
    let workspaceMode = "inherit";
    const workers = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === "--goal" && rest[i + 1]) {
        goal = rest[++i];
      } else if (a.startsWith("--goal=")) {
        goal = a.slice("--goal=".length);
      } else if (a === "--workspace-mode" && rest[i + 1]) {
        workspaceMode = rest[++i];
      } else if (a === "--worker" && rest[i + 1]) {
        const spec = rest[++i];
        const colonIdx = spec.indexOf(":");
        if (colonIdx <= 0) {
          throw new Error(`Invalid --worker "${spec}". Expected <agentId>:<taskBrief>.`);
        }
        const workerAgentId = spec.slice(0, colonIdx).trim();
        const taskBrief = spec.slice(colonIdx + 1).trim();
        workers.push({
          name: `worker-${workers.length + 1}`,
          agentId: workerAgentId,
          taskBrief,
          workspaceMode: workspaceMode === "worktree" ? "worktree" : "inherit",
        });
      } else if (a === "--workers-json" && rest[i + 1]) {
        const parsedWorkers = JSON.parse(rest[++i]);
        if (!Array.isArray(parsedWorkers)) {
          throw new Error("--workers-json must be a JSON array.");
        }
        workers.push(...parsedWorkers);
      } else if (!coordinatorAgentId) {
        coordinatorAgentId = a;
      } else if (!title) {
        title = a;
      } else if (!goal) {
        goal = a;
      }
    }
    if (!coordinatorAgentId || !title || !goal || workers.length === 0) {
      throw new Error(
        "Usage: swarms launch <coordinatorAgentId> <title> --goal <goal> --worker <agentId>:<taskBrief>",
      );
    }
    emit(await api("POST", "/api/swarms", { coordinatorAgentId, title, goal, workers }, apiOptions));
    return;
  }
  if (group === "swarms" && sub === "cancel") {
    const [swarmId] = rest;
    if (!swarmId) throw new Error("Usage: swarms cancel <swarmId>");
    emit(await api("POST", `/api/swarms/${encodeURIComponent(swarmId)}/cancel`, {}, apiOptions));
    return;
  }
  if (group === "knowledge") {
    if (sub === "status") {
      emit(await api("GET", "/api/knowledge/index/status", undefined, apiOptions));
      return;
    }
    if (sub === "reindex") {
      const force = rest.includes("--force");
      emit(await api("POST", "/api/knowledge/index/reindex", { force }, apiOptions));
      return;
    }
    if (sub === "search") {
      let limit = "";
      let sourceKind = "";
      const queryParts = [];
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--limit" && rest[i + 1]) limit = rest[++i];
        else if (a.startsWith("--limit=")) limit = a.slice("--limit=".length);
        else if (a === "--source" && rest[i + 1]) sourceKind = rest[++i];
        else if (a.startsWith("--source=")) sourceKind = a.slice("--source=".length);
        else queryParts.push(a);
      }
      const q = queryParts.join(" ").trim();
      if (!q)
        throw new Error(
          "Usage: knowledge search <query...> [--limit <n>] [--source <obsidian|shared|workspace>]",
        );
      const params = new URLSearchParams({ q });
      if (limit) params.set("limit", limit);
      if (sourceKind) params.set("sourceKind", sourceKind);
      emit(await api("GET", `/api/knowledge/index/search?${params.toString()}`, undefined, apiOptions));
      return;
    }
    throw new Error("Usage: knowledge <status|reindex|search>");
  }
  if (group === "notifications") {
    if (sub === "list" || !sub) {
      let unreadOnly = false;
      let limit = "";
      let category = "";
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--unread" || a === "--unread-only") unreadOnly = true;
        else if (a === "--limit" && rest[i + 1]) limit = rest[++i];
        else if (a.startsWith("--limit=")) limit = a.slice("--limit=".length);
        else if (a === "--category" && rest[i + 1]) category = rest[++i];
        else if (a.startsWith("--category=")) category = a.slice("--category=".length);
      }
      const params = new URLSearchParams();
      if (unreadOnly) params.set("unreadOnly", "true");
      if (limit) params.set("limit", limit);
      if (category) params.set("category", category);
      const qs = params.toString();
      emit(await api("GET", `/api/notifications${qs ? `?${qs}` : ""}`, undefined, apiOptions));
      return;
    }
    if (sub === "read") {
      const [id] = rest;
      if (!id) throw new Error("Usage: notifications read <id|all>");
      if (id === "all" || id === "--all") {
        emit(await api("POST", "/api/notifications/read-all", {}, apiOptions));
      } else {
        emit(await api("POST", `/api/notifications/${encodeURIComponent(id)}/read`, {}, apiOptions));
      }
      return;
    }
    throw new Error("Usage: notifications <list|read>");
  }
  if (group === "briefs") {
    if (sub === "list" || !sub) {
      let limit = "";
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--limit" && rest[i + 1]) limit = rest[++i];
        else if (a.startsWith("--limit=")) limit = a.slice("--limit=".length);
      }
      const qs = limit ? `?limit=${encodeURIComponent(limit)}` : "";
      emit(await api("GET", `/api/briefs${qs}`, undefined, apiOptions));
      return;
    }
    if (sub === "generate") {
      let kind = "manual";
      let deliver = true;
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--kind" && rest[i + 1]) kind = rest[++i];
        else if (a.startsWith("--kind=")) kind = a.slice("--kind=".length);
        else if (a === "--no-deliver") deliver = false;
      }
      emit(await api("POST", "/api/briefs/generate", { kind, deliver }, apiOptions));
      return;
    }
    if (sub === "config") {
      const patch = {};
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--enable") patch.enabled = true;
        else if (a === "--disable") patch.enabled = false;
        else if (a === "--hour" && rest[i + 1]) patch.hour = Number(rest[++i]);
        else if (a.startsWith("--hour=")) patch.hour = Number(a.slice("--hour=".length));
        else if (a === "--minute" && rest[i + 1]) patch.minute = Number(rest[++i]);
        else if (a.startsWith("--minute=")) patch.minute = Number(a.slice("--minute=".length));
        else if (a === "--timezone" && rest[i + 1]) patch.timezone = rest[++i];
        else if (a.startsWith("--timezone=")) patch.timezone = a.slice("--timezone=".length);
      }
      if (Object.keys(patch).length === 0) {
        emit(await api("GET", "/api/briefs/config", undefined, apiOptions));
      } else {
        emit(await api("PUT", "/api/briefs/config", patch, apiOptions));
      }
      return;
    }
    throw new Error("Usage: briefs <list|generate|config>");
  }
  if (group === "plugins") {
    if (sub === "list" || !sub) {
      emit(await api("GET", "/api/plugins", undefined, apiOptions));
      return;
    }
    if (sub === "reload") {
      emit(await api("POST", "/api/plugins/reload", {}, apiOptions));
      return;
    }
    throw new Error("Usage: plugins <list|reload>");
  }
  if (group === "a2a") {
    if (sub === "card" || !sub) {
      emit(
        await api("POST", "/api/a2a", { jsonrpc: "2.0", id: "cli-card", method: "agent/card" }, apiOptions),
      );
      return;
    }
    if (sub === "tasks") {
      let limit = 50;
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--limit" && rest[i + 1]) limit = Number(rest[++i]);
        else if (a.startsWith("--limit=")) limit = Number(a.slice("--limit=".length));
      }
      emit(
        await api(
          "POST",
          "/api/a2a",
          { jsonrpc: "2.0", id: "cli-list", method: "tasks/list", params: { limit } },
          apiOptions,
        ),
      );
      return;
    }
    if (sub === "get") {
      const [taskId] = rest;
      if (!taskId) throw new Error("Usage: a2a get <taskId>");
      emit(
        await api(
          "POST",
          "/api/a2a",
          { jsonrpc: "2.0", id: "cli-get", method: "tasks/get", params: { id: taskId } },
          apiOptions,
        ),
      );
      return;
    }
    if (sub === "cancel") {
      const [taskId] = rest;
      if (!taskId) throw new Error("Usage: a2a cancel <taskId>");
      emit(
        await api(
          "POST",
          "/api/a2a",
          { jsonrpc: "2.0", id: "cli-cancel", method: "tasks/cancel", params: { id: taskId } },
          apiOptions,
        ),
      );
      return;
    }
    if (sub === "send") {
      let agentId = "";
      let execute = true;
      const words = [];
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--agent" && rest[i + 1]) agentId = rest[++i];
        else if (a.startsWith("--agent=")) agentId = a.slice("--agent=".length);
        else if (a === "--no-execute") execute = false;
        else words.push(a);
      }
      const prompt = words.join(" ").trim();
      if (!prompt) throw new Error("Usage: a2a send <prompt...> [--agent <id>] [--no-execute]");
      emit(
        await api(
          "POST",
          "/api/a2a",
          {
            jsonrpc: "2.0",
            id: "cli-send",
            method: "tasks/send",
            params: {
              ...(agentId ? { agentId } : {}),
              execute,
              message: { role: "user", parts: [{ type: "text", text: prompt }] },
            },
          },
          apiOptions,
        ),
      );
      return;
    }
    throw new Error("Usage: a2a <card|tasks|send|get|cancel>");
  }
  if (group === "artifacts") {
    if (sub === "list") {
      const params = new URLSearchParams();
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === "--agent" && rest[i + 1]) params.set("agentId", rest[++i]);
        else if (a === "--thread" && rest[i + 1]) params.set("threadId", rest[++i]);
        else if (a === "--channel" && rest[i + 1]) params.set("channelId", rest[++i]);
        else if (a === "--project" && rest[i + 1]) params.set("projectId", rest[++i]);
        else if (a === "--kind" && rest[i + 1]) params.set("kind", rest[++i]);
        else if (a === "--limit" && rest[i + 1]) params.set("limit", rest[++i]);
      }
      const qs = params.toString();
      emit(await api("GET", `/api/artifacts${qs ? `?${qs}` : ""}`, undefined, apiOptions));
      return;
    }
    if (sub === "get") {
      const [artifactId] = rest;
      if (!artifactId) throw new Error("Usage: artifacts get <artifactId>");
      emit(await api("GET", `/api/artifacts/${encodeURIComponent(artifactId)}`, undefined, apiOptions));
      return;
    }
    throw new Error("Usage: artifacts <list|get>");
  }
  if (group === "evals" && sub === "run") {
    console.log(JSON.stringify(await api("POST", "/api/evals/offline", {}, apiOptions), null, 2));
    return;
  }
  if (group === "estop") {
    const action = (sub || "status").toLowerCase();
    if (action === "status") {
      console.log(JSON.stringify(await api("GET", "/api/estop", undefined, apiOptions), null, 2));
      return;
    }
    if (action === "on" || action === "engage") {
      const reason = rest.join(" ").trim();
      console.log(
        JSON.stringify(await api("POST", "/api/estop", reason ? { reason } : {}, apiOptions), null, 2),
      );
      return;
    }
    if (action === "off" || action === "release") {
      console.log(JSON.stringify(await api("DELETE", "/api/estop", undefined, apiOptions), null, 2));
      return;
    }
    throw new Error("Usage: estop [status|on [reason]|off]");
  }

  throw new Error(`Unknown command: ${args.join(" ")}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
