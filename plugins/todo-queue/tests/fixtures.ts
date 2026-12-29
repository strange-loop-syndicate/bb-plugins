import type {
  Todo,
  TodoHistoryEntry,
  TodoOption,
  TodoQuestion,
} from "../shared/model";

/** A history entry; an agent update unless a test says otherwise. */
export function historyEntry(
  overrides: Partial<TodoHistoryEntry> = {},
): TodoHistoryEntry {
  return {
    atMs: 2_000,
    by: "agent",
    kind: "update",
    text: "Benchmarks are in",
    revision: 2,
    messageSeq: null,
    ...overrides,
  };
}

/** The questions of a todo that asks one thing, in its title. */
export function titleQuestion(
  options: (string | TodoOption)[],
  recommended: number | null = options.length === 0 ? null : 1,
): TodoQuestion[] {
  return [
    {
      ask: null,
      options: options.map((option) =>
        typeof option === "string" ? { label: option, detail: null } : option,
      ),
      recommended,
    },
  ];
}

/** A complete open todo; override the fields a test cares about. */
export function makeTodo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: 1,
    projectId: "proj_1",
    threadId: "thr_a",
    threadTitle: "Queue work",
    threadArchived: false,
    hostId: "host_1",
    type: "decide",
    priority: "normal",
    status: "open",
    title: "Pick the queue backend",
    recommendation: "Use pg-boss: it reuses our Postgres.",
    points: ["No new infrastructure", "2k jobs/s is enough"],
    questions: titleQuestion([
      { label: "pg-boss", detail: "Runs on the existing database" },
      { label: "BullMQ", detail: "Needs a Redis instance" },
    ]),
    details: null,
    revision: 1,
    seenRevision: 1,
    replyUnseen: false,
    keptUnread: [],
    deferredUntilMs: null,
    changeNote: null,
    history: [],
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
    closedAtMs: null,
    answers: null,
    closeReason: null,
    delivery: null,
    deliveryError: null,
    ...overrides,
  };
}
