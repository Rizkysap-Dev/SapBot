import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { AgentSchema, DEFAULT_SERVER_SETTINGS, PersonalSettingsSchema } from "@sapbot/contracts";
import { isParallelSafeToolCall } from "./providers/tool-parallelism.js";
import { ConnectorsManager } from "./services/connectors-manager.js";
import { SapBotDatabase } from "./storage/database.js";
import { createConnectorTools } from "./tools/builtin-connector-tools.js";
import type { BuiltinToolDeps, ToolExecutionContext } from "./tools/builtin-types.js";
import { isUntrustedExternalToolName } from "./tools/external-content-guard.js";
import { redactSecretsFromText } from "./tools/secret-redaction.js";

const tempDirs: string[] = [];

function makeTempDb(): SapBotDatabase {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-w15c-"));
  tempDirs.push(dir);
  return new SapBotDatabase(path.join(dir, "sapbot.db"));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave 15C — Native Connector Tools (GitHub, Composio, External Vault), Meetings & Command Palette", () => {
  it("registers all 8 new GitHub, Composio, and External Vault tools with proper parallelism and prompt-injection guards", () => {
    const db = makeTempDb();
    try {
      const connectors = new ConnectorsManager(db);
      const tools = createConnectorTools({ db, connectors } as unknown as BuiltinToolDeps);
      const byName = new Map(tools.map((t) => [t.name, t]));

      for (const expected of [
        "github_list_repos",
        "github_list_issues",
        "github_get_issue",
        "github_create_issue",
        "composio_list_actions",
        "composio_execute_action",
        "external_vault_list",
        "external_vault_get",
      ]) {
        assert.ok(byName.has(expected), `Expected builtin tool ${expected}`);
      }

      assert.equal(isParallelSafeToolCall("github_list_repos"), true);
      assert.equal(isParallelSafeToolCall("github_list_issues"), true);
      assert.equal(isParallelSafeToolCall("github_get_issue"), true);
      assert.equal(isParallelSafeToolCall("composio_list_actions"), true);
      assert.equal(isParallelSafeToolCall("external_vault_list"), true);
      assert.equal(isParallelSafeToolCall("github_create_issue"), false);
      assert.equal(isParallelSafeToolCall("composio_execute_action"), false);
      assert.equal(isParallelSafeToolCall("external_vault_get"), false);

      assert.equal(isUntrustedExternalToolName("github_list_issues"), true);
      assert.equal(isUntrustedExternalToolName("github_get_issue"), true);
      assert.equal(isUntrustedExternalToolName("composio_list_actions"), true);
    } finally {
      db.close();
    }
  });

  it("supports GitHub get/create issue and Composio list actions with strict repo validation", async () => {
    const db = makeTempDb();
    const origFetch = globalThis.fetch;

    try {
      db.saveConnectorConfig("github", { token: "ghp_test_token_123456" });
      db.saveConnectorConfig("composio", { apiKey: "comp_test_key_123456" });

      globalThis.fetch = (async (rawUrl: string | URL | Request, init?: RequestInit) => {
        const url = String(rawUrl);
        if (url === "https://api.github.com/repos/Rizkysap-Dev/SapBot/issues/42") {
          return new Response(
            JSON.stringify({
              number: 42,
              title: "Add Kanban Board",
              state: "open",
              body: "Detailed spec",
              user: { login: "Rizkysap-Dev" },
              labels: [{ name: "enhancement" }],
              html_url: "https://github.com/Rizkysap-Dev/SapBot/issues/42",
              updated_at: "2026-12-20T00:00:00Z",
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (url === "https://api.github.com/repos/Rizkysap-Dev/SapBot/issues" && init?.method === "POST") {
          const payload = JSON.parse(String(init.body ?? "{}")) as { title?: string; labels?: string[] };
          assert.equal(payload.title, "Wave 16 Epic");
          assert.deepEqual(payload.labels, ["roadmap"]);
          return new Response(
            JSON.stringify({
              number: 151,
              title: "Wave 16 Epic",
              state: "open",
              html_url: "https://github.com/Rizkysap-Dev/SapBot/issues/151",
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          );
        }
        if (
          url.startsWith("https://backend.composio.dev/api/v3/tools") ||
          url.startsWith("https://backend.composio.dev/api/v2/actions")
        ) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  name: "NOTION_CREATE_PAGE",
                  display_name: "Create Notion Page",
                  appName: "notion",
                  description: "Creates a new page in Notion",
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }) as typeof fetch;

      const connectors = new ConnectorsManager(db);
      await assert.rejects(
        () => connectors.getGitHubIssue("../evil/repo", 1),
        /Invalid GitHub repository name/,
      );

      const issue = await connectors.getGitHubIssue("Rizkysap-Dev/SapBot", 42);
      assert.equal(issue.number, 42);
      assert.equal(issue.title, "Add Kanban Board");
      assert.deepEqual(issue.labels, ["enhancement"]);

      const created = await connectors.createGitHubIssue("Rizkysap-Dev/SapBot", {
        title: "Wave 16 Epic",
        body: "Track Wave 16 tasks",
        labels: ["roadmap"],
      });
      assert.equal(created.number, 151);

      const actions = await connectors.listComposioActions({ appName: "notion", limit: 5 });
      assert.equal(actions.ok, true);
      assert.equal(actions.actions[0]?.name, "NOTION_CREATE_PAGE");
    } finally {
      globalThis.fetch = origFetch;
      db.close();
    }
  });

  it("external_vault_list and external_vault_get protect secret plaintext while registering redaction", async () => {
    const db = makeTempDb();
    try {
      const secretPw = "SuperSecretExternalVaultPass99!";
      const mockConnectors = {
        listCombinedVaultLogins: async () => [
          {
            id: "bw:item-1",
            source: "bitwarden" as const,
            title: "TikTok Seller Center",
            username: "owner@example.com",
            domain: "seller-id.tiktok.com",
          },
        ],
        resolveAnyVaultCredentialWithMeta: async (id: string) =>
          id === "bw:item-1"
            ? {
                itemType: "login" as const,
                domain: "seller-id.tiktok.com",
                username: "owner@example.com",
                password: secretPw,
              }
            : null,
      } as unknown as ConnectorsManager;

      const tools = createConnectorTools({ db, connectors: mockConnectors } as unknown as BuiltinToolDeps);
      const listTool = tools.find((t) => t.name === "external_vault_list");
      const getTool = tools.find((t) => t.name === "external_vault_get");
      assert.ok(listTool && getTool);

      const ctx: ToolExecutionContext = {
        agent: AgentSchema.parse({
          id: "a1",
          name: "Ops",
          role: "Ops",
          accent: "emerald",
          providerId: "openai",
          model: "gpt-4o",
          systemPrompt: "",
          workspacePath: "/tmp",
          permissionMode: "turbo",
          status: "idle",
          activeThreadId: "t1",
          customCommand: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
        threadId: "t1",
        messageId: "m1",
        signal: new AbortController().signal,
        serverSettings: DEFAULT_SERVER_SETTINGS,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      const listed = JSON.parse(await listTool.execute({ query: "tiktok" }, ctx)) as Array<{
        id: string;
        password?: string;
      }>;
      assert.equal(listed.length, 1);
      assert.equal(listed[0]?.id, "bw:item-1");
      assert.equal(listed[0]?.password, undefined);

      const fetchedRaw = await getTool.execute({ id: "bw:item-1" }, ctx);
      assert.equal(fetchedRaw.includes(secretPw), false);
      const fetched = JSON.parse(fetchedRaw) as { hasPassword: boolean; username: string };
      assert.equal(fetched.hasPassword, true);
      assert.equal(fetched.username, "owner@example.com");
      assert.equal(redactSecretsFromText(`leaked=${secretPw}`).includes(secretPw), false);
    } finally {
      db.close();
    }
  });

  it("supports 'meetings' in PersonalSettings pinnedRailPages while keeping legacy 'schedule' compatible", () => {
    const defaults = PersonalSettingsSchema.parse({});
    assert.equal(defaults.pinnedRailPages.includes("meetings"), true);
    assert.equal(defaults.pinnedRailPages.includes("schedule"), false);

    const legacy = PersonalSettingsSchema.parse({ pinnedRailPages: ["routines", "schedule"] });
    assert.deepEqual(legacy.pinnedRailPages, ["routines", "schedule"]);
  });
});
