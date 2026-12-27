import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  GOOGLE_WORKSPACE_CALENDAR_DRIVE_SCOPES,
  GOOGLE_WORKSPACE_FULL_SCOPES,
  GOOGLE_WORKSPACE_READ_ONLY_SCOPES,
} from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { SapBotDatabase } from "./storage/database.js";
import { createCollabTools } from "./tools/builtin-collab-tools.js";
import { createConnectorTools } from "./tools/builtin-connector-tools.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Notion Audit PR B — U22 (Google Scope Presets), U26 (Turbo Copy), U28 (Cross-Agent Activity Privacy)", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("U22: Google Workspace OAuth supports read-only & calendar+drive presets and disables include_granted_scopes when narrowing scopes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-u22-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    const configured = await orchestrator.configureGoogleWorkspace({
      clientId: "test-google-client-id.apps.googleusercontent.com",
      clientSecret: "test-google-secret",
      scopes: [...GOOGLE_WORKSPACE_READ_ONLY_SCOPES],
    });
    assert.deepEqual(configured.scopes, [...GOOGLE_WORKSPACE_READ_ONLY_SCOPES]);

    // Narrowed read-only OAuth flow must request only read-only scopes and set include_granted_scopes=false
    const roFlow = await orchestrator.startGoogleWorkspaceOAuth({
      redirectUri: "http://127.0.0.1:43820/oauth/callback",
      scopes: [...GOOGLE_WORKSPACE_READ_ONLY_SCOPES],
    });
    const roUrl = new URL(roFlow.authUrl ?? "");
    const roScopes: string[] = (roUrl.searchParams.get("scope") ?? "").split(" ");
    assert.equal(roScopes.includes("https://www.googleapis.com/auth/gmail.send"), false);
    assert.deepEqual(roScopes, [...GOOGLE_WORKSPACE_READ_ONLY_SCOPES]);
    assert.equal(roUrl.searchParams.get("include_granted_scopes"), "false");

    // Calendar + Drive preset omits Gmail completely
    const calFlow = await orchestrator.startGoogleWorkspaceOAuth({
      redirectUri: "http://127.0.0.1:43820/oauth/callback",
      scopes: [...GOOGLE_WORKSPACE_CALENDAR_DRIVE_SCOPES],
    });
    const calUrl = new URL(calFlow.authUrl ?? "");
    const calScopes = (calUrl.searchParams.get("scope") ?? "").split(" ");
    assert.equal(
      calScopes.some((s) => s.includes("gmail")),
      false,
    );
    assert.equal(calUrl.searchParams.get("include_granted_scopes"), "false");

    // Full Workspace preset keeps include_granted_scopes=true and includes all 11 default scopes
    const fullFlow = await orchestrator.startGoogleWorkspaceOAuth({
      redirectUri: "http://127.0.0.1:43820/oauth/callback",
      scopes: [...GOOGLE_WORKSPACE_FULL_SCOPES],
    });
    const fullUrl = new URL(fullFlow.authUrl ?? "");
    const fullScopes = (fullUrl.searchParams.get("scope") ?? "").split(" ");
    assert.deepEqual(fullScopes, [...GOOGLE_WORKSPACE_FULL_SCOPES]);
    assert.equal(fullUrl.searchParams.get("include_granted_scopes"), "true");
  });

  it("U26: outbound connector tool descriptions accurately document standard confirmation vs Turbo Mode auto-execution", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-u26-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    cleanups.push(() => db.close());

    const tools = createConnectorTools({
      db,
      workspaceManager,
      onEmit: () => {},
      requestInteraction: async () => ({ approved: true }),
      getServerSettings: () => db.getServerSettings(),
    } as unknown as Parameters<typeof createConnectorTools>[0]);

    for (const name of ["gmail_send", "gcal_create_event", "linkedin_create_post", "linkedin_delete_post"]) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, `Expected connector tool ${name}`);
      assert.match(tool.description, /Turbo Mode/i);
      assert.doesNotMatch(tool.description, /Always triggers a mandatory/i);
      assert.doesNotMatch(tool.description, /Always requires explicit/i);
    }
  });

  it("U28: read_agent_recent_activity separates progress-only monitoring from private transcripts and enforces crossAgentActivityAccess policy", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-u28-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    cleanups.push(() => {
      orchestrator.dispose();
      db.close();
    });

    const coordinator = orchestrator.createAgent({
      name: "Coordinator",
      role: "Manager",
      accent: "sky",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "full-access",
    });

    const finance = orchestrator.createAgent({
      name: "FinanceBot",
      role: "Finance",
      accent: "amber",
      providerId: "openai",
      model: "gpt-4o",
      systemPrompt: "",
      permissionMode: "workspace-only",
      crossAgentActivityAccess: "progress-only",
    });
    assert.equal(finance.crossAgentActivityAccess, "progress-only");
    assert.equal(db.getAgent(finance.id)?.crossAgentActivityAccess, "progress-only");

    // Seed a private DM message, a shared memory, and a routine notepad entry on FinanceBot
    const thread = db.listThreads(finance.id)[0];
    assert.ok(thread);
    db.createMessage({
      threadId: thread.id,
      agentId: finance.id,
      role: "user",
      content: "TOP SECRET salary breakdown: $999,000 bonus",
      status: "completed",
    });
    db.createMemory({
      agentId: finance.id,
      content: "Q4 budget review completed on schedule",
      tags: ["status"],
      scope: "shared-global",
    });
    db.setSharedKv({
      namespace: `routine_agent:${finance.id}`,
      key: "last_step",
      value: "Reconciled ledger 100%",
      updatedByAgentId: finance.id,
    });

    const tools = createCollabTools({
      db,
      workspaceManager,
      onEmit: () => {},
      requestInteraction: async () => ({ approved: true }),
      getServerSettings: () => db.getServerSettings(),
    } as unknown as Parameters<typeof createCollabTools>[0]);
    const readTool = tools.find((t) => t.name === "read_agent_recent_activity");
    assert.ok(readTool);

    const execCtx = {
      agent: coordinator,
      threadId: "coord-thread",
      messageId: "coord-msg",
      signal: new AbortController().signal,
      serverSettings: db.getServerSettings(),
      emitBlock: () => {},
      addAttachment: () => {},
    };

    // 1. Target policy "progress-only": even if caller asks for mode="full" & searches private DM keyword, private DM messages/hits are omitted
    const progressQueryRes = JSON.parse(
      await readTool.execute({ targetAgent: "FinanceBot", query: "salary", mode: "full" }, execCtx),
    ) as {
      accessMode: string;
      privacyNotice?: string;
      recentMessages: unknown[];
      matchingMessageHits?: unknown[];
      routineNotepad: Array<{ key: string; value: string }>;
    };
    assert.equal(progressQueryRes.accessMode, "progress-only");
    assert.match(progressQueryRes.privacyNotice ?? "", /progress-only/i);
    assert.equal(progressQueryRes.recentMessages.length, 0);
    assert.equal(progressQueryRes.matchingMessageHits?.length ?? 0, 0);
    assert.equal(progressQueryRes.routineNotepad.length, 1);

    // Progress-only still exposes shared memories & notepad without private DM transcripts
    const progressRes = JSON.parse(
      await readTool.execute({ targetAgent: "FinanceBot", mode: "full" }, execCtx),
    ) as {
      accessMode: string;
      recentMessages: unknown[];
      memories: Array<{ content: string }>;
      routineNotepad: Array<{ key: string; value: string }>;
    };
    assert.equal(progressRes.accessMode, "progress-only");
    assert.equal(progressRes.recentMessages.length, 0);
    assert.equal(progressRes.memories.length, 1);
    assert.equal(progressRes.routineNotepad.length, 1);

    // 2. Target policy "off": blocks cross-agent reading completely
    db.updateAgent({ id: finance.id, crossAgentActivityAccess: "off" });
    await assert.rejects(
      () => readTool.execute({ targetAgent: "FinanceBot" }, execCtx),
      /cross-agent activity access disabled/i,
    );

    // 3. Target policy "full" + caller explicitly requests mode="progress-only" -> omits private transcripts
    db.updateAgent({ id: finance.id, crossAgentActivityAccess: "full" });
    const optProgressRes = JSON.parse(
      await readTool.execute({ targetAgent: "FinanceBot", mode: "progress-only" }, execCtx),
    ) as { accessMode: string; recentMessages: unknown[]; memories: unknown[] };
    assert.equal(optProgressRes.accessMode, "progress-only");
    assert.equal(optProgressRes.recentMessages.length, 0);
    assert.equal(optProgressRes.memories.length, 1);

    // 4. Target policy "full" + default mode -> returns full recent messages as before
    const fullRes = JSON.parse(await readTool.execute({ targetAgent: "FinanceBot" }, execCtx)) as {
      accessMode: string;
      recentMessages: Array<{ content: string }>;
    };
    assert.equal(fullRes.accessMode, "full");
    assert.equal(fullRes.recentMessages.length, 1);
    assert.match(fullRes.recentMessages[0]?.content ?? "", /salary breakdown/i);
  });
});
