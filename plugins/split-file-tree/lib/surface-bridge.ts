import type { experimental_useAppPanel, useBbNavigate } from "@get-bb/plugin-sdk/app";

export type SurfaceNavigate = ReturnType<typeof useBbNavigate>;
export type SurfacePanel = ReturnType<typeof experimental_useAppPanel>;

export interface SurfaceHandle {
  navigate: SurfaceNavigate;
  panel: SurfacePanel | null;
}

const handles = new Map<string, SurfaceHandle[]>();

function scopeKey(threadId: string | null): string {
  return threadId ?? "new-thread";
}

export function registerSurfaceHandle(
  threadId: string | null,
  handle: SurfaceHandle,
): () => void {
  const key = scopeKey(threadId);
  const stack = handles.get(key) ?? [];
  stack.push(handle);
  handles.set(key, stack);
  return () => {
    if (handles.get(key) !== stack) return;
    const index = stack.indexOf(handle);
    if (index !== -1) stack.splice(index, 1);
    if (stack.length === 0) handles.delete(key);
  };
}

export function getSurfaceHandle(threadId: string | null): SurfaceHandle | null {
  return handles.get(scopeKey(threadId))?.at(-1) ?? null;
}
