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
      <h2 className="px-1 text-xs font-semibold tracking-wider text-slate-400 uppercase">{title}</h2>
      <div className="sapbot-matte-card overflow-hidden rounded-2xl border shadow-lg">{children}</div>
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
    <div className="flex items-center justify-between gap-4 border-t border-slate-800/70 p-4 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-slate-100">{title}</div>
        <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition ${
          checked ? "bg-[#2CE58B]" : "bg-slate-700"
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
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/70 p-4 first:border-t-0">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-slate-100">{title}</div>
        <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{description}</div>
      </div>
      <select
        aria-label={title}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="sapbot-matte-inset max-w-[260px] shrink-0 truncate rounded-xl border px-3 py-1.5 text-xs font-medium text-slate-100 focus:border-zinc-500 focus:outline-none"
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
    <div className="border-t border-slate-800/70 p-4">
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
    <div className="border-t border-slate-800/70 px-4 py-3.5">
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {isId ? "Diagnostik Kesehatan Suara & Standby" : "Voice & Standby Health Diagnostics"}
            </div>
            <div className="text-[11px] text-slate-400">
              {isId
                ? `Memeriksa speaker ${hostTagId}, izin mikrofon, daemon Whisper lokal, dan listener 'Hai Sap'.`
                : `Checks ${hostTagEn} speaker output, microphone permission, local Whisper daemon, and 'Hai Sap' listener.`}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTestingStandby((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                testingStandby
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                  : "border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/50"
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              <span>{isId ? "Cek Ulang" : "Re-check"}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{isId ? `Speaker ${hostTagId}` : `${hostTagEn} Speaker`}</span>
            <span
              className={`font-semibold ${
                !status ? "text-slate-400" : speakerBad ? "text-rose-300" : "text-emerald-300"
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

          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{isId ? "Izin Mikrofon" : "Mic Permission"}</span>
            <span
              className={`font-semibold ${
                !status ? "text-slate-400" : micOk ? "text-emerald-300" : "text-amber-300"
              }`}
            >
              {!status ? "..." : micOk ? (isId ? "Diizinkan (Granted)" : "Granted") : status.micPermission}
            </span>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{isId ? "Mesin Whisper Lokal" : "Local Whisper Engine"}</span>
            <span
              className={`font-semibold truncate max-w-[190px] ${
                !status ? "text-slate-400" : whisperOk ? "text-emerald-300" : "text-amber-300"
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

          <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-[11px]">
            <span className="text-slate-400">{isId ? "Listener Standby" : "Standby Listener"}</span>
            <span
              className={`font-semibold truncate max-w-[190px] ${
                !status
                  ? "text-slate-400"
                  : status.standbyError
                    ? "text-rose-300"
                    : status.standbyActive
                      ? "text-emerald-300"
                      : "text-slate-400"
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
          <div className="rounded-lg border border-slate-800/90 bg-slate-900/70 px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className={standbyDetected ? "font-semibold text-emerald-300" : "text-slate-300"}>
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
              <span className="font-mono text-[10px] text-slate-400">
                RMS {standbyRms.toFixed(4)} / {standbyThreshold.toFixed(4)}
              </span>
            </div>
            <div className="relative h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                style={{ width: `${standbyMeterPct}%` }}
                className={`h-full transition-all duration-75 ${
                  standbyDetected ? "bg-emerald-400" : "bg-cyan-400/75"
                }`}
              />
              <div
                style={{ left: `${thresholdMarkerPct}%` }}
                title={isId ? "Ambang pemicu Standby" : "Standby trigger threshold"}
                className="absolute top-0 bottom-0 w-0.5 bg-amber-400/90"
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
