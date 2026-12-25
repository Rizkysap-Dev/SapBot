import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

export const UserPluginToolSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).default(""),
  command: z.string().trim().max(240).optional(),
});

export const UserPluginUiPanelSchema = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(80),
  entryHtml: z.string().trim().min(1).max(240),
});

export const UserPluginManifestSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9._-]*$/i, "Plugin id must be alphanumeric/hyphen/underscore"),
  name: z.string().trim().min(1).max(120),
  version: z.string().trim().min(1).max(40).default("1.0.0"),
  description: z.string().trim().max(500).default(""),
  author: z.string().trim().max(120).optional(),
  enabled: z.boolean().default(true),
  skills: z.array(z.string().trim().min(1).max(240)).max(50).default([]),
  tools: z.array(UserPluginToolSchema).max(50).default([]),
  hooks: z
    .array(z.enum(["beforeTurn", "afterTurn", "beforeTool", "afterTool"]))
    .max(4)
    .default([]),
  uiPanels: z.array(UserPluginUiPanelSchema).max(12).default([]),
  permissions: z.array(z.string().trim().min(1).max(80)).max(24).default([]),
});
export type UserPluginManifest = z.infer<typeof UserPluginManifestSchema>;

export interface LoadedUserPlugin {
  manifest: UserPluginManifest;
  directory: string;
  manifestPath: string;
  resolvedSkillPaths: string[];
  resolvedUiPanelPaths: Array<{ id: string; title: string; filePath: string }>;
  loadedAt: string;
}

export interface UserPluginLoadError {
  directory: string;
  error: string;
}

export interface UserPluginSnapshot {
  pluginsDir: string;
  plugins: LoadedUserPlugin[];
  errors: UserPluginLoadError[];
  scannedAt: string;
}

function resolveContainedPath(pluginRootReal: string, relPath: string): string | null {
  if (!relPath || relPath.includes("\0") || path.isAbsolute(relPath)) return null;
  const normalized = path.normalize(relPath);
  if (normalized === ".." || normalized.startsWith(`..${path.sep}`)) return null;
  const candidate = path.resolve(pluginRootReal, normalized);
  if (!existsSync(candidate)) return null;
  try {
    const real = realpathSync(candidate);
    if (real !== pluginRootReal && !real.startsWith(`${pluginRootReal}${path.sep}`)) {
      return null;
    }
    return real;
  } catch {
    return null;
  }
}

export function resolveDefaultPluginsDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.SAPBOT_PLUGINS_DIR?.trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), ".sapbot", "plugins");
}

/**
 * Discovers, validates, and loads user-installed plugins from `~/.sapbot/plugins`
 * (`sapbot-plugin.json` or `plugin.json`) with strict manifest validation and path containment.
 */
export class UserPluginLoader {
  readonly #pluginsDir: string;
  #snapshot: UserPluginSnapshot;

  constructor(pluginsDir?: string) {
    this.#pluginsDir = pluginsDir ? path.resolve(pluginsDir) : resolveDefaultPluginsDir();
    this.#snapshot = {
      pluginsDir: this.#pluginsDir,
      plugins: [],
      errors: [],
      scannedAt: new Date().toISOString(),
    };
  }

  get pluginsDir(): string {
    return this.#pluginsDir;
  }

  getSnapshot(): UserPluginSnapshot {
    return {
      pluginsDir: this.#snapshot.pluginsDir,
      plugins: [...this.#snapshot.plugins],
      errors: [...this.#snapshot.errors],
      scannedAt: this.#snapshot.scannedAt,
    };
  }

  getEnabledSkillPaths(): string[] {
    const paths: string[] = [];
    for (const plugin of this.#snapshot.plugins) {
      if (plugin.manifest.enabled === false) continue;
      for (const skillPath of plugin.resolvedSkillPaths) {
        paths.push(skillPath);
      }
    }
    return paths;
  }

  reload(): UserPluginSnapshot {
    const scannedAt = new Date().toISOString();
    const plugins: LoadedUserPlugin[] = [];
    const errors: UserPluginLoadError[] = [];

    if (!existsSync(this.#pluginsDir)) {
      this.#snapshot = { pluginsDir: this.#pluginsDir, plugins, errors, scannedAt };
      return this.getSnapshot();
    }

    let entries: Array<{ name: string; isDirectory: () => boolean }>;
    try {
      entries = readdirSync(this.#pluginsDir, { withFileTypes: true });
    } catch (err) {
      errors.push({
        directory: this.#pluginsDir,
        error: err instanceof Error ? err.message : String(err),
      });
      this.#snapshot = { pluginsDir: this.#pluginsDir, plugins, errors, scannedAt };
      return this.getSnapshot();
    }

    const seenIds = new Set<string>();
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".")) continue;
      const dirPath = path.join(this.#pluginsDir, entry.name);
      const manifestPath = existsSync(path.join(dirPath, "sapbot-plugin.json"))
        ? path.join(dirPath, "sapbot-plugin.json")
        : existsSync(path.join(dirPath, "plugin.json"))
          ? path.join(dirPath, "plugin.json")
          : null;
      if (!manifestPath) continue;

      try {
        const pluginRootReal = realpathSync(dirPath);
        const rawJson = JSON.parse(readFileSync(manifestPath, "utf8"));
        const manifest = UserPluginManifestSchema.parse(rawJson);
        if (seenIds.has(manifest.id)) {
          errors.push({
            directory: dirPath,
            error: `Duplicate plugin id "${manifest.id}".`,
          });
          continue;
        }
        seenIds.add(manifest.id);

        const resolvedSkillPaths: string[] = [];
        for (const relSkill of manifest.skills) {
          const safe = resolveContainedPath(pluginRootReal, relSkill);
          if (!safe) {
            throw new Error(`Invalid or out-of-bounds skill path "${relSkill}" in plugin "${manifest.id}".`);
          }
          resolvedSkillPaths.push(safe);
        }

        const resolvedUiPanelPaths: Array<{ id: string; title: string; filePath: string }> = [];
        for (const panel of manifest.uiPanels) {
          const safe = resolveContainedPath(pluginRootReal, panel.entryHtml);
          if (!safe) {
            throw new Error(
              `Invalid or out-of-bounds UI panel path "${panel.entryHtml}" in plugin "${manifest.id}".`,
            );
          }
          resolvedUiPanelPaths.push({ id: panel.id, title: panel.title, filePath: safe });
        }

        plugins.push({
          manifest,
          directory: pluginRootReal,
          manifestPath,
          resolvedSkillPaths,
          resolvedUiPanelPaths,
          loadedAt: scannedAt,
        });
      } catch (err) {
        errors.push({
          directory: dirPath,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    this.#snapshot = { pluginsDir: this.#pluginsDir, plugins, errors, scannedAt };
    return this.getSnapshot();
  }
}
