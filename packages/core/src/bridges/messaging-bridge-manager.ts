import { createHmac, createPublicKey, randomUUID, timingSafeEqual, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { MessagingBridge } from "@sapbot/contracts";
import WebSocket from "ws";
import { safePublicFetch } from "../tools/network-security.js";
import { splitBridgeMessageChunks } from "./chunking.js";
import { WhatsAppBaileysSession, type WhatsAppSessionCallbacks } from "./whatsapp-baileys-session.js";

export interface WhatsAppSessionLike {
  start(): Promise<void>;
  stop(logout?: boolean): Promise<void>;
  getQrDataUrl(): string | null;
  sendTextOrMedia(
    rawTarget: string,
    text: string,
    attachmentPaths?: string[],
  ): Promise<{ ok: boolean; error: string | null }>;
}

export { splitBridgeMessageChunks } from "./chunking.js";

export interface IncomingBridgeAttachment {
  filePath: string;
  fileName: string;
  mimeType: string;
  isVoiceNote?: boolean;
}

export interface IncomingBridgeMessage {
  bridge: MessagingBridge;
  senderName: string;
  chatId: string;
  text: string;
  attachments?: IncomingBridgeAttachment[];
  callbackData?: string;
}

export async function pruneStaleBridgeMediaTempFiles(
  maxAgeMs = 24 * 60 * 60 * 1000,
  mediaDir = path.join(os.tmpdir(), "sapbot-bridge-media"),
): Promise<number> {
  if (!existsSync(mediaDir)) return 0;
  let removed = 0;
  const now = Date.now();
  try {
    const entries = await readdir(mediaDir);
    for (const entry of entries) {
      const fullPath = path.join(mediaDir, entry);
      try {
        const info = await stat(fullPath);
        if (info.isFile() && now - info.mtimeMs > maxAgeMs) {
          await rm(fullPath, { force: true });
          removed += 1;
        }
      } catch {
        // Ignore racing deletions
      }
    }
  } catch {
    // Ignore unreadable temp directory
  }
  return removed;
}

export interface BridgeInteractivePrompt {
  interactionId: string;
  title: string;
  summary: string;
  approveLabel?: string;
  denyLabel?: string;
}

interface DiscordGatewayState {
  ws: WebSocket;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
  seq: number | null;
  botUserId: string | null;
  awaitingHeartbeatAck: boolean;
}

interface DiscordResumeInfo {
  sessionId: string;
  seq: number;
  resumeGatewayUrl: string;
  botUserId: string | null;
}

function extractPrimaryBridgeToken(raw: string | null | undefined): string | null {
  return (
    raw
      ?.split(/[|,\s;]+/)
      .map((part) => part.trim())
      .filter(Boolean)[0] ?? null
  );
}

const BRIDGE_HTTP_TIMEOUT_MS = 15_000;
const BRIDGE_TELEGRAM_LONG_POLL_TIMEOUT_SEC = 20;
const BRIDGE_TELEGRAM_LONG_POLL_ABORT_MS = 26_000;
const BRIDGE_MEDIA_TIMEOUT_MS = 30_000;
const MAX_RECONNECT_BACKOFF_MS = 60_000;
const MAX_TELEGRAM_MEDIA_BYTES = 50 * 1024 * 1024;
const MAX_DISCORD_MEDIA_BYTES = 25 * 1024 * 1024;
const MAX_SLACK_MEDIA_BYTES = 50 * 1024 * 1024;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export function normalizeBridgeSenderId(raw: string): string {
  return raw.trim().replace(/^@/u, "").toLowerCase();
}

export function matchesAllowedSender(
  allowedSenders: string[],
  ...candidates: Array<string | null | undefined>
): boolean {
  const entries = allowedSenders.map(normalizeBridgeSenderId).filter(Boolean);
  if (entries.length === 0) return true;
  const cleanCandidates = candidates
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .map(normalizeBridgeSenderId)
    .filter(Boolean);
  return cleanCandidates.some((c) => entries.includes(c));
}

export function verifyDiscordEd25519Signature(
  candidateKeys: string[],
  timestamp: string | null,
  signatureHex: string | null,
  rawBody: string,
): boolean {
  if (!timestamp || !signatureHex || !/^[0-9a-f]{128}$/i.test(signatureHex)) {
    return false;
  }
  const message = Buffer.from(`${timestamp}${rawBody}`, "utf8");
  const signature = Buffer.from(signatureHex, "hex");
  for (const rawKey of candidateKeys) {
    const trimmed = rawKey.trim();
    if (!trimmed) continue;
    try {
      const keyObj = /^[0-9a-f]{64}$/i.test(trimmed)
        ? createPublicKey({
            key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(trimmed, "hex")]),
            format: "der",
            type: "spki",
          })
        : trimmed.includes("BEGIN PUBLIC KEY")
          ? createPublicKey(trimmed)
          : null;
      if (keyObj && verify(null, message, keyObj, signature)) {
        return true;
      }
    } catch {
      // Ignore keys in other formats (e.g. bot token or shared secret in combined field)
    }
  }
  return false;
}

async function readBoundedBridgeFile(
  filePath: string,
  maxBytes: number,
  platformLabel: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const info = await stat(filePath);
  if (!info.isFile()) {
    throw new Error(`Attachment "${path.basename(filePath)}" is not a regular file.`);
  }
  if (info.size > maxBytes) {
    throw new Error(
      `Attachment "${path.basename(filePath)}" exceeds ${Math.round(maxBytes / (1024 * 1024))}MB ${platformLabel} limit.`,
    );
  }
  return new Uint8Array(await readFile(filePath));
}

function computeBackoffMs(failures: number): number {
  return Math.min(MAX_RECONNECT_BACKOFF_MS, 5_000 * 2 ** Math.min(Math.max(0, failures - 1), 4));
}

function redactBridgeSecrets(message: string): string {
  return message
    .replace(/\/bot[^\s/]+/gi, "/bot[REDACTED]")
    .replace(/\b(?:xapp|xoxb|xoxp)-[A-Za-z0-9-]+/g, "[REDACTED_TOKEN]");
}

export function isAllowedWhatsAppChat(
  allowedChatId: string | null | undefined,
  chatId: string,
  altChatId?: string,
): boolean {
  const allowed = allowedChatId?.trim();
  if (!allowed) return true;

  const candidates = [chatId, altChatId].filter((v): v is string => Boolean(v?.trim()));
  const cleanAllowed = allowed.replace(/:\d+(?=@)/, "").toLowerCase();
  const allowedDigits = cleanAllowed.replace(/[^\d]/g, "");

  return candidates.some((raw) => {
    const normalizedChat = raw
      .trim()
      .replace(/:\d+(?=@)/, "")
      .toLowerCase();
    if (cleanAllowed === normalizedChat) return true;
    if (allowed.includes("@")) return false;
    if (normalizedChat.endsWith("@g.us")) return false;
    const chatDigits = normalizedChat.replace(/@.*$/, "").replace(/[^\d]/g, "");
    return allowedDigits.length > 0 && allowedDigits === chatDigits;
  });
}

export function isAllowedWhatsAppSender(
  allowedSenders: string[],
  chatId: string,
  senderJid?: string,
  senderAltJid?: string,
): boolean {
  const entries = allowedSenders.map((s) => s.trim()).filter(Boolean);
  if (entries.length === 0) return true;

  const candidates = [senderJid, senderAltJid, chatId].filter((v): v is string => Boolean(v?.trim()));
  const isGroupJid = chatId.trim().toLowerCase().endsWith("@g.us");

  return candidates.some((rawIdentity) => {
    const normalizedJid = rawIdentity
      .trim()
      .replace(/:\d+(?=@)/, "")
      .toLowerCase();
    const candidateIsGroup = normalizedJid.endsWith("@g.us");
    const identityDigits = normalizedJid.replace(/@.*$/, "").replace(/[^\d]/g, "");

    return entries.some((entry) => {
      const clean = entry.replace(/:\d+(?=@)/, "").toLowerCase();
      if (clean === normalizedJid) return true;
      if (entry.includes("@") || candidateIsGroup || (isGroupJid && !senderJid && !senderAltJid)) {
        return false;
      }
      const entryDigits = clean.replace(/[^\d]/g, "");
      return entryDigits.length > 0 && entryDigits === identityDigits;
    });
  });
}

export class MessagingBridgeManager {
  private readonly telegramOffsets = new Map<string, number>();
  private readonly telegramChatQueues = new Map<string, Promise<void>>();
  private readonly telegramBackoff = new Map<string, { failures: number; retryAfter: number }>();
  private readonly telegramFatalErrors = new Map<string, string>();
  private readonly whatsappSessions = new Map<string, WhatsAppSessionLike>();
  private readonly whatsappQrs = new Map<string, string | null>();
  private readonly whatsappOpLocks = new Map<string, Promise<void>>();
  private readonly whatsappReconnectRetryAfter = new Map<string, number>();
  private readonly whatsappSessionFactory: (
    authDir: string,
    callbacks: WhatsAppSessionCallbacks,
  ) => WhatsAppSessionLike;
  private readonly discordGateways = new Map<string, DiscordGatewayState>();
  private readonly discordBackoff = new Map<string, { failures: number; retryAfter: number }>();
  private readonly discordResumeState = new Map<string, DiscordResumeInfo>();
  private readonly discordFatalErrors = new Map<string, string>();
  private readonly discordGatewayTokens = new Map<string, string>();
  private readonly slackSockets = new Map<string, WebSocket>();
  private readonly slackPingTimers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly slackConnecting = new Set<string>();
  private readonly slackBackoff = new Map<string, { failures: number; retryAfter: number }>();
  private readonly slackFatalErrors = new Map<string, string>();
  private readonly slackSocketTokens = new Map<string, string>();
  private readonly slackRecentEventKeys = new Set<string>();
  private readonly telegramWebhookCleared = new Map<string, string>();
  private readonly pollingTelegramBridgeIds = new Set<string>();
  private readonly inboundChatQueues = new Map<string, Promise<void>>();
  private syncInFlight: Promise<void> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private telegramPolling = false;
  private stopped = false;
  private readonly authRootDir: string;

  constructor(
    private readonly getActiveBridges: () => Array<{
      bridge: MessagingBridge;
      botToken: string | null;
    }>,
    private readonly onIncomingMessage: (msg: IncomingBridgeMessage) => Promise<string | null>,
    private readonly onBridgeStatus: (
      bridgeId: string,
      status: "active" | "idle" | "error" | "awaiting_qr",
      lastError: string | null,
      connectedIdentity?: string | null,
    ) => void,
    authRootDir?: string,
    private readonly offsetStore?: {
      get: (bridgeId: string) => number | undefined;
      set: (bridgeId: string, offset: number) => void;
    },
    whatsappSessionFactory?: (authDir: string, callbacks: WhatsAppSessionCallbacks) => WhatsAppSessionLike,
    private readonly onOutboundRetryEnqueue?: (input: {
      bridgeId: string;
      chatId: string;
      content: string;
      error: string;
      attachmentPaths?: string[];
    }) => void,
  ) {
    this.authRootDir = authRootDir ?? path.join(os.homedir(), ".sapbot", "bridges");
    this.whatsappSessionFactory =
      whatsappSessionFactory ?? ((authDir, callbacks) => new WhatsAppBaileysSession(authDir, callbacks));
  }

  getQrDataUrl(bridgeId: string): string | null {
    return this.whatsappQrs.get(bridgeId) ?? this.whatsappSessions.get(bridgeId)?.getQrDataUrl() ?? null;
  }

  start(pollIntervalMs = 5_000): void {
    this.stopped = false;
    void pruneStaleBridgeMediaTempFiles().catch(() => {});
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        void this.tickLiveBridges().catch((err) => {
          console.error("[SapBot] Messaging bridge tick failed:", err);
        });
      }, pollIntervalMs);
      this.pollTimer.unref();
    }
    void this.syncLiveConnections().catch((err) => {
      console.error("[SapBot] Messaging bridge sync failed:", err);
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const session of this.whatsappSessions.values()) {
      void session.stop(false).catch(() => {});
    }
    this.whatsappSessions.clear();
    this.whatsappQrs.clear();
    this.whatsappReconnectRetryAfter.clear();
    this.telegramChatQueues.clear();
    this.telegramUpdateStates.clear();
    this.telegramBackoff.clear();
    this.telegramOffsets.clear();
    this.telegramFatalErrors.clear();
    for (const gw of this.discordGateways.values()) {
      if (gw.heartbeatTimer) clearInterval(gw.heartbeatTimer);
      gw.ws.removeAllListeners();
      gw.ws.close();
    }
    this.discordGateways.clear();
    this.discordBackoff.clear();
    this.discordResumeState.clear();
    this.discordFatalErrors.clear();
    this.discordGatewayTokens.clear();
    for (const timer of this.slackPingTimers.values()) {
      clearInterval(timer);
    }
    this.slackPingTimers.clear();
    for (const sock of this.slackSockets.values()) {
      sock.removeAllListeners();
      sock.close();
    }
    this.slackSockets.clear();
    this.slackConnecting.clear();
    this.slackBackoff.clear();
    this.slackFatalErrors.clear();
    this.slackSocketTokens.clear();
    this.slackRecentEventKeys.clear();
    this.telegramWebhookCleared.clear();
    this.pollingTelegramBridgeIds.clear();
    this.inboundChatQueues.clear();
  }

  private enqueueInboundChatTask(queueKey: string, task: () => Promise<void>): void {
    const prev = this.inboundChatQueues.get(queueKey) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(task)
      .finally(() => {
        if (this.inboundChatQueues.get(queueKey) === next) {
          this.inboundChatQueues.delete(queueKey);
        }
      });
    this.inboundChatQueues.set(queueKey, next);
  }

  private async tickLiveBridges(): Promise<void> {
    if (this.stopped) return;
    // Sync Discord/Slack/WhatsApp live connections independently of Telegram 20s long-polling.
    void this.syncLiveConnections().catch(() => {});
    if (this.polling) return;
    this.polling = true;
    try {
      await this.pollTelegramBridges();
    } catch (err) {
      console.error("[SapBot] Telegram poll failed:", err);
    } finally {
      this.polling = false;
    }
  }

  async syncLiveConnections(): Promise<void> {
    if (this.stopped) return;
    if (this.syncInFlight) {
      return this.syncInFlight;
    }
    const run = this.#doSyncLiveConnections().finally(() => {
      if (this.syncInFlight === run) {
        this.syncInFlight = null;
      }
    });
    this.syncInFlight = run;
    return run;
  }

  async #doSyncLiveConnections(): Promise<void> {
    if (this.stopped) return;
    const items = this.getActiveBridges();
    const activeIds = new Set(items.filter((i) => i.bridge.enabled).map((i) => i.bridge.id));

    for (const [id, gw] of this.discordGateways.entries()) {
      if (!activeIds.has(id)) {
        if (gw.heartbeatTimer) clearInterval(gw.heartbeatTimer);
        gw.ws.removeAllListeners();
        gw.ws.close();
        this.discordGateways.delete(id);
        this.discordBackoff.delete(id);
        this.discordResumeState.delete(id);
        this.discordGatewayTokens.delete(id);
      }
    }
    for (const id of [...this.discordFatalErrors.keys()]) {
      if (!activeIds.has(id)) {
        this.discordFatalErrors.delete(id);
      }
    }
    for (const [id, sock] of this.slackSockets.entries()) {
      if (!activeIds.has(id)) {
        const pingTimer = this.slackPingTimers.get(id);
        if (pingTimer) {
          clearInterval(pingTimer);
          this.slackPingTimers.delete(id);
        }
        sock.removeAllListeners();
        sock.close();
        this.slackSockets.delete(id);
        this.slackBackoff.delete(id);
        this.slackSocketTokens.delete(id);
      }
    }
    for (const id of [...this.slackFatalErrors.keys()]) {
      if (!activeIds.has(id)) {
        this.slackFatalErrors.delete(id);
      }
    }
    for (const [id, wa] of this.whatsappSessions.entries()) {
      if (!activeIds.has(id)) {
        await this.withWhatsAppLock(id, async () => {
          const current = this.whatsappSessions.get(id);
          if (current === wa) {
            await wa.stop(false);
            this.whatsappSessions.delete(id);
          }
        });
      }
    }

    const now = Date.now();
    for (const { bridge, botToken } of items) {
      if (this.stopped) return;
      if (!bridge.enabled) continue;
      if (bridge.platform === "discord" && botToken && bridge.inboundMode === "gateway") {
        const fatalToken = this.discordFatalErrors.get(bridge.id);
        if (fatalToken !== undefined) {
          if (fatalToken === botToken) continue;
          this.discordFatalErrors.delete(bridge.id);
        }
        const retryAfter = this.discordBackoff.get(bridge.id)?.retryAfter ?? 0;
        const activeGateway = this.discordGateways.get(bridge.id);
        const activeToken = this.discordGatewayTokens.get(bridge.id);
        if (activeGateway && activeToken && activeToken !== botToken) {
          if (activeGateway.heartbeatTimer) clearInterval(activeGateway.heartbeatTimer);
          activeGateway.ws.removeAllListeners();
          activeGateway.ws.close();
          this.discordGateways.delete(bridge.id);
          this.discordResumeState.delete(bridge.id);
          this.discordGatewayTokens.delete(bridge.id);
        }
        if (!this.discordGateways.has(bridge.id) && now >= retryAfter) {
          this.startDiscordGateway(bridge, botToken);
        }
      } else if (bridge.platform === "slack" && bridge.inboundMode !== "polling") {
        const { appToken } = this.splitSlackTokens(botToken, bridge.webhookUrl);
        const combinedSlackAuth = [botToken, bridge.webhookUrl].filter(Boolean).join(" ");
        const fatalToken = this.slackFatalErrors.get(bridge.id);
        if (fatalToken !== undefined) {
          if (appToken && fatalToken === appToken) continue;
          this.slackFatalErrors.delete(bridge.id);
        }
        const retryAfter = this.slackBackoff.get(bridge.id)?.retryAfter ?? 0;
        const activeSlack = this.slackSockets.get(bridge.id);
        const activeSlackToken = this.slackSocketTokens.get(bridge.id);
        if (activeSlack && appToken && activeSlackToken && activeSlackToken !== appToken) {
          const pingTimer = this.slackPingTimers.get(bridge.id);
          if (pingTimer) {
            clearInterval(pingTimer);
            this.slackPingTimers.delete(bridge.id);
          }
          activeSlack.removeAllListeners();
          activeSlack.close();
          this.slackSockets.delete(bridge.id);
          this.slackSocketTokens.delete(bridge.id);
        }
        if (
          appToken &&
          !this.slackSockets.has(bridge.id) &&
          !this.slackConnecting.has(bridge.id) &&
          now >= retryAfter
        ) {
          void this.startSlackSocketMode(bridge, appToken, combinedSlackAuth);
        }
      } else if (
        bridge.platform === "whatsapp" &&
        bridge.inboundMode === "baileys-qr" &&
        !this.whatsappSessions.has(bridge.id) &&
        !this.whatsappOpLocks.has(bridge.id)
      ) {
        const authDir = path.join(this.authRootDir, "whatsapp", bridge.id);
        const authState = this.inspectWhatsAppAuthState(authDir);
        if (authState === "registered") {
          const retryAfter = this.whatsappReconnectRetryAfter.get(bridge.id) ?? 0;
          if (now >= retryAfter) {
            this.whatsappReconnectRetryAfter.set(bridge.id, now + 30_000);
            void this.connectWhatsAppBridge(bridge.id).catch(() => {});
          }
        } else if (authState === "interrupted_qr") {
          if (bridge.status !== "awaiting_qr") {
            this.onBridgeStatus(
              bridge.id,
              "awaiting_qr",
              "WhatsApp QR pairing was interrupted. Scan QR code to complete linking.",
            );
          }
        }
      }
    }
  }

  private inspectWhatsAppAuthState(authDir: string): "registered" | "interrupted_qr" | "none" {
    const credsPath = path.join(authDir, "creds.json");
    if (existsSync(credsPath)) {
      try {
        const parsed = JSON.parse(readFileSync(credsPath, "utf8")) as {
          registered?: unknown;
          me?: { id?: unknown } | null;
        };
        if (parsed && typeof parsed === "object") {
          if (parsed.registered === true) return "registered";
          if (parsed.registered === false) return "interrupted_qr";
          if (
            parsed.me &&
            typeof parsed.me === "object" &&
            typeof parsed.me.id === "string" &&
            parsed.me.id
          ) {
            return "registered";
          }
        }
      } catch {
        return "interrupted_qr";
      }
      return "interrupted_qr";
    }
    return existsSync(authDir) ? "interrupted_qr" : "none";
  }

  private async withWhatsAppLock<T>(bridgeId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.whatsappOpLocks.get(bridgeId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.catch(() => {}).then(() => next);
    this.whatsappOpLocks.set(bridgeId, chained);
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.whatsappOpLocks.get(bridgeId) === chained) {
        this.whatsappOpLocks.delete(bridgeId);
      }
    }
  }

  async connectWhatsAppBridge(bridgeId: string): Promise<{ qrDataUrl: string | null; status: string }> {
    const entry = this.getActiveBridges().find((b) => b.bridge.id === bridgeId);
    if (entry?.bridge.platform !== "whatsapp") {
      throw new Error("WhatsApp bridge not found.");
    }

    const session = await this.withWhatsAppLock(bridgeId, async () => {
      const existing = this.whatsappSessions.get(bridgeId);
      if (existing) {
        await existing.stop(false);
        this.whatsappSessions.delete(bridgeId);
      }

      const authDir = path.join(this.authRootDir, "whatsapp", bridgeId);
      const created = this.whatsappSessionFactory(authDir, {
        onQrCode: (qrUrl) => {
          if (this.stopped) return;
          this.whatsappQrs.set(bridgeId, qrUrl);
          this.onBridgeStatus(
            bridgeId,
            qrUrl ? "awaiting_qr" : "idle",
            qrUrl ? "Scan QR code with WhatsApp Linked Devices" : null,
          );
        },
        onConnected: (identity) => {
          if (this.stopped) return;
          this.whatsappQrs.delete(bridgeId);
          this.whatsappReconnectRetryAfter.delete(bridgeId);
          this.onBridgeStatus(bridgeId, "active", null, identity);
        },
        onErrorOrClosed: (msg, status) => {
          if (this.stopped) return;
          if (msg && /logged out/i.test(msg)) {
            if (this.whatsappSessions.get(bridgeId) === created) {
              this.whatsappSessions.delete(bridgeId);
            }
            this.whatsappQrs.delete(bridgeId);
            this.whatsappReconnectRetryAfter.delete(bridgeId);
          }
          this.onBridgeStatus(bridgeId, status, msg);
        },
        onSessionTerminated: () => {
          if (this.whatsappSessions.get(bridgeId) === created) {
            this.whatsappSessions.delete(bridgeId);
          }
          this.whatsappQrs.delete(bridgeId);
          this.whatsappReconnectRetryAfter.delete(bridgeId);
        },
        isMediaEnabled: () => {
          const latestBridge =
            this.getActiveBridges().find((b) => b.bridge.id === bridgeId)?.bridge ?? entry.bridge;
          return latestBridge.mediaEnabled !== false;
        },
        onIncomingMessage: async (msg) => {
          const latestBridge =
            this.getActiveBridges().find((b) => b.bridge.id === bridgeId)?.bridge ?? entry.bridge;
          if (!latestBridge.enabled) return null;
          if (!isAllowedWhatsAppChat(latestBridge.allowedChatId, msg.chatId, msg.altChatId)) {
            return null;
          }
          if (
            !isAllowedWhatsAppSender(
              latestBridge.allowedSenders,
              msg.chatId,
              msg.senderJid,
              msg.senderAltJid ?? msg.altChatId,
            )
          ) {
            return null;
          }
          return this.onIncomingMessage({
            bridge: latestBridge,
            senderName: msg.senderName,
            chatId: msg.chatId,
            text: msg.text,
            ...(latestBridge.mediaEnabled !== false && msg.attachments && msg.attachments.length > 0
              ? { attachments: msg.attachments }
              : {}),
          });
        },
      });

      this.whatsappSessions.set(bridgeId, created);
      void created.start().catch((err) => {
        if (this.whatsappSessions.get(bridgeId) === created) {
          this.whatsappSessions.delete(bridgeId);
        }
        this.whatsappQrs.delete(bridgeId);
        this.whatsappReconnectRetryAfter.set(bridgeId, Date.now() + 10_000);
        this.onBridgeStatus(
          bridgeId,
          "error",
          redactBridgeSecrets(
            err instanceof Error ? err.message : "Failed to initialize WhatsApp QR pairing",
          ),
        );
      });
      return created;
    });

    // Brief wait up to 2.5s so an immediate QR can return synchronously if generated quickly
    for (let i = 0; i < 10; i += 1) {
      if (this.stopped || this.whatsappSessions.get(bridgeId) !== session) break;
      const qr = this.getQrDataUrl(bridgeId);
      if (qr) return { qrDataUrl: qr, status: "awaiting_qr" };
      await new Promise((r) => setTimeout(r, 250));
    }

    return { qrDataUrl: this.getQrDataUrl(bridgeId), status: "initializing" };
  }

  async disconnectWhatsAppBridge(bridgeId: string): Promise<void> {
    await this.withWhatsAppLock(bridgeId, async () => {
      const existing = this.whatsappSessions.get(bridgeId);
      if (existing) {
        await existing.stop(true);
        this.whatsappSessions.delete(bridgeId);
      }
      this.whatsappQrs.delete(bridgeId);
      this.whatsappReconnectRetryAfter.delete(bridgeId);
      await rm(path.join(this.authRootDir, "whatsapp", bridgeId), { recursive: true, force: true }).catch(
        () => {},
      );
      this.onBridgeStatus(bridgeId, "idle", null, null);
    });
  }

  /** Tears down all active/persisted runtime state for a deleted messaging bridge immediately. */
  async purgeBridgeRuntime(bridgeId: string): Promise<void> {
    await this.disconnectWhatsAppBridge(bridgeId).catch(() => {});
    this.telegramOffsets.delete(bridgeId);
    this.telegramUpdateStates.delete(bridgeId);
    this.telegramBackoff.delete(bridgeId);
    this.telegramFatalErrors.delete(bridgeId);
    this.telegramWebhookCleared.delete(bridgeId);
    this.pollingTelegramBridgeIds.delete(bridgeId);
    this.discordFatalErrors.delete(bridgeId);
    this.discordBackoff.delete(bridgeId);
    this.discordResumeState.delete(bridgeId);
    this.discordGatewayTokens.delete(bridgeId);
    this.slackFatalErrors.delete(bridgeId);
    this.slackBackoff.delete(bridgeId);
    this.slackSocketTokens.delete(bridgeId);
    await this.syncLiveConnections().catch(() => {});
  }

  async sendOutbound(
    bridge: MessagingBridge,
    botToken: string | null,
    text: string,
    overrideChatId?: string,
    attachmentPaths?: string[],
  ): Promise<{ ok: boolean; error: string | null }> {
    try {
      if (bridge.platform === "telegram") {
        const chatId = overrideChatId ?? bridge.allowedChatId;
        const primaryBotToken =
          botToken
            ?.split(/[|,\s;]+/)
            .map((s) => s.trim())
            .filter(Boolean)[0] ?? null;
        if (!primaryBotToken || !chatId) {
          return { ok: false, error: "Telegram bridge requires both a Bot Token and Chat ID" };
        }
        if (bridge.mediaEnabled && attachmentPaths && attachmentPaths.length > 0) {
          let sent = 0;
          const captionChunks = text.trim() ? splitBridgeMessageChunks(text.trim(), 1000) : [];
          for (let idx = 0; idx < attachmentPaths.length; idx += 1) {
            const mediaPath = attachmentPaths[idx];
            if (!mediaPath) continue;
            const buf = await readBoundedBridgeFile(mediaPath, MAX_TELEGRAM_MEDIA_BYTES, "Telegram");
            const ext = path.extname(mediaPath).toLowerCase();
            const isPhoto = [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext);
            const endpoint = isPhoto ? "sendPhoto" : "sendDocument";
            const form = new FormData();
            form.append("chat_id", chatId);
            if (idx === 0 && captionChunks[0]) {
              form.append("caption", captionChunks[0]);
            }
            form.append(isPhoto ? "photo" : "document", new Blob([buf]), path.basename(mediaPath));
            const res = await fetch(`https://api.telegram.org/bot${primaryBotToken}/${endpoint}`, {
              method: "POST",
              body: form,
              signal: AbortSignal.timeout(BRIDGE_MEDIA_TIMEOUT_MS),
            });
            if (!res.ok) {
              const errText = await res.text().catch(() => "");
              return {
                ok: false,
                error: redactBridgeSecrets(`Telegram media HTTP ${res.status}: ${errText.slice(0, 120)}`),
              };
            }
            sent += 1;
          }
          if (sent > 0) {
            if (captionChunks.length > 1) {
              for (const chunk of splitBridgeMessageChunks(captionChunks.slice(1).join("\n\n"), 4000)) {
                const res = await fetch(`https://api.telegram.org/bot${primaryBotToken}/sendMessage`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ chat_id: chatId, text: chunk }),
                  signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
                });
                if (!res.ok) {
                  const errText = await res.text().catch(() => "");
                  return {
                    ok: false,
                    error: redactBridgeSecrets(`Telegram HTTP ${res.status}: ${errText.slice(0, 120)}`),
                  };
                }
              }
            }
            return { ok: true, error: null };
          }
        }
        const chunks = splitBridgeMessageChunks(text, 4000);
        for (const chunk of chunks.length > 0 ? chunks : [text.slice(0, 4000)]) {
          const res = await fetch(`https://api.telegram.org/bot${primaryBotToken}/sendMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: chatId,
              text: chunk,
            }),
            signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
          });
          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            return {
              ok: false,
              error: redactBridgeSecrets(`Telegram HTTP ${res.status}: ${errText.slice(0, 120)}`),
            };
          }
        }
        return { ok: true, error: null };
      }

      if (bridge.platform === "discord") {
        const channelId = (overrideChatId ?? bridge.allowedChatId)?.trim();
        const discordChunks = splitBridgeMessageChunks(text, 1950);
        const firstDiscordChunk = discordChunks[0] ?? text.slice(0, 1950);
        const primaryDiscordBotToken =
          botToken
            ?.split(/[|,\s;]+/)
            .map((s) => s.trim())
            .filter(Boolean)[0] ?? null;

        if (primaryDiscordBotToken && channelId) {
          if (/[/\\?#\s]/.test(channelId)) {
            return { ok: false, error: "Invalid Discord channel ID format" };
          }
          const discordMessagesUrl = `https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`;
          const sendDiscordWith429Retry = async (makeInit: () => RequestInit): Promise<Response> => {
            const firstRes = await fetch(discordMessagesUrl, makeInit());
            if (firstRes.status !== 429 || this.stopped) {
              return firstRes;
            }
            const headerRetrySec = Number(firstRes.headers.get("retry-after") ?? "");
            let retryMs = Number.isFinite(headerRetrySec) && headerRetrySec > 0 ? headerRetrySec * 1000 : 0;
            if (retryMs <= 0) {
              const bodyJson = (await firstRes.json().catch(() => null)) as { retry_after?: unknown } | null;
              const bodyRetrySec = Number(bodyJson?.retry_after ?? "");
              if (Number.isFinite(bodyRetrySec) && bodyRetrySec > 0) {
                retryMs = bodyRetrySec * 1000;
              }
            } else {
              await firstRes.body?.cancel().catch(() => {});
            }
            if (retryMs <= 0 || retryMs > 5_000) {
              return firstRes;
            }
            await new Promise((r) => setTimeout(r, Math.ceil(retryMs)));
            if (this.stopped) return firstRes;
            return fetch(discordMessagesUrl, makeInit());
          };

          if (bridge.mediaEnabled && attachmentPaths && attachmentPaths.length > 0) {
            const preparedFiles: Array<{ buf: Uint8Array<ArrayBuffer>; name: string }> = [];
            for (const mediaPath of attachmentPaths.slice(0, 10)) {
              if (!mediaPath) continue;
              const buf = await readBoundedBridgeFile(mediaPath, MAX_DISCORD_MEDIA_BYTES, "Discord");
              preparedFiles.push({ buf, name: path.basename(mediaPath) });
            }
            if (preparedFiles.length > 0) {
              const res = await sendDiscordWith429Retry(() => {
                const form = new FormData();
                form.append("payload_json", JSON.stringify({ content: firstDiscordChunk }));
                preparedFiles.forEach((f, idx) => {
                  form.append(`files[${idx}]`, new Blob([f.buf]), f.name);
                });
                return {
                  method: "POST",
                  headers: { Authorization: `Bot ${primaryDiscordBotToken}` },
                  body: form,
                  signal: AbortSignal.timeout(BRIDGE_MEDIA_TIMEOUT_MS),
                };
              });
              if (!res.ok) {
                return { ok: false, error: `Discord REST media HTTP ${res.status}` };
              }
              for (const chunk of discordChunks.slice(1)) {
                const followRes = await sendDiscordWith429Retry(() => ({
                  method: "POST",
                  headers: {
                    Authorization: `Bot ${primaryDiscordBotToken}`,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify({ content: chunk }),
                  signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
                }));
                if (!followRes.ok) {
                  return { ok: false, error: `Discord bot HTTP ${followRes.status}` };
                }
              }
              return { ok: true, error: null };
            }
          }
          for (const chunk of discordChunks.length > 0 ? discordChunks : [firstDiscordChunk]) {
            const res = await sendDiscordWith429Retry(() => ({
              method: "POST",
              headers: {
                Authorization: `Bot ${primaryDiscordBotToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ content: chunk }),
              signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
            }));
            if (!res.ok) {
              return { ok: false, error: `Discord bot HTTP ${res.status}` };
            }
          }
          return { ok: true, error: null };
        }
        if (!bridge.webhookUrl) {
          return { ok: false, error: "Discord bridge requires a Webhook URL or Bot Token + Channel ID" };
        }
        if (bridge.mediaEnabled && attachmentPaths && attachmentPaths.length > 0) {
          const form = new FormData();
          form.append(
            "payload_json",
            JSON.stringify({
              username: bridge.name || "SapBot",
              content: firstDiscordChunk,
            }),
          );
          let appended = 0;
          for (const mediaPath of attachmentPaths.slice(0, 10)) {
            if (!mediaPath) continue;
            const buf = await readBoundedBridgeFile(mediaPath, MAX_DISCORD_MEDIA_BYTES, "Discord");
            form.append(`files[${appended}]`, new Blob([buf]), path.basename(mediaPath));
            appended += 1;
          }
          if (appended > 0) {
            const { response: res } = await safePublicFetch(bridge.webhookUrl, {
              method: "POST",
              body: form,
              signal: AbortSignal.timeout(BRIDGE_MEDIA_TIMEOUT_MS),
            });
            if (!res.ok) {
              return { ok: false, error: `Discord webhook media HTTP ${res.status}` };
            }
            for (const chunk of discordChunks.slice(1)) {
              const { response: followRes } = await safePublicFetch(bridge.webhookUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  username: bridge.name || "SapBot",
                  content: chunk,
                }),
                signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
              });
              if (!followRes.ok) {
                return { ok: false, error: `Discord webhook HTTP ${followRes.status}` };
              }
            }
            return { ok: true, error: null };
          }
        }
        for (const chunk of discordChunks.length > 0 ? discordChunks : [firstDiscordChunk]) {
          const { response: res } = await safePublicFetch(bridge.webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username: bridge.name || "SapBot",
              content: chunk,
            }),
            signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
          });
          if (!res.ok) {
            return { ok: false, error: `Discord webhook HTTP ${res.status}` };
          }
        }
        return { ok: true, error: null };
      }

      if (bridge.platform === "slack") {
        const { botToken: slackBotToken } = this.splitSlackTokens(botToken, bridge.webhookUrl);
        const targetChannel = overrideChatId ?? bridge.allowedChatId;
        const slackChunks = splitBridgeMessageChunks(text, 3900);
        const firstSlackChunk = slackChunks[0] ?? text.slice(0, 3900);

        if (slackBotToken && targetChannel) {
          const mediaPaths = attachmentPaths?.filter(Boolean).slice(0, 6) ?? [];
          if (bridge.mediaEnabled && mediaPaths.length > 0) {
            const uploadedFiles: Array<{ id: string; title: string }> = [];
            let uploadError: string | null = null;
            for (const mediaPath of mediaPaths) {
              const buf = await readBoundedBridgeFile(mediaPath, MAX_SLACK_MEDIA_BYTES, "Slack");
              const fileName = path.basename(mediaPath);
              const urlRes = await fetch("https://slack.com/api/files.getUploadURLExternal", {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${slackBotToken}`,
                  "Content-Type": "application/x-www-form-urlencoded",
                },
                body: new URLSearchParams({
                  filename: fileName,
                  length: String(buf.byteLength),
                }),
                signal: AbortSignal.timeout(BRIDGE_MEDIA_TIMEOUT_MS),
              });
              const urlJson = (await urlRes.json().catch(() => ({}))) as {
                ok?: boolean;
                upload_url?: string;
                file_id?: string;
                error?: string;
              };
              if (!urlRes.ok || !urlJson.ok || !urlJson.upload_url || !urlJson.file_id) {
                uploadError = `Slack upload URL error: ${urlJson.error ?? `HTTP ${urlRes.status}`}`;
                break;
              }
              const { response: putRes } = await safePublicFetch(urlJson.upload_url, {
                method: "POST",
                body: Buffer.from(buf),
                signal: AbortSignal.timeout(BRIDGE_MEDIA_TIMEOUT_MS),
              });
              const putOk = putRes.ok;
              await putRes.body?.cancel().catch(() => {});
              if (!putOk) {
                uploadError = `Slack file upload failed (HTTP ${putRes.status})`;
                break;
              }
              uploadedFiles.push({ id: urlJson.file_id, title: fileName });
            }
            if (uploadError || uploadedFiles.length !== mediaPaths.length) {
              return {
                ok: false,
                error: uploadError ?? "Slack media upload did not complete for all attachments.",
              };
            }
            const doneRes = await fetch("https://slack.com/api/files.completeUploadExternal", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${slackBotToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                files: uploadedFiles,
                channel_id: targetChannel,
                initial_comment: firstSlackChunk,
              }),
              signal: AbortSignal.timeout(BRIDGE_MEDIA_TIMEOUT_MS),
            });
            const doneJson = (await doneRes.json().catch(() => ({ ok: false }))) as {
              ok?: boolean;
              error?: string;
            };
            if (!doneRes.ok || !doneJson.ok) {
              return {
                ok: false,
                error: `Slack upload completion error: ${doneJson.error ?? `HTTP ${doneRes.status}`}`,
              };
            }
            for (const chunk of slackChunks.slice(1)) {
              const followRes = await fetch("https://slack.com/api/chat.postMessage", {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${slackBotToken}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ channel: targetChannel, text: chunk }),
                signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
              });
              const followJson = (await followRes.json().catch(() => ({ ok: false }))) as {
                ok?: boolean;
                error?: string;
              };
              if (!followRes.ok || !followJson.ok) {
                return {
                  ok: false,
                  error: `Slack API error: ${followJson.error ?? `HTTP ${followRes.status}`}`,
                };
              }
            }
            return { ok: true, error: null };
          }

          for (const chunk of slackChunks.length > 0 ? slackChunks : [firstSlackChunk]) {
            const res = await fetch("https://slack.com/api/chat.postMessage", {
              method: "POST",
              headers: {
                Authorization: `Bearer ${slackBotToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                channel: targetChannel,
                text: chunk,
              }),
              signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
            });
            const data = (await res.json().catch(() => ({ ok: false }))) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) {
              return { ok: false, error: `Slack API error: ${data.error ?? `HTTP ${res.status}`}` };
            }
          }
          return { ok: true, error: null };
        }
        const slackWebhookHttpUrl =
          bridge.webhookUrl && /^https?:\/\//i.test(bridge.webhookUrl.trim())
            ? bridge.webhookUrl.trim()
            : null;
        if (!slackWebhookHttpUrl) {
          return { ok: false, error: "Slack bridge requires an Incoming Webhook URL or Bot Token" };
        }
        const attachmentNote =
          bridge.mediaEnabled && attachmentPaths && attachmentPaths.length > 0
            ? `\n\n[Attachments: ${attachmentPaths.map((p) => path.basename(p)).join(", ")}]`
            : "";
        const webhookChunks = splitBridgeMessageChunks(`${text}${attachmentNote}`, 3900);
        for (const chunk of webhookChunks.length > 0
          ? webhookChunks
          : [`${text}${attachmentNote}`.slice(0, 3900)]) {
          const { response: res } = await safePublicFetch(slackWebhookHttpUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: chunk }),
            signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
          });
          if (!res.ok) {
            return { ok: false, error: `Slack webhook HTTP ${res.status}` };
          }
        }
        return { ok: true, error: null };
      }

      if (bridge.platform === "whatsapp") {
        const target = overrideChatId ?? bridge.allowedChatId ?? "";
        const waSession = this.whatsappSessions.get(bridge.id);
        if (waSession) {
          return await waSession.sendTextOrMedia(
            target,
            text,
            bridge.mediaEnabled ? attachmentPaths : undefined,
          );
        }
        if (!bridge.webhookUrl) {
          return {
            ok: false,
            error:
              "WhatsApp bridge is not paired. Click 'Connect QR' for WhatsApp Web or set a Cloud API URL.",
          };
        }
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        const primaryCloudToken = botToken
          ? botToken
              .split(/[|,\s]+/)
              .map((s) => s.trim())
              .find(Boolean)
          : undefined;
        if (primaryCloudToken) headers.Authorization = `Bearer ${primaryCloudToken}`;
        const attachmentNote =
          bridge.mediaEnabled && attachmentPaths && attachmentPaths.length > 0
            ? `\n[Attachments: ${attachmentPaths.map((p) => path.basename(p)).join(", ")}]`
            : "";
        const waChunks = splitBridgeMessageChunks(`${text}${attachmentNote}`, 4000);
        for (const chunk of waChunks.length > 0 ? waChunks : [`${text}${attachmentNote}`.slice(0, 4000)]) {
          const { response: res } = await safePublicFetch(bridge.webhookUrl, {
            method: "POST",
            headers,
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: target || "default",
              type: "text",
              text: { body: chunk },
            }),
            signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
          });
          if (!res.ok) {
            return { ok: false, error: `WhatsApp endpoint HTTP ${res.status}` };
          }
        }
        return { ok: true, error: null };
      }

      return { ok: false, error: "Unsupported bridge platform" };
    } catch (err) {
      return {
        ok: false,
        error: redactBridgeSecrets(err instanceof Error ? err.message : "Failed to dispatch bridge message"),
      };
    }
  }

  private recordDiscordFailure(bridgeId: string): void {
    const prev = this.discordBackoff.get(bridgeId)?.failures ?? 0;
    const failures = prev + 1;
    this.discordBackoff.set(bridgeId, {
      failures,
      retryAfter: Date.now() + computeBackoffMs(failures),
    });
  }

  private recordSlackFailure(bridgeId: string): void {
    const prev = this.slackBackoff.get(bridgeId)?.failures ?? 0;
    const failures = prev + 1;
    this.slackBackoff.set(bridgeId, {
      failures,
      retryAfter: Date.now() + computeBackoffMs(failures),
    });
  }

  private recordTelegramFailure(bridgeId: string): void {
    const prev = this.telegramBackoff.get(bridgeId)?.failures ?? 0;
    const failures = prev + 1;
    this.telegramBackoff.set(bridgeId, {
      failures,
      retryAfter: Date.now() + computeBackoffMs(failures),
    });
  }

  private startDiscordGateway(bridge: MessagingBridge, botToken: string): void {
    if (this.stopped || this.discordGateways.has(bridge.id)) {
      return;
    }
    const resumeInfo = this.discordResumeState.get(bridge.id);
    const gatewayUrl = resumeInfo?.resumeGatewayUrl || "wss://gateway.discord.gg/?v=10&encoding=json";
    const ws = new WebSocket(gatewayUrl);
    const state: DiscordGatewayState = {
      ws,
      heartbeatTimer: null,
      seq: resumeInfo?.seq ?? null,
      botUserId: resumeInfo?.botUserId ?? null,
      awaitingHeartbeatAck: false,
    };
    this.discordGateways.set(bridge.id, state);
    this.discordGatewayTokens.set(bridge.id, botToken);
    let intentionalReconnect = false;
    let opened = false;

    ws.on("message", (raw) => {
      try {
        const packet = JSON.parse(raw.toString()) as {
          op: number;
          s?: number | null;
          t?: string | null;
          d?: Record<string, unknown> | boolean;
        };
        if (packet.s !== undefined && packet.s !== null) {
          state.seq = packet.s;
          const existingResume = this.discordResumeState.get(bridge.id);
          if (existingResume) {
            existingResume.seq = packet.s;
          }
        }
        if (packet.op === 1) {
          if (ws.readyState === WebSocket.OPEN) {
            state.awaitingHeartbeatAck = true;
            ws.send(JSON.stringify({ op: 1, d: state.seq }));
          }
        } else if (packet.op === 11) {
          state.awaitingHeartbeatAck = false;
        } else if (packet.op === 7) {
          intentionalReconnect = true;
          this.discordBackoff.delete(bridge.id);
          ws.close();
        } else if (packet.op === 9) {
          intentionalReconnect = true;
          this.discordBackoff.delete(bridge.id);
          const resumable = packet.d === true;
          if (!resumable) {
            state.seq = null;
            this.discordResumeState.delete(bridge.id);
          }
          ws.close();
        } else if (packet.op === 10 && packet.d && typeof packet.d === "object") {
          const interval = Number((packet.d as Record<string, unknown>).heartbeat_interval ?? 41_250);
          if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
          state.awaitingHeartbeatAck = false;
          state.heartbeatTimer = setInterval(() => {
            if (ws.readyState !== WebSocket.OPEN) return;
            if (state.awaitingHeartbeatAck) {
              if (state.heartbeatTimer) {
                clearInterval(state.heartbeatTimer);
                state.heartbeatTimer = null;
              }
              ws.terminate();
              return;
            }
            state.awaitingHeartbeatAck = true;
            ws.send(JSON.stringify({ op: 1, d: state.seq }));
          }, interval);
          state.heartbeatTimer.unref();

          const currentResume = this.discordResumeState.get(bridge.id);
          if (currentResume?.sessionId) {
            ws.send(
              JSON.stringify({
                op: 6,
                d: {
                  token: botToken,
                  session_id: currentResume.sessionId,
                  seq: currentResume.seq,
                },
              }),
            );
          } else {
            ws.send(
              JSON.stringify({
                op: 2,
                d: {
                  token: botToken,
                  intents: 37377,
                  properties: { os: process.platform, browser: "sapbot", device: "sapbot" },
                },
              }),
            );
          }
        } else if (packet.t === "READY" && packet.d && typeof packet.d === "object") {
          this.discordBackoff.delete(bridge.id);
          const readyData = packet.d as {
            user?: { id?: string; username?: string };
            session_id?: string;
            resume_gateway_url?: string;
          };
          state.botUserId = readyData.user?.id ?? null;
          if (readyData.session_id) {
            const rawResumeUrl = readyData.resume_gateway_url?.trim();
            const safeResumeUrl = rawResumeUrl?.startsWith("wss://")
              ? `${rawResumeUrl.replace(/\/+$/, "")}/?v=10&encoding=json`
              : "wss://gateway.discord.gg/?v=10&encoding=json";
            this.discordResumeState.set(bridge.id, {
              sessionId: readyData.session_id,
              seq: state.seq ?? 0,
              resumeGatewayUrl: safeResumeUrl,
              botUserId: state.botUserId,
            });
          }
          this.onBridgeStatus(
            bridge.id,
            "active",
            null,
            readyData.user?.username ? `@${readyData.user.username}` : "Discord Bot",
          );
        } else if (packet.t === "RESUMED") {
          this.discordBackoff.delete(bridge.id);
          const resumeInfo = this.discordResumeState.get(bridge.id);
          if (resumeInfo?.botUserId) {
            state.botUserId = resumeInfo.botUserId;
          }
          this.onBridgeStatus(bridge.id, "active", null);
        } else if (packet.t === "INTERACTION_CREATE" && packet.d && typeof packet.d === "object") {
          const ixData = packet.d as {
            id?: string;
            token?: string;
            type?: number;
            channel_id?: string;
            data?: { custom_id?: string };
            member?: { user?: { id?: string; username?: string } };
            user?: { id?: string; username?: string };
          };
          const customId = ixData.data?.custom_id?.trim() ?? "";
          const channelId = String(ixData.channel_id ?? "");
          if (ixData.type !== 3 || !customId || !channelId) return;
          const latestBridge =
            this.getActiveBridges().find((b) => b.bridge.id === bridge.id)?.bridge ?? bridge;
          if (!latestBridge.enabled) return;
          if (latestBridge.allowedChatId && latestBridge.allowedChatId.trim() !== channelId) return;
          const user = ixData.member?.user ?? ixData.user;
          const authorId = user?.id?.trim() ?? "";
          const authorUsername = user?.username?.trim() ?? "";
          if (!matchesAllowedSender(latestBridge.allowedSenders, authorId, authorUsername)) {
            return;
          }
          // Acknowledge Discord Gateway component interaction immediately so Discord never shows "This interaction failed"
          if (ixData.id && ixData.token) {
            void fetch(
              `https://discord.com/api/v10/interactions/${encodeURIComponent(ixData.id)}/${encodeURIComponent(ixData.token)}/callback`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  type: 4,
                  data: { content: "Keputusan diterima oleh SapBot.", flags: 64 },
                }),
                signal: AbortSignal.timeout(5_000),
              },
            ).catch(() => {});
          }
          this.enqueueInboundChatTask(`discord:${bridge.id}:${channelId}`, async () => {
            if (this.stopped) return;
            try {
              const reply = await this.onIncomingMessage({
                bridge: latestBridge,
                senderName: authorUsername || "Discord User",
                chatId: channelId,
                text: customId,
                callbackData: customId,
              });
              if (reply && !this.stopped) {
                const out = await this.sendOutbound(latestBridge, botToken, reply, channelId);
                if (!out.ok && out.error) {
                  this.onBridgeStatus(bridge.id, "error", out.error);
                }
              }
            } catch (err) {
              this.onBridgeStatus(
                bridge.id,
                "error",
                redactBridgeSecrets(
                  err instanceof Error ? err.message : "Discord interaction handling failed",
                ),
              );
            }
          });
        } else if (packet.t === "MESSAGE_CREATE" && packet.d && typeof packet.d === "object") {
          const msgData = packet.d as Record<string, unknown>;
          const author = msgData.author as { id?: string; username?: string; bot?: boolean } | undefined;
          if (author?.bot || (state.botUserId && author?.id === state.botUserId)) return;
          const content = String(msgData.content ?? "").trim();
          const rawAttachments = Array.isArray(msgData.attachments)
            ? (msgData.attachments as Array<{
                url?: string;
                filename?: string;
                content_type?: string;
                size?: number;
              }>)
            : [];
          const channelId = String(msgData.channel_id ?? "");
          if ((!content && rawAttachments.length === 0) || !channelId) return;
          const latestBridge =
            this.getActiveBridges().find((b) => b.bridge.id === bridge.id)?.bridge ?? bridge;
          if (!latestBridge.enabled) return;
          if (latestBridge.allowedChatId && latestBridge.allowedChatId.trim() !== channelId) return;
          const authorId = author?.id?.trim() ?? "";
          const authorUsername = author?.username?.trim() ?? "";
          if (!matchesAllowedSender(latestBridge.allowedSenders, authorId, authorUsername)) {
            return;
          }
          this.enqueueInboundChatTask(`discord:${bridge.id}:${channelId}`, async () => {
            if (this.stopped) return;
            try {
              const downloadedAttachments: IncomingBridgeAttachment[] = [];
              if (latestBridge.mediaEnabled !== false && rawAttachments.length > 0) {
                for (const att of rawAttachments.slice(0, 3)) {
                  if (!att.url) continue;
                  if (typeof att.size === "number" && att.size > 15 * 1024 * 1024) continue;
                  const mime = att.content_type?.split(";")[0]?.trim() || "application/octet-stream";
                  const isVoice = mime.startsWith("audio/");
                  const dl = await this.downloadUrlInboundFile(
                    att.url,
                    undefined,
                    att.filename || (isVoice ? "discord-audio.ogg" : "discord-file.bin"),
                    mime,
                    isVoice,
                  );
                  if (dl) downloadedAttachments.push(dl);
                }
              }
              const effectiveText =
                content ||
                (downloadedAttachments.some((a) => a.isVoiceNote)
                  ? "[Discord Voice Message]"
                  : "[Discord Attachment]");
              const reply = await this.onIncomingMessage({
                bridge: latestBridge,
                senderName: author?.username || "Discord User",
                chatId: channelId,
                text: effectiveText,
                ...(downloadedAttachments.length > 0 ? { attachments: downloadedAttachments } : {}),
              });
              if (reply && !this.stopped) {
                const out = await this.sendOutbound(latestBridge, botToken, reply, channelId);
                if (!out.ok && out.error) {
                  this.onBridgeStatus(bridge.id, "error", out.error);
                }
              }
            } catch (err) {
              this.onBridgeStatus(
                bridge.id,
                "error",
                redactBridgeSecrets(err instanceof Error ? err.message : "Discord message handling failed"),
              );
            }
          });
        }
      } catch {
        // Ignore malformed gateway packets
      }
    });

    let discordFailureRecorded = false;
    ws.on("open", () => {
      opened = true;
    });
    ws.on("close", (code) => {
      if (state.heartbeatTimer) {
        clearInterval(state.heartbeatTimer);
        state.heartbeatTimer = null;
      }
      if (this.discordGateways.get(bridge.id) === state) {
        this.discordGateways.delete(bridge.id);
        this.discordGatewayTokens.delete(bridge.id);
      }
      if (!this.stopped) {
        if (code === 4014) {
          this.discordFatalErrors.set(bridge.id, botToken);
          this.discordResumeState.delete(bridge.id);
          this.onBridgeStatus(
            bridge.id,
            "error",
            "Discord close 4014 (Disallowed Intents): Enable 'Message Content Intent' in Discord Developer Portal > Bot settings.",
          );
          return;
        } else if (code === 4004) {
          this.discordFatalErrors.set(bridge.id, botToken);
          this.discordResumeState.delete(bridge.id);
          this.onBridgeStatus(
            bridge.id,
            "error",
            "Discord close 4004: Authentication failed (invalid bot token).",
          );
          return;
        } else if (code === 4007 || code === 4009 || code === 1000 || !opened) {
          this.discordResumeState.delete(bridge.id);
        }
      }
      if (!this.stopped && !discordFailureRecorded && !intentionalReconnect) {
        discordFailureRecorded = true;
        this.recordDiscordFailure(bridge.id);
      }
    });

    ws.on("error", (err) => {
      if (state.heartbeatTimer) {
        clearInterval(state.heartbeatTimer);
        state.heartbeatTimer = null;
      }
      if (!opened) {
        this.discordResumeState.delete(bridge.id);
      }
      if (!discordFailureRecorded) {
        discordFailureRecorded = true;
        this.recordDiscordFailure(bridge.id);
      }
      this.onBridgeStatus(bridge.id, "error", redactBridgeSecrets(err.message));
    });
  }

  private splitSlackTokens(
    raw: string | null | undefined,
    fallbackWebhookUrl?: string | null | undefined,
  ): {
    appToken: string | null;
    botToken: string | null;
  } {
    const combined = [raw, fallbackWebhookUrl]
      .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      .join(" ");
    if (!combined) return { appToken: null, botToken: null };
    const parts = combined
      .split(/[\s,;|]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      appToken: parts.find((p) => p.startsWith("xapp-")) ?? null,
      botToken: parts.find((p) => p.startsWith("xoxb-")) ?? null,
    };
  }

  private async startSlackSocketMode(
    bridge: MessagingBridge,
    appToken: string,
    rawTokenPair: string,
  ): Promise<void> {
    if (this.stopped || this.slackConnecting.has(bridge.id) || this.slackSockets.has(bridge.id)) {
      return;
    }
    this.slackConnecting.add(bridge.id);
    try {
      const res = await fetch("https://slack.com/api/apps.connections.open", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${appToken}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
      });
      const json = (await res.json()) as { ok?: boolean; url?: string; error?: string };
      const stillEnabled = this.getActiveBridges().some((b) => b.bridge.id === bridge.id && b.bridge.enabled);
      if (this.stopped || !stillEnabled) return;
      if (!json.ok || !json.url) {
        const slackErr = json.error ?? "unknown";
        const fatalErrors = new Set([
          "invalid_auth",
          "not_authed",
          "account_inactive",
          "token_revoked",
          "missing_scope",
        ]);
        if (fatalErrors.has(slackErr)) {
          this.slackFatalErrors.set(bridge.id, appToken);
          this.slackBackoff.delete(bridge.id);
        } else {
          this.recordSlackFailure(bridge.id);
        }
        this.onBridgeStatus(bridge.id, "error", `Slack Socket Mode failed: ${slackErr}`);
        return;
      }

      const ws = new WebSocket(json.url);
      this.slackSockets.set(bridge.id, ws);
      this.slackSocketTokens.set(bridge.id, appToken);
      this.slackBackoff.delete(bridge.id);

      let awaitingPong = false;
      let pongTimeout: ReturnType<typeof setTimeout> | null = null;
      const clearSlackWatchdog = () => {
        const timer = this.slackPingTimers.get(bridge.id);
        if (timer) {
          clearInterval(timer);
          this.slackPingTimers.delete(bridge.id);
        }
        if (pongTimeout) {
          clearTimeout(pongTimeout);
          pongTimeout = null;
        }
      };

      const existingPing = this.slackPingTimers.get(bridge.id);
      if (existingPing) {
        clearInterval(existingPing);
      }
      const pingTimer = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (awaitingPong) {
          clearSlackWatchdog();
          ws.terminate();
          return;
        }
        awaitingPong = true;
        try {
          ws.ping();
        } catch {
          clearSlackWatchdog();
          ws.terminate();
          return;
        }
        if (pongTimeout) clearTimeout(pongTimeout);
        pongTimeout = setTimeout(() => {
          if (awaitingPong && ws.readyState === WebSocket.OPEN) {
            clearSlackWatchdog();
            ws.terminate();
          }
        }, 10_000);
        pongTimeout.unref();
      }, 25_000);
      pingTimer.unref();
      this.slackPingTimers.set(bridge.id, pingTimer);

      ws.on("open", () => {
        this.onBridgeStatus(bridge.id, "active", null, "Slack Socket Mode");
      });

      ws.on("pong", () => {
        awaitingPong = false;
        if (pongTimeout) {
          clearTimeout(pongTimeout);
          pongTimeout = null;
        }
      });

      let slackFailureRecorded = false;
      ws.on("message", (raw) => {
        try {
          const envelope = JSON.parse(raw.toString()) as {
            envelope_id?: string;
            type?: string;
            payload?: {
              type?: string;
              user?: { id?: string; username?: string; name?: string };
              channel?: { id?: string };
              actions?: Array<{ value?: string; action_id?: string }>;
              event?: {
                type?: string;
                subtype?: string;
                user?: string;
                bot_id?: string;
                text?: string;
                channel?: string;
                ts?: string;
                files?: Array<{
                  url_private_download?: string;
                  url_private?: string;
                  name?: string;
                  mimetype?: string;
                  size?: number;
                }>;
              };
            };
          };
          if (envelope.envelope_id && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
          }
          if (envelope.type === "hello") {
            this.onBridgeStatus(bridge.id, "active", null, "Slack Socket Mode");
            return;
          }
          if (envelope.type === "disconnect") {
            slackFailureRecorded = true;
            clearSlackWatchdog();
            this.slackBackoff.delete(bridge.id);
            if (this.slackSockets.get(bridge.id) === ws) {
              this.slackSockets.delete(bridge.id);
              this.slackSocketTokens.delete(bridge.id);
            }
            ws.close();
            if (!this.stopped) {
              void this.startSlackSocketMode(bridge, appToken, rawTokenPair);
            }
            return;
          }
          if (envelope.type === "interactive" && envelope.payload?.type === "block_actions") {
            const actionVal =
              envelope.payload.actions?.[0]?.value?.trim() ||
              envelope.payload.actions?.[0]?.action_id?.trim() ||
              "";
            const slackChannel = envelope.payload.channel?.id?.trim() ?? "";
            const slackUserId = envelope.payload.user?.id?.trim() ?? "";
            const slackUsername =
              envelope.payload.user?.username?.trim() || envelope.payload.user?.name?.trim() || slackUserId;
            if (!actionVal || !slackChannel) return;
            const latestBridge =
              this.getActiveBridges().find((b) => b.bridge.id === bridge.id)?.bridge ?? bridge;
            if (!latestBridge.enabled) return;
            if (latestBridge.allowedChatId && latestBridge.allowedChatId.trim() !== slackChannel) return;
            if (!matchesAllowedSender(latestBridge.allowedSenders, slackUserId, slackUsername)) {
              return;
            }
            this.enqueueInboundChatTask(`slack:${bridge.id}:${slackChannel}`, async () => {
              if (this.stopped) return;
              try {
                const reply = await this.onIncomingMessage({
                  bridge: latestBridge,
                  senderName: slackUsername || "Slack User",
                  chatId: slackChannel,
                  text: actionVal,
                  callbackData: actionVal,
                });
                const { botToken: slackBotToken } = this.splitSlackTokens(
                  rawTokenPair,
                  latestBridge.webhookUrl,
                );
                if (
                  reply &&
                  !this.stopped &&
                  (slackBotToken || /^https?:\/\//i.test(latestBridge.webhookUrl ?? ""))
                ) {
                  const out = await this.sendOutbound(
                    latestBridge,
                    rawTokenPair || null,
                    reply,
                    slackChannel,
                  );
                  if (!out.ok && out.error) {
                    this.onBridgeStatus(bridge.id, "error", out.error);
                  }
                }
              } catch (err) {
                this.onBridgeStatus(
                  bridge.id,
                  "error",
                  redactBridgeSecrets(
                    err instanceof Error ? err.message : "Slack interactive action handling failed",
                  ),
                );
              }
            });
            return;
          }
          const ev = envelope.payload?.event;
          const evFiles = Array.isArray(ev?.files) ? ev.files : [];
          if (
            ev &&
            (ev.type === "message" || ev.type === "app_mention") &&
            (!ev.subtype || ev.subtype === "file_share") &&
            !ev.bot_id &&
            (ev.text || evFiles.length > 0) &&
            ev.channel
          ) {
            if (ev.ts) {
              const dedupeKey = `${bridge.id}:${ev.channel}:${ev.ts}`;
              if (this.slackRecentEventKeys.has(dedupeKey)) {
                return;
              }
              this.slackRecentEventKeys.add(dedupeKey);
              if (this.slackRecentEventKeys.size > 500) {
                const oldest = this.slackRecentEventKeys.values().next().value;
                if (oldest !== undefined) {
                  this.slackRecentEventKeys.delete(oldest);
                }
              }
            }
            const latestBridge =
              this.getActiveBridges().find((b) => b.bridge.id === bridge.id)?.bridge ?? bridge;
            if (!latestBridge.enabled) return;
            if (latestBridge.allowedChatId && latestBridge.allowedChatId.trim() !== ev.channel) return;
            const slackUser = ev.user?.trim() ?? "";
            if (!matchesAllowedSender(latestBridge.allowedSenders, slackUser)) {
              return;
            }
            const slackChannel = ev.channel;
            const rawSlackText = ev.text?.trim() ?? "";
            this.enqueueInboundChatTask(`slack:${bridge.id}:${slackChannel}`, async () => {
              if (this.stopped) return;
              try {
                const { botToken: slackBotToken } = this.splitSlackTokens(
                  rawTokenPair,
                  latestBridge.webhookUrl,
                );
                const downloadedAttachments: IncomingBridgeAttachment[] = [];
                if (latestBridge.mediaEnabled !== false && evFiles.length > 0 && slackBotToken) {
                  for (const file of evFiles.slice(0, 3)) {
                    const fileUrl = file.url_private_download || file.url_private;
                    if (!fileUrl) continue;
                    if (typeof file.size === "number" && file.size > 15 * 1024 * 1024) continue;
                    const mime = file.mimetype?.split(";")[0]?.trim() || "application/octet-stream";
                    const isVoice = mime.startsWith("audio/");
                    const dl = await this.downloadUrlInboundFile(
                      fileUrl,
                      { Authorization: `Bearer ${slackBotToken}` },
                      file.name || (isVoice ? "slack-audio.m4a" : "slack-file.bin"),
                      mime,
                      isVoice,
                    );
                    if (dl) downloadedAttachments.push(dl);
                  }
                }
                const slackText =
                  rawSlackText ||
                  (downloadedAttachments.some((a) => a.isVoiceNote)
                    ? "[Slack Audio Attachment]"
                    : "[Slack File]");
                const reply = await this.onIncomingMessage({
                  bridge: latestBridge,
                  senderName: ev.user ?? "Slack User",
                  chatId: slackChannel,
                  text: slackText,
                  ...(downloadedAttachments.length > 0 ? { attachments: downloadedAttachments } : {}),
                });
                if (
                  reply &&
                  !this.stopped &&
                  (slackBotToken || /^https?:\/\//i.test(latestBridge.webhookUrl ?? ""))
                ) {
                  const out = await this.sendOutbound(
                    latestBridge,
                    rawTokenPair || null,
                    reply,
                    slackChannel,
                  );
                  if (!out.ok && out.error) {
                    this.onBridgeStatus(bridge.id, "error", out.error);
                  }
                }
              } catch (err) {
                this.onBridgeStatus(
                  bridge.id,
                  "error",
                  redactBridgeSecrets(err instanceof Error ? err.message : "Slack message handling failed"),
                );
              }
            });
          }
        } catch {
          // Ignore malformed Slack frames
        }
      });

      ws.on("close", () => {
        clearSlackWatchdog();
        if (this.slackSockets.get(bridge.id) === ws) {
          this.slackSockets.delete(bridge.id);
          this.slackSocketTokens.delete(bridge.id);
        }
        if (!this.stopped && !slackFailureRecorded) {
          slackFailureRecorded = true;
          this.recordSlackFailure(bridge.id);
        }
      });

      ws.on("error", (err) => {
        clearSlackWatchdog();
        if (!slackFailureRecorded) {
          slackFailureRecorded = true;
          this.recordSlackFailure(bridge.id);
        }
        this.onBridgeStatus(bridge.id, "error", redactBridgeSecrets(err.message));
      });
    } catch (err) {
      this.recordSlackFailure(bridge.id);
      this.onBridgeStatus(
        bridge.id,
        "error",
        redactBridgeSecrets(err instanceof Error ? err.message : "Slack Socket Mode error"),
      );
    } finally {
      this.slackConnecting.delete(bridge.id);
    }
  }

  private readonly telegramUpdateStates = new Map<
    string,
    Map<number, "pending" | "done" | "failed" | "hold">
  >();

  private flushTelegramPersistedOffset(bridgeId: string): void {
    const states = this.telegramUpdateStates.get(bridgeId);
    if (!states || states.size === 0) return;
    const base = this.offsetStore?.get(bridgeId) ?? 0;
    const sortedIds = Array.from(states.keys()).sort((a, b) => a - b);
    let nextPersist = base;
    for (const id of sortedIds) {
      if (id < nextPersist) {
        states.delete(id);
        continue;
      }
      const st = states.get(id);
      if (st !== "done" && st !== "failed") {
        break;
      }
      nextPersist = id + 1;
      states.delete(id);
    }
    if (nextPersist > base) {
      this.offsetStore?.set(bridgeId, nextPersist);
    }
    if (states.size > 500) {
      const remainingSorted = Array.from(states.keys()).sort((a, b) => a - b);
      const excess = remainingSorted.length - 500;
      for (let i = 0; i < excess; i += 1) {
        const dropId = remainingSorted[i];
        if (dropId !== undefined) {
          states.delete(dropId);
        }
      }
    }
  }

  private async pollTelegramBridges(): Promise<void> {
    if (this.telegramPolling || this.stopped) return;
    this.telegramPolling = true;
    try {
      const bridges = this.getActiveBridges();
      const now = Date.now();
      const tasks: Array<Promise<void>> = [];
      for (const { bridge, botToken } of bridges) {
        if (this.stopped) break;
        if (
          !bridge.enabled ||
          bridge.platform !== "telegram" ||
          bridge.inboundMode !== "polling" ||
          !botToken
        ) {
          continue;
        }
        const primaryToken = extractPrimaryBridgeToken(botToken);
        if (!primaryToken) continue;
        const fatalToken = this.telegramFatalErrors.get(bridge.id);
        if (fatalToken !== undefined) {
          if (fatalToken === primaryToken) continue;
          this.telegramFatalErrors.delete(bridge.id);
        }
        const retryAfter = this.telegramBackoff.get(bridge.id)?.retryAfter ?? 0;
        if (now < retryAfter || this.pollingTelegramBridgeIds.has(bridge.id)) {
          continue;
        }
        this.pollingTelegramBridgeIds.add(bridge.id);
        tasks.push(
          this.pollSingleTelegram(bridge, primaryToken).finally(() => {
            this.pollingTelegramBridgeIds.delete(bridge.id);
          }),
        );
      }
      if (tasks.length > 0) {
        await Promise.allSettled(tasks);
      }
    } finally {
      this.telegramPolling = false;
    }
  }

  private async pollSingleTelegram(bridge: MessagingBridge, botToken: string): Promise<void> {
    const storedOffset = this.offsetStore?.get(bridge.id);
    const offset = this.telegramOffsets.get(bridge.id) ?? storedOffset ?? 0;
    try {
      if (this.telegramWebhookCleared.get(bridge.id) !== botToken) {
        await fetch(`https://api.telegram.org/bot${botToken}/deleteWebhook?drop_pending_updates=false`, {
          signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
        })
          .then((r) => {
            if (r.ok) {
              this.telegramWebhookCleared.set(bridge.id, botToken);
            }
          })
          .catch(() => {});
      }
      if (this.stopped) return;
      const res = await fetch(
        `https://api.telegram.org/bot${botToken}/getUpdates?offset=${offset}&timeout=${BRIDGE_TELEGRAM_LONG_POLL_TIMEOUT_SEC}&limit=10&allowed_updates=${encodeURIComponent(JSON.stringify(["message", "callback_query"]))}`,
        { signal: AbortSignal.timeout(BRIDGE_TELEGRAM_LONG_POLL_ABORT_MS) },
      );
      if (this.stopped) return;
      if (!res.ok) {
        if (res.status === 409) {
          this.telegramWebhookCleared.delete(bridge.id);
        }
        if (res.status === 401 || res.status === 404) {
          this.telegramFatalErrors.set(bridge.id, botToken);
          this.telegramBackoff.delete(bridge.id);
          this.onBridgeStatus(bridge.id, "error", `Telegram HTTP ${res.status}: bot token rejected.`);
          return;
        }
        this.recordTelegramFailure(bridge.id);
        this.onBridgeStatus(bridge.id, "error", `Telegram HTTP ${res.status}`);
        return;
      }
      const payload = (await res.json()) as {
        ok?: boolean;
        result?: Array<{
          update_id: number;
          callback_query?: {
            id?: string;
            data?: string;
            from?: { id?: number | string; first_name?: string; username?: string };
            message?: { chat?: { id?: number | string } };
          };
          message?: {
            chat?: { id?: number | string };
            from?: { id?: number | string; first_name?: string; username?: string };
            text?: string;
            caption?: string;
            photo?: Array<{ file_id?: string }>;
            document?: { file_id?: string; file_name?: string; mime_type?: string };
            voice?: { file_id?: string; mime_type?: string };
            audio?: { file_id?: string; file_name?: string; mime_type?: string };
          };
        }>;
      };
      if (!payload.ok || !Array.isArray(payload.result)) {
        this.recordTelegramFailure(bridge.id);
        return;
      }

      this.telegramBackoff.delete(bridge.id);
      this.onBridgeStatus(bridge.id, "active", null);

      let highestUpdateId = offset - 1;
      let updateStates = this.telegramUpdateStates.get(bridge.id);
      if (!updateStates) {
        updateStates = new Map<number, "pending" | "done" | "failed" | "hold">();
        this.telegramUpdateStates.set(bridge.id, updateStates);
      }

      for (const update of payload.result) {
        if (update.update_id > highestUpdateId) {
          highestUpdateId = update.update_id;
        }

        // Handle Telegram inline keyboard callback button presses (e.g. Approve / Deny)
        if (update.callback_query?.data) {
          const cb = update.callback_query;
          const cbChatId = cb.message?.chat?.id !== undefined ? String(cb.message.chat.id) : "";
          const cbSenderId = cb.from?.id !== undefined ? String(cb.from.id).trim() : "";
          const cbUsername = cb.from?.username?.trim() ?? "";
          if (
            cbChatId &&
            (!bridge.allowedChatId || bridge.allowedChatId.trim() === cbChatId) &&
            matchesAllowedSender(bridge.allowedSenders, cbSenderId, cbUsername)
          ) {
            const cbSenderName = cb.from?.first_name || cb.from?.username || "Telegram User";
            const cbReply = await this.onIncomingMessage({
              bridge,
              senderName: cbSenderName,
              chatId: cbChatId,
              text: cb.data ?? "",
              callbackData: cb.data ?? "",
            }).catch(() => null);
            if (cb.id) {
              await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  callback_query_id: cb.id,
                  text: (cbReply ?? "Processed").slice(0, 180),
                }),
                signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
              }).catch(() => {});
            }
            if (cbReply && !this.stopped) {
              await this.sendOutbound(bridge, botToken, cbReply, cbChatId).catch(() => {});
            }
          }
          updateStates.set(update.update_id, "done");
          this.flushTelegramPersistedOffset(bridge.id);
          continue;
        }

        const msg = update.message;
        const text =
          msg?.text?.trim() ||
          msg?.caption?.trim() ||
          (msg?.voice
            ? "[Telegram Voice Note]"
            : msg?.audio
              ? `[Telegram Audio: ${msg.audio.file_name ?? "audio"}]`
              : msg?.document
                ? `[Telegram File: ${msg.document.file_name ?? "document"}]`
                : msg?.photo
                  ? "[Telegram Image]"
                  : "");
        const chatId = msg?.chat?.id !== undefined ? String(msg.chat.id) : "";
        if (!text || !chatId) {
          updateStates.set(update.update_id, "done");
          continue;
        }
        if (bridge.allowedChatId && bridge.allowedChatId.trim() !== chatId) {
          updateStates.set(update.update_id, "done");
          continue;
        }

        const senderId = msg?.from?.id !== undefined ? String(msg.from.id).trim() : "";
        const username = msg?.from?.username?.trim() ?? "";
        if (!matchesAllowedSender(bridge.allowedSenders, senderId, username)) {
          updateStates.set(update.update_id, "done");
          continue;
        }

        const updateId = update.update_id;
        updateStates.set(updateId, "pending");
        const senderName = msg?.from?.first_name || msg?.from?.username || "Telegram User";
        const queueKey = `${bridge.id}:${chatId}`;
        const prevForChat = this.telegramChatQueues.get(queueKey) ?? Promise.resolve();
        const nextForChat = prevForChat
          .catch(() => {})
          .then(async () => {
            if (this.stopped) return;
            try {
              // Send typing indicator immediately while downloading media / generating reply
              void this.sendTypingIndicator(bridge, botToken, chatId).catch(() => {});

              const attachments: IncomingBridgeAttachment[] = [];
              if (bridge.mediaEnabled !== false && msg) {
                const largestPhoto = Array.isArray(msg.photo) ? msg.photo[msg.photo.length - 1] : undefined;
                if (largestPhoto?.file_id) {
                  const downloaded = await this.downloadTelegramInboundFile(
                    botToken,
                    largestPhoto.file_id,
                    `tg-photo-${updateId}.jpg`,
                    "image/jpeg",
                    false,
                  );
                  if (downloaded) attachments.push(downloaded);
                }
                if (msg.document?.file_id) {
                  const downloaded = await this.downloadTelegramInboundFile(
                    botToken,
                    msg.document.file_id,
                    msg.document.file_name ?? `tg-doc-${updateId}`,
                    msg.document.mime_type ?? "application/octet-stream",
                    false,
                  );
                  if (downloaded) attachments.push(downloaded);
                }
                if (msg.voice?.file_id) {
                  const downloaded = await this.downloadTelegramInboundFile(
                    botToken,
                    msg.voice.file_id,
                    `tg-voice-${updateId}.ogg`,
                    msg.voice.mime_type ?? "audio/ogg",
                    true,
                  );
                  if (downloaded) attachments.push(downloaded);
                }
                if (msg.audio?.file_id) {
                  const downloaded = await this.downloadTelegramInboundFile(
                    botToken,
                    msg.audio.file_id,
                    msg.audio.file_name ?? `tg-audio-${updateId}.mp3`,
                    msg.audio.mime_type ?? "audio/mpeg",
                    true,
                  );
                  if (downloaded) attachments.push(downloaded);
                }
              }

              const reply = await this.onIncomingMessage({
                bridge,
                senderName,
                chatId,
                text,
                ...(attachments.length > 0 ? { attachments } : {}),
              });
              if (this.stopped) return;
              if (reply) {
                const out = await this.sendOutbound(bridge, botToken, reply, chatId);
                if (!out.ok && out.error) {
                  let enqueued = false;
                  if (this.onOutboundRetryEnqueue) {
                    try {
                      this.onOutboundRetryEnqueue({
                        bridgeId: bridge.id,
                        chatId,
                        content: reply,
                        error: out.error,
                      });
                      enqueued = true;
                    } catch {
                      enqueued = false;
                    }
                  }
                  if (enqueued) {
                    updateStates.set(updateId, "done");
                  } else {
                    updateStates.set(updateId, "hold");
                  }
                  this.flushTelegramPersistedOffset(bridge.id);
                  this.onBridgeStatus(bridge.id, "error", out.error);
                  return;
                }
              }
              updateStates.set(updateId, "done");
              this.flushTelegramPersistedOffset(bridge.id);
            } catch (err) {
              const errorText = redactBridgeSecrets(
                err instanceof Error ? err.message : "Telegram message handling error",
              );
              let enqueued = false;
              if (this.onOutboundRetryEnqueue) {
                try {
                  this.onOutboundRetryEnqueue({
                    bridgeId: bridge.id,
                    chatId,
                    content: `SapBot could not process this message. ${errorText}`,
                    error: errorText,
                  });
                  enqueued = true;
                } catch {
                  enqueued = false;
                }
              }
              if (!enqueued) {
                const errorReply = await this.sendOutbound(
                  bridge,
                  botToken,
                  `SapBot could not process this message. ${errorText}`,
                  chatId,
                ).catch(() => ({ ok: false, error: errorText }));
                enqueued = errorReply.ok;
              }
              updateStates.set(updateId, enqueued ? "done" : "hold");
              this.flushTelegramPersistedOffset(bridge.id);
              if (!this.stopped) {
                this.onBridgeStatus(bridge.id, "error", errorText);
              }
            }
          })
          .finally(() => {
            if (this.telegramChatQueues.get(queueKey) === nextForChat) {
              this.telegramChatQueues.delete(queueKey);
            }
          });
        this.telegramChatQueues.set(queueKey, nextForChat);
      }

      if (highestUpdateId >= offset) {
        // Advance in-memory poll offset so completed updates are not re-fetched.
        // Persisted offsetStore still waits until each update settles cleanly.
        const nextOffset = highestUpdateId + 1;
        const currentOffset = this.telegramOffsets.get(bridge.id) ?? offset;
        if (nextOffset > currentOffset) {
          this.telegramOffsets.set(bridge.id, nextOffset);
        }
        this.flushTelegramPersistedOffset(bridge.id);
      }
    } catch (err) {
      this.recordTelegramFailure(bridge.id);
      if (!this.stopped) {
        this.onBridgeStatus(
          bridge.id,
          "error",
          redactBridgeSecrets(err instanceof Error ? err.message : "Telegram polling error"),
        );
      }
    }
  }

  /** Handle public inbound webhook events for bridges configured with `inboundMode: "webhook"`. */
  async handleInboundWebhook(
    bridgeId: string,
    opts: {
      method: string;
      query: URLSearchParams;
      headers: Record<string, string | string[] | undefined>;
      rawBody: string;
    },
  ): Promise<{ status: number; body: unknown; rawText?: string }> {
    const entry = this.getActiveBridges().find((b) => b.bridge.id === bridgeId);
    if (!entry?.bridge.enabled || entry.bridge.inboundMode !== "webhook") {
      return { status: 404, body: { ok: false, message: "Webhook bridge not found or disabled" } };
    }
    const { bridge, botToken } = entry;
    const tokens = (botToken ?? "")
      .split(/[|,\s;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const headerVal = (name: string): string | null => {
      const raw = opts.headers[name.toLowerCase()];
      if (Array.isArray(raw)) return raw[0]?.trim() || null;
      return typeof raw === "string" && raw.trim() ? raw.trim() : null;
    };

    const safeEquals = (a: string, b: string): boolean => {
      const aBuf = Buffer.from(a, "utf8");
      const bBuf = Buffer.from(b, "utf8");
      if (aBuf.length !== bBuf.length) return false;
      return timingSafeEqual(aBuf, bBuf);
    };

    const matchesAnyToken = (candidate: string | null | undefined): boolean => {
      if (!candidate || tokens.length === 0) return false;
      return tokens.some((tok) => safeEquals(candidate, tok));
    };

    // 1. WhatsApp Cloud API verification challenge (GET)
    if (opts.method === "GET" && bridge.platform === "whatsapp") {
      const hubMode = opts.query.get("hub.mode");
      const verifyToken = opts.query.get("hub.verify_token");
      const challenge = opts.query.get("hub.challenge") ?? "";
      if (hubMode === "subscribe" && matchesAnyToken(verifyToken)) {
        return { status: 200, body: { ok: true }, rawText: challenge };
      }
      return { status: 403, body: { ok: false, message: "Invalid WhatsApp verify token" } };
    }

    if (opts.method !== "POST") {
      return { status: 405, body: { ok: false, message: "Method not allowed" } };
    }

    // Fail closed if no shared token/secret is configured on the webhook bridge
    if (tokens.length === 0) {
      return {
        status: 401,
        body: { ok: false, message: "Bridge webhook secret or token is not configured" },
      };
    }

    let parsedBody: Record<string, unknown> = {};
    if (opts.rawBody.trim().length > 0) {
      try {
        const parsed: unknown = JSON.parse(opts.rawBody);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return { status: 400, body: { ok: false, message: "Webhook payload must be a JSON object" } };
        }
        parsedBody = parsed as Record<string, unknown>;
      } catch {
        return { status: 400, body: { ok: false, message: "Invalid JSON webhook payload" } };
      }
    }

    const sapbotSecret =
      headerVal("x-sapbot-secret") ??
      opts.query.get("secret") ??
      (() => {
        const auth = headerVal("authorization");
        return auth && /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, "").trim() : null;
      })();

    const verifySlackHmac = (): boolean => {
      const sig = headerVal("x-slack-signature");
      const ts = headerVal("x-slack-request-timestamp");
      if (!sig || !ts) return false;
      const tsSec = Number.parseInt(ts, 10);
      if (!Number.isFinite(tsSec) || Math.abs(Math.floor(Date.now() / 1000) - tsSec) > 300) {
        return false;
      }
      const base = `v0:${ts}:${opts.rawBody}`;
      return tokens.some((tok) => {
        const digest = `v0=${createHmac("sha256", tok).update(base).digest("hex")}`;
        return safeEquals(digest, sig);
      });
    };

    const verifyMetaHmac = (): boolean => {
      const sig = headerVal("x-hub-signature-256");
      if (!sig) return false;
      return tokens.some((tok) => {
        const digest = `sha256=${createHmac("sha256", tok).update(opts.rawBody).digest("hex")}`;
        return safeEquals(digest, sig);
      });
    };

    let authenticated = matchesAnyToken(sapbotSecret);
    if (!authenticated && bridge.platform === "telegram") {
      authenticated = matchesAnyToken(headerVal("x-telegram-bot-api-secret-token"));
    } else if (!authenticated && bridge.platform === "slack") {
      authenticated =
        verifySlackHmac() || matchesAnyToken(typeof parsedBody.token === "string" ? parsedBody.token : null);
    } else if (!authenticated && bridge.platform === "whatsapp") {
      authenticated = verifyMetaHmac();
    } else if (!authenticated && bridge.platform === "discord") {
      authenticated = verifyDiscordEd25519Signature(
        tokens,
        headerVal("x-signature-timestamp"),
        headerVal("x-signature-ed25519"),
        opts.rawBody,
      );
    }

    if (!authenticated) {
      return { status: 401, body: { ok: false, message: "Invalid bridge webhook authentication" } };
    }

    const dispatchAsync = (
      chatId: string,
      senderName: string,
      text: string,
      senderId?: string,
      senderUsername?: string,
      callbackData?: string,
    ) => {
      if (bridge.platform === "whatsapp") {
        if (!isAllowedWhatsAppChat(bridge.allowedChatId, chatId)) {
          return false;
        }
        if (!isAllowedWhatsAppSender(bridge.allowedSenders, senderId ?? chatId, senderName)) {
          return false;
        }
      } else {
        if (bridge.allowedChatId && bridge.allowedChatId.trim() !== chatId) {
          return false;
        }
        if (!matchesAllowedSender(bridge.allowedSenders, senderId, senderUsername ?? senderName)) {
          return false;
        }
      }
      this.enqueueInboundChatTask(`${bridge.platform}:wh:${bridge.id}:${chatId}`, async () => {
        if (this.stopped) return;
        try {
          const reply = await this.onIncomingMessage({
            bridge,
            senderName,
            chatId,
            text,
            ...(callbackData ? { callbackData } : {}),
          });
          if (reply && !this.stopped) {
            const out = await this.sendOutbound(bridge, botToken, reply, chatId);
            if (!out.ok && out.error) {
              this.onOutboundRetryEnqueue?.({
                bridgeId: bridge.id,
                chatId,
                content: reply,
                error: out.error,
              });
              this.onBridgeStatus(bridge.id, "error", out.error);
            }
          }
        } catch (err) {
          this.onBridgeStatus(
            bridge.id,
            "error",
            redactBridgeSecrets(err instanceof Error ? err.message : "Webhook bridge dispatch error"),
          );
        }
      });
      return true;
    };

    if (bridge.platform === "slack") {
      if (parsedBody.type === "url_verification" && typeof parsedBody.challenge === "string") {
        return { status: 200, body: { challenge: parsedBody.challenge } };
      }
      const ev =
        parsedBody.event && typeof parsedBody.event === "object"
          ? (parsedBody.event as Record<string, unknown>)
          : null;
      if (
        ev &&
        (ev.type === "message" || ev.type === "app_mention") &&
        (!ev.subtype || ev.subtype === "file_share") &&
        !ev.bot_id &&
        typeof ev.text === "string" &&
        typeof ev.channel === "string"
      ) {
        if (typeof ev.ts === "string" && ev.ts.trim()) {
          const dedupeKey = `${bridge.id}:${ev.channel}:${ev.ts}`;
          if (this.slackRecentEventKeys.has(dedupeKey)) {
            return { status: 200, body: { ok: true } };
          }
          this.slackRecentEventKeys.add(dedupeKey);
          if (this.slackRecentEventKeys.size > 500) {
            const oldest = this.slackRecentEventKeys.values().next().value;
            if (oldest !== undefined) {
              this.slackRecentEventKeys.delete(oldest);
            }
          }
        }
        const sender = typeof ev.user === "string" ? ev.user : "Slack User";
        dispatchAsync(ev.channel, sender, ev.text, sender);
      }
      return { status: 200, body: { ok: true } };
    }

    if (bridge.platform === "telegram") {
      const cbq =
        parsedBody.callback_query && typeof parsedBody.callback_query === "object"
          ? (parsedBody.callback_query as {
              id?: string;
              data?: string;
              from?: { id?: number; username?: string; first_name?: string };
              message?: { chat?: { id?: number } };
            })
          : null;
      if (cbq?.data?.trim() && cbq.message?.chat?.id !== undefined) {
        const cbChatId = String(cbq.message.chat.id);
        const cbUsername = cbq.from?.username;
        const cbSenderName = cbq.from?.first_name || cbUsername || "Telegram User";
        const cbSenderId = cbq.from?.id !== undefined ? String(cbq.from.id) : cbUsername;
        const cbData = cbq.data.trim();
        const dispatched = dispatchAsync(cbChatId, cbSenderName, cbData, cbSenderId, cbUsername, cbData);
        if (dispatched && cbq.id && botToken) {
          const primaryToken = botToken
            .split(/[|,\s;]+/)
            .map((s) => s.trim())
            .filter(Boolean)[0];
          if (primaryToken) {
            void fetch(`https://api.telegram.org/bot${primaryToken}/answerCallbackQuery`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ callback_query_id: cbq.id, text: "Keputusan diterima." }),
              signal: AbortSignal.timeout(5_000),
            }).catch(() => {});
          }
        }
        return { status: 200, body: { ok: true } };
      }
      const msg =
        (parsedBody.message && typeof parsedBody.message === "object"
          ? (parsedBody.message as Record<string, unknown>)
          : null) ??
        (parsedBody.edited_message && typeof parsedBody.edited_message === "object"
          ? (parsedBody.edited_message as Record<string, unknown>)
          : null);
      const chatObj =
        msg?.chat && typeof msg.chat === "object" ? (msg.chat as Record<string, unknown>) : null;
      const fromObj =
        msg?.from && typeof msg.from === "object" ? (msg.from as Record<string, unknown>) : null;
      const chatId = chatObj?.id !== undefined ? String(chatObj.id) : "";
      const rawText =
        typeof msg?.text === "string" ? msg.text : typeof msg?.caption === "string" ? msg.caption : "";
      if (chatId && rawText.trim()) {
        const username = typeof fromObj?.username === "string" ? fromObj.username : undefined;
        const senderName =
          (typeof fromObj?.first_name === "string" && fromObj.first_name) || username || "Telegram User";
        const senderId = fromObj?.id !== undefined ? String(fromObj.id) : username;
        dispatchAsync(chatId, senderName, rawText, senderId, username);
      }
      return { status: 200, body: { ok: true } };
    }

    if (bridge.platform === "whatsapp") {
      const entries = Array.isArray(parsedBody.entry) ? parsedBody.entry : [];
      for (const rawEntry of entries) {
        const changes =
          rawEntry &&
          typeof rawEntry === "object" &&
          Array.isArray((rawEntry as Record<string, unknown>).changes)
            ? ((rawEntry as Record<string, unknown>).changes as Array<Record<string, unknown>>)
            : [];
        for (const change of changes) {
          const val =
            change?.value && typeof change.value === "object"
              ? (change.value as Record<string, unknown>)
              : null;
          const contacts = Array.isArray(val?.contacts)
            ? (val.contacts as Array<Record<string, unknown>>)
            : [];
          const messages = Array.isArray(val?.messages)
            ? (val.messages as Array<Record<string, unknown>>)
            : [];
          for (const msg of messages) {
            const from = typeof msg.from === "string" ? msg.from : "";
            const textObj =
              msg.text && typeof msg.text === "object" ? (msg.text as Record<string, unknown>) : null;
            const body = typeof textObj?.body === "string" ? textObj.body : "";
            if (from && body.trim()) {
              const contactProfile =
                contacts[0]?.profile && typeof contacts[0].profile === "object"
                  ? (contacts[0].profile as Record<string, unknown>)
                  : null;
              const senderName = (typeof contactProfile?.name === "string" && contactProfile.name) || from;
              dispatchAsync(from, senderName, body, from);
            }
          }
        }
      }
      return { status: 200, body: { ok: true } };
    }

    if (bridge.platform === "discord") {
      if (parsedBody.type === 1) {
        return { status: 200, body: { type: 1 } };
      }
      // Discord interactive button click (MESSAGE_COMPONENT, type 3)
      if (parsedBody.type === 3 && parsedBody.data && typeof parsedBody.data === "object") {
        const compData = parsedBody.data as { custom_id?: string };
        const customId = typeof compData.custom_id === "string" ? compData.custom_id.trim() : "";
        const chatId =
          typeof parsedBody.channel_id === "string"
            ? parsedBody.channel_id
            : (bridge.allowedChatId ?? "discord-webhook");
        const memberUser = (parsedBody.member as { user?: { id?: string; username?: string } } | undefined)
          ?.user;
        const directUser = parsedBody.user as { id?: string; username?: string } | undefined;
        const senderName = memberUser?.username || directUser?.username || "Discord User";
        const senderId = memberUser?.id || directUser?.id || senderName;
        if (customId) {
          dispatchAsync(chatId, senderName, customId, senderId, senderName, customId);
          return {
            status: 200,
            body: {
              type: 4,
              data: { content: "Decision received by SapBot.", flags: 64 },
            },
          };
        }
      }
      const chatId =
        typeof parsedBody.channelId === "string"
          ? parsedBody.channelId
          : typeof parsedBody.channel_id === "string"
            ? parsedBody.channel_id
            : (bridge.allowedChatId ?? "discord-webhook");
      const text =
        typeof parsedBody.content === "string"
          ? parsedBody.content
          : typeof parsedBody.text === "string"
            ? parsedBody.text
            : "";
      if (text.trim()) {
        const senderName =
          (typeof parsedBody.senderName === "string" && parsedBody.senderName) ||
          (typeof parsedBody.author === "string" && parsedBody.author) ||
          "Discord User";
        dispatchAsync(chatId, senderName, text, senderName);
      }
      return { status: 200, body: { ok: true } };
    }

    return { status: 400, body: { ok: false, message: "Unsupported bridge platform" } };
  }

  /** Sends a lightweight typing indicator on supported platforms (Telegram / Discord). */
  async sendTypingIndicator(
    bridge: MessagingBridge,
    botToken: string | null,
    overrideChatId?: string,
  ): Promise<void> {
    const primaryToken =
      botToken
        ?.split(/[|,\s;]+/)
        .map((s) => s.trim())
        .filter(Boolean)[0] ?? null;
    const chatId = (overrideChatId ?? bridge.allowedChatId)?.trim();
    if (!primaryToken || !chatId) return;

    if (bridge.platform === "telegram") {
      await fetch(`https://api.telegram.org/bot${primaryToken}/sendChatAction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, action: "typing" }),
        signal: AbortSignal.timeout(5_000),
      }).catch(() => {});
    } else if (bridge.platform === "discord" && !/[/\\?#\s]/.test(chatId)) {
      await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(chatId)}/typing`, {
        method: "POST",
        headers: { Authorization: `Bot ${primaryToken}` },
        signal: AbortSignal.timeout(5_000),
      }).catch(() => {});
    }
  }

  /**
   * Sends an interactive Approve / Deny prompt using native inline buttons on Telegram,
   * Discord Action Row buttons, Slack Block Kit actions, or WhatsApp numbered reply prompt.
   */
  async sendInteractivePrompt(
    bridge: MessagingBridge,
    botToken: string | null,
    overrideChatId: string | undefined,
    prompt: BridgeInteractivePrompt,
  ): Promise<{ ok: boolean; error: string | null }> {
    const approveLabel = prompt.approveLabel?.trim() || "Setujui";
    const denyLabel = prompt.denyLabel?.trim() || "Tolak";
    const approveData = `sapbot:approve:${prompt.interactionId}`;
    const denyData = `sapbot:deny:${prompt.interactionId}`;
    const primaryToken =
      botToken
        ?.split(/[|,\s;]+/)
        .map((s) => s.trim())
        .filter(Boolean)[0] ?? null;
    const chatId = (overrideChatId ?? bridge.allowedChatId)?.trim();

    try {
      if (bridge.platform === "telegram" && primaryToken && chatId) {
        const res = await fetch(`https://api.telegram.org/bot${primaryToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: `🔔 ${prompt.title}\n\n${prompt.summary}\n\n(Atau balas: /approve ${prompt.interactionId.slice(0, 8)} / /deny ${prompt.interactionId.slice(0, 8)})`,
            reply_markup: {
              inline_keyboard: [
                [
                  { text: `✅ ${approveLabel}`, callback_data: approveData },
                  { text: `❌ ${denyLabel}`, callback_data: denyData },
                ],
              ],
            },
          }),
          signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
        });
        if (!res.ok) {
          return { ok: false, error: redactBridgeSecrets(`Telegram interactive HTTP ${res.status}`) };
        }
        return { ok: true, error: null };
      }

      if (bridge.platform === "discord" && primaryToken && chatId && !/[/\\?#\s]/.test(chatId)) {
        const res = await fetch(
          `https://discord.com/api/v10/channels/${encodeURIComponent(chatId)}/messages`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bot ${primaryToken}`,
            },
            body: JSON.stringify({
              content: `🔔 **${prompt.title}**\n${prompt.summary}`,
              components: [
                {
                  type: 1,
                  components: [
                    { type: 2, style: 3, label: approveLabel, custom_id: approveData },
                    { type: 2, style: 4, label: denyLabel, custom_id: denyData },
                  ],
                },
              ],
            }),
            signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
          },
        );
        if (!res.ok) {
          return { ok: false, error: redactBridgeSecrets(`Discord interactive HTTP ${res.status}`) };
        }
        return { ok: true, error: null };
      }

      if (bridge.platform === "slack") {
        const { botToken: slackBotToken } = this.splitSlackTokens(botToken, bridge.webhookUrl);
        if (slackBotToken && chatId) {
          const res = await fetch("https://slack.com/api/chat.postMessage", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${slackBotToken}`,
            },
            body: JSON.stringify({
              channel: chatId,
              text: `${prompt.title}: ${prompt.summary}`,
              blocks: [
                {
                  type: "section",
                  text: { type: "mrkdwn", text: `*🔔 ${prompt.title}*\n${prompt.summary}` },
                },
                {
                  type: "actions",
                  elements: [
                    {
                      type: "button",
                      style: "primary",
                      text: { type: "plain_text", text: approveLabel },
                      action_id: approveData,
                      value: approveData,
                    },
                    {
                      type: "button",
                      style: "danger",
                      text: { type: "plain_text", text: denyLabel },
                      action_id: denyData,
                      value: denyData,
                    },
                  ],
                },
              ],
            }),
            signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS),
          });
          if (!res.ok) {
            return { ok: false, error: `Slack interactive HTTP ${res.status}` };
          }
          const slackPayload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
          if (slackPayload.ok === false) {
            return {
              ok: false,
              error: redactBridgeSecrets(`Slack interactive error: ${slackPayload.error ?? "unknown"}`),
            };
          }
          return { ok: true, error: null };
        }
      }

      // WhatsApp & fallback: clear numbered reply instructions
      const fallbackText = [
        `🔔 *${prompt.title}*`,
        prompt.summary,
        "",
        `Balas *1* untuk *${approveLabel}* atau *2* untuk *${denyLabel}*`,
        `(ID: \`${prompt.interactionId.slice(0, 8)}\`)`,
      ].join("\n");
      return this.sendOutbound(bridge, botToken, fallbackText, overrideChatId);
    } catch (err) {
      return {
        ok: false,
        error: redactBridgeSecrets(err instanceof Error ? err.message : "Interactive bridge prompt failed"),
      };
    }
  }

  private async downloadTelegramInboundFile(
    botToken: string,
    fileId: string,
    fallbackName: string,
    mimeType: string,
    isVoiceNote: boolean,
  ): Promise<IncomingBridgeAttachment | null> {
    try {
      const infoRes = await fetch(
        `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
        { signal: AbortSignal.timeout(BRIDGE_HTTP_TIMEOUT_MS) },
      );
      if (!infoRes.ok) return null;
      const info = (await infoRes.json()) as {
        ok?: boolean;
        result?: { file_path?: string; file_size?: number };
      };
      const remotePath = info.result?.file_path?.trim();
      if (!info.ok || !remotePath) return null;
      if (typeof info.result?.file_size === "number" && info.result.file_size > 15 * 1024 * 1024) {
        return null;
      }
      const dlRes = await fetch(`https://api.telegram.org/file/bot${botToken}/${remotePath}`, {
        signal: AbortSignal.timeout(BRIDGE_MEDIA_TIMEOUT_MS),
      });
      if (!dlRes.ok) return null;
      const bytes = new Uint8Array(await dlRes.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > 15 * 1024 * 1024) return null;

      const mediaDir = path.join(os.tmpdir(), "sapbot-bridge-media");
      mkdirSync(mediaDir, { recursive: true });
      const safeName = fallbackName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "media.bin";
      const filePath = path.join(mediaDir, `${randomUUID().slice(0, 8)}-${safeName}`);
      await writeFile(filePath, bytes);
      void pruneStaleBridgeMediaTempFiles().catch(() => {});
      return {
        filePath,
        fileName: safeName,
        mimeType,
        isVoiceNote,
      };
    } catch {
      return null;
    }
  }

  private async downloadUrlInboundFile(
    url: string,
    headers: Record<string, string> | undefined,
    fallbackName: string,
    mimeType: string,
    isVoiceNote: boolean,
  ): Promise<IncomingBridgeAttachment | null> {
    try {
      const fetched = await safePublicFetch(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(BRIDGE_MEDIA_TIMEOUT_MS),
      });
      if (!fetched.response.ok) return null;
      const bytes = new Uint8Array(await fetched.response.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > 15 * 1024 * 1024) return null;
      const mediaDir = path.join(os.tmpdir(), "sapbot-bridge-media");
      mkdirSync(mediaDir, { recursive: true });
      const safeName = fallbackName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "media.bin";
      const filePath = path.join(mediaDir, `${randomUUID().slice(0, 8)}-${safeName}`);
      await writeFile(filePath, bytes);
      void pruneStaleBridgeMediaTempFiles().catch(() => {});
      return {
        filePath,
        fileName: safeName,
        mimeType,
        isVoiceNote,
      };
    } catch {
      return null;
    }
  }
}
