import type { TurnCheckpoint } from "@sapbot/contracts";
import { type Dispatch, type SetStateAction, useLayoutEffect, useMemo, useState } from "react";
import { useHost } from "../context/HostContext";
import { useI18n } from "../i18n";
import { confirmDestructiveAction } from "../utils/chatHelpers";
import { useInteractionApprovals } from "./usePendingDecision";

export function useChatApprovals({
  agentId,
  threadId,
  setThreadCheckpoints,
  setSendError,
  showActionNotice,
}: {
  agentId: string;
  threadId: string | null;
  setThreadCheckpoints: Dispatch<SetStateAction<TurnCheckpoint[]>>;
  setSendError: (error: string | null) => void;
  showActionNotice: (message: string) => void;
}) {
  const { client, pendingInteractions, sessionAdminPin } = useHost();
  const { strings, t } = useI18n();
  const [restoringCheckpointId, setRestoringCheckpointId] = useState<string | null>(null);
  const agentInteractions = useMemo(
    () => pendingInteractions.filter((item) => item.agentId === agentId && item.status === "pending"),
    [pendingInteractions, agentId],
  );
  const session = useMemo(
    () => ({
      client,
      threadId,
      agentId,
      active: false,
      pin: "",
      checkpoint: null as AbortController | null,
      previewing: false,
      restoring: false,
    }),
    [client, threadId, agentId],
  );

  useLayoutEffect(() => {
    session.active = true;
    setRestoringCheckpointId(null);
    return () => {
      session.active = false;
      session.checkpoint?.abort();
    };
  }, [session]);

  // The owner may lock the session while a native confirmation is open.
  useLayoutEffect(() => {
    session.pin = sessionAdminPin.trim();
    return () => {
      session.pin = "";
    };
  }, [session, sessionAdminPin]);

  const handleResolveChatInteraction = useInteractionApprovals(agentInteractions, session);

  async function handleRequestRestoreCheckpoint(checkpoint: TurnCheckpoint) {
    if (
      !client ||
      !session.active ||
      threadId !== checkpoint.threadId ||
      session.previewing ||
      session.restoring
    )
      return;
    // A native confirmation may outlive the screen or be replaced by a newer preview.
    session.checkpoint?.abort();
    const controller = new AbortController();
    session.checkpoint = controller;
    session.previewing = true;
    const signal = controller.signal;
    const id = checkpoint.restoredSafetyCheckpointId ?? checkpoint.id;
    const reportError = (err: unknown) => {
      if (!signal.aborted)
        setSendError(err instanceof Error ? err.message : strings.chatCheckpointUndoFailed);
    };
    try {
      const { tree, count } = await client.previewCheckpoint(id, {
        signal,
        label: strings.chatCheckpointsModalTitle,
      });
      if (signal.aborted) return;
      let confirmed = false;
      confirmDestructiveAction(
        strings.chatCheckpointUndoConfirmTitle,
        t("chatCheckpointUndoConfirmBody", { count }),
        strings,
        async () => {
          if (signal.aborted || confirmed) return;
          confirmed = true;
          session.restoring = true;
          setRestoringCheckpointId(checkpoint.id);
          setSendError(null);
          try {
            const result = await client.restoreCheckpoint(id, session.pin || undefined, tree, {
              signal,
              label: t("chatCheckpointRestorePinLabel", { count }),
            });
            if (signal.aborted || result.checkpoint.threadId !== threadId) return;
            setThreadCheckpoints((prev) => [
              { ...result.checkpoint, filesChanged: result.restoredFiles },
              ...prev.filter((cp) => cp.messageId !== result.checkpoint.messageId),
            ]);
            showActionNotice(t("chatCheckpointUndoSuccess", { count: result.restoredFiles.length }));
          } catch (err) {
            reportError(err);
          } finally {
            session.restoring = false;
            if (!signal.aborted) setRestoringCheckpointId(null);
          }
        },
        checkpoint.restoredSafetyCheckpointId
          ? strings.chatCheckpointUndoRestore
          : strings.chatCheckpointUndoBtn,
      );
    } catch (err) {
      reportError(err);
    } finally {
      session.previewing = false;
    }
  }

  return {
    agentInteractions,
    handleResolveChatInteraction,
    handleRequestRestoreCheckpoint,
    restoringCheckpointId,
  };
}
