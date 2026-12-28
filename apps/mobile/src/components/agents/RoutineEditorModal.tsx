import type { Agent, RoutineFlowLink, RoutineItem } from "@sapbot/contracts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileIcon } from "../MobileIcons";
import {
  confirmDestructiveAction,
  createAgentsSharedStyles,
  isAdminPinRequiredError,
  isAdminPinUnconfiguredError,
} from "./shared";

interface PendingHandoffDraft {
  localId: string;
  toAgentId: string;
  instruction: string;
}

interface RoutineEditorModalProps {
  visible: boolean;
  client: SapBotMobileClient | null;
  routine: RoutineItem | null;
  agents: Agent[];
  existingLinks: RoutineFlowLink[];
  hostShortLabel: string;
  onClose: () => void;
  onSaved: (routine: RoutineItem, isEdit: boolean) => Promise<void> | void;
  onLinksChanged: () => Promise<void> | void;
}

export function RoutineEditorModal({
  visible,
  client,
  routine,
  agents,
  existingLinks,
  hostShortLabel,
  onClose,
  onSaved,
  onLinksChanged,
}: RoutineEditorModalProps) {
  const palette = useHorizonPalette();
  const { strings, t, language } = useI18n();
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { sessionAdminPin, setSessionAdminPin } = useHost();

  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [scheduleMode, setScheduleMode] = useState<"interval" | "cron">("interval");
  const [intervalMinutes, setIntervalMinutes] = useState("60");
  const [cronExpression, setCronExpression] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [catchUpMissed, setCatchUpMissed] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPinPrompt, setNeedsPinPrompt] = useState(false);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);

  const [handoffToAgentId, setHandoffToAgentId] = useState("");
  const [handoffInstruction, setHandoffInstruction] = useState("");
  const [pendingHandoffs, setPendingHandoffs] = useState<PendingHandoffDraft[]>([]);
  const [handoffBusy, setHandoffBusy] = useState(false);

  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const saveBusySessionRef = useRef<number | null>(null);
  const handoffBusySessionRef = useRef<number | null>(null);
  const confirmedImpactSignatureRef = useRef<string | null>(null);
  const latestInitRef = useRef({ routine, agents });
  latestInitRef.current = { routine, agents };
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const tRef = useRef(t);
  tRef.current = t;
  const hostShortLabelRef = useRef(hostShortLabel);
  hostShortLabelRef.current = hostShortLabel;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const onLinksChangedRef = useRef(onLinksChanged);
  onLinksChangedRef.current = onLinksChanged;
  const setSessionAdminPinRef = useRef(setSessionAdminPin);
  setSessionAdminPinRef.current = setSessionAdminPin;

  const agentNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) map.set(a.id, a.name);
    return map;
  }, [agents]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      saveBusySessionRef.current = null;
      handoffBusySessionRef.current = null;
      confirmedImpactSignatureRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    sessionRef.current += 1;
    const session = sessionRef.current;
    saveBusySessionRef.current = null;
    handoffBusySessionRef.current = null;
    confirmedImpactSignatureRef.current = null;
    setSaving(false);
    setHandoffBusy(false);
    setError(null);
    setNeedsPinPrompt(false);
    setAdminPinConfigured(null);
    setHandoffInstruction("");
    setPendingHandoffs([]);
    if (!visible) return;

    const { routine: currentRoutine, agents: currentAgents } = latestInitRef.current;
    if (currentRoutine) {
      setName(currentRoutine.name);
      setAgentId(currentRoutine.agentId);
      setPrompt(currentRoutine.prompt);
      if (currentRoutine.cronExpression) {
        setScheduleMode("cron");
        setCronExpression(currentRoutine.cronExpression);
        setIntervalMinutes(String(currentRoutine.intervalMinutes || 60));
      } else {
        setScheduleMode("interval");
        setCronExpression("");
        setIntervalMinutes(String(currentRoutine.intervalMinutes || 60));
      }
      setEnabled(currentRoutine.enabled);
      setCatchUpMissed(currentRoutine.catchUpMissed !== false);
      const otherAgent = currentAgents.find((a) => a.id !== currentRoutine.agentId) ?? currentAgents[0];
      setHandoffToAgentId(otherAgent?.id ?? "");
    } else {
      setName("");
      const firstAgent = currentAgents[0];
      setAgentId(firstAgent?.id ?? "");
      setPrompt("");
      setScheduleMode("interval");
      setIntervalMinutes("60");
      setCronExpression("");
      setEnabled(false);
      setCatchUpMissed(true);
      const secondAgent = currentAgents.find((a) => a.id !== firstAgent?.id) ?? firstAgent;
      setHandoffToAgentId(secondAgent?.id ?? "");
    }
    if (client) {
      void client
        .getAdminPinStatus()
        .then((res) => {
          if (mountedRef.current && sessionRef.current === session) {
            setAdminPinConfigured(res.configured);
          }
        })
        .catch(() => {
          if (mountedRef.current && sessionRef.current === session) {
            setAdminPinConfigured(null);
          }
        });
    }
  }, [visible, client, routine?.id]);

  const routineLinks = useMemo(
    () => (routine ? existingLinks.filter((l) => l.routineId === routine.id) : []),
    [existingLinks, routine],
  );

  const handleAddHandoff = async () => {
    if (!handoffToAgentId) return;
    if (!routine) {
      setPendingHandoffs((prev) => [
        ...prev,
        {
          localId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          toAgentId: handoffToAgentId,
          instruction: handoffInstruction.trim(),
        },
      ]);
      setHandoffInstruction("");
      return;
    }
    const session = sessionRef.current;
    if (!client || handoffBusy || handoffBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    const activeRoutineId = routine.id;
    const activeFromAgentId = agentId || routine.agentId;
    const pin = sessionAdminPin.trim() || undefined;
    handoffBusySessionRef.current = session;
    setHandoffBusy(true);
    setError(null);
    try {
      await activeClient.createRoutineFlowLink(
        {
          routineId: activeRoutineId,
          fromAgentId: activeFromAgentId,
          toAgentId: handoffToAgentId,
          instruction: handoffInstruction.trim(),
        },
        pin,
      );
      if (!isCurrentSession()) return;
      if (pin) setSessionAdminPinRef.current(pin);
      setHandoffInstruction("");
      setNeedsPinPrompt(false);
      await onLinksChangedRef.current();
    } catch (err) {
      if (!isCurrentSession()) return;
      if (isAdminPinUnconfiguredError(err)) {
        setAdminPinConfigured(false);
        setNeedsPinPrompt(true);
        setError(tRef.current("hubAutomationPinUnset", { host: hostShortLabelRef.current }));
      } else if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
        setError(err instanceof Error ? err.message : stringsRef.current.hubRoutineHandoffFailed);
      } else {
        setError(err instanceof Error ? err.message : stringsRef.current.hubRoutineHandoffFailed);
      }
    } finally {
      if (handoffBusySessionRef.current === session) handoffBusySessionRef.current = null;
      if (isCurrentSession()) setHandoffBusy(false);
    }
  };

  const handleDeleteLink = async (linkId: string) => {
    const session = sessionRef.current;
    if (!client || handoffBusy || handoffBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    const pin = sessionAdminPin.trim() || undefined;
    handoffBusySessionRef.current = session;
    setHandoffBusy(true);
    setError(null);
    try {
      await activeClient.deleteRoutineFlowLink(linkId, pin);
      if (!isCurrentSession()) return;
      if (pin) setSessionAdminPinRef.current(pin);
      setNeedsPinPrompt(false);
      await onLinksChangedRef.current();
    } catch (err) {
      if (!isCurrentSession()) return;
      if (isAdminPinUnconfiguredError(err)) {
        setAdminPinConfigured(false);
        setNeedsPinPrompt(true);
        setError(tRef.current("hubAutomationPinUnset", { host: hostShortLabelRef.current }));
      } else if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
        setError(err instanceof Error ? err.message : stringsRef.current.hubRoutineHandoffFailed);
      } else {
        setError(err instanceof Error ? err.message : stringsRef.current.hubRoutineHandoffFailed);
      }
    } finally {
      if (handoffBusySessionRef.current === session) handoffBusySessionRef.current = null;
      if (isCurrentSession()) setHandoffBusy(false);
    }
  };

  const handleSaveRef = useRef<(pinOverride?: string, impactConfirmed?: boolean) => Promise<void>>(
    async () => {},
  );

  const handleSave = async (pinOverride?: string, impactConfirmed = false) => {
    const session = sessionRef.current;
    if (!client || saving || saveBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    const activeRoutine = routine;
    const activePendingHandoffs = pendingHandoffs;
    const trimmedName = name.trim();
    const trimmedPrompt = prompt.trim();
    const trimmedInterval = intervalMinutes.trim();
    const parsedInterval = /^\d+$/.test(trimmedInterval) ? Number.parseInt(trimmedInterval, 10) : Number.NaN;
    const trimmedCron = cronExpression.trim();

    if (!trimmedName) {
      setError(strings.hubRoutineValidationName);
      return;
    }
    if (!agentId) {
      setError(strings.hubRoutineValidationAgent);
      return;
    }
    if (!trimmedPrompt) {
      setError(strings.hubRoutineValidationPrompt);
      return;
    }
    if (scheduleMode === "interval") {
      if (!Number.isFinite(parsedInterval) || parsedInterval < 1 || parsedInterval > 43_200) {
        setError(strings.hubRoutineValidationInterval);
        return;
      }
    } else if (!trimmedCron) {
      setError(strings.hubRoutineValidationCron);
      return;
    }

    const nextInterval =
      scheduleMode === "interval" ? parsedInterval : (activeRoutine?.intervalMinutes ?? 60);
    const nextCron = scheduleMode === "cron" ? trimmedCron : null;
    const activatingOrChangingActiveRoutine =
      enabled &&
      (!activeRoutine?.enabled ||
        agentId !== activeRoutine.agentId ||
        trimmedPrompt !== activeRoutine.prompt ||
        nextInterval !== activeRoutine.intervalMinutes ||
        nextCron !== (activeRoutine.cronExpression ?? null));

    const impactSignature = JSON.stringify({
      routineId: activeRoutine?.id ?? null,
      agentId,
      name: trimmedName,
      prompt: trimmedPrompt,
      intervalMinutes: nextInterval,
      cronExpression: nextCron,
      handoffs: activePendingHandoffs.map(({ toAgentId, instruction }) => ({ toAgentId, instruction })),
    });
    const hasConfirmedCurrentImpact =
      impactConfirmed || confirmedImpactSignatureRef.current === impactSignature;

    if (activatingOrChangingActiveRoutine && !hasConfirmedCurrentImpact) {
      saveBusySessionRef.current = session;
      setSaving(true);
      setError(null);
      try {
        const preview = await activeClient.previewRoutineImpactDraft({
          routineId: activeRoutine?.id,
          agentId,
          name: trimmedName,
          prompt: trimmedPrompt,
          intervalMinutes: nextInterval,
          cronExpression: nextCron,
        });
        if (!isCurrentSession()) return;
        const pendingNames = activePendingHandoffs.map(
          (draft) => agentNameMap.get(draft.toAgentId) ?? draft.toAgentId,
        );
        const handoffNames = [...preview.downstreamHandoffs.map((h) => h.toAgentName), ...pendingNames];
        const lines = [
          `${preview.agentName} (${preview.agentPermissionMode}) · ${preview.scheduleSummary}`,
          `Impact: ${preview.impactLevel.toUpperCase()} · Host: ${preview.requiredHost}`,
          `Tools: ${preview.inferredToolNeeds.join(", ")}`,
          ...(handoffNames.length > 0 ? [`Handoffs: ${handoffNames.join(", ")}`] : []),
          ...(preview.nonInteractiveWarnings.length > 0
            ? [`Warnings: ${preview.nonInteractiveWarnings.join("; ")}`]
            : []),
        ];
        if (saveBusySessionRef.current === session) saveBusySessionRef.current = null;
        setSaving(false);
        confirmDestructiveAction({
          title: `Activate "${preview.routineName}"?`,
          message: lines.join("\n"),
          cancelLabel: stringsRef.current.cancel,
          confirmLabel: stringsRef.current.hubRoutineEnabledLabel,
          onConfirm: () => {
            if (!isCurrentSession()) return;
            confirmedImpactSignatureRef.current = impactSignature;
            void handleSaveRef.current(pinOverride, true);
          },
        });
        return;
      } catch (err) {
        if (saveBusySessionRef.current === session) saveBusySessionRef.current = null;
        if (!isCurrentSession()) return;
        setSaving(false);
        setError(err instanceof Error ? err.message : stringsRef.current.hubRoutineSaveFailed);
        return;
      }
    }

    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    saveBusySessionRef.current = session;
    setSaving(true);
    setError(null);
    try {
      let savedRoutine: RoutineItem | null = null;
      if (activeRoutine) {
        savedRoutine = await activeClient.updateRoutine(
          activeRoutine.id,
          {
            agentId,
            name: trimmedName,
            prompt: trimmedPrompt,
            intervalMinutes: nextInterval,
            cronExpression: nextCron,
            enabled,
            catchUpMissed,
          },
          effectivePin,
        );
      } else {
        savedRoutine = await activeClient.createRoutine(
          {
            agentId,
            name: trimmedName,
            prompt: trimmedPrompt,
            intervalMinutes: nextInterval,
            cronExpression: nextCron,
            enabled,
            catchUpMissed,
            handoffs: activePendingHandoffs.map(({ toAgentId, instruction }) => ({ toAgentId, instruction })),
          },
          effectivePin,
        );
      }
      if (!isCurrentSession()) return;
      if (effectivePin) {
        setSessionAdminPinRef.current(effectivePin);
      }
      setNeedsPinPrompt(false);
      if (savedRoutine) {
        await onSavedRef.current(savedRoutine, Boolean(activeRoutine));
      }
      if (!isCurrentSession()) return;
      if (activePendingHandoffs.length > 0) {
        await onLinksChangedRef.current();
      }
      if (!isCurrentSession()) return;
      onCloseRef.current();
    } catch (err) {
      if (!isCurrentSession()) return;
      if (isAdminPinUnconfiguredError(err)) {
        setAdminPinConfigured(false);
        setNeedsPinPrompt(true);
        setError(tRef.current("hubAutomationPinUnset", { host: hostShortLabelRef.current }));
      } else if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
        setError(err instanceof Error ? err.message : stringsRef.current.hubRoutineSaveFailed);
      } else {
        setError(err instanceof Error ? err.message : stringsRef.current.hubRoutineSaveFailed);
      }
    } finally {
      if (saveBusySessionRef.current === session) saveBusySessionRef.current = null;
      if (isCurrentSession()) setSaving(false);
    }
  };
  handleSaveRef.current = handleSave;

  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={shared.agentTopRow}>
          <Text style={shared.modalTitle}>
            {routine ? strings.hubRoutineModalEditTitle : strings.hubRoutineModalNewTitle}
          </Text>
          <Pressable hitSlop={10} onPress={onClose}>
            <Text style={shared.closeText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      <Text style={shared.modalLabel}>{strings.hubRoutineNameLabel}</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        maxLength={120}
        placeholder={strings.hubRoutineNamePlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={shared.modalInput}
      />

      {agents.length > 0 ? (
        <>
          <Text style={shared.modalLabel}>{strings.hubRoutineAgentLabel}</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 6 }}
          >
            {agents.map((a) => {
              const active = agentId === a.id;
              return (
                <Pressable
                  key={a.id}
                  onPress={() => setAgentId(a.id)}
                  style={[shared.modalChip, active && shared.modalChipActive]}
                >
                  <Text style={[shared.modalChipText, active && shared.modalChipTextActive]}>{a.name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      ) : null}

      <ExpandableTextArea
        label={strings.hubRoutinePromptLabel}
        modalTitle={strings.hubRoutinePromptLabel}
        minHeight={88}
        value={prompt}
        onChangeText={setPrompt}
        placeholder={strings.hubRoutinePromptPlaceholder}
      />

      <Text style={shared.modalLabel}>{strings.hubRoutineScheduleTypeLabel}</Text>
      <View style={styles.rowGap}>
        {(
          [
            { id: "interval", label: strings.hubRoutineScheduleInterval },
            { id: "cron", label: strings.hubRoutineScheduleCron },
          ] as const
        ).map((mode) => {
          const active = scheduleMode === mode.id;
          return (
            <Pressable
              key={mode.id}
              onPress={() => setScheduleMode(mode.id)}
              style={[shared.modalChip, active && shared.modalChipActive]}
            >
              <Text style={[shared.modalChipText, active && shared.modalChipTextActive]}>{mode.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {scheduleMode === "interval" ? (
        <>
          <Text style={shared.modalLabel}>{strings.hubRoutineIntervalLabel}</Text>
          <TextInput
            value={intervalMinutes}
            onChangeText={setIntervalMinutes}
            keyboardType="number-pad"
            placeholder="60"
            placeholderTextColor={palette.textSubtle}
            style={shared.modalInput}
          />
        </>
      ) : (
        <>
          <Text style={shared.modalLabel}>{strings.hubRoutineCronLabel}</Text>
          <TextInput
            value={cronExpression}
            onChangeText={setCronExpression}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={strings.hubRoutineCronPlaceholder}
            placeholderTextColor={palette.textSubtle}
            style={shared.modalInput}
          />
        </>
      )}

      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>{strings.hubRoutineActiveSwitchLabel}</Text>
        <Switch
          value={enabled}
          onValueChange={setEnabled}
          trackColor={{ false: palette.borderStrong, true: palette.emerald }}
          thumbColor="#FFFFFF"
        />
      </View>

      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>{strings.hubRoutineCatchUpSwitchLabel}</Text>
        <Switch
          value={catchUpMissed}
          onValueChange={setCatchUpMissed}
          trackColor={{ false: palette.borderStrong, true: palette.emerald }}
          thumbColor="#FFFFFF"
        />
      </View>

      {/* Routine Flow Handoffs */}
      <View style={styles.handoffCard}>
        <Text style={shared.modalLabel}>{strings.hubRoutineHandoffsSection}</Text>
        {routine ? (
          routineLinks.length > 0 ? (
            routineLinks.map((link) => (
              <View key={link.id} style={styles.handoffRow}>
                <View style={shared.flexOne}>
                  <Text style={styles.handoffTitle} numberOfLines={1}>
                    → {agentNameMap.get(link.toAgentId) ?? link.toAgentId}
                  </Text>
                  {link.instruction ? (
                    <Text style={shared.cardSub} numberOfLines={2}>
                      {link.instruction}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  disabled={handoffBusy}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`${language === "id" ? "Hapus hubungan ke" : "Remove handoff to"} ${agentNameMap.get(link.toAgentId) ?? link.toAgentId}`}
                  onPress={() => void handleDeleteLink(link.id)}
                  style={shared.dangerPillBtn}
                >
                  <MobileIcon name="trash" size={11} color={palette.danger} />
                </Pressable>
              </View>
            ))
          ) : (
            <Text style={shared.cardSub}>{strings.hubRoutineHandoffEmpty}</Text>
          )
        ) : pendingHandoffs.length > 0 ? (
          pendingHandoffs.map((draft) => (
            <View key={draft.localId} style={styles.handoffRow}>
              <View style={shared.flexOne}>
                <Text style={styles.handoffTitle} numberOfLines={1}>
                  → {agentNameMap.get(draft.toAgentId) ?? draft.toAgentId}
                </Text>
                {draft.instruction ? (
                  <Text style={shared.cardSub} numberOfLines={2}>
                    {draft.instruction}
                  </Text>
                ) : null}
              </View>
              <Pressable
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`${language === "id" ? "Hapus hubungan ke" : "Remove handoff to"} ${agentNameMap.get(draft.toAgentId) ?? draft.toAgentId}`}
                onPress={() =>
                  setPendingHandoffs((prev) => prev.filter((item) => item.localId !== draft.localId))
                }
                style={shared.dangerPillBtn}
              >
                <MobileIcon name="trash" size={11} color={palette.danger} />
              </Pressable>
            </View>
          ))
        ) : (
          <Text style={shared.cardSub}>{strings.hubRoutineHandoffEmpty}</Text>
        )}

        {agents.length > 0 ? (
          <View style={{ gap: 6, marginTop: 4 }}>
            <Text style={shared.cardSub}>{strings.hubRoutineHandoffToLabel}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 6 }}
            >
              {agents.map((a) => {
                const active = handoffToAgentId === a.id;
                return (
                  <Pressable
                    key={a.id}
                    onPress={() => setHandoffToAgentId(a.id)}
                    style={[shared.modalChip, active && shared.modalChipActive]}
                  >
                    <Text style={[shared.modalChipText, active && shared.modalChipTextActive]}>{a.name}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={shared.inlineComposer}>
              <TextInput
                value={handoffInstruction}
                onChangeText={setHandoffInstruction}
                placeholder={strings.hubRoutineHandoffInstructionPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={shared.inlineInput}
              />
              <Pressable
                disabled={handoffBusy || !handoffToAgentId}
                onPress={() => void handleAddHandoff()}
                style={[shared.secondaryPillBtn, (handoffBusy || !handoffToAgentId) && { opacity: 0.45 }]}
              >
                <Text style={shared.secondaryPillText}>{strings.hubRoutineHandoffAddBtn}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      {needsPinPrompt ? (
        <View style={shared.pinGateCard}>
          <Text style={shared.pinGateTitle}>
            {t("hubAutomationInlinePinTitle", { host: hostShortLabel })}
          </Text>
          {adminPinConfigured === false ? (
            <Text style={shared.pinGateWarn}>{t("hubAutomationPinUnset", { host: hostShortLabel })}</Text>
          ) : (
            <>
              <Text style={shared.cardSub}>{strings.hubAutomationInlinePinSub}</Text>
              <BiometricRemotePinButton
                disabled={saving || handoffBusy}
                onUnlocked={(unlockedPin) => {
                  setSessionAdminPin(unlockedPin);
                  setError(null);
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={setSessionAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder={strings.hubPinRangePlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={shared.modalInput}
              />
            </>
          )}
        </View>
      ) : null}

      {error ? <Text style={shared.errorText}>{error}</Text> : null}

      <Pressable
        disabled={saving || (needsPinPrompt && adminPinConfigured === false)}
        onPress={() => void handleSave()}
        style={[
          shared.createSubmitBtn,
          (saving || (needsPinPrompt && adminPinConfigured === false)) && { opacity: 0.45 },
        ]}
      >
        <Text style={shared.createSubmitText}>
          {saving ? strings.saving : needsPinPrompt ? strings.hubSaveWithPinBtn : strings.save}
        </Text>
      </Pressable>
    </KeyboardSheetModal>
  );
}

function createStyles(palette: HorizonPalette) {
  return StyleSheet.create({
    rowGap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingVertical: 4,
    },
    switchLabel: { color: palette.text, fontSize: 13, fontWeight: "600", flex: 1 },
    handoffCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 10,
      gap: 6,
    },
    handoffRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      borderRadius: 8,
      backgroundColor: palette.card,
      borderWidth: 1,
      borderColor: palette.border,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    handoffTitle: { color: palette.sky, fontSize: 12, fontWeight: "600" },
  });
}
