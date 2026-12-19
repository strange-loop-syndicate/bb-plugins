import { useRef, type RefObject } from "react";
import {
  DEFAULT_PANEL_RATIOS,
  getPanelRatios,
  resizeAdjacentPanels,
  setPanelRatios,
  type PanelRatios,
  type PanelSectionId,
} from "@/lib/split-ratio";

const KEYBOARD_STEP_PCT = 5;

type Drag = {
  pointerId: number;
  startY: number;
  pairHeightPx: number;
  startRatios: PanelRatios;
};

export function SplitDivider({
  upper,
  lower,
  upperRef,
  lowerRef,
  containerRef,
}: {
  upper: PanelSectionId;
  lower: PanelSectionId;
  upperRef: RefObject<HTMLDivElement | null>;
  lowerRef: RefObject<HTMLDivElement | null>;
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  const dragRef = useRef<Drag | null>(null);

  const endDrag = (pointerId: number) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== pointerId) return;
    dragRef.current = null;
    setPanelRatios(getPanelRatios(), { persist: true });
  };

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={`Resize ${upper} and ${lower} panels`}
      tabIndex={0}
      className="group relative flex h-2 shrink-0 cursor-row-resize touch-none select-none items-center justify-center bg-sidebar focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const upperHeight = upperRef.current?.getBoundingClientRect().height ?? 0;
        const lowerHeight = lowerRef.current?.getBoundingClientRect().height ?? 0;
        const containerHeight = containerRef.current?.getBoundingClientRect().height ?? 0;
        const pairHeightPx = upperHeight + lowerHeight > 0 ? upperHeight + lowerHeight : containerHeight;
        if (pairHeightPx <= 0) return;
        dragRef.current = {
          pointerId: event.pointerId,
          startY: event.clientY,
          pairHeightPx,
          startRatios: getPanelRatios(),
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag === null || drag.pointerId !== event.pointerId) return;
        const pairTotal = drag.startRatios[upper] + drag.startRatios[lower];
        const delta = ((event.clientY - drag.startY) / drag.pairHeightPx) * pairTotal;
        setPanelRatios(resizeAdjacentPanels(drag.startRatios, upper, lower, delta), {
          persist: false,
        });
      }}
      onPointerUp={(event) => endDrag(event.pointerId)}
      onPointerCancel={(event) => endDrag(event.pointerId)}
      onDoubleClick={() => setPanelRatios(DEFAULT_PANEL_RATIOS, { persist: true })}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp") {
          setPanelRatios(
            resizeAdjacentPanels(getPanelRatios(), upper, lower, -KEYBOARD_STEP_PCT),
            { persist: true },
          );
          event.preventDefault();
          return;
        }
        if (event.key === "ArrowDown") {
          setPanelRatios(
            resizeAdjacentPanels(getPanelRatios(), upper, lower, KEYBOARD_STEP_PCT),
            { persist: true },
          );
          event.preventDefault();
        }
      }}
    >
      <span className="h-px w-full bg-sidebar-border transition-colors group-hover:bg-foreground/30" />
    </div>
  );
}
