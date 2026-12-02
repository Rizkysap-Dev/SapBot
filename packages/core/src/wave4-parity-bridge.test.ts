import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createRemoteBridgeDesktopApi,
  type RemoteBridgeTransport,
} from "../../../apps/desktop/src/shared/remote-bridge-desktop-api.js";

describe("Wave 4 Desktop-VPS parity bridge fixes", () => {
  it("routes updateRoutine to PATCH /api/routines/:id and forwards channelId in searchMemoriesFts", async () => {
    const requests: Array<{ method: string; path: string; body?: unknown }> = [];
    const transport: RemoteBridgeTransport = {
      getAppInfo: async () => ({
        name: "SapBot",
        version: "0.2.5",
        platform: "darwin",
        arch: "arm64",
        isPackaged: false,
        userDataPath: "/tmp",
        workspaceRoot: "/tmp",
        dbPath: "/tmp/sapbot.db",
      }),
      getConnectionState: async () => ({
        activeProfile: null,
        activeUrl: "https://vps.example.com",
        descriptor: null,
      }),
      request: async <T>(method: string, reqPath: string, body?: unknown): Promise<T> => {
        requests.push({ method, path: reqPath, body });
        if (method === "PATCH" && reqPath === "/api/routines/rt-1") {
          return {
            routine: {
              id: "rt-1",
              agentId: "ag-1",
              name: "Daily Summary",
              prompt: "Summarize updates",
              intervalMinutes: 60,
              cronExpression: "0 9 * * *",
              enabled: true,
              nextRunAt: "2026-12-03T09:00:00Z",
              lastRunAt: null,
              lastStatus: null,
              lastError: null,
              createdAt: "2026-12-01T00:00:00Z",
            },
          } as T;
        }
        if (method === "GET" && reqPath.startsWith("/api/agents/ag-1/memories/search")) {
          return { memories: [] } as T;
        }
        return {} as T;
      },
      uploadLocalAttachments: async () => [],
      exportBundleFile: async () => ({ ok: false, filePath: null }),
      importBundleFile: async () => null,
      onStreamEvent: () => () => {},
    };

    const api = createRemoteBridgeDesktopApi(transport);

    const updated = await api.updateRoutine({
      id: "rt-1",
      name: "Daily Summary",
      cronExpression: "0 9 * * *",
    });
    assert.equal(updated.id, "rt-1");
    assert.equal(updated.name, "Daily Summary");
    assert.deepEqual(requests[0], {
      method: "PATCH",
      path: "/api/routines/rt-1",
      body: { name: "Daily Summary", cronExpression: "0 9 * * *" },
    });

    await api.searchMemoriesFts("ag-1", "budget", { limit: 15, channelId: "ch-99" });
    assert.equal(requests[1]?.path, "/api/agents/ag-1/memories/search?q=budget&limit=15&channelId=ch-99");
  });
});
