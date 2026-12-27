import { Alert, Platform } from "react-native";
import type { SapBotMobileStrings } from "../i18n";

export const INITIAL_MESSAGE_WINDOW_LIMIT = 60;
export const EARLIER_MESSAGE_PAGE_SIZE = 50;

export interface FilePreviewState {
  name: string;
  path: string;
  content: string;
  contentType?: string;
  isBinary?: boolean;
  downloading?: boolean;
  truncated: boolean;
  loading: boolean;
  error: string | null;
}

export interface WebFileHandle {
  size?: number;
  name: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export interface WebRecorderLike {
  state: string;
  mimeType?: string;
  ondataavailable: ((ev: { data: { size: number; arrayBuffer: () => Promise<ArrayBuffer> } }) => void) | null;
  onstop: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface WebAudioStreamLike {
  getTracks: () => Array<{ stop: () => void }>;
}

export interface WebHostGlobals {
  document?: {
    createElement: (tag: string) => {
      type: string;
      accept: string;
      href?: string;
      download?: string;
      files?: ArrayLike<WebFileHandle>;
      onchange: (() => void) | null;
      click: () => void;
      remove?: () => void;
    };
    body?: {
      appendChild?: (node: unknown) => void;
    };
  };
  URL?: {
    createObjectURL?: (blob: Blob) => string;
    revokeObjectURL?: (url: string) => void;
  };
  navigator?: {
    mediaDevices?: {
      getUserMedia: (constraints: { audio: boolean }) => Promise<WebAudioStreamLike>;
    };
  };
  MediaRecorder?: {
    new (stream: unknown, options?: { mimeType?: string }): WebRecorderLike;
    isTypeSupported?: (mimeType: string) => boolean;
  };
  Audio?: new (
    src?: string,
  ) => {
    play: () => Promise<void>;
    pause: () => void;
    onended: (() => void) | null;
    onerror: (() => void) | null;
  };
  speechSynthesis?: {
    cancel: () => void;
    speak: (utterance: unknown) => void;
  };
  SpeechSynthesisUtterance?: new (
    text: string,
  ) => {
    lang: string;
    onend: (() => void) | null;
    onerror: (() => void) | null;
  };
}

export function confirmDestructiveAction(
  title: string,
  message: string,
  strings: SapBotMobileStrings,
  onConfirm: () => void,
  confirmLabel?: string,
): void {
  if (Platform.OS === "web") {
    const win = globalThis as { confirm?: (msg?: string) => boolean };
    if (typeof win.confirm === "function") {
      if (win.confirm(`${title}\n\n${message}`)) {
        onConfirm();
      }
      return;
    }
  }
  Alert.alert(title, message, [
    { text: strings.cancel, style: "cancel" },
    { text: confirmLabel ?? strings.deleteText, style: "destructive", onPress: onConfirm },
  ]);
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

export function parseHtmlSummary(rawHtml: string): {
  title: string | null;
  headings: string[];
  textPreview: string;
} {
  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : null;

  const cleaned = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");

  const headings: string[] = [];
  for (const match of cleaned.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)) {
    const text = decodeHtmlEntities(
      (match[1] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    );
    if (text) headings.push(text);
    if (headings.length >= 6) break;
  }

  const withLineBreaks = cleaned
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|br)\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const lines = decodeHtmlEntities(withLineBreaks)
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter(Boolean);

  return {
    title: title || null,
    headings,
    textPreview: lines.join("\n"),
  };
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    const triplet = (b0 << 16) | ((b1 ?? 0) << 8) | (b2 ?? 0);
    out += BASE64_ALPHABET[(triplet >> 18) & 63] ?? "";
    out += BASE64_ALPHABET[(triplet >> 12) & 63] ?? "";
    out += b1 !== undefined ? (BASE64_ALPHABET[(triplet >> 6) & 63] ?? "") : "=";
    out += b2 !== undefined ? (BASE64_ALPHABET[triplet & 63] ?? "") : "=";
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(cleaned[i] ?? "A");
    const c1 = BASE64_ALPHABET.indexOf(cleaned[i + 1] ?? "A");
    const c2Char = cleaned[i + 2] ?? "=";
    const c3Char = cleaned[i + 3] ?? "=";
    const c2 = c2Char === "=" ? 0 : BASE64_ALPHABET.indexOf(c2Char);
    const c3 = c3Char === "=" ? 0 : BASE64_ALPHABET.indexOf(c3Char);
    const triplet = ((c0 & 63) << 18) | ((c1 & 63) << 12) | ((c2 & 63) << 6) | (c3 & 63);
    out.push((triplet >> 16) & 0xff);
    if (c2Char !== "=") out.push((triplet >> 8) & 0xff);
    if (c3Char !== "=") out.push(triplet & 0xff);
  }
  return new Uint8Array(out);
}

export function getNativeAudioMime(uri: string): string {
  const lowerUri = uri.toLowerCase();
  if (lowerUri.endsWith(".wav")) return "audio/wav";
  if (lowerUri.endsWith(".caf")) return "audio/x-caf";
  if (lowerUri.endsWith(".webm")) return "audio/webm";
  if (lowerUri.endsWith(".3gp")) return "audio/3gpp";
  return "audio/mp4";
}

export function safeDecodeRouteParam(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export interface ReplyQuoteTarget {
  id: string;
  role: string;
  content: string;
}

/**
 * Normalizes and truncates a quoted message preview to match Desktop DM quoting.
 */
export function formatReplyQuoteSnippet(content: string): string {
  return content.replace(/\s+/g, " ").trim().slice(0, 180);
}

/**
 * Prepends a Markdown blockquote attribution header matching Desktop DM compose format.
 */
export function buildQuotedMessagePrompt(replyTarget: ReplyQuoteTarget | null, rawPrompt: string): string {
  if (!replyTarget) return rawPrompt;
  const snippet = formatReplyQuoteSnippet(replyTarget.content);
  if (!snippet) return rawPrompt;
  return rawPrompt
    ? `> [${replyTarget.role}]: ${snippet}\n\n${rawPrompt}`
    : `> [${replyTarget.role}]: ${snippet}`;
}

export { isMarkdownFile, isPdfAttachment, isVideoAttachment } from "./markdownParser";
