import type { ReadinessDiagnosticsSummary } from "@sapbot/contracts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useI18n } from "../../i18n";
import type { HorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import { MotionPressable } from "../MobileMotion";

export interface ReadinessDiagnosticsCardProps {
  client: SapBotMobileClient | null;
  palette: HorizonPalette;
  cardStyle: object;
}

export function ReadinessDiagnosticsCard({ client, palette, cardStyle }: ReadinessDiagnosticsCardProps) {
  const { language } = useI18n();
  const copy = useCallback((en: string, id: string) => (language === "id" ? id : en), [language]);
  const [readiness, setReadiness] = useState<ReadinessDiagnosticsSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readyNowOnly, setReadyNowOnly] = useState(false);

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      loadSeqRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    void client;
    hostSessionRef.current += 1;
    loadSeqRef.current += 1;
    setReadiness(null);
    setLoading(false);
    setError(null);
    setReadyNowOnly(false);
  }, [client]);

  const loadReadiness = useCallback(
    async (forceRefresh = false) => {
      if (!client) {
        setReadiness(null);
        setLoading(false);
        setError(null);
        return;
      }
      const hostSession = hostSessionRef.current;
      const seq = ++loadSeqRef.current;
      const isCurrent = () =>
        mountedRef.current && hostSessionRef.current === hostSession && loadSeqRef.current === seq;
      setLoading(true);
      try {
        const next = await client.getReadinessDiagnostics(forceRefresh);
        if (!isCurrent()) return;
        setReadiness(next);
        setError(null);
      } catch (err) {
        if (!isCurrent()) return;
        setError(
          err instanceof Error
            ? err.message
            : copy("Failed to load capability readiness.", "Gagal memuat kesiapan kemampuan."),
        );
      } finally {
        if (isCurrent()) {
          setLoading(false);
        }
      }
    },
    [client, copy],
  );

  useEffect(() => {
    void loadReadiness(false);
  }, [loadReadiness]);

  const statusColor = (status: "ready" | "needs_config" | "unverified" | "blocked") =>
    status === "ready"
      ? palette.emerald
      : status === "needs_config" || status === "blocked"
        ? palette.danger
        : palette.amber;
  const toolRows = (readiness?.tools ?? []).filter((item) => (readyNowOnly ? item.readyNow : true));

  return (
    <View style={cardStyle}>
      <View style={localStyles.headerRow}>
        <View style={localStyles.headerTitleWrap}>
          <Text style={[localStyles.eyebrow, { color: palette.textMuted }]}>
            {copy("CAPABILITY READINESS", "KESIAPAN KEMAMPUAN")}
          </Text>
          <Text style={[localStyles.summaryText, { color: palette.text }]}>
            {readiness
              ? copy(
                  `Ready: ${readiness.counts.ready} · Setup: ${readiness.counts.needsConfig} · Check: ${readiness.counts.unverified}`,
                  `Siap: ${readiness.counts.ready} · Atur: ${readiness.counts.needsConfig} · Cek: ${readiness.counts.unverified}`,
                )
              : copy("Checking host & agent readiness...", "Memeriksa kesiapan host & agen...")}
          </Text>
        </View>
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel={copy("Refresh capability readiness", "Segarkan kesiapan kemampuan")}
          disabled={loading}
          onPress={() => void loadReadiness(true)}
          style={[
            localStyles.refreshBtn,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              opacity: loading ? 0.55 : 1,
            },
          ]}
        >
          {loading ? (
            <ActivityIndicator size="small" color={palette.text} />
          ) : (
            <MobileIcon name="refresh-cw" size={14} color={palette.text} />
          )}
          <Text style={[localStyles.refreshLabel, { color: palette.text }]}>{copy("Check", "Periksa")}</Text>
        </MotionPressable>
      </View>

      {error ? <Text style={[localStyles.errorText, { color: palette.danger }]}>{error}</Text> : null}

      {readiness ? (
        <>
          <Text style={[localStyles.metaText, { color: palette.textSecondary }]}>
            {copy("Host:", "Host:")} {readiness.hostMode} · Mac Node:{" "}
            {readiness.macNodeConnected
              ? (readiness.macNodeMode ?? copy("connected", "terhubung"))
              : copy("offline", "luring")}
          </Text>

          {readiness.hostCapabilities && readiness.hostCapabilities.length > 0 ? (
            <View style={localStyles.chipsWrap}>
              {readiness.hostCapabilities.map((cap) => {
                const tone = statusColor(cap.status);
                const stateLabel =
                  cap.status === "ready"
                    ? copy("Ready", "Siap")
                    : cap.status === "needs_config"
                      ? (cap.reason ?? copy("Needs Setup", "Perlu Atur"))
                      : copy("Unverified", "Belum Dicek");
                return (
                  <View
                    key={cap.id}
                    style={[
                      localStyles.chip,
                      { backgroundColor: palette.surface, borderColor: palette.border },
                    ]}
                  >
                    <View style={[localStyles.dot, { backgroundColor: tone }]} />
                    <Text style={[localStyles.chipText, { color: palette.text }]}>
                      {cap.label}: {stateLabel}
                    </Text>
                  </View>
                );
              })}
            </View>
          ) : null}

          {readiness.tools && readiness.tools.length > 0 ? (
            <View style={localStyles.agentList}>
              <View style={localStyles.headerRow}>
                <Text style={[localStyles.metaText, { color: palette.textSecondary }]}>
                  {copy("Tool readiness", "Kesiapan tool")}
                </Text>
                <MotionPressable
                  accessibilityRole="button"
                  accessibilityLabel={copy("Ready to use now", "Siap dipakai sekarang")}
                  onPress={() => setReadyNowOnly((prev) => !prev)}
                  style={[
                    localStyles.refreshBtn,
                    {
                      backgroundColor: readyNowOnly ? palette.surface : palette.card,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <Text style={[localStyles.refreshLabel, { color: palette.text }]}>
                    {copy("Ready to use now", "Siap dipakai sekarang")}
                  </Text>
                </MotionPressable>
              </View>
              {toolRows.slice(0, 12).map((item) => (
                <View
                  key={item.id}
                  style={[
                    localStyles.agentRow,
                    { backgroundColor: palette.surface, borderColor: palette.border },
                  ]}
                >
                  <View style={localStyles.agentTopRow}>
                    <View style={[localStyles.dot, { backgroundColor: statusColor(item.status) }]} />
                    <Text numberOfLines={1} style={[localStyles.agentName, { color: palette.text }]}>
                      {item.name}
                    </Text>
                    <Text style={[localStyles.agentStatus, { color: statusColor(item.status) }]}>
                      {item.status === "ready"
                        ? copy("Ready", "Siap")
                        : item.status === "needs_config"
                          ? copy("Setup", "Perlu Atur")
                          : item.status === "blocked"
                            ? copy("Blocked", "Diblokir")
                            : copy("Check", "Periksa")}
                    </Text>
                  </View>
                  <Text style={[localStyles.blockerText, { color: palette.textMuted }]}>
                    {item.impact} · {item.cost}
                    {item.lastUsedAt
                      ? ` · ${copy("Last used", "Terakhir dipakai")} ${item.lastUsedAt.slice(0, 10)}`
                      : ` · ${copy("Never used", "Belum pernah dipakai")}`}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          {readiness.agents.length > 0 ? (
            <View style={localStyles.agentList}>
              {readiness.agents.slice(0, 6).map((rep) => (
                <View
                  key={rep.agentId}
                  style={[
                    localStyles.agentRow,
                    { backgroundColor: palette.surface, borderColor: palette.border },
                  ]}
                >
                  <View style={localStyles.agentTopRow}>
                    <View style={[localStyles.dot, { backgroundColor: statusColor(rep.status) }]} />
                    <Text numberOfLines={1} style={[localStyles.agentName, { color: palette.text }]}>
                      {rep.agentName}
                    </Text>
                    <Text style={[localStyles.agentStatus, { color: statusColor(rep.status) }]}>
                      {rep.status === "ready"
                        ? copy("Ready", "Siap")
                        : rep.status === "needs_config"
                          ? copy("Setup", "Perlu Atur")
                          : copy("Check", "Periksa")}
                    </Text>
                  </View>
                  {rep.blockers.length > 0 ? (
                    <Text style={[localStyles.blockerText, { color: palette.danger }]}>
                      {rep.blockers[0]}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const localStyles = StyleSheet.create({
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  headerTitleWrap: {
    flex: 1,
    gap: 3,
  },
  eyebrow: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.7,
  },
  summaryText: {
    fontSize: 13,
    fontWeight: "600",
  },
  metaText: {
    fontSize: 11,
  },
  errorText: {
    fontSize: 12,
  },
  refreshBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  refreshLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  chipText: {
    fontSize: 11,
    fontWeight: "500",
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  agentList: {
    gap: 6,
  },
  agentRow: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  agentTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  agentName: {
    flex: 1,
    fontSize: 12,
    fontWeight: "600",
  },
  agentStatus: {
    fontSize: 11,
    fontWeight: "700",
  },
  blockerText: {
    fontSize: 11,
  },
});
