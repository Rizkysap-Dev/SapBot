import type { RoutineImpactPreview } from "@sapbot/contracts";
import { AlertTriangle } from "lucide-react";
import { useI18n } from "../i18n";

export interface RoutineImpactPreviewPanelProps {
  preview: RoutineImpactPreview;
  confirming?: boolean;
  compact?: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export function RoutineImpactPreviewPanel({
  preview,
  confirming = false,
  compact = false,
  onCancel,
  onConfirm,
}: RoutineImpactPreviewPanelProps) {
  const { t } = useI18n();
  return (
    <div
      className={`space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs ${compact ? "p-2.5" : "p-3"}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 font-semibold text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span className="truncate">
            {t("Activation Impact Preview:", "Pratinjau Dampak Aktivasi:")} {preview.routineName}
          </span>
        </div>
        <span className="shrink-0 rounded bg-slate-900 px-1.5 py-0.5 text-[10px] uppercase text-amber-300">
          {preview.impactLevel} impact
        </span>
      </div>
      <div className="text-[11px] text-slate-300">
        {t("Agent:", "Agen:")} <strong>{preview.agentName}</strong> ({preview.agentPermissionMode}) •{" "}
        {preview.scheduleSummary} • Host: {preview.requiredHost}
      </div>
      {preview.nextRunAt && (
        <div className="text-[11px] text-slate-400">
          {t("Next scheduled run:", "Jadwal berikutnya:")} {new Date(preview.nextRunAt).toLocaleString()}
        </div>
      )}
      <div className="text-[11px] text-slate-400">
        {t("Inferred tools:", "Perkiraan alat:")} {preview.inferredToolNeeds.join(", ")}
      </div>
      {preview.downstreamHandoffs.length > 0 && (
        <div className="text-[11px] text-sky-300">
          {t("Downstream handoffs:", "Operan lanjut:")}{" "}
          {preview.downstreamHandoffs.map((h) => `→ ${h.toAgentName}`).join(", ")}
        </div>
      )}
      {preview.nonInteractiveWarnings.length > 0 && (
        <ul className="list-disc pl-4 text-[11px] text-rose-300">
          {preview.nonInteractiveWarnings.map((w, idx) => (
            <li key={`${idx}-${w}`}>{w}</li>
          ))}
        </ul>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={confirming}
          onClick={onCancel}
          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 disabled:opacity-50"
        >
          {t("Cancel", "Batal")}
        </button>
        <button
          type="button"
          disabled={confirming}
          onClick={() => void onConfirm()}
          className="rounded-lg bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-50"
        >
          {confirming
            ? t("Activating...", "Mengaktifkan...")
            : t("Confirm & Activate", "Konfirmasi & Aktifkan")}
        </button>
      </div>
    </div>
  );
}
