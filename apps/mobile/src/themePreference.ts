export type MobileThemePreference = "system" | "dark" | "light";

export function isThemePreference(value: unknown): value is MobileThemePreference {
  return value === "system" || value === "dark" || value === "light";
}

export function resolveThemeMode(pref: MobileThemePreference, scheme: string | null | undefined) {
  return pref === "system" ? (scheme === "light" ? "light" : "dark") : pref;
}

export function createThemePreferenceStore(
  read: () => Promise<string | null>,
  write: (pref: MobileThemePreference) => Promise<void>,
) {
  let current: MobileThemePreference = "system";
  let lastWrite: Promise<void> | undefined;
  const listeners = new Set<() => void>();

  function publish(next: MobileThemePreference) {
    if (current === next) return;
    current = next;
    for (const notify of listeners) notify();
  }

  return {
    getSnapshot: () => current,
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    async load() {
      const saved = await read();
      // Startup reads must never replace a user choice or a host sync, even a choice of "system".
      if (!lastWrite && isThemePreference(saved)) publish(saved);
      return current;
    },
    set(pref: MobileThemePreference) {
      const save = () => write(pref);
      const result = (lastWrite ?? Promise.resolve()).then(save);
      lastWrite = result.catch(() => {});
      publish(pref);
      return result;
    },
  };
}
