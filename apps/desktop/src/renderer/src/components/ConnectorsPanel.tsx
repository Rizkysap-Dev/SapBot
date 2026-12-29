import {
  type AppleAppQueryResult,
  type BitwardenConnectorStatus,
  type ComposioConnectorStatus,
  type ConnectorVaultEntry,
  type GitHubConnectorStatus,
  type GitHubDeviceFlowState,
  type GitHubIssueOrPr,
  type GitHubRepoSummary,
  GOOGLE_WORKSPACE_CALENDAR_DRIVE_SCOPES,
  GOOGLE_WORKSPACE_FULL_SCOPES,
  GOOGLE_WORKSPACE_READ_ONLY_SCOPES,
  type GoogleWorkspaceConnectorStatus,
  isGitHubConnectorConnected,
  type LinkedInConnectorStatus,
  type OnePasswordConnectorStatus,
  type ProtonPassConnectorStatus,
} from "@sapbot/contracts";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Unlink,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n.js";
import { BrandIcon } from "./BrandIcon.js";
import { OAuthConnectorCard } from "./OAuthConnectorCard.js";
import { PasswordInput } from "./PasswordInput.js";

interface ConnectorsPanelProps {
  isRemote?: boolean;
  macNodeConnected?: boolean;
  macNodeAppleAllowed?: boolean;
  onNotify?: (message: string) => void;
}

export function ConnectorsPanel({
  isRemote = false,
  macNodeConnected = false,
  macNodeAppleAllowed = false,
  onNotify,
}: ConnectorsPanelProps) {
  const { t } = useI18n();
  const [ghStatus, setGhStatus] = useState<GitHubConnectorStatus | null>(null);
  const [ghToken, setGhToken] = useState("");
  const [ghShowManualPat, setGhShowManualPat] = useState(false);
  const [ghDeviceFlow, setGhDeviceFlow] = useState<GitHubDeviceFlowState | null>(null);
  const [ghFlowBusy, setGhFlowBusy] = useState(false);
  const [ghRepos, setGhRepos] = useState<GitHubRepoSummary[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [ghIssues, setGhIssues] = useState<GitHubIssueOrPr[]>([]);

  const [opStatus, setOpStatus] = useState<OnePasswordConnectorStatus | null>(null);
  const [opToken, setOpToken] = useState("");
  const [opLogins, setOpLogins] = useState<ConnectorVaultEntry[]>([]);

  const [bwStatus, setBwStatus] = useState<BitwardenConnectorStatus | null>(null);
  const [bwServerUrl, setBwServerUrl] = useState("https://vault.bitwarden.com");
  const [bwEmail, setBwEmail] = useState("");
  const [bwPassword, setBwPassword] = useState("");
  const [bwTwoFactorMethod, setBwTwoFactorMethod] = useState<"authenticator" | "email" | "yubikey">(
    "authenticator",
  );
  const [bwTwoFactorCode, setBwTwoFactorCode] = useState("");
  const [bwSessionKey, setBwSessionKey] = useState("");
  const [bwShowManualSession, setBwShowManualSession] = useState(false);
  const [bwBusy, setBwBusy] = useState(false);
  const [bwLogins, setBwLogins] = useState<ConnectorVaultEntry[]>([]);

  const [ppStatus, setPpStatus] = useState<ProtonPassConnectorStatus | null>(null);
  const [ppLogins, setPpLogins] = useState<ConnectorVaultEntry[]>([]);

  const [composioStatus, setComposioStatus] = useState<ComposioConnectorStatus | null>(null);
  const [composioKey, setComposioKey] = useState("");

  const [googleStatus, setGoogleStatus] = useState<GoogleWorkspaceConnectorStatus | null>(null);
  const [linkedInStatus, setLinkedInStatus] = useState<LinkedInConnectorStatus | null>(null);

  const [appleApp, setAppleApp] = useState<
    "Mail" | "Calendar" | "Contacts" | "Reminders" | "Notes" | "Safari"
  >("Calendar");
  const [appleQuery, setAppleQuery] = useState("");
  const [appleResult, setAppleResult] = useState<AppleAppQueryResult | null>(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [gh, op, bw, pp, comp, gw, li] = await Promise.all([
        window.sapbot.getGitHubConnectorStatus(),
        window.sapbot.getOnePasswordStatus(),
        window.sapbot.getBitwardenStatus(),
        window.sapbot.getProtonPassStatus(),
        window.sapbot.getComposioStatus(),
        window.sapbot.getGoogleWorkspaceStatus(),
        window.sapbot.getLinkedInStatus(),
      ]);
      setGhStatus(gh);
      setOpStatus(op);
      setBwStatus(bw);
      setPpStatus(pp);
      setComposioStatus(comp);
      setGoogleStatus(gw);
      setLinkedInStatus(li);
      if (isGitHubConnectorConnected(gh)) {
        const repos = await window.sapbot.listGitHubRepos().catch(() => []);
        setGhRepos(repos);
      } else {
        setGhRepos([]);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t("Failed to refresh connector status.", "Gagal menyegarkan status konektor."),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (ghDeviceFlow?.status !== "pending") return;
    let cancelled = false;
    const timer = setInterval(() => {
      void window.sapbot
        .getGitHubDeviceFlow(ghDeviceFlow.flowId)
        .then(async (latest) => {
          if (cancelled || !latest) return;
          setGhDeviceFlow(latest);
          if (latest.status === "completed") {
            setGhFlowBusy(false);
            await loadAll();
            onNotify?.(t("GitHub connected via browser!", "GitHub terhubung lewat browser!"));
          } else if (latest.status === "failed" || latest.status === "cancelled") {
            setGhFlowBusy(false);
            if (latest.error) setErrorMsg(latest.error);
          }
        })
        .catch(() => {});
    }, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [ghDeviceFlow, loadAll, onNotify, t]);

  const handleLoadRepoIssues = async (repoFullName: string) => {
    setSelectedRepo(repoFullName);
    setErrorMsg(null);
    try {
      const items = await window.sapbot.listGitHubIssues(repoFullName);
      setGhIssues(items);
    } catch (err) {
      setGhIssues([]);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t("Failed to load repository issues.", "Gagal memuat issue repositori."),
      );
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[var(--k3-text-primary)]">
            {t("Enterprise Connectors & External Vaults", "Konektor Enterprise & Brankas Eksternal")}
          </h3>
          <p className="text-xs text-[var(--k3-text-secondary)]">
            {t(
              "Connect GitHub repositories/PRs alongside 1Password and Bitwarden for browser credential autofill.",
              "Hubungkan repositori/PR GitHub bersama 1Password dan Bitwarden untuk pengisian otomatis kredensial browser.",
            )}
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadAll()}
          className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {t("Refresh Status", "Segarkan Status")}
        </button>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-[#F05252]/40 bg-[#F05252]/10 px-3.5 py-2 text-xs text-[#F05252]"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="shrink-0 text-[11px] font-medium hover:underline"
          >
            {t("Dismiss", "Tutup")}
          </button>
        </div>
      ) : null}

      {/* 1. GitHub Connector */}
      <div className="k3-pane space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <BrandIcon name="github" size="sm" />
            <span className="text-xs font-semibold text-[var(--k3-text-primary)]">
              GitHub (gh CLI + PAT API)
            </span>
            {isGitHubConnectorConnected(ghStatus) ? (
              <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-medium text-[#2CE58B]">
                <CheckCircle2 className="h-3 w-3" />
                {ghStatus?.login ? `@${ghStatus.login}` : t("Connected", "Terhubung")} ·{" "}
                {ghStatus?.reposCount ?? 0} repo
              </span>
            ) : ghStatus?.reconnectRequired || ghStatus?.patConfigured ? (
              <span className="font-mono text-[10.5px] text-amber-300">
                ·{" "}
                {ghStatus.authState === "expired"
                  ? t("Token expired", "Token kedaluwarsa")
                  : t("Reconnect required", "Perlu hubungkan ulang")}
              </span>
            ) : (
              <span className="font-mono text-[10.5px] text-[var(--k3-text-tertiary)]">
                · {t("Not connected", "Belum terhubung")}{" "}
                {ghStatus?.cliAvailable ? `(gh ${ghStatus.cliVersion ?? t("installed", "terpasang")})` : ""}
              </span>
            )}
          </div>
          {isGitHubConnectorConnected(ghStatus) || ghStatus?.patConfigured ? (
            <button
              type="button"
              onClick={async () => {
                setErrorMsg(null);
                try {
                  await window.sapbot.disconnectGitHubConnector();
                  await loadAll();
                  onNotify?.(t("GitHub disconnected.", "GitHub diputus."));
                } catch (err) {
                  setErrorMsg(
                    err instanceof Error
                      ? err.message
                      : t("Failed to disconnect GitHub.", "Gagal memutuskan GitHub."),
                  );
                }
              }}
              className="k3-cta-danger inline-flex items-center gap-1 px-2.5 py-1 text-[11px]"
            >
              <Unlink className="h-3 w-3" />
              {t("Disconnect", "Putuskan")}
            </button>
          ) : null}
        </div>

        <div className="space-y-2.5">
          {ghStatus?.error ? (
            <div
              role="alert"
              className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100"
            >
              {ghStatus.error}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={ghFlowBusy}
              onClick={async () => {
                setErrorMsg(null);
                setGhFlowBusy(true);
                try {
                  const flow = await window.sapbot.startGitHubDeviceFlow();
                  setGhDeviceFlow(flow);
                  if (flow.userCode && navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(flow.userCode).catch(() => {});
                  }
                  await window.sapbot.openExternalUrl(flow.verificationUri).catch(() => {});
                } catch (err) {
                  setGhFlowBusy(false);
                  setErrorMsg(
                    err instanceof Error
                      ? err.message
                      : t("Failed to start GitHub browser sign-in.", "Gagal memulai login browser GitHub."),
                  );
                }
              }}
              className="k3-cta-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs disabled:opacity-60"
            >
              {ghFlowBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ExternalLink className="h-3.5 w-3.5" />
              )}
              <span>
                {isGitHubConnectorConnected(ghStatus) || ghStatus?.patConfigured
                  ? t("Reconnect GitHub with Browser", "Hubungkan Ulang GitHub via Browser")
                  : t("Login GitHub with Browser", "Login GitHub via Browser")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setGhShowManualPat((prev) => !prev)}
              className="k3-cta-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px]"
            >
              <KeyRound className="h-3 w-3" />
              <span>{t("Manual PAT", "PAT Manual")}</span>
            </button>
          </div>

          {ghDeviceFlow && ghDeviceFlow.status === "pending" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-500/35 bg-sky-500/10 p-3 text-xs">
              <div className="space-y-1">
                <div className="font-semibold text-sky-100">
                  {t("Approve sign-in on GitHub", "Setujui login di GitHub")}
                </div>
                <p className="text-[11px] text-sky-200/80">
                  {ghDeviceFlow.userCode
                    ? t(
                        "Enter this one-time code on github.com/login/device (copied automatically if permitted):",
                        "Masukkan kode sekali pakai ini di github.com/login/device (otomatis disalin):",
                      )
                    : t(
                        "Complete authorization in the opened GitHub tab.",
                        "Selesaikan otorisasi di tab GitHub yang terbuka.",
                      )}
                </p>
                {ghDeviceFlow.userCode ? (
                  <div className="inline-flex items-center gap-2 rounded-md border border-sky-400/40 bg-[var(--k3-bg-elevated)] px-3 py-1 font-mono text-sm font-bold tracking-widest text-[color:var(--k3-text-primary)]">
                    <span>{ghDeviceFlow.userCode}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(ghDeviceFlow.userCode ?? "");
                        onNotify?.(t("Code copied.", "Kode disalin."));
                      }}
                      className="text-sky-300 hover:text-white"
                      aria-label={t("Copy device code", "Salin kode")}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void window.sapbot.openExternalUrl(ghDeviceFlow.verificationUri)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/20 px-2.5 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/30"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>{t("Open GitHub", "Buka GitHub")}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await window.sapbot.cancelGitHubDeviceFlow(ghDeviceFlow.flowId).catch(() => {});
                    setGhDeviceFlow(null);
                    setGhFlowBusy(false);
                  }}
                  className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px]"
                >
                  {t("Cancel", "Batal")}
                </button>
              </div>
            </div>
          ) : null}

          {ghShowManualPat ? (
            <div className="flex flex-wrap gap-2 sm:flex-nowrap">
              <PasswordInput
                wrapperClassName="min-w-0 flex-1"
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
                aria-label={t("GitHub Personal Access Token", "Token Akses Pribadi GitHub")}
                placeholder={t(
                  "GitHub Personal Access Token (ghp_... or github_pat_...)",
                  "Token Akses Pribadi GitHub (ghp_... atau github_pat_...)",
                )}
                className="k3-input w-full rounded-lg px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!ghToken.trim()) {
                    setErrorMsg(t("Enter a GitHub PAT first.", "Masukkan PAT GitHub terlebih dahulu."));
                    return;
                  }
                  setErrorMsg(null);
                  try {
                    const status = await window.sapbot.connectGitHubConnector(ghToken.trim());
                    setGhStatus(status);
                    setGhToken("");
                    setGhShowManualPat(false);
                    await loadAll();
                    onNotify?.(
                      status.login
                        ? t(
                            `Connected GitHub as @${status.login}`,
                            `GitHub terhubung sebagai @${status.login}`,
                          )
                        : t("Saved GitHub PAT.", "PAT GitHub tersimpan."),
                    );
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error
                        ? err.message
                        : t("Failed to connect GitHub PAT.", "Gagal menghubungkan PAT GitHub."),
                    );
                  }
                }}
                className="k3-cta-secondary shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
              >
                {t("Connect PAT", "Hubungkan PAT")}
              </button>
            </div>
          ) : null}
        </div>

        {ghRepos.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 pt-1 lg:grid-cols-2">
            <div className="k3-surface max-h-44 space-y-1.5 overflow-y-auto rounded-lg p-2">
              {ghRepos.map((repo) => (
                <button
                  key={repo.fullName}
                  type="button"
                  onClick={() => void handleLoadRepoIssues(repo.fullName)}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition ${
                    selectedRepo === repo.fullName
                      ? "sapbot-active-row font-medium"
                      : "k3-row-hover text-[color:var(--k3-text-primary)]"
                  }`}
                >
                  <span className="truncate font-mono">{repo.fullName}</span>
                  <span className="text-[10px] text-[color:var(--k3-text-tertiary)]">
                    {repo.private ? t("private", "privat") : t("public", "publik")} · {repo.defaultBranch}
                  </span>
                </button>
              ))}
            </div>
            <div className="k3-surface max-h-44 space-y-1.5 overflow-y-auto rounded-lg p-2">
              <div className="text-[10px] font-semibold uppercase text-[color:var(--k3-text-secondary)]">
                {selectedRepo
                  ? t(`Issues & PRs — ${selectedRepo}`, `Issue & PR — ${selectedRepo}`)
                  : t("Select a repo to view Issues & PRs", "Pilih repo untuk melihat Issue & PR")}
              </div>
              {ghIssues.map((issue) => (
                <div
                  key={issue.number}
                  className="k3-elevated flex items-center justify-between gap-2 rounded px-2.5 py-1.5 text-[11px]"
                >
                  <div className="min-w-0">
                    <span className="mr-1.5 font-mono text-[color:var(--k3-text-secondary)]">
                      {issue.isPr ? "PR" : "Issue"} #{issue.number}
                    </span>
                    <span className="truncate text-[color:var(--k3-text-primary)]">{issue.title}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void window.sapbot.openExternalUrl(issue.url).catch((err) => {
                        setErrorMsg(
                          err instanceof Error
                            ? err.message
                            : t("Failed to open link in browser.", "Gagal membuka tautan di browser."),
                        );
                      })
                    }
                    aria-label={t(`Open #${issue.number} in browser`, `Buka #${issue.number} di browser`)}
                    className="shrink-0 text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
                  >
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* 2. 1Password Connector */}
      <div className="k3-surface space-y-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BrandIcon name="1password" size="sm" />
            <span className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
              {t("1Password (op CLI / Service Account)", "1Password (op CLI / Akun Layanan)")}
            </span>
            {opStatus?.serviceAccountConfigured || (opStatus?.accounts?.length ?? 0) > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                {t(`${opStatus?.itemCount ?? 0} logins ready`, `${opStatus?.itemCount ?? 0} login siap`)}
              </span>
            ) : (
              <span className="k3-elevated rounded-full px-2 py-0.5 text-[10px] text-[color:var(--k3-text-secondary)]">
                {opStatus?.cliAvailable
                  ? t(
                      `op ${opStatus.cliVersion ?? ""} detected`,
                      `op ${opStatus.cliVersion ?? ""} terdeteksi`,
                    )
                  : t("op CLI not installed", "op CLI belum terpasang")}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setErrorMsg(null);
                try {
                  const items = await window.sapbot.listOnePasswordLogins();
                  setOpLogins(items);
                } catch (err) {
                  setErrorMsg(
                    err instanceof Error
                      ? err.message
                      : t("Failed to list 1Password logins.", "Gagal memuat daftar login 1Password."),
                  );
                }
              }}
              className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px] hover:border-emerald-500/50"
            >
              {t("Preview Logins", "Pratinjau Login")}
            </button>
            {opStatus?.serviceAccountConfigured ? (
              <button
                type="button"
                onClick={async () => {
                  setErrorMsg(null);
                  try {
                    const st = await window.sapbot.disconnectOnePassword();
                    setOpStatus(st);
                    setOpLogins([]);
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error
                        ? err.message
                        : t("Failed to disconnect 1Password.", "Gagal memutuskan 1Password."),
                    );
                  }
                }}
                className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] text-rose-300"
              >
                {t("Disconnect", "Putuskan")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 sm:flex-nowrap">
          <PasswordInput
            wrapperClassName="min-w-0 flex-1"
            value={opToken}
            onChange={(e) => setOpToken(e.target.value)}
            aria-label={t("1Password Service Account Token", "Token Akun Layanan 1Password")}
            placeholder="OP_SERVICE_ACCOUNT_TOKEN (ops_...)"
            className="k3-input w-full rounded-lg px-3 py-1.5 font-mono text-xs"
          />
          <button
            type="button"
            onClick={async () => {
              if (!opToken.trim()) {
                setErrorMsg(t("Enter a 1Password token first.", "Masukkan token 1Password terlebih dahulu."));
                return;
              }
              setErrorMsg(null);
              try {
                const status = await window.sapbot.connectOnePassword(opToken.trim());
                setOpStatus(status);
                setOpToken("");
                onNotify?.(t("1Password service account connected.", "Akun layanan 1Password terhubung."));
              } catch (err) {
                setErrorMsg(
                  err instanceof Error
                    ? err.message
                    : t("Failed to connect 1Password.", "Gagal menghubungkan 1Password."),
                );
              }
            }}
            className="shrink-0 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400"
          >
            {t("Connect 1Password", "Hubungkan 1Password")}
          </button>
        </div>

        {opLogins.length > 0 ? (
          <div className="k3-surface max-h-32 space-y-1 overflow-y-auto rounded-lg p-2 text-[11px]">
            {opLogins.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between text-[color:var(--k3-text-primary)]"
              >
                <span className="font-medium">{entry.title}</span>
                <span className="font-mono text-[color:var(--k3-text-secondary)]">
                  {entry.username || entry.domain}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* 3. Bitwarden Connector */}
      <div className="k3-surface space-y-3 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BrandIcon name="bitwarden" size="sm" />
            <span className="text-xs font-semibold text-[color:var(--k3-text-primary)]">
              Bitwarden (bw CLI / BW_SESSION)
            </span>
            {bwStatus?.unlocked ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                {t(`Unlocked (${bwStatus.itemCount} items)`, `Terbuka (${bwStatus.itemCount} item)`)}
              </span>
            ) : (
              <span className="k3-elevated rounded-full px-2 py-0.5 text-[10px] text-[color:var(--k3-text-secondary)]">
                {bwStatus?.cliAvailable
                  ? t(
                      `bw ${bwStatus.cliVersion ?? ""} detected`,
                      `bw ${bwStatus.cliVersion ?? ""} terdeteksi`,
                    )
                  : t("bw CLI not installed", "bw CLI belum terpasang")}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setErrorMsg(null);
                try {
                  const items = await window.sapbot.listBitwardenLogins();
                  setBwLogins(items);
                } catch (err) {
                  setErrorMsg(
                    err instanceof Error
                      ? err.message
                      : t("Failed to list Bitwarden logins.", "Gagal memuat daftar login Bitwarden."),
                  );
                }
              }}
              className="k3-cta-secondary rounded-lg px-2.5 py-1 text-[11px] hover:border-violet-500/50"
            >
              {t("Preview Logins", "Pratinjau Login")}
            </button>
            {bwStatus?.connected ? (
              <button
                type="button"
                onClick={async () => {
                  setErrorMsg(null);
                  try {
                    const st = await window.sapbot.disconnectBitwarden();
                    setBwStatus(st);
                    setBwLogins([]);
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error
                        ? err.message
                        : t("Failed to disconnect Bitwarden.", "Gagal memutuskan Bitwarden."),
                    );
                  }
                }}
                className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] text-rose-300"
              >
                {t("Disconnect", "Putuskan")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={bwServerUrl}
              onChange={(e) => setBwServerUrl(e.target.value)}
              aria-label={t("Bitwarden server URL", "URL server Bitwarden")}
              placeholder={t("Server URL", "URL Server")}
              className="k3-input rounded-lg px-2.5 py-1.5 text-xs"
            />
            <input
              type="email"
              value={bwEmail}
              onChange={(e) => setBwEmail(e.target.value)}
              aria-label={t("Bitwarden account email", "Email akun Bitwarden")}
              placeholder={t("Bitwarden Email", "Email Bitwarden")}
              className="k3-input rounded-lg px-2.5 py-1.5 text-xs"
            />
            <div className="flex gap-2">
              <PasswordInput
                wrapperClassName="min-w-0 flex-1"
                value={bwPassword}
                onChange={(e) => setBwPassword(e.target.value)}
                aria-label={t("Bitwarden master password", "Kata sandi utama Bitwarden")}
                placeholder={t("Master Password", "Master Password")}
                className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={bwBusy}
                onClick={async () => {
                  if (!bwPassword) {
                    setErrorMsg(
                      t("Enter your Bitwarden master password first.", "Masukkan master password Bitwarden."),
                    );
                    return;
                  }
                  setErrorMsg(null);
                  setBwBusy(true);
                  const submittedPassword = bwPassword;
                  const submittedTwoFactorCode = bwTwoFactorCode.trim();
                  setBwPassword("");
                  setBwTwoFactorCode("");
                  try {
                    const status = await window.sapbot.unlockBitwarden({
                      serverUrl: bwServerUrl.trim() || undefined,
                      email: bwEmail.trim() || undefined,
                      password: submittedPassword,
                      ...(submittedTwoFactorCode
                        ? {
                            twoFactorMethod: bwTwoFactorMethod,
                            twoFactorCode: submittedTwoFactorCode,
                          }
                        : {}),
                    });
                    setBwStatus(status);
                    onNotify?.(t("Bitwarden vault unlocked!", "Brankas Bitwarden berhasil dibuka!"));
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error
                        ? err.message
                        : t("Failed to unlock Bitwarden.", "Gagal membuka Bitwarden."),
                    );
                  } finally {
                    setBwBusy(false);
                  }
                }}
                className="sapbot-solid-accent shrink-0 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60"
              >
                {bwBusy ? t("Unlocking...", "Membuka...") : t("Login & Unlock", "Login & Buka")}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select
              value={bwTwoFactorMethod}
              onChange={(e) => setBwTwoFactorMethod(e.target.value as "authenticator" | "email" | "yubikey")}
              aria-label={t("Bitwarden 2FA method", "Metode 2FA Bitwarden")}
              className="k3-input rounded-lg px-2.5 py-1.5 text-xs"
            >
              <option value="authenticator">
                {t("2FA: Authenticator App (TOTP)", "2FA: Aplikasi Authenticator (TOTP)")}
              </option>
              <option value="email">{t("2FA: Email Code", "2FA: Kode Email")}</option>
              <option value="yubikey">{t("2FA: YubiKey OTP", "2FA: YubiKey OTP")}</option>
            </select>
            <input
              type="text"
              value={bwTwoFactorCode}
              onChange={(e) => setBwTwoFactorCode(e.target.value)}
              aria-label={t("Bitwarden 2FA verification code", "Kode verifikasi 2FA Bitwarden")}
              placeholder={t("2FA Code (if enabled)", "Kode 2FA (jika aktif)")}
              className="k3-input rounded-lg px-2.5 py-1.5 font-mono text-xs sm:col-span-2"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBwShowManualSession((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[11px] text-[color:var(--k3-text-secondary)] hover:text-[color:var(--k3-text-primary)]"
            >
              <KeyRound className="h-3 w-3" />
              <span>
                {t("Advanced: Use BW_SESSION key instead", "Lanjutan: Pakai token BW_SESSION manual")}
              </span>
            </button>
          </div>

          {bwShowManualSession ? (
            <div className="flex gap-2">
              <PasswordInput
                wrapperClassName="min-w-0 flex-1"
                value={bwSessionKey}
                onChange={(e) => setBwSessionKey(e.target.value)}
                aria-label={t("Bitwarden BW_SESSION token", "Token BW_SESSION Bitwarden")}
                placeholder={t("BW_SESSION token", "Token BW_SESSION")}
                className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!bwSessionKey.trim()) {
                    setErrorMsg(
                      t("Enter a BW_SESSION token first.", "Masukkan token BW_SESSION terlebih dahulu."),
                    );
                    return;
                  }
                  setErrorMsg(null);
                  try {
                    const status = await window.sapbot.connectBitwarden({
                      serverUrl: bwServerUrl.trim() || undefined,
                      email: bwEmail.trim() || undefined,
                      sessionKey: bwSessionKey.trim(),
                    });
                    setBwStatus(status);
                    setBwSessionKey("");
                    setBwShowManualSession(false);
                    onNotify?.(t("Bitwarden session connected.", "Sesi Bitwarden terhubung."));
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error
                        ? err.message
                        : t("Failed to connect Bitwarden.", "Gagal menghubungkan Bitwarden."),
                    );
                  }
                }}
                className="k3-cta-secondary shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                {t("Save Session Key", "Simpan Token")}
              </button>
            </div>
          ) : null}
        </div>

        {bwLogins.length > 0 ? (
          <div className="k3-surface max-h-32 space-y-1 overflow-y-auto rounded-lg p-2 text-[11px]">
            {bwLogins.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between text-[color:var(--k3-text-primary)]"
              >
                <span className="font-medium">{entry.title}</span>
                <span className="font-mono text-[color:var(--k3-text-secondary)]">
                  {entry.username || entry.domain}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Proton Pass CLI */}
      <div className="k3-pane space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <BrandIcon name="protonpass" size="sm" />
            <div>
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                Proton Pass CLI (pass-cli)
              </div>
              <div className="text-[11px] text-[var(--k3-text-secondary)]">
                {ppStatus?.signedIn
                  ? t(
                      `Connected (${ppStatus.vaultCount} vault(s))`,
                      `Terhubung (${ppStatus.vaultCount} brankas)`,
                    )
                  : (ppStatus?.error ?? t("Not detected or signed out", "Tidak terdeteksi atau belum masuk"))}
              </div>
            </div>
          </div>
          {ppStatus?.signedIn ? (
            <button
              type="button"
              onClick={async () => {
                setErrorMsg(null);
                try {
                  const items = await window.sapbot.listProtonPassLogins();
                  setPpLogins(items);
                } catch (err) {
                  setErrorMsg(
                    err instanceof Error
                      ? err.message
                      : t("Failed to list Proton Pass items.", "Gagal memuat item Proton Pass."),
                  );
                }
              }}
              className="k3-cta-secondary px-2.5 py-1 text-[11px]"
            >
              {t("List Items", "Daftar Item")}
            </button>
          ) : null}
        </div>
        {ppLogins.length > 0 ? (
          <div className="k3-surface max-h-28 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto px-3 py-1 text-[11px]">
            {ppLogins.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between py-1.5 text-[var(--k3-text-primary)]"
              >
                <span>{entry.title}</span>
                <span className="font-mono text-[var(--k3-text-tertiary)]">
                  {entry.username || entry.domain}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Apple Apps (JXA) */}
      <div className="k3-pane space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--k3-text-primary)]">
          <div className="flex items-center gap-2">
            <BrandIcon name="apple" size="sm" />
            <span>
              {t(
                "Apple Apps Integration (Mail, Calendar, Contacts, Reminders, Notes, Safari)",
                "Integrasi Aplikasi Apple (Mail, Calendar, Contacts, Reminders, Notes, Safari)",
              )}
            </span>
          </div>
          {isRemote ? (
            <span
              className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                macNodeConnected && macNodeAppleAllowed
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-amber-500/15 text-amber-300"
              }`}
            >
              {t("Local Mac or connected Mac Node only", "Khusus Mac Lokal atau Mac Node terhubung")}
            </span>
          ) : null}
        </div>
        {isRemote ? (
          <p className="text-[11px] text-[color:var(--k3-text-secondary)]">
            {macNodeConnected && macNodeAppleAllowed
              ? t(
                  "Mac Node is connected with Apple Automation enabled — queries from this VPS relay securely to your Mac.",
                  "Mac Node terhubung dengan Otomasi Apple aktif — kueri dari VPS ini diteruskan aman ke Mac Anda.",
                )
              : t(
                  "Apple apps run only on macOS. Connect Mac Node and enable Apple Automation in Server Switcher to relay Apple app queries from this VPS.",
                  "Aplikasi Apple hanya berjalan di macOS. Hubungkan Mac Node dan aktifkan Otomasi Apple di Pemilihan Server untuk meneruskan kueri aplikasi Apple dari VPS ini.",
                )}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <select
            value={appleApp}
            onChange={(e) => setAppleApp(e.target.value as typeof appleApp)}
            aria-label={t("Select Apple app", "Pilih aplikasi Apple")}
            className="k3-input rounded-lg px-2.5 py-1.5 text-xs"
          >
            <option value="Calendar">Calendar</option>
            <option value="Reminders">Reminders</option>
            <option value="Mail">Mail</option>
            <option value="Notes">Notes</option>
            <option value="Contacts">Contacts</option>
            <option value="Safari">Safari</option>
          </select>
          <input
            type="text"
            value={appleQuery}
            onChange={(e) => setAppleQuery(e.target.value)}
            aria-label={t("Apple app filter query", "Kata kunci filter aplikasi Apple")}
            placeholder={t("Optional filter query...", "Kata kunci filter (opsional)...")}
            className="k3-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-xs"
          />
          <button
            type="button"
            onClick={async () => {
              setErrorMsg(null);
              try {
                const res = await window.sapbot.queryAppleApp({ app: appleApp, query: appleQuery });
                setAppleResult(res);
              } catch (err) {
                setErrorMsg(
                  err instanceof Error
                    ? err.message
                    : t("Failed to query Apple app.", "Gagal membaca aplikasi Apple."),
                );
              }
            }}
            className="sapbot-linear-cta rounded-lg px-3 py-1.5 text-xs font-semibold"
          >
            {t("Test Read", "Uji Baca")}
          </button>
        </div>
        {appleResult ? (
          <pre className="k3-surface max-h-32 overflow-auto rounded-lg p-2 text-[10px] text-[color:var(--k3-text-secondary)]">
            {appleResult.ok ? appleResult.output || "[]" : appleResult.error}
          </pre>
        ) : null}
      </div>

      {/* Composio Toolsets */}
      <div className="k3-surface space-y-3 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <BrandIcon name="composio" size="sm" fallbackColor="#A67BFF" />
            <div>
              <div className="text-xs font-semibold text-white">Composio Toolsets</div>
              <div className="text-[11px] text-[color:var(--k3-text-secondary)]">
                {composioStatus?.configured
                  ? (composioStatus.accountLabel ?? "Connected")
                  : t(
                      "Connect Composio API key for external SaaS actions",
                      "Hubungkan kunci API Composio untuk aksi SaaS eksternal",
                    )}
              </div>
            </div>
          </div>
          {composioStatus?.configured ? (
            <button
              type="button"
              onClick={async () => {
                setErrorMsg(null);
                try {
                  setComposioStatus(await window.sapbot.disconnectComposio());
                } catch (err) {
                  setErrorMsg(
                    err instanceof Error
                      ? err.message
                      : t("Failed to disconnect Composio.", "Gagal memutuskan Composio."),
                  );
                }
              }}
              className="rounded-lg border border-rose-500/30 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-950/30"
            >
              {t("Disconnect", "Putus")}
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2 sm:flex-nowrap">
          <PasswordInput
            wrapperClassName="min-w-0 flex-1"
            value={composioKey}
            onChange={(e) => setComposioKey(e.target.value)}
            aria-label={t("Composio API Key", "Kunci API Composio")}
            placeholder="Composio API Key"
            className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-xs"
          />
          <button
            type="button"
            onClick={async () => {
              if (!composioKey.trim()) {
                setErrorMsg(
                  t("Enter a Composio API key first.", "Masukkan kunci API Composio terlebih dahulu."),
                );
                return;
              }
              setErrorMsg(null);
              try {
                const status = await window.sapbot.connectComposio(composioKey.trim());
                setComposioStatus(status);
                setComposioKey("");
                onNotify?.(t("Composio connected.", "Composio terhubung."));
              } catch (err) {
                setErrorMsg(
                  err instanceof Error
                    ? err.message
                    : t("Failed to connect Composio.", "Gagal menghubungkan Composio."),
                );
              }
            }}
            className="shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400"
          >
            {t("Connect", "Hubungkan")}
          </button>
        </div>
      </div>

      {/* Google Workspace (Gmail, Calendar, Drive, Docs, Sheets) */}
      <OAuthConnectorCard
        brandName="google"
        title="Google Workspace (Gmail, Calendar, Drive, Docs, Sheets)"
        subtitle={t(
          "Native OAuth2 integration for Gmail search/send, Calendar events, and Drive/Docs/Sheets",
          "Integrasi OAuth2 native untuk pencarian/kirim Gmail, jadwal Calendar, dan Drive/Docs/Sheets",
        )}
        fallbackColor="#4285F4"
        configured={Boolean(googleStatus?.configured)}
        connected={Boolean(googleStatus?.connected)}
        hasClientSecret={Boolean(googleStatus?.hasClientSecret)}
        clientIdPreview={googleStatus?.clientIdPreview ?? null}
        accountSummary={
          googleStatus?.accountEmail
            ? `${googleStatus.accountName ? `${googleStatus.accountName} · ` : ""}${googleStatus.accountEmail}`
            : null
        }
        scopes={googleStatus?.scopes ?? []}
        scopePresets={[
          {
            id: "read-only",
            label: t("Read-Only", "Baca Saja"),
            description: t(
              "Read Gmail, Calendar & Drive only (no sending or editing)",
              "Hanya baca Gmail, Calendar & Drive (tanpa kirim/ubah)",
            ),
            scopes: GOOGLE_WORKSPACE_READ_ONLY_SCOPES,
          },
          {
            id: "calendar-drive",
            label: t("Calendar + Docs/Sheets", "Calendar + Docs/Sheets"),
            description: t(
              "Calendar events + Drive/Docs/Sheets without Gmail access",
              "Kelola Calendar & Drive/Docs/Sheets tanpa akses Gmail",
            ),
            scopes: GOOGLE_WORKSPACE_CALENDAR_DRIVE_SCOPES,
          },
          {
            id: "full",
            label: t("Full Workspace", "Workspace Penuh"),
            description: t(
              "Gmail read/compose/send, Calendar, Drive, Docs & Sheets",
              "Gmail baca/draf/kirim, Calendar, Drive, Docs & Sheets",
            ),
            scopes: GOOGLE_WORKSPACE_FULL_SCOPES,
          },
        ]}
        expiresAt={googleStatus?.expiresAt ?? null}
        defaultRedirectUri={googleStatus?.defaultRedirectUri ?? "http://127.0.0.1:43820/oauth/callback"}
        error={googleStatus?.error ?? null}
        isRemote={isRemote}
        safetyHint={t(
          "Sending Gmail (`gmail_send`) & attendee invites require a confirmation card in standard/Full Access modes (auto-executed in Turbo Mode)",
          "Pengiriman Gmail (`gmail_send`) & undangan kalender memerlukan kartu konfirmasi di mode standar/Akses Penuh (otomatis di Mode Turbo)",
        )}
        onSaveConfig={async (input) => {
          setGoogleStatus(await window.sapbot.configureGoogleWorkspace(input));
        }}
        onStartOAuth={(redirectUri, scopes) =>
          window.sapbot.startGoogleWorkspaceOAuth({ redirectUri, scopes })
        }
        onDisconnect={async () => {
          setGoogleStatus(await window.sapbot.disconnectGoogleWorkspace(false));
        }}
        onRefreshStatus={loadAll}
        onNotify={onNotify}
      />

      {/* LinkedIn */}
      <OAuthConnectorCard
        brandName="linkedin"
        title="LinkedIn"
        subtitle={t(
          "Official OAuth2 connector for profile lookup and publishing/managing posts",
          "Konektor OAuth2 resmi untuk membaca profil dan menerbitkan/menghapus postingan",
        )}
        fallbackColor="#0A66C2"
        configured={Boolean(linkedInStatus?.configured)}
        connected={Boolean(linkedInStatus?.connected)}
        hasClientSecret={Boolean(linkedInStatus?.hasClientSecret)}
        clientIdPreview={linkedInStatus?.clientIdPreview ?? null}
        accountSummary={
          linkedInStatus?.displayName || linkedInStatus?.email || linkedInStatus?.memberUrn || null
        }
        scopes={linkedInStatus?.scopes ?? []}
        expiresAt={linkedInStatus?.expiresAt ?? null}
        defaultRedirectUri={linkedInStatus?.defaultRedirectUri ?? "http://127.0.0.1:43821/oauth/callback"}
        error={linkedInStatus?.error ?? null}
        isRemote={isRemote}
        safetyHint={t(
          "Publishing or deleting posts (`linkedin_create_post` / `linkedin_delete_post`) requires approval in standard/Full Access modes (auto-executed in Turbo Mode)",
          "Terbitkan atau hapus postingan (`linkedin_create_post` / `linkedin_delete_post`) butuh konfirmasi di mode standar/Akses Penuh (otomatis di Mode Turbo)",
        )}
        onSaveConfig={async (input) => {
          setLinkedInStatus(await window.sapbot.configureLinkedIn(input));
        }}
        onStartOAuth={(redirectUri) => window.sapbot.startLinkedInOAuth({ redirectUri })}
        onDisconnect={async () => {
          setLinkedInStatus(await window.sapbot.disconnectLinkedIn(false));
        }}
        onRefreshStatus={loadAll}
        onNotify={onNotify}
      />
    </div>
  );
}
