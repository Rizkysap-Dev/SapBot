import type { PushDevicePlatform } from "@sapbot/contracts";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import type { SapBotMobileClient } from "../client";
import { deleteStorageItem, readStorageItem, writeStorageItem } from "../storage";

const STORED_PUSH_TOKEN_KEY = "sapbot.expo_push_token.v1";

export interface PushRegistrationOutcome {
  ok: boolean;
  token?: string;
  platform?: PushDevicePlatform;
  reason?: string;
}

export interface PushNotificationTapPayload {
  agentId?: string;
  threadId?: string;
  channelId?: string;
  notificationId?: string;
}

let handlerConfigured = false;

export function ensureNotificationHandlerConfigured(): void {
  if (handlerConfigured || Platform.OS === "web") return;
  handlerConfigured = true;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      }),
    });
  } catch {
    // Ignore on platforms where native notification module is unavailable
  }
}

export function resolveMobilePushPlatform(): PushDevicePlatform {
  if (Platform.OS === "ios") return "ios";
  if (Platform.OS === "android") return "android";
  return "web";
}

export async function registerMobileExpoPushToken(
  client: SapBotMobileClient,
  options?: { requestPermissions?: boolean },
): Promise<PushRegistrationOutcome> {
  if (Platform.OS === "web") {
    return { ok: false, reason: "Push notifications require iOS or Android native app." };
  }

  ensureNotificationHandlerConfigured();

  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("sapbot-alerts", {
        name: "SapBot Alerts & Approvals",
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 220, 120, 220],
        lightColor: "#2CE58B",
      });
    }

    const perm = await Notifications.getPermissionsAsync();
    let finalStatus = perm.status;
    if (finalStatus !== "granted" && options?.requestPermissions !== false) {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== "granted") {
      return { ok: false, reason: "Notification permission not granted." };
    }

    const projectId =
      (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
      (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId;

    const tokenData = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    const expoPushToken = tokenData.data?.trim();
    if (!expoPushToken) {
      return { ok: false, reason: "Device did not return an Expo push token." };
    }

    const platform = resolveMobilePushPlatform();
    const deviceName = Constants.deviceName?.trim() || `SapBot ${platform.toUpperCase()}`;
    await client.registerPushToken({
      expoPushToken,
      platform,
      deviceName,
    });
    await writeStorageItem(STORED_PUSH_TOKEN_KEY, expoPushToken);
    return { ok: true, token: expoPushToken, platform };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "Failed to register Expo push token.",
    };
  }
}

export async function unregisterMobileExpoPushToken(client: SapBotMobileClient): Promise<boolean> {
  const saved = await readStorageItem(STORED_PUSH_TOKEN_KEY);
  if (!saved) return false;
  try {
    await client.unregisterPushToken(saved);
  } catch {
    // Ignore network errors while unpairing
  }
  await deleteStorageItem(STORED_PUSH_TOKEN_KEY);
  return true;
}

export async function getStoredExpoPushToken(): Promise<string | null> {
  return readStorageItem(STORED_PUSH_TOKEN_KEY);
}

export function subscribePushNotificationTaps(
  onTap: (payload: PushNotificationTapPayload) => void,
): () => void {
  if (Platform.OS === "web") return () => {};
  try {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, unknown> | undefined;
      if (!data) return;
      onTap({
        agentId: typeof data.agentId === "string" ? data.agentId : undefined,
        threadId: typeof data.threadId === "string" ? data.threadId : undefined,
        channelId: typeof data.channelId === "string" ? data.channelId : undefined,
        notificationId: typeof data.notificationId === "string" ? data.notificationId : undefined,
      });
    });
    return () => {
      sub.remove();
    };
  } catch {
    return () => {};
  }
}
