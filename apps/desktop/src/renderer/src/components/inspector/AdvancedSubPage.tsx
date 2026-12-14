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
          <div className="mb-1 block font-semibold text-[color:var(--k3-text-primary)]">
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
            className="k3-input w-full rounded-xl px-2.5 py-1.5"
          >
            <option value="default">{t("Follow app default", "Ikuti bawaan aplikasi")}</option>
            <option value="queue">{t("Queue message", "Antrekan pesan")}</option>
            <option value="steer">{t("Steer running turn", "Arahkan giliran berjalan")}</option>
          </select>
        </div>

        <div>
          <div className="mb-1 block font-semibold text-[var(--k3-text-primary)]">
            {t("Browser profile", "Profil peramban")}
          </div>
          <select
            aria-label={t("Browser profile", "Profil peramban")}
            value={agent.browserProfile}
            onChange={(e) => void onUpdateAgent({ id: agent.id, browserProfile: e.target.value })}
            className="k3-input w-full rounded-xl px-2.5 py-1.5"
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

        <div className="border-t border-[var(--k3-border-subtle)] pt-2.5">
          <div className="font-semibold text-[var(--k3-text-primary)]">
            {t("Working directory", "Direktori kerja")}
          </div>
          <div className="mt-1 break-all font-mono text-[11px] text-[var(--k3-text-tertiary)]">
            {agent.workspacePath}
          </div>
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
            className="k3-cta-secondary mt-2 rounded-lg px-2.5 py-1 text-[11px]"
          >
            {isRemoteHost
              ? t("Browse VPS Files", "Jelajahi File VPS")
              : t("Reveal in Finder", "Tampilkan di Finder")}
          </button>
        </div>

        <label className="flex cursor-pointer items-start justify-between gap-2.5 border-t border-[var(--k3-border-subtle)] pt-2.5">
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-[var(--k3-text-primary)]">
              {t("Allow agent to start new chat", "Izinkan agen memulai obrolan baru")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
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
            className="mt-0.5 shrink-0"
          />
        </label>

        <label className="flex cursor-pointer items-start justify-between gap-2.5 border-t border-[var(--k3-border-subtle)] pt-2.5">
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-[var(--k3-text-primary)]">
              {t("Quick acknowledgement", "Konfirmasi cepat")}
            </div>
            <div className="text-[11px] text-[var(--k3-text-tertiary)]">
              {t("Show plan before long tasks", "Tampilkan rencana sebelum tugas panjang")}
            </div>
          </div>
          <input
            type="checkbox"
            aria-label={t("Quick acknowledgement", "Konfirmasi cepat")}
            checked={agent.quickAcknowledgement}
            onChange={(e) => void onUpdateAgent({ id: agent.id, quickAcknowledgement: e.target.checked })}
            className="mt-0.5 shrink-0"
          />
        </label>

        <div className="space-y-2 border-t border-[var(--k3-border-subtle)] pt-3">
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
            className="k3-cta-secondary w-full rounded-xl px-3 py-2 font-semibold"
          >
            {t("Start a new chat thread", "Mulai utas obrolan baru")}
          </button>
          {confirmClearChat ? (
            <div className="flex flex-wrap items-center gap-2">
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
                className="sapbot-solid-accent flex-1 rounded-xl border border-rose-500 bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-500"
              >
                {t("Confirm Delete", "Konfirmasi Hapus")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearChat(false)}
                className="k3-cta-secondary rounded-xl px-3 py-2 text-xs font-medium"
              >
                {t("Cancel", "Batal")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClearChat(true)}
              className="k3-cta-danger w-full rounded-xl px-3 py-2 font-semibold"
            >
              {t("Delete chat history", "Hapus riwayat obrolan")}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenManageProviders}
            className="k3-cta-secondary w-full rounded-xl px-3 py-2"
          >
            {t("Manage computer providers...", "Kelola penyedia komputer...")}
          </button>
          {onDeleteAgent &&
            (confirmDeleteAgent ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteAgent(false);
                    void onDeleteAgent(agent.id);
                  }}
                  className="sapbot-solid-accent flex-1 truncate rounded-xl border border-rose-500 bg-rose-600 px-3 py-2 font-semibold text-white transition hover:bg-rose-500"
                >
                  {t("Confirm Delete", "Konfirmasi Hapus")} {agent.name}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAgent(false)}
                  className="k3-cta-secondary rounded-xl px-3 py-2 text-xs font-medium"
                >
                  {t("Cancel", "Batal")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteAgent(true)}
                className="k3-cta-danger w-full truncate rounded-xl border px-3 py-2 font-semibold transition"
              >
                {t("Delete Agent", "Hapus Agen")} ({agent.name})
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}
