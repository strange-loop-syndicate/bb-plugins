import { useEffect, useState } from "react";

export const SPLIT_RATIO_STORAGE_KEY = "bb-plugin-split-file-tree:split-ratio";
export const DEFAULT_SPLIT_RATIO = 40;
export const MIN_SPLIT_RATIO = 15;
export const MAX_SPLIT_RATIO = 85;

let currentRatio: number | null = null;
const listeners = new Set<(ratio: number) => void>();

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_SPLIT_RATIO;
  return Math.round(Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio)));
}

function readStoredRatio(): number {
  try {
    const raw = localStorage.getItem(SPLIT_RATIO_STORAGE_KEY);
    const parsed = raw === null ? Number.NaN : Number.parseFloat(raw);
    if (Number.isFinite(parsed)) return clampSplitRatio(parsed);
  } catch {
    // Storage unavailable in private mode.
  }
  return DEFAULT_SPLIT_RATIO;
}

export function getSplitRatio(): number {
  if (currentRatio === null) currentRatio = readStoredRatio();
  return clampSplitRatio(currentRatio);
}

export function setSplitRatio(ratio: number, { persist }: { persist: boolean }): void {
  const next = clampSplitRatio(ratio);
  currentRatio = next;
  if (persist) {
    try {
      localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(next));
    } catch {
      // Storage unavailable in private mode.
    }
  }
  for (const listener of listeners) listener(next);
}

export function resetSplitRatioForTests(): void {
  currentRatio = null;
}

export function useSplitRatio(): number {
  const [ratio, setRatio] = useState(getSplitRatio);
  useEffect(() => {
    setRatio(getSplitRatio());
    listeners.add(setRatio);
    return () => {
      listeners.delete(setRatio);
    };
  }, []);
  return ratio;
}
