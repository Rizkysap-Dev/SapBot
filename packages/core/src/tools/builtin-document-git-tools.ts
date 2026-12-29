import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path, { extname } from "node:path";
import { promisify } from "node:util";
import { extractZipArchive } from "../services/instance-transfer.js";
import { extractPdfDetailed } from "../services/knowledge-rag-service.js";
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

export interface Utf16SafeSliceResult {
  start: number;
  end: number;
  slice: string;
  hasMore: boolean;
  nextOffset?: number;
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

/**
 * Slices a string by UTF-16 offset/length without ever splitting a UTF-16 surrogate pair
 * (e.g., emojis or astral Unicode symbols) across pagination boundaries (SB-024).
 */
export function sliceUtf16Safe(text: string, rawOffset: number, rawMaxChars: number): Utf16SafeSliceResult {
  let start = Math.min(text.length, Math.max(0, Math.trunc(rawOffset) || 0));
  const maxChars = Math.max(1, Math.trunc(rawMaxChars) || 1);

  if (
    start > 0 &&
    start < text.length &&
    isLowSurrogate(text.charCodeAt(start)) &&
    isHighSurrogate(text.charCodeAt(start - 1))
  ) {
    start -= 1;
  }

  let end = Math.min(text.length, start + maxChars);
  if (
    end > start &&
    end < text.length &&
    isHighSurrogate(text.charCodeAt(end - 1)) &&
    isLowSurrogate(text.charCodeAt(end))
  ) {
    if (end - 1 > start) {
      end -= 1;
    } else {
      end += 1;
    }
  }

  const slice = text.slice(start, end);
  const hasMore = end < text.length;
  return {
    start,
    end,
    slice,
    hasMore,
    ...(hasMore ? { nextOffset: end } : {}),
  };
}

function resolveOpenXmlTarget(baseDir: string, rawTarget: string): string {
  const cleaned = decodeXmlEntities(rawTarget).replace(/\\/g, "/").trim();
  if (!cleaned) return "";
  if (cleaned.startsWith("/")) {
    return path.posix.normalize(cleaned.replace(/^\/+/, ""));
  }
  return path.posix.normalize(path.posix.join(baseDir, cleaned)).replace(/^\/+/, "");
}

function parseOpenXmlRelationships(relsXml: string | undefined, baseDir: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!relsXml) return map;
  for (const match of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gi)) {
    const attrs = match[1] ?? "";
    const id = attrs.match(/\bId="([^"]+)"/i)?.[1];
    const target = attrs.match(/\bTarget="([^"]+)"/i)?.[1];
    if (id && target) {
      map.set(id, resolveOpenXmlTarget(baseDir, target));
    }
  }
  return map;
}

function columnLettersToIndex(letters: string): number {
  let idx = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    idx = idx * 26 + (upper.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseCellColumnIndex(cellRef: string | undefined): number | null {
  if (!cellRef) return null;
  const m = cellRef.match(/^([A-Za-z]+)\d+$/);
  if (!m?.[1]) return null;
  return columnLettersToIndex(m[1]);
}

export interface XlsxFormulaInfo {
  sheet: string;
  cell: string;
  formula: string;
  cachedValueAvailable: boolean;
}

export interface XlsxExtractionOptions {
  sheetOffset?: number;
  maxSheets?: number;
  rowOffset?: number;
  maxRowsPerSheet?: number;
}

export interface XlsxExtractionResult {
  text: string;
  totalSheets: number;
  extractedSheets: number;
  sheetOffset: number;
  sheetsTruncated: boolean;
  truncatedSheets: Array<{ name: string; totalRows: number; extractedRows: number; rowOffset: number }>;
  formulas: XlsxFormulaInfo[];
  sourceTruncated: boolean;
  warnings: string[];
  continuation?: { nextSheetOffset?: number; nextRowOffset?: number };
}

export function extractXlsxDocument(buf: Buffer, options: XlsxExtractionOptions = {}): XlsxExtractionResult {
  const files = extractZipArchive(buf, {
    maxEntries: 800,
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

  // Resolve real worksheet names and tab order from xl/workbook.xml + xl/_rels/workbook.xml.rels (SB-021)
  const relsMap = parseOpenXmlRelationships(files.get("xl/_rels/workbook.xml.rels")?.toString("utf8"), "xl");
  const workbookXml = files.get("xl/workbook.xml")?.toString("utf8");
  const orderedSheets: Array<{ name: string; entryPath: string; buf: Buffer }> = [];
  const seenPaths = new Set<string>();

  if (workbookXml) {
    for (const match of workbookXml.matchAll(/<(?:[\w.-]+:)?sheet\b([^>]*?)\/?>/gi)) {
      const attrs = match[1] ?? "";
      const rawName = attrs.match(/\bname="([^"]+)"/i)?.[1];
      const relId = attrs.match(/\b[\w.-]+:id="([^"]+)"/i)?.[1] ?? attrs.match(/\brId="([^"]+)"/i)?.[1];
      const targetPath = relId ? relsMap.get(relId) : undefined;
      if (targetPath) {
        const sheetBuf = files.get(targetPath);
        if (sheetBuf) {
          seenPaths.add(targetPath);
          orderedSheets.push({
            name: rawName ? decodeXmlEntities(rawName) : path.basename(targetPath, ".xml"),
            entryPath: targetPath,
            buf: sheetBuf,
          });
        }
      }
    }
  }

  // Fallback for minimal/non-standard XLSX archives without workbook.xml
  if (orderedSheets.length === 0) {
    const fallbackEntries = Array.from(files.entries())
      .filter(([name]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
    for (const [entryPath, sheetBuf] of fallbackEntries) {
      if (seenPaths.has(entryPath)) continue;
      orderedSheets.push({
        name: path.basename(entryPath, ".xml"),
        entryPath,
        buf: sheetBuf,
      });
    }
  }

  if (orderedSheets.length === 0) {
    throw new Error("Invalid XLSX archive: no worksheet XML entries found.");
  }

  const sheetOffset = Math.max(0, Math.trunc(options.sheetOffset ?? 0) || 0);
  const maxSheets = Math.min(100, Math.max(1, Math.trunc(options.maxSheets ?? 12) || 12));
  const rowOffset = Math.max(0, Math.trunc(options.rowOffset ?? 0) || 0);
  const maxRowsPerSheet = Math.min(2_000, Math.max(1, Math.trunc(options.maxRowsPerSheet ?? 250) || 250));

  const selectedSheets = orderedSheets.slice(sheetOffset, sheetOffset + maxSheets);
  const sheetsTruncated = sheetOffset + selectedSheets.length < orderedSheets.length;
  const truncatedSheets: XlsxExtractionResult["truncatedSheets"] = [];
  const formulas: XlsxFormulaInfo[] = [];
  const sections: string[] = [];

  for (const sheet of selectedSheets) {
    const xml = sheet.buf.toString("utf8");
    const nonEmptyRows: string[] = [];

    for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)) {
      const rowXml = rowMatch[1] ?? "";
      const colValues = new Map<number, string>();
      let maxColIdx = -1;
      let sequentialColIdx = 0;

      for (const cellMatch of rowXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi)) {
        const attrs = cellMatch[1] ?? "";
        const body = cellMatch[2] ?? "";
        const cellRef = attrs.match(/\br="([^"]+)"/i)?.[1];
        const parsedCol = parseCellColumnIndex(cellRef);
        const colIdx = parsedCol !== null ? parsedCol : sequentialColIdx;
        sequentialColIdx = colIdx + 1;

        const cellType = attrs.match(/\bt="([^"]+)"/i)?.[1] ?? "";
        const formulaMatch = body.match(/<f\b[^>]*>([\s\S]*?)<\/f>/i);
        const formulaText = formulaMatch ? decodeXmlEntities(formulaMatch[1] ?? "").trim() : "";

        let displayVal = "";
        if (cellType === "inlineStr") {
          const textParts = Array.from(body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gi)).map((m) =>
            decodeXmlEntities(m[1] ?? ""),
          );
          displayVal = textParts.join("");
        } else {
          const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i);
          const rawVal = decodeXmlEntities(vMatch?.[1] ?? "");
          if (cellType === "s") {
            const idx = Number.parseInt(rawVal, 10);
            displayVal = Number.isFinite(idx) ? (sharedStrings[idx] ?? rawVal) : rawVal;
          } else {
            displayVal = rawVal;
          }
        }

        if (formulaText) {
          const cachedAvailable = displayVal.trim().length > 0;
          formulas.push({
            sheet: sheet.name,
            cell: cellRef ?? `col${colIdx + 1}`,
            formula: `=${formulaText}`,
            cachedValueAvailable: cachedAvailable,
          });
          if (!cachedAvailable) {
            displayVal = `[formula: =${formulaText} (no cached value)]`;
          }
        }

        if (displayVal.length > 0) {
          colValues.set(colIdx, displayVal);
          if (colIdx > maxColIdx) maxColIdx = colIdx;
        }
      }

      if (maxColIdx >= 0) {
        const denseCells: string[] = [];
        for (let c = 0; c <= maxColIdx; c += 1) {
          denseCells.push(colValues.get(c) ?? "");
        }
        nonEmptyRows.push(denseCells.join("\t"));
      }
    }

    const pageRows = nonEmptyRows.slice(rowOffset, rowOffset + maxRowsPerSheet);
    if (rowOffset + pageRows.length < nonEmptyRows.length) {
      truncatedSheets.push({
        name: sheet.name,
        totalRows: nonEmptyRows.length,
        extractedRows: pageRows.length,
        rowOffset,
      });
    }
    sections.push(`## ${sheet.name}\n${pageRows.join("\n")}`);
  }

  const warnings: string[] = [];
  let nextSheetOffset: number | undefined;
  let nextRowOffset: number | undefined;

  if (sheetsTruncated) {
    nextSheetOffset = sheetOffset + selectedSheets.length;
    const omitted = orderedSheets.length - nextSheetOffset;
    warnings.push(
      `Workbook has ${orderedSheets.length} sheets; extracted ${selectedSheets.length} starting at index ${sheetOffset} (${omitted} omitted). Pass sheetOffset=${nextSheetOffset} to continue.`,
    );
  }
  for (const ts of truncatedSheets) {
    const nextRow = ts.rowOffset + ts.extractedRows;
    if (nextRowOffset === undefined) nextRowOffset = nextRow;
    const omitted = ts.totalRows - nextRow;
    warnings.push(
      `Sheet "${ts.name}" has ${ts.totalRows} non-empty rows; extracted ${ts.extractedRows} starting at row ${ts.rowOffset} (${omitted} omitted). Pass rowOffset=${nextRow} to continue.`,
    );
  }
  const uncachedFormulas = formulas.filter((f) => !f.cachedValueAvailable);
  if (uncachedFormulas.length > 0) {
    warnings.push(
      `${uncachedFormulas.length} formula cell(s) have no cached value in the workbook (formulas are reported verbatim and never executed).`,
    );
  }

  const sourceTruncated = sheetsTruncated || truncatedSheets.length > 0;
  return {
    text: sections.join("\n\n"),
    totalSheets: orderedSheets.length,
    extractedSheets: selectedSheets.length,
    sheetOffset,
    sheetsTruncated,
    truncatedSheets,
    formulas,
    sourceTruncated,
    warnings,
    ...(nextSheetOffset !== undefined || nextRowOffset !== undefined
      ? {
          continuation: {
            ...(nextSheetOffset !== undefined ? { nextSheetOffset } : {}),
            ...(nextRowOffset !== undefined ? { nextRowOffset } : {}),
          },
        }
      : {}),
  };
}

export function extractTextFromXlsxBuffer(buf: Buffer): string {
  return extractXlsxDocument(buf).text;
}

export interface PptxExtractionOptions {
  slideOffset?: number;
  maxSlides?: number;
}

export interface PptxExtractionResult {
  text: string;
  totalSlides: number;
  extractedSlides: number;
  slideOffset: number;
  sourceTruncated: boolean;
  warnings: string[];
  continuation?: { nextSlideOffset?: number };
}

export function extractPptxDocument(buf: Buffer, options: PptxExtractionOptions = {}): PptxExtractionResult {
  const files = extractZipArchive(buf, {
    maxEntries: 800,
    maxEntryBytes: 15 * 1024 * 1024,
    maxTotalBytes: 30 * 1024 * 1024,
  });

  // Follow true slide manifest order in ppt/presentation.xml + ppt/_rels/presentation.xml.rels (SB-023)
  const relsMap = parseOpenXmlRelationships(
    files.get("ppt/_rels/presentation.xml.rels")?.toString("utf8"),
    "ppt",
  );
  const presXml = files.get("ppt/presentation.xml")?.toString("utf8");
  const orderedSlides: Array<[string, Buffer]> = [];
  const seenSlides = new Set<string>();

  if (presXml) {
    for (const match of presXml.matchAll(/<(?:[\w.-]+:)?sldId\b([^>]*?)\/?>/gi)) {
      const attrs = match[1] ?? "";
      // Match namespace-prefixed relationship id (r:id="rId7" or ns1:id="rId18"), ignoring bare numeric id="267"
      const relId = attrs.match(/\b[\w.-]+:id="([^"]+)"/i)?.[1];
      const targetPath = relId ? relsMap.get(relId) : undefined;
      if (targetPath && !seenSlides.has(targetPath)) {
        const slideBuf = files.get(targetPath);
        if (slideBuf) {
          seenSlides.add(targetPath);
          orderedSlides.push([targetPath, slideBuf]);
        }
      }
    }
  }

  // Fallback for minimal/non-standard PPTX archives without presentation.xml
  if (orderedSlides.length === 0) {
    const fallbackSlides = Array.from(files.entries())
      .filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
    orderedSlides.push(...fallbackSlides);
  }

  if (orderedSlides.length === 0) {
    throw new Error("Invalid PPTX archive: no slide XML entries found.");
  }

  const slideOffset = Math.max(0, Math.trunc(options.slideOffset ?? 0) || 0);
  const maxSlides = Math.min(500, Math.max(1, Math.trunc(options.maxSlides ?? 60) || 60));
  const pageSlides = orderedSlides.slice(slideOffset, slideOffset + maxSlides);
  const sourceTruncated = slideOffset + pageSlides.length < orderedSlides.length;

  const text = pageSlides
    .map(([name, slideBuf], idx) => {
      const xml = slideBuf.toString("utf8");
      const texts = Array.from(xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi))
        .map((m) => decodeXmlEntities(m[1] ?? "").trim())
        .filter(Boolean);
      const slideLabel = path.basename(name, ".xml");
      return `## Slide ${slideOffset + idx + 1} (${slideLabel})\n${texts.join("\n")}`;
    })
    .join("\n\n");

  const warnings: string[] = [];
  let nextSlideOffset: number | undefined;
  if (sourceTruncated) {
    nextSlideOffset = slideOffset + pageSlides.length;
    const omitted = orderedSlides.length - nextSlideOffset;
    warnings.push(
      `Presentation has ${orderedSlides.length} slides; extracted ${pageSlides.length} starting at index ${slideOffset} (${omitted} omitted). Pass slideOffset=${nextSlideOffset} to continue.`,
    );
  }

  return {
    text,
    totalSlides: orderedSlides.length,
    extractedSlides: pageSlides.length,
    slideOffset,
    sourceTruncated,
    warnings,
    ...(nextSlideOffset !== undefined ? { continuation: { nextSlideOffset } } : {}),
  };
}

export function extractTextFromPptxBuffer(buf: Buffer): string {
  return extractPptxDocument(buf).text;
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
          sheetOffset: {
            type: "number",
            description: "Optional XLSX starting sheet index for continuation (default 0).",
          },
          maxSheets: {
            type: "number",
            description: "Optional XLSX maximum sheets to extract (1-100, default 12).",
          },
          rowOffset: {
            type: "number",
            description: "Optional XLSX starting non-empty row index per sheet (default 0).",
          },
          maxRowsPerSheet: {
            type: "number",
            description: "Optional XLSX maximum rows per sheet (1-2000, default 250).",
          },
          slideOffset: {
            type: "number",
            description: "Optional PPTX starting slide index for continuation (default 0).",
          },
          maxSlides: {
            type: "number",
            description: "Optional PPTX maximum slides to extract (1-500, default 60).",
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
        let sourceTruncated = false;
        let extractionStatus: "complete" | "partial" | "empty" | "unreadable" = "complete";
        let warnings: string[] = [];
        let continuation: Record<string, number> | undefined;
        let metadata: Record<string, unknown> | undefined;

        if (ext === ".pdf") {
          const buf = readFileSync(resolved);
          const pdf = await extractPdfDetailed(resolved, buf);
          extracted = pdf.text;
          format = "pdf";
          sourceTruncated = pdf.streamsTruncated;
          extractionStatus = pdf.status;
          warnings = pdf.warnings;
          metadata = {
            method: pdf.method,
            ...(pdf.streamsTotal > 0
              ? { streamsTotal: pdf.streamsTotal, streamsDecoded: pdf.streamsDecoded }
              : {}),
            ...(pdf.unsupportedFilters.length > 0 ? { unsupportedFilters: pdf.unsupportedFilters } : {}),
          };
        } else if (ext === ".docx") {
          extracted = extractTextFromDocxBuffer(readFileSync(resolved));
          format = "docx";
          if (!extracted.trim()) extractionStatus = "empty";
        } else if (ext === ".xlsx") {
          const xlsx = extractXlsxDocument(readFileSync(resolved), {
            sheetOffset: args.sheetOffset !== undefined ? Number(args.sheetOffset) : undefined,
            maxSheets: args.maxSheets !== undefined ? Number(args.maxSheets) : undefined,
            rowOffset: args.rowOffset !== undefined ? Number(args.rowOffset) : undefined,
            maxRowsPerSheet: args.maxRowsPerSheet !== undefined ? Number(args.maxRowsPerSheet) : undefined,
          });
          extracted = xlsx.text;
          format = "xlsx";
          sourceTruncated = xlsx.sourceTruncated;
          warnings = xlsx.warnings;
          continuation = xlsx.continuation;
          extractionStatus = sourceTruncated ? "partial" : extracted.trim() ? "complete" : "empty";
          metadata = {
            totalSheets: xlsx.totalSheets,
            extractedSheets: xlsx.extractedSheets,
            sheetOffset: xlsx.sheetOffset,
            ...(xlsx.truncatedSheets.length > 0 ? { truncatedSheets: xlsx.truncatedSheets } : {}),
            ...(xlsx.formulas.length > 0 ? { formulas: xlsx.formulas } : {}),
          };
        } else if (ext === ".pptx") {
          const pptx = extractPptxDocument(readFileSync(resolved), {
            slideOffset: args.slideOffset !== undefined ? Number(args.slideOffset) : undefined,
            maxSlides: args.maxSlides !== undefined ? Number(args.maxSlides) : undefined,
          });
          extracted = pptx.text;
          format = "pptx";
          sourceTruncated = pptx.sourceTruncated;
          warnings = pptx.warnings;
          continuation = pptx.continuation;
          extractionStatus = sourceTruncated ? "partial" : extracted.trim() ? "complete" : "empty";
          metadata = {
            totalSlides: pptx.totalSlides,
            extractedSlides: pptx.extractedSlides,
            slideOffset: pptx.slideOffset,
          };
        } else if (IMAGE_EXTENSIONS.has(ext)) {
          format = "image-ocr";
          if (process.platform !== "darwin") {
            throw new Error(
              "Image OCR inside read_document is available on macOS hosts (or via Mac Node). Pass a PDF/DOCX/XLSX/text file on Linux.",
            );
          }
          const ocr = await runAppleVisionOcr(resolved);
          extracted = ocr.text;
          if (!extracted.trim()) {
            extractionStatus = "unreadable";
            warnings = ["OCR completed but detected no readable text in this image."];
          }
        } else if (PLAIN_TEXT_EXTENSIONS.has(ext) || !ext) {
          extracted = readFileSync(resolved, "utf8");
          format = ext ? ext.slice(1) : "text";
          if (!extracted.trim()) extractionStatus = "empty";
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
        const page = sliceUtf16Safe(safeText, offset, maxChars);

        return JSON.stringify(
          {
            path: resolved,
            format,
            sizeBytes: st.size,
            extractionStatus,
            totalChars: safeText.length,
            offset: page.start,
            returnedChars: page.slice.length,
            hasMore: page.hasMore,
            ...(page.hasMore ? { nextOffset: page.nextOffset } : {}),
            sourceTruncated,
            ...(warnings.length > 0 ? { warnings } : {}),
            ...(continuation ? { continuation } : {}),
            ...(metadata ? { metadata } : {}),
            content: page.slice,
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
