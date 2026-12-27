import type { ProviderAvailability, ProviderDescriptor } from "@sapbot/contracts";
import {
  assertSafeProviderEndpointUrl,
  assertSafeProviderEndpointUrlSync,
} from "../tools/network-security.js";
import type {
  CheckAvailabilityOptions,
  ProviderDriver,
  StoredProviderCredential,
  TurnEvent,
  TurnInput,
} from "./driver.js";
import { syncProviderModels } from "./model-sync.js";
import { streamOpenAiChatWithTools } from "./openai-tool-loop.js";

function normalizeChatCompletionsUrl(descriptor: ProviderDescriptor, rawBaseUrl?: string | null): string {
  const fallback = descriptor.defaultBaseUrl ?? "https://api.openai.com/v1";
  const cleaned = (rawBaseUrl?.trim() || fallback).replace(/\/+$/, "");
  if (cleaned.endsWith("/chat/completions")) {
    return cleaned;
  }
  if (descriptor.id === "ollama" && !cleaned.endsWith("/v1")) {
    return `${cleaned}/v1/chat/completions`;
  }
  return `${cleaned}/chat/completions`;
}

export class OpenAiCompatibleDriver implements ProviderDriver {
  readonly id = "openai-compatible";

  constructor(private readonly options: { idleTimeoutMs?: number } = {}) {}

  async checkAvailability(
    descriptor: ProviderDescriptor,
    credential?: StoredProviderCredential | null,
    options?: CheckAvailabilityOptions,
  ): Promise<ProviderAvailability> {
    if (descriptor.id === "ollama" || descriptor.id === "lmstudio") {
      const synced = await syncProviderModels(descriptor, {
        credential,
        accountProfileDir: options?.accountProfileDir,
        forceRefresh: options?.forceRefresh,
      });
      const reachable = Boolean(synced.reachable);
      return {
        id: descriptor.id,
        displayName: descriptor.displayName,
        transport: descriptor.transport,
        available: reachable,
        configured: reachable,
        binaryPath: null,
        version: null,
        models: synced.models.length > 0 ? synced.models : [descriptor.defaultModel],
        modelLabels: synced.labels,
        modelBadges: synced.badges,
        modelSource: synced.source,
        detectedModels: synced.detectedModels,
        modelsUpdatedAt: synced.updatedAt,
        note:
          synced.detail ??
          (reachable ? `${descriptor.displayName} ready` : `${descriptor.displayName} offline`),
        authMethod: reachable ? "local" : "none",
        accountLabel: reachable
          ? descriptor.id === "ollama"
            ? "Local Ollama Server"
            : "Local LM Studio Server"
          : null,
      };
    }

    const envKey = descriptor.envKeyName ? process.env[descriptor.envKeyName] : undefined;
    const hasKey = Boolean(credential?.apiKey || envKey);
    const synced = await syncProviderModels(descriptor, {
      credential,
      accountProfileDir: options?.accountProfileDir,
      forceRefresh: options?.forceRefresh,
    });
    const keyless = !descriptor.requiresApiKey;
    let endpointConfigured = false;
    try {
      assertSafeProviderEndpointUrlSync(
        new URL(credential?.baseUrl || descriptor.defaultBaseUrl || "").toString(),
      );
      endpointConfigured = true;
    } catch {
      /* Invalid or absent endpoint. */
    }
    const configured = hasKey || (keyless && endpointConfigured);
    const keylessVerified =
      keyless && endpointConfigured && synced.source === "live" && synced.models.length > 0;
    return {
      id: descriptor.id,
      displayName: descriptor.displayName,
      transport: descriptor.transport,
      available: hasKey || keylessVerified,
      configured,
      binaryPath: null,
      version: null,
      models: synced.models.length > 0 ? synced.models : [descriptor.defaultModel],
      modelLabels: synced.labels,
      modelBadges: synced.badges,
      modelSource: synced.source,
      modelsUpdatedAt: synced.updatedAt,
      note: hasKey
        ? "API key configured"
        : keyless
          ? keylessVerified
            ? "Keyless endpoint model list verified"
            : configured
              ? "Keyless endpoint configured; reachability is not verified"
              : "Configure a valid endpoint URL"
          : `Set ${descriptor.envKeyName ?? "API key"} in Providers settings`,
      authMethod: hasKey ? "api-key" : "none",
      accountLabel: hasKey ? `${descriptor.displayName} API Key` : null,
    };
  }

  async *runTurn(descriptor: ProviderDescriptor, input: TurnInput): AsyncIterable<TurnEvent> {
    const envKey = descriptor.envKeyName ? process.env[descriptor.envKeyName] : undefined;
    const apiKey = input.apiKey?.trim() || envKey?.trim() || "";

    if (descriptor.requiresApiKey && !apiKey) {
      yield {
        type: "error",
        message: `${descriptor.displayName} requires an API key. Add it in Providers & API Keys.`,
      };
      return;
    }

    const effectiveBaseUrl = input.baseUrl?.trim() || input.customProvider?.baseUrl?.trim() || null;
    const endpoint = normalizeChatCompletionsUrl(descriptor, effectiveBaseUrl);
    try {
      await assertSafeProviderEndpointUrl(endpoint, { resolveDns: false });
    } catch (err) {
      yield {
        type: "error",
        message: err instanceof Error ? err.message : `Invalid provider endpoint: ${endpoint}`,
      };
      return;
    }
    const model = input.agent.model || input.customProvider?.defaultModel || descriptor.defaultModel;
    if (!model) {
      yield {
        type: "error",
        message: `${descriptor.displayName} requires a model ID in agent settings.`,
      };
      return;
    }

    yield* streamOpenAiChatWithTools({
      descriptor,
      input,
      idleTimeoutMs: this.options.idleTimeoutMs,
      endpoint,
      model,
      apiKey: apiKey || null,
    });
  }
}
