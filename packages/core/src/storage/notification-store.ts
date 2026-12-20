import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type NotificationCategory,
  type NotificationInboxItem,
  type NotificationPreferences,
  NotificationPreferencesSchema,
  type NotificationSeverity,
  type PushDevicePlatform,
  type PushDeviceToken,
  type RegisterPushTokenInput,
  type UpdateNotificationPreferencesInput,
} from "@sapbot/contracts";
import { nowIso } from "./row-mappers.js";

const NOTIFICATION_PREFS_SETTING_KEY = "notification_preferences_json";
const MAX_INBOX_ITEMS = 500;

interface NotificationRow {
  id: string;
  category: string;
  severity: string;
  title: string;
  body: string;
  agent_id: string | null;
  thread_id: string | null;
  channel_id: string | null;
  interaction_id: string | null;
  read_at: string | null;
  escalated_at: string | null;
  created_at: string;
}

interface PushTokenRow {
  id: string;
  expo_push_token: string;
  platform: string;
  device_name: string;
  enabled: number;
  last_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapNotificationRow(row: NotificationRow): NotificationInboxItem {
  const category: NotificationCategory =
    row.category === "approval" ||
    row.category === "watchdog" ||
    row.category === "task_done" ||
    row.category === "budget" ||
    row.category === "bridge"
      ? row.category
      : "system";
  const severity: NotificationSeverity =
    row.severity === "warning" || row.severity === "critical" ? row.severity : "info";
  return {
    id: row.id,
    category,
    severity,
    title: row.title,
    body: row.body,
    agentId: row.agent_id ?? null,
    threadId: row.thread_id ?? null,
    channelId: row.channel_id ?? null,
    interactionId: row.interaction_id ?? null,
    readAt: row.read_at ?? null,
    escalatedAt: row.escalated_at ?? null,
    createdAt: row.created_at,
  };
}

function mapPushTokenRow(row: PushTokenRow): PushDeviceToken {
  const platform: PushDevicePlatform =
    row.platform === "android" || row.platform === "web" ? row.platform : "ios";
  return {
    id: row.id,
    expoPushToken: row.expo_push_token,
    platform,
    deviceName: row.device_name ?? "",
    enabled: row.enabled === 1,
    lastSentAt: row.last_sent_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface CreateNotificationInput {
  category: NotificationCategory;
  severity?: NotificationSeverity;
  title: string;
  body: string;
  agentId?: string | null;
  threadId?: string | null;
  channelId?: string | null;
  interactionId?: string | null;
}

export class NotificationStore {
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

  createNotification(input: CreateNotificationInput): NotificationInboxItem {
    const id = randomUUID();
    const now = nowIso();
    const severity: NotificationSeverity = input.severity ?? "info";
    this.#db
      .prepare(
        `INSERT INTO notification_inbox (
           id, category, severity, title, body, agent_id, thread_id, channel_id,
           interaction_id, read_at, escalated_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
      )
      .run(
        id,
        input.category,
        severity,
        input.title.slice(0, 200),
        input.body.slice(0, 2000),
        input.agentId ?? null,
        input.threadId ?? null,
        input.channelId ?? null,
        input.interactionId ?? null,
        now,
      );

    // Keep inbox bounded
    const overflow = this.#db
      .prepare("SELECT id FROM notification_inbox ORDER BY created_at DESC LIMIT -1 OFFSET ?")
      .all(MAX_INBOX_ITEMS) as Array<{ id: string }>;
    if (overflow.length > 0) {
      const del = this.#db.prepare("DELETE FROM notification_inbox WHERE id = ?");
      for (const extra of overflow) {
        del.run(extra.id);
      }
    }

    const row = this.#db
      .prepare("SELECT * FROM notification_inbox WHERE id = ?")
      .get(id) as unknown as NotificationRow;
    return mapNotificationRow(row);
  }

  listNotifications(options?: {
    limit?: number;
    unreadOnly?: boolean;
    category?: NotificationCategory;
  }): NotificationInboxItem[] {
    const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 50)));
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (options?.unreadOnly) clauses.push("read_at IS NULL");
    if (options?.category) {
      clauses.push("category = ?");
      params.push(options.category);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.#db
      .prepare(`SELECT * FROM notification_inbox ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params, limit) as unknown as NotificationRow[];
    return rows.map(mapNotificationRow);
  }

  countUnread(): number {
    const row = this.#db
      .prepare("SELECT COUNT(*) AS cnt FROM notification_inbox WHERE read_at IS NULL")
      .get() as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  markRead(id: string): NotificationInboxItem | null {
    const now = nowIso();
    this.#db
      .prepare("UPDATE notification_inbox SET read_at = COALESCE(read_at, ?) WHERE id = ?")
      .run(now, id);
    const row = this.#db.prepare("SELECT * FROM notification_inbox WHERE id = ?").get(id) as unknown as
      | NotificationRow
      | undefined;
    return row ? mapNotificationRow(row) : null;
  }

  markAllRead(): number {
    const now = nowIso();
    return Number(
      this.#db.prepare("UPDATE notification_inbox SET read_at = ? WHERE read_at IS NULL").run(now).changes ??
        0,
    );
  }

  findByInteractionId(interactionId: string): NotificationInboxItem | null {
    const row = this.#db
      .prepare("SELECT * FROM notification_inbox WHERE interaction_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(interactionId) as unknown as NotificationRow | undefined;
    return row ? mapNotificationRow(row) : null;
  }

  markEscalated(id: string): void {
    this.#db.prepare("UPDATE notification_inbox SET escalated_at = ? WHERE id = ?").run(nowIso(), id);
  }

  getPreferences(): NotificationPreferences {
    const raw = this.#getSetting(NOTIFICATION_PREFS_SETTING_KEY);
    if (!raw) return NotificationPreferencesSchema.parse({});
    try {
      return NotificationPreferencesSchema.parse(JSON.parse(raw));
    } catch {
      return NotificationPreferencesSchema.parse({});
    }
  }

  updatePreferences(patch: UpdateNotificationPreferencesInput): NotificationPreferences {
    const merged = NotificationPreferencesSchema.parse({
      ...this.getPreferences(),
      ...patch,
    });
    this.#setSetting(NOTIFICATION_PREFS_SETTING_KEY, JSON.stringify(merged));
    return merged;
  }

  registerPushToken(input: RegisterPushTokenInput): PushDeviceToken {
    const now = nowIso();
    const existing = this.#db
      .prepare("SELECT * FROM push_device_tokens WHERE expo_push_token = ?")
      .get(input.expoPushToken) as unknown as PushTokenRow | undefined;

    if (existing) {
      this.#db
        .prepare(
          `UPDATE push_device_tokens
           SET platform = ?, device_name = ?, enabled = 1, updated_at = ?
           WHERE id = ?`,
        )
        .run(input.platform, input.deviceName ?? existing.device_name, now, existing.id);
      const updated = this.#db
        .prepare("SELECT * FROM push_device_tokens WHERE id = ?")
        .get(existing.id) as unknown as PushTokenRow;
      return mapPushTokenRow(updated);
    }

    const id = randomUUID();
    this.#db
      .prepare(
        `INSERT INTO push_device_tokens (
           id, expo_push_token, platform, device_name, enabled, last_sent_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 1, NULL, ?, ?)`,
      )
      .run(id, input.expoPushToken, input.platform, input.deviceName ?? "", now, now);
    const created = this.#db
      .prepare("SELECT * FROM push_device_tokens WHERE id = ?")
      .get(id) as unknown as PushTokenRow;
    return mapPushTokenRow(created);
  }

  unregisterPushToken(expoPushToken: string): boolean {
    return (
      Number(
        this.#db.prepare("DELETE FROM push_device_tokens WHERE expo_push_token = ?").run(expoPushToken)
          .changes ?? 0,
      ) > 0
    );
  }

  listPushTokens(enabledOnly = true): PushDeviceToken[] {
    const rows = (enabledOnly
      ? this.#db.prepare("SELECT * FROM push_device_tokens WHERE enabled = 1 ORDER BY updated_at DESC").all()
      : this.#db
          .prepare("SELECT * FROM push_device_tokens ORDER BY updated_at DESC")
          .all()) as unknown as PushTokenRow[];
    return rows.map(mapPushTokenRow);
  }

  markPushTokenSent(tokenIds: readonly string[]): void {
    if (tokenIds.length === 0) return;
    const now = nowIso();
    const stmt = this.#db.prepare("UPDATE push_device_tokens SET last_sent_at = ? WHERE id = ?");
    for (const id of tokenIds) {
      stmt.run(now, id);
    }
  }
}
