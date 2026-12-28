import {
  type Agent,
  formatModelDisplayName,
  isAutonomousPermissionMode,
  type PermissionMode,
  type ProviderAvailability,
} from "@sapbot/contracts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useCreationAction } from "../../hooks/useCreationAction";
import { useI18n } from "../../i18n";
import { useHorizonPalette } from "../../theme";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileIcon } from "../MobileIcons";
import { confirmTurboModeEnable } from "../turboWarning";
import { createAgentsSharedStyles } from "./shared";

function isPrivilegedProviderId(providerId: string): boolean {
  const normalized = providerId.trim().toLowerCase();
  return normalized === "custom-acp" || normalized.startsWith("custom:") || normalized.startsWith("acp:");
}

interface CreateAgentModalProps {
  visible: boolean;
  client: SapBotMobileClient | null;
  providers: ProviderAvailability[];
  isVpsHost: boolean;
  hostShortLabel: string;
  onClose: () => void;
  onProvidersUpdated: (providers: ProviderAvailability[]) => void;
  onCreated: (agent: Agent) => Promise<void> | void;
}

export function CreateAgentModal({
  visible,
  client,
  providers,
  isVpsHost,
  hostShortLabel,
  onClose,
  onProvidersUpdated,
  onCreated,
}: CreateAgentModalProps) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const styles = useMemo(() => createAgentsSharedStyles(palette), [palette]);

  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newSystemPrompt, setNewSystemPrompt] = useState("");
  const [newPermissionMode, setNewPermissionMode] = useState<PermissionMode>("workspace-only");
  const [newProviderId, setNewProviderId] = useState("");
  const [newModel, setNewModel] = useState("");
  const [modelQuery, setModelQuery] = useState("");
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);
  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const refreshBusySessionRef = useRef<number | null>(null);
  const turboConfirmSessionRef = useRef<number | null>(null);
  const latestProvidersRef = useRef(providers);
  latestProvidersRef.current = providers;
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const onProvidersUpdatedRef = useRef(onProvidersUpdated);
  onProvidersUpdatedRef.current = onProvidersUpdated;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      refreshBusySessionRef.current = null;
      turboConfirmSessionRef.current = null;
    };
  }, []);

  const handleRefreshProviders = async (silent = false) => {
    const session = sessionRef.current;
    if (!client || !isCurrent() || refreshingProviders || refreshBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    refreshBusySessionRef.current = session;
    if (!silent) setCreateError(null);
    setRefreshingProviders(true);
    try {
      const fresh = await activeClient.listProviders(true);
      if (!isCurrentSession()) return;
      if (fresh.length > 0) {
        onProvidersUpdatedRef.current(fresh);
      }
    } catch (err) {
      if (!isCurrentSession()) return;
      if (!silent) {
        setCreateError(err instanceof Error ? err.message : stringsRef.current.hubBotRefreshModelsFailed);
      }
    } finally {
      if (refreshBusySessionRef.current === session) refreshBusySessionRef.current = null;
      if (isCurrentSession()) setRefreshingProviders(false);
    }
  };

  useLayoutEffect(() => {
    sessionRef.current += 1;
    const session = sessionRef.current;
    refreshBusySessionRef.current = null;
    turboConfirmSessionRef.current = null;
    setRefreshingProviders(false);
    setAdminPinConfigured(null);
    if (!visible) return;

    setNewName("");
    setNewRole("");
    setNewSystemPrompt("");
    setNewPermissionMode("workspace-only");
    setModelQuery("");
    const firstProv = latestProvidersRef.current[0];
    setNewProviderId(firstProv?.id ?? "");
    setNewModel(firstProv?.models?.[0] ?? "");
    if (client) {
      void client
        .listProviders(true)
        .then((fresh) => {
          if (mountedRef.current && sessionRef.current === session && fresh.length > 0) {
            onProvidersUpdatedRef.current(fresh);
          }
        })
        .catch(() => {});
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
  }, [visible, client]);

  const selectedProvider = providers.find((p) => p.id === newProviderId);
  const filteredCreateModels = (() => {
    const rawModels = selectedProvider?.models ?? [];
    const items = rawModels.map((id) => ({
      id,
      label: formatModelDisplayName(
        selectedProvider?.id ?? newProviderId,
        id,
        rawModels,
        selectedProvider?.modelLabels,
      ),
      isNew: selectedProvider?.modelBadges?.[id] === "new",
    }));
    const q = modelQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.id.toLowerCase().includes(q) || item.label.toLowerCase().includes(q));
  })();

  const requiresAdminPin =
    isAutonomousPermissionMode(newPermissionMode) || isPrivilegedProviderId(newProviderId);
  const input = {
    name: newName.trim(),
    role: newRole.trim(),
    accent: "emerald" as const,
    systemPrompt: newSystemPrompt.trim(),
    permissionMode: newPermissionMode,
    ...(newProviderId ? { providerId: newProviderId } : {}),
    ...(newModel ? { model: newModel } : {}),
  };
  const missingProvider = Boolean(newProviderId && !selectedProvider);
  const pinUnset = requiresAdminPin && adminPinConfigured === false;
  const unsetMessage = isVpsHost ? strings.hubBotPinUnsetVps : strings.hubBotPinUnsetMac;
  const title = language === "id" ? `Buat agen “${input.name}”` : `Create agent “${input.name}”`;
  const modeLabel = newPermissionMode === "turbo" ? strings.hubBotPermTurbo : strings.hubBotPermFull;
  const {
    showSheet,
    busy: creatingBot,
    error: createError,
    setError: setCreateError,
    submit: handleCreateBot,
    close,
    isCurrent,
  } = useCreationAction({
    client,
    visible,
    isVpsHost,
    onCreated,
    onClose,
    requireAgentPin: requiresAdminPin,
    draftKey: JSON.stringify([input, missingProvider, pinUnset]),
    label: isAutonomousPermissionMode(newPermissionMode) ? `${title} · ${modeLabel}` : title,
    validationError: !input.name
      ? strings.hubBotNameRequired
      : pinUnset
        ? unsetMessage
        : missingProvider
          ? language === "id"
            ? "Penyedia tidak tersedia. Pilih penyedia lain."
            : "Provider unavailable. Select another provider."
          : undefined,
    fallbackError: strings.hubCreateBotFailed,
    create: (host, pin, prompt, confirmed) =>
      host.createAgent(input, pin, { adminPrompt: prompt, skipAdminPinPrompt: confirmed }),
  });

  return (
    <KeyboardSheetModal
      visible={showSheet}
      animationType="none"
      onClose={close}
      header={
        <View style={styles.agentTopRow}>
          <Text style={styles.modalTitle}>{strings.hubCreateBotTitle}</Text>
          <Pressable hitSlop={10} accessibilityLabel={strings.hubCloseCreateBotA11y} onPress={close}>
            <Text style={styles.closeText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      <Text style={styles.modalLabel}>{strings.hubBotNameLabel}</Text>
      <TextInput
        value={newName}
        onChangeText={setNewName}
        returnKeyType="done"
        onSubmitEditing={() => {
          if (!creatingBot && newName.trim() && !pinUnset) {
            void handleCreateBot();
          }
        }}
        placeholder={strings.hubBotNamePlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={styles.modalInput}
      />

      <Text style={styles.modalLabel}>{strings.hubBotRoleLabel}</Text>
      <TextInput
        value={newRole}
        onChangeText={setNewRole}
        returnKeyType="done"
        onSubmitEditing={() => {
          if (!creatingBot && newName.trim() && !pinUnset) {
            void handleCreateBot();
          }
        }}
        placeholder={strings.hubBotRolePlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={styles.modalInput}
      />

      <ExpandableTextArea
        label={language === "id" ? "Instruksi Agen (opsional)" : "System Prompt (optional)"}
        modalTitle={language === "id" ? "Instruksi Agen Baru" : "New Agent System Prompt"}
        minHeight={76}
        maxLength={16_000}
        value={newSystemPrompt}
        onChangeText={setNewSystemPrompt}
        placeholder={strings.settingsSystemPromptPlaceholder}
      />

      {providers.length > 0 ? (
        <>
          <View style={styles.agentTopRow}>
            <Text style={styles.modalLabel}>{strings.hubBotProviderLabel}</Text>
            <Pressable
              disabled={refreshingProviders}
              onPress={() => void handleRefreshProviders(false)}
              style={styles.pillLink}
            >
              <Text style={styles.pillLinkText}>
                {refreshingProviders ? strings.hubBotRefreshing : strings.hubBotRefreshLive}
              </Text>
            </Pressable>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 6 }}
          >
            {providers.map((p) => (
              <Pressable
                key={p.id}
                onPress={() => {
                  setNewProviderId(p.id);
                  setNewModel(p.models[0] ?? "");
                  setModelQuery("");
                }}
                style={[styles.modalChip, newProviderId === p.id && styles.modalChipActive]}
              >
                <Text style={[styles.modalChipText, newProviderId === p.id && styles.modalChipTextActive]}>
                  {p.displayName} ({p.models.length})
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </>
      ) : null}

      {selectedProvider?.models && selectedProvider.models.length > 0 ? (
        <>
          <Text style={styles.modalLabel}>
            {t("hubBotModelLabel", {
              shown: filteredCreateModels.length,
              total: selectedProvider.models.length,
              live: selectedProvider.modelSource === "live" ? strings.hubBotModelLiveTag : "",
            })}
          </Text>
          {selectedProvider.compatibilityNote &&
          (selectedProvider.compatibilityStatus === "broken" ||
            selectedProvider.compatibilityStatus === "unsupported") ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <MobileIcon name="alert-triangle" size={13} color={palette.amber} />
              <Text style={[styles.cardSub, { color: palette.amber, flex: 1 }]}>
                {selectedProvider.compatibilityNote}
              </Text>
            </View>
          ) : null}
          <TextInput
            value={modelQuery}
            onChangeText={setModelQuery}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t("hubBotSearchModelPlaceholder", { provider: selectedProvider.displayName })}
            placeholderTextColor={palette.textSubtle}
            style={styles.modalInput}
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 6 }}
          >
            {filteredCreateModels.length > 0 ? (
              filteredCreateModels.map((item) => {
                const baseText = item.label === item.id ? item.id : `${item.label} · ${item.id}`;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => setNewModel(item.id)}
                    style={[styles.modalChip, newModel === item.id && styles.modalChipActive]}
                  >
                    <Text style={[styles.modalChipText, newModel === item.id && styles.modalChipTextActive]}>
                      {item.isNew ? `${baseText}${strings.hubBotModelBadgeNew}` : baseText}
                    </Text>
                  </Pressable>
                );
              })
            ) : (
              <Text style={styles.cardSub}>{t("hubBotNoModelMatch", { query: modelQuery.trim() })}</Text>
            )}
          </ScrollView>
          <TextInput
            value={newModel}
            onChangeText={setNewModel}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => {
              if (!creatingBot && newName.trim() && !pinUnset) {
                void handleCreateBot();
              }
            }}
            placeholder={strings.hubBotCustomModelPlaceholder}
            placeholderTextColor={palette.textSubtle}
            style={styles.modalInput}
          />
        </>
      ) : null}

      <Text style={styles.modalLabel}>{strings.hubBotPermModeLabel}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(
          [
            { id: "workspace-only", label: strings.hubBotPermWorkspace },
            { id: "ask", label: strings.hubBotPermAsk },
            { id: "full-access", label: strings.hubBotPermFull },
            { id: "turbo", label: strings.hubBotPermTurbo },
          ] as const
        ).map((mode) => (
          <Pressable
            key={mode.id}
            onPress={() => {
              if (!isCurrent()) return;
              if (mode.id === "turbo" && newPermissionMode !== "turbo") {
                const session = sessionRef.current;
                if (turboConfirmSessionRef.current === session) return;
                turboConfirmSessionRef.current = session;
                void confirmTurboModeEnable({
                  language,
                  scope: "agent",
                  targetName: newName.trim() || undefined,
                })
                  .then((ok) => {
                    if (!isCurrent() || !mountedRef.current || sessionRef.current !== session) return;
                    if (ok) {
                      setNewPermissionMode("turbo");
                      setCreateError(null);
                    }
                  })
                  .finally(() => {
                    if (turboConfirmSessionRef.current === session) {
                      turboConfirmSessionRef.current = null;
                    }
                  });
                return;
              }
              setNewPermissionMode(mode.id);
              setCreateError(null);
            }}
            style={[styles.modalChip, newPermissionMode === mode.id && styles.modalChipActive]}
          >
            <Text style={[styles.modalChipText, newPermissionMode === mode.id && styles.modalChipTextActive]}>
              {mode.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {requiresAdminPin ? (
        <View style={styles.pinGateCard}>
          <Text style={styles.pinGateTitle}>{t("hubBotPinRequiredTitle", { host: hostShortLabel })}</Text>
          {pinUnset ? <Text style={styles.pinGateWarn}>{unsetMessage}</Text> : null}
        </View>
      ) : null}

      {createError ? <Text style={styles.errorText}>{createError}</Text> : null}

      <Pressable
        disabled={creatingBot || !newName.trim() || pinUnset}
        onPress={() => void handleCreateBot()}
        style={[
          styles.createSubmitBtn,
          (creatingBot || !newName.trim() || pinUnset) && {
            opacity: 0.45,
          },
        ]}
      >
        <Text style={styles.createSubmitText}>
          {creatingBot ? strings.hubCreatingBtn : strings.hubCreateBotBtn}
        </Text>
      </Pressable>
    </KeyboardSheetModal>
  );
}
