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
      <div className="k3-pane flex max-h-[88vh] w-full flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--k3-border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="k3-surface inline-flex h-8 w-8 items-center justify-center text-[#5E6AD2]">
              <FolderOpen className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--k3-text-primary)]">
                {title ?? t("Choose Folder on VPS Host", "Pilih Folder di Host VPS")}
              </h2>
              <p className="text-[11px] text-[var(--k3-text-secondary)]">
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
            className="rounded-[8px] p-1.5 text-[var(--k3-text-secondary)] transition hover:bg-[var(--k3-bg-hover)] hover:text-[var(--k3-text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!parentPath || loading}
              onClick={() => parentPath && void loadDir(parentPath)}
              title={t("Parent folder", "Folder induk")}
              className="k3-cta-secondary inline-flex h-9 shrink-0 items-center gap-1 px-2.5 text-xs disabled:opacity-40"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              {t("Up", "Naik")}
            </button>
            <input
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && e.key === "Enter" && !loading) {
                  e.preventDefault();
                  void loadDir(manualPath);
                }
              }}
              placeholder="/data/sapbot/SapBot"
              className="k3-input min-w-0 flex-1 px-3 py-2 font-mono text-xs"
            />
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDir(manualPath)}
              className="k3-cta-secondary px-3 py-2 text-xs disabled:opacity-50"
            >
              {t("Go", "Buka")}
            </button>
          </div>

          {error ? (
            <div className="rounded-[10px] border border-[#E5484D]/40 bg-[#E5484D]/10 px-3 py-2 text-xs text-[#E5484D]">
              {error}
            </div>
          ) : null}

          <div className="k3-surface max-h-64 overflow-y-auto p-1">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-[var(--k3-text-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("Loading directories...", "Memuat direktori...")}
              </div>
            ) : directories.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--k3-text-tertiary)]">
                {t("No subfolders in this directory.", "Tidak ada subfolder di direktori ini.")}
              </div>
            ) : (
              <div className="divide-y divide-[var(--k3-border-subtle)]">
                {directories.map((dir) => (
                  <button
                    key={dir.path}
                    type="button"
                    onClick={() => void loadDir(dir.path)}
                    className="k3-row-hover flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-[var(--k3-text-primary)]"
                  >
                    <Folder className="h-3.5 w-3.5 shrink-0 text-[#5E6AD2]" />
                    <span className="truncate font-medium">{dir.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--k3-text-secondary)]">
              {currentPath || manualPath}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" onClick={onClose} className="k3-cta-secondary px-3.5 py-2 text-xs">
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
                className="k3-cta-primary px-3.5 py-2 text-xs disabled:opacity-50"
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
