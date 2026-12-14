import {
  type Agent,
  type AgentRuntimePolicy,
  getProviderCapabilities,
  getProviderDescriptor,
  type MandateApprovalCategory,
  type RuntimeHostTarget,
  type UpdateAgentInput,
} from "@sapbot/contracts";
import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { K3Switch } from "../K3Primitives.js";
import { TurboWarningModal } from "../TurboWarningModal.js";

const ALL_HOSTS: Array<{ id: RuntimeHostTarget; labelEn: string; labelId: string }> = [
  { id: "local", labelEn: "Local Mac", labelId: "Mac Lokal" },
  { id: "vps", labelEn: "Remote VPS", labelId: "VPS Remote" },
  { id: "mac-node", labelEn: "Mac Node Relay", labelId: "Relai Mac Node" },
];

const APPROVAL_CATEGORIES: Array<{ id: MandateApprovalCategory; labelEn: string; labelId: string }> = [
  { id: "secret", labelEn: "Secrets & Vault", labelId: "Rahasia & Vault" },
  { id: "spend", labelEn: "Spend / Billing", labelId: "Biaya / Transaksi" },
  { id: "production", labelEn: "Production Deploy", labelId: "Perubahan Produksi" },
  { id: "authority", labelEn: "Authority / Escalation", labelId: "Otoritas / Eskalasi" },
  { id: "destructive", labelEn: "Destructive Actions", labelId: "Aksi Destruktif" },
  { id: "external", labelEn: "External Network/Msgs", labelId: "Jaringan/Pesan Eksternal" },
];

function splitListInput(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface PermissionsSubPageProps {
  agent: Agent;
  isRemoteHost: boolean;
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
}

export function PermissionsSubPage({ agent, isRemoteHost, onUpdateAgent }: PermissionsSubPageProps) {
  const { t } = useI18n();
  const providerCaps = getProviderCapabilities(agent.providerId);
  const providerDesc = getProviderDescriptor(agent.providerId);
  const runtimePolicy: AgentRuntimePolicy = {
    allowedHosts: agent.runtimePolicy?.allowedHosts ?? [],
    toolAllowlist: agent.runtimePolicy?.toolAllowlist ?? [],
    toolDenylist: agent.runtimePolicy?.toolDenylist ?? [],
    allowedActionCategories: agent.runtimePolicy?.allowedActionCategories ?? [],
    approvalRequiredActionCategories: agent.runtimePolicy?.approvalRequiredActionCategories ?? [],
    approvalRequiredTools: agent.runtimePolicy?.approvalRequiredTools ?? [],
    enforcePathScopeOnFullAccess: agent.runtimePolicy?.enforcePathScopeOnFullAccess ?? false,
    writableFolders: agent.runtimePolicy?.writableFolders ?? [],
  };

  const canonicalWritableFolders = runtimePolicy.writableFolders.join(", ");
  const canonicalToolAllowlist = runtimePolicy.toolAllowlist.join(", ");
  const canonicalToolDenylist = runtimePolicy.toolDenylist.join(", ");

  const [writableFoldersDraft, setWritableFoldersDraft] = useState(canonicalWritableFolders);
  const [toolAllowlistDraft, setToolAllowlistDraft] = useState(canonicalToolAllowlist);
  const [toolDenylistDraft, setToolDenylistDraft] = useState(canonicalToolDenylist);
  const [maxTurnsDraft, setMaxTurnsDraft] = useState(() => String(agent.maxTurnsPerHour ?? 0));
  const [monthlyBudgetDraft, setMonthlyBudgetDraft] = useState(() => String(agent.monthlyBudgetUsd ?? 0));
  const [budgetWarnPctDraft, setBudgetWarnPctDraft] = useState(() => String(agent.budgetWarnPercent ?? 80));
  const [turboWarningOpen, setTurboWarningOpen] = useState(false);

  useEffect(() => {
    setMaxTurnsDraft(String(agent.maxTurnsPerHour ?? 0));
  }, [agent.id, agent.maxTurnsPerHour]);

  useEffect(() => {
    setMonthlyBudgetDraft(String(agent.monthlyBudgetUsd ?? 0));
  }, [agent.id, agent.monthlyBudgetUsd]);

  useEffect(() => {
    setBudgetWarnPctDraft(String(agent.budgetWarnPercent ?? 80));
  }, [agent.id, agent.budgetWarnPercent]);

  useEffect(() => {
    setWritableFoldersDraft(canonicalWritableFolders);
  }, [agent.id, canonicalWritableFolders]);

  useEffect(() => {
    setToolAllowlistDraft(canonicalToolAllowlist);
  }, [agent.id, canonicalToolAllowlist]);

  useEffect(() => {
    setToolDenylistDraft(canonicalToolDenylist);
  }, [agent.id, canonicalToolDenylist]);

  const patchPolicy = (patch: Partial<AgentRuntimePolicy>) =>
    onUpdateAgent({
      id: agent.id,
      runtimePolicy: { ...runtimePolicy, ...patch },
    });

  return (
    <div className="space-y-4">
      <div className="k3-surface rounded-2xl p-3.5 space-y-3">
        <div>
          <div className="mb-1.5 block text-xs font-semibold text-[var(--k3-text-primary)]">
            {t("Access Level", "Tingkat Akses")}
          </div>
          <select
            aria-label={t("Access Level", "Tingkat Akses")}
            value={agent.permissionMode}
            onChange={(e) => {
              const nextMode = e.target.value as Agent["permissionMode"];
              if (nextMode === "turbo" && agent.permissionMode !== "turbo") {
                setTurboWarningOpen(true);
                return;
              }
              void onUpdateAgent({
                id: agent.id,
                permissionMode: nextMode,
              });
            }}
            className="k3-input w-full rounded-xl px-3 py-2 text-xs"
          >
            <option value="workspace-only">
              {t(
                "Smart Workspace (Auto workspace & connected MCP reads)",
                "Smart Workspace (Otomatis folder kerja & baca MCP)",
              )}
            </option>
            <option value="ask">
              {t(
                "Ask before acting (Conservative manual approval)",
                "Tanya sebelum bertindak (Konfirmasi manual ketat)",
              )}
            </option>
            <option value="full-access">
              {t(
                "Full access (Autonomous, zero routine prompts)",
                "Akses penuh (Otonom tanpa jeda konfirmasi)",
              )}
            </option>
            <option value="turbo">
              {t(
                "Turbo Mode (Unprompted · auto-approves dangerous & external actions)",
                "Mode Turbo (Tanpa jeda konfirmasi · shell & aksi luar otomatis)",
              )}
            </option>
          </select>
          <p className="mt-2 text-[11px] text-[var(--k3-text-tertiary)]">
            {agent.permissionMode === "workspace-only" &&
              t(
                "Agent can read/write workspace folders and run read-only MCP queries automatically, asking only for risky shell or mutating actions.",
                "Agen bebas baca/tulis folder kerja dan memakai kueri baca MCP yang terhubung secara otomatis; hanya bertanya pada shell berisiko atau aksi tulis eksternal.",
              )}
            {agent.permissionMode === "ask" &&
              t(
                "Agent can read files and asks before executing destructive shell commands.",
                "Agen dapat membaca file dan meminta persetujuan sebelum menjalankan perintah shell berisiko.",
              )}
            {agent.permissionMode === "full-access" &&
              (isRemoteHost
                ? t(
                    "Agent has full autonomous access to run commands and edit files on this host.",
                    "Agen memiliki akses otonom penuh untuk menjalankan perintah dan mengedit file di host ini.",
                  )
                : t(
                    "Agent has full autonomous access to run commands and edit files on this Mac.",
                    "Agen memiliki akses otonom penuh untuk menjalankan perintah dan mengedit file di Mac ini.",
                  ))}
            {agent.permissionMode === "turbo" && (
              <span className="text-[var(--k3-status-warn)]">
                {t(
                  "Turbo Mode active: shell and external actions run without popups. Hard blocks and ESTOP remain enforced.",
                  "Mode Turbo aktif: shell dan aksi luar berjalan otomatis tanpa popup. Larangan mutlak dan ESTOP tetap terkunci.",
                )}
              </span>
            )}
          </p>
          <TurboWarningModal
            open={turboWarningOpen}
            scope="agent"
            targetName={agent.name}
            onCancel={() => setTurboWarningOpen(false)}
            onConfirm={() => {
              setTurboWarningOpen(false);
              void onUpdateAgent({ id: agent.id, permissionMode: "turbo" });
            }}
          />
          {providerCaps.policyEnforcementScope !== "full" && (
            <div className="mt-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100/90">
              <span className="font-semibold">
                {providerDesc?.displayName ?? agent.providerId} (
                {providerCaps.policyEnforcementScope === "native-with-cli"
                  ? t("CLI Harness", "Harness CLI")
                  : t("ACP Delegated", "ACP Delegasi")}
                ):
              </span>{" "}
              {providerCaps.policyEnforcementScope === "native-with-cli"
                ? t(
                    "SapBot enforces granular tool/path/approval policies on SapBot-bridged MCP & built-in tools (blocking unproxied direct MCP fallbacks under ask, workspace-only, or custom runtime policies). Internal CLI tools follow the CLI sandbox mode (and bypass checks in full-access).",
                    "SapBot menegakkan kebijakan rinci pada alat bawaan & MCP melalui bridge SapBot (memblokir MCP langsung tanpa proxy pada mode tanya, workspace-only, atau runtime policy khusus). Alat internal CLI mengikuti sandbox CLI (dan bebas di mode akses penuh).",
                  )
                : t(
                    "SapBot intercepts ACP permission prompts and enforces policies on SapBot-bridged MCP & built-in tools (blocking unproxied direct MCP fallbacks under ask, workspace-only, or custom runtime policies). Internal CLI actions outside ACP callbacks depend on the external CLI runtime.",
                    "SapBot memeriksa permintaan izin ACP serta menegakkan kebijakan pada alat bawaan & MCP melalui bridge SapBot (memblokir MCP langsung tanpa proxy pada mode tanya, workspace-only, atau runtime policy khusus). Perilaku CLI di luar callback ACP bergantung pada runtime eksternal.",
                  )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] pt-3">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Computer Use", "Kontrol Komputer")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {isRemoteHost
                ? t(
                    "Allow this agent to capture screenshots and control desktop apps on this host.",
                    "Izinkan agen ini mengambil tangkapan layar dan mengontrol aplikasi desktop di host ini.",
                  )
                : t(
                    "Allow this agent to capture screenshots and control macOS apps.",
                    "Izinkan agen ini mengambil tangkapan layar dan mengontrol aplikasi macOS.",
                  )}
            </div>
          </div>
          <K3Switch
            ariaLabel={t("Computer Use (Screenshots & UI)", "Penggunaan Komputer (Tangkapan Layar & UI)")}
            checked={agent.computerUse}
            onChange={(checked) => void onUpdateAgent({ id: agent.id, computerUse: checked })}
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] pt-3">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Local scripts & automation", "Skrip lokal & otomasi")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Allow this agent to run scheduled routines and local bash scripts.",
                "Izinkan agen ini menjalankan rutinitas terjadwal dan skrip bash lokal.",
              )}
            </div>
          </div>
          <K3Switch
            ariaLabel={t("Local scripts & automation", "Skrip lokal & otomasi")}
            checked={agent.allowAutomation}
            onChange={(checked) => void onUpdateAgent({ id: agent.id, allowAutomation: checked })}
          />
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] pt-3">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Execution Sandbox", "Sandbox Eksekusi")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Isolate shell commands inside an ephemeral Docker container (requires Docker).",
                "Isolasi perintah shell di dalam container Docker sementara (butuh Docker).",
              )}
            </div>
          </div>
          <select
            aria-label={t("Execution Sandbox", "Sandbox Eksekusi")}
            value={agent.executionSandbox ?? "host"}
            onChange={(e) =>
              void onUpdateAgent({
                id: agent.id,
                executionSandbox: e.target.value as "host" | "docker",
              })
            }
            className="k3-input rounded-lg px-2.5 py-1 text-xs"
          >
            <option value="host">{t("Host (OS Sandbox)", "Host (Sandbox OS)")}</option>
            <option value="docker">{t("Docker Container", "Container Docker")}</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--k3-border-subtle)] pt-3">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Max Turns / Hour (Rate Limit)", "Batas Maksimal Putaran / Jam")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t("0 = unlimited turns per hour.", "0 = tanpa batas putaran per jam.")}
            </div>
          </div>
          <input
            type="number"
            aria-label={t("Max Turns / Hour (Rate Limit)", "Batas Maksimal Putaran / Jam")}
            min={0}
            max={500}
            value={maxTurnsDraft}
            onChange={(e) => {
              const raw = e.target.value;
              setMaxTurnsDraft(raw);
              const numeric = Number(raw);
              if (raw.trim() !== "" && Number.isFinite(numeric)) {
                const parsed = Math.max(0, Math.min(500, Math.trunc(numeric)));
                void onUpdateAgent({ id: agent.id, maxTurnsPerHour: parsed });
              }
            }}
            onBlur={() => {
              const numeric = Number(maxTurnsDraft);
              const clamped =
                maxTurnsDraft.trim() !== "" && Number.isFinite(numeric)
                  ? Math.max(0, Math.min(500, Math.trunc(numeric)))
                  : 0;
              setMaxTurnsDraft(String(clamped));
              if (clamped !== (agent.maxTurnsPerHour ?? 0)) {
                void onUpdateAgent({ id: agent.id, maxTurnsPerHour: clamped });
              }
            }}
            className="k3-input w-20 rounded-lg px-2.5 py-1 text-right font-mono text-xs"
          />
        </div>

        <div className="space-y-2.5 border-t border-[var(--k3-border-subtle)] pt-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t("Monthly Spend Budget (USD)", "Anggaran Bulanan (USD)")}
              </div>
              <div className="text-[11px] text-[var(--k3-text-tertiary)]">
                {t(
                  "0 = unlimited monthly spend (UTC month).",
                  "0 = anggaran bulanan tidak terbatas (bulan UTC).",
                )}
              </div>
            </div>
            <input
              type="number"
              aria-label={t("Monthly Spend Budget (USD)", "Anggaran Bulanan (USD)")}
              min={0}
              max={1000000}
              step="0.5"
              value={monthlyBudgetDraft}
              onChange={(e) => {
                const raw = e.target.value;
                setMonthlyBudgetDraft(raw);
                const numeric = Number(raw);
                if (raw.trim() !== "" && Number.isFinite(numeric)) {
                  const parsed = Math.max(0, Math.min(1000000, numeric));
                  void onUpdateAgent({ id: agent.id, monthlyBudgetUsd: parsed });
                }
              }}
              onBlur={() => {
                const numeric = Number(monthlyBudgetDraft);
                const clamped =
                  monthlyBudgetDraft.trim() !== "" && Number.isFinite(numeric)
                    ? Math.max(0, Math.min(1000000, numeric))
                    : 0;
                setMonthlyBudgetDraft(String(clamped));
                if (clamped !== (agent.monthlyBudgetUsd ?? 0)) {
                  void onUpdateAgent({ id: agent.id, monthlyBudgetUsd: clamped });
                }
              }}
              className="k3-input w-24 rounded-lg px-2.5 py-1 text-right font-mono text-xs"
            />
          </div>
          {(agent.monthlyBudgetUsd ?? 0) > 0 || Number(monthlyBudgetDraft) > 0 ? (
            <div className="k3-elevated flex flex-wrap items-center justify-between gap-3 rounded-xl px-3 py-2">
              <label className="flex items-center gap-2 text-[11px] text-[var(--k3-text-secondary)]">
                <span>{t("Warn at %", "Peringatan di %")}</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={budgetWarnPctDraft}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setBudgetWarnPctDraft(raw);
                    const numeric = Number(raw);
                    if (raw.trim() !== "" && Number.isFinite(numeric)) {
                      const parsed = Math.max(1, Math.min(100, numeric));
                      void onUpdateAgent({ id: agent.id, budgetWarnPercent: parsed });
                    }
                  }}
                  onBlur={() => {
                    const numeric = Number(budgetWarnPctDraft);
                    const clamped =
                      budgetWarnPctDraft.trim() !== "" && Number.isFinite(numeric)
                        ? Math.max(1, Math.min(100, numeric))
                        : 80;
                    setBudgetWarnPctDraft(String(clamped));
                    if (clamped !== (agent.budgetWarnPercent ?? 80)) {
                      void onUpdateAgent({ id: agent.id, budgetWarnPercent: clamped });
                    }
                  }}
                  className="k3-input w-14 rounded-md px-1.5 py-0.5 text-right font-mono text-xs"
                />
              </label>
              <label className="flex items-center gap-2 text-[11px] text-[var(--k3-text-secondary)]">
                <input
                  type="checkbox"
                  checked={Boolean(agent.budgetHardStopEnabled)}
                  onChange={(e) =>
                    void onUpdateAgent({ id: agent.id, budgetHardStopEnabled: e.target.checked })
                  }
                  className="h-3.5 w-3.5 accent-amber-500"
                />
                <span>{t("Block turns above 100%", "Hentikan putaran di atas 100%")}</span>
              </label>
            </div>
          ) : null}
        </div>
      </div>

      <div className="k3-surface rounded-2xl p-3.5 space-y-3">
        <div>
          <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
            {t("Granular Runtime Policy & Mandate Gates", "Kebijakan Runtime & Gerbang Mandat")}
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--k3-text-tertiary)]">
            {t(
              "Enforce host boundaries, tool allow/denylists, folder write confinement (even in Full Access), and mandatory Owner approval gates.",
              "Tegakkan batas host, allowlist/denylist alat, batas folder tulis (termasuk di Akses Penuh), dan gerbang persetujuan Owner wajib.",
            )}
          </p>
        </div>

        <div className="space-y-1.5 border-t border-[var(--k3-border-subtle)] pt-3">
          <div className="text-[11px] font-semibold text-[var(--k3-text-secondary)]">
            {t(
              "Allowed Hosts (leave empty for all active hosts)",
              "Host Diizinkan (kosong = semua host aktif)",
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {ALL_HOSTS.map((host) => {
              const checked = runtimePolicy.allowedHosts.includes(host.id);
              return (
                <label
                  key={host.id}
                  className="k3-elevated flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] text-[var(--k3-text-primary)]"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...runtimePolicy.allowedHosts, host.id]
                        : runtimePolicy.allowedHosts.filter((h) => h !== host.id);
                      void patchPolicy({ allowedHosts: next });
                    }}
                    className="accent-emerald-500"
                  />
                  <span>{t(host.labelEn, host.labelId)}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 border-t border-[var(--k3-border-subtle)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
                {t(
                  "Confine Full Access Paths to Allowed Folders",
                  "Batasi Path Akses Penuh ke Folder Diizinkan",
                )}
              </div>
              <div className="text-[11px] text-[var(--k3-text-tertiary)]">
                {t(
                  "Even with Full Access, restrict file read/write tools to workspace and allowed folders.",
                  "Meskipun mode Akses Penuh aktif, tetap batasi baca/tulis ke ruang kerja dan folder diizinkan.",
                )}
              </div>
            </div>
            <K3Switch
              ariaLabel={t(
                "Confine Full Access Paths to Allowed Folders",
                "Batasi Path Akses Penuh ke Folder Diizinkan",
              )}
              checked={runtimePolicy.enforcePathScopeOnFullAccess}
              onChange={(checked) => void patchPolicy({ enforcePathScopeOnFullAccess: checked })}
            />
          </div>
          <div>
            <div className="mb-1 text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Writable Folders (comma-separated, optional strict write subset)",
                "Folder Tulis (pisahkan koma, opsional batas tulis ketat)",
              )}
            </div>
            <input
              type="text"
              value={writableFoldersDraft}
              placeholder="/path/to/repo/drafts, ./output"
              onChange={(e) => setWritableFoldersDraft(e.target.value)}
              onBlur={() => {
                if (writableFoldersDraft !== canonicalWritableFolders) {
                  void patchPolicy({ writableFolders: splitListInput(writableFoldersDraft) });
                }
              }}
              className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-[11px]"
            />
          </div>
        </div>

        <div className="space-y-1.5 border-t border-[var(--k3-border-subtle)] pt-3">
          <div className="text-[11px] font-semibold text-[var(--k3-text-secondary)]">
            {t("Mandatory Owner Approval Categories", "Kategori Persetujuan Wajib Owner")}
          </div>
          <p className="text-[10px] leading-relaxed text-[var(--k3-text-tertiary)]">
            {t(
              "Checked categories always prompt even in Full Access. Keep only genuinely sensitive categories checked (e.g. Spend, Production, Destructive).",
              "Kategori yang dicentang tetap meminta persetujuan meskipun mode Akses penuh aktif. Cukup centang kategori yang benar-benar berisiko (mis. Biaya, Produksi, Destruktif).",
            )}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {APPROVAL_CATEGORIES.map((cat) => {
              const checked = runtimePolicy.approvalRequiredActionCategories.includes(cat.id);
              return (
                <label
                  key={cat.id}
                  className="k3-elevated flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-[var(--k3-text-primary)]"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...runtimePolicy.approvalRequiredActionCategories, cat.id]
                        : runtimePolicy.approvalRequiredActionCategories.filter((c) => c !== cat.id);
                      void patchPolicy({ approvalRequiredActionCategories: next });
                    }}
                    className="accent-amber-400"
                  />
                  <span>{t(cat.labelEn, cat.labelId)}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 border-t border-[var(--k3-border-subtle)] pt-3 sm:grid-cols-2">
          <div>
            <div className="mb-1 text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Tool Allowlist (empty = all; e.g. read_file, mcp__docs_*)",
                "Allowlist Alat (kosong = semua; mis. read_file, mcp__docs_*)",
              )}
            </div>
            <input
              type="text"
              value={toolAllowlistDraft}
              onChange={(e) => setToolAllowlistDraft(e.target.value)}
              onBlur={() => {
                if (toolAllowlistDraft !== canonicalToolAllowlist) {
                  void patchPolicy({ toolAllowlist: splitListInput(toolAllowlistDraft) });
                }
              }}
              className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-[11px]"
            />
          </div>
          <div>
            <div className="mb-1 text-[11px] text-[var(--k3-text-tertiary)]">
              {t(
                "Tool Denylist (e.g. run_command, mac_node_*)",
                "Denylist Alat (mis. run_command, mac_node_*)",
              )}
            </div>
            <input
              type="text"
              value={toolDenylistDraft}
              onChange={(e) => setToolDenylistDraft(e.target.value)}
              onBlur={() => {
                if (toolDenylistDraft !== canonicalToolDenylist) {
                  void patchPolicy({ toolDenylist: splitListInput(toolDenylistDraft) });
                }
              }}
              className="k3-input w-full rounded-lg px-2.5 py-1.5 font-mono text-[11px]"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
