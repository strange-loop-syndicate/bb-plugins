import type { ThreadRoots, Workspace } from "../contract";

export const ROOTS_CACHE_STORAGE_KEY = "bb-plugin-split-file-tree:roots-cache:v1";
const MAX_CACHED_ROUTES = 200;
const MAX_CACHED_PROJECTS = 100;
const PERSIST_DEBOUNCE_MS = 200;

export const EMPTY_ROOTS: ThreadRoots = {
  threadRoot: null,
  projectRoot: null,
  threadLabel: null,
  projectLabel: null,
  threadError: null,
  projectError: null,
};

interface CachedProjectRoot {
  projectRoot: Workspace;
  projectLabel: string | null;
}

const rootsByRoute = new Map<string, ThreadRoots>();
const projectById = new Map<string, CachedProjectRoot>();
let hydrated = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

export function rootsRouteKey(threadId: string | null, projectId: string | null): string {
  return `${threadId ?? ""}\0${projectId ?? ""}`;
}

function isValidWorkspace(value: unknown): value is Workspace {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<Workspace>;
  return (
    (candidate.kind === "thread-storage" ||
      candidate.kind === "workspace" ||
      candidate.kind === "host") &&
    (candidate.threadId === null || typeof candidate.threadId === "string") &&
    (candidate.environmentId === null || typeof candidate.environmentId === "string") &&
    (candidate.projectId === null || typeof candidate.projectId === "string") &&
    typeof candidate.hostId === "string" &&
    typeof candidate.rootPath === "string" &&
    typeof candidate.rootName === "string" &&
    typeof candidate.rootId === "string"
  );
}

function isValidThreadRoots(value: unknown): value is ThreadRoots {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<ThreadRoots>;
  return (
    (candidate.threadRoot === null || isValidWorkspace(candidate.threadRoot)) &&
    (candidate.projectRoot === null || isValidWorkspace(candidate.projectRoot)) &&
    (candidate.threadLabel === null || typeof candidate.threadLabel === "string") &&
    (candidate.projectLabel === null || typeof candidate.projectLabel === "string") &&
    (candidate.threadError === null || typeof candidate.threadError === "string") &&
    (candidate.projectError === null || typeof candidate.projectError === "string")
  );
}

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function ensureHydrated(): void {
  if (hydrated) return;
  hydrated = true;
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(ROOTS_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return;
    const { routes, projects } = parsed as { routes?: unknown; projects?: unknown };
    if (Array.isArray(routes)) {
      for (const item of routes) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const [key, roots] = item;
        if (typeof key === "string" && isValidThreadRoots(roots)) {
          setBounded(rootsByRoute, key, roots, MAX_CACHED_ROUTES);
        }
      }
    }
    if (Array.isArray(projects)) {
      for (const item of projects) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const [id, value] = item;
        if (
          typeof id === "string" &&
          typeof value === "object" &&
          value !== null &&
          isValidWorkspace((value as Partial<CachedProjectRoot>).projectRoot) &&
          ((value as Partial<CachedProjectRoot>).projectLabel === null ||
            typeof (value as Partial<CachedProjectRoot>).projectLabel === "string")
        ) {
          const entry = value as CachedProjectRoot;
          setBounded(projectById, id, entry, MAX_CACHED_PROJECTS);
        }
      }
    }
  } catch {
    // Corrupt or unavailable storage starts empty.
  }
}

function persistNow(): void {
  persistTimer = null;
  try {
    if (typeof localStorage === "undefined") return;
    const payload = {
      routes: [...rootsByRoute.entries()].slice(-MAX_CACHED_ROUTES),
      projects: [...projectById.entries()].slice(-MAX_CACHED_PROJECTS),
    };
    localStorage.setItem(ROOTS_CACHE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Storage quota exceeded or unavailable; keep the in-memory cache working.
  }
}

function schedulePersist(): void {
  if (typeof localStorage === "undefined" || persistTimer !== null) return;
  persistTimer = setTimeout(persistNow, PERSIST_DEBOUNCE_MS);
}

/**
 * Reuse a cached project root as a read-safe host workspace for an unvisited thread
 * in the same project so file actions never target another thread's environmentId.
 */
function asProjectFallback(workspace: Workspace, threadId: string | null): Workspace {
  return {
    ...workspace,
    kind: "host",
    threadId,
    environmentId: null,
  };
}

export function readCachedThreadRoots(
  threadId: string | null,
  projectId: string | null,
): { roots: ThreadRoots; exact: boolean } {
  if (threadId === null && projectId === null) {
    return { roots: EMPTY_ROOTS, exact: true };
  }
  ensureHydrated();
  const key = rootsRouteKey(threadId, projectId);
  const exactHit = rootsByRoute.get(key);
  if (exactHit !== undefined) {
    rootsByRoute.delete(key);
    rootsByRoute.set(key, exactHit);
    return { roots: exactHit, exact: true };
  }
  if (projectId !== null) {
    const projectHit = projectById.get(projectId);
    if (projectHit !== undefined) {
      projectById.delete(projectId);
      projectById.set(projectId, projectHit);
      return {
        roots: {
          ...EMPTY_ROOTS,
          projectRoot: asProjectFallback(projectHit.projectRoot, threadId),
          projectLabel: projectHit.projectLabel,
        },
        exact: false,
      };
    }
  }
  return { roots: EMPTY_ROOTS, exact: false };
}

export function writeCachedThreadRoots(
  threadId: string | null,
  projectId: string | null,
  roots: ThreadRoots,
): void {
  if (threadId === null && projectId === null) return;
  ensureHydrated();
  let changed = false;
  if (roots.threadError === null && roots.projectError === null) {
    setBounded(rootsByRoute, rootsRouteKey(threadId, projectId), roots, MAX_CACHED_ROUTES);
    changed = true;
  }
  if (roots.projectError === null && roots.projectRoot !== null) {
    const resolvedProjectId = roots.projectRoot.projectId ?? projectId;
    if (resolvedProjectId !== null) {
      setBounded(
        projectById,
        resolvedProjectId,
        { projectRoot: roots.projectRoot, projectLabel: roots.projectLabel },
        MAX_CACHED_PROJECTS,
      );
      changed = true;
    }
  }
  if (changed) schedulePersist();
}

export function areWorkspacesEqual(a: Workspace | null, b: Workspace | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return (
    a.kind === b.kind &&
    a.threadId === b.threadId &&
    a.environmentId === b.environmentId &&
    a.projectId === b.projectId &&
    a.hostId === b.hostId &&
    a.rootPath === b.rootPath &&
    a.rootName === b.rootName &&
    a.rootId === b.rootId
  );
}

export function areThreadRootsEqual(a: ThreadRoots, b: ThreadRoots): boolean {
  return (
    areWorkspacesEqual(a.threadRoot, b.threadRoot) &&
    areWorkspacesEqual(a.projectRoot, b.projectRoot) &&
    a.threadLabel === b.threadLabel &&
    a.projectLabel === b.projectLabel &&
    a.threadError === b.threadError &&
    a.projectError === b.projectError
  );
}

export function flushRootsCachePersistForTests(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistNow();
  }
}

export function clearRootsCacheForTests(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  rootsByRoute.clear();
  projectById.clear();
  hydrated = false;
}
