import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRemoteBridgeDesktopApi } from "../shared/remote-bridge-desktop-api.js";

function createApi(handler: (path: string) => unknown) {
  return createRemoteBridgeDesktopApi({
    getAppInfo: async () => ({
      name: "SapBot",
      version: "0.12.0",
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
    request: async <T = unknown>(_method: string, reqPath: string): Promise<T> => handler(reqPath) as T,
    onStreamEvent: () => () => {},
    uploadLocalAttachments: async () => [],
    exportBundleFile: async () => ({ ok: false, filePath: null }),
    importBundleFile: async () => null,
  });
}

describe("Desktop remote issue list response schema", () => {
  it("accepts a confirmed empty issue page and rejects malformed HTTP payloads", async () => {
    const apiOk = createApi((path) => {
      if (path.startsWith("/api/issues")) {
        return {
          issues: [],
          total: 0,
          loaded: 0,
          offset: 0,
          limit: 100,
          hasMore: false,
          nextOffset: null,
          nextCursor: null,
          stats: {
            total: 0,
            open: 0,
            done: 0,
            completionPercent: 0,
            byStatus: { backlog: 0, in_progress: 0, review: 0, blocked: 0, done: 0 },
          },
        };
      }
      if (path.startsWith("/api/projects")) return { projects: [] };
      return {};
    });
    const emptyPage = await apiOk.listIssuesPage({ limit: 100 });
    assert.deepEqual(emptyPage.issues, []);
    assert.equal(emptyPage.total, 0);
    assert.deepEqual(await apiOk.listProjects(), []);

    const apiBad = createApi((path) => {
      if (path.startsWith("/api/issues")) return { issues: {} };
      if (path.startsWith("/api/projects")) return {};
      return {};
    });
    await assert.rejects(() => apiBad.listIssuesPage({ limit: 100 }), /Invalid issues response/);
    await assert.rejects(() => apiBad.listIssues(), /Invalid issues response/);
    await assert.rejects(() => apiBad.listProjects(), /Invalid projects response/);
  });
});
