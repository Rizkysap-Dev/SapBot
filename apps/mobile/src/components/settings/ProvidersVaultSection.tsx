import type { ProviderCredentialSummary, VaultItem } from "@sapbot/contracts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useI18n } from "../../i18n";
import type { HorizonPalette } from "../../theme";
import { isAdminPinRequiredError } from "../agents/shared";
import { BiometricRemotePinButton } from "../BiometricRemotePinButton";
import { MobileBrandIcon } from "../MobileBrandIcon";
import { MobileIcon } from "../MobileIcons";
import { MotionPressable } from "../MobileMotion";

export interface ProvidersVaultSectionProps {
  client: SapBotMobileClient;
  sessionAdminPin: string;
  onSetSessionAdminPin?: (pin: string) => void;
  palette: HorizonPalette;
  cardStyle: object;
}

const QUICK_PROVIDERS = [
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "gemini", label: "Gemini" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "xai", label: "xAI" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "groq", label: "Groq" },
] as const;

export function ProvidersVaultSection({
  client,
  sessionAdminPin,
  onSetSessionAdminPin,
  palette,
  cardStyle,
}: ProvidersVaultSectionProps) {
  const { t } = useI18n();
  const [credentials, setCredentials] = useState<ProviderCredentialSummary[]>([]);
  const [vaultItems, setVaultItems] = useState<VaultItem[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>("openai");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [vaultLabel, setVaultLabel] = useState("");
  const [vaultSecret, setVaultSecret] = useState("");
  const [confirmDeleteVaultId, setConfirmDeleteVaultId] = useState<string | null>(null);
  const [pinDraft, setPinDraft] = useState("");
  const [needsPinPrompt, setNeedsPinPrompt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const hostSessionRef = useRef(0);
  const loadSeqRef = useRef(0);
  const busySessionRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hostSessionRef.current += 1;
      loadSeqRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    hostSessionRef.current += 1;
    loadSeqRef.current += 1;
    busySessionRef.current = null;
    setCredentials([]);
    setVaultItems([]);
    setSelectedProvider("openai");
    setApiKeyDraft("");
    setVaultLabel("");
    setVaultSecret("");
    setConfirmDeleteVaultId(null);
    setPinDraft("");
    setNeedsPinPrompt(false);
    setBusy(false);
    setNotice(null);
  }, [client]);

  const effectivePin = pinDraft.trim() || sessionAdminPin || undefined;

  const load = useCallback(async () => {
    const hostSession = hostSessionRef.current;
    const seq = ++loadSeqRef.current;
    const isCurrent = () =>
      mountedRef.current && hostSessionRef.current === hostSession && loadSeqRef.current === seq;
    try {
      const [creds, items] = await Promise.all([client.listProviderCredentials(), client.listVaultItems()]);
      if (!isCurrent()) return;
      setCredentials(creds);
      setVaultItems(items);
    } catch {
      // Ignore partial load if host requires PIN or is offline
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveProviderKey = async (overridePin?: string) => {
    const apiKey = apiKeyDraft.trim();
    const providerId = selectedProvider;
    const hostSession = hostSessionRef.current;
    if (!apiKey || busy || busySessionRef.current === hostSession) return;
    const isCurrent = () => mountedRef.current && hostSessionRef.current === hostSession;
    busySessionRef.current = hostSession;
    setBusy(true);
    setNotice(null);
    const pinToUse = overridePin?.trim() || effectivePin;
    try {
      await client.saveProviderCredential(
        {
          providerId,
          apiKey,
        },
        pinToUse,
      );
      if (!isCurrent()) return;
      if (pinToUse) onSetSessionAdminPin?.(pinToUse);
      setNeedsPinPrompt(false);
      setApiKeyDraft("");
      await load();
      if (!isCurrent()) return;
      setNotice(t(`Saved API key for ${providerId}.`, `Kunci API untuk ${providerId} disimpan.`));
    } catch (err) {
      if (!isCurrent()) return;
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setNotice(
        err instanceof Error ? err.message : t("Failed to save API key.", "Gagal menyimpan kunci API."),
      );
    } finally {
      if (busySessionRef.current === hostSession) {
        busySessionRef.current = null;
      }
      if (isCurrent()) {
        setBusy(false);
      }
    }
  };

  const handleAddVaultSecret = async (overridePin?: string) => {
    const label = vaultLabel.trim();
    const secret = vaultSecret.trim();
    const hostSession = hostSessionRef.current;
    if (!label || !secret || busy || busySessionRef.current === hostSession) return;
    const isCurrent = () => mountedRef.current && hostSessionRef.current === hostSession;
    busySessionRef.current = hostSession;
    setBusy(true);
    setNotice(null);
    const pinToUse = overridePin?.trim() || effectivePin;
    try {
      await client.createVaultItem(
        {
          label,
          itemType: "api-key",
          secret,
          domain: "",
          username: "",
          notes: "Added via SapBot Mobile",
          totpSecret: "",
        },
        pinToUse,
      );
      if (!isCurrent()) return;
      if (pinToUse) onSetSessionAdminPin?.(pinToUse);
      setNeedsPinPrompt(false);
      setVaultLabel("");
      setVaultSecret("");
      await load();
      if (!isCurrent()) return;
      setNotice(t("Vault secret stored (AES-256-GCM).", "Rahasia brankas disimpan (AES-256-GCM)."));
    } catch (err) {
      if (!isCurrent()) return;
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setNotice(
        err instanceof Error ? err.message : t("Failed to save vault secret.", "Gagal menyimpan brankas."),
      );
    } finally {
      if (busySessionRef.current === hostSession) {
        busySessionRef.current = null;
      }
      if (isCurrent()) {
        setBusy(false);
      }
    }
  };

  const handleDeleteVaultItem = async (id: string, overridePin?: string) => {
    const hostSession = hostSessionRef.current;
    if (busy || busySessionRef.current === hostSession) return;
    const isCurrent = () => mountedRef.current && hostSessionRef.current === hostSession;
    busySessionRef.current = hostSession;
    setBusy(true);
    setNotice(null);
    const pinToUse = overridePin?.trim() || effectivePin;
    try {
      await client.deleteVaultItem(id, pinToUse);
      if (!isCurrent()) return;
      if (pinToUse) onSetSessionAdminPin?.(pinToUse);
      setNeedsPinPrompt(false);
      setConfirmDeleteVaultId(null);
      await load();
      if (!isCurrent()) return;
      setNotice(t("Vault item deleted.", "Item brankas dihapus."));
    } catch (err) {
      if (!isCurrent()) return;
      if (isAdminPinRequiredError(err)) {
        setNeedsPinPrompt(true);
      }
      setNotice(
        err instanceof Error
          ? err.message
          : t("Failed to delete vault item.", "Gagal menghapus item brankas."),
      );
    } finally {
      if (busySessionRef.current === hostSession) {
        busySessionRef.current = null;
      }
      if (isCurrent()) {
        setBusy(false);
      }
    }
  };

  return (
    <View style={cardStyle}>
      <Text style={[localStyles.sectionTitle, { color: palette.text }]}>
        {t("Providers & Encrypted Vault", "Penyedia API & Brankas Rahasia")}
      </Text>
      <Text style={[localStyles.sectionSub, { color: palette.textMuted }]}>
        {t(
          "Add or update provider API keys and AES-256-GCM vault secrets directly from mobile.",
          "Tambah atau perbarui kunci API penyedia dan rahasia brankas AES-256-GCM langsung dari ponsel.",
        )}
      </Text>

      {needsPinPrompt ? (
        <View
          style={{
            gap: 8,
            marginBottom: 10,
            padding: 10,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: palette.amber,
            backgroundColor: palette.surface,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "600", color: palette.text }}>
            {t(
              "Remote Admin PIN required to modify providers or vault secrets:",
              "PIN Admin Jarak Jauh diperlukan untuk mengubah penyedia API atau brankas:",
            )}
          </Text>
          <BiometricRemotePinButton
            disabled={busy}
            onUnlocked={(pin) => {
              setPinDraft(pin);
              onSetSessionAdminPin?.(pin);
              setNeedsPinPrompt(false);
              setNotice(
                t(
                  "Admin PIN unlocked — tap Save or Delete again.",
                  "PIN Admin terbuka — ketuk Simpan atau Hapus lagi.",
                ),
              );
            }}
          />
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
            <TextInput
              value={pinDraft}
              onChangeText={setPinDraft}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={t("Enter Admin PIN...", "Masukkan PIN Admin...")}
              placeholderTextColor={palette.textMuted}
              style={[localStyles.input, { flex: 1, color: palette.text, borderColor: palette.border }]}
            />
            <MotionPressable
              haptic="selection"
              disabled={!pinDraft.trim()}
              onPress={() => {
                const pin = pinDraft.trim();
                if (!pin) return;
                onSetSessionAdminPin?.(pin);
                setNeedsPinPrompt(false);
                setNotice(t("Admin PIN applied for this session.", "PIN Admin diterapkan untuk sesi ini."));
              }}
              style={[localStyles.primaryBtn, { backgroundColor: palette.accent }]}
            >
              <Text style={[localStyles.primaryBtnText, { color: palette.onAccent }]}>
                {t("Unlock", "Buka")}
              </Text>
            </MotionPressable>
          </View>
        </View>
      ) : null}

      {notice ? <Text style={[localStyles.notice, { color: palette.accent }]}>{notice}</Text> : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={localStyles.chipRow}
      >
        {QUICK_PROVIDERS.map((p) => {
          const active = selectedProvider === p.id;
          const configured = credentials.some((c) => c.providerId === p.id && c.hasApiKey);
          return (
            <MotionPressable
              key={p.id}
              haptic="light"
              onPress={() => setSelectedProvider(p.id)}
              style={[
                localStyles.chip,
                {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  borderColor: active ? palette.accent : palette.border,
                  backgroundColor: active ? palette.accentSurface : palette.card,
                },
              ]}
            >
              <MobileBrandIcon name={p.id} size={14} variant="glyph" tone={active ? "color" : "mono"} />
              <Text style={[localStyles.chipText, { color: palette.text }]}>
                {p.label}
                {configured ? " ✓" : ""}
              </Text>
            </MotionPressable>
          );
        })}
      </ScrollView>

      <View style={localStyles.row}>
        <TextInput
          value={apiKeyDraft}
          onChangeText={setApiKeyDraft}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={t(`API key for ${selectedProvider}...`, `Kunci API untuk ${selectedProvider}...`)}
          placeholderTextColor={palette.textMuted}
          style={[localStyles.input, { flex: 1, color: palette.text, borderColor: palette.border }]}
        />
        <MotionPressable
          haptic="medium"
          disabled={busy || !apiKeyDraft.trim()}
          onPress={() => void handleSaveProviderKey()}
          style={[localStyles.primaryBtn, { backgroundColor: palette.accent }]}
        >
          <Text style={[localStyles.primaryBtnText, { color: palette.onAccent }]}>
            {t("Save Key", "Simpan")}
          </Text>
        </MotionPressable>
      </View>

      <View style={[localStyles.divider, { borderColor: palette.border }]} />

      <Text style={[localStyles.subHeading, { color: palette.text }]}>
        {t(
          `Encrypted Vault Secrets (${vaultItems.length})`,
          `Rahasia Brankas Terenkripsi (${vaultItems.length})`,
        )}
      </Text>

      <View style={localStyles.stack}>
        <TextInput
          value={vaultLabel}
          onChangeText={setVaultLabel}
          placeholder={t("Secret label (e.g. Stripe API Key)", "Label rahasia (mis. Stripe API Key)")}
          placeholderTextColor={palette.textMuted}
          style={[localStyles.input, { color: palette.text, borderColor: palette.border }]}
        />
        <View style={localStyles.row}>
          <TextInput
            value={vaultSecret}
            onChangeText={setVaultSecret}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t("Secret value...", "Nilai rahasia...")}
            placeholderTextColor={palette.textMuted}
            style={[localStyles.input, { flex: 1, color: palette.text, borderColor: palette.border }]}
          />
          <MotionPressable
            haptic="medium"
            disabled={busy || !vaultLabel.trim() || !vaultSecret.trim()}
            onPress={() => void handleAddVaultSecret()}
            style={[localStyles.primaryBtn, { backgroundColor: palette.emeraldSolid }]}
          >
            <Text style={[localStyles.primaryBtnText, { color: palette.onEmerald }]}>
              + {t("Vault", "Simpan")}
            </Text>
          </MotionPressable>
        </View>
      </View>

      {vaultItems.slice(0, 8).map((item) => (
        <View key={item.id} style={[localStyles.vaultRow, { borderColor: palette.border }]}>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={[localStyles.vaultLabel, { color: palette.text }]}>
              {item.label}
            </Text>
            <Text style={[localStyles.vaultMeta, { color: palette.textMuted }]}>
              {item.itemType}
              {item.domain ? ` · ${item.domain}` : ""}
            </Text>
          </View>
          {confirmDeleteVaultId === item.id ? (
            <MotionPressable
              haptic="warning"
              disabled={busy}
              onPress={() => void handleDeleteVaultItem(item.id)}
              style={[localStyles.dangerBtn, { backgroundColor: palette.dangerSolid }]}
            >
              <Text style={[localStyles.primaryBtnText, { color: palette.onDanger }]}>
                {t("Confirm", "Hapus")}
              </Text>
            </MotionPressable>
          ) : (
            <MotionPressable
              haptic="light"
              onPress={() => setConfirmDeleteVaultId(item.id)}
              style={localStyles.iconBtn}
            >
              <MobileIcon name="trash" size={14} color={palette.textMuted} />
            </MotionPressable>
          )}
        </View>
      ))}
    </View>
  );
}

const localStyles = StyleSheet.create({
  sectionTitle: { fontSize: 15, fontWeight: "700", marginBottom: 4 },
  sectionSub: { fontSize: 12, lineHeight: 17, marginBottom: 10 },
  notice: { fontSize: 12, fontWeight: "600", marginBottom: 8 },
  chipRow: { gap: 6, paddingBottom: 10 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { fontSize: 11.5, fontWeight: "600" },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  stack: { gap: 8, marginBottom: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12.5 },
  primaryBtn: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  primaryBtnText: { fontSize: 12, fontWeight: "700" },
  dangerBtn: { borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  divider: { borderTopWidth: 1, marginVertical: 12 },
  subHeading: { fontSize: 12.5, fontWeight: "700", marginBottom: 8 },
  vaultRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderTopWidth: 1,
    paddingVertical: 8,
  },
  vaultLabel: { fontSize: 12.5, fontWeight: "600" },
  vaultMeta: { fontSize: 11 },
  iconBtn: { padding: 6 },
});
