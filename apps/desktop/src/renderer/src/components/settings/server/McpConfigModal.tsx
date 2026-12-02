import { MCP_SECRET_MASK, type McpServer } from "@sapbot/contracts";
import { AlertTriangle, ChevronDown, ChevronRight, Eye, EyeOff, Loader2, X } from "lucide-react";
import type React from "react";
import { useEffect, useId, useState } from "react";
import type { MarketplaceAppEntry } from "../../../data/marketplace-catalog";
import { useI18n } from "../../../i18n";
import { BrandIcon } from "../../BrandIcon.js";
import {
  formatArgsString,
  McpKeyValueEditor,
  type McpKeyValuePair,
  mcpPairsToRecord,
  parseArgsString,
  recordToMcpPairs,
} from "./McpKeyValueEditor.js";

export interface McpConfigModalProps {
  open: boolean;
  appEntry?: MarketplaceAppEntry | null;
  existingServer?: McpServer | null;
  isRemoteLinux?: boolean;
  onClose: () => void;
  onSaved: (server: McpServer) => Promise<void> | void;
  onNotify: (msg: string) => void;
}

export function McpConfigModal({
  open,
  appEntry,
  existingServer,
  isRemoteLinux = false,
  onClose,
  onSaved,
  onNotify,
}: McpConfigModalProps): React.JSX.Element | null {
  const { language, t } = useI18n();
  const uid = useId();
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<"stdio" | "http">("stdio");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [envPairs, setEnvPairs] = useState<McpKeyValuePair[]>([]);
  const [headerPairs, setHeaderPairs] = useState<McpKeyValuePair[]>([]);
  const [reqEnvValues, setReqEnvValues] = useState<Record<string, string>>({});
  const [reqHeaderValues, setReqHeaderValues] = useState<Record<string, string>>({});
  const [reqArgValues, setReqArgValues] = useState<string[]>([]);
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorText(existingServer?.lastError ?? null);
    setRevealedKeys({});
    setSaving(false);

    if (appEntry) {
      setName(existingServer?.name ?? appEntry.name);
      setTransport(existingServer?.transport ?? appEntry.transport);
      setCommand(existingServer?.command ?? appEntry.command);
      setUrl(existingServer?.url ?? appEntry.url ?? "");
      setEnabled(existingServer?.enabled ?? true);

      const reqEnvKeys = new Set((appEntry.requiredEnv ?? []).map((item) => item.key));
      const reqHeaderKeys = new Set((appEntry.requiredHeaders ?? []).map((item) => item.key));

      const nextReqEnv: Record<string, string> = {};
      for (const req of appEntry.requiredEnv ?? []) {
        nextReqEnv[req.key] = existingServer?.env?.[req.key] ?? "";
      }
      setReqEnvValues(nextReqEnv);

      const nextReqHeaders: Record<string, string> = {};
      for (const req of appEntry.requiredHeaders ?? []) {
        nextReqHeaders[req.key] = existingServer?.headers?.[req.key] ?? "";
      }
      setReqHeaderValues(nextReqHeaders);

      const extraEnv = Object.fromEntries(
        Object.entries(existingServer?.env ?? {}).filter(([k]) => !reqEnvKeys.has(k)),
      );
      const extraHeaders = Object.fromEntries(
        Object.entries(existingServer?.headers ?? {}).filter(([k]) => !reqHeaderKeys.has(k)),
      );
      setEnvPairs(recordToMcpPairs(extraEnv));
      setHeaderPairs(recordToMcpPairs(extraHeaders));

      const reqArgs = appEntry.requiredArgs ?? [];
      const baseArgs = existingServer?.args ?? appEntry.args;
      if (reqArgs.length > 0) {
        const extracted: string[] = [];
        for (const reqArg of reqArgs) {
          if (reqArg.flag) {
            const flagIdx = baseArgs.indexOf(reqArg.flag);
            extracted.push((flagIdx !== -1 ? baseArgs[flagIdx + 1] : undefined) ?? reqArg.defaultValue ?? "");
          } else {
            const lastArg = baseArgs[appEntry.args.length - 1];
            extracted.push(lastArg ?? reqArg.defaultValue ?? "");
          }
        }
        setReqArgValues(extracted);
      } else {
        setReqArgValues([]);
      }
      setArgsText(formatArgsString(baseArgs));
      setShowAdvanced(false);
    } else if (existingServer) {
      setName(existingServer.name);
      setTransport(existingServer.transport);
      setCommand(existingServer.command ?? "");
      setArgsText(formatArgsString(existingServer.args));
      setUrl(existingServer.url ?? "");
      setEnabled(existingServer.enabled);
      setReqEnvValues({});
      setReqHeaderValues({});
      setReqArgValues([]);
      setEnvPairs(recordToMcpPairs(existingServer.env));
      setHeaderPairs(recordToMcpPairs(existingServer.headers));
      setShowAdvanced(true);
    }
  }, [open, appEntry, existingServer]);

  if (!open) return null;

  const isEditing = Boolean(existingServer);
  const reqEnvList = appEntry?.requiredEnv ?? [];
  const reqHeaderList = appEntry?.requiredHeaders ?? [];
  const reqArgList = appEntry?.requiredArgs ?? [];
  const isMacOnlyOnLinux = appEntry?.platform === "macos" && isRemoteLinux;
  const setupHint = language === "id" ? appEntry?.setupHintId : appEntry?.setupHint;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorText(t("Server name is required.", "Nama server wajib diisi."));
      return;
    }
    if (transport === "stdio" && !command.trim()) {
      setErrorText(t("Command is required for STDIO MCP.", "Perintah wajib diisi untuk MCP STDIO."));
      return;
    }
    if (transport === "http" && !url.trim()) {
      setErrorText(t("Endpoint URL is required for HTTP MCP.", "URL endpoint wajib diisi untuk MCP HTTP."));
      return;
    }

    for (const req of reqEnvList) {
      if (req.required && !reqEnvValues[req.key]?.trim()) {
        setErrorText(
          t(`${language === "id" ? req.labelId : req.label} is required.`, `${req.labelId} wajib diisi.`),
        );
        return;
      }
    }
    for (const req of reqHeaderList) {
      if (req.required && !reqHeaderValues[req.key]?.trim()) {
        setErrorText(
          t(`${language === "id" ? req.labelId : req.label} is required.`, `${req.labelId} wajib diisi.`),
        );
        return;
      }
    }
    for (const [i, reqArg] of reqArgList.entries()) {
      if (reqArg.required && !reqArgValues[i]?.trim()) {
        setErrorText(
          t(
            `${language === "id" ? reqArg.labelId : reqArg.label} is required.`,
            `${reqArg.labelId} wajib diisi.`,
          ),
        );
        return;
      }
    }

    let finalArgs = parseArgsString(argsText);
    if (appEntry && reqArgList.length > 0 && !showAdvanced) {
      const builtArgs = [...appEntry.args];
      for (const [i, reqArg] of reqArgList.entries()) {
        const val = reqArgValues[i]?.trim() ?? "";
        if (reqArg.flag) {
          const idx = builtArgs.indexOf(reqArg.flag);
          if (idx !== -1) {
            if (idx + 1 < builtArgs.length) {
              builtArgs[idx + 1] = val;
            } else {
              builtArgs.push(val);
            }
          } else if (val) {
            builtArgs.push(reqArg.flag, val);
          }
        } else if (builtArgs.length > 0) {
          builtArgs[builtArgs.length - 1] = val;
        } else if (val) {
          builtArgs.push(val);
        }
      }
      finalArgs = builtArgs;
    }

    const combinedEnv: Record<string, string> = { ...mcpPairsToRecord(envPairs) };
    for (const req of reqEnvList) {
      const val = reqEnvValues[req.key]?.trim() ?? "";
      if (val) {
        combinedEnv[req.key] = val;
      }
    }

    const combinedHeaders: Record<string, string> = { ...mcpPairsToRecord(headerPairs) };
    for (const req of reqHeaderList) {
      const val = reqHeaderValues[req.key]?.trim() ?? "";
      if (val) {
        combinedHeaders[req.key] = val;
      }
    }

    setSaving(true);
    setErrorText(null);
    try {
      const saved = existingServer
        ? await window.sapbot.updateMcpServer({
            id: existingServer.id,
            name: name.trim(),
            transport,
            command: transport === "stdio" ? command.trim() : null,
            args: transport === "stdio" ? finalArgs : [],
            env: combinedEnv,
            url: transport === "http" ? url.trim() : null,
            headers: combinedHeaders,
            enabled,
          })
        : await window.sapbot.createMcpServer({
            name: name.trim(),
            transport,
            command: transport === "stdio" ? command.trim() : null,
            args: transport === "stdio" ? finalArgs : [],
            env: combinedEnv,
            url: transport === "http" ? url.trim() : null,
            headers: combinedHeaders,
            enabled,
          });

      if (!saved) {
        throw new Error(t("MCP server no longer exists.", "Server MCP sudah tidak ditemukan."));
      }

      await onSaved(saved);

      if (!saved.enabled) {
        onNotify(t(`Saved ${saved.name} (paused).`, `${saved.name} disimpan (dijeda).`));
        onClose();
        return;
      }

      if (saved.status === "connected") {
        onNotify(
          t(
            `Connected ${saved.name} (${saved.tools.length} tools)!`,
            `${saved.name} terhubung (${saved.tools.length} alat)!`,
          ),
        );
        onClose();
        return;
      }

      setErrorText(
        saved.lastError ??
          t(
            `Saved, but connection check returned "${saved.status}". Verify credentials or endpoint below.`,
            `Tersimpan, tetapi pemeriksaan koneksi berstatus "${saved.status}". Periksa token atau konfigurasi di bawah.`,
          ),
      );
      onNotify(
        t(
          `${saved.name} saved (${saved.status}): check configuration.`,
          `${saved.name} tersimpan (${saved.status}): periksa konfigurasi.`,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorText(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-800 bg-[#0F1117] p-5 text-xs text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
          <div className="flex min-w-0 items-center gap-3">
            <BrandIcon name={name || appEntry?.name || "MCP"} size="md" fallbackColor="#2CE58B" />
            <div className="min-w-0">
              <h3 className="truncate text-sm font-bold text-white">
                {isEditing
                  ? t(`Configure ${name}`, `Atur ${name}`)
                  : t(
                      `Connect ${appEntry?.name ?? "MCP Server"}`,
                      `Hubungkan ${appEntry?.name ?? "Server MCP"}`,
                    )}
              </h3>
              {appEntry ? (
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {language === "id" ? appEntry.descriptionId : appEntry.description}
                </p>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Tutup")}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {isMacOnlyOnLinux ? (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div>
                <div className="font-semibold">{t("macOS-only integration", "Integrasi khusus macOS")}</div>
                <p className="mt-0.5 text-amber-200/85">
                  {t(
                    "This app connects to a remote Linux VPS, where macOS local tools cannot run unless hosted on a local Mac.",
                    "Anda sedang terhubung ke VPS Linux; aplikasi khusus macOS tidak dapat berjalan di container Linux.",
                  )}
                </p>
              </div>
            </div>
          ) : null}

          {setupHint ? (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-[11px] leading-relaxed text-sky-200">
              {setupHint}
            </div>
          ) : null}

          {errorText ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-[11px] text-rose-200">
              <span className="font-semibold">{t("Connection error: ", "Kendala koneksi: ")}</span>
              {errorText}
            </div>
          ) : null}

          {reqArgList.length > 0 ? (
            <div className="space-y-3">
              {reqArgList.map((reqArg, idx) => {
                const argInputId = `${uid}-arg-${idx}`;
                return (
                  <div key={`${reqArg.label}-${idx}`} className="space-y-1">
                    <label htmlFor={argInputId} className="block text-[11px] font-semibold text-slate-300">
                      {language === "id" ? reqArg.labelId : reqArg.label}
                      {reqArg.required ? <span className="ml-1 text-rose-400">*</span> : null}
                    </label>
                    <input
                      id={argInputId}
                      type="text"
                      value={reqArgValues[idx] ?? ""}
                      onChange={(e) => {
                        const next = [...reqArgValues];
                        next[idx] = e.target.value;
                        setReqArgValues(next);
                      }}
                      placeholder={reqArg.placeholder}
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                    />
                    {(language === "id" ? reqArg.hintId : reqArg.hint) ? (
                      <p className="text-[10.5px] text-slate-400">
                        {language === "id" ? reqArg.hintId : reqArg.hint}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {reqEnvList.length > 0 ? (
            <div className="space-y-3">
              {reqEnvList.map((req) => {
                const envInputId = `${uid}-env-${req.key}`;
                const rawVal = reqEnvValues[req.key] ?? "";
                const isMasked = rawVal === MCP_SECRET_MASK;
                const isSecret = Boolean(req.secret) || isMasked;
                const isRevealed = Boolean(revealedKeys[req.key]) && !isMasked;
                const hint = language === "id" ? req.hintId : req.hint;
                return (
                  <div key={req.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={envInputId} className="block text-[11px] font-semibold text-slate-300">
                        {language === "id" ? req.labelId : req.label}
                        {req.required ? <span className="ml-1 text-rose-400">*</span> : null}
                      </label>
                      <span className="font-mono text-[10px] text-slate-500">{req.key}</span>
                    </div>
                    <div className="relative flex items-center">
                      <input
                        id={envInputId}
                        type={isSecret && !isRevealed ? "password" : "text"}
                        value={rawVal}
                        onFocus={() => {
                          if (rawVal === MCP_SECRET_MASK) {
                            setReqEnvValues((prev) => ({ ...prev, [req.key]: "" }));
                          }
                        }}
                        onChange={(e) => setReqEnvValues((prev) => ({ ...prev, [req.key]: e.target.value }))}
                        placeholder={
                          isMasked
                            ? t("Saved secret (click to replace)", "Rahasia tersimpan (klik untuk ganti)")
                            : (req.placeholder ?? "")
                        }
                        className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 pr-9 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                      />
                      {isSecret && !isMasked ? (
                        <button
                          type="button"
                          onClick={() => setRevealedKeys((prev) => ({ ...prev, [req.key]: !prev[req.key] }))}
                          className="absolute right-2.5 text-slate-400 hover:text-slate-200"
                        >
                          {isRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      ) : null}
                    </div>
                    {hint ? <p className="text-[10.5px] text-slate-400">{hint}</p> : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {reqHeaderList.length > 0 ? (
            <div className="space-y-3">
              {reqHeaderList.map((req) => {
                const hdrInputId = `${uid}-hdr-${req.key}`;
                const rawVal = reqHeaderValues[req.key] ?? "";
                const isMasked = rawVal === MCP_SECRET_MASK;
                const isRevealed = Boolean(revealedKeys[`hdr:${req.key}`]) && !isMasked;
                return (
                  <div key={req.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor={hdrInputId} className="block text-[11px] font-semibold text-slate-300">
                        {language === "id" ? req.labelId : req.label}
                        {req.required ? <span className="ml-1 text-rose-400">*</span> : null}
                      </label>
                      <span className="font-mono text-[10px] text-slate-500">{req.key}</span>
                    </div>
                    <div className="relative flex items-center">
                      <input
                        id={hdrInputId}
                        type={!isRevealed ? "password" : "text"}
                        value={rawVal}
                        onFocus={() => {
                          if (rawVal === MCP_SECRET_MASK) {
                            setReqHeaderValues((prev) => ({ ...prev, [req.key]: "" }));
                          }
                        }}
                        onChange={(e) =>
                          setReqHeaderValues((prev) => ({ ...prev, [req.key]: e.target.value }))
                        }
                        placeholder={
                          isMasked
                            ? t("Saved header (click to replace)", "Header tersimpan (klik untuk ganti)")
                            : (req.placeholder ?? "")
                        }
                        className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 pr-9 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                      />
                      {!isMasked ? (
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedKeys((prev) => ({
                              ...prev,
                              [`hdr:${req.key}`]: !prev[`hdr:${req.key}`],
                            }))
                          }
                          className="absolute right-2.5 text-slate-400 hover:text-slate-200"
                        >
                          {isRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {appEntry ? (
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400 hover:text-slate-200"
            >
              {showAdvanced ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>
                {t(
                  "Advanced configuration (command, env & headers)",
                  "Pengaturan lanjutan (perintah, env & header)",
                )}
              </span>
            </button>
          ) : null}

          {!appEntry || showAdvanced ? (
            <div className="space-y-3 rounded-xl border border-slate-800/80 bg-slate-900/40 p-3">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${uid}-name`} className="mb-1 block text-[11px] text-slate-400">
                    {t("Server Name", "Nama Server")}
                  </label>
                  <input
                    id={`${uid}-name`}
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label htmlFor={`${uid}-transport`} className="mb-1 block text-[11px] text-slate-400">
                    {t("Transport", "Transpor")}
                  </label>
                  <select
                    id={`${uid}-transport`}
                    value={transport}
                    onChange={(e) => setTransport(e.target.value as "stdio" | "http")}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-sky-500"
                  >
                    <option value="stdio">STDIO</option>
                    <option value="http">HTTP / Streamable HTTP</option>
                  </select>
                </div>
              </div>

              {transport === "stdio" ? (
                <div className="space-y-2.5">
                  <div>
                    <label htmlFor={`${uid}-command`} className="mb-1 block text-[11px] text-slate-400">
                      {t("Command", "Perintah")}
                    </label>
                    <input
                      id={`${uid}-command`}
                      type="text"
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label htmlFor={`${uid}-args`} className="mb-1 block text-[11px] text-slate-400">
                      {t("Arguments", "Argumen")}
                    </label>
                    <input
                      id={`${uid}-args`}
                      type="text"
                      value={argsText}
                      onChange={(e) => setArgsText(e.target.value)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>
                  <McpKeyValueEditor
                    title={t("Environment Variables (ENV)", "Variabel Lingkungan (ENV)")}
                    pairs={envPairs}
                    onChange={setEnvPairs}
                    keyPlaceholder="NOTION_TOKEN"
                    valuePlaceholder="ntn_..."
                  />
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div>
                    <label htmlFor={`${uid}-url`} className="mb-1 block text-[11px] text-slate-400">
                      {t("Endpoint URL", "URL Endpoint")}
                    </label>
                    <input
                      id={`${uid}-url`}
                      type="text"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://mcp.example.com/mcp"
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
                    />
                  </div>
                  <McpKeyValueEditor
                    title={t("HTTP Headers (Auth / Custom)", "Header HTTP (Autentikasi / Kustom)")}
                    pairs={headerPairs}
                    onChange={setHeaderPairs}
                    keyPlaceholder="Authorization"
                    valuePlaceholder="Bearer ntn_..."
                    treatAllValuesSecret
                  />
                </div>
              )}

              <label className="flex items-center gap-2 pt-1 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950"
                />
                <span>{t("Enable & probe immediately on save", "Aktifkan & uji koneksi saat disimpan")}</span>
              </label>
            </div>
          ) : null}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-slate-800/80 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            {t("Cancel", "Batal")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-[#090A0C] hover:bg-emerald-400 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            <span>
              {saving
                ? t("Connecting...", "Menghubungkan...")
                : isEditing
                  ? t("Save & Test Connection", "Simpan & Uji Koneksi")
                  : t("Connect & Test", "Hubungkan & Uji")}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}
