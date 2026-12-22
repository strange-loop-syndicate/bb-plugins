import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { ThreadRoots, Workspace } from "../contract";
import { isAbsolute, rootName } from "./paths";
import { registerRoot } from "./roots";

type ProjectSummary = Awaited<ReturnType<BbPluginApi["sdk"]["projects"]["list"]>>[number];
type HostSummary = Awaited<ReturnType<BbPluginApi["sdk"]["hosts"]["list"]>>[number];

export type HostHomeResolver = (hostId: string) => Promise<string | null>;

function normalizePathForCompare(value: string): string {
  return value.replace(/[\\/]+$/u, "");
}

function pickProjectSource(project: ProjectSummary | undefined, preferredHostId: string | null) {
  if (project === undefined) return undefined;
  const valid = project.sources.filter((source) => isAbsolute(source.path));
  if (preferredHostId !== null) {
    const hostDefault = valid.find(
      (source) => source.hostId === preferredHostId && source.isDefault,
    );
    if (hostDefault !== undefined) return hostDefault;
    const hostMatch = valid.find((source) => source.hostId === preferredHostId);
    if (hostMatch !== undefined) return hostMatch;
  }
  return valid.find((source) => source.isDefault) ?? valid[0];
}

function pickFallbackHostId(hosts: readonly HostSummary[]): string | null {
  const connectedPersistent = hosts.find(
    (host) => host.status === "connected" && host.type === "persistent",
  );
  if (connectedPersistent !== undefined) return connectedPersistent.id;
  const connected = hosts.find((host) => host.status === "connected");
  if (connected !== undefined) return connected.id;
  return hosts[0]?.id ?? null;
}

/**
 * Resolve all three roots for the active BB route:
 * - Top panel (`threadRoot`): current thread's storage directory.
 * - Middle panel (`projectRoot`): the thread's project folder (`project.sources`),
 *   keeping `kind: "workspace"` when the thread's environment points to the same
 *   path, and falling back to the environment only when the project has no sources.
 * - Bottom panel (`homeRoot`): the active host's home directory (`os.homedir()`).
 */
export async function resolveThreadRoots(
  bb: Pick<BbPluginApi, "sdk" | "log">,
  input: { threadId: string | null; projectId: string | null },
  getHostHomeDir?: HostHomeResolver,
): Promise<ThreadRoots> {
  const { threadId } = input;
  let effectiveProjectId = input.projectId;
  let threadRoot: Workspace | null = null;
  let projectRoot: Workspace | null = null;
  let homeRoot: Workspace | null = null;
  let threadLabel: string | null = null;
  let projectLabel: string | null = null;
  let homeLabel: string | null = null;
  let threadError: string | null = null;
  let projectError: string | null = null;
  let homeError: string | null = null;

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

  const project =
    effectiveProjectId === null
      ? undefined
      : projects.find((candidate) => candidate.id === effectiveProjectId);
  if (project !== undefined) {
    projectLabel = project.name;
  }

  let environment: { id: string; hostId: string; path: string | null } | null = null;
  if (environmentId !== null) {
    try {
      const env = await bb.sdk.environments.get({ environmentId });
      environment = { id: env.id, hostId: env.hostId, path: env.path ?? null };
    } catch (cause) {
      projectError = cause instanceof Error ? cause.message : String(cause);
    }
  }

  const preferredHostId = environment?.hostId ?? threadRoot?.hostId ?? null;
  const source = pickProjectSource(project, preferredHostId);

  if (source !== undefined && project !== undefined) {
    const matchesEnvironment =
      environment !== null &&
      environment.path !== null &&
      environment.hostId === source.hostId &&
      normalizePathForCompare(environment.path) === normalizePathForCompare(source.path);

    projectRoot = matchesEnvironment
      ? {
          kind: "workspace",
          threadId,
          environmentId: environment!.id,
          projectId: project.id,
          hostId: source.hostId,
          rootPath: source.path,
          rootName: rootName(source.path),
          rootId: registerRoot(source.hostId, source.path),
        }
      : {
          kind: "host",
          threadId,
          environmentId: null,
          projectId: project.id,
          hostId: source.hostId,
          rootPath: source.path,
          rootName: rootName(source.path),
          rootId: registerRoot(source.hostId, source.path),
        };
    projectError = null;
    projectLabel = project.name;
  } else if (environment !== null && environment.path && isAbsolute(environment.path)) {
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
    projectError = null;
    projectLabel ??= rootName(environment.path);
  }

  let homeHostId = projectRoot?.hostId ?? threadRoot?.hostId ?? null;
  if (
    homeHostId === null &&
    getHostHomeDir !== undefined &&
    typeof bb.sdk.hosts?.list === "function"
  ) {
    try {
      const hosts = await bb.sdk.hosts.list();
      homeHostId = pickFallbackHostId(hosts);
    } catch (cause) {
      bb.log.warn(`Could not list hosts: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  if (homeHostId !== null && getHostHomeDir !== undefined) {
    try {
      const homePath = await getHostHomeDir(homeHostId);
      if (homePath !== null && isAbsolute(homePath)) {
        homeRoot = {
          kind: "host",
          threadId,
          environmentId: null,
          projectId: effectiveProjectId,
          hostId: homeHostId,
          rootPath: homePath,
          rootName: rootName(homePath),
          rootId: registerRoot(homeHostId, homePath),
        };
        homeLabel = rootName(homePath);
      }
    } catch (cause) {
      homeError = cause instanceof Error ? cause.message : String(cause);
    }
  }

  return {
    threadRoot,
    projectRoot,
    homeRoot,
    environmentPath: environment?.path ?? null,
    threadLabel,
    projectLabel,
    homeLabel,
    threadError,
    projectError,
    homeError,
  };
}
