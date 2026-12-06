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
  return [
    process.env.SAPBOT_DB_PATH?.trim() || "",
    dataDir ? path.join(path.resolve(dataDir), "sapbot.db") : "",
    path.join(os.homedir(), ".sapbot-server", "sapbot.db"),
    path.join(os.homedir(), "Library", "Application Support", "@sapbot", "desktop", "sapbot.db"),
    path.join(os.homedir(), "Library", "Application Support", "SapBot", "sapbot.db"),
    path.join(os.homedir(), "Library", "Application Support", "SapBot Desktop", "sapbot.db"),
    path.join(os.homedir(), ".config", "SapBot", "sapbot.db"),
    path.join(os.homedir(), ".config", "@sapbot", "desktop", "sapbot.db"),
  ].filter(Boolean);
}

function resolveBridgeUrl() {
  if (process.env.SAPBOT_BRIDGE_URL?.trim()) {
    return process.env.SAPBOT_BRIDGE_URL.trim().replace(/\/+$/, "");
  }
  if (process.env.SAPBOT_BRIDGE_PORT?.trim()) {
    const port = Number(process.env.SAPBOT_BRIDGE_PORT.trim());
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      return `http://127.0.0.1:${port}`;
    }
  }
  for (const dbPath of getDbCandidates()) {
    const runtimeBridgePath = path.join(path.dirname(dbPath), "runtime-bridge.json");
    if (!existsSync(runtimeBridgePath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(runtimeBridgePath, "utf8"));
      if (typeof parsed?.port === "number" && parsed.port > 0 && parsed.port <= 65535) {
        return `http://127.0.0.1:${parsed.port}`;
      }
    } catch {
      // Ignore malformed runtime-bridge.json and continue fallback scan
    }
  }
  return "http://127.0.0.1:4820";
}

function resolveWsUrl(baseUrl) {
  const url = new URL(`${baseUrl.replace(/\/+$/, "")}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}

async function resolveBridgeToken() {
  if (process.env.SAPBOT_BRIDGE_TOKEN?.trim()) {
    return process.env.SAPBOT_BRIDGE_TOKEN.trim();
  }
  for (const dbPath of getDbCandidates()) {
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

function extractGlobalAdminPin(rawArgs) {
  let adminPin = "";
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
    remaining.push(arg);
  }
  return { adminPin, args: remaining };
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

async function promptAdminPinMasked() {
  if (!process.stdin.isTTY) return "";

  if (typeof process.stdin.setRawMode !== "function") {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = await rl.question("Enter Remote Admin PIN: ");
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
          reject(new Error("Admin PIN prompt cancelled."));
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

    process.stderr.write("Enter Remote Admin PIN: ");
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function api(method, pathname, body, options = {}) {
  const token = await resolveBridgeToken();
  const timeoutMsRaw = Number(process.env.SAPBOT_CLI_TIMEOUT_MS?.trim() || "30000");
  const timeoutMs = Number.isFinite(timeoutMsRaw) && timeoutMsRaw > 0 ? timeoutMsRaw : 30000;
  const baseUrl = resolveBridgeUrl();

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
  let timeoutSec = 120;
  const promptParts = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--wait" || arg === "-w") {
      wait = true;
    } else if (arg === "--stream") {
      stream = true;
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
    timeoutMs: Math.round(timeoutSec * 1000),
    prompt: promptParts.join(" "),
  };
}

function parseInteractionApproveArgs(rest) {
  let interactionId = "";
  let answer;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--answer") {
      if (i + 1 >= rest.length) {
        throw new Error("--answer requires a value.");
      }
      answer = rest[++i];
    } else if (arg.startsWith("--answer=")) {
      answer = arg.slice("--answer=".length);
    } else if (!interactionId) {
      interactionId = arg;
    } else {
      throw new Error(`Unexpected argument for interactions approve: ${arg}`);
    }
  }
  return { interactionId, answer };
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
    const userIdx = messages.findIndex((m) => m.id === userMessageId);
    const tail = userIdx >= 0 ? messages.slice(userIdx + 1) : messages;
    const reply = tail.find(
      (m) =>
        m.role === "assistant" &&
        (m.status === "completed" || m.status === "error" || m.status === "interrupted"),
    );
    if (reply) {
      return reply;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for assistant reply.`);
}

async function streamAgentSend({ agentId, prompt, timeoutMs, adminPin }) {
  if (typeof globalThis.WebSocket !== "function") {
    throw new Error("Built-in WebSocket is unavailable; Node.js 22+ is required for --stream.");
  }

  const token = await resolveBridgeToken();
  const wsUrl = resolveWsUrl(resolveBridgeUrl());
  const ws = new globalThis.WebSocket(wsUrl);

  let targetThreadId = null;
  let targetUserMessageId = null;
  const bufferedEvents = [];
  let hasStreamedOutput = false;
  let endsWithNewline = true;
  let settled = false;
  let authSettled = false;
  let timeoutTimer = null;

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

  const cleanup = () => {
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
  };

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
    if (hasStreamedOutput && !endsWithNewline) {
      process.stdout.write("\n");
      endsWithNewline = true;
    }
    closeSocket(1000, "done");
    resolveStream();
  };

  const handleEvent = (event) => {
    if (settled || !event || typeof event !== "object") return;
    if (!targetThreadId) {
      bufferedEvents.push(event);
      return;
    }

    if (event.type === "message.delta" && event.threadId === targetThreadId) {
      if (typeof event.textDelta === "string" && event.textDelta.length > 0) {
        process.stdout.write(event.textDelta);
        hasStreamedOutput = true;
        endsWithNewline = event.textDelta.endsWith("\n");
      }
      return;
    }

    if (event.type === "message.block" && event.threadId === targetThreadId) {
      const formatted = formatMessageBlock(event.block);
      if (formatted) {
        process.stdout.write(formatted);
        hasStreamedOutput = true;
        endsWithNewline = formatted.endsWith("\n");
      }
      return;
    }

    if (event.type === "turn.error" && event.threadId === targetThreadId) {
      const errorMsg = typeof event.error === "string" && event.error ? event.error : "Agent turn failed.";
      fail(new Error(errorMsg));
      return;
    }

    if (event.type === "message.completed") {
      const msg = event.message;
      if (!msg || msg.threadId !== targetThreadId) return;
      if (msg.role && msg.role !== "assistant") return;
      if (event.replyToMessageId && targetUserMessageId && event.replyToMessageId !== targetUserMessageId) {
        return;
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
      if (!hasStreamedOutput && typeof msg.content === "string" && msg.content.length > 0) {
        process.stdout.write(msg.content);
        hasStreamedOutput = true;
        endsWithNewline = msg.content.endsWith("\n");
      }
      succeed();
    }
  };

  timeoutTimer = setTimeout(() => {
    fail(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for streamed reply.`));
  }, timeoutMs);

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
      { prompt, attachmentPaths: [] },
      { adminPin },
    );
    if (!result?.thread?.id) {
      throw new Error("Missing thread.id in send message response.");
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
      "  --admin-pin <pin>   Admin PIN for privileged operations (or set SAPBOT_ADMIN_PIN)",
      "",
      "Usage:",
      "  sapbot-cli status",
      "  sapbot-cli agents list",
      "  sapbot-cli agents send <agentId> [--wait] [--stream] [--timeout <sec>] <prompt...>",
      "  sapbot-cli agents abort <agentId>",
      "  sapbot-cli agents queue <agentId>",
      "  sapbot-cli interactions list",
      "  sapbot-cli interactions approve <id> [--answer <text>]",
      "  sapbot-cli interactions deny <id>",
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
  const { adminPin, args } = extractGlobalAdminPin(process.argv.slice(2));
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
    const { agentId, wait, stream, timeoutMs, prompt } = parseAgentSendArgs(rest);
    if (!agentId || !prompt) {
      throw new Error("Usage: agents send <agentId> [--wait] [--stream] [--timeout <sec>] <prompt>");
    }
    if (stream) {
      await streamAgentSend({ agentId, prompt, timeoutMs, adminPin });
      return;
    }
    const result = await api(
      "POST",
      `/api/agents/${encodeURIComponent(agentId)}/messages`,
      { prompt, attachmentPaths: [] },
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
  if (group === "agents" && sub === "queue") {
    const [agentId] = rest;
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
    console.log(JSON.stringify(await api("GET", "/api/interactions", undefined, apiOptions), null, 2));
    return;
  }
  if (group === "interactions" && sub === "approve") {
    const { interactionId, answer } = parseInteractionApproveArgs(rest);
    if (!interactionId) {
      throw new Error("Usage: interactions approve <id> [--answer <text>]");
    }
    const body = {
      interactionId,
      approved: true,
      ...(answer !== undefined ? { answers: parseInteractionAnswerPayload(answer) } : {}),
    };
    console.log(JSON.stringify(await api("POST", "/api/interactions/resolve", body, apiOptions), null, 2));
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
