import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBbContext, useSettings } from "@get-bb/plugin-sdk/app";
import { FileTreeSearchBox, FileTreeSearchResults } from "@/components/FileTreeSearch";
import { FileTreeSection, type SectionRevealRequest } from "@/components/FileTreeSection";
import { RailResizeHandle } from "@/components/RailResizeHandle";
import { SplitDivider } from "@/components/SplitDivider";
import { TitleBarFileTreeToggle } from "@/components/TitleBarFileTreeToggle";
import { Button } from "@/components/ui/button";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { Icon } from "@/components/ui/icon";
import { useEditorPlugins } from "@/hooks/useEditorPlugins";
import { useSplitSearch } from "@/hooks/useSplitSearch";
import { useThreadRoots } from "@/hooks/useThreadRoots";
import { useShowHidden } from "@/lib/hidden-files-state";
import { usePanelCollapse } from "@/lib/panel-collapse";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { acquireRailInset, syncRailInset } from "@/lib/rail-inset";
import { initializeRailOpen, RAIL_EVENT, writeStoredOpen } from "@/lib/rail-state";
import { useRailWidthPx } from "@/lib/rail-width";
import {
  extractActiveFileFromTabs,
  resolveRevealTarget,
  type RevealTarget,
} from "@/lib/reveal-file";
import { usePanelRatios, type PanelSectionId } from "@/lib/split-ratio";
import { useSurfacePanelTabs } from "@/lib/surface-bridge";
import { cn } from "@/lib/utils";
import { useWindowFrame } from "@/lib/window-frame";

const PANEL_ORDER: readonly PanelSectionId[] = ["thread", "project", "home"];

export function SplitFileTreeRail() {
  const { threadId, projectId } = useBbContext();
  const { values, isLoading: settingsLoading } = useSettings();
  const compact = useIsCompactViewport();
  const railWidthPx = useRailWidthPx();
  const panelRatios = usePanelRatios();
  const { collapsed, toggle: toggleCollapse, expand: expandPanel } = usePanelCollapse();
  const { showHidden, toggleShowHidden } = useShowHidden();
  const panelTabs = useSurfacePanelTabs(threadId);
  const frame = useWindowFrame();
  const portalScopeProps = usePortalScopeProps();
  const insetHolderId = useRef(
    `split-file-tree:window:${Math.random().toString(36).slice(2)}`,
  ).current;
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const threadPanelRef = useRef<HTMLDivElement>(null);
  const projectPanelRef = useRef<HTMLDivElement>(null);
  const homePanelRef = useRef<HTMLDivElement>(null);
  const panelRefs: Record<PanelSectionId, typeof threadPanelRef> = {
    thread: threadPanelRef,
    project: projectPanelRef,
    home: homePanelRef,
  };
  const initialized = useRef(false);
  const revealSeqRef = useRef(0);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [revealRequest, setRevealRequest] = useState<SectionRevealRequest | null>(null);

  useEffect(() => {
    if (settingsLoading || initialized.current) return;
    initialized.current = true;
    if (compact) writeStoredOpen(false);
    setOpen(compact ? false : initializeRailOpen(values?.openByDefault !== false));
    setReady(true);
  }, [compact, settingsLoading, values?.openByDefault]);

  useEffect(() => {
    const onRailEvent = (event: Event) => {
      const next = (event as CustomEvent<boolean>).detail;
      if (typeof next === "boolean") setOpen(next);
    };
    window.addEventListener(RAIL_EVENT, onRailEvent);
    return () => window.removeEventListener(RAIL_EVENT, onRailEvent);
  }, []);

  const railOpen = ready && open;

  useLayoutEffect(() => {
    if (!railOpen || compact) {
      syncRailInset();
      return;
    }
    return acquireRailInset(insetHolderId);
  }, [compact, insetHolderId, railOpen]);

  const { roots, loading: rootsLoading, refresh: refreshRoots } = useThreadRoots(
    threadId,
    projectId,
    railOpen,
  );
  const {
    openers: editorOpeners,
    loading: editorsLoading,
    refresh: refreshEditors,
  } = useEditorPlugins(railOpen);

  const search = useSplitSearch({
    threadRoot: roots.threadRoot,
    projectRoot: roots.projectRoot,
    homeRoot: roots.homeRoot,
    enabled: railOpen,
  });

  const activeFileRevealTarget = useMemo(
    () => resolveRevealTarget(extractActiveFileFromTabs(panelTabs), roots),
    [panelTabs, roots],
  );

  const handleRevealInTree = useCallback(
    (target: RevealTarget) => {
      const targetRootId =
        target.sectionId === "thread"
          ? (roots.threadRoot?.rootId ?? null)
          : target.sectionId === "project"
            ? (roots.projectRoot?.rootId ?? null)
            : (roots.homeRoot?.rootId ?? null);
      if (search.hasQuery) search.suspend();
      expandPanel(target.sectionId);
      revealSeqRef.current += 1;
      setRevealRequest({
        id: revealSeqRef.current,
        sectionId: target.sectionId,
        rootId: targetRootId,
        relativePath: target.relativePath,
        isDir: target.isDir,
      });
    },
    [expandPanel, roots.homeRoot?.rootId, roots.projectRoot?.rootId, roots.threadRoot?.rootId, search],
  );

  useEffect(() => {
    setRevealRequest(null);
  }, [projectId, threadId]);

  const handleRefreshAll = () => {
    refreshRoots();
    refreshEditors();
    setRefreshCount((count) => count + 1);
  };

  if (!ready) return null;

  const framed = frame !== null && !compact;
  const showTitleBarButton = values?.showTitleBarButton !== false;
  const useTitleBar = framed && showTitleBarButton;
  const expandedPanels = PANEL_ORDER.filter((id) => !collapsed[id]);
  const nextExpandedBelow = (sectionId: PanelSectionId): PanelSectionId | null => {
    const idx = expandedPanels.indexOf(sectionId);
    if (idx === -1 || idx + 1 >= expandedPanels.length) return null;
    return expandedPanels[idx + 1];
  };

  const projectSubtitle = roots.projectLabel ?? roots.projectRoot?.rootName ?? null;
  const homeSubtitle = roots.homeLabel ?? roots.homeRoot?.rootName ?? null;

  const panelConfigs: Record<
    PanelSectionId,
    {
      title: string;
      subtitle: string | null;
      icon: string;
      root: typeof roots.threadRoot;
      rootError: string | null;
      emptyMessage: string;
      unavailableMessage: string;
      allowMissingRoot?: boolean;
    }
  > = {
    thread: {
      title: "Thread",
      subtitle: null,
      icon: "MessageSquare",
      root: roots.threadRoot,
      rootError: roots.threadError,
      emptyMessage: "No files in this thread yet.",
      unavailableMessage: "Open a thread to browse its files.",
      allowMissingRoot: true,
    },
    project: {
      title: "Project",
      subtitle: projectSubtitle,
      icon: "FolderGit",
      root: roots.projectRoot,
      rootError: roots.projectError,
      emptyMessage: "This folder is empty.",
      unavailableMessage: "No project folder for this thread.",
    },
    home: {
      title: "Home",
      subtitle: homeSubtitle,
      icon: "Home",
      root: roots.homeRoot,
      rootError: roots.homeError,
      emptyMessage: "This folder is empty.",
      unavailableMessage: "Home folder is unavailable.",
    },
  };

  const headerControls = (
    <>
      <span className="min-w-0 flex-1 truncate pl-2 text-xs font-medium text-sidebar-foreground">
        Files
      </span>
      {activeFileRevealTarget !== null ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 p-0 text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
          aria-label="Reveal active file in tree"
          onClick={() => handleRevealInTree(activeFileRevealTarget)}
        >
          <Icon name="Target" className="size-3.5" />
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 p-0 text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
        aria-label={showHidden ? "Hide dot files and folders" : "Show dot files and folders"}
        aria-pressed={showHidden}
        onClick={toggleShowHidden}
      >
        <Icon name={showHidden ? "Eye" : "EyeOff"} className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 p-0 text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
        aria-label="Refresh files"
        onClick={handleRefreshAll}
      >
        <Icon name="RotateCcw" className="size-3.5" />
      </Button>
    </>
  );

  return (
    <>
      {useTitleBar ? (
        <TitleBarFileTreeToggle
          open={railOpen}
          railWidthPx={railWidthPx}
          frameLip={frame.lip}
        >
          {headerControls}
        </TitleBarFileTreeToggle>
      ) : null}

      {createPortal(
        <aside
          {...portalScopeProps}
          className="fixed bottom-0 right-0 top-0 z-40 flex-col text-sidebar-foreground"
          style={{
            display: railOpen ? "flex" : "none",
            width: compact
              ? "100vw"
              : framed
                ? `calc(${railWidthPx}px + ${frame.lip})`
                : `${railWidthPx}px`,
            ...(framed
              ? {
                  paddingTop: frame.top,
                  paddingRight: frame.lip,
                  paddingBottom: frame.lip,
                  backgroundColor: "var(--sidebar)",
                  backgroundImage:
                    "linear-gradient(var(--surface-recessed), var(--surface-recessed))",
                }
              : {}),
          }}
          aria-label="Split file tree"
          data-bb-right-rail=""
        >
          {compact ? null : <RailResizeHandle />}
          <div
            className={cn(
              "relative flex min-h-0 flex-1 flex-col bg-sidebar",
              framed ? "overflow-clip rounded-xl border" : "border-l border-sidebar-border",
            )}
            style={framed ? { borderColor: "var(--border-seam)" } : undefined}
          >
            {useTitleBar ? null : (
              <div className="flex h-10 shrink-0 items-center gap-0.5 border-b border-sidebar-border px-1.5">
                {headerControls}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0 p-0 text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
                  aria-label="Hide split file tree"
                  onClick={() => writeStoredOpen(false)}
                >
                  <Icon name="X" className="size-3.5" />
                </Button>
              </div>
            )}

            <FileTreeSearchBox
              search={search}
              threadRoot={roots.threadRoot}
              projectRoot={roots.projectRoot}
              homeRoot={roots.homeRoot}
              onRevealInTree={handleRevealInTree}
            />

            {search.isActive ? (
              <FileTreeSearchResults
                search={search}
                threadRoot={roots.threadRoot}
                projectRoot={roots.projectRoot}
                homeRoot={roots.homeRoot}
                projectLabel={projectSubtitle}
                homeLabel={homeSubtitle}
                editorOpeners={editorOpeners}
                editorsLoading={editorsLoading}
                onContextMenuOpen={refreshEditors}
                onRevealInTree={handleRevealInTree}
              />
            ) : (
              <div ref={splitContainerRef} className="flex min-h-0 flex-1 flex-col">
                {PANEL_ORDER.map((sectionId) => {
                  const cfg = panelConfigs[sectionId];
                  const isCollapsed = collapsed[sectionId];
                  const lowerExpanded = isCollapsed ? null : nextExpandedBelow(sectionId);
                  return (
                    <Fragment key={sectionId}>
                      <div
                        ref={panelRefs[sectionId]}
                        className={cn(
                          "flex flex-col",
                          isCollapsed ? "shrink-0" : "min-h-0",
                        )}
                        style={
                          isCollapsed
                            ? undefined
                            : {
                                flexGrow: panelRatios[sectionId],
                                flexShrink: 1,
                                flexBasis: 0,
                              }
                        }
                      >
                        <FileTreeSection
                          sectionId={sectionId}
                          title={cfg.title}
                          subtitle={cfg.subtitle}
                          icon={cfg.icon}
                          root={cfg.root}
                          rootError={cfg.rootError}
                          rootsLoading={rootsLoading}
                          emptyMessage={cfg.emptyMessage}
                          unavailableMessage={cfg.unavailableMessage}
                          enabled={railOpen}
                          collapsed={isCollapsed}
                          onToggleCollapse={() => toggleCollapse(sectionId)}
                          allowMissingRoot={cfg.allowMissingRoot}
                          refreshCount={refreshCount}
                          revealRequest={revealRequest}
                          editorOpeners={editorOpeners}
                          editorsLoading={editorsLoading}
                          onContextMenuOpen={refreshEditors}
                        />
                      </div>

                      {lowerExpanded !== null ? (
                        <SplitDivider
                          upper={sectionId}
                          lower={lowerExpanded}
                          upperRef={panelRefs[sectionId]}
                          lowerRef={panelRefs[lowerExpanded]}
                          containerRef={splitContainerRef}
                        />
                      ) : null}
                    </Fragment>
                  );
                })}
              </div>
            )}
          </div>
        </aside>,
        document.body,
      )}
    </>
  );
}
