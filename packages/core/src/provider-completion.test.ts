import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { getProviderDescriptor } from "@sapbot/contracts";
import { AnthropicApiDriver } from "./providers/anthropic-driver.js";
import { ClaudeCliDriver } from "./providers/claude-cli-driver.js";
import { CodexCliDriver } from "./providers/codex-cli-driver.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { OpenAiCompatibleDriver } from "./providers/openai-compatible-driver.js";
import { OpenCodeCliDriver } from "./providers/opencode-cli-driver.js";
import { PiRpcDriver } from "./providers/pi-rpc-driver.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const sse = (...frames: unknown[]) =>
  frames.map((frame) => `data: ${typeof frame === "string" ? frame : JSON.stringify(frame)}\n\n`).join("");
const openAiText = { choices: [{ delta: { content: "Partial answer" } }] };
const openAiTool = (args: string) => ({
  choices: [
    {
      delta: {
        tool_calls: [{ index: 0, id: "call-1", function: { name: "write_file", arguments: args } }],
      },
    },
  ],
});
const anthropicText = {
  type: "content_block_delta",
  index: 0,
  delta: { type: "text_delta", text: "Partial answer" },
};
const anthropicTool = (args: string) => [
  {
    type: "content_block_start",
    index: 0,
    content_block: { type: "tool_use", id: "call-1", name: "write_file", input: {} },
  },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: args } },
];

describe("Provider completion boundaries", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()?.();
  });

  async function harness(providerId: string) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-completion-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    const { agent } = db.createAgent({
      name: "Completion test",
      role: "Tester",
      accent: "sky",
      providerId,
      model: "test-model",
      systemPrompt: "Test",
      workspacePath: dir,
      permissionMode: "ask",
    });
    assert.ok(agent.activeThreadId);
    const input: TurnInput = {
      agent,
      threadId: agent.activeThreadId,
      prompt: "Test",
      attachments: [],
      systemPrompt: "Test",
      history: [],
      apiKey: providerId === "pi" ? null : "completion-test-credential",
      signal: AbortSignal.timeout(3000),
    };
    const descriptor = getProviderDescriptor(providerId);
    assert.ok(descriptor);
    return { dir, db, agent, input, descriptor };
  }

  async function server(responses: string[], keepOpen = false) {
    let requests = 0;
    const instance = http.createServer(async (req, res) => {
      for await (const _chunk of req) {
        /* Drain request before responding. */
      }
      const body = responses[requests++];
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (body === undefined) {
        res.end();
      } else if (keepOpen) {
        res.write(body);
      } else {
        res.end(body);
      }
    });
    await new Promise<void>((resolve) => instance.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          instance.closeAllConnections();
          instance.close(() => resolve());
        }),
    );
    return {
      baseUrl: `http://127.0.0.1:${(instance.address() as { port: number }).port}/v1`,
      requests: () => requests,
    };
  }

  async function collect(
    driver: ProviderDriver,
    descriptor: Parameters<ProviderDriver["runTurn"]>[0],
    input: TurnInput,
  ) {
    const events: TurnEvent[] = [];
    for await (const event of driver.runTurn(descriptor, input)) events.push(event);
    return events;
  }

  const apis = [
    {
      id: "openai",
      driver: new OpenAiCompatibleDriver(),
      text: openAiText,
      tool: (args: string) => [openAiTool(args)],
      terminal: "[DONE]",
    },
    {
      id: "anthropic",
      driver: new AnthropicApiDriver(),
      text: anthropicText,
      tool: anthropicTool,
      terminal: { type: "message_stop" },
    },
  ];
  for (const api of apis) {
    for (const scenario of ["empty", "text", "partial-tool", "complete-tool"] as const) {
      it(`${api.id}: rejects ${scenario} EOF without completion and never executes pending tools`, async () => {
        const { input, descriptor } = await harness(api.id);
        const frames =
          scenario === "empty"
            ? []
            : scenario === "text"
              ? [api.text]
              : api.tool(scenario === "partial-tool" ? '{"path":"test.txt"' : '{"path":"test.txt"}');
        const endpoint = await server([sse(...frames)]);
        let calls = 0;
        const events = await collect(api.driver, descriptor, {
          ...input,
          baseUrl: endpoint.baseUrl,
          executeTool: async () => {
            calls++;
            return { content: "written", isError: false };
          },
        });
        assert.equal(calls, 0);
        assert.equal(
          events.some((e) => e.type === "tool-call"),
          false,
        );
        assert.equal(events.filter((e) => e.type === "error").length, 1);
        if (scenario === "text")
          assert.ok(events.some((e) => e.type === "text-delta" && e.text === "Partial answer"));
      });
    }

    it(`${api.id}: executes a completed tool once, then completes the next response`, async () => {
      const { input, descriptor } = await harness(api.id);
      const endpoint = await server([
        sse(...api.tool('{"path":"test.txt"}'), api.terminal),
        sse(api.text, api.terminal),
      ]);
      let calls = 0;
      const events = await collect(api.driver, descriptor, {
        ...input,
        baseUrl: endpoint.baseUrl,
        executeTool: async (name, args) => {
          assert.equal(name, "write_file");
          assert.deepEqual(typeof args === "string" ? JSON.parse(args) : args, { path: "test.txt" });
          calls++;
          return { content: "written", isError: false };
        },
      });
      assert.equal(calls, 1);
      assert.equal(endpoint.requests(), 2);
      assert.equal(
        events.some((e) => e.type === "error"),
        false,
      );
      assert.equal(events.filter((e) => e.type === "tool-call" && e.status === "completed").length, 1);
    });

    it(`${api.id}: stops at its terminal marker even when the connection stays open`, async () => {
      const { input, descriptor } = await harness(api.id);
      const endpoint = await server(
        [sse(api.text, api.terminal, { error: { message: "late event" }, type: "error" })],
        true,
      );
      const events = await collect(api.driver, descriptor, { ...input, baseUrl: endpoint.baseUrl });
      assert.equal(input.signal.aborted, false);
      assert.equal(
        events.some((e) => e.type === "error"),
        false,
      );
      assert.equal(events.filter((e) => e.type === "text-delta").length, 1);
    });

    it(`${api.id}: reports the provider error once and does not run buffered tools`, async () => {
      const { input, descriptor } = await harness(api.id);
      const endpoint = await server([
        sse(...api.tool("{}"), { type: "error", error: { message: "provider failed" } }),
      ]);
      const events = await collect(api.driver, descriptor, {
        ...input,
        baseUrl: endpoint.baseUrl,
        executeTool: async () => assert.fail("Unexpected tool execution"),
      });
      assert.deepEqual(
        events.filter((e) => e.type === "error"),
        [{ type: "error", message: "provider failed" }],
      );
    });

    it(`${api.id}: preserves user cancellation without an incomplete-stream error`, async () => {
      const { input, descriptor } = await harness(api.id);
      const endpoint = await server([sse(api.text)], true);
      const controller = new AbortController();
      const events: TurnEvent[] = [];
      for await (const event of api.driver.runTurn(descriptor, {
        ...input,
        baseUrl: endpoint.baseUrl,
        signal: controller.signal,
      })) {
        events.push(event);
        if (event.type === "text-delta") controller.abort();
      }
      assert.ok(controller.signal.aborted);
      assert.equal(
        events.some((e) => e.type === "error"),
        false,
      );
    });
  }

  it("OpenAI-compatible: accepts finish_reason at EOF without requiring a redundant DONE frame", async () => {
    const { input, descriptor } = await harness("openai");
    const endpoint = await server([
      sse(openAiText, { choices: [{ delta: {}, finish_reason: "stop" }] }).trimEnd(),
    ]);
    const events = await collect(new OpenAiCompatibleDriver(), descriptor, {
      ...input,
      baseUrl: endpoint.baseUrl,
    });
    assert.equal(
      events.some((e) => e.type === "error"),
      false,
    );
    assert.ok(events.some((e) => e.type === "text-delta"));
  });

  for (const api of apis) {
    it(`${api.id}: refuses tool instructions cut off by the model token limit`, async () => {
      const { input, descriptor } = await harness(api.id);
      const limit =
        api.id === "openai"
          ? { choices: [{ delta: {}, finish_reason: "length" }] }
          : { type: "message_delta", delta: { stop_reason: "max_tokens" } };
      const endpoint = await server([sse(...api.tool('{"path":"test.txt"'), limit, api.terminal)]);
      const events = await collect(api.driver, descriptor, {
        ...input,
        baseUrl: endpoint.baseUrl,
        executeTool: async () => assert.fail("Truncated arguments must not execute"),
      });
      assert.equal(events.filter((e) => e.type === "error").length, 1);
      assert.equal(
        events.some((e) => e.type === "tool-call"),
        false,
      );
    });
  }

  const clis = [
    {
      id: "claude",
      driver: new ClaudeCliDriver(),
      partial: { type: "assistant", message: { content: [{ type: "text", text: "Partial answer" }] } },
      terminal: { type: "result", result: "Partial answer", is_error: false },
      failure: { type: "result", is_error: true, result: "provider failed" },
    },
    {
      id: "codex",
      driver: new CodexCliDriver(),
      partial: {
        type: "item.completed",
        item: { id: "text-1", type: "agent_message", text: "Partial answer" },
      },
      terminal: { type: "turn.completed" },
      failure: { type: "turn.failed", error: { message: "provider failed" } },
    },
    {
      id: "opencode",
      driver: new OpenCodeCliDriver(),
      partial: { type: "text", part: { id: "text-1", text: "Partial answer" } },
      terminal: { type: "step_finish", part: { reason: "stop" } },
      failure: { type: "error", message: "provider failed" },
    },
    {
      id: "pi",
      driver: new PiRpcDriver(),
      partial: {
        type: "message_update",
        assistantMessageEvent: { type: "text_delta", delta: "Partial answer" },
      },
      terminal: { type: "agent_end" },
      failure: { type: "response", success: false, error: "provider failed" },
    },
  ];

  async function cliScript(dir: string, frames: unknown[], exitCode = 0, wait = false) {
    const binary = path.join(dir, "completion-cli");
    await writeFile(
      binary,
      `#!${process.execPath}\nimport { writeSync } from "node:fs";\nwriteSync(1, ${JSON.stringify(`${frames.map((f) => JSON.stringify(f)).join("\n")}\n`)});\n${wait ? "setInterval(() => {}, 1000);" : `process.exit(${exitCode});`}\n`,
      { mode: 0o755 },
    );
    return binary;
  }

  for (const cli of clis) {
    for (const scenario of ["empty", "partial", "completed", "failed", "cancelled", "nonzero"] as const) {
      it(`${cli.id}: handles ${scenario} CLI exit according to protocol completion`, async () => {
        const { dir, input, descriptor } = await harness(cli.id);
        const frames =
          scenario === "empty"
            ? []
            : scenario === "completed"
              ? [cli.partial, cli.terminal]
              : scenario === "failed"
                ? [cli.failure]
                : [cli.partial];
        const binary = await cliScript(dir, frames, scenario === "nonzero" ? 2 : 0, scenario === "cancelled");
        const controller = new AbortController();
        const events: TurnEvent[] = [];
        let caught: unknown;
        try {
          for await (const event of cli.driver.runTurn(
            { ...descriptor, cliBinary: binary },
            {
              ...input,
              signal: AbortSignal.any([input.signal, controller.signal]),
            },
          )) {
            events.push(event);
            if (scenario === "cancelled" && event.type === "text-delta") controller.abort();
          }
        } catch (error) {
          caught = error;
        }
        if (scenario === "nonzero") {
          assert.ok(caught instanceof Error || events.some((e) => e.type === "error"));
        } else {
          assert.equal(caught, undefined);
          const errors = events.filter((e) => e.type === "error");
          if (scenario === "completed" || scenario === "cancelled") {
            assert.deepEqual(errors, []);
          } else {
            assert.equal(errors.length, 1);
            if (scenario === "failed") assert.equal(errors[0]?.message, "provider failed");
          }
        }
        assert.equal(input.signal.aborted, false, "must finish without waiting for the safety timeout");
        if (scenario === "cancelled") assert.equal(controller.signal.aborted, true);
        if (scenario === "partial" || scenario === "completed")
          assert.ok(events.some((e) => e.type === "text-delta"));
      });
    }
  }

  for (const frames of [
    [{ type: "step_finish", part: { reason: "tool-calls", tokens: { input: 1, output: 2 } } }],
    [{ type: "step_finish", part: { reason: "stop" } }, { type: "step_start" }],
    [{ type: "step_finish", part: { reason: "unknown" } }],
  ]) {
    it(`OpenCode: rejects unfinished steps ${JSON.stringify(frames)}`, async () => {
      const { dir, input, descriptor } = await harness("opencode");
      const binary = await cliScript(dir, frames);
      const events = await collect(new OpenCodeCliDriver(), { ...descriptor, cliBinary: binary }, input);
      assert.equal(events.filter((e) => e.type === "error").length, 1);
    });
  }

  it("Pi: turn_end is intermediate and does not replace agent_end", async () => {
    const { dir, input, descriptor } = await harness("pi");
    const binary = await cliScript(dir, [{ type: "turn_end" }]);
    const events = await collect(new PiRpcDriver(), { ...descriptor, cliBinary: binary }, input);
    assert.equal(events.filter((e) => e.type === "error").length, 1);
  });

  it("runtime persists a truncated API response as an error and remains usable for the next turn", async () => {
    const { dir, db } = await harness("openai");
    const endpoint = await server([sse(openAiText), sse(openAiText, "[DONE]")]);
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: new WorkspaceManager(path.join(dir, "workspaces")),
      routinePollMs: 0,
    });
    cleanups.push(() => orchestrator.dispose());
    orchestrator.saveCredential({
      providerId: "openai",
      apiKey: "completion-test-credential",
      baseUrl: endpoint.baseUrl,
    });
    const agent = orchestrator.createAgent({
      name: "Runtime completion",
      role: "Tester",
      accent: "sky",
      providerId: "openai",
      model: "test-model",
      systemPrompt: "",
      permissionMode: "ask",
    });
    const completed: Array<{ status: string; errorMessage: string | null; content: string }> = [];
    const unsubscribe = orchestrator.subscribe((event) => {
      if (event.type === "message.completed" && event.message.role === "assistant")
        completed.push(event.message);
    });
    cleanups.push(unsubscribe);
    for (const prompt of ["First", "Next"]) {
      const expected = completed.length + 1;
      await orchestrator.sendMessage({ agentId: agent.id, prompt, attachmentPaths: [] });
      const deadline = Date.now() + 3000;
      while (completed.length < expected && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(completed.length, expected);
    }
    assert.equal(completed[0]?.status, "error");
    assert.match(completed[0]?.errorMessage ?? "", /completion signal/);
    assert.equal(completed[0]?.content, "Partial answer");
    assert.equal(completed[1]?.status, "completed");
    assert.ok(agent.activeThreadId);
    const stored = orchestrator
      .listMessages(agent.activeThreadId)
      .filter((message) => message.role === "assistant");
    assert.deepEqual(
      stored.map((message) => message.status),
      ["error", "completed"],
    );
    assert.equal(endpoint.requests(), 2, "must not silently retry the incomplete response");
  });
});
