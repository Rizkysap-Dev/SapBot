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
      className={`space-y-2 rounded-[10px] border border-[#FF9829]/40 bg-[#FF9829]/10 text-xs ${compact ? "p-2.5" : "p-3"}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 font-semibold text-[#FF9829]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {t("Activation Impact Preview:", "Pratinjau Dampak Aktivasi:")} {preview.routineName}
          </span>
        </div>
        <span className="shrink-0 rounded border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#FF9829]">
          {preview.impactLevel} impact
        </span>
      </div>
      <div className="text-[11px] text-[var(--k3-text-primary)]">
        {t("Agent:", "Agen:")} <strong>{preview.agentName}</strong> ({preview.agentPermissionMode}) ·{" "}
        {preview.scheduleSummary} · Host: {preview.requiredHost}
      </div>
      {preview.nextRunAt && (
        <div className="text-[11px] text-[var(--k3-text-secondary)]">
          {t("Next scheduled run:", "Jadwal berikutnya:")} {new Date(preview.nextRunAt).toLocaleString()}
        </div>
      )}
      <div className="text-[11px] text-[var(--k3-text-secondary)]">
        {t("Inferred tools:", "Perkiraan alat:")} {preview.inferredToolNeeds.join(", ")}
      </div>
      {preview.downstreamHandoffs.length > 0 && (
        <div className="text-[11px] text-[#8A94E8]">
          {t("Downstream handoffs:", "Operan lanjut:")}{" "}
          {preview.downstreamHandoffs.map((h) => `→ ${h.toAgentName}`).join(", ")}
        </div>
      )}
      {preview.nonInteractiveWarnings.length > 0 && (
        <ul className="list-disc pl-4 text-[11px] text-[#E5484D]">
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
          className="k3-cta-secondary px-2.5 py-1 text-[11px] disabled:opacity-50"
        >
          {t("Cancel", "Batal")}
        </button>
        <button
          type="button"
          disabled={confirming}
          onClick={() => void onConfirm()}
          className="k3-cta-primary px-3 py-1 text-[11px] disabled:opacity-50"
        >
          {confirming
            ? t("Activating...", "Mengaktifkan...")
            : t("Confirm & Activate", "Konfirmasi & Aktifkan")}
        </button>
      </div>
    </div>
  );
}
