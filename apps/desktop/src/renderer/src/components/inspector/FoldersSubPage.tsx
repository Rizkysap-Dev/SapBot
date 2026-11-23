import type { Agent, UpdateAgentInput } from "@sapbot/contracts";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../i18n";

export interface FoldersSubPageProps {
  agent: Agent;
  isRemoteHost: boolean;
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onOpenRemoteFolderPicker: () => void;
  onSetError: (err: string | null) => void;
}

export function FoldersSubPage({
  agent,
  isRemoteHost,
  onUpdateAgent,
  onOpenRemoteFolderPicker,
  onSetError,
}: FoldersSubPageProps) {
  const { t } = useI18n();
  const [excludeFolderDraft, setExcludeFolderDraft] = useState("");

  return (
    <div className="space-y-4">
      <div className="sapbot-matte-card rounded-2xl border p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-200">
              {t("Additional Allowed Folders", "Folder Tambahan yang Diizinkan")}
            </div>
            <div className="text-[11px] text-slate-400">
              {t(
                "Directories this agent can read and edit besides its own workspace.",
                "Direktori yang dapat dibaca dan diedit agen ini selain ruang kerjanya sendiri.",
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              onSetError(null);
              if (isRemoteHost) {
                onOpenRemoteFolderPicker();
                return;
              }
              try {
                const picked = await window.sapbot.pickDirectory();
                if (!picked) return;
                if (!agent.allowedFolders.includes(picked)) {
                  await onUpdateAgent({
                    id: agent.id,
                    allowedFolders: [...agent.allowedFolders, picked],
                  });
                }
              } catch (err) {
                onSetError(
                  err instanceof Error ? err.message : t("Failed to add folder.", "Gagal menambah folder."),
                );
              }
            }}
            className="sapbot-matte-pill shrink-0 rounded-xl border px-2.5 py-1 text-xs font-semibold text-slate-200 hover:border-zinc-500"
          >
            {t("+ Add Folder", "+ Tambah Folder")}
          </button>
        </div>
        <div className="space-y-1.5">
          {agent.allowedFolders.map((dir) => (
            <div
              key={dir}
              className="sapbot-matte-inset flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
            >
              <span className="truncate font-mono text-[11px] text-slate-200">{dir}</span>
              <button
                type="button"
                aria-label={t(`Remove allowed folder ${dir}`, `Hapus folder diizinkan ${dir}`)}
                title={t("Remove folder", "Hapus folder")}
                onClick={() =>
                  void onUpdateAgent({
                    id: agent.id,
                    allowedFolders: agent.allowedFolders.filter((d) => d !== dir),
                  })
                }
                className="shrink-0 text-rose-400 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {agent.allowedFolders.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              {t(
                "Only primary workspace folder is mounted.",
                "Hanya folder ruang kerja utama yang terpasang.",
              )}
            </p>
          ) : null}
        </div>

        <div className="border-t border-slate-800/70 pt-3">
          <div className="mb-1.5 text-xs font-semibold text-slate-200">
            {t("Excluded Folders", "Folder Dikecualikan")}
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              aria-label={t("Folder pattern to exclude", "Pola folder yang dikecualikan")}
              value={excludeFolderDraft}
              onChange={(e) => setExcludeFolderDraft(e.target.value)}
              placeholder={t("e.g. node_modules or .env", "mis. node_modules atau .env")}
              className="sapbot-matte-inset flex-1 rounded-xl border px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
            <button
              type="button"
              onClick={() => {
                const trimmed = excludeFolderDraft.trim();
                if (!trimmed) return;
                if (!agent.excludedFolders.includes(trimmed)) {
                  void onUpdateAgent({
                    id: agent.id,
                    excludedFolders: [...agent.excludedFolders, trimmed],
                  });
                }
                setExcludeFolderDraft("");
              }}
              className="sapbot-matte-pill rounded-xl border px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-zinc-500"
            >
              {t("Exclude", "Kecualikan")}
            </button>
          </div>
          <div className="mt-2 space-y-1">
            {agent.excludedFolders.map((ex) => (
              <div
                key={ex}
                className="sapbot-matte-inset flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 text-xs"
              >
                <span className="truncate font-mono text-[11px] text-rose-300">{ex}</span>
                <button
                  type="button"
                  aria-label={t(`Remove excluded folder ${ex}`, `Hapus pengecualian folder ${ex}`)}
                  title={t("Remove exclusion", "Hapus pengecualian")}
                  onClick={() =>
                    void onUpdateAgent({
                      id: agent.id,
                      excludedFolders: agent.excludedFolders.filter((d) => d !== ex),
                    })
                  }
                  className="shrink-0 text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
