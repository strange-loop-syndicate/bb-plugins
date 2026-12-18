import type { TreeEntry, Workspace } from "../contract";

export const DIR_CACHE_STORAGE_KEY = "bb-plugin-split-file-tree:dir-cache:v1";
const MAX_MEMORY_DIRS = 500;
const MAX_PERSISTED_DIRS = 150;
const MAX_PERSISTED_ENTRIES_PER_DIR = 500;
const PERSIST_DEBOUNCE_MS = 200;

export type CachedDirState = { status: "ready"; entries: TreeEntry[] };

interface PersistedEntry {
  scope: string;
  path: string;
  entries: TreeEntry[];
}

// Keys are `${scope}\0${relativePath}` in LRU order (oldest first, newest last).
const entriesByKey = new Map<string, TreeEntry[]>();
const pathsByScope = new Map<string, Set<string>>();
let hydrated = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function entryKey(scope: string, relativePath: string): string {
  return `${scope}\0${relativePath}`;
}

function splitEntryKey(key: string): [string, string] | null {
  const cut = key.lastIndexOf("\0");
  if (cut === -1) return null;
  return [key.slice(0, cut), key.slice(cut + 1)];
}

function isValidTreeEntry(value: unknown): value is TreeEntry {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<TreeEntry>;
  return (
    typeof candidate.name === "string" &&
    typeof candidate.relativePath === "string" &&
    (candidate.kind === "file" || candidate.kind === "directory" || candidate.kind === "symlink")
  );
}

function indexPath(scope: string, relativePath: string): void {
  let set = pathsByScope.get(scope);
  if (set === undefined) {
    set = new Set();
    pathsByScope.set(scope, set);
  }
  set.add(relativePath);
}

function unindexPath(scope: string, relativePath: string): void {
  const set = pathsByScope.get(scope);
  if (set === undefined) return;
  set.delete(relativePath);
  if (set.size === 0) pathsByScope.delete(scope);
}

function setInMemory(scope: string, relativePath: string, entries: TreeEntry[]): void {
  const key = entryKey(scope, relativePath);
  entriesByKey.delete(key);
  entriesByKey.set(key, entries);
  indexPath(scope, relativePath);
  while (entriesByKey.size > MAX_MEMORY_DIRS) {
    const oldest = entriesByKey.keys().next().value;
    if (oldest === undefined) break;
    entriesByKey.delete(oldest);
    const parts = splitEntryKey(oldest);
    if (parts !== null) unindexPath(parts[0], parts[1]);
  }
}

function ensureHydrated(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(DIR_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const record = item as Partial<PersistedEntry>;
      if (
        typeof record.scope !== "string" ||
        typeof record.path !== "string" ||
        !Array.isArray(record.entries) ||
        record.entries.length > MAX_PERSISTED_ENTRIES_PER_DIR ||
        !record.entries.every(isValidTreeEntry)
      ) {
        continue;
      }
      setInMemory(record.scope, record.path, record.entries);
    }
  } catch {
    // Corrupt or unavailable storage starts empty.
  }
}

function persistNow(): void {
  persistTimer = null;
  try {
    if (typeof localStorage === "undefined") return;
    const items: PersistedEntry[] = [];
    for (const [key, entries] of entriesByKey) {
      if (entries.length > MAX_PERSISTED_ENTRIES_PER_DIR) continue;
      const parts = splitEntryKey(key);
      if (parts === null) continue;
      items.push({ scope: parts[0], path: parts[1], entries });
    }
    const bounded = items.slice(-MAX_PERSISTED_DIRS);
    if (bounded.length === 0) {
      localStorage.removeItem(DIR_CACHE_STORAGE_KEY);
    } else {
      localStorage.setItem(DIR_CACHE_STORAGE_KEY, JSON.stringify(bounded));
    }
  } catch {
    // Storage quota exceeded or unavailable; keep the in-memory cache working.
  }
}

function schedulePersist(): void {
  if (typeof localStorage === "undefined" || persistTimer !== null) return;
  persistTimer = setTimeout(persistNow, PERSIST_DEBOUNCE_MS);
}

export function dirCacheScopeKey(
  workspace: Pick<Workspace, "hostId" | "rootPath">,
  showSkipped: boolean,
  allowMissingRoot: boolean,
): string {
  return `${workspace.hostId}\n${workspace.rootPath}\n${showSkipped ? "1" : "0"}\n${allowMissingRoot ? "1" : "0"}`;
}

export function readCachedDir(scope: string | null, relativePath: string): TreeEntry[] | undefined {
  if (scope === null) return undefined;
  ensureHydrated();
  const key = entryKey(scope, relativePath);
  const hit = entriesByKey.get(key);
  if (hit === undefined) return undefined;
  // Refresh LRU recency.
  entriesByKey.delete(key);
  entriesByKey.set(key, hit);
  return hit;
}

export function readCachedScopeDirs(scope: string | null): Record<string, CachedDirState> {
  if (scope === null) return {};
  ensureHydrated();
  const paths = pathsByScope.get(scope);
  if (paths === undefined || paths.size === 0) return {};
  const result: Record<string, CachedDirState> = {};
  for (const relativePath of paths) {
    const key = entryKey(scope, relativePath);
    const entries = entriesByKey.get(key);
    if (entries === undefined) continue;
    entriesByKey.delete(key);
    entriesByKey.set(key, entries);
    result[relativePath] = { status: "ready", entries };
  }
  return result;
}

export function writeCachedDir(scope: string, relativePath: string, entries: TreeEntry[]): void {
  ensureHydrated();
  setInMemory(scope, relativePath, entries);
  schedulePersist();
}

export function evictCachedDir(scope: string | null, relativePath: string): void {
  if (scope === null) return;
  ensureHydrated();
  const key = entryKey(scope, relativePath);
  if (entriesByKey.delete(key)) {
    unindexPath(scope, relativePath);
    schedulePersist();
  }
}

export function evictCachedSubtree(scope: string | null, parentPath: string): void {
  if (scope === null) return;
  ensureHydrated();
  const paths = pathsByScope.get(scope);
  if (paths === undefined) return;
  let removed = false;
  for (const relativePath of [...paths]) {
    if (
      parentPath === "" ||
      relativePath === parentPath ||
      relativePath.startsWith(`${parentPath}/`)
    ) {
      entriesByKey.delete(entryKey(scope, relativePath));
      unindexPath(scope, relativePath);
      removed = true;
    }
  }
  if (removed) schedulePersist();
}

export function flushDirCachePersistForTests(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistNow();
  }
}

export function clearDirCacheForTests(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  entriesByKey.clear();
  pathsByScope.clear();
  hydrated = false;
}
