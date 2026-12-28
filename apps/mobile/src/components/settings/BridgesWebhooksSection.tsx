import type {
  Agent,
  Channel,
  CreateMessagingBridgeInput,
  CreateWebhookInput,
  MessagingBridge,
  MessagingPlatform,
  WebhookRoute,
  Workflow,
  WsServerEvent,
} from "@sapbot/contracts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import type { SapBotMobileClient } from "../../client";
import { type SapBotMobileStrings, useI18n } from "../../i18n";
import type { SettingsStyles } from "../../styles/settingsStyles";
import type { HorizonPalette } from "../../theme";
import { confirmDestructiveAction } from "../../utils/chatHelpers";
import { useOptionalAppPinLock } from "../AppPinLockGate";
import { isAdminPinRequiredError } from "../agents/shared";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MotionEntrance, MotionPressable } from "../MobileMotion";

const PLATFORM_OPTIONS: ReadonlyArray<{ id: MessagingPlatform; label: string }> = [
  { id: "whatsapp", label: "WhatsApp QR" },
  { id: "telegram", label: "Telegram" },
  { id: "discord", label: "Discord" },
  { id: "slack", label: "Slack" },
];

type PendingPinTask = (pin: string) => Promise<void>;

export interface BridgesWebhooksSectionProps {
  client: SapBotMobileClient | null;
  hostUrl: string | null;
  agents: Agent[];
  sessionAdminPin: string;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  onSetSessionAdminPin: (pin: string) => void;
  subscribeEvents?: (listener: (event: WsServerEvent) => void) => () => void;
}

function getStatusColor(status: MessagingBridge["status"], palette: HorizonPalette): string {
  switch (status) {
    case "active":
      return palette.emerald;
    case "awaiting_qr":
      return palette.amber;
    case "error":
      return palette.danger;
    default:
      return palette.textMuted;
  }
}

export function buildPublicWebhookUrl(hostUrl: string | null, slug: string): string {
  const base = (hostUrl ?? "").trim().replace(/\/+$/, "");
  const cleanSlug = encodeURIComponent(slug.trim());
  return base ? `${base}/webhooks/${cleanSlug}` : `/webhooks/${cleanSlug}`;
}

function TargetPickerSection<T extends "agent" | "channel" | "workflow">({
  types,
  selectedType,
  onSelectType,
  options,
  selectedId,
  onSelectId,
  strings,
  styles,
}: {
  types: ReadonlyArray<{ id: T; label: string }>;
  selectedType: T;
  onSelectType: (next: T) => void;
  options: ReadonlyArray<{ id: string; label: string }>;
  selectedId: string;
  onSelectId: (next: string) => void;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
}) {
  return (
    <>
      <Text style={styles.fieldLabel}>{strings.settingsBridgesTargetTypeLabel}</Text>
      <View style={styles.agentChipsRow}>
        {types.map((tt) => {
          const active = selectedType === tt.id;
          return (
            <Pressable
              key={tt.id}
              onPress={() => onSelectType(tt.id)}
              style={[styles.agentChip, active && styles.agentChipActive]}
            >
              <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>{tt.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.fieldLabel}>{strings.settingsBridgesTargetLabel}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.agentChipsRow}
      >
        {options.map((opt) => {
          const active = selectedId === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => onSelectId(opt.id)}
              style={[styles.agentChip, active && styles.agentChipActive]}
            >
              <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </>
  );
}

export function BridgesWebhooksSection({
  client,
  hostUrl,
  agents,
  sessionAdminPin,
  palette,
  strings,
  styles,
  onSetSessionAdminPin,
  subscribeEvents,
}: BridgesWebhooksSectionProps) {
  const { t } = useI18n();
  const pinLock = useOptionalAppPinLock();

  const [bridges, setBridges] = useState<MessagingBridge[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRoute[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loading, setLoading] = useState(false);

  const [bridgesOpen, setBridgesOpen] = useState(false);
  const [webhooksOpen, setWebhooksOpen] = useState(false);

  const [bridgeNotice, setBridgeNotice] = useState<string | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [webhookNotice, setWebhookNotice] = useState<string | null>(null);
  const [webhookError, setWebhookError] = useState<string | null>(null);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pinDraft, setPinDraft] = useState("");
  const [pendingPinScope, setPendingPinScope] = useState<"bridges" | "webhooks" | null>(null);
  const [pendingPinTask, setPendingPinTask] = useState<PendingPinTask | null>(null);

  // Create Bridge Form
  const [createBridgeOpen, setCreateBridgeOpen] = useState(false);
  const [bridgePlatform, setBridgePlatform] = useState<MessagingPlatform>("whatsapp");
  const [bridgeName, setBridgeName] = useState("");
  const [bridgeTargetType, setBridgeTargetType] = useState<"agent" | "channel">("agent");
  const [bridgeTargetId, setBridgeTargetId] = useState("");
  const [bridgeBotToken, setBridgeBotToken] = useState("");
  const [bridgeWebhookUrl, setBridgeWebhookUrl] = useState("");
  const [bridgeAllowedChatId, setBridgeAllowedChatId] = useState("");
  const [bridgeAllowedSenders, setBridgeAllowedSenders] = useState("");

  // Create Webhook Form
  const [createWebhookOpen, setCreateWebhookOpen] = useState(false);
  const [webhookName, setWebhookName] = useState("");
  const [webhookSlug, setWebhookSlug] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [webhookTargetType, setWebhookTargetType] = useState<"agent" | "channel" | "workflow">("agent");
  const [webhookTargetId, setWebhookTargetId] = useState("");
  const [webhookPrompt, setWebhookPrompt] = useState("Webhook payload received:\n{{payload}}");

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const loadSeqRef = useRef(0);
  const busySessionRef = useRef<number | null>(null);
  const sessionAdminPinRef = useRef(sessionAdminPin);
  sessionAdminPinRef.current = sessionAdminPin;
  const onSetSessionAdminPinRef = useRef(onSetSessionAdminPin);
  onSetSessionAdminPinRef.current = onSetSessionAdminPin;
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      loadSeqRef.current += 1;
      busySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    loadSeqRef.current += 1;
    busySessionRef.current = null;
    setBridges([]);
    setWebhooks([]);
    setChannels([]);
    setWorkflows([]);
    setLoading(false);
    setBridgesOpen(false);
    setWebhooksOpen(false);
    setBridgeNotice(null);
    setBridgeError(null);
    setWebhookNotice(null);
    setWebhookError(null);
    setBusyKey(null);
    setPinDraft("");
    setPendingPinScope(null);
    setPendingPinTask(null);
    setCreateBridgeOpen(false);
    setBridgePlatform("whatsapp");
    setBridgeName("");
    setBridgeTargetType("agent");
    setBridgeTargetId("");
    setBridgeBotToken("");
    setBridgeWebhookUrl("");
    setBridgeAllowedChatId("");
    setBridgeAllowedSenders("");
    setCreateWebhookOpen(false);
    setWebhookName("");
    setWebhookSlug("");
    setWebhookSecret("");
    setWebhookTargetType("agent");
    setWebhookTargetId("");
    setWebhookPrompt("Webhook payload received:\n{{payload}}");
  }, [client]);

  const loadAllData = useCallback(async () => {
    if (!client) return;
    const session = hostSessionRef.current;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const [brRes, whRes, chRes, wfRes] = await Promise.allSettled([
        client.listMessagingBridges(),
        client.listWebhooks(),
        client.listChannels(),
        client.listWorkflows(),
      ]);
      if (!mountedRef.current || hostSessionRef.current !== session || loadSeqRef.current !== seq) {
        return;
      }
      if (brRes.status === "fulfilled") setBridges(brRes.value);
      if (whRes.status === "fulfilled") setWebhooks(whRes.value);
      if (chRes.status === "fulfilled") setChannels(chRes.value);
      if (wfRes.status === "fulfilled") setWorkflows(wfRes.value);
    } finally {
      if (mountedRef.current && hostSessionRef.current === session && loadSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [client]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  useEffect(() => {
    if (!client || !subscribeEvents) return;
    const session = hostSessionRef.current;
    return subscribeEvents((event) => {
      if (!mountedRef.current || hostSessionRef.current !== session) return;
      if (event.type !== "bridge.upserted") return;
      const updated = event.bridge;
      setBridges((prev) => {
        const exists = prev.some((b) => b.id === updated.id);
        return exists ? prev.map((b) => (b.id === updated.id ? updated : b)) : [updated, ...prev];
      });
    });
  }, [client, subscribeEvents]);

  const bridgeTargetOptions = useMemo(() => {
    if (bridgeTargetType === "channel") {
      return channels.map((c) => ({ id: c.id, label: c.name }));
    }
    return agents.map((a) => ({ id: a.id, label: a.name }));
  }, [agents, channels, bridgeTargetType]);

  const webhookTargetOptions = useMemo(() => {
    if (webhookTargetType === "channel") {
      return channels.map((c) => ({ id: c.id, label: c.name }));
    }
    if (webhookTargetType === "workflow") {
      return workflows.map((w) => ({ id: w.id, label: w.name }));
    }
    return agents.map((a) => ({ id: a.id, label: a.name }));
  }, [agents, channels, workflows, webhookTargetType]);

  useEffect(() => {
    if (bridgeTargetOptions.length === 0) {
      if (bridgeTargetId !== "") setBridgeTargetId("");
      return;
    }
    if (!bridgeTargetOptions.some((o) => o.id === bridgeTargetId)) {
      const first = bridgeTargetOptions[0];
      if (first) setBridgeTargetId(first.id);
    }
  }, [bridgeTargetOptions, bridgeTargetId]);

  useEffect(() => {
    if (webhookTargetOptions.length === 0) {
      if (webhookTargetId !== "") setWebhookTargetId("");
      return;
    }
    if (!webhookTargetOptions.some((o) => o.id === webhookTargetId)) {
      const first = webhookTargetOptions[0];
      if (first) setWebhookTargetId(first.id);
    }
  }, [webhookTargetOptions, webhookTargetId]);

  const targetNameLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of agents) map.set(`agent:${a.id}`, a.name);
    for (const c of channels) map.set(`channel:${c.id}`, `#${c.name}`);
    for (const w of workflows) map.set(`workflow:${w.id}`, w.name);
    return map;
  }, [agents, channels, workflows]);

  const runWithAdminPin = useCallback(
    async (
      scope: "bridges" | "webhooks",
      key: string,
      task: (pin: string, isCurrentSession: () => boolean) => Promise<void>,
      pinOverride?: string,
    ) => {
      const session = hostSessionRef.current;
      if (busySessionRef.current === session) return;
      const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
      const currentAdminPin = sessionAdminPinRef.current;
      const effectivePin = (pinOverride ?? currentAdminPin).trim();
      busySessionRef.current = session;
      setBusyKey(key);
      if (scope === "bridges") {
        setBridgeError(null);
      } else {
        setWebhookError(null);
      }
      try {
        await task(effectivePin, isCurrentSession);
        if (!isCurrentSession()) return;
        if (effectivePin && effectivePin !== sessionAdminPinRef.current) {
          onSetSessionAdminPinRef.current(effectivePin);
        }
        setPendingPinScope(null);
        setPendingPinTask(null);
        setPinDraft("");
      } catch (err) {
        if (!isCurrentSession()) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (isAdminPinRequiredError(err)) {
          if (sessionAdminPinRef.current.trim()) {
            onSetSessionAdminPinRef.current("");
          }
          setPendingPinScope(scope);
          setPendingPinTask(() => async (nextPin: string) => {
            if (!mountedRef.current || hostSessionRef.current !== session) return;
            await runWithAdminPin(scope, key, task, nextPin);
          });
        }
        if (scope === "bridges") {
          setBridgeError(msg);
        } else {
          setWebhookError(msg);
        }
      } finally {
        if (busySessionRef.current === session) {
          busySessionRef.current = null;
        }
        if (isCurrentSession()) {
          setBusyKey(null);
        }
      }
    },
    [],
  );

  const handleSubmitCreateBridge = () => {
    if (!client || busySessionRef.current === hostSessionRef.current) return;
    const cleanName = bridgeName.trim();
    const cleanTargetId = bridgeTargetId.trim();
    if (!cleanName || !cleanTargetId) return;

    const senders = bridgeAllowedSenders
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const input: CreateMessagingBridgeInput = {
      platform: bridgePlatform,
      name: cleanName,
      targetType: bridgeTargetType,
      targetId: cleanTargetId,
      inboundMode:
        bridgePlatform === "whatsapp"
          ? "baileys-qr"
          : bridgePlatform === "telegram" && bridgeBotToken.trim()
            ? "polling"
            : bridgePlatform === "discord" && bridgeBotToken.trim()
              ? "gateway"
              : "webhook",
      ...(bridgeBotToken.trim() ? { botToken: bridgeBotToken.trim() } : {}),
      ...(bridgeWebhookUrl.trim() ? { webhookUrl: bridgeWebhookUrl.trim() } : {}),
      ...(bridgeAllowedChatId.trim() ? { allowedChatId: bridgeAllowedChatId.trim() } : {}),
      ...(senders.length > 0 ? { allowedSenders: senders } : {}),
      enabled: true,
    };

    void runWithAdminPin("bridges", "create-bridge", async (pin, isCurrentSession) => {
      const created = await client.createMessagingBridge(input, pin || undefined);
      if (!isCurrentSession()) return;
      setBridges((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
      setBridgeName("");
      setBridgeBotToken("");
      setBridgeWebhookUrl("");
      setBridgeAllowedChatId("");
      setBridgeAllowedSenders("");
      setCreateBridgeOpen(false);
      setBridgeNotice(tRef.current("settingsBridgesCreatedNotice", { name: created.name }));
    });
  };

  const handleToggleBridge = (bridge: MessagingBridge, enabled: boolean) => {
    if (!client || busySessionRef.current === hostSessionRef.current) return;
    setBridgeNotice(null);
    void runWithAdminPin("bridges", `toggle-${bridge.id}`, async (pin, isCurrentSession) => {
      const updated = await client.toggleMessagingBridge(bridge.id, enabled, pin || undefined);
      if (!isCurrentSession()) return;
      if (updated) {
        setBridges((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      } else {
        await loadAllData();
      }
    });
  };

  const handleTestBridge = (bridge: MessagingBridge) => {
    if (!client || busySessionRef.current === hostSessionRef.current) return;
    setBridgeNotice(null);
    void runWithAdminPin("bridges", `test-${bridge.id}`, async (pin, isCurrentSession) => {
      const res = await client.testMessagingBridge(bridge.id, undefined, pin || undefined);
      if (!isCurrentSession()) return;
      if (res.ok) {
        setBridgeNotice(stringsRef.current.settingsBridgesTestOk);
      } else {
        setBridgeError(tRef.current("settingsBridgesTestFailed", { error: res.error ?? "Unknown error" }));
      }
    });
  };

  const handleConnectWhatsApp = (bridge: MessagingBridge) => {
    if (!client || busySessionRef.current === hostSessionRef.current) return;
    setBridgeNotice(null);
    void runWithAdminPin("bridges", `wa-connect-${bridge.id}`, async (pin, isCurrentSession) => {
      const res = await client.connectWhatsAppBridge(bridge.id, pin || undefined);
      if (!isCurrentSession()) return;
      setBridges((prev) =>
        prev.map((b) =>
          b.id === bridge.id
            ? {
                ...b,
                qrDataUrl: res.qrDataUrl ?? b.qrDataUrl,
                status:
                  res.status === "awaiting_qr" || res.status === "active" || res.status === "error"
                    ? res.status
                    : "awaiting_qr",
              }
            : b,
        ),
      );
    });
  };

  const handleDisconnectWhatsApp = (bridge: MessagingBridge) => {
    if (!client || busySessionRef.current === hostSessionRef.current) return;
    setBridgeNotice(null);
    void runWithAdminPin("bridges", `wa-disconnect-${bridge.id}`, async (pin, isCurrentSession) => {
      await client.disconnectWhatsAppBridge(bridge.id, pin || undefined);
      if (!isCurrentSession()) return;
      setBridges((prev) =>
        prev.map((b) =>
          b.id === bridge.id ? { ...b, qrDataUrl: null, connectedIdentity: null, status: "idle" } : b,
        ),
      );
    });
  };

  const handleDeleteBridge = (bridge: MessagingBridge) => {
    const session = hostSessionRef.current;
    if (!client || busySessionRef.current === session) return;
    confirmDestructiveAction(
      strings.settingsBridgesDeleteConfirmTitle,
      t("settingsBridgesDeleteConfirmBody", { name: bridge.name }),
      strings,
      () => {
        if (!mountedRef.current || hostSessionRef.current !== session) return;
        void runWithAdminPin("bridges", `delete-bridge-${bridge.id}`, async (pin, isCurrentSession) => {
          await client.deleteMessagingBridge(bridge.id, pin || undefined);
          if (!isCurrentSession()) return;
          setBridges((prev) => prev.filter((b) => b.id !== bridge.id));
        });
      },
      strings.deleteText,
    );
  };

  const handleSubmitCreateWebhook = () => {
    if (!client || busySessionRef.current === hostSessionRef.current) return;
    const cleanName = webhookName.trim();
    const cleanSlug = webhookSlug.trim().replace(/[^a-zA-Z0-9_-]+/g, "-");
    const cleanTargetId = webhookTargetId.trim();
    if (!cleanName || !cleanSlug || !cleanTargetId) return;

    const input: CreateWebhookInput = {
      name: cleanName,
      slug: cleanSlug,
      ...(webhookSecret.trim() ? { secret: webhookSecret.trim() } : {}),
      targetType: webhookTargetType,
      targetId: cleanTargetId,
      promptTemplate: webhookPrompt.trim() || "Webhook payload received:\n{{payload}}",
      enabled: true,
    };

    void runWithAdminPin("webhooks", "create-webhook", async (pin, isCurrentSession) => {
      const created = await client.createWebhook(input, pin || undefined);
      if (!isCurrentSession()) return;
      setWebhooks((prev) => [created, ...prev.filter((w) => w.id !== created.id)]);
      setWebhookName("");
      setWebhookSlug("");
      setWebhookSecret("");
      setCreateWebhookOpen(false);
      setWebhookNotice(tRef.current("settingsWebhooksCreatedNotice", { name: created.name }));
    });
  };

  const handleDeleteWebhook = (hook: WebhookRoute) => {
    const session = hostSessionRef.current;
    if (!client || busySessionRef.current === session) return;
    confirmDestructiveAction(
      strings.settingsWebhooksDeleteConfirmTitle,
      t("settingsWebhooksDeleteConfirmBody", { name: hook.name }),
      strings,
      () => {
        if (!mountedRef.current || hostSessionRef.current !== session) return;
        void runWithAdminPin("webhooks", `delete-webhook-${hook.id}`, async (pin, isCurrentSession) => {
          await client.deleteWebhook(hook.id, pin || undefined);
          if (!isCurrentSession()) return;
          setWebhooks((prev) => prev.filter((w) => w.id !== hook.id));
        });
      },
      strings.deleteText,
    );
  };

  const handleCopyWebhookUrl = async (slug: string) => {
    const session = hostSessionRef.current;
    const url = buildPublicWebhookUrl(hostUrl, slug);
    try {
      const nav = (
        globalThis as { navigator?: { clipboard?: { writeText?: (value: string) => Promise<void> } } }
      ).navigator;
      if (Platform.OS === "web" && nav?.clipboard?.writeText) {
        await nav.clipboard.writeText(url);
      } else {
        const shareFn = () => Share.share({ message: url, title: slug });
        await (pinLock ? pinLock.runWithPickerGuard(shareFn) : shareFn());
      }
      if (!mountedRef.current || hostSessionRef.current !== session) return;
      setWebhookNotice(stringsRef.current.settingsWebhooksCopiedNotice);
    } catch {
      // Ignore cancelled share sheet
    }
  };

  const renderInlinePinPrompt = (scope: "bridges" | "webhooks", label: string) => {
    if (pendingPinScope !== scope || !pendingPinTask) return null;
    const isBusy = Boolean(busyKey);
    return (
      <View style={styles.pinBox}>
        <Text style={styles.muted}>{label}</Text>
        <BiometricRemotePinButton
          disabled={isBusy}
          onUnlocked={(pin) => {
            setPinDraft(pin);
            void pendingPinTask(pin);
          }}
        />
        <TextInput
          value={pinDraft}
          onChangeText={setPinDraft}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={32}
          placeholder="PIN"
          placeholderTextColor={palette.textSubtle}
          onSubmitEditing={() => {
            if (pinDraft.trim()) void pendingPinTask(pinDraft.trim());
          }}
          style={styles.pinInput}
        />
        <MotionPressable
          haptic="light"
          disabled={isBusy || !pinDraft.trim()}
          onPress={() => {
            if (pinDraft.trim()) void pendingPinTask(pinDraft.trim());
          }}
          style={[styles.primaryCompactBtn, (isBusy || !pinDraft.trim()) && styles.disabled]}
        >
          <Text style={styles.primaryCompactBtnText}>{strings.settingsConfirmAdminPinBtn}</Text>
        </MotionPressable>
      </View>
    );
  };

  const activeBridgeCount = bridges.filter((b) => b.enabled && b.status === "active").length;

  return (
    <>
      <MotionEntrance delayMs={140}>
        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardEyebrow}>{strings.settingsBridgesTitle}</Text>
            <View style={styles.policyBadge}>
              <Text style={styles.policyBadgeText}>
                {t("settingsBridgesSummaryLine", {
                  bridges: activeBridgeCount,
                  webhooks: webhooks.length,
                })}
              </Text>
            </View>
          </View>
          <Text style={styles.muted}>{strings.settingsBridgesDesc}</Text>
          <View style={styles.pinActionRow}>
            <MotionPressable
              haptic="light"
              style={styles.pillBtn}
              onPress={() => {
                setBridgesOpen(true);
                setBridgeNotice(null);
                setBridgeError(null);
                void loadAllData();
              }}
            >
              <Text style={styles.pillBtnText}>
                {t("settingsBridgesManageBtn", { count: bridges.length })}
              </Text>
            </MotionPressable>
            <MotionPressable
              haptic="light"
              style={styles.pillBtn}
              onPress={() => {
                setWebhooksOpen(true);
                setWebhookNotice(null);
                setWebhookError(null);
                void loadAllData();
              }}
            >
              <Text style={styles.pillBtnText}>
                {t("settingsWebhooksManageBtn", { count: webhooks.length })}
              </Text>
            </MotionPressable>
          </View>
        </View>
      </MotionEntrance>

      <KeyboardSheetModal
        visible={bridgesOpen}
        onClose={() => {
          setBridgesOpen(false);
          if (pendingPinScope === "bridges") {
            setPendingPinScope(null);
            setPendingPinTask(null);
            setPinDraft("");
          }
        }}
        contentContainerStyle={{ gap: 10 }}
        header={
          <View style={{ gap: 10, paddingBottom: 6 }}>
            <View style={styles.rowBetween}>
              <Text style={styles.pageTitle}>{strings.settingsBridgesModalTitle}</Text>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  setBridgesOpen(false);
                  if (pendingPinScope === "bridges") {
                    setPendingPinScope(null);
                    setPendingPinTask(null);
                    setPinDraft("");
                  }
                }}
                style={styles.pillBtn}
              >
                <Text style={styles.pillBtnText}>{strings.close}</Text>
              </Pressable>
            </View>
            <View style={styles.pinActionRow}>
              <MotionPressable
                haptic="light"
                style={styles.primaryCompactBtn}
                onPress={() => setCreateBridgeOpen((v) => !v)}
              >
                <Text style={styles.primaryCompactBtnText}>
                  {createBridgeOpen ? strings.cancel : strings.settingsBridgesNewBtn}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                style={styles.secondaryBtn}
                disabled={loading}
                onPress={() => void loadAllData()}
              >
                <Text style={styles.secondaryBtnText}>
                  {loading ? strings.loading : strings.settingsAuditRefreshBtn}
                </Text>
              </MotionPressable>
            </View>
          </View>
        }
      >
        {bridgeNotice ? <Text style={styles.policyNotice}>{bridgeNotice}</Text> : null}
        {bridgeError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{bridgeError}</Text>
          </View>
        ) : null}

        {renderInlinePinPrompt("bridges", strings.settingsBridgesPinPromptLabel)}

        {createBridgeOpen ? (
          <View style={[styles.accountRow, { gap: 8 }]}>
            <Text style={styles.fieldLabel}>{strings.settingsBridgesPlatformLabel}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.agentChipsRow}
            >
              {PLATFORM_OPTIONS.map((opt) => {
                const active = bridgePlatform === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setBridgePlatform(opt.id)}
                    style={[styles.agentChip, active && styles.agentChipActive]}
                  >
                    <Text style={[styles.agentChipText, active && styles.agentChipTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Text style={styles.fieldLabel}>{strings.settingsBridgesNameLabel}</Text>
            <TextInput
              value={bridgeName}
              onChangeText={setBridgeName}
              placeholder={strings.settingsBridgesNamePlaceholder}
              placeholderTextColor={palette.textSubtle}
              style={styles.pinInput}
            />

            <TargetPickerSection
              types={[
                { id: "agent", label: strings.settingsBridgesTargetTypeAgent },
                { id: "channel", label: strings.settingsBridgesTargetTypeChannel },
              ]}
              selectedType={bridgeTargetType}
              onSelectType={setBridgeTargetType}
              options={bridgeTargetOptions}
              selectedId={bridgeTargetId}
              onSelectId={setBridgeTargetId}
              strings={strings}
              styles={styles}
            />

            {bridgePlatform !== "whatsapp" ? (
              <>
                <Text style={styles.fieldLabel}>{strings.settingsBridgesBotTokenLabel}</Text>
                <TextInput
                  value={bridgeBotToken}
                  onChangeText={setBridgeBotToken}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder={strings.settingsBridgesBotTokenPlaceholder}
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              </>
            ) : null}

            {bridgePlatform === "discord" || bridgePlatform === "slack" ? (
              <>
                <Text style={styles.fieldLabel}>{strings.settingsBridgesWebhookUrlLabel}</Text>
                <TextInput
                  value={bridgeWebhookUrl}
                  onChangeText={setBridgeWebhookUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="https://..."
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              </>
            ) : null}

            {bridgePlatform === "whatsapp" ? (
              <>
                <Text style={styles.fieldLabel}>{strings.settingsBridgesAllowedSendersLabel}</Text>
                <TextInput
                  value={bridgeAllowedSenders}
                  onChangeText={setBridgeAllowedSenders}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="628123456789, ..."
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              </>
            ) : (
              <>
                <Text style={styles.fieldLabel}>{strings.settingsBridgesAllowedChatLabel}</Text>
                <TextInput
                  value={bridgeAllowedChatId}
                  onChangeText={setBridgeAllowedChatId}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="123456789"
                  placeholderTextColor={palette.textSubtle}
                  style={styles.pinInput}
                />
              </>
            )}

            <MotionPressable
              haptic="light"
              disabled={busyKey === "create-bridge" || !bridgeName.trim() || !bridgeTargetId.trim()}
              onPress={handleSubmitCreateBridge}
              style={[
                styles.primaryCompactBtn,
                (busyKey === "create-bridge" || !bridgeName.trim() || !bridgeTargetId.trim()) &&
                  styles.disabled,
              ]}
            >
              <Text style={styles.primaryCompactBtnText}>{strings.settingsBridgesCreateBtn}</Text>
            </MotionPressable>
          </View>
        ) : null}

        {bridges.length === 0 ? (
          <Text style={styles.muted}>{strings.settingsBridgesEmpty}</Text>
        ) : (
          bridges.map((bridge) => {
            const targetLabel =
              targetNameLookup.get(`${bridge.targetType}:${bridge.targetId}`) ?? bridge.targetId;
            const statusColor = getStatusColor(bridge.status, palette);
            const isTesting = busyKey === `test-${bridge.id}`;
            const isConnectingWa = busyKey === `wa-connect-${bridge.id}`;

            return (
              <View key={bridge.id} style={[styles.accountRow, { gap: 8 }]}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={styles.accountEmail} numberOfLines={1}>
                      {bridge.name}
                    </Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {bridge.platform.toUpperCase()} → {targetLabel}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <View style={[styles.policyBadge, { borderColor: statusColor }]}>
                      <Text style={[styles.policyBadgeText, { color: statusColor }]}>{bridge.status}</Text>
                    </View>
                    <Switch
                      value={bridge.enabled}
                      disabled={busyKey === `toggle-${bridge.id}`}
                      onValueChange={(nextVal) => handleToggleBridge(bridge, nextVal)}
                      trackColor={{ false: palette.borderStrong, true: palette.emerald }}
                      thumbColor="#FFFFFF"
                    />
                  </View>
                </View>

                {bridge.connectedIdentity ? (
                  <Text style={[styles.muted, { color: palette.emerald }]}>
                    {t("settingsBridgesWaConnectedAs", { identity: bridge.connectedIdentity })}
                  </Text>
                ) : null}
                {bridge.lastError ? (
                  <Text style={[styles.muted, { color: palette.danger }]}>{bridge.lastError}</Text>
                ) : null}

                {bridge.platform === "whatsapp" && bridge.qrDataUrl ? (
                  <View style={{ alignItems: "center", gap: 6, paddingVertical: 6 }}>
                    <Image
                      source={{ uri: bridge.qrDataUrl }}
                      style={{ width: 204, height: 204, borderRadius: 12, backgroundColor: "#FFFFFF" }}
                      resizeMode="contain"
                    />
                    <Text style={[styles.muted, { textAlign: "center" }]}>
                      {strings.settingsBridgesWaQrHint}
                    </Text>
                  </View>
                ) : bridge.platform === "whatsapp" && (bridge.status === "awaiting_qr" || isConnectingWa) ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <ActivityIndicator size="small" color={palette.amber} />
                    <Text style={styles.muted}>{strings.settingsBridgesWaInitializing}</Text>
                  </View>
                ) : null}

                <View style={styles.pinActionRow}>
                  {bridge.platform === "whatsapp" ? (
                    bridge.status === "active" || bridge.status === "awaiting_qr" ? (
                      <MotionPressable
                        haptic="light"
                        disabled={Boolean(busyKey)}
                        onPress={() => handleDisconnectWhatsApp(bridge)}
                        style={styles.secondaryBtn}
                      >
                        <Text style={styles.secondaryBtnText}>{strings.settingsBridgesWaDisconnectBtn}</Text>
                      </MotionPressable>
                    ) : (
                      <MotionPressable
                        haptic="light"
                        disabled={Boolean(busyKey)}
                        onPress={() => handleConnectWhatsApp(bridge)}
                        style={styles.primaryCompactBtn}
                      >
                        <Text style={styles.primaryCompactBtnText}>
                          {strings.settingsBridgesWaConnectBtn}
                        </Text>
                      </MotionPressable>
                    )
                  ) : null}

                  <MotionPressable
                    haptic="light"
                    disabled={Boolean(busyKey)}
                    onPress={() => handleTestBridge(bridge)}
                    style={styles.secondaryBtn}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {isTesting ? strings.settingsBridgesTestingBtn : strings.settingsBridgesTestBtn}
                    </Text>
                  </MotionPressable>

                  <MotionPressable
                    haptic="warning"
                    disabled={Boolean(busyKey)}
                    onPress={() => handleDeleteBridge(bridge)}
                    style={[styles.secondaryBtn, { borderColor: palette.danger }]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: palette.danger }]}>
                      {strings.deleteText}
                    </Text>
                  </MotionPressable>
                </View>
              </View>
            );
          })
        )}
      </KeyboardSheetModal>

      <KeyboardSheetModal
        visible={webhooksOpen}
        onClose={() => {
          setWebhooksOpen(false);
          if (pendingPinScope === "webhooks") {
            setPendingPinScope(null);
            setPendingPinTask(null);
            setPinDraft("");
          }
        }}
        contentContainerStyle={{ gap: 10 }}
        header={
          <View style={{ gap: 10, paddingBottom: 6 }}>
            <View style={styles.rowBetween}>
              <Text style={styles.pageTitle}>{strings.settingsWebhooksModalTitle}</Text>
              <Pressable
                hitSlop={8}
                onPress={() => {
                  setWebhooksOpen(false);
                  if (pendingPinScope === "webhooks") {
                    setPendingPinScope(null);
                    setPendingPinTask(null);
                    setPinDraft("");
                  }
                }}
                style={styles.pillBtn}
              >
                <Text style={styles.pillBtnText}>{strings.close}</Text>
              </Pressable>
            </View>
            <View style={styles.pinActionRow}>
              <MotionPressable
                haptic="light"
                style={styles.primaryCompactBtn}
                onPress={() => setCreateWebhookOpen((v) => !v)}
              >
                <Text style={styles.primaryCompactBtnText}>
                  {createWebhookOpen ? strings.cancel : strings.settingsWebhooksNewBtn}
                </Text>
              </MotionPressable>
              <MotionPressable
                haptic="light"
                style={styles.secondaryBtn}
                disabled={loading}
                onPress={() => void loadAllData()}
              >
                <Text style={styles.secondaryBtnText}>
                  {loading ? strings.loading : strings.settingsAuditRefreshBtn}
                </Text>
              </MotionPressable>
            </View>
          </View>
        }
      >
        {webhookNotice ? <Text style={styles.policyNotice}>{webhookNotice}</Text> : null}
        {webhookError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>{webhookError}</Text>
          </View>
        ) : null}

        {renderInlinePinPrompt("webhooks", strings.settingsWebhooksPinPromptLabel)}

        {createWebhookOpen ? (
          <View style={[styles.accountRow, { gap: 8 }]}>
            <Text style={styles.fieldLabel}>{strings.settingsWebhooksNameLabel}</Text>
            <TextInput
              value={webhookName}
              onChangeText={setWebhookName}
              placeholder={strings.settingsWebhooksNamePlaceholder}
              placeholderTextColor={palette.textSubtle}
              style={styles.pinInput}
            />

            <Text style={styles.fieldLabel}>{strings.settingsWebhooksSlugLabel}</Text>
            <TextInput
              value={webhookSlug}
              onChangeText={setWebhookSlug}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="deploy-hook"
              placeholderTextColor={palette.textSubtle}
              style={styles.pinInput}
            />

            <Text style={styles.fieldLabel}>{strings.settingsWebhooksSecretLabel}</Text>
            <TextInput
              value={webhookSecret}
              onChangeText={setWebhookSecret}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="whsec_..."
              placeholderTextColor={palette.textSubtle}
              style={styles.pinInput}
            />

            <TargetPickerSection
              types={[
                { id: "agent", label: strings.settingsBridgesTargetTypeAgent },
                { id: "channel", label: strings.settingsBridgesTargetTypeChannel },
                { id: "workflow", label: strings.settingsBridgesTargetTypeWorkflow },
              ]}
              selectedType={webhookTargetType}
              onSelectType={setWebhookTargetType}
              options={webhookTargetOptions}
              selectedId={webhookTargetId}
              onSelectId={setWebhookTargetId}
              strings={strings}
              styles={styles}
            />

            <Text style={styles.fieldLabel}>{strings.settingsWebhooksPromptLabel}</Text>
            <TextInput
              value={webhookPrompt}
              onChangeText={setWebhookPrompt}
              multiline
              textAlignVertical="top"
              style={styles.promptInput}
            />

            <MotionPressable
              haptic="light"
              disabled={
                busyKey === "create-webhook" ||
                !webhookName.trim() ||
                !webhookSlug.trim() ||
                !webhookTargetId.trim()
              }
              onPress={handleSubmitCreateWebhook}
              style={[
                styles.primaryCompactBtn,
                (busyKey === "create-webhook" ||
                  !webhookName.trim() ||
                  !webhookSlug.trim() ||
                  !webhookTargetId.trim()) &&
                  styles.disabled,
              ]}
            >
              <Text style={styles.primaryCompactBtnText}>{strings.settingsWebhooksCreateBtn}</Text>
            </MotionPressable>
          </View>
        ) : null}

        {webhooks.length === 0 ? (
          <Text style={styles.muted}>{strings.settingsWebhooksEmpty}</Text>
        ) : (
          webhooks.map((hook) => {
            const targetLabel = targetNameLookup.get(`${hook.targetType}:${hook.targetId}`) ?? hook.targetId;
            const fullUrl = buildPublicWebhookUrl(hostUrl, hook.slug);
            return (
              <View key={hook.id} style={[styles.accountRow, { gap: 6 }]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.accountEmail, { flex: 1 }]} numberOfLines={1}>
                    {hook.name}
                  </Text>
                  <View style={styles.policyBadge}>
                    <Text style={styles.policyBadgeText}>
                      {t("settingsWebhooksTriggersCount", { count: hook.triggerCount })}
                    </Text>
                  </View>
                </View>
                <Text style={styles.muted} numberOfLines={1}>
                  {hook.targetType} → {targetLabel}
                </Text>
                <Text style={styles.kvSub} numberOfLines={2}>
                  {fullUrl}
                </Text>
                <View style={styles.pinActionRow}>
                  <MotionPressable
                    haptic="light"
                    onPress={() => void handleCopyWebhookUrl(hook.slug)}
                    style={styles.secondaryBtn}
                  >
                    <Text style={styles.secondaryBtnText}>{strings.settingsWebhooksCopyUrlBtn}</Text>
                  </MotionPressable>
                  <MotionPressable
                    haptic="warning"
                    disabled={Boolean(busyKey)}
                    onPress={() => handleDeleteWebhook(hook)}
                    style={[styles.secondaryBtn, { borderColor: palette.danger }]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: palette.danger }]}>
                      {strings.deleteText}
                    </Text>
                  </MotionPressable>
                </View>
              </View>
            );
          })
        )}
      </KeyboardSheetModal>
    </>
  );
}
