import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type Agent,
  type AttachmentRef,
  type BundleImportResult,
  type CommandCenterOverview,
  createStreamCursor,
  DEFAULT_MAC_NODE_CONFIG,
  type DesktopServerProfile,
  decodeRemoteDesktopBinaryFrame,
  decodeRemoteDesktopBinaryPayload,
  decodeRemoteDesktopVideoFrame,
  type EnvironmentDescriptor,
  type EstopStatus,
  isRemoteDesktopBinaryFrame,
  isRemoteDesktopVideoFrame,
  type MacNodeConfig,
  type MacNodeConfigPatch,
  MacNodeConfigPatchSchema,
  MacNodeConfigSchema,
  type MacNodeStatus,
  type MultiHostOverviewSnapshot,
  type PersonalSettings,
  parsePairingUrl,
  type RemoteDesktopFrame,
  type RemoteDesktopInput,
  type WsServerEvent,
} from "@sapbot/contracts";
import { MacNodeLocalWorker, type MacNodeRpcRequest, type SapBotOrchestrator } from "@sapbot/core";
import { type BrowserWindow, dialog, safeStorage } from "electron";
import type {
  RemoteConnectionState,
  RemoteDesktopStreamParams,
  RemoteDesktopStreamStateEvent,
  RemoteDesktopVideoPacketEvent,
  RemoteProfileProbeResult,
} from "../shared/desktop-api.js";
import {
  assertAllowedRemoteEndpoint,
  assessRemoteHostCompatibility,
  DESKTOP_CLIENT_VERSION,
} from "../shared/pairing-diagnostics.js";
import { buildRemoteMediaResponseHeaders, MEDIA_PROTOCOL_CORS_HEADERS } from "./media-protocol.js";
import { hasProtectedStorage } from "./secure-storage.js";

interface StoredServerProfile extends DesktopServerProfile {
  tokenEnc?: string;
  tokenPlain?: string;
  adminPinEnc?: string;
  adminPinPlain?: string;
}

interface PersistedRemoteState {
  version: 1;
  activeServerId: string;
  profiles: StoredServerProfile[];
  macNodeConfig?: MacNodeConfig;
}

function decodeWsTextData(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Buffer.isBuffer(raw)) return raw.toString("utf8");
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  if (ArrayBuffer.isView(raw)) {
    return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString("utf8");
  }
  if (Array.isArray(raw)) {
    const parts = raw
      .map((chunk) => (Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as ArrayBuffer)))
      .filter((chunk) => chunk.byteLength > 0);
    return Buffer.concat(parts).toString("utf8");
  }
  return String(raw ?? "");
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Server URL is required.");
  }
  return assertAllowedRemoteEndpoint(trimmed);
}

function dedupeFallbacks(primaryUrl: string, candidates: readonly string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>([primaryUrl]);
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = assertAllowedRemoteEndpoint(trimmed);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

function canFallbackToPlaintextSecrets(): boolean {
  if (process.env.SAPBOT_REQUIRE_SECURE_STORAGE === "1") {
    return false;
  }
  if (
    process.env.SAPBOT_ALLOW_PLAINTEXT_SECRETS === "1" ||
    process.env.SAPBOT_HEADLESS_SMOKE === "1" ||
    process.env.SAPBOT_WINDOW_SMOKE === "1"
  ) {
    return true;
  }
  return !process.versions.electron;
}

function encryptSecret(plaintext: string): { enc?: string; plain?: string } {
  const clean = plaintext.trim();
  if (!clean) return {};
  try {
    if (hasProtectedStorage(safeStorage)) {
      return { enc: safeStorage.encryptString(clean).toString("base64") };
    }
  } catch {
    // Checked below
  }
  if (!canFallbackToPlaintextSecrets()) {
    throw new Error(
      "OS secure storage (Keychain) is unavailable. Unlock your system keyring before saving credentials.",
    );
  }
  return { plain: clean };
}

function decryptSecret(enc?: string, plain?: string): string | null {
  if (enc) {
    try {
      if (hasProtectedStorage(safeStorage)) {
        const value = safeStorage.decryptString(Buffer.from(enc, "base64"));
        return value.trim() || null;
      }
    } catch {
      // Fall through only if plaintext fallback is permitted
    }
  }
  if (plain && canFallbackToPlaintextSecrets()) {
    return plain.trim() || null;
  }
  return null;
}

function guessMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".md") return "text/markdown";
  if (ext === ".json") return "application/json";
  if (ext === ".ts" || ext === ".tsx" || ext === ".js" || ext === ".txt") return "text/plain";
  return "application/octet-stream";
}

function toPublicProfile(stored: StoredServerProfile): DesktopServerProfile {
  return {
    id: stored.id,
    name: stored.name,
    url: stored.url,
    fallbackUrls: stored.fallbackUrls ?? [],
    environmentId: stored.environmentId,
    username: stored.username,
    deviceId: stored.deviceId,
    routeMode: stored.routeMode ?? "auto",
    hasAdminPin: Boolean(stored.adminPinEnc || stored.adminPinPlain),
    lastConnectedAt: stored.lastConnectedAt ?? null,
  };
}

const TRANSIENT_FETCH_CODES = new Set([
  "ECONNRESET",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENETDOWN",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

export function isIdempotentHttpMethod(method: string): boolean {
  const upper = method.trim().toUpperCase();
  return upper === "GET" || upper === "HEAD" || upper === "OPTIONS";
}

export function extractNetworkCauseCode(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const directCode = (err as { code?: unknown }).code;
  if (typeof directCode === "string" && directCode.trim()) return directCode.trim();
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string" && causeCode.trim()) return causeCode.trim();
  }
  return null;
}

export function isTransientFetchError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = extractNetworkCauseCode(err);
  if (code && TRANSIENT_FETCH_CODES.has(code)) {
    return true;
  }
  const name = typeof (err as { name?: unknown }).name === "string" ? (err as { name: string }).name : "";
  const msg =
    typeof (err as { message?: unknown }).message === "string" ? (err as { message: string }).message : "";
  if (name === "AbortError" || name === "TimeoutError") return true;
  if (/fetch failed|socket hang up|network|timed out|timeout|econnreset|etimedout|epipe/i.test(msg)) {
    return true;
  }
  const causeMsg =
    (err as { cause?: { message?: unknown } }).cause &&
    typeof (err as { cause: { message?: unknown } }).cause.message === "string"
      ? (err as { cause: { message: string } }).cause.message
      : "";
  return /socket|timed out|timeout|econnreset|terminated|other side closed/i.test(causeMsg);
}

export async function executeWithTransientGetRetry<T>(
  method: string,
  fn: () => Promise<T>,
  options?: { delaysMs?: readonly number[] },
): Promise<T> {
  const delays = options?.delaysMs ?? [250, 600];
  const canRetry = isIdempotentHttpMethod(method);
  const maxAttempts = canRetry ? 1 + delays.length : 1;
  let lastError: unknown;
  for (let idx = 0; idx < maxAttempts; idx += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!canRetry || idx >= delays.length || !isTransientFetchError(err)) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delays[idx]));
    }
  }
  throw lastError;
}

function formatRemoteNetworkError(err: unknown): Error {
  if (!isTransientFetchError(err)) {
    return err instanceof Error ? err : new Error(String(err));
  }
  const code = extractNetworkCauseCode(err);
  const raw = err instanceof Error ? err.message : String(err);
  const detail = code && !raw.includes(code) ? `${raw} (${code})` : raw;
  return new Error(`Remote connection interrupted (${detail}). Retry in a moment.`);
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000,
): Promise<{ status: number; ok: boolean; headers: Headers; data: unknown; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const text = await res.text();
    let data: unknown = text;
    if (contentType.includes("application/json") || contentType.includes("+json")) {
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
    } else if (text.trim().startsWith("{") || text.trim().startsWith("[")) {
      try {
        data = JSON.parse(text);
      } catch {
        // Keep raw text
      }
    }
    return { status: res.status, ok: res.ok, headers: res.headers, data, text };
  } finally {
    clearTimeout(timer);
  }
}

function extractHttpError(status: number, data: unknown, fallbackText?: string): string {
  if (data && typeof data === "object") {
    const record = data as Record<string, unknown>;
    if (typeof record.error === "string" && record.error.trim()) return record.error;
    if (typeof record.message === "string" && record.message.trim()) return record.message;
  }
  if (fallbackText?.trim()) {
    return fallbackText.slice(0, 240);
  }
  return `HTTP ${status}`;
}

function reconnectDelayMs(attempt: number, initialMs: number, capMs: number): number {
  const base = Math.min(capMs, initialMs * 2 ** Math.min(attempt, 5));
  return Math.min(capMs, Math.round(base * (0.8 + Math.random() * 0.4)));
}

export class DesktopRemoteManager {
  readonly #storePath: string;
  readonly #localOrchestrator: SapBotOrchestrator | null;
  readonly #macNodeWorker: MacNodeLocalWorker | null;
  #state: PersistedRemoteState;
  #connectionStatus: RemoteConnectionState["status"] = "local";
  #activeUrl: string | null = null;
  #lastError: string | null = null;
  #descriptor: EnvironmentDescriptor | null = null;
  #connectSeq = 0;
  #ws: WebSocket | null = null;
  #wsHeartbeat: ReturnType<typeof setInterval> | null = null;
  #wsPongTimer: ReturnType<typeof setTimeout> | null = null;
  #wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #reconnectAttempt = 0;
  #lastConnectionStateKey: string | null = null;

  #macNodeWs: WebSocket | null = null;
  #macNodeHeartbeat: ReturnType<typeof setInterval> | null = null;
  #macNodePongTimer: ReturnType<typeof setTimeout> | null = null;
  #macNodeReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #macNodeConnectedAt: string | null = null;
  #macNodeLastHeartbeatAt: string | null = null;
  #macNodeConnectSeq = 0;
  #macNodeReconnectAttempt = 0;

  #rdWs: WebSocket | null = null;
  #rdHeartbeat: ReturnType<typeof setInterval> | null = null;
  #rdPongTimer: ReturnType<typeof setTimeout> | null = null;
  #rdStreamSeq = 0;

  readonly #streamListeners = new Set<(event: WsServerEvent) => void>();
  readonly #stateListeners = new Set<(state: RemoteConnectionState) => void>();
  readonly #macNodeListeners = new Set<(state: { config: MacNodeConfig; status: MacNodeStatus }) => void>();
  readonly #rdFrameListeners = new Set<(frame: RemoteDesktopFrame) => void>();
  readonly #rdVideoListeners = new Set<(packet: RemoteDesktopVideoPacketEvent) => void>();
  readonly #rdStateListeners = new Set<(event: RemoteDesktopStreamStateEvent) => void>();
  readonly #remotePersonalListeners = new Set<(settings: PersonalSettings | null) => void>();
  readonly #remoteAgentSummaries = new Map<string, Pick<Agent, "id" | "name" | "status">>();
  readonly #remotePendingInteractionIds = new Set<string>();
  #remoteEstopStatus: EstopStatus = {
    engaged: false,
    engagedAt: null,
    engagedBy: null,
    reason: null,
    filePath: null,
  };
  readonly #sessionAdminPins = new Map<string, string>();
  #remotePersonalSettings: PersonalSettings | null = null;
  #remotePersonalSettingsKey: string | null = null;
  readonly #defaultWorkspaceRoot: string;

  constructor(userDataDir: string, localOrchestrator?: SapBotOrchestrator, defaultWorkspaceRoot?: string) {
    this.#storePath = path.join(userDataDir, "remote-servers.json");
    this.#localOrchestrator = localOrchestrator ?? null;
    this.#defaultWorkspaceRoot =
      defaultWorkspaceRoot?.trim() ||
      localOrchestrator?.workspaceManager.baseRoot ||
      path.join(os.homedir(), "SapBot");
    this.#state = this.#loadState();
    const localOrch = this.#localOrchestrator;
    this.#macNodeWorker = localOrch
      ? new MacNodeLocalWorker({
          getConfig: () => this.getMacNodeConfig(),
          sharedRoot: localOrch.workspaceManager.sharedRoot,
          computerUse: localOrch.computerUse,
          connectors: localOrch.connectors,
          remoteDesktop: localOrch.remoteDesktop,
          browserAction: (input) => localOrch.executeBrowserAction(input),
          onAuditRecorded: () => {
            this.#emitMacNodeState();
          },
        })
      : null;

    const active = this.#getActiveStoredProfile();
    if (!active) {
      this.#state.activeServerId = "local";
      this.#connectionStatus = "local";
    } else {
      this.#activeUrl = active.url;
      this.#connectionStatus = "connecting";
    }
  }

  #loadState(): PersistedRemoteState {
    const defaultMacNode: MacNodeConfig = {
      ...DEFAULT_MAC_NODE_CONFIG,
      scopedFolders: [this.#defaultWorkspaceRoot],
    };
    try {
      if (!existsSync(this.#storePath)) {
        return { version: 1, activeServerId: "local", profiles: [], macNodeConfig: defaultMacNode };
      }
      const raw = JSON.parse(readFileSync(this.#storePath, "utf8")) as Partial<PersistedRemoteState>;
      const profiles = Array.isArray(raw.profiles)
        ? raw.profiles.filter((p): p is StoredServerProfile =>
            Boolean(p && typeof p.id === "string" && typeof p.url === "string" && typeof p.name === "string"),
          )
        : [];
      const activeServerId =
        typeof raw.activeServerId === "string" && raw.activeServerId.trim() ? raw.activeServerId : "local";
      let macNodeConfig = defaultMacNode;
      if (raw.macNodeConfig && typeof raw.macNodeConfig === "object") {
        const parsed = MacNodeConfigSchema.safeParse(raw.macNodeConfig);
        if (parsed.success) {
          macNodeConfig = parsed.data;
        }
      }
      return {
        version: 1,
        activeServerId:
          activeServerId === "local" || profiles.some((p) => p.id === activeServerId)
            ? activeServerId
            : "local",
        profiles,
        macNodeConfig,
      };
    } catch {
      return { version: 1, activeServerId: "local", profiles: [], macNodeConfig: defaultMacNode };
    }
  }

  #saveState(): void {
    mkdirSync(path.dirname(this.#storePath), { recursive: true });
    writeFileSync(this.#storePath, JSON.stringify(this.#state, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  #getStoredProfile(profileId: string): StoredServerProfile | null {
    return this.#state.profiles.find((p) => p.id === profileId) ?? null;
  }

  #getActiveStoredProfile(): StoredServerProfile | null {
    if (this.#state.activeServerId === "local") return null;
    return this.#getStoredProfile(this.#state.activeServerId);
  }

  #emitState(): void {
    const snapshot = this.getConnectionState();
    const key = JSON.stringify(snapshot);
    if (key === this.#lastConnectionStateKey) return;
    this.#lastConnectionStateKey = key;
    for (const listener of this.#stateListeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore listener errors
      }
    }
  }

  #emitMacNodeState(): void {
    const snapshot = this.getMacNodeStatus();
    for (const listener of this.#macNodeListeners) {
      try {
        listener(snapshot);
      } catch {
        // Ignore listener errors
      }
    }
  }

  #emitStream(event: WsServerEvent): void {
    for (const listener of this.#streamListeners) {
      try {
        listener(event);
      } catch {
        // Ignore listener errors
      }
    }
  }

  #emitRemoteDesktopFrame(frame: RemoteDesktopFrame): void {
    for (const listener of this.#rdFrameListeners) {
      try {
        listener(frame);
      } catch {
        // Ignore listener errors
      }
    }
  }

  #emitRemoteDesktopVideoPacket(packet: RemoteDesktopVideoPacketEvent): void {
    for (const listener of this.#rdVideoListeners) {
      try {
        listener(packet);
      } catch {
        // Ignore listener errors
      }
    }
  }

  #emitRemoteDesktopState(event: RemoteDesktopStreamStateEvent): void {
    for (const listener of this.#rdStateListeners) {
      try {
        listener(event);
      } catch {
        // Ignore listener errors
      }
    }
  }

  #setRemotePersonalSettings(settings: PersonalSettings | null, options?: { forceEmit?: boolean }): void {
    const nextKey = settings ? JSON.stringify(settings) : null;
    const changed = nextKey !== this.#remotePersonalSettingsKey;
    this.#remotePersonalSettings = settings;
    this.#remotePersonalSettingsKey = nextKey;
    if (changed || options?.forceEmit) {
      this.#emitRemotePersonalSettings(settings);
    }
  }

  #emitRemotePersonalSettings(settings: PersonalSettings | null): void {
    for (const listener of this.#remotePersonalListeners) {
      try {
        listener(settings);
      } catch {
        // Ignore listener errors
      }
    }
  }

  #clearWsPongTimer(): void {
    if (this.#wsPongTimer) {
      clearTimeout(this.#wsPongTimer);
      this.#wsPongTimer = null;
    }
  }

  #clearMacNodePongTimer(): void {
    if (this.#macNodePongTimer) {
      clearTimeout(this.#macNodePongTimer);
      this.#macNodePongTimer = null;
    }
  }

  #clearRdPongTimer(): void {
    if (this.#rdPongTimer) {
      clearTimeout(this.#rdPongTimer);
      this.#rdPongTimer = null;
    }
  }

  #armWsPongWatchdog(ws: WebSocket, timeoutMs = 15_000, reason = "WebSocket heartbeat timeout"): void {
    this.#clearWsPongTimer();
    this.#wsPongTimer = setTimeout(() => {
      this.#wsPongTimer = null;
      if (this.#ws === ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.close(4000, reason);
        } catch {
          // Ignore
        }
      }
    }, timeoutMs);
  }

  #armMacNodePongWatchdog(ws: WebSocket, timeoutMs = 15_000, reason = "Mac Node heartbeat timeout"): void {
    this.#clearMacNodePongTimer();
    this.#macNodePongTimer = setTimeout(() => {
      this.#macNodePongTimer = null;
      if (this.#macNodeWs === ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.close(4000, reason);
        } catch {
          // Ignore
        }
      }
    }, timeoutMs);
  }

  #armRdPongWatchdog(ws: WebSocket, timeoutMs = 15_000, reason = "Remote Desktop heartbeat timeout"): void {
    this.#clearRdPongTimer();
    this.#rdPongTimer = setTimeout(() => {
      this.#rdPongTimer = null;
      if (this.#rdWs === ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.close(4000, reason);
        } catch {
          // Ignore
        }
      }
    }, timeoutMs);
  }

  #stopRemoteDesktopSocket(bumpSeq = true, emitDisconnected = false): void {
    if (bumpSeq) {
      this.#rdStreamSeq += 1;
    }
    this.#clearRdPongTimer();
    if (this.#rdHeartbeat) {
      clearInterval(this.#rdHeartbeat);
      this.#rdHeartbeat = null;
    }
    if (this.#rdWs) {
      try {
        this.#rdWs.onopen = null;
        this.#rdWs.onmessage = null;
        this.#rdWs.onerror = null;
        this.#rdWs.onclose = null;
        this.#rdWs.close();
      } catch {
        // Ignore
      }
      this.#rdWs = null;
    }
    if (emitDisconnected) {
      this.#emitRemoteDesktopState({ state: "disconnected" });
    }
  }

  #stopMacNodeSocket(bumpSeq = true): void {
    if (bumpSeq) {
      this.#macNodeConnectSeq += 1;
    }
    this.#clearMacNodePongTimer();
    if (this.#macNodeReconnectTimer) {
      clearTimeout(this.#macNodeReconnectTimer);
      this.#macNodeReconnectTimer = null;
    }
    if (this.#macNodeHeartbeat) {
      clearInterval(this.#macNodeHeartbeat);
      this.#macNodeHeartbeat = null;
    }
    if (this.#macNodeWs) {
      try {
        this.#macNodeWs.onopen = null;
        this.#macNodeWs.onmessage = null;
        this.#macNodeWs.onerror = null;
        this.#macNodeWs.onclose = null;
        this.#macNodeWs.close();
      } catch {
        // Ignore
      }
      this.#macNodeWs = null;
    }
    this.#macNodeConnectedAt = null;
    this.#macNodeLastHeartbeatAt = null;
  }

  #stopSocket(): void {
    this.#stopRemoteDesktopSocket(true, false);
    this.#stopMacNodeSocket();
    this.#clearWsPongTimer();
    if (this.#wsReconnectTimer) {
      clearTimeout(this.#wsReconnectTimer);
      this.#wsReconnectTimer = null;
    }
    if (this.#wsHeartbeat) {
      clearInterval(this.#wsHeartbeat);
      this.#wsHeartbeat = null;
    }
    if (this.#ws) {
      try {
        this.#ws.onopen = null;
        this.#ws.onmessage = null;
        this.#ws.onerror = null;
        this.#ws.onclose = null;
        this.#ws.close();
      } catch {
        // Ignore close errors
      }
      this.#ws = null;
    }
  }

  start(): void {
    if (this.#state.activeServerId !== "local") {
      void this.activateServer(this.#state.activeServerId).catch(() => {
        // State listener will receive error state
      });
    }
  }

  handleSystemResume(): void {
    const activeServerId = this.#state.activeServerId;
    if (activeServerId === "local") return;

    this.#reconnectAttempt = 0;
    if (this.#wsReconnectTimer) {
      clearTimeout(this.#wsReconnectTimer);
      this.#wsReconnectTimer = null;
    }

    const ws = this.#ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send("ping");
        this.#armWsPongWatchdog(ws, 4_000, "System resume probe timed out");
      } catch {
        try {
          ws.close(4000, "System resume probe failed");
        } catch {
          // Ignore
        }
      }
      const macWs = this.#macNodeWs;
      if (macWs && macWs.readyState === WebSocket.OPEN) {
        try {
          macWs.send("ping");
          this.#armMacNodePongWatchdog(macWs, 4_000, "Mac Node system resume probe timed out");
        } catch {
          try {
            macWs.close(4000, "Mac Node system resume probe failed");
          } catch {
            // Ignore
          }
        }
      }
      return;
    }

    if (this.#connectionStatus !== "connecting") {
      void this.activateServer(activeServerId).catch(() => {
        // State listener will receive error state
      });
    }
  }

  dispose(): void {
    this.#connectSeq += 1;
    this.#stopSocket();
    this.#streamListeners.clear();
    this.#stateListeners.clear();
    this.#macNodeListeners.clear();
    this.#rdFrameListeners.clear();
    this.#rdVideoListeners.clear();
    this.#rdStateListeners.clear();
    this.#remotePersonalListeners.clear();
    this.#remoteAgentSummaries.clear();
    this.#remotePendingInteractionIds.clear();
    this.#remoteEstopStatus = {
      engaged: false,
      engagedAt: null,
      engagedBy: null,
      reason: null,
      filePath: null,
    };
    this.#sessionAdminPins.clear();
    this.#remotePersonalSettings = null;
    this.#remotePersonalSettingsKey = null;
  }

  getRemotePersonalSettings(): PersonalSettings | null {
    if (this.#state.activeServerId === "local") return null;
    return this.#remotePersonalSettings;
  }

  async updateRemotePersonalSettings(patch: Partial<PersonalSettings>): Promise<PersonalSettings> {
    if (this.#state.activeServerId === "local") {
      throw new Error("No remote server is active.");
    }
    const res = (await this.httpRequest({
      method: "PATCH",
      path: "/api/settings/personal",
      body: patch,
    })) as { settings: PersonalSettings };
    if (res?.settings) {
      this.#setRemotePersonalSettings(res.settings);
      return res.settings;
    }
    throw new Error("Remote host returned invalid personal settings payload.");
  }

  onRemotePersonalSettings(listener: (settings: PersonalSettings | null) => void): () => void {
    this.#remotePersonalListeners.add(listener);
    return () => {
      this.#remotePersonalListeners.delete(listener);
    };
  }

  getRemoteBusyAgentCount(): number {
    if (this.#state.activeServerId === "local") return 0;
    let count = 0;
    for (const agent of this.#remoteAgentSummaries.values()) {
      if (agent.status === "running") {
        count += 1;
      }
    }
    return count;
  }

  getRemoteAgentsSummary(): Array<Pick<Agent, "id" | "name" | "status">> {
    if (this.#state.activeServerId === "local") return [];
    return [...this.#remoteAgentSummaries.values()];
  }

  getRemoteEstopStatus(): EstopStatus {
    if (this.#state.activeServerId === "local") {
      return {
        engaged: false,
        engagedAt: null,
        engagedBy: null,
        reason: null,
        filePath: null,
      };
    }
    return { ...this.#remoteEstopStatus };
  }

  getRemotePendingInteractionsCount(): number {
    if (this.#state.activeServerId === "local") return 0;
    return this.#remotePendingInteractionIds.size;
  }

  async toggleRemoteEstop(options?: { adminPin?: string }): Promise<EstopStatus> {
    if (this.#state.activeServerId === "local") {
      throw new Error("No remote server is active.");
    }
    const engage = !this.#remoteEstopStatus.engaged;
    const status = (await this.httpRequest({
      method: engage ? "POST" : "DELETE",
      path: "/api/estop",
      ...(options?.adminPin ? { adminPin: options.adminPin } : {}),
      ...(engage
        ? {
            body: {
              reason: "Emergency Stop triggered from menu bar tray.",
            },
          }
        : {}),
    })) as EstopStatus;
    if (status && typeof status === "object" && typeof status.engaged === "boolean") {
      this.#remoteEstopStatus = status;
      this.#emitStream({ type: "estop.updated", status });
    }
    return this.getRemoteEstopStatus();
  }

  onStreamEvent(listener: (event: WsServerEvent) => void): () => void {
    this.#streamListeners.add(listener);
    return () => {
      this.#streamListeners.delete(listener);
    };
  }

  onConnectionState(listener: (state: RemoteConnectionState) => void): () => void {
    this.#stateListeners.add(listener);
    return () => {
      this.#stateListeners.delete(listener);
    };
  }

  onMacNodeState(listener: (state: { config: MacNodeConfig; status: MacNodeStatus }) => void): () => void {
    this.#macNodeListeners.add(listener);
    return () => {
      this.#macNodeListeners.delete(listener);
    };
  }

  onRemoteDesktopFrame(listener: (frame: RemoteDesktopFrame) => void): () => void {
    this.#rdFrameListeners.add(listener);
    return () => {
      this.#rdFrameListeners.delete(listener);
    };
  }

  onRemoteDesktopVideoPacket(listener: (packet: RemoteDesktopVideoPacketEvent) => void): () => void {
    this.#rdVideoListeners.add(listener);
    return () => {
      this.#rdVideoListeners.delete(listener);
    };
  }

  onRemoteDesktopState(listener: (event: RemoteDesktopStreamStateEvent) => void): () => void {
    this.#rdStateListeners.add(listener);
    return () => {
      this.#rdStateListeners.delete(listener);
    };
  }

  listProfiles(): { activeServerId: string; profiles: DesktopServerProfile[] } {
    return {
      activeServerId: this.#state.activeServerId,
      profiles: this.#state.profiles.map(toPublicProfile),
    };
  }

  getConnectionState(): RemoteConnectionState {
    const active = this.#getActiveStoredProfile();
    if (!active) {
      return {
        activeServerId: "local",
        activeProfile: null,
        status: "local",
        activeUrl: null,
        lastError: null,
        descriptor: null,
      };
    }
    return {
      activeServerId: active.id,
      activeProfile: toPublicProfile(active),
      status: this.#connectionStatus,
      activeUrl: this.#activeUrl ?? active.url,
      lastError: this.#lastError,
      descriptor: this.#descriptor,
      versionWarning: this.#descriptor
        ? assessRemoteHostCompatibility(this.#descriptor, { clientVersion: DESKTOP_CLIENT_VERSION })
            .versionWarningEn
        : null,
    };
  }

  async #probeUrl(
    candidateUrl: string,
    expectedEnvironmentId?: string,
    timeoutMs = 4500,
  ): Promise<{
    reachable: boolean;
    latencyMs: number | null;
    descriptor: EnvironmentDescriptor | null;
    error: string | null;
  }> {
    const started = Date.now();
    try {
      const cleanUrl = assertAllowedRemoteEndpoint(candidateUrl);
      const res = await fetchJsonWithTimeout(
        `${cleanUrl}/api/descriptor`,
        { method: "GET", headers: { Accept: "application/json" } },
        timeoutMs,
      );
      if (!res.ok || !res.data || typeof res.data !== "object") {
        return {
          reachable: false,
          latencyMs: null,
          descriptor: null,
          error: extractHttpError(res.status, res.data, res.text),
        };
      }
      const rawDesc = res.data as Partial<EnvironmentDescriptor>;
      if (typeof rawDesc.environmentId !== "string" || !rawDesc.environmentId.trim()) {
        return {
          reachable: false,
          latencyMs: null,
          descriptor: null,
          error: "Host responded, but is not a valid SapBot server endpoint.",
        };
      }
      const descriptor: EnvironmentDescriptor = {
        environmentId: rawDesc.environmentId,
        name: typeof rawDesc.name === "string" && rawDesc.name.trim() ? rawDesc.name : "SapBot",
        mode: rawDesc.mode === "vps" ? "vps" : "local",
        platform: typeof rawDesc.platform === "string" ? rawDesc.platform : "unknown",
        version: typeof rawDesc.version === "string" ? rawDesc.version : "0.0.0",
        paused: Boolean(rawDesc.paused),
        authConfigured: Boolean(rawDesc.authConfigured),
      };
      if (expectedEnvironmentId && descriptor.environmentId !== expectedEnvironmentId) {
        return {
          reachable: false,
          latencyMs: null,
          descriptor: null,
          error: `Environment mismatch (expected ${expectedEnvironmentId}, got ${descriptor.environmentId})`,
        };
      }
      return {
        reachable: true,
        latencyMs: Date.now() - started,
        descriptor,
        error: null,
      };
    } catch (err) {
      return {
        reachable: false,
        latencyMs: null,
        descriptor: null,
        error: err instanceof Error ? err.message : "Host unreachable",
      };
    }
  }

  async #resolveWorkingRoute(profile: StoredServerProfile): Promise<{
    url: string;
    descriptor: EnvironmentDescriptor | null;
    error: string | null;
  }> {
    const primary = await this.#probeUrl(profile.url, profile.environmentId);
    if (primary.reachable) {
      return { url: profile.url, descriptor: primary.descriptor, error: null };
    }
    if (profile.routeMode === "pinned" || !profile.fallbackUrls?.length) {
      return { url: profile.url, descriptor: null, error: primary.error };
    }
    for (const candidate of profile.fallbackUrls) {
      const check = await this.#probeUrl(candidate, profile.environmentId);
      if (check.reachable) {
        // Keep primary profile.url intact; return transient working fallback route only for #activeUrl
        return { url: candidate, descriptor: check.descriptor, error: null };
      }
    }
    return { url: profile.url, descriptor: null, error: primary.error ?? "All server routes unreachable." };
  }

  async probeProfile(profileId: string): Promise<RemoteProfileProbeResult> {
    const profile = this.#getStoredProfile(profileId);
    if (!profile) {
      return {
        reachable: false,
        resolvedUrl: null,
        latencyMs: null,
        descriptor: null,
        error: "Server profile not found.",
      };
    }
    const candidates =
      profile.routeMode === "pinned" ? [profile.url] : [profile.url, ...(profile.fallbackUrls ?? [])];
    let lastErr: string | null = null;
    for (const candidate of candidates) {
      const res = await this.#probeUrl(candidate, profile.environmentId);
      if (res.reachable) {
        const compat = res.descriptor
          ? assessRemoteHostCompatibility(res.descriptor, { clientVersion: DESKTOP_CLIENT_VERSION })
          : null;
        return {
          reachable: true,
          resolvedUrl: candidate,
          latencyMs: res.latencyMs,
          descriptor: res.descriptor,
          error: res.descriptor?.paused ? "Remote Bridge access is currently paused on this host." : null,
          versionWarning: compat?.versionWarningEn ?? null,
        };
      }
      lastErr = res.error;
    }
    return {
      reachable: false,
      resolvedUrl: null,
      latencyMs: null,
      descriptor: null,
      error: lastErr ?? "Server unreachable",
    };
  }

  /**
   * Probes Local Host and all saved remote server profiles in parallel (read-only)
   * so the Multi-Host Cockpit can display live status for Mac + VPS simultaneously
   * without switching the active server connection.
   */
  async probeAllHostsOverview(
    getLocalOverview: () => CommandCenterOverview,
    localHostName = "This Computer (Local)",
  ): Promise<MultiHostOverviewSnapshot[]> {
    const localStart = Date.now();
    let localSnap: MultiHostOverviewSnapshot;
    try {
      const overview = getLocalOverview();
      localSnap = {
        id: "local",
        name: localHostName,
        kind: "local",
        url: "local://ipc",
        isActive: this.#state.activeServerId === "local",
        reachable: true,
        latencyMs: Math.max(0, Date.now() - localStart),
        error: null,
        overview,
      };
    } catch (err) {
      localSnap = {
        id: "local",
        name: localHostName,
        kind: "local",
        url: "local://ipc",
        isActive: this.#state.activeServerId === "local",
        reachable: false,
        latencyMs: null,
        error: err instanceof Error ? err.message : String(err),
        overview: null,
      };
    }

    const remoteSnaps = await Promise.all(
      this.#state.profiles.map(async (profile): Promise<MultiHostOverviewSnapshot> => {
        const started = Date.now();
        const isActive = this.#state.activeServerId === profile.id;
        const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
        if (!token) {
          return {
            id: profile.id,
            name: profile.name,
            kind: "remote",
            url: profile.url,
            isActive,
            reachable: false,
            latencyMs: null,
            error: "No saved auth token for this host profile.",
            overview: null,
          };
        }
        const candidates =
          profile.routeMode === "pinned" ? [profile.url] : [profile.url, ...(profile.fallbackUrls ?? [])];
        let lastError: string | null = null;
        for (const candidate of candidates) {
          try {
            const cleanUrl = assertAllowedRemoteEndpoint(candidate);
            const res = await fetchJsonWithTimeout(
              `${cleanUrl}/api/command-center/overview`,
              {
                method: "GET",
                headers: {
                  Accept: "application/json",
                  Authorization: `Bearer ${token}`,
                },
              },
              5000,
            );
            if (res.ok && res.data && typeof res.data === "object" && "overview" in res.data) {
              return {
                id: profile.id,
                name: profile.name,
                kind: "remote",
                url: cleanUrl,
                isActive,
                reachable: true,
                latencyMs: Math.max(0, Date.now() - started),
                error: null,
                overview: (res.data as { overview: CommandCenterOverview }).overview,
              };
            }
            lastError = extractHttpError(res.status, res.data, res.text);
          } catch (err) {
            lastError = err instanceof Error ? err.message : "Host unreachable";
          }
        }
        return {
          id: profile.id,
          name: profile.name,
          kind: "remote",
          url: profile.url,
          isActive,
          reachable: false,
          latencyMs: null,
          error: lastError ?? "Host unreachable",
          overview: null,
        };
      }),
    );

    return [localSnap, ...remoteSnaps];
  }

  async connectWithCredentials(input: {
    id?: string;
    name?: string;
    url: string;
    fallbackUrls?: string[];
    username: string;
    password: string;
    pairingToken?: string;
    deviceName?: string;
    routeMode?: "auto" | "pinned";
    adminPin?: string;
    activate?: boolean;
  }): Promise<{ profile: DesktopServerProfile; pendingApproval: boolean }> {
    const primaryUrl = normalizeBaseUrl(input.url);
    const fallbacks = dedupeFallbacks(primaryUrl, input.fallbackUrls);

    let resolvedUrl = primaryUrl;
    let descriptor: EnvironmentDescriptor | null = null;
    let lastProbeError: string | null = null;
    for (const candidate of [primaryUrl, ...fallbacks]) {
      const probe = await this.#probeUrl(candidate);
      if (probe.reachable && probe.descriptor) {
        resolvedUrl = candidate;
        descriptor = probe.descriptor;
        break;
      }
      lastProbeError = probe.error;
    }
    if (!descriptor) {
      throw new Error(lastProbeError || `Cannot reach SapBot server at ${primaryUrl}`);
    }
    if (descriptor.paused) {
      throw new Error("Remote Bridge access is currently paused on this host.");
    }

    const endpoint = descriptor.authConfigured ? "/api/auth/login" : "/api/auth/setup";
    const deviceName = input.deviceName?.trim() || `${os.hostname()} (Desktop)`;
    const pairingToken = !descriptor.authConfigured ? input.pairingToken?.trim() : undefined;
    const authRes = await fetchJsonWithTimeout(`${resolvedUrl}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        username: input.username.trim(),
        password: input.password,
        deviceName,
        platform: process.platform,
        ...(pairingToken ? { pairingToken } : {}),
      }),
    });

    if (!authRes.ok) {
      throw new Error(extractHttpError(authRes.status, authRes.data, authRes.text));
    }

    const payload = (authRes.data ?? {}) as {
      token?: string | null;
      pendingApproval?: boolean;
      device?: { id?: string };
      descriptor?: EnvironmentDescriptor;
    };
    const finalDescriptor = payload.descriptor ?? descriptor;
    const pendingApproval = Boolean(payload.pendingApproval || authRes.status === 202 || !payload.token);

    const existing =
      (input.id ? this.#getStoredProfile(input.id) : null) ??
      this.#state.profiles.find(
        (p) =>
          (finalDescriptor.environmentId && p.environmentId === finalDescriptor.environmentId) ||
          p.url === resolvedUrl,
      ) ??
      null;

    const pinFields =
      input.adminPin !== undefined
        ? encryptSecret(input.adminPin)
        : existing
          ? { enc: existing.adminPinEnc, plain: existing.adminPinPlain }
          : {};

    const tokenFields =
      payload.token && typeof payload.token === "string"
        ? encryptSecret(payload.token)
        : existing
          ? { enc: existing.tokenEnc, plain: existing.tokenPlain }
          : {};

    const stored: StoredServerProfile = {
      id: existing?.id ?? input.id?.trim() ?? `srv_${randomUUID().slice(0, 8)}`,
      name: input.name?.trim() || existing?.name || finalDescriptor.name || "Remote VPS",
      url: resolvedUrl,
      fallbackUrls: dedupeFallbacks(resolvedUrl, [primaryUrl, ...fallbacks]),
      environmentId: finalDescriptor.environmentId,
      username: input.username.trim(),
      deviceId: payload.device?.id ?? existing?.deviceId,
      routeMode: input.routeMode ?? existing?.routeMode ?? "auto",
      hasAdminPin: Boolean(pinFields.enc || pinFields.plain),
      lastConnectedAt: pendingApproval ? (existing?.lastConnectedAt ?? null) : new Date().toISOString(),
      ...(tokenFields.enc ? { tokenEnc: tokenFields.enc } : {}),
      ...(tokenFields.plain ? { tokenPlain: tokenFields.plain } : {}),
      ...(pinFields.enc ? { adminPinEnc: pinFields.enc } : {}),
      ...(pinFields.plain ? { adminPinPlain: pinFields.plain } : {}),
    };

    this.#upsertStoredProfile(stored);

    if (!pendingApproval && input.activate !== false) {
      await this.activateServer(stored.id);
    }

    return {
      profile: toPublicProfile(stored),
      pendingApproval,
    };
  }

  async connectWithToken(input: {
    id?: string;
    name?: string;
    urlOrPairingUrl: string;
    token?: string;
    fallbackUrls?: string[];
    routeMode?: "auto" | "pinned";
    adminPin?: string;
    activate?: boolean;
  }): Promise<{ profile: DesktopServerProfile }> {
    const rawTarget = input.urlOrPairingUrl.trim();
    const parsedPair = rawTarget.toLowerCase().startsWith("sapbot://") ? parsePairingUrl(rawTarget) : null;
    if (rawTarget.toLowerCase().startsWith("sapbot://") && !parsedPair) {
      throw new Error("Invalid sapbot://pair link.");
    }

    const primaryUrl = parsedPair ? normalizeBaseUrl(parsedPair.url) : normalizeBaseUrl(rawTarget);
    const token = (parsedPair?.token ?? input.token ?? "").trim();
    if (!token) {
      throw new Error("Bearer pairing token is required.");
    }
    const fallbacks = dedupeFallbacks(primaryUrl, input.fallbackUrls);

    let resolvedUrl = primaryUrl;
    let descriptor: EnvironmentDescriptor | null = null;
    let probeErr: string | null = null;
    for (const candidate of [primaryUrl, ...fallbacks]) {
      const probe = await this.#probeUrl(candidate, parsedPair?.environmentId);
      if (probe.reachable) {
        resolvedUrl = candidate;
        descriptor = probe.descriptor;
        break;
      }
      probeErr = probe.error;
    }
    if (!descriptor) {
      throw new Error(probeErr || `Cannot reach SapBot server at ${primaryUrl}`);
    }
    if (descriptor.paused) {
      throw new Error("Remote Bridge access is currently paused on this host.");
    }

    const infoRes = await fetchJsonWithTimeout(`${resolvedUrl}/api/info`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });
    if (!infoRes.ok) {
      throw new Error(extractHttpError(infoRes.status, infoRes.data, infoRes.text));
    }

    const infoData = (infoRes.data ?? {}) as { currentDeviceId?: string | null; environmentId?: string };
    if (
      parsedPair?.environmentId &&
      infoData.environmentId &&
      infoData.environmentId !== parsedPair.environmentId
    ) {
      throw new Error(
        `Environment mismatch (expected ${parsedPair.environmentId}, got ${infoData.environmentId})`,
      );
    }
    const existing =
      (input.id ? this.#getStoredProfile(input.id) : null) ??
      this.#state.profiles.find(
        (p) =>
          (descriptor.environmentId && p.environmentId === descriptor.environmentId) || p.url === resolvedUrl,
      ) ??
      null;

    const tokenFields = encryptSecret(token);
    const pinFields =
      input.adminPin !== undefined
        ? encryptSecret(input.adminPin)
        : existing
          ? { enc: existing.adminPinEnc, plain: existing.adminPinPlain }
          : {};

    const stored: StoredServerProfile = {
      id: existing?.id ?? input.id?.trim() ?? `srv_${randomUUID().slice(0, 8)}`,
      name: input.name?.trim() || parsedPair?.name || existing?.name || descriptor.name || "Remote Server",
      url: resolvedUrl,
      fallbackUrls: dedupeFallbacks(resolvedUrl, [primaryUrl, ...fallbacks]),
      environmentId: descriptor.environmentId,
      username: existing?.username,
      deviceId: infoData.currentDeviceId ?? existing?.deviceId,
      routeMode: input.routeMode ?? existing?.routeMode ?? "auto",
      hasAdminPin: Boolean(pinFields.enc || pinFields.plain),
      lastConnectedAt: new Date().toISOString(),
      ...(tokenFields.enc ? { tokenEnc: tokenFields.enc } : {}),
      ...(tokenFields.plain ? { tokenPlain: tokenFields.plain } : {}),
      ...(pinFields.enc ? { adminPinEnc: pinFields.enc } : {}),
      ...(pinFields.plain ? { adminPinPlain: pinFields.plain } : {}),
    };

    this.#upsertStoredProfile(stored);

    if (input.activate !== false) {
      await this.activateServer(stored.id);
    }

    return { profile: toPublicProfile(stored) };
  }

  #upsertStoredProfile(profile: StoredServerProfile): void {
    const idx = this.#state.profiles.findIndex((p) => p.id === profile.id);
    if (idx >= 0) {
      this.#state.profiles[idx] = profile;
    } else {
      this.#state.profiles.push(profile);
    }
    this.#saveState();
  }

  updateProfile(input: {
    id: string;
    name?: string;
    url?: string;
    fallbackUrls?: string[];
    routeMode?: "auto" | "pinned";
    adminPin?: string;
  }): DesktopServerProfile {
    const existing = this.#getStoredProfile(input.id);
    if (!existing) {
      throw new Error("Server profile not found.");
    }
    const nextUrl = input.url !== undefined ? normalizeBaseUrl(input.url) : existing.url;
    const nextFallbacks =
      input.fallbackUrls !== undefined
        ? dedupeFallbacks(nextUrl, input.fallbackUrls)
        : dedupeFallbacks(nextUrl, existing.fallbackUrls);

    existing.name = input.name?.trim() || existing.name;
    existing.url = nextUrl;
    existing.fallbackUrls = nextFallbacks;
    if (input.routeMode) {
      existing.routeMode = input.routeMode;
    }
    if (input.adminPin !== undefined) {
      const trimmedPin = input.adminPin.trim();
      if (!trimmedPin) {
        delete existing.adminPinEnc;
        delete existing.adminPinPlain;
        existing.hasAdminPin = false;
      } else {
        const pinFields = encryptSecret(trimmedPin);
        existing.adminPinEnc = pinFields.enc;
        existing.adminPinPlain = pinFields.plain;
        existing.hasAdminPin = true;
      }
    }
    this.#saveState();
    if (this.#state.activeServerId === existing.id) {
      this.#activeUrl = existing.url;
      this.#emitState();
    }
    return toPublicProfile(existing);
  }

  async removeProfile(profileId: string): Promise<{ removed: boolean; activeServerId: string }> {
    const target = this.#getStoredProfile(profileId);
    if (target) {
      const token = decryptSecret(target.tokenEnc, target.tokenPlain);
      const logoutBaseUrl =
        this.#state.activeServerId === target.id && this.#activeUrl ? this.#activeUrl : target.url;
      if (token && logoutBaseUrl) {
        try {
          const safeLogoutUrl = assertAllowedRemoteEndpoint(logoutBaseUrl);
          await fetchJsonWithTimeout(
            `${safeLogoutUrl}/api/auth/logout`,
            {
              method: "POST",
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/json",
              },
            },
            3_500,
          );
        } catch {
          // Best-effort remote session cleanup; skip when endpoint is unsafe or unreachable.
        }
      }
    }
    const before = this.#state.profiles.length;
    this.#state.profiles = this.#state.profiles.filter((p) => p.id !== profileId);
    this.#sessionAdminPins.delete(profileId);
    const removed = this.#state.profiles.length !== before;
    if (this.#state.activeServerId === profileId) {
      await this.activateServer("local");
    } else if (removed) {
      this.#saveState();
    }
    return { removed, activeServerId: this.#state.activeServerId };
  }

  async activateServer(serverId: string): Promise<RemoteConnectionState> {
    const seq = ++this.#connectSeq;
    this.#stopSocket();
    this.#reconnectAttempt = 0;
    this.#macNodeReconnectAttempt = 0;
    this.#remoteAgentSummaries.clear();
    this.#remotePendingInteractionIds.clear();
    this.#remoteEstopStatus = {
      engaged: false,
      engagedAt: null,
      engagedBy: null,
      reason: null,
      filePath: null,
    };
    this.#remotePersonalSettings = null;
    this.#remotePersonalSettingsKey = null;
    this.#sessionAdminPins.clear();

    if (serverId === "local") {
      this.#state.activeServerId = "local";
      this.#connectionStatus = "local";
      this.#activeUrl = null;
      this.#lastError = null;
      this.#descriptor = null;
      this.#saveState();
      this.#setRemotePersonalSettings(null, { forceEmit: true });
      const state = this.getConnectionState();
      this.#emitState();
      return state;
    }

    const profile = this.#getStoredProfile(serverId);
    if (!profile) {
      throw new Error(`Unknown server profile: ${serverId}`);
    }
    const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
    if (!token) {
      throw new Error("Server session has no saved token. Please sign in first.");
    }

    this.#state.activeServerId = profile.id;
    this.#connectionStatus = "connecting";
    this.#activeUrl = profile.url;
    this.#lastError = null;
    this.#saveState();
    this.#emitState();

    const route = await this.#resolveWorkingRoute(profile);
    if (seq !== this.#connectSeq) {
      return this.getConnectionState();
    }
    if (!route.descriptor) {
      this.#connectionStatus = "error";
      this.#lastError = route.error ?? "Failed to reach server";
      this.#emitState();
      this.#scheduleReconnect(seq);
      return this.getConnectionState();
    }

    this.#activeUrl = route.url;
    this.#descriptor = route.descriptor;
    profile.lastConnectedAt = new Date().toISOString();
    if (route.descriptor.environmentId) {
      profile.environmentId = route.descriptor.environmentId;
    }
    this.#saveState();

    try {
      await this.#connectSocket(seq, profile, route.url, token);
    } catch (err) {
      if (seq !== this.#connectSeq) return this.getConnectionState();
      this.#connectionStatus = "error";
      this.#lastError = err instanceof Error ? err.message : "WebSocket connection failed";
      this.#emitState();
      if (
        !this.#lastError.toLowerCase().includes("unauthorized") &&
        !this.#lastError.toLowerCase().includes("revoked")
      ) {
        this.#scheduleReconnect(seq);
      }
    }

    return this.getConnectionState();
  }

  async #refreshRemoteAgentStatuses(seq: number, baseUrl: string, token: string): Promise<void> {
    try {
      const res = await fetchJsonWithTimeout(
        `${baseUrl}/api/agents`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
        },
        8_000,
      );
      if (seq !== this.#connectSeq || !res.ok || !res.data || typeof res.data !== "object") {
        return;
      }
      const list = (res.data as { agents?: Agent[] }).agents;
      if (!Array.isArray(list)) return;
      this.#remoteAgentSummaries.clear();
      for (const agent of list) {
        if (agent && typeof agent.id === "string" && typeof agent.status === "string") {
          this.#remoteAgentSummaries.set(agent.id, {
            id: agent.id,
            name: typeof agent.name === "string" && agent.name.trim() ? agent.name : agent.id,
            status: agent.status,
          });
        }
      }
      this.#emitState();
    } catch {
      // Non-fatal: WS agent events will still update status
    }
  }

  async #refreshRemoteRuntimeStatus(seq: number, baseUrl: string, token: string): Promise<void> {
    try {
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      };
      const [estopRes, interactionsRes] = await Promise.all([
        fetchJsonWithTimeout(`${baseUrl}/api/estop`, { method: "GET", headers }, 8_000).catch(() => null),
        fetchJsonWithTimeout(`${baseUrl}/api/interactions`, { method: "GET", headers }, 8_000).catch(
          () => null,
        ),
      ]);
      if (seq !== this.#connectSeq) return;
      if (estopRes?.ok && estopRes.data && typeof estopRes.data === "object") {
        const status = estopRes.data as EstopStatus;
        if (typeof status.engaged === "boolean") {
          this.#remoteEstopStatus = status;
          this.#emitStream({ type: "estop.updated", status });
        }
      }
      if (interactionsRes?.ok && interactionsRes.data && typeof interactionsRes.data === "object") {
        const list = (interactionsRes.data as { interactions?: Array<{ id?: string; status?: string }> })
          .interactions;
        if (Array.isArray(list)) {
          this.#remotePendingInteractionIds.clear();
          for (const item of list) {
            if (item && typeof item.id === "string" && (!item.status || item.status === "pending")) {
              this.#remotePendingInteractionIds.add(item.id);
            }
          }
        }
      }
      this.#emitState();
    } catch {
      // Non-fatal: WS events will keep state updated
    }
  }

  async #refreshRemotePersonalSettings(seq: number, baseUrl: string, token: string): Promise<void> {
    try {
      const res = await fetchJsonWithTimeout(
        `${baseUrl}/api/settings/personal`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
        },
        8_000,
      );
      if (seq !== this.#connectSeq || !res.ok || !res.data || typeof res.data !== "object") {
        return;
      }
      const settings = (res.data as { settings?: PersonalSettings }).settings;
      if (!settings || typeof settings !== "object") return;
      this.#setRemotePersonalSettings(settings);
    } catch {
      // Non-fatal: renderer getPersonalSettings() will also sync when fetched
    }
  }

  async #connectSocket(
    seq: number,
    profile: StoredServerProfile,
    baseUrl: string,
    token: string,
  ): Promise<void> {
    const ticketRes = await fetchJsonWithTimeout(
      `${baseUrl}/api/auth/ws-ticket`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      },
      10_000,
    );
    if (seq !== this.#connectSeq) return;
    if (!ticketRes.ok) {
      const msg = extractHttpError(ticketRes.status, ticketRes.data, ticketRes.text);
      if (ticketRes.status === 401) {
        throw new Error(`Unauthorized: ${msg}`);
      }
      throw new Error(msg);
    }
    const ticket = (ticketRes.data as { ticket?: string })?.ticket;
    if (!ticket) {
      throw new Error("Server returned empty WebSocket ticket.");
    }

    const wsBase = baseUrl.replace(/^http/i, "ws");
    const ws = new WebSocket(`${wsBase}/ws?ticket=${encodeURIComponent(ticket)}`);
    this.#ws = ws;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const openTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error("WebSocket connection timed out."));
        }
      }, 10_000);

      ws.onopen = () => {
        clearTimeout(openTimeout);
        if (seq !== this.#connectSeq) {
          ws.close();
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }
        this.#reconnectAttempt = 0;
        this.#connectionStatus = "connected";
        this.#lastError = null;
        this.#emitState();
        this.#syncMacNodeConnection();
        void this.#refreshRemoteAgentStatuses(seq, baseUrl, token);
        void this.#refreshRemoteRuntimeStatus(seq, baseUrl, token);
        void this.#refreshRemotePersonalSettings(seq, baseUrl, token);

        this.#wsHeartbeat = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send("ping");
              this.#armWsPongWatchdog(ws);
            } catch {
              // Ignore
            }
          }
        }, 25_000);

        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const acceptSequence = createStreamCursor();
      ws.onmessage = (event) => {
        if (seq !== this.#connectSeq) return;
        this.#clearWsPongTimer();
        const text = decodeWsTextData(event.data);
        if (!text || text === "pong") return;
        try {
          const parsed = JSON.parse(text) as { type?: string; sequence?: unknown };
          if (!acceptSequence(parsed?.sequence)) {
            ws.close(1013, "Resync required");
            return;
          }
          if (!parsed || typeof parsed !== "object" || parsed.type === "auth.ok") return;
          if (parsed.type === "agent.upserted") {
            const agent = (parsed as { agent?: Agent }).agent;
            if (agent?.id && agent?.status) {
              this.#remoteAgentSummaries.set(agent.id, {
                id: agent.id,
                name: typeof agent.name === "string" && agent.name.trim() ? agent.name : agent.id,
                status: agent.status,
              });
            }
          } else if (parsed.type === "agent.deleted") {
            const agentId = (parsed as { agentId?: string }).agentId;
            if (agentId) {
              this.#remoteAgentSummaries.delete(agentId);
            }
          } else if (parsed.type === "estop.updated") {
            const status = (parsed as { status?: EstopStatus }).status;
            if (status && typeof status.engaged === "boolean") {
              this.#remoteEstopStatus = status;
            }
          } else if (parsed.type === "interaction.requested") {
            const interaction = (parsed as { interaction?: { id?: string } }).interaction;
            if (interaction?.id) {
              this.#remotePendingInteractionIds.add(interaction.id);
            }
          } else if (parsed.type === "interaction.resolved") {
            const interactionId = (parsed as { interactionId?: string }).interactionId;
            if (interactionId) {
              this.#remotePendingInteractionIds.delete(interactionId);
            }
          } else if (parsed.type === "macNode.status.updated") {
            this.#emitMacNodeState();
          }
          this.#emitStream(parsed as WsServerEvent);
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onerror = () => {
        clearTimeout(openTimeout);
        if (!settled) {
          settled = true;
          reject(new Error(`Unable to connect WebSocket to ${profile.name}`));
        }
      };

      ws.onclose = (closeEvent) => {
        clearTimeout(openTimeout);
        this.#clearWsPongTimer();
        this.#stopMacNodeSocket();
        this.#emitMacNodeState();
        if (this.#wsHeartbeat) {
          clearInterval(this.#wsHeartbeat);
          this.#wsHeartbeat = null;
        }
        if (this.#ws === ws) {
          this.#ws = null;
        }
        if (!settled) {
          settled = true;
          reject(new Error(closeEvent.reason || `WebSocket closed (${closeEvent.code})`));
          return;
        }
        if (seq !== this.#connectSeq || this.#state.activeServerId === "local") {
          return;
        }
        if (closeEvent.code === 4001) {
          this.#connectionStatus = "error";
          this.#lastError = closeEvent.reason || "Device access revoked or unauthorized.";
          this.#emitState();
          return;
        }
        if (closeEvent.code === 4002 || closeEvent.reason?.toLowerCase().includes("paused")) {
          this.#connectionStatus = "reconnecting";
          this.#lastError = closeEvent.reason || "Remote Bridge access is currently paused on this host.";
          this.#emitState();
          this.#scheduleReconnect(seq);
          return;
        }
        this.#connectionStatus = "reconnecting";
        this.#lastError = closeEvent.reason || null;
        this.#emitState();
        this.#scheduleReconnect(seq);
      };
    });
  }

  // ---- Hybrid Mac Node (`Off` / `Scoped` / `Full Access`) ----

  getMacNodeConfig(): MacNodeConfig {
    return (
      this.#state.macNodeConfig ?? {
        ...DEFAULT_MAC_NODE_CONFIG,
        scopedFolders: [this.#defaultWorkspaceRoot],
      }
    );
  }

  getMacNodeStatus(): { config: MacNodeConfig; status: MacNodeStatus } {
    const config = this.getMacNodeConfig();
    const isConnected = Boolean(
      this.#macNodeWs &&
        this.#macNodeWs.readyState === WebSocket.OPEN &&
        config.enabled &&
        config.mode !== "off",
    );
    const hostName = this.#localOrchestrator?.getServerSettings().computerName || os.hostname() || "MacBook";
    const status: MacNodeStatus = {
      connected: isConnected,
      mode: config.enabled ? config.mode : "off",
      hostName: isConnected ? hostName : null,
      platform: isConnected ? process.platform : null,
      arch: isConnected ? process.arch : null,
      connectedAt: isConnected ? this.#macNodeConnectedAt : null,
      lastHeartbeatAt: isConnected ? this.#macNodeLastHeartbeatAt : null,
      scopedFolders: [...config.scopedFolders],
      excludedFolders: [...config.excludedFolders],
      externalPolicy: config.externalPolicy,
      allowComputerUse: config.allowComputerUse,
      allowAppleAutomation: config.allowAppleAutomation,
      allowRemoteDesktopRelay: config.allowRemoteDesktopRelay,
      recentAudit: this.#macNodeWorker ? this.#macNodeWorker.getAuditLog() : [],
    };
    return { config, status };
  }

  updateMacNodeConfig(rawPatch: MacNodeConfigPatch): { config: MacNodeConfig; status: MacNodeStatus } {
    const patch = MacNodeConfigPatchSchema.parse(rawPatch);
    const current = this.getMacNodeConfig();
    const nextMode = patch.mode ?? current.mode;
    const nextEnabled =
      patch.enabled !== undefined
        ? patch.enabled && nextMode !== "off"
        : patch.mode !== undefined
          ? patch.mode !== "off"
          : current.enabled;
    const updated: MacNodeConfig = MacNodeConfigSchema.parse({
      ...current,
      ...patch,
      mode: nextEnabled ? (nextMode === "off" ? "scoped" : nextMode) : "off",
      enabled: nextEnabled,
    });
    this.#state.macNodeConfig = updated;
    this.#saveState();
    this.#syncMacNodeConnection();
    const state = this.getMacNodeStatus();
    this.#emitMacNodeState();
    return state;
  }

  triggerMacNodeKillSwitch(reason = "Kill-switch triggered on Mac"): {
    config: MacNodeConfig;
    status: MacNodeStatus;
  } {
    const current = this.getMacNodeConfig();
    this.#state.macNodeConfig = {
      ...current,
      enabled: false,
      mode: "off",
    };
    this.#saveState();
    this.#stopMacNodeSocket();

    const profile = this.#getActiveStoredProfile();
    if (profile) {
      void this.#requestOnProfile(profile, {
        method: "POST",
        path: "/api/mac-node/kill-switch",
        body: { reason },
        timeoutMs: 6_000,
      }).catch(() => {
        // Non-fatal if remote is offline
      });
    }

    const state = this.getMacNodeStatus();
    this.#emitMacNodeState();
    return state;
  }

  clearMacNodeAudit(): { config: MacNodeConfig; status: MacNodeStatus } {
    this.#macNodeWorker?.clearAuditLog();
    const profile = this.#getActiveStoredProfile();
    if (profile) {
      void this.#requestOnProfile(profile, {
        method: "DELETE",
        path: "/api/mac-node/audit",
        timeoutMs: 6_000,
      }).catch(() => {
        // Non-fatal
      });
    }
    const state = this.getMacNodeStatus();
    this.#emitMacNodeState();
    return state;
  }

  #buildMacNodeRegistrationPayload(): Record<string, unknown> {
    const config = this.getMacNodeConfig();
    const hostName = this.#localOrchestrator?.getServerSettings().computerName || os.hostname() || "MacBook";
    return {
      type: "macNode.register",
      mode: config.enabled ? config.mode : "off",
      hostName,
      platform: process.platform,
      arch: process.arch,
      scopedFolders: config.scopedFolders,
      excludedFolders: config.excludedFolders,
      externalPolicy: config.externalPolicy,
      allowComputerUse: config.allowComputerUse,
      allowAppleAutomation: config.allowAppleAutomation,
      allowRemoteDesktopRelay: config.allowRemoteDesktopRelay,
    };
  }

  #syncMacNodeConnection(): void {
    const config = this.getMacNodeConfig();
    const profile = this.#getActiveStoredProfile();
    const shouldConnect = Boolean(
      this.#macNodeWorker &&
        profile &&
        this.#connectionStatus === "connected" &&
        config.enabled &&
        config.mode !== "off",
    );

    if (!shouldConnect) {
      this.#macNodeReconnectAttempt = 0;
      this.#stopMacNodeSocket();
      this.#emitMacNodeState();
      return;
    }

    if (this.#macNodeWs && this.#macNodeWs.readyState === WebSocket.OPEN) {
      try {
        this.#macNodeWs.send(
          JSON.stringify({
            ...this.#buildMacNodeRegistrationPayload(),
            type: "macNode.config.updated",
          }),
        );
      } catch {
        // Ignore
      }
      this.#emitMacNodeState();
      return;
    }

    if (this.#macNodeWs && this.#macNodeWs.readyState === WebSocket.CONNECTING) {
      return;
    }

    void this.#connectMacNodeSocket();
  }

  #scheduleMacNodeReconnect(): void {
    const curCfg = this.getMacNodeConfig();
    if (
      !curCfg.enabled ||
      curCfg.mode === "off" ||
      !this.#macNodeWorker ||
      this.#connectionStatus !== "connected" ||
      this.#state.activeServerId === "local"
    ) {
      return;
    }
    if (this.#macNodeReconnectTimer) return;
    const delayMs = reconnectDelayMs(this.#macNodeReconnectAttempt++, 2_000, 30_000);
    this.#macNodeReconnectTimer = setTimeout(() => {
      this.#macNodeReconnectTimer = null;
      this.#syncMacNodeConnection();
    }, delayMs);
  }

  async #connectMacNodeSocket(): Promise<void> {
    const seq = ++this.#macNodeConnectSeq;
    const profile = this.#getActiveStoredProfile();
    const config = this.getMacNodeConfig();
    if (!profile || !this.#macNodeWorker || !config.enabled || config.mode === "off") {
      return;
    }
    const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
    if (!token) return;
    let baseUrl: string;
    try {
      baseUrl = assertAllowedRemoteEndpoint(this.#activeUrl ?? profile.url);
    } catch {
      return;
    }

    try {
      const ticketRes = await fetchJsonWithTimeout(
        `${baseUrl}/api/auth/ws-ticket`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
        },
        10_000,
      );
      if (seq !== this.#macNodeConnectSeq) return;
      const latestProfile = this.#getActiveStoredProfile();
      const latestConfig = this.getMacNodeConfig();
      if (
        !latestProfile ||
        latestProfile.id !== profile.id ||
        !this.#macNodeWorker ||
        this.#connectionStatus !== "connected" ||
        !latestConfig.enabled ||
        latestConfig.mode === "off"
      ) {
        return;
      }
      if (!ticketRes.ok) {
        if (ticketRes.status !== 401 && ticketRes.status !== 403) {
          this.#scheduleMacNodeReconnect();
        }
        return;
      }
      const ticket = (ticketRes.data as { ticket?: string })?.ticket;
      if (!ticket) {
        this.#scheduleMacNodeReconnect();
        return;
      }

      this.#stopMacNodeSocket(false);
      const wsBase = baseUrl.replace(/^http/i, "ws");
      const ws = new WebSocket(`${wsBase}/ws/mac-node?ticket=${encodeURIComponent(ticket)}`);
      this.#macNodeWs = ws;

      ws.onopen = () => {
        const curConfig = this.getMacNodeConfig();
        if (
          this.#macNodeWs !== ws ||
          seq !== this.#macNodeConnectSeq ||
          !curConfig.enabled ||
          curConfig.mode === "off"
        ) {
          ws.close();
          return;
        }
        const now = new Date().toISOString();
        this.#macNodeConnectedAt = now;
        this.#macNodeLastHeartbeatAt = now;
        try {
          ws.send(JSON.stringify(this.#buildMacNodeRegistrationPayload()));
        } catch {
          // Ignore
        }
        this.#emitMacNodeState();

        this.#macNodeHeartbeat = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send("ping");
              this.#armMacNodePongWatchdog(ws);
            } catch {
              // Ignore
            }
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (this.#macNodeWs !== ws) return;
        // A rejected handshake can still fire onopen. Only reset after the server responds.
        this.#macNodeReconnectAttempt = 0;
        this.#clearMacNodePongTimer();
        const text = decodeWsTextData(event.data);
        this.#macNodeLastHeartbeatAt = new Date().toISOString();
        if (!text || text === "pong") return;
        try {
          const msg = JSON.parse(text) as Record<string, unknown>;
          if (!msg || typeof msg !== "object" || msg.type === "auth.ok") return;
          if (msg.type === "macNode.killSwitch") {
            const cur = this.getMacNodeConfig();
            this.#state.macNodeConfig = {
              ...cur,
              enabled: false,
              mode: "off",
            };
            this.#saveState();
            this.#stopMacNodeSocket();
            this.#emitMacNodeState();
            return;
          }
          if (msg.type === "macNode.rpc.request" && this.#macNodeWorker) {
            const rpcReq = msg as unknown as MacNodeRpcRequest;
            void this.#macNodeWorker.handleRpcRequest(rpcReq).then((rpcRes) => {
              if (ws.readyState === WebSocket.OPEN) {
                try {
                  ws.send(JSON.stringify(rpcRes));
                } catch {
                  // Ignore
                }
              }
            });
          }
        } catch {
          // Ignore malformed packet
        }
      };

      ws.onclose = (event) => {
        if (this.#macNodeWs !== ws) return;
        this.#stopMacNodeSocket();
        this.#emitMacNodeState();
        if (event.code === 4001 || event.code === 4003) return;
        this.#scheduleMacNodeReconnect();
      };

      ws.onerror = () => {
        // Handled by onclose
      };
    } catch {
      if (seq === this.#macNodeConnectSeq) {
        this.#scheduleMacNodeReconnect();
      }
    }
  }

  #scheduleReconnect(seq: number): void {
    if (seq !== this.#connectSeq || this.#state.activeServerId === "local") return;
    if (this.#wsReconnectTimer) return;
    const delayMs = reconnectDelayMs(this.#reconnectAttempt++, 1_000, 20_000);
    this.#wsReconnectTimer = setTimeout(() => {
      this.#wsReconnectTimer = null;
      if (seq !== this.#connectSeq || this.#state.activeServerId === "local") return;
      const profile = this.#getActiveStoredProfile();
      if (!profile) return;
      const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
      if (!token) return;
      void (async () => {
        const route = await this.#resolveWorkingRoute(profile);
        if (seq !== this.#connectSeq) return;
        if (!route.descriptor) {
          this.#connectionStatus = "reconnecting";
          this.#lastError = route.error;
          this.#emitState();
          this.#scheduleReconnect(seq);
          return;
        }
        this.#activeUrl = route.url;
        this.#descriptor = route.descriptor;
        try {
          await this.#connectSocket(seq, profile, route.url, token);
        } catch (err) {
          if (seq !== this.#connectSeq) return;
          this.#connectionStatus = "reconnecting";
          this.#lastError = err instanceof Error ? err.message : "Reconnect failed";
          this.#emitState();
          if (
            !this.#lastError.toLowerCase().includes("unauthorized") &&
            !this.#lastError.toLowerCase().includes("revoked")
          ) {
            this.#scheduleReconnect(seq);
          } else {
            this.#connectionStatus = "error";
            this.#emitState();
          }
        }
      })();
    }, delayMs);
  }

  async #requestOnProfile(
    profile: StoredServerProfile,
    input: {
      method: string;
      path: string;
      body?: unknown;
      adminPin?: string;
      timeoutMs?: number;
    },
  ): Promise<unknown> {
    const rawPath = input.path.trim();
    const targetPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
    if (
      !targetPath ||
      targetPath.startsWith("//") ||
      targetPath.includes("\r") ||
      targetPath.includes("\n") ||
      targetPath.includes("\\")
    ) {
      throw new Error("Invalid remote API request path.");
    }
    const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
    if (!token) {
      throw new Error("No authentication token stored for this server.");
    }
    const storedPin = decryptSecret(profile.adminPinEnc, profile.adminPinPlain);
    const sessionPin = this.#sessionAdminPins.get(profile.id) ?? "";
    const isSiteProxyPath = targetPath.startsWith("/api/sites/");
    const explicitPin = input.adminPin?.trim() || "";
    const effectivePin = explicitPin || (isSiteProxyPath ? "" : sessionPin || storedPin || "");
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    if (effectivePin) {
      headers["X-SapBot-Admin-Pin"] = effectivePin;
    }

    let requestBody: BodyInit | undefined;
    if (input.body !== undefined) {
      if (Buffer.isBuffer(input.body) || input.body instanceof Uint8Array) {
        headers["Content-Type"] = "application/octet-stream";
        requestBody = input.body as BodyInit;
      } else {
        headers["Content-Type"] = "application/json";
        requestBody = JSON.stringify(input.body);
      }
    }

    const baseUrl = assertAllowedRemoteEndpoint(
      this.#state.activeServerId === profile.id && this.#activeUrl ? this.#activeUrl : profile.url,
    );

    const upperMethod = input.method.toUpperCase();
    const attempt = async (url: string) =>
      executeWithTransientGetRetry(upperMethod, () =>
        fetchJsonWithTimeout(
          `${url}${targetPath}`,
          {
            method: upperMethod,
            headers,
            ...(requestBody !== undefined ? { body: requestBody } : {}),
          },
          input.timeoutMs ?? 20_000,
        ),
      );

    let res: Awaited<ReturnType<typeof fetchJsonWithTimeout>>;
    try {
      res = await attempt(baseUrl);
    } catch (firstErr) {
      if (profile.routeMode === "auto" && profile.fallbackUrls.length > 0) {
        const route = await this.#resolveWorkingRoute(profile);
        if (route.descriptor && route.url !== baseUrl) {
          if (this.#state.activeServerId === profile.id) {
            this.#activeUrl = route.url;
            this.#emitState();
          }
          try {
            res = await attempt(route.url);
          } catch (retryErr) {
            throw formatRemoteNetworkError(retryErr);
          }
        } else {
          throw formatRemoteNetworkError(firstErr);
        }
      } else {
        throw formatRemoteNetworkError(firstErr);
      }
    }

    if (!res.ok) {
      const errMsg = extractHttpError(res.status, res.data, res.text);
      if (res.status === 403 && /admin pin/i.test(errMsg)) {
        this.#sessionAdminPins.delete(profile.id);
      }
      if (
        this.#state.activeServerId === profile.id &&
        (res.status === 401 || (res.status === 403 && /revoked/i.test(errMsg)))
      ) {
        this.#stopSocket();
        this.#connectionStatus = "error";
        this.#lastError = res.status === 401 ? `Unauthorized: ${errMsg}` : errMsg;
        this.#emitState();
      }
      throw new Error(errMsg);
    }
    if (explicitPin && !isSiteProxyPath) {
      this.#sessionAdminPins.set(profile.id, explicitPin);
    }
    if (res.data && typeof res.data === "object") {
      const payload = res.data as Record<string, unknown>;
      if (
        targetPath === "/api/settings/personal" &&
        (input.method.toUpperCase() === "GET" || input.method.toUpperCase() === "PATCH") &&
        payload.settings &&
        typeof payload.settings === "object"
      ) {
        if (this.#state.activeServerId === profile.id) {
          this.#setRemotePersonalSettings(payload.settings as PersonalSettings);
        }
      } else if (targetPath === "/api/bridge/rotate-token") {
        if (
          payload.authKind === "master" &&
          typeof payload.token === "string" &&
          payload.token.trim().length > 0
        ) {
          const tokenFields = encryptSecret(payload.token.trim());
          profile.tokenEnc = tokenFields.enc;
          profile.tokenPlain = tokenFields.plain;
          this.#saveState();
        }
        if (this.#state.activeServerId === profile.id) {
          void this.activateServer(profile.id).catch(() => {});
        }
      } else if (targetPath === "/api/bridge/pause" && typeof payload.paused === "boolean") {
        if (this.#state.activeServerId === profile.id) {
          if (this.#descriptor) {
            this.#descriptor = { ...this.#descriptor, paused: payload.paused };
            this.#emitState();
          }
          if (!payload.paused && this.#connectionStatus !== "connected") {
            void this.activateServer(profile.id).catch(() => {});
          }
        }
      }
    }
    return res.data;
  }

  async httpRequest(input: {
    method: string;
    path: string;
    body?: unknown;
    adminPin?: string;
    timeoutMs?: number;
  }): Promise<unknown> {
    const profile = this.#getActiveStoredProfile();
    if (!profile) {
      throw new Error("Cannot send remote HTTP request while Local Mac is active.");
    }
    return this.#requestOnProfile(profile, input);
  }

  async setVpsAdminPin(input: {
    profileId: string;
    pin: string;
    currentPin?: string;
    ownerPassword?: string;
  }): Promise<{ configured: boolean }> {
    const profile = this.#getStoredProfile(input.profileId);
    if (!profile) {
      throw new Error("Server profile not found.");
    }
    const storedPin = decryptSecret(profile.adminPinEnc, profile.adminPinPlain);
    const ownerPassword = input.ownerPassword?.trim() || undefined;
    const currentPin = input.currentPin?.trim() || (ownerPassword ? undefined : storedPin) || undefined;
    const res = (await this.#requestOnProfile(profile, {
      method: "POST",
      path: "/api/admin/pin",
      body: {
        pin: input.pin.trim(),
        ...(currentPin ? { currentPin } : {}),
        ...(ownerPassword ? { ownerPassword } : {}),
      },
      adminPin: currentPin,
    })) as { configured: boolean };

    const pinFields = encryptSecret(input.pin.trim());
    profile.adminPinEnc = pinFields.enc;
    profile.adminPinPlain = pinFields.plain;
    profile.hasAdminPin = true;
    this.#sessionAdminPins.set(profile.id, input.pin.trim());
    this.#saveState();
    if (this.#state.activeServerId === profile.id) {
      this.#emitState();
    }
    return res;
  }

  async clearVpsAdminPin(input: {
    profileId: string;
    currentPin?: string;
  }): Promise<{ configured: boolean }> {
    const profile = this.#getStoredProfile(input.profileId);
    if (!profile) {
      throw new Error("Server profile not found.");
    }
    const storedPin = decryptSecret(profile.adminPinEnc, profile.adminPinPlain);
    const effectivePin = input.currentPin?.trim() || storedPin || undefined;
    const res = (await this.#requestOnProfile(profile, {
      method: "DELETE",
      path: "/api/admin/pin",
      adminPin: effectivePin,
    })) as { configured: boolean };
    delete profile.adminPinEnc;
    delete profile.adminPinPlain;
    profile.hasAdminPin = false;
    this.#sessionAdminPins.delete(profile.id);
    this.#saveState();
    if (this.#state.activeServerId === profile.id) {
      this.#emitState();
    }
    return res;
  }

  async fetchRemoteMedia(
    remotePath: string,
    requestHeaders?: Headers,
    forDownload = false,
    method: "GET" | "HEAD" = "GET",
  ): Promise<Response> {
    const profile = this.#getActiveStoredProfile();
    if (!profile) {
      return new Response("Remote server is not active", {
        status: 404,
        headers: MEDIA_PROTOCOL_CORS_HEADERS,
      });
    }
    const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
    if (!token) {
      return new Response("Unauthorized remote media request", {
        status: 401,
        headers: MEDIA_PROTOCOL_CORS_HEADERS,
      });
    }
    let baseUrl: string;
    try {
      baseUrl = assertAllowedRemoteEndpoint(this.#activeUrl ?? profile.url);
    } catch (err) {
      return new Response(err instanceof Error ? err.message : "Unsafe remote endpoint", {
        status: 400,
        headers: MEDIA_PROTOCOL_CORS_HEADERS,
      });
    }
    const upstreamHeaders: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    const rangeHeader = requestHeaders?.get("range");
    if (rangeHeader) {
      upstreamHeaders.Range = rangeHeader;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const downloadParam = forDownload ? "&download=1" : "";
      const upstream = await fetch(
        `${baseUrl}/api/media?path=${encodeURIComponent(remotePath)}${downloadParam}`,
        {
          method,
          headers: upstreamHeaders,
          signal: controller.signal,
        },
      );
      const headers = buildRemoteMediaResponseHeaders(upstream.headers, remotePath);
      return new Response(method === "HEAD" ? null : upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers,
      });
    } catch {
      return new Response("Failed to fetch remote media", {
        status: 502,
        headers: MEDIA_PROTOCOL_CORS_HEADERS,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchFullBackupZip(input?: {
    profileId?: string;
    adminPin?: string;
    passphrase?: string;
  }): Promise<Buffer> {
    const profileId = input?.profileId?.trim() || this.#state.activeServerId;
    if (!profileId || profileId === "local") {
      throw new Error("Select a Remote VPS profile to pull backup from.");
    }
    const profile = this.#getStoredProfile(profileId);
    if (!profile) {
      throw new Error("Target VPS profile not found.");
    }
    const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
    if (!token) {
      throw new Error("Target VPS profile has no active session token.");
    }
    const storedPin = decryptSecret(profile.adminPinEnc, profile.adminPinPlain);
    const effectivePin = input?.adminPin?.trim() || this.#sessionAdminPins.get(profile.id) || storedPin;

    const route = await this.#resolveWorkingRoute(profile);
    if (!route.descriptor) {
      const candidate = assertAllowedRemoteEndpoint(profile.url);
      throw new Error(route.error || `Cannot reach SapBot server at ${candidate}`);
    }
    const baseUrl = assertAllowedRemoteEndpoint(route.url);

    const cleanPassphrase = input?.passphrase?.trim() || randomBytes(24).toString("hex");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    try {
      const res = await fetch(`${baseUrl}/api/backup/full`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(effectivePin ? { "X-SapBot-Admin-Pin": effectivePin } : {}),
          "X-SapBot-Backup-Passphrase": cleanPassphrase,
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text();
        let data: unknown = text;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          // keep text
        }
        throw new Error(extractHttpError(res.status, data, text));
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
        throw new Error("Server returned an invalid backup archive.");
      }
      return buf;
    } finally {
      clearTimeout(timer);
    }
  }

  async uploadLocalAttachments(mainWindow: BrowserWindow | null): Promise<AttachmentRef[]> {
    const profile = this.#getActiveStoredProfile();
    if (!profile) {
      throw new Error("No active remote server selected.");
    }
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "Upload attachments to remote SapBot server",
      properties: ["openFile", "multiSelections"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (result.canceled || result.filePaths.length === 0) {
      return [];
    }

    const uploaded: AttachmentRef[] = [];
    for (const filePath of result.filePaths) {
      const st = await stat(filePath);
      if (!st.isFile()) continue;
      if (st.size > 8 * 1024 * 1024) {
        throw new Error(`Attachment "${path.basename(filePath)}" exceeds the 8 MB remote upload limit.`);
      }
      const buf = await readFile(filePath);
      const res = (await this.#requestOnProfile(profile, {
        method: "POST",
        path: "/api/attachments/stage",
        body: {
          fileName: path.basename(filePath),
          content: buf.toString("base64"),
          isText: false,
        },
        timeoutMs: 45_000,
      })) as { attachment?: AttachmentRef };

      if (res.attachment) {
        uploaded.push({
          ...res.attachment,
          mimeType: res.attachment.mimeType || guessMimeType(filePath),
        });
      }
    }
    return uploaded;
  }

  async exportBundleFile(
    mainWindow: BrowserWindow | null,
  ): Promise<{ ok: boolean; filePath: string | null }> {
    const profile = this.#getActiveStoredProfile();
    if (!profile) {
      throw new Error("No active remote server selected.");
    }
    const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
    if (!token) {
      throw new Error("No authentication token stored for this server.");
    }

    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    const dialogOpts: Electron.SaveDialogOptions = {
      title: "Export Remote SapBot Instance Bundle",
      defaultPath: `sapbot-remote-backup-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [
        { name: "SapBot ZIP Archive", extensions: ["zip"] },
        { name: "SapBot JSON Bundle", extensions: ["json"] },
      ],
    };
    const result = win
      ? await dialog.showSaveDialog(win, dialogOpts)
      : await dialog.showSaveDialog(dialogOpts);
    if (result.canceled || !result.filePath) {
      return { ok: false, filePath: null };
    }

    const isJson = result.filePath.toLowerCase().endsWith(".json");
    if (isJson) {
      const data = (await this.#requestOnProfile(profile, {
        method: "GET",
        path: "/api/bundle/export?format=json",
        timeoutMs: 60_000,
      })) as { bundle?: unknown };
      await writeFile(result.filePath, JSON.stringify(data.bundle ?? data, null, 2), "utf8");
    } else {
      const route = await this.#resolveWorkingRoute(profile);
      if (!route.descriptor) {
        const candidate = assertAllowedRemoteEndpoint(this.#activeUrl ?? profile.url);
        throw new Error(route.error || `Cannot reach SapBot server at ${candidate}`);
      }
      const baseUrl = assertAllowedRemoteEndpoint(route.url);
      this.#activeUrl = baseUrl;
      const storedPin = decryptSecret(profile.adminPinEnc, profile.adminPinPlain);
      const effectivePin = this.#sessionAdminPins.get(profile.id) || storedPin;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      if (effectivePin) {
        headers["X-SapBot-Admin-Pin"] = effectivePin;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90_000);
      try {
        const res = await fetch(`${baseUrl}/api/bundle/export?format=zip`, {
          method: "GET",
          headers,
          signal: controller.signal,
        });
        if (!res.ok) {
          const text = await res.text();
          let data: unknown = text;
          try {
            data = text ? JSON.parse(text) : null;
          } catch {
            // preserve text fallback
          }
          throw new Error(extractHttpError(res.status, data, text));
        }
        await writeFile(result.filePath, Buffer.from(await res.arrayBuffer()));
      } finally {
        clearTimeout(timer);
      }
    }
    return { ok: true, filePath: result.filePath };
  }

  async importBundleFile(mainWindow: BrowserWindow | null): Promise<BundleImportResult | null> {
    const profile = this.#getActiveStoredProfile();
    if (!profile) {
      throw new Error("No active remote server selected.");
    }
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "Import Instance Bundle to Remote Server",
      properties: ["openFile"],
      filters: [{ name: "SapBot Backup (.zip, .json)", extensions: ["zip", "json"] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    const selected = result.filePaths[0];
    if (result.canceled || !selected) return null;

    const info = await stat(selected);
    const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
    if (!info.isFile() || info.size > MAX_BUNDLE_BYTES) {
      throw new Error("Bundle file exceeds maximum remote import size (64 MB).");
    }
    const rawBuf = await readFile(selected);
    const isZip =
      selected.toLowerCase().endsWith(".zip") ||
      (rawBuf.length >= 2 && rawBuf[0] === 0x50 && rawBuf[1] === 0x4b);

    const response = (await this.#requestOnProfile(profile, {
      method: "POST",
      path: "/api/bundle/import",
      body: isZip ? rawBuf : JSON.parse(rawBuf.toString("utf8")),
      timeoutMs: 90_000,
    })) as { result?: BundleImportResult };

    return response.result ?? null;
  }

  async startRemoteDesktopStream(params: RemoteDesktopStreamParams): Promise<void> {
    const seq = ++this.#rdStreamSeq;
    this.#stopRemoteDesktopSocket(false, false);

    const profile = this.#getActiveStoredProfile();
    if (!profile) {
      this.#emitRemoteDesktopState({
        state: "error",
        error: "Remote Desktop stream requires an active Remote VPS connection.",
      });
      return;
    }

    const token = decryptSecret(profile.tokenEnc, profile.tokenPlain);
    if (!token) {
      this.#emitRemoteDesktopState({
        state: "error",
        error: "No authentication token stored for this server.",
      });
      return;
    }

    const storedPin = decryptSecret(profile.adminPinEnc, profile.adminPinPlain);
    const effectivePin = params.adminPin?.trim() || this.#sessionAdminPins.get(profile.id) || storedPin || "";
    let baseUrl: string;
    try {
      baseUrl = assertAllowedRemoteEndpoint(this.#activeUrl ?? profile.url);
    } catch (err) {
      this.#emitRemoteDesktopState({
        state: "error",
        error: err instanceof Error ? err.message : "Unsafe remote endpoint.",
      });
      return;
    }

    this.#emitRemoteDesktopState({ state: "connecting" });

    let ticket: string | null = null;
    let ticketError: string | null = null;
    try {
      const ticketRes = await fetchJsonWithTimeout(
        `${baseUrl}/api/auth/ws-ticket`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
          },
        },
        10_000,
      );
      if (ticketRes.ok) {
        ticket = (ticketRes.data as { ticket?: string })?.ticket ?? null;
        if (!ticket) {
          ticketError = "Server returned empty WebSocket ticket.";
        }
      } else {
        ticketError = extractHttpError(ticketRes.status, ticketRes.data, ticketRes.text);
      }
    } catch (err) {
      ticket = null;
      ticketError = err instanceof Error ? err.message : "Failed to acquire WebSocket ticket.";
    }

    if (seq !== this.#rdStreamSeq) return;
    if (!ticket) {
      this.#emitRemoteDesktopState({
        state: "error",
        error: ticketError || `Unable to open Remote Desktop stream on ${profile.name}.`,
      });
      return;
    }

    const wsBase = baseUrl.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
    const q = new URLSearchParams();
    if (params.sessionId) q.set("sessionId", params.sessionId);
    if (params.displayId) q.set("displayId", params.displayId);
    if (params.fps) q.set("fps", String(params.fps));
    if (params.maxWidth) q.set("maxWidth", String(params.maxWidth));
    if (params.target && params.target !== "auto") q.set("target", params.target);
    const requestedEncoding = params.encoding ?? "binary";
    q.set("encoding", requestedEncoding);
    q.set("ticket", ticket);
    const queryStr = q.toString();
    const wsUrl = `${wsBase}/ws/remote-desktop?${queryStr}`;

    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    this.#rdWs = ws;
    let lastErrorMessage: string | null = null;
    let authenticated = false;
    let jpegSeq = 0;
    let pingSentAt = 0;

    const handlePayload = (raw: unknown): void => {
      if (seq !== this.#rdStreamSeq || this.#rdWs !== ws) return;

      const binaryPayload =
        raw instanceof ArrayBuffer || raw instanceof Uint8Array
          ? raw
          : ArrayBuffer.isView(raw)
            ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
            : null;

      if (binaryPayload) {
        if (isRemoteDesktopVideoFrame(binaryPayload)) {
          try {
            const { meta, payload } = decodeRemoteDesktopVideoFrame(binaryPayload);
            this.#emitRemoteDesktopVideoPacket({
              codec: meta.codec,
              keyframe: meta.keyframe,
              seq: meta.seq,
              displayId: meta.displayId,
              width: meta.width,
              height: meta.height,
              timestamp: meta.timestamp,
              payload: new Uint8Array(payload),
            });
          } catch {
            // Ignore malformed SBVD video packets
          }
          return;
        }
        if (isRemoteDesktopBinaryFrame(binaryPayload)) {
          try {
            if (requestedEncoding === "h264" && this.#rdVideoListeners.size > 0) {
              const { meta, payload } = decodeRemoteDesktopBinaryPayload(binaryPayload);
              this.#emitRemoteDesktopVideoPacket({
                codec: "jpeg",
                keyframe: true,
                seq: jpegSeq++,
                displayId: meta.displayId,
                width: meta.width,
                height: meta.height,
                timestamp: meta.timestamp,
                payload: new Uint8Array(payload),
              });
            } else {
              const frame = decodeRemoteDesktopBinaryFrame(binaryPayload);
              this.#emitRemoteDesktopFrame(frame);
            }
          } catch {
            // Ignore malformed binary frame packets
          }
          return;
        }
      }

      const text =
        typeof raw === "string"
          ? raw
          : binaryPayload
            ? Buffer.isBuffer(binaryPayload)
              ? binaryPayload.toString("utf8")
              : new TextDecoder().decode(binaryPayload)
            : String(raw ?? "");
      if (!text) return;
      if (text === "pong") {
        if (pingSentAt > 0) {
          const rttMs = Math.max(1, Math.round(Date.now() - pingSentAt));
          pingSentAt = 0;
          this.#emitRemoteDesktopState({ state: "connected", rttMs });
        }
        return;
      }
      try {
        const msg = JSON.parse(text) as {
          type?: string;
          frame?: RemoteDesktopFrame;
          ok?: boolean;
          result?: { summary?: string };
          error?: string;
        };
        if (msg.type === "auth.ok") {
          authenticated = true;
          this.#emitRemoteDesktopState({ state: "connected", error: null });
          if (this.#rdHeartbeat) clearInterval(this.#rdHeartbeat);
          const sendPing = () => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                pingSentAt = Date.now();
                ws.send("ping");
                this.#armRdPongWatchdog(ws);
              } catch {
                // Ignore
              }
            }
          };
          sendPing();
          this.#rdHeartbeat = setInterval(sendPing, 10_000);
          return;
        }
        if (msg.type === "frame" && msg.frame) {
          this.#emitRemoteDesktopFrame(msg.frame);
          return;
        }
        if (msg.type === "ack") {
          this.#emitRemoteDesktopState({
            state: "connected",
            ackOk: Boolean(msg.ok),
            ackSummary: msg.result?.summary ?? null,
          });
          return;
        }
        if (msg.type === "error" && typeof msg.error === "string") {
          lastErrorMessage = msg.error;
          const needsPin = msg.error.toLowerCase().includes("admin pin");
          this.#emitRemoteDesktopState({
            state: needsPin ? "admin-pin-required" : "error",
            error: msg.error,
          });
        }
      } catch {
        // Ignore malformed packets
      }
    };

    ws.onopen = () => {
      if (seq !== this.#rdStreamSeq || this.#rdWs !== ws) {
        try {
          ws.close();
        } catch {
          // Ignore
        }
        return;
      }
      const authPayload: Record<string, string> = { type: "auth" };
      if (effectivePin) {
        authPayload.adminPin = effectivePin;
      }
      try {
        ws.send(JSON.stringify(authPayload));
      } catch {
        // Ignore
      }
    };

    ws.onmessage = (event) => {
      if (seq !== this.#rdStreamSeq || this.#rdWs !== ws) return;
      this.#clearRdPongTimer();
      const raw = event.data;
      if (typeof Blob !== "undefined" && raw instanceof Blob) {
        void raw
          .arrayBuffer()
          .then((buf) => handlePayload(buf))
          .catch(() => {
            // Ignore unreadable Blob packets
          });
        return;
      }
      handlePayload(raw);
    };

    ws.onerror = () => {
      if (seq !== this.#rdStreamSeq || this.#rdWs !== ws) return;
      if (!lastErrorMessage) {
        this.#emitRemoteDesktopState({
          state: "error",
          error: `Unable to stream Remote Desktop from ${profile.name}.`,
        });
      }
    };

    ws.onclose = (closeEvent) => {
      this.#clearRdPongTimer();
      if (this.#rdHeartbeat) {
        clearInterval(this.#rdHeartbeat);
        this.#rdHeartbeat = null;
      }
      if (this.#rdWs === ws) {
        this.#rdWs = null;
      }
      if (seq !== this.#rdStreamSeq) return;
      const reason = lastErrorMessage || closeEvent.reason || "";
      if (closeEvent.code === 4003 || reason.toLowerCase().includes("admin pin")) {
        this.#emitRemoteDesktopState({
          state: "admin-pin-required",
          error: reason || "Remote Admin PIN required.",
        });
        return;
      }
      if (closeEvent.code === 1000 && authenticated) {
        this.#emitRemoteDesktopState({ state: "disconnected" });
        return;
      }
      this.#emitRemoteDesktopState({
        state: reason ? "error" : "disconnected",
        error: reason || null,
      });
    };
  }

  async updateRemoteDesktopStream(params: {
    displayId?: string;
    fps?: number;
    maxWidth?: number;
  }): Promise<void> {
    const ws = this.#rdWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "setParams", ...params }));
  }

  async stopRemoteDesktopStream(): Promise<void> {
    this.#stopRemoteDesktopSocket(true, true);
  }

  sendRemoteDesktopStreamInput(input: RemoteDesktopInput): boolean {
    const ws = this.#rdWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(input));
      return true;
    } catch {
      return false;
    }
  }
}
