import type { Agent } from "@sapbot/contracts";
import { Mic, MicOff, Volume2, VolumeX } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";
import { speakWithSafeFallback } from "../../lib/voice-audio.js";
import { BotAvatar } from "../BotAvatar.js";
import { SpectralHorizonCanvas } from "../SpectralHorizonCanvas.js";

export interface Voice3DTabProps {
  agent: Agent;
  liveVoiceMode: boolean;
  dictating: boolean;
  onToggleLiveVoice?: () => void;
  onToggleDictation?: () => void;
  onSetError: (err: string | null) => void;
}

export function Voice3DTab({
  agent,
  liveVoiceMode,
  dictating,
  onToggleLiveVoice,
  onToggleDictation,
  onSetError,
}: Voice3DTabProps) {
  const { language, t } = useI18n();
  const [voiceTestText, setVoiceTestText] = useState(
    t(
      "Hello! I am ready to collaborate in your workspace.",
      "Halo! Saya siap membantu pekerjaan di ruang kerja Anda.",
    ),
  );
  const [speakingSample, setSpeakingSample] = useState(false);

  return (
    <div className="space-y-3 pt-1">
      <div className="sapbot-always-dark overflow-hidden rounded-2xl border border-slate-700/60 bg-[#030408]">
        <div className="flex items-center justify-between gap-2.5 px-4 pt-3.5 pb-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="shrink-0 overflow-hidden rounded-full">
              <BotAvatar
                accent={agent.accent}
                shape={agent.avatarShape}
                color={agent.chatColor}
                size={30}
                running={dictating || speakingSample || agent.status === "running"}
              />
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-[#F5F7FA]">
                {t("Live Voice Mode", "Mode Suara Langsung")} · {agent.name}
              </div>
              <div className="truncate text-[11px] text-[#93959D]">
                {dictating
                  ? t("Listening via microphone...", "Mendengarkan melalui mikrofon...")
                  : speakingSample
                    ? t("Speaking preview aloud...", "Membacakan pratinjau suara...")
                    : liveVoiceMode
                      ? t("Hands-free session active", "Sesi live hands-free aktif")
                      : t("Ready for voice session", "Siap untuk sesi suara")}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onToggleDictation?.()}
            disabled={!onToggleDictation}
            className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 ${
              dictating
                ? "sapbot-solid-accent bg-rose-600 text-white hover:bg-rose-700"
                : "bg-[#F5F7FA] text-[#05060A] hover:bg-white"
            }`}
          >
            {dictating ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
            <span>{dictating ? t("Stop", "Stop") : t("Speak", "Bicara")}</span>
          </button>
        </div>

        <SpectralHorizonCanvas
          state={
            dictating ? "listening" : speakingSample ? "speaking" : liveVoiceMode ? "speaking" : "standby"
          }
          level={dictating ? 0.85 : speakingSample ? 0.78 : liveVoiceMode ? 0.48 : 0}
          height={128}
          horizon={0.45}
          bgColor="#030408"
          onClick={() => onToggleDictation?.()}
          ariaLabel={t("Toggle voice dictation", "Mulai atau hentikan dikte suara")}
        />
      </div>

      <div className="space-y-2">
        {onToggleLiveVoice ? (
          <div className="k3-surface flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-[var(--k3-text-primary)]">
                {t("In-Chat Live Voice Loop", "Mode Suara Chat (Live Loop)")}
              </div>
              <div className="line-clamp-2 text-[10.5px] text-[var(--k3-text-tertiary)]">
                {t(
                  "Speak replies only for Live Voice mic turns (typed chat stays silent)",
                  "Balas suara khusus input Live Voice (ketik & dikte tetap teks)",
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleLiveVoice}
              className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                liveVoiceMode ? "border-[#2CE58B]/40 bg-[#2CE58B]/15 text-[#2CE58B]" : "k3-cta-secondary"
              }`}
            >
              {liveVoiceMode ? t("Live ON", "AKTIF") : t("Live OFF", "MATI")}
            </button>
          </div>
        ) : null}

        <div className="k3-surface flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5">
          <span className="min-w-0 flex-1 truncate text-xs text-[var(--k3-text-secondary)]">
            {t("Language Detection", "Bahasa & Aksentuasi")}
          </span>
          <span className="shrink-0 text-xs font-semibold text-cyan-400">
            {t("Auto (ID / EN)", "Otomatis (ID / EN)")}
          </span>
        </div>

        <div className="k3-surface flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5">
          <span className="min-w-0 flex-1 truncate text-xs text-[var(--k3-text-secondary)]">
            {t("Floating Voice HUD ('Hai Sap')", "Spotlight Global ('Hai Sap')")}
          </span>
          <button
            type="button"
            onClick={() => void window.sapbot.voiceHudShow("ui")}
            className="k3-cta-secondary shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold text-amber-400 hover:border-amber-400/40"
          >
            {t("Summon HUD", "Buka HUD")}
          </button>
        </div>
      </div>

      <div className="k3-surface space-y-2.5 rounded-2xl p-3">
        <div className="k3-eyebrow flex items-center justify-between gap-2">
          <span className="min-w-0 flex-1 truncate">{t("TTS Sound Check", "Uji Suara Balasan (TTS)")}</span>
          <Volume2 className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
        </div>
        <input
          type="text"
          aria-label={t("Speech preview text", "Teks pratinjau suara")}
          value={voiceTestText}
          onChange={(e) => setVoiceTestText(e.target.value)}
          className="k3-input w-full min-w-0 rounded-xl px-3 py-2 text-xs"
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              if (!voiceTestText.trim()) return;
              setSpeakingSample(true);
              onSetError(null);
              try {
                const res = await speakWithSafeFallback(window.sapbot, voiceTestText.trim(), {
                  language: language === "id" ? "id" : "en",
                });
                if (!res.ok && res.error && res.error !== "Speech cancelled.") {
                  onSetError(res.error);
                }
              } catch (err) {
                onSetError(
                  err instanceof Error ? err.message : t("Speech preview failed", "Pratinjau suara gagal"),
                );
              } finally {
                setSpeakingSample(false);
              }
            }}
            className="flex-1 inline-flex h-8 items-center justify-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/25"
            title={t("Speak Preview", "Putar Suara")}
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>{t("Speak Preview", "Putar Suara")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSpeakingSample(false);
              void window.sapbot
                .voiceStopSpeaking()
                .catch((err) =>
                  onSetError(
                    err instanceof Error
                      ? err.message
                      : t("Failed to stop voice", "Gagal menghentikan suara"),
                  ),
                );
            }}
            className="k3-cta-secondary inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-xl px-3 text-xs"
            title={t("Stop", "Stop")}
          >
            <VolumeX className="h-3.5 w-3.5" />
            <span>{t("Stop", "Stop")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
