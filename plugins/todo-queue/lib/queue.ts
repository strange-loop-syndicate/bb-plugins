// Filtering, sorting and grouping for a list of todos. Pure functions, so the
// page and the thread tab share them and tests need no DOM.
import {
  PRIORITY_INFO,
  TODO_PRIORITIES,
  TODO_TYPES,
  TYPE_INFO,
  isDeferred,
  hasNews,
  isUnseen,
  type StatusScope,
  type Todo,
  type TodoHistoryEntry,
  type TodoPriority,
  type TodoType,
} from "../shared/model";
import { imagesOf, recordAnswers } from "../server/format";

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
  "status",
  "project",
  "thread",
  "type",
  "priority",
] as const;
export type GroupKey = (typeof GROUP_KEYS)[number];

export const GROUP_LABELS: Record<GroupKey, string> = {
  none: "None",
  status: "Status",
  project: "Project",
  thread: "Thread",
  type: "Type",
  priority: "Priority",
};

/** What the board's columns can be: a board without groups is a list. */
export const BOARD_GROUP_KEYS = GROUP_KEYS.filter(
  (key): key is BoardGroupKey => key !== "none",
);
export type BoardGroupKey = Exclude<GroupKey, "none">;

export const GROUP_SORT_KEYS = ["default", "name", "most", "updated", "manual"] as const;
export type GroupSortKey = (typeof GROUP_SORT_KEYS)[number];

export const GROUP_SORT_LABELS: Record<GroupSortKey, string> = {
  default: "Default order",
  name: "Name",
  most: "Most todos first",
  updated: "Recently updated",
  manual: "Manual (drag columns)",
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

/** One list, a board with a column per group, or what happened, by time. */
export const LAYOUTS = ["list", "board", "feed"] as const;
export type Layout = (typeof LAYOUTS)[number];

/** What the user has seen; "all" is no filter. */
export const SEEN_FILTERS = ["all", "unread", "read"] as const;
export type SeenFilter = (typeof SEEN_FILTERS)[number];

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
  /** What the feed's rows tell; empty means all of it. */
  kinds: FeedKind[];
  /** Empty means every priority. */
  priorities: TodoPriority[];
  /** Empty means every project. */
  projectIds: string[];
  /** Empty means every thread. */
  threadIds: string[];
  seen: SeenFilter;
  query: string;
  /** The order of the todos inside a group. */
  sort: SortKey;
  /** The order of the groups or the board's columns. */
  groupSort: GroupSortKey;
  /** The manual order, as ids from `groupId`, for every grouping at once. */
  columnOrder: string[];
  group: GroupKey;
  boardGroup: BoardGroupKey;
  /** Groups the user folded shut, as ids from `groupId`. */
  collapsed: string[];
  /** Todos show only their top lines unless the user opened them. */
  foldTodos: boolean;
  /** Todos the user opened or folded one by one, against `foldTodos`. */
  todoExceptions: number[];
}

/** Folded groups remembered at most; the oldest are forgotten first. */
export const MAX_COLLAPSED = 200;
/** Columns whose manual place is remembered at most. */
const MAX_ORDERED = 500;

export const DEFAULT_VIEW: QueueView = {
  layout: "list",
  status: "open",
  types: [],
  kinds: [],
  priorities: [],
  projectIds: [],
  threadIds: [],
  seen: "all",
  query: "",
  sort: "priority",
  groupSort: "default",
  columnOrder: [],
  group: "none",
  boardGroup: "status",
  collapsed: [],
  foldTodos: false,
  todoExceptions: [],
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

function pickStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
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
    kinds: pickMany(stored.kinds, FEED_KINDS),
    priorities: pickMany(stored.priorities, TODO_PRIORITIES),
    projectIds: pickStrings(stored.projectIds),
    threadIds: pickStrings(stored.threadIds),
    seen: pick(stored.seen, SEEN_FILTERS, DEFAULT_VIEW.seen),
    query: typeof stored.query === "string" ? stored.query : "",
    sort: pick(stored.sort, SORT_KEYS, DEFAULT_VIEW.sort),
    groupSort: pick(stored.groupSort, GROUP_SORT_KEYS, DEFAULT_VIEW.groupSort),
    columnOrder: pickStrings(stored.columnOrder).slice(0, MAX_ORDERED),
    group: pick(stored.group, GROUP_KEYS, DEFAULT_VIEW.group),
    boardGroup: pick(stored.boardGroup, BOARD_GROUP_KEYS, DEFAULT_VIEW.boardGroup),
    collapsed: pickStrings(stored.collapsed).slice(-MAX_COLLAPSED),
    foldTodos: stored.foldTodos === true,
    todoExceptions: pickIds(stored.todoExceptions),
  };
}

/** Whether a todo shows only its top lines. */
export function isTodoFolded(view: QueueView, id: number): boolean {
  return view.foldTodos !== view.todoExceptions.includes(id);
}

/** Fold one todo or open it, leaving the others as they are. */
export function foldTodo(view: QueueView, id: number, folded: boolean): QueueView {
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

/**
 * The manual order after a column was dropped beside another one. `shown` is
 * the order on screen, which the drag started from; columns that are not on
 * screen now keep their place after it.
 */
export function moveColumn(
  order: readonly string[],
  shown: readonly string[],
  moved: string,
  target: string,
  after: boolean,
): string[] {
  if (moved === target) return [...order];
  const next = shown.filter((id) => id !== moved);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, moved);
  // The columns on screen take the place of the first of them in the order.
  const first = order.findIndex((id) => shown.includes(id));
  const before = first === -1 ? [...order] : order.slice(0, first);
  const rest =
    first === -1 ? [] : order.slice(first).filter((id) => !shown.includes(id));
  return [...before, ...next, ...rest].slice(0, MAX_ORDERED);
}

/** How many filters narrow the list, not counting status, sort or grouping. */
export function countActiveFilters(view: QueueView): number {
  return (
    (view.types.length > 0 ? 1 : 0) +
    (view.kinds.length > 0 ? 1 : 0) +
    (view.priorities.length > 0 ? 1 : 0) +
    (view.projectIds.length > 0 ? 1 : 0) +
    (view.threadIds.length > 0 ? 1 : 0) +
    (view.seen === "all" ? 0 : 1) +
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
type Facet = "type" | "priority" | "project" | "thread" | "seen";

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
  isUnread: (todo: Todo) => boolean,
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
      view.projectIds.length === 0 ||
      view.projectIds.includes(todo.projectId)) &&
    (skip === "thread" ||
      view.threadIds.length === 0 ||
      view.threadIds.includes(todo.threadId)) &&
    (skip === "seen" ||
      view.seen === "all" ||
      (view.seen === "unread") === isUnread(todo)) &&
    (query === "" || matchesQuery(todo, query, threadLabel(todo)))
  );
}

/** What a row of the feed tells: a history entry, or how a todo came or went. */
export const FEED_KINDS = [
  "filed",
  "update",
  "reply",
  "reopen",
  "withdraw",
  "answer",
  "note",
  "dismiss",
] as const satisfies readonly (TodoHistoryEntry["kind"] | "filed" | "dismiss" | "withdraw")[];
export type FeedKind = (typeof FEED_KINDS)[number];

export interface FeedEvent {
  key: string;
  todo: Todo;
  kind: FeedKind;
  entry: Pick<TodoHistoryEntry, "atMs" | "by" | "text" | "messageSeq" | "images">;
  /** The agent's newest word on the todo: the row its news is on. */
  newest: boolean;
  /** News, or a message of the agent the user keeps unread. */
  unread: boolean;
}

/** How a finished todo was closed: its history holds that only once reopened. */
function closingEvent(todo: Todo): Pick<FeedEvent, "kind" | "entry"> | null {
  if (todo.status === "open" || todo.closedAtMs === null) return null;
  const at = { atMs: todo.closedAtMs, messageSeq: null };
  if (todo.status === "answered") {
    const answers = todo.answers ?? [];
    return {
      kind: "answer",
      entry: {
        ...at,
        by: "user",
        text: recordAnswers(todo, answers),
        images: imagesOf(answers),
      },
    };
  }
  const text = todo.closeReason ?? "";
  return todo.status === "dismissed"
    ? { kind: "dismiss", entry: { ...at, by: "user", text } }
    : { kind: "withdraw", entry: { ...at, by: "agent", text } };
}

/** The user's text in parts: the options they picked, and the rest. */
export function splitChoices(
  text: string,
  todo: Todo,
): { choice: boolean; text: string }[] {
  const labels = todo.questions
    .flatMap((question) => question.options.map((option) => option.label))
    // The longest first, so "Approve later" is not read as "Approve".
    .sort((a, b) => b.length - a.length)
    .map((label) => label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  if (labels.length === 0) return [{ choice: false, text }];
  // An answer is recorded as "label" or "label — note" on a line of its own.
  const picked = new RegExp(`^(${labels.join("|")})(?= — |$)`, "gmu");
  return text
    .split(picked)
    .map((part, index) => ({ choice: index % 2 === 1, text: part }))
    .filter((part) => part.text !== "");
}

/** Everything that happened to the todos, newest first. */
export function feedOf(todos: readonly Todo[]): FeedEvent[] {
  return todos
    .flatMap((todo) => {
      const closing = closingEvent(todo);
      // An answer quotes what was asked; the row's title says that already.
      const asked = `${todo.title
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n")}\n`;
      const unquoted = <T extends FeedEvent["entry"]>(entry: T): T =>
        entry.by === "user" && entry.text.startsWith(asked)
          ? { ...entry, text: entry.text.slice(asked.length) }
          : entry;
      const events: Pick<FeedEvent, "kind" | "entry">[] = [
        {
          kind: "filed",
          entry: {
            atMs: todo.createdAtMs,
            by: "agent",
            text: todo.recommendation ?? "",
            messageSeq: null,
          },
        },
        ...todo.history.map((entry) => ({ kind: entry.kind, entry })),
        ...(closing === null ? [] : [closing]),
      ];
      // Newest first, and the later one first within one moment.
      const ordered = events
        .map(({ kind, entry }) => ({
          // Not the place in the list: a row being replied to must stay itself.
          key: `${todo.id}:${kind}:${entry.atMs}`,
          todo,
          kind,
          entry: unquoted(entry),
        }))
        .reverse()
        .sort((a, b) => b.entry.atMs - a.entry.atMs);
      const newest = ordered.find((event) => event.entry.by === "agent");
      return ordered.map((event) => ({
        ...event,
        newest: event === newest,
        unread:
          (event === newest && hasNews(todo)) ||
          (event.entry.by === "agent" && todo.keptUnread.includes(event.entry.atMs)),
      }));
    })
    .sort((a, b) => b.entry.atMs - a.entry.atMs);
}

/** Apply the view's filters. `isUnread` can hold on to what was just read. */
export function filterTodos(
  todos: readonly Todo[],
  view: QueueView,
  threadLabel: (todo: Todo) => string,
  nowMs: number,
  isUnread: (todo: Todo) => boolean = isUnseen,
): Todo[] {
  return todos.filter((todo) => matchesView(todo, view, threadLabel, nowMs, isUnread));
}

/** How many todos each filter value would show with the other filters kept. */
export interface FacetCounts {
  types: Record<TodoType, number>;
  priorities: Record<TodoPriority, number>;
  projects: Map<string, number>;
  threads: Map<string, number>;
  seen: Record<Exclude<SeenFilter, "all">, number>;
}

export function countFacets(
  todos: readonly Todo[],
  view: QueueView,
  threadLabel: (todo: Todo) => string,
  nowMs: number,
  isUnread: (todo: Todo) => boolean = isUnseen,
): FacetCounts {
  const counts: FacetCounts = {
    types: { ask: 0, decide: 0, review: 0, approve: 0, do: 0, fyi: 0 },
    priorities: { urgent: 0, high: 0, normal: 0 },
    projects: new Map(),
    threads: new Map(),
    seen: { unread: 0, read: 0 },
  };
  const bump = (map: Map<string, number>, key: string) => {
    map.set(key, (map.get(key) ?? 0) + 1);
  };
  for (const todo of todos) {
    const passes = (skip: Facet) =>
      matchesView(todo, view, threadLabel, nowMs, isUnread, skip);
    if (passes("type")) counts.types[todo.type] += 1;
    if (passes("priority")) counts.priorities[todo.priority] += 1;
    if (passes("project")) bump(counts.projects, todo.projectId);
    if (passes("thread")) bump(counts.threads, todo.threadId);
    if (passes("seen")) counts.seen[isUnread(todo) ? "unread" : "read"] += 1;
  }
  return counts;
}

type Comparator = (a: Todo, b: Todo) => number;

const byPriority: Comparator = (a, b) =>
  PRIORITY_INFO[a.priority].rank - PRIORITY_INFO[b.priority].rank;
const oldestFirst: Comparator = (a, b) => a.createdAtMs - b.createdAtMs;
const byId: Comparator = (a, b) => a.id - b.id;
const closedAt = (todo: Todo) => todo.closedAtMs ?? todo.updatedAtMs;

function chain(...comparators: Comparator[]): Comparator {
  return (a, b) => {
    for (const compare of comparators) {
      const result = compare(a, b);
      if (result !== 0) return result;
    }
    return 0;
  };
}

/**
 * Sort a copy. Open todos always come before finished ones. A finished todo
 * has no urgency left, so there "priority" means the one finished last first.
 */
export function sortTodos(
  todos: readonly Todo[],
  sort: SortKey,
  threadLabel: (todo: Todo) => string,
): Todo[] {
  const openFirst: Comparator = (a, b) =>
    Number(a.status !== "open") - Number(b.status !== "open");
  const comparators: Record<SortKey, Comparator> = {
    priority: (a, b) =>
      a.status !== "open" && b.status !== "open"
        ? closedAt(b) - closedAt(a)
        : chain(byPriority, oldestFirst)(a, b),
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

const STATUS_GROUPS = ["open", "deferred", "done"] as const;

/**
 * Split an already sorted list into groups, keeping the order inside each.
 * Grouping by status gives all three groups, the empty ones too.
 */
export function groupTodos(
  todos: readonly Todo[],
  group: GroupKey,
  threadLabel: (todo: Todo) => string,
  projectLabel: (todo: Todo) => string,
  nowMs = 0,
  groupSort: GroupSortKey = "default",
  columnOrder: readonly string[] = [],
): TodoGroup[] {
  if (group === "none") {
    return todos.length === 0 ? [] : [{ key: "all", label: null, todos: [...todos] }];
  }
  const describe = (todo: Todo): { key: string; label: string; rank: number } => {
    if (group === "status") {
      const key =
        todo.status !== "open" ? "done" : isDeferred(todo, nowMs) ? "deferred" : "open";
      return { key, label: STATUS_LABELS[key], rank: STATUS_GROUPS.indexOf(key) };
    }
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
  const groups = new Map<string, { key: string; label: string; todos: Todo[]; rank: number }>();
  if (group === "status") {
    STATUS_GROUPS.forEach((key, rank) =>
      groups.set(key, { key, label: STATUS_LABELS[key], todos: [], rank }),
    );
  }
  for (const todo of todos) {
    const { key, label, rank } = describe(todo);
    const existing = groups.get(key);
    if (existing === undefined) groups.set(key, { key, label, rank, todos: [todo] });
    else existing.todos.push(todo);
  }
  // Projects and threads keep the order their first todo sorted into; the
  // others follow their fixed order. Ties in another order fall back to it.
  const updatedAt = (todos: Todo[]) =>
    todos.reduce((latest, todo) => Math.max(latest, todo.updatedAtMs), 0);
  const ordered = [...groups.values()].sort((a, b) => a.rank - b.rank);
  if (groupSort === "name") ordered.sort((a, b) => a.label.localeCompare(b.label));
  if (groupSort === "most") ordered.sort((a, b) => b.todos.length - a.todos.length);
  if (groupSort === "updated") {
    ordered.sort((a, b) => updatedAt(b.todos) - updatedAt(a.todos));
  }
  if (groupSort === "manual") {
    // A group without a place yet comes after the ones that have one.
    const place = ({ key }: { key: string }) => {
      const at = columnOrder.indexOf(groupId(group, key));
      return at === -1 ? columnOrder.length : at;
    };
    ordered.sort((a, b) => place(a) - place(b));
  }
  return ordered.map(({ key, label, todos: members }) => ({
    key,
    label,
    todos: members,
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
