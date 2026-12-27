import { z } from "zod";
import {
  AgentGovernanceDraftSchema,
  AgentMailItemSchema,
  AgentSchema,
  AgentWaitSchema,
  ArtifactCommentSchema,
  ArtifactSchema,
  BrowserControlStateSchema,
  ChannelMessageSchema,
  ChannelSchema,
  DailyBriefRecordSchema,
  HeartbeatEventSchema,
  InteractionRequestSchema,
  InteractionStatusSchema,
  MacNodeStatusSchema,
  McpServerSchema,
  MessageBlockSchema,
  MessageSchema,
  MessagingBridgeSchema,
  NotificationInboxItemSchema,
  ProjectIssueSchema,
  ProjectSchema,
  ProviderAuthFlowStateSchema,
  QueueItemSchema,
  type RemoteDesktopFrame,
  RoutineItemSchema,
  TaskLeaseSchema,
  ThreadSchema,
  ToolCallRecordSchema,
  TurnCheckpointSchema,
  UsageRecordSchema,
  WatchdogAlertSchema,
  WorkflowRunSchema,
} from "./models";

export const SAPBOT_PAIR_PROTOCOL = "sapbot:";
export const SAPBOT_PAIR_HOST = "pair";

export interface PairingPayload {
  url: string;
  token: string;
  name: string;
  environmentId?: string;
}

export type MobileQrScanResult =
  | { kind: "mac-pair"; payload: PairingPayload }
  | { kind: "vps-url"; url: string };

const SENSITIVE_QR_PARAM_NAMES = new Set([
  "token",
  "pairingtoken",
  "password",
  "passphrase",
  "secret",
  "code",
  "apikey",
  "api_key",
]);

/**
 * Normalize a standalone VPS server URL for QR display and scanning.
 * Accepts only plain http(s) URLs with zero embedded credentials or token params
 * so a VPS connect QR strictly encodes only the server address.
 */
export function normalizeVpsConnectUrl(rawUrl: string): string | null {
  try {
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    const httpUrl = new URL(trimmed);
    if (httpUrl.protocol !== "http:" && httpUrl.protocol !== "https:") {
      return null;
    }
    if (httpUrl.username || httpUrl.password) {
      return null;
    }
    for (const [key] of httpUrl.searchParams.entries()) {
      if (SENSITIVE_QR_PARAM_NAMES.has(key.toLowerCase())) {
        return null;
      }
    }
    if (
      httpUrl.hash &&
      /(?:^|[&#])(token|pairingtoken|password|passphrase|secret|code|apikey|api_key)=/i.test(httpUrl.hash)
    ) {
      return null;
    }
    const cleanPath = httpUrl.pathname === "/" ? "" : httpUrl.pathname.replace(/\/+$/, "");
    return `${httpUrl.origin}${cleanPath}`;
  } catch {
    return null;
  }
}

/**
 * Discriminate scanned QR codes between:
 * - Mac local pairing links (`sapbot://pair?...#token=...`)
 * - Standalone VPS server URLs (`https://...` / `http://...`, zero credentials)
 */
export function parseMobileQrCodePayload(rawQrData: string): MobileQrScanResult | null {
  const pairing = parsePairingUrl(rawQrData);
  if (pairing) {
    return { kind: "mac-pair", payload: pairing };
  }
  const vpsUrl = normalizeVpsConnectUrl(rawQrData);
  if (vpsUrl) {
    return { kind: "vps-url", url: vpsUrl };
  }
  return null;
}

export function buildPairingUrl(payload: PairingPayload): string {
  const params = new URLSearchParams();
  params.set("url", payload.url);
  params.set("name", payload.name);
  if (payload.environmentId?.trim()) {
    params.set("env", payload.environmentId.trim());
  }
  return `${SAPBOT_PAIR_PROTOCOL}//${SAPBOT_PAIR_HOST}?${params.toString()}#token=${encodeURIComponent(payload.token)}`;
}

export function parsePairingUrl(rawUrl: string): PairingPayload | null {
  try {
    const trimmed = rawUrl.trim();
    // Parse custom scheme authority explicitly because React Native's built-in URL
    // polyfill matches only http(s):// when reading `.hostname`.
    const schemeMatch = /^([a-zA-Z][a-zA-Z\d+\-.]*:)\/\/([^/?#]+)(?:[/?#]|$)/.exec(trimmed);
    const protocol = schemeMatch?.[1]?.toLowerCase() ?? "";
    const host = schemeMatch?.[2]?.toLowerCase() ?? "";
    if (protocol !== SAPBOT_PAIR_PROTOCOL || host !== SAPBOT_PAIR_HOST) {
      return null;
    }
    const hashIdx = trimmed.indexOf("#");
    const beforeHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
    const hashStr = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : "";
    const queryIdx = beforeHash.indexOf("?");
    const searchStr = queryIdx >= 0 ? beforeHash.slice(queryIdx + 1) : "";

    const params = new URLSearchParams(searchStr);
    const hashParams = new URLSearchParams(hashStr);
    const url = params.get("url")?.trim();
    const token = (hashParams.get("token") ?? params.get("token"))?.trim();
    const name = params.get("name")?.trim() || "SapBot Mac";
    const environmentId = params.get("env")?.trim() || undefined;
    if (!url || !token) return null;
    const httpUrl = new URL(url);
    if (httpUrl.protocol !== "http:" && httpUrl.protocol !== "https:") {
      return null;
    }
    const cleanPath = httpUrl.pathname === "/" ? "" : httpUrl.pathname.replace(/\/+$/, "");
    const result: PairingPayload = { url: `${httpUrl.origin}${cleanPath}`, token, name };
    if (environmentId) {
      result.environmentId = environmentId;
    }
    return result;
  } catch {
    return null;
  }
}

export const ChannelAgentActivityStageSchema = z.enum([
  "queued",
  "thinking",
  "tool",
  "completed",
  "failed",
  "aborted",
]);
export type ChannelAgentActivityStage = z.infer<typeof ChannelAgentActivityStageSchema>;

export const WsServerEventSchema = z
  .discriminatedUnion("type", [
    z.object({
      type: z.literal("agent.upserted"),
      agent: AgentSchema,
    }),
    z.object({
      type: z.literal("agent.deleted"),
      agentId: z.string(),
    }),
    z.object({
      type: z.literal("thread.upserted"),
      historyChanged: z.boolean().optional(),
      thread: ThreadSchema,
    }),
    z.object({
      type: z.literal("message.created"),
      message: MessageSchema,
      voiceTurn: z.boolean().optional(),
      replyToMessageId: z.string().optional(),
    }),
    z.object({
      type: z.literal("message.delta"),
      agentId: z.string(),
      threadId: z.string(),
      messageId: z.string(),
      resetText: z.boolean().optional(),
      textDelta: z.string().optional(),
      reasoningDelta: z.string().optional(),
      toolCall: ToolCallRecordSchema.optional(),
    }),
    z.object({
      type: z.literal("message.completed"),
      message: MessageSchema,
      voiceTurn: z.boolean().optional(),
      replyToMessageId: z.string().optional(),
    }),
    z.object({
      type: z.literal("queue.updated"),
      agentId: z.string(),
      items: z.array(QueueItemSchema),
      cancelledUserMessageId: z.string().optional(),
    }),
    z.object({
      type: z.literal("turn.error"),
      agentId: z.string(),
      threadId: z.string(),
      messageId: z.string(),
      error: z.string(),
    }),
    z.object({
      type: z.literal("channel.upserted"),
      historyChanged: z.boolean().optional(),
      channel: ChannelSchema,
    }),
    z.object({
      type: z.literal("channel.deleted"),
      channelId: z.string(),
    }),
    z.object({
      type: z.literal("channel.message"),
      change: z.enum(["created", "updated"]).optional(),
      unreadCount: z.number().int().nonnegative().optional(),
      message: ChannelMessageSchema,
    }),
    z.object({
      type: z.literal("channel.message.deleted"),
      unreadCount: z.number().int().nonnegative().optional(),
      channelId: z.string(),
      messageId: z.string(),
    }),
    z.object({
      type: z.literal("channel.agent.status"),
      channelId: z.string(),
      agentId: z.string(),
      agentName: z.string().optional(),
      processId: z.string(),
      stage: ChannelAgentActivityStageSchema,
      toolName: z.string().optional(),
      lastStage: ChannelAgentActivityStageSchema.optional(),
      error: z.string().optional(),
      guest: z.boolean().optional(),
      updatedAt: z.string(),
    }),
    z.object({
      type: z.literal("channel.agent.delta"),
      channelId: z.string(),
      agentId: z.string(),
      agentName: z.string().optional(),
      processId: z.string(),
      textDelta: z.string(),
      guest: z.boolean().optional(),
      updatedAt: z.string(),
    }),
    z.object({
      type: z.literal("mailbox.updated"),
      mail: AgentMailItemSchema,
    }),
    z.object({
      type: z.literal("workflow.run.updated"),
      run: WorkflowRunSchema,
    }),
    z.object({
      type: z.literal("mcp.updated"),
      server: McpServerSchema,
    }),
    z.object({
      type: z.literal("message.block"),
      agentId: z.string(),
      threadId: z.string(),
      messageId: z.string(),
      block: MessageBlockSchema,
    }),
    z.object({
      type: z.literal("interaction.requested"),
      interaction: InteractionRequestSchema,
    }),
    z.object({
      type: z.literal("interaction.resolved"),
      interactionId: z.string(),
      status: InteractionStatusSchema,
    }),
    z.object({
      type: z.literal("permission.blocked"),
      agentId: z.string(),
      agentName: z.string(),
      threadId: z.string(),
      channelId: z.string().optional(),
      toolName: z.string(),
      summary: z.string(),
      reason: z.string(),
      allowAlways: z.boolean().default(false),
      scopeKey: z.string().optional(),
      timestamp: z.string(),
    }),
    z.object({
      type: z.literal("usage.recorded"),
      record: UsageRecordSchema,
    }),
    z.object({
      type: z.literal("bridge.upserted"),
      bridge: MessagingBridgeSchema,
    }),
    z.object({
      type: z.literal("wait.upserted"),
      wait: AgentWaitSchema,
    }),
    z.object({
      type: z.literal("cua.highlight"),
      x: z.number().int(),
      y: z.number().int(),
      action: z.string(),
      label: z.string().optional(),
      timestamp: z.string(),
    }),
    z.object({
      type: z.literal("hostedSite.updated"),
      siteId: z.string(),
      status: z.enum(["running", "stopped"]),
    }),
    z.object({
      type: z.literal("remoteDesktop.session.updated"),
      sessionId: z.string(),
      status: z.enum(["active", "closed"]),
      clientName: z.string(),
    }),
    z.object({
      type: z.literal("provider.auth.updated"),
      flow: ProviderAuthFlowStateSchema,
    }),
    z.object({
      type: z.literal("memory.updated"),
      agentId: z.string(),
    }),
    z.object({
      type: z.literal("routine.updated"),
      agentId: z.string(),
      routine: RoutineItemSchema.optional(),
    }),
    z.object({
      type: z.literal("macNode.status.updated"),
      status: MacNodeStatusSchema,
    }),
    z.object({
      type: z.literal("browser.state.updated"),
      state: BrowserControlStateSchema,
    }),
    z.object({ type: z.literal("settings.changed"), globalTurboModeEnabled: z.boolean() }),
    z.object({
      type: z.literal("estop.updated"),
      status: z.object({
        engaged: z.boolean(),
        engagedAt: z.string().nullable(),
        engagedBy: z.string().nullable(),
        reason: z.string().nullable(),
        filePath: z.string().nullable(),
      }),
    }),
    z.object({
      type: z.literal("governance.draft.updated"),
      draft: AgentGovernanceDraftSchema,
    }),
    z.object({
      type: z.literal("budget.alert"),
      scope: z.enum([
        "server",
        "agent",
        "server_daily",
        "agent_daily",
        "project",
        "workflow",
        "turn_circuit_breaker",
      ]),
      agentId: z.string().optional(),
      agentName: z.string().optional(),
      entityId: z.string().optional(),
      level: z.enum(["warning", "exceeded"]),
      spentUsd: z.number(),
      limitUsd: z.number(),
      percentUsed: z.number(),
      periodMonth: z.string(),
    }),
    z.object({
      type: z.literal("taskLease.updated"),
      lease: TaskLeaseSchema,
    }),
    z.object({
      type: z.literal("checkpoint.updated"),
      checkpoint: TurnCheckpointSchema,
    }),
    z.object({
      type: z.literal("project.updated"),
      project: ProjectSchema,
    }),
    z.object({
      type: z.literal("issue.updated"),
      issue: ProjectIssueSchema,
    }),
    z.object({
      type: z.literal("heartbeat.fired"),
      event: HeartbeatEventSchema,
    }),
    z.object({
      type: z.literal("watchdog.alert"),
      alert: WatchdogAlertSchema,
    }),
    z.object({
      type: z.literal("artifact.updated"),
      artifact: ArtifactSchema,
    }),
    z.object({
      type: z.literal("notification.created"),
      notification: NotificationInboxItemSchema,
    }),
    z.object({
      type: z.literal("brief.created"),
      brief: DailyBriefRecordSchema,
    }),
    z.object({
      type: z.literal("artifact.deleted"),
      artifactId: z.string(),
    }),
    z.object({
      type: z.literal("artifact.comment.updated"),
      artifactId: z.string(),
      comment: ArtifactCommentSchema,
    }),
  ])
  .and(
    z.object({
      sequence: z.number().int().positive().optional(),
    }),
  );
export type WsServerEvent = z.infer<typeof WsServerEventSchema>;

export const RD_BINARY_FRAME_MAGIC = "SBRD";
export const RD_VIDEO_FRAME_MAGIC = "SBVD";

const RD_BINARY_MAGIC_BYTES = [0x53, 0x42, 0x52, 0x44] as const; // 'SBRD'
const RD_VIDEO_MAGIC_BYTES = [0x53, 0x42, 0x56, 0x44] as const; // 'SBVD'
const RD_BINARY_HEADER_BYTES = 8;
const MAX_RD_BINARY_META_BYTES = 64 * 1024;

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(256);
  table.fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

function utf8Encode(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        );
      } else {
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else if (code >= 0xd800 && code <= 0xdfff) {
      bytes.push(0xef, 0xbf, 0xbd);
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

function utf8Decode(bytes: Uint8Array): string {
  const chars: string[] = [];
  let i = 0;
  while (i < bytes.byteLength) {
    const b0 = bytes[i] ?? 0;
    if (b0 < 0x80) {
      chars.push(String.fromCharCode(b0));
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0) {
      if (i + 1 >= bytes.byteLength) throw new Error("Invalid UTF-8 sequence.");
      const b1 = bytes[i + 1] ?? 0;
      if ((b1 & 0xc0) !== 0x80) throw new Error("Invalid UTF-8 sequence.");
      const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      if (cp < 0x80) throw new Error("Overlong UTF-8 sequence.");
      chars.push(String.fromCharCode(cp));
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0) {
      if (i + 2 >= bytes.byteLength) throw new Error("Invalid UTF-8 sequence.");
      const b1 = bytes[i + 1] ?? 0;
      const b2 = bytes[i + 2] ?? 0;
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) throw new Error("Invalid UTF-8 sequence.");
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) throw new Error("Invalid UTF-8 code point.");
      chars.push(String.fromCharCode(cp));
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0) {
      if (i + 3 >= bytes.byteLength) throw new Error("Invalid UTF-8 sequence.");
      const b1 = bytes[i + 1] ?? 0;
      const b2 = bytes[i + 2] ?? 0;
      const b3 = bytes[i + 3] ?? 0;
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) {
        throw new Error("Invalid UTF-8 sequence.");
      }
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (cp < 0x10000 || cp > 0x10ffff) throw new Error("Invalid UTF-8 code point.");
      const adjusted = cp - 0x10000;
      chars.push(String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff)));
      i += 4;
    } else {
      throw new Error("Invalid UTF-8 leading byte.");
    }
  }
  return chars.join("");
}

const RemoteDesktopBinaryFrameMetaSchema = z.object({
  displayId: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  timestamp: z.string(),
  byteLength: z.number().int().nonnegative(),
});
export type RemoteDesktopBinaryFrameMeta = z.infer<typeof RemoteDesktopBinaryFrameMetaSchema>;

export const RemoteDesktopVideoCodecSchema = z.enum(["h264", "jpeg"]);
export type RemoteDesktopVideoCodec = z.infer<typeof RemoteDesktopVideoCodecSchema>;

export const RemoteDesktopVideoFrameMetaSchema = z.object({
  codec: RemoteDesktopVideoCodecSchema,
  keyframe: z.boolean(),
  seq: z.number().int().nonnegative(),
  displayId: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  timestamp: z.string(),
  byteLength: z.number().int().nonnegative(),
});
export type RemoteDesktopVideoFrameMeta = z.infer<typeof RemoteDesktopVideoFrameMetaSchema>;

export interface RemoteDesktopVideoPacket {
  meta: RemoteDesktopVideoFrameMeta;
  payload: Uint8Array;
}

function toUint8Array(input: Uint8Array | ArrayBuffer): Uint8Array {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  throw new Error("Invalid remote desktop binary frame input: expected Uint8Array or ArrayBuffer.");
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const len = bytes.byteLength;
  if (len === 0) return "";
  const chunks: string[] = [];
  const chunkSize = 3072;
  for (let offset = 0; offset < len; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, len);
    let out = "";
    for (let i = offset; i < end; i += 3) {
      const b0 = bytes[i] ?? 0;
      const hasB1 = i + 1 < len;
      const hasB2 = i + 2 < len;
      const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0;
      const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0;
      const triplet = (b0 << 16) | (b1 << 8) | b2;
      out +=
        BASE64_ALPHABET.charAt((triplet >>> 18) & 0x3f) +
        BASE64_ALPHABET.charAt((triplet >>> 12) & 0x3f) +
        (hasB1 ? BASE64_ALPHABET.charAt((triplet >>> 6) & 0x3f) : "=") +
        (hasB2 ? BASE64_ALPHABET.charAt(triplet & 0x3f) : "=");
    }
    chunks.push(out);
  }
  return chunks.join("");
}

function base64ToUint8Array(raw: string): Uint8Array {
  const clean = /[\r\n\t ]/.test(raw) ? raw.replace(/[\r\n\t ]+/g, "") : raw;
  if (clean.length === 0) return new Uint8Array(0);
  const rem = clean.length % 4;
  if (rem === 1) {
    throw new Error("Invalid base64 image payload: invalid length.");
  }
  const padded = rem === 2 ? `${clean}==` : rem === 3 ? `${clean}=` : clean;
  const padding = padded.endsWith("==") ? 2 : padded.endsWith("=") ? 1 : 0;
  const outLen = (padded.length / 4) * 3 - padding;
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < padded.length; i += 4) {
    const isLast = i + 4 === padded.length;
    const c0 = BASE64_LOOKUP[padded.charCodeAt(i)] ?? -1;
    const c1 = BASE64_LOOKUP[padded.charCodeAt(i + 1)] ?? -1;
    const ch2 = padded.charCodeAt(i + 2);
    const ch3 = padded.charCodeAt(i + 3);
    const pad2 = isLast && padding === 2 && ch2 === 61;
    const pad3 = isLast && padding >= 1 && ch3 === 61;
    const c2 = pad2 ? 0 : (BASE64_LOOKUP[ch2] ?? -1);
    const c3 = pad3 ? 0 : (BASE64_LOOKUP[ch3] ?? -1);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new Error("Invalid base64 image payload: unexpected character.");
    }
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[outIdx++] = (triplet >>> 16) & 0xff;
    if (!pad2) {
      out[outIdx++] = (triplet >>> 8) & 0xff;
    }
    if (!pad3) {
      out[outIdx++] = triplet & 0xff;
    }
  }

  return out;
}

function hasMagicHeader(
  input: Uint8Array | ArrayBuffer,
  magic: readonly [number, number, number, number],
): boolean {
  if (!(input instanceof Uint8Array) && !(input instanceof ArrayBuffer)) {
    return false;
  }
  const bytes = toUint8Array(input);
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === magic[0] &&
    bytes[1] === magic[1] &&
    bytes[2] === magic[2] &&
    bytes[3] === magic[3]
  );
}

function packMagicBinaryPacket(
  magic: readonly [number, number, number, number],
  meta: Record<string, unknown>,
  payload: Uint8Array,
  label: string,
): Uint8Array {
  const metaBytes = utf8Encode(JSON.stringify(meta));
  if (metaBytes.byteLength > MAX_RD_BINARY_META_BYTES) {
    throw new Error(`${label} metadata exceeds ${MAX_RD_BINARY_META_BYTES} bytes.`);
  }

  const totalBytes = RD_BINARY_HEADER_BYTES + metaBytes.byteLength + payload.byteLength;
  const out = new Uint8Array(totalBytes);
  out[0] = magic[0];
  out[1] = magic[1];
  out[2] = magic[2];
  out[3] = magic[3];
  new DataView(out.buffer, out.byteOffset, out.byteLength).setUint32(4, metaBytes.byteLength, false);
  out.set(metaBytes, RD_BINARY_HEADER_BYTES);
  out.set(payload, RD_BINARY_HEADER_BYTES + metaBytes.byteLength);
  return out;
}

function unpackMagicBinaryPacket<T extends { byteLength: number }>(
  input: Uint8Array | ArrayBuffer,
  magic: readonly [number, number, number, number],
  schema: z.ZodType<T>,
  label: string,
): { meta: T; payload: Uint8Array } {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < RD_BINARY_HEADER_BYTES) {
    throw new Error(
      `Malformed ${label}: expected at least ${RD_BINARY_HEADER_BYTES} header bytes, got ${bytes.byteLength}.`,
    );
  }
  if (!hasMagicHeader(bytes, magic)) {
    throw new Error(`Malformed ${label}: invalid magic header.`);
  }

  const metaLen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, false);
  if (metaLen === 0) {
    throw new Error(`Malformed ${label}: metadata length must be greater than zero.`);
  }
  if (metaLen > MAX_RD_BINARY_META_BYTES) {
    throw new Error(
      `Malformed ${label}: metadata length (${metaLen}) exceeds maximum (${MAX_RD_BINARY_META_BYTES}).`,
    );
  }
  if (metaLen > bytes.byteLength - RD_BINARY_HEADER_BYTES) {
    throw new Error(
      `Malformed ${label}: metadata length (${metaLen}) exceeds remaining payload (${bytes.byteLength - RD_BINARY_HEADER_BYTES}).`,
    );
  }

  const metaSlice = bytes.subarray(RD_BINARY_HEADER_BYTES, RD_BINARY_HEADER_BYTES + metaLen);
  let parsedMeta: unknown;
  try {
    parsedMeta = JSON.parse(utf8Decode(metaSlice));
  } catch {
    throw new Error(`Malformed ${label}: invalid JSON metadata.`);
  }

  const metaResult = schema.safeParse(parsedMeta);
  if (!metaResult.success) {
    throw new Error(
      `Malformed ${label}: invalid metadata fields (${metaResult.error.issues[0]?.message ?? "schema mismatch"}).`,
    );
  }

  const meta = metaResult.data;
  const payload = bytes.subarray(RD_BINARY_HEADER_BYTES + metaLen);
  if (meta.byteLength !== payload.byteLength) {
    throw new Error(
      `Malformed ${label}: declared byteLength (${meta.byteLength}) does not match image payload size (${payload.byteLength}).`,
    );
  }

  return { meta, payload };
}

/**
 * Checks whether a binary WebSocket payload begins with the SapBot Remote Desktop ("SBRD") magic header.
 */
export function isRemoteDesktopBinaryFrame(input: Uint8Array | ArrayBuffer): boolean {
  return hasMagicHeader(input, RD_BINARY_MAGIC_BYTES);
}

/**
 * Checks whether a binary WebSocket payload begins with the SapBot Remote Desktop video ("SBVD") magic header.
 */
export function isRemoteDesktopVideoFrame(input: Uint8Array | ArrayBuffer): boolean {
  return hasMagicHeader(input, RD_VIDEO_MAGIC_BYTES);
}

/**
 * Encodes raw JPEG bytes directly into a compact "SBRD" binary frame without Base64 conversion.
 */
export function encodeRemoteDesktopBinaryFrameFromBytes(
  meta: Omit<RemoteDesktopBinaryFrameMeta, "byteLength">,
  imageBytes: Uint8Array,
): Uint8Array {
  return packMagicBinaryPacket(
    RD_BINARY_MAGIC_BYTES,
    {
      displayId: meta.displayId,
      width: meta.width,
      height: meta.height,
      timestamp: meta.timestamp,
      byteLength: imageBytes.byteLength,
    },
    imageBytes,
    "Remote desktop binary frame",
  );
}

/**
 * Encodes a RemoteDesktopFrame into a compact binary WebSocket frame:
 * [4B "SBRD"][4B uint32BE metaLen][UTF-8 JSON metadata][raw JPEG bytes].
 */
export function encodeRemoteDesktopBinaryFrame(frame: RemoteDesktopFrame): Uint8Array {
  const imageBytes = base64ToUint8Array(frame.imageBase64);
  return encodeRemoteDesktopBinaryFrameFromBytes(
    {
      displayId: frame.displayId,
      width: frame.width,
      height: frame.height,
      timestamp: frame.timestamp,
    },
    imageBytes,
  );
}

/**
 * Decodes and validates a binary "SBRD" frame into metadata + zero-copy raw JPEG payload without Base64 conversion.
 */
export function decodeRemoteDesktopBinaryPayload(input: Uint8Array | ArrayBuffer): {
  meta: RemoteDesktopBinaryFrameMeta;
  payload: Uint8Array;
} {
  return unpackMagicBinaryPacket(
    input,
    RD_BINARY_MAGIC_BYTES,
    RemoteDesktopBinaryFrameMetaSchema,
    "remote desktop binary frame",
  );
}

/**
 * Decodes and validates a binary Remote Desktop frame back into a RemoteDesktopFrame.
 */
export function decodeRemoteDesktopBinaryFrame(input: Uint8Array | ArrayBuffer): RemoteDesktopFrame {
  const { meta, payload } = decodeRemoteDesktopBinaryPayload(input);

  return {
    displayId: meta.displayId,
    width: meta.width,
    height: meta.height,
    timestamp: meta.timestamp,
    imageBase64: uint8ArrayToBase64(payload),
    byteLength: payload.byteLength,
  };
}

/**
 * Encodes a raw video/image payload into a compact "SBVD" WebSocket packet without Base64 conversion:
 * [4B "SBVD"][4B uint32BE metaLen][UTF-8 JSON metadata][raw codec payload bytes].
 */
export function encodeRemoteDesktopVideoFrame(
  meta: Omit<RemoteDesktopVideoFrameMeta, "byteLength">,
  payload: Uint8Array,
): Uint8Array {
  return packMagicBinaryPacket(
    RD_VIDEO_MAGIC_BYTES,
    {
      codec: meta.codec,
      keyframe: meta.keyframe,
      seq: meta.seq,
      displayId: meta.displayId,
      width: meta.width,
      height: meta.height,
      timestamp: meta.timestamp,
      byteLength: payload.byteLength,
    },
    payload,
    "Remote desktop video frame",
  );
}

/**
 * Decodes and validates a binary "SBVD" video packet, returning zero-copy payload subarray and metadata.
 */
export function decodeRemoteDesktopVideoFrame(input: Uint8Array | ArrayBuffer): RemoteDesktopVideoPacket {
  return unpackMagicBinaryPacket(
    input,
    RD_VIDEO_MAGIC_BYTES,
    RemoteDesktopVideoFrameMetaSchema,
    "remote desktop video frame",
  );
}

export { IPC_CHANNELS } from "./ipc";
