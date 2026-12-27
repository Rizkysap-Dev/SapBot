import type { NotificationInboxSummary } from "@sapbot/contracts";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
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
  const batch = JSON.stringify(outboxItems.map((item) => [item.hostKey, item.id]));
  const confirming = retryConfirmedFor === batch;

  const retryOutbox = async () => {
    if (!confirming) {
      setRetryConfirmedFor(batch);
      return;
    }
    setRetryConfirmedFor(null);
    setBusy(true);
    try {
      const { remaining } = await flushOutbox({ confirmedIds: outboxItems.map((item) => item.id) });
      setStatusNote(
        remaining.length ? t("Some messages are still queued.", "Sebagian pesan masih dalam antrean.") : null,
      );
    } catch {
      // The provider reports both automatic and manual retry failures in the outbox.
      setStatusNote(null);
    } finally {
      setBusy(false);
    }
  };
  const [quietHoursOpen, setQuietHoursOpen] = useState(false);
  const [startHour, setStartHour] = useState("22");
  const [endHour, setEndHour] = useState("7");
  const [dndTimezone, setDndTimezone] = useState("");
  const [escalateMins, setEscalateMins] = useState("5");

  const load = useCallback(async () => {
    if (!client) return;
    setLoading(true);
    try {
      const res = await client.listNotifications({ limit: 30 });
      setSummary(res);
      setStartHour(String(res.preferences.dndStartHour));
      setEndHour(String(res.preferences.dndEndHour));
      setDndTimezone(res.preferences.dndTimezone ?? "");
      setEscalateMins(String(res.preferences.escalateApprovalMinutes));
      await refreshUnreadNotifications();
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : t("Failed to load inbox.", "Gagal memuat inbox."));
    } finally {
      setLoading(false);
    }
  }, [client, refreshUnreadNotifications, t]);

  useEffect(() => {
    setRetryConfirmedFor(null);
    if (visible) {
      setStatusNote(null);
      void load();
    }
  }, [visible, load]);

  const handleEnablePush = async () => {
    setBusy(true);
    setStatusNote(null);
    try {
      const res = await registerPushNotifications(true);
      if (res.ok) {
        setStatusNote(t("Expo push notifications enabled!", "Notifikasi push Expo aktif!"));
      } else {
        setStatusNote(res.reason || t("Could not register push token.", "Gagal mendaftarkan token push."));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDnd = async () => {
    if (!client || !summary) return;
    setBusy(true);
    try {
      await client.updateNotificationPreferences({ dndEnabled: !summary.preferences.dndEnabled });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveQuietHours = async () => {
    if (!client) return;
    setBusy(true);
    try {
      await client.updateNotificationPreferences({
        dndEnabled: true,
        dndStartHour: Math.max(0, Math.min(23, Number(startHour) || 0)),
        dndEndHour: Math.max(0, Math.min(23, Number(endHour) || 0)),
        dndTimezone: dndTimezone.trim(),
        escalateApprovalMinutes: Math.max(0, Math.min(1440, Number(escalateMins) || 0)),
      });
      setQuietHoursOpen(false);
      await load();
      setStatusNote(t("Quiet hours saved.", "Jam tenang disimpan."));
    } finally {
      setBusy(false);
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
            <View style={[styles.badge, { backgroundColor: palette.danger }]}>
              <Text style={styles.badgeText}>{summary.unreadCount}</Text>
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
              <Text style={styles.primaryBtnText}>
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
                    backgroundColor: summary.preferences.dndEnabled ? palette.accentSoft : palette.surface,
                  },
                ]}
              >
                <Text style={[styles.secondaryBtnText, { color: palette.text }]}>
                  {summary.preferences.dndEnabled ? t("DND: On", "DND: Aktif") : t("DND: Off", "DND: Mati")}
                </Text>
              </MotionPressable>
            ) : null}
            <MotionPressable
              haptic="light"
              disabled={!summary || busy}
              onPress={() => setQuietHoursOpen((v) => !v)}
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
                    onChangeText={setStartHour}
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
                    onChangeText={setEndHour}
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
                    onChangeText={setEscalateMins}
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
                    onChangeText={setDndTimezone}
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
                    haptic="light"
                    onPress={() => {
                      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
                      if (tz) setDndTimezone(tz);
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
              </View>
              <MotionPressable
                haptic="light"
                disabled={busy}
                onPress={() => void handleSaveQuietHours()}
                style={[styles.primaryBtn, { backgroundColor: palette.emerald, alignSelf: "flex-end" }]}
              >
                <Text style={[styles.primaryBtnText, { color: "#05060A" }]}>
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
                  onPress={() =>
                    void removeOutboxItem(item.id).catch(() =>
                      setStatusNote(t("Could not remove message.", "Gagal menghapus pesan.")),
                    )
                  }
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
            <MotionPressable
              haptic="light"
              disabled={busy}
              onPress={async () => {
                if (!client) return;
                setBusy(true);
                try {
                  await client.markAllNotificationsRead();
                  await load();
                } finally {
                  setBusy(false);
                }
              }}
            >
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
                if (!host || !client) return;
                if (!item.readAt) {
                  void client
                    .markNotificationRead(item.id)
                    .then(refreshUnreadNotifications)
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
  badgeText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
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
  primaryBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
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
