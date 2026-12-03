import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { getProviderDescriptor } from "@sapbot/contracts";
import { AcpDriver } from "./providers/acp-driver.js";
import { AnthropicApiDriver } from "./providers/anthropic-driver.js";
import { ClaudeCliDriver } from "./providers/claude-cli-driver.js";
import { CodexCliDriver } from "./providers/codex-cli-driver.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { OpenAiCompatibleDriver } from "./providers/openai-compatible-driver.js";
import { OpenCodeCliDriver } from "./providers/opencode-cli-driver.js";
import { PiRpcDriver } from "./providers/pi-rpc-driver.js";
import { ProviderIdleWatchdog } from "./providers/provider-idle-watchdog.js";
import { SapBotDatabase } from "./storage/database.js";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
describe("Provider session lifecycle", () => {
  const cleanups: Array<() => Promise<void> | void> = [];
  afterEach(async () => {
    while (cleanups.length) await cleanups.pop()?.();
  });
  async function setup(id = "acp", model = "default") {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-session-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const db = new SapBotDatabase(path.join(dir, "test.db"));
    cleanups.push(() => db.close());
    const { agent, defaultThread } = db.createAgent({
      name: "Lifecycle",
      role: "Tester",
      accent: "sky",
      providerId: id,
      model,
      systemPrompt: "",
      workspacePath: dir,
      permissionMode: "ask",
    });
    const descriptor = getProviderDescriptor(id);
    assert.ok(descriptor);
    const input: TurnInput = {
      agent,
      threadId: defaultThread.id,
      prompt: "Current question",
      systemPrompt: "LATEST MANDATE",
      history: [{ role: "user", content: "OLDER HISTORY" }],
      attachments: [],
      signal: AbortSignal.timeout(10000),
    };
    return { dir, descriptor, input };
  }
  async function script(dir: string, source: string) {
    const binary = path.join(dir, "adapter");
    await writeFile(binary, `#!${process.execPath}\n${source}`, { mode: 0o755 });
    return binary;
  }
  async function collect(
    driver: ProviderDriver,
    descriptor: Parameters<ProviderDriver["runTurn"]>[0],
    input: TurnInput,
  ) {
    const events: TurnEvent[] = [];
    for await (const e of driver.runTurn(descriptor, input)) events.push(e);
    return events;
  }
  async function acp(scenario: string, model = "default", resume = false) {
    const { dir, descriptor, input } = await setup("acp", model);
    const trace = path.join(dir, "trace");
    const binary = await script(
      dir,
      `
import readline from "node:readline";
import { appendFileSync } from "node:fs";
const scenario = ${JSON.stringify(scenario)};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
 const m = JSON.parse(line); appendFileSync(${JSON.stringify(trace)}, line + "\\n");
 const reply = (result) => console.log(JSON.stringify({jsonrpc:"2.0",id:m.id,result}));
 const fail = (message, code=-32000) => console.log(JSON.stringify({jsonrpc:"2.0",id:m.id,error:{code,message}}));
 if(m.method === "initialize") { if(scenario !== "stall-init") reply({agentCapabilities:{loadSession:scenario!=="no-load"}}); }
 else if(m.method === "session/load") {
   if(scenario === "load-auth") fail("Unauthorized session");
   else if(scenario === "load-missing") fail("Session not found");
   else if(scenario === "load-unsupported") fail("Method not found",-32601);
   else reply({});
 }
 else if(m.method === "session/new") reply(scenario === "bad-session" ? {} : scenario === "blank-session" ? {sessionId:" "} : {sessionId:"new-session", models:{currentModelId:scenario==="already-selected"?"chosen":"other",availableModels:[{modelId:"chosen"}]},configOptions:scenario.startsWith("config")?[{id:"model",category:"model",options:[{value:"chosen"}]}]:[]});
 else if(m.method === "session/set_model") fail("Method not found",-32601);
 else if(m.method === "session/set_config_option") { if(scenario === "config-fail") fail("Method not found",-32601); else reply({}); }
 else if(m.method === "session/prompt") {
   if(scenario === "stall-prompt") return;
   if(scenario === "approval-wait") {
     console.log(JSON.stringify({jsonrpc:"2.0",id:777,method:"session/request_permission",params:{toolCall:{title:"Run action",kind:"execute"},options:[{kind:"allow_once",optionId:"yes"}]}}));
     setTimeout(()=>reply({stopReason:"end_turn"}),2200);return;
   }
   if(scenario === "active-prompt") {
     const t=setInterval(()=>console.log(JSON.stringify({jsonrpc:"2.0",method:"session/update",params:{update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"working"}}}})),100);
     setTimeout(()=>{clearInterval(t);reply({stopReason:"end_turn"});},2200);return;
   }
   reply({stopReason:"end_turn"});
 }
});
`,
    );
    const events = await collect(
      new AcpDriver({ idleTimeoutMs: 1500, rpcTimeoutMs: 1000 }),
      { ...descriptor, cliBinary: binary, acpArgs: [] },
      {
        ...input,
        sessionId: resume ? "old-session" : null,
        requestPermission: async () => {
          await delay(1800);
          return { approved: true, alwaysAllow: false };
        },
      },
    );
    const calls = (await readFile(trace, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> });
    assert.equal(input.signal.aborted, false);
    return { events, calls };
  }
  for (const scenario of ["approval-wait", "active-prompt"]) {
    it(`ACP keeps ${scenario} alive beyond setup and idle durations`, async () => {
      const { events } = await acp(scenario);
      assert.equal(
        events.some((event) => event.type === "error"),
        false,
      );
    });
  }
  for (const scenario of ["bad-session", "blank-session", "stall-init", "stall-prompt"]) {
    it(`ACP rejects ${scenario} without hanging`, async () => {
      const { events, calls } = await acp(scenario);
      assert.ok(events.some((e) => e.type === "error"));
      if (scenario !== "stall-prompt")
        assert.equal(
          calls.some((c) => c.method === "session/prompt"),
          false,
        );
    });
  }
  for (const scenario of ["model-unsupported", "config-fail"]) {
    it(`ACP does not prompt when model selection fails: ${scenario}`, async () => {
      const { events, calls } = await acp(scenario, "chosen");
      assert.ok(events.some((e) => e.type === "error"));
      assert.equal(
        calls.some((c) => c.method === "session/prompt"),
        false,
      );
    });
  }
  for (const scenario of ["config-ok", "already-selected"]) {
    it(`ACP verifies model or uses supported config fallback: ${scenario}`, async () => {
      const { events, calls } = await acp(scenario, "chosen");
      assert.equal(
        events.some((e) => e.type === "error"),
        false,
      );
      assert.ok(calls.some((c) => c.method === "session/prompt"));
    });
  }
  for (const scenario of ["no-load", "load-missing", "load-unsupported", "load-auth", "resume-ok"]) {
    it(`ACP handles resume ${scenario} deliberately`, async () => {
      const { events, calls } = await acp(scenario, "default", true);
      if (scenario === "load-auth") {
        assert.ok(events.some((e) => e.type === "error"));
        assert.equal(
          calls.some((c) => c.method === "session/new" || c.method === "session/prompt"),
          false,
        );
      } else {
        assert.equal(
          events.some((e) => e.type === "error"),
          false,
        );
        assert.equal(
          calls.some((c) => c.method === "session/new"),
          scenario !== "resume-ok",
        );
        assert.equal(
          calls.some((c) => c.method === "session/load"),
          scenario !== "no-load",
        );
        const prompt = JSON.stringify(calls.find((c) => c.method === "session/prompt")?.params);
        assert.match(prompt, /LATEST MANDATE/);
        assert.equal(prompt.includes("OLDER HISTORY"), scenario !== "resume-ok");
      }
    });
  }
  for (const [id, driver] of [
    ["claude", new ClaudeCliDriver({ idleTimeoutMs: 1000 })],
    ["codex", new CodexCliDriver({ idleTimeoutMs: 1000 })],
    ["opencode", new OpenCodeCliDriver({ idleTimeoutMs: 1000 })],
    ["pi", new PiRpcDriver({ idleTimeoutMs: 1000 })],
  ] as const) {
    it(`${id} times out a silent child`, async () => {
      const { dir, input, descriptor } = await setup(id);
      const binary = await script(dir, "setInterval(()=>{},1000);");
      let error = "";
      try {
        const events = await collect(driver, { ...descriptor, cliBinary: binary }, input);
        error = events
          .filter((e) => e.type === "error")
          .map((e) => e.message)
          .join(" ");
      } catch (e) {
        error = String(e);
      }
      assert.match(error, /timed out/);
      assert.equal(input.signal.aborted, false);
    });
  }
  for (const [id, driver] of [
    ["claude", new ClaudeCliDriver()],
    ["codex", new CodexCliDriver()],
    ["opencode", new OpenCodeCliDriver()],
  ] as const) {
    it(`${id} refreshes instructions on resume without replaying history`, async () => {
      const { dir, input, descriptor } = await setup(id);
      const capture = path.join(dir, "prompt");
      const binary = await script(
        dir,
        `import {writeFileSync} from "node:fs"; let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{writeFileSync(${JSON.stringify(capture)},JSON.stringify(process.argv)+s);});`,
      );
      await collect(driver, { ...descriptor, cliBinary: binary }, { ...input, sessionId: "old-session" });
      const prompt = await readFile(capture, "utf8");
      assert.match(prompt, /LATEST MANDATE/);
      assert.equal(prompt.includes("OLDER HISTORY"), false);
    });
  }
  for (const [id, driver] of [
    ["openai", new OpenAiCompatibleDriver({ idleTimeoutMs: 100 })],
    ["anthropic", new AnthropicApiDriver({ idleTimeoutMs: 100 })],
  ] as const) {
    it(`${id} keeps timeout active while reading an unfinished HTTP error body`, async () => {
      const { input, descriptor } = await setup(id);
      const server = http.createServer(async (req, res) => {
        for await (const _chunk of req) {
        }
        res.writeHead(503);
        res.write("unfinished");
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      cleanups.push(
        () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections();
            server.close(() => resolve());
          }),
      );
      const events = await collect(driver, descriptor, {
        ...input,
        apiKey: "test-only",
        baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`,
      });
      assert.equal(input.signal.aborted, false);
      assert.ok(events.some((e) => e.type === "error"));
    });
  }
  it("watchdog extends active work, suspends nested approval waits, and stops cleanly", async () => {
    let expired = 0;
    const idle = new ProviderIdleWatchdog(() => expired++, 100);
    cleanups.push(() => idle.stop());
    for (let i = 0; i < 3; i++) {
      await delay(40);
      idle.touch();
    }
    assert.equal(expired, 0);
    idle.pause();
    idle.pause();
    await delay(130);
    idle.resume();
    await delay(130);
    assert.equal(expired, 0);
    idle.resume();
    await delay(130);
    assert.equal(expired, 1);
    idle.touch();
    await delay(130);
    assert.equal(expired, 1);
  });
});
