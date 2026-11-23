import type { DesktopServerProfile } from "@sapbot/contracts";
import { useEffect, useRef, useState } from "react";
import type { RemoteConnectionState } from "../../../shared/desktop-api.js";
import type { AdminPinPromptRequest } from "../components/AdminPinUnlockModal.js";

export interface UseRemoteHostConnectionOptions {
  reloadForServerSwitch: () => Promise<void>;
}

export function useRemoteHostConnection({ reloadForServerSwitch }: UseRemoteHostConnectionOptions) {
  const [remoteState, setRemoteState] = useState<RemoteConnectionState | null>(null);
  const [remoteProfiles, setRemoteProfiles] = useState<DesktopServerProfile[]>([]);
  const prevServerIdRef = useRef<string | null>(null);
  const [adminPinPromptState, setAdminPinPromptState] = useState<{
    request: AdminPinPromptRequest;
    resolve: (result: { pin: string; saveToProfile?: boolean } | null) => void;
  } | null>(null);
  const adminPinPromptRef = useRef(adminPinPromptState);
  adminPinPromptRef.current = adminPinPromptState;

  useEffect(() => {
    const remote = window.sapbot?.remote;
    if (!remote?.setAdminPinPrompter) return;
    const unregister = remote.setAdminPinPrompter((context) => {
      return new Promise<{ pin: string; saveToProfile?: boolean } | null>((resolve) => {
        adminPinPromptRef.current?.resolve(null);
        setAdminPinPromptState({ request: context, resolve });
      });
    });
    return () => {
      unregister();
      adminPinPromptRef.current?.resolve(null);
      setAdminPinPromptState(null);
    };
  }, []);

  useEffect(() => {
    if (!window.sapbot?.remote) return;
    return window.sapbot.remote.onConnectionState((state) => {
      setRemoteState(state);
      void window.sapbot.remote
        ?.listProfiles()
        .then((res) => setRemoteProfiles(res.profiles))
        .catch(() => {});
    });
  }, []);

  useEffect(() => {
    const nextServerId = remoteState?.activeServerId;
    if (!nextServerId) return;
    if (prevServerIdRef.current === null) {
      prevServerIdRef.current = nextServerId;
      return;
    }
    if (prevServerIdRef.current !== nextServerId) {
      prevServerIdRef.current = nextServerId;
      void reloadForServerSwitch();
    }
  }, [remoteState?.activeServerId, reloadForServerSwitch]);

  const activeServerId = remoteState?.activeServerId ?? "local";

  return {
    remoteState,
    setRemoteState,
    remoteProfiles,
    setRemoteProfiles,
    prevServerIdRef,
    activeServerId,
    adminPinPromptState,
    setAdminPinPromptState,
  };
}
