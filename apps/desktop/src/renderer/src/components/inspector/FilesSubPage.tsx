import type { Agent, SubagentWorktreeSummary, WorkspaceFileEntry } from "@sapbot/contracts";
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  GitBranch,
  GitMerge,
  Maximize2,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { FilePreviewResult } from "../../../../shared/desktop-api.js";
import { useI18n } from "../../i18n";
import { formatFileSize } from "../../utils/account-format";
import { RichTextFilePreview } from "../RichTextFilePreview.js";
import { VisualDiffViewerModal } from "../VisualDiffViewerModal.js";

export interface PreviewState extends FilePreviewResult {
  relativePath: string;
}

export interface FilesSubPageProps {
  agent: Agent;
  allAgents: Agent[];
  isRemoteHost: boolean;
  subPath: string;
  files: WorkspaceFileEntry[];
  preview: PreviewState | null;
  filesError: string | null;
  transferTargetAgentId: string;
  transferToast: string | null;
  onChangeTransferTarget: (agentId: string) => void;
  onUpDirectory: () => void;
  onOpenEntry: (entry: WorkspaceFileEntry) => Promise<void>;
  onTransferFile: (relativePath: string) => Promise<void>;
  onExpandPreview?: (preview: PreviewState) => void;
  onClosePreview?: () => void;
  onOpenWorkspaceFile?: (relativePath: string, fallbackPaths?: string[]) => void;
  onSetFilesError: (err: string | null) => void;
  onFlashSave: (text: string) => void;
}

export function FilesSubPage({
  agent,
  allAgents,
  isRemoteHost,
  subPath,
  files,
  preview,
  filesError,
  transferTargetAgentId,
  transferToast,
  onChangeTransferTarget,
  onUpDirectory,
  onOpenEntry,
  onTransferFile,
  onExpandPreview,
  onClosePreview,
  onOpenWorkspaceFile,
  onSetFilesError,
  onFlashSave,
}: FilesSubPageProps) {
  const { t } = useI18n();
  const [worktrees, setWorktrees] = useState<SubagentWorktreeSummary[]>([]);
  const [worktreeBusyBranch, setWorktreeBusyBranch] = useState<string | null>(null);
  const [confirmDiscardBranch, setConfirmDiscardBranch] = useState<string | null>(null);
  const [worktreeDiffModal, setWorktreeDiffModal] = useState<{
    open: boolean;
    branchName: string;
    diff: string;
    truncated: boolean;
    loading: boolean;
    error: string | null;
  }>({ open: false, branchName: "", diff: "", truncated: false, loading: false, error: null });

  const refreshWorktrees = useCallback(async () => {
    try {
      const list = await window.sapbot.listAgentWorktrees(agent.id);
      setWorktrees(list);
    } catch {
      setWorktrees([]);
    }
  }, [agent.id]);

  useEffect(() => {
    void refreshWorktrees();
  }, [refreshWorktrees]);

  return (
    <div className="flex flex-1 flex-col gap-3">
      {worktrees.length > 0 ? (
        <div className="k3-surface rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--k3-text-primary)]">
              <GitBranch className="h-3.5 w-3.5 text-violet-400" />
              <span>
                {t(`Subagent Worktrees (${worktrees.length})`, `Worktree Subagen (${worktrees.length})`)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void refreshWorktrees()}
              title={t("Refresh worktrees", "Muat ulang worktree")}
              className="k3-cta-secondary rounded-lg p-1"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>
          <div className="space-y-1.5">
            {worktrees.map((wt) => {
              const isBusy = worktreeBusyBranch === wt.branchName;
              return (
                <div
                  key={wt.branchName}
                  className="rounded-lg border border-[var(--k3-border-subtle)] bg-[var(--k3-bg-elevated)] p-2 text-[11px] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-mono font-medium text-[var(--k3-text-primary)]">
                      {wt.branchName.replace(/^sapbot\/subagent-/, "")}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                      {wt.commitCount}c · {wt.changedFiles.length}f
                      {wt.hasUncommittedChanges ? " · dirty" : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        setWorktreeDiffModal({
                          open: true,
                          branchName: wt.branchName,
                          diff: "",
                          truncated: false,
                          loading: true,
                          error: null,
                        });
                        try {
                          const res = await window.sapbot.getAgentWorktreeDiff(agent.id, wt.branchName);
                          setWorktreeDiffModal({
                            open: true,
                            branchName: wt.branchName,
                            diff: res.diff,
                            truncated: res.truncated,
                            loading: false,
                            error: null,
                          });
                        } catch (err) {
                          setWorktreeDiffModal({
                            open: true,
                            branchName: wt.branchName,
                            diff: "",
                            truncated: false,
                            loading: false,
                            error: err instanceof Error ? err.message : "Failed to load diff",
                          });
                        }
                      }}
                      className="k3-cta-secondary inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10.5px] text-sky-300"
                    >
                      <FileCode2 className="h-3 w-3" />
                      {t("Diff", "Diff")}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        setWorktreeBusyBranch(wt.branchName);
                        onSetFilesError(null);
                        try {
                          const res = await window.sapbot.mergeAgentWorktree(agent.id, wt.branchName);
                          if (res.merged) {
                            onFlashSave(res.message);
                            await refreshWorktrees();
                          } else {
                            onSetFilesError(res.message);
                          }
                        } catch (err) {
                          onSetFilesError(err instanceof Error ? err.message : "Merge failed");
                        } finally {
                          setWorktreeBusyBranch(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      <GitMerge className="h-3 w-3" />
                      {t("Merge", "Gabungkan")}
                    </button>
                    {confirmDiscardBranch === wt.branchName ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setConfirmDiscardBranch(null);
                            setWorktreeBusyBranch(wt.branchName);
                            onSetFilesError(null);
                            try {
                              await window.sapbot.discardAgentWorktree(agent.id, wt.branchName);
                              onFlashSave(t("Discarded subagent worktree", "Worktree subagen dibuang"));
                              await refreshWorktrees();
                            } catch (err) {
                              onSetFilesError(err instanceof Error ? err.message : "Discard failed");
                            } finally {
                              setWorktreeBusyBranch(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-[var(--k3-text-primary)] hover:bg-rose-500/25 disabled:opacity-50"
                        >
                          {t("Confirm Discard", "Konfirmasi Buang")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDiscardBranch(null)}
                          className="k3-cta-secondary rounded px-1.5 py-0.5 text-[10px]"
                        >
                          {t("Cancel", "Batal")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDiscardBranch(wt.branchName)}
                        className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[10.5px] text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" />
                        {t("Discard", "Buang")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <VisualDiffViewerModal
            open={worktreeDiffModal.open}
            title={t(
              `Worktree Diff · ${worktreeDiffModal.branchName}`,
              `Diff Worktree · ${worktreeDiffModal.branchName}`,
            )}
            subtitle={agent.workspacePath}
            diffText={worktreeDiffModal.diff}
            truncated={worktreeDiffModal.truncated}
            loading={worktreeDiffModal.loading}
            error={worktreeDiffModal.error}
            onClose={() => setWorktreeDiffModal((prev) => ({ ...prev, open: false }))}
          />
        </div>
      ) : null}
      <div className="k3-surface flex items-center justify-between rounded-xl px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[11px] text-[var(--k3-text-secondary)]">
            {subPath ? `/${subPath}` : `/ (${t("Workspace Root", "Akar Ruang Kerja")})`}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {subPath ? (
            <button
              type="button"
              onClick={onUpDirectory}
              className="k3-cta-secondary rounded-lg p-1.5"
              title={t("Up directory", "Ke folder induk")}
              aria-label={t("Up directory", "Ke folder induk")}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              onSetFilesError(null);
              if (isRemoteHost) {
                void navigator.clipboard
                  .writeText(agent.workspacePath)
                  .then(() => onFlashSave(t("VPS workspace path copied", "Jalur workspace VPS disalin")))
                  .catch(() => {});
                return;
              }
              void window.sapbot.revealInFinder(agent.workspacePath).catch((err) => {
                onSetFilesError(
                  err instanceof Error ? err.message : t("Failed to open Finder", "Gagal membuka Finder"),
                );
              });
            }}
            className="k3-cta-secondary rounded-lg p-1.5"
            title={
              isRemoteHost
                ? t("Copy VPS path", "Salin jalur VPS")
                : t("Reveal in Finder", "Tampilkan di Finder")
            }
            aria-label={
              isRemoteHost
                ? t("Copy VPS path", "Salin jalur VPS")
                : t("Reveal in Finder", "Tampilkan di Finder")
            }
          >
            {isRemoteHost ? <Copy className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {allAgents.length > 1 ? (
        <div className="k3-surface flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-[11px]">
          <span className="shrink-0 text-[var(--k3-text-tertiary)]">
            {t("Transfer target:", "Target transfer:")}
          </span>
          <select
            aria-label={t("Transfer target agent", "Agen target transfer")}
            value={transferTargetAgentId}
            onChange={(e) => onChangeTransferTarget(e.target.value)}
            className="k3-input min-w-0 max-w-[140px] flex-1 truncate rounded px-2 py-0.5 text-[11px]"
          >
            {allAgents
              .filter((a) => a.id !== agent.id)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </div>
      ) : null}

      {transferToast ? (
        <p className="rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11px] text-emerald-300">
          {transferToast}
        </p>
      ) : null}

      {filesError ? (
        <p className="rounded-lg bg-rose-500/10 p-2 text-xs text-rose-300">{filesError}</p>
      ) : null}

      <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
        {files.map((entry) => (
          <div
            key={entry.relativePath}
            className="k3-row-hover flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--k3-text-secondary)]"
          >
            <button
              type="button"
              onClick={() => void onOpenEntry(entry)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
            >
              {entry.isDirectory ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              ) : (
                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--k3-text-tertiary)]" />
              )}
              <span className="truncate">{entry.name}</span>
            </button>
            <div className="flex items-center gap-1.5">
              {!entry.isDirectory ? (
                <span className="font-mono text-[10px] text-[var(--k3-text-tertiary)]">
                  {formatFileSize(entry.sizeBytes)}
                </span>
              ) : null}
              {!entry.isDirectory && transferTargetAgentId ? (
                <button
                  type="button"
                  onClick={() => void onTransferFile(entry.relativePath)}
                  title={t("Copy file to target agent workspace", "Salin file ke ruang kerja agen target")}
                  className="k3-cta-secondary rounded px-1.5 py-0.5 text-[10px] hover:border-emerald-500/40 hover:text-emerald-300"
                >
                  {t("Send", "Kirim")}
                </button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {preview ? (
        <div className="k3-surface flex flex-1 flex-col overflow-hidden rounded-xl">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--k3-border-subtle)] px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-emerald-300">
              {preview.resolvedPath || preview.relativePath}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {!preview.isBinary ? (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(preview.content)
                      .then(() => onFlashSave(t("Content copied", "Isi disalin")))
                      .catch(() => {});
                  }}
                  title={t("Copy content", "Salin isi")}
                  aria-label={t("Copy content", "Salin isi")}
                  className="k3-cta-secondary rounded p-1"
                >
                  <Copy className="h-3 w-3" />
                </button>
              ) : null}
              {onExpandPreview ? (
                <button
                  type="button"
                  onClick={() => onExpandPreview(preview)}
                  title={t("Open in large reader modal", "Buka di modal pembaca besar")}
                  aria-label={t("Open in large reader modal", "Buka di modal pembaca besar")}
                  className="k3-cta-secondary rounded p-1"
                >
                  <Maximize2 className="h-3 w-3" />
                </button>
              ) : null}
              {onClosePreview ? (
                <button
                  type="button"
                  onClick={onClosePreview}
                  title={t("Close preview", "Tutup pratinjau")}
                  aria-label={t("Close preview", "Tutup pratinjau")}
                  className="k3-cta-secondary rounded p-1"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>
          </div>
          {preview.truncated ? (
            <div className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-1 text-[10.5px] text-amber-300">
              {t(
                "Large file preview truncated. Open in modal or download to view full contents.",
                "Pratinjau berkas besar dipotong. Buka di modal atau unduh untuk melihat seluruh isi.",
              )}
            </div>
          ) : null}
          <div className="flex-1 overflow-auto p-3 select-text">
            {preview.isBinary ? (
              <p className="text-[11px] text-[var(--k3-text-secondary)]">
                {t(
                  "Binary or media file opened in preview modal.",
                  "Berkas biner / media dibuka di jendela pratinjau.",
                )}
              </p>
            ) : (
              <RichTextFilePreview
                filePath={preview.relativePath}
                content={preview.content}
                onOpenWorkspaceFile={onOpenWorkspaceFile}
                rawClassName="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[var(--k3-text-secondary)]"
              />
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
