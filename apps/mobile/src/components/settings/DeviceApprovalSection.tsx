import type { AuthDeviceSession } from "@sapbot/contracts";
import { router } from "expo-router";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import type { MobileTranslator, SapBotMobileStrings } from "../../i18n";
import type { SettingsStyles } from "../../styles/settingsStyles";
import type { HorizonPalette } from "../../theme";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { MotionEntrance, MotionPressable, triggerHaptic } from "../MobileMotion";
import { HorizonSwitch } from "./HorizonSwitch";

export function DeviceApprovalSection({
  client,
  authDevices,
  requireDeviceApproval,
  devicesLoaded,
  devicesNotice,
  sessionAdminPin,
  palette,
  strings,
  styles,
  t,
  onSetAuthDevices,
  onSetRequireDeviceApproval,
  onSetDevicesNotice,
  onSetSessionAdminPin,
  onUnpair,
}: {
  client: SapBotMobileClient | null;
  authDevices: AuthDeviceSession[];
  requireDeviceApproval: boolean | null;
  devicesLoaded: boolean;
  devicesNotice: string | null;
  sessionAdminPin: string;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  t: MobileTranslator;
  onSetAuthDevices: React.Dispatch<React.SetStateAction<AuthDeviceSession[]>>;
  onSetRequireDeviceApproval: (next: boolean) => void;
  onSetDevicesNotice: (notice: string | null) => void;
  onSetSessionAdminPin: (pin: string) => void;
  onUnpair: () => Promise<boolean>;
}) {
  const [deviceActionId, setDeviceActionId] = useState<string | null>(null);
  const [pendingPinAction, setPendingPinAction] = useState<
    | { kind: "policy"; nextVal: boolean }
    | { kind: "approve"; deviceId: string }
    | { kind: "revoke"; device: AuthDeviceSession }
    | null
  >(null);

  const refreshDevicesOnly = async () => {
    if (!client) return;
    onSetDevicesNotice(null);
    try {
      const devData = await client.listAuthDevices();
      onSetAuthDevices(devData.devices);
      onSetRequireDeviceApproval(devData.requireApproval);
    } catch (err) {
      onSetDevicesNotice(err instanceof Error ? err.message : strings.settingsDeviceLoadFailed);
    }
  };

  const handleToggleDeviceApprovalPolicy = async (nextVal: boolean, pinOverride?: string) => {
    if (!client) return;
    onSetDevicesNotice(null);
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    try {
      const res = await client.setDeviceApprovalPolicy(nextVal, effectivePin);
      if (effectivePin) {
        onSetSessionAdminPin(effectivePin);
      }
      onSetRequireDeviceApproval(res.requireApproval);
      setPendingPinAction(null);
      onSetDevicesNotice(
        res.requireApproval ? strings.settingsPolicyEnabled : strings.settingsPolicyDisabled,
      );
      triggerHaptic("selection");
    } catch (err) {
      const message = err instanceof Error ? err.message : strings.settingsPolicyFailed;
      if (message.toLowerCase().includes("admin pin") && !message.toLowerCase().includes("not configured")) {
        setPendingPinAction({ kind: "policy", nextVal });
        onSetDevicesNotice(strings.settingsPolicyNeedPin);
      } else {
        onSetDevicesNotice(message);
      }
      triggerHaptic("error");
    }
  };

  const handleApproveDevice = async (deviceId: string, pinOverride?: string) => {
    if (!client || deviceActionId) return;
    setDeviceActionId(deviceId);
    onSetDevicesNotice(null);
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    try {
      const updated = await client.approveAuthDevice(deviceId, effectivePin);
      if (effectivePin) {
        onSetSessionAdminPin(effectivePin);
      }
      setPendingPinAction(null);
      onSetAuthDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      onSetDevicesNotice(t("settingsDeviceApproved", { name: updated.deviceName }));
      triggerHaptic("success");
    } catch (err) {
      const message = err instanceof Error ? err.message : strings.settingsDeviceApproveFailed;
      if (message.toLowerCase().includes("admin pin") && !message.toLowerCase().includes("not configured")) {
        setPendingPinAction({ kind: "approve", deviceId });
        onSetDevicesNotice(strings.settingsDeviceNeedPin);
      } else {
        onSetDevicesNotice(message);
      }
      triggerHaptic("error");
    } finally {
      setDeviceActionId(null);
    }
  };

  const handleRevokeDevice = async (device: AuthDeviceSession, pinOverride?: string) => {
    if (!client || deviceActionId) return;
    setDeviceActionId(device.id);
    onSetDevicesNotice(null);
    try {
      if (device.current) {
        if (await onUnpair()) router.replace("/");
        return;
      }
      const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
      const updated = await client.revokeAuthDevice(device.id, effectivePin);
      if (effectivePin) {
        onSetSessionAdminPin(effectivePin);
      }
      setPendingPinAction(null);
      onSetAuthDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      onSetDevicesNotice(t("settingsDeviceRevoked", { name: updated.deviceName }));
      triggerHaptic("warning");
    } catch (err) {
      const message = err instanceof Error ? err.message : strings.settingsDeviceRevokeFailed;
      if (message.toLowerCase().includes("admin pin") && !message.toLowerCase().includes("not configured")) {
        setPendingPinAction({ kind: "revoke", device });
        onSetDevicesNotice(strings.settingsDeviceNeedPin);
      } else {
        onSetDevicesNotice(message);
      }
      triggerHaptic("error");
    } finally {
      setDeviceActionId(null);
    }
  };

  const handleConfirmPendingPinAction = () => {
    const cleanPin = sessionAdminPin.trim();
    if (!cleanPin || !pendingPinAction) return;
    if (pendingPinAction.kind === "policy") {
      void handleToggleDeviceApprovalPolicy(pendingPinAction.nextVal, cleanPin);
    } else if (pendingPinAction.kind === "approve") {
      void handleApproveDevice(pendingPinAction.deviceId, cleanPin);
    } else {
      void handleRevokeDevice(pendingPinAction.device, cleanPin);
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <Text style={[styles.cardEyebrow, styles.rowTitleFlex]}>{strings.settingsDevicesEyebrow}</Text>
        <MotionPressable haptic="light" hitSlop={8} onPress={() => void refreshDevicesOnly()}>
          <Text style={styles.linkText}>{strings.refresh}</Text>
        </MotionPressable>
      </View>

      {requireDeviceApproval !== null ? (
        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={styles.switchTitle}>{strings.settingsRequireNewDeviceApproval}</Text>
            <Text style={styles.muted}>{strings.settingsRequireNewDeviceSub}</Text>
          </View>
          <HorizonSwitch
            value={requireDeviceApproval}
            palette={palette}
            accessibilityLabel={strings.settingsRequireNewDeviceApproval}
            onPress={() => void handleToggleDeviceApprovalPolicy(!requireDeviceApproval)}
          />
        </View>
      ) : null}

      {pendingPinAction ? (
        <MotionEntrance offsetY={6} style={styles.pinBox}>
          <BiometricRemotePinButton
            onUnlocked={(pin) => {
              onSetSessionAdminPin(pin);
            }}
          />
          <TextInput
            value={sessionAdminPin}
            onChangeText={onSetSessionAdminPin}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={strings.settingsPolicyAdminPinPlaceholder}
            placeholderTextColor={palette.textSubtle}
            style={styles.pinInput}
          />
          <View style={styles.pinActionRow}>
            <MotionPressable
              haptic="light"
              disabled={!sessionAdminPin.trim()}
              onPress={handleConfirmPendingPinAction}
              style={[styles.primaryCompactBtn, styles.flexOne, !sessionAdminPin.trim() && styles.disabled]}
            >
              <Text style={styles.primaryCompactBtnText}>
                {pendingPinAction.kind === "policy"
                  ? strings.settingsApplyPolicy
                  : strings.settingsConfirmAdminPinBtn}
              </Text>
            </MotionPressable>
            <MotionPressable
              haptic="selection"
              onPress={() => setPendingPinAction(null)}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
            </MotionPressable>
          </View>
        </MotionEntrance>
      ) : null}

      {!devicesLoaded ? (
        <Text style={styles.muted}>{strings.settingsLoadingDevices}</Text>
      ) : requireDeviceApproval === null ? null : authDevices.length === 0 ? (
        <Text style={styles.muted}>{strings.settingsNoDeviceSessions}</Text>
      ) : (
        <View style={{ gap: 8 }}>
          {authDevices.map((dev) => {
            const isPending = dev.status === "pending";
            const isRevoked = dev.status === "revoked";
            const isBusy = deviceActionId === dev.id;
            const statusColor = isPending ? palette.amber : isRevoked ? palette.danger : palette.emerald;
            const statusLabel = isPending
              ? strings.settingsStatusPending
              : isRevoked
                ? strings.settingsStatusRevoked
                : strings.settingsStatusActive;
            return (
              <View key={dev.id} style={styles.accountRow}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.accountEmail} numberOfLines={1}>
                      {dev.deviceName}
                      {dev.current ? strings.settingsCurrentDeviceSuffix : ""}
                    </Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {dev.platform}
                      {dev.lastIp ? ` · ${dev.lastIp}` : ""}
                    </Text>
                  </View>
                  <Text style={[styles.policyBadgeText, { color: statusColor }]}>{statusLabel}</Text>
                </View>
                {!isRevoked ? (
                  <View style={[styles.pinActionRow, { marginTop: 6 }]}>
                    {isPending ? (
                      <MotionPressable
                        haptic="light"
                        disabled={isBusy}
                        onPress={() => void handleApproveDevice(dev.id)}
                        style={[styles.pillBtn, isBusy && styles.disabled]}
                      >
                        <Text style={[styles.pillBtnText, { color: palette.emerald }]}>
                          {isBusy ? "..." : strings.settingsApprove}
                        </Text>
                      </MotionPressable>
                    ) : null}
                    <MotionPressable
                      haptic="warning"
                      disabled={isBusy}
                      onPress={() => void handleRevokeDevice(dev)}
                      style={[styles.pillBtn, isBusy && styles.disabled]}
                    >
                      <Text style={[styles.pillBtnText, { color: palette.danger }]}>
                        {isBusy
                          ? "..."
                          : dev.current
                            ? strings.settingsSignOutDevice
                            : strings.settingsRevoke}
                      </Text>
                    </MotionPressable>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      {devicesNotice ? <Text style={styles.policyNotice}>{devicesNotice}</Text> : null}
    </View>
  );
}
