import { ArrowUp, Folder, FolderOpen, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { MotionDialog } from "./MotionPrimitives.js";

interface RemoteFolderPickerModalProps {
  open: boolean;
  initialPath?: string;
  title?: string;
  onSelect: (folderPath: string) => void;
  onClose: () => void;
}

export function RemoteFolderPickerModal({
  open,
  initialPath,
  title,
  onSelect,
  onClose,
}: RemoteFolderPickerModalProps) {
  const { t } = useI18n();
  const [currentPath, setCurrentPath] = useState(initialPath ?? "");
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [directories, setDirectories] = useState<Array<{ name: string; path: string }>>([]);
  const [manualPath, setManualPath] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDir = async (targetPath?: string) => {
    if (!window.sapbot.listHostDirectories) {
      setError(
        t("Remote directory browsing is unavailable.", "Penjelajahan direktori jarak jauh tidak tersedia."),
      );
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await window.sapbot.listHostDirectories(targetPath?.trim() || undefined);
      setCurrentPath(res.currentPath);
      setManualPath(res.currentPath);
      setParentPath(res.parentPath);
      setDirectories(res.directories);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t("Failed to list remote host directories.", "Gagal memuat daftar folder host VPS."),
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadDir(initialPath);
  }, [open, initialPath]);

  return (
    <MotionDialog
      open={open}
      onClose={onClose}
      panelClassName="w-full max-w-lg"
      ariaLabel={title ?? t("Choose Folder on VPS Host", "Pilih Folder di Host VPS")}
    >
      <div className="sapbot-matte-panel w-full overflow-hidden rounded-2xl border shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="sapbot-matte-inset inline-flex h-8 w-8 items-center justify-center rounded-lg border text-sky-300">
              <FolderOpen className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                {title ?? t("Choose Folder on VPS Host", "Pilih Folder di Host VPS")}
              </h2>
              <p className="text-[11px] text-slate-400">
                {t(
                  "Browse folders directly inside the connected VPS workspace.",
                  "Jelajahi folder langsung di dalam ruang kerja VPS yang terhubung.",
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "Tutup")}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!parentPath || loading}
              onClick={() => parentPath && void loadDir(parentPath)}
              title={t("Parent folder", "Folder induk")}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              {t("Up", "Naik")}
            </button>
            <input
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void loadDir(manualPath);
                }
              }}
              placeholder="/data/sapbot/SapBot"
              className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 outline-none focus:border-sky-500"
            />
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDir(manualPath)}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              {t("Go", "Buka")}
            </button>
          </div>

          {error ? (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          ) : null}

          <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-1.5">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("Loading directories...", "Memuat direktori...")}
              </div>
            ) : directories.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                {t("No subfolders in this directory.", "Tidak ada subfolder di direktori ini.")}
              </div>
            ) : (
              <div className="space-y-1">
                {directories.map((dir) => (
                  <button
                    key={dir.path}
                    type="button"
                    onClick={() => void loadDir(dir.path)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs text-slate-200 transition hover:bg-slate-800/80"
                  >
                    <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span className="truncate font-medium">{dir.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-400">
              {currentPath || manualPath}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                {t("Cancel", "Batal")}
              </button>
              <button
                type="button"
                disabled={!(currentPath || manualPath).trim()}
                onClick={() => {
                  const chosen = (currentPath || manualPath).trim();
                  if (!chosen) return;
                  onSelect(chosen);
                  onClose();
                }}
                className="sapbot-solid-accent rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {t("Use This Folder", "Pilih Folder Ini")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </MotionDialog>
  );
}
