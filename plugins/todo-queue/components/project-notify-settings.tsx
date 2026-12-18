// One switch per project: off stops every notification from that project's
// todos. The event switches in the Notifications section still decide which
// events notify for the projects left on.
import { useCallback, useEffect, useState } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { ProjectNotifyDto, rpcContract } from "../server/contract";
import { PROJECT_NOTIFY_CHANGED } from "../shared/model";
import { SwitchButton } from "./switch-settings";

function reason(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

// The last list read, kept for this browser session, so the section shows it
// at once when Settings opens again while a fresh read runs.
let cachedProjects: ProjectNotifyDto[] | null = null;

/** Forget the cached list between tests. */
export function resetProjectNotifyCacheForTests(): void {
  cachedProjects = null;
}

export function ProjectNotifyList() {
  const rpc = useRpc<typeof rpcContract>();
  const [projects, setProjectsState] = useState<ProjectNotifyDto[] | null>(
    () => cachedProjects,
  );
  const setProjects = useCallback((next: ProjectNotifyDto[]) => {
    cachedProjects = next;
    setProjectsState(next);
  }, []);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(() => {
    rpc
      .call("projectNotify")
      .then((result) => setProjects(result.projects))
      .catch((cause: unknown) => setProblem(`Projects not loaded: ${reason(cause)}`));
  }, [rpc, setProjects]);
  useEffect(load, [load]);
  useRealtime(PROJECT_NOTIFY_CHANGED, load);

  const flip = (project: ProjectNotifyDto) => {
    setBusy(project.id);
    setProblem(null);
    rpc
      .call("setProjectNotify", { projectId: project.id, on: !project.on })
      .then((result) => setProjects(result.projects))
      .catch((cause: unknown) => setProblem(`Not saved: ${reason(cause)}`))
      .finally(() => setBusy(null));
  };

  return (
    <div className="space-y-2">
      {projects === null ? (
        problem === null ? (
          <p className="text-xs text-subtle-foreground/75">Loading projects…</p>
        ) : null
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {projects.map((project) => {
            const labelId = `todo-queue-project-${project.id}`;
            return (
              <li key={project.id} className="flex items-start gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div id={labelId} className="truncate text-sm">
                    {project.name}
                  </div>
                  {project.personal ? (
                    <div className="mt-0.5 text-xs leading-snug text-subtle-foreground/75">
                      Threads outside a project.
                    </div>
                  ) : null}
                </div>
                <SwitchButton
                  on={project.on}
                  labelId={labelId}
                  disabled={busy !== null}
                  onClick={() => flip(project)}
                />
              </li>
            );
          })}
        </ul>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
