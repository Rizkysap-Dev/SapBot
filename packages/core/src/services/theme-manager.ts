import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { type ThemePalette, ThemePaletteSchema } from "@sapbot/contracts";

const BUILTIN_THEMES: readonly ThemePalette[] = [
  {
    id: "horizon-matte-dark",
    name: "Horizon Matte Gelap (Default)",
    appearance: "dark",
    source: "builtin",
    colors: {
      canvas: "#08090A",
      frame: "#0E0F12",
      sidebar: "#0E0F12",
      surface: "#141518",
      text: "#F4F4F5",
      textMuted: "#93959D",
      border: "#1F2025",
      accent: "#F4F5F7",
      accentForeground: "#090A0C",
      success: "#2CE58B",
      warning: "#FF9829",
      danger: "#FF5468",
    },
  },
  {
    id: "horizon-matte-light",
    name: "Horizon Matte Terang",
    appearance: "light",
    source: "builtin",
    colors: {
      canvas: "#F5F6F8",
      frame: "#FFFFFF",
      sidebar: "#FFFFFF",
      surface: "#F5F6F8",
      text: "#0F1013",
      textMuted: "#6B6D76",
      border: "#E2E4E9",
      accent: "#111216",
      accentForeground: "#FFFFFF",
      success: "#10B981",
      warning: "#F59E0B",
      danger: "#EF4444",
    },
  },
  {
    id: "sapbot-dark",
    name: "Obsidian Matte",
    appearance: "dark",
    source: "builtin",
    colors: {
      canvas: "#141414",
      frame: "#161616",
      sidebar: "#0E0E0E",
      surface: "#1F1F1F",
      text: "#F5F5F5",
      textMuted: "#A8A8A8",
      border: "#262626",
      accent: "#1E86FC",
      accentForeground: "#FFFFFF",
      success: "#14C16F",
      warning: "#F59312",
      danger: "#FB2B3E",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night (Omarchy)",
    appearance: "dark",
    source: "builtin",
    colors: {
      canvas: "#1a1b26",
      frame: "#13141c",
      sidebar: "#13141c",
      surface: "#24283b",
      text: "#a9b1d6",
      textMuted: "#565f89",
      border: "#414868",
      accent: "#7aa2f7",
      accentForeground: "#1a1b26",
      success: "#9ece6a",
      warning: "#e0af68",
      danger: "#f7768e",
    },
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    appearance: "dark",
    source: "builtin",
    colors: {
      canvas: "#1e1e2e",
      frame: "#181825",
      sidebar: "#11111b",
      surface: "#313244",
      text: "#cdd6f4",
      textMuted: "#a6adc8",
      border: "#45475a",
      accent: "#cba6f7",
      accentForeground: "#11111b",
      success: "#a6e3a1",
      warning: "#f9e2af",
      danger: "#f38ba8",
    },
  },
  {
    id: "emerald-matrix",
    name: "Emerald Carbon",
    appearance: "dark",
    source: "builtin",
    colors: {
      canvas: "#050b09",
      frame: "#091410",
      sidebar: "#060e0b",
      surface: "#11241d",
      text: "#e2f8f0",
      textMuted: "#6ca38f",
      border: "#19382d",
      accent: "#10b981",
      accentForeground: "#050b09",
      success: "#34d399",
      warning: "#f59e0b",
      danger: "#f43f5e",
    },
  },
  {
    id: "daylight-paper",
    name: "SapBot Terang (Paper)",
    appearance: "light",
    source: "builtin",
    colors: {
      canvas: "#FCFCFC",
      frame: "#FCFCFC",
      sidebar: "#F5F5F5",
      surface: "#FFFFFF",
      text: "#1C1C1C",
      textMuted: "#616161",
      border: "#E5E5E5",
      accent: "#1E86FC",
      accentForeground: "#FFFFFF",
      success: "#14C16F",
      warning: "#F59312",
      danger: "#FB2B3E",
    },
  },
];

export class ThemeManager {
  readonly themesDir: string;

  constructor(workspaceRoot: string) {
    this.themesDir = path.join(workspaceRoot, "themes");
    mkdirSync(this.themesDir, { recursive: true });
  }

  listThemes(): ThemePalette[] {
    const custom: ThemePalette[] = [];
    if (existsSync(this.themesDir)) {
      const files = readdirSync(this.themesDir).filter((f) => f.endsWith(".json"));
      for (const file of files) {
        const id = path
          .basename(file, ".json")
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-");
        try {
          const raw = JSON.parse(readFileSync(path.join(this.themesDir, file), "utf8")) as Record<
            string,
            unknown
          >;
          const candidate = ThemePaletteSchema.safeParse({
            id,
            name: raw.name ?? id,
            appearance: raw.appearance ?? "dark",
            colors: raw.colors,
            source: "file",
          });
          if (candidate.success) {
            custom.push(candidate.data);
          }
        } catch {
          // Ignore invalid user theme files
        }
      }
    }
    return [...BUILTIN_THEMES, ...custom];
  }
}
