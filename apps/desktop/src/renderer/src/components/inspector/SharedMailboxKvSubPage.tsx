import type { Agent, AgentMailItem } from "@sapbot/contracts";
import { Mail, Send } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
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
      await onReloadSharedData();
      onFlashSave(t("Key saved", "Kunci disimpan"));
    } catch (err) {
      onSetError(err instanceof Error ? err.message : t("Failed to save key", "Gagal menyimpan kunci"));
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto">
      <div className="sapbot-matte-card rounded-xl border p-3">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
          <Mail className="h-3.5 w-3.5 text-emerald-400" />
          {t("Agent-to-Agent Mailbox", "Kotak Surat Antar-Agen")}
        </div>
        <form onSubmit={handleSendMail} className="space-y-2">
          <select
            aria-label={t("Recipient agent", "Agen penerima")}
            value={mailToAgentId}
            onChange={(e) => setMailToAgentId(e.target.value)}
            className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-200"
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
            className="sapbot-matte-inset w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-100"
          />
          <textarea
            rows={2}
            value={mailBody}
            onChange={(e) => setMailBody(e.target.value)}
            aria-label={t("Mail message payload", "Isi pesan surat")}
            placeholder={t("Message payload...", "Isi pesan...")}
            className="sapbot-matte-inset w-full rounded-lg border p-2 text-xs text-slate-100"
          />
          <button
            type="submit"
            className="sapbot-linear-cta inline-flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition"
          >
            <Send className="h-3 w-3" />
            {t("Send Agent Mail", "Kirim Surat Agen")}
          </button>
        </form>
        {mailboxItems.length > 0 ? (
          <div className="mt-3 space-y-1.5">
            {mailboxItems.slice(0, 4).map((m) => (
              <div key={m.id} className="sapbot-matte-inset rounded-lg border p-2 text-[11px]">
                <div className="font-semibold text-emerald-300">{m.subject}</div>
                <div className="text-slate-400">{m.body}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="sapbot-matte-card rounded-xl border p-3">
        <div className="mb-2 text-xs font-semibold text-slate-200">
          {t("Shared KV Store", "Penyimpanan KV Bersama")}
        </div>
        <form onSubmit={handleSaveKv} className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <input
              value={kvNamespace}
              onChange={(e) => setKvNamespace(e.target.value)}
              aria-label="Namespace"
              placeholder="Namespace"
              className="sapbot-matte-inset rounded-lg border px-2 py-1 text-xs text-slate-100"
            />
            <input
              value={kvKey}
              onChange={(e) => setKvKey(e.target.value)}
              aria-label={t("Key", "Kunci")}
              placeholder={t("Key", "Kunci")}
              className="sapbot-matte-inset rounded-lg border px-2 py-1 text-xs text-slate-100"
            />
          </div>
          <input
            value={kvValue}
            onChange={(e) => setKvValue(e.target.value)}
            aria-label={t("Value", "Nilai")}
            placeholder={t("Value", "Nilai")}
            className="sapbot-matte-inset w-full rounded-lg border px-2 py-1 text-xs text-slate-100"
          />
          <button
            type="submit"
            className="sapbot-linear-cta w-full rounded-lg py-1.5 text-xs font-semibold transition"
          >
            {t("Save Key", "Simpan Kunci")}
          </button>
        </form>
      </div>
    </div>
  );
}
