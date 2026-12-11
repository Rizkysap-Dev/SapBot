import type { InteractionRequest, ResolveInteractionInput } from "@sapbot/contracts";
import { Check, HelpCircle, KeyRound, SlidersHorizontal, X } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useCallback, useState } from "react";
import { useI18n } from "../i18n.js";
import { ConnectServiceInteractionCard } from "./ConnectServiceInteractionCard.js";
import { isSubmitShortcut } from "./K3Primitives.js";
import { MotionReveal } from "./MotionPrimitives.js";

interface InteractionCardsProps {
  interactions: InteractionRequest[];
  onResolved: (interactionId: string) => void;
}

export function InteractionCards({ interactions, onResolved }: InteractionCardsProps) {
  return (
    <div className="space-y-3">
      <AnimatePresence initial={false}>
        {interactions.map((item) => (
          <MotionReveal key={item.id}>
            <SingleInteractionCard item={item} onResolved={onResolved} />
          </MotionReveal>
        ))}
      </AnimatePresence>
    </div>
  );
}

function SingleInteractionCard({
  item,
  onResolved,
}: {
  item: InteractionRequest;
  onResolved: (interactionId: string) => void;
}) {
  const { t } = useI18n();
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [askUserAnswers, setAskUserAnswers] = useState<Record<string, string[]>>({});
  const [askUserCustom, setAskUserCustom] = useState<Record<string, string>>({});
  const [formValues, setFormValues] = useState<Record<string, unknown>>(() => {
    const initial: Record<string, unknown> = {};
    if (item.kind === "ask_ui") {
      for (const field of item.fields) {
        if (field.defaultValue !== undefined) initial[field.id] = field.defaultValue;
        else if (field.type === "boolean") initial[field.id] = false;
        else if (field.type === "multiselect") initial[field.id] = [];
        else initial[field.id] = "";
      }
    }
    return initial;
  });
  const [secretDraft, setSecretDraft] = useState("");

  const submitResolution = useCallback(
    async (payload: Omit<ResolveInteractionInput, "interactionId">) => {
      setSubmitting(true);
      setSubmitError(null);
      try {
        await window.sapbot.resolveInteraction({
          interactionId: item.id,
          ...payload,
        });
        onResolved(item.id);
      } catch (err) {
        setSubmitError(
          err instanceof Error
            ? err.message
            : t("Failed to submit response. Please try again.", "Gagal mengirim respons. Silakan coba lagi."),
        );
      } finally {
        setSubmitting(false);
      }
    },
    [item.id, onResolved, t],
  );

  if (item.kind === "permission") {
    const tierBadge =
      item.riskTier === "destructive"
        ? {
            label: "DESTRUCTIVE",
            className: "border border-rose-500/40 bg-rose-500/15 text-rose-300",
          }
        : item.riskTier === "write"
          ? {
              label: "WRITE",
              className: "border border-amber-500/40 bg-amber-500/15 text-amber-300",
            }
          : item.riskTier === "read"
            ? {
                label: "READ",
                className: "border border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
              }
            : null;
    return (
      <div className="k3-elevated rounded-2xl border-[#F93498]/40 p-4 text-xs shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[color:var(--k3-text-primary)]">
            <span className="sapbot-live-ring h-2 w-2 shrink-0 rounded-full bg-[#F93498]" />
            <span>{t("Approval Required", "Minta Persetujuan")}</span>
            {item.externalWriteTarget && (
              <span className="rounded-full border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300">
                {item.externalWriteTarget}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {item.capabilityConsent && (
              <span className="rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 font-mono text-[9.5px] font-bold text-indigo-300">
                CAPABILITY CONSENT
              </span>
            )}
            {tierBadge && (
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[9.5px] font-bold ${tierBadge.className}`}
              >
                {tierBadge.label}
              </span>
            )}
            <span className="rounded-full bg-[#14C16F]/15 px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#14C16F]">
              {item.toolName}
            </span>
          </div>
        </div>
        {item.actionSummary && (
          <p className="mt-2 leading-relaxed text-[var(--k3-text-secondary)]">{item.actionSummary}</p>
        )}
        {item.capabilityConsent && (
          <div className="k3-surface mt-2 space-y-1.5 rounded-xl border border-indigo-500/30 p-3 text-[11px] text-[var(--k3-text-primary)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-indigo-200">
                {item.capabilityConsent.subjectName} · {item.capabilityConsent.action}
              </span>
              <span className="k3-elevated rounded-md px-2 py-0.5 font-mono text-[10px] text-[var(--k3-text-secondary)]">
                {item.capabilityConsent.transport.toUpperCase()} · {item.capabilityConsent.toolCount}{" "}
                {t("tools", "alat")}
              </span>
            </div>
            <div className="truncate font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
              {item.capabilityConsent.target}
            </div>
            {item.capabilityConsent.envKeysRequested.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] text-[var(--k3-text-tertiary)]">
                  {t("Env keys:", "Variabel Env:")}
                </span>
                {item.capabilityConsent.envKeysRequested.map((k) => (
                  <span
                    key={k}
                    className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300"
                  >
                    {k}
                  </span>
                ))}
              </div>
            )}
            <div className="text-[11px] text-[var(--k3-text-secondary)]">
              {item.capabilityConsent.riskSummary}
            </div>
          </div>
        )}
        {item.details && (
          <pre className="k3-surface mt-2 max-h-28 overflow-auto rounded-xl p-2.5 font-mono text-[11px] text-[var(--k3-text-secondary)]">
            {item.details}
          </pre>
        )}
        {submitError && (
          <div
            role="alert"
            className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200"
          >
            {submitError}
          </div>
        )}
        <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitResolution({ approved: false, alwaysAllow: false })}
            className="k3-cta-secondary sapbot-press inline-flex items-center gap-1 rounded-full px-4 py-1.5 font-semibold disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
            {t("Deny", "Tolak")}
          </button>
          {item.allowAlways &&
            (() => {
              const cleaned = item.toolName.trim().replace(/^Run\s+/i, "");
              const mcpMatch = cleaned.match(/^(?:mcp_sapbot_mcp|mcp)__([a-z0-9_-]+?)__/i);
              const mcpAppLabel = mcpMatch?.[1]
                ? mcpMatch[1]
                    .split("_")
                    .filter(Boolean)
                    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                    .join(" ")
                : null;
              return (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitResolution({ approved: true, alwaysAllow: true })}
                  className="sapbot-press inline-flex items-center gap-1 rounded-full border border-[#14C16F]/40 bg-[#14C16F]/15 px-3.5 py-1.5 font-semibold text-[#14C16F] transition hover:bg-[#14C16F]/25 disabled:opacity-50"
                >
                  {mcpAppLabel
                    ? t(`Always Allow ${mcpAppLabel}`, `Selalu Izinkan ${mcpAppLabel}`)
                    : t("Always Allow", "Selalu Izinkan")}
                </button>
              );
            })()}
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitResolution({ approved: true, alwaysAllow: false })}
            className="sapbot-solid-accent sapbot-press inline-flex items-center gap-1 rounded-full bg-[#F93498] px-4 py-1.5 font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            {t("Approve", "Setujui")}
          </button>
        </div>
      </div>
    );
  }

  if (item.kind === "ask_user") {
    const handleAskUserSubmit = () => {
      if (submitting) return;
      const answers: Record<string, unknown> = {};
      for (const q of item.questions) {
        const picked = askUserAnswers[q.id] ?? [];
        const custom = askUserCustom[q.id]?.trim();
        const combined = custom ? [...picked, custom] : picked;
        answers[q.id] = q.multiSelect ? combined : custom || picked[0] || "";
      }
      void submitResolution({ approved: true, answers });
    };
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleAskUserSubmit();
        }}
        className="k3-pane rounded-2xl p-4 text-xs"
      >
        <div className="flex items-center gap-2 font-semibold text-[var(--k3-text-primary)]">
          <HelpCircle className="h-4 w-4 shrink-0" />
          <span>{item.title || t("Agent Needs Your Input", "Agen Membutuhkan Masukan Anda")}</span>
        </div>

        <div className="mt-3 space-y-3">
          {item.questions.map((q) => {
            const selected = askUserAnswers[q.id] ?? [];
            const toggleOpt = (optLabel: string) => {
              setAskUserAnswers((prev) => {
                const curr = prev[q.id] ?? [];
                if (q.multiSelect) {
                  return {
                    ...prev,
                    [q.id]: curr.includes(optLabel)
                      ? curr.filter((x) => x !== optLabel)
                      : [...curr, optLabel],
                  };
                }
                return { ...prev, [q.id]: [optLabel] };
              });
            };
            return (
              <div key={q.id} className="k3-surface rounded-xl p-3">
                {q.header && <div className="k3-eyebrow mb-0.5">{q.header}</div>}
                <div className="font-medium text-[var(--k3-text-primary)]">{q.question}</div>
                {q.options.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {q.options.map((opt) => {
                      const active = selected.includes(opt.label);
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => toggleOpt(opt.label)}
                          className={`rounded-lg border px-2.5 py-1 text-left transition ${
                            active
                              ? "sapbot-active-chip font-medium"
                              : "k3-elevated text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)]"
                          }`}
                        >
                          <div className="font-medium">{opt.label}</div>
                          {opt.description && (
                            <div className="text-[10px] text-[var(--k3-text-tertiary)]">
                              {opt.description}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
                {q.allowOther !== false && (
                  <input
                    type="text"
                    value={askUserCustom[q.id] ?? ""}
                    onChange={(e) => setAskUserCustom((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    aria-label={q.question}
                    placeholder={t("Or type custom response...", "Atau ketik jawaban khusus...")}
                    className="k3-input mt-2 w-full rounded-lg px-2.5 py-1.5"
                  />
                )}
              </div>
            );
          })}
        </div>

        {submitError && (
          <div
            role="alert"
            className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200"
          >
            {submitError}
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <button
            type="submit"
            disabled={submitting}
            className="sapbot-linear-cta rounded-xl px-3.5 py-1.5 font-semibold transition disabled:opacity-50"
          >
            {t("Submit Answers", "Kirim Jawaban")}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitResolution({ approved: false })}
            className="k3-cta-secondary rounded-xl px-3 py-1.5 disabled:opacity-50"
          >
            {t("Skip", "Lewati")}
          </button>
        </div>
      </form>
    );
  }

  if (item.kind === "ask_ui") {
    const handleAskUiSubmit = () => {
      if (submitting) return;
      for (const field of item.fields) {
        if (!field.required) continue;
        const val = formValues[field.id];
        const missing =
          field.type === "multiselect"
            ? !Array.isArray(val) || val.length === 0
            : field.type === "boolean"
              ? val !== true
              : !String(val ?? "").trim();
        if (missing) {
          setSubmitError(t(`"${field.label}" is required.`, `"${field.label}" wajib diisi.`));
          return;
        }
      }
      void submitResolution({ approved: true, answers: formValues });
    };
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleAskUiSubmit();
        }}
        className="rounded-2xl border border-violet-500/40 bg-violet-950/25 p-4 text-xs"
      >
        <div className="flex items-center gap-2 font-semibold text-violet-300">
          <SlidersHorizontal className="h-4 w-4 shrink-0" />
          <span>{item.title}</span>
        </div>
        {item.description && <p className="mt-1 text-[var(--k3-text-secondary)]">{item.description}</p>}

        <div className="mt-3 space-y-2.5">
          {item.fields.map((field) => {
            const controlId = `askui-${item.id}-${field.id}`;
            const hasSingleControl = field.type !== "multiselect" && field.type !== "boolean";
            return (
              <div key={field.id} className="space-y-1">
                {hasSingleControl ? (
                  <label htmlFor={controlId} className="block font-medium text-[var(--k3-text-primary)]">
                    {field.label}
                    {field.required && <span className="ml-1 text-rose-400">*</span>}
                  </label>
                ) : (
                  <div className="block font-medium text-[var(--k3-text-primary)]">
                    {field.label}
                    {field.required && <span className="ml-1 text-rose-400">*</span>}
                  </div>
                )}
                {field.type === "textarea" ? (
                  <textarea
                    id={controlId}
                    rows={3}
                    value={String(formValues[field.id] ?? "")}
                    onChange={(e) => setFormValues((p) => ({ ...p, [field.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (isSubmitShortcut(e)) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    placeholder={field.placeholder}
                    className="k3-input w-full rounded-lg px-2.5 py-1.5"
                  />
                ) : field.type === "select" ? (
                  <select
                    id={controlId}
                    value={String(formValues[field.id] ?? "")}
                    onChange={(e) => setFormValues((p) => ({ ...p, [field.id]: e.target.value }))}
                    className="k3-input w-full rounded-lg px-2.5 py-1.5"
                  >
                    <option value="">{t("Select...", "Pilih...")}</option>
                    {field.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : field.type === "multiselect" ? (
                  <div className="flex flex-wrap gap-1.5">
                    {field.options.map((opt) => {
                      const arr = Array.isArray(formValues[field.id])
                        ? (formValues[field.id] as string[])
                        : [];
                      const on = arr.includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setFormValues((p) => ({
                              ...p,
                              [field.id]: on ? arr.filter((x) => x !== opt) : [...arr, opt],
                            }))
                          }
                          className={`rounded-lg border px-2 py-1 ${
                            on ? "border-violet-400 bg-violet-500/25 text-violet-200" : "k3-cta-secondary"
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                ) : field.type === "boolean" ? (
                  <label className="inline-flex items-center gap-2 text-[var(--k3-text-secondary)]">
                    <input
                      id={controlId}
                      type="checkbox"
                      checked={Boolean(formValues[field.id])}
                      onChange={(e) => setFormValues((p) => ({ ...p, [field.id]: e.target.checked }))}
                      className="h-4 w-4 accent-violet-500"
                    />
                    <span>{field.placeholder || t("Enabled", "Aktif")}</span>
                  </label>
                ) : (
                  <input
                    id={controlId}
                    type={
                      field.type === "password"
                        ? "password"
                        : field.type === "number"
                          ? "number"
                          : field.type === "date"
                            ? "date"
                            : "text"
                    }
                    value={String(formValues[field.id] ?? "")}
                    onChange={(e) => setFormValues((p) => ({ ...p, [field.id]: e.target.value }))}
                    placeholder={field.placeholder}
                    className="k3-input w-full rounded-lg px-2.5 py-1.5"
                  />
                )}
              </div>
            );
          })}
        </div>

        {submitError && (
          <div
            role="alert"
            className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200"
          >
            {submitError}
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <button
            type="submit"
            disabled={submitting}
            className="rounded-xl bg-violet-500 px-3.5 py-1.5 font-semibold text-[#090A0C] hover:bg-violet-400 disabled:opacity-50"
          >
            {item.submitLabel || t("Submit Form", "Kirim Formulir")}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitResolution({ approved: false })}
            className="k3-cta-secondary rounded-xl px-3 py-1.5 disabled:opacity-50"
          >
            {t("Cancel", "Batal")}
          </button>
        </div>
      </form>
    );
  }

  if (item.kind === "request_api_key") {
    const typeLabelMap = {
      "api-key": t("API Key Requested", "Kunci API Diminta"),
      login: t("Login Credential Requested", "Kredensial Masuk Diminta"),
      card: t("Card / Payment Token Requested", "Detail Kartu / Pembayaran Diminta"),
      address: t("Address / Identity Info Requested", "Info Alamat / Identitas Diminta"),
    } as const;
    const typeHeader = typeLabelMap[item.secretType ?? "api-key"];
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (submitting || !secretDraft.trim()) return;
          void submitResolution({
            approved: true,
            secretValue: secretDraft.trim(),
          });
        }}
        className="k3-surface rounded-2xl border border-amber-500/40 p-4 text-xs"
      >
        <div className="flex items-center gap-2 font-semibold text-amber-300">
          <KeyRound className="h-4 w-4 shrink-0" />
          <span>{`${typeHeader}: ${item.keyName}`}</span>
          {item.envVar && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px]">{item.envVar}</span>
          )}
        </div>
        {item.description && <p className="mt-1 text-[var(--k3-text-secondary)]">{item.description}</p>}
        <input
          type={item.secretType === "address" ? "text" : "password"}
          value={secretDraft}
          onChange={(e) => setSecretDraft(e.target.value)}
          aria-label={t(`Enter secret for ${item.keyName}`, `Masukkan rahasia untuk ${item.keyName}`)}
          placeholder={t(`Enter secret for ${item.keyName}...`, `Masukkan rahasia untuk ${item.keyName}...`)}
          className="k3-input mt-2.5 w-full rounded-lg px-3 py-2 font-mono"
        />
        {submitError && (
          <div
            role="alert"
            className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200"
          >
            {submitError}
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <button
            type="submit"
            disabled={submitting || !secretDraft.trim()}
            className="rounded-xl bg-amber-400 px-3.5 py-1.5 font-semibold text-[#090A0C] hover:bg-amber-300 disabled:opacity-50"
          >
            {t("Save to Vault & Continue", "Simpan ke Brankas & Lanjutkan")}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitResolution({ approved: false })}
            className="k3-cta-secondary rounded-xl px-3 py-1.5 disabled:opacity-50"
          >
            {t("Deny", "Tolak")}
          </button>
        </div>
      </form>
    );
  }

  if (item.kind === "connect_service") {
    return (
      <ConnectServiceInteractionCard
        item={item}
        submitting={submitting}
        submitError={submitError}
        onResolve={submitResolution}
      />
    );
  }

  return (
    <div className="rounded-2xl border border-emerald-500/40 bg-emerald-950/25 p-4 text-xs">
      <div className="flex items-center gap-2 font-semibold text-emerald-300">
        <Check className="h-4 w-4 shrink-0" />
        <span>{item.title}</span>
      </div>
      {item.summary && (
        <p className="mt-1.5 whitespace-pre-wrap text-[var(--k3-text-primary)]">{item.summary}</p>
      )}
      {submitError && (
        <div
          role="alert"
          className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-2.5 py-1.5 text-rose-200"
        >
          {submitError}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void submitResolution({ approved: true })}
          className="rounded-xl bg-emerald-500 px-3.5 py-1.5 font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-50"
        >
          {item.confirmLabel}
        </button>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void submitResolution({ approved: false })}
          className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
        >
          {item.cancelLabel}
        </button>
      </div>
    </div>
  );
}
