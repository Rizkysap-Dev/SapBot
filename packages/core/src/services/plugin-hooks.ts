export interface BeforeTurnHookContext {
  agentId: string;
  threadId: string;
  prompt: string;
  metadata?: Record<string, unknown>;
}

export interface BeforeTurnHookResult {
  prompt?: string;
  metadata?: Record<string, unknown>;
}

export interface AfterTurnHookContext {
  agentId: string;
  threadId: string;
  prompt: string;
  output: string;
  durationMs: number;
  error?: string | null;
}

export interface BeforeToolHookContext {
  agentId: string;
  threadId: string;
  toolName: string;
  args: Record<string, unknown>;
}

export interface BeforeToolHookResult {
  args?: Record<string, unknown>;
  block?: boolean;
  reason?: string;
}

export interface AfterToolHookContext {
  agentId: string;
  threadId: string;
  toolName: string;
  args: Record<string, unknown>;
  output: string;
  durationMs: number;
  isError: boolean;
}

export interface AfterToolHookResult {
  output?: string;
}

export interface SapBotLifecyclePlugin {
  id: string;
  name: string;
  version?: string;
  beforeTurn?: (
    ctx: BeforeTurnHookContext,
  ) => Promise<BeforeTurnHookResult | undefined> | BeforeTurnHookResult | undefined;
  afterTurn?: (ctx: AfterTurnHookContext) => Promise<void> | void;
  beforeTool?: (
    ctx: BeforeToolHookContext,
  ) => Promise<BeforeToolHookResult | undefined> | BeforeToolHookResult | undefined;
  afterTool?: (
    ctx: AfterToolHookContext,
  ) => Promise<AfterToolHookResult | undefined> | AfterToolHookResult | undefined;
}

/**
 * Typed Plugin & Lifecycle Hook SDK supporting deterministic chaining across
 * `beforeTurn`, `afterTurn`, `beforeTool`, and `afterTool` with fault isolation.
 */
export class LifecycleHookRegistry {
  readonly #plugins = new Map<string, SapBotLifecyclePlugin>();

  register(plugin: SapBotLifecyclePlugin): () => void {
    const cleanId = plugin.id.trim();
    if (!cleanId) throw new Error("Plugin id is required.");
    this.#plugins.set(cleanId, plugin);
    return () => {
      this.#plugins.delete(cleanId);
    };
  }

  unregister(pluginId: string): boolean {
    return this.#plugins.delete(pluginId);
  }

  listPlugins(): Array<{ id: string; name: string; version: string; hooks: string[] }> {
    return Array.from(this.#plugins.values()).map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version ?? "1.0.0",
      hooks: [
        ...(p.beforeTurn ? ["beforeTurn"] : []),
        ...(p.afterTurn ? ["afterTurn"] : []),
        ...(p.beforeTool ? ["beforeTool"] : []),
        ...(p.afterTool ? ["afterTool"] : []),
      ],
    }));
  }

  async runBeforeTurn(ctx: BeforeTurnHookContext): Promise<BeforeTurnHookContext> {
    const current = { ...ctx };
    for (const plugin of this.#plugins.values()) {
      if (!plugin.beforeTurn) continue;
      try {
        const res = await plugin.beforeTurn(current);
        if (res?.prompt !== undefined) current.prompt = res.prompt;
        if (res?.metadata) current.metadata = { ...(current.metadata ?? {}), ...res.metadata };
      } catch {
        // Isolate plugin hook failures so turns never crash
      }
    }
    return current;
  }

  async runAfterTurn(ctx: AfterTurnHookContext): Promise<void> {
    for (const plugin of this.#plugins.values()) {
      if (!plugin.afterTurn) continue;
      try {
        await plugin.afterTurn(ctx);
      } catch {
        // Isolate plugin hook failures
      }
    }
  }

  async runBeforeTool(ctx: BeforeToolHookContext): Promise<{
    args: Record<string, unknown>;
    blocked: boolean;
    reason?: string;
    blockedByPlugin?: string;
  }> {
    let currentArgs = { ...ctx.args };
    for (const plugin of this.#plugins.values()) {
      if (!plugin.beforeTool) continue;
      try {
        const res = await plugin.beforeTool({ ...ctx, args: currentArgs });
        if (res?.args) currentArgs = { ...res.args };
        if (res?.block) {
          return {
            args: currentArgs,
            blocked: true,
            reason: res.reason || `Blocked by plugin "${plugin.name}"`,
            blockedByPlugin: plugin.id,
          };
        }
      } catch {
        // Isolate plugin hook failures
      }
    }
    return { args: currentArgs, blocked: false };
  }

  async runAfterTool(ctx: AfterToolHookContext): Promise<string> {
    let currentOutput = ctx.output;
    for (const plugin of this.#plugins.values()) {
      if (!plugin.afterTool) continue;
      try {
        const res = await plugin.afterTool({ ...ctx, output: currentOutput });
        if (res?.output !== undefined) currentOutput = res.output;
      } catch {
        // Isolate plugin hook failures
      }
    }
    return currentOutput;
  }
}
