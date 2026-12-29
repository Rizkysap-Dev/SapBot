import type { RoutineFlowLink, RoutineItem, Workflow, WorkflowRun } from "@sapbot/contracts";
import { type Dispatch, type SetStateAction, useLayoutEffect, useMemo, useState } from "react";
import type { AdminPinPrompt } from "../client";
import { confirmDestructiveAction } from "../components/agents/shared";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";

interface Rows {
  routines: RoutineItem[];
  routineFlowLinks: RoutineFlowLink[];
  workflows: Workflow[];
  workflowRuns: WorkflowRun[];
}
type SetRows<T> = Dispatch<SetStateAction<T[]>>;
interface Options extends Rows {
  tab: string | null;
  workflowInputs: Record<string, string>;
  setRoutines: SetRows<RoutineItem>;
  setRoutineFlowLinks: SetRows<RoutineFlowLink>;
  setWorkflows: SetRows<Workflow>;
  setWorkflowRuns: SetRows<WorkflowRun>;
  setStatusMessage: (message: string) => void;
  hostShortLabel: string;
  loadExtras: () => Promise<void>;
}

type Action =
  | { kind: "runRoutine" | "deleteRoutine"; routine: RoutineItem }
  | { kind: "toggleRoutine"; routine: RoutineItem; enabled: boolean }
  | { kind: "runWorkflow"; workflow: Workflow; input: string }
  | { kind: "deleteWorkflow"; workflow: Workflow }
  | {
      kind: "resumeWorkflow";
      workflow: Workflow;
      run: WorkflowRun;
      confirm: boolean;
      retryFailedStepIds?: string[];
    };

type Kind = Action["kind"];
type Pending = { controller: AbortController; target: string; matches: (rows: Rows) => boolean };

// Routine records have no revision number. Compare the configuration and handoffs,
// excluding execution history that can change while the confirmation is open.
function routineVersion(r: RoutineItem, links: RoutineFlowLink[]) {
  return JSON.stringify([
    r.createdAt,
    r.name,
    r.agentId,
    r.targetChannelId,
    r.prompt,
    r.enabled,
    r.intervalMinutes,
    r.cronExpression,
    r.catchUpMissed,
    links.filter((l) => l.routineId === r.id),
  ]);
}

function matchTarget(action: Action, links: RoutineFlowLink[]): (rows: Rows) => boolean {
  if ("routine" in action) {
    const version = routineVersion(action.routine, links);
    return (rows) => {
      const current = rows.routines.find((r) => r.id === action.routine.id);
      return !!current && routineVersion(current, rows.routineFlowLinks) === version;
    };
  }
  const { workflow } = action;
  return (rows) => {
    const current = rows.workflows.find((w) => w.id === workflow.id);
    if (
      !current ||
      current.graphRevision !== workflow.graphRevision ||
      current.updatedAt !== workflow.updatedAt ||
      current.name !== workflow.name
    )
      return false;
    if (action.kind !== "resumeWorkflow") return true;
    const run = rows.workflowRuns.find((r) => r.id === action.run.id);
    return (
      run?.workflowId === workflow.id &&
      (run.status === "interrupted" || run.status === "failed") &&
      !run.stepResults.some((step) => step.sideEffectStatus === "pending") &&
      JSON.stringify(run.stepResults) === JSON.stringify(action.run.stepResults)
    );
  };
}

function confirmActivation(
  signal: AbortSignal,
  options: Omit<Parameters<typeof confirmDestructiveAction>[0], "onConfirm" | "onCancel">,
) {
  return new Promise<boolean>((resolve) => {
    const finish = (confirmed: boolean) => {
      signal.removeEventListener("abort", cancel);
      resolve(confirmed);
    };
    const cancel = () => finish(false);
    signal.addEventListener("abort", cancel, { once: true });
    confirmDestructiveAction({ ...options, onConfirm: () => finish(true), onCancel: cancel });
  });
}

export function useAutomationActions(options: Options) {
  const {
    tab,
    routines,
    routineFlowLinks,
    workflows,
    workflowRuns,
    workflowInputs,
    setRoutines,
    setRoutineFlowLinks,
    setWorkflows,
    setWorkflowRuns,
    setStatusMessage,
    hostShortLabel,
    loadExtras,
  } = options;
  const { client, sessionAdminPin } = useHost();
  const { language, strings, t } = useI18n();
  const isIndonesian = language === "id";
  const [busy, setBusy] = useState<Partial<Record<Kind, string>>>({});
  const session = useMemo(
    () => ({ client, active: false, pending: new Map<Kind, Pending>(), pin: "", rows: null as Rows | null }),
    [client],
  );
  const screen = useMemo(() => ({ session, tab, active: false }), [session, tab]);

  useLayoutEffect(() => {
    session.active = true;
    setBusy({});
    return () => {
      session.active = false;
      session.pin = "";
    };
  }, [session]);

  useLayoutEffect(() => {
    screen.active = true;
    return () => {
      screen.active = false;
      for (const item of screen.session.pending.values()) item.controller.abort();
    };
  }, [screen]);

  useLayoutEffect(() => {
    session.pin = sessionAdminPin.trim();
    session.rows = { routines, routineFlowLinks, workflows, workflowRuns };
    for (const item of session.pending.values()) {
      if (!item.matches(session.rows)) item.controller.abort();
    }
  }, [session, sessionAdminPin, routines, routineFlowLinks, workflows, workflowRuns]);

  async function perform(action: Action, label: string, fallback: string) {
    const { kind } = action;
    const isRoutine = "routine" in action;
    if (
      !screen.session.client ||
      !screen.active ||
      screen.tab !== (isRoutine ? "routines" : "workflows") ||
      !session.rows ||
      session.pending.has(kind)
    )
      return;
    const client = screen.session.client;
    const target = isRoutine ? action.routine.id : action.workflow.id;
    const key = (isRoutine ? "routine:" : "workflow:") + target;
    const matches = matchTarget(action, routineFlowLinks);
    if (!matches(session.rows) || [...session.pending.values()].some((p) => p.target === key)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const prompt: AdminPinPrompt = { signal, label, onCancel: () => controller.abort() };
    session.pending.set(kind, { controller, target: key, matches });
    setBusy((prev) => ({ ...prev, [kind]: kind === "resumeWorkflow" ? action.run.id : target }));
    try {
      if (kind === "toggleRoutine" && action.enabled) {
        const preview = await client.previewRoutineImpact(target, prompt);
        if (signal.aborted) return;
        if (
          !preview ||
          preview.routineId !== target ||
          preview.routineName !== action.routine.name ||
          preview.agentId !== action.routine.agentId ||
          preview.currentlyEnabled !== false
        ) {
          setStatusMessage(
            isIndonesian
              ? "Muat ulang rutinitas untuk memeriksa dampaknya."
              : "Refresh the routine to review its impact.",
          );
          return;
        }
        const lines = [
          `${preview.agentName} (${preview.agentPermissionMode}) · ${preview.scheduleSummary}`,
          `${isIndonesian ? "Dampak" : "Impact"}: ${preview.impactLevel.toUpperCase()} · Host: ${preview.requiredHost}`,
          ...(preview.downstreamHandoffs.length
            ? [
                `${isIndonesian ? "Pelimpahan" : "Handoffs"}: ${preview.downstreamHandoffs.map((h) => h.toAgentName).join(", ")}`,
              ]
            : []),
          ...(preview.nonInteractiveWarnings.length
            ? [`${isIndonesian ? "Peringatan" : "Warnings"}: ${preview.nonInteractiveWarnings.join("; ")}`]
            : []),
        ];
        const confirmed = await confirmActivation(signal, {
          title: `${label}?`,
          message: lines.join("\n"),
          cancelLabel: strings.cancel,
          confirmLabel: strings.hubRoutineEnabledLabel,
        });
        if (!confirmed || signal.aborted) return;
      }
      // A native alert may outlive the cached PIN. Read it only at dispatch.
      const pin = session.pin || undefined;
      switch (action.kind) {
        case "runRoutine":
          await client.runRoutineNow(target, pin, prompt);
          if (!signal.aborted) setStatusMessage(t("hubRoutineStartedNotice", { host: hostShortLabel }));
          if (session.active) await loadExtras();
          return;
        case "toggleRoutine": {
          const updated = await client.toggleRoutine(target, action.enabled, pin, prompt);
          if (!updated || !session.active) return;
          if (!signal.aborted) {
            setRoutines((prev) => prev.map((r) => (r.id === target ? updated : r)));
            setStatusMessage(
              t("hubRoutineToggledNotice", {
                name: action.routine.name,
                state: action.enabled ? strings.hubRoutineEnabledLabel : strings.hubRoutinePausedLabel,
              }),
            );
          } else await loadExtras();
          return;
        }
        case "deleteRoutine":
          if ((await client.deleteRoutine(target, pin, prompt)) && session.active) {
            setRoutines((prev) => prev.filter((r) => r.id !== target));
            setRoutineFlowLinks((prev) => prev.filter((l) => l.routineId !== target));
            if (!signal.aborted)
              setStatusMessage(t("hubRoutineDeletedNotice", { name: action.routine.name }));
          }
          return;
        case "deleteWorkflow":
          if ((await client.deleteWorkflow(target, pin, prompt)) && session.active) {
            setWorkflows((prev) => prev.filter((w) => w.id !== target));
            setWorkflowRuns((prev) => prev.filter((r) => r.workflowId !== target));
            if (!signal.aborted)
              setStatusMessage(t("hubWorkflowDeletedNotice", { name: action.workflow.name }));
          }
          return;
        case "runWorkflow":
        case "resumeWorkflow": {
          const run =
            action.kind === "runWorkflow"
              ? await client.runWorkflow(target, action.input, pin, prompt)
              : await client.resumeWorkflowRun(
                  action.run.id,
                  {
                    confirmUncertainSideEffects: action.confirm,
                    ...(action.retryFailedStepIds && action.retryFailedStepIds.length > 0
                      ? { retryFailedStepIds: action.retryFailedStepIds }
                      : {}),
                  },
                  pin,
                  prompt,
                );
          if (!session.active) return;
          if (signal.aborted) {
            await loadExtras();
            return;
          }
          setWorkflowRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
          setStatusMessage(
            action.kind === "runWorkflow"
              ? t("hubWorkflowStartedNotice", { host: hostShortLabel })
              : action.retryFailedStepIds && action.retryFailedStepIds.length > 0
                ? isIndonesian
                  ? `Workflow "${action.workflow.name}" mengulangi langkah gagal terpilih.`
                  : `Workflow "${action.workflow.name}" retrying selected failed steps.`
                : isIndonesian
                  ? `Workflow "${action.workflow.name}" dilanjutkan dari titik aman.`
                  : `Workflow "${action.workflow.name}" resumed from safe point.`,
          );
        }
      }
    } catch (err) {
      if (!signal.aborted) setStatusMessage(err instanceof Error ? err.message : fallback);
    } finally {
      session.pending.delete(kind);
      if (session.active) setBusy((prev) => ({ ...prev, [kind]: undefined }));
    }
  }

  return {
    busy,
    runRoutine(routineId: string) {
      const routine = routines.find((r) => r.id === routineId);
      if (routine)
        void perform(
          { kind: "runRoutine", routine },
          `${isIndonesian ? "Jalankan rutinitas" : "Run routine"} “${routine.name}”`,
          strings.hubRoutineRunFailed,
        );
    },
    toggleRoutine(routine: RoutineItem, enabled: boolean) {
      const verb = enabled
        ? isIndonesian
          ? "Aktifkan rutinitas"
          : "Enable routine"
        : isIndonesian
          ? "Jeda rutinitas"
          : "Pause routine";
      void perform(
        { kind: "toggleRoutine", routine, enabled },
        `${verb} “${routine.name}”`,
        strings.hubRoutineToggleFailed,
      );
    },
    deleteRoutine(routine: RoutineItem) {
      void perform(
        { kind: "deleteRoutine", routine },
        `${isIndonesian ? "Hapus rutinitas" : "Delete routine"} “${routine.name}”`,
        strings.hubRoutineDeleteFailed,
      );
    },
    runWorkflow(workflowId: string) {
      const workflow = workflows.find((w) => w.id === workflowId);
      const input = workflowInputs[workflowId]?.trim() || "Triggered from SapBot Mobile";
      if (workflow)
        void perform(
          { kind: "runWorkflow", workflow, input },
          `${isIndonesian ? "Jalankan workflow" : "Run workflow"} “${workflow.name}”`,
          strings.hubWorkflowRunFailed,
        );
    },
    resumeWorkflow(run: WorkflowRun, confirm = false, retryFailedStepIds?: string[]) {
      const workflow = workflows.find((w) => w.id === run.workflowId);
      const retryingFailed = Boolean(retryFailedStepIds && retryFailedStepIds.length > 0);
      const verb = retryingFailed
        ? confirm
          ? isIndonesian
            ? "Konfirmasi dan ulangi langkah gagal"
            : "Confirm and retry failed steps"
          : isIndonesian
            ? "Ulangi langkah gagal"
            : "Retry failed steps"
        : confirm
          ? isIndonesian
            ? "Konfirmasi dan ulangi workflow"
            : "Confirm and re-run workflow"
          : isIndonesian
            ? "Lanjutkan workflow"
            : "Resume workflow";
      if (workflow)
        void perform(
          { kind: "resumeWorkflow", run, workflow, confirm, retryFailedStepIds },
          `${verb} “${workflow.name}”`,
          isIndonesian ? "Gagal melanjutkan workflow" : "Failed to resume workflow run",
        );
    },
    deleteWorkflow(workflow: Workflow) {
      void perform(
        { kind: "deleteWorkflow", workflow },
        `${isIndonesian ? "Hapus workflow" : "Delete workflow"} “${workflow.name}”`,
        strings.hubWorkflowDeleteFailed,
      );
    },
  };
}
