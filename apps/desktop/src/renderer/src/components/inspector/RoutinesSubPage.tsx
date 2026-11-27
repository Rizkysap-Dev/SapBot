import type { RoutineImpactPreview, RoutineItem, SharedKvItem } from "@sapbot/contracts";
import { AlertTriangle, Pause, Play, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useI18n } from "../../i18n";

export interface RoutinesSubPageProps {
  agentId: string;
  routines: RoutineItem[];
  sharedKv: SharedKvItem[];
  onReloadRoutines: () => Promise<void>;
  onFlashSave: (text: string) => void;
  onSetError: (err: string | null) => void;
}

export function RoutinesSubPage({
  agentId,
  routines,
  sharedKv,
  onReloadRoutines,
  onFlashSave,
  onSetError,
}: RoutinesSubPageProps) {
  const { t } = useI18n();
  const [routineName, setRoutineName] = useState("");
  const [routinePrompt, setRoutinePrompt] = useState("");
  const [routineMinutes, setRoutineMinutes] = useState(60);
  const [routineCron, setRoutineCron] = useState("");
  const [startPaused, setStartPaused] = useState(true);
  const [confirmDeleteRoutineId, setConfirmDeleteRoutineId] = useState<string | null>(null);
  const [impactPreview, setImpactPreview] = useState<RoutineImpactPreview | null>(null);

  const handleAddRoutine = async (e: FormEvent) => {
    e.preventDefault();
    if (!routineName.trim() || !routinePrompt.trim()) return;
    try {
      onSetError(null);
      await window.sapbot.createRoutine({
        agentId,
        name: routineName.trim(),
        prompt: routinePrompt.trim(),
        intervalMinutes: Math.max(1, Number(routineMinutes) || 60),
        cronExpression: routineCron.trim() || null,
        enabled: !startPaused,
      });
      setRoutineName("");
      setRoutinePrompt("");
      setRoutineCron("");
      await onReloadRoutines();
      onFlashSave(
        startPaused
          ? t("Routine staged inactive for impact review", "Rutinitas dibuat nonaktif untuk tinjauan dampak")
          : t("Routine created", "Rutinitas dibuat"),
      );
    } catch (err) {
      onSetError(
        err instanceof Error ? err.message : t("Failed to create routine", "Gagal membuat rutinitas"),
      );
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-3">
      <form onSubmit={handleAddRoutine} className="sapbot-matte-card space-y-2 rounded-xl border p-3">
        <input
          value={routineName}
          onChange={(e) => setRoutineName(e.target.value)}
          aria-label={t("Routine title", "Judul rutinitas")}
          placeholder={t(
            "Routine title (e.g. Daily Standup Digest)",
            "Judul rutinitas (mis. Ringkasan Harian)",
          )}
          className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
        />
        <textarea
          rows={2}
          value={routinePrompt}
          onChange={(e) => setRoutinePrompt(e.target.value)}
          aria-label={t("Routine prompt", "Prompt rutinitas")}
          placeholder={t("Prompt to execute automatically...", "Prompt untuk dijalankan secara otomatis...")}
          className="sapbot-matte-inset w-full rounded-lg border p-2 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
        />
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            value={routineCron}
            onChange={(e) => setRoutineCron(e.target.value)}
            aria-label={t("Cron expression", "Ekspresi cron")}
            placeholder="Cron (*/15 * * * *)"
            className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 font-mono text-xs text-slate-100"
          />
          <input
            type="number"
            min={1}
            max={43200}
            value={routineMinutes}
            onChange={(e) => setRoutineMinutes(Number(e.target.value))}
            aria-label={t("Interval in minutes", "Interval dalam menit")}
            className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 text-xs text-slate-100"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
          <input
            type="checkbox"
            checked={startPaused}
            onChange={(e) => setStartPaused(e.target.checked)}
            className="accent-emerald-500"
          />
          <span>
            {t(
              "Create staged inactive until impact preview is approved",
              "Buat nonaktif bertahap hingga pratinjau dampak disetujui",
            )}
          </span>
        </label>
        <button
          type="submit"
          className="sapbot-linear-cta w-full rounded-lg py-1.5 text-xs font-semibold transition"
        >
          {t("Create Routine", "Buat Rutinitas")}
        </button>
      </form>

      {impactPreview && (
        <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              <span>
                {t("Activation Impact Preview:", "Pratinjau Dampak Aktivasi:")} {impactPreview.routineName}
              </span>
            </div>
            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] uppercase text-amber-300">
              {impactPreview.impactLevel} impact
            </span>
          </div>
          <div className="text-[11px] text-slate-300">
            {t("Agent:", "Agen:")} <strong>{impactPreview.agentName}</strong> (
            {impactPreview.agentPermissionMode}) • {impactPreview.scheduleSummary} • Host:{" "}
            {impactPreview.requiredHost}
          </div>
          {impactPreview.nextRunAt && (
            <div className="text-[11px] text-slate-400">
              {t("Next scheduled run:", "Jadwal berikutnya:")}{" "}
              {new Date(impactPreview.nextRunAt).toLocaleString()}
            </div>
          )}
          <div className="text-[11px] text-slate-400">
            {t("Inferred tools:", "Perkiraan alat:")} {impactPreview.inferredToolNeeds.join(", ")}
          </div>
          {impactPreview.downstreamHandoffs.length > 0 && (
            <div className="text-[11px] text-sky-300">
              {t("Downstream handoffs:", "Operan lanjut:")}{" "}
              {impactPreview.downstreamHandoffs.map((h) => `→ ${h.toAgentName}`).join(", ")}
            </div>
          )}
          {impactPreview.nonInteractiveWarnings.length > 0 && (
            <ul className="list-disc pl-4 text-[11px] text-rose-300">
              {impactPreview.nonInteractiveWarnings.map((w, idx) => (
                <li key={`${idx}-${w}`}>{w}</li>
              ))}
            </ul>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setImpactPreview(null)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300"
            >
              {t("Cancel", "Batal")}
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  await window.sapbot.toggleRoutine(impactPreview.routineId, true);
                  setImpactPreview(null);
                  await onReloadRoutines();
                  onFlashSave(t("Routine activated after impact review", "Rutinitas diaktifkan"));
                } catch (err) {
                  onSetError(err instanceof Error ? err.message : "Failed to enable routine");
                }
              }}
              className="rounded-lg bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-[#090A0C] hover:bg-emerald-400"
            >
              {t("Confirm & Activate", "Konfirmasi & Aktifkan")}
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto">
        {routines.map((r) => {
          const notes = sharedKv.filter(
            (kv) => kv.namespace === `routine:${r.id}` || kv.namespace === `routine_agent:${agentId}`,
          );
          return (
            <div key={r.id} className="sapbot-matte-card rounded-xl border p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-semibold text-slate-100">{r.name}</span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title={
                      r.enabled
                        ? t("Pause routine", "Jeda rutinitas")
                        : t("Resume routine", "Lanjutkan rutinitas")
                    }
                    aria-label={
                      r.enabled
                        ? t(`Pause routine ${r.name}`, `Jeda rutinitas ${r.name}`)
                        : t(`Resume routine ${r.name}`, `Lanjutkan rutinitas ${r.name}`)
                    }
                    onClick={async () => {
                      onSetError(null);
                      try {
                        if (!r.enabled) {
                          const preview = await window.sapbot.previewRoutineImpact(r.id);
                          if (preview) {
                            setImpactPreview(preview);
                            return;
                          }
                        }
                        await window.sapbot.toggleRoutine(r.id, !r.enabled);
                        await onReloadRoutines();
                      } catch (err) {
                        onSetError(
                          err instanceof Error
                            ? err.message
                            : t("Failed to update routine", "Gagal memperbarui rutinitas"),
                        );
                      }
                    }}
                    className={`rounded p-1 ${
                      r.enabled ? "text-amber-400 hover:bg-amber-500/15" : "text-slate-300 hover:bg-slate-800"
                    }`}
                  >
                    {r.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    title={t("Run routine now", "Jalankan rutinitas sekarang")}
                    aria-label={t(`Run routine ${r.name} now`, `Jalankan rutinitas ${r.name} sekarang`)}
                    onClick={async () => {
                      onSetError(null);
                      try {
                        await window.sapbot.runRoutineNow(r.id);
                        await onReloadRoutines();
                        onFlashSave(t("Routine triggered", "Rutinitas dijalankan"));
                      } catch (err) {
                        onSetError(
                          err instanceof Error
                            ? err.message
                            : t("Failed to run routine", "Gagal menjalankan rutinitas"),
                        );
                      }
                    }}
                    className="rounded p-1 text-emerald-400 hover:bg-emerald-500/15"
                  >
                    <Play className="h-3.5 w-3.5" />
                  </button>
                  {confirmDeleteRoutineId === r.id ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          setConfirmDeleteRoutineId(null);
                          onSetError(null);
                          try {
                            await window.sapbot.deleteRoutine(r.id);
                            await onReloadRoutines();
                            onFlashSave(t("Routine deleted", "Rutinitas dihapus"));
                          } catch (err) {
                            onSetError(
                              err instanceof Error
                                ? err.message
                                : t("Failed to delete routine", "Gagal menghapus rutinitas"),
                            );
                          }
                        }}
                        className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                      >
                        {t("Delete", "Hapus")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteRoutineId(null)}
                        className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteRoutineId(r.id)}
                      aria-label={t(`Delete routine ${r.name}`, `Hapus rutinitas ${r.name}`)}
                      title={t("Delete routine", "Hapus rutinitas")}
                      className="rounded p-1 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <p className="mt-1 line-clamp-2 text-slate-400">{r.prompt}</p>
              {notes.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1 border-t border-slate-800/70 pt-2">
                  {notes.slice(0, 6).map((kv) => (
                    <span
                      key={`${kv.namespace}:${kv.key}`}
                      className="rounded border border-slate-800 bg-slate-900/70 px-1.5 py-0.5 text-[10px]"
                    >
                      <span className="font-mono text-emerald-300">{kv.key}:</span>{" "}
                      <span className="text-slate-300">{kv.value}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
