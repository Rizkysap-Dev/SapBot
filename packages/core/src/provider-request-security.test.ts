import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { DEFAULT_SERVER_SETTINGS, PROVIDER_CATALOG, PROVIDER_IDS } from "@sapbot/contracts";
import { AnthropicApiDriver } from "./providers/anthropic-driver.js";
import type { ProviderDriver, TurnEvent, TurnInput } from "./providers/driver.js";
import { fetchAnthropicModels, fetchOpenAiCompatibleModels } from "./providers/model-sync.js";
import { OpenAiCompatibleDriver } from "./providers/openai-compatible-driver.js";
import { fetchProviderEndpoint } from "./providers/provider-http.js";
import { probeCursorApiKey } from "./providers/provider-status-probe.js";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function harness() {
  const root = mkdtempSync(path.join(os.tmpdir(), "sapbot-provider-routing-"));
  const db = new SapBotDatabase(path.join(root, "sapbot.db"));
  const workspaceManager = new WorkspaceManager(path.join(root, "workspace"));
  const driver: ProviderDriver = {
    id: "openai",
    async checkAvailability() {
      throw new Error("Unexpected availability probe");
    },
    async *runTurn(): AsyncIterable<TurnEvent> {
      yield { type: "text-delta", text: "Synthetic reply" };
    },
  };
  const registry = new ProviderRegistry({ openai: driver });
  const orchestrator = new SapBotOrchestrator({ db, workspaceManager, registry, routinePollMs: 0 });
  const createAgent = () =>
    orchestrator.createAgent({
      name: "Worker",
      role: "test",
      accent: "cyan",
      providerId: "openai",
      model: "synthetic",
      systemPrompt: "",
      permissionMode: "workspace-only",
    });
  return {
    root,
    db,
    orchestrator,
    registry,
    createAgent,
    close() {
      orchestrator.dispose();
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("Provider request security", () => {
  it("keeps built-in and configured custom routing, and rejects unknown IDs even with a driver override", () => {
    const registry = new ProviderRegistry();
    for (const id of PROVIDER_IDS) {
      assert.equal(registry.getDescriptor(id).id, id);
      assert.ok(registry.getDriver(id));
    }
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      customProviders: [
        {
          id: "custom:test",
          name: "Test",
          baseUrl: "http://127.0.0.1:1234/v1",
          apiKeyHasValue: false,
          defaultModel: "mock",
          models: ["mock"],
        },
      ],
      customAcpAgents: [
        { id: "custom-acp:test", name: "Test ACP", command: "test-cli", args: [], workingDirectory: "" },
      ],
    };
    assert.equal(
      registry.getDescriptor("custom:test", settings).defaultBaseUrl,
      settings.customProviders[0]?.baseUrl,
    );
    assert.equal(registry.getDriver("custom:test", settings).id, "openai-compatible");
    assert.equal(registry.getDriver("custom-acp:test", settings).id, "acp");
    assert.throws(() => registry.getDescriptor("removed-provider", settings), /Unknown or removed/);
    assert.throws(() => registry.getDriver("removed-provider", settings), /Unknown or removed/);
    assert.throws(() => registry.getDriver("custom-acp:test"), /Unknown or removed/);
    const override = new ProviderRegistry({ missing: registry.getDriver("openai") });
    assert.throws(() => override.getDriver("missing"), /Unknown or removed/);
  });

  it("rejects invalid create/update provider IDs without saving the changes", () => {
    const h = harness();
    try {
      const agent = h.createAgent();
      assert.throws(
        () =>
          h.orchestrator.createAgent({
            name: "Invalid",
            role: "test",
            accent: "cyan",
            providerId: "custom:missing",
            systemPrompt: "",
            permissionMode: "workspace-only",
          }),
        /Unknown or removed/,
      );
      assert.throws(
        () => h.orchestrator.updateAgent({ id: agent.id, name: "Changed", providerId: "custom:missing" }),
        /Unknown or removed/,
      );
      assert.equal(h.db.listAgents().length, 1);
      assert.equal(h.db.getAgent(agent.id)?.name, "Worker");
      assert.equal(h.db.getAgent(agent.id)?.providerId, "openai");
    } finally {
      h.close();
    }
  });

  it("finalizes a stale provider as an error and still processes the next valid chat", async () => {
    const h = harness();
    const originalFetch = globalThis.fetch;
    let requests = 0;
    globalThis.fetch = (async () => {
      requests++;
      throw new Error("Unexpected network request");
    }) as typeof fetch;
    try {
      const agent = h.createAgent();
      assert.ok(agent.activeThreadId);
      const connection = await h.orchestrator.testProviderConnection({ providerId: "custom:removed" });
      assert.equal(connection.ok, false);
      assert.equal(connection.liveChecked, false);
      assert.match(connection.detail, /Unknown or removed/);
      // Simulate a restored/stale database whose custom provider no longer exists.
      h.db.updateAgent({ id: agent.id, providerId: "custom:removed", backupModelsAutomatic: false });
      const send = async (overrideProviderId?: string) => {
        const completed = new Promise<void>((resolve) => {
          const unsubscribe = h.orchestrator.subscribe((event) => {
            if (event.type === "message.completed" && event.message.agentId === agent.id) {
              unsubscribe();
              resolve();
            }
          });
        });
        await h.orchestrator.sendMessage({
          agentId: agent.id,
          prompt: "Synthetic",
          attachmentPaths: [],
          overrideProviderId,
        });
        await completed;
      };
      await send();
      let reply = h.db.listMessages(agent.activeThreadId).findLast((m) => m.role === "assistant");
      assert.equal(reply?.status, "error");
      assert.match(reply?.errorMessage ?? "", /Unknown or removed/);
      await assert.rejects(h.orchestrator.runQuickPrompt(agent.id, "Synthetic"), /Unknown or removed/);
      await send("openai");
      reply = h.db.listMessages(agent.activeThreadId).findLast((m) => m.role === "assistant");
      assert.equal(reply?.status, "completed");
      assert.equal(reply?.content, "Synthetic reply");
      assert.equal(requests, 0);
    } finally {
      globalThis.fetch = originalFetch;
      h.close();
    }
  });

  for (const status of [301, 302, 303, 307, 308]) {
    it(`blocks HTTP ${status} before a redirect target receives credentials or prompts`, async () => {
      let targetRequests = 0;
      const target = http.createServer((_req, res) => {
        targetRequests++;
        res.end("unexpected");
      });
      const targetUrl = await listen(target);
      let sourceRequests = 0;
      const source = http.createServer((req, res) => {
        sourceRequests++;
        req.resume();
        res.writeHead(status, { Location: `${targetUrl}/capture` });
        res.end();
      });
      const sourceUrl = await listen(source);
      const h = harness();
      try {
        const agent = h.createAgent();
        const input: TurnInput = {
          agent,
          threadId: "synthetic",
          prompt: "Private synthetic prompt",
          systemPrompt: "",
          history: [],
          attachments: [],
          apiKey: "dummy-provider-secret",
          baseUrl: sourceUrl,
          signal: new AbortController().signal,
        };
        for (const [descriptor, driver] of [
          [PROVIDER_CATALOG.anthropic, new AnthropicApiDriver()],
          [PROVIDER_CATALOG.openai, new OpenAiCompatibleDriver()],
        ] as const) {
          const events: TurnEvent[] = [];
          for await (const event of driver.runTurn(descriptor, input)) events.push(event);
          assert.ok(events.some((event) => event.type === "error" && /redirect/.test(event.message)));
          assert.equal(
            events.some((event) => event.type === "text-delta"),
            false,
          );
        }
        assert.equal(await fetchAnthropicModels(sourceUrl, "dummy-provider-secret"), null);
        assert.equal(
          await fetchOpenAiCompatibleModels(sourceUrl, "dummy-provider-secret", "custom:test"),
          null,
        );
        assert.equal(sourceRequests, 4);
        assert.equal(targetRequests, 0);
      } finally {
        h.close();
        await Promise.all([
          new Promise<void>((r) => source.close(() => r())),
          new Promise<void>((r) => target.close(() => r())),
        ]);
      }
    });
  }

  it("blocks same-origin redirects too, preserves successful responses, and honors cancellation", async () => {
    let targetRequests = 0;
    const server = http.createServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(307, { Location: "/target" });
        res.end();
      } else {
        targetRequests++;
        res.end("direct response");
      }
    });
    const base = await listen(server);
    try {
      await assert.rejects(
        fetchProviderEndpoint(`${base}/redirect`, { method: "POST", body: "dummy" }),
        /redirect/,
      );
      assert.equal(targetRequests, 0);
      const response = await fetchProviderEndpoint(`${base}/target`, { method: "GET" });
      assert.equal(await response.text(), "direct response");
      assert.equal(targetRequests, 1);
      const controller = new AbortController();
      controller.abort();
      await assert.rejects(fetchProviderEndpoint(`${base}/target`, { signal: controller.signal }));
      assert.equal(targetRequests, 1);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("uses the redirect policy for injected authentication probes and hides redirect URL secrets", async () => {
    let manual = false;
    let cancelled = false;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      manual = init?.redirect === "manual";
      return new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
        {
          status: 307,
          headers: { Location: "https://other.invalid/?secret=dummy-should-not-display" },
        },
      );
    }) as typeof fetch;
    const result = await probeCursorApiKey("dummy-cursor-secret", fetchImpl);
    assert.equal(manual, true);
    assert.equal(cancelled, true);
    assert.equal(result.valid, false);
    assert.match(result.detail ?? "", /redirect/);
    assert.doesNotMatch(result.detail ?? "", /dummy-should-not-display/);
  });
});
