import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULT_SERVER_SETTINGS, type WsServerEvent } from "@sapbot/contracts";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { SapBotDatabase } from "./storage/database.js";
import { createArtifactTools } from "./tools/builtin-artifact-tools.js";
import type { BuiltinToolDeps, ToolExecutionContext } from "./tools/builtin-types.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Wave 17A — Persistent Artifacts / Canvas Panel, Versioning & Inline Comments", () => {
  it("supports full artifact lifecycle, forward-only version restore, and inline comment tracking in SQLite v35", () => {
    const dir = makeTempDir("sapbot-wave17a-store-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Architect",
        role: "Lead",
        accent: "violet",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: dir,
        permissionMode: "turbo",
      });

      const created = db.createArtifact({
        title: "Launch Spec",
        kind: "markdown",
        content: "# Launch Spec\nLine 2\nLine 3",
        agentId: agent.id,
        threadId: defaultThread.id,
        summary: "Initial draft",
        createdBy: agent.name,
      });
      assert.equal(created.version, 1);
      assert.equal(created.unresolvedCommentsCount, 0);

      const updated = db.updateArtifact({
        id: created.id,
        content: "# Launch Spec v2\nUpdated timeline",
        summary: "Added timeline",
        editedBy: "Owner",
      });
      assert.ok(updated);
      assert.equal(updated.version, 2);

      // Add Google Docs-style inline comment
      const comment = db.addArtifactComment({
        artifactId: created.id,
        version: 2,
        quote: "Updated timeline",
        lineStart: 2,
        lineEnd: 2,
        author: "Owner",
        body: "Please include exact dates.",
      });
      assert.equal(comment.status, "open");
      assert.equal(db.getArtifact(created.id)?.unresolvedCommentsCount, 1);

      // Resolve inline comment
      const resolved = db.resolveArtifactComment({
        commentId: comment.id,
        status: "resolved",
        resolvedBy: agent.name,
      });
      assert.equal(resolved?.status, "resolved");
      assert.equal(db.getArtifact(created.id)?.unresolvedCommentsCount, 0);

      // Non-destructive restore of v1 creates v3 with v1 content
      const restored = db.restoreArtifactVersion({
        artifactId: created.id,
        version: 1,
        restoredBy: "Owner",
      });
      assert.ok(restored);
      assert.equal(restored.version, 3);
      assert.equal(restored.content, "# Launch Spec\nLine 2\nLine 3");

      const versions = db.listArtifactVersions(created.id);
      assert.equal(versions.length, 3);
      assert.equal(versions[0]?.version, 3);
      assert.equal(versions[0]?.summary, "Restored from v1");
    } finally {
      db.close();
    }
  });

  it("exposes create_artifact, list_artifacts, read_artifact_comments, and update_artifact with comment resolution", async () => {
    const dir = makeTempDir("sapbot-wave17a-tools-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));
    const emitted: WsServerEvent[] = [];

    try {
      const { agent, defaultThread } = db.createAgent({
        name: "Copywriter",
        role: "Writer",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "",
        workspacePath: workspaces.ensureAgentWorkspace("copywriter", "cw-1"),
        permissionMode: "turbo",
      });

      const tools = createArtifactTools({
        db,
        workspaceManager: workspaces,
        emitEvent: (ev: WsServerEvent) => emitted.push(ev),
      } as unknown as BuiltinToolDeps);
      const byName = new Map(tools.map((t) => [t.name, t]));
      const ctx: ToolExecutionContext = {
        agent,
        threadId: defaultThread.id,
        messageId: "msg-1",
        signal: new AbortController().signal,
        serverSettings: DEFAULT_SERVER_SETTINGS,
        emitBlock: () => {},
        addAttachment: () => {},
      };

      const createTool = byName.get("create_artifact");
      const listTool = byName.get("list_artifacts");
      const readCommentsTool = byName.get("read_artifact_comments");
      const updateTool = byName.get("update_artifact");
      assert.ok(createTool && listTool && readCommentsTool && updateTool);

      const createdRes = JSON.parse(
        await createTool.execute(
          {
            title: "Affiliate Script",
            kind: "markdown",
            content: "Hook: Stop wasting space.",
          },
          ctx,
        ),
      ) as { id: string; version: number };
      assert.equal(createdRes.version, 1);
      assert.ok(emitted.some((e) => e.type === "artifact.updated" && e.artifact.id === createdRes.id));

      // Owner leaves an inline comment
      const comment = db.addArtifactComment({
        artifactId: createdRes.id,
        quote: "Stop wasting space.",
        author: "Owner",
        body: "Make the hook punchier for TikTok.",
      });

      const listed = JSON.parse(await listTool.execute({}, ctx)) as {
        count: number;
        artifacts: Array<{ id: string; unresolvedCommentsCount: number }>;
      };
      assert.equal(listed.count, 1);
      assert.equal(listed.artifacts[0]?.unresolvedCommentsCount, 1);

      const readComments = JSON.parse(await readCommentsTool.execute({ artifactId: createdRes.id }, ctx)) as {
        comments: Array<{ id: string; body: string }>;
      };
      assert.equal(readComments.comments.length, 1);
      assert.equal(readComments.comments[0]?.id, comment.id);

      const updatedRes = JSON.parse(
        await updateTool.execute(
          {
            artifactId: createdRes.id,
            content: "Hook: Your kitchen counter is 3 seconds away from looking like a studio.",
            summary: "Addressed Owner TikTok hook comment",
            resolveCommentIds: [comment.id],
          },
          ctx,
        ),
      ) as { version: number; unresolvedCommentsCount: number; resolvedCommentIds: string[] };
      assert.equal(updatedRes.version, 2);
      assert.equal(updatedRes.unresolvedCommentsCount, 0);
      assert.deepEqual(updatedRes.resolvedCommentIds, [comment.id]);
    } finally {
      db.close();
    }
  });

  it("serves full /api/artifacts HTTP routes including versioning, restore, and inline comments", async () => {
    const dir = makeTempDir("sapbot-wave17a-http-");
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaces = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager: workspaces, routinePollMs: 0 });
    const server = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });

    try {
      const info = await server.start();
      const baseUrl = `http://127.0.0.1:${info.port}`;
      const headers = {
        Authorization: `Bearer ${info.token}`,
        "Content-Type": "application/json",
      };

      const createRes = await fetch(`${baseUrl}/api/artifacts`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          title: "Interactive Mockup",
          kind: "html",
          content: "<h1>Hello v1</h1>",
        }),
      });
      assert.equal(createRes.status, 201);
      const { artifact } = (await createRes.json()) as { artifact: { id: string; version: number } };
      assert.equal(artifact.version, 1);

      const patchRes = await fetch(`${baseUrl}/api/artifacts/${artifact.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ content: "<h1>Hello v2</h1>", summary: "v2 tweak" }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as { artifact: { version: number } };
      assert.equal(patched.artifact.version, 2);

      const commentRes = await fetch(`${baseUrl}/api/artifacts/${artifact.id}/comments`, {
        method: "POST",
        headers,
        body: JSON.stringify({ quote: "Hello v2", body: "Change heading color" }),
      });
      assert.equal(commentRes.status, 201);
      const { comment } = (await commentRes.json()) as { comment: { id: string } };

      const resolveRes = await fetch(`${baseUrl}/api/artifacts/${artifact.id}/comments/${comment.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ status: "resolved" }),
      });
      assert.equal(resolveRes.status, 200);

      const restoreRes = await fetch(`${baseUrl}/api/artifacts/${artifact.id}/versions/1/restore`, {
        method: "POST",
        headers,
        body: JSON.stringify({ restoredBy: "Owner" }),
      });
      assert.equal(restoreRes.status, 200);
      const restored = (await restoreRes.json()) as { artifact: { version: number; content: string } };
      assert.equal(restored.artifact.version, 3);
      assert.equal(restored.artifact.content, "<h1>Hello v1</h1>");

      const delRes = await fetch(`${baseUrl}/api/artifacts/${artifact.id}`, {
        method: "DELETE",
        headers,
      });
      assert.equal(delRes.status, 200);
    } finally {
      await server.stop();
      await orchestrator.dispose();
      db.close();
    }
  });
});
