import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { CreateAgentInputSchema } from "@sapbot/contracts";
import { WebSocket } from "ws";
import { SapBotOrchestrator } from "./runtime/orchestrator.js";
import { HostBridgeServer } from "./server/host-bridge-server.js";
import {
  computePcm16Rms,
  RealtimeVoiceService,
  splitIncrementalSpeechSentences,
} from "./services/realtime-voice-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { WorkspaceManager } from "./workspace/workspace-manager.js";

function makePcm16Tone(amplitude: number, samples = 320): Uint8Array {
  const buf = new Uint8Array(samples * 2);
  const view = new DataView(buf.buffer);
  const intAmp = Math.round(Math.max(-1, Math.min(1, amplitude)) * 32767);
  for (let i = 0; i < samples; i += 1) {
    view.setInt16(i * 2, i % 2 === 0 ? intAmp : -intAmp, true);
  }
  return buf;
}

describe("Wave 24B — Sub-Second Realtime Voice Session, VAD Barge-In & Shared Browser Take-Over", () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it("24B-1: computes PCM16 RMS accurately, triggers sub-second VAD barge-in, and splits streaming speech sentences", () => {
    const silence = makePcm16Tone(0);
    const loud = makePcm16Tone(0.25);
    assert.equal(computePcm16Rms(silence), 0);
    assert.ok(computePcm16Rms(loud) > 0.2);

    let stoppedCount = 0;
    const svc = new RealtimeVoiceService({
      stopSpeaking: () => {
        stoppedCount += 1;
      },
    });

    const session = svc.startSession({ agentId: "ag-1", vadThreshold: 0.04, bargeInEnabled: true });
    assert.equal(session.state, "listening");

    svc.setState(session.id, "speaking");
    const abortCtrl = new AbortController();
    svc.registerTurnAbortController(session.id, abortCtrl);

    // Quiet chunk should NOT barge in
    const quietRes = svc.ingestAudioChunk(session.id, silence);
    assert.equal(quietRes.bargedIn, false);
    assert.equal(stoppedCount, 0);
    assert.equal(abortCtrl.signal.aborted, false);

    // Loud speech chunk while speaking MUST immediately trigger barge-in & abort active turn
    const bargeRes = svc.ingestAudioChunk(session.id, loud);
    assert.equal(bargeRes.speechDetected, true);
    assert.equal(bargeRes.bargedIn, true);
    assert.equal(bargeRes.session?.state, "interrupted");
    assert.equal(bargeRes.session?.bargeInCount, 1);
    assert.equal(stoppedCount, 1);
    assert.equal(abortCtrl.signal.aborted, true);

    // Incremental sentence chunker produces first speakable sentence immediately
    const chunked = splitIncrementalSpeechSentences("Hello Rizky! I just checked the deployment status and ");
    assert.deepEqual(chunked.readySentences, ["Hello Rizky!"]);
    assert.equal(chunked.remainder, "I just checked the deployment status and ");
  });

  it("24B-2: exposes authenticated /api/voice/realtime/sessions REST and /ws/voice-realtime full-duplex WS with barge-in", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "sapbot-wave24b-"));
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const workspaceManager = new WorkspaceManager(path.join(dir, "workspace"));
    const orchestrator = new SapBotOrchestrator({ db, workspaceManager, routinePollMs: 0 });
    const server = new HostBridgeServer({ orchestrator, port: 0, host: "127.0.0.1" });
    const info = await server.start();
    cleanups.push(async () => {
      await server.stop();
      await orchestrator.dispose();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });

    const agent = orchestrator.createAgent(
      CreateAgentInputSchema.parse({
        name: "Voice Assistant",
        role: "Voice",
        accent: "cyan",
        providerId: "openai",
        model: "gpt-4o-mini",
      }),
    );

    const baseUrl = `http://127.0.0.1:${info.port}`;
    const headers = {
      Authorization: `Bearer ${info.token}`,
      "Content-Type": "application/json",
    };

    // Start session over REST
    const startRes = await fetch(`${baseUrl}/api/voice/realtime/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ agentId: agent.id, bargeInEnabled: true }),
    });
    assert.equal(startRes.status, 201);
    const { session } = (await startRes.json()) as { session: { id: string; state: string } };
    assert.equal(session.state, "listening");

    // Trigger barge-in over REST
    const bargeRes = await fetch(`${baseUrl}/api/voice/realtime/sessions/${session.id}/barge-in`, {
      method: "POST",
      headers,
    });
    assert.equal(bargeRes.status, 200);
    const { session: barged } = (await bargeRes.json()) as {
      session: { state: string; bargeInCount: number };
    };
    assert.equal(barged.state, "interrupted");
    assert.equal(barged.bargeInCount, 1);

    // Test full-duplex /ws/voice-realtime via ws-ticket
    const ticketRes = await fetch(`${baseUrl}/api/auth/ws-ticket`, { method: "POST", headers });
    const { ticket } = (await ticketRes.json()) as { ticket: string };

    const ws = new WebSocket(
      `ws://127.0.0.1:${info.port}/ws/voice-realtime?ticket=${encodeURIComponent(ticket)}`,
    );
    const received: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    ws.on("message", (raw) => {
      try {
        received.push(JSON.parse(String(raw)) as Record<string, unknown>);
      } catch {
        // ignore
      }
    });

    ws.send(JSON.stringify({ type: "session.start", agentId: agent.id, vadThreshold: 0.04 }));
    await new Promise((r) => setTimeout(r, 40));
    const ready = received.find((m) => m.type === "session.ready") as
      | { session?: { id: string } }
      | undefined;
    assert.ok(ready?.session?.id);

    ws.send(JSON.stringify({ type: "state.set", sessionId: ready.session.id, state: "speaking" }));
    await new Promise((r) => setTimeout(r, 30));
    const loudB64 = Buffer.from(makePcm16Tone(0.3)).toString("base64");
    ws.send(JSON.stringify({ type: "audio.chunk", sessionId: ready.session.id, pcm16Base64: loudB64 }));
    await new Promise((r) => setTimeout(r, 50));

    assert.ok(received.some((m) => m.type === "barge_in.ack"));
    ws.close();
  });

  it("24B-3: wires Shared Browser Take-Over 1-click toggle and fast 220ms takeover cadence in RemoteBrowserViewport", () => {
    const src = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../../../apps/desktop/src/renderer/src/components/inspector/RemoteBrowserViewport.tsx",
      ),
      "utf8",
    );
    assert.match(src, /window\.sapbot\.browserSetTakeover/);
    assert.match(src, /Hand Back to Agent/);
    assert.match(src, /Take Over Browser/);
    assert.match(src, /takeoverActive \? 220/);
  });
});
