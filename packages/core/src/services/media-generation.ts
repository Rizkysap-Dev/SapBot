import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname } from "node:path";
import type { MediaImageProvider, MediaVoiceProvider, ServerSettings } from "@sapbot/contracts";
import type { SapBotDatabase } from "../storage/database.js";
import { safePublicFetch } from "../tools/network-security.js";
import { registerRuntimeSecretValues } from "../tools/secret-redaction.js";
import { isVaultItemAllowedForAgent } from "../tools/tool-security.js";
import type { PublicFetchFn } from "./web-search-service.js";

export type ConcreteImageProvider = Exclude<MediaImageProvider, "auto">;
export type ConcreteVoiceProvider = Exclude<MediaVoiceProvider, "auto">;
export type MediaAspectRatio = "1:1" | "9:16" | "16:9" | "4:3" | "3:4";

export interface GeneratedMediaFile {
  path: string;
  mimeType: string;
  sizeBytes: number;
}

export interface GenerateImageResult {
  providerUsed: ConcreteImageProvider;
  modelUsed: string;
  files: GeneratedMediaFile[];
  revisedPrompt?: string;
}

export interface GenerateVoiceoverResult {
  providerUsed: ConcreteVoiceProvider;
  modelUsed: string;
  voiceUsed: string;
  file: GeneratedMediaFile;
}

export interface MediaGenerationRuntimeDeps {
  db?: Pick<SapBotDatabase, "listVaultItems" | "getVaultSecret" | "getProviderCredential"> &
    Partial<Pick<SapBotDatabase, "pickAvailableAccount">>;
  serverSettings?: Partial<
    Pick<
      ServerSettings,
      | "mediaImageProvider"
      | "mediaImageModel"
      | "mediaImageBaseUrl"
      | "mediaImageVaultItemId"
      | "mediaVoiceProvider"
      | "mediaVoiceModel"
      | "mediaVoiceId"
      | "mediaVoiceVaultItemId"
    >
  >;
  agentId?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: PublicFetchFn;
  localFetchFn?: typeof fetch;
}

const DEFAULT_GEMINI_IMAGE_MODEL = "gemini-2.5-flash-image";
const DEFAULT_OPENAI_IMAGE_MODEL = "gpt-image-1";
const DEFAULT_OPENAI_COMPAT_IMAGE_MODEL = "black-forest-labs/FLUX.1-schnell";
const DEFAULT_ELEVENLABS_MODEL = "eleven_flash_v2_5";
const DEFAULT_ELEVENLABS_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";

/** Wraps raw 16-bit signed little-endian mono PCM bytes (e.g. ElevenLabs `pcm_44100`) in a valid RIFF/WAVE header. */
export function wrapPcm16MonoToWav(pcmBytes: Buffer, sampleRate = 44_100): Buffer {
  // Already a valid RIFF/WAVE file
  if (
    pcmBytes.length >= 12 &&
    pcmBytes.toString("ascii", 0, 4) === "RIFF" &&
    pcmBytes.toString("ascii", 8, 12) === "WAVE"
  ) {
    return pcmBytes;
  }
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(36 + pcmBytes.length, 4);
  header.write("WAVE", 8, 4, "ascii");
  header.write("fmt ", 12, 4, "ascii");
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, 4, "ascii");
  header.writeUInt32LE(pcmBytes.length, 40);
  return Buffer.concat([header, pcmBytes]);
}
const DEFAULT_OPENAI_TTS_MODEL = "gpt-4o-mini-tts";
const DEFAULT_OPENAI_TTS_VOICE = "nova";

const MAX_REFERENCE_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_GENERATED_BINARY_BYTES = 32 * 1024 * 1024;

function isTrustedLoopbackUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function guessImageMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  return "image/png";
}

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("wav")) return ".wav";
  if (lower.includes("mpeg") || lower.includes("mp3")) return ".mp3";
  return ".png";
}

export function mapAspectRatioToOpenAiSize(aspectRatio?: MediaAspectRatio): string {
  switch (aspectRatio) {
    case "9:16":
    case "3:4":
      return "1024x1536";
    case "16:9":
    case "4:3":
      return "1536x1024";
    default:
      return "1024x1024";
  }
}

async function readBinaryCapped(res: Response, maxBytes = MAX_GENERATED_BINARY_BYTES): Promise<Buffer> {
  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Media response exceeded ${maxBytes} bytes limit.`);
    }
    return Buffer.from(ab);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Media response exceeded ${maxBytes} bytes limit.`);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c)));
  } finally {
    reader.releaseLock();
  }
}

function resolveImageApiKey(
  provider: ConcreteImageProvider,
  deps: MediaGenerationRuntimeDeps,
  isExplicit: boolean,
): string | null {
  const env = deps.env ?? process.env;
  const vaultId = deps.serverSettings?.mediaImageVaultItemId?.trim() || "";

  if (vaultId && deps.db) {
    const resolved = deps.db.getVaultSecret(vaultId);
    if (resolved?.secret && (!deps.agentId || isVaultItemAllowedForAgent(resolved.item, deps.agentId))) {
      const hay = `${resolved.item.label} ${resolved.item.domain}`.toLowerCase();
      if (isExplicit || hay.includes(provider) || (provider === "gemini" && hay.includes("google"))) {
        registerRuntimeSecretValues([resolved.secret]);
        return resolved.secret.trim();
      }
    }
  }

  if (deps.db) {
    const keywords =
      provider === "gemini"
        ? ["gemini", "google"]
        : provider === "openai"
          ? ["openai"]
          : ["flux", "together", "media-image", "image"];
    const matched = deps.db.listVaultItems().find((item) => {
      if (item.itemType !== "api-key") return false;
      if (deps.agentId && !isVaultItemAllowedForAgent(item, deps.agentId)) return false;
      const hay = `${item.label} ${item.domain} ${item.notes}`.toLowerCase();
      return keywords.some((kw) => hay.includes(kw));
    });
    if (matched) {
      const resolved = deps.db.getVaultSecret(matched.id);
      if (resolved?.secret?.trim()) {
        registerRuntimeSecretValues([resolved.secret]);
        return resolved.secret.trim();
      }
    }

    if (provider === "gemini" || provider === "openai") {
      const acct = deps.db.pickAvailableAccount?.(provider);
      if (acct?.apiKey?.trim()) {
        registerRuntimeSecretValues([acct.apiKey]);
        return acct.apiKey.trim();
      }
      const cred = deps.db.getProviderCredential(provider);
      if (cred?.apiKey?.trim()) {
        registerRuntimeSecretValues([cred.apiKey]);
        return cred.apiKey.trim();
      }
    }
  }

  const envCandidates =
    provider === "gemini"
      ? ["GEMINI_API_KEY", "GOOGLE_API_KEY"]
      : provider === "openai"
        ? ["OPENAI_API_KEY"]
        : ["MEDIA_IMAGE_API_KEY", "FLUX_API_KEY", "TOGETHER_API_KEY", "OPENAI_API_KEY"];
  for (const name of envCandidates) {
    const val = env[name]?.trim();
    if (val) {
      registerRuntimeSecretValues([val]);
      return val;
    }
  }

  return null;
}

function resolveVoiceApiKey(
  provider: ConcreteVoiceProvider,
  deps: MediaGenerationRuntimeDeps,
  isExplicit: boolean,
): string | null {
  const env = deps.env ?? process.env;
  const vaultId = deps.serverSettings?.mediaVoiceVaultItemId?.trim() || "";

  if (vaultId && deps.db) {
    const resolved = deps.db.getVaultSecret(vaultId);
    if (resolved?.secret && (!deps.agentId || isVaultItemAllowedForAgent(resolved.item, deps.agentId))) {
      const hay = `${resolved.item.label} ${resolved.item.domain}`.toLowerCase();
      if (isExplicit || hay.includes(provider)) {
        registerRuntimeSecretValues([resolved.secret]);
        return resolved.secret.trim();
      }
    }
  }

  if (deps.db) {
    const matched = deps.db.listVaultItems().find((item) => {
      if (item.itemType !== "api-key") return false;
      if (deps.agentId && !isVaultItemAllowedForAgent(item, deps.agentId)) return false;
      const hay = `${item.label} ${item.domain} ${item.notes}`.toLowerCase();
      return hay.includes(provider);
    });
    if (matched) {
      const resolved = deps.db.getVaultSecret(matched.id);
      if (resolved?.secret?.trim()) {
        registerRuntimeSecretValues([resolved.secret]);
        return resolved.secret.trim();
      }
    }

    if (provider === "openai") {
      const acct = deps.db.pickAvailableAccount?.("openai");
      if (acct?.apiKey?.trim()) {
        registerRuntimeSecretValues([acct.apiKey]);
        return acct.apiKey.trim();
      }
      const cred = deps.db.getProviderCredential("openai");
      if (cred?.apiKey?.trim()) {
        registerRuntimeSecretValues([cred.apiKey]);
        return cred.apiKey.trim();
      }
    }
  }

  const envCandidates = provider === "elevenlabs" ? ["ELEVENLABS_API_KEY"] : ["OPENAI_API_KEY"];
  for (const name of envCandidates) {
    const val = env[name]?.trim();
    if (val) {
      registerRuntimeSecretValues([val]);
      return val;
    }
  }

  return null;
}

function resolveOpenAiCompatibleBaseUrl(deps: MediaGenerationRuntimeDeps): string | null {
  const env = deps.env ?? process.env;
  const raw = deps.serverSettings?.mediaImageBaseUrl?.trim() || env.MEDIA_IMAGE_BASE_URL?.trim() || "";
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function loadReferenceImages(paths: readonly string[]): Array<{ mimeType: string; base64: string }> {
  const loaded: Array<{ mimeType: string; base64: string }> = [];
  for (const filePath of paths.slice(0, 4)) {
    if (!existsSync(filePath)) {
      throw new Error(`Reference image not found: ${filePath}`);
    }
    const st = statSync(filePath);
    if (!st.isFile()) {
      throw new Error(`Reference path is not a file: ${filePath}`);
    }
    if (st.size > MAX_REFERENCE_IMAGE_BYTES) {
      throw new Error(`Reference image exceeds 12 MB limit: ${filePath}`);
    }
    const buf = readFileSync(filePath);
    loaded.push({
      mimeType: guessImageMimeType(filePath),
      base64: buf.toString("base64"),
    });
  }
  return loaded;
}

function writeIndexedMediaFile(
  baseOutputPath: string,
  index: number,
  total: number,
  bytes: Buffer,
  mimeType: string,
): GeneratedMediaFile {
  const ext = extname(baseOutputPath) || extensionForMime(mimeType);
  const stem = extname(baseOutputPath)
    ? baseOutputPath.slice(0, -extname(baseOutputPath).length)
    : baseOutputPath;
  const finalPath = total > 1 ? `${stem}_${index + 1}${ext}` : `${stem}${ext}`;
  mkdirSync(dirname(finalPath), { recursive: true });
  writeFileSync(finalPath, bytes);
  return {
    path: finalPath,
    mimeType,
    sizeBytes: bytes.byteLength,
  };
}

async function generateWithGemini(params: {
  prompt: string;
  model: string;
  apiKey: string;
  count: number;
  aspectRatio?: MediaAspectRatio;
  referenceImages: Array<{ mimeType: string; base64: string }>;
  signal: AbortSignal;
  fetchFn: PublicFetchFn;
}): Promise<{ images: Array<{ bytes: Buffer; mimeType: string }>; revisedPrompt?: string }> {
  const isImagen = params.model.toLowerCase().startsWith("imagen");

  if (isImagen && params.referenceImages.length === 0) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:predict?key=${encodeURIComponent(params.apiKey)}`;
    const { response: res } = await params.fetchFn(endpoint, {
      method: "POST",
      allowHttp: false,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        instances: [{ prompt: params.prompt }],
        parameters: {
          sampleCount: params.count,
          ...(params.aspectRatio ? { aspectRatio: params.aspectRatio } : {}),
        },
      }),
      signal: params.signal,
    });
    if (!res.ok) {
      throw new Error(`Gemini Imagen HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
    };
    const images = (data.predictions ?? [])
      .filter((p) => Boolean(p.bytesBase64Encoded))
      .map((p) => ({
        bytes: Buffer.from(p.bytesBase64Encoded ?? "", "base64"),
        mimeType: p.mimeType || "image/png",
      }));
    if (images.length === 0) {
      throw new Error("Gemini Imagen returned no image predictions.");
    }
    return { images };
  }

  // Gemini native image generation / editing (e.g. gemini-2.5-flash-image / Nano Banana)
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent?key=${encodeURIComponent(params.apiKey)}`;
  const aspectHint = params.aspectRatio ? ` Target aspect ratio: ${params.aspectRatio}.` : "";
  const parts: Array<Record<string, unknown>> = [
    ...params.referenceImages.map((img) => ({
      inlineData: { mimeType: img.mimeType, data: img.base64 },
    })),
    { text: `${params.prompt}${aspectHint}` },
  ];

  const collected: Array<{ bytes: Buffer; mimeType: string }> = [];
  let revisedPrompt: string | undefined;

  for (let i = 0; i < params.count; i += 1) {
    const { response: res } = await params.fetchFn(endpoint, {
      method: "POST",
      allowHttp: false,
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseModalities: ["IMAGE", "TEXT"],
        },
      }),
      signal: params.signal,
    });
    if (!res.ok) {
      throw new Error(`Gemini image HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            inlineData?: { mimeType?: string; data?: string };
            inline_data?: { mime_type?: string; data?: string };
          }>;
        };
      }>;
    };
    const candidateParts = data.candidates?.[0]?.content?.parts ?? [];
    for (const part of candidateParts) {
      if (part.text && !revisedPrompt) {
        revisedPrompt = part.text.trim();
      }
      const inline = part.inlineData ?? part.inline_data;
      const b64 = inline?.data;
      const mime =
        (part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? "image/png").trim() || "image/png";
      if (b64) {
        collected.push({ bytes: Buffer.from(b64, "base64"), mimeType: mime });
      }
    }
  }

  if (collected.length === 0) {
    throw new Error(`Gemini model "${params.model}" returned no image data.`);
  }
  return { images: collected.slice(0, params.count), revisedPrompt };
}

async function generateWithOpenAiEndpoint(params: {
  endpoint: string;
  prompt: string;
  model: string;
  apiKey: string | null;
  count: number;
  aspectRatio?: MediaAspectRatio;
  signal: AbortSignal;
  fetchFn: PublicFetchFn;
  localFetchFn: typeof fetch;
}): Promise<{ images: Array<{ bytes: Buffer; mimeType: string }>; revisedPrompt?: string }> {
  const parsed = new URL(params.endpoint);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (params.apiKey) {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }
  const isGptImageModel = /^gpt-image-/i.test(params.model.trim());
  const payload: Record<string, unknown> = {
    model: params.model,
    prompt: params.prompt,
    n: params.count,
    size: mapAspectRatioToOpenAiSize(params.aspectRatio),
  };
  // OpenAI gpt-image-1* always returns base64 natively and rejects `response_format` with HTTP 400
  if (!isGptImageModel) {
    payload.response_format = "b64_json";
  }
  const body = JSON.stringify(payload);

  let res: Response;
  if (isTrustedLoopbackUrl(parsed)) {
    res = await params.localFetchFn(params.endpoint, {
      method: "POST",
      headers,
      body,
      signal: params.signal,
    });
  } else {
    const fetched = await params.fetchFn(params.endpoint, {
      method: "POST",
      allowHttp: parsed.protocol === "http:",
      headers,
      body,
      signal: params.signal,
    });
    res = fetched.response;
  }

  if (!res.ok) {
    throw new Error(`Image API HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
  };
  const images: Array<{ bytes: Buffer; mimeType: string }> = [];
  let revisedPrompt: string | undefined;

  for (const item of (data.data ?? []).slice(0, params.count)) {
    if (item.revised_prompt && !revisedPrompt) {
      revisedPrompt = item.revised_prompt;
    }
    if (item.b64_json) {
      images.push({ bytes: Buffer.from(item.b64_json, "base64"), mimeType: "image/png" });
    } else if (item.url) {
      const { response: dlRes } = await params.fetchFn(item.url, {
        allowHttp: false,
        signal: params.signal,
      });
      if (!dlRes.ok) {
        throw new Error(`Failed to download generated image URL (HTTP ${dlRes.status}).`);
      }
      const bytes = await readBinaryCapped(dlRes);
      images.push({
        bytes,
        mimeType: dlRes.headers.get("content-type")?.split(";")[0]?.trim() || "image/png",
      });
    }
  }

  if (images.length === 0) {
    throw new Error("Image API returned no image items.");
  }
  return { images, revisedPrompt };
}

async function editWithOpenAi(params: {
  prompt: string;
  model: string;
  apiKey: string;
  sourceImagePath: string;
  aspectRatio?: MediaAspectRatio;
  signal: AbortSignal;
  localFetchFn: typeof fetch;
}): Promise<{ images: Array<{ bytes: Buffer; mimeType: string }>; revisedPrompt?: string }> {
  const bytes = readFileSync(params.sourceImagePath);
  const mime = guessImageMimeType(params.sourceImagePath);
  const form = new FormData();
  form.append("model", params.model);
  form.append("prompt", params.prompt);
  form.append("size", mapAspectRatioToOpenAiSize(params.aspectRatio));
  form.append("response_format", "b64_json");
  form.append("image", new Blob([bytes], { type: mime }), `source${extensionForMime(mime)}`);

  const res = await params.localFetchFn("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      Accept: "application/json",
    },
    body: form,
    signal: params.signal,
  });
  if (!res.ok) {
    throw new Error(`OpenAI image edit HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    data?: Array<{ b64_json?: string; revised_prompt?: string }>;
  };
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) {
    throw new Error("OpenAI image edit returned no image payload.");
  }
  return {
    images: [{ bytes: Buffer.from(b64, "base64"), mimeType: "image/png" }],
    revisedPrompt: data.data?.[0]?.revised_prompt,
  };
}

/**
 * Generates one or more images directly via Gemini (Nano Banana / Imagen), OpenAI
 * (`gpt-image-1`), or a configured OpenAI-compatible endpoint and saves them to disk.
 */
export async function generateImageMedia(
  params: {
    prompt: string;
    outputPath: string;
    aspectRatio?: MediaAspectRatio;
    count?: number;
    referenceImagePaths?: string[];
    providerOverride?: MediaImageProvider;
    modelOverride?: string;
    signal: AbortSignal;
  },
  deps: MediaGenerationRuntimeDeps = {},
): Promise<GenerateImageResult> {
  const prompt = params.prompt.trim();
  if (!prompt) throw new Error("prompt cannot be empty.");

  const count = Math.min(4, Math.max(1, Math.floor(params.count ?? 1)));
  const selectedProvider: MediaImageProvider =
    params.providerOverride ?? deps.serverSettings?.mediaImageProvider ?? "auto";
  const fetchFn = deps.fetchFn ?? safePublicFetch;
  const localFetchFn = deps.localFetchFn ?? fetch;
  const referenceImages = loadReferenceImages(params.referenceImagePaths ?? []);

  const candidates: ConcreteImageProvider[] =
    selectedProvider === "auto" ? ["gemini", "openai", "openai-compatible"] : [selectedProvider];

  let lastError: string | undefined;
  for (const provider of candidates) {
    const isExplicit = selectedProvider !== "auto";
    if (provider === "openai-compatible") {
      const baseUrl = resolveOpenAiCompatibleBaseUrl(deps);
      if (!baseUrl) {
        if (isExplicit) {
          throw new Error(
            "OpenAI-compatible image provider selected, but no Media Image Base URL is configured in Server Settings.",
          );
        }
        continue;
      }
      const apiKey = resolveImageApiKey(provider, deps, isExplicit);
      const model =
        params.modelOverride?.trim() ||
        deps.serverSettings?.mediaImageModel?.trim() ||
        DEFAULT_OPENAI_COMPAT_IMAGE_MODEL;
      const endpoint = baseUrl.endsWith("/images/generations") ? baseUrl : `${baseUrl}/images/generations`;
      try {
        const out = await generateWithOpenAiEndpoint({
          endpoint,
          prompt,
          model,
          apiKey,
          count,
          aspectRatio: params.aspectRatio,
          signal: params.signal,
          fetchFn,
          localFetchFn,
        });
        const files = out.images.map((img, i) =>
          writeIndexedMediaFile(params.outputPath, i, out.images.length, img.bytes, img.mimeType),
        );
        return { providerUsed: provider, modelUsed: model, files, revisedPrompt: out.revisedPrompt };
      } catch (err) {
        lastError = `${provider}: ${err instanceof Error ? err.message : String(err)}`;
        if (isExplicit) throw err;
        continue;
      }
    }

    const apiKey = resolveImageApiKey(provider, deps, isExplicit);
    if (!apiKey) {
      if (isExplicit) {
        throw new Error(
          `Image provider "${provider}" is selected, but no API key was found (configure ${provider} in Providers/Vault or set ${provider === "gemini" ? "GEMINI_API_KEY" : "OPENAI_API_KEY"}).`,
        );
      }
      continue;
    }

    const defaultModel = provider === "gemini" ? DEFAULT_GEMINI_IMAGE_MODEL : DEFAULT_OPENAI_IMAGE_MODEL;
    const model =
      params.modelOverride?.trim() || deps.serverSettings?.mediaImageModel?.trim() || defaultModel;

    try {
      const out =
        provider === "gemini"
          ? await generateWithGemini({
              prompt,
              model,
              apiKey,
              count,
              aspectRatio: params.aspectRatio,
              referenceImages,
              signal: params.signal,
              fetchFn,
            })
          : await generateWithOpenAiEndpoint({
              endpoint: "https://api.openai.com/v1/images/generations",
              prompt,
              model,
              apiKey,
              count,
              aspectRatio: params.aspectRatio,
              signal: params.signal,
              fetchFn,
              localFetchFn,
            });

      const files = out.images.map((img, i) =>
        writeIndexedMediaFile(params.outputPath, i, out.images.length, img.bytes, img.mimeType),
      );
      return { providerUsed: provider, modelUsed: model, files, revisedPrompt: out.revisedPrompt };
    } catch (err) {
      lastError = `${provider}: ${err instanceof Error ? err.message : String(err)}`;
      if (isExplicit) throw err;
    }
  }

  throw new Error(
    lastError ??
      "No image generation provider is configured. Add a Gemini or OpenAI key in Providers/Vault, or configure Media Generation in Server Settings.",
  );
}

/**
 * Edits an existing workspace/Shared image according to a natural-language prompt
 * using Gemini native multimodal editing or OpenAI `/v1/images/edits`.
 */
export async function editImageMedia(
  params: {
    sourceImagePath: string;
    prompt: string;
    outputPath: string;
    aspectRatio?: MediaAspectRatio;
    providerOverride?: "auto" | "gemini" | "openai";
    modelOverride?: string;
    signal: AbortSignal;
  },
  deps: MediaGenerationRuntimeDeps = {},
): Promise<GenerateImageResult> {
  const prompt = params.prompt.trim();
  if (!prompt) throw new Error("prompt cannot be empty.");

  const loaded = loadReferenceImages([params.sourceImagePath]);
  const selectedRaw = params.providerOverride ?? deps.serverSettings?.mediaImageProvider ?? "auto";
  const selected: "auto" | "gemini" | "openai" = selectedRaw === "openai-compatible" ? "auto" : selectedRaw;
  const candidates: Array<"gemini" | "openai"> = selected === "auto" ? ["gemini", "openai"] : [selected];
  const fetchFn = deps.fetchFn ?? safePublicFetch;
  const localFetchFn = deps.localFetchFn ?? fetch;

  let lastError: string | undefined;
  for (const provider of candidates) {
    const isExplicit = selected !== "auto";
    const apiKey = resolveImageApiKey(provider, deps, isExplicit);
    if (!apiKey) {
      if (isExplicit) {
        throw new Error(`Image edit provider "${provider}" has no API key configured.`);
      }
      continue;
    }

    const defaultModel = provider === "gemini" ? DEFAULT_GEMINI_IMAGE_MODEL : DEFAULT_OPENAI_IMAGE_MODEL;
    const configuredModel = params.modelOverride?.trim() || deps.serverSettings?.mediaImageModel?.trim();
    const model =
      provider === "gemini" && configuredModel?.toLowerCase().startsWith("imagen")
        ? DEFAULT_GEMINI_IMAGE_MODEL
        : configuredModel || defaultModel;

    try {
      const out =
        provider === "gemini"
          ? await generateWithGemini({
              prompt,
              model,
              apiKey,
              count: 1,
              aspectRatio: params.aspectRatio,
              referenceImages: loaded,
              signal: params.signal,
              fetchFn,
            })
          : await editWithOpenAi({
              prompt,
              model,
              apiKey,
              sourceImagePath: params.sourceImagePath,
              aspectRatio: params.aspectRatio,
              signal: params.signal,
              localFetchFn,
            });
      const files = out.images.map((img, i) =>
        writeIndexedMediaFile(params.outputPath, i, out.images.length, img.bytes, img.mimeType),
      );
      return { providerUsed: provider, modelUsed: model, files, revisedPrompt: out.revisedPrompt };
    } catch (err) {
      lastError = `${provider}: ${err instanceof Error ? err.message : String(err)}`;
      if (isExplicit) throw err;
    }
  }

  throw new Error(
    lastError ??
      "No image editing provider is configured. Add a Gemini or OpenAI API key in Providers/Vault.",
  );
}

/**
 * Generates clean voiceover audio (MP3/WAV) directly via ElevenLabs or OpenAI TTS
 * and writes it to disk.
 */
export async function generateVoiceoverMedia(
  params: {
    text: string;
    outputPath: string;
    voiceId?: string;
    providerOverride?: MediaVoiceProvider;
    modelOverride?: string;
    format?: "mp3" | "wav";
    signal: AbortSignal;
  },
  deps: MediaGenerationRuntimeDeps = {},
): Promise<GenerateVoiceoverResult> {
  const text = params.text.trim();
  if (!text) throw new Error("text cannot be empty.");

  const selected: MediaVoiceProvider =
    params.providerOverride ?? deps.serverSettings?.mediaVoiceProvider ?? "auto";
  const candidates: ConcreteVoiceProvider[] = selected === "auto" ? ["elevenlabs", "openai"] : [selected];
  const fetchFn = deps.fetchFn ?? safePublicFetch;
  const format = params.format === "wav" ? "wav" : "mp3";

  let lastError: string | undefined;
  for (const provider of candidates) {
    const isExplicit = selected !== "auto";
    const apiKey = resolveVoiceApiKey(provider, deps, isExplicit);
    if (!apiKey) {
      if (isExplicit) {
        throw new Error(
          `Voiceover provider "${provider}" is selected, but no API key was found (save one in Vault/Providers or set ${provider === "elevenlabs" ? "ELEVENLABS_API_KEY" : "OPENAI_API_KEY"}).`,
        );
      }
      continue;
    }

    try {
      if (provider === "elevenlabs") {
        const model =
          params.modelOverride?.trim() ||
          deps.serverSettings?.mediaVoiceModel?.trim() ||
          DEFAULT_ELEVENLABS_MODEL;
        const voiceId =
          params.voiceId?.trim() || deps.serverSettings?.mediaVoiceId?.trim() || DEFAULT_ELEVENLABS_VOICE_ID;
        const outputFormat = format === "wav" ? "pcm_44100" : "mp3_44100_128";
        const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${outputFormat}`;
        const { response: res } = await fetchFn(endpoint, {
          method: "POST",
          allowHttp: false,
          headers: {
            "Content-Type": "application/json",
            Accept: format === "wav" ? "audio/wav" : "audio/mpeg",
            "xi-api-key": apiKey,
          },
          body: JSON.stringify({
            text,
            model_id: model,
          }),
          signal: params.signal,
        });
        if (!res.ok) {
          throw new Error(`ElevenLabs HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
        }
        const rawBytes = await readBinaryCapped(res);
        const bytes = format === "wav" ? wrapPcm16MonoToWav(rawBytes, 44_100) : rawBytes;
        const mimeType = format === "wav" ? "audio/wav" : "audio/mpeg";
        const file = writeIndexedMediaFile(params.outputPath, 0, 1, bytes, mimeType);
        return { providerUsed: "elevenlabs", modelUsed: model, voiceUsed: voiceId, file };
      }

      const model =
        params.modelOverride?.trim() ||
        deps.serverSettings?.mediaVoiceModel?.trim() ||
        DEFAULT_OPENAI_TTS_MODEL;
      const voice =
        params.voiceId?.trim() || deps.serverSettings?.mediaVoiceId?.trim() || DEFAULT_OPENAI_TTS_VOICE;
      const { response: res } = await fetchFn("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        allowHttp: false,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          voice,
          input: text,
          response_format: format,
        }),
        signal: params.signal,
      });
      if (!res.ok) {
        throw new Error(`OpenAI TTS HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
      }
      const bytes = await readBinaryCapped(res);
      const mimeType = format === "wav" ? "audio/wav" : "audio/mpeg";
      const file = writeIndexedMediaFile(params.outputPath, 0, 1, bytes, mimeType);
      return { providerUsed: "openai", modelUsed: model, voiceUsed: voice, file };
    } catch (err) {
      lastError = `${provider}: ${err instanceof Error ? err.message : String(err)}`;
      if (isExplicit) throw err;
    }
  }

  throw new Error(
    lastError ??
      "No voiceover provider is configured. Add an ElevenLabs key in Vault/env or configure OpenAI in Providers.",
  );
}
