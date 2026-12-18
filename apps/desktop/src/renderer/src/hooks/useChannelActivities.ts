import { useEffect, useState } from "react";
import { type ChannelLiveActivityEntry, reduceChannelActivityMap } from "../../../shared/channel-ux.js";

const STALE_ACTIVITY_TTL_MS = 10 * 60_000;

export function useChannelActivities(activeServerId: string) {
  const [activities, setActivities] = useState<Record<string, ChannelLiveActivityEntry>>({});

  useEffect(() => {
    setActivities({});
    const unsub = window.sapbot?.onStreamEvent((event) => {
      if (event.type === "channel.agent.status") {
        setActivities((current) => reduceChannelActivityMap(current, event.channelId, event));
      } else if (event.type === "channel.deleted") {
        setActivities((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([, entry]) => entry.channelId !== event.channelId),
          ),
        );
      }
    });
    const sweepTimer = window.setInterval(() => {
      const now = Date.now();
      setActivities((current) => {
        let changed = false;
        const next: Record<string, ChannelLiveActivityEntry> = {};
        for (const [key, entry] of Object.entries(current)) {
          const ts = entry.updatedAt ? Date.parse(entry.updatedAt) : NaN;
          if (Number.isFinite(ts) && now - ts > STALE_ACTIVITY_TTL_MS) {
            changed = true;
            continue;
          }
          next[key] = entry;
        }
        return changed ? next : current;
      });
    }, 30_000);
    return () => {
      unsub?.();
      window.clearInterval(sweepTimer);
    };
  }, [activeServerId]);

  return activities;
}
