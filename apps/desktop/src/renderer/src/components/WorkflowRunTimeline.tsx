import {
  listFailedWorkflowSteps,
  type WorkflowRun,
  type WorkflowStepResult,
  workflowRunCanResume,
  workflowRunHasPendingDelivery,
  workflowRunHasUncertainSideEffects,
  workflowStepHasUncertainSideEffects,
} from "@sapbot/contracts";
import { K3StatusDot } from "./ui/HorizonPrimitives";

type Translate = (en: string, id: string) => string;

interface WorkflowRunTimelineProps {
  run: WorkflowRun;
  busy: boolean;
  t: Translate;
  onResume: (run: WorkflowRun, confirmUncertainSideEffects: boolean) => void;
  onRetryFailedSteps: (
    run: WorkflowRun,
    confirmUncertainSideEffects: boolean,
    retryFailedStepIds: string[],
  ) => void;
  onResolveApproval: (run: WorkflowRun, approved: boolean) => void;
}

function stepTone(status: WorkflowStepResult["status"]): "healthy" | "warning" | "danger" | "info" | "muted" {
  if (status === "completed") return "healthy";
  if (status === "failed") return "danger";
  if (status === "interrupted" || status === "waiting_approval" || status === "running") return "warning";
  return "muted";
}

function sideEffectLabel(step: WorkflowStepResult, t: Translate): string | null {
  if (step.sideEffectStatus === "pending") return t("Awaiting delivery", "Menunggu pengiriman");
  if (step.sideEffectStatus === "uncertain") return t("Uncertain side effect", "Efek samping belum pasti");
  if (step.sideEffectStatus === "confirmed") return t("Side effect confirmed", "Efek samping terkonfirmasi");
  return null;
}

function formatStepTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleString();
}

export function WorkflowRunTimeline({
  run,
  busy,
  t,
  onResume,
  onRetryFailedSteps,
  onResolveApproval,
}: WorkflowRunTimelineProps) {
  const pendingDelivery = workflowRunHasPendingDelivery(run);
  const canResume = workflowRunCanResume(run);
  const failedSteps = listFailedWorkflowSteps(run);
  const hasUncertain = workflowRunHasUncertainSideEffects(run);
  const interruptedUncertain = run.stepResults.some(
    (step) => step.status === "interrupted" && workflowStepHasUncertainSideEffects(step),
  );

  return (
    <div className="k3-surface p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-2 font-semibold text-[var(--k3-text-primary)]">
          <K3StatusDot
            tone={
              run.status === "completed"
                ? "healthy"
                : run.status === "interrupted" || run.status === "waiting_approval"
                  ? "warning"
                  : run.status === "failed"
                    ? "danger"
                    : "info"
            }
          />
          {t("Latest Run Timeline", "Linimasa Eksekusi Terbaru")} ({run.id.slice(0, 8)}) · {run.triggeredBy}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {run.status === "waiting_approval" ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolveApproval(run, true)}
                className="rounded-[8px] border border-[#2CE58B]/40 bg-[#2CE58B]/15 px-2.5 py-1 text-[11px] font-semibold text-[#2CE58B] hover:bg-[#2CE58B]/25 disabled:opacity-50"
              >
                {t("Approve & Resume", "Setujui & Lanjutkan")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolveApproval(run, false)}
                className="rounded-[8px] border border-[#E5484D]/40 bg-[#E5484D]/15 px-2.5 py-1 text-[11px] font-semibold text-[#E5484D] hover:bg-[#E5484D]/25 disabled:opacity-50"
              >
                {t("Reject", "Tolak")}
              </button>
            </>
          ) : pendingDelivery ? (
            <span
              role="status"
              className="inline-flex items-center rounded-[8px] border border-amber-400/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-[var(--k3-warn)]"
            >
              {t("Awaiting delivery", "Menunggu pengiriman")}
            </span>
          ) : run.status === "interrupted" && canResume ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResume(run, false)}
                className="rounded-[8px] border border-[#2CE58B]/40 bg-[#2CE58B]/15 px-2.5 py-1 text-[11px] font-semibold text-[#2CE58B] hover:bg-[#2CE58B]/25 disabled:opacity-50"
              >
                {t("Resume from Safe Point", "Lanjutkan dari Titik Aman")}
              </button>
              {interruptedUncertain ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onResume(run, true)}
                  className="rounded-[8px] border border-[#FF9829]/40 bg-[#FF9829]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FF9829] hover:bg-[#FF9829]/25 disabled:opacity-50"
                >
                  {t("Confirm & Re-run Uncertain Step", "Konfirmasi & Ulangi Langkah Belum Pasti")}
                </button>
              ) : null}
            </>
          ) : run.status === "failed" && canResume && failedSteps.length > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onRetryFailedSteps(
                  run,
                  hasUncertain,
                  failedSteps.map((step) => step.stepId),
                )
              }
              className="rounded-[8px] border border-[#FF9829]/40 bg-[#FF9829]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FF9829] hover:bg-[#FF9829]/25 disabled:opacity-50"
            >
              {hasUncertain
                ? t("Confirm & Retry Failed Steps", "Konfirmasi & Ulangi Langkah Gagal")
                : t("Retry Failed Steps", "Ulangi Langkah Gagal")}
            </button>
          ) : null}
          <span
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
              run.status === "completed"
                ? "bg-[#2CE58B]/15 text-[#2CE58B]"
                : run.status === "interrupted" || run.status === "waiting_approval"
                  ? "bg-[#FF9829]/15 text-[#FF9829]"
                  : run.status === "failed"
                    ? "bg-[#E5484D]/15 text-[#E5484D]"
                    : "bg-[#5E6AD2]/15 text-[#8A94E8]"
            }`}
          >
            {run.status}
          </span>
        </div>
      </div>
      <ol className="relative ml-2 border-l border-[var(--k3-border-subtle)]">
        {run.stepResults.map((step, index) => {
          const effectLabel = sideEffectLabel(step, t);
          const started = formatStepTime(step.startedAt);
          const completed = formatStepTime(step.completedAt);
          const canRetryStep =
            run.status === "failed" && canResume && step.status === "failed" && failedSteps.length > 0;
          const needsConfirm = workflowStepHasUncertainSideEffects(step);
          return (
            <li key={step.stepId} className="relative pb-3 pl-4 last:pb-0">
              <span className="absolute -left-[5px] top-1.5">
                <K3StatusDot tone={stepTone(step.status)} pulse={step.status === "running"} />
              </span>
              <div className="k3-row-hover rounded-[8px] px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2 font-semibold text-[var(--k3-text-primary)]">
                  <span className="truncate">
                    {index + 1}. {step.stepName}
                  </span>
                  <span
                    className={`font-mono text-[10px] ${
                      step.status === "completed"
                        ? "text-[#2CE58B]"
                        : step.status === "interrupted" || step.status === "waiting_approval"
                          ? "text-[#FF9829]"
                          : step.status === "failed"
                            ? "text-[#E5484D]"
                            : "text-[var(--k3-text-secondary)]"
                    }`}
                  >
                    {step.sideEffectStatus === "pending" ? t("queued", "menunggu") : step.status}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {effectLabel ? (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        step.sideEffectStatus === "confirmed"
                          ? "bg-[#2CE58B]/10 text-[#2CE58B]"
                          : "bg-[#FF9829]/10 text-[#FF9829]"
                      }`}
                    >
                      {effectLabel}
                    </span>
                  ) : null}
                  {started ? (
                    <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">{started}</span>
                  ) : null}
                  {completed ? (
                    <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                      → {completed}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 line-clamp-3 font-mono text-[10px] text-[var(--k3-text-secondary)]">
                  {step.output}
                </p>
                {canRetryStep ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRetryFailedSteps(run, needsConfirm, [step.stepId])}
                    className="mt-2 rounded-[8px] border border-[#5E6AD2]/40 bg-[#5E6AD2]/15 px-2 py-1 text-[11px] font-semibold text-[#8A94E8] hover:bg-[#5E6AD2]/25 disabled:opacity-50"
                  >
                    {needsConfirm
                      ? t("Confirm & Retry This Step", "Konfirmasi & Ulangi Langkah Ini")
                      : t("Retry This Step", "Ulangi Langkah Ini")}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
