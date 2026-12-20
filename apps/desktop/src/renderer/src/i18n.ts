import type { PersonalSettings } from "@sapbot/contracts";
import { createContext, createElement, type ReactNode, useContext, useMemo } from "react";

export type AppLanguage = PersonalSettings["language"];

export interface SapBotStrings {
  ready: string;
  agentsWorking: string;
  newChat: string;
  agents: string;
  agentsAndChannels: string;
  channels: string;
  commandCenter: string;
  routines: string;
  workflows: string;
  tasks: string;
  meetings: string;
  schedule: string;
  usage: string;
  library: string;
  marketplace: string;
  settings: string;
  personalSettings: string;
  computerSettings: string;
  providersModels: string;
  pairPhone: string;
  checkForUpdates: string;
  exportBundle: string;
  importBundle: string;
  hostedSites: string;
  voiceDictation: string;
  dictating: string;
  close: string;
  save: string;
  cancel: string;
  deleteText: string;
  refresh: string;
}

const EN: SapBotStrings = {
  ready: "Ready",
  agentsWorking: "Working",
  newChat: "New Chat",
  agents: "Agents",
  agentsAndChannels: "Agents & Channels",
  channels: "Channels",
  commandCenter: "Command Center",
  routines: "Routines",
  workflows: "Workflows",
  tasks: "Tasks",
  meetings: "Meetings",
  schedule: "Schedule",
  usage: "Usage",
  library: "Library",
  marketplace: "Marketplace",
  settings: "Settings",
  personalSettings: "Personal Settings",
  computerSettings: "This Computer",
  providersModels: "Providers & Models",
  pairPhone: "Pair Phone",
  checkForUpdates: "Check for updates",
  exportBundle: "Export Instance Bundle",
  importBundle: "Import Bundle File",
  hostedSites: "Hosted Local Sites & Preview Servers",
  voiceDictation: "Voice dictation",
  dictating: "Listening… click mic to transcribe",
  close: "Close",
  save: "Save",
  cancel: "Cancel",
  deleteText: "Delete",
  refresh: "Refresh",
};

const ID: SapBotStrings = {
  ready: "Siap",
  agentsWorking: "Bekerja",
  newChat: "Obrolan Baru",
  agents: "Agen",
  agentsAndChannels: "Agen & Kanal",
  channels: "Kanal",
  commandCenter: "Pusat Komando",
  routines: "Rutinitas",
  workflows: "Alur Kerja",
  tasks: "Tugas",
  meetings: "Rapat",
  schedule: "Jadwal",
  usage: "Pemakaian",
  library: "Pustaka",
  marketplace: "Marketplace",
  settings: "Pengaturan",
  personalSettings: "Pengaturan Pribadi",
  computerSettings: "Komputer Ini",
  providersModels: "Provider & Model",
  pairPhone: "Hubungkan HP",
  checkForUpdates: "Periksa pembaruan",
  exportBundle: "Ekspor Bundel Instans",
  importBundle: "Impor File Bundel",
  hostedSites: "Situs Lokal & Server Pratinjau",
  voiceDictation: "Dikte suara",
  dictating: "Mendengarkan… klik mikrofon untuk transkripsi",
  close: "Tutup",
  save: "Simpan",
  cancel: "Batal",
  deleteText: "Hapus",
  refresh: "Muat Ulang",
};

const DICTIONARY: Record<AppLanguage, SapBotStrings> = {
  en: EN,
  id: ID,
};

export function getUiStrings(lang: AppLanguage | string | undefined): SapBotStrings {
  return lang === "id" ? DICTIONARY.id : DICTIONARY.en;
}

export interface I18nApi {
  language: AppLanguage;
  strings: SapBotStrings;
  t: (en: string, id: string) => string;
}

const DEFAULT_I18N: I18nApi = {
  language: "id",
  strings: ID,
  t: (_en: string, id: string) => id,
};

const I18nContext = createContext<I18nApi>(DEFAULT_I18N);

export function I18nProvider({
  language,
  children,
}: {
  language: AppLanguage | undefined;
  children: ReactNode;
}) {
  const safeLang: AppLanguage = language ?? "id";
  const value = useMemo<I18nApi>(() => {
    const strings = getUiStrings(safeLang);
    return {
      language: safeLang,
      strings,
      t: (en: string, id: string) => (safeLang === "id" ? id : en),
    };
  }, [safeLang]);

  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nApi {
  return useContext(I18nContext);
}
