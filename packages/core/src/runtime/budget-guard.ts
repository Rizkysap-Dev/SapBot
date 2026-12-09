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
