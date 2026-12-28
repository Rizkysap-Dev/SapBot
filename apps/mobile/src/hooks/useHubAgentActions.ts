import type { Agent } from "@sapbot/contracts";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { confirmDestructiveAction } from "../components/agents/shared";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";

type Draft = Pick<Agent, "name" | "role" | "systemPrompt">;
type Patch = Partial<Draft & Pick<Agent, "pinned">>;
interface Editor {
  source: Agent;
  draft: Draft;
  error?: string;
  conflict?: boolean;
}
interface Action {
  source: Agent;
  controller: AbortController;
  patch: Patch | null;
  edit?: Editor;
  superseded?: boolean;
}

function profile(agent: Agent): Draft {
  return { name: agent.name, role: agent.role ?? "", systemPrompt: agent.systemPrompt ?? "" };
}

function changes({ source, draft }: Editor): Patch {
  const original = profile(source);
  const patch: Patch = {};
  if (draft.name.trim() !== original.name) patch.name = draft.name.trim();
  if (draft.role.trim() !== original.role) patch.role = draft.role.trim();
  if (draft.systemPrompt !== original.systemPrompt) patch.systemPrompt = draft.systemPrompt;
  return patch;
}

// Running a task also changes updatedAt. Only invalidate decisions when the
// target, its instructions or the policy governing those instructions changes.
function matches(source: Agent, row: Agent) {
  return (
    source.createdAt === row.createdAt &&
    source.name === row.name &&
    source.role === row.role &&
    source.systemPrompt === row.systemPrompt &&
    source.systemPromptLocked === row.systemPromptLocked &&
    source.permissionMode === row.permissionMode &&
    source.mandatePolicy === row.mandatePolicy
  );
}

export function useHubAgentActions(active: boolean, locked: boolean, report: (message: string) => void) {
  const { client, agents, sessionAdminPin, pendingAdminPinChallenge, applyAgentChange, refreshAgents } =
    useHost();
  const { language, strings } = useI18n();
  const isIndonesian = language === "id";
  const [editor, setEditor] = useState<Editor | null>(null);
  const current = useRef<Editor | null>(null);
  const [savingSource, setSavingSource] = useState<Agent | null>(null);
  const saving = savingSource === editor?.source;
  const activeClientRef = useRef(client);
  const inflightRef = useRef<Map<string, Action>>(new Map());
  if (activeClientRef.current !== client) {
    activeClientRef.current = client;
    inflightRef.current = new Map();
  }
  const scope = active && !locked ? client : null;
  const screen = useMemo(
    () => ({
      client: scope,
      rows: [] as Agent[],
      pin: "",
      pending: new Map<string, Action>(),
    }),
    [scope],
  );

  function replace(next: Editor | null) {
    current.current = next;
    setEditor(next);
  }

  useLayoutEffect(() => {
    const open = current.current;
    const inflightForOpen = open ? inflightRef.current.get(open.source.id) : undefined;
    setSavingSource(
      scope && inflightForOpen?.edit && inflightForOpen.source === open?.source ? open.source : null,
    );
    return () => {
      screen.rows = [];
      screen.pin = "";
      for (const action of screen.pending.values()) action.controller.abort();
      screen.pending.clear();
    };
  }, [screen, scope]);

  useLayoutEffect(() => {
    screen.pin = sessionAdminPin.trim();
    screen.rows = screen.client ? agents : [];
    const open = current.current;
    const pending = open && (screen.pending.get(open.source.id) ?? inflightRef.current.get(open.source.id));
    for (const [key, action] of screen.pending) {
      const row = agents.find((item) => item.id === key);
      if (
        row &&
        matches(action.source, row) &&
        (action.patch?.pinned === undefined || row.pinned === action.source.pinned)
      )
        continue;
      action.superseded = true;
      action.controller.abort();
      screen.pending.delete(key);
      if (action.edit) setSavingSource((previous) => (previous === action.source ? null : previous));
    }
    for (const [key, action] of inflightRef.current) {
      const row = agents.find((item) => item.id === key);
      if (
        row &&
        matches(action.source, row) &&
        (action.patch?.pinned === undefined || row.pinned === action.source.pinned)
      )
        continue;
      action.superseded = true;
      action.controller.abort();
      if (action.edit) setSavingSource((previous) => (previous === action.source ? null : previous));
    }
    if (!open) return;
    const row = agents.find((item) => item.id === open.source.id);
    if (!active || !row || row.createdAt !== open.source.createdAt) {
      replace(null);
    } else if (!open.conflict && !matches(open.source, row)) {
      // A WebSocket echo can arrive before the save response.
      if (pending?.edit && matches({ ...open.source, ...pending.patch }, row)) {
        replace(open === pending.edit ? null : { ...open, source: row });
      } else {
        replace({
          ...open,
          conflict: true,
          error: isIndonesian
            ? "Data agen berubah di host. Tutup lalu buka kembali untuk meninjau perubahan."
            : "Agent settings changed on the host. Close and reopen to review the changes.",
        });
      }
    }
  }, [screen, agents, sessionAdminPin, active, isIndonesian]);

  function open(row: Agent) {
    if (current.current || !screen.rows.includes(row) || screen.pending.has(row.id)) return;
    replace({ source: { ...row }, draft: profile(row) });
  }

  function close() {
    if (!screen.rows.length || !editor || current.current !== editor) return;
    screen.pending.get(editor.source.id)?.controller.abort();
    replace(null);
  }

  function change(patch: Partial<Draft>) {
    const open = current.current;
    if (!screen.rows.length || !open || open.source !== editor?.source || open.conflict) return;
    screen.pending.get(open.source.id)?.controller.abort();
    replace({ source: open.source, draft: { ...open.draft, ...patch } });
  }

  async function submit(source: Agent, patch: Patch | null, edit?: Editor) {
    const key = source.id;
    const client = screen.client;
    const row = screen.rows.find((item) => item.id === key);
    if (!client || !row || !matches(source, row) || screen.pending.has(key) || inflightRef.current.has(key))
      return;
    if (edit ? current.current !== edit : current.current || row !== source) return;

    // Reserve the row synchronously, including time spent in a native alert.
    const controller = new AbortController();
    const action: Action = { source, patch, controller, edit, superseded: false };
    screen.pending.set(key, action);
    inflightRef.current.set(key, action);
    if (edit) setSavingSource(source);
    const verbs = isIndonesian
      ? { edit: "Edit agen", pin: "Sematkan agen", unpin: "Lepas sematan agen", remove: "Hapus agen" }
      : { edit: "Edit agent", pin: "Pin agent", unpin: "Unpin agent", remove: "Delete agent" };
    const verb = !patch ? verbs.remove : edit ? verbs.edit : patch.pinned ? verbs.pin : verbs.unpin;
    const label = `${verb} “${source.name}”`;
    const prompt = { label, signal: controller.signal, onCancel: () => controller.abort() };
    const unconfirmed = isIndonesian
      ? "Host tidak mengonfirmasi perubahan agen."
      : "The host did not confirm the agent change.";
    try {
      if (!patch) {
        const confirmed = await new Promise<boolean>((resolve) =>
          confirmDestructiveAction({
            title: `${label}?`,
            message: isIndonesian
              ? "Agen dan riwayatnya akan dihapus."
              : "This agent and its history will be removed.",
            cancelLabel: strings.cancel,
            confirmLabel: strings.deleteText,
            onConfirm: () => resolve(true),
            onCancel: () => resolve(false),
          }),
        );
        if (!confirmed || controller.signal.aborted) return;
        const deleted = await client.deleteAgent(key, screen.pin || undefined, prompt);
        if (deleted !== true) throw new Error(unconfirmed);
      } else {
        const result = await client.updateAgent(key, patch, screen.pin || undefined, prompt);
        if (
          result?.id !== key ||
          Object.entries(patch).some(([field, value]) => result[field as keyof Patch] !== value)
        )
          throw new Error(unconfirmed);
      }
      // The socket may already have removed the parent. The host also
      // reassigns its direct reports without emitting individual updates.
      if (!patch && agents.some((agent) => agent.parentAgentId === key)) {
        void refreshAgents().catch(() => {});
      }
      const stillCurrent =
        activeClientRef.current === client && inflightRef.current.get(key) === action && !action.superseded;
      if (!stillCurrent) return;
      applyAgentChange(key, patch);
      if (edit && current.current === edit) {
        replace(null);
        report(isIndonesian ? "Agen diperbarui." : "Agent updated.");
      } else if (edit && current.current?.source === source) {
        replace({ ...current.current, source: { ...source, ...patch } });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : unconfirmed;
      if (!edit) report(message);
      else if (current.current === edit) replace({ ...edit, error: message });
    } finally {
      if (screen.pending.get(key) === action) {
        screen.pending.delete(key);
      }
      if (inflightRef.current.get(key) === action) {
        inflightRef.current.delete(key);
      }
      if (edit) setSavingSource((previous) => (previous === source ? null : previous));
    }
  }

  const patch = editor && changes(editor);
  const canSave = !!(
    editor &&
    !editor.conflict &&
    !saving &&
    editor.draft.name.trim() &&
    patch &&
    Object.keys(patch).length
  );
  return {
    editor,
    open,
    close,
    change,
    saving,
    canSave,
    visible: !!(editor && scope && !pendingAdminPinChallenge),
    save: () => {
      if (editor && canSave) return submit(editor.source, patch, editor);
    },
    togglePin: (row: Agent) => submit(row, { pinned: !row.pinned }),
    remove: (row: Agent) => submit(row, null),
  };
}
