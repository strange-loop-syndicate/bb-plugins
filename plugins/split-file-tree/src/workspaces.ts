import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { ThreadRoots, Workspace } from "../contract";
import { isAbsolute, rootName } from "./paths";
import { registerRoot } from "./roots";

type ProjectSummary = Awaited<ReturnType<BbPluginApi["sdk"]["projects"]["list"]>>[number];

function pickProjectSource(project: ProjectSummary | undefined) {
  if (project === undefined) return undefined;
  const preferred = project.sources.find((source) => source.isDefault && isAbsolute(source.path));
  return preferred ?? project.sources.find((source) => isAbsolute(source.path));
}

function makeProjectSourceWorkspace(
  project: ProjectSummary,
  threadId: string | null,
): Workspace | null {
  const source = pickProjectSource(project);
  if (source === undefined) return null;
  return {
    kind: "host",
    threadId,
    environmentId: null,
    projectId: project.id,
    hostId: source.hostId,
    rootPath: source.path,
    rootName: rootName(source.path),
    rootId: registerRoot(source.hostId, source.path),
  };
}

/**
 * Resolve both roots for the active BB route:
 * - Top panel (`threadRoot`): current thread's storage directory.
 * - Bottom panel (`projectRoot`): current thread's workspace checkout, falling back
 *   to the thread's project default source (or the selected project on non-thread routes).
 */
export async function resolveThreadRoots(
  bb: Pick<BbPluginApi, "sdk" | "log">,
  input: { threadId: string | null; projectId: string | null },
): Promise<ThreadRoots> {
  const { threadId } = input;
  let effectiveProjectId = input.projectId;
  let threadRoot: Workspace | null = null;
  let projectRoot: Workspace | null = null;
  let threadLabel: string | null = null;
  let projectLabel: string | null = null;
  let threadError: string | null = null;
  let projectError: string | null = null;

  let projects: ProjectSummary[] = [];
  try {
    projects = await bb.sdk.projects.list({ includePersonal: true });
  } catch (cause) {
    bb.log.warn(`Could not list projects: ${cause instanceof Error ? cause.message : String(cause)}`);
  }

  let environmentId: string | null = null;
  if (threadId !== null) {
    try {
      const thread = await bb.sdk.threads.get({ threadId });
      effectiveProjectId = thread.projectId ?? effectiveProjectId;
      environmentId = thread.environmentId;
      threadLabel = thread.title ?? thread.titleFallback ?? "Thread";
    } catch (cause) {
      threadError = cause instanceof Error ? cause.message : String(cause);
    }

    try {
      const location = await bb.sdk.threads.storageLocation({ threadId });
      if (isAbsolute(location.storageRootPath)) {
        threadRoot = {
          kind: "thread-storage",
          threadId,
          environmentId,
          projectId: effectiveProjectId,
          hostId: location.hostId,
          rootPath: location.storageRootPath,
          rootName: rootName(location.storageRootPath),
          rootId: registerRoot(location.hostId, location.storageRootPath),
        };
      }
    } catch (cause) {
      threadError = cause instanceof Error ? cause.message : String(cause);
    }
  }

  const project = effectiveProjectId === null
    ? undefined
    : projects.find((candidate) => candidate.id === effectiveProjectId);
  if (project !== undefined) {
    projectLabel = project.name;
  }

  if (environmentId !== null) {
    try {
      const environment = await bb.sdk.environments.get({ environmentId });
      if (environment.path && isAbsolute(environment.path)) {
        projectRoot = {
          kind: "workspace",
          threadId,
          environmentId: environment.id,
          projectId: effectiveProjectId,
          hostId: environment.hostId,
          rootPath: environment.path,
          rootName: rootName(environment.path),
          rootId: registerRoot(environment.hostId, environment.path),
        };
        projectLabel ??= rootName(environment.path);
      }
    } catch (cause) {
      projectError = cause instanceof Error ? cause.message : String(cause);
    }
  }

  if (projectRoot === null && project !== undefined) {
    projectRoot = makeProjectSourceWorkspace(project, threadId);
    if (projectRoot !== null) {
      projectError = null;
      projectLabel = project.name;
    }
  }

  return {
    threadRoot,
    projectRoot,
    threadLabel,
    projectLabel,
    threadError,
    projectError,
  };
}
