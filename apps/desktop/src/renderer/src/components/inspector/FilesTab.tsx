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
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[11px] font-medium text-slate-400">
          {t(`Files in ${agentName} Workspace`, `Berkas di Ruang Kerja ${agentName}`)}
        </span>
        <button
          type="button"
          onClick={onOpenFullManager}
          className="text-[11px] font-medium text-slate-300 hover:text-white hover:underline"
        >
          {t("Full Manager", "Manajer Penuh")} ›
        </button>
      </div>
      {files.length === 0 ? (
        <div className="sapbot-matte-card rounded-xl border p-4 text-center text-xs text-slate-400">
          {t("No files in this workspace folder yet.", "Belum ada berkas di folder workspace ini.")}
        </div>
      ) : (
        <div className="sapbot-matte-card overflow-hidden rounded-xl border divide-y divide-slate-800/60">
          {files.slice(0, 14).map((entry) => (
            <button
              key={entry.relativePath}
              type="button"
              onClick={() => onOpenEntry(entry)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-slate-800/50"
            >
              <span className="flex min-w-0 items-center gap-2">
                {entry.isDirectory ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[#FD690F]" />
                ) : (
                  <FileText className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                )}
                <span className="truncate font-mono text-[11.5px] text-slate-200">{entry.name}</span>
              </span>
              <span className="shrink-0 text-[10px] text-slate-500">
                {entry.isDirectory ? t("folder", "folder") : formatFileSize(entry.sizeBytes || 0)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
