import type { Agent, PersonalSettings, ThemePalette, UpdateAgentInput } from "@sapbot/contracts";
import type React from "react";
import { useState } from "react";
import { useI18n } from "../../../i18n";
import { isDarwinPlatform } from "../../../utils/platform-labels.js";
import { ACCENT_HEX, BotAvatar, BotShapeAndColorPicker } from "../../BotAvatar.js";
import { SettingsCardGroup, SettingsSelectRow, SettingsSwitchRow } from "../SettingsPrimitives.js";

export interface AppearanceTabProps {
  personalSettings: PersonalSettings;
  onUpdatePersonal: (patch: Partial<PersonalSettings>) => Promise<void>;
  platform?: string;
  agents: Agent[];
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  themes: ThemePalette[];
  activeThemeId: string;
  onSelectTheme: (themeId: string) => Promise<void>;
}

export function AppearanceTab({
  personalSettings,
  onUpdatePersonal,
  platform,
  agents,
  onUpdateAgent,
  themes,
  activeThemeId,
  onSelectTheme,
}: AppearanceTabProps): React.JSX.Element {
  const { t } = useI18n();
  const isMacHost = isDarwinPlatform(platform);
  const [customBotAgentId, setCustomBotAgentId] = useState<string>("");

  return (
    <div className="space-y-6">
      <SettingsCardGroup title={t("Theme & Color Palette", "Tema & Palet Warna")}>
        <SettingsSelectRow
          title={t("Appearance mode", "Mode tampilan")}
          description={t(
            "Follow operating system appearance or lock to Dark / Light.",
            "Ikuti tampilan sistem operasi atau kunci ke Gelap / Terang.",
          )}
          value={personalSettings.appearanceMode}
          options={[
            { value: "dark", label: t("Dark", "Gelap") },
            { value: "light", label: t("Light", "Terang") },
            { value: "system", label: t("System", "Sistem") },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              appearanceMode: val as PersonalSettings["appearanceMode"],
            })
          }
        />
        {isMacHost ? (
          <>
            <SettingsSwitchRow
              title={t("Translucent macOS window", "Jendela transparan macOS")}
              description={t(
                "Enable frosted vibrancy behind the window stage (macOS only).",
                "Aktifkan efek kaca transparan di balik latar jendela (khusus macOS).",
              )}
              checked={personalSettings.transparentWindow}
              onChange={(checked) => void onUpdatePersonal({ transparentWindow: checked })}
            />
            {personalSettings.transparentWindow ? (
              <div className="px-4 pb-3 text-[11px] text-amber-300/90">
                {t(
                  "Note: Changing macOS window transparency between solid and translucent requires restarting SapBot to rebuild the native window frame cleanly.",
                  "Catatan: Mengubah mode jendela transparan macOS memerlukan restart SapBot agar bingkai jendela native diterapkan sepenuhnya.",
                )}
              </div>
            ) : null}
          </>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("SapBot mark color", "Warna logo SapBot")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Accent fill for the top-bar SapBot emblem.",
                "Warna aksen untuk ikon logo SapBot di bilah atas.",
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {(
              [
                { id: "sky", hex: "#3B9EFF", label: "Sky" },
                { id: "emerald", hex: "#2CE58B", label: "Emerald" },
                { id: "violet", hex: "#A67BFF", label: "Violet" },
                { id: "amber", hex: "#FF9829", label: "Amber" },
                { id: "rose", hex: "#FF4D8D", label: "Rose" },
                { id: "cyan", hex: "#29E0D4", label: "Cyan" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.label}
                aria-label={opt.label}
                onClick={() => void onUpdatePersonal({ logoColor: opt.id })}
                className={`h-5 w-5 rounded-full border transition ${
                  personalSettings.logoColor === opt.id
                    ? "scale-110 border-transparent ring-2 ring-[var(--sapbot-accent)] ring-offset-2 ring-offset-[var(--sapbot-surface)]"
                    : "border-transparent opacity-75 hover:opacity-100"
                }`}
                style={{ backgroundColor: opt.hex }}
              />
            ))}
          </div>
        </div>
        <div className="border-t border-[var(--k3-border-subtle)] p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("Color Palettes", "Palet Warna")}
              </div>
              <div className="text-[11px] text-[var(--k3-text-tertiary)]">
                {t(
                  "Built-in palettes and custom JSON themes from ~/.sapbot/themes",
                  "Palet bawaan dan tema JSON kustom dari ~/.sapbot/themes",
                )}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {themes.map((theme) => {
              const active = theme.id === activeThemeId;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => void onSelectTheme(theme.id)}
                  className={`flex flex-col rounded-xl border p-3 text-left transition ${
                    active
                      ? "sapbot-active-chip"
                      : "k3-surface text-[var(--k3-text-primary)] hover:border-[var(--k3-border-strong)]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--k3-text-primary)]">{theme.name}</span>
                    <span className="k3-elevated rounded px-1.5 py-0.5 text-[9px] uppercase text-[var(--k3-text-tertiary)]">
                      {theme.appearance}
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center gap-1.5">
                    <span
                      className="h-4 w-4 rounded-full border border-white/15"
                      style={{ background: theme.colors.canvas }}
                    />
                    <span
                      className="h-4 w-4 rounded-full border border-white/15"
                      style={{ background: theme.colors.surface }}
                    />
                    <span
                      className="h-4 w-4 rounded-full border border-white/15"
                      style={{ background: theme.colors.accent }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
        <SettingsSelectRow
          title={t("Chat bubble style", "Gaya gelembung obrolan")}
          description={t(
            "Choose filled accent bubbles or minimal flat message rows.",
            "Pilih gelembung berwarna aksen atau baris pesan datar minimal.",
          )}
          value={personalSettings.bubbleStyle}
          options={[
            { value: "filled", label: t("Filled bubble", "Gelembung terisi") },
            { value: "minimal", label: t("Minimal flat", "Datar minimal") },
          ]}
          onChange={(val) => void onUpdatePersonal({ bubbleStyle: val as PersonalSettings["bubbleStyle"] })}
        />
        <SettingsSelectRow
          title={t("Chat background pattern", "Pola latar obrolan")}
          description={t(
            "Subtle background texture behind conversations.",
            "Tekstur latar belakang halus di balik percakapan.",
          )}
          value={personalSettings.chatBackground}
          options={[
            { value: "default", label: t("Default clean", "Polos default") },
            { value: "dots", label: t("Subtle dots", "Titik-titik halus") },
            { value: "grid", label: t("Engineering grid", "Kisi teknik") },
            { value: "aurora", label: t("Aurora glow", "Cahaya aurora") },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              chatBackground: val as PersonalSettings["chatBackground"],
            })
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] p-4">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Your chat color (Dark & Light)", "Warna obrolan Anda (Gelap & Terang)")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Separate bubble accent colors used in dark mode and light mode.",
                "Warna aksen terpisah untuk gelembung pesan di mode gelap dan mode terang.",
              )}
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-medium text-[var(--k3-text-tertiary)]">
                {t("Dark", "Gelap")}
              </span>
              {["#1E1F25", "#10b981", "#8b5cf6", "#0ea5e9", "#f59e0b", "#f43f5e", "#06b6d4"].map((hex) => (
                <button
                  key={`dark-${hex}`}
                  type="button"
                  aria-label={t(`Dark chat bubble color ${hex}`, `Warna gelembung obrolan gelap ${hex}`)}
                  onClick={() => void onUpdatePersonal({ chatColor: hex })}
                  className={`h-5 w-5 rounded-full border transition ${
                    personalSettings.chatColor === hex
                      ? "scale-110 border-transparent ring-2 ring-[var(--sapbot-accent)] ring-offset-2 ring-offset-[var(--sapbot-surface)]"
                      : hex === "#1E1F25"
                        ? "border-zinc-500/45 opacity-90 hover:opacity-100"
                        : "border-transparent opacity-75 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-medium text-[var(--k3-text-tertiary)]">
                {t("Light", "Terang")}
              </span>
              {["#111216", "#059669", "#7c3aed", "#0284c7", "#d97706", "#e11d48", "#0891b2"].map((hex) => (
                <button
                  key={`light-${hex}`}
                  type="button"
                  aria-label={t(`Light chat bubble color ${hex}`, `Warna gelembung obrolan terang ${hex}`)}
                  onClick={() => void onUpdatePersonal({ chatColorLight: hex })}
                  className={`h-5 w-5 rounded-full border transition ${
                    (personalSettings.chatColorLight ?? personalSettings.chatColor) === hex
                      ? "scale-110 border-transparent ring-2 ring-[var(--sapbot-accent)] ring-offset-2 ring-offset-[var(--sapbot-surface)]"
                      : hex === "#111216"
                        ? "border-zinc-500/45 opacity-90 hover:opacity-100"
                        : "border-transparent opacity-75 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t(
          "Bot Shape (Default: Round) & Multi-Color Studio",
          "Bentuk Bot (Default: Bulat) & Palet Banyak Warna",
        )}
      >
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("Global Default Shape for New Bots", "Bentuk Default Global untuk Bot Baru")}
              </div>
              <div className="text-[11px] text-[var(--k3-text-tertiary)]">
                {t(
                  "Round stays the system default; switch or customize any agent shape & color below.",
                  "Bulat tetap menjadi default sistem; ubah bentuk atau warna per agen di bawah.",
                )}
              </div>
            </div>
            {personalSettings.defaultBotShape !== "bulat" && (
              <button
                type="button"
                onClick={() => void onUpdatePersonal({ defaultBotShape: "bulat" })}
                className="sapbot-active-chip rounded-full border px-3 py-1 text-[11px] font-semibold hover:brightness-110"
              >
                {t("Reset Default to Round", "Kembalikan Default ke Bulat")}
              </button>
            )}
          </div>

          {agents.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-y border-[var(--k3-border-subtle)] py-2.5">
              <span className="k3-eyebrow mr-1">{t("Configure Agent:", "Atur Agen:")}</span>
              {agents.map((ag) => {
                const targetAgent = agents.find((a) => a.id === customBotAgentId) ?? agents[0];
                const isTarget = targetAgent?.id === ag.id;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    onClick={() => setCustomBotAgentId(ag.id)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                      isTarget
                        ? "sapbot-active-chip"
                        : "k3-surface text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)]"
                    }`}
                  >
                    <BotAvatar accent={ag.accent} shape={ag.avatarShape} color={ag.chatColor} size={20} />
                    <span className="max-w-[110px] truncate">{ag.name}</span>
                  </button>
                );
              })}
            </div>
          )}

          {(() => {
            const targetAgent = agents.find((a) => a.id === customBotAgentId) ?? agents[0] ?? null;
            const activeShape = targetAgent?.avatarShape ?? personalSettings.defaultBotShape ?? "bulat";
            const prefersLight =
              personalSettings.appearanceMode === "light" ||
              (personalSettings.appearanceMode === "system" &&
                typeof document !== "undefined" &&
                document.documentElement.dataset.theme === "light");
            const activeColor = targetAgent
              ? (targetAgent.chatColor ?? ACCENT_HEX[targetAgent.accent])
              : (personalSettings.chatColor ?? (prefersLight ? "#111216" : "#F8FAFC"));
            return (
              <BotShapeAndColorPicker
                language={personalSettings.language}
                shape={activeShape}
                color={activeColor}
                onChangeShape={(nextShape) => {
                  if (targetAgent) {
                    void onUpdateAgent({ id: targetAgent.id, avatarShape: nextShape });
                  } else {
                    void onUpdatePersonal({ defaultBotShape: nextShape });
                  }
                }}
                onChangeColor={(hex) => {
                  if (targetAgent) {
                    void onUpdateAgent({ id: targetAgent.id, chatColor: hex });
                  } else {
                    void onUpdatePersonal({ chatColor: hex });
                  }
                }}
              />
            );
          })()}
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup title={t("Text & Typography", "Teks & Tipografi")}>
        <SettingsSelectRow
          title={t("Language", "Bahasa")}
          description={t(
            "Display language for SapBot menus and interface labels.",
            "Bahasa tampilan untuk menu dan label antarmuka SapBot.",
          )}
          value={personalSettings.language === "id" ? "id" : "en"}
          options={[
            { value: "id", label: "🇮🇩 Bahasa Indonesia" },
            { value: "en", label: "🇺🇸 English" },
          ]}
          onChange={(val) => void onUpdatePersonal({ language: val as PersonalSettings["language"] })}
        />
        <SettingsSelectRow
          title={t("Interface size (Zoom)", "Ukuran antarmuka (Zoom)")}
          description={t(
            "Scale the entire SapBot desktop interface.",
            "Skalakan seluruh antarmuka desktop SapBot.",
          )}
          value={personalSettings.interfaceSize}
          options={[
            { value: "80", label: t("80% (Compact)", "80% (Ringkas)") },
            { value: "90", label: "90%" },
            { value: "100", label: t("100% (Default)", "100% (Bawaan)") },
            { value: "110", label: "110%" },
            { value: "120", label: t("120% (Large)", "120% (Besar)") },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              interfaceSize: val as PersonalSettings["interfaceSize"],
            })
          }
        />
        <SettingsSelectRow
          title={t("Interface font", "Font antarmuka")}
          description={t(
            "Primary typeface for conversations and navigation.",
            "Jenis huruf utama untuk percakapan dan navigasi.",
          )}
          value={personalSettings.interfaceFont}
          options={[
            { value: "Inter", label: "Inter" },
            { value: "System UI", label: "System UI (-apple-system)" },
            { value: "SF Pro Display", label: "SF Pro Display" },
            { value: "Plus Jakarta Sans", label: "Plus Jakarta Sans" },
          ]}
          onChange={(val) =>
            void onUpdatePersonal({
              interfaceFont: val as PersonalSettings["interfaceFont"],
            })
          }
        />
        <SettingsSelectRow
          title={t("Code font", "Font kode")}
          description={t(
            "Monospace typeface for code blocks, terminal output, and tool diffs.",
            "Jenis huruf monospace untuk blok kode, keluaran terminal, dan diff alat.",
          )}
          value={personalSettings.codeFont}
          options={[
            { value: "JetBrains Mono", label: "JetBrains Mono" },
            { value: "SF Mono", label: "SF Mono" },
            { value: "Fira Code", label: "Fira Code" },
            { value: "Menlo", label: "Menlo" },
          ]}
          onChange={(val) => void onUpdatePersonal({ codeFont: val as PersonalSettings["codeFont"] })}
        />
      </SettingsCardGroup>
    </div>
  );
}
