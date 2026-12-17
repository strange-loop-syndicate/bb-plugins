import {
  definePluginApp,
  experimental_THREAD_ACTION_GROUPS,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { DefaultEditorSettings } from "@/components/DefaultEditorSettings";
import { NewThreadFileTreeAction } from "@/components/NewThreadFileTreeAction";
import { SplitFileTreeRail } from "@/components/SplitFileTreeRail";
import { SurfaceBridge } from "@/components/SurfaceBridge";
import { PREVIEW_OPENER_ID } from "@/lib/open-file";
import { toggleRailOpen, writeStoredOpen } from "@/lib/rail-state";
import { requestSearchFocus } from "@/lib/search-focus-bus";

export default definePluginApp((app) => {
  // Hidden opener (empty extensions) so left-click always renders BB's built-in
  // read-only preview even when editor plugins are enabled for the same file type.
  app.slots.fileOpener({
    id: PREVIEW_OPENER_ID,
    title: "Built-in preview",
    extensions: [],
    component: ({ Original }) => <Original />,
  });

  app.slots.experimental_appOverlay({
    id: "split-file-tree",
    component: SplitFileTreeRail,
  });

  app.slots.experimental_threadAction({
    id: "split-file-tree-toggle",
    title: "Files",
    icon: "FolderTree",
    group: experimental_THREAD_ACTION_GROUPS.open,
    placement: "header",
    useData: () => {
      const { values } = useSettings();
      return values?.showThreadHeaderButton !== false;
    },
    item: ({ data }) =>
      data
        ? {
            label: "Files",
            icon: "FolderTree",
            run: () => {
              toggleRailOpen();
            },
          }
        : null,
  });

  app.slots.sidebarFooterAction({
    id: "split-file-tree-toggle",
    title: "Split file tree",
    icon: "FolderTree",
    run: toggleRailOpen,
  });

  app.composer.customize({
    id: "split-file-tree-surface",
    scopes: ["thread", "new-thread"],
    banners: [{ id: "surface-bridge", chrome: "bare", component: SurfaceBridge }],
  });

  app.composer.customize({
    id: "new-thread-split-file-tree",
    scopes: ["new-thread"],
    actions: [{ id: "open-split-file-tree", component: NewThreadFileTreeAction }],
  });

  app.slots.settingsSection({
    id: "default-editor",
    title: "Default editor",
    description:
      "Editor plugin opened by the edit icon on file rows. Uses the first available editor by default.",
    component: DefaultEditorSettings,
  });

  app.slots.commandPaletteAction({
    id: "find-file-in-split-tree",
    title: "Split file tree: find a file",
    run: () => {
      writeStoredOpen(true);
      requestSearchFocus();
    },
  });

  app.slots.settingsSection({
    id: "default-editor",
    title: "Default editor",
    description:
      "Editor plugin opened by the edit icon on file rows. Uses the first available editor by default.",
    component: DefaultEditorSettings,
  });

  app.slots.commandPaletteAction({
    id: "toggle-split-file-tree",
    title: "Split file tree: toggle",
    run: toggleRailOpen,
  });
});
