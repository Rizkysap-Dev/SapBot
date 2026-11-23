import type { Agent, BrowserProfileItem, UpdateAgentInput } from "@sapbot/contracts";
import { useState } from "react";
import { useI18n } from "../../i18n";

export interface AdvancedSubPageProps {
  agent: Agent;
  browserProfiles: BrowserProfileItem[];
  isRemoteHost: boolean;
  onUpdateAgent: (input: UpdateAgentInput) => Promise<void>;
  onDeleteAgent?: (agentId: string) => Promise<void> | void;
  onStartNewChat: () => Promise<void>;
  onClearHistory: () => Promise<void>;
  onOpenManageProviders: () => void;
  onOpenFilesPage: () => void;
  onFlashSave: (text: string) => void;
  onSetError: (err: string | null) => void;
}

export function AdvancedSubPage({
  agent,
  browserProfiles,
  isRemoteHost,
  onUpdateAgent,
  onDeleteAgent,
  onStartNewChat,
  onClearHistory,
  onOpenManageProviders,
  onOpenFilesPage,
  onFlashSave,
  onSetError,
}: AdvancedSubPageProps) {
  const { t } = useI18n();
  const [confirmClearChat, setConfirmClearChat] = useState(false);
  const [confirmDeleteAgent, setConfirmDeleteAgent] = useState(false);

  return (
    <div className="space-y-4">
      <div className="sapbot-matte-card rounded-2xl border p-3.5 space-y-3 text-xs">
        <div>
          <div className="mb-1 block font-semibold text-slate-200">
            {t("When agent is busy", "Saat agen sedang sibuk")}
          </div>
          <select
            aria-label={t("When agent is busy", "Saat agen sedang sibuk")}
            value={agent.busyMessageMode}
            onChange={(e) =>
              void onUpdateAgent({
                id: agent.id,
                busyMessageMode: e.target.value as Agent["busyMessageMode"],
              })
            }
            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-slate-100"
          >
            <option value="default">{t("Follow app default", "Ikuti bawaan aplikasi")}</option>
            <option value="queue">{t("Queue message", "Antrekan pesan")}</option>
            <option value="steer">{t("Steer running turn", "Arahkan giliran berjalan")}</option>
          </select>
        </div>

        <div>
          <div className="mb-1 block font-semibold text-slate-200">
            {t("Browser profile", "Profil peramban")}
          </div>
          <select
            aria-label={t("Browser profile", "Profil peramban")}
            value={agent.browserProfile}
            onChange={(e) => void onUpdateAgent({ id: agent.id, browserProfile: e.target.value })}
            className="w-full rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-slate-100"
          >
            <option value="shared">
              {isRemoteHost
                ? t("Shared host profile", "Profil host bersama")
                : t("Shared computer profile", "Profil komputer bersama")}
            </option>
            <option value="agent">
              {t("Agent's own isolated profile", "Profil terisolasi milik agen sendiri")}
            </option>
            {browserProfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.proxyUrl ? " (proxy)" : ""}
              </option>
            ))}
            {agent.browserProfile !== "shared" &&
              agent.browserProfile !== "agent" &&
              !browserProfiles.some((p) => p.id === agent.browserProfile) && (
                <option value={agent.browserProfile}>{agent.browserProfile}</option>
              )}
          </select>
        </div>

        <div className="border-t border-slate-800 pt-2.5">
          <div className="font-semibold text-slate-200">{t("Working directory", "Direktori kerja")}</div>
          <div className="mt-1 break-all font-mono text-[11px] text-slate-400">{agent.workspacePath}</div>
          <button
            type="button"
            onClick={() => {
              onSetError(null);
              if (isRemoteHost) {
                onOpenFilesPage();
                return;
              }
              void window.sapbot.revealInFinder(agent.workspacePath).catch((err) => {
                onSetError(
                  err instanceof Error ? err.message : t("Failed to open Finder", "Gagal membuka Finder"),
                );
              });
            }}
            className="mt-2 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            {isRemoteHost
              ? t("Browse VPS Files", "Jelajahi File VPS")
              : t("Reveal in Finder", "Tampilkan di Finder")}
          </button>
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 pt-2.5">
          <div>
            <div className="font-semibold text-slate-200">
              {t("Allow agent to start new chat", "Izinkan agen memulai obrolan baru")}
            </div>
            <div className="text-[11px] text-slate-400">
              {t(
                "Can reset context when switching topics",
                "Dapat mengatur ulang konteks saat mengganti topik",
              )}
            </div>
          </div>
          <input
            type="checkbox"
            aria-label={t("Allow agent to start new chat", "Izinkan agen memulai obrolan baru")}
            checked={agent.allowNewChat}
            onChange={(e) => void onUpdateAgent({ id: agent.id, allowNewChat: e.target.checked })}
            className="h-4 w-4 accent-emerald-500"
          />
        </div>

        <div className="flex items-center justify-between border-t border-slate-800 pt-2.5">
          <div>
            <div className="font-semibold text-slate-200">
              {t("Quick acknowledgement", "Konfirmasi cepat")}
            </div>
            <div className="text-[11px] text-slate-400">
              {t("Show plan before long tasks", "Tampilkan rencana sebelum tugas panjang")}
            </div>
          </div>
          <input
            type="checkbox"
            aria-label={t("Quick acknowledgement", "Konfirmasi cepat")}
            checked={agent.quickAcknowledgement}
            onChange={(e) => void onUpdateAgent({ id: agent.id, quickAcknowledgement: e.target.checked })}
            className="h-4 w-4 accent-emerald-500"
          />
        </div>

        <div className="space-y-2 border-t border-slate-800 pt-3">
          <button
            type="button"
            onClick={() => {
              onSetError(null);
              void onStartNewChat().catch((err) => {
                onSetError(
                  err instanceof Error
                    ? err.message
                    : t("Failed to start new chat", "Gagal memulai obrolan baru"),
                );
              });
            }}
            className="w-full rounded-xl border border-slate-700 bg-slate-800 py-2 font-semibold text-slate-200 hover:bg-slate-700"
          >
            {t("Start a new chat thread", "Mulai utas obrolan baru")}
          </button>
          {confirmClearChat ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmClearChat(false);
                  onSetError(null);
                  void onClearHistory()
                    .then(() => onFlashSave(t("Chat history deleted", "Riwayat obrolan dihapus")))
                    .catch((err) => {
                      onSetError(
                        err instanceof Error
                          ? err.message
                          : t("Failed to delete chat history", "Gagal menghapus riwayat obrolan"),
                      );
                    });
                }}
                className="sapbot-solid-accent flex-1 rounded-xl border border-rose-500 bg-rose-600 py-2 text-xs font-semibold text-white hover:bg-rose-500"
              >
                {t("Confirm Delete History", "Konfirmasi Hapus Riwayat")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearChat(false)}
                className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
              >
                {t("Cancel", "Batal")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClearChat(true)}
              className="w-full rounded-xl border border-rose-500/40 bg-rose-500/15 py-2 font-semibold text-rose-300 hover:bg-rose-500/25"
            >
              {t("Delete chat history", "Hapus riwayat obrolan")}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenManageProviders}
            className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2 text-slate-400 hover:text-slate-200"
          >
            {t("Manage computer providers...", "Kelola penyedia komputer...")}
          </button>
          {onDeleteAgent && (
            <button
              type="button"
              onClick={() => {
                if (!confirmDeleteAgent) {
                  setConfirmDeleteAgent(true);
                  return;
                }
                setConfirmDeleteAgent(false);
                void onDeleteAgent(agent.id);
              }}
              className={`w-full rounded-xl border py-2 font-semibold transition ${
                confirmDeleteAgent
                  ? "sapbot-solid-accent border-rose-500 bg-rose-600 text-white hover:bg-rose-500"
                  : "border-rose-500/40 bg-rose-950/40 text-rose-300 hover:bg-rose-900/50"
              }`}
            >
              {confirmDeleteAgent
                ? `${t("Confirm Delete", "Konfirmasi Hapus")} ${agent.name}`
                : `${t("Delete Agent", "Hapus Agen")} (${agent.name})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
