import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { type RemoteDisplayInfo, ServerSettingsSchema } from "@sapbot/contracts";
import { WebSocket } from "ws";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import { ComputerUseController } from "./services/computer-use.js";
import { RemoteDesktopService, readJpegDimensions } from "./services/remote-desktop.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function buildSyntheticJpeg(width: number, height: number): Buffer {
  // Minimal valid JPEG SOI + SOF0 frame + EOI for header parsing unit tests.
  const sof0 = Buffer.alloc(13);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(11, 2);
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3; // YCbCr
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof0, Buffer.from([0xff, 0xd9])]);
}

describe("Phase 5 Remote Desktop, Multi-Display Control & Mobile Bridge", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("parses SOF0 dimensions from JPEG buffers and ignores non-JPEG bytes", () => {
    const jpeg = buildSyntheticJpeg(1920, 1080);
    assert.deepEqual(readJpegDimensions(jpeg), { width: 1920, height: 1080 });
    assert.equal(readJpegDimensions(Buffer.from("not-a-jpeg")), null);
    assert.equal(readJpegDimensions(Buffer.alloc(2)), null);
  });

  it("enforces remoteDesktopEnabled, approval guard, display mapping & session lifecycle", async () => {
    const serverSettings = ServerSettingsSchema.parse({
      remoteDesktopEnabled: false,
      remoteControlRequireApproval: false,
    });

    const displays: RemoteDisplayInfo[] = [
      {
        id: "1",
        name: "Built-in Retina",
        displayIndex: 1,
        width: 1920,
        height: 1200,
        x: 0,
        y: 0,
        scaleFactor: 2,
        isPrimary: true,
      },
      {
        id: "2",
        name: "Studio Display",
        displayIndex: 2,
        width: 2560,
        height: 1440,
        x: 1920,
        y: -1440,
        scaleFactor: 2,
        isPrimary: false,
      },
    ];

    const dispatched: unknown[] = [];
    const cua = new ComputerUseController(false);
    // Spy executeAuthorized to verify normalized multi-display coordinate math without GUI side-effects.
    cua.executeAuthorized = async (input) => {
      dispatched.push(input);
      return {
        ok: true,
        action: input.action,
        summary: `Executed ${input.action}`,
        screenshotDataUrl: null,
        screenshotPath: null,
        data: input.action === "clipboard_get" ? "hello-mac" : null,
      };
    };

    let approvedFlag = false;
    const service = new RemoteDesktopService({
      getServerSettings: () => serverSettings,
      computerUse: cua,
      requestApproval: async () => approvedFlag,
      detectDisplays: async () => displays,
      captureJpeg: async (display) => ({
        buffer: buildSyntheticJpeg(display.width, display.height),
        width: display.width,
        height: display.height,
      }),
      platform: "darwin",
    });

    // Disabled by default
    await assert.rejects(() => service.createSession({ clientName: "iPhone 16" }), /disabled/i);
    await assert.rejects(() => service.captureFrame(), /disabled/i);

    // Enable with approval required -> denied first
    serverSettings.remoteDesktopEnabled = true;
    serverSettings.remoteControlRequireApproval = true;
    approvedFlag = false;
    await assert.rejects(() => service.createSession({ clientName: "iPhone 16" }), /denied/i);

    // Approve -> session opens
    approvedFlag = true;
    const session = await service.createSession({ clientName: "iPhone 16", fps: 6, maxWidth: 1080 });
    assert.equal(session.status, "active");
    assert.equal(session.displayId, "1");
    assert.equal(service.listSessions().length, 1);

    // Switch display to external Studio Display (id "2")
    const switched = await service.selectSessionDisplay(session.id, "2");
    assert.equal(switched?.displayId, "2");

    // Capture frame requires an active session when approval is enabled
    await assert.rejects(
      () => service.captureFrame({ displayId: "2", maxWidth: 1080 }),
      /approval required/i,
    );

    // Capture frame with active approved session returns synthetic JPEG
    const frame = await service.captureFrame({
      displayId: "2",
      maxWidth: 1080,
      sessionId: session.id,
    });
    assert.equal(frame.displayId, "2");
    assert.equal(frame.width, 2560);
    assert.equal(frame.height, 1440);
    assert.ok(frame.byteLength > 10);

    // Dispatch normalized (0.5, 0.5) click onto secondary display
    const clickRes = await service.dispatchInput({
      type: "mouse",
      sessionId: session.id,
      action: "click",
      nx: 0.5,
      ny: 0.5,
    });
    assert.equal(clickRes.ok, true);
    assert.equal(clickRes.x, 1920 + Math.round(0.5 * 2559));
    assert.equal(clickRes.y, -1440 + Math.round(0.5 * 1439));
    assert.equal(dispatched.length, 1);

    // Drag-and-drop and 2-axis scroll forwarding
    await service.dispatchInput({
      type: "mouse",
      sessionId: session.id,
      action: "mouse_down",
      nx: 0.25,
      ny: 0.25,
    });
    await service.dispatchInput({
      type: "mouse",
      sessionId: session.id,
      action: "mouse_drag",
      nx: 0.75,
      ny: 0.75,
    });
    await service.dispatchInput({
      type: "mouse",
      sessionId: session.id,
      action: "mouse_up",
      nx: 0.75,
      ny: 0.75,
    });
    await service.dispatchInput({
      type: "mouse",
      sessionId: session.id,
      action: "scroll",
      nx: 0.5,
      ny: 0.5,
      deltaY: -120,
      scrollX: 90,
    });

    // Keyboard & Clipboard dispatch without requiring cua.isEnabled()
    const keyRes = await service.dispatchInput({
      type: "keyboard",
      sessionId: session.id,
      action: "type",
      text: "Hello SapBot",
    });
    assert.equal(keyRes.ok, true);

    const pasteRes = await service.dispatchInput({
      type: "keyboard",
      sessionId: session.id,
      action: "paste",
      text: "Halo dunia 🚀",
    });
    assert.equal(pasteRes.ok, true);

    const listAppsRes = await service.dispatchInput({
      type: "app",
      sessionId: session.id,
      action: "list",
    });
    assert.equal(listAppsRes.type, "app");

    const openAppRes = await service.dispatchInput({
      type: "app",
      sessionId: session.id,
      action: "open",
      appName: "Safari",
    });
    assert.equal(openAppRes.ok, true);

    await assert.rejects(
      () =>
        service.dispatchInput({
          type: "app",
          sessionId: session.id,
          action: "open",
        }),
      /appName/i,
    );

    const activeWinRes = await service.dispatchInput({
      type: "app",
      sessionId: session.id,
      action: "active_window",
    });
    assert.equal(activeWinRes.type, "app");

    const clipRes = await service.dispatchInput({
      type: "clipboard",
      sessionId: session.id,
      action: "get",
    });
    assert.equal(clipRes.data, "hello-mac");

    const recordedActions = (dispatched as Array<{ action: string; deltaX?: number; appName?: string }>).map(
      (item) => item.action,
    );
    assert.deepEqual(recordedActions, [
      "click",
      "mouse_down",
      "mouse_drag",
      "mouse_up",
      "scroll",
      "type",
      "paste_text",
      "list_apps",
      "open_app",
      "active_window",
      "clipboard_get",
    ]);
    assert.equal((dispatched[4] as { deltaX?: number }).deltaX, 90);
    assert.equal((dispatched[8] as { appName?: string }).appName, "Safari");

    const lockedService = new RemoteDesktopService({
      getServerSettings: () => serverSettings,
      computerUse: cua,
      requestApproval: async () => true,
      detectDisplays: async () => displays,
      isScreenLocked: () => true,
      platform: "darwin",
    });
    const lockedSession = await lockedService.createSession({ clientName: "iPhone 16" });
    await assert.rejects(() => lockedService.captureFrame({ sessionId: lockedSession.id }), /Lock Screen/i);

    const noPermService = new RemoteDesktopService({
      getServerSettings: () => serverSettings,
      computerUse: cua,
      requestApproval: async () => true,
      detectDisplays: async () => displays,
      isScreenLocked: () => false,
      hasScreenCaptureAccess: () => false,
      platform: "darwin",
    });
    await assert.rejects(async () => {
      throw await (
        noPermService as unknown as {
          formatCaptureError: (err: unknown) => Promise<Error>;
        }
      ).formatCaptureError(new Error("could not create image from display"));
    }, /Screen Recording/i);

    const closed = service.closeSession(session.id);
    assert.equal(closed?.status, "closed");
    assert.equal(service.listSessions().length, 0);
  });

  it("serves Remote Desktop HTTP, WebSocket & Routines endpoints over HostBridgeServer", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "sapbot-phase5-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));

    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspaces"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const bridge = new HostBridgeServer({ orchestrator, host: "127.0.0.1", port: 0 });

    const agent = orchestrator.createAgent({
      name: "Remote Ops Agent",
      role: "Desktop assistant",
      accent: "emerald",
      providerId: "openai",
      model: "gpt-5.4",
      systemPrompt: "Assist with local desktop tasks.",
      permissionMode: "workspace-only",
    });
    const routine = orchestrator.createRoutine({
      agentId: agent.id,
      name: "Hourly Mac Check",
      prompt: "Report status",
      intervalMinutes: 60,
      enabled: false,
    });

    const info = await bridge.start();
    orchestrator.updateServerSettings({ securityComfortLevel: "strict" });
    bridge.setAdminPin("554433");
    const baseUrl = `http://127.0.0.1:${info.port}`;
    const authHeaders = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };
    const rdHeaders = {
      ...authHeaders,
      "X-SapBot-Admin-Pin": "554433",
    };

    cleanups.push(async () => {
      await bridge.stop();
      orchestrator.dispose();
      db.close();
    });

    // 1. Unauthorized HTTP rejected with 401; RD without Admin PIN rejected with 403
    const unauth = await fetch(`${baseUrl}/api/remote-desktop/status`);
    assert.equal(unauth.status, 401);
    const missingPinRd = await fetch(`${baseUrl}/api/remote-desktop/status`, { headers: authHeaders });
    assert.equal(missingPinRd.status, 403);

    // 2. Global routines list via HTTP
    const routinesRes = await fetch(`${baseUrl}/api/routines`, { headers: authHeaders });
    assert.equal(routinesRes.status, 200);
    const routinesBody = (await routinesRes.json()) as { routines: Array<{ id: string }> };
    assert.ok(routinesBody.routines.some((r) => r.id === routine.id));

    // 3. Disabled remoteDesktopEnabled returns 403 on session creation & frame
    orchestrator.updateServerSettings({ remoteDesktopEnabled: false });
    const disabledSess = await fetch(`${baseUrl}/api/remote-desktop/sessions`, {
      method: "POST",
      headers: rdHeaders,
      body: JSON.stringify({ clientName: "Test iPhone" }),
    });
    assert.equal(disabledSess.status, 403);

    const disabledFrame = await fetch(`${baseUrl}/api/remote-desktop/frame`, {
      headers: rdHeaders,
    });
    assert.equal(disabledFrame.status, 403);

    // 4. Enable Remote Desktop -> status, create session, switch display, delete session
    orchestrator.updateServerSettings({
      remoteDesktopEnabled: true,
      remoteControlRequireApproval: false,
    });
    const statusRes = await fetch(`${baseUrl}/api/remote-desktop/status`, { headers: rdHeaders });
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as {
      enabled: boolean;
      displays: Array<{ id: string }>;
    };
    assert.equal(statusJson.enabled, true);
    assert.ok(statusJson.displays.length >= 1);

    const createRes = await fetch(`${baseUrl}/api/remote-desktop/sessions`, {
      method: "POST",
      headers: rdHeaders,
      body: JSON.stringify({ clientName: "Test iPhone", fps: 5, maxWidth: 960 }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      session: { id: string; clientName: string; displayId: string };
    };
    assert.equal(created.session.clientName, "Test iPhone");

    // 5. WebSocket /ws/remote-desktop authenticated ping/pong
    const wsUrl = `ws://127.0.0.1:${info.port}/ws/remote-desktop?sessionId=${encodeURIComponent(created.session.id)}&fps=2`;
    const pongPromise = new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, {
        headers: { Authorization: `Bearer ${info.token}`, "X-SapBot-Admin-Pin": "554433" },
      });
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("WebSocket timeout"));
      }, 4000);
      ws.on("open", () => {
        ws.send("ping");
      });
      ws.on("message", (data) => {
        const text = data.toString("utf8");
        if (text === "pong") {
          clearTimeout(timeout);
          ws.close();
          resolve(text);
        }
      });
      ws.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
    assert.equal(await pongPromise, "pong");

    // 6. Close session
    const delRes = await fetch(
      `${baseUrl}/api/remote-desktop/sessions/${encodeURIComponent(created.session.id)}`,
      { method: "DELETE", headers: rdHeaders },
    );
    assert.equal(delRes.status, 200);

    // 7. Require approval rejects unapproved /ws/remote-desktop connection AND HTTP /frame + /input without active sessionId
    orchestrator.updateServerSettings({ remoteControlRequireApproval: true });
    const unapprovedFrameRes = await fetch(`${baseUrl}/api/remote-desktop/frame?format=json`, {
      headers: rdHeaders,
    });
    assert.equal(unapprovedFrameRes.status, 403);

    const closedSessionFrameRes = await fetch(
      `${baseUrl}/api/remote-desktop/frame?format=json&sessionId=${encodeURIComponent(created.session.id)}`,
      { headers: rdHeaders },
    );
    assert.equal(closedSessionFrameRes.status, 403);

    const unapprovedInputRes = await fetch(`${baseUrl}/api/remote-desktop/input`, {
      method: "POST",
      headers: rdHeaders,
      body: JSON.stringify({ type: "clipboard", action: "get" }),
    });
    assert.equal(unapprovedInputRes.status, 403);

    const unapprovedCloseCode = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws/remote-desktop`, {
        headers: { Authorization: `Bearer ${info.token}`, "X-SapBot-Admin-Pin": "554433" },
      });
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error("Expected close 4003 timeout"));
      }, 4000);
      ws.on("close", (code) => {
        clearTimeout(timeout);
        resolve(code);
      });
      ws.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });
    assert.equal(unapprovedCloseCode, 4003);

    // 8. Mobile media staging, safe /api/media path validation, /api/voice/transcribe & chatColorLight persistence
    const stageRes = await fetch(`${baseUrl}/api/attachments/stage`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        fileName: "mobile-note.txt",
        content: "hello from mobile bridge",
        isText: true,
      }),
    });
    assert.equal(stageRes.status, 201);
    const stagedPayload = (await stageRes.json()) as {
      attachment: { id: string; name: string; path: string };
    };
    assert.ok(stagedPayload.attachment.name.endsWith("mobile-note.txt"));

    const mediaOkRes = await fetch(
      `${baseUrl}/api/media?path=${encodeURIComponent(stagedPayload.attachment.path)}`,
      { headers: authHeaders },
    );
    assert.equal(mediaOkRes.status, 200);
    assert.equal(mediaOkRes.headers.get("accept-ranges"), "bytes");
    assert.equal(await mediaOkRes.text(), "hello from mobile bridge");

    const rangeMediaPath = path.join(orchestrator.workspaceManager.sharedRoot, "clip-test.mp4");
    await writeFile(rangeMediaPath, Buffer.from("0123456789abcdefghij"), "utf8");

    const partialRes = await fetch(`${baseUrl}/api/media?path=${encodeURIComponent(rangeMediaPath)}`, {
      headers: { ...authHeaders, Range: "bytes=2-6" },
    });
    assert.equal(partialRes.status, 206);
    assert.equal(partialRes.headers.get("accept-ranges"), "bytes");
    assert.equal(partialRes.headers.get("content-range"), "bytes 2-6/20");
    assert.equal(partialRes.headers.get("content-length"), "5");
    assert.equal(await partialRes.text(), "23456");

    const headRes = await fetch(`${baseUrl}/api/media?path=${encodeURIComponent(rangeMediaPath)}`, {
      method: "HEAD",
      headers: authHeaders,
    });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("content-length"), "20");
    assert.equal(await headRes.text(), "");

    const invalidRangeRes = await fetch(`${baseUrl}/api/media?path=${encodeURIComponent(rangeMediaPath)}`, {
      headers: { ...authHeaders, Range: "bytes=999-" },
    });
    assert.equal(invalidRangeRes.status, 416);
    assert.equal(invalidRangeRes.headers.get("content-range"), "bytes */20");

    const mediaTraversalRes = await fetch(`${baseUrl}/api/media?path=${encodeURIComponent("/etc/passwd")}`, {
      headers: authHeaders,
    });
    assert.equal(mediaTraversalRes.status, 404);

    const agentList = orchestrator.listAgents();
    const targetAgent = agentList[0];
    assert.ok(targetAgent);

    // 9. Portable / file:// / Shared markdown file preview resolution
    const agentReportPath = path.join(targetAgent.workspacePath, "docs", "report.md");
    await mkdir(path.dirname(agentReportPath), { recursive: true });
    await writeFile(agentReportPath, "# Agent Report\n\nAll good.", "utf8");
    await writeFile(
      path.join(orchestrator.workspaceManager.sharedRoot, "shared-guide.md"),
      "# Shared",
      "utf8",
    );

    const fileUriPreview = orchestrator.readFilePreview(
      targetAgent.id,
      pathToFileURL(agentReportPath).toString(),
    );
    assert.match(fileUriPreview.content, /Agent Report/);
    const fragmentPreview = orchestrator.readFilePreview(targetAgent.id, "docs/report.md#L1-L2");
    assert.match(fragmentPreview.content, /All good/);
    const portableAgentPreview = orchestrator.readFilePreview(
      targetAgent.id,
      `Agents/${path.basename(targetAgent.workspacePath)}/docs/report.md`,
    );
    assert.match(portableAgentPreview.content, /Agent Report/);
    const sharedPreview = orchestrator.readFilePreview(targetAgent.id, "Shared/shared-guide.md");
    assert.match(sharedPreview.content, /Shared/);
    assert.throws(() => orchestrator.readFilePreview(targetAgent.id, "../../etc/passwd"), /escapes/i);
    assert.throws(() => orchestrator.readFilePreview(targetAgent.id, "Shared/Data/sapbot.db"), /protected/i);
    const updatedColorRes = await fetch(`${baseUrl}/api/agents/${encodeURIComponent(targetAgent.id)}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ chatColorLight: "#0284c7" }),
    });
    assert.equal(updatedColorRes.status, 200);
    const updatedColorPayload = (await updatedColorRes.json()) as {
      agent: { chatColorLight: string | null };
    };
    assert.equal(updatedColorPayload.agent.chatColorLight, "#0284c7");

    const voiceRes = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        audioBase64: Buffer.from("fake-webm-audio").toString("base64"),
        mimeType: "audio/webm",
        language: "id",
      }),
    });
    assert.equal(voiceRes.status, 200);
    const voicePayload = (await voiceRes.json()) as {
      ok: boolean;
      transcript: string;
      engine: string;
      error: string | null;
    };
    assert.equal(typeof voicePayload.ok, "boolean");
    assert.equal(typeof voicePayload.transcript, "string");
  });

  it("wakes asleep macOS displays on session start, input dispatch & screencapture retry, while skipping when locked", async () => {
    const serverSettings = ServerSettingsSchema.parse({
      remoteDesktopEnabled: true,
      remoteControlRequireApproval: false,
    });
    const displays: RemoteDisplayInfo[] = [
      {
        id: "1",
        name: "Built-in Retina",
        displayIndex: 1,
        width: 1440,
        height: 900,
        x: 0,
        y: 0,
        scaleFactor: 2,
        isPrimary: true,
      },
    ];
    const cua = new ComputerUseController(false);
    cua.executeAuthorized = async (input) => ({
      ok: true,
      action: input.action,
      summary: `Executed ${input.action}`,
      screenshotDataUrl: null,
      screenshotPath: null,
      data: null,
    });

    let wakeCalls = 0;
    let captureAttempts = 0;
    const service = new RemoteDesktopService({
      getServerSettings: () => serverSettings,
      computerUse: cua,
      detectDisplays: async () => displays,
      isScreenLocked: () => false,
      hasScreenCaptureAccess: () => true,
      wakeDisplay: async () => {
        wakeCalls += 1;
      },
      platform: "darwin",
      execRunner: async (file, args) => {
        if (file === "/usr/sbin/screencapture") {
          captureAttempts += 1;
          if (captureAttempts === 1) {
            const err = new Error("screencapture failed") as Error & { stderr?: string };
            err.stderr = "could not create image from display";
            throw err;
          }
          const outFile = args[args.length - 1];
          if (!outFile) throw new Error("Missing output file arg");
          await writeFile(outFile, buildSyntheticJpeg(1440, 900));
        }
        return { stdout: "", stderr: "" };
      },
    });

    const session = await service.createSession({ clientName: "SapBot Mobile" });
    assert.equal(wakeCalls, 1);

    const frame = await service.captureFrame({ sessionId: session.id, maxWidth: 1080 });
    assert.equal(captureAttempts, 2);
    assert.equal(wakeCalls, 2);
    assert.equal(frame.width, 1440);
    assert.equal(frame.height, 900);

    // Input dispatch throttles wakeDisplay for 3s right after wake
    await service.dispatchInput({
      type: "mouse",
      sessionId: session.id,
      action: "click",
      nx: 0.5,
      ny: 0.5,
    });
    assert.equal(wakeCalls, 2);

    // Force-bypass throttle check by testing a fresh locked service
    let lockedWakeCalls = 0;
    const lockedService = new RemoteDesktopService({
      getServerSettings: () => serverSettings,
      computerUse: cua,
      detectDisplays: async () => displays,
      isScreenLocked: () => true,
      wakeDisplay: async () => {
        lockedWakeCalls += 1;
      },
      platform: "darwin",
    });
    await lockedService.createSession({ clientName: "SapBot Mobile" });
    assert.equal(lockedWakeCalls, 0);
  });

  it("handles win32 platform gracefully in RemoteDesktopService displays, approval prompt, and captureFrame", async () => {
    const cua = new ComputerUseController(false, "win32");
    const serverSettings = ServerSettingsSchema.parse({ remoteDesktopEnabled: true });
    const approvalPrompts: Array<{ title: string; detail: string }> = [];

    const winService = new RemoteDesktopService({
      getServerSettings: () => serverSettings,
      computerUse: cua,
      platform: "win32",
      requestApproval: async (title, detail) => {
        approvalPrompts.push({ title, detail });
        return approvalPrompts.length === 1;
      },
    });

    const displays = await winService.listDisplays(true);
    assert.equal(displays.length, 1);
    assert.equal(displays[0]?.isPrimary, true);

    const session = await winService.createSession({ clientName: "Android Phone" });
    assert.ok(session.id);
    assert.match(approvalPrompts[0]?.detail ?? "", /Windows PC screen/);

    await assert.rejects(
      () => winService.createSession({ clientName: "Android Phone" }),
      /denied on the host Windows PC/i,
    );

    await assert.rejects(
      () => winService.captureFrame({ sessionId: session.id }),
      /Native screen capture requires macOS/i,
    );
  });
});
