const BLOCKED_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "portal",
  "frame",
  "frameset",
  "applet",
  "base",
  "meta",
  "link",
  "noscript",
  "textarea",
  "title",
  "xmp",
  "noembed",
  "noframes",
  "plaintext",
  "template",
]);

const URL_ATTRIBUTES = new Set([
  "href",
  "xlink:href",
  "src",
  "action",
  "formaction",
  "poster",
  "data",
  "cite",
  "background",
]);

export interface SanitizeSvgOptions {
  /** Allow Mermaid HTML-label `<foreignObject>` containers while still sanitizing their inner HTML. */
  allowForeignObject?: boolean;
}

function stripWhitespaceAndControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) continue;
    out += value[i];
  }
  return out;
}

function decodeCssEscapes(cssText: string): string {
  return cssText.replace(/\\([0-9a-fA-F]{1,6})\s?|\\([^\n\r])/g, (_match, hex, escaped) => {
    if (hex) {
      const cp = Number.parseInt(hex, 16);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        return String.fromCodePoint(cp);
      }
      return "";
    }
    return escaped ?? "";
  });
}

function isUnsafeUri(value: string): boolean {
  const normalized = stripWhitespaceAndControlChars(value).toLowerCase();
  if (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html") ||
    normalized.startsWith("data:image/svg+xml")
  ) {
    return true;
  }
  if (normalized.startsWith("data:") && !/^data:image\/(png|jpeg|jpg|gif|webp);/i.test(normalized)) {
    return true;
  }
  return false;
}

function sanitizeStyleText(cssText: string): string {
  const decoded = decodeCssEscapes(cssText).replace(/\/\*[\s\S]*?\*\//g, "");
  return decoded
    .replace(/@import\b[^;]*(;|$)/gi, "")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/-moz-binding\s*:[^;]*(;|$)/gi, "")
    .replace(/behavior\s*:[^;]*(;|$)/gi, "")
    .replace(
      /url\s*\(\s*['"]?\s*(?:javascript|vbscript|data:text\/html|data:image\/svg\+xml)[^)]*\)/gi,
      "none",
    );
}

function sanitizeElementTree(root: Element, allowForeignObject: boolean): void {
  const elements = [root, ...Array.from(root.querySelectorAll("*"))];
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (BLOCKED_TAGS.has(tag) || (!allowForeignObject && tag === "foreignobject")) {
      el.remove();
      continue;
    }

    if (tag === "style") {
      if (el.closest("foreignobject")) {
        el.remove();
        continue;
      }
      if (el.textContent) {
        el.textContent = sanitizeStyleText(el.textContent).replace(/<\/?(?:style|script|svg|title)/gi, "");
      }
    }

    // SVG <animate>/<set> elements can mutate href or on* attributes dynamically
    if (tag === "animate" || tag === "set" || tag === "animatetransform" || tag === "animatemotion") {
      const attrName = el.getAttribute("attributeName")?.trim().toLowerCase() ?? "";
      if (attrName.startsWith("on") || URL_ATTRIBUTES.has(attrName) || attrName === "style") {
        el.remove();
        continue;
      }
    }

    // Block external <use> targets; allow local #fragment symbol references only
    if (tag === "use") {
      for (const attrName of ["href", "xlink:href"]) {
        const ref = el.getAttribute(attrName);
        if (ref !== null && !ref.trim().startsWith("#")) {
          el.removeAttribute(attrName);
        }
      }
    }

    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value;
      if (name.startsWith("on") || name === "srcdoc") {
        el.removeAttribute(attr.name);
        continue;
      }
      if (URL_ATTRIBUTES.has(name) && isUnsafeUri(val)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "style") {
        const cleaned = sanitizeStyleText(val);
        if (cleaned !== val) {
          el.setAttribute("style", cleaned);
        }
      }
    }
  }
}

/**
 * Sanitizes SVG markup before DOM injection so active scripts,
 * event handler attributes (`on*`), `javascript:` URIs, and `<iframe/object>` payloads
 * cannot execute, including XML-vs-HTML mXSS reparsing vectors.
 */
export function sanitizeSvgMarkup(rawSvg: string, options?: SanitizeSvgOptions): string {
  if (!rawSvg || typeof rawSvg !== "string") return "";
  const allowForeignObject = options?.allowForeignObject ?? false;

  if (typeof DOMParser !== "undefined") {
    const parser = new DOMParser();
    let intermediateMarkup = rawSvg;
    const xmlDoc = parser.parseFromString(rawSvg, "image/svg+xml");
    const parseError = xmlDoc.querySelector("parsererror");
    if (!parseError && xmlDoc.documentElement?.tagName.toLowerCase() === "svg") {
      sanitizeElementTree(xmlDoc.documentElement, allowForeignObject);
      intermediateMarkup = new XMLSerializer().serializeToString(xmlDoc.documentElement);
    }

    // Second pass using text/html matches innerHTML semantics and defeats XML->HTML mXSS
    const htmlDoc = parser.parseFromString(intermediateMarkup, "text/html");
    const svgEl = htmlDoc.body.querySelector("svg");
    if (svgEl) {
      sanitizeElementTree(svgEl, allowForeignObject);
      return svgEl.outerHTML;
    }
    return "";
  }

  // Headless / non-DOM string fallback
  let cleaned = rawSvg
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(
      /<(iframe|object|embed|portal|frame|frameset|applet|base|meta|link|noscript|textarea|title|xmp|noembed|noframes|plaintext|template)\b[\s\S]*?(?:\/>|<\/\1>)/gi,
      "",
    )
    .replace(
      /<(animate|set|animatetransform|animatemotion)\b[^>]*attributeName\s*=\s*(?:"(?:on[^"]*|href|xlink:href|src|style)"|'(?:on[^']*|href|xlink:href|src|style)')[\s\S]*?(?:\/>|<\/\1>)/gi,
      "",
    )
    .replace(/\s+(?:on[a-z]+|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /(?:href|xlink:href|src|action|formaction|data)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html|data:image\/svg\+xml):?[^"]*"|'\s*(?:javascript|vbscript|data:text\/html|data:image\/svg\+xml):?[^']*')/gi,
      "",
    )
    .replace(/@import\b[^;]*(;|$)/gi, "")
    .replace(/expression\s*\([^)]*\)/gi, "")
    .replace(/-moz-binding\s*:[^;]*(;|$)/gi, "")
    .replace(/behavior\s*:[^;]*(;|$)/gi, "");

  if (!allowForeignObject) {
    cleaned = cleaned.replace(/<foreignobject\b[\s\S]*?(?:\/>|<\/foreignobject>)/gi, "");
  }
  return cleaned;
}
