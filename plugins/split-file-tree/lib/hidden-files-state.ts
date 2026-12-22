import { useCallback, useSyncExternalStore } from "react";
import { useSettings } from "@get-bb/plugin-sdk/app";

export const SHOW_HIDDEN_STORAGE_KEY = "bb-plugin-split-file-tree:show-hidden";

let storedOverride: boolean | null | undefined;
const listeners = new Set<() => void>();

function readStoredOverride(): boolean | null {
  if (storedOverride !== undefined) return storedOverride;
  try {
    const raw = localStorage.getItem(SHOW_HIDDEN_STORAGE_KEY);
    if (raw === "1") {
      storedOverride = true;
      return true;
    }
    if (raw === "0") {
      storedOverride = false;
      return false;
    }
  } catch {
    // Storage unavailable in private mode.
  }
  storedOverride = null;
  return null;
}

export function setShowHiddenOverride(next: boolean): void {
  storedOverride = next;
  try {
    localStorage.setItem(SHOW_HIDDEN_STORAGE_KEY, next ? "1" : "0");
  } catch {
    // Storage unavailable in private mode.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetShowHiddenForTests(): void {
  storedOverride = undefined;
}

export function useShowHidden(): {
  showHidden: boolean;
  settingsLoading: boolean;
  toggleShowHidden: () => void;
} {
  const { values, isLoading: settingsLoading } = useSettings();
  const override = useSyncExternalStore(subscribe, readStoredOverride, () => null);
  const showHidden = override ?? (values?.showSkipped === true);

  const toggleShowHidden = useCallback(() => {
    setShowHiddenOverride(!showHidden);
  }, [showHidden]);

  return { showHidden, settingsLoading, toggleShowHidden };
}
