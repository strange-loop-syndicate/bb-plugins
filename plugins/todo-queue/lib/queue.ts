// Filtering, sorting and grouping for a list of todos. Pure functions, so the
// page and the thread tab share them and tests need no DOM.
import {
  PRIORITY_INFO,
  TODO_PRIORITIES,
  TODO_TYPES,
  TYPE_INFO,
  isDeferred,
  type StatusScope,
  type Todo,
  type TodoPriority,
  type TodoType,
} from "../shared/model";

export const SORT_KEYS = [
  "priority",
  "newest",
  "oldest",
  "updated",
  "type",
  "thread",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export const SORT_LABELS: Record<SortKey, string> = {
  priority: "Priority, then oldest",
  newest: "Newest first",
  oldest: "Oldest first",
  updated: "Recently updated",
  type: "Type",
  thread: "Thread",
};

export const GROUP_KEYS = [
  "none",
  "project",
  "thread",
  "type",
  "priority",
] as const;
export type GroupKey = (typeof GROUP_KEYS)[number];

export const GROUP_LABELS: Record<GroupKey, string> = {
  none: "No grouping",
  project: "Group by project",
  thread: "Group by thread",
  type: "Group by type",
  priority: "Group by priority",
};

/**
 * The lists a user switches between. "Open" is what waits on them now;
 * "deferred" is open too, but set aside until a later time.
 */
export const VIEW_STATUSES = ["open", "deferred", "done", "all"] as const;
export type ViewStatus = (typeof VIEW_STATUSES)[number];

export const STATUS_LABELS: Record<ViewStatus, string> = {
  open: "Open",
  deferred: "Deferred",
  done: "Done",
  all: "All",
};

/** One list, or a board with a column per status. */
export const LAYOUTS = ["list", "board"] as const;
export type Layout = (typeof LAYOUTS)[number];

/** The server list a view reads: deferred todos are open ones. */
export function statusScope(status: ViewStatus): StatusScope {
  return status === "deferred" ? "open" : status;
}

/** Everything that decides which todos a list shows and in what order. */
export interface QueueView {
  layout: Layout;
  status: ViewStatus;
  /** Empty means every type. */
  types: TodoType[];
  /** Empty means every priority. */
  priorities: TodoPriority[];
  projectId: string | null;
  threadId: string | null;
  query: string;
  sort: SortKey;
  group: GroupKey;
  /** Groups the user folded shut, as ids from `groupId`. */
  collapsed: string[];
  /** Todos show only their top lines unless the user opened them. */
  foldTodos: boolean;
  /** Todos the user opened or folded one by one, against `foldTodos`. */
  todoExceptions: number[];
  /** Todos the user opened on the board, where the others stay folded. */
  boardOpened: number[];
}

/** Folded groups remembered at most; the oldest are forgotten first. */
export const MAX_COLLAPSED = 200;

export const DEFAULT_VIEW: QueueView = {
  layout: "list",
  status: "open",
  types: [],
  priorities: [],
  projectId: null,
  threadId: null,
  query: "",
  sort: "priority",
  group: "none",
  collapsed: [],
  foldTodos: false,
  todoExceptions: [],
  boardOpened: [],
};

function pick<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return allowed.find((candidate) => candidate === value) ?? fallback;
}

function pickMany<T extends string>(value: unknown, allowed: readonly T[]): T[] {
  if (!Array.isArray(value)) return [];
  return allowed.filter((candidate) => value.includes(candidate));
}

function pickIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is number => Number.isInteger(entry))
    .slice(-MAX_COLLAPSED);
}

/** Rebuild a view from stored JSON, dropping anything unrecognised. */
export function parseView(raw: unknown): QueueView {
  if (typeof raw !== "object" || raw === null) return DEFAULT_VIEW;
  const stored = raw as Record<string, unknown>;
  return {
    layout: pick(stored.layout, LAYOUTS, DEFAULT_VIEW.layout),
    status: pick(stored.status, VIEW_STATUSES, DEFAULT_VIEW.status),
    types: pickMany(stored.types, TODO_TYPES),
    priorities: pickMany(stored.priorities, TODO_PRIORITIES),
    projectId: typeof stored.projectId === "string" ? stored.projectId : null,
    threadId: typeof stored.threadId === "string" ? stored.threadId : null,
    query: typeof stored.query === "string" ? stored.query : "",
    sort: pick(stored.sort, SORT_KEYS, DEFAULT_VIEW.sort),
    group: pick(stored.group, GROUP_KEYS, DEFAULT_VIEW.group),
    collapsed: Array.isArray(stored.collapsed)
      ? stored.collapsed
          .filter((entry): entry is string => typeof entry === "string")
          .slice(-MAX_COLLAPSED)
      : [],
    foldTodos: stored.foldTodos === true,
    todoExceptions: pickIds(stored.todoExceptions),
    boardOpened: pickIds(stored.boardOpened),
  };
}

/** Whether a todo shows only its top lines. */
export function isTodoFolded(view: QueueView, id: number): boolean {
  if (view.layout === "board") return !view.boardOpened.includes(id);
  return view.foldTodos !== view.todoExceptions.includes(id);
}

/** Fold one todo or open it, leaving the others as they are. */
export function foldTodo(view: QueueView, id: number, folded: boolean): QueueView {
  if (view.layout === "board") {
    const opened = view.boardOpened.filter((entry) => entry !== id);
    return {
      ...view,
      boardOpened: folded ? opened : [...opened, id].slice(-MAX_COLLAPSED),
    };
  }
  const others = view.todoExceptions.filter((entry) => entry !== id);
  return {
    ...view,
    todoExceptions:
      folded === view.foldTodos ? others : [...others, id].slice(-MAX_COLLAPSED),
  };
}

/** Fold every todo or open every one; one-by-one choices are dropped. */
export function foldAllTodos(view: QueueView, folded: boolean): QueueView {
  return { ...view, foldTodos: folded, todoExceptions: [] };
}

/**
 * Names a group across grouping modes, so folding a thread's group does not
 * fold a type or priority that happens to share its key.
 */
export function groupId(group: GroupKey, key: string): string {
  return `${group}:${key}`;
}

/** Fold the given groups shut, or open them again. */
export function setCollapsed(
  collapsed: readonly string[],
  ids: readonly string[],
  folded: boolean,
): string[] {
  const kept = collapsed.filter((entry) => !ids.includes(entry));
  return folded ? [...kept, ...ids].slice(-MAX_COLLAPSED) : kept;
}

/** How many filters narrow the list, not counting status, sort or grouping. */
export function countActiveFilters(view: QueueView): number {
  return (
    (view.types.length > 0 ? 1 : 0) +
    (view.priorities.length > 0 ? 1 : 0) +
    (view.projectId === null ? 0 : 1) +
    (view.threadId === null ? 0 : 1) +
    (view.query.trim() === "" ? 0 : 1)
  );
}

function matchesQuery(todo: Todo, query: string, threadLabel: string): boolean {
  const haystack = [
    `#${todo.id}`,
    todo.title,
    todo.recommendation ?? "",
    ...todo.points,
    ...todo.questions.flatMap((question) => [
      question.ask ?? "",
      ...question.options.map((option) => option.label),
    ]),
    threadLabel,
  ]
    .join("\n")
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word !== "")
    .every((word) => haystack.includes(word));
}

/** A filter of the view that `matchesView` can leave out. */
type Facet = "type" | "priority" | "project" | "thread";

/**
 * True when a todo passes the view's filters. The server already returned the
 * todos of the view's status; what is left of status here is telling open
 * from deferred, which depends on the time. `skip` leaves one filter out, to
 * count what its other values would show.
 */
function matchesView(
  todo: Todo,
  view: QueueView,
  threadLabel: (todo: Todo) => string,
  nowMs: number,
  skip?: Facet,
): boolean {
  const query = view.query.trim();
  return (
    (view.status !== "open" || !isDeferred(todo, nowMs)) &&
    (view.status !== "deferred" || isDeferred(todo, nowMs)) &&
    (skip === "type" ||
      view.types.length === 0 ||
      view.types.includes(todo.type)) &&
    (skip === "priority" ||
      view.priorities.length === 0 ||
      view.priorities.includes(todo.priority)) &&
    (skip === "project" ||
      view.projectId === null ||
      todo.projectId === view.projectId) &&
    (skip === "thread" ||
      view.threadId === null ||
      todo.threadId === view.threadId) &&
    (query === "" || matchesQuery(todo, query, threadLabel(todo)))
  );
}

/** Apply the view's filters. */
export function filterTodos(
  todos: readonly Todo[],
  view: QueueView,
  threadLabel: (todo: Todo) => string,
  nowMs: number,
): Todo[] {
  return todos.filter((todo) => matchesView(todo, view, threadLabel, nowMs));
}

/** How many todos each filter value would show with the other filters kept. */
export interface FacetCounts {
  types: Record<TodoType, number>;
  priorities: Record<TodoPriority, number>;
  projects: Map<string, number>;
  threads: Map<string, number>;
}

export function countFacets(
  todos: readonly Todo[],
  view: QueueView,
  threadLabel: (todo: Todo) => string,
  nowMs: number,
): FacetCounts {
  const counts: FacetCounts = {
    types: { ask: 0, decide: 0, review: 0, approve: 0, do: 0, fyi: 0 },
    priorities: { urgent: 0, high: 0, normal: 0 },
    projects: new Map(),
    threads: new Map(),
  };
  const bump = (map: Map<string, number>, key: string) => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };
  for (const todo of todos) {
    const passes = (skip: Facet) =>
      matchesView(todo, view, threadLabel, nowMs, skip);
    if (passes("type")) counts.types[todo.type] += 1;
    if (passes("priority")) counts.priorities[todo.priority] += 1;
    if (passes("project")) bump(counts.projects, todo.projectId);
    if (passes("thread")) bump(counts.threads, todo.threadId);
  }
  return counts;
}

type Comparator = (a: Todo, b: Todo) => number;

const byPriority: Comparator = (a, b) =>
  PRIORITY_INFO[a.priority].rank - PRIORITY_INFO[b.priority].rank;
const oldestFirst: Comparator = (a, b) => a.createdAtMs - b.createdAtMs;
const byId: Comparator = (a, b) => a.id - b.id;

function chain(...comparators: Comparator[]): Comparator {
  return (a, b) => {
    for (const compare of comparators) {
      const result = compare(a, b);
      if (result !== 0) return result;
    }
    return 0;
  };
}

/** Sort a copy. Open todos always come before finished ones. */
export function sortTodos(
  todos: readonly Todo[],
  sort: SortKey,
  threadLabel: (todo: Todo) => string,
): Todo[] {
  const openFirst: Comparator = (a, b) =>
    Number(a.status !== "open") - Number(b.status !== "open");
  const comparators: Record<SortKey, Comparator> = {
    priority: chain(byPriority, oldestFirst),
    newest: (a, b) => b.createdAtMs - a.createdAtMs,
    oldest: oldestFirst,
    updated: (a, b) => b.updatedAtMs - a.updatedAtMs,
    type: chain(
      (a, b) => TODO_TYPES.indexOf(a.type) - TODO_TYPES.indexOf(b.type),
      byPriority,
      oldestFirst,
    ),
    thread: chain(
      (a, b) => threadLabel(a).localeCompare(threadLabel(b)),
      byPriority,
      oldestFirst,
    ),
  };
  return [...todos].sort(chain(openFirst, comparators[sort], byId));
}

export interface TodoGroup {
  key: string;
  /** Null for the single group of an ungrouped list. */
  label: string | null;
  todos: Todo[];
}

/** Split an already sorted list into groups, keeping the order inside each. */
export function groupTodos(
  todos: readonly Todo[],
  group: GroupKey,
  threadLabel: (todo: Todo) => string,
  projectLabel: (todo: Todo) => string,
): TodoGroup[] {
  if (group === "none") {
    return todos.length === 0 ? [] : [{ key: "all", label: null, todos: [...todos] }];
  }
  const describe = (todo: Todo): { key: string; label: string; rank: number } => {
    if (group === "project") {
      return { key: todo.projectId, label: projectLabel(todo), rank: 0 };
    }
    if (group === "thread") {
      return { key: todo.threadId, label: threadLabel(todo), rank: 0 };
    }
    if (group === "type") {
      return {
        key: todo.type,
        label: TYPE_INFO[todo.type].label,
        rank: TODO_TYPES.indexOf(todo.type),
      };
    }
    return {
      key: todo.priority,
      label: PRIORITY_INFO[todo.priority].label,
      rank: PRIORITY_INFO[todo.priority].rank,
    };
  };
  const groups = new Map<string, TodoGroup & { rank: number }>();
  for (const todo of todos) {
    const { key, label, rank } = describe(todo);
    const existing = groups.get(key);
    if (existing === undefined) groups.set(key, { key, label, rank, todos: [todo] });
    else existing.todos.push(todo);
  }
  // Projects and threads keep the order their first todo sorted into; types
  // and priorities follow their fixed order.
  const ordered = [...groups.values()];
  if (group === "type" || group === "priority") {
    ordered.sort((a, b) => a.rank - b.rank);
  }
  return ordered.map(({ key, label, todos: members }) => ({
    key,
    label,
    todos: members,
  }));
}

/**
 * Split an already sorted list into the board's columns. An empty column
 * stays. Done has the todo finished last on top, whatever the sort.
 */
export function boardColumns(todos: readonly Todo[], nowMs: number): TodoGroup[] {
  const columns: Record<"open" | "deferred" | "done", Todo[]> = {
    open: [],
    deferred: [],
    done: [],
  };
  for (const todo of todos) {
    if (todo.status !== "open") columns.done.push(todo);
    else if (isDeferred(todo, nowMs)) columns.deferred.push(todo);
    else columns.open.push(todo);
  }
  const closedAt = (todo: Todo) => todo.closedAtMs ?? todo.updatedAtMs;
  columns.done.sort((a, b) => closedAt(b) - closedAt(a));
  return (["open", "deferred", "done"] as const).map((key) => ({
    key,
    label: STATUS_LABELS[key],
    todos: columns[key],
  }));
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "5m ago", "3h ago", "2d ago", then a date. */
export function relativeTime(atMs: number, nowMs: number): string {
  const elapsed = Math.max(0, nowMs - atMs);
  if (elapsed < MINUTE) return "just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h ago`;
  if (elapsed < 14 * DAY) return `${Math.floor(elapsed / DAY)}d ago`;
  return new Date(atMs).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** A point in the future, short: "15:30", "tomorrow 09:00", "Mon 14 Dec 09:00". */
export function formatWhen(atMs: number, nowMs: number): string {
  const at = new Date(atMs);
  const time = at.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const dayStart = (ms: number) => {
    const day = new Date(ms);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
  };
  const days = Math.round((dayStart(atMs) - dayStart(nowMs)) / DAY);
  if (days === 0) return time;
  if (days === 1) return `tomorrow ${time}`;
  const date = at.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  return `${date} ${time}`;
}

export interface DeferChoice {
  id: string;
  label: string;
  untilMs: number;
}

/** The hour a todo deferred to another day comes back. */
const MORNING_HOUR = 9;

/** The ready-made deferrals: two short waits, the next morning, next Monday. */
export function deferChoices(nowMs: number): DeferChoice[] {
  const morning = (daysAhead: number) => {
    const day = new Date(nowMs);
    day.setDate(day.getDate() + daysAhead);
    day.setHours(MORNING_HOUR, 0, 0, 0);
    return day.getTime();
  };
  // Monday is day 1; from a Monday, "next week" is the Monday after.
  const untilMonday = (8 - new Date(nowMs).getDay()) % 7 || 7;
  return [
    { id: "1h", label: "1 hour", untilMs: nowMs + HOUR },
    { id: "3h", label: "3 hours", untilMs: nowMs + 3 * HOUR },
    { id: "tomorrow", label: "Tomorrow", untilMs: morning(1) },
    { id: "next-week", label: "Next week", untilMs: morning(untilMonday) },
  ];
}

/** `2026-12-09T09:00`, the value a datetime-local input holds, in local time. */
export function toLocalInput(atMs: number): string {
  const at = new Date(atMs);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
