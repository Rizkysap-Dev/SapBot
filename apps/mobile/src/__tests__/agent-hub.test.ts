import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

function run(name: string) {
  const fixture = resolve(import.meta.dir, "../../test/agent-hub.fixture.tsx");
  const result = Bun.spawnSync([process.execPath, fixture, name], { timeout: 10000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

describe("Mobile agent and channel refresh", () => {
  it("shares the initial load with each host handshake and refreshes on reconnect", () => {
    expect(run("initial-handshake")).toEqual([1, 1, 2, 3, 3]);
  });
  it("retries failed initial data on the first successful connection", () => {
    expect(run("offline-handshake")).toBe(2);
  });
  it("keeps a confirmed agent when another list request would fail", () => {
    const result = run("created-offline");
    expect(result.failed).toBe(false);
    expect(result.agents.map((a) => a.id)).toEqual(["item", "other", "new"]);
    expect(result.agentReads).toBe(1);
  });
  it("keeps a new channel selected after an older list arrives", () => {
    const result = run("create-channel");
    expect(result.selected).toBe("new");
    expect(result.channels.map((c) => c.id)).toEqual(["item", "other", "new"]);
  });
  it("does not overwrite an earlier socket echo with the creation response", () => {
    const result = run("echo");
    expect(result.before).toMatchObject([{ name: "edited", unreadCount: 3 }]);
    expect(result.channels.filter((c) => c.id === "new")).toMatchObject([{ name: "edited", unreadCount: 3 }]);
  });
  for (const list of ["agents", "channels"]) {
    it(`keeps live changes and loads unrelated ${list}`, () => {
      expect(run("upsert")[list].map((row) => row.name)).toEqual(["live", "other"]);
    });
    it(`does not resurrect deleted ${list} during the initial load`, () => {
      expect(run("delete")[list].map((row) => row.id)).toEqual(["other"]);
    });
  }
  for (const [scenario, count] of [
    ["unread", 7],
    ["read", 2],
  ] as const) {
    it(`applies the latest ${scenario} count to channels that were still loading`, () => {
      expect(run(scenario).channels[0]).toMatchObject({ name: "old", unreadCount: count });
    });
  }
  it("discards in-flight history when a selected channel is deleted", () => {
    const result = run("delete-history");
    expect(result.selected).toBeNull();
    expect(result.history).toBeUndefined();
  });
  it("still reports an authorization error for the latest request", () => {
    expect(run("current-auth").auth).toBe("Revoked");
  });
  it("ignores an older successful agent refresh", () => {
    expect(run("refresh").agents[0].name).toBe("latest");
  });
  it("ignores an older authorization error after a successful refresh", () => {
    expect(run("late-auth").auth).toBeNull();
  });
  it("still loads channels when the workflow request fails", () => {
    expect(run("workflow-error").channels).toHaveLength(2);
  });
  it("keeps the refresh indicator active until the latest reload completes", () => {
    const result = run("overlap");
    expect(result.stillRefreshing).toBe(true);
    expect(result.refreshing).toBe(false);
    expect(result.channels[0].name).toBe("latest");
  });
  it("reports a manual agent refresh failure while keeping successful channel results", () => {
    const result = run("manual-error");
    expect(result.sawError).toBe(true);
    expect(result.refreshing).toBe(false);
    expect(result.channels).toHaveLength(2);
  });
  it("removes a deleted agent from cached channel owners and members even without channel.upserted", () => {
    const result = run("agent-deleted-channel-sync");
    expect(result.agents.map((row) => row.id)).toEqual(["other"]);
    expect(result.channels).toMatchObject([
      { id: "item", ownerAgentId: "other", memberAgentIds: ["other"] },
      { id: "other", ownerAgentId: null, memberAgentIds: [] },
    ]);
  });
  it("ignores results from a previously selected host", () => {
    const result = run("switch");
    expect(result.agents[0].name).toBe("latest");
    expect(result.channels[0].name).toBe("latest");
  });
});

describe("Mobile approval refresh", () => {
  it("keeps new requests once and removes resolved requests during loading", () => {
    expect(run("approval-events").requests).toEqual(["other", "new"]);
  });
  it("preserves live draft status and newest-first order without duplicates", () => {
    expect(run("approval-events").drafts).toEqual([
      ["new", "pending"],
      ["item", "expired"],
      ["other", "pending"],
    ]);
  });
  it("keeps a locally resolved interaction out of a late response", () => {
    expect(run("approval-local").requests).toEqual(["other"]);
  });
  it("keeps the approved draft and corresponding agent together", () => {
    const result = run("approval-local");
    expect(result.drafts).toEqual([
      ["item", "approved"],
      ["other", "pending"],
    ]);
    expect(result.agent).toBe("approved");
  });
  for (const trigger of ["manual", "resume"]) {
    it(`keeps the latest requests after a ${trigger} refresh`, () => {
      expect(run(`approval-${trigger}`).requests).toEqual(["latest"]);
    });
    it(`reloads drafts on a ${trigger} refresh even with a connected socket`, () => {
      expect(run(`approval-${trigger}`).drafts).toEqual([["latest", "pending"]]);
    });
  }
  it("ignores failures from superseded approval reads", () => {
    expect(run("approval-error").failures).toBe(0);
  });
  it("still reports a current draft error while refreshing requests", () => {
    const result = run("approval-unavailable");
    expect(result.sawError).toBe(true);
    expect(result.requests).toEqual(["latest"]);
    expect(result.drafts).toHaveLength(2);
  });
  it("allows a manual refresh on hosts without the draft endpoint", () => {
    const result = run("approval-legacy");
    expect(result.draftReads).toBe(2);
    expect(result.sawError).toBe(false);
    expect(result.requests).toEqual(["latest"]);
  });
  it("rejects obsolete reads and decisions after switching away and back", () => {
    const result = run("approval-switch");
    expect(result.submissions).toBe(0);
    expect(result.interactionReads).toBe(3);
    expect(result.draftReads).toBe(3);
  });
  it("does not report a previous host's decision as a success on the new host", () => {
    const result = run("approval-inflight");
    expect(result.staleResult).toBe(false);
    expect(result.agent).toBe("latest");
  });
  it("dismisses the hub PIN retry when the request is resolved elsewhere", () => {
    const result = run("approval-pin");
    expect(result.prompted).toBe(true);
    expect(result.pinVisible).toBe(false);
  });
  it("dismisses the hub PIN prompt when a governance proposal is invalidated", () => {
    const result = run("approval-draft-pin");
    expect(result.prompted).toBe(true);
    expect(result.pinVisible).toBe(false);
    expect(result.submissions).toBe(0);
  });
});

describe("Mobile hub PIN decisions", () => {
  it("identifies the request from the agent card in the global prompt", () => {
    const result = run("approval-agent");
    expect(result.labels[0]).toBe("Request");
    expect(result.retries).toEqual(["item"]);
    expect(result.requests).toEqual([]);
  });
  it("keeps channel decisions separate even when both require a PIN", () => {
    const result = run("approval-queue");
    expect(result.retryCounts[2]).toBe(1);
    expect(result.labels[2]).toBe("Other");
    expect(result.retries).toEqual(["item", "other"]);
  });
  it("ignores a late confirmation after advancing to the next request", () => {
    const result = run("approval-next");
    expect(result.retryCounts[1]).toBe(0);
    expect(result.labels[1]).toBe("Other");
    expect(result.retries).toEqual(["other"]);
  });
  it("does not submit a second decision on rapid taps", () => {
    expect(run("approval-double").attempts).toEqual(["item", "item"]);
  });
  for (const [scenario, reason] of [
    ["pin", "a socket resolution"],
    ["late", "resolution before a delayed challenge"],
    ["refresh", "a refresh removing the request"],
    ["host", "switching hosts and back"],
  ]) {
    it(`discards the pending retry after ${reason}`, () => {
      const result = run(`approval-${scenario}`);
      expect(result.attempts).toEqual(["item"]);
      expect(result.errors).toEqual([]);
      expect(result.pinVisible).toBe(false);
    });
  }
  it("does not open a second sheet on cancellation", () => {
    const result = run("approval-cancel");
    expect(result.prompted).toBe(true);
    expect(result.pinVisible).toBe(false);
    expect(result.attempts).toEqual(["item"]);
  });
  it("reports a host-only denial without a PIN retry", () => {
    const result = run("approval-denied");
    expect(result.errors).toEqual(["Host only"]);
    expect(result.prompted).toBe(false);
  });
  it("uses the replacement PIN on a governance retry without restoring a rejected PIN", () => {
    const result = run("approval-draft-retry");
    expect(result.attempts).toEqual(["approve", "approve"]);
    expect(result.pinInBody).toBe(false);
    expect(result.sessionUpdated).toBe(true);
    expect(result.drafts).toEqual([["item", "approved"]]);
  });
  it("uses an existing session PIN for a single governance submission", () => {
    const result = run("approval-draft-cached");
    expect(result.prompted).toBe(false);
    expect(result.attempts).toEqual(["approve"]);
    expect(result.drafts).toEqual([["item", "approved"]]);
  });
  it("does not reuse a cleared PIN through an older approval button", () => {
    const result = run("approval-draft-lock");
    expect(result.prompted).toBe(true);
    expect(result.attempts).toEqual([]);
  });
  it("keeps the first governance choice on competing taps", () => {
    const result = run("approval-draft-double");
    expect(result.labels[0]).toContain("Approve");
    expect(result.attempts).toEqual(["approve"]);
    expect(result.drafts).toEqual([["item", "approved"]]);
  });
  it("confirms rejection with the proposal name and decision", () => {
    const result = run("approval-draft-reject");
    expect(result.labels[0]).toContain("Reject");
    expect(result.labels[0]).toContain("Planner");
    expect(result.attempts).toEqual(["reject"]);
    expect(result.drafts).toEqual([["item", "rejected"]]);
  });
  it("does not send a governance decision after cancellation", () => {
    const result = run("approval-draft-cancel");
    expect(result.prompted).toBe(true);
    expect(result.pinVisible).toBe(false);
    expect(result.attempts).toEqual([]);
  });
  it("drops the PIN retry for an invalidated draft", () => {
    const result = run("approval-draft-expire");
    expect(result.attempts).toEqual(["approve"]);
    expect(result.drafts).toEqual([["item", "invalidated"]]);
  });
});

describe("Mobile Hub automation confirmations", () => {
  it("does not authorize a queued deletion with the PIN for a different routine", () => {
    expect(run("automation-queue")).toMatchObject({
      labels: ["Run routine “Cleanup”", "Delete routine “Archive”"],
      counts: [1, 2],
      routines: ["job"],
    });
  });
  it("keeps cancellation final without opening the fallback sheet", () => {
    expect(run("automation-cancel")).toMatchObject({ pinVisible: false, retries: [], busy: null });
  });
  it("deduplicates rapid taps before rendering the busy state", () => {
    expect(run("automation-double").attempts).toHaveLength(2);
  });
  it("uses a valid session immediately", () => {
    expect(run("automation-cached")).toMatchObject({ counts: [1, 1], labels: [null, null] });
  });
  it("surfaces host policy errors without asking for a PIN", () => {
    expect(run("automation-denied")).toMatchObject({ denied: true, pinVisible: false, retries: [] });
  });
  for (const reason of ["lock", "tab", "changed", "late-pin"]) {
    it(`withdraws the routine confirmation on ${reason}`, () => {
      expect(run(`automation-${reason}`)).toMatchObject({
        attempts: ["/api/routines/job/run"],
        retries: [],
        pinVisible: false,
      });
    });
  }
  for (const reason of ["error", "missing", "mismatch", "host", "changed"]) {
    it(`skips activation on a stale or unavailable impact preview (${reason})`, () => {
      expect(run(`automation-activate-${reason}`).attempts).toEqual([]);
    });
  }
  it("discards a late impact preview after switching hosts and returning", () => {
    expect(run("automation-activate-late-preview")).toMatchObject({ confirmation: false, attempts: [] });
  });
  it("ignores a retained confirmation after declining the impact preview", () => {
    expect(run("automation-activate-decline")).toMatchObject({ previews: 1, attempts: [] });
  });
  it("can pause without requesting an activation preview", () => {
    expect(run("automation-pause")).toMatchObject({
      previews: 0,
      labels: ["Pause routine “Cleanup”", null],
      bodies: [{ enabled: false }, { enabled: false }],
    });
  });
  it("only previews once and consumes the confirmation once", () => {
    expect(run("automation-activate-double")).toMatchObject({
      previews: 1,
      labels: ["Enable routine “Cleanup”", null],
      bodies: [{ enabled: true }, { enabled: true }],
    });
  });
  it("reads the current session when confirming a preview", () => {
    expect(run("automation-activate-expire").attempts).toHaveLength(2);
  });
  it("keeps workflow input unchanged during a retry", () => {
    expect(run("automation-workflow-run-double")).toMatchObject({
      labels: ["Run workflow “Publish”", null],
      bodies: [{ input: "release" }, { input: "release" }],
      runs: ["started", "run"],
    });
  });
  it("preserves explicit confirmation of uncertain steps on retry", () => {
    expect(run("automation-workflow-resume")).toMatchObject({
      labels: ["Confirm and re-run workflow “Publish”", null],
      bodies: [{ confirmUncertainSideEffects: true }, { confirmUncertainSideEffects: true }],
    });
  });
  it("does not upgrade a safe resume to a rerun", () => {
    expect(run("automation-workflow-resume-safe").bodies).toEqual([
      { confirmUncertainSideEffects: false },
      { confirmUncertainSideEffects: false },
    ]);
  });
  it("withdraws a run prompt for a revised workflow", () => {
    expect(run("automation-workflow-run-revised").retries).toEqual([]);
  });
  it("keeps a run prompt for an equivalent workflow refresh", () => {
    expect(run("automation-workflow-run-refresh").retries).toEqual(["/api/workflows/flow/run"]);
  });
  it("withdraws a resume prompt when a run is already complete", () => {
    expect(run("automation-workflow-resume-completed").retries).toEqual([]);
  });
  it("names the workflow before deleting it", () => {
    expect(run("automation-workflow-delete")).toMatchObject({
      labels: ["Delete workflow “Publish”", null],
      runs: [],
    });
  });
  it("rejects an old delete callback after returning to the same host", () => {
    expect(run("automation-workflow-delete-host").attempts).toHaveLength(1);
  });
  it("keeps late workflow results out of the new session", () => {
    expect(run("automation-workflow-run-inflight")).toMatchObject({
      retries: ["/api/workflows/flow/run"],
      runs: ["run"],
    });
  });
});

describe("Hub channel and tool confirmations", () => {
  const message = { content: "Update", attachmentPaths: ["/shared/notes.txt"], replyToId: "quote" };
  it("requires separate confirmations for concurrent grants", () => {
    expect(run("grant-queue")).toMatchObject({
      labels: ["Always allow “write” for Planner", "Always allow “read” for Planner"],
      counts: [1, 2],
      remaining: [],
    });
  });
  it("submits one grant for competing taps", () => {
    expect(run("grant-double").attempts).toEqual(["write", "write"]);
  });
  it("keeps an ungranted tool visible", () => {
    expect(run("grant-false").remaining).toEqual(["first"]);
  });
  it("does not dismiss a newer notice when an earlier grant finishes", () => {
    expect(run("grant-flight")).toMatchObject({ attempts: ["write"], remaining: ["second"] });
  });
  for (const reason of ["dismiss", "replace", "deleted", "tab", "lock", "host"]) {
    it(`invalidates the tool confirmation on ${reason}`, () => {
      expect(run(`grant-${reason}`)).toMatchObject({ attempts: ["write"], retries: [], pinVisible: false });
    });
  }
  for (const kind of ["grant", "post"]) {
    it(`keeps cancellation final for ${kind}`, () => {
      expect(run(`${kind}-cancel`)).toMatchObject({ pinVisible: false, retries: [] });
    });
    it(`shows policy errors without a PIN fallback for ${kind}`, () => {
      expect(run(`${kind}-denied`)).toMatchObject({ denied: true, pinVisible: false, retries: [] });
    });
    it(`reads the current PIN from an older ${kind} button`, () => {
      const result = run(`${kind}-cached`);
      expect(result.attempts).toHaveLength(1);
      expect(result.retries).toHaveLength(1);
    });
  }
  it("posts normally without requiring a PIN", () => {
    expect(run("post-plain")).toMatchObject({
      bodies: [message],
      messages: ["sent"],
      draft: "",
      reply: null,
      files: [],
    });
  });
  it("preserves the quote and attachment on a single PIN retry", () => {
    expect(run("post-double")).toMatchObject({
      firstLabel: "Send message to “old”",
      bodies: [message, message],
      messages: ["sent"],
      busy: null,
    });
  });
  for (const reason of [
    "switch",
    "deleted",
    "lock",
    "tab",
    "late",
    "host",
    "route",
    "quote",
    "edited",
    "attachment",
  ]) {
    it(`withdraws a pending send on ${reason}`, () => {
      expect(run(`post-${reason}`)).toMatchObject({
        bodies: [message],
        pinVisible: false,
        retries: [],
      });
    });
  }
  it("allows unread counts to change while the prompt is open", () => {
    expect(run("post-unread").messages).toEqual(["other", "sent"]);
  });
  it("keeps a reattached file with the same path after a late acknowledgement", () => {
    expect(run("post-refile-flight")).toMatchObject({ messages: ["sent"], files: ["file-2"] });
  });
  it("keeps newer text and a newer quote when delivery finishes", () => {
    expect(run("post-flight")).toMatchObject({
      bodies: [message],
      draft: "New draft",
      reply: "new",
      messages: ["sent"],
    });
  });
  for (const reason of ["cancel", "failure", "denied"]) {
    it(`retains the complete draft on ${reason}`, () => {
      expect(run(`post-${reason}`)).toMatchObject({
        draft: "  Update  ",
        reply: "quote",
        files: ["file-1"],
        messages: [],
      });
    });
  }
});

describe("Mobile Hub agent actions", () => {
  for (const [action, label] of [
    ["edit", "Edit"],
    ["pin", "Pin"],
    ["unpin", "Unpin"],
    ["delete", "Delete"],
  ]) {
    it(`scopes one ${action} confirmation to the agent even on repeated taps`, () => {
      const result = run(`manage-${action}-double`);
      const method = action === "delete" ? "DELETE" : "PATCH";
      expect(result.attempts).toEqual(Array(2).fill(`${method} /api/agents/item`));
      expect(result.labels).toEqual([`${label} agent “old”`]);
      expect(result.alerts).toBe(action === "delete" ? 1 : 0);
      expect(result.visibleDuring).toBe(false);
      expect(result.editorVisible).toBe(false);
      expect(result.retries).toEqual(["/api/agents/item"]);
      if (action === "edit") expect(result.bodies).toEqual([{ name: "New" }, { name: "New" }]);
      if (action === "pin" || action === "unpin") expect(result.agents[0].pinned).toBe(action === "pin");
      if (action === "delete") expect(result.agents.map((row) => row.id)).toEqual(["other"]);
    });
    it(`keeps a confirmed ${action} even if reloading is unavailable`, () => {
      const result = run(`manage-${action}-plain`);
      expect(result.labels).toEqual([]);
      if (action !== "delete") expect(result.agentReads).toBe(1);
      else expect(result.agents.map((row) => row.id)).toEqual(["other"]);
      expect(result.notices).not.toContain("Agent reload failed");
      if (action === "edit") {
        expect(result.agents[0].name).toBe("New");
        expect(result.notices).toContain("Agent updated.");
      }
    });
    it(`keeps a cancelled ${action} quiet`, () => {
      const result = run(`manage-${action}-cancel`);
      expect(result.retries).toEqual([]);
      expect(result.notices).not.toContain("Invalid Admin PIN.");
      if (action === "edit") expect(result).toMatchObject({ editorVisible: true, draftName: "  New  " });
    });
    for (const mode of ["lock", "tab", "host", "removed", "renamed", "late"]) {
      it(`withdraws a stale ${action} prompt after ${mode}`, () => {
        const result = run(`manage-${action}-${mode}`);
        expect(result.attempts).toHaveLength(1);
        expect(result.labels).toEqual([]);
        expect(result.retries).toEqual([]);
      });
    }
  }
  for (const mode of ["cancel", "lock", "tab", "host", "removed", "renamed"]) {
    it(`ignores the native delete callback after ${mode}`, () => {
      expect(run(`manage-delete-alert${mode}`).attempts).toEqual([]);
    });
  }
  it("uses the current session PIN when the native confirmation returns", () => {
    expect(run("manage-delete-clear").labels).toEqual(["Delete agent “old”"]);
    expect(run("manage-delete-fresh").attempts).toHaveLength(1);
  });
  it("reserves the row while a destructive alert is open", () => {
    expect(run("manage-delete-compete").labels).toEqual(["Delete agent “old”"]);
  });
  it("requires separate decisions for two agents", () => {
    const result = run("manage-pin-queue");
    expect(result.labels).toEqual(["Pin agent “old”", "Pin agent “other”"]);
    expect(result.retries).toEqual(["/api/agents/item", "/api/agents/other"]);
  });
  it("preserves instruction whitespace while trimming the name and role", () => {
    expect(run("manage-edit-fields").bodies).toEqual(
      Array(2).fill({ name: "New", role: "Lead", systemPrompt: "  Keep spaces  " }),
    );
  });
  for (const mode of ["noop", "empty"]) {
    it(`skips submission for draft state ${mode}`, () => {
      expect(run(`manage-edit-${mode}`).attempts).toEqual([]);
    });
  }
  for (const mode of ["close", "reopen", "edited", "role", "policy", "echo"]) {
    it(`withdraws the previous edit after ${mode}`, () => {
      const result = run(`manage-edit-${mode}`);
      expect(result.labels).toEqual([]);
      expect(result.retries).toEqual([]);
      if (mode === "edited") expect(result.draftName).toBe("Later");
      if (mode === "reopen") expect(result.draftName).toBe("old");
      if (mode === "close" || mode === "echo") expect(result.editorVisible).toBe(false);
      if (mode === "role" || mode === "policy")
        expect(result.notices.join(" ")).toContain("changed on the host");
    });
  }
  it("keeps a newer draft and prevents another submit during a save", () => {
    const result = run("manage-edit-flight");
    expect(result.attempts).toHaveLength(1);
    expect(result).toMatchObject({ editorVisible: true, draftName: "Later" });
  });
  it("prevents a duplicate agent save after locking and unlocking while the first save is in flight", () => {
    const result = run("manage-edit-lockflight");
    expect(result.attempts).toHaveLength(1);
    expect(result.bodies).toEqual([{ name: "New" }]);
    expect(result.agents[0].name).toBe("New");
    expect(result.editorVisible).toBe(false);
  });
  it("allows another editor to save after closing a request in flight", () => {
    const result = run("manage-edit-otherflight");
    expect(result.retries).toEqual(["/api/agents/item", "/api/agents/other"]);
    expect(result.agents.map((row) => row.name)).toEqual(["New", "Second"]);
  });
  it("keeps the latest socket update when an older HTTP response follows the echo", () => {
    const result = run("manage-edit-echoflight");
    expect(result.agents[0].name).toBe("Remote");
    expect(result.editorVisible).toBe(false);
  });
  it("preserves a newer draft when the socket echoes an earlier edit", () => {
    expect(run("manage-edit-draftflight")).toMatchObject({
      editorVisible: true,
      draftName: "Later",
      agents: [{ name: "New" }, { name: "other" }],
    });
  });
  it("refreshes direct reports even when the socket confirms deletion first", () => {
    const result = run("manage-delete-parentflight");
    expect(result.agents).toMatchObject([{ id: "other", parentAgentId: null }]);
  });
  it("keeps unrelated live status changes across a save", () => {
    expect(run("manage-edit-status").agents[0]).toMatchObject({ name: "New", status: "running" });
  });
  it("withdraws a pin request when another device pins the agent", () => {
    expect(run("manage-pin-pinned").labels).toEqual([]);
  });
  it("reports an ordinary host rejection without a PIN retry", () => {
    const result = run("manage-edit-denied");
    expect(result.labels).toEqual([]);
    expect(result.notices).toContain("Host policy denied");
    expect(result.editorVisible).toBe(true);
  });
  for (const mode of ["edit-wrong", "pin-false", "delete-false"]) {
    it(`rejects an unconfirmed result for ${mode}`, () => {
      const result = run(`manage-${mode}`);
      expect(result.agents[0].name).toBe("old");
      expect(result.notices.join(" ")).toContain("did not confirm");
    });
  }
});
