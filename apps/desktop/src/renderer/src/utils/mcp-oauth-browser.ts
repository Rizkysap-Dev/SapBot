import type { McpOAuthFlowState, McpServer } from "@sapbot/contracts";

export interface RunMcpBrowserOAuthResult {
  flow: McpOAuthFlowState;
  server: McpServer | null;
}

export async function runMcpBrowserOAuthFlow(
  serverId: string,
  options?: {
    signal?: AbortSignal;
    onFlowStarted?: (flow: McpOAuthFlowState) => void;
  },
): Promise<RunMcpBrowserOAuthResult> {
  const flow = await window.sapbot.startMcpOAuth({ serverId });
  options?.onFlowStarted?.(flow);

  if (options?.signal?.aborted) {
    await window.sapbot.cancelMcpOAuth(flow.flowId).catch(() => {});
    throw new Error("OAuth sign-in cancelled.");
  }

  if (flow.loopbackPort && window.sapbot.awaitOAuthLoopbackRelay) {
    const port = flow.loopbackPort;
    const onAbort = () => {
      void window.sapbot.cancelOAuthLoopbackRelay?.(port);
      void window.sapbot.cancelMcpOAuth(flow.flowId);
    };
    options?.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const relayPromise = window.sapbot.awaitOAuthLoopbackRelay(port);
      await window.sapbot.openExternalUrl(flow.authUrl);
      const relay = await relayPromise;
      if (!relay.ok || !relay.callbackUrl) {
        await window.sapbot.cancelMcpOAuth(flow.flowId).catch(() => {});
        throw new Error(relay.reason || "Browser OAuth sign-in was cancelled or timed out.");
      }
      const completed = await window.sapbot.completeMcpOAuth({
        flowId: flow.flowId,
        callbackUrl: relay.callbackUrl,
      });
      const finalServer =
        completed.server && !completed.server.enabled
          ? await window.sapbot.toggleMcpServer(serverId, true).catch(() => completed.server)
          : completed.server;
      return { flow: completed.flow, server: finalServer };
    } finally {
      options?.signal?.removeEventListener("abort", onAbort);
    }
  }

  // Remote/VPS mode: open browser directly against public VPS /api/mcp/oauth/callback & poll state.
  await window.sapbot.openExternalUrl(flow.authUrl);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (options?.signal?.aborted) {
      await window.sapbot.cancelMcpOAuth(flow.flowId).catch(() => {});
      throw new Error("OAuth sign-in cancelled.");
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const latest = await window.sapbot.getMcpOAuthFlow(flow.flowId);
    if (!latest) continue;
    if (latest.status === "completed") {
      const enabledServer = await window.sapbot.toggleMcpServer(serverId, true).catch(() => null);
      const servers = enabledServer ? [enabledServer] : await window.sapbot.listMcpServers().catch(() => []);
      const target = servers.find((s) => s.id === serverId) ?? enabledServer ?? null;
      return { flow: latest, server: target };
    }
    if (latest.status === "failed" || latest.status === "cancelled") {
      throw new Error(latest.error || "Browser OAuth sign-in failed.");
    }
  }
  await window.sapbot.cancelMcpOAuth(flow.flowId).catch(() => {});
  throw new Error("Timed out waiting for browser OAuth completion.");
}
