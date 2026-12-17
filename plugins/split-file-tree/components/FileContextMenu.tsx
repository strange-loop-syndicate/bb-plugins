import type { ReactNode } from "react";
import { useBbContext, useSdk } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Icon } from "@/components/ui/icon";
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
import type { Workspace } from "../contract";

export function FileContextMenu({
  name,
  relativePath,
  isDir,
  workspace,
  editorOpeners,
  editorsLoading,
  onContextMenuOpen,
  children,
}: {
  name: string;
  relativePath: string;
  isDir: boolean;
  workspace: Workspace;
  editorOpeners: readonly EditorPluginOpener[];
  editorsLoading: boolean;
  onContextMenuOpen: () => void;
  children: ReactNode;
}) {
  const { threadId } = useBbContext();
  const sdk = useSdk();

  const onOpenPreview = () => {
    const surface = getSurfaceHandle(threadId);
    const opened = openInBuiltInPreview(surface?.navigate ?? null, workspace, relativePath);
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
      relativePath,
      opener,
    }).then((result) => {
      if (!result.ok) toast.error(result.message);
    });
  };

  const matchingEditors = isDir ? [] : matchingEditorPlugins(editorOpeners, name);
  const absolutePath = joinTreePath(workspace.rootPath, relativePath);

  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open && !isDir) onContextMenuOpen();
      }}
    >
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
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
            void copyText(relativePath, "Relative path copied");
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
  );
}
