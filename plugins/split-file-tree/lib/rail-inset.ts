import { getRailWidthPx, subscribeRailWidth } from "@/lib/rail-width";
import { getWindowFrame, subscribeWindowFrame } from "@/lib/window-frame";

const holders = new Set<string>();

function syncBodyPadding(): void {
  if (typeof document === "undefined") return;
  if (holders.size > 0) {
    const frame = getWindowFrame();
    const width = `${getRailWidthPx()}px`;
    document.body.style.paddingRight = frame === null ? width : `calc(${width} + ${frame.lip})`;
    return;
  }
  document.body.style.paddingRight = "";
}

subscribeRailWidth(() => {
  syncBodyPadding();
});

subscribeWindowFrame(() => {
  syncBodyPadding();
});

export function acquireRailInset(holderId: string): () => void {
  holders.add(holderId);
  syncBodyPadding();
  return () => {
    holders.delete(holderId);
    syncBodyPadding();
  };
}

export function syncRailInset(): void {
  syncBodyPadding();
}
