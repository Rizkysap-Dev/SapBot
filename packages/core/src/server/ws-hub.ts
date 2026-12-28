import type http from "node:http";
import type { IncomingMessage } from "node:http";
import {
  encodeRemoteDesktopBinaryFrame,
  encodeRemoteDesktopBinaryFrameFromBytes,
  encodeRemoteDesktopVideoFrame,
  RemoteDesktopInputSchema,
  RemoteDesktopTargetSchema,
} from "@sapbot/contracts";
import { WebSocket, WebSocketServer } from "ws";
import type { SapBotOrchestrator } from "../runtime/orchestrator.js";
import { splitIncrementalSpeechSentences } from "../services/realtime-voice-service.js";
import type { BridgeAuthContext, BridgeAuthMiddleware } from "./auth-middleware.js";

const WS_AUTH_TIMEOUT_MS = 5000;
const WS_HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_WS_CLIENTS = 32;
const MAX_WS_CLIENTS_PER_IP = 8;
const MAX_PREAUTH_WS_CLIENTS = 12;
const MAX_PREAUTH_WS_CLIENTS_PER_IP = 4;
const MAX_PREAUTH_WS_FRAME_BYTES = 64 * 1024;
const MAX_RD_WS_CLIENTS = 4;
const MAX_VOICE_WS_CLIENTS = 4;
export const MAX_RD_SESSIONS = 4;
const RD_DISCONNECT_GRACE_MS = 60_000;

interface WsAuthMeta {
  authContext: BridgeAuthContext | null;
  viaTicket: boolean;
  releasePreAuthSlot?: (() => void) | null;
}

function rawDataByteLength(raw: WebSocket.RawData): number {
  if (Buffer.isBuffer(raw)) return raw.byteLength;
  if (raw instanceof ArrayBuffer) return raw.byteLength;
  if (Array.isArray(raw)) return raw.reduce((sum, buf) => sum + buf.byteLength, 0);
  return Buffer.byteLength(String(raw), "utf8");
}

export interface WsHubOptions {
  orchestrator: SapBotOrchestrator;
  auth: BridgeAuthMiddleware;
  isPaused: () => boolean;
}

/**
 * Manages the bridge WebSocket servers (`/ws`, `/ws/remote-desktop`, `/ws/mac-node`),
 * upgrade authentication, heartbeats, pre-auth slot limits, and orchestrator event fanout.
 */
export class BridgeWsHub {
  private readonly orchestrator: SapBotOrchestrator;
  private readonly auth: BridgeAuthMiddleware;
  private readonly isPaused: () => boolean;

  private wss: WebSocketServer | null = null;
  private rdWss: WebSocketServer | null = null;
  private macNodeWss: WebSocketServer | null = null;
  private voiceWss: WebSocketServer | null = null;
  private wsHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private eventSequence = 0;
  private readonly authenticatedWsClients = new Set<WebSocket>();
  private readonly wsDeviceIds = new WeakMap<WebSocket, string>();
  private readonly wsAliveMap = new WeakMap<WebSocket, boolean>();
  private readonly wsCountByIp = new Map<string, number>();
  private preAuthWsCount = 0;
  private readonly preAuthWsCountByIp = new Map<string, number>();
  private readonly activeRdSocketsBySession = new Map<string, number>();
  private readonly rdOrphanCleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private unsubscribeOrchestrator: (() => void) | null = null;

  constructor(options: WsHubOptions) {
    this.orchestrator = options.orchestrator;
    this.auth = options.auth;
    this.isPaused = options.isPaused;
  }

  attach(server: http.Server): void {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
    const rdWss = new WebSocketServer({ noServer: true, maxPayload: 1 * 1024 * 1024 });
    const macNodeWss = new WebSocketServer({ noServer: true, maxPayload: 12 * 1024 * 1024 });
    const voiceWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

    const trackWsLifecycle = (ws: WebSocket, clientIp: string): void => {
      this.wsAliveMap.set(ws, true);
      this.wsCountByIp.set(clientIp, (this.wsCountByIp.get(clientIp) ?? 0) + 1);
      ws.on("pong", () => {
        this.wsAliveMap.set(ws, true);
      });
      let decremented = false;
      const releaseIp = () => {
        if (decremented) return;
        decremented = true;
        const cur = this.wsCountByIp.get(clientIp) ?? 0;
        if (cur <= 1) {
          this.wsCountByIp.delete(clientIp);
        } else {
          this.wsCountByIp.set(clientIp, cur - 1);
        }
      };
      ws.once("close", releaseIp);
      ws.once("error", releaseIp);
    };

    const trackPreAuthSlot = (ws: WebSocket, clientIp: string): (() => void) => {
      this.preAuthWsCount += 1;
      this.preAuthWsCountByIp.set(clientIp, (this.preAuthWsCountByIp.get(clientIp) ?? 0) + 1);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        this.preAuthWsCount = Math.max(0, this.preAuthWsCount - 1);
        const cur = this.preAuthWsCountByIp.get(clientIp) ?? 0;
        if (cur <= 1) {
          this.preAuthWsCountByIp.delete(clientIp);
        } else {
          this.preAuthWsCountByIp.set(clientIp, cur - 1);
        }
      };
      ws.once("close", release);
      ws.once("error", release);
      return release;
    };

    this.wsHeartbeatTimer = setInterval(() => {
      for (const sockSet of [wss.clients, rdWss.clients, macNodeWss.clients, voiceWss.clients]) {
        for (const ws of sockSet) {
          if (ws.readyState !== WebSocket.OPEN) continue;
          if (this.wsAliveMap.get(ws) === false) {
            ws.terminate();
            continue;
          }
          this.wsAliveMap.set(ws, false);
          ws.ping();
        }
      }
    }, WS_HEARTBEAT_INTERVAL_MS);
    this.wsHeartbeatTimer.unref();

    server.on("upgrade", (req, socket, head) => {
      let reqUrl: URL;
      try {
        reqUrl = new URL(req.url ?? "/", "http://localhost");
      } catch {
        socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (!this.auth.isNetworkRouteAllowed(req)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      if (!this.auth.isTrustedWsOrigin(rawOrigin)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (this.isPaused()) {
        socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const bearerRate = this.auth.checkBearerRateLimit(req);
      if (!bearerRate.ok) {
        socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const clientIp = this.auth.getClientIp(req);
      const totalClients =
        wss.clients.size + rdWss.clients.size + macNodeWss.clients.size + voiceWss.clients.size;
      const ipClients = this.wsCountByIp.get(clientIp) ?? 0;
      if (totalClients >= MAX_WS_CLIENTS || ipClients >= MAX_WS_CLIENTS_PER_IP) {
        socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (reqUrl.searchParams.has("token")) {
        this.auth.recordBearerAuthResult(req, false);
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      // Support single-use ?ticket=, Authorization header on upgrade, OR first-frame { type: "auth", token | ticket }
      const presentedTicket = reqUrl.searchParams.get("ticket");
      let preAuthContext: BridgeAuthContext | null = null;
      let viaTicket = false;

      if (presentedTicket !== null) {
        preAuthContext = this.auth.consumeWsTicket(presentedTicket);
        if (!preAuthContext) {
          this.auth.recordBearerAuthResult(req, false);
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        viaTicket = true;
      } else {
        const presentedToken = this.auth.extractBearerToken(req, false);
        if (presentedToken) {
          preAuthContext = this.auth.resolveAuthContext(presentedToken, clientIp);
          if (!preAuthContext) {
            this.auth.recordBearerAuthResult(req, false);
            socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
            socket.destroy();
            return;
          }
        }
      }

      if (preAuthContext) {
        this.auth.recordBearerAuthResult(req, true);
      }

      if (reqUrl.pathname === "/ws/remote-desktop") {
        if (!preAuthContext) {
          this.auth.recordBearerAuthResult(req, false);
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        if (rdWss.clients.size >= MAX_RD_WS_CLIENTS) {
          socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        const authMeta: WsAuthMeta = {
          authContext: preAuthContext,
          viaTicket,
          releasePreAuthSlot: null,
        };
        rdWss.handleUpgrade(req, socket, head, (ws) => {
          trackWsLifecycle(ws, clientIp);
          rdWss.emit("connection", ws, req, authMeta);
        });
        return;
      }

      if (reqUrl.pathname === "/ws/voice-realtime") {
        if (!preAuthContext) {
          this.auth.recordBearerAuthResult(req, false);
          socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        if (voiceWss.clients.size >= MAX_VOICE_WS_CLIENTS) {
          socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        const authMeta: WsAuthMeta = {
          authContext: preAuthContext,
          viaTicket,
          releasePreAuthSlot: null,
        };
        voiceWss.handleUpgrade(req, socket, head, (ws) => {
          trackWsLifecycle(ws, clientIp);
          voiceWss.emit("connection", ws, req, authMeta);
        });
        return;
      }

      if (reqUrl.pathname !== "/ws" && reqUrl.pathname !== "/ws/mac-node") {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (!preAuthContext) {
        const preIpClients = this.preAuthWsCountByIp.get(clientIp) ?? 0;
        if (this.preAuthWsCount >= MAX_PREAUTH_WS_CLIENTS || preIpClients >= MAX_PREAUTH_WS_CLIENTS_PER_IP) {
          socket.write("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
      }

      if (reqUrl.pathname === "/ws") {
        wss.handleUpgrade(req, socket, head, (ws) => {
          trackWsLifecycle(ws, clientIp);
          const releasePreAuthSlot = preAuthContext ? null : trackPreAuthSlot(ws, clientIp);
          wss.emit("connection", ws, req, { authContext: preAuthContext, viaTicket, releasePreAuthSlot });
        });
        return;
      }

      if (reqUrl.pathname === "/ws/mac-node") {
        macNodeWss.handleUpgrade(req, socket, head, (ws) => {
          trackWsLifecycle(ws, clientIp);
          const releasePreAuthSlot = preAuthContext ? null : trackPreAuthSlot(ws, clientIp);
          macNodeWss.emit("connection", ws, req, {
            authContext: preAuthContext,
            viaTicket,
            releasePreAuthSlot,
          });
        });
      }
    });

    wss.on("connection", (ws: WebSocket, req: IncomingMessage, authMeta?: WsAuthMeta) => {
      this.handleEventSocketConnection(ws, req, authMeta);
    });

    macNodeWss.on("connection", (ws: WebSocket, req: IncomingMessage, authMeta?: WsAuthMeta) => {
      this.handleMacNodeConnection(ws, req, authMeta);
    });

    rdWss.on("connection", (ws: WebSocket, req: IncomingMessage, authMeta?: WsAuthMeta) => {
      void this.handleRemoteDesktopConnection(ws, req, authMeta).catch(() =>
        ws.close(1011, "Authentication failed"),
      );
    });

    voiceWss.on("connection", (ws: WebSocket, _req: IncomingMessage, authMeta?: WsAuthMeta) => {
      this.handleRealtimeVoiceConnection(ws, authMeta);
    });

    this.unsubscribeOrchestrator = this.orchestrator.subscribe((event) => {
      const payload = JSON.stringify({ ...event, sequence: ++this.eventSequence });
      for (const client of this.authenticatedWsClients) {
        if (client.readyState !== WebSocket.OPEN) continue;
        // Force a snapshot refresh instead of silently skipping terminal or control events.
        if (client.bufferedAmount > 1_048_576) {
          client.close(1013, "Resync required");
          continue;
        }
        client.send(payload);
      }
    });

    this.wss = wss;
    this.rdWss = rdWss;
    this.macNodeWss = macNodeWss;
    this.voiceWss = voiceWss;
  }

  private handleRealtimeVoiceConnection(ws: WebSocket, authMeta?: WsAuthMeta): void {
    if (authMeta?.authContext?.deviceId) {
      this.wsDeviceIds.set(ws, authMeta.authContext.deviceId);
    }
    let activeSessionId: string | null = null;
    let turnController: AbortController | null = null;
    let speechGeneration = 0;
    const sendJson = (payload: Record<string, unknown>) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount > 1_048_576) {
        turnController?.abort("backpressure");
        ws.close(1013, "Voice client is too slow");
        return;
      }
      ws.send(JSON.stringify(payload));
    };

    const runVoiceTurn = async (
      sessionId: string,
      directText: string,
      audio: string | undefined,
      abortCtrl: AbortController,
      turnSpeechGen: number,
    ) => {
      const stale = () =>
        abortCtrl.signal.aborted ||
        activeSessionId !== sessionId ||
        ws.readyState !== WebSocket.OPEN ||
        speechGeneration !== turnSpeechGen;
      if (stale()) return;
      const session = this.orchestrator.realtimeVoice.getSession(sessionId);
      if (!session || session.state === "closed") return;
      const startedAt = Date.now();

      const thinkingSession = this.orchestrator.realtimeVoice.setState(sessionId, "thinking");
      sendJson({ type: "session.state", session: thinkingSession });

      if (stale()) return;
      let transcript = directText;
      if (!transcript) {
        if (!audio) {
          this.orchestrator.realtimeVoice.setState(sessionId, "listening");
          sendJson({ type: "turn.error", sessionId, error: "No audio buffered for transcription." });
          return;
        }
        try {
          const stt = await this.orchestrator.transcribeAudio({
            audioBase64: audio,
            mimeType: "audio/wav",
            language: "auto",
          });
          if (stale()) return;
          transcript = stt.transcript.trim();
        } catch (err) {
          if (stale()) return;
          this.orchestrator.realtimeVoice.setState(sessionId, "listening");
          sendJson({
            type: "turn.error",
            sessionId,
            error: err instanceof Error ? err.message : "Voice transcription failed.",
          });
          return;
        }
      }

      if (!transcript) {
        const listeningSession = this.orchestrator.realtimeVoice.setState(sessionId, "listening");
        sendJson({ type: "transcript.final", sessionId, text: "" });
        sendJson({ type: "session.state", session: listeningSession });
        return;
      }

      sendJson({ type: "transcript.final", sessionId, text: transcript });

      if (stale()) return;

      let reply = "";
      try {
        reply = await this.orchestrator.runQuickPrompt(session.agentId, transcript, [], {
          threadId: session.threadId ?? undefined,
          signal: abortCtrl.signal,
        });
      } catch (err) {
        if (stale()) return;
        this.orchestrator.realtimeVoice.setState(sessionId, "listening");
        sendJson({
          type: "turn.error",
          sessionId,
          error: err instanceof Error ? err.message : "Agent voice turn failed.",
        });
        return;
      }

      if (stale()) {
        return;
      }

      this.orchestrator.realtimeVoice.recordTurnMetrics(sessionId, Date.now() - startedAt);
      const speakingSession = this.orchestrator.realtimeVoice.setState(sessionId, "speaking");
      sendJson({ type: "session.state", session: speakingSession });

      const { readySentences, remainder } = splitIncrementalSpeechSentences(reply);
      const chunks = [...readySentences, ...(remainder.trim() ? [remainder.trim()] : [])];
      for (let i = 0; i < chunks.length; i += 1) {
        if (stale()) {
          return;
        }
        const sentence = chunks[i] ?? "";
        if (!sentence) continue;
        let audioBase64: string | undefined;
        let mimeType: string | undefined;
        try {
          const synth = await this.orchestrator.synthesizeSpeechAudio(sentence);
          if (synth.ok && synth.audioBase64) {
            audioBase64 = synth.audioBase64;
            mimeType = synth.mimeType ?? undefined;
          }
        } catch {
          // Graceful text-only fallback when TTS provider is not configured
        }
        if (stale()) {
          return;
        }
        sendJson({
          type: "speech.chunk",
          sessionId,
          index: i,
          text: sentence,
          ...(audioBase64 ? { audioBase64, mimeType: mimeType ?? "audio/mpeg" } : {}),
        });
      }

      if (stale()) {
        return;
      }
      const doneSession = this.orchestrator.realtimeVoice.setState(sessionId, "listening");
      sendJson({ type: "turn.completed", sessionId, transcript, reply, session: doneSession });
    };

    // Keep at most one replacement while a cancelled transcription, prompt or synthesis settles.
    let running = false;
    let pending: (() => Promise<void>) | null = null;
    const drainTurns = async () => {
      if (running) return;
      running = true;
      try {
        while (pending) {
          const run = pending;
          pending = null;
          await run();
        }
      } finally {
        running = false;
      }
    };

    ws.on("message", (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(rawData)) as Record<string, unknown>;
      } catch {
        sendJson({ type: "error", error: "Malformed JSON message." });
        return;
      }

      const kind = typeof msg.type === "string" ? msg.type : "";
      if (kind === "session.start") {
        const agentId = typeof msg.agentId === "string" ? msg.agentId.trim() : "";
        if (!agentId) {
          sendJson({ type: "error", error: "agentId is required." });
          return;
        }
        if (activeSessionId) {
          this.orchestrator.closeRealtimeVoiceSession(activeSessionId);
        }
        const session = this.orchestrator.startRealtimeVoiceSession({
          agentId,
          threadId: typeof msg.threadId === "string" ? msg.threadId : null,
          bargeInEnabled: typeof msg.bargeInEnabled === "boolean" ? msg.bargeInEnabled : true,
          vadThreshold: typeof msg.vadThreshold === "number" ? msg.vadThreshold : undefined,
          sampleRateHz: typeof msg.sampleRateHz === "number" ? msg.sampleRateHz : undefined,
        });
        activeSessionId = session.id;
        sendJson({ type: "session.ready", session, standaloneSession: !session.threadId });
        return;
      }

      const requestedSessionId =
        typeof msg.sessionId === "string" && msg.sessionId.trim() ? msg.sessionId.trim() : "";
      if (requestedSessionId && requestedSessionId !== activeSessionId) {
        sendJson({ type: "error", error: "Session does not belong to this connection." });
        return;
      }
      const targetSessionId = activeSessionId;
      if (!targetSessionId) {
        sendJson({ type: "error", error: "No active realtime voice session." });
        return;
      }

      if (kind === "state.set") {
        const rawState = typeof msg.state === "string" ? msg.state : "";
        if (
          rawState === "listening" ||
          rawState === "thinking" ||
          rawState === "speaking" ||
          rawState === "interrupted"
        ) {
          const session = this.orchestrator.realtimeVoice.setState(targetSessionId, rawState);
          sendJson({ type: "session.state", session });
        }
        return;
      }

      if (kind === "barge_in") {
        speechGeneration += 1;
        const cancelTurn = !(msg.mode === "mute" || msg.cancelTurn === false);
        const session = this.orchestrator.realtimeVoice.triggerBargeIn(targetSessionId, { cancelTurn });
        sendJson({
          type: "barge_in.ack",
          mode: cancelTurn ? "cancel" : "mute",
          turnCancelled: cancelTurn,
          session,
        });
        return;
      }

      if (kind === "turn.cancel") {
        speechGeneration += 1;
        const session = this.orchestrator.realtimeVoice.triggerBargeIn(targetSessionId, { cancelTurn: true });
        sendJson({ type: "turn.cancelled", turnCancelled: true, session });
        return;
      }

      if (kind === "audio.chunk") {
        const b64 = typeof msg.pcm16Base64 === "string" ? msg.pcm16Base64 : "";
        if (!b64) return;
        const pcmBytes = Buffer.from(b64, "base64");
        const result = this.orchestrator.realtimeVoice.ingestAudioChunk(targetSessionId, pcmBytes);
        if (result.bargedIn) {
          speechGeneration += 1;
          sendJson({
            type: "barge_in.ack",
            mode: "cancel",
            turnCancelled: true,
            rms: result.rms,
            session: result.session,
          });
        } else if (result.speechDetected) {
          sendJson({ type: "vad.speech", rms: result.rms, sessionId: targetSessionId });
        }
        return;
      }

      if (kind === "audio.commit" || kind === "turn.commit") {
        if (ws.readyState !== WebSocket.OPEN) return;
        const text = typeof msg.text === "string" ? msg.text.trim() : "";
        const voice = this.orchestrator.realtimeVoice;
        const audio = text ? undefined : voice.drainWavBase64(targetSessionId)?.wavBase64;
        if (text) voice.clearAudioBuffer(targetSessionId);
        turnController?.abort("superseded");
        const controller = new AbortController();
        turnController = controller;
        voice.registerTurnAbortController(targetSessionId, controller);
        const generation = ++speechGeneration;
        pending = async () => {
          try {
            await runVoiceTurn(targetSessionId, text, audio, controller, generation);
          } catch {
            if (
              !controller.signal.aborted &&
              generation === speechGeneration &&
              activeSessionId === targetSessionId
            ) {
              voice.setState(targetSessionId, "listening");
              sendJson({ type: "turn.error", sessionId: targetSessionId, error: "Voice turn failed." });
            }
          } finally {
            if (turnController === controller) turnController = null;
          }
        };
        void drainTurns();
        return;
      }

      if (kind === "session.close") {
        const closed = this.orchestrator.closeRealtimeVoiceSession(targetSessionId);
        if (activeSessionId === targetSessionId) activeSessionId = null;
        sendJson({ type: "session.closed", sessionId: targetSessionId, closed });
      }
    });

    ws.on("close", () => {
      if (activeSessionId) {
        this.orchestrator.closeRealtimeVoiceSession(activeSessionId);
        activeSessionId = null;
      }
    });
  }

  private handleEventSocketConnection(ws: WebSocket, req: IncomingMessage, authMeta?: WsAuthMeta): void {
    const preAuth = authMeta?.authContext ?? null;
    let authenticated = Boolean(preAuth);
    let authTimer: ReturnType<typeof setTimeout> | null = null;

    if (authenticated) {
      if (preAuth?.deviceId) {
        this.wsDeviceIds.set(ws, preAuth.deviceId);
      }
      this.authenticatedWsClients.add(ws);
      if (authMeta?.viaTicket && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "auth.ok" }));
      }
    } else {
      authTimer = setTimeout(() => {
        if (!authenticated && ws.readyState === WebSocket.OPEN) {
          ws.close(4001, "Authentication timeout");
        }
      }, WS_AUTH_TIMEOUT_MS);
      authTimer.unref();
    }

    const cleanup = () => {
      authMeta?.releasePreAuthSlot?.();
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
      this.authenticatedWsClients.delete(ws);
    };

    ws.on("error", cleanup);
    ws.on("close", cleanup);
    ws.on("message", (raw) => {
      if (!authenticated) {
        if (rawDataByteLength(raw) > MAX_PREAUTH_WS_FRAME_BYTES) {
          authMeta?.releasePreAuthSlot?.();
          this.auth.recordBearerAuthResult(req, false);
          ws.close(1009, "Message too big");
          return;
        }
        const text = raw.toString("utf8");
        try {
          const parsed = JSON.parse(text) as { type?: unknown; token?: unknown; ticket?: unknown };
          if (parsed?.type === "auth" && !this.isPaused()) {
            const authCtx =
              typeof parsed.ticket === "string"
                ? this.auth.consumeWsTicket(parsed.ticket)
                : typeof parsed.token === "string"
                  ? this.auth.resolveAuthContext(parsed.token, this.auth.getClientIp(req))
                  : null;
            if (authCtx) {
              authMeta?.releasePreAuthSlot?.();
              this.auth.recordBearerAuthResult(req, true);
              authenticated = true;
              if (authTimer) {
                clearTimeout(authTimer);
                authTimer = null;
              }
              if (authCtx.deviceId) {
                this.wsDeviceIds.set(ws, authCtx.deviceId);
              }
              this.authenticatedWsClients.add(ws);
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "auth.ok" }));
              }
              return;
            }
          }
        } catch {
          // Fall through to close
        }
        authMeta?.releasePreAuthSlot?.();
        this.auth.recordBearerAuthResult(req, false);
        ws.close(4001, "Unauthorized");
        return;
      }

      const text = raw.toString("utf8");
      if (text === "ping") {
        ws.send("pong");
      }
    });
  }

  private handleMacNodeConnection(ws: WebSocket, req: IncomingMessage, authMeta?: WsAuthMeta): void {
    const preAuth = authMeta?.authContext ?? null;
    if (preAuth) {
      if (!this.auth.canAttachAsMacNode(preAuth)) {
        ws.close(4003, "Forbidden: mobile device tokens cannot register as Mac Node");
        return;
      }
      if (preAuth.deviceId) {
        this.wsDeviceIds.set(ws, preAuth.deviceId);
      }
      if (authMeta?.viaTicket && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "auth.ok" }));
      }
      this.orchestrator.macNodeHub.attachWebSocket(ws);
      return;
    }

    let attached = false;
    const authTimer = setTimeout(() => {
      authMeta?.releasePreAuthSlot?.();
      if (!attached && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, "Authentication timeout");
      }
    }, WS_AUTH_TIMEOUT_MS);
    authTimer.unref();

    const onAuthMessage = (raw: WebSocket.RawData) => {
      if (attached) return;
      if (rawDataByteLength(raw) > MAX_PREAUTH_WS_FRAME_BYTES) {
        authMeta?.releasePreAuthSlot?.();
        this.auth.recordBearerAuthResult(req, false);
        clearTimeout(authTimer);
        ws.removeListener("message", onAuthMessage);
        ws.close(1009, "Message too big");
        return;
      }
      const text = raw.toString("utf8");
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (parsed?.type === "auth" && !this.isPaused()) {
          const authCtx =
            typeof parsed.ticket === "string"
              ? this.auth.consumeWsTicket(parsed.ticket)
              : typeof parsed.token === "string"
                ? this.auth.resolveAuthContext(parsed.token, this.auth.getClientIp(req))
                : null;
          if (authCtx && this.auth.canAttachAsMacNode(authCtx)) {
            authMeta?.releasePreAuthSlot?.();
            this.auth.recordBearerAuthResult(req, true);
            if (authCtx.deviceId) {
              this.wsDeviceIds.set(ws, authCtx.deviceId);
            }
            attached = true;
            clearTimeout(authTimer);
            ws.removeListener("message", onAuthMessage);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "auth.ok" }));
            }
            this.orchestrator.macNodeHub.attachWebSocket(ws, {
              mode:
                parsed.mode === "off" || parsed.mode === "scoped" || parsed.mode === "full-access"
                  ? parsed.mode
                  : undefined,
              hostName: typeof parsed.hostName === "string" ? parsed.hostName : undefined,
              platform: typeof parsed.platform === "string" ? parsed.platform : undefined,
              arch: typeof parsed.arch === "string" ? parsed.arch : undefined,
              scopedFolders: Array.isArray(parsed.scopedFolders)
                ? parsed.scopedFolders.filter((x): x is string => typeof x === "string")
                : undefined,
              excludedFolders: Array.isArray(parsed.excludedFolders)
                ? parsed.excludedFolders.filter((x): x is string => typeof x === "string")
                : undefined,
              externalPolicy:
                parsed.externalPolicy === "ask" || parsed.externalPolicy === "block"
                  ? parsed.externalPolicy
                  : undefined,
              allowComputerUse:
                typeof parsed.allowComputerUse === "boolean" ? parsed.allowComputerUse : undefined,
              allowAppleAutomation:
                typeof parsed.allowAppleAutomation === "boolean" ? parsed.allowAppleAutomation : undefined,
              allowRemoteDesktopRelay:
                typeof parsed.allowRemoteDesktopRelay === "boolean"
                  ? parsed.allowRemoteDesktopRelay
                  : undefined,
            });
            return;
          }
        }
      } catch {
        // Fall through to close
      }
      authMeta?.releasePreAuthSlot?.();
      this.auth.recordBearerAuthResult(req, false);
      clearTimeout(authTimer);
      ws.removeListener("message", onAuthMessage);
      ws.close(4001, "Unauthorized");
    };

    ws.on("message", onAuthMessage);
    ws.once("close", () => {
      authMeta?.releasePreAuthSlot?.();
      clearTimeout(authTimer);
    });
    ws.once("error", () => {
      authMeta?.releasePreAuthSlot?.();
      clearTimeout(authTimer);
    });
  }

  private async handleRemoteDesktopConnection(
    ws: WebSocket,
    req: IncomingMessage,
    authMeta?: WsAuthMeta,
  ): Promise<void> {
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url ?? "/", "http://localhost");
    } catch {
      ws.close(1008, "Invalid URL");
      return;
    }

    const preAuth = authMeta?.authContext ?? null;
    if (preAuth?.deviceId) {
      this.wsDeviceIds.set(ws, preAuth.deviceId);
    }

    const headerPin =
      typeof req.headers["x-sapbot-admin-pin"] === "string" ? req.headers["x-sapbot-admin-pin"].trim() : "";
    if (preAuth && (headerPin || this.auth.hasActiveAdminUnlockSession(req, preAuth))) {
      if (headerPin) {
        // Keep early frames in the transport until the header PIN has been verified.
        ws.pause();
        const pinCheck = await this.auth.verifyAdminPinValue(
          req,
          headerPin,
          "Remote Desktop WebSocket stream",
        );
        ws.resume();
        if (ws.readyState !== WebSocket.OPEN || this.isPaused()) {
          ws.close(4003, "Stream unavailable");
          return;
        }
        if (!pinCheck.ok) {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "error", error: pinCheck.error }));
          }
          ws.close(4003, "Admin PIN required");
          return;
        }
      }
      if (authMeta?.viaTicket && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "auth.ok" }));
      }
      this.#attachRemoteDesktopSocket(ws, reqUrl);
      return;
    }

    let attached = false;
    const authTimer = setTimeout(() => {
      if (!attached && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, "Authentication timeout");
      }
    }, WS_AUTH_TIMEOUT_MS);
    authTimer.unref();

    const onAuthMessage = async (raw: WebSocket.RawData) => {
      if (attached) return;
      ws.removeListener("message", onAuthMessage);
      if (rawDataByteLength(raw) > MAX_PREAUTH_WS_FRAME_BYTES) {
        this.auth.recordBearerAuthResult(req, false);
        clearTimeout(authTimer);
        ws.removeListener("message", onAuthMessage);
        ws.close(1009, "Message too big");
        return;
      }
      const text = raw.toString("utf8");
      try {
        const parsed = JSON.parse(text) as {
          type?: unknown;
          token?: unknown;
          ticket?: unknown;
          adminPin?: unknown;
        };
        if (parsed?.type === "auth" && !this.isPaused()) {
          const authCtx =
            preAuth ??
            (typeof parsed.ticket === "string"
              ? this.auth.consumeWsTicket(parsed.ticket)
              : typeof parsed.token === "string"
                ? this.auth.resolveAuthContext(parsed.token, this.auth.getClientIp(req))
                : null);
          if (authCtx) {
            this.auth.recordBearerAuthResult(req, true);
            if (authCtx.deviceId) {
              this.wsDeviceIds.set(ws, authCtx.deviceId);
            }
            const suppliedPin = typeof parsed.adminPin === "string" ? parsed.adminPin.trim() : headerPin;
            const sessionAuthorized = !suppliedPin && this.auth.hasActiveAdminUnlockSession(req, authCtx);
            if (!sessionAuthorized) {
              const pinCheck = await this.auth.verifyAdminPinValue(
                req,
                suppliedPin,
                "Remote Desktop WebSocket stream",
              );
              if (ws.readyState !== WebSocket.OPEN || this.isPaused()) {
                ws.close(4003, "Stream unavailable");
                return;
              }
              if (!pinCheck.ok) {
                clearTimeout(authTimer);
                ws.removeListener("message", onAuthMessage);
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: "error", error: pinCheck.error }));
                }
                ws.close(4003, "Admin PIN required");
                return;
              }
            }
            attached = true;
            clearTimeout(authTimer);
            ws.removeListener("message", onAuthMessage);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "auth.ok" }));
            }
            this.#attachRemoteDesktopSocket(ws, reqUrl);
            return;
          }
        }
      } catch {
        // Fall through to close
      }
      this.auth.recordBearerAuthResult(req, false);
      clearTimeout(authTimer);
      ws.removeListener("message", onAuthMessage);
      ws.close(4001, "Unauthorized");
    };

    ws.on("message", onAuthMessage);
    ws.once("close", () => clearTimeout(authTimer));
    ws.once("error", () => clearTimeout(authTimer));
  }

  #attachRemoteDesktopSocket(ws: WebSocket, reqUrl: URL): void {
    const sessionId = reqUrl.searchParams.get("sessionId") ?? undefined;
    const encodingParam = reqUrl.searchParams.get("encoding");
    const useH264 = encodingParam === "h264";
    const useBinaryFrames = encodingParam === "binary";
    const useBinaryFallback = useH264 || useBinaryFrames;
    const rawTarget = reqUrl.searchParams.get("target") ?? undefined;
    const targetParse = rawTarget ? RemoteDesktopTargetSchema.safeParse(rawTarget) : null;
    if (targetParse && !targetParse.success) {
      ws.send(JSON.stringify({ type: "error", error: "Invalid Remote Desktop target." }));
      ws.close(4000, "Invalid target");
      return;
    }
    const target = targetParse?.success ? targetParse.data : undefined;
    const sessionTarget = sessionId ? this.orchestrator.getRemoteDesktopSessionTarget(sessionId) : undefined;
    const effectiveTarget =
      target ?? sessionTarget ?? (this.orchestrator.macNodeHub.canRelayRemoteDesktop() ? "mac-node" : "host");
    if (effectiveTarget === "host" && !this.orchestrator.getServerSettings().remoteDesktopEnabled) {
      ws.send(JSON.stringify({ type: "error", error: "Remote Desktop is disabled in Server Settings." }));
      ws.close(4003, "Remote Desktop disabled");
      return;
    }

    let session: ReturnType<typeof this.orchestrator.remoteDesktop.requireAuthorizedSession>;
    try {
      session = this.orchestrator.remoteDesktop.requireAuthorizedSession(
        sessionId,
        this.orchestrator.getServerSettings().remoteControlRequireApproval,
      );
    } catch {
      ws.send(
        JSON.stringify({
          type: "error",
          error: "Active approved Remote Desktop session is required.",
        }),
      );
      ws.close(4003, "Approval required");
      return;
    }

    if (sessionId) {
      this.clearOrphanCleanupTimer(sessionId);
      this.activeRdSocketsBySession.set(sessionId, (this.activeRdSocketsBySession.get(sessionId) ?? 0) + 1);
    }

    let displayId = reqUrl.searchParams.get("displayId") ?? session?.displayId;
    let fps = Math.min(30, Math.max(1, Number(reqUrl.searchParams.get("fps") ?? session?.fps ?? 4) || 4));
    let maxWidth = Math.min(
      3840,
      Math.max(320, Number(reqUrl.searchParams.get("maxWidth") ?? session?.maxWidth ?? 1024) || 1024),
    );

    let inflight = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let persistentUnsub: (() => void) | null = null;
    let persistentActive = false;
    let persistentStartSeq = 0;
    let h264WaitingForKeyframe = useH264;
    let consecutiveFrameErrors = 0;
    let lastFrameError = "";
    let cleanedUp = false;

    const stopPersistent = () => {
      persistentStartSeq += 1;
      persistentActive = false;
      if (persistentUnsub) {
        const unsub = persistentUnsub;
        persistentUnsub = null;
        unsub();
      }
    };

    const stopLoop = () => {
      stopPersistent();
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (cleanedUp) return;
      cleanedUp = true;
      if (sessionId) {
        const remaining = (this.activeRdSocketsBySession.get(sessionId) ?? 1) - 1;
        if (remaining <= 0) {
          this.activeRdSocketsBySession.delete(sessionId);
          const orphanTimer = setTimeout(() => {
            this.rdOrphanCleanupTimers.delete(sessionId);
            if ((this.activeRdSocketsBySession.get(sessionId) ?? 0) === 0) {
              this.orchestrator.closeRemoteDesktopSession(sessionId);
            }
          }, RD_DISCONNECT_GRACE_MS);
          orphanTimer.unref();
          this.rdOrphanCleanupTimers.set(sessionId, orphanTimer);
        } else {
          this.activeRdSocketsBySession.set(sessionId, remaining);
        }
      }
    };

    const pushFrame = async () => {
      if (inflight || ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount > 1_048_576) return;
      inflight = true;
      try {
        const frame = await this.orchestrator.captureRemoteDesktopFrame({
          displayId,
          maxWidth,
          sessionId,
          target: effectiveTarget,
        });
        consecutiveFrameErrors = 0;
        lastFrameError = "";
        if (ws.readyState === WebSocket.OPEN) {
          if (useBinaryFallback) {
            ws.send(encodeRemoteDesktopBinaryFrame(frame), { binary: true });
          } else {
            ws.send(JSON.stringify({ type: "frame", frame }));
          }
        }
      } catch (err) {
        consecutiveFrameErrors += 1;
        const message = err instanceof Error ? err.message : "Remote Desktop frame error";
        lastFrameError = message;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "error", error: message }));
        }
        if (consecutiveFrameErrors >= 5) {
          stopLoop();
          if (ws.readyState === WebSocket.OPEN) {
            const safeReason =
              lastFrameError && Buffer.byteLength(lastFrameError, "utf8") <= 115
                ? lastFrameError
                : lastFrameError
                  ? `${lastFrameError.slice(0, 95)}...`
                  : "Remote desktop stream failed";
            ws.close(4004, safeReason);
          }
        }
      } finally {
        inflight = false;
      }
    };

    const restartPollingLoop = () => {
      stopPersistent();
      if (timer) clearInterval(timer);
      timer = setInterval(
        () => {
          void pushFrame();
        },
        Math.max(33, Math.round(1000 / fps)),
      );
      timer.unref();
    };

    const startStream = async () => {
      if (cleanedUp || ws.readyState !== WebSocket.OPEN) return;
      const canPersistent =
        (useH264 || useBinaryFrames) &&
        this.orchestrator.canUsePersistentRemoteDesktopStream(effectiveTarget, sessionId);
      if (!canPersistent) {
        restartPollingLoop();
        void pushFrame();
        return;
      }

      stopPersistent();
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      const seqToken = persistentStartSeq;
      const codec = useH264 ? "h264" : "jpeg";
      h264WaitingForKeyframe = useH264;

      try {
        const unsub = await this.orchestrator.subscribePersistentRemoteDesktopStream({
          displayId,
          fps,
          maxWidth,
          codec,
          sessionId,
          target: effectiveTarget,
          onPacket: (packet) => {
            if (cleanedUp || seqToken !== persistentStartSeq || ws.readyState !== WebSocket.OPEN) return;
            if (packet.codec === "h264") {
              if (ws.bufferedAmount > 1_048_576) {
                h264WaitingForKeyframe = true;
                return;
              }
              if (h264WaitingForKeyframe && !packet.keyframe) {
                return;
              }
              h264WaitingForKeyframe = false;
              ws.send(
                encodeRemoteDesktopVideoFrame(
                  {
                    codec: "h264",
                    keyframe: packet.keyframe,
                    seq: packet.seq,
                    displayId: packet.displayId,
                    width: packet.width,
                    height: packet.height,
                    timestamp: packet.timestamp,
                  },
                  packet.payload,
                ),
                { binary: true },
              );
              return;
            }

            if (ws.bufferedAmount > 1_048_576) return;
            ws.send(
              encodeRemoteDesktopBinaryFrameFromBytes(
                {
                  displayId: packet.displayId,
                  width: packet.width,
                  height: packet.height,
                  timestamp: packet.timestamp,
                },
                packet.payload,
              ),
              { binary: true },
            );
          },
          onError: () => {
            if (cleanedUp || seqToken !== persistentStartSeq || ws.readyState !== WebSocket.OPEN) return;
            restartPollingLoop();
            void pushFrame();
          },
        });

        if (cleanedUp || seqToken !== persistentStartSeq || ws.readyState !== WebSocket.OPEN) {
          unsub();
          return;
        }
        persistentUnsub = unsub;
        persistentActive = true;
      } catch {
        if (!cleanedUp && seqToken === persistentStartSeq) {
          restartPollingLoop();
          void pushFrame();
        }
      }
    };

    void startStream();

    ws.on("message", (raw) => {
      const text = raw.toString("utf8");
      if (text === "ping") {
        ws.send("pong");
        return;
      }
      void (async () => {
        try {
          const msg = JSON.parse(text) as Record<string, unknown>;
          if (msg.type === "setParams") {
            let nextDisplayId = displayId;
            if (typeof msg.displayId === "string" && msg.displayId.trim()) {
              const trimmedDisplay = msg.displayId.trim();
              if (!/^[a-zA-Z0-9_-]{1,64}$/.test(trimmedDisplay)) {
                throw new Error("Invalid displayId");
              }
              nextDisplayId = trimmedDisplay;
            }
            const nextFps =
              typeof msg.fps === "number" && Number.isFinite(msg.fps)
                ? Math.min(30, Math.max(1, Math.round(msg.fps)))
                : fps;
            const nextMaxWidth =
              typeof msg.maxWidth === "number" && Number.isFinite(msg.maxWidth)
                ? Math.min(3840, Math.max(320, Math.round(msg.maxWidth)))
                : maxWidth;
            const paramsChanged = nextDisplayId !== displayId || nextFps !== fps || nextMaxWidth !== maxWidth;
            if (sessionId) {
              await this.orchestrator.updateRemoteDesktopStreamParams(
                sessionId,
                {
                  displayId: nextDisplayId,
                  fps: nextFps,
                  maxWidth: nextMaxWidth,
                },
                effectiveTarget,
              );
            }
            displayId = nextDisplayId;
            fps = nextFps;
            maxWidth = nextMaxWidth;
            if (persistentActive) {
              if (paramsChanged) {
                await startStream();
              }
            } else {
              restartPollingLoop();
              await pushFrame();
            }
            return;
          }

          const input = RemoteDesktopInputSchema.parse({
            ...msg,
            sessionId,
            target: effectiveTarget,
          });
          const result = await this.orchestrator.dispatchRemoteDesktopInput(input);
          this.orchestrator.notifyRemoteDesktopInputActivity();
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ack", ok: result.ok, result }));
          }
        } catch (err) {
          if (ws.readyState === WebSocket.OPEN) {
            const message = err instanceof Error ? err.message : "Invalid control packet";
            ws.send(JSON.stringify({ type: "error", error: message }));
          }
        }
      })();
    });

    ws.on("error", stopLoop);
    ws.on("close", stopLoop);
  }

  clearOrphanCleanupTimer(sessionId: string): void {
    const timer = this.rdOrphanCleanupTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.rdOrphanCleanupTimers.delete(sessionId);
    }
  }

  closeAllSockets(code: number, reason: string): void {
    if (this.wss) {
      for (const client of this.wss.clients) {
        client.close(code, reason);
      }
    }
    this.authenticatedWsClients.clear();
    if (this.rdWss) {
      for (const client of this.rdWss.clients) {
        client.close(code, reason);
      }
    }
    if (this.macNodeWss) {
      for (const client of this.macNodeWss.clients) {
        client.close(code, reason);
      }
    }
    if (this.voiceWss) {
      for (const client of this.voiceWss.clients) {
        client.close(code, reason);
      }
    }
    this.orchestrator.remoteDesktop.closeAllSessions();
    this.orchestrator.realtimeVoice.closeAllSessions();
  }

  disconnectDeviceSockets(deviceId: string, reason = "Device session revoked"): void {
    if (this.wss) {
      for (const client of this.wss.clients) {
        if (this.wsDeviceIds.get(client) === deviceId) {
          this.authenticatedWsClients.delete(client);
          client.close(4001, reason);
        }
      }
    }
    if (this.rdWss) {
      for (const client of this.rdWss.clients) {
        if (this.wsDeviceIds.get(client) === deviceId) {
          client.close(4001, reason);
        }
      }
    }
    if (this.macNodeWss) {
      for (const client of this.macNodeWss.clients) {
        if (this.wsDeviceIds.get(client) === deviceId) {
          client.close(4001, reason);
        }
      }
    }
    if (this.voiceWss) {
      for (const client of this.voiceWss.clients) {
        if (this.wsDeviceIds.get(client) === deviceId) {
          client.close(4001, reason);
        }
      }
    }
  }

  stop(): void {
    if (this.wsHeartbeatTimer) {
      clearInterval(this.wsHeartbeatTimer);
      this.wsHeartbeatTimer = null;
    }

    for (const timer of this.rdOrphanCleanupTimers.values()) {
      clearTimeout(timer);
    }
    this.rdOrphanCleanupTimers.clear();
    this.activeRdSocketsBySession.clear();
    this.wsCountByIp.clear();
    this.preAuthWsCount = 0;
    this.preAuthWsCountByIp.clear();

    if (this.unsubscribeOrchestrator) {
      this.unsubscribeOrchestrator();
      this.unsubscribeOrchestrator = null;
    }

    const stopWsServer = (server: WebSocketServer | null): null => {
      if (!server) return null;
      for (const client of server.clients) {
        try {
          client.close(1000, "Server stopping");
        } catch {
          // Ignore close errors during shutdown
        }
        const timer = setTimeout(() => {
          try {
            if (client.readyState !== WebSocket.CLOSED) {
              client.terminate();
            }
          } catch {
            // Ignore terminate errors
          }
        }, 120);
        timer.unref?.();
      }
      try {
        server.close();
      } catch {
        // Ignore server close errors
      }
      return null;
    };

    this.wss = stopWsServer(this.wss);
    this.authenticatedWsClients.clear();
    this.rdWss = stopWsServer(this.rdWss);
    this.macNodeWss = stopWsServer(this.macNodeWss);
    this.voiceWss = stopWsServer(this.voiceWss);
    this.orchestrator.remoteDesktop.closeAllSessions();
  }
}
