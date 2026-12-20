import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  CreateEventTriggerInput,
  EventTrigger,
  EventTriggerActionType,
  HeartbeatEvent,
  HeartbeatEventStatus,
  HeartbeatEventType,
  UpdateEventTriggerInput,
  WatchdogAlert,
  WatchdogAlertKind,
  WatchdogAlertSeverity,
} from "@sapbot/contracts";
import { nowIso } from "./row-mappers.js";

interface EventTriggerRow {
  id: string;
  name: string;
  event_type: HeartbeatEventType;
  filter_pattern: string;
  action_type: EventTriggerActionType;
  target_id: string;
  prompt_template: string;
  cooldown_seconds: number;
  enabled: number;
  last_triggered_at: string | null;
  trigger_count: number;
  created_at: string;
  updated_at: string;
}

interface HeartbeatEventRow {
  id: string;
  trigger_id: string | null;
  event_type: HeartbeatEventType;
  source_id: string;
  summary: string;
  payload_json: string;
  target_id: string | null;
  status: HeartbeatEventStatus;
  error: string | null;
  created_at: string;
}

interface WatchdogAlertRow {
  id: string;
  kind: WatchdogAlertKind;
  severity: WatchdogAlertSeverity;
  entity_id: string;
  agent_id: string | null;
  title: string;
  detail: string;
  resolved_at: string | null;
  created_at: string;
}

function mapTriggerRow(row: EventTriggerRow): EventTrigger {
  return {
    id: row.id,
    name: row.name,
    eventType: row.event_type,
    filterPattern: row.filter_pattern ?? "",
    actionType: row.action_type,
    targetId: row.target_id,
    promptTemplate: row.prompt_template ?? "",
    cooldownSeconds: Number(row.cooldown_seconds ?? 60),
    enabled: row.enabled === 1,
    lastTriggeredAt: row.last_triggered_at ?? null,
    triggerCount: Number(row.trigger_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEventRow(row: HeartbeatEventRow): HeartbeatEvent {
  return {
    id: row.id,
    triggerId: row.trigger_id ?? null,
    eventType: row.event_type,
    sourceId: row.source_id,
    summary: row.summary,
    payloadJson: row.payload_json ?? "{}",
    targetId: row.target_id ?? null,
    status: row.status,
    error: row.error ?? null,
    createdAt: row.created_at,
  };
}

function mapAlertRow(row: WatchdogAlertRow): WatchdogAlert {
  return {
    id: row.id,
    kind: row.kind,
    severity: row.severity,
    entityId: row.entity_id,
    agentId: row.agent_id ?? null,
    title: row.title,
    detail: row.detail,
    resolvedAt: row.resolved_at ?? null,
    createdAt: row.created_at,
  };
}

/**
 * SQLite persistence for Wave 16B Event-Driven Heartbeats (`event_triggers`, `heartbeat_events`)
 * and Anti-Stall Watchdog alerts (`watchdog_alerts`).
 */
export class HeartbeatStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  // ---- Event Triggers ----

  listEventTriggers(eventType?: HeartbeatEventType): EventTrigger[] {
    const rows = eventType
      ? (this.#db
          .prepare("SELECT * FROM event_triggers WHERE event_type = ? ORDER BY updated_at DESC")
          .all(eventType) as unknown as EventTriggerRow[])
      : (this.#db
          .prepare("SELECT * FROM event_triggers ORDER BY updated_at DESC")
          .all() as unknown as EventTriggerRow[]);
    return rows.map(mapTriggerRow);
  }

  getEventTrigger(id: string): EventTrigger | null {
    const row = this.#db.prepare("SELECT * FROM event_triggers WHERE id = ?").get(id) as
      | EventTriggerRow
      | undefined;
    return row ? mapTriggerRow(row) : null;
  }

  createEventTrigger(input: CreateEventTriggerInput): EventTrigger {
    const id = randomUUID();
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO event_triggers (
          id, name, event_type, filter_pattern, action_type, target_id,
          prompt_template, cooldown_seconds, enabled, last_triggered_at, trigger_count,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)`,
      )
      .run(
        id,
        input.name.trim(),
        input.eventType,
        input.filterPattern ?? "",
        input.actionType ?? "wake_agent",
        input.targetId.trim(),
        input.promptTemplate ?? "",
        Math.max(0, Math.min(86_400, Math.round(input.cooldownSeconds ?? 60))),
        input.enabled === false ? 0 : 1,
        now,
        now,
      );
    const created = this.getEventTrigger(id);
    if (!created) throw new Error("Failed to create event trigger.");
    return created;
  }

  updateEventTrigger(input: UpdateEventTriggerInput): EventTrigger | null {
    const existing = this.getEventTrigger(input.id);
    if (!existing) return null;
    const now = nowIso();
    this.#db
      .prepare(
        `UPDATE event_triggers SET
          name = ?,
          event_type = ?,
          filter_pattern = ?,
          action_type = ?,
          target_id = ?,
          prompt_template = ?,
          cooldown_seconds = ?,
          enabled = ?,
          updated_at = ?
        WHERE id = ?`,
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        input.eventType ?? existing.eventType,
        input.filterPattern !== undefined ? input.filterPattern : existing.filterPattern,
        input.actionType ?? existing.actionType,
        input.targetId !== undefined ? input.targetId.trim() : existing.targetId,
        input.promptTemplate !== undefined ? input.promptTemplate : existing.promptTemplate,
        input.cooldownSeconds !== undefined
          ? Math.max(0, Math.min(86_400, Math.round(input.cooldownSeconds)))
          : existing.cooldownSeconds,
        input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        now,
        input.id,
      );
    return this.getEventTrigger(input.id);
  }

  markEventTriggerFired(id: string, atIso = nowIso()): EventTrigger | null {
    this.#db
      .prepare(
        `UPDATE event_triggers
         SET last_triggered_at = ?, trigger_count = trigger_count + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(atIso, atIso, id);
    return this.getEventTrigger(id);
  }

  deleteEventTrigger(id: string): boolean {
    return this.#db.prepare("DELETE FROM event_triggers WHERE id = ?").run(id).changes > 0;
  }

  // ---- Heartbeat Events ----

  recordHeartbeatEvent(input: {
    triggerId?: string | null;
    eventType: HeartbeatEventType;
    sourceId: string;
    summary: string;
    payload?: Record<string, unknown>;
    targetId?: string | null;
    status: HeartbeatEventStatus;
    error?: string | null;
    createdAt?: string;
  }): HeartbeatEvent {
    const id = randomUUID();
    const createdAt = input.createdAt ?? nowIso();
    const payloadJson = JSON.stringify(input.payload ?? {});
    this.#db
      .prepare(
        `INSERT INTO heartbeat_events (
          id, trigger_id, event_type, source_id, summary, payload_json,
          target_id, status, error, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.triggerId ?? null,
        input.eventType,
        input.sourceId,
        input.summary.slice(0, 1000),
        payloadJson,
        input.targetId ?? null,
        input.status,
        input.error ? input.error.slice(0, 1000) : null,
        createdAt,
      );
    const row = this.#db.prepare("SELECT * FROM heartbeat_events WHERE id = ?").get(id) as
      | HeartbeatEventRow
      | undefined;
    if (!row) throw new Error("Failed to record heartbeat event.");
    return mapEventRow(row);
  }

  listHeartbeatEvents(limit = 100, eventType?: HeartbeatEventType): HeartbeatEvent[] {
    const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
    const rows = eventType
      ? (this.#db
          .prepare("SELECT * FROM heartbeat_events WHERE event_type = ? ORDER BY created_at DESC LIMIT ?")
          .all(eventType, safeLimit) as unknown as HeartbeatEventRow[])
      : (this.#db
          .prepare("SELECT * FROM heartbeat_events ORDER BY created_at DESC LIMIT ?")
          .all(safeLimit) as unknown as HeartbeatEventRow[]);
    return rows.map(mapEventRow);
  }

  // ---- Watchdog Alerts ----

  hasUnresolvedWatchdogAlert(kind: WatchdogAlertKind, entityId: string): boolean {
    const row = this.#db
      .prepare(
        "SELECT 1 FROM watchdog_alerts WHERE kind = ? AND entity_id = ? AND resolved_at IS NULL LIMIT 1",
      )
      .get(kind, entityId);
    return Boolean(row);
  }

  recordWatchdogAlert(input: {
    kind: WatchdogAlertKind;
    severity: WatchdogAlertSeverity;
    entityId: string;
    agentId?: string | null;
    title: string;
    detail: string;
    createdAt?: string;
  }): WatchdogAlert {
    const id = randomUUID();
    const createdAt = input.createdAt ?? nowIso();
    this.#db
      .prepare(
        `INSERT INTO watchdog_alerts (
          id, kind, severity, entity_id, agent_id, title, detail, resolved_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        id,
        input.kind,
        input.severity,
        input.entityId,
        input.agentId ?? null,
        input.title.slice(0, 240),
        input.detail.slice(0, 2000),
        createdAt,
      );
    const row = this.#db.prepare("SELECT * FROM watchdog_alerts WHERE id = ?").get(id) as
      | WatchdogAlertRow
      | undefined;
    if (!row) throw new Error("Failed to record watchdog alert.");
    return mapAlertRow(row);
  }

  resolveWatchdogAlertsForEntity(kind: WatchdogAlertKind, entityId: string, atIso = nowIso()): number {
    const res = this.#db
      .prepare(
        "UPDATE watchdog_alerts SET resolved_at = ? WHERE kind = ? AND entity_id = ? AND resolved_at IS NULL",
      )
      .run(atIso, kind, entityId);
    return Number(res.changes ?? 0);
  }

  listWatchdogAlerts(options?: { includeResolved?: boolean; limit?: number }): WatchdogAlert[] {
    const safeLimit = Math.max(1, Math.min(500, Math.round(options?.limit ?? 100)));
    const rows = options?.includeResolved
      ? (this.#db
          .prepare("SELECT * FROM watchdog_alerts ORDER BY created_at DESC LIMIT ?")
          .all(safeLimit) as unknown as WatchdogAlertRow[])
      : (this.#db
          .prepare("SELECT * FROM watchdog_alerts WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT ?")
          .all(safeLimit) as unknown as WatchdogAlertRow[]);
    return rows.map(mapAlertRow);
  }
}
