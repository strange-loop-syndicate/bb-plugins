import { useEffect, useState } from "react";

export type WindowFrame = {
  top: string;
  lip: string;
};

let current: WindowFrame | null = null;
const listeners = new Set<(frame: WindowFrame | null) => void>();

function readFrame(): WindowFrame | null {
  if (typeof document === "undefined") return null;
  const wrapper = document.querySelector("[data-framed]");
  if (wrapper === null) return null;
  const style = getComputedStyle(wrapper);
  const top = style.getPropertyValue("--bb-window-frame-top").trim();
  const lip = style.getPropertyValue("--bb-window-frame-lip").trim();
  return top === "" || lip === "" ? null : { top, lip };
}

function sameFrame(a: WindowFrame | null, b: WindowFrame | null): boolean {
  return a === b || (a !== null && b !== null && a.top === b.top && a.lip === b.lip);
}

export function getWindowFrame(): WindowFrame | null {
  return current;
}

export function refreshWindowFrame(): void {
  const next = readFrame();
  if (sameFrame(current, next)) return;
  current = next;
  for (const listener of listeners) listener(next);
}

export function subscribeWindowFrame(listener: (frame: WindowFrame | null) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWindowFrame(): WindowFrame | null {
  const [frame, setFrame] = useState(() => {
    refreshWindowFrame();
    return getWindowFrame();
  });
  useEffect(() => {
    const unsubscribe = subscribeWindowFrame(setFrame);
    refreshWindowFrame();
    setFrame(getWindowFrame());
    const observer = new MutationObserver(refreshWindowFrame);
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-framed"],
    });
    window.addEventListener("resize", refreshWindowFrame);
    return () => {
      unsubscribe();
      observer.disconnect();
      window.removeEventListener("resize", refreshWindowFrame);
    };
  }, []);
  return frame;
}
