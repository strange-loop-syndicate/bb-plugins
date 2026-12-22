export const EXPANDED_STORAGE_KEY = "bb-plugin-split-file-tree:expanded-state";
const MAX_SCOPES = 200;
const MAX_PATHS_PER_SCOPE = 500;

type StoredMap = Record<string, string[]>;

function readStore(): StoredMap {
  try {
    const raw = localStorage.getItem(EXPANDED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const result: StoredMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeStore(store: StoredMap): void {
  try {
    localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Storage unavailable or full.
  }
}

export function expandedScopeKey(args: {
  threadId: string | null;
  sectionId: "thread" | "project" | "home";
  hostId: string;
  rootPath: string;
}): string {
  return `${args.threadId ?? "no-thread"}\0${args.sectionId}\0${args.hostId}\0${args.rootPath}`;
}

export function readExpandedPaths(scopeKey: string | null): Set<string> {
  if (!scopeKey) return new Set([""]);
  const store = readStore();
  const saved = store[scopeKey];
  if (!saved || saved.length === 0) return new Set([""]);
  const next = new Set<string>([""]);
  for (const path of saved) {
    if (next.size >= MAX_PATHS_PER_SCOPE) break;
    next.add(path);
  }
  return next;
}

export function writeExpandedPaths(scopeKey: string | null, paths: ReadonlySet<string>): void {
  if (!scopeKey) return;
  const store = readStore();
  // Delete and re-insert so Object.keys order stays LRU (oldest first).
  delete store[scopeKey];
  const serialized = [...paths].filter((p) => p !== "").slice(0, MAX_PATHS_PER_SCOPE);
  if (serialized.length > 0) {
    store[scopeKey] = serialized;
  }
  const keys = Object.keys(store);
  while (keys.length > MAX_SCOPES) {
    const oldest = keys.shift();
    if (oldest !== undefined) delete store[oldest];
  }
  writeStore(store);
}
