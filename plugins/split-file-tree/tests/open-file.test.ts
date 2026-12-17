import { describe, expect, it, vi } from "vitest";
import type { Workspace } from "../contract";
import {
  buildEditorPluginTab,
  buildLiveFileTarget,
  openInBuiltInPreview,
  openInEditorPlugin,
  PREVIEW_OPENER_ID,
} from "../lib/open-file";

const threadWorkspace: Workspace = {
  kind: "thread-storage",
  threadId: "thr_1",
  environmentId: "env_1",
  projectId: "proj_1",
  hostId: "host_1",
  rootPath: "/srv/thread-storage/thr_1",
  rootName: "thr_1",
  rootId: "root_thread",
};

const projectWorkspace: Workspace = {
  kind: "workspace",
  threadId: "thr_1",
  environmentId: "env_1",
  projectId: "proj_1",
  hostId: "host_1",
  rootPath: "/srv/projects/example",
  rootName: "example",
  rootId: "root_project",
};

const hostWorkspace: Workspace = {
  kind: "host",
  threadId: "thr_1",
  environmentId: null,
  projectId: "proj_1",
  hostId: "host_1",
  rootPath: "/srv/projects/example",
  rootName: "example",
  rootId: "root_host",
};

describe("buildLiveFileTarget & openInBuiltInPreview", () => {
  it("builds typed targets for thread-storage, workspace, and host roots", () => {
    expect(buildLiveFileTarget(threadWorkspace, "notes/plan.md")).toEqual({
      kind: "thread-storage",
      threadId: "thr_1",
      path: "notes/plan.md",
    });
    expect(buildLiveFileTarget(projectWorkspace, "src/index.ts")).toEqual({
      kind: "workspace",
      environmentId: "env_1",
      path: "src/index.ts",
    });
    expect(buildLiveFileTarget(hostWorkspace, "README.md")).toEqual({
      kind: "host",
      hostId: "host_1",
      path: "/srv/projects/example/README.md",
    });
  });

  it("opens built-in preview via our hidden opener id", () => {
    const experimental_openFilePreview = vi.fn(() => true);
    const navigate = { experimental_openFilePreview } as unknown as Parameters<
      typeof openInBuiltInPreview
    >[0];

    const opened = openInBuiltInPreview(navigate, threadWorkspace, "notes/plan.md");
    expect(opened).toBe(true);
    expect(experimental_openFilePreview).toHaveBeenCalledWith({
      target: { kind: "thread-storage", threadId: "thr_1", path: "notes/plan.md" },
      location: null,
      opener: PREVIEW_OPENER_ID,
    });
  });
});

describe("buildEditorPluginTab & openInEditorPlugin", () => {
  const monacoOpener = {
    pluginId: "monaco-editor",
    pluginName: "File Editor",
    openerId: "monaco",
    title: "File Editor",
    extensions: ["md", "ts"],
    filenames: [],
  };

  it("builds a BB plugin-panel tab matching file-opener conventions", () => {
    const tab = buildEditorPluginTab(projectWorkspace, "src/app.ts", monacoOpener);
    expect(tab).toMatchObject({
      kind: "plugin-panel",
      pluginId: "monaco-editor",
      actionId: "file-opener:monaco",
      title: "app.ts",
      fileOpenerOwner: {
        kind: "workspace-file-preview",
        threadId: "thr_1",
        environmentId: "env_1",
        projectId: "proj_1",
        tab: {
          path: "src/app.ts",
          lineRange: null,
          source: { kind: "working-tree" },
          statusLabel: null,
        },
      },
    });
  });

  it("adds the editor tab, retries once on 409 revision conflict, and selects it", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ revision: 3, tabs: [] })
      .mockResolvedValueOnce({ revision: 4, tabs: [] });
    const update = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("conflict"), { status: 409 }))
      .mockResolvedValueOnce({ revision: 5, tabs: [] });
    const selectTab = vi.fn(() => true);

    const result = await openInEditorPlugin({
      sdk: { threads: { tabs: { get, update } } } as unknown as Parameters<
        typeof openInEditorPlugin
      >[0]["sdk"],
      panel: { selectTab } as unknown as Parameters<typeof openInEditorPlugin>[0]["panel"],
      threadId: "thr_1",
      workspace: threadWorkspace,
      relativePath: "notes.md",
      opener: monacoOpener,
      selectTimeoutMs: 50,
    });

    expect(result).toEqual({ ok: true });
    expect(update).toHaveBeenCalledTimes(2);
    expect(selectTab).toHaveBeenCalledTimes(1);
  });

  it("does not duplicate an already-open editor tab", async () => {
    const existing = buildEditorPluginTab(projectWorkspace, "src/app.ts", monacoOpener);
    const get = vi.fn().mockResolvedValue({ revision: 2, tabs: [existing] });
    const update = vi.fn();
    const selectTab = vi.fn(() => true);

    const result = await openInEditorPlugin({
      sdk: { threads: { tabs: { get, update } } } as unknown as Parameters<
        typeof openInEditorPlugin
      >[0]["sdk"],
      panel: { selectTab } as unknown as Parameters<typeof openInEditorPlugin>[0]["panel"],
      threadId: "thr_1",
      workspace: projectWorkspace,
      relativePath: "src/app.ts",
      opener: monacoOpener,
      selectTimeoutMs: 50,
    });

    expect(result).toEqual({ ok: true });
    expect(update).not.toHaveBeenCalled();
    expect(selectTab).toHaveBeenCalledWith(existing.id);
  });

  it("refuses gracefully when no thread is open", async () => {
    const result = await openInEditorPlugin({
      sdk: { threads: { tabs: { get: vi.fn(), update: vi.fn() } } } as unknown as Parameters<
        typeof openInEditorPlugin
      >[0]["sdk"],
      panel: null,
      threadId: null,
      workspace: hostWorkspace,
      relativePath: "README.md",
      opener: monacoOpener,
    });
    expect(result.ok).toBe(false);
  });
});
