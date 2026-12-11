import { AlertTriangle, Flame, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n.js";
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
 * Mandatory 4-risk confirmation dialog before enabling per-agent or Global Turbo Mode.
 * Explicitly highlights hard safety boundaries that remain fail-closed even in Turbo Mode.
 */
export function TurboWarningModal({ open, scope, targetName, onConfirm, onCancel }: TurboWarningModalProps) {
  const { t } = useI18n();
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    if (open) {
      setAcknowledged(false);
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
        <div className="space-y-4 text-xs">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-amber-500/40 bg-amber-500/15 text-amber-300">
                <Flame className="h-4.5 w-4.5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[var(--k3-text-primary)]">
                  {scope === "global"
                    ? t("Enable Global Turbo Mode?", "Aktifkan Mode Turbo Global?")
                    : t(
                        `Enable Turbo Mode for ${targetName || "Agent"}?`,
                        `Aktifkan Mode Turbo untuk ${targetName || "Agen"}?`,
                      )}
                </h2>
                <p className="text-[11px] text-amber-300/90">
                  {scope === "global"
                    ? t(
                        "Applies to all Owner turns across agents on this host without altering saved agent settings.",
                        "Berlaku untuk semua giliran Owner di seluruh agen pada host ini tanpa menimpa pengaturan agen.",
                      )
                    : t(
                        "High-autonomy execution mode without routine approval popups.",
                        "Mode otonomi penuh tanpa popup konfirmasi tindakan berisiko.",
                      )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label={t("Close Turbo warning", "Tutup peringatan Mode Turbo")}
              className="rounded-[8px] p-1 text-[var(--k3-text-secondary)] hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5 text-[11.5px] leading-relaxed text-[var(--k3-text-primary)]">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {t("Understand these 4 risks before enabling:", "Pahami 4 risiko berikut sebelum aktifkan:")}
              </span>
            </div>
            <ol className="list-decimal space-y-1.5 pl-4 text-[var(--k3-text-secondary)]">
              <li>
                <strong className="text-[var(--k3-text-primary)]">
                  {t("No confirmation prompts:", "Tanpa konfirmasi ulang:")}
                </strong>{" "}
                {t(
                  "Dangerous shell commands and external writes (Gmail send, LinkedIn posts, Calendar edits, destructive MCP tools) run automatically — including in background Routines & Workflows.",
                  "Perintah shell berisiko dan aksi luar (kirim Email, posting LinkedIn, ubah Kalender, tool MCP destruktif) berjalan langsung tanpa popup izin — termasuk di Rutinitas & Workflow.",
                )}
              </li>
              <li>
                <strong className="text-[var(--k3-text-primary)]">
                  {t("External side effects cannot be undone:", "Aksi luar tidak bisa di-Undo:")}
                </strong>{" "}
                {t(
                  "Local file edits can be rolled back via Checkpoints, but sent emails, external API calls, or system changes outside workspaces cannot.",
                  "Edit file lokal bisa dikembalikan lewat Checkpoints, tetapi email terkirim, API luar, atau perubahan sistem di luar workspace tidak dapat dibatalkan.",
                )}
              </li>
              <li>
                <strong className="text-[var(--k3-text-primary)]">
                  {t("Higher prompt-injection exposure:", "Risiko prompt injection lebih tinggi:")}
                </strong>{" "}
                {t(
                  "Malicious instructions hidden in emails, webpages, or external files read by the agent could trigger immediate actions without a human pause.",
                  "Instruksi tersembunyi pada web, dokumen, atau email yang dibaca agen bisa memicu eksekusi langsung tanpa jeda persetujuan.",
                )}
              </li>
              <li>
                <strong className="text-[var(--k3-text-primary)]">
                  {t("Recommended safeguards:", "Pengaman yang disarankan:")}
                </strong>{" "}
                {t(
                  "Set a Monthly Budget Cap, prefer Docker Sandbox for risky tasks, and use the red ESTOP button anytime to halt all agents immediately.",
                  "Pasang Budget Cap bulanan, pakai Docker Sandbox untuk tugas berisiko, dan klik tombol merah ESTOP kapan saja untuk menghentikan semua agen seketika.",
                )}
              </li>
            </ol>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-3 py-2.5 text-[11px] text-emerald-200/90">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              <strong>{t("Hard blocks still stay locked:", "Larangan mutlak tetap terkunci:")}</strong>{" "}
              {t(
                "sapbot.db, .vault-key, /etc/sudoers, rm -rf /, excludedFolders, Governance Drafts, external channel guest boundaries, Budget Cap, and ESTOP remain enforced.",
                "sapbot.db, .vault-key, /etc/sudoers, rm -rf /, excludedFolders, Draf Tata Kelola, batas tamu kanal luar, Budget Cap, dan ESTOP tetap diblokir mutlak.",
              )}
            </span>
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-3 py-2 text-[11.5px] text-[var(--k3-text-primary)]">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              className="rounded border-[var(--k3-border-strong)] bg-[var(--k3-bg-pane)] accent-amber-500"
            />
            <span>
              {t(
                "I understand the risks and want to enable Turbo Mode.",
                "Saya memahami risikonya dan ingin mengaktifkan Mode Turbo.",
              )}
            </span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={onCancel} className="k3-cta-secondary px-3.5 py-1.5 text-xs">
              {t("Cancel", "Batal")}
            </button>
            <button
              type="button"
              disabled={!acknowledged}
              onClick={onConfirm}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-semibold text-[#090A0C] transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-45"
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
