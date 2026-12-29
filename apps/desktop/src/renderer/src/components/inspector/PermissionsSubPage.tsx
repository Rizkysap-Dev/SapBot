import {
  type Agent,
  type AgentRuntimePolicy,
  BUILTIN_TOOL_GROUPS,
  getProviderCapabilities,
  getProviderDescriptor,
  type MandateApprovalCategory,
  type RuntimeHostTarget,
  type UpdateAgentInput,
} from "@sapbot/contracts";
import { ChevronDown, ChevronRight, RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import { K3Checkbox, K3Switch } from "../K3Primitives.js";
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
  const { language, t } = useI18n();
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
  const [toolSearchQuery, setToolSearchQuery] = useState("");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [advancedPatternsOpen, setAdvancedPatternsOpen] = useState(false);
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

  const allowSet = useMemo(() => new Set(runtimePolicy.toolAllowlist), [runtimePolicy.toolAllowlist]);
  const denySet = useMemo(() => new Set(runtimePolicy.toolDenylist), [runtimePolicy.toolDenylist]);
  const strictAllowlistMode = runtimePolicy.toolAllowlist.length > 0;

  const isToolEnabledInUi = (toolName: string): boolean => {
    if (denySet.has(toolName)) return false;
    if (strictAllowlistMode) return allowSet.has(toolName);
    return true;
  };

  const toggleSingleTool = (toolName: string, nextEnabled: boolean) => {
    if (strictAllowlistMode) {
      const nextAllow = nextEnabled
        ? Array.from(new Set([...runtimePolicy.toolAllowlist, toolName]))
        : runtimePolicy.toolAllowlist.filter((n) => n !== toolName);
      const nextDeny = nextEnabled
        ? runtimePolicy.toolDenylist.filter((n) => n !== toolName)
        : runtimePolicy.toolDenylist;
      void patchPolicy({ toolAllowlist: nextAllow, toolDenylist: nextDeny });
      return;
    }
    const nextDeny = nextEnabled
      ? runtimePolicy.toolDenylist.filter((n) => n !== toolName)
      : Array.from(new Set([...runtimePolicy.toolDenylist, toolName]));
    void patchPolicy({ toolDenylist: nextDeny });
  };

  const toggleToolGroup = (toolNames: readonly string[], enableGroup: boolean) => {
    const nameSet = new Set(toolNames);
    if (strictAllowlistMode) {
      const nextAllow = enableGroup
        ? Array.from(new Set([...runtimePolicy.toolAllowlist, ...toolNames]))
        : runtimePolicy.toolAllowlist.filter((n) => !nameSet.has(n));
      const nextDeny = enableGroup
        ? runtimePolicy.toolDenylist.filter((n) => !nameSet.has(n))
        : runtimePolicy.toolDenylist;
      void patchPolicy({ toolAllowlist: nextAllow, toolDenylist: nextDeny });
      return;
    }
    const nextDeny = enableGroup
      ? runtimePolicy.toolDenylist.filter((n) => !nameSet.has(n))
      : Array.from(new Set([...runtimePolicy.toolDenylist, ...toolNames]));
    void patchPolicy({ toolDenylist: nextDeny });
  };

  const filteredToolGroups = useMemo(() => {
    const q = toolSearchQuery.trim().toLowerCase();
    if (!q) return BUILTIN_TOOL_GROUPS;
    return BUILTIN_TOOL_GROUPS.map((group) => ({
      ...group,
      tools: group.tools.filter(
        (tool) =>
          tool.name.toLowerCase().includes(q) ||
          tool.label.toLowerCase().includes(q) ||
          tool.labelId.toLowerCase().includes(q) ||
          tool.description.toLowerCase().includes(q) ||
          tool.descriptionId.toLowerCase().includes(q) ||
          group.label.toLowerCase().includes(q) ||
          group.labelId.toLowerCase().includes(q),
      ),
    })).filter((group) => group.tools.length > 0);
  }, [toolSearchQuery]);

  const RISK_BADGE_CLASS: Record<string, string> = {
    read: "bg-emerald-500/15 text-emerald-300",
    write: "bg-amber-500/15 text-amber-300",
    exec: "bg-rose-500/15 text-rose-300",
    external: "bg-sky-500/15 text-sky-300",
    interactive: "bg-violet-500/15 text-violet-300",
  };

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
            <div className="mt-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-[var(--k3-text-primary)]">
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
              <K3Checkbox
                checked={Boolean(agent.budgetHardStopEnabled)}
                onChange={(checked) => void onUpdateAgent({ id: agent.id, budgetHardStopEnabled: checked })}
                label={
                  <span className="text-[11px] text-[var(--k3-text-secondary)]">
                    {t("Block turns above 100%", "Hentikan putaran di atas 100%")}
                  </span>
                }
              />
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
                <div
                  key={host.id}
                  className="k3-elevated flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] text-[var(--k3-text-primary)]"
                >
                  <K3Checkbox
                    checked={checked}
                    onChange={(nextChecked) => {
                      const next = nextChecked
                        ? [...runtimePolicy.allowedHosts, host.id]
                        : runtimePolicy.allowedHosts.filter((h) => h !== host.id);
                      void patchPolicy({ allowedHosts: next });
                    }}
                    label={t(host.labelEn, host.labelId)}
                  />
                </div>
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
                <div
                  key={cat.id}
                  className="k3-elevated flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] text-[var(--k3-text-primary)]"
                >
                  <K3Checkbox
                    checked={checked}
                    onChange={(nextChecked) => {
                      const next = nextChecked
                        ? [...runtimePolicy.approvalRequiredActionCategories, cat.id]
                        : runtimePolicy.approvalRequiredActionCategories.filter((c) => c !== cat.id);
                      void patchPolicy({ approvalRequiredActionCategories: next });
                    }}
                    label={t(cat.labelEn, cat.labelId)}
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5 border-t border-[var(--k3-border-subtle)] pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-[var(--k3-text-primary)]">
                {t("Tool Access & Per-Group Toggles", "Akses Alat & Toggle Per Kategori")}
              </div>
              <p className="text-[10px] text-[var(--k3-text-tertiary)]">
                {strictAllowlistMode
                  ? t(
                      `Strict Allowlist mode: only ${runtimePolicy.toolAllowlist.length} selected tool(s)/pattern(s) are enabled.`,
                      `Mode Allowlist Ketat: hanya ${runtimePolicy.toolAllowlist.length} alat/pola terpilih yang aktif.`,
                    )
                  : runtimePolicy.toolDenylist.length > 0
                    ? t(
                        `All tools enabled except ${runtimePolicy.toolDenylist.length} blocked tool(s).`,
                        `Semua alat aktif kecuali ${runtimePolicy.toolDenylist.length} alat yang diblokir.`,
                      )
                    : t(
                        "All built-in & connected tools are enabled by default. Toggle off any tool or group to block it.",
                        "Semua alat bawaan & konektor aktif secara bawaan. Matikan toggle untuk memblokir alat atau kategori tertentu.",
                      )}
              </p>
            </div>
            {runtimePolicy.toolAllowlist.length > 0 || runtimePolicy.toolDenylist.length > 0 ? (
              <button
                type="button"
                onClick={() => void patchPolicy({ toolAllowlist: [], toolDenylist: [] })}
                className="k3-cta-secondary inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium"
              >
                <RotateCcw className="h-3 w-3" />
                {t("Reset all to allowed", "Reset semua ke aktif")}
              </button>
            ) : null}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--k3-text-tertiary)]" />
            <input
              type="text"
              value={toolSearchQuery}
              onChange={(e) => setToolSearchQuery(e.target.value)}
              placeholder={t(
                "Search tools (e.g. gmail, github, pdf, git, shell)...",
                "Cari alat (mis. gmail, github, pdf, git, shell)...",
              )}
              className="k3-input w-full rounded-lg py-1.5 pr-2.5 pl-8 text-[11px]"
            />
          </div>

          <div className="space-y-1.5">
            {filteredToolGroups.map((group) => {
              const isExpanded = toolSearchQuery.trim().length > 0 || expandedGroups.has(group.id);
              const groupToolNames = group.tools.map((tool) => tool.name);
              const enabledCount = groupToolNames.filter((name) => isToolEnabledInUi(name)).length;
              const allEnabled = enabledCount === groupToolNames.length;
              return (
                <div
                  key={group.id}
                  className="k3-elevated overflow-hidden rounded-xl border border-[var(--k3-border-subtle)]"
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGroups((prev) => {
                          const next = new Set(prev);
                          if (next.has(group.id)) next.delete(group.id);
                          else next.add(group.id);
                          return next;
                        })
                      }
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[11.5px] font-semibold text-[var(--k3-text-primary)]">
                            {language === "id" ? group.labelId : group.label}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold ${
                              enabledCount === groupToolNames.length
                                ? "bg-emerald-500/15 text-emerald-300"
                                : enabledCount === 0
                                  ? "bg-rose-500/15 text-rose-300"
                                  : "bg-amber-500/15 text-amber-300"
                            }`}
                          >
                            {enabledCount}/{groupToolNames.length}
                          </span>
                        </div>
                        <div className="truncate text-[10px] text-[var(--k3-text-tertiary)]">
                          {language === "id" ? group.descriptionId : group.description}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleToolGroup(groupToolNames, !allEnabled)}
                      className="k3-cta-secondary shrink-0 rounded-md px-2 py-0.5 text-[10px] font-medium"
                    >
                      {allEnabled ? t("Block group", "Blokir grup") : t("Enable all", "Aktifkan semua")}
                    </button>
                  </div>

                  {isExpanded ? (
                    <div className="divide-y divide-[var(--k3-border-subtle)] border-t border-[var(--k3-border-subtle)] bg-[var(--k3-bg-pane)]/60">
                      {group.tools.map((tool) => {
                        const enabled = isToolEnabledInUi(tool.name);
                        return (
                          <div
                            key={tool.name}
                            className="flex items-center justify-between gap-2.5 px-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-medium text-[var(--k3-text-primary)]">
                                  {language === "id" ? tool.labelId : tool.label}
                                </span>
                                <code className="rounded bg-[var(--k3-bg-elevated)] px-1 py-0.5 font-mono text-[9.5px] text-[var(--k3-text-secondary)]">
                                  {tool.name}
                                </code>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${RISK_BADGE_CLASS[tool.risk] ?? "bg-white/10 text-[var(--k3-text-secondary)]"}`}
                                >
                                  {tool.risk}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[10px] text-[var(--k3-text-tertiary)]">
                                {language === "id" ? tool.descriptionId : tool.description}
                              </div>
                            </div>
                            <K3Switch
                              checked={enabled}
                              onChange={(nextChecked) => toggleSingleTool(tool.name, nextChecked)}
                              ariaLabel={t(`Toggle tool ${tool.name}`, `Aktifkan alat ${tool.name}`)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={() => setAdvancedPatternsOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)]"
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>
                {advancedPatternsOpen
                  ? t("Hide custom wildcard patterns", "Sembunyikan pola wildcard lanjutan")
                  : t(
                      "Advanced custom wildcard patterns (Allowlist / Denylist)",
                      "Pola wildcard lanjutan (Allowlist / Denylist)",
                    )}
              </span>
            </button>
            {advancedPatternsOpen ? (
              <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <div className="mb-1 text-[10.5px] text-[var(--k3-text-tertiary)]">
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
                  <div className="mb-1 text-[10.5px] text-[var(--k3-text-tertiary)]">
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
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
