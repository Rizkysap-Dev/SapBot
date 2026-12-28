import type { AuthDeviceSession } from "@sapbot/contracts";
import { router } from "expo-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
  const [policyBusy, setPolicyBusy] = useState(false);
  const [pendingPinAction, setPendingPinAction] = useState<
    | { kind: "policy"; nextVal: boolean }
    | { kind: "approve"; deviceId: string }
    | { kind: "revoke"; device: AuthDeviceSession }
    | null
  >(null);

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const refreshSeqRef = useRef(0);
  const policyBusySessionRef = useRef<number | null>(null);
  const actionBusySessionRef = useRef<number | null>(null);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const tRef = useRef(t);
  tRef.current = t;
  const onSetAuthDevicesRef = useRef(onSetAuthDevices);
  onSetAuthDevicesRef.current = onSetAuthDevices;
  const onSetRequireDeviceApprovalRef = useRef(onSetRequireDeviceApproval);
  onSetRequireDeviceApprovalRef.current = onSetRequireDeviceApproval;
  const onSetDevicesNoticeRef = useRef(onSetDevicesNotice);
  onSetDevicesNoticeRef.current = onSetDevicesNotice;
  const onSetSessionAdminPinRef = useRef(onSetSessionAdminPin);
  onSetSessionAdminPinRef.current = onSetSessionAdminPin;
  const onUnpairRef = useRef(onUnpair);
  onUnpairRef.current = onUnpair;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      refreshSeqRef.current += 1;
      policyBusySessionRef.current = null;
      actionBusySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    refreshSeqRef.current += 1;
    policyBusySessionRef.current = null;
    actionBusySessionRef.current = null;
    setDeviceActionId(null);
    setPolicyBusy(false);
    setPendingPinAction(null);
  }, [client]);

  const refreshDevicesOnly = async () => {
    if (!client) return;
    const session = hostSessionRef.current;
    const seq = ++refreshSeqRef.current;
    const isLatestRefresh = () =>
      mountedRef.current && hostSessionRef.current === session && refreshSeqRef.current === seq;
    onSetDevicesNoticeRef.current(null);
    try {
      const devData = await client.listAuthDevices();
      if (!isLatestRefresh()) return;
      onSetAuthDevicesRef.current(devData.devices);
      onSetRequireDeviceApprovalRef.current(devData.requireApproval);
    } catch (err) {
      if (!isLatestRefresh()) return;
      onSetDevicesNoticeRef.current(
        err instanceof Error ? err.message : stringsRef.current.settingsDeviceLoadFailed,
      );
    }
  };

  const handleToggleDeviceApprovalPolicy = async (nextVal: boolean, pinOverride?: string) => {
    const session = hostSessionRef.current;
    if (!client || policyBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    policyBusySessionRef.current = session;
    setPolicyBusy(true);
    onSetDevicesNoticeRef.current(null);
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    try {
      const res = await client.setDeviceApprovalPolicy(nextVal, effectivePin);
      if (!isCurrentSession()) return;
      if (effectivePin) {
        onSetSessionAdminPinRef.current(effectivePin);
      }
      onSetRequireDeviceApprovalRef.current(res.requireApproval);
      setPendingPinAction(null);
      onSetDevicesNoticeRef.current(
        res.requireApproval
          ? stringsRef.current.settingsPolicyEnabled
          : stringsRef.current.settingsPolicyDisabled,
      );
      triggerHaptic("selection");
    } catch (err) {
      if (!isCurrentSession()) return;
      const message = err instanceof Error ? err.message : stringsRef.current.settingsPolicyFailed;
      if (message.toLowerCase().includes("admin pin") && !message.toLowerCase().includes("not configured")) {
        setPendingPinAction({ kind: "policy", nextVal });
        onSetDevicesNoticeRef.current(stringsRef.current.settingsPolicyNeedPin);
      } else {
        onSetDevicesNoticeRef.current(message);
      }
      triggerHaptic("error");
    } finally {
      if (policyBusySessionRef.current === session) policyBusySessionRef.current = null;
      if (isCurrentSession()) setPolicyBusy(false);
    }
  };

  const handleApproveDevice = async (deviceId: string, pinOverride?: string) => {
    const session = hostSessionRef.current;
    if (!client || deviceActionId || actionBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    actionBusySessionRef.current = session;
    setDeviceActionId(deviceId);
    onSetDevicesNoticeRef.current(null);
    const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
    try {
      const updated = await client.approveAuthDevice(deviceId, effectivePin);
      if (!isCurrentSession()) return;
      if (effectivePin) {
        onSetSessionAdminPinRef.current(effectivePin);
      }
      setPendingPinAction(null);
      onSetAuthDevicesRef.current((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      onSetDevicesNoticeRef.current(tRef.current("settingsDeviceApproved", { name: updated.deviceName }));
      triggerHaptic("success");
    } catch (err) {
      if (!isCurrentSession()) return;
      const message = err instanceof Error ? err.message : stringsRef.current.settingsDeviceApproveFailed;
      if (message.toLowerCase().includes("admin pin") && !message.toLowerCase().includes("not configured")) {
        setPendingPinAction({ kind: "approve", deviceId });
        onSetDevicesNoticeRef.current(stringsRef.current.settingsDeviceNeedPin);
      } else {
        onSetDevicesNoticeRef.current(message);
      }
      triggerHaptic("error");
    } finally {
      if (actionBusySessionRef.current === session) actionBusySessionRef.current = null;
      if (isCurrentSession()) setDeviceActionId(null);
    }
  };

  const handleRevokeDevice = async (device: AuthDeviceSession, pinOverride?: string) => {
    const session = hostSessionRef.current;
    if (!client || deviceActionId || actionBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && hostSessionRef.current === session;
    actionBusySessionRef.current = session;
    setDeviceActionId(device.id);
    onSetDevicesNoticeRef.current(null);
    try {
      if (device.current) {
        const unpaired = await onUnpairRef.current();
        if (unpaired && isCurrentSession()) router.replace("/");
        return;
      }
      const effectivePin = (pinOverride ?? sessionAdminPin).trim() || undefined;
      const updated = await client.revokeAuthDevice(device.id, effectivePin);
      if (!isCurrentSession()) return;
      if (effectivePin) {
        onSetSessionAdminPinRef.current(effectivePin);
      }
      setPendingPinAction(null);
      onSetAuthDevicesRef.current((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      onSetDevicesNoticeRef.current(tRef.current("settingsDeviceRevoked", { name: updated.deviceName }));
      triggerHaptic("warning");
    } catch (err) {
      if (!isCurrentSession()) return;
      const message = err instanceof Error ? err.message : stringsRef.current.settingsDeviceRevokeFailed;
      if (message.toLowerCase().includes("admin pin") && !message.toLowerCase().includes("not configured")) {
        setPendingPinAction({ kind: "revoke", device });
        onSetDevicesNoticeRef.current(stringsRef.current.settingsDeviceNeedPin);
      } else {
        onSetDevicesNoticeRef.current(message);
      }
      triggerHaptic("error");
    } finally {
      if (actionBusySessionRef.current === session) actionBusySessionRef.current = null;
      if (isCurrentSession()) setDeviceActionId(null);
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
            disabled={policyBusy || Boolean(deviceActionId)}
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
              disabled={policyBusy || Boolean(deviceActionId) || !sessionAdminPin.trim()}
              onPress={handleConfirmPendingPinAction}
              style={[
                styles.primaryCompactBtn,
                styles.flexOne,
                (policyBusy || Boolean(deviceActionId) || !sessionAdminPin.trim()) && styles.disabled,
              ]}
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
