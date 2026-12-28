import { buildTimezoneSelectOptions, type NotificationInboxSummary } from "@sapbot/contracts";
import { router } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";
import { notificationHostKey, notificationRoute } from "../push/notificationRouting";
import { useHorizonPalette } from "../theme";
import { KeyboardSheetModal } from "./KeyboardSheetModal";
import { MobileIcon } from "./MobileIcons";
import { MotionPressable } from "./MobileMotion";

export interface MobileInboxModalProps {
  visible: boolean;
  onClose: () => void;
}

export function MobileInboxModal(props: MobileInboxModalProps) {
  const { host } = useHost();
  if (!props.visible || !host) return null;
  return <InboxContent key={notificationHostKey(host)} {...props} />;
}

function InboxContent({ visible, onClose }: MobileInboxModalProps) {
  const palette = useHorizonPalette();
  const { t } = useI18n();
  const {
    client,
    host,
    pushRegistration,
    registerPushNotifications,
    refreshUnreadNotifications,
    outboxError,
    outboxItems,
    flushOutbox,
    removeOutboxItem,
  } = useHost();

  const [summary, setSummary] = useState<NotificationInboxSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [retryConfirmedFor, setRetryConfirmedFor] = useState<string | null>(null);
  const [quietHoursOpen, setQuietHoursOpen] = useState(false);
  const [startHour, setStartHour] = useState("22");
  const [endHour, setEndHour] = useState("7");
  const [dndTimezone, setDndTimezone] = useState("");
  const [tzPickerOpen, setTzPickerOpen] = useState(false);
  const [escalateMins, setEscalateMins] = useState("5");

  const timezoneOptions = useMemo(
    () =>
      buildTimezoneSelectOptions({
        currentValue: dndTimezone,
        specialOption: {
          value: "",
          label: t("Follow Server Timezone", "Ikuti Zona Waktu Server"),
        },
        deviceTimezoneLabel: (tz, offset) => t(`Device · ${tz} (${offset})`, `Perangkat · ${tz} (${offset})`),
      }),
    [dndTimezone, t],
  );

  const filteredTimezoneOptions = useMemo(() => {
    const q = dndTimezone.trim().toLowerCase();
    if (!q) return timezoneOptions.slice(0, 60);
    return timezoneOptions
      .filter((opt) => opt.value.toLowerCase().includes(q) || opt.label.toLowerCase().includes(q))
      .slice(0, 60);
  }, [dndTimezone, timezoneOptions]);

  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const loadSeqRef = useRef(0);
  const busySessionRef = useRef<number | null>(null);
  const removingOutboxIdsRef = useRef(new Set<string>());
  const tappedNotifRef = useRef(false);
  const quietHoursDirtyRef = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;
  const refreshUnreadRef = useRef(refreshUnreadNotifications);
  refreshUnreadRef.current = refreshUnreadNotifications;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      loadSeqRef.current += 1;
      busySessionRef.current = null;
      removingOutboxIdsRef.current.clear();
      tappedNotifRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    sessionRef.current += 1;
    loadSeqRef.current += 1;
    busySessionRef.current = null;
    removingOutboxIdsRef.current.clear();
    tappedNotifRef.current = false;
    quietHoursDirtyRef.current = false;
    setSummary(null);
    setLoading(false);
    setBusy(false);
    setStatusNote(null);
    setRetryConfirmedFor(null);
    setQuietHoursOpen(false);
  }, [client]);

  const batch = JSON.stringify(outboxItems.map((item) => [item.hostKey, item.id]));
  const confirming = retryConfirmedFor === batch;

  const load = useCallback(
    async (options?: { forceSyncQuietHours?: boolean }): Promise<boolean> => {
      if (!client) return false;
      const session = sessionRef.current;
      const seq = ++loadSeqRef.current;
      const isCurrentLoad = () =>
        mountedRef.current && sessionRef.current === session && loadSeqRef.current === seq;
      const activeClient = client;
      setLoading(true);
      try {
        const res = await activeClient.listNotifications({ limit: 30 });
        if (!isCurrentLoad()) return false;
        setSummary(res);
        if (options?.forceSyncQuietHours || !quietHoursDirtyRef.current) {
          setStartHour(String(res.preferences.dndStartHour));
          setEndHour(String(res.preferences.dndEndHour));
          setDndTimezone(res.preferences.dndTimezone ?? "");
          setEscalateMins(String(res.preferences.escalateApprovalMinutes));
          if (options?.forceSyncQuietHours) quietHoursDirtyRef.current = false;
        }
        await refreshUnreadRef.current().catch(() => {});
        return isCurrentLoad();
      } catch (err) {
        if (!isCurrentLoad()) return false;
        setStatusNote(
          err instanceof Error ? err.message : tRef.current("Failed to load inbox.", "Gagal memuat inbox."),
        );
        return false;
      } finally {
        if (isCurrentLoad()) setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    setRetryConfirmedFor(null);
    if (visible) {
      setStatusNote(null);
      void load();
    }
  }, [visible, load]);

  const retryOutbox = async () => {
    const session = sessionRef.current;
    if (busy || busySessionRef.current === session) return;
    if (!confirming) {
      setRetryConfirmedFor(batch);
      return;
    }
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    busySessionRef.current = session;
    setRetryConfirmedFor(null);
    setBusy(true);
    try {
      const { remaining } = await flushOutbox({ confirmedIds: outboxItems.map((item) => item.id) });
      if (!isCurrentSession()) return;
      setStatusNote(
        remaining.length
          ? tRef.current("Some messages are still queued.", "Sebagian pesan masih dalam antrean.")
          : null,
      );
    } catch {
      // The provider reports both automatic and manual retry failures in the outbox.
      if (isCurrentSession()) setStatusNote(null);
    } finally {
      if (busySessionRef.current === session) busySessionRef.current = null;
      if (isCurrentSession()) setBusy(false);
    }
  };

  const handleEnablePush = async () => {
    const session = sessionRef.current;
    if (busy || busySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    busySessionRef.current = session;
    setBusy(true);
    setStatusNote(null);
    try {
      const res = await registerPushNotifications(true);
      if (!isCurrentSession()) return;
      if (res.ok) {
        setStatusNote(tRef.current("Expo push notifications enabled!", "Notifikasi push Expo aktif!"));
      } else {
        setStatusNote(
          res.reason || tRef.current("Could not register push token.", "Gagal mendaftarkan token push."),
        );
      }
    } catch (err) {
      if (!isCurrentSession()) return;
      setStatusNote(
        err instanceof Error
          ? err.message
          : tRef.current("Could not register push token.", "Gagal mendaftarkan token push."),
      );
    } finally {
      if (busySessionRef.current === session) busySessionRef.current = null;
      if (isCurrentSession()) setBusy(false);
    }
  };

  const handleToggleDnd = async () => {
    const session = sessionRef.current;
    if (!client || !summary || busy || busySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    const nextDnd = !summary.preferences.dndEnabled;
    busySessionRef.current = session;
    setBusy(true);
    setStatusNote(null);
    try {
      await activeClient.updateNotificationPreferences({ dndEnabled: nextDnd });
      if (!isCurrentSession()) return;
      await load();
    } catch (err) {
      if (!isCurrentSession()) return;
      setStatusNote(
        err instanceof Error
          ? err.message
          : tRef.current("Failed to update Do Not Disturb.", "Gagal mengubah Jangan Ganggu."),
      );
    } finally {
      if (busySessionRef.current === session) busySessionRef.current = null;
      if (isCurrentSession()) setBusy(false);
    }
  };

  const handleSaveQuietHours = async () => {
    const session = sessionRef.current;
    if (!client || busy || busySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    const parseIntClamped = (raw: string, max: number) => {
      const n = Number(raw);
      return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.trunc(n))) : 0;
    };
    busySessionRef.current = session;
    setBusy(true);
    setStatusNote(null);
    try {
      await activeClient.updateNotificationPreferences({
        dndEnabled: true,
        dndStartHour: parseIntClamped(startHour, 23),
        dndEndHour: parseIntClamped(endHour, 23),
        dndTimezone: dndTimezone.trim(),
        escalateApprovalMinutes: parseIntClamped(escalateMins, 1440),
      });
      if (!isCurrentSession()) return;
      quietHoursDirtyRef.current = false;
      setQuietHoursOpen(false);
      const loaded = await load({ forceSyncQuietHours: true });
      if (!isCurrentSession()) return;
      if (loaded) {
        setStatusNote(tRef.current("Quiet hours saved.", "Jam tenang disimpan."));
      }
    } catch (err) {
      if (!isCurrentSession()) return;
      setStatusNote(
        err instanceof Error
          ? err.message
          : tRef.current("Failed to save quiet hours.", "Gagal menyimpan jam tenang."),
      );
    } finally {
      if (busySessionRef.current === session) busySessionRef.current = null;
      if (isCurrentSession()) setBusy(false);
    }
  };

  const handleMarkAllRead = async () => {
    const session = sessionRef.current;
    if (!client || busy || busySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    busySessionRef.current = session;
    setBusy(true);
    setStatusNote(null);
    try {
      await activeClient.markAllNotificationsRead();
      if (!isCurrentSession()) return;
      await load();
    } catch (err) {
      if (!isCurrentSession()) return;
      setStatusNote(
        err instanceof Error
          ? err.message
          : tRef.current("Failed to mark notifications read.", "Gagal menandai notifikasi terbaca."),
      );
    } finally {
      if (busySessionRef.current === session) busySessionRef.current = null;
      if (isCurrentSession()) setBusy(false);
    }
  };

  const handleRemoveOutboxItem = async (itemId: string) => {
    const session = sessionRef.current;
    if (busy || busySessionRef.current === session || removingOutboxIdsRef.current.has(itemId)) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    removingOutboxIdsRef.current.add(itemId);
    try {
      await removeOutboxItem(itemId);
    } catch {
      if (isCurrentSession()) {
        setStatusNote(tRef.current("Could not remove message.", "Gagal menghapus pesan."));
      }
    } finally {
      removingOutboxIdsRef.current.delete(itemId);
    }
  };

  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} sheetStyle={{ backgroundColor: palette.surface }}>
      <View style={styles.headerRow}>
        <View style={styles.headerTitleGroup}>
          <MobileIcon name="bell" size={18} color={palette.accent} />
          <Text style={[styles.title, { color: palette.text }]}>
            {t("Notifications & Push", "Notifikasi & Push")}
          </Text>
          {summary && summary.unreadCount > 0 ? (
            <View style={[styles.badge, { backgroundColor: palette.dangerSolid }]}>
              <Text style={[styles.badgeText, { color: palette.onDanger }]}>{summary.unreadCount}</Text>
            </View>
          ) : null}
        </View>
        <MotionPressable haptic="light" onPress={onClose} style={styles.iconBtn}>
          <MobileIcon name="x" size={18} color={palette.textMuted} />
        </MotionPressable>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Push Status Card */}
        <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>
              {t("Mobile Push Alerts (Expo)", "Notifikasi Push Ponsel (Expo)")}
            </Text>
            <Text
              style={[styles.pillText, { color: pushRegistration?.ok ? palette.emerald : palette.amber }]}
            >
              {pushRegistration?.ok ? t("Active", "Aktif") : t("Not registered", "Belum aktif")}
            </Text>
          </View>
          <Text style={[styles.cardSub, { color: palette.textMuted }]}>
            {pushRegistration?.ok
              ? t(
                  "This device receives approval, watchdog, and routine alerts even in background.",
                  "Perangkat ini menerima peringatan persetujuan, watchdog, dan rutinitas meski di latar belakang.",
                )
              : pushRegistration?.reason ||
                t(
                  "Tap below to enable real push alerts for approvals and agent completions.",
                  "Ketuk di bawah untuk mengaktifkan notifikasi push persetujuan dan hasil agen.",
                )}
          </Text>
          <View style={styles.actionRow}>
            <MotionPressable
              haptic="light"
              disabled={busy}
              onPress={() => void handleEnablePush()}
              style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
            >
              <Text style={[styles.primaryBtnText, { color: palette.onAccent }]}>
                {pushRegistration?.ok
                  ? t("Refresh Push Token", "Segarkan Token Push")
                  : t("Enable Push Alerts", "Aktifkan Push")}
              </Text>
            </MotionPressable>
            {summary ? (
              <MotionPressable
                haptic="light"
                disabled={busy}
                onPress={() => void handleToggleDnd()}
                style={[
                  styles.secondaryBtn,
                  {
                    borderColor: summary.preferences.dndEnabled ? palette.accent : palette.border,
                    backgroundColor: summary.preferences.dndEnabled ? palette.accent : palette.surface,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.secondaryBtnText,
                    { color: summary.preferences.dndEnabled ? palette.onAccent : palette.text },
                  ]}
                >
                  {summary.preferences.dndEnabled ? t("DND: On", "DND: Aktif") : t("DND: Off", "DND: Mati")}
                </Text>
              </MotionPressable>
            ) : null}
            <MotionPressable
              haptic="light"
              disabled={!summary || busy}
              onPress={() =>
                setQuietHoursOpen((v) => {
                  if (v) quietHoursDirtyRef.current = false;
                  return !v;
                })
              }
              style={[styles.secondaryBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
            >
              <Text style={[styles.secondaryBtnText, { color: palette.textMuted }]}>
                {t("Quiet Hours", "Jam Tenang")}
              </Text>
            </MotionPressable>
          </View>

          {quietHoursOpen ? (
            <View style={[styles.quietBox, { borderColor: palette.border }]}>
              <View style={styles.quietGrid}>
                <View style={styles.quietField}>
                  <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>
                    {t("Start (0-23)", "Mulai")}
                  </Text>
                  <TextInput
                    value={startHour}
                    onChangeText={(value) => {
                      quietHoursDirtyRef.current = true;
                      setStartHour(value);
                    }}
                    keyboardType="number-pad"
                    style={[styles.input, { color: palette.text, borderColor: palette.border }]}
                  />
                </View>
                <View style={styles.quietField}>
                  <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>
                    {t("End (0-23)", "Selesai")}
                  </Text>
                  <TextInput
                    value={endHour}
                    onChangeText={(value) => {
                      quietHoursDirtyRef.current = true;
                      setEndHour(value);
                    }}
                    keyboardType="number-pad"
                    style={[styles.input, { color: palette.text, borderColor: palette.border }]}
                  />
                </View>
                <View style={styles.quietField}>
                  <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>
                    {t("Escalate (m)", "Eskalasi (m)")}
                  </Text>
                  <TextInput
                    value={escalateMins}
                    onChangeText={(value) => {
                      quietHoursDirtyRef.current = true;
                      setEscalateMins(value);
                    }}
                    keyboardType="number-pad"
                    style={[styles.input, { color: palette.text, borderColor: palette.border }]}
                  />
                </View>
              </View>
              <View style={{ marginTop: 8, gap: 6 }}>
                <Text style={[styles.fieldLabel, { color: palette.textMuted }]}>
                  {t(
                    "Timezone (optional, defaults to Server Timezone)",
                    "Zona waktu (opsional, bawaan Zona Waktu Server)",
                  )}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <TextInput
                    value={dndTimezone}
                    onChangeText={(value) => {
                      quietHoursDirtyRef.current = true;
                      setDndTimezone(value);
                    }}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={t(
                      "e.g. Asia/Jakarta, America/New_York",
                      "mis. Asia/Jakarta, America/New_York",
                    )}
                    placeholderTextColor={palette.textMuted}
                    style={[styles.input, { flex: 1, color: palette.text, borderColor: palette.border }]}
                  />
                  <MotionPressable
                    haptic="selection"
                    onPress={() => setTzPickerOpen((prev) => !prev)}
                    style={[
                      styles.secondaryBtn,
                      {
                        borderColor: tzPickerOpen ? palette.accent : palette.border,
                        backgroundColor: tzPickerOpen ? palette.accentSurface : palette.surface,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.secondaryBtnText,
                        { color: tzPickerOpen ? palette.text : palette.textMuted },
                      ]}
                    >
                      {tzPickerOpen ? t("Hide", "Tutup") : t("Select", "Pilih")}
                    </Text>
                  </MotionPressable>
                  <MotionPressable
                    haptic="light"
                    onPress={() => {
                      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
                      if (tz) {
                        quietHoursDirtyRef.current = true;
                        setDndTimezone(tz);
                        setTzPickerOpen(false);
                      }
                    }}
                    style={[
                      styles.secondaryBtn,
                      { borderColor: palette.border, backgroundColor: palette.surface },
                    ]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: palette.textMuted }]}>
                      {t("Device TZ", "Zona HP")}
                    </Text>
                  </MotionPressable>
                </View>
                {tzPickerOpen ? (
                  <ScrollView
                    nestedScrollEnabled
                    keyboardShouldPersistTaps="handled"
                    style={{
                      maxHeight: 168,
                      borderWidth: 1,
                      borderColor: palette.border,
                      borderRadius: 10,
                      backgroundColor: palette.surface,
                    }}
                    contentContainerStyle={{ padding: 6, gap: 4 }}
                  >
                    {filteredTimezoneOptions.map((opt) => {
                      const selected = dndTimezone.trim() === opt.value;
                      return (
                        <Pressable
                          key={opt.value || "__server_default__"}
                          onPress={() => {
                            quietHoursDirtyRef.current = true;
                            setDndTimezone(opt.value);
                            setTzPickerOpen(false);
                          }}
                          style={{
                            borderRadius: 8,
                            paddingHorizontal: 10,
                            paddingVertical: 7,
                            backgroundColor: selected ? palette.accentSurface : "transparent",
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: selected ? "700" : "500",
                              color: palette.text,
                            }}
                            numberOfLines={1}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}
              </View>
              <MotionPressable
                haptic="light"
                disabled={busy}
                onPress={() => void handleSaveQuietHours()}
                style={[styles.primaryBtn, { backgroundColor: palette.emeraldSolid, alignSelf: "flex-end" }]}
              >
                <Text style={[styles.primaryBtnText, { color: palette.onEmerald }]}>
                  {t("Save Quiet Hours", "Simpan Jam Tenang")}
                </Text>
              </MotionPressable>
            </View>
          ) : null}
        </View>

        {/* Offline Outbox Queue */}
        {outboxError ? (
          <Text style={[styles.statusNote, { color: palette.danger }]}>
            {outboxError === "environment"
              ? t(
                  "Could not verify this host. Check the server address in Settings. Your messages are still queued.",
                  "Host ini tidak bisa diverifikasi. Periksa alamat server di Setelan. Pesan tetap dalam antrean.",
                )
              : t(
                  "Outbox unavailable. Check storage and the host connection.",
                  "Antrean tidak tersedia. Periksa penyimpanan dan koneksi host.",
                )}
          </Text>
        ) : null}
        {outboxItems.length > 0 ? (
          <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.amber }]}>
            <View style={styles.cardHeaderRow}>
              <Text style={[styles.cardTitle, { color: palette.amber }]}>
                {t(`Offline Outbox (${outboxItems.length})`, `Antrean Offline (${outboxItems.length})`)}
              </Text>
              <MotionPressable
                haptic="light"
                disabled={busy}
                onPress={() => void retryOutbox()}
                style={[styles.secondaryBtn, { borderColor: palette.amber }]}
              >
                <Text style={[styles.secondaryBtnText, { color: palette.amber }]}>
                  {confirming ? t("Confirm", "Konfirmasi") : t("Retry All", "Kirim Ulang Semua")}
                </Text>
              </MotionPressable>
            </View>
            {confirming ? (
              <View>
                <Text style={[styles.itemSub, { color: palette.text }]}>
                  {t(
                    "Retry all queued messages for this host? Older hosts may deliver duplicates. Check conversations first.",
                    "Kirim ulang semua pesan dalam antrean host ini? Host lama bisa mengirim pesan dua kali. Periksa percakapan dahulu.",
                  )}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setRetryConfirmedFor(null)}
                  style={styles.secondaryBtn}
                >
                  <Text style={{ color: palette.accent }}>{t("Cancel", "Batal")}</Text>
                </Pressable>
              </View>
            ) : null}
            {outboxItems.map((item) => (
              <View key={item.id} style={[styles.itemRow, { borderColor: palette.border }]}>
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={2} style={[styles.itemTitle, { color: palette.text }]}>
                    {item.prompt}
                  </Text>
                  {item.requiresReview || !host?.environmentId ? (
                    <Text style={[styles.itemSub, { color: palette.amber }]}>
                      {t(
                        "Check the conversation before retrying manually.",
                        "Periksa percakapan sebelum mengirim ulang secara manual.",
                      )}
                    </Text>
                  ) : null}
                  {item.lastError ? (
                    <Text numberOfLines={1} style={[styles.itemSub, { color: palette.danger }]}>
                      {item.lastError}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("Remove queued message", "Hapus pesan dari antrean")}
                  disabled={busy}
                  onPress={() => void handleRemoveOutboxItem(item.id)}
                  style={styles.iconBtn}
                >
                  <MobileIcon name="trash" size={14} color={palette.textMuted} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        {statusNote ? <Text style={[styles.statusNote, { color: palette.accent }]}>{statusNote}</Text> : null}

        {/* Inbox Items */}
        <View style={styles.sectionHeaderRow}>
          <Text style={[styles.sectionTitle, { color: palette.textMuted }]}>
            {t("INBOX HISTORY", "RIWAYAT NOTIFIKASI")}
          </Text>
          {summary && summary.unreadCount > 0 ? (
            <MotionPressable haptic="light" disabled={busy} onPress={() => void handleMarkAllRead()}>
              <Text style={[styles.linkText, { color: palette.accent }]}>
                {t("Mark all read", "Tandai semua terbaca")}
              </Text>
            </MotionPressable>
          ) : null}
        </View>

        {loading && !summary ? (
          <ActivityIndicator color={palette.accent} style={{ marginVertical: 20 }} />
        ) : !summary || summary.items.length === 0 ? (
          <Text style={[styles.emptyText, { color: palette.textMuted }]}>
            {t("No notifications yet.", "Belum ada notifikasi tersimpan.")}
          </Text>
        ) : (
          summary.items.map((item) => (
            <MotionPressable
              key={item.id}
              haptic="light"
              onPress={() => {
                if (!host || !client || tappedNotifRef.current) return;
                tappedNotifRef.current = true;
                if (!item.readAt) {
                  void client
                    .markNotificationRead(item.id)
                    .then(() => refreshUnreadRef.current())
                    .catch(() => {});
                }
                const route = notificationRoute(host, item);
                onClose();
                if (route) router.replace(route);
              }}
              style={[
                styles.notifCard,
                {
                  backgroundColor: palette.card,
                  borderColor: item.readAt ? palette.border : palette.accent,
                  opacity: item.readAt ? 0.72 : 1,
                },
              ]}
            >
              <View style={styles.cardHeaderRow}>
                <Text numberOfLines={1} style={[styles.itemTitle, { color: palette.text, flex: 1 }]}>
                  {item.title}
                </Text>
                <Text style={[styles.catBadge, { color: palette.textMuted }]}>{item.category}</Text>
              </View>
              <Text numberOfLines={3} style={[styles.itemSub, { color: palette.textMuted }]}>
                {item.body}
              </Text>
            </MotionPressable>
          ))
        )}
      </ScrollView>
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 12,
  },
  headerTitleGroup: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { fontSize: 16, fontWeight: "700" },
  badge: {
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  badgeText: { fontSize: 11, fontWeight: "700" },
  iconBtn: { padding: 6 },
  scroll: { maxHeight: 520 },
  scrollContent: { gap: 10, paddingBottom: 16 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8 },
  cardHeaderRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  cardTitle: { fontSize: 13, fontWeight: "700" },
  cardSub: { fontSize: 12, lineHeight: 17 },
  pillText: { fontSize: 11, fontWeight: "700" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
  primaryBtn: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  primaryBtnText: { fontSize: 12, fontWeight: "700" },
  secondaryBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  secondaryBtnText: { fontSize: 12, fontWeight: "600" },
  quietBox: { borderTopWidth: 1, paddingTop: 10, gap: 8 },
  quietGrid: { flexDirection: "row", gap: 8 },
  quietField: { flex: 1, gap: 4 },
  fieldLabel: { fontSize: 10.5, fontWeight: "600" },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, fontSize: 13 },
  statusNote: { fontSize: 12, fontWeight: "600", paddingHorizontal: 4 },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
  },
  sectionTitle: { fontSize: 11, fontWeight: "700", letterSpacing: 0.6 },
  linkText: { fontSize: 12, fontWeight: "600" },
  emptyText: { fontSize: 12.5, textAlign: "center", paddingVertical: 18 },
  notifCard: { borderWidth: 1, borderRadius: 12, padding: 11, gap: 4 },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderTopWidth: 1,
    paddingTop: 8,
  },
  itemTitle: { fontSize: 12.5, fontWeight: "600" },
  itemSub: { fontSize: 11.5, lineHeight: 16 },
  catBadge: { fontSize: 10, fontWeight: "600", textTransform: "uppercase" },
});
