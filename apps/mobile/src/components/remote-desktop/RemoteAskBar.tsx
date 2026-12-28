import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useHost } from "../../context/HostContext";
import { useI18n } from "../../i18n";
import { remoteInstruction, remoteRecipient } from "../../remote-desktop/ask";
import type { RemoteDesktopStyles } from "../../styles/remoteDesktopStyles";
import { useHorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";

export function RemoteAskBar({
  target,
  styles,
  close,
  onSent,
}: {
  target: "VPS" | "Mac";
  styles: RemoteDesktopStyles;
  close: () => void;
  onSent: (text: string) => void;
}) {
  const { activeAgentId, agents, client } = useHost();
  const { strings, t } = useI18n();
  const palette = useHorizonPalette();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [chief, setChief] = useState<string | null>(null);
  const [chosen, setChosen] = useState(activeAgentId);
  const [loading, setLoading] = useState(!agents.some((a) => a.id === activeAgentId));
  const current = useRef(false);
  const pending = useRef(false);
  const recipient = remoteRecipient(agents, chosen, chief);
  useEffect(() => {
    current.current = true;
    let disposed = false;
    if (loading && client) {
      void client
        .getDailyBriefConfig()
        .then((config) => {
          if (!disposed) setChief(config.chiefAgentId);
        })
        .catch(() => {})
        .finally(() => {
          if (!disposed) setLoading(false);
        });
    }
    return () => {
      disposed = true;
      current.current = false;
    };
  }, [client, loading]);

  const ask = async () => {
    if (!client || !recipient || !text.trim() || pending.current || loading) return;
    pending.current = true;
    setSending(true);
    setFailed(false);
    try {
      await client.sendMessage(recipient.id, remoteInstruction(target, text), recipient.activeThreadId, [], {
        operationId: randomUUID(),
      });
      if (current.current) onSent(t("rdSent", { name: recipient.name }));
    } catch {
      if (current.current) setFailed(true);
    } finally {
      pending.current = false;
      if (current.current) setSending(false);
    }
  };
  return (
    <View style={styles.ask}>
      <Text style={styles.hintText} numberOfLines={1} accessibilityLiveRegion="polite">
        {failed
          ? strings.rdAskFailed
          : loading
            ? strings.loading
            : recipient
              ? `${target} · ${recipient.name}`
              : strings.rdNoAgent}
      </Text>
      {!loading && !recipient && (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.row}>
          {agents
            .filter((a) => !a.hidden)
            .map((agent) => (
              <Pressable
                key={agent.id}
                accessibilityRole="button"
                onPress={() => setChosen(agent.id)}
                style={styles.chip}
              >
                <Text style={styles.chipText}>{agent.name}</Text>
              </Pressable>
            ))}
        </ScrollView>
      )}
      <View style={styles.inputRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.close}
          style={styles.icon}
          onPress={close}
        >
          <MobileIcon name="x" color={palette.text} />
        </Pressable>
        <TextInput
          autoFocus
          editable={!sending}
          value={text}
          onChangeText={setText}
          accessibilityLabel={strings.rdAsk}
          style={styles.input}
          placeholderTextColor={palette.textMuted}
          placeholder={recipient && !loading ? t("rdAskHint", { name: recipient.name }) : strings.rdAsk}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={() => void ask()}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.send}
          disabled={!recipient || !text.trim() || loading || sending}
          style={[
            styles.icon,
            styles.chip,
            recipient && text.trim() && !loading && !sending ? styles.selected : null,
          ]}
          onPress={() => void ask()}
        >
          <MobileIcon
            name="arrow-up"
            color={recipient && text.trim() && !loading && !sending ? palette.onAccent : palette.text}
          />
        </Pressable>
      </View>
    </View>
  );
}
