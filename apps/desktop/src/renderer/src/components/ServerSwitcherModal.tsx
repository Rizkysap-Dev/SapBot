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
import { MotionDialog } from "./MotionPrimitives.js";
import { PasswordInput } from "./PasswordInput.js";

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
          `Full portable backup from "${profile.name}" restored to Local Mac and activated.${skippedWarning}`,
          `Backup penuh dari "${profile.name}" berhasil dipulihkan ke Mac Lokal dan diaktifkan.${skippedWarning}`,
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
      panelClassName="sapbot-matte-panel relative flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Server className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              {t("Host & Remote VPS Switcher", `Pengalih Host ${localDeviceId} & VPS Remote`)}
            </h2>
            <p className="text-[11px] text-slate-400">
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
            className="flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
          >
            <Settings className="h-3.5 w-3.5" />
            <span>{t("Server Settings", "Pengaturan Server")}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Tutup")}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {errorMessage && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span className="flex-1">{errorMessage}</span>
          </div>
        )}

        {infoMessage && (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span className="flex-1">{infoMessage}</span>
          </div>
        )}

        {pullResult && (
          <div className="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs text-sky-100">
            <div className="font-semibold text-sky-300">
              {t(
                `Portable VPS Backup Restored to ${localDeviceEn}`,
                `Backup Portabel VPS Dipulihkan ke ${localDeviceId}`,
              )}
            </div>
            <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-300 sm:grid-cols-4">
              <div>
                {t("Agents", "Agen")}: <strong className="text-white">{pullResult.agentsCount}</strong>
              </div>
              <div>
                {t("Threads", "Utas")}: <strong className="text-white">{pullResult.threadsCount}</strong>
              </div>
              <div>
                {t("Vault Items", "Item Vault")}:{" "}
                <strong className="text-white">{pullResult.vaultItemsCount}</strong>
              </div>
              <div>
                {t("Workspace Files", "Berkas Workspace")}:{" "}
                <strong className="text-white">{pullResult.workspaceFilesCount}</strong>
              </div>
            </div>
            {pullResult.previousBackupPath && (
              <div className="truncate font-mono text-[10.5px] text-slate-400">
                {t("Previous local DB saved at:", "DB lokal sebelumnya diamankan di:")}{" "}
                {pullResult.previousBackupPath}
              </div>
            )}
          </div>
        )}

        {/* 1. Local Mac Card */}
        <div
          className={`rounded-2xl border p-3.5 transition ${
            isLocalActive
              ? "border-emerald-500/50 bg-emerald-500/10"
              : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-emerald-400">
                <Laptop className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs font-semibold text-slate-100">{localComputerName}</span>
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                    {isLocalMac
                      ? t("This Mac · Local", "Mac Ini · Lokal")
                      : t("This Computer · Local", "Komputer Ini · Lokal")}
                  </span>
                  {isLocalActive && (
                    <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      {t("Active", "Aktif")}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                  {bridgeInfo?.lanUrls?.[0] ?? `http://127.0.0.1:${bridgeInfo?.port ?? 4820}`}
                </div>
              </div>
            </div>
            {!isLocalActive && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleActivate("local")}
                className="sapbot-linear-cta shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold"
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
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
            >
              <Plus className="h-3 w-3" />
              <span>
                {showAddForm ? t("Hide Form", "Tutup Form") : t("Add Remote VPS", "Tambah VPS Remote")}
              </span>
            </button>
          </div>

          {profiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/50 px-3 py-2">
              <span className="text-[11px] text-slate-400">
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
                className="w-full rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1 text-xs text-slate-200 placeholder:text-slate-500 focus:border-zinc-500 focus:outline-none"
              />
            </div>
          )}

          {profiles.length === 0 && !showAddForm && (
            <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400">
              {t(
                "No Remote VPS configured yet. Click 'Add Remote VPS' to connect your 24/7 server.",
                "Belum ada VPS Remote yang disimpan. Klik 'Tambah VPS Remote' untuk menghubungkan server 24/7 Anda.",
              )}
            </div>
          )}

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
                className={`space-y-2.5 rounded-2xl border p-3.5 transition ${
                  isActive
                    ? "border-sky-500/50 bg-sky-500/10"
                    : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-800 text-sky-400">
                      <Globe className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-slate-100">{profile.name}</span>
                        <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                          VPS
                        </span>
                        {isActive && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              status === "connected"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : status === "error"
                                  ? "bg-rose-500/20 text-rose-300"
                                  : "bg-amber-500/20 text-amber-300"
                            }`}
                          >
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
                          <span className="text-[10.5px] text-slate-400">@{profile.username}</span>
                        )}
                        {activeDesc?.version && activeDesc.version !== "0.0.0" && (
                          <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                            v{activeDesc.version}
                          </span>
                        )}
                        {activeDesc?.paused && (
                          <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                            {t("Bridge Paused", "Bridge Dijeda")}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                        <span className="truncate">
                          {isActive ? (remoteState?.activeUrl ?? profile.url) : profile.url}
                        </span>
                        {profile.fallbackUrls.length > 0 && (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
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
                        className="sapbot-linear-cta rounded-xl px-3 py-1.5 text-xs font-semibold"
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
                        className="inline-flex items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25"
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
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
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
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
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
                      className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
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
                      className="rounded-xl border border-slate-800 p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {compat &&
                  !compat.versionCompatible &&
                  compat.versionWarningEn &&
                  compat.versionWarningId && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
                      {t(compat.versionWarningEn, compat.versionWarningId)}
                    </div>
                  )}

                {isActive && activeDiag && (status === "error" || activeDiag.isPaused) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                    <span className="flex-1">{t(activeDiag.en, activeDiag.id)}</span>
                    {activeDiag.isRevokedOrUnauthorized && (
                      <button
                        type="button"
                        onClick={() => handlePromptReauthenticate(profile)}
                        className="sapbot-linear-cta shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                      >
                        {t("Sign In Again", "Masuk Ulang")}
                      </button>
                    )}
                  </div>
                )}

                {probe && (
                  <div
                    className={`rounded-xl border px-3 py-1.5 text-[11px] ${
                      probe.reachable
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                        : "border-rose-500/30 bg-rose-500/10 text-rose-200"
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

        {/* 3. Hybrid Mac Node (`Off` / `Scoped` / `Full Access`) + Monitor Mac via VPS */}
        {macNodeConfig && (
          <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                    activeMacNodeMode === "off"
                      ? "bg-slate-800 text-slate-400"
                      : activeMacNodeMode === "scoped"
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-amber-500/15 text-amber-400"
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
                    <span className="text-xs font-semibold text-slate-100">
                      {t("Hybrid Mac Node Bridge", "Jembatan Hybrid Mac Node")}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        macNodeStatus?.connected
                          ? "bg-emerald-500/20 text-emerald-300"
                          : activeMacNodeMode !== "off"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {macNodeStatus?.connected
                        ? t("Online to VPS", "Online ke VPS")
                        : activeMacNodeMode !== "off"
                          ? isLocalActive
                            ? t("Standby (Switch to VPS to bridge)", "Siaga (Aktif saat terhubung ke VPS)")
                            : t("Connecting...", "Menghubungkan...")
                          : t("Off", "Mati (Off)")}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {t(
                      "Allow your 24/7 VPS agents & Mobile app (HP ⇄ VPS ⇄ Mac) to access this Mac while awake.",
                      "Izinkan agen VPS 24/7 & aplikasi HP (HP ⇄ VPS ⇄ Mac) mengakses Mac ini saat menyala.",
                    )}
                  </p>
                </div>
              </div>

              {activeMacNodeMode !== "off" && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleMacNodeKillSwitch()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/50 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/30"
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
                    className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                      selected
                        ? item.id === "full-access"
                          ? "border-amber-500/60 bg-amber-500/15 text-amber-100"
                          : item.id === "scoped"
                            ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-100"
                            : "border-slate-600 bg-slate-800/90 text-slate-100"
                        : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <span className="text-xs font-semibold">{item.title}</span>
                    <span className="mt-1 text-[10.5px] leading-snug text-slate-400">{item.desc}</span>
                  </button>
                );
              })}
            </div>

            {activeMacNodeMode !== "off" && (
              <div className="space-y-3 border-t border-slate-800/80 pt-3">
                {/* Scoped folders */}
                {activeMacNodeMode === "scoped" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-300">
                        {t("Allowed Scoped Folders on This Mac", "Folder Mac yang Diizinkan (Scoped)")}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleAddScopedFolder()}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[10.5px] font-medium text-slate-200 hover:bg-slate-700"
                      >
                        <FolderOpen className="h-3 w-3" />
                        <span>{t("Pick Folder...", "Pilih Folder...")}</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {macNodeConfig.scopedFolders.map((folder) => (
                        <span
                          key={folder}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950 px-2 py-1 font-mono text-[10.5px] text-slate-200"
                        >
                          <span className="max-w-[260px] truncate">{folder}</span>
                          <button
                            type="button"
                            onClick={() => void handleRemoveScopedFolder(folder)}
                            className="text-slate-400 hover:text-rose-300"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-1.5">
                      <input
                        value={newScopedFolderInput}
                        onChange={(e) => setNewScopedFolderInput(e.target.value)}
                        placeholder="~/Projects"
                        className="sapbot-matte-card flex-1 rounded-xl border px-2.5 py-1 font-mono text-xs text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={!newScopedFolderInput.trim()}
                        onClick={() => void handleAddScopedFolder(newScopedFolderInput)}
                        className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 disabled:opacity-50"
                      >
                        {t("Add Path", "Tambah Path")}
                      </button>
                    </div>
                  </div>
                )}

                {/* Capabilities & Anti-Prompt-Injection Policy */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
                    <div className="text-[11px] font-semibold text-slate-200">
                      {t(
                        "External Bridge / Webhook Guardrail",
                        "Proteksi Trigger Eksternal (Bridge / Webhook)",
                      )}
                    </div>
                    <p className="mt-0.5 text-[10.5px] text-slate-400">
                      {t(
                        "When a turn originates from WhatsApp/Telegram/Webhook:",
                        "Saat perintah berasal dari WhatsApp/Telegram/Webhook:",
                      )}
                    </p>
                    <select
                      value={macNodeConfig.externalPolicy}
                      onChange={(e) =>
                        void handleUpdateMacNode({
                          externalPolicy: e.target.value === "ask" ? "ask" : "block",
                        })
                      }
                      className="sapbot-matte-card mt-1.5 w-full rounded-lg border px-2 py-1 text-xs text-slate-200"
                    >
                      <option value="block">
                        {t("Auto-Block Mac Node (Safest)", "Blokir Otomatis Akses Mac (Paling Aman)")}
                      </option>
                      <option value="ask">
                        {t("Require Owner Approval First", "Wajib Minta Persetujuan Owner Dulu")}
                      </option>
                    </select>
                  </div>

                  <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 text-[11px] text-slate-200">
                    <label className="flex items-center justify-between gap-2">
                      <span>
                        {t("Relay Monitor Mac to Phone (HP ⇄ VPS ⇄ Mac)", "Relay Monitor Mac ke HP")}
                      </span>
                      <input
                        type="checkbox"
                        checked={macNodeConfig.allowRemoteDesktopRelay}
                        onChange={(e) =>
                          void handleUpdateMacNode({ allowRemoteDesktopRelay: e.target.checked })
                        }
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>{t("Allow Mac Computer Use (GUI/Screen)", "Izinkan Computer Use Mac")}</span>
                      <input
                        type="checkbox"
                        checked={macNodeConfig.allowComputerUse}
                        onChange={(e) => void handleUpdateMacNode({ allowComputerUse: e.target.checked })}
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span>
                        {t("Allow Apple Apps (Notes/Calendar/Reminders)", "Izinkan Aplikasi Apple")}
                      </span>
                      <input
                        type="checkbox"
                        checked={macNodeConfig.allowAppleAutomation}
                        onChange={(e) => void handleUpdateMacNode({ allowAppleAutomation: e.target.checked })}
                      />
                    </label>
                  </div>
                </div>

                {/* Live Audit Log */}
                {macNodeStatus && macNodeStatus.recentAudit.length > 0 && (
                  <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                        {t("Recent Mac Node Activity", "Log Aktivitas Mac Node Terbaru")} (
                        {macNodeStatus.recentAudit.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleClearMacNodeAudit()}
                        className="text-[10.5px] text-slate-400 hover:text-slate-200"
                      >
                        {t("Clear", "Bersihkan")}
                      </button>
                    </div>
                    <div className="max-h-28 space-y-1 overflow-y-auto font-mono text-[10.5px]">
                      {macNodeStatus.recentAudit.slice(0, 10).map((entry) => (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between gap-2 text-slate-300"
                        >
                          <span className="truncate">
                            <span
                              className={
                                entry.status === "completed"
                                  ? "text-emerald-400"
                                  : entry.status === "blocked"
                                    ? "text-amber-400"
                                    : "text-rose-400"
                              }
                            >
                              [{entry.status}]
                            </span>{" "}
                            {entry.summary}
                          </span>
                          <span className="shrink-0 text-[10px] text-slate-500">{entry.origin}</span>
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
          <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-200">
                {editOnlyProfileId
                  ? t("Edit Remote VPS Profile", "Ubah Profil VPS Remote")
                  : t("Connect to Remote SapBot Server (VPS)", "Hubungkan ke Server SapBot Remote (VPS)")}
              </div>
              {!editOnlyProfileId && (
                <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setConnectTab("credentials")}
                    className={`rounded-lg px-2.5 py-1 font-medium transition ${
                      connectTab === "credentials"
                        ? "bg-slate-800 text-slate-100"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {t("Username & Password", "Username & Password")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConnectTab("token")}
                    className={`rounded-lg px-2.5 py-1 font-medium transition ${
                      connectTab === "token"
                        ? "bg-slate-800 text-slate-100"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {t("Token / Pairing Link", "Token / Tautan Pairing")}
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="server-switcher-label"
                  className="mb-1 block text-[11px] font-medium text-slate-400"
                >
                  {t("Server Label (Optional)", "Nama Server (Opsional)")}
                </label>
                <input
                  id="server-switcher-label"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder={t("My Production VPS", "VPS Produksi Saya")}
                  className="sapbot-matte-card w-full rounded-xl border px-3 py-1.5 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="server-switcher-url"
                  className="mb-1 block text-[11px] font-medium text-slate-400"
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
                  className="sapbot-matte-card w-full rounded-xl border px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

            {editOnlyProfileId ? null : connectTab === "credentials" ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="server-switcher-username"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    {t("Owner Username", "Username Owner")}
                  </label>
                  <input
                    id="server-switcher-username"
                    value={usernameInput}
                    onChange={(e) => setUsernameInput(e.target.value)}
                    placeholder="owner"
                    className="sapbot-matte-card w-full rounded-xl border px-3 py-1.5 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="server-switcher-password"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    {t("Owner Password (min 8 chars)", "Password Owner (min 8 karakter)")}
                  </label>
                  <PasswordInput
                    id="server-switcher-password"
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="••••••••"
                    className="sapbot-matte-card w-full rounded-xl border px-3 py-1.5 text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="server-switcher-token"
                  className="mb-1 block text-[11px] font-medium text-slate-400"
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
                  className="sapbot-matte-card w-full rounded-xl border px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="server-switcher-fallbacks"
                  className="mb-1 block text-[11px] font-medium text-slate-400"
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
                  className="sapbot-matte-card w-full rounded-xl border px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="server-switcher-admin-pin"
                  className="mb-1 block text-[11px] font-medium text-slate-400"
                >
                  {t("Admin PIN (Optional)", "PIN Admin (Opsional)")}
                </label>
                <PasswordInput
                  id="server-switcher-admin-pin"
                  value={adminPinInput}
                  onChange={(e) => setAdminPinInput(e.target.value)}
                  placeholder="••••"
                  className="sapbot-matte-card w-full rounded-xl border px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

            {draftTransportWarning && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>{draftTransportWarning}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span>{t("Route Failover:", "Mode Rute:")}</span>
                <select
                  value={routeModeInput}
                  onChange={(e) => setRouteModeInput(e.target.value === "pinned" ? "pinned" : "auto")}
                  className="sapbot-matte-card rounded-lg border px-2 py-1 text-[11px] text-slate-200"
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
                    className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={
                    busyAction !== null ||
                    Boolean(draftTransportWarning) ||
                    !urlInput.trim() ||
                    (!editOnlyProfileId &&
                      connectTab === "credentials" &&
                      (!usernameInput.trim() || !passwordInput))
                  }
                  onClick={() => void (editOnlyProfileId ? handleSaveProfileEdit() : handleConnectSubmit())}
                  className="sapbot-linear-cta inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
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
          </div>
        )}
      </div>
    </MotionDialog>
  );
}
