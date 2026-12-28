import {
  type Agent,
  isAutonomousPermissionMode,
  type PermissionMode,
  type ReasoningEffort,
} from "@sapbot/contracts";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { confirmTurboModeEnable } from "../components/turboWarning";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";

export type ChatAgentProfileDraft = Pick<Agent, "name" | "role" | "systemPrompt">;
export type ChatAgentProfilePatch = Partial<ChatAgentProfileDraft>;
export type ChatAgentModelPatch = {
  providerId?: Agent["providerId"];
  model?: string;
  preferredAccountId?: string | null;
  reasoningEffort?: ReasoningEffort;
  permissionMode?: PermissionMode;
  computerUse?: boolean;
};

export interface ChatAgentEditorState {
  source: Agent;
  draft: ChatAgentProfileDraft;
  error?: string;
  conflict?: boolean;
}

interface PendingProfileAction {
  source: Agent;
  patch: ChatAgentProfilePatch;
  controller: AbortController;
  edit: ChatAgentEditorState;
  superseded: boolean;
}

interface PendingModelAction {
  source: Agent;
  patch: ChatAgentModelPatch;
  controller: AbortController;
  superseded: boolean;
}

function profileOf(agent: Agent): ChatAgentProfileDraft {
  return { name: agent.name, role: agent.role ?? "", systemPrompt: agent.systemPrompt ?? "" };
}

function profileChanges({ source, draft }: ChatAgentEditorState): ChatAgentProfilePatch {
  const original = profileOf(source);
  const patch: ChatAgentProfilePatch = {};
  if (draft.name.trim() !== original.name) patch.name = draft.name.trim();
  if (draft.role.trim() !== original.role) patch.role = draft.role.trim();
  if (draft.systemPrompt !== original.systemPrompt) patch.systemPrompt = draft.systemPrompt;
  return patch;
}

function matchesProfile(source: Agent, row: Agent): boolean {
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

function confirmedMatchesPatch<T extends Record<string, unknown>>(
  result: Agent | undefined,
  id: string,
  patch: T,
): boolean {
  if (!result || result.id !== id) return false;
  return Object.entries(patch).every(([field, value]) => {
    const actual = result[field as keyof Agent];
    if (value === null) return actual === null || actual === undefined;
    return actual === value;
  });
}

export function useChatAgentEditor(agent: Agent | null, locked: boolean, report: (message: string) => void) {
  const { client, sessionAdminPin, pendingAdminPinChallenge, applyAgentChange } = useHost();
  const { language, strings } = useI18n();
  const isIndonesian = language === "id";

  const [editor, setEditor] = useState<ChatAgentEditorState | null>(null);
  const currentEditorRef = useRef<ChatAgentEditorState | null>(null);
  const [savingSource, setSavingSource] = useState<Agent | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [savingModel, setSavingModel] = useState(false);

  const activeClientRef = useRef(client);
  const activeAgentIdRef = useRef<string | null>(agent?.id ?? null);
  const inflightEditRef = useRef<Map<string, PendingProfileAction>>(new Map());
  const inflightModelRef = useRef<Map<string, PendingModelAction>>(new Map());

  if (activeClientRef.current !== client) {
    activeClientRef.current = client;
    inflightEditRef.current = new Map();
    inflightModelRef.current = new Map();
  }
  if (activeAgentIdRef.current !== (agent?.id ?? null)) {
    activeAgentIdRef.current = agent?.id ?? null;
  }

  const scope = !locked && agent ? client : null;
  const screen = useMemo(
    () => ({
      client: scope,
      agentId: agent?.id ?? null,
      agent: null as Agent | null,
      pin: "",
      pendingEdit: new Map<string, PendingProfileAction>(),
      pendingModel: new Map<string, PendingModelAction>(),
    }),
    [scope, agent?.id],
  );

  function replaceEditor(next: ChatAgentEditorState | null) {
    currentEditorRef.current = next;
    setEditor(next);
  }

  useLayoutEffect(() => {
    const open = currentEditorRef.current;
    if (open && (!agent || open.source.id !== agent.id || open.source.createdAt !== agent.createdAt)) {
      replaceEditor(null);
    }
    const inflightOpen = open ? inflightEditRef.current.get(open.source.id) : undefined;
    setSavingSource(scope && inflightOpen && inflightOpen.source === open?.source ? open.source : null);
    setSavingModel(Boolean(scope && agent && inflightModelRef.current.has(agent.id)));
    return () => {
      screen.agent = null;
      screen.pin = "";
      for (const action of screen.pendingEdit.values()) action.controller.abort();
      screen.pendingEdit.clear();
      for (const action of screen.pendingModel.values()) action.controller.abort();
      screen.pendingModel.clear();
    };
  }, [screen, scope, agent?.id, agent?.createdAt]);

  useLayoutEffect(() => {
    screen.pin = sessionAdminPin.trim();
    screen.agent = screen.client ? agent : null;

    const open = currentEditorRef.current;
    const pendingEdit =
      open && (screen.pendingEdit.get(open.source.id) ?? inflightEditRef.current.get(open.source.id));

    for (const [key, action] of screen.pendingEdit) {
      const row = agent && agent.id === key ? agent : null;
      if (row && matchesProfile(action.source, row)) continue;
      action.superseded = true;
      action.controller.abort();
      screen.pendingEdit.delete(key);
      setSavingSource((prev) => (prev === action.source ? null : prev));
    }
    for (const [key, action] of inflightEditRef.current) {
      const row = agent && agent.id === key ? agent : null;
      if (row && matchesProfile(action.source, row)) continue;
      action.superseded = true;
      action.controller.abort();
      setSavingSource((prev) => (prev === action.source ? null : prev));
    }
    for (const [key, action] of screen.pendingModel) {
      const row = agent && agent.id === key ? agent : null;
      if (row && row.createdAt === action.source.createdAt) continue;
      action.superseded = true;
      action.controller.abort();
      screen.pendingModel.delete(key);
    }

    if (!open) return;
    if (!agent || agent.id !== open.source.id || agent.createdAt !== open.source.createdAt) {
      replaceEditor(null);
      return;
    }
    if (!open.conflict && !matchesProfile(open.source, agent)) {
      if (pendingEdit && matchesProfile({ ...open.source, ...pendingEdit.patch }, agent)) {
        replaceEditor(open === pendingEdit.edit ? null : { ...open, source: agent });
      } else {
        replaceEditor({
          ...open,
          conflict: true,
          error: isIndonesian
            ? "Data agen berubah di host. Tutup lalu buka kembali untuk meninjau perubahan."
            : "Agent settings changed on the host. Close and reopen to review the changes.",
        });
      }
    }
  }, [screen, agent, sessionAdminPin, isIndonesian]);

  function openEdit() {
    const row = screen.agent;
    if (!row || currentEditorRef.current || screen.pendingEdit.has(row.id)) return;
    replaceEditor({ source: { ...row }, draft: profileOf(row) });
  }

  function closeEdit() {
    const open = currentEditorRef.current;
    if (!open) return;
    screen.pendingEdit.get(open.source.id)?.controller.abort();
    replaceEditor(null);
  }

  function changeDraft(patch: Partial<ChatAgentProfileDraft>) {
    const open = currentEditorRef.current;
    if (!screen.agent || !open || open.source !== editor?.source || open.conflict) return;
    screen.pendingEdit.get(open.source.id)?.controller.abort();
    replaceEditor({ source: open.source, draft: { ...open.draft, ...patch } });
  }

  async function saveEdit() {
    const open = currentEditorRef.current;
    const activeClient = screen.client;
    const row = screen.agent;
    if (!open || !activeClient || !row || row.id !== open.source.id || open.conflict) return;
    const key = open.source.id;
    if (!matchesProfile(open.source, row)) return;
    if (screen.pendingEdit.has(key) || inflightEditRef.current.has(key)) return;

    const trimmedName = open.draft.name.trim();
    if (!trimmedName) {
      replaceEditor({ ...open, error: strings.hubBotNameRequired });
      return;
    }
    const patch = profileChanges(open);
    if (Object.keys(patch).length === 0) return;

    const controller = new AbortController();
    const action: PendingProfileAction = {
      source: open.source,
      patch,
      controller,
      edit: open,
      superseded: false,
    };
    screen.pendingEdit.set(key, action);
    inflightEditRef.current.set(key, action);
    setSavingSource(open.source);

    const label = isIndonesian ? `Edit agen “${open.source.name}”` : `Edit agent “${open.source.name}”`;
    const prompt = { label, signal: controller.signal, onCancel: () => controller.abort() };
    const unconfirmed = isIndonesian
      ? "Host tidak mengonfirmasi perubahan agen."
      : "The host did not confirm the agent change.";

    try {
      const result = await activeClient.updateAgent(key, patch, screen.pin || undefined, prompt);
      if (!confirmedMatchesPatch(result, key, patch)) {
        throw new Error(unconfirmed);
      }
      const stillCurrent =
        activeClientRef.current === activeClient &&
        inflightEditRef.current.get(key) === action &&
        !action.superseded;
      if (!stillCurrent) return;
      applyAgentChange(key, patch);
      if (currentEditorRef.current === open) {
        replaceEditor(null);
        report(isIndonesian ? "Instruksi agen diperbarui." : "Agent instructions updated.");
      } else if (currentEditorRef.current?.source === open.source) {
        replaceEditor({ ...currentEditorRef.current, source: { ...open.source, ...patch } });
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : strings.chatUpdateAgentFailed;
      if (currentEditorRef.current === open) {
        replaceEditor({ ...open, error: message });
      }
    } finally {
      if (screen.pendingEdit.get(key) === action) {
        screen.pendingEdit.delete(key);
      }
      if (inflightEditRef.current.get(key) === action) {
        inflightEditRef.current.delete(key);
      }
      setSavingSource((prev) => (prev === open.source ? null : prev));
    }
  }

  async function submitModelPatch(
    patch: ChatAgentModelPatch,
    label: string,
    fallbackError: string,
    beforeRequest?: () => Promise<boolean>,
  ) {
    const activeClient = screen.client;
    const row = screen.agent;
    if (!activeClient || !row) return;
    const key = row.id;
    if (screen.pendingModel.has(key) || inflightModelRef.current.has(key)) return;

    const controller = new AbortController();
    const action: PendingModelAction = {
      source: row,
      patch,
      controller,
      superseded: false,
    };
    screen.pendingModel.set(key, action);
    inflightModelRef.current.set(key, action);
    setSavingModel(true);
    setModelError(null);

    const prompt = { label, signal: controller.signal, onCancel: () => controller.abort() };
    const unconfirmed = isIndonesian
      ? "Host tidak mengonfirmasi perubahan agen."
      : "The host did not confirm the agent change.";

    try {
      if (beforeRequest) {
        const confirmed = await beforeRequest();
        if (!confirmed || controller.signal.aborted) return;
        if (activeClientRef.current !== activeClient || activeAgentIdRef.current !== key) return;
      }
      const result = await activeClient.updateAgent(key, patch, screen.pin || undefined, prompt);
      if (!confirmedMatchesPatch(result, key, patch)) {
        throw new Error(unconfirmed);
      }
      const stillCurrent =
        activeClientRef.current === activeClient &&
        inflightModelRef.current.get(key) === action &&
        !action.superseded;
      if (!stillCurrent) return;
      applyAgentChange(key, patch);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (activeClientRef.current === activeClient && activeAgentIdRef.current === key) {
        setModelError(err instanceof Error ? err.message : fallbackError);
      }
    } finally {
      if (screen.pendingModel.get(key) === action) {
        screen.pendingModel.delete(key);
      }
      if (inflightModelRef.current.get(key) === action) {
        inflightModelRef.current.delete(key);
      }
      setSavingModel(false);
    }
  }

  function updateModel(patch: {
    providerId?: Agent["providerId"];
    model?: string;
    preferredAccountId?: string | null;
    reasoningEffort?: ReasoningEffort;
  }) {
    const row = screen.agent;
    if (!row) return;
    const label = isIndonesian ? `Ubah model “${row.name}”` : `Update model “${row.name}”`;
    return submitModelPatch(patch, label, strings.chatUpdateAgentFailed);
  }

  function selectPermissionMode(mode: PermissionMode) {
    const row = screen.agent;
    if (!row || row.permissionMode === mode) return;
    const isElevation =
      mode === "turbo" ||
      (isAutonomousPermissionMode(mode) && !isAutonomousPermissionMode(row.permissionMode));
    const label =
      mode === "turbo"
        ? `${strings.chatPermTurbo} “${row.name}”`
        : isElevation
          ? `${strings.chatElevateFullAccessLabel} “${row.name}”`
          : isIndonesian
            ? `Ubah izin “${row.name}”`
            : `Update permissions “${row.name}”`;
    return submitModelPatch(
      { permissionMode: mode },
      label,
      strings.chatUpdatePermModeFailed,
      mode === "turbo"
        ? () => confirmTurboModeEnable({ language, scope: "agent", targetName: row.name })
        : undefined,
    );
  }

  function toggleComputerUse() {
    const row = screen.agent;
    if (!row) return;
    const nextValue = !row.computerUse;
    const label = nextValue
      ? `${strings.chatEnableComputerUseLabel} “${row.name}”`
      : isIndonesian
        ? `Matikan kontrol layar “${row.name}”`
        : `Disable computer use “${row.name}”`;
    return submitModelPatch(
      { computerUse: nextValue },
      label,
      nextValue ? strings.chatUpdateAgentFailed : strings.chatDisableComputerUseFailed,
    );
  }

  const savingEdit = savingSource === editor?.source && editor !== null;
  const patch = editor ? profileChanges(editor) : null;
  const canSaveEdit = Boolean(
    editor &&
      !editor.conflict &&
      !savingEdit &&
      editor.draft.name.trim() &&
      patch &&
      Object.keys(patch).length > 0,
  );

  return {
    editor,
    openEdit,
    closeEdit,
    changeDraft,
    saveEdit,
    savingEdit,
    canSaveEdit,
    editVisible: Boolean(editor && scope && !pendingAdminPinChallenge),
    modelError,
    setModelError,
    savingModel,
    updateModel,
    selectPermissionMode,
    toggleComputerUse,
  };
}
