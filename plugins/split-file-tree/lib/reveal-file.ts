import type { ExperimentalPanelTabs } from "@get-bb/plugin-sdk/app";
import type { ThreadRoots } from "../contract";
import { absolutePath, joinTreePath } from "./path-syntax";
import type { PanelSectionId } from "./split-ratio";

export interface ActiveFileRef {
  kind: "thread-storage" | "workspace" | "host";
  path: string;
}

export interface RevealTarget {
  sectionId: PanelSectionId;
  relativePath: string;
  isDir?: boolean;
}

function normalizeSlashes(value: string): string {
  return value.replace(/\\/gu, "/");
}

function trimTrailingSlashes(value: string): string {
  const normalized = normalizeSlashes(value);
  if (normalized === "/") return "/";
  return normalized.replace(/\/+$/u, "");
}

function cleanRelativePath(value: string): string | null {
  const normalized = normalizeSlashes(value).replace(/^\.\/+/u, "").replace(/^\/+/u, "").replace(/\/+$/u, "");
  return normalized.length > 0 ? normalized : null;
}

/**
 * Compute a slash-normalized relative path if `targetPath` is strictly inside `rootPath`.
 */
export function relativePathWithinRoot(targetPath: string, rootPath: string): string | null {
  const target = trimTrailingSlashes(targetPath);
  const root = trimTrailingSlashes(rootPath);
  if (!target || !root) return null;

  const isWindows = /^[A-Za-z]:\//u.test(root) || /^[A-Za-z]:\//u.test(target);
  const cmpTarget = isWindows ? target.toLowerCase() : target;
  const cmpRoot = isWindows ? root.toLowerCase() : root;

  if (cmpTarget === cmpRoot) return "";
  const prefix = cmpRoot === "/" ? "/" : `${cmpRoot}/`;
  if (!cmpTarget.startsWith(prefix)) return null;
  const rel = target.slice(prefix.length).replace(/^\/+/u, "");
  return rel.length > 0 ? rel : null;
}

/**
 * Extract the currently open file reference from BB's active side-panel tab,
 * supporting both built-in file previews and plugin file-opener tabs.
 */
export function extractActiveFileFromTabs(
  panelTabs: ExperimentalPanelTabs | null,
): ActiveFileRef | null {
  if (panelTabs === null || !panelTabs.open || panelTabs.selectedKey === null) return null;
  const activeTab = panelTabs.tabs.find((tab) => tab.key === panelTabs.selectedKey);
  if (activeTab === undefined) return null;

  if (activeTab.detail.kind === "file") {
    const filePath = activeTab.detail.path;
    if (typeof filePath !== "string" || filePath.length === 0) return null;
    if (activeTab.key.startsWith("thread-storage-file-preview:")) {
      return { kind: "thread-storage", path: filePath };
    }
    if (activeTab.key.startsWith("host-file-preview:")) {
      return { kind: "host", path: filePath };
    }
    if (activeTab.key.startsWith("workspace-file-preview:")) {
      return { kind: "workspace", path: filePath };
    }
    if (absolutePath(filePath)) {
      return { kind: "host", path: filePath };
    }
    return { kind: "workspace", path: filePath };
  }

  if (
    activeTab.detail.kind === "plugin" &&
    typeof activeTab.detail.params === "object" &&
    activeTab.detail.params !== null &&
    !Array.isArray(activeTab.detail.params)
  ) {
    const params = activeTab.detail.params as Record<string, unknown>;
    const filePath = params.path;
    if (typeof filePath !== "string" || filePath.length === 0) return null;
    const source =
      typeof params.source === "object" && params.source !== null && !Array.isArray(params.source)
        ? (params.source as Record<string, unknown>)
        : null;
    const sourceKind = source?.kind;
    if (
      sourceKind === "thread-storage" ||
      sourceKind === "workspace" ||
      sourceKind === "host"
    ) {
      return { kind: sourceKind, path: filePath };
    }
    if (activeTab.detail.tab.id.startsWith("file-opener:")) {
      return { kind: absolutePath(filePath) ? "host" : "workspace", path: filePath };
    }
  }

  return null;
}

function matchAbsolutePathToPanel(
  absolutePath: string,
  roots: ThreadRoots,
): RevealTarget | null {
  if (roots.threadRoot !== null) {
    const rel = relativePathWithinRoot(absolutePath, roots.threadRoot.rootPath);
    if (rel !== null && rel.length > 0) return { sectionId: "thread", relativePath: rel };
  }
  if (roots.projectRoot !== null) {
    const rel = relativePathWithinRoot(absolutePath, roots.projectRoot.rootPath);
    if (rel !== null && rel.length > 0) return { sectionId: "project", relativePath: rel };
  }
  if (roots.homeRoot !== null) {
    const rel = relativePathWithinRoot(absolutePath, roots.homeRoot.rootPath);
    if (rel !== null && rel.length > 0) return { sectionId: "home", relativePath: rel };
  }
  return null;
}

/**
 * Route an active open file into its owning panel:
 * 1st panel (Thread) for thread storage, 2nd panel (Project) for project folder,
 * 3rd panel (Home) for other files under the host home directory.
 */
export function resolveRevealTarget(
  activeFile: ActiveFileRef | null,
  roots: ThreadRoots,
): RevealTarget | null {
  if (activeFile === null) return null;

  if (activeFile.kind === "thread-storage") {
    if (roots.threadRoot === null) return null;
    if (absolutePath(activeFile.path)) {
      const rel = relativePathWithinRoot(activeFile.path, roots.threadRoot.rootPath);
      if (rel !== null && rel.length > 0) return { sectionId: "thread", relativePath: rel };
      return matchAbsolutePathToPanel(activeFile.path, roots);
    }
    const rel = cleanRelativePath(activeFile.path);
    return rel === null ? null : { sectionId: "thread", relativePath: rel };
  }

  if (activeFile.kind === "workspace") {
    if (absolutePath(activeFile.path)) {
      return matchAbsolutePathToPanel(activeFile.path, roots);
    }
    const rel = cleanRelativePath(activeFile.path);
    if (rel === null) return null;
    const baseDir = roots.environmentPath ?? roots.projectRoot?.rootPath ?? null;
    if (baseDir !== null) {
      const abs = joinTreePath(baseDir, rel);
      const matched = matchAbsolutePathToPanel(abs, roots);
      if (matched !== null) return matched;
    }
    if (roots.projectRoot !== null) {
      return { sectionId: "project", relativePath: rel };
    }
    return null;
  }

  // Host file: always an absolute path on the host.
  return matchAbsolutePathToPanel(activeFile.path, roots);
}

/**
 * All ancestor directories (root "" through immediate parent) needed to make `relativePath` visible.
 */
export function ancestorDirectoriesOf(relativePath: string, includeSelf = false): string[] {
  const cleaned = cleanRelativePath(relativePath);
  if (cleaned === null) return [""];
  const segments = cleaned.split("/");
  const result = [""];
  const limit = includeSelf ? segments.length : segments.length - 1;
  for (let i = 0; i < limit; i += 1) {
    result.push(segments.slice(0, i + 1).join("/"));
  }
  return result;
}
