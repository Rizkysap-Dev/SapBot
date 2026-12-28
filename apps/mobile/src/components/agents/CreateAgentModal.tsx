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
import { useHost } from "../../context/HostContext";
import { useI18n } from "../../i18n";
import { useHorizonPalette } from "../../theme";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileIcon } from "../MobileIcons";
import { confirmTurboModeEnable } from "../turboWarning";
import { createAgentsSharedStyles, isAdminPinRequiredError, isAdminPinUnconfiguredError } from "./shared";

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
  const { sessionAdminPin, setSessionAdminPin } = useHost();

  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newSystemPrompt, setNewSystemPrompt] = useState("");
  const [newPermissionMode, setNewPermissionMode] = useState<PermissionMode>("workspace-only");
  const [newProviderId, setNewProviderId] = useState("");
  const [newModel, setNewModel] = useState("");
  const [modelQuery, setModelQuery] = useState("");
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);
  const [pinRequiredFromServer, setPinRequiredFromServer] = useState(false);
  const [creatingBot, setCreatingBot] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const createBusySessionRef = useRef<number | null>(null);
  const refreshBusySessionRef = useRef<number | null>(null);
  const turboConfirmSessionRef = useRef<number | null>(null);
  const latestProvidersRef = useRef(providers);
  latestProvidersRef.current = providers;
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const isVpsHostRef = useRef(isVpsHost);
  isVpsHostRef.current = isVpsHost;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onCreatedRef = useRef(onCreated);
  onCreatedRef.current = onCreated;
  const onProvidersUpdatedRef = useRef(onProvidersUpdated);
  onProvidersUpdatedRef.current = onProvidersUpdated;
  const setSessionAdminPinRef = useRef(setSessionAdminPin);
  setSessionAdminPinRef.current = setSessionAdminPin;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      createBusySessionRef.current = null;
      refreshBusySessionRef.current = null;
      turboConfirmSessionRef.current = null;
    };
  }, []);

  const handleRefreshProviders = async (silent = false) => {
    const session = sessionRef.current;
    if (!client || refreshingProviders || refreshBusySessionRef.current === session) return;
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
    createBusySessionRef.current = null;
    refreshBusySessionRef.current = null;
    turboConfirmSessionRef.current = null;
    setCreatingBot(false);
    setRefreshingProviders(false);
    setCreateError(null);
    setPinRequiredFromServer(false);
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
    isAutonomousPermissionMode(newPermissionMode) ||
    isPrivilegedProviderId(newProviderId) ||
    pinRequiredFromServer;

  const handleCreateBot = async () => {
    const session = sessionRef.current;
    if (!client || creatingBot || createBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    const activeClient = client;
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setCreateError(strings.hubBotNameRequired);
      return;
    }
    if (requiresAdminPin && adminPinConfigured === false) {
      setCreateError(isVpsHost ? strings.hubBotPinUnsetVps : strings.hubBotPinUnsetMac);
      return;
    }
    const pin = sessionAdminPin.trim();
    if (requiresAdminPin && !pin) {
      setCreateError(t("hubBotPinNeededError", { host: hostShortLabel }));
      return;
    }
    createBusySessionRef.current = session;
    setCreatingBot(true);
    setCreateError(null);
    try {
      const created = await activeClient.createAgent(
        {
          name: trimmedName,
          role: newRole.trim(),
          accent: "emerald",
          systemPrompt: newSystemPrompt.trim(),
          permissionMode: newPermissionMode,
          ...(newProviderId ? { providerId: newProviderId } : {}),
          ...(newModel ? { model: newModel } : {}),
        },
        pin || undefined,
      );
      if (!isCurrentSession()) return;
      if (pin) {
        setSessionAdminPinRef.current(pin);
      }
      await onCreatedRef.current(created);
      if (!isCurrentSession()) return;
      onCloseRef.current();
    } catch (err) {
      if (!isCurrentSession()) return;
      if (isAdminPinUnconfiguredError(err)) {
        setAdminPinConfigured(false);
        setPinRequiredFromServer(false);
        setCreateError(
          isVpsHostRef.current ? stringsRef.current.hubBotPinUnsetVps : stringsRef.current.hubBotPinUnsetMac,
        );
      } else if (isAdminPinRequiredError(err)) {
        setPinRequiredFromServer(true);
        if (pin) {
          setSessionAdminPinRef.current("");
        }
        void activeClient
          .getAdminPinStatus()
          .then((res) => {
            if (mountedRef.current && sessionRef.current === session) {
              setAdminPinConfigured(res.configured);
            }
          })
          .catch(() => {});
        setCreateError(err instanceof Error ? err.message : stringsRef.current.chatAdminPinRejected);
      } else {
        setCreateError(err instanceof Error ? err.message : stringsRef.current.hubCreateBotFailed);
      }
    } finally {
      if (createBusySessionRef.current === session) createBusySessionRef.current = null;
      if (isCurrentSession()) setCreatingBot(false);
    }
  };

  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={styles.agentTopRow}>
          <Text style={styles.modalTitle}>{strings.hubCreateBotTitle}</Text>
          <Pressable hitSlop={10} accessibilityLabel={strings.hubCloseCreateBotA11y} onPress={onClose}>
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
          if (!creatingBot && newName.trim() && !(requiresAdminPin && adminPinConfigured === false)) {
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
          if (!creatingBot && newName.trim() && !(requiresAdminPin && adminPinConfigured === false)) {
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
              if (!creatingBot && newName.trim() && !(requiresAdminPin && adminPinConfigured === false)) {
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
                    if (!mountedRef.current || sessionRef.current !== session) return;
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
          {adminPinConfigured === false ? (
            <Text style={styles.pinGateWarn}>
              {isVpsHost ? strings.hubBotPinUnsetVps : strings.hubBotPinUnsetMac}
            </Text>
          ) : (
            <View style={{ gap: 8 }}>
              <BiometricRemotePinButton
                disabled={creatingBot}
                onUnlocked={(pin) => {
                  setSessionAdminPin(pin);
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={setSessionAdminPin}
                secureTextEntry
                keyboardType="default"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={() => {
                  if (!creatingBot && newName.trim()) {
                    void handleCreateBot();
                  }
                }}
                maxLength={32}
                placeholder={strings.hubBotPinPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.modalInput}
              />
            </View>
          )}
        </View>
      ) : null}

      {createError ? <Text style={styles.errorText}>{createError}</Text> : null}

      <Pressable
        disabled={creatingBot || !newName.trim() || (requiresAdminPin && adminPinConfigured === false)}
        onPress={() => void handleCreateBot()}
        style={[
          styles.createSubmitBtn,
          (creatingBot || !newName.trim() || (requiresAdminPin && adminPinConfigured === false)) && {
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
