import {
  type Agent,
  getProviderDescriptor,
  type RoutineImpactPreview,
  type RoutineItem,
  type SharedKvItem,
  type UsageSummary,
} from "@sapbot/contracts";
import { ChevronRight, Clock, Globe } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";
import { formatCompactTokens, formatUsdShort } from "../../utils/account-format";
import { BotAvatar } from "../BotAvatar.js";
import { K3Switch } from "../K3Primitives.js";
import type { InspectorSubPage } from "../RightInspector.js";
import { RoutineImpactPreviewPanel } from "../RoutineImpactPreviewPanel.js";

export interface ActivityTabProps {
  agent: Agent;
  browserActive: boolean;
  activePreviewHost: string;
  pctClamped: number;
  usageSummary: UsageSummary | null;
  routines: RoutineItem[];
  skillsCount: number;
  mailboxCount: number;
  sharedKv: SharedKvItem[];
  dataTablesCount: number;
  resolvedColor: string;
  onOpenPage: (page: InspectorSubPage) => void;
  onOpenTab: (tab: "aktivitas" | "berkas" | "memori" | "suara" | "mesin") => void;
  onOpenUsage?: () => void;
  onReloadRoutines: () => Promise<void>;
  onLoadDataTables: () => Promise<void>;
  onSetError: (err: string | null) => void;
}

export function ActivityTab({
  agent,
  browserActive,
  activePreviewHost,
  pctClamped,
  usageSummary,
  routines,
  skillsCount,
  mailboxCount,
  sharedKv,
  dataTablesCount,
  resolvedColor,
  onOpenPage,
  onOpenTab,
  onOpenUsage,
  onReloadRoutines,
  onLoadDataTables,
  onSetError,
}: ActivityTabProps) {
  const { t } = useI18n();
  const [pendingImpactPreview, setPendingImpactPreview] = useState<RoutineImpactPreview | null>(null);
  const [activatingRoutine, setActivatingRoutine] = useState(false);
  const providerDesc = getProviderDescriptor(agent.providerId);
  const agentUsage = usageSummary?.byAgent.find((item) => item.agentId === agent.id);
  const agentTotalTokens = (agentUsage?.inputTokens ?? 0) + (agentUsage?.outputTokens ?? 0);

  return (
    <div className="space-y-3.5">
      <button
        type="button"
        onClick={() => onOpenPage("browser")}
        className="k3-surface k3-row-hover flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Globe className="h-3.5 w-3.5 shrink-0 text-[color:var(--k3-text-secondary)]" />
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              browserActive ? "bg-[#2CE58B]" : "bg-[color:var(--k3-text-tertiary)]"
            }`}
          />
          <span className="truncate text-xs font-medium text-[color:var(--k3-text-primary)]">
            {browserActive
              ? t("Embedded Browser · Active", "Peramban Tersemat · Aktif")
              : t("Embedded Browser", "Peramban Tersemat")}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="max-w-[96px] truncate font-mono text-[10.5px] text-[color:var(--k3-text-tertiary)]">
            {browserActive ? activePreviewHost : t("Ready", "Siaga")}
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-[color:var(--k3-text-tertiary)]" />
        </div>
      </button>

      <div className="flex items-start justify-between gap-2 px-0.5 pt-0.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <BotAvatar
            accent={agent.accent}
            shape={agent.avatarShape}
            color={agent.chatColor}
            size={34}
            running={agent.status === "running"}
          />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-bold text-[var(--k3-text-primary)]">{agent.name}</div>
            <div className="mt-0.5 flex items-center gap-1.5">
              {agent.model ? (
                <span className="k3-elevated max-w-[130px] truncate rounded px-1.5 py-0.2 font-mono text-[9.5px] text-[var(--k3-text-secondary)]">
                  {agent.model}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenTab("mesin")}
          className="k3-cta-secondary shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold"
        >
          {t("Settings", "Atur")}
        </button>
      </div>

      <div className="k3-surface rounded-xl p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-[var(--k3-text-tertiary)]">
            {t("Context Window", "Jendela Konteks")}
          </span>
          <span className="font-mono text-sm font-bold text-[var(--k3-text-primary)]">{pctClamped}%</span>
        </div>
        <div className="mt-2 flex items-center justify-between gap-0.5">
          {Array.from({ length: 20 }, (_, idx) => {
            const threshold = (idx + 1) * 5;
            const filled = pctClamped >= threshold - 2;
            const barColor = !filled
              ? "var(--k3-border-subtle)"
              : idx < 4
                ? "#FB5B6D"
                : idx < 11
                  ? "var(--k3-text-secondary)"
                  : "#2CE58B";
            return (
              <span
                key={idx}
                style={{ backgroundColor: barColor }}
                className="h-2.5 w-1.5 rounded-full transition-colors"
              />
            );
          })}
        </div>
      </div>

      <div className="k3-surface rounded-xl p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="k3-eyebrow">{t("Session Usage", "Pemakaian Sesi")}</span>
          {onOpenUsage && (
            <button
              type="button"
              onClick={onOpenUsage}
              className="k3-cta-secondary rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
            >
              {t("Open Usage ↗", "Buka Usage ↗")}
            </button>
          )}
        </div>
        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="text-[var(--k3-text-tertiary)]">{t("Agent Tokens", "Token Agen")}</span>
            <span className="font-mono font-semibold text-[var(--k3-text-primary)]">
              {formatCompactTokens(agentTotalTokens)} · {formatUsdShort(agentUsage?.costUsd ?? 0)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--k3-text-tertiary)]">{t("Total Turns", "Total Giliran")}</span>
            <span className="font-mono text-[var(--k3-text-secondary)]">{agentUsage?.turns ?? 0}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[var(--k3-text-tertiary)]">{t("Browser CDP", "Browser CDP")}</span>
            <span className="font-mono text-emerald-400">
              {browserActive ? activePreviewHost : t("Ready", "Siaga")}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="k3-eyebrow">{t("Upcoming (Routines)", "Mendatang (Rutinitas)")}</span>
          <button
            type="button"
            onClick={() => onOpenPage("routines")}
            className="text-[11px] font-medium text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          >
            {t("Manage", "Kelola")}
          </button>
        </div>
        {routines.length === 0 ? (
          <button
            type="button"
            onClick={() => onOpenPage("routines")}
            className="k3-surface k3-row-hover flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          >
            <span className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5" />
              {t("Add scheduled routine...", "Tambah rutinitas terjadwal...")}
            </span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <div className="space-y-1.5">
            {pendingImpactPreview && (
              <RoutineImpactPreviewPanel
                compact
                preview={pendingImpactPreview}
                confirming={activatingRoutine}
                onCancel={() => setPendingImpactPreview(null)}
                onConfirm={async () => {
                  setActivatingRoutine(true);
                  try {
                    await window.sapbot.toggleRoutine(pendingImpactPreview.routineId, true);
                    setPendingImpactPreview(null);
                    await onReloadRoutines();
                  } catch (err) {
                    onSetError(
                      err instanceof Error
                        ? err.message
                        : t("Failed to update routine", "Gagal memperbarui rutinitas"),
                    );
                  } finally {
                    setActivatingRoutine(false);
                  }
                }}
              />
            )}
            {routines.slice(0, 3).map((r) => (
              <div
                key={r.id}
                className="k3-surface flex items-center justify-between gap-2 rounded-xl px-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[var(--k3-text-primary)]">
                      {r.name}
                    </div>
                    <div className="truncate text-[10.5px] text-[var(--k3-text-tertiary)]">
                      {r.cronExpression ||
                        t(`Every ${r.intervalMinutes} min`, `Tiap ${r.intervalMinutes} menit`)}
                    </div>
                  </div>
                </div>
                <K3Switch
                  checked={r.enabled}
                  activeColor={resolvedColor}
                  ariaLabel={t(`Toggle ${r.name}`, `Alihkan ${r.name}`)}
                  onChange={async () => {
                    onSetError(null);
                    try {
                      if (!r.enabled) {
                        const preview = await window.sapbot.previewRoutineImpact(r.id);
                        if (preview) {
                          setPendingImpactPreview(preview);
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
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="k3-eyebrow px-0.5">{t("Active Channels & Skills", "Kanal & Skill Aktif")}</div>
        <div className="k3-surface overflow-hidden rounded-xl">
          <button
            type="button"
            onClick={() => onOpenPage("skills")}
            className="k3-row-hover flex w-full items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-3 py-2.5 text-xs"
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 text-[var(--k3-text-primary)]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-400" />
              <span className="truncate">{t("MCP Servers & SKILL.md", "Server MCP & SKILL.md")}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--k3-text-tertiary)]">
              {t(`${skillsCount} active`, `${skillsCount} aktif`)}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>
          <button
            type="button"
            onClick={() => onOpenPage("shared")}
            className="k3-row-hover flex w-full items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-3 py-2.5 text-xs"
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 text-[var(--k3-text-primary)]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#14C16F]" />
              <span className="truncate">{t("Mailbox & Shared KV", "Kotak Surat & KV Bersama")}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--k3-text-tertiary)]">
              {mailboxCount + sharedKv.length}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              void onLoadDataTables().catch((err) =>
                onSetError(
                  err instanceof Error
                    ? err.message
                    : t("Failed to load SQLite tables", "Gagal memuat tabel SQLite"),
                ),
              );
              onOpenPage("data-tables");
            }}
            className="k3-row-hover flex w-full items-center justify-between gap-2 px-3 py-2.5 text-xs"
          >
            <span className="flex min-w-0 flex-1 items-center gap-2 text-[var(--k3-text-primary)]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#8F59F9]" />
              <span className="truncate">{t("Shared SQLite Tables", "Tabel SQLite Bersama")}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--k3-text-tertiary)]">
              {dataTablesCount}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="k3-eyebrow">{t("Engine & Model", "Mesin & Model")}</span>
          <button
            type="button"
            onClick={() => onOpenTab("mesin")}
            className="text-[11px] font-medium text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
          >
            {t("Configure", "Atur")}
          </button>
        </div>
        <button
          type="button"
          onClick={() => onOpenTab("mesin")}
          className="k3-surface k3-row-hover w-full space-y-2 rounded-xl p-3 text-left"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="shrink-0 text-[var(--k3-text-tertiary)]">Provider</span>
            <span className="min-w-0 truncate font-semibold text-[var(--k3-text-primary)]">
              {providerDesc?.displayName ?? agent.providerId}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--k3-border-subtle)] pt-2 text-xs">
            <span className="shrink-0 text-[var(--k3-text-tertiary)]">
              {t("Primary Model", "Model Utama")}
            </span>
            <span
              title={agent.model || providerDesc?.defaultModel || "auto"}
              className="min-w-0 max-w-[126px] truncate rounded-md border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--k3-text-primary)]"
            >
              {agent.model || providerDesc?.defaultModel || "auto"}
            </span>
          </div>
          {agent.backupModels.length > 0 && (
            <div className="flex items-center justify-between text-[11px] text-[var(--k3-text-tertiary)]">
              <span>{t("Failover Chain", "Failover Cadangan")}</span>
              <span className="max-w-[165px] truncate font-mono text-[var(--k3-text-secondary)]">
                {agent.backupModels.map((b) => b.model).join(" → ")}
              </span>
            </div>
          )}
        </button>
      </div>
    </div>
  );
}
