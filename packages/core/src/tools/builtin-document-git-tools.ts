import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path, { extname } from "node:path";
import { promisify } from "node:util";
import { extractZipArchive } from "../services/instance-transfer.js";
import { extractTextFromPdfFile } from "../services/knowledge-rag-service.js";
import { runAppleVisionOcr } from "../services/screen-context.js";
import type { BuiltinTool, BuiltinToolDeps } from "./builtin-types.js";
import { safePublicFetch } from "./network-security.js";
import { redactSecretsFromText } from "./secret-redaction.js";
import { resolveAuthorizedPath } from "./tool-security.js";

const execFileAsync = promisify(execFile);

const MAX_DOCUMENT_FILE_BYTES = 25 * 1024 * 1024;
const MAX_RSS_RESPONSE_BYTES = 2 * 1024 * 1024;

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".heic", ".tif", ".tiff", ".bmp"]);
const PLAIN_TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".mdx",
  ".csv",
  ".tsv",
  ".json",
  ".jsonl",
  ".yaml",
  ".yml",
  ".xml",
  ".html",
  ".htm",
  ".log",
  ".ini",
  ".toml",
  ".sql",
]);

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(Number.parseInt(hex, 16)));
}

function stripXmlTags(raw: string): string {
  const unwrapped = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return decodeXmlEntities(unwrapped.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function extractTextFromDocxBuffer(buf: Buffer): string {
  const files = extractZipArchive(buf, {
    maxEntries: 500,
    maxEntryBytes: 15 * 1024 * 1024,
    maxTotalBytes: 30 * 1024 * 1024,
  });
  const docXml = files.get("word/document.xml")?.toString("utf8");
  if (!docXml) {
    throw new Error("Invalid DOCX archive: missing word/document.xml.");
  }
  const paragraphs = docXml
    .split(/<\/w:p>/i)
    .map((chunk) =>
      decodeXmlEntities(
        chunk
          .replace(/<w:tab\b[^>]*\/>/gi, "\t")
          .replace(/<w:br\b[^>]*\/>/gi, "\n")
          .replace(/<[^>]+>/g, ""),
      ).trim(),
    )
    .filter(Boolean);
  return paragraphs.join("\n\n");
}

export function extractTextFromXlsxBuffer(buf: Buffer): string {
  const files = extractZipArchive(buf, {
    maxEntries: 500,
    maxEntryBytes: 15 * 1024 * 1024,
    maxTotalBytes: 30 * 1024 * 1024,
  });
  const sharedStrings: string[] = [];
  const sharedXml = files.get("xl/sharedStrings.xml")?.toString("utf8");
  if (sharedXml) {
    for (const match of sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)) {
      const inner = match[1] ?? "";
      const textParts = Array.from(inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)).map((m) =>
        decodeXmlEntities(m[1] ?? ""),
      );
      sharedStrings.push(textParts.join(""));
    }
  }

  const sheetEntries = Array.from(files.entries())
    .filter(([name]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));

  if (sheetEntries.length === 0) {
    throw new Error("Invalid XLSX archive: no worksheet XML entries found.");
  }

  const sections: string[] = [];
  for (const [sheetName, sheetBuf] of sheetEntries.slice(0, 12)) {
    const xml = sheetBuf.toString("utf8");
    const rows: string[] = [];
    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
      const rowXml = rowMatch[1] ?? "";
      const cells: string[] = [];
      for (const cellMatch of rowXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)) {
        const attrs = cellMatch[1] ?? "";
        const body = cellMatch[2] ?? "";
        const typeMatch = attrs.match(/\bt="([^"]+)"/i);
        const cellType = typeMatch?.[1] ?? "";
        if (cellType === "inlineStr") {
          const tMatch = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/i);
          cells.push(decodeXmlEntities(tMatch?.[1] ?? ""));
        } else {
          const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i);
          const rawVal = decodeXmlEntities(vMatch?.[1] ?? "");
          if (cellType === "s") {
            const idx = Number.parseInt(rawVal, 10);
            cells.push(Number.isFinite(idx) ? (sharedStrings[idx] ?? rawVal) : rawVal);
          } else {
            cells.push(rawVal);
          }
        }
      }
      if (cells.some((c) => c.trim().length > 0)) {
        rows.push(cells.join("\t"));
      }
      if (rows.length >= 250) break;
    }
    const label = path.basename(sheetName, ".xml");
    sections.push(`## ${label}\n${rows.join("\n")}`);
  }
  return sections.join("\n\n");
}

export function extractTextFromPptxBuffer(buf: Buffer): string {
  const files = extractZipArchive(buf, {
    maxEntries: 800,
    maxEntryBytes: 15 * 1024 * 1024,
    maxTotalBytes: 30 * 1024 * 1024,
  });
  const slides = Array.from(files.entries())
    .filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  if (slides.length === 0) {
    throw new Error("Invalid PPTX archive: no slide XML entries found.");
  }
  return slides
    .slice(0, 60)
    .map(([name, slideBuf], idx) => {
      const xml = slideBuf.toString("utf8");
      const texts = Array.from(xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi))
        .map((m) => decodeXmlEntities(m[1] ?? "").trim())
        .filter(Boolean);
      const slideLabel = path.basename(name, ".xml");
      return `## Slide ${idx + 1} (${slideLabel})\n${texts.join("\n")}`;
    })
    .join("\n\n");
}

export interface ParsedFeedItem {
  title: string;
  link: string;
  publishedAt: string;
  author: string;
  summary: string;
}

export interface ParsedFeedResult {
  format: "rss" | "atom";
  feedTitle: string;
  feedLink: string;
  items: ParsedFeedItem[];
}

function readTagValue(block: string, tagNames: readonly string[]): string {
  for (const tag of tagNames) {
    const regex = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
    const match = block.match(regex);
    if (match?.[1]) {
      return stripXmlTags(match[1]);
    }
  }
  return "";
}

export function parseRssOrAtomFeed(xml: string, limit = 15): ParsedFeedResult {
  const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
  const isAtom = /<feed(?:\s[^>]*)?>/i.test(xml) && /<entry(?:\s[^>]*)?>/i.test(xml);

  if (isAtom) {
    const headerPart = xml.split(/<entry(?:\s[^>]*)?>/i)[0] ?? "";
    const feedTitle = readTagValue(headerPart, ["title"]);
    const feedLinkMatch = headerPart.match(/<link[^>]+href="([^"]+)"/i);
    const items: ParsedFeedItem[] = [];
    for (const entryMatch of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) {
      if (items.length >= safeLimit) break;
      const entry = entryMatch[1] ?? "";
      const linkMatch =
        entry.match(/<link[^>]+rel="alternate"[^>]+href="([^"]+)"/i) ??
        entry.match(/<link[^>]+href="([^"]+)"/i);
      const authorBlock = entry.match(/<author(?:\s[^>]*)?>([\s\S]*?)<\/author>/i)?.[1] ?? "";
      items.push({
        title: readTagValue(entry, ["title"]),
        link: decodeXmlEntities(linkMatch?.[1] ?? ""),
        publishedAt: readTagValue(entry, ["published", "updated"]),
        author: readTagValue(authorBlock, ["name"]) || readTagValue(entry, ["dc:creator"]),
        summary: readTagValue(entry, ["summary", "content"]).slice(0, 600),
      });
    }
    return {
      format: "atom",
      feedTitle,
      feedLink: decodeXmlEntities(feedLinkMatch?.[1] ?? ""),
      items,
    };
  }

  const headerPart = xml.split(/<item(?:\s[^>]*)?>/i)[0] ?? "";
  const feedTitle = readTagValue(headerPart, ["title"]);
  const feedLink = readTagValue(headerPart, ["link"]);
  const items: ParsedFeedItem[] = [];
  for (const itemMatch of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    if (items.length >= safeLimit) break;
    const item = itemMatch[1] ?? "";
    items.push({
      title: readTagValue(item, ["title"]),
      link: readTagValue(item, ["link", "guid"]),
      publishedAt: readTagValue(item, ["pubDate", "dc:date", "published", "updated"]),
      author: readTagValue(item, ["dc:creator", "author"]),
      summary: readTagValue(item, ["description", "content:encoded", "summary"]).slice(0, 600),
    });
  }
  return {
    format: "rss",
    feedTitle,
    feedLink,
    items,
  };
}

export function createDocumentAndGitTools(deps: BuiltinToolDeps): BuiltinTool[] {
  return [
    {
      name: "read_document",
      description:
        "Extract readable text and metadata from PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), CSV/TXT/Markdown, or images (via on-device OCR on macOS) inside authorized folders.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "File path relative to workspace or authorized absolute path.",
          },
          offset: { type: "number", description: "Optional character offset for pagination (default 0)." },
          maxChars: {
            type: "number",
            description: "Maximum characters to return (500-40000, default 16000).",
          },
        },
        required: ["path"],
      },
      execute: async (args, ctx) => {
        const rawPath = String(args.path ?? "").trim();
        if (!rawPath) throw new Error("Document path is required.");
        const resolved = resolveAuthorizedPath(ctx.agent, deps.workspaceManager.sharedRoot, rawPath, "read");
        if (!existsSync(resolved)) {
          throw new Error(`Document not found: ${rawPath}`);
        }
        const st = statSync(resolved);
        if (!st.isFile()) {
          throw new Error(`Path is not a regular file: ${rawPath}`);
        }
        if (st.size > MAX_DOCUMENT_FILE_BYTES) {
          throw new Error(`Document exceeds 25 MB limit (${(st.size / (1024 * 1024)).toFixed(1)} MB).`);
        }

        const ext = extname(resolved).toLowerCase();
        let format = ext.replace(/^\./, "") || "text";
        let extracted = "";

        if (ext === ".pdf") {
          const buf = readFileSync(resolved);
          extracted = await extractTextFromPdfFile(resolved, buf);
          format = "pdf";
        } else if (ext === ".docx") {
          extracted = extractTextFromDocxBuffer(readFileSync(resolved));
          format = "docx";
        } else if (ext === ".xlsx") {
          extracted = extractTextFromXlsxBuffer(readFileSync(resolved));
          format = "xlsx";
        } else if (ext === ".pptx") {
          extracted = extractTextFromPptxBuffer(readFileSync(resolved));
          format = "pptx";
        } else if (IMAGE_EXTENSIONS.has(ext)) {
          format = "image-ocr";
          if (process.platform !== "darwin") {
            throw new Error(
              "Image OCR inside read_document is available on macOS hosts (or via Mac Node). Pass a PDF/DOCX/XLSX/text file on Linux.",
            );
          }
          const ocr = await runAppleVisionOcr(resolved);
          extracted = ocr.text;
        } else if (PLAIN_TEXT_EXTENSIONS.has(ext) || !ext) {
          extracted = readFileSync(resolved, "utf8");
          format = ext ? ext.slice(1) : "text";
        } else {
          throw new Error(
            `Unsupported document extension "${ext}". Supported: .pdf, .docx, .xlsx, .pptx, .csv, .txt, .md, .json, and images on macOS.`,
          );
        }

        const safeText = redactSecretsFromText(extracted);
        const offset = Math.max(0, Math.trunc(Number(args.offset ?? 0) || 0));
        const maxChars = Math.min(
          40_000,
          Math.max(500, Math.trunc(Number(args.maxChars ?? 16_000) || 16_000)),
        );
        const slice = safeText.slice(offset, offset + maxChars);
        const hasMore = offset + slice.length < safeText.length;

        return JSON.stringify(
          {
            path: resolved,
            format,
            sizeBytes: st.size,
            totalChars: safeText.length,
            offset,
            returnedChars: slice.length,
            hasMore,
            ...(hasMore ? { nextOffset: offset + slice.length } : {}),
            content: slice,
          },
          null,
          2,
        );
      },
    },
    {
      name: "fetch_rss_feed",
      description:
        "Fetch and parse a public RSS 2.0 or Atom feed URL into structured articles (title, link, date, author, summary) with SSRF protection.",
      risk: "external",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Public http:// or https:// RSS/Atom feed URL." },
          limit: {
            type: "number",
            description: "Maximum number of feed items to return (1-50, default 15).",
          },
        },
        required: ["url"],
      },
      execute: async (args, ctx) => {
        const rawUrl = String(args.url ?? "").trim();
        if (!rawUrl) throw new Error("Feed URL is required.");
        const limit = Number(args.limit ?? 15);
        const { response, finalUrl } = await safePublicFetch(rawUrl, {
          allowHttp: true,
          headers: {
            Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
            "User-Agent": "SapBot-FeedReader/1.0",
          },
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(15_000)]),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw new Error(`Feed fetch failed with HTTP ${response.status} (${finalUrl}).`);
        }
        const reader = response.body?.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        if (reader) {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              total += value.byteLength;
              if (total > MAX_RSS_RESPONSE_BYTES) {
                await reader.cancel().catch(() => {});
                throw new Error("RSS/Atom feed response exceeded 2 MB limit.");
              }
              chunks.push(value);
            }
          }
        }
        const xml = Buffer.concat(chunks).toString("utf8");
        const parsed = parseRssOrAtomFeed(xml, limit);
        return JSON.stringify(
          {
            url: finalUrl,
            format: parsed.format,
            feedTitle: parsed.feedTitle,
            feedLink: parsed.feedLink,
            itemCount: parsed.items.length,
            items: parsed.items,
          },
          null,
          2,
        );
      },
    },
    {
      name: "git_status_diff",
      description:
        "Inspect Git repository status, active branch, recent commits, and bounded unified diff (staged or unstaged) inside an authorized folder.",
      risk: "read",
      parameters: {
        type: "object",
        properties: {
          cwd: {
            type: "string",
            description: "Optional repository directory (defaults to agent workspace).",
          },
          staged: {
            type: "boolean",
            description: "When true, inspect staged diff (`git diff --cached`).",
          },
          path: {
            type: "string",
            description: "Optional relative file/folder filter for git diff.",
          },
          logLimit: {
            type: "number",
            description: "Number of recent commits to include (0-20, default 5).",
          },
          maxDiffChars: {
            type: "number",
            description: "Max diff characters to return (500-30000, default 12000).",
          },
        },
      },
      execute: async (args, ctx) => {
        const targetDir = args.cwd
          ? resolveAuthorizedPath(ctx.agent, deps.workspaceManager.sharedRoot, String(args.cwd), "read")
          : ctx.agent.workspacePath;
        const staged = Boolean(args.staged);
        const pathFilter = typeof args.path === "string" ? args.path.trim() : "";
        if (pathFilter && (pathFilter.startsWith("-") || pathFilter.includes("\0"))) {
          throw new Error("Invalid git path filter.");
        }
        const logLimit = Math.min(20, Math.max(0, Math.trunc(Number(args.logLimit ?? 5) || 0)));
        const maxDiffChars = Math.min(
          30_000,
          Math.max(500, Math.trunc(Number(args.maxDiffChars ?? 12_000) || 12_000)),
        );

        const runGit = async (gitArgs: string[]): Promise<string> => {
          const { stdout } = await execFileAsync("git", gitArgs, {
            cwd: targetDir,
            timeout: 10_000,
            maxBuffer: 4 * 1024 * 1024,
            signal: ctx.signal,
          });
          return stdout;
        };

        const branch = (await runGit(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
        const statusShort = (await runGit(["status", "--short"])).trim();
        const recentCommits =
          logLimit > 0
            ? (await runGit(["log", `-n`, String(logLimit), "--oneline"])).trim().split("\n").filter(Boolean)
            : [];
        const diffArgs = ["diff", ...(staged ? ["--cached"] : []), "--stat"];
        const diffFullArgs = ["diff", ...(staged ? ["--cached"] : [])];
        if (pathFilter) {
          diffArgs.push("--", pathFilter);
          diffFullArgs.push("--", pathFilter);
        }
        const diffStat = (await runGit(diffArgs)).trim();
        const rawDiff = redactSecretsFromText(await runGit(diffFullArgs));
        const truncated = rawDiff.length > maxDiffChars;

        return JSON.stringify(
          {
            cwd: targetDir,
            branch,
            staged,
            clean: statusShort.length === 0,
            status: statusShort ? statusShort.split("\n") : [],
            recentCommits,
            diffStat,
            diffTruncated: truncated,
            diff: truncated ? `${rawDiff.slice(0, maxDiffChars)}\n... [truncated]` : rawDiff,
          },
          null,
          2,
        );
      },
    },
    {
      name: "apply_patch",
      description:
        "Atomically apply one or more exact search-and-replace hunks to a file inside an authorized folder. Validates every hunk before writing so partial broken edits never occur.",
      risk: "write",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Target file path." },
          hunks: {
            type: "array",
            description: "Ordered list of exact find/replace hunks to apply atomically.",
            items: {
              type: "object",
              properties: {
                find: { type: "string", description: "Exact existing text to match." },
                replace: { type: "string", description: "Replacement text." },
                replaceAll: {
                  type: "boolean",
                  description: "Replace all occurrences instead of requiring a unique match.",
                },
              },
              required: ["find", "replace"],
            },
          },
        },
        required: ["path", "hunks"],
      },
      execute: async (args, ctx) => {
        const rawPath = String(args.path ?? "").trim();
        if (!rawPath) throw new Error("Target file path is required.");
        const rawHunks = Array.isArray(args.hunks) ? args.hunks : Array.isArray(args.edits) ? args.edits : [];
        if (rawHunks.length === 0) {
          throw new Error("At least one patch hunk ({ find, replace }) is required.");
        }

        const resolved = resolveAuthorizedPath(ctx.agent, deps.workspaceManager.sharedRoot, rawPath, "write");
        if (!existsSync(resolved)) {
          throw new Error(`Target file not found: ${rawPath}`);
        }
        const original = readFileSync(resolved, "utf8");
        let next = original;
        let totalReplacements = 0;

        for (let i = 0; i < rawHunks.length; i += 1) {
          const item = rawHunks[i] as Record<string, unknown> | undefined;
          const find = typeof item?.find === "string" ? item.find : "";
          const replace = typeof item?.replace === "string" ? item.replace : "";
          const replaceAll = Boolean(item?.replaceAll);
          if (!find) {
            throw new Error(`Hunk #${i + 1} has an empty "find" string.`);
          }
          const firstIdx = next.indexOf(find);
          if (firstIdx === -1) {
            throw new Error(
              `Hunk #${i + 1} target text was not found in ${rawPath}. No changes were written.`,
            );
          }
          if (!replaceAll) {
            const secondIdx = next.indexOf(find, firstIdx + find.length);
            if (secondIdx !== -1) {
              throw new Error(
                `Hunk #${i + 1} matched multiple locations in ${rawPath}. Provide more surrounding context or set replaceAll: true. No changes were written.`,
              );
            }
            next = `${next.slice(0, firstIdx)}${replace}${next.slice(firstIdx + find.length)}`;
            totalReplacements += 1;
          } else {
            const parts = next.split(find);
            totalReplacements += parts.length - 1;
            next = parts.join(replace);
          }
        }

        writeFileSync(resolved, next, "utf8");
        const beforeLines = original.split("\n").length;
        const afterLines = next.split("\n").length;
        return JSON.stringify(
          {
            ok: true,
            path: resolved,
            hunksApplied: rawHunks.length,
            replacements: totalReplacements,
            beforeLines,
            afterLines,
            lineDelta: afterLines - beforeLines,
          },
          null,
          2,
        );
      },
    },
  ];
}
