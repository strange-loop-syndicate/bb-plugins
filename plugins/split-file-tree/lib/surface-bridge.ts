import { useSyncExternalStore } from "react";
import type {
  ExperimentalPanelTabs,
  experimental_useAppPanel,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";

export type SurfaceNavigate = ReturnType<typeof useBbNavigate>;
export type SurfacePanel = ReturnType<typeof experimental_useAppPanel>;

export interface SurfaceHandle {
  navigate: SurfaceNavigate;
  panel: SurfacePanel | null;
  panelTabs?: ExperimentalPanelTabs | null;
}

const handles = new Map<string, SurfaceHandle[]>();
const listeners = new Set<() => void>();

function scopeKey(threadId: string | null): string {
  return threadId ?? "new-thread";
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function registerSurfaceHandle(
  threadId: string | null,
  handle: SurfaceHandle,
): () => void {
  const key = scopeKey(threadId);
  const stack = handles.get(key) ?? [];
  stack.push(handle);
  handles.set(key, stack);
  emit();
  return () => {
    if (handles.get(key) !== stack) return;
    const index = stack.indexOf(handle);
    if (index !== -1) stack.splice(index, 1);
    if (stack.length === 0) handles.delete(key);
    emit();
  };
}

export function getSurfaceHandle(threadId: string | null): SurfaceHandle | null {
  return handles.get(scopeKey(threadId))?.at(-1) ?? null;
}

function subscribeSurface(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSurfacePanelTabs(threadId: string | null): ExperimentalPanelTabs | null {
  return useSyncExternalStore(
    subscribeSurface,
    () => getSurfaceHandle(threadId)?.panelTabs ?? null,
    () => null,
  );
}
