import { normalizeVpsConnectUrl } from "@sapbot/contracts";
import { ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";

interface VpsConnectQrBoxProps {
  serverUrl: string;
  preRenderedUrl?: string | null;
  preRenderedQrDataUrl?: string | null;
  sizeClassName?: string;
}

/**
 * Render a standalone server-address-only QR code for connecting iPhone to any VPS.
 * Strictly encodes only the normalized http(s) URL — zero tokens, passwords, or secrets.
 */
export function VpsConnectQrBox({
  serverUrl,
  preRenderedUrl,
  preRenderedQrDataUrl,
  sizeClassName = "h-44 w-44",
}: VpsConnectQrBoxProps) {
  const { t } = useI18n();
  const normalizedUrl = normalizeVpsConnectUrl(serverUrl);
  const normalizedPreRendered = preRenderedUrl ? normalizeVpsConnectUrl(preRenderedUrl) : null;
  const matchingServerQr =
    normalizedUrl &&
    preRenderedQrDataUrl &&
    (!normalizedPreRendered || normalizedPreRendered === normalizedUrl)
      ? preRenderedQrDataUrl
      : null;

  const [renderedQr, setRenderedQr] = useState<string | null>(matchingServerQr);

  useEffect(() => {
    if (!normalizedUrl) {
      setRenderedQr(null);
      return;
    }
    if (matchingServerQr) {
      setRenderedQr(matchingServerQr);
      return;
    }
    if (!window.sapbot.renderQrDataUrl) {
      setRenderedQr(null);
      return;
    }
    let cancelled = false;
    void window.sapbot
      .renderQrDataUrl(normalizedUrl)
      .then((dataUrl) => {
        if (!cancelled) {
          setRenderedQr(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) setRenderedQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [matchingServerQr, normalizedUrl]);

  if (!normalizedUrl || !renderedQr) {
    return null;
  }

  return (
    <div className="k3-surface flex flex-col items-center gap-2.5 rounded-xl p-4">
      <div className="rounded-xl border border-[var(--k3-border-subtle)] bg-white p-2.5 shadow-lg">
        <img
          src={renderedQr}
          alt={t("VPS server address QR code", "Kode QR alamat server VPS")}
          className={sizeClassName}
        />
      </div>
      <div className="flex items-start gap-1.5 text-center text-[11px] leading-relaxed text-[var(--k3-text-tertiary)]">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span>
          {t(
            "Server URL only (no password or access token). Scan from SapBot Mobile (iPhone / Android) to pre-fill this VPS URL and continue to Owner Login.",
            "Berisi alamat server saja (tanpa password atau token akses). Pindai dari SapBot Mobile (iPhone / Android) untuk mengisi otomatis URL VPS lalu lanjut ke form login Pemilik.",
          )}
        </span>
      </div>
    </div>
  );
}
