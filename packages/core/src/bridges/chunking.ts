/**
 * Splits long bridge messages on paragraph, line, or word boundaries while
 * keeping Markdown fenced code blocks (` ``` `) balanced across chunks.
 */
export function splitBridgeMessageChunks(rawText: string, maxChars: number): string[] {
  const text = rawText.trim();
  if (!text) return [];
  const limit = Math.max(64, Math.floor(maxChars));
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  let remaining = text;
  let openFenceLang: string | null = null;

  while (remaining.length > 0) {
    const prefix = openFenceLang !== null ? `\`\`\`${openFenceLang}\n` : "";
    const budget = Math.max(32, limit - prefix.length - 4);

    if (prefix.length + remaining.length <= limit) {
      chunks.push(prefix + remaining);
      break;
    }

    let cut = -1;
    const paragraphIdx = remaining.lastIndexOf("\n\n", budget);
    if (paragraphIdx >= Math.floor(budget * 0.4)) {
      cut = paragraphIdx;
    }
    if (cut < 0) {
      const lineIdx = remaining.lastIndexOf("\n", budget);
      if (lineIdx >= Math.floor(budget * 0.4)) {
        cut = lineIdx;
      }
    }
    if (cut < 0) {
      const spaceIdx = remaining.lastIndexOf(" ", budget);
      if (spaceIdx >= Math.floor(budget * 0.4)) {
        cut = spaceIdx;
      }
    }
    if (cut <= 0) {
      cut = budget;
    }

    let slice = remaining.slice(0, cut).trimEnd();
    let rest = remaining.slice(cut).trimStart();

    // If trimming lost everything (e.g. only whitespace in range), force progress
    if (!slice) {
      slice = remaining.slice(0, budget);
      rest = remaining.slice(budget);
    }

    let chunkBody = prefix + slice;
    // Track fenced code blocks across lines in chunkBody
    const lines = chunkBody.split("\n");
    let insideFence = false;
    let currentFenceLang = "";
    for (const line of lines) {
      const m = line.match(/^\s*```([A-Za-z0-9_+-]*)/);
      if (m) {
        if (!insideFence) {
          insideFence = true;
          currentFenceLang = m[1] ?? "";
        } else {
          insideFence = false;
          currentFenceLang = "";
        }
      }
    }

    if (insideFence) {
      chunkBody += "\n```";
      openFenceLang = currentFenceLang;
    } else {
      openFenceLang = null;
    }

    chunks.push(chunkBody);
    remaining = rest;
  }

  return chunks;
}
