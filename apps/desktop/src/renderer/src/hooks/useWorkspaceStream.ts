import {
  type Agent,
  type AgentGovernanceDraft,
  type InteractionRequest,
  type McpServer,
  type Message,
  type MessagingBridge,
  type PersonalSettings,
  type QueueItem,
  type RoutineItem,
  selectDisplayCheckpointByMessage,
  type Thread,
  type TurnCheckpoint,
  type UsageSummary,
  type WorkflowRun,
  type WsServerEvent,
} from "@sapbot/contracts";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useCallback, useEffect, useRef } from "react";
import {
  type AccumulatedMessageDelta,
  accumulateMessageDelta,
  applyAccumulatedMessageDeltas,
  hasStaleStreamingMessage,
  mergeLoadedThreadMessages,
} from "../../../shared/composer-perf.js";
import { mergeAgentPendingInteractions } from "../../../shared/interaction-ux.js";
import { speakWithSafeFallback } from "../lib/voice-audio.js";
import { playTaskCompletionSound } from "../sound-fx.js";

export type BlockedPermissionNotice = Extract<WsServerEvent, { type: "permission.blocked" }>;

export interface UseWorkspaceStreamOptions {
  activeServerId: string;
  selectedAgentId: string | null;
  selectedThreadId: string | null;
  selectedAgentIdRef: MutableRefObject<string | null>;
  selectedChannelIdRef: MutableRefObject<string | null>;
  selectedThreadIdRef: MutableRefObject<string | null>;
  agentsRef: MutableRefObject<Agent[]>;
  messagesRef?: MutableRefObject<Message[]>;
  personalSettingsRef: MutableRefObject<PersonalSettings>;
  liveVoiceUserMessageIdsRef: MutableRefObject<Set<string>>;
  isNearBottomRef: MutableRefObject<boolean>;
  unmountedRef: MutableRefObject<boolean>;
  setAgents: Dispatch<SetStateAction<Agent[]>>;
  setSelectedAgentId: Dispatch<SetStateAction<string | null>>;
  setChannels: Dispatch<SetStateAction<import("@sapbot/contracts").Channel[]>>;
  setSelectedChannelId: Dispatch<SetStateAction<string | null>>;
  setThreads: Dispatch<SetStateAction<Thread[]>>;
  setSelectedThreadId: Dispatch<SetStateAction<string | null>>;
  setMessages: Dispatch<SetStateAction<Message[]>>;
  setThreadCheckpoints?: Dispatch<SetStateAction<Record<string, TurnCheckpoint>>>;
  setQueueItems: Dispatch<SetStateAction<QueueItem[]>>;
  setPendingInteractions: Dispatch<SetStateAction<InteractionRequest[]>>;
  setBlockedPermissionNotices?: Dispatch<SetStateAction<BlockedPermissionNotice[]>>;
  setGovernanceDrafts?: Dispatch<SetStateAction<AgentGovernanceDraft[]>>;
  setUnreadAgentIds: Dispatch<SetStateAction<Set<string>>>;
  setUnreadChannelIds: Dispatch<SetStateAction<Set<string>>>;
  setBridges: Dispatch<SetStateAction<MessagingBridge[]>>;
  setUsageSummary: Dispatch<SetStateAction<UsageSummary | null>>;
  setMcpServers: Dispatch<SetStateAction<McpServer[]>>;
  setWorkflowRuns: Dispatch<SetStateAction<WorkflowRun[]>>;
  setRoutines: Dispatch<SetStateAction<RoutineItem[]>>;
  setHasEarlierMessages: Dispatch<SetStateAction<boolean>>;
  setLoadingEarlier: Dispatch<SetStateAction<boolean>>;
  setLoadingThreadMessages: Dispatch<SetStateAction<boolean>>;
  setShowScrollToBottom: Dispatch<SetStateAction<boolean>>;
  setBannerError: Dispatch<SetStateAction<string | null>>;
}

export function useWorkspaceStream({
  activeServerId,
  selectedAgentId,
  selectedThreadId,
  selectedAgentIdRef,
  selectedChannelIdRef,
  selectedThreadIdRef,
  agentsRef,
  messagesRef,
  personalSettingsRef,
  liveVoiceUserMessageIdsRef,
  isNearBottomRef,
  unmountedRef,
  setAgents,
  setSelectedAgentId,
  setChannels,
  setSelectedChannelId,
  setThreads,
  setSelectedThreadId,
  setMessages,
  setThreadCheckpoints,
  setQueueItems,
  setPendingInteractions,
  setBlockedPermissionNotices,
  setGovernanceDrafts,
  setUnreadAgentIds,
  setUnreadChannelIds,
  setBridges,
  setUsageSummary,
  setMcpServers,
  setWorkflowRuns,
  setRoutines,
  setHasEarlierMessages,
  setLoadingEarlier,
  setLoadingThreadMessages,
  setShowScrollToBottom,
  setBannerError,
}: UseWorkspaceStreamOptions) {
  const usageRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDeltasRef = useRef<Map<string, AccumulatedMessageDelta>>(new Map());
  const deltaFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleReconcileTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const historyEpoch = useRef(0);
  const liveRevision = useRef(0);
  const reconcileInFlightRef = useRef<string | null>(null);

  const reconcileThreadMessages = useCallback(
    async (
      targetThreadId: string,
      options?: { soft?: boolean; activeSignal?: { cancelled: boolean } },
    ): Promise<void> => {
      if (!targetThreadId || !window.sapbot) return;
      if (options?.soft && reconcileInFlightRef.current === targetThreadId) {
        return;
      }
      if (options?.soft) {
        reconcileInFlightRef.current = targetThreadId;
      }
      try {
        const epoch = historyEpoch.current;
        const revision = liveRevision.current;
        const loaded = await window.sapbot.readMessageWindow(targetThreadId, { limit: 61 });
        if (
          historyEpoch.current !== epoch ||
          options?.activeSignal?.cancelled ||
          selectedThreadIdRef.current !== targetThreadId
        ) {
          return;
        }
        const loadedSlice = loaded.length > 60 ? loaded.slice(loaded.length - 60) : loaded;
        if (!options?.soft) {
          setHasEarlierMessages(loaded.length > 60);
        } else if (loaded.length > 60) {
          setHasEarlierMessages((prev) => prev || loaded.length > 60);
        }
        setMessages((prev) =>
          mergeLoadedThreadMessages(loadedSlice, prev, targetThreadId, revision !== liveRevision.current),
        );
        if (setThreadCheckpoints) {
          void window.sapbot
            .listThreadCheckpoints(targetThreadId)
            .then((checkpoints) => {
              if (
                historyEpoch.current !== epoch ||
                options?.activeSignal?.cancelled ||
                selectedThreadIdRef.current !== targetThreadId
              ) {
                return;
              }
              setThreadCheckpoints(selectDisplayCheckpointByMessage(checkpoints));
            })
            .catch(() => {});
        }
      } catch (err) {
        if (!options?.activeSignal?.cancelled && !options?.soft) {
          setBannerError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (reconcileInFlightRef.current === targetThreadId) {
          reconcileInFlightRef.current = null;
        }
        if (
          !options?.activeSignal?.cancelled &&
          !options?.soft &&
          selectedThreadIdRef.current === targetThreadId
        ) {
          setLoadingThreadMessages(false);
        }
      }
    },
    [
      selectedThreadIdRef,
      setHasEarlierMessages,
      setMessages,
      setThreadCheckpoints,
      setBannerError,
      setLoadingThreadMessages,
    ],
  );

  useEffect(() => {
    return () => {
      if (usageRefreshTimerRef.current) {
        clearTimeout(usageRefreshTimerRef.current);
        usageRefreshTimerRef.current = null;
      }
      if (deltaFlushTimerRef.current) {
        clearTimeout(deltaFlushTimerRef.current);
        deltaFlushTimerRef.current = null;
      }
      if (idleReconcileTimerRef.current) {
        clearTimeout(idleReconcileTimerRef.current);
        idleReconcileTimerRef.current = null;
      }
      pendingDeltasRef.current.clear();
    };
  }, []);

  useEffect(() => {
    void activeServerId;
    if (!selectedAgentId) {
      setThreads([]);
      setQueueItems([]);
      return;
    }
    let cancelled = false;
    const targetAgentId = selectedAgentId;
    void (async () => {
      try {
        const [agentThreads, pending, interactions] = await Promise.all([
          window.sapbot.listThreads(targetAgentId),
          window.sapbot.listQueue(targetAgentId),
          window.sapbot.listInteractions(targetAgentId),
        ]);
        if (cancelled || selectedAgentIdRef.current !== targetAgentId) return;
        setThreads(agentThreads);
        setQueueItems(pending);
        setPendingInteractions((prev) => mergeAgentPendingInteractions(prev, targetAgentId, interactions));
        const visibleThreads = agentThreads.filter((th) => !th.isHidden);
        const currentThreadId = selectedThreadIdRef.current;
        const currentAgent = agentsRef.current.find((a) => a.id === targetAgentId);
        const targetThread =
          agentThreads.find((th) => th.id === currentThreadId)?.id ??
          visibleThreads.find((th) => th.id === currentAgent?.activeThreadId)?.id ??
          visibleThreads[0]?.id ??
          agentThreads[0]?.id ??
          null;
        setSelectedThreadId(targetThread);
      } catch (err) {
        if (!cancelled) {
          setBannerError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    selectedAgentId,
    activeServerId,
    selectedAgentIdRef,
    selectedThreadIdRef,
    agentsRef,
    setThreads,
    setQueueItems,
    setPendingInteractions,
    setBlockedPermissionNotices,
    setGovernanceDrafts,
    setSelectedThreadId,
    setBannerError,
  ]);

  useEffect(() => {
    void activeServerId;
    if (deltaFlushTimerRef.current) {
      clearTimeout(deltaFlushTimerRef.current);
      deltaFlushTimerRef.current = null;
    }
    pendingDeltasRef.current.clear();
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    setLoadingEarlier(false);
    historyEpoch.current++;
    setMessages([]);
    setThreadCheckpoints?.({});
    setHasEarlierMessages(false);
    if (!selectedThreadId) {
      setLoadingThreadMessages(false);
      return;
    }
    const activeSignal = { cancelled: false };
    const targetThreadId = selectedThreadId;
    setLoadingThreadMessages(true);
    void reconcileThreadMessages(targetThreadId, { activeSignal });
    return () => {
      activeSignal.cancelled = true;
    };
  }, [
    selectedThreadId,
    activeServerId,
    isNearBottomRef,
    reconcileThreadMessages,
    setShowScrollToBottom,
    setLoadingEarlier,
    setMessages,
    setHasEarlierMessages,
    setLoadingThreadMessages,
    setThreadCheckpoints,
  ]);

  useEffect(() => {
    const remote = window.sapbot?.remote;
    if (!remote?.onConnectionState) return;
    let prevStatus: string | null = null;
    return remote.onConnectionState((conn) => {
      const reconnected = prevStatus !== null && prevStatus !== "connected" && conn.status === "connected";
      prevStatus = conn.status;
      if (!reconnected) return;
      const tid = selectedThreadIdRef.current;
      if (tid) {
        void reconcileThreadMessages(tid, { soft: true });
      }
      void window.sapbot
        .listAgents()
        .then((list) => {
          if (!unmountedRef.current) setAgents(list);
        })
        .catch(() => {});
      void window.sapbot
        .listChannels()
        .then((list) => {
          if (!unmountedRef.current) setChannels(list);
        })
        .catch(() => {});
      void window.sapbot
        .listInteractions()
        .then((list) => {
          if (!unmountedRef.current) setPendingInteractions(list);
        })
        .catch(() => {});
      const aid = selectedAgentIdRef.current;
      if (aid) {
        void window.sapbot
          .listQueue(aid)
          .then((list) => {
            if (!unmountedRef.current && selectedAgentIdRef.current === aid) {
              setQueueItems(list);
            }
          })
          .catch(() => {});
      }
    });
  }, [
    reconcileThreadMessages,
    selectedThreadIdRef,
    selectedAgentIdRef,
    unmountedRef,
    setAgents,
    setChannels,
    setPendingInteractions,
    setQueueItems,
  ]);

  useEffect(() => {
    if (!window.sapbot) return;
    const flushPendingDeltas = () => {
      if (deltaFlushTimerRef.current) {
        clearTimeout(deltaFlushTimerRef.current);
        deltaFlushTimerRef.current = null;
      }
      if (pendingDeltasRef.current.size === 0) return;
      const snapshot = new Map(pendingDeltasRef.current);
      pendingDeltasRef.current.clear();
      setMessages((prev) => applyAccumulatedMessageDeltas(prev, snapshot));
    };

    const unsubscribe = window.sapbot.onStreamEvent((event: WsServerEvent) => {
      const currentAgentId = selectedAgentIdRef.current;
      const currentThreadId = selectedThreadIdRef.current;
      const currentPersonal = personalSettingsRef.current;

      if (event.type === "agent.upserted") {
        setAgents((prev) => {
          const exists = prev.some((a) => a.id === event.agent.id);
          return exists
            ? prev.map((a) => (a.id === event.agent.id ? event.agent : a))
            : [...prev, event.agent];
        });
        if (event.agent.id === currentAgentId && event.agent.status !== "running" && currentThreadId) {
          if (idleReconcileTimerRef.current) {
            clearTimeout(idleReconcileTimerRef.current);
          }
          const checkThreadId = currentThreadId;
          idleReconcileTimerRef.current = setTimeout(() => {
            idleReconcileTimerRef.current = null;
            if (unmountedRef.current || selectedThreadIdRef.current !== checkThreadId) return;
            const currentMessages = messagesRef?.current;
            if (currentMessages) {
              if (hasStaleStreamingMessage(currentMessages, checkThreadId)) {
                void reconcileThreadMessages(checkThreadId, { soft: true });
              }
              return;
            }
            setMessages((prev) => {
              if (hasStaleStreamingMessage(prev, checkThreadId)) {
                queueMicrotask(() => {
                  if (!unmountedRef.current && selectedThreadIdRef.current === checkThreadId) {
                    void reconcileThreadMessages(checkThreadId, { soft: true });
                  }
                });
              }
              return prev;
            });
          }, 150);
        }
        return;
      }

      if (event.type === "agent.deleted") {
        const remaining = agentsRef.current.filter((a) => a.id !== event.agentId);
        setAgents(remaining);
        if (currentAgentId === event.agentId) {
          const fallback = remaining[0] ?? null;
          setSelectedAgentId(fallback?.id ?? null);
          setSelectedThreadId(fallback?.activeThreadId ?? null);
          if (!fallback) {
            setThreads([]);
            setMessages([]);
            setQueueItems([]);
          }
        }
        return;
      }

      if (event.type === "channel.upserted") {
        setChannels((prev) => {
          const exists = prev.some((c) => c.id === event.channel.id);
          return exists
            ? prev.map((c) => (c.id === event.channel.id ? event.channel : c))
            : [...prev, event.channel];
        });
        return;
      }

      if (event.type === "channel.deleted") {
        setChannels((prev) => prev.filter((c) => c.id !== event.channelId));
        setSelectedChannelId((curr) => (curr === event.channelId ? null : curr));
        return;
      }

      if (event.type === "thread.upserted") {
        if (event.historyChanged && event.thread.id === currentThreadId) {
          historyEpoch.current++;
          pendingDeltasRef.current.clear();
          setMessages([]);
          setThreadCheckpoints?.({});
          setHasEarlierMessages(false);
          void reconcileThreadMessages(currentThreadId);
        }
        if (event.thread.agentId === currentAgentId) {
          setThreads((prev) => {
            const exists = prev.some((th) => th.id === event.thread.id);
            return exists
              ? prev.map((th) => (th.id === event.thread.id ? event.thread : th))
              : [event.thread, ...prev];
          });
        }
        return;
      }

      if (event.type === "queue.updated" && event.agentId === currentAgentId) {
        setQueueItems(event.items);
        return;
      }

      if (event.type === "message.created") {
        if (event.message.threadId === currentThreadId) {
          liveRevision.current++;
          flushPendingDeltas();
        }
        if (
          event.message.role === "assistant" &&
          (event.message.agentId !== currentAgentId || selectedChannelIdRef.current !== null)
        ) {
          setUnreadAgentIds((prev) => {
            if (prev.has(event.message.agentId)) return prev;
            const next = new Set(prev);
            next.add(event.message.agentId);
            return next;
          });
        }
        if (event.message.threadId === currentThreadId) {
          setMessages((prev) =>
            prev.some((m) => m.id === event.message.id) ? prev : [...prev, event.message],
          );
        }
        return;
      }

      if (event.type === "channel.message") {
        if (
          event.change !== "updated" &&
          event.message.senderType !== "user" &&
          event.message.channelId !== selectedChannelIdRef.current
        ) {
          setUnreadChannelIds((prev) => {
            if (prev.has(event.message.channelId)) return prev;
            const next = new Set(prev);
            next.add(event.message.channelId);
            return next;
          });
        }
        return;
      }

      if (event.type === "message.delta" && event.threadId === currentThreadId) {
        accumulateMessageDelta(pendingDeltasRef.current, event);
        if (deltaFlushTimerRef.current === null) {
          deltaFlushTimerRef.current = setTimeout(flushPendingDeltas, 40);
        }
        return;
      }

      if (event.type === "message.completed") {
        if (event.message.threadId === currentThreadId) {
          liveRevision.current++;
          flushPendingDeltas();
        }
        const replyId = event.replyToMessageId;
        const isLiveVoiceTurn = Boolean(replyId && liveVoiceUserMessageIdsRef.current.has(replyId));
        if (replyId) {
          liveVoiceUserMessageIdsRef.current.delete(replyId);
        }
        const isHudVoiceTurn = Boolean(event.voiceTurn) && !isLiveVoiceTurn;
        if (
          event.message.role === "assistant" &&
          event.message.status === "completed" &&
          !currentPersonal.serverMuted
        ) {
          playTaskCompletionSound(currentPersonal.taskSound);
          const shouldAutoSpeak =
            isLiveVoiceTurn ||
            (currentPersonal.readRepliesAloud &&
              !isHudVoiceTurn &&
              event.message.threadId === currentThreadId);
          if (shouldAutoSpeak && event.message.content.trim()) {
            void (async () => {
              const lang: "id" | "en" =
                currentPersonal.spokenLanguage === "id" ||
                (currentPersonal.spokenLanguage === "auto" && currentPersonal.language === "id")
                  ? "id"
                  : "en";
              const res = await speakWithSafeFallback(window.sapbot, event.message.content, {
                language: lang,
                speechSpeed: currentPersonal.speechSpeed,
              }).catch((err) => ({
                ok: false,
                engine: "error" as const,
                error: err instanceof Error ? err.message : "TTS failed",
              }));
              if (!res.ok && res.error && res.error !== "Speech cancelled.") {
                setBannerError(res.error);
              }
            })().finally(() => {
              if (isLiveVoiceTurn && personalSettingsRef.current.liveVoiceMode) {
                window.dispatchEvent(new CustomEvent("sapbot:live-voice-rearm"));
              }
            });
          } else if (isLiveVoiceTurn && personalSettingsRef.current.liveVoiceMode) {
            if (!event.message.content.trim()) {
              setBannerError(
                currentPersonal.language === "id"
                  ? "Mode Suara Langsung menerima balasan kosong; mikrofon kembali mendengarkan."
                  : "Live Voice received an empty reply; microphone re-armed.",
              );
            }
            window.dispatchEvent(new CustomEvent("sapbot:live-voice-rearm"));
          }
        } else if (isLiveVoiceTurn && personalSettingsRef.current.liveVoiceMode) {
          window.dispatchEvent(new CustomEvent("sapbot:live-voice-rearm"));
        }
        if (event.message.threadId === currentThreadId) {
          const currentMessages = messagesRef?.current;
          const staleBeforeUpdate = currentMessages
            ? hasStaleStreamingMessage(currentMessages, currentThreadId, event.message.id)
            : false;
          setMessages((prev) => {
            if (!currentMessages && hasStaleStreamingMessage(prev, currentThreadId, event.message.id)) {
              queueMicrotask(() => {
                if (!unmountedRef.current && selectedThreadIdRef.current === currentThreadId) {
                  void reconcileThreadMessages(currentThreadId, { soft: true });
                }
              });
            }
            const exists = prev.some((m) => m.id === event.message.id);
            return exists
              ? prev.map((m) => (m.id === event.message.id ? event.message : m))
              : [...prev, event.message];
          });
          if (staleBeforeUpdate) {
            void reconcileThreadMessages(currentThreadId, { soft: true });
          }
        }
        return;
      }

      if (event.type === "message.block" && event.threadId === currentThreadId) {
        flushPendingDeltas();
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.id !== event.messageId) return msg;
            const current = msg.blocks ?? [];
            const exists = current.some((b) => b.id === event.block.id);
            return {
              ...msg,
              blocks: exists
                ? current.map((b) => (b.id === event.block.id ? event.block : b))
                : [...current, event.block],
            };
          }),
        );
        return;
      }

      if (event.type === "interaction.requested") {
        setPendingInteractions((prev) => [
          ...prev.filter((i) => i.id !== event.interaction.id),
          event.interaction,
        ]);
        return;
      }

      if (event.type === "interaction.resolved") {
        setPendingInteractions((prev) => prev.filter((i) => i.id !== event.interactionId));
        return;
      }

      if (event.type === "permission.blocked") {
        setBlockedPermissionNotices?.((prev) => [
          event,
          ...prev
            .filter((item) => !(item.agentId === event.agentId && item.toolName === event.toolName))
            .slice(0, 9),
        ]);
        return;
      }

      if (event.type === "governance.draft.updated") {
        setGovernanceDrafts?.((prev) => [event.draft, ...prev.filter((item) => item.id !== event.draft.id)]);
        return;
      }

      if (event.type === "bridge.upserted") {
        setBridges((prev) => {
          const exists = prev.some((b) => b.id === event.bridge.id);
          return exists
            ? prev.map((b) => (b.id === event.bridge.id ? event.bridge : b))
            : [...prev, event.bridge];
        });
        return;
      }

      if (event.type === "usage.recorded") {
        if (usageRefreshTimerRef.current) {
          clearTimeout(usageRefreshTimerRef.current);
        }
        usageRefreshTimerRef.current = setTimeout(() => {
          usageRefreshTimerRef.current = null;
          if (unmountedRef.current) return;
          void window.sapbot
            .getUsageSummary(30)
            .then((summary) => {
              if (!unmountedRef.current) setUsageSummary(summary);
            })
            .catch(() => {});
        }, 500);
        return;
      }

      if (event.type === "mcp.updated") {
        setMcpServers((prev) => {
          const exists = prev.some((s) => s.id === event.server.id);
          return exists
            ? prev.map((s) => (s.id === event.server.id ? event.server : s))
            : [...prev, event.server];
        });
        return;
      }

      if (event.type === "workflow.run.updated") {
        setWorkflowRuns((prev) => {
          const exists = prev.some((r) => r.id === event.run.id);
          return exists ? prev.map((r) => (r.id === event.run.id ? event.run : r)) : [event.run, ...prev];
        });
        return;
      }

      if (event.type === "routine.updated") {
        if (event.routine) {
          const nextRoutine = event.routine;
          setRoutines((prev) => {
            const exists = prev.some((r) => r.id === nextRoutine.id);
            return exists
              ? prev.map((r) => (r.id === nextRoutine.id ? nextRoutine : r))
              : [...prev, nextRoutine];
          });
        } else {
          void window.sapbot
            .listRoutines(event.agentId)
            .then((agentRoutines) => {
              if (!unmountedRef.current) {
                setRoutines((prev) => [...prev.filter((r) => r.agentId !== event.agentId), ...agentRoutines]);
              }
            })
            .catch(() => {});
        }
        return;
      }

      if (event.type === "checkpoint.updated") {
        if (event.checkpoint.threadId === currentThreadId && setThreadCheckpoints) {
          setThreadCheckpoints((prev) => {
            const existing = prev[event.checkpoint.messageId];
            if (
              existing?.restoredAt &&
              existing.restoredSafetyCheckpointId === event.checkpoint.id &&
              !event.checkpoint.restoredAt
            ) {
              // Keep displaying the active restored checkpoint rather than its un-restored safety snapshot.
              return prev;
            }
            const preservedFiles =
              existing && existing.id === event.checkpoint.id && event.checkpoint.filesChanged.length === 0
                ? existing.filesChanged
                : event.checkpoint.filesChanged;
            return {
              ...prev,
              [event.checkpoint.messageId]: { ...event.checkpoint, filesChanged: preservedFiles },
            };
          });
        }
        return;
      }

      if (event.type === "turn.error" && event.agentId === currentAgentId) {
        flushPendingDeltas();
        // The completed message owns the recovery action and announcement.
        if (event.threadId !== currentThreadId)
          setBannerError(
            currentPersonal.language === "id"
              ? "Respons gagal di percakapan lain."
              : "A response failed in another thread.",
          );
        if (personalSettingsRef.current.liveVoiceMode && liveVoiceUserMessageIdsRef.current.size > 0) {
          liveVoiceUserMessageIdsRef.current.clear();
          window.dispatchEvent(new CustomEvent("sapbot:live-voice-rearm"));
        }
      }
    });
    return () => {
      flushPendingDeltas();
      unsubscribe();
    };
  }, [
    selectedAgentIdRef,
    selectedChannelIdRef,
    selectedThreadIdRef,
    agentsRef,
    personalSettingsRef,
    liveVoiceUserMessageIdsRef,
    unmountedRef,
    setAgents,
    setSelectedAgentId,
    setChannels,
    setSelectedChannelId,
    setThreads,
    setSelectedThreadId,
    setMessages,
    setThreadCheckpoints,
    setQueueItems,
    setPendingInteractions,
    setBlockedPermissionNotices,
    setGovernanceDrafts,
    setUnreadAgentIds,
    setUnreadChannelIds,
    setBridges,
    setUsageSummary,
    setMcpServers,
    setWorkflowRuns,
    setRoutines,
    setBannerError,
    reconcileThreadMessages,
  ]);
}
