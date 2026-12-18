import type { Agent, Channel } from "@sapbot/contracts";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
import { useI18n } from "../../i18n";
import { useHorizonPalette } from "../../theme";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { createAgentsSharedStyles, isAdminPinRequiredError, isAdminPinUnconfiguredError } from "./shared";

interface CreateChannelModalProps {
  visible: boolean;
  client: SapBotMobileClient | null;
  agents: Agent[];
  onClose: () => void;
  onCreated: (channel: Channel) => void;
}

export function CreateChannelModal({ visible, client, agents, onClose, onCreated }: CreateChannelModalProps) {
  const palette = useHorizonPalette();
  const { strings, t } = useI18n();
  const styles = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const { host, hostPlatform, sessionAdminPin, setSessionAdminPin } = useHost();
  const isVpsHost = host?.mode === "vps" || hostPlatform === "linux";
  const hostShortLabel = isVpsHost ? "VPS" : hostPlatform === "win32" ? "Windows" : "Mac";

  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelTopic, setNewChannelTopic] = useState("");
  const [newChannelMembers, setNewChannelMembers] = useState<string[]>([]);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [createChannelError, setCreateChannelError] = useState<string | null>(null);
  const [pinRequired, setPinRequired] = useState(false);
  const [adminPinConfigured, setAdminPinConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    if (!visible) return;
    setCreateChannelError(null);
    setPinRequired(false);
    setAdminPinConfigured(null);
    setNewChannelName("");
    setNewChannelTopic("");
    setNewChannelMembers(agents.slice(0, 2).map((a) => a.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const toggleChannelMember = (agentId: string) => {
    setNewChannelMembers((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId],
    );
  };

  const handleCreateChannel = async () => {
    if (!client) return;
    const trimmedName = newChannelName.trim();
    if (!trimmedName) {
      setCreateChannelError(strings.hubChannelNameRequired);
      return;
    }
    if (pinRequired && adminPinConfigured === false) {
      setCreateChannelError(isVpsHost ? strings.hubBotPinUnsetVps : strings.hubBotPinUnsetMac);
      return;
    }
    const pin = sessionAdminPin.trim();
    if (pinRequired && !pin) {
      setCreateChannelError(t("hubBotPinNeededError", { host: hostShortLabel }));
      return;
    }
    setCreatingChannel(true);
    setCreateChannelError(null);
    try {
      const created = await client.createChannel(
        {
          name: trimmedName,
          topic: newChannelTopic.trim(),
          memberAgentIds: newChannelMembers,
        },
        pin || undefined,
      );
      if (pin) {
        setSessionAdminPin(pin);
      }
      onCreated(created);
      onClose();
    } catch (err) {
      if (isAdminPinUnconfiguredError(err)) {
        setPinRequired(false);
        setAdminPinConfigured(false);
        setCreateChannelError(isVpsHost ? strings.hubBotPinUnsetVps : strings.hubBotPinUnsetMac);
      } else if (isAdminPinRequiredError(err)) {
        setPinRequired(true);
        if (pin) {
          setSessionAdminPin("");
        }
        void client
          .getAdminPinStatus()
          .then((res) => setAdminPinConfigured(res.configured))
          .catch(() => {});
        setCreateChannelError(err instanceof Error ? err.message : strings.chatAdminPinRejected);
      } else {
        setCreateChannelError(err instanceof Error ? err.message : strings.hubCreateChannelFailed);
      }
    } finally {
      setCreatingChannel(false);
    }
  };

  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      header={
        <View style={styles.agentTopRow}>
          <Text style={styles.modalTitle}>{strings.hubCreateChannelTitle}</Text>
          <Pressable hitSlop={10} accessibilityLabel={strings.hubCloseCreateChannelA11y} onPress={onClose}>
            <Text style={styles.closeText}>{strings.close}</Text>
          </Pressable>
        </View>
      }
    >
      <Text style={styles.modalLabel}>{strings.hubChannelNameLabel}</Text>
      <TextInput
        value={newChannelName}
        onChangeText={setNewChannelName}
        placeholder={strings.hubChannelNamePlaceholder}
        placeholderTextColor={palette.textSubtle}
        style={styles.modalInput}
      />

      <ExpandableTextArea
        label={strings.hubChannelTopicLabel}
        modalTitle={strings.hubChannelTopicLabel}
        minHeight={72}
        value={newChannelTopic}
        onChangeText={setNewChannelTopic}
        placeholder={strings.hubChannelTopicPlaceholder}
      />

      {agents.length > 0 ? (
        <>
          <Text style={styles.modalLabel}>
            {t("hubChannelMembersLabel", { count: newChannelMembers.length })}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {agents.map((a) => {
              const active = newChannelMembers.includes(a.id);
              return (
                <Pressable
                  key={a.id}
                  onPress={() => toggleChannelMember(a.id)}
                  style={[styles.modalChip, active && styles.modalChipActive]}
                >
                  <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>{a.name}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}

      {pinRequired ? (
        <View style={styles.pinGateCard}>
          <Text style={styles.pinGateTitle}>{strings.chatAdminPinRequiredTitle}</Text>
          {adminPinConfigured === false ? (
            <Text style={styles.pinGateWarn}>
              {isVpsHost ? strings.hubBotPinUnsetVps : strings.hubBotPinUnsetMac}
            </Text>
          ) : (
            <>
              <BiometricRemotePinButton
                disabled={creatingChannel}
                onUnlocked={(unlockedPin) => {
                  setSessionAdminPin(unlockedPin);
                  setCreateChannelError(null);
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={setSessionAdminPin}
                secureTextEntry
                keyboardType="default"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder={strings.hubBotPinPlaceholder}
                placeholderTextColor={palette.textSubtle}
                style={styles.modalInput}
              />
            </>
          )}
        </View>
      ) : null}

      {createChannelError ? <Text style={styles.errorText}>{createChannelError}</Text> : null}

      <Pressable
        disabled={creatingChannel || !newChannelName.trim() || (pinRequired && adminPinConfigured === false)}
        onPress={() => void handleCreateChannel()}
        style={[
          styles.createSubmitBtn,
          (creatingChannel || !newChannelName.trim() || (pinRequired && adminPinConfigured === false)) && {
            opacity: 0.45,
          },
        ]}
      >
        <Text style={styles.createSubmitText}>
          {creatingChannel ? strings.hubCreatingBtn : strings.hubCreateChannelSubmit}
        </Text>
      </Pressable>
    </KeyboardSheetModal>
  );
}
