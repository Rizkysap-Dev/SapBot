import type { NotificationInboxItem } from "@sapbot/contracts";
import type { SapBotMobileClient } from "../client";
import { getPairedHostKey, getPairedHostStorageKey, type PairedHostConfig } from "../pairing";
import type { PushNotificationTapPayload } from "./expoPush";

// Never include the raw pairing URL or session token in a navigation parameter.
export function notificationHostKey(host: PairedHostConfig) {
  return getPairedHostStorageKey(getPairedHostKey(host));
}

export function notificationRoute(host: PairedHostConfig, item: NotificationInboxItem) {
  const notificationHost = notificationHostKey(host);
  if (item.channelId) {
    return {
      pathname: "/agents" as const,
      params: { tab: "channels", channelId: item.channelId, notificationHost },
    };
  }
  if (item.agentId) {
    return {
      pathname: "/chat/[agentId]" as const,
      params: {
        agentId: item.agentId,
        notificationHost,
        ...(item.threadId ? { threadId: item.threadId } : {}),
      },
    };
  }
  return null;
}

export function notificationSource(
  tap: PushNotificationTapPayload,
  hosts: PairedHostConfig[],
  active: PairedHostConfig | null,
) {
  if (!tap.environmentId) return active;
  const matches = hosts.filter((host) => host.environmentId === tap.environmentId);
  if (!matches.length && active && !active.environmentId) return active;
  return matches.length === 1 ? matches[0] : null;
}

export async function readTappedNotification(
  client: Pick<SapBotMobileClient, "listNotifications" | "markNotificationRead">,
  host: PairedHostConfig,
  tap: PushNotificationTapPayload,
  isCurrent: () => boolean,
) {
  if (tap.environmentId && host.environmentId && host.environmentId !== tap.environmentId) return null;
  if (!tap.environmentId || !host.environmentId) {
    // Legacy notifications and pairings lack an environment ID. Check the active inbox
    // before sending any identifier, without querying other paired hosts.
    const inbox = await client.listNotifications({ limit: 200 });
    if (!inbox.items.some((item) => item.id === tap.notificationId)) return null;
  }
  if (!isCurrent()) return null;
  // Use the authenticated host's record as the source of the destination.
  const item = await client.markNotificationRead(tap.notificationId);
  return isCurrent() && item?.id === tap.notificationId ? item : null;
}
