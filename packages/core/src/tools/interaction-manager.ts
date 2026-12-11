import { randomUUID } from "node:crypto";
import type {
  AskUiField,
  AskUserQuestion,
  CapabilityConsentSummary,
  ConnectServiceKeyField,
  ConnectServiceKind,
  InteractionRequest,
  ResolveInteractionInput,
  RuntimeActionCategory,
  ToolRiskTier,
  WsServerEvent,
} from "@sapbot/contracts";

interface PendingEntry {
  request: InteractionRequest;
  resolve: (result: ResolveInteractionInput) => void;
  reject: (error: Error) => void;
  cleanupAbort?: () => void;
}

export class InteractionManager {
  readonly #pending = new Map<string, PendingEntry>();
  readonly #emit: (event: WsServerEvent) => void;

  constructor(emit: (event: WsServerEvent) => void) {
    this.#emit = emit;
  }

  listPending(agentId?: string): InteractionRequest[] {
    const items = Array.from(this.#pending.values(), (entry) => entry.request);
    return agentId ? items.filter((item) => item.agentId === agentId) : items;
  }

  requestPermission(params: {
    agentId: string;
    threadId: string;
    channelId?: string;
    messageId: string;
    toolName: string;
    actionSummary: string;
    details?: string;
    allowAlways?: boolean;
    riskTier?: ToolRiskTier;
    actionCategories?: RuntimeActionCategory[];
    externalWriteTarget?: string;
    capabilityConsent?: CapabilityConsentSummary;
    signal?: AbortSignal;
  }): Promise<{ approved: boolean; alwaysAllow: boolean }> {
    const req: InteractionRequest = {
      id: randomUUID(),
      kind: "permission",
      agentId: params.agentId,
      threadId: params.threadId,
      ...(params.channelId ? { channelId: params.channelId } : {}),
      messageId: params.messageId,
      status: "pending",
      toolName: params.toolName,
      actionSummary: params.actionSummary,
      details: params.details ?? "",
      allowAlways: params.allowAlways ?? true,
      ...(params.riskTier ? { riskTier: params.riskTier } : {}),
      ...(params.actionCategories ? { actionCategories: params.actionCategories } : {}),
      ...(params.externalWriteTarget ? { externalWriteTarget: params.externalWriteTarget } : {}),
      ...(params.capabilityConsent ? { capabilityConsent: params.capabilityConsent } : {}),
      createdAt: new Date().toISOString(),
    };
    return this.#enqueue(req, params.signal).then((res) => ({
      approved: res.approved === true,
      alwaysAllow: res.alwaysAllow === true,
    }));
  }

  askUser(params: {
    agentId: string;
    threadId: string;
    channelId?: string;
    messageId: string;
    title?: string;
    questions: AskUserQuestion[];
    signal?: AbortSignal;
  }): Promise<{ answers: Record<string, unknown>; cancelled: boolean }> {
    const req: InteractionRequest = {
      id: randomUUID(),
      kind: "ask_user",
      agentId: params.agentId,
      threadId: params.threadId,
      ...(params.channelId ? { channelId: params.channelId } : {}),
      messageId: params.messageId,
      status: "pending",
      title: params.title ?? "Questions from Agent",
      questions: params.questions,
      createdAt: new Date().toISOString(),
    };
    return this.#enqueue(req, params.signal).then((res) => ({
      answers: res.answers ?? {},
      cancelled: res.approved === false,
    }));
  }

  askUi(params: {
    agentId: string;
    threadId: string;
    channelId?: string;
    messageId: string;
    title: string;
    description?: string;
    fields: AskUiField[];
    submitLabel?: string;
    signal?: AbortSignal;
  }): Promise<{ values: Record<string, unknown>; cancelled: boolean }> {
    const req: InteractionRequest = {
      id: randomUUID(),
      kind: "ask_ui",
      agentId: params.agentId,
      threadId: params.threadId,
      ...(params.channelId ? { channelId: params.channelId } : {}),
      messageId: params.messageId,
      status: "pending",
      title: params.title,
      description: params.description ?? "",
      fields: params.fields,
      submitLabel: params.submitLabel ?? "Submit",
      createdAt: new Date().toISOString(),
    };
    return this.#enqueue(req, params.signal).then((res) => ({
      values: res.answers ?? {},
      cancelled: res.approved === false,
    }));
  }

  acknowledgeRequest(params: {
    agentId: string;
    threadId: string;
    channelId?: string;
    messageId: string;
    title: string;
    summary: string;
    confirmLabel?: string;
    cancelLabel?: string;
    signal?: AbortSignal;
  }): Promise<{ confirmed: boolean }> {
    const req: InteractionRequest = {
      id: randomUUID(),
      kind: "acknowledge_request",
      agentId: params.agentId,
      threadId: params.threadId,
      ...(params.channelId ? { channelId: params.channelId } : {}),
      messageId: params.messageId,
      status: "pending",
      title: params.title,
      summary: params.summary,
      confirmLabel: params.confirmLabel ?? "Approve & Continue",
      cancelLabel: params.cancelLabel ?? "Decline",
      createdAt: new Date().toISOString(),
    };
    return this.#enqueue(req, params.signal).then((res) => ({
      confirmed: res.approved === true,
    }));
  }

  requestApiKey(params: {
    agentId: string;
    threadId: string;
    channelId?: string;
    messageId: string;
    keyName: string;
    description: string;
    envVar?: string;
    secretType?: "login" | "api-key" | "card" | "address";
    signal?: AbortSignal;
  }): Promise<{ secretValue: string; cancelled: boolean }> {
    const req: InteractionRequest = {
      id: randomUUID(),
      kind: "request_api_key",
      agentId: params.agentId,
      threadId: params.threadId,
      ...(params.channelId ? { channelId: params.channelId } : {}),
      messageId: params.messageId,
      status: "pending",
      keyName: params.keyName,
      description: params.description,
      envVar: params.envVar,
      secretType: params.secretType ?? "api-key",
      createdAt: new Date().toISOString(),
    };
    return this.#enqueue(req, params.signal).then((res) => ({
      secretValue: res.secretValue ?? "",
      cancelled: res.approved === false || !res.secretValue,
    }));
  }

  requestServiceConnection(params: {
    agentId: string;
    threadId: string;
    channelId?: string;
    messageId: string;
    serviceKind: ConnectServiceKind;
    title: string;
    description?: string;
    serverId?: string;
    serverName?: string;
    serverUrl?: string;
    configured?: boolean;
    defaultRedirectUri?: string;
    requiredKeys?: ConnectServiceKeyField[];
    allowManualToken?: boolean;
    signal?: AbortSignal;
  }): Promise<{
    connected: boolean;
    cancelled: boolean;
    answers: Record<string, unknown>;
    secretValue?: string;
  }> {
    const req: InteractionRequest = {
      id: randomUUID(),
      kind: "connect_service",
      agentId: params.agentId,
      threadId: params.threadId,
      ...(params.channelId ? { channelId: params.channelId } : {}),
      messageId: params.messageId,
      status: "pending",
      serviceKind: params.serviceKind,
      title: params.title,
      description: params.description ?? "",
      ...(params.serverId ? { serverId: params.serverId } : {}),
      ...(params.serverName ? { serverName: params.serverName } : {}),
      ...(params.serverUrl ? { serverUrl: params.serverUrl } : {}),
      configured: params.configured ?? true,
      ...(params.defaultRedirectUri ? { defaultRedirectUri: params.defaultRedirectUri } : {}),
      requiredKeys: params.requiredKeys ?? [],
      allowManualToken: params.allowManualToken ?? false,
      createdAt: new Date().toISOString(),
    };
    return this.#enqueue(req, params.signal).then((res) => ({
      connected: res.approved === true,
      cancelled: res.approved === false,
      answers: res.answers ?? {},
      secretValue: res.secretValue,
    }));
  }

  resolve(input: ResolveInteractionInput): InteractionRequest | null {
    const entry = this.#pending.get(input.interactionId);
    if (!entry) return null;
    this.#pending.delete(input.interactionId);
    entry.cleanupAbort?.();
    const status = input.approved === false ? "cancelled" : "resolved";
    const updated: InteractionRequest = { ...entry.request, status };
    this.#emit({
      type: "interaction.resolved",
      interactionId: updated.id,
      status,
    });
    entry.resolve(input);
    return updated;
  }

  cancelAllForAgent(agentId: string): void {
    for (const [id, entry] of this.#pending) {
      if (
        entry.request.agentId === agentId &&
        (entry.request.kind !== "permission" || entry.request.toolName !== "remote_desktop") &&
        entry.request.threadId !== "remote-desktop"
      ) {
        this.#cancelEntry(id, entry, "Agent turn aborted");
      }
    }
  }

  resolvePendingPermissionsForAgent(
    agentId: string,
    decision: { approved: boolean; alwaysAllow: boolean } = { approved: true, alwaysAllow: true },
  ): number {
    let resolvedCount = 0;
    for (const [id, entry] of Array.from(this.#pending.entries())) {
      if (
        entry.request.agentId === agentId &&
        entry.request.kind === "permission" &&
        entry.request.toolName !== "remote_desktop" &&
        entry.request.threadId !== "remote-desktop"
      ) {
        const done = this.resolve({
          interactionId: id,
          approved: decision.approved,
          alwaysAllow: decision.alwaysAllow,
        });
        if (done) resolvedCount += 1;
      }
    }
    return resolvedCount;
  }

  #enqueue(
    request: InteractionRequest,
    signal?: AbortSignal,
    timeoutMs = 15 * 60_000,
  ): Promise<ResolveInteractionInput> {
    if (signal?.aborted) {
      return Promise.reject(new Error("Turn aborted before interaction completed."));
    }

    return new Promise((resolve, reject) => {
      const entry: PendingEntry = { request, resolve, reject };
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.#cancelEntry(request.id, entry, "Interaction request timed out.");
            }, timeoutMs)
          : null;
      timer?.unref?.();

      const onAbort = () => {
        this.#cancelEntry(request.id, entry, "Turn aborted by user.");
      };
      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      entry.cleanupAbort = () => {
        if (timer) clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
      };
      this.#pending.set(request.id, entry);
      this.#emit({ type: "interaction.requested", interaction: request });
    });
  }

  #cancelEntry(id: string, entry: PendingEntry, reason: string): void {
    if (!this.#pending.has(id)) return;
    this.#pending.delete(id);
    entry.cleanupAbort?.();
    this.#emit({
      type: "interaction.resolved",
      interactionId: id,
      status: "cancelled",
    });
    entry.reject(new Error(reason));
  }
}
