import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { formatModelDisplayName, getProviderModels, PROVIDER_CATALOG } from "@sapbot/contracts";
import { AcpDriver } from "./providers/acp-driver.js";
import {
  clearManifestCacheForTest,
  getLatestModelManifest,
  resolveProviderFromManifest,
  satisfiesSemverRange,
} from "./providers/model-manifest.js";
import {
  clearModelSyncCache,
  extractAcpSessionModels,
  filterOpenAiChatModels,
  getCachedSyncedDefaultModel,
  parseAgyModelsOutput,
  parseGrokModelsOutput,
  parseOpenCodeModelsOutput,
  readCachedCliModels,
  syncProviderModels,
} from "./providers/model-sync.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Live Model Sync & Antigravity Provider Catalog", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    clearModelSyncCache();
    clearManifestCacheForTest();
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("brands Antigravity properly and orders live models ahead of legacy models", () => {
    const agyDesc = PROVIDER_CATALOG.antigravity;
    assert.equal(agyDesc.displayName, "Antigravity");
    assert.equal(agyDesc.defaultModel, "gemini-4-hydrogen-high");
    assert.equal(agyDesc.cliBinary, "agy");
    assert.equal(agyDesc.cliName, "Antigravity CLI");

    const merged = getProviderModels(
      "antigravity",
      ["gemini-4-neon-high", "gemini-4-hydrogen-high", "claude-opus-5-5-high", "brand-new-model-x"],
      { "brand-new-model-x": "Brand New Model X" },
    );

    const ids = merged.map((m) => m.id);
    const newIdx = ids.indexOf("brand-new-model-x");
    const legacyIdx = ids.indexOf("gemini-3.1-pro");
    assert.ok(newIdx >= 0, "newly discovered live model should be included");
    assert.ok(legacyIdx >= 0, "legacy fallback model should still be present");
    assert.ok(newIdx < legacyIdx, "newly discovered live model should appear before legacy catalog models");

    const newModel = merged[newIdx];
    assert.equal(newModel?.name, "Brand New Model X");
    assert.equal(
      formatModelDisplayName("antigravity", "brand-new-model-x", ["brand-new-model-x"], {
        "brand-new-model-x": "Brand New Model X",
      }),
      "Brand New Model X",
    );

    const freeModel = getProviderModels("opencode", ["opencode/gpt-5-nano-free"]).find(
      (m) => m.id === "opencode/gpt-5-nano-free",
    );
    assert.equal(freeModel?.free, true);
  });

  it("parses agy, opencode, and grok CLI outputs cleanly (including ANSI spinners)", () => {
    const agyOutput = [
      "\u001b[?25l⠋ Fetching models...\r\u001b[2KAvailable models:",
      "  gemini-4-neon-high       Gemini 4 Neon (high)",
      "gemini-4-argon-high\tGemini 4 Argon (High)",
      "  gemini-4-hydrogen-high   Gemini 4 Hydrogen (high)",
      "  claude-opus-5-5-high     Claude Opus 5.5 (high)",
      "  gpt-oss-120b-medium      GPT-OSS 120B (medium)",
      "  standalone-custom-id",
    ].join("\n");
    const parsedAgy = parseAgyModelsOutput(agyOutput);
    assert.deepEqual(parsedAgy.models, [
      "gemini-4-neon-high",
      "gemini-4-argon-high",
      "gemini-4-hydrogen-high",
      "claude-opus-5-5-high",
      "gpt-oss-120b-medium",
      "standalone-custom-id",
    ]);
    assert.equal(parsedAgy.labels["gemini-4-neon-high"], "Gemini 4 Neon (high)");
    assert.equal(parsedAgy.labels["gemini-4-argon-high"], "Gemini 4 Argon (High)");
    assert.equal(parsedAgy.labels["claude-opus-5-5-high"], "Claude Opus 5.5 (high)");

    const openCodeOutput = [
      "opencode/gemini-4-hydrogen",
      "opencode/claude-sonnet-5-5",
      "opencode/minimax-m2.5-free",
      "Not a model line",
    ].join("\n");
    assert.deepEqual(parseOpenCodeModelsOutput(openCodeOutput), [
      "opencode/gemini-4-hydrogen",
      "opencode/claude-sonnet-5-5",
      "opencode/minimax-m2.5-free",
    ]);

    const grokOutput = [
      "Default model: grok-4.20-0309-reasoning",
      "Available models:",
      "  * grok-4.20-0309-reasoning (default)",
      "  * grok-code-fast-1",
    ].join("\n");
    assert.deepEqual(parseGrokModelsOutput(grokOutput), ["grok-4.20-0309-reasoning", "grok-code-fast-1"]);
  });

  it("filters non-chat models out of OpenAI /v1/models responses", () => {
    const filtered = filterOpenAiChatModels([
      "gpt-5.4",
      "gpt-4.1-mini",
      "o3",
      "codex-mini-latest",
      "text-embedding-3-large",
      "whisper-1",
      "tts-1-hd",
      "dall-e-3",
      "gpt-4o-realtime-preview",
      "gpt-image-1",
    ]);
    assert.deepEqual(filtered, ["gpt-5.4", "gpt-4.1-mini", "o3", "codex-mini-latest"]);
  });

  it("syncs Antigravity, OpenCode, and Grok via CLI and Codex via isolated profile cache", async () => {
    const agyRes = await syncProviderModels(PROVIDER_CATALOG.antigravity, {
      allowInTest: true,
      binaryPath: "/mock/bin/agy",
      execCliModels: async () =>
        "gemini-4-neon-high   Gemini 4 Neon (high)\ngemini-future-1   Gemini Future 1\n",
    });
    assert.equal(agyRes.source, "live");
    assert.ok(agyRes.models.includes("gemini-future-1"));
    assert.equal(agyRes.labels["gemini-future-1"], "Gemini Future 1");
    assert.ok(agyRes.updatedAt);

    const ocRes = await syncProviderModels(PROVIDER_CATALOG.opencode, {
      allowInTest: true,
      binaryPath: "/mock/bin/opencode",
      execCliModels: async () => "opencode/new-live-model\nopencode/big-pickle\n",
    });
    assert.equal(ocRes.source, "live");
    assert.ok(ocRes.models.includes("opencode/new-live-model"));

    const profileDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-codex-cache-"));
    cleanups.push(() => rm(profileDir, { recursive: true, force: true }));
    await writeFile(
      path.join(profileDir, "models_cache.json"),
      JSON.stringify({
        models: [
          { slug: "gpt-5.5-codex-live", display_name: "GPT-5.5 Codex Live", visibility: "list" },
          { slug: "hidden-internal-model", display_name: "Hidden", visibility: "hide" },
        ],
      }),
      "utf8",
    );
    const cacheRead = readCachedCliModels("codex", profileDir);
    assert.equal(cacheRead.hitCache, true);
    assert.ok(cacheRead.models.includes("gpt-5.5-codex-live"));
    assert.ok(!cacheRead.models.includes("hidden-internal-model"));
    assert.equal(cacheRead.labels["gpt-5.5-codex-live"], "GPT-5.5 Codex Live");
  });

  it("syncs Anthropic, Gemini, and OpenAI-compatible HTTP /models endpoints", async () => {
    const anthropicRes = await syncProviderModels(PROVIDER_CATALOG.anthropic, {
      allowInTest: true,
      credential: { providerId: "anthropic", apiKey: "sk-ant-test", baseUrl: null, defaultModel: null },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        assert.equal(String(url), "https://api.anthropic.com/v1/models");
        assert.equal(headers.get("x-api-key"), "sk-ant-test");
        assert.equal(headers.get("anthropic-version"), "2023-06-01");
        return new Response(
          JSON.stringify({
            data: [{ id: "claude-opus-4-6-live", display_name: "Claude Opus 4.6 Live" }],
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    assert.equal(anthropicRes.source, "live");
    assert.ok(anthropicRes.models.includes("claude-opus-4-6-live"));
    assert.equal(anthropicRes.labels["claude-opus-4-6-live"], "Claude Opus 4.6 Live");

    const geminiRes = await syncProviderModels(PROVIDER_CATALOG.gemini, {
      allowInTest: true,
      credential: { providerId: "gemini", apiKey: "AIza-test-key", baseUrl: null, defaultModel: null },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        assert.equal(String(url), "https://generativelanguage.googleapis.com/v1beta/models");
        assert.equal(headers.get("x-goog-api-key"), "AIza-test-key");
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "models/gemini-2.5-pro-live",
                displayName: "Gemini 2.5 Pro Live",
                supportedGenerationMethods: ["generateContent"],
              },
              {
                name: "models/text-embedding-004",
                displayName: "Embedding",
                supportedGenerationMethods: ["embedContent"],
              },
            ],
          }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    assert.equal(geminiRes.source, "live");
    assert.ok(geminiRes.models.includes("gemini-2.5-pro-live"));
    assert.ok(!geminiRes.models.includes("text-embedding-004"));
    assert.equal(geminiRes.labels["gemini-2.5-pro-live"], "Gemini 2.5 Pro Live");
  });

  it("caches live sync responses and respects forceRefresh and clearModelSyncCache", async () => {
    let requestCount = 0;
    const server = http.createServer((req, res) => {
      if (req.url === "/v1/models") {
        requestCount += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [{ id: `gpt-5.4-rev-${requestCount}`, name: `GPT 5.4 Rev ${requestCount}` }],
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const addr = server.address() as { port: number };

    const openaiDesc = PROVIDER_CATALOG.openai;
    const cred = {
      providerId: "openai",
      apiKey: "sk-cache-test",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      defaultModel: null,
    };

    const first = await syncProviderModels(openaiDesc, { allowInTest: true, credential: cred });
    assert.equal(requestCount, 1);
    assert.ok(first.models.includes("gpt-5.4-rev-1"));

    // Second call uses 5-minute TTL cache
    const second = await syncProviderModels(openaiDesc, { allowInTest: true, credential: cred });
    assert.equal(requestCount, 1);
    assert.ok(second.models.includes("gpt-5.4-rev-1"));

    // forceRefresh bypasses cache
    const refresh = () =>
      syncProviderModels(openaiDesc, {
        allowInTest: true,
        credential: cred,
        forceRefresh: true,
      });
    await Promise.all(Array.from({ length: 16 }, refresh));
    const third = await refresh();
    assert.equal(requestCount, 2);
    assert.ok(third.models.includes("gpt-5.4-rev-2"));

    // clearModelSyncCache invalidates cache for provider
    clearModelSyncCache("openai");
    const fourth = await syncProviderModels(openaiDesc, { allowInTest: true, credential: cred });
    assert.equal(requestCount, 3);
    assert.ok(fourth.models.includes("gpt-5.4-rev-3"));
  });

  it("serves Antigravity displayName and ?refresh=1 via Orchestrator and HostBridgeServer", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-model-sync-bridge-"));
    cleanups.push(() => rm(rootDir, { recursive: true, force: true }));
    await mkdir(path.join(rootDir, "workspaces"), { recursive: true });

    const db = new SapBotDatabase(path.join(rootDir, "sapbot.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(path.join(rootDir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => orchestrator.dispose());

    const bridge = new HostBridgeServer({
      orchestrator,
      host: "127.0.0.1",
      port: 0,
    });
    const info = await bridge.start();
    cleanups.push(() => bridge.stop());

    const res = await fetch(`http://127.0.0.1:${info.port}/api/providers?refresh=1`, {
      headers: { Authorization: `Bearer ${info.token}` },
    });
    assert.equal(res.status, 200);
    const payload = (await res.json()) as {
      providers: Array<{
        id: string;
        displayName: string;
        defaultModel: string;
        models: string[];
        modelSource?: string;
      }>;
    };
    const antigravity = payload.providers.find((p) => p.id === "antigravity");
    assert.ok(antigravity);
    assert.equal(antigravity.displayName, "Antigravity");
    assert.equal(antigravity.defaultModel, "gemini-4-hydrogen-high");
    assert.ok(antigravity.models.includes("gemini-4-neon-high"));
  });

  it("places live-discovered models first ahead of static active & legacy catalog models and preserves badges", () => {
    const ordered = getProviderModels(
      "opencode",
      ["opencode/brand-new-live", "opencode/beam-free"],
      { "opencode/brand-new-live": "Brand New Live" },
      { "opencode/beam-free": "new" },
    );
    assert.equal(ordered[0]?.id, "opencode/brand-new-live");
    assert.equal(ordered[1]?.id, "opencode/beam-free");
    assert.equal(ordered[1]?.isNew, true);
    const bigPickleIdx = ordered.findIndex((m) => m.id === "opencode/big-pickle");
    const legacyIdx = ordered.findIndex((m) => m.id === "opencode/grok-4.6-fast-free");
    assert.ok(bigPickleIdx > 1, "remaining active catalog models follow live models");
    assert.ok(legacyIdx > bigPickleIdx, "legacy catalog models appear at the bottom");

    // When explicit modelBadges map is supplied, unknown live models only get isNew if in modelBadges
    assert.equal(ordered[0]?.isNew, undefined);
    // Without modelBadges map, unknown live models still default to isNew: true
    const withoutBadgesMap = getProviderModels("opencode", ["opencode/brand-new-live"]);
    assert.equal(withoutBadgesMap[0]?.isNew, true);
  });

  it("fetches remote model manifest, computes 7-day new badges, and checks CLI semver compatibility", async () => {
    const nowMs = Date.parse("2026-11-20T12:00:00.000Z");
    const recentRelease = "2026-11-17T00:00:00.000Z";
    const oldRelease = "2026-10-01T00:00:00.000Z";

    assert.equal(satisfiesSemverRange("2.1.305", ">=2.1.280"), true);
    assert.equal(satisfiesSemverRange("2.1.150", ">=2.1.111 <2.1.280"), true);
    assert.equal(satisfiesSemverRange("2.0.99", "<2.1.111"), true);
    assert.equal(satisfiesSemverRange("0.140.0", ">=0.149.0 <0.156.0"), false);

    const isolatedManifestDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-manifest-iso-"));
    cleanups.push(() => rm(isolatedManifestDir, { recursive: true, force: true }));
    const prevNodeEnv = process.env.NODE_ENV;
    const prevDataDir = process.env.SAPBOT_DATA_DIR;
    process.env.NODE_ENV = "production";
    process.env.SAPBOT_DATA_DIR = isolatedManifestDir;

    let fetches = 0;
    const fetched = await (async () => {
      try {
        return await getLatestModelManifest({
          allowInTest: true,
          forceRefresh: true,
          manifestUrl: "https://models.sapbot.local/manifest.json",
          fetchImpl: (async () => {
            fetches += 1;
            return new Response(
              JSON.stringify({
                version: 1,
                updatedAt: "2026-11-20T10:00:00.000Z",
                compatibility: [
                  {
                    driver: "claudeAgent",
                    recommendedRange: ">=2.1.301",
                    ranges: [
                      { range: ">=2.1.280", status: "supported" },
                      { range: "<2.1.111", status: "unsupported" },
                    ],
                  },
                ],
                currentModels: {
                  claudeAgent: ["claude-opus-5-5", "claude-future-6"],
                },
                providers: {
                  claudeAgent: {
                    defaults: { chat: "claude-opus-5-5" },
                    models: [
                      {
                        slug: "claude-future-6",
                        name: "Claude Future 6",
                        status: "current",
                        releasedAt: recentRelease,
                      },
                      {
                        slug: "claude-opus-5-5",
                        name: "Claude Opus 5.5",
                        status: "current",
                        releasedAt: oldRelease,
                      },
                      {
                        slug: "claude-sonnet-4-6",
                        name: "Claude Sonnet 4.6",
                        status: "legacy",
                        releasedAt: recentRelease,
                      },
                    ],
                  },
                },
              }),
              { status: 200 },
            );
          }) as typeof fetch,
        });
      } finally {
        if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevNodeEnv;
        if (prevDataDir === undefined) delete process.env.SAPBOT_DATA_DIR;
        else process.env.SAPBOT_DATA_DIR = prevDataDir;
      }
    })();

    assert.equal(existsSync(path.join(isolatedManifestDir, "model-manifest.json")), false);

    assert.equal(fetches, 1);
    const resolvedSupported = resolveProviderFromManifest(fetched, "claude", "2.1.301", nowMs);
    assert.deepEqual(resolvedSupported.currentModels, ["claude-opus-5-5", "claude-future-6"]);
    assert.deepEqual(resolvedSupported.legacyModels, ["claude-sonnet-4-6"]);
    assert.equal(resolvedSupported.badges["claude-future-6"], "new");
    assert.equal(resolvedSupported.badges["claude-opus-5-5"], undefined);
    assert.equal(resolvedSupported.badges["claude-sonnet-4-6"], undefined);
    assert.equal(resolvedSupported.compatibilityStatus, "supported");
    assert.equal(resolvedSupported.compatibilityNote, null);

    const resolvedOutdated = resolveProviderFromManifest(fetched, "claude", "2.0.50", nowMs);
    assert.equal(resolvedOutdated.compatibilityStatus, "unsupported");
    assert.ok(resolvedOutdated.compatibilityNote?.includes(">=2.1.301"));

    // Subsequent call within TTL reuses cached manifest without extra network call
    await getLatestModelManifest({
      allowInTest: true,
      manifestUrl: "https://models.sapbot.local/manifest.json",
      fetchImpl: (async () => {
        fetches += 1;
        return new Response("{}", { status: 500 });
      }) as typeof fetch,
    });
    assert.equal(fetches, 1);
  });

  it("sorts Codex models_cache.json by priority and supports Codex app-server live hook", async () => {
    const profileDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-codex-priority-"));
    cleanups.push(() => rm(profileDir, { recursive: true, force: true }));
    await writeFile(
      path.join(profileDir, "models_cache.json"),
      JSON.stringify({
        models: [
          { slug: "gpt-older", display_name: "GPT Older", visibility: "list", priority: 20 },
          { slug: "gpt-top", display_name: "GPT Top", visibility: "list", priority: 1 },
          { slug: "gpt-mid", display_name: "GPT Mid", visibility: "list", priority: 5 },
        ],
      }),
      "utf8",
    );
    const cacheRead = readCachedCliModels("codex", profileDir);
    assert.deepEqual(cacheRead.models.slice(0, 3), ["gpt-top", "gpt-mid", "gpt-older"]);

    const liveRes = await syncProviderModels(PROVIDER_CATALOG.codex, {
      allowInTest: true,
      binaryPath: "/mock/bin/codex",
      accountProfileDir: profileDir,
      execCodexAppServerModels: async () => ({
        models: ["gpt-6.1-sol-live", "gpt-6-luna"],
        labels: { "gpt-6.1-sol-live": "GPT-6.1 Sol Live" },
      }),
    });
    assert.equal(liveRes.source, "live");
    assert.equal(liveRes.models[0], "gpt-6.1-sol-live");
    assert.equal(liveRes.labels["gpt-6.1-sol-live"], "GPT-6.1 Sol Live");
  });

  it("extracts ACP session models and probes isolated Antigravity profiles via ACP first", async () => {
    const extracted = extractAcpSessionModels({
      sessionId: "sess-1",
      models: {
        availableModels: [
          { modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (high)" },
          { modelId: "gemini-4-hydrogen-xhigh", name: "Gemini 4 Hydrogen (xhigh)" },
        ],
      },
    });
    assert.deepEqual(extracted.models, ["gemini-4-neon-high", "gemini-4-hydrogen-xhigh"]);
    assert.equal(extracted.labels["gemini-4-neon-high"], "Gemini 4 Neon (high)");

    const extractedFallback = extractAcpSessionModels({
      sessionId: "sess-2",
      configOptions: [
        {
          id: "model",
          category: "model",
          options: [
            { value: "gemini-4-argon", name: "Gemini 4 Argon" },
            { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
          ],
        },
      ],
    });
    assert.deepEqual(extractedFallback.models, ["gemini-4-argon", "gemini-4-hydrogen"]);

    const isoDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-agy-iso-"));
    cleanups.push(() => rm(isoDir, { recursive: true, force: true }));
    let seenAcpArgs: string[] = [];
    const isoRes = await syncProviderModels(PROVIDER_CATALOG.antigravity, {
      allowInTest: true,
      binaryPath: "/mock/bin/agy",
      accountProfileDir: isoDir,
      execAcpProbe: async (_providerId, _bin, acpArgs) => {
        seenAcpArgs = acpArgs;
        return {
          models: ["gemini-iso-live"],
          labels: { "gemini-iso-live": "Gemini Iso Live" },
        };
      },
      execCliModels: async () => {
        throw new Error("Should prefer ACP --gemini-dir probe for isolated Antigravity profiles");
      },
    });
    assert.equal(isoRes.source, "live");
    assert.equal(isoRes.models[0], "gemini-iso-live");
    assert.ok(seenAcpArgs.includes("--gemini-dir"), "isolated Antigravity probe passes --gemini-dir");
  });

  it("applies ACP session/set_model, configOptions fallback, thought_level, and surfaces real model errors", async () => {
    const workDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-acp-driver-test-"));
    cleanups.push(() => rm(workDir, { recursive: true, force: true }));
    const workspacesDir = path.join(workDir, "workspaces");
    await mkdir(workspacesDir, { recursive: true });

    const mockAcpScript = path.join(workDir, "mock-acp.mjs");
    await writeFile(
      mockAcpScript,
      [
        'import readline from "node:readline";',
        "const mode = process.env.MOCK_ACP_MODE || 'normal';",
        "const rl = readline.createInterface({ input: process.stdin });",
        'const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");',
        "let calls = [];",
        'rl.on("line", (line) => {',
        "  if (!line.trim()) return;",
        "  const msg = JSON.parse(line);",
        '  if (msg.method === "initialize") {',
        "    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, authMethods: [] } });",
        '  } else if (msg.method === "session/new") {',
        "    send({",
        "      jsonrpc: '2.0', id: msg.id,",
        "      result: {",
        "        sessionId: 'mock-sess-1',",
        "        models: { availableModels: [{ modelId: 'gemini-4-neon-high', name: 'Gemini 4 Neon (high)' }] },",
        "        configOptions: [",
        "          { id: 'model', category: 'model', options: [{ value: 'gemini-4-hydrogen' }, { value: 'gemini-4-neon' }] },",
        "          { id: 'thought_level', category: 'thought_level', options: [{ value: 'low' }, { value: 'high' }, { value: 'xhigh' }] },",
        "        ],",
        "      },",
        "    });",
        '  } else if (msg.method === "session/set_model") {',
        "    calls.push({ method: 'set_model', modelId: msg.params?.modelId });",
        "    if (mode === 'reject-model') {",
        "      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Invalid model ID: ' + msg.params?.modelId } });",
        "    } else {",
        "      send({ jsonrpc: '2.0', id: msg.id, result: {} });",
        "    }",
        '  } else if (msg.method === "session/set_config_option") {',
        "    calls.push({ method: 'set_config_option', configId: msg.params?.configId, value: msg.params?.value });",
        "    send({ jsonrpc: '2.0', id: msg.id, result: {} });",
        '  } else if (msg.method === "session/prompt") {',
        "    send({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(calls) } } } });",
        "    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });",
        "  }",
        "});",
      ].join("\n"),
      "utf8",
    );

    const db = new SapBotDatabase(path.join(workDir, "sapbot.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(workspacesDir);
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => orchestrator.dispose());

    const baseAgent = orchestrator.createAgent({
      name: "ACP Test Agent",
      role: "Tester",
      accent: "emerald",
      systemPrompt: "",
      permissionMode: "workspace-only",
      providerId: "antigravity",
      model: "gemini-4-hydrogen-xhigh",
    });
    const agent = { ...baseAgent, reasoningEffort: "high" as const };

    const driver = new AcpDriver();
    const collected1: string[] = [];
    for await (const ev of driver.runTurn(PROVIDER_CATALOG.antigravity, {
      agent,
      threadId: "t-1",
      prompt: "hi",
      attachments: [],
      systemPrompt: "",
      history: [],
      customAcp: {
        id: "mock-acp",
        name: "Mock ACP",
        command: process.execPath,
        args: [mockAcpScript],
        workingDirectory: "",
      },
      signal: new AbortController().signal,
    })) {
      if (ev.type === "text-delta") collected1.push(ev.text);
      if (ev.type === "error") throw new Error(`Unexpected ACP error: ${ev.message}`);
    }
    const calls1 = JSON.parse(collected1.join("")) as Array<{
      method: string;
      configId?: string;
      value?: string;
    }>;
    assert.deepEqual(calls1, [
      { method: "set_config_option", configId: "model", value: "gemini-4-hydrogen" },
      { method: "set_config_option", configId: "thought_level", value: "xhigh" },
    ]);

    // Case 2: real invalid model error must NOT be swallowed silently
    const prevMode = process.env.MOCK_ACP_MODE;
    process.env.MOCK_ACP_MODE = "reject-model";
    cleanups.push(() => {
      if (prevMode === undefined) delete process.env.MOCK_ACP_MODE;
      else process.env.MOCK_ACP_MODE = prevMode;
    });
    const invalidAgent = orchestrator.createAgent({
      name: "ACP Invalid Model Agent",
      role: "Tester",
      accent: "rose",
      systemPrompt: "",
      permissionMode: "workspace-only",
      providerId: "antigravity",
      model: "nonexistent-model-xyz",
    });
    const errors: string[] = [];
    for await (const ev of driver.runTurn(PROVIDER_CATALOG.antigravity, {
      agent: invalidAgent,
      threadId: "t-2",
      prompt: "hi",
      attachments: [],
      systemPrompt: "",
      history: [],
      customAcp: {
        id: "mock-acp",
        name: "Mock ACP",
        command: process.execPath,
        args: [mockAcpScript],
        workingDirectory: "",
      },
      signal: new AbortController().signal,
    })) {
      if (ev.type === "error") errors.push(ev.message);
    }
    assert.ok(errors.some((e) => e.includes("Invalid model ID: nonexistent-model-xyz")));
  });

  it("invalidates model sync cache on updateServerSettings and exposes cached default model in createAgent", async () => {
    const workDir = await mkdtemp(path.join(os.tmpdir(), "sapbot-orch-cache-"));
    cleanups.push(() => rm(workDir, { recursive: true, force: true }));
    const workspacesDir = path.join(workDir, "workspaces");
    await mkdir(workspacesDir, { recursive: true });

    let requests = 0;
    const server = http.createServer((req, res) => {
      if (req.url === "/v1/models") {
        requests += 1;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: `live-default-${requests}` }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const addr = server.address() as { port: number };

    const db = new SapBotDatabase(path.join(workDir, "sapbot.db"));
    cleanups.push(() => db.close());
    const workspaceManager = new WorkspaceManager(workspacesDir);
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => orchestrator.dispose());

    const cred = {
      providerId: "openai",
      apiKey: "sk-orch-test",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      defaultModel: null,
    };
    await syncProviderModels(PROVIDER_CATALOG.openai, { allowInTest: true, credential: cred });
    assert.equal(getCachedSyncedDefaultModel("openai"), "live-default-1");

    const agent = orchestrator.createAgent({
      name: "Cached Default Agent",
      role: "Tester",
      accent: "sky",
      systemPrompt: "",
      permissionMode: "workspace-only",
      providerId: "openai",
    });
    assert.equal(agent.model, "live-default-1");

    // updateServerSettings with hiddenModels clears sync cache
    orchestrator.updateServerSettings({ hiddenModels: ["openai:gpt-3.5-turbo"] });
    assert.equal(getCachedSyncedDefaultModel("openai"), null);
  });
});
