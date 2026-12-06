import type { Agent, AutomationHealthSummary, RoutineFlowLink, RoutineItem } from "@sapbot/contracts";
import { useMemo } from "react";
import { FlatList, RefreshControl, StyleSheet, Switch, Text, View } from "react-native";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import { MotionEntrance, MotionPressable } from "../MobileMotion";
import { confirmDestructiveAction, createAgentsSharedStyles, formatShortDateTime } from "./shared";

interface RoutinesTabViewProps {
  routines: RoutineItem[];
  routineFlowLinks: RoutineFlowLink[];
  automationHealth?: AutomationHealthSummary | null;
  agents: Agent[];
  hostShortLabel: string;
  refreshing: boolean;
  runningRoutineId: string | null;
  togglingRoutineId: string | null;
  deletingRoutineId: string | null;
  onRefresh: () => void;
  onCreateRoutine: () => void;
  onEditRoutine: (routine: RoutineItem) => void;
  onToggleRoutine: (routine: RoutineItem, enabled: boolean) => void;
  onRunRoutine: (routineId: string) => void;
  onDeleteRoutine: (routine: RoutineItem) => void;
}

export function RoutinesTabView({
  routines,
  routineFlowLinks,
  automationHealth,
  agents,
  hostShortLabel,
  refreshing,
  runningRoutineId,
  togglingRoutineId,
  deletingRoutineId,
  onRefresh,
  onCreateRoutine,
  onEditRoutine,
  onToggleRoutine,
  onRunRoutine,
  onDeleteRoutine,
}: RoutinesTabViewProps) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const agentNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) map.set(a.id, a.name);
    return map;
  }, [agents]);

  return (
    <FlatList
      data={routines}
      keyExtractor={(item) => item.id}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={shared.listContent}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.accent} />
      }
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <View style={shared.sectionRow}>
            <Text style={shared.sectionHeader}>
              {t("hubRoutinesSection", { host: hostShortLabel.toUpperCase() })}
            </Text>
            <MotionPressable haptic="light" hitSlop={8} onPress={onCreateRoutine} style={shared.newBotPill}>
              <MobileIcon name="plus" size={12} color={palette.text} />
              <Text style={shared.newBotPillText}>{strings.hubNewRoutineBtn}</Text>
            </MotionPressable>
          </View>
          {automationHealth &&
          (automationHealth.counts.failingRoutines > 0 ||
            automationHealth.counts.interruptedOrFailedWorkflowRuns > 0 ||
            automationHealth.counts.pendingOrFailedDeliveries > 0 ||
            automationHealth.counts.openAgentWaits > 0) ? (
            <View
              style={{
                borderRadius: 12,
                borderWidth: 1,
                borderColor: palette.danger,
                backgroundColor: palette.surface,
                paddingHorizontal: 10,
                paddingVertical: 8,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "600", color: palette.danger }}>
                {t("hubRoutinesAttentionBanner", {
                  failing: automationHealth.counts.failingRoutines,
                  workflows: automationHealth.counts.interruptedOrFailedWorkflowRuns,
                  waits: automationHealth.counts.openAgentWaits,
                  deliveries: automationHealth.counts.pendingOrFailedDeliveries,
                })}
              </Text>
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <MotionEntrance offsetY={8}>
          <View style={shared.emptyBox}>
            <Text style={shared.emptyTitle}>{strings.hubNoRoutinesTitle}</Text>
            <Text style={shared.emptySub}>{strings.hubNoRoutinesSubCrud}</Text>
          </View>
        </MotionEntrance>
      }
      renderItem={({ item }) => {
        const isRunning = runningRoutineId === item.id;
        const isToggling = togglingRoutineId === item.id;
        const isDeleting = deletingRoutineId === item.id;
        const targetAgentName = agentNameMap.get(item.agentId) ?? item.agentId;
        const nextRunStr = formatShortDateTime(item.nextRunAt, language);
        const handoffs = routineFlowLinks.filter((l) => l.routineId === item.id);
        const scheduleLabel = item.cronExpression || t("hubEveryMinutes", { minutes: item.intervalMinutes });

        return (
          <View style={styles.routineCard}>
            <View style={styles.topRow}>
              <View style={shared.flexOne}>
                <Text style={shared.cardTitle} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={shared.cardSub} numberOfLines={1}>
                  {targetAgentName} · {scheduleLabel}
                </Text>
              </View>
              <View style={styles.switchWrap}>
                <Text
                  style={[styles.stateText, { color: item.enabled ? palette.emerald : palette.textMuted }]}
                >
                  {item.enabled ? strings.hubRoutineEnabledLabel : strings.hubRoutinePausedLabel}
                </Text>
                <Switch
                  value={item.enabled}
                  disabled={isToggling || isDeleting}
                  onValueChange={(nextVal) => onToggleRoutine(item, nextVal)}
                  trackColor={{ false: palette.borderStrong, true: palette.emerald }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>

            <View style={styles.metaRow}>
              {nextRunStr ? (
                <Text style={styles.metaChip}>{t("hubRoutineNextRun", { time: nextRunStr })}</Text>
              ) : null}
              {item.lastStatus ? (
                <Text
                  style={[
                    styles.metaChip,
                    item.lastStatus === "error" || item.lastStatus === "failed"
                      ? { color: palette.danger }
                      : item.lastStatus === "interrupted"
                        ? { color: palette.amber }
                        : { color: palette.emerald },
                  ]}
                >
                  {t("hubRoutineLastStatus", { status: item.lastStatus })}
                </Text>
              ) : null}
              {handoffs.length > 0 ? (
                <Text style={[styles.metaChip, { color: palette.sky }]}>
                  {t("hubRoutineHandoffsCount", { count: handoffs.length })}
                </Text>
              ) : null}
              {item.quotaHoldUntil && Date.parse(item.quotaHoldUntil) > Date.now() ? (
                <Text style={[styles.metaChip, { color: palette.amber }]}>
                  {strings.hubRoutineQuotaHoldChip}
                </Text>
              ) : null}
              {(item.missedRunCount ?? 0) > 0 ? (
                <Text style={styles.metaChip}>
                  {t("hubRoutineMissedChip", { count: item.missedRunCount })}
                </Text>
              ) : null}
            </View>

            {item.lastOutputPreview ? (
              <View style={styles.previewBox}>
                <Text style={styles.previewText} numberOfLines={3}>
                  {item.lastOutputPreview}
                </Text>
              </View>
            ) : null}

            {handoffs.length > 0 ? (
              <View style={styles.handoffList}>
                {handoffs.map((link) => (
                  <Text key={link.id} style={styles.handoffItem} numberOfLines={1}>
                    → {agentNameMap.get(link.toAgentId) ?? link.toAgentId}
                    {link.instruction ? `: ${link.instruction}` : ""}
                  </Text>
                ))}
              </View>
            ) : null}

            <View style={styles.actionRow}>
              <MotionPressable
                haptic="light"
                disabled={Boolean(runningRoutineId) || isDeleting}
                onPress={() => onRunRoutine(item.id)}
                style={[shared.inlineSendBtn, (Boolean(runningRoutineId) || isDeleting) && { opacity: 0.45 }]}
              >
                <Text style={shared.inlineSendText}>
                  {isRunning ? strings.hubRunningBtn : strings.hubRunBtn}
                </Text>
              </MotionPressable>

              <MotionPressable
                haptic="selection"
                disabled={isDeleting}
                onPress={() => onEditRoutine(item)}
                style={shared.secondaryPillBtn}
              >
                <Text style={shared.secondaryPillText}>{strings.hubEditBtn}</Text>
              </MotionPressable>

              <MotionPressable
                haptic="warning"
                disabled={isDeleting}
                onPress={() =>
                  confirmDestructiveAction({
                    title: t("hubDeleteConfirmTitle", { kind: strings.hubAutomationKindRoutine }),
                    message: t("hubDeleteConfirmMessage", { name: item.name }),
                    cancelLabel: strings.cancel,
                    confirmLabel: strings.deleteText,
                    onConfirm: () => onDeleteRoutine(item),
                  })
                }
                style={[shared.dangerPillBtn, isDeleting && { opacity: 0.45 }]}
              >
                <MobileIcon name="trash" size={12} color={palette.danger} />
                <Text style={shared.dangerPillText}>
                  {isDeleting ? strings.hubDeletingBtn : strings.deleteText}
                </Text>
              </MotionPressable>
            </View>
          </View>
        );
      }}
    />
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    routineCard: {
      gap: 8,
      backgroundColor: isLight ? "#FFFFFF" : "#141518",
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
    },
    topRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    switchWrap: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexShrink: 0,
    },
    stateText: { fontSize: 11, fontWeight: "600" },
    metaRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    metaChip: {
      color: palette.textMuted,
      fontSize: 11,
      fontWeight: "500",
    },
    previewBox: {
      backgroundColor: palette.surface,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    previewText: {
      color: palette.textSecondary,
      fontSize: 11.5,
      lineHeight: 16,
    },
    handoffList: {
      gap: 2,
      paddingLeft: 2,
    },
    handoffItem: {
      color: palette.sky,
      fontSize: 11,
      fontWeight: "500",
    },
    actionRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 2,
    },
  });
}
