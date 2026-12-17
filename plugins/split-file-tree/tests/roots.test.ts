import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearRootsForTests,
  hydrateRoots,
  registerRoot,
  resolveRoot,
  type RootKvStore,
} from "../src/roots";

function createMemoryKv(): RootKvStore & { store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  return {
    store,
    async get<T>(key: string) {
      return store.get(key) as T | undefined;
    },
    async set(key: string, value: unknown) {
      store.set(key, value);
    },
  };
}

describe("roots persistence", () => {
  afterEach(() => {
    vi.useRealTimers();
    clearRootsForTests();
  });

  it("produces deterministic rootIds and restores them from KV after reload", async () => {
    vi.useFakeTimers();
    const kv = createMemoryKv();
    await hydrateRoots(kv);

    const id = registerRoot("host-1", "/Users/claude/work/workspace");
    expect(resolveRoot(id)).toEqual({
      hostId: "host-1",
      rootPath: "/Users/claude/work/workspace",
    });

    await vi.advanceTimersByTimeAsync(100);
    expect(kv.store.size).toBe(1);

    // Simulate plugin reload wiping in-memory maps.
    clearRootsForTests();
    expect(resolveRoot(id)).toBeUndefined();

    await hydrateRoots(kv);
    expect(resolveRoot(id)).toEqual({
      hostId: "host-1",
      rootPath: "/Users/claude/work/workspace",
    });
    expect(registerRoot("host-1", "/Users/claude/work/workspace")).toBe(id);
  });
});
