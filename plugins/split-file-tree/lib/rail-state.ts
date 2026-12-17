export const RAIL_STORAGE_KEY = "bb-plugin-split-file-tree:rail-open";
export const RAIL_EVENT = "bb-plugin-split-file-tree:rail-open";
let currentOpen: boolean | null = null;

export function readStoredOpen(fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(RAIL_STORAGE_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // Storage unavailable in private mode.
  }
  return fallback;
}

export function writeStoredOpen(open: boolean): void {
  currentOpen = open;
  try {
    localStorage.setItem(RAIL_STORAGE_KEY, open ? "1" : "0");
  } catch {
    // Storage unavailable in private mode.
  }
  window.dispatchEvent(new CustomEvent(RAIL_EVENT, { detail: open }));
}

export function initializeRailOpen(fallback: boolean): boolean {
  const open = readStoredOpen(fallback);
  currentOpen = open;
  window.dispatchEvent(new CustomEvent(RAIL_EVENT, { detail: open }));
  return open;
}

export function toggleRailOpen(): void {
  writeStoredOpen(currentOpen === null ? true : !currentOpen);
}
