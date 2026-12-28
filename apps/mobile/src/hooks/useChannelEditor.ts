import type { Agent, Channel } from "@sapbot/contracts";
import { useLayoutEffect, useMemo, useState } from "react";
import type { AdminPinPrompt, SapBotMobileClient } from "../client";
import { useI18n } from "../i18n";

interface Options {
  client?: SapBotMobileClient | null;
  adminPin?: string;
  expandedChannelId: string | null;
  channels: Channel[];
  agents: Agent[];
  locked: boolean;
  onSelectChannel: (id: string | null) => void;
  onRefresh: () => void;
}

// Only compare fields the editor can overwrite. Reading messages and receiving
// new posts also change updatedAt, but should not invalidate an open draft.
function settings(channel: Channel) {
  return {
    name: channel.name,
    topic: channel.topic ?? "",
    instructions: channel.instructions ?? "",
    memberAgentIds: channel.memberAgentIds,
    ownerAgentId: channel.ownerAgentId,
    routingMode: channel.routingMode ?? "lead",
    status: channel.status,
    browserPolicy: channel.browserPolicy ?? "shared",
    keepMemoriesInChannel: channel.keepMemoriesInChannel !== false,
    mirrorToBridge: Boolean(channel.mirrorToBridge),
  };
}

type Draft = ReturnType<typeof settings>;
interface Editor {
  source: Channel;
  draft: Draft;
  confirming: boolean;
  error?: string;
  conflict?: boolean;
  pending?: { controller: AbortController; saved?: Draft };
}

export function useChannelEditor(options: Options) {
  const { client, expandedChannelId, locked } = options;
  const { language } = useI18n();
  const isIndonesian = language === "id";
  const missingMember = isIndonesian
    ? "Anggota tidak tersedia. Periksa kembali daftar agen."
    : "A member is unavailable. Review the agent list.";
  const [editor, setEditor] = useState<Editor | null>(null);
  const screen = useMemo(
    () => ({
      client,
      expandedChannelId,
      current: null as Editor | null,
      latest: null as Options | null,
    }),
    [client, expandedChannelId],
  );

  // Update the guard synchronously so even two taps before a render cannot
  // consume the same delete confirmation or submit competing mutations.
  function replace(next: Editor | null) {
    const previous = screen.current;
    screen.current = next;
    if (previous?.pending !== next?.pending) previous?.pending?.controller.abort();
    setEditor(next);
  }

  useLayoutEffect(() => {
    setEditor(null);
    return () => {
      screen.latest = null;
      screen.current?.pending?.controller.abort();
      screen.current = null;
    };
  }, [screen]);

  useLayoutEffect(() => {
    const previous = screen.latest;
    screen.latest = options;
    const current = screen.current;
    if (!current) return;
    const justLocked = locked && !previous?.locked;
    if (!justLocked && previous?.channels === options.channels && previous.agents === options.agents) return;
    const { source, pending, draft } = current;
    const channel = options.channels.find((row) => row.id === source.id);
    if (!channel || channel.createdAt !== source.createdAt) {
      replace(null);
      return;
    }
    if (current.conflict) return;
    const remote = JSON.stringify(settings(channel));
    if (remote !== JSON.stringify(settings(source))) {
      // The host can publish our save over WebSocket before HTTP returns.
      if (pending?.saved && remote === JSON.stringify(pending.saved)) {
        replace(null);
      } else {
        replace({
          source,
          draft,
          confirming: false,
          conflict: true,
          error: isIndonesian
            ? "Pengaturan kanal berubah di host. Tutup lalu buka kembali untuk meninjau perubahan."
            : "Channel settings changed on the host. Close and reopen to review the changes.",
        });
      }
      return;
    }
    if (justLocked) {
      replace({ source: { ...source }, draft, confirming: false });
      return;
    }
    if (pending?.saved && draft.memberAgentIds.some((key) => !options.agents.some((a) => a.id === key))) {
      replace({ source, draft, confirming: false, error: missingMember });
    }
  });

  function openChannelEditor(channel: Channel) {
    const latest = screen.latest;
    if (!latest || latest.locked || screen.current) return;
    const source = latest.channels.find((row) => row.id === channel.id);
    if (!source) return;
    const draft = settings(source);
    if (!draft.ownerAgentId || !draft.memberAgentIds.includes(draft.ownerAgentId)) {
      draft.ownerAgentId = draft.memberAgentIds[0] ?? null;
    }
    // Each opening gets a unique snapshot, including reopening the same row.
    replace({ source: { ...source }, draft, confirming: false });
  }

  function close() {
    if (editor && screen.current === editor) replace(null);
  }

  function cancelDeletion() {
    if (editor?.confirming && screen.current === editor) replace({ ...editor, confirming: false });
  }

  function change(patch: Partial<Draft>) {
    // Native inputs can deliver several edits before React renders again.
    const current = screen.current;
    if (
      !current ||
      current.source !== editor?.source ||
      current.pending !== editor.pending ||
      !screen.latest ||
      screen.latest.locked ||
      current.conflict
    )
      return;
    replace({ source: current.source, draft: { ...current.draft, ...patch }, confirming: false });
  }

  function toggleMember(agentId: string, makeLead = false) {
    if (!screen.current) return;
    const { memberAgentIds, ownerAgentId } = screen.current.draft;
    const members = memberAgentIds.includes(agentId)
      ? makeLead
        ? memberAgentIds
        : memberAgentIds.filter((key) => key !== agentId)
      : [...memberAgentIds, agentId];
    change({
      memberAgentIds: members,
      ownerAgentId: makeLead
        ? agentId
        : ownerAgentId && members.includes(ownerAgentId)
          ? ownerAgentId
          : (members[0] ?? null),
    });
  }

  async function submit(action: "save" | "delete") {
    const remove = action === "delete";
    const { latest, client } = screen;
    if (
      !client ||
      !latest ||
      latest.locked ||
      !editor ||
      screen.current !== editor ||
      editor.pending ||
      editor.conflict
    )
      return;
    const { source, draft } = editor;
    if (remove && !editor.confirming) {
      replace({ source, draft, confirming: true });
      return;
    }
    const saved = { ...draft, name: draft.name.trim(), topic: draft.topic.trim() };
    const idle = { source, draft, confirming: false };
    if (!remove && (!saved.name || !saved.memberAgentIds.length)) {
      replace({
        ...idle,
        error: isIndonesian
          ? "Nama kanal dan minimal satu anggota wajib dipilih."
          : "Channel name and at least one member are required.",
      });
      return;
    }
    if (!remove && saved.memberAgentIds.some((key) => !latest.agents.some((a) => a.id === key))) {
      replace({ ...idle, error: missingMember });
      return;
    }

    const controller = new AbortController();
    const pending = { controller, saved: remove ? undefined : saved };
    replace({ ...idle, pending });
    const label = remove
      ? isIndonesian
        ? `Hapus kanal “${source.name}”`
        : `Delete channel “${source.name}”`
      : isIndonesian
        ? `Simpan perubahan kanal “${source.name}”`
        : `Save changes to “${source.name}”`;
    const prompt: AdminPinPrompt = { label, signal: controller.signal, onCancel: () => controller.abort() };
    const pin = latest.adminPin?.trim() || undefined;
    try {
      if (remove) {
        const deleted = await client.deleteChannel(source.id, pin, prompt);
        if (!deleted) throw new Error(isIndonesian ? "Kanal tidak dihapus." : "Channel was not deleted.");
      } else {
        const updated = await client.updateChannel({ id: source.id, ...saved }, pin, prompt);
        if (updated?.id !== source.id)
          throw new Error(
            isIndonesian ? "Perubahan kanal tidak terkonfirmasi." : "Channel update was not confirmed.",
          );
      }
    } catch (error) {
      if (screen.current?.pending !== pending) return;
      replace({
        ...idle,
        error: controller.signal.aborted
          ? undefined
          : error instanceof Error
            ? error.message
            : isIndonesian
              ? "Gagal memperbarui atau menghapus kanal."
              : "Failed to update or delete channel.",
      });
      return;
    }
    if (screen.current?.pending !== pending || !screen.latest) return;
    replace(null);
    if (remove && screen.expandedChannelId === source.id) screen.latest.onSelectChannel(null);
    screen.latest.onRefresh();
  }

  return { editor, openChannelEditor, close, change, toggleMember, submit, cancelDeletion };
}
