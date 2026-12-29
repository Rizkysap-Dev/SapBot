import {
  type Agent,
  type BotShape,
  formatModelDisplayName,
  type PersonalSettings,
  type ProviderAvailability,
} from "@sapbot/contracts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import type { MobileTranslator, SapBotMobileStrings } from "../../i18n";
import type { SettingsStyles } from "../../styles/settingsStyles";
import { type HorizonPalette, MOBILE_ACCENT_HEX } from "../../theme";
import { isAdminPinRequiredError, isAdminPinUnconfiguredError } from "../agents/shared";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { MobileBotAvatar } from "../MobileBotAvatar";
import { MotionEntrance, MotionPressable, triggerHaptic } from "../MobileMotion";
import { SpectralHorizonMobile } from "../SpectralHorizonMobile";
import { HorizonSwitch } from "./HorizonSwitch";

const SETTINGS_BOT_SHAPES: Array<{
  id: BotShape;
  labelKey: keyof SapBotMobileStrings;
  fallbackLabel: string;
}> = [
  { id: "bulat", labelKey: "settingsBotShapeRound", fallbackLabel: "Round*" },
  { id: "squircle", labelKey: "settingsBotShapeSquircle", fallbackLabel: "Squircle" },
  { id: "heksagon", labelKey: "settingsBotShapeHexagon", fallbackLabel: "Hex" },
  { id: "awan", labelKey: "settingsBotShapeCloud", fallbackLabel: "Cloud" },
  { id: "antena", labelKey: "settingsBotShapeAntenna", fallbackLabel: "Antenna" },
];

const SETTINGS_COLOR_SWATCHES = [
  "#F8FAFC",
  "#33394F",
  "#3B9EFF",
  "#FF4D8D",
  "#2CE58B",
  "#FF9829",
  "#A67BFF",
  "#29E0D4",
  "#FACC15",
  "#FF5468",
];

export function BotStyleConfigSection({
  client,
  agents,
  providers,
  personalSettings,
  adminPinConfigured,
  sessionAdminPin,
  botStyleNotice,
  palette,
  strings,
  styles,
  t,
  onSetProviders,
  onSetBotStyleNotice,
  onSetSessionAdminPin,
  onUpdatePersonalSettings,
  onRefreshAgents,
}: {
  client: SapBotMobileClient | null;
  agents: Agent[];
  providers: ProviderAvailability[];
  personalSettings: PersonalSettings | null;
  adminPinConfigured: boolean | null;
  sessionAdminPin: string;
  botStyleNotice: string | null;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  t: MobileTranslator;
  onSetProviders: (providers: ProviderAvailability[]) => void;
  onSetBotStyleNotice: (notice: string | null) => void;
  onSetSessionAdminPin: (pin: string) => void;
  onUpdatePersonalSettings: (patch: Partial<PersonalSettings>) => Promise<PersonalSettings | null>;
  onRefreshAgents: () => Promise<void>;
}) {
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [providerDraft, setProviderDraft] = useState("");
  const [modelDraft, setModelDraft] = useState("");
  const [modelQuery, setModelQuery] = useState("");
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [promptDraft, setPromptDraft] = useState("");
  const [savingAgentConfig, setSavingAgentConfig] = useState(false);
  const [showAgentPinPrompt, setShowAgentPinPrompt] = useState(false);

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const refreshBusySessionRef = useRef<number | null>(null);
  const saveBusySessionRef = useRef<number | null>(null);
  const targetAgentIdRef = useRef<string | null>(null);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const tRef = useRef(t);
  tRef.current = t;
  const onSetProvidersRef = useRef(onSetProviders);
  onSetProvidersRef.current = onSetProviders;
  const onSetBotStyleNoticeRef = useRef(onSetBotStyleNotice);
  onSetBotStyleNoticeRef.current = onSetBotStyleNotice;
  const onSetSessionAdminPinRef = useRef(onSetSessionAdminPin);
  onSetSessionAdminPinRef.current = onSetSessionAdminPin;
  const onUpdatePersonalSettingsRef = useRef(onUpdatePersonalSettings);
  onUpdatePersonalSettingsRef.current = onUpdatePersonalSettings;
  const onRefreshAgentsRef = useRef(onRefreshAgents);
  onRefreshAgentsRef.current = onRefreshAgents;

  const targetAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) ?? agents[0] ?? null,
    [agents, selectedAgentId],
  );
  targetAgentIdRef.current = targetAgent?.id ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      refreshBusySessionRef.current = null;
      saveBusySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    refreshBusySessionRef.current = null;
    saveBusySessionRef.current = null;
    setSelectedAgentId(null);
    setProviderDraft("");
    setModelDraft("");
    setModelQuery("");
    setRefreshingProviders(false);
    setPromptDraft("");
    setSavingAgentConfig(false);
    setShowAgentPinPrompt(false);
  }, [client]);

  useEffect(() => {
    setProviderDraft(targetAgent?.providerId ?? "");
    setModelDraft(targetAgent?.model ?? "");
    setModelQuery("");
    setPromptDraft(targetAgent?.systemPrompt ?? "");
    setShowAgentPinPrompt(false);
  }, [client, targetAgent?.id, targetAgent?.providerId, targetAgent?.model, targetAgent?.systemPrompt]);

  const activeShape: BotShape = targetAgent?.avatarShape ?? personalSettings?.defaultBotShape ?? "bulat";
  const activeBotColor =
    targetAgent?.chatColor || MOBILE_ACCENT_HEX[targetAgent?.accent ?? "sky"] || "#3B9EFF";
  const effectiveProviderId = providerDraft || targetAgent?.providerId || "";
  const targetProvider = targetAgent ? (providers.find((p) => p.id === effectiveProviderId) ?? null) : null;

  const filteredTargetModels = (() => {
    const rawModels = targetProvider?.models ?? [];
    const items = rawModels.map((id) => ({
      id,
      label: formatModelDisplayName(
        targetProvider?.id ?? effectiveProviderId,
        id,
        rawModels,
        targetProvider?.modelLabels,
      ),
    }));
    const q = modelQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.id.toLowerCase().includes(q) || item.label.toLowerCase().includes(q));
  })();

  const handleRefreshProviders = async () => {
    const session = hostSessionRef.current;
    if (!client || refreshingProviders || refreshBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    refreshBusySessionRef.current = session;
    onSetBotStyleNoticeRef.current(null);
    setRefreshingProviders(true);
    try {
      const fresh = await client.listProviders(true);
      if (!isCurrentSession()) return;
      if (fresh.length > 0) {
        onSetProvidersRef.current(fresh);
        const match = fresh.find((p) => p.id === effectiveProviderId);
        if (match) {
          onSetBotStyleNoticeRef.current(
            `${match.displayName}: ${match.models.length} model (${match.modelSource === "live" ? stringsRef.current.settingsProviderLiveTag : stringsRef.current.settingsProviderCatalogTag}).`,
          );
        }
      }
    } catch (err) {
      if (!isCurrentSession()) return;
      onSetBotStyleNoticeRef.current(
        err instanceof Error ? err.message : stringsRef.current.settingsRefreshModelsFailed,
      );
    } finally {
      if (refreshBusySessionRef.current === session) refreshBusySessionRef.current = null;
      if (isCurrentSession()) setRefreshingProviders(false);
    }
  };

  const handleSelectBotShape = async (shape: BotShape) => {
    const session = hostSessionRef.current;
    if (!client) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    const agent = targetAgent;
    onSetBotStyleNoticeRef.current(null);
    try {
      await onUpdatePersonalSettingsRef.current({ defaultBotShape: shape });
      if (!isCurrentSession()) return;
      if (agent) {
        await client.updateAgent(agent.id, { avatarShape: shape });
        if (!isCurrentSession()) return;
        await onRefreshAgentsRef.current();
        if (!isCurrentSession()) return;
        onSetBotStyleNoticeRef.current(
          tRef.current("settingsShapeUpdatedAgent", { name: agent.name, shape }),
        );
      } else {
        onSetBotStyleNoticeRef.current(tRef.current("settingsShapeUpdatedDefault", { shape }));
      }
    } catch (err) {
      if (!isCurrentSession()) return;
      onSetBotStyleNoticeRef.current(
        err instanceof Error ? err.message : stringsRef.current.settingsShapeUpdateFailed,
      );
    }
  };

  const handleSelectBotColor = async (hex: string) => {
    const session = hostSessionRef.current;
    if (!client) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    const agent = targetAgent;
    onSetBotStyleNoticeRef.current(null);
    if (!agent) {
      onSetBotStyleNoticeRef.current(stringsRef.current.settingsSelectAgentFirstForColor);
      return;
    }
    try {
      await client.updateAgent(agent.id, { chatColor: hex });
      if (!isCurrentSession()) return;
      await onRefreshAgentsRef.current();
      if (!isCurrentSession()) return;
      onSetBotStyleNoticeRef.current(tRef.current("settingsColorUpdated", { name: agent.name }));
    } catch (err) {
      if (!isCurrentSession()) return;
      onSetBotStyleNoticeRef.current(
        err instanceof Error ? err.message : stringsRef.current.settingsColorUpdateFailed,
      );
    }
  };

  const handleSaveAgentConfig = async (pinOverride?: string) => {
    const session = hostSessionRef.current;
    if (!client || !targetAgent || saveBusySessionRef.current === session) return;
    const agentId = targetAgent.id;
    const agentName = targetAgent.name;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    const isCurrentTarget = () => isCurrentSession() && targetAgentIdRef.current === agentId;
    const isFullAccessPromptEdit =
      targetAgent.permissionMode === "full-access" && promptDraft !== targetAgent.systemPrompt;
    const isPrivilegedProviderSwitch =
      Boolean(providerDraft) &&
      providerDraft !== targetAgent.providerId &&
      (providerDraft === "custom-acp" ||
        providerDraft.startsWith("custom:") ||
        providerDraft.startsWith("acp:"));
    const pinToUse = pinOverride?.trim() || sessionAdminPin.trim() || undefined;

    if ((isFullAccessPromptEdit || isPrivilegedProviderSwitch) && adminPinConfigured === true && !pinToUse) {
      setShowAgentPinPrompt(true);
      onSetBotStyleNoticeRef.current(
        isFullAccessPromptEdit
          ? stringsRef.current.settingsFullAccessPromptNeedPin
          : stringsRef.current.settingsPrivilegedProviderNeedPin,
      );
      triggerHaptic("warning");
      return;
    }

    saveBusySessionRef.current = session;
    setSavingAgentConfig(true);
    onSetBotStyleNoticeRef.current(null);
    try {
      await client.updateAgent(
        agentId,
        {
          ...(providerDraft ? { providerId: providerDraft } : {}),
          model: modelDraft.trim(),
          systemPrompt: promptDraft,
        },
        pinToUse,
      );
      if (!isCurrentSession()) return;
      if (pinToUse) {
        onSetSessionAdminPinRef.current(pinToUse);
      }
      if (isCurrentTarget()) {
        setShowAgentPinPrompt(false);
      }
      await onRefreshAgentsRef.current();
      if (!isCurrentSession()) return;
      onSetBotStyleNoticeRef.current(tRef.current("settingsAgentConfigSaved", { name: agentName }));
      triggerHaptic("success");
    } catch (err) {
      if (!isCurrentSession()) return;
      const message = err instanceof Error ? err.message : stringsRef.current.settingsAgentConfigFailed;
      if (isAdminPinUnconfiguredError(err)) {
        if (isCurrentTarget()) setShowAgentPinPrompt(false);
        onSetBotStyleNoticeRef.current(message);
      } else if (isAdminPinRequiredError(err)) {
        if (isCurrentTarget()) {
          setShowAgentPinPrompt(true);
          onSetBotStyleNoticeRef.current(stringsRef.current.settingsAgentPinRequired403);
        }
      } else if (isCurrentTarget()) {
        onSetBotStyleNoticeRef.current(message);
      }
      triggerHaptic("error");
    } finally {
      if (saveBusySessionRef.current === session) saveBusySessionRef.current = null;
      if (isCurrentSession()) setSavingAgentConfig(false);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>{strings.settingsBotStyleEyebrow}</Text>
        <Text style={[styles.muted, styles.rowMetaShrink]} numberOfLines={1}>
          {t("settingsDefaultShapePrefix", { shape: activeShape })}
        </Text>
      </View>

      {agents.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.agentChipsRow}
        >
          {agents.map((ag) => {
            const active = targetAgent?.id === ag.id;
            const swatch = ag.chatColor || MOBILE_ACCENT_HEX[ag.accent] || "#3B9EFF";
            return (
              <MotionPressable
                key={ag.id}
                haptic="selection"
                onPress={() => {
                  setSelectedAgentId(ag.id);
                  onSetBotStyleNotice(null);
                }}
                style={[styles.agentChip, active && styles.agentChipActive]}
              >
                <MobileBotAvatar shape={ag.avatarShape} color={swatch} size={16} />
                <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>{ag.name}</Text>
              </MotionPressable>
            );
          })}
        </ScrollView>
      ) : (
        <Text style={styles.muted}>{strings.settingsNoAgents}</Text>
      )}

      <View style={styles.shapeRow}>
        {SETTINGS_BOT_SHAPES.map((s) => {
          const selected = activeShape === s.id;
          const shapeLabel = strings[s.labelKey] || s.fallbackLabel;
          return (
            <MotionPressable
              key={s.id}
              haptic="selection"
              accessibilityLabel={t("settingsBotShapeA11y", { label: shapeLabel })}
              onPress={() => void handleSelectBotShape(s.id)}
              style={[styles.shapeTile, selected && styles.shapeTileActive]}
            >
              <MobileBotAvatar shape={s.id} color={activeBotColor} size={22} />
              <Text style={[styles.shapeLabel, selected && { color: palette.text }]} numberOfLines={1}>
                {shapeLabel}
              </Text>
            </MotionPressable>
          );
        })}
      </View>

      <View style={styles.swatchRow}>
        {SETTINGS_COLOR_SWATCHES.map((hex) => {
          const selected = activeBotColor.toUpperCase() === hex.toUpperCase();
          return (
            <MotionPressable
              key={hex}
              haptic="selection"
              hitSlop={8}
              accessibilityLabel={t("settingsBotColorA11y", { hex })}
              accessibilityState={{ selected }}
              onPress={() => void handleSelectBotColor(hex)}
              style={[
                styles.swatchCircle,
                { backgroundColor: hex },
                selected && { borderWidth: 2.5, borderColor: palette.text },
              ]}
            />
          );
        })}
      </View>

      {targetAgent ? (
        <>
          <View style={styles.divider} />
          <View style={styles.rowBetween}>
            <Text style={styles.fieldLabel}>
              {t("settingsProviderModelLabel", {
                provider: targetProvider?.displayName ?? effectiveProviderId,
                shown: filteredTargetModels.length,
                total: targetProvider?.models.length ?? 0,
                live: targetProvider?.modelSource === "live" ? ` · ${strings.settingsProviderLiveTag}` : "",
              })}
            </Text>
            <MotionPressable
              haptic="light"
              hitSlop={8}
              disabled={refreshingProviders}
              onPress={() => void handleRefreshProviders()}
            >
              <Text style={styles.linkText}>
                {refreshingProviders ? strings.settingsRefreshing : strings.settingsRefreshLive}
              </Text>
            </MotionPressable>
          </View>
          {providers.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.agentChipsRow}
            >
              {providers.map((p) => {
                const active = effectiveProviderId === p.id;
                return (
                  <MotionPressable
                    key={p.id}
                    haptic="selection"
                    onPress={() => {
                      setProviderDraft(p.id);
                      setModelDraft(p.models[0] ?? "");
                      setModelQuery("");
                    }}
                    style={[styles.agentChip, active && styles.agentChipActive]}
                  >
                    <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                      {p.displayName} ({p.models.length})
                    </Text>
                  </MotionPressable>
                );
              })}
            </ScrollView>
          ) : null}
          <TextInput
            value={modelQuery}
            onChangeText={setModelQuery}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t("settingsSearchModelPlaceholder", {
              provider: targetProvider?.displayName ?? "",
            })}
            placeholderTextColor={palette.textSubtle}
            style={styles.pinInput}
          />
          {targetProvider?.models && targetProvider.models.length > 0 ? (
            filteredTargetModels.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.agentChipsRow}
              >
                {filteredTargetModels.map((item) => {
                  const active = modelDraft.trim() === item.id;
                  return (
                    <MotionPressable
                      key={item.id}
                      haptic="selection"
                      onPress={() => setModelDraft(item.id)}
                      style={[styles.agentChip, active && styles.agentChipActive]}
                    >
                      <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                        {item.label === item.id ? item.id : `${item.label} · ${item.id}`}
                      </Text>
                    </MotionPressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text style={styles.muted}>{t("settingsNoModelMatch", { query: modelQuery.trim() })}</Text>
            )
          ) : null}
          <TextInput
            value={modelDraft}
            onChangeText={setModelDraft}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={strings.settingsCustomModelIdPlaceholder}
            placeholderTextColor={palette.textSubtle}
            style={styles.pinInput}
          />

          <ExpandableTextArea
            label={t("settingsSystemPromptLabel", { name: targetAgent.name })}
            modalTitle={t("settingsSystemPromptLabel", { name: targetAgent.name })}
            minHeight={96}
            maxLength={16_000}
            value={promptDraft}
            onChangeText={setPromptDraft}
            placeholder={strings.settingsSystemPromptPlaceholder}
          />

          {showAgentPinPrompt ? (
            <MotionEntrance offsetY={6} style={styles.pinBox}>
              <Text style={styles.muted}>{strings.settingsPrivilegedAgentPinPrompt}</Text>
              <BiometricRemotePinButton
                disabled={savingAgentConfig}
                onUnlocked={(pin) => {
                  onSetSessionAdminPin(pin);
                  void handleSaveAgentConfig(pin);
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={onSetSessionAdminPin}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (!savingAgentConfig && sessionAdminPin.trim()) {
                    void handleSaveAgentConfig(sessionAdminPin.trim());
                  }
                }}
                maxLength={32}
                placeholder={strings.settingsPolicyAdminPinPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.pinInput}
              />
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="light"
                  disabled={savingAgentConfig || !sessionAdminPin.trim()}
                  onPress={() => void handleSaveAgentConfig(sessionAdminPin.trim())}
                  style={[
                    styles.primaryCompactBtn,
                    styles.flexOne,
                    (savingAgentConfig || !sessionAdminPin.trim()) && styles.disabled,
                  ]}
                >
                  <Text style={styles.primaryCompactBtnText}>
                    {savingAgentConfig ? strings.saving : strings.settingsSaveWithPin}
                  </Text>
                </MotionPressable>
                <MotionPressable
                  haptic="selection"
                  onPress={() => {
                    setShowAgentPinPrompt(false);
                  }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
                </MotionPressable>
              </View>
            </MotionEntrance>
          ) : null}

          <MotionPressable
            haptic="light"
            disabled={savingAgentConfig}
            onPress={() => void handleSaveAgentConfig()}
            style={[styles.primaryCompactBtn, savingAgentConfig && styles.disabled]}
          >
            <Text style={styles.primaryCompactBtnText}>
              {savingAgentConfig ? strings.saving : strings.settingsSaveModelPromptBtn}
            </Text>
          </MotionPressable>
        </>
      ) : null}

      {botStyleNotice ? <Text style={styles.muted}>{botStyleNotice}</Text> : null}
    </View>
  );
}

const VOICE_ID_OPTIONS = ["Damayanti", "Samantha", "Victoria", "Alex", "Daniel"] as const;
const VOICE_EN_OPTIONS = ["Samantha", "Victoria", "Alex", "Daniel", "Damayanti"] as const;
const SPEECH_SPEED_OPTIONS = [0.85, 1, 1.15, 1.3, 1.5] as const;

export function VoiceHandsFreeSection({
  client = null,
  personalSettings,
  agents = [],
  isVpsHost = false,
  palette,
  strings,
  styles,
  onUpdatePersonalSettings,
}: {
  client?: SapBotMobileClient | null;
  personalSettings: PersonalSettings;
  agents?: Agent[];
  isVpsHost?: boolean;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  onUpdatePersonalSettings: (patch: Partial<PersonalSettings>) => Promise<PersonalSettings | null>;
}) {
  const coordinatorId = personalSettings.voiceCoordinatorAgentId ?? null;
  const activeSpeechModel = personalSettings.speechModel ?? "supertonic-local";
  const activeVoiceId = personalSettings.speechVoiceId || "Damayanti";
  const activeVoiceEn = personalSettings.speechVoiceEn || "Samantha";
  const activeSpeed = personalSettings.speechSpeed ?? 1;
  const [previewWaveActive, setPreviewWaveActive] = useState(false);
  const [voiceSaveError, setVoiceSaveError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const saveSeqRef = useRef(0);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      saveSeqRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    saveSeqRef.current += 1;
    setVoiceSaveError(null);
    setPreviewWaveActive(false);
  }, [client]);

  const updateVoiceSetting = (patch: Partial<PersonalSettings>) => {
    const session = hostSessionRef.current;
    const seq = ++saveSeqRef.current;
    setVoiceSaveError(null);
    void onUpdatePersonalSettings(patch).catch((err) => {
      if (!mountedRef.current || hostSessionRef.current !== session || saveSeqRef.current !== seq) return;
      setVoiceSaveError(err instanceof Error ? err.message : stringsRef.current.settingsAppPinSaveFailed);
    });
  };

  return (
    <>
      {voiceSaveError ? (
        <View
          style={{
            borderRadius: 10,
            borderWidth: 1,
            borderColor: palette.danger,
            paddingHorizontal: 12,
            paddingVertical: 8,
            marginBottom: 8,
          }}
        >
          <Text style={{ color: palette.danger, fontSize: 12 }}>{voiceSaveError}</Text>
        </View>
      ) : null}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>{strings.settingsVoiceEyebrow}</Text>
          <Text style={[styles.muted, styles.rowMetaShrink]}>
            {personalSettings.voiceAssistantEnabled !== false ? strings.active : strings.inactive}
          </Text>
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>{strings.settingsVoiceAutoSpeakTitle}</Text>
            <Text style={styles.muted}>{strings.settingsVoiceAutoSpeakSub}</Text>
          </View>
          <HorizonSwitch
            value={personalSettings.voiceAutoSpeak !== false}
            palette={palette}
            accessibilityLabel={strings.settingsVoiceAutoSpeakTitle}
            onPress={() => {
              const nextVal = personalSettings.voiceAutoSpeak === false;
              updateVoiceSetting({ voiceAutoSpeak: nextVal });
            }}
          />
        </View>

        <View style={styles.divider} />

        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>{strings.settingsVoiceWakeTitle}</Text>
            <Text style={styles.muted}>{strings.settingsVoiceWakeSub}</Text>
          </View>
          <HorizonSwitch
            value={Boolean(personalSettings.voiceWakeWordEnabled)}
            palette={palette}
            accessibilityLabel={strings.settingsVoiceWakeTitle}
            onPress={() => {
              const nextVal = !personalSettings.voiceWakeWordEnabled;
              updateVoiceSetting({ voiceWakeWordEnabled: nextVal });
            }}
          />
        </View>

        {agents.length > 0 ? (
          <>
            <View style={styles.divider} />
            <View style={styles.switchMeta}>
              <Text style={styles.switchTitle}>{strings.settingsVoiceCoordinatorTitle}</Text>
              <Text style={styles.muted}>{strings.settingsVoiceCoordinatorSub}</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
              <View style={styles.pinActionRow}>
                <MotionPressable
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityState={{ selected: coordinatorId === null }}
                  onPress={() => {
                    if (coordinatorId === null) return;
                    updateVoiceSetting({ voiceCoordinatorAgentId: null });
                  }}
                  style={[styles.agentChip, coordinatorId === null && styles.agentChipActive]}
                >
                  <Text style={[styles.agentChipText, coordinatorId === null && styles.agentChipTextActive]}>
                    {strings.settingsVoiceCoordinatorAuto}
                  </Text>
                </MotionPressable>
                {agents.map((ag) => {
                  const active = coordinatorId === ag.id;
                  return (
                    <MotionPressable
                      key={ag.id}
                      haptic="selection"
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        if (active) return;
                        updateVoiceSetting({ voiceCoordinatorAgentId: ag.id });
                      }}
                      style={[styles.agentChip, active && styles.agentChipActive]}
                    >
                      <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                        {ag.name}
                      </Text>
                    </MotionPressable>
                  );
                })}
              </View>
            </ScrollView>
          </>
        ) : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardEyebrow}>{strings.settingsTranscriptionEyebrow}</Text>

        <View style={styles.switchMeta}>
          <Text style={styles.switchTitle}>{strings.settingsSpeechEngineTitle}</Text>
          <Text style={styles.muted}>{strings.settingsSpeechEngineSub}</Text>
        </View>
        <View style={styles.pinActionRow}>
          {(
            [
              {
                id: "supertonic-local",
                label: isVpsHost ? strings.settingsSpeechLocalVpsLabel : strings.settingsSpeechLocalLabel,
              },
              {
                id: "elevenlabs-flash-v2.5",
                label: strings.settingsSpeechCloudLabel,
              },
            ] as const
          ).map((option) => {
            const active = activeSpeechModel === option.id;
            return (
              <MotionPressable
                key={option.id}
                haptic="selection"
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (active) return;
                  updateVoiceSetting({ speechModel: option.id });
                }}
                style={[styles.agentChip, active && styles.agentChipActive]}
              >
                <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                  {option.label}
                </Text>
              </MotionPressable>
            );
          })}
        </View>

        <View style={styles.divider} />

        <View style={styles.switchMeta}>
          <Text style={styles.switchTitle}>{strings.settingsSpeechVoiceIdTitle}</Text>
        </View>
        <View style={styles.pinActionRow}>
          {VOICE_ID_OPTIONS.map((voice) => {
            const active = activeVoiceId === voice;
            return (
              <MotionPressable
                key={voice}
                haptic="selection"
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (active) return;
                  updateVoiceSetting({ speechVoiceId: voice });
                }}
                style={[styles.agentChip, active && styles.agentChipActive]}
              >
                <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>{voice}</Text>
              </MotionPressable>
            );
          })}
        </View>

        <View style={styles.divider} />

        <View style={styles.switchMeta}>
          <Text style={styles.switchTitle}>{strings.settingsSpeechVoiceEnTitle}</Text>
        </View>
        <View style={styles.pinActionRow}>
          {VOICE_EN_OPTIONS.map((voice) => {
            const active = activeVoiceEn === voice;
            return (
              <MotionPressable
                key={voice}
                haptic="selection"
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (active) return;
                  updateVoiceSetting({ speechVoiceEn: voice });
                }}
                style={[styles.agentChip, active && styles.agentChipActive]}
              >
                <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>{voice}</Text>
              </MotionPressable>
            );
          })}
        </View>

        <View style={styles.divider} />

        <View style={styles.switchMeta}>
          <Text style={styles.switchTitle}>{strings.settingsSpeechSpeedTitle}</Text>
        </View>
        <View style={styles.pinActionRow}>
          {SPEECH_SPEED_OPTIONS.map((speed) => {
            const active = Math.abs(activeSpeed - speed) < 0.04;
            return (
              <MotionPressable
                key={speed}
                haptic="selection"
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (active) return;
                  updateVoiceSetting({ speechSpeed: speed });
                }}
                style={[styles.agentChip, active && styles.agentChipActive]}
              >
                <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>{speed}x</Text>
              </MotionPressable>
            );
          })}
        </View>

        <View style={styles.divider} />

        <View style={styles.switchMeta}>
          <Text style={styles.switchTitle}>{strings.settingsPrimaryTranscriptionTitle}</Text>
          <Text style={styles.muted}>{strings.settingsPrimaryTranscriptionSub}</Text>
        </View>
        <View style={styles.pinActionRow}>
          {(
            [
              { id: "whisper-turbo", label: "Whisper Turbo" },
              { id: "whisper-small-local", label: "Whisper Small Lokal" },
              { id: "openai-whisper", label: "OpenAI Whisper" },
              { id: "groq-whisper-large-v3-turbo", label: "Groq Whisper v3" },
              { id: "gemini-audio", label: "Gemini Audio" },
              { id: "elevenlabs-scribe", label: "ElevenLabs Scribe" },
            ] as const
          ).map((option) => {
            const active = (personalSettings.dictationModel ?? "whisper-turbo") === option.id;
            return (
              <MotionPressable
                key={option.id}
                haptic="selection"
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (active) return;
                  updateVoiceSetting({ dictationModel: option.id });
                }}
                style={[styles.agentChip, active && styles.agentChipActive]}
              >
                <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                  {option.label}
                </Text>
              </MotionPressable>
            );
          })}
        </View>

        <View style={styles.divider} />

        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>{strings.settingsWaveformTitle}</Text>
            <Text style={styles.muted}>{strings.settingsWaveformSub}</Text>
          </View>
          <Text style={[styles.switchTitle, { color: palette.emerald, fontSize: 12 }]}>{strings.active}</Text>
        </View>
      </View>

      <View style={styles.voicePreviewBox}>
        <View style={styles.voicePreviewHeader}>
          <Text style={styles.voicePreviewTitle}>{strings.settingsVoicePreviewTitle}</Text>
          <MotionPressable
            haptic="selection"
            hitSlop={10}
            accessibilityRole="button"
            onPress={() => setPreviewWaveActive((prev) => !prev)}
            style={{ paddingHorizontal: 8, paddingVertical: 4 }}
          >
            <Text style={styles.voicePreviewBadge}>
              {previewWaveActive ? strings.active : strings.settingsVoicePreviewBadge}
            </Text>
          </MotionPressable>
        </View>
        {previewWaveActive ? (
          <SpectralHorizonMobile state="thinking" level={0.82} height={84} bgColor="#030408" />
        ) : (
          <MotionPressable
            haptic="light"
            accessibilityRole="button"
            onPress={() => setPreviewWaveActive(true)}
            style={{ minHeight: 56, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 }}
          >
            <Text style={{ color: "#9AA4B8", fontSize: 12, fontWeight: "600" }}>
              {strings.settingsVoicePreviewBadge}
            </Text>
          </MotionPressable>
        )}
      </View>
    </>
  );
}
