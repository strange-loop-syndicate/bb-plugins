// Filtering, sorting and grouping for a list of todos. Pure functions, so the
// page and the thread tab share them and tests need no DOM.
import {
  PRIORITY_INFO,
  STATUS_SCOPES,
  TODO_PRIORITIES,
  TODO_TYPES,
  TYPE_INFO,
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

export const GROUP_KEYS = ["none", "thread", "type", "priority"] as const;
export type GroupKey = (typeof GROUP_KEYS)[number];

export const GROUP_LABELS: Record<GroupKey, string> = {
  none: "No grouping",
  thread: "Group by thread",
  type: "Group by type",
  priority: "Group by priority",
};

export const STATUS_LABELS: Record<StatusScope, string> = {
  open: "Open",
  done: "Done",
  all: "All",
};

/** Everything that decides which todos a list shows and in what order. */
export interface QueueView {
  status: StatusScope;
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
}

/** Folded groups remembered at most; the oldest are forgotten first. */
export const MAX_COLLAPSED = 200;

export const DEFAULT_VIEW: QueueView = {
  status: "open",
  types: [],
  priorities: [],
  projectId: null,
  threadId: null,
  query: "",
  sort: "priority",
  group: "none",
  collapsed: [],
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

/** Rebuild a view from stored JSON, dropping anything unrecognised. */
export function parseView(raw: unknown): QueueView {
  if (typeof raw !== "object" || raw === null) return DEFAULT_VIEW;
  const stored = raw as Record<string, unknown>;
  return {
    status: pick(stored.status, STATUS_SCOPES, DEFAULT_VIEW.status),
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
  };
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

/**
 * Apply the view's filters. Status is not filtered here: the server already
 * returned the todos of the view's status.
 */
export function filterTodos(
  todos: readonly Todo[],
  view: QueueView,
  threadLabel: (todo: Todo) => string,
): Todo[] {
  const query = view.query.trim();
  return todos.filter(
    (todo) =>
      (view.types.length === 0 || view.types.includes(todo.type)) &&
      (view.priorities.length === 0 ||
        view.priorities.includes(todo.priority)) &&
      (view.projectId === null || todo.projectId === view.projectId) &&
      (view.threadId === null || todo.threadId === view.threadId) &&
      (query === "" || matchesQuery(todo, query, threadLabel(todo))),
  );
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
): TodoGroup[] {
  if (group === "none") {
    return todos.length === 0 ? [] : [{ key: "all", label: null, todos: [...todos] }];
  }
  const describe = (todo: Todo): { key: string; label: string; rank: number } => {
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
  // Threads keep the order their first todo sorted into; types and priorities
  // follow their fixed order.
  const ordered = [...groups.values()];
  if (group !== "thread") ordered.sort((a, b) => a.rank - b.rank);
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
