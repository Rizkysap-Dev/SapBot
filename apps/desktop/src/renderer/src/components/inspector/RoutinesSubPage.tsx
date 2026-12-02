import type { RoutineImpactPreview, RoutineItem, SharedKvItem } from "@sapbot/contracts";
import { Pause, Pencil, Play, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useI18n } from "../../i18n";
import { RoutineImpactPreviewPanel } from "../RoutineImpactPreviewPanel.js";

type PendingActivation =
  | { mode: "toggle"; routineId: string; preview: RoutineImpactPreview }
  | {
      mode: "create";
      draft: {
        agentId: string;
        name: string;
        prompt: string;
        intervalMinutes: number;
        cronExpression: string | null;
      };
      preview: RoutineImpactPreview;
    };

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
  const [routineCatchUp, setRoutineCatchUp] = useState(true);
  const [startPaused, setStartPaused] = useState(true);
  const [confirmDeleteRoutineId, setConfirmDeleteRoutineId] = useState<string | null>(null);
  const [editingRoutineId, setEditingRoutineId] = useState<string | null>(null);
  const [editRoutineName, setEditRoutineName] = useState("");
  const [editRoutinePrompt, setEditRoutinePrompt] = useState("");
  const [editRoutineMinutes, setEditRoutineMinutes] = useState(60);
  const [editRoutineCron, setEditRoutineCron] = useState("");
  const [editRoutineCatchUp, setEditRoutineCatchUp] = useState(true);
  const [savingRoutineEdit, setSavingRoutineEdit] = useState(false);
  const [pendingActivation, setPendingActivation] = useState<PendingActivation | null>(null);
  const [confirming, setConfirming] = useState(false);

  const startEditingRoutine = (routine: RoutineItem) => {
    setEditingRoutineId(routine.id);
    setEditRoutineName(routine.name);
    setEditRoutinePrompt(routine.prompt);
    setEditRoutineMinutes(routine.intervalMinutes);
    setEditRoutineCron(routine.cronExpression ?? "");
    setEditRoutineCatchUp(routine.catchUpMissed !== false);
    setConfirmDeleteRoutineId(null);
    onSetError(null);
  };

  const handleSaveRoutineEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingRoutineId || !editRoutineName.trim() || !editRoutinePrompt.trim() || savingRoutineEdit) {
      return;
    }
    setSavingRoutineEdit(true);
    onSetError(null);
    try {
      await window.sapbot.updateRoutine({
        id: editingRoutineId,
        name: editRoutineName.trim(),
        prompt: editRoutinePrompt.trim(),
        intervalMinutes: Math.max(1, Number(editRoutineMinutes) || 60),
        cronExpression: editRoutineCron.trim() || null,
        catchUpMissed: editRoutineCatchUp,
      });
      setEditingRoutineId(null);
      await onReloadRoutines();
      onFlashSave(t("Routine updated", "Rutinitas diperbarui"));
    } catch (err) {
      onSetError(
        err instanceof Error ? err.message : t("Failed to update routine", "Gagal memperbarui rutinitas"),
      );
    } finally {
      setSavingRoutineEdit(false);
    }
  };

  const handleAddRoutine = async (e: FormEvent) => {
    e.preventDefault();
    if (!routineName.trim() || !routinePrompt.trim()) return;
    const draft = {
      agentId,
      name: routineName.trim(),
      prompt: routinePrompt.trim(),
      intervalMinutes: Math.max(1, Number(routineMinutes) || 60),
      cronExpression: routineCron.trim() || null,
    };
    try {
      onSetError(null);
      if (!startPaused) {
        const preview = await window.sapbot.previewRoutineImpactDraft(draft);
        setPendingActivation({ mode: "create", draft, preview });
        return;
      }
      await window.sapbot.createRoutine({
        ...draft,
        catchUpMissed: routineCatchUp,
        enabled: false,
      });
      setRoutineName("");
      setRoutinePrompt("");
      setRoutineCron("");
      await onReloadRoutines();
      onFlashSave(
        t("Routine staged inactive for impact review", "Rutinitas dibuat nonaktif untuk tinjauan dampak"),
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
        <label className="flex items-center gap-2 text-[11px] text-slate-300">
          <input
            type="checkbox"
            checked={routineCatchUp}
            onChange={(e) => setRoutineCatchUp(e.target.checked)}
            className="rounded border-slate-700 bg-slate-900"
          />
          <span>
            {t(
              "Catch up missed runs once after sleep/downtime",
              "Susul eksekusi yang terlewat sekali setelah tidur/offline",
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

      {pendingActivation && (
        <RoutineImpactPreviewPanel
          preview={pendingActivation.preview}
          confirming={confirming}
          onCancel={() => setPendingActivation(null)}
          onConfirm={async () => {
            setConfirming(true);
            try {
              onSetError(null);
              if (pendingActivation.mode === "toggle") {
                await window.sapbot.toggleRoutine(pendingActivation.routineId, true);
                onFlashSave(t("Routine activated after impact review", "Rutinitas diaktifkan"));
              } else {
                await window.sapbot.createRoutine({
                  ...pendingActivation.draft,
                  enabled: true,
                });
                setRoutineName("");
                setRoutinePrompt("");
                setRoutineCron("");
                onFlashSave(
                  t("Routine created and activated after impact review", "Rutinitas dibuat & diaktifkan"),
                );
              }
              setPendingActivation(null);
              await onReloadRoutines();
            } catch (err) {
              onSetError(err instanceof Error ? err.message : "Failed to enable routine");
            } finally {
              setConfirming(false);
            }
          }}
        />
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
                            setPendingActivation({ mode: "toggle", routineId: r.id, preview });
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
                  <button
                    type="button"
                    title={t("Edit routine", "Ubah rutinitas")}
                    aria-label={t(`Edit routine ${r.name}`, `Ubah rutinitas ${r.name}`)}
                    onClick={() =>
                      editingRoutineId === r.id ? setEditingRoutineId(null) : startEditingRoutine(r)
                    }
                    className={`rounded p-1 ${
                      editingRoutineId === r.id
                        ? "bg-sky-500/20 text-sky-300"
                        : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                    }`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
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
              {(r.quotaHoldUntil && Date.parse(r.quotaHoldUntil) > Date.now()) ||
              (r.missedRunCount ?? 0) > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                  {r.quotaHoldUntil && Date.parse(r.quotaHoldUntil) > Date.now() ? (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                      {t("Quota hold active", "Tahan kuota (429) aktif")}
                    </span>
                  ) : null}
                  {(r.missedRunCount ?? 0) > 0 ? (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                      {t(`Missed: ${r.missedRunCount}`, `Terlewat: ${r.missedRunCount}`)}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {editingRoutineId === r.id && (
                <form
                  onSubmit={handleSaveRoutineEdit}
                  className="mt-2 space-y-2 border-t border-slate-800/80 pt-2"
                >
                  <input
                    value={editRoutineName}
                    onChange={(e) => setEditRoutineName(e.target.value)}
                    aria-label={t("Edit routine title", "Ubah judul rutinitas")}
                    placeholder={t("Routine title", "Judul rutinitas")}
                    className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 text-xs text-slate-100"
                  />
                  <textarea
                    rows={2}
                    value={editRoutinePrompt}
                    onChange={(e) => setEditRoutinePrompt(e.target.value)}
                    aria-label={t("Edit routine prompt", "Ubah prompt rutinitas")}
                    placeholder={t("Routine prompt", "Prompt rutinitas")}
                    className="sapbot-matte-inset w-full rounded-lg border p-2 text-xs text-slate-100"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={editRoutineCron}
                      onChange={(e) => setEditRoutineCron(e.target.value)}
                      aria-label={t("Edit cron expression", "Ubah ekspresi cron")}
                      placeholder="Cron (*/15 * * * *)"
                      className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 font-mono text-xs text-slate-100"
                    />
                    <input
                      type="number"
                      min={1}
                      value={editRoutineMinutes}
                      onChange={(e) => setEditRoutineMinutes(Math.max(1, Number(e.target.value) || 60))}
                      aria-label={t("Edit interval minutes", "Ubah interval menit")}
                      className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 text-xs text-slate-100"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
                      <input
                        type="checkbox"
                        checked={editRoutineCatchUp}
                        onChange={(e) => setEditRoutineCatchUp(e.target.checked)}
                        className="rounded border-slate-700 bg-slate-900"
                      />
                      <span>{t("Catch up missed", "Susul terlewat")}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingRoutineId(null)}
                        className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                      >
                        {t("Cancel", "Batal")}
                      </button>
                      <button
                        type="submit"
                        disabled={savingRoutineEdit || !editRoutineName.trim() || !editRoutinePrompt.trim()}
                        className="sapbot-linear-cta rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                      >
                        {savingRoutineEdit ? t("Saving...", "Menyimpan...") : t("Save", "Simpan")}
                      </button>
                    </div>
                  </div>
                </form>
              )}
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
