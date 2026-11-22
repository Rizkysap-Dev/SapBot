import type { InteractionRequest, ResolveInteractionInput } from "@sapbot/contracts";
import { useEffect, useMemo, useState } from "react";
import { Platform, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { MotionEntrance, MotionPressable, triggerHaptic } from "./MobileMotion";

interface MobileInteractionCardProps {
  request: InteractionRequest;
  onResolve: (input: ResolveInteractionInput) => Promise<void>;
}

export function MobileInteractionCard({ request, onResolve }: MobileInteractionCardProps) {
  const palette = useHorizonPalette();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secretValue, setSecretValue] = useState("");
  const [askUserSelected, setAskUserSelected] = useState<Record<string, string[]>>({});
  const [askUserCustom, setAskUserCustom] = useState<Record<string, string>>({});
  const [askUiValues, setAskUiValues] = useState<Record<string, unknown>>({});

  useEffect(() => {
    setError(null);
    setSecretValue("");
    setAskUserSelected({});
    setAskUserCustom({});
    if (request.kind === "ask_ui") {
      const defaults: Record<string, unknown> = {};
      for (const field of request.fields) {
        if (field.defaultValue !== undefined) {
          defaults[field.id] = field.defaultValue;
        } else if (field.type === "boolean") {
          defaults[field.id] = false;
        } else if (field.type === "multiselect") {
          defaults[field.id] = [];
        } else {
          defaults[field.id] = "";
        }
      }
      setAskUiValues(defaults);
    } else {
      setAskUiValues({});
    }
    // Reset form state only when the interaction ID changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.id]);

  const submit = async (patch: Omit<ResolveInteractionInput, "interactionId">) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onResolve({ interactionId: request.id, ...patch });
    } catch (err) {
      triggerHaptic("error");
      setError(err instanceof Error ? err.message : "Failed to submit response.");
    } finally {
      setSubmitting(false);
    }
  };

  if (request.kind === "permission") {
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.permCard]}>
          <Text style={styles.kicker}>Izin Terminal Menunggu · {request.toolName}</Text>
          <Text style={styles.title}>{request.actionSummary}</Text>
          {request.details ? <Text style={styles.monoBox}>{request.details}</Text> : null}
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <View style={styles.actions}>
            <MotionPressable
              disabled={submitting}
              haptic="warning"
              onPress={() => void submit({ approved: false })}
              style={[styles.secondaryBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.secondaryBtnText}>Tolak</Text>
            </MotionPressable>
            <MotionPressable
              disabled={submitting}
              haptic="success"
              onPress={() => void submit({ approved: true, alwaysAllow: false })}
              style={[styles.emeraldBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>Izinkan</Text>
            </MotionPressable>
            {request.allowAlways ? (
              <MotionPressable
                disabled={submitting}
                haptic="success"
                onPress={() => void submit({ approved: true, alwaysAllow: true })}
                style={[styles.primaryBtn, submitting && styles.disabled]}
              >
                <Text style={styles.primaryBtnText}>Selalu</Text>
              </MotionPressable>
            ) : null}
          </View>
        </View>
      </MotionEntrance>
    );
  }

  if (request.kind === "acknowledge_request") {
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.permCard]}>
          <Text style={styles.kicker}>Konfirmasi Diperlukan</Text>
          <Text style={styles.title}>{request.title}</Text>
          <Text style={styles.detail}>{request.summary}</Text>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <View style={styles.actions}>
            <MotionPressable
              disabled={submitting}
              haptic="warning"
              onPress={() => void submit({ approved: false })}
              style={[styles.secondaryBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.secondaryBtnText}>{request.cancelLabel || "Tolak"}</Text>
            </MotionPressable>
            <MotionPressable
              disabled={submitting}
              haptic="success"
              onPress={() => void submit({ approved: true })}
              style={[styles.emeraldBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>{request.confirmLabel || "Izinkan"}</Text>
            </MotionPressable>
          </View>
        </View>
      </MotionEntrance>
    );
  }

  if (request.kind === "request_api_key") {
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.permCard]}>
          <Text style={styles.kicker}>PERMINTAAN KUNCI API</Text>
          <Text style={styles.title}>{request.keyName}</Text>
          {request.description ? <Text style={styles.detail}>{request.description}</Text> : null}
          {request.envVar ? <Text style={styles.monoHint}>Env: {request.envVar}</Text> : null}
          <TextInput
            value={secretValue}
            onChangeText={(txt) => {
              setSecretValue(txt);
              if (error) setError(null);
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={`Tempel ${request.keyName}...`}
            placeholderTextColor={palette.textSubtle}
            style={styles.input}
          />
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <View style={styles.actions}>
            <MotionPressable
              disabled={submitting}
              haptic="light"
              onPress={() => void submit({ approved: false })}
              style={[styles.secondaryBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.secondaryBtnText}>Batal</Text>
            </MotionPressable>
            <MotionPressable
              disabled={submitting || !secretValue.trim()}
              haptic="success"
              onPress={() => void submit({ approved: true, secretValue: secretValue.trim() })}
              style={[
                styles.emeraldBtn,
                styles.flexAction,
                (submitting || !secretValue.trim()) && styles.disabled,
              ]}
            >
              <Text style={styles.emeraldBtnText}>Simpan</Text>
            </MotionPressable>
          </View>
        </View>
      </MotionEntrance>
    );
  }

  if (request.kind === "ask_user") {
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.permCard]}>
          <Text style={styles.kicker}>PERTANYAAN DARI AGEN</Text>
          <Text style={styles.title}>{request.title}</Text>
          <View style={styles.stack}>
            {request.questions.map((q) => {
              const selected = askUserSelected[q.id] ?? [];
              const toggleOption = (label: string) => {
                setAskUserSelected((prev) => {
                  const curr = prev[q.id] ?? [];
                  if (q.multiSelect) {
                    return {
                      ...prev,
                      [q.id]: curr.includes(label) ? curr.filter((x) => x !== label) : [...curr, label],
                    };
                  }
                  return { ...prev, [q.id]: [label] };
                });
              };
              return (
                <View key={q.id} style={styles.subCard}>
                  {q.header ? <Text style={styles.fieldHeader}>{q.header}</Text> : null}
                  <Text style={styles.fieldLabel}>{q.question}</Text>
                  {q.options.length > 0 ? (
                    <View style={styles.chipWrap}>
                      {q.options.map((opt) => {
                        const active = selected.includes(opt.label);
                        return (
                          <MotionPressable
                            key={opt.label}
                            haptic="selection"
                            onPress={() => toggleOption(opt.label)}
                            style={[styles.chip, active && styles.chipActive]}
                          >
                            <Text style={[styles.chipText, active && styles.chipTextActive]}>
                              {opt.label}
                            </Text>
                          </MotionPressable>
                        );
                      })}
                    </View>
                  ) : null}
                  {q.allowOther !== false ? (
                    <TextInput
                      value={askUserCustom[q.id] ?? ""}
                      onChangeText={(txt) => setAskUserCustom((prev) => ({ ...prev, [q.id]: txt }))}
                      placeholder="Atau ketik jawaban..."
                      placeholderTextColor={palette.textSubtle}
                      style={styles.input}
                    />
                  ) : null}
                </View>
              );
            })}
          </View>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <View style={styles.actions}>
            <MotionPressable
              disabled={submitting}
              haptic="light"
              onPress={() => void submit({ approved: false })}
              style={[styles.secondaryBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.secondaryBtnText}>Lewati</Text>
            </MotionPressable>
            <MotionPressable
              disabled={submitting}
              haptic="success"
              onPress={() => {
                const answers: Record<string, unknown> = {};
                let hasMissing = false;
                for (const q of request.questions) {
                  const picked = askUserSelected[q.id] ?? [];
                  const custom = askUserCustom[q.id]?.trim();
                  const combined = custom ? (q.multiSelect ? [...picked, custom] : [custom]) : picked;
                  if (combined.length === 0) {
                    hasMissing = true;
                  }
                  answers[q.id] = q.multiSelect ? combined : (combined[0] ?? "");
                }
                if (hasMissing) {
                  triggerHaptic("error");
                  setError("Pilih opsi atau ketik jawaban terlebih dahulu, atau tekan Lewati.");
                  return;
                }
                void submit({ approved: true, answers });
              }}
              style={[styles.emeraldBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>Kirim</Text>
            </MotionPressable>
          </View>
        </View>
      </MotionEntrance>
    );
  }

  return (
    <MotionEntrance offsetY={8}>
      <View style={[styles.card, styles.permCard]}>
        <Text style={styles.kicker}>FORMULIR INPUT</Text>
        <Text style={styles.title}>{request.title}</Text>
        {request.description ? <Text style={styles.detail}>{request.description}</Text> : null}
        <View style={styles.stack}>
          {request.fields.map((field) => {
            const val = askUiValues[field.id];
            return (
              <View key={field.id} style={styles.subCard}>
                <Text style={styles.fieldLabel}>
                  {field.label}
                  {field.required ? " *" : ""}
                </Text>
                {field.type === "boolean" ? (
                  <View style={styles.switchRow}>
                    <Text style={styles.detail}>{val ? "Ya" : "Tidak"}</Text>
                    <Switch
                      accessibilityLabel={field.label}
                      value={Boolean(val)}
                      onValueChange={(next) => setAskUiValues((prev) => ({ ...prev, [field.id]: next }))}
                      trackColor={{ false: "#334155", true: "#059669" }}
                    />
                  </View>
                ) : field.type === "select" || field.type === "multiselect" ? (
                  <View style={styles.chipWrap}>
                    {field.options.map((opt) => {
                      const selectedList = Array.isArray(val) ? (val as string[]) : [];
                      const active = field.type === "multiselect" ? selectedList.includes(opt) : val === opt;
                      return (
                        <MotionPressable
                          key={opt}
                          haptic="selection"
                          onPress={() =>
                            setAskUiValues((prev) => {
                              if (field.type === "multiselect") {
                                const curr = Array.isArray(prev[field.id])
                                  ? (prev[field.id] as string[])
                                  : [];
                                return {
                                  ...prev,
                                  [field.id]: curr.includes(opt)
                                    ? curr.filter((item) => item !== opt)
                                    : [...curr, opt],
                                };
                              }
                              return { ...prev, [field.id]: opt };
                            })
                          }
                          style={[styles.chip, active && styles.chipActive]}
                        >
                          <Text style={[styles.chipText, active && styles.chipTextActive]}>{opt}</Text>
                        </MotionPressable>
                      );
                    })}
                  </View>
                ) : (
                  <TextInput
                    value={String(val ?? "")}
                    onChangeText={(txt) => setAskUiValues((prev) => ({ ...prev, [field.id]: txt }))}
                    secureTextEntry={field.type === "password"}
                    keyboardType={field.type === "number" ? "numeric" : "default"}
                    multiline={field.type === "textarea"}
                    autoCapitalize={field.type === "password" ? "none" : "sentences"}
                    placeholder={field.placeholder ?? ""}
                    placeholderTextColor={palette.textSubtle}
                    style={[styles.input, field.type === "textarea" && styles.textarea]}
                  />
                )}
              </View>
            );
          })}
        </View>
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        <View style={styles.actions}>
          <MotionPressable
            disabled={submitting}
            haptic="success"
            onPress={() => {
              const normalized: Record<string, unknown> = {};
              for (const field of request.fields) {
                const raw = askUiValues[field.id];
                if (field.required) {
                  const empty =
                    raw === undefined ||
                    raw === null ||
                    (typeof raw === "string" && raw.trim() === "") ||
                    (Array.isArray(raw) && raw.length === 0);
                  if (empty) {
                    triggerHaptic("error");
                    setError(`${field.label} wajib diisi.`);
                    return;
                  }
                }
                if (field.type === "number" && typeof raw === "string" && raw.trim() !== "") {
                  const parsedNum = Number(raw);
                  normalized[field.id] = Number.isFinite(parsedNum) ? parsedNum : raw;
                } else {
                  normalized[field.id] = raw;
                }
              }
              void submit({ approved: true, answers: normalized });
            }}
            style={[styles.primaryBtn, submitting && styles.disabled]}
          >
            <Text style={styles.primaryBtnText}>{request.submitLabel || "Kirim"}</Text>
          </MotionPressable>
          <MotionPressable
            disabled={submitting}
            haptic="light"
            onPress={() => void submit({ approved: false })}
            style={[styles.secondaryBtn, submitting && styles.disabled]}
          >
            <Text style={styles.secondaryBtnText}>Batal</Text>
          </MotionPressable>
        </View>
      </View>
    </MotionEntrance>
  );
}

function createStyles(palette: HorizonPalette) {
  const isLight = palette.mode === "light";
  return StyleSheet.create({
    card: {
      gap: 8,
      paddingVertical: 4,
    },
    permCard: {
      backgroundColor: isLight ? "#FFFBEB" : "#1B1628",
      borderWidth: 1,
      borderColor: isLight ? "#F59E0B" : "rgba(255, 152, 41, 0.4)",
      borderRadius: 12,
      padding: 12,
      gap: 8,
    },
    monoBox: {
      color: isLight ? "#1E293B" : "#D4D4D8",
      fontSize: 11,
      fontFamily: Platform.OS === "ios" ? "Courier" : "monospace",
    },
    stack: { gap: 8 },
    subCard: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 12,
      padding: 10,
      gap: 6,
    },
    kicker: {
      color: palette.amber,
      fontSize: 12,
      fontWeight: "600",
    },
    title: { color: palette.text, fontSize: 13, fontWeight: "700" },
    detail: { color: palette.textSecondary, fontSize: 12, lineHeight: 17 },
    monoHint: { color: palette.sky, fontSize: 11 },
    fieldHeader: {
      color: palette.textSubtle,
      fontSize: 10,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    fieldLabel: { color: palette.text, fontSize: 12.5, fontWeight: "600" },
    chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    chip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.card,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    chipActive: {
      borderColor: palette.accent,
      backgroundColor: palette.surfaceActive,
    },
    chipText: { color: palette.textSecondary, fontSize: 11.5, fontWeight: "600" },
    chipTextActive: { color: palette.text },
    input: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 10,
      color: palette.text,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 12.5,
    },
    textarea: { minHeight: 68, textAlignVertical: "top" },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    errorText: { color: palette.danger, fontSize: 11.5, fontWeight: "600" },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 2 },
    flexAction: { flex: 1, alignItems: "center" },
    emeraldBtn: {
      backgroundColor: palette.emerald,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      alignItems: "center",
    },
    emeraldBtnText: {
      color: isLight ? "#FFFFFF" : "#08090A",
      fontSize: 12,
      fontWeight: "700",
    },
    primaryBtn: {
      backgroundColor: palette.dockActiveBg,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      alignItems: "center",
    },
    primaryBtnText: { color: palette.dockActiveFg, fontSize: 12, fontWeight: "700" },
    secondaryBtn: {
      backgroundColor: isLight ? "#F1F2F5" : "#252730",
      borderWidth: 1,
      borderColor: palette.borderStrong,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      alignItems: "center",
    },
    secondaryBtnText: { color: palette.text, fontSize: 12, fontWeight: "600" },
    disabled: { opacity: 0.45 },
  });
}
