import {
  type Agent,
  formatModelDisplayName,
  type PermissionMode,
  type ProviderAccount,
  type ProviderAvailability,
  type ReasoningEffort,
} from "@sapbot/contracts";
import { Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { SapBotMobileStrings } from "../../i18n";
import type { ChatStyles } from "../../styles/chatStyles";
import type { HorizonPalette } from "../../theme";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MobileBrandIcon } from "../MobileBrandIcon";
import { MobileIcon } from "../MobileIcons";

export function ModelPickerSheet({
  globalTurbo = false,
  visible,
  agent,
  agentColor,
  providers,
  activeProvider,
  filteredProviderModels,
  providerAccounts,
  modelQuery,
  customModelDraft,
  refreshingProviders,
  modelError,
  pendingPrivilegedPatch,
  adminPinConfigured,
  sessionAdminPin,
  savingPrivilege,
  isVpsHost,
  hostBadgeName,
  palette,
  strings,
  styles,
  t,
  onClose,
  onRefreshProviders,
  onChangeModelQuery,
  onChangeCustomModelDraft,
  onUpdateAgentModel,
  onSelectPermissionMode,
  onToggleComputerUse,
  onChangeSessionAdminPin,
  onCancelPrivilegedPatch,
  onConfirmPrivilegedPatch,
  onQuickAttach,
  onQuickCopyLatest,
  onQuickBranchLatest,
}: {
  visible: boolean;
  globalTurbo?: boolean;
  agent: Agent | null;
  agentColor: string;
  providers: ProviderAvailability[];
  activeProvider: ProviderAvailability | undefined;
  filteredProviderModels: Array<{ id: string; label: string; isNew: boolean }>;
  providerAccounts: ProviderAccount[];
  modelQuery: string;
  customModelDraft: string;
  refreshingProviders: boolean;
  modelError: string | null;
  pendingPrivilegedPatch: {
    patch: {
      permissionMode?: PermissionMode;
      computerUse?: boolean;
      providerId?: Agent["providerId"];
      model?: string;
      preferredAccountId?: string | null;
      reasoningEffort?: ReasoningEffort;
    };
    label: string;
  } | null;
  adminPinConfigured: boolean | null;
  sessionAdminPin: string;
  savingPrivilege: boolean;
  isVpsHost: boolean;
  hostBadgeName: string;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: ChatStyles;
  t: (
    key:
      | "chatActiveModelSection"
      | "settingsSearchModelPlaceholder"
      | "settingsNoModelMatch"
      | "chatProviderAccountsSection"
      | "chatComputerUseSection"
      | "chatAdminPinPlaceholder",
    params: Record<string, string | number>,
  ) => string;
  onClose: () => void;
  onRefreshProviders: () => void;
  onChangeModelQuery: (q: string) => void;
  onChangeCustomModelDraft: (val: string) => void;
  onUpdateAgentModel: (patch: {
    providerId?: Agent["providerId"];
    model?: string;
    preferredAccountId?: string | null;
    reasoningEffort?: ReasoningEffort;
  }) => void;
  onSelectPermissionMode: (mode: PermissionMode) => void;
  onToggleComputerUse: () => void;
  onChangeSessionAdminPin: (pin: string) => void;
  onCancelPrivilegedPatch: () => void;
  onConfirmPrivilegedPatch: () => void;
  onQuickAttach: () => void;
  onQuickCopyLatest: () => void;
  onQuickBranchLatest: () => void;
}) {
  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      contentContainerStyle={{ gap: 12, paddingBottom: 8 }}
      header={
        <View style={styles.modalHeader}>
          <Text style={styles.modalTitle}>{strings.chatModelPickerTitle}</Text>
          <Pressable onPress={onClose} style={styles.mchPill}>
            <Text style={styles.mchPillText}>{strings.done}</Text>
          </Pressable>
        </View>
      }
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={styles.sectionLabel}>{strings.chatProviderSection}</Text>
        <Pressable disabled={refreshingProviders} onPress={onRefreshProviders} style={styles.mchPill}>
          <Text style={styles.mchPillText}>
            {refreshingProviders ? strings.settingsRefreshing : strings.settingsRefreshLive}
          </Text>
        </Pressable>
      </View>
      <View style={{ gap: 6 }}>
        {providers.map((p) => {
          const selected = agent?.providerId === p.id;
          const currentModelId = selected ? agent?.model || p.models[0] || "" : p.models[0] || "";
          const currentLabel = currentModelId
            ? formatModelDisplayName(p.id, currentModelId, p.models, p.modelLabels)
            : strings.chatDefaultModelMeta;
          return (
            <Pressable
              key={p.id}
              onPress={() => {
                const nextModel = p.models[0] ?? agent?.model ?? "";
                onChangeModelQuery("");
                onChangeCustomModelDraft(nextModel);
                onUpdateAgentModel({
                  providerId: p.id,
                  model: nextModel,
                  preferredAccountId: null,
                });
              }}
              style={[styles.providerRow, selected && styles.providerRowSelected]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
                <MobileBrandIcon
                  name={p.id}
                  size={28}
                  variant="badge"
                  tone={selected ? "color" : "mono"}
                  fallbackColor={selected ? agentColor : palette.textMuted}
                />
                <View style={{ flex: 1 }}>
                  <Text style={styles.providerName}>
                    {p.displayName} ({p.models.length}
                    {p.modelSource === "live" ? ` · ${strings.settingsProviderLiveTag}` : ""})
                  </Text>
                  <Text style={styles.providerMeta} numberOfLines={1}>
                    {currentLabel}
                  </Text>
                </View>
              </View>
              {selected ? (
                <MobileIcon name="check" size={16} color={palette.emerald} strokeWidth={2.4} />
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={styles.sectionLabel}>
          {t("chatActiveModelSection", {
            shown: filteredProviderModels.length,
            total: activeProvider?.models.length ?? 0,
            live: activeProvider?.modelSource === "live" ? ` · ${strings.settingsProviderLiveTag}` : "",
          })}
        </Text>
      </View>
      {activeProvider?.compatibilityNote &&
      (activeProvider.compatibilityStatus === "broken" ||
        activeProvider.compatibilityStatus === "unsupported") ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <MobileIcon name="alert-triangle" size={13} color={palette.amber} />
          <Text style={[styles.providerMeta, { color: palette.amber, flex: 1 }]}>
            {activeProvider.compatibilityNote}
          </Text>
        </View>
      ) : null}
      <TextInput
        value={modelQuery}
        onChangeText={onChangeModelQuery}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={t("settingsSearchModelPlaceholder", {
          provider: activeProvider?.displayName ?? "",
        })}
        placeholderTextColor={palette.textSubtle}
        style={styles.modalInput}
      />
      <ScrollView
        style={{ maxHeight: 220 }}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingVertical: 2 }}
      >
        {filteredProviderModels.length > 0 ? (
          filteredProviderModels.map((item) => {
            const isSelected = agent?.model === item.id;
            const baseText = item.label === item.id ? item.id : `${item.label} · ${item.id}`;
            return (
              <Pressable
                key={item.id}
                onPress={() => {
                  onChangeCustomModelDraft(item.id);
                  onUpdateAgentModel({ model: item.id });
                }}
                style={[styles.threadChip, isSelected && styles.threadChipActive]}
              >
                <Text style={[styles.threadChipText, isSelected && styles.threadChipTextActive]}>
                  {item.isNew ? `${baseText} • ${strings.chatNewBadge}` : baseText}
                </Text>
              </Pressable>
            );
          })
        ) : (
          <Text style={styles.providerMeta}>{t("settingsNoModelMatch", { query: modelQuery.trim() })}</Text>
        )}
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          value={customModelDraft}
          onChangeText={onChangeCustomModelDraft}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={strings.chatCustomModelPlaceholder}
          placeholderTextColor={palette.textSubtle}
          onSubmitEditing={() => {
            const trimmed = customModelDraft.trim();
            if (trimmed) onUpdateAgentModel({ model: trimmed });
          }}
          style={[styles.modalInput, { flex: 1 }]}
        />
        <Pressable
          disabled={!customModelDraft.trim()}
          onPress={() => {
            const trimmed = customModelDraft.trim();
            if (trimmed) onUpdateAgentModel({ model: trimmed });
          }}
          style={[styles.mchPill, !customModelDraft.trim() && styles.disabled]}
        >
          <Text style={styles.mchPillText}>{strings.useAction}</Text>
        </Pressable>
      </View>

      {providerAccounts.length > 0 && (
        <>
          <Text style={styles.sectionLabel}>
            {t("chatProviderAccountsSection", { count: providerAccounts.length })}
          </Text>
          <View style={{ gap: 6 }}>
            {providerAccounts.map((acc) => (
              <Pressable
                key={acc.id}
                onPress={() => onUpdateAgentModel({ preferredAccountId: acc.id })}
                style={[styles.threadChip, agent?.preferredAccountId === acc.id && styles.threadChipActive]}
              >
                <Text
                  style={[
                    styles.threadChipText,
                    agent?.preferredAccountId === acc.id && styles.threadChipTextActive,
                  ]}
                >
                  {acc.email || acc.label} {acc.plan ? `(${acc.plan})` : ""}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}

      <Text style={styles.sectionLabel}>{strings.chatReasoningEffortSection}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as ReasoningEffort[]).map(
          (effort) => (
            <Pressable
              key={effort}
              onPress={() => onUpdateAgentModel({ reasoningEffort: effort })}
              style={[styles.threadChip, agent?.reasoningEffort === effort && styles.threadChipActive]}
            >
              <Text
                style={[
                  styles.threadChipText,
                  agent?.reasoningEffort === effort && styles.threadChipTextActive,
                ]}
              >
                {effort}
              </Text>
            </Pressable>
          ),
        )}
      </View>

      <Text style={styles.sectionLabel}>
        {strings.chatPermissionModeSection}
        {globalTurbo ? ` (${strings.chatPermTurbo} Global)` : ""}
      </Text>
      {globalTurbo ? (
        <Text style={[styles.providerMeta, { marginTop: -4 }]}>
          {strings.chatPermTurbo === "Turbo"
            ? "Global Turbo override is active across all agents."
            : "Override Turbo Global aktif untuk semua agen."}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(
          [
            { id: "workspace-only", label: strings.chatPermWorkspaceOnly },
            { id: "ask", label: strings.chatPermAsk },
            { id: "full-access", label: strings.chatPermFullAccess },
            { id: "turbo", label: strings.chatPermTurbo },
          ] as const
        ).map((mode) => (
          <Pressable
            key={mode.id}
            onPress={() => onSelectPermissionMode(mode.id)}
            style={[
              styles.threadChip,
              (globalTurbo ? "turbo" : agent?.permissionMode) === mode.id && styles.threadChipActive,
            ]}
          >
            <Text
              style={[
                styles.threadChipText,
                (globalTurbo ? "turbo" : agent?.permissionMode) === mode.id && styles.threadChipTextActive,
              ]}
            >
              {mode.label}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.sectionLabel}>{t("chatComputerUseSection", { host: hostBadgeName })}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Pressable
          onPress={onToggleComputerUse}
          style={[styles.threadChip, agent?.computerUse && styles.threadChipActive]}
        >
          <Text style={[styles.threadChipText, agent?.computerUse && styles.threadChipTextActive]}>
            {agent?.computerUse ? strings.chatComputerUseActive : strings.chatComputerUseInactive}
          </Text>
        </Pressable>
      </View>

      {pendingPrivilegedPatch ? (
        <View style={styles.pinGateCard}>
          <Text style={styles.pinGateTitle}>{strings.chatAdminPinRequiredTitle}</Text>
          <Text style={styles.pinGateSub}>{pendingPrivilegedPatch.label}</Text>
          {adminPinConfigured === false ? (
            <Text style={styles.pinGateWarn}>
              {isVpsHost ? strings.chatAdminPinUnsetVps : strings.chatAdminPinUnsetMac}
            </Text>
          ) : null}
          {adminPinConfigured !== false ? (
            <View style={{ gap: 8 }}>
              <BiometricRemotePinButton
                onUnlocked={(pin) => {
                  onChangeSessionAdminPin(pin);
                }}
              />
              <TextInput
                value={sessionAdminPin}
                onChangeText={onChangeSessionAdminPin}
                secureTextEntry
                keyboardType="default"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder={t("chatAdminPinPlaceholder", { host: hostBadgeName })}
                placeholderTextColor={palette.textSubtle}
                style={styles.modalInput}
              />
            </View>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              onPress={onCancelPrivilegedPatch}
              style={[styles.inlineDenyBtn, { flex: 1, alignItems: "center", paddingVertical: 10 }]}
            >
              <Text style={styles.inlineDenyText}>{strings.cancel}</Text>
            </Pressable>
            <Pressable
              disabled={savingPrivilege || adminPinConfigured === false || !sessionAdminPin.trim()}
              onPress={onConfirmPrivilegedPatch}
              style={[
                styles.modalPrimaryBtn,
                { flex: 1, marginTop: 0 },
                (savingPrivilege || adminPinConfigured === false || !sessionAdminPin.trim()) &&
                  styles.disabled,
              ]}
            >
              <Text style={styles.sendBtnText}>
                {savingPrivilege ? strings.chatVerifying : strings.chatAuthorize}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <Text style={styles.sectionLabel}>{strings.chatQuickActionsSection}</Text>
      <View style={styles.quickActionGrid}>
        <Pressable onPress={onQuickAttach} style={styles.quickActionTile}>
          <MobileIcon name="paperclip" size={16} color={palette.text} />
          <Text style={styles.quickActionLabel}>{strings.chatAttachFileTile}</Text>
        </Pressable>
        <Pressable onPress={onQuickCopyLatest} style={styles.quickActionTile}>
          <MobileIcon name="star" size={16} color={palette.text} />
          <Text style={styles.quickActionLabel}>
            {Platform.OS === "web" ? strings.chatCopyTextTile : strings.chatShareCopyTile}
          </Text>
        </Pressable>
        <Pressable onPress={onQuickBranchLatest} style={styles.quickActionTile}>
          <MobileIcon name="rotate-ccw" size={16} color={palette.text} />
          <Text style={styles.quickActionLabel}>{strings.chatBranchThreadTile}</Text>
        </Pressable>
      </View>

      {modelError ? <Text style={styles.errorLine}>{modelError}</Text> : null}
    </KeyboardSheetModal>
  );
}
