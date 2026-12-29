// A filterable, sortable list of todos. The Todos page renders it for every
// thread; a thread's Todos tab renders it for that one thread.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  experimental_usePluginId,
  experimental_useSidebarThreads,
  useBbNavigate,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { Icon } from "@/components/ui/icon";
import { useQueueSummary, useTodoList } from "@/hooks/use-todos";
import { clearDrafts, sweepDrafts } from "@/lib/draft-store";
import { useUiPrefs } from "@/hooks/use-ui-prefs";
import {
  DEFAULT_VIEW,
  boardColumns,
  countActiveFilters,
  countFacets,
  filterTodos,
  foldAllTodos,
  foldTodo,
  formatWhen,
  groupId,
  groupTodos,
  isTodoFolded,
  parseView,
  setCollapsed,
  sortTodos,
  statusScope,
  type QueueView as View,
  type ViewStatus,
} from "@/lib/queue";
import { ownsKeys } from "@/lib/keys";
import { cn } from "@/lib/utils";
import { useKeymap } from "@/hooks/use-keymap";
import { actionOf, keyLegend } from "../shared/keymap";
import { parseLinkRules } from "@/lib/references";
import { isUnseen, type Todo } from "../shared/model";
import { QueueToolbar, type FilterChoice } from "./queue-toolbar";
import type { LinkContext } from "./rich-text";
import { TodoCard, type Freshness, type TodoCardActions } from "./todo-card";

/** How long a todo is on screen before it counts as seen. */
const SEEN_AFTER_MS = 1500;

/**
 * How long Enter is ignored on a todo that became the selected one because
 * the todo before it was just sent: long enough to swallow a double press.
 */
const HOLD_ENTER_MS = 600;

/** Finished todos the board shows; the list has the rest. */
const BOARD_DONE = 30;

const CARD = "article[data-todo-id]";

const FOLD_BUTTON =
  "cursor-pointer rounded text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function idOf(card: Element): number {
  return Number(card.getAttribute("data-todo-id"));
}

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
  if (todo.seenRevision === 0) return "new";
  // The agent opened it again and has not changed it since.
  const reopened =
    todo.seenRevision < todo.revision &&
    [...todo.history].reverse().find((entry) => entry.revision !== null)?.kind ===
      "reopen";
  return reopened ? "reopened" : "updated";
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
  focusId = null,
  focusKey = 0,
  onShowAll,
}: {
  /** Set in a thread's tab; left out on the page that lists every thread. */
  threadId?: string;
  /** False while the surface is mounted but hidden: pauses reads. */
  visible: boolean;
  /**
   * Show this one todo, whatever its status and the filters, for a link that
   * points at it. Null shows the list.
   */
  focusId?: number | null;
  /** Changes on each new visit to the same todo, so it is scrolled to again. */
  focusKey?: number;
  /** Leaves the one todo for the whole list. */
  onShowAll?: () => void;
}) {
  const compact = threadId !== undefined;
  const pluginId = experimental_usePluginId();
  const storageKey = `${pluginId}:view:${compact ? "thread" : "page"}`;
  const [view, setView] = useState<View>(() => loadView(storageKey));
  const prefs = useUiPrefs();
  const { hotkeys } = prefs;
  const keymap = useKeymap();
  // Unsent answers are kept in the browser; old ones are cleared out here,
  // and all of them once the user turns keeping them off.
  useEffect(() => {
    if (prefs.keepDrafts) sweepDrafts(pluginId, Date.now());
    else clearDrafts(pluginId);
  }, [pluginId, prefs.keepDrafts]);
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
  const updateView = useCallback(
    (change: (current: View) => View) => {
      setView((current) => {
        const next = change(current);
        saveView(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );
  const foldGroups = useCallback(
    (ids: readonly string[], folded: boolean) =>
      updateView((current) => ({
        ...current,
        collapsed: setCollapsed(current.collapsed, ids, folded),
      })),
    [updateView],
  );
  const focused = focusId !== null;
  // A thread's tab already is one thread: thread-wide filters do not apply.
  // A link to one todo looks in every status, with no filters.
  // The board has every status, one per column, in place of groups.
  const effectiveView = useMemo<View>(() => {
    if (focused) {
      return { ...DEFAULT_VIEW, status: "all", sort: view.sort === "thread" ? "priority" : view.sort, collapsed: [] };
    }
    const shown: View =
      view.layout === "board" ? { ...view, status: "all", group: "none" } : view;
    return compact
      ? {
          ...shown,
          projectId: null,
          threadId: null,
          group: "none",
          sort: view.sort === "thread" ? "priority" : view.sort,
        }
      : shown;
  }, [compact, focused, view]);
  const board = effectiveView.layout === "board";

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

  const { groups, shownCount, doneCount, projects, threads, facets } = useMemo(() => {
    const all = todos ?? [];
    const filtered = focused
      ? all.filter((todo) => todo.id === focusId)
      : filterTodos(all, effectiveView, threadLabel, nowMs);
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
      groups: board
        ? boardColumns(sorted, nowMs).map((column) =>
            column.key === "done"
              ? { ...column, todos: column.todos.slice(0, BOARD_DONE) }
              : column,
          )
        : groupTodos(sorted, effectiveView.group, threadLabel, projectLabel),
      shownCount: sorted.length,
      doneCount: sorted.filter((todo) => todo.status !== "open").length,
      projects: [...projectChoices.values()].sort(byLabel),
      threads: [...threadChoices.values()].sort(byLabel),
      facets:
        todos === null ? null : countFacets(all, effectiveView, threadLabel, nowMs),
    };
  }, [todos, effectiveView, board, threadLabel, projectLabel, projectNames, nowMs, focused, focusId]);

  const folded = useMemo(
    () => new Set(effectiveView.collapsed),
    [effectiveView.collapsed],
  );
  const isFolded = (key: string) =>
    effectiveView.group !== "none" && folded.has(groupId(effectiveView.group, key));
  // The cards actually rendered: a folded group shows none of its todos.
  const onScreen = groups
    .filter((group) => !isFolded(group.key))
    .flatMap((group) => group.todos);
  const onScreenKey = onScreen.map((todo) => todo.id).join(",");
  // The same ids by column on the board; the list is one column.
  const columnsKey = board
    ? groups.map((group) => group.todos.map((todo) => todo.id).join(",")).join(";")
    : onScreenKey;
  // A folded todo shows only its title, so it does not count as seen.
  const readableKey = onScreen
    .filter((todo) => focused || !isTodoFolded(effectiveView, todo.id))
    .map((todo) => todo.id)
    .join(",");

  // "New" and "Updated" markers. A todo counts as seen once it has been on
  // screen for a moment, but its marker stays for this visit so the user can
  // still tell what changed.
  const [fresh, setFresh] = useState<ReadonlyMap<number, Freshness>>(new Map());
  const reported = useRef(new Map<number, number>());
  useEffect(() => {
    if (!visible || todos === null) return;
    const readable = new Set(readableKey.split(","));
    const unseen = todos.filter(
      (todo) =>
        readable.has(String(todo.id)) &&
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
  }, [todos, visible, rpc, readableKey]);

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
      async ask(todo, text) {
        await rpc.call("ask", { id: todo.id, text });
        refetch();
        toast.success(`Sent to the thread; the reply will show in #${todo.id}`);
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

  // The todo the hotkeys act on. Up and Down move it through the cards on
  // screen; the card itself handles the other keys.
  const root = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [held, setHeld] = useState({ id: 0, untilMs: 0 });
  const selection = useRef({ id: selectedId, placedId: selectedId, column: 0, index: -1 });
  selection.current.id = selectedId;
  const cardOf = (id: number | null) =>
    id === null
      ? null
      : (root.current?.querySelector<HTMLElement>(`${CARD}[data-todo-id="${id}"]`) ??
        null);
  const moveSelection = useCallback((step: 1 | -1): boolean => {
    const cards = Array.from(root.current?.querySelectorAll<HTMLElement>(CARD) ?? []);
    if (cards.length === 0) return false;
    const at = cards.findIndex((card) => idOf(card) === selection.current.id);
    const next =
      at === -1
        ? step === 1
          ? 0
          : cards.length - 1
        : Math.min(Math.max(at + step, 0), cards.length - 1);
    const card = cards[next];
    if (card === undefined) return false;
    setSelectedId(idOf(card));
    card.focus({ preventScroll: true });
    // Not there in every environment this renders in.
    card.scrollIntoView?.({ block: "nearest" });
    return true;
  }, []);
  // When the selected todo leaves the list (sent, deferred, filtered out),
  // the one that took its place is next. On the board the same goes for a
  // todo that moved to another column: the user goes on in the one it left.
  useEffect(() => {
    if (selectedId === null) return;
    const place = selection.current;
    const columns = columnsKey
      .split(";")
      .map((ids) => (ids === "" ? [] : ids.split(",").map(Number)));
    const now = columns.findIndex((ids) => ids.includes(selectedId));
    if (now !== -1 && (now === place.column || place.placedId !== selectedId)) {
      place.placedId = selectedId;
      place.column = now;
      place.index = columns[now]?.indexOf(selectedId) ?? 0;
      return;
    }
    const ids = columns[place.column] ?? [];
    const nextId = ids[Math.min(Math.max(place.index, 0), ids.length - 1)];
    if (nextId === undefined) {
      setSelectedId(null);
      return;
    }
    setSelectedId(nextId);
    setHeld({ id: nextId, untilMs: Date.now() + HOLD_ENTER_MS });
    // Focus went with the card that left; elsewhere it is not ours to move.
    const focused = document.activeElement;
    if (focused === null || focused === document.body) {
      cardOf(nextId)?.focus({ preventScroll: true });
    }
  }, [columnsKey, selectedId]);
  // A link to one todo selects it once it is on screen, and again on the next
  // visit to the same todo.
  const focusShown = focused && onScreenKey === String(focusId);
  useEffect(() => {
    if (!focusShown || focusId === null) return;
    setSelectedId(focusId);
    const card = cardOf(focusId);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: "nearest" });
  }, [focusShown, focusId, focusKey]);
  const onListKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = root.current;
    if (!hotkeys || list === null) return;
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const action = actionOf(keymap, event);
    if (action !== "todoNext" && action !== "todoPrev") return;
    if (ownsKeys(event.target, list)) return;
    if (moveSelection(action === "todoNext" ? 1 : -1)) event.preventDefault();
  };
  // On the page the hotkeys also work while nothing holds focus. A thread's
  // tab sits beside the chat, so there a key counts only inside the list.
  useEffect(() => {
    if (compact || !visible || !hotkeys) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.target !== document.body) return;
      const action = actionOf(keymap, event);
      if (action === "todoNext" || action === "todoPrev") {
        if (moveSelection(action === "todoNext" ? 1 : -1)) event.preventDefault();
        return;
      }
      // A held send key must not send one todo after another.
      const sends = action === "send" || action === "sendOnly";
      const card = cardOf(selection.current.id);
      if (action === null || action === "lineBreak" || (sends && event.repeat)) return;
      if (card === null) return;
      // Hand the key to the selected card, as if it had been pressed there.
      card.focus({ preventScroll: true });
      const handled = !card.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: event.key,
          code: event.code,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          bubbles: true,
          cancelable: true,
        }),
      );
      if (handled) event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [compact, visible, hotkeys, keymap, moveSelection]);

  // A link to one todo always shows all of it.
  const foldsTodos = !focused;
  const renderCard = (todo: Todo) => (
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
      selected={selectedId === todo.id}
      onSelect={() => setSelectedId(todo.id)}
      holdEnterUntilMs={held.id === todo.id ? held.untilMs : 0}
      folded={foldsTodos && isTodoFolded(effectiveView, todo.id)}
      onFoldChange={
        foldsTodos
          ? (fold) => updateView((current) => foldTodo(current, todo.id, fold))
          : undefined
      }
    />
  );

  const filtersActive = countActiveFilters(effectiveView) > 0;
  let body: ReactNode;
  if (todos === null) {
    body = error === null ? <Notice>Loading todos…</Notice> : null;
  } else if (focused && shownCount === 0) {
    body = (
      <Notice>
        {compact
          ? `Todo #${focusId} is not in this thread.`
          : `Todo #${focusId} does not exist.`}
      </Notice>
    );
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
  } else if (board) {
    body = (
      // The page drops its reading width while this is in it.
      <div data-todo-board className="flex items-start gap-3 overflow-x-auto pb-1">
        {groups.map((column) => {
          const count = column.key === "done" ? doneCount : column.todos.length;
          return (
            <section
              key={column.key}
              aria-label={column.label ?? undefined}
              className="min-w-64 flex-1 space-y-2 rounded-lg bg-muted/40 p-2"
            >
              <h2 className="flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
                {column.label}
                <span className="tabular-nums opacity-60">
                  {count}
                  {/* The read stops at its limit, and drops finished ones first. */}
                  {truncated && column.key === "done" ? "+" : ""}
                </span>
              </h2>
              {column.todos.length === 0 ? (
                <p className="px-1 pb-1 text-xs text-muted-foreground">None</p>
              ) : (
                column.todos.map(renderCard)
              )}
              {count > column.todos.length ? (
                <button
                  type="button"
                  onClick={() => changeView({ layout: "list", status: "done" })}
                  className={cn(FOLD_BUTTON, "px-1")}
                >
                  See all in the list
                </button>
              ) : null}
            </section>
          );
        })}
      </div>
    );
  } else {
    const grouped = effectiveView.group !== "none";
    const ids = groups.map((group) => groupId(effectiveView.group, group.key));
    const allFolded = groups.every((group) => isFolded(group.key));
    const foldsGroups = grouped && groups.length > 1;
    const allTodosFolded = groups.every((group) =>
      group.todos.every((todo) => isTodoFolded(effectiveView, todo.id)),
    );
    body = (
      <>
        {foldsGroups || foldsTodos ? (
          <div className="flex justify-end gap-3">
            {foldsGroups ? (
              <button
                type="button"
                onClick={() => foldGroups(ids, !allFolded)}
                className={FOLD_BUTTON}
              >
                {allFolded ? "Expand groups" : "Collapse groups"}
              </button>
            ) : null}
            {foldsTodos ? (
              <button
                type="button"
                onClick={() =>
                  updateView((current) => foldAllTodos(current, !allTodosFolded))
                }
                className={FOLD_BUTTON}
              >
                {allTodosFolded ? "Expand todos" : "Collapse todos"}
              </button>
            ) : null}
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
                : group.todos.map(renderCard)}
            </section>
          );
        })}
      </>
    );
  }

  return (
    <div ref={root} className="space-y-3" onKeyDown={onListKey}>
      {focused ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>Todo #{focusId}</span>
          <button
            type="button"
            onClick={onShowAll}
            className="cursor-pointer rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            Show all todos
          </button>
        </div>
      ) : (
        <QueueToolbar
          view={effectiveView}
          onChange={changeView}
          compact={compact}
          projects={projects}
          threads={threads}
          statusCounts={statusCounts}
          facets={facets}
        />
      )}
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          Could not load todos: {error}
        </p>
      )}
      {truncated && !board ? (
        <p className="text-xs text-muted-foreground">
          Showing the first 500 todos. Narrow the status to see the rest.
        </p>
      ) : null}
      {body}
      {/* Below the list and pinned to the bottom edge: a legend that came in
          above the cards would move them under the pointer in the middle of
          the click that selected one, and that click would be lost. */}
      {selectedId === null || !hotkeys || !prefs.hotkeyLegend ? null : (
        <p
          aria-label="Keyboard shortcuts"
          // One pixel past the edge, so no sliver of a card shows under it.
          className="sticky -bottom-px z-10 flex flex-wrap gap-x-3 gap-y-1 border-t border-border bg-background pb-2 pt-1.5 text-[11px] text-muted-foreground"
        >
          {keyLegend(keymap).map(([keys, does]) => (
            <span key={keys}>
              <kbd className="font-sans font-medium text-foreground">{keys}</kbd> {does}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
