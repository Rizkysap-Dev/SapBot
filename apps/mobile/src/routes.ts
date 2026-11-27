import type { EnvironmentDescriptor } from "@sapbot/contracts";
import { dedupeFallbackUrls, normalizeRouteUrl } from "./pairing";
import { assessHostCompatibility, classifyEndpointTransport } from "./pairingDiagnostics";

export interface RouteProbeResult {
  url: string;
  ok: boolean;
  latencyMs: number;
  descriptor: EnvironmentDescriptor | null;
  environmentMatch: boolean;
  paused?: boolean;
  versionCompatible?: boolean;
  error?: string;
}

export interface RouteFailoverResult {
  selectedUrl: string | null;
  switched: boolean;
  probes: RouteProbeResult[];
}

export async function probeServerRoute(
  rawUrl: string,
  options?: { expectedEnvironmentId?: string; timeoutMs?: number },
): Promise<RouteProbeResult> {
  const url = normalizeRouteUrl(rawUrl) ?? rawUrl.trim().replace(/\/+$/, "");
  const transport = classifyEndpointTransport(url);
  if (!transport.allowed || !transport.normalizedUrl) {
    return {
      url,
      ok: false,
      latencyMs: 0,
      descriptor: null,
      environmentMatch: false,
      error:
        transport.kind === "insecure-public-http"
          ? "Unencrypted HTTP to public host is blocked"
          : "Invalid host URL",
    };
  }
  const timeoutMs = options?.timeoutMs ?? 2500;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response = await fetch(`${url}/api/descriptor`, {
      method: "GET",
      signal: controller.signal,
    });
    if (response.status === 404) {
      response = await fetch(`${url}/health`, {
        method: "GET",
        signal: controller.signal,
      });
    }
    const latencyMs = Math.max(1, Date.now() - startedAt);
    if (!response.ok) {
      return {
        url,
        ok: false,
        latencyMs,
        descriptor: null,
        environmentMatch: false,
        error: `HTTP ${response.status}`,
      };
    }

    let descriptor: EnvironmentDescriptor | null = null;
    try {
      const payload = (await response.json()) as Partial<EnvironmentDescriptor>;
      if (payload && typeof payload.environmentId === "string" && payload.environmentId.length > 0) {
        descriptor = {
          environmentId: payload.environmentId,
          name: typeof payload.name === "string" ? payload.name : "SapBot",
          mode: payload.mode === "vps" ? "vps" : "local",
          platform: typeof payload.platform === "string" ? payload.platform : "unknown",
          version: typeof payload.version === "string" ? payload.version : "0.0.0",
          paused: Boolean(payload.paused),
          authConfigured: Boolean(payload.authConfigured),
        };
      }
    } catch {
      descriptor = null;
    }

    const expectedEnv = options?.expectedEnvironmentId?.trim();
    const environmentMatch = !expectedEnv
      ? true
      : Boolean(descriptor?.environmentId && descriptor.environmentId === expectedEnv);
    const compat = descriptor
      ? assessHostCompatibility(descriptor, { expectedEnvironmentId: expectedEnv })
      : null;

    return {
      url,
      ok: environmentMatch,
      latencyMs,
      descriptor,
      environmentMatch,
      paused: descriptor?.paused,
      versionCompatible: compat?.versionCompatible,
      error: environmentMatch
        ? undefined
        : descriptor?.environmentId
          ? "Environment ID mismatch"
          : "Missing environment descriptor",
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    return {
      url,
      ok: false,
      latencyMs,
      descriptor: null,
      environmentMatch: false,
      error: err instanceof Error ? err.message : "Unreachable",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function selectBestServerRoute(options: {
  currentUrl: string;
  fallbackUrls?: string[];
  expectedEnvironmentId?: string;
  routeMode?: "auto" | "pinned";
  timeoutMs?: number;
}): Promise<RouteFailoverResult> {
  const current = normalizeRouteUrl(options.currentUrl) ?? options.currentUrl.trim().replace(/\/+$/, "");
  const fallbacks = dedupeFallbackUrls(current, options.fallbackUrls);
  const candidates = options.routeMode === "pinned" ? [current] : [current, ...fallbacks];

  const probes = await Promise.all(
    candidates.map((candidate) =>
      probeServerRoute(candidate, {
        expectedEnvironmentId: options.expectedEnvironmentId,
        timeoutMs: options.timeoutMs ?? 2500,
      }),
    ),
  );

  const currentProbe = probes.find((p) => p.url === current && p.ok) ?? null;
  if (currentProbe) {
    return {
      selectedUrl: currentProbe.url,
      switched: false,
      probes,
    };
  }

  const healthy = probes.filter((p) => p.ok).sort((a, b) => a.latencyMs - b.latencyMs);
  const best = healthy[0] ?? null;
  if (!best) {
    return { selectedUrl: null, switched: false, probes };
  }

  return {
    selectedUrl: best.url,
    switched: best.url !== current,
    probes,
  };
}
