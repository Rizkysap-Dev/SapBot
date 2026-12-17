import type { Agent, AgentGovernanceDraft } from "@sapbot/contracts";
import { AlertTriangle, Check, Clock, GitCompare, Lock, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n.js";
import { BiometricAdminPinControl } from "./BiometricAdminPinControl.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";

function computeLineDiff(
  beforeText: string,
  afterText: string,
): Array<{ kind: "same" | "add" | "del"; line: string }> {
  const beforeLines = beforeText ? beforeText.split("\n") : [];
  const afterLines = afterText ? afterText.split("\n") : [];
  const beforeSet = new Set(beforeLines);
  const afterSet = new Set(afterLines);
  const out: Array<{ kind: "same" | "add" | "del"; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < beforeLines.length || j < afterLines.length) {
    const b = beforeLines[i];
    const a = afterLines[j];
    if (b !== undefined && a !== undefined && b === a) {
      out.push({ kind: "same", line: a });
      i += 1;
      j += 1;
    } else if (b !== undefined && !afterSet.has(b)) {
      out.push({ kind: "del", line: b });
      i += 1;
    } else if (a !== undefined && !beforeSet.has(a)) {
      out.push({ kind: "add", line: a });
      j += 1;
    } else if (b !== undefined) {
      out.push({ kind: "del", line: b });
      i += 1;
    } else if (a !== undefined) {
      out.push({ kind: "add", line: a });
      j += 1;
    }
  }
  return out;
}

export interface GovernanceDraftReviewModalProps {
  draft: AgentGovernanceDraft | null;
  adminPinConfigured: boolean;
  targetId?: string;
  onClose: () => void;
  onConfigureAdminPin?: () => void;
  onResolved: (result: { draft: AgentGovernanceDraft; agent: Agent | null }) => void;
}

export function GovernanceDraftReviewModal({
  draft,
  adminPinConfigured,
  targetId,
  onClose,
  onConfigureAdminPin,
  onResolved,
}: GovernanceDraftReviewModalProps) {
  const { t } = useI18n();
  const [adminPin, setAdminPin] = useState("");
  const [reason, setReason] = useState("");
  const [submittingDecision, setSubmittingDecision] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [currentAgent, setCurrentAgent] = useState<Agent | null>(null);
  const [showDiff, setShowDiff] = useState(true);

  useEffect(() => {
    setAdminPin("");
    setReason("");
    setError(null);
    setSubmittingDecision(null);
    setCurrentAgent(null);
    if (!draft?.agentId) return;
    let active = true;
    void window.sapbot
      .listAgents()
      .then((list) => {
        if (!active) return;
        setCurrentAgent(list.find((a) => a.id === draft.agentId) ?? null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [draft?.id, draft?.agentId]);

  const mandateDiff = useMemo(
    () =>
      draft ? computeLineDiff(currentAgent?.mandatePolicy ?? "", draft.proposedMandatePolicy ?? "") : [],
    [currentAgent?.mandatePolicy, draft],
  );
  const promptDiff = useMemo(
    () => (draft ? computeLineDiff(currentAgent?.systemPrompt ?? "", draft.proposedSystemPrompt ?? "") : []),
    [currentAgent?.systemPrompt, draft],
  );

  if (!draft) {
    return null;
  }

  const isPending = draft.status === "pending";
  const expiresLabel = new Date(draft.expiresAt).toLocaleString();
  const createdLabel = new Date(draft.createdAt).toLocaleString();

  const handleDecision = async (decision: "approve" | "reject") => {
    if (submittingDecision || !isPending) return;
    if (!adminPinConfigured) {
      setError(
        t(
          "Configure an Owner Admin PIN in Settings first before resolving governance drafts.",
          "Atur Admin PIN Owner di Pengaturan terlebih dahulu sebelum memproses draf tata kelola.",
        ),
      );
      return;
    }
    if (adminPin.trim().length < 4) {
      setError(
        t(
          "Enter your Admin PIN (4-32 characters) to authorize this decision.",
          "Masukkan Admin PIN Anda (4-32 karakter) untuk mengotorisasi keputusan ini.",
        ),
      );
      return;
    }

    setSubmittingDecision(decision);
    setError(null);
    try {
      const result = await window.sapbot.resolveGovernanceDraft({
        draftId: draft.id,
        decision,
        adminPin: adminPin.trim(),
        reason: reason.trim() || undefined,
      });
      setAdminPin("");
      onResolved(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingDecision(null);
    }
  };

  return (
    <MotionDialog
      open={Boolean(draft)}
      onClose={submittingDecision ? () => {} : onClose}
      zIndexClassName="z-[92]"
      ariaLabel={t("Review Agent Governance Draft", "Tinjau Draf Tata Kelola Agen")}
      panelClassName="k3-pane flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-[var(--k3-border-subtle)] px-5 py-4">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-[#FF9829]/30 bg-[#FF9829]/15 text-[#FF9829]">
            <ShieldCheck className="h-4.5 w-4.5" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
              {t("Review Agent Governance Draft", "Tinjau Draf Tata Kelola Agen")}
            </h3>
            <p className="mt-0.5 text-xs text-[var(--k3-text-secondary)]">
              {t("Target agent:", "Agen target:")}{" "}
              <span className="font-semibold text-[var(--k3-text-primary)]">{draft.agentName}</span> ·{" "}
              {t("Proposed by:", "Diusulkan oleh:")}{" "}
              <span className="text-[var(--k3-text-primary)]">{draft.proposedByAgentName}</span> (
              {draft.sourceTool})
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={Boolean(submittingDecision)}
          className="rounded-[8px] p-1 text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)] disabled:opacity-50"
          aria-label={t("Close", "Tutup")}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!isPending || !adminPinConfigured || submittingDecision || adminPin.trim().length < 4) {
            return;
          }
          void handleDecision("approve");
        }}
      >
        <div className="max-h-[72vh] space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#FF9829]/35 bg-[#FF9829]/10 px-3 py-2 text-[11px] text-[#FF9829]">
            <div className="flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                {isPending
                  ? t(
                      "Fail-closed: inactive until you approve & re-enter your Admin PIN. Single-use.",
                      "Fail-closed: belum aktif sampai Anda menyetujui & memasukkan Admin PIN. Sekali pakai.",
                    )
                  : `${t("Status:", "Status:")} ${draft.status}${draft.statusReason ? ` — ${draft.statusReason}` : ""}`}
              </span>
            </div>
            <span className="flex items-center gap-1 font-mono text-[10px] opacity-85">
              <Clock className="h-3 w-3" />
              {t("Expires", "Kedaluwarsa")}: {expiresLabel}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
              {t("Created", "Dibuat")}: {createdLabel}
            </span>
            {currentAgent ? (
              <button
                type="button"
                onClick={() => setShowDiff((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  showDiff ? "sapbot-active-chip" : "k3-cta-secondary"
                }`}
              >
                <GitCompare className="h-3 w-3" />
                <span>
                  {showDiff
                    ? t("Showing Diff vs Current", "Tampilan Diff vs Saat Ini")
                    : t("Show Diff vs Current", "Tampilkan Diff")}
                </span>
              </button>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="k3-eyebrow">
                {t("Proposed Mandate Policy (Full Text)", "Usulan Kebijakan Mandat (Teks Penuh)")}
              </span>
            </div>
            {showDiff && currentAgent ? (
              <div className="k3-surface max-h-48 overflow-y-auto p-3 font-mono text-[11px] leading-relaxed">
                {mandateDiff.length === 0 ? (
                  <span className="text-[var(--k3-text-tertiary)]">
                    {t("(empty / no mandate policy change)", "(kosong / tidak ada perubahan mandat)")}
                  </span>
                ) : (
                  mandateDiff.map((row, idx) => (
                    <div
                      key={`md-${idx}`}
                      className={`whitespace-pre-wrap break-words px-1.5 ${
                        row.kind === "add"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : row.kind === "del"
                            ? "bg-rose-500/15 text-rose-300 line-through opacity-85"
                            : "text-[var(--k3-text-secondary)]"
                      }`}
                    >
                      {row.kind === "add" ? "+ " : row.kind === "del" ? "- " : "  "}
                      {row.line}
                    </div>
                  ))
                )}
              </div>
            ) : (
              <pre className="k3-surface max-h-48 overflow-y-auto whitespace-pre-wrap break-words p-3 font-mono text-[11px] leading-relaxed text-[var(--k3-text-primary)]">
                {draft.proposedMandatePolicy.trim()
                  ? draft.proposedMandatePolicy
                  : t("(empty / no mandate policy change)", "(kosong / tidak ada perubahan mandat)")}
              </pre>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="k3-eyebrow">
                {t("System Prompt to Be Locked (Full Text)", "Teks System Prompt yang Akan Dikunci")}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-[7px] px-2 py-0.5 text-[10px] font-medium ${
                  draft.proposedSystemPromptLocked
                    ? "border border-[#FF9829]/40 bg-[#FF9829]/15 text-[#FF9829]"
                    : "border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] text-[var(--k3-text-secondary)]"
                }`}
              >
                <Lock className="h-2.5 w-2.5" />
                {draft.proposedSystemPromptLocked
                  ? t("Will lock system prompt", "Akan mengunci system prompt")
                  : t("Leave system prompt unlocked", "Biarkan system prompt tidak terkunci")}
              </span>
            </div>
            {showDiff && currentAgent ? (
              <div className="k3-surface max-h-56 overflow-y-auto p-3 font-mono text-[11px] leading-relaxed">
                {promptDiff.length === 0 ? (
                  <span className="text-[var(--k3-text-tertiary)]">
                    {t("(empty system prompt)", "(system prompt kosong)")}
                  </span>
                ) : (
                  promptDiff.map((row, idx) => (
                    <div
                      key={`pd-${idx}`}
                      className={`whitespace-pre-wrap break-words px-1.5 ${
                        row.kind === "add"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : row.kind === "del"
                            ? "bg-rose-500/15 text-rose-300 line-through opacity-85"
                            : "text-[var(--k3-text-secondary)]"
                      }`}
                    >
                      {row.kind === "add" ? "+ " : row.kind === "del" ? "- " : "  "}
                      {row.line}
                    </div>
                  ))
                )}
              </div>
            ) : (
              <pre className="k3-surface max-h-56 overflow-y-auto whitespace-pre-wrap break-words p-3 font-mono text-[11px] leading-relaxed text-[var(--k3-text-primary)]">
                {draft.proposedSystemPrompt.trim()
                  ? draft.proposedSystemPrompt
                  : t("(empty system prompt)", "(system prompt kosong)")}
              </pre>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="gov-draft-reason" className="k3-eyebrow block">
              {t("Audit Note / Reason (Optional)", "Catatan Audit / Alasan (Opsional)")}
            </label>
            <input
              id="gov-draft-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              disabled={!isPending || Boolean(submittingDecision)}
              placeholder={t(
                "e.g., Reviewed prompt and approved for production",
                "Mis. Sudah ditinjau dan disetujui",
              )}
              className="k3-input w-full px-3 py-2 text-xs disabled:opacity-50"
            />
          </div>

          {!adminPinConfigured ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2.5 text-[#E5484D]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-semibold">{t("Admin PIN Required", "Admin PIN Wajib Diatur")}</div>
                  <div className="text-[11px] opacity-90">
                    {t(
                      "Set your Owner Admin PIN in Settings before approving or rejecting governance drafts.",
                      "Atur Admin PIN Owner di Pengaturan sebelum menyetujui atau menolak draf tata kelola.",
                    )}
                  </div>
                </div>
              </div>
              {onConfigureAdminPin ? (
                <button
                  type="button"
                  onClick={onConfigureAdminPin}
                  className="k3-cta-danger px-3 py-1.5 text-[11px]"
                >
                  {t("Open Settings", "Buka Pengaturan")}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              <BiometricAdminPinControl
                targetId={targetId}
                reason={t(
                  "unlock Owner Admin PIN to review governance draft",
                  "buka Admin PIN untuk meninjau draf",
                )}
                triggerKey={draft.id}
                disabled={Boolean(submittingDecision)}
                onUnlocked={(unlockedPin) => {
                  setAdminPin(unlockedPin);
                  setError(null);
                }}
              />
              <label htmlFor="gov-draft-pin" className="k3-eyebrow block">
                {t("Re-enter Owner Admin PIN to Confirm", "Masukkan Ulang Admin PIN Owner untuk Konfirmasi")}
              </label>
              <PasswordInput
                id="gov-draft-pin"
                value={adminPin}
                onChange={(e) => setAdminPin(e.target.value)}
                placeholder={t("Enter Admin PIN (4-32 characters)", "Masukkan Admin PIN (4-32 karakter)")}
                minLength={4}
                maxLength={32}
                autoFocus
                autoComplete="off"
                disabled={!isPending || Boolean(submittingDecision)}
                className="k3-input w-full px-3 py-2 text-xs disabled:opacity-50"
              />
            </div>
          )}

          {error ? (
            <div className="rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2 text-xs text-[#E5484D]">
              {error}
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--k3-border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(submittingDecision)}
            className="k3-cta-secondary px-3.5 py-2 text-xs disabled:opacity-50"
          >
            {t("Close", "Tutup")}
          </button>
          {isPending ? (
            <>
              <button
                type="button"
                disabled={!adminPinConfigured || Boolean(submittingDecision) || adminPin.trim().length < 4}
                onClick={() => void handleDecision("reject")}
                className="k3-cta-danger px-3.5 py-2 text-xs disabled:opacity-45"
              >
                {submittingDecision === "reject"
                  ? t("Rejecting...", "Menolak...")
                  : t("Reject Draft", "Tolak Draf")}
              </button>
              <button
                type="submit"
                disabled={!adminPinConfigured || Boolean(submittingDecision) || adminPin.trim().length < 4}
                className="k3-cta-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5" />
                {submittingDecision === "approve"
                  ? t("Approving...", "Menyetujui...")
                  : t("Approve & Apply", "Setujui & Terapkan")}
              </button>
            </>
          ) : null}
        </div>
      </form>
    </MotionDialog>
  );
}
