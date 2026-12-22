import { useEffect, useRef, useState } from "react";
import { useBbContext, useSdk } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { FileContextMenu } from "@/components/FileContextMenu";
import { FileTypeIcon } from "@/components/FileTypeIcon";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useDefaultEditor } from "@/hooks/useDefaultEditor";
import type { SearchScopeFilter, useSplitSearch } from "@/hooks/useSplitSearch";
import { resolveDefaultEditor, type EditorPluginOpener } from "@/lib/editor-plugins";
import {
  openInBuiltInPreview,
  openInEditorPlugin,
  previewFailureMessage,
} from "@/lib/open-file";
import type { RevealTarget } from "@/lib/reveal-file";
import { subscribeSearchFocus } from "@/lib/search-focus-bus";
import { getSurfaceHandle } from "@/lib/surface-bridge";
import { cn } from "@/lib/utils";
import type { SearchHit, Workspace } from "../contract";

type SearchModel = ReturnType<typeof useSplitSearch>;
type SearchSection = SearchHit["section"];

const SECTION_ORDER: readonly SearchSection[] = ["thread", "project", "home"];
const MAX_PARENT_DISPLAY_CHARS = 34;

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

function parentFolderOf(relativePath: string): string | null {
  const slash = relativePath.lastIndexOf("/");
  return slash === -1 ? null : relativePath.slice(0, slash);
}

/**
 * Keep the trailing (most specific) parent segments visible in narrow side rails
 * so duplicate filenames like AGENTS.md are distinguishable without hovering.
 */
export function formatCompactParentPath(parent: string): string {
  if (parent.length <= MAX_PARENT_DISPLAY_CHARS) return parent;
  const parts = parent.split("/");
  if (parts.length <= 1) {
    return `…${parent.slice(-(MAX_PARENT_DISPLAY_CHARS - 1))}`;
  }
  const kept: string[] = [];
  let length = 1; // leading ellipsis
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i];
    const addition = kept.length === 0 ? part.length + 1 : part.length + 1;
    if (kept.length > 0 && length + addition > MAX_PARENT_DISPLAY_CHARS) break;
    kept.unshift(part);
    length += addition;
  }
  const tail = kept.join("/");
  return tail.length < parent.length ? `…/${tail}` : parent;
}

function sectionMeta(
  section: SearchSection,
  projectLabel: string | null,
  homeLabel: string | null,
): { title: string; subtitle: string | null; icon: string } {
  if (section === "thread") {
    return { title: "Thread", subtitle: null, icon: "MessageSquare" };
  }
  if (section === "project") {
    return { title: "Project", subtitle: projectLabel, icon: "FolderGit" };
  }
  return { title: "Home", subtitle: homeLabel, icon: "Home" };
}

export function FileTreeSearchBox({
  search,
  threadRoot,
  projectRoot,
  homeRoot,
  onRevealInTree,
}: {
  search: SearchModel;
  threadRoot: Workspace | null;
  projectRoot: Workspace | null;
  homeRoot: Workspace | null;
  onRevealInTree: (target: RevealTarget) => void;
}) {
  const { threadId } = useBbContext();
  const inputRef = useRef<HTMLInputElement>(null);
  const resumeRef = useRef(search.resume);
  resumeRef.current = search.resume;

  useEffect(
    () =>
      subscribeSearchFocus(() => {
        resumeRef.current();
        inputRef.current?.focus();
        inputRef.current?.select();
      }),
    [],
  );

  const activateHit = (hit: SearchHit) => {
    if (hit.kind === "directory") {
      onRevealInTree({ sectionId: hit.section, relativePath: hit.relativePath, isDir: true });
      return;
    }
    const workspace = workspaceForHit(hit, threadRoot, projectRoot, homeRoot);
    if (workspace === null) return;
    const surface = getSurfaceHandle(threadId);
    const opened = openInBuiltInPreview(surface?.navigate ?? null, workspace, hit.relativePath);
    if (!opened) {
      toast.error(previewFailureMessage(surface?.navigate ?? null, threadId));
    }
  };

  const counts: Record<SearchSection, number> = { thread: 0, project: 0, home: 0 };
  for (const hit of search.hits) counts[hit.section] += 1;

  const availableScopes: Array<{ id: SearchScopeFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: search.hits.length },
  ];
  if (threadRoot !== null) {
    availableScopes.push({ id: "thread", label: "Thread", count: counts.thread });
  }
  if (projectRoot !== null) {
    availableScopes.push({ id: "project", label: "Project", count: counts.project });
  }
  if (homeRoot !== null) {
    availableScopes.push({ id: "home", label: "Home", count: counts.home });
  }

  return (
    <div className="flex shrink-0 flex-col gap-1 border-b border-sidebar-border/70 px-2 py-1.5">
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
          onClick={() => {
            if (search.isSuspended) search.resume();
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (search.isSuspended) search.resume();
              search.moveSelection(1);
              return;
            }
            if (event.key === "ArrowUp") {
              event.preventDefault();
              if (search.isSuspended) search.resume();
              search.moveSelection(-1);
              return;
            }
            if (event.key === "Enter") {
              if (search.isSuspended) {
                event.preventDefault();
                search.resume();
                return;
              }
              const hit = search.visibleHits[search.activeIndex];
              if (hit) {
                event.preventDefault();
                activateHit(hit);
              }
              return;
            }
            if (event.key === "Escape") {
              event.preventDefault();
              search.clear();
              inputRef.current?.blur();
            }
          }}
          placeholder="Search files & folders…"
          aria-label="Search files"
          className="h-7 w-full rounded-md border border-sidebar-border bg-background/60 pl-7 pr-6 text-xs text-sidebar-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none"
        />
        {search.hasQuery ? (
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

      {search.isSuspended ? (
        <button
          type="button"
          onClick={search.resume}
          className="flex h-6 w-full items-center gap-1.5 rounded-md bg-muted/60 px-2 text-left text-[11px] font-medium text-sidebar-foreground transition-colors hover:bg-state-hover"
        >
          <Icon name="ChevronLeft" className="size-3 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">Back to search results</span>
          <span className="shrink-0 rounded bg-background/80 px-1 text-[10px] text-muted-foreground">
            {search.visibleHits.length}
          </span>
        </button>
      ) : null}

      {search.isActive && availableScopes.length > 2 ? (
        <div
          className="flex items-center gap-1 overflow-x-auto"
          role="tablist"
          aria-label="Filter search scope"
        >
          {availableScopes.map((item) => {
            const selected = search.scope === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => search.setScope(item.id)}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                  selected
                    ? "bg-state-active text-foreground"
                    : "text-muted-foreground hover:bg-state-hover hover:text-foreground",
                )}
              >
                <span>{item.label}</span>
                {!search.loading && item.count > 0 ? (
                  <span className="text-[9px] opacity-75">{item.count}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function FileTreeSearchResults({
  search,
  threadRoot,
  projectRoot,
  homeRoot,
  projectLabel,
  homeLabel,
  editorOpeners,
  editorsLoading,
  onContextMenuOpen,
  onRevealInTree,
}: {
  search: SearchModel;
  threadRoot: Workspace | null;
  projectRoot: Workspace | null;
  homeRoot: Workspace | null;
  projectLabel: string | null;
  homeLabel: string | null;
  editorOpeners: readonly EditorPluginOpener[];
  editorsLoading: boolean;
  onContextMenuOpen: () => void;
  onRevealInTree: (target: RevealTarget) => void;
}) {
  const { threadId } = useBbContext();
  const sdk = useSdk();
  const defaultEditorKey = useDefaultEditor();
  const [collapsedGroups, setCollapsedGroups] = useState<Partial<Record<SearchSection, boolean>>>(
    {},
  );

  const activateHit = (hit: SearchHit) => {
    if (hit.kind === "directory") {
      onRevealInTree({ sectionId: hit.section, relativePath: hit.relativePath, isDir: true });
      return;
    }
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

  const grouped: Array<{
    section: SearchSection;
    items: Array<{ hit: SearchHit; flatIndex: number }>;
  }> = [];

  for (const section of SECTION_ORDER) {
    const items: Array<{ hit: SearchHit; flatIndex: number }> = [];
    search.visibleHits.forEach((hit, flatIndex) => {
      if (hit.section === section) items.push({ hit, flatIndex });
    });
    if (items.length > 0) grouped.push({ section, items });
  }

  return (
    <div
      className="min-h-0 flex-1 overflow-auto px-1.5 py-1"
      role="listbox"
      aria-label="Search results"
    >
      {search.error !== null ? (
        <p className="px-1.5 py-2 text-[11px] text-destructive">{search.error}</p>
      ) : search.loading && search.visibleHits.length === 0 ? (
        <p className="px-1.5 py-2 text-[11px] text-muted-foreground">Searching…</p>
      ) : search.visibleHits.length === 0 ? (
        <p className="px-1.5 py-2 text-[11px] text-muted-foreground">
          No matching files or folders.
        </p>
      ) : (
        grouped.map(({ section, items }) => {
          const meta = sectionMeta(section, projectLabel, homeLabel);
          const isCollapsed = search.scope === "all" && collapsedGroups[section] === true;
          return (
            <div key={section} className="mb-1.5 last:mb-0">
              {search.scope === "all" ? (
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() =>
                    setCollapsedGroups((prev) => ({ ...prev, [section]: !prev[section] }))
                  }
                  className="sticky top-0 z-10 flex h-6 w-full items-center gap-1 rounded bg-sidebar/95 px-1 text-left text-[11px] font-medium text-muted-foreground backdrop-blur-xs hover:bg-state-hover"
                >
                  <Icon
                    name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                    className="size-2.5 shrink-0"
                  />
                  <Icon name={meta.icon} className="size-3 shrink-0" />
                  <span className="shrink-0 text-sidebar-foreground">{meta.title}</span>
                  {meta.subtitle ? (
                    <span className="min-w-0 truncate font-normal text-muted-foreground">
                      {meta.subtitle}
                    </span>
                  ) : null}
                  <span className="ml-auto shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">
                    {items.length}
                  </span>
                </button>
              ) : null}

              {isCollapsed ? null : (
                <div className="mt-0.5 space-y-px">
                  {items.map(({ hit, flatIndex }) => {
                    const workspace = workspaceForHit(hit, threadRoot, projectRoot, homeRoot);
                    if (workspace === null) return null;
                    const isDir = hit.kind === "directory";
                    const parent = parentFolderOf(hit.relativePath);
                    const compactParent = parent ? formatCompactParentPath(parent) : null;
                    const active = flatIndex === search.activeIndex;
                    const defaultEditor = isDir
                      ? null
                      : resolveDefaultEditor(editorOpeners, hit.name, defaultEditorKey);
                    return (
                      <FileContextMenu
                        key={`${hit.section}:${hit.rootId}:${hit.relativePath}`}
                        name={hit.name}
                        relativePath={hit.relativePath}
                        isDir={isDir}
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
                              search.setActiveIndex(flatIndex);
                              activateHit(hit);
                            }}
                            onMouseEnter={() => search.setActiveIndex(flatIndex)}
                            title={hit.relativePath}
                            className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 py-1 text-left text-xs leading-tight"
                          >
                            {isDir ? (
                              <Icon
                                name="Folder"
                                className="size-3.5 shrink-0 text-muted-foreground"
                              />
                            ) : (
                              <FileTypeIcon name={hit.name} className="size-3.5 shrink-0" />
                            )}
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate font-medium">{hit.name}</span>
                              {compactParent ? (
                                <span className="truncate text-[10px] text-muted-foreground">
                                  {compactParent}
                                </span>
                              ) : null}
                            </span>
                          </button>

                          {!isDir ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                onRevealInTree({
                                  sectionId: hit.section,
                                  relativePath: hit.relativePath,
                                });
                              }}
                              aria-label={`Reveal ${hit.name} in tree`}
                              title="Reveal in tree"
                              className={cn(
                                "flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-state-hover hover:text-foreground",
                                "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100",
                                active && "opacity-100",
                              )}
                            >
                              <Icon name="Target" className="size-3" />
                            </button>
                          ) : null}

                          {defaultEditor ? (
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                search.setActiveIndex(flatIndex);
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
                              <Icon name="Edit" className="size-3" />
                            </button>
                          ) : null}
                        </div>
                      </FileContextMenu>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
