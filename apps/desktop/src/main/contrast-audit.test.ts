import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { WEB_DASHBOARD_CSS } from "@sapbot/core";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");
const DESKTOP_RENDERER_DIR = path.join(REPO_ROOT, "apps/desktop/src/renderer/src");
const DESKTOP_CSS_PATH = path.join(DESKTOP_RENDERER_DIR, "styles/app.css");

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : clean;
  assert.match(full, /^[0-9a-fA-F]{6}$/, `Invalid hex color: ${hex}`);
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function compositeRgba(rgba: string, backdropHex: string): string {
  const match = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)$/i.exec(rgba.trim());
  assert.ok(match, `Invalid rgba color: ${rgba}`);
  const fg = [Number(match[1]), Number(match[2]), Number(match[3])];
  const alpha = Number(match[4]);
  const bg = parseHexRgb(backdropHex);
  const blended = fg.map((v, idx) => Math.round(v * alpha + (bg[idx] ?? 0) * (1 - alpha)));
  return `#${blended.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function channelToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex);
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);
}

function contrastRatio(bgHex: string, fgHex: string): number {
  const l1 = relativeLuminance(bgHex);
  const l2 = relativeLuminance(fgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "m");
  const match = re.exec(css);
  assert.ok(match?.[1], `Could not find CSS block for selector "${selector}"`);
  return match[1];
}

function parseCssVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    const varName = match[1];
    const varValue = match[2];
    if (varName && varValue !== undefined) {
      vars[varName] = varValue.trim();
    }
  }
  return vars;
}

function resolveVar(
  vars: Record<string, string>,
  name: string,
  fallbackVars?: Record<string, string>,
): string {
  const seen = new Set<string>();
  let value = vars[name] ?? fallbackVars?.[name];
  while (value?.startsWith("var(")) {
    const inner = /^var\(\s*(--[a-z0-9-]+)\s*(?:,\s*([^)]+))?\)$/i.exec(value);
    if (!inner?.[1] || seen.has(inner[1])) break;
    seen.add(inner[1]);
    value = vars[inner[1]] ?? fallbackVars?.[inner[1]] ?? inner[2]?.trim();
  }
  assert.ok(value, `Could not resolve CSS variable ${name}`);
  return value;
}

function resolveColorOnBackdrop(raw: string, backdropHex: string): string {
  return raw.startsWith("rgba(") ? compositeRgba(raw, backdropHex) : raw;
}

function collectTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsxFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("Desktop & Hosted Web Console WCAG 2.1 contrast audit", () => {
  it("meets WCAG AA (>= 4.5:1) for Desktop CSS button and badge pairs in Dark and Light modes", () => {
    const css = readFileSync(DESKTOP_CSS_PATH, "utf8");
    const darkVars = parseCssVars(extractCssBlock(css, ":root"));
    const lightVars = {
      ...darkVars,
      ...parseCssVars(extractCssBlock(css, '.sapbot-root[data-theme="light"]')),
    };

    const themes = [
      { name: "Desktop Dark", vars: darkVars, paneBg: resolveVar(darkVars, "--k3-bg-pane") },
      { name: "Desktop Light", vars: lightVars, paneBg: resolveVar(lightVars, "--k3-bg-pane") },
    ];

    for (const { name, vars, paneBg } of themes) {
      const pairs: Array<[label: string, bg: string, fg: string]> = [
        [
          "--sapbot-accent / --sapbot-on-accent",
          resolveVar(vars, "--sapbot-accent"),
          resolveVar(vars, "--sapbot-on-accent"),
        ],
        [
          "k3-cta-primary (--k3-text-primary / --k3-bg-sidebar)",
          resolveVar(vars, "--k3-text-primary"),
          resolveVar(vars, "--k3-bg-sidebar"),
        ],
        [
          "k3-cta-secondary (--k3-bg-surface / --k3-text-primary)",
          resolveVar(vars, "--k3-bg-surface"),
          resolveVar(vars, "--k3-text-primary"),
        ],
        [
          "k3-cta-danger",
          compositeRgba("rgba(240, 82, 82, 0.1)", paneBg),
          resolveVar(vars, "--k3-status-danger"),
        ],
        ["pane / --k3-text-primary", paneBg, resolveVar(vars, "--k3-text-primary")],
        ["pane / --k3-text-secondary", paneBg, resolveVar(vars, "--k3-text-secondary")],
      ];

      for (const [label, bg, fg] of pairs) {
        const ratio = contrastRatio(bg, fg);
        assert.ok(
          ratio >= 4.5,
          `${name} "${label}" (${fg} on ${bg}) has contrast ${ratio.toFixed(2)}:1 (< 4.5:1)`,
        );
      }
    }
  });

  it("prevents invisible bg-[var(--sapbot-accent)] + text-white and low-contrast solid buttons in Desktop renderer", () => {
    const files = collectTsxFiles(DESKTOP_RENDERER_DIR);
    const violations: string[] = [];

    for (const filePath of files) {
      const rel = path.relative(REPO_ROOT, filePath);
      const lines = readFileSync(filePath, "utf8").split("\n");

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? "";
        if (line.includes("bg-[var(--sapbot-accent)]") && /\btext-white\b/.test(line)) {
          violations.push(
            `${rel}:${i + 1} pairs bg-[var(--sapbot-accent)] with text-white (use text-[color:var(--sapbot-on-accent)])`,
          );
        }
        if (/\bbg-rose-500\b/.test(line) && !line.includes("bg-rose-500/") && /\btext-white\b/.test(line)) {
          violations.push(
            `${rel}:${i + 1} pairs solid bg-rose-500 with text-white (3.67:1; use bg-rose-600 / hover:bg-rose-700)`,
          );
        }
        if (/\bbg-\[#E5484D\]/i.test(line) && /\btext-white\b/.test(line)) {
          violations.push(`${rel}:${i + 1} pairs #E5484D with text-white (3.91:1; use bg-rose-600)`);
        }
        if (/\bbg-\[#F93498\]/i.test(line) && /\btext-white\b/.test(line)) {
          violations.push(`${rel}:${i + 1} pairs #F93498 with text-white (3.52:1; use #BE185D)`);
        }
        if (/\bbg-\[#FF4D8D\]/i.test(line) && /\btext-white\b/.test(line)) {
          violations.push(
            `${rel}:${i + 1} pairs #FF4D8D with text-white (3.22:1; use sapbot-solid-accent bg-rose-600)`,
          );
        }
        if (
          /\bbg-(?:amber|emerald|sky|cyan)-(?:400|500)\b/.test(line) &&
          /\btext-(?:zinc|slate|gray)-(?:900|950)\b/.test(line)
        ) {
          violations.push(
            `${rel}:${i + 1} pairs bright solid fill with theme-remapped text-zinc/slate/gray-950 (turns white in Light Mode; use text-[#090A0C])`,
          );
        }
        if (/\bbg-rose-950\b/.test(line) && /\btext-rose-1(?:00|50)\b/.test(line)) {
          violations.push(
            `${rel}:${i + 1} uses dark-only bg-rose-950 with light rose text (fails Light Mode contrast)`,
          );
        }
      }
    }

    assert.deepEqual(violations, []);
  });

  it("meets WCAG AA (>= 4.5:1) for Hosted Web Console buttons, badges, and pills in Dark and Light modes", () => {
    const darkVars = parseCssVars(extractCssBlock(WEB_DASHBOARD_CSS, ":root"));
    const lightVars = {
      ...darkVars,
      ...parseCssVars(extractCssBlock(WEB_DASHBOARD_CSS, 'html[data-theme="light"]')),
    };

    const themes = [
      { name: "Web Console Dark", vars: darkVars },
      { name: "Web Console Light", vars: lightVars },
    ];

    for (const { name, vars } of themes) {
      const paneBg = resolveVar(vars, "--k3-bg-pane");
      const pairs: Array<[label: string, bg: string, fg: string]> = [
        [
          ".btn-primary (--k3-cta-bg / --k3-cta-text)",
          resolveVar(vars, "--k3-cta-bg"),
          resolveVar(vars, "--k3-cta-text"),
        ],
        [
          ".btn-secondary (--k3-bg-surface / --k3-text-primary)",
          resolveVar(vars, "--k3-bg-surface"),
          resolveVar(vars, "--k3-text-primary"),
        ],
        [
          ".btn (--k3-bg-elevated / --k3-text-primary)",
          resolveVar(vars, "--k3-bg-elevated"),
          resolveVar(vars, "--k3-text-primary"),
        ],
        [
          ".btn-danger",
          resolveColorOnBackdrop(resolveVar(vars, "--k3-danger-bg"), paneBg),
          resolveVar(vars, "--k3-danger"),
        ],
        [
          ".btn-danger:hover",
          compositeRgba("rgba(240, 82, 82, 0.15)", paneBg),
          resolveVar(vars, "--k3-danger"),
        ],
        [
          ".mobile-dock-badge (--k3-warn / --k3-on-warn)",
          resolveVar(vars, "--k3-warn"),
          resolveVar(vars, "--k3-on-warn"),
        ],
        [
          ".channel-unread-pill (--k3-accent / --k3-on-accent)",
          resolveVar(vars, "--k3-accent"),
          resolveVar(vars, "--k3-on-accent"),
        ],
        [
          ".badge-safe",
          resolveColorOnBackdrop(resolveVar(vars, "--k3-safe-bg"), paneBg),
          resolveVar(vars, "--k3-safe"),
        ],
        [
          ".badge-warn",
          resolveColorOnBackdrop(resolveVar(vars, "--k3-warn-bg"), paneBg),
          resolveVar(vars, "--k3-warn"),
        ],
        [
          ".badge-accent",
          resolveColorOnBackdrop(resolveVar(vars, "--k3-accent-bg"), paneBg),
          resolveVar(vars, "--k3-accent"),
        ],
      ];

      for (const [label, bg, fg] of pairs) {
        const ratio = contrastRatio(bg, fg);
        assert.ok(
          ratio >= 4.5,
          `${name} "${label}" (${fg} on ${bg}) has contrast ${ratio.toFixed(2)}:1 (< 4.5:1)`,
        );
      }

      // Ensure --k3-accent-soft resolves cleanly for .channel-member-chip.selected
      assert.ok(resolveVar(vars, "--k3-accent-soft").length > 0);
    }

    assert.ok(WEB_DASHBOARD_CSS.includes("color: var(--k3-on-warn);"));
    assert.ok(WEB_DASHBOARD_CSS.includes("color: var(--k3-on-accent);"));
  });
});
