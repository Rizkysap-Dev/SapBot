import type { Agent, BudgetUtilization, ServerSettings } from "@sapbot/contracts";

/** Computes monthly budget utilization metrics and status (`ok` / `warning` / `exceeded` / `unlimited`). */
export function computeBudgetUtilization(params: {
  periodMonth: string;
  spentUsd: number;
  limitUsd: number;
  warnPercent: number;
  hardStopEnabled: boolean;
}): BudgetUtilization {
  const spentUsd = Number(Math.max(0, params.spentUsd).toFixed(6));
  const limitUsd = Math.max(0, params.limitUsd);
  const warnPercent = Math.min(100, Math.max(1, params.warnPercent || 80));
  if (limitUsd <= 0) {
    return {
      periodMonth: params.periodMonth,
      spentUsd,
      limitUsd: 0,
      percentUsed: 0,
      warnPercent,
      hardStopEnabled: false,
      status: "unlimited",
    };
  }
  const percentUsed = Number(((spentUsd / limitUsd) * 100).toFixed(2));
  const status: BudgetUtilization["status"] =
    spentUsd >= limitUsd ? "exceeded" : percentUsed >= warnPercent ? "warning" : "ok";
  return {
    periodMonth: params.periodMonth,
    spentUsd,
    limitUsd,
    percentUsed,
    warnPercent,
    hardStopEnabled: Boolean(params.hardStopEnabled),
    status,
  };
}

export interface MonthlyBudgetEvaluation {
  blocked: boolean;
  blockReason?: string;
  blockScope?: "server" | "agent";
  serverBudget: BudgetUtilization;
  agentBudget: BudgetUtilization;
  alerts: Array<{
    scope: "server" | "agent";
    level: "warning" | "exceeded";
    utilization: BudgetUtilization;
  }>;
}

/**
 * Evaluates both global server monthly budget and per-agent monthly budget
 * against current UTC-month spend.
 */
export function evaluateMonthlyBudget(params: {
  agent: Agent;
  serverSettings: ServerSettings;
  periodMonth: string;
  serverSpentUsd: number;
  agentSpentUsd: number;
}): MonthlyBudgetEvaluation {
  const serverBudget = computeBudgetUtilization({
    periodMonth: params.periodMonth,
    spentUsd: params.serverSpentUsd,
    limitUsd: params.serverSettings.monthlyBudgetUsd ?? 0,
    warnPercent: params.serverSettings.budgetWarnPercent ?? 80,
    hardStopEnabled: Boolean(params.serverSettings.budgetHardStopEnabled),
  });
  const agentBudget = computeBudgetUtilization({
    periodMonth: params.periodMonth,
    spentUsd: params.agentSpentUsd,
    limitUsd: params.agent.monthlyBudgetUsd ?? 0,
    warnPercent: params.agent.budgetWarnPercent ?? 80,
    hardStopEnabled: Boolean(params.agent.budgetHardStopEnabled),
  });

  const alerts: MonthlyBudgetEvaluation["alerts"] = [];
  if (serverBudget.status === "warning" || serverBudget.status === "exceeded") {
    alerts.push({ scope: "server", level: serverBudget.status, utilization: serverBudget });
  }
  if (agentBudget.status === "warning" || agentBudget.status === "exceeded") {
    alerts.push({ scope: "agent", level: agentBudget.status, utilization: agentBudget });
  }

  if (serverBudget.status === "exceeded" && serverBudget.hardStopEnabled) {
    return {
      blocked: true,
      blockScope: "server",
      blockReason: `Server monthly budget hard-stop reached for ${params.periodMonth} ($${serverBudget.spentUsd.toFixed(4)} / $${serverBudget.limitUsd.toFixed(2)}). Increase the monthly cap or disable hard-stop in Settings -> Server & Agent Defaults.`,
      serverBudget,
      agentBudget,
      alerts,
    };
  }
  if (agentBudget.status === "exceeded" && agentBudget.hardStopEnabled) {
    return {
      blocked: true,
      blockScope: "agent",
      blockReason: `Agent "${params.agent.name}" monthly budget hard-stop reached for ${params.periodMonth} ($${agentBudget.spentUsd.toFixed(4)} / $${agentBudget.limitUsd.toFixed(2)}). Raise the budget cap or disable hard-stop in Agent Permissions.`,
      serverBudget,
      agentBudget,
      alerts,
    };
  }

  return {
    blocked: false,
    serverBudget,
    agentBudget,
    alerts,
  };
}

export type ThreeLevelBudgetScope =
  | "server"
  | "agent"
  | "server_daily"
  | "agent_daily"
  | "project"
  | "workflow"
  | "turn_circuit_breaker";

export interface ThreeLevelBudgetAlert {
  scope: ThreeLevelBudgetScope;
  level: "warning" | "exceeded";
  entityId?: string;
  utilization: BudgetUtilization;
}

export interface ThreeLevelBudgetEvaluation {
  blocked: boolean;
  blockReason?: string;
  blockScope?: ThreeLevelBudgetScope;
  serverMonthly: BudgetUtilization;
  serverDaily: BudgetUtilization;
  agentMonthly: BudgetUtilization;
  agentDaily: BudgetUtilization;
  projectBudget?: BudgetUtilization;
  workflowBudget?: BudgetUtilization;
  turnCircuitBreaker?: BudgetUtilization;
  alerts: ThreeLevelBudgetAlert[];
}

/**
 * Wave 16C — 3-Level Budget & Mid-Turn Cost Circuit Breaker Evaluator:
 * - Level 1: Server global Monthly & Daily UTC caps
 * - Level 2: Project & Workflow cumulative caps (when linked)
 * - Level 3: Per-Agent Monthly & Daily UTC caps + Single-Turn Cost Circuit Breaker (`maxTurnCostUsd`)
 */
export function evaluateThreeLevelBudgets(params: {
  agent: Agent;
  serverSettings: ServerSettings;
  periodMonth: string;
  periodDay: string;
  serverMonthlySpentUsd: number;
  serverDailySpentUsd: number;
  agentMonthlySpentUsd: number;
  agentDailySpentUsd: number;
  inFlightTurnCostUsd?: number;
  project?: { id: string; name: string; budgetUsd: number; spentUsd: number } | null;
  workflow?: { id: string; name: string; budgetUsd: number; spentUsd: number } | null;
}): ThreeLevelBudgetEvaluation {
  const inFlight = Math.max(0, params.inFlightTurnCostUsd ?? 0);
  const serverWarn = params.serverSettings.budgetWarnPercent ?? 80;
  const serverHardStop = Boolean(params.serverSettings.budgetHardStopEnabled);
  const agentWarn = params.agent.budgetWarnPercent ?? 80;
  const agentHardStop = Boolean(params.agent.budgetHardStopEnabled);

  const serverMonthly = computeBudgetUtilization({
    periodMonth: params.periodMonth,
    spentUsd: params.serverMonthlySpentUsd + inFlight,
    limitUsd: params.serverSettings.monthlyBudgetUsd ?? 0,
    warnPercent: serverWarn,
    hardStopEnabled: serverHardStop,
  });
  const serverDaily = computeBudgetUtilization({
    periodMonth: params.periodDay,
    spentUsd: params.serverDailySpentUsd + inFlight,
    limitUsd: params.serverSettings.dailyBudgetUsd ?? 0,
    warnPercent: serverWarn,
    hardStopEnabled: serverHardStop,
  });
  const agentMonthly = computeBudgetUtilization({
    periodMonth: params.periodMonth,
    spentUsd: params.agentMonthlySpentUsd + inFlight,
    limitUsd: params.agent.monthlyBudgetUsd ?? 0,
    warnPercent: agentWarn,
    hardStopEnabled: agentHardStop,
  });
  const agentDaily = computeBudgetUtilization({
    periodMonth: params.periodDay,
    spentUsd: params.agentDailySpentUsd + inFlight,
    limitUsd: params.agent.dailyBudgetUsd ?? 0,
    warnPercent: agentWarn,
    hardStopEnabled: agentHardStop,
  });

  const projectBudget =
    params.project && params.project.budgetUsd > 0
      ? computeBudgetUtilization({
          periodMonth: params.periodMonth,
          spentUsd: params.project.spentUsd + inFlight,
          limitUsd: params.project.budgetUsd,
          warnPercent: serverWarn,
          hardStopEnabled: serverHardStop,
        })
      : undefined;

  const workflowBudget =
    params.workflow && params.workflow.budgetUsd > 0
      ? computeBudgetUtilization({
          periodMonth: params.periodMonth,
          spentUsd: params.workflow.spentUsd + inFlight,
          limitUsd: params.workflow.budgetUsd,
          warnPercent: serverWarn,
          hardStopEnabled: serverHardStop,
        })
      : undefined;

  const maxTurnCostUsd = params.serverSettings.maxTurnCostUsd ?? 0;
  const turnCircuitBreaker =
    maxTurnCostUsd > 0
      ? computeBudgetUtilization({
          periodMonth: params.periodDay,
          spentUsd: inFlight,
          limitUsd: maxTurnCostUsd,
          warnPercent: serverWarn,
          hardStopEnabled: true,
        })
      : undefined;

  const alerts: ThreeLevelBudgetAlert[] = [];
  const pushIfAlert = (
    scope: ThreeLevelBudgetScope,
    utilization: BudgetUtilization | undefined,
    entityId?: string,
  ) => {
    if (!utilization) return;
    if (utilization.status === "warning" || utilization.status === "exceeded") {
      alerts.push({ scope, level: utilization.status, entityId, utilization });
    }
  };

  pushIfAlert("server", serverMonthly);
  pushIfAlert("server_daily", serverDaily);
  pushIfAlert("agent", agentMonthly, params.agent.id);
  pushIfAlert("agent_daily", agentDaily, params.agent.id);
  pushIfAlert("project", projectBudget, params.project?.id);
  pushIfAlert("workflow", workflowBudget, params.workflow?.id);
  pushIfAlert("turn_circuit_breaker", turnCircuitBreaker, params.agent.id);

  if (turnCircuitBreaker && turnCircuitBreaker.status === "exceeded") {
    return {
      blocked: true,
      blockScope: "turn_circuit_breaker",
      blockReason: `Mid-turn cost circuit breaker tripped ($${turnCircuitBreaker.spentUsd.toFixed(4)} / $${turnCircuitBreaker.limitUsd.toFixed(2)} max per turn). Execution stopped immediately to prevent runaway spend.`,
      serverMonthly,
      serverDaily,
      agentMonthly,
      agentDaily,
      projectBudget,
      workflowBudget,
      turnCircuitBreaker,
      alerts,
    };
  }
  if (serverDaily.status === "exceeded" && serverDaily.hardStopEnabled) {
    return {
      blocked: true,
      blockScope: "server_daily",
      blockReason: `Server daily budget hard-stop reached for ${params.periodDay} ($${serverDaily.spentUsd.toFixed(4)} / $${serverDaily.limitUsd.toFixed(2)}).`,
      serverMonthly,
      serverDaily,
      agentMonthly,
      agentDaily,
      projectBudget,
      workflowBudget,
      turnCircuitBreaker,
      alerts,
    };
  }
  if (serverMonthly.status === "exceeded" && serverMonthly.hardStopEnabled) {
    return {
      blocked: true,
      blockScope: "server",
      blockReason: `Server monthly budget hard-stop reached for ${params.periodMonth} ($${serverMonthly.spentUsd.toFixed(4)} / $${serverMonthly.limitUsd.toFixed(2)}). Increase the monthly cap or disable hard-stop in Settings -> Server & Agent Defaults.`,
      serverMonthly,
      serverDaily,
      agentMonthly,
      agentDaily,
      projectBudget,
      workflowBudget,
      turnCircuitBreaker,
      alerts,
    };
  }
  if (
    projectBudget &&
    projectBudget.status === "exceeded" &&
    projectBudget.hardStopEnabled &&
    params.project
  ) {
    return {
      blocked: true,
      blockScope: "project",
      blockReason: `Project "${params.project.name}" budget hard-stop reached ($${projectBudget.spentUsd.toFixed(4)} / $${projectBudget.limitUsd.toFixed(2)}).`,
      serverMonthly,
      serverDaily,
      agentMonthly,
      agentDaily,
      projectBudget,
      workflowBudget,
      turnCircuitBreaker,
      alerts,
    };
  }
  if (
    workflowBudget &&
    workflowBudget.status === "exceeded" &&
    workflowBudget.hardStopEnabled &&
    params.workflow
  ) {
    return {
      blocked: true,
      blockScope: "workflow",
      blockReason: `Workflow "${params.workflow.name}" budget hard-stop reached ($${workflowBudget.spentUsd.toFixed(4)} / $${workflowBudget.limitUsd.toFixed(2)}).`,
      serverMonthly,
      serverDaily,
      agentMonthly,
      agentDaily,
      projectBudget,
      workflowBudget,
      turnCircuitBreaker,
      alerts,
    };
  }
  if (agentDaily.status === "exceeded" && agentDaily.hardStopEnabled) {
    return {
      blocked: true,
      blockScope: "agent_daily",
      blockReason: `Agent "${params.agent.name}" daily budget hard-stop reached for ${params.periodDay} ($${agentDaily.spentUsd.toFixed(4)} / $${agentDaily.limitUsd.toFixed(2)}).`,
      serverMonthly,
      serverDaily,
      agentMonthly,
      agentDaily,
      projectBudget,
      workflowBudget,
      turnCircuitBreaker,
      alerts,
    };
  }
  if (agentMonthly.status === "exceeded" && agentMonthly.hardStopEnabled) {
    return {
      blocked: true,
      blockScope: "agent",
      blockReason: `Agent "${params.agent.name}" monthly budget hard-stop reached for ${params.periodMonth} ($${agentMonthly.spentUsd.toFixed(4)} / $${agentMonthly.limitUsd.toFixed(2)}). Raise the budget cap or disable hard-stop in Agent Permissions.`,
      serverMonthly,
      serverDaily,
      agentMonthly,
      agentDaily,
      projectBudget,
      workflowBudget,
      turnCircuitBreaker,
      alerts,
    };
  }

  return {
    blocked: false,
    serverMonthly,
    serverDaily,
    agentMonthly,
    agentDaily,
    projectBudget,
    workflowBudget,
    turnCircuitBreaker,
    alerts,
  };
}
