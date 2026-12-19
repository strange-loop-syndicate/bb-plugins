// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ThreadRoots, TreeEntry, Workspace } from "../contract";
import {
  clearDirCacheForTests,
  DIR_CACHE_STORAGE_KEY,
  dirCacheScopeKey,
  evictCachedDir,
  evictCachedSubtree,
  flushDirCachePersistForTests,
  readCachedDir,
  readCachedScopeDirs,
  writeCachedDir,
} from "../lib/dir-cache";
import {
  clearRootsCacheForTests,
  flushRootsCachePersistForTests,
  readCachedThreadRoots,
  ROOTS_CACHE_STORAGE_KEY,
  writeCachedThreadRoots,
} from "../lib/roots-cache";

const workspaceA: Workspace = {
  kind: "workspace",
  threadId: "thr_alpha",
  environmentId: "env_alpha",
  projectId: "proj_ops",
  hostId: "host_1",
  rootPath: "/srv/workspace",
  rootName: "workspace",
  rootId: "root_ws",
};

const threadRootA: Workspace = {
  kind: "thread-storage",
  threadId: "thr_alpha",
  environmentId: "env_alpha",
  projectId: "proj_ops",
  hostId: "host_1",
  rootPath: "/srv/thread-storage/thr_alpha",
  rootName: "thr_alpha",
  rootId: "root_thr_alpha",
};

const homeRootA: Workspace = {
  kind: "host",
  threadId: "thr_alpha",
  environmentId: null,
  projectId: "proj_ops",
  hostId: "host_1",
  rootPath: "/Users/claude",
  rootName: "claude",
  rootId: "root_home_1",
};

const rootsA: ThreadRoots = {
  threadRoot: threadRootA,
  projectRoot: workspaceA,
  homeRoot: homeRootA,
  threadLabel: "Alpha",
  projectLabel: "Ops",
  homeLabel: "claude",
  threadError: null,
  projectError: null,
  homeError: null,
};

describe("dir-cache", () => {
  beforeEach(() => {
    localStorage.clear();
    clearDirCacheForTests();
  });

  afterEach(() => {
    clearDirCacheForTests();
  });

  it("caches directory entries including empty directories and isolates showSkipped scopes", () => {
    const normalScope = dirCacheScopeKey(workspaceA, false, false);
    const skippedScope = dirCacheScopeKey(workspaceA, true, false);
    const files: TreeEntry[] = [{ name: "README.md", relativePath: "README.md", kind: "file" }];

    writeCachedDir(normalScope, "", files);
    writeCachedDir(normalScope, "empty", []);
    writeCachedDir(skippedScope, "", [
      { name: ".git", relativePath: ".git", kind: "directory" },
      ...files,
    ]);

    expect(readCachedDir(normalScope, "")).toEqual(files);
    expect(readCachedDir(normalScope, "empty")).toEqual([]);
    expect(readCachedDir(skippedScope, "")).toHaveLength(2);
    expect(readCachedScopeDirs(normalScope)).toEqual({
      "": { status: "ready", entries: files },
      empty: { status: "ready", entries: [] },
    });
  });

  it("evicts a single directory or an entire subtree", () => {
    const scope = dirCacheScopeKey(workspaceA, false, false);
    writeCachedDir(scope, "", [{ name: "src", relativePath: "src", kind: "directory" }]);
    writeCachedDir(scope, "src", [{ name: "a.ts", relativePath: "src/a.ts", kind: "file" }]);
    writeCachedDir(scope, "src/nested", [
      { name: "b.ts", relativePath: "src/nested/b.ts", kind: "file" },
    ]);
    writeCachedDir(scope, "docs", [{ name: "c.md", relativePath: "docs/c.md", kind: "file" }]);

    evictCachedSubtree(scope, "src");
    expect(readCachedDir(scope, "src")).toBeUndefined();
    expect(readCachedDir(scope, "src/nested")).toBeUndefined();
    expect(readCachedDir(scope, "")).toHaveLength(1);
    expect(readCachedDir(scope, "docs")).toHaveLength(1);

    evictCachedDir(scope, "docs");
    expect(readCachedDir(scope, "docs")).toBeUndefined();
  });

  it("persists bounded directories to localStorage and rehydrates cleanly", () => {
    const scope = dirCacheScopeKey(workspaceA, false, false);
    const entries: TreeEntry[] = [{ name: "index.ts", relativePath: "index.ts", kind: "file" }];
    writeCachedDir(scope, "", entries);
    flushDirCachePersistForTests();

    clearDirCacheForTests();
    expect(readCachedDir(scope, "")).toEqual(entries);
  });

  it("skips oversized directories when persisting to localStorage and ignores corrupt storage", () => {
    const scope = dirCacheScopeKey(workspaceA, false, false);
    const huge: TreeEntry[] = Array.from({ length: 600 }, (_, i) => ({
      name: `f${i}.ts`,
      relativePath: `big/f${i}.ts`,
      kind: "file",
    }));
    writeCachedDir(scope, "big", huge);
    expect(readCachedDir(scope, "big")).toHaveLength(600);
    flushDirCachePersistForTests();

    clearDirCacheForTests();
    expect(readCachedDir(scope, "big")).toBeUndefined();

    localStorage.setItem(DIR_CACHE_STORAGE_KEY, "{not-valid-json");
    clearDirCacheForTests();
    expect(readCachedDir(scope, "")).toBeUndefined();
  });
});

describe("roots-cache", () => {
  beforeEach(() => {
    localStorage.clear();
    clearRootsCacheForTests();
  });

  afterEach(() => {
    clearRootsCacheForTests();
  });

  it("returns exact cached roots for visited threads and a host-safe project fallback for unvisited threads in the same project", () => {
    writeCachedThreadRoots("thr_alpha", "proj_ops", rootsA);

    const exact = readCachedThreadRoots("thr_alpha", "proj_ops");
    expect(exact.exact).toBe(true);
    expect(exact.roots).toEqual(rootsA);

    const fallback = readCachedThreadRoots("thr_new", "proj_ops");
    expect(fallback.exact).toBe(false);
    expect(fallback.roots.threadRoot).toBeNull();
    expect(fallback.roots.projectLabel).toBe("Ops");
    expect(fallback.roots.projectRoot).toMatchObject({
      kind: "host",
      threadId: "thr_new",
      environmentId: null,
      projectId: "proj_ops",
      hostId: "host_1",
      rootPath: "/srv/workspace",
      rootId: "root_ws",
    });
    expect(fallback.roots.homeLabel).toBe("claude");
    expect(fallback.roots.homeRoot).toMatchObject({
      kind: "host",
      threadId: "thr_new",
      environmentId: null,
      hostId: "host_1",
      rootPath: "/Users/claude",
      rootId: "root_home_1",
    });
  });

  it("does not cache error results and recovers from corrupt localStorage", () => {
    writeCachedThreadRoots("thr_err", "proj_err", {
      ...rootsA,
      threadError: "Failed to load",
    });
    expect(readCachedThreadRoots("thr_err", "proj_err").exact).toBe(false);

    writeCachedThreadRoots("thr_alpha", "proj_ops", rootsA);
    flushRootsCachePersistForTests();
    clearRootsCacheForTests();
    expect(readCachedThreadRoots("thr_alpha", "proj_ops")).toEqual({
      exact: true,
      roots: rootsA,
    });

    localStorage.setItem(ROOTS_CACHE_STORAGE_KEY, "corrupt");
    clearRootsCacheForTests();
    expect(readCachedThreadRoots("thr_alpha", "proj_ops").exact).toBe(false);
  });
});
