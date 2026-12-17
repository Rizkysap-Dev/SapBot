import type { WorkspaceFileEntry } from "@sapbot/contracts";
import { ArrowLeft, FileText, Folder, RefreshCw } from "lucide-react";
import { useI18n } from "../../i18n";
import { formatFileSize } from "../../utils/account-format";

export interface FilesTabProps {
  agentName: string;
  subPath?: string;
  files: WorkspaceFileEntry[];
  onUpDirectory?: () => void;
  onRefresh?: () => void;
  onOpenFullManager: () => void;
  onOpenEntry: (entry: WorkspaceFileEntry) => void;
}

export function FilesTab({
  agentName,
  subPath = "",
  files,
  onUpDirectory,
  onRefresh,
  onOpenFullManager,
  onOpenEntry,
}: FilesTabProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-[var(--k3-text-tertiary)]">
          {subPath
            ? `/${subPath}`
            : t(`Files in ${agentName} Workspace`, `Berkas di Ruang Kerja ${agentName}`)}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {subPath && onUpDirectory ? (
            <button
              type="button"
              onClick={onUpDirectory}
              title={t("Up directory", "Ke folder induk")}
              aria-label={t("Up directory", "Ke folder induk")}
              className="k3-cta-secondary rounded-md p-1"
            >
              <ArrowLeft className="h-3 w-3" />
            </button>
          ) : null}
          {onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              title={t("Refresh files", "Segarkan berkas")}
              aria-label={t("Refresh files", "Segarkan berkas")}
              className="k3-cta-secondary rounded-md p-1"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onOpenFullManager}
            className="shrink-0 text-[11px] font-medium text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)] hover:underline"
          >
            {t("Full Manager", "Manajer Penuh")} ›
          </button>
        </div>
      </div>
      {files.length === 0 ? (
        <div className="k3-surface rounded-xl p-4 text-center text-xs text-[var(--k3-text-tertiary)]">
          {t("No files in this workspace folder yet.", "Belum ada berkas di folder workspace ini.")}
        </div>
      ) : (
        <div className="k3-surface max-h-[60vh] divide-y divide-[var(--k3-border-subtle)] overflow-y-auto rounded-xl">
          {files.map((entry) => (
            <button
              key={entry.relativePath}
              type="button"
              onClick={() => onOpenEntry(entry)}
              className="k3-row-hover flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition"
            >
              <span className="flex min-w-0 items-center gap-2">
                {entry.isDirectory ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[#FD690F]" />
                ) : (
                  <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-secondary)]" />
                )}
                <span className="truncate font-mono text-[11.5px] text-[var(--k3-text-primary)]">
                  {entry.name}
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-[var(--k3-text-tertiary)]">
                {entry.isDirectory ? t("folder", "folder") : formatFileSize(entry.sizeBytes || 0)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
