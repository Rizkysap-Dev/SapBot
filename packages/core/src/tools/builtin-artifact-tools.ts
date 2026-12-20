import type { ArtifactKind } from "@sapbot/contracts";
import type { BuiltinTool, BuiltinToolDeps } from "./builtin-types.js";

const VALID_ARTIFACT_KINDS = new Set<ArtifactKind>([
  "markdown",
  "code",
  "html",
  "mermaid",
  "json",
  "plan",
  "diff",
]);

export function createArtifactTools(deps: BuiltinToolDeps): BuiltinTool[] {
  return [
    {
      name: "create_artifact",
      description:
        "Create a persistent side-by-side Canvas Artifact (Markdown document, implementation plan, interactive HTML preview, code file, Mermaid diagram, or JSON) visible live beside the chat with version history and inline comments.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short descriptive title for the artifact." },
          kind: {
            type: "string",
            enum: ["markdown", "code", "html", "mermaid", "json", "plan", "diff"],
            description: "Rendering format (default: markdown).",
          },
          language: {
            type: "string",
            description: "Optional language tag when kind is code (e.g. typescript, python, sql).",
          },
          content: { type: "string", description: "Full content of the artifact." },
          summary: { type: "string", description: "Optional version note (e.g. 'Initial draft')." },
          projectId: { type: "string", description: "Optional linked project ID." },
        },
        required: ["title", "content"],
      },
      execute: async (args, ctx) => {
        const title = String(args.title ?? "").trim();
        if (!title) throw new Error("title cannot be empty.");
        const rawKind = typeof args.kind === "string" ? (args.kind as ArtifactKind) : "markdown";
        const kind: ArtifactKind = VALID_ARTIFACT_KINDS.has(rawKind) ? rawKind : "markdown";
        const content = typeof args.content === "string" ? args.content : String(args.content ?? "");
        const artifact = deps.db.createArtifact({
          title,
          kind,
          language: typeof args.language === "string" && args.language.trim() ? args.language.trim() : null,
          content,
          agentId: ctx.agent.id,
          threadId: ctx.threadId ?? null,
          channelId: ctx.channelId ?? null,
          projectId:
            typeof args.projectId === "string" && args.projectId.trim() ? args.projectId.trim() : null,
          summary: typeof args.summary === "string" ? args.summary : "Initial draft",
          createdBy: ctx.agent.name,
        });
        deps.emitEvent?.({ type: "artifact.updated", artifact });
        return JSON.stringify(
          {
            id: artifact.id,
            title: artifact.title,
            kind: artifact.kind,
            version: artifact.version,
            summary: `Artifact "${artifact.title}" created as v${artifact.version} in the side-by-side Canvas panel.`,
          },
          null,
          2,
        );
      },
    },
    {
      name: "update_artifact",
      description:
        "Update an existing Canvas Artifact in place, automatically recording a new version snapshot (v2, v3, ...) with a change summary.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          artifactId: { type: "string", description: "Artifact ID to update." },
          title: { type: "string", description: "Optional updated title." },
          content: { type: "string", description: "Updated full content." },
          summary: { type: "string", description: "Short summary of what changed in this revision." },
          resolveCommentIds: {
            type: "array",
            items: { type: "string" },
            description: "Optional list of inline comment IDs addressed by this revision to mark resolved.",
          },
        },
        required: ["artifactId", "content"],
      },
      execute: async (args, ctx) => {
        const id = String(args.artifactId ?? "").trim();
        if (!id) throw new Error("artifactId is required.");
        const updated = deps.db.updateArtifact({
          id,
          title: typeof args.title === "string" && args.title.trim() ? args.title.trim() : undefined,
          content: typeof args.content === "string" ? args.content : String(args.content ?? ""),
          summary: typeof args.summary === "string" ? args.summary : undefined,
          editedBy: ctx.agent.name,
        });
        if (!updated) throw new Error(`Artifact not found: "${id}"`);

        const resolvedIds: string[] = [];
        if (Array.isArray(args.resolveCommentIds)) {
          for (const rawCid of args.resolveCommentIds) {
            const cid = String(rawCid ?? "").trim();
            if (!cid) continue;
            const resolved = deps.db.resolveArtifactComment({
              commentId: cid,
              status: "resolved",
              resolvedBy: ctx.agent.name,
            });
            if (resolved) {
              resolvedIds.push(resolved.id);
              deps.emitEvent?.({
                type: "artifact.comment.updated",
                artifactId: updated.id,
                comment: resolved,
              });
            }
          }
        }
        const refreshed = deps.db.getArtifact(updated.id) ?? updated;
        deps.emitEvent?.({ type: "artifact.updated", artifact: refreshed });
        return JSON.stringify(
          {
            id: refreshed.id,
            title: refreshed.title,
            version: refreshed.version,
            unresolvedCommentsCount: refreshed.unresolvedCommentsCount,
            resolvedCommentIds: resolvedIds,
          },
          null,
          2,
        );
      },
    },
    {
      name: "list_artifacts",
      description:
        "List persistent Canvas Artifacts for the current thread, channel, or agent (including version numbers and open inline comment counts).",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          scope: {
            type: "string",
            enum: ["thread", "agent", "all"],
            description: "Scope to list (default: thread if available, else agent).",
          },
          limit: { type: "number", description: "Max items to return (default 25)." },
        },
      },
      execute: async (args, ctx) => {
        const scope = typeof args.scope === "string" ? args.scope : ctx.threadId ? "thread" : "agent";
        const limit = typeof args.limit === "number" ? args.limit : 25;
        const artifacts = deps.db.listArtifacts(
          scope === "all"
            ? { limit }
            : scope === "thread" && ctx.threadId
              ? { threadId: ctx.threadId, limit }
              : { agentId: ctx.agent.id, limit },
        );
        return JSON.stringify(
          {
            count: artifacts.length,
            artifacts: artifacts.map((a) => ({
              id: a.id,
              title: a.title,
              kind: a.kind,
              version: a.version,
              unresolvedCommentsCount: a.unresolvedCommentsCount,
              updatedAt: a.updatedAt,
            })),
          },
          null,
          2,
        );
      },
    },
    {
      name: "read_artifact_comments",
      description:
        "Read inline review comments (quote, line range, author, body, status) left by the Owner or teammates on a Canvas Artifact.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          artifactId: { type: "string", description: "Artifact ID." },
          includeResolved: { type: "boolean", description: "Include resolved comments (default false)." },
        },
        required: ["artifactId"],
      },
      execute: async (args) => {
        const artifactId = String(args.artifactId ?? "").trim();
        if (!artifactId) throw new Error("artifactId is required.");
        const artifact = deps.db.getArtifact(artifactId);
        if (!artifact) throw new Error(`Artifact not found: "${artifactId}"`);
        const includeResolved = Boolean(args.includeResolved);
        const comments = deps.db.listArtifactComments(artifactId, includeResolved ? undefined : "open");
        return JSON.stringify(
          {
            artifactId: artifact.id,
            title: artifact.title,
            version: artifact.version,
            comments,
          },
          null,
          2,
        );
      },
    },
  ];
}
