#!/usr/bin/env node
/**
 * SapBot Local CLI (`sapbot-cli.mjs`)
 * Talks to the running SapBot desktop instance via its authenticated local HTTP/WebSocket bridge.
 */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";

let cachedCliAdminPin = "";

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
  if (process.env.SAPBOT_BRIDGE_URL?.trim()) {
    return {
      baseUrl: process.env.SAPBOT_BRIDGE_URL.trim().replace(/\/+$/, ""),
      dbPath: null,
    };
  }
  if (process.env.SAPBOT_BRIDGE_PORT?.trim()) {
    const port = Number(process.env.SAPBOT_BRIDGE_PORT.trim());
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      return { baseUrl: `http://127.0.0.1:${port}`, dbPath: null };
    }
  }
  for (const dbPath of getDbCandidates()) {
    const runtimeBridgePath = path.join(path.dirname(dbPath), "runtime-bridge.json");
    if (!existsSync(runtimeBridgePath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(runtimeBridgePath, "utf8"));
      if (typeof parsed?.port === "number" && parsed.port > 0 && parsed.port <= 65535) {
        return { baseUrl: `http://127.0.0.1:${parsed.port}`, dbPath };
      }
    } catch {
      // Ignore malformed runtime-bridge.json and continue fallback scan
    }
  }
  return { baseUrl: "http://127.0.0.1:4820", dbPath: null };
}

function resolveWsUrl(baseUrl) {
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

async function resolveBridgeToken(preferredDbPath = null) {
  if (process.env.SAPBOT_BRIDGE_TOKEN?.trim()) {
    return process.env.SAPBOT_BRIDGE_TOKEN.trim();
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
  throw new Error("Missing SAPBOT_BRIDGE_TOKEN and could not read local bridge_auth_token from SapBot DB.");
}

function extractGlobalCliOptions(rawArgs) {
  let adminPin = "";
  let hostUrl = "";
  let bridgeToken = "";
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
    remaining.push(arg);
  }
  return { adminPin, hostUrl, bridgeToken, args: remaining };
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
  const token = await resolveBridgeToken(endpoint.dbPath);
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
  const token = await resolveBridgeToken(endpoint.dbPath);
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

function printUsage() {
  console.log(
    [
      "SapBot CLI",
      "",
      "Options:",
      "  --host <url>        Target SapBot bridge URL (overrides SAPBOT_BRIDGE_URL)",
      "  --token <token>     Bearer token for remote host (overrides SAPBOT_BRIDGE_TOKEN)",
      "  --admin-pin <pin>   Admin PIN for privileged operations (or set SAPBOT_ADMIN_PIN)",
      "",
      "Usage:",
      "  sapbot-cli status",
      "  sapbot-cli usage [days]",
      "  sapbot-cli agents list",
      "  sapbot-cli agents send <agentId> [--wait] [--stream] [--json] [--thread <id>] [--attach <path>] [--timeout <sec>] <prompt...>",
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
      "  sapbot-cli projects list",
      "  sapbot-cli issues list [projectId]",
      "  sapbot-cli issues create <projectId> <title...>",
      "  sapbot-cli swarms list",
      "  sapbot-cli swarms get <swarmId>",
      "  sapbot-cli evals run",
      "  sapbot-cli interactions list [agentId]",
      "  sapbot-cli interactions watch [agentId]",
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
  const { adminPin, hostUrl, bridgeToken, args } = extractGlobalCliOptions(process.argv.slice(2));
  if (hostUrl) {
    process.env.SAPBOT_BRIDGE_URL = hostUrl;
  }
  if (bridgeToken) {
    process.env.SAPBOT_BRIDGE_TOKEN = bridgeToken;
  }
  const apiOptions = { adminPin };
  const [group, sub, ...rest] = args;

  if (!group || group === "--help" || group === "-h") {
    printUsage();
    return;
  }

  if (group === "status") {
    console.log(JSON.stringify(await api("GET", "/api/info", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "agents" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/agents", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "agents" && sub === "send") {
    const { agentId, wait, stream, json, threadId, attachmentPaths, timeoutMs, prompt } =
      parseAgentSendArgs(rest);
    if (!agentId || !prompt) {
      throw new Error(
        "Usage: agents send <agentId> [--wait] [--stream] [--json] [--thread <id>] [--attach <path>] [--timeout <sec>] <prompt>",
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
      console.log(JSON.stringify({ ...result, assistantMessage }, null, 2));
      return;
    }
    console.log(JSON.stringify(result, null, 2));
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
    const [agentId] = rest;
    const qs = agentId ? `?agentId=${encodeURIComponent(agentId)}` : "";
    const data = await api("GET", `/api/interactions${qs}`, undefined, apiOptions);
    const items = Array.isArray(data?.interactions) ? data.interactions : [];
    if (items.length === 0) {
      console.log(JSON.stringify({ interactions: [] }, null, 2));
      return;
    }
    if (!process.stdin.isTTY) {
      console.log(JSON.stringify({ interactions: items }, null, 2));
      return;
    }
    for (const inter of items) {
      await resolveInteractionInteractively(inter, apiOptions);
    }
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
    console.log(JSON.stringify(await api("GET", "/api/projects", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "issues" && sub === "list") {
    const [projectId] = rest;
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
    console.log(JSON.stringify(await api("GET", `/api/issues${qs}`, undefined, apiOptions), null, 2));
    return;
  }
  if (group === "issues" && sub === "create") {
    const [projectId, ...titleParts] = rest;
    const title = titleParts.join(" ").trim();
    if (!projectId || !title) throw new Error("Usage: issues create <projectId> <title...>");
    console.log(
      JSON.stringify(
        await api("POST", "/api/issues", { projectId, title, description: "" }, apiOptions),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "swarms" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/swarms", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "swarms" && sub === "get") {
    const [swarmId] = rest;
    if (!swarmId) throw new Error("Usage: swarms get <swarmId>");
    console.log(
      JSON.stringify(
        await api("GET", `/api/swarms/${encodeURIComponent(swarmId)}`, undefined, apiOptions),
        null,
        2,
      ),
    );
    return;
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
