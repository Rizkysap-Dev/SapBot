import {
  getProviderModels,
  type ProviderAvailability,
  type ReadinessDiagnosticsSummary,
  type ServerSettings,
} from "@sapbot/contracts";
import { RefreshCw, Search, Trash2 } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useI18n } from "../../../i18n";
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

  const normalizedQuery = modelQuery.trim().toLowerCase();

  return (
    <div className="space-y-6">
      <SettingsCardGroup
        title={t("Failover Backup Models & Context Tuning", "Model Cadangan Failover & Konteks")}
      >
        <div className="space-y-2.5 p-4">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {t("Host fallback backup models", "Rantai model cadangan failover")} (
              {serverSettings.backupModels.length}/8)
            </div>
            <div className="text-[11px] text-slate-400">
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
                  className="sapbot-matte-inset inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] text-slate-200"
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
                    className="text-slate-400 hover:text-rose-400"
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
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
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
                className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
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
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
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
            <p className="text-slate-400">
              {t(
                "Hide models you do not use so agent dropdowns stay clean. Hidden:",
                "Sembunyikan model yang jarang dipakai agar pilihan tetap ringkas. Tersembunyi:",
              )}{" "}
              <span className="font-semibold text-amber-300">{serverSettings.hiddenModels.length}</span>
            </p>
            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="search"
                value={modelQuery}
                onChange={(e) => setModelQuery(e.target.value)}
                placeholder={t("Filter models...", "Cari model...")}
                className="w-48 rounded-lg border border-slate-800 bg-slate-950 py-1 pr-2.5 pl-8 text-xs text-slate-100"
              />
            </div>
          </div>
          <div className="grid max-h-60 grid-cols-1 gap-1.5 overflow-y-auto md:grid-cols-2">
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
                    <label
                      key={key}
                      className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 hover:border-slate-700"
                    >
                      <span className="min-w-0 truncate pr-2">
                        <span className="font-medium text-slate-200">{m.name}</span>{" "}
                        <span className="font-mono text-[10px] text-slate-500">({prov.displayName})</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={!hidden}
                        onChange={() => {
                          const next = hidden
                            ? serverSettings.hiddenModels.filter((x) => x !== key && x !== m.id)
                            : [...serverSettings.hiddenModels, key];
                          void onUpdateServer({ hiddenModels: next });
                        }}
                        className="h-3.5 w-3.5 accent-emerald-500"
                      />
                    </label>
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
              <div className="font-semibold text-slate-200">
                {readiness
                  ? t(
                      `Ready: ${readiness.counts.ready} • Needs Setup: ${readiness.counts.needsConfig} • Unverified: ${readiness.counts.unverified}`,
                      `Siap: ${readiness.counts.ready} • Perlu Pengaturan: ${readiness.counts.needsConfig} • Belum Diverifikasi: ${readiness.counts.unverified}`,
                    )
                  : t(
                      "Check credentials, quota, host connectivity, MCP servers, and skills per agent.",
                      "Periksa kredensial, kuota, koneksi host, MCP, dan skill tiap agen.",
                    )}
              </div>
              {readiness && (
                <div className="text-[11px] text-slate-400">
                  {t("Host mode:", "Mode server:")} {readiness.hostMode} • Mac Node:{" "}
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingReadiness ? "animate-spin" : ""}`} />
              <span>{t("Run Check", "Periksa Kesiapan")}</span>
            </button>
          </div>

          {readiness && readiness.agents.length > 0 && (
            <div className="space-y-2">
              {readiness.agents.map((rep) => (
                <div
                  key={rep.agentId}
                  className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-100">{rep.agentName}</span>
                      <span className="ml-2 text-[11px] text-slate-400">
                        {rep.providerId}/{rep.model || "default"}
                      </span>
                    </div>
                    <span
                      className={
                        rep.status === "ready"
                          ? "rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300"
                          : rep.status === "needs_config"
                            ? "rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300"
                            : "rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300"
                      }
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
                        className={
                          chk.status === "ready"
                            ? "rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-200"
                            : chk.status === "needs_config"
                              ? "rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-200"
                              : "rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200"
                        }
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
                    <div className="text-[11px] text-rose-300">{rep.blockers.join(" • ")}</div>
                  )}
                  {rep.warnings.length > 0 && (
                    <div className="text-[11px] text-amber-300">{rep.warnings.join(" • ")}</div>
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
