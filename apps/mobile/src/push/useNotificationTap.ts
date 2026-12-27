import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useAppPinLock } from "../components/AppPinLockGate";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";
import { getPairedHostKey } from "../pairing";
import { type PushNotificationTapPayload, subscribePushNotificationTaps } from "./expoPush";
import { notificationRoute, notificationSource, readTappedNotification } from "./notificationRouting";

export function useNotificationTap() {
  const { locked } = useAppPinLock();
  const { booting, client, host, hosts, switchHost, refreshUnreadNotifications } = useHost();
  const { t } = useI18n();
  const [tap, setTap] = useState<PushNotificationTapPayload | null>(null);
  const [switching, setSwitching] = useState(false);
  const opening = useRef<{ tap: PushNotificationTapPayload; hostKey: string } | null>(null);
  const ready = !booting && !locked && !switching;
  const target = ready && tap ? notificationSource(tap, hosts, host) : null;
  const needsSwitch = target && host && getPairedHostKey(target) !== getPairedHostKey(host);

  useEffect(() => subscribePushNotificationTaps(setTap), []);

  useEffect(() => {
    if (!tap || !ready) return;
    if (opening.current?.tap === tap && (!host || opening.current.hostKey !== getPairedHostKey(host))) {
      setTap(null);
      return;
    }
    if (needsSwitch) return;
    let cancelled = false;
    const unavailable = () => {
      if (cancelled) return;
      setTap(null);
      Alert.alert(
        t("Notification unavailable", "Notifikasi tidak tersedia"),
        t("Check the paired host and its inbox.", "Periksa host yang dipasangkan dan kotak masuknya."),
      );
    };
    if (!target || !client || !host) {
      unavailable();
      return;
    }
    opening.current = { tap, hostKey: getPairedHostKey(host) };
    void readTappedNotification(client, host, tap, () => !cancelled)
      .then((item) => {
        if (cancelled) return;
        if (!item) return unavailable();
        setTap(null);
        void refreshUnreadNotifications();
        const route = notificationRoute(host, item);
        if (route) router.replace(route);
        else Alert.alert(item.title, item.body);
      })
      .catch(unavailable);
    return () => {
      cancelled = true;
    };
  }, [client, host, tap, target, needsSwitch, ready, refreshUnreadNotifications, t]);

  if (!tap || !target || !needsSwitch) return null;
  return {
    name: target.name,
    cancel: () => setTap(null),
    confirm: async () => {
      setSwitching(true);
      try {
        const switched = await switchHost(getPairedHostKey(target));
        if (!switched) setTap((current) => (current === tap ? null : current));
      } catch {
        setTap((current) => (current === tap ? null : current));
        Alert.alert(t("Could not switch hosts.", "Gagal beralih host."));
      } finally {
        setSwitching(false);
      }
    },
  };
}
