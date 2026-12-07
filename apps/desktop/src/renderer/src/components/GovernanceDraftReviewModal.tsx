import type { Agent, AgentGovernanceDraft } from "@sapbot/contracts";
import { AlertTriangle, Check, Clock, Lock, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";

export interface GovernanceDraftReviewModalProps {
  draft: AgentGovernanceDraft | null;
  adminPinConfigured: boolean;
  onClose: () => void;
  onConfigureAdminPin?: () => void;
  onResolved: (result: { draft: AgentGovernanceDraft; agent: Agent | null }) => void;
}

export function GovernanceDraftReviewModal({
  draft,
  adminPinConfigured,
  onClose,
  onConfigureAdminPin,
  onResolved,
}: GovernanceDraftReviewModalProps) {
  const { t } = useI18n();
  const [adminPin, setAdminPin] = useState("");
  const [reason, setReason] = useState("");
  const [submittingDecision, setSubmittingDecision] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAdminPin("");
    setReason("");
    setError(null);
    setSubmittingDecision(null);
  }, [draft?.id]);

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
      panelClassName="sapbot-dialog-panel w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0d111a] shadow-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 px-5 py-4">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
            <ShieldCheck className="h-4.5 w-4.5" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              {t("Review Agent Governance Draft", "Tinjau Draf Tata Kelola Agen")}
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              {t("Target agent:", "Agen target:")}{" "}
              <span className="font-semibold text-slate-200">{draft.agentName}</span> ·{" "}
              {t("Proposed by:", "Diusulkan oleh:")}{" "}
              <span className="text-slate-300">{draft.proposedByAgentName}</span> ({draft.sourceTool})
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={Boolean(submittingDecision)}
          className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
          aria-label={t("Close", "Tutup")}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="max-h-[72vh] space-y-4 overflow-y-auto px-5 py-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
          <div className="flex items-center gap-2">
            <Lock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>
              {isPending
                ? t(
                    "Fail-closed: inactive until you approve & re-enter your Admin PIN. Single-use.",
                    "Fail-closed: belum aktif sampai Anda menyetujui & memasukkan Admin PIN. Sekali pakai.",
                  )
                : `${t("Status:", "Status:")} ${draft.status}${draft.statusReason ? ` — ${draft.statusReason}` : ""}`}
            </span>
          </div>
          <span className="flex items-center gap-1 text-[10px] text-amber-200/80">
            <Clock className="h-3 w-3" />
            {t("Expires", "Kedaluwarsa")}: {expiresLabel}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {t("Proposed Mandate Policy (Full Text)", "Usulan Kebijakan Mandat (Teks Penuh)")}
            </span>
            <span className="text-[10px] text-slate-500">
              {t("Created", "Dibuat")}: {createdLabel}
            </span>
          </div>
          <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-slate-950/90 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
            {draft.proposedMandatePolicy.trim()
              ? draft.proposedMandatePolicy
              : t("(empty / no mandate policy change)", "(kosong / tidak ada perubahan mandat)")}
          </pre>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              {t("System Prompt to Be Locked (Full Text)", "Teks System Prompt yang Akan Dikunci")}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium ${
                draft.proposedSystemPromptLocked
                  ? "border border-amber-500/40 bg-amber-500/15 text-amber-200"
                  : "border border-slate-700 bg-slate-800/70 text-slate-300"
              }`}
            >
              <Lock className="h-2.5 w-2.5" />
              {draft.proposedSystemPromptLocked
                ? t("Will LOCK systemPromptLocked = true", "Akan MENGUNCI systemPromptLocked = true")
                : t("Keep systemPromptLocked = false", "Biarkan systemPromptLocked = false")}
            </span>
          </div>
          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-slate-950/90 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
            {draft.proposedSystemPrompt.trim()
              ? draft.proposedSystemPrompt
              : t("(empty system prompt)", "(system prompt kosong)")}
          </pre>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="gov-draft-reason"
            className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase"
          >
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
            className="w-full rounded-xl border border-slate-700/80 bg-slate-950/80 px-3 py-2 text-xs text-slate-100 outline-none focus:border-amber-400 disabled:opacity-50"
          />
        </div>

        {!adminPinConfigured ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-rose-200">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <div>
                <div className="font-semibold">{t("Admin PIN Required", "Admin PIN Wajib Diatur")}</div>
                <div className="text-[11px] text-rose-200/85">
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
                className="rounded-lg bg-rose-500/20 px-3 py-1.5 text-[11px] font-semibold text-rose-100 transition hover:bg-rose-500/30"
              >
                {t("Open Settings", "Buka Pengaturan")}
              </button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-1.5">
            <label
              htmlFor="gov-draft-pin"
              className="block text-[10px] font-semibold tracking-wider text-slate-400 uppercase"
            >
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
              className="w-full rounded-xl border border-slate-700/80 bg-slate-950/90 px-3 py-2 text-xs text-slate-100 outline-none focus:border-amber-400 disabled:opacity-50"
            />
          </div>
        )}

        {error ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800/80 px-5 py-3">
        <button
          type="button"
          onClick={onClose}
          disabled={Boolean(submittingDecision)}
          className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
        >
          {t("Close", "Tutup")}
        </button>
        {isPending ? (
          <>
            <button
              type="button"
              disabled={!adminPinConfigured || Boolean(submittingDecision) || adminPin.trim().length < 4}
              onClick={() => void handleDecision("reject")}
              className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-45"
            >
              {submittingDecision === "reject"
                ? t("Rejecting...", "Menolak...")
                : t("Reject Draft", "Tolak Draf")}
            </button>
            <button
              type="button"
              disabled={!adminPinConfigured || Boolean(submittingDecision) || adminPin.trim().length < 4}
              onClick={() => void handleDecision("approve")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-45"
            >
              <Check className="h-3.5 w-3.5" />
              {submittingDecision === "approve"
                ? t("Approving...", "Menyetujui...")
                : t("Approve & Apply", "Setujui & Terapkan")}
            </button>
          </>
        ) : null}
      </div>
    </MotionDialog>
  );
}
