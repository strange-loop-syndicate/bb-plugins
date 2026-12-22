import { useCallback, useEffect, useRef, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import {
  dirCacheScopeKey,
  evictCachedDir,
  evictCachedSubtree,
  readCachedScopeDirs,
  writeCachedDir,
} from "@/lib/dir-cache";
import { readExpandedPaths, writeExpandedPaths } from "@/lib/expanded-store";
import { useShowHidden } from "@/lib/hidden-files-state";
import { ancestorDirectoriesOf } from "@/lib/reveal-file";
import { visibleDirectories } from "@/lib/visible-directories";
import type { rpcContract, TreeEntry, Workspace } from "../contract";
import { useLiveDirectories } from "./useLiveDirectories";

type LoadReason = "load" | "changed" | "refresh";

export type DirState =
  | { status: "loading" }
  | { status: "ready"; entries: TreeEntry[] }
  | { status: "error"; message: string; blocked?: boolean };

function areEntriesEqual(a: readonly TreeEntry[], b: readonly TreeEntry[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].name !== b[i].name ||
      a[i].relativePath !== b[i].relativePath ||
      a[i].kind !== b[i].kind
    ) {
      return false;
    }
  }
  return true;
}

export function useWorkspaceTree(
  root: Workspace | null,
  options: { enabled: boolean; allowMissingRoot?: boolean; persistenceKey?: string | null },
) {
  const { enabled, allowMissingRoot = false, persistenceKey = null } = options;
  const rpc = useRpc<typeof rpcContract>();
  const { showHidden: showSkipped, settingsLoading } = useShowHidden();

  const rootKey = root === null ? "" : `${root.rootId}\n${root.hostId}\n${root.rootPath}`;
  const stateKey = `${rootKey}\n${showSkipped}\n${allowMissingRoot}`;
  const cacheScope =
    root === null ? null : dirCacheScopeKey(root, showSkipped, allowMissingRoot);
  const expandedScope = `${persistenceKey ?? ""}\n${rootKey}`;

  const [dirState, setDirState] = useState<{ scope: string; dirs: Record<string, DirState> }>(() => ({
    scope: stateKey,
    dirs: readCachedScopeDirs(cacheScope),
  }));
  const [expandedState, setExpandedState] = useState<{
    key: string;
    paths: ReadonlySet<string>;
  }>(() => ({
    key: expandedScope,
    paths: readExpandedPaths(persistenceKey),
  }));
  const [selectedState, setSelectedState] = useState<{ key: string; path: string | null }>({
    key: expandedScope,
    path: null,
  });

  // Derive synchronously when scope changes so cached trees render on frame 0 without stale flash.
  const dirs = dirState.scope === stateKey ? dirState.dirs : readCachedScopeDirs(cacheScope);
  const expanded =
    expandedState.key === expandedScope ? expandedState.paths : readExpandedPaths(persistenceKey);
  const selected = selectedState.key === expandedScope ? selectedState.path : null;

  const dirsRef = useRef(dirs);
  dirsRef.current = dirs;
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const rootRef = useRef(root);
  rootRef.current = root;
  const persistenceKeyRef = useRef(persistenceKey);
  persistenceKeyRef.current = persistenceKey;
  const expandedScopeRef = useRef(expandedScope);
  expandedScopeRef.current = expandedScope;
  const cacheScopeRef = useRef(cacheScope);
  cacheScopeRef.current = cacheScope;

  const stateKeyRef = useRef(stateKey);
  const stateEpoch = useRef(0);
  const revalidatedPaths = useRef(new Set<string>());
  if (stateKeyRef.current !== stateKey) {
    stateEpoch.current += 1;
    revalidatedPaths.current = new Set();
  }
  stateKeyRef.current = stateKey;

  const inFlight = useRef(
    new Map<string, { epoch: number; reason: LoadReason; queued?: LoadReason; promise: Promise<void> }>(),
  );

  useEffect(() => {
    setExpandedState((prev) =>
      prev.key === expandedScope
        ? prev
        : { key: expandedScope, paths: readExpandedPaths(persistenceKey) },
    );
    setSelectedState((prev) =>
      prev.key === expandedScope ? prev : { key: expandedScope, path: null },
    );
  }, [expandedScope, persistenceKey]);

  useEffect(() => {
    setDirState((prev) =>
      prev.scope === stateKey ? prev : { scope: stateKey, dirs: readCachedScopeDirs(cacheScope) },
    );
  }, [cacheScope, stateKey]);

  useEffect(
    () => () => {
      stateEpoch.current += 1;
    },
    [],
  );

  const setSelected = useCallback((path: string | null) => {
    setSelectedState({ key: expandedScopeRef.current, path });
  }, []);

  const updateDirsForScope = useCallback(
    (
      scope: string,
      dirScope: string,
      updater: (prev: Record<string, DirState>) => Record<string, DirState>,
    ) => {
      setDirState((prev) => {
        const base = prev.scope === scope ? prev.dirs : readCachedScopeDirs(dirScope);
        const next = updater(base);
        if (prev.scope === scope && next === prev.dirs) return prev;
        return { scope, dirs: next };
      });
    },
    [],
  );

  const loadDir = useCallback(
    (
      workspace: Workspace,
      relativePath: string,
      reason: LoadReason = "load",
      background = false,
    ): Promise<void> => {
      const scope = `${workspace.rootId}\n${workspace.hostId}\n${workspace.rootPath}\n${showSkipped}\n${allowMissingRoot}`;
      if (stateKeyRef.current !== scope) return Promise.resolve();
      const dirScope = dirCacheScopeKey(workspace, showSkipped, allowMissingRoot);
      const epoch = stateEpoch.current;
      const loadKey = `${scope}\n${relativePath}`;
      const pending = inFlight.current.get(loadKey);
      if (pending?.epoch === epoch) {
        if (reason === "changed") pending.queued ??= reason;
        if (reason === "refresh" && pending.reason !== "refresh") pending.queued = reason;
        return pending.promise;
      }
      const request: { epoch: number; reason: LoadReason; queued?: LoadReason; promise: Promise<void> } = {
        epoch,
        reason,
        promise: Promise.resolve(),
      };
      const isCurrent = () => stateKeyRef.current === scope && stateEpoch.current === epoch;
      inFlight.current.set(loadKey, request);
      request.promise = (async () => {
        let keepEntries = background;
        do {
          request.queued = undefined;
          updateDirsForScope(scope, dirScope, (prev) =>
            keepEntries && prev[relativePath]?.status === "ready"
              ? prev
              : { ...prev, [relativePath]: { status: "loading" } },
          );
          keepEntries = true;
          try {
            const { entries } = await rpc.call("listDir", {
              rootId: workspace.rootId,
              relativePath,
              showSkipped,
              ...(allowMissingRoot ? { allowMissingRoot: true } : {}),
              fresh: request.reason === "refresh",
            });
            writeCachedDir(dirScope, relativePath, entries);
            if (!isCurrent()) return;
            updateDirsForScope(scope, dirScope, (prev) => {
              const existing = prev[relativePath];
              if (existing?.status === "ready" && areEntriesEqual(existing.entries, entries)) {
                return prev;
              }
              return { ...prev, [relativePath]: { status: "ready", entries } };
            });
          } catch (cause) {
            evictCachedDir(dirScope, relativePath);
            if (!isCurrent()) return;
            updateDirsForScope(scope, dirScope, (prev) => ({
              ...prev,
              [relativePath]: {
                status: "error",
                message: cause instanceof Error ? cause.message : String(cause),
              },
            }));
          }
          if (request.queued) request.reason = request.queued;
        } while (request.queued && isCurrent());
      })().finally(() => {
        if (inFlight.current.get(loadKey) === request) inFlight.current.delete(loadKey);
      });
      return request.promise;
    },
    [allowMissingRoot, rpc, showSkipped, updateDirsForScope],
  );

  useEffect(() => {
    if (!enabled || settingsLoading || root === null) return;
    for (const pathItem of visibleDirectories(expanded)) {
      const current = dirsRef.current[pathItem];
      if (current?.status === "loading" || current?.status === "error") continue;
      if (current?.status === "ready") {
        if (revalidatedPaths.current.has(pathItem)) continue;
        revalidatedPaths.current.add(pathItem);
        void loadDir(root, pathItem, "load", true);
        continue;
      }
      revalidatedPaths.current.add(pathItem);
      void loadDir(root, pathItem, "load", false);
    }
  }, [enabled, expanded, loadDir, root, settingsLoading, stateKey]);

  const toggleDir = useCallback(
    (relativePath: string) => {
      const current = rootRef.current;
      const scopeKey = expandedScopeRef.current;
      const wasExpanded = expandedRef.current.has(relativePath);
      if (!wasExpanded && current !== null) {
        const cached = dirsRef.current[relativePath];
        revalidatedPaths.current.add(relativePath);
        void loadDir(current, relativePath, "load", cached?.status === "ready");
      }
      setExpandedState((prev) => {
        const base =
          prev.key === scopeKey ? prev.paths : readExpandedPaths(persistenceKeyRef.current);
        const next = new Set(base);
        if (next.has(relativePath)) next.delete(relativePath);
        else next.add(relativePath);
        writeExpandedPaths(persistenceKeyRef.current, next);
        return { key: scopeKey, paths: next };
      });
    },
    [loadDir],
  );

  useLiveDirectories(
    root?.rootId ?? "",
    visibleDirectories(expanded),
    enabled && !settingsLoading && root !== null,
    (blocked) => {
      const scopeKey = expandedScopeRef.current;
      const currentDirScope = cacheScopeRef.current;
      const currentStateKey = stateKeyRef.current;
      for (const pathItem of blocked) {
        evictCachedSubtree(currentDirScope, pathItem);
      }
      setExpandedState((prev) => {
        const base =
          prev.key === scopeKey ? prev.paths : readExpandedPaths(persistenceKeyRef.current);
        const next = new Set(
          [...base].filter(
            (pathItem) =>
              !blocked.some(
                (parent) =>
                  parent === "" || pathItem === parent || pathItem.startsWith(`${parent}/`),
              ),
          ),
        );
        writeExpandedPaths(persistenceKeyRef.current, next);
        return { key: scopeKey, paths: next };
      });
      if (currentDirScope !== null) {
        updateDirsForScope(currentStateKey, currentDirScope, (prev) => {
          const next = { ...prev };
          for (const pathItem of blocked) {
            next[pathItem] = {
              status: "error",
              blocked: true,
              message: "Folder unavailable.",
            };
          }
          return next;
        });
      }
    },
    (paths, reconcile) => {
      const current = rootRef.current;
      if (current === null) return;
      const visible = new Set(visibleDirectories(expandedRef.current));
      for (const pathItem of paths) {
        if (visible.has(pathItem)) {
          revalidatedPaths.current.add(pathItem);
          void loadDir(current, pathItem, reconcile ? "refresh" : "changed", true);
        }
      }
    },
  );

  const reload = useCallback(() => {
    const current = rootRef.current;
    if (current === null) return;
    const scopeKey = expandedScopeRef.current;
    const currentExpanded = expandedRef.current;
    const targetExpanded = currentExpanded.has("") ? currentExpanded : new Set([""]);
    if (!currentExpanded.has("")) {
      setExpandedState({ key: scopeKey, paths: targetExpanded });
    }
    for (const pathItem of visibleDirectories(targetExpanded)) {
      revalidatedPaths.current.add(pathItem);
      const isReady = dirsRef.current[pathItem]?.status === "ready";
      void loadDir(current, pathItem, "refresh", isReady);
    }
  }, [loadDir]);

  const revealPath = useCallback(
    (relativePath: string, revealOptions?: { expandSelf?: boolean }) => {
      const scopeKey = expandedScopeRef.current;
      const ancestors = ancestorDirectoriesOf(relativePath, revealOptions?.expandSelf === true);
      setExpandedState((prev) => {
        const base =
          prev.key === scopeKey ? prev.paths : readExpandedPaths(persistenceKeyRef.current);
        let changed = prev.key !== scopeKey;
        const next = new Set(base);
        for (const dir of ancestors) {
          if (!next.has(dir)) {
            next.add(dir);
            changed = true;
          }
        }
        if (!changed) return prev;
        writeExpandedPaths(persistenceKeyRef.current, next);
        return { key: scopeKey, paths: next };
      });
      setSelectedState({ key: scopeKey, path: relativePath });
    },
    [],
  );

  return {
    settingsLoading,
    active: root,
    dirs,
    expanded,
    selected,
    setSelected,
    toggleDir,
    revealPath,
    reload,
  };
}
