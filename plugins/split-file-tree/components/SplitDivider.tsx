import { useRef, type RefObject } from "react";
import {
  DEFAULT_SPLIT_RATIO,
  getSplitRatio,
  setSplitRatio,
} from "@/lib/split-ratio";

const KEYBOARD_STEP_PCT = 5;

type Drag = {
  pointerId: number;
  containerTop: number;
  containerHeight: number;
};

export function SplitDivider({
  containerRef,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
}) {
  const dragRef = useRef<Drag | null>(null);

  const endDrag = (pointerId: number) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== pointerId) return;
    dragRef.current = null;
    setSplitRatio(getSplitRatio(), { persist: true });
  };

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize thread and project panels"
      tabIndex={0}
      className="group relative flex h-2 shrink-0 cursor-row-resize touch-none select-none items-center justify-center bg-sidebar focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect || rect.height <= 0) return;
        dragRef.current = {
          pointerId: event.pointerId,
          containerTop: rect.top,
          containerHeight: rect.height,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag === null || drag.pointerId !== event.pointerId) return;
        const pct = ((event.clientY - drag.containerTop) / drag.containerHeight) * 100;
        setSplitRatio(pct, { persist: false });
      }}
      onPointerUp={(event) => endDrag(event.pointerId)}
      onPointerCancel={(event) => endDrag(event.pointerId)}
      onDoubleClick={() => setSplitRatio(DEFAULT_SPLIT_RATIO, { persist: true })}
      onKeyDown={(event) => {
        if (event.key === "ArrowUp") {
          setSplitRatio(getSplitRatio() - KEYBOARD_STEP_PCT, { persist: true });
          event.preventDefault();
          return;
        }
        if (event.key === "ArrowDown") {
          setSplitRatio(getSplitRatio() + KEYBOARD_STEP_PCT, { persist: true });
          event.preventDefault();
        }
      }}
    >
      <span className="h-px w-full bg-sidebar-border transition-colors group-hover:bg-foreground/30" />
    </div>
  );
}
