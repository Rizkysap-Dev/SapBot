const MAX_REGISTERED_RUNTIME_SECRETS = 2000;
const MIN_REGISTERED_SECRET_LENGTH = 6;
const MAX_SCRUB_TEXT_CHUNK = 512_000;

interface RegisteredSecretEntry {
  raw: string;
  variants: string[];
  replacement: string;
}

const runtimeSecretRegistry = new Map<string, RegisteredSecretEntry>();

function buildEncodedVariants(raw: string): string[] {
  const variants = new Set<string>([raw]);
  try {
    const jsonEscaped = JSON.stringify(raw).slice(1, -1);
    if (jsonEscaped && jsonEscaped !== raw) variants.add(jsonEscaped);
  } catch {
    // Ignore encoding edge cases
  }
  try {
    const uriEncoded = encodeURIComponent(raw);
    if (uriEncoded && uriEncoded !== raw) variants.add(uriEncoded);
    const formEncoded = uriEncoded.replace(/%20/g, "+");
    if (formEncoded && formEncoded !== raw) variants.add(formEncoded);
  } catch {
    // Ignore URI encoding edge cases
  }
  return Array.from(variants).sort((a, b) => b.length - a.length);
}

/**
 * Registers sensitive values in memory so stdout/stderr, logs, and browser
 * snapshots automatically mask them before reaching the LLM context or UI.
 */
export function registerRuntimeSecretValues(
  values: Iterable<string | null | undefined>,
  replacement = "[REDACTED]",
): number {
  let added = 0;
  for (const rawCandidate of values) {
    if (typeof rawCandidate !== "string") continue;
    const raw = rawCandidate.trim();
    if (raw.length < MIN_REGISTERED_SECRET_LENGTH) continue;
    if (runtimeSecretRegistry.has(raw)) continue;
    if (runtimeSecretRegistry.size >= MAX_REGISTERED_RUNTIME_SECRETS) {
      const oldest = runtimeSecretRegistry.keys().next().value;
      if (oldest !== undefined) runtimeSecretRegistry.delete(oldest);
    }
    runtimeSecretRegistry.set(raw, {
      raw,
      variants: buildEncodedVariants(raw),
      replacement,
    });
    added += 1;
  }
  return added;
}

export function clearRuntimeSecretValues(): void {
  runtimeSecretRegistry.clear();
}

export function listRegisteredSecretCount(): number {
  return runtimeSecretRegistry.size;
}

// ReDoS-safe bounded regex rules for common credential leaks in stdout/stderr/logs/URLs.
const REDACTION_PATTERNS: Array<{
  pattern: RegExp;
  replace: string | ((match: string, ...groups: string[]) => string);
}> = [
  // PEM private key blocks with bounded body length
  {
    pattern:
      /-----BEGIN [A-Z0-9 ]{1,40}PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z0-9 ]{1,40}PRIVATE KEY-----/g,
    replace: "[REDACTED_PRIVATE_KEY]",
  },
  // Authorization header (Bearer / Basic / Token)
  {
    pattern: /(Authorization\s*:\s*(?:Bearer|Basic|Token)\s+)[^\s"'`<>]{6,512}/gi,
    replace: "$1[REDACTED]",
  },
  // Sensitive request headers
  {
    pattern: /((?:Proxy-Authorization|X-Api-Key|X-Goog-Api-Key|X-Auth-Token)\s*:\s*)[^\s"'`<>]{4,512}/gi,
    replace: "$1[REDACTED]",
  },
  // Cookie / Set-Cookie header values
  {
    pattern: /((?:Set-)?Cookie\s*:\s*)[^\r\n]{1,4096}/gi,
    replace: "$1[REDACTED]",
  },
  // Embedded URL credentials (https://user:pass@host)
  {
    pattern: /(https?:\/\/)([^\s/@:]{1,64}):([^\s/@]{1,128})@/gi,
    replace: "$1$2:[REDACTED]@",
  },
  // Sensitive URL query params
  {
    pattern:
      /([?&](?:access_token|refresh_token|id_token|api_key|apikey|token|secret|password|client_secret|code|sig)=)[^&\s"'`<>]{4,512}/gi,
    replace: "$1[REDACTED]",
  },
  // Env-style key assignments with common secret prefixes
  {
    pattern:
      /\b((?:[A-Z0-9_]{0,64}(?:API_KEY|SECRET_KEY|ACCESS_TOKEN|REFRESH_TOKEN|AUTH_TOKEN|PRIVATE_KEY|PASSWORD|CLIENT_SECRET|BOT_TOKEN))\s*[:=]\s*["']?)[^\s"'`\r\n]{6,512}(["']?)/gi,
    replace: "$1[REDACTED]$2",
  },
  // Quoted JSON secret keys
  {
    pattern:
      /("(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|secret|password|client[_-]?secret|bot[_-]?token|auth[_-]?token)"\s*:\s*")[^"]{4,512}(")/gi,
    replace: "$1[REDACTED]$2",
  },
  // Well-known provider/platform key prefixes
  {
    pattern:
      /\b(?:sk-ant-[A-Za-z0-9_-]{12,256}|sk-proj-[A-Za-z0-9_-]{12,256}|sk-[A-Za-z0-9_-]{20,256}|ntn_[A-Za-z0-9]{16,128}|gh[pous]_[A-Za-z0-9_]{16,128}|github_pat_[A-Za-z0-9_]{20,160}|xox[bpas]-[A-Za-z0-9-]{12,160}|AIza[0-9A-Za-z_-]{20,80}|(?:AKIA|ASIA)[0-9A-Z]{16}|whsec_[A-Za-z0-9+/=_-]{12,128}|gsk_[A-Za-z0-9]{16,128}|xai-[A-Za-z0-9_-]{16,128}|hf_[A-Za-z0-9]{16,128}|glpat-[A-Za-z0-9_-]{16,128}|\d{8,12}:[A-Za-z0-9_-]{30,64})\b/g,
    replace: "[REDACTED]",
  },
];

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactExactTokens(input: string, entryList: RegisteredSecretEntry[]): string {
  let out = input;
  const sortedEntries = [...entryList].sort((a, b) => b.raw.length - a.raw.length);
  for (const entry of sortedEntries) {
    for (const variant of entry.variants) {
      if (!variant || variant.length < 3 || !out.includes(variant)) continue;
      out = out.split(variant).join(entry.replacement);
    }
  }
  return out;
}

export interface RedactTextOptions {
  preserveUrlHosts?: readonly string[];
  extraEntries?: readonly { value: string; replacement?: string; wholeWord?: boolean }[];
}

/**
 * Redacts both registered runtime secrets and recognizable token/key formats from text
 * using strictly bounded patterns so large command outputs cannot stall the event loop.
 */
export function redactSecretsFromText(text: string, options?: RedactTextOptions): string {
  if (!text) return text;
  const boundedInput = text.length > MAX_SCRUB_TEXT_CHUNK ? text.slice(0, MAX_SCRUB_TEXT_CHUNK) : text;
  let out = boundedInput;

  for (const rule of REDACTION_PATTERNS) {
    out = out.replace(rule.pattern, rule.replace as string);
  }

  if (runtimeSecretRegistry.size > 0) {
    out = redactExactTokens(out, Array.from(runtimeSecretRegistry.values()));
  }

  if (options?.extraEntries && options.extraEntries.length > 0) {
    const exactList: RegisteredSecretEntry[] = [];
    for (const item of options.extraEntries) {
      const val = item.value.trim();
      if (!val) continue;
      const replacement = item.replacement ?? "[REDACTED]";
      if (item.wholeWord && val.length <= 8) {
        const re = new RegExp(`(^|[^0-9A-Za-z])${escapeRegExp(val)}(?=$|[^0-9A-Za-z])`, "g");
        out = out.replace(re, `$1${replacement}`);
      } else {
        exactList.push({
          raw: val,
          variants: buildEncodedVariants(val),
          replacement,
        });
      }
    }
    if (exactList.length > 0) {
      out = redactExactTokens(out, exactList);
    }
  }

  if (text.length > MAX_SCRUB_TEXT_CHUNK) {
    return `${out}\n...[truncated for secret redaction]...`;
  }
  return out;
}

export interface TabSensitiveValues {
  exactValues: Array<{ value: string; replacement: string; wholeWord?: boolean }>;
  groupedCardRegexes: Array<{ pattern: RegExp; replacement: string }>;
}

/**
 * Tracks sensitive login/payment values filled into specific browser tabs so they are
 * masked in snapshots, text extractions, script logs, and return payloads until navigation.
 */
export class BrowserSensitiveValueScrubber {
  readonly #byTab = new Map<string, TabSensitiveValues>();

  #getOrCreate(tabKey: string): TabSensitiveValues {
    let bucket = this.#byTab.get(tabKey);
    if (!bucket) {
      bucket = { exactValues: [], groupedCardRegexes: [] };
      this.#byTab.set(tabKey, bucket);
    }
    return bucket;
  }

  registerLoginSecret(tabKey: string, input: { password?: string | null }): void {
    const pass = (input.password ?? "").trim();
    if (pass.length < 4) return;
    registerRuntimeSecretValues([pass]);
    const bucket = this.#getOrCreate(tabKey);
    if (!bucket.exactValues.some((e) => e.value === pass)) {
      bucket.exactValues.push({ value: pass, replacement: "••••••••" });
    }
  }

  registerCardSecret(
    tabKey: string,
    input: { cardNumber?: string | null; cvc?: string | null; cardHolder?: string | null },
  ): void {
    const bucket = this.#getOrCreate(tabKey);
    const digits = (input.cardNumber ?? "").replace(/\D+/g, "");
    if (digits.length >= 12 && digits.length <= 19) {
      const last4 = digits.slice(-4);
      const masked = `•••• ${last4}`;
      registerRuntimeSecretValues([digits], masked);
      if (!bucket.exactValues.some((e) => e.value === digits)) {
        bucket.exactValues.push({ value: digits, replacement: masked });
      }
      const chunks = digits.match(/.{1,4}/g);
      if (chunks && chunks.length >= 3) {
        const groupedPattern = new RegExp(chunks.map((c) => escapeRegExp(c)).join("[\\s-]{0,2}"), "g");
        bucket.groupedCardRegexes.push({ pattern: groupedPattern, replacement: masked });
      }
    }

    const cvc = (input.cvc ?? "").replace(/\D+/g, "");
    if (cvc.length >= 3 && cvc.length <= 4) {
      bucket.exactValues.push({ value: cvc, replacement: "•••", wholeWord: true });
    }
  }

  clearTab(tabKey: string): void {
    this.#byTab.delete(tabKey);
  }

  scrubText(tabKey: string, text: string): string {
    if (!text) return text;
    let out = text;
    const bucket = this.#byTab.get(tabKey);
    if (bucket) {
      for (const rule of bucket.groupedCardRegexes) {
        out = out.replace(rule.pattern, rule.replacement);
      }
      out = redactSecretsFromText(out, { extraEntries: bucket.exactValues });
    } else {
      out = redactSecretsFromText(out);
    }
    return out;
  }

  scrubPayload<T>(tabKey: string, value: T, depth = 0): T {
    if (depth > 8 || value == null) return value;
    if (typeof value === "string") {
      return this.scrubText(tabKey, value) as unknown as T;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.scrubPayload(tabKey, item, depth + 1)) as unknown as T;
    }
    if (typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = this.scrubPayload(tabKey, v, depth + 1);
      }
      return out as T;
    }
    return value;
  }
}

export const browserSensitiveValueScrubber = new BrowserSensitiveValueScrubber();
