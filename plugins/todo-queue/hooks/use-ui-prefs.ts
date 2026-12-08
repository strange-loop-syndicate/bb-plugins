// The switches for screens and menus. Every part of the app reads the same
// copy, so they cost one request. Until it answers, the copy this browser
// saw last applies, so a part the user turned off does not flash on.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "../server/contract";
import { UI_PREFS_CHANGED } from "../shared/model";
import { readUiPrefs, type StoredUiPrefs, type UiPrefs } from "../shared/ui-settings";

type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;

const CACHE_KEY = "todo-queue:ui-prefs";

function cached(): UiPrefs {
  try {
    const text = window.localStorage.getItem(CACHE_KEY);
    return readUiPrefs(text === null ? null : (JSON.parse(text) as StoredUiPrefs));
  } catch {
    return readUiPrefs(null);
  }
}

function remember(next: UiPrefs): void {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(next));
  } catch {
    // A full or blocked storage only costs the head start.
  }
}

let prefs: UiPrefs | null = null;
let loaded = false;
let inFlight = false;
let reading = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function current(): UiPrefs {
  prefs ??= cached();
  return prefs;
}

function publish(next: UiPrefs): void {
  prefs = next;
  remember(next);
  for (const listener of listeners) listener();
}

function refresh(rpc: Rpc): void {
  const read = ++reading;
  inFlight = true;
  rpc
    .call("uiPrefs")
    .then(
      (result) => {
        // A slower, older read must not overwrite a newer one.
        if (read !== reading) return;
        loaded = true;
        publish(readUiPrefs(result.prefs));
      },
      () => {
        // Keep the switches in use; the next change retries.
      },
    )
    .finally(() => {
      if (read === reading) inFlight = false;
    });
}

/** The switches, loaded once and kept current. */
export function useUiPrefs(): UiPrefs {
  const rpc = useRpc<typeof rpcContract>();
  const reload = useCallback(() => refresh(rpc), [rpc]);
  useEffect(() => {
    if (!loaded && !inFlight) reload();
  }, [reload]);
  useRealtime(UI_PREFS_CHANGED, reload);
  return useSyncExternalStore(subscribe, current);
}

/** Change some switches; every part of the app picks them up at once. */
export function useSaveUiPrefs(): (change: Partial<UiPrefs>) => Promise<void> {
  const rpc = useRpc<typeof rpcContract>();
  return useCallback(
    async (change: Partial<UiPrefs>) => {
      ++reading;
      const result = await rpc.call("setUiPrefs", { prefs: change });
      loaded = true;
      publish(readUiPrefs(result.prefs));
    },
    [rpc],
  );
}

/** Forget the shared switches between tests. */
export function resetUiPrefsForTests(): void {
  prefs = null;
  loaded = false;
  inFlight = false;
  reading = 0;
  listeners.clear();
}
