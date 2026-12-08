// A filterable, sortable list of todos. The Todos page renders it for every
// thread; a thread's Todos tab renders it for that one thread.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  experimental_usePluginId,
  experimental_useSidebarThreads,
  useBbNavigate,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Icon } from "@/components/ui/icon";
import { useQueueSummary, useTodoList } from "@/hooks/use-todos";
import {
  DEFAULT_VIEW,
  countActiveFilters,
  countFacets,
  filterTodos,
  formatWhen,
  groupId,
  groupTodos,
  parseView,
  setCollapsed,
  sortTodos,
  statusScope,
  type QueueView as View,
  type ViewStatus,
} from "@/lib/queue";
import { parseLinkRules } from "@/lib/references";
import { isUnseen, type Todo } from "../shared/model";
import { QueueToolbar, type FilterChoice } from "./queue-toolbar";
import type { LinkContext } from "./rich-text";
import { TodoCard, type Freshness, type TodoCardActions } from "./todo-card";

/** How long a todo is on screen before it counts as seen. */
const SEEN_AFTER_MS = 1500;

function loadView(storageKey: string): View {
  try {
    const stored = window.localStorage.getItem(storageKey);
    return stored === null ? DEFAULT_VIEW : parseView(JSON.parse(stored));
  } catch {
    // Unreadable or blocked storage only costs the remembered filters.
    return DEFAULT_VIEW;
  }
}

function saveView(storageKey: string, view: View): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(view));
  } catch {
    // Same as above: the view still works for this session.
  }
}

/** The current time, refreshed so "5m ago" labels do not go stale. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** What the user has not seen yet: the whole todo, or its latest update. */
function freshnessOf(todo: Todo): Freshness | null {
  if (!isUnseen(todo)) return null;
  return todo.seenRevision === 0 ? "new" : "updated";
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground"
    >
      {children}
    </div>
  );
}

export function QueueView({
  threadId,
  visible,
}: {
  /** Set in a thread's tab; left out on the page that lists every thread. */
  threadId?: string;
  /** False while the surface is mounted but hidden: pauses reads. */
  visible: boolean;
}) {
  const compact = threadId !== undefined;
  const pluginId = experimental_usePluginId();
  const storageKey = `${pluginId}:view:${compact ? "thread" : "page"}`;
  const [view, setView] = useState<View>(() => loadView(storageKey));
  const changeView = useCallback(
    (patch: Partial<View>) => {
      setView((current) => {
        const next = { ...current, ...patch };
        saveView(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );
  const foldGroups = useCallback(
    (ids: readonly string[], folded: boolean) => {
      setView((current) => {
        const next = {
          ...current,
          collapsed: setCollapsed(current.collapsed, ids, folded),
        };
        saveView(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );
  // A thread's tab already is one thread: thread-wide filters do not apply.
  const effectiveView = useMemo<View>(
    () =>
      compact
        ? {
            ...view,
            projectId: null,
            threadId: null,
            group: "none",
            sort: view.sort === "thread" ? "priority" : view.sort,
          }
        : view,
    [compact, view],
  );

  const { todos, truncated, error, rpc, refetch } = useTodoList({
    ...(threadId === undefined ? {} : { threadId }),
    status: statusScope(effectiveView.status),
    enabled: visible,
  });
  const sidebar = experimental_useSidebarThreads();
  const navigate = useBbNavigate();
  const nowMs = useNow(60_000);

  const referenceLinks = useSettings().values?.referenceLinks;
  const links = useMemo<LinkContext>(
    () => ({
      rules: parseLinkRules(typeof referenceLinks === "string" ? referenceLinks : ""),
    }),
    [referenceLinks],
  );

  const summary = useQueueSummary();
  const statusCounts = useMemo<Record<ViewStatus, number> | null>(() => {
    const counts = threadId === undefined ? summary : summary?.byThread[threadId];
    if (summary === null) return null;
    return {
      open: counts?.open ?? 0,
      deferred: counts?.deferred ?? 0,
      done: counts?.done ?? 0,
      all: counts?.total ?? 0,
    };
  }, [summary, threadId]);

  const liveTitles = useMemo(
    () => new Map(sidebar.threads.map((thread) => [thread.id, thread.displayTitle])),
    [sidebar.threads],
  );
  const projectNames = useMemo(
    () => new Map(sidebar.projects.map((project) => [project.id, project.name])),
    [sidebar.projects],
  );
  const threadLabel = useCallback(
    (todo: Todo) =>
      liveTitles.get(todo.threadId) ?? todo.threadTitle ?? "Untitled thread",
    [liveTitles],
  );
  const projectLabel = useCallback(
    (todo: Todo) => projectNames.get(todo.projectId) ?? "Unknown project",
    [projectNames],
  );

  const { groups, shownCount, projects, threads, facets } = useMemo(() => {
    const all = todos ?? [];
    const filtered = filterTodos(all, effectiveView, threadLabel, nowMs);
    const sorted = sortTodos(filtered, effectiveView.sort, threadLabel);
    const projectChoices = new Map<string, FilterChoice>();
    const threadChoices = new Map<string, FilterChoice>();
    for (const todo of all) {
      projectChoices.set(todo.projectId, {
        id: todo.projectId,
        label: projectNames.get(todo.projectId) ?? todo.projectId,
      });
      threadChoices.set(todo.threadId, {
        id: todo.threadId,
        label: threadLabel(todo),
      });
    }
    const byLabel = (a: FilterChoice, b: FilterChoice) =>
      a.label.localeCompare(b.label);
    return {
      groups: groupTodos(sorted, effectiveView.group, threadLabel, projectLabel),
      shownCount: sorted.length,
      projects: [...projectChoices.values()].sort(byLabel),
      threads: [...threadChoices.values()].sort(byLabel),
      facets:
        todos === null ? null : countFacets(all, effectiveView, threadLabel, nowMs),
    };
  }, [todos, effectiveView, threadLabel, projectLabel, projectNames, nowMs]);

  const folded = useMemo(
    () => new Set(effectiveView.collapsed),
    [effectiveView.collapsed],
  );
  const isFolded = (key: string) =>
    effectiveView.group !== "none" && folded.has(groupId(effectiveView.group, key));
  // The cards actually rendered: a folded group shows none of its todos.
  const onScreenKey = groups
    .filter((group) => !isFolded(group.key))
    .flatMap((group) => group.todos.map((todo) => todo.id))
    .join(",");

  // "New" and "Updated" markers. A todo counts as seen once it has been on
  // screen for a moment, but its marker stays for this visit so the user can
  // still tell what changed.
  const [fresh, setFresh] = useState<ReadonlyMap<number, Freshness>>(new Map());
  const reported = useRef(new Map<number, number>());
  useEffect(() => {
    if (!visible || todos === null) return;
    const onScreen = new Set(onScreenKey.split(","));
    const unseen = todos.filter(
      (todo) =>
        onScreen.has(String(todo.id)) &&
        isUnseen(todo) &&
        reported.current.get(todo.id) !== todo.revision,
    );
    if (unseen.length === 0) return;
    setFresh((current) => {
      const next = new Map(current);
      for (const todo of unseen) {
        const state = freshnessOf(todo);
        if (state !== null) next.set(todo.id, state);
      }
      return next;
    });
    const timer = window.setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      for (const todo of unseen) reported.current.set(todo.id, todo.revision);
      rpc.call("markSeen", { ids: unseen.map((todo) => todo.id) }).catch(() => {
        // Seen state is cosmetic; the next visit reports it again.
        for (const todo of unseen) reported.current.delete(todo.id);
      });
    }, SEEN_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [todos, visible, rpc, onScreenKey]);

  const actions = useMemo<TodoCardActions>(
    () => ({
      async answer(todo, answers) {
        const answered = await rpc.call("answer", {
          id: todo.id,
          revision: todo.revision,
          answers,
        });
        refetch();
        if (answered.delivery === "failed") {
          toast.error(`Answer to #${todo.id} saved, but not delivered to its thread`);
        } else {
          toast.success(`Answer to #${todo.id} sent to its thread`);
        }
      },
      async note(todo, answers) {
        const noted = await rpc.call("note", {
          id: todo.id,
          revision: todo.revision,
          answers,
        });
        refetch();
        if (noted.delivery === "failed") {
          toast.error(`Note on #${todo.id} saved, but not delivered to its thread`);
        } else {
          toast.success(`Sent to the thread; #${todo.id} stays open`);
        }
      },
      async defer(todo, untilMs) {
        const deferred = await rpc.call("defer", { id: todo.id, untilMs });
        refetch();
        toast.success(
          deferred.deferredUntilMs === null
            ? `Todo #${todo.id} is back in the open list`
            : `Todo #${todo.id} deferred until ${formatWhen(deferred.deferredUntilMs, Date.now())}`,
        );
      },
      async dismiss(todo, note) {
        await rpc.call("dismiss", { id: todo.id, note });
        refetch();
        toast.success(`Todo #${todo.id} dismissed`);
      },
      async redeliver(todo) {
        const result = await rpc.call("redeliver", { id: todo.id });
        refetch();
        if (result.delivery === "failed") {
          toast.error(`Todo #${todo.id} still could not reach its thread`);
        } else {
          toast.success(`Todo #${todo.id} delivered to its thread`);
        }
      },
      openThread(todo, messageSeq) {
        if (messageSeq === undefined) navigate.toThread(todo.threadId);
        else navigate.toThread(todo.threadId, { messageSeq });
      },
    }),
    [rpc, refetch, navigate],
  );

  const filtersActive = countActiveFilters(effectiveView) > 0;
  let body: ReactNode;
  if (todos === null) {
    body = error === null ? <Notice>Loading todos…</Notice> : null;
  } else if (shownCount === 0) {
    body = (
      <Notice>
        {filtersActive
          ? "No todos match these filters."
          : effectiveView.status === "open"
            ? compact
              ? "This thread has no open todos."
              : "Nothing is waiting on you."
            : effectiveView.status === "deferred"
              ? "Nothing is deferred."
              : "No todos here yet."}
      </Notice>
    );
  } else {
    const grouped = effectiveView.group !== "none";
    const ids = groups.map((group) => groupId(effectiveView.group, group.key));
    const allFolded = groups.every((group) => isFolded(group.key));
    body = (
      <>
        {grouped && groups.length > 1 ? (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => foldGroups(ids, !allFolded)}
              className="cursor-pointer rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {allFolded ? "Expand all" : "Collapse all"}
            </button>
          </div>
        ) : null}
        {groups.map((group) => {
          const shut = isFolded(group.key);
          const urgent = group.todos.filter(
            (todo) => todo.status === "open" && todo.priority === "urgent",
          ).length;
          const unseen = group.todos.filter(isUnseen).length;
          return (
            <section
              key={group.key}
              className="space-y-2"
              aria-label={group.label ?? "Todos"}
            >
              {group.label === null ? null : (
                <h2 className="flex items-center gap-2 pt-1 text-xs font-medium text-muted-foreground">
                  <button
                    type="button"
                    aria-expanded={!shut}
                    aria-label={`${shut ? "Expand" : "Collapse"} ${group.label}`}
                    onClick={() =>
                      foldGroups([groupId(effectiveView.group, group.key)], !shut)
                    }
                    className="flex min-w-0 cursor-pointer items-center gap-1 rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <Icon
                      name={shut ? "ChevronRight" : "ChevronDown"}
                      className="size-3.5 shrink-0"
                      aria-hidden
                    />
                    {effectiveView.group === "thread" ? null : (
                      <span className="truncate">{group.label}</span>
                    )}
                  </button>
                  {effectiveView.group === "thread" ? (
                    // Cards in a thread group do not repeat the thread, so the
                    // heading is the way to open it.
                    <button
                      type="button"
                      onClick={() => navigate.toThread(group.key)}
                      className="min-w-0 cursor-pointer truncate rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {group.label}
                    </button>
                  ) : null}
                  <span className="shrink-0">{group.todos.length}</span>
                  {/* A folded group must not hide that something in it is
                      urgent or new. */}
                  {shut && urgent > 0 ? (
                    <span className="shrink-0 rounded-full border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-[11px] leading-none text-destructive">
                      {urgent} urgent
                    </span>
                  ) : null}
                  {shut && unseen > 0 ? (
                    <span className="shrink-0 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] leading-none text-primary">
                      {unseen} new
                    </span>
                  ) : null}
                </h2>
              )}
              {shut
                ? null
                : group.todos.map((todo) => (
                    <TodoCard
                      key={todo.id}
                      todo={todo}
                      freshness={fresh.get(todo.id) ?? freshnessOf(todo)}
                      threadLabel={threadLabel(todo)}
                      projectLabel={projectNames.get(todo.projectId) ?? null}
                      showThread={!compact && effectiveView.group !== "thread"}
                      nowMs={nowMs}
                      actions={actions}
                      links={links}
                    />
                  ))}
            </section>
          );
        })}
      </>
    );
  }

  return (
    <div className="space-y-3">
      <QueueToolbar
        view={effectiveView}
        onChange={changeView}
        compact={compact}
        projects={projects}
        threads={threads}
        statusCounts={statusCounts}
        facets={facets}
      />
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          Could not load todos: {error}
        </p>
      )}
      {truncated ? (
        <p className="text-xs text-muted-foreground">
          Showing the first 500 todos. Narrow the status to see the rest.
        </p>
      ) : null}
      {body}
    </div>
  );
}
