import type { WorkspaceFileEntry } from "@sapbot/contracts";
import { FileText, Folder } from "lucide-react";
import { useI18n } from "../../i18n";
import { formatFileSize } from "../../utils/account-format";

export interface FilesTabProps {
  agentName: string;
  files: WorkspaceFileEntry[];
  onOpenFullManager: () => void;
  onOpenEntry: (entry: WorkspaceFileEntry) => void;
}

export function FilesTab({ agentName, files, onOpenFullManager, onOpenEntry }: FilesTabProps) {
  const { t } = useI18n();

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-[var(--k3-text-tertiary)]">
          {t(`Files in ${agentName} Workspace`, `Berkas di Ruang Kerja ${agentName}`)}
        </span>
        <button
          type="button"
          onClick={onOpenFullManager}
          className="shrink-0 text-[11px] font-medium text-[var(--k3-text-secondary)] hover:text-[var(--k3-text-primary)] hover:underline"
        >
          {t("Full Manager", "Manajer Penuh")} ›
        </button>
      </div>
      {files.length === 0 ? (
        <div className="k3-surface rounded-xl p-4 text-center text-xs text-[var(--k3-text-tertiary)]">
          {t("No files in this workspace folder yet.", "Belum ada berkas di folder workspace ini.")}
        </div>
      ) : (
        <div className="k3-surface overflow-hidden rounded-xl divide-y divide-[var(--k3-border-subtle)]">
          {files.slice(0, 14).map((entry) => (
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
