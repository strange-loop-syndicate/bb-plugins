// Data hooks for the queue: one list read per surface, and one shared summary
// for the badge, the thread markers and the tab's visibility.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import type { QueueSummaryDto, rpcContract } from "../server/contract";
import { TODOS_CHANGED, type StatusScope, type Todo } from "../shared/model";

type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Run `refresh` when the realtime socket comes back. Signals sent while it
 * was down are not replayed, so the data may have changed unseen.
 */
function useRefreshOnReconnect(refresh: () => void): void {
  const connection = useRealtimeConnectionState();
  const wasConnected = useRef(false);
  useEffect(() => {
    if (connection !== "connected") return;
    if (wasConnected.current) refresh();
    wasConnected.current = true;
  }, [connection, refresh]);
}

export interface TodoListState {
  /** Null until the first read returns. */
  todos: Todo[] | null;
  truncated: boolean;
  error: string | null;
  /** Settles once the read is in, or was overtaken by a newer one. */
  refetch(): Promise<void>;
  rpc: Rpc;
}

interface ListResult {
  todos: Todo[];
  truncated: boolean;
}

// The last rows each view read, kept for this browser session. A view that
// mounts again (a tab switch, another thread, another filter) shows them at
// once while its fresh read runs, instead of a loading notice.
const listCache = new Map<string, ListResult>();

function listKey(threadId: string | undefined, status: StatusScope): string {
  return `${threadId ?? "*"}:${status}`;
}

/**
 * The cached rows for a view. A thread never read on its own is cut from the
 * list of every thread, when that list holds every row.
 */
function cachedList(threadId: string | undefined, status: StatusScope): ListResult | null {
  const own = listCache.get(listKey(threadId, status));
  if (own !== undefined) return own;
  if (threadId === undefined) return null;
  const all = listCache.get(listKey(undefined, status));
  if (all === undefined || all.truncated) return null;
  return { todos: all.todos.filter((todo) => todo.threadId === threadId), truncated: false };
}

/** The todos of one thread, or of every thread, kept current. */
export function useTodoList(input: {
  threadId?: string;
  status: StatusScope;
  /** False pauses reads, for a tab that is mounted but not showing. */
  enabled?: boolean;
}): TodoListState {
  const { threadId, status, enabled = true } = input;
  const rpc = useRpc<typeof rpcContract>();
  const [result, setResult] = useState<({ key: string } & ListResult) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);
  const key = listKey(threadId, status);

  const refetch = useCallback(() => {
    if (!enabled) return Promise.resolve();
    const request = ++latestRequest.current;
    return rpc
      .call("list", { ...(threadId === undefined ? {} : { threadId }), status })
      .then(
        (next) => {
          // A slower, older read must not overwrite a newer one.
          if (request !== latestRequest.current) return;
          listCache.set(key, next);
          setResult({ key, ...next });
          setError(null);
        },
        (cause: unknown) => {
          if (request !== latestRequest.current) return;
          setError(messageOf(cause));
        },
      );
  }, [rpc, threadId, status, enabled, key]);

  useEffect(() => {
    refetch();
  }, [refetch]);
  useRealtime(TODOS_CHANGED, refetch);
  useRefreshOnReconnect(refetch);

  // Rows of another status or thread are not this view's rows. Until this
  // view's own read returns, the cached rows stand in.
  // The cut is made once per view, so its rows keep one identity per render.
  const cached = useMemo(() => cachedList(threadId, status), [threadId, status]);
  const current = result !== null && result.key === key ? result : cached;
  return {
    todos: current?.todos ?? null,
    truncated: current?.truncated ?? false,
    error,
    refetch,
    rpc,
  };
}

// The summary is read by several small hooks at once (badge, row markers, tab
// visibility in each pane). They share one copy so a change costs one request.
let summary: QueueSummaryDto | null = null;
let inFlight = false;
let staleWhileInFlight = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function refreshSummary(rpc: Rpc): void {
  if (inFlight) {
    // A change arrived mid-read; the answer on its way may predate it.
    staleWhileInFlight = true;
    return;
  }
  inFlight = true;
  rpc
    .call("summary")
    .then(
      (next) => {
        summary = next;
        for (const listener of listeners) listener();
      },
      () => {
        // Keep the last good summary; the next change or reconnect retries.
      },
    )
    .finally(() => {
      inFlight = false;
      if (staleWhileInFlight) {
        staleWhileInFlight = false;
        refreshSummary(rpc);
      }
    });
}

/** Open counts for the whole queue and per thread; null until first loaded. */
export function useQueueSummary(): QueueSummaryDto | null {
  const rpc = useRpc<typeof rpcContract>();
  const refresh = useCallback(() => refreshSummary(rpc), [rpc]);
  useEffect(() => {
    if (summary === null) refresh();
  }, [refresh]);
  useRealtime(TODOS_CHANGED, refresh);
  useRefreshOnReconnect(refresh);
  return useSyncExternalStore(subscribe, () => summary);
}

/** Forget the shared summary and the cached lists between tests. */
export function resetQueueSummaryForTests(): void {
  listCache.clear();
  summary = null;
  inFlight = false;
  staleWhileInFlight = false;
  listeners.clear();
}
