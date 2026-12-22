// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  clampSplitRatio,
  DEFAULT_PANEL_RATIOS,
  DEFAULT_SPLIT_RATIO,
  getPanelRatios,
  getSplitRatio,
  MAX_SPLIT_RATIO,
  MIN_PANEL_RATIO,
  MIN_SPLIT_RATIO,
  normalizePanelRatios,
  PANEL_RATIOS_STORAGE_KEY,
  resetSplitRatioForTests,
  resizeAdjacentPanels,
  setPanelRatios,
  setSplitRatio,
  SPLIT_RATIO_STORAGE_KEY,
} from "../lib/split-ratio";

describe("split-ratio", () => {
  beforeEach(() => {
    localStorage.clear();
    resetSplitRatioForTests();
  });

  it("clamps ratios within allowed bounds", () => {
    expect(clampSplitRatio(5)).toBe(MIN_SPLIT_RATIO);
    expect(clampSplitRatio(95)).toBe(MAX_SPLIT_RATIO);
    expect(clampSplitRatio(52.4)).toBe(52);
    expect(clampSplitRatio(Number.NaN)).toBe(DEFAULT_SPLIT_RATIO);
  });

  it("persists and reloads the split ratio from localStorage", () => {
    expect(getSplitRatio()).toBe(DEFAULT_SPLIT_RATIO);
    setSplitRatio(62, { persist: true });
    expect(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe("62");
    resetSplitRatioForTests();
    expect(getSplitRatio()).toBe(62);
  });

  it("resizes adjacent 3-panel ratios without disturbing the third panel and persists them", () => {
    expect(getPanelRatios()).toEqual(DEFAULT_PANEL_RATIOS);

    const moved = resizeAdjacentPanels(DEFAULT_PANEL_RATIOS, "thread", "project", 10);
    expect(moved).toEqual({ thread: 40, project: 30, home: 30 });

    const clamped = resizeAdjacentPanels(DEFAULT_PANEL_RATIOS, "project", "home", 100);
    expect(clamped.home).toBe(MIN_PANEL_RATIO);
    expect(clamped.thread).toBe(DEFAULT_PANEL_RATIOS.thread);
    expect(clamped.thread + clamped.project + clamped.home).toBe(100);

    setPanelRatios(moved, { persist: true });
    expect(localStorage.getItem(PANEL_RATIOS_STORAGE_KEY)).toBe(JSON.stringify(moved));
    resetSplitRatioForTests();
    expect(getPanelRatios()).toEqual(moved);

    expect(normalizePanelRatios({ thread: -5, project: 50, home: 50 })).toEqual(
      DEFAULT_PANEL_RATIOS,
    );
  });
});
