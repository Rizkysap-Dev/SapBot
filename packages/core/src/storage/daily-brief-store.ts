import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type DailyBriefConfig,
  DailyBriefConfigSchema,
  type DailyBriefKind,
  type DailyBriefRecord,
  type DailyBriefSection,
  DailyBriefSectionSchema,
  type DailyBriefStats,
  DailyBriefStatsSchema,
  type ProjectIssue,
  type UpdateDailyBriefConfigInput,
  UpdateDailyBriefConfigInputSchema,
} from "@sapbot/contracts";
import { nowIso } from "./row-mappers.js";

const DAILY_BRIEF_CONFIG_SETTING_KEY = "daily_brief_config_json";
const MAX_DAILY_BRIEFS = 120;

interface DailyBriefRow {
  id: string;
  kind: string;
  date_key: string;
  title: string;
  summary: string;
  markdown: string;
  sections_json: string;
  stats_json: string;
  delivered_inbox: number;
  delivered_bridges_json: string;
  created_at: string;
}

function parseJsonArray<T>(raw: string, fallback: T[]): T[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function mapDailyBriefRow(row: DailyBriefRow): DailyBriefRecord {
  const kind: DailyBriefKind = row.kind === "morning" || row.kind === "evening" ? row.kind : "manual";
  const rawSections = parseJsonArray<unknown>(row.sections_json, []);
  const sections: DailyBriefSection[] = [];
  for (const item of rawSections) {
    const parsed = DailyBriefSectionSchema.safeParse(item);
    if (parsed.success) sections.push(parsed.data);
  }
  let stats: DailyBriefStats;
  try {
    stats = DailyBriefStatsSchema.parse(JSON.parse(row.stats_json || "{}"));
  } catch {
    stats = DailyBriefStatsSchema.parse({});
  }
  const deliveredBridges = parseJsonArray<unknown>(row.delivered_bridges_json, []).filter(
    (v): v is string => typeof v === "string",
  );
  return {
    id: row.id,
    kind,
    dateKey: row.date_key,
    title: row.title,
    summary: row.summary,
    markdown: row.markdown,
    sections,
    stats,
    deliveredInbox: row.delivered_inbox === 1,
    deliveredBridges,
    createdAt: row.created_at,
  };
}

export interface CreateDailyBriefInput {
  kind: DailyBriefKind;
  dateKey: string;
  title: string;
  summary: string;
  markdown: string;
  sections: DailyBriefSection[];
  stats: DailyBriefStats;
  deliveredInbox?: boolean;
  deliveredBridges?: string[];
  createdAt?: string;
}

export type BriefIssue = Pick<
  ProjectIssue,
  "id" | "title" | "priority" | "status" | "projectId" | "createdAt" | "updatedAt"
>;

export class DailyBriefStore {
  readonly #db: DatabaseSync;
  readonly #getSetting: (key: string) => string | null;
  readonly #setSetting: (key: string, value: string) => void;

  constructor(
    db: DatabaseSync,
    settings: {
      getSetting: (key: string) => string | null;
      setSetting: (key: string, value: string) => void;
    },
  ) {
    this.#db = db;
    this.#getSetting = settings.getSetting;
    this.#setSetting = settings.setSetting;
  }

  // One consistent projection, independent of the interactive board's page limit.
  // Only previously open IDs need a completion check.
  issueSnapshot(previous: DailyBriefRecord | null): BriefIssue[] {
    const ids = previous?.stats.openIssueFingerprints?.map((issue) => issue.id) ?? [];
    return this.#db
      .prepare(`
      SELECT id, title, priority, status, project_id AS projectId, created_at AS createdAt, updated_at AS updatedAt
      FROM project_issues
      WHERE status <> 'done' OR id IN (SELECT value FROM json_each(?))
      ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
               updated_at DESC, id
    `)
      .all(JSON.stringify(ids)) as unknown as BriefIssue[];
  }

  getConfig(): DailyBriefConfig {
    const raw = this.#getSetting(DAILY_BRIEF_CONFIG_SETTING_KEY);
    if (!raw) return DailyBriefConfigSchema.parse({});
    try {
      return DailyBriefConfigSchema.parse(JSON.parse(raw));
    } catch {
      return DailyBriefConfigSchema.parse({});
    }
  }

  updateConfig(patch: UpdateDailyBriefConfigInput): DailyBriefConfig {
    const parsedPatch = UpdateDailyBriefConfigInputSchema.parse(patch);
    const current = this.getConfig();
    const next = DailyBriefConfigSchema.parse({
      ...current,
      ...parsedPatch,
    });
    this.#setSetting(DAILY_BRIEF_CONFIG_SETTING_KEY, JSON.stringify(next));
    return next;
  }

  markSlotDelivered(slot: "morning" | "evening", dateKey: string): DailyBriefConfig {
    const current = this.getConfig();
    const next = DailyBriefConfigSchema.parse({
      ...current,
      lastScheduledDateKey: slot === "morning" ? dateKey : current.lastScheduledDateKey,
      lastEveningDateKey: slot === "evening" ? dateKey : current.lastEveningDateKey,
    });
    this.#setSetting(DAILY_BRIEF_CONFIG_SETTING_KEY, JSON.stringify(next));
    return next;
  }

  createBrief(input: CreateDailyBriefInput): DailyBriefRecord {
    const id = randomUUID();
    const createdAt = input.createdAt ?? nowIso();
    this.#db
      .prepare(
        `INSERT INTO daily_briefs (
           id, kind, date_key, title, summary, markdown,
           sections_json, stats_json, delivered_inbox, delivered_bridges_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.kind,
        input.dateKey,
        input.title.slice(0, 240),
        input.summary.slice(0, 800),
        input.markdown.slice(0, 60_000),
        JSON.stringify(input.sections),
        JSON.stringify(input.stats),
        input.deliveredInbox ? 1 : 0,
        JSON.stringify(input.deliveredBridges ?? []),
        createdAt,
      );

    // Keep history bounded
    const overflow = this.#db
      .prepare("SELECT id FROM daily_briefs ORDER BY created_at DESC LIMIT -1 OFFSET ?")
      .all(MAX_DAILY_BRIEFS) as Array<{ id: string }>;
    if (overflow.length > 0) {
      const del = this.#db.prepare("DELETE FROM daily_briefs WHERE id = ?");
      for (const extra of overflow) {
        del.run(extra.id);
      }
    }

    const row = this.#db
      .prepare("SELECT * FROM daily_briefs WHERE id = ?")
      .get(id) as unknown as DailyBriefRow;
    return mapDailyBriefRow(row);
  }

  updateDelivery(id: string, deliveredInbox: boolean, deliveredBridges: string[]): DailyBriefRecord | null {
    this.#db
      .prepare(
        `UPDATE daily_briefs
            SET delivered_inbox = ?, delivered_bridges_json = ?
          WHERE id = ?`,
      )
      .run(deliveredInbox ? 1 : 0, JSON.stringify(deliveredBridges), id);
    return this.getBrief(id);
  }

  listBriefs(limit = 20): DailyBriefRecord[] {
    const safeLimit = Math.max(1, Math.min(120, Math.floor(limit)));
    const rows = this.#db
      .prepare("SELECT * FROM daily_briefs ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all(safeLimit) as unknown as DailyBriefRow[];
    return rows.map(mapDailyBriefRow);
  }

  getBrief(id: string): DailyBriefRecord | null {
    const row = this.#db.prepare("SELECT * FROM daily_briefs WHERE id = ?").get(id) as unknown as
      | DailyBriefRow
      | undefined;
    return row ? mapDailyBriefRow(row) : null;
  }

  findBriefBySlot(kind: "morning" | "evening", dateKey: string): DailyBriefRecord | null {
    const row = this.#db
      .prepare("SELECT * FROM daily_briefs WHERE kind = ? AND date_key = ? ORDER BY created_at DESC LIMIT 1")
      .get(kind, dateKey) as unknown as DailyBriefRow | undefined;
    return row ? mapDailyBriefRow(row) : null;
  }

  deleteBrief(id: string): boolean {
    const res = this.#db.prepare("DELETE FROM daily_briefs WHERE id = ?").run(id);
    return Number(res.changes ?? 0) > 0;
  }
}
