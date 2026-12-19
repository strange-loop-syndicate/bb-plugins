import { useCallback, useEffect, useRef, useState } from "react";
import { useRpc, useSettings } from "@get-bb/plugin-sdk/app";
import type { rpcContract, SearchHit, Workspace } from "../contract";

const SEARCH_DEBOUNCE_MS = 140;
const SEARCH_LIMIT = 40;
const EMPTY_HITS: SearchHit[] = [];

export function useSplitSearch(args: {
  threadRoot: Workspace | null;
  projectRoot: Workspace | null;
  homeRoot: Workspace | null;
  enabled: boolean;
}) {
  const { threadRoot, projectRoot, homeRoot, enabled } = args;
  const rpc = useRpc<typeof rpcContract>();
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  const { values } = useSettings();
  const showSkipped = values?.showSkipped === true;

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>(EMPTY_HITS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const seqRef = useRef(0);

  const threadRootId = threadRoot?.rootId ?? null;
  const projectRootId = projectRoot?.rootId ?? null;
  const homeRootId = homeRoot?.rootId ?? null;
  const trimmed = query.trim();
  const isActive = trimmed.length > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [hits]);

  useEffect(() => {
    const seq = ++seqRef.current;
    if (
      !enabled ||
      !isActive ||
      (threadRootId === null && projectRootId === null && homeRootId === null)
    ) {
      setHits((prev) => (prev.length === 0 ? prev : EMPTY_HITS));
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      void rpcRef.current
        .call("searchFiles", {
          threadRootId,
          projectRootId,
          homeRootId,
          query: trimmed,
          showSkipped,
          limit: SEARCH_LIMIT,
        })
        .then((result) => {
          if (seq !== seqRef.current) return;
          setHits(result.hits);
        })
        .catch((cause) => {
          if (seq !== seqRef.current) return;
          setError(cause instanceof Error ? cause.message : String(cause));
          setHits(EMPTY_HITS);
        })
        .finally(() => {
          if (seq === seqRef.current) setLoading(false);
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [enabled, homeRootId, isActive, projectRootId, showSkipped, threadRootId, trimmed]);

  const clear = useCallback(() => {
    setQuery("");
    setHits(EMPTY_HITS);
    setError(null);
    setActiveIndex(0);
  }, []);

  const moveSelection = useCallback(
    (delta: number) => {
      setActiveIndex((prev) => {
        if (hits.length === 0) return 0;
        return (prev + delta + hits.length) % hits.length;
      });
    },
    [hits.length],
  );

  return {
    query,
    setQuery,
    isActive,
    hits,
    loading,
    error,
    activeIndex,
    setActiveIndex,
    moveSelection,
    clear,
  };
}
