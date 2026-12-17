// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  EXPANDED_STORAGE_KEY,
  expandedScopeKey,
  readExpandedPaths,
  writeExpandedPaths,
} from "../lib/expanded-store";

describe("expanded-store", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps expanded folders separate per thread even for the same project root", () => {
    const threadAKey = expandedScopeKey({
      threadId: "thr_a",
      sectionId: "project",
      hostId: "host_1",
      rootPath: "/srv/workspace",
    });
    const threadBKey = expandedScopeKey({
      threadId: "thr_b",
      sectionId: "project",
      hostId: "host_1",
      rootPath: "/srv/workspace",
    });

    writeExpandedPaths(threadAKey, new Set(["", "src", "src/components"]));
    writeExpandedPaths(threadBKey, new Set(["", "docs"]));

    expect([...readExpandedPaths(threadAKey)]).toEqual(["", "src", "src/components"]);
    expect([...readExpandedPaths(threadBKey)]).toEqual(["", "docs"]);
  });

  it("removes the entry when only root remains expanded and always includes root on read", () => {
    const key = expandedScopeKey({
      threadId: "thr_a",
      sectionId: "thread",
      hostId: "host_1",
      rootPath: "/srv/thread-storage/thr_a",
    });

    writeExpandedPaths(key, new Set(["", "notes"]));
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? "{}")[key]).toEqual(["notes"]);

    writeExpandedPaths(key, new Set([""]));
    expect(JSON.parse(localStorage.getItem(EXPANDED_STORAGE_KEY) ?? "{}")[key]).toBeUndefined();
    expect([...readExpandedPaths(key)]).toEqual([""]);
  });
});
