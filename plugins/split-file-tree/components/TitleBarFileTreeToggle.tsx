import { useLayoutEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { toggleRailOpen } from "@/lib/rail-state";

const BUTTON_PX = 28;
const GAP_PX = 4;
const TITLE_BAR_RULE = `[data-testid="app-window-title-bar"]{padding-right:calc(0.75rem + ${BUTTON_PX + GAP_PX}px)!important}`;

export function TitleBarFileTreeToggle({
  open,
  railWidthPx,
  frameLip,
  children,
}: {
  open: boolean;
  railWidthPx: number;
  frameLip: string;
  children: ReactNode;
}) {
  const portalScopeProps = usePortalScopeProps();
  const label = open ? "Hide split file tree" : "Show split file tree";

  useLayoutEffect(() => {
    const style = document.createElement("style");
    style.dataset.bbPluginSplitFileTree = "title-bar";
    const edgeGap = getComputedStyle(document.documentElement)
      .getPropertyValue("--bb-title-bar-trailing-edge-gap")
      .trim();
    style.textContent =
      TITLE_BAR_RULE +
      (!open && edgeGap !== ""
        ? `[data-framed]{--bb-title-bar-trailing-edge-gap:calc(${edgeGap} + ${BUTTON_PX + GAP_PX}px)}`
        : "");
    document.head.append(style);
    return () => style.remove();
  }, [open]);

  return createPortal(
    <div
      {...portalScopeProps}
      className="fixed z-[45] flex items-center gap-0.5 [app-region:no-drag] [-webkit-app-region:no-drag]"
      data-split-file-tree-title-bar=""
      style={{
        right: "calc(var(--bb-title-bar-trailing-edge-gap, 0.75rem) + 1px)",
        left: open ? `calc(100vw - ${railWidthPx}px - ${frameLip})` : undefined,
        top: `calc((var(--bb-window-title-bar-height) - ${BUTTON_PX}px) / 2)`,
      }}
    >
      {open ? children : null}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="ml-auto size-7 shrink-0 rounded-md p-0"
        aria-label={label}
        aria-pressed={open}
        onClick={toggleRailOpen}
      >
        <Icon name="FolderTree" className="size-4" aria-hidden="true" />
      </Button>
    </div>,
    document.body,
  );
}
