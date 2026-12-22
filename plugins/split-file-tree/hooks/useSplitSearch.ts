import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import { useShowHidden } from "@/lib/hidden-files-state";
import type { rpcContract, SearchHit, Workspace } from "../contract";

const SEARCH_DEBOUNCE_MS = 140;
const SEARCH_LIMIT_PER_SECTION = 25;
const EMPTY_HITS: SearchHit[] = [];

export type SearchScopeFilter = "all" | "thread" | "project" | "home";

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
  const { showHidden: showSkipped } = useShowHidden();

  const [query, setQueryState] = useState("");
  const [scope, setScope] = useState<SearchScopeFilter>("all");
  const [suspended, setSuspended] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>(EMPTY_HITS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const seqRef = useRef(0);

  const threadRootId = threadRoot?.rootId ?? null;
  const projectRootId = projectRoot?.rootId ?? null;
  const homeRootId = homeRoot?.rootId ?? null;
  const trimmed = query.trim();
  const hasQuery = trimmed.length > 0;
  const isActive = hasQuery && !suspended;
  const isSuspended = hasQuery && suspended;

  const setQuery = useCallback((next: string) => {
    setQueryState(next);
    setSuspended(false);
  }, []);

  const suspend = useCallback(() => {
    setSuspended(true);
  }, []);

  const resume = useCallback(() => {
    setSuspended(false);
  }, []);

  const visibleHits = useMemo(
    () => (scope === "all" ? hits : hits.filter((hit) => hit.section === scope)),
    [hits, scope],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [visibleHits]);

  useEffect(() => {
    const seq = ++seqRef.current;
    if (
      !enabled ||
      !hasQuery ||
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
          limit: SEARCH_LIMIT_PER_SECTION,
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
  }, [enabled, hasQuery, homeRootId, projectRootId, showSkipped, threadRootId, trimmed]);

  const clear = useCallback(() => {
    setQueryState("");
    setScope("all");
    setSuspended(false);
    setHits(EMPTY_HITS);
    setError(null);
    setActiveIndex(0);
  }, []);

  const moveSelection = useCallback(
    (delta: number) => {
      setActiveIndex((prev) => {
        if (visibleHits.length === 0) return 0;
        return (prev + delta + visibleHits.length) % visibleHits.length;
      });
    },
    [visibleHits.length],
  );

  return {
    query,
    setQuery,
    scope,
    setScope,
    hasQuery,
    isActive,
    isSuspended,
    suspend,
    resume,
    hits,
    visibleHits,
    loading,
    error,
    activeIndex,
    setActiveIndex,
    moveSelection,
    clear,
  };
}
