import type { HostBridgeInfo, InitOwnerAccountInput } from "@sapbot/contracts";
import { Check, Copy, Lock, Pause, Play, RefreshCw, ShieldCheck, Smartphone, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";
import { VpsConnectQrBox } from "./VpsConnectQrBox.js";
import { VpsOwnerSetupCard } from "./VpsOwnerSetupCard.js";

interface PairPhoneModalProps {
  open: boolean;
  bridgeInfo: HostBridgeInfo | null;
  onClose: () => void;
  onRotateToken: (adminPin?: string) => Promise<void>;
  onTogglePaused?: (paused: boolean, adminPin?: string) => Promise<void>;
  onInitOwnerAccount?: (input: InitOwnerAccountInput, adminPin?: string) => Promise<void>;
  onOpenSecuritySettings?: () => void;
}

export function PairPhoneModal({
  open,
  bridgeInfo,
  onClose,
  onRotateToken,
  onTogglePaused,
  onInitOwnerAccount,
  onOpenSecuritySettings,
}: PairPhoneModalProps) {
  const { t } = useI18n();
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [adminPinInput, setAdminPinInput] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const isRemoteVps =
    bridgeInfo?.mode === "vps" || Boolean(bridgeInfo && !bridgeInfo.token && !bridgeInfo.pairingUrl);
  const primaryUrl = bridgeInfo
    ? (bridgeInfo.connectUrl ??
      bridgeInfo.publicUrl ??
      bridgeInfo.lanUrls[0] ??
      `http://127.0.0.1:${bridgeInfo.port}`)
    : "";

  const copyText = async (label: string, value: string) => {
    setActionError(null);
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedField(null), 1600);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : t("Failed to copy to clipboard.", "Gagal menyalin ke papan klip."),
      );
    }
  };

  const handleRotate = async () => {
    setRotating(true);
    setActionError(null);
    try {
      await onRotateToken(adminPinInput.trim() || undefined);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : t("Failed to rotate pairing token.", "Gagal memutar ulang token."),
      );
    } finally {
      setRotating(false);
    }
  };

  const handleTogglePause = async () => {
    if (!onTogglePaused || !bridgeInfo) return;
    setTogglingPause(true);
    setActionError(null);
    try {
      await onTogglePaused(!bridgeInfo.paused, adminPinInput.trim() || undefined);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : t("Failed to toggle mobile bridge pause state.", "Gagal mengubah status jeda bridge seluler."),
      );
    } finally {
      setTogglingPause(false);
    }
  };

  return (
    <MotionDialog
      open={Boolean(open && bridgeInfo)}
      onClose={onClose}
      panelClassName="w-full max-w-lg"
      ariaLabel={
        isRemoteVps
          ? t("VPS Mobile Connection", "Koneksi Seluler VPS")
          : t("Pair Mobile Device", "Tautkan Ponsel Anda")
      }
    >
      {bridgeInfo ? (
        <div className="k3-pane flex max-h-[88vh] w-full flex-col overflow-hidden shadow-2xl">
          <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-5 py-4">
            <div className="flex items-center gap-2.5">
              <span className="k3-surface inline-flex h-8 w-8 items-center justify-center text-[var(--k3-text-primary)]">
                <Smartphone className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[var(--k3-text-primary)]">
                  {isRemoteVps
                    ? t("Connect Phone to This VPS", "Hubungkan Ponsel ke VPS Ini")
                    : t("Pair Mobile Device", "Tautkan Ponsel Anda")}
                </h2>
                <p className="text-xs text-[var(--k3-text-secondary)]">
                  {isRemoteVps
                    ? t(
                        "Scan the QR code below or enter the VPS URL on iPhone / Android, then sign in as Owner.",
                        "Pindai kode QR di bawah atau ketik URL VPS di iPhone / Android, lalu masuk dengan akun Pemilik.",
                      )
                    : t(
                        "Direct peer link via Wi-Fi LAN or Tailscale — zero cloud relay.",
                        "Koneksi langsung lewat Wi-Fi LAN atau Tailscale — tanpa relay awan.",
                      )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("Close pairing modal", "Tutup jendela penautan")}
              className="rounded-[8px] p-1.5 text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            {actionError ? (
              <div className="rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3.5 py-2 text-xs text-[#E5484D]">
                {actionError}
              </div>
            ) : null}
            {bridgeInfo.paused ? (
              <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[#FF9829]/40 bg-[#FF9829]/10 px-3.5 py-2.5 text-xs text-[#FF9829]">
                <span>
                  {t(
                    "Mobile bridge is currently PAUSED. Paired phones cannot connect.",
                    "Bridge seluler sedang DIJEDA. Ponsel tertaut tidak dapat terhubung.",
                  )}
                </span>
                {onTogglePaused ? (
                  <button
                    type="button"
                    onClick={() => void handleTogglePause()}
                    disabled={togglingPause}
                    className="k3-cta-primary inline-flex shrink-0 items-center gap-1 px-2.5 py-1 text-[11px]"
                  >
                    <Play className="h-3 w-3" /> {t("Resume", "Lanjutkan")}
                  </button>
                ) : null}
              </div>
            ) : null}

            {isRemoteVps ? (
              <VpsConnectQrBox
                serverUrl={primaryUrl}
                preRenderedUrl={bridgeInfo.connectUrl}
                preRenderedQrDataUrl={bridgeInfo.connectQrDataUrl}
                sizeClassName="h-44 w-44"
              />
            ) : bridgeInfo.qrDataUrl ? (
              <div className="flex flex-col items-center rounded-[10px] border border-[var(--k3-border-subtle)] bg-white p-4">
                <img
                  src={bridgeInfo.qrDataUrl}
                  alt={t("SapBot mobile pairing QR code", "Kode QR penautan seluler SapBot")}
                  className="h-52 w-52"
                />
              </div>
            ) : null}

            <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden text-xs">
              <div className="flex items-center justify-between px-3 py-2.5">
                <div className="min-w-0 pr-2">
                  <div className="k3-eyebrow">
                    {isRemoteVps
                      ? t("VPS Server URL", "URL Server VPS")
                      : t("Primary Host URL", "URL Host Utama")}{" "}
                    ({bridgeInfo.hostName})
                  </div>
                  <div className="truncate font-mono text-[var(--k3-text-primary)]">{primaryUrl}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void copyText("url", primaryUrl)}
                  className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                >
                  {copiedField === "url" ? (
                    <>
                      <Check className="h-3 w-3 text-[#2CE58B]" /> {t("Copied", "Disalin")}
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" /> {t("Copy", "Salin")}
                    </>
                  )}
                </button>
              </div>

              {isRemoteVps ? (
                <div className="space-y-2 px-3 py-2.5 text-[11px] text-[var(--k3-text-secondary)]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium text-[var(--k3-text-primary)]">
                      {t(
                        "How to connect your phone (iPhone / Android) to this VPS:",
                        "Cara menghubungkan ponsel (iPhone / Android) ke VPS ini:",
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRotate()}
                      disabled={rotating}
                      title={t(
                        "Revoke current pairing token and reconnect active sessions",
                        "Cabut token pairing saat ini dan sambungkan ulang sesi aktif",
                      )}
                      className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px] text-[#FF9829]"
                    >
                      <RefreshCw className={`h-3 w-3 ${rotating ? "animate-spin" : ""}`} />
                      {t("Rotate Token", "Putar Token")}
                    </button>
                  </div>
                  <p className="text-[var(--k3-text-secondary)]">
                    {t(
                      "Open SapBot on iPhone / Android → choose Login tab → scan the QR code above (or enter the VPS Server URL manually) and sign in with your Owner username & password. The QR code never contains passwords or tokens.",
                      "Buka SapBot di iPhone / Android → pilih tab Login → pindai QR di atas (atau ketik URL Server VPS secara manual) lalu masuk dengan username & password Pemilik. QR tidak pernah berisi password atau token akses.",
                    )}
                  </p>
                  {bridgeInfo.adminPinConfigured ? (
                    <PasswordInput
                      value={adminPinInput}
                      onChange={(e) => setAdminPinInput(e.target.value)}
                      placeholder={t(
                        "Admin PIN (optional if saved in VPS profile)",
                        "PIN Admin (opsional jika tersimpan di profil VPS)",
                      )}
                      className="k3-input w-full px-2.5 py-1.5 text-[11px]"
                    />
                  ) : null}
                  {bridgeInfo.authConfigured === false && onInitOwnerAccount ? (
                    <VpsOwnerSetupCard
                      compact
                      adminPinConfigured={bridgeInfo.adminPinConfigured}
                      externalAdminPin={adminPinInput}
                      onInitOwnerAccount={onInitOwnerAccount}
                    />
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center justify-between px-3 py-2.5">
                  <div className="min-w-0 pr-2">
                    <div className="k3-eyebrow">{t("Bearer Token", "Token Bearer")}</div>
                    <div className="truncate font-mono text-[var(--k3-text-secondary)]">
                      {bridgeInfo.token}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void copyText("token", bridgeInfo.token)}
                      className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px]"
                    >
                      {copiedField === "token" ? (
                        <>
                          <Check className="h-3 w-3 text-[#2CE58B]" /> {t("Copied", "Disalin")}
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> {t("Copy", "Salin")}
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRotate()}
                      disabled={rotating}
                      title={t(
                        "Revoke current token and disconnect paired devices",
                        "Cabut token saat ini dan putuskan perangkat tertaut",
                      )}
                      className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[#FF9829]"
                    >
                      <RefreshCw className={`h-3 w-3 ${rotating ? "animate-spin" : ""}`} />
                      {t("Rotate", "Putar Ulang")}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="flex items-center gap-2 text-[11px]">
                  {bridgeInfo.adminPinConfigured ? (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5 text-[#2CE58B]" />
                      <span className="text-[var(--k3-text-primary)]">
                        {t("Remote Admin PIN active", "PIN Admin Jarak Jauh aktif")}
                      </span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5 text-[#FF9829]" />
                      <span className="text-[var(--k3-text-secondary)]">
                        {t(
                          "Remote Admin PIN not set (configure in Server Settings → Security & Access)",
                          "PIN Admin belum diatur (atur di Setelan Server → Keamanan & Akses)",
                        )}
                      </span>
                    </>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {!bridgeInfo.adminPinConfigured && onOpenSecuritySettings ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSecuritySettings();
                      }}
                      className="k3-cta-secondary inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                    >
                      {t("Set Admin PIN →", "Atur PIN Admin →")}
                    </button>
                  ) : null}
                  {onTogglePaused && !bridgeInfo.paused ? (
                    <button
                      type="button"
                      onClick={() => void handleTogglePause()}
                      disabled={togglingPause}
                      className="k3-cta-danger inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                    >
                      <Pause className="h-3 w-3" /> {t("Pause Access", "Jeda Akses")}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {!isRemoteVps ? (
              <p className="k3-surface px-3 py-2.5 text-[11px] leading-relaxed text-[var(--k3-text-secondary)]">
                {t("Open the SapBot Mobile app, tap", "Buka aplikasi seluler SapBot, ketuk")}{" "}
                <strong className="text-[var(--k3-text-primary)]">{t("Scan QR", "Pindai QR")}</strong>{" "}
                {t(
                  ", and point your camera here. For access outside your home Wi-Fi, install Tailscale on both Mac and your phone — SapBot automatically prioritizes your Tailscale IP.",
                  ", lalu arahkan kamera ke sini. Untuk akses di luar Wi-Fi rumah, pasang Tailscale di Mac dan ponsel — SapBot otomatis memprioritaskan IP Tailscale Anda.",
                )}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </MotionDialog>
  );
}
