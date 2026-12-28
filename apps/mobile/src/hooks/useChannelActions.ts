import type { Agent, Channel } from "@sapbot/contracts";
import { useLayoutEffect, useMemo, useState } from "react";
import type { AdminPinPrompt, SapBotMobileClient } from "../client";
import { confirmDestructiveAction } from "../components/agents/shared";
import { useI18n } from "../i18n";

interface Target {
  channel: Channel;
  agents: Agent[];
  dispatch: string | null;
  pin?: string;
  refresh: () => void;
}

interface Options {
  client?: SapBotMobileClient | null;
  adminPin?: string;
  channel: Channel | null;
  agents: Agent[];
  running: { processId: string }[];
  locked: boolean;
  onRefresh: () => void;
  setNotice: (notice: string | null) => void;
}

type Action = { kind: "compact" | "clear" | "stop" } | { kind: "invite"; agent: Agent };
type Pending = { controller: AbortController; matches: (target: Target) => boolean };

function matchTarget(action: Action, channel: Channel, dispatch: string | null): Pending["matches"] {
  if (action.kind === "stop") return (current) => dispatch !== null && current.dispatch === dispatch;
  if (action.kind !== "invite") return () => true;
  const { agent } = action;
  return (current) =>
    current.channel.ownerAgentId === channel.ownerAgentId &&
    channel.ownerAgentId !== agent.id &&
    !channel.memberAgentIds.includes(agent.id) &&
    JSON.stringify(current.channel.memberAgentIds) === JSON.stringify(channel.memberAgentIds) &&
    current.agents.some((a) => a.id === agent.id && a.name === agent.name);
}

export function useChannelActions({
  client,
  adminPin,
  channel,
  agents,
  running,
  locked,
  onRefresh,
  setNotice,
}: Options) {
  const { language, strings } = useI18n();
  const isIndonesian = language === "id";
  const [busy, setBusy] = useState(false);
  // A previous visit must stay invalid even when the same room is reopened.
  const room = useMemo(
    () => ({
      client,
      channelId: channel?.id,
      name: channel?.name,
      locked,
      target: null as Target | null,
      pending: null as Pending | null,
    }),
    [client, channel?.id, channel?.name, locked],
  );
  const dispatch = running.length ? JSON.stringify(running.map((s) => s.processId).sort()) : null;

  useLayoutEffect(() => {
    setBusy(false);
    return () => {
      room.target = null;
      room.pending?.controller.abort();
    };
  }, [room]);

  useLayoutEffect(() => {
    room.target =
      channel && !room.locked
        ? { channel, agents, dispatch, pin: adminPin?.trim() || undefined, refresh: onRefresh }
        : null;
    if (room.pending && (!room.target || !room.pending.matches(room.target))) {
      room.pending.controller.abort();
      room.pending = null;
      setBusy(false);
    }
  }, [room, adminPin, onRefresh, channel, agents, dispatch]);

  async function perform(action: Action) {
    if (!room.client || !room.channelId || !channel || !room.target || room.pending) return;
    const matches = matchTarget(action, channel, dispatch);
    if (!matches(room.target)) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Claim the action before opening the alert or yielding to a second tap.
    room.pending = { controller, matches };
    setBusy(true);
    setNotice(null);
    const name = `“${room.name}”`;
    const prompt = (label: string): AdminPinPrompt => ({ label, signal, onCancel: () => controller.abort() });
    try {
      let notice: string;
      switch (action.kind) {
        case "clear": {
          const label = isIndonesian ? `Bersihkan riwayat ${name}` : `Clear history for ${name}`;
          const confirmed = await new Promise<boolean>((resolve) =>
            confirmDestructiveAction({
              title: `${label}?`,
              message: isIndonesian
                ? "Semua pesan di kanal ini akan dihapus permanen."
                : "All messages in this channel will be permanently removed.",
              cancelLabel: strings.cancel,
              confirmLabel: isIndonesian ? "Bersihkan" : "Clear",
              onConfirm: () => resolve(true),
              onCancel: () => resolve(false),
            }),
          );
          if (!confirmed || signal.aborted) return;
          const cleared = await room.client.clearChannelHistory(
            room.channelId,
            room.target.pin,
            prompt(label),
          );
          if (!cleared)
            throw new Error(
              isIndonesian ? "Riwayat kanal tidak dihapus." : "Channel history was not cleared.",
            );
          notice = isIndonesian ? "Riwayat kanal dibersihkan." : "Channel history cleared.";
          break;
        }
        case "compact": {
          const compacted = await room.client.compactChannel(
            room.channelId,
            room.target.pin,
            prompt(isIndonesian ? `Ringkas riwayat ${name}` : `Compact history for ${name}`),
          );
          if (compacted?.id !== room.channelId)
            throw new Error(
              isIndonesian ? "Ringkasan kanal tidak terkonfirmasi." : "Channel compaction was not confirmed.",
            );
          notice = isIndonesian ? "Riwayat kanal diringkas." : "Channel compacted.";
          break;
        }
        case "invite": {
          const updated = await room.client.updateChannel(
            { id: room.channelId, memberAgentIds: [...channel.memberAgentIds, action.agent.id] },
            room.target.pin,
            prompt(
              isIndonesian
                ? `Tambahkan ${action.agent.name} ke ${name}`
                : `Add ${action.agent.name} to ${name}`,
            ),
          );
          if (updated?.id !== room.channelId || !updated.memberAgentIds?.includes(action.agent.id))
            throw new Error(
              isIndonesian ? "Keanggotaan agen tidak terkonfirmasi." : "Agent membership was not confirmed.",
            );
          notice = isIndonesian ? "Agen ditambahkan ke kanal." : "Agent added to channel.";
          break;
        }
        case "stop": {
          const stopped = await room.client.stopChannelDispatch(
            room.channelId,
            undefined,
            room.target.pin,
            prompt(isIndonesian ? `Hentikan eksekusi di ${name}` : `Stop dispatch in ${name}`),
          );
          if (!signal.aborted)
            setNotice(
              stopped > 0
                ? isIndonesian
                  ? "Eksekusi kanal dihentikan."
                  : "Channel dispatch stopped."
                : isIndonesian
                  ? "Tidak ada proses yang dihentikan."
                  : "No channel dispatch was stopped.",
            );
          return;
        }
      }
      if (signal.aborted) return;
      setNotice(notice);
      room.target.refresh();
    } catch (err) {
      if (!signal.aborted)
        setNotice(
          err instanceof Error
            ? err.message
            : isIndonesian
              ? "Tindakan kanal gagal."
              : "Channel action failed.",
        );
    } finally {
      if (room.target && room.pending?.controller === controller) {
        room.pending = null;
        setBusy(false);
      }
    }
  }

  return { busy, perform };
}
