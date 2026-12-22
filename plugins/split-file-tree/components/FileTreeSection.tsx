import { useEffect, useRef } from "react";
import { useBbContext, useSdk } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { FileContextMenu } from "@/components/FileContextMenu";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { Icon } from "@/components/ui/icon";
import { useDefaultEditor } from "@/hooks/useDefaultEditor";
import { useWorkspaceTree } from "@/hooks/useWorkspaceTree";
import {
  resolveDefaultEditor,
  type EditorPluginOpener,
} from "@/lib/editor-plugins";
import { expandedScopeKey } from "@/lib/expanded-store";
import {
  openInBuiltInPreview,
  openInEditorPlugin,
  previewFailureMessage,
} from "@/lib/open-file";
import { ancestorDirectoriesOf } from "@/lib/reveal-file";
import { getSurfaceHandle } from "@/lib/surface-bridge";
import { cn } from "@/lib/utils";
import { visibleDirectories } from "@/lib/visible-directories";
import type { TreeEntry, Workspace } from "../contract";

export interface SectionRevealRequest {
  id: number;
  sectionId: "thread" | "project" | "home";
  rootId: string | null;
  relativePath: string;
  isDir?: boolean;
}

function centerRowInContainer(container: HTMLElement, row: HTMLElement): void {
  const containerRect = container.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  if (container.clientHeight > 0 && rowRect.height > 0) {
    const targetTop =
      container.scrollTop +
      (rowRect.top - containerRect.top) -
      (container.clientHeight - rowRect.height) / 2;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    container.scrollTop = Math.min(maxScrollTop, Math.max(0, targetTop));
    return;
  }
  if (typeof row.scrollIntoView === "function") {
    row.scrollIntoView({ block: "center", inline: "nearest" });
  }
}

type TreeModel = ReturnType<typeof useWorkspaceTree>;

function TreeRow({
  entry,
  depth,
  workspace,
  tree,
  editorOpeners,
  editorsLoading,
  defaultEditorKey,
  onContextMenuOpen,
}: {
  entry: TreeEntry;
  depth: number;
  workspace: Workspace;
  tree: TreeModel;
  editorOpeners: readonly EditorPluginOpener[];
  editorsLoading: boolean;
  defaultEditorKey: string;
  onContextMenuOpen: () => void;
}) {
  const { threadId } = useBbContext();
  const sdk = useSdk();
  const isDir = entry.kind === "directory";
  const isOpen = isDir && tree.expanded.has(entry.relativePath);
  const isSelected = tree.selected === entry.relativePath;
  const childState = tree.dirs[entry.relativePath];
  const defaultEditor = isDir
    ? null
    : resolveDefaultEditor(editorOpeners, entry.name, defaultEditorKey);

  const onActivate = () => {
    tree.setSelected(entry.relativePath);
    if (isDir) {
      tree.toggleDir(entry.relativePath);
      return;
    }
    const surface = getSurfaceHandle(threadId);
    const opened = openInBuiltInPreview(surface?.navigate ?? null, workspace, entry.relativePath);
    if (!opened) {
      toast.error(previewFailureMessage(surface?.navigate ?? null, threadId));
    }
  };

  const onOpenDefaultEditor = (opener: EditorPluginOpener) => {
    tree.setSelected(entry.relativePath);
    const surface = getSurfaceHandle(threadId);
    void openInEditorPlugin({
      sdk,
      panel: surface?.panel ?? null,
      threadId,
      workspace,
      relativePath: entry.relativePath,
      opener,
    }).then((result) => {
      if (!result.ok) toast.error(result.message);
    });
  };

  return (
    <div>
      <FileContextMenu
        name={entry.name}
        relativePath={entry.relativePath}
        isDir={isDir}
        workspace={workspace}
        editorOpeners={editorOpeners}
        editorsLoading={editorsLoading}
        onContextMenuOpen={onContextMenuOpen}
      >
        <div
          data-tree-path={entry.relativePath}
          className={cn(
            "group/row flex w-full items-center rounded-md hover:bg-state-hover",
            isSelected && "bg-state-active font-medium",
          )}
        >
          <button
            type="button"
            onClick={onActivate}
            title={entry.relativePath}
            className="flex flex-1 items-center gap-1 py-0.5 pr-1 text-left text-xs leading-5"
            style={{ paddingLeft: 4 + depth * 10 }}
          >
            <span className="flex size-3 shrink-0 items-center justify-center text-muted-foreground">
              {isDir ? (
                <Icon
                  name={isOpen ? "ChevronDown" : "ChevronRight"}
                  className="size-2.5"
                />
              ) : null}
            </span>
            {isDir ? (
              <Icon
                name={isOpen ? "FolderOpen" : "Folder"}
                className="size-3 shrink-0 text-muted-foreground"
              />
            ) : (
              <FileTypeIcon name={entry.name} className="size-3" />
            )}
            <span className="whitespace-nowrap">{entry.name}</span>
          </button>
          {defaultEditor ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onOpenDefaultEditor(defaultEditor);
              }}
              aria-label={`Open ${entry.name} with ${defaultEditor.title}`}
              title={`Open with ${defaultEditor.title}`}
              className={cn(
                "sticky right-0 ml-1 mr-0.5 flex size-5 shrink-0 items-center justify-center rounded bg-sidebar/90 text-muted-foreground transition-opacity hover:bg-state-hover hover:text-foreground",
                "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
                isSelected && "opacity-100",
              )}
            >
              <Icon name="Edit" className="size-3" />
            </button>
          ) : null}
        </div>
      </FileContextMenu>

      {isOpen && childState?.status === "loading" ? (
        <p
          className="py-0.5 pr-1 text-[11px] text-muted-foreground"
          style={{ paddingLeft: 20 + (depth + 1) * 10 }}
        >
          …
        </p>
      ) : null}
      {isOpen && childState?.status === "error" ? (
        <p
          className="py-0.5 pr-1 text-[11px] text-destructive"
          style={{ paddingLeft: 20 + (depth + 1) * 10 }}
        >
          {childState.message}
        </p>
      ) : null}
      {isOpen && childState?.status === "ready"
        ? childState.entries.map((child) => (
            <TreeRow
              key={child.relativePath}
              entry={child}
              depth={depth + 1}
              workspace={workspace}
              tree={tree}
              editorOpeners={editorOpeners}
              editorsLoading={editorsLoading}
              defaultEditorKey={defaultEditorKey}
              onContextMenuOpen={onContextMenuOpen}
            />
          ))
        : null}
    </div>
  );
}

export function FileTreeSection({
  sectionId,
  title,
  subtitle,
  icon,
  root,
  rootError,
  rootsLoading,
  emptyMessage,
  unavailableMessage,
  enabled,
  collapsed,
  onToggleCollapse,
  allowMissingRoot = false,
  refreshCount,
  revealRequest,
  editorOpeners,
  editorsLoading,
  onContextMenuOpen,
}: {
  sectionId: "thread" | "project" | "home";
  title: string;
  subtitle: string | null;
  icon: string;
  root: Workspace | null;
  rootError: string | null;
  rootsLoading: boolean;
  emptyMessage: string;
  unavailableMessage: string;
  enabled: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  allowMissingRoot?: boolean;
  refreshCount: number;
  revealRequest?: SectionRevealRequest | null;
  editorOpeners: readonly EditorPluginOpener[];
  editorsLoading: boolean;
  onContextMenuOpen: () => void;
}) {
  const { threadId } = useBbContext();
  const defaultEditorKey = useDefaultEditor();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pendingRevealRef = useRef<{ path: string; isDir: boolean } | null>(null);
  const lastRevealIdRef = useRef<number>(0);
  const persistenceKey =
    root === null
      ? null
      : expandedScopeKey({
          threadId,
          sectionId,
          hostId: root.hostId,
          rootPath: root.rootPath,
        });
  const tree = useWorkspaceTree(root, {
    enabled: enabled && !collapsed,
    allowMissingRoot,
    persistenceKey,
  });
  const reloadRef = useRef(tree.reload);
  reloadRef.current = tree.reload;
  const revealPathRef = useRef(tree.revealPath);
  revealPathRef.current = tree.revealPath;

  useEffect(() => {
    if (refreshCount > 0 && !collapsed) reloadRef.current();
  }, [collapsed, refreshCount]);

  useEffect(() => {
    if (
      !revealRequest ||
      revealRequest.sectionId !== sectionId ||
      revealRequest.rootId !== (root?.rootId ?? null) ||
      revealRequest.id === lastRevealIdRef.current
    ) {
      return;
    }
    lastRevealIdRef.current = revealRequest.id;
    const isDir = revealRequest.isDir === true;
    pendingRevealRef.current = { path: revealRequest.relativePath, isDir };
    revealPathRef.current(revealRequest.relativePath, { expandSelf: isDir });
  }, [revealRequest, sectionId]);

  useEffect(() => {
    const pending = pendingRevealRef.current;
    if (pending === null || collapsed) return;
    const requiredDirs = ancestorDirectoriesOf(pending.path, pending.isDir);
    // Wait until revealPath's expanded-state update has actually committed before settling.
    if (!requiredDirs.every((dir) => tree.expanded.has(dir))) return;

    const container = scrollContainerRef.current;
    let foundRow: HTMLElement | null = null;
    if (container !== null) {
      const rows = container.querySelectorAll<HTMLElement>("[data-tree-path]");
      for (const row of rows) {
        if (row.dataset.treePath === pending.path) {
          foundRow = row;
          break;
        }
      }
    }

    const requiredSettled = requiredDirs.every((dir) => {
      const status = tree.dirs[dir]?.status;
      return status === "ready" || status === "error";
    });
    const anyVisibleLoading = visibleDirectories(tree.expanded).some((dir) => {
      const status = tree.dirs[dir]?.status;
      return status === undefined || status === "loading";
    });

    if (foundRow !== null && container !== null) {
      const rowToCenter = foundRow;
      const shouldFinish = requiredSettled && !anyVisibleLoading;
      const frame = requestAnimationFrame(() => {
        if (!rowToCenter.isConnected || !container.isConnected) return;
        centerRowInContainer(container, rowToCenter);
        if (shouldFinish && pendingRevealRef.current?.path === pending.path) {
          pendingRevealRef.current = null;
        }
      });
      return () => cancelAnimationFrame(frame);
    }

    if (requiredSettled) {
      pendingRevealRef.current = null;
    }
  }, [collapsed, revealRequest?.id, tree.dirs, tree.expanded]);

  const rootDir = tree.dirs[""];

  return (
    <section
      aria-label={title}
      data-split-tree-section={sectionId}
      data-collapsed={collapsed ? "true" : "false"}
      className={cn(
        "flex flex-col bg-sidebar text-sidebar-foreground",
        collapsed ? "shrink-0" : "min-h-0 flex-1",
      )}
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggleCollapse}
        className="flex h-7 w-full shrink-0 items-center gap-1.5 border-b border-sidebar-border/60 px-2 text-left text-[11px] font-medium text-muted-foreground hover:bg-state-hover"
        title={root?.rootPath ?? subtitle ?? title}
      >
        <Icon
          name={collapsed ? "ChevronRight" : "ChevronDown"}
          className="size-3 shrink-0 text-muted-foreground"
        />
        <Icon name={icon} className="size-3 shrink-0" />
        <span className="shrink-0 text-sidebar-foreground">{title}</span>
        {subtitle ? (
          <span className="min-w-0 truncate font-normal text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
      </button>

      {collapsed ? null : (
        <div
          ref={scrollContainerRef}
          onWheel={() => {
            pendingRevealRef.current = null;
          }}
          className="min-h-0 flex-1 overflow-auto px-1.5 py-1"
        >
          {rootError !== null ? (
            <p className="px-1.5 py-2 text-[11px] text-destructive">{rootError}</p>
          ) : rootsLoading && root === null ? (
            <p className="px-1.5 py-2 text-[11px] text-muted-foreground">Loading…</p>
          ) : root === null ? (
            <p className="px-1.5 py-2 text-[11px] text-muted-foreground">{unavailableMessage}</p>
          ) : rootDir?.status === "error" ? (
            <p className="px-1.5 py-2 text-[11px] text-destructive">{rootDir.message}</p>
          ) : rootDir?.status === "loading" || rootDir === undefined ? (
            <p className="px-1.5 py-2 text-[11px] text-muted-foreground">Loading…</p>
          ) : rootDir.entries.length === 0 ? (
            <p className="px-1.5 py-2 text-[11px] text-muted-foreground">{emptyMessage}</p>
          ) : (
            <div className="w-max min-w-full">
              {rootDir.entries.map((entry) => (
                <TreeRow
                  key={`${root.rootId}:${entry.relativePath}`}
                  entry={entry}
                  depth={0}
                  workspace={root}
                  tree={tree}
                  editorOpeners={editorOpeners}
                  editorsLoading={editorsLoading}
                  defaultEditorKey={defaultEditorKey}
                  onContextMenuOpen={onContextMenuOpen}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
