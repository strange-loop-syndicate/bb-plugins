import { useEffect, useRef } from "react";
import { useBbContext, useSdk } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { FileContextMenu } from "@/components/FileContextMenu";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useDefaultEditor } from "@/hooks/useDefaultEditor";
import type { useSplitSearch } from "@/hooks/useSplitSearch";
import { resolveDefaultEditor, type EditorPluginOpener } from "@/lib/editor-plugins";
import {
  openInBuiltInPreview,
  openInEditorPlugin,
  previewFailureMessage,
} from "@/lib/open-file";
import { subscribeSearchFocus } from "@/lib/search-focus-bus";
import { getSurfaceHandle } from "@/lib/surface-bridge";
import { cn } from "@/lib/utils";
import type { SearchHit, Workspace } from "../contract";

type SearchModel = ReturnType<typeof useSplitSearch>;

function workspaceForHit(
  hit: SearchHit,
  threadRoot: Workspace | null,
  projectRoot: Workspace | null,
  homeRoot: Workspace | null,
): Workspace | null {
  if (hit.section === "thread") return threadRoot;
  if (hit.section === "project") return projectRoot;
  return homeRoot;
}

function sectionBadgeLabel(section: SearchHit["section"]): string {
  if (section === "thread") return "Thread";
  if (section === "project") return "Project";
  return "Home";
}

function parentFolderOf(relativePath: string): string | null {
  const slash = relativePath.lastIndexOf("/");
  return slash === -1 ? null : relativePath.slice(0, slash);
}

export function FileTreeSearchBox({
  search,
  threadRoot,
  projectRoot,
  homeRoot,
}: {
  search: SearchModel;
  threadRoot: Workspace | null;
  projectRoot: Workspace | null;
  homeRoot: Workspace | null;
}) {
  const { threadId } = useBbContext();
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(
    () =>
      subscribeSearchFocus(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }),
    [],
  );

  const openHit = (hit: SearchHit) => {
    const workspace = workspaceForHit(hit, threadRoot, projectRoot, homeRoot);
    if (workspace === null) return;
    const surface = getSurfaceHandle(threadId);
    const opened = openInBuiltInPreview(surface?.navigate ?? null, workspace, hit.relativePath);
    if (!opened) {
      toast.error(previewFailureMessage(surface?.navigate ?? null, threadId));
    }
  };

  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-sidebar-border/70 px-2 py-1.5">
      <div className="relative flex min-w-0 flex-1 items-center">
        <Icon
          name="Search"
          className="pointer-events-none absolute left-2 size-3 text-muted-foreground"
        />
        <input
          ref={inputRef}
          type="text"
          value={search.query}
          onChange={(event) => search.setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              search.moveSelection(1);
              return;
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              search.moveSelection(-1);
              return;
            }
            if (event.key === "Enter") {
              const hit = search.hits[search.activeIndex];
              if (hit) {
                event.preventDefault();
                openHit(hit);
              }
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              search.clear();
              inputRef.current?.blur();
            }
          }}
          placeholder="Search files…"
          aria-label="Search files"
          className="h-7 w-full rounded-md border border-sidebar-border bg-background/60 pl-7 pr-6 text-xs text-sidebar-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
        />
        {search.isActive ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Clear search"
            className="absolute right-0.5 size-6 p-0 text-muted-foreground hover:text-foreground [&_svg]:size-3"
            onClick={() => {
              search.clear();
              inputRef.current?.focus();
            }}
          >
            <Icon name="X" className="size-3" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function FileTreeSearchResults({
  search,
  threadRoot,
  projectRoot,
  homeRoot,
  editorOpeners,
  editorsLoading,
  onContextMenuOpen,
}: {
  search: SearchModel;
  threadRoot: Workspace | null;
  projectRoot: Workspace | null;
  homeRoot: Workspace | null;
  editorOpeners: readonly EditorPluginOpener[];
  editorsLoading: boolean;
  onContextMenuOpen: () => void;
}) {
  const { threadId } = useBbContext();
  const sdk = useSdk();
  const defaultEditorKey = useDefaultEditor();

  const openHit = (hit: SearchHit) => {
    const workspace = workspaceForHit(hit, threadRoot, projectRoot, homeRoot);
    if (workspace === null) return;
    const surface = getSurfaceHandle(threadId);
    const opened = openInBuiltInPreview(surface?.navigate ?? null, workspace, hit.relativePath);
    if (!opened) {
      toast.error(previewFailureMessage(surface?.navigate ?? null, threadId));
    }
  };

  const openHitInDefaultEditor = (hit: SearchHit, opener: EditorPluginOpener) => {
    const workspace = workspaceForHit(hit, threadRoot, projectRoot, homeRoot);
    if (workspace === null) return;
    const surface = getSurfaceHandle(threadId);
    void openInEditorPlugin({
      sdk,
      panel: surface?.panel ?? null,
      threadId,
      workspace,
      relativePath: hit.relativePath,
      opener,
    }).then((result) => {
      if (!result.ok) toast.error(result.message);
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-auto px-1.5 py-1" role="listbox" aria-label="Search results">
      {search.error !== null ? (
        <p className="px-1.5 py-2 text-[11px] text-destructive">{search.error}</p>
      ) : search.loading && search.hits.length === 0 ? (
        <p className="px-1.5 py-2 text-[11px] text-muted-foreground">Searching…</p>
      ) : search.hits.length === 0 ? (
        <p className="px-1.5 py-2 text-[11px] text-muted-foreground">No matching files.</p>
      ) : (
        search.hits.map((hit, index) => {
          const workspace = workspaceForHit(hit, threadRoot, projectRoot, homeRoot);
          if (workspace === null) return null;
          const parent = parentFolderOf(hit.relativePath);
          const active = index === search.activeIndex;
          const defaultEditor = resolveDefaultEditor(
            editorOpeners,
            hit.name,
            defaultEditorKey,
          );
          return (
            <FileContextMenu
              key={`${hit.section}:${hit.rootId}:${hit.relativePath}`}
              name={hit.name}
              relativePath={hit.relativePath}
              isDir={false}
              workspace={workspace}
              editorOpeners={editorOpeners}
              editorsLoading={editorsLoading}
              onContextMenuOpen={onContextMenuOpen}
            >
              <div
                className={cn(
                  "group/row flex w-full min-w-0 items-center rounded-md hover:bg-state-hover",
                  active && "bg-state-active",
                )}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    search.setActiveIndex(index);
                    openHit(hit);
                  }}
                  onMouseEnter={() => search.setActiveIndex(index)}
                  title={hit.relativePath}
                  className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 py-1 text-left text-xs leading-tight"
                >
                  <FileTypeIcon name={hit.name} className="size-3.5 shrink-0" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{hit.name}</span>
                    {parent ? (
                      <span className="truncate text-[10px] text-muted-foreground">{parent}</span>
                    ) : null}
                  </span>
                  <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                    {sectionBadgeLabel(hit.section)}
                  </span>
                </button>
                {defaultEditor ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      search.setActiveIndex(index);
                      openHitInDefaultEditor(hit, defaultEditor);
                    }}
                    aria-label={`Open ${hit.name} with ${defaultEditor.title}`}
                    title={`Open with ${defaultEditor.title}`}
                    className={cn(
                      "mr-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-state-hover hover:text-foreground",
                      "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
                      active && "opacity-100",
                    )}
                  >
                    <Icon name="FilePenLine" className="size-3" />
                  </button>
                ) : null}
              </div>
            </FileContextMenu>
          );
        })
      )}
    </div>
  );
}
