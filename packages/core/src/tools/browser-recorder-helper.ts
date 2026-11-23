import { randomUUID } from "node:crypto";
import type { BrowserRecordedAction } from "@sapbot/contracts";

const DEFAULT_BROWSER_URL = "https://www.google.com";
const MAX_DRAINED_RECORDED_ACTIONS = 500;
const ALLOWED_RECORDED_KINDS = new Set<BrowserRecordedAction["kind"]>([
  "navigate",
  "click",
  "type",
  "submit",
  "keypress",
]);

function isSafeBrowserUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === "about:blank") return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Sanitizes raw recorded DOM action payloads drained from an injected page script.
 */
export function sanitizeBrowserRecordedActions(raw: unknown): BrowserRecordedAction[] {
  if (!Array.isArray(raw)) return [];
  const out: BrowserRecordedAction[] = [];
  for (const entry of raw.slice(0, MAX_DRAINED_RECORDED_ACTIONS)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    if (
      typeof item.kind !== "string" ||
      !ALLOWED_RECORDED_KINDS.has(item.kind as BrowserRecordedAction["kind"])
    ) {
      continue;
    }
    const kind = item.kind as BrowserRecordedAction["kind"];
    const url = typeof item.url === "string" && isSafeBrowserUrl(item.url) ? item.url.slice(0, 2048) : null;
    if (kind === "navigate" && !url) continue;
    const id =
      typeof item.id === "string" && item.id.trim().length > 0
        ? item.id.trim().slice(0, 64)
        : `rec-${randomUUID().slice(0, 8)}`;
    const selector = typeof item.selector === "string" ? item.selector.slice(0, 512) : null;
    const value = typeof item.value === "string" ? item.value.slice(0, 4096) : null;
    const rawTs = typeof item.timestamp === "string" ? item.timestamp : "";
    const timestamp = rawTs && !Number.isNaN(Date.parse(rawTs)) ? rawTs : new Date().toISOString();
    out.push({ id, kind, selector, url, value, timestamp });
  }
  return out;
}

/**
 * Generates a Playwright test script from recorded browser actions matching Desktop's recorder format.
 */
export function buildPlaywrightScriptFromActions(
  actions: readonly BrowserRecordedAction[],
  startUrl?: string,
): string {
  const lines: string[] = [
    'import { test } from "@playwright/test";',
    "",
    'test("recorded browser workflow", async ({ page }) => {',
  ];
  const firstNav = actions.find((a) => a.kind === "navigate");
  lines.push(`  await page.goto(${JSON.stringify(firstNav?.url || startUrl || DEFAULT_BROWSER_URL)});`);

  for (const act of actions) {
    if (act.kind === "navigate" && act.url) {
      lines.push(`  await page.goto(${JSON.stringify(act.url)});`);
    } else if (act.kind === "click" && act.selector) {
      lines.push(`  await page.locator(${JSON.stringify(act.selector)}).first().click();`);
    } else if (act.kind === "type" && act.selector) {
      lines.push(
        `  await page.locator(${JSON.stringify(act.selector)}).first().fill(${JSON.stringify(act.value ?? "")});`,
      );
    } else if (act.kind === "submit" && act.selector) {
      lines.push(`  await page.locator(${JSON.stringify(act.selector)}).first().press("Enter");`);
    } else if (act.kind === "keypress" && act.value) {
      lines.push(`  await page.keyboard.press(${JSON.stringify(act.value)});`);
    }
  }

  lines.push("});");
  return lines.join("\n");
}

/**
 * Builds the idempotent DOM event recorder script injected into active browser tabs.
 */
export function buildBrowserRecorderInjectionScript(): string {
  return `(() => {
    if (window.__sapbotRecorderInstalled) return true;
    window.__sapbotRecorderInstalled = true;
    window.__sapbotRecorderActive = true;
    window.__sapbotRecordedEvents = window.__sapbotRecordedEvents || [];

    const cssEscape = (v) => (window.CSS && typeof window.CSS.escape === "function" ? window.CSS.escape(v) : String(v).replace(/[^a-zA-Z0-9_-]/g, "\\\\$&"));

    const makeId = () => "rec-" + Math.random().toString(36).slice(2, 10);

    const buildSelector = (el) => {
      if (!el || el.nodeType !== 1) return null;
      const testId = el.getAttribute("data-testid") || el.getAttribute("data-test");
      if (testId) return '[data-testid="' + String(testId).replace(/"/g, '\\\\"') + '"]';
      if (el.id) return "#" + cssEscape(el.id);
      const name = el.getAttribute("name");
      if (name) return el.tagName.toLowerCase() + '[name="' + String(name).replace(/"/g, '\\\\"') + '"]';
      const aria = el.getAttribute("aria-label");
      if (aria) return el.tagName.toLowerCase() + '[aria-label="' + String(aria).replace(/"/g, '\\\\"') + '"]';
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && parts.length < 4) {
        let seg = cur.tagName.toLowerCase();
        const parent = cur.parentElement;
        if (parent) {
          const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
          if (sameTag.length > 1) {
            seg += ":nth-of-type(" + (sameTag.indexOf(cur) + 1) + ")";
          }
        }
        parts.unshift(seg);
        if (cur.id) break;
        cur = parent;
      }
      return parts.join(" > ");
    };

    const onClick = (ev) => {
      if (!window.__sapbotRecorderActive) return;
      const target = ev.target instanceof Element ? ev.target.closest("a,button,input,select,textarea,[role='button']") || ev.target : null;
      if (!(target instanceof Element)) return;
      window.__sapbotRecordedEvents.push({
        id: makeId(),
        kind: "click",
        selector: buildSelector(target),
        url: location.href,
        value: null,
        timestamp: new Date().toISOString()
      });
    };

    const onChange = (ev) => {
      if (!window.__sapbotRecorderActive) return;
      const target = ev.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) return;
      const isSecret = target instanceof HTMLInputElement && target.type === "password";
      window.__sapbotRecordedEvents.push({
        id: makeId(),
        kind: "type",
        selector: buildSelector(target),
        value: isSecret ? "•••" : String(target.value ?? ""),
        url: location.href,
        timestamp: new Date().toISOString()
      });
    };

    const onSubmit = (ev) => {
      if (!window.__sapbotRecorderActive) return;
      const target = ev.target;
      if (!(target instanceof Element)) return;
      window.__sapbotRecordedEvents.push({
        id: makeId(),
        kind: "submit",
        selector: buildSelector(target),
        url: location.href,
        value: null,
        timestamp: new Date().toISOString()
      });
    };

    document.addEventListener("click", onClick, true);
    document.addEventListener("change", onChange, true);
    document.addEventListener("submit", onSubmit, true);

    window.__sapbotDrainRecorded = () => {
      const items = Array.isArray(window.__sapbotRecordedEvents) ? window.__sapbotRecordedEvents.slice() : [];
      window.__sapbotRecordedEvents = [];
      return items;
    };

    window.__sapbotStopRecorder = () => {
      window.__sapbotRecorderActive = false;
      window.__sapbotRecorderInstalled = false;
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("change", onChange, true);
      document.removeEventListener("submit", onSubmit, true);
      const items = Array.isArray(window.__sapbotRecordedEvents) ? window.__sapbotRecordedEvents.slice() : [];
      window.__sapbotRecordedEvents = [];
      return items;
    };

    return true;
  })()`;
}
