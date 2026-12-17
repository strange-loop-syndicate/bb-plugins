import { useEffect, useRef, useState } from "react";
import { useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../contract";
import { directoryChangeSchema } from "../directory-change";

export function useLiveDirectories(
  rootId: string,
  paths: string[],
  enabled: boolean,
  onBlocked: (paths: string[]) => void,
  onChange: (relativePaths: string[], reconcile: boolean) => void,
) {
  const rpc = useRpc<typeof rpcContract>();
  const connection = useRealtimeConnectionState();
  const [visible, setVisible] = useState(() =>
    typeof document === "undefined" ? true : document.visibilityState !== "hidden",
  );
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  const blockedRef = useRef(onBlocked);
  blockedRef.current = onBlocked;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const currentWatch = useRef<{ id: string; sync: () => void } | null>(null);
  const pathsRef = useRef(paths);
  pathsRef.current = paths;
  const pathsKey = JSON.stringify(paths);

  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useRealtime("directoriesChanged", (payload) => {
    const change = directoryChangeSchema.safeParse(payload);
    if (
      !change.success ||
      change.data.watchId !== currentWatch.current?.id ||
      change.data.rootId !== rootId
    ) {
      return;
    }
    currentWatch.current.sync();
    onChangeRef.current(change.data.relativePaths, false);
  });

  useEffect(() => {
    if (!enabled || !visible || !rootId || connection !== "connected") return;
    const watchId = crypto.randomUUID();
    let stopped = false;
    let pending = false;
    let again = false;
    let refreshRequested = false;
    let watched = new Set<string>();

    const sync = async (refresh = false) => {
      if (stopped) return;
      refreshRequested ||= refresh;
      if (pending) {
        again = true;
        return;
      }
      pending = true;
      const relativePaths = pathsRef.current;
      const refreshAll = refreshRequested;
      refreshRequested = false;
      try {
        const result = await rpcRef.current.call("syncDirectoryWatch", {
          watchId,
          rootId,
          relativePaths,
        });
        if (!stopped) {
          if (again && JSON.stringify(relativePaths) !== JSON.stringify(pathsRef.current)) {
            refreshRequested ||= refreshAll || result.reset;
            return;
          }
          if (result.blocked.length) blockedRef.current(result.blocked);
          const accepted = relativePaths.filter((p) => !result.blocked.includes(p));
          const reconcile =
            refreshAll || result.reset ? accepted : accepted.filter((p) => !watched.has(p));
          watched = new Set(accepted);
          if (reconcile.length) onChangeRef.current(reconcile, true);
        }
      } catch {
        refreshRequested ||= refreshAll;
      } finally {
        pending = false;
        if (stopped) {
          void rpcRef.current
            .call("syncDirectoryWatch", { watchId, rootId, relativePaths: [] })
            .catch(() => undefined);
        } else if (again) {
          again = false;
          void sync();
        }
      }
    };

    currentWatch.current = {
      id: watchId,
      sync: () => {
        void sync();
      },
    };
    const renewal = setInterval(() => {
      void sync();
    }, 30_000);
    const focus = () => {
      void sync(true);
    };
    window.addEventListener("focus", focus);
    return () => {
      stopped = true;
      if (currentWatch.current?.id === watchId) currentWatch.current = null;
      clearInterval(renewal);
      window.removeEventListener("focus", focus);
      if (!pending) {
        void rpcRef.current
          .call("syncDirectoryWatch", { watchId, rootId, relativePaths: [] })
          .catch(() => undefined);
      }
    };
  }, [connection, enabled, rootId, visible]);

  useEffect(() => {
    currentWatch.current?.sync();
  }, [connection, enabled, pathsKey, rootId, visible]);
}
