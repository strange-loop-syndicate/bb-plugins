// The user's keys for the list shortcuts. Every list and card reads the same
// copy, so a change costs one request; defaults apply until it arrives.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../server/contract";
import { KEYMAP_CHANGED } from "../shared/model";
import { defaultKeymap, readKeymap, storeKeymap, type Keymap } from "../shared/keymap";

type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;

let keymap: Keymap = defaultKeymap();
let loaded = false;
let inFlight = false;
let reading = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(next: Keymap): void {
  keymap = next;
  for (const listener of listeners) listener();
}

function refreshKeymap(rpc: Rpc): void {
  const read = ++reading;
  inFlight = true;
  rpc
    .call("keymap")
    .then(
      (result) => {
        // A slower, older read must not overwrite a newer one.
        if (read !== reading) return;
        loaded = true;
        publish(readKeymap(result.keymap));
      },
      () => {
        // Keep the keys in use; the next change retries.
      },
    )
    .finally(() => {
      if (read === reading) inFlight = false;
    });
}

/**
 * The keys the lists answer to, loaded once and kept current. A list or the
 * settings section calls this; the cards inside a list read the same copy
 * with `useKeymapValue`.
 */
export function useKeymap(): Keymap {
  const rpc = useRpc<typeof rpcContract>();
  const refresh = useCallback(() => refreshKeymap(rpc), [rpc]);
  useEffect(() => {
    if (!loaded && !inFlight) refresh();
  }, [refresh]);
  useRealtime(KEYMAP_CHANGED, refresh);
  return useKeymapValue();
}

/** The keys in use now, without reading them from the server. */
export function useKeymapValue(): Keymap {
  return useSyncExternalStore(subscribe, () => keymap);
}

/** Save a new set of keys; every list picks them up at once. */
export function useSaveKeymap(): (next: Keymap) => Promise<void> {
  const rpc = useRpc<typeof rpcContract>();
  return useCallback(
    async (next: Keymap) => {
      ++reading;
      const result = await rpc.call("setKeymap", { keymap: storeKeymap(next) });
      loaded = true;
      publish(readKeymap(result.keymap));
    },
    [rpc],
  );
}

/** Forget the shared keys between tests. */
export function resetKeymapForTests(): void {
  keymap = defaultKeymap();
  loaded = false;
  inFlight = false;
  reading = 0;
  listeners.clear();
}
