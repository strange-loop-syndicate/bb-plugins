import { useCallback, useState } from "react";

export const COLLAPSED_STORAGE_KEY = "bb-plugin-split-file-tree:collapsed";

export interface PanelCollapseState {
  thread: boolean;
  project: boolean;
  home: boolean;
}

const DEFAULT_COLLAPSED: PanelCollapseState = {
  thread: false,
  project: false,
  home: false,
};

export function readCollapsedState(): PanelCollapseState {
  try {
    const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (!raw) return DEFAULT_COLLAPSED;
    const parsed = JSON.parse(raw) as Partial<PanelCollapseState>;
    return {
      thread: parsed.thread === true,
      project: parsed.project === true,
      home: parsed.home === true,
    };
  } catch {
    return DEFAULT_COLLAPSED;
  }
}

export function writeCollapsedState(state: PanelCollapseState): void {
  try {
    localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable in private mode.
  }
}

export function usePanelCollapse() {
  const [collapsed, setCollapsed] = useState<PanelCollapseState>(readCollapsedState);

  const toggle = useCallback((section: keyof PanelCollapseState) => {
    setCollapsed((prev) => {
      const next = { ...prev, [section]: !prev[section] };
      writeCollapsedState(next);
      return next;
    });
  }, []);

  const expand = useCallback((section: keyof PanelCollapseState) => {
    setCollapsed((prev) => {
      if (!prev[section]) return prev;
      const next = { ...prev, [section]: false };
      writeCollapsedState(next);
      return next;
    });
  }, []);

  return { collapsed, toggle, expand };
}
