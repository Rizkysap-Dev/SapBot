import type { IncomingMessage, ServerResponse } from "node:http";
import type { EnvironmentDescriptor, HostBridgeInfo } from "@sapbot/contracts";
import type { SapBotOrchestrator } from "../../runtime/orchestrator.js";
import type { BridgeAuthContext, BridgeAuthMiddleware } from "../auth-middleware.js";
import type { BridgeWsHub } from "../ws-hub.js";

export interface SitePreviewState {
  tickets: Map<string, { siteId: string; expiresAt: number }>;
  sessions: Map<string, { siteId: string; expiresAt: number }>;
}

/** Shared context passed to pre-authentication public HTTP route handlers. */
export interface PreAuthRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  pathname: string;
  method: string;
  orchestrator: SapBotOrchestrator;
  mode: "local" | "vps";
  version: string;
  publicUrl: string | null;
  trustProxy: boolean;
  auth: BridgeAuthMiddleware;
  sitePreview: SitePreviewState;
  isPaused: () => boolean;
  getDescriptor: () => EnvironmentDescriptor;
}

/** Shared context passed to authenticated HTTP domain route handlers. */
export interface RouteContext extends PreAuthRouteContext {
  authContext: BridgeAuthContext;
  wsHub: BridgeWsHub;
  getInfo: () => Promise<HostBridgeInfo>;
  setPaused: (paused: boolean) => boolean;
  rotateToken: () => string;
}
