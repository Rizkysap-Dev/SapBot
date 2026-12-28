import type { InteractionRequest, ResolveInteractionInput } from "@sapbot/contracts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useI18n } from "../i18n";
import { type HorizonPalette, useHorizonPalette } from "../theme";
import { MobileConnectServiceCard } from "./MobileConnectServiceCard";
import { MotionEntrance, MotionPressable, triggerHaptic } from "./MobileMotion";

interface MobileInteractionCardProps {
  request: InteractionRequest;
  onResolve: (input: ResolveInteractionInput) => Promise<void>;
}

export function MobileInteractionCard({ request, onResolve }: MobileInteractionCardProps) {
  const palette = useHorizonPalette();
  const { language, strings, t } = useI18n();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secretValue, setSecretValue] = useState("");
  const [askUserSelected, setAskUserSelected] = useState<Record<string, string[]>>({});
  const [askUserCustom, setAskUserCustom] = useState<Record<string, string>>({});
  const [askUiValues, setAskUiValues] = useState<Record<string, unknown>>({});

  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const submitBusySessionRef = useRef<number | null>(null);
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const onResolveRef = useRef(onResolve);
  onResolveRef.current = onResolve;
  const latestRequestRef = useRef(request);
  latestRequestRef.current = request;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      submitBusySessionRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    sessionRef.current += 1;
    submitBusySessionRef.current = null;
    setSubmitting(false);
    setError(null);
    setSecretValue("");
    setAskUserSelected({});
    setAskUserCustom({});
    const currentRequest = latestRequestRef.current;
    if (currentRequest.kind === "ask_ui") {
      const defaults: Record<string, unknown> = {};
      for (const field of currentRequest.fields) {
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
  }, [request.id]);

  const submit = async (patch: Omit<ResolveInteractionInput, "interactionId">) => {
    const session = sessionRef.current;
    const reqId = request.id;
    if (submitting || submitBusySessionRef.current === session) return;
    const isCurrentSession = () => mountedRef.current && sessionRef.current === session;
    submitBusySessionRef.current = session;
    setSubmitting(true);
    setError(null);
    try {
      await onResolveRef.current({ interactionId: reqId, ...patch });
    } catch (err) {
      if (!isCurrentSession()) return;
      triggerHaptic("error");
      setError(err instanceof Error ? err.message : stringsRef.current.failedSubmitResponse);
    } finally {
      if (submitBusySessionRef.current === session) submitBusySessionRef.current = null;
      if (isCurrentSession()) setSubmitting(false);
    }
  };

  if (request.kind === "permission") {
    const consent = request.capabilityConsent;
    const tierPrefix = consent
      ? `[${language === "en" ? "APP ACCESS" : "IZIN APLIKASI"} · ${consent.transport.toUpperCase()} · ${consent.toolCount}] `
      : request.riskTier
        ? `[${request.riskTier.toUpperCase()}] `
        : "";
    const targetSuffix = request.externalWriteTarget ? ` · ${request.externalWriteTarget}` : "";
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.permCard]}>
          <Text style={styles.kicker}>
            {`${tierPrefix}${t("terminalPermissionPending", { toolName: request.toolName })}${targetSuffix}`}
          </Text>
          <Text style={styles.title}>{request.actionSummary}</Text>
          {consent ? (
            <Text style={styles.monoBox}>
              {`${consent.subjectName} (${consent.action}) — ${consent.target}${
                consent.envKeysRequested.length > 0 ? ` | env: ${consent.envKeysRequested.join(", ")}` : ""
              }\n${consent.riskSummary}`}
            </Text>
          ) : null}
          {request.details ? <Text style={styles.monoBox}>{request.details}</Text> : null}
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          <View style={styles.actions}>
            <MotionPressable
              disabled={submitting}
              haptic="warning"
              onPress={() => void submit({ approved: false })}
              style={[styles.secondaryBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.secondaryBtnText}>{strings.deny}</Text>
            </MotionPressable>
            <MotionPressable
              disabled={submitting}
              haptic="success"
              onPress={() => void submit({ approved: true, alwaysAllow: false })}
              style={[styles.emeraldBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>{strings.allow}</Text>
            </MotionPressable>
            {request.allowAlways
              ? (() => {
                  const cleaned = request.toolName.trim().replace(/^Run\s+/i, "");
                  const mcpMatch = cleaned.match(/^(?:mcp_sapbot_mcp|mcp)__([a-z0-9_-]+?)__/i);
                  const mcpAppLabel = mcpMatch?.[1]
                    ? mcpMatch[1]
                        .split("_")
                        .filter(Boolean)
                        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                        .join(" ")
                    : null;
                  return (
                    <MotionPressable
                      disabled={submitting}
                      haptic="success"
                      onPress={() => void submit({ approved: true, alwaysAllow: true })}
                      style={[styles.primaryBtn, submitting && styles.disabled]}
                    >
                      <Text style={styles.primaryBtnText}>
                        {mcpAppLabel ? `${strings.always} (${mcpAppLabel})` : strings.always}
                      </Text>
                    </MotionPressable>
                  );
                })()
              : null}
          </View>
        </View>
      </MotionEntrance>
    );
  }

  if (request.kind === "acknowledge_request") {
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.permCard]}>
          <Text style={styles.kicker}>{strings.confirmationRequired}</Text>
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
              <Text style={styles.secondaryBtnText}>{request.cancelLabel || strings.deny}</Text>
            </MotionPressable>
            <MotionPressable
              disabled={submitting}
              haptic="success"
              onPress={() => void submit({ approved: true })}
              style={[styles.emeraldBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>{request.confirmLabel || strings.allow}</Text>
            </MotionPressable>
          </View>
        </View>
      </MotionEntrance>
    );
  }

  if (request.kind === "connect_service") {
    return <MobileConnectServiceCard request={request} onResolve={onResolve} />;
  }

  if (request.kind === "request_api_key") {
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.permCard]}>
          <Text style={styles.kicker}>{strings.apiKeyRequestBadge}</Text>
          <Text style={styles.title}>{request.keyName}</Text>
          {request.description ? <Text style={styles.detail}>{request.description}</Text> : null}
          {request.envVar ? (
            <Text style={styles.monoHint}>{t("envLabel", { envVar: request.envVar })}</Text>
          ) : null}
          <TextInput
            value={secretValue}
            onChangeText={(txt) => {
              setSecretValue(txt);
              if (error) setError(null);
            }}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t("pasteKeyPlaceholder", { keyName: request.keyName })}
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
              <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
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
              <Text style={styles.emeraldBtnText}>{strings.save}</Text>
            </MotionPressable>
          </View>
        </View>
      </MotionEntrance>
    );
  }

  if (request.kind === "ask_user") {
    return (
      <MotionEntrance offsetY={8}>
        <View style={[styles.card, styles.neutralCard]}>
          <Text style={[styles.kicker, { color: palette.accentSoft }]}>{strings.agentQuestionBadge}</Text>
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
                      placeholder={strings.typeAnswerPlaceholder}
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
              <Text style={styles.secondaryBtnText}>{strings.skip}</Text>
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
                  setError(strings.pickOrTypeAnswerError);
                  return;
                }
                void submit({ approved: true, answers });
              }}
              style={[styles.emeraldBtn, styles.flexAction, submitting && styles.disabled]}
            >
              <Text style={styles.emeraldBtnText}>{strings.submit}</Text>
            </MotionPressable>
          </View>
        </View>
      </MotionEntrance>
    );
  }

  return (
    <MotionEntrance offsetY={8}>
      <View style={[styles.card, styles.neutralCard]}>
        <Text style={[styles.kicker, { color: palette.accentSoft }]}>{strings.inputFormBadge}</Text>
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
                    <Text style={styles.detail}>{val ? strings.yes : strings.no}</Text>
                    <Switch
                      accessibilityLabel={field.label}
                      value={Boolean(val)}
                      onValueChange={(next) => setAskUiValues((prev) => ({ ...prev, [field.id]: next }))}
                      trackColor={{ false: palette.borderStrong, true: "#059669" }}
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
                    setError(t("fieldRequiredError", { label: field.label }));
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
            <Text style={styles.primaryBtnText}>{request.submitLabel || strings.submit}</Text>
          </MotionPressable>
          <MotionPressable
            disabled={submitting}
            haptic="light"
            onPress={() => void submit({ approved: false })}
            style={[styles.secondaryBtn, submitting && styles.disabled]}
          >
            <Text style={styles.secondaryBtnText}>{strings.cancel}</Text>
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
    neutralCard: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 12,
      padding: 12,
      gap: 8,
    },
    monoBox: {
      color: isLight ? "#2C2E35" : "#D4D4D8",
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
