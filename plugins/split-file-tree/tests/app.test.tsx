// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const contextState = {
  threadId: "thr_alpha" as string | null,
  projectId: "proj_alpha" as string | null,
};

const settingsState: Record<string, unknown> = {
  openByDefault: true,
  showSkipped: false,
  showTitleBarButton: true,
  showThreadHeaderButton: true,
  showNewThreadButton: true,
  showSidebarFooterButton: true,
};

let storedDefaultEditor = "";

const rpcCall = vi.fn();
const tabsGet = vi.fn();
const tabsUpdate = vi.fn();
const pluginsList = vi.fn();
const openFilePreview = vi.fn(() => true);
const selectTab = vi.fn(() => true);

vi.mock("@get-bb/plugin-sdk/app", () => ({
  definePluginApp: (factory: unknown) => factory,
  experimental_THREAD_ACTION_GROUPS: { open: "open" },
  useBbContext: () => ({ ...contextState }),
  useSettings: () => ({ values: { ...settingsState }, isLoading: false }),
  useBbNavigate: () => ({ experimental_openFilePreview: openFilePreview }),
  experimental_useAppPanel: () => ({ selectTab }),
  experimental_usePanelTabs: () => ({ open: false, selectedKey: null, tabs: [] }),
  useRpc: () => ({ call: rpcCall }),
  useRealtime: () => undefined,
  useRealtimeConnectionState: () => "disconnected",
  useSdk: () => ({
    plugins: { list: pluginsList },
    threads: { tabs: { get: tabsGet, update: tabsUpdate } },
    subscribe: () => () => undefined,
  }),
  experimental_usePluginId: () => "split-file-tree",
  experimental_copyToClipboard: vi.fn(async () => true),
  experimental_Icon: ({ name }: { name: string }) => <span data-icon={name} />,
}));

import pluginApp from "../app";
import { DefaultEditorSettings } from "../components/DefaultEditorSettings";
import { NewThreadFileTreeAction } from "../components/NewThreadFileTreeAction";
import { SplitFileTreeRail } from "../components/SplitFileTreeRail";
import { resetDefaultEditorForTests } from "../hooks/useDefaultEditor";
import { clearDirCacheForTests } from "../lib/dir-cache";
import { clearEditorPluginCacheForTests } from "../lib/editor-plugins";
import { resetShowHiddenForTests, SHOW_HIDDEN_STORAGE_KEY } from "../lib/hidden-files-state";
import { PREVIEW_OPENER_ID } from "../lib/open-file";
import { clearRootsCacheForTests } from "../lib/roots-cache";
import { registerSurfaceHandle } from "../lib/surface-bridge";

describe("SplitFileTreeRail", () => {
  let unregisterA: (() => void) | null = null;
  let unregisterB: (() => void) | null = null;

  beforeEach(() => {
    localStorage.clear();
    clearDirCacheForTests();
    clearRootsCacheForTests();
    clearEditorPluginCacheForTests();
    resetDefaultEditorForTests();
    resetShowHiddenForTests();
    vi.clearAllMocks();

    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    contextState.threadId = "thr_alpha";
    contextState.projectId = "proj_alpha";
    settingsState.showTitleBarButton = true;
    settingsState.showNewThreadButton = true;
    storedDefaultEditor = "";

    unregisterA = registerSurfaceHandle("thr_alpha", {
      navigate: { experimental_openFilePreview: openFilePreview } as never,
      panel: { selectTab } as never,
    });
    unregisterB = registerSurfaceHandle("thr_beta", {
      navigate: { experimental_openFilePreview: openFilePreview } as never,
      panel: { selectTab } as never,
    });

    pluginsList.mockResolvedValue({
      plugins: [
        {
          id: "monaco-editor",
          name: "File Editor",
          enabled: true,
          status: "running",
          app: { hasApp: true, bundle: { compatible: true, hash: "h1", jsUrl: "/monaco.js" } },
        },
        {
          id: "md-editor",
          name: "Markdown PRO",
          enabled: true,
          status: "running",
          app: { hasApp: true, bundle: { compatible: true, hash: "h2", jsUrl: "/md.js" } },
        },
      ],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const href = String(url);
        if (href.includes("monaco")) {
          return new Response(
            `e.slots.fileOpener({id:"monaco",title:"File Editor",extensions:["md","ts"],component:C})`,
          );
        }
        return new Response(
          `e.slots.fileOpener({id:"md-pro",title:"Markdown PRO",extensions:["md"],component:M})`,
        );
      }),
    );

    tabsGet.mockResolvedValue({ revision: 1, tabs: [] });
    tabsUpdate.mockResolvedValue({ revision: 2, tabs: [] });

    rpcCall.mockImplementation(async (method: string, input: Record<string, unknown>) => {
      if (method === "threadRoots") {
        if (input.threadId === "thr_alpha") {
          return {
            threadRoot: {
              kind: "thread-storage",
              threadId: "thr_alpha",
              environmentId: "env_alpha",
              projectId: "proj_alpha",
              hostId: "host_1",
              rootPath: "/srv/thread-storage/thr_alpha",
              rootName: "thr_alpha",
              rootId: "root_thr_alpha",
            },
            projectRoot: {
              kind: "workspace",
              threadId: "thr_alpha",
              environmentId: "env_alpha",
              projectId: "proj_alpha",
              hostId: "host_1",
              rootPath: "/srv/alpha",
              rootName: "alpha",
              rootId: "root_proj_alpha",
            },
            homeRoot: {
              kind: "host",
              threadId: "thr_alpha",
              environmentId: null,
              projectId: "proj_alpha",
              hostId: "host_1",
              rootPath: "/Users/claude",
              rootName: "claude",
              rootId: "root_home_1",
            },
            threadLabel: "Alpha task",
            projectLabel: "Alpha Project",
            homeLabel: "claude",
            threadError: null,
            projectError: null,
            homeError: null,
          };
        }
        return {
          threadRoot: {
            kind: "thread-storage",
            threadId: "thr_beta",
            environmentId: "env_beta",
            projectId: "proj_beta",
            hostId: "host_1",
            rootPath: "/srv/thread-storage/thr_beta",
            rootName: "thr_beta",
            rootId: "root_thr_beta",
          },
          projectRoot: {
            kind: "workspace",
            threadId: "thr_beta",
            environmentId: "env_beta",
            projectId: "proj_beta",
            hostId: "host_1",
            rootPath: "/srv/beta",
            rootName: "beta",
            rootId: "root_proj_beta",
          },
          homeRoot: {
            kind: "host",
            threadId: "thr_beta",
            environmentId: null,
            projectId: "proj_beta",
            hostId: "host_1",
            rootPath: "/Users/claude",
            rootName: "claude",
            rootId: "root_home_1",
          },
          threadLabel: "Beta task",
          projectLabel: "Beta Project",
          homeLabel: "claude",
          threadError: null,
          projectError: null,
          homeError: null,
        };
      }
      if (method === "searchFiles") {
        return {
          hits: [
            {
              section: "thread",
              rootId: "root_thr_alpha",
              name: "notes.md",
              relativePath: "notes.md",
              kind: "file",
            },
            {
              section: "project",
              rootId: "root_proj_alpha",
              name: "src",
              relativePath: "src",
              kind: "directory",
            },
            {
              section: "project",
              rootId: "root_proj_alpha",
              name: "index.ts",
              relativePath: "src/index.ts",
              kind: "file",
            },
            {
              section: "home",
              rootId: "root_home_1",
              name: "AGENTS.md",
              relativePath: "work/AGENTS.md",
              kind: "file",
            },
          ],
        };
      }
      if (method === "getDefaultEditor") {
        return { defaultEditor: storedDefaultEditor };
      }
      if (method === "setDefaultEditor") {
        storedDefaultEditor = String(input.defaultEditor ?? "").trim();
        return { defaultEditor: storedDefaultEditor };
      }
      if (method === "listDir") {
        if (input.rootId === "root_thr_alpha") {
          return { entries: [{ name: "notes.md", relativePath: "notes.md", kind: "file" }] };
        }
        if (input.rootId === "root_proj_alpha") {
          if (input.relativePath === "src") {
            return { entries: [{ name: "nested.ts", relativePath: "src/nested.ts", kind: "file" }] };
          }
          return {
            entries: [
              { name: "src", relativePath: "src", kind: "directory" },
              { name: "index.ts", relativePath: "index.ts", kind: "file" },
            ],
          };
        }
        if (input.rootId === "root_thr_beta") {
          return { entries: [{ name: "beta-plan.md", relativePath: "beta-plan.md", kind: "file" }] };
        }
        if (input.rootId === "root_proj_beta") {
          return { entries: [{ name: "server.ts", relativePath: "server.ts", kind: "file" }] };
        }
        if (input.rootId === "root_home_1") {
          return { entries: [{ name: "AGENTS.md", relativePath: "AGENTS.md", kind: "file" }] };
        }
      }
      return { entries: [] };
    });
  });

  afterEach(() => {
    unregisterA?.();
    unregisterB?.();
    vi.unstubAllGlobals();
    cleanup();
  });

  it("renders Thread without thread title subtitle, opens preview on click, and follows thread switches", async () => {
    const { rerender } = render(<SplitFileTreeRail />);

    const threadFile = await screen.findByRole("button", { name: "notes.md" });
    const projectFile = await screen.findByRole("button", { name: "index.ts" });

    expect(screen.getByText("notes.md").className).toContain("whitespace-nowrap");
    expect(screen.getByText("notes.md").className).not.toContain("truncate");

    expect(screen.queryByText("Alpha task")).toBeNull();
    expect(screen.getByText("Alpha Project")).toBeTruthy();
    expect(screen.getByRole("separator", { name: /Resize thread and project panels/i })).toBeTruthy();

    fireEvent.click(threadFile);
    expect(openFilePreview).toHaveBeenCalledWith({
      target: { kind: "thread-storage", threadId: "thr_alpha", path: "notes.md" },
      location: null,
      opener: PREVIEW_OPENER_ID,
    });

    fireEvent.click(projectFile);
    expect(openFilePreview).toHaveBeenCalledWith({
      target: { kind: "workspace", environmentId: "env_alpha", path: "index.ts" },
      location: null,
      opener: PREVIEW_OPENER_ID,
    });

    contextState.threadId = "thr_beta";
    contextState.projectId = "proj_beta";
    rerender(<SplitFileTreeRail />);

    expect(await screen.findByRole("button", { name: "beta-plan.md" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "server.ts" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "notes.md" })).toBeNull();
  });

  it("collapses and expands panels when their headers are clicked", async () => {
    render(<SplitFileTreeRail />);
    expect(await screen.findByRole("button", { name: "notes.md" })).toBeTruthy();

    const threadHeader = screen.getByRole("button", { name: "Thread" });
    fireEvent.click(threadHeader);

    expect(threadHeader.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "notes.md" })).toBeNull();
    expect(screen.getByRole("button", { name: "index.ts" })).toBeTruthy();
    expect(screen.queryByRole("separator", { name: /Resize thread and project panels/i })).toBeNull();

    fireEvent.click(threadHeader);
    expect(threadHeader.getAttribute("aria-expanded")).toBe("true");
    expect(await screen.findByRole("button", { name: "notes.md" })).toBeTruthy();
  });

  it("searches across both panels and opens preview on click", async () => {
    render(<SplitFileTreeRail />);
    await screen.findByRole("button", { name: "notes.md" });

    const searchInput = screen.getByRole("textbox", { name: "Search files" });
    fireEvent.change(searchInput, { target: { value: "index" } });

    const projectHit = await screen.findByRole("option", { name: /index\.ts/i });
    fireEvent.click(projectHit);

    expect(openFilePreview).toHaveBeenCalledWith({
      target: { kind: "workspace", environmentId: "env_alpha", path: "src/index.ts" },
      location: null,
      opener: PREVIEW_OPENER_ID,
    });
  });

  it("shows available editor plugins on right-click and opens the file in the chosen editor", async () => {
    render(<SplitFileTreeRail />);

    const mdFile = await screen.findByRole("button", { name: "notes.md" });
    fireEvent.contextMenu(mdFile);

    expect(await screen.findByText("Open in preview")).toBeTruthy();
    const mdProItem = await screen.findByText("Markdown PRO");
    expect(await screen.findByText("File Editor")).toBeTruthy();

    fireEvent.click(mdProItem);

    await waitFor(() => {
      expect(tabsUpdate).toHaveBeenCalledTimes(1);
    });
    const updateArg = tabsUpdate.mock.calls[0][0];
    expect(updateArg.threadId).toBe("thr_alpha");
    expect(updateArg.tabs[0]).toMatchObject({
      kind: "plugin-panel",
      pluginId: "md-editor",
      actionId: "file-opener:md-pro",
      title: "notes.md",
    });
    expect(selectTab).toHaveBeenCalledWith(updateArg.tabs[0].id);
  });

  it("hides the New Thread composer button when showNewThreadButton is false", () => {
    settingsState.showNewThreadButton = false;
    const { rerender } = render(<NewThreadFileTreeAction />);
    expect(screen.queryByRole("button", { name: "Show split file tree" })).toBeNull();

    settingsState.showNewThreadButton = true;
    rerender(<NewThreadFileTreeAction />);
    expect(screen.getByRole("button", { name: "Show split file tree" })).toBeTruthy();
  });

  it("memorizes expanded folders per thread across thread switches", async () => {
    const { rerender } = render(<SplitFileTreeRail />);

    const srcDir = await screen.findByRole("button", { name: "src" });
    fireEvent.click(srcDir);
    expect(await screen.findByRole("button", { name: "nested.ts" })).toBeTruthy();

    // Switch to thread beta, then back to thread alpha -> src stays expanded.
    contextState.threadId = "thr_beta";
    contextState.projectId = "proj_beta";
    rerender(<SplitFileTreeRail />);
    expect(await screen.findByRole("button", { name: "server.ts" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "nested.ts" })).toBeNull();

    contextState.threadId = "thr_alpha";
    contextState.projectId = "proj_alpha";
    rerender(<SplitFileTreeRail />);
    expect(await screen.findByRole("button", { name: "nested.ts" })).toBeTruthy();
  });

  it("registers every app slot with a unique id", () => {
    const seen = new Map<string, Set<string>>();
    const record = (slotType: string) => (def: { id: string }) => {
      const ids = seen.get(slotType) ?? new Set<string>();
      if (ids.has(def.id)) {
        throw new Error(`Duplicate ${slotType} id "${def.id}"`);
      }
      ids.add(def.id);
      seen.set(slotType, ids);
    };

    (pluginApp as unknown as (app: unknown) => void)({
      slots: {
        fileOpener: record("fileOpener"),
        experimental_appOverlay: record("appOverlay"),
        experimental_threadAction: record("threadAction"),
        sidebarFooterAction: record("sidebarFooterAction"),
        settingsSection: record("settingsSection"),
        commandPaletteAction: record("commandPaletteAction"),
      },
      composer: {
        customize: record("composerCustomize"),
      },
    });

    expect(seen.get("settingsSection")).toEqual(new Set(["default-editor"]));
    expect(seen.get("appOverlay")).toEqual(new Set(["split-file-tree"]));
  });

  it("opens the default editor via the row icon button and updates when changed in the selector", async () => {
    render(
      <>
        <SplitFileTreeRail />
        <DefaultEditorSettings />
      </>,
    );

    const defaultEditBtn = await screen.findByRole("button", {
      name: "Open notes.md with File Editor",
    });
    fireEvent.click(defaultEditBtn);

    await waitFor(() => {
      expect(tabsUpdate).toHaveBeenCalledTimes(1);
    });
    expect(openFilePreview).not.toHaveBeenCalled();
    expect(tabsUpdate.mock.calls[0][0].tabs[0]).toMatchObject({
      pluginId: "monaco-editor",
      actionId: "file-opener:monaco",
    });

    const select = await screen.findByRole("combobox", { name: "Default editor plugin" });
    await screen.findByRole("option", { name: "Markdown PRO (md-editor)" });
    fireEvent.change(select, { target: { value: "md-editor/md-pro" } });

    await waitFor(() => {
      expect(rpcCall).toHaveBeenCalledWith("setDefaultEditor", {
        defaultEditor: "md-editor/md-pro",
      });
    });

    const mdEditBtn = await screen.findByRole("button", {
      name: "Open notes.md with Markdown PRO",
    });
    fireEvent.click(mdEditBtn);

    await waitFor(() => {
      expect(tabsUpdate).toHaveBeenCalledTimes(2);
    });
    expect(tabsUpdate.mock.calls[1][0].tabs[0]).toMatchObject({
      pluginId: "md-editor",
      actionId: "file-opener:md-pro",
    });
  });

  it("renders cached folder contents immediately when switching threads without showing Loading, then revalidates", async () => {
    const { rerender } = render(<SplitFileTreeRail />);

    const srcDir = await screen.findByRole("button", { name: "src" });
    fireEvent.click(srcDir);
    expect(await screen.findByRole("button", { name: "nested.ts" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "notes.md" })).toBeTruthy();

    // Switch to thread beta and wait for it to load.
    contextState.threadId = "thr_beta";
    contextState.projectId = "proj_beta";
    rerender(<SplitFileTreeRail />);
    expect(await screen.findByRole("button", { name: "beta-plan.md" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "server.ts" })).toBeTruthy();

    // Defer subsequent threadRoots and listDir RPC calls to simulate slow network/host I/O.
    const pendingRoots: Array<(value: unknown) => void> = [];
    const pendingAlphaThreadList: Array<(value: unknown) => void> = [];
    const baseImpl = rpcCall.getMockImplementation()!;
    rpcCall.mockImplementation((method: string, input: Record<string, unknown>) => {
      if (method === "threadRoots") {
        return new Promise((resolve) => {
          pendingRoots.push(resolve);
        });
      }
      if (method === "listDir" && input.rootId === "root_thr_alpha") {
        return new Promise((resolve) => {
          pendingAlphaThreadList.push(resolve);
        });
      }
      if (method === "listDir") {
        return new Promise(() => undefined);
      }
      return baseImpl(method, input);
    });

    // Switch back to thread alpha: cached roots and folder contents render immediately.
    contextState.threadId = "thr_alpha";
    contextState.projectId = "proj_alpha";
    rerender(<SplitFileTreeRail />);

    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.getByRole("button", { name: "notes.md" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "index.ts" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "nested.ts" })).toBeTruthy();

    // Background revalidation updates entries without flashing Loading.
    await waitFor(() => {
      expect(pendingAlphaThreadList.length).toBeGreaterThan(0);
    });
    pendingAlphaThreadList[0]({
      entries: [
        { name: "notes.md", relativePath: "notes.md", kind: "file" },
        { name: "fresh.md", relativePath: "fresh.md", kind: "file" },
      ],
    });
    expect(await screen.findByRole("button", { name: "fresh.md" })).toBeTruthy();
    expect(screen.queryByText("Loading…")).toBeNull();

    // Switch to an unvisited thread in the same project: project panel stays cached, thread panel does not leak alpha files.
    contextState.threadId = "thr_gamma";
    contextState.projectId = "proj_alpha";
    rerender(<SplitFileTreeRail />);

    expect(screen.getByRole("button", { name: "index.ts" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "notes.md" })).toBeNull();
    expect(screen.getAllByText("Loading…")).toHaveLength(1);

    // Resolve any pending root promises so teardown stays clean.
    for (const resolve of pendingRoots) {
      resolve(await baseImpl("threadRoots", { threadId: "thr_alpha", projectId: "proj_alpha" }));
    }
  });

  it("renders cached children immediately when collapsing and re-expanding a folder", async () => {
    render(<SplitFileTreeRail />);

    const srcDir = await screen.findByRole("button", { name: "src" });
    fireEvent.click(srcDir);
    expect(await screen.findByRole("button", { name: "nested.ts" })).toBeTruthy();

    // Collapse src, then make listDir hang so only cached entries can appear synchronously.
    fireEvent.click(srcDir);
    expect(screen.queryByRole("button", { name: "nested.ts" })).toBeNull();

    const baseImpl = rpcCall.getMockImplementation()!;
    rpcCall.mockImplementation((method: string, input: Record<string, unknown>) => {
      if (method === "listDir" && input.relativePath === "src") {
        return new Promise(() => undefined);
      }
      return baseImpl(method, input);
    });

    fireEvent.click(srcDir);
    expect(screen.getByRole("button", { name: "nested.ts" })).toBeTruthy();
    expect(screen.queryByText("…")).toBeNull();
  });

  it("renders the Home panel as a third collapsible section and opens its files via host target", async () => {
    render(<SplitFileTreeRail />);

    const homeFile = await screen.findByRole("button", { name: "AGENTS.md" });
    expect(screen.getByText("claude")).toBeTruthy();
    expect(
      screen.getByRole("separator", { name: /Resize thread and project panels/i }),
    ).toBeTruthy();
    expect(
      screen.getByRole("separator", { name: /Resize project and home panels/i }),
    ).toBeTruthy();

    fireEvent.click(homeFile);
    expect(openFilePreview).toHaveBeenCalledWith({
      target: { kind: "host", hostId: "host_1", path: "/Users/claude/AGENTS.md" },
      location: null,
      opener: PREVIEW_OPENER_ID,
    });

    const homeHeader = screen.getByRole("button", { name: /Home/i });
    fireEvent.click(homeHeader);
    expect(homeHeader.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "AGENTS.md" })).toBeNull();
    expect(
      screen.queryByRole("separator", { name: /Resize project and home panels/i }),
    ).toBeNull();
    expect(
      screen.getByRole("separator", { name: /Resize thread and project panels/i }),
    ).toBeTruthy();
  });

  it("reveals the active side-panel file in its owning panel and expands ancestors", async () => {
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;

    // Register an active workspace file nested inside src/nested.ts.
    unregisterA?.();
    unregisterA = registerSurfaceHandle("thr_alpha", {
      navigate: { experimental_openFilePreview: openFilePreview } as never,
      panel: { selectTab } as never,
      panelTabs: {
        open: true,
        selectedKey: "workspace-file-preview:src%2Fnested.ts:env_alpha",
        tabs: [
          {
            key: "workspace-file-preview:src%2Fnested.ts:env_alpha",
            title: "nested.ts",
            status: null,
            closable: true,
            detail: { kind: "file", path: "src/nested.ts" },
          },
        ],
      },
    });

    render(<SplitFileTreeRail />);
    await screen.findByRole("button", { name: "index.ts" });

    // Collapse the Project panel to verify Reveal expands both the panel and ancestor folders.
    const projectHeader = screen.getByRole("button", { name: /Project/i });
    fireEvent.click(projectHeader);
    expect(screen.queryByRole("button", { name: "index.ts" })).toBeNull();

    const revealBtn = screen.getByRole("button", { name: "Reveal active file in tree" });
    fireEvent.click(revealBtn);

    expect(await screen.findByRole("button", { name: "nested.ts" })).toBeTruthy();
    await waitFor(() => {
      expect(scrollIntoView).toHaveBeenCalled();
    });
  });

  it("groups search results by panel, filters by scope, and reveals folder hits in the tree", async () => {
    render(<SplitFileTreeRail />);
    await screen.findByRole("button", { name: "index.ts" });

    const searchInput = screen.getByRole("textbox", { name: "Search files" });
    fireEvent.change(searchInput, { target: { value: "src" } });

    const folderHit = await screen.findByRole("option", { name: /^src$/i });
    expect(screen.getByRole("option", { name: /AGENTS\.md/i })).toBeTruthy();

    // Scope tab filters down to Home results.
    const homeTab = screen.getByRole("tab", { name: /Home/i });
    fireEvent.click(homeTab);
    expect(screen.getByRole("option", { name: /AGENTS\.md/i })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /^src$/i })).toBeNull();

    // Switch back to All and click the folder hit -> reveals src in tree while preserving search.
    fireEvent.click(screen.getByRole("tab", { name: /All/i }));
    fireEvent.click(await screen.findByRole("option", { name: /^src$/i }));

    expect(await screen.findByRole("button", { name: "nested.ts" })).toBeTruthy();
    expect((searchInput as HTMLInputElement).value).toBe("src");

    // Clicking "Back to search results" restores the previous results without re-typing.
    const backBtn = screen.getByRole("button", { name: /Back to search results/i });
    fireEvent.click(backBtn);
    expect(await screen.findByRole("option", { name: /AGENTS\.md/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect((searchInput as HTMLInputElement).value).toBe("");
  });

  it("centers the revealed file inside the panel scroll container even when parent dirs are cached", async () => {
    render(<SplitFileTreeRail />);

    // Warm the cache for src/nested.ts, then collapse src so nested.ts is unmounted while cached.
    const srcDir = await screen.findByRole("button", { name: "src" });
    fireEvent.click(srcDir);
    expect(await screen.findByRole("button", { name: "nested.ts" })).toBeTruthy();
    fireEvent.click(srcDir);
    expect(screen.queryByRole("button", { name: "nested.ts" })).toBeNull();

    // Open search and click "Reveal nested.ts in tree" — wait, use active side panel tab for src/nested.ts.
    unregisterA?.();
    unregisterA = registerSurfaceHandle("thr_alpha", {
      navigate: { experimental_openFilePreview: openFilePreview } as never,
      panel: { selectTab } as never,
      panelTabs: {
        open: true,
        selectedKey: "workspace-file-preview:src%2Fnested.ts:env_alpha",
        tabs: [
          {
            key: "workspace-file-preview:src%2Fnested.ts:env_alpha",
            title: "nested.ts",
            status: null,
            closable: true,
            detail: { kind: "file", path: "src/nested.ts" },
          },
        ],
      },
    });

    const projectSection = document.querySelector<HTMLElement>(
      '[data-split-tree-section="project"]',
    )!;
    const scrollContainer = projectSection.querySelector<HTMLElement>(".overflow-auto")!;
    Object.defineProperty(scrollContainer, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(scrollContainer, "scrollHeight", { configurable: true, value: 800 });
    scrollContainer.scrollTop = 0;
    scrollContainer.getBoundingClientRect = () =>
      ({ top: 100, bottom: 300, height: 200, left: 0, right: 240, width: 240, x: 0, y: 100, toJSON: () => ({}) }) as DOMRect;

    const revealBtn = await screen.findByRole("button", { name: "Reveal active file in tree" });
    fireEvent.click(revealBtn);

    const nestedRow = (await screen.findByRole("button", { name: "nested.ts" })).closest(
      "[data-tree-path]",
    ) as HTMLElement;
    nestedRow.getBoundingClientRect = () =>
      ({ top: 450, bottom: 474, height: 24, left: 0, right: 240, width: 240, x: 0, y: 450, toJSON: () => ({}) }) as DOMRect;

    // Trigger another re-render or let RAF run -> scrollTop should center row (450 - 100 - (200 - 24)/2 = 262).
    await waitFor(() => {
      expect(scrollContainer.scrollTop).toBe(262);
    });
  });

  it("toggles dot files and folders via the header button and persists the choice", async () => {
    const baseImpl = rpcCall.getMockImplementation()!;
    rpcCall.mockImplementation(async (method: string, input: Record<string, unknown>) => {
      if (method === "listDir" && input.rootId === "root_proj_alpha" && input.relativePath === "") {
        return {
          entries: input.showSkipped
            ? [
                { name: ".claude", relativePath: ".claude", kind: "directory" },
                { name: "src", relativePath: "src", kind: "directory" },
                { name: "index.ts", relativePath: "index.ts", kind: "file" },
              ]
            : [
                { name: "src", relativePath: "src", kind: "directory" },
                { name: "index.ts", relativePath: "index.ts", kind: "file" },
              ],
        };
      }
      return baseImpl(method, input);
    });

    render(<SplitFileTreeRail />);
    expect(await screen.findByRole("button", { name: "index.ts" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: ".claude" })).toBeNull();

    const showDotBtn = screen.getByRole("button", { name: "Show dot files and folders" });
    expect(showDotBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(showDotBtn);

    expect(await screen.findByRole("button", { name: ".claude" })).toBeTruthy();
    expect(localStorage.getItem(SHOW_HIDDEN_STORAGE_KEY)).toBe("1");

    const hideDotBtn = screen.getByRole("button", { name: "Hide dot files and folders" });
    expect(hideDotBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(hideDotBtn);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: ".claude" })).toBeNull();
    });
    expect(localStorage.getItem(SHOW_HIDDEN_STORAGE_KEY)).toBe("0");
  });
});
