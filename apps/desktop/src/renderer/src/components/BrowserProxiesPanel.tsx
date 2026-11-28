import type { BrowserProxy } from "@sapbot/contracts";
import { Network, Plus, Power, Shield, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { useI18n } from "../i18n.js";
import { PasswordInput } from "./PasswordInput.js";

interface BrowserProxiesPanelProps {
  onNotify?: (msg: string) => void;
}

export function BrowserProxiesPanel({ onNotify }: BrowserProxiesPanelProps) {
  const { t } = useI18n();
  const [proxies, setProxies] = useState<BrowserProxy[]>([]);
  const [name, setName] = useState("");
  const [scheme, setScheme] = useState<"http" | "https" | "socks5">("http");
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("7890");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await window.sapbot.listBrowserProxies();
      setProxies(list);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t("Failed to load browser proxies.", "Gagal memuat proksi peramban."),
      );
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (ev: FormEvent) => {
    ev.preventDefault();
    const numericPort = Number.parseInt(port, 10);
    if (!name.trim() || !host.trim() || Number.isNaN(numericPort) || numericPort < 1 || numericPort > 65535) {
      setErrorMsg(
        t(
          "Provide a valid proxy label, host, and port (1–65535).",
          "Masukkan label proksi, host, dan port yang valid (1–65535).",
        ),
      );
      return;
    }
    setErrorMsg(null);
    try {
      await window.sapbot.createBrowserProxy({
        name: name.trim(),
        scheme,
        host: host.trim(),
        port: numericPort,
        username: username.trim() || undefined,
        password: password || undefined,
        enabled: true,
      });
      setName("");
      setUsername("");
      setPassword("");
      await load();
      onNotify?.(
        t(
          "Encrypted proxy relay saved & applied to Embedded Browser.",
          "Relai proksi terenkripsi tersimpan & diterapkan ke Browser Tersemat.",
        ),
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t("Failed to save browser proxy.", "Gagal menyimpan proksi peramban."),
      );
    }
  };

  return (
    <div className="space-y-4">
      {errorMsg ? (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {errorMsg}
        </div>
      ) : null}
      <form
        onSubmit={handleCreate}
        className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4"
      >
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
          <Network className="h-4 w-4 text-slate-400" />
          <span>
            {t(
              "Add Embedded Browser Proxy Relay (HTTP / HTTPS / SOCKS5)",
              "Tambah Relai Proksi Browser Tersemat (HTTP / HTTPS / SOCKS5)",
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("Label (e.g. Corp SOCKS5)", "Label (mis. SOCKS5 Kantor)")}
            aria-label={t("Proxy name", "Nama proksi")}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
          />
          <select
            value={scheme}
            onChange={(e) => setScheme(e.target.value as "http" | "https" | "socks5")}
            aria-label={t("Proxy scheme", "Skema proksi")}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="http">HTTP</option>
            <option value="https">HTTPS</option>
            <option value="socks5">SOCKS5</option>
          </select>
          <input
            type="text"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            placeholder="Host (127.0.0.1)"
            aria-label={t("Proxy host", "Host proksi")}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
          />
          <input
            type="number"
            min={1}
            max={65535}
            value={port}
            onChange={(e) => setPort(e.target.value)}
            placeholder={t("Port", "Port")}
            aria-label={t("Proxy port", "Port proksi")}
            className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t("Optional username", "Nama pengguna opsional")}
            aria-label={t("Proxy username", "Nama pengguna proksi")}
            className="min-w-[140px] flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
          />
          <PasswordInput
            wrapperClassName="min-w-[140px] flex-1"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={t("Optional password (AES-256-GCM)", "Kata sandi opsional (AES-256-GCM)")}
            aria-label={t("Proxy password", "Kata sandi proksi")}
            className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
          />
          <button
            type="submit"
            className="sapbot-linear-cta inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("Add Proxy", "Tambah Proksi")}
          </button>
        </div>
      </form>

      <div className="space-y-2">
        {proxies.map((proxy) => (
          <div
            key={proxy.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-semibold text-slate-100">{proxy.name}</span>
                <span className="sapbot-matte-inset rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                  {proxy.scheme}://{proxy.host}:{proxy.port}
                </span>
                {proxy.hasPassword ? (
                  <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-400">
                    <Shield className="h-3 w-3" />
                    auth
                  </span>
                ) : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  setErrorMsg(null);
                  try {
                    await window.sapbot.toggleBrowserProxy(proxy.id, !proxy.enabled);
                    await load();
                    onNotify?.(
                      proxy.enabled
                        ? t(`${proxy.name} disabled`, `${proxy.name} dinonaktifkan`)
                        : t(`${proxy.name} enabled`, `${proxy.name} diaktifkan`),
                    );
                  } catch (err) {
                    setErrorMsg(
                      err instanceof Error
                        ? err.message
                        : t("Failed to toggle proxy.", "Gagal mengubah status proksi."),
                    );
                  }
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                  proxy.enabled ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-800 text-slate-400"
                }`}
              >
                <Power className="h-3 w-3" />
                {proxy.enabled ? t("Active", "Aktif") : t("Paused", "Dijeda")}
              </button>
              {confirmDeleteId === proxy.id ? (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmDeleteId(null);
                      setErrorMsg(null);
                      try {
                        await window.sapbot.deleteBrowserProxy(proxy.id);
                        await load();
                        onNotify?.(t(`Deleted proxy ${proxy.name}`, `Proksi ${proxy.name} dihapus`));
                      } catch (err) {
                        setErrorMsg(
                          err instanceof Error
                            ? err.message
                            : t("Failed to delete proxy.", "Gagal menghapus proksi."),
                        );
                      }
                    }}
                    className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-500"
                  >
                    {t("Confirm", "Hapus")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="rounded-md border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                  >
                    {t("Cancel", "Batal")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(proxy.id)}
                  aria-label={t(`Delete proxy ${proxy.name}`, `Hapus proksi ${proxy.name}`)}
                  className="p-1 text-slate-500 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
        {proxies.length === 0 ? (
          <p className="text-xs text-slate-500">
            {t(
              "No custom browser proxies configured. Chromium connects directly unless an active proxy relay is enabled.",
              "Belum ada proksi browser kustom yang diatur. Chromium terhubung langsung kecuali relai proksi aktif diaktifkan.",
            )}
          </p>
        ) : null}
      </div>
    </div>
  );
}
