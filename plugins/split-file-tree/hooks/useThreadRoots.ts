import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import {
  areThreadRootsEqual,
  EMPTY_ROOTS,
  readCachedThreadRoots,
  rootsRouteKey,
  writeCachedThreadRoots,
} from "@/lib/roots-cache";
import type { rpcContract, ThreadRoots } from "../contract";

export function useThreadRoots(
  threadId: string | null,
  projectId: string | null,
  enabled: boolean,
) {
  const rpc = useRpc<typeof rpcContract>();
  const connectionState = useRealtimeConnectionState();
  const prevConnectionRef = useRef(connectionState);
  const routeKey = rootsRouteKey(threadId, projectId);
  const [state, setState] = useState<{
    routeKey: string;
    roots: ThreadRoots;
    loading: boolean;
  }>(() => {
    const cached = readCachedThreadRoots(threadId, projectId);
    return {
      routeKey,
      roots: cached.roots,
      loading: enabled && !cached.exact && (threadId !== null || projectId !== null),
    };
  });
  const [revision, setRevision] = useState(0);
  const requestSeq = useRef(0);

  const refresh = useCallback(() => {
    setRevision((n) => n + 1);
  }, []);

  useEffect(() => {
    const prev = prevConnectionRef.current;
    prevConnectionRef.current = connectionState;
    if (enabled && prev !== "connected" && connectionState === "connected") {
      setRevision((n) => n + 1);
    }
  }, [connectionState, enabled]);

  useRealtime("threadRootsChanged", (payload) => {
    if (!enabled) return;
    const eventThreadId =
      typeof payload === "object" && payload !== null && "threadId" in payload
        ? (payload as { threadId?: unknown }).threadId
        : null;
    if (eventThreadId === null || eventThreadId === threadId) {
      setRevision((n) => n + 1);
    }
  });

  useEffect(() => {
    if (!enabled) return;
    if (threadId === null && projectId === null) {
      setState((prev) =>
        prev.routeKey === routeKey &&
        areThreadRootsEqual(prev.roots, EMPTY_ROOTS) &&
        !prev.loading
          ? prev
          : { routeKey, roots: EMPTY_ROOTS, loading: false },
      );
      return;
    }

    const cached = readCachedThreadRoots(threadId, projectId);
    const seq = ++requestSeq.current;
    let cancelled = false;
    setState((prev) =>
      prev.routeKey === routeKey &&
      areThreadRootsEqual(prev.roots, cached.roots) &&
      prev.loading === !cached.exact
        ? prev
        : { routeKey, roots: cached.roots, loading: !cached.exact },
    );

    void rpc
      .call("threadRoots", { threadId, projectId })
      .then((next) => {
        writeCachedThreadRoots(threadId, projectId, next);
        if (cancelled || seq !== requestSeq.current) return;
        setState((prev) =>
          prev.routeKey === routeKey &&
          areThreadRootsEqual(prev.roots, next) &&
          !prev.loading
            ? prev
            : { routeKey, roots: next, loading: false },
        );
      })
      .catch((cause) => {
        if (cancelled || seq !== requestSeq.current) return;
        const message = cause instanceof Error ? cause.message : String(cause);
        setState((prev) => {
          if (cached.exact) {
            return prev.loading ? { ...prev, loading: false } : prev;
          }
          return {
            routeKey,
            roots: {
              ...EMPTY_ROOTS,
              threadError: message,
              projectError: message,
            },
            loading: false,
          };
        });
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, projectId, revision, routeKey, rpc, threadId]);

  const cachedForRender =
    state.routeKey === routeKey ? null : readCachedThreadRoots(threadId, projectId);
  const roots = cachedForRender !== null ? cachedForRender.roots : state.roots;
  const loading =
    cachedForRender !== null
      ? enabled && !cachedForRender.exact && (threadId !== null || projectId !== null)
      : state.loading;

  return { roots, loading, refresh };
}
