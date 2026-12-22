import { useEffect, useState } from "react";

export type PanelSectionId = "thread" | "project" | "home";
export type PanelRatios = Record<PanelSectionId, number>;

export const SPLIT_RATIO_STORAGE_KEY = "bb-plugin-split-file-tree:split-ratio";
export const DEFAULT_SPLIT_RATIO = 40;
export const MIN_SPLIT_RATIO = 15;
export const MAX_SPLIT_RATIO = 85;

export const PANEL_RATIOS_STORAGE_KEY = "bb-plugin-split-file-tree:panel-ratios";
export const DEFAULT_PANEL_RATIOS: PanelRatios = {
  thread: 30,
  project: 40,
  home: 30,
};
export const MIN_PANEL_RATIO = 12;

let currentRatio: number | null = null;
const ratioListeners = new Set<(ratio: number) => void>();

let currentPanelRatios: PanelRatios | null = null;
const panelRatioListeners = new Set<(ratios: PanelRatios) => void>();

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
  for (const listener of ratioListeners) listener(next);
}

export function normalizePanelRatios(input: Partial<PanelRatios> | null | undefined): PanelRatios {
  const rawThread = typeof input?.thread === "number" && Number.isFinite(input.thread) ? input.thread : Number.NaN;
  const rawProject = typeof input?.project === "number" && Number.isFinite(input.project) ? input.project : Number.NaN;
  const rawHome = typeof input?.home === "number" && Number.isFinite(input.home) ? input.home : Number.NaN;
  if (!Number.isFinite(rawThread) || !Number.isFinite(rawProject) || !Number.isFinite(rawHome)) {
    return { ...DEFAULT_PANEL_RATIOS };
  }
  if (rawThread <= 0 || rawProject <= 0 || rawHome <= 0) {
    return { ...DEFAULT_PANEL_RATIOS };
  }

  const total = rawThread + rawProject + rawHome;
  const scaled: [number, number, number] = [
    (rawThread / total) * 100,
    (rawProject / total) * 100,
    (rawHome / total) * 100,
  ];

  // Clamp each panel to at least MIN_PANEL_RATIO while keeping total at 100.
  const maxSingle = 100 - MIN_PANEL_RATIO * 2;
  const clamped = scaled.map((value) => Math.min(maxSingle, Math.max(MIN_PANEL_RATIO, value)));
  const clampedSum = clamped[0] + clamped[1] + clamped[2];
  const roundedThread = Math.round((clamped[0] / clampedSum) * 100);
  const roundedProject = Math.round((clamped[1] / clampedSum) * 100);
  const roundedHome = 100 - roundedThread - roundedProject;
  if (
    roundedThread < MIN_PANEL_RATIO ||
    roundedProject < MIN_PANEL_RATIO ||
    roundedHome < MIN_PANEL_RATIO
  ) {
    return { ...DEFAULT_PANEL_RATIOS };
  }
  return {
    thread: roundedThread,
    project: roundedProject,
    home: roundedHome,
  };
}

export function resizeAdjacentPanels(
  ratios: PanelRatios,
  upper: PanelSectionId,
  lower: PanelSectionId,
  delta: number,
): PanelRatios {
  if (upper === lower || !Number.isFinite(delta)) return ratios;
  const pairTotal = ratios[upper] + ratios[lower];
  const minBound = Math.min(MIN_PANEL_RATIO, Math.floor(pairTotal / 2));
  const maxUpper = pairTotal - minBound;
  const nextUpper = Math.round(Math.min(maxUpper, Math.max(minBound, ratios[upper] + delta)));
  const nextLower = pairTotal - nextUpper;
  return {
    ...ratios,
    [upper]: nextUpper,
    [lower]: nextLower,
  };
}

function readStoredPanelRatios(): PanelRatios {
  try {
    const raw = localStorage.getItem(PANEL_RATIOS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PANEL_RATIOS };
    const parsed = JSON.parse(raw) as Partial<PanelRatios>;
    return normalizePanelRatios(parsed);
  } catch {
    return { ...DEFAULT_PANEL_RATIOS };
  }
}

export function getPanelRatios(): PanelRatios {
  if (currentPanelRatios === null) currentPanelRatios = readStoredPanelRatios();
  return currentPanelRatios;
}

export function setPanelRatios(ratios: PanelRatios, { persist }: { persist: boolean }): void {
  const next = normalizePanelRatios(ratios);
  currentPanelRatios = next;
  if (persist) {
    try {
      localStorage.setItem(PANEL_RATIOS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable in private mode.
    }
  }
  for (const listener of panelRatioListeners) listener(next);
}

export function resetSplitRatioForTests(): void {
  currentRatio = null;
  currentPanelRatios = null;
}

export function useSplitRatio(): number {
  const [ratio, setRatio] = useState(getSplitRatio);
  useEffect(() => {
    setRatio(getSplitRatio());
    ratioListeners.add(setRatio);
    return () => {
      ratioListeners.delete(setRatio);
    };
  }, []);
  return ratio;
}

export function usePanelRatios(): PanelRatios {
  const [ratios, setRatios] = useState(getPanelRatios);
  useEffect(() => {
    setRatios(getPanelRatios());
    panelRatioListeners.add(setRatios);
    return () => {
      panelRatioListeners.delete(setRatios);
    };
  }, []);
  return ratios;
}
