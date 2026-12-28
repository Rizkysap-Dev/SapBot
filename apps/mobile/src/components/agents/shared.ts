import { Alert, Platform, StyleSheet } from "react-native";
import { BridgeHttpError } from "../../client";
import type { HorizonPalette } from "../../theme";

export function isAdminPinUnconfiguredError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes("not configured") && msg.includes("admin pin");
}

export function isAdminPinRequiredError(err: unknown): boolean {
  if (isAdminPinUnconfiguredError(err)) return false;
  if (err instanceof BridgeHttpError && err.status === 403) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes("admin pin");
}

export function confirmDestructiveAction(params: {
  title: string;
  message: string;
  cancelLabel: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel?: () => void;
}): void {
  if (Platform.OS === "web") {
    const g = globalThis as { confirm?: (msg: string) => boolean };
    if (typeof g.confirm === "function") {
      if (g.confirm(`${params.title}\n\n${params.message}`)) {
        params.onConfirm();
      } else {
        params.onCancel?.();
      }
      return;
    }
  }
  Alert.alert(params.title, params.message, [
    { text: params.cancelLabel, style: "cancel", onPress: params.onCancel },
    { text: params.confirmLabel, style: "destructive", onPress: params.onConfirm },
  ]);
}

export function formatShortDateTime(iso: string | null | undefined, locale: "id" | "en"): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleString(locale === "id" ? "id-ID" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function createAgentsSharedStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    flexOne: { flex: 1, minWidth: 0 },
    listContent: { gap: 10, paddingBottom: 12 },
    sectionRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      marginTop: 2,
    },
    sectionHeader: {
      color: palette.textSubtle,
      fontSize: 10,
      fontWeight: "600",
      letterSpacing: 0.9,
      flexShrink: 1,
    },
    newBotPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: palette.card,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 5,
      flexShrink: 0,
    },
    newBotPillText: {
      color: palette.text,
      fontSize: 11,
      fontWeight: "600",
    },
    pillLink: {
      backgroundColor: palette.surfaceActive,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    pillLinkText: { color: palette.text, fontSize: 11, fontWeight: "600" },
    agentTopRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
    },
    cardTitle: { color: palette.text, fontSize: 13.5, fontWeight: "600", flexShrink: 1 },
    cardSub: { color: palette.textMuted, fontSize: 11.5 },
    cardColumn: {
      gap: 10,
      backgroundColor: palette.card,
      borderColor: palette.border,
      borderWidth: 1,
      borderRadius: 14,
      padding: 12,
    },
    emptyBox: { padding: 32, alignItems: "center", gap: 6 },
    emptyTitle: { color: palette.text, fontSize: 15, fontWeight: "600" },
    emptySub: { color: palette.textSubtle, fontSize: 12.5, textAlign: "center" },
    inlineComposer: { flexDirection: "row", gap: 8, alignItems: "center" },
    inlineInput: {
      flex: 1,
      minWidth: 0,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 14,
      paddingVertical: 8,
      color: palette.text,
      fontSize: 12.5,
    },
    inlineSendBtn: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 99,
      paddingHorizontal: 14,
      paddingVertical: 8,
      justifyContent: "center",
      alignItems: "center",
    },
    inlineSendText: { color: palette.dockActiveFg, fontWeight: "700", fontSize: 12 },
    secondaryPillBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: palette.surface,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    secondaryPillText: { color: palette.textSecondary, fontSize: 11.5, fontWeight: "600" },
    dangerPillBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: isLight ? "#FEF2F2" : "rgba(255, 84, 104, 0.12)",
      borderColor: isLight ? "#FCA5A5" : "rgba(255, 84, 104, 0.4)",
      borderWidth: 1,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    dangerPillText: { color: palette.danger, fontSize: 11.5, fontWeight: "600" },
    routineMeta: { fontSize: 11, marginTop: 2 },
    modalTitle: { color: palette.text, fontSize: 15.5, fontWeight: "700" },
    closeText: { color: palette.accentSoft, fontSize: 13, fontWeight: "600" },
    modalLabel: {
      color: palette.textMuted,
      fontSize: 10.5,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    modalInput: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      color: palette.text,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13.5,
    },
    modalMultilineInput: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      color: palette.text,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      minHeight: 78,
      textAlignVertical: "top",
    },
    modalChip: {
      borderRadius: 99,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.surface,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    modalChipActive: { borderColor: palette.sky, backgroundColor: palette.surfaceActive },
    modalChipText: { color: palette.textMuted, fontSize: 12, fontWeight: "600" },
    modalChipTextActive: { color: palette.text },
    pinGateCard: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.amber,
      backgroundColor: palette.surface,
      padding: 12,
      gap: 8,
    },
    pinGateTitle: { color: palette.amber, fontSize: 12.5, fontWeight: "700" },
    pinGateWarn: { color: palette.danger, fontSize: 11.5, lineHeight: 16 },
    errorText: { color: palette.danger, fontSize: 12 },
    createSubmitBtn: {
      backgroundColor: palette.dockActiveBg,
      borderRadius: 99,
      paddingVertical: 13,
      alignItems: "center",
      marginTop: 4,
    },
    createSubmitText: { color: palette.dockActiveFg, fontSize: 14, fontWeight: "700" },
  });
}

export type AgentsSharedStyles = ReturnType<typeof createAgentsSharedStyles>;
