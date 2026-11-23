import { z } from "zod";
import {
  AgentMailItemSchema,
  AgentSchema,
  AgentWaitSchema,
  BrowserControlStateSchema,
  ChannelMessageSchema,
  ChannelSchema,
  InteractionRequestSchema,
  InteractionStatusSchema,
  MacNodeStatusSchema,
  McpServerSchema,
  MessageBlockSchema,
  MessageSchema,
  MessagingBridgeSchema,
  ProviderAuthFlowStateSchema,
  QueueItemSchema,
  RoutineItemSchema,
  ThreadSchema,
  ToolCallRecordSchema,
  UsageRecordSchema,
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

export const WsServerEventSchema = z.discriminatedUnion("type", [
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
    channel: ChannelSchema,
  }),
  z.object({
    type: z.literal("channel.deleted"),
    channelId: z.string(),
  }),
  z.object({
    type: z.literal("channel.message"),
    message: ChannelMessageSchema,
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
]);
export type WsServerEvent = z.infer<typeof WsServerEventSchema>;

export { IPC_CHANNELS } from "./ipc";
