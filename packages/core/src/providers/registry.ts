import {
  type CustomAcpAgent,
  type CustomProviderEndpoint,
  getProviderCapabilities,
  getProviderDescriptor,
  PROVIDER_IDS,
  type ProviderAvailability,
  type ProviderDescriptor,
  type ProviderId,
  type ServerSettings,
} from "@sapbot/contracts";
import { AcpDriver } from "./acp-driver.js";
import { AnthropicApiDriver } from "./anthropic-driver.js";
import { ClaudeCliDriver } from "./claude-cli-driver.js";
import { CodexCliDriver } from "./codex-cli-driver.js";
import type { ProviderDriver, StoredProviderCredential } from "./driver.js";
import { OpenAiCompatibleDriver } from "./openai-compatible-driver.js";
import { OpenCodeCliDriver } from "./opencode-cli-driver.js";
import { PiRpcDriver } from "./pi-rpc-driver.js";

function buildCustomOpenAiDescriptor(custom: CustomProviderEndpoint): ProviderDescriptor {
  const modelList = custom.models.length > 0 ? custom.models : [custom.defaultModel || "default"];
  return {
    id: custom.id as ProviderId,
    displayName: custom.name,
    cliName: custom.name,
    onboardingDescription: `Custom OpenAI-compatible (${custom.baseUrl})`,
    signInMessage: `Configured for ${custom.baseUrl}.`,
    transport: "openai-api",
    authType: "custom",
    subscriptionLabel: null,
    loginCommand: null,
    logoutCommand: null,
    installCommand: null,
    cliBinary: null,
    acpArgs: [],
    defaultModel: custom.defaultModel || modelList[0] || "default",
    models: modelList.map((m) => ({
      id: m,
      name: m,
      description: `Configured model on ${custom.name}`,
    })),
    description: `Custom OpenAI-compatible endpoint: ${custom.baseUrl}`,
    supportsResume: false,
    requiresApiKey: custom.apiKeyHasValue,
    supportsCustomBaseUrl: true,
    defaultBaseUrl: custom.baseUrl,
    envKeyName: null,
    pickerOrder: 200,
    reportsUsage: true,
    steer: "deferred",
    skillFolders: [],
    workspaceInstructionFiles: [],
  };
}

function buildCustomAcpDescriptor(custom: CustomAcpAgent): ProviderDescriptor {
  return {
    id: custom.id as ProviderId,
    displayName: custom.name,
    cliName: custom.command,
    onboardingDescription: `Custom ACP Agent (${custom.command})`,
    signInMessage: `Runs custom ACP CLI: ${custom.command} ${custom.args.join(" ")}`.trim(),
    transport: "acp",
    authType: "custom",
    subscriptionLabel: null,
    loginCommand: null,
    logoutCommand: null,
    installCommand: null,
    cliBinary: custom.command,
    acpArgs: [...custom.args],
    defaultModel: "default",
    models: [],
    description: `Custom ACP executable: ${custom.command}`,
    supportsResume: true,
    requiresApiKey: false,
    supportsCustomBaseUrl: false,
    defaultBaseUrl: null,
    envKeyName: null,
    pickerOrder: 220,
    reportsUsage: false,
    steer: "deferred",
    skillFolders: [],
    workspaceInstructionFiles: [],
  };
}

function filterHiddenModels(providerId: string, models: string[], hiddenModels: readonly string[]): string[] {
  if (hiddenModels.length === 0) return models;
  const hiddenSet = new Set(hiddenModels);
  return models.filter((m) => !hiddenSet.has(m) && !hiddenSet.has(`${providerId}:${m}`));
}

export class ProviderRegistry {
  private readonly overrides: Partial<Record<string, ProviderDriver>>;
  private readonly claude = new ClaudeCliDriver();
  private readonly codex = new CodexCliDriver();
  private readonly opencode = new OpenCodeCliDriver();
  private readonly pi = new PiRpcDriver();
  private readonly openaiCompatible = new OpenAiCompatibleDriver();
  private readonly anthropic = new AnthropicApiDriver();
  private readonly acp = new AcpDriver();
  private readonly availabilityInFlight = new Map<string, Promise<ProviderAvailability[]>>();

  constructor(overrides: Partial<Record<string, ProviderDriver>> = {}) {
    this.overrides = overrides;
  }

  getDescriptor(providerId: string, serverSettings?: ServerSettings): ProviderDescriptor {
    const builtin = getProviderDescriptor(providerId);
    if (builtin) return builtin;

    const customOpenAi = serverSettings?.customProviders.find((p) => p.id === providerId);
    if (customOpenAi) return buildCustomOpenAiDescriptor(customOpenAi);

    const customAcp = serverSettings?.customAcpAgents.find((a) => a.id === providerId);
    if (customAcp) return buildCustomAcpDescriptor(customAcp);

    throw new Error(`Unknown or removed AI provider: "${providerId}". Select a configured provider.`);
  }

  getDriver(providerId: string, serverSettings?: ServerSettings): ProviderDriver {
    const descriptor = this.getDescriptor(providerId, serverSettings);
    const override = this.overrides[providerId];
    if (override) return override;
    if (providerId === "claude") return this.claude;
    if (providerId === "codex") return this.codex;
    if (providerId === "opencode") return this.opencode;
    if (providerId === "pi") return this.pi;
    if (descriptor.transport === "openai-api") {
      return this.openaiCompatible;
    }
    if (descriptor.transport === "anthropic-api") {
      return this.anthropic;
    }
    return this.acp;
  }

  async listAvailability(
    getCredential: (providerId: string) => StoredProviderCredential | null,
    options?: {
      serverSettings?: ServerSettings;
      forceRefresh?: boolean;
      getActiveProfileDir?: (providerId: string) => string | null;
      getAccountStats?: (providerId: string) => {
        count: number;
        activeId: string | null;
        activeEmail?: string | null;
        activeLabel?: string | null;
      };
    },
  ): Promise<ProviderAvailability[]> {
    const serverSettings = options?.serverSettings;
    const hiddenModels = serverSettings?.hiddenModels ?? [];
    const customProviders = serverSettings?.customProviders ?? [];
    const customAcpAgents = serverSettings?.customAcpAgents ?? [];

    const inFlightKey = options?.forceRefresh
      ? null
      : JSON.stringify({
          hiddenModels,
          customProviders: customProviders.map((p) => [p.id, p.baseUrl, p.defaultModel]),
          customAcpAgents: customAcpAgents.map((a) => [a.id, a.command]),
          providers: PROVIDER_IDS.map((providerId) => {
            const cred = getCredential(providerId);
            const stats = options?.getAccountStats?.(providerId);
            return [
              providerId,
              Boolean(cred?.apiKey),
              cred?.baseUrl ?? null,
              cred?.defaultModel ?? null,
              options?.getActiveProfileDir?.(providerId) ?? null,
              stats?.count ?? 0,
              stats?.activeId ?? null,
            ];
          }),
        });

    if (inFlightKey) {
      const existing = this.availabilityInFlight.get(inFlightKey);
      if (existing) {
        return existing;
      }
    }

    const run = (async (): Promise<ProviderAvailability[]> => {
      const builtinResults = await Promise.all(
        PROVIDER_IDS.map(async (providerId) => {
          const descriptor = this.getDescriptor(providerId, serverSettings);
          const caps = getProviderCapabilities(providerId);
          const driver = this.getDriver(providerId, serverSettings);
          const credential = getCredential(providerId);
          const stats = options?.getAccountStats?.(providerId);
          const accountProfileDir = options?.getActiveProfileDir?.(providerId) ?? null;
          try {
            const avail = await driver.checkAvailability(descriptor, credential, {
              forceRefresh: options?.forceRefresh,
              accountProfileDir,
            });
            const filteredModels = filterHiddenModels(providerId, avail.models, hiddenModels);
            const resolvedDefaultModel =
              credential?.defaultModel?.trim() ||
              (avail.modelSource === "live" &&
              filteredModels.length > 0 &&
              !filteredModels.includes(descriptor.defaultModel)
                ? filteredModels[0]
                : null) ||
              descriptor.defaultModel;
            return {
              ...avail,
              models: filteredModels,
              defaultModel: resolvedDefaultModel,
              defaultBaseUrl: descriptor.defaultBaseUrl,
              envKeyName: descriptor.envKeyName,
              supportsCustomBaseUrl: descriptor.supportsCustomBaseUrl,
              activeAccountId: stats?.activeId ?? null,
              activeAccountEmail: stats?.activeEmail ?? null,
              activeAccountLabel: stats?.activeLabel ?? null,
              accountCount: stats?.count ?? 0,
              supportsManagedInstall: caps.supportsManagedInstall,
              supportsMultiAccountOAuth: caps.supportsMultiAccountOAuth,
              headlessAuthSupported: caps.headlessAuthSupported,
              authStrategy: caps.authStrategy,
              noAuthRequired: caps.noAuthRequired,
            } satisfies ProviderAvailability;
          } catch (err) {
            return {
              id: providerId,
              displayName: descriptor.displayName,
              transport: descriptor.transport,
              available: false,
              configured: false,
              binaryPath: null,
              version: null,
              models: filterHiddenModels(providerId, [descriptor.defaultModel], hiddenModels),
              note: err instanceof Error ? err.message : "Probe failed",
              defaultModel: descriptor.defaultModel,
              defaultBaseUrl: descriptor.defaultBaseUrl,
              envKeyName: descriptor.envKeyName,
              supportsCustomBaseUrl: descriptor.supportsCustomBaseUrl,
              activeAccountId: stats?.activeId ?? null,
              activeAccountEmail: stats?.activeEmail ?? null,
              activeAccountLabel: stats?.activeLabel ?? null,
              accountCount: stats?.count ?? 0,
              supportsManagedInstall: caps.supportsManagedInstall,
              supportsMultiAccountOAuth: caps.supportsMultiAccountOAuth,
              headlessAuthSupported: caps.headlessAuthSupported,
              authStrategy: caps.authStrategy,
              noAuthRequired: caps.noAuthRequired,
            } satisfies ProviderAvailability;
          }
        }),
      );

      const customOpenAiResults = await Promise.all(
        customProviders.map(async (custom) => {
          const descriptor = buildCustomOpenAiDescriptor(custom);
          const storedCred = getCredential(custom.id);
          const effectiveCred: StoredProviderCredential = {
            providerId: custom.id,
            apiKey: storedCred?.apiKey ?? null,
            baseUrl: storedCred?.baseUrl ?? custom.baseUrl,
            defaultModel: storedCred?.defaultModel ?? custom.defaultModel,
          };
          const stats = options?.getAccountStats?.(custom.id);
          try {
            const avail = await this.openaiCompatible.checkAvailability(descriptor, effectiveCred, {
              forceRefresh: options?.forceRefresh,
            });
            return {
              ...avail,
              models: filterHiddenModels(custom.id, avail.models, hiddenModels),
              isCustom: true,
              customKind: "openai-compatible" as const,
              defaultModel: custom.defaultModel || "default",
              defaultBaseUrl: custom.baseUrl,
              envKeyName: null,
              supportsCustomBaseUrl: true,
              activeAccountId: stats?.activeId ?? null,
              activeAccountEmail: stats?.activeEmail ?? null,
              activeAccountLabel: stats?.activeLabel ?? null,
              accountCount: stats?.count ?? 0,
            } satisfies ProviderAvailability;
          } catch (err) {
            return {
              id: custom.id,
              displayName: custom.name,
              transport: "openai-api" as const,
              available: false,
              configured: false,
              binaryPath: null,
              version: null,
              models: filterHiddenModels(custom.id, [custom.defaultModel || "default"], hiddenModels),
              note: err instanceof Error ? err.message : "Probe failed",
              isCustom: true,
              customKind: "openai-compatible" as const,
              defaultModel: custom.defaultModel || "default",
              defaultBaseUrl: custom.baseUrl,
              envKeyName: null,
              supportsCustomBaseUrl: true,
              activeAccountId: stats?.activeId ?? null,
              activeAccountEmail: stats?.activeEmail ?? null,
              activeAccountLabel: stats?.activeLabel ?? null,
              accountCount: stats?.count ?? 0,
            } satisfies ProviderAvailability;
          }
        }),
      );

      const customAcpResults = await Promise.all(
        customAcpAgents.map(async (custom) => {
          const descriptor = buildCustomAcpDescriptor(custom);
          const stats = options?.getAccountStats?.(custom.id);
          const accountProfileDir = options?.getActiveProfileDir?.(custom.id) ?? null;
          try {
            const avail = await this.acp.checkAvailability(descriptor, getCredential(custom.id), {
              forceRefresh: options?.forceRefresh,
              accountProfileDir,
            });
            return {
              ...avail,
              models: filterHiddenModels(custom.id, avail.models, hiddenModels),
              note: avail.available ? avail.note : `Command not found: ${custom.command}`,
              accountLabel: avail.accountLabel ?? custom.command,
              isCustom: true,
              customKind: "acp" as const,
              defaultModel: avail.models[0] || "default",
              defaultBaseUrl: null,
              envKeyName: null,
              supportsCustomBaseUrl: false,
              activeAccountId: stats?.activeId ?? null,
              activeAccountEmail: stats?.activeEmail ?? null,
              activeAccountLabel: stats?.activeLabel ?? null,
              accountCount: stats?.count ?? 0,
            } satisfies ProviderAvailability;
          } catch (err) {
            return {
              id: custom.id,
              displayName: custom.name,
              transport: "acp" as const,
              available: false,
              configured: false,
              binaryPath: null,
              version: null,
              models: [],
              note: err instanceof Error ? err.message : "Probe failed",
              authMethod: "none" as const,
              accountLabel: custom.command,
              isCustom: true,
              customKind: "acp" as const,
              defaultModel: "default",
              defaultBaseUrl: null,
              envKeyName: null,
              supportsCustomBaseUrl: false,
              activeAccountId: stats?.activeId ?? null,
              activeAccountEmail: stats?.activeEmail ?? null,
              activeAccountLabel: stats?.activeLabel ?? null,
              accountCount: stats?.count ?? 0,
            } satisfies ProviderAvailability;
          }
        }),
      );

      return [...builtinResults, ...customOpenAiResults, ...customAcpResults];
    })();

    if (inFlightKey) {
      this.availabilityInFlight.set(inFlightKey, run);
      void run.finally(() => {
        if (this.availabilityInFlight.get(inFlightKey) === run) {
          this.availabilityInFlight.delete(inFlightKey);
        }
      });
    }

    return run;
  }
}
