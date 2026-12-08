// The todo request being written, if any. The message or selection menu
// opens it and the app-wide overlay shows its note card, so the two share this small store.
import type { PluginComposerApi } from "@get-bb/plugin-sdk/app";
import type { TodoRequestPart } from "../shared/request";

export interface PendingRequest {
  threadId: string;
  messageSeq: number;
  role: "assistant" | "user";
  /** The whole message, or the passage the user selected in it. */
  part: TodoRequestPart;
  quote: string;
  /** The composer of the message's thread, where the pill goes. */
  composer: PluginComposerApi;
}

let current: PendingRequest | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export const requestStore = {
  getSnapshot: (): PendingRequest | null => current,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  open(request: PendingRequest): void {
    current = request;
    emit();
  },
  close(): void {
    if (current === null) return;
    current = null;
    emit();
  },
};
