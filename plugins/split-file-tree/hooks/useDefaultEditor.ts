import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import { DEFAULT_EDITOR_CHANGED, type rpcContract } from "../contract";

type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;

const CACHE_KEY = "split-file-tree:default-editor";

function readCached(): string {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    return typeof raw === "string" ? raw.trim() : "";
  } catch {
    return "";
  }
}

function writeCached(value: string): void {
  try {
    if (value.length === 0) window.localStorage.removeItem(CACHE_KEY);
    else window.localStorage.setItem(CACHE_KEY, value);
  } catch {
    // Blocked or full localStorage only affects the optimistic initial read.
  }
}

let currentValue: string | null = null;
let loaded = false;
let inFlight = false;
let readSeq = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): string {
  currentValue ??= readCached();
  return currentValue;
}

function publish(next: string): void {
  const normalized = next.trim();
  if (currentValue === normalized) return;
  currentValue = normalized;
  writeCached(normalized);
  for (const listener of listeners) listener();
}

function refresh(rpc: Rpc): void {
  const seq = ++readSeq;
  inFlight = true;
  rpc
    .call("getDefaultEditor", {})
    .then(
      (result) => {
        if (seq !== readSeq) return;
        loaded = true;
        publish(result.defaultEditor);
      },
      () => undefined,
    )
    .finally(() => {
      if (seq === readSeq) inFlight = false;
    });
}

export function useDefaultEditor(): string {
  const rpc = useRpc<typeof rpcContract>();
  const reload = useCallback(() => refresh(rpc), [rpc]);

  useEffect(() => {
    if (!loaded && !inFlight) reload();
  }, [reload]);

  useRealtime(DEFAULT_EDITOR_CHANGED, (payload) => {
    if (
      typeof payload === "object" &&
      payload !== null &&
      "defaultEditor" in payload &&
      typeof (payload as { defaultEditor?: unknown }).defaultEditor === "string"
    ) {
      loaded = true;
      publish((payload as { defaultEditor: string }).defaultEditor);
      return;
    }
    reload();
  });

  return useSyncExternalStore(subscribe, snapshot, () => "");
}

export function useSetDefaultEditor(): (nextKey: string) => Promise<void> {
  const rpc = useRpc<typeof rpcContract>();
  return useCallback(
    async (nextKey: string) => {
      ++readSeq;
      const result = await rpc.call("setDefaultEditor", { defaultEditor: nextKey.trim() });
      loaded = true;
      publish(result.defaultEditor);
    },
    [rpc],
  );
}

export function resetDefaultEditorForTests(): void {
  currentValue = null;
  loaded = false;
  inFlight = false;
  readSeq = 0;
  listeners.clear();
}
