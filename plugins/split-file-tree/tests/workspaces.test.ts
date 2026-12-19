import { describe, expect, it, vi } from "vitest";
import { resolveThreadRoots } from "../src/workspaces";

function makeBb(overrides: Partial<{
  projects: unknown[];
  thread: Record<string, unknown>;
  storage: { hostId: string; storageRootPath: string } | Error;
  environment: Record<string, unknown> | Error;
}> = {}) {
  return {
    log: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    },
    sdk: {
      projects: {
        list: vi.fn(async () => overrides.projects ?? [
          {
            id: "proj_ops",
            name: "Ops",
            kind: "standard",
            sources: [
              { id: "src_1", hostId: "host_1", path: "/srv/workspace", isDefault: true },
            ],
          },
        ]),
      },
      threads: {
        get: vi.fn(async () => overrides.thread ?? {
          id: "thr_1",
          projectId: "proj_ops",
          environmentId: "env_1",
          title: "Investigate split view",
          titleFallback: null,
        }),
        storageLocation: vi.fn(async () => {
          if (overrides.storage instanceof Error) throw overrides.storage;
          return overrides.storage ?? {
            hostId: "host_1",
            storageRootPath: "/srv/thread-storage/thr_1",
          };
        }),
      },
      environments: {
        get: vi.fn(async () => {
          if (overrides.environment instanceof Error) throw overrides.environment;
          return overrides.environment ?? {
            id: "env_1",
            hostId: "host_1",
            path: "/srv/workspace",
          };
        }),
      },
    },
  } as unknown as Parameters<typeof resolveThreadRoots>[0];
}

describe("resolveThreadRoots", () => {
  it("shows the project source folder (not a worktree) on bottom when a thread runs in a worktree", async () => {
    const bb = makeBb({
      environment: {
        id: "env_wt",
        hostId: "host_1",
        path: "/srv/workspace/.worktrees/feature-branch",
      },
    });
    const result = await resolveThreadRoots(bb, { threadId: "thr_1", projectId: "proj_ops" });

    expect(result.threadError).toBeNull();
    expect(result.projectError).toBeNull();
    expect(result.projectLabel).toBe("Ops");
    expect(result.threadRoot).toMatchObject({
      kind: "thread-storage",
      threadId: "thr_1",
      rootPath: "/srv/thread-storage/thr_1",
    });
    expect(result.projectRoot).toMatchObject({
      kind: "host",
      threadId: "thr_1",
      environmentId: null,
      projectId: "proj_ops",
      hostId: "host_1",
      rootPath: "/srv/workspace",
      rootName: "workspace",
    });
  });

  it("uses kind workspace when the thread environment matches the project source path", async () => {
    const bb = makeBb();
    const result = await resolveThreadRoots(bb, { threadId: "thr_1", projectId: "proj_ops" });

    expect(result.projectRoot).toMatchObject({
      kind: "workspace",
      threadId: "thr_1",
      environmentId: "env_1",
      projectId: "proj_ops",
      hostId: "host_1",
      rootPath: "/srv/workspace",
      rootName: "workspace",
    });
  });

  it("falls back to the thread environment when the project has no sources", async () => {
    const bb = makeBb({
      projects: [{ id: "proj_personal", name: "Personal", kind: "personal", sources: [] }],
      thread: {
        id: "thr_2",
        projectId: "proj_personal",
        environmentId: "env_personal",
        title: "Scratch",
        titleFallback: null,
      },
      environment: {
        id: "env_personal",
        hostId: "host_1",
        path: "/srv/personal",
      },
    });
    const result = await resolveThreadRoots(bb, { threadId: "thr_2", projectId: "proj_personal" });

    expect(result.projectRoot).toMatchObject({
      kind: "workspace",
      environmentId: "env_personal",
      rootPath: "/srv/personal",
    });
  });

  it("isolates thread storage errors so the project tree still loads", async () => {
    const bb = makeBb({
      storage: new Error("storage unavailable"),
    });
    const result = await resolveThreadRoots(bb, { threadId: "thr_1", projectId: "proj_ops" });

    expect(result.threadRoot).toBeNull();
    expect(result.threadError).toBe("storage unavailable");
    expect(result.projectRoot?.rootPath).toBe("/srv/workspace");
    expect(result.projectError).toBeNull();
  });

  it("resolves only the project root on New Thread or project pages", async () => {
    const bb = makeBb();
    const result = await resolveThreadRoots(bb, { threadId: null, projectId: "proj_ops" });

    expect(result.threadRoot).toBeNull();
    expect(result.projectRoot).toMatchObject({
      kind: "host",
      projectId: "proj_ops",
      rootPath: "/srv/workspace",
    });
    expect(result.projectLabel).toBe("Ops");
  });

  it("returns null roots when neither thread nor project is selected", async () => {
    const bb = makeBb();
    const result = await resolveThreadRoots(bb, { threadId: null, projectId: null });

    expect(result.threadRoot).toBeNull();
    expect(result.projectRoot).toBeNull();
    expect(result.homeRoot).toBeNull();
  });

  it("resolves the active host home folder as the third root", async () => {
    const bb = makeBb();
    const getHome = vi.fn(async () => "/Users/claude");
    const result = await resolveThreadRoots(
      bb,
      { threadId: "thr_1", projectId: "proj_ops" },
      getHome,
    );

    expect(getHome).toHaveBeenCalledWith("host_1");
    expect(result.homeError).toBeNull();
    expect(result.homeLabel).toBe("claude");
    expect(result.homeRoot).toMatchObject({
      kind: "host",
      threadId: "thr_1",
      environmentId: null,
      projectId: "proj_ops",
      hostId: "host_1",
      rootPath: "/Users/claude",
      rootName: "claude",
    });
  });

  it("falls back to a connected persistent host for Home when no thread or project is open", async () => {
    const bb = makeBb();
    (bb.sdk as unknown as Record<string, unknown>).hosts = {
      list: vi.fn(async () => [
        { id: "host_off", status: "disconnected", type: "persistent" },
        { id: "host_live", status: "connected", type: "persistent" },
      ]),
    };
    const getHome = vi.fn(async () => "/home/dev");
    const result = await resolveThreadRoots(
      bb,
      { threadId: null, projectId: null },
      getHome,
    );

    expect(getHome).toHaveBeenCalledWith("host_live");
    expect(result.homeRoot).toMatchObject({
      kind: "host",
      hostId: "host_live",
      rootPath: "/home/dev",
      rootName: "dev",
    });
    expect(result.homeLabel).toBe("dev");
  });

  it("isolates home folder resolution errors so thread and project trees still load", async () => {
    const bb = makeBb();
    const getHome = vi.fn(async () => {
      throw new Error("host offline");
    });
    const result = await resolveThreadRoots(
      bb,
      { threadId: "thr_1", projectId: "proj_ops" },
      getHome,
    );

    expect(result.homeRoot).toBeNull();
    expect(result.homeError).toBe("host offline");
    expect(result.threadRoot?.rootPath).toBe("/srv/thread-storage/thr_1");
    expect(result.projectRoot?.rootPath).toBe("/srv/workspace");
  });
});
