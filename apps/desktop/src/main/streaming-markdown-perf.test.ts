import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { createRafScrollScheduler } from "../shared/composer-perf.js";
import {
  hasMarkdownReferenceDefinitions,
  partitionStreamingMarkdown,
  splitMarkdownIntoTopLevelBlocks,
  stripSpokenTags,
} from "../shared/streaming-markdown.js";

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

function renderMarkdownHtml(source: string): string {
  return renderToStaticMarkup(
    createElement(
      Markdown,
      {
        remarkPlugins: REMARK_PLUGINS,
        rehypePlugins: REHYPE_PLUGINS,
      },
      source,
    ),
  );
}

describe("Streaming Markdown & Render Layout Performance", () => {
  it("renders inline and display math with the same KaTeX package as the desktop stylesheet", () => {
    const fromDesktop = createRequire(import.meta.url);
    const fromPlugin = createRequire(fromDesktop.resolve("rehype-katex"));
    assert.equal(fromPlugin.resolve("katex"), fromDesktop.resolve("katex"));
    const html = renderMarkdownHtml("Inline $x^2$.\n\n$$\n\\frac{1}{2}\n$$");
    assert.match(html, /<msup>/);
    assert.match(html, /class="katex-display"/);
    assert.match(html, /<mfrac>/);
    assert.doesNotMatch(html, /katex-error/);
  });

  it("strips completed and trailing incomplete spoken directives safely", () => {
    assert.equal(stripSpokenTags("<spoken>Ringkasan suara</spoken>\n\n# Judul\nIsi"), "# Judul\nIsi");
    assert.equal(stripSpokenTags("Awal jawaban\n<spoken>masih mengalir"), "Awal jawaban");
    assert.equal(stripSpokenTags("<spoken>Hanya suara</spoken>"), "Hanya suara");
  });

  it("keeps fenced code blocks, display math, and loose/numbered lists intact when splitting", () => {
    const sample = [
      "# Overview",
      "",
      "Intro paragraph explaining the architecture cleanly with enough text to cross the split threshold.",
      "",
      "```ts",
      "export function add(a: number, b: number) {",
      "",
      "  return a + b;",
      "}",
      "```",
      "",
      "$$",
      "a^2 + b^2",
      "",
      "= c^2",
      "$$",
      "",
      "1. First numbered step with sufficient explanation.",
      "",
      "2. Second numbered step stays attached so numbering does not reset.",
      "",
      "Final summary paragraph after list.",
    ].join("\n");

    const blocks = splitMarkdownIntoTopLevelBlocks(sample, 100);
    assert.equal(blocks.length, 6);
    assert.equal(blocks[0], "# Overview");
    assert.ok(blocks[2]?.startsWith("```ts") && blocks[2]?.includes("\n\n  return a + b;"));
    assert.ok(blocks[3]?.startsWith("$$") && blocks[3]?.includes("\n\n= c^2"));
    assert.ok(
      blocks[4]?.includes("1. First numbered step") && blocks[4]?.includes("2. Second numbered step"),
    );
    assert.equal(blocks[5], "Final summary paragraph after list.");
  });

  it("does not split inline triple-backtick spans or unclosed streaming fences, and respects reference links", () => {
    const inlineAndUnclosed = [
      "Use ```inlineFn()``` inside prose paragraphs cleanly without triggering fence mode.",
      "",
      "More text to exceed the minimum length threshold for splitting into top-level blocks cleanly.",
      "",
      "```mermaid",
      "flowchart TD",
      "",
      "  A --> B",
    ].join("\n");

    const blocks = splitMarkdownIntoTopLevelBlocks(inlineAndUnclosed, 80);
    assert.equal(blocks.length, 3);
    assert.ok(blocks[2]?.startsWith("```mermaid") && blocks[2]?.includes("A --> B"));

    const refDoc = `${"A".repeat(400)}\n\nSee [docs][ref-1].\n\n[ref-1]: https://example.com`;
    assert.equal(hasMarkdownReferenceDefinitions(refDoc), true);
    assert.equal(splitMarkdownIntoTopLevelBlocks(refDoc, 100).length, 1);
  });

  it("keeps completed stableBlocks prefix-immutable during streaming and freezes blocks on blank separator", () => {
    const p1 = `First paragraph with enough prose content to cross the block split threshold cleanly. ${"word ".repeat(55)}`;
    const p2 = "Second paragraph starts streaming incrementally token by token.";
    const p3 = "Third paragraph arrives after second finishes.";

    const stage1 = partitionStreamingMarkdown(`${p1}\n\n`, true, 120);
    assert.equal(stage1.stableBlocks.length, 1);
    assert.equal(stage1.stableBlocks[0], p1.trim());
    assert.equal(stage1.tailBlock, "");

    const stage2 = partitionStreamingMarkdown(`${p1}\n\n${p2.slice(0, 20)}`, true, 120);
    assert.deepEqual(stage2.stableBlocks, stage1.stableBlocks);
    assert.equal(stage2.tailBlock, p2.slice(0, 20));

    const stage3 = partitionStreamingMarkdown(`${p1}\n\n${p2}\n\n${p3}`, true, 120);
    assert.equal(stage3.stableBlocks.length, 2);
    assert.equal(stage3.stableBlocks[0], stage1.stableBlocks[0]);
    assert.equal(stage3.stableBlocks[1], p2);
    assert.equal(stage3.tailBlock, p3);

    const openFenceWithBlank = `${p1}\n\n\`\`\`ts\nconst x = 1;\n\n`;
    const stage4 = partitionStreamingMarkdown(openFenceWithBlank, true, 120);
    assert.equal(stage4.stableBlocks.length, 1);
    assert.ok(stage4.tailBlock.startsWith("```ts"));
  });

  it("coalesces burst scroll requests to one rAF read/write and cancels cleanly on user scroll-up", () => {
    const origWindow = (globalThis as { window?: unknown }).window;
    const queued: Array<{ id: number; cb: FrameRequestCallback }> = [];
    const cancelled: number[] = [];
    let nextId = 1;

    (globalThis as { window?: unknown }).window = {
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        const id = nextId++;
        queued.push({ id, cb });
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        cancelled.push(id);
      },
    };

    try {
      const scheduler = createRafScrollScheduler();
      const fakeScroller = {
        isConnected: true,
        scrollHeight: 1400,
        scrollTop: 100,
      } as unknown as HTMLElement;
      let callbackCount = 0;

      for (let i = 0; i < 15; i += 1) {
        scheduler.schedule(fakeScroller, () => {
          callbackCount += 1;
        });
      }
      assert.equal(queued.length, 1, "15 burst requests in one frame must coalesce to 1 rAF");

      queued[0]?.cb(16);
      assert.equal(fakeScroller.scrollTop, 1400);
      assert.equal(callbackCount, 1);

      scheduler.schedule(fakeScroller);
      assert.equal(queued.length, 2);
      scheduler.cancel();
      assert.deepEqual(cancelled, [2]);
    } finally {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  });

  it("verifies structural render optimizations across desktop chat components", () => {
    const rendererRoot = path.resolve(import.meta.dirname, "../renderer/src");
    const appTsx = readFileSync(path.join(rendererRoot, "App.tsx"), "utf8");
    const chatView = readFileSync(path.join(rendererRoot, "components/chat/ChatWorkspaceView.tsx"), "utf8");
    const messageCard = readFileSync(path.join(rendererRoot, "components/chat/MessageCard.tsx"), "utf8");
    const markdownBody = readFileSync(path.join(rendererRoot, "components/MarkdownBody.tsx"), "utf8");
    const markdownCode = readFileSync(path.join(rendererRoot, "components/MarkdownCodeBlock.tsx"), "utf8");
    const sidebar = readFileSync(path.join(rendererRoot, "components/WorkspaceSidebar.tsx"), "utf8");
    const inspector = readFileSync(path.join(rendererRoot, "components/RightInspector.tsx"), "utf8");
    const appCss = readFileSync(path.join(rendererRoot, "styles/app.css"), "utf8");
    const streamHook = readFileSync(path.join(rendererRoot, "hooks/useWorkspaceStream.ts"), "utf8");
    const composerPerf = readFileSync(path.resolve(rendererRoot, "../../shared/composer-perf.ts"), "utf8");

    assert.equal(
      appTsx.includes("new ResizeObserver"),
      false,
      "App.tsx should delegate scroll ResizeObserver solely to ChatWorkspaceView",
    );
    assert.ok(appTsx.includes("setIsSendingMessage(true)"));
    assert.ok(appTsx.includes("isSendingMessage={isSendingMessage}"));
    assert.ok(chatView.includes("export const ChatWorkspaceView = memo("));
    assert.ok(chatView.includes("createRafScrollScheduler"));
    assert.ok(chatView.includes("sapbot-message-item"));
    assert.ok(chatView.includes("resolveChatThinkingAndQueueState"));
    assert.ok(chatView.includes("showPreStreamThinking"));
    assert.ok(chatView.includes('data-thinking-fallback="true"'));
    assert.ok(streamHook.includes("mergeLoadedThreadMessages"));
    assert.ok(composerPerf.includes("liveById"));
    assert.ok(messageCard.includes("isStreaming={isStreamingMessage}"));
    assert.equal(
      messageCard.includes('height: "auto"'),
      false,
      "StepsDrawerCard should not animate DOM height layout on toggle",
    );
    assert.ok(markdownBody.includes("partitionStreamingMarkdown"));
    assert.ok(markdownBody.includes("MarkdownStreamingContext.Provider"));
    assert.match(markdownCode, /useSyncExternalStore\(\s*subscribeThemeIsLight/);
    assert.equal(
      (markdownCode.match(/new MutationObserver/g) ?? []).length,
      1,
      "Only one shared MutationObserver should exist for theme detection",
    );
    assert.ok(markdownCode.includes("if (isBlockStreaming) return;"));
    assert.ok(sidebar.includes("export const WorkspaceSidebar = memo("));
    assert.ok(inspector.includes("export const RightInspector = memo("));
    assert.ok(appCss.includes("content-visibility: auto;"));
  });

  it("improves streaming Markdown parse throughput vs full-document re-parsing", () => {
    const blocks: string[] = [];
    for (let i = 1; i <= 14; i += 1) {
      blocks.push(
        `## Section ${i}\n\nDetailed engineering explanation paragraph ${i} with **bold**, \`inline_code\`, and [link](https://example.com/${i}). ${"metrics ".repeat(18)}`,
      );
      if (i % 4 === 0) {
        blocks.push(
          `\`\`\`ts\nexport function step${i}(input: number): number {\n  return input * ${i};\n}\n\`\`\``,
        );
      }
      if (i % 5 === 0) {
        blocks.push(`| Metric | Value |\n| --- | --- |\n| Latency ${i} | ${i * 12}ms |`);
      }
    }
    const fullDoc = blocks.join("\n\n");
    const chunkCount = 45;
    const stepSize = Math.ceil(fullDoc.length / chunkCount);

    // Warm up JIT & remark/rehype pipeline cleanly before measuring
    renderMarkdownHtml("## Warmup\n\n`ok`");

    // 1. Baseline: full re-parse from offset 0 on every chunk
    const baselineStart = performance.now();
    for (let len = stepSize; len <= fullDoc.length; len += stepSize) {
      renderMarkdownHtml(fullDoc.slice(0, len));
    }
    const baselineMs = performance.now() - baselineStart;

    // 2. Partitioned streaming: parse each finalized stableBlock ONCE + only tailBlock per chunk
    const blockHtmlCache = new Map<string, string>();
    const streamStart = performance.now();
    for (let len = stepSize; len <= fullDoc.length; len += stepSize) {
      const { stableBlocks, tailBlock } = partitionStreamingMarkdown(fullDoc.slice(0, len), true);
      for (const block of stableBlocks) {
        if (!blockHtmlCache.has(block)) {
          blockHtmlCache.set(block, renderMarkdownHtml(block));
        }
      }
      if (tailBlock) {
        renderMarkdownHtml(tailBlock);
      }
    }
    const streamMs = performance.now() - streamStart;

    console.info(
      `[Markdown Throughput Benchmark] docChars=${fullDoc.length}, chunks=${chunkCount}, baseline=${baselineMs.toFixed(1)}ms, partitioned=${streamMs.toFixed(1)}ms, speedup=${(baselineMs / Math.max(0.1, streamMs)).toFixed(2)}x`,
    );
    assert.ok(
      streamMs < baselineMs,
      `Expected partitioned streaming (${streamMs.toFixed(1)}ms) to beat full re-parse (${baselineMs.toFixed(1)}ms)`,
    );
  });
});
