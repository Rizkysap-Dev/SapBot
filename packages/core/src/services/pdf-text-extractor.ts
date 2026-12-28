import { promisify } from "node:util";
import { inflate } from "node:zlib";

const inflateAsync = promisify(inflate);

function unescapePdfString(raw: string): string {
  return raw
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function decodePdfHexString(hexRaw: string): string {
  const cleaned = hexRaw.replace(/\s+/g, "");
  if (cleaned.length < 2) return "";
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    const val = Number.parseInt(padded.slice(i, i + 2), 16);
    if (Number.isFinite(val)) bytes.push(val);
  }
  if (bytes.length === 0) return "";
  if (bytes.length >= 4 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      const codeUnit = ((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0);
      if (codeUnit > 0) out += String.fromCharCode(codeUnit);
    }
    return out;
  }
  return Buffer.from(bytes).toString("latin1");
}

function extractPdfStringsFromStream(streamText: string): string[] {
  const parts: string[] = [];
  const tjRegex = /\(((?:\\.|[^\\)]){1,500})\)\s*Tj/g;
  for (const match of streamText.matchAll(tjRegex)) {
    const decoded = unescapePdfString(match[1] ?? "").trim();
    if (decoded) parts.push(decoded);
  }
  const tjHexRegex = /<([0-9A-Fa-f\s]{2,1200})>\s*Tj/g;
  for (const match of streamText.matchAll(tjHexRegex)) {
    const decoded = decodePdfHexString(match[1] ?? "").trim();
    if (decoded) parts.push(decoded);
  }
  const tjArrRegex = /\[([\s\S]{1,4000}?)\]\s*TJ/g;
  for (const match of streamText.matchAll(tjArrRegex)) {
    const inner = match[1] ?? "";
    const segs: string[] = [];
    for (const sMatch of inner.matchAll(/\(((?:\\.|[^\\)]){1,300})\)|<([0-9A-Fa-f\s]{2,600})>/g)) {
      const seg =
        sMatch[1] !== undefined
          ? unescapePdfString(sMatch[1])
          : sMatch[2] !== undefined
            ? decodePdfHexString(sMatch[2])
            : "";
      if (seg) segs.push(seg);
    }
    const joined = segs.join("").trim();
    if (joined) parts.push(joined);
  }
  return parts;
}

/**
 * Extracts readable text from an in-memory PDF buffer using a zero-dependency pure-TS
 * PDF content stream & FlateDecode extractor. Safe for untrusted network buffers without
 * disk writes or external subprocesses.
 */
export async function extractTextFromPdfBuffer(buf: Buffer): Promise<string> {
  const latin = buf.toString("latin1");
  const chunks: string[] = [];

  chunks.push(...extractPdfStringsFromStream(latin));

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let streamCount = 0;
  for (const match of latin.matchAll(streamRegex)) {
    streamCount += 1;
    if (streamCount > 80) break;
    const body = match[1];
    if (!body || body.length < 4 || body.length > 512 * 1024) continue;
    try {
      const inflated = (
        await inflateAsync(Buffer.from(body, "latin1"), { maxOutputLength: 4 * 1024 * 1024 })
      ).toString("latin1");
      chunks.push(...extractPdfStringsFromStream(inflated));
    } catch {
      // Non-deflate or image stream — skip safely
    }
  }

  const cleaned = chunks
    .join("\n")
    .split("")
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126) || code >= 160) {
        return ch;
      }
      return " ";
    })
    .join("");

  return cleaned.replace(/[ \t]{2,}/g, " ").trim();
}
