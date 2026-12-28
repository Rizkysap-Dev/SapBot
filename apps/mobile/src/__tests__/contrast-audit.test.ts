import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { HORIZON, HORIZON_LIGHT, type HorizonPalette } from "../themePalette";

const MOBILE_ROOT = path.resolve(import.meta.dir, "../..");

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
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
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe("Mobile WCAG 2.1 button & surface contrast audit", () => {
  const palettes: Array<{ name: string; palette: HorizonPalette }> = [
    { name: "HORIZON (Dark)", palette: HORIZON },
    { name: "HORIZON_LIGHT (Light)", palette: HORIZON_LIGHT },
  ];

  for (const { name, palette } of palettes) {
    it(`meets WCAG AA (>= 4.5:1) for all semantic button, chip, badge, and text pairs in ${name}`, () => {
      expect(palette.accentText).toBe(palette.onAccent);

      const pairs: Array<[label: string, bg: string, fg: string, minRatio?: number]> = [
        ["accent / onAccent", palette.accent, palette.onAccent],
        ["accent / accentText", palette.accent, palette.accentText],
        ["dockActiveBg / dockActiveFg", palette.dockActiveBg, palette.dockActiveFg],
        ["accentSurface / text", palette.accentSurface, palette.text],
        ["emeraldSolid / onEmerald", palette.emeraldSolid, palette.onEmerald],
        ["dangerSolid / onDanger", palette.dangerSolid, palette.onDanger],
        ["amberSolid / onAmber", palette.amberSolid, palette.onAmber],
        ["skySolid / onSky", palette.skySolid, palette.onSky],
        ["card / text", palette.card, palette.text],
        ["card / textSecondary", palette.card, palette.textSecondary],
        ["card / textMuted", palette.card, palette.textMuted],
        ["surface / text", palette.surface, palette.text],
        ["surface / textSecondary", palette.surface, palette.textSecondary],
        ["surface / textMuted", palette.surface, palette.textMuted],
        ["card / danger status text", palette.card, palette.danger],
        ["surface / danger status text", palette.surface, palette.danger],
        [
          "card / settings category ok summary",
          palette.card,
          palette.mode === "light" ? "#047857" : palette.emerald,
        ],
        [
          "card / settings category warn summary",
          palette.card,
          palette.mode === "light" ? "#92400E" : palette.amber,
        ],
      ];

      for (const [label, bg, fg, minRatio = 4.5] of pairs) {
        const ratio = contrastRatio(bg, fg);
        expect(
          ratio,
          `${name} pair "${label}" (${fg} on ${bg}) has contrast ${ratio.toFixed(2)}:1 (< ${minRatio}:1)`,
        ).toBeGreaterThanOrEqual(minRatio);
      }
    });
  }

  it("prevents hardcoded white text on palette.accent and low-contrast palette.accentSoft backgrounds", () => {
    const files = [
      ...collectSourceFiles(path.join(MOBILE_ROOT, "src")),
      ...collectSourceFiles(path.join(MOBILE_ROOT, "app")),
    ];

    const violations: string[] = [];

    for (const filePath of files) {
      const rel = path.relative(MOBILE_ROOT, filePath);
      const src = readFileSync(filePath, "utf8");
      const lines = src.split("\n");

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? "";
        const windowText = lines.slice(i, Math.min(lines.length, i + 10)).join("\n");

        // Guard 1: palette.accent background must never pair with hardcoded #FFF / #FFFFFF text.
        if (
          /backgroundColor:\s*[^,\n}]*palette\.accent\b/.test(line) &&
          /color:\s*["']#(?:fff|ffffff)["']/i.test(windowText)
        ) {
          violations.push(`${rel}:${i + 1} uses hardcoded white text on palette.accent background`);
        }

        // Guard 2: palette.accentSoft is a high-contrast text/icon tint, never a chip/button background.
        if (/backgroundColor:\s*[^,\n}]*palette\.accentSoft\b/.test(line)) {
          violations.push(
            `${rel}:${i + 1} uses palette.accentSoft as a backgroundColor (use palette.accentSurface)`,
          );
        }

        // Guard 3: solid destructive buttons/badges must use palette.dangerSolid + palette.onDanger, not palette.danger + #FFFFFF.
        if (
          /backgroundColor:\s*[^,\n}]*palette\.danger\b/.test(line) &&
          /color:\s*["']#(?:fff|ffffff)["']/i.test(windowText)
        ) {
          violations.push(
            `${rel}:${i + 1} uses hardcoded white text on palette.danger (use palette.dangerSolid/onDanger)`,
          );
        }

        // Guard 4: solid emerald buttons must use palette.emeraldSolid + palette.onEmerald, not palette.emerald + hardcoded hex.
        if (
          /backgroundColor:\s*[^,\n}]*palette\.emerald\b/.test(line) &&
          /color:\s*(?:isLight\s*\?[^,}]+|["']#[0-9a-fA-F]{3,6}["'])/.test(windowText)
        ) {
          violations.push(
            `${rel}:${i + 1} uses hardcoded text color on palette.emerald (use palette.emeraldSolid/onEmerald)`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("ensures previously affected Mobile button components use semantic contrast tokens", () => {
    const accentTokenFiles = [
      "src/components/GlobalAdminUnlockModal.tsx",
      "src/components/settings/PinSecuritySection.tsx",
      "src/components/MobileInboxModal.tsx",
      "src/components/agents/ChannelsTabView.tsx",
      "src/components/agents/WorkspaceHubTabView.tsx",
      "src/components/chat/AgentInspectorModal.tsx",
      "src/components/settings/ProvidersVaultSection.tsx",
      "src/components/ExpandableTextArea.tsx",
      "src/components/MobileMarkdown.tsx",
    ];
    for (const rel of accentTokenFiles) {
      const src = readFileSync(path.join(MOBILE_ROOT, rel), "utf8");
      expect(src, `${rel} should use palette.onAccent`).toContain("palette.onAccent");
    }
  });
});
