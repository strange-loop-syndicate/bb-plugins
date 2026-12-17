import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBbContext, useSettings } from "@get-bb/plugin-sdk/app";
import { FileTreeSection } from "@/components/FileTreeSection";
import { RailResizeHandle } from "@/components/RailResizeHandle";
import { SplitDivider } from "@/components/SplitDivider";
import { TitleBarFileTreeToggle } from "@/components/TitleBarFileTreeToggle";
import { Button } from "@/components/ui/button";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { Icon } from "@/components/ui/icon";
import { useEditorPlugins } from "@/hooks/useEditorPlugins";
import { useThreadRoots } from "@/hooks/useThreadRoots";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { acquireRailInset, syncRailInset } from "@/lib/rail-inset";
import { initializeRailOpen, RAIL_EVENT, writeStoredOpen } from "@/lib/rail-state";
import { useRailWidthPx } from "@/lib/rail-width";
import { useSplitRatio } from "@/lib/split-ratio";
import { cn } from "@/lib/utils";
import { useWindowFrame } from "@/lib/window-frame";

export function SplitFileTreeRail() {
  const { threadId, projectId } = useBbContext();
  const { values, isLoading: settingsLoading } = useSettings();
  const compact = useIsCompactViewport();
  const railWidthPx = useRailWidthPx();
  const splitRatio = useSplitRatio();
  const frame = useWindowFrame();
  const portalScopeProps = usePortalScopeProps();
  const insetHolderId = useRef(
    `split-file-tree:window:${Math.random().toString(36).slice(2)}`,
  ).current;
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);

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

  const handleRefreshAll = () => {
    refreshRoots();
    refreshEditors();
    setRefreshCount((count) => count + 1);
  };

  if (!ready) return null;

  const framed = frame !== null && !compact;

  const headerControls = (
    <>
      <span className="min-w-0 flex-1 truncate pl-2 text-xs font-medium text-sidebar-foreground">
        Files
      </span>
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
      {framed ? (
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
            {framed ? null : (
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

            <div ref={splitContainerRef} className="flex min-h-0 flex-1 flex-col">
              <div
                className="flex min-h-0 flex-col"
                style={{ flexBasis: `${splitRatio}%`, flexGrow: 0, flexShrink: 0 }}
              >
                <FileTreeSection
                  sectionId="thread"
                  title="Thread"
                  subtitle={roots.threadLabel}
                  icon="MessageSquare"
                  root={roots.threadRoot}
                  rootError={roots.threadError}
                  rootsLoading={rootsLoading}
                  emptyMessage="No files in this thread yet."
                  unavailableMessage="Open a thread to browse its files."
                  enabled={railOpen}
                  allowMissingRoot
                  refreshCount={refreshCount}
                  editorOpeners={editorOpeners}
                  editorsLoading={editorsLoading}
                  onContextMenuOpen={refreshEditors}
                />
              </div>

              <SplitDivider containerRef={splitContainerRef} />

              <div className="flex min-h-0 flex-1 flex-col">
                <FileTreeSection
                  sectionId="project"
                  title="Project"
                  subtitle={roots.projectLabel ?? roots.projectRoot?.rootName ?? null}
                  icon="FolderGit"
                  root={roots.projectRoot}
                  rootError={roots.projectError}
                  rootsLoading={rootsLoading}
                  emptyMessage="This folder is empty."
                  unavailableMessage="No project folder for this thread."
                  enabled={railOpen}
                  refreshCount={refreshCount}
                  editorOpeners={editorOpeners}
                  editorsLoading={editorsLoading}
                  onContextMenuOpen={refreshEditors}
                />
              </div>
            </div>
          </div>
        </aside>,
        document.body,
      )}
    </>
  );
}
