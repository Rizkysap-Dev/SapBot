import type { UsageSummary } from "@sapbot/contracts";
import { Text, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import type { MobileTranslator, SapBotMobileStrings } from "../../i18n";
import type { SettingsStyles } from "../../styles/settingsStyles";
import type { HorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import { MotionPressable } from "../MobileMotion";

export function UsageSummarySection({
  usage,
  client,
  refreshingUsage,
  palette,
  strings,
  styles,
  t,
  onRefreshUsage,
}: {
  usage: UsageSummary;
  client: SapBotMobileClient | null;
  refreshingUsage: boolean;
  palette: HorizonPalette;
  strings: SapBotMobileStrings;
  styles: SettingsStyles;
  t: MobileTranslator;
  onRefreshUsage: () => void;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <Text style={styles.cardEyebrow}>{strings.settingsUsageEyebrow}</Text>
        {client ? (
          <MotionPressable
            haptic="light"
            disabled={refreshingUsage}
            onPress={onRefreshUsage}
            style={[styles.policyBadge, refreshingUsage && styles.disabled]}
          >
            <Text style={styles.policyBadgeText}>
              {refreshingUsage ? strings.settingsUsageChecking : strings.settingsUsageRefresh}
            </Text>
          </MotionPressable>
        ) : null}
      </View>
      <Text style={styles.value}>
        {usage.totalTokens.toLocaleString()} token · ${usage.totalCostUsd.toFixed(4)} USD
      </Text>
      <Text style={styles.muted}>{t("settingsUsageTurnsSummary", { turns: usage.totalTurns })}</Text>
      {usage.byAccount && usage.byAccount.length > 0 ? (
        <View style={{ marginTop: 6, gap: 8 }}>
          {usage.byAccount.map((acc) => {
            const sapbotTok = acc.inputTokens + acc.outputTokens;
            const cliTok = acc.cliInputTokens + acc.cliOutputTokens;
            const windows =
              acc.usageLimits?.windows && acc.usageLimits.windows.length > 0
                ? acc.usageLimits.windows
                : acc.quotaUsedPercent !== null
                  ? [
                      {
                        id: "primary",
                        kind: "other" as const,
                        label:
                          acc.quotaWindowMinutes && acc.quotaWindowMinutes <= 360
                            ? `${Math.max(1, Math.round(acc.quotaWindowMinutes / 60))}-hour`
                            : strings.settingsUsageQuotaFallback,
                        usedPercent: acc.quotaUsedPercent,
                        resetsAt: acc.quotaResetsAt,
                        windowDurationMins: acc.quotaWindowMinutes,
                      },
                    ]
                  : [];
            return (
              <View key={acc.accountId} style={styles.accountRow}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.accountEmail, { flex: 1 }]} numberOfLines={1}>
                    {acc.email ?? acc.label} ({acc.providerId})
                  </Text>
                  {acc.plan ? <Text style={[styles.muted, { fontSize: 10.5 }]}>{acc.plan}</Text> : null}
                </View>
                <Text style={styles.muted}>
                  SapBot: {sapbotTok.toLocaleString()} tok · ${acc.costUsd.toFixed(4)}
                  {cliTok > 0 ? ` · CLI: ${cliTok.toLocaleString()} tok` : ""}
                </Text>
                {windows.length > 0 ? (
                  <View style={{ marginTop: 6, gap: 6 }}>
                    {windows.map((w) => {
                      const leftPct = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
                      const resetTime = w.resetsAt
                        ? new Date(w.resetsAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : null;
                      const fillColor =
                        leftPct <= 10 ? palette.danger : leftPct <= 30 ? palette.amber : palette.emerald;
                      return (
                        <View key={w.id} style={{ gap: 3 }}>
                          <View style={styles.rowBetween}>
                            <Text style={[styles.muted, { flex: 1, fontSize: 11 }]} numberOfLines={1}>
                              {w.label}
                            </Text>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                              <Text style={{ color: fillColor, fontSize: 11, fontWeight: "700" }}>
                                {t("settingsUsageRemaining", { pct: leftPct })}
                              </Text>
                              {resetTime ? (
                                <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                                  <MobileIcon name="refresh-cw" size={10} color={fillColor} />
                                  <Text style={{ color: fillColor, fontSize: 11, fontWeight: "700" }}>
                                    {resetTime}
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                          </View>
                          <View style={styles.usageTrack}>
                            <View
                              style={[styles.usageFill, { width: `${leftPct}%`, backgroundColor: fillColor }]}
                            />
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : acc.usageLimits?.unavailableMessage ? (
                  <Text style={[styles.muted, { fontSize: 10.5, marginTop: 3 }]}>
                    {acc.usageLimits.unavailableMessage}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
