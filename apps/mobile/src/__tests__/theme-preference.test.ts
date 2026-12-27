import { describe, expect, it } from "bun:test";
import { createRequire } from "node:module";
import { DEFAULT_PERSONAL_SETTINGS, type PersonalSettings } from "@sapbot/contracts";
import { createPersonalSettingsSync } from "../context/personalSettingsSync";
import { createThemePreferenceStore, type MobileThemePreference, resolveThemeMode } from "../themePreference";

const settings = (appearanceMode: MobileThemePreference): PersonalSettings => ({
  ...DEFAULT_PERSONAL_SETTINGS,
  appearanceMode,
});

describe("mobile appearance", () => {
  it("configures automatic appearance with the native Expo module available to the app", () => {
    const fromApp = createRequire(new URL("../../package.json", import.meta.url));
    const { expo } = fromApp("./app.json");
    expect(expo.android.userInterfaceStyle ?? expo.userInterfaceStyle).toBe("automatic");
    expect(expo.ios.userInterfaceStyle ?? expo.userInterfaceStyle).toBe("automatic");
    expect(fromApp("expo-system-ui/expo-module.config.json").platforms).toContain("android");
  });

  it("follows the device only in system mode and preserves the fallback for unknown schemes", () => {
    expect(resolveThemeMode("system", "dark")).toBe("dark");
    expect(resolveThemeMode("system", "light")).toBe("light");
    expect(resolveThemeMode("system", null)).toBe("dark");
    expect(resolveThemeMode("dark", "light")).toBe("dark");
    expect(resolveThemeMode("light", "dark")).toBe("light");
  });

  it("notifies both settings and palette subscribers when a saved preference arrives", async () => {
    const store = createThemePreferenceStore(
      async () => "light",
      async () => {},
    );
    const selections: string[] = [];
    const modes: string[] = [];
    const unsubscribe = store.subscribe(() => selections.push(store.getSnapshot()));
    store.subscribe(() => modes.push(resolveThemeMode(store.getSnapshot(), "dark")));
    await store.load();
    unsubscribe();
    await store.set("system");
    expect(selections).toEqual(["light"]);
    expect(modes).toEqual(["light", "dark"]);
  });

  it("ignores invalid storage and a late startup read after an explicit system selection", async () => {
    const saved = Promise.withResolvers<string>();
    const store = createThemePreferenceStore(
      () => saved.promise,
      async () => {},
    );
    const load = store.load();
    await store.set("system");
    saved.resolve("light");
    expect(await load).toBe("system");
    const invalid = createThemePreferenceStore(
      async () => "other",
      async () => {},
    );
    expect(await invalid.load()).toBe("system");
  });

  it("applies changes immediately and persists them in order even after a failed write", async () => {
    const first = Promise.withResolvers<void>();
    const writes: string[] = [];
    const store = createThemePreferenceStore(
      async () => null,
      async (pref) => {
        writes.push(pref);
        if (pref === "light") await first.promise;
      },
    );
    const light = store.set("light");
    const dark = store.set("dark");
    expect(store.getSnapshot()).toBe("dark");
    await Promise.resolve();
    expect(writes).toEqual(["light"]);
    first.reject(new Error("Storage unavailable"));
    await expect(light).rejects.toThrow("Storage unavailable");
    await dark;
    expect(writes).toEqual(["light", "dark"]);
  });

  it("keeps the theme usable when no host is paired", async () => {
    const store = createThemePreferenceStore(
      async () => null,
      async () => {},
    );
    const sync = createPersonalSettingsSync(
      null,
      () => true,
      () => {},
      async () => {},
      store.set,
    );
    expect(await sync.updatePersonalSettings({ appearanceMode: "light" })).toBeNull();
    expect(store.getSnapshot()).toBe("light");
  });

  it("discards an older refresh and keeps rapid selections in order at the host", async () => {
    const read = Promise.withResolvers<PersonalSettings>();
    const first = Promise.withResolvers<PersonalSettings>();
    const sent: string[] = [];
    const themes: string[] = [];
    const snapshots: string[] = [];
    const sync = createPersonalSettingsSync(
      {
        getPersonalSettings: () => read.promise,
        updatePersonalSettings: async ({ appearanceMode }) => {
          if (!appearanceMode) throw new Error("Expected a theme patch");
          sent.push(appearanceMode);
          return sent.length === 1 ? first.promise : settings(appearanceMode);
        },
      },
      () => true,
      (snapshot) => snapshots.push(snapshot.appearanceMode),
      async () => {},
      async (pref) => {
        themes.push(pref);
      },
    );
    const refresh = sync.refreshPersonalSettings();
    await Promise.resolve();
    const light = sync.updatePersonalSettings({ appearanceMode: "light" });
    const dark = sync.updatePersonalSettings({ appearanceMode: "dark" });
    read.resolve(settings("system"));
    expect(await refresh).toBeNull();
    expect(sent).toEqual(["light"]);
    first.resolve(settings("light"));
    await Promise.all([light, dark]);
    expect(sent).toEqual(["light", "dark"]);
    expect(themes).toEqual(["light", "dark"]);
    expect(snapshots).toEqual(["light", "dark"]);
  });

  it("still loads the host theme if a language change overtakes the initial refresh", async () => {
    const read = Promise.withResolvers<PersonalSettings>();
    const themes: string[] = [];
    const languages: string[] = [];
    const snapshots: PersonalSettings[] = [];
    const updated = { ...settings("light"), language: "en" as const };
    const sync = createPersonalSettingsSync(
      { getPersonalSettings: () => read.promise, updatePersonalSettings: async () => updated },
      () => true,
      (snapshot) => snapshots.push(snapshot),
      async (language) => {
        languages.push(language);
      },
      async (theme) => {
        themes.push(theme);
      },
    );
    const loading = sync.refreshPersonalSettings();
    await Promise.resolve();
    await sync.updatePersonalSettings({ language: "en" });
    read.resolve({ ...settings("light"), language: "id" });
    expect(await loading).toBeNull();
    expect(snapshots).toEqual([updated]);
    expect(languages).toEqual(["en"]);
    expect(themes).toEqual(["light"]);
  });

  it("resumes after host failure, ignores unrelated patch echoes and refreshes from the active host", async () => {
    const themes: string[] = [];
    const sync = createPersonalSettingsSync(
      {
        getPersonalSettings: async () => settings("system"),
        updatePersonalSettings: async (patch) => {
          if (patch.appearanceMode) throw new Error("Offline");
          return settings("dark");
        },
      },
      () => true,
      () => {},
      async () => {},
      async (pref) => {
        themes.push(pref);
      },
    );
    await expect(sync.updatePersonalSettings({ appearanceMode: "light" })).rejects.toThrow("Offline");
    await sync.updatePersonalSettings({ language: "en" });
    expect(themes).toEqual(["light"]);
    await sync.refreshPersonalSettings();
    expect(themes).toEqual(["light", "system"]);
  });

  it("drops queued writes and late responses when the host changes", async () => {
    let active = true;
    const first = Promise.withResolvers<PersonalSettings>();
    const sent: Partial<PersonalSettings>[] = [];
    const published: PersonalSettings[] = [];
    const sync = createPersonalSettingsSync(
      {
        getPersonalSettings: async () => settings("system"),
        updatePersonalSettings: async (patch) => {
          sent.push(patch);
          return first.promise;
        },
      },
      () => active,
      (snapshot) => published.push(snapshot),
      async () => {},
      async () => {},
    );
    const write = sync.updatePersonalSettings({ appearanceMode: "light" });
    const queued = sync.updatePersonalSettings({ appearanceMode: "dark" });
    await Promise.resolve();
    active = false;
    first.resolve(settings("light"));
    expect(await Promise.all([write, queued])).toEqual([null, null]);
    expect(sent).toEqual([{ appearanceMode: "light" }]);
    expect(published).toEqual([]);
  });
});
