import type { Agent, Workflow, WorkflowStep } from "@sapbot/contracts";
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
import { useI18n } from "../../i18n";
import { type HorizonPalette, useHorizonPalette } from "../../theme";
import { buildLinearWorkflowGraph } from "../../utils/workflowGraph";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileIcon } from "../MobileIcons";
import { createAgentsSharedStyles, isAdminPinRequiredError, isAdminPinUnconfiguredError } from "./shared";

interface WorkflowEditorModalProps {
  visible: boolean;
  client: SapBotMobileClient | null;
  workflow: Workflow | null;
  agents: Agent[];
  hostShortLabel: string;
  onClose: () => void;
  onSaved: (workflow: Workflow, isEdit: boolean) => Promise<void> | void;
}

function makeEmptyStep(agents: Agent[], index: number): WorkflowStep {
  return {
    id: `step-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    agentId: agents[0]?.id ?? "",
    promptTemplate: "{{input}}",
  };
}

function hydrateStepsFromWorkflow(workflow: Workflow, agents: Agent[]): WorkflowStep[] {
  if (workflow.steps.length > 0) {
    return workflow.steps.map((s) => ({ ...s }));
  }
  const runnableNodes = workflow.nodes.filter(
    (n) => n.kind === "agent" || n.kind === "prompt" || n.kind === "llm",
  );
  if (runnableNodes.length > 0) {
    return runnableNodes.map((n) => ({
      id: n.id,
      name: n.title,
      agentId: n.agentId || agents[0]?.id || "",
      promptTemplate: n.promptTemplate || "{{input}}",
    }));
  }
  return [makeEmptyStep(agents, 1)];
}

export function WorkflowEditorModal({
  visible,
  client,
  workflow,
  agents,
  hostShortLabel,
  onClose,
  onSaved,
}: WorkflowEditorModalProps) {
  const palette = useHorizonPalette();
  const { strings, t, language } = useI18n();
  // Only linear, uncustomized graphs can be round-tripped by the step editor.
  const complex =
    !!workflow?.nodes.length &&
    (workflow.nodes.some(
      (n, i) =>
        n.kind !== "agent" ||
        n.model ||
        n.providerId ||
        n.scheduleCron ||
        n.outputTargetId ||
        n.conditionExpr ||
        n.id !== workflow.steps[i]?.id,
    ) ||
      workflow.edges.length !== workflow.nodes.length - 1 ||
      workflow.edges.some(
        (e, i) =>
          e.branch !== "always" ||
          e.fromNodeId !== workflow.nodes[i]?.id ||
          e.toNodeId !== workflow.nodes[i + 1]?.id,
      ));
  const shared = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { sessionAdminPin, setSessionAdminPin } = useHost();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [webhookSlug, setWebhookSlug] = useState("");
  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [stepsDirty, setStepsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPinPrompt, setNeedsPinPrompt] = useState(false);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    if (!visible) return;
    setError(null);
    setNeedsPinPrompt(false);
    setStepsDirty(false);
    if (workflow) {
      setName(workflow.name);
      setDescription(workflow.description);
      setWebhookSlug(workflow.webhookSlug ?? "");
      setSteps(hydrateStepsFromWorkflow(workflow, agents));
    } else {
      setName("");
      setDescription("");
      setWebhookSlug("");
      setSteps([makeEmptyStep(agents, 1)]);
    }
    if (client) {
      void client
        .getAdminPinStatus()
        .then((res) => setAdminPinConfigured(res.configured))
        .catch(() => setAdminPinConfigured(null));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, workflow?.id]);

  const updateStep = (idx: number, patch: Partial<WorkflowStep>) => {
    setStepsDirty(true);
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const moveStep = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= steps.length) return;
    setStepsDirty(true);
    setSteps((prev) => {
      const copy = [...prev];
      const current = copy[idx];
      const target = copy[nextIdx];
      if (!current || !target) return prev;
      copy[idx] = target;
      copy[nextIdx] = current;
      return copy;
    });
  };

  const removeStep = (idx: number) => {
    if (steps.length <= 1) return;
    setStepsDirty(true);
    setSteps((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async (pinOverride?: string) => {
    if (!client || saving) return;
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    const trimmedSlug = webhookSlug.trim();

    if (!trimmedName) {
      setError(strings.hubWorkflowValidationName);
      return;
    }
    if (trimmedSlug && !/^[a-z0-9-_]+$/i.test(trimmedSlug)) {
      setError(strings.hubWorkflowValidationSlug);
      return;
    }

    const cleanedSteps = steps.map((s) => ({
      ...s,
      name: s.name.trim(),
      promptTemplate: s.promptTemplate.trim(),
    }));
    const validSteps =
      cleanedSteps.length > 0 &&
      cleanedSteps.every((s) => s.name.length > 0 && s.agentId.length > 0 && s.promptTemplate.length > 0);
    if (!complex && !validSteps) {
      setError(strings.hubWorkflowValidationSteps);
      return;
    }

    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    setSaving(true);
    setError(null);
    try {
      const { nodes, edges } = buildLinearWorkflowGraph(cleanedSteps);
      const shouldPreserveCustomGraph =
        Boolean(workflow) && (complex || !stepsDirty) && (workflow?.nodes.length ?? 0) > 0;

      const saved = workflow
        ? await client.updateWorkflow(
            workflow.id,
            {
              name: trimmedName,
              description: trimmedDesc,
              webhookSlug: trimmedSlug || null,
              ...(shouldPreserveCustomGraph ? {} : { steps: cleanedSteps, nodes, edges }),
            },
            effectivePin,
          )
        : await client.createWorkflow(
            {
              name: trimmedName,
              description: trimmedDesc,
              webhookSlug: trimmedSlug || null,
              steps: cleanedSteps,
              nodes,
              edges,
            },
            effectivePin,
          );

      if (effectivePin) {
        setSessionAdminPin(effectivePin);
      }
      setNeedsPinPrompt(false);
      if (saved) {
        await onSaved(saved, Boolean(workflow));
      }
      onClose();
    } catch (err) {
      if (isAdminPinUnconfiguredError(err)) {
        setAdminPinConfigured(false);
        setNeedsPinPrompt(true);
        setError(t("hubAutomationPinUnset", { host: hostShortLabel }));
      } else if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
        setError(err instanceof Error ? err.message : strings.hubWorkflowSaveFailed);
      } else {
        setError(err instanceof Error ? err.message : strings.hubWorkflowSaveFailed);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={shared.agentTopRow}>
          <Text style={shared.modalTitle}>
            {workflow ? strings.hubWorkflowModalEditTitle : strings.hubWorkflowModalNewTitle}
          </Text>
          <Pressable hitSlop={10} onPress={onClose}>
            <Text style={shared.closeText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      <Text style={shared.modalLabel}>{strings.hubWorkflowNameLabel}</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        maxLength={120}
        placeholder={strings.hubWorkflowNamePlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={shared.modalInput}
      />

      <Text style={shared.modalLabel}>{strings.hubWorkflowDescLabel}</Text>
      <TextInput
        value={description}
        onChangeText={setDescription}
        maxLength={500}
        placeholder={strings.hubWorkflowDescPlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={shared.modalInput}
      />

      <Text style={shared.modalLabel}>{strings.hubWorkflowWebhookSlugLabel}</Text>
      <TextInput
        value={webhookSlug}
        onChangeText={setWebhookSlug}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={80}
        placeholder={strings.hubWorkflowWebhookSlugPlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={shared.modalInput}
      />

      {complex ? (
        <Text style={shared.cardSub}>
          {language === "id"
            ? "Langkah dan cabang alur ini hanya dapat diedit di desktop. Nama serta deskripsi tetap bisa diubah."
            : "Edit this graph on desktop. You can still change its name and description here."}
        </Text>
      ) : (
        <>
          <View style={shared.agentTopRow}>
            <Text style={shared.modalLabel}>{t("hubWorkflowStepsLabel", { count: steps.length })}</Text>
            <Pressable
              onPress={() => {
                setStepsDirty(true);
                setSteps((prev) => [...prev, makeEmptyStep(agents, prev.length + 1)]);
              }}
              style={shared.newBotPill}
            >
              <MobileIcon name="plus" size={11} color={palette.text} />
              <Text style={shared.newBotPillText}>{strings.hubWorkflowAddStepBtn}</Text>
            </Pressable>
          </View>

          {steps.map((step, idx) => (
            <View key={step.id} style={styles.stepCard}>
              <View style={shared.agentTopRow}>
                <Text style={styles.stepHeader}>{t("hubWorkflowStepTitle", { index: idx + 1 })}</Text>
                <View style={styles.stepControls}>
                  {idx > 0 ? (
                    <Pressable onPress={() => moveStep(idx, -1)} style={shared.secondaryPillBtn}>
                      <Text style={shared.secondaryPillText}>{strings.hubWorkflowStepMoveUp}</Text>
                    </Pressable>
                  ) : null}
                  {idx < steps.length - 1 ? (
                    <Pressable onPress={() => moveStep(idx, 1)} style={shared.secondaryPillBtn}>
                      <Text style={shared.secondaryPillText}>{strings.hubWorkflowStepMoveDown}</Text>
                    </Pressable>
                  ) : null}
                  {steps.length > 1 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${language === "id" ? "Hapus langkah" : "Delete step"} ${idx + 1} ${step.name}`}
                      onPress={() => removeStep(idx)}
                      style={shared.dangerPillBtn}
                    >
                      <MobileIcon name="trash" size={11} color={palette.danger} />
                    </Pressable>
                  ) : null}
                </View>
              </View>

              <TextInput
                value={step.name}
                onChangeText={(txt) => updateStep(idx, { name: txt })}
                maxLength={120}
                placeholder={strings.hubWorkflowStepNamePlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={shared.modalInput}
              />

              {agents.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ gap: 6 }}
                >
                  {agents.map((a) => {
                    const active = step.agentId === a.id;
                    return (
                      <Pressable
                        key={a.id}
                        onPress={() => updateStep(idx, { agentId: a.id })}
                        style={[shared.modalChip, active && shared.modalChipActive]}
                      >
                        <Text style={[shared.modalChipText, active && shared.modalChipTextActive]}>
                          {a.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              <ExpandableTextArea
                label={strings.hubWorkflowStepPromptPlaceholder}
                modalTitle={step.name || strings.hubWorkflowStepPromptPlaceholder}
                minHeight={80}
                monospace
                value={step.promptTemplate}
                onChangeText={(txt) => updateStep(idx, { promptTemplate: txt })}
                placeholder={strings.hubWorkflowStepPromptPlaceholder}
              />
            </View>
          ))}
        </>
      )}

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
                disabled={saving}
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
    stepCard: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      padding: 10,
      gap: 8,
    },
    stepHeader: { color: palette.text, fontSize: 12.5, fontWeight: "700" },
    stepControls: { flexDirection: "row", alignItems: "center", gap: 6 },
  });
}
