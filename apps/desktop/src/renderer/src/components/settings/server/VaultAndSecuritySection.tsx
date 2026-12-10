import type {
  Agent,
  RemoteDesktopFrame,
  RemoteDesktopStatus,
  ServerSettings,
  VaultItem,
} from "@sapbot/contracts";
import type React from "react";
import { useEffect, useState } from "react";
import { useI18n } from "../../../i18n";
import { K3StatusDot } from "../../ui/HorizonPrimitives";
import { VaultSettingsSection } from "../../VaultSettingsSection";
import { SettingsCardGroup, SettingsSwitchRow } from "../SettingsPrimitives.js";

export interface VaultSectionProps {
  agents: Agent[];
  vaultItems: VaultItem[];
  onRefreshAutomationData: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function VaultSection({
  agents,
  vaultItems,
  onRefreshAutomationData,
  onNotify,
}: VaultSectionProps): React.JSX.Element {
  return (
    <VaultSettingsSection
      agents={agents}
      vaultItems={vaultItems}
      onRefreshData={onRefreshAutomationData}
      onNotify={onNotify}
    />
  );
}

export interface RemoteDesktopSecuritySectionProps {
  serverSettings: ServerSettings;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
  isRemoteLinux: boolean;
  rdTarget: "host" | undefined;
  onOpenRemoteDesktop?: () => void;
  onNotify: (msg: string) => void;
}

export function RemoteDesktopSecuritySection({
  serverSettings,
  onUpdateServer,
  isRemoteLinux,
  rdTarget,
  onOpenRemoteDesktop,
  onNotify,
}: RemoteDesktopSecuritySectionProps): React.JSX.Element {
  const { t } = useI18n();
  const [remoteDesktopStatus, setRemoteDesktopStatus] = useState<RemoteDesktopStatus | null>(null);
  const [remoteDesktopPreview, setRemoteDesktopPreview] = useState<RemoteDesktopFrame | null>(null);
  const [remoteDesktopLoading, setRemoteDesktopLoading] = useState(false);

  useEffect(() => {
    void window.sapbot
      .getRemoteDesktopStatus(rdTarget)
      .then(setRemoteDesktopStatus)
      .catch(() => {});
    const unsub = window.sapbot.onStreamEvent((event) => {
      if (event.type === "remoteDesktop.session.updated") {
        void window.sapbot
          .getRemoteDesktopStatus(rdTarget)
          .then(setRemoteDesktopStatus)
          .catch(() => {});
      }
    });
    return unsub;
  }, [rdTarget]);

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Remote Desktop & Screen Sharing Policies", "Kebijakan Desktop Jarak Jauh & Berbagi Layar")}
      >
        <SettingsSwitchRow
          title={t(
            "Allow remote screen inspection from paired mobile devices",
            "Izinkan inspeksi layar jarak jauh dari perangkat seluler tertaut",
          )}
          description={
            isRemoteLinux
              ? t(
                  "Let your paired devices view live VPS desktop frames and send pointer/keyboard input over the encrypted bridge.",
                  "Izinkan perangkat tertaut melihat frame desktop VPS langsung dan mengirim input kursor/papan ketik melalui bridge terenkripsi.",
                )
              : t(
                  "Let your paired iPhone/Android view live macOS frames and send pointer/keyboard input over the encrypted LAN or Tailscale bridge.",
                  "Izinkan iPhone/Android tertaut melihat frame macOS langsung dan mengirim input kursor/papan ketik melalui LAN terenkripsi atau bridge Tailscale.",
                )
          }
          checked={serverSettings.remoteDesktopEnabled}
          onChange={async (checked) => {
            try {
              await onUpdateServer({ remoteDesktopEnabled: checked });
              void window.sapbot
                .getRemoteDesktopStatus(rdTarget)
                .then(setRemoteDesktopStatus)
                .catch(() => {});
            } catch (err) {
              onNotify(
                err instanceof Error
                  ? err.message
                  : t(
                      "Failed to update Remote Desktop policy (Admin PIN may be required).",
                      "Gagal memperbarui kebijakan Layar Remote (mungkin memerlukan PIN Admin).",
                    ),
              );
            }
          }}
        />
        <SettingsSwitchRow
          title={t(
            "Require confirmation before remote GUI control",
            "Wajibkan konfirmasi sebelum kendali GUI jarak jauh",
          )}
          description={
            isRemoteLinux
              ? t(
                  "Require explicit approval before allowing an interactive remote desktop session to start on this host.",
                  "Wajibkan persetujuan sebelum mengizinkan sesi kendali desktop jarak jauh dimulai di host ini.",
                )
              : t(
                  "Show an approval prompt on this Mac before allowing a remote session to start.",
                  "Tampilkan dialog persetujuan di Mac ini sebelum mengizinkan sesi jarak jauh dimulai.",
                )
          }
          checked={serverSettings.remoteControlRequireApproval}
          onChange={async (checked) => {
            try {
              await onUpdateServer({ remoteControlRequireApproval: checked });
              void window.sapbot
                .getRemoteDesktopStatus(rdTarget)
                .then(setRemoteDesktopStatus)
                .catch(() => {});
            } catch (err) {
              onNotify(
                err instanceof Error
                  ? err.message
                  : t(
                      "Failed to update remote approval policy (Admin PIN may be required).",
                      "Gagal memperbarui kebijakan persetujuan remote (mungkin memerlukan PIN Admin).",
                    ),
              );
            }
          }}
        />
      </SettingsCardGroup>

      <SettingsCardGroup
        title={t("Connected Displays & Live Host Capture", "Layar Terhubung & Tangkapan Host Langsung")}
      >
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[var(--k3-text-secondary)]">
              {remoteDesktopStatus
                ? t(
                    `${remoteDesktopStatus.displays.length} display(s) detected · ${remoteDesktopStatus.sessions.length} active session(s)`,
                    `${remoteDesktopStatus.displays.length} layar terdeteksi · ${remoteDesktopStatus.sessions.length} sesi aktif`,
                  )
                : t(
                    "Inspect connected displays and test JPEG screen capture or open the live peek & control view.",
                    "Periksa layar yang terhubung dan uji tangkapan layar JPEG atau buka tampilan intip & kendali langsung.",
                  )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {rdTarget === "host" && onOpenRemoteDesktop ? (
                <button
                  type="button"
                  onClick={onOpenRemoteDesktop}
                  className="inline-flex items-center rounded-[8px] border border-[#5E6AD2]/40 bg-[#5E6AD2]/15 px-3 py-1.5 text-xs font-semibold text-[#8A94E8] hover:bg-[#5E6AD2]/25"
                >
                  {t("Peek & Control Screen", "Intip & Kendalikan Layar")}
                </button>
              ) : null}
              <button
                type="button"
                disabled={remoteDesktopLoading}
                onClick={async () => {
                  setRemoteDesktopLoading(true);
                  try {
                    const status = await window.sapbot.getRemoteDesktopStatus(rdTarget);
                    setRemoteDesktopStatus(status);
                    onNotify(t("Remote Desktop status refreshed.", "Status Desktop Jarak Jauh diperbarui."));
                  } catch (err) {
                    onNotify(
                      err instanceof Error
                        ? err.message
                        : t(
                            "Failed to refresh Remote Desktop status.",
                            "Gagal memperbarui status Desktop Jarak Jauh.",
                          ),
                    );
                  } finally {
                    setRemoteDesktopLoading(false);
                  }
                }}
                className="k3-cta-secondary px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {t("Refresh Status", "Muat Ulang Status")}
              </button>
              <button
                type="button"
                disabled={remoteDesktopLoading}
                onClick={async () => {
                  setRemoteDesktopLoading(true);
                  try {
                    const [status, frame] = await Promise.all([
                      window.sapbot.getRemoteDesktopStatus(rdTarget),
                      window.sapbot.testRemoteDesktopFrame(undefined, rdTarget),
                    ]);
                    setRemoteDesktopStatus(status);
                    setRemoteDesktopPreview(frame);
                    onNotify(
                      t(
                        `Captured ${frame.width}x${frame.height} JPEG frame.`,
                        `Berhasil menangkap frame JPEG ${frame.width}x${frame.height}.`,
                      ),
                    );
                  } catch (err) {
                    onNotify(
                      err instanceof Error
                        ? err.message
                        : t("Screen capture failed.", "Tangkapan layar gagal."),
                    );
                  } finally {
                    setRemoteDesktopLoading(false);
                  }
                }}
                className="k3-cta-primary px-3.5 py-1.5 text-xs disabled:opacity-50"
              >
                {remoteDesktopLoading
                  ? t("Capturing...", "Menangkap...")
                  : t("Test Live Capture", "Uji Tangkapan Langsung")}
              </button>
            </div>
          </div>

          {remoteDesktopStatus && remoteDesktopStatus.displays.length > 0 ? (
            <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
              {remoteDesktopStatus.displays.map((disp) => (
                <div key={disp.id} className="px-3.5 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 font-semibold text-[var(--k3-text-primary)]">
                    <span className="flex items-center gap-2">
                      <K3StatusDot tone={disp.isPrimary ? "healthy" : "muted"} />
                      {disp.name}
                    </span>
                    {disp.isPrimary ? (
                      <span className="font-mono text-[10px] font-semibold text-[#2CE58B]">
                        {t("Primary", "Utama")}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[var(--k3-text-secondary)]">
                    {disp.width}x{disp.height} · {t("scale", "skala")} {disp.scaleFactor}x ·{" "}
                    {t("origin", "asal")} ({disp.x}, {disp.y})
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {remoteDesktopStatus && remoteDesktopStatus.sessions.length > 0 ? (
            <div className="space-y-2">
              <div className="k3-eyebrow">{t("Active Remote Sessions", "Sesi Jarak Jauh Aktif")}</div>
              <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
                {remoteDesktopStatus.sessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-[var(--k3-text-primary)]">{sess.clientName}</div>
                      <div className="font-mono text-[11px] text-[var(--k3-text-secondary)]">
                        {t("Display", "Layar")} {sess.displayId} · {sess.fps} FPS · {sess.maxWidth}px
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await window.sapbot.closeRemoteDesktopSession(sess.id);
                          const updated = await window.sapbot.getRemoteDesktopStatus(rdTarget);
                          setRemoteDesktopStatus(updated);
                          onNotify(
                            t(
                              `Disconnected remote session "${sess.clientName}".`,
                              `Sesi jarak jauh "${sess.clientName}" diputuskan.`,
                            ),
                          );
                        } catch (err) {
                          onNotify(
                            err instanceof Error
                              ? err.message
                              : t(
                                  "Failed to disconnect remote session.",
                                  "Gagal memutuskan sesi jarak jauh.",
                                ),
                          );
                        }
                      }}
                      className="k3-cta-danger px-2.5 py-1 text-xs"
                    >
                      {t("Disconnect", "Putuskan")}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {remoteDesktopPreview ? (
            <div className="k3-surface space-y-1.5 p-3">
              <div className="flex items-center justify-between font-mono text-[11px] text-[var(--k3-text-secondary)]">
                <span>
                  {t("Preview Display", "Pratinjau Layar")} {remoteDesktopPreview.displayId} (
                  {remoteDesktopPreview.width}x{remoteDesktopPreview.height})
                </span>
                <span>{Math.round(remoteDesktopPreview.byteLength / 1024)} KB JPEG</span>
              </div>
              <img
                src={`data:image/jpeg;base64,${remoteDesktopPreview.imageBase64}`}
                alt={t("Live Mac screen preview", "Pratinjau layar Mac langsung")}
                className="max-h-72 w-full rounded-[8px] border border-[var(--k3-border-subtle)] object-contain"
              />
            </div>
          ) : null}
        </div>
      </SettingsCardGroup>
    </div>
  );
}
