import { useCallback, useEffect, useState } from "react";

import { api, type PlayerProfile } from "../../lib/api";

export type SessionState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; player: PlayerProfile };

export function useSession() {
  const [session, setSession] = useState<SessionState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const player = await api.getSession();
        if (cancelled) return;
        setSession(player === null ? { status: "anonymous" } : { status: "authenticated", player });
      } catch {
        if (!cancelled) setSession({ status: "anonymous" });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const save = useCallback(async (displayName: string, avatarId: string) => {
    const player = await api.saveProfile(displayName, avatarId);
    setSession({ status: "authenticated", player });
    return player;
  }, []);

  return { session, save };
}
