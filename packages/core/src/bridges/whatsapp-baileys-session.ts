import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import QRCode from "qrcode";
import { splitBridgeMessageChunks } from "./chunking.js";

const MAX_WA_MEDIA_BYTES = 25 * 1024 * 1024;
const MAX_WA_INBOUND_MEDIA_BYTES = 15 * 1024 * 1024;
const BAILEYS_VERSION_TIMEOUT_MS = 8_000;

export type WhatsAppDisconnectAction = "reauth" | "conflict" | "restart" | "reconnect";

export function classifyWhatsAppDisconnect(statusCode: number | undefined): WhatsAppDisconnectAction {
  if (statusCode === 401 || statusCode === 500 || statusCode === 411 || statusCode === 403) {
    return "reauth";
  }
  if (statusCode === 440) return "conflict";
  if (statusCode === 515) return "restart";
  return "reconnect";
}

async function withTimeout<T>(task: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface WhatsAppInboundAttachment {
  filePath: string;
  fileName: string;
  mimeType: string;
  isVoiceNote?: boolean;
}

export interface WhatsAppRawMessageContent {
  conversation?: string;
  extendedTextMessage?: { text?: string };
  imageMessage?: { caption?: string; mimetype?: string };
  videoMessage?: { caption?: string; mimetype?: string };
  audioMessage?: { mimetype?: string; ptt?: boolean };
  documentMessage?: { caption?: string; fileName?: string; mimetype?: string };
}

export function extractWhatsAppMessageText(message?: WhatsAppRawMessageContent | null): string {
  if (!message) return "";
  return (
    message.conversation ||
    message.extendedTextMessage?.text ||
    message.imageMessage?.caption ||
    message.videoMessage?.caption ||
    (message.documentMessage
      ? `[Document: ${message.documentMessage.fileName ?? "file"}] ${message.documentMessage.caption ?? ""}`.trim()
      : "") ||
    (message.audioMessage ? "[WhatsApp Voice Note]" : "") ||
    (message.imageMessage ? "[WhatsApp Image]" : "") ||
    (message.videoMessage ? "[WhatsApp Video]" : "")
  );
}

export function describeWhatsAppMediaAttachment(
  message?: WhatsAppRawMessageContent | null,
): { fileName: string; mimeType: string; isVoiceNote: boolean } | null {
  if (!message) return null;
  if (message.audioMessage) {
    const mimeType = message.audioMessage.mimetype?.split(";")[0]?.trim() || "audio/ogg";
    const ext =
      mimeType.includes("mpeg") || mimeType.includes("mp3")
        ? "mp3"
        : mimeType.includes("mp4")
          ? "m4a"
          : "ogg";
    return {
      fileName: `whatsapp-voice.${ext}`,
      mimeType,
      isVoiceNote: Boolean(message.audioMessage.ptt ?? true),
    };
  }
  if (message.imageMessage) {
    const mimeType = message.imageMessage.mimetype?.split(";")[0]?.trim() || "image/jpeg";
    const ext = mimeType.includes("png") ? "png" : mimeType.includes("webp") ? "webp" : "jpg";
    return { fileName: `whatsapp-image.${ext}`, mimeType, isVoiceNote: false };
  }
  if (message.documentMessage) {
    const mimeType = message.documentMessage.mimetype?.split(";")[0]?.trim() || "application/octet-stream";
    return {
      fileName: message.documentMessage.fileName?.trim() || "whatsapp-document.bin",
      mimeType,
      isVoiceNote: false,
    };
  }
  return null;
}

export interface WhatsAppSessionCallbacks {
  onQrCode: (qrDataUrl: string | null) => void;
  onConnected: (identity: string) => void;
  onErrorOrClosed: (message: string | null, status: "active" | "idle" | "error" | "awaiting_qr") => void;
  onSessionTerminated?: (reason: "loggedOut" | "stopped") => void;
  isMediaEnabled?: () => boolean;
  onIncomingMessage: (msg: {
    senderName: string;
    senderJid?: string;
    senderAltJid?: string;
    chatId: string;
    altChatId?: string;
    text: string;
    attachments?: WhatsAppInboundAttachment[];
  }) => Promise<string | null>;
}

interface BaileysSocketLike {
  ev: {
    on: (event: string, listener: (...args: unknown[]) => void) => void;
  };
  user?: { id?: string; name?: string };
  sendMessage: (jid: string, content: Record<string, unknown>) => Promise<unknown>;
  logout?: () => Promise<void>;
  end?: (error?: Error) => void;
}

/**
 * Manages a live multi-device WhatsApp Web session via Baileys (`baileys`),
 * persisting Signal keys in an isolated per-bridge directory and streaming
 * scannable QR codes to the desktop / mobile pairing UI.
 */
export class WhatsAppBaileysSession {
  private socket: BaileysSocketLike | null = null;
  private stopped = false;
  private lastQrDataUrl: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private startGeneration = 0;
  private credsSaveChain: Promise<void> = Promise.resolve();
  private readonly perChatQueue = new Map<string, Promise<void>>();

  constructor(
    private readonly authDir: string,
    private readonly callbacks: WhatsAppSessionCallbacks,
  ) {}

  getQrDataUrl(): string | null {
    return this.lastQrDataUrl;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnectAfterStartFailure(): void {
    if (this.stopped) return;
    const delayMs = Math.min(60_000, 2_500 * 2 ** Math.min(this.reconnectAttempts, 5));
    this.reconnectAttempts += 1;
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) {
        void this.start().catch((err) => {
          this.callbacks.onErrorOrClosed(
            err instanceof Error ? err.message : "WhatsApp reconnect error",
            "error",
          );
          this.scheduleReconnectAfterStartFailure();
        });
      }
    }, delayMs);
    this.reconnectTimer.unref();
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.clearReconnectTimer();
    const generation = ++this.startGeneration;

    try {
      await this.startSocket(generation);
    } catch (err) {
      if (this.stopped || generation !== this.startGeneration) return;
      this.callbacks.onErrorOrClosed(err instanceof Error ? err.message : "WhatsApp start failed", "error");
      this.scheduleReconnectAfterStartFailure();
    }
  }

  private async startSocket(generation: number): Promise<void> {
    await mkdir(this.authDir, { recursive: true });
    if (this.stopped || generation !== this.startGeneration) return;

    const baileysMod = await import("baileys");
    const makeWASocket =
      (baileysMod.default as unknown as (opts: Record<string, unknown>) => BaileysSocketLike) ??
      (baileysMod.makeWASocket as unknown as (opts: Record<string, unknown>) => BaileysSocketLike);
    const { useMultiFileAuthState, fetchLatestBaileysVersion } = baileysMod;

    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    const versionInfo = await withTimeout(
      fetchLatestBaileysVersion(),
      BAILEYS_VERSION_TIMEOUT_MS,
      "WhatsApp version lookup",
    ).catch(() => ({ version: undefined }));
    if (this.stopped || generation !== this.startGeneration) return;

    const sock = makeWASocket({
      version: versionInfo.version,
      auth: state,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      browser: ["SapBot", "Desktop", "1.0.0"],
    });
    if (this.stopped || generation !== this.startGeneration) {
      try {
        sock.end?.();
      } catch {
        // Ignore teardown during aborted start
      }
      return;
    }
    this.socket = sock;

    sock.ev.on("creds.update", () => {
      this.credsSaveChain = this.credsSaveChain
        .catch(() => {})
        .then(() => saveCreds())
        .catch((err) => {
          console.warn("[WhatsApp] Failed saving Signal creds:", err instanceof Error ? err.message : err);
        });
    });

    sock.ev.on("connection.update", (rawUpdate: unknown) => {
      if (this.stopped || this.socket !== sock) return;
      const update = rawUpdate as {
        connection?: string;
        qr?: string;
        lastDisconnect?: { error?: { output?: { statusCode?: number }; message?: string } };
      };

      if (update.qr) {
        void QRCode.toDataURL(update.qr, { width: 280, margin: 1 })
          .then((url) => {
            if (this.stopped || this.socket !== sock) return;
            this.lastQrDataUrl = url;
            this.callbacks.onQrCode(url);
          })
          .catch(() => {
            // Ignore transient QR encode errors
          });
      }

      if (update.connection === "open") {
        this.reconnectAttempts = 0;
        this.lastQrDataUrl = null;
        this.callbacks.onQrCode(null);
        const identity = sock.user?.id || sock.user?.name || "WhatsApp Linked";
        this.callbacks.onConnected(identity);
        this.callbacks.onErrorOrClosed(null, "active");
      }

      if (update.connection === "close") {
        if (this.socket === sock) {
          this.socket = null;
        }
        const statusCode = update.lastDisconnect?.error?.output?.statusCode;
        const action = classifyWhatsAppDisconnect(statusCode);
        const msg = update.lastDisconnect?.error?.message ?? null;

        if (action === "reauth") {
          this.stopped = true;
          this.clearReconnectTimer();
          this.reconnectAttempts = 0;
          this.lastQrDataUrl = null;
          this.callbacks.onQrCode(null);
          this.callbacks.onErrorOrClosed("WhatsApp session logged out. Scan QR again to link.", "idle");
          this.callbacks.onSessionTerminated?.("loggedOut");
          void rm(this.authDir, { recursive: true, force: true }).catch((err) => {
            console.warn(
              "[WhatsApp] Failed removing loggedOut auth dir:",
              err instanceof Error ? err.message : err,
            );
          });
          return;
        }

        if (action === "conflict") {
          this.stopped = true;
          this.clearReconnectTimer();
          this.reconnectAttempts = 0;
          this.callbacks.onErrorOrClosed(
            "WhatsApp connection was replaced by another session. Reconnect from SapBot to continue.",
            "error",
          );
          this.callbacks.onSessionTerminated?.("stopped");
          return;
        }

        if (!this.stopped) {
          const delayMs =
            action === "restart" ? 500 : Math.min(60_000, 2_500 * 2 ** Math.min(this.reconnectAttempts, 5));
          this.reconnectAttempts += 1;
          this.callbacks.onErrorOrClosed(msg ?? "Reconnecting WhatsApp Web socket...", "idle");
          this.clearReconnectTimer();
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.stopped) {
              void this.start().catch((err) => {
                this.callbacks.onErrorOrClosed(
                  err instanceof Error ? err.message : "WhatsApp reconnect error",
                  "error",
                );
                this.scheduleReconnectAfterStartFailure();
              });
            }
          }, delayMs);
          this.reconnectTimer.unref();
        }
      }
    });

    sock.ev.on("messages.upsert", (rawPayload: unknown) => {
      if (this.stopped || this.socket !== sock) return;
      const payload = rawPayload as {
        type?: string;
        messages?: Array<{
          key?: {
            fromMe?: boolean;
            remoteJid?: string;
            remoteJidAlt?: string;
            participant?: string;
            participantAlt?: string;
            senderPn?: string;
            participantPn?: string;
          };
          pushName?: string;
          message?: WhatsAppRawMessageContent;
        }>;
      };
      if (payload.type && payload.type !== "notify") return;
      for (const m of payload.messages ?? []) {
        if (m.key?.fromMe) continue;
        const jid = m.key?.remoteJid;
        if (!jid || jid === "status@broadcast") continue;
        const senderJid = m.key?.participant || jid;
        const senderAltJid =
          m.key?.participantAlt ||
          m.key?.participantPn ||
          m.key?.remoteJidAlt ||
          m.key?.senderPn ||
          undefined;
        const text = extractWhatsAppMessageText(m.message);
        if (!text.trim()) continue;
        const senderName = m.pushName || (senderAltJid || senderJid).replace(/@s\.whatsapp\.net$/, "");
        const prev = this.perChatQueue.get(jid) ?? Promise.resolve();
        const next = prev
          .catch(() => {})
          .then(async () => {
            if (this.stopped) return;
            const altChatId = m.key?.remoteJidAlt || m.key?.senderPn || undefined;
            const attachments: WhatsAppInboundAttachment[] = [];
            const mediaMeta =
              this.callbacks.isMediaEnabled?.() !== false ? describeWhatsAppMediaAttachment(m.message) : null;
            if (mediaMeta && typeof baileysMod.downloadMediaMessage === "function") {
              try {
                const downloaded = await (
                  baileysMod.downloadMediaMessage as (
                    msg: unknown,
                    type: "buffer",
                    options: Record<string, unknown>,
                  ) => Promise<Buffer | Uint8Array>
                )(m, "buffer", {});
                if (
                  downloaded &&
                  downloaded.byteLength > 0 &&
                  downloaded.byteLength <= MAX_WA_INBOUND_MEDIA_BYTES
                ) {
                  const mediaDir = path.join(os.tmpdir(), "sapbot-bridge-media");
                  await mkdir(mediaDir, { recursive: true });
                  const safeName =
                    mediaMeta.fileName.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "media.bin";
                  const filePath = path.join(mediaDir, `${randomUUID().slice(0, 8)}-${safeName}`);
                  await writeFile(filePath, downloaded);
                  attachments.push({
                    filePath,
                    fileName: safeName,
                    mimeType: mediaMeta.mimeType,
                    isVoiceNote: mediaMeta.isVoiceNote,
                  });
                }
              } catch {
                // Continue with caption/placeholder text if media download fails
              }
            }
            const reply = await this.callbacks.onIncomingMessage({
              senderName,
              senderJid,
              senderAltJid,
              chatId: jid,
              altChatId,
              text: text.trim(),
              ...(attachments.length > 0 ? { attachments } : {}),
            });
            if (reply?.trim() && !this.stopped) {
              const sendRes = await this.sendTextOrMedia(jid, reply.trim());
              if (!sendRes.ok && sendRes.error) {
                this.callbacks.onErrorOrClosed(sendRes.error, "error");
              }
            }
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : "WhatsApp message handling error";
            this.callbacks.onErrorOrClosed(msg, "error");
          })
          .finally(() => {
            if (this.perChatQueue.get(jid) === next) {
              this.perChatQueue.delete(jid);
            }
          });
        this.perChatQueue.set(jid, next);
      }
    });
  }

  async sendTextOrMedia(
    rawTarget: string,
    text: string,
    attachmentPaths?: string[],
  ): Promise<{ ok: boolean; error: string | null }> {
    if (!this.socket) {
      return { ok: false, error: "WhatsApp Web socket is not connected yet. Scan QR first." };
    }
    const jid = rawTarget.includes("@") ? rawTarget : `${rawTarget.replace(/[^\d]/g, "")}@s.whatsapp.net`;
    if (!jid || jid.startsWith("@")) {
      return {
        ok: false,
        error: "Valid recipient phone number or JID (e.g. 62812...@s.whatsapp.net) required.",
      };
    }

    try {
      if (attachmentPaths && attachmentPaths.length > 0) {
        let sentCount = 0;
        const captionChunks = text.trim() ? splitBridgeMessageChunks(text.trim(), 1024) : [];
        for (let idx = 0; idx < attachmentPaths.length; idx += 1) {
          const mediaPath = attachmentPaths[idx];
          if (!mediaPath) continue;
          const info = await stat(mediaPath);
          if (info.size > MAX_WA_MEDIA_BYTES) {
            return {
              ok: false,
              error: `Attachment "${path.basename(mediaPath)}" exceeds 25MB WhatsApp limit.`,
            };
          }
          const buf = await readFile(mediaPath);
          const ext = path.extname(mediaPath).toLowerCase();
          const caption = idx === 0 ? captionChunks[0] : undefined;
          if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
            await this.socket.sendMessage(jid, { image: buf, caption });
          } else {
            await this.socket.sendMessage(jid, {
              document: buf,
              fileName: path.basename(mediaPath),
              mimetype: "application/octet-stream",
              caption,
            });
          }
          sentCount += 1;
        }
        if (sentCount > 0) {
          if (captionChunks.length > 1) {
            for (const chunk of splitBridgeMessageChunks(captionChunks.slice(1).join("\n\n"), 4000)) {
              await this.socket.sendMessage(jid, { text: chunk });
            }
          }
          return { ok: true, error: null };
        }
      }

      const chunks = splitBridgeMessageChunks(text, 4000);
      for (const chunk of chunks.length > 0 ? chunks : [""]) {
        if (!chunk) continue;
        await this.socket.sendMessage(jid, { text: chunk });
      }
      return { ok: true, error: null };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to send WhatsApp message",
      };
    }
  }

  async stop(logout = false): Promise<void> {
    this.stopped = true;
    this.startGeneration += 1;
    this.clearReconnectTimer();
    const sock = this.socket;
    this.socket = null;
    this.lastQrDataUrl = null;
    if (sock) {
      try {
        if (logout && sock.logout) {
          await Promise.race([
            sock.logout().catch(() => {}),
            new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 5_000);
              t.unref();
            }),
          ]);
        }
        sock.end?.();
      } catch {
        // Ignore teardown errors
      }
    }
    if (logout) {
      await rm(this.authDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
