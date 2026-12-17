let pendingFocus = false;
const listeners = new Set<() => void>();

export function requestSearchFocus(): void {
  if (listeners.size === 0) {
    pendingFocus = true;
    return;
  }
  for (const listener of listeners) listener();
}

export function subscribeSearchFocus(listener: () => void): () => void {
  listeners.add(listener);
  if (pendingFocus) {
    pendingFocus = false;
    listener();
  }
  return () => {
    listeners.delete(listener);
  };
}
