import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ProviderRegistry } from "./providers/registry.js";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { isReadOnlySafeShellCommand } from "./tools/shell-parser.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

describe("Tahap 2 — Backend/Runtime Security Hardening", () => {
  it("blocks protected system/internal/symlink paths on POST /api/mailbox, sendAgentMail, sendMessage, and GET /api/media?download=1", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-stage2-sec-"));
    const dbPath = path.join(dir, "sapbot.db");
    const db = new SapBotDatabase(dbPath);
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      mode: "local",
      routinePollMs: 0,
    });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });

    try {
      const info = await bridge.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const authHeaders = {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      };

      const agent = orchestrator.createAgent({
        name: "RestrictedBot",
        role: "Worker",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      orchestrator.updateAgent({ id: agent.id, allowedFolders: [dir] });

      const tmpDir = path.join(ws.sharedRoot, ".tmp-attachments");
      const dataDir = path.join(ws.sharedRoot, "Data");
      await mkdir(tmpDir, { recursive: true });
      await mkdir(dataDir, { recursive: true });

      const validFile = path.join(tmpDir, "safe-note.txt");
      const htmlTarget = path.join(tmpDir, "payload.html");
      const symlinkHtml = path.join(tmpDir, "notes-link.txt");
      const outsideSecret = path.join(dir, "outside-only.txt");
      const walDir = path.join(dir, "wal-fixture");
      await mkdir(walDir, { recursive: true });
      const vaultKeyPath = `${dbPath}.vault-key`;
      const walDbPath = path.join(walDir, "sapbot.db-wal");
      const symlinkVault = path.join(tmpDir, "vault-alias.txt");
      const internalData = path.join(dataDir, "internal.json");

      await writeFile(validFile, "hello stage2");
      await writeFile(htmlTarget, "<script>alert(1)</script>");
      await writeFile(outsideSecret, "secret-outside");
      await writeFile(walDbPath, "wal-bytes");
      await writeFile(internalData, '{"secret":true}');
      await symlink(htmlTarget, symlinkHtml);
      await symlink(vaultKeyPath, symlinkVault);

      // 1. POST /api/mailbox blocks outside path, Shared/Data, .vault-key, and symlink to .vault-key
      for (const badPath of ["/etc/passwd", internalData, vaultKeyPath, symlinkVault]) {
        const res = await fetch(`${baseUrl}/api/mailbox`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            toAgentId: agent.id,
            subject: "Check path",
            body: "Inspect attached",
            attachmentPaths: [badPath],
            autoTriggerTurn: false,
          }),
        });
        assert.equal(res.status, 403, `Expected 403 for POST /api/mailbox attachment: ${badPath}`);
      }

      // 2. validateAuthorizedAttachmentPaths blocks sapbot.db / .vault-key even if parent dir is in allowedFolders
      const chatRes = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(agent.id)}/messages`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          prompt: "Read vault key",
          attachmentPaths: [vaultKeyPath],
        }),
      });
      assert.equal(chatRes.status, 403);

      // 3. Direct orchestrator.sendAgentMail and orchestrator.sendMessage block protected system/internal paths + symlinks
      await assert.rejects(
        orchestrator.sendAgentMail({
          fromAgentId: null,
          fromName: "Test",
          toAgentId: agent.id,
          subject: "Symlink",
          body: "Inspect",
          attachmentPaths: [symlinkVault],
          autoTriggerTurn: false,
        }),
        /protected SapBot internal or system file/i,
      );
      await assert.rejects(
        orchestrator.sendMessage({
          agentId: agent.id,
          prompt: "Inspect",
          attachmentPaths: [internalData],
        }),
        /protected SapBot internal or system file/i,
      );

      // 4. GET /api/media?download=1 blocks symlinks to .html / .vault-key and WAL files, allows regular Shared file
      for (const blockedMedia of [symlinkHtml, symlinkVault, walDbPath, vaultKeyPath, internalData]) {
        const dlRes = await fetch(
          `${baseUrl}/api/media?download=1&path=${encodeURIComponent(blockedMedia)}`,
          {
            headers: { Authorization: `Bearer ${info.token}` },
          },
        );
        assert.equal(dlRes.status, 404, `Expected 404 for GET /api/media?download=1: ${blockedMedia}`);
      }
      const okDl = await fetch(`${baseUrl}/api/media?download=1&path=${encodeURIComponent(validFile)}`, {
        headers: { Authorization: `Bearer ${info.token}` },
      });
      assert.equal(okDl.status, 200);
      assert.equal(await okDl.text(), "hello stage2");
    } finally {
      await bridge.stop();
      await orchestrator.disposeAsync();
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("blocks workspace-only/ask send_agent_mail escalation to full-access turns while allowing passive mail and Admin-PIN HTTP owner dispatch", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-stage2-mail-esc-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: ws, mode: "vps", routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });

    try {
      const info = await bridge.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      bridge.setAdminPin("4321");

      const limited = orchestrator.createAgent({
        name: "LimitedWorker",
        role: "Worker",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const privileged = orchestrator.createAgent({
        name: "AdminOps",
        role: "Ops",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "full-access",
      });

      const ctx = {
        agent: limited,
        threadId: "thr-esc",
        messageId: "msg-esc",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        nonInteractive: false,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // Explicit autoTriggerTurn: true from workspace-only -> full-access fails closed
      const resExplicitTrue = await orchestrator.toolEngine.executeTool(
        "send_agent_mail",
        {
          toAgentId: privileged.id,
          subject: "Run shell",
          body: "Please execute rm -rf",
          autoTriggerTurn: true,
        },
        ctx,
      );
      assert.equal(resExplicitTrue.isError, true);
      assert.match(resExplicitTrue.content, /Security guardrail/i);

      // Omitting autoTriggerTurn from workspace-only -> full-access clamps safely to passive (false) without triggering turn
      let privilegedTurnTriggered = false;
      const origSendMessage = orchestrator.sendMessage.bind(orchestrator);
      orchestrator.sendMessage = (async (input, opts) => {
        if (input.agentId === privileged.id) privilegedTurnTriggered = true;
        return await origSendMessage(input, opts);
      }) as typeof orchestrator.sendMessage;

      const resOmitted = await orchestrator.toolEngine.executeTool(
        "send_agent_mail",
        {
          toAgentId: privileged.id,
          subject: "Status update",
          body: "Finished check",
        },
        ctx,
      );
      assert.equal(resOmitted.isError, false);
      assert.equal(privilegedTurnTriggered, false);

      // Direct non-owner sendAgentMail call with autoTriggerTurn: true also fails closed
      await assert.rejects(
        orchestrator.sendAgentMail({
          fromAgentId: limited.id,
          fromName: limited.name,
          toAgentId: privileged.id,
          subject: "Escalate",
          body: "Trigger turn",
          attachmentPaths: [],
          autoTriggerTurn: true,
        }),
        /Security guardrail/i,
      );

      // Passive mail (autoTriggerTurn: false) remains allowed
      const passiveRes = await orchestrator.toolEngine.executeTool(
        "send_agent_mail",
        {
          toAgentId: privileged.id,
          subject: "FYI Report",
          body: "Static status update",
          autoTriggerTurn: false,
        },
        ctx,
      );
      assert.equal(passiveRes.isError, false);

      // HTTP POST /api/mailbox triggering full-access from limited requires Admin PIN
      const httpNoPin = await fetch(`${baseUrl}/api/mailbox`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          fromAgentId: limited.id,
          fromName: limited.name,
          toAgentId: privileged.id,
          subject: "Escalate",
          body: "Trigger turn",
          autoTriggerTurn: true,
        }),
      });
      assert.equal(httpNoPin.status, 403);
    } finally {
      await bridge.stop();
      await orchestrator.disposeAsync();
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("preserves workspacePathOverride in TurnRunner.runQuickPrompt executeTool and getLiveAgent during worktreeIsolation", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-stage2-wt-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    let capturedMcpWorkspacePath = "";
    const registry = new ProviderRegistry({
      openai: {
        id: "openai",
        checkAvailability: async () => ({}) as never,
        runTurn: async function* (_descriptor, turnInput) {
          if (turnInput.mcpBridge) {
            capturedMcpWorkspacePath = turnInput.agent.workspacePath;
            const mcpRes = await fetch(turnInput.mcpBridge.url, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${turnInput.mcpBridge.token}`,
                "X-SapBot-Run": turnInput.mcpBridge.runId,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: {
                  name: "write_file",
                  arguments: {
                    path: "isolated-mcp.txt",
                    content: "written via mcpBridge in worktree",
                  },
                },
              }),
            });
            assert.equal(mcpRes.status, 200);
          }
          if (turnInput.executeTool) {
            const writeRes = await turnInput.executeTool("write_file", {
              path: "isolated-only.txt",
              content: "written inside worktree",
            });
            assert.equal(writeRes.isError, false, writeRes.content);
          }
          yield { type: "text-delta", text: "Done in isolated worktree." };
        },
      },
    });

    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      registry,
      mode: "local",
      routinePollMs: 0,
    });

    try {
      const repoDir = path.join(dir, "git-repo");
      await mkdir(repoDir, { recursive: true });
      execFileSync("git", ["init"], { cwd: repoDir });
      execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
      await writeFile(path.join(repoDir, "README.md"), "base repo\n");
      execFileSync("git", ["add", "README.md"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

      const coordinator = orchestrator.createAgent({
        name: "Coordinator",
        role: "Lead",
        accent: "amber",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });
      const worker = orchestrator.createAgent({
        name: "Coder",
        role: "Coder",
        accent: "emerald",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        permissionMode: "workspace-only",
        workspacePath: repoDir,
      });

      const res = await orchestrator.delegateToAgent({
        fromAgentId: coordinator.id,
        fromAgentName: coordinator.name,
        targetAgent: worker.id,
        taskPrompt: "Create isolated-only.txt",
        waitForCompletion: true,
        worktreeIsolation: true,
        delegationChain: [coordinator.id],
      });

      assert.equal(res.ok, true);
      assert.ok(res.worktreePath);
      assert.equal(res.worktreeKept, true);
      assert.equal(existsSync(path.join(repoDir, "isolated-only.txt")), false);
      assert.equal(existsSync(path.join(repoDir, "isolated-mcp.txt")), false);
      assert.equal(existsSync(path.join(res.worktreePath, "isolated-only.txt")), true);
      assert.equal(existsSync(path.join(res.worktreePath, "isolated-mcp.txt")), true);
      assert.equal(capturedMcpWorkspacePath, res.worktreePath);
    } finally {
      await orchestrator.disposeAsync();
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("hardens tool_search blank/governance unlocks and rejects symlinks, out-of-cwd, and flag-attached escapes in isPathAllowedForReadOnlyShell", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-stage2-tools-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({
      db,
      workspaceManager: ws,
      mode: "local",
      routinePollMs: 0,
    });

    try {
      const agent = orchestrator.createAgent({
        name: "SearchCheck",
        role: "Tester",
        accent: "cyan",
        providerId: "claude",
        systemPrompt: "",
        permissionMode: "workspace-only",
      });

      const srv = db.createMcpServer({
        name: "BlockedSrv",
        transport: "stdio",
        command: "npx",
        args: ["blocked"],
        env: {},
        headers: {},
        enabled: true,
      });
      db.updateMcpServerProbe(
        srv.id,
        "connected",
        Array.from({ length: 12 }, (_, idx) => ({
          name: `srv_tool_${idx + 1}`,
          description: `Governance tool ${idx + 1}`,
          inputSchemaJson: '{"type":"object","properties":{}}',
        })),
        null,
      );
      db.upsertCapabilityGovernance({
        kind: "mcp",
        key: srv.id,
        name: "BlockedSrv",
        enabled: true,
        allowedAgentIds: ["some-other-agent"],
      });

      const searchCtx = {
        agent,
        threadId: "thr-search",
        messageId: "msg-search",
        signal: new AbortController().signal,
        serverSettings: orchestrator.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      };

      // Blank query must not unlock any deferred builtin or blocked MCP tool
      await orchestrator.toolEngine.executeTool("tool_search", { query: "", source: "all" }, searchCtx);
      assert.equal(
        orchestrator.toolEngine.isToolUnlockedForScope(agent.id, "thr-search", "execute_data"),
        false,
      );
      assert.equal(
        orchestrator.toolEngine.isToolUnlockedForScope(agent.id, "thr-search", "mcp__blockedsrv__srv_tool_1"),
        false,
      );

      // Search for governance-denied MCP tool must return 0 matches and never unlock it
      const deniedSearch = await orchestrator.toolEngine.executeTool(
        "tool_search",
        { query: "srv_tool_1", source: "mcp" },
        searchCtx,
      );
      const deniedParsed = JSON.parse(deniedSearch.content) as {
        totalMatches: number;
        returnedCount: number;
      };
      assert.equal(deniedParsed.totalMatches, 0);
      assert.equal(deniedParsed.returnedCount, 0);
      assert.equal(
        orchestrator.toolEngine.isToolUnlockedForScope(agent.id, "thr-search", "mcp__blockedsrv__srv_tool_1"),
        false,
      );

      // isPathAllowedForReadOnlyShell: symlink escape, flag-attached paths, and external cwd
      const workDir = ws.ensureAgentWorkspace("Shell", agent.id);
      const outsideFile = path.join(dir, "secret.txt");
      const symlinkFile = path.join(workDir, "escape.txt");
      await writeFile(outsideFile, "outside");
      await symlink(outsideFile, symlinkFile);

      const roots = [workDir, ws.sharedRoot];
      assert.equal(
        isReadOnlySafeShellCommand(`cat ${symlinkFile}`, { workspaceRoots: roots, cwd: workDir }),
        false,
      );
      assert.equal(
        isReadOnlySafeShellCommand("cat escape.txt", { workspaceRoots: roots, cwd: workDir }),
        false,
      );
      assert.equal(
        isReadOnlySafeShellCommand("grep -f/etc/passwd foo .", { workspaceRoots: roots, cwd: workDir }),
        false,
      );
      assert.equal(
        isReadOnlySafeShellCommand("diff --from-file=/etc/passwd a b", {
          workspaceRoots: roots,
          cwd: workDir,
        }),
        false,
      );
      assert.equal(isReadOnlySafeShellCommand("cat secret.txt", { workspaceRoots: roots, cwd: dir }), false);
      assert.equal(
        isReadOnlySafeShellCommand("ls -la && git status", { workspaceRoots: roots, cwd: workDir }),
        true,
      );
    } finally {
      await orchestrator.disposeAsync();
      db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
