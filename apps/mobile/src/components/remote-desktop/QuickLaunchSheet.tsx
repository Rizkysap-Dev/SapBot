import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { RunningMacApp } from "../../constants/remoteHotkeys";
import type { SapBotMobileStrings } from "../../i18n";
import type { RemoteDesktopStyles } from "../../styles/remoteDesktopStyles";
import type { HorizonPalette } from "../../theme";
import { KeyboardSheetModal } from "../KeyboardSheetModal";
import { MotionPressable } from "../MobileMotion";

export function QuickLaunchSheet({
  visible,
  targetShortName,
  isLinuxHostTarget,
  activeWindowTitle,
  loadingApps,
  runningApps,
  quickLaunchApps,
  customAppName,
  keyboardVisible,
  palette,
  strings,
  styles,
  t,
  onClose,
  onRefreshApps,
  onOpenApp,
  onChangeCustomAppName,
}: {
  visible: boolean;
  targetShortName: string;
  isLinuxHostTarget: boolean;
  activeWindowTitle: string | null;
  loadingApps: boolean;
  runningApps: RunningMacApp[];
  quickLaunchApps: string[];
  customAppName: string;
  keyboardVisible: boolean;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: RemoteDesktopStyles;
  t: (
    key: "rdAppsSheetTitle" | "rdActiveWindowPrefix" | "rdLoadingAppsMsg",
    params: Record<string, string>,
  ) => string;
  onClose: () => void;
  onRefreshApps: () => void;
  onOpenApp: (appName: string) => void;
  onChangeCustomAppName: (name: string) => void;
}) {
  return (
    <KeyboardSheetModal
      visible={visible}
      scrollable={false}
      onClose={onClose}
      header={
        <View style={styles.remHeader}>
          <Text style={styles.modalTitle}>{t("rdAppsSheetTitle", { target: targetShortName })}</Text>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Pressable hitSlop={6} onPress={onRefreshApps} style={styles.miniPill}>
              <Text style={styles.miniPillText}>
                {loadingApps ? strings.loading : strings.settingsUsageRefresh}
              </Text>
            </Pressable>
            <Pressable hitSlop={6} onPress={onClose} style={styles.miniPill}>
              <Text style={styles.miniPillText}>{strings.close}</Text>
            </Pressable>
          </View>
        </View>
      }
    >
      {activeWindowTitle ? (
        <Text style={styles.activeWindowText} numberOfLines={2}>
          {t("rdActiveWindowPrefix", { title: activeWindowTitle })}
        </Text>
      ) : null}

      <Text style={styles.sectionLabel}>{strings.rdRunningAppsLabel}</Text>
      <ScrollView
        style={[styles.appsScrollList, keyboardVisible && { maxHeight: 110 }]}
        showsVerticalScrollIndicator
        keyboardShouldPersistTaps="handled"
      >
        {runningApps.length > 0 ? (
          runningApps.map((app) => (
            <MotionPressable
              key={`${app.bundleId ?? app.name}`}
              haptic="light"
              onPress={() => onOpenApp(app.name)}
              style={[styles.appRow, app.active && styles.appRowActive]}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.appRowName} numberOfLines={1}>
                  {app.name}
                </Text>
                {app.bundleId ? (
                  <Text style={styles.appRowSub} numberOfLines={1}>
                    {app.bundleId}
                  </Text>
                ) : null}
              </View>
              <Text style={[styles.miniPillText, app.active && styles.miniPillTextLocked]}>
                {app.active ? strings.rdAppStatusActive : strings.rdAppStatusSwitch}
              </Text>
            </MotionPressable>
          ))
        ) : (
          <Text style={styles.hintText}>
            {loadingApps ? t("rdLoadingAppsMsg", { target: targetShortName }) : strings.rdNoAppsLoadedMsg}
          </Text>
        )}
      </ScrollView>

      <Text style={styles.sectionLabel}>{strings.rdQuickLaunchLabel}</Text>
      <View style={styles.wrapRow}>
        {quickLaunchApps.map((appName) => (
          <MotionPressable
            key={appName}
            haptic="light"
            style={styles.chip}
            onPress={() => onOpenApp(appName)}
          >
            <Text style={styles.chipText}>{appName}</Text>
          </MotionPressable>
        ))}
      </View>

      <Text style={styles.sectionLabel}>{strings.rdOpenOtherAppLabel}</Text>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          placeholder={isLinuxHostTarget ? strings.rdLinuxAppPlaceholder : strings.rdMacAppPlaceholder}
          placeholderTextColor={palette.textSubtle}
          value={customAppName}
          onChangeText={onChangeCustomAppName}
          onSubmitEditing={() => onOpenApp(customAppName)}
        />
        <MotionPressable
          disabled={!customAppName.trim()}
          haptic="light"
          style={[styles.primaryBtn, !customAppName.trim() && { opacity: 0.45 }]}
          onPress={() => onOpenApp(customAppName)}
        >
          <Text style={styles.primaryBtnText}>{strings.open}</Text>
        </MotionPressable>
      </View>
    </KeyboardSheetModal>
  );
}
