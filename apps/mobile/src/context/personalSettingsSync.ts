import type { PersonalSettings } from "@sapbot/contracts";
import type { SapBotMobileClient } from "../client";
import { isThemePreference, type MobileThemePreference } from "../themePreference";

export function createPersonalSettingsSync(
  client: Pick<SapBotMobileClient, "getPersonalSettings" | "updatePersonalSettings"> | null,
  isCurrent: () => boolean,
  publish: (settings: PersonalSettings) => void,
  setLanguage: (language: "id" | "en") => Promise<void>,
  setTheme: (pref: MobileThemePreference) => Promise<void>,
) {
  let revision = 0;
  let latestRefresh = 0;
  let languageChange = 0;
  let themeChange = 0;
  let writes = Promise.resolve();

  async function refreshPersonalSettings() {
    if (!client) return null;
    const request = ++revision;
    latestRefresh = request;
    await writes;
    if (!isCurrent() || request !== latestRefresh) return null;
    const settings = await client.getPersonalSettings();
    if (!isCurrent() || request !== latestRefresh) return null;
    // A newer patch invalidates the full snapshot, but untouched preferences still need to load.
    if (request === revision) publish(settings);
    await Promise.all([
      request > languageChange && (settings.language === "id" || settings.language === "en")
        ? setLanguage(settings.language)
        : null,
      request > themeChange && isThemePreference(settings.appearanceMode)
        ? setTheme(settings.appearanceMode)
        : null,
    ]);
    return isCurrent() && request === revision ? settings : null;
  }

  async function updatePersonalSettings(patch: Partial<PersonalSettings>) {
    if (!isCurrent()) return null;
    const request = ++revision;
    if (patch.language !== undefined) languageChange = request;
    if (patch.appearanceMode !== undefined) themeChange = request;
    // Apply the selection immediately, including when unpaired. A late host echo must not reapply it.
    const local = isThemePreference(patch.appearanceMode) ? setTheme(patch.appearanceMode) : null;
    const remote = writes.then(async () => {
      if (!client || !isCurrent()) return null;
      const settings = await client.updatePersonalSettings(patch);
      if (!isCurrent()) return null;
      publish(settings);
      if (request === languageChange && (settings.language === "id" || settings.language === "en")) {
        await setLanguage(settings.language);
      }
      return settings;
    });
    // The host returns a complete settings snapshot for each patch. Preserve submission order.
    writes = remote.then(
      () => {},
      () => {},
    );
    const [updated] = await Promise.all([remote, local]);
    return updated;
  }

  return { refreshPersonalSettings, updatePersonalSettings };
}
