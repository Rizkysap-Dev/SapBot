import type {
  InteractionRequest,
  NotificationInboxItem,
  NotificationPreferences,
  WsServerEvent,
} from "@sapbot/contracts";
import type { MessagingBridgeManager } from "../bridges/messaging-bridge-manager.js";
import type { SapBotDatabase } from "../storage/database.js";
import type { CreateNotificationInput } from "../storage/notification-store.js";

const EXPO_PUSH_ENDPOINT = "https://exp.host/--/api/v2/push/send";

/**
 * Validates whether `timeZone` is a supported IANA timezone identifier in Node's Intl runtime.
 */
export function isValidIanaTimeZone(timeZone: string | null | undefined): timeZone is string {
  const clean = timeZone?.trim();
  if (!clean) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: clean });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the effective IANA timezone for Do-Not-Disturb checks across all users:
 * 1. Explicit `prefs.dndTimezone` override (if set & valid)
 * 2. Host/user `ServerSettings.timezone` (e.g. "America/New_York", "Europe/London", "Asia/Jakarta")
 * 3. Process local timezone as final fallback
 */
export function resolveEffectiveDndTimeZone(
  prefs: { dndTimezone?: string },
  fallbackTimeZone?: string | null,
): string {
  if (isValidIanaTimeZone(prefs.dndTimezone)) {
    return prefs.dndTimezone.trim();
  }
  if (isValidIanaTimeZone(fallbackTimeZone)) {
    return fallbackTimeZone.trim();
  }
  try {
    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidIanaTimeZone(localTz)) return localTz;
  } catch {
    // Fall through
  }
  return "UTC";
}

export function getHourInTimeZone(now: Date, timeZone?: string | null): number {
  if (isValidIanaTimeZone(timeZone)) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone.trim(),
        hour: "2-digit",
        hour12: false,
      }).formatToParts(now);
      const rawHour = Number(parts.find((p) => p.type === "hour")?.value);
      if (Number.isFinite(rawHour)) {
        return ((rawHour % 24) + 24) % 24;
      }
    } catch {
      // Fallback to local process hour below
    }
  }
  return now.getHours();
}

/**
 * Checks whether `now` falls inside the user's configured Do-Not-Disturb window
 * in the resolved user/server IANA timezone (handling overnight ranges like 22:00 → 07:00 accurately).
 */
export function isWithinDndWindow(
  prefs: Pick<NotificationPreferences, "dndEnabled" | "dndStartHour" | "dndEndHour"> & {
    dndTimezone?: string;
  },
  now: Date = new Date(),
  fallbackTimeZone?: string | null,
): boolean {
  if (!prefs.dndEnabled) return false;
  const effectiveTz =
    isValidIanaTimeZone(prefs.dndTimezone) || isValidIanaTimeZone(fallbackTimeZone)
      ? resolveEffectiveDndTimeZone(prefs, fallbackTimeZone)
      : undefined;
  const hour = effectiveTz ? getHourInTimeZone(now, effectiveTz) : now.getHours();
  const start = prefs.dndStartHour;
  const end = prefs.dndEndHour;
  if (start === end) return false;
  if (start < end) {
    return hour >= start && hour < end;
  }
  // Overnight wrap (e.g. 22 -> 7)
  return hour >= start || hour < end;
}

export interface ExpoPushPayload {
  title: string;
  body: string;
  data?: Record<string, unknown>;
  priority?: "default" | "normal" | "high";
}

export async function sendExpoPushNotifications(
  tokens: readonly string[],
  payload: ExpoPushPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<{ sentCount: number; failedCount: number }> {
  const validTokens = tokens.filter((t) => /^(?:ExponentPushToken|ExpoPushToken)\[.+\]$/.test(t.trim()));
  if (validTokens.length === 0) return { sentCount: 0, failedCount: 0 };

  const messages = validTokens.map((to) => ({
    to,
    sound: "default",
    title: payload.title.slice(0, 120),
    body: payload.body.slice(0, 300),
    priority: payload.priority ?? "high",
    data: payload.data ?? {},
  }));

  try {
    const res = await fetchImpl(EXPO_PUSH_ENDPOINT, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return { sentCount: 0, failedCount: validTokens.length };
    }
    return { sentCount: validTokens.length, failedCount: 0 };
  } catch {
    return { sentCount: 0, failedCount: validTokens.length };
  }
}

export interface NotificationServiceDeps {
  db: SapBotDatabase;
  bridgeManager: MessagingBridgeManager;
  emit: (event: WsServerEvent) => void;
  listPendingInteractions: () => InteractionRequest[];
  fetchImpl?: typeof fetch;
}

/**
 * Unified Notification Center + Expo Push + Unanswered Approval Escalation engine.
 */
export class NotificationService {
  readonly #deps: NotificationServiceDeps;

  constructor(deps: NotificationServiceDeps) {
    this.#deps = deps;
  }

  async notify(
    input: CreateNotificationInput,
    options?: { now?: Date; skipPush?: boolean },
  ): Promise<{ item: NotificationInboxItem; pushSent: number; silencedByDnd: boolean }> {
    const item = this.#deps.db.notifications.createNotification(input);
    this.#deps.emit({ type: "notification.created", notification: item });

    const prefs = this.#deps.db.notifications.getPreferences();
    const serverTimeZone = this.#deps.db.getServerSettings().timezone;
    const now = options?.now ?? new Date();
    const inDnd = isWithinDndWindow(prefs, now, serverTimeZone);
    const silencedByDnd = inDnd && item.severity !== "critical";

    if (options?.skipPush || !prefs.pushEnabled || silencedByDnd) {
      return { item, pushSent: 0, silencedByDnd };
    }

    const devices = this.#deps.db.notifications.listPushTokens(true);
    if (devices.length === 0) {
      return { item, pushSent: 0, silencedByDnd: false };
    }

    const pushRes = await sendExpoPushNotifications(
      devices.map((d) => d.expoPushToken),
      {
        title: item.title,
        body: item.body,
        priority: item.severity === "critical" || item.category === "approval" ? "high" : "default",
        data: {
          environmentId: this.#deps.db.getOrCreateEnvironmentId(),
          notificationId: item.id,
          category: item.category,
          agentId: item.agentId,
          threadId: item.threadId,
          channelId: item.channelId,
          interactionId: item.interactionId,
        },
      },
      this.#deps.fetchImpl,
    );

    if (pushRes.sentCount > 0) {
      this.#deps.db.notifications.markPushTokenSent(devices.map((d) => d.id));
    }

    return { item, pushSent: pushRes.sentCount, silencedByDnd: false };
  }

  /**
   * Escalates unanswered pending approvals older than `escalateApprovalMinutes` to
   * the configured Telegram/WhatsApp/Discord/Slack escalation bridge.
   */
  async checkPendingApprovalEscalations(now: Date = new Date()): Promise<{ escalatedCount: number }> {
    const prefs = this.#deps.db.notifications.getPreferences();
    if (prefs.escalateApprovalMinutes <= 0) {
      return { escalatedCount: 0 };
    }
    const serverTimeZone = this.#deps.db.getServerSettings().timezone;
    if (isWithinDndWindow(prefs, now, serverTimeZone)) {
      return { escalatedCount: 0 };
    }

    const bridges = this.#deps.db.listMessagingBridgesWithTokens().filter((b) => b.bridge.enabled);
    if (bridges.length === 0) {
      return { escalatedCount: 0 };
    }

    const targetBridge =
      (prefs.escalateBridgeId ? bridges.find((b) => b.bridge.id === prefs.escalateBridgeId) : null) ??
      bridges.find((b) => b.bridge.platform === "telegram" || b.bridge.platform === "whatsapp") ??
      bridges[0];
    if (!targetBridge) {
      return { escalatedCount: 0 };
    }

    const thresholdMs = prefs.escalateApprovalMinutes * 60_000;
    const pending = this.#deps.listPendingInteractions();
    let escalatedCount = 0;

    for (const req of pending) {
      if (req.status !== "pending") continue;
      const createdMs = Date.parse(req.createdAt);
      if (!Number.isFinite(createdMs) || now.getTime() - createdMs < thresholdMs) {
        continue;
      }

      let inboxItem = this.#deps.db.notifications.findByInteractionId(req.id);
      if (inboxItem?.escalatedAt) {
        continue;
      }
      const summary =
        req.kind === "permission"
          ? `Tool: ${req.toolName}\n${req.actionSummary}`
          : req.kind === "acknowledge_request"
            ? req.summary
            : req.kind === "request_api_key"
              ? `${req.keyName}: ${req.description}`
              : req.title || "Agent is waiting for your confirmation.";

      if (!inboxItem) {
        inboxItem = this.#deps.db.notifications.createNotification({
          category: "approval",
          severity: "warning",
          title: `Approval Needed (${req.kind})`,
          body: summary,
          agentId: req.agentId,
          threadId: req.threadId,
          channelId: req.channelId ?? null,
          interactionId: req.id,
        });
      }

      const sent = await this.#deps.bridgeManager.sendInteractivePrompt(
        targetBridge.bridge,
        targetBridge.botToken,
        targetBridge.bridge.allowedChatId ?? undefined,
        {
          interactionId: req.id,
          title: `Eskalasi Persetujuan SapBot (${prefs.escalateApprovalMinutes}m belum dijawab)`,
          summary,
        },
      );
      if (sent.ok) {
        this.#deps.db.notifications.markEscalated(inboxItem.id);
        escalatedCount += 1;
      }
    }

    return { escalatedCount };
  }
}
