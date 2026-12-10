import type { VoiceStatus } from "@sapbot/contracts";
import { Mic, RefreshCw } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { type BandpassPcmCaptureHandle, createBandpassPcmCapture } from "../../lib/voice-audio.js";
import { SpectralHorizonCanvas, useLiveMicLevel } from "../SpectralHorizonCanvas.js";

export { RemoteFolderPickerModal } from "../RemoteFolderPickerModal.js";

export function SettingsCardGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className="space-y-2">
      <h2 className="k3-eyebrow px-1">{title}</h2>
      <div className="k3-pane overflow-hidden">{children}</div>
    </section>
  );
}

export function SettingsSwitchRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-[var(--k3-border-subtle)] p-4 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-[var(--k3-text-primary)]">{title}</div>
        <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--k3-text-secondary)]">
          {description}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition ${
          checked ? "bg-[#2CE58B]" : "bg-[var(--k3-border-strong)]"
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
            checked ? "translate-x-4" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsSelectRow({
  title,
  description,
  value,
  options,
  onChange,
}: {
  title: string;
  description: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (next: string) => void;
}): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--k3-border-subtle)] p-4 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-[var(--k3-text-primary)]">{title}</div>
        <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--k3-text-secondary)]">
          {description}
        </div>
      </div>
      <select
        aria-label={title}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="k3-input max-w-[260px] shrink-0 truncate px-3 py-1.5 text-xs font-medium"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function SettingsVoiceMicTestCard({ isId }: { isId: boolean }) {
  const [testing, setTesting] = useState(false);
  const { level, db, error } = useLiveMicLevel(testing);

  return (
    <div className="border-t border-[color:var(--k3-border-subtle)] p-4">
      <div className="sapbot-always-dark overflow-hidden rounded-2xl border border-slate-700/60 bg-[#030408]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#F5F7FA]">
              {isId ? "Tes Input Mikrofon" : "Live Mic Input Test"}
            </div>
            <div className="text-[11px] text-[#93959D]">
              {error
                ? error
                : testing
                  ? `${db} dB · ${
                      level > 0.12
                        ? isId
                          ? "Sinyal Suara Terdeteksi"
                          : "Voice Signal Clear"
                        : isId
                          ? "Berbicara untuk menguji level..."
                          : "Speak to test signal level..."
                    }`
                  : isId
                    ? "Aktifkan untuk menguji kejernihan mikrofon secara lokal."
                    : "Enable to visually verify your microphone input locally."}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTesting((prev) => !prev)}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition ${
              testing
                ? "border-[#2CE58B]/45 bg-[#2CE58B]/15 text-[#2CE58B]"
                : "border-white/15 bg-[#0D1018] text-[#E4E4E7] hover:border-cyan-400/50"
            }`}
          >
            {testing ? (isId ? "Hentikan Tes" : "Stop Test") : isId ? "Mulai Tes Mic" : "Test Mic"}
          </button>
        </div>

        <SpectralHorizonCanvas
          state={testing ? "listening" : "standby"}
          level={testing ? Math.max(0.18, level) : 0}
          height={58}
          horizon={0.44}
          bgColor="#030408"
          ariaLabel={isId ? "Visualisasi level mikrofon 3D" : "3D microphone input visualizer"}
        />
      </div>
    </div>
  );
}

export function SettingsVoiceHealthCard({
  isId,
  isRemote,
  platform,
  wakeEnabled,
  voiceEnabled,
  onStatusChange,
}: {
  isId: boolean;
  isRemote: boolean;
  platform?: string;
  wakeEnabled: boolean;
  voiceEnabled: boolean;
  onStatusChange?: (status: VoiceStatus | null) => void;
}) {
  const [status, setStatus] = useState<VoiceStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [testingStandby, setTestingStandby] = useState(false);
  const [standbyRms, setStandbyRms] = useState(0);
  const [standbyNoiseFloor, setStandbyNoiseFloor] = useState(0.0012);
  const [standbyDetected, setStandbyDetected] = useState(false);
  const [standbyError, setStandbyError] = useState<string | null>(null);
  const hostTagEn = isRemote ? "VPS" : platform === "darwin" ? "Mac" : "Computer";
  const hostTagId = isRemote ? "VPS" : platform === "darwin" ? "Mac" : "Komputer";

  const probe = async () => {
    setLoading(true);
    try {
      const res = await window.sapbot.voiceGetStatus();
      setStatus(res);
      onStatusChange?.(res);
    } catch {
      // Ignore transient diagnostic probe errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void probe();
  }, [wakeEnabled, voiceEnabled]);

  useEffect(() => {
    if (!testingStandby) {
      setStandbyRms(0);
      setStandbyNoiseFloor(0.0012);
      setStandbyDetected(false);
      setStandbyError(null);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let captureHandle: BandpassPcmCaptureHandle | null = null;

    const cleanup = () => {
      cancelled = true;
      if (captureHandle) {
        const handle = captureHandle;
        captureHandle = null;
        void handle.stop().catch(() => {});
      }
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
        stream = null;
      }
    };

    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setStandbyError(isId ? "Mikrofon tidak tersedia di lingkungan ini." : "Microphone unavailable.");
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          cleanup();
          return;
        }

        let noiseFloor = 0.0012;
        let lastUiUpdateAt = 0;
        let peakRmsWindow = 0;

        captureHandle = await createBandpassPcmCapture({
          stream,
          onChunk: (_chunk, rms) => {
            if (cancelled) return;
            const threshold = Math.max(0.0022, noiseFloor * 2.2);
            if (rms <= threshold) {
              noiseFloor = noiseFloor * 0.94 + Math.min(rms, 0.01) * 0.06;
            }
            if (rms > peakRmsWindow) peakRmsWindow = rms;

            const now = Date.now();
            if (now - lastUiUpdateAt >= 65) {
              lastUiUpdateAt = now;
              const level = peakRmsWindow;
              peakRmsWindow = 0;
              setStandbyRms(level);
              setStandbyNoiseFloor(noiseFloor);
              setStandbyDetected(level > threshold);
            }
          },
        });
        if (cancelled) {
          cleanup();
        }
      } catch (err) {
        if (!cancelled) {
          setStandbyError(
            err instanceof Error
              ? err.message
              : isId
                ? "Gagal membuka mikrofon Standby."
                : "Failed to open Standby microphone.",
          );
        }
      }
    })();

    return cleanup;
  }, [isId, testingStandby]);

  const speakerBad = status ? status.speakerMuted || status.speakerVolume === 0 : false;
  const micOk = status?.micPermission === "granted";
  const whisperOk = status ? status.whisperServerReady || status.whisperCliAvailable : false;
  const standbyThreshold = Math.max(0.0022, standbyNoiseFloor * 2.2);
  const standbyMeterPct = Math.min(100, Math.round((standbyRms / 0.03) * 100));
  const thresholdMarkerPct = Math.min(95, Math.max(5, Math.round((standbyThreshold / 0.03) * 100)));

  return (
    <div className="border-t border-[var(--k3-border-subtle)] px-4 py-3.5">
      <div className="k3-surface space-y-2.5 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {isId ? "Diagnostik Kesehatan Suara & Standby" : "Voice & Standby Health Diagnostics"}
            </div>
            <div className="text-[11px] text-[var(--k3-text-secondary)]">
              {isId
                ? `Memeriksa speaker ${hostTagId}, izin mikrofon, daemon Whisper lokal, dan listener 'Hai Sap'.`
                : `Checks ${hostTagEn} speaker output, microphone permission, local Whisper daemon, and 'Hai Sap' listener.`}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTestingStandby((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1 text-[11px] font-medium transition ${
                testingStandby ? "border-[#2CE58B]/50 bg-[#2CE58B]/15 text-[#2CE58B]" : "k3-cta-secondary"
              }`}
            >
              <Mic className="h-3 w-3" />
              <span>
                {testingStandby
                  ? isId
                    ? "Hentikan Tes Standby"
                    : "Stop Standby Test"
                  : isId
                    ? "Tes Mikrofon Standby"
                    : "Test Standby Mic"}
              </span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void probe()}
              className="k3-cta-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              <span>{isId ? "Cek Ulang" : "Re-check"}</span>
            </button>
          </div>
        </div>

        <div className="k3-pane grid grid-cols-1 divide-y divide-[var(--k3-border-subtle)] sm:grid-cols-2 sm:divide-y-0">
          <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-3 py-2 text-[11px] sm:border-r">
            <span className="text-[var(--k3-text-secondary)]">
              {isId ? `Speaker ${hostTagId}` : `${hostTagEn} Speaker`}
            </span>
            <span
              className={`font-mono font-semibold ${
                !status ? "text-[var(--k3-text-tertiary)]" : speakerBad ? "text-[#E5484D]" : "text-[#2CE58B]"
              }`}
            >
              {!status
                ? "..."
                : status.speakerMuted
                  ? `Muted (${status.speakerVolume ?? 0}%)`
                  : status.speakerVolume === 0
                    ? "Volume 0%"
                    : isId
                      ? `Aktif (${status.speakerVolume ?? "OK"}%)`
                      : `Active (${status.speakerVolume ?? "OK"}%)`}
            </span>
          </div>

          <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-3 py-2 text-[11px]">
            <span className="text-[var(--k3-text-secondary)]">
              {isId ? "Izin Mikrofon" : "Mic Permission"}
            </span>
            <span
              className={`font-mono font-semibold ${
                !status ? "text-[var(--k3-text-tertiary)]" : micOk ? "text-[#2CE58B]" : "text-[#FF9829]"
              }`}
            >
              {!status ? "..." : micOk ? (isId ? "Diizinkan (Granted)" : "Granted") : status.micPermission}
            </span>
          </div>

          <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-3 py-2 text-[11px] sm:border-r sm:border-b-0">
            <span className="text-[var(--k3-text-secondary)]">
              {isId ? "Mesin Whisper Lokal" : "Local Whisper Engine"}
            </span>
            <span
              className={`max-w-[190px] truncate font-mono font-semibold ${
                !status ? "text-[var(--k3-text-tertiary)]" : whisperOk ? "text-[#2CE58B]" : "text-[#FF9829]"
              }`}
              title={status?.whisperServerModel ?? undefined}
            >
              {!status
                ? "..."
                : status.whisperServerReady
                  ? `Server Ready (${status.whisperServerModel ?? "local"})`
                  : status.whisperCliAvailable
                    ? "whisper-cli Ready"
                    : isId
                      ? "Belum Terpasang"
                      : "Unavailable"}
            </span>
          </div>

          <div className="flex items-center justify-between px-3 py-2 text-[11px]">
            <span className="text-[var(--k3-text-secondary)]">
              {isId ? "Listener Standby" : "Standby Listener"}
            </span>
            <span
              className={`max-w-[190px] truncate font-mono font-semibold ${
                !status
                  ? "text-[var(--k3-text-tertiary)]"
                  : status.standbyError
                    ? "text-[#E5484D]"
                    : status.standbyActive
                      ? "text-[#2CE58B]"
                      : "text-[var(--k3-text-tertiary)]"
              }`}
              title={status?.standbyError ?? undefined}
            >
              {!status
                ? "..."
                : status.standbyError
                  ? `Error: ${status.standbyError}`
                  : status.standbyActive
                    ? isId
                      ? 'Aktif ("Hai Sap")'
                      : 'Active ("Hai Sap")'
                    : isId
                      ? "Nonaktif"
                      : "Inactive"}
            </span>
          </div>
        </div>

        {testingStandby ? (
          <div className="k3-pane space-y-1.5 px-3 py-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span
                className={
                  standbyDetected ? "font-semibold text-[#2CE58B]" : "text-[var(--k3-text-secondary)]"
                }
              >
                {standbyError
                  ? standbyError
                  : standbyDetected
                    ? isId
                      ? 'Suara santai terdeteksi — siap memicu "Hai Sap"'
                      : 'Relaxed speech detected — ready to trigger "Hai Sap"'
                    : isId
                      ? 'Coba ucapkan "Hai Sap" dengan suara santai...'
                      : 'Try saying "Hai Sap" in a normal relaxed voice...'}
              </span>
              <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                RMS {standbyRms.toFixed(4)} / {standbyThreshold.toFixed(4)}
              </span>
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-[var(--k3-bg-hover)]">
              <div
                style={{ width: `${standbyMeterPct}%` }}
                className={`h-full transition-all duration-75 ${
                  standbyDetected ? "bg-[#2CE58B]" : "bg-[#29E0D4]"
                }`}
              />
              <div
                style={{ left: `${thresholdMarkerPct}%` }}
                title={isId ? "Ambang pemicu Standby" : "Standby trigger threshold"}
                className="absolute top-0 bottom-0 w-0.5 bg-[#FF9829]"
              />
            </div>
          </div>
        ) : null}

        {speakerBad ? (
          <div className="rounded-lg border border-rose-500/35 bg-rose-950/30 px-3 py-1.5 text-[11px] text-rose-200">
            {isId
              ? `Speaker ${isRemote ? "VPS" : platform === "darwin" ? "macOS" : "komputer"} Anda sedang di-mute atau volume 0%. Unmute / naikkan volume ${hostTagId} agar suara asisten terdengar.`
              : `Your ${isRemote ? "VPS" : platform === "darwin" ? "macOS" : "computer"} speaker is muted or at 0% volume. Unmute / raise ${hostTagEn} volume so assistant voice replies can be heard.`}
          </div>
        ) : null}
      </div>
    </div>
  );
}
