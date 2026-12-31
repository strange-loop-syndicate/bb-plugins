// A filterable, sortable list of todos. The Todos page renders it for every
// thread; a thread's Todos tab renders it for that one thread.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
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
  countActiveFilters,
  countFacets,
  feedOf,
  type FeedEvent,
  type FeedKind,
  filterTodos,
  foldAllTodos,
  foldTodo,
  formatWhen,
  groupId,
  groupTodos,
  isTodoFolded,
  moveColumn,
  parseView,
  setCollapsed,
  sortTodos,
  statusScope,
  type QueueView as View,
  type TodoGroup,
  type ViewStatus,
} from "@/lib/queue";
import { ownsKeys } from "@/lib/keys";
import { cn } from "@/lib/utils";
import { useKeymap } from "@/hooks/use-keymap";
import { actionOf, keyLegend } from "../shared/keymap";
import { parseLinkRules } from "@/lib/references";
import { isUnseen, type Todo } from "../shared/model";
import { Feed, type PendingMark } from "./feed";
import { QueueToolbar, type FilterChoice } from "./queue-toolbar";
import type { LinkContext } from "./rich-text";
import {
  TodoCard,
  type Freshness,
  type TodoCardActions,
  type TodoCardProps,
} from "./todo-card";
import { TodoModal } from "./todo-modal";

/** How long a todo is on screen before it counts as seen. */
const SEEN_AFTER_MS = 1500;

/**
 * How long Enter is ignored on a todo that became the selected one because
 * the todo before it was just sent: long enough to swallow a double press.
 */
const HOLD_ENTER_MS = 600;

/** How long a row that was just marked read or unread shows it, at least. */
const MARK_SHOWN_MS = 600;

/** Todos a column of the board shows at first, and adds on each request. */
const COLUMN_STEP = 30;
/** The same for the rows of the feed. */
const FEED_STEP = 50;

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
  // Feed rows opened in full: read, but kept in the unread rows until folded.
  // False while a folded one fades.
  const [reading, setReading] = useState<ReadonlyMap<string, boolean>>(new Map());
  const changeView = useCallback(
    (patch: Partial<View>) => {
      setReading(new Map());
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
  // The board's groups are its columns; columns per status show every status.
  const effectiveView = useMemo<View>(() => {
    if (focused) {
      return { ...DEFAULT_VIEW, status: "all", sort: view.sort === "thread" ? "priority" : view.sort, collapsed: [] };
    }
    const shown: View = compact
      ? {
          ...view,
          projectIds: [],
          threadIds: [],
          group: "none",
          boardGroup:
            view.boardGroup === "project" || view.boardGroup === "thread"
              ? "status"
              : view.boardGroup,
          sort: view.sort === "thread" ? "priority" : view.sort,
        }
      : view;
    // What a row tells and whether it was read are the feed's filters alone.
    if (shown.layout === "list") return { ...shown, seen: "all", kinds: [] };
    // The feed tells what happened to every todo, by time alone.
    if (shown.layout === "feed") return { ...shown, group: "none", status: "all" };
    return {
      ...shown,
      seen: "all",
      kinds: [],
      group: shown.boardGroup,
      status: shown.boardGroup === "status" ? "all" : shown.status,
    };
  }, [compact, focused, view]);
  const board = effectiveView.layout === "board";
  const feed = effectiveView.layout === "feed";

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

  const { groups, events, kindCounts, shownCount, projects, threads, facets } = useMemo(() => {
    const all = todos ?? [];
    const { seen, kinds } = effectiveView;
    // Read or unread is a matter of single rows, so todos pass either way.
    const filtered = focused
      ? all.filter((todo) => todo.id === focusId)
      : filterTodos(all, { ...effectiveView, seen: "all" }, threadLabel, nowMs);
    const isUnread = ({ key, unread }: FeedEvent) => unread || reading.has(key);
    const inKinds = ({ kind }: FeedEvent) => kinds.length === 0 || kinds.includes(kind);
    const passing = feed
      ? feedOf(filtered).filter((row) => seen === "all" || (seen === "unread") === isUnread(row))
      : [];
    const events = passing.filter(inKinds);
    const kindCounts = new Map<FeedKind, number>();
    for (const { kind } of passing) kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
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
    // In the feed a todo counts for the rows of the picked kinds.
    const rows = feed ? feedOf(all).filter(inKinds) : [];
    const withRows = new Set(rows.map(({ todo }) => todo.id));
    const withUnread = new Set(rows.filter(isUnread).map(({ todo }) => todo.id));
    const facets =
      todos === null
        ? null
        : countFacets(
            feed ? all.filter(({ id }) => withRows.has(id)) : all,
            seen === "read" ? { ...effectiveView, seen: "all" } : effectiveView,
            threadLabel,
            nowMs,
            ({ id }) => withUnread.has(id),
          );
    const byLabel = (a: FilterChoice, b: FilterChoice) =>
      a.label.localeCompare(b.label);
    const inThread = (choice: FilterChoice) => facets?.threads.get(choice.id) ?? 0;
    // Rows of the feed are not cards: no groups, so nothing to select.
    const grouped = groupTodos(
      feed ? [] : sorted,
      effectiveView.group,
      threadLabel,
      projectLabel,
      nowMs,
      effectiveView.groupSort,
      effectiveView.columnOrder,
    );
    return {
      // An empty column stays in its place; an empty group of a list is noise.
      groups: board ? grouped : grouped.filter((group) => group.todos.length > 0),
      events,
      kindCounts,
      shownCount: feed ? events.length : sorted.length,
      projects: [...projectChoices.values()].sort(byLabel),
      threads: [...threadChoices.values()].sort(
        (a, b) => inThread(b) - inThread(a) || byLabel(a, b),
      ),
      facets,
    };
  }, [todos, effectiveView, board, feed, reading, threadLabel, projectLabel, projectNames, nowMs, focused, focusId]);

  const folded = useMemo(
    () => new Set(effectiveView.collapsed),
    [effectiveView.collapsed],
  );
  const isFolded = (key: string) =>
    effectiveView.group !== "none" && folded.has(groupId(effectiveView.group, key));
  // How many todos each column shows, once the user asked for more.
  const [columnLimits, setColumnLimits] = useState<Record<string, number>>({});
  const [feedLimit, setFeedLimit] = useState(FEED_STEP);
  const limitOf = (key: string) =>
    columnLimits[groupId(effectiveView.group, key)] ?? COLUMN_STEP;
  // The cards actually rendered: a folded group shows none of its todos.
  const cardsOf = (group: TodoGroup): Todo[] =>
    isFolded(group.key)
      ? []
      : board
        ? group.todos.slice(0, limitOf(group.key))
        : group.todos;
  const onScreen = groups.flatMap(cardsOf);
  const onScreenKey = onScreen.map((todo) => todo.id).join(",");
  // The same ids by column on the board; the list is one column.
  const idsOf = (cards: Todo[]) => cards.map((todo) => todo.id);
  const columnsKey = JSON.stringify(
    board
      ? groups.map((group) => [group.key, idsOf(cardsOf(group))])
      : [["all", idsOf(onScreen)]],
  );
  // The todo shown in full over the board or the feed, and what opened it.
  const [openedId, setOpenedId] = useState<number | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const opened =
    board || feed ? todos?.find((todo) => todo.id === openedId) : undefined;
  // A folded todo shows only its title, so it does not count as seen.
  const readableKey = board || feed
    ? String(opened?.id ?? "")
    : onScreen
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
    // Seen by now: a reply, or the user, can make the same revision unseen again.
    for (const todo of todos) if (!isUnseen(todo)) reported.current.delete(todo.id);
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
      rpc
        .call("markSeen", { ids: unseen.map((todo) => todo.id) })
        .then(refetch)
        .catch(() => {
          // Seen state is cosmetic; the next visit reports it again.
          for (const todo of unseen) reported.current.delete(todo.id);
        });
    }, SEEN_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [todos, visible, rpc, refetch, readableKey]);

  const actions = useMemo<TodoCardActions>(
    () => ({
      async answer(todo, answers) {
        const answered = await rpc.call("answer", {
          id: todo.id,
          revision: todo.revision,
          answers,
        });
        setOpenedId(null);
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
        if (untilMs !== null) setOpenedId(null);
        refetch();
        toast.success(
          deferred.deferredUntilMs === null
            ? `Todo #${todo.id} is back in the open list`
            : `Todo #${todo.id} deferred until ${formatWhen(deferred.deferredUntilMs, Date.now())}`,
        );
      },
      async dismiss(todo, note) {
        await rpc.call("dismiss", { id: todo.id, note });
        setOpenedId(null);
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
        setOpenedId(null);
        if (messageSeq === undefined) navigate.toThread(todo.threadId);
        else navigate.toThread(todo.threadId, { messageSeq });
      },
    }),
    [rpc, refetch, navigate],
  );

  // Rows of the feed being marked read (false) or unread (true).
  const [marking, setMarking] = useState<ReadonlyMap<string, boolean>>(new Map());
  const mark = (rows: readonly FeedEvent[], unread: boolean, send: () => Promise<unknown>) => {
    const keys = rows.map(({ key }) => key);
    setMarking((current) => new Map([...current, ...keys.map((key) => [key, unread] as const)]));
    // Long enough to see what the click did before a row goes away.
    const shown = new Promise((resolve) => window.setTimeout(resolve, MARK_SHOWN_MS));
    Promise.all([send(), shown])
      .then(refetch)
      .catch((cause: unknown) => {
        toast.error(
          `Could not mark as ${unread ? "unread" : "read"}: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        );
      })
      .finally(() =>
        setMarking((current) => new Map([...current].filter(([key]) => !keys.includes(key)))),
      );
  };
  const sendMark = ({ todo, entry, newest }: FeedEvent, unread: boolean) =>
    rpc.call("markMessage", { id: todo.id, atMs: entry.atMs, unread, newest });
  const markMessage = (event: FeedEvent, unread: boolean) =>
    mark([event], unread, () => sendMark(event, unread));
  const pendingMark = ({ key }: FeedEvent): PendingMark | null => {
    const open = reading.get(key);
    const unread = marking.get(key) ?? (open === false ? false : undefined);
    if (unread === undefined) return null;
    const { seen } = effectiveView;
    return {
      unread,
      leaves: seen === "unread" ? !unread && open !== true : seen === "read" && unread,
    };
  };
  const unreadRows = events.filter(({ unread }) => unread);

  // The todo the hotkeys act on. Up and Down move it through the cards on
  // screen; the card itself handles the other keys.
  const root = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [held, setHeld] = useState({ id: 0, untilMs: 0 });
  const selection = useRef({ id: selectedId, placedId: selectedId, column: "", index: -1 });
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
    const columns = JSON.parse(columnsKey) as [string, number[]][];
    const now = columns.find(([, ids]) => ids.includes(selectedId));
    if (now !== undefined && (now[0] === place.column || place.placedId !== selectedId)) {
      place.placedId = selectedId;
      place.column = now[0];
      place.index = now[1].indexOf(selectedId);
      return;
    }
    // A column that is gone with its last todo leaves the rest of the board.
    const ids =
      columns.find(([key]) => key === place.column)?.[1] ??
      columns.flatMap(([, column]) => column);
    const nextId = ids[Math.min(Math.max(place.index, 0), ids.length - 1)];
    if (nextId === undefined) {
      setSelectedId(null);
      return;
    }
    setSelectedId(nextId);
    setHeld({ id: nextId, untilMs: Date.now() + HOLD_ENTER_MS });
    // Focus went with the card that left, or to its new column; elsewhere it
    // is not ours to move.
    const focused = document.activeElement;
    if (focused === null || focused === document.body || focused === cardOf(selectedId)) {
      cardOf(nextId)?.focus({ preventScroll: true });
    }
  }, [columnsKey, selectedId]);
  // A todo that left the list while it was open must not come back open. A
  // closed modal hands the focus to the todo that is selected now.
  const openedGone = openedId !== null && todos !== null && opened === undefined;
  useEffect(() => {
    if (openedGone) setOpenedId(null);
  }, [openedGone]);
  useEffect(() => {
    if (openedId === null) return;
    return () => {
      const focused = document.activeElement;
      if (focused !== null && focused !== document.body) return;
      const back = cardOf(selection.current.id) ?? opener.current;
      back?.focus({ preventScroll: true });
    };
  }, [openedId]);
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

  const renderCard = (
    todo: Todo,
    shown: Pick<TodoCardProps, "folded" | "preview" | "onFoldChange" | "groupedBy">,
  ) => (
    <TodoCard
      key={todo.id}
      todo={todo}
      freshness={fresh.get(todo.id) ?? freshnessOf(todo)}
      threadLabel={threadLabel(todo)}
      projectLabel={projectNames.get(todo.projectId) ?? null}
      showThread={!compact}
      groupedBy={effectiveView.group}
      nowMs={nowMs}
      actions={actions}
      links={links}
      selected={selectedId === todo.id}
      onSelect={() => setSelectedId(todo.id)}
      holdEnterUntilMs={held.id === todo.id ? held.untilMs : 0}
      {...shown}
    />
  );
  // A link to one todo always shows all of it.
  const renderListCard = (todo: Todo) =>
    renderCard(
      todo,
      focused
        ? {}
        : {
            folded: isTodoFolded(effectiveView, todo.id),
            onFoldChange: (fold) =>
              updateView((current) => foldTodo(current, todo.id, fold)),
          },
    );
  const renderBoardCard = (todo: Todo) =>
    renderCard(todo, {
      folded: true,
      preview: true,
      onFoldChange: () => setOpenedId(todo.id),
    });

  // Dragging a column by its heading: which one, and the place it would take.
  const [drag, setDrag] = useState<{ id: string; over: string; after: boolean } | null>(
    null,
  );
  const overColumn = (event: DragEvent<HTMLElement>, id: string) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    return { over: id, after: event.clientX > left + width / 2 };
  };
  const dropColumn = (event: DragEvent<HTMLElement>, id: string) => {
    if (drag === null) return;
    event.preventDefault();
    const { over, after } = overColumn(event, id);
    setDrag(null);
    if (over === drag.id) return;
    const shown = groups.map((group) => groupId(effectiveView.group, group.key));
    updateView((current) => ({
      ...current,
      groupSort: "manual",
      columnOrder: moveColumn(current.columnOrder, shown, drag.id, over, after),
    }));
  };

  /** A group's name and count, with what a folded one must not hide. */
  const renderHeading = (group: TodoGroup, shut: boolean, count: string) => {
    const urgent = group.todos.filter(
      (todo) => todo.status === "open" && todo.priority === "urgent",
    ).length;
    const unseen = group.todos.filter(isUnseen).length;
    const byThread = effectiveView.group === "thread";
    const strip = board && shut;
    return (
      <h2
        draggable={board}
        title={board ? "Drag to move the column" : undefined}
        onDragStart={
          board
            ? (event) => {
                const id = groupId(effectiveView.group, group.key);
                event.dataTransfer.effectAllowed = "move";
                // Some browsers start no drag without data.
                event.dataTransfer.setData("application/x-todo-column", id);
                const column = event.currentTarget.closest("section");
                if (column !== null) event.dataTransfer.setDragImage(column, 16, 16);
                setDrag({ id, over: id, after: false });
              }
            : undefined
        }
        onDragEnd={() => setDrag(null)}
        className={cn(
          "flex items-center gap-2 text-xs font-medium text-muted-foreground",
          board ? "cursor-grab active:cursor-grabbing" : "",
          // A shut column is a narrow strip that reads from top to bottom.
          strip ? "[writing-mode:vertical-rl]" : board ? "px-1" : "pt-1",
        )}
      >
        <button
          type="button"
          aria-expanded={!shut}
          aria-label={`${shut ? "Expand" : "Collapse"} ${group.label}`}
          onClick={() => foldGroups([groupId(effectiveView.group, group.key)], !shut)}
          className="flex min-w-0 cursor-pointer items-center gap-1 rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <Icon
            name={shut ? "ChevronRight" : "ChevronDown"}
            className="size-3.5 shrink-0"
            aria-hidden
          />
          {byThread && !strip ? null : <span className="truncate">{group.label}</span>}
        </button>
        {byThread && !strip ? (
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
        <span className="shrink-0">{count}</span>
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
    );
  };

  const allFolded = groups.every((group) => isFolded(group.key));
  const allTodosFolded = groups.every((group) =>
    group.todos.every((todo) => isTodoFolded(effectiveView, todo.id)),
  );
  const folds =
    shownCount === 0 || feed ? null : (
      <>
        {effectiveView.group !== "none" && groups.length > 1 ? (
          <button
            type="button"
            onClick={() =>
              foldGroups(
                groups.map((group) => groupId(effectiveView.group, group.key)),
                !allFolded,
              )
            }
            className={FOLD_BUTTON}
          >
            {allFolded ? "Expand groups" : "Collapse groups"}
          </button>
        ) : null}
        {board ? null : (
          <button
            type="button"
            onClick={() =>
              updateView((current) => foldAllTodos(current, !allTodosFolded))
            }
            className={FOLD_BUTTON}
          >
            {allTodosFolded ? "Expand todos" : "Collapse todos"}
          </button>
        )}
      </>
    );

  const filtersActive = countActiveFilters(effectiveView) > 0;
  const onBoard = board && todos !== null && shownCount > 0;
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
  } else if (onBoard) {
    body = (
      // While this is in it, the page drops its reading width and is as high as
      // the window, so that each column scrolls by itself. In a very low window
      // the page scrolls too.
      <div
        data-todo-board
        className="flex min-h-64 flex-1 items-start gap-3 overflow-x-auto pb-1"
      >
        {groups.map((column) => {
          const shut = isFolded(column.key);
          const id = groupId(effectiveView.group, column.key);
          const target = drag !== null && drag.over === id && drag.id !== id;
          const more = column.todos.length - limitOf(column.key);
          // The read stops at its limit, and drops finished todos first.
          const cut =
            truncated && effectiveView.group === "status" && column.key === "done";
          return (
            <section
              key={column.key}
              aria-label={column.label ?? undefined}
              onDragOver={(event) => {
                if (drag === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                const next = overColumn(event, id);
                if (next.over === drag.over && next.after === drag.after) return;
                setDrag({ ...drag, ...next });
              }}
              onDrop={(event) => dropColumn(event, id)}
              className={cn(
                "relative rounded-lg bg-muted/40 p-2",
                shut ? "shrink-0" : "flex max-h-full min-w-64 flex-1 flex-col gap-2",
                drag?.id === id ? "opacity-50" : "",
              )}
            >
              {target ? (
                // In the gap beside the column, where the dragged one lands.
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-y-0 w-0.5 rounded-full bg-primary",
                    drag.after ? "-right-[7px]" : "-left-[7px]",
                  )}
                />
              ) : null}
              {renderHeading(column, shut, `${column.todos.length}${cut ? "+" : ""}`)}
              {shut ? null : (
                // Out to the column's edges: room for the scrollbar and for the
                // ring of a selected card.
                <div className="-mx-2 -mb-2 min-h-0 space-y-2 overflow-y-auto overscroll-y-contain px-2 pb-2 pt-px">
                  {cardsOf(column).map(renderBoardCard)}
                  {column.todos.length === 0 ? (
                    <p className="px-1 pb-1 text-xs text-muted-foreground">None</p>
                  ) : null}
                  {more > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setColumnLimits((current) => ({
                          ...current,
                          [id]: limitOf(column.key) + COLUMN_STEP,
                        }))
                      }
                      className={cn(FOLD_BUTTON, "px-1")}
                    >
                      Show {Math.min(more, COLUMN_STEP)} more
                    </button>
                  ) : null}
                </div>
              )}
            </section>
          );
        })}
      </div>
    );
  } else if (feed) {
    const more = events.length - feedLimit;
    body = (
      <>
        <Feed
          events={events.slice(0, feedLimit)}
          compact={compact}
          nowMs={nowMs}
          links={links}
          placeLabel={(todo) =>
            compact ? null : `${projectLabel(todo)} › ${threadLabel(todo)}`
          }
          onOpen={(todo, from) => {
            opener.current = from;
            setOpenedId(todo.id);
          }}
          onOpenThread={actions.openThread}
          onReply={actions.ask}
          pendingMark={pendingMark}
          onMark={markMessage}
          onReading={(event, open) => {
            const { key } = event;
            const drop = () =>
              setReading((current) => {
                const next = new Map(current);
                if (next.get(key) === false) next.delete(key);
                return next;
              });
            setReading((current) => new Map(current).set(key, open));
            if (open) {
              if (event.unread) markMessage(event, false);
            } else if (effectiveView.seen === "unread" && !(marking.get(key) ?? event.unread)) {
              // It fades first, as after a click on its dot.
              window.setTimeout(drop, MARK_SHOWN_MS);
            } else drop();
          }}
        />
        {more > 0 ? (
          <button
            type="button"
            onClick={() => setFeedLimit((limit) => limit + FEED_STEP)}
            className={FOLD_BUTTON}
          >
            Show {Math.min(more, FEED_STEP)} more
          </button>
        ) : null}
      </>
    );
  } else {
    body = groups.map((group) => (
      <section
        key={group.key}
        className="space-y-2"
        aria-label={group.label ?? "Todos"}
      >
        {group.label === null
          ? null
          : renderHeading(group, isFolded(group.key), String(group.todos.length))}
        {cardsOf(group).map(renderListCard)}
      </section>
    ));
  }

  return (
    <div
      ref={root}
      className={onBoard ? "flex h-full flex-col gap-3" : "space-y-3"}
      onKeyDown={onListKey}
    >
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
          kindCounts={kindCounts}
          folds={folds}
        />
      )}
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">
          Could not load todos: {error}
        </p>
      )}
      {(truncated && !(board && effectiveView.group === "status")) ||
      unreadRows.length > 0 ? (
        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <p>
            {!truncated
              ? null
              : feed
                ? "The feed covers 500 todos: the open ones first, then the last finished."
                : "Showing the first 500 todos. Narrow the status to see the rest."}
          </p>
          {unreadRows.length === 0 ? null : (
            <button
              type="button"
              title="Mark every unread row the filters show as read"
              disabled={marking.size > 0}
              onClick={() =>
                mark(unreadRows, false, () =>
                  effectiveView.kinds.length === 0
                    ? rpc.call("markSeen", {
                        ids: [...new Set(unreadRows.map(({ todo }) => todo.id))],
                      })
                    : // Unread rows of other kinds are out of sight: they stay so.
                      Promise.all(unreadRows.map((row) => sendMark(row, false))),
                )
              }
              className={cn(
                FOLD_BUTTON,
                "shrink-0 font-medium text-foreground hover:underline disabled:pointer-events-none disabled:opacity-50",
              )}
            >
              Mark all read
            </button>
          )}
        </div>
      ) : null}
      {body}
      {opened === undefined ? null : (
        <TodoModal title={`Todo #${opened.id}`} onClose={() => setOpenedId(null)}>
          {/* No heading of a group is in view here. */}
          {renderCard(opened, { groupedBy: "none" })}
        </TodoModal>
      )}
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
