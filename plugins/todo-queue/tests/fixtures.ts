import type { Todo } from "../shared/model";

/** A complete open todo; override the fields a test cares about. */
export function makeTodo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: 1,
    projectId: "proj_1",
    threadId: "thr_a",
    threadTitle: "Queue work",
    threadArchived: false,
    type: "decide",
    priority: "normal",
    status: "open",
    title: "Pick the queue backend",
    recommendation: "Use pg-boss: it reuses our Postgres.",
    points: ["No new infrastructure", "2k jobs/s is enough"],
    options: [
      { label: "pg-boss", detail: "Runs on the existing database" },
      { label: "BullMQ", detail: "Needs a Redis instance" },
    ],
    recommended: 1,
    details: null,
    revision: 1,
    seenRevision: 1,
    changeNote: null,
    history: [],
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
    closedAtMs: null,
    answer: null,
    closeReason: null,
    delivery: null,
    deliveryError: null,
    ...overrides,
  };
}
