import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { IPC_CHANNELS } from "@sapbot/contracts/ipc";
import { WEB_DASHBOARD_JS } from "@sapbot/core";
import { createRemoteBridgeDesktopApi } from "../shared/remote-bridge-desktop-api.js";

describe("Delta Brief & Memory Correction Impact UI wiring (Desktop, Web Console, Mobile)", () => {
  it("wires Desktop IPC channels and remote bridge API calls for Delta Brief and Memory Correction Impact", async () => {
    assert.equal(IPC_CHANNELS.memoriesPreviewCorrectionImpact, "sapbot:memories:preview-correction-impact");
    assert.equal(
      IPC_CHANNELS.memoriesApplyCorrectionWithScope,
      "sapbot:memories:apply-correction-with-scope",
    );

    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = createRemoteBridgeDesktopApi({
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.9.2",
        platform: "darwin",
        arch: "arm64",
        userDataPath: "/tmp/sapbot",
        dbPath: "/tmp/sapbot/sapbot.db",
        workspaceRoot: "/tmp/sapbot/workspaces",
        bridgePort: 4910,
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "http://127.0.0.1:4910",
        descriptor: null,
      }),
      request: async <T = unknown>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        calls.push({ method, path: reqPath, body });
        if (reqPath === "/api/memories/correction-preview") {
          return {
            preview: {
              hasImpact: true,
              subject: "release day",
              proposedValue: "Thursday",
              targetScope: "private",
              targetChannelId: null,
              targetThreadId: "th-1",
              affectedMemories: [],
              readerAgentIds: ["ag-1"],
              potentiallyAffectedRoutines: [],
              recommendedModes: ["project-only", "global-preference", "one-time"],
            },
          } as T;
        }
        if (reqPath === "/api/memories/correction-apply") {
          return {
            result: {
              mode: "project-only",
              applied: true,
              createdMemory: null,
              supersededMemoryIds: ["mem-1", "mem-2"],
            },
          } as T;
        }
        if (reqPath === "/api/briefs/config") {
          return {
            config: {
              enabled: true,
              hour: 8,
              minute: 0,
              eveningEnabled: false,
              eveningHour: 18,
              eveningMinute: 0,
              timezone: "local",
              language: "id",
              briefMode: "delta",
              requireDailyProof: true,
              includePendingApprovals: true,
              includeKanbanSummary: true,
              includeUsageSpend: true,
              includeAgentStatus: true,
              includeRoutinesHealth: true,
              includeMeetings: true,
              deliverToInbox: true,
              deliverToBridgeIds: [],
              chiefAgentId: null,
              lastScheduledDateKey: null,
              lastEveningDateKey: null,
            },
          } as T;
        }
        return {
          brief: {
            id: "brief-1",
            kind: "manual",
            dateKey: "2026-12-27",
            title: "SapBot Delta Brief — 2026-12-27",
            summary: "1 change",
            markdown: "# Delta",
            sections: [],
            stats: {
              pendingApprovals: 0,
              openIssues: 1,
              inProgressIssues: 0,
              blockedIssues: 0,
              spend24hUsd: 0,
              spend30dUsd: 0,
              activeAgents: 0,
              errorAgents: 0,
              enabledRoutines: 0,
              recentMeetings: 0,
            },
            deliveredInbox: false,
            deliveredBridges: [],
            createdAt: "2026-12-27T08:00:00Z",
          },
        } as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    });

    const preview = await api.previewMemoryCorrectionImpact({
      agentId: "ag-1",
      newContent: "Release day is Thursday",
      scope: "private",
      threadId: "th-1",
    });
    assert.equal(preview.hasImpact, true);

    const applied = await api.applyMemoryCorrectionWithScope({
      agentId: "ag-1",
      newContent: "Release day is Thursday",
      mode: "project-only",
      scope: "private",
      threadId: "th-1",
    });
    assert.equal(applied.supersededMemoryIds.length, 2);

    const cfg = await api.updateDailyBriefConfig({ briefMode: "delta", requireDailyProof: true });
    assert.equal(cfg.briefMode, "delta");
    assert.equal(cfg.requireDailyProof, true);

    const brief = await api.generateDailyBrief({ kind: "manual", deliver: false, mode: "delta" });
    assert.ok(brief.title.includes("Delta Brief"));

    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.path}`),
      [
        "POST /api/memories/correction-preview",
        "POST /api/memories/correction-apply",
        "PUT /api/briefs/config",
        "POST /api/briefs/generate",
      ],
    );
  });

  it("exposes Delta Brief and Memory Correction Impact controls in Desktop UI and CSP-safe Web Console", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../../../..");
    const briefPanel = readFileSync(
      path.join(repoRoot, "apps/desktop/src/renderer/src/components/DailyBriefPanel.tsx"),
      "utf8",
    );
    const memoriesPage = readFileSync(
      path.join(repoRoot, "apps/desktop/src/renderer/src/components/inspector/MemoriesSubPage.tsx"),
      "utf8",
    );

    assert.ok(briefPanel.includes("briefMode"));
    assert.ok(briefPanel.includes("requireDailyProof"));
    assert.ok(memoriesPage.includes("previewMemoryCorrectionImpact"));
    assert.ok(memoriesPage.includes("applyMemoryCorrectionWithScope"));

    // Web Console includes Delta Brief mode & Memory Correction drawer without innerHTML sinks
    assert.ok(WEB_DASHBOARD_JS.includes("Delta (Changes Only)"));
    assert.ok(WEB_DASHBOARD_JS.includes("/api/memories/correction-preview"));
    assert.ok(WEB_DASHBOARD_JS.includes("/api/memories/correction-apply"));
    assert.equal(WEB_DASHBOARD_JS.includes(".innerHTML"), false);
  });
});
