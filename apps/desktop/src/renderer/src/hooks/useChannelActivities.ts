import { useEffect, useState } from "react";
import { type ChannelLiveActivityEntry, reduceChannelActivityMap } from "../../../shared/channel-ux.js";

export function useChannelActivities(activeServerId: string) {
  const [activities, setActivities] = useState<Record<string, ChannelLiveActivityEntry>>({});

  useEffect(() => {
    setActivities({});
    return window.sapbot?.onStreamEvent((event) => {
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
  }, [activeServerId]);

  return activities;
}
