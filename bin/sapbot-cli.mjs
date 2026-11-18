#!/usr/bin/env node
/**
 * SapBot Local CLI (`sapbot-cli.mjs`)
 * Talks to the running SapBot desktop instance via its authenticated local HTTP bridge.
 */
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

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

async function api(method, pathname, body) {
  const token = await resolveBridgeToken();
  const adminPin = process.env.SAPBOT_ADMIN_PIN?.trim();
  const timeoutMsRaw = Number(process.env.SAPBOT_CLI_TIMEOUT_MS?.trim() || "30000");
  const timeoutMs = Number.isFinite(timeoutMsRaw) && timeoutMsRaw > 0 ? timeoutMsRaw : 30000;
  const res = await fetch(`${resolveBridgeUrl()}${pathname}`, {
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
  if (!res.ok) {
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
  const [agentId, ...tail] = rest;
  let wait = false;
  let timeoutSec = 120;
  const promptParts = [];
  for (let i = 0; i < tail.length; i++) {
    const arg = tail[i];
    if (arg === "--wait" || arg === "-w") {
      wait = true;
    } else if (arg === "--timeout") {
      if (i + 1 >= tail.length) {
        throw new Error("--timeout requires a positive number of seconds.");
      }
      const parsed = Number(tail[++i]);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new Error(`Invalid --timeout value: ${tail[i]}. Must be a positive number of seconds.`);
      }
      timeoutSec = parsed;
    } else {
      promptParts.push(arg);
    }
  }
  return { agentId, wait, timeoutMs: Math.round(timeoutSec * 1000), prompt: promptParts.join(" ") };
}

async function waitForAssistantReply(threadId, userMessageId, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const data = await api("GET", `/api/threads/${encodeURIComponent(threadId)}/messages`);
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

async function main() {
  const args = process.argv.slice(2);
  const [group, sub, ...rest] = args;

  if (!group || group === "--help" || group === "-h") {
    console.log(
      [
        "SapBot CLI",
        "",
        "Usage:",
        "  sapbot-cli status",
        "  sapbot-cli agents list",
        "  sapbot-cli agents send <agentId> [--wait] [--timeout <sec>] <prompt...>",
        "  sapbot-cli threads messages <threadId>",
        "  sapbot-cli channels list",
        "  sapbot-cli channels send <channelId> <message...>",
        "  sapbot-cli workflows list",
        "  sapbot-cli workflows run <workflowId> [input...]",
        "  sapbot-cli routines list",
        "  sapbot-cli routines run <routineId>",
        "  sapbot-cli sites list",
      ].join("\n"),
    );
    return;
  }

  if (group === "status") {
    console.log(JSON.stringify(await api("GET", "/api/info"), null, 2));
    return;
  }
  if (group === "agents" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/agents"), null, 2));
    return;
  }
  if (group === "agents" && sub === "send") {
    const { agentId, wait, timeoutMs, prompt } = parseAgentSendArgs(rest);
    if (!agentId || !prompt) {
      throw new Error("Usage: agents send <agentId> [--wait] [--timeout <sec>] <prompt>");
    }
    const result = await api("POST", `/api/agents/${encodeURIComponent(agentId)}/messages`, {
      prompt,
      attachmentPaths: [],
    });
    if (wait && result?.thread?.id && result?.userMessage?.id) {
      const assistantMessage = await waitForAssistantReply(
        result.thread.id,
        result.userMessage.id,
        timeoutMs,
      );
      console.log(JSON.stringify({ ...result, assistantMessage }, null, 2));
      return;
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (group === "threads" && sub === "messages") {
    const [threadId] = rest;
    if (!threadId) throw new Error("Usage: threads messages <threadId>");
    console.log(
      JSON.stringify(await api("GET", `/api/threads/${encodeURIComponent(threadId)}/messages`), null, 2),
    );
    return;
  }
  if (group === "channels" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/channels"), null, 2));
    return;
  }
  if (group === "channels" && sub === "send") {
    const [channelId, ...msgParts] = rest;
    if (!channelId || msgParts.length === 0) {
      throw new Error("Usage: channels send <channelId> <message>");
    }
    console.log(
      JSON.stringify(
        await api("POST", `/api/channels/${encodeURIComponent(channelId)}/messages`, {
          content: msgParts.join(" "),
          attachmentPaths: [],
        }),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "workflows" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/workflows"), null, 2));
    return;
  }
  if (group === "workflows" && sub === "run") {
    const [workflowId, ...inputParts] = rest;
    if (!workflowId) throw new Error("Usage: workflows run <workflowId> [input]");
    console.log(
      JSON.stringify(
        await api("POST", `/api/workflows/${encodeURIComponent(workflowId)}/run`, {
          input: inputParts.join(" "),
        }),
        null,
        2,
      ),
    );
    return;
  }
  if (group === "routines" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/routines"), null, 2));
    return;
  }
  if (group === "routines" && sub === "run") {
    const [routineId] = rest;
    if (!routineId) throw new Error("Usage: routines run <routineId>");
    console.log(
      JSON.stringify(await api("POST", `/api/routines/${encodeURIComponent(routineId)}/run`), null, 2),
    );
    return;
  }
  if (group === "sites" && sub === "list") {
    console.log(JSON.stringify(await api("GET", "/api/sites"), null, 2));
    return;
  }

  throw new Error(`Unknown command: ${args.join(" ")}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
