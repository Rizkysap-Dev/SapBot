import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import type { Message, ToolCallRecord } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";

export interface WorkProofOutput {
  id: string;
  kind: "file" | "artifact";
  label: string;
  version: number;
  sha256: string;
  location: string;
  verifiedAt: string;
}

export interface WorkProofUncheckedItem {
  kind: "interrupted_tool" | "failed_tool" | "stale_file" | "unverified_claim";
  label: string;
  reason: string;
}

export interface WorkProofRecord {
  requestId: string;
  agentId: string;
  threadId: string;
  messageId: string;
  status: "verified" | "partial" | "unverified";
  sourcesUsed: string[];
  lastCompletedStep: string | null;
  verifiedOutputs: WorkProofOutput[];
  uncheckedItems: WorkProofUncheckedItem[];
  summaryLineEn: string;
  summaryLineId: string;
  createdAt: string;
}

export interface BuildWorkProofInput {
  requestId: string;
  message: Pick<Message, "id" | "agentId" | "threadId" | "status" | "toolCalls" | "createdAt">;
  db?: SapBotDatabase;
  sourcesUsed?: readonly string[];
  /** Timestamp (ms) when the request started; files unmodified since before this are flagged stale. */
  startedAtMs?: number;
  /** Optional explicit list of unverified checks/claims surfaced to the owner. */
  uncheckedNotes?: readonly string[];
}

function sha256Buffer(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 16);
}

function parseJsonObject(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isFileMutatingTool(name: string): boolean {
  return name === "write_file" || name === "edit_file" || name === "patch_file" || name === "save_file";
}

function isArtifactMutatingTool(name: string): boolean {
  return name === "create_artifact" || name === "update_artifact";
}

/**
 * Builds a compact, verified cross-device proof of work from host metadata
 * and confirmed tool outputs without copying file contents into logs.
 */
export function buildWorkProof(input: BuildWorkProofInput): WorkProofRecord {
  const { message, db } = input;
  const now = new Date().toISOString();
  const sources = new Set<string>((input.sourcesUsed ?? []).map((s) => s.trim()).filter((s) => s.length > 0));
  const verifiedByKey = new Map<string, WorkProofOutput>();
  const uncheckedItems: WorkProofUncheckedItem[] = [];
  let lastCompletedStep: string | null = null;

  for (const tc of message.toolCalls as readonly ToolCallRecord[]) {
    const args = parseJsonObject(tc.input);
    const outputObj = parseJsonObject(tc.output);

    if (
      tc.status === "completed" &&
      (tc.name === "read_file" || tc.name === "knowledge_search" || tc.name === "web_fetch")
    ) {
      const src =
        (typeof args?.path === "string" && args.path) ||
        (typeof args?.filePath === "string" && args.filePath) ||
        (typeof args?.url === "string" && args.url) ||
        (typeof args?.query === "string" && `query:${args.query}`);
      if (src) sources.add(src);
      lastCompletedStep = tc.name;
      continue;
    }

    if (tc.status === "running") {
      uncheckedItems.push({
        kind: "interrupted_tool",
        label: tc.name,
        reason: "Operation did not finish before interruption; output is unconfirmed.",
      });
      continue;
    }

    if (tc.status === "error") {
      uncheckedItems.push({
        kind: "failed_tool",
        label: tc.name,
        reason: "Operation failed; verify workspace before relying on prior files.",
      });
      continue;
    }

    lastCompletedStep = tc.name;

    // 1. Confirmed artifact creation/update
    if (isArtifactMutatingTool(tc.name)) {
      const artifactId =
        (typeof outputObj?.id === "string" && outputObj.id) ||
        (typeof outputObj?.artifactId === "string" && outputObj.artifactId) ||
        (typeof args?.id === "string" && args.id) ||
        null;
      const art = artifactId && db ? db.getArtifact(artifactId) : null;
      if (art) {
        const key = `artifact:${art.id}:v${art.version}`;
        verifiedByKey.set(key, {
          id: art.id,
          kind: "artifact",
          label: art.title,
          version: art.version,
          sha256: sha256Buffer(art.content),
          location: `artifact://${art.id}?v=${art.version}`,
          verifiedAt: now,
        });
      } else if (artifactId && typeof outputObj?.version === "number") {
        const key = `artifact:${artifactId}:v${outputObj.version}`;
        verifiedByKey.set(key, {
          id: artifactId,
          kind: "artifact",
          label:
            (typeof outputObj.title === "string" && outputObj.title) ||
            (typeof args?.title === "string" && args.title) ||
            artifactId,
          version: outputObj.version,
          sha256: sha256Buffer(`${artifactId}:${outputObj.version}`),
          location: `artifact://${artifactId}?v=${outputObj.version}`,
          verifiedAt: now,
        });
      } else {
        uncheckedItems.push({
          kind: "unverified_claim",
          label: tc.name,
          reason: "Artifact tool completed without a verifiable artifact ID or version.",
        });
      }
      continue;
    }

    // 2. Confirmed file write/edit
    if (isFileMutatingTool(tc.name)) {
      const filePath =
        (typeof outputObj?.path === "string" && outputObj.path) ||
        (typeof args?.path === "string" && args.path) ||
        (typeof args?.filePath === "string" && args.filePath) ||
        null;
      if (!filePath || !existsSync(filePath)) {
        uncheckedItems.push({
          kind: "stale_file",
          label: filePath ?? tc.name,
          reason: "Target file does not exist on disk.",
        });
        continue;
      }
      const stat = statSync(filePath);
      if (typeof input.startedAtMs === "number" && stat.mtimeMs + 5 < input.startedAtMs) {
        uncheckedItems.push({
          kind: "stale_file",
          label: filePath,
          reason: "File on disk predates this request and was not confirmed updated.",
        });
        continue;
      }
      const bytes = readFileSync(filePath);
      const hash = sha256Buffer(bytes);
      const existing = verifiedByKey.get(`file:${filePath}`);
      const nextVersion = existing ? existing.version + 1 : 1;
      verifiedByKey.set(`file:${filePath}`, {
        id: `file:${hash}`,
        kind: "file",
        label: filePath.split(/[\\/]/).pop() ?? filePath,
        version: nextVersion,
        sha256: hash,
        location: filePath,
        verifiedAt: now,
      });
    }
  }

  for (const note of input.uncheckedNotes ?? []) {
    const clean = note.trim();
    if (!clean) continue;
    uncheckedItems.push({
      kind: "unverified_claim",
      label: "Review note",
      reason: clean,
    });
  }

  const verifiedOutputs = Array.from(verifiedByKey.values());
  const status: WorkProofRecord["status"] =
    message.status === "completed" && verifiedOutputs.length > 0 && uncheckedItems.length === 0
      ? "verified"
      : verifiedOutputs.length > 0 || lastCompletedStep !== null
        ? "partial"
        : "unverified";

  const { en, id } = formatWorkProofSummaryLine(verifiedOutputs, uncheckedItems, status);

  return {
    requestId: input.requestId,
    agentId: message.agentId,
    threadId: message.threadId,
    messageId: message.id,
    status,
    sourcesUsed: Array.from(sources),
    lastCompletedStep,
    verifiedOutputs,
    uncheckedItems,
    summaryLineEn: en,
    summaryLineId: id,
    createdAt: now,
  };
}

export function formatWorkProofSummaryLine(
  verifiedOutputs: readonly WorkProofOutput[],
  uncheckedItems: readonly WorkProofUncheckedItem[],
  status: WorkProofRecord["status"],
): { en: string; id: string } {
  const first = verifiedOutputs[0];
  const outputEn = first
    ? verifiedOutputs.length === 1
      ? `Saved "${first.label}" (v${first.version}).`
      : `Saved ${verifiedOutputs.length} verified outputs (latest: "${first.label}" v${first.version}).`
    : status === "unverified"
      ? "No verified outputs saved."
      : "Completed steps without saved file outputs.";
  const outputId = first
    ? verifiedOutputs.length === 1
      ? `"${first.label}" (v${first.version}) tersimpan.`
      : `${verifiedOutputs.length} keluaran terverifikasi tersimpan (terbaru: "${first.label}" v${first.version}).`
    : status === "unverified"
      ? "Belum ada keluaran terverifikasi yang tersimpan."
      : "Langkah selesai tanpa berkas keluaran baru.";

  if (uncheckedItems.length === 0) {
    return { en: outputEn, id: outputId };
  }
  return {
    en: `${outputEn} ${uncheckedItems.length} item(s) still unchecked.`,
    id: `${outputId} ${uncheckedItems.length} bagian belum terverifikasi.`,
  };
}
