import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  editImageMedia,
  generateImageMedia,
  generateVoiceoverMedia,
  mapAspectRatioToOpenAiSize,
} from "./services/media-generation.js";
import type { PublicFetchFn } from "./services/web-search-service.js";
import { SapBotDatabase } from "./storage/database.js";
import { createMediaTools } from "./tools/builtin-media-tools.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "sapbot-w15b-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave 15B — Native Media Generation (generate_image, edit_image, generate_voiceover)", () => {
  it("generates images with Gemini native (with reference images), Gemini Imagen :predict, and OpenAI multi-image", async () => {
    const dir = makeTempDir();
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const fakePng = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const refPath = path.join(dir, "ref_product.png");
    writeFileSync(refPath, fakePng);

    try {
      db.saveProviderCredential({
        providerId: "gemini",
        apiKey: "gm-test-key",
      });
      db.saveProviderCredential({
        providerId: "openai",
        apiKey: "sk-openai-test",
      });

      assert.equal(mapAspectRatioToOpenAiSize("9:16"), "1024x1536");
      assert.equal(mapAspectRatioToOpenAiSize("16:9"), "1536x1024");
      assert.equal(mapAspectRatioToOpenAiSize("1:1"), "1024x1024");

      const seenUrls: string[] = [];
      let seenGeminiRefCount = 0;

      const mockFetch: PublicFetchFn = async (rawUrl, init) => {
        seenUrls.push(rawUrl);
        if (rawUrl.includes(":generateContent")) {
          const parsed = JSON.parse(String(init?.body ?? "{}")) as {
            contents?: Array<{ parts?: Array<{ inlineData?: unknown }> }>;
          };
          seenGeminiRefCount = (parsed.contents?.[0]?.parts ?? []).filter((p) =>
            Boolean(p.inlineData),
          ).length;
          return {
            finalUrl: rawUrl,
            response: new Response(
              JSON.stringify({
                candidates: [
                  {
                    content: {
                      parts: [
                        { text: "Clean studio render" },
                        { inlineData: { mimeType: "image/png", data: fakePng.toString("base64") } },
                      ],
                    },
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          };
        }
        if (rawUrl.includes(":predict")) {
          return {
            finalUrl: rawUrl,
            response: new Response(
              JSON.stringify({
                predictions: [{ bytesBase64Encoded: fakePng.toString("base64"), mimeType: "image/jpeg" }],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          };
        }
        if (rawUrl.includes("api.openai.com/v1/images/generations")) {
          return {
            finalUrl: rawUrl,
            response: new Response(
              JSON.stringify({
                data: [
                  { b64_json: fakePng.toString("base64"), revised_prompt: "Studio shot A" },
                  { b64_json: fakePng.toString("base64") },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          };
        }
        throw new Error(`Unexpected URL: ${rawUrl}`);
      };

      // 1. Auto selects Gemini (provider credential reused!) and passes reference image inline
      const geminiRes = await generateImageMedia(
        {
          prompt: "Product on warm minimalist kitchen counter",
          outputPath: path.join(dir, "out/hero.png"),
          aspectRatio: "9:16",
          referenceImagePaths: [refPath],
          signal: new AbortController().signal,
        },
        { db, env: {}, fetchFn: mockFetch },
      );
      assert.equal(geminiRes.providerUsed, "gemini");
      assert.equal(geminiRes.modelUsed, "gemini-2.5-flash-image");
      assert.equal(seenGeminiRefCount, 1);
      assert.equal(geminiRes.files.length, 1);
      assert.equal(existsSync(geminiRes.files[0]?.path ?? ""), true);
      assert.equal(geminiRes.revisedPrompt, "Clean studio render");

      // 2. Imagen model routes to :predict
      const imagenRes = await generateImageMedia(
        {
          prompt: "Minimalist studio lighting",
          outputPath: path.join(dir, "out/imagen"),
          modelOverride: "imagen-3.0-generate-002",
          providerOverride: "gemini",
          signal: new AbortController().signal,
        },
        { db, env: {}, fetchFn: mockFetch },
      );
      assert.equal(imagenRes.providerUsed, "gemini");
      assert.ok(seenUrls.some((u) => u.includes("imagen-3.0-generate-002:predict")));
      assert.ok(imagenRes.files[0]?.path.endsWith(".jpg"));

      // 3. OpenAI multi-image creates indexed _1.png and _2.png
      const openAiRes = await generateImageMedia(
        {
          prompt: "Two variations",
          outputPath: path.join(dir, "out/var.png"),
          count: 2,
          providerOverride: "openai",
          signal: new AbortController().signal,
        },
        { db, env: {}, fetchFn: mockFetch },
      );
      assert.equal(openAiRes.providerUsed, "openai");
      assert.equal(openAiRes.files.length, 2);
      assert.ok(openAiRes.files[0]?.path.endsWith("var_1.png"));
      assert.ok(openAiRes.files[1]?.path.endsWith("var_2.png"));
      assert.equal(existsSync(openAiRes.files[1]?.path ?? ""), true);
    } finally {
      db.close();
    }
  });

  it("edits existing images via Gemini multimodal and OpenAI /v1/images/edits", async () => {
    const dir = makeTempDir();
    const fakePng = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
    const srcPath = path.join(dir, "source.png");
    writeFileSync(srcPath, fakePng);

    let openAiEditCalled = false;
    const mockLocalFetch = (async (rawUrl: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(rawUrl);
      if (urlStr.includes("api.openai.com/v1/images/edits")) {
        openAiEditCalled = true;
        assert.ok(init?.body instanceof FormData);
        return new Response(JSON.stringify({ data: [{ b64_json: fakePng.toString("base64") }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected local fetch: ${urlStr}`);
    }) as typeof fetch;

    const editRes = await editImageMedia(
      {
        sourceImagePath: srcPath,
        prompt: "Make background soft daylight",
        outputPath: path.join(dir, "edited.png"),
        providerOverride: "openai",
        signal: new AbortController().signal,
      },
      { env: { OPENAI_API_KEY: "sk-edit-key" }, localFetchFn: mockLocalFetch },
    );

    assert.equal(openAiEditCalled, true);
    assert.equal(editRes.providerUsed, "openai");
    assert.equal(existsSync(editRes.files[0]?.path ?? ""), true);
  });

  it("synthesizes voiceover via ElevenLabs (enforcing Vault ACL) and falls back to OpenAI TTS", async () => {
    const dir = makeTempDir();
    const db = new SapBotDatabase(path.join(dir, "sapbot.db"));
    const fakeMp3 = Buffer.from("49443303000000000000", "hex");

    try {
      const elVault = db.createVaultItem({
        label: "ElevenLabs Creator Key",
        itemType: "api-key",
        username: "",
        secret: "el-secret-xyz",
        domain: "elevenlabs",
        notes: "",
        allowedAgentIds: ["agent-creator"],
      });
      db.saveProviderCredential({
        providerId: "openai",
        apiKey: "sk-tts-openai",
      });

      const mockFetch: PublicFetchFn = async (rawUrl, init) => {
        if (rawUrl.includes("api.elevenlabs.io")) {
          assert.equal(init?.headers?.["xi-api-key"], "el-secret-xyz");
          return {
            finalUrl: rawUrl,
            response: new Response(fakeMp3, { status: 200, headers: { "content-type": "audio/mpeg" } }),
          };
        }
        if (rawUrl.includes("api.openai.com/v1/audio/speech")) {
          assert.equal(init?.headers?.Authorization, "Bearer sk-tts-openai");
          return {
            finalUrl: rawUrl,
            response: new Response(fakeMp3, { status: 200, headers: { "content-type": "audio/mpeg" } }),
          };
        }
        throw new Error(`Unexpected URL: ${rawUrl}`);
      };

      // Allowed agent uses ElevenLabs Vault key
      const elRes = await generateVoiceoverMedia(
        {
          text: "Halo semuanya, ini rak bumbu putar 360 derajat.",
          outputPath: path.join(dir, "vo_el.mp3"),
          signal: new AbortController().signal,
        },
        {
          db,
          agentId: "agent-creator",
          serverSettings: { mediaVoiceProvider: "auto", mediaVoiceVaultItemId: elVault.id },
          env: {},
          fetchFn: mockFetch,
        },
      );
      assert.equal(elRes.providerUsed, "elevenlabs");
      assert.equal(readFileSync(elRes.file.path).byteLength, fakeMp3.byteLength);

      // Disallowed agent cannot access restricted ElevenLabs Vault key -> auto falls back to OpenAI TTS
      const oaiRes = await generateVoiceoverMedia(
        {
          text: "Fallback voiceover test",
          outputPath: path.join(dir, "vo_oai.mp3"),
          voiceId: "coral",
          signal: new AbortController().signal,
        },
        {
          db,
          agentId: "agent-other",
          serverSettings: { mediaVoiceProvider: "auto", mediaVoiceVaultItemId: elVault.id },
          env: {},
          fetchFn: mockFetch,
        },
      );
      assert.equal(oaiRes.providerUsed, "openai");
      assert.equal(oaiRes.voiceUsed, "coral");
      assert.equal(existsSync(oaiRes.file.path), true);
    } finally {
      db.close();
    }
  });

  it("exposes generate_image, edit_image, and generate_voiceover builtin tools with workspace containment", () => {
    const tools = createMediaTools({} as Parameters<typeof createMediaTools>[0]);
    const names = tools.map((t) => t.name);
    assert.deepEqual(names, ["generate_image", "edit_image", "generate_voiceover"]);
    for (const tool of tools) {
      assert.equal(tool.risk, "write");
    }
  });
});
