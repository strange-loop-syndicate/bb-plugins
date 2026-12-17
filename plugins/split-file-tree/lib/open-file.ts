import type { PluginBrowserBbSdk } from "@get-bb/plugin-sdk/app";
import type { Workspace } from "../contract";
import type { EditorPluginOpener } from "./editor-plugins";
import { joinTreePath } from "./path-syntax";
import type { SurfaceNavigate, SurfacePanel } from "./surface-bridge";

export const PREVIEW_OPENER_ID = "builtin-preview";

type LiveFileTarget = Parameters<SurfaceNavigate["experimental_openFilePreview"]>[0]["target"];
type ThreadTab = Awaited<ReturnType<PluginBrowserBbSdk["threads"]["tabs"]["get"]>>["tabs"][number];

export function buildLiveFileTarget(workspace: Workspace, relativePath: string): LiveFileTarget {
  if (workspace.kind === "thread-storage" && workspace.threadId !== null) {
    return {
      kind: "thread-storage",
      threadId: workspace.threadId,
      path: relativePath,
    };
  }
  if (workspace.kind === "workspace" && workspace.environmentId !== null) {
    return {
      kind: "workspace",
      environmentId: workspace.environmentId,
      path: relativePath,
    };
  }
  return {
    kind: "host",
    hostId: workspace.hostId,
    path: joinTreePath(workspace.rootPath, relativePath),
  };
}

export function previewFailureMessage(
  navigate: SurfaceNavigate | null,
  threadId: string | null,
): string {
  if (navigate === null) return "Open a thread or New Thread page to preview files.";
  if (threadId === null) {
    return "Open a thread to preview files outside the New Thread workspace.";
  }
  return "Could not open file preview.";
}

/** Open a file in BB's built-in read-only preview via our hidden `<Original />` opener. */
export function openInBuiltInPreview(
  navigate: SurfaceNavigate | null,
  workspace: Workspace,
  relativePath: string,
): boolean {
  if (navigate === null) return false;
  try {
    return navigate.experimental_openFilePreview({
      target: buildLiveFileTarget(workspace, relativePath),
      location: null,
      opener: PREVIEW_OPENER_ID,
    });
  } catch {
    return false;
  }
}

function fileNameOf(relativePath: string): string {
  const cut = relativePath.lastIndexOf("/");
  return cut === -1 ? relativePath : relativePath.slice(cut + 1);
}

export function buildEditorPluginTab(
  workspace: Workspace,
  relativePath: string,
  opener: Pick<EditorPluginOpener, "pluginId" | "openerId">,
): ThreadTab {
  const isHost = workspace.kind === "host";
  const filePath = isHost ? joinTreePath(workspace.rootPath, relativePath) : relativePath;
  const source = {
    kind: workspace.kind,
    threadId: workspace.threadId,
    environmentId: workspace.kind === "host" ? null : workspace.environmentId,
    projectId: workspace.projectId,
    ...(workspace.kind === "host" ? { experimental_hostId: workspace.hostId } : {}),
  };

  const actionId = `file-opener:${opener.openerId}`;
  const paramsJson = JSON.stringify({ path: filePath, source });
  const tabKeyPath = `${opener.pluginId}:${actionId}:${paramsJson}`;
  const id = `plugin-panel:${encodeURIComponent(tabKeyPath)}:none`;

  const fileOpenerOwner =
    workspace.kind === "thread-storage" && workspace.threadId !== null
      ? {
          kind: "thread-storage-file-preview" as const,
          threadId: workspace.threadId,
          environmentId: workspace.environmentId,
          tab: { path: relativePath, lineRange: null },
        }
      : workspace.kind === "workspace"
        ? {
            kind: "workspace-file-preview" as const,
            threadId: workspace.threadId,
            environmentId: workspace.environmentId,
            projectId: workspace.projectId,
            tab: {
              path: relativePath,
              lineRange: null,
              source: { kind: "working-tree" as const },
              statusLabel: null,
            },
          }
        : {
            kind: "host-file-preview" as const,
            threadId: workspace.threadId,
            environmentId: null,
            hostId: workspace.hostId,
            tab: { path: filePath, lineRange: null },
          };

  return {
    id,
    kind: "plugin-panel",
    pluginId: opener.pluginId,
    actionId,
    title: fileNameOf(relativePath),
    paramsJson,
    fileOpenerOwner,
  };
}

async function waitAndSelectTab(
  panel: SurfacePanel | null,
  tabId: string,
  timeoutMs = 1500,
): Promise<boolean> {
  if (panel === null) return false;
  if (panel.selectTab(tabId)) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (panel.selectTab(tabId)) return true;
  }
  return false;
}

export async function openInEditorPlugin(args: {
  sdk: Pick<PluginBrowserBbSdk, "threads">;
  panel: SurfacePanel | null;
  threadId: string | null;
  workspace: Workspace;
  relativePath: string;
  opener: EditorPluginOpener;
  selectTimeoutMs?: number;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const { sdk, panel, threadId, workspace, relativePath, opener, selectTimeoutMs } = args;
  if (threadId === null) {
    return { ok: false, message: "Open a thread to open files in a specific editor plugin." };
  }

  const tab = buildEditorPluginTab(workspace, relativePath, opener);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const current = await sdk.threads.tabs.get({ threadId });
      const exists = current.tabs.some((item) => item.id === tab.id);
      if (!exists) {
        await sdk.threads.tabs.update({
          threadId,
          expectedRevision: current.revision,
          tabs: [...current.tabs, tab],
        });
      }
      await waitAndSelectTab(panel, tab.id, selectTimeoutMs);
      return { ok: true };
    } catch (cause) {
      const isConflict =
        typeof cause === "object" &&
        cause !== null &&
        "status" in cause &&
        (cause as { status?: unknown }).status === 409;
      if (isConflict && attempt === 0) continue;
      return {
        ok: false,
        message: cause instanceof Error ? cause.message : `Could not open in ${opener.title}.`,
      };
    }
  }

  return { ok: false, message: `Could not open in ${opener.title}.` };
}
