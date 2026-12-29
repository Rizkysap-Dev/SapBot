import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { deflateSync } from "node:zlib";
import {
  extractPdfDetailed,
  extractPptxDocument,
  extractTextFromPptxBuffer,
  extractTextFromXlsxBuffer,
  extractXlsxDocument,
  SapBotDatabase,
  sliceUtf16Safe,
  WorkspaceManager,
} from "./index.js";
import { createZipArchive } from "./services/instance-transfer.js";
import { createDocumentAndGitTools } from "./tools/builtin-document-git-tools.js";
import type { BuiltinToolDeps, ToolExecutionContext } from "./tools/builtin-types.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function encodeAscii85(buf: Buffer): string {
  let out = "";
  for (let i = 0; i < buf.length; i += 4) {
    const chunkLen = Math.min(4, buf.length - i);
    const b0 = buf[i] ?? 0;
    const b1 = buf[i + 1] ?? 0;
    const b2 = buf[i + 2] ?? 0;
    const b3 = buf[i + 3] ?? 0;
    const val = (((b0 << 24) >>> 0) + ((b1 << 16) >>> 0) + ((b2 << 8) >>> 0) + b3) >>> 0;
    if (chunkLen === 4 && val === 0) {
      out += "z";
      continue;
    }
    const digits: number[] = [];
    let rem = val;
    for (let k = 0; k < 5; k += 1) {
      digits.unshift(rem % 85);
      rem = Math.floor(rem / 85);
    }
    const emitCount = chunkLen === 4 ? 5 : chunkLen + 1;
    for (let k = 0; k < emitCount; k += 1) {
      out += String.fromCharCode(33 + (digits[k] ?? 0));
    }
  }
  return `${out}~>`;
}

function buildXlsx(sheets: Array<{ name: string; sheetXml: string }>): Buffer {
  const wbSheets = sheets
    .map(
      (s, i) =>
        `<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join("");
  const rels = sheets
    .map(
      (_s, i) =>
        `<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet${i + 1}.xml" Id="rId${i + 1}"/>`,
    )
    .join("");
  return createZipArchive([
    {
      name: "xl/workbook.xml",
      data: Buffer.from(`<?xml version="1.0"?><workbook><sheets>${wbSheets}</sheets></workbook>`, "utf8"),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(`<?xml version="1.0"?><Relationships>${rels}</Relationships>`, "utf8"),
    },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: Buffer.from(s.sheetXml, "utf8"),
    })),
  ]);
}

function buildPptx(slides: Array<{ fileNum: number; text: string }>, manifestOrder: number[]): Buffer {
  const sldIds = manifestOrder
    .map((fileNum, idx) => `<ns0:sldId id="${256 + idx}" ns1:id="rId${fileNum}" />`)
    .join("");
  const rels = slides
    .map(
      (s) =>
        `<Relationship Id="rId${s.fileNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${s.fileNum}.xml"/>`,
    )
    .join("");
  return createZipArchive([
    {
      name: "ppt/presentation.xml",
      data: Buffer.from(
        `<?xml version="1.0"?><ns0:presentation xmlns:ns0="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:ns1="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><ns0:sldIdLst>${sldIds}</ns0:sldIdLst></ns0:presentation>`,
        "utf8",
      ),
    },
    {
      name: "ppt/_rels/presentation.xml.rels",
      data: Buffer.from(`<?xml version="1.0"?><Relationships>${rels}</Relationships>`, "utf8"),
    },
    ...slides.map((s) => ({
      name: `ppt/slides/slide${s.fileNum}.xml`,
      data: Buffer.from(`<?xml version="1.0"?><p:sld><a:t>${s.text}</a:t></p:sld>`, "utf8"),
    })),
  ]);
}

describe("SB-019 to SB-024: Document reader integrity across XLSX, PPTX, PDF, and UTF-16 pagination", () => {
  it("SB-019 & SB-021: preserves leading/middle empty cell coordinates, real sheet names, and uncached formulas without executing them", () => {
    const xlsx = buildXlsx([
      {
        name: "Pendapatan",
        sheetXml: `<?xml version="1.0"?><worksheet><sheetData>
          <row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c><c r="B1" t="inlineStr"><is><t>Januari</t></is></c><c r="C1" t="inlineStr"><is><t>Februari</t></is></c></row>
          <row r="2"><c r="A2" t="inlineStr"><is><t>A</t></is></c><c r="C2" t="n"><v>300</v></c></row>
          <row r="3"><c r="A3" t="inlineStr"><is><t>B</t></is></c><c r="B3" t="n"><v>500</v></c></row>
          <row r="4"><c r="B4" t="inlineStr"><is><t>LeadingGap</t></is></c></row>
          <row r="5"><c r="A5" t="n"><v>10</v></c><c r="C5"><f>A5+1</f><v></v></c><c r="D5"><f>A5*2</f><v>20</v></c></row>
        </sheetData></worksheet>`,
      },
      {
        name: "Biaya",
        sheetXml: `<?xml version="1.0"?><worksheet><sheetData>
          <row r="1"><c r="A1" t="inlineStr"><is><t>TEST</t></is></c></row>
        </sheetData></worksheet>`,
      },
    ]);

    const res = extractXlsxDocument(xlsx);
    const lines = res.text.split("\n");
    assert.equal(lines[0], "## Pendapatan");
    assert.equal(lines[1], "Item\tJanuari\tFebruari");
    assert.equal(lines[2], "A\t\t300");
    assert.equal(lines[3], "B\t500");
    assert.equal(lines[4], "\tLeadingGap");
    assert.equal(lines[5], "10\t\t[formula: =A5+1 (no cached value)]\t20");
    assert.ok(res.text.includes("## Biaya\nTEST"));

    assert.equal(res.formulas.length, 2);
    assert.deepEqual(res.formulas[0], {
      sheet: "Pendapatan",
      cell: "C5",
      formula: "=A5+1",
      cachedValueAvailable: false,
    });
    assert.deepEqual(res.formulas[1], {
      sheet: "Pendapatan",
      cell: "D5",
      formula: "=A5*2",
      cachedValueAvailable: true,
    });
    assert.ok(res.warnings.some((w) => w.includes("no cached value")));
    // Backward-compatible string helper
    assert.equal(extractTextFromXlsxBuffer(xlsx), res.text);
  });

  it("SB-020: distinguishes exact boundary vs overflow for 12/13 sheets, 250/251 rows, and 60/61 slides with continuation offsets", () => {
    const sheets12 = buildXlsx(
      Array.from({ length: 12 }, (_, i) => ({
        name: `Tab${i + 1}`,
        sheetXml: `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>S-${i + 1}</t></is></c></row></sheetData></worksheet>`,
      })),
    );
    const res12 = extractXlsxDocument(sheets12);
    assert.equal(res12.sourceTruncated, false);
    assert.equal(res12.totalSheets, 12);
    assert.equal(res12.warnings.length, 0);

    const sheets13 = buildXlsx(
      Array.from({ length: 13 }, (_, i) => ({
        name: `Tab${i + 1}`,
        sheetXml: `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>S-${i + 1}</t></is></c></row></sheetData></worksheet>`,
      })),
    );
    const res13 = extractXlsxDocument(sheets13);
    assert.equal(res13.sourceTruncated, true);
    assert.equal(res13.totalSheets, 13);
    assert.equal(res13.extractedSheets, 12);
    assert.equal(res13.continuation?.nextSheetOffset, 12);
    assert.ok(res13.warnings.some((w) => w.includes("sheetOffset=12")));
    const res13Cont = extractXlsxDocument(sheets13, { sheetOffset: 12 });
    assert.equal(res13Cont.sourceTruncated, false);
    assert.ok(res13Cont.text.includes("## Tab13\nS-13"));

    const makeRowsXlsx = (count: number) =>
      buildXlsx([
        {
          name: "Rows",
          sheetXml: `<worksheet><sheetData>${Array.from(
            { length: count },
            (_, i) =>
              `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>ROW-${i + 1}</t></is></c></row>`,
          ).join("")}</sheetData></worksheet>`,
        },
      ]);
    const rows250 = extractXlsxDocument(makeRowsXlsx(250));
    assert.equal(rows250.sourceTruncated, false);
    const rows251 = extractXlsxDocument(makeRowsXlsx(251));
    assert.equal(rows251.sourceTruncated, true);
    assert.equal(rows251.continuation?.nextRowOffset, 250);
    assert.ok(rows251.warnings.some((w) => w.includes("rowOffset=250")));
    const rows251Cont = extractXlsxDocument(makeRowsXlsx(251), { rowOffset: 250 });
    assert.equal(rows251Cont.sourceTruncated, false);
    assert.ok(rows251Cont.text.includes("ROW-251"));

    const makeDeck = (count: number) => {
      const slides = Array.from({ length: count }, (_, i) => ({ fileNum: i + 1, text: `PAGE-${i + 1}` }));
      return buildPptx(
        slides,
        slides.map((s) => s.fileNum),
      );
    };
    const deck60 = extractPptxDocument(makeDeck(60));
    assert.equal(deck60.sourceTruncated, false);
    const deck61 = extractPptxDocument(makeDeck(61));
    assert.equal(deck61.sourceTruncated, true);
    assert.equal(deck61.continuation?.nextSlideOffset, 60);
    assert.ok(deck61.warnings.some((w) => w.includes("slideOffset=60")));
    const deck61Cont = extractPptxDocument(makeDeck(61), { slideOffset: 60 });
    assert.equal(deck61Cont.sourceTruncated, false);
    assert.ok(deck61Cont.text.includes("PAGE-61"));
  });

  it("SB-022: decodes plain, FlateDecode (no trailing newline), chained ASCII85+FlateDecode, and warns on unreadable PDFs in pure-TS mode", async () => {
    const dir = makeTempDir("sapbot-pdf-sb022-");
    const page1 = Buffer.from("BT /F1 12 Tf (SAPQA-FIRST-29) Tj ET", "latin1");
    const page2 = Buffer.from("BT /F1 12 Tf (SAPQA-LAST-29) Tj ET", "latin1");

    const plainPdf = Buffer.from(
      `%PDF-1.3\n1 0 obj\n<< /Length ${page1.length} >>\nstream\n${page1.toString("latin1")}\nendstream\nendobj\n2 0 obj\n<< /Length ${page2.length} >>\nstream\n${page2.toString("latin1")}\nendstream\nendobj\n%%EOF`,
      "latin1",
    );
    const flate1 = deflateSync(page1);
    const flate2 = deflateSync(page2);
    // ReportLab-style stream with NO newline before endstream
    const flatePdf = Buffer.concat([
      Buffer.from(
        `%PDF-1.3\n8 0 obj\n<< /Filter [ /FlateDecode ] /Length ${flate1.length} >>\nstream\n`,
        "latin1",
      ),
      flate1,
      Buffer.from(
        `endstream\nendobj\n9 0 obj\n<< /Filter [ /FlateDecode ] /Length ${flate2.length} >>\nstream\n`,
        "latin1",
      ),
      flate2,
      Buffer.from("endstream\nendobj\n%%EOF", "latin1"),
    ]);
    const a85_1 = encodeAscii85(flate1);
    const a85_2 = encodeAscii85(flate2);
    const ascii85FlatePdf = Buffer.from(
      `%PDF-1.3\n8 0 obj\n<< /Filter [ /ASCII85Decode /FlateDecode ] /Length ${a85_1.length} >>\nstream\n${a85_1}endstream\nendobj\n9 0 obj\n<< /Filter [ /ASCII85Decode /FlateDecode ] /Length ${a85_2.length} >>\nstream\n${a85_2}endstream\nendobj\n%%EOF`,
      "latin1",
    );
    const imageOnlyPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Filter /DCTDecode /Length 4 >>\nstream\n\xff\xd8\xff\xd9endstream\nendobj\n%%EOF",
      "latin1",
    );

    for (const [name, buf] of [
      ["plain.pdf", plainPdf],
      ["flate.pdf", flatePdf],
      ["ascii85.pdf", ascii85FlatePdf],
    ] as const) {
      const p = path.join(dir, name);
      writeFileSync(p, buf);
      const res = await extractPdfDetailed(p, buf, { disablePdftotext: true });
      assert.equal(res.status, "complete", `Expected ${name} to extract completely`);
      assert.ok(res.text.includes("SAPQA-FIRST-29"), `Expected marker 1 in ${name}`);
      assert.ok(res.text.includes("SAPQA-LAST-29"), `Expected marker 2 in ${name}`);
    }

    const unreadablePath = path.join(dir, "scanned.pdf");
    writeFileSync(unreadablePath, imageOnlyPdf);
    const unreadable = await extractPdfDetailed(unreadablePath, imageOnlyPdf, { disablePdftotext: true });
    assert.equal(unreadable.status, "unreadable");
    assert.equal(unreadable.text, "");
    assert.ok(unreadable.warnings.length > 0);
    assert.ok(unreadable.unsupportedFilters.includes("DCTDecode"));
  });

  it("SB-023: follows PPTX presentation.xml manifest slide order (including reordered ns0/ns1 prefixes)", () => {
    const slides = Array.from({ length: 12 }, (_, i) => ({ fileNum: i + 1, text: `NAME-${i + 1}` }));
    const reordered = buildPptx(slides, [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    const seq = buildPptx(slides, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    const reorderedText = extractTextFromPptxBuffer(reordered);
    const reorderedNames = reorderedText.match(/NAME-\d+/g);
    assert.deepEqual(reorderedNames, [
      "NAME-12",
      "NAME-11",
      "NAME-10",
      "NAME-9",
      "NAME-8",
      "NAME-7",
      "NAME-6",
      "NAME-5",
      "NAME-4",
      "NAME-3",
      "NAME-2",
      "NAME-1",
    ]);

    const seqText = extractTextFromPptxBuffer(seq);
    const seqNames = seqText.match(/NAME-\d+/g);
    assert.deepEqual(seqNames, [
      "NAME-1",
      "NAME-2",
      "NAME-3",
      "NAME-4",
      "NAME-5",
      "NAME-6",
      "NAME-7",
      "NAME-8",
      "NAME-9",
      "NAME-10",
      "NAME-11",
      "NAME-12",
    ]);
  });

  it("SB-024 & read_document integration: never splits UTF-16 surrogate pairs across pages and preserves legacy consumer fields", async () => {
    const text = `${"A".repeat(499)}😀B`;
    const p1 = sliceUtf16Safe(text, 0, 500);
    assert.equal(p1.slice.length, 499);
    assert.equal(p1.hasMore, true);
    assert.equal(p1.nextOffset, 499);
    assert.equal(p1.slice.charCodeAt(p1.slice.length - 1), 65);

    const p2 = sliceUtf16Safe(text, p1.nextOffset ?? 0, 500);
    assert.equal(p2.slice, "😀B");
    assert.equal(p2.hasMore, false);
    assert.equal(p1.slice + p2.slice, text);

    // End-to-end read_document tool test for unicode.txt + 13-sheet XLSX continuation
    const root = makeTempDir("sapbot-read-doc-sb024-");
    const db = new SapBotDatabase(path.join(root, "sapbot.db"));
    const ws = new WorkspaceManager(path.join(root, "ws"));
    try {
      const agentWs = ws.ensureAgentWorkspace("DocAudit", "ag-doc");
      const { agent } = db.createAgent({
        id: "ag-doc",
        name: "DocAudit",
        role: "Analyst",
        accent: "sky",
        providerId: "openai",
        model: "gpt-4o",
        systemPrompt: "Test",
        permissionMode: "workspace-only",
        workspacePath: agentWs,
      });
      writeFileSync(path.join(agentWs, "unicode.txt"), text, "utf8");
      const sheets13 = buildXlsx(
        Array.from({ length: 13 }, (_, i) => ({
          name: `Tab${i + 1}`,
          sheetXml: `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>S-${i + 1}</t></is></c></row></sheetData></worksheet>`,
        })),
      );
      writeFileSync(path.join(agentWs, "many.xlsx"), sheets13);

      const readDoc = createDocumentAndGitTools({
        db,
        workspaceManager: ws,
      } as unknown as BuiltinToolDeps).find((t) => t.name === "read_document");
      assert.ok(readDoc);
      const ctx = {
        agent,
        threadId: "t1",
        messageId: "m1",
        signal: new AbortController().signal,
        serverSettings: db.getServerSettings(),
        emitBlock: () => {},
        addAttachment: () => {},
      } as unknown as ToolExecutionContext;

      const u1 = JSON.parse(
        await readDoc.execute({ path: "unicode.txt", offset: 0, maxChars: 500 }, ctx),
      ) as {
        content: string;
        hasMore: boolean;
        nextOffset: number;
        sourceTruncated: boolean;
        extractionStatus: string;
      };
      assert.equal(u1.content.length, 499);
      assert.equal(u1.hasMore, true);
      assert.equal(u1.sourceTruncated, false);
      assert.equal(u1.extractionStatus, "complete");

      const u2 = JSON.parse(
        await readDoc.execute({ path: "unicode.txt", offset: u1.nextOffset, maxChars: 500 }, ctx),
      ) as { content: string; hasMore: boolean };
      assert.equal(u2.content, "😀B");
      assert.equal(u2.hasMore, false);

      const x1 = JSON.parse(await readDoc.execute({ path: "many.xlsx", maxChars: 40_000 }, ctx)) as {
        hasMore: boolean;
        sourceTruncated: boolean;
        extractionStatus: string;
        continuation?: { nextSheetOffset?: number };
        warnings?: string[];
      };
      assert.equal(x1.hasMore, false);
      assert.equal(x1.sourceTruncated, true);
      assert.equal(x1.extractionStatus, "partial");
      assert.equal(x1.continuation?.nextSheetOffset, 12);
      assert.ok((x1.warnings?.length ?? 0) > 0);
    } finally {
      db.close();
    }
  });
});
