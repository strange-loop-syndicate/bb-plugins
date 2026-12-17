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
            id: "proj_example",
            name: "Example App",
            kind: "standard",
            sources: [
              { id: "src_1", hostId: "host_1", path: "/srv/example-app", isDefault: true },
            ],
          },
        ]),
      },
      threads: {
        get: vi.fn(async () => overrides.thread ?? {
          id: "thr_1",
          projectId: "proj_example",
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
            path: "/srv/worktrees/example-app-feature",
          };
        }),
      },
    },
  } as unknown as Parameters<typeof resolveThreadRoots>[0];
}

describe("resolveThreadRoots", () => {
  it("resolves thread storage on top and thread workspace on bottom", async () => {
    const bb = makeBb();
    const result = await resolveThreadRoots(bb, { threadId: "thr_1", projectId: "proj_example" });

    expect(result.threadError).toBeNull();
    expect(result.projectError).toBeNull();
    expect(result.threadLabel).toBe("Investigate split view");
    expect(result.projectLabel).toBe("Example App");
    expect(result.threadRoot).toMatchObject({
      kind: "thread-storage",
      threadId: "thr_1",
      hostId: "host_1",
      rootPath: "/srv/thread-storage/thr_1",
      rootName: "thr_1",
    });
    expect(result.projectRoot).toMatchObject({
      kind: "workspace",
      threadId: "thr_1",
      environmentId: "env_1",
      projectId: "proj_example",
      hostId: "host_1",
      rootPath: "/srv/worktrees/example-app-feature",
      rootName: "example-app-feature",
    });
  });

  it("falls back to the project's default source when the thread has no environment", async () => {
    const bb = makeBb({
      thread: {
        id: "thr_2",
        projectId: "proj_example",
        environmentId: null,
        title: "No env thread",
        titleFallback: null,
      },
    });
    const result = await resolveThreadRoots(bb, { threadId: "thr_2", projectId: "proj_example" });

    expect(result.threadRoot?.kind).toBe("thread-storage");
    expect(result.projectRoot).toMatchObject({
      kind: "host",
      threadId: "thr_2",
      environmentId: null,
      projectId: "proj_example",
      rootPath: "/srv/example-app",
    });
    expect(result.projectError).toBeNull();
  });

  it("isolates thread storage errors so the project tree still loads", async () => {
    const bb = makeBb({
      storage: new Error("storage unavailable"),
    });
    const result = await resolveThreadRoots(bb, { threadId: "thr_1", projectId: "proj_example" });

    expect(result.threadRoot).toBeNull();
    expect(result.threadError).toBe("storage unavailable");
    expect(result.projectRoot?.rootPath).toBe("/srv/worktrees/example-app-feature");
    expect(result.projectError).toBeNull();
  });

  it("resolves only the project root on New Thread or project pages", async () => {
    const bb = makeBb();
    const result = await resolveThreadRoots(bb, { threadId: null, projectId: "proj_example" });

    expect(result.threadRoot).toBeNull();
    expect(result.projectRoot).toMatchObject({
      kind: "host",
      projectId: "proj_example",
      rootPath: "/srv/example-app",
    });
    expect(result.projectLabel).toBe("Example App");
  });

  it("returns null roots when neither thread nor project is selected", async () => {
    const bb = makeBb();
    const result = await resolveThreadRoots(bb, { threadId: null, projectId: null });

    expect(result.threadRoot).toBeNull();
    expect(result.projectRoot).toBeNull();
  });
});
