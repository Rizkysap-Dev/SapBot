import {
  type Agent,
  getProviderDescriptor,
  type RoutineImpactPreview,
  type RoutineItem,
  type SharedKvItem,
  type UsageSummary,
} from "@sapbot/contracts";
import { ChevronRight, Clock } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";
import { formatCompactTokens, formatUsdShort } from "../../utils/account-format";
import { BotAvatar } from "../BotAvatar.js";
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
        className="sapbot-preview-gradient block w-full overflow-hidden rounded-2xl border p-3 text-left transition hover:brightness-105"
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#14C16F]" />
            <span className="truncate text-[11px] font-semibold text-slate-100">
              {browserActive
                ? t("Live · WebView", "Langsung · WebView")
                : t("Live · Browser", "Langsung · Browser")}
            </span>
          </div>
          <span className="truncate font-mono text-[10.5px] text-slate-400">{activePreviewHost}</span>
        </div>

        <div className="grid grid-cols-12 gap-2">
          <div className="col-span-7 space-y-1.5 rounded-xl border border-[#E2E8F0] bg-white p-2.5 shadow-sm">
            <div className="h-2 w-14 rounded-full bg-[#27272A]" />
            <div className="h-1.5 w-full rounded-full bg-[#E2E8F0]" />
            <div className="h-1.5 w-4/5 rounded-full bg-[#E2E8F0]" />
          </div>
          <div
            style={{ backgroundColor: "#161B26" }}
            className="col-span-5 space-y-1.5 rounded-xl border border-slate-700/60 p-2.5"
          >
            <div className="h-1.5 w-10 rounded-full bg-[#14C16F]" />
            <div className="h-1.5 w-full rounded-full bg-[#334155]" />
            <div className="h-1.5 w-3/4 rounded-full bg-[#334155]" />
          </div>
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
            <div className="truncate text-[13px] font-bold text-slate-100">{agent.name}</div>
            <div className="mt-0.5 flex items-center gap-1.5">
              {agent.model ? (
                <span className="sapbot-matte-card max-w-[130px] truncate rounded border px-1.5 py-0.2 font-mono text-[9.5px] text-slate-300">
                  {agent.model}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenTab("mesin")}
          className="sapbot-matte-pill shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold text-slate-200 transition hover:border-zinc-500"
        >
          {t("Settings", "Atur")}
        </button>
      </div>

      <div className="sapbot-matte-card rounded-xl border p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-400">
            {t("Context Window", "Jendela Konteks")}
          </span>
          <span className="font-mono text-sm font-bold text-slate-100">{pctClamped}%</span>
        </div>
        <div className="mt-2 flex items-center justify-between gap-0.5">
          {Array.from({ length: 20 }, (_, idx) => {
            const threshold = (idx + 1) * 5;
            const filled = pctClamped >= threshold - 2;
            const barColor = !filled ? "#24252B" : idx < 4 ? "#FB5B6D" : idx < 11 ? "#E2E8F0" : "#2CE58B";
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

      <div className="sapbot-matte-card rounded-xl border p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="font-mono text-[9.5px] font-semibold tracking-wider text-slate-400 uppercase">
            {t("Session Usage", "Pemakaian Sesi")}
          </span>
          {onOpenUsage && (
            <button
              type="button"
              onClick={onOpenUsage}
              className="sapbot-matte-pill rounded-full border px-2.5 py-0.5 text-[10px] font-semibold text-slate-200 transition hover:border-zinc-500"
            >
              {t("Open Usage ↗", "Buka Usage ↗")}
            </button>
          )}
        </div>
        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">{t("Agent Tokens", "Token Agen")}</span>
            <span className="font-mono font-semibold text-slate-100">
              {formatCompactTokens(agentTotalTokens)} · {formatUsdShort(agentUsage?.costUsd ?? 0)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">{t("Total Turns", "Total Giliran")}</span>
            <span className="font-mono text-slate-200">{agentUsage?.turns ?? 0}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">{t("Browser CDP", "Browser CDP")}</span>
            <span className="font-mono text-emerald-400">
              {browserActive ? activePreviewHost : t("Ready", "Siaga")}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            {t("Upcoming (Routines)", "Mendatang (Rutinitas)")}
          </span>
          <button
            type="button"
            onClick={() => onOpenPage("routines")}
            className="text-[11px] font-medium text-slate-400 hover:text-slate-100"
          >
            {t("Manage", "Kelola")}
          </button>
        </div>
        {routines.length === 0 ? (
          <button
            type="button"
            onClick={() => onOpenPage("routines")}
            className="sapbot-matte-card flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs text-slate-400 transition hover:border-zinc-500 hover:text-slate-200"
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
                className="sapbot-matte-card flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-slate-100">{r.name}</div>
                    <div className="truncate text-[10.5px] text-slate-400">
                      {r.cronExpression ||
                        t(`Every ${r.intervalMinutes} min`, `Tiap ${r.intervalMinutes} menit`)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={r.enabled}
                  aria-label={t(`Toggle ${r.name}`, `Alihkan ${r.name}`)}
                  onClick={async () => {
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
                  style={{ backgroundColor: r.enabled ? resolvedColor : undefined }}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition ${r.enabled ? "" : "bg-slate-700"}`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      r.enabled ? "translate-x-4" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="px-0.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
          {t("Active Channels & Skills", "Kanal & Skill Aktif")}
        </div>
        <div className="sapbot-matte-card overflow-hidden rounded-xl border">
          <button
            type="button"
            onClick={() => onOpenPage("skills")}
            className="flex w-full items-center justify-between border-b border-slate-800/70 px-3 py-2.5 text-xs transition hover:bg-slate-800/50"
          >
            <span className="flex items-center gap-2 text-slate-200">
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
              {t("MCP Servers & SKILL.md", "Server MCP & SKILL.md")}
            </span>
            <span className="flex items-center gap-1 text-[11px] text-slate-400">
              {t(`${skillsCount} active`, `${skillsCount} aktif`)}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>
          <button
            type="button"
            onClick={() => onOpenPage("shared")}
            className="flex w-full items-center justify-between border-b border-slate-800/70 px-3 py-2.5 text-xs transition hover:bg-slate-800/50"
          >
            <span className="flex items-center gap-2 text-slate-200">
              <span className="h-1.5 w-1.5 rounded-full bg-[#14C16F]" />
              {t("Mailbox & Shared KV", "Kotak Surat & KV Bersama")}
            </span>
            <span className="flex items-center gap-1 text-[11px] text-slate-400">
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
            className="flex w-full items-center justify-between px-3 py-2.5 text-xs transition hover:bg-slate-800/50"
          >
            <span className="flex items-center gap-2 text-slate-200">
              <span className="h-1.5 w-1.5 rounded-full bg-[#8F59F9]" />
              {t("Shared SQLite Tables", "Tabel SQLite Bersama")}
            </span>
            <span className="flex items-center gap-1 text-[11px] text-slate-400">
              {dataTablesCount}
              <ChevronRight className="h-3.5 w-3.5" />
            </span>
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
            {t("Engine & Model", "Mesin & Model")}
          </span>
          <button
            type="button"
            onClick={() => onOpenTab("mesin")}
            className="text-[11px] font-medium text-slate-400 hover:text-slate-100"
          >
            {t("Configure", "Atur")}
          </button>
        </div>
        <button
          type="button"
          onClick={() => onOpenTab("mesin")}
          className="sapbot-matte-card w-full space-y-2 rounded-xl border p-3 text-left transition hover:border-zinc-500"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Provider</span>
            <span className="font-semibold text-slate-100">
              {providerDesc?.displayName ?? agent.providerId}
            </span>
          </div>
          <div className="flex items-center justify-between border-t border-slate-800/70 pt-2 text-xs">
            <span className="text-slate-400">{t("Primary Model", "Model Utama")}</span>
            <span className="rounded-md bg-slate-800/90 px-2 py-0.5 font-mono text-[10.5px] text-slate-200">
              {agent.model || providerDesc?.defaultModel || "auto"}
            </span>
          </div>
          {agent.backupModels.length > 0 && (
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>{t("Failover Chain", "Failover Cadangan")}</span>
              <span className="max-w-[165px] truncate font-mono text-slate-300">
                {agent.backupModels.map((b) => b.model).join(" → ")}
              </span>
            </div>
          )}
        </button>
      </div>
    </div>
  );
}
