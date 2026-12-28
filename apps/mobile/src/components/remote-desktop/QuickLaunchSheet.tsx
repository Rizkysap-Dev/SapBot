import { Pressable, Text, TextInput, View } from "react-native";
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
      onClose={onClose}
      header={
        <View style={styles.remHeader}>
          <Text style={styles.modalTitle}>{t("rdAppsSheetTitle", { target: targetShortName })}</Text>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Pressable accessibilityRole="button" onPress={onRefreshApps} style={styles.chip}>
              <Text style={styles.chipText}>
                {loadingApps ? strings.loading : strings.settingsUsageRefresh}
              </Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={onClose} style={styles.chip}>
              <Text style={styles.chipText}>{strings.close}</Text>
            </Pressable>
          </View>
        </View>
      }
    >
      {activeWindowTitle ? (
        <Text style={styles.hintText} numberOfLines={2}>
          {t("rdActiveWindowPrefix", { title: activeWindowTitle })}
        </Text>
      ) : null}

      <Text style={styles.sectionLabel}>{strings.rdRunningAppsLabel}</Text>
      <View>
        {runningApps.length > 0 ? (
          runningApps.map((app) => (
            <MotionPressable
              accessibilityRole="button"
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
              <Text style={styles.chipText}>
                {app.active ? strings.rdAppStatusActive : strings.rdAppStatusSwitch}
              </Text>
            </MotionPressable>
          ))
        ) : (
          <Text style={styles.hintText}>
            {loadingApps ? t("rdLoadingAppsMsg", { target: targetShortName }) : strings.rdNoAppsLoadedMsg}
          </Text>
        )}
      </View>

      <Text style={styles.sectionLabel}>{strings.rdQuickLaunchLabel}</Text>
      <View style={styles.wrapRow}>
        {quickLaunchApps.map((appName) => (
          <MotionPressable
            accessibilityRole="button"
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
          accessibilityLabel={strings.rdOpenOtherAppLabel}
          maxLength={160}
          placeholder={isLinuxHostTarget ? strings.rdLinuxAppPlaceholder : strings.rdMacAppPlaceholder}
          placeholderTextColor={palette.textSubtle}
          value={customAppName}
          onChangeText={onChangeCustomAppName}
          onSubmitEditing={() => onOpenApp(customAppName)}
        />
        <MotionPressable
          accessibilityRole="button"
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
