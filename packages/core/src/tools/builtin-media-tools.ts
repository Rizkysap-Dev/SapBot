import { basename } from "node:path";
import type { MediaImageProvider, MediaVoiceProvider } from "@sapbot/contracts";
import {
  editImageMedia,
  generateImageMedia,
  generateVoiceoverMedia,
  type MediaAspectRatio,
} from "../services/media-generation.js";
import type { BuiltinTool, BuiltinToolDeps } from "./builtin-types.js";
import { resolveAuthorizedPath } from "./tool-security.js";

const VALID_ASPECT_RATIOS = new Set<MediaAspectRatio>(["1:1", "9:16", "16:9", "4:3", "3:4"]);

function parseAspectRatio(raw: unknown): MediaAspectRatio | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim() as MediaAspectRatio;
  return VALID_ASPECT_RATIOS.has(trimmed) ? trimmed : undefined;
}

function defaultMediaRelPath(prefix: string, ext: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `media/${prefix}-${stamp}${ext}`;
}

export function createMediaTools(deps: BuiltinToolDeps): BuiltinTool[] {
  return [
    {
      name: "generate_image",
      description:
        "Generate 1-4 high-quality images directly via configured media APIs (Gemini Nano Banana / Imagen, OpenAI gpt-image-1, or OpenAI-compatible Flux) without slow browser automation. Optionally pass workspace/Shared referenceImages for consistent product or character styling. Saves images to workspace or Shared/ and attaches previews automatically.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description: "Detailed visual prompt describing the image to generate.",
          },
          outputPath: {
            type: "string",
            description:
              "Optional output file path relative to workspace or Shared/ (defaults to media/image-<timestamp>.png).",
          },
          aspectRatio: {
            type: "string",
            enum: ["1:1", "9:16", "16:9", "4:3", "3:4"],
            description: "Target aspect ratio (e.g. '9:16' for vertical Reels/TikTok, '1:1' for square).",
          },
          count: {
            type: "number",
            description: "Number of images to generate (1-4, default 1).",
          },
          referenceImages: {
            type: "array",
            items: { type: "string" },
            description:
              "Optional up to 4 existing workspace/Shared image paths to use as visual references (supported by Gemini native image models).",
          },
          provider: {
            type: "string",
            enum: ["auto", "gemini", "openai", "openai-compatible"],
            description: "Optional provider override; defaults to Server Settings.",
          },
          model: {
            type: "string",
            description:
              "Optional model override (e.g. 'gemini-2.5-flash-image', 'imagen-3.0-generate-002', 'gpt-image-1').",
          },
          attach: {
            type: "boolean",
            description: "Attach generated image(s) directly to the response card (default true).",
          },
        },
        required: ["prompt"],
      },
      execute: async (args, ctx) => {
        const prompt = String(args.prompt ?? "").trim();
        if (!prompt) throw new Error("prompt cannot be empty.");
        const rawOut =
          typeof args.outputPath === "string" && args.outputPath.trim()
            ? args.outputPath.trim()
            : defaultMediaRelPath("image", ".png");
        const resolvedOut = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          rawOut,
          "write",
        );

        const rawRefs = Array.isArray(args.referenceImages)
          ? args.referenceImages.map((p) => String(p ?? "").trim()).filter(Boolean)
          : [];
        const resolvedRefs = rawRefs.map((p) =>
          resolveAuthorizedPath(ctx.agent, deps.workspaceManager.sharedRoot, p, "read"),
        );

        const providerOverride =
          typeof args.provider === "string" && args.provider.trim()
            ? (args.provider.trim() as MediaImageProvider)
            : undefined;
        const modelOverride =
          typeof args.model === "string" && args.model.trim() ? args.model.trim() : undefined;
        const count = typeof args.count === "number" ? args.count : 1;
        const attach = args.attach !== false;

        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(90_000)]);
        const result = await generateImageMedia(
          {
            prompt,
            outputPath: resolvedOut,
            aspectRatio: parseAspectRatio(args.aspectRatio),
            count,
            referenceImagePaths: resolvedRefs,
            providerOverride,
            modelOverride,
            signal,
          },
          {
            db: deps.db,
            serverSettings: ctx.serverSettings,
            agentId: ctx.agent.id,
          },
        );

        if (attach) {
          result.files.forEach((f, idx) => {
            ctx.addAttachment({
              id: `media_img_${Date.now()}_${idx}`,
              name: basename(f.path),
              path: f.path,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
            });
          });
        }

        return JSON.stringify(result, null, 2);
      },
    },
    {
      name: "edit_image",
      description:
        "Edit an existing image from the workspace or Shared/ folder using a natural-language instruction via Gemini native multimodal editing or OpenAI image edits. Saves the edited image and attaches it automatically.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          sourcePath: {
            type: "string",
            description: "Path to the existing image inside workspace or Shared/.",
          },
          prompt: {
            type: "string",
            description:
              "Editing instruction (e.g. 'Replace background with warm kitchen counter lighting').",
          },
          outputPath: {
            type: "string",
            description:
              "Optional output file path relative to workspace or Shared/ (defaults to media/edited-<timestamp>.png).",
          },
          aspectRatio: {
            type: "string",
            enum: ["1:1", "9:16", "16:9", "4:3", "3:4"],
          },
          provider: {
            type: "string",
            enum: ["auto", "gemini", "openai"],
          },
          model: { type: "string" },
          attach: { type: "boolean" },
        },
        required: ["sourcePath", "prompt"],
      },
      execute: async (args, ctx) => {
        const rawSource = String(args.sourcePath ?? "").trim();
        if (!rawSource) throw new Error("sourcePath is required.");
        const resolvedSource = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          rawSource,
          "read",
        );

        const prompt = String(args.prompt ?? "").trim();
        if (!prompt) throw new Error("prompt cannot be empty.");

        const rawOut =
          typeof args.outputPath === "string" && args.outputPath.trim()
            ? args.outputPath.trim()
            : defaultMediaRelPath("edited", ".png");
        const resolvedOut = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          rawOut,
          "write",
        );

        const providerOverride =
          args.provider === "gemini" || args.provider === "openai" || args.provider === "auto"
            ? args.provider
            : undefined;
        const modelOverride =
          typeof args.model === "string" && args.model.trim() ? args.model.trim() : undefined;
        const attach = args.attach !== false;

        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(90_000)]);
        const result = await editImageMedia(
          {
            sourceImagePath: resolvedSource,
            prompt,
            outputPath: resolvedOut,
            aspectRatio: parseAspectRatio(args.aspectRatio),
            providerOverride,
            modelOverride,
            signal,
          },
          {
            db: deps.db,
            serverSettings: ctx.serverSettings,
            agentId: ctx.agent.id,
          },
        );

        if (attach) {
          result.files.forEach((f, idx) => {
            ctx.addAttachment({
              id: `media_edit_${Date.now()}_${idx}`,
              name: basename(f.path),
              path: f.path,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
            });
          });
        }

        return JSON.stringify(result, null, 2);
      },
    },
    {
      name: "generate_voiceover",
      description:
        "Synthesize natural voiceover audio (MP3 or WAV) directly from a script using ElevenLabs or OpenAI TTS. Saves audio to workspace or Shared/ and attaches it automatically.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "Spoken script text to synthesize into voiceover audio.",
          },
          outputPath: {
            type: "string",
            description:
              "Optional output audio path relative to workspace or Shared/ (defaults to media/voiceover-<timestamp>.mp3).",
          },
          voiceId: {
            type: "string",
            description:
              "Optional voice ID (ElevenLabs voice ID or OpenAI voice name like 'nova', 'coral', 'alloy', 'onyx').",
          },
          provider: {
            type: "string",
            enum: ["auto", "elevenlabs", "openai"],
          },
          model: {
            type: "string",
            description: "Optional TTS model override (e.g. 'eleven_flash_v2_5', 'gpt-4o-mini-tts').",
          },
          format: {
            type: "string",
            enum: ["mp3", "wav"],
          },
          attach: { type: "boolean" },
        },
        required: ["text"],
      },
      execute: async (args, ctx) => {
        const text = String(args.text ?? "").trim();
        if (!text) throw new Error("text cannot be empty.");
        const format = args.format === "wav" ? "wav" : "mp3";
        const rawOut =
          typeof args.outputPath === "string" && args.outputPath.trim()
            ? args.outputPath.trim()
            : defaultMediaRelPath("voiceover", `.${format}`);
        const resolvedOut = resolveAuthorizedPath(
          ctx.agent,
          deps.workspaceManager.sharedRoot,
          rawOut,
          "write",
        );

        const providerOverride =
          typeof args.provider === "string" && args.provider.trim()
            ? (args.provider.trim() as MediaVoiceProvider)
            : undefined;
        const modelOverride =
          typeof args.model === "string" && args.model.trim() ? args.model.trim() : undefined;
        const voiceId =
          typeof args.voiceId === "string" && args.voiceId.trim() ? args.voiceId.trim() : undefined;
        const attach = args.attach !== false;

        const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(60_000)]);
        const result = await generateVoiceoverMedia(
          {
            text,
            outputPath: resolvedOut,
            voiceId,
            providerOverride,
            modelOverride,
            format,
            signal,
          },
          {
            db: deps.db,
            serverSettings: ctx.serverSettings,
            agentId: ctx.agent.id,
          },
        );

        if (attach) {
          ctx.addAttachment({
            id: `media_vo_${Date.now()}`,
            name: basename(result.file.path),
            path: result.file.path,
            mimeType: result.file.mimeType,
            sizeBytes: result.file.sizeBytes,
          });
        }

        return JSON.stringify(result, null, 2);
      },
    },
  ];
}
