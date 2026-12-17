import { useEffect, useRef } from "react";
import { useBbContext, useSdk } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Icon } from "@/components/ui/icon";
import { useWorkspaceTree } from "@/hooks/useWorkspaceTree";
import { copyText } from "@/lib/clipboard";
import {
  matchingEditorPlugins,
  type EditorPluginOpener,
} from "@/lib/editor-plugins";
import {
  openInBuiltInPreview,
  openInEditorPlugin,
  previewFailureMessage,
} from "@/lib/open-file";
import { joinTreePath } from "@/lib/path-syntax";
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
  const sdk = useSdk();
  const isDir = entry.kind === "directory";
  const isOpen = isDir && tree.expanded.has(entry.relativePath);
  const isSelected = tree.selected === entry.relativePath;
  const childState = tree.dirs[entry.relativePath];
  const rowRef = useRef<HTMLButtonElement>(null);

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

  const onOpenPreview = () => {
    const surface = getSurfaceHandle(threadId);
    const opened = openInBuiltInPreview(surface?.navigate ?? null, workspace, entry.relativePath);
    if (!opened) {
      toast.error(previewFailureMessage(surface?.navigate ?? null, threadId));
    }
  };

  const onOpenWithEditor = (opener: EditorPluginOpener) => {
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

  const matchingEditors = isDir ? [] : matchingEditorPlugins(editorOpeners, entry.name);
  const absolutePath = joinTreePath(workspace.rootPath, entry.relativePath);

  return (
    <div>
      <ContextMenu
        onOpenChange={(open) => {
          if (open && !isDir) onContextMenuOpen();
        }}
      >
        <ContextMenuTrigger asChild>
          <button
            ref={rowRef}
            type="button"
            onClick={onActivate}
            title={entry.relativePath}
            className={cn(
              "flex w-full min-w-0 items-center gap-1 rounded-md py-0.5 pr-1 text-left text-xs leading-5",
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
            <span className="min-w-0 flex-1 truncate">{entry.name}</span>
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          {!isDir ? (
            <>
              <ContextMenuItem onSelect={onOpenPreview}>
                <Icon name="Eye" className="size-4" />
                Open in preview
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuLabel>Editor plugins</ContextMenuLabel>
              {editorsLoading && matchingEditors.length === 0 ? (
                <ContextMenuItem disabled>Loading editor plugins…</ContextMenuItem>
              ) : matchingEditors.length > 0 ? (
                matchingEditors.map((opener) => (
                  <ContextMenuItem
                    key={`${opener.pluginId}/${opener.openerId}`}
                    onSelect={() => onOpenWithEditor(opener)}
                  >
                    <Icon name="FilePenLine" className="size-4" />
                    <span className="truncate">{opener.title}</span>
                  </ContextMenuItem>
                ))
              ) : (
                <ContextMenuItem disabled>No editor plugins for this file</ContextMenuItem>
              )}
              <ContextMenuSeparator />
            </>
          ) : null}
          <ContextMenuItem
            onSelect={() => {
              void copyText(entry.relativePath, "Relative path copied");
            }}
          >
            <Icon name="Copy" className="size-4" />
            Copy Relative Path
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() => {
              void copyText(absolutePath, "Path copied");
            }}
          >
            <Icon name="Copy" className="size-4" />
            Copy Path
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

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
  allowMissingRoot?: boolean;
  refreshCount: number;
  editorOpeners: readonly EditorPluginOpener[];
  editorsLoading: boolean;
  onContextMenuOpen: () => void;
}) {
  const tree = useWorkspaceTree(root, { enabled, allowMissingRoot });
  const reloadRef = useRef(tree.reload);
  reloadRef.current = tree.reload;

  useEffect(() => {
    if (refreshCount > 0) reloadRef.current();
  }, [refreshCount]);

  const rootDir = tree.dirs[""];

  return (
    <section
      aria-label={title}
      data-split-tree-section={sectionId}
      className="flex min-h-0 flex-1 flex-col bg-sidebar text-sidebar-foreground"
    >
      <div
        className="flex h-7 shrink-0 items-center gap-1.5 border-b border-sidebar-border/60 px-2 text-[11px] font-medium text-muted-foreground"
        title={root?.rootPath ?? subtitle ?? title}
      >
        <Icon name={icon} className="size-3 shrink-0" />
        <span className="shrink-0 text-sidebar-foreground">{title}</span>
        {subtitle ? (
          <span className="min-w-0 truncate font-normal text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
      </div>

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
          rootDir.entries.map((entry) => (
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
          ))
        )}
      </div>
    </section>
  );
}
