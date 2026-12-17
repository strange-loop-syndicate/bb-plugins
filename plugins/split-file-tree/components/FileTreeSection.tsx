import { useEffect, useRef } from "react";
import { useBbContext } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { FileContextMenu } from "@/components/FileContextMenu";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { Icon } from "@/components/ui/icon";
import { useWorkspaceTree } from "@/hooks/useWorkspaceTree";
import type { EditorPluginOpener } from "@/lib/editor-plugins";
import { expandedScopeKey } from "@/lib/expanded-store";
import { openInBuiltInPreview, previewFailureMessage } from "@/lib/open-file";
import { getSurfaceHandle } from "@/lib/surface-bridge";
import { cn } from "@/lib/utils";
import type { TreeEntry, Workspace } from "../contract";

type TreeModel = ReturnType<typeof useWorkspaceTree>;

function TreeRow({
  entry,
  depth,
  workspace,
  tree,
  editorOpeners,
  editorsLoading,
  onContextMenuOpen,
}: {
  entry: TreeEntry;
  depth: number;
  workspace: Workspace;
  tree: TreeModel;
  editorOpeners: readonly EditorPluginOpener[];
  editorsLoading: boolean;
  onContextMenuOpen: () => void;
}) {
  const { threadId } = useBbContext();
  const isDir = entry.kind === "directory";
  const isOpen = isDir && tree.expanded.has(entry.relativePath);
  const isSelected = tree.selected === entry.relativePath;
  const childState = tree.dirs[entry.relativePath];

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
        <button
          type="button"
          onClick={onActivate}
          title={entry.relativePath}
          className={cn(
            "flex w-full items-center gap-1 rounded-md py-0.5 pr-2 text-left text-xs leading-5",
            "hover:bg-state-hover",
            isSelected && "bg-state-active font-medium",
          )}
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
  editorOpeners,
  editorsLoading,
  onContextMenuOpen,
}: {
  sectionId: "thread" | "project";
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
  editorOpeners: readonly EditorPluginOpener[];
  editorsLoading: boolean;
  onContextMenuOpen: () => void;
}) {
  const { threadId } = useBbContext();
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

  useEffect(() => {
    if (refreshCount > 0 && !collapsed) reloadRef.current();
  }, [collapsed, refreshCount]);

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
        <div className="min-h-0 flex-1 overflow-auto px-1.5 py-1">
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
