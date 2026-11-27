import type {
  BundleComponentSelection,
  BundleConflictResolution,
  BundleConflictResolutionAction,
  BundleImportPreview,
  BundleImportResult,
} from "@sapbot/contracts";
import { AlertTriangle, Check, FileArchive, ShieldAlert, Upload, X } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../../i18n";

export interface BundleImportWizardModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: BundleImportResult) => Promise<void>;
  onNotify: (msg: string) => void;
}

const DEFAULT_INCLUDE: BundleComponentSelection = {
  personalSettings: true,
  serverSettings: true,
  agents: true,
  mcpServers: true,
  promptTemplates: true,
  routines: true,
  workflows: true,
  skills: true,
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function BundleImportWizardModal({
  open,
  onClose,
  onImported,
  onNotify,
}: BundleImportWizardModalProps): React.JSX.Element | null {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>("");
  const [payload, setPayload] = useState<{ bundle?: unknown; zipBase64?: string } | null>(null);
  const [include, setInclude] = useState<BundleComponentSelection>(DEFAULT_INCLUDE);
  const [stagedActivation, setStagedActivation] = useState<boolean>(true);
  const [activateRoutines, setActivateRoutines] = useState<boolean>(false);
  const [activateMcpServers, setActivateMcpServers] = useState<boolean>(false);
  const [resolutions, setResolutions] = useState<Record<string, BundleConflictResolution>>({});
  const [preview, setPreview] = useState<BundleImportPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [applying, setApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  const buildOptions = useCallback(() => {
    return {
      include,
      stagedActivation,
      activateRoutines: stagedActivation ? activateRoutines : undefined,
      activateMcpServers: stagedActivation ? activateMcpServers : undefined,
      conflictResolutions: Object.values(resolutions),
      sourceLabel: sourceLabel || undefined,
    };
  }, [activateMcpServers, activateRoutines, include, resolutions, sourceLabel, stagedActivation]);

  const runPreview = useCallback(
    async (nextPayload: { bundle?: unknown; zipBase64?: string }, nextOptions = buildOptions()) => {
      setLoadingPreview(true);
      setErrorMsg(null);
      try {
        const nextPreview = await window.sapbot.previewInstanceBundle({
          ...nextPayload,
          options: nextOptions,
        });
        setPreview(nextPreview);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : t("Failed to inspect bundle preview.", "Gagal memeriksa pratinjau bundel."),
        );
      } finally {
        setLoadingPreview(false);
      }
    },
    [buildOptions, t],
  );

  useEffect(() => {
    if (!open || !payload) return;
    void runPreview(payload, buildOptions());
  }, [open, payload, buildOptions, runPreview]);

  const availableTargetAgentNames = useMemo(() => {
    if (!preview) return [];
    const names = new Set<string>(preview.existingAgents.map((a) => a.name));
    for (const item of preview.items) {
      if (item.component === "agent" && item.action === "create") {
        names.add(item.title);
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [preview]);

  if (!open) return null;

  const handleFileChange = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setResolutions({});
    setSourceLabel(file.name);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const isZip =
        file.name.toLowerCase().endsWith(".zip") || (buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b);
      if (isZip) {
        setPayload({ zipBase64: bytesToBase64(buf) });
      } else {
        const text = new TextDecoder().decode(buf);
        const parsed: unknown = JSON.parse(text);
        setPayload({ bundle: parsed });
      }
    } catch (err) {
      setPayload(null);
      setPreview(null);
      setErrorMsg(err instanceof Error ? err.message : t("Invalid bundle file.", "File bundel tidak valid."));
    }
  };

  const setConflictResolution = (
    conflictId: string,
    action: BundleConflictResolutionAction,
    targetAgentName?: string,
  ) => {
    setResolutions((prev) => ({
      ...prev,
      [conflictId]: {
        conflictId,
        action,
        ...(targetAgentName ? { targetAgentName } : {}),
      },
    }));
  };

  const handleApply = async () => {
    if (!payload) return;
    setApplying(true);
    setErrorMsg(null);
    try {
      const res = await window.sapbot.importInstanceBundleWithOptions({
        ...payload,
        options: buildOptions(),
      });
      await onImported(res);
      onNotify(res.summary);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : t("Failed to import bundle.", "Gagal mengimpor bundel."),
      );
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("Close", "Tutup")}
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-black/75 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("Bundle Preview & Staged Import", "Pratinjau & Impor Bertahap Bundel")}
        className="relative z-10 flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0d1016] text-slate-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <FileArchive className="h-4 w-4 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold">
                {t("Bundle Import Preview & Staged Activation", "Pratinjau Impor Bundel & Aktivasi Bertahap")}
              </h3>
              <p className="text-[11px] text-slate-400">
                {t(
                  "Inspect diffs, resolve missing-agent conflicts, and keep automation staged inactive until ready.",
                  "Tinjau perubahan, selesaikan konflik agen hilang, dan tahan otomasi dalam status nonaktif sebelum diaktifkan.",
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Tutup")}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-200">
                {sourceLabel ||
                  t(
                    "Select a .zip or .sapbot-bundle.json snapshot",
                    "Pilih snapshot .zip atau .sapbot-bundle.json",
                  )}
              </div>
              {preview && (
                <div className="text-[11px] text-slate-400">
                  {t("Version", "Versi")} {preview.bundleSummary.appVersion} •{" "}
                  {new Date(preview.bundleSummary.exportedAt).toLocaleString()}
                </div>
              )}
            </div>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,.json,application/zip,application/json"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>
                  {sourceLabel
                    ? t("Choose Different File", "Pilih File Lain")
                    : t("Choose Bundle File", "Pilih File Bundel")}
                </span>
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {loadingPreview && !preview && (
            <div className="py-6 text-center text-slate-400">
              {t(
                "Inspecting bundle diff and checking conflicts...",
                "Memeriksa diff bundel dan konflik target...",
              )}
            </div>
          )}

          {preview && (
            <>
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
                <div className="font-semibold text-slate-200">
                  {t("1. Select Components to Import", "1. Pilih Komponen yang Diimpor")}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      ["agents", t("Agents", "Agen")],
                      ["skills", t("Skills", "Skill")],
                      ["mcpServers", t("MCP Apps", "Aplikasi MCP")],
                      ["routines", t("Routines", "Rutinitas")],
                      ["workflows", t("Workflows", "Alur Kerja")],
                      ["promptTemplates", t("Prompts", "Templat Prompt")],
                      ["personalSettings", t("Personal Settings", "Setelan Pribadi")],
                      ["serverSettings", t("Server Settings", "Setelan Server")],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-[11px]"
                    >
                      <input
                        type="checkbox"
                        checked={include[key]}
                        onChange={(e) => setInclude((prev) => ({ ...prev, [key]: e.target.checked }))}
                        className="accent-emerald-500"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-200">
                    {t("2. Staged Activation Policy", "2. Kebijakan Aktivasi Bertahap")}
                  </div>
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    {t("Safety Recommended", "Direkomendasikan")}
                  </span>
                </div>
                <label className="flex cursor-pointer items-start gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={stagedActivation}
                    onChange={(e) => setStagedActivation(e.target.checked)}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <span>
                    {t(
                      "Stage imported schedules and MCP servers inactive so nothing executes unexpectedly before readiness verification.",
                      "Simpan jadwal dan server MCP yang diimpor dalam status nonaktif agar tidak langsung berjalan sebelum diverifikasi.",
                    )}
                  </span>
                </label>
                {stagedActivation && (
                  <div className="flex flex-wrap gap-4 pl-5 pt-1 text-[11px] text-slate-400">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={activateRoutines}
                        onChange={(e) => setActivateRoutines(e.target.checked)}
                        className="accent-amber-400"
                      />
                      <span>
                        {t("Activate imported routines immediately", "Langsung aktifkan rutinitas")}
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={activateMcpServers}
                        onChange={(e) => setActivateMcpServers(e.target.checked)}
                        className="accent-amber-400"
                      />
                      <span>
                        {t("Enable imported MCP servers immediately", "Langsung aktifkan server MCP")}
                      </span>
                    </label>
                  </div>
                )}
              </div>

              {preview.conflicts.length > 0 && (
                <div className="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/5 p-3.5">
                  <div className="flex items-center gap-2 font-semibold text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    <span>
                      {t(
                        `3. Conflict & Missing-Target Resolution (${preview.conflicts.length})`,
                        `3. Penyelesaian Konflik & Target Hilang (${preview.conflicts.length})`,
                      )}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {preview.conflicts.map((conflict) => {
                      const current = resolutions[conflict.conflictId];
                      const activeAction = current?.action ?? conflict.defaultAction;
                      return (
                        <div
                          key={conflict.conflictId}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 text-[11px]"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2 font-medium text-slate-100">
                              <span
                                className={
                                  conflict.severity === "blocking"
                                    ? "rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300"
                                    : conflict.severity === "warning"
                                      ? "rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300"
                                      : "rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                                }
                              >
                                {conflict.component}
                              </span>
                              <span>{conflict.title}</span>
                            </div>
                            <p className="text-slate-400">{conflict.reason}</p>
                          </div>
                          {conflict.allowedActions.length > 1 && (
                            <div className="flex items-center gap-1.5">
                              <select
                                aria-label={conflict.title}
                                value={activeAction}
                                onChange={(e) => {
                                  const nextAction = e.target.value as BundleConflictResolutionAction;
                                  setConflictResolution(
                                    conflict.conflictId,
                                    nextAction,
                                    nextAction === "map_agent"
                                      ? (current?.targetAgentName ?? availableTargetAgentNames[0])
                                      : undefined,
                                  );
                                }}
                                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                              >
                                {conflict.allowedActions.map((act) => (
                                  <option key={act} value={act}>
                                    {act === "skip"
                                      ? t("Skip", "Lewati")
                                      : act === "map_agent"
                                        ? t("Map to Agent", "Petakan ke Agen")
                                        : act === "promote_shared"
                                          ? t("Promote to Shared", "Jadikan Shared")
                                          : t("Overwrite", "Timpa")}
                                  </option>
                                ))}
                              </select>
                              {activeAction === "map_agent" && (
                                <select
                                  value={current?.targetAgentName ?? availableTargetAgentNames[0] ?? ""}
                                  onChange={(e) =>
                                    setConflictResolution(conflict.conflictId, "map_agent", e.target.value)
                                  }
                                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                                >
                                  {availableTargetAgentNames.map((name) => (
                                    <option key={name} value={name}>
                                      {name}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-200">
                    {t("4. Preview Diff Summary", "4. Ringkasan Pratinjau Diff")}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    +{preview.counts.agentsCreate} {t("agents", "agen")} • +
                    {preview.counts.skillsCreate + preview.counts.skillsOverwrite} skills • +
                    {preview.counts.mcpCreate} MCP • +{preview.counts.routinesCreate}{" "}
                    {t("routines", "rutinitas")} • +{preview.counts.workflowsCreate} workflows
                  </div>
                </div>
                {preview.settingsDiff.ignoredProtectedServerKeys.length > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px] text-sky-300">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>
                      {t(
                        `Host-protected keys excluded automatically: ${preview.settingsDiff.ignoredProtectedServerKeys.join(", ")}`,
                        `Kunci dilindungi host otomatis dikecualikan: ${preview.settingsDiff.ignoredProtectedServerKeys.join(", ")}`,
                      )}
                    </span>
                  </div>
                )}
                <div className="max-h-48 divide-y divide-slate-800/80 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950">
                  {preview.items.map((item) => (
                    <div
                      key={`${item.component}:${item.key}`}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span className="mr-2 uppercase text-[10px] text-slate-500">{item.component}</span>
                        <span className="font-medium text-slate-200">{item.title}</span>
                        {item.subtitle && <span className="ml-2 text-slate-400">{item.subtitle}</span>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {item.stagedInactive && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                            {t("Staged Inactive", "Nonaktif Awal")}
                          </span>
                        )}
                        <span
                          className={
                            item.action === "create"
                              ? "rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300"
                              : item.action === "overwrite"
                                ? "rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
                                : item.action === "conflict"
                                  ? "rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300"
                                  : "rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400"
                          }
                        >
                          {item.action}
                        </span>
                      </div>
                    </div>
                  ))}
                  {preview.items.length === 0 && (
                    <div className="px-3 py-4 text-center text-slate-500">
                      {t("No components selected.", "Belum ada komponen dipilih.")}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 px-5 py-3.5 text-xs">
          <div className="text-[11px] text-slate-400">
            {preview
              ? preview.counts.blockingConflicts > 0
                ? t(
                    `${preview.counts.blockingConflicts} missing-target item(s) remain unresolved and will be skipped safely unless mapped.`,
                    `${preview.counts.blockingConflicts} item dengan target hilang akan dilewati aman kecuali dipetakan.`,
                  )
                : t("Ready to apply staged configuration.", "Siap menerapkan konfigurasi bertahap.")
              : t("Select a file to preview changes.", "Pilih file untuk melihat pratinjau.")}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 font-medium text-slate-300 hover:bg-slate-800"
            >
              {t("Cancel", "Batal")}
            </button>
            <button
              type="button"
              disabled={!preview || applying || loadingPreview}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              <span>
                {applying ? t("Applying...", "Menerapkan...") : t("Apply Staged Import", "Terapkan Impor")}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
