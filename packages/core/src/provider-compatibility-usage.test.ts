import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { getProviderDescriptor } from "@sapbot/contracts";
import { AnthropicApiDriver } from "./providers/anthropic-driver.js";
import { ClaudeCliDriver } from "./providers/claude-cli-driver.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { clearModelSyncCache, syncProviderModels } from "./providers/model-sync.js";
import { OpenAiCompatibleDriver } from "./providers/openai-compatible-driver.js";
import { PiRpcDriver } from "./providers/pi-rpc-driver.js";
import { estimateModelCostUsd, hasKnownModelPricing } from "./storage/account-pool-store.js";
import { SapBotDatabase } from "./storage/database.js";

const sse = (...frames: unknown[]) =>
  frames.map((frame) => `data: ${typeof frame === "string" ? frame : JSON.stringify(frame)}\n\n`).join("");
describe("Provider compatibility and usage", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    clearModelSyncCache();
    while (cleanups.length) await cleanups.pop()?.();
  });
  async function setup(id: string) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-provider-compat-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    const { agent, defaultThread } = db.createAgent({
      name: "Compatibility",
      role: "Tester",
      accent: "sky",
      providerId: id,
      model: "test-model",
      systemPrompt: "",
      workspacePath: dir,
      permissionMode: "ask",
    });
    const descriptor = getProviderDescriptor(id);
    assert.ok(descriptor);
    const input: TurnInput = {
      agent,
      threadId: defaultThread.id,
      prompt: "Test",
      systemPrompt: "Test",
      attachments: [],
      history: [],
      signal: AbortSignal.timeout(5000),
    };
    return { dir, descriptor, input };
  }
  async function script(dir: string, body: string) {
    const binary = path.join(dir, "adapter");
    await writeFile(binary, `#!${process.execPath}\n${body}`, { mode: 0o755 });
    return binary;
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
  async function server(responses: string[]) {
    let requests = 0;
    const instance = http.createServer(async (req, res) => {
      for await (const _chunk of req) {
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(responses[requests++] ?? sse("[DONE]"));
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
  for (const source of ["live", "catalog"] as const) {
    it(`keyless endpoint is configured but only verified availability is live: ${source}`, async () => {
      const descriptor = getProviderDescriptor("openai");
      assert.ok(descriptor);
      const endpoint = {
        ...descriptor,
        requiresApiKey: false,
        envKeyName: null,
        defaultBaseUrl: "http://127.0.0.1:12345/v1",
      };
      if (source === "live") {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async () =>
          new Response(JSON.stringify({ data: [{ id: "test-model" }] }))) as typeof fetch;
        try {
          await syncProviderModels(endpoint, { allowInTest: true });
        } finally {
          globalThis.fetch = originalFetch;
        }
      }
      const result = await new OpenAiCompatibleDriver().checkAvailability(endpoint);
      assert.equal(result.configured, true);
      assert.equal(result.available, source === "live");
      assert.equal(result.authMethod, "none");
    });
  }
  it("does not accept a missing key on a keyed endpoint", async () => {
    const descriptor = getProviderDescriptor("openai");
    assert.ok(descriptor);
    const result = await new OpenAiCompatibleDriver().checkAvailability({
      ...descriptor,
      envKeyName: null,
    });
    assert.equal(result.configured, false);
    assert.equal(result.available, false);
  });
  it("rejects invalid keyless endpoint configuration", async () => {
    const descriptor = getProviderDescriptor("openai");
    assert.ok(descriptor);
    const result = await new OpenAiCompatibleDriver().checkAvailability({
      ...descriptor,
      requiresApiKey: false,
      envKeyName: null,
      defaultBaseUrl: "file:///tmp/model",
    });
    assert.equal(result.configured, false);
    assert.equal(result.available, false);
  });
  it("runs keyless chat without inventing an authorization header", async () => {
    const { input, descriptor } = await setup("openai");
    let authorization: string | undefined;
    const instance = http.createServer(async (req, res) => {
      authorization = req.headers.authorization;
      for await (const _chunk of req) {
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(sse({ choices: [{ delta: { content: "Ready" } }] }, "[DONE]"));
    });
    await new Promise<void>((resolve) => instance.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          instance.closeAllConnections();
          instance.close(() => resolve());
        }),
    );
    const events = await collect(
      new OpenAiCompatibleDriver(),
      { ...descriptor, requiresApiKey: false, envKeyName: null },
      { ...input, baseUrl: `http://127.0.0.1:${(instance.address() as { port: number }).port}/v1` },
    );
    assert.equal(authorization, undefined);
    assert.deepEqual(
      events.filter((e) => e.type === "error"),
      [],
    );
    assert.ok(events.some((e) => e.type === "text-delta" && e.text === "Ready"));
  });
  const snapshot = (id: string, texts: string[]) => ({
    type: "assistant",
    message: { id, content: texts.map((text) => ({ type: "text", text })) },
  });
  const delta = (index: number, text: string) => ({
    type: "stream_event",
    event: { type: "content_block_delta", index, delta: { type: "text_delta", text } },
  });
  const start = (id: string) => ({ type: "stream_event", event: { type: "message_start", message: { id } } });
  const cases = [
    {
      name: "multiple fallback blocks",
      frames: [snapshot("a", ["first", "second"])],
      expected: "firstsecond",
    },
    {
      name: "partial delta and completed snapshot",
      frames: [start("a"), delta(0, "hel"), snapshot("a", ["hello", "second"])],
      expected: "hellosecond",
    },
    {
      name: "multiple assistant messages",
      frames: [snapshot("a", ["first"]), snapshot("b", ["second"])],
      expected: "firstsecond",
    },
    {
      name: "repeated assistant snapshot",
      frames: [snapshot("a", ["first", "second"]), snapshot("a", ["first", "second"])],
      expected: "firstsecond",
    },
    {
      name: "fully streamed multiple blocks",
      frames: [start("a"), delta(0, "first"), delta(1, "second"), snapshot("a", ["first", "second"])],
      expected: "firstsecond",
    },
    { name: "result fallback", frames: [], expected: "result only" },
  ];
  for (const scenario of cases) {
    it(`Claude reconciles ${scenario.name}`, async () => {
      const { dir, input, descriptor } = await setup("claude");
      const frames = [
        ...scenario.frames,
        {
          type: "result",
          result: scenario.frames.length ? scenario.expected : "result only",
          is_error: false,
        },
      ];
      const binary = await script(
        dir,
        `import {writeSync} from "node:fs";writeSync(1,${JSON.stringify(`${frames.map((f) => JSON.stringify(f)).join("\n")}\n`)});`,
      );
      const events = await collect(new ClaudeCliDriver(), { ...descriptor, cliBinary: binary }, input);
      assert.equal(
        events
          .filter((e) => e.type === "text-delta")
          .map((e) => e.text)
          .join(""),
        scenario.expected,
      );
      assert.equal(
        events.some((e) => e.type === "error"),
        false,
      );
    });
  }
  it("Anthropic emits usage differences once per response across tool turns", async () => {
    const { input, descriptor } = await setup("anthropic");
    const endpoint = await server([
      sse(
        { type: "message_start", message: { usage: { input_tokens: 100 } } },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "tool-1", name: "read_file" },
        },
        { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{}" } },
        ...[5, 10, 10, 8, 12].map((output_tokens) => ({ type: "message_delta", usage: { output_tokens } })),
        { type: "message_stop" },
      ),
      sse(
        { type: "message_start", message: { usage: { input_tokens: 70 } } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done" } },
        { type: "message_delta", usage: { output_tokens: 3 } },
        { type: "message_stop" },
      ),
    ]);
    const events = await collect(new AnthropicApiDriver(), descriptor, {
      ...input,
      apiKey: "test-only",
      baseUrl: endpoint.baseUrl,
      executeTool: async () => ({ content: "read", isError: false }),
    });
    const usage = events.filter((e) => e.type === "usage");
    assert.equal(
      usage.reduce((sum, e) => sum + (e.outputTokens ?? 0), 0),
      15,
    );
    assert.equal(
      usage.reduce((sum, e) => sum + (e.inputTokens ?? 0), 0),
      170,
    );
    assert.equal(endpoint.requests(), 2);
  });
  it("Pi refuses a generic key before starting a subprocess", async () => {
    const { dir, input, descriptor } = await setup("pi");
    const marker = path.join(dir, "started");
    const binary = await script(
      dir,
      `import {writeFileSync} from "node:fs";writeFileSync(${JSON.stringify(marker)},"started");`,
    );
    const events = await collect(
      new PiRpcDriver(),
      { ...descriptor, cliBinary: binary },
      { ...input, apiKey: "test-key" },
    );
    assert.match(
      events
        .filter((e) => e.type === "error")
        .map((e) => e.message)
        .join(""),
      /Generic Pi API keys/,
    );
    await assert.rejects(readFile(marker));
  });
  it("Pi availability rejects stored generic keys and advertises actual capabilities", async () => {
    const { dir, descriptor } = await setup("pi");
    const binary = await script(dir, 'console.log("1.0.0");');
    const availability = await new PiRpcDriver().checkAvailability(
      { ...descriptor, cliBinary: binary },
      { providerId: "pi", apiKey: "test-key", baseUrl: null, defaultModel: null },
    );
    assert.equal(availability.configured, false);
    assert.equal(availability.available, false);
    assert.match(availability.note ?? "", /Generic Pi API keys/);
    assert.equal(descriptor.supportsResume, false);
    assert.equal(descriptor.reportsUsage, true);
    assert.equal(descriptor.authType, "subscription");
  });
  it("Pi reports completed assistant usage without counting replayed turn/agent snapshots", async () => {
    const { dir, input, descriptor } = await setup("pi");
    const message = {
      role: "assistant",
      model: "provider/model",
      usage: { input: 100, output: 10, cacheRead: 3, cacheWrite: 2 },
    };
    const frames = [
      { type: "message_end", message: { role: "user", usage: { input: 900, output: 900 } } },
      { type: "message_end", message },
      { type: "turn_end", message },
      { type: "agent_end", messages: [message] },
    ];
    const binary = await script(
      dir,
      `import {writeSync} from "node:fs";writeSync(1,${JSON.stringify(`${frames.map((f) => JSON.stringify(f)).join("\n")}\n`)});`,
    );
    const events = await collect(new PiRpcDriver(), { ...descriptor, cliBinary: binary }, input);
    assert.deepEqual(
      events.filter((e) => e.type === "usage"),
      [{ type: "usage", inputTokens: 105, outputTokens: 10, model: "provider/model" }],
    );
  });
  it("Pi waits for modern agent_settled rather than killing automatic continuation", async () => {
    const { dir, input, descriptor } = await setup("pi");
    const binary = await script(
      dir,
      `const send=o=>console.log(JSON.stringify(o));send({type:"agent_end",willRetry:false});setTimeout(()=>{send({type:"message_update",assistantMessageEvent:{type:"text_delta",delta:"continued"}});send({type:"agent_settled",aborted:false});},100);`,
    );
    const events = await collect(new PiRpcDriver(), { ...descriptor, cliBinary: binary }, input);
    assert.ok(events.some((e) => e.type === "text-delta" && e.text === "continued"));
    assert.equal(
      events.some((e) => e.type === "error"),
      false,
    );
  });
  it("Pi bounds an unterminated stdout line", async () => {
    const { dir, input, descriptor } = await setup("pi");
    const binary = await script(
      dir,
      `import {writeSync} from "node:fs";const b=Buffer.alloc(65536,120);for(let i=0;i<100;i++)writeSync(1,b);setInterval(()=>{},1000);`,
    );
    const events = await collect(new PiRpcDriver(), { ...descriptor, cliBinary: binary }, input);
    assert.match(
      events
        .filter((e) => e.type === "error")
        .map((e) => e.message)
        .join(""),
      /buffer limit/,
    );
    assert.equal(input.signal.aborted, false);
  });
  for (const id of ["codex", "antigravity"]) {
    it(`only labels actual discovered ${id} models live`, async () => {
      const descriptor = getProviderDescriptor(id);
      assert.ok(descriptor);
      const result = await syncProviderModels(descriptor, {
        allowInTest: true,
        binaryPath: "mock",
        execCliModels: async () => "live-only-model",
        execCodexAppServerModels: async () => ({ models: ["live-only-model"], labels: {} }),
        execAcpProbe: async () => ({ models: ["live-only-model"], labels: {} }),
      });
      assert.equal(result.source, "live");
      assert.deepEqual(result.models, ["live-only-model"]);
    });
  }
  it("API live discovery excludes catalog additions", async () => {
    const descriptor = getProviderDescriptor("openai");
    assert.ok(descriptor);
    const result = await syncProviderModels(descriptor, {
      allowInTest: true,
      credential: {
        providerId: "openai",
        apiKey: "test-only",
        baseUrl: "http://127.0.0.1:12345/v1",
        defaultModel: null,
      },
      fetchImpl: async () => new Response(JSON.stringify({ data: [{ id: "listed-only" }] })),
    });
    assert.equal(result.source, "live");
    assert.deepEqual(result.models, ["listed-only"]);
  });
  for (const recovered of [false, true]) {
    it(`Pi defers terminal assistant errors until settled (recovered=${recovered})`, async () => {
      const { dir, input, descriptor } = await setup("pi");
      const frames: unknown[] = [
        {
          type: "message_end",
          message: { role: "assistant", stopReason: "error", errorMessage: "Provider failed" },
        },
        { type: "agent_end", willRetry: recovered },
      ];
      if (recovered)
        frames.push(
          { type: "message_start", message: { role: "assistant" } },
          { type: "message_end", message: { role: "assistant", stopReason: "stop" } },
        );
      frames.push({ type: "agent_settled", aborted: false });
      const binary = await script(
        dir,
        `import {writeSync} from "node:fs";writeSync(1,${JSON.stringify(`${frames.map((f) => JSON.stringify(f)).join("\n")}\n`)});`,
      );
      const events = await collect(new PiRpcDriver(), { ...descriptor, cliBinary: binary }, input);
      const errors = events.filter((event) => event.type === "error");
      assert.deepEqual(errors, recovered ? [] : [{ type: "error", message: "Provider failed" }]);
    });
  }
  it("does not infer a price from a family name or another provider's model ID", () => {
    for (const [id, model] of [
      ["custom-test", "claude-sonnet-4-6"],
      ["openrouter", "claude-sonnet-4-6"],
      ["openai", "future-mini-99"],
      ["anthropic", "claude-sonnet-future"],
    ] as const) {
      assert.equal(hasKnownModelPricing(id, model), false);
      assert.equal(estimateModelCostUsd(id, model, 1000000, 1000000, "api-key"), 0);
    }
    assert.equal(hasKnownModelPricing("anthropic", "claude-sonnet-4-6"), true);
    assert.equal(estimateModelCostUsd("anthropic", "claude-sonnet-4-6", 1000000, 1000000, "api-key"), 18);
    assert.equal(estimateModelCostUsd("claude", "claude-sonnet-4-6", 1000000, 1000000, "subscription"), 0);
  });
});
