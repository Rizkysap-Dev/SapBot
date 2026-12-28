import type { Agent, Channel, ChannelRoutingMode } from "@sapbot/contracts";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, Switch, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useHost } from "../../context/HostContext";
import { useCreationAction } from "../../hooks/useCreationAction";
import { useI18n } from "../../i18n";
import { useHorizonPalette } from "../../theme";
import { ExpandableTextArea } from "../ExpandableTextArea";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { createAgentsSharedStyles } from "./shared";

interface CreateChannelModalProps {
  visible: boolean;
  client: SapBotMobileClient | null;
  agents: Agent[];
  onClose: () => void;
  onCreated: (channel: Channel) => void;
}

export function CreateChannelModal({ visible, client, agents, onClose, onCreated }: CreateChannelModalProps) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const styles = useMemo(() => createAgentsSharedStyles(palette), [palette]);
  const { host, hostPlatform } = useHost();
  const isVpsHost = host?.mode === "vps" || hostPlatform === "linux";
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelTopic, setNewChannelTopic] = useState("");
  const [newChannelInstructions, setNewChannelInstructions] = useState("");
  const [{ members: newChannelMembers, lead: newChannelLeadId }, setMembership] = useState<{
    members: string[];
    lead: string | null;
  }>({ members: [], lead: null });
  const [newRoutingMode, setNewRoutingMode] = useState<ChannelRoutingMode>("lead");
  const [newBrowserPolicy, setNewBrowserPolicy] = useState<"shared" | "unrestricted" | "restricted">(
    "shared",
  );
  const [newKeepMemories, setNewKeepMemories] = useState(true);
  const [newMirrorToBridge, setNewMirrorToBridge] = useState(false);
  const latestAgentsRef = useRef(agents);
  latestAgentsRef.current = agents;

  useLayoutEffect(() => {
    if (!visible) return;

    setNewChannelName("");
    setNewChannelTopic("");
    setNewChannelInstructions("");
    const initialMembers = latestAgentsRef.current.slice(0, 2).map((a) => a.id);
    setMembership({ members: initialMembers, lead: initialMembers[0] ?? null });
    setNewRoutingMode("lead");
    setNewBrowserPolicy("shared");
    setNewKeepMemories(true);
    setNewMirrorToBridge(false);
  }, [visible, client]);

  const toggleChannelMember = (agentId: string, makeLead = false) => {
    setMembership(({ members, lead }) => {
      const next = members.includes(agentId)
        ? makeLead
          ? members
          : members.filter((key) => key !== agentId)
        : [...members, agentId];
      return {
        members: next,
        lead: makeLead ? agentId : lead && next.includes(lead) ? lead : (next[0] ?? null),
      };
    });
  };

  const input = {
    name: newChannelName.trim(),
    topic: newChannelTopic.trim(),
    instructions: newChannelInstructions.trim(),
    ownerAgentId: newChannelLeadId,
    memberAgentIds: newChannelMembers,
    routingMode: newRoutingMode,
    browserPolicy: newBrowserPolicy,
    keepMemoriesInChannel: newKeepMemories,
    mirrorToBridge: newMirrorToBridge,
  };
  const missing = newChannelMembers.filter((key) => !agents.some((agent) => agent.id === key));
  const {
    showSheet,
    busy: creatingChannel,
    error: createChannelError,
    submit,
    close,
  } = useCreationAction({
    client,
    visible,
    isVpsHost,
    onCreated,
    onClose,
    draftKey: JSON.stringify([input, missing]),
    label: language === "id" ? `Buat kanal “${input.name}”` : `Create channel “${input.name}”`,
    validationError: !input.name
      ? strings.hubChannelNameRequired
      : missing.length
        ? language === "id"
          ? "Periksa anggota yang tidak tersedia."
          : "Review unavailable members."
        : undefined,
    fallbackError: strings.hubCreateChannelFailed,
    create: (activeClient, pin, prompt) => activeClient.createChannel(input, pin, prompt),
  });

  return (
    <KeyboardSheetModal
      visible={showSheet}
      animationType="none"
      onClose={close}
      header={
        <View style={styles.agentTopRow}>
          <Text style={styles.modalTitle}>{strings.hubCreateChannelTitle}</Text>
          <Pressable hitSlop={10} accessibilityLabel={strings.hubCloseCreateChannelA11y} onPress={close}>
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

      <ExpandableTextArea
        label={language === "id" ? "Instruksi Kanal (Opsional)" : "Channel Instructions (Optional)"}
        modalTitle={language === "id" ? "Instruksi Kanal" : "Channel Instructions"}
        minHeight={72}
        value={newChannelInstructions}
        onChangeText={setNewChannelInstructions}
        placeholder={
          language === "id"
            ? "Aturan bersama untuk semua agen di kanal ini..."
            : "Shared rules every agent follows in this channel..."
        }
      />

      <Text style={styles.modalLabel}>
        {language === "id" ? "Mode Routing Kolaborasi" : "Collaboration Routing Mode"}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(
          [
            { id: "lead" as const, label: language === "id" ? "Ketua (Default)" : "Lead-First" },
            { id: "broadcast" as const, label: language === "id" ? "Siaran (@all)" : "Broadcast (@all)" },
            { id: "round-table" as const, label: language === "id" ? "Diskusi Berantai" : "Round-Table" },
          ] as const
        ).map((opt) => {
          const active = newRoutingMode === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => setNewRoutingMode(opt.id)}
              style={[styles.modalChip, active && styles.modalChipActive]}
            >
              <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {agents.length > 0 || missing.length > 0 ? (
        <>
          <Text style={styles.modalLabel}>
            {t("hubChannelMembersLabel", { count: newChannelMembers.length })}
            {language === "id" ? " · Tekan lama untuk Ketua" : " · Long-press for Lead"}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {missing.map((key) => (
              <Pressable key={key} onPress={() => toggleChannelMember(key)} style={styles.modalChip}>
                <Text style={styles.errorText}>
                  {language === "id"
                    ? `Keluarkan agen yang tidak tersedia (${key})`
                    : `Remove unavailable agent (${key})`}
                </Text>
              </Pressable>
            ))}
            {agents.map((a) => {
              const active = newChannelMembers.includes(a.id);
              const isLead = newChannelLeadId === a.id && active;
              return (
                <Pressable
                  key={a.id}
                  onPress={() => toggleChannelMember(a.id)}
                  onLongPress={() => toggleChannelMember(a.id, true)}
                  style={[styles.modalChip, active && styles.modalChipActive]}
                >
                  <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>
                    {a.name}
                    {isLead ? ` ★` : ""}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}

      <Text style={styles.modalLabel}>{language === "id" ? "Kebijakan Peramban" : "Browser Policy"}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(
          [
            { id: "shared" as const, label: language === "id" ? "Bersama" : "Shared" },
            { id: "unrestricted" as const, label: language === "id" ? "Tanpa batas" : "Unrestricted" },
            { id: "restricted" as const, label: language === "id" ? "Terbatas" : "Restricted" },
          ] as const
        ).map((opt) => {
          const active = newBrowserPolicy === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => setNewBrowserPolicy(opt.id)}
              style={[styles.modalChip, active && styles.modalChipActive]}
            >
              <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <Text style={[styles.modalLabel, { flex: 1, marginTop: 0 }]}>
          {language === "id" ? "Simpan memori khusus di kanal ini" : "Keep memories isolated in channel"}
        </Text>
        <Switch value={newKeepMemories} onValueChange={setNewKeepMemories} />
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <Text style={[styles.modalLabel, { flex: 1, marginTop: 0 }]}>
          {language === "id" ? "Mirror pesan ke Bridge eksternal" : "Mirror messages to external bridges"}
        </Text>
        <Switch value={newMirrorToBridge} onValueChange={setNewMirrorToBridge} />
      </View>

      {createChannelError ? <Text style={styles.errorText}>{createChannelError}</Text> : null}

      <Pressable
        disabled={creatingChannel || !newChannelName.trim()}
        onPress={() => void submit()}
        style={[
          styles.createSubmitBtn,
          (creatingChannel || !newChannelName.trim()) && {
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
