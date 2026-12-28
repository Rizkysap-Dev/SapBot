import type { Agent, AgentMailItem, SharedKvItem } from "@sapbot/contracts";
import { Mail, Pencil, Send, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { useI18n } from "../../i18n";

export interface SharedMailboxKvSubPageProps {
  agent: Agent;
  allAgents: Agent[];
  mailboxItems: AgentMailItem[];
  onReloadSharedData: () => Promise<void>;
  onFlashSave: (text: string) => void;
  onSetError: (err: string | null) => void;
}

export function SharedMailboxKvSubPage({
  agent,
  allAgents,
  mailboxItems,
  onReloadSharedData,
  onFlashSave,
  onSetError,
}: SharedMailboxKvSubPageProps) {
  const { t } = useI18n();
  const [mailToAgentId, setMailToAgentId] = useState<string>(
    () => allAgents.find((a) => a.id !== agent.id)?.id ?? "",
  );
  const [mailSubject, setMailSubject] = useState("");
  const [mailBody, setMailBody] = useState("");
  const [mailTriggerTurn] = useState(true);
  const [kvNamespace, setKvNamespace] = useState("global");
  const [kvKey, setKvKey] = useState("");
  const [kvValue, setKvValue] = useState("");
  const [kvItems, setKvItems] = useState<SharedKvItem[]>([]);
  const [confirmDeleteKv, setConfirmDeleteKv] = useState<string | null>(null);

  const loadSharedKv = useCallback(async () => {
    try {
      const list = await window.sapbot.listSharedKv();
      setKvItems(list);
    } catch {
      // Ignore transient KV list errors
    }
  }, []);

  useEffect(() => {
    void loadSharedKv();
  }, [loadSharedKv]);

  useEffect(() => {
    const other = allAgents.find((a) => a.id !== agent.id);
    if (other) {
      setMailToAgentId((prev) => prev || other.id);
    }
  }, [allAgents, agent.id]);

  const handleSendMail = async (e: FormEvent) => {
    e.preventDefault();
    if (!mailToAgentId || !mailSubject.trim() || !mailBody.trim()) return;
    try {
      onSetError(null);
      await window.sapbot.sendMailbox({
        fromAgentId: agent.id,
        fromName: agent.name,
        toAgentId: mailToAgentId,
        subject: mailSubject.trim(),
        body: mailBody.trim(),
        attachmentPaths: [],
        autoTriggerTurn: mailTriggerTurn,
      });
      setMailSubject("");
      setMailBody("");
      await onReloadSharedData();
      onFlashSave(t("Agent mail sent", "Surat agen terkirim"));
    } catch (err) {
      onSetError(err instanceof Error ? err.message : t("Failed to send mail", "Gagal mengirim surat"));
    }
  };

  const handleSaveKv = async (e: FormEvent) => {
    e.preventDefault();
    if (!kvKey.trim()) return;
    try {
      onSetError(null);
      await window.sapbot.setSharedKv({
        namespace: kvNamespace.trim() || "global",
        key: kvKey.trim(),
        value: kvValue,
        updatedByAgentId: agent.id,
      });
      setKvKey("");
      setKvValue("");
      await Promise.all([onReloadSharedData(), loadSharedKv()]);
      onFlashSave(t("Key saved", "Kunci disimpan"));
    } catch (err) {
      onSetError(err instanceof Error ? err.message : t("Failed to save key", "Gagal menyimpan kunci"));
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto">
      <div className="k3-surface rounded-xl p-3">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--k3-text-primary)]">
          <Mail className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          <span className="truncate">{t("Agent-to-Agent Mailbox", "Kotak Surat Antar-Agen")}</span>
        </div>
        <form onSubmit={handleSendMail} className="space-y-2">
          <select
            aria-label={t("Recipient agent", "Agen penerima")}
            value={mailToAgentId}
            onChange={(e) => setMailToAgentId(e.target.value)}
            className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
          >
            <option value="">{t("Select recipient agent...", "Pilih agen penerima...")}</option>
            {allAgents
              .filter((a) => a.id !== agent.id)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {t("To:", "Kepada:")} {a.name}
                </option>
              ))}
          </select>
          <input
            value={mailSubject}
            onChange={(e) => setMailSubject(e.target.value)}
            aria-label={t("Mail subject", "Subjek surat")}
            placeholder={t("Subject", "Subjek")}
            className="k3-input w-full rounded-lg px-2.5 py-1.5 text-xs"
          />
          <textarea
            rows={2}
            value={mailBody}
            onChange={(e) => setMailBody(e.target.value)}
            aria-label={t("Mail message payload", "Isi pesan surat")}
            placeholder={t("Message payload...", "Isi pesan...")}
            className="k3-input w-full rounded-lg p-2 text-xs"
          />
          <button
            type="submit"
            className="k3-cta-primary inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold"
          >
            <Send className="h-3 w-3" />
            {t("Send Agent Mail", "Kirim Surat Agen")}
          </button>
        </form>
        {mailboxItems.length > 0 ? (
          <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
            {mailboxItems.map((m) => (
              <div key={m.id} className="k3-elevated rounded-lg p-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-emerald-300">{m.subject}</span>
                  <span className="shrink-0 font-mono text-[9.5px] text-[var(--k3-text-tertiary)]">
                    {m.fromName}
                  </span>
                </div>
                <div className="mt-0.5 whitespace-pre-wrap break-words text-[var(--k3-text-tertiary)]">
                  {m.body}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="k3-surface rounded-xl p-3">
        <div className="mb-2 text-xs font-semibold text-[var(--k3-text-primary)]">
          {t("Shared KV Store", "Penyimpanan KV Bersama")}
        </div>
        <form onSubmit={handleSaveKv} className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <input
              value={kvNamespace}
              onChange={(e) => setKvNamespace(e.target.value)}
              aria-label="Namespace"
              placeholder="Namespace"
              className="k3-input min-w-0 w-full rounded-lg px-2 py-1 text-xs"
            />
            <input
              value={kvKey}
              onChange={(e) => setKvKey(e.target.value)}
              aria-label={t("Key", "Kunci")}
              placeholder={t("Key", "Kunci")}
              className="k3-input min-w-0 w-full rounded-lg px-2 py-1 text-xs"
            />
          </div>
          <input
            value={kvValue}
            onChange={(e) => setKvValue(e.target.value)}
            aria-label={t("Value", "Nilai")}
            placeholder={t("Value", "Nilai")}
            className="k3-input w-full rounded-lg px-2 py-1 text-xs"
          />
          <button type="submit" className="k3-cta-primary w-full rounded-lg py-1.5 text-xs font-semibold">
            {t("Save Key", "Simpan Kunci")}
          </button>
        </form>
        {kvItems.length > 0 ? (
          <div className="mt-3 max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
            {kvItems.map((item) => {
              const idKey = `${item.namespace}:${item.key}`;
              return (
                <div
                  key={idKey}
                  className="k3-elevated flex items-start justify-between gap-2 rounded-lg p-2 text-[11px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-[10.5px] font-semibold text-sky-300">
                      {item.namespace}/{item.key}
                    </div>
                    <div className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[10.5px] text-[var(--k3-text-secondary)]">
                      {item.value}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setKvNamespace(item.namespace);
                        setKvKey(item.key);
                        setKvValue(item.value);
                      }}
                      title={t("Edit key", "Edit kunci")}
                      aria-label={t(`Edit ${item.key}`, `Edit ${item.key}`)}
                      className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-[var(--k3-bg-hover)] hover:text-emerald-300"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    {confirmDeleteKv === idKey ? (
                      <button
                        type="button"
                        onClick={async () => {
                          setConfirmDeleteKv(null);
                          try {
                            await window.sapbot.deleteSharedKv(item.namespace, item.key);
                            await Promise.all([onReloadSharedData(), loadSharedKv()]);
                            onFlashSave(t("Key deleted", "Kunci dihapus"));
                          } catch (err) {
                            onSetError(
                              err instanceof Error
                                ? err.message
                                : t("Failed to delete key", "Gagal menghapus kunci"),
                            );
                          }
                        }}
                        className="sapbot-solid-accent rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700"
                      >
                        {t("Delete?", "Hapus?")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteKv(idKey)}
                        title={t("Delete key", "Hapus kunci")}
                        aria-label={t(`Delete ${item.key}`, `Hapus ${item.key}`)}
                        className="rounded p-1 text-[var(--k3-text-tertiary)] hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-2.5 text-[11px] text-[var(--k3-text-tertiary)]">
            {t("No shared KV entries yet.", "Belum ada entri KV bersama.")}
          </p>
        )}
      </div>
    </div>
  );
}
