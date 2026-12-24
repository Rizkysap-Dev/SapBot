import type { ProviderCredentialSummary, VaultItem } from "@sapbot/contracts";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { SapBotMobileClient } from "../../client";
import { useI18n } from "../../i18n";
import type { HorizonPalette } from "../../theme";
import { MobileIcon } from "../MobileIcons";
import { MotionPressable } from "../MobileMotion";

export interface ProvidersVaultSectionProps {
  client: SapBotMobileClient;
  sessionAdminPin: string;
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
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [creds, items] = await Promise.all([client.listProviderCredentials(), client.listVaultItems()]);
      setCredentials(creds);
      setVaultItems(items);
    } catch {
      // Ignore partial load if host requires PIN or is offline
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveProviderKey = async () => {
    if (!apiKeyDraft.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await client.saveProviderCredential(
        {
          providerId: selectedProvider,
          apiKey: apiKeyDraft.trim(),
        },
        sessionAdminPin || undefined,
      );
      setApiKeyDraft("");
      await load();
      setNotice(t(`Saved API key for ${selectedProvider}.`, `Kunci API untuk ${selectedProvider} disimpan.`));
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : t("Failed to save API key.", "Gagal menyimpan kunci API."),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddVaultSecret = async () => {
    if (!vaultLabel.trim() || !vaultSecret.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await client.createVaultItem(
        {
          label: vaultLabel.trim(),
          itemType: "api-key",
          secret: vaultSecret.trim(),
          domain: "",
          username: "",
          notes: "Added via SapBot Mobile",
          totpSecret: "",
        },
        sessionAdminPin || undefined,
      );
      setVaultLabel("");
      setVaultSecret("");
      await load();
      setNotice(t("Vault secret stored (AES-256-GCM).", "Rahasia brankas disimpan (AES-256-GCM)."));
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : t("Failed to save vault secret.", "Gagal menyimpan brankas."),
      );
    } finally {
      setBusy(false);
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
                  borderColor: active ? palette.accent : palette.border,
                  backgroundColor: active ? palette.accentSoft : palette.card,
                },
              ]}
            >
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
          <Text style={localStyles.primaryBtnText}>{t("Save Key", "Simpan")}</Text>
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
            style={[localStyles.primaryBtn, { backgroundColor: palette.emerald }]}
          >
            <Text style={[localStyles.primaryBtnText, { color: "#05060A" }]}>+ {t("Vault", "Simpan")}</Text>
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
              onPress={async () => {
                setConfirmDeleteVaultId(null);
                await client.deleteVaultItem(item.id, sessionAdminPin || undefined);
                await load();
              }}
              style={[localStyles.dangerBtn, { backgroundColor: palette.danger }]}
            >
              <Text style={localStyles.primaryBtnText}>{t("Confirm", "Hapus")}</Text>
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
  primaryBtnText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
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
