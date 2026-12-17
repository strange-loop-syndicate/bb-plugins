import { useCallback, useEffect, useRef, useState } from "react";
import { useRealtime, useRealtimeConnectionState, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract, ThreadRoots } from "../contract";

const EMPTY_ROOTS: ThreadRoots = {
  threadRoot: null,
  projectRoot: null,
  threadLabel: null,
  projectLabel: null,
  threadError: null,
  projectError: null,
};

export function useThreadRoots(
  threadId: string | null,
  projectId: string | null,
  enabled: boolean,
) {
  const rpc = useRpc<typeof rpcContract>();
  const connectionState = useRealtimeConnectionState();
  const prevConnectionRef = useRef(connectionState);
  const [roots, setRoots] = useState<ThreadRoots>(EMPTY_ROOTS);
  const [loading, setLoading] = useState(false);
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
      setRoots(EMPTY_ROOTS);
      setLoading(false);
      return;
    }

    const seq = ++requestSeq.current;
    let cancelled = false;
    setLoading(true);
    void rpc
      .call("threadRoots", { threadId, projectId })
      .then((next) => {
        if (cancelled || seq !== requestSeq.current) return;
        setRoots(next);
      })
      .catch((cause) => {
        if (cancelled || seq !== requestSeq.current) return;
        const message = cause instanceof Error ? cause.message : String(cause);
        setRoots({
          ...EMPTY_ROOTS,
          threadError: message,
          projectError: message,
        });
      })
      .finally(() => {
        if (!cancelled && seq === requestSeq.current) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, projectId, revision, rpc, threadId]);

  return { roots, loading, refresh };
}
