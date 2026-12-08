import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { type Agent, DEFAULT_SERVER_SETTINGS } from "@sapbot/contracts";
import { spawnStreamingLines } from "./providers/driver.js";
import {
  bindWatchdogActivity,
  DEFAULT_PROVIDER_IDLE_TIMEOUT_MS,
  ProviderIdleWatchdog,
} from "./providers/provider-idle-watchdog.js";
import type { SapBotToolEngine } from "./tools/builtin-tools.js";
import type { ToolExecutionContext } from "./tools/builtin-types.js";
import { McpBridgeServer } from "./tools/mcp-bridge-server.js";

describe("Provider Idle Watchdog & MCP Bridge Keepalive", () => {
  it("uses a 5-minute default idle timeout and pauses/resumes on MCP activity signals", async () => {
    assert.equal(DEFAULT_PROVIDER_IDLE_TIMEOUT_MS, 300_000);

    let expiredCount = 0;
    const idle = new ProviderIdleWatchdog(() => {
      expiredCount += 1;
    }, 60);

    const listeners = new Set<(event: "tool-start" | "tool-end" | "touch") => void>();
    const unbind = bindWatchdogActivity(idle, (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    });

    for (const l of listeners) l("tool-start");
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(expiredCount, 0, "Watchdog must remain paused during active MCP tool call");

    for (const l of listeners) l("tool-end");
    await new Promise((r) => setTimeout(r, 110));
    assert.equal(expiredCount, 1, "Watchdog should resume and expire once idle after tool-end");

    unbind();
    idle.stop();
  });

  it("prevents spawnStreamingLines idle timeout while subprocess awaits a slow McpBridgeServer tool call", async () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "sapbot-mcp-keepalive-"));
    const slowEngine = {
      listAuthorizedMcpToolSpecs: () => [
        {
          name: "slow_probe",
          description: "Simulates a slow tool call",
          inputSchema: { type: "object", properties: {} },
        },
      ],
      executeTool: async () => {
        await new Promise((r) => setTimeout(r, 450));
        return { content: "done-after-pause", isError: false };
      },
    } as unknown as SapBotToolEngine;

    const bridge = new McpBridgeServer(slowEngine, tempDir);
    const agent = {
      id: "agent-watchdog",
      name: "Watchdog Tester",
      workspacePath: tempDir,
      allowedFolders: [],
      permissionMode: "full-access",
    } as unknown as Agent;
    const ctx: ToolExecutionContext = {
      agent,
      threadId: "thread-watchdog",
      messageId: "msg-watchdog",
      signal: new AbortController().signal,
      serverSettings: DEFAULT_SERVER_SETTINGS,
      emitBlock: () => {},
      addAttachment: () => {},
    };

    const run = await bridge.registerRun(ctx);
    const controller = new AbortController();
    const lines: string[] = [];

    const script = [
      "const url = process.env.SAPBOT_MCP_URL;",
      "const token = process.env.SAPBOT_MCP_TOKEN;",
      "const runId = process.env.SAPBOT_MCP_RUN_ID;",
      "const res = await fetch(url, {",
      '  method: "POST",',
      '  headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, "X-SapBot-Run": runId },',
      '  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "slow_probe", arguments: {} } }),',
      "});",
      "const payload = await res.json();",
      "console.log(JSON.stringify(payload.result.content[0].text));",
    ].join("\n");

    try {
      for await (const line of spawnStreamingLines({
        command: process.execPath,
        args: ["--input-type=module", "-e", script],
        cwd: tempDir,
        extraEnv: run.stdioEnv,
        stripHostSecrets: false,
        signal: controller.signal,
        idleTimeoutMs: 250,
        mcpBridge: run,
      })) {
        lines.push(line);
      }
      assert.deepEqual(lines, ['"done-after-pause"']);
    } finally {
      run.unregister();
      await bridge.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
