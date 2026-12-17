# Split File Tree

A [BB](https://getbb.app) plugin adapted from [bb-plugin-file-tree](https://github.com/fzrx-ego/bb-plugin-file-tree) that shows two vertically split file panels and follows the active thread automatically.

## What it does

- **Top panel (Thread):** shows the open thread's storage directory.
- **Bottom panel (Project):** shows the open thread's project folder (`project.sources`, falling back to the thread environment only when the project has no sources).
- **Collapsible panels:** click either header (`Thread` or `Project`) to collapse or expand that panel.
- **Search:** type in the search bar (or run `Split file tree: find a file`) to search files across both Thread and Project panels.
- **Follows thread switches:** both panels update automatically whenever you switch threads.
- **Click a file:** opens the file in BB's built-in read-only preview.
- **Edit icon on a file row:** opens the file in the default editor plugin configured in Settings (defaults to the first available editor plugin for that file).
- **Right-click a file:** lists available running editor plugins that support that file (for example File Editor, Markdown PRO, Office Viewer) alongside Open in preview and path copy actions.
- **Resizable layout:** drag the left edge to resize the rail width and drag the horizontal divider between Thread and Project panels (double-click either handle to reset).
- **Live updates:** expanded folders watch for filesystem changes and refresh automatically.

## Install

```sh
cd plugins/split-file-tree
npm ci --include=dev
npm run build
bb plugin install .
```

## Settings

- **Show the split file tree when BB opens** (`openByDefault`, default `true`)
- **Show hidden and ignored folders** (`showSkipped`, default `false`)
- **Show toggle button in window title bar** (`showTitleBarButton`, default `true`)
- **Show Files button in thread header** (`showThreadHeaderButton`, default `true`)
- **Show toggle button in New Thread composer** (`showNewThreadButton`, default `true`)
- **Show toggle button in sidebar footer** (`showSidebarFooterButton`, default `true`)
- **Default editor** (plugin selector dropdown in Settings, defaults to the first available editor plugin)

---

🤖 **For maintainers and agents — architecture and verification**

## Layout

- `server.ts` + `src/workspaces.ts`: resolves the active thread's storage root (`threads.storageLocation`) and project/workspace root (`environments.get` with fallback to `projects.list` sources), registers bounded opaque `rootId`s, and relays `thread:changed` invalidations.
- `host.ts` + `src/host-listing.ts` + `src/directory-watch.ts`: runs on the owning host daemon for directory listings (treating a missing thread storage root as empty) and non-recursive leased `fs.watch` updates.
- `app.tsx` + `components/SplitFileTreeRail.tsx`: renders the right-rail overlay, registers a hidden `fileOpener` (`builtin-preview`, `extensions: []`) that delegates to `Original` so left-click always opens BB's built-in preview, and mounts an invisible composer bridge (`SurfaceBridge`) to access each thread's `useBbNavigate()` and `experimental_useAppPanel()`.
- `lib/editor-plugins.ts` + `lib/open-file.ts`: discovers running editor plugins via `sdk.plugins.list()` and opens files in the chosen editor tab via `sdk.threads.tabs.get/update` and `panel.selectTab`.

## Checks

```sh
npm run typecheck
npm test
npm run build
```
