import { describe, expect, it } from "vitest";
import type { ExperimentalPanelTabs } from "@get-bb/plugin-sdk/app";
import type { ThreadRoots } from "../contract";
import { formatCompactParentPath } from "../components/FileTreeSearch";
import {
  ancestorDirectoriesOf,
  extractActiveFileFromTabs,
  relativePathWithinRoot,
  resolveRevealTarget,
} from "../lib/reveal-file";

const sampleRoots: ThreadRoots = {
  threadRoot: {
    kind: "thread-storage",
    threadId: "thr_1",
    environmentId: "env_1",
    projectId: "proj_1",
    hostId: "host_1",
    rootPath: "/Users/claude/.bb-machines/bb/thread-storage/thr_1",
    rootName: "thr_1",
    rootId: "root_thr",
  },
  projectRoot: {
    kind: "host",
    threadId: "thr_1",
    environmentId: null,
    projectId: "proj_1",
    hostId: "host_1",
    rootPath: "/Users/claude/work/clients/r2h",
    rootName: "r2h",
    rootId: "root_proj",
  },
  homeRoot: {
    kind: "host",
    threadId: "thr_1",
    environmentId: null,
    projectId: "proj_1",
    hostId: "host_1",
    rootPath: "/Users/claude",
    rootName: "claude",
    rootId: "root_home",
  },
  environmentPath: "/Users/claude/work/clients/r2h/.worktrees/seo",
  threadLabel: "SEO",
  projectLabel: "Right2Hope",
  homeLabel: "claude",
  threadError: null,
  projectError: null,
  homeError: null,
};

describe("reveal-file", () => {
  it("extracts active file references from built-in preview and plugin editor tabs", () => {
    const builtInWorkspace: ExperimentalPanelTabs = {
      open: true,
      selectedKey: "workspace-file-preview:docs%2FREADME.md:env_1",
      tabs: [
        {
          key: "workspace-file-preview:docs%2FREADME.md:env_1",
          title: "README.md",
          status: null,
          closable: true,
          detail: { kind: "file", path: "docs/README.md" },
        },
      ],
    };
    expect(extractActiveFileFromTabs(builtInWorkspace)).toEqual({
      kind: "workspace",
      path: "docs/README.md",
    });

    const pluginEditor: ExperimentalPanelTabs = {
      open: true,
      selectedKey: "plugin-panel:md-editor",
      tabs: [
        {
          key: "plugin-panel:md-editor",
          title: "handover.json",
          status: null,
          closable: true,
          detail: {
            kind: "plugin",
            pluginId: "monaco-editor",
            tab: { id: "file-opener:monaco", context: { kind: "thread" }, availability: "action" },
            params: {
              path: "handover.json",
              source: { kind: "thread-storage", threadId: "thr_1" },
            },
          },
        },
      ],
    };
    expect(extractActiveFileFromTabs(pluginEditor)).toEqual({
      kind: "thread-storage",
      path: "handover.json",
    });

    expect(
      extractActiveFileFromTabs({
        open: false,
        selectedKey: builtInWorkspace.selectedKey,
        tabs: builtInWorkspace.tabs,
      }),
    ).toBeNull();

    expect(
      extractActiveFileFromTabs({
        open: true,
        selectedKey: "browser:1",
        tabs: [
          {
            key: "browser:1",
            title: "Browser",
            status: null,
            closable: true,
            detail: { kind: "browser", url: "https://example.com" },
          },
        ],
      }),
    ).toBeNull();
  });

  it("routes thread-storage to panel 1, project/worktree files to panel 2, and other home files to panel 3", () => {
    expect(
      resolveRevealTarget({ kind: "thread-storage", path: "ranks-dec.csv" }, sampleRoots),
    ).toEqual({
      sectionId: "thread",
      relativePath: "ranks-dec.csv",
    });

    // Worktree workspace file resolves inside Project root (2nd panel).
    expect(
      resolveRevealTarget(
        { kind: "workspace", path: "docs/seo/README.md" },
        sampleRoots,
      ),
    ).toEqual({
      sectionId: "project",
      relativePath: ".worktrees/seo/docs/seo/README.md",
    });

    // Host file inside thread storage goes to 1st panel, not 3rd panel.
    expect(
      resolveRevealTarget(
        {
          kind: "host",
          path: "/Users/claude/.bb-machines/bb/thread-storage/thr_1/handover.json",
        },
        sampleRoots,
      ),
    ).toEqual({
      sectionId: "thread",
      relativePath: "handover.json",
    });

    // Host file inside project goes to 2nd panel, not 3rd panel.
    expect(
      resolveRevealTarget(
        { kind: "host", path: "/Users/claude/work/clients/r2h/docs/seo/README.md" },
        sampleRoots,
      ),
    ).toEqual({
      sectionId: "project",
      relativePath: "docs/seo/README.md",
    });

    // Other file under Home goes to 3rd panel.
    expect(
      resolveRevealTarget({ kind: "host", path: "/Users/claude/work/system/AGENTS.md" }, sampleRoots),
    ).toEqual({
      sectionId: "home",
      relativePath: "work/system/AGENTS.md",
    });

    // File outside all roots cannot be revealed.
    expect(resolveRevealTarget({ kind: "host", path: "/etc/hosts" }, sampleRoots)).toBeNull();
  });

  it("checks path boundaries cleanly and computes ancestors", () => {
    expect(relativePathWithinRoot("/Users/claude/work2/a.md", "/Users/claude/work")).toBeNull();
    expect(ancestorDirectoriesOf("docs/seo/v1/README.md")).toEqual([
      "",
      "docs",
      "docs/seo",
      "docs/seo/v1",
    ]);
    expect(ancestorDirectoriesOf("docs/seo", true)).toEqual(["", "docs", "docs/seo"]);
  });

  it("formats long parent paths by keeping the trailing differentiating segments", () => {
    expect(formatCompactParentPath("docs/seo")).toBe("docs/seo");
    const compact = formatCompactParentPath("agent-system-build/M-937/drafts/the-grid");
    expect(compact.startsWith("…/")).toBe(true);
    expect(compact.endsWith("drafts/the-grid")).toBe(true);
  });
});
