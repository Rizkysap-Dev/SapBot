import type { AuditLogCategory, AuditLogEntry } from "@sapbot/contracts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { type SapBotMobileStrings, useI18n } from "../../i18n";
import type { SettingsStyles } from "../../styles/settingsStyles";
import type { HorizonPalette } from "../../theme";
import { confirmDestructiveAction } from "../../utils/chatHelpers";
import { isAdminPinRequiredError } from "../agents/shared";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MotionEntrance, MotionPressable } from "../MobileMotion";

type AuditCategoryFilter = "all" | AuditLogCategory;

const AUDIT_FILTER_OPTIONS: ReadonlyArray<{
  id: AuditCategoryFilter;
  labelKey:
    | "settingsAuditFilterAll"
    | "settingsAuditCatSecurity"
    | "settingsAuditCatPermission"
    | "settingsAuditCatVault"
    | "settingsAuditCatTool"
    | "settingsAuditCatProvider"
    | "settingsAuditCatBridge";
}> = [
  { id: "all", labelKey: "settingsAuditFilterAll" },
  { id: "security", labelKey: "settingsAuditCatSecurity" },
  { id: "permission", labelKey: "settingsAuditCatPermission" },
  { id: "vault", labelKey: "settingsAuditCatVault" },
  { id: "tool", labelKey: "settingsAuditCatTool" },
  { id: "provider", labelKey: "settingsAuditCatProvider" },
  { id: "bridge", labelKey: "settingsAuditCatBridge" },
];

export interface AuditLogSectionProps {
  client: SapBotMobileClient | null;
  sessionAdminPin: string;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  onSetSessionAdminPin: (pin: string) => void;
}

export function AuditLogSection({
  client,
  sessionAdminPin,
  palette,
  strings,
  styles,
  onSetSessionAdminPin,
}: AuditLogSectionProps) {
  const { t } = useI18n();
  const [modalOpen, setModalOpen] = useState(false);
  const [filter, setFilter] = useState<AuditCategoryFilter>("all");
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [noticeText, setNoticeText] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [needsPinPrompt, setNeedsPinPrompt] = useState(false);
  const [pinDraft, setPinDraft] = useState("");

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const loadSeqRef = useRef(0);
  const clearingSessionRef = useRef<number | null>(null);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      loadSeqRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    loadSeqRef.current += 1;
    clearingSessionRef.current = null;
    setModalOpen(false);
    setFilter("all");
    setLogs([]);
    setTotal(0);
    setLoading(false);
    setErrorText(null);
    setNoticeText(null);
    setClearing(false);
    setNeedsPinPrompt(false);
    setPinDraft("");
  }, [client]);

  const loadLogs = useCallback(
    async (category: AuditCategoryFilter) => {
      if (!client) return;
      const hostSession = hostSessionRef.current;
      const seq = ++loadSeqRef.current;
      const isCurrent = () =>
        mountedRef.current && hostSessionRef.current === hostSession && loadSeqRef.current === seq;
      setLoading(true);
      setErrorText(null);
      try {
        const res = await client.listAuditLogs({
          limit: 80,
          ...(category !== "all" ? { category } : {}),
        });
        if (!isCurrent()) return;
        setLogs(Array.isArray(res.logs) ? res.logs : []);
        setTotal(typeof res.total === "number" ? res.total : 0);
      } catch (err) {
        if (!isCurrent()) return;
        setErrorText(err instanceof Error ? err.message : stringsRef.current.settingsAuditLoadFailed);
      } finally {
        if (isCurrent()) {
          setLoading(false);
        }
      }
    },
    [client],
  );

  useEffect(() => {
    void loadLogs(filter);
  }, [loadLogs, filter]);

  const performClearLogs = async (pinOverride?: string) => {
    const hostSession = hostSessionRef.current;
    if (!client || clearing || clearingSessionRef.current === hostSession) return;
    const isCurrent = () => mountedRef.current && hostSessionRef.current === hostSession;
    const effectivePin = (pinOverride ?? sessionAdminPin).trim();
    clearingSessionRef.current = hostSession;
    setClearing(true);
    setErrorText(null);
    setNoticeText(null);
    try {
      const cleared = await client.clearAuditLogs(effectivePin || undefined);
      if (!isCurrent()) return;
      if (effectivePin) {
        onSetSessionAdminPin(effectivePin);
      }
      setNeedsPinPrompt(false);
      setPinDraft("");
      setNoticeText(t("settingsAuditClearedNotice", { count: cleared }));
      await loadLogs(filter);
    } catch (err) {
      if (!isCurrent()) return;
      if (isAdminPinRequiredError(err)) {
        if (sessionAdminPin.trim()) {
          onSetSessionAdminPin("");
        }
        setNeedsPinPrompt(true);
      }
      setErrorText(err instanceof Error ? err.message : stringsRef.current.settingsAuditClearFailed);
    } finally {
      if (clearingSessionRef.current === hostSession) {
        clearingSessionRef.current = null;
      }
      if (isCurrent()) {
        setClearing(false);
      }
    }
  };

  const handleRequestClear = () => {
    confirmDestructiveAction(
      strings.settingsAuditClearConfirmTitle,
      strings.settingsAuditClearConfirmBody,
      strings,
      () => {
        void performClearLogs(sessionAdminPin.trim() || undefined);
      },
      strings.settingsAuditClearBtn,
    );
  };

  const latest = logs[0] ?? null;

  return (
    <>
      <MotionEntrance delayMs={150}>
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardEyebrow}>{strings.settingsAuditTitle}</Text>
            <MotionPressable
              haptic="light"
              hitSlop={6}
              style={styles.pillBtn}
              onPress={() => {
                setModalOpen(true);
                setNoticeText(null);
                void loadLogs(filter);
              }}
            >
              <Text style={styles.pillBtnText}>{t("settingsAuditViewBtn", { total })}</Text>
            </MotionPressable>
          </View>
          <Text style={styles.muted}>{strings.settingsAuditDesc}</Text>
          {latest ? (
            <View style={styles.accountRow}>
              <View style={styles.rowBetween}>
                <Text style={styles.accountEmail} numberOfLines={1}>
                  {latest.action}
                </Text>
                <View style={styles.policyBadge}>
                  <Text style={styles.policyBadgeText}>{latest.category}</Text>
                </View>
              </View>
              <Text style={styles.muted} numberOfLines={2}>
                {latest.actor} · {latest.detail}
              </Text>
            </View>
          ) : (
            <Text style={styles.muted}>{strings.settingsAuditEmpty}</Text>
          )}
        </View>
      </MotionEntrance>

      <KeyboardSheetModal
        visible={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setNeedsPinPrompt(false);
        }}
        contentContainerStyle={{ gap: 10 }}
        header={
          <View style={{ gap: 10, paddingBottom: 6 }}>
            <View style={styles.rowBetween}>
              <Text style={styles.pageTitle}>{strings.settingsAuditModalTitle}</Text>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  setModalOpen(false);
                  setNeedsPinPrompt(false);
                }}
                style={styles.pillBtn}
              >
                <Text style={styles.pillBtnText}>{strings.close}</Text>
              </Pressable>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.agentChipsRow}
            >
              {AUDIT_FILTER_OPTIONS.map((opt) => {
                const active = filter === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setFilter(opt.id)}
                    style={[styles.agentChip, active && styles.agentChipActive]}
                  >
                    <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                      {strings[opt.labelKey]}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={styles.pinActionRow}>
              <MotionPressable
                haptic="light"
                style={styles.secondaryBtn}
                disabled={loading}
                onPress={() => void loadLogs(filter)}
              >
                <Text style={styles.secondaryBtnText}>
                  {loading ? strings.loading : strings.settingsAuditRefreshBtn}
                </Text>
              </MotionPressable>
              {total > 0 ? (
                <MotionPressable
                  haptic="warning"
                  style={[styles.secondaryBtn, { borderColor: palette.danger }]}
                  disabled={clearing}
                  onPress={handleRequestClear}
                >
                  <Text style={[styles.secondaryBtnText, { color: palette.danger }]}>
                    {clearing ? "..." : strings.settingsAuditClearBtn}
                  </Text>
                </MotionPressable>
              ) : null}
            </View>
          </View>
        }
      >
        {noticeText ? <Text style={styles.policyNotice}>{noticeText}</Text> : null}
        {errorText ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{errorText}</Text>
          </View>
        ) : null}

        {needsPinPrompt ? (
          <View style={styles.pinBox}>
            <Text style={styles.muted}>{strings.settingsAuditPinPromptLabel}</Text>
            <BiometricRemotePinButton
              disabled={clearing}
              onUnlocked={(pin) => {
                setPinDraft(pin);
                void performClearLogs(pin);
              }}
            />
            <TextInput
              value={pinDraft}
              onChangeText={setPinDraft}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={32}
              placeholder="PIN"
              placeholderTextColor={palette.textSubtle}
              onSubmitEditing={() => {
                if (pinDraft.trim()) void performClearLogs(pinDraft.trim());
              }}
              style={styles.pinInput}
            />
            <MotionPressable
              haptic="warning"
              disabled={clearing || !pinDraft.trim()}
              onPress={() => void performClearLogs(pinDraft.trim())}
              style={[styles.primaryCompactBtn, (clearing || !pinDraft.trim()) && styles.disabled]}
            >
              <Text style={styles.primaryCompactBtnText}>{strings.settingsAuditClearBtn}</Text>
            </MotionPressable>
          </View>
        ) : null}

        {loading && logs.length === 0 ? (
          <View style={{ paddingVertical: 18, alignItems: "center" }}>
            <ActivityIndicator color={palette.accentSoft} />
          </View>
        ) : logs.length === 0 ? (
          <Text style={styles.muted}>{strings.settingsAuditEmpty}</Text>
        ) : (
          logs.map((entry) => (
            <View key={entry.id} style={styles.accountRow}>
              <View style={styles.rowBetween}>
                <Text style={[styles.accountEmail, { flex: 1 }]} numberOfLines={1}>
                  {entry.action}
                </Text>
                <View style={styles.policyBadge}>
                  <Text style={styles.policyBadgeText}>{entry.category}</Text>
                </View>
              </View>
              <Text style={styles.muted}>{entry.detail}</Text>
              <Text style={styles.kvSub}>
                {entry.actor} · {new Date(entry.timestamp).toLocaleString()}
              </Text>
            </View>
          ))
        )}
      </KeyboardSheetModal>
    </>
  );
}
