import type {
  DesktopServerProfile,
  HostBridgeInfo,
  MacNodeConfig,
  MacNodeConfigPatch,
  MacNodeMode,
  MacNodeStatus,
  PullBackupResult,
} from "@sapbot/contracts";
import {
  AlertCircle,
  Check,
  CloudDownload,
  FolderOpen,
  Globe,
  KeyRound,
  Laptop,
  Monitor,
  Pencil,
  Plus,
  PowerOff,
  RefreshCw,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { RemoteConnectionState, RemoteProfileProbeResult } from "../../../shared/desktop-api.js";
import {
  assessRemoteHostCompatibility,
  classifyRemoteEndpointTransport,
  DESKTOP_CLIENT_VERSION,
  diagnoseRemoteConnectionError,
  normalizeRemoteEndpointDraft,
} from "../../../shared/pairing-diagnostics.js";
import { useI18n } from "../i18n";
import { isDarwinPlatform } from "../utils/platform-labels.js";
import { K3Checkbox } from "./K3Primitives.js";
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";
import { K3SegmentControl, K3StatusDot } from "./ui/HorizonPrimitives";

export interface ServerSwitcherModalProps {
  open: boolean;
  localComputerName: string;
  bridgeInfo: HostBridgeInfo | null;
  remoteState: RemoteConnectionState | null;
  profiles: DesktopServerProfile[];
  onClose: () => void;
  onServerChanged: () => Promise<void>;
  onOpenServerSettings: () => void;
  onOpenRemoteDesktop?: () => void;
}

export function ServerSwitcherModal({
  open,
  localComputerName,
  bridgeInfo,
  remoteState,
  profiles,
  onClose,
  onServerChanged,
  onOpenServerSettings,
  onOpenRemoteDesktop,
}: ServerSwitcherModalProps) {
  const { t } = useI18n();
  const [connectTab, setConnectTab] = useState<"credentials" | "token">("credentials");
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [editOnlyProfileId, setEditOnlyProfileId] = useState<string | null>(null);

  const [nameInput, setNameInput] = useState("");
  const [urlInput, setUrlInput] = useState("");
  const [fallbacksInput, setFallbacksInput] = useState("");
  const [usernameInput, setUsernameInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [pairingTokenInput, setPairingTokenInput] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [adminPinInput, setAdminPinInput] = useState("");
  const [routeModeInput, setRouteModeInput] = useState<"auto" | "pinned">("auto");

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [backupPassphraseInput, setBackupPassphraseInput] = useState("");
  const [pullResult, setPullResult] = useState<PullBackupResult | null>(null);
  const [probeMap, setProbeMap] = useState<Record<string, RemoteProfileProbeResult>>({});

  const [macNodeConfig, setMacNodeConfig] = useState<MacNodeConfig | null>(null);
  const [macNodeStatus, setMacNodeStatus] = useState<MacNodeStatus | null>(null);
  const [newScopedFolderInput, setNewScopedFolderInput] = useState("");

  useEffect(() => {
    if (open && profiles.length === 0) {
      setShowAddForm(true);
    }
  }, [open, profiles.length]);

  useEffect(() => {
    if (!open || !window.sapbot.remote) return;
    let cancelled = false;
    void window.sapbot.remote
      .getMacNodeStatus()
      .then((res) => {
        if (!cancelled) {
          setMacNodeConfig(res.config);
          setMacNodeStatus(res.status);
        }
      })
      .catch(() => {
        // Ignore
      });
    const off = window.sapbot.remote.onMacNodeState((next) => {
      if (!cancelled) {
        setMacNodeConfig(next.config);
        setMacNodeStatus(next.status);
      }
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [open]);

  const activeServerId = remoteState?.activeServerId ?? "local";
  const isLocalActive = activeServerId === "local";
  const isLocalMac = isDarwinPlatform();
  const localDeviceEn = isLocalMac ? "Local Mac" : "Local Computer";
  const localDeviceId = isLocalMac ? "Mac Lokal" : "Komputer Lokal";

  const parseFallbacks = (raw: string): string[] =>
    raw
      .split(/[\n,]+/)
      .map((s) => normalizeRemoteEndpointDraft(s))
      .filter(Boolean);

  const formatErr = (err: unknown): string => {
    const diag = diagnoseRemoteConnectionError(err);
    return t(diag.en, diag.id);
  };

  const draftTransportWarning = useMemo(() => {
    const candidates: string[] = [];
    const trimmedUrl = urlInput.trim();
    if (trimmedUrl && !trimmedUrl.toLowerCase().startsWith("sapbot://")) {
      candidates.push(trimmedUrl);
    }
    for (const item of fallbacksInput.split(/[\n,]+/)) {
      if (item.trim()) candidates.push(item.trim());
    }
    for (const raw of candidates) {
      const check = classifyRemoteEndpointTransport(raw);
      if (check.kind === "insecure-public-http") {
        return t(
          "Security block: Unencrypted http:// to a public address is not allowed. Use https:// or a private LAN/VPN IP.",
          "Blokir keamanan: http:// tanpa enkripsi ke alamat publik tidak diizinkan. Gunakan https:// atau alamat IP privat LAN/VPN.",
        );
      }
    }
    return null;
  }, [urlInput, fallbacksInput, t]);

  const handlePromptReauthenticate = (profile: DesktopServerProfile) => {
    setEditOnlyProfileId(null);
    setEditingProfileId(profile.id);
    setNameInput(profile.name);
    setUrlInput(profile.url);
    setFallbacksInput(profile.fallbackUrls.join(", "));
    setUsernameInput(profile.username ?? "owner");
    setPasswordInput("");
    setTokenInput("");
    setRouteModeInput(profile.routeMode);
    setConnectTab(profile.username ? "credentials" : "token");
    setShowAddForm(true);
    setErrorMessage(null);
  };

  const handleStartEditProfile = (profile: DesktopServerProfile) => {
    setEditingProfileId(null);
    setEditOnlyProfileId(profile.id);
    setNameInput(profile.name);
    setUrlInput(profile.url);
    setFallbacksInput(profile.fallbackUrls.join(", "));
    setRouteModeInput(profile.routeMode);
    setAdminPinInput("");
    setShowAddForm(true);
    setErrorMessage(null);
    setInfoMessage(null);
  };

  const handleSaveProfileEdit = async () => {
    if (!window.sapbot.remote || !editOnlyProfileId) return;
    const rawUrl = urlInput.trim();
    const normalizedUrl = normalizeRemoteEndpointDraft(rawUrl) || rawUrl;
    if (!normalizedUrl) return;
    setBusyAction("save-profile");
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const updated = await window.sapbot.remote.updateProfile({
        id: editOnlyProfileId,
        name: nameInput.trim() || undefined,
        url: normalizedUrl,
        fallbackUrls: parseFallbacks(fallbacksInput),
        routeMode: routeModeInput,
        ...(adminPinInput.trim() ? { adminPin: adminPinInput.trim() } : {}),
      });
      await onServerChanged();
      setEditOnlyProfileId(null);
      setShowAddForm(false);
      setAdminPinInput("");
      setInfoMessage(t(`Saved profile "${updated.name}".`, `Profil "${updated.name}" berhasil diperbarui.`));
    } catch (err) {
      setErrorMessage(formatErr(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateMacNode = async (patch: MacNodeConfigPatch) => {
    if (!window.sapbot.remote) return;
    setBusyAction("macNode");
    setErrorMessage(null);
    try {
      const next = await window.sapbot.remote.updateMacNodeConfig(patch);
      setMacNodeConfig(next.config);
      setMacNodeStatus(next.status);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : t("Failed to update Mac Node settings.", "Gagal memperbarui pengaturan Mac Node."),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSetMacNodeMode = async (mode: MacNodeMode) => {
    await handleUpdateMacNode({
      mode,
      enabled: mode !== "off",
    });
  };

  const handleMacNodeKillSwitch = async () => {
    if (!window.sapbot.remote) return;
    setBusyAction("macNode:kill");
    setErrorMessage(null);
    try {
      const next = await window.sapbot.remote.triggerMacNodeKillSwitch(
        "Owner clicked 1-Tap Kill-Switch on Mac",
      );
      setMacNodeConfig(next.config);
      setMacNodeStatus(next.status);
      setInfoMessage(
        t(
          "Mac Node Kill-Switch triggered: connection severed and mode switched to Off.",
          "Kill-Switch Mac Node diaktifkan: koneksi diputus dan mode diubah ke Off.",
        ),
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : t("Kill-Switch failed.", "Gagal menjalankan Kill-Switch."),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddScopedFolder = async (folderPath?: string) => {
    const picked =
      folderPath?.trim() ||
      (await (window.sapbot.remote?.pickLocalDirectory?.() ?? window.sapbot.pickDirectory()));
    if (!picked || !macNodeConfig) return;
    const deduped = Array.from(new Set([...macNodeConfig.scopedFolders, picked]));
    setNewScopedFolderInput("");
    await handleUpdateMacNode({ scopedFolders: deduped });
  };

  const handleRemoveScopedFolder = async (folderPath: string) => {
    if (!macNodeConfig) return;
    await handleUpdateMacNode({
      scopedFolders: macNodeConfig.scopedFolders.filter((f) => f !== folderPath),
    });
  };

  const handleClearMacNodeAudit = async () => {
    if (!window.sapbot.remote) return;
    try {
      const next = await window.sapbot.remote.clearMacNodeAudit();
      setMacNodeConfig(next.config);
      setMacNodeStatus(next.status);
    } catch {
      // Ignore
    }
  };

  const handleActivate = async (serverId: string) => {
    if (!window.sapbot.remote) return;
    setBusyAction(`activate:${serverId}`);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const nextState = await window.sapbot.remote.activateServer(serverId);
      await onServerChanged();
      if (nextState.status === "error" && nextState.lastError) {
        setErrorMessage(formatErr(nextState.lastError));
      } else {
        setInfoMessage(
          serverId === "local"
            ? t(
                `Switched to This Computer (${localDeviceEn}).`,
                `Beralih ke Komputer Ini (${localDeviceId}).`,
              )
            : t(
                `Connected to ${nextState.activeProfile?.name ?? "Remote VPS"}.`,
                `Terhubung ke ${nextState.activeProfile?.name ?? "VPS Remote"}.`,
              ),
        );
      }
    } catch (err) {
      setErrorMessage(formatErr(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleProbe = async (profileId: string) => {
    if (!window.sapbot.remote) return;
    setBusyAction(`probe:${profileId}`);
    setErrorMessage(null);
    try {
      const res = await window.sapbot.remote.probeProfile(profileId);
      setProbeMap((prev) => ({ ...prev, [profileId]: res }));
    } catch (err) {
      setErrorMessage(formatErr(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemove = async (profileId: string) => {
    if (!window.sapbot.remote) return;
    setBusyAction(`remove:${profileId}`);
    setErrorMessage(null);
    try {
      await window.sapbot.remote.removeProfile(profileId);
      await onServerChanged();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : t("Failed to remove profile.", "Gagal menghapus profil server."),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handlePullBackup = async (profile: DesktopServerProfile) => {
    if (!window.sapbot.remote) return;
    setBusyAction(`pull:${profile.id}`);
    setErrorMessage(null);
    setInfoMessage(null);
    setPullResult(null);
    try {
      const customPassphrase = backupPassphraseInput.trim();
      const res = await window.sapbot.remote.pullFullBackupToLocal({
        profileId: profile.id,
        ...(customPassphrase ? { passphrase: customPassphrase } : {}),
        switchToLocalAfter: true,
      });
      setPullResult(res);
      setBackupPassphraseInput("");
      await onServerChanged();
      const skippedWarning =
        res.incompleteBackup || (res.warnings && res.warnings.length > 0)
          ? ` (${res.warnings?.[0] ?? `${res.skippedFilesCount ?? 0} file(s) skipped during export`})`
          : "";
      setInfoMessage(
        t(
          `Full portable backup from "${profile.name}" restored to ${isLocalMac ? "Local Mac" : "This Computer"} and activated.${skippedWarning}`,
          `Backup penuh dari "${profile.name}" berhasil dipulihkan ke ${isLocalMac ? "Mac Lokal" : "Komputer Lokal"} dan diaktifkan.${skippedWarning}`,
        ),
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : t("Failed to pull full backup from VPS.", "Gagal menarik backup penuh dari VPS."),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectSubmit = async () => {
    if (!window.sapbot.remote) return;
    setBusyAction("connect");
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const fallbackUrls = parseFallbacks(fallbacksInput);
      const rawUrl = urlInput.trim();
      if (connectTab === "credentials") {
        const normalizedUrl = normalizeRemoteEndpointDraft(rawUrl) || rawUrl;
        const res = await window.sapbot.remote.connectWithCredentials({
          ...(editingProfileId ? { id: editingProfileId } : {}),
          name: nameInput.trim() || undefined,
          url: normalizedUrl,
          fallbackUrls,
          username: usernameInput.trim(),
          password: passwordInput,
          pairingToken: pairingTokenInput.trim() || undefined,
          routeMode: routeModeInput,
          adminPin: adminPinInput.trim() || undefined,
          activate: true,
        });
        await onServerChanged();
        if (res.pendingApproval) {
          setInfoMessage(
            t(
              "Device session created in pending-approval status. Approve this device on the VPS host first.",
              "Sesi perangkat dibuat dengan status menunggu persetujuan. Setujui perangkat ini di host VPS terlebih dahulu.",
            ),
          );
        } else {
          setShowAddForm(false);
          setEditingProfileId(null);
          setPasswordInput("");
          setInfoMessage(
            t(
              `Connected and switched to "${res.profile.name}".`,
              `Terhubung dan beralih ke "${res.profile.name}".`,
            ),
          );
        }
      } else {
        const normalizedTarget = rawUrl.toLowerCase().startsWith("sapbot://")
          ? rawUrl
          : normalizeRemoteEndpointDraft(rawUrl) || rawUrl;
        const res = await window.sapbot.remote.connectWithToken({
          ...(editingProfileId ? { id: editingProfileId } : {}),
          name: nameInput.trim() || undefined,
          urlOrPairingUrl: normalizedTarget,
          token: tokenInput.trim() || undefined,
          fallbackUrls,
          routeMode: routeModeInput,
          adminPin: adminPinInput.trim() || undefined,
          activate: true,
        });
        await onServerChanged();
        setShowAddForm(false);
        setEditingProfileId(null);
        setTokenInput("");
        setInfoMessage(
          t(
            `Connected and switched to "${res.profile.name}".`,
            `Terhubung dan beralih ke "${res.profile.name}".`,
          ),
        );
      }
    } catch (err) {
      setErrorMessage(formatErr(err));
    } finally {
      setBusyAction(null);
    }
  };

  const activeMacNodeMode: MacNodeMode = macNodeConfig?.enabled ? macNodeConfig.mode : "off";

  return (
    <MotionDialog
      open={open}
      onClose={onClose}
      ariaLabel={t(
        `Switch Server (${localDeviceEn} / Remote VPS)`,
        `Pilih Server (${localDeviceId} / VPS Remote)`,
      )}
      panelClassName="k3-pane relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-[9px] border border-[#2CE58B]/30 bg-[#2CE58B]/10 text-[#2CE58B]">
            <Server className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-[var(--k3-text-primary)]">
              {t("Host & Remote VPS Switcher", `Pengalih Host ${localDeviceId} & VPS Remote`)}
            </h2>
            <p className="text-[11px] text-[var(--k3-text-secondary)]">
              {t(
                `Run 100% locally on This Computer, control your 24/7 Linux VPS${isLocalMac ? ", or bridge this Mac as a Hybrid Mac Node" : ""}.`,
                `Jalankan 100% lokal di komputer ini, kendalikan VPS Linux 24/7 Anda${isLocalMac ? ", atau hubungkan Mac ini sebagai Hybrid Mac Node" : ""}.`,
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenServerSettings();
            }}
            className="k3-cta-secondary flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>{t("Server Settings", "Pengaturan Server")}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Tutup")}
            className="rounded-[8px] p-1.5 text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {errorMessage && (
          <div className="flex items-start gap-2 rounded-[10px] border border-[#E5484D]/35 bg-[#E5484D]/10 p-3 text-xs text-[#E5484D]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="flex-1">{errorMessage}</span>
          </div>
        )}

        {infoMessage && (
          <div className="flex items-start gap-2 rounded-[10px] border border-[#2CE58B]/35 bg-[#2CE58B]/10 p-3 text-xs text-[#2CE58B]">
            <Check className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="flex-1">{infoMessage}</span>
          </div>
        )}

        {pullResult && (
          <div className="space-y-1.5 rounded-[10px] border border-[#5E6AD2]/35 bg-[#5E6AD2]/10 p-3.5 text-xs text-[var(--k3-text-primary)]">
            <div className="font-semibold text-[#8A94E8]">
              {t(
                `Portable VPS Backup Restored to ${localDeviceEn}`,
                `Backup Portabel VPS Dipulihkan ke ${localDeviceId}`,
              )}
            </div>
            <div className="grid grid-cols-2 gap-1 text-[11px] text-[var(--k3-text-secondary)] sm:grid-cols-4">
              <div>
                {t("Agents", "Agen")}:{" "}
                <strong className="font-mono text-[var(--k3-text-primary)]">{pullResult.agentsCount}</strong>
              </div>
              <div>
                {t("Threads", "Utas")}:{" "}
                <strong className="font-mono text-[var(--k3-text-primary)]">{pullResult.threadsCount}</strong>
              </div>
              <div>
                {t("Vault Items", "Item Vault")}:{" "}
                <strong className="font-mono text-[var(--k3-text-primary)]">
                  {pullResult.vaultItemsCount}
                </strong>
              </div>
              <div>
                {t("Workspace Files", "Berkas Workspace")}:{" "}
                <strong className="font-mono text-[var(--k3-text-primary)]">
                  {pullResult.workspaceFilesCount}
                </strong>
              </div>
            </div>
            {pullResult.previousBackupPath && (
              <div className="truncate font-mono text-[10.5px] text-[var(--k3-text-secondary)]">
                {t("Previous local DB saved at:", "DB lokal sebelumnya diamankan di:")}{" "}
                {pullResult.previousBackupPath}
              </div>
            )}
          </div>
        )}

        {/* 1. Local Mac Card */}
        <div
          className={`rounded-[12px] border p-3.5 transition ${
            isLocalActive
              ? "border-[#2CE58B]/50 bg-[#2CE58B]/[0.07]"
              : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] hover:border-[var(--k3-border-strong)]"
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[#2CE58B]">
                <Laptop className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs font-semibold text-[var(--k3-text-primary)]">
                    {localComputerName}
                  </span>
                  <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                    {isLocalMac
                      ? t("This Mac · Local", "Mac Ini · Lokal")
                      : t("This Computer · Local", "Komputer Ini · Lokal")}
                  </span>
                  {isLocalActive && (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-[#2CE58B]">
                      <K3StatusDot tone="healthy" />
                      {t("Active", "Aktif")}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--k3-text-secondary)]">
                  {bridgeInfo?.lanUrls?.[0] ?? `http://127.0.0.1:${bridgeInfo?.port ?? 4820}`}
                </div>
              </div>
            </div>
            {!isLocalActive && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleActivate("local")}
                className="k3-cta-primary shrink-0 px-3 py-1.5 text-xs"
              >
                {busyAction === "activate:local"
                  ? t("Switching...", "Beralih...")
                  : t(`Use ${localDeviceEn}`, `Gunakan ${localDeviceId}`)}
              </button>
            )}
          </div>
        </div>

        {/* 2. Saved Remote VPS Profiles */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="k3-eyebrow">
              {t("Remote VPS Servers", "Server VPS Remote")} ({profiles.length})
            </span>
            <button
              type="button"
              onClick={() => {
                setShowAddForm((v) => {
                  const next = !v;
                  if (next) {
                    setEditOnlyProfileId(null);
                    setEditingProfileId(null);
                    setNameInput("");
                    setUrlInput("");
                    setFallbacksInput("");
                    setUsernameInput("");
                    setPasswordInput("");
                    setTokenInput("");
                    setAdminPinInput("");
                    setRouteModeInput("auto");
                  } else {
                    setEditOnlyProfileId(null);
                    setEditingProfileId(null);
                  }
                  return next;
                });
              }}
              className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
            >
              <Plus className="h-3 w-3" />
              <span>
                {showAddForm ? t("Hide Form", "Tutup Form") : t("Add Remote VPS", "Tambah VPS Remote")}
              </span>
            </button>
          </div>

          {profiles.length > 0 && (
            <div className="k3-surface flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="text-[11px] text-[var(--k3-text-secondary)]">
                {t("Backup transfer passphrase:", "Passphrase transfer backup:")}
              </span>
              <PasswordInput
                wrapperClassName="min-w-[220px] flex-1"
                value={backupPassphraseInput}
                onChange={(e) => setBackupPassphraseInput(e.target.value)}
                placeholder={t(
                  "Optional (>=8 chars; leave blank for auto 192-bit key)",
                  "Opsional (>=8 karakter; kosongkan untuk kunci acak otomatis)",
                )}
                className="k3-input w-full px-2.5 py-1 text-xs"
              />
            </div>
          )}

          {profiles.length === 0 && !showAddForm && (
            <div className="k3-surface p-4 text-center text-xs text-[var(--k3-text-secondary)]">
              {t(
                "No Remote VPS configured yet. Click 'Add Remote VPS' to connect your 24/7 server.",
                "Belum ada VPS Remote yang disimpan. Klik 'Tambah VPS Remote' untuk menghubungkan server 24/7 Anda.",
              )}
            </div>
          )}

          {profiles.length > 0 && (
            <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
              {profiles.map((profile) => {
                const isActive = activeServerId === profile.id;
                const probe = probeMap[profile.id];
                const status = isActive ? (remoteState?.status ?? "connected") : null;
                const activeDesc = isActive ? remoteState?.descriptor : probe?.descriptor;
                const compat = activeDesc
                  ? assessRemoteHostCompatibility(activeDesc, { clientVersion: DESKTOP_CLIENT_VERSION })
                  : null;
                const activeDiag =
                  isActive && remoteState?.lastError
                    ? diagnoseRemoteConnectionError(remoteState.lastError)
                    : null;
                return (
                  <div
                    key={profile.id}
                    className={`space-y-2.5 p-3.5 transition ${
                      isActive ? "bg-[#5E6AD2]/[0.08]" : "k3-row-hover"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[#5E6AD2]">
                          <Globe className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-[var(--k3-text-primary)]">
                              {profile.name}
                            </span>
                            <span className="font-mono text-[10px] font-semibold text-[#8A94E8]">VPS</span>
                            {isActive && (
                              <span
                                className={`inline-flex items-center gap-1 font-mono text-[10px] font-semibold ${
                                  status === "connected"
                                    ? "text-[#2CE58B]"
                                    : status === "error"
                                      ? "text-[#E5484D]"
                                      : "text-[#FF9829]"
                                }`}
                              >
                                <K3StatusDot
                                  tone={
                                    status === "connected"
                                      ? "healthy"
                                      : status === "error"
                                        ? "danger"
                                        : "warning"
                                  }
                                />
                                {status === "connected"
                                  ? t("Connected", "Terhubung")
                                  : status === "reconnecting"
                                    ? t("Reconnecting", "Menyambung Ulang")
                                    : status === "connecting"
                                      ? t("Connecting", "Menghubungkan")
                                      : t("Error", "Galat")}
                              </span>
                            )}
                            {profile.username && (
                              <span className="text-[10.5px] text-[var(--k3-text-secondary)]">
                                @{profile.username}
                              </span>
                            )}
                            {activeDesc?.version && activeDesc.version !== "0.0.0" && (
                              <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                                v{activeDesc.version}
                              </span>
                            )}
                            {activeDesc?.paused && (
                              <span className="font-mono text-[10px] font-semibold text-[#FF9829]">
                                {t("Bridge Paused", "Bridge Dijeda")}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--k3-text-secondary)]">
                            <span className="truncate">
                              {isActive ? (remoteState?.activeUrl ?? profile.url) : profile.url}
                            </span>
                            {profile.fallbackUrls.length > 0 && (
                              <span className="text-[10px] text-[var(--k3-text-tertiary)]">
                                +{profile.fallbackUrls.length} fallback
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {!isActive && (
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleActivate(profile.id)}
                            className="k3-cta-primary px-3 py-1.5 text-xs"
                          >
                            {busyAction === `activate:${profile.id}`
                              ? t("Connecting...", "Menghubungkan...")
                              : t("Connect & Use", "Hubungkan & Pakai")}
                          </button>
                        )}
                        {isActive && onOpenRemoteDesktop && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenRemoteDesktop();
                            }}
                            className="inline-flex items-center gap-1 rounded-[8px] border border-[#5E6AD2]/40 bg-[#5E6AD2]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#8A94E8] hover:bg-[#5E6AD2]/25"
                          >
                            <Monitor className="h-3.5 w-3.5" />
                            <span>{t("Open Screen", "Intip Layar")}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleProbe(profile.id)}
                          title={t("Test connection & latency", "Tes koneksi & latensi")}
                          className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px]"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${busyAction === `probe:${profile.id}` ? "animate-spin" : ""}`}
                          />
                          <span>{t("Test", "Tes")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => handleStartEditProfile(profile)}
                          title={t("Edit VPS profile details & routes", "Ubah detail & rute profil VPS")}
                          className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px]"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>{t("Edit", "Ubah")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handlePullBackup(profile)}
                          title={t(
                            `Download full SQLite DB + Vault Key + Workspace from this VPS and restore to ${localDeviceEn}`,
                            `Unduh seluruh SQLite DB + Kunci Vault + Workspace dari VPS ini dan pulihkan ke ${localDeviceId}`,
                          )}
                          className="inline-flex items-center gap-1 rounded-[8px] border border-[#2CE58B]/40 bg-[#2CE58B]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#2CE58B] hover:bg-[#2CE58B]/25"
                        >
                          <CloudDownload className="h-3.5 w-3.5" />
                          <span>
                            {busyAction === `pull:${profile.id}`
                              ? t("Pulling Backup...", "Menarik Backup...")
                              : isLocalMac
                                ? t("Pull Backup → Mac", "Tarik Backup → Mac")
                                : t("Pull Backup → Local", "Tarik Backup → Lokal")}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleRemove(profile.id)}
                          title={t("Remove saved profile", "Hapus profil tersimpan")}
                          className="rounded-[8px] border border-[var(--k3-border-subtle)] p-1.5 text-[var(--k3-text-tertiary)] hover:border-[#E5484D]/40 hover:bg-[#E5484D]/10 hover:text-[#E5484D]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {compat &&
                      !compat.versionCompatible &&
                      compat.versionWarningEn &&
                      compat.versionWarningId && (
                        <div className="rounded-[9px] border border-[#FF9829]/35 bg-[#FF9829]/10 px-3 py-1.5 text-[11px] text-[#FF9829]">
                          {t(compat.versionWarningEn, compat.versionWarningId)}
                        </div>
                      )}

                    {isActive && activeDiag && (status === "error" || activeDiag.isPaused) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-[#E5484D]/35 bg-[#E5484D]/10 px-3 py-2 text-[11px] text-[#E5484D]">
                        <span className="flex-1">{t(activeDiag.en, activeDiag.id)}</span>
                        {activeDiag.isRevokedOrUnauthorized && (
                          <button
                            type="button"
                            onClick={() => handlePromptReauthenticate(profile)}
                            className="k3-cta-primary shrink-0 px-2.5 py-1 text-[11px]"
                          >
                            {t("Sign In Again", "Masuk Ulang")}
                          </button>
                        )}
                      </div>
                    )}

                    {probe && (
                      <div
                        className={`rounded-[9px] border px-3 py-1.5 text-[11px] ${
                          probe.reachable
                            ? "border-[#2CE58B]/30 bg-[#2CE58B]/10 text-[#2CE58B]"
                            : "border-[#E5484D]/30 bg-[#E5484D]/10 text-[#E5484D]"
                        }`}
                      >
                        {probe.reachable
                          ? t(
                              `Reachable via ${probe.resolvedUrl} (${probe.latencyMs ?? 0} ms) · Mode: ${probe.descriptor?.mode ?? "vps"}${probe.descriptor?.version && probe.descriptor.version !== "0.0.0" ? ` · v${probe.descriptor.version}` : ""}`,
                              `Terjangkau lewat ${probe.resolvedUrl} (${probe.latencyMs ?? 0} ms) · Mode: ${probe.descriptor?.mode ?? "vps"}${probe.descriptor?.version && probe.descriptor.version !== "0.0.0" ? ` · v${probe.descriptor.version}` : ""}`,
                            )
                          : `${t("Unreachable:", "Tidak terjangkau:")} ${formatErr(probe.error ?? "Error")}`}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. Hybrid Mac Node (`Off` / `Scoped` / `Full Access`) + Monitor Mac via VPS */}
        {macNodeConfig && (
          <div className="k3-surface space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-[9px] border border-[var(--k3-border-subtle)] ${
                    activeMacNodeMode === "off"
                      ? "bg-[var(--k3-bg-pane)] text-[var(--k3-text-tertiary)]"
                      : activeMacNodeMode === "scoped"
                        ? "bg-[#2CE58B]/15 text-[#2CE58B]"
                        : "bg-[#FF9829]/15 text-[#FF9829]"
                  }`}
                >
                  {activeMacNodeMode === "full-access" ? (
                    <ShieldAlert className="h-4 w-4" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" />
                  )}
                </span>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
                      {t("Hybrid Mac Node Bridge", "Jembatan Hybrid Mac Node")}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-mono text-[10px] font-semibold ${
                        macNodeStatus?.connected
                          ? "text-[#2CE58B]"
                          : activeMacNodeMode !== "off"
                            ? "text-[#FF9829]"
                            : "text-[var(--k3-text-tertiary)]"
                      }`}
                    >
                      <K3StatusDot
                        tone={
                          macNodeStatus?.connected
                            ? "healthy"
                            : activeMacNodeMode !== "off"
                              ? "warning"
                              : "muted"
                        }
                      />
                      {macNodeStatus?.connected
                        ? t("Online to VPS", "Online ke VPS")
                        : activeMacNodeMode !== "off"
                          ? isLocalActive
                            ? t("Standby (Switch to VPS to bridge)", "Siaga (Aktif saat terhubung ke VPS)")
                            : t("Connecting...", "Menghubungkan...")
                          : t("Off", "Mati (Off)")}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--k3-text-secondary)]">
                    {t(
                      "Allow your 24/7 VPS agents & Mobile app (HP <-> VPS <-> Mac) to access this Mac while awake.",
                      "Izinkan agen VPS 24/7 & aplikasi HP (HP <-> VPS <-> Mac) mengakses Mac ini saat menyala.",
                    )}
                  </p>
                </div>
              </div>

              {activeMacNodeMode !== "off" && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleMacNodeKillSwitch()}
                  className="k3-cta-danger inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                >
                  <PowerOff className="h-3.5 w-3.5" />
                  <span>{t("1-Tap Kill-Switch", "Kill-Switch 1-Klik")}</span>
                </button>
              )}
            </div>

            {/* 3-level mode selector */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    id: "off" as const,
                    title: t("1. Off (Isolated)", "1. Off (Terisolasi)"),
                    desc: t(
                      "VPS cannot touch this Mac. 100% isolated.",
                      "VPS tidak bisa menyentuh Mac ini sama sekali.",
                    ),
                  },
                  {
                    id: "scoped" as const,
                    title: t("2. Scoped (Recommended)", "2. Scoped (Direkomendasikan)"),
                    desc: t(
                      "Only selected folders + Apple Apps, Computer Use & Monitor Relay.",
                      "Hanya folder pilihan + Apple Apps, Computer Use & Monitor Relay.",
                    ),
                  },
                  {
                    id: "full-access" as const,
                    title: t("3. Full Access (Guarded)", "3. Full Access (Terlindungi)"),
                    desc: t(
                      "Full Mac access with system-file & destructive shell guardrails.",
                      "Akses penuh Mac dengan proteksi file sistem & perintah berbahaya.",
                    ),
                  },
                ] as const
              ).map((item) => {
                const selected = activeMacNodeMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleSetMacNodeMode(item.id)}
                    className={`flex flex-col items-start rounded-[10px] border p-2.5 text-left transition ${
                      selected
                        ? item.id === "full-access"
                          ? "border-[#FF9829]/60 bg-[#FF9829]/15 text-[var(--k3-text-primary)]"
                          : item.id === "scoped"
                            ? "border-[#2CE58B]/60 bg-[#2CE58B]/15 text-[var(--k3-text-primary)]"
                            : "border-[var(--k3-border-strong)] bg-[var(--k3-bg-elevated)] text-[var(--k3-text-primary)]"
                        : "border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] text-[var(--k3-text-secondary)] hover:border-[var(--k3-border-strong)]"
                    }`}
                  >
                    <span className="text-xs font-semibold">{item.title}</span>
                    <span className="mt-1 text-[10.5px] leading-snug text-[var(--k3-text-secondary)]">
                      {item.desc}
                    </span>
                  </button>
                );
              })}
            </div>

            {activeMacNodeMode !== "off" && (
              <div className="space-y-3 border-t border-[var(--k3-border-subtle)] pt-3">
                {/* Scoped folders */}
                {activeMacNodeMode === "scoped" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-[var(--k3-text-secondary)]">
                        {t("Allowed Scoped Folders on This Mac", "Folder Mac yang Diizinkan (Scoped)")}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleAddScopedFolder()}
                        className="k3-cta-secondary inline-flex items-center gap-1 px-2 py-1 text-[10.5px]"
                      >
                        <FolderOpen className="h-3 w-3" />
                        <span>{t("Pick Folder...", "Pilih Folder...")}</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {macNodeConfig.scopedFolders.map((folder) => (
                        <span
                          key={folder}
                          className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] px-2 py-1 font-mono text-[10.5px] text-[var(--k3-text-primary)]"
                        >
                          <span className="max-w-[260px] truncate">{folder}</span>
                          <button
                            type="button"
                            aria-label={t(`Remove folder ${folder}`, `Hapus folder ${folder}`)}
                            onClick={() => void handleRemoveScopedFolder(folder)}
                            className="text-[var(--k3-text-tertiary)] hover:text-[#E5484D]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        aria-label={t("Scoped Mac folder path", "Jalur folder Mac terlingkup")}
                        value={newScopedFolderInput}
                        onChange={(e) => setNewScopedFolderInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (
                            e.key === "Enter" &&
                            !e.nativeEvent.isComposing &&
                            newScopedFolderInput.trim()
                          ) {
                            e.preventDefault();
                            void handleAddScopedFolder(newScopedFolderInput);
                          }
                        }}
                        placeholder="~/Projects"
                        className="k3-input flex-1 px-2.5 py-1 font-mono text-xs"
                      />
                      <button
                        type="button"
                        disabled={!newScopedFolderInput.trim()}
                        onClick={() => void handleAddScopedFolder(newScopedFolderInput)}
                        className="k3-cta-secondary px-3 py-1 text-xs disabled:opacity-50"
                      >
                        {t("Add Path", "Tambah Path")}
                      </button>
                    </div>
                  </div>
                )}

                {/* Capabilities & Anti-Prompt-Injection Policy */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-[10px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] p-2.5">
                    <div className="text-[11px] font-semibold text-[var(--k3-text-primary)]">
                      {t(
                        "External Bridge / Webhook Guardrail",
                        "Proteksi Trigger Eksternal (Bridge / Webhook)",
                      )}
                    </div>
                    <p className="mt-0.5 text-[10.5px] text-[var(--k3-text-secondary)]">
                      {t(
                        "When a turn originates from WhatsApp/Telegram/Webhook:",
                        "Saat perintah berasal dari WhatsApp/Telegram/Webhook:",
                      )}
                    </p>
                    <select
                      aria-label={t("External Bridge / Webhook Guardrail", "Proteksi Trigger Eksternal")}
                      value={macNodeConfig.externalPolicy}
                      onChange={(e) =>
                        void handleUpdateMacNode({
                          externalPolicy: e.target.value === "ask" ? "ask" : "block",
                        })
                      }
                      className="k3-input mt-1.5 w-full px-2 py-1 text-xs"
                    >
                      <option value="block">
                        {t("Auto-Block Mac Node (Safest)", "Blokir Otomatis Akses Mac (Paling Aman)")}
                      </option>
                      <option value="ask">
                        {t("Require Owner Approval First", "Wajib Minta Persetujuan Owner Dulu")}
                      </option>
                    </select>
                  </div>

                  <div className="space-y-2 rounded-[10px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] p-2.5 text-[11px] text-[var(--k3-text-primary)]">
                    <K3Checkbox
                      checked={macNodeConfig.allowRemoteDesktopRelay}
                      onChange={(checked) => void handleUpdateMacNode({ allowRemoteDesktopRelay: checked })}
                      label={t("Relay Monitor Mac to Phone (HP <-> VPS <-> Mac)", "Relay Monitor Mac ke HP")}
                      className="w-full justify-between flex-row-reverse text-[11px]"
                    />
                    <K3Checkbox
                      checked={macNodeConfig.allowComputerUse}
                      onChange={(checked) => void handleUpdateMacNode({ allowComputerUse: checked })}
                      label={t("Allow Mac Computer Use (GUI/Screen)", "Izinkan Computer Use Mac")}
                      className="w-full justify-between flex-row-reverse text-[11px]"
                    />
                    <K3Checkbox
                      checked={macNodeConfig.allowAppleAutomation}
                      onChange={(checked) => void handleUpdateMacNode({ allowAppleAutomation: checked })}
                      label={t("Allow Apple Apps (Notes/Calendar/Reminders)", "Izinkan Aplikasi Apple")}
                      className="w-full justify-between flex-row-reverse text-[11px]"
                    />
                  </div>
                </div>

                {/* Live Audit Log */}
                {macNodeStatus && macNodeStatus.recentAudit.length > 0 && (
                  <div className="space-y-1.5 rounded-[10px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)] p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="k3-eyebrow">
                        {t("Recent Mac Node Activity", "Log Aktivitas Mac Node Terbaru")} (
                        {macNodeStatus.recentAudit.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleClearMacNodeAudit()}
                        className="text-[10.5px] text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
                      >
                        {t("Clear", "Bersihkan")}
                      </button>
                    </div>
                    <div className="max-h-28 space-y-1 overflow-y-auto font-mono text-[10.5px]">
                      {macNodeStatus.recentAudit.slice(0, 10).map((entry) => (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between gap-2 text-[var(--k3-text-secondary)]"
                        >
                          <span className="truncate">
                            <span
                              className={
                                entry.status === "completed"
                                  ? "text-[#2CE58B]"
                                  : entry.status === "blocked"
                                    ? "text-[#FF9829]"
                                    : "text-[#E5484D]"
                              }
                            >
                              [{entry.status}]
                            </span>{" "}
                            {entry.summary}
                          </span>
                          <span className="shrink-0 text-[10px] text-[var(--k3-text-tertiary)]">
                            {entry.origin}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 4. Add / Edit / Login Remote VPS Form */}
        {showAddForm && (
          <div className="k3-surface space-y-3 p-4">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {editOnlyProfileId
                  ? t("Edit Remote VPS Profile", "Ubah Profil VPS Remote")
                  : t("Connect to Remote SapBot Server (VPS)", "Hubungkan ke Server SapBot Remote (VPS)")}
              </div>
              {!editOnlyProfileId && (
                <K3SegmentControl
                  value={connectTab}
                  onChange={setConnectTab}
                  options={[
                    { id: "credentials", label: t("Username & Password", "Username & Password") },
                    { id: "token", label: t("Token / Pairing Link", "Token / Tautan Pairing") },
                  ]}
                />
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const submitBlocked =
                  busyAction !== null ||
                  Boolean(draftTransportWarning) ||
                  !urlInput.trim() ||
                  (!editOnlyProfileId &&
                    connectTab === "credentials" &&
                    (!usernameInput.trim() || !passwordInput));
                if (submitBlocked) return;
                void (editOnlyProfileId ? handleSaveProfileEdit() : handleConnectSubmit());
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="server-switcher-label"
                    className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                  >
                    {t("Server Label (Optional)", "Nama Server (Opsional)")}
                  </label>
                  <input
                    id="server-switcher-label"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder={t("My Production VPS", "VPS Produksi Saya")}
                    className="k3-input w-full px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label
                    htmlFor="server-switcher-url"
                    className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                  >
                    {connectTab === "token"
                      ? t("Server URL or sapbot://pair Link", "URL Server atau Tautan sapbot://pair")
                      : t(
                          "Primary Server URL (HTTPS / Tailscale / IP)",
                          "URL Utama Server (HTTPS / Tailscale / IP)",
                        )}
                  </label>
                  <input
                    id="server-switcher-url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://bot.example.com"
                    className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              {editOnlyProfileId ? null : connectTab === "credentials" ? (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="server-switcher-username"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Owner Username", "Username Owner")}
                      </label>
                      <input
                        id="server-switcher-username"
                        value={usernameInput}
                        onChange={(e) => setUsernameInput(e.target.value)}
                        placeholder="owner"
                        className="k3-input w-full px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="server-switcher-password"
                        className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                      >
                        {t("Owner Password (min 8 chars)", "Password Owner (min 8 karakter)")}
                      </label>
                      <PasswordInput
                        id="server-switcher-password"
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder="••••••••"
                        className="k3-input w-full px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="server-switcher-bootstrap-token"
                      className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                    >
                      {t(
                        "Bootstrap Pairing Token (only required for first-time setup on a brand-new VPS)",
                        "Bootstrap Pairing Token (hanya wajib untuk setup pertama kali di VPS baru)",
                      )}
                    </label>
                    <PasswordInput
                      id="server-switcher-bootstrap-token"
                      value={pairingTokenInput}
                      onChange={(e) => setPairingTokenInput(e.target.value)}
                      placeholder={t(
                        "Run sapbot-server --print-pairing on VPS (leave blank if Owner account already exists)",
                        "Jalankan sapbot-server --print-pairing di VPS (kosongkan jika akun Owner sudah ada)",
                      )}
                      className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="server-switcher-token"
                    className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                  >
                    {t(
                      "Bearer Token (leave blank if pasting full sapbot://pair#token=... URL above)",
                      "Bearer Token (kosongkan jika sudah menempel tautan sapbot://pair#token=... di atas)",
                    )}
                  </label>
                  <PasswordInput
                    id="server-switcher-token"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="sapbot_dev_..."
                    className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="server-switcher-fallbacks"
                    className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                  >
                    {t(
                      "Fallback URLs (Optional, comma-separated e.g. Tailscale IP)",
                      "URL Cadangan / Fallback (Opsional, pisahkan koma mis. IP Tailscale)",
                    )}
                  </label>
                  <input
                    id="server-switcher-fallbacks"
                    value={fallbacksInput}
                    onChange={(e) => setFallbacksInput(e.target.value)}
                    placeholder="http://100.64.0.10:4820, http://192.168.1.50:4820"
                    className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label
                    htmlFor="server-switcher-admin-pin"
                    className="mb-1 block text-[11px] font-medium text-[var(--k3-text-secondary)]"
                  >
                    {t("Admin PIN (Optional)", "PIN Admin (Opsional)")}
                  </label>
                  <PasswordInput
                    id="server-switcher-admin-pin"
                    value={adminPinInput}
                    onChange={(e) => setAdminPinInput(e.target.value)}
                    placeholder="••••"
                    className="k3-input w-full px-3 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              {draftTransportWarning && (
                <div className="flex items-start gap-2 rounded-[10px] border border-[#E5484D]/35 bg-[#E5484D]/10 px-3 py-2 text-[11px] text-[#E5484D]">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{draftTransportWarning}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2 text-[11px] text-[var(--k3-text-secondary)]">
                  <span>{t("Route Failover:", "Mode Rute:")}</span>
                  <select
                    value={routeModeInput}
                    onChange={(e) => setRouteModeInput(e.target.value === "pinned" ? "pinned" : "auto")}
                    className="k3-input px-2 py-1 text-[11px]"
                  >
                    <option value="auto">{t("Auto Failover", "Otomatis (Auto Failover)")}</option>
                    <option value="pinned">{t("Pinned Primary URL", "Hanya URL Utama (Pinned)")}</option>
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  {editOnlyProfileId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditOnlyProfileId(null);
                        setShowAddForm(false);
                      }}
                      className="k3-cta-secondary px-3 py-2 text-xs"
                    >
                      {t("Cancel", "Batal")}
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={
                      busyAction !== null ||
                      Boolean(draftTransportWarning) ||
                      !urlInput.trim() ||
                      (!editOnlyProfileId &&
                        connectTab === "credentials" &&
                        (!usernameInput.trim() || !passwordInput))
                    }
                    className="k3-cta-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-50"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>
                      {editOnlyProfileId
                        ? busyAction === "save-profile"
                          ? t("Saving...", "Menyimpan...")
                          : t("Save Profile", "Simpan Profil")
                        : busyAction === "connect"
                          ? t("Connecting...", "Menghubungkan...")
                          : connectTab === "credentials"
                            ? t("Login & Connect VPS", "Login & Hubungkan VPS")
                            : t("Pair & Connect VPS", "Tautkan & Hubungkan VPS")}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}
      </div>
    </MotionDialog>
  );
}
