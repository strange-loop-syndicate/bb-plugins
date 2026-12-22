import type { ThreadRoots, Workspace } from "../contract";

export const ROOTS_CACHE_STORAGE_KEY = "bb-plugin-split-file-tree:roots-cache:v1";
const MAX_CACHED_ROUTES = 200;
const MAX_CACHED_PROJECTS = 100;
const MAX_CACHED_HOMES = 50;
const PERSIST_DEBOUNCE_MS = 200;

export const EMPTY_ROOTS: ThreadRoots = {
  threadRoot: null,
  projectRoot: null,
  homeRoot: null,
  environmentPath: null,
  threadLabel: null,
  projectLabel: null,
  homeLabel: null,
  threadError: null,
  projectError: null,
  homeError: null,
};

interface CachedProjectRoot {
  projectRoot: Workspace;
  projectLabel: string | null;
}

interface CachedHomeRoot {
  homeRoot: Workspace;
  homeLabel: string | null;
}

const rootsByRoute = new Map<string, ThreadRoots>();
const projectById = new Map<string, CachedProjectRoot>();
const homeByHostId = new Map<string, CachedHomeRoot>();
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

function normalizeThreadRoots(value: unknown): ThreadRoots | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Partial<ThreadRoots>;
  const threadRoot = candidate.threadRoot ?? null;
  const projectRoot = candidate.projectRoot ?? null;
  const homeRoot = candidate.homeRoot ?? null;
  const environmentPath = candidate.environmentPath ?? null;
  const threadLabel = candidate.threadLabel ?? null;
  const projectLabel = candidate.projectLabel ?? null;
  const homeLabel = candidate.homeLabel ?? null;
  const threadError = candidate.threadError ?? null;
  const projectError = candidate.projectError ?? null;
  const homeError = candidate.homeError ?? null;
  if (
    (threadRoot !== null && !isValidWorkspace(threadRoot)) ||
    (projectRoot !== null && !isValidWorkspace(projectRoot)) ||
    (homeRoot !== null && !isValidWorkspace(homeRoot)) ||
    (environmentPath !== null && typeof environmentPath !== "string") ||
    (threadLabel !== null && typeof threadLabel !== "string") ||
    (projectLabel !== null && typeof projectLabel !== "string") ||
    (homeLabel !== null && typeof homeLabel !== "string") ||
    (threadError !== null && typeof threadError !== "string") ||
    (projectError !== null && typeof projectError !== "string") ||
    (homeError !== null && typeof homeError !== "string")
  ) {
    return null;
  }
  return {
    threadRoot,
    projectRoot,
    homeRoot,
    ...(candidate.environmentPath !== undefined ? { environmentPath } : {}),
    threadLabel,
    projectLabel,
    homeLabel,
    threadError,
    projectError,
    homeError,
  };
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
    const { routes, projects, homes } = parsed as {
      routes?: unknown;
      projects?: unknown;
      homes?: unknown;
    };
    if (Array.isArray(routes)) {
      for (const item of routes) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const [key, rawRoots] = item;
        const roots = normalizeThreadRoots(rawRoots);
        if (typeof key === "string" && roots !== null) {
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
    if (Array.isArray(homes)) {
      for (const item of homes) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const [hostId, value] = item;
        if (
          typeof hostId === "string" &&
          typeof value === "object" &&
          value !== null &&
          isValidWorkspace((value as Partial<CachedHomeRoot>).homeRoot) &&
          ((value as Partial<CachedHomeRoot>).homeLabel === null ||
            typeof (value as Partial<CachedHomeRoot>).homeLabel === "string")
        ) {
          const entry = value as CachedHomeRoot;
          setBounded(homeByHostId, hostId, entry, MAX_CACHED_HOMES);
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
      homes: [...homeByHostId.entries()].slice(-MAX_CACHED_HOMES),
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
 * Reuse a cached root as a read-safe host workspace for an unvisited thread
 * so file actions never target another thread's environmentId.
 */
function asHostFallback(
  workspace: Workspace,
  threadId: string | null,
  projectId: string | null,
): Workspace {
  return {
    ...workspace,
    kind: "host",
    threadId,
    projectId: workspace.projectId ?? projectId,
    environmentId: null,
  };
}

export function readCachedThreadRoots(
  threadId: string | null,
  projectId: string | null,
): { roots: ThreadRoots; exact: boolean } {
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
      const homeHit = homeByHostId.get(projectHit.projectRoot.hostId);
      if (homeHit !== undefined) {
        homeByHostId.delete(projectHit.projectRoot.hostId);
        homeByHostId.set(projectHit.projectRoot.hostId, homeHit);
      }
      return {
        roots: {
          ...EMPTY_ROOTS,
          projectRoot: asHostFallback(projectHit.projectRoot, threadId, projectId),
          projectLabel: projectHit.projectLabel,
          homeRoot:
            homeHit === undefined ? null : asHostFallback(homeHit.homeRoot, threadId, projectId),
          homeLabel: homeHit?.homeLabel ?? null,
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
  rawRoots: ThreadRoots,
): void {
  ensureHydrated();
  const roots = normalizeThreadRoots(rawRoots);
  if (roots === null) return;
  let changed = false;
  if (roots.threadError === null && roots.projectError === null && roots.homeError === null) {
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
  if (roots.homeError === null && roots.homeRoot !== null) {
    setBounded(
      homeByHostId,
      roots.homeRoot.hostId,
      { homeRoot: roots.homeRoot, homeLabel: roots.homeLabel },
      MAX_CACHED_HOMES,
    );
    changed = true;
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
    areWorkspacesEqual(a.homeRoot, b.homeRoot) &&
    (a.environmentPath ?? null) === (b.environmentPath ?? null) &&
    a.threadLabel === b.threadLabel &&
    a.projectLabel === b.projectLabel &&
    a.homeLabel === b.homeLabel &&
    a.threadError === b.threadError &&
    a.projectError === b.projectError &&
    a.homeError === b.homeError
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
  homeByHostId.clear();
  hydrated = false;
}
