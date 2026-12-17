import { useCallback, useEffect, useRef, useState } from "react";
import { useRpc, useSettings } from "@get-bb/plugin-sdk/app";
import { readExpandedPaths, writeExpandedPaths } from "@/lib/expanded-store";
import { visibleDirectories } from "@/lib/visible-directories";
import type { rpcContract, TreeEntry, Workspace } from "../contract";
import { useLiveDirectories } from "./useLiveDirectories";

type LoadReason = "load" | "changed" | "refresh";

export type DirState =
  | { status: "loading" }
  | { status: "ready"; entries: TreeEntry[] }
  | { status: "error"; message: string; blocked?: boolean };

export function useWorkspaceTree(
  root: Workspace | null,
  options: { enabled: boolean; allowMissingRoot?: boolean; persistenceKey?: string | null },
) {
  const { enabled, allowMissingRoot = false, persistenceKey = null } = options;
  const rpc = useRpc<typeof rpcContract>();
  const { values, isLoading: settingsLoading } = useSettings();
  const showSkipped = values?.showSkipped === true;

  const [dirs, setDirs] = useState<Record<string, DirState>>({});
  const dirsRef = useRef(dirs);
  dirsRef.current = dirs;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() =>
    readExpandedPaths(persistenceKey),
  );
  const [selected, setSelected] = useState<string | null>(null);

  const rootRef = useRef(root);
  rootRef.current = root;
  const persistenceKeyRef = useRef(persistenceKey);
  persistenceKeyRef.current = persistenceKey;
  const rootKey = root === null ? "" : `${root.rootId}\n${root.hostId}\n${root.rootPath}`;
  const stateKey = `${rootKey}\n${showSkipped}\n${allowMissingRoot}`;
  const stateKeyRef = useRef(stateKey);
  const stateEpoch = useRef(0);
  if (stateKeyRef.current !== stateKey) stateEpoch.current += 1;
  stateKeyRef.current = stateKey;

  const inFlight = useRef(
    new Map<string, { epoch: number; reason: LoadReason; queued?: LoadReason; promise: Promise<void> }>(),
  );

  useEffect(() => {
    setExpanded(readExpandedPaths(persistenceKey));
    setSelected(null);
  }, [persistenceKey, rootKey]);

  useEffect(() => {
    dirsRef.current = {};
    setDirs({});
  }, [stateKey]);

  useEffect(
    () => () => {
      stateEpoch.current += 1;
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
          setDirs((prev) =>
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
            if (!isCurrent()) return;
            setDirs((prev) => ({ ...prev, [relativePath]: { status: "ready", entries } }));
          } catch (cause) {
            if (!isCurrent()) return;
            setDirs((prev) => ({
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
    [allowMissingRoot, rpc, showSkipped],
  );

  useEffect(() => {
    if (!enabled || settingsLoading || root === null) return;
    for (const pathItem of visibleDirectories(expanded)) {
      const current = dirsRef.current[pathItem];
      if (current?.status === "ready" || current?.status === "loading") continue;
      void loadDir(root, pathItem);
    }
  }, [enabled, expanded, loadDir, root, settingsLoading, stateKey]);

  const toggleDir = useCallback(
    (relativePath: string) => {
      const current = rootRef.current;
      if (!expanded.has(relativePath) && current !== null) {
        void loadDir(current, relativePath);
      }
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(relativePath)) next.delete(relativePath);
        else next.add(relativePath);
        writeExpandedPaths(persistenceKeyRef.current, next);
        return next;
      });
    },
    [expanded, loadDir],
  );

  useLiveDirectories(
    root?.rootId ?? "",
    visibleDirectories(expanded),
    enabled && !settingsLoading && root !== null,
    (blocked) => {
      setExpanded((prev) => {
        const next = new Set(
          [...prev].filter(
            (pathItem) =>
              !blocked.some(
                (parent) =>
                  parent === "" || pathItem === parent || pathItem.startsWith(`${parent}/`),
              ),
          ),
        );
        writeExpandedPaths(persistenceKeyRef.current, next);
        return next;
      });
      setDirs((prev) => {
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
    },
    (paths, reconcile) => {
      const current = rootRef.current;
      if (current === null) return;
      const visible = new Set(visibleDirectories(expanded));
      for (const pathItem of paths) {
        if (visible.has(pathItem)) {
          void loadDir(current, pathItem, reconcile ? "refresh" : "changed", true);
        }
      }
    },
  );

  const reload = useCallback(() => {
    const current = rootRef.current;
    if (current === null) return;
    if (!expanded.has("")) setExpanded(new Set([""]));
    for (const pathItem of visibleDirectories(expanded)) {
      void loadDir(current, pathItem, "refresh");
    }
  }, [expanded, loadDir]);

  return {
    settingsLoading,
    active: root,
    dirs,
    expanded,
    selected,
    setSelected,
    toggleDir,
    reload,
  };
}
