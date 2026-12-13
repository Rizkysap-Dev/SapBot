import { AlertTriangle, ChevronDown, Flame, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n.js";
import { K3Checkbox } from "./K3Primitives.js";
import { MotionDialog } from "./MotionPrimitives.js";

export interface TurboWarningModalProps {
  open: boolean;
  /** "agent" when enabling Turbo for one agent, "global" for Host/Global Turbo override. */
  scope: "agent" | "global";
  /** Agent name when scope === "agent". */
  targetName?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmation dialog before enabling per-agent or Global Turbo Mode.
 * Summarizes risks & immutable safety boundaries cleanly with expandable technical details.
 */
export function TurboWarningModal({ open, scope, targetName, onConfirm, onCancel }: TurboWarningModalProps) {
  const { t } = useI18n();
  const [acknowledged, setAcknowledged] = useState(false);
  const [showTechDetails, setShowTechDetails] = useState(false);

  useEffect(() => {
    if (open) {
      setAcknowledged(false);
      setShowTechDetails(false);
    }
  }, [open]);

  return (
    <MotionDialog
      open={open}
      onClose={onCancel}
      zIndexClassName="z-[110]"
      ariaLabel={t("Enable Turbo Mode Warning", "Peringatan Aktivasi Mode Turbo")}
      panelClassName="k3-pane w-full max-w-lg p-5 shadow-2xl border border-amber-500/40"
    >
      {open ? (
        <div className="space-y-3.5 text-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-amber-500/40 bg-amber-500/15 text-[var(--k3-status-warn)]">
                <Flame className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-[var(--k3-text-primary)]">
                  {scope === "global"
                    ? t("Enable Global Turbo Mode?", "Aktifkan Mode Turbo Global?")
                    : t(
                        `Enable Turbo Mode for ${targetName || "Agent"}?`,
                        `Aktifkan Mode Turbo untuk ${targetName || "Agen"}?`,
                      )}
                </h2>
                <p className="text-[11px] text-[var(--k3-status-warn)]">
                  {scope === "global"
                    ? t(
                        "Applies to all Owner turns across agents on this host.",
                        "Berlaku untuk seluruh giliran Owner di semua agen pada host ini.",
                      )
                    : t(
                        "High-autonomy execution without routine confirmation popups.",
                        "Otonomi penuh tanpa popup konfirmasi tindakan berisiko.",
                      )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label={t("Close Turbo warning", "Tutup peringatan Mode Turbo")}
              className="shrink-0 rounded-[8px] p-1 text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="k3-surface space-y-2 rounded-xl p-3.5 text-[11.5px] leading-relaxed">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--k3-status-warn)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{t("Key risks & what happens immediately:", "Ringkasan risiko & perilaku:")}</span>
            </div>
            <ul className="list-disc space-y-1 pl-4 text-[var(--k3-text-secondary)]">
              <li>
                <strong className="text-[var(--k3-text-primary)]">
                  {t("Auto-executes actions:", "Eksekusi otomatis:")}
                </strong>{" "}
                {t(
                  "Shell commands and external actions (email, social posts, APIs) run without popups.",
                  "Perintah shell & aksi luar (email, posting, API) berjalan langsung tanpa popup.",
                )}
              </li>
              <li>
                <strong className="text-[var(--k3-text-primary)]">
                  {t("External edits are irreversible:", "Aksi luar tidak bisa di-Undo:")}
                </strong>{" "}
                {t(
                  "Checkpoints revert workspace files, but sent emails or remote changes remain.",
                  "Checkpoints mengembalikan file kerja, tetapi email atau aksi luar tetap terkirim.",
                )}
              </li>
              <li>
                <strong className="text-[var(--k3-text-primary)]">
                  {t("Safeguards recommended:", "Pengaman disarankan:")}
                </strong>{" "}
                {t(
                  "Set a Monthly Budget Cap and use the top-right ESTOP pill anytime.",
                  "Pasang batas anggaran bulanan dan gunakan tombol ESTOP kapan saja.",
                )}
              </li>
            </ul>
          </div>

          <div className="k3-surface rounded-xl px-3.5 py-2.5 text-[11px]">
            <div className="flex items-start gap-2 text-[var(--k3-status-safe)]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-semibold">
                  {t("Hard blocks remain locked:", "Tetap dilindungi mutlak:")}
                </div>
                <p className="text-[var(--k3-text-secondary)]">
                  {t(
                    "Core database, secrets vault, OS system files, excluded folders, governance rules, budget caps, and ESTOP stay enforced.",
                    "Database inti, brankas rahasia, file sistem OS, folder dikecualikan, tata kelola, batas anggaran, & ESTOP tetap terkunci.",
                  )}
                </p>
                <button
                  type="button"
                  aria-expanded={showTechDetails}
                  onClick={() => setShowTechDetails((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--k3-text-tertiary)] hover:text-[var(--k3-text-primary)]"
                >
                  <span>{t("Technical boundaries", "Detail aturan teknis")}</span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform ${showTechDetails ? "rotate-180" : ""}`}
                  />
                </button>
                {showTechDetails && (
                  <p className="rounded-lg bg-[var(--k3-bg-sidebar)] px-2.5 py-1.5 font-mono text-[10px] text-[var(--k3-text-secondary)]">
                    sapbot.db · .vault-key · /etc/sudoers · rm -rf / · excludedFolders · Governance Drafts ·
                    Guest Channel Boundaries
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="k3-surface rounded-lg px-3 py-2">
            <K3Checkbox
              checked={acknowledged}
              onChange={setAcknowledged}
              label={t(
                "I understand the risks and want to enable Turbo Mode.",
                "Saya memahami risikonya dan ingin mengaktifkan Mode Turbo.",
              )}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={onCancel} className="k3-cta-secondary px-3.5 py-1.5 text-xs">
              {t("Cancel", "Batal")}
            </button>
            <button
              type="button"
              disabled={!acknowledged}
              onClick={onConfirm}
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C] transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Flame className="h-3.5 w-3.5" />
              <span>{t("Enable Turbo Mode", "Aktifkan Mode Turbo")}</span>
            </button>
          </div>
        </div>
      ) : null}
    </MotionDialog>
  );
}
