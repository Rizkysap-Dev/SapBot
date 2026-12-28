import type {
  DailyBriefConfig,
  DailyBriefKind,
  DailyBriefRecord,
  DailyBriefSection,
  DailyBriefSectionStatus,
  DailyBriefStats,
  GenerateDailyBriefInput,
  InteractionRequest,
  WsServerEvent,
} from "@sapbot/contracts";
import type { MessagingBridgeManager } from "../bridges/messaging-bridge-manager.js";
import type { BriefIssue } from "../storage/daily-brief-store.js";
import type { SapBotDatabase } from "../storage/database.js";
import type { NotificationService } from "./notification-service.js";

export interface LocalDateTimeParts {
  dateKey: string;
  hour: number;
  minute: number;
  minutesOfDay: number;
}

/**
 * Resolves YYYY-MM-DD, hour (0-23), and minute (0-59) in the configured IANA timezone
 * (falling back gracefully to host local time when `timezone` is `"local"` or invalid).
 */
export function resolveLocalDateParts(now: Date, timezone: string): LocalDateTimeParts {
  const tz = timezone.trim();
  if (tz && tz.toLowerCase() !== "local") {
    try {
      const formatter = new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
      const parts = formatter.formatToParts(now);
      const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
      const year = get("year");
      const month = get("month");
      const day = get("day");
      const hour = Number.parseInt(get("hour"), 10);
      const minute = Number.parseInt(get("minute"), 10);
      if (year && month && day && Number.isFinite(hour) && Number.isFinite(minute)) {
        const safeHour = hour === 24 ? 0 : hour;
        return {
          dateKey: `${year}-${month}-${day}`,
          hour: safeHour,
          minute,
          minutesOfDay: safeHour * 60 + minute,
        };
      }
    } catch {
      // Invalid timezone string -> fall back to host local time
    }
  }
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hour = now.getHours();
  const minute = now.getMinutes();
  return {
    dateKey: `${year}-${month}-${day}`,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
  };
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

function summarizeInteraction(req: InteractionRequest): string {
  if (req.kind === "permission") {
    return `${req.toolName}: ${req.actionSummary.slice(0, 100)}`;
  }
  if (req.kind === "acknowledge_request") {
    return req.summary.slice(0, 120);
  }
  if (req.kind === "request_api_key") {
    return `${req.keyName}: ${req.description.slice(0, 100)}`;
  }
  return (req.title || "Waiting for confirmation").slice(0, 120);
}

type BriefInput = Partial<GenerateDailyBriefInput> & { now?: Date };

function buildContentConfigFingerprint(
  config: DailyBriefConfig,
  overrides?: {
    mode?: DailyBriefConfig["briefMode"];
    language?: DailyBriefConfig["language"];
    requireDailyProof?: boolean;
  },
): string {
  return JSON.stringify({
    briefMode: overrides?.mode ?? config.briefMode,
    language: overrides?.language ?? config.language ?? "id",
    requireDailyProof: overrides?.requireDailyProof ?? config.requireDailyProof,
    chiefAgentId: config.chiefAgentId ?? null,
    includePendingApprovals: config.includePendingApprovals,
    includeKanbanSummary: config.includeKanbanSummary,
    includeUsageSpend: config.includeUsageSpend,
    includeAgentStatus: config.includeAgentStatus,
    includeRoutinesHealth: config.includeRoutinesHealth,
    includeMeetings: config.includeMeetings,
  });
}

function hasDisallowedContentForConfig(brief: DailyBriefRecord, config: DailyBriefConfig): boolean {
  const sectionIds = new Set(brief.sections.map((section) => section.id));
  if (
    !config.includeKanbanSummary &&
    (brief.stats.openIssues > 0 ||
      brief.stats.blockedIssues > 0 ||
      brief.stats.inProgressIssues > 0 ||
      (brief.stats.openIssueFingerprints?.length ?? 0) > 0 ||
      sectionIds.has("kanban") ||
      sectionIds.has("decisions") ||
      sectionIds.has("changes"))
  ) {
    return true;
  }
  if (!config.includePendingApprovals && (brief.stats.pendingApprovals > 0 || sectionIds.has("approvals"))) {
    return true;
  }
  if (
    !config.includeUsageSpend &&
    (brief.stats.spend24hUsd > 0 || brief.stats.spend30dUsd > 0 || sectionIds.has("spend"))
  ) {
    return true;
  }
  if (
    !config.includeAgentStatus &&
    (brief.stats.activeAgents > 0 || brief.stats.errorAgents > 0 || sectionIds.has("agents"))
  ) {
    return true;
  }
  if (!config.includeRoutinesHealth && (brief.stats.enabledRoutines > 0 || sectionIds.has("routines"))) {
    return true;
  }
  if (!config.includeMeetings && (brief.stats.recentMeetings > 0 || sectionIds.has("meetings"))) {
    return true;
  }
  return false;
}

export interface DailyBriefServiceDeps {
  db: SapBotDatabase;
  bridgeManager: MessagingBridgeManager;
  notificationService: NotificationService;
  emit: (event: WsServerEvent) => void;
  listPendingInteractions: () => InteractionRequest[];
  isEstopEngaged: () => boolean;
  runQuickPrompt?: (
    agentId: string,
    prompt: string,
    options?: {
      disableTools?: boolean;
      minimalContext?: boolean;
      nonInteractive?: boolean;
      internalSystemCall?: boolean;
    },
  ) => Promise<string>;
}

/**
 * Proactive Daily Brief / Chief-of-Staff Engine (Wave 23A).
 *
 * Aggregates live workspace telemetry (pending approvals, Kanban issues, LLM spend,
 * agent & routine health, and recent meeting action items) into structured executive
 * briefs delivered automatically on schedule or on-demand to the Inbox & Messaging Bridges.
 */
export class DailyBriefService {
  readonly #deps: DailyBriefServiceDeps;
  #checkingSchedule = false;

  constructor(deps: DailyBriefServiceDeps) {
    this.#deps = deps;
  }

  getConfig(): DailyBriefConfig {
    return this.#deps.db.dailyBriefs.getConfig();
  }

  generateBrief(input: BriefInput = {}): Promise<DailyBriefRecord> {
    return this.#buildBrief(input, false);
  }

  #buildBrief(input: BriefInput, skipQuiet: false): Promise<DailyBriefRecord>;
  #buildBrief(input: BriefInput, skipQuiet: true): Promise<DailyBriefRecord | null>;
  async #buildBrief(input: BriefInput, skipQuiet: boolean): Promise<DailyBriefRecord | null> {
    const config = this.#deps.db.dailyBriefs.getConfig();
    const now = input?.now ?? new Date();
    const kind: DailyBriefKind = input?.kind ?? "manual";
    const effectiveMode = input.mode ?? config.briefMode;
    const previousBrief = effectiveMode === "delta" ? this.#deps.db.dailyBriefs.findPreviousBrief() : null;
    const composed = await this.#composeBriefContent(input, previousBrief, config);
    if (skipQuiet && !composed.shouldNotify) return null;

    let brief = this.#deps.db.dailyBriefs.createBrief({
      kind,
      dateKey: composed.dateKey,
      title: composed.title,
      summary: composed.summary,
      markdown: composed.markdown,
      sections: composed.sections,
      stats: composed.stats,
      deliveredInbox: false,
      deliveredBridges: [],
      createdAt: now.toISOString(),
    });
    this.#deps.db.dailyBriefs.setBriefContentFingerprint(brief.id, composed.fingerprint);

    const shouldDeliver = input?.deliver !== false && composed.shouldNotify;
    if (shouldDeliver) {
      const delivered = await this.#deliverBrief(brief, config, composed.stats, composed.estopEngaged, now);
      brief = delivered.brief;
    }

    this.#deps.emit({ type: "brief.created", brief });
    return brief;
  }

  async #composeBriefContent(
    input: BriefInput,
    previousBrief: DailyBriefRecord | null,
    config: DailyBriefConfig,
  ): Promise<{
    dateKey: string;
    title: string;
    summary: string;
    markdown: string;
    sections: DailyBriefSection[];
    stats: DailyBriefStats;
    shouldNotify: boolean;
    estopEngaged: boolean;
    fingerprint: string;
  }> {
    const now = input?.now ?? new Date();
    const kind: DailyBriefKind = input?.kind ?? "manual";
    const lang = input?.language ?? config.language ?? "id";
    const isId = lang === "id";
    const localParts = resolveLocalDateParts(now, config.timezone);

    const agents = this.#deps.db.listAgents();
    const pendingInteractions = config.includePendingApprovals
      ? this.#deps.listPendingInteractions().filter((item) => item.status === "pending")
      : [];
    const effectiveMode = input.mode ?? config.briefMode;
    const effectiveRequireDailyProof = input?.requireDailyProof ?? config.requireDailyProof;
    const fingerprint = buildContentConfigFingerprint(config, {
      mode: effectiveMode,
      language: lang,
      requireDailyProof: effectiveRequireDailyProof,
    });
    const issues = config.includeKanbanSummary ? this.#deps.db.dailyBriefs.issueSnapshot(previousBrief) : [];
    const usage24h = this.#deps.db.getUsageSummary(1);
    const usage30d = this.#deps.db.getUsageSummary(30);
    const routines = config.includeRoutinesHealth
      ? agents.flatMap((ag) => this.#deps.db.listRoutines(ag.id))
      : [];
    const recentMeetings = !config.includeMeetings
      ? []
      : this.#deps.db.listMeetingNotes(undefined, 10).filter((note) => {
          const ts = Date.parse(note.createdAt);
          return Number.isFinite(ts) && now.getTime() - ts <= 48 * 60 * 60_000;
        });

    const openIssues = issues.filter((i) => i.status !== "done");
    const inProgressIssues = issues.filter((i) => i.status === "in_progress");
    const blockedIssues = issues.filter((i) => i.status === "blocked");
    const reviewIssues = issues.filter((i) => i.status === "review");
    const activeAgents = config.includeAgentStatus ? agents.filter((a) => a.status === "running") : [];
    const errorAgents = config.includeAgentStatus ? agents.filter((a) => a.status === "error") : [];
    const enabledRoutines = routines.filter((r) => r.enabled);
    const estopEngaged = this.#deps.isEstopEngaged();

    const stats: DailyBriefStats = {
      pendingApprovals: pendingInteractions.length,
      openIssues: openIssues.length,
      inProgressIssues: inProgressIssues.length,
      blockedIssues: blockedIssues.length,
      spend24hUsd: config.includeUsageSpend ? Number(usage24h.totalCostUsd.toFixed(6)) : 0,
      spend30dUsd: config.includeUsageSpend ? Number(usage30d.totalCostUsd.toFixed(6)) : 0,
      activeAgents: activeAgents.length,
      errorAgents: errorAgents.length,
      enabledRoutines: enabledRoutines.length,
      recentMeetings: recentMeetings.length,
      openIssueFingerprints: openIssues.map((i) => ({
        id: i.id,
        status: i.status,
        updatedAt: i.updatedAt,
        projectId: i.projectId ?? null,
      })),
    };

    if (effectiveMode === "delta") {
      const delta = await this.generateDeltaBrief(
        {
          previousBrief,
          now,
          language: lang,
          requireDailyProof: effectiveRequireDailyProof,
        },
        issues,
      );
      const deltaSections: DailyBriefSection[] = [];
      if (delta.decisionsRequired.length > 0) {
        deltaSections.push({
          id: "decisions",
          title: isId ? "Keputusan Diperlukan" : "Decisions Required",
          status: delta.decisionsRequired.some((d) => d.severity === "urgent") ? "alert" : "attention",
          highlights: delta.decisionsRequired.map((d) => `[${d.severity}] ${d.label}`),
        });
      }
      if (delta.changesSinceLastSeen.length > 0) {
        deltaSections.push({
          id: "changes",
          title: isId ? "Perubahan Sejak Terakhir Dilihat" : "Changes Since Last Seen",
          status: "ok",
          highlights: delta.changesSinceLastSeen.map((c) => c.summary),
        });
      }
      if (delta.uncheckedSources.length > 0) {
        deltaSections.push({
          id: "unchecked",
          title: isId ? "Sumber Belum Diperiksa" : "Unchecked Sources",
          status: "attention",
          highlights: delta.uncheckedSources.map((u) => `${u.name}: ${u.reason}`),
        });
      }
      const deltaTitle = isId
        ? `Ringkasan Perubahan SapBot — ${localParts.dateKey}`
        : `SapBot Delta Brief — ${localParts.dateKey}`;
      const deltaSummary =
        delta.decisionsRequired.length > 0
          ? isId
            ? `${delta.decisionsRequired.length} keputusan perlu ditinjau`
            : `${delta.decisionsRequired.length} decision(s) require review`
          : delta.changesSinceLastSeen.length > 0
            ? (delta.changesSinceLastSeen[0]?.summary ??
              (isId ? "Ada perubahan baru sejak brief terakhir." : "Changes detected since last brief."))
            : delta.uncheckedSources.length > 0
              ? isId
                ? `${delta.uncheckedSources.length} sumber belum diperiksa`
                : `${delta.uncheckedSources.length} source(s) unchecked`
              : isId
                ? "Tidak ada perubahan baru sejak brief terakhir."
                : "No new changes since the last brief.";

      return {
        dateKey: localParts.dateKey,
        title: deltaTitle,
        summary: deltaSummary,
        markdown: delta.markdown,
        sections: deltaSections,
        stats,
        shouldNotify: delta.shouldNotify,
        estopEngaged,
        fingerprint,
      };
    }

    const sections: DailyBriefSection[] = [];

    if (config.includePendingApprovals) {
      const status: DailyBriefSectionStatus = pendingInteractions.length > 0 ? "alert" : "ok";
      const highlights =
        pendingInteractions.length === 0
          ? [isId ? "Tidak ada persetujuan yang menunggu." : "No pending approvals waiting."]
          : pendingInteractions.slice(0, 5).map((req) => {
              const agName = agents.find((a) => a.id === req.agentId)?.name ?? req.agentId;
              return `[${agName}] ${summarizeInteraction(req)}`;
            });
      sections.push({
        id: "approvals",
        title: isId ? "Persetujuan Menunggu" : "Pending Approvals",
        status,
        highlights,
      });
    }

    if (config.includeKanbanSummary) {
      const status: DailyBriefSectionStatus =
        blockedIssues.length > 0 ? "attention" : openIssues.length > 0 ? "ok" : "ok";
      const highlights: string[] = [
        isId
          ? `${openIssues.length} tugas terbuka · ${inProgressIssues.length} berjalan · ${reviewIssues.length} ulasan · ${blockedIssues.length} terhambat`
          : `${openIssues.length} open issues · ${inProgressIssues.length} in progress · ${reviewIssues.length} in review · ${blockedIssues.length} blocked`,
      ];
      for (const blocked of blockedIssues.slice(0, 3)) {
        highlights.push(
          isId
            ? `Terhambat: ${blocked.title} (${blocked.priority})`
            : `Blocked: ${blocked.title} (${blocked.priority})`,
        );
      }
      for (const prog of inProgressIssues.slice(0, 3)) {
        highlights.push(isId ? `Sedang dikerjakan: ${prog.title}` : `In progress: ${prog.title}`);
      }
      sections.push({
        id: "kanban",
        title: isId ? "Ringkasan Proyek & Kanban" : "Projects & Kanban",
        status,
        highlights,
      });
    }

    if (config.includeUsageSpend) {
      const topProvider = usage24h.byProvider[0];
      const highlights: string[] = [
        isId
          ? `Biaya 24 jam: ${formatUsd(usage24h.totalCostUsd)} (${usage24h.totalTurns} giliran) · 30 hari: ${formatUsd(usage30d.totalCostUsd)}`
          : `24h spend: ${formatUsd(usage24h.totalCostUsd)} (${usage24h.totalTurns} turns) · 30d: ${formatUsd(usage30d.totalCostUsd)}`,
      ];
      if (topProvider) {
        highlights.push(
          isId
            ? `Provider tersibuk (24j): ${topProvider.providerId} (${formatUsd(topProvider.costUsd)})`
            : `Top provider (24h): ${topProvider.providerId} (${formatUsd(topProvider.costUsd)})`,
        );
      }
      sections.push({
        id: "spend",
        title: isId ? "Penggunaan & Biaya AI" : "AI Usage & Spend",
        status: "ok",
        highlights,
      });
    }

    if (config.includeAgentStatus) {
      const status: DailyBriefSectionStatus = estopEngaged || errorAgents.length > 0 ? "alert" : "ok";
      const highlights: string[] = [];
      if (estopEngaged) {
        highlights.push(
          isId
            ? "Emergency Stop (ESTOP) sedang AKTIF — eksekusi agen ditahan."
            : "Emergency Stop (ESTOP) is ENGAGED — agent execution is paused.",
        );
      }
      highlights.push(
        isId
          ? `${agents.length} agen terdaftar · ${activeAgents.length} aktif berjalan · ${errorAgents.length} bermasalah`
          : `${agents.length} agents registered · ${activeAgents.length} running · ${errorAgents.length} in error state`,
      );
      for (const errAg of errorAgents.slice(0, 3)) {
        highlights.push(isId ? `Perlu perhatian: ${errAg.name}` : `Needs attention: ${errAg.name}`);
      }
      sections.push({
        id: "agents",
        title: isId ? "Status Agen & Keamanan" : "Agent & Fleet Health",
        status,
        highlights,
      });
    }

    if (config.includeRoutinesHealth) {
      const failedRoutines = routines.filter((r) => r.lastStatus === "error" || r.lastStatus === "failed");
      const highlights: string[] = [
        isId
          ? `${enabledRoutines.length} dari ${routines.length} rutinitas terjadwal aktif${failedRoutines.length > 0 ? ` · ${failedRoutines.length} gagal terakhir` : ""}.`
          : `${enabledRoutines.length} of ${routines.length} scheduled routines enabled${failedRoutines.length > 0 ? ` · ${failedRoutines.length} failed recently` : ""}.`,
      ];
      for (const routine of enabledRoutines.slice(0, 3)) {
        const cadence = routine.cronExpression
          ? `cron ${routine.cronExpression}`
          : isId
            ? `setiap ${routine.intervalMinutes} menit`
            : `every ${routine.intervalMinutes}m`;
        highlights.push(`${routine.name} (${cadence})`);
      }
      sections.push({
        id: "routines",
        title: isId ? "Rutinitas & Otomasi" : "Routines & Automation",
        status: failedRoutines.length > 0 ? "attention" : "ok",
        highlights,
      });
    }

    if (config.includeMeetings) {
      const highlights: string[] = [];
      if (recentMeetings.length === 0) {
        highlights.push(
          isId
            ? "Belum ada catatan rapat dalam 48 jam terakhir."
            : "No meeting notes recorded in the past 48 hours.",
        );
      } else {
        for (const note of recentMeetings.slice(0, 3)) {
          const actionsCount = note.actionItems.length;
          highlights.push(
            isId
              ? `${note.title}${actionsCount > 0 ? ` (${actionsCount} tindak lanjut)` : ""}`
              : `${note.title}${actionsCount > 0 ? ` (${actionsCount} action items)` : ""}`,
          );
          for (const action of note.actionItems.slice(0, 2)) {
            highlights.push(`→ ${action}`);
          }
        }
      }
      sections.push({
        id: "meetings",
        title: isId ? "Catatan Rapat & Tindak Lanjut" : "Recent Meetings & Action Items",
        status: "ok",
        highlights,
      });
    }

    if (config.chiefAgentId && this.#deps.runQuickPrompt && !estopEngaged) {
      const chief = agents.find((a) => a.id === config.chiefAgentId);
      if (chief) {
        try {
          const telemetryDigest = sections
            .map((sec) => `${sec.title} (${sec.status}): ${sec.highlights.join(" | ")}`)
            .join("\n");
          const synthesisPrompt = isId
            ? `Sebagai Chief-of-Staff untuk workspace SapBot, tulis ringkasan eksekutif singkat (maks 3 poin bullet) tentang prioritas utama berdasarkan telemetri berikut:\n${telemetryDigest}`
            : `As Chief-of-Staff for this SapBot workspace, write a concise executive synthesis (max 3 bullet points) highlighting top priorities and risks from this telemetry:\n${telemetryDigest}`;
          const commentary = (
            await this.#deps.runQuickPrompt(chief.id, synthesisPrompt, {
              disableTools: true,
              minimalContext: true,
              nonInteractive: true,
              internalSystemCall: true,
            })
          ).trim();
          if (commentary) {
            const lines = commentary
              .split(/\r?\n/)
              .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
              .filter(Boolean)
              .slice(0, 5);
            if (lines.length > 0) {
              sections.unshift({
                id: "chief-commentary",
                title: isId
                  ? `Ringkasan Chief-of-Staff (${chief.name})`
                  : `Chief-of-Staff Synthesis (${chief.name})`,
                status: "ok",
                highlights: lines,
              });
            }
          }
        } catch {
          // Graceful fallback to deterministic telemetry brief when LLM synthesis is unavailable
        }
      }
    }

    const title = isId
      ? kind === "morning"
        ? `Ringkasan Pagi SapBot — ${localParts.dateKey}`
        : kind === "evening"
          ? `Ringkasan Sore SapBot — ${localParts.dateKey}`
          : `Ringkasan Chief-of-Staff — ${localParts.dateKey}`
      : kind === "morning"
        ? `SapBot Morning Brief — ${localParts.dateKey}`
        : kind === "evening"
          ? `SapBot Evening Wrap-Up — ${localParts.dateKey}`
          : `SapBot Chief-of-Staff Brief — ${localParts.dateKey}`;

    const summaryParts: string[] = [];
    if (estopEngaged) {
      summaryParts.push(isId ? "ESTOP aktif" : "ESTOP engaged");
    }
    if (stats.pendingApprovals > 0) {
      summaryParts.push(
        isId
          ? `${stats.pendingApprovals} persetujuan menunggu`
          : `${stats.pendingApprovals} pending approvals`,
      );
    }
    if (stats.blockedIssues > 0) {
      summaryParts.push(
        isId ? `${stats.blockedIssues} tugas terhambat` : `${stats.blockedIssues} blocked issues`,
      );
    } else if (stats.openIssues > 0) {
      summaryParts.push(isId ? `${stats.openIssues} tugas aktif` : `${stats.openIssues} open issues`);
    }
    if (config.includeUsageSpend)
      summaryParts.push(
        isId ? `biaya 24j ${formatUsd(stats.spend24hUsd)}` : `24h spend ${formatUsd(stats.spend24hUsd)}`,
      );
    if (stats.errorAgents > 0) {
      summaryParts.push(isId ? `${stats.errorAgents} agen error` : `${stats.errorAgents} agents in error`);
    }

    const summary =
      summaryParts.length > 0
        ? summaryParts.join(" · ")
        : isId
          ? "Semua sistem berjalan normal."
          : "All workspace systems are healthy.";

    const mdLines: string[] = [`# ${title}`, "", `> ${summary}`, ""];
    for (const section of sections) {
      const badge = section.status === "alert" ? "🔴" : section.status === "attention" ? "🟡" : "🟢";
      mdLines.push(`## ${badge} ${section.title}`);
      for (const line of section.highlights) {
        mdLines.push(`- ${line}`);
      }
      mdLines.push("");
    }
    const markdown = mdLines.join("\n").trim();

    return {
      dateKey: localParts.dateKey,
      title,
      summary,
      markdown,
      sections,
      stats,
      shouldNotify: true,
      estopEngaged,
      fingerprint,
    };
  }

  async #deliverBrief(
    initialBrief: DailyBriefRecord,
    config: DailyBriefConfig,
    stats: DailyBriefStats,
    estopEngaged: boolean,
    now: Date,
  ): Promise<{ brief: DailyBriefRecord; allDestinationsDelivered: boolean }> {
    let brief = initialBrief;
    let deliveredInbox = brief.deliveredInbox;
    const deliveredBridgeSet = new Set(brief.deliveredBridges);
    const saveReceipt = () => {
      brief =
        this.#deps.db.dailyBriefs.updateDelivery(brief.id, deliveredInbox, [...deliveredBridgeSet]) ?? brief;
    };
    let inboxExpected = false;
    let bridgesExpected = 0;
    let bridgesConfirmed = 0;

    if (config.deliverToInbox) {
      inboxExpected = true;
      if (!deliveredInbox) {
        const severity =
          estopEngaged || stats.pendingApprovals > 0 || stats.errorAgents > 0 ? "warning" : "info";
        try {
          await this.#deps.notificationService.notify(
            {
              category: "system",
              severity,
              title: brief.title,
              body: brief.summary,
            },
            { now },
          );
          deliveredInbox = true;
        } catch {
          // Leave deliveredInbox false so a subsequent tick can retry
        }
        if (deliveredInbox) saveReceipt();
      }
    }

    if (config.deliverToBridgeIds.length > 0) {
      const targetIds = new Set(config.deliverToBridgeIds);
      const allBridges = this.#deps.db.listMessagingBridgesWithTokens();
      const bridges = allBridges.filter((b) => b.bridge.enabled && targetIds.has(b.bridge.id));
      bridgesExpected = bridges.length;
      const bridgeMessage = `${brief.title}\n${brief.summary}\n\n${brief.sections
        .map((sec) => `• ${sec.title}: ${sec.highlights[0] ?? ""}`)
        .join("\n")}`;

      for (const { bridge, botToken } of bridges) {
        const key = bridge.id;
        // Upgrade a legacy display label only if it identifies a single destination.
        const legacy = `${bridge.platform}:${bridge.name}`;
        if (deliveredBridgeSet.has(legacy)) {
          deliveredBridgeSet.delete(legacy);
          if (
            allBridges.filter((b) => b.bridge.platform === bridge.platform && b.bridge.name === bridge.name)
              .length === 1
          ) {
            deliveredBridgeSet.add(key);
          }
          saveReceipt();
        }
        if (deliveredBridgeSet.has(key)) {
          bridgesConfirmed += 1;
          continue;
        }
        const sent = await this.#deps.bridgeManager
          .sendOutbound(bridge, botToken, bridgeMessage)
          .catch(() => ({ ok: false, error: "delivery failed" }));
        if (sent.ok) {
          deliveredBridgeSet.add(key);
          saveReceipt();
          bridgesConfirmed += 1;
        }
      }
    }

    const inboxOk = !inboxExpected || deliveredInbox;
    const bridgesOk = bridgesConfirmed >= bridgesExpected;
    const allDestinationsDelivered = inboxOk && bridgesOk;
    return { brief, allDestinationsDelivered };
  }

  /**
   * Idempotent scheduler tick invoked by `SapBotOrchestrator`'s routine interval.
   * Deduplicates brief creation per (slot, local dateKey) and retries failed destinations
   * until all configured active destinations confirm delivery.
   */
  async checkScheduledBrief(now: Date = new Date()): Promise<DailyBriefRecord | null> {
    if (this.#checkingSchedule) return null;
    this.#checkingSchedule = true;
    try {
      const config = this.#deps.db.dailyBriefs.getConfig();
      if (!config.enabled && !config.eveningEnabled) {
        return null;
      }
      const local = resolveLocalDateParts(now, config.timezone);

      const processSlot = async (
        slot: "morning" | "evening",
        slotConfig: DailyBriefConfig,
        targetMinutes: number,
        lastDeliveredKey: string | null,
      ): Promise<DailyBriefRecord | null> => {
        if (local.minutesOfDay < targetMinutes || lastDeliveredKey === local.dateKey) {
          return null;
        }
        const existing = this.#deps.db.dailyBriefs.findBriefBySlot(slot, local.dateKey);
        if (existing) {
          const currentFingerprint = buildContentConfigFingerprint(slotConfig);
          const storedFingerprint = this.#deps.db.dailyBriefs.getBriefContentFingerprint(existing.id);
          const needsRebuild =
            storedFingerprint !== null
              ? storedFingerprint !== currentFingerprint
              : hasDisallowedContentForConfig(existing, slotConfig);

          let candidate = existing;
          let estopEngaged = this.#deps.isEstopEngaged();
          if (needsRebuild) {
            const previousBrief =
              slotConfig.briefMode === "delta"
                ? this.#deps.db.dailyBriefs.findPreviousBrief(existing.id)
                : null;
            const composed = await this.#composeBriefContent({ kind: slot, now }, previousBrief, slotConfig);
            estopEngaged = composed.estopEngaged;
            candidate =
              this.#deps.db.dailyBriefs.updateBriefContent(existing.id, {
                title: composed.title,
                summary: composed.summary,
                markdown: composed.markdown,
                sections: composed.sections,
                stats: composed.stats,
              }) ?? existing;
            this.#deps.db.dailyBriefs.setBriefContentFingerprint(candidate.id, composed.fingerprint);
            if (!composed.shouldNotify) {
              this.#deps.db.dailyBriefs.markSlotDelivered(slot, local.dateKey);
              return candidate;
            }
          }

          const { brief, allDestinationsDelivered } = await this.#deliverBrief(
            candidate,
            slotConfig,
            candidate.stats,
            estopEngaged,
            now,
          );
          if (allDestinationsDelivered) {
            this.#deps.db.dailyBriefs.markSlotDelivered(slot, local.dateKey);
          }
          return brief;
        }

        const brief = await this.#buildBrief({ kind: slot, deliver: false, now }, true);
        if (!brief) {
          this.#deps.db.dailyBriefs.markSlotDelivered(slot, local.dateKey);
          return null;
        }
        const estopEngaged = this.#deps.isEstopEngaged();
        const { brief: deliveredBrief, allDestinationsDelivered } = await this.#deliverBrief(
          brief,
          slotConfig,
          brief.stats,
          estopEngaged,
          now,
        );
        if (allDestinationsDelivered) {
          this.#deps.db.dailyBriefs.markSlotDelivered(slot, local.dateKey);
        }
        return deliveredBrief;
      };

      let morning: DailyBriefRecord | null = null;
      let evening: DailyBriefRecord | null = null;

      if (config.enabled) {
        morning = await processSlot(
          "morning",
          config,
          config.hour * 60 + config.minute,
          config.lastScheduledDateKey ?? null,
        );
      }

      const eveningConfig = this.#deps.db.dailyBriefs.getConfig();
      if (eveningConfig.eveningEnabled) {
        evening = await processSlot(
          "evening",
          eveningConfig,
          eveningConfig.eveningHour * 60 + eveningConfig.eveningMinute,
          eveningConfig.lastEveningDateKey ?? null,
        );
      }

      return evening ?? morning;
    } finally {
      this.#checkingSchedule = false;
    }
  }

  /**
   * Generates a delta-only decision brief comparing live telemetry against the previous
   * brief snapshot. Suppresses notifications on quiet days (unless `requireDailyProof` is set),
   * never hides urgent decisions, marks unreachable sources as unchecked, and skips LLM synthesis
   * when changes are short.
   */
  async generateDeltaBrief(
    options?: {
      now?: Date;
      previousBrief?: DailyBriefRecord | null;
      requireDailyProof?: boolean;
      language?: "en" | "id";
    },
    snapshot?: BriefIssue[],
  ): Promise<{
    generatedAt: string;
    lastEvidenceAt: string | null;
    shouldNotify: boolean;
    usedLlmSynthesis: boolean;
    decisionsRequired: Array<{ id: string; severity: "urgent" | "attention"; label: string }>;
    changesSinceLastSeen: Array<{ key: string; summary: string; groupedCount: number }>;
    uncheckedSources: Array<{ id: string; name: string; status: "unchecked"; reason: string }>;
    markdown: string;
  }> {
    const now = options?.now ?? new Date();
    const config = this.#deps.db.dailyBriefs.getConfig();
    const isId = (options?.language ?? config.language) === "id";
    const previous =
      options?.previousBrief !== undefined
        ? options.previousBrief
        : (this.#deps.db.dailyBriefs.listBriefs(1)[0] ?? null);

    const estopEngaged = this.#deps.isEstopEngaged();
    const pendingInteractions = config.includePendingApprovals
      ? this.#deps.listPendingInteractions().filter((item) => item.status === "pending")
      : [];
    const issues = config.includeKanbanSummary
      ? (snapshot ?? this.#deps.db.dailyBriefs.issueSnapshot(previous))
      : [];
    const openIssues = issues.filter((i) => i.status !== "done");
    const blockedIssues = openIssues.filter((i) => i.status === "blocked");
    const agents = this.#deps.db.listAgents();
    const errorAgents = config.includeAgentStatus ? agents.filter((a) => a.status === "error") : [];
    const bridges = this.#deps.db.listMessagingBridges();

    const decisionsRequired: Array<{ id: string; severity: "urgent" | "attention"; label: string }> = [];
    if (estopEngaged) {
      decisionsRequired.push({
        id: "estop",
        severity: "urgent",
        label: isId
          ? "ESTOP aktif — perlu keputusan untuk melepas"
          : "ESTOP active — release decision required",
      });
    }
    for (const req of pendingInteractions) {
      decisionsRequired.push({
        id: `interaction:${req.id}`,
        severity: "urgent",
        label: summarizeInteraction(req),
      });
    }
    for (const issue of blockedIssues) {
      decisionsRequired.push({
        id: `issue:${issue.id}`,
        severity: "attention",
        label: isId ? `Tiket terhambat: ${issue.title}` : `Blocked issue: ${issue.title}`,
      });
    }

    const uncheckedSources: Array<{ id: string; name: string; status: "unchecked"; reason: string }> = [];
    for (const bridge of bridges) {
      if (!bridge.enabled) continue;
      if (bridge.status !== "active") {
        uncheckedSources.push({
          id: bridge.id,
          name: `${bridge.platform}:${bridge.name}`,
          status: "unchecked",
          reason: isId
            ? `belum diperiksa (${bridge.lastError || bridge.status})`
            : `unchecked (${bridge.lastError || bridge.status})`,
        });
      }
    }

    // Compare actual open issue IDs & timestamps against the previous snapshot (never count-only)
    // and label groups with real project names instead of raw project IDs.
    const projects = config.includeKanbanSummary ? this.#deps.db.listProjects() : [];
    const projectNameById = new Map<string, string>(projects.map((p) => [p.id, p.name]));
    const resolveProjectLabel = (projectId: string | null | undefined): string => {
      if (!projectId) return isId ? "Ruang Kerja" : "Workspace";
      return projectNameById.get(projectId) ?? (isId ? "Ruang Kerja" : "Workspace");
    };

    const changesSinceLastSeen: Array<{ key: string; summary: string; groupedCount: number }> = [];
    const prevStats = previous?.stats;
    const prevFingerprints = prevStats?.openIssueFingerprints;
    const prevTimestamp = previous?.createdAt ?? null;

    if (!previous || !config.includeKanbanSummary) {
      if (openIssues.length > 0) {
        const groupedByProject = new Map<string, { label: string; count: number }>();
        for (const issue of openIssues) {
          const key = issue.projectId ?? "workspace";
          const entry = groupedByProject.get(key) ?? {
            label: resolveProjectLabel(issue.projectId),
            count: 0,
          };
          entry.count += 1;
          groupedByProject.set(key, entry);
        }
        for (const [projKey, info] of groupedByProject.entries()) {
          changesSinceLastSeen.push({
            key: `project:${projKey}`,
            groupedCount: info.count,
            summary: isId
              ? `${info.count} tugas terbuka di proyek ${info.label}`
              : `${info.count} open issue(s) in project ${info.label}`,
          });
        }
      }
    } else if (Array.isArray(prevFingerprints)) {
      const prevMap = new Map(prevFingerprints.map((fp) => [fp.id, fp]));
      const currentOpenIds = new Set(openIssues.map((i) => i.id));
      const changedByProject = new Map<
        string,
        { label: string; added: number; updated: number; sampleTitle: string }
      >();

      for (const issue of openIssues) {
        const prior = prevMap.get(issue.id);
        const isAdded = !prior;
        const isUpdated = Boolean(
          prior && (prior.status !== issue.status || prior.updatedAt !== issue.updatedAt),
        );
        if (!isAdded && !isUpdated) continue;
        const key = issue.projectId ?? "workspace";
        const entry = changedByProject.get(key) ?? {
          label: resolveProjectLabel(issue.projectId),
          added: 0,
          updated: 0,
          sampleTitle: issue.title,
        };
        if (isAdded) entry.added += 1;
        else entry.updated += 1;
        changedByProject.set(key, entry);
      }

      for (const [projKey, info] of changedByProject.entries()) {
        const parts: string[] = [];
        if (info.added > 0) {
          parts.push(isId ? `${info.added} baru` : `${info.added} new`);
        }
        if (info.updated > 0) {
          parts.push(isId ? `${info.updated} diperbarui` : `${info.updated} updated`);
        }
        const total = info.added + info.updated;
        changesSinceLastSeen.push({
          key: `project:${projKey}`,
          groupedCount: total,
          summary: isId
            ? `Proyek ${info.label}: ${parts.join(", ")} (mis. ${info.sampleTitle})`
            : `Project ${info.label}: ${parts.join(", ")} (e.g., ${info.sampleTitle})`,
        });
      }

      const completedIds = new Set(
        issues.filter((issue) => issue.status === "done").map((issue) => issue.id),
      );
      const closedFromPrevious = prevFingerprints.filter((fp) => completedIds.has(fp.id));
      const unavailable = prevFingerprints.filter(
        (fp) => !currentOpenIds.has(fp.id) && !completedIds.has(fp.id),
      );
      if (unavailable.length) {
        changesSinceLastSeen.push({
          key: "issues:unavailable",
          groupedCount: unavailable.length,
          summary: isId
            ? `${unavailable.length} tugas dihapus atau tidak lagi tersedia`
            : `${unavailable.length} issue(s) deleted or no longer available`,
        });
      }
      if (closedFromPrevious.length > 0) {
        changesSinceLastSeen.push({
          key: "issues:closed",
          groupedCount: closedFromPrevious.length,
          summary: isId
            ? `${closedFromPrevious.length} tugas diselesaikan sejak brief terakhir`
            : `${closedFromPrevious.length} issue(s) completed since last brief`,
        });
      }
    } else {
      // Legacy snapshot fallback (no stored issue fingerprints): use timestamps and count delta
      const recentlyTouched = openIssues.filter(
        (issue) =>
          (prevTimestamp && (issue.updatedAt > prevTimestamp || issue.createdAt > prevTimestamp)) ||
          (prevStats && openIssues.length !== prevStats.openIssues),
      );
      if (recentlyTouched.length > 0) {
        const groupedByProject = new Map<string, { label: string; count: number }>();
        for (const issue of recentlyTouched) {
          const key = issue.projectId ?? "workspace";
          const entry = groupedByProject.get(key) ?? {
            label: resolveProjectLabel(issue.projectId),
            count: 0,
          };
          entry.count += 1;
          groupedByProject.set(key, entry);
        }
        for (const [projKey, info] of groupedByProject.entries()) {
          changesSinceLastSeen.push({
            key: `project:${projKey}`,
            groupedCount: info.count,
            summary: isId
              ? `${info.count} tugas terbuka di proyek ${info.label}`
              : `${info.count} open issue(s) in project ${info.label}`,
          });
        }
      } else if (prevStats && openIssues.length !== prevStats.openIssues) {
        changesSinceLastSeen.push({
          key: "issues:count-delta",
          groupedCount: Math.abs(openIssues.length - prevStats.openIssues),
          summary: isId
            ? `Jumlah tugas terbuka berubah dari ${prevStats.openIssues} menjadi ${openIssues.length}`
            : `Open issues changed from ${prevStats.openIssues} to ${openIssues.length}`,
        });
      }
    }
    if (!prevStats || errorAgents.length !== prevStats.errorAgents) {
      if (errorAgents.length > 0) {
        changesSinceLastSeen.push({
          key: "agents:error",
          groupedCount: errorAgents.length,
          summary: isId
            ? `${errorAgents.length} agen berstatus error: ${errorAgents.map((a) => a.name).join(", ")}`
            : `${errorAgents.length} agent(s) in error: ${errorAgents.map((a) => a.name).join(", ")}`,
        });
      }
    }
    if (
      prevStats &&
      pendingInteractions.length !== prevStats.pendingApprovals &&
      pendingInteractions.length > 0
    ) {
      changesSinceLastSeen.push({
        key: "approvals:delta",
        groupedCount: pendingInteractions.length,
        summary: isId
          ? `${pendingInteractions.length} persetujuan menunggu keputusan`
          : `${pendingInteractions.length} approval(s) awaiting decision`,
      });
    }

    const shouldNotify =
      decisionsRequired.length > 0 ||
      changesSinceLastSeen.length > 0 ||
      uncheckedSources.length > 0 ||
      Boolean(options?.requireDailyProof);

    let synthesisLine = "";
    let usedLlmSynthesis = false;
    if (
      changesSinceLastSeen.length >= 4 &&
      config.chiefAgentId &&
      this.#deps.runQuickPrompt &&
      !estopEngaged
    ) {
      const chief = agents.find((a) => a.id === config.chiefAgentId);
      if (chief) {
        try {
          const prompt = isId
            ? `Ringkas perubahan berikut dalam maks 2 poin tanpa memakai alat:\n${changesSinceLastSeen.map((c) => `- ${c.summary}`).join("\n")}`
            : `Summarize these changes in at most 2 bullets without tools:\n${changesSinceLastSeen.map((c) => `- ${c.summary}`).join("\n")}`;
          synthesisLine = (
            await this.#deps.runQuickPrompt(chief.id, prompt, {
              disableTools: true,
              minimalContext: true,
              nonInteractive: true,
              internalSystemCall: true,
            })
          ).trim();
          usedLlmSynthesis = Boolean(synthesisLine);
        } catch {
          // Deterministic fallback
        }
      }
    }

    const lines: string[] = [isId ? "# Ringkasan Perubahan & Keputusan" : "# Change & Decision Brief", ""];
    if (decisionsRequired.length > 0) {
      lines.push(isId ? "## Keputusan Diperlukan" : "## Decisions Required");
      for (const d of decisionsRequired) lines.push(`- [${d.severity}] ${d.label}`);
      lines.push("");
    }
    if (changesSinceLastSeen.length > 0) {
      lines.push(isId ? "## Perubahan Sejak Terakhir Dilihat" : "## Changes Since Last Seen");
      for (const c of changesSinceLastSeen) lines.push(`- ${c.summary}`);
      lines.push("");
    }
    if (uncheckedSources.length > 0) {
      lines.push(isId ? "## Sumber Belum Diperiksa" : "## Unchecked Sources");
      for (const u of uncheckedSources) lines.push(`- ${u.name}: ${u.reason}`);
      lines.push("");
    }
    if (synthesisLine) {
      lines.push(synthesisLine, "");
    }
    if (
      decisionsRequired.length === 0 &&
      changesSinceLastSeen.length === 0 &&
      uncheckedSources.length === 0
    ) {
      lines.push(
        isId
          ? "Tidak ada perubahan atau keputusan baru sejak pemeriksaan terakhir."
          : "No new changes or decisions since the last check.",
      );
    }

    return {
      generatedAt: now.toISOString(),
      lastEvidenceAt: previous?.createdAt ?? null,
      shouldNotify,
      usedLlmSynthesis,
      decisionsRequired,
      changesSinceLastSeen,
      uncheckedSources,
      markdown: lines.join("\n").trim(),
    };
  }
}
