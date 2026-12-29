import {
  getProviderModels,
  type ProviderAvailability,
  type ReadinessDiagnosticsSummary,
  type ServerSettings,
  type ToolReadinessItem,
} from "@sapbot/contracts";
import { RefreshCw, Search, Trash2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useI18n } from "../../../i18n";
import { K3Checkbox } from "../../K3Primitives.js";
import { K3StatusDot } from "../../ui/HorizonPrimitives";
import { SettingsCardGroup, SettingsSelectRow } from "../SettingsPrimitives.js";

export interface ProviderAdvancedTabProps {
  serverSettings: ServerSettings;
  providers: ProviderAvailability[];
  readiness: ReadinessDiagnosticsSummary | null;
  loadingReadiness: boolean;
  onLoadReadiness: (forceRefresh?: boolean) => Promise<void>;
  onUpdateServer: (patch: Partial<ServerSettings>) => Promise<void>;
}

export function ProviderAdvancedTab({
  serverSettings,
  providers,
  readiness,
  loadingReadiness,
  onLoadReadiness,
  onUpdateServer,
}: ProviderAdvancedTabProps): React.JSX.Element {
  const { t } = useI18n();
  const [backupProviderDraft, setBackupProviderDraft] = useState<string>(
    providers[0]?.id ?? serverSettings.defaultProviderId,
  );
  const [backupModelDraft, setBackupModelDraft] = useState<string>(
    providers[0]?.models[0] ?? providers[0]?.defaultModel ?? "",
  );
  const [modelQuery, setModelQuery] = useState("");
  const [readyNowOnly, setReadyNowOnly] = useState(false);

  const normalizedQuery = modelQuery.trim().toLowerCase();
  const toolRows = (readiness?.tools ?? []).filter((item) => (readyNowOnly ? item.readyNow : true));

  const toolStatusLabel = (item: ToolReadinessItem) =>
    item.status === "ready"
      ? t("Ready", "Siap")
      : item.status === "needs_config"
        ? t("Needs Setup", "Perlu Atur")
        : item.status === "blocked"
          ? t("Blocked", "Diblokir")
          : t("Unverified", "Belum Dicek");

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Failover Backup Models & Context Tuning", "Model Cadangan Failover & Konteks")}
      >
        <div className="space-y-2.5 p-4">
          <div>
            <div className="text-xs font-semibold text-[var(--k3-text-primary)]">
              {t("Host fallback backup models", "Rantai model cadangan failover")} (
              {serverSettings.backupModels.length}/8)
            </div>
            <div className="text-[11px] text-[var(--k3-text-secondary)]">
              {t(
                "Used automatically if an agent's primary model hits rate limits or outages.",
                "Dipakai otomatis saat model utama agen terkena batas kuota atau gangguan.",
              )}
            </div>
          </div>
          {serverSettings.backupModels.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {serverSettings.backupModels.map((bm, idx) => (
                <span
                  key={`${bm.providerId}:${bm.model}:${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-[7px] border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-surface)] px-2.5 py-1 font-mono text-[11px] text-[var(--k3-text-primary)]"
                >
                  <span>
                    {idx + 1}. {bm.providerId}/{bm.model}
                  </span>
                  <button
                    type="button"
                    aria-label={t("Remove backup model", "Hapus model cadangan")}
                    onClick={() =>
                      void onUpdateServer({
                        backupModels: serverSettings.backupModels.filter((_, i) => i !== idx),
                      })
                    }
                    className="text-[var(--k3-text-tertiary)] hover:text-[#E5484D]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          {serverSettings.backupModels.length < 8 && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={t("Backup provider", "Penyedia cadangan")}
                value={backupProviderDraft}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setBackupProviderDraft(nextId);
                  const prov = providers.find((p) => p.id === nextId);
                  setBackupModelDraft(prov?.models[0] ?? prov?.defaultModel ?? "");
                }}
                className="k3-input px-2.5 py-1.5 text-xs"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName}
                  </option>
                ))}
              </select>
              <input
                aria-label={t("Backup model ID", "ID model cadangan")}
                type="text"
                value={backupModelDraft}
                onChange={(e) => setBackupModelDraft(e.target.value)}
                placeholder={t("Backup model ID", "ID model cadangan")}
                className="k3-input min-w-[180px] flex-1 px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  const modelId = backupModelDraft.trim();
                  if (!modelId) return;
                  const exists = serverSettings.backupModels.some(
                    (b) => b.providerId === backupProviderDraft && b.model === modelId,
                  );
                  if (exists) return;
                  void onUpdateServer({
                    backupModels: [
                      ...serverSettings.backupModels,
                      { providerId: backupProviderDraft, model: modelId },
                    ],
                  });
                }}
                className="k3-cta-secondary px-3 py-1.5 text-xs"
              >
                + {t("Add Backup", "Tambah Cadangan")}
              </button>
            </div>
          )}
        </div>
        <SettingsSelectRow
          title={t("Claude Auto-Compact Window", "Jendela Ringkas Otomatis Claude")}
          description={t(
            "Token threshold before automatic conversation compaction triggers.",
            "Ambang batas token sebelum peringkasan percakapan otomatis berjalan.",
          )}
          value={String(serverSettings.claudeCompactWindowTokens)}
          options={[
            { value: "64000", label: t("64,000 tokens", "64.000 token") },
            { value: "128000", label: t("128,000 tokens", "128.000 token") },
            { value: "200000", label: t("200,000 tokens (Default)", "200.000 token (Bawaan)") },
          ]}
          onChange={(val) => void onUpdateServer({ claudeCompactWindowTokens: Number(val) })}
        />
      </SettingsCardGroup>

      <SettingsCardGroup title={t("Visible Models in Model Picker", "Model Terlihat di Pemilih Model")}>
        <div className="space-y-3 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[var(--k3-text-secondary)]">
              {t(
                "Hide models you do not use so agent dropdowns stay clean. Hidden:",
                "Sembunyikan model yang jarang dipakai agar pilihan tetap ringkas. Tersembunyi:",
              )}{" "}
              <span className="font-mono font-semibold text-[#FF9829]">
                {serverSettings.hiddenModels.length}
              </span>
            </p>
            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[var(--k3-text-tertiary)]" />
              <input
                type="search"
                value={modelQuery}
                onChange={(e) => setModelQuery(e.target.value)}
                placeholder={t("Filter models...", "Cari model...")}
                className="k3-input w-48 py-1 pr-2.5 pl-8 text-xs"
              />
            </div>
          </div>
          <div className="k3-surface max-h-60 divide-y divide-[var(--k3-border-subtle)] overflow-y-auto">
            {providers.flatMap((prov) =>
              getProviderModels(prov.id, prov.models, prov.modelLabels)
                .filter(
                  (m) =>
                    !normalizedQuery ||
                    m.name.toLowerCase().includes(normalizedQuery) ||
                    m.id.toLowerCase().includes(normalizedQuery) ||
                    prov.displayName.toLowerCase().includes(normalizedQuery),
                )
                .map((m) => {
                  const key = `${prov.id}:${m.id}`;
                  const hidden =
                    serverSettings.hiddenModels.includes(key) || serverSettings.hiddenModels.includes(m.id);
                  return (
                    <div key={key} className="k3-row-hover flex items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0 truncate pr-2">
                        <span className="font-medium text-[var(--k3-text-primary)]">{m.name}</span>{" "}
                        <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                          ({prov.displayName})
                        </span>
                      </span>
                      <K3Checkbox
                        checked={!hidden}
                        ariaLabel={t(`Show ${m.name} in picker`, `Tampilkan ${m.name} di pemilih`)}
                        onChange={() => {
                          const next = hidden
                            ? serverSettings.hiddenModels.filter((x) => x !== key && x !== m.id)
                            : [...serverSettings.hiddenModels, key];
                          void onUpdateServer({ hiddenModels: next });
                        }}
                      />
                    </div>
                  );
                }),
            )}
          </div>
        </div>
      </SettingsCardGroup>

      <SettingsCardGroup title={t("Agent Readiness & Connectivity Diagnostics", "Diagnostik Kesiapan Agen")}>
        <div className="space-y-3 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-semibold text-[var(--k3-text-primary)]">
                {readiness
                  ? t(
                      `Ready: ${readiness.counts.ready} · Needs Setup: ${readiness.counts.needsConfig} · Unverified: ${readiness.counts.unverified}`,
                      `Siap: ${readiness.counts.ready} · Perlu Pengaturan: ${readiness.counts.needsConfig} · Belum Diverifikasi: ${readiness.counts.unverified}`,
                    )
                  : t(
                      "Check credentials, quota, host connectivity, MCP servers, and skills per agent.",
                      "Periksa kredensial, kuota, koneksi host, MCP, dan skill tiap agen.",
                    )}
              </div>
              {readiness && (
                <div className="font-mono text-[11px] text-[var(--k3-text-secondary)]">
                  {t("Host mode:", "Mode server:")} {readiness.hostMode} · Mac Node:{" "}
                  {readiness.macNodeConnected
                    ? (readiness.macNodeMode ?? t("connected", "terhubung"))
                    : t("offline", "luring")}
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={loadingReadiness}
              onClick={() => void onLoadReadiness(true)}
              className="k3-cta-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingReadiness ? "animate-spin" : ""}`} />
              <span>{t("Run Check", "Periksa Kesiapan")}</span>
            </button>
          </div>

          {readiness?.hostCapabilities && readiness.hostCapabilities.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {readiness.hostCapabilities.map((cap) => (
                <span
                  key={cap.id}
                  title={cap.checkedAt ? `${cap.detail} (${cap.checkedAt})` : cap.detail}
                  className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--k3-border-subtle)] bg-[var(--k3-surface)] px-2 py-0.5 text-[10px] text-[var(--k3-text-primary)]"
                >
                  <K3StatusDot
                    tone={
                      cap.status === "ready"
                        ? "healthy"
                        : cap.status === "needs_config"
                          ? "danger"
                          : "warning"
                    }
                  />
                  <span>
                    {cap.label}:{" "}
                    {cap.status === "ready"
                      ? t("Ready", "Siap")
                      : cap.status === "needs_config"
                        ? (cap.reason ?? t("Needs Setup", "Perlu Atur"))
                        : t("Unverified", "Belum Dicek")}
                  </span>
                </span>
              ))}
            </div>
          )}

          {readiness?.tools && readiness.tools.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[var(--k3-text-primary)]">
                  {t("Tool readiness", "Kesiapan tool")}
                </span>
                <button
                  type="button"
                  onClick={() => setReadyNowOnly((prev) => !prev)}
                  className={`rounded-[6px] border px-2 py-0.5 text-[10px] font-medium ${
                    readyNowOnly
                      ? "border-[#2CE58B]/40 bg-[#2CE58B]/15 text-[#2CE58B]"
                      : "border-[var(--k3-border-subtle)] text-[var(--k3-text-secondary)]"
                  }`}
                >
                  {t("Ready to use now", "Siap dipakai sekarang")}
                </button>
              </div>
              <div className="k3-surface max-h-64 divide-y divide-[var(--k3-border-subtle)] overflow-auto">
                {toolRows.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-semibold text-[var(--k3-text-primary)]">
                        {item.name}
                      </div>
                      <div className="text-[10px] text-[var(--k3-text-tertiary)]">
                        {item.impact} · {item.cost}
                        {item.lastUsedAt
                          ? ` · ${t("Last used", "Terakhir dipakai")} ${item.lastUsedAt.slice(0, 16).replace("T", " ")}`
                          : ` · ${t("Never used", "Belum pernah dipakai")}`}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-[10px] font-semibold ${
                        item.status === "ready"
                          ? "text-[#2CE58B]"
                          : item.status === "needs_config" || item.status === "blocked"
                            ? "text-[#E5484D]"
                            : "text-[#FF9829]"
                      }`}
                    >
                      {toolStatusLabel(item)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {readiness && readiness.agents.length > 0 && (
            <div className="k3-surface divide-y divide-[var(--k3-border-subtle)] overflow-hidden">
              {readiness.agents.map((rep) => (
                <div key={rep.agentId} className="space-y-2 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <K3StatusDot
                        tone={
                          rep.status === "ready"
                            ? "healthy"
                            : rep.status === "needs_config"
                              ? "danger"
                              : "warning"
                        }
                      />
                      <span className="font-semibold text-[var(--k3-text-primary)]">{rep.agentName}</span>
                      <span className="font-mono text-[11px] text-[var(--k3-text-secondary)]">
                        {rep.providerId}/{rep.model || "default"}
                      </span>
                    </div>
                    <span
                      className={`font-mono text-[10px] font-semibold ${
                        rep.status === "ready"
                          ? "text-[#2CE58B]"
                          : rep.status === "needs_config"
                            ? "text-[#E5484D]"
                            : "text-[#FF9829]"
                      }`}
                    >
                      {rep.status === "ready"
                        ? t("Ready", "Siap")
                        : rep.status === "needs_config"
                          ? t("Needs Setup", "Perlu Pengaturan")
                          : t("Unverified", "Belum Diverifikasi")}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {rep.checks.map((chk) => (
                      <span
                        key={chk.area}
                        title={chk.detail}
                        className={`rounded-[6px] border px-2 py-0.5 text-[10px] ${
                          chk.status === "ready"
                            ? "border-[#2CE58B]/25 bg-[#2CE58B]/10 text-[#2CE58B]"
                            : chk.status === "needs_config"
                              ? "border-[#E5484D]/30 bg-[#E5484D]/10 text-[#E5484D]"
                              : "border-[#FF9829]/25 bg-[#FF9829]/10 text-[#FF9829]"
                        }`}
                      >
                        {chk.label}:{" "}
                        {chk.status === "ready"
                          ? t("OK", "Siap")
                          : chk.status === "needs_config"
                            ? t("Missing", "Kurang")
                            : t("Check", "Periksa")}
                      </span>
                    ))}
                  </div>
                  {rep.blockers.length > 0 && (
                    <div className="text-[11px] text-[#E5484D]">{rep.blockers.join(" · ")}</div>
                  )}
                  {rep.warnings.length > 0 && (
                    <div className="text-[11px] text-[#FF9829]">{rep.warnings.join(" · ")}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingsCardGroup>
    </div>
  );
}
