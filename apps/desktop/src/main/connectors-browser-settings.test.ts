import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { createScopedServerSaveController } from "../shared/server-settings-save.js";

function readRendererFile(relPath: string): string {
  return readFileSync(path.resolve(import.meta.dirname, "../renderer/src", relPath), "utf8");
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("SB-011 & SB-012: ConnectorsAndBrowserSection async save safety and bilingual help sync", () => {
  it("SB-011: awaits server confirmation before notifying success, preserves drafts on rejection, blocks double clicks, and isolates host switches", async () => {
    const notifications: string[] = [];
    const pendingSnapshots: string[][] = [];
    const ctrl = createScopedServerSaveController("host-local", (keys) => {
      pendingSnapshots.push(Array.from(keys));
    });

    // 1. Delayed resolve: no notification until server resolves; onSuccess runs only after resolve
    const d1 = createDeferred();
    const draft = "https://search.local.example";
    let cleared = false;
    const p1 = ctrl.runSave({
      key: "webSearchSearxngUrl",
      run: () => d1.promise,
      successMessage: "SearXNG URL saved.",
      errorFallbackMessage: "Failed to save SearXNG URL.",
      onSuccess: () => {
        cleared = true;
      },
      onNotify: (msg) => notifications.push(msg),
    });

    assert.equal(ctrl.isPending("webSearchSearxngUrl"), true);
    assert.equal(notifications.length, 0);
    assert.equal(cleared, false);

    // 2. Rapid double-click on same control key while pending is ignored without firing second save
    let duplicateRan = false;
    const dupRes = await ctrl.runSave({
      key: "webSearchSearxngUrl",
      run: async () => {
        duplicateRan = true;
      },
      successMessage: "SearXNG URL saved.",
      errorFallbackMessage: "Failed to save SearXNG URL.",
      onNotify: (msg) => notifications.push(msg),
    });
    assert.equal(dupRes.status, "ignored_duplicate");
    assert.equal(duplicateRan, false);

    d1.resolve();
    const res1 = await p1;
    assert.equal(res1.status, "saved");
    assert.equal(ctrl.isPending("webSearchSearxngUrl"), false);
    assert.equal(cleared, true);
    assert.deepEqual(notifications, ["SearXNG URL saved."]);

    // 3. Rejection: never notifies premature success, handles rejection cleanly, preserves draft
    const d2 = createDeferred();
    const events: string[] = [];
    let profileDraft = "Trading Profile";
    const p2 = ctrl.runSave({
      key: "webSearchProvider",
      run: () => {
        events.push("pending");
        return d2.promise;
      },
      successMessage: "Penyedia pencarian web diperbarui.",
      errorFallbackMessage: "Gagal memperbarui penyedia pencarian web.",
      onSuccess: () => {
        profileDraft = "";
      },
      onNotify: (msg) => events.push(msg),
    });

    assert.deepEqual(events, ["pending"]);
    d2.reject(new Error("simulated failure"));
    const res2 = await p2;
    assert.equal(res2.status, "failed");
    assert.equal(profileDraft, "Trading Profile");
    assert.equal(draft, "https://search.local.example");
    assert.deepEqual(events, ["pending", "simulated failure"]);
    assert.equal(events.includes("Penyedia pencarian web diperbarui."), false);
    assert.equal(ctrl.isPending("webSearchProvider"), false);

    // 4. Host switch mid-flight ignores both stale resolve and stale reject from previous host
    const dStaleResolve = createDeferred();
    const dStaleReject = createDeferred();
    const hostEvents: string[] = [];
    let newHostDraft = "VPS draft";

    const pStaleResolve = ctrl.runSave({
      key: "mediaImageProvider",
      run: () => dStaleResolve.promise,
      successMessage: "Old host saved",
      errorFallbackMessage: "Old host error",
      onSuccess: () => {
        newHostDraft = "";
      },
      onNotify: (msg) => hostEvents.push(msg),
    });
    const pStaleReject = ctrl.runSave({
      key: "mediaVoiceProvider",
      run: () => dStaleReject.promise,
      successMessage: "Old voice saved",
      errorFallbackMessage: "Old voice error",
      onNotify: (msg) => hostEvents.push(msg),
    });

    // Switch host before either request settles
    ctrl.setHostKey("host-vps-2");
    assert.equal(ctrl.isPending("mediaImageProvider"), false);
    assert.equal(ctrl.isPending("mediaVoiceProvider"), false);

    dStaleResolve.resolve();
    dStaleReject.reject(new Error("old host network error"));

    assert.equal((await pStaleResolve).status, "stale");
    assert.equal((await pStaleReject).status, "stale");
    assert.deepEqual(hostEvents, []);
    assert.equal(newHostDraft, "VPS draft");
    assert.ok(pendingSnapshots.length > 0);
  });

  it("SB-011 & SB-012: eliminates unawaited void onUpdateServer calls, passes hostKey, and syncs EN/ID web search provider help and fallback policy", () => {
    const section = readRendererFile("components/settings/server/ConnectorsAndBrowserSection.tsx");
    const settingsPage = readRendererFile("components/SettingsPage.tsx");

    // No bare unawaited `void onUpdateServer(` left anywhere in ConnectorsAndBrowserSection.tsx
    assert.doesNotMatch(section, /\bvoid\s+onUpdateServer\s*\(/);
    assert.match(section, /createScopedServerSaveController/);
    assert.match(
      settingsPage,
      /<BrowserProfilesSection[\s\S]*?hostKey=\{remoteState\?\.activeServerId \?\? "local"\}/,
    );

    // Profile drafts are only cleared inside onSuccess callback after server confirms save
    const addProfileSection = section.slice(
      section.indexOf('"browserProfiles:add"'),
      section.indexOf('"Browser profile created!"') + 260,
    );
    assert.match(addProfileSection, /setProfileNameDraft\(""\)/);

    // SB-012: Extract the EN and ID help paragraphs in Web Search & Deep Research Engine and verify full parity
    const helpStart = section.indexOf("Powers both web_search and parallel deep_research tools.");
    assert.ok(helpStart >= 0, "Expected EN web search help paragraph");
    const helpBlock = section.slice(helpStart, helpStart + 1800);
    const idStart = helpBlock.indexOf("Digunakan oleh tool web_search dan deep_research paralel.");
    assert.ok(idStart > 0, "Expected ID web search help paragraph");
    const enHelp = helpBlock.slice(0, idStart);
    const idHelp = helpBlock.slice(idStart);

    for (const envVar of [
      "TAVILY_API_KEY",
      "BRAVE_SEARCH_API_KEY",
      "EXA_API_KEY",
      "PERPLEXITY_API_KEY",
      "SEARXNG_BASE_URL",
    ]) {
      assert.ok(enHelp.includes(envVar), `EN help missing ${envVar}`);
      assert.ok(idHelp.includes(envVar), `ID help missing ${envVar}`);
    }

    // Both EN and ID explain the strict default and fallback policy transparently
    assert.match(section, /webSearchFallbackPolicy/);
    assert.match(enHelp, /Strict/i);
    assert.match(enHelp, /DuckDuckGo/i);
    assert.match(idHelp, /Ketat/i);
    assert.match(idHelp, /fallback/i);
    assert.match(idHelp, /DuckDuckGo/i);
    assert.match(section, /saveControllerRef\.current\?\.activate\(\)/);
  });

  it("SB-025: reactivates cleanly across React dev StrictMode mount -> cleanup -> remount while ignoring true unmount completions", async () => {
    const notifications: string[] = [];
    let calls = 0;
    const ctrl = createScopedServerSaveController("host-local");

    // Simulate React dev StrictMode: mount -> cleanup(dispose) -> remount(activate)
    ctrl.activate();
    ctrl.dispose();
    ctrl.activate();

    const saved = await ctrl.runSave({
      key: "webSearchProvider",
      run: async () => {
        calls += 1;
      },
      successMessage: "Web search provider updated.",
      errorFallbackMessage: "Failed",
      onNotify: (msg) => notifications.push(msg),
    });
    assert.equal(saved.status, "saved");
    assert.equal(calls, 1);
    assert.deepEqual(notifications, ["Web search provider updated."]);

    const rejected = await ctrl.runSave({
      key: "webSearchProvider",
      run: async () => {
        calls += 1;
        throw new Error("rejected");
      },
      successMessage: "Web search provider updated.",
      errorFallbackMessage: "Failed",
      onNotify: (msg) => notifications.push(msg),
    });
    assert.equal(rejected.status, "failed");
    assert.equal(calls, 2);
    assert.deepEqual(notifications, ["Web search provider updated.", "rejected"]);

    // True unmount disposes permanently until next mount and ignores late settlement
    const late: { promise: Promise<void>; resolve: () => void } = {
      promise: Promise.resolve(),
      resolve: () => {},
    };
    late.promise = new Promise<void>((r) => {
      late.resolve = r;
    });
    const inFlight = ctrl.runSave({
      key: "webSearchProvider",
      run: () => late.promise,
      successMessage: "Should not notify",
      errorFallbackMessage: "Failed",
      onNotify: (msg) => notifications.push(msg),
    });
    ctrl.dispose();
    late.resolve();
    assert.equal((await inFlight).status, "stale");
    assert.equal(notifications.length, 2);
  });
});
