import type { Workflow, WorkflowRun } from "@sapbot/contracts";
import { useMemo } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import { MotionEntrance, MotionPressable } from "../MobileMotion";
import { confirmDestructiveAction, createAgentsSharedStyles, formatShortDateTime } from "./shared";

interface WorkflowsTabViewProps {
  workflows: Workflow[];
  workflowRuns: WorkflowRun[];
  workflowInputs: Record<string, string>;
  refreshing: boolean;
  runningWorkflowId: string | null;
  resumingRunId?: string | null;
  deletingWorkflowId: string | null;
  onRefresh: () => void;
  onCreateWorkflow: () => void;
  onEditWorkflow: (workflow: Workflow) => void;
  onDeleteWorkflow: (workflow: Workflow) => void;
  onChangeWorkflowInput: (workflowId: string, text: string) => void;
  onRunWorkflow: (workflowId: string) => void;
  onResumeWorkflowRun?: (run: WorkflowRun, confirmUncertain?: boolean) => void;
}

export function WorkflowsTabView({
  workflows,
  workflowRuns,
  workflowInputs,
  refreshing,
  runningWorkflowId,
  resumingRunId = null,
  deletingWorkflowId,
  onRefresh,
  onCreateWorkflow,
  onEditWorkflow,
  onDeleteWorkflow,
  onChangeWorkflowInput,
  onRunWorkflow,
  onResumeWorkflowRun,
}: WorkflowsTabViewProps) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);

  const getRunStatusInfo = (status: WorkflowRun["status"]) => {
    if (status === "running") {
      return { label: strings.hubWorkflowStatusRunning, color: palette.amber };
    }
    if (status === "waiting_approval") {
      return {
        label: language === "id" ? "Menunggu Persetujuan" : "Waiting Approval",
        color: palette.amber,
      };
    }
    if (status === "interrupted") {
      return {
        label: language === "id" ? "Terputus" : "Interrupted",
        color: palette.amber,
      };
    }
    if (status === "completed") {
      return { label: strings.hubWorkflowStatusCompleted, color: palette.emerald };
    }
    return { label: strings.hubWorkflowStatusFailed, color: palette.danger };
  };

  const getStepStatusColor = (
    status: "pending" | "running" | "waiting_approval" | "completed" | "interrupted" | "failed",
  ) => {
    if (status === "completed") return palette.emerald;
    if (status === "failed") return palette.danger;
    if (status === "running" || status === "waiting_approval" || status === "interrupted") {
      return palette.amber;
    }
    return palette.textMuted;
  };

  return (
    <FlatList
      data={workflows}
      keyExtractor={(item) => item.id}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={shared.listContent}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.accent} />
      }
      ListHeaderComponent={
        <View style={shared.sectionRow}>
          <Text style={shared.sectionHeader}>{strings.hubWorkflowsSection}</Text>
          <MotionPressable haptic="light" hitSlop={8} onPress={onCreateWorkflow} style={shared.newBotPill}>
            <MobileIcon name="plus" size={12} color={palette.text} />
            <Text style={shared.newBotPillText}>{strings.hubNewWorkflowBtn}</Text>
          </MotionPressable>
        </View>
      }
      ListEmptyComponent={
        <MotionEntrance offsetY={8}>
          <View style={shared.emptyBox}>
            <Text style={shared.emptyTitle}>{strings.hubNoWorkflowsTitle}</Text>
            <Text style={shared.emptySub}>{strings.hubNoWorkflowsSubCrud}</Text>
          </View>
        </MotionEntrance>
      }
      renderItem={({ item }) => {
        const isRunningWorkflow = runningWorkflowId === item.id;
        const isDeleting = deletingWorkflowId === item.id;
        const recentRuns = workflowRuns.filter((run) => run.workflowId === item.id).slice(0, 3);
        const latestRun = recentRuns[0];
        const latestInfo = latestRun ? getRunStatusInfo(latestRun.status) : null;
        const nodeCount = item.nodes.length || item.steps.length;

        return (
          <View style={shared.cardColumn}>
            <View style={shared.agentTopRow}>
              <Text style={shared.cardTitle}>{item.name}</Text>
              <Text style={[shared.routineMeta, { color: latestInfo?.color ?? palette.emerald }]}>
                {t("hubWorkflowNodesCount", { count: nodeCount })}
                {latestInfo ? ` · ${latestInfo.label}` : ""}
              </Text>
            </View>

            {item.webhookSlug ? (
              <View style={styles.badgeRow}>
                <View style={styles.webhookBadge}>
                  <Text style={styles.webhookBadgeText}>
                    {t("hubWorkflowWebhookBadge", { slug: item.webhookSlug })}
                  </Text>
                </View>
              </View>
            ) : null}

            {item.description ? <Text style={shared.cardSub}>{item.description}</Text> : null}

            <View style={shared.inlineComposer}>
              <TextInput
                value={workflowInputs[item.id] ?? ""}
                onChangeText={(txt) => onChangeWorkflowInput(item.id, txt)}
                placeholder={strings.hubWorkflowInputPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={shared.inlineInput}
              />
              <MotionPressable
                haptic="light"
                disabled={Boolean(runningWorkflowId) || isDeleting}
                onPress={() => onRunWorkflow(item.id)}
                style={[
                  shared.inlineSendBtn,
                  (Boolean(runningWorkflowId) || isDeleting) && { opacity: 0.45 },
                ]}
              >
                <Text style={shared.inlineSendText}>
                  {isRunningWorkflow ? strings.hubRunningBtn : strings.hubRunBtn}
                </Text>
              </MotionPressable>
            </View>

            <View style={styles.crudRow}>
              <MotionPressable
                haptic="selection"
                disabled={isDeleting}
                onPress={() => onEditWorkflow(item)}
                style={shared.secondaryPillBtn}
              >
                <Text style={shared.secondaryPillText}>{strings.hubEditBtn}</Text>
              </MotionPressable>

              <MotionPressable
                haptic="warning"
                disabled={isDeleting}
                onPress={() =>
                  confirmDestructiveAction({
                    title: t("hubDeleteConfirmTitle", { kind: strings.hubAutomationKindWorkflow }),
                    message: t("hubDeleteConfirmMessage", { name: item.name }),
                    cancelLabel: strings.cancel,
                    confirmLabel: strings.deleteText,
                    onConfirm: () => onDeleteWorkflow(item),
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

            {recentRuns.length > 0 ? (
              <View style={styles.runsBox}>
                <Text style={styles.runsHeader}>{strings.hubWorkflowRecentRunsLabel}</Text>
                {recentRuns.map((run) => {
                  const info = getRunStatusInfo(run.status);
                  const startedStr = formatShortDateTime(run.startedAt, language);
                  return (
                    <View key={run.id} style={styles.runCard}>
                      <View style={shared.agentTopRow}>
                        <Text style={[styles.runStatus, { color: info.color }]}>
                          {info.label} · {run.triggeredBy}
                        </Text>
                        {startedStr ? <Text style={styles.runTime}>{startedStr}</Text> : null}
                      </View>
                      {run.stepResults.length > 0 ? (
                        <View style={styles.stepBadgesRow}>
                          {run.stepResults.map((sr) => {
                            const dotColor = getStepStatusColor(sr.status);
                            const uncertainNote =
                              sr.sideEffectStatus === "pending"
                                ? language === "id"
                                  ? " • Menunggu pengiriman"
                                  : " • Awaiting delivery"
                                : sr.status === "interrupted" && sr.sideEffectStatus === "uncertain"
                                  ? language === "id"
                                    ? " · belum pasti"
                                    : " · uncertain"
                                  : "";
                            return (
                              <View key={`${run.id}-${sr.stepId}`} style={styles.stepBadge}>
                                <View style={[styles.stepDot, { backgroundColor: dotColor }]} />
                                <Text style={styles.stepBadgeText} numberOfLines={1}>
                                  {sr.stepName}
                                  {uncertainNote}
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      ) : null}
                      {run.status === "interrupted" &&
                      !run.stepResults.some((s) => s.sideEffectStatus === "pending") &&
                      onResumeWorkflowRun ? (
                        <View style={styles.crudRow}>
                          <MotionPressable
                            haptic="light"
                            disabled={resumingRunId === run.id || Boolean(runningWorkflowId)}
                            onPress={() => onResumeWorkflowRun(run, false)}
                            style={[
                              shared.secondaryPillBtn,
                              (resumingRunId === run.id || Boolean(runningWorkflowId)) && { opacity: 0.45 },
                            ]}
                          >
                            <Text style={shared.secondaryPillText}>
                              {resumingRunId === run.id
                                ? strings.hubRunningBtn
                                : language === "id"
                                  ? "Lanjutkan Aman"
                                  : "Resume Safe Point"}
                            </Text>
                          </MotionPressable>
                          {run.stepResults.some(
                            (sr) => sr.status === "interrupted" && sr.sideEffectStatus === "uncertain",
                          ) ? (
                            <MotionPressable
                              haptic="warning"
                              disabled={resumingRunId === run.id || Boolean(runningWorkflowId)}
                              onPress={() => onResumeWorkflowRun(run, true)}
                              style={[
                                shared.dangerPillBtn,
                                (resumingRunId === run.id || Boolean(runningWorkflowId)) && { opacity: 0.45 },
                              ]}
                            >
                              <Text style={[shared.dangerPillText, { color: palette.amber }]}>
                                {language === "id" ? "Konfirmasi & Ulangi" : "Confirm & Re-run"}
                              </Text>
                            </MotionPressable>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      }}
    />
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    webhookBadge: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 9,
      paddingVertical: 3,
    },
    webhookBadgeText: { color: palette.sky, fontSize: 10.5, fontWeight: "600" },
    crudRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    runsBox: {
      gap: 6,
      backgroundColor: palette.surface,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 10,
      padding: 8,
    },
    runsHeader: {
      color: palette.textSubtle,
      fontSize: 10,
      fontWeight: "700",
      textTransform: "uppercase",
      letterSpacing: 0.6,
    },
    runCard: {
      gap: 5,
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 8,
      padding: 8,
    },
    runStatus: { fontSize: 11, fontWeight: "700" },
    runTime: { color: palette.textMuted, fontSize: 10.5 },
    stepBadgesRow: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
    stepBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 8,
      paddingVertical: 3,
      maxWidth: "100%",
    },
    stepDot: { width: 6, height: 6, borderRadius: 99 },
    stepBadgeText: { color: palette.textSecondary, fontSize: 10.5, fontWeight: "500", flexShrink: 1 },
  });
}
